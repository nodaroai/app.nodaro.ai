import type Stripe from "stripe"
import {
  balanceEntryRow, chargeRow, disputeRow, eventRow, invoiceLineRow, invoiceRow, refundRow, subscriptionRow, type StripeRow,
} from "./rows.js"

/**
 * The nightly pull from Stripe into the tables of migration 869. Each kind is
 * read on its own: one that fails is reported and the others go on. A kind is
 * read in full until that once worked, then the last days of it again every
 * night, since a charge is refunded and an invoice paid after it is made; after
 * nights that did not read it, as long before the last that did. A row is keyed
 * by Stripe's id, so reading it again changes nothing but when it was written
 * (`pulled_at`), which is what the warehouse reads on by.
 */

const DAY_S = 86_400

/** In the order they are read: what a plan is invoiced for is there when the plan is, so every plan that is read has its invoice read after it. */
export const STRIPE_KINDS = ["balance", "charges", "refunds", "disputes", "subscriptions", "invoices", "events"] as const
export type StripeKind = (typeof STRIPE_KINDS)[number]

/** How many days back a kind is read again every night; null = all of it (it is small and any of it can change). */
export const WINDOW_DAYS: Readonly<Record<StripeKind, number | null>> = {
  balance: 35,
  charges: 130,
  refunds: 90,
  disputes: 250,
  invoices: 130,
  subscriptions: null,
  events: 30,
}

/** Kinds Stripe itself keeps no longer than that: their last days are all of them. */
const ALL_THERE_IS: ReadonlySet<StripeKind> = new Set(["events"])

export interface StripeRows {
  readonly table: string
  readonly rows: readonly StripeRow[]
}

/** Stripe's lists, so a test can answer for it. `since` is in seconds; null = from the beginning. */
export interface StripeSource {
  readonly list: (kind: StripeKind, since: number | null) => AsyncIterable<unknown>
  /** The lines of an invoice that has more of them than its list carries. */
  readonly invoiceLines: (invoiceId: string) => AsyncIterable<Stripe.InvoiceLineItem>
}

export interface PullState {
  /** The kind was once read in full. */
  readonly full: boolean
  /** When the last read that went well began. */
  readonly lastAt: string | null
}

export interface PullDeps {
  readonly source: StripeSource
  readonly state: {
    readonly read: () => Promise<ReadonlyMap<StripeKind, PullState>>
    readonly save: (result: KindPull) => Promise<void>
  }
  readonly upsert: (table: string, rows: readonly StripeRow[]) => Promise<void>
  readonly now?: () => number
}

export interface KindPull {
  readonly kind: StripeKind
  readonly status: "ok" | "failed"
  readonly full: boolean
  readonly rows: number
  readonly startedAt: number
  readonly ms: number
  readonly problem?: string
}

const BATCH = 500

const ONE_TABLE: Readonly<Record<Exclude<StripeKind, "invoices">, { table: string; row: (o: never) => StripeRow }>> = {
  balance: { table: "stripe_balance_entries", row: balanceEntryRow },
  charges: { table: "stripe_charges", row: chargeRow },
  refunds: { table: "stripe_refunds", row: refundRow },
  disputes: { table: "stripe_disputes", row: disputeRow },
  subscriptions: { table: "stripe_subscription_states", row: subscriptionRow },
  events: { table: "stripe_events", row: eventRow },
}

async function invoiceRows(source: StripeSource, invoice: Stripe.Invoice): Promise<readonly StripeRows[]> {
  const id = invoice.id
  const listed = invoice.lines?.data ?? []
  const lines: Stripe.InvoiceLineItem[] = invoice.lines?.has_more === true && id ? [] : [...listed]
  if (invoice.lines?.has_more === true && id) for await (const line of source.invoiceLines(id)) lines.push(line)
  return [
    { table: "stripe_invoices", rows: [invoiceRow(invoice)] },
    { table: "stripe_invoice_lines", rows: lines.map((line) => invoiceLineRow(invoice, line)) },
  ]
}

async function rowsOf(source: StripeSource, kind: StripeKind, object: unknown): Promise<readonly StripeRows[]> {
  if (kind === "invoices") return invoiceRows(source, object as Stripe.Invoice)
  const { table, row } = ONE_TABLE[kind]
  return [{ table, rows: [row(object as never)] }]
}

/** Writes rows a few hundred at a time; what waits for its batch is written at the end. */
class Writer {
  private waiting = new Map<string, readonly StripeRow[]>()
  written = 0

  constructor(private readonly upsert: PullDeps["upsert"], private readonly now: () => number) {}

  async add({ table, rows }: StripeRows): Promise<void> {
    const all = [...(this.waiting.get(table) ?? []), ...rows]
    if (all.length < BATCH) {
      this.waiting = new Map(this.waiting).set(table, all)
      return
    }
    this.waiting = new Map(this.waiting).set(table, [])
    await this.write(table, all)
  }

  async finish(): Promise<void> {
    for (const [table, rows] of this.waiting) await this.write(table, rows)
    this.waiting = new Map()
  }

  private async write(table: string, rows: readonly StripeRow[]): Promise<void> {
    if (rows.length === 0) return
    // The same object can be listed twice while a list is read; Postgres refuses the same key twice in one write.
    const at = new Date(this.now()).toISOString()
    const unique = [...new Map(rows.map((r) => [r.id, { ...r, pulled_at: at }])).values()]
    await this.upsert(table, unique)
    this.written += unique.length
  }
}

/** The moment a kind is read from, in seconds; null for all of it. */
export function pullSince(kind: StripeKind, state: PullState | undefined, now: number): number | null {
  const days = WINDOW_DAYS[kind]
  if (days === null) return null
  if (!ALL_THERE_IS.has(kind) && (!state?.full || state.lastAt === null)) return null
  const last = state?.lastAt == null ? now : Math.min(now, Date.parse(state.lastAt))
  return Math.floor(last / 1000) - days * DAY_S
}

async function pullKind(kind: StripeKind, state: PullState | undefined, deps: PullDeps): Promise<KindPull> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  const since = pullSince(kind, state, startedAt)
  const writer = new Writer(deps.upsert, now)
  const about = { kind, full: since === null || ALL_THERE_IS.has(kind), startedAt }
  try {
    for await (const object of deps.source.list(kind, since)) {
      for (const rows of await rowsOf(deps.source, kind, object)) await writer.add(rows)
    }
    await writer.finish()
    return { ...about, status: "ok", rows: writer.written, ms: now() - startedAt }
  } catch (err) {
    return { ...about, status: "failed", rows: writer.written, ms: now() - startedAt, problem: err instanceof Error ? err.message : String(err) }
  }
}

export async function pullStripe(deps: PullDeps): Promise<readonly KindPull[]> {
  const states = await deps.state.read()
  const results: KindPull[] = []
  for (const kind of STRIPE_KINDS) {
    const result = await pullKind(kind, states.get(kind), deps)
    await deps.state.save(result)
    results.push(result)
  }
  return results
}
