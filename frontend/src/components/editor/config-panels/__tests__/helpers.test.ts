import { describe, it, expect, afterEach } from "vitest"
import { __setEditPlanModesForTests } from "@/lib/edit-plan-modes"
import {
  FIELD_COMPATIBLE_TYPES,
  getCompatibleSources,
  getConnectedSources,
  getConnectedProviderModel,
  extractDisplayValue,
  getModelIdentifier,
  buildCreditModelIdentifier,
} from "../helpers"
import { sunoCreditType, SUNO_SELECT_OPERATIONS, buildVideoCreditModelIdentifier, tailExtendCreditId } from "@nodaro/shared/credits"
import { SUNO_MODELS, applyDefaultVideoSelection, DEFAULT_TRANSCRIBE_NODE_PROVIDER } from "@nodaro/shared/models"
import { mergeNodeInputOverrides } from "@nodaro/shared/apps"
import { uiResolutionFill } from "@nodaro/shared/video"
import type { SourceNodeInfo } from "../types"
import { getAspectRatiosForModel } from "../model-options"
import type { SceneNodeType, WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { workflowNode } from "@/test-utils/typed-mocks"

function makeSource(overrides: Partial<SourceNodeInfo> = {}): SourceNodeInfo {
  return {
    id: "src-1",
    type: "text-prompt",
    label: "Prompt",
    value: "hello",
    ...overrides,
  }
}

type NodeOverrides = Partial<Omit<WorkflowNode, "type" | "data">> & {
  readonly type?: SceneNodeType
  readonly data?: Record<string, unknown>
}

/**
 * A canvas node (`workflowNode`) with this file's defaults: id "n1", a Text
 * Prompt saying "hello". `data` replaces the whole data; its label defaults
 * to the node's type.
 */
function makeNode({ id = "n1", type = "text-prompt", data = { label: "Test", text: "hello" }, ...extra }: NodeOverrides = {}): WorkflowNode {
  return workflowNode(id, type, data, extra)
}

function makeEdge(overrides: Partial<WorkflowEdge> = {}): WorkflowEdge {
  return {
    id: "e1",
    source: "n1",
    target: "n2",
    ...overrides,
  }
}

describe("FIELD_COMPATIBLE_TYPES", () => {
  it("has entries for prompt, negativePrompt, style, provider, etc.", () => {
    expect(FIELD_COMPATIBLE_TYPES.prompt).toContain("text-prompt")
    expect(FIELD_COMPATIBLE_TYPES.negativePrompt).toContain("text-prompt")
    expect(FIELD_COMPATIBLE_TYPES.style).toContain("style-guide")
    expect(FIELD_COMPATIBLE_TYPES.provider).toContain("provider")
    expect(FIELD_COMPATIBLE_TYPES.aspectRatio).toContain("aspect-ratio")
    expect(FIELD_COMPATIBLE_TYPES.duration).toContain("duration")
  })

  it("tone accepts both text-prompt and tone", () => {
    expect(FIELD_COMPATIBLE_TYPES.tone).toContain("text-prompt")
    expect(FIELD_COMPATIBLE_TYPES.tone).toContain("tone")
  })
})

describe("getCompatibleSources", () => {
  const textSource = makeSource({ id: "s1", type: "text-prompt" })
  const providerSource = makeSource({ id: "s2", type: "provider", providerCategory: "image" })
  const styleSource = makeSource({ id: "s3", type: "style-guide" })

  it("filters sources by compatible type (text sources, provider excluded)", () => {
    // `prompt` now accepts all text-producing source types (text-prompt,
    // llm-chat, style-guide, parameter nodes, etc.) — the whitelist was
    // previously over-narrow (`text-prompt` only), hiding the dropdown
    // whenever any other text source was wired. Provider source still
    // excluded because it's not text.
    const result = getCompatibleSources("prompt", [textSource, providerSource, styleSource])
    expect(result.map((r) => r.id).sort()).toEqual(["s1", "s3"])
    expect(result.find((r) => r.type === "provider")).toBeUndefined()
  })

  it("returns all sources when field has no type restriction", () => {
    const result = getCompatibleSources("unknownField", [textSource, providerSource])
    expect(result).toHaveLength(2)
  })

  it("filters provider sources by category", () => {
    const imageProvider = makeSource({ id: "p1", type: "provider", providerCategory: "image" })
    const videoProvider = makeSource({ id: "p2", type: "provider", providerCategory: "video" })
    const result = getCompatibleSources("provider", [imageProvider, videoProvider], "image")
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe("p1")
  })

  it("allows all provider categories when providerCategory is not specified", () => {
    const imageProvider = makeSource({ id: "p1", type: "provider", providerCategory: "image" })
    const videoProvider = makeSource({ id: "p2", type: "provider", providerCategory: "video" })
    const result = getCompatibleSources("provider", [imageProvider, videoProvider])
    expect(result).toHaveLength(2)
  })

  it("deduplicates sources by id", () => {
    const dup1 = makeSource({ id: "same", type: "text-prompt" })
    const dup2 = makeSource({ id: "same", type: "text-prompt" })
    const result = getCompatibleSources("prompt", [dup1, dup2])
    expect(result).toHaveLength(1)
  })

  it("returns empty array when no sources match", () => {
    const result = getCompatibleSources("prompt", [providerSource])
    expect(result).toHaveLength(0)
  })
})

describe("getConnectedSources", () => {
  it("returns sources connected to the target node", () => {
    const nodes = [makeNode({ id: "n1", type: "text-prompt", data: { label: "Prompt", text: "hi" } })]
    const edges = [makeEdge({ source: "n1", target: "n2" })]
    const result = getConnectedSources("n2", edges, nodes)
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe("n1")
    expect(result[0].type).toBe("text-prompt")
  })

  it("ignores edges not targeting this node", () => {
    const nodes = [makeNode({ id: "n1" })]
    const edges = [makeEdge({ source: "n1", target: "n3" })]
    const result = getConnectedSources("n2", edges, nodes)
    expect(result).toHaveLength(0)
  })

  it("skips edges with missing source nodes", () => {
    const edges = [makeEdge({ source: "missing", target: "n2" })]
    const result = getConnectedSources("n2", edges, [])
    expect(result).toHaveLength(0)
  })

  it("sets providerCategory for provider nodes", () => {
    const nodes = [makeNode({ id: "n1", type: "provider", data: { label: "P", category: "image", provider: "flux", model: "flux-pro" } })]
    const edges = [makeEdge({ source: "n1", target: "n2" })]
    const result = getConnectedSources("n2", edges, nodes)
    expect(result[0].providerCategory).toBe("image")
  })

  it("does not set providerCategory for non-provider nodes", () => {
    const nodes = [makeNode({ id: "n1", type: "text-prompt", data: { label: "P", text: "hi" } })]
    const edges = [makeEdge({ source: "n1", target: "n2" })]
    const result = getConnectedSources("n2", edges, nodes)
    expect(result[0].providerCategory).toBeUndefined()
  })

  // A Teleport Receive passes on exactly what entered its Send. The panel lists
  // the wire by what it CARRIES (the origin's type, pip and data) under the id
  // it was DRAWN from (the Receive) — per-wire settings are saved under that id.
  it("lists a wire leaving a Teleport Receive by what its Send carries, keyed by the Receive", () => {
    const nodes = [
      makeNode({ id: "o", type: "upload-audio", data: { label: "Song", url: "https://cdn.example/a.mp3" } }),
      makeNode({ id: "s", type: "teleport-send", data: { label: "Send" } }),
      makeNode({ id: "r", type: "teleport-receive", data: { label: "Receive" } }),
    ]
    const edges = [
      makeEdge({ id: "e1", source: "o", sourceHandle: "audio", target: "s", targetHandle: "in" }),
      makeEdge({ id: "e2", source: "s", sourceHandle: "out", target: "r", targetHandle: "in", data: { teleporter: true } }),
      makeEdge({ id: "e3", source: "r", sourceHandle: "out", target: "m", targetHandle: "in" }),
    ]
    const result = getConnectedSources("m", edges, nodes)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id: "r",
      type: "upload-audio",
      label: "Song",
      sourceHandle: "audio",
      targetHandle: "in",
    })
    expect(result[0].nodeData?.url).toBe("https://cdn.example/a.mp3")
  })
})

describe("getConnectedProviderModel", () => {
  it("returns model from connected provider node", () => {
    const fieldMappings = { provider: { sourceNodeId: "p1" } }
    const sources: SourceNodeInfo[] = [makeSource({ id: "p1", type: "provider" })]
    const nodes = [makeNode({ id: "p1", type: "provider", data: { provider: "flux", model: "flux-pro" } })]
    const result = getConnectedProviderModel(fieldMappings, sources, nodes)
    expect(result).toBe("flux-pro")
  })

  it("reads the model of a provider sent through a Teleport pair (mapped by the Receive's id)", () => {
    const nodes = [
      makeNode({ id: "p", type: "provider", data: { label: "P", category: "image", provider: "flux", model: "flux-pro" } }),
      makeNode({ id: "s", type: "teleport-send", data: { label: "Send" } }),
      makeNode({ id: "r", type: "teleport-receive", data: { label: "Receive" } }),
    ]
    const edges = [
      makeEdge({ id: "e1", source: "p", sourceHandle: "out", target: "s", targetHandle: "in" }),
      makeEdge({ id: "e2", source: "s", sourceHandle: "out", target: "r", targetHandle: "in", data: { teleporter: true } }),
      makeEdge({ id: "e3", source: "r", sourceHandle: "out", target: "m", targetHandle: "field-provider" }),
    ]
    const sources = getConnectedSources("m", edges, nodes)
    expect(getConnectedProviderModel({ provider: { sourceNodeId: "r" } }, sources, nodes)).toBe("flux-pro")
  })

  it("returns undefined when no provider mapping exists", () => {
    const result = getConnectedProviderModel({}, [], [])
    expect(result).toBeUndefined()
  })

  it("returns undefined when source is not a provider type", () => {
    const fieldMappings = { provider: { sourceNodeId: "s1" } }
    const sources: SourceNodeInfo[] = [makeSource({ id: "s1", type: "text-prompt" })]
    const nodes = [makeNode({ id: "s1" })]
    const result = getConnectedProviderModel(fieldMappings, sources, nodes)
    expect(result).toBeUndefined()
  })

  it("returns undefined when source node is not found in nodes array", () => {
    const fieldMappings = { provider: { sourceNodeId: "p1" } }
    const sources: SourceNodeInfo[] = [makeSource({ id: "p1", type: "provider" })]
    const result = getConnectedProviderModel(fieldMappings, sources, [])
    expect(result).toBeUndefined()
  })
})

describe("extractDisplayValue", () => {
  it("returns text for text-prompt", () => {
    expect(extractDisplayValue({ text: "hello world" }, "text-prompt")).toBe("hello world")
  })

  it("returns tone for tone", () => {
    expect(extractDisplayValue({ tone: "serious" }, "tone")).toBe("serious")
  })

  it("returns text for style-guide", () => {
    expect(extractDisplayValue({ text: "dark moody" }, "style-guide")).toBe("dark moody")
  })

  it("returns provider/model for provider", () => {
    expect(extractDisplayValue({ provider: "flux", model: "flux-pro" }, "provider")).toBe("flux/flux-pro")
  })

  it("returns count + scenes for scene-count", () => {
    expect(extractDisplayValue({ count: 5 }, "scene-count")).toBe("5 scenes")
  })

  it("returns seconds + s for duration", () => {
    expect(extractDisplayValue({ seconds: 10 }, "duration")).toBe("10s")
  })

  it("returns ratio for aspect-ratio", () => {
    expect(extractDisplayValue({ ratio: "16:9" }, "aspect-ratio")).toBe("16:9")
  })

  it("returns motion for motion", () => {
    expect(extractDisplayValue({ motion: "slow" }, "motion")).toBe("slow")
  })

  it("returns 'Audio ready' when reference-audio has videoTitle", () => {
    expect(extractDisplayValue({ videoTitle: "Song" }, "reference-audio")).toBe("Audio ready")
  })

  it("returns label as fallback for unknown node type", () => {
    expect(extractDisplayValue({ label: "My Node" }, "custom-thing")).toBe("My Node")
  })

  it("returns empty string when data is missing for text-prompt", () => {
    expect(extractDisplayValue({}, "text-prompt")).toBe("")
  })
})

