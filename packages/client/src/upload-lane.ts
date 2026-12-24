/**
 * The large-upload lane's client side (`POST /v1/uploads/large/*`): the file
 * goes from here straight to storage in parts, never through the API server.
 * `uploads.upload` and `uploads.uploadLarge` send a file this way when the
 * deployment's limits say so (resources/uploads.ts); everything here is
 * internal.
 *
 *   start    → `{ state: "open", token, partSize, partUrls, received }`, or
 *              `{ state: "completed", data }` when the key's file is stored;
 *   parts    → one `PUT` per part not yet `received`, `concurrency` at a time,
 *              each sliced from the file (never the whole file in memory);
 *   complete → the stored file.
 *
 * The rules that keep a file from being lost or stored twice:
 *
 * - **Sent with an `Idempotency-Key`** (`key`), a start sent again answers the
 *   same upload with the parts storage already holds, so a call made again
 *   with the same key and file sends only what is missing.
 * - **A part that keeps failing** leaves the upload open (the error carries the
 *   key: call again with it to resume) only when someone can resume it
 *   (`keepOpen`: the caller gave the key, or keeps it in a resume store) and
 *   the server resumes uploads. Otherwise it is aborted, as before: an open
 *   upload holds one of the account's open-upload slots until it expires.
 * - **The caller's abort** aborts the upload on the server (best-effort, held
 *   to {@link LANE_TIMING} `abortMs`) — unless complete was already sent.
 * - **Once complete is sent the upload is never aborted.** An answer lost on
 *   the way (a cut connection, a gateway, the SDK's own timer) or
 *   `409 upload_completing`, or `503 large_upload_busy` with a `Retry-After`
 *   (an earlier upload with the key still holds the file's place), is asked
 *   again (complete is safe to repeat: the
 *   server answers its first result) until the answer allowance
 *   (`uploadAnswerTimeoutMs`) has passed since the first loss; then the last
 *   error is thrown, with the key, and the parts are left for that call.
 */
import type { NodaroClientCore } from "./core.js"
import { LargeUploadBusyError, LargeUploadUnavailableError, NodaroError, UploadInProgressError } from "./errors.js"
import { UPLOAD_RECOVERY_TIMING, abortableSleep, answerLost, retryWait, withKey } from "./upload-key.js"
import { sendCountedBody, UploadClock } from "./upload-transport.js"
import { canReportUploadProgress } from "./xhr-transport.js"

/**
 * The lane's waits. Internal (not exported from the package), and read at
 * call time so a test can shorten them.
 */
export const LANE_TIMING = {
  /** Tries per part: the first, and two retries. */
  partAttempts: 3,
  /** The wait before each retry of a part (backoff). */
  partRetryWaitsMs: [1_000, 4_000] as readonly number[],
  /** The wait before complete (or start) is asked again after `409` when the server did not say. */
  busyWaitMs: 3_000,
  /** The wait before complete (or start) is asked again after an answer was lost. */
  unansweredWaitMs: 2_000,
  /** The most a start whose answer was lost is sent again in a row (with a key only). */
  startUnansweredTries: 3,
  /** The longest an abort is waited for. */
  abortMs: 10_000,
}

/** What one call sends through the lane. */
export interface LaneFile {
  readonly file: Blob
  readonly filename: string
  readonly mimeType: string
  /** The `Idempotency-Key`, when the start is sent with one. */
  readonly key: string | undefined
  readonly signal: AbortSignal | undefined
  readonly concurrency: number
  /** The file's bytes sent so far (parts storage already held count from the start), and its size. */
  readonly onProgress: ((sent: number, total: number) => void) | undefined
  /** Leave an interrupted upload open for a later call with the key (someone can resume it). */
  readonly keepOpen: boolean
  /** Told each step as it begins: `start` (nothing sent yet), `parts`, `complete` (sent: never aborted). */
  readonly onPhase?: (phase: LanePhase) => void
}

/** The step a lane upload is at. */
export type LanePhase = "start" | "parts" | "complete"

