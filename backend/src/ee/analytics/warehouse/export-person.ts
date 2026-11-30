import { readAll } from "../paged-read.js"
import { GoogleApiError } from "../../lib/site-analytics/google-api.js"
import type { BigQueryStore } from "./bigquery.js"
import { quoted } from "./bigquery-sql.js"
import { plainField, visitorTables } from "./guard.js"
import type { RowContext } from "./rows.js"
import { readSource, type RowFilter } from "./source-reader.js"
import { isDerived, type Row, type WarehouseTable } from "./types.js"

/**
 * Everything the numbers know of one person, for when they ask: the rows that
 * name them, the rows that are theirs through another table (a Stripe charge
 * through their Stripe customer), and the visits of their browsers from before
 * there was an account. Every table is read from the app database, as it is now,
 * through the same map. A history the warehouse has is read there too, for the
 * rows the app database deleted since: of a row that both have, the app's is
 * told. What is kept of a person and never leaves for the warehouse is read from
 * the app database as it is.
 */

/** A person with more rows in one table than this gets the newest part and is told so. */
export const MAX_ROWS = 100_000
const IDS_PER_READ = 100
const PERSON = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type ReadFrom = "app" | "app and warehouse"

export interface PersonTable {
  readonly table: string
  readonly description: string
  readonly readFrom: ReadFrom
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly truncated: boolean
}

export interface PersonExport {
  readonly personId: string
  readonly madeAt: string
  readonly tables: readonly PersonTable[]
}

export interface ExportDeps {
  /** The warehouse; null where there is none. */
  readonly store: Pick<BigQueryStore, "rows" | "qualified"> | null
  /** The tables the warehouse once had whole; of every other one it is not asked. */
  readonly whole: ReadonlySet<string>
  readonly context: RowContext
  readonly now?: () => number
  readonly read?: (table: WarehouseTable, context: RowContext, only: RowFilter) => AsyncIterable<readonly Row[]>
  readonly readKept?: (source: string, select: string, only: RowFilter) => Promise<readonly Readonly<Record<string, unknown>>[]>
}

/** What is kept of a person in the app database alone: words, what is kept for a few weeks, and of which run a run is a step. */
const KEPT_HERE = [
  { table: "customer_health_reasons", source: "customer_health", select: "user_id,as_of,reasons", order: ["user_id"], description: "Why the health score is what it is, in words." },
  { table: "weekly_people_detail", source: "weekly_people", select: "user_id,week,finding,detail", order: ["week", "finding", "user_id"], description: "What a week's summary knew of them, for each finding they were in." },
  {
    table: "deleted_runs", source: "analytics_deleted_runs", order: ["id"],
    select: "id,user_id,created_at,started_at,status,job_type,is_result,asked,lane,kind,model,lane_wait_ms,cost_usd", description: "What each deleted run was counted as, kept for forty days.",
  },
  {
    table: "deleted_asks", source: "analytics_deleted_asks", order: ["id"],
    select: "id,user_id,asked_at", description: "When each deleted run of a workflow, or film, was asked for, kept for forty days.",
  },
  {
    table: "run_places", source: "analytics_run_places", order: ["kept_at", "run"],
    select: "run,user_id,is_result,attempt,kept_at", description: "Of which workflow's run or film a run was a step, where it does not say so itself.",
  },
] as const

async function readKeptHere(personId: string, deps: ExportDeps): Promise<readonly PersonTable[]> {
  const only: RowFilter = { column: "user_id", values: [personId] }
  return Promise.all(
    KEPT_HERE.map(async ({ table, source, select, order, description }): Promise<PersonTable> => {
      const rows = await (deps.readKept?.(source, select, only) ?? readAll({ source, select, order, only, newestFirst: true }))
      return { table, description, readFrom: "app", rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS }
    }),
  )
}

const tableNamed = (tables: readonly WarehouseTable[], name: string): WarehouseTable | undefined => tables.find((t) => t.name === name)

const isVisits = (table: WarehouseTable): boolean => table.visitorColumn !== undefined && table.personColumn !== null

