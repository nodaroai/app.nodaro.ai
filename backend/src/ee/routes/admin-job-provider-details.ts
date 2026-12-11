import { supabase } from "../../lib/supabase.js"
import { ALTERNATE_ROUTE_DRAFT_MESSAGE, ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN } from "../../lib/alternate-route-request.js"
import { providerMetaShown } from "../../lib/provider-meta-shown.js"
import { withoutProviderNames } from "../../lib/provider-names.js"
import { jobRowProviderWords, jobRowWithoutProviderNames } from "../../lib/provider-words.js"
import { jobOutputShown, nonAdminJobInputData, redactPrivateJobData } from "../../lib/public-job-data.js"

/**
 * The admin Jobs page (admin-jobs.ts) where a deployment hides its provider
 * details (HIDE_PROVIDER_DETAILS, lib/provider-details.ts): what each of its
 * job reads serves, which Model filter values it applies, and how a text
 * search is paged. admin-jobs.ts asks the setting and calls these only where
 * it is on; off, nothing here runs and every answer is as before.
 */

/** Who served a job, how, and what it cost the platform (`display_cost` is derived from that cost). */
const HIDDEN_JOB_KEYS: ReadonlySet<string> = new Set([
  "provider",
  "provider_kind",
  "provider_task_id",
  "provider_call_started_at",
  "provider_cost",
  "display_cost",
  "credits_actual",
])

/**
 * The keys of a request or a result that tell how a run was made: the
 * provider's task, under either name (a run an alternate route made has none,
 * so its presence alone tells the route a job, or the job it continues, took,
 * and its form can tell the provider), and one provider's backup-model flag.
 * The job's owner is served the task as `providerTaskId`, to continue a result
 * with (lib/provider-meta-shown.ts); the admin page reads none of them.
 */
const HIDDEN_META_KEYS: ReadonlySet<string> = new Set(["providerTaskId", "kieTaskId", "fallbackUsed"])

/** A recovery note that is no code of its own: what an attempt said, in words that differ by provider and route. */
export const RECOVERY_NOTE_SHOWN = "attempt_not_finished"

/**
 * The recovery notes (`reconcile_last_error`) the default route writes, served
 * as they are: none tells the route a job took.
 */
const RECOVERY_NOTES_KEPT: ReadonlySet<string> = new Set([
  "exhausted",
  "upstream_failed",
  "delivery_failed",
  "reconcile_no_recovery",
  "requeued_for_resume",
  "requeued_to_finish_extend",
  "extend_held_past_budget",
  "dead_send_rerun",
  "seedance_edit_resubmit",
  "copilot_turn_settled",
])

/**
 * The notes only the routes' recovery writes (lib/reconcile/alternate-route.ts,
 * image-route.ts; a house model's, house-model.ts, shares one), each served as
 * the note the default route's recovery writes for the same end: a run still
 * waiting as an attempt that did not finish it, a run past its time as
 * exhausted, a refused or failed one as failed upstream, a claim with no task
 * to follow as one with nothing to recover.
 */
const RECOVERY_NOTE_TWINS: ReadonlyMap<string, string> = new Map([
  ["alternate_route_waiting", RECOVERY_NOTE_SHOWN],
  ["alternate_route_unread", "exhausted"],
  ["alternate_route_timed_out", "exhausted"],
  ["alternate_route_unfinished", "exhausted"],
  ["alternate_route_content_refused", "upstream_failed"],
  ["alternate_route_failed", "upstream_failed"],
  ["alternate_route_default_closed", "upstream_failed"],
  ["default_request_blocked", "upstream_failed"],
  ["claimed_without_reference", "reconcile_no_recovery"],
])

/** The metered settle sweep's notes (lib/reconcile/metered-sweep-attempts.ts), served without the words after their mark. */
const METERED_NOTE_MARKS = ["metered_settle_retry:billed", "metered_settle_retry"] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

/**
 * A recovery note as served there: one the default route writes, as it is;
 * one only a route writes, as its default twin; anything else (an attempt's
 * own words, a code this list does not know) as {@link RECOVERY_NOTE_SHOWN}.
 * So no note tells which route a job took, or that there is more than one.
 */
