// @test-watches backend/src/lib/__tests__/fixtures/seedance-reference-auto-quote.json backend/src/lib/__tests__/fixtures/seedance-draft-edit-quote.json
import { describe, it, expect, afterEach } from "vitest"
import { __resetSurfaceAvailabilityForTests } from "../surface-availability"
import { patchNodeData } from "@/lib/workflow-node"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import {
  QUOTE_PROMPT_STAND_IN,
  seedanceRefQuoteRequest,
  seedanceRefQuoteKey,
  seedanceRefQuoteKeyFor,
  parseSeedanceRefQuoteKey,
  isSeedanceRefQuoteKey,
} from "../seedance-ref-quote"
import "@/components/editor/workflow-editor/video-run-start"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"

/**
 * The request a Seedance reference-video quote prices: the levers the run sends
 * and the clips the run will send, read through the run's own input resolver.
 * A clip not produced yet — no URL, or its source re-runs in this run — is
 * counted as unknown (the server quotes it at the worst case).
 */

const node = (id: string, type: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data } }) as unknown as WorkflowNode
const edge = (source: string, target: string, targetHandle: string): WorkflowEdge =>
  ({ id: `${source}->${target}:${targetHandle}`, source, target, sourceHandle: "video", targetHandle }) as WorkflowEdge

const CLIP = "https://cdn.example/clip.mp4"
const upload = node("clip", "upload-video", { url: CLIP })
const empty = node("empty", "upload-video", {})

it("quotes Edit Video Pro with its connected source, replace window and prompt", () => {
  const edit = node("edit", "edit-video-pro", { provider: "seedance-2-5", spanStart: 3, spanEnd: 12, prompt: "Change the backdrop" })
  const key = seedanceRefQuoteKeyFor(edit, [upload, edit], [edge("clip", "edit", "video")])
  expect(parseSeedanceRefQuoteKey(key!)?.runQuote).toMatchObject({
    type: "edit-video-pro", params: { provider: "seedance-2-5", videoUrl: CLIP, spanStart: 3, spanEnd: 12, prompt: "Change the backdrop" },
  })
})

describe("seedanceRefQuoteRequest — Generate Video", () => {
  const gv = (data: Record<string, unknown>) => node("gv", "generate-video", { provider: "seedance-2-5", duration: 8, ...data })

  it("names the wired clip and the levers the run sends", () => {
    const g = gv({ resolution: "720p", draft: true })
    expect(seedanceRefQuoteRequest(g, [upload, g], [edge("clip", "gv", "videoReferences")])).toEqual({
      provider: "seedance-2-5", resolution: "720p", duration: 8, draft: true, referenceVideoUrls: [CLIP],
    })
  })

  it.each([
    ["a wire into its Settings", [], [edge("ten", "gv", "settings")], {}],
    ["a Teleport pair into its Settings", ["send", "receive"], [edge("ten", "send", "in"), { ...edge("send", "receive", "in"), data: { teleporter: true } }, edge("receive", "gv", "settings")], {}],
    ["a mapping", [], [], { fieldMappings: { duration: { sourceNodeId: "ten" } } }],
  ] as const)("asks for the length its run takes through %s", (_name, pair, edges, more) => {
    const g = gv({ resolution: "720p", ...more })
    const nodes = [upload, node("ten", "duration", { seconds: 10 }), ...pair.map((id) => node(id, `teleport-${id}`, {})), g]
    expect(seedanceRefQuoteRequest(g, nodes, [edge("clip", "gv", "videoReferences"), ...edges])?.duration).toBe(10)
  })

  it("counts a wired clip with no output yet as unknown", () => {
    const g = gv({})
    expect(seedanceRefQuoteRequest(g, [empty, g], [edge("empty", "gv", "videoReferences")])).toEqual({
      provider: "seedance-2-5", resolution: "480p", duration: 8, referenceVideoUrls: [], unknownReferenceVideos: 1,
    })
  })

  it("an untouched node is quoted at the 480p it shows and its Run sends, never at the 720p a request that names no resolution is priced at", () => {
    const wires = [edge("clip", "gv", "videoReferences")]
    for (const provider of ["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5"]) {
      const g = gv({ provider })
      expect(seedanceRefQuoteRequest(g, [upload, g], wires)?.resolution, provider).toBe("480p")
      const asked = parseSeedanceRefQuoteKey(seedanceRefQuoteKeyFor(g, [upload, g], wires)!)
      expect(asked?.resolution, provider).toBe("480p")
      expect(asked?.runQuote?.params, provider).toMatchObject({ provider, resolution: "480p", referenceVideoUrls: [CLIP] })
    }
  })

  it("counts a clip whose source re-runs in this run as unknown", () => {
    const g = gv({})
    const req = seedanceRefQuoteRequest(g, [upload, g], [edge("clip", "gv", "videoReferences")], new Set(["clip", "gv"]))
    expect(req?.referenceVideoUrls).toEqual([])
    expect(req?.unknownReferenceVideos).toBe(1)
  })

  it("is undefined without a reference video, or for a model whose price does not follow the clips", () => {
    const g = gv({})
    expect(seedanceRefQuoteRequest(g, [upload, g], [])).toBeUndefined()
    const k = node("gv", "generate-video", { provider: "kling-3.0", duration: 5 })
    expect(seedanceRefQuoteRequest(k, [upload, k], [edge("clip", "gv", "videoReferences")])).toBeUndefined()
    // A clip on the start frame is not a reference video.
    expect(seedanceRefQuoteRequest(g, [upload, g], [edge("clip", "gv", "startFrame")])).toBeUndefined()
  })
})