/** The condition of a person's rows in a table, as a statement of the warehouse; null when none of them can be anyone's. */
export function personCondition(table: WarehouseTable, tables: readonly WarehouseTable[], qualified: (name: string) => string): string | null {
  if (table.personColumn !== null) {
    const named = `${table.personColumn} = @person`
    if (!isVisits(table)) return named
    const browsers = visitorTables(tables).map((t) => `SELECT ${t.visitorColumn} FROM ${qualified(t.name)} WHERE ${t.personColumn} = @person`).join(" UNION DISTINCT ")
    // A browser another account used too keeps that account's visits to itself.
    return `(${named} OR (${table.personColumn} IS NULL AND ${table.visitorColumn} IN (${browsers})))`
  }
  const ways = (table.through ?? []).flatMap(({ column, table: other, its }) => {
    const target = tableNamed(tables, other)
    const inner = target ? personCondition(target, tables, qualified) : null
    return inner === null ? [] : [`${column} IN (SELECT ${its} FROM ${qualified(other)} WHERE ${inner})`]
  })
  return ways.length === 0 ? null : `(${ways.join(" OR ")})`
}

/** Every table a person's rows of a table are found through, itself too. */
function needed(table: WarehouseTable, tables: readonly WarehouseTable[]): readonly string[] {
  const through = (table.through ?? []).flatMap(({ table: other }) => {
    const target = tableNamed(tables, other)
    return target ? needed(target, tables) : [other]
  })
  const browsers = isVisits(table) ? visitorTables(tables).map((t) => t.name) : []
  return [table.name, ...through, ...browsers]
}

type Read = { readonly rows: readonly Row[]; readonly truncated: boolean }

/** The warehouse column that says which of a table's rows are the newest; null where a person has few. */
function timeOf(table: WarehouseTable): string | null {
  const { copy } = table
  if (copy.kind !== "history") return null
  return table.fields.find((f) => !isDerived(f) && f.select === copy.by)?.name ?? null
}

/** As many as an export holds: the newest. */
function newestOf(table: WarehouseTable, rows: readonly Row[]): readonly Row[] {
  const time = timeOf(table)
  const at = (row: Row): number => Date.parse(String(row[time ?? ""] ?? "")) || 0
  const sorted = time === null || rows.length <= MAX_ROWS ? rows : [...rows].sort((a, b) => at(b) - at(a))
  return sorted.slice(0, MAX_ROWS)
}

const keyOf = (table: WarehouseTable, row: Row): string => JSON.stringify(table.key.map((k) => row[k] ?? null))

/** A table that is not there holds nothing of anybody. */
const isMissing = (err: unknown): boolean => err instanceof GoogleApiError && err.status === 404

/** What the warehouse has of a person in a history. */
async function readWarehouse(table: WarehouseTable, condition: string, personId: string, store: NonNullable<ExportDeps["store"]>): Promise<Read> {
  const columns = table.fields.map((f) => quoted(f.name)).join(", ")
  const time = timeOf(table)
  const order = time === null ? "" : ` ORDER BY ${quoted(time)} DESC`
  try {
    const rows = await store.rows(`SELECT ${columns} FROM ${store.qualified(table.name)} WHERE ${condition}${order} LIMIT ${MAX_ROWS + 1}`, { person: personId })
    return { rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS }
  } catch (err) {
    if (isMissing(err)) return { rows: [], truncated: false }
    throw err
  }
}

/** The rows of both, each once: the app has them as they are now, the warehouse those that are gone there. */
function joined(table: WarehouseTable, app: Read, warehouse: Read): Read {
  const rows = [...new Map([...warehouse.rows, ...app.rows].map((row) => [keyOf(table, row), row])).values()]
  return { rows: newestOf(table, rows), truncated: app.truncated || warehouse.truncated || rows.length > MAX_ROWS }
}

/** Reads a person's rows from the app database, each table once. */
class AppReader {
  private readonly known = new Map<string, Promise<Read>>()

  constructor(private readonly personId: string, private readonly tables: readonly WarehouseTable[], private readonly deps: ExportDeps) {}

  rowsOf(table: WarehouseTable): Promise<Read> {
    const known = this.known.get(table.name)
    if (known) return known
    const reading = this.readRows(table)
    this.known.set(table.name, reading)
    return reading
  }

