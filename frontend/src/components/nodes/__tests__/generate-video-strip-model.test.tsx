/**
 * Run-strip default display — the strip must quote the tier the node actually
 * RENDERS and BILLS, not `resolutions[0]` / `durations[0]`.
 *
 * Wan 3.0 is the first generate-video provider whose declared default differs
 * from index 0 of its (ascending) catalog ladders: it renders and bills 5s @
 * 720p while `resolutions` starts at 480p and `durations` at 2s. The strip read
 * index 0 directly, so a node whose model was switched FROM the hover strip
 * (`handleModelChange` writes only `provider`, and the config panel's fail-safe
 * effect never runs because that panel isn't mounted) displayed "480p"/"2s"
 * while the credit badge, the DAG payload fill and `runWan3` all used 720p/5s.
 *
 * The strip now shares `uiResolutionFill` / `uiDurationFill` with the backend
 * payload builder and the config panel, so the three cannot drift.
 */

import { afterEach, describe, it, expect, vi } from "vitest"
import { renderHook } from "@testing-library/react"

const store = vi.hoisted(() => ({ updateNodeData: vi.fn(), nodes: [] as Array<Record<string, unknown>>, edges: [] as Array<{ id: string; source: string; target: string; targetHandle: string; sourceHandle?: string }> }))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ updateNodeData: store.updateNodeData, runSingleNode: () => {}, nodes: store.nodes, edges: store.edges }),
}))

import { useGenerateVideoStripModel } from "../use-generate-video-strip-model"

const strip = (data: Record<string, unknown>) =>
  renderHook(() => useGenerateVideoStripModel("n1", data as never)).result.current

describe("useGenerateVideoStripModel — unset duration/resolution defaults", () => {
  for (const provider of ["wan-3", "wan-3-prime"]) {
    it(`${provider}: displays 720p / 5s for an unset value, not the cheapest 480p / 2s`, () => {
      const s = strip({ provider })
      expect(s.currentResolution).toBe("720p")
      expect(s.currentDuration).toBe(5)
      // Sanity: index 0 really is the cheaper tier, so this is not a tautology.
      expect(s.resolutionOptions?.[0]?.value).toBe("480p")
      expect(s.durationOptions[0]?.value).toBe(2)
    })

    it(`${provider}: an explicit selection still wins over the fill`, () => {
      const s = strip({ provider, resolution: "1080p", duration: 12 })
      expect(s.currentResolution).toBe("1080p")
      expect(s.currentDuration).toBe(12)
    })
  }

  it("gemini-omni-flash: displays the 8s tier the credit identifier falls back to", () => {
    const s = strip({ provider: "gemini-omni-flash" })
    expect(s.currentDuration).toBe(8)
    expect(s.durationOptions[0]?.value).toBe(4)
  })

  it("providers whose default IS index 0 are unchanged (seedance-2-fast)", () => {
    const s = strip({ provider: "seedance-2-fast" })
    expect(s.currentResolution).toBe(s.resolutionOptions?.[0]?.value ?? "")
    expect(s.currentDuration).toBe(s.durationOptions[0]?.value)
  })

  it("a provider with no resolution lever still reports an empty resolution", () => {
    const s = strip({ provider: "minimax" })
    expect(s.resolutionOptions).toBeUndefined()
    expect(s.currentResolution).toBe("")
  })
})

describe("useGenerateVideoStripModel — Auto duration", () => {
  it("labels Auto as Auto, never '-1s'", () => {
    expect(strip({ provider: "seedance-2-5", duration: -1 }).durationShort).toBe("Auto")
  })

  it("switching to a model without Auto clears it — the panel's snap is not mounted here", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "seedance-2-5", duration: -1 }).onModelChange("kling-3.0")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", { provider: "kling-3.0", duration: undefined })
  })

  it("switching between two Auto-capable models keeps it; a real length is never touched", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "seedance-2-5", duration: -1 }).onModelChange("seedance-2")
    expect(store.updateNodeData).toHaveBeenLastCalledWith("n1", { provider: "seedance-2" })
    strip({ provider: "seedance-2-5", duration: 12 }).onModelChange("kling-3.0")
    expect(store.updateNodeData).toHaveBeenLastCalledWith("n1", { provider: "kling-3.0" })
  })
})


/**
 * Switching the model FROM the strip must leave the node holding values the
 * new model accepts — the config panel's fail-safe never runs when the panel is
 * not mounted. Reported: Seedance (480p) → MiniMax H3 kept showing "480p"
 * instead of the 2K the model renders.
 */
