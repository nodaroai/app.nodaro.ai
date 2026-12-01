// @reads backend/src/lib/stored-file-names/names-worker.ts
import { Worker } from "node:worker_threads"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { config } from "../config.js"
import { LEASE_SECONDS, type StoredFileNamePlace } from "./settings.js"

/**
 * Where the stored-file-names filler reads rows: ONE worker thread per
 * process, never the main thread every request shares. The worker calls the
 * database's `file_names_texts` itself and posts back each row's version and
 * names only (names-worker.ts), so a row's texts never reach this thread.
 *
 * A job has two clocks, one per phase:
 *
 *   - **Reading** (the database call, up to its whole answer): the worker's
 *     fetch has its own deadline (`NAMES_FETCH_TIMEOUT_MS`), answered as
 *     `NamesReadFailed`. Here a guard a little longer than that kills a worker
 *     that never answers at all. A worker killed while it still reads, for
 *     time or for memory, is `NamesReadFailed` too: a slow or failing
 *     database says nothing about a row's size.
 *   - **Extraction** (parse, then `namedFileTokens`), from the worker's
 *     "fetched" mark: past `NAMES_JOB_TIMEOUT_MS`, or past the heap limit
 *     (`NAMES_WORKER_LIMITS`), the job is killed with its worker:
 *     `NamesJobKilled("timeout" | "memory")`, which the filler records as too
 *     large. A worker that dies otherwise is `NamesJobKilled("crashed")`.
 *
 * A large row read in slices alternates the two: each call (a slice, and the
 * claim's renewal before every slice but the first) is reading, on its own
 * fetch deadline and its own guard (re-armed by the worker's "reading" mark);
 * each slice's extraction is extraction, and the extraction clock's time runs
 * across all of the row's slices. The pause between two slices is on neither
 * clock (a guard of its own: the pause and `NAMES_READ_GUARD_EXTRA_MS`; a
 * worker stopped there is a failed read).
 *
 * Rows read whole, together, can come back with one or more of them NOT READ
 * (the call's text ran out before it: 884's whole read stops each call under
 * 8 MiB of text). Such a row comes back as `{ rowId, notRead: true }` and the
 * job reads nothing more for it: the filler reads it next whole and alone (a
 * job of its own), and only a row that a call of its own cannot read either
 * is read in slices, once the filler has given its claim the one large-row
 * slot (`file_names_claim_large`), as for any large row.
 *
 * Jobs run one at a time. A killed worker is replaced on the next job. A
 * function missing from the database is `NamesReadUnavailable`.
 *
 * Loading (the pattern of ee/lib/editor-projects/heavy.ts, copied: core may
 * not import ee/): the compiled server starts `names-worker.js` beside this
 * file; run from source (tests, `tsx` dev) the worker is TypeScript, loaded
 * through tsx's loader resolved from here. The database's address and service
 * key go to the worker in `workerData`, and nothing logs them. An idle worker
 * is unref'd: it never keeps a process alive.
 */

export const NAMES_JOB_TIMEOUT_MS = 120_000
export const NAMES_FETCH_TIMEOUT_MS = 90_000
/** The read guard waits this much past the fetch deadline for the worker's own answer. */
const NAMES_READ_GUARD_EXTRA_MS = 15_000
/** How long a new worker may take to load before its job is given up. */
const NAMES_START_TIMEOUT_MS = 30_000
export const NAMES_WORKER_LIMITS = { maxOldGenerationSizeMb: 1024 } as const

/** An extraction killed past its time or memory limit, or a worker that died. */
export class NamesJobKilled extends Error {
  constructor(readonly why: "timeout" | "memory" | "crashed") {
    super(`stored-file-names job ${why}`)
    this.name = "NamesJobKilled"
  }
}

/** `file_names_texts` is not in the database yet (staging runs ahead of the migration). */
export class NamesReadUnavailable extends Error {
  constructor() {
    super("file_names_texts is not in the database yet")
    this.name = "NamesReadUnavailable"
  }
}

