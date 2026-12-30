import type { NodaroClientCore } from "../core.js"
import {
  FileTooLargeError,
  IdempotencyKeyReusedError,
  LargeUploadUnavailableError,
  NodaroError,
  NotFoundError,
  UploadInProgressError,
} from "../errors.js"
import { uploadKindOf } from "../upload-kinds.js"
import { UPLOAD_KEY_PATTERN, answerLost, givenUploadKey, malformedKey, recoverUpload, uploadKeyFor, withKey } from "../upload-key.js"
import { sendThroughLane, type LanePhase } from "../upload-lane.js"
import { resumeIdOf, storeCall, type UploadResumeStore } from "../upload-resume.js"

/**
 * The most `POST /v1/upload` takes when the deployment does not say: 500 MB.
 *
 * @deprecated The limit is the deployment's, per kind of file: read it with
 * {@link UploadsResource.limits} (`direct.<kind>.maxBytes`). The SDK uses this
 * number only when the limits cannot be read (an older server, or a failed
 * request): {@link UploadsResource.uploadLarge} then sends a file of this size
 * or less through `POST /v1/upload`, and only a bigger one through the
 * large-upload lane.
 */
export const UPLOAD_MAX_BYTES = 500 * 1024 * 1024
/** How long `upload` and `uploadLarge` wait for the limits before sending without them. */
const LIMITS_WAIT_MS = 10_000
/** How long the limits are kept when the answer does not say (its `Cache-Control: max-age`). */
const LIMITS_DEFAULT_MAX_AGE_SEC = 300
/** The longest the limits are kept, whatever the answer says. */
const LIMITS_MAX_AGE_CAP_SEC = 3600
/**
 * How long a failed limits read is kept: uploads in that time go unchecked at
 * once instead of each asking (and waiting) again.
 */
const LIMITS_FAILURE_KEEP_SEC = 30
/** Parts sent at once on the large-upload lane, unless `uploadLarge` is told otherwise. */
const DEFAULT_PART_CONCURRENCY = 3

/** How much of a file has gone up: its bytes sent so far, and its size. */
export interface UploadProgress {
  /** The file's bytes sent so far. Never goes down; at `total`, every byte has been sent. */
  readonly loaded: number
  /** The file's size in bytes. */
  readonly total: number
}

/** Options of {@link UploadsResource.upload}. */
export interface UploadOptions {
  /**
   * Called as the file goes up. In a browser it follows the bytes as they are
   * sent (the request goes out with `XMLHttpRequest`, since `fetch` cannot
   * report upload progress, so a `fetch` given to the client is not called for
   * that request; it still makes the short `GET /v1/uploads/limits` before it). Where `XMLHttpRequest` is missing (Node), it is called once, after
   * the upload succeeded, or, for a file sent through the large-upload lane,
   * as each part is stored. Parts storage already held when an upload resumes
   * count as sent from the first call. The count never goes down. The upload
   * is timed the same with or without it: see {@link UploadsResource.upload}.
   *
   * `{ loaded: total, total }` is reported once. It means every byte was
   * sent, not that the upload was accepted: the server may still refuse the
   * file once it has arrived (a full storage, for example), and the call then
   * rejects. The upload has succeeded when the returned promise resolves.
   */
  readonly onProgress?: (progress: UploadProgress) => void
  /**
   * Cancels the upload: the request is aborted and the call rejects with the
   * signal's `reason`. On the large-upload lane the open upload is also
   * aborted on the server (best-effort, waited for at most 10 seconds), unless
   * `complete` was already sent: the file is then left to finish there, and
   * {@link UploadsResource.byKey} with the call's key finds it.
   */
  readonly signal?: AbortSignal
  /**
   * The `Idempotency-Key` to send the upload with: 8–200 characters of
   * letters, digits, `_`, `.`, `:` and `-` (a malformed one is refused with a
   * `TypeError` before anything is sent). Without it the SDK makes a new
   * random key for the call (on a page whose API is on another origin, only
   * when the deployment's upload limits were read: an older server may not
   * allow the header there, and the upload then goes without one, as before). Pass the key of an earlier call that failed
   * (`idempotencyKeyOf(err)`, or `err.idempotencyKey`) to send the same file
   * again: if the first call stored it, its file comes back and nothing is
   * stored twice. One key must only ever carry one file: when the file
   * changes (the user picks another), drop the key and let the SDK make a new
   * one. See {@link UploadsResource.upload}.
   */
  readonly idempotencyKey?: string
  /**
   * Opt-in: where to keep this upload's `Idempotency-Key` between page loads,
   * so that uploading the same file again (same name, size, last-modified time
   * and first and last 64 KiB) after a reload resumes it instead of starting
   * over: a large upload sends only the parts storage does not hold yet, and a
   * file already stored comes back without being sent. The key is saved before
   * the first byte is sent and cleared once the upload succeeds, is refused in
   * a way a retry cannot change, or is cancelled while its parts go up; it is
   * kept when the upload was interrupted, and when it is cancelled after
   * `complete` was sent or while its start was on its way. With a store that
   * holds the key (saved by this call, or loaded from it), an interrupted large upload stays open on the server, holding one of the
   * account's 12 open-upload places until it is finished or expires (7 hours).
   * An `idempotencyKey` passed here wins over a saved one. Only the key is
   * written: never a token, a signed address or a credential. A store call
   * that fails or does not answer within 2 seconds is passed over.
   * {@link webStorageResume} makes one over `sessionStorage` (prefer it: tabs
   * sharing a `localStorage` would share a file's key); without it the SDK
   * writes to no storage. A value without a name and a last-modified time (a
   * bare `Blob`), or a runtime without `crypto.subtle`, is not resumed.
   */
  readonly resume?: UploadResumeStore
}

/** Options of {@link UploadsResource.byKey}. */
export interface UploadByKeyOptions {
  /** Cancels the request: the call rejects with the signal's `reason`. */
  readonly signal?: AbortSignal
  /**
   * The size in bytes of the file you sent with the key. When the file stored
   * under the key was sent with another size, the call throws
   * `IdempotencyKeyReusedError` instead of returning that file: the key
   * carried a different one. A server older than this check ignores it.
   * Must be a positive whole number (a `TypeError` otherwise, nothing sent).
   */
  readonly sentBytes?: number
}

