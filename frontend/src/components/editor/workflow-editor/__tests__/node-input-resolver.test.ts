import { describe, it, expect, vi } from "vitest"
import { selectListItems } from "@nodaro/shared/workflow"
import { VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: vi.fn(() => ({ characterDefinitions: [], nodes: [], edges: [] })),
    setState: vi.fn(),
  },
}))

vi.mock("@/lib/prompt-builder", () => ({
  buildScenePrompt: vi.fn(() => "mock scene prompt"),
}))

import { resolveNodeInputs, resolveEdgeValuesForTableColumn, extractNodeOutputAsList, getListInputForNode, resolveLoopColumnValues, VIDEO_OUTPUT_NODE_TYPES } from "../node-input-resolver"
import type { SceneNodeType, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { workflowNode as makeNode, workflowEdge as makeEdge } from "@/test-utils/typed-mocks"

// ---------------------------------------------------------------------------
// A script's scenes, by the range or the list its wire picks
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — the scenes a wire picks of a script", () => {
  const scenes = [1, 2, 3].map((n) => ({ imagePrompt: `scene ${n}`, generatedImages: [{ url: `https://cdn.example/${n}.png` }] }))
  const script = makeNode("script", "generate-script", { generatedScript: { scenes } })
  const target = makeNode("gi", "generate-image")
  const wire = (data: Record<string, unknown>) => [makeEdge("script", "gi", { sourceHandle: "images", targetHandle: "prompt", data })]

  it("one scene picked: one run, of that scene and its picture", () => {
    for (const pick of [{ rangeFrom: "2", rangeTo: "2" }, { selectorMode: "list", listExpression: "2" }]) {
      expect(getListInputForNode(target, [script, target], wire(pick))).toBeUndefined()
      expect(resolveNodeInputs(target, [script, target], wire(pick))).toMatchObject({ prompt: "scene 2", referenceImageUrls: ["https://cdn.example/2.png"] })
    }
  })

  it("two scenes picked: a run each", () => {
    expect(getListInputForNode(target, [script, target], wire({ rangeFrom: "2", rangeTo: "3" }))).toEqual(["scene 2", "scene 3"])
  })

  it("a pick that names none hands on nothing", () => {
    expect(resolveNodeInputs(target, [script, target], wire({ rangeFrom: "3", rangeTo: "1" })).prompt).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// resolveNodeInputs
// ---------------------------------------------------------------------------

// A generation's task rides with its video only to a node that works on that
// model's task (Extend Video on VEO / Runway / Grok, Upscale Video on VEO or
// Seedance 2.5 HD) — the server's rule (input-resolver.ts) too. An Extend or
// Upscale Video node's own `kieTaskId` is the task it works ON: never handed on.
describe("resolveNodeInputs — the upstream task", () => {
  const clip = "http://clip.mp4"
  const inputsOf = (src: WorkflowNode, target: WorkflowNode) => resolveNodeInputs(target, [src, target], [makeEdge(src.id, target.id)])

  it("hands a generation's task to the node that works on that model's task", () => {
    expect(inputsOf(makeNode("g", "generate-video", { provider: "grok-i2v", generatedVideoUrl: clip, kieTaskId: "task-grok" }), makeNode("x", "extend-video", { provider: "grok-extend" })).kieTaskId).toBe("task-grok")
    expect(inputsOf(makeNode("g", "image-to-video", { provider: "veo3.1", generatedVideoUrl: clip, kieTaskId: "task-veo" }), makeNode("u", "video-upscale", { provider: "veo-1080p" })).kieTaskId).toBe("task-veo")
  })

  it("hands nothing to a node that works on another model's task", () => {
    expect(inputsOf(makeNode("g", "generate-video", { provider: "kling-3.0", generatedVideoUrl: clip, kieTaskId: "task-kling" }), makeNode("u", "video-upscale", { provider: "veo-1080p" })).kieTaskId).toBeUndefined()
    expect(inputsOf(makeNode("g", "generate-video", { provider: "veo3.1", generatedVideoUrl: clip, kieTaskId: "task-veo" }), makeNode("x", "extend-video", { provider: "grok-extend" })).kieTaskId).toBeUndefined()
  })

  it("an extension or an upscale never hands on the source task it holds", () => {
    const target = makeNode("x2", "extend-video", { provider: "grok-extend" })
    expect(inputsOf(makeNode("x1", "extend-video", { provider: "grok-extend", generatedVideoUrl: clip, kieTaskId: "orig-grok-task" }), target).kieTaskId).toBeUndefined()
    expect(inputsOf(makeNode("u", "video-upscale", { provider: "veo-1080p", generatedVideoUrl: clip, kieTaskId: "orig-veo-task" }), makeNode("x", "extend-video", { provider: "veo-extend" })).kieTaskId).toBeUndefined()
  })

  it("a saved chain: an extension whose kieTaskId an old server run overwrote hands it on; one equal to its source's does not", () => {
    const gen = makeNode("g", "generate-video", { provider: "veo3.1", generatedVideoUrl: clip, kieTaskId: "task-gen" })
    const target = makeNode("x2", "extend-video", { provider: "veo-extend" })
    const edges = [makeEdge("g", "x1"), makeEdge("x1", "x2")]
    const legacy = makeNode("x1", "extend-video", { provider: "veo-extend", generatedVideoUrl: clip, kieTaskId: "task-ext1-old" })
    expect(resolveNodeInputs(target, [gen, legacy, target], edges).kieTaskId).toBe("task-ext1-old")
    const mapped = makeNode("x1", "extend-video", { provider: "veo-extend", generatedVideoUrl: clip, kieTaskId: "task-gen" })
    expect(resolveNodeInputs(target, [gen, mapped, target], edges).kieTaskId).toBeUndefined()
  })

  it("a VEO extension hands a VEO extend its OWN run's output task; a Grok extension hands a Grok extend nothing", () => {
    expect(inputsOf(makeNode("x1", "extend-video", { provider: "veo-extend", generatedVideoUrl: clip, kieTaskId: "orig-veo-task", outputKieTaskId: "task-ext1" }), makeNode("x2", "extend-video", { provider: "veo-extend" })).kieTaskId).toBe("task-ext1")
    expect(inputsOf(makeNode("x1", "extend-video", { provider: "grok-extend", generatedVideoUrl: clip, outputKieTaskId: "task-grok-ext" }), makeNode("x2", "extend-video", { provider: "grok-extend" })).kieTaskId).toBeUndefined()
  })
})

describe("resolveNodeInputs", () => {
  it("resolves text-prompt source as prompt input", () => {
    const textNode = makeNode("t1", "text-prompt", { text: "hello" })
    const target = makeNode("t2", "generate-image")
    const edges = [makeEdge("t1", "t2")]

    const inputs = resolveNodeInputs(target, [textNode, target], edges)
    expect(inputs.prompt).toBe("hello")
  })

  it("resolves upload-image as referenceImageUrls for generate-image target", () => {
    const uploadNode = makeNode("u1", "upload-image", { url: "http://img.png" })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("u1", "t1")]

    const inputs = resolveNodeInputs(target, [uploadNode, target], edges)
    expect(inputs.referenceImageUrls).toContain("http://img.png")
  })

  it("resolves upload-image as imageUrl for image-to-video target", () => {
    const uploadNode = makeNode("u1", "upload-image", { url: "http://img.png" })
    const target = makeNode("t1", "image-to-video")
    const edges = [makeEdge("u1", "t1")]

    const inputs = resolveNodeInputs(target, [uploadNode, target], edges)
    expect(inputs.imageUrl).toBe("http://img.png")
  })

  it("resolves upload-image as imageUrl for generate-video target (unified node)", () => {
    const uploadNode = makeNode("u1", "upload-image", { url: "http://img.png" })
    const target = makeNode("t1", "generate-video")
    const edges = [makeEdge("u1", "t1")]

    const inputs = resolveNodeInputs(target, [uploadNode, target], edges)
    expect(inputs.imageUrl).toBe("http://img.png")
  })

  it("resolves character node as referenceImageUrls", () => {
    const charNode = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("c1", "t1")]

    const inputs = resolveNodeInputs(target, [charNode, target], edges)
    expect(inputs.referenceImageUrls).toContain("http://char.png")
  })

  it("character 'image' handle is a PLAIN image — provides the portrait but no identity", () => {
    const char = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
      characterDbId: "db-1",
      injectIdentityInPrompts: true, // even with injection ON, the image handle stays plain
    })
    const target = makeNode("t1", "generate-image")
    const edges = [{ id: "c1->t1", source: "c1", target: "t1", sourceHandle: "image" }]

    const inputs = resolveNodeInputs(target, [char, target], edges)
    expect(inputs.referenceImageUrls).toContain("http://char.png") // the image still flows
    expect(inputs.attachToCharacterId).toBeUndefined() // no identity attach
    expect(inputs.injectCharacterContext).toBeUndefined() // no identity injection
  })

  it("character 'characterRef' handle still carries identity (regression)", () => {
    const char = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
      characterDbId: "db-1",
      injectIdentityInPrompts: true,
    })
    const target = makeNode("t1", "generate-image")
    const edges = [{ id: "c1->t1", source: "c1", target: "t1", sourceHandle: "characterRef" }]

    const inputs = resolveNodeInputs(target, [char, target], edges)
    expect(inputs.attachToCharacterId).toBe("db-1")
    expect(inputs.injectCharacterContext).toBe(true)
  })

  // Identity injection (inject canonical_description into the prompt) and the
  // reference-video auto-attach (save the clip back to the character) are
  // SEPARATE opt-ins. The resolver carries `attachToCharacterId` whenever a
  // Character with a DB id is wired in (so the attach can use it); it only sets
  // `injectCharacterContext` when the Character's injectIdentityInPrompts is on.
  it("sets attachToCharacterId WITHOUT injectCharacterContext when identity injection is off", () => {
    const char = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
      characterDbId: "db-1",
      injectIdentityInPrompts: false,
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [makeEdge("c1", "t1")]

    const inputs = resolveNodeInputs(target, [char, target], edges)
    expect(inputs.attachToCharacterId).toBe("db-1")
    expect(inputs.injectCharacterContext).toBeUndefined()
  })

  it("sets BOTH attachToCharacterId and injectCharacterContext when identity injection is on", () => {
    const char = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
      characterDbId: "db-1",
      injectIdentityInPrompts: true,
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [makeEdge("c1", "t1")]

    const inputs = resolveNodeInputs(target, [char, target], edges)
    expect(inputs.attachToCharacterId).toBe("db-1")
    expect(inputs.injectCharacterContext).toBe(true)
  })

  it("does NOT set attachToCharacterId when the Character has no characterDbId", () => {
    const char = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
      injectIdentityInPrompts: true,
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [makeEdge("c1", "t1")]

    const inputs = resolveNodeInputs(target, [char, target], edges)
    expect(inputs.attachToCharacterId).toBeUndefined()
    expect(inputs.injectCharacterContext).toBeUndefined()
  })

  it("resolves face node as referenceImageUrls", () => {
    const faceNode = makeNode("f1", "face", {
      sourceImageUrl: "http://face.png",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("f1", "t1")]

    const inputs = resolveNodeInputs(target, [faceNode, target], edges)
    expect(inputs.referenceImageUrls).toContain("http://face.png")
  })

  it("resolves location node sourceImageUrl into referenceImageUrls (no field mapping)", () => {
    const locNode = makeNode("loc1", "location", {
      sourceImageUrl: "http://loc-main.png",
      lighting: [{ name: "noon", url: "http://noon.png" }],
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("loc1", "t1")]

    const inputs = resolveNodeInputs(target, [locNode, target], edges)
    expect(inputs.referenceImageUrls).toEqual(["http://loc-main.png"])
  })

  it("resolves location node bucket[idx] field mapping into referenceImageUrls", () => {
    const locNode = makeNode("loc1", "location", {
      sourceImageUrl: "http://loc-main.png",
      lighting: [
        { name: "noon", url: "http://noon.png" },
        { name: "dusk", url: "http://dusk.png" },
      ],
    })
    const target = makeNode("t1", "generate-image", {
      fieldMappings: { locationRef: "lighting[1]" },
    })
    const edges = [makeEdge("loc1", "t1")]

    const inputs = resolveNodeInputs(target, [locNode, target], edges)
    expect(inputs.referenceImageUrls).toEqual(["http://dusk.png"])
  })

  // Phase 1 (entity-studios-parity §3): the location `image` source handle is a
  // PLAIN portrait — it routes the canonical image as a plain reference and
  // IGNORES the locationRef variant field-mapping (which is identity-only).
  it("location `image` handle → plain portrait ref, ignoring the locationRef bucket field-mapping", () => {
    const locNode = makeNode("loc1", "location", {
      sourceImageUrl: "http://loc-main.png",
      lighting: [
        { name: "noon", url: "http://noon.png" },
        { name: "dusk", url: "http://dusk.png" },
      ],
    })
    const target = makeNode("t1", "generate-image", {
      // Same field-mapping as the identity test above — but the plain `image`
      // handle must NOT honor it (no variant injection from the image handle).
      fieldMappings: { locationRef: "lighting[1]" },
    })
    // Wire via the plain `image` source handle, NOT the identity locationRef.
    const edges = [{ id: "loc1->t1", source: "loc1", target: "t1", sourceHandle: "image" }]

    const inputs = resolveNodeInputs(target, [locNode, target], edges)
    // Canonical portrait, NOT the dusk variant the locationRef mapping would pick.
    expect(inputs.referenceImageUrls).toEqual(["http://loc-main.png"])
    expect(inputs.referenceImageUrls).not.toContain("http://dusk.png")
  })

  it("resolves multiple upload-video sources into videoUrls for combine-videos", () => {
    const vid1 = makeNode("v1", "upload-video", { url: "http://v1.mp4" })
    const vid2 = makeNode("v2", "upload-video", { url: "http://v2.mp4" })
    const target = makeNode("t1", "combine-videos")
    const edges = [makeEdge("v1", "t1"), makeEdge("v2", "t1")]

    const inputs = resolveNodeInputs(target, [vid1, vid2, target], edges)
    expect(inputs.videoUrls).toContain("http://v1.mp4")
    expect(inputs.videoUrls).toContain("http://v2.mp4")
    expect(inputs.videoUrls).toHaveLength(2)
  })

  it("resolves upload-video as videoUrl for non-combine targets", () => {
    const vid = makeNode("v1", "upload-video", { url: "http://v1.mp4" })
    const target = makeNode("t1", "image-to-video")
    const edges = [makeEdge("v1", "t1")]

    const inputs = resolveNodeInputs(target, [vid, target], edges)
    expect(inputs.videoUrl).toBe("http://v1.mp4")
  })

  it("resolves upload-video as videoUrl for generate-video target (unified node)", () => {
    const vid = makeNode("v1", "upload-video", { url: "http://gv-src.mp4" })
    const target = makeNode("t1", "generate-video")
    const edges = [makeEdge("v1", "t1")]

    const inputs = resolveNodeInputs(target, [vid, target], edges)
    expect(inputs.videoUrl).toBe("http://gv-src.mp4")
  })

  it("resolves text-to-speech as audioSources for merge-video-audio", () => {
    const ttsNode = makeNode("tts", "text-to-speech", {
      generatedResults: [
        { url: "http://audio.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "merge-video-audio")
    const edges = [makeEdge("tts", "t1")]

    const inputs = resolveNodeInputs(target, [ttsNode, target], edges)
    expect(inputs.audioSources).toBeDefined()
    expect(inputs.audioSources).toHaveLength(1)
    expect(inputs.audioSources![0].url).toBe("http://audio.mp3")
  })

  it("accumulates multiple audio sources into audioUrls for mix-audio", () => {
    const audio1 = makeNode("a1", "text-to-speech", {
      generatedResults: [
        { url: "http://audio1.mp3", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const audio2 = makeNode("a2", "upload-audio", {
      r2Url: "http://audio2.mp3",
    })
    const target = makeNode("t1", "mix-audio")
    const edges = [makeEdge("a1", "t1"), makeEdge("a2", "t1")]

    const inputs = resolveNodeInputs(
      target,
      [audio1, audio2, target],
      edges,
    )
    expect(inputs.audioUrls).toBeDefined()
    expect(inputs.audioUrls).toContain("http://audio1.mp3")
    expect(inputs.audioUrls).toContain("http://audio2.mp3")
    expect(inputs.audioUrls).toHaveLength(2)
  })

  it("a video render wired into Mix Audio is a track (parity with the backend)", () => {
    const cut = makeNode("cut", "apply-edl", { label: "Cut", output: "video", generatedVideoUrl: "https://r2/cut.mp4", fieldMappings: {} })
    const bed = makeNode("bed", "upload-audio", { label: "Bed", url: "https://r2/bed.mp3", assetId: "", fieldMappings: {} })
    const mix = makeNode("mix", "mix-audio", { label: "Mix", trackCount: 2, trackVolumes: {}, fieldMappings: {} })
    const edges = [
      { id: "e1", source: "cut", target: "mix", sourceHandle: "media", targetHandle: "in" },
      { id: "e2", source: "bed", target: "mix", sourceHandle: "audio", targetHandle: "in" },
    ]
    const inputs = resolveNodeInputs(mix, [cut, bed, mix], edges)
    expect(inputs.audioUrlsWithSourceIds).toEqual([
      { nodeId: "cut", url: "https://r2/cut.mp4" },
      { nodeId: "bed", url: "https://r2/bed.mp3" },
    ])
    expect(inputs.videoUrl).toBeUndefined()
  })

  it.each<SceneNodeType>(["voice-changer", "voice-changer-pro", "dubbing"])(
    "a %s video wired into Mix Audio is a track (parity with the backend), and still the video of a Merge",
    (type) => {
      const vc = makeNode("vc", type, { label: "VC", generatedVideoUrl: "https://r2/vc.mp4", generatedAudioUrl: "https://r2/vc.mp3", fieldMappings: {} })
      const bed = makeNode("bed", "upload-audio", { label: "Bed", url: "https://r2/bed.mp3", assetId: "", fieldMappings: {} })
      const mix = makeNode("mix", "mix-audio", { label: "Mix", trackCount: 2, trackVolumes: {}, fieldMappings: {} })
      const edges = [
        { id: "e1", source: "vc", target: "mix", sourceHandle: "video", targetHandle: "in" },
        { id: "e2", source: "bed", target: "mix", sourceHandle: "audio", targetHandle: "in" },
      ]
      const inputs = resolveNodeInputs(mix, [vc, bed, mix], edges)
      expect(inputs.audioUrlsWithSourceIds).toEqual([
        { nodeId: "vc", url: "https://r2/vc.mp4" },
        { nodeId: "bed", url: "https://r2/bed.mp3" },
      ])
      expect(inputs.videoUrl).toBeUndefined()
      const merge = makeNode("merge", "merge-video-audio", { label: "Merge", fieldMappings: {} })
      const m = resolveNodeInputs(merge, [vc, merge], [{ id: "e3", source: "vc", target: "merge", sourceHandle: "video", targetHandle: "video" }])
      expect(m.videoUrl).toBe("https://r2/vc.mp4")
    },
  )

  it("an uploaded video wired into Mix Audio is a track (parity with the backend)", () => {
    const rec = makeNode("rec", "upload-video", { label: "Rec", url: "https://r2/rec.mp4", assetId: "", fieldMappings: {} })
    const bed = makeNode("bed", "upload-audio", { label: "Bed", url: "https://r2/bed.mp3", assetId: "", fieldMappings: {} })
    const mix = makeNode("mix", "mix-audio", { label: "Mix", trackCount: 2, trackVolumes: {}, fieldMappings: {} })
    const edges = [
      { id: "e1", source: "rec", target: "mix", sourceHandle: "video", targetHandle: "in" },
      { id: "e2", source: "bed", target: "mix", sourceHandle: "audio", targetHandle: "in" },
    ]
    const inputs = resolveNodeInputs(mix, [rec, bed, mix], edges)
    expect(inputs.audioUrlsWithSourceIds).toEqual([
      { nodeId: "rec", url: "https://r2/rec.mp4" },
      { nodeId: "bed", url: "https://r2/bed.mp3" },
    ])
    expect(inputs.videoUrl).toBeUndefined()
  })

  // ── REGRESSION: ref-audio interceptor must be gated on cinematic-avatar ──
  // generate-music ships its OWN live "ref-audio" handle whose value MUST land
  // in inputs.audioUrl (execute-node reads `inputs.audioUrl || d.referenceAudioUrl`,
  // never refAudioUrl). The unconditional ref-audio interceptor (PR #3120)
  // diverted it into the cinematic-only refAudioUrl slot and silently broke the
  // Suno cover/reference-from-wired-audio feature.
  it("routes an audio producer on generate-music's ref-audio handle to audioUrl (NOT refAudioUrl)", () => {
    const tts = makeNode("a1", "text-to-speech", {
      generatedResults: [{ url: "http://reference.mp3", timestamp: "t1", jobId: "j1" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "generate-music")
    const edges = [{ id: "a1->t1", source: "a1", target: "t1", sourceHandle: "audio", targetHandle: "ref-audio" }]

    const inputs = resolveNodeInputs(target, [tts, target], edges)
    expect(inputs.audioUrl).toBe("http://reference.mp3")
    expect(inputs.refAudioUrl).toBeUndefined()
  })

  it("still routes an audio producer on cinematic-avatar's ref-audio handle to refAudioUrl", () => {
    const tts = makeNode("a1", "text-to-speech", {
      generatedResults: [{ url: "http://voice.mp3", timestamp: "t1", jobId: "j1" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "cinematic-avatar")
    const edges = [{ id: "a1->t1", source: "a1", target: "t1", sourceHandle: "audio", targetHandle: "ref-audio" }]

    const inputs = resolveNodeInputs(target, [tts, target], edges)
    expect(inputs.refAudioUrl).toBe("http://voice.mp3")
    expect(inputs.audioUrl).toBeUndefined()
  })

  it("resolves generate-image as imageUrl for image-to-video target", () => {
    const genImage = makeNode("g1", "generate-image", {
      generatedResults: [
        { url: "http://gen.png", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [makeEdge("g1", "t1")]

    const inputs = resolveNodeInputs(target, [genImage, target], edges)
    expect(inputs.imageUrl).toBe("http://gen.png")
  })

  it("resolves generate-image as imageUrl for generate-video target (unified node)", () => {
    const genImage = makeNode("g1", "generate-image", {
      generatedResults: [
        { url: "http://gen.png", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "generate-video")
    const edges = [makeEdge("g1", "t1")]

    const inputs = resolveNodeInputs(target, [genImage, target], edges)
    expect(inputs.imageUrl).toBe("http://gen.png")
  })

  it("resolves generate-image as referenceImageUrls for another generate-image", () => {
    const genImage = makeNode("g1", "generate-image", {
      generatedResults: [
        { url: "http://gen.png", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("g1", "t1")]

    const inputs = resolveNodeInputs(target, [genImage, target], edges)
    expect(inputs.referenceImageUrls).toContain("http://gen.png")
  })

  it("resolves image-to-video as videoUrl for merge-video-audio", () => {
    const i2v = makeNode("iv1", "image-to-video", {
      generatedResults: [
        { url: "http://video.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "merge-video-audio")
    const edges = [makeEdge("iv1", "t1")]

    const inputs = resolveNodeInputs(target, [i2v, target], edges)
    expect(inputs.videoUrl).toBe("http://video.mp4")
  })

  it("resolves generate-video as videoUrl for merge-video-audio (unified node)", () => {
    const gv = makeNode("gv1", "generate-video", {
      generatedResults: [
        { url: "http://gv.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "merge-video-audio")
    const edges = [makeEdge("gv1", "t1")]

    const inputs = resolveNodeInputs(target, [gv, target], edges)
    expect(inputs.videoUrl).toBe("http://gv.mp4")
  })

  it("resolves ai-writer output as prompt", () => {
    // Deliberately not a SceneNodeType: "ai-writer" is retired, but saved workflows still carry it.
    const writer = makeNode("w1", "ai-writer" as unknown as SceneNodeType, {
      generatedText: "A dramatic story",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("w1", "t1")]

    const inputs = resolveNodeInputs(target, [writer, target], edges)
    expect(inputs.prompt).toBe("A dramatic story")
  })

  it("resolves transcribe output as prompt", () => {
    const transcribe = makeNode("tr1", "transcribe", {
      generatedResults: [{ text: "transcribed text" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "text-to-speech")
    const edges = [makeEdge("tr1", "t1")]

    const inputs = resolveNodeInputs(target, [transcribe, target], edges)
    expect(inputs.prompt).toBe("transcribed text")
  })

  it("resolves combine-text output as prompt", () => {
    const combineText = makeNode("ct1", "combine-text", {
      combinedText: "combined output text",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("ct1", "t1")]

    const inputs = resolveNodeInputs(target, [combineText, target], edges)
    expect(inputs.prompt).toBe("combined output text")
  })

  it("text mode: extract-field → llm-chat passes the full joined string", () => {
    const extractField = makeNode("ef1", "extract-field", {
      outputType: "text",
      extractedText: "line one\nline two\nline three",
    })
    const target = makeNode("t1", "llm-chat")
    const edges = [{ id: "ef1->t1", source: "ef1", target: "t1", sourceHandle: "text", targetHandle: "prompt" }]

    const inputs = resolveNodeInputs(target, [extractField, target], edges)
    expect(inputs.prompt).toBe("line one\nline two\nline three")
  })

  it("list mode: extract-field → llm-chat with item:1 picks the first item", () => {
    const extractField = makeNode("ef1", "extract-field", {
      outputType: "list",
      extractedText: "item one\nitem two",
      __listResults: ["item one", "item two"],
    })
    const target = makeNode("t1", "llm-chat")
    const edges = [{
      id: "ef1->t1", source: "ef1", target: "t1",
      sourceHandle: "text", targetHandle: "prompt",
      data: { outputMode: "item", itemIndex: "1" },
    }]

    const inputs = resolveNodeInputs(target, [extractField, target], edges)
    expect(inputs.prompt).toBe("item one")
  })

  it("list mode with single item: extract-field → list → llm-chat item:1 keeps the multi-line value intact", () => {
    const extractField = makeNode("ef1", "extract-field", {
      outputType: "list",
      extractedText: "line one\nline two\nline three",
      __listResults: ["line one\nline two\nline three"],
    })
    const listNode = makeNode("list1", "list", {
      rows: [[""]],
      columns: [{ id: "default", handleId: "col_default", type: "text", name: "Extract Field" }],
    })
    const target = makeNode("t1", "llm-chat")
    const edges = [
      {
        id: "ef1->list1", source: "ef1", target: "list1",
        sourceHandle: "text", targetHandle: "col_default_in",
      },
      {
        id: "list1->t1", source: "list1", target: "t1",
        sourceHandle: "col_default", targetHandle: "prompt",
        data: { outputMode: "item", itemIndex: "1" },
      },
    ]

    const inputs = resolveNodeInputs(target, [extractField, listNode, target], edges)
    expect(inputs.prompt).toBe("line one\nline two\nline three")
  })

  it("text mode: extract-field → list → llm-chat item:1 splits on the list column delimiter", () => {
    const extractField = makeNode("ef1", "extract-field", {
      outputType: "text",
      extractedText: "line one\nline two\nline three",
    })
    const listNode = makeNode("list1", "list", {
      rows: [[""]],
      columns: [{ id: "default", handleId: "col_default", type: "text", name: "Extract Field" }],
    })
    const target = makeNode("t1", "llm-chat")
    const edges = [
      {
        id: "ef1->list1", source: "ef1", target: "list1",
        sourceHandle: "text", targetHandle: "col_default_in",
      },
      {
        id: "list1->t1", source: "list1", target: "t1",
        sourceHandle: "col_default", targetHandle: "prompt",
        data: { outputMode: "item", itemIndex: "1" },
      },
    ]

    const inputs = resolveNodeInputs(target, [extractField, listNode, target], edges)
    expect(inputs.prompt).toBe("line one")
  })

  it("skips source nodes with no output", () => {
    // text-prompt with no text set -> extractNodeOutput returns undefined (or empty)
    const textNode = makeNode("t1", "text-prompt", {})
    const target = makeNode("t2", "generate-image")
    const edges = [makeEdge("t1", "t2")]

    const inputs = resolveNodeInputs(target, [textNode, target], edges)
    // undefined text means extractNodeOutput returns undefined, source skipped
    expect(inputs.prompt).toBeUndefined()
  })

  it("resolves upload-audio as audioSources for merge-video-audio", () => {
    const audioNode = makeNode("a1", "upload-audio", {
      r2Url: "http://uploaded-audio.mp3",
    })
    const target = makeNode("t1", "merge-video-audio")
    const edges = [makeEdge("a1", "t1")]

    const inputs = resolveNodeInputs(target, [audioNode, target], edges)
    expect(inputs.audioSources).toBeDefined()
    expect(inputs.audioSources).toHaveLength(1)
    expect(inputs.audioSources![0].url).toBe("http://uploaded-audio.mp3")
  })

  it("resolves multiple image sources as accumulated referenceImageUrls", () => {
    const char = makeNode("c1", "character", {
      sourceImageUrl: "http://char.png",
    })
    const upload = makeNode("u1", "upload-image", {
      url: "http://upload.png",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("c1", "t1"), makeEdge("u1", "t1")]

    const inputs = resolveNodeInputs(
      target,
      [char, upload, target],
      edges,
    )
    expect(inputs.referenceImageUrls).toContain("http://char.png")
    expect(inputs.referenceImageUrls).toContain("http://upload.png")
    expect(inputs.referenceImageUrls).toHaveLength(2)
  })

  it("resolves video-type sources into videoUrls for combine-videos", () => {
    const i2v = makeNode("iv1", "image-to-video", {
      generatedResults: [
        { url: "http://v1.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const t2v = makeNode("tv1", "text-to-video", {
      generatedResults: [
        { url: "http://v2.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "combine-videos")
    const edges = [makeEdge("iv1", "t1"), makeEdge("tv1", "t1")]

    const inputs = resolveNodeInputs(target, [i2v, t2v, target], edges)
    expect(inputs.videoUrls).toContain("http://v1.mp4")
    expect(inputs.videoUrls).toContain("http://v2.mp4")
    expect(inputs.videoUrls).toHaveLength(2)
  })

  it("resolves generate-video sources into videoUrls for combine-videos (unified node)", () => {
    const gv1 = makeNode("gv1", "generate-video", {
      generatedResults: [
        { url: "http://gv1.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const gv2 = makeNode("gv2", "generate-video", {
      generatedResults: [
        { url: "http://gv2.mp4", timestamp: "t1", jobId: "j2" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "combine-videos")
    const edges = [makeEdge("gv1", "t1"), makeEdge("gv2", "t1")]

    const inputs = resolveNodeInputs(target, [gv1, gv2, target], edges)
    expect(inputs.videoUrls).toContain("http://gv1.mp4")
    expect(inputs.videoUrls).toContain("http://gv2.mp4")
    expect(inputs.videoUrls).toHaveLength(2)
  })

  // Regression: cinematic-avatar is a video producer in the shared
  // VIDEO_PRODUCER_TYPES single source of truth, but the frontend resolver's
  // VIDEO_OUTPUT_NODE_TYPES set had drifted and omitted it — so its video URL
  // was silently dropped when feeding a downstream video consumer on
  // single-node Run / Run-from-here (which use this frontend resolver).
  it("resolves cinematic-avatar source into videoUrls for combine-videos", () => {
    const avatar = makeNode("ca1", "cinematic-avatar", {
      generatedResults: [
        { url: "http://avatar.mp4", timestamp: "t1", jobId: "j1" },
      ],
      activeResultIndex: 0,
    })
    const other = makeNode("gv1", "generate-video", {
      generatedResults: [
        { url: "http://gv1.mp4", timestamp: "t1", jobId: "j2" },
      ],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "combine-videos")
    const edges = [makeEdge("ca1", "t1"), makeEdge("gv1", "t1")]

    const inputs = resolveNodeInputs(target, [avatar, other, target], edges)
    expect(inputs.videoUrls).toContain("http://avatar.mp4")
    expect(inputs.videoUrls).toContain("http://gv1.mp4")
    expect(inputs.videoUrls).toHaveLength(2)
  })

  // Drift guard: the resolver's video-output set must never lose a producer
  // from the shared VIDEO_PRODUCER_TYPES single source of truth again.
  // upload-video / youtube-video are intentionally excluded — they're handled
  // by their own dedicated source branch in the resolver.
  it("VIDEO_OUTPUT_NODE_TYPES covers every shared video producer (minus the dedicated upload-video/youtube-video branch)", () => {
    for (const t of VIDEO_PRODUCER_TYPES) {
      if (t === "upload-video" || t === "youtube-video") continue
      expect(VIDEO_OUTPUT_NODE_TYPES.has(t)).toBe(true)
    }
  })

  it("resolves list node output as prompt", () => {
    const listNode = makeNode("l1", "list", {
      items: "first item\nsecond item",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("l1", "t1")]

    const inputs = resolveNodeInputs(target, [listNode, target], edges)
    expect(inputs.prompt).toBe("first item")
  })

  // sub-workflow output routing tests
  it("resolves sub-workflow image output as imageUrl", () => {
    const swNode = makeNode("sw1", "sub-workflow", {
      outputResults: { imgPort: "http://result.png" },
      routeSnapshot: {
        outputPorts: [{ id: "imgPort", mediaType: "image" }],
        visibleOutputPortId: "imgPort",
      },
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [{ id: "sw1->t1", source: "sw1", target: "t1", sourceHandle: "out_imgPort" }]

    const inputs = resolveNodeInputs(target, [swNode, target], edges)
    expect(inputs.imageUrl).toBe("http://result.png")
  })

  it("resolves sub-workflow video output as videoUrl", () => {
    const swNode = makeNode("sw1", "sub-workflow", {
      outputResults: { vidPort: "http://result.mp4" },
      routeSnapshot: {
        outputPorts: [{ id: "vidPort", mediaType: "video" }],
        visibleOutputPortId: "vidPort",
      },
    })
    const target = makeNode("t1", "merge-video-audio")
    const edges = [{ id: "sw1->t1", source: "sw1", target: "t1", sourceHandle: "out_vidPort" }]

    const inputs = resolveNodeInputs(target, [swNode, target], edges)
    expect(inputs.videoUrl).toBe("http://result.mp4")
  })

  it("resolves sub-workflow audio output as audioUrl", () => {
    const swNode = makeNode("sw1", "sub-workflow", {
      outputResults: { audPort: "http://result.mp3" },
      routeSnapshot: {
        outputPorts: [{ id: "audPort", mediaType: "audio" }],
        visibleOutputPortId: "audPort",
      },
    })
    const target = makeNode("t1", "merge-video-audio")
    const edges = [{ id: "sw1->t1", source: "sw1", target: "t1", sourceHandle: "out_audPort" }]

    const inputs = resolveNodeInputs(target, [swNode, target], edges)
    // merge-video-audio routes audio to audioSources, not audioUrl
    expect(inputs.audioSources).toEqual([
      { url: "http://result.mp3", sourceNodeId: "sw1" },
    ])
  })

  it("resolves sub-workflow text output as prompt", () => {
    const swNode = makeNode("sw1", "sub-workflow", {
      outputResults: { txtPort: "generated prompt text" },
      routeSnapshot: {
        outputPorts: [{ id: "txtPort", mediaType: "text" }],
        visibleOutputPortId: "txtPort",
      },
    })
    const target = makeNode("t1", "generate-image")
    const edges = [{ id: "sw1->t1", source: "sw1", target: "t1", sourceHandle: "out_txtPort" }]

    const inputs = resolveNodeInputs(target, [swNode, target], edges)
    expect(inputs.prompt).toBe("generated prompt text")
  })

  it("resolves sub-workflow-input injected value routing by mediaType", () => {
    const inputNode = makeNode("swi1", "sub-workflow-input", {
      __injectedPortValues: { p1: "http://injected-image.png" },
      ports: [{ id: "p1", name: "Image", mediaType: "image" }],
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [{ id: "swi1->t1", source: "swi1", target: "t1", sourceHandle: "p1" }]

    const inputs = resolveNodeInputs(target, [inputNode, target], edges)
    expect(inputs.imageUrl).toBe("http://injected-image.png")
  })

  it("resolves image, audio, and text inputs for speech-to-video", () => {
    const imgNode = makeNode("u1", "upload-image", { url: "http://portrait.png" })
    const audioNode = makeNode("a1", "upload-audio", { r2Url: "http://voice.mp3" })
    const textNode = makeNode("t1", "text-prompt", { text: "A person speaking" })
    const target = makeNode("s2v", "speech-to-video")
    const edges = [
      makeEdge("u1", "s2v"),
      makeEdge("a1", "s2v"),
      makeEdge("t1", "s2v"),
    ]

    const inputs = resolveNodeInputs(
      target,
      [imgNode, audioNode, textNode, target],
      edges,
    )
    expect(inputs.imageUrl).toBe("http://portrait.png")
    expect(inputs.audioUrl).toBe("http://voice.mp3")
    expect(inputs.prompt).toBe("A person speaking")
  })

  it("chains the ACTIVE Suno track's id — selecting track 2 hands Extend track 2, not the node-level track 1 (#819)", () => {
    const gen = makeNode("g1", "suno-generate", {
      generatedAudioUrl: "https://cdn/g1-v1.mp3",
      sunoTrackId: "track-1",
      sunoTaskId: "task-9",
      activeResultIndex: 1,
      generatedResults: [
        { url: "https://cdn/g1-v0.mp3", sunoTrackId: "track-1", sunoTaskId: "task-9" },
        { url: "https://cdn/g1-v1.mp3", sunoTrackId: "track-2", sunoTaskId: "task-9" },
      ],
    })
    const target = makeNode("x1", "suno-extend")
    const inputs = resolveNodeInputs(target, [gen, target], [makeEdge("g1", "x1")])
    expect(inputs.sunoTrackId).toBe("track-2")
    expect(inputs.sunoTaskId).toBe("task-9")
  })

  it("falls back to the node-level Suno ids when the results carry none (pre-#819 workflows)", () => {
    const gen = makeNode("g1", "suno-generate", {
      generatedAudioUrl: "https://cdn/g1.mp3",
      sunoTrackId: "track-1",
      sunoTaskId: "task-9",
      activeResultIndex: 0,
      generatedResults: [{ url: "https://cdn/g1.mp3" }],
    })
    const target = makeNode("x1", "suno-extend")
    const inputs = resolveNodeInputs(target, [gen, target], [makeEdge("g1", "x1")])
    expect(inputs.sunoTrackId).toBe("track-1")
    expect(inputs.sunoTaskId).toBe("task-9")
  })

  it("resolves audio input for suno-mashup", () => {
    // suno-mashup uses routeSunoMashupAudio which fills audioUrl then audioUrl2
    const audio1 = makeNode("a1", "upload-audio", {
      r2Url: "http://audio1.mp3",
    })
    const target = makeNode("m1", "suno-mashup")
    const edges = [makeEdge("a1", "m1")]

    const inputs = resolveNodeInputs(
      target,
      [audio1, target],
      edges,
    )
    expect(inputs.audioUrl).toBe("http://audio1.mp3")
  })

  it("routes suno-mashup's songs by the pip each wire enters, not the order the wires were made", () => {
    const audio1 = makeNode("a1", "upload-audio", { r2Url: "http://audio1.mp3" })
    const audio2 = makeNode("a2", "upload-audio", { r2Url: "http://audio2.mp3" })
    const target = makeNode("m1", "suno-mashup")
    // Audio 2's wire was made first: song 1 is still the one on Audio 1.
    const edges = [makeEdge("a2", "m1", { targetHandle: "audio2" }), makeEdge("a1", "m1", { targetHandle: "audio1" })]

    const inputs = resolveNodeInputs(target, [audio2, audio1, target], edges)
    expect(inputs.audioUrl).toBe("http://audio1.mp3")
    expect(inputs.audioUrl2).toBe("http://audio2.mp3")
  })

  it("resolves suno-style-boost output as prompt (text)", () => {
    const styleBoost = makeNode("sb1", "suno-style-boost", {
      generatedText: "boosted style text",
    })
    const target = makeNode("t1", "generate-image")
    const edges = [makeEdge("sb1", "t1")]

    const inputs = resolveNodeInputs(target, [styleBoost, target], edges)
    expect(inputs.prompt).toBe("boosted style text")
  })
})

// ---------------------------------------------------------------------------
// generate-video typed handle routing — FE parity with backend Task 3.2
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — generate-video typed handle routing", () => {
  it("routes imageReferences edges into resolvedInputs.referenceImageUrls", () => {
    const src = makeNode("s1", "generate-image", {
      generatedResults: [{ url: "https://ref.png", timestamp: "t", jobId: "j" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "generate-video")
    const edges = [{
      id: "s1->t1", source: "s1", target: "t1",
      sourceHandle: null, targetHandle: "imageReferences",
    }]

    const inputs = resolveNodeInputs(target, [src, target], edges)
    expect(inputs.referenceImageUrls).toEqual(["https://ref.png"])
  })

  it("routes videoReferences edges into resolvedInputs.referenceVideoUrls", () => {
    const src = makeNode("s1", "image-to-video", {
      generatedResults: [{ url: "https://ref.mp4", timestamp: "t", jobId: "j" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "generate-video")
    const edges = [{
      id: "s1->t1", source: "s1", target: "t1",
      sourceHandle: null, targetHandle: "videoReferences",
    }]

    const inputs = resolveNodeInputs(target, [src, target], edges)
    expect(inputs.referenceVideoUrls).toEqual(["https://ref.mp4"])
  })

  it("routes audioReferences edges into resolvedInputs.referenceAudioUrls", () => {
    const src = makeNode("s1", "text-to-speech", {
      generatedResults: [{ url: "https://ref.mp3", timestamp: "t", jobId: "j" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "generate-video")
    const edges = [{
      id: "s1->t1", source: "s1", target: "t1",
      sourceHandle: null, targetHandle: "audioReferences",
    }]

    const inputs = resolveNodeInputs(target, [src, target], edges)
    expect(inputs.referenceAudioUrls).toEqual(["https://ref.mp3"])
  })

  // Regression: without explicit handle-id routing, the text-source default
  // path lands the upstream text in `resolvedInputs.prompt` (the POSITIVE
  // prompt slot). The handle visually says "Negative" but the text used to
  // end up in the wrong field at execution. The `negative` targetHandle MUST
  // route into `resolvedInputs.negativePrompt` instead, and MUST NOT leak
  // into `resolvedInputs.prompt`. Mirrors backend Task 3.2 (b75b2127).
  it("negative handle on generate-video routes text into resolvedInputs.negativePrompt", () => {
    const src = makeNode("s1", "text-prompt", { text: "blurry, low quality" })
    const target = makeNode("t1", "generate-video")
    const edges = [{
      id: "s1->t1", source: "s1", target: "t1",
      sourceHandle: null, targetHandle: "negative",
    }]

    const inputs = resolveNodeInputs(target, [src, target], edges)
    expect(inputs.negativePrompt).toBe("blurry, low quality")
    expect(inputs.prompt).toBeUndefined()
  })

  // Backwards-compat: the legacy "references" handle (i2v single name) must
  // still land in referenceImageUrls so un-migrated workflows keep working.
  it("legacy references handle still routes into resolvedInputs.referenceImageUrls", () => {
    const src = makeNode("s1", "generate-image", {
      generatedResults: [{ url: "https://legacy.png", timestamp: "t", jobId: "j" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "image-to-video")
    const edges = [{
      id: "s1->t1", source: "s1", target: "t1",
      sourceHandle: null, targetHandle: "references",
    }]

    const inputs = resolveNodeInputs(target, [src, target], edges)
    expect(inputs.referenceImageUrls).toEqual(["https://legacy.png"])
  })
})

describe("extractNodeOutputAsList", () => {
  it("extractNodeOutputAsList returns single-item generatedResults (no 2+ guard)", () => {
    const node = makeNode("n1", "generate-image", {
      generatedResults: [{ url: "https://cdn/img1.png" }],
    })
    const result = extractNodeOutputAsList(node)
    expect(result).toEqual(["https://cdn/img1.png"])
  })

  it("llm-chat items handle yields the ===NEXT=== split list", () => {
    const n = makeNode("1", "llm-chat", { generatedText: "p1===NEXT===p2===NEXT===p3" })
    expect(extractNodeOutputAsList(n, "items")).toEqual(["p1", "p2", "p3"])
  })

  it("llm-chat default (text) handle preserves existing extractAllGeneratedResults behavior — no ===NEXT=== split", () => {
    // Default/text handle is unchanged: it falls through to extractAllGeneratedResults
    // (reads generatedResults, NOT generatedText), so the ===NEXT=== delimiter is
    // never applied. Only the explicit `items` handle splits. With generatedResults
    // present, each accumulated result is one item, kept whole.
    const n = makeNode("1", "llm-chat", {
      generatedText: "p1===NEXT===p2===NEXT===p3",
      generatedResults: [{ text: "p1===NEXT===p2===NEXT===p3" }],
    })
    expect(extractNodeOutputAsList(n)).toEqual(["p1===NEXT===p2===NEXT===p3"])
    expect(extractNodeOutputAsList(n, "text")).toEqual(["p1===NEXT===p2===NEXT===p3"])
  })

  it("rows-only list (columns absent, rows present) maps column-0 values — FE/BE parity", () => {
    // FIX #6: a `list` whose loop→list rename left rows present but columns
    // absent (and no legacy `items`). The backend extractors + execution-graph
    // read rows[*][0]; the resolver must mirror that instead of returning undefined.
    const n = makeNode("1", "list", { rows: [["a"], ["b"]] })
    expect(extractNodeOutputAsList(n)).toEqual(["a", "b"])
  })
})

describe("getListInputForNode (consumption: llm-chat items fan-out)", () => {
  it("downstream node wired from llm-chat items handle fans out over the split list", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "prompt one===NEXT===prompt two===NEXT===prompt three",
    })
    const target = makeNode("g1", "generate-image")
    const edges = [
      { id: "llm1->g1", source: "llm1", target: "g1", sourceHandle: "items", targetHandle: "prompt" },
    ]
    const items = getListInputForNode(target, [llm, target], edges)
    expect(items).toEqual(["prompt one", "prompt two", "prompt three"])
  })

  it("downstream node wired from llm-chat default handle does NOT fan out", () => {
    // The default/text handle is a scalar — a single multi-block string. It must
    // not trigger ===NEXT=== fan-out (only the explicit `items` handle does).
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "prompt one===NEXT===prompt two===NEXT===prompt three",
    })
    const target = makeNode("g1", "generate-image")
    const edges = [
      { id: "llm1->g1", source: "llm1", target: "g1", sourceHandle: "text", targetHandle: "prompt" },
    ]
    const items = getListInputForNode(target, [llm, target], edges)
    expect(items).toBeUndefined()
  })
})

describe("selectListItems filtering", () => {
  it("range filters the source list", () => {
    const items = ["a", "b", "c", "d", "e"]
    const edgeData = { rangeFrom: "2", rangeTo: "last-1" }
    expect(selectListItems(items, edgeData)).toEqual(["b", "c", "d"])
  })

  it("list filters via list expression", () => {
    const items = ["a", "b", "c", "d", "e"]
    const edgeData = { selectorMode: "list" as const, listExpression: "1, last" }
    expect(selectListItems(items, edgeData)).toEqual(["a", "e"])
  })

  it("default config passes full list", () => {
    const items = ["a", "b", "c"]
    expect(selectListItems(items, {})).toEqual(items)
  })

  it("step is honored", () => {
    const items = ["a", "b", "c", "d", "e"]
    expect(selectListItems(items, { rangeStep: 2 })).toEqual(["a", "c", "e"])
    expect(selectListItems(items, { rangeFrom: "last", rangeTo: "1", rangeStep: -1 }))
      .toEqual(["e", "d", "c", "b", "a"])
  })
})

describe("resolveEdgeValuesForTableColumn (UI display helper)", () => {
  it("split-text upstream is treated as already-structured — items are NOT re-split by target's delimiter", () => {
    // Regression: split-text's custom-delimiter output (e.g. 13 pieces split
    // by "---") used to be re-chopped by the target list's column delimiter
    // (default newline), producing wrong item counts downstream.
    const splitNode = makeNode("split1", "split-text", {
      splitResults: ["piece one\nhas newline", "piece two", "piece three"],
    })
    const edge = {
      source: "split1",
      target: "list1",
      sourceHandle: null,
      targetHandle: "col_c1_in",
      data: { outputMode: "each" },
    }
    const columns = [{ id: "c1", handleId: "col_c1", type: "text" as const }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      splitNode,
      [edge],
      [splitNode],
      columns,
    )
    expect(vals).toEqual([
      "piece one\nhas newline",
      "piece two",
      "piece three",
    ])
  })

  // ---------------------------------------------------------------------------
  // Regression: Bundle worked, Selected/Item didn't — single value picked from
  // upstream wasn't being run through the list column's delimiter.
  // ---------------------------------------------------------------------------
  it("LLM upstream + Selected mode → splits picked value by list's delimiter", () => {
    // The "selected" result from an LLM is one big multi-line string. The list
    // should still split it on its configured delimiter (here: ",").
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "alpha,bravo,charlie",
    })
    const edge = {
      source: "llm1",
      target: "list1",
      sourceHandle: null,
      targetHandle: "col_c1_in",
      data: { outputMode: "last" }, // "last" = "Selected" in the UI
    }
    const columns = [{ id: "c1", handleId: "col_c1", type: "text" as const, splitDelimiter: "," }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      llm,
      [edge],
      [llm],
      columns,
    )
    expect(vals).toEqual(["alpha", "bravo", "charlie"])
  })

  it("LLM upstream + Item mode (new format) → splits picked value by list's delimiter", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "first|second|third",
    })
    const edge = {
      source: "llm1",
      target: "list1",
      sourceHandle: null,
      targetHandle: "col_c1_in",
      data: { outputMode: "item", itemIndex: "1" },
    }
    const columns = [{ id: "c1", handleId: "col_c1", type: "text" as const, splitDelimiter: "|" }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      llm,
      [edge],
      [llm],
      columns,
    )
    expect(vals).toEqual(["first", "second", "third"])
  })

  it("LLM upstream + Item:1 mode (legacy) → splits picked value by list's delimiter", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "x;y;z",
    })
    const edge = {
      source: "llm1",
      target: "list1",
      sourceHandle: null,
      targetHandle: "col_c1_in",
      data: { outputMode: "item:0" },
    }
    const columns = [{ id: "c1", handleId: "col_c1", type: "text" as const, splitDelimiter: ";" }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      llm,
      [edge],
      [llm],
      columns,
    )
    expect(vals).toEqual(["x", "y", "z"])
  })

  it("Already-structured upstream (split-text) + Item mode → does NOT re-split picked item", () => {
    // Picking item 1 from split-text gives one piece — it should land in the
    // list column whole, not chopped further by the column's newline default.
    const split = makeNode("split1", "split-text", {
      splitResults: ["one\ntwo", "three\nfour"],
    })
    const edge = {
      source: "split1",
      target: "list1",
      sourceHandle: null,
      targetHandle: "col_c1_in",
      data: { outputMode: "item", itemIndex: "1" },
    }
    const columns = [{ id: "c1", handleId: "col_c1", type: "text" as const }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      split,
      [edge],
      [split],
      columns,
    )
    expect(vals).toEqual(["one\ntwo"])
  })
})

describe("List consumption: llm-chat items handle fans out over ===NEXT=== split", () => {
  // The Generate Text (llm-chat) `items` handle must fan a List out over the
  // ===NEXT===-split list, exactly like it already does for Generate Image
  // (getListInputForNode). Both are named consumers — both must work. The
  // upstream node only carries `generatedText` (no generatedResults), so the
  // ONLY way to get the 3 items is via splitGeneratedItems on the `items`
  // handle. If the list-resolution path drops the sourceHandle, it falls back
  // to the unsplit string and yields ONE item.
  it("resolveLoopColumnValues: items → list connected column yields the 3 split items", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "p1===NEXT===p2===NEXT===p3",
    })
    const list = makeNode("list1", "list", {
      columns: [{ id: "c1", handleId: "col_a", type: "text" }],
      rows: [],
    })
    const edges = [
      {
        id: "llm1->list1",
        source: "llm1",
        target: "list1",
        sourceHandle: "items",
        targetHandle: "col_a_in",
        data: { outputMode: "each" },
      },
    ]
    const vals = resolveLoopColumnValues(
      list,
      "col_a",
      edges,
      [llm, list],
    )
    expect(vals).toEqual(["p1", "p2", "p3"])
  })

  it("resolveLoopColumnValues: items → list legacy 'in' handle yields the 3 split items", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "p1===NEXT===p2===NEXT===p3",
    })
    const list = makeNode("list1", "list", {
      columns: [{ id: "c1", handleId: "col_a", type: "text" }],
      rows: [],
    })
    const edges = [
      {
        id: "llm1->list1",
        source: "llm1",
        target: "list1",
        sourceHandle: "items",
        targetHandle: "in",
        data: { outputMode: "each" },
      },
    ]
    const vals = resolveLoopColumnValues(
      list,
      "col_a",
      edges,
      [llm, list],
    )
    expect(vals).toEqual(["p1", "p2", "p3"])
  })

  it("resolveEdgeValuesForTableColumn: items → list column preview yields the 3 split items", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "p1===NEXT===p2===NEXT===p3",
    })
    const edge = {
      source: "llm1",
      target: "list1",
      sourceHandle: "items",
      targetHandle: "col_a_in",
      data: { outputMode: "each" },
    }
    const columns = [{ id: "c1", handleId: "col_a", type: "text" as const }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      llm,
      [edge],
      [llm],
      columns,
    )
    expect(vals).toEqual(["p1", "p2", "p3"])
  })

  it("resolveEdgeValuesForTableColumn: items handle is NOT re-split by the column delimiter", () => {
    // Each ===NEXT=== block may itself contain commas/newlines. The `items`
    // split is already structured — the column's own delimiter must NOT chop
    // it further (mirrors the split-text already-structured contract).
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "a, b, c===NEXT===d, e===NEXT===f",
    })
    const edge = {
      source: "llm1",
      target: "list1",
      sourceHandle: "items",
      targetHandle: "col_a_in",
      data: { outputMode: "each" },
    }
    const columns = [{ id: "c1", handleId: "col_a", type: "text" as const, splitDelimiter: "," }]
    const vals = resolveEdgeValuesForTableColumn(
      edge,
      llm,
      [edge],
      [llm],
      columns,
    )
    expect(vals).toEqual(["a, b, c", "d, e", "f"])
  })

  it("resolveNodeInputs: items → list per-iteration value picks the i-th split item", () => {
    const llm = makeNode("llm1", "llm-chat", {
      generatedText: "p1===NEXT===p2===NEXT===p3",
    })
    const list = makeNode("list1", "list", {
      columns: [{ id: "c1", handleId: "col_a", type: "text" }],
      rows: [],
    })
    // generate-image consumes the list's column output per iteration.
    const target = makeNode("g1", "generate-image")
    const edges = [
      {
        id: "llm1->list1",
        source: "llm1",
        target: "list1",
        sourceHandle: "items",
        targetHandle: "col_a_in",
        data: { outputMode: "each" },
      },
      {
        id: "list1->g1",
        source: "list1",
        target: "g1",
        sourceHandle: "col_a",
        targetHandle: "prompt",
        data: { outputMode: "each" },
      },
    ]
    const nodes = [llm, list, target]
    expect(resolveNodeInputs(target, nodes, edges, 0).prompt).toBe("p1")
    expect(resolveNodeInputs(target, nodes, edges, 1).prompt).toBe("p2")
    expect(resolveNodeInputs(target, nodes, edges, 2).prompt).toBe("p3")
  })

  it("resolveNodeInputs: items → llm-chat consumer per-iteration value picks the i-th split item", () => {
    // Direct llm-chat → llm-chat over the items handle. This exercises the
    // `src.type === "llm-chat"` branch in resolveNodeInputs, which must resolve
    // the per-iteration value from splitGeneratedItems(generatedText) rather
    // than routing the full unsplit string into inputs.prompt.
    const upstream = makeNode("llm1", "llm-chat", {
      generatedText: "p1===NEXT===p2===NEXT===p3",
    })
    const target = makeNode("llm2", "llm-chat")
    const edges = [
      {
        id: "llm1->llm2",
        source: "llm1",
        target: "llm2",
        sourceHandle: "items",
        targetHandle: "prompt",
        data: { outputMode: "each" },
      },
    ]
    const nodes = [upstream, target]
    expect(resolveNodeInputs(target, nodes, edges, 0).prompt).toBe("p1")
    expect(resolveNodeInputs(target, nodes, edges, 1).prompt).toBe("p2")
    expect(resolveNodeInputs(target, nodes, edges, 2).prompt).toBe("p3")
  })
})

describe("extractNodeOutputAsList — transcribe dual text+json handle (FE/BE list-collector parity)", () => {
  const transcript = { version: 1, words: [{ text: "hi", startMs: 0, endMs: 100 }] }
  const node = makeNode("t1", "transcribe", { generatedJson: transcript, generatedResults: [{ text: "hi there", transcript }] })

  it("json handle → one stringified Transcript item (matches backend collectItemsForEdge)", () => {
    expect(extractNodeOutputAsList(node, "json")).toEqual([JSON.stringify(transcript)])
  })

  it("text handle → the plain text, NOT the json blob (backend falls through to getPrimaryOutput text)", () => {
    expect(extractNodeOutputAsList(node, "text")).toEqual(["hi there"])
  })
})

// ---------------------------------------------------------------------------
// video-to-video — the SAME canonical reference handles, no node-type gate.
// The Seedance EDIT lane needs `referenceImageUrls` / `referenceAudioUrls` on a
// video-to-video target; REFERENCE_HANDLE_MAP routing is keyed by targetHandle
// only, so this is already true. Pinned here so a future node-type gate on that
// branch can't silently strip the Seedance lane's references.
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — video-to-video reference handles", () => {
  it("routes imageReferences edges into referenceImageUrls (in edge order)", () => {
    const a = makeNode("s1", "generate-image", {
      generatedResults: [{ url: "https://a.png", timestamp: "t", jobId: "j" }],
      activeResultIndex: 0,
    })
    const b = makeNode("s2", "upload-image", { url: "https://b.png" })
    const target = makeNode("t1", "video-to-video")
    const edges = [
      { id: "s1->t1", source: "s1", target: "t1", sourceHandle: null, targetHandle: "imageReferences" },
      { id: "s2->t1", source: "s2", target: "t1", sourceHandle: null, targetHandle: "imageReferences" },
    ]

    const inputs = resolveNodeInputs(target, [a, b, target], edges)
    expect(inputs.referenceImageUrls).toEqual(["https://a.png", "https://b.png"])
  })

  it("routes audioReferences edges into referenceAudioUrls", () => {
    const src = makeNode("s1", "text-to-speech", {
      generatedResults: [{ url: "https://ref.mp3", timestamp: "t", jobId: "j" }],
      activeResultIndex: 0,
    })
    const target = makeNode("t1", "video-to-video")
    const edges = [{
      id: "s1->t1", source: "s1", target: "t1",
      sourceHandle: null, targetHandle: "audioReferences",
    }]

    const inputs = resolveNodeInputs(target, [src, target], edges)
    expect(inputs.referenceAudioUrls).toEqual(["https://ref.mp3"])
  })
})

// ---------------------------------------------------------------------------
// video-overlay — routed by TARGET HANDLE, never by source type: the frontend
// twin of backend video-overlay-wiring.test.ts's resolver cases (spec §6 row
// 18). A drift between the two resolvers would otherwise go unnoticed.
// ---------------------------------------------------------------------------

describe("resolveNodeInputs — video-overlay", () => {
  const edge = (source: string, targetHandle: string | null) => ({
    id: `${source}->vo:${targetHandle ?? ""}`, source, target: "vo", sourceHandle: null, targetHandle,
  })

  it("routes the base to videoUrl, each layer handle to its index, and layerPlan aside", () => {
    const target = makeNode("vo", "video-overlay")
    const base = makeNode("b", "upload-video", { url: "https://x/base.mp4" })
    const l1 = makeNode("l1", "upload-image", { url: "https://x/card1.png" })
    const l3 = makeNode("l3", "upload-image", { url: "https://x/card3.png" })
    const plan = makeNode("p", "text-prompt", { text: '[{"start":1}]' })
    const inputs = resolveNodeInputs(
      target,
      [base, l1, l3, plan, target],
      [edge("b", "video"), edge("l1", "overlay"), edge("l3", "overlay3"), edge("p", "layerPlan")],
    )
    expect(inputs.videoUrl).toBe("https://x/base.mp4")
    expect(inputs.overlayImageUrls).toEqual(["https://x/card1.png", undefined, "https://x/card3.png"])
    expect(inputs.layerPlan).toBe('[{"start":1}]')
    expect(inputs.imageUrl).toBeUndefined()
  })

  it("only the real layer handles index a layer; an edge with no handle fills the base while it is empty", () => {
    const target = makeNode("vo", "video-overlay")
    const base = makeNode("b", "upload-video", { url: "https://x/base.mp4" })
    const other = makeNode("o", "upload-video", { url: "https://x/other.mp4" })
    const stray = makeNode("s", "upload-image", { url: "https://x/stray.png" })
    const inputs = resolveNodeInputs(target, [base, other, stray, target], [edge("b", null), edge("o", null), edge("s", "overlay13")])
    expect(inputs.videoUrl).toBe("https://x/base.mp4")
    expect(inputs.overlayImageUrls).toBeUndefined()
  })

  // The twin of the backend's "video layers through the DAG" cases: a layer
  // wire's kind is the shared rule's, handed what the server hands it.
  describe("a wired layer's kind (overlayVideoSlots, 1-based)", () => {
    const CLIP = "https://x/clip"
    const pip = (source: string, sourceHandle: string | null, target: string, targetHandle: string) => ({
      id: `${source}:${sourceHandle}->${target}:${targetHandle}`, source, target, sourceHandle, targetHandle,
    })

    it("a generate-video wired to overlay2 records slot 2; a wired image records none", () => {
      const target = makeNode("vo", "video-overlay")
      const gv = makeNode("gv", "generate-video", { generatedVideoUrl: CLIP })
      const gi = makeNode("gi", "upload-image", { url: "https://x/still" })
      const inputs = resolveNodeInputs(target, [gv, gi, target], [edge("gv", "overlay2"), edge("gi", "overlay")])
      expect(inputs.overlayImageUrls).toEqual(["https://x/still", CLIP])
      expect(inputs.overlayVideoSlots).toEqual([2])
      const imagesOnly = resolveNodeInputs(target, [gi, target], [edge("gi", "overlay")])
      expect(imagesOnly).not.toHaveProperty("overlayVideoSlots")
    })

    it("a List column's type fills the gap for a link with no extension, below a recognisable one", () => {
      const target = makeNode("vo", "video-overlay")
      const col = (cell: string) => ({ columns: [{ id: "c", handleId: "c", name: "Clips", type: "video-url" }], rows: [[cell]] })
      const pngs = makeNode("lp", "list", col("https://x/still.png"))
      const bare = makeNode("lb", "list", col("https://x/signed/clip?sig=1"))
      const inputs = resolveNodeInputs(target, [pngs, bare, target], [pip("lp", "c", "vo", "overlay"), pip("lb", "c", "vo", "overlay2")])
      expect(inputs.overlayImageUrls).toEqual(["https://x/still.png", "https://x/signed/clip?sig=1"])
      expect(inputs.overlayVideoSlots).toEqual([2])
    })

    it("through a teleport pair, the real source and its pip decide", () => {
      const target = makeNode("vo", "video-overlay")
      const gv = makeNode("gv", "generate-video", { generatedVideoUrl: CLIP })
      const send = makeNode("ts", "teleport-send")
      const recv = makeNode("tr", "teleport-receive")
      const edges = [pip("gv", "video", "ts", "in"), pip("ts", "out", "tr", "in"), pip("tr", "out", "vo", "overlay")]
      const inputs = resolveNodeInputs(target, [gv, send, recv, target], edges)
      expect(inputs.overlayImageUrls).toEqual([CLIP])
      expect(inputs.overlayVideoSlots).toEqual([1])
    })

    it("the last wire on a slot decides its kind, as it decides its URL", () => {
      const target = makeNode("vo", "video-overlay")
      const gv = makeNode("gv", "generate-video", { generatedVideoUrl: CLIP })
      const gi = makeNode("gi", "upload-image", { url: "https://x/still" })
      const videoThenImage = resolveNodeInputs(target, [gv, gi, target], [edge("gv", "overlay"), edge("gi", "overlay")])
      expect(videoThenImage.overlayImageUrls).toEqual(["https://x/still"])
      expect(videoThenImage).not.toHaveProperty("overlayVideoSlots")
      const imageThenVideo = resolveNodeInputs(target, [gv, gi, target], [edge("gi", "overlay"), edge("gv", "overlay")])
      expect(imageThenVideo.overlayImageUrls).toEqual([CLIP])
      expect(imageThenVideo.overlayVideoSlots).toEqual([1])
    })

    it("a dynamic producer's video pip is a video with an extension-less file", () => {
      const target = makeNode("vo", "video-overlay")
      const av = makeNode("av", "adjust-volume", { generatedVideoUrl: CLIP, generatedResults: [{ url: CLIP }] })
      const inputs = resolveNodeInputs(target, [av, target], [pip("av", "video-out", "vo", "overlay")])
      expect(inputs.overlayImageUrls?.[0]).toBeTruthy()
      expect(inputs.overlayVideoSlots).toEqual([1])
    })
  })
})

describe("Tighten Episode's inputs and its episode downstream", () => {
  const wire = (source: string, target: string, sourceHandle: string | null, targetHandle: string | null): WorkflowEdge =>
    ({ id: `${source}->${target}:${targetHandle}`, source, target, sourceHandle, targetHandle })

  it("the recording on `media` → useCaseMedia, the bed on `music` → useCaseMusic", () => {
    const rec = makeNode("rec", "upload-video", { url: "https://r2/ep.mp4" })
    const bed = makeNode("bed", "upload-audio", { url: "https://r2/bed.mp3" })
    const t1 = makeNode("t1", "tighten-episode")
    const inputs = resolveNodeInputs(t1, [rec, bed, t1], [wire("rec", "t1", "video", "media"), wire("bed", "t1", "audio", "music")])
    expect(inputs.useCaseMedia).toEqual([{ nodeId: "rec", url: "https://r2/ep.mp4" }])
    expect(inputs.useCaseMusic).toBe("https://r2/bed.mp3")
    expect(inputs.videoUrl).toBeUndefined()
    expect(inputs.audioUrl).toBeUndefined()
  })

  it("a video episode accumulates into Combine Videos", () => {
    const t1 = makeNode("t1", "tighten-episode", { executionStatus: "completed", output: "video", generatedVideoUrl: "https://r2/tight.mp4" })
    const cv = makeNode("cv", "combine-videos")
    const inputs = resolveNodeInputs(cv, [t1, cv], [wire("t1", "cv", "media", "in")])
    expect(inputs.videoUrls).toEqual(["https://r2/tight.mp4"])
  })

  it("an audio episode accumulates into Mix Audio", () => {
    const t1 = makeNode("t1", "tighten-episode", { executionStatus: "completed", output: "audio", generatedAudioUrl: "https://r2/tight.m4a" })
    const mix = makeNode("mix", "mix-audio")
    const inputs = resolveNodeInputs(mix, [t1, mix], [wire("t1", "mix", "media", "in")])
    expect(inputs.audioUrls).toEqual(["https://r2/tight.m4a"])
  })
})

describe("resolveNodeInputs — suno-separate handles", () => {
  const sep = makeNode("s1", "suno-separate", {
    generatedAudioUrl: "https://cdn.test/iso.mp3",
    isolatedUrl: "https://cdn.test/iso.mp3",
    withoutUrl: "https://cdn.test/without.mp3",
  })
  const edge = (sourceHandle: string, target = "t1") => ({ id: `s1-${sourceHandle}`, source: "s1", target, sourceHandle })

  it("routes the isolated and without handles like vocals", () => {
    const target = makeNode("t1", "trim-audio")
    expect(resolveNodeInputs(target, [sep, target], [edge("isolated")]).audioUrl).toBe("https://cdn.test/iso.mp3")
    expect(resolveNodeInputs(target, [sep, target], [edge("without")]).audioUrl).toBe("https://cdn.test/without.mp3")
  })

  it("adds a take to a merge's audio sources", () => {
    const target = makeNode("t1", "merge-video-audio")
    expect(resolveNodeInputs(target, [sep, target], [edge("without")]).audioSources).toEqual([
      { url: "https://cdn.test/without.mp3", sourceNodeId: "s1" },
    ])
  })

  it("an instrumental pip that came back empty hands on nothing — never the main audio", () => {
    const target = makeNode("t1", "trim-audio")
    expect(resolveNodeInputs(target, [sep, target], [edge("instrumental")]).audioUrl).toBeUndefined()
  })

  it("into Suno Convert to WAV a stem hands on the separation's task and its own id; a wire with no handle, the main stem (as the server reads it)", () => {
    const withIds = makeNode("s1", "suno-separate", {
      generatedAudioUrl: "https://cdn.test/v.mp3",
      vocalUrl: "https://cdn.test/v.mp3",
      instrumentalUrl: "https://cdn.test/i.mp3",
      sunoTaskId: "sep-task",
      sunoStemIds: { vocalUrl: "id-v", instrumentalUrl: "id-i" },
    })
    const target = makeNode("t1", "suno-convert-wav")
    const byPip = resolveNodeInputs(target, [withIds, target], [edge("instrumental")])
    expect([byPip.sunoTaskId, byPip.sunoTrackId]).toEqual(["sep-task", "id-i"])
    const noHandle = resolveNodeInputs(target, [withIds, target], [{ id: "s1-t1", source: "s1", target: "t1" }])
    expect([noHandle.sunoTaskId, noHandle.sunoTrackId]).toEqual(["sep-task", "id-v"])
    expect(byPip.sunoStemUnavailable).toBeUndefined()
    // A separation that kept no stem ids hands on none, and says so: the Run refuses, as the server does.
    const idless = resolveNodeInputs(target, [sep, target], [edge("isolated")])
    expect(idless.sunoTrackId).toBeUndefined()
    expect(idless.sunoStemUnavailable).toBe("no-ids")
    const demucs = makeNode("s1", "suno-separate", { generatedAudioUrl: "https://cdn.test/v.mp3", vocalUrl: "https://cdn.test/v.mp3", engineUsed: "demucs" })
    expect(resolveNodeInputs(target, [demucs, target], [edge("vocals")]).sunoStemUnavailable).toBe("demucs")
    expect(resolveNodeInputs(target, [demucs, target], [{ id: "s1-t1", source: "s1", target: "t1" }]).sunoStemUnavailable).toBe("demucs")
  })
})
