import { describe, it, expect } from "vitest"
import { MODEL_CATALOG, defaultImageModel, nativeAutoAspectRefusedAt, normalizeModelInput } from "@nodaro/shared/model-catalog"
import { MODIFY_IMAGE_PROVIDERS } from "@nodaro/shared/models"
import { resolveNormalizedImageGen } from "@nodaro/shared/credits"
import {
  UNSET_RATIO_IS_AUTO_EDIT_MODELS,
  aspectRatioForLoraModel,
  imageJobPhotoUrl,
  imageToImageAspectRatio,
} from "../image-auto-aspect.js"

const LISTED = [...UNSET_RATIO_IS_AUTO_EDIT_MODELS]
/** The listed models with an "auto" of their own; Muse Image 2's edit has none (its photo decides). */
const NATIVE_AUTO = LISTED.filter((id) => (MODEL_CATALOG[id]?.aspectRatios as readonly string[] | undefined)?.includes("auto"))

describe("imageToImageAspectRatio — no ratio on a GPT Image 2, 2.5 or 2.6, a MiniMax H3 Image, a Seedream 5.5 or a FLUX 3 Klein edit is 'auto'", () => {
  it("lists exactly the GPT Image 2, 2.5 and 2.6 edit models, MiniMax H3 Image's edit, Seedream 5.5's and FLUX 3 Klein's", () => {
    expect(LISTED.sort()).toEqual([
      "flux-3-klein-i2i",
      "gpt-image-2-5-flare-i2i",
      "gpt-image-2-5-sunburst-i2i",
      "gpt-image-2-6-economy-i2i",
      "gpt-image-2-6-flare-i2i",
      "gpt-image-2-6-sunburst-i2i",
      "gpt-image-2-i2i",
      "minimax-h3-image-i2i",
      "muse-image-2-i2i",
      "seedream-5-5-i2i",
    ])
    expect(LISTED.filter((id) => !NATIVE_AUTO.includes(id))).toEqual(["muse-image-2-i2i"])
    // The platform's edit default is one of them, so a request naming neither
    // a model nor a ratio is covered.
    expect(UNSET_RATIO_IS_AUTO_EDIT_MODELS.has(defaultImageModel("edit"))).toBe(true)
  })

  it.each(LISTED)("%s: a request naming no ratio asks for 'auto'", (provider) => {
    expect(imageToImageAspectRatio(provider, undefined)).toBe("auto")
    expect(imageToImageAspectRatio(provider, null)).toBe("auto")
    expect(imageToImageAspectRatio(provider, "")).toBe("auto")
  })

  it.each(LISTED)("%s: a named ratio is kept as it is", (provider) => {
    expect(imageToImageAspectRatio(provider, "1:1")).toBe("1:1")
    expect(imageToImageAspectRatio(provider, "16:9")).toBe("16:9")
    expect(imageToImageAspectRatio(provider, "auto")).toBe("auto")
  })

  it("GPT Image 2's edit resolves its 'auto' from the photo, among the provider's fifteen ratios", () => {
    // Its own auto turned a phone screenshot (about 9:19.5) into 3:4, so "auto"
    // with a photo is the nearest of the provider's ratios that renders at the
    // size asked (`autoAspectRatios`); 2.6 resolves among its listed ratios.
    expect(imageToImageAspectRatio("gpt-image-2-i2i", undefined)).toBe("auto")
    expect(MODEL_CATALOG["gpt-image-2-i2i"]?.autoAspectFromSourceImage).toBe(true)
    expect(Object.keys(MODEL_CATALOG["gpt-image-2-i2i"]?.autoAspectRatios ?? {})).toHaveLength(15)
    // 2.5 still sends its own "auto".
    for (const id of ["gpt-image-2-5-flare-i2i", "gpt-image-2-5-sunburst-i2i"]) {
      expect(MODEL_CATALOG[id]?.autoAspectFromSourceImage, id).toBeUndefined()
    }
  })

  // Muse Image 2's edit (served only by a route, decided 2026-12-21): its route takes no edit
  // without a ratio and the model has no "auto", so the photo decides: the listed ratio nearest it.
  it("Muse Image 2's edit runs an unset ratio at its listed ratio nearest the photo, or 1:1 with no photo read, at one price", () => {
    const entry = MODEL_CATALOG["muse-image-2-i2i"]!
    expect(entry.modes).toContain("i2i")
    expect(entry.aspectRatios as readonly string[]).not.toContain("auto")
    expect(MODIFY_IMAGE_PROVIDERS as readonly string[]).toContain("muse-image-2-i2i")
    const asked = imageToImageAspectRatio("muse-image-2-i2i", undefined)
    expect(asked).toBe("auto")
    expect(normalizeModelInput("muse-image-2-i2i", { aspectRatio: asked }, { sourceImage: { width: 1080, height: 1920 } }).aspectRatio).toBe("9:16")
    expect(normalizeModelInput("muse-image-2-i2i", { aspectRatio: asked }, { sourceImage: { width: 1600, height: 1200 } }).aspectRatio).toBe("4:3")
    expect(normalizeModelInput("muse-image-2-i2i", { aspectRatio: asked }).aspectRatio).toBe("1:1")
    for (const resolution of [...(entry.resolutions ?? []), undefined]) {
      const unset = resolveNormalizedImageGen({ provider: "muse-image-2-i2i", resolution, refCount: 1, swapToI2i: false, aspectRatio: undefined })
      const auto = resolveNormalizedImageGen({ provider: "muse-image-2-i2i", resolution, refCount: 1, swapToI2i: false, aspectRatio: "auto" })
      expect(auto.identifier).toBe(unset.identifier)
      expect(auto.resolution).toBe(unset.resolution)
    }
  })

  it("leaves every other model's unset ratio unset", () => {
    expect(imageToImageAspectRatio("nano-banana-edit", undefined)).toBeUndefined()
    expect(imageToImageAspectRatio("flux-kontext", undefined)).toBeUndefined()
    // The text-to-image ids are not image-to-image models.
    expect(imageToImageAspectRatio("gpt-image-2-6-flare", undefined)).toBeUndefined()
    expect(imageToImageAspectRatio(undefined, undefined)).toBeUndefined()
  })

  it.each(NATIVE_AUTO)("%s is an image-to-image model the route runs, with a native 'auto'", (provider) => {
    const entry = MODEL_CATALOG[provider]
    expect(entry, provider).toBeDefined()
    expect(entry!.modes).toContain("i2i")
    // "auto" stays on offer on every one of them (GPT Image 2's edit and 2.6
    // resolve it from the photo, `autoAspectFromSourceImage`; 2.5 sends its own).
    expect(entry!.aspectRatios).toContain("auto")
    expect(MODIFY_IMAGE_PROVIDERS as readonly string[]).toContain(provider)
  })

  // The quote is priced before the photo is read and the charge after; the
  // default must not move the price between them, or away from the price of
  // the same request naming "auto".
  it.each(NATIVE_AUTO)("%s: 'auto' prices exactly as no ratio, at every quality, size and input-image count", (provider) => {
    const entry = MODEL_CATALOG[provider]!
    const qualities: (string | undefined)[] = [...(entry.qualities ?? []), undefined]
    const resolutions: (string | undefined)[] = [...(entry.resolutions ?? []), undefined]
    const backgrounds: (string | undefined)[] = [...(entry.backgrounds ?? []), undefined]
    let cases = 0
    for (const quality of qualities) {
      for (const resolution of resolutions) {
        for (const background of backgrounds) {
          for (let refCount = 1; refCount <= 16; refCount++) {
            const base = { provider, quality, resolution, background, refCount, swapToI2i: false }
            const unset = resolveNormalizedImageGen({ ...base, aspectRatio: undefined })
            const auto = resolveNormalizedImageGen({ ...base, aspectRatio: "auto" })
            expect(auto.identifier, `${provider} ${quality}/${resolution}/${background}/${refCount}`).toBe(unset.identifier)
            expect(auto.resolution).toBe(unset.resolution)
            expect(auto.quality).toBe(unset.quality)
            if (nativeAutoAspectRefusedAt(provider, resolution)) {
              // Seedream 5.5's edit at 3K takes no "auto" (decided 2026-12-19):
              // with no photo read it goes as 1:1, at the same size and price.
              expect(auto.aspectRatio).toBe("1:1")
              expect(auto.resolution).toBe(resolution)
              continue
            }
            expect(auto.aspectRatio).toBe("auto")
            // "auto" itself is never corrected on these models at any other size.
            expect(auto.adjustments.filter((a) => a.field === "aspectRatio")).toEqual([])
            cases++
          }
        }
      }
    }
    expect(cases).toBeGreaterThanOrEqual(16)
  })
})