describe("seedanceRefQuoteRequest — Seedance 2.5 reference task type", () => {
  // The server resolves the declaration by the run's own rule (it measures the
  // clips), so the editor only hands it the node's value — and only a value the
  // model takes; anything else is exactly today's request.
  const gv = (data: Record<string, unknown>) => node("gv", "generate-video", { provider: "seedance-2-5", duration: 5, aspectRatio: "16:9", ...data })
  const wires = [edge("clip", "gv", "videoReferences")]
  const today = seedanceRefQuoteRequest(gv({}), [upload, gv({})], wires)

  it("carries the node's declared value", () => {
    for (const value of ["reference", "edit", "extend"] as const) {
      const g = gv({ referenceTaskType: value })
      expect(seedanceRefQuoteRequest(g, [upload, g], wires)).toStrictEqual({ ...today, referenceTaskType: value })
    }
  })

  it("an absent, auto or unknown value is today's request, key for key", () => {
    for (const value of [undefined, "auto", "Edit", 3]) {
      const g = gv({ referenceTaskType: value })
      expect(seedanceRefQuoteRequest(g, [upload, g], wires), String(value)).toStrictEqual(today)
    }
  })

  it("a model that takes no task type sends none", () => {
    const g = node("gv", "generate-video", { provider: "seedance-2", duration: 5, referenceTaskType: "edit" })
    const plain = node("gv", "generate-video", { provider: "seedance-2", duration: 5 })
    expect(seedanceRefQuoteRequest(g, [upload, g], wires)).toStrictEqual(seedanceRefQuoteRequest(plain, [upload, plain], wires))
  })

  it("keys the declaration, so switching the setting re-quotes; no setting keeps today's key", () => {
    const edit = gv({ referenceTaskType: "edit" })
    const extend = gv({ referenceTaskType: "extend" })
    const keyOf = (g: WorkflowNode) => seedanceRefQuoteKeyFor(g, [upload, g], wires)!
    expect(new Set([keyOf(gv({})), keyOf(edit), keyOf(extend)]).size).toBe(3)
    expect(parseSeedanceRefQuoteKey(keyOf(gv({})))?.runQuote).toMatchObject({ type: "text-to-video", params: { provider: "seedance-2-5", referenceVideoUrls: [CLIP] } })
    expect(keyOf(gv({}))).not.toContain("referenceTaskType")
    expect(parseSeedanceRefQuoteKey(keyOf(edit))).toMatchObject({ ...today, referenceTaskType: "edit" })
  })

  // The editor's half of a shared fixture: a node with A reference and Duration
  // on Auto, whose run is held at the model's longest output. The server's half
  // (backend/src/ee/billing/__tests__/seedance-task-type-estimate.test.ts) posts
  // `editorRequest` to the estimate route and holds its answer, and the workflow
  // estimate of the same graph, to what that run reserves.
  it("A reference with Duration on Auto: the request is the fixture's, key for key — the one the server prices at the run's reservation", () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const fixture = JSON.parse(readFileSync(join(here, "../../../../backend/src/lib/__tests__/fixtures/seedance-reference-auto-quote.json"), "utf8")) as {
      nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>
      edges: WorkflowEdge[]
      editorRequest: Record<string, unknown>
    }
    const nodes = fixture.nodes.map((n) => node(n.id, n.type, n.data))
    const g = nodes.find((n) => n.type === "generate-video")!
    expect(g.data).toMatchObject({ referenceTaskType: "reference", duration: VIDEO_DURATION_AUTO })
    expect(seedanceRefQuoteRequest(g, nodes, fixture.edges)).toStrictEqual(fixture.editorRequest)
  })

  // The editor's half of a second shared fixture: a Seedance 2.5 DRAFT that
  // declares The video to edit, fed one 6 s clip. The server's half (the same
  // backend test file) holds the estimate route's answer to `editorRequest`,
  // the run's reservation and the workflow estimate to one figure. The request
  // carries the draft and the declaration: the server resolves both, as the run does.
  it("a draft edit: the request is the fixture's, key for key, with Draft and the declaration both sent", () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const fixture = JSON.parse(readFileSync(join(here, "../../../../backend/src/lib/__tests__/fixtures/seedance-draft-edit-quote.json"), "utf8")) as {
      nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>
      edges: WorkflowEdge[]
      editorRequest: Record<string, unknown>
    }
    const nodes = fixture.nodes.map((n) => node(n.id, n.type, n.data))
    const g = nodes.find((n) => n.type === "generate-video")!
    expect(g.data).toMatchObject({ referenceTaskType: "edit", draft: true })
    expect(seedanceRefQuoteRequest(g, nodes, fixture.edges)).toStrictEqual(fixture.editorRequest)
  })
})

