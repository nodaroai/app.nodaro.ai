/**
 * An in-memory stand-in for the Supabase client's query chain, for tests that
 * need several tables to agree. It runs the filters the code under test uses,
 * with Postgres's semantics where they differ from JavaScript's:
 *
 *   - a comparison with NULL (eq, neq, in, lte, gte, lt, gt) matches nothing;
 *     `is` and `not(…, "is", null)` are how NULL is asked for;
 *   - `not` supports "is" and "in" only, and throws on anything else rather
 *     than letting every row through;
 *   - `or` runs a PostgREST logic tree of eq, neq, lt, lte, gt, gte, is, in, not.in
 *     and not.like (a prefix, `not.like.abc*`) terms, nested `and(…)` / `or(…)`
 *     included, and throws on any other operator (`orFilter` lends the same
 *     reading to other fakes);
 *   - a filter may name a JSON key as `column->>key`: its text, NULL when the
 *     column or the key is absent;
 *   - `overlaps` takes a Postgres array literal ("{\"a,b\",c}"), or an array,
 *     sent as postgrest-js sends one: joined with commas, unquoted, so an
 *     element holding a comma splits in two;
 *   - ascending order puts NULLs last, descending first;
 *   - `select(columns)` projects the listed columns (a missing one reads null),
 *     so code reading a column it did not select reads undefined, as it would;
 *     one may be renamed (`alias:column`) and may name a JSON key;
 *   - `maybeSingle` over several rows, and `single` over any count but one,
 *     answer PGRST116, as postgrest-js does.
 *
 * Writes: a column listed as unique refuses a duplicate with 23505; `guards`
 * stand in for a table's triggers and checks (a refusal leaves the table as
 * it was); `beforeWrite` runs once just before the next write to a table
 * lands (another writer in between); `onUpdate` adds what a table's trigger
 * stamps on every update; `defaults` fill a column's default on insert. A
 * table listed in `failReads` answers every read with an error; one listed in
 * `missingTables` answers every read and write as Postgres does a table that
 * does not exist yet (42P01), the way staging meets a newer migration's table.
 *
 * An update that filters with `or` and returns rows is answered as PostgREST up
 * to 14.3 answers it, the version the self-host compose file runs included: the
 * `or` filters are read a second time, on the rows as the update leaves them. A
 * column they read that is not among the returned ones is 42703, with nothing
 * written; a row that no longer passes them is written and left out of the
 * answer. Newer versions do neither, so code that passes here runs on both.
 *
 * Reads nothing from disk: it is a plain module.
 */

export type Row = Record<string, unknown>

export interface WriteRefusal {
  readonly code: string
  readonly message: string
}

/** A table's trigger or check: the row as it would be written (and, on update, as it was), or a refusal. */
export type Guard = (write: { readonly kind: "insert" | "update"; readonly row: Row; readonly before?: Row }) => WriteRefusal | null

export interface MemoryDb {
  tables: Record<string, Row[]>
  unique?: Record<string, readonly string[]>
  failReads?: Set<string>
  /** Tables the database does not have yet: every read and write answers 42P01. */
  missingTables?: Set<string>
  beforeWrite?: Record<string, (() => void) | null>
  onUpdate?: Record<string, () => Row>
  /** What a table's column defaults fill on insert, given the row as sent. */
  defaults?: Record<string, (row: Row) => Row>
  guards?: Record<string, Guard>
}

type Filter = (row: Row) => boolean
/** One `or(…)` of a chain: its predicate, and the columns it reads. */
type OrFilter = { readonly holds: Filter; readonly columns: readonly string[] }
type Result = { data: unknown; error: { code?: string; message: string } | null; count?: number | null }

const isNull = (value: unknown) => value === null || value === undefined

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a === b ? 0 : a < b ? -1 : 1
  const x = String(a)
  const y = String(b)
  return x === y ? 0 : x < y ? -1 : 1
}

/** A filter's column on a row: the column itself, or the text of one of its JSON keys (`column->>key`). */
function cell(row: Row, column: string): unknown {
  const at = column.indexOf("->>")
  if (at < 0) return row[column]
  const json = row[column.slice(0, at)]
  const value = json !== null && typeof json === "object" ? (json as Row)[column.slice(at + 3)] : undefined
  if (isNull(value)) return null
  return typeof value === "object" ? JSON.stringify(value) : String(value)
}

