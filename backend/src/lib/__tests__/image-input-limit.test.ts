import { describe, it, expect } from "vitest"
import { KLING_IMAGE_4_MAX_PICTURES, isKlingImage4 } from "@nodaro/shared/model-catalog"
import {
  DEFAULT_REQUEST_IMAGE_LIMIT,
  IMAGE_GEN_PROVIDERS,
  MAX_REQUEST_IMAGE_LIMIT,
  hasOwnRequestImageLimit,
  refusesImagesOverLimitOn,
} from "@nodaro/shared/models"
import { imageInputLimitProblem, structuredReferenceListLimit } from "../image-input-limit.js"

/**
 * How many `connectedReferences` / `referenceOrder` entries one image request
 * may carry (decided 2026-11-15): the largest limit any model has when every
 * model it runs refuses a request over its own limit, the default limit,
 * exactly as before, otherwise.
 */
describe("structuredReferenceListLimit", () => {
  it.each([
    "gpt-image-2-6-flare",
    "gpt-image-2-6-sunburst",
    "minimax-h3-image",
    "seedream-5-5",
    "flux-3-klein",
    "gpt-image-2-6-flare-i2i",
    "seedream-5-5-i2i",
  ])("%s, a model with a request image limit of its own: the largest limit any model has", (model) => {
    expect(structuredReferenceListLimit([model])).toBe(MAX_REQUEST_IMAGE_LIMIT)
  })

  it.each(["nano-banana-pro", "gpt-image-2", "gpt-image-2-5-flare", "flux-2-pro"])(
    "%s, a model held to the default limit: the default limit",
    (model) => {
      expect(structuredReferenceListLimit([model])).toBe(DEFAULT_REQUEST_IMAGE_LIMIT)
    },
  )

  it("several models: the largest limit only when every one has a limit of its own", () => {
    expect(structuredReferenceListLimit(["gpt-image-2-6-flare", "seedream-5-5"])).toBe(MAX_REQUEST_IMAGE_LIMIT)
    expect(structuredReferenceListLimit(["gpt-image-2-6-flare", "nano-banana-pro"])).toBe(DEFAULT_REQUEST_IMAGE_LIMIT)
  })

  it("no model, or one that is not named: the default limit", () => {
    expect(structuredReferenceListLimit([])).toBe(DEFAULT_REQUEST_IMAGE_LIMIT)
    expect(structuredReferenceListLimit([undefined])).toBe(DEFAULT_REQUEST_IMAGE_LIMIT)
  })

  // The rule reads `refusesImagesOverLimitOn(…, "request")`, the gate the
  // handler's count and `oversizedImageArraysProblem` read; on every image
  // model today it is exactly "has a request image limit of its own".
  it("follows exactly the models with a request image limit of its own", () => {
    for (const model of IMAGE_GEN_PROVIDERS) {
      expect(refusesImagesOverLimitOn(model, "request"), model).toBe(hasOwnRequestImageLimit(model))
      // Kling Image 4.0 alone counts items: its picture lists reach 10 subjects of 4 views.
      expect(structuredReferenceListLimit([model]), model).toBe(
        isKlingImage4(model) ? KLING_IMAGE_4_MAX_PICTURES : hasOwnRequestImageLimit(model) ? MAX_REQUEST_IMAGE_LIMIT : DEFAULT_REQUEST_IMAGE_LIMIT,
      )
    }
  })
})

// Nano Banana 3 takes 13 images beside its own mask, 14 without (its catalog
// `maskedEdit`, decided 2026-12-19): refused before the hold on both kinds of run.
describe("imageInputLimitProblem with a mask", () => {
  it.each(["request", "workflow"] as const)("refuses a masked Nano Banana 3 %s with 14 images, saying how many to remove", (run) => {
    expect(imageInputLimitProblem("nano-banana-3", 13, run, { masked: true })).toBeNull()
    expect(imageInputLimitProblem("nano-banana-3", 14, run, { masked: true })).toEqual({
      code: "validation_error",
      message: "Nano Banana 3 takes at most 13 input images with a mask, the source image included, and this run would send 14: remove 1.",
    })
  })

  it("keeps 14 without a mask, and its own message over that", () => {
    expect(imageInputLimitProblem("nano-banana-3", 14, "request")).toBeNull()
    expect(imageInputLimitProblem("nano-banana-3", 15, "request")?.message).toBe(
      "Nano Banana 3 takes at most 14 input images, the source or base image included, and this run would send 15: remove 1.",
    )
  })

  it("leaves a model whose limit a mask does not move as it was", () => {
    expect(imageInputLimitProblem("gpt-image-2-6-flare-i2i", 16, "request", { masked: true })).toBeNull()
    expect(imageInputLimitProblem("gpt-image-2-6-flare-i2i", 17, "request", { masked: true })?.message).not.toMatch(/with a mask/)
  })
})
