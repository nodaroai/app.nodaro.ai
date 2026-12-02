/**
 * While purchases are paused on an account, every way to buy answers `403
 * purchase_locked` as a coded refusal (`{ error: { code, message } }`). Each
 * call turns it into a PurchaseLockedError carrying the pause notice, so the
 * person reads why and not a generic failure (or the refusal object printed
 * as text); a bare-sentence refusal on the same routes stays a plain Error.
 * Same harness as api-change-plan.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockGetSession = vi.fn()

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: mockGetSession },
  }),
}))

import { PurchaseLockedError, changePlan, createCheckoutSession, createLoadSession, getManageSubscriptionUrl } from "../api"
import { purchaseFailureMessage } from "../purchase-refusal"
import { useLocaleStore } from "../locale-store"
import { he } from "../i18n/he"

const NOTICE = "Purchases are paused on this account for now. Please try again later, or contact support."
const LOCKED = { error: { code: "purchase_locked", message: NOTICE } }

function answer(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({ ok: status < 400, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) })
}

const caught = (call: Promise<unknown>) => call.catch((e: unknown) => e)

beforeEach(() => {
  mockGetSession.mockReset()
  mockGetSession.mockResolvedValue({ data: { session: null } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  useLocaleStore.setState({ locale: "en" })
})

describe("a purchase refused while purchases are paused", () => {
  const calls: Record<string, () => Promise<unknown>> = {
    "a checkout": () => createCheckoutSession({ priceId: "price_basic" }),
    "a credit load": () => createLoadSession({ amountUsd: 20 }),
    "a plan upgrade": () => changePlan("user-1", "price_pro"),
    "the billing portal": () => getManageSubscriptionUrl("user-1"),
  }

  for (const [name, call] of Object.entries(calls)) {
    it(`${name} throws PurchaseLockedError with the pause notice`, async () => {
      vi.stubGlobal("fetch", answer(403, LOCKED))
      const err = await caught(call())
      expect(err).toBeInstanceOf(PurchaseLockedError)
      expect((err as Error).message).toBe(NOTICE)
      expect((err as Error).message).not.toContain("[object")
    })
  }

  it("is told in the interface language", async () => {
    useLocaleStore.setState({ locale: "he" })
    vi.stubGlobal("fetch", answer(403, LOCKED))
    const err = await caught(createCheckoutSession({ priceId: "price_basic" }))
    expect(err).toBeInstanceOf(PurchaseLockedError)
    expect((err as Error).message).toContain(he["apiErr.reason.purchaseLocked"])
    expect((err as Error).message).not.toContain(NOTICE)
  })
})

describe("any other refusal on the same routes", () => {
  it("a checkout and a credit load keep the server's sentence in a plain Error", async () => {
    vi.stubGlobal("fetch", answer(400, { error: "Invalid price" }))
    for (const call of [() => createCheckoutSession({ priceId: "nope" }), () => createLoadSession({ amountUsd: 20 })]) {
      const err = await caught(call())
      expect(err).not.toBeInstanceOf(PurchaseLockedError)
      expect((err as Error).message).toBe("Invalid price")
    }
  })

  it("a body that is not JSON falls back to the call's own headline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502, json: () => Promise.reject(new Error("not json")) }))
    const err = await caught(createCheckoutSession({ priceId: "price_basic" }))
    expect(err).not.toBeInstanceOf(PurchaseLockedError)
    expect((err as Error).message).toBe("Failed to create checkout session")
  })

  it("the billing portal still answers null: no portal yet, another coded refusal, or a body that is not JSON", async () => {
    vi.stubGlobal("fetch", answer(404, { error: "No Stripe customer found" }))
    expect(await getManageSubscriptionUrl("user-1")).toBeNull()
    vi.stubGlobal("fetch", answer(403, { error: { code: "forbidden", message: "Session only." } }))
    expect(await getManageSubscriptionUrl("user-1")).toBeNull()
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502, json: () => Promise.reject(new Error("not json")) }))
    expect(await getManageSubscriptionUrl("user-1")).toBeNull()
  })
})

describe("a run refused while spending is paused", () => {
  it("has its own sentence in the interface language, and is not the blocked-account answer", async () => {
    const { apiErrorMessage, apiErrorReasonKey } = await import("../api-error-copy")
    expect(apiErrorReasonKey("spending_paused")).toBe("apiErr.reason.spendingPaused")
    expect(apiErrorReasonKey("spending_paused")).not.toBe(apiErrorReasonKey("access_blocked"))
    useLocaleStore.setState({ locale: "he" })
    expect(apiErrorMessage({ code: "spending_paused", serverMessage: "Your account is paused for now.", fallbackKey: "apiErr.changePlan" })).toContain(he["apiErr.reason.spendingPaused"])
  })
})

describe("what a purchase surface shows", () => {
  it("the pause notice for a paused account, its own line for anything else", () => {
    expect(purchaseFailureMessage(new PurchaseLockedError(NOTICE), "Failed to open checkout")).toBe(NOTICE)
    expect(purchaseFailureMessage(new Error("Invalid price"), "Failed to open checkout")).toBe("Failed to open checkout")
    expect(purchaseFailureMessage("not an error", "Failed to open checkout")).toBe("Failed to open checkout")
    expect(purchaseFailureMessage(undefined, "Failed to open checkout")).toBe("Failed to open checkout")
  })
})
