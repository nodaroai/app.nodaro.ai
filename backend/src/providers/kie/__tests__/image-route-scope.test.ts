import { describe, expect, it } from "vitest"
import { KIE_IMAGE_MODELS } from "../models.js"
import { imageModelFixedUncarried, imageRouteFormatSendable, imageRouteMaskSendable, imageRoutePriceIdSizeSendable, imageRouteSendable, imageRouteSizeSendable } from "../image-route-scope.js"
import { CARRIED_SEND_KEYS } from "../../../lib/image-route-request.js"

/**
 * A model whose own config always sends a setting the image request has no
 * field for is never offered to a route: its send would always carry it, so a
 * job priced on the route could only fail.
 */
describe("imageRouteSendable", () => {
  it("never offers a model whose config always sends a setting the request cannot carry", () => {
    for (const model of Object.keys(KIE_IMAGE_MODELS)) {
      if (imageModelFixedUncarried(model).length > 0) expect(imageRouteSendable(model), model).toBe(false)
    }
  })

  it("the upscaler that always sends an upscale factor is not offered", () => {
    const upscalers = Object.entries(KIE_IMAGE_MODELS as Readonly<Record<string, { extraParams?: Record<string, unknown> }>>)
      .filter(([, c]) => c.extraParams && "upscale_factor" in c.extraParams)
      .map(([id]) => id)
    expect(upscalers.length).toBeGreaterThan(0)
    for (const model of upscalers) expect(imageRouteSendable(model), model).toBe(false)
  })

  it("a model whose fixed settings are all carried (ratio, resolution, quality, format) is still offered", () => {
    const carriedOnly = Object.entries(KIE_IMAGE_MODELS as Readonly<Record<string, { extraParams?: Record<string, unknown> }>>)
      .filter(([, c]) => Object.keys(c.extraParams ?? {}).length > 0 && Object.keys(c.extraParams ?? {}).every((k) => k in CARRIED_SEND_KEYS))
      .map(([id]) => id)
    expect(carriedOnly.length).toBeGreaterThan(0)
    expect(carriedOnly.some((model) => imageRouteSendable(model))).toBe(true)
  })
})

/**
 * A size a model renders on its default provider only is never offered to a
 * route: Seedream 5.5's 3K (decided 2026-12-19), which the alternate route
 * does not serve. Its other sizes are offered as before.
 */
describe("imageRouteSizeSendable", () => {
  it("Seedream 5.5 at 3K is never offered, in any spelling; 1K, 1.5K, 2K and no size are", () => {
    for (const model of ["seedream-5-5", "seedream-5-5-i2i"]) {
      expect(imageRouteSizeSendable(model, "3K"), model).toBe(false)
      expect(imageRouteSizeSendable(model, "3k"), model).toBe(false)
      expect(imageRouteSizeSendable(model, " 3K "), model).toBe(false)
      for (const size of ["1K", "1.5K", "2K", undefined, ""]) expect(imageRouteSizeSendable(model, size), `${model} ${size}`).toBe(true)
    }
  })

  it("only Seedream 5.5 keeps a size off the route; every other model's sizes are as before", () => {
    const declaring = Object.entries(KIE_IMAGE_MODELS as Readonly<Record<string, { routeExcludedResolutions?: readonly string[] }>>)
      .filter(([, c]) => (c.routeExcludedResolutions ?? []).length > 0)
      .map(([id]) => id)
    expect(declaring.sort()).toEqual(["seedream-5-5", "seedream-5-5-i2i"])
    for (const model of ["nano-banana-pro", "gpt-image-2", "seedream-5-flash", "nano-banana-3"]) {
      for (const size of ["1K", "2K", "3K", "4K"]) expect(imageRouteSizeSendable(model, size), `${model} ${size}`).toBe(true)
    }
  })

  it("a price id naming 3K is never offered, as priced or as the edit it runs as; its other ids are", () => {
    expect(imageRoutePriceIdSizeSendable("seedream-5-5:3K")).toBe(false)
    expect(imageRoutePriceIdSizeSendable("seedream-5-5-i2i:3K:1ref")).toBe(false)
    expect(imageRoutePriceIdSizeSendable("seedream-5-5-i2i:3K:10ref")).toBe(false)
    expect(imageRoutePriceIdSizeSendable("seedream-5-5:2K")).toBe(true)
    expect(imageRoutePriceIdSizeSendable("seedream-5-5-i2i:1.5K:3ref")).toBe(true)
    expect(imageRoutePriceIdSizeSendable("seedream-5-5")).toBe(true)
    expect(imageRoutePriceIdSizeSendable("nano-banana-pro:2k")).toBe(true)
  })
})

/**
 * A file a model writes on its default provider only is never offered to a
 * route: Nano Banana 3's PNG and WebP (decided 2026-12-19), since the
 * alternate route writes a JPEG and takes no format. Its own default (auto,
 * carried as no format) and JPEG are offered as before.
 */
describe("imageRouteFormatSendable", () => {
  it("Nano Banana 3 asking for PNG or WebP is never offered, in any case; no format, auto and JPEG are", () => {
    for (const format of ["png", "PNG", " webp "]) expect(imageRouteFormatSendable("nano-banana-3", format), format).toBe(false)
    for (const format of [undefined, "", "auto", "jpeg"]) expect(imageRouteFormatSendable("nano-banana-3", format), String(format)).toBe(true)
  })

  it("only Nano Banana 3 keeps a format off the route; every other model's formats are as before", () => {
    const declaring = Object.entries(KIE_IMAGE_MODELS as Readonly<Record<string, { routeExcludedOutputFormats?: readonly string[] }>>)
      .filter(([, c]) => (c.routeExcludedOutputFormats ?? []).length > 0)
      .map(([id]) => id)
    expect(declaring).toEqual(["nano-banana-3"])
    for (const format of ["png", "jpeg", "webp", "gif"]) expect(imageRouteFormatSendable("gpt-image-2-6-flare", format), format).toBe(true)
  })
})

/**
 * Nano Banana 3's mask edit runs on its default provider only (decided
 * 2026-12-19): a job carrying a mask is never offered to a route. Without a
 * mask it is offered as before, and every other model's mask is as before.
 */
describe("imageRouteMaskSendable", () => {
  it("never offers a masked Nano Banana 3 job; offers it without a mask", () => {
    expect(imageRouteMaskSendable("nano-banana-3", "https://cdn.example/mask.png")).toBe(false)
    for (const mask of [undefined, "", "  "]) expect(imageRouteMaskSendable("nano-banana-3", mask), String(mask)).toBe(true)
  })

  it("only Nano Banana 3 keeps its mask off the route", () => {
    const declaring = Object.entries(KIE_IMAGE_MODELS as Readonly<Record<string, { routeExcludesMask?: true }>>)
      .filter(([, c]) => c.routeExcludesMask === true)
      .map(([id]) => id)
    expect(declaring).toEqual(["nano-banana-3"])
    for (const model of ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i", "nano-banana-pro", "not-a-model"]) {
      expect(imageRouteMaskSendable(model, "https://cdn.example/mask.png"), model).toBe(true)
    }
  })
})