describe("useGenerateVideoStripModel — model switch snaps stale values", () => {
  it("seedance 480p → minimax-h3 writes the 2K the model renders", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "seedance-2-5", resolution: "480p" }).onModelChange("minimax-h3")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ provider: "minimax-h3", resolution: "2K" }))
  })

  it("a stale resolution already on the node displays what the model renders, never an option it lacks", () => {
    const s = strip({ provider: "minimax-h3", resolution: "480p" })
    expect(s.currentResolution).toBe("2K")
  })

  it("leaving Seedance 2.5 clears its Draft flag", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "seedance-2-5", resolution: "480p", draft: true }).onModelChange("seedance-2-fast")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ provider: "seedance-2-fast", draft: undefined }))
  })

  it("a valid value is kept (seedance-2-fast 720p → seedance-2-5)", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "seedance-2-fast", resolution: "720p" }).onModelChange("seedance-2-5")
    const patch = store.updateNodeData.mock.calls[0][1]
    expect(patch).toEqual({ provider: "seedance-2-5" })
  })
})

describe("useGenerateVideoStripModel — Seedance Draft", () => {
  it("draft on locks the resolution lever to 480p", () => {
    const s = strip({ provider: "seedance-2-5", resolution: "480p", draft: true })
    expect(s.resolutionOptions?.map((o) => o.value)).toEqual(["480p"])
  })
  it("exposes the registry's Draft control for a draft-capable model only", () => {
    expect(strip({ provider: "seedance-2-5" }).draftControl?.field).toBe("draft")
  })
})

describe("useGenerateVideoStripModel — a resolution that takes a start frame only (Grok Imagine Video 1.5 at 1080p)", () => {
  const GROK = "grok-imagine-video-1.5"
  const wireInto = (...handles: string[]) => {
    store.edges = handles.map((targetHandle, i) => ({ id: `e${i}`, source: `s${i}`, target: "n1", targetHandle }))
  }
  const values = (s: ReturnType<typeof strip>) => (s.resolutionOptions ?? []).map((o) => o.value)

  it("offers 1080p while only a start frame is wired", () => {
    wireInto("startFrame")
    expect(values(strip({ provider: GROK }))).toEqual(["480p", "720p", "1080p"])
  })

  for (const [what, handles] of [
    ["an end frame", ["startFrame", "endFrame"]],
    ["Image References", ["startFrame", "imageReferences"]],
    ["Image References on the older node's handle", ["startFrame", "references"]],
  ] as const) {
    it(`hides 1080p while ${what} is wired`, () => {
      wireInto(...handles)
      expect(values(strip({ provider: GROK, duration: 8 }))).toEqual(["480p", "720p"])
    })
  }

  it("keeps a saved 1080p shown, never snapped, when frames are wired after it was chosen", () => {
    wireInto("startFrame", "endFrame")
    store.updateNodeData.mockClear()
    const s = strip({ provider: GROK, resolution: "1080p" })
    expect(values(s)).toEqual(["480p", "720p", "1080p"])
    expect(s.currentResolution).toBe("1080p")
    expect(store.updateNodeData).not.toHaveBeenCalled()
  })

  it("does not write 1080p from the strip while other frames are wired", () => {
    wireInto("startFrame", "imageReferences")
    store.updateNodeData.mockClear()
    strip({ provider: GROK, resolution: "720p", duration: 8 }).onResolutionChange("1080p")
    expect(store.updateNodeData).not.toHaveBeenCalled()
  })

  it("offers 1080p beside Image References a 1-second clip leaves out (a start-only run)", () => {
    wireInto("startFrame", "imageReferences")
    expect(values(strip({ provider: GROK, duration: 1 }))).toEqual(["480p", "720p", "1080p"])
  })

  it("leaves every other model's menu as it was", () => {
    wireInto("startFrame", "endFrame", "imageReferences")
    expect(values(strip({ provider: "kling-4-keyframes" }))).toContain("1080p")
    store.edges = []
  })
})

// Seedance v1 (Lite, Pro) renders 480p from an image and 720p from text when no
// resolution is set, and is priced at the one it renders: the strip shows that one.
describe("useGenerateVideoStripModel — Seedance v1's unset resolution follows the wiring", () => {
  afterEach(() => {
    store.edges = []
  })
  const shown = (provider: string, ...handles: string[]) => {
    store.edges = handles.map((targetHandle, i) => ({ id: `e${i}`, source: `s${i}`, target: "n1", targetHandle }))
    return strip({ provider }).currentResolution
  }

  it.each(["bytedance-lite", "bytedance-pro"])("%s: 720p from text, 480p once a start or end frame is wired", (provider) => {
    expect(shown(provider)).toBe("720p")
    expect(shown(provider, "imageReferences")).toBe("720p")
    expect(shown(provider, "startFrame")).toBe("480p")
    expect(shown(provider, "endFrame")).toBe("480p")
  })

  it("Pro Fast: 720p either way", () => {
    expect(shown("bytedance-pro-fast")).toBe("720p")
    expect(shown("bytedance-pro-fast", "startFrame")).toBe("720p")
  })

  it("a resolution set on the node is what shows", () => {
    expect(strip({ provider: "bytedance-pro", resolution: "1080p" }).currentResolution).toBe("1080p")
  })
})

