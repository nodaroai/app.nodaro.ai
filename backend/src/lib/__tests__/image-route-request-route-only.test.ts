/**
 * The image request of a model served only by a route (lib/image-route-request.ts
 * through lib/route-only-levers.ts), at admission and at the send: a node
 * switched from another model keeps that model's settings (a negative prompt,
 * a style type, a quality the model has no tiers of, a seed, provider extras);
 * the model does not offer them, so both sides drop them and the run is
 * offered, never failed. A setting the model offers that the request cannot
 * carry, or an edit's mask, is not offered. Against the test-only fixture.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { ROUTE_ONLY_FIXTURE_IMAGE } from "../../__tests__/helpers/route-only-fixture.js"
import { imageRouteRequestOfInput, imageRouteRequestOfSend } from "../image-route-request.js"

const JOB = "33333333-3333-4333-8333-333333333333"
const MODEL = ROUTE_ONLY_FIXTURE_IMAGE
const REF = "https://cdn.example/r.png"

const catalog = MODEL_CATALOG as Record<string, ModelCatalogEntry>
const saved = catalog[MODEL]!
afterEach(() => {
  catalog[MODEL] = saved
})

const LEFTOVERS = { negativePrompt: "blur", styleType: "anime", quality: "high", seed: 7, renderingSpeed: "turbo", extraParams: { x: 1 }, background: "transparent" }
const SEND_LEFTOVERS = { negative_prompt: "blur", style_type: "anime", quality: "high", seed: 7, rendering_speed: "turbo", background: "transparent", made_up: 1 }

describe("another model's settings left on the node", () => {
  it("are dropped at admission: the request is offered with the model's own settings", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: MODEL, prompt: "a cat", resolution: "2K", aspectRatio: "16:9", referenceImageUrls: [REF], ...LEFTOVERS }))
      .toEqual({ jobId: JOB, jobType: "generate-image", model: MODEL, prompt: "a cat", resolution: "2K", aspectRatio: "16:9", inputImageUrls: [REF] })
  })

  it("are dropped at the send, which then states the request admission offered", () => {
    const sent = imageRouteRequestOfSend({ jobId: JOB, jobType: "generate-image" }, {
      model: MODEL, prompt: "a cat", inputImageUrls: [REF], settings: { resolution: "2K", aspect_ratio: "16:9", ...SEND_LEFTOVERS },
    })
    expect(sent).toEqual({ request: { jobId: JOB, jobType: "generate-image", model: MODEL, prompt: "a cat", inputImageUrls: [REF], resolution: "2K", aspectRatio: "16:9" } })
  })

  it("a listed model's are judged as before: not offered", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "nano-banana-pro", prompt: "a cat", negativePrompt: "blur" })).toBeNull()
  })
})

describe("what the request cannot carry is not offered", () => {
  it("an edit's mask or base picture", () => {
    expect(imageRouteRequestOfInput(JOB, "image-to-image", { provider: MODEL, prompt: "red", imageUrl: REF, maskUrl: "https://cdn.example/m.png" })).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: MODEL, prompt: "red", baseImageUrl: REF })).toBeNull()
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "image-to-image" }, { model: MODEL, prompt: "red", inputImageUrls: [REF], settings: { mask_url: "https://cdn.example/m.png" } }))
      .toEqual({ uncarried: ["A mask (inpainting)"] })
  })

  it("a GIF on a model that offers one, named at the send", () => {
    catalog[MODEL] = { ...saved, outputFormats: ["png", "jpg", "gif"] }
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: MODEL, prompt: "a cat", outputFormat: "gif" })).toBeNull()
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "generate-image" }, { model: MODEL, prompt: "a cat", inputImageUrls: [], settings: { output_format: "gif" } }))
      .toEqual({ uncarried: ["Output format"] })
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "generate-image" }, { model: MODEL, prompt: "a cat", inputImageUrls: [], settings: { output_format: "jpg" } }))
      .toMatchObject({ request: { outputFormat: "jpg" } })
  })
})
