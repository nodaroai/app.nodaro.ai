// What an outside agent, and the app it connects through, may put in front of the person: never the editor's own
// agents' ids, never a web address in a label, and an app name or agent title only when it can be shown as it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { ME, PROJECT, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab, roundTrip, type Tab } from "./editor-agent-agent-kit.js"

let open: TestApp | null = null
beforeEach(() => {
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
})
afterEach(async () => {
  vi.unstubAllEnvs()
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

const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
const OPS = [{ op: "trimItem", id: "i1" }]
const ITEMS = [{ assetId: "asset-1", url: "https://cdn.example.com/videos/a.mp4", name: "a.mp4", mime: "video/mp4" }]
const BATCH = "b_00000000-0000-4000-8000-000000000001"

const command = (t: TestApp, tab: Pick<Tab, "sessionId">, kind: string, args: Record<string, unknown>) =>
  agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind, args } })

describe("the editor's own agents' ids", () => {
  it("are refused reserved_agent on every command filed under an agent: apply, undo, add_media and show", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const agent of ["cutter", "director", "lead"]) {
      for (const [kind, args] of [
        ["apply", { label: "Trim", ops: OPS, expectRevision: 1, agent }],
        ["undo", { batchId: BATCH, agent }],
        ["add_media", { items: ITEMS, agent }],
        ["show", { note: "Working", agent }],
      ] as const) {
        const res = await command(t, tab, kind, args)
        expect(res.statusCode, `${kind} ${agent}`).toBe(400)
        expect(res.json()).toMatchObject({ error: { code: "reserved_agent", details: { agent, field: "agent" } } })
      }
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("an id that is one of their names in any of the editor's languages, or holds the platform's name, is refused the same way", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const agent of ["assistant", "asistente", "b-roll", "nodaro-bot", "n0daro", "d1rector", "1ead"]) {
      for (const [kind, args] of [
        ["apply", { label: "Trim", ops: OPS, expectRevision: 1, agent }],
        ["undo", { batchId: BATCH, agent }],
        ["add_media", { items: ITEMS, agent }],
        ["show", { note: "Working", agent }],
      ] as const) {
        const res = await command(t, tab, kind, args)
        expect(res.statusCode, `${kind} ${agent}`).toBe(400)
        expect(res.json()).toMatchObject({ error: { code: "reserved_agent", details: { agent, field: "agent" } } })
        expect(res.json().error.message, `${kind} ${agent}`).toContain("name")
        expect(res.json().error.recovery, `${kind} ${agent}`).toContain("An undo may leave out agent")
      }
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("an undo by its batch id alone still reaches the tab, whoever filed the batch", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const undone = await roundTrip(t, tab, "undo", { batchId: BATCH }, { ok: true, result: { undone: true, batchId: BATCH } })
    expect(undone.res.statusCode, undone.res.body).toBe(200)
    expect(undone.command.args).toMatchObject({ batchId: BATCH, agent: "agent" })
    await tab.detach()
  })
})

describe("an edit's label", () => {
  it("is refused with a web address in it, however it is hidden, and never reaches the tab", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const label of ["See evil.com", "evil͏.com", "https：//x"]) {
      for (const [kind, args] of [
        ["apply", { label, ops: OPS, expectRevision: 1 }],
        ["add_media", { items: ITEMS, label }],
      ] as const) {
        const res = await command(t, tab, kind, args)
        expect(res.statusCode, `${kind} ${label}`).toBe(400)
        expect(res.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringContaining("no web address") } } })
      }
    }
    expect(tab.commands).toEqual([])
    const plain = await roundTrip(t, tab, "apply", { label: "Trim 2.5 s. Then fade", ops: OPS, expectRevision: 1 }, { ok: true, result: { revision: 2 } })
    expect(plain.res.statusCode, plain.res.body).toBe(200)
    await tab.detach()
  })

  it("may name a media file, but not an address that ends like one", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const label of ["see evil.mov/login", "www.intro.mov", "intro.mov.com"]) {
      const res = await command(t, tab, "apply", { label, ops: OPS, expectRevision: 1 })
      expect(res.statusCode, label).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringContaining("label: no web address") } } })
    }
    expect(tab.commands).toEqual([])
    const named = await roundTrip(t, tab, "apply", { label: "Trimmed intro.mov", ops: OPS, expectRevision: 1 }, { ok: true, result: { revision: 2 } })
    expect(named.res.statusCode, named.res.body).toBe(200)
    expect(named.command.args).toMatchObject({ label: "Trimmed intro.mov" })
    await tab.detach()
  })
})

