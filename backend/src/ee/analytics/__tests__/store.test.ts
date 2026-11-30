import { beforeEach, describe, expect, it, vi } from "vitest"

type Answer = { data?: unknown; count?: number; error: { message: string; code?: string } | null }

const h = vi.hoisted(() => ({
  upserts: [] as { table: string; rows: { user_id?: string; name?: string; shape?: string }[]; options: unknown }[],
  answers: {} as Record<string, unknown[]>,
  there: [] as string[],
  states: [] as Record<string, unknown>[],
  deleted: [] as string[],
}))

vi.mock("../../../lib/supabase.js", () => {
  const next = (key: string): Answer => (h.answers[key]?.shift() as Answer | undefined) ?? { data: null, error: null }
  return {
    supabase: {
      from: (table: string) => ({
        upsert: (rows: { user_id?: string }[] | { name?: string; shape?: string }, options: unknown) => {
          h.upserts.push({ table, rows: Array.isArray(rows) ? rows : [rows], options })
          return Promise.resolve(next(`upsert ${table}`))
        },
        select: () => ({
          in: async (_column: string, ids: string[]) => ({ data: h.there.filter((id) => ids.includes(id)).map((id) => ({ id })), error: null }),
          like: async () => ({ data: h.states, error: null }),
          lt: async () => ({ count: 1_600, error: null }),
        }),
        delete: () => ({ lt: async () => { h.deleted.push(table); return { error: null } } }),
      }),
    },
  }
})

const { saveHealth, saveMembers } = await import("../store.js")
const { countAccountsFrom, daysState, kindReadAt, moneyReadAt, stripeState, warehouseState, wholeWarehouseTables } = await import("../sync-state.js")
const { pullStripe } = await import("../stripe/pull.js")
type CustomerHealth = import("../compute.js").CustomerHealth

const health = (userId: string): CustomerHealth => ({
  userId, reachedAha: null, valueUsd: 1, netUsd: 2, source: "direct",
  health: { score: 50, stage: "active", risk: "medium", reasons: [], nextAction: { kind: "none", label: { en: "", he: "" } }, lastActiveOn: "2026-11-27", leftNow: false },
})

const NOT_THERE: Answer = { error: { message: "violates foreign key constraint", code: "23503" } }

beforeEach(() => {
  h.upserts = []
  h.answers = {}
  h.there = []
  h.states = []
  h.deleted = []
})

describe("keeping the night's scores", () => {
  it("writes everyone's, and removes those that are no customer any more", async () => {
    expect(await saveHealth([health("a"), health("b")], "2026-11-28", "now")).toEqual({ saved: 2, days: 2 })
    expect(h.upserts.map((u) => [u.table, u.rows.map((r) => r.user_id)])).toEqual([["customer_health", ["a", "b"]], ["customer_health_days", ["a", "b"]]])
    expect(h.deleted).toEqual(["customer_health"])
  })

  it("keeps no day of somebody who left, but the day they did", async () => {
    const left = (userId: string, leftNow: boolean): CustomerHealth => ({ ...health(userId), health: { ...health(userId).health, stage: "left", risk: null, leftNow } })
    expect(await saveHealth([left("gone", false), left("today", true), health("here")], "2026-11-28", "now")).toEqual({ saved: 3, days: 2 })
    expect(h.upserts.find((u) => u.table === "customer_health_days")!.rows.map((r) => r.user_id)).toEqual(["today", "here"])
  })

  it("goes on without an account that was deleted since it was read", async () => {
    h.answers["upsert customer_health"] = [NOT_THERE]
    h.there = ["b"]
    await saveHealth([health("a"), health("b")], "2026-11-28", "now")
    expect(h.upserts.filter((u) => u.table === "customer_health").map((u) => u.rows.map((r) => r.user_id))).toEqual([["a", "b"], ["b"]])
    expect(h.deleted).toEqual(["customer_health"])
  })

  it("fails on anything else, and says what", async () => {
    h.answers["upsert customer_health"] = [{ error: { message: "connection lost" } }]
    await expect(saveHealth([health("a")], "2026-11-28", "now")).rejects.toThrow(/customer_health could not be written: connection lost/)
    expect(h.deleted).toEqual([])
  })

  it("keeps the half of somebody who already entered an experiment, and does without somebody who is gone", async () => {
    h.answers["upsert experiment_members"] = [NOT_THERE]
    await saveMembers([{ userId: "gone", arm: "message", enteredOn: "2026-11-28", action: "win-back", reachable: true }], "next-action-1")
    expect(h.upserts).toHaveLength(1)
    expect(h.upserts[0]!.options).toEqual({ onConflict: "experiment,user_id", ignoreDuplicates: true })
    await saveMembers([], "next-action-1")
    expect(h.upserts).toHaveLength(1)
  })
})

