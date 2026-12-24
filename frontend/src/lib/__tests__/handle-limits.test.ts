import { describe, expect, it } from "vitest"
import {
  getHandleConnectionLimit,
  handleTakesNothing,
  seedance2ImagePoolSlotsConsumed,
  wiredEndFrames,
} from "../handle-limits"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { VIDEO_REF_LIMITS_BY_PROVIDER, VIDEO_TO_VIDEO_PROVIDERS, requestImageLimit } from "@nodaro/shared/models"
import { getModel } from "@nodaro/shared/model-catalog"

describe("getHandleConnectionLimit (generate-video)", () => {
  it("returns endFrame cap 1 for providers in PROVIDERS_WITH_END_FRAME", () => {
    // veo3_lite is in the end-frame catalog set.
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "veo3_lite" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "endFrame")?.limit).toBe(1)
  })

  it("returns endFrame cap 0 for providers without end-frame support", () => {
    // "kling" (2.6) only declares ["audio"] in MODEL_CATALOG.features — no
    // end-frame, so the cap must be 0.
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "kling" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "endFrame")?.limit).toBe(0)
  })

  it("returns startFrame cap 1 for any provider", () => {
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "kling" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "startFrame")?.limit).toBe(1)
  })

  it("has no Audio input on Generate Video (a Merge Video & Audio node lays a soundtrack)", () => {
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "kling" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "audio")).toBeNull()
  })

  it("gives LTX 2.3 Pro one Audio Refs clip — the clip that drives audio-to-video", () => {
    const pro = { id: "n", type: "generate-video", data: { provider: "ltx-2.3-pro" } } as unknown as WorkflowNode
    const fast = { id: "n", type: "generate-video", data: { provider: "ltx-2.3-fast" } } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(pro, "audioReferences")?.limit).toBe(1)
    expect(getHandleConnectionLimit(fast, "audioReferences")?.limit).toBe(0)
  })

  it("returns videoReferences cap 0 for provider absent from VIDEO_REF_LIMITS_BY_PROVIDER", () => {
    // kling is NOT in VIDEO_REF_LIMITS_BY_PROVIDER -> caps null -> 0.
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "kling" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "videoReferences")?.limit).toBe(0)
  })

  // Seedance 2 is NO LONGER mode-gated: the `seedance2InputMode` lever was
  // removed and the backend resolver (resolveSeedance2Inputs) decides the mode
  // at run time. Every S2 handle must return its FULL provider-capability cap
  // regardless of any (legacy) seedance2InputMode value — start/end frame = 1,
  // image refs = 9, video refs = 3, audio refs = 3 — so every input is always
  // connectable. This de-gating proves the inversion bug (refs disabled on
  // every migrated workflow because the absent field defaulted to "frames")
  // is gone.
  for (const legacyMode of ["frames", "references", undefined] as const) {
    const desc = legacyMode === undefined ? "no mode field" : `legacy seedance2InputMode='${legacyMode}'`
    it(`seedance-2-fast returns full caps for ALL handles (${desc})`, () => {
      const node = {
        id: "n",
        type: "generate-video",
        data: { provider: "seedance-2-fast", ...(legacyMode ? { seedance2InputMode: legacyMode } : {}) },
      } as unknown as WorkflowNode
      expect(getHandleConnectionLimit(node, "startFrame")?.limit).toBe(1)
      expect(getHandleConnectionLimit(node, "endFrame")?.limit).toBe(1)
      expect(getHandleConnectionLimit(node, "imageReferences")?.limit).toBe(9)
      expect(getHandleConnectionLimit(node, "videoReferences")?.limit).toBe(3)
      expect(getHandleConnectionLimit(node, "audioReferences")?.limit).toBe(3)
    })
  }

  it("minimax-h3 returns the full multimodal caps for ALL handles (mirrors the Seedance 2 surface)", () => {
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "minimax-h3" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "startFrame")?.limit).toBe(1)
    expect(getHandleConnectionLimit(node, "endFrame")?.limit).toBe(1)
    expect(getHandleConnectionLimit(node, "imageReferences")?.limit).toBe(9)
    expect(getHandleConnectionLimit(node, "videoReferences")?.limit).toBe(3)
    expect(getHandleConnectionLimit(node, "audioReferences")?.limit).toBe(3)
  })

  it("minimax-h3 shares the image-ref POOL with frames (folded by the shared resolver)", () => {
    // Same pool arithmetic as Seedance 2: consumed frame/asset slots subtract
    // from the 9-image user-ref budget.
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "minimax-h3" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "imageReferences", { seedance2ImagePoolConsumed: 2 })?.limit).toBe(7)
  })

  it("returns null for unknown handle on generate-video", () => {
    const node = {
      id: "n",
      type: "generate-video",
      data: { provider: "kling" },
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "look")).toBeNull()
  })

  it("falls back to kling when no provider is set", () => {
    const node = {
      id: "n",
      type: "generate-video",
      data: {},
    } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(node, "startFrame")?.limit).toBe(1)
  })

  it("does NOT affect generate-image dispatch", () => {
    const node = {
      id: "n",
      type: "generate-image",
      data: { provider: "nano-banana-pro" },
    } as unknown as WorkflowNode
    // generate-image only returns non-null for handleId === "references"
    expect(getHandleConnectionLimit(node, "startFrame")).toBeNull()
  })
})

