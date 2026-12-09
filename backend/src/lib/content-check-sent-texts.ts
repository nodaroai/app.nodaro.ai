/**
 * `content_check_sent_texts` (migration 933): the texts a request check sent
 * in place of the request's own (`enforce`, decision `rewritten`). The job
 * keeps what its owner wrote; what was sent is kept here, for admins alone
 * (the admin job page, `GET /v1/admin/content-check/jobs/:jobId`). This is the
 * one place the content check keeps a text.
 *
 * Rules this file holds, as `content-check-audit.ts` does for its table:
 *
 * 1. It never throws: a write that failed is logged (the job and the hook
 *    only, never the database's words, which may quote the text) and the run
 *    goes on as decided.
 * 2. The write is awaited, never fire-and-forget.
 * 3. What is stored is bounded: at most {@link SENT_TEXTS_MAX} texts, each at
 *    most {@link SENT_TEXT_MAX_UNITS} UTF-16 units, NUL taken out and a lone
 *    surrogate made U+FFFD (the database refuses either), never cut inside a
 *    surrogate pair.
 * 4. A table this database does not have yet (staging runs ahead of the
 *    release that adds it) is nothing stored: never a failure of a run or a
 *    page.
 *
 * Service-role only (RLS on, no policy, no privilege for the client roles):
 * nothing a job's owner reads ever reaches it.
 */
import { supabase } from "./supabase.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { isMissingTableError } from "./postgrest-errors.js"
import type { ContentCheckItem } from "./content-check.js"

/** The most texts one row keeps (migration 933 holds the same). */
export const SENT_TEXTS_MAX = 8
/** The most UTF-16 units one text keeps; a longer one is cut, and says so. */
export const SENT_TEXT_MAX_UNITS = 20_000
/** The most characters a text's role (the request field it went in) keeps. */
const ROLE_MAX = 64

/** One text as it was sent. */
export interface SentText {
  /** The request field it went in (the send point's own label). */
  readonly role: string
  readonly text: string
  /** Whether the check changed it. */
  readonly replaced: boolean
  /** Whether it was cut to fit before it was stored. */
  readonly cut: boolean
}

/** A surrogate with no partner: a high one not followed by a low one, or a low one not after a high one. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * `text` as the database keeps it: NUL taken out and each lone surrogate made
 * U+FFFD (jsonb refuses both, and would drop the whole row), then cut to `max`
 * UTF-16 units without splitting a surrogate pair.
 */
export function boundedText(text: string, max = SENT_TEXT_MAX_UNITS): { text: string; cut: boolean } {
  const clean = text.replace(/\u0000/g, "").replace(LONE_SURROGATE, "�")
  if (clean.length <= max) return { text: clean, cut: false }
  // A high surrogate as the last unit kept would stand alone: keep one unit fewer.
  const end = /[\uD800-\uDBFF]/.test(clean.charAt(max - 1)) ? max - 1 : max
  return { text: clean.slice(0, end), cut: true }
}

/**
 * The texts a request sent, in its order: each TEXT item's role, the text that
 * went out (`sent`, one per text item, as the check answered it), whether it
 * differs from the item's own, each bounded. At most {@link SENT_TEXTS_MAX}.
 */
export function sentTextsOf(items: readonly ContentCheckItem[], sent: readonly string[]): SentText[] {
  const texts = items.flatMap((item) => (item.kind === "text" ? [item] : []))
  return texts.slice(0, SENT_TEXTS_MAX).map((item, i) => {
    const out = sent[i] ?? item.text
    const { text, cut } = boundedText(out)
    return { role: boundedText(item.role, ROLE_MAX).text, text, replaced: out !== item.text, cut }
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface InsertOnly {
  insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string; code?: string } | null }>
}

/**
 * Stores the texts a rewritten request check sent. Nothing without the check's
 * record (its id is the row's key) or a job to show them on. Answers whether a
 * row was written; never throws.
 */
export async function storeSentTexts(row: { checkId: string | null; jobId: string | null; texts: readonly SentText[] }): Promise<boolean> {
  const failed = (what: string) => console.error(`[content-check] the text sent for job ${row.jobId ?? "(none)"} was not kept: ${what}`)
  if (row.texts.length === 0) return false
  if (row.checkId === null || !UUID.test(row.checkId)) {
    failed("its check was not recorded")
    return false
  }
  if (row.jobId === null || !UUID.test(row.jobId)) {
    failed("it names no job")
    return false
  }
  try {
    const table = supabase.from("content_check_sent_texts" as "assets") as unknown as InsertOnly
    const { error } = await table.insert({
      check_id: row.checkId,
      job_id: row.jobId,
      runtime_env: getRuntimeEnv(),
      texts: row.texts.slice(0, SENT_TEXTS_MAX),
    })
    if (!error) return true
    if (isMissingTableError(error)) console.warn(`[content-check] the text sent for job ${row.jobId} was not kept: this database does not have the table yet`)
    else failed(`the insert failed${typeof error.code === "string" && /^[A-Za-z0-9]{1,10}$/.test(error.code) ? ` (${error.code})` : ""}`)
    return false
  } catch (err) {
    failed(`the insert threw (${err instanceof Error ? err.name : typeof err})`)
    return false
  }
}

/** One rewritten check's texts, as the admin job page reads them. */
export interface StoredSentTexts {
  readonly checkId: string
  readonly createdAt: string
  readonly texts: SentText[]
}

interface SentTextsRead {
  select(columns: string): {
    eq(column: string, value: string): {
      eq(column: string, value: string): {
        order(column: string, opts: { ascending: boolean }): {
          limit(n: number): PromiseLike<{ data: unknown[] | null; error: { message: string; code?: string } | null }>
        }
      }
    }
  }
}

/** A job has a handful of request checks; this is a backstop. */
const ROWS_READ = 50

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/** A stored text, read tolerantly: anything not of its shape is dropped. */
function sentTextOf(v: unknown): SentText | null {
  if (!isRecord(v) || typeof v.text !== "string") return null
  return { role: typeof v.role === "string" ? v.role : "", text: v.text, replaced: v.replaced === true, cut: v.cut === true }
}

/**
 * This environment's texts sent for `jobId`, oldest first. Empty when there are
 * none or this database does not have the table yet; throws on any other
 * database error (the route answers it as its own failure).
 */
export async function readSentTexts(jobId: string): Promise<StoredSentTexts[]> {
  const table = supabase.from("content_check_sent_texts" as "assets") as unknown as SentTextsRead
  const { data, error } = await table
    .select("check_id, created_at, texts")
    .eq("job_id", jobId)
    .eq("runtime_env", getRuntimeEnv())
    .order("created_at", { ascending: true })
    .limit(ROWS_READ)
  if (error) {
    if (isMissingTableError(error)) return []
    throw new Error(`Could not read the texts sent: ${error.message}`)
  }
  return (data ?? []).flatMap((raw) => {
    if (!isRecord(raw) || typeof raw.check_id !== "string") return []
    const texts = Array.isArray(raw.texts) ? raw.texts.map(sentTextOf).filter((t): t is SentText => t !== null) : []
    if (texts.length === 0) return []
    return [{ checkId: raw.check_id, createdAt: typeof raw.created_at === "string" ? raw.created_at : "", texts }]
  })
}
