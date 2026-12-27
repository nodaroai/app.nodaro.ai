import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { TIER_STORAGE_LIMITS } from "../stripe-config.js"

// ---------------------------------------------------------------------------
// Mocks — must use vi.hoisted() for variables referenced inside vi.mock()
// ---------------------------------------------------------------------------

const { mockFrom, mockRpc, tableResponses, getLastMatchedResponse, setLastMatchedResponse, mockHasCreditsRef } = vi.hoisted(() => {
  const tableResponses = new Map<string, { data: unknown; error: unknown }>()
  let lastMatchedResponse: { data: unknown; error: unknown } | null = null
  const mockHasCreditsRef = { value: true }

  function createChain() {
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockImplementation(() =>
        Promise.resolve(lastMatchedResponse ?? { data: null, error: { code: "PGRST116" } })
      ),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
    }
  }

  const mockFrom = vi.fn().mockImplementation((table: string) => {
    lastMatchedResponse = tableResponses.get(table) ?? null
    return createChain()
  })

  const mockRpc = vi.fn().mockResolvedValue({ data: null, error: null })

  return {
    mockFrom,
    mockRpc,
    tableResponses,
    getLastMatchedResponse: () => lastMatchedResponse,
    setLastMatchedResponse: (v: { data: unknown; error: unknown } | null) => { lastMatchedResponse = v },
    mockHasCreditsRef,
  }
})

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: mockFrom,
    auth: { getUser: vi.fn() },
    rpc: mockRpc,
  },
}))

vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: vi.fn().mockResolvedValue({ ai_provider: "kie", cost_markup_percent: 0 }),
}))

// D6: metered LLM pricing is the default; the rollback restores the tier ids.
const llmPricing = vi.hoisted(() => ({ rollback: false }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  hasCredits: () => mockHasCreditsRef.value,
  llmMeteredPricing: () => mockHasCreditsRef.value && !llmPricing.rollback,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  // Length-based speech pricing OFF: the estimate's speech branch is inert and
  // every speech node here prices its flat row — today's arithmetic.
  speechLengthPricingEnabled: () => false,
}))

// ---------------------------------------------------------------------------
// Import module under test (after mocks are registered)
// ---------------------------------------------------------------------------

import {
  CreditsService,
  getNodeModelIdentifier,
  invalidateModelPricingCache,
  PriceNotConfiguredError,
  registerStaticCreditCosts,
  STATIC_CREDIT_COSTS,
} from "../credits.js"
import type { CreditProfile, StorageProfile, EstimateEdge } from "../credits.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Register a mock response for a supabase table query. */
function mockTable(table: string, data: unknown, error: unknown = null) {
  tableResponses.set(table, { data, error })
}

