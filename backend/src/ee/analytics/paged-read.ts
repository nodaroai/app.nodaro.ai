import { supabase } from "../../lib/supabase.js"

/**
 * Reads a table page by page, in the order of columns that are unique
 * together. Each page starts after the last row of the one before (never at an
 * offset), so a row written or deleted meanwhile is never skipped or read
 * twice. A page that fails ends the read with the error.
 */

export const PAGE_ROWS = 1_000
/** A whole table is read in a night; more pages than this means the paging is stuck. */
export const MAX_PAGES = 20_000

export type SourceRow = Readonly<Record<string, unknown>>

export interface RowFilter {
  /** A column of the source table. */
  readonly column: string
  readonly values: readonly string[]
}

export interface Within {
  readonly column: string
  readonly since: string
}

export interface PageRequest {
  readonly source: string
  readonly select: string
  readonly order: readonly string[]
  /** Only rows whose first order column is at or after this. */
  readonly since: string | null
  /** Only rows whose first order column is before this. */
  readonly until?: string | null
  /** Only rows whose column, which is none of the order's, is at or after a moment. */
  readonly within?: Within
  /** The order columns of the last row read. */
  readonly after: readonly string[] | null
  /** From the last row back. */
  readonly newestFirst?: boolean
  /** Only rows whose column is one of these. */
  readonly only?: RowFilter
  readonly limit: number
}

export type PageReader = (request: PageRequest) => Promise<readonly SourceRow[]>

/**
 * What the order columns hold (ids, times, kinds, a model's name, a source an
 * admin named), quoted as PostgREST takes it: only a quote or a backslash could
 * end the quotes and change the filter it goes in, so those two are escaped.
 */
function cursorValue(value: string): string {
  if (value === "") throw new Error("[analytics] a page cannot continue after a row without a key")
  return `"${value.replace(/["\\]/g, "\\$&")}"`
}

/** Rows after the last one read, in the order of the columns: (a > x) or (a = x and b > y) …; from the newest back, the rows before it. */
export function afterFilter(order: readonly string[], after: readonly string[], newestFirst = false): string {
  const beyond = newestFirst ? "lt" : "gt"
  return order
    .map((column, i) => {
      const equal = order.slice(0, i).map((c, j) => `${c}.eq.${cursorValue(after[j] ?? "")}`)
      const past = `${column}.${beyond}.${cursorValue(after[i] ?? "")}`
      return equal.length === 0 ? past : `and(${[...equal, past].join(",")})`
    })
    .join(",")
}

/** One page through PostgREST, as the service role. */
export const readPage: PageReader = async ({ source, select, order, since, until, within, after, newestFirst = false, only, limit }) => {
  const first = order[0]
  if (!first) throw new Error(`[analytics] ${source} has no order`)
  let query = supabase.from(source).select(select)
  // The first column alone says where a page begins, so an index on it finds the page; the filter below it says the rest.
  const place = after?.[0]
  const from = newestFirst ? since : (place ?? since)
  if (from !== null && from !== undefined) query = query.gte(first, from)
  if (newestFirst && place !== undefined) query = query.lte(first, place)
  if (until != null) query = query.lt(first, until)
  if (within) query = query.gte(within.column, within.since)
  if (only) query = query.in(only.column, [...only.values])
  if (after !== null) query = query.or(afterFilter(order, after, newestFirst))
  for (const column of order) query = query.order(column, { ascending: !newestFirst })
  const { data, error } = await query.limit(limit)
  if (error) throw new Error(`[analytics] ${source} could not be read: ${error.message}`)
  return (data ?? []) as unknown as readonly SourceRow[]
}

const cursorNames = (order: readonly string[]): readonly string[] => order.map((_, i) => `cursor_${i}`)

export interface ReadRequest {
  readonly source: string
  readonly select: string
  readonly order: readonly string[]
  readonly since?: string | null
  readonly until?: string | null
  readonly within?: Within
  readonly newestFirst?: boolean
  readonly only?: RowFilter
}

export interface ReadDeps {
  readonly readPage?: PageReader
  readonly pageRows?: number
}

/** Every row, a page at a time. The rows carry the order columns under names of their own (`cursor_0`, …) as well. */
export async function* readPages(request: ReadRequest, deps: ReadDeps = {}): AsyncGenerator<readonly SourceRow[]> {
  const read = deps.readPage ?? readPage
  const { source, order } = request
  const names = cursorNames(order)
  const select = [request.select, ...order.map((c, i) => `${names[i]}:${c}`)].join(",")
  let after: readonly string[] | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows: readonly SourceRow[] = await read({
      source, select, order, since: request.since ?? null, until: request.until ?? null, after, limit: deps.pageRows ?? PAGE_ROWS,
      ...(request.within ? { within: request.within } : {}),
      ...(request.newestFirst ? { newestFirst: true } : {}),
      ...(request.only ? { only: request.only } : {}),
    })
    const last = rows[rows.length - 1]
    // Only an empty page is the end: a server may answer with fewer rows than asked for.
    if (!last) return
    yield rows
    const next = names.map((name) => String(last[name] ?? ""))
    if (after !== null && next.join("\u0000") === after.join("\u0000")) throw new Error(`[analytics] ${source}: the paging does not move on`)
    after = next
  }
  throw new Error(`[analytics] ${source}: more pages than a night can hold`)
}

/** Every row at once, for a table that fits in memory. */
export async function readAll(request: ReadRequest, deps: ReadDeps = {}): Promise<readonly SourceRow[]> {
  const out: SourceRow[] = []
  for await (const rows of readPages(request, deps)) out.push(...rows)
  return out
}
