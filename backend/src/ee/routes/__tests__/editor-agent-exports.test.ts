/**
 * An agent's exports of the project open in the person's tab: the start and
 * every refusal, the person's once-per-session Allow (which only the person's
 * own panel can give), the panel's reports, the finished video held to a Media
 * file of the person's own, the follow read (also after the session ended),
 * the cancel that frees a start whose outcome was not known, and the switch.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { config } from "../../../lib/config.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalExportsRoutes } from "../editor-agent-internal-exports.js"
import { editorAgentExportsRoutes } from "../editor-agent-exports.js"
import { EXPORTS_PER_HOUR, keysFor, namespaceFor } from "../../lib/editor-agent/keys.js"
import type { Relay } from "../../lib/editor-agent/relay.js"
import type { ExportAsset } from "../../lib/editor-agent/export-store.js"
import { ME, OTHER, PROJECT, buildTestApp, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab, type Tab, type Who } from "./editor-agent-agent-kit.js"
import { answerAsTab, shortWait } from "./editor-agent-runs-kit.js"

const EXPORT_KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "export_start", "export_cancel"]
const ASSET = "00000000-0000-4000-8000-0000000000f1"
const NOT_MINE = "00000000-0000-4000-8000-0000000000f2"

const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeAll(() => {
  config.EDITOR_AGENT_FEATURES = ["crew", "export"]
})
afterAll(() => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
})

const apps: TestApp[] = []
afterEach(async () => {
  for (const t of apps.splice(0)) await t.app.close()
})

/** What the asset check was asked, and what it answers: ASSET is the person's video, anything else is not. */
const assetAsks: Array<{ userId: string; assetId: string; since: number }> = []
const fakeAsset = async (userId: string, assetId: string, since: number, tab: { seconds?: number; width?: number; height?: number }): Promise<ExportAsset | null> => {
  assetAsks.push({ userId, assetId, since })
  if (userId !== ME || assetId !== ASSET) return null
  return { assetId, name: "nodaro-edit.mp4", bytes: 4_200_000, seconds: tab.seconds ?? null, width: tab.width ?? null, height: tab.height ?? null }
}

async function exportsApp(opts: { exportsOn?: boolean; relayOf?: (real: Relay) => Relay } = {}): Promise<TestApp> {
  const on = opts.exportsOn ?? true
  const t = await buildTestApp(async (app, deps) => {
    const relay = opts.relayOf ? opts.relayOf(deps.relay) : deps.relay
    await app.register(editorAgentRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs, exports: deps.exports })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay, crew: true, runs: deps.runs, runsOn: false, exports: deps.exports, exportsOn: on })
    await app.register(editorAgentExportsRoutes, {
      store: deps.store,
      exports: deps.exports,
      exportsOn: on,
      asset: fakeAsset,
      version: async (_userId: string, _projectId: string | null, version: number | undefined) => (version === undefined ? { version: null, versionNote: "not_saved" } : version === 12 ? { version: { number: 12 }, versionNote: null } : { version: null, versionNote: "not_verified" }),
    })
    await app.register(editorAgentInternalExportsRoutes, { store: deps.store, relay, exports: deps.exports, exportsOn: on })
  })
  apps.push(t)
  return t
}

const exportsUrl = (sid: string) => `/v1/editor-agent/internal/sessions/${sid}/exports`
const panelHeaders = (tab: Pick<Tab, "panelSecret">, userId = ME) => ({ ...jwt(userId), "x-editor-panel": tab.panelSecret })

/** An agent's call answered as the tab with `answer`: the command the tab got, and the agent's answer. */
async function answered(t: TestApp, tab: Tab, request: Parameters<typeof agentInject>[1], answer: Record<string, unknown>, who: Who = {}) {
  const before = tab.commands.length
  const call = agentInject(t, request, who)
  await until(() => tab.commands.length > before)
  const command = tab.commands.at(-1)!
  const replied = await answerAsTab(t, tab, command, answer)
  expect(replied.statusCode, replied.body).toBe(204)
  return { command, res: await call }
}

