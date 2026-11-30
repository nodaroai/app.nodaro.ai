import { supabase } from "../../lib/supabase.js"
import { safeSource } from "./plain-words.js"

/**
 * What only an admin knows, entered once a month: what was spent to bring
 * people from a source, and what a model provider invoiced (migration 872).
 */

export interface MonthAmount {
  /** `YYYY-MM`. */
  readonly month: string
  /** The source, or the provider. */
  readonly of: string
  readonly usd: number
  readonly updatedAt: string
}

export interface AmountToSave {
  readonly month: string
  readonly of: string
  /** Null takes the amount away. */
  readonly usd: number | null
}

export type Book = { readonly table: "ad_spend"; readonly column: "source" } | { readonly table: "provider_invoices"; readonly column: "lane" }

export const AD_SPEND: Book = { table: "ad_spend", column: "source" }
export const PROVIDER_INVOICES: Book = { table: "provider_invoices", column: "lane" }

/** The providers a run's cost is filed under (migration 870), as an invoice names them. */
export const PROVIDER_LANES = ["kie", "fal", "replicate", "elevenlabs", "anthropic", "google", "heygen", "text-models", "alternate", "own"] as const

/** Whether an amount may be kept of something: one of the providers, or a source as the numbers name it. What is entered is copied to the warehouse and told to the assistant. */
export const isOfBook = (book: Book, of: string): boolean =>
  book.table === "provider_invoices" ? (PROVIDER_LANES as readonly string[]).includes(of) : safeSource(of) === of

/** Two years of months, and more sources than there are. */
const MAX_ROWS = 2_000

export async function readAmounts(book: Book): Promise<readonly MonthAmount[]> {
  const { data, error } = await supabase
    .from(book.table)
    .select(`month, ${book.column}, usd, updated_at`)
    .order("month", { ascending: false })
    .order(book.column, { ascending: true })
    .limit(MAX_ROWS)
  if (error) throw new Error(`[analytics] ${book.table} could not be read: ${error.message}`)
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => ({
    month: String(r.month).slice(0, 7), of: String(r[book.column]), usd: Number(r.usd), updatedAt: String(r.updated_at),
  }))
}

export async function saveAmount(book: Book, amount: AmountToSave, adminId: string): Promise<void> {
  const month = `${amount.month}-01`
  const { error } = amount.usd === null
    ? await supabase.from(book.table).delete().eq("month", month).eq(book.column, amount.of)
    : await supabase.from(book.table).upsert(
        { month, [book.column]: amount.of, usd: amount.usd, updated_by: adminId, updated_at: new Date().toISOString() },
        { onConflict: `month,${book.column}` },
      )
  if (error) throw new Error(`[analytics] ${book.table} could not be saved: ${error.message}`)
}