/** The read failed: the database answered an error, did not answer in time, or the worker died while it read. */
export class NamesReadFailed extends Error {
  /**
   * An HTTP status and a database error code at most (`http-500:57014`), or one of: `fetch-timeout`, `network`,
   * `bad-response`, `read-timeout`, `read-memory` (the worker stopped while it read or paused), `row-changed` (a sliced
   * row written between two slices, or its claim not renewed), `slice-loop` (its slices did not move forward),
   * `slice-one-row` / `slice-no-claim` (a sliced job without one row or its `queued_at`), `worker-error`, `failed`.
   */
  constructor(readonly reason: string) {
    super(`reading stored file names failed (${reason})`)
    this.name = "NamesReadFailed"
  }
}

/** A row read: its version and names. */
export interface NamesReadRow {
  rowId: string
  /** The row's version when it was read (`xmin`), for `file_names_record`'s guard. */
  version: string
  /** The names the row holds; null when the database answered it too large to read. */
  names: string[] | null
  tooLarge: boolean
}

/**
 * A row of a whole read that the call did not read (its text did not fit
 * what the call could still return). Nothing is known of its names yet: it is
 * read on its own, in slices, once its claim holds the one large-row slot.
 */
export interface NamesReadRowNotRead {
  rowId: string
  notRead: true
}

export type NamesRead = NamesReadRow | NamesReadRowNotRead

/** A row's claim, as its page answered it: the token its renewal names. */
export interface NamesClaim {
  /** The page's `queued_at`, exactly as it came (never through a Date: microseconds would be lost). */
  queuedAt: string
  /** The claim's attempts, this claim included (1 or more). */
  attempts: number
}

/**
 * How the rows are read: every row in one call (`sliced: false`, no claim: a
 * whole read never renews one), or ONE row held by the large claim, in slices
 * from the start, renewing that claim between two slices.
 */
export type NamesReadHow =
  | { readonly sliced: false }
  | {
      readonly sliced: true
      /** The row's claim (one, for its one row). */
      readonly claims: readonly NamesClaim[]
      /** The bytes of text per slice. */
      readonly sliceBytes: number
      /** The pause between two slices. */
      readonly pauseMs: number
    }

const isClaim = (c: NamesClaim | undefined): boolean =>
  c !== undefined && typeof c.queuedAt === "string" && c.queuedAt !== "" && Number.isSafeInteger(c.attempts) && c.attempts >= 1

/** Why `how` cannot read `rowIds`, or null. */
function refusal(rowIds: string[], how: NamesReadHow): string | null {
  if (!how.sliced) return null
  if (rowIds.length !== 1) return "a sliced read takes one row"
  if (!Array.isArray(how.claims) || how.claims.length !== rowIds.length) return "a sliced read takes its row's claim"
  // A claimed row has been claimed at least once: its attempts are 1 or more.
  if (!how.claims.every(isClaim)) return "each row's claim needs its queued_at and its attempts (1 or more)"
  if (!Number.isSafeInteger(how.sliceBytes) || how.sliceBytes < 1) return "a read needs a whole number of slice bytes"
  if (!Number.isSafeInteger(how.pauseMs) || how.pauseMs < 0) return "a read needs a pause of 0 or more"
  return null
}

/** A failure reason as it may cross the thread: words, a status and a code at most. */
const reasonOf = (failed: unknown): string => (typeof failed === "string" && /^[A-Za-z0-9:-]{1,64}$/.test(failed) ? failed : "failed")

const limits = {
  jobTimeoutMs: NAMES_JOB_TIMEOUT_MS as number,
  fetchTimeoutMs: NAMES_FETCH_TIMEOUT_MS as number,
  /** The read guard; null: the fetch deadline plus `NAMES_READ_GUARD_EXTRA_MS`. */
  readGuardMs: null as number | null,
  /** How long past its pause a worker may stay paused between two slices. */
  pauseGuardExtraMs: NAMES_READ_GUARD_EXTRA_MS as number,
  maxOldGenerationSizeMb: NAMES_WORKER_LIMITS.maxOldGenerationSizeMb as number,
  /** Test only: the source of the workers started from now on (eval'd), in place of `names-worker`. */
  workerSource: null as string | null,
  /** Test only: the database the workers started from now on call, in place of the configured one. */
  endpoint: null as { url: string; key: string } | null,
}

interface Running {
  worker: Worker
  ready: Promise<void>
}