/** A part storage holds, as the start answers it. */
interface HeldPart {
  readonly partNumber: number
  readonly sizeBytes: number
}

/** `POST /v1/uploads/large/start`'s answer. A server older than resuming sends no `state`. */
interface StartAnswer<T> {
  readonly state?: "open" | "completed"
  readonly token?: string
  readonly partSize?: number
  readonly partUrls?: readonly string[]
  readonly received?: readonly HeldPart[]
  readonly data?: T
}

type Started<T> =
  | { readonly kind: "completed"; readonly data: T }
  | {
      readonly kind: "open"
      readonly token: string
      readonly partSize: number
      readonly partUrls: readonly string[]
      readonly received: ReadonlySet<number>
      /** The server keeps an interrupted upload for a start sent again with the key. */
      readonly resumable: boolean
    }

const isCompleting = (err: unknown): boolean => err instanceof NodaroError && err.status === 409 && err.code === "upload_completing"

/** A complete answered `503 large_upload_busy` with a `Retry-After`: an earlier upload with the key still holds the file's place. */
const isKeyBusy = (err: unknown): err is LargeUploadBusyError => err instanceof LargeUploadBusyError && err.retryAfterSec !== undefined

/** `err` with the call's key, when it has one. */
const keyed = (err: unknown, lane: LaneFile): unknown => (lane.key === undefined ? err : withKey(err, lane.key, lane.signal))

/** Send `lane.file` through the lane and return the stored file. */
export async function sendThroughLane<T>(client: NodaroClientCore, lane: LaneFile): Promise<T> {
  const total = lane.file.size
  lane.onPhase?.("start")
  const started = await start<T>(client, lane)
  if (started.kind === "completed") {
    lane.onProgress?.(total, total)
    return started.data
  }
  const { token } = started
  lane.onPhase?.("parts")
  try {
    await sendParts(client, lane, started.partSize, started.partUrls, started.received)
  } catch (err) {
    // The caller's abort, or an upload the server would not resume: give it up on the server.
    if (lane.signal?.aborted || !started.resumable) await abortUpload(client, token)
    throw keyed(err, lane)
  }
  lane.onPhase?.("complete")
  return complete<T>(client, lane, token)
}

/** The start, asked again while the key's upload is busy (or, with a key, when its answer was lost) within the answer allowance. */
async function start<T>(client: NodaroClientCore, lane: LaneFile): Promise<Started<T>> {
  const deadline = Date.now() + client.uploadAnswerTimeoutMs
  let unanswered = 0
  for (;;) {
    let answer: StartAnswer<T>
    try {
      answer = await client.request<StartAnswer<T>>("POST", "/v1/uploads/large/start", {
        body: { filename: lane.filename, mimeType: lane.mimeType, sizeBytes: lane.file.size },
        ...(lane.key !== undefined ? { headers: { "Idempotency-Key": lane.key } } : {}),
        ...(lane.signal ? { signal: lane.signal } : {}),
      })
    } catch (err) {
      if (lane.signal?.aborted) throw keyed(err, lane)
      // A server without the lane.
      if (err instanceof NodaroError && err.status === 404) throw keyed(new LargeUploadUnavailableError(undefined, 404), lane)
      const busy = err instanceof UploadInProgressError || isCompleting(err)
      // Without a key a start sent again would open a second upload: only a busy key is asked again.
      const lost = lane.key !== undefined && answerLost(err) && ++unanswered < LANE_TIMING.startUnansweredTries
      if (!busy && !lost) throw keyed(err, lane)
      if (busy) unanswered = 0
      const waitMs = err instanceof UploadInProgressError ? retryWait(err) : busy ? LANE_TIMING.busyWaitMs : LANE_TIMING.unansweredWaitMs
      if (Date.now() + waitMs > deadline) throw keyed(err, lane)
      await abortableSleep(waitMs, lane.signal)
      continue
    }
    return startedOf(answer, lane)
  }
}

