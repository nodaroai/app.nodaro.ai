// @reads-none reads only the database
/**
 * Give the accounts that predate the acquisition journey (migration 795) the
 * steps that can still be read from what the platform kept, so their journey
 * view and the signup alerts' history are not empty. The funnel counts only
 * visitors it saw arrive, so these accounts do not enter it.
 *
 * WHAT CAN BE RECONSTRUCTED, and nothing else:
 * - signup: when the account was created, and the Nodaro site it was made on
 *   (its first non-default project's app, as the signup alert names it);
 * - credits_claimed: the welcome credits' ledger row (`signup_grant`);
 * - paid: every purchase in the credit ledger (a credit purchase, a plan's
 *   first payment and its renewals), without its amount in money, which the
 *   ledger does not hold.
 * Where they came from, the pages they saw and their first and last touch are
 * not reconstructed: the admin shows those as "unknown (before tracking)". The
 * device cluster needs no backfill: the admin reads it live from the signup
 * signals.
 *
 * Each row is marked `backfilled: true` and keyed once (`once_key`), so a
 * second run writes nothing. Ledger rows from the moment the journey started
 * (its first recorded visit) on are left alone: the live code records those
 * steps with their own keys, and a ledger copy would count a payment twice.
 *
 * ENVIRONMENT (the API service's): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Usage (dry run is the DEFAULT: nothing is written):
 *   cd backend && npm run backfill:journey
 *   … -- --limit 500     # the first N accounts only
 *   … -- --apply         # write the steps
 */
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { supabase } from "../../lib/supabase.js"
import { signupProductsFor } from "../notifications/signup-product.js"

export interface JourneyBackfillOptions {
  readonly apply: boolean
  readonly limit: number | null
}

const PAGE = 500
/** Ids per `in (…)` filter, so the request address stays short. */
const CHUNK = 100
/** PostgREST's default row cap: a read past it is paged, never cut short. */
const READ_PAGE = 1000
const PAID_SOURCES = ["topup", "subscription_created", "subscription_renewal", "org_purchase"] as const

export interface BackfillRow {
  readonly user_id: string
  readonly name: "signup" | "credits_claimed" | "paid"
  readonly at: string
  readonly props: Readonly<Record<string, string | boolean | null>>
  readonly once_key: string
}

interface Profile {
  readonly id: string
  readonly created_at: string
}

interface LedgerRow {
  readonly id: string
  readonly user_id: string
  readonly source: string
  readonly created_at: string
}

/** The steps an account's records show. Pure. */
export function stepsOf(profile: Profile, site: string | null, ledger: readonly LedgerRow[], trackingStart: string | null = null): BackfillRow[] {
  const before = (at: string) => trackingStart === null || Date.parse(at) < Date.parse(trackingStart)
  const rows: BackfillRow[] = [
    { user_id: profile.id, name: "signup", at: profile.created_at, props: { backfilled: true, site }, once_key: `signup:${profile.id}` },
  ]
  const grant = ledger.find((l) => l.source === "signup_grant")
  if (grant && before(grant.created_at)) {
    rows.push({ user_id: profile.id, name: "credits_claimed", at: grant.created_at, props: { backfilled: true }, once_key: `credits_claimed:${profile.id}` })
  }
  for (const l of ledger) {
    if (!(PAID_SOURCES as readonly string[]).includes(l.source) || !before(l.created_at)) continue
    rows.push({ user_id: profile.id, name: "paid", at: l.created_at, props: { backfilled: true, source: l.source }, once_key: `paid:ledger:${l.id}` })
  }
  return rows
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

async function ledgerOf(userIds: readonly string[]): Promise<Map<string, LedgerRow[]>> {
  const out = new Map<string, LedgerRow[]>()
  for (const ids of chunks(userIds, CHUNK)) {
    for (let from = 0; ; from += READ_PAGE) {
      const { data, error } = await supabase
        .from("credit_transactions")
        .select("id, user_id, source, created_at")
        .in("user_id", ids)
        .in("source", ["signup_grant", ...PAID_SOURCES])
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + READ_PAGE - 1)
      if (error) throw new Error(`credit_transactions: ${error.message}`)
      const rows = (data ?? []) as LedgerRow[]
      for (const row of rows) out.set(row.user_id, [...(out.get(row.user_id) ?? []), row])
      if (rows.length < READ_PAGE) break
    }
  }
  return out
}