let running: Running | null = null
let queue: Promise<unknown> = Promise.resolve()
let workersStarted = 0
let nextId = 0
const noop = () => undefined

/** Test hook: other limits until the returned function restores them (a worker already started keeps its source and endpoint). */
export function __setNamesThreadForTests(next: Partial<typeof limits>): () => void {
  const before = { ...limits }
  Object.assign(limits, next)
  return () => {
    Object.assign(limits, before)
  }
}

/** Test hook: how many workers this process has started. */
export function __namesWorkersStartedForTests(): number {
  return workersStarted
}

/** Test hook: ends the worker (the next job starts a new one, with the limits then set). */
export async function __restartNamesWorkerForTests(): Promise<void> {
  await stopNamesThread()
}

/** Ends the worker; a job it is running is answered as crashed. The next job starts a new one. */
export async function stopNamesThread(): Promise<void> {
  const r = running
  running = null
  if (r) await r.worker.terminate().catch(noop)
}

function workerSource(): { source: string | URL; eval: boolean } {
  const here = import.meta.url
  if (here.endsWith(".ts")) {
    const tsx = pathToFileURL(createRequire(here).resolve("tsx/esm/api")).href
    const entry = new URL("./names-worker.ts", here).href
    return { source: `import(${JSON.stringify(tsx)}).then(({ register }) => { register(); return import(${JSON.stringify(entry)}) })`, eval: true }
  }
  return { source: new URL("./names-worker.js", here), eval: false }
}

function start(): Running {
  const { source, eval: isEval } = limits.workerSource !== null ? { source: limits.workerSource, eval: true } : workerSource()
  const endpoint = limits.endpoint ?? { url: config.SUPABASE_URL, key: config.SUPABASE_SERVICE_ROLE_KEY }
  const worker = new Worker(source, {
    eval: isEval,
    workerData: { url: endpoint.url.replace(/\/+$/, ""), key: endpoint.key },
    resourceLimits: { maxOldGenerationSizeMb: limits.maxOldGenerationSizeMb },
  })
  workersStarted++
  // Always listened to: an unheard worker `error` would end the process.
  const forget = () => {
    if (running?.worker === worker) running = null
  }
  worker.on("error", forget)
  worker.on("exit", forget)
  const ready = new Promise<void>((resolve, reject) => {
    const onReady = (m: { ready?: unknown }) => {
      if (m?.ready !== true) return
      cleanup()
      resolve()
    }
    const onFail = () => {
      cleanup()
      reject(new NamesJobKilled("crashed"))
    }
    const timer = setTimeout(onFail, NAMES_START_TIMEOUT_MS)
    const cleanup = () => {
      clearTimeout(timer)
      worker.off("message", onReady)
      worker.off("error", onFail)
      worker.off("exit", onFail)
    }
    worker.on("message", onReady)
    worker.once("error", onFail)
    worker.once("exit", onFail)
  })
  ready.catch(noop)
  worker.unref()
  return { worker, ready }
}

interface Job {
  place: StoredFileNamePlace
  rowIds: string[]
  claims: NamesClaim[]
  maxTextBytes: number
  fetchTimeoutMs: number
  sliced: boolean
  sliceBytes: number
  leaseSeconds: number
  pauseMs: number
}

type WorkerMessage = { id?: number; fetched?: unknown; reading?: unknown; pausing?: unknown; rows?: unknown; unavailable?: unknown; failed?: unknown }