describe("getModelIdentifier", () => {
  it("text-to-audio: the per-second row for the node's length — the row the run reserves", () => {
    const t2a = (data: Record<string, unknown>) =>
      makeNode({ id: "t1", type: "text-to-audio", data: { label: "SFX", prompt: "rain", ...data } })
    expect(getModelIdentifier(t2a({ provider: "elevenlabs-sfx", duration: 10 }))).toBe("elevenlabs-sfx:10s")
    expect(getModelIdentifier(t2a({ provider: "elevenlabs-sfx", duration: 0.5 }))).toBe("elevenlabs-sfx:1s")
    expect(getModelIdentifier(t2a({ provider: "elevenlabs-sfx", duration: 22.3 }))).toBe("elevenlabs-sfx:23s")
    // No duration → billed as 5 s; no provider → the default engine's row.
    expect(getModelIdentifier(t2a({ provider: "elevenlabs-sfx" }))).toBe("elevenlabs-sfx:5s")
    expect(getModelIdentifier(t2a({ duration: 8 }))).toBe("elevenlabs-sfx:8s")
  })

  it("prices Video SFX at the row for the wired clip's length, the 300s row (the most a run is charged) when it is unknown", () => {
    const sfx = makeNode({ id: "sfx", type: "video-sfx", data: { label: "SFX", provider: "replicate-mmaudio" } })
    const url = "https://cdn.example/clip.mp4"
    const clip = makeNode({ id: "clip", type: "upload-video", data: { label: "Clip", url, generatedResults: [{ url, duration: 42 }] } })
    const wire = makeEdge({ source: "clip", target: "sfx", targetHandle: "video" })
    expect(getModelIdentifier(sfx, [wire], [clip, sfx])).toBe("replicate-mmaudio:60s")
    expect(getModelIdentifier(sfx)).toBe("replicate-mmaudio:300s")
    // A length the upload only stores beside no file of its own is not read (the server reads none either): unknown.
    const stored = makeNode({ id: "clip", type: "upload-video", data: { label: "Clip", videoDuration: 42 } })
    expect(getModelIdentifier(sfx, [wire], [stored, sfx])).toBe("replicate-mmaudio:300s")
  })

  it("prices Pitch & Tempo at the started minutes of its input, the 30-minute id when the length is unknown", () => {
    const pt = makeNode({ id: "pt", type: "pitch-tempo", data: { label: "Pitch" } })
    const audio = makeNode({ id: "a", type: "upload-audio", data: { label: "Audio", metadata: { durationSeconds: 190 } } })
    const wire = makeEdge({ source: "a", target: "pt", targetHandle: "in" })
    expect(getModelIdentifier(pt, [wire], [audio, pt])).toBe("pitch-tempo:4m")
    expect(getModelIdentifier(pt)).toBe("pitch-tempo:30m")
  })

  it("prices Video Depth at the row for the wired clip's length (a whole second on either provider), the ceiling when it is unknown", () => {
    const depth = (data: Record<string, unknown> = {}) =>
      makeNode({ id: "vd", type: "video-depth", data: { label: "Video Depth", modelSize: "large", ...data } })
    const url = "https://cdn.example/clip.mp4"
    const upload = (sec: number) => makeNode({ id: "clip", type: "upload-video", data: { label: "Clip", url, generatedResults: [{ url, duration: sec }] } })
    const clip = upload(40)
    const wire = makeEdge({ source: "clip", target: "vd", targetHandle: "video" })
    const fal = depth({ provider: "video-depth-anything" })
    expect(getModelIdentifier(fal, [wire], [clip, fal])).toBe("video-depth-anything:40s")
    expect(getModelIdentifier(fal)).toBe("video-depth-anything:300s")
    // A fractional length is rounded up to whole seconds, as the server measures and charges it.
    const short = upload(9.2)
    expect(getModelIdentifier(fal, [wire], [short, fal])).toBe("video-depth-anything:10s")
    const replicate = depth({ provider: "depth-anything-frames" })
    expect(getModelIdentifier(replicate, [wire], [clip, replicate])).toBe("depth-anything-frames:40s")
    expect(getModelIdentifier(replicate, [wire], [short, replicate])).toBe("depth-anything-frames:10s")
    // Unknown length on Replicate: its highest reachable row (it refuses clips over 80 s), not :300s.
    expect(getModelIdentifier(replicate)).toBe("depth-anything-frames:80s")
    // An unknown / missing provider is priced as the default one, as the server estimates it.
    const stray = depth({ provider: "not-a-depth-model" })
    expect(getModelIdentifier(stray, [wire], [clip, stray])).toBe("video-depth-anything:40s")
  })

  it("prices Video Depth from an upload's probed length when its file records none (as the server probes an upload)", () => {
    const url = "https://cdn.example/clip.mp4"
    const clip = makeNode({ id: "clip", type: "upload-video", data: { label: "Clip", url } })
    const wire = makeEdge({ source: "clip", target: "vd", targetHandle: "video" })
    const probed = makeNode({
      id: "vd",
      type: "video-depth",
      data: { label: "Video Depth", modelSize: "large", probedVideo: { url, durationSec: 12 } },
    })
    expect(getModelIdentifier(probed, [wire], [clip, probed])).toBe("video-depth-anything:12s")
    // The upload's recorded length wins over the probe.
    const known = makeNode({ id: "clip", type: "upload-video", data: { label: "Clip", url, generatedResults: [{ url, duration: 40 }] } })
    expect(getModelIdentifier(probed, [wire], [known, probed])).toBe("video-depth-anything:40s")
    // A probe of another file (the upload was replaced since) is not this clip's length: the ceiling.
    const replaced = makeNode({ id: "clip", type: "upload-video", data: { label: "Clip", url: "https://cdn.example/other.mp4" } })
    expect(getModelIdentifier(probed, [wire], [replaced, probed])).toBe("video-depth-anything:300s")
    // A generation's probed take is never read: a node that runs is read at its planned length (5 s + the slack: 6 s).
    const gen = makeNode({ id: "clip", type: "generate-video", data: { label: "Gen", provider: "kling-4", duration: 5 } })
    expect(getModelIdentifier(probed, [wire], [gen, probed], new Set(["clip", "vd"]))).toBe("video-depth-anything:6s")
    // A failed probe (no length) keeps the ceiling.
    const failed = makeNode({
      id: "vd",
      type: "video-depth",
      data: { label: "Video Depth", modelSize: "large", probedVideo: { url: "https://cdn.example/clip.mp4", error: true } },
    })
    expect(getModelIdentifier(failed, [wire], [clip, failed])).toBe("video-depth-anything:300s")
  })

  it("prices Video Retake at its per-second row (the estimate multiplies by the window)", () => {
    const node = makeNode({ type: "video-retake", data: { label: "Retake", provider: "ltx-2.3-pro", retakeDuration: 4 } })
    expect(getModelIdentifier(node)).toBe("ltx-2.3-pro-retake:per-second")
  })

  it("prices LTX 2.3 Pro Extend at its per-second row (the estimate multiplies by the seconds)", () => {
    const node = makeNode({ type: "extend-video", data: { label: "Extend", provider: "ltx-2.3-pro", duration: 12 } })
    expect(getModelIdentifier(node)).toBe("ltx-2.3-pro-extend:per-second")
  })

  it("prices a Seedance extend on its own provider's row — the one builder the route and the run reserve on", () => {
    const extend = (data: Record<string, unknown>) => makeNode({ type: "extend-video", data: { label: "Extend", ...data } })
    expect(getModelIdentifier(extend({ provider: "seedance-2-0-extend", duration: 12, resolution: "1080p" }))).toBe(tailExtendCreditId("seedance-2-0-extend", 12, "1080p"))
    expect(getModelIdentifier(extend({ provider: "seedance-2-0-extend" }))).toBe(tailExtendCreditId("seedance-2-0-extend", undefined, undefined))
    // Gemini Omni Flash 1.2 Extend (decided 2026-11-17): the whole-run quote id — the whole 10 s window when the source is not known…
    expect(getModelIdentifier(extend({ provider: "gemini-omni-flash-1-2-extend", duration: 5, resolution: "4k" }))).toBe("gemini-omni-flash-1-2-extend:4k:sent-10s:added-5s")
    expect(getModelIdentifier(extend({ provider: "gemini-omni-flash-1-2-extend", resolution: "480p" }))).toBe("gemini-omni-flash-1-2-extend:720p:sent-10s:added-8s")
    // …and the source's own seconds when the canvas knows them (an upload's length).
    const gx = { ...extend({ provider: "gemini-omni-flash-1-2-extend", duration: 3, resolution: "720p" }), id: "gx" }
    const up = makeNode({ id: "up", type: "upload-video", data: { url: "https://m.test/u.mp4", duration: 4.37, videoDurationSec: 4.37 } })
    const wire: WorkflowEdge[] = [{ id: "up-gx", source: "up", target: "gx", targetHandle: "video" }]
    expect(getModelIdentifier(gx, wire, [up, gx])).toBe("gemini-omni-flash-1-2-extend:720p:sent-4.37s:added-3s")
    // A tier above the source's is priced at the source's (a 1280×720 upload asked for 4K: 720p).
    const gx4k = { ...extend({ provider: "gemini-omni-flash-1-2-extend", duration: 5, resolution: "4k" }), id: "gx" }
    const up720 = makeNode({ id: "up", type: "upload-video", data: { url: "https://m.test/u.mp4", duration: 12, videoDurationSec: 12, metadata: { width: 1280, height: 720 } } })
    expect(getModelIdentifier(gx4k, wire, [up720, gx4k])).toBe("gemini-omni-flash-1-2-extend:720p:sent-10s:added-5s")
    // A made generation's recorded length is rounded up to the whole second: never below what the hold counts.
    const made = makeNode({ id: "up", type: "generate-video", data: { provider: "seedance-2-5", generatedResults: [{ url: "https://cdn.example.com/g.mp4", duration: 5.04 }], activeResultIndex: 0 } })
    expect(getModelIdentifier(gx, wire, [made, gx])).toBe("gemini-omni-flash-1-2-extend:720p:sent-6s:added-3s")
    expect(getModelIdentifier(extend({ provider: "seedance-2-0-extend", duration: 12, resolution: "1080p" }))).toBe("seedance-2-0-extend:12s:1080p")
    // Seedance 2.5 is charged per second sent and added: its resolution's two-second row
    // (the estimate multiplies by the run's units).
    expect(getModelIdentifier(extend({ provider: "seedance-2-5-extend", duration: 22, resolution: "480p" }))).toBe("seedance-2-5-extend:480p:per-2s")
    expect(getModelIdentifier(extend({ provider: "seedance-2-5-extend" }))).toBe("seedance-2-5-extend:720p:per-2s")
    // A node still naming the retired id is priced as the Seedance 2.5 extend it runs as.
    expect(getModelIdentifier(extend({ provider: "seedance-2-extend", duration: 8 }))).toBe("seedance-2-5-extend:720p:per-2s")
  })

  it("prices a Kling 4 extend on its own rows, a resolution it does not render at 720p", () => {
    const extend = (data: Record<string, unknown>) => makeNode({ type: "extend-video", data: { label: "Extend", ...data } })
    expect(getModelIdentifier(extend({ provider: "kling-4-extend" }))).toBe("kling-4-extend:5s:720p")
    expect(getModelIdentifier(extend({ provider: "kling-4-extend", duration: 22, resolution: "1080p" }))).toBe("kling-4-extend:22s:1080p")
    expect(getModelIdentifier(extend({ provider: "kling-4-extend", duration: 22, resolution: "480p" }))).toBe("kling-4-extend:22s:720p")
  })

  it("prices a PixVerse V6 extend on its own rows: :audio with the sound on (unless turned off), 480p at 540p", () => {
    const extend = (data: Record<string, unknown>) => makeNode({ type: "extend-video", data: { label: "Extend", ...data } })
    expect(getModelIdentifier(extend({ provider: "pixverse-v6-extend" }))).toBe("pixverse-v6-extend:5s:720p:audio")
    expect(getModelIdentifier(extend({ provider: "pixverse-v6-extend", duration: 12, resolution: "1080p", generateAudio: false }))).toBe("pixverse-v6-extend:12s:1080p")
    expect(getModelIdentifier(extend({ provider: "pixverse-v6-extend", duration: 12, resolution: "360p", generateAudio: true }))).toBe("pixverse-v6-extend:12s:360p:audio")
    expect(getModelIdentifier(extend({ provider: "pixverse-v6-extend", duration: 30, resolution: "480p" }))).toBe("pixverse-v6-extend:15s:540p:audio")
  })

  it("prices a Grok extend at its source's resolution: 480p only for a wired Grok Imagine node set to 480p, else the dearer 720p row", () => {
    const extend = (data: Record<string, unknown>) => makeNode({ id: "ext", type: "extend-video", data: { label: "Extend", provider: "grok-extend", ...data } })
    const grok = (data: Record<string, unknown>) => makeNode({ id: "src", type: "generate-video", data: { label: "Grok", ...data } })
    const wire = makeEdge({ id: "w", source: "src", target: "ext", sourceHandle: "video", targetHandle: "video" })
    // Nothing wired: the dearer row, at the seconds it adds (6 or 10; 6 when none).
    expect(getModelIdentifier(extend({}))).toBe("grok-extend:6s:720p")
    expect(getModelIdentifier(extend({ duration: 10 }))).toBe("grok-extend:10s:720p")
    // A resolution the node names is never the price.
    expect(getModelIdentifier(extend({ duration: 10, resolution: "480p" }))).toBe("grok-extend:10s:720p")
    // A Grok Imagine node set to 480p wired in: the 480p row.
    expect(getModelIdentifier(extend({ duration: 10 }), [wire], [grok({ provider: "grok-i2v", resolution: "480p" }), extend({ duration: 10 })])).toBe("grok-extend:10s:480p")
    expect(getModelIdentifier(extend({}), [wire], [grok({ provider: "grok", resolution: "480p" }), extend({})])).toBe("grok-extend:6s:480p")
    // One set to 720p, or to none (Grok may render it at either): the 720p row.
    expect(getModelIdentifier(extend({}), [wire], [grok({ provider: "grok-i2v", resolution: "720p" }), extend({})])).toBe("grok-extend:6s:720p")
    expect(getModelIdentifier(extend({}), [wire], [grok({ provider: "grok-i2v" }), extend({})])).toBe("grok-extend:6s:720p")
    // A stale length is quoted at the one it runs: the nearer of 6 and 10.
    expect(getModelIdentifier(extend({ duration: 15 }))).toBe("grok-extend:10s:720p")
  })

  it("prices a Grok extend at the resolution the Grok node's job recorded for the take its task names — its setting only when it makes a new clip in the run", () => {
    const extend = makeNode({ id: "ext", type: "extend-video", data: { label: "Extend", provider: "grok-extend" } })
    const wire = makeEdge({ id: "w", source: "src", target: "ext", sourceHandle: "video", targetHandle: "video" })
    type Row = { task?: string; recorded?: string; width?: number; height?: number }
    /** The node holds the latest run's task `t-latest`; its results newest first. */
    const ran = (rows: Row[], resolution?: string) =>
      makeNode({
        id: "src",
        type: "generate-video",
        data: {
          label: "Grok", provider: "grok-i2v", ...(resolution ? { resolution } : {}), kieTaskId: "t-latest",
          generatedResults: rows.map((r, i) => ({
            url: `https://cdn.example/${i}.mp4`, jobId: `j${i}`, timestamp: "2026-11-13T00:00:00Z",
            ...(r.task ? { kieTaskId: r.task } : {}), ...(r.recorded ? { recordedResolution: r.recorded } : {}), ...(r.width ? { width: r.width, height: r.height } : {}),
          })),
        },
      })
    const id = (node: ReturnType<typeof ran>, reruns?: ReadonlySet<string>) => getModelIdentifier(extend, [wire], [node, extend], reruns)
    // The take the task names recorded 480p: 480p, whatever the node is set to.
    expect(id(ran([{ task: "t-latest", recorded: "480p" }], "720p"))).toBe("grok-extend:6s:480p")
    // Recorded 720p, set to 480p since: 720p.
    expect(id(ran([{ task: "t-latest", recorded: "720p" }], "480p"))).toBe("grok-extend:6s:720p")
    // The task's take recorded no resolution: 720p.
    expect(id(ran([{ task: "t-latest" }], "480p"))).toBe("grok-extend:6s:720p")
    // A 480p-sized file whose job recorded 720p: 720p (the file's size is never read).
    expect(id(ran([{ task: "t-latest", recorded: "720p", width: 854, height: 480 }], "480p"))).toBe("grok-extend:6s:720p")
    // The newest (720p) result deleted, or results from before they recorded their task: 720p.
    expect(id(ran([{ task: "t-older", recorded: "480p" }], "480p"))).toBe("grok-extend:6s:720p")
    expect(id(ran([{ width: 854, height: 480 }], "480p"))).toBe("grok-extend:6s:720p")
    // A whole run that makes the Grok clip again extends the new one, made at the setting.
    expect(id(ran([{ task: "t-latest", recorded: "720p" }], "480p"), new Set(["src", "ext"]))).toBe("grok-extend:6s:480p")
    expect(id(ran([{ task: "t-latest", recorded: "480p" }], "720p"), new Set(["src", "ext"]))).toBe("grok-extend:6s:720p")
  })

  it("prices an Extend node naming no provider as the Seedance 2.5 extend it runs (EXTEND_VIDEO_DEFAULT_PROVIDER), never the node-type row", () => {
    const extend = (data: Record<string, unknown>) => makeNode({ type: "extend-video", data: { label: "Extend", ...data } })
    expect(getModelIdentifier(extend({}))).toBe(getModelIdentifier(extend({ provider: "seedance-2-5-extend" })))
    expect(getModelIdentifier(extend({}))).toMatch(/^seedance-2-5-extend:/)
    // A saved VEO node keeps its model, on VEO Extend's one row: a retired tier runs, and is priced, as Lite.
    expect(getModelIdentifier(extend({ provider: "veo-extend" }))).toBe("veo-extend")
    expect(getModelIdentifier(extend({ provider: "veo-extend", model: "quality" }))).toBe("veo-extend")
    expect(getModelIdentifier(extend({ provider: "veo-extend", model: "fast" }))).toBe("veo-extend")
  })

  it("returns the llm credit identifier for llm-chat nodes", () => {
    const node = makeNode({ type: "llm-chat", data: { label: "Generate Text", llmModel: "claude-sonnet-4.6" } })
    expect(getModelIdentifier(node)).toBe("llm-chat")
  })

  it("bumps the displayed tier for xhigh/max effort (matches guard + reservation)", () => {
    const node = makeNode({ type: "llm-chat", data: { label: "Generate Text", llmModel: "gpt-5.6-terra", reasoningEffort: "max" } })
    expect(getModelIdentifier(node)).toBe("llm-chat:premium")
  })

  // Decided 2026-10-20: an untouched describe-to-picker node runs Gemini 3.8
  // Flash at Auto on the aggregator — the economy rung. Opus 5.5, when chosen,
  // keeps its 2026-10-09 recipe (effort high on Anthropic's own API), so the
  // pre-run estimate quotes the direct rung there.
  it("describe-to-picker: an untouched node quotes its default (Gemini 3.8 Flash at Auto) on the economy rung the run reserves", () => {
    const node = makeNode({ type: "describe-to-picker", data: { label: "Describe" } })
    expect(getModelIdentifier(node)).toBe("describe-to-picker:economy")
  })

  it("describe-to-picker: Opus 5.5 with no effort quotes its recipe (high) on the direct rung the run reserves", () => {
    const node = makeNode({ type: "describe-to-picker", data: { label: "Describe", llmModel: "claude-opus-5.5" } })
    expect(getModelIdentifier(node)).toBe("describe-to-picker:premium-direct")
  })

  it("describe-to-picker: another model with no effort keeps its Auto price — the recipe effort never follows a model switch", () => {
    const node = makeNode({ type: "describe-to-picker", data: { label: "Describe", llmModel: "claude-opus-5" } })
    expect(getModelIdentifier(node)).toBe("describe-to-picker:premium")
  })

  it("bumps the lottie-engine motion-graphics identifier on max effort", () => {
    const node = makeNode({ type: "motion-graphics", data: { label: "MG", engine: "lottie", llmModel: "gpt-5.6-terra", reasoningEffort: "max" } })
    expect(getModelIdentifier(node)).toBe("motion-graphics-lottie:premium")
  })

  it("returns provider from node data when available", () => {
    const node = makeNode({ type: "generate-image", data: { label: "Img", provider: "flux" } })
    expect(getModelIdentifier(node)).toBe("flux")
  })

  it("returns node type when no provider in data and the node has no default model", () => {
    const node = makeNode({ type: "upload-image", data: { label: "Img" } })
    expect(getModelIdentifier(node)).toBe("upload-image")
  })

  it("returns 'unknown' when node has no type and no provider", () => {
    // Deliberately outside the type: a node with no type at all, which saved data can hold.
    const node: WorkflowNode = workflowNode("n1", undefined as unknown as SceneNodeType, { label: "X" })
    expect(getModelIdentifier(node)).toBe("unknown")
  })

  // A provider-less VIDEO node is not an unpriced node: the routes and the
  // orchestrator both fill the provider from applyDefaultVideoSelection, so
  // the estimate must quote that model. Falling through to the bare node type
  // asked GET /v1/credits/model-cost for "generate-video" — no pricing row, so
  // 503 price_not_configured and a blank cost on the Run button (production
  // app-report, 2026-09-13).
  it.each<SceneNodeType>(["generate-video", "image-to-video", "text-to-video"])(
    "%s with no provider quotes the default video model, not the bare node type",
    (type) => {
      const id = getModelIdentifier(makeNode({ type, data: { label: "Vid" } }))
      expect(id).not.toBe(type)
      expect(id.length).toBeGreaterThan(0)
      // Identical to what a run of the same node selects: the default model at its
      // own length, at the size a node that names none is filled with.
      const sel = applyDefaultVideoSelection({ provider: undefined, duration: undefined })
      expect(id).toBe(
        buildVideoCreditModelIdentifier(
          sel.provider,
          sel.duration,
          undefined,
          type === "image-to-video" ? "image-to-video" : "text-to-video",
          undefined,
          uiResolutionFill(sel.provider),
          false,
        ),
      )
    },
  )

  it("Wan 2.6 and Wan Turbo: the row of the run's length and size, from the frame wired in or from text", () => {
    const quoted = (data: Record<string, unknown>, handle?: string) => {
      const gen = makeNode({ id: "gen", type: "generate-video", data: { label: "Vid", ...data } })
      const photo = makeNode({ id: "img", type: "upload-image", data: { label: "Photo", url: "https://cdn.example/a.png" } })
      return getModelIdentifier(gen, handle ? [makeEdge({ source: "img", target: "gen", targetHandle: handle })] : [], [photo, gen])
    }
    expect(quoted({ provider: "wan-i2v", duration: 5 }, "startFrame")).toBe("wan-i2v:5s:720p")
    expect(quoted({ provider: "wan-i2v", duration: 5 })).toBe("wan-t2v:5s:1080p")
    expect(quoted({ provider: "wan-i2v", duration: 10, resolution: "1080p" }, "endFrame")).toBe("wan-i2v:10s:1080p")
    expect(quoted({ provider: "wan-turbo" }, "startFrame")).toBe("wan-turbo:5s:480p")
    expect(quoted({ provider: "wan-turbo" })).toBe("wan-turbo-t2v:5s:720p")
  })

  it("an explicit video provider still wins over the default", () => {
    const node = makeNode({ type: "generate-video", data: { label: "Vid", provider: "kling", duration: 5 } })
    expect(getModelIdentifier(node)).toBe(
      buildVideoCreditModelIdentifier("kling", 5, undefined, "image-to-video", undefined, undefined, false),
    )
  })

  // Seedance v1 with no resolution set renders 480p from an image and 720p from
  // text, at different prices, so its estimate reads the pictures wired in.
  it("a Seedance v1 node with no resolution is quoted at the one its pictures make it render", () => {
    const node = makeNode({ type: "generate-video", data: { label: "Vid", provider: "bytedance-pro", duration: 10 } })
    const photo = makeNode({ id: "img", type: "upload-image", data: { label: "Photo", url: "https://cdn.example/a.png" } })
    const wired = (targetHandle: string, target = "n1") => getModelIdentifier(node, [{ id: "e1", source: "img", target, targetHandle }], [photo, node])
    expect(getModelIdentifier(node, [], [node])).toBe("bytedance-pro:10s:720p")
    expect(wired("startFrame")).toBe("bytedance-pro:10s:480p")
    expect(wired("endFrame")).toBe("bytedance-pro:10s:480p")
    expect(wired("imageReferences")).toBe("bytedance-pro:10s:720p")
    expect(wired("startFrame", "another-node")).toBe("bytedance-pro:10s:720p")
    // The older single-mode nodes state their way of running themselves.
    expect(getModelIdentifier(makeNode({ type: "image-to-video", data: { label: "Vid", provider: "bytedance-pro" } }))).toBe("bytedance-pro:5s:480p")
    expect(getModelIdentifier(makeNode({ type: "text-to-video", data: { label: "Vid", provider: "bytedance-pro" } }))).toBe("bytedance-pro:5s:720p")
  })

  // Grok Imagine renders 720p from text and 480p from an image when the node
  // names no size, and the two are priced apart.
  it("a Grok Imagine node is quoted at the size its pictures make it render, or at the one it names", () => {
    const grok = (data: Record<string, unknown> = {}) => makeNode({ id: "gv", type: "generate-video", data: { label: "Grok", provider: "grok-i2v", ...data } })
    const wire = (targetHandle: string) => [makeEdge({ id: "w", source: "src", target: "gv", targetHandle })]
    const photo = makeNode({ id: "src", type: "upload-image", data: { label: "Photo", url: "https://cdn.example/a.png" } })
    const quoted = (node: WorkflowNode, edges?: WorkflowEdge[], source = photo) => getModelIdentifier(node, edges, [source, node])
    expect(getModelIdentifier(grok())).toBe("grok-i2v:6s:720p")
    const words = makeNode({ id: "src", type: "text-prompt", data: { label: "Words", text: "A dog runs" } })
    expect(quoted(grok({ duration: 10 }), wire("prompt"), words)).toBe("grok-i2v:10s:720p")
    // A photo on the prompt is the run's start frame.
    for (const handle of ["startFrame", "endFrame", "imageReferences", "prompt"]) {
      expect(quoted(grok(), wire(handle)), handle).toBe("grok-i2v:6s:480p")
      // An Upload with no file wired in: the run is made from text.
      expect(quoted(grok(), wire(handle), makeNode({ id: "src", type: "upload-image", data: { label: "Photo" } })), handle).toBe("grok-i2v:6s:720p")
    }
    expect(quoted(grok({ resolution: "480p" }))).toBe("grok-i2v:6s:480p")
    expect(quoted(grok({ resolution: "720p" }), wire("startFrame"))).toBe("grok-i2v:6s:720p")
  })

  it("a picture a step has yet to make counts in a run that makes it, not in a run of the video alone", () => {
    const grok = makeNode({ id: "gv", type: "generate-video", data: { label: "Grok", provider: "grok-i2v" } })
    const image = (data: Record<string, unknown> = {}) => makeNode({ id: "img", type: "generate-image", data: { label: "Image", ...data } })
    const edges = [makeEdge({ id: "w", source: "img", target: "gv", sourceHandle: "image", targetHandle: "startFrame" })]
    expect(getModelIdentifier(grok, edges, [image(), grok])).toBe("grok-i2v:6s:720p")
    expect(getModelIdentifier(grok, edges, [image(), grok], new Set(["img", "gv"]))).toBe("grok-i2v:6s:480p")
    const made = image({ generatedResults: [{ url: "https://cdn.example/made.png" }], activeResultIndex: 0 })
    expect(getModelIdentifier(grok, edges, [made, grok])).toBe("grok-i2v:6s:480p")
  })

  // The run takes the picture that arrives, not the wire: with none it goes from text.
  it("a wire is priced as a picture once its source holds one, or makes one in the same run", () => {
    const node = makeNode({ id: "gv", type: "generate-video", data: { label: "Grok", provider: "grok-i2v" } })
    const edges = [makeEdge({ id: "w", source: "src", target: "gv", targetHandle: "startFrame" })]
    const quoted = (type: "upload-image" | "generate-image" | "character", data: Record<string, unknown>, reruns?: ReadonlySet<string>) =>
      getModelIdentifier(node, edges, [node, makeNode({ id: "src", type, data })], reruns)
    const picture = "https://cdn.example/a.png"
    const whole = new Set(["src", "gv"])
    const [fromPicture, fromText] = ["grok-i2v:6s:480p", "grok-i2v:6s:720p"]
    expect(quoted("upload-image", { label: "Up", url: picture })).toBe(fromPicture)
    expect(quoted("upload-image", { label: "Up", url: "" })).toBe(fromText)
    expect(quoted("upload-image", { label: "Up", url: "" }, whole)).toBe(fromText)
    // An image node that has not run: Run on the video alone finds no picture, a run of both makes it first.
    expect(quoted("generate-image", { label: "Img", prompt: "a fox" })).toBe(fromText)
    expect(quoted("generate-image", { label: "Img", prompt: "a fox" }, whole)).toBe(fromPicture)
    expect(quoted("generate-image", { label: "Img", prompt: "a fox", skipped: true }, whole)).toBe(fromText)
    expect(quoted("generate-image", { label: "Img", generatedResults: [{ url: picture }] })).toBe(fromPicture)
    expect(quoted("character", { label: "Dana", name: "Dana" })).toBe(fromText)
    expect(quoted("character", { label: "Dana", sourceImageUrl: picture })).toBe(fromPicture)
  })

  // Flux 2 is priced per megapixel and its identifier INTERPOLATES the
  // resolution. A node carrying another model's token ("2K") used to build
  // "flux-2-pro:2KMP:0ref" — unpriced, so the badge 503'd (18 app-reports).
  it("a flux-2 node carrying a foreign resolution token still asks for a priced id", () => {
    const node = makeNode({ type: "generate-image", data: { label: "Img", provider: "flux-2-pro", resolution: "2K" } })
    expect(getModelIdentifier(node)).toBe("flux-2-pro:2MP:0ref")
  })

  // The pictures wired in move a Generate Image to the model's edit, and FLUX.2 is priced by their number.
  it("an image node is priced on the model its wired pictures send it to, and by their number", () => {
    const priced = (type: "generate-image" | "modify-image", provider: string, pictures: number) => {
      const node = makeNode({ type, data: { label: "Img", provider } })
      const photos = Array.from({ length: pictures }, (_, i) => makeNode({ id: `p${i}`, type: "upload-image", data: { label: "Photo", url: `https://cdn.example/${i}.png` } }))
      // The first picture on Modify Image's own input is the one it edits.
      const wires = photos.map((p, i) => ({ id: `e${i}`, source: p.id, target: "n1", targetHandle: type === "modify-image" && i === 0 ? "image" : "references" }))
      return getModelIdentifier(node, wires, [...photos, node])
    }
    expect([0, 1, 3].map((n) => priced("generate-image", "flux-2-pro", n))).toEqual(["flux-2-pro:1MP:0ref", "flux-2-pro:1MP:1ref", "flux-2-pro:1MP:3ref"])
    expect([0, 1, 3].map((n) => priced("generate-image", "flux-flex", n))).toEqual(["flux-flex", "flux-i2i", "flux-i2i"])
    expect([0, 1].map((n) => priced("generate-image", "seedream-5-pro", n))).toEqual(["seedream-5-pro", "seedream-5-pro-i2i"])
    expect([1, 3].map((n) => priced("modify-image", "flux-2-max", n))).toEqual(["flux-2-max:1MP:1ref", "flux-2-max:1MP:3ref"])
  })

  // One wire may bring more than one picture, and the price goes by those the run sends.
  it("an image node is priced by every picture its wires bring: a set on a Bundle wire, the views its prompt mentions, a place's photos", () => {
    const pic = (name: string) => `https://cdn.example/${name}.png`
    const layers = makeNode({ id: "layers", type: "split-into-layers", data: { label: "Layers", generatedImageUrl: pic("l"), generatedLayerUrls: [pic("l1"), pic("l2"), pic("l3")] } })
    const maya = makeNode({ id: "maya", type: "character", data: { label: "C", characterName: "Maya", sourceImageUrl: pic("maya"), expressions: [{ name: "smile", url: pic("smile") }, { name: "frown", url: pic("frown") }] } })
    const attic = makeNode({ id: "attic", type: "location", data: { label: "L", locationName: "Attic", sourceImageUrl: pic("attic"), referencePhotos: [{ kind: "wide", url: pic("wide") }, { kind: "interior", url: pic("inside") }] } })
    const photo = makeNode({ id: "photo", type: "upload-image", data: { label: "Photo", url: pic("photo") } })
    const nodes = [layers, maya, attic, photo]
    const from = (source: WorkflowNode, sourceHandle: string, targetHandle: string, data?: Record<string, unknown>) => makeEdge({ id: `${source.id}-${targetHandle}`, source: source.id, sourceHandle, target: "n1", targetHandle, ...(data ? { data } : {}) } as Partial<WorkflowEdge>)
    const images = (type: SceneNodeType, prompt: string, wires: WorkflowEdge[], reruns?: ReadonlySet<string>) => {
      const node = makeNode({ type, data: { label: "Img", provider: "flux-2-pro", prompt } })
      return Number(/:(\d+)ref$/.exec(getModelIdentifier(node, wires, [...nodes, node], reruns) ?? "")?.[1])
    }
    const bundle = from(layers, "layers", "references", { outputMode: "all" })
    expect(images("generate-image", "a cat", [bundle])).toBe(3)
    expect(images("reference-board", "a cat", [bundle])).toBe(3)
    expect(images("modify-image", "a cat", [from(photo, "image", "image"), bundle])).toBe(4)

    const cast = from(maya, "characterRef", "assets")
    expect(images("generate-image", "a cat", [cast])).toBe(1)
    expect(images("generate-image", "@maya:1:smile and @maya:1:frown", [cast])).toBe(2)

    const place = from(attic, "locationRef", "assets")
    expect(images("modify-image", "a cat", [from(photo, "image", "image"), place])).toBe(4)
    // A Generate Image's own Run leaves the reference photos out; a workflow run sends them beside a character.
    expect(images("generate-image", "a cat", [cast, place])).toBe(2)
    expect(images("generate-image", "a cat", [cast, place], new Set(["n1"]))).toBe(4)
  })

  it("motion-graphics defaults to the elements feature", () => {
    const node = makeNode({ type: "motion-graphics", data: { label: "MG" } })
    expect(getModelIdentifier(node)).toBe("motion-graphics")
  })

  // edit-plan run-estimate: a composite mode×tier×duration-bucket id from the
  // MASTER source's length — NOT the bare "edit-plan" (the video-analysis
  // under-quote trap). The audio master's length lives on metadata.durationSeconds.
  it("edit-plan buckets on the wired audio master's duration (metadata lane)", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "clips", planTier: "premium" } })
    const audio = makeNode({ id: "a1", type: "upload-audio", data: { label: "A", metadata: { durationSeconds: 45 * 60 } } })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "a1", target: "ep", targetHandle: "sources" }]
    // 45 min → the 60m bucket.
    expect(getModelIdentifier(editPlan, edges, [editPlan, audio])).toBe("edit-plan:clips:premium:60m")
  })

  // Per started minute (decided 2026-10-07): once the server says its plugin
  // charges that way, the estimate asks for the id the run reserves for the
  // source's started minutes — 45 minutes → `:45m`, not the 60-minute step.
  describe("edit-plan per started minute", () => {
    afterEach(() => __setEditPlanModesForTests(null))
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "clips", planTier: "premium" } })
    const audio = makeNode({ id: "a1", type: "upload-audio", data: { label: "A", metadata: { durationSeconds: 44 * 60 + 12 } } })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "a1", target: "ep", targetHandle: "sources" }]

    it("quotes the started minutes when the server charges per started minute", () => {
      __setEditPlanModesForTests(["tighten", "clips", "chapters"], "server", true)
      expect(getModelIdentifier(editPlan, edges, [editPlan, audio])).toBe("edit-plan:clips:premium:45m")
    })

    it("quotes the step otherwise", () => {
      __setEditPlanModesForTests(["tighten", "clips", "chapters"], "server", false)
      expect(getModelIdentifier(editPlan, edges, [editPlan, audio])).toBe("edit-plan:clips:premium:60m")
    })

    it("an unknown length is the 180-minute maximum either way", () => {
      __setEditPlanModesForTests(["tighten", "clips", "chapters"], "server", true)
      expect(getModelIdentifier(editPlan, [], [editPlan])).toBe("edit-plan:clips:premium:180m")
    })
  })

  it("edit-plan trailer mode prices its own composite (Track D1)", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "trailer", planTier: "standard" } })
    const audio = makeNode({ id: "a1", type: "upload-audio", data: { label: "A", metadata: { durationSeconds: 45 * 60 } } })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "a1", target: "ep", targetHandle: "sources" }]
    expect(getModelIdentifier(editPlan, edges, [editPlan, audio])).toBe("edit-plan:trailer:standard:60m")
  })

  it("edit-plan with no wired source falls to the tier's ceiling bucket, never the bare id", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    expect(getModelIdentifier(editPlan, [], [editPlan])).toBe("edit-plan:tighten:standard:180m")
  })

  // A URL-sourced master (YouTube / reference-audio) carries NO readable length
  // on its node data. The estimate must NOT borrow one from the wired transcript:
  // the browser only holds the PREVIOUS run's, reusing a workflow for a longer
  // episode is the normal case, and Execute-All prechecks the balance against
  // this id — a stale 12-minute transcript would pass the precheck, charge
  // Transcribe, then fail the Edit Plan reserve mid-run. Ceiling = refuse up front.
  it("edit-plan with a URL master quotes the ceiling even when a transcript is wired (never under-quotes)", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    const urlMaster = makeNode({ id: "ref", type: "reference-audio", data: { label: "Episode", audioUrl: "https://youtu.be/x" } })
    const lastWeeks = { language: "en", words: [{ text: "bye", startMs: 0, endMs: 12 * 60_000 }] }
    const transcribe = makeNode({
      id: "tr", type: "transcribe",
      data: { label: "T", activeResultIndex: 0, generatedJson: lastWeeks, generatedResults: [{ text: "bye", jobId: "j", timestamp: "t", transcript: lastWeeks }] },
    })
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "ref", target: "ep", targetHandle: "sources" },
      { id: "e2", source: "tr", sourceHandle: "json", target: "ep", targetHandle: "transcript" },
    ]
    expect(getModelIdentifier(editPlan, edges, [editPlan, urlMaster, transcribe])).toBe("edit-plan:tighten:standard:180m")
  })

  // …and this is how that URL master gets out of the ceiling: the extraction
  // worker measures the file and the length is written ON the master node, in the
  // same patch as its media (referenceAudioMediaPatch), so it can never go stale.
  it("edit-plan with a URL master that recorded its extracted length quotes the real bucket", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    const urlMaster = makeNode({
      id: "ref", type: "reference-audio",
      data: { label: "Episode", sourceType: "youtube", youtubeUrl: "https://youtu.be/x", extractedAudioUrl: "https://cdn/a.mp3", extractionStatus: "ready", metadata: { durationSeconds: 59.4 * 60, mediaUrl: "https://cdn/a.mp3" } },
    })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "ref", target: "ep", targetHandle: "sources" }]
    expect(getModelIdentifier(editPlan, edges, [editPlan, urlMaster])).toBe("edit-plan:tighten:standard:60m")
  })

  // The same node after an agent replaced its audio with a shallow patch (copilot
  // `patchNodes`, MCP update_workflow_json): `metadata` rode along, but its stamp
  // no longer matches the media, so the length reads as unknown — ceiling, never
  // last episode's 12 minutes against a 3-hour file.
  it("edit-plan: a URL master whose audio was swapped under a stale stamped length quotes the ceiling", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    const urlMaster = makeNode({
      id: "ref", type: "reference-audio",
      data: { label: "Episode", extractedAudioUrl: "https://host/ep42-3h.mp3", extractionStatus: "ready", metadata: { durationSeconds: 720, mediaUrl: "https://cdn/ep41.mp3" } },
    })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "ref", target: "ep", targetHandle: "sources" }]
    expect(getModelIdentifier(editPlan, edges, [editPlan, urlMaster])).toBe("edit-plan:tighten:standard:180m")
  })

  // An app run that swaps the master's audio must NOT bucket on the publisher's
  // recorded length: the presentation estimate merges run inputs through
  // mergeNodeInputOverrides, which drops the media-bound metadata with the media.
  it("edit-plan: after a run input swaps the URL master's audio, the estimate is the ceiling again", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    const saved = { label: "Episode", sourceType: "youtube", extractedAudioUrl: "https://cdn/publisher-10min.mp3", extractionStatus: "ready", metadata: { durationSeconds: 600 } }
    const swapped = mergeNodeInputOverrides("reference-audio", saved, { extractedAudioUrl: "https://cdn/caller-60min.mp3" })
    const urlMaster = makeNode({ id: "ref", type: "reference-audio", data: swapped })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "ref", target: "ep", targetHandle: "sources" }]
    // Publisher's 10 min would have quoted :15m — a 4x under-quote of the caller's hour.
    expect(getModelIdentifier(editPlan, edges, [editPlan, urlMaster])).toBe("edit-plan:tighten:standard:180m")
  })

  // The config panel's Run button and the presentation view used to call this
  // WITHOUT the graph nodes, so the master lane was blind there and they quoted
  // the ceiling while the node's own pill quoted the real bucket.
  it("edit-plan without the graph nodes cannot see the master — callers must pass them", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    const audio = makeNode({ id: "a1", type: "upload-audio", data: { label: "A", metadata: { durationSeconds: 45 * 60 } } })
    const edges: WorkflowEdge[] = [{ id: "e1", source: "a1", target: "ep", targetHandle: "sources" }]
    expect(getModelIdentifier(editPlan, edges)).toBe("edit-plan:tighten:standard:180m")
    expect(getModelIdentifier(editPlan, edges, [editPlan, audio])).toBe("edit-plan:tighten:standard:60m")
  })

  it("edit-plan buckets on the master's length, not on the wired transcript's", () => {
    const editPlan = makeNode({ id: "ep", type: "edit-plan", data: { label: "EP", mode: "tighten", planTier: "standard" } })
    const audio = makeNode({ id: "a1", type: "upload-audio", data: { label: "A", metadata: { durationSeconds: 100 * 60 } } })
    // Speech ends at 20 min; the file runs 100 — the reserve bills the FILE.
    const transcribe = makeNode({ id: "tr", type: "transcribe", data: { label: "T", generatedJson: { words: [{ endMs: 20 * 60_000 }] } } })
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "a1", target: "ep", targetHandle: "sources" },
      { id: "e2", source: "tr", sourceHandle: "json", target: "ep", targetHandle: "transcript" },
    ]
    expect(getModelIdentifier(editPlan, edges, [editPlan, audio, transcribe])).toBe("edit-plan:tighten:standard:120m")
  })

  it("motion-graphics with engine 'lottie' uses the lottie feature", () => {
    const node = makeNode({ type: "motion-graphics", data: { label: "MG", engine: "lottie" } })
    expect(getModelIdentifier(node)).toBe("motion-graphics-lottie")
  })

  // Composite-only-priced nodes: getModelIdentifier must return the SAME seeded
  // composite the per-node cost pill uses (resolveAiAvatarCreditId /
  // resolveCinematicCreditId / referenceSheetCreditId), NOT the bare provider/
  // type key — the bare key is intentionally unpriced and made the model-costs
  // batch warn "operator must seed: heygen, reference-sheet".
  it("ai-avatar returns a seeded heygen composite, not the bare 'heygen' key", () => {
    const node = makeNode({ type: "ai-avatar", data: { label: "Avatar", provider: "heygen" } })
    const id = getModelIdentifier(node)
    expect(id).not.toBe("heygen")
    expect(id).toMatch(/^heygen-/)
  })

  // The server's estimate never reads a probed length a node's data carries (decided 2026-11-14): nor does the chip.
  it("ai-avatar ignores a __probedDurationSec in the node's data, as the server's estimate does", () => {
    const audio = { label: "Avatar", provider: "heygen", speechMode: "audio", engine: "avatar-iv", resolution: "720p" }
    const plain = getModelIdentifier(makeNode({ type: "ai-avatar", data: audio }))
    expect(plain).toBe("heygen-avatar-iv:720p:120s")
    expect(getModelIdentifier(makeNode({ type: "ai-avatar", data: { ...audio, __probedDurationSec: 5 } }))).toBe(plain)
  })

  it("cinematic-avatar returns a seeded composite, not the bare 'heygen' key", () => {
    const node = makeNode({ type: "cinematic-avatar", data: { label: "Cinematic", provider: "heygen" } })
    const id = getModelIdentifier(node)
    expect(id).not.toBe("heygen")
    expect(id.length).toBeGreaterThan(0)
  })

  it("reference-sheet returns the assembly composite, not the bare type key", () => {
    const node = makeNode({ type: "reference-sheet", data: { label: "Sheet" } })
    expect(getModelIdentifier(node)).toBe("reference-sheet:assembly")
  })

  it("reference-sheet motion flavour returns the motion-assembly composite", () => {
    const node = makeNode({ type: "reference-sheet", data: { label: "Sheet", flavour: { outputFormat: "motion" } } })
    expect(getModelIdentifier(node)).toBe("reference-sheet:assembly-motion")
  })

  // SwitchX: frame-tier × resolution priced, but the editor can't know the frame
  // count pre-run, so getModelIdentifier returns the resolution-aware WORST-CASE
  // (240-frame) tier — one consistent SAFE UPPER bound shared by the run-button
  // pill, the run-confirm gate and the precheck. The bare `beeble-switchx` key is
  // the resolution-BLIND 1080p worst-case and must NEVER be used for a 720p node
  // (it caused a 120-warning vs 25-pill vs 40-actual price inconsistency).
  it("switchx returns the resolution-aware 240-frame worst-case, not the bare key", () => {
    const id720 = getModelIdentifier(makeNode({ type: "switchx", data: { label: "Relight", provider: "beeble-switchx", maxResolution: 720 } }))
    const id1080 = getModelIdentifier(makeNode({ type: "switchx", data: { label: "Relight", provider: "beeble-switchx", maxResolution: 1080 } }))
    expect(id720).toBe("beeble-switchx:240f:720p")
    expect(id1080).toBe("beeble-switchx:240f:1080p")
    expect(id720).not.toBe("beeble-switchx")
  })

  // Suno: the live-cost path must quote the key routes/suno.ts actually
  // reserves. generate/cover/extend are version-priced; every other Suno
  // operation charges a flat per-operation key regardless of the version the
  // node carries (every Suno node now defaults to DEFAULT_SUNO_MODEL = V6;
  // the older versions below are still offered and still price per version).
  it("suno-generate V6 (the default) returns the V6 version key", () => {
    const node = makeNode({ type: "suno-generate", data: { label: "Suno", model: "V6" } })
    expect(getModelIdentifier(node)).toBe("suno-v6")
  })

  it("suno-generate V5_5 returns the version key", () => {
    const node = makeNode({ type: "suno-generate", data: { label: "Suno", model: "V5_5" } })
    expect(getModelIdentifier(node)).toBe("suno-v5_5")
  })

  it("suno-cover V5 returns the version key", () => {
    const node = makeNode({ type: "suno-cover", data: { label: "Cover", model: "V5" } })
    expect(getModelIdentifier(node)).toBe("suno-v5")
  })

  it("suno-extend V4 falls back to the operation key", () => {
    const node = makeNode({ type: "suno-extend", data: { label: "Extend", model: "V4" } })
    expect(getModelIdentifier(node)).toBe("suno-extend")
  })

  it("suno-mashup V5_5 returns the FLAT operation key, not the version key", () => {
    const node = makeNode({ type: "suno-mashup", data: { label: "Mashup", model: "V5_5" } })
    expect(getModelIdentifier(node)).toBe("suno-mashup")
  })

  it("suno-add-vocals V5 returns the FLAT operation key, not suno-v5", () => {
    const node = makeNode({ type: "suno-add-vocals", data: { label: "Vocals", model: "V5" } })
    expect(getModelIdentifier(node)).toBe("suno-add-vocals")
  })

  it("suno-separate keeps its own stem/vocal axis", () => {
    const node = makeNode({ type: "suno-separate", data: { label: "Sep", type: "split_stem", model: "V5" } })
    expect(getModelIdentifier(node)).toBe("suno-separate-stem")
  })

  it("suno-separate one-instrument mode prices as suno-separate-single", () => {
    const node = makeNode({ type: "suno-separate", data: { label: "Sep", type: "split_stem_advanced", stemName: "Bass" } })
    expect(getModelIdentifier(node)).toBe("suno-separate-single")
  })

  // Wiring check: getModelIdentifier's Suno branch must delegate to
  // sunoCreditType for EVERY select operation, not just the ones spot-checked
  // above. Derived from the shared SUNO_SELECT_OPERATIONS / SUNO_MODELS lists
  // (owned by Task 1) rather than re-listed here, so this stays correct if
  // the operation set ever grows.
  it("matches sunoCreditType for every Suno select operation and model version", () => {
    for (const operation of SUNO_SELECT_OPERATIONS) {
      for (const model of SUNO_MODELS) {
        const node = makeNode({ type: operation, data: { label: operation, model } })
        expect(getModelIdentifier(node)).toBe(sunoCreditType(model, operation))
      }
    }
  })

  // Song Mashup is priced by its Vocals choice, whatever the version: no
  // choice is the songs' own words, at the bare id.
  it("prices Song Mashup by its Vocals choice", () => {
    const mashup = (vocals?: string) =>
      makeNode({ type: "suno-mashup", data: { label: "Mashup", model: "V5_5", ...(vocals ? { vocals } : {}) } })
    expect(getModelIdentifier(mashup())).toBe("suno-mashup")
    expect(getModelIdentifier(mashup("songs"))).toBe("suno-mashup")
    expect(getModelIdentifier(mashup("song1"))).toBe("suno-mashup:song1")
    expect(getModelIdentifier(mashup("song2"))).toBe("suno-mashup:song2")
    expect(getModelIdentifier(mashup("music-only"))).toBe("suno-mashup:music-only")
    expect(getModelIdentifier(mashup("lyrics"))).toBe("suno-mashup:lyrics")
  })

  // Add Captions: the badge must quote the row the run RESERVES, and that row
  // follows the RENDERER, not the style — same predicate as the route's credit
  // id and the DAG payload-builder. Style alone under-quoted every subtitle
  // that still renders through Remotion.
  describe("add-captions", () => {
    const captions = (data: Record<string, unknown>) =>
      makeNode({ id: "ac", type: "add-captions", data: { label: "Captions", style: "subtitle", ...data } })

    it("a plain subtitle burning inline text stays on the cheap FFmpeg row", () => {
      expect(getModelIdentifier(captions({ text: "hello" }), [])).toBe("add-captions")
    })

    it("a kinetic style is Remotion", () => {
      expect(getModelIdentifier(captions({ style: "word-pop", text: "hello" }), [])).toBe("add-captions:kinetic")
    })

    it("a styled subtitle is Remotion — one lever at a time", () => {
      for (const lever of [
        { fontWeight: 700 },
        { strokeWidth: 4 },
        { positionY: 65 },
        { maxWordsPerLine: 3 },
        { look: "outline" },
        { uppercase: true },
        { fontFamily: "Montserrat" },
      ]) {
        expect(getModelIdentifier(captions({ text: "hello", ...lever }), []), JSON.stringify(lever)).toBe(
          "add-captions:kinetic",
        )
      }
    })

    // The canvas node has no text field and only takes a video + a Transcript,
    // so a bare subtitle auto-transcribes: timed captions, Remotion, and the
    // kinetic row is what the run actually reserves.
    it("an auto-transcribing subtitle (no text — the canvas default) is Remotion", () => {
      expect(getModelIdentifier(captions({}), [])).toBe("add-captions:kinetic")
    })

    it("a wired Transcript makes even a plain subtitle Remotion", () => {
      const node = captions({ text: "hello" })
      const edges = [makeEdge({ id: "e", source: "t1", target: "ac", sourceHandle: "json", targetHandle: "transcript" })]
      expect(getModelIdentifier(node, edges)).toBe("add-captions:kinetic")
    })

    // A transcribe node wired into the node's DEFAULT handle feeds captions the
    // same way (input-resolver fills `captions`/`prompt` from it), so the graph
    // fact, not the handle name, is what decides.
    it("a transcribe node wired in on any handle makes even a plain subtitle Remotion", () => {
      const node = captions({ text: "hello" })
      const edges = [makeEdge({ id: "e", source: "t1", target: "ac", sourceHandle: "json", targetHandle: "in" })]
      const nodes = [node, makeNode({ id: "t1", type: "transcribe", data: { label: "Transcribe" } })]
      expect(getModelIdentifier(node, edges, nodes)).toBe("add-captions:kinetic")
    })

    // An estimate may over-quote, never under-quote: with no edges to read, the
    // graph fact is invisible and the pricier family is the only safe answer.
    it("unknown edges quote the pricier family", () => {
      expect(getModelIdentifier(captions({ text: "hello" }))).toBe("add-captions:kinetic")
    })

    // `{Label}` can resolve to nothing at run time, which leaves transcription
    // as the only source — so a ref does not prove the cheap lane.
    it("a {Label} reference in the text does not prove the cheap lane", () => {
      expect(getModelIdentifier(captions({ text: "{Script}" }), [])).toBe("add-captions:kinetic")
    })
  })

  // Transcribe reserves on the ENGINE (execute-node sends
  // `d.provider || DEFAULT_TRANSCRIBE_NODE_PROVIDER`, payload-builder reserves
  // that lane), so a provider-less node must not be quoted on the bare node key.
  describe("transcribe", () => {
    it("a provider-less node quotes the default engine, never the bare node type", () => {
      const node = makeNode({ id: "t1", type: "transcribe", data: { label: "Transcribe" } })
      expect(getModelIdentifier(node, [])).toBe(DEFAULT_TRANSCRIBE_NODE_PROVIDER)
      expect(getModelIdentifier(node, [])).not.toBe("transcribe")
    })

    it("a named engine is quoted as itself", () => {
      for (const provider of ["whisper", "incredibly-fast-whisper", "elevenlabs-stt"]) {
        const node = makeNode({ id: "t1", type: "transcribe", data: { label: "Transcribe", provider } })
        expect(getModelIdentifier(node, [])).toBe(provider)
      }
    })

    // Nemotron 3.5 Transcribe is priced per started minute of the file: the
    // id its run reserves from the measured file, at the length the graph or the
    // upstream node tells; unknown → 60 minutes, the most a run is charged.
    it("Nemotron is quoted at the started minutes of its file, 60 when the length is not known", () => {
      const node = makeNode({ id: "t1", type: "transcribe", data: { label: "Transcribe", provider: "nemotron-3-5-transcribe" } })
      expect(getModelIdentifier(node, [], [node])).toBe("nemotron-3-5-transcribe:60m")
      const audio = makeNode({ id: "a", type: "upload-audio", data: { label: "Audio", metadata: { durationSeconds: 190 } } })
      const edges = [makeEdge({ id: "e", source: "a", target: "t1", targetHandle: "audio" })]
      expect(getModelIdentifier(node, edges, [audio, node])).toBe("nemotron-3-5-transcribe:4m")
    })
  })
})

