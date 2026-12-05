/**
 * The one write of the admin routes (ee/billing/model-pricing-write.ts): every
 * admin write of a price-list row goes through `admin_write_model_pricing`
 * (migration 901), which keeps the row's history and the admin's lock; on a
 * database without it (staging ahead of the migration) the write is made as
 * before, unrecorded.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  rpcAnswer: { data: null as unknown, error: null as unknown },
  chain: [] as Array<[string, ...unknown[]]>,
  chainAnswer: { data: null as unknown, error: null as unknown },
}))

vi.mock("@/lib/supabase.js", () => {
  const from = (table: string) => {
    h.chain.push(["from", table])
    const chain: Record<string, unknown> = {}
    for (const name of ["update", "upsert", "delete", "eq", "select"]) {
      chain[name] = (...args: unknown[]) => {
        h.chain.push([name, ...args])
        return chain
      }
    }
    chain.single = async () => h.chainAnswer
    chain.maybeSingle = async () => h.chainAnswer
    return chain
  }
  return { supabase: { from: vi.fn(from), rpc: vi.fn(async () => h.rpcAnswer) } }
})
const cache = vi.hoisted(() => ({ invalidate: vi.fn() }))
vi.mock("@/ee/billing/credits.js", () => ({ invalidateModelPricingCache: cache.invalidate }))

const { writeModelPricing, MODEL_PRICING_WRITE_FN } = await import("../model-pricing-write.js")
const { supabase } = await import("../../../lib/supabase.js")

const ACTOR = "00000000-0000-4000-8000-0000000000a1"
const ROW = "00000000-0000-4000-8000-0000000000b1"
const MISSING = { code: "PGRST202", message: `Could not find the function public.${"admin_write_model_pricing"}(p_actor, p_fields) in the schema cache`, hint: null }

beforeEach(() => {
  h.rpcAnswer = { data: null, error: null }
  h.chain = []
  h.chainAnswer = { data: null, error: null }
  vi.mocked(supabase.rpc).mockClear()
  cache.invalidate.mockClear()
})

describe("writeModelPricing", () => {
  it("calls the database function with the write's op, row, fields, lock rule and attribution", async () => {
    h.rpcAnswer = { data: { model_identifier: "a", credit_cost: 5, admin_locked: true }, error: null }
    const out = await writeModelPricing({ op: "update", target: { identifier: "a" }, fields: { credit_cost: 5 }, lockOnPriceChange: true, actorUserId: ACTOR, source: "admin", reason: "why" })
    expect(supabase.rpc).toHaveBeenCalledWith(MODEL_PRICING_WRITE_FN, {
      p_op: "update", p_identifier: "a", p_row_id: null, p_fields: { credit_cost: 5 }, p_lock_on_price_change: true,
      p_actor: ACTOR, p_source: "admin", p_reason: "why", p_reverts: null,
    })
    expect(out).toEqual({ ok: true, row: { model_identifier: "a", credit_cost: 5, admin_locked: true }, recorded: true, kept: [] })
    expect(cache.invalidate).toHaveBeenCalledTimes(1)
    expect(h.chain).toEqual([])
  })

  it("names a row by its id, and never asks for the lock unless told to", async () => {
    await writeModelPricing({ op: "delete", target: { rowId: ROW }, actorUserId: null, source: "admin" })
    expect(supabase.rpc).toHaveBeenCalledWith(MODEL_PRICING_WRITE_FN, expect.objectContaining({ p_op: "delete", p_identifier: null, p_row_id: ROW, p_fields: {}, p_lock_on_price_change: false, p_actor: null }))
  })

  it("an actor that is not an account id is filed as no actor, never a failed save", async () => {
    await writeModelPricing({ op: "update", target: { identifier: "a" }, fields: { is_enabled: true }, actorUserId: "api-token-7", source: "admin" })
    expect(supabase.rpc).toHaveBeenCalledWith(MODEL_PRICING_WRITE_FN, expect.objectContaining({ p_actor: null }))
  })

  it("no row named: ok, with no row", async () => {
    expect(await writeModelPricing({ op: "update", target: { identifier: "none" }, fields: { credit_cost: 1 }, actorUserId: ACTOR, source: "admin" })).toEqual({ ok: true, row: null, recorded: true, kept: [] })
  })

  it("an undo sends the values it expects, and answers the columns the database kept, apart from the row", async () => {
    h.rpcAnswer = { data: { model_identifier: "a", credit_cost: 5, is_enabled: false, _kept: ["is_enabled"] }, error: null }
    const out = await writeModelPricing({
      op: "update", target: { identifier: "a" }, fields: { credit_cost: 5, is_enabled: true }, expected: { credit_cost: 9, is_enabled: true },
      lockOnPriceChange: true, actorUserId: ACTOR, source: "revert", reverts: "00000000-0000-4000-8000-0000000000c1",
    })
    expect(supabase.rpc).toHaveBeenCalledWith(MODEL_PRICING_WRITE_FN, expect.objectContaining({ p_expected: { credit_cost: 9, is_enabled: true } }))
    expect(out).toEqual({ ok: true, row: { model_identifier: "a", credit_cost: 5, is_enabled: false }, recorded: true, kept: ["is_enabled"] })
  })

  it("an upsert and an insert name their row by identifier only", async () => {
    expect(await writeModelPricing({ op: "upsert", target: { rowId: ROW }, actorUserId: ACTOR, source: "admin" })).toEqual({ ok: false, error: expect.stringMatching(/identifier/) })
    expect(await writeModelPricing({ op: "insert", target: { rowId: ROW }, actorUserId: ACTOR, source: "revert" })).toEqual({ ok: false, error: expect.stringMatching(/identifier/) })
    expect(supabase.rpc).not.toHaveBeenCalled()
  })

  it("a database error is reported, and nothing else is written", async () => {
    h.rpcAnswer = { data: null, error: { code: "XX000", message: "boom" } }
    expect(await writeModelPricing({ op: "update", target: { identifier: "a" }, fields: { credit_cost: 1 }, actorUserId: ACTOR, source: "admin" })).toEqual({ ok: false, error: "boom" })
    expect(h.chain).toEqual([])
    expect(cache.invalidate).not.toHaveBeenCalled()
  })

  it("an existing function called with arguments no signature takes is a real error, never the fallback", async () => {
    h.rpcAnswer = { data: null, error: { ...MISSING, hint: "Perhaps you meant to call the function public.admin_write_model_pricing(p_op, p_identifier)" } }
    expect((await writeModelPricing({ op: "update", target: { identifier: "a" }, fields: { credit_cost: 1 }, actorUserId: ACTOR, source: "admin" })).ok).toBe(false)
    expect(h.chain).toEqual([])
  })
})

describe("on a database without migration 901: the write as before, unrecorded", () => {
  beforeEach(() => {
    h.rpcAnswer = { data: null, error: MISSING }
  })

  it("an update: the same columns (no lock column yet), stamped, by identifier or row id", async () => {
    h.chainAnswer = { data: { model_identifier: "a", credit_cost: 5 }, error: null }
    const out = await writeModelPricing({ op: "update", target: { identifier: "a" }, fields: { credit_cost: 5, admin_locked: true }, lockOnPriceChange: true, actorUserId: ACTOR, source: "admin" })
    expect(out).toEqual({ ok: true, row: { model_identifier: "a", credit_cost: 5 }, recorded: false, kept: [] })
    expect(h.chain).toEqual([["from", "model_pricing"], ["update", { credit_cost: 5, updated_at: expect.any(String) }], ["eq", "model_identifier", "a"], ["select"]])
    expect(cache.invalidate).toHaveBeenCalledTimes(1)

    h.chain = []
    await writeModelPricing({ op: "update", target: { rowId: ROW }, fields: { is_enabled: false }, actorUserId: ACTOR, source: "admin" })
    expect(h.chain).toContainEqual(["eq", "id", ROW])
  })

  it("an upsert and a delete", async () => {
    h.chainAnswer = { data: { model_identifier: "n" }, error: null }
    await writeModelPricing({ op: "upsert", target: { identifier: "n" }, fields: { credit_cost: 3, category: "image" }, actorUserId: ACTOR, source: "admin" })
    expect(h.chain[1]).toEqual(["upsert", { model_identifier: "n", credit_cost: 3, category: "image", updated_at: expect.any(String) }, { onConflict: "model_identifier" }])

    h.chain = []
    await writeModelPricing({ op: "delete", target: { rowId: ROW }, actorUserId: ACTOR, source: "admin" })
    expect(h.chain).toEqual([["from", "model_pricing"], ["delete"], ["eq", "id", ROW], ["select", "*"]])
  })

  it("its own database error is reported", async () => {
    h.chainAnswer = { data: null, error: { message: "refused" } }
    expect(await writeModelPricing({ op: "update", target: { identifier: "a" }, fields: { credit_cost: 1 }, actorUserId: ACTOR, source: "admin" })).toEqual({ ok: false, error: "refused" })
    expect(cache.invalidate).not.toHaveBeenCalled()
  })
})
