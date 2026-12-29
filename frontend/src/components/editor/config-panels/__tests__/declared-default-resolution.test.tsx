/**
 * A model whose unset size is not its first listed one (MiniMax H3 Image and
 * Seedream 5.5 render 2K, their first listed size is 1K) shows and writes that size on every editor
 * surface: the config panel's fail-safe, the run strip and its snap, and a
 * published app's reset. No other image model's shown default moves, a model
 * that declares the size it lists first included.
 */
import { describe, it, expect, vi } from "vitest"
import { render } from "@testing-library/react"
import { renderHook } from "@testing-library/react"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

const store = vi.hoisted(() => ({ updateNodeData: vi.fn() }))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ updateNodeData: store.updateNodeData, runSingleNode: () => {} }),
}))

import { IMAGE_RESOLUTION_OPTIONS, declaredDefaultResolution, defaultResolutionFor } from "../model-options"
import { useGenerateImageStripModel } from "@/components/nodes/use-generate-image-strip-model"
import { getQuickConfigs, quickConfigSnapPatch, resolveQuickConfigOptions } from "@/components/nodes/node-quick-configs"
import { ConfigFieldRenderer } from "@/components/presentation/config-field-renderer"

const MINIMAX = ["minimax-h3-image", "minimax-h3-image-i2i"]
const SEEDREAM_5_5 = ["seedream-5-5", "seedream-5-5-i2i"]
// Kling Image 4.0 has no 1K at all: its first listed size is its default, 2K, declared all the same.
const KLING_IMAGE_4 = ["kling-image-4", "kling-image-4-i2i"]
// Ideogram 4.6 Dev: 2K over a 1K first size, the provider's own size when a request names none.
const IDEOGRAM_4_6_DEV = ["ideogram-4-6-dev", "ideogram-4-6-dev-i2i"]
const DECLARING = [...MINIMAX, ...SEEDREAM_5_5, ...KLING_IMAGE_4, ...IDEOGRAM_4_6_DEV]
// FLUX 3 Klein declares its 1K, which is also its first listed size: declared
// so a client reads it from the catalog, not from the order of the sizes.
// Nothing an editor surface shows for it moves.
const FLUX_3_KLEIN = ["flux-3-klein", "flux-3-klein-i2i"]
// Nano Banana 2, 2.1 and 3 and GPT Image 2 and 2.5 declare the 1K their runs are
// sent at when they name no size, also their first listed size: nothing an
// editor surface shows for them moves either.
const NANO_BANANA_2 = ["nano-banana-2", "nano-banana-2-1", "nano-banana-3"]
const GPT_IMAGE_2 = ["gpt-image-2", "gpt-image-2-i2i", "gpt-image-2-5-flare", "gpt-image-2-5-flare-i2i", "gpt-image-2-5-sunburst", "gpt-image-2-5-sunburst-i2i"]
const ONE_K_FIRST = [...FLUX_3_KLEIN, ...NANO_BANANA_2, ...GPT_IMAGE_2]

