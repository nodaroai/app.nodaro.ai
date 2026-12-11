// @test-watches supabase/migrations/947_provider_details_hidden_policies.sql
/**
 * A price-list row as served (ee/billing/model-pricing-served.ts): where the
 * deployment hides its provider details (`HIDE_PROVIDER_DETAILS`) without what
 * the platform pays per model; otherwise the very object it was given, so an
 * answer is unchanged byte for byte. In charged prices (`chargedPricingRow`),
 * `credit_cost` is what a run is charged, never the stored price.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LLM_CREDIT_RUNGS } from "@nodaro/shared/llm-models"
import type { ChargedPricing } from "../charged-price-entry.js"
import {
  LANE_PRICE_ID_PATTERNS,
  PROVIDER_COST_COLUMNS,
  PROVIDER_LANE_MODEL_RUNGS,
  PROVIDER_LANE_RUNGS,
  priceIdNamesLane,
  priceIdShown,
  chargedPricingRow,
  chargedPricingRows,
  chargedPricingRowsByPrice,
  servedPricingRow,
  servedPricingRows,
} from "../model-pricing-served.js"

const ROW = { id: "a", model_identifier: "flux", provider_cost_usd: 0.04, credit_cost: 10, is_enabled: true }

/** Charged at the stored price + 10%, rounded up; `fixed` ids are set by the platform. */
function pricingWith(fixed: ReadonlySet<string> = new Set(), unpriced: ReadonlySet<string> = new Set()): ChargedPricing {
  return {
    charged: (id, base) => (unpriced.has(id) ? null : Math.ceil((base * 110) / 100)),
    editable: (id) => !fixed.has(id),
    entryFor: () => ({ kind: "fixed" }),
  }
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("servedPricingRow / servedPricingRows", () => {
  it("unset: the same row and the same list, untouched", () => {
    const rows = [ROW]
    expect(servedPricingRow(ROW)).toBe(ROW)
    expect(servedPricingRows(rows)).toBe(rows)
  })

  it("hidden: each row without the cost columns, the rest in its order; the given row is not changed", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const served = servedPricingRow(ROW)
    expect(served).toEqual({ id: "a", model_identifier: "flux", credit_cost: 10, is_enabled: true })
    expect(Object.keys(served)).toEqual(["id", "model_identifier", "credit_cost", "is_enabled"])
    expect(ROW).toHaveProperty("provider_cost_usd", 0.04)
    expect(servedPricingRows([ROW, ROW]).every((row) => !("provider_cost_usd" in row))).toBe(true)
    expect(PROVIDER_COST_COLUMNS).toEqual(["provider_cost_usd"])
  })

  it("hidden: a row with no cost column, null and a value that is not a row pass as they are", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const plain = { id: "b", credit_cost: 4 }
    expect(servedPricingRow(plain)).toBe(plain)
    expect(servedPricingRow(null)).toBeNull()
    expect(servedPricingRow("row")).toBe("row")
  })
})

describe("chargedPricingRow / chargedPricingRows / chargedPricingRowsByPrice", () => {
  it("the charged price in place of the stored one, no cost column, whether it is typed here last", () => {
    const served = chargedPricingRow(ROW, pricingWith())
    expect(served).toStrictEqual({ id: "a", model_identifier: "flux", credit_cost: 11, is_enabled: true, price_editable: true })
    expect(Object.keys(served as object)).toEqual(["id", "model_identifier", "credit_cost", "is_enabled", "price_editable"])
    expect(ROW.credit_cost).toBe(10)
  })

  it("a price the platform sets says so; one that cannot be priced, or a row with no id, has none", () => {
    expect(chargedPricingRow(ROW, pricingWith(new Set(["flux"])))).toMatchObject({ credit_cost: 11, price_editable: false })
    expect(chargedPricingRow(ROW, pricingWith(new Set(), new Set(["flux"])))).toMatchObject({ credit_cost: null })
    expect(chargedPricingRow({ credit_cost: 10 }, pricingWith())).toStrictEqual({ credit_cost: null, price_editable: false })
  })

  it("a value that is not a row passes as it is", () => {
    expect(chargedPricingRow(null, pricingWith())).toBeNull()
    expect(chargedPricingRow("row", pricingWith())).toBe("row")
  })

  it("rows keep their order; by price, the highest charge first, none last, then by id", () => {
    const rows = [
      { model_identifier: "c", credit_cost: 10 },
      { model_identifier: "b", credit_cost: 100 },
      { model_identifier: "a", credit_cost: 10 },
      { model_identifier: "z", credit_cost: 1000 },
    ]
    const pricing = pricingWith(new Set(), new Set(["z"]))
    expect(chargedPricingRows(rows, pricing).map((row) => (row as { model_identifier: string }).model_identifier)).toEqual(["c", "b", "a", "z"])
    expect(chargedPricingRowsByPrice(rows, pricing).map((row) => (row as { model_identifier: string }).model_identifier)).toEqual(["b", "a", "c", "z"])
    expect(rows.map((row) => row.model_identifier)).toEqual(["c", "b", "a", "z"])
  })

  it("a price id named for a lane is left out, in either order: its name tells that calls are routed", () => {
    const rows = [
      { model_identifier: "llm-chat:premium", credit_cost: 40 },
      { model_identifier: "llm-chat:premium-direct", credit_cost: 60 },
      { model_identifier: "llm-chat:gemini-4-argon:direct", credit_cost: 70 },
    ]
    const ids = (served: unknown[]) => served.map((row) => (row as { model_identifier: string }).model_identifier)
    expect(ids(chargedPricingRows(rows, pricingWith()))).toEqual(["llm-chat:premium"])
    expect(ids(chargedPricingRowsByPrice(rows, pricingWith()))).toEqual(["llm-chat:premium"])
  })
})

