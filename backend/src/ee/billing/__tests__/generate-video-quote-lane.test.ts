// @test-units-by-name names Generate Video and the picture nodes it wires into it, and reads the video price rows by id
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import type { VideoRunStart, VideoStartGraphNode } from "@nodaro/render-rules"
import { mergeExposedSettings, type ComponentMetadata } from "@nodaro/shared/apps"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { IMAGE_PRODUCER_TYPES } from "@nodaro/shared/nodes"

import { isSourceNode } from "../../../services/workflow-engine/execution-graph.js"
import { resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../../../services/workflow-engine/output-extractor.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, ResolvedInputs, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { videoRunStartsOf } from "../../../services/workflow-engine/video-run-start.js"
import { applyInputOverridesToNodes } from "../../../workers/apply-input-overrides.js"
import { CreditsService, estimateWorkflowListingRange, getNodeModelIdentifier, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

/** What each kind of wiring gives the run. */
const WIRED: Readonly<Record<VideoRunStart, ResolvedInputs>> = {
  frame: { startFrameUrl: "https://r2/frame.png" },
  images: { referenceImageUrls: ["https://r2/reference.png"] },
  text: {},
}
const STARTS = Object.keys(WIRED) as VideoRunStart[]

/** Every length and size a model lists, each also left out. */
function settingsOf(provider: string) {
  const entry = MODEL_CATALOG[provider]
  return [undefined, ...(entry?.resolutions ?? [])].flatMap((resolution) =>
    [undefined, ...(entry?.durations ?? [])].map((duration) => ({ ...(resolution !== undefined && { resolution }), ...(duration !== undefined && { duration }) })))
}

/** The id the workflow run reserves under, or undefined when it refuses the run (a model that needs an image). */
function reservedId(data: Record<string, unknown>, start: VideoRunStart): string | undefined {
  try {
    return buildPayload({ id: "v", type: "generate-video", data }, "job", WIRED[start]).modelIdentifier
  } catch {
    return undefined
  }
}

describe("a Generate Video node is quoted at the row its run reserves", () => {
  it.each(VIDEO_GEN_PROVIDERS)("%s, for every length and size, from a frame, from images and from text", (provider) => {
    const apart: string[] = []
    for (const start of STARTS) for (const settings of settingsOf(provider)) {
      const data = { provider, prompt: "a fox in the snow", ...settings }
      const reserved = reservedId(data, start)
      if (reserved === undefined) continue
      const quoted = getNodeModelIdentifier({ id: "v", type: "generate-video", data }, { videoStart: start })
      if (quoted !== reserved) apart.push(`${start} ${JSON.stringify(settings)}: quoted ${quoted}, reserved ${reserved}`)
    }
    expect(apart).toEqual([])
  })

  it("with its wires not known, it is quoted at the dearest of them", () => {
    const below: string[] = []
    for (const provider of VIDEO_GEN_PROVIDERS) for (const settings of settingsOf(provider)) {
      const data = { provider, prompt: "a fox in the snow", ...settings }
      const priceOf = (videoStart: VideoRunStart | undefined) => {
        const id = getNodeModelIdentifier({ id: "v", type: "generate-video", data }, { videoStart })
        return id === undefined ? undefined : STATIC_CREDIT_COSTS[id]
      }
      const unknown = priceOf(undefined)
      const dearest = Math.max(...STARTS.filter((start) => reservedId(data, start) !== undefined).map((start) => priceOf(start) ?? Number.NaN))
      if (unknown === undefined || !(unknown >= dearest)) below.push(`${provider} ${JSON.stringify(settings)}: ${unknown} < ${dearest}`)
    }
    expect(below).toEqual([])
  })
})

describe("a Generate Video node that names no model", () => {
  /** What its card shows and its own Run sends: the default model at its paired length, 480p. */
  const CLIP = "seedance-2-fast:4s:480p"
  const UNNAMED: ReadonlyArray<Record<string, unknown>> = [{}, { provider: "" }, { provider: null }]

  it("a workflow runs that clip, from a frame, from images and from text", () => {
    for (const start of STARTS) for (const model of UNNAMED) {
      const { modelIdentifier, payload } = buildPayload({ id: "v", type: "generate-video", data: { prompt: "a fox in the snow", ...model } }, "job", WIRED[start])
      expect({ id: modelIdentifier, provider: payload.provider, duration: payload.duration, resolution: payload.resolution }, `${start} ${JSON.stringify(model)}`)
        .toEqual({ id: CLIP, provider: "seedance-2-fast", duration: 4, resolution: "480p" })
    }
  })

  it("a length and a size it stores are kept", () => {
    const data = { prompt: "a fox in the snow", duration: 6, resolution: "720p" }
    expect(reservedId(data, "text")).toBe("seedance-2-fast:6s:720p")
    expect(getNodeModelIdentifier({ id: "v", type: "generate-video", data }, { videoStart: "text" })).toBe("seedance-2-fast:6s:720p")
  })

  it("an estimate prices that clip", () => {
    for (const model of UNNAMED) {
      const node = { id: "v", type: "generate-video", data: { prompt: "a fox in the snow", ...model } }
      expect(CreditsService.estimateWorkflowBaseCredits([node], []), JSON.stringify(model)).toBe(STATIC_CREDIT_COSTS[CLIP])
    }
  })
})

/**
 * A component's run sends the settings its node stores, and the server sets
 * them on the component's own nodes. A Kling 3.0 node renders the size of its
 * quality, whatever size it was left with: that size, published and stored
 * without anyone choosing it, must not become the one that runs.
 */
describe("a Kling 3.0 node run with a size from outside", () => {
  /** What the run reserves under with `sent` set on the node. */
  const runId = (held: Record<string, unknown>, sent: Record<string, Record<string, unknown>>) => {
    const node = { id: "v", type: "generate-video", data: { provider: "kling-3.0", prompt: "a fox in the snow", duration: 5, ...held } as Record<string, unknown> }
    applyInputOverridesToNodes([node], sent)
    return buildPayload(node, "job", WIRED.text).modelIdentifier
  }
  /** The settings a component stores, as its run sends them. `published` is the size the component was published with. */
  const component = (stored: Record<string, unknown>, published: unknown) =>
    mergeExposedSettings({}, stored, {
      inputs: [], outputs: [],
      exposedSettings: [{ nodeId: "v", field: "resolution", label: "Resolution", type: "select", defaultValue: published, quick: { nodeType: "generate-video", context: { provider: "kling-3.0", duration: 5 } } }],
    } satisfies ComponentMetadata)

  const NODES: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    ["Standard, left with 1080P", { mode: "std", resolution: "1080P" }, "720p"],
    ["Pro, left with 720P", { mode: "pro", resolution: "720P" }, "1080p"],
    ["Pro under the older name, left with 720P", { kling3Mode: "pro", resolution: "720P" }, "1080p"],
    ["4K, left with 1080P", { mode: "4K", resolution: "1080P" }, "4k"],
    ["4K, with no size", { mode: "4K" }, "4k"],
  ]

  it.each(NODES)("%s: a component that stores the published size, or none, runs the node's own", (_name, held, own) => {
    const id = `kling-3.0:5s:${own}:audio`
    expect(runId(held, {})).toBe(id)
    // Published with the size its run makes, and, before, with the one the node was left with.
    for (const published of [own === "4k" ? "4K" : own.toUpperCase(), held.resolution]) for (const stored of [{}, { "v:resolution": published }]) {
      expect(runId(held, component(stored, published)), JSON.stringify({ published, stored })).toBe(id)
    }
  })

  it.each(NODES)("%s: a size asked for is the one that runs and is priced", (_name, held, own) => {
    for (const [size, named] of [["720P", "720p"], ["1080P", "1080p"], ["4K", "4k"]] as const) {
      expect(runId(held, { v: { resolution: size } }), `an override, ${size}`).toBe(`kling-3.0:5s:${named}:audio`)
      if (named !== own) expect(runId(held, component({ "v:resolution": size }, own === "4k" ? "4K" : own.toUpperCase())), `a component, ${size}`).toBe(`kling-3.0:5s:${named}:audio`)
    }
  })
})

const PICTURE = "https://r2/picture.png"
const rowOf = (id: string | undefined) => (id === undefined ? undefined : STATIC_CREDIT_COSTS[id])
const from = (type: string, data: Record<string, unknown> = {}): SimpleNode => ({ id: "pic", type, data })
const video = (settings: Record<string, unknown>): SimpleNode => ({ id: "v", type: "generate-video", data: { prompt: "a fox in the snow", ...settings } })
const wireInto = (targetHandle: string): SimpleEdge[] => [{ id: "e", source: "pic", target: "v", sourceHandle: null, targetHandle } as SimpleEdge]

/** What the run reserves with this graph: the engine's own inputs, then its own payload. `made` is what the picture's node outputs in the run. */
function runRow(source: SimpleNode, node: SimpleNode, edges: SimpleEdge[], made?: string): number | undefined {
  const output = made ? { imageUrl: made } : extractSourceNodeOutput(source) ?? extractSavedNodeOutput(source)
  const states: Record<string, NodeExecutionState> = output ? { pic: { status: "completed", output } as NodeExecutionState } : {}
  const inputs = resolveNodeInputs(node, edges, states, [source, node])
  return rowOf(buildPayload(node, "job", inputs).modelIdentifier)
}

/** The estimate of the video node alone (`runs` = what the priced run executes). */
function quotedRow(source: SimpleNode, node: SimpleNode, edges: SimpleEdge[], runs: "video only" | "both"): number {
  let row = 0
  CreditsService.estimateWorkflowCreditsAt(
    { base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => base },
    [source, node] as EstimateNode[], edges as EstimateEdge[],
    runs === "both" ? undefined : { runNodeIds: new Set(["v"]) },
    (id, credits) => { if (id === "v") row = credits },
  )
  return row
}

describe("a wire counts as the picture that arrives on it", () => {
  const MODELS = [{ provider: "grok-i2v" }, { provider: "bytedance-lite" }, { provider: "bytedance-pro", duration: 5 }, { provider: "hailuo-standard", resolution: "512P" }, { provider: "wan-i2v" }]
  const HANDLES = ["startFrame", "endFrame", "imageReferences"]

  it.each(MODELS)("$provider: an upload with no file, or a picture not made yet, is quoted as the run from text", (settings) => {
    for (const handle of HANDLES) for (const source of [from("upload-image"), from("generate-image"), from("character", { name: "Dana" })]) {
      const node = video(settings)
      expect(quotedRow(source, node, wireInto(handle), "video only"), `${source.type} into ${handle}`).toBe(runRow(source, node, wireInto(handle)))
    }
    expect(quotedRow(from("upload-image"), video(settings), wireInto("startFrame"), "both"), "an empty upload is empty in a whole run too").toBe(runRow(from("upload-image"), video(settings), wireInto("startFrame")))
  })

  it.each(MODELS)("$provider: a picture that is there, or that the run makes first, is quoted as the run from it", (settings) => {
    for (const handle of HANDLES) {
      const node = video(settings)
      const upload = from("upload-image", { url: PICTURE })
      expect(quotedRow(upload, node, wireInto(handle), "video only"), `an upload into ${handle}`).toBe(runRow(upload, node, wireInto(handle)))
      const made = from("generate-image", { provider: "nano-banana", prompt: "a fox" })
      expect(quotedRow(made, node, wireInto(handle), "both"), `made in the run, into ${handle}`).toBe(runRow(made, node, wireInto(handle), PICTURE))
    }
  })

  it("a node that does not run counts as holding a picture exactly when the run finds one on it", () => {
    const SHAPES: ReadonlyArray<Record<string, unknown>> = [
      {}, { url: PICTURE }, { generatedImageUrl: PICTURE }, { generatedMaskUrl: PICTURE }, { maskUrl: PICTURE }, { sourceImageUrl: PICTURE }, { defaultAssetUrl: PICTURE },
      { generatedResults: [{ url: PICTURE }] }, { generatedResults: [{ imageUrl: PICTURE, maskUrl: PICTURE }] }, { generatedResults: [{ url: PICTURE }], panelUrls: [PICTURE] },
    ]
    const node = video({ provider: "grok-i2v" })
    const apart: string[] = []
    for (const type of [...IMAGE_PRODUCER_TYPES, "character", "face", "object", "creature", "location"]) for (const data of SHAPES) {
      const source = from(type, data)
      const wires = wireInto("startFrame").map((e) => (type === "generate-mask" ? { ...e, sourceHandle: "mask" } : e))
      // As the orchestrator seeds a node its run does not execute.
      const held = isSourceNode(type) ? extractSourceNodeOutput(source) : extractSavedNodeOutput(source) ?? extractSourceNodeOutput(source)
      const got = resolveNodeInputs(node, wires, held ? { pic: seededFromSavedData(held) } : {}, [source, node])
      const run = got.startFrameUrl || got.endFrameUrl || got.imageUrl ? "frame" : "text"
      const read = videoRunStartsOf([source, node] as VideoStartGraphNode[], wires, new Set())("v")
      if (read !== run) apart.push(`${type} ${JSON.stringify(data)}: read ${read}, the run gets ${run}`)
    }
    expect(apart).toEqual([])
  })

  it("an app's picture: listed from the run with it, up to the dearer run without it", async () => {
    const node = video({ provider: "grok-i2v" })
    const graph = [from("upload-image"), node] as EstimateNode[]
    const edges = wireInto("startFrame") as EstimateEdge[]
    const given = runRow(from("upload-image", { url: PICTURE }), node, wireInto("startFrame"))!
    const without = runRow(from("upload-image"), node, wireInto("startFrame"))!
    expect(without).toBeGreaterThan(given)
    const app = await estimateWorkflowListingRange(graph, edges, { publishType: "app", replaceableMediaNodeIds: new Set(["pic"]) })
    expect({ from: app.floor.preview, upTo: app.ceiling.preview }).toEqual({ from: given, upTo: without })
    // A template's cloner fills the upload in: one price.
    const template = await estimateWorkflowListingRange(graph, edges, { publishType: "template" })
    expect({ from: template.floor.preview, upTo: template.ceiling.preview }).toEqual({ from: given, upTo: given })
  })
})

/**
 * Every output that can carry a picture, wired to every input a picture can
 * reach: the start the price reads off the wires is the one the engine's own
 * inputs give the run. Some sources go to the start frame wherever they land.
 */
describe("the start read off a wire is the one the run gets", () => {
  const upload: SimpleNode = { id: "up", type: "upload-image", data: { url: PICTURE } }
  const feed = { id: "f", source: "up", target: "pic", sourceHandle: null, targetHandle: "in" } as SimpleEdge
  const whole = { imageUrl: PICTURE, maskUrl: PICTURE, panelUrls: [PICTURE], shotStills: [{ shotIndex: 0, frame: 0, assetId: "a", url: PICTURE }], json: { imageUrl: PICTURE } }
  type Output = { type: string; pip: string | null; data?: Record<string, unknown>; nodes?: SimpleNode[]; edges?: SimpleEdge[] }
  const OUTPUTS: readonly Output[] = [
    ...[...IMAGE_PRODUCER_TYPES].filter((type) => type !== "pro-3d-render").map((type) => ({ type, pip: type === "reference-sheet" ? "sheet" : null })),
    ...["character", "face", "object", "creature", "location"].map((type) => ({ type, pip: null, data: { sourceImageUrl: PICTURE } })),
    { type: "reference-sheet", pip: "panels" },
    { type: "pro-3d-render", pip: "stills" },
    { type: "meta-ads-scrape", pip: "image" }, { type: "instagram-scrape", pip: "image" }, { type: "site-capture", pip: "image" }, { type: "site-capture", pip: null },
    ...["c1", "list"].map((pip) => ({ type: "list", pip, data: { columns: [{ handleId: "c1", type: "image-url" }], rows: [[PICTURE]] } })),
    { type: "group", pip: "out-image", nodes: [{ ...upload, parentId: "pic" } as SimpleNode] },
    { type: "collect", pip: "out-image", nodes: [upload], edges: [feed] },
  ]
  const HANDLES = ["startFrame", "endFrame", "image", "imageReferences", "references", "assets", "prompt", null]

  it.each(OUTPUTS)("$type, $pip", ({ type, pip, data, nodes = [], edges = [] }) => {
    const source: SimpleNode = { id: "pic", type, data: { generatedResults: [{ url: PICTURE }], url: PICTURE, maskUrl: PICTURE, panelUrls: [PICTURE], ...data } }
    const node = video({ provider: "grok-i2v" })
    const graph = [source, node, ...nodes]
    // A list, a group and a collected result hold their own values: the engine reads them off the graph.
    const states: Record<string, NodeExecutionState> = { up: { status: "completed", output: { imageUrl: PICTURE } } as NodeExecutionState }
    if (!["list", "group", "collect"].includes(type)) states.pic = { status: "completed", output: whole } as unknown as NodeExecutionState
    const apart: string[] = []
    for (const targetHandle of HANDLES) {
      const wires = [{ id: "e", source: "pic", target: "v", sourceHandle: pip, targetHandle } as SimpleEdge, ...edges]
      const got = resolveNodeInputs(node, wires, states, graph)
      const run = got.startFrameUrl || got.endFrameUrl || got.imageUrl ? "frame" : got.referenceImageUrls?.length ? "images" : "text"
      const read = videoRunStartsOf(graph, wires, new Set(["pic"]))("v")
      if (read !== run) apart.push(`into ${targetHandle}: read ${read}, the run gets ${run}`)
    }
    expect(apart).toEqual([])
  })
})