describe("getModelIdentifier: a price read from the run's own settings", () => {
  const quoted = (type: SceneNodeType, data: Record<string, unknown>) => getModelIdentifier(makeNode({ type, data: { label: "n", ...data } }))

  it("Speech to Video: the clip its resolution, frames and frame rate make, the default 5 s at 480p when none is set", () => {
    expect(quoted("speech-to-video", {})).toBe("speech-to-video:480p:5s")
    expect(quoted("speech-to-video", { resolution: "720p", numFrames: 64 })).toBe("speech-to-video:720p:4s")
    expect(quoted("speech-to-video", { resolution: "580p", fps: 8 })).toBe("speech-to-video:580p:10s")
  })

  it("Lip Sync on InfiniTalk: the resolution it runs at, 720p when none is set", () => {
    expect(quoted("lip-sync", { provider: "infinitalk" })).toBe("infinitalk:720p:15s")
    expect(quoted("lip-sync", { provider: "infinitalk", resolution: "480p", audioDurationSec: 4 })).toBe("infinitalk:480p:15s")
  })
})

describe("MiniMax H3 Image's estimate", () => {
  it("is priced by its size, and an edit by every image the run will send", () => {
    expect(buildCreditModelIdentifier("minimax-h3-image", {})).toBe("minimax-h3-image:2K")
    expect(buildCreditModelIdentifier("minimax-h3-image", { resolution: "4K" })).toBe("minimax-h3-image:4K")
    expect(buildCreditModelIdentifier("minimax-h3-image", { resolution: "1K" }, 3)).toBe("minimax-h3-image-i2i:1K:3ref")
    expect(buildCreditModelIdentifier("minimax-h3-image", { baseImageUrl: "https://a.png", referenceImageUrls: ["https://b.png"] })).toBe("minimax-h3-image-i2i:2K:2ref")
    // An edit id counts the image it edits beside the wired ones.
    expect(buildCreditModelIdentifier("minimax-h3-image-i2i", { resolution: "4K" }, 2)).toBe("minimax-h3-image-i2i:4K:3ref")
  })

  it("a stale ratio on its panel snaps to a real ratio, never to auto", () => {
    expect(getAspectRatiosForModel("minimax-h3-image")[0]?.value).toBe("1:1")
    expect(getAspectRatiosForModel("minimax-h3-image-i2i")[0]?.value).toBe("1:1")
  })
})

