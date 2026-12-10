/**
 * One check per request (docs/design/content-check.md, "The default
 * provider"): the requests this process prepared through a content check,
 * kept in memory so a later send of the SAME request to the default provider
 * (`kie`) is not checked again and goes with the texts it was prepared with.
 *
 * Written by every request check of the alternate route and of the default
 * provider that ran (a decision was recorded, nothing blocked), read only by
 * the default provider's send (`content-check-send.ts` `checkKieSend`):
 *
 *  - a resend of a request after a provider's timeout, the same request sent
 *    again in another shape (an edit resend, a sibling model), and a job run
 *    again in this process find the texts the first check answered, never a
 *    second answer;
 *  - a request the alternate route's check was asked about, which then goes
 *    to the default provider (a fallback, a step aside, a claim that did not
 *    land), is not checked a second time as the default provider's.
 *
 * What makes two sends the same request: the job, its texts — each of the
 * later send's texts is one the earlier check was asked about (it goes with
 * that check's answer) or one it answered (it already carries it) — and its
 * media: the later send carries no picture or video that check did not see,
 * by its address. A send whose media the earlier check never saw is a request
 * of its own, checked as one: prepared texts never ride on unchecked media.
 * (The alternate route's check reads the route's request, built from the same
 * prepared request and its addresses; a routed send whose media went in the
 * route's own copies is matched by nothing here, and checked again as the
 * default provider's.)
 *
 * And the mode: each request is kept with the mode its check ran in, and
 * reused only by a send whose own mode (the default provider's, never the
 * request hook's) it covers: `enforce` covers `enforce` and `record`, `record`
 * covers `record` only. A send in `record` never takes an answered text from
 * here (it goes with its own texts, as a record-mode check would send it); a
 * send in `enforce` that finds only a `record` check is checked as its own.
 *
 * Kept only while the default provider is checked at all (its mode not off:
 * nothing else reads it). Memory only, never stored: a send in another process
 * is checked as its own request (the stored answers it keeps are the route's
 * saved default request and the job's task, both sent as they are). Bounded:
 * at most {@link PREPARED_JOBS_KEPT} jobs, {@link PREPARED_PER_JOB} requests
 * each, {@link PREPARED_BYTES_KEPT} in all, for {@link PREPARED_TTL_MS}; every
 * write drops what has expired.
 */
import type { ContentCheckActiveMode, ContentCheckItem } from "./content-check.js"

/** Who prepared a request: the alternate route's check (its own request's shape), or a send's. */
export type PreparedBy = "route" | "send"

interface Prepared {
  readonly by: PreparedBy
  /** The mode the check ran in. */
  readonly mode: ContentCheckActiveMode
  /** Each text the check was asked about, and the text it goes out as. */
  readonly answers: ReadonlyMap<string, string>
  /** The texts it goes out as. */
  readonly sent: ReadonlySet<string>
  /** Every picture and video the check saw (`<kind> <address>`). */
  readonly media: ReadonlySet<string>
  readonly at: number
  /** What it holds, about (the {@link PREPARED_BYTES_KEPT} budget). */
  readonly bytes: number
}

/** How long a prepared request is kept: past the longest wait before a fallback or a resend. */
export const PREPARED_TTL_MS = 2 * 60 * 60_000
/** The most jobs kept (the oldest goes first). */
export const PREPARED_JOBS_KEPT = 2_000
/** The most requests kept per job (a job's segments each send their own). */
export const PREPARED_PER_JOB = 8
/** The most kept in all, about (texts and addresses at two bytes a character): the oldest jobs go first. */
export const PREPARED_BYTES_KEPT = 16 * 1024 * 1024
/** What one kept text or address costs beyond its characters, about. */
const ITEM_OVERHEAD_BYTES = 64

/** Each job's requests, newest first; the jobs in the order last written (the oldest first). */
const byJob = new Map<string, Prepared[]>()
let bytesKept = 0

const mediaKey = (item: Extract<ContentCheckItem, { kind: "image" | "video" }>): string => `${item.kind} ${item.url}`

const sizeOf = (strings: Iterable<string>): number => {
  let bytes = 0
  for (const s of strings) bytes += 2 * s.length + ITEM_OVERHEAD_BYTES
  return bytes
}

