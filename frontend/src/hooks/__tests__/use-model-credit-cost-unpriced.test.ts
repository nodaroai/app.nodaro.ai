/**
 * The batch price endpoint answers an id it prices nowhere in `missing` (a 200):
 * a speech `<model>:per-100-chars` row on an instance without length pricing,
 * an unseeded admin row. The prefetch remembers those for the session, so an
 * estimate that runs on every graph change does not ask for them again — and a
 * reader that finds no cached price quotes without it (the flat row).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const api = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: { data: {} as Record<string, number>, missing: [] as string[] },
  /** How a reference-video quote fails (its error's code; null = no code, a network failure). */
  quoteFailure: undefined as string | null | undefined,
  quotes: 0,
}))
vi.mock("@/lib/api", () => ({
  fetchBatchModelCreditCosts: vi.fn(async (models: string[]) => {
    api.calls.push(models)
    return api.answer
  }),
  estimateSeedanceRefCredits: vi.fn(async () => {
    api.quotes++
    if (api.quoteFailure !== undefined) throw Object.assign(new Error("quote failed"), api.quoteFailure === null ? {} : { code: api.quoteFailure })
    return { credits: 440, min: 440, exact: true }
  }),
  getBatchModelCreditCosts: vi.fn(),
  getModelCreditCost: vi.fn(),
}))
vi.mock("@/lib/edition", () => ({ hasCredits: () => true }))

import { queryClient } from "@/lib/query-client"
import { QUOTE_RETRY_BACKOFF_MS, forgetUnpricedModels, getCachedModelCredits, isModelUnpriced, prefetchModelCreditCosts, rememberUnpricedModels } from "../use-model-credit-cost"

const UNIT = "elevenlabs-v4:per-100-chars"

beforeEach(() => {
  queryClient.clear()
  forgetUnpricedModels()
  api.calls = []
  api.answer = { data: {}, missing: [] }
  api.quoteFailure = undefined
  api.quotes = 0
})

describe("a reference-video quote key that failed", () => {
  const KEY = `seedance-ref-quote:${JSON.stringify({ provider: "magi-2", referenceVideoUrls: [], runQuote: { type: "text-to-video", params: { provider: "magi-2", prompt: "A video." } } })}`
  // The clock alone is faked: the back-off reads Date.now(), the query client keeps its own timers.
  let now = Date.UTC(2026, 10, 30, 12)
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(now)
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const wait = (ms: number) => {
    now += ms
    vi.setSystemTime(now)
  }

  it.each([["rate_limit_exceeded"], ["internal_error"], [null]])("for a moment (%s): asked again once its back-off has passed, never remembered", async (failure) => {
    api.quoteFailure = failure
    await prefetchModelCreditCosts([KEY])
    expect(isModelUnpriced(KEY)).toBe(false)
    api.quoteFailure = undefined
    await prefetchModelCreditCosts([KEY])
    expect(api.quotes).toBe(1)
    wait(QUOTE_RETRY_BACKOFF_MS)
    await prefetchModelCreditCosts([KEY])
    expect(api.quotes).toBe(2)
    expect(getCachedModelCredits(KEY)).toBe(440)
  })

  it("rate-limited while the user types: at most one ask per back-off window, every estimate pass in between asks nothing", async () => {
    api.quoteFailure = "rate_limit_exceeded"
    // A keystroke every 200 ms for a minute and a half: each one runs the estimate (the editor's effect).
    const keystrokes = (90_000 / 200)
    for (let i = 0; i < keystrokes; i++) {
      await prefetchModelCreditCosts([KEY])
      wait(200)
    }
    // The first ask, then one per window (15 s): 90 s of typing is 6 windows.
    expect(api.quotes).toBe(Math.ceil(90_000 / QUOTE_RETRY_BACKOFF_MS))
    expect(isModelUnpriced(KEY)).toBe(false)
    // The limit lifts: the next ask after the window is answered, and an answered key is not asked again.
    api.quoteFailure = undefined
    wait(QUOTE_RETRY_BACKOFF_MS)
    await prefetchModelCreditCosts([KEY])
    expect(getCachedModelCredits(KEY)).toBe(440)
    const asked = api.quotes
    for (let i = 0; i < 20; i++) await prefetchModelCreditCosts([KEY])
    expect(api.quotes).toBe(asked)
  })

  it("refused by the server (the run's own refusal): not asked again this session", async () => {
    api.quoteFailure = "route_cannot_take_request"
    await prefetchModelCreditCosts([KEY])
    expect(isModelUnpriced(KEY)).toBe(true)
    await prefetchModelCreditCosts([KEY])
    expect(api.quotes).toBe(1)
  })
})

describe("prefetchModelCreditCosts remembers what the server prices nowhere", () => {
  it("caches the priced ids, remembers the missing ones, and never asks for a missing id again", async () => {
    api.answer = { data: { "elevenlabs-v4": 30 }, missing: [UNIT] }
    await prefetchModelCreditCosts(["elevenlabs-v4", UNIT])
    expect(getCachedModelCredits("elevenlabs-v4")).toBe(30)
    expect(getCachedModelCredits(UNIT)).toBeUndefined()
    expect(isModelUnpriced(UNIT)).toBe(true)
    expect(isModelUnpriced("elevenlabs-v4")).toBe(false)

    api.answer = { data: { flux: 5 }, missing: [] }
    await prefetchModelCreditCosts([UNIT, "flux", "elevenlabs-v4"])
    expect(api.calls).toEqual([["elevenlabs-v4", UNIT], ["flux"]])
  })

  it("a batch of only remembered ids makes no request", async () => {
    rememberUnpricedModels([UNIT])
    await prefetchModelCreditCosts([UNIT])
    expect(api.calls).toEqual([])
  })

  it("a priced unit row is cached like any other price — the flag-on answer", async () => {
    api.answer = { data: { [UNIT]: 4 }, missing: [] }
    await prefetchModelCreditCosts([UNIT])
    expect(getCachedModelCredits(UNIT)).toBe(4)
    expect(isModelUnpriced(UNIT)).toBe(false)
  })
})