/** Options of {@link UploadsResource.uploadLarge}. */
export interface UploadLargeOptions {
  /** The name to store the file under; defaults to the file's own name, else `upload`. */
  readonly filename?: string
  /**
   * Called as the file goes up, with the bytes sent so far and the file's
   * size, across every part on the large lane. In a browser it follows the
   * bytes as they are sent (the requests carrying the file go out with
   * `XMLHttpRequest`, so a `fetch` given to the client is not called for
   * them); elsewhere it is called as parts finish, and once at the end for a
   * file sent through `POST /v1/upload`. The count never goes down (a part sent again
   * counts once it passes what was already reported), and the file's size is
   * reported once. Reaching the size means every byte was sent; the upload
   * has succeeded when the returned promise resolves.
   */
  readonly onProgress?: (sentBytes: number, totalBytes: number) => void
  /** Cancels the upload, as {@link UploadOptions.signal}. */
  readonly signal?: AbortSignal
  /** Parts sent at once on the large-upload lane (default 3). */
  readonly concurrency?: number
  /**
   * The `Idempotency-Key` to send the upload with, whichever route it takes,
   * as {@link UploadOptions.idempotencyKey}. On the large-upload lane, a call
   * made again with the key of an interrupted one (`idempotencyKeyOf(err)`)
   * and the same file resumes it: only the parts storage does not hold yet are
   * sent.
   */
  readonly idempotencyKey?: string
  /** Opt-in: resume after a page reload, as {@link UploadOptions.resume}. */
  readonly resume?: UploadResumeStore
}

/**
 * Result of a successful `POST /v1/upload`. Mirrors the route's `data` envelope
 * (`backend/src/routes/upload.ts`), the source of truth — keep in sync if that
 * response changes. The route also returns loosely-typed extracted `metadata`;
 * it is omitted here until a consumer needs a typed shape (add it shaped to
 * that need rather than inventing `Record<string, unknown>` surface now).
 */
export interface UploadResult {
  /** Public R2 URL of the stored asset (always present on success). */
  readonly url: string
  /** Storage row id; `null` when no asset row was written (e.g. unauthenticated). */
  readonly assetId: string | null
  /** Generated thumbnail URL (images/video); `null` for audio or on failure. */
  readonly thumbnailUrl: string | null
  /** Server-classified asset category (e.g. "image" | "video" | "audio"). */
  readonly category: string
  /** Display filename (server override or the original). */
  readonly filename: string
  /** Final MIME type after server normalization. */
  readonly mimeType: string
  /** Stored byte size. */
  readonly sizeBytes: number
  /** R2 object key. */
  readonly r2Key: string
  /**
   * An image stored by `POST /v1/upload`: the stored file's own pixel size
   * (EXIF orientation applied) with the address it describes, always `url`.
   * Absent for a video or audio file, an image whose size could not be read
   * and a large upload sent straight to storage. An answer that returns an
   * earlier upload (a retry with the same key, `byKey`) carries what the first
   * answer carried. An answer about that stored file: a `storedImage` written
   * into a workflow's node data is read by nothing.
   */
  readonly storedImage?: { readonly url: string; readonly width: number; readonly height: number }
}

/**
 * One kind's limit for `POST /v1/upload` ({@link UploadLimits.direct}).
 * Mirrors `GET /v1/uploads/limits` (`backend/src/routes/upload-limits.ts`).
 */
export interface UploadKindLimits {
  /** The largest file of this kind one request takes, in bytes. */
  readonly maxBytes: number
  /** The types `POST /v1/upload` takes as this kind (lowercase, no parameters). */
  readonly mimeTypes: readonly string[]
}

/** The large-upload lane's limits ({@link UploadLimits.large}). */
export interface LargeUploadLimits {
  /** Whether the lane is open on this deployment ({@link UploadsResource.uploadLarge} uses it only then). */
  readonly available: boolean
  /** The kinds of file the lane takes (`video`, `audio`). */
  readonly kinds: readonly string[]
  /** The largest file the lane takes, in bytes. */
  readonly maxBytes: number
  /** The longest file the lane takes, in seconds; its length must be readable. */
  readonly maxDurationSeconds: number
  /**
   * When the deployment has clients use the lane on their own: a file of a
   * lane kind larger than this, or than its kind's `direct` limit when that is
   * lower, goes through the lane ({@link UploadsResource.upload} does so).
   * Absent where it has not (and on a server older than the field):
   * `upload` then never uses the lane, and refuses a file over its direct
   * limit; only {@link UploadsResource.uploadLarge} sends one through it.
   */
  readonly thresholdBytes?: number
  /**
   * Where the parts go: the origin (scheme and host only) of every part's
   * address. A page with a strict Content-Security-Policy must allow it in
   * `connect-src` before it can send parts. Absent while the lane is closed,
   * and from a server older than the field.
   */
  readonly uploadOrigin?: string
}

/**
 * How the server reads a file's type ({@link UploadLimits.typeResolution}):
 * the declared type without parameters, lowercased; else its other spelling
 * (`aliases`); else, when the declared type says nothing (`uninformative`),
 * the name's extension (`extensions`). The kind is the `direct` entry that
 * lists the result.
 */
export interface UploadTypeResolution {
  /** Other spellings of the types `POST /v1/upload` takes, and the type each is read as. */
  readonly aliases: Readonly<Record<string, string>>
  /** Declared types that say nothing about the file: its name's extension decides. */
  readonly uninformative: readonly string[]
  /** A file name's extension (lowercase, no dot), and the type it is read as. */
  readonly extensions: Readonly<Record<string, string>>
}

/** What this deployment's uploads take (`GET /v1/uploads/limits`): see {@link UploadsResource.limits}. */
export interface UploadLimits {
  /**
   * `POST /v1/upload`, per kind: `image`, `audio`, `video` and `document`
   * today; a newer server may add a kind. A file of a kind not listed here is
   * not checked before it is sent.
   */
  readonly direct: Readonly<Record<string, UploadKindLimits | undefined>>
  /**
   * How the server reads a file's type, so its kind is read the same way here.
   * Absent on a server older than the field: the SDK then refuses a file
   * before sending only when its declared type is one a `direct` kind lists.
   */
  readonly typeResolution?: UploadTypeResolution
  /** The large-upload lane (`POST /v1/uploads/large/*`): the file goes straight to storage in parts. */
  readonly large: LargeUploadLimits
}

/** Options of {@link UploadsResource.limits}. */
export interface UploadLimitsOptions {
  /** Stops waiting: the call rejects with the signal's `reason` (a request other calls share goes on). */
  readonly signal?: AbortSignal
}

/**
 * A file's kind and that kind's direct limit, when the deployment's limits
 * name them. `certain` when the kind was read with the server's own tables
 * (or its declared type is one a kind lists): only then may the SDK refuse
 * the file before sending it.
 */
interface DirectCheck {
  readonly kind: string
  readonly limitBytes: number
  readonly certain: boolean
}

/** What one read of the limits came to. */
type LimitsOutcome =
  | { readonly kind: "limits"; readonly limits: UploadLimits }
  /** A server older than the route. */
  | { readonly kind: "missing" }
  /** A failed read (an error answer, no answer, an unreadable body). */
  | { readonly kind: "failed"; readonly error: unknown }

/**
 * The limits a client keeps, and its read on the way. One object per client
 * and every client made from it with `withWorkspace` (the limits are the
 * deployment's, the same in every workspace).
 */
interface LimitsState {
  kept?: { readonly outcome: LimitsOutcome; readonly expiresAt: number }
  inFlight?: Promise<LimitsOutcome>
}

/** The limits a check before sending uses, and whether they came from what was kept. */
interface LimitsForUpload {
  readonly limits: UploadLimits
  readonly kept: boolean
}

