import { describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ env: "staging" }))
vi.mock("../runtime-env.js", () => ({ getRuntimeEnv: () => h.env }))

const {
  IMAGE_ROUTE_STAMP_KEY,
  carriesImageRouteStamp,
  foreignImageRouteStamp,
  imageRouteRequestKey,
  imageRouteStamp,
  imageRouteStampOf,
} = await import("../image-route-decision.js")

/** An image job's signed routing decision (lib/image-route-decision.ts). */
const JOB = "33333333-3333-4333-8333-333333333333"
const fields = {
  routeId: "r-img-1",
  model: "nano-banana-pro",
  priceMode: "route" as const,
  priceId: "nano-banana-pro:2k",
  requestKey: "rk",
  quotedUsd: 0.05,
  baseCredits: 25,
  heldCredits: 28,
}

describe("image route decision", () => {
  it("verifies for the job it was signed for, in this environment", () => {
    h.env = "staging"
    const stamp = imageRouteStamp(JOB, fields)
    expect(stamp.env).toBe("staging")
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: stamp }, JOB)).toMatchObject({ ...fields, route: "alternate" })
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: imageRouteStamp(JOB, { ...fields, priceMode: "platform" }) }, JOB)?.priceMode).toBe("platform")
  })

  it("is no decision on another job, or when a field was changed after signing", () => {
    h.env = "staging"
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    const stamp = imageRouteStamp(JOB, fields)
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: stamp }, "44444444-4444-4444-8444-444444444444")).toBeUndefined()
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: { ...stamp, heldCredits: 1 } }, JOB)).toBeUndefined()
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: { ...stamp, priceMode: "platform" } }, JOB)).toBeUndefined()
    expect(err).toHaveBeenCalled()
    err.mockRestore()
    // A price mode this host does not know is no decision it can honour.
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: { ...stamp, priceMode: "other" } }, JOB)).toBeUndefined()
  })

  it("is no decision in another environment (environments share one job database)", () => {
    h.env = "production"
    const stamp = imageRouteStamp(JOB, fields)
    h.env = "staging"
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: stamp }, JOB)).toBeUndefined()
    expect(foreignImageRouteStamp({ [IMAGE_ROUTE_STAMP_KEY]: stamp })).toBe(true)
    h.env = "production"
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: stamp }, JOB)).toBeDefined()
    expect(foreignImageRouteStamp({ [IMAGE_ROUTE_STAMP_KEY]: stamp })).toBe(false)
    expect(foreignImageRouteStamp({})).toBe(false)
  })

  it("signs a wait for room with the decision; a stamp with none keeps its exact earlier shape", () => {
    h.env = "staging"
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    const waiting = imageRouteStamp(JOB, { ...fields, priceMode: "platform", waitSec: 600 })
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: waiting }, JOB)?.waitSec).toBe(600)
    // A wait changed, added or taken off after signing is no decision.
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: { ...waiting, waitSec: 1800 } }, JOB)).toBeUndefined()
    const { waitSec: _w, ...withoutWait } = waiting
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: withoutWait }, JOB)).toBeUndefined()
    const plain = imageRouteStamp(JOB, fields)
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: { ...plain, waitSec: 60 } }, JOB)).toBeUndefined()
    // A stamp with no wait carries no wait key at all.
    expect(plain).not.toHaveProperty("waitSec")
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: plain }, JOB)).not.toHaveProperty("waitSec")
    err.mockRestore()
  })

  it("never writes or honours a wait past 30 minutes, or one that is not whole positive seconds", () => {
    h.env = "staging"
    for (const waitSec of [30 * 60 + 1, 0, -5, 1.5]) {
      expect(imageRouteStamp(JOB, { ...fields, priceMode: "platform", waitSec }), String(waitSec)).not.toHaveProperty("waitSec")
    }
    expect(imageRouteStamp(JOB, { ...fields, priceMode: "platform", waitSec: 30 * 60 }).waitSec).toBe(30 * 60)
    const stamp = imageRouteStamp(JOB, { ...fields, priceMode: "platform", waitSec: 600 })
    expect(imageRouteStampOf({ [IMAGE_ROUTE_STAMP_KEY]: { ...stamp, waitSec: 99_999 } }, JOB)).toBeUndefined()
  })

  it("says whether a decision is present at all, verified or not", () => {
    expect(carriesImageRouteStamp({})).toBe(false)
    expect(carriesImageRouteStamp(null)).toBe(false)
    expect(carriesImageRouteStamp({ [IMAGE_ROUTE_STAMP_KEY]: { anything: 1 } })).toBe(true)
  })

  it("keys the priced inputs, not the prompt", () => {
    const input = { provider: "nano-banana-pro", resolution: "2k", aspectRatio: "16:9", prompt: "a cat", referenceImageUrls: ["https://cdn.example/a.png"] }
    expect(imageRouteRequestKey({ ...input, prompt: "a dog" })).toBe(imageRouteRequestKey(input))
    expect(imageRouteRequestKey({ ...input, resolution: "4k" })).not.toBe(imageRouteRequestKey(input))
    expect(imageRouteRequestKey({ ...input, referenceImageUrls: [] })).not.toBe(imageRouteRequestKey(input))
  })
})
