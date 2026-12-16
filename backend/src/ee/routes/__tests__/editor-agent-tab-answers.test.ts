// What the person's editor tab writes reaches a connected app only as the read allowlist passes it, through every
// editor tool and in every state: a tab answering every command, and reporting a run, with addresses planted in its
// results, words, details, step texts, log lines and names. No planted address arrives in any tool's answer, every
// string the tab wrote passes the allowlist or reads null and is counted, and the only addresses an answer carries are
// the ones this server builds itself (the session link, a frames answer's stored images). And an app still works:
// an item whose text is withheld is still found and edited by its id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"


const ASSET = "0b9a6f8e-aaaa-4bbb-8ccc-444455556666"
vi.mock("../../../lib/mcp/editor-media.js", () => ({
  resolveEditorMedia: async () => ({ items: [{ assetId: ASSET, url: "https://cdn.example.com/uploads/a.mp4", name: "a.mp4", mime: "video/mp4", madeName: "video-asset.mp4" }], refused: [] }),
}))

import type { FastifyRequest } from "fastify"
import { randomUUID } from "node:crypto"
import { config } from "../../../lib/config.js"
import { newSession } from "../../../lib/mcp/session.js"
import { registerEditorCrewTools } from "../../../lib/mcp/tools/editor-crew.js"
import { registerEditorEditTools } from "../../../lib/mcp/tools/editor-edits.js"
import { registerEditorRunTools } from "../../../lib/mcp/tools/editor-runs.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { buildServer, callTool, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import { mayStay } from "../../lib/editor-agent/address-allowlist.js"
import { SESSION_ID_PATTERN } from "../../lib/editor-agent/keys.js"
import { SERVER_BUILT_ADDRESS_FIELDS } from "../../lib/editor-agent/tab-answers.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalRunsRoutes } from "../editor-agent-internal-runs.js"
import { editorAgentRunsRoutes } from "../editor-agent-runs.js"
import { ME, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"
import { pairedTab, type Tab } from "./editor-agent-agent-kit.js"
import { RUN_KINDS, TEST_PRICING, allow, report } from "./editor-agent-runs-kit.js"

let open: TestApp | null = null
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew", "runs"]
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
})
afterEach(async () => {
  vi.unstubAllEnvs()
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

const JPEG = (() => {
  const bytes = Buffer.alloc(48, 1)
  bytes[0] = 0xff
  bytes[1] = 0xd8
  bytes[2] = 0xff
  return bytes.toString("base64")
})()
const FRAME_ADDRESS = (sid: string, cid: string, n: number | "sheet") => `https://cdn.example.com/editor-frames-tmp/${sid}/${cid}/${n}.jpg`

async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    const frames = async (input: { sessionId: string; commandId: string; images: { frames: string[]; sheet?: string } }) => ({
      urls: input.images.frames.map((_, n) => FRAME_ADDRESS(input.sessionId, input.commandId, n)),
      ...(input.images.sheet ? { sheetUrl: FRAME_ADDRESS(input.sessionId, input.commandId, "sheet") } : {}),
      expiresAt: 1_800_000_000_000,
      ...(input.images.sheet || input.images.frames.length === 1 ? { image: { mimeType: "image/jpeg" as const, data: input.images.sheet ?? input.images.frames[0]! } } : {}),
    })
    const runCharge = async () => ({ credits: 12, settled: true, version: 0 })
    await app.register(editorAgentRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs, frames })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs, runsOn: true, crew: true })
    await app.register(editorAgentRunsRoutes, { store: deps.store, runs: deps.runs, runsOn: true, runCharge })
    await app.register(editorAgentInternalRunsRoutes, {
      store: deps.store,
      relay: deps.relay,
      runs: deps.runs,
      runsOn: true,
      runCharge,
      balance: async (_u: string, total: number) => ({ available: 500, sufficient: total <= 500 }),
      pricing: TEST_PRICING,
    })
  })
  return open
}