  private async readRows(table: WarehouseTable): Promise<Read> {
    const named = await this.readWith(table, await this.filtersOf(table), () => true)
    if (!isVisits(table) || named.truncated) return named
    const person = table.personColumn ?? ""
    const before = await this.readWith(table, await this.browserFilters(table), (row) => row[person] === null || row[person] === undefined)
    const rows = [...new Map([...named.rows, ...before.rows].map((row) => [keyOf(table, row), row])).values()]
    return { rows: newestOf(table, rows), truncated: before.truncated || rows.length > MAX_ROWS }
  }

  private async readWith(table: WarehouseTable, filters: readonly RowFilter[], wanted: (row: Row) => boolean): Promise<Read> {
    const read = this.deps.read ?? ((t, context, filter) => readSource(t, null, context, { only: filter, newestFirst: t.copy.kind === "history" }))
    let byKey = new Map<string, Row>()
    let truncated = false
    for (const only of filters) {
      let found = 0
      for await (const page of read(table, this.deps.context, only)) {
        const rows = page.filter(wanted)
        for (const row of rows) byKey.set(keyOf(table, row), row)
        found += rows.length
        // The rest of these are older than all of them.
        if (found > MAX_ROWS) break
      }
      if (byKey.size <= MAX_ROWS) continue
      truncated = true
      byKey = new Map(newestOf(table, [...byKey.values()]).map((row) => [keyOf(table, row), row]))
    }
    return { rows: [...byKey.values()], truncated }
  }

  private chunks(column: string, values: readonly string[]): readonly RowFilter[] {
    return Array.from({ length: Math.ceil(values.length / IDS_PER_READ) }, (_, i) => ({ column, values: values.slice(i * IDS_PER_READ, (i + 1) * IDS_PER_READ) }))
  }

  private async valuesOf(table: WarehouseTable, column: string, filters: readonly RowFilter[]): Promise<readonly string[]> {
    const { rows } = await this.readWith(table, filters, () => true)
    return [...new Set(rows.map((r) => r[column]).filter((v): v is string => typeof v === "string"))]
  }

  /** By the random ids of the person's browsers, from every table that names the person. */
  private async browserFilters(table: WarehouseTable): Promise<readonly RowFilter[]> {
    const ids = new Set<string>()
    for (const t of visitorTables(this.tables)) {
      const named = await this.filtersOf(t)
      for (const id of await this.valuesOf(t, t.visitorColumn ?? "", named)) ids.add(id)
    }
    const column = plainField(table, table.visitorColumn ?? "")?.select
    return column ? this.chunks(column, [...ids]) : []
  }

  private async filtersOf(table: WarehouseTable): Promise<readonly RowFilter[]> {
    if (table.personColumn !== null) {
      const column = plainField(table, table.personColumn)?.select
      return column ? [{ column, values: [this.personId] }] : []
    }
    const filters: RowFilter[] = []
    for (const { column, table: other, its } of table.through ?? []) {
      const target = tableNamed(this.tables, other)
      const source = plainField(table, column)?.select
      if (!target || !source) continue
      const { rows } = await this.rowsOf(target)
      const ids = [...new Set(rows.map((r) => r[its]).filter((v): v is string => typeof v === "string"))]
      filters.push(...this.chunks(source, ids))
    }
    return filters
  }
}

export async function exportPerson(personId: string, tables: readonly WarehouseTable[], deps: ExportDeps): Promise<PersonExport> {
  if (!PERSON.test(personId)) throw new Error("[warehouse] a person is an account id")
  const madeAt = new Date((deps.now ?? Date.now)()).toISOString()
  const reader = new AppReader(personId, tables, deps)
  const out: PersonTable[] = []
  for (const table of tables) {
    const condition = personCondition(table, tables, (name) => deps.store?.qualified(name) ?? name)
    if (condition === null) continue
    const now = await reader.rowsOf(table)
    // A mirror has nothing the app has not. And a browser's visits are named by the app once there is an account; the warehouse's older ones still name nobody, and may be another account's.
    const store = table.copy.kind === "history" && !isVisits(table) && needed(table, tables).every((name) => deps.whole.has(name)) ? deps.store : null
    const read = store === null ? now : joined(table, now, await readWarehouse(table, condition, personId, store))
    out.push({ table: table.name, description: table.description, readFrom: store === null ? "app" : "app and warehouse", ...read })
  }
  return { personId, madeAt, tables: [...out, ...(await readKeptHere(personId, deps))] }
}
