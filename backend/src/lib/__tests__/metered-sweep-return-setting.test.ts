/**
 * The switch for the live sweep's return of a metered hold whose cost was never
 * recorded (`metered_sweep_return_unknown_cost`): one app_settings row every
 * environment on the database reads. Off unless `true` is stored; a read that
 * fails is off, never on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  rows: [] as Array<{ key: string; value: unknown }>,
  error: null as { message: string } | null,
  throws: false,
}))

vi.mock("../supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const c: Record<string, unknown> = {}
      for (const m of ["select", "eq"]) c[m] = () => c
      // The settings version (app-settings-version.ts): unreadable here, so the kept copy's TTL decides.
      c.maybeSingle = async () => ({ data: null, error: null })
      c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        if (table !== "app_settings") return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        if (h.throws) return Promise.reject(new Error("socket hang up")).then(resolve, reject)
        return Promise.resolve(h.error ? { data: null, error: h.error } : { data: h.rows, error: null }).then(resolve, reject)
      }
      return c
    },
  },
}))

const { METERED_SWEEP_RETURN_UNKNOWN_COST_KEY, invalidateSettingsCache, meteredSweepReturnsUnknownCost } = await import("../app-settings.js")

beforeEach(() => {
  h.rows = []
  h.error = null
  h.throws = false
  invalidateSettingsCache()
})

describe("metered_sweep_return_unknown_cost", () => {
  it("is the row the admin route validates", () => {
    expect(METERED_SWEEP_RETURN_UNKNOWN_COST_KEY).toBe("metered_sweep_return_unknown_cost")
  })

  it("off by default: no row", async () => {
    expect(await meteredSweepReturnsUnknownCost()).toBe(false)
  })

  it("on only when `true` is stored", async () => {
    h.rows = [{ key: METERED_SWEEP_RETURN_UNKNOWN_COST_KEY, value: true }]
    expect(await meteredSweepReturnsUnknownCost()).toBe(true)
  })

  it.each([false, "true", 1, "on", null, {}])("off for %j", async (value) => {
    h.rows = [{ key: METERED_SWEEP_RETURN_UNKNOWN_COST_KEY, value }]
    expect(await meteredSweepReturnsUnknownCost()).toBe(false)
  })

  it("a read that answers an error is OFF, never on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.rows = [{ key: METERED_SWEEP_RETURN_UNKNOWN_COST_KEY, value: true }]
    h.error = { message: "timeout" }
    expect(await meteredSweepReturnsUnknownCost()).toBe(false)
  })

  it("a read that throws is OFF, never on — and never throws itself", async () => {
    h.rows = [{ key: METERED_SWEEP_RETURN_UNKNOWN_COST_KEY, value: true }]
    h.throws = true
    await expect(meteredSweepReturnsUnknownCost()).resolves.toBe(false)
  })

  it("a save is seen at once by the process that made it (its caches dropped)", async () => {
    expect(await meteredSweepReturnsUnknownCost()).toBe(false)
    h.rows = [{ key: METERED_SWEEP_RETURN_UNKNOWN_COST_KEY, value: true }]
    invalidateSettingsCache()
    expect(await meteredSweepReturnsUnknownCost()).toBe(true)
  })
})