describe("the declared default size", () => {
  it("is declared by MiniMax H3 Image's, Seedream 5.5's, Kling Image 4.0's and Ideogram 4.6 Dev's two ids each, at 1K by FLUX 3 Klein, Nano Banana 2, 2.1 and 3 and GPT Image 2 and 2.5, and by video models only", () => {
    const declaring = Object.values(MODEL_CATALOG).filter((m) => m.defaultResolution).map((m) => m.id).sort()
    expect(declaring).toEqual([...ONE_K_FIRST, ...DECLARING, "gemini-omni-flash-1-2", "kling-4-5-preview", "longcat-avatar-1-6", "ltx-2.5-fast", "ltx-2.5-pro", "magi-2", "muse-video-2", "nodaro-video-upscale", "pixverse-v6-max", "pixverse-v7", "seedance-2-5-hd", "topaz-rhea", "wan-animate-move", "wan-animate-replace"].sort())
    for (const id of ONE_K_FIRST) {
      expect(MODEL_CATALOG[id]!.defaultResolution, id).toBe("1K")
      expect(MODEL_CATALOG[id]!.resolutions?.[0], id).toBe("1K")
    }
    // Wan Animate's 720p, its largest size: the size a request naming none runs
    // at, and the one a size it does not have (1080p) runs, and is charged, at
    // (`motionTransferResolution`, decided 2026-11-12). Its panel is not read
    // from it; no other editor surface reads a motion model's sizes.
    for (const id of ["wan-animate-move", "wan-animate-replace"]) {
      expect(MODEL_CATALOG[id]!.kind, id).toBe("video")
      expect(defaultResolutionFor(id), id).toBe("720p")
    }
    // Both generation models start their ladder on a 360p preview tier and default to 720p.
    for (const id of ["gemini-omni-flash-1-2", "pixverse-v6-max"]) {
      expect(MODEL_CATALOG[id]!.kind, id).toBe("video")
      expect(MODEL_CATALOG[id]!.resolutions?.[0], id).toBe("360p")
      expect(defaultResolutionFor(id), id).toBe("720p")
    }
    for (const [id, size] of [["kling-4-5-preview", "1080p"], ["longcat-avatar-1-6", "720p"], ["pixverse-v7", "1080p"]] as const) {
      expect(MODEL_CATALOG[id]!.kind, id).toBe("video")
      expect(MODEL_CATALOG[id]!.resolutions?.[0], id).toBe("480p")
      expect(defaultResolutionFor(id), id).toBe(size)
    }
    // LTX 2.5 Fast and Pro: 1080p, the schemas' own default, over a 720p first tier.
    for (const id of ["ltx-2.5-fast", "ltx-2.5-pro"]) {
      expect(MODEL_CATALOG[id]!.kind, id).toBe("video")
      expect(MODEL_CATALOG[id]!.resolutions?.[0], id).toBe("720p")
      expect(defaultResolutionFor(id), id).toBe("1080p")
    }
    // Nodaro Video Upscale's 1080p, its first tier: what a value it does not
    // take is coerced to (normalizeVideoUpscaleResolution).
    expect(MODEL_CATALOG["nodaro-video-upscale"]!.kind).toBe("video")
    expect(MODEL_CATALOG["nodaro-video-upscale"]!.defaultResolution).toBe("1080p")
    // Seedance 2.5 HD's 1080p finish, its first size (decided 2026-12-19): the
    // size a request naming none, or any size but 4K, finishes at.
    expect(MODEL_CATALOG["seedance-2-5-hd"]!.kind).toBe("video")
    expect(MODEL_CATALOG["seedance-2-5-hd"]!.resolutions?.[0]).toBe("1080p")
    expect(MODEL_CATALOG["seedance-2-5-hd"]!.defaultResolution).toBe("1080p")
  })

  it("is 2K on MiniMax H3 Image, Seedream 5.5, Kling Image 4.0 and Ideogram 4.6 Dev, 1K on FLUX 3 Klein, Nano Banana 2 and 2.1 and GPT Image 2 and 2.5, and nothing on every other image model with a size menu", () => {
    for (const id of DECLARING) {
      expect(declaredDefaultResolution(id), id).toBe("2K")
      expect(defaultResolutionFor(id), id).toBe("2K")
    }
    for (const id of ONE_K_FIRST) {
      expect(declaredDefaultResolution(id), id).toBe("1K")
      expect(defaultResolutionFor(id), id).toBe("1K")
      // The first size its menu lists, so the size a panel shows is unchanged.
      expect(IMAGE_RESOLUTION_OPTIONS[id]?.[0]?.value, id).toBe("1K")
    }
    for (const id of Object.keys(IMAGE_RESOLUTION_OPTIONS).filter((id) => !DECLARING.includes(id) && !ONE_K_FIRST.includes(id))) {
      expect(declaredDefaultResolution(id), id).toBeUndefined()
    }
  })

  it("leaves the panel fail-safe of every other model as it was (Flux 2 keeps its own default)", () => {
    expect(defaultResolutionFor("flux-2-pro")).toBe("2 MP")
    expect(defaultResolutionFor("flux-2-klein")).toBe("1 MP")
    expect(defaultResolutionFor("gpt-image-2-6-flare")).toBeUndefined()
    expect(defaultResolutionFor("seedream-5-flash")).toBeUndefined()
  })
})

