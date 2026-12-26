/**
 * What a video request sends as references, read before its handler assembles
 * them (`videoRequestRunReferences`), and the free-credit request each route
 * hands the credit check: a reference run on a model that renders it at one
 * length (VEO 3.1 Lite: 8 s) is judged on that length before anything is held
 * (decided 2026-12-25).
 */
import { describe, it, expect } from "vitest"
import type { FastifyRequest } from "fastify"
import type { ConnectedReference } from "@nodaro/shared/types"
import { videoReferenceRunLengthSec } from "@nodaro/shared/models"
import { generateVideoPricing, videoRequestRunReferences, assembleVideoConnectedReferences } from "../generate-video.js"
import { textToVideoPricing } from "../text-to-video.js"
import { freeVideoRefusal, FREE_VIDEO_LIMITS_DEFAULTS } from "../../ee/billing/free-video-limits.js"

const cref = (id: string, url: string, extra: Partial<ConnectedReference> = {}): ConnectedReference =>
  ({ id, url, source: "wired-image", defaultName: id, ...extra }) as ConnectedReference

describe("videoRequestRunReferences", () => {
  it("reads the flat list, the start frame and the declared mode", () => {
    expect(videoRequestRunReferences({ referenceImageUrls: ["https://r2/r1.png"], imageUrl: "https://img/s.png" }, "veo3_lite", "image-to-video")).toEqual({
      lane: "image-to-video", referenceImageCount: 1, generationType: undefined, hasStartFrame: true,
    })
    expect(videoRequestRunReferences({ generationType: "REFERENCE_2_VIDEO" }, "veo3_lite", "image-to-video").generationType).toBe("REFERENCE_2_VIDEO")
    expect(videoRequestRunReferences({}, "veo3_lite", "text-to-video")).toEqual({ lane: "text-to-video", referenceImageCount: 0, generationType: undefined, hasStartFrame: false })
  })

  it("counts connected references as the handler's assembly will send them", () => {
    const body = { provider: "veo3_lite", prompt: "she walks in", connectedReferences: [cref("a", "https://r2/a.png"), cref("b", "https://r2/b.png")] }
    const assembled = assembleVideoConnectedReferences({
      prompt: body.prompt, provider: body.provider, connectedReferences: body.connectedReferences, referenceVideoCount: 0, referenceAudioCount: 0,
    })
    const sent = (assembled.referenceImageUrls ?? []).length
    expect(sent).toBeGreaterThan(0)
    for (const lane of ["image-to-video", "text-to-video"] as const) {
      const run = videoRequestRunReferences(body, "veo3_lite", lane)
      expect(run.referenceImageCount).toBe(sent)
      expect(videoReferenceRunLengthSec("veo3_lite", run)).toBe(8)
    }
    // A model that takes no reference pictures is sent none, whatever is connected.
    expect(videoRequestRunReferences({ ...body, provider: "minimax" }, "minimax", "image-to-video").referenceImageCount).toBe(0)
  })
})

describe("the free-credit request each video route hands the credit check", () => {
  const judged = (pricing: typeof generateVideoPricing, body: Record<string, unknown>) => {
    const req = { body } as FastifyRequest
    pricing.modelResolver(req)
    return freeVideoRefusal(req.freeVideoRequest!, FREE_VIDEO_LIMITS_DEFAULTS)
  }
  const veo = { provider: "veo3_lite", duration: 4, resolution: "720p", prompt: "a slow push-in" }

  it("image lane: a reference run is refused, the same request with no references is not", () => {
    expect(judged(generateVideoPricing, { ...veo, imageUrl: "https://img/s.png" })).toBeNull()
    const sixSeconds = judged(generateVideoPricing, { ...veo, duration: 6, imageUrl: "https://img/s.png" })
    expect(sixSeconds).not.toBeNull()
    for (const body of [
      { ...veo, referenceImageUrls: ["https://r2/r1.png"] },
      { ...veo, imageUrl: "https://img/s.png", referenceImageUrls: ["https://r2/r1.png"] },
      { ...veo, imageUrl: "https://img/s.png", generationType: "REFERENCE_2_VIDEO" },
      { ...veo, connectedReferences: [cref("a", "https://r2/a.png")] },
    ]) {
      expect(judged(generateVideoPricing, body), JSON.stringify(body)).toEqual(sixSeconds)
    }
  })

  it("text lane: a reference run is refused, the same request with no references is not", () => {
    expect(judged(textToVideoPricing, veo)).toBeNull()
    expect(judged(textToVideoPricing, { ...veo, referenceImageUrls: ["https://r2/r1.png"] })).not.toBeNull()
    expect(judged(textToVideoPricing, { ...veo, connectedReferences: [cref("a", "https://r2/a.png")] })).not.toBeNull()
  })

  it("another model's references change nothing", () => {
    const flash = { provider: "kling-4-flash", duration: 4, resolution: "720p", prompt: "x" }
    expect(judged(generateVideoPricing, { ...flash, referenceImageUrls: ["https://r2/r1.png"] })).toEqual(judged(generateVideoPricing, flash))
  })
})

// The reader runs in the pricing chain, before the handler validates the body:
// a body the handler will refuse must reach it, never throw here.
describe("a body that is not valid is left to the handler's validation", () => {
  const malformed: unknown[][] = [[null], ["https://r2/a.png"], [42], [[]], [{}], [{ url: 5, source: 7, id: null }], [cref("a", "https://r2/a.png"), null]]

  it.each(["veo3_lite", "seedance-2-fast", "kling-4-flash", "minimax"])("%s: malformed connected references never throw, on either lane", (provider) => {
    for (const connectedReferences of malformed) {
      const body = { provider, duration: 4, resolution: "720p", prompt: "x", connectedReferences }
      for (const lane of ["image-to-video", "text-to-video"] as const) {
        expect(() => videoRequestRunReferences(body, provider, lane), JSON.stringify(connectedReferences)).not.toThrow()
      }
      for (const pricing of [generateVideoPricing, textToVideoPricing]) {
        expect(() => pricing.modelResolver({ body } as FastifyRequest), JSON.stringify(connectedReferences)).not.toThrow()
      }
    }
  })

  it("a model that declares no reference-run length is read on its flat list alone, whatever is connected", () => {
    const body = { provider: "seedance-2-fast", connectedReferences: [cref("a", "https://r2/a.png"), cref("b", "https://r2/b.png")] }
    expect(videoRequestRunReferences(body, "seedance-2-fast", "image-to-video")).toEqual({
      lane: "image-to-video", referenceImageCount: 0, generationType: undefined, hasStartFrame: false,
    })
  })

  it("a list with an entry that is no object is read on the flat list", () => {
    const body = { provider: "veo3_lite", referenceImageUrls: ["https://r2/r1.png"], connectedReferences: [cref("a", "https://r2/a.png"), null] }
    expect(videoRequestRunReferences(body, "veo3_lite", "image-to-video").referenceImageCount).toBe(1)
  })
})

