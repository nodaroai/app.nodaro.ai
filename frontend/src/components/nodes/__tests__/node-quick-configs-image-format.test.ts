/**
 * Generate Image's and Modify Image's quick-strip model pill: a user's pick
 * also writes the config panel's format fail-safe for the new model
 * (`imageFormatFailSafe`, Provider Enum Sync 12b), so a strip switch leaves no
 * format the new model does not write. A format the new model also writes is
 * kept, as the panel keeps it (decided 2026-12-19). The fail-safe snap calls
 * `write` without data and writes the provider alone.
 */
import { describe, it, expect } from "vitest"
import { getQuickConfigs, quickConfigChoicePatch } from "../node-quick-configs"
import { IMAGE_OUTPUT_FORMAT_OPTIONS, MODIFY_IMAGE_MODELS } from "@/components/editor/config-panels/model-options"

const modelPill = (type: string) => getQuickConfigs(type).find((c) => c.field === "provider")!

describe("generate-image quick-strip model pill", () => {
  const pill = modelPill("generate-image")

  it("a GIF moved to Nano Banana 3, which writes none, is cleared, and the multi-model list with it", () => {
    expect(quickConfigChoicePatch(pill, "nano-banana-3", { provider: "gpt-image-2-6-flare", outputFormat: "gif", gifFrames: 9, providers: ["a", "b"] }))
      .toStrictEqual({ provider: "nano-banana-3", outputFormat: undefined, providers: undefined })
  })

  it("a PNG moved to Nano Banana 3 is kept: it writes PNG too, as the panel keeps it", () => {
    expect(quickConfigChoicePatch(pill, "nano-banana-3", { provider: "gpt-image-2-6-flare", outputFormat: "png" }))
      .toStrictEqual({ provider: "nano-banana-3", providers: undefined })
  })

  it("Nano Banana 3's Auto moved to a model that does not write it is cleared; a transparent background with a JPEG becomes auto", () => {
    expect(quickConfigChoicePatch(pill, "gpt-image-2-6-flare", { provider: "nano-banana-3", outputFormat: "auto" }))
      .toStrictEqual({ provider: "gpt-image-2-6-flare", outputFormat: undefined, providers: undefined })
    expect(quickConfigChoicePatch(pill, "seedream-5-5", { provider: "nano-banana-3", outputFormat: "jpeg", background: "transparent" }))
      .toStrictEqual({ provider: "seedream-5-5", background: "auto", providers: undefined })
  })

  it("the fail-safe snap writes the provider alone", () => {
    expect(pill.write!("nano-banana-3")).toStrictEqual({ provider: "nano-banana-3" })
  })
})

describe("modify-image quick-strip model pill", () => {
  const pill = modelPill("modify-image")
  const offered = (MODIFY_IMAGE_MODELS as ReadonlyArray<{ value: string }>).map((m) => m.value)
  const gifWriter = offered.find((id) => IMAGE_OUTPUT_FORMAT_OPTIONS[id]?.some((o) => o.value === "gif"))!
  const noFormats = offered.find((id) => !IMAGE_OUTPUT_FORMAT_OPTIONS[id])!

  it("a format the new model does not write is cleared; one it writes is kept", () => {
    expect(gifWriter).toBeDefined()
    expect(noFormats).toBeDefined()
    expect(quickConfigChoicePatch(pill, noFormats, { provider: gifWriter, outputFormat: "gif", gifFrames: 4 }))
      .toStrictEqual({ provider: noFormats, outputFormat: undefined })
    expect(quickConfigChoicePatch(pill, gifWriter, { provider: noFormats, outputFormat: "png" }))
      .toStrictEqual({ provider: gifWriter })
  })

  it("the fail-safe snap writes the provider alone", () => {
    expect(pill.write!(noFormats)).toStrictEqual({ provider: noFormats })
  })
})
