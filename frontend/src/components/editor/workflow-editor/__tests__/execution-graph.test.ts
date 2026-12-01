// @vitest-environment node
import { describe, it, expect, vi } from "vitest"

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: vi.fn(() => ({ characterDefinitions: [], nodes: [], edges: [] })),
    setState: vi.fn(),
  },
}))

import {
  buildExecutionLevels,
  getEffectivelySkippedIds,
  extractNodeOutput,
  detectPreviewItemType,
} from "../execution-graph"
import type { SceneNodeType, WorkflowNode } from "@/types/nodes"
import { workflowNode as makeNode, workflowEdge as makeEdge } from "@/test-utils/typed-mocks"
import { retiredNodeType } from "@/test-utils/typed-mocks-workflow-editor"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function idsOf(level: WorkflowNode[]): string[] {
  return level.map((n) => n.id).sort()
}

// ---------------------------------------------------------------------------
// buildExecutionLevels
// ---------------------------------------------------------------------------

describe("buildExecutionLevels", () => {
  it("returns empty array for empty nodes", () => {
    const levels = buildExecutionLevels([], [])
    expect(levels).toEqual([])
  })

  it("returns single level for a single node with no edges", () => {
    const A = makeNode("A", "text-prompt")
    const levels = buildExecutionLevels([A], [])
    expect(levels).toHaveLength(1)
    expect(levels[0]).toHaveLength(1)
    expect(levels[0][0].id).toBe("A")
  })

  it("builds levels for a linear chain A -> B -> C", () => {
    const A = makeNode("A", "text-prompt")
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "image-to-video")
    const edges = [makeEdge("A", "B"), makeEdge("B", "C")]

    const levels = buildExecutionLevels([A, B, C], edges)

    expect(levels).toHaveLength(3)
    expect(idsOf(levels[0])).toEqual(["A"])
    expect(idsOf(levels[1])).toEqual(["B"])
    expect(idsOf(levels[2])).toEqual(["C"])
  })

  it("builds levels for a diamond graph A -> B, A -> C, B -> D, C -> D", () => {
    const A = makeNode("A", "text-prompt")
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "generate-image")
    const D = makeNode("D", "combine-videos")
    const edges = [
      makeEdge("A", "B"),
      makeEdge("A", "C"),
      makeEdge("B", "D"),
      makeEdge("C", "D"),
    ]

    const levels = buildExecutionLevels([A, B, C, D], edges)

    expect(levels).toHaveLength(3)
    expect(idsOf(levels[0])).toEqual(["A"])
    expect(idsOf(levels[1])).toEqual(["B", "C"])
    expect(idsOf(levels[2])).toEqual(["D"])
  })

  it("groups independent roots and their children into the same levels", () => {
    const A = makeNode("A", "text-prompt")
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "text-prompt")
    const D = makeNode("D", "generate-image")
    const edges = [makeEdge("A", "B"), makeEdge("C", "D")]

    const levels = buildExecutionLevels([A, B, C, D], edges)

    expect(levels).toHaveLength(2)
    expect(idsOf(levels[0])).toEqual(["A", "C"])
    expect(idsOf(levels[1])).toEqual(["B", "D"])
  })

  it("excludes nodes involved in a cycle from later levels", () => {
    // A -> B -> C -> A  (cycle, no node has inDegree 0)
    const A = makeNode("A", "generate-image")
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "generate-image")
    const edges = [
      makeEdge("A", "B"),
      makeEdge("B", "C"),
      makeEdge("C", "A"),
    ]

    const levels = buildExecutionLevels([A, B, C], edges)

    // All nodes have inDegree > 0, so no roots => no levels produced
    const allProcessed = levels.flat().map((n) => n.id)
    expect(allProcessed).toHaveLength(0)
  })

  it("processes reachable nodes even when a cycle exists elsewhere", () => {
    // R is a root with no incoming edges. B -> C -> B is a cycle.
    // R -> B also exists, so B gets inDegree 2 (from R and C).
    const R = makeNode("R", "text-prompt")
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "generate-image")
    const edges = [
      makeEdge("R", "B"),
      makeEdge("B", "C"),
      makeEdge("C", "B"),
    ]

    const levels = buildExecutionLevels([R, B, C], edges)

    // R is the only root (inDegree 0). B has inDegree 2 (from R and C),
    // processing R decrements B to 1, but C->B keeps it stuck.
    const allProcessed = levels.flat().map((n) => n.id)
    expect(allProcessed).toContain("R")
    // B and C stuck in cycle, never reach inDegree 0
    expect(allProcessed).not.toContain("C")
  })
})

