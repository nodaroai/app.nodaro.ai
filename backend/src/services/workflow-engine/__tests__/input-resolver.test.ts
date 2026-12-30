import { describe, it, expect, vi } from "vitest"
import { resolveNodeInputs, getListFanOutForNode, getListInputForNode } from "../input-resolver.js"
import { seededFromSavedData } from "../saved-data.js"
import type { SimpleNode, SimpleEdge, NodeExecutionState } from "../types.js"
import { selectListItems } from "@nodaro/shared/workflow"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id, type, data: { label: id, ...data } }
}

function edge(
  source: string,
  target: string,
  sourceHandle?: string | null,
  targetHandle?: string | null,
  data?: Record<string, unknown>,
): SimpleEdge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    sourceHandle: sourceHandle ?? null,
    targetHandle: targetHandle ?? null,
    data,
  }
}

// ---------------------------------------------------------------------------
// resolveNodeInputs
// ---------------------------------------------------------------------------

describe("resolveNodeInputs", () => {
  it("resolves text prompt from upstream text-prompt node", () => {
    const target = node("t", "generate-image")
    const src = node("s", "text-prompt", { text: "a cat" })
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBe("a cat")
  })

  it("resolves extract-field output as prompt for llm-chat", () => {
    const target = node("t", "llm-chat")
    const src = node("s", "extract-field")
    const allNodes = [src, target]
    const edges = [edge("s", "t", "text", "prompt")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { extractedText: "line one\nline two", text: "line one\nline two" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBe("line one\nline two")
  })

  it("meta-ads: text AND image from one node into one consumer both land (per-edge, per-handle)", () => {
    // The gap that looked open: wiring both the featured ad's copy and its
    // creative from a single Meta Ads node to the same target. The resolver
    // walks edges, not unique sources, and routes each by its own handle — so
    // prompt and image are set independently, never one clobbering the other.
    const target = node("t", "generate-image")
    const src = node("s", "meta-ads-scrape")
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { json: [{}], text: "Just do it.", imageUrl: "https://cdn/creative.jpg" } },
    }
    const result = resolveNodeInputs(
      target,
      [edge("s", "t", "text", "prompt"), edge("s", "t", "image", "image")],
      states,
      [src, target],
    )
    expect(result.prompt).toBe("Just do it.")
    const imageLanded = result.imageUrl === "https://cdn/creative.jpg" || (result.referenceImageUrls ?? []).includes("https://cdn/creative.jpg")
    expect(imageLanded).toBe(true)
  })

  it("resolves text from completed state over source data", () => {
    const target = node("t", "generate-image")
    const src = node("s", "text-prompt", { text: "old" })
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { text: "new from state" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBe("new from state")
  })

  it("resolves imageUrl from generate-image source", () => {
    const target = node("t", "image-to-video")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://img.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.imageUrl).toBe("https://img.png")
  })

  it("resolves videoUrl from video source", () => {
    const target = node("t", "trim-video")
    const src = node("s", "image-to-video")
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { videoUrl: "https://vid.mp4" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.videoUrl).toBe("https://vid.mp4")
  })

  it("routes a motion-graphics lottie source into lottie-overlay lottieAssets", () => {
    // Phase 4 end-to-end: a motion-graphics (lottie engine) node emits its
    // authored Lottie URL on the `lottie` source handle; the existing generic
    // `lottie` targetHandle case (input-resolver.ts:1155) routes any URL into
    // inputs.lottieAssets as { id, url, name }.
    const target = node("t", "lottie-overlay")
    const src = node("s", "motion-graphics", { label: "Confetti" })
    const allNodes = [src, target]
    const edges = [edge("s", "t", "lottie", "lottie")]
    const states: Record<string, NodeExecutionState> = {
      s: {
        status: "completed",
        output: { plan: { planType: "lottie-graphic" }, lottieUrl: "https://cdn/lottie/s.json" },
      },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.lottieAssets).toEqual([
      { id: "s", url: "https://cdn/lottie/s.json", name: "Confetti" },
    ])
  })

  it("resolves audioUrl from audio source", () => {
    const target = node("t", "merge-video-audio")
    const src = node("s", "text-to-speech")
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://aud.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioSources).toBeDefined()
    expect(result.audioSources![0].url).toBe("https://aud.mp3")
  })

  it("routes to startFrameUrl via targetHandle", () => {
    const target = node("t", "image-to-video")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "startFrame")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://start.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.startFrameUrl).toBe("https://start.png")
  })

  it("routes to endFrameUrl via targetHandle", () => {
    const target = node("t", "image-to-video")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "endFrame")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://end.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.endFrameUrl).toBe("https://end.png")
  })

  it("routes to audioUrl via audio targetHandle", () => {
    const target = node("t", "image-to-video")
    const src = node("s", "text-to-speech")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "audio")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://aud.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioUrl).toBe("https://aud.mp3")
  })

  it("routes to maskUrl via mask targetHandle", () => {
    const target = node("t", "image-to-image")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "mask")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://mask.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.maskUrl).toBe("https://mask.png")
  })

  it("accumulates videoUrls for combine-videos target", () => {
    const target = node("t", "combine-videos")
    const v1 = node("v1", "image-to-video")
    const v2 = node("v2", "image-to-video")
    const allNodes = [v1, v2, target]
    const edges = [edge("v1", "t"), edge("v2", "t")]
    const states: Record<string, NodeExecutionState> = {
      v1: { status: "completed", output: { videoUrl: "https://v1.mp4" } },
      v2: { status: "completed", output: { videoUrl: "https://v2.mp4" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.videoUrls).toEqual(["https://v1.mp4", "https://v2.mp4"])
  })

  it("accumulates audioUrls for mix-audio target", () => {
    const target = node("t", "mix-audio")
    const a1 = node("a1", "text-to-speech")
    const a2 = node("a2", "generate-music")
    const allNodes = [a1, a2, target]
    const edges = [edge("a1", "t"), edge("a2", "t")]
    const states: Record<string, NodeExecutionState> = {
      a1: { status: "completed", output: { audioUrl: "https://a1.mp3" } },
      a2: { status: "completed", output: { audioUrl: "https://a2.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioUrls).toEqual(["https://a1.mp3", "https://a2.mp3"])
  })

  it("a video render wired into Mix Audio becomes one of its tracks (its audio), in wire order", () => {
    const target = node("mix", "mix-audio")
    const cut = node("cut", "apply-edl", { output: "video" })
    const bed = node("bed", "upload-audio", { url: "https://r2/bed.mp3" })
    const allNodes = [cut, bed, target]
    const edges = [edge("cut", "mix", "media", "in"), edge("bed", "mix", "audio", "in")]
    const states: Record<string, NodeExecutionState> = {
      cut: { status: "completed", output: { videoUrl: "https://r2/cut.mp4" } },
      bed: { status: "completed", output: { audioUrl: "https://r2/bed.mp3" } },
    }
    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioUrlsWithSourceIds).toEqual([
      { nodeId: "cut", url: "https://r2/cut.mp4" },
      { nodeId: "bed", url: "https://r2/bed.mp3" },
    ])
    expect(result.audioUrls).toEqual(["https://r2/cut.mp4", "https://r2/bed.mp3"])
    expect(result.videoUrl).toBeUndefined()
  })

  it("an uploaded video wired into Mix Audio is a track too (not dropped)", () => {
    const target = node("mix", "mix-audio")
    const rec = node("rec", "upload-video", { url: "https://r2/rec.mp4" })
    const bed = node("bed", "upload-audio", { url: "https://r2/bed.mp3" })
    const result = resolveNodeInputs(target, [edge("rec", "mix", "video", "in"), edge("bed", "mix", "audio", "in")], {}, [rec, bed, target])
    expect(result.audioUrls).toEqual(["https://r2/rec.mp4", "https://r2/bed.mp3"])
  })

  it.each(["voice-changer", "voice-changer-pro", "dubbing"])(
    "a %s video wired into Mix Audio is a track (its audio), and still the video of a Merge",
    (type) => {
      const src = node("vc", type)
      const bed = node("bed", "upload-audio", { url: "https://r2/bed.mp3" })
      const states: Record<string, NodeExecutionState> = {
        vc: { status: "completed", output: { videoUrl: "https://r2/vc.mp4", audioUrl: "https://r2/vc.mp3" } },
        bed: { status: "completed", output: { audioUrl: "https://r2/bed.mp3" } },
      }
      const mix = node("mix", "mix-audio")
      const r = resolveNodeInputs(mix, [edge("vc", "mix", "video", "in"), edge("bed", "mix", "audio", "in")], states, [src, bed, mix])
      expect(r.audioUrlsWithSourceIds).toEqual([
        { nodeId: "vc", url: "https://r2/vc.mp4" },
        { nodeId: "bed", url: "https://r2/bed.mp3" },
      ])
      expect(r.videoUrl).toBeUndefined()
      const merge = node("merge", "merge-video-audio")
      expect(resolveNodeInputs(merge, [edge("vc", "merge", "video", "video")], states, [src, merge]).videoUrl).toBe("https://r2/vc.mp4")
    },
  )

  it("a Split into Chunks video part wired into Mix Audio is a track", () => {
    const split = node("split", "split-media", { chunkDuration: 10 })
    const bed = node("bed", "upload-audio", { url: "https://r2/bed.mp3" })
    const mix = node("mix", "mix-audio")
    const states: Record<string, NodeExecutionState> = {
      split: { status: "completed", output: { videoUrls: ["https://r2/p0.mp4", "https://r2/p1.mp4"], videoUrl: "https://r2/p0.mp4" } },
      bed: { status: "completed", output: { audioUrl: "https://r2/bed.mp3" } },
    }
    const r = resolveNodeInputs(mix, [edge("split", "mix", "video", "in"), edge("bed", "mix", "audio", "in")], states, [split, bed, mix])
    expect(r.audioUrlsWithSourceIds).toEqual([
      { nodeId: "split", url: "https://r2/p0.mp4" },
      { nodeId: "bed", url: "https://r2/bed.mp3" },
    ])
    expect(r.videoUrl).toBeUndefined()
  })

  it("a Split into Chunks audio part wired into Mix Audio is a track too", () => {
    const split = node("split", "split-media", { chunkDuration: 10 })
    const bed = node("bed", "upload-audio", { url: "https://r2/bed.mp3" })
    const mix = node("mix", "mix-audio")
    const states: Record<string, NodeExecutionState> = {
      split: { status: "completed", output: { audioUrls: ["https://r2/p0.mp3", "https://r2/p1.mp3"], audioUrl: "https://r2/p0.mp3" } },
      bed: { status: "completed", output: { audioUrl: "https://r2/bed.mp3" } },
    }
    const r = resolveNodeInputs(mix, [edge("split", "mix", "audio", "in"), edge("bed", "mix", "audio", "in")], states, [split, bed, mix])
    expect(r.audioUrls).toEqual(["https://r2/p0.mp3", "https://r2/bed.mp3"])
  })

  it("routes a single video-sfx-style video handle to inputs.videoUrl (regression guard: not accumulated)", () => {
    // video-sfx (and other single-video-input nodes) share the same
    // edge.targetHandle==="video" dispatch as assemble-narrated-video's Clips
    // handle. This guards that redirecting that branch through
    // routeVideoOutput (needed for assemble-narrated-video's accumulation)
    // kept the single-input default branch — `inputs.videoUrl = output` —
    // intact for every other targetType.
    const target = node("t", "video-sfx")
    const v1 = node("v1", "image-to-video")
    const allNodes = [v1, target]
    const edges = [edge("v1", "t", null, "video")]
    const states: Record<string, NodeExecutionState> = {
      v1: { status: "completed", output: { videoUrl: "https://v1.mp4" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.videoUrl).toBe("https://v1.mp4")
    expect(result.videoUrls).toBeUndefined()
  })

  it("accumulates videoUrls + audioUrls for assemble-narrated-video via its typed video/audio handles", () => {
    // assemble-narrated-video exposes TWO ordered target handles ("video" =
    // Clips, "audio" = Voices) — unlike combine-videos' single unordered "in"
    // handle. The generic edge.targetHandle==="video" case in routeOutput and
    // the edge.targetHandle==="audio" case both dispatch through
    // routeVideoOutput/routeAudioOutput, which must treat assemble-narrated-video
    // as an array-accumulating target (like combine-videos/mix-audio) instead of
    // last-wins overwriting a single videoUrl/audioUrl.
    const target = node("t", "assemble-narrated-video")
    const v1 = node("v1", "image-to-video")
    const v2 = node("v2", "image-to-video")
    const a1 = node("a1", "text-to-speech")
    const allNodes = [v1, v2, a1, target]
    const edges = [
      edge("v1", "t", null, "video"),
      edge("v2", "t", null, "video"),
      edge("a1", "t", null, "audio"),
    ]
    const states: Record<string, NodeExecutionState> = {
      v1: { status: "completed", output: { videoUrl: "https://v1.mp4" } },
      v2: { status: "completed", output: { videoUrl: "https://v2.mp4" } },
      a1: { status: "completed", output: { audioUrl: "https://a1.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    // Audio shorter than video is valid at the resolver level — payload-builder
    // pairs by index and leaves the trailing video-only block passthrough.
    expect(result.videoUrls).toEqual(["https://v1.mp4", "https://v2.mp4"])
    expect(result.audioUrls).toEqual(["https://a1.mp3"])
  })

  it("routes suno-mashup to audioUrl and audioUrl2", () => {
    const target = node("t", "suno-mashup")
    const a1 = node("a1", "text-to-speech")
    const a2 = node("a2", "text-to-speech")
    const allNodes = [a1, a2, target]
    const edges = [edge("a1", "t"), edge("a2", "t")]
    const states: Record<string, NodeExecutionState> = {
      a1: { status: "completed", output: { audioUrl: "https://a1.mp3" } },
      a2: { status: "completed", output: { audioUrl: "https://a2.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioUrl).toBe("https://a1.mp3")
    expect(result.audioUrl2).toBe("https://a2.mp3")
  })

  it("routes suno-mashup's songs by the pip each wire enters, not the order the wires were made", () => {
    const target = node("t", "suno-mashup")
    const a1 = node("a1", "text-to-speech")
    const a2 = node("a2", "text-to-speech")
    // Audio 2's wire was made first: song 1 is still the one on Audio 1.
    const edges = [edge("a2", "t", null, "audio2"), edge("a1", "t", null, "audio1")]
    const states: Record<string, NodeExecutionState> = {
      a1: { status: "completed", output: { audioUrl: "https://a1.mp3" } },
      a2: { status: "completed", output: { audioUrl: "https://a2.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, [a1, a2, target])
    expect(result.audioUrl).toBe("https://a1.mp3")
    expect(result.audioUrl2).toBe("https://a2.mp3")
  })

  it("routes upload-image to referenceImageUrls for generate-image target", () => {
    const target = node("t", "generate-image")
    const src = node("s", "upload-image", { url: "https://ref.png" })
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.referenceImageUrls).toContain("https://ref.png")
  })

  it("routes entity nodes to referenceImageUrls (not imageUrl)", () => {
    const target = node("t", "generate-image")
    const charNode = node("c", "character")
    const allNodes = [charNode, target]
    const edges = [edge("c", "t")]
    const states: Record<string, NodeExecutionState> = {
      c: { status: "completed", output: { imageUrl: "https://char.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.referenceImageUrls).toContain("https://char.png")
  })

  it("routes a creature node to referenceImageUrls (treated as image source)", () => {
    const target = node("t", "generate-image")
    const creatureNode = node("c", "creature")
    const allNodes = [creatureNode, target]
    const edges = [edge("c", "t")]
    const states: Record<string, NodeExecutionState> = {
      c: { status: "completed", output: { imageUrl: "https://creature.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.referenceImageUrls).toContain("https://creature.png")
  })

  it("routes entity to imageUrl for lip-sync target", () => {
    const target = node("t", "lip-sync")
    const charNode = node("c", "character")
    const allNodes = [charNode, target]
    const edges = [edge("c", "t")]
    const states: Record<string, NodeExecutionState> = {
      c: { status: "completed", output: { imageUrl: "https://char.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.imageUrl).toBe("https://char.png")
  })

  it("skips upstream nodes with no output", () => {
    const target = node("t", "generate-image")
    const src = node("s", "generate-image") // not a source node, no state
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBeUndefined()
    expect(result.imageUrl).toBeUndefined()
  })

  it("passes kieTaskId for extend-video target", () => {
    // A VEO extend continues a VEO generation's task.
    const target = node("t", "extend-video", { provider: "veo-extend" })
    const src = node("s", "image-to-video", { provider: "veo3.1" })
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { videoUrl: "https://v.mp4", kieTaskId: "task-123" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.videoUrl).toBe("https://v.mp4")
    expect(result.kieTaskId).toBe("task-123")
  })

  // The canvas wires a video into Extend Video / Upscale Video on their `video` pip: the
  // generation's task rides with it — only to a target that works on that model's task.
  it.each([
    ["extend-video", "veo-extend", "veo3.1"],
    ["extend-video", "runway-extend", "runway-kie"],
    ["extend-video", "grok-extend", "grok-i2v"],
    ["extend-video", "grok-extend", "grok"],
    ["video-upscale", "veo-1080p", "veo3.1"],
    ["video-upscale", "veo-4k", "veo3_lite"],
    ["video-upscale", "seedance-2-5-hd", "seedance-2-5"],
  ])("passes kieTaskId to a %s on %s wired on its video handle from a %s generation", (targetType, provider, sourceModel) => {
    const target = node("t", targetType, { provider })
    const src = node("s", "generate-video", { provider: sourceModel })
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { videoUrl: "https://v.mp4", kieTaskId: "task-123" } },
    }
    const result = resolveNodeInputs(target, [edge("s", "t", "video", "video")], states, [src, target])
    expect(result.videoUrl).toBe("https://v.mp4")
    expect(result.kieTaskId).toBe("task-123")
    // A node that did not run hands on the task its data holds (matches the editor).
    const frozen = resolveNodeInputs(target, [edge("s", "t", "video", "video")], { s: { status: "completed", output: { videoUrl: "https://v.mp4" } } }, [node("s", "generate-video", { provider: sourceModel, kieTaskId: "task-saved" }), target])
    expect(frozen.kieTaskId).toBe("task-saved")
  })

  // A task goes only to a target that works on that model's task: a mis-wired node gets
  // none, and keeps the refusal it gives without one (before anything is reserved).
  it.each([
    ["extend-video", "veo-extend", "kling-3.0"],
    ["extend-video", "runway-extend", "veo3.1"],
    ["extend-video", "grok-extend", "veo3.1"],
    ["extend-video", "grok-extend", "grok-imagine-video-1.5"],
    ["video-upscale", "veo-1080p", "kling-3.0"],
    ["video-upscale", "veo-4k", "grok-i2v"],
    ["video-upscale", "seedance-2-5-hd", "veo3.1"],
    // A provider that takes a video by URL takes no task.
    ["extend-video", "seedance-2-5-extend", "veo3.1"],
    ["video-upscale", "topaz", "veo3.1"],
  ])("hands no task to a %s on %s from a %s generation", (targetType, provider, sourceModel) => {
    const target = node("t", targetType, { provider })
    const src = node("s", "generate-video", { provider: sourceModel, kieTaskId: "task-saved" })
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { videoUrl: "https://v.mp4", kieTaskId: "task-123" } },
    }
    for (const e of [edge("s", "t", "video", "video"), edge("s", "t")]) {
      const result = resolveNodeInputs(target, [e], states, [src, target])
      expect(result.videoUrl).toBe("https://v.mp4")
      expect(result.kieTaskId).toBeUndefined()
    }
  })

  // An Extend or Upscale Video node's `kieTaskId` is the task it works ON (its source's,
  // e.g. one an MCP call wrote): never handed on. What it hands on is its OWN run's output
  // task — the run's output in this run, else `outputKieTaskId`, where a run records it —
  // and only to a target that works on that model's task.
  describe("an extension's task", () => {
    const wires = () => [edge("s", "t", "video", "video"), edge("s", "t")]
    const resolveFrom = (src: SimpleNode, target: SimpleNode, output: Record<string, unknown>) =>
      wires().map((e) => resolveNodeInputs(target, [e], { s: { status: "completed", output } }, [src, target]).kieTaskId)

    it("VEO extend → VEO extend: the second gets the FIRST extension's own output task", () => {
      const first = node("s", "extend-video", { provider: "veo-extend", kieTaskId: "orig-veo-task" })
      const second = node("t", "extend-video", { provider: "veo-extend" })
      // It ran in this run: its output's task.
      expect(resolveFrom(first, second, { videoUrl: "https://e.mp4", kieTaskId: "task-ext1" })).toEqual(["task-ext1", "task-ext1"])
      // It ran before (a frozen or skipped node): the output task its run recorded — never the task it holds as input.
      const recorded = node("s", "extend-video", { provider: "veo-extend", kieTaskId: "orig-veo-task", outputKieTaskId: "task-ext1-saved" })
      expect(resolveFrom(recorded, second, { videoUrl: "https://e.mp4" })).toEqual(["task-ext1-saved", "task-ext1-saved"])
      // An extension a VEO upscale and a Runway extension a Runway extend take the same way.
      expect(resolveFrom(first, node("t", "video-upscale", { provider: "veo-1080p" }), { videoUrl: "https://e.mp4", kieTaskId: "task-ext1" })).toEqual(["task-ext1", "task-ext1"])
      expect(resolveFrom(node("s", "extend-video", { provider: "runway-extend" }), node("t", "extend-video", { provider: "runway-extend" }), { videoUrl: "https://e.mp4", kieTaskId: "task-rw-ext" })).toEqual(["task-rw-ext", "task-rw-ext"])
    })

    // A graph saved before extensions recorded their output task apart: a server run wrote an
    // extension's OWN output task into its `kieTaskId`. Read as its output exactly when it
    // differs from what its source hands it; equal to it, it is the task it worked on.
    it("a saved chain: an extension whose kieTaskId an old server run overwrote hands it on; one equal to its source's does not", () => {
      const gen = node("g", "generate-video", { provider: "veo3.1", kieTaskId: "task-gen" })
      const second = node("t", "extend-video", { provider: "veo-extend" })
      const edges = (first: SimpleNode) => [edge("g", first.id, "video", "video"), edge(first.id, "t", "video", "video")]
      const seeded = (first: SimpleNode): Record<string, NodeExecutionState> => ({
        g: { status: "completed", output: { videoUrl: "https://g.mp4" } },
        [first.id]: { status: "completed", output: { videoUrl: "https://e.mp4" } },
      })
      const legacy = node("s", "extend-video", { provider: "veo-extend", kieTaskId: "task-ext1-old" })
      expect(resolveNodeInputs(second, edges(legacy), seeded(legacy), [gen, legacy, second]).kieTaskId).toBe("task-ext1-old")
      // The MCP-mapped case: the task it holds is its source's — the one it extended.
      const mapped = node("s", "extend-video", { provider: "veo-extend", kieTaskId: "task-gen" })
      expect(resolveNodeInputs(second, edges(mapped), seeded(mapped), [gen, mapped, second]).kieTaskId).toBeUndefined()
      // A source that fits but recorded no task: the first's saved task differs from nothing → its old output.
      const bare = node("g", "generate-video", { provider: "veo3.1" })
      expect(resolveNodeInputs(second, edges(legacy), seeded(legacy), [bare, legacy, second]).kieTaskId).toBe("task-ext1-old")
    })

    it("an MCP-mapped extension that holds only its input task hands on nothing", () => {
      for (const provider of ["veo-extend", "grok-extend"]) {
        const first = node("s", "extend-video", { provider, kieTaskId: "orig-task" })
        expect(resolveFrom(first, node("t", "extend-video", { provider }), { videoUrl: "https://e.mp4" }), provider).toEqual([undefined, undefined])
      }
    })

    it("a Grok extension that ran hands a Grok extend nothing (Grok extends only a text- or image-to-video run)", () => {
      const first = node("s", "extend-video", { provider: "grok-extend", kieTaskId: "orig-grok-task", outputKieTaskId: "task-grok-ext" })
      expect(resolveFrom(first, node("t", "extend-video", { provider: "grok-extend" }), { videoUrl: "https://e.mp4", kieTaskId: "task-grok-ext" })).toEqual([undefined, undefined])
    })

    it("an extension of one model hands another model's extend or upscale nothing", () => {
      const veoExt = node("s", "extend-video", { provider: "veo-extend" })
      expect(resolveFrom(veoExt, node("t", "extend-video", { provider: "runway-extend" }), { videoUrl: "https://e.mp4", kieTaskId: "task-ext1" })).toEqual([undefined, undefined])
      expect(resolveFrom(veoExt, node("t", "video-upscale", { provider: "seedance-2-5-hd" }), { videoUrl: "https://e.mp4", kieTaskId: "task-ext1" })).toEqual([undefined, undefined])
    })

    it("an upscale hands on nothing: neither the task it holds nor its own output's", () => {
      const up = node("s", "video-upscale", { provider: "veo-1080p", kieTaskId: "orig-veo-task", outputKieTaskId: "task-up" })
      expect(resolveFrom(up, node("t", "extend-video", { provider: "veo-extend" }), { videoUrl: "https://e.mp4", kieTaskId: "task-up" })).toEqual([undefined, undefined])
    })
  })

  it("an uploaded video wired on the video handle hands on no task", () => {
    const target = node("t", "extend-video")
    const src = node("s", "upload-video", { kieTaskId: "stale" })
    const result = resolveNodeInputs(target, [edge("s", "t", null, "video")], { s: { status: "completed", output: { videoUrl: "https://u.mp4" } } }, [src, target])
    expect(result.videoUrl).toBe("https://u.mp4")
    expect(result.kieTaskId).toBeUndefined()
  })

  it("a frozen Suno source hands over its ACTIVE track's id, not the node-level track 1 (#819)", () => {
    const target = node("t", "suno-extend")
    const src = node("s", "suno-generate", {
      generatedAudioUrl: "https://suno/v1.mp3",
      sunoTrackId: "track-1",
      sunoTaskId: "task-9",
      activeResultIndex: 1,
      generatedResults: [
        { url: "https://suno/v0.mp3", sunoTrackId: "track-1", sunoTaskId: "task-9" },
        { url: "https://suno/v1.mp3", sunoTrackId: "track-2", sunoTaskId: "task-9" },
      ],
    })
    // `s` did not run in this execution: the orchestrator pre-completes it from
    // its saved data (seededFromSavedData(extractSavedNodeOutput)), which carries
    // the audio but no Suno ids — those come from the node data, active result first.
    const states: Record<string, NodeExecutionState> = {
      s: seededFromSavedData({ audioUrl: "https://suno/v1.mp3" }),
    }
    const result = resolveNodeInputs(target, [edge("s", "t")], states, [src, target])
    expect(result.sunoTrackId).toBe("track-2")
    expect(result.sunoTaskId).toBe("task-9")
  })

  it("a Suno source that ran in THIS execution is read from its output (no selection exists yet)", () => {
    const target = node("t", "suno-extend")
    const src = node("s", "suno-generate", { activeResultIndex: 1, generatedResults: [{ url: "old", sunoTrackId: "stale-2" }] })
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://suno.mp3", sunoTrackId: "fresh-1", sunoTaskId: "task-new" } },
    }
    const result = resolveNodeInputs(target, [edge("s", "t")], states, [src, target])
    expect(result.sunoTrackId).toBe("fresh-1")
    expect(result.sunoTaskId).toBe("task-new")
  })

  it("passes sunoTrackId for suno nodes", () => {
    const target = node("t", "suno-extend")
    const src = node("s", "suno-generate")
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://suno.mp3", sunoTrackId: "track-1", sunoTaskId: "task-1" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioUrl).toBe("https://suno.mp3")
    expect(result.sunoTrackId).toBe("track-1")
    expect(result.sunoTaskId).toBe("task-1")
  })

  it("handles list node with edge outputMode 'all'", () => {
    const target = node("t", "generate-image")
    const listNode = node("l", "list", { items: "cat\ndog\nbird" })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", null, null, { outputMode: "all" })]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBe("cat, dog, bird")
  })

  it("handles list node with edge outputMode 'last'", () => {
    const target = node("t", "generate-image")
    const listNode = node("l", "list", { items: "cat\ndog\nbird" })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", null, null, { outputMode: "last" })]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBe("bird")
  })

  it("handles list node with edge outputMode 'item:1'", () => {
    const target = node("t", "generate-image")
    const listNode = node("l", "list", { items: "cat\ndog\nbird" })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", null, null, { outputMode: "item:1" })]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.prompt).toBe("dog")
  })

  it("routes webhook-trigger params by handle type", () => {
    const target = node("t", "generate-image")
    const whNode = node("wh", "webhook-trigger", {
      params: [
        { id: "p1", name: "prompt", type: "text" },
        { id: "p2", name: "image", type: "imageUrl" },
      ],
    })
    const allNodes = [whNode, target]
    const edges = [
      edge("wh", "t", "p1", null),
      edge("wh", "t", "p2", null),
    ]
    const states: Record<string, NodeExecutionState> = {
      wh: {
        status: "completed",
        output: {
          text: "hello",
          imageUrl: "https://img.png",
          paramOutputs: { p1: "hello", p2: "https://img.png" },
        },
      },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    // First param (text) is routed; second param (imageUrl) should be imageUrl
    // Both go through webhook routing logic
    expect(result.prompt).toBe("hello")
    expect(result.imageUrl).toBe("https://img.png")
  })

  it("routes social post node video input", () => {
    const target = node("t", "instagram-post")
    const vid = node("v", "image-to-video")
    const allNodes = [vid, target]
    const edges = [edge("v", "t")]
    const states: Record<string, NodeExecutionState> = {
      v: { status: "completed", output: { videoUrl: "https://vid.mp4" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.videoUrl).toBe("https://vid.mp4")
  })

  it("accumulates mediaItems on instagram-post with action=post-carousel", () => {
    const target = node("t", "instagram-post", { action: "post-carousel" })
    const img1 = node("i1", "generate-image")
    const img2 = node("i2", "generate-image")
    const img3 = node("i3", "generate-image")
    const allNodes = [img1, img2, img3, target]
    const edges = [edge("i1", "t"), edge("i2", "t"), edge("i3", "t")]
    const states: Record<string, NodeExecutionState> = {
      i1: { status: "completed", output: { imageUrl: "https://img.com/1.png" } },
      i2: { status: "completed", output: { imageUrl: "https://img.com/2.png" } },
      i3: { status: "completed", output: { imageUrl: "https://img.com/3.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.mediaItems).toEqual([
      { type: "photo", url: "https://img.com/1.png" },
      { type: "photo", url: "https://img.com/2.png" },
      { type: "photo", url: "https://img.com/3.png" },
    ])
  })

  it("does NOT populate mediaItems on instagram-post with action=post-image (no regression)", () => {
    const target = node("t", "instagram-post", { action: "post-image" })
    const img1 = node("i1", "generate-image")
    const img2 = node("i2", "generate-image")
    const allNodes = [img1, img2, target]
    const edges = [edge("i1", "t"), edge("i2", "t")]
    const states: Record<string, NodeExecutionState> = {
      i1: { status: "completed", output: { imageUrl: "https://img.com/1.png" } },
      i2: { status: "completed", output: { imageUrl: "https://img.com/2.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.mediaItems).toBeUndefined()
    // Still routes single imageUrl (last-wins) for backward compat.
    expect(result.imageUrl).toBeTruthy()
  })

  it("resolves fan-out listResults as prompt text", () => {
    const target = node("t", "generate-image")
    const src = node("s", "split-text")
    const allNodes = [src, target]
    const edges = [edge("s", "t")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { text: "first", splitResults: ["first", "second", "third"], listResults: ["first", "second", "third"] } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    // split-text is a TEXT_SOURCE_TYPE, so output routes to prompt
    expect(result.prompt).toBe("first")
  })

  it("resolves per-iteration prompt from modern list (columns+rows) during fan-out", () => {
    // Regression: Run-from-here on list → generate-image chain used to fail
    // with "Generation failed" because resolveNodeInputs didn't honor list
    // sources during fan-out — only loop sources got column routing.
    const target = node("t", "generate-image")
    const listNode = node("l", "list", {
      columns: [{ id: "c1", handleId: "col_c1", type: "text" }],
      rows: [["prompt a"], ["prompt b"], ["prompt c"]],
    })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", "col_c1", null, { outputMode: "each" })]

    const iter0 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 0)
    const iter1 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 1)
    const iter2 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 2)

    expect(iter0.prompt).toBe("prompt a")
    expect(iter1.prompt).toBe("prompt b")
    expect(iter2.prompt).toBe("prompt c")
  })

  it("resolves per-iteration prompt with range filter (each + rangeFrom/rangeTo)", () => {
    // User scenario: list (5 items) → generate-image with "each 1..4"
    // Each iteration should see the N-th filtered item, not the N-th raw row.
    // If the range filter isn't applied per-iteration, iter 3 would try to
    // read row[3] ("p4") which happens to be the 4th selected item anyway…
    // But let's test with a range that shifts: "2..5" → iter 0 should be p2.
    const target = node("t", "generate-image")
    const listNode = node("l", "list", {
      columns: [{ id: "c1", handleId: "col_c1", type: "text" }],
      rows: [["p1"], ["p2"], ["p3"], ["p4"], ["p5"]],
    })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", "col_c1", null, {
      outputMode: "each",
      rangeFrom: "2",
      rangeTo: "5",
    })]

    const iter0 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 0)
    const iter1 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 1)
    const iter2 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 2)
    const iter3 = resolveNodeInputs(target, edges, {}, allNodes, undefined, 3)

    expect(iter0.prompt).toBe("p2")
    expect(iter1.prompt).toBe("p3")
    expect(iter2.prompt).toBe("p4")
    expect(iter3.prompt).toBe("p5")
  })
})

// ---------------------------------------------------------------------------
// generate-video typed handle routing
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — generate-video typed handle routing", () => {
  it("routes imageReferences edges into resolvedInputs.referenceImageUrls", () => {
    const target = node("t", "generate-video")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "imageReferences")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://ref.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.referenceImageUrls).toEqual(["https://ref.png"])
  })

  it("routes videoReferences edges into resolvedInputs.referenceVideoUrls", () => {
    const target = node("t", "generate-video")
    const src = node("s", "image-to-video")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "videoReferences")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { videoUrl: "https://ref.mp4" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.referenceVideoUrls).toEqual(["https://ref.mp4"])
  })

  it("routes audioReferences edges into resolvedInputs.referenceAudioUrls", () => {
    const target = node("t", "generate-video")
    const src = node("s", "text-to-speech")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "audioReferences")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://ref.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.referenceAudioUrls).toEqual(["https://ref.mp3"])
  })

  it("routes startFrame handle into resolvedInputs.startFrameUrl for generate-video", () => {
    const target = node("t", "generate-video")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "startFrame")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://start.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.startFrameUrl).toBe("https://start.png")
  })

  // Regression: without explicit handle-id routing, the text-source default
  // path lands the upstream text in `resolvedInputs.prompt` (the POSITIVE
  // prompt slot). The handle visually says "Negative" but the text used to
  // end up in the wrong field at execution. The `negative` targetHandle MUST
  // route into `resolvedInputs.negativePrompt` instead, and MUST NOT leak
  // into `resolvedInputs.prompt`.
  it("negative handle on generate-video routes text into resolvedInputs.negativePrompt", () => {
    const target = node("t", "generate-video")
    const src = node("s", "text-prompt", { text: "blurry, low quality" })
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, "negative")]
    const states: Record<string, NodeExecutionState> = {}

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.negativePrompt).toBe("blurry, low quality")
    expect(result.prompt).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// getListInputForNode
// ---------------------------------------------------------------------------

describe("getListInputForNode", () => {
  it("returns list items for upstream list node (legacy items string)", () => {
    const target = node("t", "generate-image")
    const listNode = node("l", "list", { items: "a\nb\nc" })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t")]
    const states: Record<string, NodeExecutionState> = {}

    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toEqual(["a", "b", "c"])
  })

  it("returns list items for upstream list node (modern columns + rows format)", () => {
    // Regression: the orchestrator used to only handle the legacy `items`
    // string format, so Run-from-here couldn't fan out over list nodes
    // built in the modern UI (which store data as columns + rows).
    const target = node("t", "generate-image")
    const listNode = node("l", "list", {
      columns: [{ id: "c1", handleId: "col_c1", type: "text" }],
      rows: [["prompt a"], ["prompt b"], ["prompt c"]],
    })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t")]
    const states: Record<string, NodeExecutionState> = {}

    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toEqual(["prompt a", "prompt b", "prompt c"])
  })

  it("resolves chained connected-mode lists (gen-image → list → list → gen-image)", () => {
    // User scenario: gen-image1 (4 results) → list1 (filter 2) → list2 (filter 1) → gen-image2.
    // Before: resolver couldn't walk the chain — getNodeOutput on list1 returned
    // nothing, fallback collectAncestorRefs grabbed gen-image1's first URL directly,
    // bypassing every filter. Now the recursive resolver traverses list1 → list2
    // and applies each edge's filter.
    const gen1 = node("g1", "generate-image", {})
    const list1 = node("l1", "list", {
      columns: [{ id: "c1", handleId: "col_c1", type: "image-url", connectedSourceId: "g1", connectedSourceHandle: "image" }],
      rows: [[""]],
    })
    const list2 = node("l2", "list", {
      columns: [{ id: "c2", handleId: "col_c2", type: "image-url", connectedSourceId: "l1", connectedSourceHandle: "col_c1" }],
      rows: [[""]],
    })
    const target = node("g2", "generate-image")
    const allNodes = [gen1, list1, list2, target]
    const edges = [
      edge("g1", "l1", "image", "col_c1_in"),
      edge("l1", "l2", "col_c1", "col_c2_in", { outputMode: "all", rangeFrom: "1", rangeTo: "2" }),
      edge("l2", "g2", "col_c2", null, { outputMode: "each", rangeFrom: "2", rangeTo: "2" }),
    ]
    const states: Record<string, NodeExecutionState> = {
      g1: { status: "completed", output: { listResults: ["u1", "u2", "u3", "u4"] } },
    }

    // list2's items after chain: gen1[1..2] = [u1, u2] → list2 filter 2..2 = [u2]
    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toBeUndefined() // length 1, no fan-out

    // resolveNodeInputs in single-execution mode should resolve gen-image2's
    // input to u2 (the single filtered item), not to u1 (ancestor fallback).
    const inputs = resolveNodeInputs(target, edges, states, allNodes)
    expect(inputs.imageUrl ?? inputs.referenceImageUrls?.[0]).toBe("u2")
  })

  it("fan-outs over list in connected mode (upstream split by delimiter)", () => {
    // Regression: the user's list node had columns+rows but rows was just
    // [[""]] — a placeholder. The actual items come from splitting the
    // upstream node's text by the column's splitDelimiter. Backend used to
    // only read node.data.rows and miss the connected source entirely.
    const aiWriter = node("w", "ai-writer", {})
    const listNode = node("l", "list", {
      columns: [{
        id: "c1",
        handleId: "col_c1",
        type: "text",
        splitDelimiter: "***",
        connectedSourceId: "w",
        connectedSourceHandle: "text",
      }],
      rows: [[""]],
    })
    const target = node("t", "generate-image")
    const allNodes = [aiWriter, listNode, target]
    const edges = [
      edge("w", "l", "text", "col_c1_in"),
      edge("l", "t", "col_c1", null, { outputMode: "each" }),
    ]
    const states: Record<string, NodeExecutionState> = {
      w: { status: "completed", output: { text: "alpha\n***\nbeta\n***\ngamma" } },
    }

    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toEqual(["alpha", "beta", "gamma"])
  })

  it("applies range filter on modern list with each + rangeFrom/rangeTo", () => {
    // User scenario: list (5 items) → generate-image with "each 1..4"
    // Run from here returned only 1 result instead of 4.
    const target = node("t", "generate-image")
    const listNode = node("l", "list", {
      columns: [{ id: "c1", handleId: "col_c1", type: "text" }],
      rows: [["p1"], ["p2"], ["p3"], ["p4"], ["p5"]],
    })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", "col_c1", null, {
      outputMode: "each",
      rangeFrom: "1",
      rangeTo: "4",
    })]
    const states: Record<string, NodeExecutionState> = {}

    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toEqual(["p1", "p2", "p3", "p4"])
  })

  it("returns undefined for single-item list", () => {
    const target = node("t", "generate-image")
    const listNode = node("l", "list", { items: "only one" })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t")]

    const result = getListInputForNode(target, edges, {}, allNodes)
    expect(result).toBeUndefined()
  })

  it("returns split-text results from completed state", () => {
    const target = node("t", "generate-image")
    const splitNode = node("sp", "split-text")
    const allNodes = [splitNode, target]
    const edges = [edge("sp", "t")]
    const states: Record<string, NodeExecutionState> = {
      sp: { status: "completed", output: { splitResults: ["x", "y", "z"] } },
    }

    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toEqual(["x", "y", "z"])
  })

  it("returns listResults from any upstream node with fan-out", () => {
    const target = node("t", "generate-image")
    const upstream = node("u", "generate-image")
    const allNodes = [upstream, target]
    const edges = [edge("u", "t", null, null, { outputMode: "each" })]
    const states: Record<string, NodeExecutionState> = {
      u: { status: "completed", output: { listResults: ["r1", "r2", "r3"] } },
    }

    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toEqual(["r1", "r2", "r3"])
  })

  it("returns undefined when upstream has no list data", () => {
    const target = node("t", "generate-image")
    const src = node("s", "text-prompt", { text: "hello" })
    const allNodes = [src, target]
    const edges = [edge("s", "t")]

    const result = getListInputForNode(target, edges, {}, allNodes)
    expect(result).toBeUndefined()
  })

  it("respects outputMode != each — does not fan out", () => {
    const target = node("t", "generate-image")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", null, null, { outputMode: "last" })]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { listResults: ["r1", "r2", "r3"] } },
    }

    // outputMode is "last", not "each", so no fan-out
    const result = getListInputForNode(target, edges, states, allNodes)
    expect(result).toBeUndefined()
  })

  it("resolves list node manual rows as list", () => {
    const target = node("t", "generate-image")
    const listNode = node("l", "list", {
      rows: [["alpha"], ["beta"], ["gamma"]],
      columns: [{ id: "c1", handleId: "col_0" }],
    })
    const allNodes = [listNode, target]
    const edges = [edge("l", "t", "col_0")]

    const result = getListInputForNode(target, edges, {}, allNodes)
    expect(result).toEqual(["alpha", "beta", "gamma"])
  })

  it("returns undefined for no incoming edges", () => {
    const target = node("t", "generate-image")
    const result = getListInputForNode(target, [], {}, [target])
    expect(result).toBeUndefined()
  })
})

describe("selectListItems integration — List tab", () => {
  it("malformed list expression falls back to all items", () => {
    const items = ["a", "b", "c"]
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(
      selectListItems(items, {
        selectorMode: "list",
        listExpression: "1..garbage",
      }),
    ).toEqual(items)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("honors rangeStep", () => {
    const items = ["a", "b", "c", "d", "e"]
    expect(
      selectListItems(items, { rangeStep: 2 }),
    ).toEqual(["a", "c", "e"])
    expect(
      selectListItems(items, { rangeFrom: "last", rangeTo: "1", rangeStep: -1 }),
    ).toEqual(["e", "d", "c", "b", "a"])
  })
})

// ---------------------------------------------------------------------------
// cinematic-avatar reference handles — ref-video / ref-audio / ref-image
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — cinematic-avatar reference handles", () => {
  it("routes a video producer on the ref-video handle to refVideoUrl (not videoUrl)", () => {
    const target = node("t", "cinematic-avatar")
    const src = node("s", "image-to-video")
    const allNodes = [src, target]
    const edges = [edge("s", "t", "video", "ref-video")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { videoUrl: "https://r2/clip.mp4" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.refVideoUrl).toBe("https://r2/clip.mp4")
    expect(result.videoUrl).toBeUndefined()
  })

  it("routes an audio producer on the ref-audio handle to refAudioUrl (not audioUrl)", () => {
    const target = node("t", "cinematic-avatar")
    const src = node("s", "text-to-speech")
    const allNodes = [src, target]
    const edges = [edge("s", "t", "audio", "ref-audio")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://r2/voice.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.refAudioUrl).toBe("https://r2/voice.mp3")
    expect(result.audioUrl).toBeUndefined()
  })

  it("routes an image producer on the ref-image handle to refImageUrl (not imageUrl)", () => {
    const target = node("t", "cinematic-avatar")
    const src = node("s", "generate-image")
    const allNodes = [src, target]
    const edges = [edge("s", "t", "image", "ref-image")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { imageUrl: "https://r2/ref.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.refImageUrl).toBe("https://r2/ref.png")
    expect(result.imageUrl).toBeUndefined()
  })

  it("routes all three reference handles independently in one workflow", () => {
    const target = node("t", "cinematic-avatar")
    const vid = node("v", "image-to-video")
    const aud = node("a", "text-to-speech")
    const img = node("i", "generate-image")
    const allNodes = [vid, aud, img, target]
    const edges = [
      edge("v", "t", "video", "ref-video"),
      edge("a", "t", "audio", "ref-audio"),
      edge("i", "t", "image", "ref-image"),
    ]
    const states: Record<string, NodeExecutionState> = {
      v: { status: "completed", output: { videoUrl: "https://r2/clip.mp4" } },
      a: { status: "completed", output: { audioUrl: "https://r2/voice.mp3" } },
      i: { status: "completed", output: { imageUrl: "https://r2/ref.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.refVideoUrl).toBe("https://r2/clip.mp4")
    expect(result.refAudioUrl).toBe("https://r2/voice.mp3")
    expect(result.refImageUrl).toBe("https://r2/ref.png")
  })

  // ── REGRESSION: the ref-audio interceptor must be gated on cinematic-avatar.
  // generate-music ships its OWN live "ref-audio" handle whose value MUST land
  // in inputs.audioUrl (payload-builder reads referenceAudioUrl ←
  // resolvedInputs.audioUrl, NEVER refAudioUrl). An unconditional ref-audio
  // interceptor (PR #3120) silently diverted it into the cinematic-only
  // refAudioUrl slot and broke the Suno cover/reference-from-wired-audio feature.
  it("routes an audio producer on generate-music's ref-audio handle to audioUrl (NOT refAudioUrl)", () => {
    const target = node("t", "generate-music")
    const src = node("s", "text-to-speech")
    const allNodes = [src, target]
    const edges = [edge("s", "t", "audio", "ref-audio")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://r2/reference.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, allNodes)
    expect(result.audioUrl).toBe("https://r2/reference.mp3")
    expect(result.refAudioUrl).toBeUndefined()
  })
})

describe("Suno id passthrough — one source for the pair (#819 review)", () => {
  it("a fresh output carrying only a track id is not paired with the stored (earlier run's) task id", () => {
    const target = node("t", "suno-add-vocals")
    const src = node("s", "suno-generate", { sunoTrackId: "old-track", sunoTaskId: "old-task" })
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://suno.mp3", sunoTrackId: "fresh-track" } },
    }
    const result = resolveNodeInputs(target, [edge("s", "t")], states, [src, target])
    expect(result.sunoTrackId).toBe("fresh-track")
    expect(result.sunoTaskId).toBeUndefined()
  })

  it("a suno-separate source is not a Suno-track source — its ids are not passed on (one set with the canvas)", () => {
    const target = node("t", "suno-add-vocals")
    const src = node("s", "suno-separate", { sunoTaskId: "sep-task" })
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://stem.mp3", sunoTaskId: "sep-task" } },
    }
    const result = resolveNodeInputs(target, [edge("s", "t")], states, [src, target])
    expect(result.sunoTaskId).toBeUndefined()
  })

  it("into Suno Convert to WAV, a separation's stem hands on the separation's task and that stem's id (decided 2026-11-17)", () => {
    const target = node("t", "suno-convert-wav")
    const src = node("s", "suno-separate")
    const output = {
      audioUrl: "https://stem-v.mp3", vocalUrl: "https://stem-v.mp3", instrumentalUrl: "https://stem-i.mp3",
      sunoTaskId: "sep-task", sunoStemIds: { vocalUrl: "id-v", instrumentalUrl: "id-i" },
    }
    const states: Record<string, NodeExecutionState> = { s: { status: "completed", output } }
    const viaInstrumental = resolveNodeInputs(target, [{ ...edge("s", "t"), sourceHandle: "instrumental" }], states, [src, target])
    expect(viaInstrumental.sunoTaskId).toBe("sep-task")
    expect(viaInstrumental.sunoTrackId).toBe("id-i")
    expect(viaInstrumental.sunoStemUnavailable).toBeUndefined()
    // A wire with no handle: the separation's main stem.
    expect(resolveNodeInputs(target, [edge("s", "t")], states, [src, target]).sunoTrackId).toBe("id-v")
    // A Demucs run has no Suno stems: nothing to hand on, and the payload is told why (it refuses the run before any hold).
    const demucs = { s: { status: "completed" as const, output: { audioUrl: "https://stem-v.mp3", vocalUrl: "https://stem-v.mp3", engineUsed: "demucs" } } }
    const fromDemucs = resolveNodeInputs(target, [{ ...edge("s", "t"), sourceHandle: "vocals" }], demucs, [src, target])
    expect(fromDemucs.sunoTrackId).toBeUndefined()
    expect(fromDemucs.sunoStemUnavailable).toBe("demucs")
    // A separation that kept no stem ids (saved before they were kept, or delivered by a connected cloud).
    const idless = { s: { status: "completed" as const, output: { ...output, sunoStemIds: undefined } } }
    expect(resolveNodeInputs(target, [{ ...edge("s", "t"), sourceHandle: "vocals" }], idless, [src, target]).sunoStemUnavailable).toBe("no-ids")
    // This run's Demucs result never borrows the ids an earlier Suno run saved on the node.
    const stale = node("s", "suno-separate", { ...output })
    expect(resolveNodeInputs(target, [{ ...edge("s", "t"), sourceHandle: "vocals" }], demucs, [stale, target]).sunoTaskId).toBeUndefined()
  })
})

describe("resolveNodeInputs — wired parameter pickers beside a wired text-prompt", () => {
  // The orchestrator seeds EVERY parameter picker with its prompt hint as a
  // completed state (`orchestrator-worker.ts`: `output: { text: hint }`), so a
  // picker's output is non-empty by design on every server-side run. The
  // resolver must still skip the picker's edge — its hint is appended by the
  // payload-builder's `collectCinematographyHints` from the `look` handle —
  // and never let it reach `routeOutput`'s `inputs.prompt = output` fallback.
  // Edge order matters for the defect (last edge wins): the text-prompt edge
  // is deliberately first so a regression overwrites the user's prompt.
  it("a wired picker must not overwrite the wired text-prompt", () => {
    const target = node("t", "generate-image", { prompt: "" })
    const text = node("txt", "text-prompt", { text: "a knight riding a horse" })
    const lens = node("lens", "lens", { lens: "cooke-s4" })
    const edges = [edge("txt", "t", "prompt", "prompt"), edge("lens", "t", "out", "look")]
    // orchestrator-worker.ts seeds PARAMETER nodes with their prompt hint as output
    const states: Record<string, NodeExecutionState> = {
      txt: { status: "completed", output: { text: "a knight riding a horse" } },
      lens: { status: "completed", output: { text: "shot on a Cooke S4 cinema prime" } },
    }
    expect(resolveNodeInputs(target, edges, states, [text, lens, target]).prompt).toBe("a knight riding a horse")
  })
})

// ---------------------------------------------------------------------------
// video-to-video — the SAME canonical reference handles, no node-type gate.
// The Seedance EDIT lane needs `referenceImageUrls` / `referenceAudioUrls` on a
// video-to-video target; REFERENCE_HANDLE_MAP routing is keyed by targetHandle
// only, so this is already true. Pinned here so a future node-type gate on that
// branch can't silently strip the Seedance lane's references. FE twin:
// frontend/.../__tests__/node-input-resolver.test.ts.
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — video-to-video reference handles", () => {
  it("routes imageReferences edges into referenceImageUrls (in edge order)", () => {
    const target = node("t", "video-to-video")
    const a = node("s1", "generate-image")
    const b = node("s2", "upload-image")
    const edges = [edge("s1", "t", null, "imageReferences"), edge("s2", "t", null, "imageReferences")]
    const states: Record<string, NodeExecutionState> = {
      s1: { status: "completed", output: { imageUrl: "https://a.png" } },
      s2: { status: "completed", output: { imageUrl: "https://b.png" } },
    }

    const result = resolveNodeInputs(target, edges, states, [a, b, target])
    expect(result.referenceImageUrls).toEqual(["https://a.png", "https://b.png"])
  })

  it("routes audioReferences edges into referenceAudioUrls", () => {
    const target = node("t", "video-to-video")
    const src = node("s", "text-to-speech")
    const edges = [edge("s", "t", null, "audioReferences")]
    const states: Record<string, NodeExecutionState> = {
      s: { status: "completed", output: { audioUrl: "https://ref.mp3" } },
    }

    const result = resolveNodeInputs(target, edges, states, [src, target])
    expect(result.referenceAudioUrls).toEqual(["https://ref.mp3"])
  })

  describe("social post nodes: a text wire that is ONE media link carries the medium", () => {
    // A publisher reads an article's stored cover through Extract Field — a
    // text-shaped source, whose value lands on `prompt` (the node executor
    // reads a social post's caption as `caption ?? prompt`). The whole value
    // being a single image/video LINK — a path ending in a file name the
    // platforms post — means "post this picture", not "write this link as the
    // caption" (decided 2026-10-08). What counts as one media link and which
    // sources are text-shaped is @nodaro/shared's (`loneMediaUrlKind`,
    // `isLoneMediaLinkSource`), the same rule the editor's resolver runs.
    const SOCIAL_TYPES = ["telegram-post", "x-post", "instagram-post", "facebook-post", "linkedin-post", "tiktok-post", "youtube-upload", "publish-social"]
    const textStates = (text: string): Record<string, NodeExecutionState> => ({
      s: { status: "completed", output: { extractedText: text, text, listResults: [text] } },
    })
    const resolve = (sourceType: string, text: string, targetType = "telegram-post", data: Record<string, unknown> = {}) => {
      const target = node("t", targetType, data)
      const src = node("s", sourceType)
      const handle = sourceType === "extract-field" ? "text" : null
      return resolveNodeInputs(target, [edge("s", "t", handle, "in")], textStates(text), [src, target])
    }

    it("a lone image link from Extract Field lands as the photo, not the caption — on every social post type", () => {
      const url = " https://cdn4.telesco.pe/file/abc.jpg?token=xyz "
      for (const type of SOCIAL_TYPES) {
        const result = resolve("extract-field", url, type)
        expect(result.imageUrl, type).toBe(url.trim())
        expect(result.prompt, type).toBeUndefined()
      }
    })

    it("a lone video link lands as the video", () => {
      const url = "https://cdn4.telesco.pe/file/clip.mp4?poster=x.jpg"
      const result = resolve("extract-field", url)
      expect(result.videoUrl).toBe(url)
      expect(result.prompt).toBeUndefined()
    })

    it("the sources that reach the social fallback follow the same rule", () => {
      // JSON Process, Selector and Filter List have no text branch of their
      // own on the server; before the shared pre-pass their link became the
      // caption while the editor posted a picture. They are list sources, so
      // the social node is a fan-out row (index 0 here, as the worker resolves it).
      const url = "https://media.nodaro.ai/images/9b1c.png"
      for (const sourceType of ["json-process", "selector", "filter-list"]) {
        const target = node("t", "telegram-post")
        const src = node("s", sourceType)
        const states: Record<string, NodeExecutionState> = { s: { status: "completed", output: { text: url, listResults: [url], processedResult: url } } }
        const result = resolveNodeInputs(target, [edge("s", "t", null, "in")], states, [src, target], undefined, 0)
        expect(result.imageUrl, sourceType).toBe(url)
        expect(result.caption, sourceType).toBeUndefined()
        expect(result.prompt, sourceType).toBeUndefined()
      }
    })

    it("a lone media link into a NON-social consumer is still its text", () => {
      const target = node("t", "llm-chat")
      const src = node("s", "extract-field")
      const url = "https://cdn4.telesco.pe/file/abc.jpg"
      const result = resolveNodeInputs(target, [edge("s", "t", "text", "prompt")], textStates(url), [src, target])
      expect(result.prompt).toBe(url)
      expect(result.imageUrl).toBeUndefined()
    })

    it("a sentence with a link, a page link, a host that merely looks like a file name, and a format no platform posts stay the caption", () => {
      for (const text of [
        "Seedance 2 is out https://example.com/demo.png",
        "https://example.com/demo.png looks amazing",
        "https://t.me/somechannel/123",
        "https://www.movistar.es/news/ai",
        "https://site.com/page?img=a.png",
        "https://cdn.example/images/cover.avif",
        "Just the news.",
      ]) {
        const result = resolve("extract-field", text)
        expect(result.prompt, text).toBe(text)
        expect(result.imageUrl, text).toBeUndefined()
        expect(result.videoUrl, text).toBeUndefined()
      }
    })

    it("a text-only action keeps the link as its text", () => {
      const url = "https://media.nodaro.ai/images/9b1c.png"
      const result = resolve("extract-field", url, "linkedin-post", { action: "post-text" })
      expect(result.prompt).toBe(url)
      expect(result.imageUrl).toBeUndefined()
    })

    it("an entity's picture keeps its own routing (the rule is for text-shaped sources only)", () => {
      const url = "https://media.nodaro.ai/images/maya.png"
      const target = node("t", "telegram-post")
      const src = node("s", "character", { imageUrl: url })
      const states: Record<string, NodeExecutionState> = { s: { status: "completed", output: { imageUrl: url, text: url } } }
      const result = resolveNodeInputs(target, [edge("s", "t", "characterRef", "in")], states, [src, target])
      expect(result.imageUrl).toBeUndefined()
      expect(result.referenceImageUrls).toEqual([url])
    })

    it("a real image wire is never displaced by a text-derived link, whichever comes first", () => {
      const real = "https://media.nodaro.ai/images/real.png"
      const other = "https://media.nodaro.ai/images/other.png"
      const target = node("t", "telegram-post")
      const img = node("i", "upload-image", { url: real })
      const src = node("s", "extract-field")
      const states: Record<string, NodeExecutionState> = {
        s: { status: "completed", output: { extractedText: other, text: other } },
      }
      for (const edges of [
        [edge("i", "t", "image", "in"), edge("s", "t", "text", "in")],
        [edge("s", "t", "text", "in"), edge("i", "t", "image", "in")],
      ]) {
        const result = resolveNodeInputs(target, edges, states, [img, src, target])
        expect(result.imageUrl).toBe(real)
      }
    })
  })
})

describe("a text that a List behind it fills, one item a run", () => {
  const runs = (text: string, rows: readonly string[]) => {
    const list = node("Names", "list", { columns: [{ handleId: "c", name: "Name", type: "text" }], rows: rows.map((row) => [row]) })
    const words = node("w", "text-prompt", { text })
    const target = node("t", "generate-image")
    return getListFanOutForNode(target, [edge("Names", "w", "c", "in"), edge("w", "t", "text", "prompt")], {}, [list, words, target])?.items
  }

  it("is made once for each", () => {
    expect(runs("a photo of {Names}", ["Noa", "Dan"])).toEqual(["a photo of Noa", "a photo of Dan"])
  })

  it("reads the nodes behind it once, however many rows the List has", () => {
    const [rows, behind] = [500, 200]
    let reads = 0
    const list = node("Names", "list", { columns: [{ handleId: "c", name: "Name", type: "text" }], rows: Array.from({ length: rows }, (_, i) => [`name ${i}`]) })
    const texts = Array.from({ length: behind }, (_, i) => {
      const text = node(`t${i}`, "text-prompt", { text: "a fox" })
      return Object.defineProperty(text, "data", { get: () => (reads++, { label: `T${i}`, text: "a fox" }) })
    })
    const words = node("w", "text-prompt", { text: "{Names} and {T3}" })
    const target = node("t", "generate-image")
    const wires = [edge("Names", "w", "c", "in"), ...texts.map(({ id }, i) => edge(id, i === 0 ? "w" : `t${i - 1}`, "text", "in")), edge("w", "t", "text", "prompt")]
    const items = getListFanOutForNode(target, wires, {}, [list, ...texts, words, target])?.items
    expect(items).toHaveLength(rows)
    expect(items?.at(-1)).toBe("name 499 and a fox")
    expect(reads).toBeLessThan(10 * behind)
  })

  /** A Text that holds one name `times` times, of `behind` nodes that say nothing: how often a wire of theirs is looked at. */
  const looksAtNothing = (rows: number, times: number, behind: number): number => {
    let looks = 0
    const list = node("Names", "list", { columns: [{ handleId: "c", name: "Name", type: "text" }], rows: Array.from({ length: rows }, (_, i) => [`name ${i}`]) })
    const silent = Array.from({ length: behind }, (_, i) => node(`s${i}`, "text-prompt", { label: "Story", text: "" }))
    const words = node("w", "text-prompt", { text: `{Names}${" {Story}".repeat(times)}` })
    const target = node("t", "generate-image")
    const wires = [
      edge("Names", "w", "c", "in"),
      ...silent.map(({ id }) => Object.defineProperty(edge(id, "w", "text", "in"), "data", { get: () => { looks++; return undefined } })),
      edge("w", "t", "text", "prompt"),
    ]
    expect(getListFanOutForNode(target, wires, {}, [list, ...silent, words, target])?.items).toHaveLength(rows)
    return looks
  }

  it("reads a name that stands for nothing once a row, however often the Text holds it", () => {
    expect(looksAtNothing(5, 1_000, 10)).toBe(looksAtNothing(5, 1, 10))
  })

  it("is refused when its rows lead to too many nodes of one name", () => {
    expect(() => looksAtNothing(20_000, 1, 1_000)).toThrow(/too long together/)
  })

  it("is refused when the rows name the List again and again, before the memory runs out", () => {
    const again = "{Names} ".repeat(9)
    expect(() => runs("{Names}", Array.from({ length: 200 }, () => again))).toThrow(/too long together/)
  })
})