export function recoveryNoteShown(note: unknown): unknown {
  if (typeof note !== "string" || RECOVERY_NOTES_KEPT.has(note)) return note
  const twin = RECOVERY_NOTE_TWINS.get(note)
  if (twin !== undefined) return twin
  return METERED_NOTE_MARKS.find((mark) => note.startsWith(mark)) ?? RECOVERY_NOTE_SHOWN
}

/** A request or a result without the keys that tell how a run was made; the same value when it has none. */
function withoutRunMeta(value: unknown): unknown {
  if (!isRecord(value) || !Object.keys(value).some((key) => HIDDEN_META_KEYS.has(key))) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !HIDDEN_META_KEYS.has(key)))
}

/** A failure sentence without the one sentence that names the route. */
function failureShown(sentence: unknown): unknown {
  return typeof sentence === "string" && sentence.includes(ALTERNATE_ROUTE_DRAFT_MESSAGE)
    ? sentence.split(ALTERNATE_ROUTE_DRAFT_MESSAGE).join(ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN)
    : sentence
}

/** One key of a judged row as served. */
function valueShown(key: string, value: unknown): unknown {
  switch (key) {
    case "input_data":
      return isRecord(value) ? withoutRunMeta(providerMetaShown(nonAdminJobInputData(value))) : value
    case "output_data":
      return withoutRunMeta(jobOutputShown(value))
    case "reconcile_last_error":
      return recoveryNoteShown(value)
    case "error_message":
      return failureShown(value)
    default:
      return value
  }
}

/**
 * A job row as an admin reads it there: the keys above gone (deleted, not
 * nulled); `input_data` and `output_data` as the job's owner reads them
 * (redactPrivateJobData, nonAdminJobInputData, providerMetaShown and
 * jobOutputShown: no routing record, no served model, no key or failure
 * sentence that names the provider), then without the provider's task
 * (HIDDEN_META_KEYS); the failure text without provider names and the
 * provider's own words withheld, through the shapes every job read uses
 * (lib/provider-words.ts); the recovery note as `recoveryNoteShown` serves
 * it. Every other key as it came, in its place. A new object: the row is
 * never changed.
 */
export function adminJobRowShown<T extends object>(row: T): T {
  const judged = jobRowWithoutProviderNames(jobRowProviderWords(redactPrivateJobData(row), true)) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(judged)
      .filter(([key]) => !HIDDEN_JOB_KEYS.has(key))
      .map(([key, value]) => [key, valueShown(key, value)]),
  ) as T
}

/**
 * The Model filter's values applied there: a value that names a provider is
 * left out, as if it had not been sent. The filter matches the model fields of
 * a job's request (`resolvedModel`, else `provider`, `llmModel`, `model`:
 * admin_job_page, migration 575); a provider's name found there would tell
 * which jobs that provider served, which the page no longer shows. A model id
 * is kept as it came, one that holds a provider's name included
 * (lib/provider-names.ts leaves an id alone).
 */
export function modelFilterShown(models: readonly string[]): string[] {
  return models.filter((model) => withoutProviderNames(model) === model)
}

/** The request fields a text search matches besides a job's failure sentence (admin_job_page, migration 575). */
const REQUEST_TEXT_FIELDS = ["prompt", "userPrompt", "userInput", "text"] as const

/** Those fields of each job, read as text the way the search reads them. */
const REQUEST_TEXT_SELECT = ["id", ...REQUEST_TEXT_FIELDS.map((field) => `${field}:input_data->>${field}`)].join(", ")

/**
 * A text search's rows as the page may answer them there. The search matches a
 * job's failure sentence as STORED, provider names included, so a row found
 * only through a name the page no longer shows would tell the admin that the
 * name is in its sentence. Such a row is left out: a row stays when the search
 * is in its sentence as shown, or in the text of its request (read again, for
 * those rows only). The rows keep their order; none is changed. Throws when
 * that read fails.
 */