/** A start, answered by the tab with `answer` (by default: it waits for the person). */
function start(t: TestApp, tab: Tab, answer: Record<string, unknown> = { ok: true, result: { state: "awaiting_person" } }, body: Record<string, unknown> = { expectRevision: 57 }) {
  return answered(t, tab, { method: "POST", url: exportsUrl(tab.sessionId), payload: body }, answer)
}

const allow = (t: TestApp, tab: Tab, eid: string, headers: Record<string, string> = panelHeaders(tab)) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/exports/${eid}/allow`, headers, payload: {} })

const report = (t: TestApp, tab: Tab, eid: string, body: Record<string, unknown>) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/exports/${eid}`, headers: panelHeaders(tab), payload: body })

const read = (t: TestApp, tab: Tab, eid: string, who: Who = {}) => agentInject(t, { method: "GET", url: `${exportsUrl(tab.sessionId)}/${eid}` }, who)

const exportTab = (t: TestApp, opts: Parameters<typeof pairedTab>[1] = {}) => pairedTab(t, { commandKinds: EXPORT_KINDS, ...opts })

describe("starting an export", () => {
  it("relays export_start with the checked revision and settings, and waits for the person until they allowed exports in this session", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { command, res } = await start(t, tab, undefined, { expectRevision: 57, size: "720", quality: "standard" })
    expect(command.kind).toBe("export_start")
    expect(command.args).toMatchObject({ expectRevision: 57, size: "720", quality: "standard", awaitingPerson: true })
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json() as { exportId: string; state: string }
    expect(body.exportId).toBe(command.args.exportId)
    expect(body.state).toBe("awaiting_person")
    expect((await t.exports.exportOf(tab.sessionId, body.exportId))?.state).toBe("awaiting_person")
  })

  it("the person's Allow starts it and holds for the session: the next export does not ask", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const first = (await start(t, tab)).res.json() as { exportId: string }
    const allowed = await allow(t, tab, first.exportId)
    expect(allowed.statusCode, allowed.body).toBe(200)
    expect(allowed.json()).toEqual({ exportId: first.exportId, state: "starting" })
    expect((await report(t, tab, first.exportId, { seq: 1, state: "failed", reason: "render_failed" })).statusCode).toBe(204)
    const second = await start(t, tab, { ok: true, result: { state: "rendering" } })
    expect(second.command.args).toMatchObject({ awaitingPerson: false })
    expect(second.res.json()).toMatchObject({ state: "rendering" })
  })

  it("an agent cannot allow: the Allow route refuses every caller but the person's own sign-in with the panel secret", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    // The MCP hop, an app token and another account: none of them allows.
    const hop = await agentInject(t, { method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/exports/${exportId}/allow`, payload: {} })
    expect(hop.statusCode).toBe(403)
    const appToken = await allow(t, tab, exportId, { "x-test-user": ME, "x-test-kind": "app_token", "x-editor-panel": tab.panelSecret })
    expect(appToken.statusCode).toBe(403)
    const other = await allow(t, tab, exportId, panelHeaders(tab, OTHER))
    expect(other.statusCode).toBeGreaterThanOrEqual(400)
    const noSecret = await allow(t, tab, exportId, jwt())
    expect(noSecret.statusCode).toBeGreaterThanOrEqual(400)
    // And no route of the agent's side allows either.
    const internal = await agentInject(t, { method: "POST", url: `${exportsUrl(tab.sessionId)}/${exportId}/allow`, payload: {} })
    expect(internal.statusCode).toBe(404)
    expect((await t.exports.sessionExports(tab.sessionId)).allowed).toBe(false)
    expect((await t.exports.exportOf(tab.sessionId, exportId))?.state).toBe("awaiting_person")
  })

  it("a report never moves an export the person has not allowed to going", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    const going = await report(t, tab, exportId, { seq: 1, state: "rendering", progress: 0.1 })
    expect(going.statusCode).toBe(409)
    expect(going.json().error.code).toBe("export_not_allowed")
    const declined = await report(t, tab, exportId, { seq: 2, state: "declined", by: "person" })
    expect(declined.statusCode).toBe(204)
    expect((await t.exports.exportOf(tab.sessionId, exportId))?.state).toBe("declined")
  })

  it("one export at a time per session", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    const second = await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })
    expect(second.statusCode).toBe(409)
    expect(second.json().error).toMatchObject({ code: "export_busy", details: { exportId } })
    expect(second.json().error.recovery).toContain("editor_get_export")
  })

  it("none while an agent's Edit with AI run holds the tab", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    await t.server.client().hset(keysFor(namespaceFor("https://app.test.example")).runs(tab.sessionId), "active", "run_x")
    const res = await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("run_busy")
    expect(tab.commands).toHaveLength(0)
  })

  it(`at most ${EXPORTS_PER_HOUR} starts an hour per account; a refused one is not counted`, async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    for (let i = 0; i < EXPORTS_PER_HOUR; i += 1) {
      const meta = { exportId: `exp_00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, expectRevision: 1, settings: { size: "project", quality: "high" } as const, projectId: null, by: { sessionId: tab.sessionId, userId: ME, appId: "app-1", clientName: "x" }, createdAt: Date.now() }
      expect(await t.exports.start(tab.sessionId, meta)).toEqual({ state: "awaiting_person" })
      expect(await t.exports.end(tab.sessionId, meta.exportId, "failed", "render_failed")).toBe("done")
    }
    const over = await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })
    expect(over.statusCode).toBe(429)
    expect(over.json().error.code).toBe("exports_rate_limited")
    expect(over.json().error.details.retryAfterSeconds).toBeGreaterThan(0)
    expect(tab.commands).toHaveLength(0)
  })

  it("a start the tab refused is failed and given back to the hour, and the tab's refusal is passed on in its code", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { command, res } = await start(t, tab, { ok: false, error: { code: "export_unavailable_here", message: "no", details: { missing: "page" } } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "export_unavailable_here", details: { missing: "page" } })
    const record = await t.exports.exportOf(tab.sessionId, String(command.args.exportId))
    expect(record).toMatchObject({ state: "failed", reason: "unavailable_here" })
    const hour = keysFor(namespaceFor("https://app.test.example")).exportBudget(ME, Math.floor(Date.now() / 3_600_000))
    expect(await t.server.client().get(hour)).toBe("0")
    // The slot is free again.
    expect((await t.exports.sessionExports(tab.sessionId)).active).toBeNull()
  })

  it("a start the tab refused with a code of its own is kept with a reason from the closed list", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { command } = await start(t, tab, { ok: false, error: { code: "made_up_by_the_tab", message: "no" } })
    expect(await t.exports.exportOf(tab.sessionId, String(command.args.exportId))).toMatchObject({ state: "failed", reason: "refused" })
  })

  it("after the person's Not now, the session's next export is refused without reaching the tab", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    expect((await report(t, tab, exportId, { seq: 1, state: "declined", by: "person" })).statusCode).toBe(204)
    const sent = tab.commands.length
    const again = await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })
    expect(again.statusCode).toBe(409)
    expect(again.json().error.code).toBe("exports_declined")
    expect(tab.commands).toHaveLength(sent)
  })

  it("after two asks the person never answered, the session's next export is refused without reaching the tab", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    for (let i = 0; i < 2; i += 1) {
      const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
      expect((await report(t, tab, exportId, { seq: 1, state: "cancelled", by: "agent" })).statusCode).toBe(204)
    }
    const sent = tab.commands.length
    const again = await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })
    expect(again.statusCode).toBe(409)
    expect(again.json().error.code).toBe("exports_unanswered")
    expect(again.json().error.recovery).toMatch(/new session/)
    expect(tab.commands).toHaveLength(sent)
  })

  it("a waiting export tells the tab how long the person has to answer", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { command } = await start(t, tab)
    expect(command.args.waitMs).toBe(600_000)
  })

  it("a moved timeline is said in an export's words", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { res } = await start(t, tab, { ok: false, error: { code: "revision_changed", message: "moved", details: { revision: 60 } } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "export_revision_changed", details: { revision: 60 } })
    expect(res.json().error.recovery).toContain("expect_revision")
  })

  it("refuses before anything is sent: a read grant, a read-only session, a panel older than exports, a missing revision", async () => {
    const t = await exportsApp()
    const readOnlyGrant = await exportTab(t)
    const r1 = await agentInject(t, { method: "POST", url: exportsUrl(readOnlyGrant.sessionId), payload: { expectRevision: 1 } }, { scopes: ["editor:read"] })
    expect(r1.json().error.code).toBe("editor_not_granted")
    const readSession = await exportTab(t, { grant: "read" })
    expect((await agentInject(t, { method: "POST", url: exportsUrl(readSession.sessionId), payload: { expectRevision: 1 } })).json().error.code).toBe("read_only_session")
    const old = await pairedTab(t, { commandKinds: ["timeline", "apply"] })
    expect((await agentInject(t, { method: "POST", url: exportsUrl(old.sessionId), payload: { expectRevision: 1 } })).json().error.code).toBe("tab_outdated")
    expect((await agentInject(t, { method: "POST", url: exportsUrl(readOnlyGrant.sessionId), payload: {} })).json().error.code).toBe("validation_error")
    for (const tab of [readOnlyGrant, readSession, old]) expect(tab.commands).toHaveLength(0)
  })

  it("an outcome not known keeps the slot and says to read first; a cancel the tab does not hold frees it", async () => {
    const wait = shortWait(["export_start"], 600)
    const t = await exportsApp({ relayOf: wait.relayOf })
    const tab = await exportTab(t)
    const res = await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })
    expect(res.statusCode).toBe(504)
    expect(res.json().error.code).toBe("tab_not_responding")
    expect(res.json().error.recovery).toContain("editor_get_export")
    const exportId = String(tab.commands.at(-1)!.args.exportId)
    expect(res.json().error.details).toMatchObject({ kind: "export_start", exportId })
    expect((await t.exports.exportOf(tab.sessionId, exportId))?.state).toBe("awaiting_person")
    expect((await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 57 } })).json().error.code).toBe("export_busy")
    wait.active = false
    const cancel = await answered(t, tab, { method: "POST", url: `${exportsUrl(tab.sessionId)}/${exportId}/cancel`, payload: {} }, { ok: false, error: { code: "export_not_found", message: "not held" } })
    expect(cancel.command.kind).toBe("export_cancel")
    expect(cancel.res.json()).toEqual({ exportId, state: "interrupted" })
    expect((await t.exports.sessionExports(tab.sessionId)).active).toBeNull()
  })

  it("a cancel the tab takes reads cancelling; an ended export's cancel changes nothing", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    const cancel = await answered(t, tab, { method: "POST", url: `${exportsUrl(tab.sessionId)}/${exportId}/cancel`, payload: {} }, { ok: true, result: { exportId, state: "cancelling" } })
    expect(cancel.res.json()).toEqual({ exportId, state: "cancelling" })
    await report(t, tab, exportId, { seq: 1, state: "cancelled", by: "agent" })
    const again = await agentInject(t, { method: "POST", url: `${exportsUrl(tab.sessionId)}/${exportId}/cancel`, payload: {} })
    expect(again.json()).toEqual({ exportId, state: "cancelled" })
  })
})

