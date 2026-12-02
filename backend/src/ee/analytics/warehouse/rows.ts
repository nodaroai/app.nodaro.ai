import { named, type Names } from "../known-names.js"
import { toldPage, toldPath, toldSite } from "../own-pages.js"
import { safeSource, withoutNames } from "../plain-words.js"
import { toldHost, toldTag } from "../tag-words.js"
import { isDerived, KEEP_DAYS, type BqType, type CopiedField, type Row, type WarehouseTable } from "./types.js"
import { plainField } from "./guard.js"
import type { TableSpec } from "./bigquery.js"

/**
 * From a table of the data map to what is asked of the database and what is
 * sent: the `select` list, each row in its warehouse form, and the BigQuery
 * table. The only code between a source row and the warehouse.
 */

/** Credits were counted in tenths before the unit change (migration 289). */
const OLD_CREDIT_UNIT_FACTOR = 10
/** Nothing the warehouse holds is longer: ids, states and kinds are short, so a longer text is not one of them. */
const MAX_TEXT = 300
const READ_PREFIX = "read_"

export interface RowContext {
  /** When the credit unit changed, if it ever did; null where that is not known. */
  readonly creditUnit: { readonly changedAt: string | null } | null
  /** The names a run may be told by; null where they are not known. */
  readonly names: Names | null
  /** The rows go to the person they are of: what they ran and where they were is told as it is. */
  readonly toThemself?: true
}

/** What has to be known before a table's rows may be told: of a run its names, of an amount in which unit it is. */
export type Need = "names" | "creditUnit"

export function needsOf(table: WarehouseTable): readonly Need[] {
  const copied = table.fields.filter((f): f is CopiedField => !isDerived(f))
  return [...(copied.some((f) => f.known) ? (["names"] as const) : []), ...(copied.some((f) => f.oldCreditUnit) ? (["creditUnit"] as const) : [])]
}

/** What is asked of the source table: exactly the map's columns, each under its warehouse name, and the columns its derived fields are worked out from. */
export function selectList(table: WarehouseTable): string {
  const copied = table.fields.filter((f): f is CopiedField => !isDerived(f)).map((f) => (f.select === f.name ? f.name : `${f.name}:${f.select}`))
  const read = [...new Set(table.fields.filter(isDerived).flatMap((f) => f.from))].map((c) => `${READ_PREFIX}${c}:${c}`)
  return [...copied, ...read].join(",")
}

/** The source columns rows are read in order of: the table's key, unique and with an index of its own. By a time that has none, every page would read the whole table again. */
export function orderColumns(table: WarehouseTable): readonly string[] {
  return table.key.map((name) => plainField(table, name)?.select ?? name)
}

/** The source columns rows are read by from the newest back, of one person's few: the time first for a table that keeps history. */
export function newestColumns(table: WarehouseTable): readonly string[] {
  const { copy } = table
  const keys = orderColumns(table)
  return copy.kind === "history" ? [copy.by, ...keys.filter((k) => k !== copy.by)] : keys
}

/** The BigQuery table of a table of the map. */
export function tableSpec(table: WarehouseTable): TableSpec {
  const { copy } = table
  const by = copy.kind === "history" ? table.fields.find((f): f is CopiedField => !isDerived(f) && f.select === copy.by) : undefined
  return {
    name: table.name,
    description: table.description,
    columns: table.fields.map((f) => ({
      name: f.name,
      type: f.type,
      description: isDerived(f) ? `${f.reason} One of: ${f.values.join(", ")}.` : f.reason,
    })),
    ...(by ? { partitionBy: by.name, keepDays: KEEP_DAYS[table.retention] } : {}),
  }
}

function numberOf(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN
  return Number.isFinite(n) ? n : null
}

/** A value in the form BigQuery reads for the column's type; null when it is not one. */
function typed(type: BqType, value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null
  switch (type) {
    case "BOOL":
      return typeof value === "boolean" ? value : null
    case "INT64": {
      const n = numberOf(value)
      return n === null ? null : Math.round(n)
    }
    case "FLOAT64":
      return numberOf(value)
    case "NUMERIC": {
      // BigQuery's NUMERIC holds nine decimals, and takes them as text without losing any.
      const n = numberOf(value)
      return n === null ? null : n.toFixed(9).replace(/\.?0+$/, "")
    }
    case "TIMESTAMP":
      return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null
    case "DATE":
      return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
    case "STRING":
      return typeof value === "string" ? (value.length <= MAX_TEXT ? value : null) : typeof value === "number" || typeof value === "boolean" ? String(value) : null
  }
}

/** A text as it may be told. */
function toldText(field: CopiedField, value: string, source: Readonly<Record<string, unknown>>, { names, toThemself }: RowContext): string {
  if (field.plain) return safeSource(value)
  if (field.tag) return toldTag(value)
  if (field.host) return toldHost(value)
  if (toThemself) return field.path ? withoutNames(value) : value
  if (field.path) return toldPath(value)
  if (field.page) return source.dimension === "page" ? toldPage(value) : value
  // "*" is a counts table's total over every site, never a site anybody named.
  if (field.site) return field.everySite && value === "*" ? value : toldSite(value)
  if (field.known && names) return named(field.known === "kind" ? names.kinds : names.models, value)
  return value
}

function copiedValue(field: CopiedField, source: Readonly<Record<string, unknown>>, context: RowContext): Row[string] {
  const value = typed(field.type, source[field.name])
  if (typeof value === "string") return toldText(field, value, source, context)
  const changedAt = context.creditUnit?.changedAt
  if (!field.oldCreditUnit || typeof value !== "number" || !changedAt) return value
  const at = Date.parse(String(source.created_at ?? ""))
  return at < Date.parse(changedAt) ? value * OLD_CREDIT_UNIT_FACTOR : value
}

function derivedSource(source: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(source)
      .filter(([name]) => name.startsWith(READ_PREFIX))
      .map(([name, value]) => [name.slice(READ_PREFIX.length), value]),
  )
}

/** A source row (as `selectList` asked for it) as it is sent: the map's columns and nothing else. */
export function toWarehouseRow(table: WarehouseTable, source: Readonly<Record<string, unknown>>, context: RowContext): Row {
  const read = derivedSource(source)
  return Object.fromEntries(
    table.fields.map((field) => {
      if (!isDerived(field)) return [field.name, copiedValue(field, source, context)]
      const value = field.derive(read)
      return [field.name, value !== null && field.values.includes(value) ? value : null]
    }),
  )
}