export class UploadsResource {
  constructor(private client: NodaroClientCore) {}

  /** Shared with the clients `withWorkspace` makes from this one (it sets it there). */
  private limitsState: LimitsState = {}

  /**
   * What this deployment's uploads take (`GET /v1/uploads/limits`): per kind
   * of file, the largest one `POST /v1/upload` takes in one request and the
   * types it takes as that kind (`direct`), how the server reads a file's
   * type (`typeResolution`), and the large-upload lane (`large`): whether it
   * is open, its kinds, its largest and its longest file. Use it to tell
   * people the limit before they pick a file.
   *
   * {@link upload} and {@link uploadLarge} read the same answer and refuse a
   * file over its kind's limit before sending a byte. The answer is kept for
   * as long as the server says it may be (`Cache-Control: max-age`, 5 minutes
   * today), per client and the clients `withWorkspace` makes from it; calls
   * made while it is being fetched share one request. A failed read (an error
   * answer, no answer within 10 seconds or the client's `timeoutMs` if
   * shorter, an unreadable body) is kept for 30 seconds: calls in that time
   * throw the same error without asking again.
   *
   * Throws `NotFoundError` on a server older than the route, and the SDK's
   * other typed errors on the usual statuses.
   */
  async limits(options: UploadLimitsOptions = {}): Promise<UploadLimits> {
    const { outcome } = await untilAborted(this.readLimits(false), options.signal)
    if (outcome.kind === "limits") return outcome.limits
    if (outcome.kind === "missing") throw new NotFoundError("This server does not publish its upload limits")
    throw outcome.error
  }

  /**
   * The kept outcome while fresh (unless `fresh`), else the read on its way,
   * else a new one. Never rejects, and never waits longer than the limits
   * read's own time (the smaller of the client's `timeoutMs` and
   * {@link LIMITS_WAIT_MS}), even with a `fetch` that ignores its abort.
   */
  private readLimits(fresh: boolean): Promise<{ readonly outcome: LimitsOutcome; readonly kept: boolean }> {
    const state = this.limitsState
    const kept = state.kept
    if (!fresh && kept && kept.expiresAt > Date.now()) return Promise.resolve({ outcome: kept.outcome, kept: true })
    let read = state.inFlight
    if (!read) {
      const waitMs = Math.min(this.client.timeoutMs, LIMITS_WAIT_MS)
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<LimitsOutcome & { readonly maxAgeSec?: number }>((resolve) => {
        timer = setTimeout(
          () => resolve({ kind: "failed", error: new NodaroError("The upload limits did not arrive in time", "timeout", 0) }),
          waitMs,
        )
      })
      const started: Promise<LimitsOutcome> = Promise.race([this.requestLimits(waitMs), late]).then((outcome) => {
        clearTimeout(timer)
        const keepSec =
          outcome.kind === "limits" ? (outcome.maxAgeSec ?? LIMITS_DEFAULT_MAX_AGE_SEC) : outcome.kind === "missing" ? LIMITS_DEFAULT_MAX_AGE_SEC : LIMITS_FAILURE_KEEP_SEC
        // A failed read never replaces limits that are still good: they are what is decided with.
        const good = state.kept?.outcome.kind === "limits" && state.kept.expiresAt > Date.now()
        if (!(outcome.kind === "failed" && good)) {
          state.kept = { outcome: withoutAge(outcome), expiresAt: Date.now() + keepSec * 1000 }
        }
        if (state.inFlight === started) state.inFlight = undefined
        return withoutAge(outcome)
      })
      state.inFlight = started
      read = started
    }
    return read.then((outcome) => ({ outcome, kept: false }))
  }

  /** One `GET /v1/uploads/limits`, as an outcome (never rejects). */
  private async requestLimits(timeoutMs: number): Promise<LimitsOutcome & { readonly maxAgeSec?: number }> {
    try {
      // Read by bracket: the transport that also hands back the answer's headers is the client's own.
      const answer = await this.client["send"]("GET", "/v1/uploads/limits", { timeoutMs }, async (res) => ({
        body: (await res.json()) as unknown,
        maxAgeSec: maxAgeOf(res.headers?.get?.("cache-control") ?? null),
      }))
      const limits = parseLimits(answer.body)
      if (!limits) return { kind: "failed", error: new NodaroError("The upload limits could not be read", "invalid_response", 200) }
      return { kind: "limits", limits, maxAgeSec: answer.maxAgeSec }
    } catch (err) {
      // A server older than the route: there are no limits to check against.
      if (err instanceof NotFoundError) return { kind: "missing" }
      return { kind: "failed", error: err }
    }
  }

  /**
   * The limits for a check before sending: undefined when they cannot be had
   * (an older server, a failed or slow read). Never fails but for the
   * caller's own abort. `fresh` reads them again, past what was kept.
   */
  private async limitsForUpload(signal: AbortSignal | undefined, fresh: boolean): Promise<LimitsForUpload | undefined> {
    const { outcome, kept } = await untilAborted(this.readLimits(fresh), signal)
    return outcome.kind === "limits" ? { limits: outcome.limits, kept } : undefined
  }

  /**
   * The limits and the file's check. Kept limits are read again once only
   * when they would have the SDK refuse the file (`refuses`): a limit the
   * server has raised since must not stop a file it now takes. A file they
   * would let through is never read again for, and a fresh read that fails
   * leaves the decision to the kept limits.
   */
  private async checkBeforeSending(
    type: string,
    name: string | undefined,
    signal: AbortSignal | undefined,
    refuses: (limits: UploadLimits, check: DirectCheck) => boolean,
  ): Promise<{ readonly limits?: UploadLimits; readonly check?: DirectCheck }> {
    const read = await this.limitsForUpload(signal, false)
    let limits = read?.limits
    let check = directCheckOf(limits, type, name)
    if (read?.kept && limits && check && refuses(limits, check)) {
      const fresh = await this.limitsForUpload(signal, true)
      if (fresh) {
        limits = fresh.limits
        check = directCheckOf(limits, type, name)
      }
    }
    return { ...(limits ? { limits } : {}), ...(check ? { check } : {}) }
  }