/** A comparison filter: NULL on either side matches nothing, as in SQL. */
const comparing = (column: string, value: unknown, holds: (order: number) => boolean): Filter => (row) =>
  !isNull(cell(row, column)) && !isNull(value) && holds(compare(cell(row, column), value))

/** A Postgres array literal ({a,"b,c"}) as its elements; an array as it is. */
function arrayValue(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const text = String(value)
  if (!text.startsWith("{") || !text.endsWith("}")) throw new Error(`memory-tables: not an array literal: ${text}`)
  const body = text.slice(1, -1)
  const out: string[] = []
  let current = ""
  let quoted = false
  let wasQuoted = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (quoted) {
      if (ch === "\\") current += body[++i] ?? ""
      else if (ch === '"') quoted = false
      else current += ch
    } else if (ch === '"') {
      quoted = true
      wasQuoted = true
    } else if (ch === ",") {
      out.push(current)
      current = ""
      wasQuoted = false
    } else current += ch
  }
  if (body.length > 0 || wasQuoted) out.push(current)
  return out
}

/**
 * A PostgREST logic tree, as postgrest-js's `or(filters)` sends one: terms
 * joined by commas, each `column.op.value` or a nested `and(…)` / `or(…)`.
 * The operators are eq, neq, lt, lte, gt, gte (NULL matches nothing), is
 * (null, true, false), in, not.in and not.like of a prefix; a value may be
 * double-quoted (`"a,b"`, `\"` escapes).
 * Anything else throws rather than letting every row through.
 */
function logicTree(text: string, any: boolean): Filter {
  const terms = splitTopLevel(text).map((term): Filter => {
    const nested = term.match(/^(and|or)\((.*)\)$/s)
    if (nested) return logicTree(nested[2]!, nested[1] === "or")
    const first = term.indexOf(".")
    const second = term.indexOf(".", first + 1)
    if (first <= 0 || second <= first) throw new Error(`memory-tables: not a filter: ${term}`)
    const column = term.slice(0, first)
    const op = term.slice(first + 1, second)
    const raw = term.slice(second + 1)
    const value = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, "$1") : raw
    // The value arrives as text; against a number column it is read as the number it spells, as Postgres casts it.
    const against = (holds: (order: number) => boolean): Filter => (row) => {
      const numeric = typeof cell(row, column) === "number" && value.trim() !== "" && !Number.isNaN(Number(value))
      return comparing(column, numeric ? Number(value) : value, holds)(row)
    }
    switch (op) {
      case "eq": return against((o) => o === 0)
      case "neq": return against((o) => o !== 0)
      case "lt": return against((o) => o < 0)
      case "lte": return against((o) => o <= 0)
      case "gt": return against((o) => o > 0)
      case "gte": return against((o) => o >= 0)
      case "is":
        if (value === "null") return (row) => isNull(cell(row, column))
        if (value === "true" || value === "false") return (row) => row[column] === (value === "true")
        throw new Error(`memory-tables: is.${value} is not supported`)
      case "in": {
        const list = listValue(value)
        return (row) => !isNull(row[column]) && list.includes(String(row[column]))
      }
      case "not": {
        // `column.not.like.abc*`: a prefix; NULL is neither like it nor unlike it.
        const prefix = value.match(/^like\.([^*%]*)\*$/)?.[1]
        if (prefix !== undefined) return (row) => !isNull(cell(row, column)) && !String(cell(row, column)).startsWith(prefix)
        // `column.not.in.(a,b)`: NULL is in no list and out of none — it matches neither.
        if (!value.startsWith("in.")) throw new Error(`memory-tables: not.${value} in or() is not supported`)
        const list = listValue(value.slice(3))
        return (row) => !isNull(row[column]) && !list.includes(String(row[column]))
      }
      default:
        throw new Error(`memory-tables: ${op} in or() is not supported`)
    }
  })
  return any ? (row) => terms.some((f) => f(row)) : (row) => terms.every((f) => f(row))
}

/** An `or(text)` filter as a predicate over one row — for another fake that must read the logic tree the same way. */
export function orFilter(text: string): (row: Row) => boolean {
  return logicTree(text, true)
}

/** The column a filter or a select names, without the JSON key it reads in it (`column->>key`). */
const columnOf = (name: string): string => name.split("->")[0]!