describe("seedance2ImagePoolSlotsConsumed", () => {
  const edge = (targetHandle: string, target = "n", id = targetHandle): WorkflowEdge =>
    ({ id, source: `s_${id}`, target, targetHandle }) as unknown as WorkflowEdge

  it("returns 0 when nothing competes for the image pool", () => {
    expect(seedance2ImagePoolSlotsConsumed([], "n")).toBe(0)
    // imageReferences itself is NOT counted (it's the handle being measured),
    // and video/audio/picker handles never merge into the image pool.
    expect(
      seedance2ImagePoolSlotsConsumed(
        [edge("imageReferences"), edge("videoReferences"), edge("audioReferences"), edge("look"), edge("elements")],
        "n",
      ),
    ).toBe(0)
  })

  it("counts start + end frame as 1 slot each (clamped)", () => {
    expect(seedance2ImagePoolSlotsConsumed([edge("startFrame"), edge("endFrame")], "n")).toBe(2)
    // Duplicate start-frame edges (shouldn't happen — cap 1 — but be safe) stay 1.
    expect(
      seedance2ImagePoolSlotsConsumed([edge("startFrame", "n", "a"), edge("startFrame", "n", "b")], "n"),
    ).toBe(1)
  })

  it("counts each wired identity asset as 1 slot", () => {
    expect(
      seedance2ImagePoolSlotsConsumed(
        [edge("assets", "n", "c1"), edge("assets", "n", "c2")],
        "n",
      ),
    ).toBe(2)
  })

  it("sums frames + assets and ignores edges to other nodes", () => {
    const edges = [
      edge("startFrame"),
      edge("endFrame"),
      edge("assets", "n", "c1"),
      edge("assets", "n", "c2"),
      edge("imageReferences"), // not counted
      edge("startFrame", "OTHER"), // different node — ignored
    ]
    expect(seedance2ImagePoolSlotsConsumed(edges, "n")).toBe(4)
  })
})

