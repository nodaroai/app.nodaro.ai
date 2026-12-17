// @test-units-by-name names no node type: it reserves a job by the price id it names
/**
 * A deployment's external wallet declining a run, through the credit guard's
 * reservation (the route path every generation takes): the 402
 * `external_wallet_denied` carries the wallet's `reason`, and its `offer` with
 * its `actionUrl`, beside the fixed code and message — each only when kept —
 * and a decline without them answers exactly the body it always did.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const { mockFrom, tableResponses } = vi.hoisted(() => {
  const tableResponses = new Map<string, { data: unknown; error: unknown }>()
  function createChain(response: { data: unknown; error: unknown } | null) {
    const fallback = response ?? { data: null, error: { code: "PGRST116" } }
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      single: vi.fn().mockImplementation(() => Promise.resolve(fallback)),
      maybeSingle: vi.fn().mockImplementation(() => Promise.resolve(fallback)),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
    }
  }
  const mockFrom = vi.fn().mockImplementation((table: string) => createChain(tableResponses.get(table) ?? null))
  return { mockFrom, tableResponses }
})

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: mockFrom, auth: { getUser: vi.fn() }, rpc: vi.fn().mockResolvedValue({ data: null, error: null }) },
}))
vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: vi.fn().mockResolvedValue({ ai_provider: "kie", cost_markup_percent: 0 }),
}))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/deployment-payer.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/deployment-payer.js")>()
  return { ...actual, deploymentPayerActive: () => false, deploymentPayerId: () => null, allowanceEnforcementActive: () => false }
})

import { reserveCreditsForJobImpl } from "../credit-guard-impl.js"
import { CreditsService, invalidateModelPricingCache } from "../../billing/credits.js"
import { ExternalWalletError } from "../../billing/external-wallet-client.js"
import { sentReserveRefusalOf } from "../../../lib/sent-reserve-refusal.js"

const USER = "user-wallet-1"
const MESSAGE = "The shared wallet could not authorize this generation."

function makeReply() {
  const sent: Array<{ status: number; body: unknown }> = []
  return {
    sent,
    reply: {
      status(code: number) {
        return { send: (body: unknown) => { sent.push({ status: code, body }) } }
      },
    },
  }
}

const makeReq = () => ({ userId: USER, url: "/v1/generate-image", headers: {}, body: {} })

async function refusedWith(err: Error) {
  vi.spyOn(CreditsService, "reserveCredits").mockRejectedValue(err)
  const { reply, sent } = makeReply()
  const reservation = await reserveCreditsForJobImpl(makeReq() as never, reply as never, "job-1", "flux-flex")
  expect(reservation).toBeUndefined()
  return sent
}

beforeEach(() => {
  tableResponses.clear()
  mockFrom.mockClear()
  tableResponses.set("model_pricing", { data: { credit_cost: 35, is_enabled: true, tier_restriction: null }, error: null })
  invalidateModelPricingCache()
})
afterEach(() => vi.restoreAllMocks())

describe("credit guard — a deployment wallet's decline", () => {
  it("answers 402 external_wallet_denied with the wallet's reason, offer and link", async () => {
    const sent = await refusedWith(
      new ExternalWalletError("external_wallet_denied", { reason: "payg_cap", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" }),
    )
    expect(sent).toEqual([
      {
        status: 402,
        body: { error: { code: "external_wallet_denied", message: MESSAGE, reason: "payg_cap", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" } },
      },
    ])
  })

  it("a reason alone rides alone", async () => {
    const sent = await refusedWith(new ExternalWalletError("external_wallet_denied", { reason: "not_in_plan" }))
    expect(sent).toEqual([{ status: 402, body: { error: { code: "external_wallet_denied", message: MESSAGE, reason: "not_in_plan" } } }])
  })

  it("a decline without them answers today's body, byte for byte", async () => {
    const sent = await refusedWith(new ExternalWalletError("external_wallet_denied"))
    expect(sent).toHaveLength(1)
    expect(sent[0]!.status).toBe(402)
    expect(JSON.stringify(sent[0]!.body)).toBe(JSON.stringify({ error: { code: "external_wallet_denied", message: MESSAGE } }))
  })

  it("the code that holds the reply reads what it was answered with (tk.http.sentReserveRefusal)", async () => {
    vi.spyOn(CreditsService, "reserveCredits").mockRejectedValue(
      new ExternalWalletError("external_wallet_denied", { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/up" }),
    )
    const { reply, sent } = makeReply()
    await reserveCreditsForJobImpl(makeReq() as never, reply as never, "job-1", "flux-flex", { oncePerJob: true })
    expect(sentReserveRefusalOf(reply as never)).toEqual(sent[0]!.body)
    expect(sentReserveRefusalOf(reply as never)).toEqual({
      error: { code: "external_wallet_denied", message: MESSAGE, reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/up" },
    })
  })

  it("a wallet that is down is never given a reason", async () => {
    const sent = await refusedWith(new ExternalWalletError("external_wallet_unavailable", { reason: "daily_cap" }))
    expect(sent).toEqual([
      { status: 503, body: { error: { code: "external_wallet_unavailable", message: "The shared wallet is unavailable. Please try again." } } },
    ])
  })
})