function dispatch(r: Running, job: Job): Promise<NamesRead[]> {
  const { worker } = r
  const id = ++nextId
  return new Promise((resolve, reject) => {
    let settled = false
    let killed = false
    let extracting = false
    /** Extraction time spent on this job's earlier slices, and when the current extraction began. */
    let extractedMs = 0
    let extractingSince = 0
    let timer: NodeJS.Timeout | undefined
    const readGuardMs = limits.readGuardMs ?? job.fetchTimeoutMs + NAMES_READ_GUARD_EXTRA_MS
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      worker.off("message", onMessage)
      worker.off("error", onError)
      worker.off("exit", onExit)
      worker.unref()
      fn()
    }
    // A killed job is answered only once its worker has stopped, so a new job never meets it still running.
    const kill = (why: NamesJobKilled["why"]) => {
      if (settled || killed) return
      // From here no answer counts, even one already on its way.
      killed = true
      const failure = why === "crashed" ? new NamesJobKilled("crashed") : extracting ? new NamesJobKilled(why) : new NamesReadFailed(`read-${why}`)
      if (running === r) running = null
      void worker.terminate().catch(noop).finally(() => settle(() => reject(failure)))
    }
    const onMessage = (m: WorkerMessage) => {
      if (m?.id !== id || killed || settled) return
      if (m.fetched === true) {
        if (extracting) return
        // A call's whole answer is in: from here the extraction's clock, whose time runs across the row's slices.
        extracting = true
        extractingSince = performance.now()
        clearTimeout(timer)
        timer = setTimeout(() => kill("timeout"), Math.max(0, limits.jobTimeoutMs - extractedMs))
        return
      }
      if (m.pausing === true || m.reading === true) {
        if (extracting) {
          extracting = false
          extractedMs += performance.now() - extractingSince
        }
        clearTimeout(timer)
        // The pause between two slices is on neither clock; each call after it is read on a guard of its own.
        timer = setTimeout(() => kill("timeout"), m.pausing === true ? job.pauseMs + limits.pauseGuardExtraMs : readGuardMs)
        return
      }
      if (Array.isArray(m.rows)) {
        const rows = (m.rows as Array<NamesReadRow & { notRead?: unknown }>).map((row): NamesRead =>
          row.notRead === true ? { rowId: row.rowId, notRead: true } : row)
        settle(() => resolve(rows))
      } else if (m.unavailable === true) settle(() => reject(new NamesReadUnavailable()))
      else settle(() => reject(new NamesReadFailed(reasonOf(m.failed))))
    }
    const onError = (err: { code?: unknown }) => kill(err?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "crashed")
    const onExit = () => kill("crashed")
    timer = setTimeout(() => kill("timeout"), readGuardMs)
    worker.on("message", onMessage)
    worker.once("error", onError)
    worker.once("exit", onExit)
    worker.ref()
    worker.postMessage({ id, ...job })
  })
}

async function runJob(job: Job): Promise<NamesRead[]> {
  if (!running) running = start()
  const r = running
  try {
    await r.ready
  } catch (err) {
    if (running === r) running = null
    await r.worker.terminate().catch(noop)
    throw err
  }
  return dispatch(r, job)
}

/**
 * The names `rowIds` of `place` hold, read through `file_names_texts` on the
 * names thread, with `maxTextBytes` as the database's cap on one row's text.
 * `how.sliced`: ONE row, held by the large claim (`how.claims`, its page's
 * `queuedAt` as the page answered it, and `attempts`), is read `sliceBytes`
 * of text at a time (its text is never held whole), pausing `pauseMs` between
 * two slices, then renewing that claim and reading the next slice back to
 * back. Otherwise every row is read in one call, and a row the call did not
 * read comes back `{ rowId, notRead: true }` (read on its own later, in
 * slices, once its claim holds the large slot). A row the database did not
 * return (gone, or never there) is left out. Throws `NamesReadUnavailable`,
 * `NamesReadFailed` (`row-changed` when a sliced row was written between two
 * slices or its claim was not renewed, `slice-loop` when its slices did not
 * move forward) or `NamesJobKilled`.
 */
export function readNamesInThread(
  place: StoredFileNamePlace,
  rowIds: string[],
  maxTextBytes: number,
  how: NamesReadHow,
): Promise<NamesRead[]> {
  if (rowIds.length === 0) return Promise.resolve([])
  const refused = refusal(rowIds, how)
  if (refused !== null) return Promise.reject(new Error(refused))
  const job = queue.then(() => runJob({
    place,
    rowIds: [...rowIds],
    claims: how.sliced ? how.claims.map((c) => ({ queuedAt: c.queuedAt, attempts: c.attempts })) : [],
    maxTextBytes,
    fetchTimeoutMs: limits.fetchTimeoutMs,
    sliced: how.sliced,
    sliceBytes: how.sliced ? how.sliceBytes : 0,
    leaseSeconds: LEASE_SECONDS,
    pauseMs: how.sliced ? how.pauseMs : 0,
  }))
  queue = job.then(noop, noop)
  return job
}
