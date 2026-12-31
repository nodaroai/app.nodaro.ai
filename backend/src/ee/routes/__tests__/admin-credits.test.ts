import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ADMIN_UUID = "00000000-0000-4000-8000-000000000002"
const VALID_UUID = "00000000-0000-4000-8000-000000000001"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route/lib import
// ---------------------------------------------------------------------------

const mockFrom = vi.fn()

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: vi.fn(),
  },
}))

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (req: { userId?: string }, reply: { status: (code: number) => { send: (body: unknown) => void } }) => {
    if (req.userId !== ADMIN_UUID) {
      reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
    }
  },
}))

vi.mock("@/ee/billing/credits.js", () => ({
  CreditsService: {
    getBalance: vi.fn(),
    adminAdjustCredits: vi.fn(),
    logTransaction: vi.fn().mockResolvedValue(true),
  },
  invalidateModelPricingCache: vi.fn(),
}))

vi.mock("@/ee/routes/credits.js", () => ({
  invalidateBalanceCache: vi.fn(),
}))
// The leaf the consumers read from forwards to the mock above.
vi.mock("@/ee/billing/balance-cache.js", async () => ({ invalidateBalanceCache: (await import("@/ee/routes/credits.js")).invalidateBalanceCache }))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
  invalidateAdminCache: vi.fn(),
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn(),
}))

/** The suspension in force (lib/account-measures.ts): when it ends, or null. */
const suspension = vi.hoisted(() => ({ endsAt: vi.fn(async (_userId: string): Promise<string | null> => null) }))
vi.mock("@/lib/account-measures.js", () => ({ suspensionEndsAt: suspension.endsAt }))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { adminCreditsRoutes } from "../admin-credits.js"
import { CreditsService } from "../../billing/credits.js"
import { supabase } from "../../../lib/supabase.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a fluent Supabase chain that resolves to the given result. */
function supabaseChain(result: { data: unknown; error: unknown; count?: number }): Record<string, ReturnType<typeof vi.fn>> {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {}
  const self = () => chain

  chain.select = vi.fn().mockImplementation((_cols?: string, _opts?: unknown) => {
    // Attach count to the eventual result when { count: "exact" } is used
    return self()
  })
  chain.insert = vi.fn().mockReturnValue(self())
  chain.update = vi.fn().mockReturnValue(self())
  chain.eq = vi.fn().mockReturnValue(self())
  chain.in = vi.fn().mockReturnValue(self())
  chain.is = vi.fn().mockReturnValue(self())
  chain.not = vi.fn().mockReturnValue(self())
  chain.or = vi.fn().mockReturnValue(self())
  chain.order = vi.fn().mockReturnValue(self())
  chain.range = vi.fn().mockReturnValue(self())
  chain.single = vi.fn().mockResolvedValue(result)
  chain.maybeSingle = vi.fn().mockResolvedValue(result)

  // When the chain is awaited directly (no .single()), resolve with data + count
  chain.then = vi.fn().mockImplementation((resolve: (v: unknown) => void) => {
    resolve({ data: result.data, error: result.error, count: result.count ?? null })
  })

  return chain
}

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  suspension.endsAt.mockImplementation(async () => null)

  app = Fastify({ logger: false })

  // Set userId from X-User-Id header to simulate auth
  app.addHook("preHandler", async (req) => {
    const userId = req.headers["x-user-id"]
    if (typeof userId === "string") {
      req.userId = userId
    }
  })

  await app.register(async (instance) => {
    await adminCreditsRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /v1/admin/users", () => {
  it("returns 403 when not admin", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/admin/users",
      headers: { "x-user-id": VALID_UUID },
    })

    expect(res.statusCode).toBe(403)
    const body = res.json()
    expect(body.error.code).toBe("forbidden")
  })

  it("returns paginated user list", async () => {
    const users = [
      {
        id: VALID_UUID,
        display_name: "Test User",
        avatar_url: null,
        subscription_tier: "pro",
        subscription_credits: 500,
        topup_credits: 100,
        daily_spent_credits: 10,
        storage_used_bytes: 1024,
        storage_limit_bytes: 50_000_000_000,
        created_at: "2025-01-01T00:00:00Z",
      },
    ]

    const chain = supabaseChain({ data: users, error: null, count: 1 })
    mockFrom.mockReturnValue(chain)

    const res = await app.inject({
      method: "GET",
      url: "/v1/admin/users?limit=10&offset=0",
      headers: { "x-user-id": ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(1)
    expect(body.data).toHaveLength(1)
    expect(body.data[0].total_credits).toBe(600)
    expect(body.limit).toBe(10)
    expect(body.offset).toBe(0)
  })

  it("one account by id — the users page's direct link", async () => {
    const chain = supabaseChain({ data: [], error: null, count: 0 })
    mockFrom.mockReturnValue(chain)
    const res = await app.inject({ method: "GET", url: `/v1/admin/users?id=${VALID_UUID}`, headers: { "x-user-id": ADMIN_UUID } })
    expect(res.statusCode).toBe(200)
    expect(chain.eq).toHaveBeenCalledWith("id", VALID_UUID)
  })

  it("an id that is not a user id is refused, never answered with everyone", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/admin/users?id=not-a-user", headers: { "x-user-id": ADMIN_UUID } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(mockFrom).not.toHaveBeenCalled()
  })
})