describe("the run strip", () => {
  const strip = (data: Record<string, unknown>) =>
    renderHook(() => useGenerateImageStripModel("n1", data as never)).result.current

  it("shows 2K for an unset size on MiniMax H3 Image, the first listed size elsewhere", () => {
    expect(strip({ provider: "minimax-h3-image" }).currentResolution).toBe("2K")
    expect(strip({ provider: "seedream-5-5" }).currentResolution).toBe("2K")
    expect(strip({ provider: "seedream-5-flash" }).currentResolution).toBe("1K")
    expect(strip({ provider: "gpt-image-2" }).currentResolution).toBe(IMAGE_RESOLUTION_OPTIONS["gpt-image-2"]![0]!.value)
  })

  it("snaps a stale size to 2K on MiniMax H3 Image, to the first listed size elsewhere", () => {
    const control = getQuickConfigs("generate-image").find((q) => q.field === "resolution")!
    const snap = (provider: string) => {
      const data = { provider, resolution: "2 MP" }
      return quickConfigSnapPatch(control, "2 MP", resolveQuickConfigOptions(control, data), data)
    }
    expect(snap("minimax-h3-image")).toEqual({ resolution: "2K" })
    expect(snap("seedream-5-5")).toEqual({ resolution: "2K" })
    expect(snap("gpt-image-2")).toEqual({ resolution: "1K" })
  })
})

describe("a published app's size field", () => {
  // Only Generate Image exposes a size field to a published app (`renderGenerateImage`).
  const renderSize = (provider: string) => {
    const onChange = vi.fn()
    render(<ConfigFieldRenderer nodeType="generate-image" field="resolution" value={undefined} nodeData={{ provider }} onChange={onChange} />)
    return onChange
  }

  it("writes 2K for an unset size on MiniMax H3 Image and Seedream 5.5, the first listed size elsewhere", () => {
    expect(renderSize("minimax-h3-image")).toHaveBeenCalledWith("2K")
    expect(renderSize("seedream-5-5")).toHaveBeenCalledWith("2K")
    expect(renderSize("gpt-image-2")).toHaveBeenCalledWith("1K")
  })
})

describe("8K on the run strip", () => {
  it("snaps to the model's largest size; other stale values as before", () => {
    const control = getQuickConfigs("generate-image").find((q) => q.field === "resolution")!
    const data = { provider: "nano-banana-pro", resolution: "8K" }
    expect(quickConfigSnapPatch(control, "8K", resolveQuickConfigOptions(control, data), data)).toEqual({ resolution: "4K" })
    const stale = { provider: "nano-banana-pro", resolution: "2 MP" }
    expect(quickConfigSnapPatch(control, "2 MP", resolveQuickConfigOptions(control, stale), stale)).toEqual({ resolution: "1K" })
  })
})

// Seedream 5.5's 3K (decided 2026-12-19): offered on both of its models, used
// only when picked, and offered by no other model.
describe("Seedream 5.5's 3K in the editor", () => {
  const control = getQuickConfigs("generate-image").find((q) => q.field === "resolution")!

  it("the size menu and the run strip list 3K on both Seedream 5.5 models, and nowhere else", () => {
    for (const provider of SEEDREAM_5_5) {
      expect(IMAGE_RESOLUTION_OPTIONS[provider]!.map((o) => o.value), provider).toEqual(["1K", "1.5K", "2K", "3K"])
      expect(resolveQuickConfigOptions(control, { provider }).map((o) => o.value), provider).toContain("3K")
    }
    for (const [provider, options] of Object.entries(IMAGE_RESOLUTION_OPTIONS)) {
      if (SEEDREAM_5_5.includes(provider)) continue
      expect(options.map((o) => o.value), provider).not.toContain("3K")
    }
  })

  it("3K is kept on Seedream 5.5; 8K there snaps to 2K, not 3K", () => {
    const kept = { provider: "seedream-5-5", resolution: "3K" }
    expect(quickConfigSnapPatch(control, "3K", resolveQuickConfigOptions(control, kept), kept)).toBeUndefined()
    const eight = { provider: "seedream-5-5", resolution: "8K" }
    expect(quickConfigSnapPatch(control, "8K", resolveQuickConfigOptions(control, eight), eight)).toEqual({ resolution: "2K" })
  })

  it("a 3K left on a node moved to another model snaps as any size that model does not list", () => {
    for (const provider of ["nano-banana-pro", "minimax-h3-image", "gpt-image-2"]) {
      const three = { provider, resolution: "3K" }
      const stale = { provider, resolution: "2 MP" }
      expect(quickConfigSnapPatch(control, "3K", resolveQuickConfigOptions(control, three), three), provider)
        .toEqual(quickConfigSnapPatch(control, "2 MP", resolveQuickConfigOptions(control, stale), stale))
    }
  })
})
