/**
 * The price list's history (ee/billing/model-pricing-history.ts): reading it a
 * page at a time, and the write that turns one recorded change back.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelPricingChange } from "../model-pricing-history.js"

const h = vi.hoisted(() => ({
  calls: [] as Array<[string, ...unknown[]]>,
  answer: { data: [] as unknown, error: null as unknown },
}))

vi.mock("@/lib/supabase.js", () => {
  const from = (table: string) => {
    h.calls.push(["from", table])
    const chain: Record<string, unknown> = {}
    for (const name of ["select", "order", "limit", "eq", "or"]) {
      chain[name] = (...args: unknown[]) => {
        h.calls.push([name, ...args])
        return chain
      }
    }
    chain.maybeSingle = async () => h.answer
    chain.then = (resolve: (v: unknown) => void) => resolve(h.answer)
    return chain
  }
  return { supabase: { from: vi.fn(from) } }
})

const { priceRevertPlanOf, readModelPricingChanges, readModelPricingChange, revertPlanOf } = await import("../model-pricing-history.js")

const ACTOR = "00000000-0000-4000-8000-0000000000a1"
const change = (over: Partial<ModelPricingChange>): ModelPricingChange => ({
  id: "00000000-0000-4000-8000-0000000000c1",
  model_identifier: "model:5s:720p",
  change_kind: "updated",
  old_credit_cost: 100,
  new_credit_cost: 120,
  old_is_enabled: true,
  new_is_enabled: true,
  old_tier_restriction: null,
  new_tier_restriction: null,
  old_admin_locked: false,
  new_admin_locked: true,
  category: "video",
  source: "admin",
  changed_by: ACTOR,
  reason: null,
  reverts: null,
  changed_at: "2026-12-04T03:55:00.123456+00:00",
  ...over,
})

beforeEach(() => {
  h.calls = []
  h.answer = { data: [], error: null }
})

describe("revertPlanOf", () => {
  const writeOf = (plan: ReturnType<typeof revertPlanOf>) => {
    if (plan.kind !== "write") throw new Error("expected a write")
    return plan
  }

  it("an update puts back only what it moved, each only while it still holds what the change left, recorded as a revert of that change", () => {
    const plan = writeOf(revertPlanOf(change({ old_is_enabled: false, new_is_enabled: true, old_tier_restriction: "pro", new_tier_restriction: null }), ACTOR, "wrong price"))
    expect(plan.write).toEqual({
      op: "update",
      target: { identifier: "model:5s:720p" },
      fields: { credit_cost: 100, is_enabled: false, tier_restriction: "pro" },
      expected: { credit_cost: 120, is_enabled: true, tier_restriction: null },
      lockOnPriceChange: true,
      actorUserId: ACTOR,
      source: "revert",
      reason: "wrong price",
      reverts: "00000000-0000-4000-8000-0000000000c1",
    })
  })

  it("a price lowered on day 1, the model switched off and limited to a plan on day 3: undoing day 1 on day 4 leaves it off and limited", () => {
    const day1 = change({ old_credit_cost: 100, new_credit_cost: 80, old_is_enabled: true, new_is_enabled: true, old_tier_restriction: null, new_tier_restriction: null })
    const { write } = writeOf(revertPlanOf(day1, ACTOR, null))
    expect(write.op).toBe("update")
    expect(write.fields).toEqual({ credit_cost: 100 })
    // The price goes back only while it is still the 80 day 1 left.
    expect(write.expected).toEqual({ credit_cost: 80 })
  })

  it("an update that moved only the switch puts back only the switch", () => {
    const { write } = writeOf(revertPlanOf(change({ old_credit_cost: 100, new_credit_cost: 100, old_is_enabled: true, new_is_enabled: false, old_admin_locked: true, new_admin_locked: true }), ACTOR, null))
    expect(write.fields).toEqual({ is_enabled: true })
    expect(write.expected).toEqual({ is_enabled: false })
  })

  it("puts back a lock the change cleared, and never asks to clear one", () => {
    expect(writeOf(revertPlanOf(change({ old_admin_locked: true, new_admin_locked: false, source: "unlock" }), ACTOR, null)).write.fields).toMatchObject({ admin_locked: true })
    expect(writeOf(revertPlanOf(change({ old_admin_locked: false, new_admin_locked: true }), ACTOR, null)).write.fields).not.toHaveProperty("admin_locked")
  })

  it("a change that moved nothing an undo puts back (it only locked the row) has nothing to undo", () => {
    expect(revertPlanOf(change({ old_credit_cost: 100, new_credit_cost: 100, old_admin_locked: false, new_admin_locked: true }), ACTOR, null)).toEqual({ kind: "nothing" })
  })

  it("an update of a row deleted since creates it again with the values it had before the change", () => {
    const { ifGone } = writeOf(revertPlanOf(change({ old_is_enabled: false, new_is_enabled: true, old_tier_restriction: "pro", new_tier_restriction: null, old_admin_locked: true }), ACTOR, null))
    // Only created: a row somebody created meanwhile is never written over by it.
    expect(ifGone).toMatchObject({ op: "insert", fields: { credit_cost: 100, is_enabled: false, tier_restriction: "pro", category: "video", admin_locked: true }, source: "revert" })
  })

  it("a deleted row is created again with its category", () => {
    const { write } = writeOf(revertPlanOf(change({ change_kind: "deleted", new_credit_cost: null, new_is_enabled: null, new_admin_locked: null }), ACTOR, null))
    expect(write).toMatchObject({ op: "upsert", fields: { credit_cost: 100, is_enabled: true, category: "video" } })
  })

  it("a change that created the row: the row is deleted", () => {
    const { write } = writeOf(revertPlanOf(change({ change_kind: "created", old_credit_cost: null, old_is_enabled: null, old_admin_locked: null, source: "system" }), null, null))
    expect(write).toEqual({ op: "delete", target: { identifier: "model:5s:720p" }, actorUserId: null, source: "revert", reason: null, reverts: "00000000-0000-4000-8000-0000000000c1" })
  })
})

describe("priceRevertPlanOf: an undo of the price alone", () => {
  const writeOf = (plan: ReturnType<typeof priceRevertPlanOf>) => {
    if (plan.kind !== "write") throw new Error("expected a write")
    return plan
  }

  it("puts only the price back to what it was before the change, and only while the price is still the one the admin saw", () => {
    // The change also switched the model on and lifted a plan limit: an undo of the price leaves both.
    const old = change({ old_is_enabled: false, new_is_enabled: true, old_tier_restriction: "pro", new_tier_restriction: null, old_admin_locked: true, new_admin_locked: false })
    expect(writeOf(priceRevertPlanOf(old, 300, ACTOR, "back")).write).toEqual({
      op: "update",
      target: { identifier: "model:5s:720p" },
      fields: { credit_cost: 100 },
      // Not the 120 the change left: the price moved again since, and the admin saw 300.
      expected: { credit_cost: 300 },
      lockOnPriceChange: true,
      actorUserId: ACTOR,
      source: "revert",
      reason: "back",
      reverts: "00000000-0000-4000-8000-0000000000c1",
    })
  })

  it("a change that moved no price has nothing to undo: a switch, a lock, a row created or deleted", () => {
    for (const still of [
      change({ old_credit_cost: 100, new_credit_cost: 100, old_is_enabled: true, new_is_enabled: false }),
      change({ old_credit_cost: 100, new_credit_cost: 100, old_admin_locked: true, new_admin_locked: false, source: "unlock" }),
      change({ change_kind: "created", old_credit_cost: null, old_is_enabled: null, old_admin_locked: null }),
      change({ change_kind: "deleted", new_credit_cost: null, new_is_enabled: null, new_admin_locked: null }),
    ]) {
      expect(priceRevertPlanOf(still, 300, ACTOR, null)).toEqual({ kind: "nothing" })
    }
  })

  it("the price the admin saw is already the one before the change: nothing is written", () => {
    expect(priceRevertPlanOf(change({}), 100, ACTOR, null)).toEqual({ kind: "nothing", why: "at-price" })
  })

  it("a row deleted since is created again as it was before the change, as any undo of it would", () => {
    const { ifGone } = writeOf(priceRevertPlanOf(change({ old_is_enabled: false, new_is_enabled: true, old_tier_restriction: "pro", new_tier_restriction: null }), 300, ACTOR, null))
    expect(ifGone).toMatchObject({ op: "insert", fields: { credit_cost: 100, is_enabled: false, tier_restriction: "pro", category: "video" }, source: "revert", lockOnPriceChange: true })
  })
})

describe("readModelPricingChanges", () => {
  it("newest first, one id or all, and a cursor that survives rows sharing one time", async () => {
    const rows = [change({}), change({ id: "00000000-0000-4000-8000-0000000000c2" })]
    h.answer = { data: rows, error: null }
    const page = await readModelPricingChanges({ identifier: "model:5s:720p", limit: 2 })
    expect(page).toEqual({ ok: true, data: rows, next: "2026-12-04T03:55:00.123456+00:00|00000000-0000-4000-8000-0000000000c2" })
    expect(h.calls).toEqual([
      ["from", "model_pricing_changes"],
      ["select", "*"],
      ["order", "changed_at", { ascending: false }],
      ["order", "id", { ascending: false }],
      ["limit", 2],
      ["eq", "model_identifier", "model:5s:720p"],
    ])

    h.calls = []
    h.answer = { data: [rows[0]], error: null }
    const next = await readModelPricingChanges({ limit: 2, cursor: page.ok ? page.next ?? "" : "" })
    expect(next).toMatchObject({ ok: true, next: null })
    expect(h.calls).toContainEqual(["or", 'changed_at.lt."2026-12-04T03:55:00.123456+00:00",and(changed_at.eq."2026-12-04T03:55:00.123456+00:00",id.lt.00000000-0000-4000-8000-0000000000c2)'])
  })

  it("a cursor it did not write is refused before any read", async () => {
    expect(await readModelPricingChanges({ limit: 5, cursor: "x),id.gt.0" })).toMatchObject({ ok: false, reason: "invalid_cursor" })
  })

  it("a database without the history yet answers not_available, never an error page", async () => {
    h.answer = { data: null, error: { code: "PGRST205", message: "Could not find the table" } }
    expect(await readModelPricingChanges({ limit: 5 })).toMatchObject({ ok: false, reason: "not_available" })
    expect(await readModelPricingChange("00000000-0000-4000-8000-0000000000c1")).toMatchObject({ ok: false, reason: "not_available" })
    h.answer = { data: null, error: { code: "XX000", message: "boom" } }
    expect(await readModelPricingChanges({ limit: 5 })).toEqual({ ok: false, reason: "read_failed", message: "boom" })
  })
})
