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
import type { CleanContentCheckRecord, ContentCheckActiveMode, ContentCheckDecision, ContentCheckError, ContentCheckHook, ContentCheckSupplier } from "./content-check.js"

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
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOrNull = (v: string | null): string | null => (v !== null && UUID.test(v) ? v : null)
/** A send point's own label (a model, a job type), NUL taken out (the table cannot hold one) and cut to 200 characters. */
const shortText = (v: string | null): string | null => {
  if (v === null) return null
  const s = v.replace(/\u0000/g, "").slice(0, 200)
  return s.length > 0 ? s : null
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
    checker_version: r?.checkerVersion ?? null,
    provider_credits: r?.providerCredits ?? null,
    skip_reason: r?.skipReason ?? null,
  }
}

interface InsertReturningId {
  insert(row: Record<string, unknown>): { select(columns: "id"): { single(): PromiseLike<{ data: { id: string } | null; error: { message: string; code?: string } | null }> } }
}

/** Writes the row; answers its id, or null when the write failed (logged, never thrown). */
export async function recordContentCheck(row: ContentCheckRow): Promise<string | null> {
  // Logged at error level with the job and the hook only: never the database's
  // words, which may quote the row being written.
  const failed = (what: string) => console.error(`[content-check] the ${row.hook} check of job ${row.jobId ?? "(none)"} was not recorded: ${what}`)
  try {
    const table = supabase.from("content_checks" as "assets") as unknown as InsertReturningId
    const { data, error } = await table.insert(contentCheckInsert(row, getRuntimeEnv())).select("id").single()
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