describe("getHandleConnectionLimit — Seedance 2 imageReferences shared budget", () => {
  const node = {
    id: "n",
    type: "generate-video",
    data: { provider: "seedance-2-fast" },
  } as unknown as WorkflowNode

  it("is the full 9 with nothing else wired (no counts / zero counts)", () => {
    expect(getHandleConnectionLimit(node, "imageReferences")?.limit).toBe(9)
    expect(
      getHandleConnectionLimit(node, "imageReferences", { seedance2ImagePoolConsumed: 0 })?.limit,
    ).toBe(9)
  })

  it("subtracts start+end frame + 2 wired chars → 9-2-2 = 5", () => {
    // start(1) + end(1) + 2 assets(2) = 4 consumed.
    expect(
      getHandleConnectionLimit(node, "imageReferences", { seedance2ImagePoolConsumed: 4 })?.limit,
    ).toBe(5)
  })

  it("floors at 0 (never negative) when the pool is over-subscribed", () => {
    expect(
      getHandleConnectionLimit(node, "imageReferences", { seedance2ImagePoolConsumed: 12 })?.limit,
    ).toBe(0)
  })

  it("does NOT reduce the video or audio caps (separate pools)", () => {
    // The consumed-image-pool count is image-only; videos/audio stay 3/3.
    const counts = { seedance2ImagePoolConsumed: 4 }
    expect(getHandleConnectionLimit(node, "videoReferences", counts)?.limit).toBe(3)
    expect(getHandleConnectionLimit(node, "audioReferences", counts)?.limit).toBe(3)
  })

  it("end-to-end via the edge helper: start+end+2 chars → cap 5", () => {
    const e = (h: string, id: string): WorkflowEdge =>
      ({ id, source: `s_${id}`, target: "n", targetHandle: h }) as unknown as WorkflowEdge
    const edges = [
      e("startFrame", "sf"),
      e("endFrame", "ef"),
      e("assets", "c1"),
      e("assets", "c2"),
      e("imageReferences", "r1"), // the measured handle's own ref — not subtracted
    ]
    const consumed = seedance2ImagePoolSlotsConsumed(edges, "n")
    expect(
      getHandleConnectionLimit(node, "imageReferences", { seedance2ImagePoolConsumed: consumed })?.limit,
    ).toBe(5)
  })

  it("vidu-q4: a 15-image pool the start frame shares, 3 audio refs, no video refs, no end frame", () => {
    // Vidu Q4 runs resolveSeedance2Inputs too: a wired start frame is demoted
    // into reference_image_urls on a reference run, so it consumes one of the
    // 15 slots. No reference-video lane exists on either endpoint, and the
    // catalog declares no end-frame, so both handles are capped at 0.
    const vidu = { id: "n", type: "generate-video", data: { provider: "vidu-q4" } } as unknown as WorkflowNode
    expect(getHandleConnectionLimit(vidu, "imageReferences", { seedance2ImagePoolConsumed: 1 })?.limit).toBe(14)
    expect(getHandleConnectionLimit(vidu, "imageReferences", { seedance2ImagePoolConsumed: 0 })?.limit).toBe(15)
    expect(getHandleConnectionLimit(vidu, "audioReferences")?.limit).toBe(3)
    expect(getHandleConnectionLimit(vidu, "videoReferences")?.limit).toBe(0)
    expect(getHandleConnectionLimit(vidu, "endFrame")?.limit).toBe(0)
    expect(getHandleConnectionLimit(vidu, "startFrame")?.limit).toBe(1)
  })

  it("wan-3 / wan-3-prime: flat 10 images / 5 videos / 5 audio, budget ignored", () => {
    // Wan 3.0 declares its own reference caps in VIDEO_REF_LIMITS_BY_PROVIDER
    // (10 images) AND runs the same resolveSeedance2Inputs resolver as
    // Seedance 2 / MiniMax H3 — a wired start/end frame is DEMOTED into
    // `reference_image_urls`, so it consumes a slot from the same 10-image
    // pool. The handle cap must therefore subtract the consumed slots, or the
    // 10th user ref is silently dropped off the tail at run time. end-frame
    // comes from the catalog `end-frame` feature. These are the SAME numbers
    // the config panel's trays show.
    for (const provider of ["wan-3", "wan-3-prime"]) {
      const wan = {
        id: "n",
        type: "generate-video",
        data: { provider },
      } as unknown as WorkflowNode
      expect(
        getHandleConnectionLimit(wan, "imageReferences", { seedance2ImagePoolConsumed: 3 })?.limit,
      ).toBe(7)
      expect(
        getHandleConnectionLimit(wan, "imageReferences", { seedance2ImagePoolConsumed: 0 })?.limit,
      ).toBe(10)
      // Never negative — an over-full pool floors at 0 ("N of 0 max").
      expect(
        getHandleConnectionLimit(wan, "imageReferences", { seedance2ImagePoolConsumed: 14 })?.limit,
      ).toBe(0)
      expect(getHandleConnectionLimit(wan, "videoReferences")?.limit).toBe(5)
      expect(getHandleConnectionLimit(wan, "audioReferences")?.limit).toBe(5)
      expect(getHandleConnectionLimit(wan, "endFrame")?.limit).toBe(1)
    }
  })

  it("gemini-omni-flash inherits the sibling's 7-image pool (frame-shared) and 1-video cap", () => {
    const flash = {
      id: "n",
      type: "generate-video",
      data: { provider: "gemini-omni-flash" },
    } as unknown as WorkflowNode
    expect(
      getHandleConnectionLimit(flash, "imageReferences", { seedance2ImagePoolConsumed: 0 })?.limit,
    ).toBe(7)
    expect(
      getHandleConnectionLimit(flash, "imageReferences", { seedance2ImagePoolConsumed: 3 })?.limit,
    ).toBe(4)
    expect(getHandleConnectionLimit(flash, "videoReferences")?.limit).toBe(1)
    // No audio-reference capability row and no `end-frame` catalog feature —
    // exact parity with gemini-omni-video (its frame path is unwired too).
    expect(getHandleConnectionLimit(flash, "audioReferences")?.limit).toBe(0)
    expect(getHandleConnectionLimit(flash, "endFrame")?.limit).toBe(0)
  })

  it("applies the shared budget to every frames-after-refs model — gemini-omni-video included", () => {
    // Since the frame-slot convention (2026-10-18) Gemini Omni appends the
    // start frame into the same image_urls list, so the frame + wired assets
    // consume slots from its 7-image cap like Seedance's pool.
    const gemini = {
      id: "n",
      type: "generate-video",
      data: { provider: "gemini-omni-video" },
    } as unknown as WorkflowNode
    expect(
      getHandleConnectionLimit(gemini, "imageReferences", { seedance2ImagePoolConsumed: 3 })?.limit,
    ).toBe(4)
  })

  it("does NOT apply the budget where the frames ride a separate channel (flat cap)", () => {
    // kling-3-omni sends its frames as their own start/end params, so a frame
    // never takes one of its 7 reference seats.
    const kling = {
      id: "n",
      type: "generate-video",
      data: { provider: "kling-3-omni" },
    } as unknown as WorkflowNode
    expect(
      getHandleConnectionLimit(kling, "imageReferences", { seedance2ImagePoolConsumed: 3 })?.limit,
    ).toBe(7)
  })
})