  /**
   * Upload one file (`POST /v1/upload`, multipart — the file rides the `file`
   * field). The SDK's `request` detects the `FormData` body and lets the
   * runtime set the multipart boundary. Returns the persisted asset's public
   * URL + storage metadata (unwraps the `{ data }` envelope). Throws
   * `StorageExceededError` (413) over the storage cap and the SDK's other typed
   * errors on the usual statuses.
   *
   * **Too large.** Before sending, it reads the deployment's limits
   * ({@link limits}, kept per client: one `GET /v1/uploads/limits` through the
   * client's `fetch`) and refuses a file over its kind's `direct` limit
   * without sending a byte: `FileTooLargeError` (a `StorageExceededError`
   * with `reason: "file_too_large"`), with `limitBytes`, `sizeBytes` and
   * `details: { limitBytes, sizeBytes, kind }`. Kept limits are read again
   * once before they refuse a file, so a limit the server has raised since
   * does not stop it. The kind is read as the server reads it, with the
   * server's own tables (`typeResolution`): the file's type, else (a type that
   * says nothing) its name's extension. From a server that does not send its
   * tables, only a file whose declared type a kind lists is refused here; the
   * server decides the rest. A file of a kind the limits do not name, or any
   * file when the limits cannot be read (an older server, a failed read, no
   * answer within 10 seconds or the client's `timeoutMs` if shorter; a failed
   * read is kept 30 seconds), is sent unchecked. The server's own refusal of
   * the file as too large (`400`) is thrown as the same error.
   *
   * **The large-upload lane, where the deployment says so.** Only when the
   * limits send `large.thresholdBytes`, name the file's kind, and the lane is
   * open and takes the kind (`large.available`, `large.kinds`), a file over the
   * threshold or over its kind's `direct` limit goes through the lane instead
   * (straight to storage in parts, as {@link uploadLarge} describes). Such a
   * file over the lane's own `large.maxBytes` is refused (`FileTooLargeError`
   * with that limit); one `POST /v1/upload` also takes goes there after all
   * when the server does not offer the lane (404, or `409
   * large_upload_unavailable`) or refuses its start for a passing reason
   * (`503 large_upload_busy`, `429 too_many_open_uploads` or `429
   * rate_limited`). On the lane it can also throw what
   * {@link uploadLarge} throws (`LargeUploadUnavailableError`,
   * `MediaTooLongError`, `IdempotencyKeyReusedError`, `UploadInProgressError`).
   * Without the threshold, or without the limits (an older server, a failed
   * read), `upload` never uses the lane, as before.
   *
   * `options.onProgress` reports the bytes sent as they go up (see
   * {@link UploadOptions}), and `options.signal` cancels the upload.
   *
   * **Timing.** The upload is cut only when its bytes stop moving for the
   * client's `uploadStallTimeoutMs` (60 s by default), never by how long it
   * has taken, and the server then has `uploadAnswerTimeoutMs` (5 minutes by
   * default) to answer. In a browser the request goes out with
   * `XMLHttpRequest` to count the bytes, with or without `onProgress`, so a
   * `fetch` given to the client is not called for it (only for the limits
   * read before it). Outside a browser it
   * goes through `fetch` with the body as a counted stream where the
   * runtime's own `fetch` takes one, and otherwise as it is (a `fetch` given
   * to the client included), under one total limit: `uploadAnswerTimeoutMs`
   * plus the body's size at 16 KB/s. A
   * client created with an explicit `timeoutMs` keeps that limit from the
   * start, as before.
   */
  async upload(file: File, options: UploadOptions = {}): Promise<UploadResult> {
    const { onProgress, ...rest } = options
    return this.send(file, file.name || "upload", {
      ...rest,
      unreadLimitsLane: false,
      ownName: true,
      ...(onProgress ? { onProgress: (loaded: number, total: number) => onProgress({ loaded, total }) } : {}),
    })
  }

  private async uploadMultipart(
    file: Blob,
    filename: string | undefined,
    signal: AbortSignal | undefined,
    onUploadProgress: ((loaded: number, total: number) => void) | undefined,
    check: DirectCheck | undefined,
    key: string | undefined,
  ): Promise<UploadResult> {
    const form = new FormData()
    if (filename !== undefined) form.append("file", file, filename)
    else form.append("file", file)
    try {
      const res = await this.client.request<{ data: UploadResult }>("POST", "/v1/upload", {
        body: form,
        ...(key !== undefined ? { headers: { "Idempotency-Key": key } } : {}),
        ...(signal ? { signal } : {}),
        ...(onUploadProgress ? { onUploadProgress } : {}),
      })
      return res.data
    } catch (err) {
      // Sent without a key (see uploadKeyFor): as before, nothing to ask.
      if (key === undefined) throw refusedAsTooLarge(err, file.size, check) ?? err
      // The caller's own abort: nothing is asked.
      if (signal?.aborted) throw withKey(err, key, signal)
      // The first upload with this key is still running: the body is not sent again.
      if (err instanceof UploadInProgressError) return await this.recover(key, err, signal, file.size)
      if (answerLost(err)) return await this.recover(key, err, signal, file.size)
      throw withKey(refusedAsTooLarge(err, file.size, check) ?? err, key, signal)
    }
  }

  /**
   * What became of an upload sent with this `Idempotency-Key`
   * (`GET /v1/uploads/by-key/:key`), without sending the file again: its
   * result (the same as {@link upload}'s) when the file is stored, `null`
   * when no file is stored under the key (it was never received, was
   * refused or failed, or is no longer available: send it again, with the
   * same key), and `null` too from a server without the route. Throws
   * `IdempotencyKeyReusedError` (422) when `options.sentBytes` is given and
   * the file stored under the key was sent with another size,
   * `UploadInProgressError` (409, with `retryAfterSec`) while the first
   * upload is still running, a `TypeError` for a malformed key (nothing is
   * sent), and the SDK's other typed errors on the usual statuses. Only the
   * caller's own keys are read: another account's key reads as `null`.
   *
   * {@link upload} asks this itself when its own answer is lost; call it to
   * look up an upload a page reload or a crash interrupted.
   */
  async byKey(key: string, options: UploadByKeyOptions = {}): Promise<UploadResult | null> {
    if (!UPLOAD_KEY_PATTERN.test(key)) throw malformedKey()
    const { sentBytes } = options
    if (sentBytes !== undefined && !(Number.isSafeInteger(sentBytes) && sentBytes > 0)) {
      throw new TypeError("sentBytes must be a positive whole number of bytes")
    }
    return this.readByKey(key, options.signal, undefined, sentBytes)
  }

  /**
   * Recovers an upload whose answer was lost, or that was answered 409, by
   * asking {@link byKey} ({@link recoverUpload}) with the size of the file this
   * call sent, so a key that carried another file never returns that one.
   */
  private recover(key: string, original: unknown, signal: AbortSignal | undefined, sentBytes: number): Promise<UploadResult> {
    const size = sentBytes > 0 ? sentBytes : undefined
    return recoverUpload(key, original, signal, (timeoutMs) => this.readByKey(key, signal, Math.min(this.client.timeoutMs, timeoutMs), size))
  }