describe("seedanceRefQuoteRequest — Kling 4.0 audio soundtrack", () => {
  const SONG = "https://cdn.example/song.mp3"
  const song = node("song", "upload-audio", { url: SONG })
  const gv = (data: Record<string, unknown> = {}) => node("gv", "generate-video", { provider: "kling-4", duration: 5, ...data })
  const audioWire = (source: string) => ({ ...edge(source, "gv", "audioReferences"), sourceHandle: "audio" }) as WorkflowEdge

  it("quotes the first audio clip as the soundtrack (a reference video) by default", () => {
    const g = gv()
    expect(seedanceRefQuoteRequest(g, [song, g], [audioWire("song")])).toEqual({
      provider: "kling-4", resolution: "720p", duration: 5, referenceVideoUrls: [], soundtrackAudioUrl: SONG,
    })
  })

  it("quotes a soundtrack not produced yet as unknown", () => {
    const g = gv()
    const pending = node("pending", "upload-audio", {})
    expect(seedanceRefQuoteRequest(g, [pending, g], [audioWire("pending")])?.unknownSoundtrack).toBe(true)
  })

  it("is undefined with the soundtrack off and no reference video — voice samples move no price", () => {
    const g = gv({ audioSoundtrack: false })
    expect(seedanceRefQuoteRequest(g, [song, g], [audioWire("song")])).toBeUndefined()
  })

  it("keys the soundtrack, so a changed track re-quotes", () => {
    const base = { provider: "kling-4", referenceVideoUrls: [] as string[] }
    expect(seedanceRefQuoteKey({ ...base, soundtrackAudioUrl: SONG })).not.toBe(seedanceRefQuoteKey({ ...base, soundtrackAudioUrl: "https://cdn.example/other.mp3" }))
  })
})

