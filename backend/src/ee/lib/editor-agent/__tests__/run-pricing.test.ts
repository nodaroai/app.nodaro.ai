/**
 * The server's price of each part of an agent-started run's quote
 * (run-pricing.ts): credit ids at their charged price, times their count; a
 * model call at the ceiling of the largest request it can make for the video's
 * length; never a figure of the tab's. A part it cannot price is listed with
 * why, and the wire refuses a part priced another way than its code is.
 */
import { describe, expect, it, vi } from "vitest"
import { LLM_CEILING_FIXED_TOKENS, LLM_CEILING_TOKENS_PER_SECOND, llmCeilingChars, planProblemOf, priceQuoteParts, tabQuotePart, type RunPricing, type TabQuotePart } from "../run-pricing.js"
import { QUOTABLE_PART_CODES, RUN_PART_PRICING, runPartsOfRoute } from "../run-parts.js"
import { runPlan } from "../run-plan.js"

const PRICES: Record<string, number> = { "elevenlabs-stt": 25, "nano-banana-2-lite": 4, "podcast-pack:per-15s:7u": 70, free: 0 }

function pricing(over: Partial<RunPricing> = {}): RunPricing {
  return {
    creditPrice: vi.fn(async (id: string) => {
      if (!(id in PRICES)) throw Object.assign(new Error(id), { name: "PriceNotConfiguredError" })
      return PRICES[id]!
    }),
    llmHold: vi.fn(async (model: string, _effort: string | undefined, chars: number) => ({ credits: Math.ceil(chars / 3000), chargeId: `llm-structured:${model}` })),
    ...over,
  }
}

const fixed = (part: TabQuotePart["part"], ...items: Array<[string, number]>): TabQuotePart => ({ part, price: { kind: "fixed", items: items.map(([creditId, count]) => ({ creditId, count })) } })

