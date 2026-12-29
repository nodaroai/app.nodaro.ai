import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"

// ---------------------------------------------------------------------------
// Mocks -- vi.hoisted ensures these are available inside vi.mock factories
// ---------------------------------------------------------------------------

const {
  mockGetBalance,
  mockCheckCredits,
  mockGetModelCreditCost,
  mockReserveCredits,
  mockCommitCredits,
  mockRefundCredits,
  mockEstimateWorkflowCredits,
  mockAllowanceFor,
} = vi.hoisted(() => ({
  mockGetBalance: vi.fn(),
  mockCheckCredits: vi.fn(),
  mockGetModelCreditCost: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockCommitCredits: vi.fn(),
  mockRefundCredits: vi.fn(),
  mockEstimateWorkflowCredits: vi.fn(),
  mockAllowanceFor: vi.fn(),
}))

// A model served only by a route (lib/route-only-gate.ts): the reserve endpoint asks the gate before any hold.
vi.mock("@/lib/route-only-gate.js", async (importOriginal) => {
  const { RouteCannotTakeRequestError } = await import("@/lib/video-route-refusal.js")
  return {
    ...(await importOriginal<typeof import("@/lib/route-only-gate.js")>()),
    routeOnlyHoldRefusal: (a: { priceId: string; unseen?: string }) =>
      a.priceId.startsWith("route-only-x:") && a.unseen === "unadmitted" ? new RouteCannotTakeRequestError(a.priceId, "step_not_offered", "test") : null,
  }
})

// Several recordings are priced only for a caller who may use Speaker Map (decided 2026-10-19).
const multicamViewer = vi.hoisted(() => ({ on: false, framesWithheld: false }))
vi.mock("@/lib/use-case/inner-availability.js", () => ({
  usecaseViewerEstimateFor: async () => ({ ...(multicamViewer.on ? { multicam: true } : {}), ...(multicamViewer.framesWithheld ? { framesWithheld: true } : {}) }),
}))

// The batch route prices from the price table; the rest of the billing module
// stays real (chargedCredits is the formula under test with it).
const { mockGetChargedPriceTable, estimateFlag } = vi.hoisted(() => ({ mockGetChargedPriceTable: vi.fn(), estimateFlag: { value: false } }))
vi.mock("@/ee/billing/credits.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/billing/credits.js")>()),
  getChargedPriceTable: mockGetChargedPriceTable,
  // The route reads the detailed estimate (Task 12): its total is the
  // estimator under test here, its `estimate` flag set per case.
  estimateWorkflowCreditsDetailed: async (...args: unknown[]) => ({
    credits: await mockEstimateWorkflowCredits(...args),
    estimate: estimateFlag.value,
    perNode: {},
  }),
}))

/** A price table: `base` per identifier, and a flat +10% charge like an admin setting. */
function priceTable(base: Record<string, number>) {
  return {
    base: (id: string) => base[id],
    charge: (_id: string, credits: number) => Math.ceil((credits * 110) / 100),
  }
}

vi.mock("@/ee/services/credits.js", () => ({
  CreditsService: {
    getBalance: mockGetBalance,
    checkCredits: mockCheckCredits,
    getModelCreditCost: mockGetModelCreditCost,
    reserveCredits: mockReserveCredits,
    commitCredits: mockCommitCredits,
    refundCredits: mockRefundCredits,
    estimateWorkflowCredits: mockEstimateWorkflowCredits,
  },
}))

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return {
    supabase: {
      from: mockFrom,
      rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202" } }),
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-123" } },
          error: null,
        }),
      },
    },
  }
})

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({
    usageLogId: "usage-1",
    creditsReserved: 1,
    watermark: false,
  }),
}))

const pluginBillingHolder = vi.hoisted(() => ({ value: undefined as unknown }))
vi.mock("@/lib/private-plugins/load.js", () => ({
  getPluginServices: () => ({ billing: pluginBillingHolder.value }),
}))
// The leaf the consumers read from forwards to the mock above.
vi.mock("@/lib/private-plugins/services-registry.js", async () => ({ getPluginServices: (await import("@/lib/private-plugins/load.js")).getPluginServices }))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

// Same seam as ee/routes/__tests__/credits-balance.test.ts: the real module
// statically imports surface-profile.js + config.js, and the config mock below
// exports only the predicates this suite needs.
vi.mock("@/lib/deployment-payer.js", () => ({
  deploymentPayerActive: vi.fn(),
  deploymentPayerId: vi.fn(),
  // Track A's allowance rider reads this one on every non-null allowance; a
  // factory mock that omits it makes the named import throw inside the handler.
  allowanceEnforcementActive: vi.fn(() => false),
}))