// Video subjects (decided 2026-11-13): a wired Character's own clip rides as one
// more reference video in the run. Decided 2026-11-14, from measured runs: Kling
// 4.0 and Kling 4.0 Flash both price it like an image subject, so the quote
// never names it.
describe("seedanceRefQuoteRequest — Kling 4.0 video subjects", () => {
  const MAYA_CLIP = "https://cdn.example/maya.mp4"
  const maya = (data: Record<string, unknown> = {}) =>
    node("maya", "character", { characterName: "Maya", sourceImageUrl: "https://cdn.example/maya.png", ...data })
  const charWire = { id: "maya->gv", source: "maya", target: "gv", sourceHandle: "characterRef", targetHandle: "assets" } as WorkflowEdge
  const gv = (provider: string) => node("gv", "generate-video", { provider, duration: 5 })

  for (const provider of ["kling-4", "kling-4-flash"]) {
    it(`${provider}: a character's clip moves no price — no reference-video quote, and none beside a wired clip`, () => {
      const g = gv(provider)
      expect(seedanceRefQuoteRequest(g, [maya({ subjectVideoUrl: MAYA_CLIP }), g], [charWire])).toBeUndefined()
      // Beside a plain wired clip, only that clip is quoted.
      expect(seedanceRefQuoteRequest(g, [upload, maya({ subjectVideoUrl: MAYA_CLIP }), g], [edge("clip", "gv", "videoReferences"), charWire])?.referenceVideoUrls).toEqual([CLIP])
      // A wired clip that is also the character's clip goes as the character only: no quote.
      expect(seedanceRefQuoteRequest(g, [upload, maya({ subjectVideoUrl: CLIP }), g], [edge("clip", "gv", "videoReferences"), charWire])).toBeUndefined()
    })
  }

  it("a plain reference video on Kling 4.0 is quoted as before", () => {
    const g = gv("kling-4")
    expect(seedanceRefQuoteRequest(g, [upload, maya(), g], [edge("clip", "gv", "videoReferences"), charWire])).toEqual({
      provider: "kling-4", resolution: "720p", duration: 5, referenceVideoUrls: [CLIP],
    })
  })

  it("the older video nodes carry no video subject: their quote ignores the clip", () => {
    const t = node("gv", "text-to-video", { provider: "kling-4", duration: 5 })
    expect(seedanceRefQuoteRequest(t, [maya({ subjectVideoUrl: MAYA_CLIP }), t], [charWire])).toBeUndefined()
  })

  it("is undefined without a clip, and on a model that takes no video subjects", () => {
    expect(seedanceRefQuoteRequest(gv("kling-4"), [maya(), gv("kling-4")], [charWire])).toBeUndefined()
    const s = gv("seedance-2-5")
    expect(seedanceRefQuoteRequest(s, [maya({ subjectVideoUrl: MAYA_CLIP }), s], [charWire])).toBeUndefined()
  })
})

// MAGI-2 is priced on its output seconds alone, on either route: a reference
// clip never moves its price. An admin may route it, and only the server knows
// the route, so its Run asks the server (`/v1/quote` for the run's own body).
describe("seedanceRefQuoteRequest — MAGI-2 (a routable model whose clips move no price)", () => {
  const gv = (data: Record<string, unknown> = {}) => node("gv", "generate-video", { provider: "magi-2", duration: 5, ...data })
  const wires = [edge("clip", "gv", "videoReferences")]

  it("a run with a wired reference video asks the server for the run's own price", () => {
    const g = gv({ aspectRatio: "16:9", prompt: "dance like this" })
    const key = seedanceRefQuoteKeyFor(g, [upload, g], wires)
    expect(key).toBeDefined()
    expect(parseSeedanceRefQuoteKey(key!)?.runQuote).toMatchObject({
      type: "text-to-video", params: { provider: "magi-2", duration: 5, referenceVideoUrls: [CLIP], aspectRatio: "16:9" },
    })
  })

  it("a clip not produced yet moves nothing: the Run asks the run's own price, never a worst case", () => {
    const g = gv()
    const req = seedanceRefQuoteRequest(g, [empty, g], [edge("empty", "gv", "videoReferences")], undefined, true)
    expect(req).toMatchObject({ provider: "magi-2", referenceVideoUrls: [], routeService: "text-to-video" })
    expect(req?.unknownReferenceVideos).toBeUndefined()
    expect(req?.runQuote).toMatchObject({ type: "text-to-video", params: { provider: "magi-2", duration: 5, referenceVideoUrls: [] } })
    // Outside a Run nothing is asked: its clips never move the row price.
    expect(seedanceRefQuoteRequest(g, [upload, g], wires)).toBeUndefined()
  })

  it("no reference video: the Run still asks the server for the run's own price (a listing knows no per-service route)", () => {
    const g = gv({ prompt: "a cat walks" })
    const key = seedanceRefQuoteKeyFor(g, [upload, g], [])
    expect(key).toBeDefined()
    expect(parseSeedanceRefQuoteKey(key!)?.runQuote).toMatchObject({
      type: "text-to-video", params: { provider: "magi-2", duration: 5, referenceVideoUrls: [] },
    })
    // Asked for a run (`forRun`, which the node's own price display and its Run
    // button both use, through seedanceRefQuoteKeyFor) it is quoted; only the
    // plain reference-video request, which has no clip to price, asks nothing.
    expect(seedanceRefQuoteRequest(g, [upload, g], [])).toBeUndefined()
  })

  it("the prompt is no part of the quote: a stand-in is sent, so an empty or half-typed prompt asks the same quote", () => {
    const keyOf = (prompt: string, wired: boolean) => {
      const g = gv({ prompt })
      return seedanceRefQuoteKeyFor(g, [upload, g], wired ? wires : [])!
    }
    for (const wired of [false, true]) {
      const key = keyOf("", wired)
      expect(parseSeedanceRefQuoteKey(key)?.runQuote?.params).toMatchObject({ prompt: QUOTE_PROMPT_STAND_IN })
      for (const prompt of ["a", "a cat walks", "a cat walks across the street at dusk"]) expect(keyOf(prompt, wired), prompt).toBe(key)
    }
    expect(QUOTE_PROMPT_STAND_IN.trim()).not.toBe("")
  })
})

