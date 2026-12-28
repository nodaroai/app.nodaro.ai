// @test-units-by-name it runs and prices only the video nodes it builds itself, never a node unit
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * What a workflow's estimate says a video node costs is what its run holds.
 * The hold is read off the real run: `executeNode` resolves the node's inputs,
 * builds its payload and computes its price, and is stopped at the reservation.
 * The estimate is the server's own (`estimateWorkflowCredits`, and the run-set
 * figure a continued run's balance check compares).
 *
 * Files are read from their names: `<width>x<height>-<seconds>s.mp4`, or
 * `clip-<seconds>s.mp4` for one whose size nobody asks for; `unreadable` in a
 * name is a file the run cannot read.
 */
const h = vi.hoisted(() => ({ input: null as Record<string, unknown> | null, jobType: null as string | null }))

vi.mock("@/lib/config.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/config.js")>()),
  hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, isCloud: () => true, hasAdmin: () => true,
}))
vi.mock("@/lib/supabase.js", () => {
  const profile = {
    role: "user", tier: "standard", subscription_tier: "standard", subscription_credits: 1e7, topup_credits: 0,
    daily_spent_credits: 0, last_daily_reset: null, storage_used_bytes: 0, storage_limit_bytes: 1e12,
  }
  const chain = (table: string): unknown => {
    const answer = table === "model_pricing" ? { data: [], error: null } : { data: table === "profiles" ? profile : null, error: null }
    const one = table === "model_pricing"
      ? { data: null, error: { code: "PGRST116", message: "no rows" } }
      : table === "jobs" ? undefined : answer
    const link: unknown = new Proxy(function () {}, {
      get(_t, key) {
        if (key === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(answer).then(res, rej)
        if (key === "single" || key === "maybeSingle") {
          return async () => one ?? { data: { id: "job-1", input_data: h.input, job_type: h.jobType, parent_job_id: null }, error: null }
        }
        if (key === "update") {
          return (row: Record<string, unknown>) => {
            if (table === "jobs" && row.input_data) {
              h.input = row.input_data as Record<string, unknown>
              if (row.job_type) h.jobType = row.job_type as string
            }
            return link
          }
        }
        return () => link
      },
      apply: () => link,
    })
    return link
  }
  return {
    supabase: {
      from: (table: string) => chain(table),
      rpc: async () => ({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    },
  }
})
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn(async () => ({ id: "q" })) }, redis: {} }))
vi.mock("@/lib/render-queue.js", () => ({ renderQueue: { add: vi.fn(async () => ({ id: "q" })) } }))
vi.mock("@/workers/shared.js", () => ({ refundJobCredits: vi.fn(async () => undefined) }))
vi.mock("@/lib/app-settings.js", async (orig) => ({ ...(await orig<Record<string, unknown>>()), getAppSettings: async () => ({ cost_markup_percent: 10 }) }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn(async () => false) }))

const probes = vi.hoisted(() => {
  const secondsOf = (url: unknown): number => {
    const named = /-(\d+(?:\.\d+)?)s\./.exec(String(url))
    if (!named || String(url).includes("unreadable")) throw new Error("unreadable")
    return Number(named[1])
  }
  return {
    secondsOf,
    sizedVideo: (url: unknown) => {
      const size = /(\d+)x(\d+)-/.exec(String(url))
      if (!size) throw new Error("unreadable")
      return { width: Number(size[1]), height: Number(size[2]), durationSeconds: secondsOf(url) }
    },
  }
})
vi.mock("@/providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  probeMediaDuration: vi.fn(async (url: unknown) => probes.secondsOf(url)),
  probeMediaFormatAndDuration: vi.fn(async (url: unknown) => ({
    formatNames: String(url).endsWith(".mp3") ? ["mp3"] : ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"],
    durationSec: probes.secondsOf(url),
  })),
  probeVideoSource: vi.fn(async (url: unknown) => probes.sizedVideo(url)),
}))
vi.mock("@/lib/video-utility-probe.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  probeSoundLengthSec: vi.fn(async (url: unknown) => probes.secondsOf(url)),
  probeClipLengthSec: vi.fn(async (url: unknown) => probes.secondsOf(url)),
}))
vi.mock("@/lib/url-validator.js", async () => ({ safeUrlSchema: (await import("zod")).z.string().url() }))

import { bypassTeleports } from "@nodaro/render-rules"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { GVP_SUPPORTED_PROVIDERS } from "@nodaro/shared/models"
import { CreditsService, estimateRunSetFigures, estimateWorkflowListingCredits, getModelCreditCostFromDB } from "../../../ee/billing/credits.js"
import { isSourceNode } from "../execution-graph.js"
import { resolveNodeInputs } from "../input-resolver.js"
import { executeNode } from "../node-executor.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../output-extractor.js"
import { seededFromSavedData } from "../saved-data.js"
import type { NodeExecutionState, OrchestratorContext, SimpleEdge, SimpleNode } from "../types.js"