describe("FLUX 3 Klein's estimate", () => {
  it("is priced by its size alone, 1K when none is set, the same on the edit whatever the images", () => {
    expect(buildCreditModelIdentifier("flux-3-klein", {})).toBe("flux-3-klein:1K")
    expect(buildCreditModelIdentifier("flux-3-klein", { resolution: "2K" })).toBe("flux-3-klein:2K")
    expect(buildCreditModelIdentifier("flux-3-klein", { resolution: "4K" })).toBe("flux-3-klein:4K")
    // Any image the run will send (its own, wired, a base image) moves it to
    // the edit id it runs on, at the same size's row; the count never shows.
    expect(buildCreditModelIdentifier("flux-3-klein", { resolution: "4K" }, 3)).toBe("flux-3-klein-i2i:4K")
    expect(buildCreditModelIdentifier("flux-3-klein", { referenceImageUrls: ["https://b.png"] })).toBe("flux-3-klein-i2i:1K")
    expect(buildCreditModelIdentifier("flux-3-klein", { resolution: "2K", baseImageUrl: "https://a.png" })).toBe("flux-3-klein-i2i:2K")
    expect(buildCreditModelIdentifier("flux-3-klein", { resolution: "2K" }, 0)).toBe("flux-3-klein:2K")
    expect(buildCreditModelIdentifier("flux-3-klein-i2i", { resolution: "2K" }, 9)).toBe("flux-3-klein-i2i:2K")
  })

  it("an entity node is quoted at what its run sends: 1K, the edit id with a source image", () => {
    const entity = (type: SceneNodeType, data: Record<string, unknown>) =>
      makeNode({ id: "e", type, data: { label: type, provider: "flux-3-klein", ...data } })
    for (const type of ["character", "location", "face", "object"] as const) {
      expect(getModelIdentifier(entity(type, { resolution: "4K" })), type).toBe("flux-3-klein:1K")
      expect(getModelIdentifier(entity(type, { sourceImageUrl: "https://a.png" })), type).toBe("flux-3-klein-i2i:1K")
    }
    // Every other model keeps the quote from its own settings.
    const gpt = makeNode({ id: "e", type: "character", data: { label: "c", provider: "gpt-image-2", resolution: "4K" } })
    expect(getModelIdentifier(gpt)).toBe("gpt-image-2:4K")
  })

  it("a stale ratio on its panel snaps to 1:1, never to the edit's auto", () => {
    expect(getAspectRatiosForModel("flux-3-klein")[0]?.value).toBe("1:1")
    expect(getAspectRatiosForModel("flux-3-klein-i2i")[0]?.value).toBe("1:1")
    expect(getAspectRatiosForModel("flux-3-klein-i2i").map((o) => o.value)).toContain("auto")
  })
})