// Muse Video 2.0: both its routes bill its output seconds alone (its routed run
// measured 2026-12-21: a reference video adds nothing). Outside a Run its price
// is the node's own row whatever its clips; a Run asks the server, which may
// price it on the route, and a clip not produced yet is never counted.
describe("seedanceRefQuoteRequest — Muse Video 2.0 (its clips never move its price)", () => {
  const gv = (data: Record<string, unknown> = {}) => node("gv", "generate-video", { provider: "muse-video-2", duration: 10, ...data })
  const wires = [edge("clip", "gv", "videoReferences")]

  it("a Run with a wired reference video asks the server for the run's own price; outside a Run, the node's own price", () => {
    const g = gv({ prompt: "dance like this" })
    const key = seedanceRefQuoteKeyFor(g, [upload, g], wires)
    expect(key).toBeDefined()
    expect(parseSeedanceRefQuoteKey(key!)?.runQuote).toMatchObject({
      type: "text-to-video", params: { provider: "muse-video-2", duration: 10, referenceVideoUrls: [CLIP] },
    })
    expect(seedanceRefQuoteRequest(g, [upload, g], wires)).toBeUndefined()
  })

  it("a clip not produced yet is not counted", () => {
    const g = gv()
    const req = seedanceRefQuoteRequest(g, [empty, g], [edge("empty", "gv", "videoReferences")], undefined, true)
    expect(req?.unknownReferenceVideos).toBeUndefined()
    expect(seedanceRefQuoteRequest(g, [empty, g], [edge("empty", "gv", "videoReferences")])).toBeUndefined()
  })
})

// Gemini Omni Video and Flash 1.2 charge an edit for the seconds of its clip
// the run sends, so the quote carries the clip and the node's trim. Flash 1.1
// has one price per edit: its own row, whatever the clip.
describe("seedanceRefQuoteRequest — a Gemini Omni edit", () => {
  const gv = (provider: string, data: Record<string, unknown> = {}) => node("gv", "generate-video", { provider, duration: 8, resolution: "1080p", ...data })
  const wires = [edge("clip", "gv", "videoReferences")]

  it.each(["gemini-omni-video", "gemini-omni-flash-1-2"])("%s: names the clip and the trim, and a new trim asks a new quote", (provider) => {
    const whole = gv(provider)
    const cut = gv(provider, { videoTrimStart: 2, videoTrimEnd: 5 })
    const request = { provider, resolution: "1080p", duration: 8, referenceVideoUrls: [CLIP] }
    expect(seedanceRefQuoteRequest(whole, [upload, whole], wires)).toEqual(request)
    expect(seedanceRefQuoteRequest(cut, [upload, cut], wires)).toEqual({ ...request, videoTrimStart: 2, videoTrimEnd: 5 })
    const key = seedanceRefQuoteKeyFor(cut, [upload, cut], wires)!
    expect(parseSeedanceRefQuoteKey(key)).toMatchObject({ videoTrimStart: 2, videoTrimEnd: 5 })
    expect(seedanceRefQuoteKeyFor(whole, [upload, whole], wires)).not.toBe(key)
  })

  it("a Gemini Omni Video clip not made yet is counted as unknown; with no clip there is nothing to quote", () => {
    const g = gv("gemini-omni-video")
    expect(seedanceRefQuoteRequest(g, [empty, g], [edge("empty", "gv", "videoReferences")])).toMatchObject({ referenceVideoUrls: [], unknownReferenceVideos: 1 })
    expect(seedanceRefQuoteRequest(g, [upload, g], [])).toBeUndefined()
  })

  it("Flash 1.1 is not quoted on its clip", () => {
    const g = gv("gemini-omni-flash", { videoTrimStart: 2, videoTrimEnd: 5 })
    expect(seedanceRefQuoteRequest(g, [upload, g], wires)).toBeUndefined()
  })
})