// Track A rides the per-user allowance alongside the balance on
// GET /v1/user/credits under a payer, so registering the route now pulls in
// the allowance service. Left real it reaches the bare `supabase.from` stub
// above and throws ("Cannot read properties of undefined (reading 'select')")
// straight into the handler's catch → a 500 that would read as the payer guard
// refusing an ordinary requester. Mocked D13-aware (see the beforeEach): the
// payer itself has no allocation — it holds the real credits — and everyone
// else does, which is exactly the distinction the guard cases below turn on.
vi.mock("@/ee/billing/deployment-allowance-service.js", () => ({
  allowanceFor: mockAllowanceFor,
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
  hasOrganizations: () => true,
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { creditsRoutes, invalidateBalanceCache, MODEL_COSTS_MAX_IDS } from "../credits.js"
import { supabase } from "../../../lib/supabase.js"
import { deploymentPayerActive, deploymentPayerId } from "../../../lib/deployment-payer.js"

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const PAYER_ID = "00000000-0000-4000-8000-0000000009e1"

let app: FastifyInstance
/** When set, the auth-bypass hook stamps it as `req.billingContext` (P14). */
let stampBillingContext: FastifyRequest["billingContext"] | undefined

beforeEach(async () => {
  vi.clearAllMocks()
  // clearAllMocks resets CALLS, not implementations.
  vi.mocked(deploymentPayerActive).mockReturnValue(false)
  vi.mocked(deploymentPayerId).mockReturnValue(null)
  // D13: the payer holds the real credits rather than an allocation, so its own
  // allowance is null; every other user has one. Only reached under a payer —
  // the handler skips the rider entirely when `deploymentPayerActive()` is false.
  mockAllowanceFor.mockImplementation(async (id: string) =>
    id === PAYER_ID ? null : { granted: 400_000, remaining: 399_900, spent: 0 },
  )

  app = Fastify({ logger: false })

  // Bypass auth -- set userId from header for protected routes
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-test-user-id"]
    if (header && typeof header === "string") {
      req.userId = header
      req.userRole = undefined
    }
    // `authKind` is set ONLY when the header is present: mainline requests in
    // this suite leave it undefined, which is what byte-identity needs.
    const kind = req.headers["x-test-auth-kind"]
    if (kind && typeof kind === "string") {
      req.authKind = kind as typeof req.authKind
    }
    // Simulate the internal-orchestrator-secret auth mode (auth.ts sets this).
    if (req.headers["x-test-internal"] === "true") {
      req.isInternalCall = true
    }
    // Simulate the billing hook's resolve (P14) — stamped per test.
    if (stampBillingContext) {
      req.billingContext = stampBillingContext
    }
  })

  await app.register(async (instance) => {
    await creditsRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  // Clear the in-memory balance cache between tests
  invalidateBalanceCache(TEST_USER_ID)
  await app.close()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function authedGet(url: string) {
  return app.inject({
    method: "GET",
    url,
    headers: { "x-test-user-id": TEST_USER_ID },
  })
}

function authedPost(url: string, payload: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url,
    headers: { "x-test-user-id": TEST_USER_ID },
    payload: payload as Record<string, unknown>,
  })
}

/** POST as the internal orchestrator (passes the isInternalCall gate on the
 *  reserve/commit/refund routes). */
function internalPost(url: string, payload: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url,
    headers: { "x-test-user-id": TEST_USER_ID, "x-test-internal": "true" },
    payload: payload as Record<string, unknown>,
  })
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /v1/user/credits", () => {
  it("returns 401 when no userId", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/user/credits",
    })

    expect(res.statusCode).toBe(401)
    const body = res.json()
    expect(body.error.code).toBe("unauthorized")
  })

  it("returns balance data on success", async () => {
    const balance = {
      subscriptionCredits: 100,
      topupCredits: 50,
      dailySpent: 5,
      tier: "basic",
    }
    mockGetBalance.mockResolvedValue(balance)

    const res = await authedGet("/v1/user/credits")

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toEqual({ ...balance, smartAnalysis: true })
    expect(mockGetBalance).toHaveBeenCalledWith(TEST_USER_ID)
  })

  it("returns the personal offers alongside the balance after migration", async () => {
    const { supabase } = await import("@/lib/supabase.js")
    const offers = { smartCeiling: 800, freePrompt: true }
    vi.mocked(supabase.rpc).mockReturnValueOnce(Promise.resolve({ data: offers, error: null }) as never)
    mockGetBalance.mockResolvedValue({ subscriptionCredits: 0, topupCredits: 0, dailySpent: 0, tier: "free" })
    const res = await authedGet("/v1/user/credits")
    expect(res.statusCode).toBe(200)
    expect(res.json().data.analysisOffers).toEqual({ ...offers, smartCeiling: null })
    expect(supabase.rpc).toHaveBeenCalledWith("analysis_offers", { p_user_id: TEST_USER_ID })
  })

  describe("a cached balance is served only while it matches the account's row", () => {
    const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002"
    type Row = { subscription_credits: number; topup_credits: number; app_credits_allowance: number }
    /** The accounts' rows. A charge changes the row and nothing else: no test here clears the cache. */
    let rows: Record<string, Row>
    let rowError: { message: string } | null

    const balanceOf = (row: Row) => ({
      total: row.subscription_credits + row.topup_credits,
      subscription: row.subscription_credits,
      topup: row.topup_credits,
      appCreditsAllowance: row.app_credits_allowance,
      dailySpent: 5,
      tier: "basic",
    })
    const read = (userId = TEST_USER_ID) =>
      app.inject({ method: "GET", url: "/v1/user/credits", headers: { "x-test-user-id": userId } })

    beforeEach(() => {
      rows = {
        [TEST_USER_ID]: { subscription_credits: 100, topup_credits: 50, app_credits_allowance: 20 },
        [OTHER_USER_ID]: { subscription_credits: 7, topup_credits: 0, app_credits_allowance: 0 },
      }
      rowError = null
      mockGetBalance.mockImplementation(async (id: string) => balanceOf(rows[id]))
      vi.mocked(supabase.from).mockImplementation(((table: string) =>
        table === "profiles"
          ? {
              // Only the check's own read is answered; any other read of the row fails, as in the rest of this suite.
              select: (columns: string) =>
                columns.includes("app_credits_allowance")
                  ? {
                      eq: (_column: string, id: string) => ({
                        maybeSingle: async () => (rowError ? { data: null, error: rowError } : { data: { ...rows[id] }, error: null }),
                      }),
                    }
                  : undefined,
            }
          : undefined) as never)
    })
    afterEach(() => {
      vi.mocked(supabase.from).mockReset()
      invalidateBalanceCache(OTHER_USER_ID)
    })

    it("serves the cached answer while nothing moved", async () => {
      const first = await read()
      const second = await read()
      expect(second.statusCode).toBe(200)
      expect(second.json()).toEqual(first.json())
      expect(mockGetBalance).toHaveBeenCalledTimes(1)
    })

    it.each([
      ["subscription credits were charged", { subscription_credits: 60 }],
      ["purchased credits were charged", { topup_credits: 10 }],
      ["credits were added", { topup_credits: 1050 }],
      ["the app allowance was spent", { app_credits_allowance: 0 }],
      ["credits moved between the two pools", { subscription_credits: 90, topup_credits: 60 }],
    ])("answers the new balance when %s, though nobody cleared the cache", async (_what, moved) => {
      expect((await read()).json().data).toMatchObject(balanceOf(rows[TEST_USER_ID]))
      rows[TEST_USER_ID] = { ...rows[TEST_USER_ID], ...moved }
      expect((await read()).json().data).toMatchObject(balanceOf(rows[TEST_USER_ID]))
      expect(mockGetBalance).toHaveBeenCalledTimes(2)
    })

    it("does not serve an old answer that a slow read stored after the charge", async () => {
      const before = balanceOf(rows[TEST_USER_ID])
      mockGetBalance.mockImplementationOnce(async () => {
        rows[TEST_USER_ID] = { ...rows[TEST_USER_ID], subscription_credits: 60 }
        return before
      })
      await read()
      expect((await read()).json().data.subscription).toBe(60)
    })

    it("reads the balance in full when the check fails", async () => {
      await read()
      rowError = { message: "connection reset" }
      const res = await read()
      expect(res.statusCode).toBe(200)
      expect(res.json().data.subscription).toBe(100)
      expect(mockGetBalance).toHaveBeenCalledTimes(2)
    })

    it("does not serve an answer that was cleared while it was being checked", async () => {
      await read()
      const from = vi.mocked(supabase.from).getMockImplementation()!
      vi.mocked(supabase.from).mockImplementation(((table: string) => {
        if (table === "profiles") invalidateBalanceCache(TEST_USER_ID)
        return from(table as never)
      }) as never)
      await read()
      expect(mockGetBalance).toHaveBeenCalledTimes(2)
    })

    it("keeps each account's answer its own", async () => {
      await read()
      expect((await read(OTHER_USER_ID)).json().data.total).toBe(7)
      expect((await read()).json().data.total).toBe(150)
      expect((await read(OTHER_USER_ID)).json().data.total).toBe(7)
      expect(mockGetBalance.mock.calls.map(([id]) => id)).toEqual([TEST_USER_ID, OTHER_USER_ID])
    })

    it("a cleared answer is read again, though the account's credits did not move", async () => {
      const answer = (dailySpent: number) => ({ ...balanceOf(rows[TEST_USER_ID]), dailySpent })
      mockGetBalance.mockResolvedValueOnce(answer(5)).mockResolvedValueOnce(answer(6))
      await read()
      // The row matches, so without a clear the cached answer is served.
      expect((await read()).json().data.dailySpent).toBe(5)

      invalidateBalanceCache(TEST_USER_ID)

      expect((await read()).json().data.dailySpent).toBe(6)
      expect(mockGetBalance).toHaveBeenCalledTimes(2)
    })

    describe("under a single payer, whose charge does not touch the user's own row", () => {
      beforeEach(() => {
        vi.mocked(deploymentPayerActive).mockReturnValue(true)
        vi.mocked(deploymentPayerId).mockReturnValue(PAYER_ID)
      })

      it("answers the user's allowance as it is now, though nobody cleared the cache", async () => {
        mockAllowanceFor.mockResolvedValue({ granted: 1000, remaining: 400, spent: 600 })
        expect((await read()).json().data.allowance).toEqual({ granted: 1000, remaining: 400, enforced: false })
        // The run is refunded by another process.
        mockAllowanceFor.mockResolvedValue({ granted: 1000, remaining: 900, spent: 100 })
        const again = (await read()).json().data
        expect(again.allowance).toEqual({ granted: 1000, remaining: 900, enforced: false })
        expect(again).toMatchObject(balanceOf(rows[TEST_USER_ID]))
        expect(mockGetBalance).toHaveBeenCalledTimes(1)
      })

      it("answers null, never the old allowance, when it can not be read now", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {})
        await read()
        mockAllowanceFor.mockResolvedValue(null)
        expect((await read()).json().data.allowance).toBeNull()
        expect(mockGetBalance).toHaveBeenCalledTimes(1)
        error.mockRestore()
      })
    })

    it("the cache offers no read without the check", async () => {
      // A new export here is a new way to the cached answer: it must go through the check in getCachedBalance.
      const cache = await import("../../billing/balance-cache.js")
      expect(Object.keys(cache).sort()).toEqual(["getCachedBalance", "invalidateBalanceCache", "setCachedBalance"])
    })
  })
})

