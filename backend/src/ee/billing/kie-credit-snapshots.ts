/**
 * The KIE account balance snapshots (`kie_credit_snapshots`), one per hour per
 * environment: staging and production share this database and each records
 * its own (ee/billing/cleanup-cron.ts → `recordKieCreditSnapshot`). Since
 * migration 905 every row says which environment recorded it (`runtime_env`,
 * lib/runtime-env.ts `getRuntimeEnv`); older rows say nothing.
 *
 * Both halves keep working on a database the migration has not reached yet
 * (staging runs against the shared database before a migration is applied on
 * the push to main): the write leaves the column out when it does not exist,
 * and the read falls back to the newest row of any environment.
 */
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"

const TABLE = "kie_credit_snapshots"

/** 42703 / PGRST204: no such column (the migration has not reached this database). */
const MISSING_COLUMN_CODES: ReadonlySet<string> = new Set(["42703", "PGRST204"])

const columnMissing = (error: { code?: string } | null): boolean => error !== null && MISSING_COLUMN_CODES.has(String(error.code ?? ""))

/** The newest snapshot (`recordedAt` ISO 8601), and whether this environment recorded it. */
export interface KieCreditSnapshot {
  readonly credits: number
  readonly recordedAt: string
  /** False when no row of this environment exists, so the newest of any environment (perhaps another's) is answered. */
  readonly sameEnvironment: boolean
}

/**
 * Records a balance, stamped with this environment; on a database without the
 * column, unstamped. Answers the database's error message, or null.
 */
export async function insertKieCreditSnapshot(credits: number): Promise<string | null> {
  const stamped = await supabase.from(TABLE).insert({ credits, runtime_env: getRuntimeEnv() })
  if (!columnMissing(stamped.error)) return stamped.error?.message ?? null
  const plain = await supabase.from(TABLE).insert({ credits })
  return plain.error?.message ?? null
}

type Row = { credits: unknown; recorded_at: unknown }

/** The newest row, of this environment when `env` is given; `missingColumn` when the database has no `runtime_env` yet. */
async function newestRow(env?: string): Promise<{ row: Row | null; missingColumn: boolean }> {
  const query = supabase.from(TABLE).select("credits, recorded_at")
  const scoped = env === undefined ? query : query.eq("runtime_env", env)
  const { data, error } = await scoped.order("recorded_at", { ascending: false }).limit(1)
  if (env !== undefined && columnMissing(error)) return { row: null, missingColumn: true }
  if (error) throw new Error(`The KIE credit snapshots could not be read: ${error.message}`)
  return { row: ((data ?? []) as Row[])[0] ?? null, missingColumn: false }
}

/**
 * This environment's newest snapshot, however old (the reader says how old);
 * with none stamped for it yet (or no column to stamp), the newest of any
 * environment, marked `sameEnvironment: false`. Null when none was ever
 * recorded. Throws when the table cannot be read or the row is not a balance
 * and a time: a failed read is never answered as "no snapshot".
 */
export async function latestKieCreditSnapshot(): Promise<KieCreditSnapshot | null> {
  const own = await newestRow(getRuntimeEnv())
  const sameEnvironment = own.row !== null
  const row = own.row ?? (await newestRow()).row
  if (!row) return null
  // `credits` is numeric (migration 317): read as a number; a row that is not a balance and a time is refused.
  const credits = typeof row.credits === "number" || typeof row.credits === "string" ? Number(row.credits) : Number.NaN
  const at = typeof row.recorded_at === "string" ? Date.parse(row.recorded_at) : Number.NaN
  if (!Number.isFinite(credits) || !Number.isFinite(at)) throw new Error("The newest KIE credit snapshot is malformed")
  return { credits, recordedAt: new Date(at).toISOString(), sameEnvironment }
}

/** One reading as the readers use it (`credits` a number, `recorded_at` as stored). */
export interface KieCreditReading {
  readonly credits: number
  readonly recorded_at: string
}

/** Readings of a window, oldest first, and whose they are. */
export interface KieCreditReadings {
  readonly rows: ReadonlyArray<KieCreditReading>
  /**
   * False: this environment kept no reading in the window (or the database
   * has no `runtime_env` yet), so these are every environment's readings,
   * which may mix two accounts' balances.
   */
  readonly sameEnvironment: boolean
}

const asReading = (row: Row): KieCreditReading => ({ credits: Number(row.credits), recorded_at: String(row.recorded_at) })

/** The readings of [from, to), oldest first, of this environment when `env` is given. */
async function rowsIn(from: string, to: string | undefined, env: string | undefined): Promise<{ rows: KieCreditReading[]; missingColumn: boolean }> {
  let query = supabase.from(TABLE).select("credits, recorded_at").gte("recorded_at", from)
  if (to !== undefined) query = query.lt("recorded_at", to)
  if (env !== undefined) query = query.eq("runtime_env", env)
  const { data, error } = await query.order("recorded_at", { ascending: true })
  if (env !== undefined && columnMissing(error)) return { rows: [], missingColumn: true }
  if (error) throw new Error(`The KIE credit snapshots could not be read: ${error.message}`)
  return { rows: ((data ?? []) as Row[]).map(asReading), missingColumn: false }
}

/**
 * The readings recorded from `from` up to `to` (ISO; `to` exclusive, open when
 * absent), oldest first: this environment's; with none of its own in the
 * window, every environment's, marked `sameEnvironment: false`. Readings
 * recorded before migration 905 carry no environment and are read only in
 * that fallback. Throws when the table cannot be read.
 */
export async function kieCreditReadingsBetween(from: string, to?: string): Promise<KieCreditReadings> {
  const own = await rowsIn(from, to, getRuntimeEnv())
  if (own.rows.length > 0) return { rows: own.rows, sameEnvironment: true }
  return { rows: (await rowsIn(from, to, undefined)).rows, sameEnvironment: false }
}

/**
 * The newest reading before `before`: of this environment when
 * `sameEnvironment`, else of any (the window it precedes was read that way).
 * Null when none. Throws when the table cannot be read.
 */
export async function kieCreditReadingBefore(before: string, sameEnvironment: boolean): Promise<KieCreditReading | null> {
  let query = supabase.from(TABLE).select("credits, recorded_at").lt("recorded_at", before)
  if (sameEnvironment) query = query.eq("runtime_env", getRuntimeEnv())
  const { data, error } = await query.order("recorded_at", { ascending: false }).limit(1)
  if (sameEnvironment && columnMissing(error)) return null
  if (error) throw new Error(`The KIE credit snapshots could not be read: ${error.message}`)
  const row = ((data ?? []) as Row[])[0]
  return row ? asReading(row) : null
}