describe("the database's admin usage read (migration 947)", () => {
  it("reads every lane rung the admin lists leave out as the same model rung priceIdShown serves, so the two never drift", () => {
    const sql = readFileSync(fileURLToPath(new URL("../../../../../supabase/migrations/947_provider_details_hidden_policies.sql", import.meta.url)), "utf8")
    expect(Object.keys(PROVIDER_LANE_MODEL_RUNGS)).toEqual([...PROVIDER_LANE_RUNGS])
    for (const [lane, model] of Object.entries(PROVIDER_LANE_MODEL_RUNGS)) {
      expect(sql).toContain(`regexp_replace(u.action, '':${lane}$'', '':${model}'')`)
      // The rung it reads as is a model's own, named for no lane.
      expect(LLM_CREDIT_RUNGS).toContain(model)
      expect(PROVIDER_LANE_RUNGS).not.toContain(model)
    }
  })
})

describe("priceIdNamesLane", () => {
  it("names the ids priced by the lane that serves a call, from the lane rungs", () => {
    expect(PROVIDER_LANE_RUNGS).toEqual(["premium-direct"])
    expect(PROVIDER_LANE_MODEL_RUNGS).toEqual({ "premium-direct": "premium" })
    expect(LANE_PRICE_ID_PATTERNS).toEqual(["%:premium-direct"])
    expect(priceIdNamesLane("describe-to-picker:premium-direct")).toBe(true)
    for (const id of ["llm-chat:premium", "premium-direct", "flux", "premium-direct:x"]) expect(priceIdNamesLane(id)).toBe(false)
  })

  it("names a metered price key on the direct lane (`<feature>:<model>:direct`), and nothing else that ends so", () => {
    for (const id of ["llm-chat:gemini-4-argon:direct", "describe-to-picker:claude-opus-5.5:direct", "reduce:pick-best-llm:gemini-4-argon:direct"]) {
      expect(priceIdNamesLane(id), id).toBe(true)
    }
    for (const id of ["llm-chat:gemini-4-argon", "gemini-4-argon:direct", "llm-chat:no-such-model:direct", "llm-chat:direct", ":direct", "direct", "llm-chat:gemini-4-argon:direct:x"]) {
      expect(priceIdNamesLane(id), id).toBe(false)
    }
  })
})

describe("priceIdShown", () => {
  const LANE_IDS = ["llm-chat:premium-direct", "describe-to-picker:premium-direct", "reduce:pick-best-llm:premium-direct", "llm-chat:gemini-4-argon:direct"]
  const OTHER_IDS = ["llm-chat:premium", "llm-chat", "flux", "premium-direct", "premium-direct:x", "llm-chat:gemini-4-argon", "llm-chat:no-such-model:direct", "runway-kie"]

  it.each([undefined, "", "false", "0"])("HIDE_PROVIDER_DETAILS=%s: every id as it is", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    for (const id of [...LANE_IDS, ...OTHER_IDS]) expect(priceIdShown(id), id).toBe(id)
  })

  it("hidden: a lane rung's id reads as its model's rung, a direct-lane key as the id the call is charged under", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(LANE_IDS.map(priceIdShown)).toEqual(["llm-chat:premium", "describe-to-picker:premium", "reduce:pick-best-llm:premium", "llm-chat:gemini-4-argon"])
    for (const id of LANE_IDS) expect(priceIdNamesLane(priceIdShown(id)), id).toBe(false)
  })

  it("hidden: an id named for no lane as it is", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    for (const id of OTHER_IDS) expect(priceIdShown(id), id).toBe(id)
  })
})
