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
 * The strip reads the run's own rules (`videoSizeShown`, `videoRunLength`), as
 * the config panel does, so what it shows is what the node is priced and
 * rendered at: for a node that names nothing, a size its model does not list
 * and a length it does not take alike.
 */

import { afterEach, describe, it, expect, vi } from "vitest"
import { renderHook } from "@testing-library/react"

const store = vi.hoisted(() => ({ updateNodeData: vi.fn(), nodes: [] as Array<Record<string, unknown>>, edges: [] as Array<{ id: string; source: string; target: string; targetHandle: string; sourceHandle?: string }> }))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ updateNodeData: store.updateNodeData, runSingleNode: () => {}, nodes: store.nodes, edges: store.edges }),
}))

import { generateVideoQuoteLane, videoRunSize } from "@nodaro/render-rules"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { VIDEO_GEN_MODELS, getVideoResolutionOptions } from "@/components/editor/config-panels/model-options"
import { useGenerateVideoStripModel } from "../use-generate-video-strip-model"

const strip = (data: Record<string, unknown>) =>
  renderHook(() => useGenerateVideoStripModel("n1", data as never)).result.current

/** Wires a picture into the node's start frame, or nothing. */
const startFrom = (start: "text" | "frame") => {
  store.edges = start === "frame" ? [{ id: "f", source: "pic", target: "n1", targetHandle: "startFrame" }] : []
  store.nodes = start === "frame" ? [{ id: "pic", type: "upload-image", data: { url: "https://cdn.example/a.png" } }] : []
}

/** The size and the seconds a price id names. */
const namedIn = (id: string) => ({ size: /:(\d+p|\dk)(?=[:-]|$)/i.exec(id)?.[1]?.toLowerCase(), seconds: /:(\d+)s(?=:|$)/.exec(id)?.[1] })