/** The columns a logic tree's terms read, nested ones included. */
function logicTreeColumns(text: string): string[] {
  return splitTopLevel(text).flatMap((term) => {
    const nested = term.match(/^(?:and|or)\((.*)\)$/s)
    return nested ? logicTreeColumns(nested[1]!) : [columnOf(term.slice(0, term.indexOf(".")))]
  })
}

/** `text` split on the commas outside parentheses and double quotes. */
function splitTopLevel(text: string): string[] {
  const out: string[] = []
  let current = ""
  let depth = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      current += ch
      if (ch === "\\") current += text[++i] ?? ""
      else if (ch === '"') quoted = false
    } else if (ch === '"') {
      quoted = true
      current += ch
    } else if (ch === "(" || ch === ")") {
      depth += ch === "(" ? 1 : -1
      current += ch
    } else if (ch === "," && depth === 0) {
      out.push(current)
      current = ""
    } else current += ch
  }
  out.push(current)
  return out.map((t) => t.trim()).filter((t) => t.length > 0)
}

/** A PostgREST list, "(a,b)", as its elements. */
function listValue(value: unknown): string[] {
  const text = String(value)
  if (!text.startsWith("(") || !text.endsWith(")")) throw new Error(`memory-tables: not a list: ${text}`)
  return text.slice(1, -1).split(",").map((v) => v.trim()).filter((v) => v.length > 0)
}

/** A select's columns as `[name in the answer, column]`; null when it asks for all of them. */
function selected(columns: string | undefined): Array<[string, string]> | null {
  if (columns === undefined) return null
  const names = columns.split(",").map((c) => c.trim()).filter((c) => c.length > 0)
  if (names.length === 0 || names.includes("*")) return null
  if (names.some((n) => n.includes("("))) throw new Error(`memory-tables: embedded columns are not supported: ${columns}`)
  // `alias:column`; a JSON key read with no alias is answered under the key's own name.
  return names.map((n) => (n.includes(":") ? [n.slice(0, n.indexOf(":")), n.slice(n.indexOf(":") + 1)] : [n.slice(n.lastIndexOf(">") + 1), n]) as [string, string])
}