type Wire = Omit<SimpleEdge, "id">

const reserved: unknown[][] = []

beforeAll(() => {
  for (const level of ["log", "warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  vi.stubGlobal("fetch", async () => { throw new Error("no network") })
  vi.spyOn(CreditsService, "checkCredits").mockResolvedValue({ allowed: true, watermark: false } as never)
  vi.spyOn(CreditsService, "checkCreditsWithProfile").mockResolvedValue({ allowed: true, watermark: false } as never)
  vi.spyOn(CreditsService, "checkStorageLimitWithProfile").mockReturnValue({ allowed: true, usedBytes: 0, limitBytes: 1e12 } as never)
  vi.spyOn(CreditsService, "reserveCredits").mockImplementation((async (...args: unknown[]) => {
    reserved.push(args)
    throw new Error("stopped at the reservation")
  }) as never)
})

beforeEach(() => { reserved.length = 0 })

const context = () => ({
  executionId: "exec-1", workflowId: "wf-1", userId: "00000000-0000-4000-8000-000000000001",
  triggerType: "manual", cancelled: false, isAppRun: false, onJobCreated: vi.fn(),
}) as unknown as OrchestratorContext

/** What the run of `targetId` holds; the refusal's sentence when it stops before a hold. Every other node keeps what it has saved. */
async function holdOf(nodes: SimpleNode[], wires: readonly Wire[], targetId = "v"): Promise<number | string> {
  const edges = bypassTeleports(nodes, wires.map((w, i): SimpleEdge => ({ id: `e${i}`, ...w })))
  const target = nodes.find((n) => n.id === targetId)!
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    if (n === target) continue
    const saved = isSourceNode(n.type) ? extractSourceNodeOutput(n) : extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n)
    if (saved) states[n.id] = seededFromSavedData(saved)
  }
  reserved.length = 0
  h.input = null
  h.jobType = null
  let refusal = "no reservation"
  try {
    await executeNode(target, resolveNodeInputs(target, edges, states, nodes), edges, nodes, states, context())
  } catch (err) {
    refusal = (err as Error).message
  }
  const call = reserved[0]
  if (!call) return refusal
  const override = (call[5] as { creditOverride?: number } | undefined)?.creditOverride
  return override ?? (await getModelCreditCostFromDB(call[2] as string)).creditCost
}

const estimateOf = (nodes: SimpleNode[], wires: readonly Wire[]) => CreditsService.estimateWorkflowCredits(nodes, wires as Wire[])

/** The estimate and the hold of one graph, side by side. */
async function both(nodes: SimpleNode[], wires: readonly Wire[] = []) {
  return { estimate: await estimateOf(nodes, wires), hold: await holdOf(nodes, wires) }
}

const picture = (n: number): SimpleNode => ({ id: `p${n}`, type: "upload-image", data: { url: `https://cdn.example.com/pic-${n}.png` } })
const clip = (file: string, id = "clip"): SimpleNode => ({ id, type: "upload-video", data: { url: `https://cdn.example.com/${file}` } })
const audio = (sec: number): SimpleNode => ({ id: "a1", type: "upload-audio", data: { url: `https://cdn.example.com/sound-${sec}s.mp3` } })
const wire = (source: string, targetHandle: string, sourceHandle = "video"): Wire => ({ source, sourceHandle, target: "v", targetHandle })
const node = (type: string, data: Record<string, unknown>): SimpleNode => ({ id: "v", type, data: { prompt: "a cat walks", ...data } })