// Modify Image with Nano Banana 3's own mask (its catalog `maskedEdit`,
// decided 2026-12-19): the photo and its references stop at the masked limit.
describe("getHandleConnectionLimit (modify-image image, with a mask)", () => {
  const node = (data: Record<string, unknown>) =>
    ({ id: "m", type: "modify-image", data }) as unknown as WorkflowNode
  const maskedMax = getModel("nano-banana-3")!.maskedEdit!.maxInputImages!

  it("holds a masked Nano Banana 3 edit to the catalog's masked limit, the photo included", () => {
    expect(maskedMax).toBeLessThan(requestImageLimit("nano-banana-3"))
    // A painted mask, read off the node.
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3", maskUrl: "https://x/m.png" }), "image")?.limit).toBe(maskedMax)
    // A wired mask, as the popover reports it from the edges.
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3" }), "image", { masked: true })).toMatchObject({ limit: maskedMax, providerLabel: "Nano Banana 3", overflowRefused: true })
  })

  it("leaves room only for what the node does not already send: its attached images and its reference image count in the same total", () => {
    const attached = [{ url: "https://x/a.png", description: "" }, { url: "https://x/b.png", description: "" }, { url: "", description: "" }]
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3", maskUrl: "https://x/m.png", extraRefs: attached }), "image")?.limit).toBe(maskedMax - 2)
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3", extraRefs: attached, referenceImageUrl: "https://x/r.png" }), "image", { masked: true })?.limit).toBe(maskedMax - 3)
    const many = Array.from({ length: maskedMax + 2 }, (_, i) => ({ url: `https://x/${i}.png`, description: "" }))
    const full = getHandleConnectionLimit(node({ provider: "nano-banana-3", maskUrl: "https://x/m.png", extraRefs: many }), "image")
    expect(full?.limit).toBe(0)
    // Full, not unused: the canvas does not dim the photo's edge as an input the model ignores.
    expect(handleTakesNothing(full)).toBe(false)
  })

  it("dims only a handle the model takes nothing on", () => {
    expect(handleTakesNothing({ limit: 0, providerLabel: "X", isMultiProviderMin: false })).toBe(true)
    expect(handleTakesNothing({ limit: 0, providerLabel: "X", isMultiProviderMin: false, overflowRefused: true })).toBe(false)
    expect(handleTakesNothing({ limit: 3, providerLabel: "X", isMultiProviderMin: false })).toBe(false)
    expect(handleTakesNothing(null)).toBe(false)
  })

  it("sets no limit without a mask, on a model whose mask lowers nothing, or on another handle", () => {
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3" }), "image")).toBeNull()
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3", maskUrl: "https://x/m.png" }), "image", { masked: false })).toBeNull()
    expect(getHandleConnectionLimit(node({ provider: "gpt-image-2-6-flare-i2i", maskUrl: "https://x/m.png" }), "image")).toBeNull()
    expect(getHandleConnectionLimit(node({ provider: "nano-banana-3", maskUrl: "https://x/m.png" }), "mask")).toBeNull()
    expect(getHandleConnectionLimit(node({}), "image", { masked: true })).toBeNull()
  })
})

