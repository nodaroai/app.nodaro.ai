// @reads-none calls the database's REST endpoint and reads the answer; reads no file
import { parentPort, workerData } from "node:worker_threads"
import { namedFileTokens } from "../named-file-tokens.js"
import { isMissingFunctionError, isMissingTableError } from "../postgrest-errors.js"

/**
 * The names thread of the stored-file-names filler (started by
 * names-thread.ts). One job at a time: `{ id, place, rowIds, claims,
 * maxTextBytes, fetchTimeoutMs, sliced, sliceBytes, leaseSeconds, pauseMs }`
 * in (for a sliced job, `claims`: its one row's large claim, its page's
 * `queued_at` as it came and its `attempts`, which name the claim; the lease
 * to renew it for; the pause between two slices. A whole job uses none of
 * them). The thread calls `file_names_texts` itself, so a row's texts never
 * reach the API server's main thread.
 *
 * A job is read whole (`sliced` false: every row in one call, each row's
 * texts in one answer) or, for one large row, in slices: from offset 0, then
 * from each answer's `next_from` until it is null. Each slice's names are
 * taken as it arrives and only the running set of names is kept, so the
 * row's text is never held whole. A slice that answers the row too large ends
 * the row too large. A version that changes between slices (the row was
 * written meanwhile), a `next_from` that does not move forward or is missing,
 * or more calls than the text cap can need is a failed read, never too large.
 * A text is read whole by the database (a piece is never split across
 * slices), so a name never straddles two.
 *
 * A whole call can answer a row NOT READ (`texts` null, not too large,
 * `next_from` 0: the call's text ran out before it). Such a row comes back
 * `{ rowId, notRead: true }`, and this job reads nothing more for it. The
 * filler reads it next whole and alone (a job of its own); one that a call of
 * its own cannot read either costs what a large row costs to read in slices,
 * so it is read only as one, in a sliced job of its own, once the filler has
 * made its claim the one large claim (`file_names_claim_large`).
 *
 * Before each slice after the first, the worker pauses `pauseMs` (the pass's
 * pacing), then renews the row's claim and reads the slice back to back
 * (`file_names_renew_claim`, with the page's `queued_at` as it came and its
 * `attempts`, so only this claim is renewed), so a long read keeps the one
 * large-row claim every process shares for as long as it reads. A renewal
 * answered false (the row was written, recorded, released or claimed again
 * meanwhile, or its lease ran out) stops reading the row: `row-changed`,
 * nothing recorded.
 *
 * It posts back, in order:
 *
 *   - `{ id, fetched: true }` once a texts call's whole answer has arrived:
 *     from here the work is extraction, which the main thread times on its own
 *     clock; `{ id, pausing: true }` before a pause before a renewal (on
 *     neither clock); and `{ id, reading: true }` before each call after the
 *     job's first (the renewal, then the slice): from here the work is reading
 *     again, each call on a guard of its own;
 *   - exactly one of: `{ id, rows }`, each row's version and names only
 *     (`names: null` when the database answered it too large; a row it did not
 *     return is left out; `{ rowId, notRead: true }` for a row a whole call did
 *     not read); `{ id, unavailable: true }` when a function is not in the
 *     database yet; or `{ id, failed: <reason> }` for any other failure. A
 *     reason is an HTTP status and a database error code at most, or one of
 *     this file's words, never a message.
 *
 * Each call has its own fetch deadline, so a database that does not answer is
 * a failed read, never an extraction past its time. It logs nothing, and
 * neither the endpoint nor its key ever leaves this thread.
 */

interface Claim {
  queuedAt: string
  attempts: number
}

interface Job {
  id: number
  place: string
  rowIds: string[]
  /** A sliced job: its one row's claim. */
  claims: Claim[]
  maxTextBytes: number
  fetchTimeoutMs: number
  /** One row, read in slices from the start; otherwise every row in one call. */
  sliced: boolean
  /** Bytes of text per slice. */
  sliceBytes: number
  leaseSeconds: number
  /** The pause before a renewal. */
  pauseMs: number
}

