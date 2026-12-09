/**
 * Which jobs had a request prepared with texts the content check answered in
 * place of their own (docs/design/content-check.md): the check's record of it
 * (`content_checks`, a request check recorded `rewritten`), the one fact every
 * process can read whichever process made the send.
 *
 * The record is asked only once this database may hold such a request
 * ({@link answeredTextsMayExist}): the save that first put a hook of any
 * environment sharing it in a mode that sends answered texts left a mark that
 * is never cleared (`CONTENT_CHECK_REPLACEMENTS_KEY`), read with the settings
 * every process keeps cached. Until then nothing here reads the record, in any
 * process, and every job reads, copies and sends as it always did. Once it is
 * set, the record is asked whatever checker this process has, or none.
 *
 *  - When a job is read ({@link jobsWithWordsWithheld}): a failed job's
 *    provider words and failure sentence may quote the request a supplier was
 *    sent, so for such a job a reader who is not an admin reads neither
 *    (`provider-words-readers.ts` `jobsFailureTextFor`, every read of a
 *    job's failure text that reaches such a reader).
 *    The job keeps them as they came. A record that cannot be read (an error,
 *    or no answer in time) withholds them too, for that read only: an unknown
 *    answer is never kept.
 *  - When a failed job's failure is copied where others read it
 *    ({@link jobsWithFailureCopyWithheld}: a run's state, {@link runCopyWithheld}
 *    in `node-executor.ts`; a conversation's graph, the recovery's run state,
 *    a pipeline's stage, a parent's failure, through `jobsFailureTextFor`):
 *    not for such a job, nor when the record cannot be read while the mark is
 *    known set. A process that has never read the mark copies each job's own
 *    text when the record cannot be read either.
 *  - When a routed job would go to the default provider with no route to ask
 *    ({@link jobRequestTextReplaced}, `alternate-route.ts`, `image-route.ts`):
 *    such a job is never sent with texts the check did not answer. Asked of
 *    the route's own checks; a record that cannot be read lets the send go,
 *    logged.
 *
 * A database without the record's table holds no record: nothing is
 * withheld, nothing refused.
 */
import type { ContentCheckSupplier } from "./content-check.js"
import { replacementsMark } from "./content-check-mark.js"

export { replacementsMark }

/**
 * Whether this database may hold a request sent with answered texts: the mark
 * is set, or this process has never been able to read it (`content-check-mark.ts`).
 */
export async function answeredTextsMayExist(): Promise<boolean> {
  return (await replacementsMark()) !== "unset"
}

/** What the record says of some jobs: those whose request went with answered texts, or "unknown" when it could not be read. */
type ReplacedTextJobs = ReadonlySet<string> | "unknown"

/**
 * The jobs among `jobIds` whose failure text a reader who is not an admin is
 * not shown in this read: those whose request went with answered texts, and
 * every one of them when the record could not be read.
 */
export async function jobsWithWordsWithheld(jobIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(jobIds)]
  if (ids.length === 0 || (await replacementsMark()) === "unset") return new Set()
  const answer = await readRecord(ids)
  if (answer !== "unknown") return new Set(ids.filter((id) => answer.has(id)))
  noteUnreadable(ids.length, "their failure text is withheld from this read")
  return new Set(ids)
}

/**
 * The jobs among `jobIds` whose failure text a copy others read (a run's
 * state, a conversation's graph, a pipeline's stage, a parent's failure) must
 * not carry: those whose request went with answered texts, and, when the
 * record cannot be read, every one of them while the mark is known set. A
 * process that has never read the mark (the settings unreadable since it
 * started) copies each job's own text, as before the check: a copy is kept
 * for good, and an outage must not rewrite it on a database where nothing was
 * ever answered (the read point still withholds from readers once the mark is
 * known).
 */
export async function jobsWithFailureCopyWithheld(jobIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(jobIds)]
  if (ids.length === 0) return new Set()
  const mark = await replacementsMark()
  if (mark === "unset") return new Set()
  const answer = await readRecord(ids)
  if (answer !== "unknown") return new Set(ids.filter((id) => answer.has(id)))
  if (mark === "unreadable") {
    noteUnreadable(ids.length, "neither the mark nor the record could be read; their own failure text is copied")
    return new Set()
  }
  noteUnreadable(ids.length, "their failure text is not copied")
  return new Set(ids)
}

/** Whether a run must not copy `jobId`'s failure text onto its state (see the module doc). */
export async function runCopyWithheld(jobId: string): Promise<boolean> {
  return (await jobsWithFailureCopyWithheld([jobId])).has(jobId)
}

/**
 * Whether `jobId`'s request was prepared with texts `supplier`'s check
 * answered, for a send about to go without a check of its own. A record that
 * cannot be read answers no (logged): the send goes on as it would.
 */
export async function jobRequestTextReplaced(jobId: string, supplier: ContentCheckSupplier): Promise<boolean> {
  if ((await replacementsMark()) === "unset") return false
  const answer = await readRecord([jobId], supplier)
  if (answer !== "unknown") return answer.has(jobId)
  noteUnreadable(1, "its send goes on as it would")
  return false
}

async function readRecord(ids: readonly string[], supplier?: ContentCheckSupplier): Promise<ReplacedTextJobs> {
  const { jobsWithRequestTextReplaced } = await import("./content-check-audit.js")
  return (await jobsWithRequestTextReplaced(ids, supplier)) ?? "unknown"
}

/** At most one line a minute, however many reads find the record unreadable. */
const UNREADABLE_LOG_EVERY_MS = 60_000
let unreadableLoggedAt = 0
let unreadableSince = 0

function noteUnreadable(jobs: number, effect: string): void {
  unreadableSince++
  const now = Date.now()
  if (now - unreadableLoggedAt < UNREADABLE_LOG_EVERY_MS) return
  console.warn(`[content-check] the check's record could not be read (${jobs} job(s); ${unreadableSince} such read(s) since the last line): ${effect}`)
  unreadableLoggedAt = now
  unreadableSince = 0
}

/** Test seam: the next unreadable record logs at once. */
export function _resetUnreadableLogForTests(): void {
  unreadableLoggedAt = 0
  unreadableSince = 0
}