export async function searchRowsShown<T extends { id: string; error_message?: unknown }>(rows: readonly T[], q: string): Promise<T[]> {
  const needle = q.toLowerCase()
  const doubtful = new Set(rows.filter((row) => foundOnlyThroughHiddenNames(row.error_message, needle)).map((row) => row.id))
  if (doubtful.size === 0) return [...rows]
  const inRequest = await idsWhoseRequestHas([...doubtful], needle)
  return rows.filter((row) => !doubtful.has(row.id) || inRequest.has(row.id))
}

/** Whether the search is in a sentence as stored but not in the sentence as shown. */
function foundOnlyThroughHiddenNames(sentence: unknown, needle: string): boolean {
  if (typeof sentence !== "string") return false
  return sentence.toLowerCase().includes(needle) && !withoutProviderNames(sentence).toLowerCase().includes(needle)
}

/** Of `ids`, the jobs whose request text holds the search. */
async function idsWhoseRequestHas(ids: readonly string[], needle: string): Promise<Set<string>> {
  // Admin read of rows the page already found, the Trash included like the page itself.
  const { data, error } = await supabase.from("jobs").select(REQUEST_TEXT_SELECT).in("id", [...ids])
  if (error) throw new Error(`Could not read the searched jobs' request text: ${error.message}`)
  const rows = (data ?? []) as unknown as Array<Record<string, unknown>>
  const holding = rows.filter((row) =>
    REQUEST_TEXT_FIELDS.some((field) => {
      const text = row[field]
      return typeof text === "string" && text.toLowerCase().includes(needle)
    }),
  )
  return new Set(holding.map((row) => String(row.id)))
}

/** The most matches one search there reads from the database: a page past them is empty. */
export const SEARCH_SCAN_MAX_ROWS = 2_000
/** The most rows one read of that scan asks for: the largest page the list serves. */
const SEARCH_SCAN_BATCH_MAX = 200
/** The fewest rows a read after the first asks for, so a small page never walks the matches a few at a time. */
const SEARCH_SCAN_BATCH_MIN = 100

/** A page of the list as the database answered it. */
export interface ListedPage<T> {
  readonly rows: readonly T[]
  /** Before migration 575 the database applies no filter but status and user (admin-jobs.ts). */
  readonly filtersUnavailable: boolean
}

/**
 * One page of a text search there, cut from the rows the page may answer
 * (`searchRowsShown`), in the database's order. The database pages the
 * matches it found, those found only through a hidden name among them, so a
 * page cut by the database and filtered after would come out short, or empty
 * while a later one is not, and tell which rows the database found through a
 * name. Instead the matches are read from the first, in batches
 * (`read(offset, limit)`, the database's own page), and filtered, until the
 * rows kept reach the end of the page or the matches end; the page is then
 * cut from the rows kept. So a page holds exactly the rows that page of the
 * search as shown holds, whatever the hidden names matched. Past
 * {@link SEARCH_SCAN_MAX_ROWS} matches nothing more is read. A row read twice
 * (a job created between two reads moves the rest down) is kept once. Throws
 * when a read fails.
 */
export async function searchedPageShown<T extends { id: string; error_message?: unknown }>(
  read: (offset: number, limit: number) => Promise<ListedPage<T>>,
  offset: number,
  limit: number,
  q: string,
): Promise<ListedPage<T>> {
  const end = offset + limit
  let kept: readonly T[] = []
  let seen: ReadonlySet<string> = new Set()
  let scanned = 0
  while (kept.length < end && scanned < SEARCH_SCAN_MAX_ROWS) {
    const wanted = Math.max(end - kept.length, scanned === 0 ? 1 : SEARCH_SCAN_BATCH_MIN)
    const size = Math.min(SEARCH_SCAN_BATCH_MAX, SEARCH_SCAN_MAX_ROWS - scanned, wanted)
    const batch = await read(scanned, size)
    // Before migration 575 the database searched nothing: the page asked for, as before.
    if (batch.filtersUnavailable) return read(offset, limit)
    const fresh = batch.rows.filter((row) => !seen.has(row.id))
    seen = new Set([...seen, ...fresh.map((row) => row.id)])
    kept = [...kept, ...(await searchRowsShown(fresh, q))]
    scanned += batch.rows.length
    if (batch.rows.length < size) break
  }
  return { rows: kept.slice(offset, end), filtersUnavailable: false }
}
