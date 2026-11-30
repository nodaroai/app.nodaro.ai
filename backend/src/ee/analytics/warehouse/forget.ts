import type { BigQueryStore } from "./bigquery.js"
import { visitorTables } from "./guard.js"
import type { WarehouseTable } from "./types.js"

/**
 * A deleted account is forgotten by the warehouse the same night. The mirrors
 * lose its rows by themselves (they are made the same as the app database); a
 * history keeps rows the app database no longer has, so its rows are removed
 * here by whether the account still exists: what a person did is deleted, and
 * what was paid stays without the person (bookkeeping). A visit that was copied
 * before the browser had an account names nobody, and is found by the browser's
 * random id, which the account's later visits hold too.
 *
 * The list of accounts is the `users` mirror, made right before this. Every
 * account the app database had then and still has must be in it: from a list
 * with one missing nobody is forgotten.
 */

export interface TableForgotten {
  readonly table: string
  readonly status: "ok" | "failed"
  readonly people: number
  readonly rows: number
  readonly problem?: string
}

export interface ForgetDeps {
  readonly store: Pick<BigQueryStore, "rows" | "run" | "qualified" | "exists">
  /** The warehouse table of accounts. */
  readonly users: WarehouseTable
  /** How many accounts the app database has now that it already had when that table was copied. */
  readonly accountsInApp: () => Promise<number>
}

/** The tables that keep rows the app database may have deleted, and name a person. */
export function historiesOfPeople(tables: readonly WarehouseTable[]): readonly WarehouseTable[] {
  return tables.filter((t) => t.copy.kind === "history" && t.personColumn !== null)
}

function goneCondition(table: WarehouseTable, deps: ForgetDeps): string {
  const person = table.personColumn ?? ""
  const account = deps.users.personColumn ?? ""
  return `${person} IS NOT NULL AND ${person} NOT IN (SELECT ${account} FROM ${deps.store.qualified(deps.users.name)} WHERE ${account} IS NOT NULL)`
}

/** The browsers' random ids of the accounts that are gone, from every table that has both. */
function goneVisitors(tables: readonly WarehouseTable[], deps: ForgetDeps): string {
  return tables
    .map((t) => `SELECT ${t.visitorColumn} FROM ${deps.store.qualified(t.name)} WHERE ${t.visitorColumn} IS NOT NULL AND ${goneCondition(t, deps)}`)
    .join(" UNION DISTINCT ")
}

const wordsOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Removes the visits that name nobody of browsers whose account is gone; must come before their named rows go, which say whose they are. */
async function forgetVisitors(tables: readonly WarehouseTable[], deps: ForgetDeps): Promise<ReadonlyMap<string, TableForgotten>> {
  const out = new Map<string, TableForgotten>()
  const visitors = goneVisitors(tables, deps)
  for (const table of tables) {
    try {
      const { affected } = await deps.store.run(`DELETE FROM ${deps.store.qualified(table.name)} WHERE ${table.personColumn} IS NULL AND ${table.visitorColumn} IN (${visitors})`)
      out.set(table.name, { table: table.name, status: "ok", people: 0, rows: affected })
    } catch (err) {
      out.set(table.name, { table: table.name, status: "failed", people: 0, rows: 0, problem: wordsOf(err) })
    }
  }
  return out
}

async function forgetIn(table: WarehouseTable, deps: ForgetDeps): Promise<TableForgotten> {
  const name = deps.store.qualified(table.name)
  const person = table.personColumn ?? ""
  const gone = goneCondition(table, deps)
  try {
    const [counted] = await deps.store.rows(`SELECT COUNT(DISTINCT ${person}) AS people FROM ${name} WHERE ${gone}`)
    const people = Number(counted?.people ?? 0)
    if (people === 0) return { table: table.name, status: "ok", people, rows: 0 }
    const { affected } = await deps.store.run(
      table.retention === "money" ? `UPDATE ${name} SET ${person} = NULL WHERE ${gone}` : `DELETE FROM ${name} WHERE ${gone}`,
    )
    return { table: table.name, status: "ok", people, rows: affected }
  } catch (err) {
    return { table: table.name, status: "failed", people: 0, rows: 0, problem: wordsOf(err) }
  }
}

async function assertListIsWhole(deps: ForgetDeps, account: string): Promise<void> {
  const [counted] = await deps.store.rows(`SELECT COUNT(DISTINCT ${account}) AS accounts FROM ${deps.store.qualified(deps.users.name)}`)
  const accounts = Number(counted?.accounts ?? 0)
  if (accounts === 0) throw new Error("[warehouse] the list of accounts is empty; nothing was removed")
  const inApp = await deps.accountsInApp()
  if (accounts < inApp) throw new Error(`[warehouse] the list of accounts has ${accounts} of the ${inApp} there are; nothing was removed`)
}

/** The tables that are there: one that was not copied yet holds nobody, and a statement that names it would fail for the others too. */
async function thatExist(tables: readonly WarehouseTable[], deps: ForgetDeps): Promise<readonly WarehouseTable[]> {
  const there = await Promise.all(tables.map((t) => deps.store.exists(t.name)))
  return tables.filter((_, i) => there[i] === true)
}

/** Removes the people who no longer have an account from every history. */
export async function forgetDeleted(tables: readonly WarehouseTable[], deps: ForgetDeps): Promise<readonly TableForgotten[]> {
  const account = deps.users.personColumn
  if (account === null) throw new Error("[warehouse] the table of accounts names no account")
  await assertListIsWhole(deps, account)
  const histories = await thatExist(historiesOfPeople(tables), deps)
  const visitors = await forgetVisitors(visitorTables(histories), deps)
  const results: TableForgotten[] = []
  for (const table of histories) {
    const before = visitors.get(table.name)
    // Its named rows say whose the unnamed ones are: they wait until those could be removed.
    if (before && [...visitors.values()].some((v) => v.status === "failed")) {
      results.push({ ...before, status: "failed", problem: before.problem ?? "the visits that name nobody could not be removed from every table" })
      continue
    }
    const named = await forgetIn(table, deps)
    results.push({ ...named, rows: named.rows + (before?.rows ?? 0) })
  }
  return results
}
