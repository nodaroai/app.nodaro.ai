import { describe, it, expect } from "vitest"
import { upscaleFactorSnapPatch } from "../upscale-factor-snap"

describe("upscaleFactorSnapPatch — what an Upscale Image model switch writes besides the model", () => {
  it("clears an 8 (only the house model takes it) from a model with no factor list (Recraft, or no model, which runs as Recraft)", () => {
    expect(upscaleFactorSnapPatch("recraft-upscale", { upscaleFactor: "8" })).toEqual({ upscaleFactor: undefined })
    expect(upscaleFactorSnapPatch(undefined, { upscaleFactor: "8" })).toEqual({ upscaleFactor: undefined })
  })

  it("leaves a saved Recraft node's own 1/2/4 alone, as it always did", () => {
    for (const f of ["1", "2", "4"]) expect(upscaleFactorSnapPatch("recraft-upscale", { upscaleFactor: f }), f).toBeUndefined()
  })

  it("snaps a factor the model does not take to the one its run renders", () => {
    expect(upscaleFactorSnapPatch("topaz-image-upscale", { upscaleFactor: "8" })).toEqual({ upscaleFactor: "2" })
  })

  it("leaves a factor the model takes, or no factor, alone", () => {
    expect(upscaleFactorSnapPatch("nodaro-image-upscale", { upscaleFactor: "8" })).toBeUndefined()
    expect(upscaleFactorSnapPatch("topaz-image-upscale", { upscaleFactor: "1" })).toBeUndefined()
    expect(upscaleFactorSnapPatch("recraft-upscale", {})).toBeUndefined()
  })

  it("clears a target size when the node moves to or from Nano Banana 3 Upscale, whose lever it is", () => {
    // Leaving it: an 8K would otherwise become Topaz's legacy 4x.
    expect(upscaleFactorSnapPatch("topaz-image-upscale", { provider: "nano-banana-3-upscale", targetResolution: "8K" })).toEqual({ targetResolution: undefined })
    expect(upscaleFactorSnapPatch("recraft-upscale", { provider: "nano-banana-3-upscale", targetResolution: "4K", upscaleFactor: "8" }))
      .toEqual({ upscaleFactor: undefined, targetResolution: undefined })
    // Entering it: a Topaz node's legacy size is not its priced size; it starts at 2K.
    expect(upscaleFactorSnapPatch("nano-banana-3-upscale", { provider: "topaz-image-upscale", targetResolution: "8K" })).toEqual({ targetResolution: undefined })
  })

  it("leaves a target size alone when the model stays, or on a switch between the other upscalers", () => {
    expect(upscaleFactorSnapPatch("nano-banana-3-upscale", { provider: "nano-banana-3-upscale", targetResolution: "8K" })).toBeUndefined()
    expect(upscaleFactorSnapPatch("topaz-image-upscale", { provider: "recraft-upscale", targetResolution: "4K" })).toBeUndefined()
    expect(upscaleFactorSnapPatch("recraft-upscale", { provider: "nano-banana-3-upscale" })).toBeUndefined()
  })
})
