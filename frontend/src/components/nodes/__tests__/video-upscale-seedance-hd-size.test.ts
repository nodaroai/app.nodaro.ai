/**
 * Video Upscale's quick strip and Seedance 2.5 HD's finish size (decided
 * 2026-12-19): its draft is finished at 1080p (the default) or 4K, so the
 * strip's Resolution control lists the catalog's two sizes for it, shows 1080p
 * when none is set, and snaps a size it cannot take as the config panel
 * does (`normalizeVideoUpscaleResolution`): 720p becomes 1080p. A person's
 * move into Seedance 2.5 HD starts the finish at 1080p, so a size left from
 * another provider never becomes a 4K finish unseen; a node written at 4K (an
 * agent, an import, the API) is honoured, the fail-safe never moves it.
 * Kling 4.5 Preview HD and the VEO upscales have one size: no control, and a
 * stale value is cleared.
 */
import { afterEach, describe, it, expect } from "vitest"
import { getQuickConfigs, quickConfigChoicePatch, quickConfigOptionValue, quickConfigSnapPatch, resolveQuickConfigOptions } from "../node-quick-configs"
import { videoUpscaleProviderSwitchPatch } from "@/lib/video-upscale-provider-switch"
import { __resetSurfaceAvailabilityForTests } from "@/lib/surface-availability"

const resolution = () => getQuickConfigs("video-upscale").find((c) => c.field === "targetResolution")!
const provider = () => getQuickConfigs("video-upscale").find((c) => c.field === "provider")!
const snap = (value: string, data: Record<string, unknown>) =>
  quickConfigSnapPatch(resolution(), value, resolveQuickConfigOptions(resolution(), data), data)

describe("Seedance 2.5 HD's size in the quick strip", () => {
  const hd = { provider: "seedance-2-5-hd" }

  it("offers 1080p and 4K, and shows 1080p when no size is set", () => {
    expect(resolveQuickConfigOptions(resolution(), hd).map((o) => [o.value, o.label])).toEqual([["1080p", "1080p"], ["4k", "4K"]])
    expect(resolution().defaultValue).toBe("1080p")
    // Nothing is written for an unset size.
    expect(snap("", hd)).toBeUndefined()
  })

  it("keeps a size it takes", () => {
    expect(snap("4k", hd)).toBeUndefined()
    expect(snap("1080p", hd)).toBeUndefined()
  })

  it("snaps another provider's size as the config panel does", () => {
    expect(snap("720p", hd)).toEqual({ targetResolution: "1080p" })
    expect(snap("2k", hd)).toEqual({ targetResolution: "1080p" })
    expect(snap("4K", hd)).toEqual({ targetResolution: "4k" })
  })

  it("a single-size upscale has no control, and its stale value is cleared", () => {
    for (const provider of ["kling-4-5-preview-hd", "veo-1080p", "veo-4k"]) {
      expect(resolveQuickConfigOptions(resolution(), { provider }), provider).toEqual([])
      expect(snap("4k", { provider }), provider).toEqual({ targetResolution: undefined })
    }
  })
})

describe("moving a node into Seedance 2.5 HD", () => {
  it("a person's choice starts the finish at 1080p, whatever size the other provider left", () => {
    for (const from of [{ provider: "topaz", targetResolution: "4k" }, { provider: "nodaro-video-upscale", targetResolution: "4k" }, { targetResolution: "4k" }, { provider: "veo-4k" }]) {
      expect(quickConfigChoicePatch(provider(), "seedance-2-5-hd", from), JSON.stringify(from)).toEqual({ provider: "seedance-2-5-hd", targetResolution: "1080p" })
    }
  })

  it("picking it again keeps the node's size; moving to another provider writes the provider alone", () => {
    expect(quickConfigChoicePatch(provider(), "seedance-2-5-hd", { provider: "seedance-2-5-hd", targetResolution: "4k" })).toEqual({ provider: "seedance-2-5-hd" })
    expect(quickConfigChoicePatch(provider(), "veo-4k", { provider: "topaz", targetResolution: "4k" })).toEqual({ provider: "veo-4k" })
    expect(quickConfigChoicePatch(provider(), "topaz", { provider: "seedance-2-5-hd", targetResolution: "4k" })).toEqual({ provider: "topaz" })
  })

  it("a node written at 4K is honoured: the fail-safes never move its size, and the provider's own value is the provider", () => {
    const written = { provider: "seedance-2-5-hd", targetResolution: "4k" }
    expect(quickConfigSnapPatch(provider(), "seedance-2-5-hd", resolveQuickConfigOptions(provider(), written), written)).toBeUndefined()
    expect(snap("4k", written)).toBeUndefined()
    expect(quickConfigOptionValue(provider(), "seedance-2-5-hd")).toBe("seedance-2-5-hd")
  })

  it("the rule the panel and the strip share", () => {
    expect(videoUpscaleProviderSwitchPatch("seedance-2-5-hd", { provider: "topaz" })).toEqual({ targetResolution: "1080p" })
    expect(videoUpscaleProviderSwitchPatch("seedance-2-5-hd", {})).toEqual({ targetResolution: "1080p" })
    expect(videoUpscaleProviderSwitchPatch("seedance-2-5-hd", { provider: "seedance-2-5-hd" })).toBeUndefined()
    for (const next of ["topaz", "veo-1080p", "veo-4k", "kling-4-5-preview-hd", "nodaro-video-upscale", undefined]) {
      expect(videoUpscaleProviderSwitchPatch(next, { provider: "topaz" }), String(next)).toBeUndefined()
    }
  })
})

/**
 * Where the alternate route makes this deployment's Seedance 2.5 drafts and
 * does not finish them at 4K (`models.seedanceDraftFinish4k` false, decided
 * 2026-12-22), the server refuses a 4K finish before any hold: the strip
 * leaves 4K out, and a node that holds it keeps it, greyed with why, never
 * moved. Every other answer offers 4K as before.
 */
describe("Seedance 2.5 HD's 4K where the route here does not finish drafts at 4K", () => {
  afterEach(() => __resetSurfaceAvailabilityForTests(null))
  const withheld = () => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4k: false })

  it("left out of the strip; 1080p stays", () => {
    withheld()
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd" }).map((o) => o.value)).toEqual(["1080p"])
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd", targetResolution: "1080p" }).map((o) => o.value)).toEqual(["1080p"])
  })

  it("a node that holds 4K keeps it, greyed with why, and the fail-safe never moves it", () => {
    withheld()
    const held = { provider: "seedance-2-5-hd", targetResolution: "4k" }
    const options = resolveQuickConfigOptions(resolution(), held)
    expect(options.map((o) => o.value)).toEqual(["1080p", "4k"])
    expect(options[1]).toMatchObject({ value: "4k", disabled: true })
    expect(options[1]!.reason).toBeTruthy()
    expect(snap("4k", held)).toBeUndefined()
  })

  it("another provider's 4K is untouched (Topaz, Nodaro Video Upscale)", () => {
    withheld()
    expect(resolveQuickConfigOptions(resolution(), { provider: "topaz" }).map((o) => o.value)).toContain("4k")
    expect(resolveQuickConfigOptions(resolution(), { provider: "nodaro-video-upscale" }).some((o) => o.value === "4k" && !o.disabled)).toBe(true)
  })

  it("with no such answer (none yet, an older server, a route that finishes at 4K): 4K offered", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd" }).map((o) => o.value)).toEqual(["1080p", "4k"])
    __resetSurfaceAvailabilityForTests(null)
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd" }).map((o) => o.value)).toEqual(["1080p", "4k"])
  })
})