describe("Ideogram 4.6 Dev's estimate", () => {
  const SMALL = { width: 1536, height: 2048 }
  const LARGE = { width: 3000, height: 4000 }

  it("is priced by its size alone, 2K when none is set, on the edit id whenever an image goes", () => {
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", {})).toBe("ideogram-4-6-dev:2K")
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { resolution: "1K" })).toBe("ideogram-4-6-dev:1K")
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { resolution: "4K" })).toBe("ideogram-4-6-dev:4K")
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { resolution: "4K", aspectRatio: "3:4" }, 3)).toBe("ideogram-4-6-dev-i2i:4K")
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { aspectRatio: "1:1", referenceImageUrls: ["https://b.png"] })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(buildCreditModelIdentifier("ideogram-4-6-dev-i2i", { resolution: "1K", aspectRatio: "16:9" }, 4)).toBe("ideogram-4-6-dev-i2i:1K")
  })

  it("an edit on Auto is quoted by its source image: its size when known, else the 4K hold", () => {
    const auto = (resolution: string | undefined, sourceImage?: { width: number; height: number }) =>
      buildCreditModelIdentifier("ideogram-4-6-dev", { aspectRatio: "auto", resolution }, 1, { firstSentImage: sourceImage })
    expect(auto("2K", SMALL)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(auto("1K", SMALL)).toBe("ideogram-4-6-dev-i2i:1K")
    expect(auto("4K", SMALL)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(auto("1K", LARGE)).toBe("ideogram-4-6-dev-i2i:4K")
    expect(auto("1K")).toBe("ideogram-4-6-dev-i2i:4K")
    // Unset is Auto on the nodes that run it, as their dropdown shows.
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { resolution: "1K" }, 1, { firstSentImage: LARGE })).toBe("ideogram-4-6-dev-i2i:4K")
    // No image: text to image has no auto, the size asked.
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { aspectRatio: "auto", resolution: "1K" }, 0, { firstSentImage: LARGE })).toBe("ideogram-4-6-dev:1K")
    // A ratio named: the size asked, whatever the source.
    expect(buildCreditModelIdentifier("ideogram-4-6-dev", { aspectRatio: "3:4", resolution: "2K" }, 1, { firstSentImage: LARGE })).toBe("ideogram-4-6-dev-i2i:2K")
  })

  // No node states the size of the stored file it sends (a result's size is the on-screen copy's, an
  // upload's measured size is not tied to the picture it sends), so the canvas quotes the larger size
  // the run holds for every source: never a figure below the hold.
  it("on the canvas, a Generate Image edit on Auto is quoted at the 4K hold whatever is wired into it", () => {
    const FILE = "https://cdn.example.com/file.png"
    const BIG = "https://cdn.example.com/big.png"
    const gen = (data: Record<string, unknown> = {}) => makeNode({ id: "g", type: "generate-image", data: { label: "g", provider: "ideogram-4-6-dev", resolution: "2K", ...data } })
    // An upload as the editor writes it: the file's url, the size its upload measured, and its result row.
    const upload = (more: Record<string, unknown> = {}) => makeNode({ id: "u", type: "upload-image", data: { label: "u", url: FILE, r2Url: FILE, externalUrl: "", metadata: { ...SMALL, format: "png" }, generatedResults: [{ url: FILE, jobId: "upload-1", ...SMALL }], activeResultIndex: 0, ...more } })
    const wire = (source: string, target = "g", targetHandle = "references") => makeEdge({ id: `e-${source}-${target}`, source, target, targetHandle })
    const HOLD = "ideogram-4-6-dev-i2i:4K"
    expect(getModelIdentifier(gen(), [wire("u")], [upload(), gen()])).toBe(HOLD)
    // A result's size is the drawn copy's: a 3840x2160 file reads as 320x180, then 2048x1152.
    for (const [width, height] of [[320, 180], [2048, 1152]] as const) {
      const made = makeNode({ id: "m", type: "generate-image", data: { label: "m", generatedResults: [{ url: BIG, width, height }], activeResultIndex: 0 } })
      expect(getModelIdentifier(gen(), [wire("m")], [made, gen()]), `${width}x${height}`).toBe(HOLD)
      // The same picture wired into the upload replaces the url the upload sends.
      expect(getModelIdentifier(gen(), [wire("m", "u", "in"), wire("u")], [made, upload({ url: BIG, externalUrl: BIG }), gen()]), `in ${width}x${height}`).toBe(HOLD)
    }
    // The url the upload sends is not the uploaded file's; a link pasted in as it is.
    expect(getModelIdentifier(gen(), [wire("u")], [upload({ url: BIG }), gen()])).toBe(HOLD)
    expect(getModelIdentifier(gen(), [wire("u")], [upload({ url: BIG, externalUrl: BIG, r2Url: "", metadata: {}, generatedResults: [{ url: BIG, jobId: "upload-url-1", width: 2048, height: 1152 }] }), gen()])).toBe(HOLD)
    // A Character wired beside the upload, a mask with no base, a base image.
    const maya = makeNode({ id: "c", type: "character", data: { label: "Maya" } })
    expect(getModelIdentifier(gen(), [wire("u"), wire("c", "g", "assets")], [upload(), maya, gen()])).toBe(HOLD)
    expect(getModelIdentifier(gen({ maskUrl: "https://mask.png" }), [wire("u")], [upload(), gen()])).toBe(HOLD)
    expect(getModelIdentifier(gen({ baseImageUrl: "https://b.png" }), [wire("u")], [upload(), gen()])).toBe(HOLD)
    // A ratio named: the size asked, whatever the source.
    expect(getModelIdentifier(gen({ aspectRatio: "3:4" }), [wire("u")], [upload(), gen()])).toBe("ideogram-4-6-dev-i2i:2K")
  })

  it("an entity node is quoted at what its run sends: 2K, the edit id with a source image", () => {
    const entity = (type: SceneNodeType, data: Record<string, unknown>) =>
      makeNode({ id: "e", type, data: { label: type, provider: "ideogram-4-6-dev", ...data } })
    for (const type of ["character", "location", "face", "object"] as const) {
      expect(getModelIdentifier(entity(type, { resolution: "4K" })), type).toBe("ideogram-4-6-dev:2K")
      expect(getModelIdentifier(entity(type, { sourceImageUrl: "https://a.png" })), type).toBe("ideogram-4-6-dev-i2i:2K")
    }
  })

  it("a stale ratio on its panel snaps to 1:1, never to the edit's auto", () => {
    expect(getAspectRatiosForModel("ideogram-4-6-dev")[0]?.value).toBe("1:1")
    expect(getAspectRatiosForModel("ideogram-4-6-dev-i2i")[0]?.value).toBe("1:1")
    expect(getAspectRatiosForModel("ideogram-4-6-dev-i2i").map((o) => o.value)).toContain("auto")
  })
})