describe("POST /v1/admin/users/:id/credits", () => {
  it("returns 400 on missing required fields", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/admin/users/${VALID_UUID}/credits`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { amount: 10 },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error).toBeDefined()
  })

  it("returns success with new balance on valid adjustment", async () => {
    vi.mocked(CreditsService.adminAdjustCredits).mockResolvedValue({ newBalance: 110 })

    const res = await app.inject({
      method: "POST",
      url: `/v1/admin/users/${VALID_UUID}/credits`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: {
        amount: 10,
        creditType: "topup",
        description: "Admin grant",
        adminUserId: ADMIN_UUID,
      },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.newBalance).toBe(110)
    expect(CreditsService.adminAdjustCredits).toHaveBeenCalledWith({
      userId: VALID_UUID,
      amount: 10,
      creditType: "topup",
      description: "Admin grant",
      adminUserId: ADMIN_UUID,
    })
  })
})

describe("PUT /v1/admin/users/:id/tier", () => {
  it("returns 400 on invalid tier", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier: "diamond", adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error).toContain("Invalid option")
  })

  it("returns success on valid tier change", async () => {
    // First call: profiles select for current tier
    const profileChain = supabaseChain({
      data: { subscription_tier: "free", subscription_credits: 50, topup_credits: 20 },
      error: null,
    })
    // Second call: profiles update (returns the row it wrote)
    const updateChain = supabaseChain({ data: [{ id: VALID_UUID }], error: null })

    let callCount = 0
    mockFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) return profileChain
      return updateChain
    })

    vi.mocked(CreditsService.adminAdjustCredits).mockResolvedValue({ newBalance: 495 })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier: "basic", adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.tier).toBe("basic")
    expect(body.subscription_credits).toBe(4500)
    expect(body.total_credits).toBe(4520)
  })

  it.each([
    ["basic", false],
    ["standard", false],
    ["business", false],
  ])("an admin move to %s returns outputs to public only on a plan without private outputs", async (tier, resets) => {
    const profileChain = supabaseChain({ data: { subscription_tier: "pro", subscription_credits: 50, topup_credits: 20 }, error: null })
    const updateChain = supabaseChain({ data: [{ id: VALID_UUID }], error: null })
    let callCount = 0
    mockFrom.mockImplementation(() => (++callCount === 1 ? profileChain : updateChain))
    vi.mocked(CreditsService.adminAdjustCredits).mockResolvedValue({ newBalance: 495 })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier, adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    const written = updateChain.update.mock.calls[0]![0] as Record<string, unknown>
    expect(written).toMatchObject({ tier, subscription_tier: tier })
    if (resets) expect(written.public_outputs).toBe(true)
    else expect(written).not.toHaveProperty("public_outputs")
  })

  /** Routes each table to its own chain: the profile read, the live-subscription read, the profile write. */
  function routeTables(opts: { live: unknown[]; written?: unknown[]; credits?: number | null }) {
    const profileRead = supabaseChain({
      data: { subscription_tier: "pro", subscription_credits: opts.credits === undefined ? 9000 : opts.credits, topup_credits: 20 },
      error: null,
    })
    const subscriptions = supabaseChain({ data: opts.live, error: null })
    const profileWrite = supabaseChain({ data: opts.written ?? [{ id: VALID_UUID }], error: null })
    let profileCalls = 0
    mockFrom.mockImplementation((table: string) => {
      if (table === "subscriptions") return subscriptions
      profileCalls++
      return profileCalls === 1 ? profileRead : profileWrite
    })
    return { profileWrite }
  }

  it("moving a paid account to free ends its plan: subscription credits 0 (never the free grant), top-ups kept, the real amount logged", async () => {
    const { profileWrite } = routeTables({ live: [] })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier: "free", adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).toMatchObject({ tier: "free", subscription_credits: 0, total_credits: 20, credit_delta: -9000 })
    expect(profileWrite.update).toHaveBeenCalledWith(expect.objectContaining({ subscription_credits: 0 }))
    expect(profileWrite.update.mock.calls[0]![0]).not.toHaveProperty("topup_credits")
    // Free has no private outputs: the setting returns to public in the same write.
    expect(profileWrite.update).toHaveBeenCalledWith(expect.objectContaining({ tier: "free", public_outputs: true }))
    // Written only while the balance is still the one read: the logged amount is exact.
    expect(profileWrite.eq).toHaveBeenCalledWith("subscription_credits", 9000)
    expect(vi.mocked(CreditsService.logTransaction)).toHaveBeenCalledWith(
      expect.objectContaining({ userId: VALID_UUID, amount: -9000, creditType: "subscription", source: "admin_adjustment", balanceAfter: 0 }),
    )
    expect(vi.mocked(CreditsService.adminAdjustCredits)).not.toHaveBeenCalled()
  })

  it("refuses to move an account with a live subscription to free (409) — nothing written, nothing logged", async () => {
    const { profileWrite } = routeTables({ live: [{ stripe_subscription_id: "sub_live" }] })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier: "free", adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "active_subscription", message: expect.stringMatching(/Cancel the subscription/) })
    expect(profileWrite.update).not.toHaveBeenCalled()
    expect(vi.mocked(CreditsService.logTransaction)).not.toHaveBeenCalled()
  })

  it("a NULL subscription balance is matched as NULL (not never): the move goes through, nothing to log", async () => {
    const { profileWrite } = routeTables({ live: [], credits: null })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier: "free", adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ tier: "free", subscription_credits: 0, credit_delta: 0 })
    expect(profileWrite.is).toHaveBeenCalledWith("subscription_credits", null)
    expect(profileWrite.eq).not.toHaveBeenCalledWith("subscription_credits", expect.anything())
    expect(vi.mocked(CreditsService.logTransaction)).not.toHaveBeenCalled()
  })

  it("credits that changed between the read and the write: 409, nothing logged", async () => {
    routeTables({ live: [], written: [] })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/tier`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { tier: "free", adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("credits_changed")
    expect(vi.mocked(CreditsService.logTransaction)).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/users/:id/storage", () => {
  it("returns 400 on invalid storage value", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/storage`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { storageLimitBytes: -1, adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error).toContain("Too small")
  })

  it("returns success on valid storage update", async () => {
    // First call: fetch current profile
    const profileChain = supabaseChain({
      data: { storage_limit_bytes: 1_000_000_000 },
      error: null,
    })
    // Second call: update storage
    const updateChain = supabaseChain({ data: null, error: null })

    let callCount = 0
    mockFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) return profileChain
      return updateChain
    })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/storage`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { storageLimitBytes: 50_000_000_000, adminUserId: ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.storage_limit_bytes).toBe(50_000_000_000)
    expect(body.previous_limit).toBe(1_000_000_000)
  })
})

describe("PUT /v1/admin/users/:id/role", () => {
  it("returns 403 for non-super_admin trying to change role", async () => {
    // Mock admin profile lookup returns "admin" (not "super_admin")
    const adminProfileChain = supabaseChain({
      data: { role: "admin" },
      error: null,
    })
    mockFrom.mockReturnValue(adminProfileChain)

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/role`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { role: "admin" },
    })

    expect(res.statusCode).toBe(403)
    const body = res.json()
    expect(body.error).toContain("Only super_admin can change user roles")
  })

  it("returns 400 when trying to change own role", async () => {
    // Mock admin profile lookup returns "super_admin"
    const adminProfileChain = supabaseChain({
      data: { role: "super_admin" },
      error: null,
    })
    mockFrom.mockReturnValue(adminProfileChain)

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${ADMIN_UUID}/role`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { role: "user" },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error).toContain("Cannot change your own role")
  })

  it("returns success on valid role change", async () => {
    // First call: admin profile check (super_admin)
    const adminProfileChain = supabaseChain({
      data: { role: "super_admin" },
      error: null,
    })
    // Second call: target user profile
    const targetProfileChain = supabaseChain({
      data: { email: "user@example.com", role: "user" },
      error: null,
    })
    // Then: is the target blocked? (no), and the update itself
    const notBlockedChain = supabaseChain({ data: null, error: null })
    const updateChain = supabaseChain({ data: null, error: null })

    let callCount = 0
    mockFrom.mockImplementation((table: string) => {
      if (table === "account_blocks") return notBlockedChain
      callCount++
      if (callCount === 1) return adminProfileChain
      if (callCount === 2) return targetProfileChain
      return updateChain
    })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/role`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { role: "admin" },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.role).toBe("admin")
    expect(body.previous_role).toBe("user")
    expect(updateChain.update).toHaveBeenCalledWith({ role: "admin" })
  })

  // A blocked admin could not reach the page that lifts blocks.
  it("refuses to make a blocked account an admin — unblock it first", async () => {
    const adminProfileChain = supabaseChain({ data: { role: "super_admin" }, error: null })
    const targetProfileChain = supabaseChain({ data: { email: "user@example.com", role: "user" }, error: null })
    const blockedChain = supabaseChain({ data: { user_id: VALID_UUID }, error: null })
    const updateChain = supabaseChain({ data: null, error: null })
    let callCount = 0
    mockFrom.mockImplementation((table: string) => {
      if (table === "account_blocks") return blockedChain
      callCount++
      if (callCount === 1) return adminProfileChain
      if (callCount === 2) return targetProfileChain
      return updateChain
    })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/role`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { role: "super_admin" },
    })

    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatch(/Unblock it before making it an admin/)
    expect(updateChain.update).not.toHaveBeenCalled()
  })

  // A suspended admin could not reach the case that lifts the suspension.
  it("refuses to make a suspended account an admin — lift its suspension first — and can still set one back to user", async () => {
    const adminProfileChain = supabaseChain({ data: { role: "super_admin" }, error: null })
    const updateChain = supabaseChain({ data: null, error: null })
    const route = (targetRole: string) => {
      let callCount = 0
      mockFrom.mockImplementation((table: string) => {
        if (table === "account_blocks") return supabaseChain({ data: null, error: null })
        callCount++
        if (callCount === 1) return adminProfileChain
        if (callCount === 2) return supabaseChain({ data: { email: "user@example.com", role: targetRole }, error: null })
        return updateChain
      })
    }
    suspension.endsAt.mockResolvedValue("2026-11-20T00:00:00.000Z")

    route("user")
    const promote = await app.inject({ method: "PUT", url: `/v1/admin/users/${VALID_UUID}/role`, headers: { "x-user-id": ADMIN_UUID }, payload: { role: "admin" } })
    expect(promote.statusCode).toBe(409)
    expect(promote.json().error).toMatch(/Lift its suspension from its complaint before making it an admin/)
    expect(suspension.endsAt).toHaveBeenCalledWith(VALID_UUID)
    expect(updateChain.update).not.toHaveBeenCalled()

    route("admin")
    const demote = await app.inject({ method: "PUT", url: `/v1/admin/users/${VALID_UUID}/role`, headers: { "x-user-id": ADMIN_UUID }, payload: { role: "user" } })
    expect(demote.statusCode).toBe(200)
    expect(updateChain.update).toHaveBeenCalledWith({ role: "user" })
  })

  it("a blocked account can still be set back to user", async () => {
    const adminProfileChain = supabaseChain({ data: { role: "super_admin" }, error: null })
    const targetProfileChain = supabaseChain({ data: { email: "user@example.com", role: "admin" }, error: null })
    const blockedChain = supabaseChain({ data: { user_id: VALID_UUID }, error: null })
    const updateChain = supabaseChain({ data: null, error: null })
    let callCount = 0
    mockFrom.mockImplementation((table: string) => {
      if (table === "account_blocks") return blockedChain
      callCount++
      if (callCount === 1) return adminProfileChain
      if (callCount === 2) return targetProfileChain
      return updateChain
    })

    const res = await app.inject({
      method: "PUT",
      url: `/v1/admin/users/${VALID_UUID}/role`,
      headers: { "x-user-id": ADMIN_UUID },
      payload: { role: "user" },
    })

    expect(res.statusCode).toBe(200)
    expect(updateChain.update).toHaveBeenCalledWith({ role: "user" })
  })
})