/** Clear all table mock responses and caches between tests. */
function resetMocks() {
  tableResponses.clear()
  setLastMatchedResponse(null)
  mockFrom.mockClear()
  mockRpc.mockClear()
  mockHasCreditsRef.value = true
  invalidateModelPricingCache()
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("CreditsService", () => {
  beforeEach(() => {
    resetMocks()
  })

  // ════════════════════════════════════════════════════════════════════════
  // estimateWorkflowBaseCredits (pure static — no DB)
  // ════════════════════════════════════════════════════════════════════════

  describe("estimateWorkflowBaseCredits", () => {
    it("returns 0 for an empty array", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([])).toBe(0)
    })

    it("returns correct cost for a known node type (generate-image)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "generate-image" }])).toBe(20)
    })

    it("returns correct cost for veo3_lite", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "veo3_lite" }])).toBe(75) // base; markup applied at runtime
    })

    it("returns 0 for an unknown node type", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "totally-unknown" }])).toBe(0)
    })

    it("sums costs for mixed node types", () => {
      const nodes = [
        { type: "generate-image" },   // 2
        { type: "veo3_lite" },        // 75 (base)
        { type: "text-to-speech" },   // 3 (base)
        { type: "ffmpeg" },           // 1
      ]
      expect(CreditsService.estimateWorkflowBaseCredits(nodes)).toBe(135)
    })

    it("returns correct cost for FFmpeg nodes", () => {
      const nodes = [
        { type: "adjust-volume" },   // 10
        { type: "trim-video" },      // 20 — a time cut with no end runs to the clip's end: two units of the 8-second stand-in
        { type: "speed-ramp" },      // 20
        { type: "combine-videos" },  // 10 — one unit: no clips wired yet
      ]
      expect(CreditsService.estimateWorkflowBaseCredits(nodes)).toBe(60)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // checkStorageLimitWithProfile (sync — uses hasCredits)
  // ════════════════════════════════════════════════════════════════════════

  describe("checkStorageLimitWithProfile", () => {
    it("always allows when hasCredits() returns false", () => {
      mockHasCreditsRef.value = false
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "free",
        storage_used_bytes: 999_999_999_999,
        storage_limit_bytes: 1,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.allowed).toBe(true)
      expect(result.limitBytes).toBe(Number.MAX_SAFE_INTEGER)
    })

    it("returns not allowed when used >= limit", () => {
      const limitBytes = 10 * 1024 * 1024 * 1024 // 10 GB
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "basic",
        storage_used_bytes: limitBytes,
        storage_limit_bytes: limitBytes,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.allowed).toBe(false)
      expect(result.error).toContain("Storage limit reached")
      expect(result.error).toContain("GB")
      expect(result.usedBytes).toBe(limitBytes)
      expect(result.limitBytes).toBe(limitBytes)
    })

    it("returns allowed when used < limit", () => {
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "pro",
        storage_used_bytes: 1_000_000,
        storage_limit_bytes: 50 * 1024 * 1024 * 1024,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.allowed).toBe(true)
      expect(result.usedBytes).toBe(1_000_000)
    })

    it("falls back to tier limit when DB has the stale 524288000 default", () => {
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "standard",
        storage_used_bytes: 0,
        storage_limit_bytes: 524288000, // stale 500MB default
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.allowed).toBe(true)
      // Should use tier limit (25 GB), not the stale 500MB
      expect(result.limitBytes).toBe(TIER_STORAGE_LIMITS.standard)
    })

    it("falls back to tier limit when storage_limit_bytes is 0", () => {
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "basic",
        storage_used_bytes: 0,
        storage_limit_bytes: 0,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.limitBytes).toBe(TIER_STORAGE_LIMITS.basic)
    })

    it("falls back to tier limit when storage_limit_bytes is null", () => {
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "pro",
        storage_used_bytes: 0,
        storage_limit_bytes: null,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.limitBytes).toBe(TIER_STORAGE_LIMITS.pro)
    })

    it("uses free tier limit when tier is null", () => {
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: null,
        storage_used_bytes: 0,
        storage_limit_bytes: null,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.limitBytes).toBe(TIER_STORAGE_LIMITS.free)
    })

    it("uses the DB limit when it is valid (not 0 and not 524288000)", () => {
      const customLimit = 15 * 1024 * 1024 * 1024 // 15 GB custom admin override
      const profile: StorageProfile = {
        lifetime_topup_credits: 0,
        tier: "basic",
        storage_used_bytes: 0,
        storage_limit_bytes: customLimit,
      }
      const result = CreditsService.checkStorageLimitWithProfile(profile)
      expect(result.limitBytes).toBe(customLimit)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // checkCreditsWithProfile (async — uses supabase mocks)
  // ════════════════════════════════════════════════════════════════════════

  describe("checkCreditsWithProfile", () => {
    const userId = "user-123"

    const paidProfile: CreditProfile = {
      lifetime_topup_credits: 0,
      tier: "pro",
      subscription_credits: 1000,
      topup_credits: 500,
      daily_spent_credits: 0,
      last_daily_reset: new Date().toISOString(),
    }

    const freeProfile: CreditProfile = {
      lifetime_topup_credits: 0,
      tier: "free",
      subscription_credits: 30,
      topup_credits: 10,
      daily_spent_credits: 0,
      last_daily_reset: new Date().toISOString(),
    }

    it("allows with 999999 balance when hasCredits() returns false", async () => {
      mockHasCreditsRef.value = false
      const result = await CreditsService.checkCreditsWithProfile(userId, freeProfile, "flux")
      expect(result.allowed).toBe(true)
      expect(result.balance).toBe(999999)
      expect(result.watermark).toBe(false)
    })

    it("returns not allowed when model is disabled", async () => {
      mockTable("model_pricing", {
        credit_cost: 5,
        is_enabled: false,
        tier_restriction: null,
      })

      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "disabled-model")
      expect(result.allowed).toBe(false)
      expect(result.error).toContain("disabled")
    })

    it("returns not allowed when tier restriction blocks lower tier", async () => {
      mockTable("model_pricing", {
        credit_cost: 10,
        is_enabled: true,
        tier_restriction: "pro",
      })

      const basicProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "basic",
        subscription_credits: 100,
        topup_credits: 50,
        daily_spent_credits: 0,
        last_daily_reset: new Date().toISOString(),
      }

      const result = await CreditsService.checkCreditsWithProfile(userId, basicProfile, "premium-model")
      expect(result.allowed).toBe(false)
      expect(result.error).toContain("pro tier or higher")
    })

    it("returns not allowed for free-tier blocked models (a 4K composite)", async () => {
      // model_pricing returns no row -> falls back to static costs
      mockTable("model_pricing", null, { code: "PGRST116" })

      const result = await CreditsService.checkCreditsWithProfile(userId, freeProfile, "gemini-omni-video:4k:8")
      expect(result.allowed).toBe(false)
      expect(result.error).toContain("paid subscription")
      expect(result.watermark).toBe(true)
    })

    it("returns not allowed when balance is insufficient", async () => {
      mockTable("model_pricing", {
        credit_cost: 2000,
        is_enabled: true,
        tier_restriction: null,
      })

      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "expensive-model")
      expect(result.allowed).toBe(false)
      expect(result.error).toContain("Insufficient credits")
      expect(result.balance).toBe(1500) // 1000 + 500
      expect(result.required).toBe(2000)
    })

    it("free tier has no daily cap — allowed even after heavy same-day spend", async () => {
      mockTable("model_pricing", {
        credit_cost: 1,
        is_enabled: true,
        tier_restriction: null,
      })

      const heavySpendProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "free",
        subscription_credits: 50,
        topup_credits: 10,
        daily_spent_credits: 1400, // would have exceeded the old 500/day cap
        last_daily_reset: new Date().toISOString(), // today, so no reset
      }

      const result = await CreditsService.checkCreditsWithProfile(userId, heavySpendProfile, "flux")
      expect(result.allowed).toBe(true)
      expect(result.dailyLimit).toBeUndefined()
      expect(result.dailySpent).toBeUndefined()
      expect(result.watermark).toBe(true)
    })

    it("allows paid tier with sufficient balance and no daily limit", async () => {
      mockTable("model_pricing", {
        credit_cost: 5,
        is_enabled: true,
        tier_restriction: null,
      })
      // tier_config returns no daily limit
      mockTable("tier_config", {
        daily_credit_limit: null,
        monthly_credits: 530,
        features: {},
      })

      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "flux")
      expect(result.allowed).toBe(true)
      expect(result.balance).toBe(1500) // 1000 + 500
      expect(result.required).toBe(5)
      expect(result.watermark).toBe(false)
    })

    it("sets watermark=true for free tier", async () => {
      mockTable("model_pricing", {
        credit_cost: 1,
        is_enabled: true,
        tier_restriction: null,
      })

      const lowSpendFreeProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "free",
        subscription_credits: 30,
        topup_credits: 10,
        daily_spent_credits: 0,
        last_daily_reset: new Date().toISOString(),
      }

      const result = await CreditsService.checkCreditsWithProfile(userId, lowSpendFreeProfile, "flux")
      expect(result.allowed).toBe(true)
      expect(result.watermark).toBe(true)
    })

    it("sets watermark=false for paid tier", async () => {
      mockTable("model_pricing", {
        credit_cost: 1,
        is_enabled: true,
        tier_restriction: null,
      })
      mockTable("tier_config", {
        daily_credit_limit: null,
        monthly_credits: 95,
        features: {},
      })

      const basicProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "basic",
        subscription_credits: 50,
        topup_credits: 10,
        daily_spent_credits: 0,
        last_daily_reset: new Date().toISOString(),
      }

      const result = await CreditsService.checkCreditsWithProfile(userId, basicProfile, "flux")
      expect(result.allowed).toBe(true)
      expect(result.watermark).toBe(false)
    })

    it("falls back to static credit cost when model_pricing has no row", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", {
        daily_credit_limit: null,
        monthly_credits: 530,
        features: {},
      })

      // "flux" has STATIC_CREDIT_COSTS["flux"] = 2
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "flux")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(13)
    })

    it("falls back to static cost for ideogram-v3 (2 credits)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "ideogram-v3")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(18)
    })

    it("falls back to static cost for ideogram-v3:TURBO (1 credit)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "ideogram-v3:TURBO")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(18)
    })

    it("falls back to static cost for ideogram-v3:QUALITY (3 credits)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "ideogram-v3:QUALITY")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(18)
    })

    it("falls back to static cost for kling-3.0-motion (base, 10s default)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "kling-3.0-motion")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(300)
    })

    it("falls back to static cost for kling-3.0-motion:1080p (base, 10s default)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "kling-3.0-motion:1080p")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(500)
    })

    it("falls back to static cost for topaz-image-upscale:4K (base)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "topaz-image-upscale:4K")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(50)
    })

    it("falls back to static cost for topaz-image-upscale:8K (base)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "topaz-image-upscale:8K")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(100)
    })

    it("falls back to static cost for suno-mashup (base)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-mashup")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(65)
    })

    it("falls back to static cost for suno-replace-section (2 credits)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-replace-section")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(20)
    })

    it("falls back to static cost for suno-style-boost (1 credit)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-style-boost")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(10)
    })

    it("falls back to static cost for suno-add-instrumental (4 credits)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-add-instrumental")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(30)
    })

    it("falls back to static cost for suno-add-vocals (4 credits)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-add-vocals")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(30)
    })

    it("falls back to static cost for suno-convert-wav (1 credit)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-convert-wav")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(10)
    })

    it("falls back to static cost for suno-upload-extend (4 credits)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "suno-upload-extend")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(30)
    })

    it("falls back to static cost for speech-to-video (base)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "speech-to-video")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(150)
    })

    it("falls back to static cost for speech-to-video:580p (base)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "speech-to-video:580p")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(230)
    })

    it("falls back to static cost for speech-to-video:720p (base)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "speech-to-video:720p")
      expect(result.allowed).toBe(true)
      expect(result.required).toBe(300)
    })

    it("uses subscription_tier when tier is missing", async () => {
      mockTable("model_pricing", {
        credit_cost: 1,
        is_enabled: true,
        tier_restriction: null,
      })
      mockTable("tier_config", {
        daily_credit_limit: null,
        monthly_credits: 235,
        features: {},
      })

      const legacyProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: null,
        subscription_tier: "standard",
        subscription_credits: 100,
        topup_credits: 50,
        daily_spent_credits: 0,
        last_daily_reset: new Date().toISOString(),
      }

      const result = await CreditsService.checkCreditsWithProfile(userId, legacyProfile as CreditProfile, "flux")
      expect(result.allowed).toBe(true)
      // Not free tier -> no watermark
      expect(result.watermark).toBe(false)
    })

    it("allows tier that meets the tier restriction", async () => {
      mockTable("model_pricing", {
        credit_cost: 5,
        is_enabled: true,
        tier_restriction: "standard",
      })
      mockTable("tier_config", {
        daily_credit_limit: null,
        monthly_credits: 530,
        features: {},
      })

      // pro >= standard, so should be allowed
      const result = await CreditsService.checkCreditsWithProfile(userId, paidProfile, "restricted-model")
      expect(result.allowed).toBe(true)
    })

    it("handles null credit columns gracefully", async () => {
      mockTable("model_pricing", {
        credit_cost: 0,
        is_enabled: true,
        tier_restriction: null,
      })
      mockTable("tier_config", {
        daily_credit_limit: null,
        monthly_credits: 530,
        features: {},
      })

      const nullProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "pro",
        subscription_credits: null,
        topup_credits: null,
        daily_spent_credits: null,
        last_daily_reset: null,
      }

      const result = await CreditsService.checkCreditsWithProfile(userId, nullProfile, "free-model")
      expect(result.allowed).toBe(true)
      expect(result.balance).toBe(0)
    })

    it("blocks free tier on app run when no app credits allowance", async () => {
      mockTable("model_pricing", { credit_cost: 2, is_enabled: true, tier_restriction: null })
      const freeAppProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "free", subscription_credits: 30, topup_credits: 0,
        daily_spent_credits: 0, last_daily_reset: new Date().toISOString(),
        app_credits_allowance: 0,
      }
      const result = await CreditsService.checkCreditsWithProfile(userId, freeAppProfile, "flux", true)
      expect(result.allowed).toBe(false)
      expect(result.error).toContain("Insufficient app credits")
      expect(result.appCreditsAllowance).toBe(0)
    })

    it("allows free tier app run when app credits allowance is sufficient", async () => {
      mockTable("model_pricing", { credit_cost: 2, is_enabled: true, tier_restriction: null })
      const freeAppProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "free", subscription_credits: 30, topup_credits: 0,
        daily_spent_credits: 0, last_daily_reset: new Date().toISOString(),
        app_credits_allowance: 10,
      }
      const result = await CreditsService.checkCreditsWithProfile(userId, freeAppProfile, "flux", true)
      expect(result.allowed).toBe(true)
      expect(result.watermark).toBe(true)
    })

    it("skips app allowance check for free tier with topup credits", async () => {
      mockTable("model_pricing", { credit_cost: 2, is_enabled: true, tier_restriction: null })
      const freeWithTopup: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "free", subscription_credits: 10, topup_credits: 20,
        daily_spent_credits: 0, last_daily_reset: new Date().toISOString(),
        app_credits_allowance: 0,
      }
      const result = await CreditsService.checkCreditsWithProfile(userId, freeWithTopup, "flux", true)
      expect(result.allowed).toBe(true)
    })

    it("allows paid tier even with high daily spend (no daily cap for paid)", async () => {
      mockTable("model_pricing", { credit_cost: 10, is_enabled: true, tier_restriction: null })
      const paidDailyProfile: CreditProfile = {
        lifetime_topup_credits: 0,
        tier: "pro", subscription_credits: 500, topup_credits: 100,
        daily_spent_credits: 45, last_daily_reset: new Date().toISOString(),
      }
      const result = await CreditsService.checkCreditsWithProfile(userId, paidDailyProfile, "model")
      expect(result.allowed).toBe(true)
    })

    it("throws PriceNotConfiguredError for unknown model with no DB or static cost (hard-fail policy)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      mockTable("tier_config", { daily_credit_limit: null, monthly_credits: 530, features: {} })
      // Per the 2026-05 hard-fail policy, a missing-price model must reject
      // immediately — no silent fallback to 1 credit (the historic bug that
      // leaked revenue on identifiers like "seedance-2:8s:1080p-ref").
      await expect(
        CreditsService.checkCreditsWithProfile(userId, paidProfile, "totally-unknown-model-xyz"),
      ).rejects.toThrowError(PriceNotConfiguredError)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // estimateWorkflowBaseCredits — composite model identifiers from node data
  // ════════════════════════════════════════════════════════════════════════

  describe("estimateWorkflowBaseCredits with composite identifiers", () => {
    it("resolves gpt-image:high", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "gpt-image", quality: "high" } },
      ])).toBe(60)
    })

    it("resolves gpt-image with medium quality (base)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "gpt-image", quality: "medium" } },
      ])).toBe(10)
    })

    it("resolves flux:2K", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "flux", resolution: "2K" } },
      ])).toBe(20)
    })

    it("resolves flux with 1K (base)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "flux", resolution: "1K" } },
      ])).toBe(13)
    })

    it("resolves nano-banana-2:2K", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "nano-banana-2", resolution: "2K" } },
      ])).toBe(50)
    })

    it("resolves nano-banana-2:4K", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "nano-banana-2", resolution: "4K" } },
      ])).toBe(50)
    })

    it("resolves nano-banana-2-1 at 1K / 2K / 4K", () => {
      for (const [resolution, credits] of [["1K", 10], ["2K", 20], ["4K", 30]] as const) {
        expect(CreditsService.estimateWorkflowBaseCredits([
          { type: "generate-image", data: { provider: "nano-banana-2-1", resolution } },
        ])).toBe(credits)
      }
    })

    it("resolves nano-banana-3 at 1K / 2K / 4K / 8K (t2i and i2i)", () => {
      for (const [resolution, credits] of [["1K", 20], ["2K", 22], ["4K", 31], ["8K", 61]] as const) {
        expect(CreditsService.estimateWorkflowBaseCredits([
          { type: "generate-image", data: { provider: "nano-banana-3", resolution } },
        ])).toBe(credits)
        expect(CreditsService.estimateWorkflowBaseCredits([
          { type: "image-to-image", data: { provider: "nano-banana-3", resolution } },
        ])).toBe(credits)
      }
    })

    it("resolves seedream-5-flash flat at 1K / 2K (t2i and i2i)", () => {
      for (const resolution of ["1K", "2K"] as const) {
        expect(CreditsService.estimateWorkflowBaseCredits([
          { type: "generate-image", data: { provider: "seedream-5-flash", resolution } },
        ])).toBe(10)
        expect(CreditsService.estimateWorkflowBaseCredits([
          { type: "image-to-image", data: { provider: "seedream-5-flash-i2i", resolution } },
        ])).toBe(10)
      }
    })

    it("resolves nano-banana-pro:4K", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "nano-banana-pro", resolution: "4K" } },
      ])).toBe(60)
    })

    it("resolves ideogram-edit:TURBO", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-image", data: { provider: "ideogram-edit", renderingSpeed: "TURBO" } },
      ])).toBe(30)
    })

    it("resolves ideogram-edit:QUALITY", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-image", data: { provider: "ideogram-edit", renderingSpeed: "QUALITY" } },
      ])).toBe(60)
    })

    it("resolves topaz-image-upscale:4K", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "edit-image", data: { provider: "topaz-image-upscale", targetResolution: "4K" } },
      ])).toBe(50)
    })

    // resolveTopazUpscale: the provider has no 8x factor, so a stored 8K target
    // renders — and therefore bills — at the 4x tier. The `:8K` price key stays
    // in STATIC_CREDIT_COSTS for historical usage_logs; nothing reserves it.
    it("resolves a legacy topaz-image-upscale 8K target at the 4x tier", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "edit-image", data: { provider: "topaz-image-upscale", targetResolution: "8K" } },
      ])).toBe(50)
    })

    it("resolves topaz-image-upscale by the explicit factor, overriding a stored target", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "edit-image", data: { provider: "topaz-image-upscale", upscaleFactor: "4" } },
      ])).toBe(50)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "edit-image", data: { provider: "topaz-image-upscale", upscaleFactor: "2", targetResolution: "8K" } },
      ])).toBe(25)
    })

    it("resolves topaz-image-upscale at default 2K (base)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "edit-image", data: { provider: "topaz-image-upscale", targetResolution: "2K" } },
      ])).toBe(25)
    })

    it("resolves seedream:high", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "seedream", quality: "high" } },
      ])).toBe(40)
    })

    it("resolves ai-writer directly", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "ai-writer", data: { provider: "claude" } },
      ])).toBe(4) // base (Sonnet ~$0.041/call)
    })

    it("resolves suno-separate split_stem", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-separate", data: { type: "split_stem" } },
      ])).toBe(130) // base
    })

    it("estimator: suno-separate split_stem_advanced → suno-separate-single", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-separate", data: { type: "split_stem_advanced", stemName: "Bass" } },
      ])).toBe(80)
    })

    it("resolves suno-separate default type", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-separate", data: { type: "separate" } },
      ])).toBe(40) // matches model_pricing (mig 059); STATIC was a stale 5
    })

    it("resolves suno-generate V5", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-generate", data: { model: "V5" } },
      ])).toBe(30) // base
    })

    it("resolves suno-generate V4", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-generate", data: { model: "V4" } },
      ])).toBe(30) // base
    })

    it("resolves suno-cover V5", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-cover", data: { model: "V5" } },
      ])).toBe(30) // base
    })

    it("resolves suno-generate V5_5 to the version key", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-generate", data: { model: "V5_5" } },
      ])).toBe(30) // suno-v5_5
    })

    it.each(["V6", "V6_WILD", "V6_MINI"])("resolves suno-generate %s to its own version key (30)", (model) => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-generate", data: { model } },
      ])).toBe(30)
    })

    // The flat-priced Suno operations charge a per-operation key no matter
    // which version the node carries (routes/suno.ts:648, :710, :771, :852,
    // :907, :1016) — and the four with a model select all default to V5_5
    // (frontend/src/types/nodes.ts:7076, 7103, 7112, 7130). The estimator must
    // quote that flat key, not the version key.
    it("resolves a flat-priced Suno operation by its own key, not the version key", () => {
      // suno-style-boost is 10 and suno-replace-section 20; suno-v5 is 30.
      // Before the contract fix both resolved to suno-v5 and over-quoted.
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-style-boost", data: { model: "V5" } },
      ])).toBe(10)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-replace-section", data: { model: "V5" } },
      ])).toBe(20)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-mashup", data: { model: "V5_5" } },
      ])).toBe(65)
      // Song Mashup is priced by its Vocals choice, never its version.
      const mashup = (vocals: string) =>
        CreditsService.estimateWorkflowBaseCredits([{ type: "suno-mashup", data: { model: "V5_5", vocals } }])
      expect(mashup("songs")).toBe(65)
      expect(mashup("song1")).toBe(60)
      expect(mashup("song2")).toBe(60)
      expect(mashup("music-only")).toBe(54)
      expect(mashup("lyrics")).toBe(54)
    })

    it("resolves suno-lyrics (exempted from V5 check)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-lyrics", data: { model: "V5" } },
      ])).toBe(10) // base
    })

    it("resolves suno-music-video (exempted from V5 check)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "suno-music-video", data: { model: "V5" } },
      ])).toBe(10) // matches model_pricing (mig 059); STATIC was a stale 5
    })

    it("resolves extend-video veo-extend at its one Lite row, whatever tier the node names (a retired fast / quality runs as Lite)", () => {
      for (const model of [undefined, "lite", "fast", "quality"]) {
        expect(CreditsService.estimateWorkflowBaseCredits([
          { type: "extend-video", data: { provider: "veo-extend", ...(model !== undefined ? { model } : {}) } },
        ])).toBe(STATIC_CREDIT_COSTS["veo-extend"])
        expect(getNodeModelIdentifier({ type: "extend-video", data: { provider: "veo-extend", ...(model !== undefined ? { model } : {}) } })).toBe("veo-extend")
      }
      expect(STATIC_CREDIT_COSTS["veo-extend:quality"]).toBeUndefined()
    })

    it("quotes an extend-video node naming no provider as the Seedance 2.5 extend it runs (the default; never the node-type row)", () => {
      const seedance = { type: "extend-video", data: { provider: "seedance-2-5-extend" } }
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "extend-video", data: {} }])).toBe(CreditsService.estimateWorkflowBaseCredits([seedance]))
      expect(getNodeModelIdentifier({ type: "extend-video", data: {} })).toBe(getNodeModelIdentifier(seedance))
      // A saved VEO node keeps its model and its rows.
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "extend-video", data: { provider: "veo-extend", model: "quality" } }])).toBe(STATIC_CREDIT_COSTS["veo-extend"])
      expect(getNodeModelIdentifier({ type: "extend-video", data: { provider: "veo-extend" } })).toBe("veo-extend")
    })

    it("resolves extend-video seedance-2-0-extend default (its seedance-2-0-extend:8s:720p row)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "extend-video", data: { provider: "seedance-2-0-extend" } },
      ])).toBe(625)
    })

    it("resolves extend-video seedance-2-0-extend at 12s 1080p (its seedance-2-0-extend:12s:1080p row)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "extend-video", data: { provider: "seedance-2-0-extend", duration: 12, resolution: "1080p" } },
      ])).toBe(STATIC_CREDIT_COSTS["seedance-2-0-extend:12s:1080p"])
    })

    it("resolves extend-video seedance-2-0-extend per second added (6s 480p is its own row)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "extend-video", data: { provider: "seedance-2-0-extend", duration: 6, resolution: "480p" } },
      ])).toBe(STATIC_CREDIT_COSTS["seedance-2-0-extend:6s:480p"])
    })

    // Seedance 2.5 is charged per second sent and added: with no source wired,
    // the whole 10 s window + the seconds added, on its resolution's two-second row.
    it("resolves extend-video seedance-2-5-extend per second sent and added (no source: the 10 s window)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "extend-video", data: { provider: "seedance-2-5-extend", duration: 6, resolution: "480p" } },
      ])).toBe(Math.ceil(STATIC_CREDIT_COSTS["seedance-2-5-extend:480p:per-2s"]! * (10 + 6) / 2))
    })

    it("quotes a stored node on the retired seedance-2-extend as seedance-2-5-extend", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "extend-video", data: { provider: "seedance-2-extend", duration: 12, resolution: "1080p" } },
      ])).toBe(Math.ceil(STATIC_CREDIT_COSTS["seedance-2-5-extend:1080p:per-2s"]! * (10 + 12) / 2))
    })

    it("resolves I2V kling-3.0:5s:1080p — no sound field estimates the :audio tier (model default is audio ON)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-video", data: { provider: "kling-3.0", duration: 5 } },
      ])).toBe(380) // base — capability defaultOn mirrors the provider's sound default
    })

    it("resolves I2V kling-3.0:5s:1080p with sound explicitly off", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-video", data: { provider: "kling-3.0", duration: 5, sound: false } },
      ])).toBe(260) // base
    })

    it("resolves I2V kling-3.0:5s:1080p:audio", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-video", data: { provider: "kling-3.0", duration: 5, sound: true } },
      ])).toBe(380) // base
    })

    it("prices Kling 3.0 at the node's mode, else its resolution", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-video", data: { provider: "kling-3.0", duration: 5, sound: false, kling3Mode: "4K" } },
      ])).toBe(950)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-video", data: { provider: "kling-3.0", duration: 5, sound: false, kling3Mode: "std" } },
      ])).toBe(190)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "text-to-video", data: { provider: "kling-3.0", duration: 5, sound: false, resolution: "720P" } },
      ])).toBe(190)
    })

    it("resolves T2V grok (override to grok-i2v), at the 6 s 720p it renders when it names neither", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "text-to-video", data: { provider: "grok" } },
      ])).toBe(70)
    })

    it("resolves T2V wan (override to wan-t2v)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "text-to-video", data: { provider: "wan" } },
      ])).toBe(270) // base (wan-t2v)
    })

    it("prices Wan 2.6 and Wan Turbo at the length, size and audio their run is sent, a Generate Video node by the picture wired into it", () => {
      const priced = (type: string, data: Record<string, unknown>, handle?: string) => CreditsService.estimateWorkflowBaseCredits(
        [{ id: "i", type: "upload-image", data: { url: "https://m.test/a.png" } }, { id: "v", type, data }],
        handle ? [{ source: "i", target: "v", targetHandle: handle }] : [],
      )
      expect(priced("image-to-video", { provider: "wan-i2v", duration: 10, resolution: "1080p" })).toBe(530)
      expect(priced("image-to-video", { provider: "wan-turbo", resolution: "720p" })).toBe(200)
      expect(priced("text-to-video", { provider: "wan", duration: 15, resolution: "720p" })).toBe(530)
      // No size named: 720p from a frame and 1080p from text; Wan Turbo 480p and 720p.
      expect(priced("generate-video", { provider: "wan-i2v", duration: 5 }, "startFrame")).toBe(180)
      expect(priced("generate-video", { provider: "wan-i2v", duration: 5 })).toBe(270)
      expect(priced("generate-video", { provider: "wan-turbo" }, "startFrame")).toBe(100)
      expect(priced("generate-video", { provider: "wan-turbo" })).toBe(200)
      expect(priced("video-to-video", { provider: "wan" })).toBe(270)
      expect(priced("video-to-video", { provider: "wan", v2vDuration: "10", v2vResolution: "720p" })).toBe(350)
      expect(priced("video-to-video", { provider: "wan-flash", v2vResolution: "720p" })).toBe(50)
      expect(priced("video-to-video", { provider: "wan-flash", v2vDuration: "10", audio: true })).toBe(300)
    })

    // Decided 2026-11-18: the node's own `videoDuration` is never read for the
    // price. With no driving video the graph knows, the estimate quotes the
    // most the run can be charged for its orientation (10 s keeping the image's,
    // 30 s following the video's).
    it("resolves motion-transfer kling-3.0 1080p with no known video at its orientation's limit, ignoring a declared 5s", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "motion-transfer", data: { provider: "kling-3.0", resolution: "1080p", videoDuration: 5 } },
      ])).toBe(755) // ceil(302 × 10 / 4)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "motion-transfer", data: { provider: "kling-3.0", resolution: "1080p", characterOrientation: "video", videoDuration: 5 } },
      ])).toBe(2265) // ceil(302 × 30 / 4)
    })

    it("resolves motion-transfer from the wired driving video's length, never the node's", () => {
      const upload = (sec: number) => ({ id: "v", type: "upload-video", data: { url: "https://m.test/dance.mp4", videoDurationSec: sec, duration: sec } })
      const wire = [{ source: "v", target: "x", targetHandle: "video" }]
      expect(CreditsService.estimateWorkflowBaseCredits([
        { id: "x", type: "motion-transfer", data: { provider: "kling", resolution: "720p", characterOrientation: "video", videoDuration: 4 } },
        upload(12),
      ], wire)).toBe(378) // ceil(126 × 12 / 4)
      expect(CreditsService.estimateWorkflowBaseCredits([
        { id: "x", type: "motion-transfer", data: { provider: "kling-3.0", resolution: "720p", characterOrientation: "image", videoDuration: 3 } },
        upload(9.4),
      ], wire)).toBe(570) // ceil(228 × 10 / 4)
    })

    // Decided 2026-11-18: Audio Isolation is quoted per started 10 seconds of
    // the audio its wire gives; with no length known, the 30-minute cap.
    it("prorates the still render at the wired audio length before rounding", () => {
      const audio = { id: "a", type: "upload-audio", data: { url: "https://m.test/voice.mp3", metadata: { durationSeconds: 25 } } }
      const wire = [{ source: "a", target: "x", targetHandle: "audio" }]
      const video = { id: "x", type: "still-to-video", data: { resolution: "4K" } }
      expect(CreditsService.estimateWorkflowBaseCredits([video, audio], wire)).toBe(3)
      expect(CreditsService.estimateWorkflowBaseCredits([video])).toBe(6)
    })

    it("resolves audio-isolation per started 10 seconds of the wired audio, else the 30-minute cap", () => {
      const upload = (sec: number) => ({ id: "a", type: "upload-audio", data: { url: "https://m.test/voice.mp3", metadata: { durationSeconds: sec } } })
      const wire = [{ source: "a", target: "x", targetHandle: "audio" }]
      expect(CreditsService.estimateWorkflowBaseCredits([{ id: "x", type: "audio-isolation", data: {} }, upload(25)], wire)).toBe(30) // 3 × 10
      expect(CreditsService.estimateWorkflowBaseCredits([{ id: "x", type: "audio-isolation", data: {} }, upload(8)], wire)).toBe(10)
      expect(CreditsService.estimateWorkflowBaseCredits([{ id: "x", type: "audio-isolation", data: {} }])).toBe(1800) // 180 × 10
    })

    // Decided 2026-11-22: Voice Changer is quoted per started 10 seconds of the
    // audio it revoices — its video wire's when one is wired (a video wins),
    // else its audio wire's; with no length known, the 5-minute cap.
    it("resolves voice-changer per started 10 seconds of the wired audio (a wired video wins), else the 5-minute cap", () => {
      const audio = (sec: number) => ({ id: "a", type: "upload-audio", data: { url: "https://m.test/voice.mp3", metadata: { durationSeconds: sec } } })
      const video = (sec: number) => ({ id: "v", type: "upload-video", data: { url: "https://m.test/talk.mp4", videoDurationSec: sec, duration: sec } })
      const audioWire = { source: "a", target: "x", targetHandle: "audio" }
      const videoWire = { source: "v", target: "x", targetHandle: "video" }
      const x = { id: "x", type: "voice-changer", data: { voiceId: "Rachel" } }
      expect(CreditsService.estimateWorkflowBaseCredits([x, audio(25)], [audioWire])).toBe(30) // 3 × 10
      expect(CreditsService.estimateWorkflowBaseCredits([x, audio(8)], [audioWire])).toBe(10)
      expect(CreditsService.estimateWorkflowBaseCredits([x, video(61), audio(8)], [videoWire, audioWire])).toBe(70) // the video's 7 × 10
      expect(CreditsService.estimateWorkflowBaseCredits([x])).toBe(300) // 30 × 10
    })

    it("resolves motion-transfer kling-3.0 720p per second: no known video quotes the orientation's limit", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "motion-transfer", data: { provider: "kling-3.0", resolution: "720p", videoDuration: 1 } },
      ])).toBe(570) // ceil(228 × 10 / 4)
    })

    it("resolves motion-transfer Wan Animate per second, never below its flat row for the size", () => {
      const upload = (sec: number) => ({ id: "v", type: "upload-video", data: { url: "https://m.test/dance.mp4", videoDurationSec: sec, duration: sec } })
      const wire = [{ source: "v", target: "x", targetHandle: "video" }]
      const replace720 = (sec: number) => CreditsService.estimateWorkflowBaseCredits([
        { id: "x", type: "motion-transfer", data: { provider: "wan-animate-replace", resolution: "720p" } },
        upload(sec),
      ], wire)
      expect(replace720(3)).toBe(410) // its flat 720p row: the floor
      expect(replace720(13)).toBe(410) // ceil(125 × 13 / 4) = 407, below the floor
      expect(replace720(14)).toBe(438) // ceil(125 × 14 / 4)
      expect(replace720(30)).toBe(938) // ceil(125 × 30 / 4)
      // No known video: the most the run can be charged (30 s).
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "motion-transfer", data: { provider: "wan-animate-replace", resolution: "480p" } },
      ])).toBe(450) // ceil(60 × 30 / 4)
    })

    it("resolves motion-transfer Wan Animate Move named 480p as the 720p it runs at", () => {
      const upload = (sec: number) => ({ id: "v", type: "upload-video", data: { url: "https://m.test/dance.mp4", videoDurationSec: sec, duration: sec } })
      const wire = [{ source: "v", target: "x", targetHandle: "video" }]
      for (const resolution of ["480p", "580p", "720p"]) {
        expect(CreditsService.estimateWorkflowBaseCredits([
          { id: "x", type: "motion-transfer", data: { provider: "wan-animate-move", resolution } },
          upload(5),
        ], wire), resolution).toBe(410)
        expect(CreditsService.estimateWorkflowBaseCredits([
          { id: "x", type: "motion-transfer", data: { provider: "wan-animate-move", resolution } },
          upload(30),
        ], wire), resolution).toBe(938)
      }
    })

    it("estimates a retired seedance node as the seedance-2-mini it runs as", () => {
      const retired = CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-video", data: { provider: "seedance", duration: 12 } },
      ])
      expect(retired).toBe(CreditsService.estimateWorkflowBaseCredits([
        { type: "image-to-video", data: { provider: "seedance-2-mini", duration: 12 } },
      ]))
      expect(retired).toBeGreaterThan(0)
    })

    it("falls back for unknown provider", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: { provider: "future-provider" } },
      ])).toBe(20)
    })

    it("handles nodes with empty data object", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "generate-image", data: {} },
      ])).toBe(20)
    })

    it("sums mixed composite and simple nodes", () => {
      const nodes = [
        { type: "generate-image", data: { provider: "gpt-image", quality: "high" } }, // 6 (base)
        { type: "text-to-speech" },                                                     // 3 (base)
        { type: "image-to-video", data: { provider: "kling-3.0", duration: 10, sound: true } }, // 760 (base)
        { type: "suno-separate", data: { type: "split_stem" } },                        // 13 (base)
      ]
      expect(CreditsService.estimateWorkflowBaseCredits(nodes)).toBe(980)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // estimateWorkflowBaseCredits — llm-chat reasoning-effort tier bump
  // (getNodeModelIdentifier must forward data.reasoningEffort into
  // buildLlmCreditIdentifier's 3rd arg — otherwise the pre-run estimate
  // understates a clamped xhigh/max reservation vs. what creditGuard/
  // resolveLlmCreditId actually reserves at runtime.)
  // ════════════════════════════════════════════════════════════════════════

  describe("estimateWorkflowBaseCredits — llm-chat reasoning-effort tier bump", () => {
    // Today's tier figures: they hold under the rollback, byte-identical (the
    // metered price keys are covered in llm-metered-node-ids.test.ts).
    beforeEach(() => { llmPricing.rollback = true })
    afterEach(() => { llmPricing.rollback = false })

    it("resolves llm-chat gpt-5.6-terra at the standard price with no reasoning effort", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "llm-chat", data: { llmModel: "gpt-5.6-terra" } },
      ])).toBe(2)
    })

    it("does not bump the tier for high effort (Claude-family server default, never bumps)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "llm-chat", data: { llmModel: "gpt-5.6-terra", reasoningEffort: "high" } },
      ])).toBe(2)
    })

    it("bumps llm-chat gpt-5.6-terra to the premium price at max reasoning effort (estimator/billing parity)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "llm-chat", data: { llmModel: "gpt-5.6-terra", reasoningEffort: "max" } },
      ])).toBe(6)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // estimateWorkflowBaseCredits — describe-to-picker quotes the run it reserves
  // (decided 2026-10-20: an untouched node runs Gemini 3.8 Flash at Auto on the
  // aggregator and reserves describe-to-picker:economy; Opus 5.5, when chosen,
  // keeps its 2026-10-09 recipe — effort high on Anthropic's own API, the
  // premium-direct row. The bare node-type row it used to fall through to
  // quoted the standard rung whatever the model.)
  // ════════════════════════════════════════════════════════════════════════

  describe("estimateWorkflowBaseCredits — describe-to-picker resolves the default model and effort", () => {
    // Today's tier figures, under the rollback (see above).
    beforeEach(() => { llmPricing.rollback = true })
    afterEach(() => { llmPricing.rollback = false })

    it("an untouched node quotes Gemini 3.8 Flash at Auto: the economy row", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "describe-to-picker", data: {} }]))
        .toBe(STATIC_CREDIT_COSTS["describe-to-picker:economy"])
      expect(STATIC_CREDIT_COSTS["describe-to-picker:economy"]).toBe(10)
    })

    it("Opus 5.5 chosen with no effort quotes its recipe, high: the stated premium-direct row (migration 546)", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([{ type: "describe-to-picker", data: { llmModel: "claude-opus-5.5" } }]))
        .toBe(STATIC_CREDIT_COSTS["describe-to-picker:premium-direct"])
      expect(STATIC_CREDIT_COSTS["describe-to-picker:premium-direct"]).toBe(136)
      expect(STATIC_CREDIT_COSTS["describe-to-picker"]).toBe(18)
      expect(STATIC_CREDIT_COSTS["describe-to-picker:premium"]).toBe(36)
    })

    // The two other legend-sized structured reads (migration 546): llm-structured
    // at describe-to-picker's rungs, text-to-picker (an all-picker read, several
    // times the tokens) on its own rows.
    it("llm-structured carries describe-to-picker's rungs and text-to-picker its own, every rung priced", () => {
      for (const rung of ["economy", "standard", "premium", "premium-direct"] as const) {
        const id = (f: string) => (rung === "standard" ? f : `${f}:${rung}`)
        expect(STATIC_CREDIT_COSTS[id("llm-structured")], rung).toBe(STATIC_CREDIT_COSTS[id("describe-to-picker")])
        expect(STATIC_CREDIT_COSTS[id("text-to-picker")], rung).toBeGreaterThan(STATIC_CREDIT_COSTS[id("describe-to-picker")]!)
      }
      expect([
        STATIC_CREDIT_COSTS["text-to-picker:economy"], STATIC_CREDIT_COSTS["text-to-picker"],
        STATIC_CREDIT_COSTS["text-to-picker:premium"], STATIC_CREDIT_COSTS["text-to-picker:premium-direct"],
      ]).toEqual([16, 41, 81, 200])
    })

    it("another model with no effort keeps its Auto price: the default effort never follows a model switch", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "describe-to-picker", data: { llmModel: "gemini-3.8-flash" } },
      ])).toBe(STATIC_CREDIT_COSTS["describe-to-picker:economy"])
    })

    it("an explicit effort is quoted as set: on Opus 5 (premium, not the default) it moves the quote to premium-direct", () => {
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "describe-to-picker", data: { llmModel: "claude-opus-5" } },
      ])).toBe(STATIC_CREDIT_COSTS["describe-to-picker:premium"])
      // A Claude effort runs on Anthropic's own API, one rung up.
      expect(CreditsService.estimateWorkflowBaseCredits([
        { type: "describe-to-picker", data: { llmModel: "claude-opus-5", reasoningEffort: "low" } },
      ])).toBe(STATIC_CREDIT_COSTS["describe-to-picker:premium-direct"])
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // STATIC_CREDIT_COSTS — Seedance 2 1080p coverage (no DB dependency)
  // ════════════════════════════════════════════════════════════════════════
  // `estimateWorkflowBaseCredits` doesn't thread `resolution`/`hasVideoRef`
  // into buildVideoCreditModelIdentifier (uses defaults), so the 1080p
  // composites are exercised in production via the route handler path
  // (`generate-video.ts` / `text-to-video.ts` / `lip-sync.ts`) which
  // calls `buildVideoCreditModelIdentifier` with the full param set.
  // These assertions cover the lookup table directly so missing entries
  // — which would silently fall back to `creditCost: 1` per
  // `getModelCreditBaseCost` — fail CI.
  describe("STATIC_CREDIT_COSTS — seedance-2 family 1080p tier", () => {
    it.each([
      // Authoritative KIE rates: 1080p = 102 KIE cr/s (no video) / 62 (with video).
      // (Corrected from the original 1.5×-of-720p estimate, which under-billed ~40%.)
      // 4K coverage lives in the dedicated seedance-2-pricing.test.ts.
      ["seedance-2:4s:1080p", 1020],
      ["seedance-2:8s:1080p", 2040],
      ["seedance-2:12s:1080p", 3060],
      ["seedance-2:15s:1080p", 3830],
      ["seedance-2:4s:1080p-ref", 620],
      ["seedance-2:8s:1080p-ref", 1240],
      ["seedance-2:12s:1080p-ref", 1860],
      ["seedance-2:15s:1080p-ref", 2330],
      // NOTE: seedance-2-fast has NO 1080p tier (KIE sells it at 480p/720p only,
      // verified 2026-06-25). The previously-seeded fast 1080p composites were
      // guessed (1.5×-of-720p) and were removed in migration 239.
    ])('STATIC_CREDIT_COSTS["%s"] is %i', (identifier, credits) => {
      expect(STATIC_CREDIT_COSTS[identifier]).toBe(credits)
    })

    // Sanity — 1080p must always be more expensive than 720p at the same
    // duration / ref state. If a future re-price inverts this it almost
    // certainly indicates a typo.
    // seedance-2-fast is intentionally absent: it has NO 1080p tier (480p/720p
    // only). Only the full seedance-2 spans 480p→720p→1080p.
    it.each([
      ["seedance-2", "4s", false],
      ["seedance-2", "8s", false],
      ["seedance-2", "12s", false],
      ["seedance-2", "15s", false],
      ["seedance-2", "8s", true],
    ])("%s:%s%s — 1080p > 720p > 480p", (provider, duration, withRef) => {
      const suffix = withRef ? "-ref" : ""
      const k480 = STATIC_CREDIT_COSTS[`${provider}:${duration}:480p${suffix}`]
      const k720 = STATIC_CREDIT_COSTS[`${provider}:${duration}:720p${suffix}`]
      const k1080 = STATIC_CREDIT_COSTS[`${provider}:${duration}:1080p${suffix}`]
      expect(k480).toBeDefined()
      expect(k720).toBeDefined()
      expect(k1080).toBeDefined()
      // >= not >: the per-task KIE join showed 480p's real cost is higher than
      // the old table assumed, so after re-derivation some 480p cells now equal
      // their 720p sibling. The invariant that matters is that a HIGHER
      // resolution is never CHEAPER.
      expect(k720!).toBeGreaterThanOrEqual(k480!)
      expect(k1080!).toBeGreaterThanOrEqual(k720!)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // estimateWorkflowBaseCredits — add-captions follows the RENDERER
  //
  // The price of a caption node is not a property of the node type: a plain
  // static subtitle is an FFmpeg drawtext burn, anything styled / timed /
  // transcribed / segmented is a Remotion render at the kinetic price. The
  // estimate asks the same shared predicate the route, the orchestrator's
  // reservation and the worker's dispatch ask, so a quote can never say
  // "FFmpeg" while the reservation bills a render.
  // ════════════════════════════════════════════════════════════════════════

  describe("estimateWorkflowBaseCredits for add-captions", () => {
    /**
     * The node's own data, in a graph whose wiring is KNOWN and empty: an id so
     * the estimator can match edges to this node, and an explicit `[]` so
     * "nothing is wired in" is a fact rather than a gap. A caller who passes no
     * edges gets the pricier lane instead (pinned separately below).
     */
    const estimate = (data: Record<string, unknown>, edges: EstimateEdge[] = []) =>
      CreditsService.estimateWorkflowBaseCredits([{ id: "ac1", type: "add-captions", data }], edges)

    it("quotes the FFmpeg price for a plain-text subtitle", () => {
      expect(estimate({ style: "subtitle", text: "hello world" })).toBe(30)
    })

    it("quotes the FFmpeg price when the style is unset (subtitle default)", () => {
      expect(estimate({ text: "hello world" })).toBe(30)
    })

    it("quotes the kinetic price for a kinetic style", () => {
      expect(estimate({ style: "word-highlight", text: "hello world" })).toBe(50)
    })

    it("reads the canvas `captionStyle` spelling too", () => {
      expect(estimate({ captionStyle: "karaoke", text: "hello world" })).toBe(50)
    })

    it("quotes kinetic for a subtitle carrying a styling lever (look)", () => {
      expect(estimate({ style: "subtitle", text: "hello world", look: "outline" })).toBe(50)
    })

    it("quotes kinetic for a subtitle carrying maxWordsPerLine", () => {
      // The newest styling lever — line grouping is a Remotion capability, so a
      // subtitle that carries it routes (and bills) as a render.
      expect(estimate({ style: "subtitle", text: "hello world", maxWordsPerLine: 3 })).toBe(50)
    })

    it("quotes kinetic for a subtitle fed by a wired transcript", () => {
      expect(estimate({ style: "subtitle", transcript: { words: [] } })).toBe(50)
    })

    it("quotes kinetic for per-segment treatments", () => {
      expect(estimate({ style: "subtitle", text: "hi", segments: [{ startMs: 0, endMs: 10 }] })).toBe(50)
    })

    it("quotes kinetic when there is no text — the caption source is transcription", () => {
      // The estimate cannot see a wired upstream text, and auto-transcription
      // produces TIMED captions the drawtext pass cannot show. Over-quoting here
      // is correct; under-quoting a render never is.
      expect(estimate({ style: "subtitle" })).toBe(50)
      expect(estimate({ style: "subtitle", text: "" })).toBe(50)
    })

    // ── the graph half ──────────────────────────────────────────────────
    // Whether a timed caption source reaches this node is a fact about the
    // EDGES, not about the node, and it beats anything the node's own data
    // says. The run reserves on what the edge delivered, so a nodes-only
    // quote of the cheap row against a render is the under-quote this branch
    // exists to close.

    it("quotes kinetic when a transcript is wired in, whatever the node's own text says", () => {
      expect(
        estimate({ style: "subtitle", text: "hello world" }, [
          { source: "tr1", target: "ac1", targetHandle: "transcript" },
        ]),
      ).toBe(50)
    })

    it("quotes kinetic for a transcribe node wired in on any handle", () => {
      // input-resolver hands a transcribe → add-captions edge word-timed
      // `captions` alongside the text, so the render is Remotion even though
      // the edge names no `transcript` handle.
      expect(
        CreditsService.estimateWorkflowBaseCredits(
          [
            { id: "tr1", type: "transcribe", data: { provider: "elevenlabs-stt" } },
            { id: "ac1", type: "add-captions", data: { style: "subtitle", text: "hello world" } },
          ],
          [{ source: "tr1", target: "ac1" }],
        ),
      ).toBe(STATIC_CREDIT_COSTS["elevenlabs-stt"] + 50)
    })

    it("leaves the cheap quote alone for an edge that is not a caption source", () => {
      expect(
        estimate({ style: "subtitle", text: "hello world" }, [{ source: "up1", target: "ac1" }]),
      ).toBe(30)
    })

    it("quotes the pricier lane when the caller passes NO edges at all", () => {
      // A nodes-only caller (the older estimate-workflow body) cannot be told
      // whether a transcript is wired in. Unknown ⇒ quote the render.
      expect(
        CreditsService.estimateWorkflowBaseCredits([{ id: "ac1", type: "add-captions", data: { style: "subtitle", text: "hello world" } }]),
      ).toBe(50)
    })

    it("quotes the pricier lane for a node with no id — its edges cannot be matched", () => {
      expect(
        CreditsService.estimateWorkflowBaseCredits([{ type: "add-captions", data: { style: "subtitle", text: "hello world" } }], []),
      ).toBe(50)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // model pricing cache (TtlCache behavior)
  // ════════════════════════════════════════════════════════════════════════

  describe("model pricing cache", () => {
    it("returns cached result on second call without hitting DB", async () => {
      mockTable("model_pricing", { credit_cost: 5, is_enabled: true, tier_restriction: null })
      const cost1 = await CreditsService.getModelCreditCost("cache-test-model")
      tableResponses.clear()
      const cost2 = await CreditsService.getModelCreditCost("cache-test-model")
      expect(cost1).toBe(5)
      expect(cost2).toBe(5)
    })

    it("returns fresh data after cache invalidation", async () => {
      mockTable("model_pricing", { credit_cost: 5, is_enabled: true, tier_restriction: null })
      const cost1 = await CreditsService.getModelCreditCost("invalidate-test")
      expect(cost1).toBe(5)
      invalidateModelPricingCache()
      mockTable("model_pricing", { credit_cost: 10, is_enabled: true, tier_restriction: null })
      const cost2 = await CreditsService.getModelCreditCost("invalidate-test")
      expect(cost2).toBe(10)
    })
  })

  // ════════════════════════════════════════════════════════════════════════
  // PriceNotConfiguredError — hard-fail policy for missing prices
  // ════════════════════════════════════════════════════════════════════════
  //
  // History: prior to 2026-05, a credit identifier with neither a
  // model_pricing DB row NOR a STATIC_CREDIT_COSTS entry silently fell back
  // to 1 credit. This leaked revenue when callers constructed composite
  // identifiers (e.g. "seedance-2:8s:1080p-ref") that nobody had registered.
  // The policy now is "be explicit or fail" — getModelCreditBaseCost throws
  // PriceNotConfiguredError, which credit-guard-impl translates into 503.

  describe("PriceNotConfiguredError (hard-fail policy)", () => {
    it("throws when getModelCreditCost is called with an unknown identifier", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      await expect(
        CreditsService.getModelCreditCost("totally-unknown-identifier-zzz"),
      ).rejects.toThrowError(PriceNotConfiguredError)
    })

    it("PriceNotConfiguredError carries the offending identifier", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      try {
        await CreditsService.getModelCreditCost("seedance-2:8s:1080p-ref-zzz")
        throw new Error("expected PriceNotConfiguredError but none was thrown")
      } catch (err) {
        expect(err).toBeInstanceOf(PriceNotConfiguredError)
        expect((err as PriceNotConfiguredError).modelIdentifier).toBe("seedance-2:8s:1080p-ref-zzz")
        expect((err as Error).message).toContain("seedance-2:8s:1080p-ref-zzz")
      }
    })

    it("does NOT throw when STATIC_CREDIT_COSTS has an entry (DB miss but static hit)", async () => {
      mockTable("model_pricing", null, { code: "PGRST116" })
      // "flux" has a STATIC_CREDIT_COSTS entry of 2 — should NOT throw
      const cost = await CreditsService.getModelCreditCost("flux")
      expect(cost).toBe(13)
    })

    it("does NOT throw when model_pricing has a row (DB hit)", async () => {
      mockTable("model_pricing", { credit_cost: 42, is_enabled: true, tier_restriction: null })
      const cost = await CreditsService.getModelCreditCost("unknown-but-in-db")
      expect(cost).toBe(42)
    })

    it("propagates from reserveCredits when identifier is unknown (commit/refund path unreachable)", async () => {
      // The reservation path also calls getModelCreditCostFromDB and must
      // surface the error to the caller — credit-guard-impl catches it and
      // deletes the orphan job row.
      mockTable("model_pricing", null, { code: "PGRST116" })
      await expect(
        CreditsService.reserveCredits("user-1", "job-1", "totally-unknown-zzz", 0, 0),
      ).rejects.toThrowError(PriceNotConfiguredError)
    })
  })
})

// ════════════════════════════════════════════════════════════════════════
// registerStaticCreditCosts — additive registration hook for private plugins
// (Stage 1 Task 8: backend/src/lib/private-plugins/load.ts calls this for
// every loaded plugin's staticCreditCosts()).
// ════════════════════════════════════════════════════════════════════════

describe("registerStaticCreditCosts", () => {
  // Use distinctive fake identifiers so these tests can never collide with a
  // real STATIC_CREDIT_COSTS entry, and clean them up after each test so
  // this module-level mutation never leaks into other describe blocks in
  // this file (STATIC_CREDIT_COSTS is a shared singleton object).
  afterEach(() => {
    delete STATIC_CREDIT_COSTS["__test_private_plugin_new_id__"]
    delete STATIC_CREDIT_COSTS["__test_private_plugin_existing_id__"]
  })

  it("adds an identifier that doesn't already exist", () => {
    expect(STATIC_CREDIT_COSTS["__test_private_plugin_new_id__"]).toBeUndefined()

    registerStaticCreditCosts({ "__test_private_plugin_new_id__": 7 })

    expect(STATIC_CREDIT_COSTS["__test_private_plugin_new_id__"]).toBe(7)
  })

  it("does NOT overwrite an identifier that already exists (core pricing wins)", () => {
    // "flux" is a real core STATIC_CREDIT_COSTS entry (value 2). A plugin
    // must never be able to override core-defined pricing.
    expect(STATIC_CREDIT_COSTS["flux"]).toBe(13)

    registerStaticCreditCosts({ flux: 999 })

    expect(STATIC_CREDIT_COSTS["flux"]).toBe(13)
  })

  it("is idempotent — calling twice with the same map has no additional effect", () => {
    registerStaticCreditCosts({ "__test_private_plugin_existing_id__": 4 })
    registerStaticCreditCosts({ "__test_private_plugin_existing_id__": 999 })

    expect(STATIC_CREDIT_COSTS["__test_private_plugin_existing_id__"]).toBe(4)
  })

  it("supports multiple new identifiers in one call", () => {
    registerStaticCreditCosts({
      "__test_private_plugin_new_id__": 1,
      "__test_private_plugin_existing_id__": 2,
    })

    expect(STATIC_CREDIT_COSTS["__test_private_plugin_new_id__"]).toBe(1)
    expect(STATIC_CREDIT_COSTS["__test_private_plugin_existing_id__"]).toBe(2)
  })
})