function startedOf<T>(answer: StartAnswer<T>, lane: LaneFile): Started<T> {
  if (answer.state === "completed" && answer.data !== undefined) return { kind: "completed", data: answer.data }
  const { token, partSize, partUrls } = answer
  if (typeof token !== "string" || typeof partSize !== "number" || !(partSize > 0) || !Array.isArray(partUrls)) {
    throw keyed(new NodaroError("The upload could not be started: the server's answer is not one this SDK reads", "invalid_response", 200), lane)
  }
  const received = new Set((answer.received ?? []).map((p) => p.partNumber))
  return { kind: "open", token, partSize, partUrls, received, resumable: answer.state === "open" && lane.key !== undefined && lane.keepOpen }
}

/** Abort the upload on the server: best-effort, never under the caller's (possibly aborted) signal, held to `abortMs`. */
async function abortUpload(client: NodaroClientCore, token: string): Promise<void> {
  await client.request("POST", "/v1/uploads/large/abort", { body: { token }, timeoutMs: LANE_TIMING.abortMs }).catch(() => undefined)
}

/** The wait a `503 large_upload_busy` asks for, held to the same bounds as `409 upload_in_progress`'s. */
function keyBusyWait(err: LargeUploadBusyError): number {
  const timing = UPLOAD_RECOVERY_TIMING
  return Math.min(Math.max((err.retryAfterSec ?? 0) * 1000, timing.minWaitMs), timing.maxWaitMs)
}

/**
 * Complete, asked again while its answer is lost, the server is still
 * completing, or an earlier upload with the key still holds the file's place, within the answer allowance from the first such answer. Never
 * aborts: a refusal from the server is thrown as it is, anything else after
 * the allowance as the last error, each with the key.
 */
async function complete<T>(client: NodaroClientCore, lane: LaneFile, token: string): Promise<T> {
  const allowance = client.uploadAnswerTimeoutMs
  let deadline: number | undefined
  for (;;) {
    const remaining = deadline === undefined ? allowance : deadline - Date.now()
    try {
      // Complete reads the stored file's length and makes its poster before it answers: it gets the answer allowance.
      const res = await client.request<{ data: T }>("POST", "/v1/uploads/large/complete", {
        body: { token },
        timeoutMs: Math.max(1, remaining),
        ...(lane.signal ? { signal: lane.signal } : {}),
      })
      return res.data
    } catch (err) {
      // The caller's abort: complete was sent, so the upload is left to the server (nothing is aborted).
      if (lane.signal?.aborted) throw keyed(err, lane)
      const busy = isCompleting(err) || isKeyBusy(err)
      if (!busy && !answerLost(err)) throw keyed(err, lane)
      deadline ??= Date.now() + allowance
      const left = deadline - Date.now()
      const waitMs = isKeyBusy(err) ? keyBusyWait(err) : busy ? LANE_TIMING.busyWaitMs : LANE_TIMING.unansweredWaitMs
      if (left <= waitMs) throw keyed(err, lane)
      await abortableSleep(waitMs, lane.signal)
    }
  }
}

/**
 * PUT every part storage does not hold yet, `concurrency` at a time, each
 * tried up to `partAttempts` times with a wait between. Each part is EXACTLY
 * `partSize` bytes (the last one the remainder): its URL has that length
 * signed in, so storage refuses any other. Parts already held count as sent
 * from the start; progress is reported only when it grows.
 */