describe("Generate Video Pro is estimated at what its run holds", () => {
  const pro = (data: Record<string, unknown> = {}) => node("generate-video-pro", data)

  it.each([
    ["no model named, 8 s at 720p", { duration: 8, resolution: "720p" }, 902],
    ["no model named, 5 s at 480p", { duration: 5, resolution: "480p" }, 264],
    ["Seedance 2, 5 s at 480p", { provider: "seedance-2", duration: 5, resolution: "480p" }, 264],
    ["Seedance 2, 8 s at 1080p", { provider: "seedance-2", duration: 8, resolution: "1080p" }, 2244],
    ["Seedance 2, 60 s at 720p", { provider: "seedance-2", duration: 60, resolution: "720p" }, 5584],
    ["Seedance 2 Fast, 30 s at 720p", { provider: "seedance-2-fast", duration: 30, resolution: "720p" }, 1958],
    ["Kling 4, nothing else set", { provider: "kling-4" }, 836],
    ["MiniMax H3, nothing else set", { provider: "minimax-h3" }, 286],
  ])("%s", async (_name, data, credits) => {
    expect(await both([pro(data)])).toEqual({ estimate: credits, hold: credits })
  })

  it.each([undefined, ...GVP_SUPPORTED_PROVIDERS])("%s, at every length and size a node may carry", async (provider) => {
    const sizes = MODEL_CATALOG[provider ?? "seedance-2"]?.resolutions ?? []
    const settings: Record<string, unknown>[] = [
      {}, { duration: 5 }, { duration: 12 }, { duration: 30 }, { duration: 60 }, { duration: 15, generateAudio: false }, { duration: 15, generateAudio: true },
      ...sizes.flatMap((resolution) => [{ duration: 8, resolution }, { duration: 45, resolution }]),
    ]
    for (const data of settings) {
      const nodes = [pro({ ...(provider ? { provider } : {}), ...data })]
      const { estimate, hold } = await both(nodes)
      expect(typeof hold === "number", `${JSON.stringify(data)}: ${hold}`).toBe(true)
      expect(estimate, JSON.stringify(data)).toBe(hold)
    }
  })

  it.each([
    ["short segments cut to the source's scenes", { segmentMode: "short", sourceSegmentDurations: [6, 9, 15], duration: 30 }],
    ["long segments", { segmentMode: "long", sourceSegmentDurations: [6, 9, 15], duration: 30, aspectRatio: "9:16" }],
    ["the longest segments", { segmentMode: "max", duration: 40 }],
    ["short segments and no anchor pictures", { segmentMode: "short", anchorMode: "none", duration: 30 }],
    ["a segment length asked for", { preferredSegmentSec: 5, duration: 40 }],
    ["segments named one by one", { segmentDurations: [5, 7, 12], duration: 23 }],
    ["a longer context tail", { contextTailSec: 5, duration: 40 }],
    ["keyframes", { renderMethod: "keyframes", duration: 40 }],
    ["keyframes with short segments", { renderMethod: "keyframes", segmentMode: "short", duration: 30 }],
    ["the plan alone", { planOnly: true, duration: 40 }],
    ["a model that has been replaced", { provider: "seedance", duration: 12 }],
  ])("%s", async (_name, data) => {
    const { estimate, hold } = await both([pro(data)])
    expect(hold).toEqual(expect.any(Number))
    expect(estimate).toBe(hold)
  })

  it.each([
    ["12", 12], [" 12 ", 12], ["20 seconds", 20], ["20s", 20], ["45 sec.", 45],
    // A text with nothing in it is no length: the run's own default.
    ["", undefined], ["  ", undefined],
  ])("the length %j is read as %s", async (duration, seconds) => {
    const asNumber = await both([pro({ duration: seconds })])
    expect(asNumber.hold).toEqual(expect.any(Number))
    expect(await both([pro({ duration })])).toEqual(asNumber)
    // Given by another node: mapped onto the Duration field, and wired into it.
    if (seconds === undefined) return
    const text: SimpleNode = { id: "t", type: "text-prompt", data: { text: duration } }
    expect(await both([text, pro({ duration: 8, fieldMappings: { duration: { sourceNodeId: "t" } } })])).toEqual(asNumber)
    expect(await both([text, pro({ duration: 8 })], [wire("t", "field-duration", "text")])).toEqual(asNumber)
    // The job is sent the number, never the text.
    expect(h.input?.duration).toBe(seconds)
  })

  it("a run refused before it holds anything is estimated at nothing", async () => {
    // Segments that do not add up to the length asked for: the run stops at its price.
    const { estimate, hold } = await both([pro({ segmentDurations: [4, 7, 12], duration: 40 })])
    expect(hold).toEqual(expect.stringMatching(/segment durations/))
    expect(estimate).toBe(0)
  })

  it("a length that is no number stops the run before it holds anything, and is estimated at nothing", async () => {
    for (const data of [{ duration: "a calm beach" }, { duration: "a calm beach", segmentMode: "short" }, { duration: "a calm beach", provider: "kling-4" }]) {
      const { estimate, hold } = await both([pro(data)])
      expect(hold, JSON.stringify(data)).toEqual(expect.stringMatching(/not a number of seconds/))
      expect(estimate, JSON.stringify(data)).toBe(0)
    }
    // The same text mapped onto the Duration field.
    const text: SimpleNode = { id: "t", type: "text-prompt", data: { text: "a calm beach" } }
    const mapped = [text, pro({ fieldMappings: { duration: { sourceNodeId: "t" } } })]
    const priced: SimpleNode = { id: "other", type: "generate-video", data: { prompt: "a cat", provider: "seedance-2-fast", duration: 5, resolution: "720p" } }
    const alone = await estimateOf([priced], [])
    expect(alone).toBeGreaterThan(0)
    expect(await estimateOf([...mapped, priced], [{ source: "t", sourceHandle: "text", target: "v", targetHandle: "field-duration" }])).toBe(alone)
  })

  it("an app whose user types the length is listed at the default length while its sample text names none", async () => {
    const listed = async (sample: string) => {
      const nodes = [{ id: "t", type: "text-prompt", data: { text: sample } }, pro({ provider: "seedance-2-fast", resolution: "720p", fieldMappings: { duration: { sourceNodeId: "t" } } })]
      const listing = await estimateWorkflowListingCredits(nodes, [], { publishType: "app" })
      return listing.preview + listing.final
    }
    const holdAt = (duration?: number) => holdOf([pro({ provider: "seedance-2-fast", resolution: "720p", duration })], [])
    expect(await listed("Length in seconds")).toBe(await holdAt())
    expect(await listed("30 seconds")).toBe(await holdAt(30))
  })

  it("a continued run's balance check compares the same figure", async () => {
    const nodes = [pro({ provider: "seedance-2-fast", duration: 30, resolution: "720p" })]
    const figures = await estimateRunSetFigures(nodes, [], new Set(["v"]))
    expect(figures).toEqual({ credits: 1958, hold: 1958 })
  })
})