describe("GET /v1/credits/check", () => {
  it("returns 400 when model query param missing", async () => {
    const res = await authedGet("/v1/credits/check")

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("bad_request")
  })

  it("returns check result on success", async () => {
    const checkResult = { allowed: true, remaining: 95 }
    mockCheckCredits.mockResolvedValue(checkResult)
    mockGetModelCreditCost.mockResolvedValue(5)

    const res = await authedGet("/v1/credits/check?model=nano-banana")

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toEqual({ ...checkResult, creditCost: 5 })
    expect(mockCheckCredits).toHaveBeenCalledWith(TEST_USER_ID, "nano-banana")
    expect(mockGetModelCreditCost).toHaveBeenCalledWith("nano-banana")
  })
})

describe("POST /v1/credits/model-costs", () => {
  it("returns 400 for empty models array", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/model-costs",
      payload: { models: [] },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("takes up to 5000 identifiers in one call", () => {
    // A client asks for its whole price list at once (about 1,400 video ids today); the bound keeps room to grow.
    expect(MODEL_COSTS_MAX_IDS).toBe(5000)
  })

  it("returns 400 for more identifiers than it takes", async () => {
    const models = Array.from({ length: MODEL_COSTS_MAX_IDS + 1 }, (_, i) => `model-${i}`)
    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/model-costs",
      payload: { models },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
    expect(mockGetChargedPriceTable).not.toHaveBeenCalled()
  })

  it("prices a whole price list at the cap from one read of the price table, and names only a few unpriced ids in its warning", async () => {
    const models = Array.from({ length: MODEL_COSTS_MAX_IDS }, (_, i) => `video-model:${i}s`)
    // Every other identifier is priced; the rest are unpriced.
    mockGetChargedPriceTable.mockResolvedValue(priceTable(Object.fromEntries(models.filter((_, i) => i % 2 === 0).map((id) => [id, 10]))))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const res = await app.inject({
        method: "POST",
        url: "/v1/credits/model-costs",
        payload: { models },
      })

      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(Object.keys(body.data)).toHaveLength(MODEL_COSTS_MAX_IDS / 2)
      expect(body.data["video-model:0s"]).toBe(11)
      expect(body.missing).toHaveLength(MODEL_COSTS_MAX_IDS / 2)
      expect(mockGetChargedPriceTable).toHaveBeenCalledTimes(1)
      const said = warn.mock.calls.map((call) => String(call[0])).find((line) => line.includes("unpriced identifier"))
      expect(said).toContain(`${MODEL_COSTS_MAX_IDS / 2} unpriced identifier(s)`)
      expect(said).toContain("(and 2480 more)")
      expect(said).not.toContain("video-model:4999s")
    } finally {
      warn.mockRestore()
    }
  })

  it("returns each identifier at the price a run is charged, from one read of the price table", async () => {
    mockGetChargedPriceTable.mockResolvedValue(priceTable({ "nano-banana": 40, flux: 100, kling: 30 }))

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/model-costs",
      payload: { models: ["nano-banana", "flux", "kling"] },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toEqual({ "nano-banana": 44, flux: 110, kling: 33 })
    expect(body.missing).toEqual([])
    expect(body.errors).toEqual([])
    expect(mockGetChargedPriceTable).toHaveBeenCalledTimes(1)
    expect(mockGetModelCreditCost).not.toHaveBeenCalled()
  })

  it("passes a whole-request quote id through as sent — a full convert and the longest dub", async () => {
    // The longest ids a client sends: a convert at the speaker cap with fractional stems,
    // and a 30-minute dub. Validation must not refuse them, or a client's quote query
    // fails and it falls back to its own arithmetic — the under-quote the ids exist to end.
    const convert = `voice-changer-pro:${Array.from({ length: 8 }, (_, i) => (i % 2 ? `respeak-${199_000 + i}` : `sts-${String(3599 + 1 / 3)}`)).join(",")}`
    mockGetChargedPriceTable.mockResolvedValue(priceTable({ [convert]: 900, "elevenlabs-dubbing-v2:30u": 3000 }))

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/model-costs",
      payload: { models: [convert, "elevenlabs-dubbing-v2:30u"] },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual({ [convert]: 990, "elevenlabs-dubbing-v2:30u": 3300 })

    mockGetModelCreditCost.mockResolvedValue(990)
    const one = await authedGet(`/v1/credits/model-cost?model=${encodeURIComponent(convert)}`)
    expect(one.statusCode).toBe(200)
    expect(one.json().data).toEqual({ model: convert, creditCost: 990 })
    expect(mockGetModelCreditCost).toHaveBeenCalledWith(convert)
  })

  it("returns 200 with partial data + missing[] when one identifier has no price", async () => {
    // Per-model fault isolation: an unpriced identifier must NOT take down the
    // whole batch (which used to 503 the editor's cost preview).
    mockGetChargedPriceTable.mockResolvedValue(priceTable({ "nano-banana": 40, kling: 30 }))

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/model-costs",
      payload: { models: ["nano-banana", "mystery-model", "kling"] },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toEqual({ "nano-banana": 44, kling: 33 })
    expect(body.missing).toEqual(["mystery-model"])
    expect(body.errors).toEqual([])
  })

  it("answers a sanitized 500 when the price table cannot be built at all", async () => {
    mockGetChargedPriceTable.mockRejectedValue(new Error("settings exploded"))

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/model-costs",
      payload: { models: ["nano-banana"] },
    })

    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
  })
})

