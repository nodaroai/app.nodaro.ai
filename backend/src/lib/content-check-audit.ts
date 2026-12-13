/**
 * `content_checks` (migration 916): one row per check the platform ran.
 *
 * Rules this file holds, as `job-policy-audit.ts` does for its table:
 *
 * 1. It never throws. The row is the RECORD of the check, not the check: a
 *    write that failed is logged and the run goes on as decided.
 * 2. The write is awaited, never fire-and-forget (a write landing during a
 *    later test's control of the shared supabase mock is a known flake class).
 * 3. Every check is recorded, `pass` included: the record must answer "was
 *    this checked?", and a later step looks a job's request check up by it.
 *
 * The row points at the job; it never holds a text, an address or a picture.
 * Every row names the install that wrote it (`runtime_env`): staging and
 * production share the database. Service-role only (RLS on, no policy, no
 * privilege for the client roles).
 */
import { supabase } from "./supabase.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { isMissingColumnError, isMissingTableError } from "./postgrest-errors.js"
import { DECIDING_ITEM_ROLE } from "./content-check.js"
import type { CleanContentCheckRecord, ContentCheckActiveMode, ContentCheckDecidingItem, ContentCheckDecision, ContentCheckError, ContentCheckHook, ContentCheckSupplier } from "./content-check.js"