describe("the prompt in the other run quotes", () => {
  it("Seedance Lip Sync and Extend are asked with the stand-in prompt too", () => {
    const lip = node("ls", "lip-sync", { provider: "seedance-2", prompt: "say hi", resolution: "720p" })
    const ext = node("ex", "extend-video", { provider: "seedance-2-5-extend", prompt: "keep going", duration: 8 })
    for (const n of [lip, ext]) {
      const key = seedanceRefQuoteKeyFor(n, [upload, n], [edge("clip", n.id, "video")])!
      expect(parseSeedanceRefQuoteKey(key)?.runQuote?.params, n.type).toMatchObject({ prompt: QUOTE_PROMPT_STAND_IN })
      const other = patchNodeData(n, { prompt: "" })
      expect(seedanceRefQuoteKeyFor(other, [upload, other], [edge("clip", n.id, "video")]), n.type).toBe(key)
    }
  })
})

// Every Extend Video model that is charged for the seconds of the source it
// sends waits on the source's length for its price (decided 2026-12-20: Muse
// Video 2.0 joined HappyWan's two); one charged per length only does not.
describe("the Extend Video models whose price follows the source", () => {
  it.each(["seedance-2-5-extend", "seedance-2-5-flash-extend", "happywan-extend", "happywan-prime-extend", "muse-video-2-extend"])(
    "%s is quoted on its wired source",
    (provider) => {
      const ext = node("ex", "extend-video", { provider, prompt: "keep going", duration: 8 })
      const key = seedanceRefQuoteKeyFor(ext, [upload, ext], [edge("clip", ext.id, "video")])
      expect(key, provider).toBeDefined()
      expect(parseSeedanceRefQuoteKey(key!)?.runQuote).toMatchObject({ type: "extend-video", params: { provider, videoUrl: CLIP } })
    },
  )

  it("a node that names none is quoted on the model it runs", () => {
    const keyOn = (data: Record<string, unknown>) => {
      const ext = node("ex", "extend-video", { prompt: "keep going", duration: 8, ...data })
      return seedanceRefQuoteKeyFor(ext, [upload, ext], [edge("clip", ext.id, "video")])
    }
    expect(keyOn({})).toBeDefined()
    expect(keyOn({})).toBe(keyOn({ provider: "seedance-2-5-extend" }))
  })

  it.each(["kling-4-extend", "veo-extend", "pixverse-v6-extend"])("%s is not", (provider) => {
    const ext = node("ex", "extend-video", { provider, prompt: "keep going", duration: 8 })
    expect(seedanceRefQuoteKeyFor(ext, [upload, ext], [edge("clip", ext.id, "video")]), provider).toBeUndefined()
  })
})

