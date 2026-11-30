import { supabase } from "../../../lib/supabase.js"
import { readPages, type ReadDeps, type RowFilter } from "../paged-read.js"
import { newestColumns, orderColumns, selectList, toWarehouseRow, type RowContext } from "./rows.js"
import type { Row, WarehouseTable } from "./types.js"

/**
 * Reads a table of the data map from the app database, in its warehouse form.
 * A copy is made from a whole read or not at all: a page that fails ends it
 * (paged-read.ts).
 */

export type { RowFilter } from "../paged-read.js"

export interface SourceReaderDeps extends ReadDeps {
  readonly only?: RowFilter
  /** A history from its newest row back. */
  readonly newestFirst?: boolean
}

/** Every row of the table since a moment (or all of it), in its warehouse form, a page at a time. */
export async function* readSource(table: WarehouseTable, since: string | null, context: RowContext, deps: SourceReaderDeps = {}): AsyncGenerator<readonly Row[]> {
  const { copy } = table
  const pages = readPages(
    {
      source: table.source,
      select: selectList(table),
      order: deps.newestFirst ? newestColumns(table) : orderColumns(table),
      ...(copy.kind === "history" && since !== null ? { within: { column: copy.changed ?? copy.by, since } } : {}),
      ...(deps.newestFirst ? { newestFirst: true } : {}),
      ...(deps.only ? { only: deps.only } : {}),
    },
    deps,
  )
  for await (const rows of pages) yield rows.map((row) => toWarehouseRow(table, row, context))
}

/** When the credit unit changed (migration 289); null where it never did. */
export async function readCreditUnitChange(): Promise<string | null> {
  const { data, error } = await supabase.from("credit_redenomination_state").select("applied_at").eq("id", 1).maybeSingle()
  if (error) throw new Error(`[warehouse] the credit unit change could not be read: ${error.message}`)
  const at = (data as { applied_at?: unknown } | null)?.applied_at
  return typeof at === "string" ? at : null
}