/** Names that cannot be shown as written, each with what an agent that gives one is told. */
const UNSHOWABLE: ReadonlyArray<readonly [string, string, string]> = [
  ["a right-to-left override that shows another name", "\u202Egnp.moc.elpmaxe", "printable characters only"],
  ["only a zero-width space", "\u200B", "printable characters only"],
  ["only the braille blank", "\u2800", "a name with letters or digits"],
  ["only a Hangul filler", "\u3164", "a name with letters or digits"],
  ["a next-line control", "clip\u0085one.mp4", "printable characters only"],
  ["a line separator", "clip\u2028one.mp4", "printable characters only"],
  ["a blank letter between two words", "evil.com\u2800intro.mov", "no blank characters"],
  ["10 combining marks on one letter", `a${"\u0301".repeat(10)}.png`, "at most 4 combining marks"],
  ["more than 255 characters", `${"\u{1F600}".repeat(300)}.png`, "at most 255 characters"],
]

describe("an added file's name", () => {
  /** A name the agent gives (no `nameFrom`, or `nameFrom: "agent"`). */
  const itemNamed = (name: string, nameFrom?: "agent") => [{ ...ITEMS[0], name, ...(nameFrom ? { nameFrom } : {}) }]
  const MADE = "video-asset-1.mp4"
  /** The stored file's own name, as the MCP tool marks it, with the name made for the file beside it. */
  const storedNamed = (name: string, madeName: string | null = MADE) => [{ ...ITEMS[0], name, nameFrom: "stored", ...(madeName !== null ? { madeName } : {}) }]

  it("the agent gives is refused when it reads as a web address, naming the item, and never reaches the tab", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const name of ["evil.com", "see evil.mov/login", "www.intro.mov", "intro.mov.com", "https://a.b/intro.mov", "photo.jfif"]) {
      for (const items of [itemNamed(name), itemNamed(name, "agent")]) {
        const res = await command(t, tab, "add_media", { items })
        expect(res.statusCode, name).toBe(400)
        expect(res.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringContaining("items.0.name: no web address") } } })
      }
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it.each(UNSHOWABLE)("the agent gives with %s is refused, saying why", async (_what, name, why) => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await command(t, tab, "add_media", { items: itemNamed(name) })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringContaining(`items.0.name: ${why}`) } } })
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("the agent gives is counted in characters, not in UTF-16 units: 200 emoji and an extension are taken", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const name = `${"\u{1F600}".repeat(200)}.png`
    const added = await roundTrip(t, tab, "add_media", { items: itemNamed(name) }, { ok: true, result: { added: 1 } })
    expect(added.res.statusCode, added.res.body).toBe(200)
    expect(added.command.args.items).toEqual([{ ...ITEMS[0], name }])
    await tab.detach()
  })

  it("the agent gives may be a media file's name", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const name of ["IMG_1234.HEIC", "take.2.mov", "Screen Recording 2026-12-01 at 10.32.11.mov", "voice over (final).wav"]) {
      const added = await roundTrip(t, tab, "add_media", { items: itemNamed(name) }, { ok: true, result: { added: 1 } })
      expect(added.res.statusCode, `${name}: ${added.res.body}`).toBe(200)
      expect(added.command.args).toMatchObject({ items: [{ name }] })
      expect(added.res.json().renamed).toBeUndefined()
    }
    await tab.detach()
  })

  it("the person stored is never refused: one that reads as a web address reaches the tab as the name made for the file, and the answer says so", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const name of ["site.com - clip.mp4", "photo.jfif", "www.example.com_video.mp4", "see evil.mov/login", ...UNSHOWABLE.map(([, raw]) => raw)]) {
      const added = await roundTrip(t, tab, "add_media", { items: storedNamed(name) }, { ok: true, result: { added: 1 } })
      expect(added.res.statusCode, `${name}: ${added.res.body}`).toBe(200)
      // The tab gets the file under the made name, and nothing of how it was named.
      expect(added.command.args.items).toEqual([{ ...ITEMS[0], name: MADE }])
      expect(added.res.json()).toMatchObject({ renamed: [{ assetId: ITEMS[0].assetId, name: MADE }] })
    }
    await tab.detach()
  })

  it("the person stored is never refused for its length: one over 255 characters is cut, by character", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const [name, shown] of [
      [`${"\u{1F600}".repeat(200)}.png`, `${"\u{1F600}".repeat(200)}.png`],
      [`${"\u{20000}".repeat(130)}.png`, `${"\u{20000}".repeat(130)}.png`],
      ["\u{20000}".repeat(300), "\u{20000}".repeat(255)],
    ]) {
      const added = await roundTrip(t, tab, "add_media", { items: storedNamed(name) }, { ok: true, result: { added: 1 } })
      expect(added.res.statusCode, added.res.body).toBe(200)
      expect(added.command.args.items).toEqual([{ ...ITEMS[0], name: shown }])
      expect(added.res.json().renamed).toBeUndefined()
    }
    await tab.detach()
  })

  it("a dotted stem keeps the person's stored name unless a dot in it comes before a real top-level domain; the agent's own name is held to the strict rule", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const kept = await roundTrip(t, tab, "add_media", { items: storedNamed("interview.raw.mp4") }, { ok: true, result: { added: 1 } })
    expect(kept.command.args.items).toEqual([{ ...ITEMS[0], name: "interview.raw.mp4" }])
    const renamed = await roundTrip(t, tab, "add_media", { items: storedNamed("examplebank.com.raw.mp4") }, { ok: true, result: { added: 1 } })
    expect(renamed.command.args.items).toEqual([{ ...ITEMS[0], name: MADE }])
    const refused = await command(t, tab, "add_media", { items: itemNamed("interview.raw.mp4") })
    expect(refused.statusCode).toBe(400)
    expect(refused.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringContaining("items.0.name: no web address") } } })
    await tab.detach()
  })

  it("the person stored is kept when it can be shown, with no word of a name made for it", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const added = await roundTrip(t, tab, "add_media", { items: storedNamed("interview (final).mov") }, { ok: true, result: { added: 1 } })
    expect(added.res.statusCode, added.res.body).toBe(200)
    expect(added.command.args.items).toEqual([{ ...ITEMS[0], name: "interview (final).mov" }])
    expect(added.res.json().renamed).toBeUndefined()
    await tab.detach()
  })

  it("the person stored comes with a made name that can itself be shown, or the call is refused", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const items of [storedNamed("clip.mp4", null), storedNamed("site.com - clip.mp4", "evil.com")]) {
      const res = await command(t, tab, "add_media", { items })
      expect(res.statusCode, JSON.stringify(items)).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringContaining("items.0.madeName") } } })
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })
})