describe("following an export", () => {
  async function allowedExport(t: TestApp, tab: Tab) {
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    expect((await allow(t, tab, exportId)).statusCode).toBe(200)
    return exportId
  }

  it("a finished export names a Media file of the person's own by id, never an address, with its version", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    expect((await report(t, tab, exportId, { seq: 1, state: "rendering", progress: 0.4 })).statusCode).toBe(204)
    const mid = (await read(t, tab, exportId)).json()
    expect(mid).toMatchObject({ exportId, state: "rendering", progress: 0.4, tab: "connected", asset: null })
    const done = await report(t, tab, exportId, { seq: 2, state: "done", assetId: ASSET, version: 12, seconds: 93.4, width: 1920, height: 1080 })
    expect(done.statusCode, done.body).toBe(204)
    const view = (await read(t, tab, exportId)).json()
    expect(view).toMatchObject({
      state: "done",
      asset: { assetId: ASSET, name: "nodaro-edit.mp4", bytes: 4_200_000, seconds: 93.4, width: 1920, height: 1080 },
      version: { number: 12 },
      settings: { size: "project", quality: "high" },
    })
    expect(JSON.stringify(view)).not.toMatch(/https?:|blob:|data:/)
    expect(assetAsks.at(-1)).toMatchObject({ userId: ME, assetId: ASSET })
  })

  it("a finished export naming a file that is not the person's video is refused and changes nothing; done needs a file", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    const wrong = await report(t, tab, exportId, { seq: 1, state: "done", assetId: NOT_MINE })
    expect(wrong.statusCode).toBe(422)
    expect(wrong.json().error.code).toBe("export_asset_not_found")
    expect((await t.exports.exportOf(tab.sessionId, exportId))?.state).toBe("starting")
    const without = await report(t, tab, exportId, { seq: 2, state: "done" })
    expect(without.statusCode).toBe(400)
  })

  it("an unverified version is kept as none, with why", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    await report(t, tab, exportId, { seq: 1, state: "done", assetId: ASSET, version: 99 })
    expect((await read(t, tab, exportId)).json()).toMatchObject({ version: null, versionNote: "not_verified" })
  })

  it("keeps the newest report only, an end is final, and an unknown reason is kept as none", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    await report(t, tab, exportId, { seq: 5, state: "uploading", progress: 0.5 })
    const stale = await report(t, tab, exportId, { seq: 3, state: "rendering", progress: 0.9 })
    expect(stale.statusCode).toBe(409)
    expect(stale.json().error).toMatchObject({ code: "export_report_stale", details: { seq: 5 } })
    expect((await t.exports.exportOf(tab.sessionId, exportId))?.state).toBe("uploading")
    expect((await report(t, tab, exportId, { seq: 6, state: "failed", reason: "something new" })).statusCode).toBe(204)
    expect((await t.exports.exportOf(tab.sessionId, exportId))).toMatchObject({ state: "failed", reason: null })
    const after = await report(t, tab, exportId, { seq: 7, state: "rendering" })
    expect(after.statusCode).toBe(409)
    expect(after.json().error).toMatchObject({ code: "export_ended", details: { state: "failed" } })
  })

  it("another app's or account's read finds nothing", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    expect((await read(t, tab, exportId, { app: "app-2" })).json().error.code).toBe("session_not_found")
    expect((await read(t, tab, exportId, { userId: OTHER })).json().error.code).toBe("session_not_found")
    expect((await read(t, tab, "exp_00000000-0000-4000-8000-000000000000")).json().error.code).toBe("export_not_found")
  })

  it("the session's end interrupts a going export; it stays readable, and get_editor_session names it", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    const shown = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })
    expect(shown.json().export).toEqual({ exportId, state: "starting" })
    await t.store.end(tab.sessionId, "closed_by_agent", "agent")
    const view = (await read(t, tab, exportId)).json()
    expect(view).toMatchObject({ state: "interrupted", reason: "session_ended", tab: "ended" })
    expect((await t.exports.sessionExports(tab.sessionId, { afterEnd: true })).allowed).toBe(false)
  })

  it("an export that ended while the panel reloaded keeps its end, whichever of the two posts lands first", async () => {
    const t = await exportsApp()
    const held = (tab: Tab, exportId: string) =>
      t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/held-export`, headers: panelHeaders(tab), payload: { exportId } })
    const first = await exportTab(t)
    const a = await allowedExport(t, first)
    expect((await held(first, a)).json()).toEqual({ interrupted: null })
    expect((await report(t, first, a, { seq: 1, state: "done", assetId: ASSET })).statusCode).toBe(204)
    expect((await t.exports.exportOf(first.sessionId, a))?.state).toBe("done")
    const second = await exportTab(t)
    const b = await allowedExport(t, second)
    expect((await report(t, second, b, { seq: 1, state: "failed", reason: "upload_failed" })).statusCode).toBe(204)
    expect((await held(second, b)).json()).toEqual({ interrupted: null })
    expect((await t.exports.exportOf(second.sessionId, b))?.state).toBe("failed")
  })

  it("takes no seq above the bound", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    expect((await report(t, tab, exportId, { seq: 2_147_483_648, state: "rendering" })).statusCode).toBe(400)
    expect((await report(t, tab, exportId, { seq: 2_147_483_647, state: "rendering" })).statusCode).toBe(204)
  })

  it("a reloaded tab holding none interrupts the export it lost", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const exportId = await allowedExport(t, tab)
    const held = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/held-export`, headers: panelHeaders(tab), payload: { exportId: null } })
    expect(held.json()).toEqual({ interrupted: exportId })
    expect((await t.exports.exportOf(tab.sessionId, exportId))).toMatchObject({ state: "interrupted", reason: "tab_reloaded" })
    const kept = await exportTab(t)
    const other = await allowedExport(t, kept)
    const same = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${kept.sessionId}/held-export`, headers: panelHeaders(kept), payload: { exportId: other } })
    expect(same.json()).toEqual({ interrupted: null })
  })
})

describe("the switch", () => {
  it("off: a tab that runs exports is told so with its heartbeat, and the export going ends interrupted without its allowance", async () => {
    const t = await exportsApp()
    const tab = await exportTab(t)
    const { exportId } = (await start(t, tab)).res.json() as { exportId: string }
    expect((await allow(t, tab, exportId)).statusCode).toBe(200)
    config.EDITOR_AGENT_FEATURES = ["crew"]
    try {
      const beat = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/heartbeat`, headers: panelHeaders(tab), payload: { projectId: PROJECT, commandKinds: EXPORT_KINDS } })
      expect(beat.statusCode, beat.body).toBe(200)
      expect(beat.json().agentExport).toBe("off")
      expect(await t.exports.exportOf(tab.sessionId, exportId)).toMatchObject({ state: "interrupted", reason: "export_off" })
      expect((await t.exports.sessionExports(tab.sessionId)).allowed).toBe(false)
      const plain = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/heartbeat`, headers: panelHeaders(tab), payload: { projectId: PROJECT, commandKinds: ["timeline"] } })
      expect(plain.json()).not.toHaveProperty("agentExport")
    } finally {
      config.EDITOR_AGENT_FEATURES = ["crew", "export"]
    }
    const on = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/heartbeat`, headers: panelHeaders(tab), payload: { projectId: PROJECT, commandKinds: EXPORT_KINDS } })
    expect(on.json()).not.toHaveProperty("agentExport")
  })

  it("off: no route, the session names no export, and a tab's export kinds are kept as none", async () => {
    config.EDITOR_AGENT_FEATURES = ["crew"]
    try {
      const t = await exportsApp({ exportsOn: false })
      const tab = await exportTab(t)
      expect((await t.store.load(tab.sessionId))?.panelKinds).not.toContain("export_start")
      expect((await agentInject(t, { method: "POST", url: exportsUrl(tab.sessionId), payload: { expectRevision: 1 } })).statusCode).toBe(404)
      expect((await read(t, tab, "exp_00000000-0000-4000-8000-000000000000")).statusCode).toBe(404)
      expect((await report(t, tab, "exp_00000000-0000-4000-8000-000000000000", { seq: 1, state: "rendering" })).statusCode).toBe(404)
      const shown = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })
      expect(shown.json()).not.toHaveProperty("export")
    } finally {
      config.EDITOR_AGENT_FEATURES = ["crew", "export"]
    }
  })
})