describe("Edit Video Pro is estimated at what its run holds", () => {
  const edit = (data: Record<string, unknown> = {}) => node("edit-video-pro", { provider: "seedance-2", spanStart: 1, spanEnd: 14, ...data })
  const source = wire("clip", "video")

  it.each([
    ["a 720p upload", "1280x720-20s.mp4", 1210],
    ["a file the run cannot read: the most the edit can hold", "unreadable-20s.mp4", 5742],
  ])("%s", async (_name, file, credits) => {
    expect(await both([clip(file), edit()], [source])).toEqual({ estimate: credits, hold: credits })
  })

  it("every size of source, span and model", async () => {
    for (const provider of [undefined, "seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5"]) {
      for (const file of ["640x480-20s.mp4", "1280x720-20s.mp4", "1080x1920-40s.mp4", "3840x2160-20s.mp4"]) {
        for (const span of [{ spanStart: 0, spanEnd: 4 }, { spanStart: 2, spanEnd: 10 }, { spanStart: 5, spanEnd: 20 }, { spanStart: undefined, spanEnd: undefined }]) {
          const { estimate, hold } = await both([clip(file), edit({ provider, ...span })], [source])
          expect(hold, `${provider} ${file} ${JSON.stringify(span)}`).toEqual(expect.any(Number))
          expect(estimate, `${provider} ${file} ${JSON.stringify(span)}`).toBe(hold)
        }
      }
    }
  })

  it("a span past the end of the source is refused before it holds anything, and is estimated at nothing", async () => {
    const { estimate, hold } = await both([clip("1280x720-10s.mp4"), edit()], [source])
    expect(hold).toEqual(expect.stringMatching(/beyond the end of the source/))
    expect(estimate).toBe(0)
  })

  it("a continued run reads the size of the take it keeps", async () => {
    const take: SimpleNode = {
      id: "clip", type: "generate-video",
      data: { provider: "seedance-2-fast", generatedResults: [{ url: "https://cdn.example.com/1280x720-20s.mp4" }], activeResultIndex: 0 },
    }
    const nodes = [take, edit()]
    expect(await holdOf(nodes, [source])).toBe(1210)
    expect((await estimateRunSetFigures(nodes, [source], new Set(["v"]))).hold).toBe(1210)
  })

  it("a span written as text is read by its numbers", async () => {
    const nodes = (span: Record<string, unknown>) => [clip("1280x720-20s.mp4"), edit(span)]
    const asNumbers = await both(nodes({ spanStart: 3, spanEnd: 12.5 }), [source])
    expect(asNumbers.hold).toEqual(expect.any(Number))
    expect(await both(nodes({ spanStart: "3s", spanEnd: "12.5 seconds" }), [source])).toEqual(asNumbers)
    expect(h.input).toMatchObject({ spanStart: 3, spanEnd: 12.5 })
  })

  it.each(["minimax-h3", "wan-3", "kling-3.0", "seedance-2-5-flash", "no-such-model"])("%s, which the node does not offer, is refused before it holds anything, and is estimated at nothing", async (provider) => {
    const { estimate, hold } = await both([clip("1280x720-30s.mp4"), edit({ provider, spanStart: 12, spanEnd: 27 })], [source])
    expect(hold).toBe(`${provider} is not offered on Edit Video Pro. Pick another Edit Video Pro model.`)
    expect(estimate).toBe(0)
  })

  it("a model that has been replaced runs, and is priced, as the one it runs as", async () => {
    const nodes = (provider: string) => [clip("1280x720-20s.mp4"), edit({ provider })]
    const runsAs = await both(nodes("seedance-2-mini"), [source])
    expect(runsAs.hold).toEqual(expect.any(Number))
    expect(await both(nodes("seedance"), [source])).toEqual(runsAs)
  })

  it("a span that is no number is refused before it holds anything, and is estimated at nothing", async () => {
    const { estimate, hold } = await both([clip("1280x720-20s.mp4"), edit({ spanEnd: "the end" })], [source])
    expect(hold).toEqual(expect.stringMatching(/numbers of seconds/))
    expect(estimate).toBe(0)
  })

  it("a source this run makes has no known size: the most the edit can hold", async () => {
    const made = [{ id: "clip", type: "generate-video", data: { prompt: "a cat", provider: "seedance-2-fast", duration: 15, resolution: "720p" } }]
    expect((await estimateOf([...made, edit()], [source])) - (await estimateOf(made, []))).toBe(5742)
  })

  it("an app lists the edit of its creator's own file at that file's size, and of a file its user replaces at the most it can hold", async () => {
    const listed = async (replaceable: string[]) => {
      const listing = await estimateWorkflowListingCredits([clip("1280x720-20s.mp4"), edit()], [source], { publishType: "app", replaceableMediaNodeIds: new Set(replaceable) })
      return listing.preview + listing.final
    }
    expect(await listed([])).toBe(1210)
    expect(await listed(["clip"])).toBe(5742)
  })
})

