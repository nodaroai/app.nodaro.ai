import { describe, expect, it, vi } from "vitest"
import { WAREHOUSE_TABLES } from "../data-map.js"
import { forgetDeleted, historiesOfPeople } from "../forget.js"
import type { Row, WarehouseTable } from "../types.js"

const mapTable = (name: string): WarehouseTable => WAREHOUSE_TABLES.find((t) => t.name === name)!
const users = mapTable("users")
const jobs = mapTable("jobs")
const payments = mapTable("payments")
const visits = mapTable("visits")
const pageviews = mapTable("pageviews")

function setup(counts: { accounts: number; inApp?: number; gone?: Record<string, number>; failOn?: string; failRun?: string; missing?: readonly string[] }) {
  const ran: string[] = []
  const store = {
    qualified: (t: string) => `\`p.d.${t}\``,
    exists: async (t: string) => !(counts.missing ?? []).includes(t),
    rows: vi.fn(async (sql: string): Promise<Row[]> => {
      if (sql.includes("AS accounts")) return [{ accounts: counts.accounts }]
      if (counts.failOn && sql.includes(counts.failOn)) throw new Error("quota")
      const table = /FROM `p\.d\.(\w+)` WHERE/.exec(sql)?.[1] ?? ""
      return [{ people: counts.gone?.[table] ?? 0 }]
    }),
    run: vi.fn(async (sql: string) => {
      if (counts.failRun && sql.startsWith(counts.failRun)) throw new Error("too busy")
      ran.push(sql)
      return { affected: 7 }
    }),
  }
  return { ran, deps: { store, users, accountsInApp: async () => counts.inApp ?? counts.accounts } }
}

describe("forgetDeleted", () => {
  it("deletes what a deleted account did, and keeps what it paid without naming it", async () => {
    const { deps, ran } = setup({ accounts: 1_600, gone: { jobs: 2, payments: 1 } })
    const results = await forgetDeleted([users, jobs, payments], deps)
    expect(results).toEqual([
      { table: "jobs", status: "ok", people: 2, rows: 7 },
      { table: "payments", status: "ok", people: 1, rows: 7 },
    ])
    expect(ran[0]).toBe("DELETE FROM `p.d.jobs` WHERE user_id IS NOT NULL AND user_id NOT IN (SELECT user_id FROM `p.d.users` WHERE user_id IS NOT NULL)")
    expect(ran[1]).toBe("UPDATE `p.d.payments` SET user_id = NULL WHERE user_id IS NOT NULL AND user_id NOT IN (SELECT user_id FROM `p.d.users` WHERE user_id IS NOT NULL)")
  })

  it("changes nothing when nobody is gone", async () => {
    const { deps, ran } = setup({ accounts: 1_600 })
    expect(await forgetDeleted([users, jobs], deps)).toEqual([{ table: "jobs", status: "ok", people: 0, rows: 0 }])
    expect(ran).toEqual([])
  })

  it("removes nobody when one account is missing from the list: it was read wrong", async () => {
    const { deps, ran } = setup({ accounts: 1_599, inApp: 1_600, gone: { jobs: 1 } })
    await expect(forgetDeleted([users, jobs], deps)).rejects.toThrow(/1599 of the 1600/)
    expect(ran).toEqual([])
  })

  it("forgets everyone who is gone, however many that is after weeks of not forgetting", async () => {
    const { deps, ran } = setup({ accounts: 1_600, inApp: 1_598, gone: { jobs: 900 } })
    expect((await forgetDeleted([users, jobs], deps))[0]).toMatchObject({ status: "ok", people: 900 })
    expect(ran).toHaveLength(1)
  })

  it("removes the visits that name nobody of a browser whose account is gone, before the named ones that say whose it is", async () => {
    const { deps, ran } = setup({ accounts: 1_600, gone: { visits: 1, pageviews: 1 } })
    const results = await forgetDeleted([users, visits, pageviews], deps)
    expect(results.map((r) => [r.table, r.people, r.rows])).toEqual([["visits", 1, 14], ["pageviews", 1, 14]])
    const gone = "user_id IS NOT NULL AND user_id NOT IN (SELECT user_id FROM `p.d.users` WHERE user_id IS NOT NULL)"
    const browsers = `SELECT visitor_id FROM \`p.d.visits\` WHERE visitor_id IS NOT NULL AND ${gone} UNION DISTINCT SELECT visitor_id FROM \`p.d.pageviews\` WHERE visitor_id IS NOT NULL AND ${gone}`
    expect(ran).toEqual([
      `DELETE FROM \`p.d.visits\` WHERE user_id IS NULL AND visitor_id IN (${browsers})`,
      `DELETE FROM \`p.d.pageviews\` WHERE user_id IS NULL AND visitor_id IN (${browsers})`,
      `DELETE FROM \`p.d.visits\` WHERE ${gone}`,
      `DELETE FROM \`p.d.pageviews\` WHERE ${gone}`,
    ])
  })

  it("keeps the named visits until the ones that name nobody could be removed", async () => {
    const { deps, ran } = setup({ accounts: 1_600, gone: { visits: 1, pageviews: 1, jobs: 1 }, failRun: "DELETE FROM `p.d.pageviews` WHERE user_id IS NULL" })
    const results = await forgetDeleted([users, visits, pageviews, jobs], deps)
    expect(results.map((r) => [r.table, r.status])).toEqual([["visits", "failed"], ["pageviews", "failed"], ["jobs", "ok"]])
    expect(ran.filter((sql) => sql.includes("user_id IS NOT NULL AND user_id NOT IN") && sql.startsWith("DELETE FROM `p.d.visits` WHERE user_id IS NOT NULL"))).toEqual([])
  })

  it("has nothing to forget in a table that is not there yet, and does not name it", async () => {
    const { deps, ran } = setup({ accounts: 1_600, gone: { visits: 1, jobs: 1 }, missing: ["pageviews", "payments"] })
    const results = await forgetDeleted([users, visits, pageviews, jobs, payments], deps)
    expect(results.map((r) => [r.table, r.status, r.people])).toEqual([["visits", "ok", 1], ["jobs", "ok", 1]])
    expect(ran.some((sql) => sql.includes("pageviews") || sql.includes("payments"))).toBe(false)
  })

  it("removes nobody when the list of accounts is empty", async () => {
    const { deps, ran } = setup({ accounts: 0 })
    await expect(forgetDeleted([users, jobs], deps)).rejects.toThrow(/list of accounts is empty/)
    expect(ran).toEqual([])
  })

  it("goes on when one table fails", async () => {
    const { deps } = setup({ accounts: 1_600, gone: { payments: 1 }, failOn: "`p.d.jobs`" })
    const results = await forgetDeleted([users, jobs, payments], deps)
    expect(results.map((r) => [r.table, r.status])).toEqual([["jobs", "failed"], ["payments", "ok"]])
  })

  it("covers every history of the map that names a person", () => {
    const names = historiesOfPeople(WAREHOUSE_TABLES).map((t) => t.name)
    for (const need of ["jobs", "credit_transactions", "payments", "usage", "workflows", "copilot_turns", "llm_calls"]) expect(names).toContain(need)
    expect(names).not.toContain("users")
  })
})