describe("useGenerateVideoStripModel — the clip shown is the clip priced", () => {
  afterEach(() => startFrom("text"))

  /** Nothing; a size of another model, or an empty text; a length no model lists, one past every list and one stored as text; both; Kling 3.0's quality beside another size; its shots, 7 s in all, beside another length. */
  const STORED: ReadonlyArray<Record<string, unknown>> = [
    {},
    ...["", "480p", "512P", "720p", "1080p", "1080P", "2K", "4k", "8k"].map((resolution) => ({ resolution })),
    ...[0, 1, 5.5, 7, 11, 90, "10", "7"].map((duration) => ({ duration })),
    { resolution: "4k", duration: 16 },
    { resolution: "1080P", duration: 10 },
    { resolution: "720P", mode: "pro" },
    { resolution: "1080P", kling3Mode: "std" },
    { mode: "4K" },
    { duration: 15, multiShot: true, shots: [{ prompt: "wide", duration: 4 }, { prompt: "close", duration: 3 }] },
  ]

  it.each(["text", "frame"] as const)("every model, from a %s, whatever the node stores", (start) => {
    startFrom(start)
    const wrong: string[] = []
    for (const { value: provider } of VIDEO_GEN_MODELS) for (const stored of STORED) {
      const data = { provider, prompt: "a fox", ...stored }
      const node = { id: "n1", type: "generate-video", position: { x: 0, y: 0 }, data }
      const id = getModelIdentifier(node as never, store.edges as never, [node, ...store.nodes] as never)
      const s = strip(data)
      const named = namedIn(id ?? "")
      if ((named.size !== undefined && s.currentResolution !== "" && s.currentResolution.toLowerCase() !== named.size) || (named.seconds !== undefined && String(s.currentDuration) !== named.seconds)) {
        wrong.push(`${provider} ${JSON.stringify(stored)}: shows ${s.currentResolution} ${s.currentDuration}s, priced ${id}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("a node that names no model shows the clip its card and its price name: Seedance 2 Fast, 4 s, 480p", () => {
    for (const data of [{}, { provider: "" }]) {
      const s = strip(data)
      expect([s.modelLabel, s.currentDuration, s.currentResolution], JSON.stringify(data)).toEqual([strip({ provider: "seedance-2-fast" }).modelLabel, 4, "480p"])
    }
  })

  it("never lists a length the run cuts: LTX 2.3 Fast past 10 s, at 1080p only", () => {
    const lengths = (resolution?: string) => strip({ provider: "ltx-2.3-fast", resolution }).durationOptions.map((o) => o.value)
    expect(lengths()).toEqual([6, 8, 10, 12, 14, 16, 18, 20])
    expect(lengths("1080p")).toEqual([6, 8, 10, 12, 14, 16, 18, 20])
    expect(lengths("4k")).toEqual([6, 8, 10])
  })
})

describe("useGenerateVideoStripModel — Hailuo 02 Standard's 512P, from a picture only", () => {
  afterEach(() => startFrom("text"))
  const sizes = (s: ReturnType<typeof strip>) => (s.resolutionOptions ?? []).map((o) => o.value)

  it("is offered once a picture is wired, and a stored one shows the 768P a run from text renders", () => {
    startFrom("text")
    expect(sizes(strip({ provider: "hailuo-standard" }))).toEqual(["768P"])
    expect(strip({ provider: "hailuo-standard", resolution: "512P" }).currentResolution).toBe("768P")
    startFrom("frame")
    expect(sizes(strip({ provider: "hailuo-standard" }))).toEqual(["512P", "768P"])
    expect(strip({ provider: "hailuo-standard", resolution: "512P" }).currentResolution).toBe("512P")
  })
})

describe("useGenerateVideoStripModel — a model picked on the strip keeps the size its run renders", () => {
  afterEach(() => startFrom("text"))
  /** The clip the node runs after `provider` is picked on the strip of a node holding `held`. */
  const picked = (held: Record<string, unknown>, provider: string) => {
    store.updateNodeData.mockClear()
    strip(held).onModelChange(provider)
    return { ...held, ...(store.updateNodeData.mock.calls[0]?.[1] as Record<string, unknown>) }
  }

  it("Hailuo 02 Standard keeps 512P from a picture, and takes the 768P it renders from text", () => {
    startFrom("text")
    expect(strip(picked({ provider: "seedance-2-5", resolution: "512P" }, "hailuo-standard")).currentResolution).toBe("768P")
    startFrom("frame")
    expect(strip(picked({ provider: "seedance-2-5", resolution: "512P" }, "hailuo-standard")).currentResolution).toBe("512P")
  })

  it.each(["text", "frame"] as const)("every model, from a %s: the size it runs for the one the node held, never the first in its list", (start) => {
    startFrom(start)
    const moved: string[] = []
    for (const { value: provider } of VIDEO_GEN_MODELS) for (const resolution of ["480p", "512P", "720p", "1080p", "1080P", "2K", "4k", "8k"]) {
      const listed = (getVideoResolutionOptions(provider) ?? []).map((o) => o.value)
      const [runs, fromTheOther] = [start, start === "text" ? "frame" : "text"].map((from) => videoRunSize(provider, generateVideoQuoteLane(provider, from as "text" | "frame"), { resolution }))
      // Grok Imagine makes 1080p from text only and its menu has no row for it: the size it makes of 1080p from a picture.
      const lands = runs === undefined || listed.includes(runs) ? runs : fromTheOther
      const after = strip(picked({ provider: "seedance-2-5", duration: 5, resolution }, provider)).currentResolution
      if (lands !== undefined && after !== lands) moved.push(`${provider} ${resolution}: runs ${lands}, moved to ${after}`)
    }
    expect(moved).toEqual([])
  })
})

describe("useGenerateVideoStripModel — a size chosen on Kling 3.0 is the size that runs", () => {
  it("shows the size its quality renders, and moves the quality with the size", () => {
    expect(strip({ provider: "kling-3.0" }).currentResolution).toBe("1080P")
    expect(strip({ provider: "kling-3.0", resolution: "720P", mode: "pro" }).currentResolution).toBe("1080P")
    expect(strip({ provider: "kling-3.0", resolution: "1080P", kling3Mode: "std" }).currentResolution).toBe("720P")
    expect(strip({ provider: "kling-3.0", mode: "4K" }).resolutionShort).toBe("4K")
    for (const held of [{}, { mode: "pro" }, { kling3Mode: "pro" }]) {
      store.updateNodeData.mockClear()
      strip({ provider: "kling-3.0", ...held }).onResolutionChange("720P")
      expect(store.updateNodeData, JSON.stringify(held)).toHaveBeenCalledWith("n1", { resolution: "720P", mode: "std" })
    }
  })

  it("no other model's node gets a quality", () => {
    store.updateNodeData.mockClear()
    strip({ provider: "seedance-2-5" }).onResolutionChange("1080p")
    expect(store.updateNodeData).toHaveBeenCalledWith("n1", { resolution: "1080p" })
  })
})

describe("useGenerateVideoStripModel — a Kling 3.0 multi-shot node is as long as its shots", () => {
  const shots = [{ prompt: "wide", duration: 5 }, { prompt: "close", duration: 3 }]
  const node = (settings: Record<string, unknown>) => ({ provider: "kling-3.0", duration: 15, ...settings })

  it("shows its shots' total, fixed, with the panel's own line", () => {
    const s = strip(node({ multiShot: true, shots }))
    expect([s.currentDuration, s.durationShort]).toEqual([8, "8s"])
    expect(s.fixedFields.get("duration")).toBe("8s (from shots)")
    expect(s.fixedFields.has("aspectRatio")).toBe(false)
  })

  it("names a total the menu does not list", () => {
    const s = strip(node({ multiShot: true, shots: [...shots, { prompt: "end", duration: 12 }] }))
    expect([s.currentDuration, s.durationShort]).toEqual([20, "20s"])
    expect(s.durationOptions.map((o) => o.value)).toContain(20)
  })

  it.each([
    ["multi-shot off, its shots kept", node({ multiShot: false, shots })],
    ["multi-shot on with no shots", node({ multiShot: true, shots: [] })],
    ["another model holding shots", { provider: "kling-3-omni", duration: 15, multiShot: true, shots }],
  ])("%s: the node's own length, free to change", (_, data) => {
    const s = strip(data)
    expect(s.currentDuration).toBe(15)
    expect(s.fixedFields.size).toBe(0)
  })
})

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

  it("a model named without a length shows its own default, not the first of its list (Seedance 2 Fast 8 s, MiniMax H3 6 s)", () => {
    for (const [provider, seconds, size] of [["seedance-2-fast", 8, "480p"], ["minimax-h3", 6, "2K"], ["grok-imagine-video-1.5", 8, "480p"]] as const) {
      const s = strip({ provider })
      expect([s.currentDuration, s.currentResolution], provider).toEqual([seconds, size])
      expect(s.durationOptions[0]?.value, provider).toBeLessThan(seconds)
    }
  })

  it("Grok Imagine: an unset size shows the one its pictures make it render, 720p from text and 480p from an image", () => {
    expect(strip({ provider: "grok-i2v" }).currentResolution).toBe("720p")
    store.edges = [{ id: "e", source: "pic", target: "n1", targetHandle: "startFrame" }]
    store.nodes = [{ id: "pic", type: "upload-image", data: {} }]
    const empty = strip({ provider: "grok-i2v" }).currentResolution
    store.nodes = [{ id: "pic", type: "upload-image", data: { url: "https://cdn.example/a.png" } }]
    const image = strip({ provider: "grok-i2v" }).currentResolution
    const named = strip({ provider: "grok-i2v", resolution: "720p" }).currentResolution
    store.edges = []
    store.nodes = []
    expect(empty).toBe("720p")
    expect(image).toBe("480p")
    expect(named).toBe("720p")
  })

  it("Wan 2.6 and Wan Turbo: displays the size the run renders, from the frame wired in or from text", () => {
    const shown = (provider: string, ...handles: string[]) => {
      store.edges = handles.map((targetHandle) => ({ id: "f", source: "img", target: "n1", targetHandle }))
      store.nodes = [{ id: "img", type: "upload-image", data: { url: "https://cdn.example/a.png" } }]
      const { currentResolution } = strip({ provider })
      store.edges = []
      store.nodes = []
      return currentResolution
    }
    expect([shown("wan-i2v", "startFrame"), shown("wan-i2v")]).toEqual(["720p", "1080p"])
    expect([shown("wan-turbo", "startFrame"), shown("wan-turbo")]).toEqual(["480p", "720p"])
  })

  it("Grok Imagine: an unset size shows the one its wiring renders, 720p from text and 480p from an image", () => {
    expect(strip({ provider: "grok-i2v" }).currentResolution).toBe("720p")
    store.edges = [{ id: "e", source: "pic", target: "n1", targetHandle: "startFrame" }]
    const image = strip({ provider: "grok-i2v" }).currentResolution
    const named = strip({ provider: "grok-i2v", resolution: "720p" }).currentResolution
    store.edges = []
    expect(image).toBe("480p")
    expect(named).toBe("720p")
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
describe("useGenerateVideoStripModel — Seedance v1's unset resolution follows the pictures wired in", () => {
  afterEach(() => {
    store.edges = []
    store.nodes = []
  })
  const shownWith = (url: string, provider: string, ...handles: string[]) => {
    store.edges = handles.map((targetHandle, i) => ({ id: `e${i}`, source: `s${i}`, target: "n1", targetHandle }))
    store.nodes = handles.map((_, i) => ({ id: `s${i}`, type: "upload-image", data: { url } }))
    return strip({ provider }).currentResolution
  }
  const shown = (provider: string, ...handles: string[]) => shownWith("https://cdn.example/a.png", provider, ...handles)

  it.each(["bytedance-lite", "bytedance-pro"])("%s: 720p from text, 480p once a start or end frame is wired", (provider) => {
    expect(shown(provider)).toBe("720p")
    expect(shown(provider, "imageReferences")).toBe("720p")
    expect(shown(provider, "startFrame")).toBe("480p")
    expect(shown(provider, "endFrame")).toBe("480p")
  })

  it("an upload with no file is no picture: 720p, the run from text, until it has one", () => {
    expect(shownWith("", "bytedance-pro", "startFrame")).toBe("720p")
    expect(shown("bytedance-pro", "startFrame")).toBe("480p")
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