describe("Generate Video on MiniMax H3 counts its clips and pictures", () => {
  const h3 = (data: Record<string, unknown>) => node("generate-video", { provider: "minimax-h3", ...data })
  const seven = [1, 2, 3, 4, 5, 6, 7]
  const pictures = { nodes: seven.map(picture), wires: seven.map((n) => wire(`p${n}`, "imageReferences", "image")) }

  it.each([
    ["seven pictures, 6 s at 2K", { duration: 6, resolution: "2K" }, 237],
    ["seven pictures, 6 s at 768P", { duration: 6, resolution: "768P" }, 154],
  ])("%s", async (_name, data, credits) => {
    expect(await both([...pictures.nodes, h3(data)], pictures.wires)).toEqual({ estimate: credits, hold: credits })
  })

  it.each([
    ["a 6 s clip, 6 s at 2K", 6, { duration: 6, resolution: "2K" }, 429],
    ["a 9.4 s clip, 6 s at 2K", 9.4, { duration: 6, resolution: "2K" }, 552],
    ["a 6 s clip, 6 s at 768P", 6, { duration: 6, resolution: "768P" }, 264],
    ["a 9.4 s clip, 6 s at 768P", 9.4, { duration: 6, resolution: "768P" }, 339],
  ])("%s", async (_name, sec, data, credits) => {
    expect(await both([clip(`clip-${sec}s.mp4`), h3(data)], [wire("clip", "videoReferences")])).toEqual({ estimate: credits, hold: credits })
  })

  it.each([
    ["a clip and a start picture", [clip("clip-6s.mp4"), picture(1)], [wire("clip", "videoReferences"), wire("p1", "startFrame", "image")]],
    ["a clip with seven pictures", [clip("clip-6s.mp4"), ...pictures.nodes], [wire("clip", "videoReferences"), ...pictures.wires]],
    ["a clip, five pictures and both frames", [clip("clip-6s.mp4"), ...seven.map(picture)], [
      wire("clip", "videoReferences"), ...[1, 2, 3, 4, 5].map((n) => wire(`p${n}`, "imageReferences", "image")),
      wire("p6", "startFrame", "image"), wire("p7", "endFrame", "image"),
    ]],
    ["seven pictures and a sound", [audio(5), ...pictures.nodes], [wire("a1", "audioReferences", "audio"), ...pictures.wires]],
    ["a clip and seven pictures, two of the inputs empty", [clip("clip-6s.mp4"), ...pictures.nodes.map((n, i) => (i < 2 ? { ...n, data: {} } : n))], [wire("clip", "videoReferences"), ...pictures.wires]],
    ["a clip and a Group of seven pictures, of which a run takes one", [clip("clip-6s.mp4"), { id: "g", type: "group", data: {} }, ...pictures.nodes.map((n) => ({ ...n, parentId: "g" }))], [wire("clip", "videoReferences"), wire("g", "imageReferences", "out-image")]],
    ["a clip, five pictures and an end frame alone, sent as the start", [clip("clip-6s.mp4"), ...[1, 2, 3, 4, 5, 6].map(picture)], [
      wire("clip", "videoReferences"), ...[1, 2, 3, 4, 5].map((n) => wire(`p${n}`, "imageReferences", "image")), wire("p6", "endFrame", "image"),
    ]],
    ["a clip beside a Reference Sheet's eight panels", [
      clip("clip-6s.mp4"),
      { id: "sheet", type: "reference-sheet", data: { panelUrls: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `https://cdn.example.com/panel-${n}.png`), generatedResults: [{ url: "https://cdn.example.com/sheet.png" }] } },
    ], [wire("clip", "videoReferences"), wire("sheet", "imageReferences", "panels")]],
    ["two clips", [clip("clip-6s.mp4"), clip("other-7s.mp4", "c2")], [wire("clip", "videoReferences"), wire("c2", "videoReferences")]],
    ["three clips past the seconds a run takes", [clip("clip-6s.mp4"), clip("other-7s.mp4", "c2"), clip("third-8s.mp4", "c3")], [wire("clip", "videoReferences"), wire("c2", "videoReferences"), wire("c3", "videoReferences")]],
    ["a start picture alone", [picture(1)], [wire("p1", "startFrame", "image")]],
    ["nothing wired", [], []],
  ])("%s", async (_name, wired, wires) => {
    for (const data of [{}, { duration: 6 }, { duration: 10, resolution: "768P" }, { duration: 15, resolution: "2K" }]) {
      const { estimate, hold } = await both([...wired, h3(data)], wires)
      if (typeof hold === "number") expect(estimate, JSON.stringify(data)).toBe(hold)
      else expect(hold).toMatch(/seconds|long/i)
    }
  })
})