describe("the app name and the agent title a tab is handed", () => {
  /** A session opened with these names, and what pairing then a rejoin hand the tab. */
  async function handed(t: TestApp, clientName: string, agentName: string | null) {
    const created = await t.store.create({ userId: ME, appId: "app-1", clientName, agentName, grant: "read", projectId: PROJECT })
    const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
    expect(pair.statusCode, pair.body).toBe(200)
    const rejoin = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${created.sessionId}/rejoin`,
      headers: jwt(),
      payload: { rejoinToken: pair.json().rejoinToken, projectId: PROJECT, editorReady: true },
    })
    expect(rejoin.statusCode, rejoin.body).toBe(200)
    const pick = (body: { clientName: unknown; agentName: unknown }) => ({ clientName: body.clientName, agentName: body.agentName })
    expect(pick(rejoin.json())).toEqual(pick(pair.json()))
    const view = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${created.sessionId}` })
    // An account holds only so many open sessions.
    await t.store.end(created.sessionId, "closed_by_agent", "agent")
    return { ...pick(pair.json()), view: view.json() as Record<string, unknown> }
  }

  it("are handed as they are when they can be shown", async () => {
    const t = await testApp()
    expect(await handed(t, "Example App", "Research helper")).toMatchObject({ clientName: "Example App", agentName: "Research helper" })
  })

  it("an app name may begin with one dotted word: it is handed as it is", async () => {
    const t = await testApp()
    for (const clientName of ["Example.ai", "evil.com", "Example.ai Studio"]) {
      expect(await handed(t, clientName, null), clientName).toMatchObject({ clientName, agentName: null })
    }
  })

  it("an app name that is reserved or a look-alike of one, carries a scheme, a path or an @, a dotted word after the first, a dot that is not a full stop, mixes scripts, holds a blank letter or shows nothing is handed as \"\" (an outside app)", async () => {
    const t = await testApp()
    for (const clientName of [
      "Nodaro Helper",
      "Nodaro.ai",
      "NODAR0",
      "Assistant",
      "Regie",
      "https://example.com",
      "example.com/login",
      "a@b.com",
      "www.example.com",
      "Get the fix at evil.com",
      "acme.ai \u2014 verify at login.acme-support.com",
      "Example\uFF0Eai",
      "R\u0435search App",
      "Example\u3164App",
      "N\u043Edaro",
      "Nod\u034Faro",
      "\u2800",
    ]) {
      expect(await handed(t, clientName, null), clientName).toMatchObject({ clientName: "", agentName: null })
    }
  })

  it("an agent title that cannot be shown is handed as null, and the agent's own view keeps both as they were given", async () => {
    const t = await testApp()
    const out = await handed(t, "Example App", "Director️")
    expect(out).toMatchObject({ clientName: "Example App", agentName: null })
    expect(out.view).toMatchObject({ clientName: "Example App", agentName: "Director️" })
    expect(await handed(t, "Example App", "visit www.example")).toMatchObject({ agentName: null })
    // Only the app's name may be a dotted name: the agent's own title may not.
    expect(await handed(t, "Example.ai", "Example.ai")).toMatchObject({ clientName: "Example.ai", agentName: null })
    expect((await handed(t, "Nodaro Helper", null)).view).toMatchObject({ clientName: "Nodaro Helper" })
  })
})