// ---------------------------------------------------------------------------
// getEffectivelySkippedIds
// ---------------------------------------------------------------------------

describe("getEffectivelySkippedIds", () => {
  it("returns an empty set when no nodes are skipped", () => {
    const A = makeNode("A", "text-prompt")
    const B = makeNode("B", "generate-image")
    const edges = [makeEdge("A", "B")]

    const skipped = getEffectivelySkippedIds([A, B], edges)
    expect(skipped.size).toBe(0)
  })

  it("includes directly skipped nodes", () => {
    const A = makeNode("A", "text-prompt", { skipped: true })
    const skipped = getEffectivelySkippedIds([A], [])
    expect(skipped.has("A")).toBe(true)
  })

  it("does NOT propagate skip to downstream nodes (skip = freeze)", () => {
    const A = makeNode("A", "text-prompt", { skipped: true })
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "image-to-video")
    const edges = [makeEdge("A", "B"), makeEdge("B", "C")]

    const skipped = getEffectivelySkippedIds([A, B, C], edges)
    expect(skipped.has("A")).toBe(true)
    expect(skipped.has("B")).toBe(false)
    expect(skipped.has("C")).toBe(false)
  })

  it("only returns directly skipped nodes, not their children", () => {
    const A = makeNode("A", "text-prompt", { skipped: true })
    const B = makeNode("B", "text-prompt") // not skipped
    const C = makeNode("C", "generate-image")
    const edges = [makeEdge("A", "C"), makeEdge("B", "C")]

    const skipped = getEffectivelySkippedIds([A, B, C], edges)
    expect(skipped.has("A")).toBe(true)
    expect(skipped.has("B")).toBe(false)
    expect(skipped.has("C")).toBe(false)
  })

  it("does NOT propagate through a multi-level chain (freeze semantics)", () => {
    // A(skipped) -> B -> C -> D  -- only A should be skipped
    const A = makeNode("A", "text-prompt", { skipped: true })
    const B = makeNode("B", "generate-image")
    const C = makeNode("C", "image-to-video")
    const D = makeNode("D", "combine-videos")
    const edges = [
      makeEdge("A", "B"),
      makeEdge("B", "C"),
      makeEdge("C", "D"),
    ]

    const skipped = getEffectivelySkippedIds([A, B, C, D], edges)
    expect(skipped.has("A")).toBe(true)
    expect(skipped.has("B")).toBe(false)
    expect(skipped.has("C")).toBe(false)
    expect(skipped.has("D")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// extractNodeOutput
// ---------------------------------------------------------------------------

describe("extractNodeOutput", () => {
  it("returns text from a text-prompt node", () => {
    const node = makeNode("1", "text-prompt", { text: "hello" })
    expect(extractNodeOutput(node)).toBe("hello")
  })

  it("voice-design: the voiceId pip hands on the voice the shown result was saved as, never the preview id", () => {
    const data = {
      generatedAudioUrl: "https://cdn.example.com/b.mp3",
      generatedVoiceId: "preview-b",
      generatedResults: [
        { url: "https://cdn.example.com/a.mp3", jobId: "job-a", timestamp: "t" },
        { url: "https://cdn.example.com/b.mp3", jobId: "job-b", timestamp: "t" },
      ],
      savedVoices: { "job-a": { voiceId: "voice-a", name: "Narrator" } },
    }
    // The first result is shown by default, and it was saved.
    expect(extractNodeOutput(makeNode("1", "voice-design", data), "voiceId")).toBe("voice-a")
    // The second was not: nothing is handed on, and the audio pip is unaffected.
    const second = makeNode("1", "voice-design", { ...data, activeResultIndex: 1 })
    expect(extractNodeOutput(second, "voiceId")).toBeUndefined()
    expect(extractNodeOutput(second, "audio")).toBe("https://cdn.example.com/b.mp3")
    // A node that only ran hands on no voice at all.
    const ranOnly = makeNode("1", "voice-design", { generatedVoiceId: "preview-b", generatedResults: [{ url: "https://cdn.example.com/b.mp3", jobId: "job-b", timestamp: "t" }] })
    expect(extractNodeOutput(ranOnly, "voiceId")).toBeUndefined()
  })

  it("returns undefined for text-prompt with empty string", () => {
    const node = makeNode("1", "text-prompt", { text: "   " })
    // .trim() produces "" which is falsy, but the function returns the trimmed value
    expect(extractNodeOutput(node)).toBe("")
  })

  it("returns url from an upload-image node", () => {
    const node = makeNode("1", "upload-image", { url: "http://img.png" })
    expect(extractNodeOutput(node)).toBe("http://img.png")
  })

  it("prefers upload-image data.url over stale generatedResults", () => {
    const node = makeNode("1", "upload-image", {
      url: "http://current.png",
      generatedResults: [
        { url: "http://stale.png", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://current.png")
  })

  it("schedule-trigger falls back to injected timestamp when text is empty", () => {
    const node = makeNode("1", "schedule-trigger", {
      __triggerData: { timestamp: "2025-01-01T00:00:00Z" },
    })
    expect(extractNodeOutput(node)).toBe("2025-01-01T00:00:00Z")
  })

  it("returns active result url from generate-image with generatedResults", () => {
    const node = makeNode("1", "generate-image", {
      generatedResults: [
        { url: "http://a.png", timestamp: "t1", jobId: "j1" },
        { url: "http://b.png", timestamp: "t2", jobId: "j2" },
      ],
      activeResultIndex: 1,
    })
    expect(extractNodeOutput(node)).toBe("http://b.png")
  })

  it("falls back to generatedImageUrl when no generatedResults for generate-image", () => {
    const node = makeNode("1", "generate-image", {
      generatedImageUrl: "http://fallback.png",
    })
    expect(extractNodeOutput(node)).toBe("http://fallback.png")
  })

  it("returns undefined for an unknown node type", () => {
    // Deliberately not a SceneNodeType: the case is a node of a type the editor does not know.
    const node = makeNode("1", "totally-unknown-type" as unknown as SceneNodeType, { foo: "bar" })
    expect(extractNodeOutput(node)).toBeUndefined()
  })

  it("returns url from an upload-video node", () => {
    const node = makeNode("1", "upload-video", { url: "http://vid.mp4" })
    expect(extractNodeOutput(node)).toBe("http://vid.mp4")
  })

  it("returns active result for image-to-video", () => {
    const node = makeNode("1", "image-to-video", {
      generatedResults: [
        { url: "http://v1.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://v1.mp4")
  })

  it("returns active result for generate-video (unified video node)", () => {
    const node = makeNode("1", "generate-video", {
      generatedResults: [
        { url: "http://gv.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://gv.mp4")
  })

  it("falls back to generatedVideoUrl for generate-video when no results", () => {
    const node = makeNode("1", "generate-video", {
      generatedVideoUrl: "http://gv-fallback.mp4",
    })
    expect(extractNodeOutput(node)).toBe("http://gv-fallback.mp4")
  })

  it("returns audio url from text-to-speech with generatedResults", () => {
    const node = makeNode("1", "text-to-speech", {
      generatedResults: [
        { url: "http://audio.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://audio.mp3")
  })

  it("falls back to generatedAudioUrl for text-to-speech with no results", () => {
    const node = makeNode("1", "text-to-speech", {
      generatedAudioUrl: "http://fallback-audio.mp3",
    })
    expect(extractNodeOutput(node)).toBe("http://fallback-audio.mp3")
  })

  it("returns 'plan-ready' for after-effects with an effectPlan", () => {
    const node = makeNode("1", "after-effects", {
      effectPlan: { type: "color-grade" },
    })
    expect(extractNodeOutput(node)).toBe("plan-ready")
  })

  it("returns undefined for after-effects without effectPlan", () => {
    const node = makeNode("1", "after-effects", {})
    expect(extractNodeOutput(node)).toBeUndefined()
  })

  it("returns 'plan-ready' for 3d-title with a titlePlan", () => {
    const node = makeNode("1", "3d-title", {
      titlePlan: { text: "Hello 3D" },
    })
    expect(extractNodeOutput(node)).toBe("plan-ready")
  })

  it("motion-graphics: default handle → plan marker; lottie handle → authored Lottie URL", () => {
    const node = makeNode("1", "motion-graphics", {
      motionPlan: { planType: "lottie-graphic" },
      lottieUrl: "https://cdn/lottie/1.json",
    })
    // Default (composition) handle stays the plan marker.
    expect(extractNodeOutput(node)).toBe("plan-ready")
    expect(extractNodeOutput(node, "composition")).toBe("plan-ready")
    // The lottie handle resolves to the authored Lottie URL.
    expect(extractNodeOutput(node, "lottie")).toBe("https://cdn/lottie/1.json")
  })

  it("motion-graphics lottie handle is undefined before the URL exists", () => {
    const node = makeNode("1", "motion-graphics", { motionPlan: { planType: "lottie-graphic" } })
    expect(extractNodeOutput(node, "lottie")).toBeUndefined()
  })

  it("returns generatedVideoUrl fallback for combine-videos", () => {
    const node = makeNode("1", "combine-videos", {
      generatedVideoUrl: "http://combined.mp4",
    })
    expect(extractNodeOutput(node)).toBe("http://combined.mp4")
  })

  // Phase 1B.2 pipeline-managed SceneNode — populated by the pipeline orchestrator
  // in Phase 1C. Outputs are AssetRef objects (`{ url, type }`), not generatedResults.
  it("returns undefined for scene node when no composite_video is set", () => {
    const node = makeNode("1", "scene", {})
    expect(extractNodeOutput(node)).toBeUndefined()
  })

  it("returns composite_video.url for scene node by default", () => {
    const node = makeNode("1", "scene", {
      composite_video: { url: "http://scene.mp4", type: "video" },
    })
    expect(extractNodeOutput(node)).toBe("http://scene.mp4")
  })

  it("returns last_frame.url when sourceHandle is 'last_frame'", () => {
    const node = makeNode("1", "scene", {
      composite_video: { url: "http://scene.mp4", type: "video" },
      last_frame: { url: "http://scene-last.png", type: "image" },
    })
    expect(extractNodeOutput(node, "last_frame")).toBe("http://scene-last.png")
  })

  it("returns scene_audio_track.url when sourceHandle is 'audio_track'", () => {
    const node = makeNode("1", "scene", {
      composite_video: { url: "http://scene.mp4", type: "video" },
      scene_audio_track: { url: "http://scene.mp3", type: "audio" },
    })
    expect(extractNodeOutput(node, "audio_track")).toBe("http://scene.mp3")
  })

  it("returns r2Url from upload-audio when present", () => {
    const node = makeNode("1", "upload-audio", {
      r2Url: "http://r2-audio.mp3",
      url: "http://local-audio.mp3",
    })
    expect(extractNodeOutput(node)).toBe("http://r2-audio.mp3")
  })

  it("falls back to url for upload-audio when no r2Url", () => {
    const node = makeNode("1", "upload-audio", {
      url: "http://local-audio.mp3",
    })
    expect(extractNodeOutput(node)).toBe("http://local-audio.mp3")
  })

  it("returns sourceImageUrl from character node", () => {
    const node = makeNode("1", "character", {
      sourceImageUrl: "http://char.png",
    })
    expect(extractNodeOutput(node)).toBe("http://char.png")
  })

  it("returns generatedText from ai-writer node", () => {
    const node = makeNode("1", retiredNodeType("ai-writer"), {
      generatedText: "Once upon a time...",
    })
    expect(extractNodeOutput(node)).toBe("Once upon a time...")
  })

  it("llm-chat scalar accessor returns the full text (string) for every handle", () => {
    const n = makeNode("1", "llm-chat", { generatedText: "p1===NEXT===p2" })
    expect(extractNodeOutput(n, "items")).toBe("p1===NEXT===p2")
    expect(extractNodeOutput(n, "text")).toBe("p1===NEXT===p2")
    expect(extractNodeOutput(n)).toBe("p1===NEXT===p2")
  })

  it("returns first item from list node", () => {
    const node = makeNode("1", "list", {
      items: "line one\nline two\nline three",
    })
    expect(extractNodeOutput(node)).toBe("line one")
  })

  // Rows-only shape ({ rows } with NO `columns`): `list` must be a TRUE
  // superset of `loop`. normalizeLegacyNodeTypes renames loop→list WITHOUT
  // backfilling `columns`, so a renamed rows-only loop lands in the list branch
  // — it reads the row value (column-aware via sourceHandle, else first cell)
  // before the legacy `items` fallback. Closes the list⊇loop gap.
  it("returns first row cell from rows-only list node (no columns)", () => {
    const node = makeNode("1", "list", { rows: [["hello"], ["world"]] })
    expect(extractNodeOutput(node)).toBe("hello")
  })

  it("rows-only list falls back to first cell when a sourceHandle is given (no columns to match)", () => {
    // With no `columns`, there are no handle ids — matching the loop branch's
    // no-column-match fallthrough, the first row's first cell is returned.
    const node = makeNode("1", "list", { rows: [["hello"], ["world"]] })
    expect(extractNodeOutput(node, "col_b")).toBe("hello")
  })

  // sub-workflow tests
  it("returns specific port output via sourceHandle for sub-workflow", () => {
    const node = makeNode("1", "sub-workflow", {
      outputResults: { portA: "http://a.png", portB: "http://b.mp4" },
      routeSnapshot: { visibleOutputPortId: "portA" },
    })
    expect(extractNodeOutput(node, "out_portB")).toBe("http://b.mp4")
  })

  it("returns visible output when no sourceHandle for sub-workflow", () => {
    const node = makeNode("1", "sub-workflow", {
      outputResults: { portA: "http://a.png", portB: "http://b.mp4" },
      routeSnapshot: { visibleOutputPortId: "portA" },
    })
    expect(extractNodeOutput(node)).toBe("http://a.png")
  })

  it("returns first value when no visibleOutputPortId for sub-workflow", () => {
    const node = makeNode("1", "sub-workflow", {
      outputResults: { portX: "http://x.png" },
      routeSnapshot: { visibleOutputPortId: "" },
    })
    expect(extractNodeOutput(node)).toBe("http://x.png")
  })

  it("returns undefined when no outputResults for sub-workflow", () => {
    const node = makeNode("1", "sub-workflow", {})
    expect(extractNodeOutput(node)).toBeUndefined()
  })

  // sub-workflow-input tests
  it("returns injected port value via sourceHandle for sub-workflow-input", () => {
    const node = makeNode("1", "sub-workflow-input", {
      __injectedPortValues: { p1: "http://injected.png", p2: "hello text" },
    })
    expect(extractNodeOutput(node, "p1")).toBe("http://injected.png")
  })

  it("returns undefined when no injected values for sub-workflow-input", () => {
    const node = makeNode("1", "sub-workflow-input", {})
    expect(extractNodeOutput(node)).toBeUndefined()
  })

  // --- New nodes: video output ---

  it("returns video url from speech-to-video with generatedResults", () => {
    const node = makeNode("1", "speech-to-video", {
      generatedResults: [
        { url: "http://speech-vid.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://speech-vid.mp4")
  })

  it("falls back to generatedVideoUrl for speech-to-video with no results", () => {
    const node = makeNode("1", "speech-to-video", {
      generatedVideoUrl: "http://fallback-speech.mp4",
    })
    expect(extractNodeOutput(node)).toBe("http://fallback-speech.mp4")
  })

  // --- New nodes: audio output ---

  it("returns audio url from suno-mashup with generatedResults", () => {
    const node = makeNode("1", "suno-mashup", {
      generatedResults: [
        { url: "http://mashup.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://mashup.mp3")
  })

  it("returns audio url from suno-replace-section with generatedResults", () => {
    const node = makeNode("1", "suno-replace-section", {
      generatedResults: [
        { url: "http://replace.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://replace.mp3")
  })

  it("returns audio url from suno-add-instrumental with generatedResults", () => {
    const node = makeNode("1", "suno-add-instrumental", {
      generatedResults: [
        { url: "http://instrumental.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://instrumental.mp3")
  })

  it("returns audio url from suno-add-vocals with generatedResults", () => {
    const node = makeNode("1", "suno-add-vocals", {
      generatedResults: [
        { url: "http://vocals.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://vocals.mp3")
  })

  it("returns audio url from suno-convert-wav with generatedResults", () => {
    const node = makeNode("1", "suno-convert-wav", {
      generatedResults: [
        { url: "http://converted.wav", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://converted.wav")
  })

  it("returns audio url from suno-upload-extend with generatedResults", () => {
    const node = makeNode("1", "suno-upload-extend", {
      generatedResults: [
        { url: "http://upload-extend.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    expect(extractNodeOutput(node)).toBe("http://upload-extend.mp3")
  })

  // --- New node: text output ---

  it("returns generatedText from suno-style-boost", () => {
    const node = makeNode("1", "suno-style-boost", {
      generatedText: "Boosted style text",
    })
    expect(extractNodeOutput(node)).toBe("Boosted style text")
  })

  it("returns undefined for suno-style-boost without generatedText", () => {
    const node = makeNode("1", "suno-style-boost", {})
    expect(extractNodeOutput(node)).toBeUndefined()
  })
})

describe("detectPreviewItemType", () => {
  it("treats voice-design voiceId handle as text", () => {
    expect(detectPreviewItemType("voice-design", "voice_123", "voiceId")).toBe("text")
  })
})

// ---------------------------------------------------------------------------
// extractNodeOutput — image-critic two-handle dispatch
// ---------------------------------------------------------------------------
//
// image-critic exposes two output handles ("approved" + "rejected") that fire
// mutually exclusively based on the LLM verdict. The wrong-side edge MUST
// return undefined so downstream nodes on that branch don't execute. Empty
// feedback returns "" (not a placeholder) — downstream consumers treat empty
// strings as "no notes" but still distinguish from undefined ("not ready").

describe("extractNodeOutput — image-critic dispatch", () => {
  const makeCritic = (approved: boolean | null, feedback?: string) =>
    makeNode("n1", "image-critic", { approved, feedback })

  it("approved handle returns feedback when approved=true", () => {
    expect(extractNodeOutput(makeCritic(true, "Good."), "approved")).toBe("Good.")
  })
  it("approved handle returns undefined when approved=false", () => {
    expect(extractNodeOutput(makeCritic(false, "Bad."), "approved")).toBeUndefined()
  })
  it("rejected handle returns feedback when approved=false", () => {
    expect(extractNodeOutput(makeCritic(false, "Bad."), "rejected")).toBe("Bad.")
  })
  it("rejected handle returns undefined when approved=true", () => {
    expect(extractNodeOutput(makeCritic(true, "Good."), "rejected")).toBeUndefined()
  })
  it("returns undefined when not yet executed (approved=null)", () => {
    expect(extractNodeOutput(makeCritic(null), "approved")).toBeUndefined()
  })
  it("empty feedback emits '' (not 'approved'/'rejected' placeholder)", () => {
    expect(extractNodeOutput(makeCritic(true), "approved")).toBe("")
  })
})

describe("extractNodeOutput — Tighten Episode", () => {
  const PLAN = { version: 1, sources: [{ id: "rec", url: "https://r2/ep.mp4" }], clips: [{ sourceId: "rec", inMs: 0, outMs: 1000 }] }
  const done = (data: Record<string, unknown>) => makeNode("t1", "tighten-episode", { executionStatus: "completed", generatedJson: PLAN, ...data })

  it("json → the plan (with the review applied), stringified", () => {
    const node = done({ generatedVideoUrl: "https://r2/tight.mp4" })
    expect(extractNodeOutput(node, "json")).toBe(JSON.stringify(PLAN))
  })

  it("media (and no pip) → the episode, video first", () => {
    expect(extractNodeOutput(done({ generatedVideoUrl: "https://r2/tight.mp4" }), "media")).toBe("https://r2/tight.mp4")
    expect(extractNodeOutput(done({ generatedAudioUrl: "https://r2/tight.m4a" }))).toBe("https://r2/tight.m4a")
  })

  it("its json pip previews as data", () => {
    expect(detectPreviewItemType("tighten-episode", JSON.stringify(PLAN), "json")).toBe("data")
  })
})