describe("seedanceRefQuoteRequest — Video to Video's Seedance edit lane", () => {
  it("prices the source clip at Auto at the size the node's one resolution field runs at: a draft's is 480p", () => {
    const asked = (data: Record<string, unknown>) => {
      const v = node("v2v", "video-to-video", { provider: "seedance-2-5", v2vResolution: "1080p", ...data })
      return seedanceRefQuoteRequest(v, [upload, v], [edge("clip", "v2v", "video")])
    }
    const same = { provider: "seedance-2-5", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: [CLIP] }
    expect(asked({})).toEqual({ ...same, resolution: "1080p" })
    expect(asked({ draft: true })).toEqual({ ...same, resolution: "480p", draft: true })
  })

  it("is undefined for a route provider (flat-priced)", () => {
    const v = node("v2v", "video-to-video", { provider: "wan" })
    expect(seedanceRefQuoteRequest(v, [upload, v], [edge("clip", "v2v", "video")])).toBeUndefined()
  })

  // An edit on HappyWan runs on the default provider only, whatever the model's saved routing
  // says (decided 2026-12-10): the Run's estimate is its own price (the reference-video estimate
  // of the declared edit), never a route quote.
  it.each(["happywan", "happywan-prime"])("%s: the Run's estimate of an edit is the declared edit at its own price, no route quote", (provider) => {
    const v = node("v2v", "video-to-video", { provider, v2vResolution: "720p", prompt: "make it winter" })
    expect(seedanceRefQuoteRequest(v, [upload, v], [edge("clip", "v2v", "video")], undefined, true)).toEqual({
      provider, resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", referenceVideoUrls: [CLIP],
    })
    // A clip not produced yet: the edit's worst case, still no route quote.
    const req = seedanceRefQuoteRequest(v, [empty, v], [edge("empty", "v2v", "video")], undefined, true)
    expect(req).toMatchObject({ provider, referenceTaskType: "edit", referenceVideoUrls: [], unknownReferenceVideos: 1 })
    expect(req).not.toHaveProperty("runQuote")
    expect(req).not.toHaveProperty("routeService")
    // A Generate Video node set to edit is the same default-only request: no route quote.
    const ge = node("ge", "generate-video", { provider, duration: 10, resolution: "720p", referenceTaskType: "edit" })
    const edited = seedanceRefQuoteRequest(ge, [upload, ge], [edge("clip", "ge", "videoReferences")], undefined, true)
    expect(edited).toMatchObject({ provider, referenceTaskType: "edit", referenceVideoUrls: [CLIP] })
    expect(edited).not.toHaveProperty("runQuote")
    expect(edited).not.toHaveProperty("routeService")
    // A Generate Video run of the same model still asks the server for the run's own price (its route may take it).
    const g = node("gv", "generate-video", { provider, duration: 10, resolution: "720p" })
    const gen = seedanceRefQuoteRequest(g, [upload, g], [edge("clip", "gv", "videoReferences")], undefined, true)
    expect(gen?.runQuote).toMatchObject({ type: "text-to-video", params: { provider, referenceVideoUrls: [CLIP] } })
    expect(gen?.routeService).toBe("text-to-video")
    // A Generate Video node set to Edit with no clip to edit: its run drops the type (an edit needs its clip),
    // so it is a generation, asked of the server like the one above.
    const noClip = node("ge", "generate-video", { provider, duration: 10, resolution: "720p", referenceTaskType: "edit" })
    const asked = seedanceRefQuoteRequest(noClip, [noClip], [], undefined, true)
    expect(asked?.runQuote).toMatchObject({ type: "text-to-video", params: { provider, referenceVideoUrls: [] } })
    expect(asked?.routeService).toBe("text-to-video")
  })

  // Before its clip is wired, a HappyWan edit's Run is the default provider's edit of one clip not known yet
  // (decided 2026-12-10): the range from its shortest clip to its worst case, never the route's listing.
  it.each(["happywan", "happywan-prime"])("%s: no clip wired yet, the Run's estimate is the edit of one clip not produced yet", (provider) => {
    const v = node("v2v", "video-to-video", { provider, v2vResolution: "720p", prompt: "make it winter" })
    expect(seedanceRefQuoteRequest(v, [v], [], undefined, true)).toEqual({
      provider, resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", referenceVideoUrls: [], unknownReferenceVideos: 1,
    })
    // Outside a Run's estimate, nothing is asked, as before.
    expect(seedanceRefQuoteRequest(v, [v], [], undefined, false)).toBeUndefined()
  })

  it("Seedance's edit lane with no clip wired asks nothing, as before (its route takes the edit)", () => {
    const v = node("v2v", "video-to-video", { provider: "seedance-2-5", v2vResolution: "720p" })
    expect(seedanceRefQuoteRequest(v, [v], [], undefined, true)).toBeUndefined()
  })
})

