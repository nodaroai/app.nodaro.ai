/**
 * Generate Video Pro offers only the aspect ratios a pro run renders as named
 * (decided 2026-12-19): derived from the sizes a pro run renders and the ratio
 * rule each segment runs by (`gvpRendersAspectRatio`), never a hand list.
 * HappyWan Prime's UHD and DCI are 4K only, a size Pro never renders.
 */
import { describe, it, expect } from "vitest"
import { getModel } from "@nodaro/shared/model-catalog"
import { gvpRendersAspectRatio } from "@nodaro/render-rules"
import { GVP_PROVIDERS, getAspectRatiosForVideoModel, gvpAspectRatioOptions, gvpAspectRatioRunsAs } from "../model-options"
import { getQuickConfigs, quickConfigSnapPatch } from "@/components/nodes/node-quick-configs"

const values = (opts: readonly { value: string }[]) => opts.map((o) => o.value)

describe("Generate Video Pro aspect ratios", () => {
  it("HappyWan Prime: every ratio it takes but UHD and DCI", () => {
    const all = values(getAspectRatiosForVideoModel("happywan-prime"))
    expect(all).toEqual(expect.arrayContaining(["UHD", "DCI"]))
    expect(values(gvpAspectRatioOptions("happywan-prime"))).toEqual(all.filter((r) => r !== "UHD" && r !== "DCI"))
    expect(gvpRendersAspectRatio("happywan-prime", "UHD")).toBe(false)
    expect(gvpRendersAspectRatio("happywan-prime", "21:9")).toBe(true)
  })

  it("every Pro model without 4K-only ratios keeps its whole list", () => {
    for (const { value: provider } of GVP_PROVIDERS) {
      if (getModel(provider)?.limitedAspectRatios) continue
      expect(values(gvpAspectRatioOptions(provider)), provider).toEqual(values(getAspectRatiosForVideoModel(provider)))
    }
  })

  it("a stored UHD or DCI runs as 16:9 in Pro, and moves there", () => {
    expect(gvpAspectRatioRunsAs("happywan-prime", "UHD")).toBe("16:9")
    expect(gvpAspectRatioRunsAs("happywan-prime", "DCI")).toBe("16:9")
  })

  it("the run strip's Pro aspect menu reads the same rule, and its fail-safe moves a stored UHD to 16:9", () => {
    const control = getQuickConfigs("generate-video-pro").find((c) => c.field === "aspectRatio")!
    const data = { provider: "happywan-prime", aspectRatio: "UHD" }
    const options = typeof control.options === "function" ? control.options(data) : control.options
    expect(values(options)).toEqual(values(gvpAspectRatioOptions("happywan-prime")))
    expect(quickConfigSnapPatch(control, "UHD", options, data)).toEqual({ aspectRatio: "16:9" })
  })
})