const sumBytes = (entries: readonly Prepared[]): number => entries.reduce((n, p) => n + p.bytes, 0)

function dropJob(jobId: string): void {
  const entries = byJob.get(jobId)
  if (!entries) return
  bytesKept -= sumBytes(entries)
  byJob.delete(jobId)
}

/**
 * Notes a request a check answered, in `mode`: its items as the check was
 * asked, and the texts it goes out with (one per text item, in order). Call
 * it only while the default provider is checked (its mode not off).
 */
export function notePreparedRequest(
  jobId: string,
  by: PreparedBy,
  mode: ContentCheckActiveMode,
  items: readonly ContentCheckItem[],
  sentTexts: readonly string[],
): void {
  const answers = new Map<string, string>()
  const media = new Set<string>()
  let t = 0
  for (const item of items) {
    if (item.kind === "text") {
      // A record-mode check never sends an answered text: kept as asked.
      answers.set(item.text, mode === "record" ? item.text : sentTexts[t] ?? item.text)
      t++
    } else media.add(mediaKey(item))
  }
  const bytes = sizeOf(answers.keys()) + sizeOf(answers.values()) + sizeOf(media)
  dropExpired()
  // A request larger than the whole budget is not kept (its sends are each checked).
  if (bytes > PREPARED_BYTES_KEPT) return
  const entry: Prepared = { by, mode, answers, sent: new Set(answers.values()), media, at: Date.now(), bytes }
  const before = byJob.get(jobId) ?? []
  const kept = [entry, ...before.filter((p) => !expired(p))].slice(0, PREPARED_PER_JOB)
  dropJob(jobId)
  byJob.set(jobId, kept)
  bytesKept += sumBytes(kept)
  while (byJob.size > PREPARED_JOBS_KEPT || bytesKept > PREPARED_BYTES_KEPT) dropJob(byJob.keys().next().value as string)
}

const expired = (p: Prepared): boolean => Date.now() - p.at > PREPARED_TTL_MS

/**
 * Drops every job whose newest request has expired. The jobs are in the order
 * last written and a job's newest request is its last write, so they are the
 * first ones: it stops at the first job still kept.
 */
function dropExpired(): void {
  for (const [jobId, entries] of byJob) {
    if (!expired(entries[0]!)) return
    dropJob(jobId)
  }
}

/** Whether a check run in `ran` covers a send in `want`: enforce covers both, record only record. */
export const checkModeCovers = (ran: ContentCheckActiveMode, want: ContentCheckActiveMode): boolean => ran === "enforce" || want === "record"
const covers = checkModeCovers

/**
 * The texts a send of `jobId` with `items`, in `mode` (the default provider's
 * own), goes with when this process already prepared that request in a mode
 * that covers it (one per text item, in order), else null: a request of its
 * own, to be checked. In `record` they are always the send's own texts.
 */
export function preparedTextsFor(jobId: string, items: readonly ContentCheckItem[], mode: ContentCheckActiveMode): string[] | null {
  const entries = byJob.get(jobId)
  if (!entries) return null
  const texts = items.flatMap((item) => (item.kind === "text" ? [item.text] : []))
  const media = items.flatMap((item) => (item.kind === "text" ? [] : [mediaKey(item)]))
  for (const entry of entries) {
    if (expired(entry) || !covers(entry.mode, mode)) continue
    if (!texts.every((text) => entry.answers.has(text) || entry.sent.has(text))) continue
    // Every picture and video the send carries was seen by that check, whoever asked it.
    if (!media.every((m) => entry.media.has(m))) continue
    // A send in record never takes an answered text.
    if (mode === "record") return texts
    return texts.map((text) => (entry.sent.has(text) ? text : entry.answers.get(text) ?? text))
  }
  return null
}

/** What the memo holds now (tests). */
export function _preparedRequestsHeldForTests(): { readonly jobs: number; readonly bytes: number } {
  return { jobs: byJob.size, bytes: bytesKept }
}

/** Test seam: forget every prepared request. */
export function _resetPreparedRequestsForTests(): void {
  byJob.clear()
  bytesKept = 0
}