describe("imageJobPhotoUrl — the first image a generate-image job sends its provider", () => {
  it("is the inpaint / refine base when there is one", () => {
    expect(imageJobPhotoUrl({ baseImageUrl: "https://cdn.example.com/base.png", referenceImageUrls: ["https://cdn.example.com/ref.png"] })).toBe(
      "https://cdn.example.com/base.png",
    )
  })

  it("is otherwise the first reference", () => {
    expect(imageJobPhotoUrl({ referenceImageUrls: ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"] })).toBe("https://cdn.example.com/a.png")
    // An empty base is no base — the worker runs it as plain references.
    expect(imageJobPhotoUrl({ baseImageUrl: "", referenceImageUrls: ["https://cdn.example.com/a.png"] })).toBe("https://cdn.example.com/a.png")
  })

  it("is nothing when the job sends no image", () => {
    expect(imageJobPhotoUrl({})).toBeUndefined()
    expect(imageJobPhotoUrl({ referenceImageUrls: [] })).toBeUndefined()
    expect(imageJobPhotoUrl({ referenceImageUrls: [""] })).toBeUndefined()
    expect(imageJobPhotoUrl({ baseImageUrl: 42, referenceImageUrls: "https://cdn.example.com/a.png" })).toBeUndefined()
  })
})

describe("aspectRatioForLoraModel — a trained character model takes no 'auto'", () => {
  it("omits 'auto' so the model draws its own default", () => {
    expect(aspectRatioForLoraModel("auto")).toBeUndefined()
    expect(aspectRatioForLoraModel(" Auto ")).toBeUndefined()
  })

  it("passes every other value through unchanged", () => {
    expect(aspectRatioForLoraModel("16:9")).toBe("16:9")
    expect(aspectRatioForLoraModel(undefined)).toBeUndefined()
  })
})
