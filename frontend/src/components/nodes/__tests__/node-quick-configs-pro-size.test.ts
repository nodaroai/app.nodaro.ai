import { expect, it } from "vitest"
import { gvpRenderResolution } from "@nodaro/render-rules"
import { GVP_PROVIDERS, getVideoResolutionOptions } from "@/components/editor/config-panels/model-options"
import { getQuickConfigs, quickConfigSnapPatch, resolveQuickConfigOptions } from "../node-quick-configs"

const size = getQuickConfigs("generate-video-pro").find((c) => c.field === "resolution")!
const SIZES = [...new Set(GVP_PROVIDERS.flatMap((m) => (getVideoResolutionOptions(m.value) ?? []).map((o) => o.value)))]

/** The size a Pro node stores once its strip has been hovered. */
const hovered = (provider: string, resolution: string): string => {
  const data = { provider, resolution }
  return { ...data, ...quickConfigSnapPatch(size, resolution, resolveQuickConfigOptions(size, data), data) }.resolution
}

it.each(GVP_PROVIDERS.map((m) => m.value))("%s: hovering a Pro node leaves the size its run renders as it was", (provider) => {
  const listed = (getVideoResolutionOptions(provider) ?? []).map((o) => o.value)
  for (const stored of SIZES) {
    expect(gvpRenderResolution(provider, hovered(provider, stored)), stored).toBe(gvpRenderResolution(provider, stored))
    if (listed.includes(stored)) expect(hovered(provider, stored)).toBe(stored)
  }
})

it("a size Seedance 2 Fast has not moves to the 720p it renders, not to the first of the menu", () => {
  expect(hovered("seedance-2-fast", "1080p")).toBe("720p")
})