describe("POST /v1/credits/reserve", () => {
  it("returns 403 for a non-internal caller (user JWT / API token cannot drive credit mutations)", async () => {
    const res = await authedPost("/v1/credits/reserve", {
      jobId: "job-1",
      modelIdentifier: "nano-banana",
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("forbidden")
    expect(mockReserveCredits).not.toHaveBeenCalled()
  })

  it("returns 400 on missing required fields", async () => {
    const res = await internalPost("/v1/credits/reserve", {
      jobId: "job-1",
      // modelIdentifier missing
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("refuses a hold of a model served only by a route before anything is held: no route admission sees this hold", async () => {
    const res = await internalPost("/v1/credits/reserve", { jobId: "job-1", modelIdentifier: "route-only-x:5s:720p" })
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toMatchObject({ code: "route_cannot_take_request", reason: "step_not_offered" })
    expect(mockReserveCredits).not.toHaveBeenCalled()
  })

  it("returns reservation result on success (internal caller)", async () => {
    const reserveResult = {
      usageLogId: "usage-log-1",
      creditsReserved: 4,
      watermark: false,
    }
    mockReserveCredits.mockResolvedValue(reserveResult)

    const res = await internalPost("/v1/credits/reserve", {
      jobId: "job-1",
      modelIdentifier: "nano-banana",
      providerCostUsd: 0.02,
      displayCostUsd: 0.025,
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toEqual(reserveResult)
    expect(mockReserveCredits).toHaveBeenCalledWith(
      TEST_USER_ID,
      "job-1",
      "nano-banana",
      0.02,
      0.025,
      // P14/W4f: the hook-resolved payer rides the options — undefined here
      // (no workspace header on this request), so the reserve is personal.
      { billingContext: undefined },
    )
  })

  it("P14/W4f: the hook-resolved workspace payer rides the reservation — no body field exists", async () => {
    const wsCtx = {
      payer: "workspace",
      userId: TEST_USER_ID,
      workspaceId: "ws-1",
      orgId: "org-1",
      memberCap: null,
      entitlements: {
        watermark: false,
        dailyCapCredits: null,
        parallelism: 12,
        tierForGates: "business",
        freeTierBlocklist: false,
        webFreeMode: false,
        appCreditsAllowance: false,
      },
    }
    stampBillingContext = wsCtx as never
    try {
      mockReserveCredits.mockResolvedValue({ usageLogId: "u-1", creditsReserved: 4, watermark: false })
      const res = await internalPost("/v1/credits/reserve", {
        jobId: "job-1",
        modelIdentifier: "nano-banana",
        // A forged body field must be ignored — the header-validated hook is
        // the only door (this key is not even in the Zod schema).
        billingContext: { payer: "workspace", workspaceId: "evil" },
      })
      expect(res.statusCode).toBe(200)
      const options = mockReserveCredits.mock.calls[0]?.[5] as { billingContext?: unknown }
      expect(options.billingContext).toBe(wsCtx)
    } finally {
      stampBillingContext = undefined
    }
  })
})

describe("POST /v1/credits/commit", () => {
  it("returns 403 for a non-internal caller", async () => {
    const res = await authedPost("/v1/credits/commit", { usageLogId: "usage-log-1", actualCredits: 0 })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("forbidden")
    expect(mockCommitCredits).not.toHaveBeenCalled()
  })

  it("returns success on valid commit (internal caller)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { user_id: TEST_USER_ID },
            error: null,
          }),
        }),
      }),
    } as never)

    mockCommitCredits.mockResolvedValue(undefined)

    const res = await internalPost("/v1/credits/commit", {
      usageLogId: "usage-log-1",
      actualCredits: 3,
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.success).toBe(true)
    expect(mockCommitCredits).toHaveBeenCalledWith("usage-log-1", 3)
  })
})

