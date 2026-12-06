import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PRICING_PAGE } from "@/app/pricing/__tests__/pricing-page.fixture"

/**
 * `getPricingPage`: the pricing page's answer is waited for 8 seconds, and
 * used only on its contract and in its shape; otherwise the page shows the
 * plans list's figures (a `PricingPageUnreadableError`, never retried). A
 * refusal stays the server's (`BillingPlansError`).
 */

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
}))

import { BillingPlansError, getPricingPage, PRICING_PAGE_TIMEOUT_MS, PricingPageUnreadableError } from "../api"

const answering = (body: unknown, status = 200) =>
  vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response)

beforeEach(() => {
  vi.useRealTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function unreadable(body: unknown): Promise<PricingPageUnreadableError> {
  vi.stubGlobal("fetch", answering(body))
  return getPricingPage().then(
    () => {
      throw new Error("it was used")
    },
    (err: PricingPageUnreadableError) => err,
  )
}

describe("the pricing page's answer", () => {
  it("is read from GET /v1/billing/pricing-page and used as it came", async () => {
    const fetchMock = answering(PRICING_PAGE)
    vi.stubGlobal("fetch", fetchMock)
    expect(await getPricingPage()).toEqual(PRICING_PAGE)
    expect(fetchMock.mock.calls[0]![0]).toBe("/v1/billing/pricing-page")
  })

  it("keeps the model rows as they came", async () => {
    const row = { priceId: "veo3", credits: 1100, extra: "kept" }
    vi.stubGlobal("fetch", answering({ ...PRICING_PAGE, tableModels: [row] }))
    expect((await getPricingPage()).tableModels).toEqual([row])
  })

  it.each([
    ["on another contract", { ...PRICING_PAGE, contract: 2 }],
    ["with no plans", { ...PRICING_PAGE, plans: undefined }],
    ["with a price as text", { ...PRICING_PAGE, plans: [{ ...PRICING_PAGE.plans[0], monthly: { ...PRICING_PAGE.plans[0]!.monthly, price: "12" } }] }],
    ["with a plan's price id missing", { ...PRICING_PAGE, plans: [{ ...PRICING_PAGE.plans[0], yearly: { ...PRICING_PAGE.plans[0]!.yearly, priceId: undefined } }] }],
    ["with a pack's credits missing", { ...PRICING_PAGE, packs: [{ ...PRICING_PAGE.packs[0], credits: undefined }] }],
    ["with no facts", { ...PRICING_PAGE, facts: undefined }],
    ["that is not an object", "<html>"],
  ])("is not used %s", async (_, body) => {
    const err = await unreadable(body)
    expect(err).toBeInstanceOf(PricingPageUnreadableError)
    expect(err.reason).toBe("shape")
  })

  it("is given up after 8 seconds", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
      ),
    )
    const read = getPricingPage().catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(PRICING_PAGE_TIMEOUT_MS - 1)
    let settled = false
    void read.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const err = await read
    expect(PRICING_PAGE_TIMEOUT_MS).toBe(8_000)
    expect(err).toBeInstanceOf(PricingPageUnreadableError)
    expect((err as PricingPageUnreadableError).reason).toBe("timeout")
  })

  it("refused, is the server's refusal, with its words", async () => {
    vi.stubGlobal("fetch", answering({ error: { code: "self_serve_disabled", message: "Not sold here." } }, 403))
    const err = await getPricingPage().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BillingPlansError)
    expect(err).toMatchObject({ status: 403, code: "self_serve_disabled", serverMessage: "Not sold here.", message: "GET /v1/billing/pricing-page answered 403" })
  })
})