interface TextsRow {
  row_id: string
  version: string
  /** Null when the row is too large, or (a whole call) not read. */
  texts: Array<string | null> | null
  too_large: boolean
  /** Where the next slice starts; null when the row is done; 0 on a row a whole call did not read. */
  next_from: number | null
}

type Names = { rowId: string; version: string; names: string[] | null; tooLarge: boolean }
type NotRead = { rowId: string; notRead: true }

/** The job ends here: what the main thread is told. */
class Stop {
  constructor(readonly message: { unavailable: true } | { failed: string }) {}
}
const failed = (reason: string) => new Stop({ failed: reason })

const port = parentPort
if (!port) throw new Error("names-worker.ts runs only as a worker thread")
const { url, key } = workerData as { url: string; key: string }

/** A database error code as PostgREST answers it (`PGRST202`, `42883`, `57014`), or null. */
function errorCode(body: string): string | null {
  try {
    const code = (JSON.parse(body) as { code?: unknown })?.code
    return typeof code === "string" && /^[A-Z0-9]{1,16}$/.test(code) ? code : null
  } catch {
    return null
  }
}

/** A `next_from` as JSON carries it: null, or a whole number of bytes (PostgREST may send a bigint as a string). */
function offset(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null
  const n = typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : value
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

/** A whole call's row that the call did not read: to be read on its own, in slices from 0. */
const isNotRead = (row: TextsRow) => row.texts === null && !row.too_large && row.next_from === 0

/**
 * The row as answered, or null when it is not the function's shape: a slice
 * must say where the next starts; a whole call's row is complete (`next_from`
 * null or left out), too large, or not read (texts null, `next_from` exactly 0).
 */
function asRow(value: unknown, sliced: boolean): TextsRow | null {
  const r = value as Partial<Record<keyof TextsRow, unknown>> | null
  if (typeof r !== "object" || r === null) return null
  if (sliced && !("next_from" in r)) return null
  if (typeof r.row_id !== "string" || typeof r.version !== "string" || typeof r.too_large !== "boolean") return null
  const next = offset(r.next_from)
  if (next === undefined) return null
  const row = { row_id: r.row_id, version: r.version, texts: r.texts as TextsRow["texts"], too_large: r.too_large, next_from: next }
  if (r.texts === null) {
    // Too large, or (a whole call only) not read: nothing else leaves texts out.
    if (r.too_large || (!sliced && isNotRead(row))) return row
    return null
  }
  if (!Array.isArray(r.texts) || !r.texts.every((t) => t === null || typeof t === "string")) return null
  // A whole call's row that was read is the whole row: a next offset would mean part of it.
  if (!sliced && next !== null) return null
  return row
}

/** One call of a database function, on the job's fetch deadline: its answer's text. Throws `Stop`. */
async function rpc(job: Job, fn: string, args: Record<string, unknown>): Promise<string> {
  let status: number
  let body: string
  try {
    const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(job.fetchTimeoutMs),
    })
    status = res.status
    body = await res.text()
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name
    throw failed(name === "TimeoutError" || name === "AbortError" ? "fetch-timeout" : "network")
  }
  if (status < 200 || status >= 300) {
    const code = errorCode(body)
    if (status === 404 || isMissingFunctionError({ code }) || isMissingTableError({ code })) throw new Stop({ unavailable: true })
    throw failed(code ? `http-${status}:${code}` : `http-${status}`)
  }
  return body
}

/** One call of `file_names_texts` for `rowIds`, whole or one slice: its rows. Throws `Stop`. */
async function call(job: Job, rowIds: string[], slice: { from: number; bytes: number } | null): Promise<TextsRow[]> {
  let body = await rpc(job, "file_names_texts", {
    p_place: job.place,
    p_row_ids: rowIds,
    p_max_text_bytes: job.maxTextBytes,
    ...(slice ? { p_from: slice.from, p_slice_bytes: slice.bytes } : {}),
  })
  port!.postMessage({ id: job.id, fetched: true })

  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw failed("bad-response")
  }
  body = ""
  const rows = Array.isArray(parsed) ? parsed.map((r) => asRow(r, slice !== null)) : null
  if (!rows || rows.some((r) => r === null)) throw failed("bad-response")
  return rows as TextsRow[]
}