describe("GET /v1/admin/users/:id/balance", () => {
  it("returns balance data", async () => {
    const balanceData = {
      total: 600,
      subscription: 500,
      topup: 100,
      dailySpent: 10,
      dailyLimit: null,
      monthlyAllocation: 530,
      tier: "pro",
      effectiveTier: "pro",
      features: {},
      periodEnd: null,
      appCreditsAllowance: 0,
    }

    vi.mocked(CreditsService.getBalance).mockResolvedValue(balanceData)

    const res = await app.inject({
      method: "GET",
      url: `/v1/admin/users/${VALID_UUID}/balance`,
      headers: { "x-user-id": ADMIN_UUID },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(600)
    expect(body.subscription).toBe(500)
    expect(body.topup).toBe(100)
    expect(body.tier).toBe("pro")
    expect(CreditsService.getBalance).toHaveBeenCalledWith(VALID_UUID)
  })
})

describe("GET /v1/admin/models", () => {
  type Row = { model_identifier: string; credit_cost: number; is_enabled: boolean; tier_restriction: null }

  /**
   * `model_pricing` behind PostgREST: applies the requested orders, then answers
   * `.range(from, to)` with at most `maxRows` rows — the server's silent cap —
   * whatever range was asked for. `failAtFrom` makes the page starting there fail.
   */
  function pagedTable(rows: Row[], maxRows: number, failAtFrom?: number) {
    const ranges: Array<[number, number]> = []
    const lastOrders: Array<{ col: keyof Row; asc: boolean }> = []
    mockFrom.mockImplementation(() => {
      const orders: Array<{ col: keyof Row; asc: boolean }> = []
      lastOrders.length = 0
      const chain = {
        select: vi.fn(() => chain),
        order: vi.fn((col: keyof Row, opts?: { ascending?: boolean }) => {
          orders.push({ col, asc: opts?.ascending !== false })
          lastOrders.push({ col, asc: opts?.ascending !== false })
          return chain
        }),
        range: vi.fn((from: number, to: number) => {
          ranges.push([from, to])
          if (from === failAtFrom) return Promise.resolve({ data: null, error: { message: "page failed" } })
          const sorted = [...rows].sort((a, b) => {
            for (const { col, asc } of orders) {
              if (a[col] === b[col]) continue
              return (a[col]! < b[col]! ? -1 : 1) * (asc ? 1 : -1)
            }
            return 0
          })
          return Promise.resolve({ data: sorted.slice(from, Math.min(to + 1, from + maxRows)), error: null })
        }),
      }
      return chain
    })
    return Object.assign(ranges, { orders: lastOrders })
  }

  const row = (model_identifier: string, credit_cost: number): Row => ({
    model_identifier,
    credit_cost,
    is_enabled: true,
    tier_restriction: null,
  })

  const getModels = () =>
    app.inject({ method: "GET", url: "/v1/admin/models", headers: { "x-user-id": ADMIN_UUID } })

  it("returns model pricing list, priciest first", async () => {
    pagedTable([row("nano-banana", 4), row("flux", 10)], 1000)

    const res = await getModels()

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.map((r: Row) => r.model_identifier)).toEqual(["flux", "nano-banana"])
    expect(mockFrom).toHaveBeenCalledWith("model_pricing")
  })

  it("returns EVERY row past PostgREST's silent row cap — the cheapest included", async () => {
    // 2,500 rows, many tied on price, behind a server that answers at most 400
    // a page: a single select (or a loop stopping on a short page) would return
    // 400 and never the 2-credit speaker-frames row priced last.
    const rows = Array.from({ length: 2499 }, (_, i) => row(`model-${String(i).padStart(4, "0")}`, 10 + (i % 7) * 10))
    rows.push(row("speaker-frames", 2))
    const ranges = pagedTable(rows, 400)

    const res = await getModels()

    expect(res.statusCode).toBe(200)
    const body = res.json() as Row[]
    expect(body).toHaveLength(2500)
    expect(new Set(body.map((r) => r.model_identifier)).size).toBe(2500)
    expect(body[body.length - 1]).toMatchObject({ model_identifier: "speaker-frames", credit_cost: 2 })
    for (let i = 1; i < body.length; i++) {
      expect(body[i - 1]!.credit_cost).toBeGreaterThanOrEqual(body[i]!.credit_cost)
    }
    // Each page starts after the rows actually received, and the read ends on an empty page.
    expect(ranges.map(([from]) => from)).toEqual([0, 400, 800, 1200, 1600, 2000, 2400, 2500])
    // Priciest first, and a TOTAL order (price ties broken by the unique id), so no page seam repeats or drops a row.
    expect(ranges.orders).toEqual([
      { col: "credit_cost", asc: false },
      { col: "model_identifier", asc: true },
    ])
  })

  it("fails the request rather than return a partial list when a page fails", async () => {
    pagedTable(Array.from({ length: 1500 }, (_, i) => row(`m-${i}`, i)), 1000, 1000)

    const res = await getModels()

    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ error: "page failed" })
  })
})