/** When the journey started: its first recorded visit. Null: nothing recorded yet, every ledger row is history. */
async function trackingStartOf(): Promise<string | null> {
  const { data, error } = await supabase.from("visitor_sessions").select("started_at").order("started_at", { ascending: true }).limit(1)
  if (error) throw new Error(`visitor_sessions: ${error.message}`)
  return (data?.[0] as { started_at?: string } | undefined)?.started_at ?? null
}

/** Writes the rows; a key written meanwhile (the live code, a parallel run) is skipped, not fatal. */
async function insertSteps(rows: readonly BackfillRow[]): Promise<number> {
  let written = 0
  for (const batch of chunks(rows, 200)) {
    const { error } = await supabase.from("journey_events").insert(batch)
    if (!error) {
      written += batch.length
      continue
    }
    if (error.code !== "23505") throw new Error(`journey_events insert: ${error.message}`)
    for (const row of batch) {
      const one = await supabase.from("journey_events").insert(row)
      if (!one.error) written += 1
      else if (one.error.code !== "23505") throw new Error(`journey_events insert: ${one.error.message}`)
    }
  }
  return written
}

/** The once keys already written, so a dry run counts only what it would add. */
async function existingKeys(keys: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const batch of chunks(keys, CHUNK)) {
    const { data, error } = await supabase.from("journey_events").select("once_key").in("once_key", batch)
    if (error) throw new Error(`journey_events: ${error.message}`)
    for (const r of (data ?? []) as Array<{ once_key: string }>) out.add(r.once_key)
  }
  return out
}

export async function runJourneyBackfill(opts: JourneyBackfillOptions): Promise<{ accounts: number; added: number }> {
  let accounts = 0
  let added = 0
  const trackingStart = await trackingStartOf()
  for (let from = 0; opts.limit === null || from < opts.limit; from += PAGE) {
    const to = Math.min(from + PAGE, opts.limit ?? Number.POSITIVE_INFINITY) - 1
    const { data, error } = await supabase.from("profiles").select("id, created_at").order("created_at", { ascending: true }).range(from, to)
    if (error) throw new Error(`profiles: ${error.message}`)
    const profiles = (data ?? []) as Profile[]
    if (profiles.length === 0) break
    const ids = profiles.map((p) => p.id)
    const [sites, ledger] = await Promise.all([signupProductsFor(ids), ledgerOf(ids)])
    const rows = profiles.flatMap((p) => stepsOf(p, sites.get(p.id) ?? null, ledger.get(p.id) ?? [], trackingStart))
    const have = await existingKeys(rows.map((r) => r.once_key))
    const fresh = rows.filter((r) => !have.has(r.once_key))
    // A plain insert: the once index is partial, which ON CONFLICT cannot name; the keys were filtered above.
    if (opts.apply && fresh.length > 0) await insertSteps(fresh)
    accounts += profiles.length
    added += fresh.length
    console.log(`[backfill] ${accounts} account(s) read, ${added} step(s) ${opts.apply ? "written" : "to write"}`)
    if (profiles.length < to - from + 1) break
  }
  console.log(`[backfill] done: ${accounts} account(s), ${added} step(s)${opts.apply ? " written" : " (dry run — nothing written)"}`)
  return { accounts, added }
}

export function parseArgs(argv: ReadonlyArray<string>): JourneyBackfillOptions {
  const i = argv.indexOf("--limit")
  const n = i !== -1 ? Number(argv[i + 1]) : NaN
  return { apply: argv.includes("--apply"), limit: Number.isInteger(n) && n > 0 ? n : null }
}

const invokedDirectly = typeof process.argv[1] === "string" && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  runJourneyBackfill(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