describe("a quote's parts priced on the server", () => {
  it("prices credit ids at their charged price, times their count", async () => {
    const out = await priceQuoteParts([fixed("listen", ["elevenlabs-stt", 1]), fixed("broll", ["nano-banana-2-lite", 9]), fixed("pack", ["podcast-pack:per-15s:7u", 1])], 95, pricing())
    expect(out).toEqual({
      parts: [
        { part: "listen", credits: 25, estimate: false, price: fixed("listen", ["elevenlabs-stt", 1]).price },
        { part: "broll", credits: 36, estimate: false, price: fixed("broll", ["nano-banana-2-lite", 9]).price },
        { part: "pack", credits: 70, estimate: false, price: fixed("pack", ["podcast-pack:per-15s:7u", 1]).price },
      ],
      unpriced: [],
    })
  })

  it("prices a model call at its ceiling for the video's length, bound to the model's charge id", async () => {
    const p = pricing()
    const out = await priceQuoteParts([{ part: "choose", price: { kind: "llm", model: "claude-sonnet-5.5" } }], 600, p)
    const chars = (LLM_CEILING_FIXED_TOKENS + 600 * LLM_CEILING_TOKENS_PER_SECOND) * 3
    expect(llmCeilingChars(600)).toBe(chars)
    expect(p.llmHold).toHaveBeenCalledWith("claude-sonnet-5.5", undefined, chars)
    expect(out.parts).toEqual([{ part: "choose", credits: Math.ceil(chars / 3000), estimate: true, price: { kind: "llm", model: "claude-sonnet-5.5" }, chargeIds: ["llm-structured:claude-sonnet-5.5"] }])
  })

  it("lists what it cannot price, with why", async () => {
    const out = await priceQuoteParts(
      [
        fixed("broll", ["no-such-model", 3]),
        fixed("music", ["free", 1]),
        { part: "choose", price: { kind: "llm", model: "claude-sonnet-5.5" } },
      ],
      null,
      pricing(),
    )
    expect(out.parts).toEqual([])
    expect(out.unpriced).toEqual([
      { part: "broll", why: "price_not_configured" },
      { part: "music", why: "zero_price" },
      { part: "choose", why: "video_length_unknown" },
    ])
    const unrated = await priceQuoteParts(
      [{ part: "read", price: { kind: "llm", model: "claude-sonnet-5.5" } }],
      60,
      pricing({ llmHold: async () => Promise.reject(Object.assign(new Error("no rate"), { code: "llm_model_unpriced" })) }),
    )
    expect(unrated.unpriced).toEqual([{ part: "read", why: "llm_model_unpriced" }])
  })

  it("never prices a model the LLM catalog does not know, or an effort off its list: no tier's price stands in for it", async () => {
    const p = pricing()
    const out = await priceQuoteParts(
      [
        { part: "choose", price: { kind: "llm", model: "cdn.example.com" } },
        { part: "read", price: { kind: "llm", model: "m" } },
        { part: "listen", price: { kind: "llm", model: "claude-sonnet-5.5", effort: "localhost" } },
      ],
      600,
      p,
    )
    expect(out.parts).toEqual([])
    expect(out.unpriced).toEqual([
      { part: "choose", why: "llm_model_unpriced" },
      { part: "read", why: "llm_model_unpriced" },
      { part: "listen", why: "llm_model_unpriced" },
    ])
    expect(p.llmHold).not.toHaveBeenCalled()
  })

  it("names a priced model call by the catalog's own id, never by the tab's spelling", async () => {
    // An alias the catalog reads (the model's provider slug) is priced, and named by the catalog's id.
    const out = await priceQuoteParts([{ part: "choose", price: { kind: "llm", model: "claude-sonnet-5-5", effort: "low" } }], 60, pricing())
    expect(out.parts.map((part) => part.price)).toEqual([{ kind: "llm", model: "claude-sonnet-5.5", effort: "low" }])
  })

  it("the wire takes a part only priced the way its code is, and no figure", () => {
    for (const part of QUOTABLE_PART_CODES) {
      const right = RUN_PART_PRICING[part] === "llm" ? { kind: "llm", model: "m" } : { kind: "fixed", items: [{ creditId: "x", count: 1 }] }
      const wrong = RUN_PART_PRICING[part] === "llm" ? { kind: "fixed", items: [{ creditId: "x", count: 1 }] } : { kind: "llm", model: "m" }
      expect(tabQuotePart.safeParse({ part, price: right }).success, part).toBe(true)
      expect(tabQuotePart.safeParse({ part, price: wrong }).success, part).toBe(false)
      expect(tabQuotePart.safeParse({ part, price: right, credits: 500_000 }).success, part).toBe(false)
    }
    expect(tabQuotePart.safeParse({ part: "extra", price: { kind: "fixed", items: [{ creditId: "x", count: 1 }] } }).success).toBe(false)
  })

  it("quotes the face tracking the phone version, the speaker layout and clips share once, for any of them", () => {
    const faces = fixed("faces", ["speaker-frames:2u", 1])
    for (const steps of [["phone"], ["layout"], ["clips"], ["phone", "layout", "clips"]]) {
      expect(planProblemOf([faces], runPlan.parse({ steps })), steps.join(",")).toBeNull()
    }
    expect(planProblemOf([faces], runPlan.parse({ steps: ["captions"] }))).not.toBeNull()
    expect(planProblemOf([faces, faces], runPlan.parse({ steps: ["phone", "clips"] }))).not.toBeNull()
    // The shared job is the one part its route can be: claimable whichever step the run makes first.
    expect(runPartsOfRoute("/v1/speaker-frames").filter((part) => part !== "extra")).toEqual(["faces"])
    for (const old of ["phone", "layout", "clips"]) expect(tabQuotePart.safeParse({ part: old, price: { kind: "fixed", items: [{ creditId: "speaker-frames", count: 1 }] } }).success, old).toBe(false)
  })
})