describe.each([
  ["generate-video", "imageReferences", "referenceImageOrder"],
  ["image-to-video", "references", "connectedRefImageOrder"],
  ["text-to-video", "references", "connectedRefImageOrder"],
])("%s on MiniMax H3 is estimated at the pictures its run sends, with those its prompt, its characters and its own list add", (type, references, order) => {
  const file = (name: string) => `https://cdn.example.com/${name}.png`
  const h3 = (data: Record<string, unknown>) => node(type, { provider: "minimax-h3", duration: 6, resolution: "2K", ...data })
  const onReferences = (source: string, sourceHandle = "image") => wire(source, references, sourceHandle)
  const wired = (...ids: number[]) => ({ nodes: [...new Set(ids)].map(picture), wires: ids.map((n) => onReferences(`p${n}`)) })
  const variants = ["smile", "angry", "sad", "calm", "proud", "shy"]
  const kira = (data: Record<string, unknown> = {}): SimpleNode => ({
    id: "kira", type: "character",
    data: { characterName: "Kira", defaultAssetUrl: file("kira"), expressions: variants.map((name) => ({ name, url: file(`kira-${name}`) })), ...data },
  })
  const asKira = onReferences("kira", "characterRef")
  const place = (id: string): SimpleNode => ({ id, type: "location", data: { locationName: id, sourceImageUrl: file(id) } })
  const text = (data: Record<string, unknown>): SimpleNode => ({ id: "t", type: "text-prompt", data })
  const fromText = wire("t", "prompt", "text")
  const sheet: SimpleNode = { id: "sheet", type: "reference-sheet", data: { panelUrls: [1, 2, 3, 4].map((n) => file(`panel-${n}`)), generatedResults: [{ url: file("sheet") }] } }
  const render: SimpleNode = { id: "render", type: "pro-3d-render", data: { generatedResults: [{ url: "https://cdn.example.com/render.mp4", shotStills: [1, 2, 3, 4].map((n) => ({ shotIndex: n, frame: n, assetId: `s${n}`, url: file(`still-${n}`) })) }] } }
  const script: SimpleNode = { id: "script", type: "generate-script", data: { generatedScript: { scenes: [{ sceneNumber: 1, imagePrompt: "a fox", generatedImages: [{ url: file("scene") }] }] } } }

  const three = wired(1, 2, 3)
  const five = wired(1, 2, 3, 4, 5)
  const cases: Array<[string, SimpleNode[], Wire[], Record<string, unknown>, number]> = [
    ["a character beside five pictures", [...five.nodes, kira()], [...five.wires, asKira], {}, 226],
    ["a variant of hers mentioned", [...five.nodes, kira()], [...five.wires, asKira], { prompt: "@kira:1:smile waves" }, 237],
    ["two of them", [...five.nodes, kira()], [...five.wires, asKira], { prompt: "@kira:1:smile, then @kira:1:angry" }, 248],
    ["one of them mentioned twice", [...five.nodes, kira()], [...five.wires, asKira], { prompt: "@kira:1:smile, and again @kira:1:smile" }, 237],
    ["a variant she does not have", [...five.nodes, kira()], [...five.wires, asKira], { prompt: "@kira:1:dancing waves" }, 226],
    ["two variants beside three pictures, 15 s", [...three.nodes, kira()], [...three.wires, asKira], { prompt: "@kira:1:smile, then @kira:1:angry", duration: 15 }, 548],
    ["six variants and nothing else wired", [kira()], [asKira], { prompt: variants.map((name) => `@kira:1:${name}`).join(" ") }, 237],
    ["a variant mentioned before and after the prompt", [...five.nodes, kira()], [...five.wires, asKira], { promptPrefix: "@kira:1:smile", promptSuffix: "@kira:1:angry" }, 248],
    ["a variant mentioned in the Text wired to a prompt that names it", [...five.nodes, kira(), text({ label: "Scene", text: "@kira:1:smile waves" })], [...five.wires, asKira, fromText], { prompt: "{Scene}" }, 237],
    ["a variant mentioned in the Text of a node with no prompt of its own", [...five.nodes, kira(), text({ text: "@kira:1:smile waves" })], [...five.wires, asKira, fromText], { prompt: "" }, 237],
    ["her portrait hidden, which adds nothing beside a picture wired twice", [...wired(1, 2, 3, 4, 5, 5).nodes, kira()], [...wired(1, 2, 3, 4, 5, 5).wires, asKira], { suppressedCanonicalCharacterIds: ["kira"] }, 237],
    ["a picture wired twice, and nothing added", wired(1, 2, 3, 4, 5, 5).nodes, wired(1, 2, 3, 4, 5, 5).wires, {}, 226],
    ["a picture wired twice, and one added", wired(1, 2, 3, 4, 5, 5).nodes, wired(1, 2, 3, 4, 5, 5).wires, { extraRefs: [{ id: "x", url: file("added") }] }, 226],
    ["an added picture that is wired too", wired(1, 2, 3, 4, 5, 6).nodes, wired(1, 2, 3, 4, 5, 6).wires, { extraRefs: [{ id: "x", url: file("pic-1") }] }, 226],
    ["pictures and a Reference Sheet's panels", [...three.nodes, sheet], [...three.wires, onReferences("sheet", "panels")], {}, 237],
    ["the same put in order by hand: one picture for each node", [...three.nodes, sheet], [...three.wires, onReferences("sheet", "panels")], { [order]: ["sheet", "p1"] }, 220],
    ["two places, each wired by both of its outputs", [...wired(1, 2, 3, 4).nodes, place("park"), place("harbor")], [...wired(1, 2, 3, 4).wires, ...["park", "harbor"].flatMap((id) => [onReferences(id), onReferences(id, "locationRef")])], {}, 226],
    ["two places wired twice by their picture, in order by hand", [...wired(1, 2, 3, 4).nodes, place("park"), place("harbor")], [...wired(1, 2, 3, 4).wires, ...["park", "harbor"].flatMap((id) => [onReferences(id), onReferences(id)])], { [order]: ["harbor"] }, 226],
    ["pictures and the stills of a 3D render", [...three.nodes, render], [...three.wires, onReferences("render", "stills")], {}, 237],
    ["the picture of a script's one scene beside its prompt", [...five.nodes, script], [...five.wires, wire("script", "prompt", "images")], { prompt: "" }, 226],
    // Both older nodes have one input for all that is not a reference.
    ["her portrait, and a variant, from another input", [...five.nodes, kira()], [...five.wires, wire("kira", type === "generate-video" ? "assets" : "in", "characterRef")], { prompt: "@kira:1:smile waves" }, 237],
  ]

  it.each(cases)("%s", async (_name, nodes, wires, data, credits) => {
    const graph = [...nodes, h3(data)]
    // The run of the video alone: every other node keeps what it holds.
    const { hold: estimate } = await estimateRunSetFigures(graph, wires, new Set(["v"]))
    expect({ estimate, hold: await holdOf(graph, wires) }).toEqual({ estimate: credits, hold: credits })
  })
})