describe("getHandleConnectionLimit (the video reference, decided 2026-12-23)", () => {
  const node = (type: "generate-image" | "modify-image", data: Record<string, unknown>) =>
    ({ id: "v", type, data }) as unknown as WorkflowNode

  it("one video on Nano Banana 3, on both nodes, a run past it refused (never dropped)", () => {
    for (const type of ["generate-image", "modify-image"] as const) {
      expect(getHandleConnectionLimit(node(type, { provider: "nano-banana-3" }), "videoReference")).toEqual({
        limit: 1, providerLabel: "Nano Banana 3", isMultiProviderMin: false, overflowRefused: true,
      })
    }
  })

  it("none on a model that takes no video, and none beside a mask on Modify Image — refused, so the edge is not dimmed as unused", () => {
    const other = getHandleConnectionLimit(node("generate-image", { provider: "nano-banana-2" }), "videoReference")
    expect(other).toMatchObject({ limit: 0, providerLabel: "Nano Banana 2", overflowRefused: true })
    expect(handleTakesNothing(other)).toBe(false)
    expect(getHandleConnectionLimit(node("modify-image", { provider: "nano-banana-3", maskUrl: "https://x/m.png" }), "videoReference")?.limit).toBe(0)
    expect(getHandleConnectionLimit(node("modify-image", { provider: "nano-banana-3" }), "videoReference", { masked: true })?.limit).toBe(0)
    // Generate Image's mask is its own composite: it does not bar a video.
    expect(getHandleConnectionLimit(node("generate-image", { provider: "nano-banana-3", maskUrl: "https://x/m.png" }), "videoReference")?.limit).toBe(1)
  })

  it("a node set to several models: the run's own list, so one model that takes none makes the limit none", () => {
    const multi = getHandleConnectionLimit(node("generate-image", { provider: "nano-banana-3", providers: ["nano-banana-3", "nano-banana-2"] }), "videoReference")
    expect(multi).toMatchObject({ limit: 0, providerLabel: "selected models", isMultiProviderMin: true })
    // A list of one is not a multi-model run: the node's model decides.
    expect(getHandleConnectionLimit(node("generate-image", { provider: "nano-banana-3", providers: ["nano-banana-2"] }), "videoReference")?.limit).toBe(1)
  })
})