describe("PUT /v1/admin/models/:identifier/pricing", () => {
  const rpc = () => vi.mocked(supabase.rpc)
  beforeEach(() => rpc().mockReset())

  it("updates model pricing through the one write of the admin routes: history, and the lock when the price changes", async () => {
    const updatedModel = {
      model_identifier: "nano-banana",
      credit_cost: 6,
      is_enabled: true,
      tier_restriction: null,
      admin_locked: true,
    }
    mockFrom.mockReturnValue(supabaseChain({ data: null, error: null }))
    rpc().mockResolvedValue({ data: updatedModel, error: null } as never)

    const res = await app.inject({
      method: "PUT",
      url: "/v1/admin/models/nano-banana/pricing",
      headers: { "x-user-id": ADMIN_UUID },
      payload: { creditCost: 6, isEnabled: true, reason: "new list price" },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.credit_cost).toBe(6)
    expect(body.model_identifier).toBe("nano-banana")
    expect(rpc()).toHaveBeenCalledWith("admin_write_model_pricing", {
      p_op: "update",
      p_identifier: "nano-banana",
      p_row_id: null,
      p_fields: { credit_cost: 6, is_enabled: true },
      p_lock_on_price_change: true,
      p_actor: ADMIN_UUID,
      p_source: "admin",
      p_reason: "new list price",
      p_reverts: null,
    })
  })

  it("a price past the column's limit is a clear 400, never sent to the database", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/models/nano-banana/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { creditCost: 2_147_483_648 } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe("A price is at most 2,147,483,647 credits")
    expect(rpc()).not.toHaveBeenCalled()
    // The limit itself is a price like any other: never refused for what it is.
    mockFrom.mockReturnValue(supabaseChain({ data: null, error: null }))
    rpc().mockResolvedValue({ data: { model_identifier: "nano-banana", credit_cost: 2_147_483_647 }, error: null } as never)
    const atLimit = await app.inject({ method: "PUT", url: "/v1/admin/models/nano-banana/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { creditCost: 2_147_483_647 } })
    expect(atLimit.statusCode).toBe(200)
  })

  it("an id with no price-list row is not created", async () => {
    mockFrom.mockReturnValue(supabaseChain({ data: null, error: null }))
    rpc().mockResolvedValue({ data: null, error: null } as never)
    const res = await app.inject({ method: "PUT", url: "/v1/admin/models/no-such-id/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { creditCost: 6 } })
    expect(res.statusCode).toBe(500)
    expect(res.json().error).toContain("no-such-id")
  })

  it("on a database without the history yet (staging ahead of the migration), saves as before: no lock, no history", async () => {
    const pricing = supabaseChain({ data: { model_identifier: "nano-banana", credit_cost: 6 }, error: null })
    mockFrom.mockReturnValue(pricing)
    rpc().mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function public.admin_write_model_pricing(p_actor, p_fields) in the schema cache", hint: null } } as never)

    const res = await app.inject({ method: "PUT", url: "/v1/admin/models/nano-banana/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { creditCost: 6 } })

    expect(res.statusCode).toBe(200)
    expect(pricing.update).toHaveBeenCalledWith({ credit_cost: 6, updated_at: expect.any(String) })
    expect(pricing.eq).toHaveBeenCalledWith("model_identifier", "nano-banana")
  })

  it("another database error is reported, never turned into the save without history", async () => {
    const pricing = supabaseChain({ data: null, error: null })
    mockFrom.mockReturnValue(pricing)
    rpc().mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function public.admin_write_model_pricing(p_x) in the schema cache", hint: "Perhaps you meant to call the function public.admin_write_model_pricing(p_actor, p_fields)" } } as never)

    const res = await app.inject({ method: "PUT", url: "/v1/admin/models/nano-banana/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { creditCost: 6 } })

    expect(res.statusCode).toBe(500)
    expect(pricing.update).not.toHaveBeenCalled()
  })

  it("files the save in the admin audit trail: who saved it, the row, before and after", async () => {
    const before = { id: "11111111-1111-4111-8111-111111111111", model_identifier: "nano-banana", credit_cost: 5, is_enabled: true, tier_restriction: null }
    const after = { ...before, credit_cost: 6 }
    const pricing = supabaseChain({ data: after, error: null })
    pricing.maybeSingle = vi.fn().mockResolvedValue({ data: before, error: null })
    const audit = supabaseChain({ data: null, error: null })
    mockFrom.mockImplementation((table: string) => (table === "admin_actions" ? audit : pricing))
    rpc().mockResolvedValue({ data: after, error: null } as never)

    const res = await app.inject({ method: "PUT", url: "/v1/admin/models/nano-banana/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { creditCost: 6 } })

    expect(res.statusCode).toBe(200)
    expect(rpc()).toHaveBeenCalledWith("admin_write_model_pricing", expect.objectContaining({ p_fields: { credit_cost: 6 }, p_source: "admin" }))
    expect(audit.insert).toHaveBeenCalledWith({
      admin_user_id: ADMIN_UUID,
      action: "model_pricing_update",
      target_type: "model_pricing",
      target_id: before.id,
      payload: { identifier: "nano-banana", before: { credit_cost: 5, is_enabled: true, tier_restriction: null }, after: { credit_cost: 6, is_enabled: true, tier_restriction: null } },
    })
    mockFrom.mockReset()
  })

  it("switching a model off hides it from this process at once, and switching it on shows it again", async () => {
    const { isModelSwitchedOff, __resetModelSwitchForTests } = await import("@/lib/model-switch.js")
    __resetModelSwitchForTests([])
    const put = async (isEnabled: boolean) => {
      mockFrom.mockReturnValue(supabaseChain({ data: null, error: null }))
      rpc().mockResolvedValue({ data: { model_identifier: "nano-banana", credit_cost: 6, is_enabled: isEnabled, tier_restriction: null }, error: null } as never)
      return app.inject({ method: "PUT", url: "/v1/admin/models/nano-banana/pricing", headers: { "x-user-id": ADMIN_UUID }, payload: { isEnabled } })
    }
    expect((await put(false)).statusCode).toBe(200)
    expect(isModelSwitchedOff("nano-banana")).toBe(true)
    expect((await put(true)).statusCode).toBe(200)
    expect(isModelSwitchedOff("nano-banana")).toBe(false)
    __resetModelSwitchForTests()
  })
})
