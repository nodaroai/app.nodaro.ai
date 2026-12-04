import { describe, expect, it } from "vitest"
import { KIE_IMAGE_MODELS } from "../models.js"
import { imageModelFixedUncarried, imageRouteSendable } from "../image-route-scope.js"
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