describe("a sixth picture of an older video node on MiniMax H3 that is no reference", () => {
  const ids = [1, 2, 3, 4, 5]
  const references = ids.map((n) => wire(`p${n}`, "references", "image"))
  const onInput = wire("p6", "in", "image")
  const cases: Array<[string, string, Wire[], Record<string, unknown>, number]> = [
    ["the start frame wired to Image to Video", "image-to-video", [onInput], {}, 226],
    ["the start frame set on it", "image-to-video", [], { imageUrl: "https://cdn.example.com/start.png" }, 226],
    ["Text to Video sends none", "text-to-video", [onInput], {}, 220],
    ["but one that is put in order by hand with its references", "text-to-video", [onInput], { connectedRefImageOrder: ["p1"] }, 226],
  ]

  it.each(cases)("%s", async (_name, type, wires, data, credits) => {
    const graph = [...ids, 6].map(picture)
    const all = [...graph, node(type, { provider: "minimax-h3", duration: 6, resolution: "2K", ...data })]
    const { hold: estimate } = await estimateRunSetFigures(all, [...references, ...wires], new Set(["v"]))
    expect({ estimate, hold: await holdOf(all, [...references, ...wires]) }).toEqual({ estimate: credits, hold: credits })
  })
})

describe("a length or a model mapped from another node is the one estimated", () => {
  const length = { id: "s", type: "duration", data: { seconds: 10 } }
  const model = { id: "s", type: "provider", data: { provider: "seedance-2" } }
  const cases: Array<[string, SimpleNode, string, Record<string, unknown>, number]> = [
    ["Seedance 2 Fast saved at 5 s, 10 s mapped", length, "duration", { provider: "seedance-2-fast", duration: 5, resolution: "720p" }, 682],
    ["MiniMax H3 saved at 5 s, 10 s mapped", length, "duration", { provider: "minimax-h3", duration: 5 }, 363],
    ["Kling 2.5 Turbo saved, Seedance 2 mapped", model, "provider", { provider: "kling-turbo", duration: 5, resolution: "720p" }, 572],
  ]
  it.each(cases)("%s, by a mapping and by a wire into the field", async (_name, source, field, data, credits) => {
    const mapped = node("generate-video", { ...data, fieldMappings: { [field]: { sourceNodeId: "s" } } })
    expect(await both([source, mapped])).toEqual({ estimate: credits, hold: credits })
    const wired = node("generate-video", data)
    expect(await both([source, wired], [{ source: "s", target: "v", targetHandle: `field-${field}` }])).toEqual({ estimate: credits, hold: credits })
  })

  it("on Generate Video Pro too", async () => {
    const mapped = node("generate-video-pro", { provider: "seedance-2", duration: 5, resolution: "720p", fieldMappings: { duration: { sourceNodeId: "s" } } })
    const long = { ...length, data: { seconds: 30 } }
    expect(await both([long, mapped])).toEqual({ estimate: 3177, hold: 3177 })
  })

  it("a mapping whose source is gone, or gives nothing, leaves the saved length", async () => {
    const data = { provider: "seedance-2-fast", duration: 5, resolution: "720p", fieldMappings: { duration: { sourceNodeId: "s" } } }
    for (const nodes of [[node("generate-video", data)], [{ id: "s", type: "duration", data: {} }, node("generate-video", data)]]) {
      const { estimate, hold } = await both(nodes)
      expect(hold).toBe(341)
      expect(estimate).toBe(hold)
    }
  })
})

