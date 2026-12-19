import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * What was saved or begun before Starter went on sale, on a server that sells
 * it: an auto-recharge with a small amount, a load's page still open and an
 * organization pack still being paid. The payments are granted as agreed;
 * the recharge waits for an amount sold today.
 */

const ORG = "0a0a0a0a-1111-4222-8333-000000000001"
const TEST_CATALOG = {
  products: {
    basic: { productId: "prod_B", monthly: "price_BasicM", yearly: "price_BasicY" },
    starter: { productId: "prod_St", monthly: "price_StarterM" },
    standard: { productId: "prod_S", monthly: "price_StandardM", yearly: "price_StandardY" },
    pro: { productId: "prod_P", monthly: "price_ProM", yearly: "price_ProY" },
    business: { productId: "prod_U", monthly: "price_BusinessM", yearly: "price_BusinessY" },
  },
  topUps: { price_Old10: 3300, price_Old25: 8500, price_Old50: 17500, price_Old100: 36000, price_New25: 8000, price_New75: 25000, price_New150: 52000 },
}

const h = vi.hoisted(() => ({
  profile: {} as Record<string, unknown> | null,
  updates: [] as Array<Record<string, unknown>>,
  rpc: vi.fn(),
  piCreate: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const answer = () => {
        if (table === "stripe_customers") return { data: { stripe_customer_id: "cus_1", user_id: null, org_id: ORG }, error: null }
        return { data: h.profile, error: null }
      }
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        single: async () => answer(),
        maybeSingle: async () => answer(),
        update: (row: Record<string, unknown>) => {
          h.updates.push(row)
          return { eq: async () => ({ error: null }) }
        },
      }
      return chain
    },
    rpc: h.rpc,
  },
}))
vi.mock("@/ee/billing/stripe-client.js", () => ({
  getStripe: () => ({
    customers: { retrieve: async () => ({ invoice_settings: { default_payment_method: "pm_1" } }) },
    paymentMethods: { list: async () => ({ data: [] }) },
    paymentIntents: { create: h.piCreate },
  }),
}))
vi.mock("@/ee/billing/payment-guard/gate.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  purchaseLockOf: async () => null,
}))

let app: FastifyInstance
let recharge: typeof import("../auto-recharge.js")
let rate: typeof import("../load-rate.js")
let org: typeof import("../org-customer.js")

beforeAll(async () => {
  vi.resetModules()
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
  vi.stubEnv("STRIPE_TEST_CATALOG", JSON.stringify(TEST_CATALOG))
  vi.stubEnv("AUTO_RECHARGE_ENABLED", "true")
  rate = await import("../load-rate.js")
  recharge = await import("../auto-recharge.js")
  org = await import("../org-customer.js")
  const { billingRoutes } = await import("../../routes/billing.js")
  app = Fastify()
  app.addHook("onRequest", async (req) => {
    req.userId = "u1"
  })
  await app.register(billingRoutes)
  await app.ready()
}, 120_000)
afterAll(async () => {
  await app?.close()
  vi.unstubAllEnvs()
  vi.resetModules()
})
beforeEach(() => {
  h.profile = { auto_recharge_enabled: true, auto_recharge_amount_usd: 10, auto_recharge_threshold_credits: 1000, auto_recharge_failure_count: 0, subscription_credits: 0, topup_credits: 10 }
  h.updates = []
  h.piCreate.mockReset().mockResolvedValue({ id: "pi_1", status: "succeeded" })
  h.rpc.mockReset().mockImplementation(async (fn: string) => ({ data: fn === "claim_auto_recharge" ? [{ amount_usd: 10, threshold_credits: 1000 }] : true, error: null }))
})

const save = (payload: Record<string, unknown>) => app.inject({ method: "PUT", url: "/v1/billing/auto-recharge", payload })

describe("an auto-recharge saved at $10", () => {
  it("is not charged, and says it is not active, until its owner chooses an amount sold today", async () => {
    await recharge.attemptAutoRecharge("u1")
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.piCreate).not.toHaveBeenCalled()
    expect(await recharge.readAutoRechargeStatus("u1")).toMatchObject({ enabled: true, active: false, amountUsd: 10 })
  })

  it("is charged from $25, for that pack's credits", async () => {
    h.profile = { ...h.profile, auto_recharge_amount_usd: 25 }
    h.rpc.mockImplementation(async () => ({ data: [{ amount_usd: 25, threshold_credits: 1000 }], error: null }))
    expect(await recharge.readAutoRechargeStatus("u1")).toMatchObject({ active: true })
    await recharge.attemptAutoRecharge("u1")
    expect(h.piCreate.mock.calls[0]![0]).toMatchObject({ amount: 2500, metadata: { kind: "auto_recharge", loadUsd: "25", credits: "8000" } })
  })

  it("can be turned off as it is", async () => {
    expect((await save({ enabled: false, amountUsd: 10 })).statusCode).toBe(200)
    expect(h.updates.at(-1)).toMatchObject({ auto_recharge_enabled: false })
  })

  it("takes no amount under $25, its own included", async () => {
    const other = await save({ enabled: true, thresholdCredits: 1000, amountUsd: 20 })
    expect(other.statusCode).toBe(400)
    expect(other.json().error).toBe("amountUsd must be a whole dollar amount between 25 and 1000")
    expect((await save({ enabled: true, thresholdCredits: 1000, amountUsd: 10 })).statusCode).toBe(400)
    expect(h.updates).toEqual([])
    expect((await save({ enabled: true, thresholdCredits: 1000, amountUsd: 25 })).statusCode).toBe(200)
  })
})

describe("a load's checkout", () => {
  it("is granted what its page quoted: the former rate with no stamp, today's with it", () => {
    expect(rate.LOAD_RATE_METADATA).toEqual({ loadRate: "starter" })
    expect([10, 25, 50, 100].map((usd) => rate.creditsForLoadSession(usd, { kind: "load" }))).toEqual([3300, 8500, 17500, 36000])
    expect([25, 50, 75, 150].map((usd) => rate.creditsForLoadSession(usd, { kind: "load", ...rate.LOAD_RATE_METADATA }))).toEqual([8000, 16500, 25000, 52000])
  })
})

describe("an organization pack", () => {
  const settle = (packId: string, priceId: string) =>
    org.handleOrgPackCompleted({ orgId: ORG, packId, transactionId: "pi_1", stripeCustomerId: "cus_1", amountTotalCents: 2500, lineItems: [{ priceId }] })
  const granted = () => h.rpc.mock.calls.find(([fn]) => fn === "grant_org_credits_idempotent")?.[1].p_credits

  it.each([
    ["org-10", "price_Old10", 3300],
    ["org-25", "price_Old25", 8500],
    ["org-100", "price_Old100", 36000],
    ["org-25", "price_New25", 8000],
    ["org-150", "price_New150", 52000],
  ])("%s paid at %s grants %i credits", async (packId, priceId, credits) => {
    expect(await settle(packId, priceId)).toBe(true)
    expect(granted()).toBe(credits)
  })

  it("whose price is not that pack's grants nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await settle("org-25", "price_New150")).toBe(false)
    expect(granted()).toBeUndefined()
  })
})
