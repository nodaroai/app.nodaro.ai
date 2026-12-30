import { describe, it, expect } from "vitest"
import { buildVideoCreditModelIdentifier, geminiOmniEditCreditId } from "@nodaro/shared/credits"
import { modelAvailabilityRefusal } from "../model-availability.js"
import {
  STRIPE_PRODUCTS,
  PRICE_TO_PLAN,
  ON_SALE_PRICE_TO_PLAN,
  RETIRED_PRICE_TO_PLAN,
  TOP_UPS,
  TIER_CREDITS,
  TIER_PARALLELISM,
  TIER_STORAGE_LIMITS,
  RETENTION_DAYS,
  FREE_TIER_RESTRICTIONS,
  getTierFromPriceId,
  getTopupCredits,
} from "../stripe-config.js"

describe("stripe-config", () => {
  describe("STRIPE_PRODUCTS", () => {
    it("has the plans on sale, and Basic and Standard for those renewing on them", () => {
      const tiers = Object.keys(STRIPE_PRODUCTS)
      expect(tiers).toEqual(["starter", "basic", "standard", "pro", "business"])
    })

    it("each product has productId, monthly, yearly as non-empty strings", () => {
      for (const [tier, product] of Object.entries(STRIPE_PRODUCTS) as Array<[string, { productId: string; monthly: string; yearly: string | null }]>) {
        expect(product.productId, `${tier}.productId`).toEqual(expect.any(String))
        expect(product.productId.length, `${tier}.productId length`).toBeGreaterThan(0)
        expect(product.monthly, `${tier}.monthly`).toEqual(expect.any(String))
        expect(product.monthly.length, `${tier}.monthly length`).toBeGreaterThan(0)
        expect(product.yearly, `${tier}.yearly`).toMatch(/^price_/)
      }
    })
  })

  describe("ON_SALE_PRICE_TO_PLAN", () => {
    it("has 6 entries: Starter, Pro and Business in both intervals", () => {
      expect(Object.keys(ON_SALE_PRICE_TO_PLAN)).toHaveLength(6)
    })

    it("every STRIPE_PRODUCTS price ID maps to its plan, and is on sale only for a plan on sale", () => {
      for (const [tier, product] of Object.entries(STRIPE_PRODUCTS) as Array<[string, { productId: string; monthly: string; yearly: string | null }]>) {
        expect(PRICE_TO_PLAN[product.monthly], `${tier} monthly`).toEqual({ plan: tier, interval: "monthly" })
        if (product.yearly) expect(PRICE_TO_PLAN[product.yearly], `${tier} yearly`).toEqual({ plan: tier, interval: "yearly" })
        expect(product.monthly in ON_SALE_PRICE_TO_PLAN, tier).toBe(["starter", "pro", "business"].includes(tier))
      }
    })
  })

  describe("retired prices", () => {
    it("are never on sale", () => {
      for (const id of Object.keys(RETIRED_PRICE_TO_PLAN)) {
        expect(ON_SALE_PRICE_TO_PLAN[id], id).toBeUndefined()
      }
    })

    it("still resolve to their plan, so subscriptions renewing on them keep their tier", () => {
      for (const [id, plan] of Object.entries(RETIRED_PRICE_TO_PLAN)) {
        expect(PRICE_TO_PLAN[id], id).toEqual(plan)
        expect(getTierFromPriceId(id), id).toBe(plan.plan)
      }
    })

    it("keeps the $108/year Basic price on Basic yearly", () => {
      expect(PRICE_TO_PLAN["price_1T92PK6EOX16l3P8f7VcNi21"]).toEqual({ plan: "basic", interval: "yearly" })
    })

    it("PRICE_TO_PLAN is exactly the on-sale and retired prices", () => {
      expect(PRICE_TO_PLAN).toEqual({ ...ON_SALE_PRICE_TO_PLAN, ...RETIRED_PRICE_TO_PLAN })
    })
  })

  describe("TOP_UPS", () => {
    it("has the 3 packs on sale and the 4 former ones", () => {
      expect(Object.keys(TOP_UPS)).toHaveLength(7)
    })

    it("all credit values are positive", () => {
      for (const [priceId, credits] of Object.entries(TOP_UPS)) {
        expect(credits, priceId).toBeGreaterThan(0)
      }
    })
  })

  describe("TIER_CREDITS", () => {
    it("has free, basic, standard, pro, business tiers", () => {
      expect(Object.keys(TIER_CREDITS)).toEqual(
        expect.arrayContaining(["free", "basic", "standard", "pro", "business"])
      )
    })

    it("values are ascending from free to business", () => {
      expect(TIER_CREDITS.free).toBeLessThan(TIER_CREDITS.basic)
      expect(TIER_CREDITS.basic).toBeLessThan(TIER_CREDITS.standard)
      expect(TIER_CREDITS.standard).toBeLessThan(TIER_CREDITS.pro)
      expect(TIER_CREDITS.pro).toBeLessThan(TIER_CREDITS.business)
    })
  })

  describe("TIER_PARALLELISM", () => {
    it("values are ascending: free < basic < standard < pro < business", () => {
      expect(TIER_PARALLELISM.free).toBeLessThan(TIER_PARALLELISM.basic)
      expect(TIER_PARALLELISM.basic).toBeLessThan(TIER_PARALLELISM.standard)
      expect(TIER_PARALLELISM.standard).toBeLessThan(TIER_PARALLELISM.pro)
      expect(TIER_PARALLELISM.pro).toBeLessThan(TIER_PARALLELISM.business)
    })
  })

  // TIER_LLM_LIMITS was deleted with the payg map split — it was a dead
  // constant (zero production imports; display copy lives in pricing-data.ts).

  describe("TIER_STORAGE_LIMITS", () => {
    it("values are ascending, enterprise > business", () => {
      expect(TIER_STORAGE_LIMITS.free).toBeLessThan(TIER_STORAGE_LIMITS.basic)
      expect(TIER_STORAGE_LIMITS.basic).toBeLessThan(TIER_STORAGE_LIMITS.standard)
      expect(TIER_STORAGE_LIMITS.standard).toBeLessThan(TIER_STORAGE_LIMITS.pro)
      expect(TIER_STORAGE_LIMITS.pro).toBeLessThan(TIER_STORAGE_LIMITS.business)
      expect(TIER_STORAGE_LIMITS.business).toBeLessThan(TIER_STORAGE_LIMITS.enterprise)
    })

    it("free tier is 1 GB", () => {
      expect(TIER_STORAGE_LIMITS.free).toBe(1 * 1024 * 1024 * 1024)
    })
  })

  describe("RETENTION_DAYS", () => {
    it("has free_media and canceled_grace", () => {
      expect(RETENTION_DAYS.free_media).toBe(60)
      expect(RETENTION_DAYS.canceled_grace).toBe(60)
    })
  })

  describe("FREE_TIER_RESTRICTIONS", () => {
    it("dailyCreditCap is disabled (null = no daily cap)", () => {
      expect(FREE_TIER_RESTRICTIONS.dailyCreditCap).toBeNull()
    })

    it("blockedModels holds the 4K composites; the retired veo3 / veo3.1 left with their models", () => {
      expect(FREE_TIER_RESTRICTIONS.blockedModels).toContain("gemini-omni-video:4k:8")
      expect(FREE_TIER_RESTRICTIONS.blockedModels).not.toContain("veo3")
      expect(FREE_TIER_RESTRICTIONS.blockedModels).not.toContain("veo3.1")
    })

    it("blocks the 4K tier of BOTH Gemini Omni SKUs (video + flash)", () => {
      // The gate is an exact-string match, so every 4K composite the credit
      // identifier can emit needs its own entry — a missing one is silently
      // free-tier-available. gemini-omni-flash mirrors its sibling exactly.
      for (const provider of ["gemini-omni-video", "gemini-omni-flash"]) {
        for (const suffix of ["4", "6", "8", "10", "vref"]) {
          expect(FREE_TIER_RESTRICTIONS.blockedModels).toContain(`${provider}:4k:${suffix}`)
        }
      }
    })

    it.each(["gemini-omni-video", "gemini-omni-flash"])("blocks a %s 4K edit at every length of its clip, and none below 4K", (model) => {
      for (let sec = 1; sec <= 10; sec++) {
        expect(FREE_TIER_RESTRICTIONS.blockedModels).toContain(geminiOmniEditCreditId(model, sec, "4k"))
        for (const resolution of ["720p", "1080p"]) {
          expect(FREE_TIER_RESTRICTIONS.blockedModels).not.toContain(geminiOmniEditCreditId(model, sec, resolution))
        }
      }
    })

    it("blocks exactly Vidu Q4's 4K tier — every 4K composite the builder emits, nothing below it", () => {
      // Exact-string gate: each 4K composite needs its own entry, so the list is
      // compared against what buildVideoCreditModelIdentifier actually emits for
      // every allowed duration (3-16s), not against a hand-typed copy.
      const vidu = (FREE_TIER_RESTRICTIONS.blockedModels as readonly string[]).filter((m) => m.startsWith("vidu-q4"))
      const emitted4k = Array.from({ length: 14 }, (_, i) =>
        buildVideoCreditModelIdentifier("vidu-q4", i + 3, undefined, "image-to-video", undefined, "4k"))
      expect([...vidu].sort()).toEqual([...emitted4k].sort())
      expect(vidu).toContain("vidu-q4:16s:4k")
      for (const res of ["540p", "720p", "1080p", "2k"]) {
        expect(vidu).not.toContain(buildVideoCreditModelIdentifier("vidu-q4", 5, undefined, "image-to-video", undefined, res))
      }
      expect(vidu).not.toContain("vidu-q4")

      // The shared availability decision refuses it under free semantics only.
      const row = { isEnabled: true, tierRestriction: null }
      expect(modelAvailabilityRefusal("vidu-q4:8s:4k", row, { tierForGates: "free", freeSemantics: true })?.reason).toBe("blocked")
      expect(modelAvailabilityRefusal("vidu-q4:8s:2k", row, { tierForGates: "free", freeSemantics: true })).toBeNull()
      expect(modelAvailabilityRefusal("vidu-q4:8s:4k", row, { tierForGates: "pro", freeSemantics: false })).toBeNull()
    })

    it("blocks no wan-3 composite (per-second family, bounded by the signup grant)", () => {
      expect(FREE_TIER_RESTRICTIONS.blockedModels.filter((m) => m.startsWith("wan-3"))).toEqual([])
    })
  })

  describe("getTierFromPriceId", () => {
    it("returns basic for known basic monthly price", () => {
      expect(getTierFromPriceId(STRIPE_PRODUCTS.basic.monthly)).toBe("basic")
    })

    it("returns pro for known pro yearly price", () => {
      expect(getTierFromPriceId(STRIPE_PRODUCTS.pro.yearly)).toBe("pro")
    })

    it("returns free for unknown price ID", () => {
      expect(getTierFromPriceId("price_unknown_xyz")).toBe("free")
    })
  })

  describe("getTopupCredits", () => {
    it("returns the first pack's credits", () => {
      const firstPriceId = Object.keys(TOP_UPS)[0]
      expect(getTopupCredits(firstPriceId)).toBe(8000)
    })

    it("returns a former pack's credits", () => {
      const keys = Object.keys(TOP_UPS)
      const lastPriceId = keys[keys.length - 1]
      expect(getTopupCredits(lastPriceId)).toBe(36000)
    })

    it("returns null for unknown price ID", () => {
      expect(getTopupCredits("price_unknown_xyz")).toBeNull()
    })
  })
})