describe("POST /v1/credits/refund", () => {
  it("returns 403 for a non-internal caller (closes the self-refund free-generation exploit)", async () => {
    const res = await authedPost("/v1/credits/refund", { usageLogId: "usage-log-1" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("forbidden")
    expect(mockRefundCredits).not.toHaveBeenCalled()
  })

  it("returns success on valid refund (internal caller)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { user_id: TEST_USER_ID },
            error: null,
          }),
        }),
      }),
    } as never)

    mockRefundCredits.mockResolvedValue(undefined)

    const res = await internalPost("/v1/credits/refund", {
      usageLogId: "usage-log-1",
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.success).toBe(true)
    expect(mockRefundCredits).toHaveBeenCalledWith("usage-log-1")
  })
})

describe("POST /v1/credits/estimate-workflow", () => {
  it("P14/W8: a workspace payer answers the budget preview through the plugin's ONE formula, degrading to null without it", async () => {
    mockEstimateWorkflowCredits.mockReturnValue(40)
    const wsCtx = {
      payer: "workspace" as const,
      userId: TEST_USER_ID,
      workspaceId: "ws-1",
      orgId: "org-1",
      memberCap: 500,
      entitlements: {
        watermark: false as const,
        dailyCapCredits: null,
        parallelism: 12,
        tierForGates: "business" as const,
        freeTierBlocklist: false as const,
        webFreeMode: false as const,
        appCreditsAllowance: false as const,
      },
    }
    stampBillingContext = wsCtx as never
    try {
      // Plugin present with the headroom member — full preview. `resolve`
      // must exist too: the gated seam accessor (billingService) only hands
      // back a service capable of resolving. NOTE (harness honesty): the
      // context is stamped directly here, bypassing the billing hook — the
      // "a workflowId reaches the workspace branch only through the run
      // predicate" half lives in the PLUGIN's resolver, not in this file.
      pluginBillingHolder.value = {
        resolve: vi.fn(),
        headroom: vi.fn(async () => ({ headroomCredits: 1200, workspaceLabel: "Class 5B" })),
      }
      const withMember = await authedPost("/v1/credits/estimate-workflow", {
        nodes: [{ type: "generate-image" }],
        workflowId: "00000000-0000-4000-8000-00000000aaaa",
      })
      expect(withMember.statusCode).toBe(200)
      expect(withMember.json().data).toEqual({
        totalCredits: 40,
        nodeCount: 1,
        payer: "workspace",
        workspaceId: "ws-1",
        memberCap: 500,
        headroomCredits: 1200,
        workspaceLabel: "Class 5B",
      })

      // Older plugin (no member) — "workspace pays, no preview", never an error.
      pluginBillingHolder.value = { resolve: vi.fn() }
      const withoutMember = await authedPost("/v1/credits/estimate-workflow", {
        nodes: [{ type: "generate-image" }],
      })
      expect(withoutMember.statusCode).toBe(200)
      expect(withoutMember.json().data).toMatchObject({ payer: "workspace", headroomCredits: null })
    } finally {
      stampBillingContext = undefined
      pluginBillingHolder.value = undefined
    }
  })

  it("estimate-workflow response carries estimate: true when any node is metered; a fixed-only answer is byte-identical", async () => {
    mockEstimateWorkflowCredits.mockReturnValue(17)
    const nodes = [{ type: "llm-chat", data: { llmModel: "claude-opus-5.5" } }, { type: "extract-audio" }]
    estimateFlag.value = true
    try {
      const metered = await app.inject({ method: "POST", url: "/v1/credits/estimate-workflow", payload: { nodes } })
      expect(metered.statusCode).toBe(200)
      expect(metered.json().data).toEqual({ totalCredits: 17, estimate: true, nodeCount: 2, payer: "user" })
    } finally {
      estimateFlag.value = false
    }
    // No metered line (and every answer under the rollback): no `estimate` key at all.
    const fixed = await app.inject({ method: "POST", url: "/v1/credits/estimate-workflow", payload: { nodes } })
    expect(fixed.body).toBe('{"data":{"totalCredits":17,"nodeCount":2,"payer":"user"}}')
  })

  it("R49: a metered LLM model with no price is refused 400 llm_model_unpriced, never priced", async () => {
    mockEstimateWorkflowCredits.mockRejectedValueOnce(Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "claude-opus-5.5" }))
    const res = await app.inject({ method: "POST", url: "/v1/credits/estimate-workflow", payload: { nodes: [{ type: "llm-chat", data: { llmModel: "claude-opus-5.5" } }] } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", reason: "llm_model_unpriced", modelId: "claude-opus-5.5" })
  })

  it("a video node whose model's selected route cannot take its request is refused saying why, never a 500", async () => {
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("@/lib/video-route-refusal.js")
    const nodes = [{ type: "generate-video", data: { provider: "seedance-2-5", draft: true, referenceTaskType: "edit" } }]
    for (const [reason, status] of [["draft_edit", 422], ["reference_unreadable", 422], ["size_or_length", 422], ["other", 422], ["unavailable", 503]] as const) {
      mockEstimateWorkflowCredits.mockRejectedValueOnce(new RouteCannotTakeRequestError("seedance-2-5:30s:480p-ref", reason, "not-accepted:some-route-code"))
      const res = await app.inject({ method: "POST", url: "/v1/credits/estimate-workflow", payload: { nodes } })
      expect(res.statusCode, reason).toBe(status)
      expect(res.json()).toEqual({ error: { code: "route_cannot_take_request", reason, message: ROUTE_REFUSAL_MESSAGES[reason], identifier: "seedance-2-5:30s:480p-ref" } })
      expect(res.body).not.toContain("some-route-code")
    }
  })

  it("returns estimated total credits", async () => {
    mockEstimateWorkflowCredits.mockReturnValue(14)

    const nodes = [
      { type: "generate-image" },
      { type: "image-to-video" },
      { type: "combine-videos" },
    ]

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/estimate-workflow",
      payload: { nodes },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toEqual({ totalCredits: 14, nodeCount: 3, payer: "user" })
    // Edges are OPTIONAL: an older caller sends nodes alone and the estimator
    // is handed `undefined`, which is its "assume the pricier lane" signal.
    // No viewer flag and no signed-in caller's drafts: the options are empty.
    expect(mockEstimateWorkflowCredits).toHaveBeenCalledWith(nodes, undefined, {})
  })

  // ── the edge-aware half ────────────────────────────────────────────────
  // Some prices are a GRAPH fact (a transcript wired into add-captions renders
  // through the pricier lane), so the body carries optional node `id`s and
  // `edges`. Both are additive: a body without them must answer exactly as it
  // did before, and a body with them must deliver them to the estimator
  // unchanged — a quote computed from a graph the caller did not send is the
  // under-quote this plumbing exists to prevent.

  it("forwards node ids and edges to the estimator when the caller sends them", async () => {
    mockEstimateWorkflowCredits.mockReturnValue(50)

    const nodes = [
      { id: "tr1", type: "transcribe", data: { provider: "elevenlabs-stt" } },
      { id: "ac1", type: "add-captions", data: { style: "subtitle", text: "Hello" } },
    ]
    const edges = [{ source: "tr1", target: "ac1", targetHandle: "transcript" }]

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/estimate-workflow",
      payload: { nodes, edges },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual({ totalCredits: 50, nodeCount: 2, payer: "user" })
    expect(mockEstimateWorkflowCredits).toHaveBeenCalledWith(nodes, edges, {})
  })

  it("a caller who may use Speaker Map: a use-case node is priced on every recording it reads (multicam)", async () => {
    mockEstimateWorkflowCredits.mockReturnValue(50)
    multicamViewer.on = true
    try {
      const nodes = [{ id: "t", type: "tighten-episode", data: {} }]
      await app.inject({ method: "POST", url: "/v1/credits/estimate-workflow", payload: { nodes } })
      expect(mockEstimateWorkflowCredits).toHaveBeenLastCalledWith(nodes, undefined, { multicam: true })
    } finally {
      multicamViewer.on = false
    }
  })

  it("a caller Speaker Frames is withheld from: an auto framing source is priced as the even split (decided 2026-10-20)", async () => {
    mockEstimateWorkflowCredits.mockReturnValue(50)
    multicamViewer.framesWithheld = true
    try {
      const nodes = [{ id: "t", type: "tighten-episode", data: {} }]
      await app.inject({ method: "POST", url: "/v1/credits/estimate-workflow", payload: { nodes } })
      expect(mockEstimateWorkflowCredits).toHaveBeenLastCalledWith(nodes, undefined, { framesWithheld: true })
    } finally {
      multicamViewer.framesWithheld = false
    }
  })

  it("keeps only the fields the estimate reads: prices, and the preview stop rule's feeds", async () => {
    // The schema is a `z.object`, so anything else (an edge's `id`) is stripped
    // before the estimator sees it. Pinned so nobody later reads a field here
    // that never arrives: the stop rule follows Group membership (`parentId`)
    // and a wire's handle and mode (`sourceHandle`, `data.outputMode`).
    mockEstimateWorkflowCredits.mockReturnValue(30)

    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/estimate-workflow",
      payload: {
        nodes: [{ id: "ac1", type: "add-captions", parentId: "grp", position: { x: 0, y: 0 } }],
        edges: [
          { id: "e1", source: "tr1", sourceHandle: "json", target: "ac1", targetHandle: "transcript", data: { outputMode: "each" } },
        ],
      },
    })

    expect(res.statusCode).toBe(200)
    expect(mockEstimateWorkflowCredits).toHaveBeenCalledWith(
      [{ id: "ac1", type: "add-captions", parentId: "grp" }],
      [{ source: "tr1", sourceHandle: "json", target: "ac1", targetHandle: "transcript", data: { outputMode: "each" } }],
      {},
    )
  })

  it("rejects a malformed edge instead of quoting from half a graph", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/estimate-workflow",
      payload: { nodes: [{ type: "add-captions" }], edges: [{ source: "tr1" }] },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(mockEstimateWorkflowCredits).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// The payer-balance leak, on the two doors credits-balance.ts's guard did not
// cover (spec invariant 7 / D10).
//
// A relay credential authenticates AS the payer (middleware/auth.ts sets
// authKind "app_token" and req.userId = the payer), and `GET /v1/user/credits`
// answered CreditsService.getBalance(payer) — the operator's real wallet — with
// no scope, authKind or payer check. `/v1/credits/check` answers the same pool
// as a sufficiency verdict.
// ---------------------------------------------------------------------------

describe("payer balance is JWT-only (GET /v1/user/credits, GET /v1/credits/check)", () => {
  function payerGet(url: string, authKind?: string) {
    return app.inject({
      method: "GET",
      url,
      headers: {
        "x-test-user-id": PAYER_ID,
        ...(authKind ? { "x-test-auth-kind": authKind } : {}),
      },
    })
  }

  beforeEach(() => {
    vi.mocked(deploymentPayerActive).mockReturnValue(true)
    vi.mocked(deploymentPayerId).mockReturnValue(PAYER_ID)
    mockGetBalance.mockResolvedValue({ credits: 50_000, subscriptionCredits: 50_000, topupCredits: 0, tier: "pro" })
    mockCheckCredits.mockResolvedValue({ hasEnough: true, balance: 50_000, required: 1 })
    mockGetModelCreditCost.mockResolvedValue(1)
  })

  afterEach(() => invalidateBalanceCache(PAYER_ID))

  for (const route of ["/v1/user/credits", "/v1/credits/check?model=nano-banana"]) {
    it(`403s an api_token authenticating as the payer on ${route}`, async () => {
      const res = await payerGet(route, "api_token")
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe("payer_balance_jwt_only")
      expect(mockGetBalance).not.toHaveBeenCalled()
      expect(mockCheckCredits).not.toHaveBeenCalled()
    })

    it(`403s an OAuth app_token (the relay credential) on ${route}`, async () => {
      const res = await payerGet(route, "app_token")
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe("payer_balance_jwt_only")
    })

    it(`still answers the payer's own browser session (jwt) on ${route}`, async () => {
      const res = await payerGet(route, "jwt")
      expect(res.statusCode).toBe(200)
    })

    it(`leaves an ordinary requester's programmatic read alone on ${route}`, async () => {
      const res = await app.inject({
        method: "GET",
        url: route,
        headers: { "x-test-user-id": TEST_USER_ID, "x-test-auth-kind": "api_token" },
      })
      expect(res.statusCode).toBe(200)
    })

    it(`is byte-identical with no deployment payer configured on ${route}`, async () => {
      vi.mocked(deploymentPayerActive).mockReturnValue(false)
      vi.mocked(deploymentPayerId).mockReturnValue(null)
      const res = await payerGet(route, "app_token")
      expect(res.statusCode).toBe(200)
    })
  }

  // The cache is keyed by userId ALONE, so the payer's own browser session
  // warms it — a guard placed after the read would hand that entry to the
  // app_token. This is the ordering assertion.
  it("refuses even when the payer's own session has already warmed the cache", async () => {
    expect((await payerGet("/v1/user/credits", "jwt")).statusCode).toBe(200)
    const res = await payerGet("/v1/user/credits", "app_token")
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("payer_balance_jwt_only")
  })
})
