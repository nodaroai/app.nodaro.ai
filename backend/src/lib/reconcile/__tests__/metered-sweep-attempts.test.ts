/**
 * The marks the metered sweep keeps on a job across ticks
 * (`reconcile_last_error`): billed (never refunded or returned), cost unknown
 * (the live sweep's own: kept below the cap, returned at it), or neither — and
 * the one a cancel leaves on a run that was already dead (its hold returned).
 */
import { describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ updates: [] as Array<Record<string, unknown>>, cas: [] as unknown[][] }))
vi.mock("../../supabase.js", () => ({
  supabase: {
    from: () => {
      const c: Record<string, unknown> = {}
      c.update = (v: Record<string, unknown>) => (h.updates.push(v), c)
      c.eq = () => c
      c.in = (_col: string, vals: unknown[]) => (h.cas.push(vals), Promise.resolve({ error: null }))
      return c
    },
  },
}))

const {
  METERED_BILLED_MARKER,
  METERED_COST_UNKNOWN_MARKER,
  METERED_DEAD_AT_CANCEL_MARKER,
  bumpMeteredSweepAttempts,
  deadAtCancel,
  meteredBilledConfirmed,
  meteredHoldKept,
  meteredSweepMark,
  meteredSweepMarker,
} = await import("../metered-sweep-attempts.js")

describe("the metered sweep's marks", () => {
  it("the cost-unknown mark is not the billed mark: nothing that reads the billed mark mistakes it", () => {
    expect(METERED_COST_UNKNOWN_MARKER.startsWith(METERED_BILLED_MARKER)).toBe(false)
    expect(METERED_BILLED_MARKER.startsWith(METERED_COST_UNKNOWN_MARKER)).toBe(false)
    expect(meteredBilledConfirmed(meteredSweepMarker("x", "cost-unknown"))).toBe(false)
    expect(meteredBilledConfirmed(meteredSweepMarker("x", "billed"))).toBe(true)
  })

  it.each([
    [null, "none"],
    ["reconcile_no_recovery", "none"],
    ["metered_settle_retry: usage_logs read failed: timeout", "none"],
    ["metered_settle_retry:billed: confirmed metered + billed", "billed"],
    ["metered_settle_retry:cost-unknown: confirmed metered + call started (cost unknown)", "cost-unknown"],
  ] as const)("%j reads as %j", (note, mark) => {
    expect(meteredSweepMark(note)).toBe(mark)
    expect(meteredHoldKept(note)).toBe(mark !== "none")
  })

  it("a cancel's dead-at-cancel mark is read as itself alone: no sweep reads it as billed or cost unknown, nor any sweep mark as it", () => {
    const note = meteredSweepMarker("why", "dead-at-cancel")
    expect(note).toBe(`${METERED_DEAD_AT_CANCEL_MARKER}why`)
    expect(deadAtCancel(note)).toBe(true)
    expect(meteredSweepMark(note)).toBe("none")
    expect(meteredHoldKept(note)).toBe(false)
    for (const other of [null, undefined, "reconcile_no_recovery", ...(["none", "billed", "cost-unknown"] as const).map((mark) => meteredSweepMarker("why", mark))]) {
      expect(deadAtCancel(other)).toBe(false)
    }
  })

  it("written as given — true is the billed mark and false none, as every existing caller passes them", () => {
    expect(meteredSweepMarker("w", true)).toBe(`${METERED_BILLED_MARKER}w`)
    expect(meteredSweepMarker("w", "billed")).toBe(`${METERED_BILLED_MARKER}w`)
    expect(meteredSweepMarker("w", "cost-unknown")).toBe(`${METERED_COST_UNKNOWN_MARKER}w`)
    expect(meteredSweepMarker("w", false)).toBe("metered_settle_retry: w")
    expect(meteredSweepMarker("w", "none")).toBe("metered_settle_retry: w")
    expect(meteredSweepMarker("x".repeat(600), "cost-unknown")).toHaveLength(500)
  })

  it("the bump writes the mark it is given, on the statuses it is given", async () => {
    h.updates = []
    h.cas = []
    await bumpMeteredSweepAttempts("j", 3, "why", "cost-unknown")
    await bumpMeteredSweepAttempts("j", 4, "why", true, ["cancelled"])
    await bumpMeteredSweepAttempts("j", 5, "why", "dead-at-cancel", ["cancelled"])
    expect(h.updates).toEqual([
      { reconcile_attempts: 3, reconcile_last_error: `${METERED_COST_UNKNOWN_MARKER}why` },
      { reconcile_attempts: 4, reconcile_last_error: `${METERED_BILLED_MARKER}why` },
      { reconcile_attempts: 5, reconcile_last_error: `${METERED_DEAD_AT_CANCEL_MARKER}why` },
    ])
    expect(h.cas[1]).toEqual(["cancelled"])
  })
})