/** The row's claim renewed for another lease: true, or false (written, recorded, released or claimed again meanwhile, or its lease ran out). Throws `Stop`. */
async function renew(job: Job, rowId: string, claim: Claim): Promise<boolean> {
  const body = await rpc(job, "file_names_renew_claim", {
    p_place: job.place, p_row_id: rowId, p_queued_at: claim.queuedAt, p_attempts: claim.attempts, p_lease_seconds: job.leaseSeconds,
  })
  let answer: unknown
  try {
    answer = JSON.parse(body)
  } catch {
    answer = undefined
  }
  if (typeof answer !== "boolean") throw failed("bad-response")
  return answer
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * One row, a slice at a time from 0, keeping only the names: its names, or
 * null when it is gone. Its claim is renewed before every slice but the
 * first. Throws `Stop`.
 */
async function sliceRow(job: Job, rowId: string, claim: Claim | undefined): Promise<Names | null> {
  const { id, sliceBytes } = job
  if (!claim || typeof claim.queuedAt !== "string" || claim.queuedAt === "") throw failed("slice-no-claim")
  // Every slice but the last returns at least `sliceBytes`, and the row is too large past the cap.
  const maxCalls = Math.ceil(job.maxTextBytes / sliceBytes) + 2
  const names = new Set<string>()
  let version: string | null = null
  let from = 0
  for (let calls = 1; ; calls++) {
    if (calls > maxCalls) throw failed("slice-loop")
    if (calls > 1) {
      // The pass's pacing, on neither clock; then the claim, kept for as long as the row is read.
      port!.postMessage({ id, pausing: true })
      if (job.pauseMs > 0) await pause(job.pauseMs)
      port!.postMessage({ id, reading: true })
      if (!(await renew(job, rowId, claim))) throw failed("row-changed")
      port!.postMessage({ id, reading: true })
    }
    const row = (await call(job, [rowId], { from, bytes: sliceBytes })).find((r) => r.row_id === rowId)
    // Gone since the last call: left out, as a whole read leaves it.
    if (!row) return null
    // Written since an earlier call: what was read is not one version of it.
    if (version !== null && row.version !== version) throw failed("row-changed")
    version = row.version
    if (row.too_large) return { rowId, version, names: null, tooLarge: true }
    for (const name of namedFileTokens(row.texts!)) names.add(name)
    if (row.next_from === null) return { rowId, version, names: [...names].sort(), tooLarge: false }
    if (row.next_from <= from) throw failed("slice-loop")
    from = row.next_from
  }
}

/** Every row of the job in one call, in `rowIds`' order; a row the call did not read comes back as such. Throws `Stop`. */
async function whole(job: Job): Promise<Array<Names | NotRead>> {
  const byId = new Map<string, TextsRow>()
  for (const row of await call(job, job.rowIds, null)) if (!byId.has(row.row_id)) byId.set(row.row_id, row)
  return job.rowIds.flatMap((rowId): Array<Names | NotRead> => {
    const row = byId.get(rowId)
    if (!row) return []
    if (isNotRead(row)) return [{ rowId, notRead: true }]
    return [{ rowId, version: row.version, names: row.too_large ? null : namedFileTokens(row.texts!), tooLarge: row.too_large }]
  })
}

/** The job's one large row, in slices. Throws `Stop`. */
async function sliced(job: Job): Promise<Names[]> {
  const rowId = job.rowIds[0]
  if (job.rowIds.length !== 1 || rowId === undefined) throw failed("slice-one-row")
  const names = await sliceRow(job, rowId, job.claims?.[0])
  return names ? [names] : []
}

port.on("message", (job: Job) => {
  const { id } = job
  ;(job.sliced ? sliced(job) : whole(job)).then(
    (rows) => port.postMessage({ id, rows }),
    (err: unknown) => port.postMessage({ id, ...(err instanceof Stop ? err.message : { failed: "worker-error" }) }),
  )
})

// Loaded: the main thread hands it a job only from here.
port.postMessage({ ready: true })
