/**
 * The gate before any hold of a model served only by a route
 * (lib/route-only-gate.ts): a run its route request cannot carry is refused
 * before anything is held, in words the person can act on. Per lane: the
 * lanes its send carries go ahead; every other lane (a lip sync, an extend,
 * an edit, a pro run, a character's or a location's picture, a hold no route
 * admission sees) is refused as a step it is not run on; a setting the model
 * offers that the request has no field for is refused naming it; another
 * model's settings left on the node never refuse (they are dropped at the
 * send). Against the test-only fixtures.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } from "../../__tests__/helpers/route-only-fixture.js"
import { routeOnlyHoldRefusal, routeOnlyModelOfPriceId } from "../route-only-gate.js"
import { buildVideoCreditModelIdentifier, resolveNormalizedImageGen } from "@nodaro/shared/credits"
import { plainEntityCreditIdentifier, resolveEntityImageCreditIdentifier } from "../entity-credit-identifier.js"
import { ROUTE_REFUSAL_MESSAGES } from "../video-route-refusal.js"

const VIDEO_PRICE = ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID
const IMAGE_PRICE = ROUTE_ONLY_FIXTURE_IMAGE
const FRAME = "https://media.example/jobs/j-1/start.png"

const catalog = MODEL_CATALOG as Record<string, ModelCatalogEntry>
const saved = { video: catalog[ROUTE_ONLY_FIXTURE_VIDEO]!, image: catalog[ROUTE_ONLY_FIXTURE_IMAGE]! }
afterEach(() => {
  catalog[ROUTE_ONLY_FIXTURE_VIDEO] = saved.video
  catalog[ROUTE_ONLY_FIXTURE_IMAGE] = saved.image
})

describe("which holds it judges", () => {
  it("reads the model from the price id's head, and only a model served only by a route", () => {
    expect(routeOnlyModelOfPriceId(VIDEO_PRICE)).toBe(ROUTE_ONLY_FIXTURE_VIDEO)
    expect(routeOnlyModelOfPriceId(`${ROUTE_ONLY_FIXTURE_IMAGE}:2K`)).toBe(ROUTE_ONLY_FIXTURE_IMAGE)
    expect(routeOnlyModelOfPriceId("seedance-2-5:8s:720p")).toBeUndefined()
    expect(routeOnlyModelOfPriceId("")).toBeUndefined()
    expect(routeOnlyHoldRefusal({ priceId: "seedance-2-5:8s:720p", jobType: "lip-sync", input: {}, unseen: "metered" })).toBeNull()
  })

  it("finds the model in every price id the run routes build for it, so no lane slips past the gate", () => {
    // A video run's id, at its length, sound and size.
    expect(routeOnlyModelOfPriceId(buildVideoCreditModelIdentifier(ROUTE_ONLY_FIXTURE_VIDEO, 5, true, "image-to-video", undefined, "720p"))).toBe(ROUTE_ONLY_FIXTURE_VIDEO)
    // A picture's id, with a size, with references, and as an image-to-image run.
    for (const opts of [{ refCount: 0 }, { refCount: 0, resolution: "2K" }, { refCount: 2 }, { refCount: 1, swapToI2i: false, resolution: "1K" }]) {
      expect(routeOnlyModelOfPriceId(resolveNormalizedImageGen({ provider: ROUTE_ONLY_FIXTURE_IMAGE, ...opts }).identifier)).toBe(ROUTE_ONLY_FIXTURE_IMAGE)
    }
    // A character's, object's, creature's or location's picture, and a surround fill.
    expect(routeOnlyModelOfPriceId(resolveEntityImageCreditIdentifier({ provider: ROUTE_ONLY_FIXTURE_IMAGE, resolution: "2K" }))).toBe(ROUTE_ONLY_FIXTURE_IMAGE)
    expect(routeOnlyModelOfPriceId(plainEntityCreditIdentifier(ROUTE_ONLY_FIXTURE_IMAGE, 0))).toBe(ROUTE_ONLY_FIXTURE_IMAGE)
    expect(routeOnlyModelOfPriceId(plainEntityCreditIdentifier(ROUTE_ONLY_FIXTURE_IMAGE, 1))).toBe(ROUTE_ONLY_FIXTURE_IMAGE)
  })
})

describe("the lanes its route send carries go ahead", () => {
  it.each([
    ["a text to video run", VIDEO_PRICE, "text-to-video", { prompt: "a cat" }],
    ["an image to video run", VIDEO_PRICE, "image-to-video", { prompt: "a cat", imageUrl: FRAME }],
    ["a picture", IMAGE_PRICE, "generate-image", { prompt: "a cat" }],
    ["a picture from pictures", IMAGE_PRICE, "image-to-image", { prompt: "a cat", imageUrls: [FRAME] }],
    // The edit lane (decided 2026-12-21): its picture and its ratio are carried (lib/image-route-request.ts).
    ["a picture edit", IMAGE_PRICE, "edit-image", { prompt: "a hat", imageUrl: FRAME, aspectRatio: "16:9" }],
  ])("%s", (_name, priceId, jobType, input) => {
    expect(routeOnlyHoldRefusal({ priceId, jobType, input })).toBeNull()
  })

  it("with another model's settings left on the node (dropped at the send, never a refusal)", () => {
    const video = { prompt: "a cat", cfgScale: 0.5, mode: "pro", cameraFixed: true, grokMode: "spicy", videoTrimStart: 1, nsfwChecker: true, webSearch: true, seed: 4, fps: 30, negativePrompt: "blur" }
    expect(routeOnlyHoldRefusal({ priceId: VIDEO_PRICE, jobType: "image-to-video", input: video })).toBeNull()
    const image = { prompt: "a cat", negativePrompt: "blur", styleType: "anime", quality: "high", seed: 2, outputFormat: "gif", extraParams: { x: 1 } }
    expect(routeOnlyHoldRefusal({ priceId: IMAGE_PRICE, jobType: "generate-image", input: image })).toBeNull()
  })
})

describe("every other lane is refused before the hold, as a step it is not run on", () => {
  it.each([
    ["a lip sync", VIDEO_PRICE, "lip-sync"],
    ["an extend", VIDEO_PRICE, "extend-video"],
    ["a video edit", VIDEO_PRICE, "video-to-video"],
    ["a pro run", VIDEO_PRICE, "generate-video-pro"],
    ["a pro edit", VIDEO_PRICE, "edit-video-pro"],
    ["a voiced run on a model that does not take the track as reference audio", VIDEO_PRICE, "voiced-video"],
    ["a character's face", IMAGE_PRICE, "generate-face"],
    ["a location's continuation", IMAGE_PRICE, "generate-surround-continuation"],
    ["a job of no known type", IMAGE_PRICE, undefined],
  ])("%s", (_name, priceId, jobType) => {
    const refusal = routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "a cat" } })
    expect(refusal).toMatchObject({ reason: "step_not_offered", status: 422, priceId, message: ROUTE_REFUSAL_MESSAGES.step_not_offered })
  })

  it.each([["metered"], ["covered"], ["pre-admitted"]] as const)("a %s hold, which no route admission sees", (unseen) => {
    expect(routeOnlyHoldRefusal({ priceId: VIDEO_PRICE, jobType: "image-to-video", input: {}, unseen })?.reason).toBe("step_not_offered")
  })

  it.each([
    ["a mask", { maskUrl: "https://media.example/m.png" }],
    ["a base picture to edit", { baseImageUrl: FRAME }],
  ])("a picture run with %s: an edit", (_name, extra) => {
    expect(routeOnlyHoldRefusal({ priceId: IMAGE_PRICE, jobType: "generate-image", input: { prompt: "a cat", ...extra } })?.reason).toBe("step_not_offered")
  })
})

describe("a setting the model offers that the request cannot carry is refused, naming it", () => {
  it("web search on, HDR: named; their off values go ahead", () => {
    catalog[ROUTE_ONLY_FIXTURE_VIDEO] = { ...saved.video, features: [...(saved.video.features ?? []), "google-search", "hdr"] }
    expect(routeOnlyHoldRefusal({ priceId: VIDEO_PRICE, jobType: "image-to-video", input: { webSearch: true } }))
      .toMatchObject({ reason: "setting_not_offered", setting: "Web search", status: 422 })
    expect(routeOnlyHoldRefusal({ priceId: VIDEO_PRICE, jobType: "text-to-video", input: { dynamicRange: "hdr" } })?.setting).toBe("HDR")
    expect(routeOnlyHoldRefusal({ priceId: VIDEO_PRICE, jobType: "text-to-video", input: { webSearch: false, dynamicRange: "sdr" } })).toBeNull()
  })

  it("a GIF on a picture model that offers one", () => {
    catalog[ROUTE_ONLY_FIXTURE_IMAGE] = { ...saved.image, outputFormats: ["png", "gif"] }
    const refusal = routeOnlyHoldRefusal({ priceId: IMAGE_PRICE, jobType: "generate-image", input: { outputFormat: "gif" } })
    expect(refusal).toMatchObject({ reason: "setting_not_offered", setting: "Output format" })
    expect(refusal?.message).toContain('"Output format"')
    expect(routeOnlyHoldRefusal({ priceId: IMAGE_PRICE, jobType: "generate-image", input: { outputFormat: "png" } })).toBeNull()
  })
})