async function sendParts(
  client: NodaroClientCore,
  lane: LaneFile,
  partSize: number,
  partUrls: readonly string[],
  received: ReadonlySet<number>,
): Promise<void> {
  const { file, onProgress, signal } = lane
  const total = file.size
  const concurrency = Math.max(1, Math.floor(lane.concurrency))
  // The bytes each part on its way has sent, where the runtime can tell (a browser).
  const inFlight = onProgress && canReportUploadProgress() ? new Map<number, number>() : undefined
  const partBytes = (index: number) => Math.max(0, Math.min(partSize, total - index * partSize))
  const todo = partUrls.map((_, index) => index).filter((index) => !received.has(index + 1))
  let sent = partUrls.reduce((sum, _, index) => (received.has(index + 1) ? sum + partBytes(index) : sum), 0)
  let reported = 0
  let next = 0
  let failed: unknown
  const report = (): void => {
    let now = sent
    for (const bytes of inFlight?.values() ?? []) now += bytes
    if (now <= reported) return
    reported = now
    onProgress?.(now, total)
  }
  report()
  const worker = async (): Promise<void> => {
    while (failed === undefined && next < todo.length) {
      const index = todo[next++]!
      const begin = index * partSize
      const part = file.slice(begin, Math.min(begin + partSize, total))
      const onPartProgress = inFlight
        ? (loaded: number) => {
            inFlight.set(index, Math.min(loaded, part.size))
            report()
          }
        : undefined
      try {
        await putPart(client, partUrls[index]!, part, index + 1, signal, onPartProgress)
      } catch (err) {
        failed ??= err
        return
      } finally {
        inFlight?.delete(index)
      }
      sent += part.size
      report()
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, () => worker()))
  if (failed !== undefined) throw failed
}

async function putPart(
  client: NodaroClientCore,
  url: string,
  part: Blob,
  partNumber: number,
  signal: AbortSignal | undefined,
  onPartProgress?: (loaded: number) => void,
): Promise<void> {
  let lastStatus = 0
  const attempts = Math.max(1, LANE_TIMING.partAttempts)
  for (let attempt = 1; attempt <= attempts; attempt++) {
    signal?.throwIfAborted()
    const waitMs = attempt > 1 ? (LANE_TIMING.partRetryWaitsMs[attempt - 2] ?? LANE_TIMING.partRetryWaitsMs.at(-1) ?? 0) : 0
    if (waitMs > 0) await abortableSleep(waitMs, signal)
    try {
      // A try starts from nothing: what an earlier try sent must be sent again.
      onPartProgress?.(0)
      const res = await sendPart(client, url, part, signal, onPartProgress)
      if (res.ok) return
      lastStatus = res.status
      // A refusal (expired link, wrong signature) will not change on a retry.
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break
    } catch (err) {
      if (signal?.aborted) throw err
      lastStatus = 0
    }
  }
  throw new NodaroError(`Uploading part ${partNumber} failed${lastStatus ? ` (HTTP ${lastStatus})` : ""}`, "upload_part_failed", lastStatus)
}

/**
 * One try of a part: a `PUT` of its bytes to its signed storage address (no
 * API headers), timed as an upload whatever the client's `timeoutMs` is. A
 * stall aborts the try with an `AbortError` while `signal` is not aborted,
 * so {@link putPart} tries it again. Outside a browser the part goes whole:
 * its address has its exact length signed in.
 */
async function sendPart(
  client: NodaroClientCore,
  url: string,
  part: Blob,
  signal: AbortSignal | undefined,
  onPartProgress: ((loaded: number) => void) | undefined,
): Promise<Response> {
  const ac = new AbortController()
  const abort = () => ac.abort(signal?.reason)
  signal?.addEventListener("abort", abort, { once: true })
  if (signal?.aborted) abort()
  const clock = new UploadClock(() => ac.abort(), client.uploadStallTimeoutMs, client.uploadAnswerTimeoutMs)
  try {
    ac.signal.throwIfAborted()
    return await sendCountedBody(
      { url, method: "PUT", headers: {}, body: part, signal: ac.signal },
      {
        clock,
        fetch: client.fetch,
        // Read by bracket: the client keeps whether it was given a fetch private.
        ownFetch: client["fetchOverride"] === undefined,
        stream: false,
        answerMs: client.uploadAnswerTimeoutMs,
        ...(onPartProgress ? { onProgress: onPartProgress } : {}),
      },
    )
  } finally {
    clock.stop()
    signal?.removeEventListener("abort", abort)
  }
}
