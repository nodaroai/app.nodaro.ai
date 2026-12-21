// @test-units-by-name looks up only the extend-video node type, for its default data
/**
 * The Extend Video model menu (`EXTEND_VIDEO_MODELS`, `@nodaro/render-rules`):
 * Seedance is two rows, one per model, first in the menu (decided 2026-11-11),
 * then Kling 4, then Gemini Omni Flash 1.2 (decided 2026-11-17), then VEO,
 * Runway and LTX 2.3 Pro, then PixVerse V6, then Grok;
 * new Extend nodes start on Seedance 2.5 (`EXTEND_VIDEO_DEFAULT_PROVIDER`, decided 2026-12-13).
 */
import { describe, it, expect } from "vitest"
import { EXTEND_VIDEO_DEFAULT_PROVIDER, EXTEND_VIDEO_MODELS } from "@nodaro/render-rules"
import { EXTEND_VIDEO_PROVIDERS } from "@nodaro/shared/models"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { NODE_DEFINITIONS } from "@/types/nodes"
import { withoutDeniedModels } from "../model-options"
import { isModelUnavailable } from "@/lib/surface-availability"
import { getQuickConfigs, resolveQuickConfigOptions } from "@/components/nodes/node-quick-configs"

describe("the Extend Video model menu", () => {
  it("offers them in the picker in the decided order", () => {
    expect(EXTEND_VIDEO_MODELS.map((m) => m.value)).toEqual(["seedance-2-5-extend", "seedance-2-5-flash-extend", "seedance-2-0-extend", "kling-4-extend", "gemini-omni-flash-1-2-extend", "happywan-extend", "happywan-prime-extend", "muse-video-2-extend", "veo-extend", "runway-extend", "ltx-2.3-pro", "pixverse-v6-extend", "grok-extend"])
  })

  it("names each Seedance row by its model version, and Kling 4, PixVerse V6 and Grok by their models", () => {
    const label = (value: string) => EXTEND_VIDEO_MODELS.find((m) => m.value === value)?.label
    expect(label("seedance-2-5-extend")).toBe("Seedance 2.5")
    expect(label("seedance-2-5-flash-extend")).toBe("Seedance 2.5 Flash")
    expect(label("seedance-2-0-extend")).toBe("Seedance 2.0")
    expect(label("kling-4-extend")).toBe("Kling 4")
    expect(label("gemini-omni-flash-1-2-extend")).toBe("Gemini Omni Flash 1.2")
    expect(label("pixverse-v6-extend")).toBe("PixVerse V6")
    expect(label("grok-extend")).toBe("Grok")
  })

  it("offers every extend provider and nothing else", () => {
    expect(EXTEND_VIDEO_MODELS.map((m) => m.value).sort()).toEqual([...EXTEND_VIDEO_PROVIDERS].sort())
  })

  it("starts a new Extend node on Seedance 2.5, runnable as it opens: its catalog length, 720p, nothing of VEO's", () => {
    expect(EXTEND_VIDEO_DEFAULT_PROVIDER).toBe("seedance-2-5-extend")
    const data = NODE_DEFINITIONS.find((d) => d.type === "extend-video")!.defaultData as Record<string, unknown>
    expect(data.provider).toBe(EXTEND_VIDEO_DEFAULT_PROVIDER)
    expect(data.duration).toBe(MODEL_CATALOG[EXTEND_VIDEO_DEFAULT_PROVIDER]!.defaultDuration)
    expect(data.resolution).toBe("720p")
    expect(MODEL_CATALOG[EXTEND_VIDEO_DEFAULT_PROVIDER]!.resolutions).toContain(data.resolution)
    expect(data).not.toHaveProperty("model")
    expect(data).not.toHaveProperty("seeds")
  })
})

// Muse Video 2.0 is withdrawn from Extend Video for now (decided 2026-12-20):
// its row stays (a saved node still names it), but no menu, quick strip or app
// input offers it, before the server's availability answer and after it.
describe("a withdrawn Extend Video model", () => {
  it("is withheld from the menu, kept only as a saved node's current value", () => {
    expect(isModelUnavailable("muse-video-2-extend")).toBe(true)
    const offered = withoutDeniedModels(EXTEND_VIDEO_MODELS, { nodeType: "extend-video" }).map((m) => m.value)
    expect(offered).not.toContain("muse-video-2-extend")
    expect(offered).toContain("seedance-2-5-extend")
    const kept = withoutDeniedModels(EXTEND_VIDEO_MODELS, { nodeType: "extend-video" }, "muse-video-2-extend").map((m) => m.value)
    expect(kept).toContain("muse-video-2-extend")
  })

  it("is withheld from the quick strip and app cards (`resolveQuickConfigOptions`)", () => {
    const control = getQuickConfigs("extend-video").find((q) => q.field === "provider")!
    const offered = resolveQuickConfigOptions(control, {}).map((o) => o.value)
    expect(offered).not.toContain("muse-video-2-extend")
    expect(offered).toContain("seedance-2-5-extend")
  })

  it("Muse Video 2.0 generation stays offered", () => {
    expect(isModelUnavailable("muse-video-2")).toBe(false)
  })
})
