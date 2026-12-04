// @test-units-by-name prices only the made-up price ids it names (row-a and its neighbours), never a node type
/**
 * The price caches (credits.ts) follow the price list's version
 * (model-pricing-version.ts, migration 901): a price saved through ANOTHER
 * process (an admin route, a plugin's save, a sweep, a migration) is charged
 * here within about a second, not after the caches' 60 s TTL. A version that
 * cannot be read leaves the caches on their TTL, exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  version: 1 as number | null,
  versionError: false,
  versionReads: 0,
  rows: {} as Record<string, number>,
  rowReads: [] as string[],
  tableReads: 0,
  gate: null as Promise<void> | null,
  versionGate: null as Promise<void> | null,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "model_pricing_version") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                db.versionReads += 1
                if (db.versionGate) await db.versionGate
                if (db.versionError) return { data: null, error: { message: "relation does not exist" } }
                return { data: db.version === null ? null : { version: db.version }, error: null }
              },
            }),
          }),
        }
      }
      if (table !== "model_pricing") throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          // One row (getModelCreditBaseCost).
          eq: (_col: string, id: string) => ({
            single: async () => {
              db.rowReads.push(id)
              if (db.gate) await db.gate
              const cost = db.rows[id]
              return cost === undefined
                ? { data: null, error: { code: "PGRST116" } }
                : { data: { credit_cost: cost, is_enabled: true, tier_restriction: null }, error: null }
            },
          }),
          // The whole table (getChargedPriceTable), one page.
          order: () => ({
            range: async (from: number) => {
              if (from === 0) db.tableReads += 1
              const rows = from === 0 ? Object.entries(db.rows).map(([model_identifier, credit_cost]) => ({ model_identifier, credit_cost })) : []
              return { data: rows, error: null }
            },
          }),
        }),
      }
    },
  },
}))

vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 0, service_margin_percent: {} }) }))

const { getChargedPriceTable, getModelCreditBaseCost, invalidateModelPricingCache } = await import("../credits.js")

const T0 = new Date("2026-12-04T08:00:00Z").getTime()
/** Past the version's one-second memo: the next ask reads the version again, behind its answer. */
const later = (ms = 1_100) => vi.setSystemTime(Date.now() + ms)
/** Lets a version read made in the background finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(T0)
  db.version = 1
  db.versionError = false
  db.versionReads = 0
  db.rows = { "row-a": 100 }
  db.rowReads = []
  db.tableReads = 0
  db.gate = null
  db.versionGate = null
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  invalidateModelPricingCache()
})

afterEach(() => {
  vi.useRealTimers()
  warn.mockRestore()
})

describe("one price", () => {
  it("is served from the cache while the version stands", async () => {
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    later()
    db.rows = { "row-a": 999 } // a write the version did not see cannot happen; this proves no re-read
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    expect(db.rowReads).toEqual(["row-a"])
    expect(db.versionReads).toBe(2)
  })

  it("a save made in another process is charged here within a second, long before the TTL", async () => {
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    db.rows = { "row-a": 120 }
    db.version = 2
    // Inside the memo window the version is not read again: at most a second behind.
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    later()
    // Past it, the lookup is answered at once with the version known, and the version is read behind it ...
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    await settle()
    // ... so the next lookup charges the new price.
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(120)
    expect(db.rowReads).toEqual(["row-a", "row-a"])
  })

  it("a lookup never waits on a slow version read once a version is known", async () => {
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    let open!: () => void
    db.versionGate = new Promise((resolve) => { open = resolve })
    const slowVersion = db.versionGate
    later()
    // The version read hangs; the lookup still answers from what is known, without waiting for it.
    const versionReadsBefore = db.versionReads
    const answer = await Promise.race([getModelCreditBaseCost("row-a").then((r) => r.creditCost), slowVersion.then(() => "waited")])
    expect(answer).toBe(100)
    expect(db.versionReads).toBe(versionReadsBefore + 1)
    open()
    db.versionGate = null
  })

  it("a version that cannot be read leaves the cache on its TTL, as before the version existed", async () => {
    db.versionError = true
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    db.rows = { "row-a": 120 }
    later()
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    later(61_000)
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(120)
    // Logged once for the run of failures, never per call.
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it("a database without the version table costs one version read per second, never one per price lookup", async () => {
    db.versionError = true
    for (let i = 0; i < 5; i += 1) expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    await getChargedPriceTable()
    expect(db.versionReads).toBe(1)
    later()
    await getModelCreditBaseCost("row-a")
    expect(db.versionReads).toBe(2)
  })

  it("a cache filled while the version could not be read is read again once it can be", async () => {
    db.versionError = true
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(100)
    db.versionError = false
    // Somebody wrote while it could not be read: the version it reads now is not the one the caches knew.
    db.version = 7
    db.rows = { "row-a": 130 }
    later()
    await getModelCreditBaseCost("row-a")
    await settle()
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(130)
  })

  it("a row read that a version move overtook is used once, never cached", async () => {
    let open!: () => void
    db.gate = new Promise((resolve) => { open = resolve })
    const first = getModelCreditBaseCost("row-a")
    // Let the version check and the row read start.
    await vi.waitFor(() => expect(db.rowReads).toEqual(["row-a"]))
    // Another process saves; another ask here sees the move and drops the caches.
    db.version = 2
    db.rows = { "row-a": 140, "row-b": 7 }
    later()
    db.gate = null
    expect((await getModelCreditBaseCost("row-b")).creditCost).toBe(7)
    open()
    await first
    // The overtaken read was not kept: the next ask reads the row again.
    expect((await getModelCreditBaseCost("row-a")).creditCost).toBe(140)
    expect(db.rowReads.filter((id) => id === "row-a")).toHaveLength(2)
  })
})

describe("the whole price table", () => {
  it("follows the version the same way", async () => {
    expect((await getChargedPriceTable()).base("row-a")).toBe(100)
    db.rows = { "row-a": 150 }
    later()
    expect((await getChargedPriceTable()).base("row-a")).toBe(100)
    db.version = 2
    later()
    await getChargedPriceTable()
    await settle()
    expect((await getChargedPriceTable()).base("row-a")).toBe(150)
    expect(db.tableReads).toBe(2)
  })
})
