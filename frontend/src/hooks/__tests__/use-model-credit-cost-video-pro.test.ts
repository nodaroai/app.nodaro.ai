/**
 * The price of a Generate Video Pro run rides the same price cache as every
 * model id (`lib/video-pro-quote.ts`): the prefetch asks its own endpoint, never
 * the batch of model prices, and the cache answers its credits. What the server
 * refuses is not asked again; a failure that says nothing about the request is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ batch: vi.fn(), pro: vi.fn(), clips: vi.fn() }))
vi.mock("@/lib/api", () => ({
  fetchBatchModelCreditCosts: api.batch,
  estimateVideoProCredits: api.pro,
  estimateSeedanceRefCredits: api.clips,
  getModelCreditCost: vi.fn(),
}))
vi.mock("@/lib/edition", () => ({ hasCredits: () => true }))

import { queryClient } from "@/lib/query-client"
import { seedanceRefQuoteKey } from "@/lib/seedance-ref-quote-key"
import { videoProQuoteKey } from "@/lib/video-pro-quote"
import type { GenerateVideoProNodeData } from "@/types/nodes"
import { QUOTE_RETRY_BACKOFF_MS, forgetUnpricedModels, getCachedModelCredits, isModelUnpriced, isQuoteKey, prefetchModelCreditCosts } from "../use-model-credit-cost"

const KEY = videoProQuoteKey({ provider: "kling-4", duration: 24, segmentMode: "long" } as GenerateVideoProNodeData)
const CLIPS = seedanceRefQuoteKey({ provider: "seedance-2-5", duration: 8, referenceVideoUrls: ["https://cdn.example/clip.mp4"] })
const refusal = (code: string) => Object.assign(new Error("refused"), { code })

beforeEach(() => {
  queryClient.clear()
  forgetUnpricedModels()
  api.batch.mockReset().mockImplementation(async (ids: string[]) => ({ data: Object.fromEntries(ids.map((id) => [id, 7])), missing: [] }))
  api.pro.mockReset().mockResolvedValue({ credits: 1911, upperBound: true })
  api.clips.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("price cache: a Generate Video Pro run", () => {
  it("is asked of its own endpoint with the run's settings, once, and answers its credits", async () => {
    await prefetchModelCreditCosts(["kling-4", KEY])
    expect(api.batch.mock.calls).toEqual([[["kling-4"]]])
    expect(api.pro).toHaveBeenCalledWith(expect.objectContaining({ provider: "kling-4", duration: 24, segmentMode: "long", renderMethod: "keyframes" }))
    expect([getCachedModelCredits("kling-4"), getCachedModelCredits(KEY)]).toEqual([7, 1911])

    await prefetchModelCreditCosts([KEY])
    expect(api.pro).toHaveBeenCalledTimes(1)
  })

  it("is one of the prices a signed-in person alone is answered; a model's row is not", () => {
    expect([KEY, CLIPS, "kling-4", "kling-4:8s:720p"].map(isQuoteKey)).toEqual([true, true, false, false])
  })

  it("refused by the server: not asked again this session", async () => {
    api.pro.mockRejectedValue(refusal("route_cannot_take_request"))
    await prefetchModelCreditCosts([KEY])
    await prefetchModelCreditCosts([KEY])
    expect(api.pro).toHaveBeenCalledTimes(1)
    expect([getCachedModelCredits(KEY), isModelUnpriced(KEY)]).toEqual([undefined, true])
  })

  it("lost on the way: asked again once its back-off has passed", async () => {
    // The clock alone is faked: the back-off reads Date.now(), the query client keeps its own timers.
    vi.useFakeTimers({ toFake: ["Date"] })
    api.pro.mockRejectedValueOnce(new Error("network"))
    await prefetchModelCreditCosts([KEY])
    await prefetchModelCreditCosts([KEY])
    expect(api.pro).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + QUOTE_RETRY_BACKOFF_MS)
    await prefetchModelCreditCosts([KEY])
    expect(getCachedModelCredits(KEY)).toBe(1911)
  })
})

describe("price cache: a person whose sign-in lapsed", () => {
  it.each([["a Pro video", KEY, api.pro], ["a run with reference clips", CLIPS, api.clips]])("%s is asked again after they sign in", async (_name, key, asked) => {
    asked.mockRejectedValueOnce(refusal("unauthorized"))
    await prefetchModelCreditCosts([key])
    expect(isModelUnpriced(key)).toBe(false)
    asked.mockResolvedValue({ credits: 440, min: 440, exact: true })
    await prefetchModelCreditCosts([key])
    expect(getCachedModelCredits(key)).toBe(440)
  })
})