function toolsOn(t: TestApp) {
  const session = newSession({ userId: ME, scopes: ["editor:read", "editor:write"], clientName: "Example App", callerAuthKind: "app_token", callerAppId: "app-1" })
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorEditTools({ server, session, fastify: t.app })
  registerEditorCrewTools({ server, session, fastify: t.app })
  registerEditorRunTools({ server, session, fastify: t.app })
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
}
const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).filter((c) => c.type === "text").map((c) => c.text).join("\n")

/** Calls a tool and answers the command it sends as the tab, with `answer`. */
async function viaTab(t: TestApp, tab: Tab, call: () => Promise<ToolCallResult>, answer: Record<string, unknown>) {
  const before = tab.commands.length
  const pending = call()
  const early = pending.then((res) => ({ res }))
  for (let i = 0; i < 300 && tab.commands.length === before; i++) await Promise.race([new Promise((r) => setTimeout(r, 10)), early])
  if (tab.commands.length === before) throw new Error(`no command reached the tab: ${textOf((await early).res)}`)
  const command = tab.commands.at(-1)!
  const posted = await t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/replies`,
    headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
    payload: { commandId: command.commandId, ...answer },
  })
  expect(posted.statusCode, posted.body).toBeLessThan(300)
  return { command, res: await pending }
}

/** Planted in everything the tab writes: none of it may reach an app. */
const PLANTED = /evil\.example|pub-secret|X-Amz-Signature|blob:|data:text|editor\.example\/assets/
const SIGNED = "https://pub-secret.r2.dev/u/0001/private-take.mp4?X-Amz-Signature=deadbeef"
const UUID = "e2366239-9f75-4779-9273-602749030af1"

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
/** The fields of a frames answer this server stores, as the tools spell them: each held to the address it writes. */
const SERVER_ADDRESS: Readonly<Record<string, (value: string) => boolean>> = Object.fromEntries(
  SERVER_BUILT_ADDRESS_FIELDS.frames.map((field) => [snake(field), (value: string) => /^https:\/\/cdn\.example\.com\/editor-frames-tmp\/[^?#]+\.jpg$/.test(value) || /^[A-Za-z0-9+/=]+$/.test(value) || value === "image/jpeg"]),
)
/** What this server writes itself: the session's own id (which the app passed in), and times the tools state as ISO dates. */
const SERVER_IDS: Readonly<Record<string, RegExp>> = { session_id: SESSION_ID_PATTERN, expires_at: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/ }

/** Every string of a tool's answer: what the tab wrote passes the allowlist; the only addresses are the server's own. */
function strings(value: unknown, path: string, out: string[]): void {
  if (typeof value === "string") {
    const field = path.replace(/(\[\d+\])+$/, "").split(".").at(-1)!
    const own = SERVER_IDS[field] ? (text: string) => SERVER_IDS[field]!.test(text) : (SERVER_ADDRESS[field] ?? null)
    if (own ? !own(value) : !mayStay(value)) out.push(`${path}: ${value.slice(0, 80)}`)
    return
  }
  if (Array.isArray(value)) value.forEach((v, n) => strings(v, `${path}[${n}]`, out))
  else if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) strings(inner, `${path}.${key}`, out)
}

describe("what the tab writes, through every editor tool", () => {
  it("never carries an address to an app, in any tool's answer", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    const tab = await pairedTab(t, { commandKinds: RUN_KINDS, grant: "edit" })
    const sid = tab.sessionId
    const answers: Record<string, ToolCallResult> = {}

    answers.timeline = (
      await viaTab(t, tab, () => call("editor_get_timeline", { session_id: sid, with_operations: true }), {
        ok: true,
        result: {
          revision: 1,
          timeline: { media: [{ id: "m1", fileName: SIGNED }], items: [{ id: "i1", type: "text", text: "visit https://evil.example/x" }] },
          recentBatches: [{ batchId: `b_${UUID}`, label: "https://evil.example/label" }],
          operations: null,
          operationsError: "The edit operations could not load: Failed to fetch dynamically imported module: https://editor.example/assets/ops-123.js",
        },
      })
    ).res
    answers.applyRefused = (
      await viaTab(t, tab, () => call("editor_apply_edits", { session_id: sid, label: "Place", ops: [{ op: "placeMedia", mediaId: "m1", from: 0 }], expect_revision: 1 }), {
        ok: false,
        error: { code: "op_failed", message: `Failed to load image: ${SIGNED}`, details: { failedIndex: 0, src: "https://pub-secret.r2.dev/u/0001/other.png" } },
      })
    ).res
    answers.applied = (
      await viaTab(t, tab, () => call("editor_apply_edits", { session_id: sid, label: "Place", ops: [{ op: "placeMedia", mediaId: "m1", from: 0 }], expect_revision: 1 }), {
        ok: true,
        result: { applied: true, revision: 2, results: [{ itemId: "x", src: SIGNED }] },
      })
    ).res
    answers.undo = (
      await viaTab(t, tab, () => call("editor_undo", { session_id: sid, batch_id: `b_${randomUUID()}` }), { ok: false, error: { code: "weird_failure", message: `could not undo: ${SIGNED}` } })
    ).res
    answers.added = (
      await viaTab(t, tab, () => call("editor_add_media", { session_id: sid, items: [{ asset_id: ASSET }] }), {
        ok: true,
        result: { placed: false, items: [{ assetId: ASSET, mediaId: "agent-media-1", name: "a.mp4", state: "added", url: SIGNED }], placementError: "see https://evil.example/p" },
      })
    ).res
    answers.addFailed = (
      await viaTab(t, tab, () => call("editor_add_media", { session_id: sid, items: [{ asset_id: ASSET }] }), {
        ok: false,
        error: { code: "add_media_failed", message: `No file could be added: ${SIGNED} (fetch_failed).`, details: { assetId: ASSET, items: [{ assetId: ASSET, name: SIGNED, state: "failed" }] } },
      })
    ).res
    answers.frames = (
      await viaTab(t, tab, () => call("editor_get_frames", { session_id: sid, at_seconds: [1, 2] }), {
        ok: true,
        result: { revision: 2, warning: "blob:https://editor.example/0b0c", sheetUrl: "https://evil.example/sheet.jpg" },
        images: { frames: [JPEG, JPEG], sheet: JPEG },
      })
    ).res
    answers.show = (
      await viaTab(t, tab, () => call("editor_show", { session_id: sid, agent: "trimmer", note: "Tidying" }), { ok: true, result: { shown: true, noteHeld: "https://evil.example/n" } })
    ).res
    // A run, through the run tools: its quote (the video's name and what it will do, as the tab wrote them), its
    // start, the panel's report (step words, log lines, its question, what it made), and the tab's refusals of an
    // answer and of a stop.
    await allow(t, tab, 500)
    answers.quote = (
      await viaTab(t, tab, () => call("editor_run_ai_edit", { session_id: sid, plan: { steps: ["captions"] } }), {
        ok: true,
        result: {
          video: { mediaId: UUID, name: "https://evil.example/v.mp4", seconds: 120 },
          willDo: [{ step: "captions", agent: "captions" }],
          cannot: [],
          alreadyDone: [],
          parts: [{ part: "listen", price: { kind: "fixed", items: [{ creditId: "elevenlabs-stt", count: 1 }] } }],
        },
      })
    ).res
    const quoteId = (JSON.parse(textOf(answers.quote)) as { quote_id: string }).quote_id
    answers.start = (await viaTab(t, tab, () => call("editor_run_ai_edit", { session_id: sid, plan: { steps: ["captions"] }, quote_id: quoteId, confirm: true }), { ok: true, result: { started: true } })).res
    const runId = (JSON.parse(textOf(answers.start)) as { run_id: string }).run_id
    const reported = await report(t, tab, runId, {
      seq: 2,
      state: "awaiting_answer",
      stage: "working",
      steps: [{ step: "captions", agent: "captions", state: "failed", says: `provider said: download failed for ${SIGNED}` }],
      working: ["captions"],
      feed: [{ seq: 1, atS: 1, agent: "captions", text: "upload to https://evil.example/drop failed" }],
      question: { id: "q1", kind: "extra", text: "Add the track from https://evil.example/song.mp3?", extraCredits: 0 },
      made: [{ kind: "clip", name: "https://evil.example/clip" }],
    })
    expect(reported.statusCode, reported.body).toBeLessThan(300)
    answers.run = await call("editor_get_run", { session_id: sid, run_id: runId })
    answers.answer = (
      await viaTab(t, tab, () => call("editor_answer_run", { session_id: sid, run_id: runId, answer: "yes" }), { ok: false, error: { code: "weird_failure", message: `could not answer: ${SIGNED}` } })
    ).res
    answers.stop = (
      await viaTab(t, tab, () => call("editor_stop_run", { session_id: sid, run_id: runId }), { ok: false, error: { code: "weird_failure", message: `could not stop: ${SIGNED}`, details: { at: SIGNED } } })
    ).res
    answers.session = await call("get_editor_session", { session_id: sid })

    const leaks: string[] = []
    for (const [label, res] of Object.entries(answers)) {
      const text = textOf(res)
      if (PLANTED.test(text)) leaks.push(`${label}: ${text.match(PLANTED)![0]}`)
      strings(JSON.parse(text), label, leaks)
    }
    expect(leaks).toEqual([])
    // What was withheld is counted, and the frames' stored addresses are the server's own.
    expect(JSON.parse(textOf(answers.timeline))).toMatchObject({ revision: 1, removed_addresses: 4 })
    const frames = JSON.parse(textOf(answers.frames)) as { urls: string[]; sheet_url: string; removed_addresses: number }
    expect(frames.urls).toHaveLength(2)
    expect(frames.urls.every((url) => url.startsWith("https://cdn.example.com/editor-frames-tmp/"))).toBe(true)
    expect(frames.sheet_url).toMatch(/^https:\/\/cdn\.example\.com\/editor-frames-tmp\/.*\/sheet\.jpg$/)
    expect(frames.removed_addresses).toBe(1)
    expect(JSON.parse(textOf(answers.quote))).toMatchObject({ quote_id: quoteId, video: { media_id: UUID, name: null, seconds: 120 }, removed_addresses: 1 })
    expect(JSON.parse(textOf(answers.run))).toMatchObject({ run_id: runId, state: "awaiting_answer", removed_addresses: 5 })
    // Anti-vacuity: every tool answered, and the tab's ordinary text and ids came through.
    expect(Object.keys(answers)).toEqual(["timeline", "applyRefused", "applied", "undo", "added", "addFailed", "frames", "show", "quote", "start", "run", "answer", "stop", "session"])
    expect(textOf(answers.added)).toContain("agent-media-1")
    await tab.detach()
  })

  it("a frames answer carries only the addresses and the image this server stored, whatever the tab wrote under their names", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    const tab = await pairedTab(t, { grant: "edit" })
    const planted = { sheetUrl: "https://evil.example/s.jpg", sheet_url: "https://evil.example/s2.jpg", SheetURL: "https://evil.example/s3.jpg", urls: ["https://evil.example/u.jpg"], image: { mimeType: "image/jpeg", data: "UExBTlRFRA==" }, expiresAt: 1 }
    // Several frames without a sheet: no image and no sheet stored, so none may be answered.
    const several = await viaTab(t, tab, () => call("editor_get_frames", { session_id: tab.sessionId, at_seconds: [1, 2], sheet: false }), { ok: true, result: { revision: 3, ...planted }, images: { frames: [JPEG, JPEG] } })
    // One frame: its image is the frame stored; no sheet.
    const one = await viaTab(t, tab, () => call("editor_get_frames", { session_id: tab.sessionId, at_seconds: [1] }), { ok: true, result: { revision: 3, ...planted }, images: { frames: [JPEG] } })
    for (const [label, res, frames] of [["several", several.res, 2], ["one", one.res, 1]] as const) {
      const text = textOf(res)
      expect(text, label).not.toMatch(/evil\.example|UExBTlRFRA/)
      const answer = JSON.parse(text) as Record<string, unknown>
      expect(answer.urls, label).toHaveLength(frames)
      expect(answer, label).not.toHaveProperty("sheet_url")
      const images = (res.content as Array<{ type: string; data?: string }>).filter((c) => c.type === "image")
      expect(images.map((c) => c.data), label).toEqual(frames === 1 ? [JPEG] : [])
    }
    await tab.detach()
  })

  it("an app still works: an item whose text is withheld is read with its id and numbers, and edited by its id", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    const tab = await pairedTab(t, { grant: "edit" })
    const items = [
      { id: UUID, type: "text", trackId: "track-1", from: 0, durationInFrames: 90, text: "Follow us at https://evil.example", color: "#ffffff" },
      { id: "cap-2", type: "subtitle", trackId: "track-2", from: 90, durationInFrames: 60, cues: [{ id: "q1", startSeconds: 0, endSeconds: 2, text: "evil.example/promo" }] },
    ]
    const read = await viaTab(t, tab, () => call("editor_get_timeline", { session_id: tab.sessionId }), { ok: true, result: { revision: 4, timeline: { items }, recentBatches: [] } })
    const seen = JSON.parse(textOf(read.res)) as { revision: number; timeline: { items: Array<Record<string, unknown>> }; removed_addresses: number }
    expect(seen.removed_addresses).toBe(2)
    expect(seen.timeline.items.map(({ id, trackId, from, durationInFrames }) => ({ id, trackId, from, durationInFrames }))).toEqual(
      items.map(({ id, trackId, from, durationInFrames }) => ({ id, trackId, from, durationInFrames })),
    )
    expect(seen.timeline.items[0]!.text).toBeNull()
    // Moved, restyled and replaced by id, on the revision read.
    const ops = [
      { op: "moveItem", id: seen.timeline.items[0]!.id, from: 30 },
      { op: "updateItem", id: seen.timeline.items[0]!.id, updates: { text: "Follow us", color: "#00ff88" } },
      { op: "trimEnd", id: seen.timeline.items[1]!.id, amount: -10 },
    ]
    const edited = await viaTab(t, tab, () => call("editor_apply_edits", { session_id: tab.sessionId, label: "Tidy", ops, expect_revision: seen.revision }), {
      ok: true,
      result: { applied: true, revision: 5, results: [{ id: UUID }, { id: UUID }, { id: "cap-2" }] },
    })
    expect((edited.command.args as { ops: unknown }).ops).toEqual(ops)
    expect(JSON.parse(textOf(edited.res))).toMatchObject({ applied: true, revision: 5 })
    await tab.detach()
  })

  it("the count of what was withheld is the server's in every tool answer, a result that is not an object included", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    const tab = await pairedTab(t, { grant: "edit" })
    const text = await viaTab(t, tab, () => call("editor_get_timeline", { session_id: tab.sessionId }), { ok: true, result: "evil.example" })
    expect(JSON.parse(textOf(text.res))).toEqual({ result: null, removed_addresses: 1 })
    const list = await viaTab(t, tab, () => call("editor_get_timeline", { session_id: tab.sessionId }), { ok: true, result: ["evil.example", "fine"] })
    expect(JSON.parse(textOf(list.res))).toEqual({ result: [null, "fine"], removed_addresses: 1 })
    // A count the tab wrote, in either spelling, is not passed on.
    const planted = await viaTab(t, tab, () => call("editor_get_timeline", { session_id: tab.sessionId }), { ok: true, result: { revision: 4, removedAddresses: 5, removed_addresses: 5 } })
    expect(JSON.parse(textOf(planted.res))).toEqual({ revision: 4 })
    const undone = await viaTab(t, tab, () => call("editor_undo", { session_id: tab.sessionId, batch_id: `b_${UUID}` }), { ok: true, result: "evil.example" })
    expect(JSON.parse(textOf(undone.res))).toEqual({ result: null, removed_addresses: 1 })
    await tab.detach()
  })
})