describe("getHandleConnectionLimit (generate-image references)", () => {
  const node = (data: Record<string, unknown>) =>
    ({ id: "n", type: "generate-image", data }) as unknown as WorkflowNode

  it("uses the i2i sibling's cap for an auto-routed T2I provider", () => {
    // grok (t2i) auto-routes to grok-i2i (cap 1) when refs are attached — the
    // popover must show 1, matching the reference-support warning (not the t2i
    // id's default of 4).
    expect(getHandleConnectionLimit(node({ provider: "grok" }), "references")?.limit).toBe(1)
    // gpt-image-2 → gpt-image-2-i2i (cap 16).
    expect(getHandleConnectionLimit(node({ provider: "gpt-image-2" }), "references")?.limit).toBe(16)
  })

  it("uses the direct cap for a multi-ref T2I provider", () => {
    expect(
      getHandleConnectionLimit(node({ provider: "nano-banana-pro" }), "references")?.limit,
    ).toBe(8)
  })

  it("returns null when no selected provider consumes references", () => {
    // imagen4 ignores reference images entirely.
    expect(getHandleConnectionLimit(node({ provider: "imagen4" }), "references")).toBeNull()
  })

  it("takes the MIN cap across selected providers in multi-provider mode", () => {
    // nano-banana-pro (8) + grok→grok-i2i (1) → MIN 1, flagged multi-provider.
    const result = getHandleConnectionLimit(
      node({ providers: ["nano-banana-pro", "grok"] }),
      "references",
    )
    expect(result?.limit).toBe(1)
    expect(result?.isMultiProviderMin).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// video-to-video — the Seedance EDIT lane's two reference rails
// ---------------------------------------------------------------------------
describe("getHandleConnectionLimit (video-to-video)", () => {
  const v2v = (provider: string): WorkflowNode =>
    ({ id: "n", type: "video-to-video", data: { provider } }) as unknown as WorkflowNode

  it("caps the Seedance edit lane from the shared per-provider ref limits", () => {
    // SEEDANCE_2_5_REF_LIMITS — 30 images / 10 audio. Read through
    // VIDEO_REF_LIMITS_BY_PROVIDER, never a literal in the UI.
    expect(getHandleConnectionLimit(v2v("seedance-2-5"), "imageReferences")?.limit).toBe(
      VIDEO_REF_LIMITS_BY_PROVIDER["seedance-2-5"]?.images,
    )
    expect(getHandleConnectionLimit(v2v("seedance-2-5"), "audioReferences")?.limit).toBe(
      VIDEO_REF_LIMITS_BY_PROVIDER["seedance-2-5"]?.audio,
    )
  })

  it("reports 0 on both rails for every /v1/video-to-video ROUTE provider", () => {
    // The route takes at most one `referenceImageUrl` and no audio at all, so
    // the pips dim rather than promising a payload slot that doesn't exist.
    for (const p of VIDEO_TO_VIDEO_PROVIDERS) {
      expect(getHandleConnectionLimit(v2v(p), "imageReferences")?.limit, p).toBe(0)
      expect(getHandleConnectionLimit(v2v(p), "audioReferences")?.limit, p).toBe(0)
    }
  })

  it("leaves the node's other handles uncapped", () => {
    expect(getHandleConnectionLimit(v2v("seedance-2-5"), "video")).toBeNull()
    expect(getHandleConnectionLimit(v2v("seedance-2-5"), "prompt")).toBeNull()
  })

  it("a node that stores no model takes the references of the default it runs, Seedance 2.5 edit", () => {
    const bare = { id: "n", type: "video-to-video", data: {} } as unknown as WorkflowNode
    for (const handle of ["imageReferences", "audioReferences"]) {
      expect(getHandleConnectionLimit(bare, handle)).toEqual(getHandleConnectionLimit(v2v("seedance-2-5"), handle))
    }
    expect(getHandleConnectionLimit(bare, "imageReferences")?.limit).toBeGreaterThan(0)
  })
})

describe("getHandleConnectionLimit — keyframes models' in-between frames", () => {
  const gv = (provider: string, duration?: number) =>
    ({ id: "n", type: "generate-video", data: { provider, ...(duration !== undefined ? { duration } : {}) } }) as unknown as WorkflowNode

  it("Grok Imagine Video 1.5 takes an end frame, and one in-between frame per whole second inside the clip, at most 4", () => {
    expect(getHandleConnectionLimit(gv("grok-imagine-video-1.5"), "endFrame")?.limit).toBe(1)
    expect(getHandleConnectionLimit(gv("grok-imagine-video-1.5"), "imageReferences")?.limit).toBe(4) // the 8s default
    expect(getHandleConnectionLimit(gv("grok-imagine-video-1.5", 3), "imageReferences")?.limit).toBe(2)
    expect(getHandleConnectionLimit(gv("grok-imagine-video-1.5", 1), "imageReferences")?.limit).toBe(0)
    // Its start and end frames ride their own fields: they take no slot.
    expect(getHandleConnectionLimit(gv("grok-imagine-video-1.5", 15), "imageReferences", { seedance2ImagePoolConsumed: 2, wiredEndFrames: { hasStartFrame: true, hasEndFrame: true } })?.limit).toBe(4)
  })

  it("Kling 4.0 Keyframes still shares its frame cap with the start/end frames", () => {
    const both = { hasStartFrame: true, hasEndFrame: true }
    expect(getHandleConnectionLimit(gv("kling-4-keyframes", 3), "imageReferences", { seedance2ImagePoolConsumed: 2, wiredEndFrames: both })?.limit).toBe(2)
    expect(getHandleConnectionLimit(gv("kling-4-keyframes"), "imageReferences")?.limit).toBe(6)
    expect(getHandleConnectionLimit(gv("kling-4-keyframes", 9), "imageReferences", { wiredEndFrames: { hasStartFrame: true, hasEndFrame: false } })?.limit).toBe(8)
    // A wired asset never becomes a frame on a keyframes model, so it takes no slot.
    expect(getHandleConnectionLimit(gv("kling-4-keyframes", 3), "imageReferences", { seedance2ImagePoolConsumed: 3, wiredEndFrames: both })?.limit).toBe(2)
  })

  it("wiredEndFrames reads the start / end frame handles only", () => {
    const e = (targetHandle: string) => ({ id: targetHandle, source: "s", target: "n", targetHandle }) as unknown as WorkflowEdge
    expect(wiredEndFrames([e("startFrame"), e("assets"), e("imageReferences")], "n")).toEqual({ hasStartFrame: true, hasEndFrame: false })
    expect(wiredEndFrames([e("endFrame")], "n")).toEqual({ hasStartFrame: false, hasEndFrame: true })
    expect(wiredEndFrames([e("startFrame")], "other")).toEqual({ hasStartFrame: false, hasEndFrame: false })
  })
})

// ---------------------------------------------------------------------------
// Seedance 2.5 Flash — the connector popovers show its own 10 / 5 / 5
// ---------------------------------------------------------------------------
describe("getHandleConnectionLimit (Seedance 2.5 Flash)", () => {
  const gv = (provider: string): WorkflowNode =>
    ({ id: "n", type: "generate-video", data: { provider } }) as unknown as WorkflowNode
  const v2v = (provider: string): WorkflowNode =>
    ({ id: "n", type: "video-to-video", data: { provider } }) as unknown as WorkflowNode

  it("caps image, video and audio references at 10 / 5 / 5 on Generate Video", () => {
    expect(VIDEO_REF_LIMITS_BY_PROVIDER["seedance-2-5-flash"]).toMatchObject({ images: 10, videos: 5, audio: 5 })
    expect(getHandleConnectionLimit(gv("seedance-2-5-flash"), "imageReferences")?.limit).toBe(10)
    expect(getHandleConnectionLimit(gv("seedance-2-5-flash"), "videoReferences")?.limit).toBe(5)
    expect(getHandleConnectionLimit(gv("seedance-2-5-flash"), "audioReferences")?.limit).toBe(5)
  })

  it("caps the Video to Video edit lane's image and audio rails at 10 / 5", () => {
    expect(getHandleConnectionLimit(v2v("seedance-2-5-flash"), "imageReferences")?.limit).toBe(10)
    expect(getHandleConnectionLimit(v2v("seedance-2-5-flash"), "audioReferences")?.limit).toBe(5)
  })
})