describe("an old Image to Video or Text to Video node that names no model", () => {
  it.each([
    ["image-to-video", {}, 176],
    ["image-to-video", { duration: 10 }, 352],
    ["image-to-video", { sound: true }, 352],
    ["text-to-video", {}, 176],
    ["text-to-video", { duration: 10 }, 352],
  ])("%s %j is estimated at the model it runs", async (type, data, credits) => {
    const wires = type === "image-to-video" ? [wire("p1", "startFrame", "image")] : []
    const nodes = [...(wires.length > 0 ? [picture(1)] : []), node(type, data)]
    expect(await both(nodes, wires)).toEqual({ estimate: credits, hold: credits })
  })

  it("with a reference clip wired, too", async () => {
    for (const type of ["image-to-video", "text-to-video"]) {
      const { estimate, hold } = await both([clip("clip-6s.mp4"), node(type, {})], [wire("clip", "references")])
      if (typeof hold === "number") expect(estimate, type).toBe(hold)
    }
  })
})

describe("a saved node that names a replaced model, with a reference clip", () => {
  it.each([
    [6, 93],
    [9.4, 125],
  ])("a %s s clip is estimated on the model it runs as", async (sec, credits) => {
    const nodes = [clip(`clip-${sec}s.mp4`), node("generate-video", { provider: "seedance", duration: 8 })]
    expect(await both(nodes, [wire("clip", "videoReferences")])).toEqual({ estimate: credits, hold: credits })
  })
})