export interface ContentCheckRow {
  readonly jobId: string | null
  readonly userId: string | null
  readonly hook: ContentCheckHook
  readonly supplier: ContentCheckSupplier
  readonly model: string | null
  readonly jobType: string | null
  readonly mode: ContentCheckActiveMode
  readonly decision: ContentCheckDecision
  readonly severe: boolean
  /** true: the text sent differs from the request's; false: a replacement was proposed and not applied; null: none proposed. */
  readonly textReplaced: boolean | null
  /** Set when the check gave no usable answer. */
  readonly checkError: ContentCheckError | null
  readonly latencyMs: number
  /** The checker's record, cleaned (`cleanContentCheckRecord`); null when it gave none. */
  readonly record: CleanContentCheckRecord | null
  /**
   * What the item at the record's `worstItem` was (`decidingItemOf`, from the
   * items the check was asked about); null when the record names none.
   */
  readonly decidingItem: ContentCheckDecidingItem | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOrNull = (v: string | null): string | null => (v !== null && UUID.test(v) ? v : null)
/** A send point's own label (a model, a job type), NUL taken out (the table cannot hold one) and cut to 200 characters. */
const shortText = (v: string | null): string | null => {
  if (v === null) return null
  const s = v.replace(/\u0000/g, "").slice(0, 200)
  return s.length > 0 ? s : null
}

/** The columns of migration 950: what the deciding item was. Written with the row, and left out of a write to a database that does not have them yet. */
const DECIDING_ITEM_COLUMNS = ["worst_item_kind", "worst_item_role"] as const

/** A role that is not a field's key (`DECIDING_ITEM_ROLE`, the column's own CHECK) is written as none: never cut to fit, never a reason to lose the record. */
function decidingItemColumns(item: ContentCheckDecidingItem | null): Record<(typeof DECIDING_ITEM_COLUMNS)[number], string | null> {
  const role = item?.role ?? null
  return { worst_item_kind: item?.kind ?? null, worst_item_role: role !== null && DECIDING_ITEM_ROLE.test(role) ? role : null }
}

/** The row without the columns of migration 950, for a database that does not have them yet. */
function withoutDecidingItemColumns(insert: Record<string, unknown>): Record<string, unknown> {
  const { worst_item_kind: _kind, worst_item_role: _role, ...rest } = insert
  return rest
}

/** The row as the table takes it. */
export function contentCheckInsert(row: ContentCheckRow, runtimeEnv: string): Record<string, unknown> {
  const r = row.record
  return {
    runtime_env: runtimeEnv,
    job_id: uuidOrNull(row.jobId),
    user_id: uuidOrNull(row.userId),
    hook: row.hook,
    supplier: row.supplier,
    model: shortText(row.model),
    job_type: shortText(row.jobType),
    mode: row.mode,
    decision: row.decision,
    severe: row.severe,
    text_replaced: row.textReplaced,
    check_error: row.checkError,
    latency_ms: Math.max(0, Math.min(2_147_483_647, Math.round(row.latencyMs))),
    level: r?.level ?? null,
    checker_verdict: r?.checkerVerdict ?? null,
    categories: r?.categories ?? null,
    signals: r?.signals ?? null,
    items_checked: r?.itemsChecked ?? null,
    worst_item: r?.worstItem ?? null,
    ...decidingItemColumns(row.decidingItem),
    checker_version: r?.checkerVersion ?? null,
    provider_credits: r?.providerCredits ?? null,
    skip_reason: r?.skipReason ?? null,
  }
}

interface InsertReturningId {
  insert(row: Record<string, unknown>): { select(columns: "id"): { single(): PromiseLike<{ data: { id: string } | null; error: { message: string; code?: string } | null }> } }
}

type RequestChecksAnswer = PromiseLike<{ data: unknown[] | null; error: { message: string; code?: string } | null }>
interface RequestChecksQuery {
  eq(column: "supplier", value: ContentCheckSupplier): RequestChecksQuery
  abortSignal(signal: AbortSignal): RequestChecksAnswer
}
interface ReadsRequestChecks {
  select(columns: "job_id"): {
    in(column: "job_id", values: string[]): {
      eq(column: "hook", value: "request"): {
        eq(column: "text_replaced", value: true): RequestChecksQuery
      }
    }
  }
}

/**
 * How long a read of which jobs had their texts replaced may take: it sits in
 * a job read, which it must never hold up. Past it, the answer is unknown.
 */
export const REPLACED_TEXT_READ_TIMEOUT_MS = 1_500

/** The most jobs one read names (a page of a list can name more: it is read in parts, at once). */
export const REPLACED_TEXT_READ_CHUNK = 50

/**
 * Which of these jobs had a request check recorded with its texts replaced
 * (decision `rewritten`: the request was prepared with the answered texts),
 * by `supplier`'s check when one is named. Reads of at most
 * {@link REPLACED_TEXT_READ_CHUNK} jobs, all at once. Never throws. A table
 * this database does not have holds no record: none of them. Any other read
 * error, or no answer to every part within
 * {@link REPLACED_TEXT_READ_TIMEOUT_MS}: null, unknown
 * (`content-check-replaced.ts` decides what that means where it is asked).
 */
export async function jobsWithRequestTextReplaced(jobIds: readonly string[], supplier?: ContentCheckSupplier): Promise<Set<string> | null> {
  const ids = [...new Set(jobIds.filter((id) => UUID.test(id)))]
  if (ids.length === 0) return new Set()
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), REPLACED_TEXT_READ_TIMEOUT_MS)
  const timedOut = new Promise<null>((resolve) => abort.signal.addEventListener("abort", () => resolve(null), { once: true }))
  try {
    const parts: string[][] = []
    for (let i = 0; i < ids.length; i += REPLACED_TEXT_READ_CHUNK) parts.push(ids.slice(i, i + REPLACED_TEXT_READ_CHUNK))
    const answers = await Promise.race([Promise.all(parts.map((part) => readReplacedPart(part, supplier, abort.signal))), timedOut])
    if (answers === null || answers.some((a) => a === null)) return null
    return new Set(answers.flatMap((a) => [...a!]))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    abort.abort()
  }
}

async function readReplacedPart(ids: string[], supplier: ContentCheckSupplier | undefined, signal: AbortSignal): Promise<Set<string> | null> {
  const table = supabase.from("content_checks" as "assets") as unknown as ReadsRequestChecks
  let query = table.select("job_id").in("job_id", ids).eq("hook", "request").eq("text_replaced", true)
  if (supplier) query = query.eq("supplier", supplier)
  const { data, error } = await query.abortSignal(signal)
  if (error) return isMissingTableError(error) ? new Set() : null
  if (!Array.isArray(data)) return null
  return new Set(data.flatMap((row) => {
    const id = (row as { job_id?: unknown } | null)?.job_id
    return typeof id === "string" ? [id] : []
  }))
}

