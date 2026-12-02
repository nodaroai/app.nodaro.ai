import { createHash } from "node:crypto"
import { MirrorShrankError, type BigQueryStore } from "./bigquery.js"
import { dataMapProblems } from "./guard.js"
import { needsOf, tableSpec, type Need, type RowContext } from "./rows.js"
import { readSource } from "./source-reader.js"
import type { Row, WarehouseTable } from "./types.js"

/**
 * The nightly copy: each table of the data map, from the app database to the
 * warehouse. A table that fails is reported and the others go on; a history
 * that was never read in full (a new table, a map that gained a column, another
 * warehouse or one that was emptied) is read in full until that once worked. A
 * night's read starts as far before the last one that went well as a row can
 * still change, however long ago that was.
 */

const DAY_MS = 86_400_000

/** What is remembered of a table between nights. */
export interface CopyState {
  readonly table: string
  /** The shape (columns, how they are read, and where to) the whole history was last copied with. */
  readonly backfilledShape: string | null
  /** When the last copy that went well began. */
  readonly lastAt: string | null
  /** The last copy was refused, and had read this many rows. */
  readonly refusedRows: number | null
}

export interface CopyStateStore {
  readonly read: () => Promise<ReadonlyMap<string, CopyState>>
  readonly save: (result: TableCopy, shape: string, full: boolean) => Promise<void>
}

export interface TableCopy {
  readonly table: string
  readonly status: "ok" | "failed"
  /** The whole history was read, not only its last days. */
  readonly full: boolean
  readonly read: number
  readonly changed: number
  readonly startedAt: number
  readonly ms: number
  readonly problem?: string
  /** Nothing was removed because far too much would have been: how many rows had been read. */
  readonly refusedRows?: number
}

export interface CopyDeps {
  readonly store: Pick<BigQueryStore, "ensureTable" | "merge" | "place">
  /** How many rows a mirror must have for what it lost to be real, where the app can tell; undefined where it cannot. */
  readonly expected?: (table: WarehouseTable, startedAt: number) => Promise<number | undefined>
  readonly state: CopyStateStore
  readonly context: RowContext
  /** Why something the rows are told by is not in the context. */
  readonly missing?: Readonly<Partial<Record<Need, string>>>
  readonly now?: () => number
  readonly read?: (table: WarehouseTable, since: string | null, context: RowContext) => AsyncIterable<readonly Row[]>
}

/** The columns, how each is read and where they go: a change of any means the history must be read again. */
export function shapeOf(table: WarehouseTable, place: string): string {
  const parts = table.fields.map((f) => `${f.name}:${f.type}:${"derive" in f ? `derived(${f.from.join("+")})` : `${f.select}${f.oldCreditUnit ? ":unit" : ""}${f.plain ? ":plain" : ""}${f.tag ? ":tag" : ""}${f.host ? ":host" : ""}${f.path ? ":path" : ""}${f.page ? ":page" : ""}${f.site ? ":site" : ""}${f.everySite ? ":every-site" : ""}${f.known ? `:known-${f.known}` : ""}`}`)
  const by = table.copy.kind === "history" && table.copy.changed !== undefined ? [`by ${table.copy.changed}`] : []
  return createHash("sha256").update([place, table.source, ...by, ...table.key, ...parts].join("|")).digest("hex").slice(0, 16)
}

/** Where the night's read starts; null for all of it. Nights that were missed are in it. */
export function readFrom(table: WarehouseTable, state: CopyState | undefined, now: number, place: string): string | null {
  if (table.copy.kind === "mirror") return null
  if (state === undefined || state.backfilledShape !== shapeOf(table, place) || state.lastAt === null) return null
  return new Date(Math.min(now, Date.parse(state.lastAt)) - table.copy.windowDays * DAY_MS).toISOString()
}

/** Two nights in a row that read about as few rows: they are all there are. */
const ABOUT = { from: 0.9, to: 1.1 } as const

/** Whether a mirror that lost most of its rows really did: the app says there are no more, or the night before read as few. */
function shrankForReal(table: WarehouseTable, state: CopyState | undefined, startedAt: number, deps: CopyDeps): (read: number) => Promise<boolean> {
  return async (read) => {
    const expected = await deps.expected?.(table, startedAt)
    if (expected !== undefined) return read > 0 && read >= expected
    const before = state?.refusedRows ?? null
    return before !== null && read >= before * ABOUT.from && read <= before * ABOUT.to
  }
}

/** A row told without what it is to be told by would be kept as it is for good. */
function assertTellable(table: WarehouseTable, { context, missing }: CopyDeps): void {
  const need = needsOf(table).find((n) => context[n] === null)
  if (need !== undefined) throw new Error(missing?.[need] ?? `it is told by what is not known (${need})`)
}

async function copyTable(table: WarehouseTable, state: CopyState | undefined, deps: CopyDeps): Promise<TableCopy> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  let since = readFrom(table, state, startedAt, deps.store.place())
  const done = () => ({ table: table.name, full: since === null, startedAt, ms: now() - startedAt })
  try {
    assertTellable(table, deps)
    const spec = tableSpec(table)
    // A table that was not there, or holds nothing, has nothing of what was copied before.
    if (await deps.store.ensureTable(spec)) since = null
    const read = deps.read ?? readSource
    const result = await deps.store.merge(spec, table.key, read(table, since, deps.context), table.copy.kind, shrankForReal(table, state, startedAt, deps))
    return { ...done(), status: "ok", ...result }
  } catch (err) {
    const problem = err instanceof Error ? err.message : String(err)
    return { ...done(), status: "failed", read: 0, changed: 0, problem, ...(err instanceof MirrorShrankError ? { refusedRows: err.read } : {}) }
  }
}

/** Copies every table, one after another, and remembers how each went. */
export async function copyTables(tables: readonly WarehouseTable[], deps: CopyDeps): Promise<readonly TableCopy[]> {
  const problems = dataMapProblems(tables)
  if (problems.length > 0) throw new Error(`[warehouse] the data map may not be exported: ${problems.join("; ")}`)
  const states = await deps.state.read()
  const results: TableCopy[] = []
  for (const table of tables) {
    const result = await copyTable(table, states.get(table.name), deps)
    try {
      await deps.state.save(result, shapeOf(table, deps.store.place()), result.full && result.status === "ok")
      results.push(result)
    } catch (err) {
      // The rows arrived; only the note about it did not. The next night reads from where the last note says.
      results.push({ ...result, problem: result.problem ?? `the copy's state could not be saved: ${err instanceof Error ? err.message : String(err)}` })
    }
  }
  return results
}