describe("what is remembered between nights", () => {
  const KINDS = ["balance", "charges", "refunds", "disputes", "invoices", "subscriptions", "events"]

  it("is until when the payments were read: the kind that was read longest ago, and nothing until each was once read whole", async () => {
    h.states = KINDS.map((k, i) => ({ name: `stripe:${k}`, shape: null, full_at: "2026-11-01T00:00:00Z", last_at: `2026-11-${20 + i}T02:30:00Z` }))
    expect(await moneyReadAt()).toBe(Date.parse("2026-11-20T02:30:00Z"))
    // Of some of them, the one of those that was read longest ago.
    expect([await kindReadAt("subscriptions", "invoices"), await kindReadAt("invoices", "subscriptions"), await kindReadAt("events", "charges", "subscriptions")]).toEqual(["2026-11-24", "2026-11-24", "2026-11-21"].map((d) => Date.parse(`${d}T02:30:00Z`)))
    // And of one kind alone, until when that one was.
    expect([await kindReadAt("balance"), await kindReadAt("subscriptions")]).toEqual([Date.parse("2026-11-20T02:30:00Z"), Date.parse("2026-11-25T02:30:00Z")])
    h.states = [...h.states.slice(1), { name: "stripe:balance", shape: null, full_at: null, last_at: "2026-11-28T02:30:00Z" }]
    expect(await moneyReadAt()).toBeNull()
    expect([await kindReadAt("balance"), await kindReadAt("subscriptions")]).toEqual([null, Date.parse("2026-11-25T02:30:00Z")])
    // Of some, one of which never was: nothing.
    expect([await kindReadAt("subscriptions", "balance"), await kindReadAt("balance", "subscriptions")]).toEqual([null, null])
    h.states = [...h.states.slice(0, -1), { name: "stripe:balance", shape: null, full_at: "2026-11-01T00:00:00Z", last_at: null }]
    expect(await moneyReadAt()).toBeNull()
    h.states = []
    expect(await moneyReadAt()).toBeNull()
  })

  it("is that, of a first night that read everything: from when it began, since what was paid meanwhile may not be in it", async () => {
    const source = { list: async function* () {}, invoiceLines: async function* () {} }
    const began = Date.parse("2026-11-28T02:30:00Z")
    let clock = began
    await pullStripe({ source, state: stripeState(() => began + 3_600_000), upsert: async () => undefined, now: () => (clock += 1_000) })
    h.states = h.upserts.map((u) => ({ shape: null, full_at: null, last_at: null, ...u.rows[0] }))
    expect(await moneyReadAt()).toBe(began + 1_000)
  })

  it("is nothing new of a read that failed: the next one goes on from the last that went well", async () => {
    const failing = { list: () => { throw new Error("rate limited") }, invoiceLines: async function* () {} }
    await pullStripe({ source: failing, state: stripeState(), upsert: async () => undefined })
    for (const { rows } of h.upserts) {
      expect(rows[0]).toMatchObject({ problem: "rate limited" })
      expect(rows[0]).not.toHaveProperty("last_at")
      expect(rows[0]).not.toHaveProperty("full_at")
    }
  })

  it("is when a copy of a table began, and how many rows one that was refused had read", async () => {
    const state = warehouseState(() => Date.parse("2026-11-28T02:40:00Z"))
    const copied = { table: "jobs", status: "ok" as const, full: false, read: 3, changed: 2, startedAt: Date.parse("2026-11-28T02:31:00Z"), ms: 5 }
    await state.save(copied, "x", false)
    expect(h.upserts[0]!.rows[0]).toMatchObject({ name: "warehouse:jobs", last_at: "2026-11-28T02:31:00.000Z", last_rows: 3, refused_rows: null, problem: null })
    expect(h.upserts[0]!.rows[0]).not.toHaveProperty("full_at")
    await state.save({ ...copied, table: "users", status: "failed", problem: "far fewer", refusedRows: 3 }, "x", false)
    expect(h.upserts[1]!.rows[0]).toMatchObject({ name: "warehouse:users", refused_rows: 3, problem: "far fewer" })
    expect(h.upserts[1]!.rows[0]).not.toHaveProperty("last_at")
    h.states = [{ name: "warehouse:users", shape: "x", full_at: null, last_at: "2026-11-27T02:31:00Z", refused_rows: 3 }]
    expect((await state.read()).get("users")).toEqual({ table: "users", backfilledShape: "x", lastAt: "2026-11-27T02:31:00Z", refusedRows: 3 })
  })

  it("is that days are counted here, said once and never over what is there", async () => {
    await daysState(() => Date.parse("2026-11-28T02:40:00Z")).begin()
    expect(h.upserts).toEqual([{ table: "analytics_sync_state", rows: [{ name: "days:counted", updated_at: "2026-11-28T02:40:00.000Z" }], options: { onConflict: "name", ignoreDuplicates: true } }])
    // Nothing was counted by that.
    h.states = [{ name: "days:counted", shape: null, full_at: null, last_at: null }]
    expect(await daysState().read()).toEqual({ full: false, countedTo: null, countedOn: null })
  })

  it("is how far a first count of the days got", async () => {
    const state = daysState(() => Date.parse("2026-11-28T02:40:00Z"))
    expect(await state.read()).toEqual({ full: false, countedTo: null, countedOn: null })
    await state.note("2026-03-05")
    expect(h.upserts[0]!.rows[0]).toMatchObject({ name: "days:counted", shape: "2026-03-05" })
    h.states = [{ name: "days:counted", shape: "2026-03-05", full_at: null }]
    expect(await state.read()).toEqual({ full: false, countedTo: "2026-03-05", countedOn: null })
    h.states = [{ name: "days:counted", shape: "2026-11-29", full_at: "2026-11-28T02:40:00Z", last_at: "2026-11-30T02:41:00Z" }]
    expect(await state.read()).toMatchObject({ full: true, countedOn: "2026-11-30" })
  })

  it("is which tables the warehouse once had whole", async () => {
    h.states = [{ name: "warehouse:jobs", shape: "x", full_at: "2026-11-01T00:00:00Z" }, { name: "warehouse:visits", shape: null, full_at: null }]
    expect([...(await wholeWarehouseTables())]).toEqual(["jobs"])
    expect(await countAccountsFrom("2026-11-28T02:30:00Z")).toBe(1_600)
  })
})