/** Writes the row; answers its id, or null when the write failed (logged, never thrown). */
export async function recordContentCheck(row: ContentCheckRow): Promise<string | null> {
  // Logged at error level with the job and the hook only: never the database's
  // words, which may quote the row being written.
  const failed = (what: string) => console.error(`[content-check] the ${row.hook} check of job ${row.jobId ?? "(none)"} was not recorded: ${what}`)
  try {
    const table = supabase.from("content_checks" as "assets") as unknown as InsertReturningId
    const insert = contentCheckInsert(row, getRuntimeEnv())
    let { data, error } = await table.insert(insert).select("id").single()
    // A database that does not have migration 950's columns yet (staging runs
    // ahead of it): the record is written without them, never lost for them.
    if (error && isMissingColumnError(error)) ({ data, error } = await table.insert(withoutDecidingItemColumns(insert)).select("id").single())
    if (error) {
      failed(`the insert failed${typeof error.code === "string" && /^[A-Za-z0-9]{1,10}$/.test(error.code) ? ` (${error.code})` : ""}`)
      return null
    }
    return data?.id ?? null
  } catch (err) {
    failed(`the insert threw (${err instanceof Error ? err.name : typeof err})`)
    return null
  }
}

/** What decided a check, as an admin read shows it: the item's position among the items the check was asked about, and what it was where the record kept that. */
export interface DecidingItemRead {
  /** The item's index among the items the check was asked about (0 for the first). */
  readonly index: number
  /** What the item was; null on a record written before migration 950. */
  readonly kind: ContentCheckDecidingItem["kind"] | null
  /** The request field it came from; null where the record kept none. */
  readonly role: string | null
}

type DecidingItemsAnswer = PromiseLike<{ data: unknown[] | null; error: { message: string; code?: string } | null }>
interface ReadsDecidingItems {
  select(columns: string): { in(column: "id", values: string[]): { eq(column: "runtime_env", value: string): DecidingItemsAnswer } }
}

const DECIDING_ITEM_KINDS: readonly unknown[] = ["text", "image", "video"]

/**
 * The deciding item of each of these checks, this install's, by check id: only
 * checks whose record names one are in the answer. A database that does not
 * have migration 950's columns yet answers positions alone; one without the
 * table answers nothing. Throws on any other read error (the admin read that
 * asks leaves its rows as they are).
 */
export async function readDecidingItems(checkIds: readonly string[]): Promise<Map<string, DecidingItemRead>> {
  const ids = [...new Set(checkIds.filter((id) => UUID.test(id)))]
  if (ids.length === 0) return new Map()
  const table = supabase.from("content_checks" as "assets") as unknown as ReadsDecidingItems
  const read = (columns: string) => table.select(columns).in("id", ids).eq("runtime_env", getRuntimeEnv())
  let { data, error } = await read(`id, worst_item, ${DECIDING_ITEM_COLUMNS.join(", ")}`)
  if (error && isMissingColumnError(error)) ({ data, error } = await read("id, worst_item"))
  if (error) {
    if (isMissingTableError(error)) return new Map()
    throw new Error(`the deciding items could not be read${typeof error.code === "string" && /^[A-Za-z0-9]{1,10}$/.test(error.code) ? ` (${error.code})` : ""}`)
  }
  return new Map((data ?? []).flatMap((raw) => {
    const row = raw as { id?: unknown; worst_item?: unknown; worst_item_kind?: unknown; worst_item_role?: unknown } | null
    if (typeof row?.id !== "string" || typeof row.worst_item !== "number" || !Number.isInteger(row.worst_item) || row.worst_item < 0) return []
    const kind = DECIDING_ITEM_KINDS.includes(row.worst_item_kind) ? (row.worst_item_kind as DecidingItemRead["kind"]) : null
    const role = typeof row.worst_item_role === "string" && row.worst_item_role !== "" ? row.worst_item_role : null
    return [[row.id, { index: row.worst_item, kind, role }] as const]
  }))
}
