import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `firstGenerationAt` on GET /v1/user/credits — what the shared header's
 * "first generation" event is coded against. Three wire states pinned:
 *  - a string: when the first generation completed (ISO-8601 UTC);
 *  - `null`: the account has no completed generation yet;
 *  - ABSENT: the read failed — never `null`, or a failed read followed by a
 *    good one would look like a first generation happening now.
 * And the balance read answers 200 in all three.
 */

const { mockGetBalance, mockReadFreeGrant, mockReadFirstGenerationAt } = vi.hoisted(() => ({
  mockGetBalance: vi.fn(),
  mockReadFreeGrant: vi.fn(),
  mockReadFirstGenerationAt: vi.fn(),
}))

vi.mock("@/ee/billing/free-grant-scope.js", async (original) => {
  const scope = await original<typeof import("@/ee/billing/free-grant-scope.js")>()
  return { ...scope, signupGrantsEnabled: vi.fn(async () => scope.signupGrantsApply()) }
})

vi.mock("@/ee/lib/first-generation.js", () => ({ readFirstGenerationAt: mockReadFirstGenerationAt }))

vi.mock("@/ee/billing/signup-grant.js", async () => {
  const actual = await vi.importActual<typeof import("@/ee/billing/signup-grant.js")>("@/ee/billing/signup-grant.js")
  return { ...actual, readFreeGrant: mockReadFreeGrant, runSignupGrantClaim: vi.fn() }
})
vi.mock("@/ee/lib/welcome-offer-config.js", () => ({ getWelcomeOfferConfig: vi.fn().mockResolvedValue({ enabled: false }) }))
vi.mock("@/ee/billing/welcome-offer-claim-options.js", () => ({ welcomeClaimOptions: vi.fn().mockResolvedValue({}) }))

vi.mock("@/ee/services/credits.js", () => ({
  CreditsService: {
    getBalance: mockGetBalance,
    checkCredits: vi.fn(),
    getModelCreditCost: vi.fn(),
    reserveCredits: vi.fn(),
    commitCredits: vi.fn(),
    refundCredits: vi.fn(),
    estimateWorkflowCredits: vi.fn(),
  },
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { getUser: vi.fn(), admin: { getUserById: vi.fn() } },
  },
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn(),
}))

vi.mock("@/lib/private-plugins/load.js", () => ({
  getPluginServices: () => ({ billing: undefined }),
}))
// The leaf the consumers read from forwards to the mock above.
vi.mock("@/lib/private-plugins/services-registry.js", async () => ({ getPluginServices: (await import("@/lib/private-plugins/load.js")).getPluginServices }))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    PUBLIC_URL: "https://app.nodaro.ai",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  hasOrganizations: () => true,
}))

import { creditsRoutes, invalidateBalanceCache } from "../credits.js"

const BALANCE = { subscriptionCredits: 0, topupCredits: 0, dailySpent: 0, tier: "free" }
let seq = 0
function nextUserId(): string {
  seq += 1
  return `00000000-0000-4000-8000-0000000009${String(seq).padStart(2, "0")}`
}

let app: FastifyInstance
const usedUserIds: string[] = []

beforeEach(async () => {
  vi.clearAllMocks()
  mockGetBalance.mockResolvedValue(BALANCE)
  mockReadFreeGrant.mockResolvedValue({ state: "granted", createdAt: new Date(Date.now() - 86_400_000) })

  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-test-user-id"]
    if (header && typeof header === "string") req.userId = header
  })
  await app.register(async (instance) => {
    await creditsRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  for (const id of usedUserIds.splice(0)) invalidateBalanceCache(id)
  await app.close()
})

function getCredits(userId: string) {
  usedUserIds.push(userId)
  return app.inject({ method: "GET", url: "/v1/user/credits", headers: { "x-test-user-id": userId } })
}

describe("GET /v1/user/credits — firstGenerationAt", () => {
  it("carries when the account's first generation completed", async () => {
    mockReadFirstGenerationAt.mockResolvedValue("2026-12-01T10:00:00.000Z")
    const userId = nextUserId()
    const res = await getCredits(userId)
    expect(res.statusCode).toBe(200)
    expect(res.json().data.firstGenerationAt).toBe("2026-12-01T10:00:00.000Z")
    expect(mockReadFirstGenerationAt).toHaveBeenCalledWith(userId)
  })

  it("carries null when the account has no completed generation yet", async () => {
    mockReadFirstGenerationAt.mockResolvedValue(null)
    const res = await getCredits(nextUserId())
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toHaveProperty("firstGenerationAt", null)
  })

  it("leaves the key out when the read failed, and the balance still answers", async () => {
    mockReadFirstGenerationAt.mockResolvedValue(undefined)
    const res = await getCredits(nextUserId())
    expect(res.statusCode).toBe(200)
    expect(res.json().data).not.toHaveProperty("firstGenerationAt")
    expect(res.json().data.freeGrantState).toBe("granted")
  })
})