describe("GPT Image 2.6's estimate", () => {
  it("counts every image the run will send", () => {
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { baseImageUrl: "https://a.png" })).toBe("gpt-image-2-6-flare-i2i:medium:1K:1ref")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { characterDefinitionIds: ["c1", "c2"] })).toBe("gpt-image-2-6-flare-i2i:medium:1K:2ref")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", {}, 1)).toBe("gpt-image-2-6-flare-i2i:medium:1K:1ref")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", {})).toBe("gpt-image-2-6-flare:medium:1K")
  })

  it("prices a GIF by its band of frames, an SVG by its level, and PNG / JPEG / WebP alike", () => {
    // A GIF of the default nine frames, at no size (512 a frame).
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "gif", resolution: "2K" })).toBe("gpt-image-2-6-flare:medium:gif-9-12")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "gif", gifFrames: 14, quality: "high" })).toBe("gpt-image-2-6-flare:high:gif-13-16")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "svg", svgLevel: "detailed" })).toBe("gpt-image-2-6-flare:medium:1K:svg-detailed")
    expect(buildCreditModelIdentifier("gpt-image-2-6-sunburst", { outputFormat: "svg", resolution: "2K" })).toBe("gpt-image-2-6-sunburst:medium:2K:svg-standard")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "jpeg" })).toBe("gpt-image-2-6-flare:medium:1K")
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "webp" })).toBe("gpt-image-2-6-flare:medium:1K")
    // A GIF's frames kept while another format is chosen do not move the price.
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "png", gifFrames: 14, svgLevel: "max" })).toBe("gpt-image-2-6-flare:medium:1K")
  })

  it("an edit's GIF counts its input images too", () => {
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare", { outputFormat: "gif", gifFrames: 4 }, 2)).toBe("gpt-image-2-6-flare-i2i:medium:gif-2-8:2ref")
    // An edit id counts the image it edits beside the wired ones (`gptImage26EstimatedImages`).
    expect(buildCreditModelIdentifier("gpt-image-2-6-flare-i2i", { outputFormat: "svg", svgLevel: "max", resolution: "2K" }, 2)).toBe("gpt-image-2-6-flare-i2i:medium:2K:svg-max:3ref")
  })

  // The node's badge: a mask, painted or wired, costs nothing and is not an input image.
  it("a Modify Image or Image to Image node's mask does not move its price", () => {
    // Deliberately not a SceneNodeType: "image-to-image" is retired, but saved workflows still carry it.
    for (const type of ["modify-image", "image-to-image" as unknown as SceneNodeType] as const) {
      for (const provider of ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i"]) {
        const node = (data: Record<string, unknown>) => makeNode({ id: "n", type, data: { label: type, provider, ...data } })
        const image: WorkflowEdge = { id: "e1", source: "src", target: "n", targetHandle: "image" }
        const mask: WorkflowEdge = { id: "e2", source: "gm", target: "n", targetHandle: "mask" }
        const plain = getModelIdentifier(node({}), [image])
        expect(plain).toBe(`${provider}:medium:1K:1ref`)
        expect(getModelIdentifier(node({ maskUrl: "https://a/mask.png" }), [image])).toBe(plain)
        expect(getModelIdentifier(node({}), [image, mask])).toBe(plain)
      }
    }
  })

  // A masked 2.6 edit follows its photo: the badge prices the size nearest the
  // photo its source node records, as the run does.
  it("a masked 2.6 node is priced at the size nearest its photo, when its source records the photo's size", () => {
    const source = (data: Record<string, unknown>) => makeNode({ id: "src", type: "upload-image", data })
    const node = (data: Record<string, unknown>) => makeNode({ id: "n", type: "modify-image", data: { label: "m", provider: "gpt-image-2-6-flare-i2i", ...data } })
    const image: WorkflowEdge = { id: "e1", source: "src", target: "n", targetHandle: "image" }
    const mask: WorkflowEdge = { id: "e2", source: "gm", target: "n", targetHandle: "mask" }
    const small = source({ generatedResults: [{ url: "https://a/s.png", width: 768, height: 1024 }] })
    const big = source({ width: 3000, height: 4000 })
    // 1K photo, 4K asked, masked: 1K.
    expect(getModelIdentifier(node({ resolution: "4K", maskUrl: "https://a/m.png" }), [image], [small])).toBe("gpt-image-2-6-flare-i2i:medium:1K:1ref")
    // 4000 px photo, 1K asked, a wired mask: 4K.
    expect(getModelIdentifier(node({ resolution: "1K" }), [image, mask], [big])).toBe("gpt-image-2-6-flare-i2i:medium:4K:1ref")
    // No mask: the size asked.
    expect(getModelIdentifier(node({ resolution: "4K" }), [image], [small])).toBe("gpt-image-2-6-flare-i2i:medium:4K:1ref")
    // No recorded size: the size asked.
    expect(getModelIdentifier(node({ resolution: "4K", maskUrl: "https://a/m.png" }), [image], [source({})])).toBe("gpt-image-2-6-flare-i2i:medium:4K:1ref")
  })

  it("a model not priced by format ignores the levers", () => {
    expect(buildCreditModelIdentifier("gpt-image-2-6-economy", { outputFormat: "gif", gifFrames: 16 })).toBe(buildCreditModelIdentifier("gpt-image-2-6-economy", {}))
    expect(buildCreditModelIdentifier("gpt-image-2", { outputFormat: "gif", quality: "high" })).toBe(buildCreditModelIdentifier("gpt-image-2", { quality: "high" }))
  })
})

