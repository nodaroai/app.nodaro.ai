/**
 * The film pipeline's request client (lib/pipelines-api.ts) throws a failed
 * reply as `"<status>: <body>"`. A 402 from a deployment's external wallet
 * that says why or offers a next step (`external_wallet_denied`'s `reason`,
 * `offer`, `actionUrl`) is thrown as every other request throws it
 * (`throwApiError`): the message of a decline that says nothing (never its
 * body, which names the wallet's link), the refusal on the error for the
 * reason and the step a screen tells. A decline that says neither, and every
 * other failure, is thrown exactly as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockGetSession = vi.fn()

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: mockGetSession },
  }),
}))

import { pipelinesApi } from "../pipelines-api"
import { tx } from "@/lib/i18n"
import { walletOfferToastOptions, walletReasonOf, walletRefusalOf } from "@/lib/wallet-refusal-copy"

function reply(body: unknown, status: number, raw?: string) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(raw ?? JSON.stringify(body)),
  })
}

const DECLINE = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" } as const
const DECLINE_SENTENCE = "The shared wallet could not authorize this generation."
const declined = (fields: Record<string, unknown>) => ({
  error: { code: "external_wallet_denied", message: DECLINE_SENTENCE, ...fields },
})

async function failureOf(call: () => Promise<unknown>): Promise<Error> {
  try {
    await call()
  } catch (err) {
    return err as Error
  }
  throw new Error("the call did not fail")
}

beforeEach(() => {
  vi.resetAllMocks()
  mockGetSession.mockResolvedValue({ data: { session: { access_token: "test-token" } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const CALLS = [
  { name: "create (POST)", call: () => pipelinesApi.create({ story_prompt: "a lighthouse" } as never) },
  { name: "branch (POST)", call: () => pipelinesApi.branch("p1", "script") },
  { name: "regenerateKeyframe (POST)", call: () => pipelinesApi.regenerateKeyframe("p1", "sc1", "s1") },
  { name: "runSceneHelper (POST)", call: () => pipelinesApi.runSceneHelper("p1", "sc1", "audit_prompt", undefined as never) },
  { name: "get (GET)", call: () => pipelinesApi.get("p1") },
]

describe.each(CALLS)("pipelinesApi.$name — a deployment wallet's decline", ({ call }) => {
  it("that says why and offers a step throws the decline's sentence, carrying the refusal for the reason and the offer", async () => {
    vi.stubGlobal("fetch", reply(declined(DECLINE), 402))
    const err = await failureOf(call)
    expect(err.message).toBe(DECLINE_SENTENCE)
    expect(err.message).not.toContain(DECLINE.actionUrl)
    expect(err).toMatchObject({ code: "external_wallet_denied", walletRefusal: DECLINE })
    expect(walletRefusalOf(err)).toEqual(DECLINE)
    expect(walletReasonOf(err)).toBe(tx("apiErr.reason.walletDailyCap"))
    expect(walletOfferToastOptions(err)).toMatchObject({ description: tx("apiErr.reason.walletDailyCap"), action: { label: tx("apiErr.walletOffer.upgrade") } })
  })

  it("that says only why throws the decline's sentence, its reason beside it and no step to offer", async () => {
    vi.stubGlobal("fetch", reply(declined({ reason: "not_in_plan" }), 402))
    const err = await failureOf(call)
    expect(err.message).toBe(DECLINE_SENTENCE)
    expect(walletOfferToastOptions(err)).toEqual({ description: tx("apiErr.reason.walletNotInPlan") })
  })

  it("that says neither is thrown exactly as before", async () => {
    const body = declined({})
    vi.stubGlobal("fetch", reply(body, 402))
    const err = await failureOf(call)
    expect(err.message).toBe(`402: ${JSON.stringify(body)}`)
    expect(err.constructor).toBe(Error)
    expect(Object.keys(err)).toEqual([])
  })
})

describe("pipelinesApi — every other failure is thrown exactly as before", () => {
  it.each([
    { what: "a balance refusal", body: { error: { code: "insufficient_credits", message: "Not enough credits" } }, status: 402 },
    { what: "a 402 that is not JSON", body: null, status: 402, raw: "Payment Required" },
    { what: "a 402 whose error is not an object", body: { error: "external_wallet_denied" }, status: 402 },
    { what: "a wallet's fields on a reply that is not a 402", body: declined(DECLINE), status: 409 },
    { what: "a server fault", body: { error: { code: "internal_error", message: "Internal server error" } }, status: 500 },
  ])("$what", async ({ body, status, raw }) => {
    vi.stubGlobal("fetch", reply(body, status, raw))
    const err = await failureOf(() => pipelinesApi.branch("p1", "script"))
    expect(err.message).toBe(`${status}: ${raw ?? JSON.stringify(body)}`)
    expect(Object.keys(err)).toEqual([])
  })
})
