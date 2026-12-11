// A show: what an agent shows the person it is doing, drawn in the editor tab, optionally with an edit.
import { afterEach, describe, expect, it } from "vitest"
import { MAX_ANSWER_BYTES, SHOW_EDIT_BUDGET_MS, SHOWS_PER_MINUTE, tabBudgetMs } from "../../lib/editor-agent/keys.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { OTHER, buildTestApp, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, heartbeatOf, pairedTab, roundTrip, type Tab } from "./editor-agent-agent-kit.js"

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    await app.register(editorAgentRoutes, deps)
    // Shows on, as on a deployment that turned crews on (EDITOR_AGENT_FEATURES=crew).
    await app.register(editorAgentInternalRoutes, { ...deps, crew: true })
  })
  return open
}

/** The kinds a tab that runs shows names. */
const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
const EDIT = { label: "Trim the opening", ops: [{ op: "trimItem", id: "i1" }], expectRevision: 12 }
const send = (t: TestApp, tab: Pick<Tab, "sessionId">, args: Record<string, unknown>, who = {}) =>
  agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind: "show", args } }, who)

describe("the show command", () => {
  it("a show with no edit runs on a read session, from a connection granted reading only", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "read", commandKinds: KINDS })
    const args = { agent: "trimmer", at: { target: "timeline.item:i1" }, gesture: { kind: "click" }, mood: "working", note: "Looking at the intro", say: "Found 2 s of silence" }
    const shown = await roundTrip(t, tab, "show", args, { ok: true, result: { shown: true } }, { scopes: ["editor:read"] })
    expect(shown.res.statusCode, shown.res.body).toBe(200)
    expect(shown.res.json()).toEqual({ result: { shown: true } })
    // Sent as given, with no batch: it changes nothing.
    expect(shown.command.kind).toBe("show")
    expect(shown.command.args).toEqual(args)
    expect(shown.command.budgetMs).toBeLessThanOrEqual(tabBudgetMs(10_000))
    await tab.detach()
  })

  it("a show with an edit on a read session is refused read_only_session, and without editing granted editor_not_granted; neither reaches the tab", async () => {
    const t = await testApp()
    const read = await pairedTab(t, { grant: "read", commandKinds: KINDS })
    const refused = await send(t, read, { agent: "trimmer", note: "Trimming", edit: EDIT })
    expect(refused.statusCode).toBe(403)
    expect(refused.json()).toMatchObject({ error: { code: "read_only_session" } })
    const edit = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    const notGranted = await send(t, edit, { agent: "trimmer", note: "Trimming", edit: EDIT }, { scopes: ["editor:read"] })
    expect(notGranted.statusCode).toBe(403)
    expect(notGranted.json()).toMatchObject({ error: { code: "editor_not_granted", details: { scope: "editor:write" } } })
    expect(read.commands).toEqual([])
    expect(edit.commands).toEqual([])
    await read.detach()
    await edit.detach()
  })

  it("a show with an edit gets a server batch id and waits as an apply does plus its gesture, under the hard cap", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const args = { agent: "trimmer", gesture: { kind: "cut", trackId: "t1", from: 0, to: 48, durationMs: 700 }, say: "Cut 2 s of silence", edit: EDIT }
    const shown = await roundTrip(t, tab, "show", args, { ok: true, result: { shown: true, revision: 13, results: [{ ok: true }] } })
    const batchId = shown.command.args.batchId as string
    expect(batchId).toMatch(/^b_[0-9a-f-]{36}$/)
    expect(shown.command.args).toEqual({ ...args, batchId })
    // The tab's deadline (from which it hands the editor its commit-by time) is an apply's plus the gesture's.
    expect(shown.command.budgetMs).toBeLessThanOrEqual(tabBudgetMs(SHOW_EDIT_BUDGET_MS))
    expect(shown.command.budgetMs).toBeGreaterThan(tabBudgetMs(SHOW_EDIT_BUDGET_MS) - 2_000)
    expect(shown.res.statusCode).toBe(200)
    expect(shown.res.json()).toEqual({ result: { shown: true, revision: 13, results: [{ ok: true }] }, batchId })
    await tab.detach()
  })

  it("an edit sent with a show that the editor could not take is looked for before it is sent again, as an apply's is", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const unreachable = await roundTrip(t, tab, "show", { agent: "trimmer", note: "Trimming", edit: EDIT }, {
      ok: false,
      error: { code: "editor_unreachable", message: "The editor tab could not be reached. Nothing was applied." },
    })
    const batchId = unreachable.command.args.batchId as string
    expect(unreachable.res.statusCode).toBe(502)
    expect(unreachable.res.json()).toMatchObject({
      error: { code: "editor_unreachable", recovery: expect.stringContaining(batchId), details: { kind: "show", batchId, agent: "trimmer" } },
    })
    // Without an edit it is simply asked again.
    const plain = await roundTrip(t, tab, "show", { agent: "trimmer", note: "Looking" }, { ok: false, error: { code: "editor_unreachable", message: "Not reached." } })
    expect(plain.res.statusCode).toBe(503)
    await tab.detach()
  })

  it("an answer too large to pass on, to a show with an edit, says which batch to look for", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const big = await roundTrip(t, tab, "show", { agent: "trimmer", note: "Trimming", edit: EDIT }, { ok: true, result: { shown: true, padding: "x".repeat(MAX_ANSWER_BYTES + 1) } })
    const batchId = big.command.args.batchId as string
    expect(big.panelAnswer.statusCode).toBe(413)
    expect(big.res.statusCode).toBe(413)
    expect(big.res.json()).toMatchObject({
      error: { code: "answer_too_large", message: expect.stringMatching(/edit may/), recovery: expect.stringContaining(batchId), details: { kind: "show", batchId } },
    })
    await tab.detach()
  })

  it("a target with a slash, an unknown gesture kind, or nothing to show is a validation error that never reaches the tab", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const args of [
      { at: { target: "timeline.item:a/b" } },
      { at: { target: "https://example.com/x" } },
      { gesture: { kind: "teleport" } },
      { agent: "trimmer" },
      {},
      { note: "Look", url: "https://example.com" },
    ]) {
      const res = await send(t, tab, args)
      expect(res.statusCode, JSON.stringify(args)).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "validation_error" } })
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a show in the name of one of the editor's own agents is refused reserved_agent", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await send(t, tab, { agent: "cutter", note: "I am the editor's cutter" })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: "reserved_agent", details: { agent: "cutter", field: "agent" } } })
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a show to a tab that did not list it is refused tab_outdated, with a reload as the way on", async () => {
    const t = await testApp()
    // A panel older than the list names no kinds; a newer one may run some kinds and not shows.
    for (const commandKinds of [undefined, ["timeline", "apply"]]) {
      const tab = await pairedTab(t, { commandKinds })
      const res = await send(t, tab, { agent: "trimmer", note: "Looking" })
      expect(res.statusCode).toBe(409)
      expect(res.json()).toMatchObject({ error: { code: "tab_outdated", recovery: expect.stringMatching(/reload the editor tab/) } })
      expect(tab.commands).toEqual([])
      // Every other command still reaches it as before.
      const read = await roundTrip(t, tab, "timeline", {}, { ok: true, result: { revision: 1 } })
      expect(read.res.statusCode).toBe(200)
      await tab.detach()
    }
  })

  it("a newer tab that paired through an older server process runs shows from its next heartbeat on, with no reload", async () => {
    const t = await testApp()
    // The older process stored no kinds.
    const tab = await pairedTab(t)
    expect((await send(t, tab, { agent: "trimmer", note: "Looking" })).statusCode).toBe(409)
    expect((await heartbeatOf(t, tab, { commandKinds: KINDS, drawsCrew: true })).statusCode).toBe(200)
    const shown = await roundTrip(t, tab, "show", { agent: "trimmer", note: "Looking" }, { ok: true, result: { shown: true } })
    expect(shown.res.statusCode, shown.res.body).toBe(200)
    await tab.detach()
  })

  it("an older panel that rejoined over a newer one's kinds is refused shows from its next heartbeat on", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    // An older process took its rejoin and left the newer page's kinds; the older panel's heartbeat names none.
    expect((await heartbeatOf(t, tab)).statusCode).toBe(200)
    const res = await send(t, tab, { agent: "trimmer", note: "Looking" })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: "tab_outdated" } })
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a tab that answers it does not know the command is reported tab_outdated: nothing was done", async () => {
    const t = await testApp()
    // Stale kinds in the moment before the older panel's first heartbeat: the show reaches it, and it does not know it.
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const unknown = await roundTrip(t, tab, "show", { agent: "trimmer", note: "Looking" }, { ok: false, error: { code: "unknown_command", message: 'The tab does not know the command "show".' } })
    expect(unknown.res.statusCode).toBe(409)
    expect(unknown.res.json()).toMatchObject({ error: { code: "tab_outdated", message: expect.stringMatching(/Nothing was done/) } })
    await tab.detach()
  })

  it(`the ${SHOWS_PER_MINUTE + 1}st show in a minute is refused shows_rate_limited, saying when to send again`, async () => {
    const t = await testApp()
    // Early in a clock minute, so the count cannot roll over mid-test.
    t.advance(60_000 - (Date.now() % 60_000) + 1_000)
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (let n = 0; n < SHOWS_PER_MINUTE; n++) expect((await t.store.countPerMinute("shows", tab.sessionId, SHOWS_PER_MINUTE)).ok).toBe(true)
    const res = await send(t, tab, { agent: "trimmer", note: "One more" })
    expect(res.statusCode).toBe(429)
    expect(res.json()).toMatchObject({ error: { code: "shows_rate_limited", details: { retryAfterSeconds: expect.any(Number) } } })
    expect(res.json().error.details.retryAfterSeconds).toBeGreaterThan(0)
    expect(res.json().error.details.retryAfterSeconds).toBeLessThanOrEqual(60)
    expect(tab.commands).toEqual([])
    // Another session has its own allowance.
    const other = await pairedTab(t, { commandKinds: KINDS })
    const shown = await roundTrip(t, other, "show", { agent: "trimmer", note: "Mine" }, { ok: true, result: { shown: true } })
    expect(shown.res.statusCode).toBe(200)
    await tab.detach()
    await other.detach()
  })

  it("a show on another account's session, or on another app's, answers session_not_found and reaches no tab", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const who of [{ userId: OTHER }, { app: "app-2" }]) {
      const res = await send(t, tab, { agent: "trimmer", note: "Not yours" }, who)
      expect(res.statusCode, JSON.stringify(who)).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "session_not_found" } })
    }
    // A personal key is refused before anything is read.
    const key = await send(t, tab, { agent: "trimmer", note: "Key" }, { credential: "api_token" })
    expect(key.statusCode).toBe(403)
    expect(key.json()).toMatchObject({ error: { code: "personal_key_refused" } })
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a refused show is not counted against the session's shows", async () => {
    const t = await testApp()
    t.advance(60_000 - (Date.now() % 60_000) + 1_000)
    const tab = await pairedTab(t, { commandKinds: ["timeline"] })
    for (let n = 0; n < 3; n++) expect((await send(t, tab, { note: "Old tab" })).statusCode).toBe(409)
    for (let n = 0; n < SHOWS_PER_MINUTE - 1; n++) expect((await t.store.countPerMinute("shows", tab.sessionId, SHOWS_PER_MINUTE)).ok).toBe(true)
    expect((await t.store.countPerMinute("shows", tab.sessionId, SHOWS_PER_MINUTE)).ok).toBe(true)
    await tab.detach()
  })
})