describe("buildCreditModelIdentifier", () => {
  it("returns 'topaz-image-upscale' for 2K (default, no suffix)", () => {
    expect(buildCreditModelIdentifier("topaz-image-upscale", { targetResolution: "2K" })).toBe("topaz-image-upscale")
  })

  it("returns 'topaz-image-upscale:4K' for 4K", () => {
    expect(buildCreditModelIdentifier("topaz-image-upscale", { targetResolution: "4K" })).toBe("topaz-image-upscale:4K")
  })

  it("returns 'topaz-image-upscale:4K' for the legacy 8K target", () => {
    // 8K maps to the 4x tier — resolveTopazUpscale (the provider has no 8x factor).
    expect(buildCreditModelIdentifier("topaz-image-upscale", { targetResolution: "8K" })).toBe("topaz-image-upscale:4K")
  })

  it("prices the explicit 4x factor at the 4K tier even with no targetResolution", () => {
    expect(buildCreditModelIdentifier("topaz-image-upscale", { upscaleFactor: "4" })).toBe("topaz-image-upscale:4K")
  })

  it("lets an explicit 2x factor override a stored 4K/8K target (bare tier)", () => {
    expect(buildCreditModelIdentifier("topaz-image-upscale", { upscaleFactor: "2", targetResolution: "8K" })).toBe("topaz-image-upscale")
  })

  // Nodaro Image Upscale is priced by its OUTPUT's size: the photo's recorded size × the factor.
  it("prices Nodaro Image Upscale by the output's size (the docs' 1024 × 1024 examples), the hold when the size is unknown", () => {
    const photo = { sourceImage: { width: 1024, height: 1024 } }
    expect(buildCreditModelIdentifier("nodaro-image-upscale", { upscaleFactor: "1" }, 0, photo)).toBe("nodaro-image-upscale:2K")
    expect(buildCreditModelIdentifier("nodaro-image-upscale", { upscaleFactor: "2" }, 0, photo)).toBe("nodaro-image-upscale:2K")
    expect(buildCreditModelIdentifier("nodaro-image-upscale", { upscaleFactor: "4" }, 0, photo)).toBe("nodaro-image-upscale:4K")
    expect(buildCreditModelIdentifier("nodaro-image-upscale", { upscaleFactor: "8" }, 0, photo)).toBe("nodaro-image-upscale:8K")
    // No factor stored: the run's 2x.
    expect(buildCreditModelIdentifier("nodaro-image-upscale", {}, 0, photo)).toBe("nodaro-image-upscale:2K")
    // A stored tier from another model never prices it; no size known is the hold.
    expect(buildCreditModelIdentifier("nodaro-image-upscale", { upscaleFactor: "2", targetResolution: "8K" })).toBe("nodaro-image-upscale")
    // An output past the limits: the hold (the run refuses it).
    expect(buildCreditModelIdentifier("nodaro-image-upscale", { upscaleFactor: "8" }, 0, { sourceImage: { width: 1100, height: 1100 } })).toBe("nodaro-image-upscale")
  })

  it("an Upscale Image node's estimate reads the size its wired source records", () => {
    const source = (data: Record<string, unknown>) => makeNode({ id: "src", type: "upload-image", data })
    const node = (data: Record<string, unknown>) => makeNode({ id: "n", type: "upscale-image", data: { label: "u", provider: "nodaro-image-upscale", ...data } })
    const image: WorkflowEdge = { id: "e1", source: "src", target: "n", targetHandle: "image" }
    expect(getModelIdentifier(node({ upscaleFactor: "4" }), [image], [source({ width: 1024, height: 1024 })])).toBe("nodaro-image-upscale:4K")
    expect(getModelIdentifier(node({ upscaleFactor: "2" }), [image], [source({ generatedResults: [{ url: "https://a/r.png", width: 1025, height: 1025 }] })])).toBe("nodaro-image-upscale:4K")
    expect(getModelIdentifier(node({ upscaleFactor: "4" }), [image], [source({})])).toBe("nodaro-image-upscale")
  })

  it("returns 'ideogram-v3:TURBO' for TURBO renderingSpeed", () => {
    expect(buildCreditModelIdentifier("ideogram-v3", { renderingSpeed: "TURBO" })).toBe("ideogram-v3:TURBO")
  })

  it("returns 'ideogram-v3:QUALITY' for QUALITY renderingSpeed", () => {
    expect(buildCreditModelIdentifier("ideogram-v3", { renderingSpeed: "QUALITY" })).toBe("ideogram-v3:QUALITY")
  })

  it("returns 'ideogram-v3' for BALANCED renderingSpeed (default, no suffix)", () => {
    expect(buildCreditModelIdentifier("ideogram-v3", { renderingSpeed: "BALANCED" })).toBe("ideogram-v3")
  })

  // GPT Image 2.5 renders 27:16, 16:27, 9:8 and 8:9 at 1K only: the badge
  // shows the price the run is charged, whatever size the node still holds.
  it.each(["27:16", "16:27", "9:8", "8:9"])("prices GPT Image 2.5 at %s as 1K, whatever size the node holds", (aspectRatio) => {
    for (const provider of ["gpt-image-2-5-flare", "gpt-image-2-5-sunburst-i2i"]) {
      expect(buildCreditModelIdentifier(provider, { aspectRatio, resolution: "4K" })).toBe(provider)
      expect(buildCreditModelIdentifier(provider, { aspectRatio, resolution: "2K" })).toBe(provider)
    }
  })

  it("keeps GPT Image 2.5's 2K / 4K price at another ratio", () => {
    expect(buildCreditModelIdentifier("gpt-image-2-5-flare", { aspectRatio: "16:9", resolution: "4K" })).toBe("gpt-image-2-5-flare:4K")
    expect(buildCreditModelIdentifier("gpt-image-2-5-flare", { resolution: "2K" })).toBe("gpt-image-2-5-flare:2K")
  })

  // GPT Image 2 renders every ratio it offers at every size: the badge shows
  // the size the node asks for, at Auto and 1:1 too.
  it.each([["auto", "2K"], ["auto", "4K"], ["1:1", "4K"], ["1:1", "2K"]])("prices GPT Image 2 at %s and %s as that size", (aspectRatio, resolution) => {
    for (const provider of ["gpt-image-2", "gpt-image-2-i2i"]) {
      expect(buildCreditModelIdentifier(provider, { aspectRatio, resolution })).toBe(`${provider}:${resolution}`)
    }
  })
})

describe("getModelIdentifier: an image node naming no model", () => {
  const node = (type: SceneNodeType, data: Record<string, unknown>) => makeNode({ id: "n", type, data })

  it("quotes GPT Image 2.6 when that is the default it runs on", () => {
    expect(getModelIdentifier(node("modify-image", {}))).toBe("gpt-image-2-6-flare-i2i:medium:1K:1ref")
    // A workflow's run takes the default that draws the ratio.
    expect(getModelIdentifier(node("generate-image", { aspectRatio: "21:9" }), [], [], new Set(["n"]))).toBe("gpt-image-2-6-sunburst:medium:1K")
  })

  it("quotes the default when it isn't priced per image too, never the node-type row", () => {
    expect(getModelIdentifier(node("generate-image", { aspectRatio: "16:9" }))).toBe("gpt-image-2")
  })
})