  private async readByKey(
    key: string,
    signal: AbortSignal | undefined,
    timeoutMs: number | undefined,
    sentBytes: number | undefined,
  ): Promise<UploadResult | null> {
    try {
      const res = await this.client.request<{ data?: UploadResult } | undefined>("GET", `/v1/uploads/by-key/${encodeURIComponent(key)}`, {
        ...(sentBytes !== undefined ? { query: { sentBytes } } : {}),
        ...(signal ? { signal } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      })
      return res?.data ?? null
    } catch (err) {
      // 404: nothing stored under the key, or (also 405) a server without the route.
      if (err instanceof NotFoundError || (err instanceof NodaroError && err.status === 405)) return null
      throw err
    }
  }

  /**
   * Upload a file of any size, choosing the lane by the deployment's limits
   * ({@link limits}, read once and kept per client):
   *
   * - **At or under its kind's `direct` limit:** exactly {@link upload}
   *   (`POST /v1/upload`), with everything it does on the server (faststart,
   *   HEIC conversion, upload policies, thumbnails). The large-upload lane is
   *   never touched.
   * - **Over it, a kind the lane takes (`large.kinds`: video, audio) while the
   *   lane is open (`large.available`):** the bytes go straight from here to
   *   the platform's object storage in parts (`POST /v1/uploads/large/start` →
   *   one `PUT` per part → `POST /v1/uploads/large/complete`), never through
   *   the API server, up to `large.maxBytes`. What limits such a file is
   *   length: one longer than `large.maxDurationSeconds` (30 minutes) is
   *   refused once it has arrived, with `MediaTooLongError` (the stored copy is
   *   removed and nothing counts against storage).
   * - **Otherwise** (an image or document over its limit, the lane closed, a
   *   file over the lane's own limit): refused before a byte is sent, with
   *   `FileTooLargeError` as {@link upload} does (a file whose kind was read
   *   without the server's own tables goes to `POST /v1/upload` instead, and
   *   the server decides). The lane checks a file's length only once it has
   *   arrived.
   *
   * A file of a kind the lane takes also goes through it when it is over
   * `large.thresholdBytes`, if the deployment sends one (as {@link upload}).
   *
   * When the limits cannot be read (an older server, a failed request) or do
   * not name the file's kind, the choice is by {@link UPLOAD_MAX_BYTES} (500
   * MB): that size or less through `POST /v1/upload`, a bigger file through
   * the lane.
   *
   * Returns the same result as {@link upload}. Parts are sent `concurrency` at
   * a time (default 3), each sliced from the file as it goes (the file is
   * never read whole); a part that fails is tried twice more, after 1 and then
   * 4 seconds, before the upload fails. `onProgress(sentBytes, totalBytes)` follows the bytes as they
   * go up in a browser, across every part, and is called as parts finish
   * elsewhere (once at the end on the small path); see
   * {@link UploadLargeOptions.onProgress}.
   *
   * **Sent again, resumed.** The lane's start is sent with the call's
   * `Idempotency-Key` (the caller's, the `resume` store's, or a new one), so
   * the server can answer a start sent again with the same key and file with
   * the same open upload and the parts it already holds, or with the stored
   * file once it is complete. A part that keeps failing leaves the upload open
   * when it can be resumed (an `idempotencyKey` you passed, or a `resume`
   * store): the error carries the key (`idempotencyKeyOf(err)`), and the same
   * call made again with it sends only the missing parts. An open upload holds
   * one of the account's 12 open-upload places until it expires (7 hours), so
   * with a key the SDK made itself and no store it is aborted instead. While another
   * call with the key is starting or completing (`409`), the start is asked
   * again within `uploadAnswerTimeoutMs`. A server older than that answer
   * (no `state` in it) cannot resume: there, as before, a part that keeps
   * failing aborts the upload on the server (best-effort).
   *
   * **Never aborted once `complete` is sent.** An answer to `complete` that
   * is lost (a dropped connection, a gateway error, the SDK's own timer) or a
   * `409 upload_completing` is asked again (the server answers a repeated
   * `complete` with its first result) until `uploadAnswerTimeoutMs` has
   * passed since the first such answer, so at most twice that from the first
   * send. Then the last error is thrown, with the key: the parts stay stored,
   * and a later call with the key, or {@link byKey}, finds the file. A
   * refusal from `complete` (too long, a full storage) is thrown as it is.
   * Aborting `signal` before `complete` aborts the upload on the server
   * (best-effort, at most 10 seconds); after it, nothing is aborted.
   *
   * Sent to the lane without the limits, a file on a deployment without the
   * lane — one that checks every upload's bytes (409
   * `large_upload_unavailable`), or an older server (404) — throws
   * `LargeUploadUnavailableError`: `POST /v1/upload` would refuse it anyway. Throws `StorageExceededError` (413) when the file does not fit in
   * the account's storage, and the SDK's other typed errors on the usual
   * statuses.
   *
   * In a browser, storage must allow cross-origin `PUT` from the page's origin
   * for the large lane (the platform's own deployments do).
   *
   * **Timing.** A file sent through `POST /v1/upload` is timed as {@link upload}. On the
   * large lane every request that carries the file's bytes follows the same
   * rule: each part is cut only when its bytes stop moving for
   * `uploadStallTimeoutMs` (and is then tried again), and storage has
   * `uploadAnswerTimeoutMs` to answer once its last byte is sent. Outside a
   * browser a part goes whole (its address has its exact length signed in),
   * so it is held to the total limit of an uncounted body (the answer
   * allowance plus its size at 16 KB/s). `start` is an ordinary request
   * under the client's `timeoutMs`, and `complete`, which processes the
   * stored file, gets `uploadAnswerTimeoutMs`.
   */
  async uploadLarge(file: Blob & { readonly name?: string }, options: UploadLargeOptions = {}): Promise<UploadResult> {
    const filename = options.filename ?? (file.name && file.name.length > 0 ? file.name : "upload")
    const { onProgress, filename: _, ...rest } = options
    return this.send(file, filename, {
      ...rest,
      // Without the limits, the lane for a file over what `POST /v1/upload` takes.
      unreadLimitsLane: true,
      ...(onProgress ? { onProgress } : {}),
    })
  }

  /**
   * The engine of {@link upload} and {@link uploadLarge}: the route by the
   * limits (see {@link routeOf}), the key (the caller's, the resume store's,
   * or a new one), then the file through `POST /v1/upload` or the lane.
   */
  private async send(file: Blob, filename: string, opts: SendOptions): Promise<UploadResult> {
    const { signal, resume } = opts
    const given = givenUploadKey(opts.idempotencyKey)
    const large = opts.unreadLimitsLane
    const { limits, check } = await this.checkBeforeSending(file.type, filename, signal, (l, c) => routeOf(file.size, l, c, large).kind === "refuse")
    const route = routeOf(file.size, limits, check, large)
    if (route.kind === "refuse") throw fileTooLarge(route.kindName, file.size, route.limitBytes)

    const resumeId = resume ? await resumeIdOf(file, signal) : undefined
    const store = resume && resumeId !== undefined ? { resume, id: resumeId } : undefined
    const saved = store && given === undefined ? await storeCall(() => store.resume.load(store.id), signal) : undefined
    const savedKey = typeof saved === "string" && UPLOAD_KEY_PATTERN.test(saved) ? saved : undefined
    const keyOf = (): string | undefined => given ?? uploadKeyFor(undefined, this.client.baseUrl, limits !== undefined)
    /** Whether the caller was already shown the whole file as sent. */
    let shownWhole = false
    const report = opts.onProgress
    const onProgress = neverDown(
      report &&
        ((sent: number, total: number) => {
          if (sent >= total) shownWhole = true
          report(sent, total)
        }),
    )
    /** The last try's route step it failed at (`direct`: `POST /v1/upload`, chosen or fallen back to). */
    let failedAt: LanePhase | "direct" | undefined
    const attempt = async (key: string | undefined): Promise<UploadResult> => {
      // An interrupted large upload stays open (holding one of the account's open-upload slots) only when someone
      // can resume it: the caller, with its own key, or a later call, through a store the key really reached
      // (saved now, or the key it was loaded from).
      let kept = false
      if (store && key !== undefined) {
        const saveAnswered = await storeCall(async () => {
          await store.resume.save(store.id, key)
          return true
        }, signal)
        kept = saveAnswered === true || key === savedKey
      }
      const keepOpen = given !== undefined || kept
      const sent: { phase: LanePhase | "direct" | undefined } = { phase: undefined }
      try {
        const result = await this.sendRoute(route, file, filename, { ...opts, onProgress }, check, key, keepOpen, sent)
        if (store) await storeCall(() => store.resume.clear(store.id))
        return result
      } catch (err) {
        failedAt = sent.phase
        const phase = sent.phase === "direct" ? undefined : sent.phase
        // Raced with the signal: a cancel's rejection never waits for the store.
        if (store && !(key !== undefined && keepsKey(err, signal, phase))) await storeCall(() => store.resume.clear(store.id), signal)
        throw err
      }
    }
    if (savedKey === undefined) return attempt(keyOf())
    try {
      return await attempt(savedKey)
    } catch (err) {
      // A saved key already used for another file (the store kept it past its upload): once more, with a new
      // key, only when nothing of the file went out under it on the lane (its start refused it) and the caller
      // was not already shown the whole file as sent (progress never sits at 100 % while the file goes again).
      const nothingSent = failedAt === "direct" || failedAt === "start"
      if (err instanceof IdempotencyKeyReusedError && nothingSent && !shownWhole && !signal?.aborted) return attempt(keyOf())
      throw err
    }
  }

  /** The file down its route; a lane chosen by the threshold that this deployment turns out not to offer falls back to `POST /v1/upload`. */
  private async sendRoute(
    route: Route,
    file: Blob,
    filename: string,
    opts: SendOptions,
    check: DirectCheck | undefined,
    key: string | undefined,
    keepOpen: boolean,
    sent: { phase: LanePhase | "direct" | undefined },
  ): Promise<UploadResult> {
    if (route.kind !== "lane") {
      sent.phase = "direct"
      return this.sendDirect(file, filename, opts, check, key)
    }
    try {
      return await this.sendLane(file, filename, opts, key, keepOpen, (phase) => {
        sent.phase = phase
      })
    } catch (err) {
      // Nothing was sent yet, and POST /v1/upload takes the file: it goes there instead, when the lane is not
      // offered or refused this start for a passing reason (busy, too many open uploads, too many starts).
      if (route.directTakes && sent.phase === "start" && laneRefusedStart(err) && !opts.signal?.aborted) {
        sent.phase = "direct"
        return this.sendDirect(file, filename, opts, check, key)
      }
      throw err
    }
  }

  private async sendDirect(
    file: Blob,
    filename: string,
    opts: SendOptions,
    check: DirectCheck | undefined,
    key: string | undefined,
  ): Promise<UploadResult> {
    const { onProgress, signal } = opts
    // `upload` sends the file under its own name, as before.
    const name = opts.ownName ? undefined : filename
    if (!onProgress) return this.uploadMultipart(file, name, signal, undefined, check, key)
    const progress = fileProgress(file.size, (sent) => onProgress(sent, file.size))
    const result = await this.uploadMultipart(file, name, signal, progress.body, check, key)
    progress.done()
    return result
  }

  private sendLane(
    file: Blob,
    filename: string,
    opts: SendOptions,
    key: string | undefined,
    keepOpen: boolean,
    onPhase: (phase: LanePhase) => void,
  ): Promise<UploadResult> {
    const { onProgress, signal } = opts
    return sendThroughLane<UploadResult>(this.client, {
      file,
      filename,
      mimeType: file.type || "application/octet-stream",
      key,
      signal,
      concurrency: partConcurrency(opts.concurrency),
      onProgress,
      keepOpen,
      onPhase,
    })
  }

  /**
   * Copy a picture from a web address into your storage
   * (`POST /v1/media/import-url`, body `{ url }`). The platform fetches it
   * (http(s) only, never a private address, up to 20 MB), keeps it only if it
   * decodes as an image (JPEG, PNG, WebP, GIF; HEIC/HEIF and AVIF are
   * converted to JPEG or PNG), and stores it as an upload of yours, so its address serves
   * the pixels to the browser (a canvas can read it). Returns the stored
   * picture (unwraps the `{ data }` envelope).
   *
   * Throws `StorageExceededError` on a 413, its `reason` telling the two
   * apart: `storage_limit_exceeded` is a full storage (the quota is in
   * `details` — `usedBytes`, `quotaBytes`, `remainingBytes`, `tier`), and
   * `file_too_large` a picture over 20 MB. Throws a `NodaroError` with `code`
   * `validation_error` (400: not an http(s) address, or not an image) or
   * `fetch_failed` (422: the address could not be reached or answered with an
   * error).
   *
   * An import of a link runs the platform's content rights check: pass the
   * `confirmationId` from `contentRights.confirm({ url })` when the deployment
   * requires one (`403 rights_confirmation_required` otherwise). A site an
   * administrator disabled answers `403 import_source_disabled`, and a
   * deployment that turned link imports off answers `403 link_imports_disabled`
   * for a link to another site (a file of the deployment's own storage is still
   * imported as before).
   */
  async importUrl(url: string, options: { confirmationId?: string } = {}): Promise<ImportUrlResult> {
    const res = await this.client.request<{ data: ImportUrlResult }>("POST", "/v1/media/import-url", {
      body: { url, ...(options.confirmationId ? { confirmationId: options.confirmationId } : {}) },
    })
    return res.data
  }

  /**
   * Store a JSON document (`POST /v1/upload-json`, up to 25 MB) and get its
   * public URL — e.g. an image editor's design state, passed to
   * `client.jobs.fromUpload` as `editStateUrl` so the edit can be reopened.
   * The URL is unguessable but public: never store a secret in it. Creates no
   * library item.
   */
  uploadJson(json: Record<string, unknown> | readonly unknown[]): Promise<UploadJsonResult> {
    // Up to 25 MB: timed as an upload (see {@link upload}), not from the start.
    return this.client.request<UploadJsonResult>("POST", "/v1/upload-json", { body: json, upload: true })
  }
}

/** Waits for `promise`, or rejects with `signal`'s reason once it aborts (the promise itself goes on). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    // Its outcome no longer matters here; a failure must not go unhandled.
    promise.catch(() => undefined)
    return Promise.reject(signal.reason)
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason)
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort)
        reject(err)
      },
    )
  })
}

/** Seconds an answer may be kept, from its `Cache-Control`. */
function maxAgeOf(cacheControl: string | null): number {
  if (cacheControl === null) return LIMITS_DEFAULT_MAX_AGE_SEC
  if (/(?:^|[\s,])(?:no-store|no-cache)(?:$|[\s,=])/i.test(cacheControl)) return 0
  const match = /(?:^|[\s,])max-age\s*=\s*"?(\d+)"?/i.exec(cacheControl)
  if (!match) return LIMITS_DEFAULT_MAX_AGE_SEC
  return Math.min(Number(match[1]), LIMITS_MAX_AGE_CAP_SEC)
}

/** Whether `value` is an origin and nothing more: `scheme://host[:port]`. */
function originOnly(value: string): boolean {
  try {
    return new URL(value).origin === value
  } catch {
    return false
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isPositive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

/**
 * `GET /v1/uploads/limits`'s `data`, or undefined when it has no `direct`. A
 * kind without a positive `maxBytes` is left out (it is not checked); a lane
 * without one is taken as closed.
 */
function parseLimits(body: unknown): UploadLimits | undefined {
  const data = isRecord(body) ? body.data : undefined
  if (!isRecord(data) || !isRecord(data.direct)) return undefined
  // No prototype: a kind named `__proto__` or `constructor` is an entry like any other.
  const direct: Record<string, UploadKindLimits> = Object.create(null) as Record<string, UploadKindLimits>
  for (const [kind, entry] of Object.entries(data.direct)) {
    if (!isRecord(entry) || !isPositive(entry.maxBytes)) continue
    direct[kind] = Object.freeze({
      maxBytes: entry.maxBytes,
      mimeTypes: Object.freeze(strings(entry.mimeTypes).map((t) => t.toLowerCase())),
    })
  }
  const lane = isRecord(data.large) ? data.large : {}
  const large: LargeUploadLimits = Object.freeze({
    available: lane.available === true && isPositive(lane.maxBytes),
    kinds: Object.freeze(strings(lane.kinds)),
    maxBytes: isPositive(lane.maxBytes) ? lane.maxBytes : 0,
    maxDurationSeconds: isPositive(lane.maxDurationSeconds) ? lane.maxDurationSeconds : 0,
    ...(isPositive(lane.thresholdBytes) ? { thresholdBytes: lane.thresholdBytes } : {}),
    ...(typeof lane.uploadOrigin === "string" && originOnly(lane.uploadOrigin) ? { uploadOrigin: lane.uploadOrigin } : {}),
  })
  const typeResolution = parseTypeResolution(data.typeResolution)
  return Object.freeze({ direct: Object.freeze(direct), ...(typeResolution ? { typeResolution } : {}), large })
}

/**
 * The most entries one `typeResolution` table may have: the server's have a
 * few dozen. A larger one is not a table to read types with, and the SDK
 * then reads them without it.
 */
const TYPE_TABLE_MAX_ENTRIES = 1000

/**
 * `typeResolution`, when it is whole: all three tables, of strings, none over
 * {@link TYPE_TABLE_MAX_ENTRIES}. Its tables have no prototype, so a name
 * they inherit can never match.
 */
function parseTypeResolution(value: unknown): UploadTypeResolution | undefined {
  if (!isRecord(value) || !isRecord(value.aliases) || !isRecord(value.extensions) || !Array.isArray(value.uninformative)) return undefined
  if (value.uninformative.length > TYPE_TABLE_MAX_ENTRIES) return undefined
  const table = (record: Record<string, unknown>): Readonly<Record<string, string>> | undefined => {
    const entries = Object.entries(record)
    if (entries.length > TYPE_TABLE_MAX_ENTRIES) return undefined
    const out: Record<string, string> = Object.create(null) as Record<string, string>
    for (const [key, type] of entries) {
      if (typeof type !== "string") return undefined
      out[key.toLowerCase()] = type.toLowerCase()
    }
    return Object.freeze(out)
  }
  const aliases = table(value.aliases)
  const extensions = table(value.extensions)
  if (!aliases || !extensions || !value.uninformative.every((t) => typeof t === "string")) return undefined
  return Object.freeze({ aliases, extensions, uninformative: Object.freeze((value.uninformative as string[]).map((t) => t.toLowerCase())) })
}

/** An outcome as it is kept and handed on: without the answer's age. */
function withoutAge(outcome: LimitsOutcome & { readonly maxAgeSec?: number }): LimitsOutcome {
  if (outcome.kind !== "limits") return outcome
  return { kind: "limits", limits: outcome.limits }
}

/**
 * Whether a lane's start was refused in a way that sends a file `POST /v1/upload` also takes there instead:
 * the lane is not offered (`LargeUploadUnavailableError`), or it cannot take this upload now (`503
 * large_upload_busy`, `429 too_many_open_uploads`, `429 rate_limited`). Nothing was opened either way.
 */
function laneRefusedStart(err: unknown): boolean {
  if (err instanceof LargeUploadUnavailableError) return true
  if (!(err instanceof NodaroError)) return false
  return (err.status === 503 && err.code === "large_upload_busy") || (err.status === 429 && (err.code === "too_many_open_uploads" || err.code === "rate_limited"))
}

/** Whether the large lane is open here and takes the file's kind. */
function laneTakesKind(limits: UploadLimits, check: DirectCheck): boolean {
  return limits.large.available && limits.large.kinds.includes(check.kind)
}

/** What {@link UploadsResource.upload} and {@link UploadsResource.uploadLarge} hand their shared engine. */
interface SendOptions {
  readonly signal?: AbortSignal
  readonly idempotencyKey?: string
  readonly resume?: UploadResumeStore
  readonly concurrency?: number
  /** The file's bytes sent so far, and its size. */
  readonly onProgress?: (sent: number, total: number) => void
  /** Without readable limits, send a file over {@link UPLOAD_MAX_BYTES} through the lane (`uploadLarge`). */
  readonly unreadLimitsLane: boolean
  /** Send the file under its own name on `POST /v1/upload` (`upload`). */
  readonly ownName?: boolean
}

/** Where a file goes: `POST /v1/upload`, the lane, or nowhere (refused before a byte is sent). */
type Route =
  | { readonly kind: "direct" }
  /** `directTakes`: `POST /v1/upload` takes the file too (the lane was chosen by the threshold). */
  | { readonly kind: "lane"; readonly directTakes: boolean }
  | { readonly kind: "refuse"; readonly kindName: string; readonly limitBytes: number }

/**
 * The route for a file of `size` bytes. `large` is {@link UploadsResource.uploadLarge}'s choice; `upload` uses
 * the lane on its own only when the deployment sends `large.thresholdBytes`:
 *
 * - the limits name its kind, the lane takes it (open, a lane kind), and either `large` or a threshold is
 *   set: the lane when it is over `large.thresholdBytes` (or over its kind's direct limit, when that is
 *   lower or no threshold is sent); a file the lane would refuse as too large stays direct when direct
 *   takes it;
 * - over its direct limit otherwise: refused, when the kind was read for certain (else the server decides,
 *   through `POST /v1/upload`);
 * - limits unread or the kind unnamed: `POST /v1/upload`, or for `uploadLarge` the lane over
 *   {@link UPLOAD_MAX_BYTES}, as before.
 */
function routeOf(size: number, limits: UploadLimits | undefined, check: DirectCheck | undefined, large: boolean): Route {
  if (!limits || !check) return large && size > UPLOAD_MAX_BYTES ? { kind: "lane", directTakes: false } : { kind: "direct" }
  const overDirect = size > check.limitBytes
  const { thresholdBytes, maxBytes } = limits.large
  if (laneTakesKind(limits, check) && (large || thresholdBytes !== undefined)) {
    const threshold = thresholdBytes === undefined ? check.limitBytes : Math.min(thresholdBytes, check.limitBytes)
    if (size > threshold && (size <= maxBytes || overDirect)) {
      if (check.certain && size > maxBytes) return { kind: "refuse", kindName: check.kind, limitBytes: maxBytes }
      return { kind: "lane", directTakes: !overDirect }
    }
  }
  if (overDirect && check.certain) return { kind: "refuse", kindName: check.kind, limitBytes: check.limitBytes }
  return { kind: "direct" }
}

/**
 * Whether a failed upload's key stays in the resume store: the same call made again with it can still finish
 * the upload. An interruption keeps it; so does the caller's abort once `complete` was sent (the file may be
 * stored: {@link UploadsResource.byKey} finds it) or while the start was on its way (the server may have opened
 * the upload under the key). A refusal, or an abort that dropped the upload, clears it.
 */
function keepsKey(err: unknown, signal: AbortSignal | undefined, phase: LanePhase | undefined): boolean {
  if (signal?.aborted) return phase === "complete" || phase === "start"
  return interrupted(err, signal)
}

/** `report`, called only with counts above the last: progress never goes down, whatever route or try reports it. */
function neverDown(report: ((sent: number, total: number) => void) | undefined): ((sent: number, total: number) => void) | undefined {
  if (!report) return undefined
  let last = -1
  return (sent, total) => {
    if (sent <= last) return
    last = sent
    report(sent, total)
  }
}

/** Parts sent at once: the caller's figure when it is a finite number (at least 1), else the default. */
function partConcurrency(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : DEFAULT_PART_CONCURRENCY
}

/**
 * Whether a failed upload was interrupted rather than refused: the same call
 * made again with its key can still finish it, so a resume store keeps the
 * key. A refusal, or the caller's own abort, is final.
 */
function interrupted(err: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return false
  if (answerLost(err)) return true
  if (!(err instanceof NodaroError)) return false
  if (err instanceof UploadInProgressError || err.code === "upload_completing" || err.code === "upload_part_failed") return true
  return err.status === 429 || err.status >= 500
}

/** The file's kind and its direct limit, when the limits name the kind. */
function directCheckOf(limits: UploadLimits | undefined, type: string, name: string | undefined): DirectCheck | undefined {
  if (!limits) return undefined
  const read = uploadKindOf(type, name, limits.direct, limits.typeResolution)
  const entry = read === undefined ? undefined : limits.direct[read.kind]
  return read !== undefined && entry ? { kind: read.kind, limitBytes: entry.maxBytes, certain: read.certain } : undefined
}

/** Bytes as the server writes them in its refusals ("95.0 MB"). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

/** The refusal of a file over its kind's limit, made before a byte is sent. */
function fileTooLarge(kind: string, sizeBytes: number, limitBytes: number): FileTooLargeError {
  return new FileTooLargeError(
    `File too large (${formatBytes(sizeBytes)}). Maximum for ${kind}: ${formatBytes(limitBytes)}`,
    limitBytes,
    sizeBytes,
    { limitBytes, sizeBytes, kind },
  )
}

/** The wording of `POST /v1/upload`'s (and the older upload routes') `400` refusal of a file over its limit. */
const SERVER_TOO_LARGE = /^File too large\b/

/**
 * The server's own refusal of a file over its limit (`400 validation_error`
 * with `reason: "file_too_large"`, or, from a server older than that field,
 * its "File too large" wording) as {@link FileTooLargeError}; undefined for
 * any other error. The limit and kind are the server's when it sent them,
 * else the limits' when they named the kind and the file is over it.
 */
function refusedAsTooLarge(err: unknown, sizeBytes: number, check: DirectCheck | undefined): FileTooLargeError | undefined {
  if (!(err instanceof NodaroError) || err.status !== 400 || err.code !== "validation_error") return undefined
  const sent = err.details
  if (sent.reason !== "file_too_large" && !SERVER_TOO_LARGE.test(err.message)) return undefined
  const sentLimit = typeof sent.limitBytes === "number" && sent.limitBytes > 0 ? sent.limitBytes : undefined
  const limitBytes = sentLimit ?? (check && sizeBytes > check.limitBytes ? check.limitBytes : undefined)
  const kind = typeof sent.kind === "string" ? sent.kind : check?.kind
  return new FileTooLargeError(err.message, limitBytes, sizeBytes, {
    ...(limitBytes !== undefined ? { limitBytes } : {}),
    sizeBytes,
    ...(kind !== undefined ? { kind } : {}),
  })
}

/**
 * Turns a request body's progress into the file's bytes. A multipart body is
 * the file plus a few hundred bytes of part headers, so its count is scaled to
 * the file. What is reported never goes down, and `done()` reports the whole
 * file unless that was already said, so the last report is made exactly once.
 */
function fileProgress(size: number, report: (sent: number) => void) {
  let last = -1
  const emit = (sent: number): void => {
    if (sent <= last) return
    last = sent
    report(sent)
  }
  return {
    body: (loaded: number, total: number): void => {
      if (total > 0) emit(Math.min(size, Math.floor((loaded / total) * size)))
    },
    done: (): void => emit(size),
  }
}

/** Result of {@link UploadsResource.uploadJson}. */
export interface UploadJsonResult {
  /** Public URL of the stored JSON document. */
  readonly url: string
}

/**
 * Result of {@link UploadsResource.importUrl}. Mirrors the route's `data`:
 * the fields of {@link UploadResult} it shares, plus the picture's size.
 */
export interface ImportUrlResult {
  /** Public URL of the stored picture. */
  readonly url: string
  /** Generated thumbnail URL; `null` when it could not be made. */
  readonly thumbnailUrl: string | null
  /** Storage row id; `null` when no asset row was written. */
  readonly assetId: string | null
  /** Final MIME type (a HEIC/HEIF or AVIF source is stored as JPEG or PNG). */
  readonly mimeType: string
  /** Stored byte size. */
  readonly sizeBytes: number
  /** Display filename: the address's last path segment, else `imported-<id>.<ext>`. */
  readonly filename: string
  /** Width in pixels; 0 when it could not be read. */
  readonly width: number
  /** Height in pixels; 0 when it could not be read. */
  readonly height: number
}