// HDR below the sizes it renders (decided 2026-12-19): a size picked in the run
// strip that HDR does not render turns HDR off and keeps the size picked —
// never a pair the run refuses, never the size raised back.
describe("useGenerateVideoStripModel — a size picked beside HDR", () => {
  it("HappyWan Prime 4K + HDR → 1080p: HDR turns off, 1080p is kept", () => {
    store.edges = []
    store.updateNodeData.mockClear()
    strip({ provider: "happywan-prime", resolution: "4k", dynamicRange: "hdr" }).onResolutionChange("1080p")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", { resolution: "1080p", dynamicRange: undefined })
  })

  it("HappyWan Prime 4K + HDR stays 4K + HDR", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "happywan-prime", resolution: "4k", dynamicRange: "hdr" }).onResolutionChange("4k")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", { resolution: "4k" })
  })

  it("Kling 4.0: 1080p + HDR → 720p turns HDR off; → 4K keeps it", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "kling-4", resolution: "1080p", dynamicRange: "hdr" }).onResolutionChange("720p")
    expect(store.updateNodeData).toHaveBeenLastCalledWith("n1", { resolution: "720p", dynamicRange: undefined })
    strip({ provider: "kling-4", resolution: "1080p", dynamicRange: "hdr" }).onResolutionChange("4k")
    expect(store.updateNodeData).toHaveBeenLastCalledWith("n1", { resolution: "4k" })
  })

  it("a node without HDR writes the size alone", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "happywan-prime", resolution: "4k" }).onResolutionChange("1080p")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", { resolution: "1080p" })
  })
})

/**
 * A declared Edit that holds runs in its clip's own shape and at its clip's own
 * length (decided 2026-12-22): the strip shows that, fixed with the config
 * panel's reason, where it showed the stored (or default 16:9) ratio and the
 * stored length the run does not use. Nothing is written.
 */
describe("useGenerateVideoStripModel — a declared edit shows the clip's shape and length", () => {
  const CLIP = "https://cdn.example/clip.mp4"
  const wireClip = (sec: number) => {
    store.nodes = [{ id: "clip", type: "upload-video", position: { x: 0, y: 0 }, data: { label: "Clip", url: CLIP, generatedResults: [{ url: CLIP, duration: sec }] } }]
    store.edges = [{ id: "e-clip", source: "clip", target: "n1", sourceHandle: "video", targetHandle: "videoReferences" }]
  }
  afterEach(() => {
    store.nodes = []
    store.edges = []
  })
  const EDIT_LINE = "Edit keeps the video's own shape and length."

  it("Seedance 2.6 Flash edit with a 6 s clip: Adaptive and Auto, both fixed, nothing written", () => {
    wireClip(6)
    store.updateNodeData.mockClear()
    for (const held of [{ aspectRatio: "16:9", duration: 8 }, {}]) {
      const s = strip({ provider: "seedance-2-6-flash", referenceTaskType: "edit", ...held })
      expect(s.currentAspect, JSON.stringify(held)).toBe("adaptive")
      expect(s.aspectShort).toBe("Adaptive")
      expect(s.currentDuration).toBe(-1)
      expect(s.durationShort).toBe("Auto")
      expect(s.fixedFields.get("aspectRatio")).toBe(EDIT_LINE)
      expect(s.fixedFields.get("duration")).toBe(EDIT_LINE)
    }
    expect(store.updateNodeData).not.toHaveBeenCalled()
  })

  it("an extend fixes the shape only; a 3 s clip (no edit) or no clip fixes nothing", () => {
    wireClip(6)
    const extend = strip({ provider: "seedance-2-5", referenceTaskType: "extend", aspectRatio: "16:9", duration: 8 })
    expect(extend.currentAspect).toBe("adaptive")
    expect(extend.fixedFields.get("aspectRatio")).toBe("Extend keeps the video's own shape.")
    expect(extend.fixedFields.has("duration")).toBe(false)
    expect(extend.currentDuration).toBe(8)
    wireClip(3)
    const notEdit = strip({ provider: "seedance-2-6-flash", referenceTaskType: "edit", aspectRatio: "16:9", duration: 8 })
    expect(notEdit.currentAspect).toBe("16:9")
    expect(notEdit.currentDuration).toBe(8)
    expect(notEdit.fixedFields.size).toBe(0)
    store.nodes = []
    store.edges = []
    expect(strip({ provider: "seedance-2-6-flash", referenceTaskType: "edit", duration: 8 }).fixedFields.size).toBe(0)
  })
})