// Where this environment switched the route on for a HappyWan model's edit (the availability answer's
// `models.routeTaskTypes`), its edit is the route's like any routed run: the Run asks the server for
// the run's own price, as admission holds it. The other model's edit, and every answer that switches
// nothing on, keep the default-only request above.
describe("seedanceRefQuoteRequest — a HappyWan edit switched onto the route here", () => {
  afterEach(() => __resetSurfaceAvailabilityForTests(null))
  const switchOn = (routeTaskTypes: Record<string, string[]>) => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], routeTaskTypes })

  it.each(["happywan", "happywan-prime"])("%s: the Run asks the server for the edit's own price; the other model's edit stays the default's", (provider) => {
    const other = provider === "happywan" ? "happywan-prime" : "happywan"
    const v2v = (model: string) => node("v2v", "video-to-video", { provider: model, v2vResolution: "720p", prompt: "make it winter" })
    const ge = (model: string) => node("ge", "generate-video", { provider: model, duration: 10, resolution: "720p", referenceTaskType: "edit" })
    const asked = (n: WorkflowNode, handle: string) => seedanceRefQuoteRequest(n, [upload, n], [edge("clip", n.id, handle)], undefined, true)
    const before = { v2v: asked(v2v(provider), "video"), ge: asked(ge(provider), "videoReferences"), other: asked(v2v(other), "video"), unwired: seedanceRefQuoteRequest(v2v(provider), [v2v(provider)], [], undefined, true) }
    expect(before.v2v).not.toHaveProperty("runQuote")

    switchOn({ [provider]: ["edit"] })
    const edit = asked(v2v(provider), "video")
    expect(edit?.runQuote).toMatchObject({ type: "video-to-video", params: { provider } })
    expect(edit?.routeService).toBeDefined()
    const generated = asked(ge(provider), "videoReferences")
    expect(generated?.runQuote).toMatchObject({ params: { provider, referenceTaskType: "edit", referenceVideoUrls: [CLIP] } })
    expect(generated?.routeService).toBe("text-to-video")
    // No clip wired yet: nothing is asked, as for any model whose route takes the edit.
    expect(seedanceRefQuoteRequest(v2v(provider), [v2v(provider)], [], undefined, true)).toBeUndefined()
    expect(before.unwired).toMatchObject({ unknownReferenceVideos: 1 })
    // The other model's edit is the default-only request it was.
    expect(asked(v2v(other), "video")).toEqual(before.other)
    expect(before.ge).not.toHaveProperty("runQuote")
  })

  it("an answer that switches nothing on leaves every request as it was", () => {
    const requests = () => ["happywan", "happywan-prime", "seedance-2-5"].flatMap((provider) => {
      const v = node("v2v", "video-to-video", { provider, v2vResolution: "720p", prompt: "make it winter" })
      const g = node("gv", "generate-video", { provider, duration: 10, resolution: "720p", referenceTaskType: "reference" })
      return [
        seedanceRefQuoteRequest(v, [upload, v], [edge("clip", "v2v", "video")], undefined, true),
        seedanceRefQuoteRequest(v, [v], [], undefined, true),
        seedanceRefQuoteRequest(g, [upload, g], [edge("clip", "gv", "videoReferences")], undefined, true),
      ]
    })
    const none = requests()
    switchOn({})
    expect(requests()).toEqual(none)
  })
})

describe("quote keys", () => {
  it("round-trip, and are told apart from model ids", () => {
    const g = node("gv", "generate-video", { provider: "seedance-2-5", duration: 8 })
    const key = seedanceRefQuoteKeyFor(g, [upload, g], [edge("clip", "gv", "videoReferences")])!
    expect(isSeedanceRefQuoteKey(key)).toBe(true)
    expect(isSeedanceRefQuoteKey("seedance-2-5:8s:720p-ref")).toBe(false)
    expect(parseSeedanceRefQuoteKey(key)).toMatchObject({ provider: "seedance-2-5", duration: 8, referenceVideoUrls: [CLIP] })
    expect(seedanceRefQuoteKey(parseSeedanceRefQuoteKey(key)!)).toBe(key)
  })
})