function chain(db: MemoryDb, name: string) {
  const filters: Filter[] = []
  const ors: OrFilter[] = []
  const sorts: Array<[string, boolean]> = []
  let cap: number | null = null
  let patch: Row | null = null
  let inserted: Row | null = null
  let counted = false
  let head = false
  let returning = false
  let picked: ReturnType<typeof selected> = null

  const rows = (): Row[] => (db.tables[name] ??= [])
  const shown = (list: Row[]) => {
    const columns = picked
    return columns ? list.map((row) => Object.fromEntries(columns.map(([as, column]) => [as, cell(row, column) ?? null]))) : list
  }

  const runWrite = (): Result => {
    const hook = db.beforeWrite?.[name]
    if (hook) {
      db.beforeWrite![name] = null
      hook()
    }
    const guard = db.guards?.[name]
    if (inserted) {
      for (const column of db.unique?.[name] ?? []) {
        if (!isNull(inserted[column]) && rows().some((r) => r[column] === inserted![column])) {
          return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint on ${column}` } }
        }
      }
      const refused = guard?.({ kind: "insert", row: inserted })
      if (refused) return { data: null, error: refused }
      db.tables[name] = [...rows(), inserted]
      return { data: shown([inserted]), error: null }
    }
    if (returning && picked) {
      const returned = picked.map(([, column]) => columnOf(column))
      const lacking = ors.flatMap((or) => or.columns).find((column) => !returned.includes(column))
      if (lacking !== undefined) return { data: null, error: { code: "42703", message: `column ${name}.${lacking} does not exist` } }
    }
    const before = rows()
    const hit = new Set(before.filter((r) => filters.every((f) => f(r))))
    const stamp = db.onUpdate?.[name]?.() ?? {}
    const after = before.map((r) => (hit.has(r) ? { ...r, ...patch, ...stamp } : r))
    for (let i = 0; i < before.length; i++) {
      if (!hit.has(before[i]!)) continue
      const refused = guard?.({ kind: "update", row: after[i]!, before: before[i]! })
      if (refused) return { data: null, error: refused }
    }
    db.tables[name] = after
    const written = after.filter((_, i) => hit.has(before[i]!))
    return { data: shown(returning ? written.filter((r) => ors.every((or) => or.holds(r))) : written), error: null }
  }

  const run = (): Result => {
    if (db.missingTables?.has(name)) return { data: null, error: { code: "42P01", message: `relation "public.${name}" does not exist` }, count: null }
    if (patch || inserted) return runWrite()
    if (db.failReads?.has(name)) return { data: null, error: { message: `${name} is down` }, count: null }
    const hit = rows().filter((r) => filters.every((f) => f(r)))
    const sorted = sorts.reduceRight(
      (acc, [column, ascending]) =>
        [...acc].sort((a, b) => {
          const x = a[column]
          const y = b[column]
          if (isNull(x) || isNull(y)) {
            if (isNull(x) && isNull(y)) return 0
            // Postgres: NULLS LAST ascending, NULLS FIRST descending.
            return (isNull(x) ? 1 : -1) * (ascending ? 1 : -1)
          }
          return compare(x, y) * (ascending ? 1 : -1)
        }),
      hit,
    )
    const limited = cap === null ? sorted : sorted.slice(0, cap)
    return { data: head ? null : shown(limited), error: null, count: counted ? hit.length : null }
  }

  const one = (result: Result, strict: boolean): Result => {
    if (result.error) return result
    const list = (result.data ?? []) as Row[]
    if (list.length > 1 || (strict && list.length !== 1)) {
      return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } }
    }
    return { data: list[0] ?? null, error: null }
  }

  const q: Record<string, unknown> = {}
  Object.assign(q, {
    select: (columns?: string, opts?: { count?: string; head?: boolean }) => {
      counted = Boolean(opts?.count)
      head = Boolean(opts?.head)
      returning = true
      picked = selected(columns)
      return q
    },
    insert: (row: Row) => ((inserted = { ...(db.defaults?.[name]?.(row) ?? {}), ...row }), q),
    update: (p: Row) => ((patch = { ...p }), q),
    eq: (c: string, v: unknown) => (filters.push(comparing(c, v, (o) => o === 0)), q),
    neq: (c: string, v: unknown) => (filters.push(comparing(c, v, (o) => o !== 0)), q),
    lt: (c: string, v: unknown) => (filters.push(comparing(c, v, (o) => o < 0)), q),
    lte: (c: string, v: unknown) => (filters.push(comparing(c, v, (o) => o <= 0)), q),
    gt: (c: string, v: unknown) => (filters.push(comparing(c, v, (o) => o > 0)), q),
    gte: (c: string, v: unknown) => (filters.push(comparing(c, v, (o) => o >= 0)), q),
    is: (c: string, v: unknown) => (filters.push((r) => (v === null ? isNull(r[c]) : r[c] === v)), q),
    not: (c: string, op: string, v: unknown) => {
      if (op === "is" && v === null) filters.push((r) => !isNull(r[c]))
      else if (op === "in") {
        const list = listValue(v)
        filters.push((r) => !isNull(r[c]) && !list.includes(String(r[c])))
      } else throw new Error(`memory-tables: not.${op} is not supported`)
      return q
    },
    // `filter(column, "not.in", "(a,b)")`, the one raw operator the code under test sends; anything else throws.
    filter: (c: string, op: string, v: unknown) => {
      if (op !== "not.in") throw new Error(`memory-tables: filter ${op} is not supported`)
      return (q.not as (c: string, op: string, v: unknown) => unknown)(c, "in", v)
    },
    in: (c: string, vs: readonly unknown[]) => (filters.push((r) => !isNull(r[c]) && vs.includes(r[c])), q),
    or: (text: string) => {
      const holds = logicTree(text, true)
      filters.push(holds)
      ors.push({ holds, columns: logicTreeColumns(text) })
      return q
    },
    overlaps: (c: string, vs: unknown) => {
      // As postgrest-js sends an array: its elements joined with commas, unquoted.
      const list = arrayValue(Array.isArray(vs) ? `{${vs.join(",")}}` : vs)
      filters.push((r) => ((r[c] as unknown[] | null) ?? []).some((x) => list.includes(x)))
      return q
    },
    order: (c: string, opts?: { ascending?: boolean }) => (sorts.push([c, opts?.ascending !== false]), q),
    limit: (n: number) => ((cap = n), q),
    single: async () => one(run(), true),
    maybeSingle: async () => one(run(), false),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  })
  return q
}

/** The client: `from(table)` starts a chain over `db`. */
export function memorySupabase(db: MemoryDb) {
  return { from: (name: string) => chain(db, name) }
}
