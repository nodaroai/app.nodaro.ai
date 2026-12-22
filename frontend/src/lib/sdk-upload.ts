import type { ClientOptions } from "@nodaro/sdk/client"
import { NodaroClientCore } from "@nodaro/sdk/core"
import {
  FileTooLargeError,
  LargeUploadUnavailableError,
  MediaTooLongError,
  NodaroError,
  StorageExceededError as SdkStorageExceededError,
  UploadInProgressError,
} from "@nodaro/sdk/errors"
import { UploadsResource, webStorageResume, type UploadResumeStore } from "@nodaro/sdk/uploads"
import { laneRouteOf, serverTooLargeRefusal, type LaneFailureReason, type UploadKind } from "@/lib/upload-limits"

/**
 * Every editor upload goes through the SDK's own upload code
 * (`uploads.upload`), never a second copy of it, on both routes:
 *  - one request (`POST /v1/upload`), its bytes counted as they go up, sent
 *    with a retry key so an answer lost on the way is looked up by that key
 *    instead of the file being stored twice;
 *  - the large-upload lane, where the deployment turned automatic lane use on
 *    (`large.thresholdBytes`): straight to storage in parts, a failed part
 *    tried again, never given up once finishing was asked for.
 * The retry key is kept in the tab's `sessionStorage`, so the same file
 * picked again (after a failure, or after a page reload) is never stored
 * twice, and a large one sends only the parts storage does not hold yet.
 *
 * `uploads.upload`, never `uploads.uploadLarge`: `upload` uses the lane only
 * when the deployment's switch says so.
 *
 * Every failure leaves this module as a {@link SdkUploadFailure}: plain
 * fields, no error object from the SDK (those carry the retry key, which must
 * never reach a log or the screen), and never the server's or the transport's
 * technical text but for a refusal the server worded itself.
 *
 * Loaded on demand by `lib/api.ts`, so the SDK's uploads code is not part of
 * every module that imports `api.ts`.
 */

/** The SDK client of an upload: the app's auth and base URL, its workspace, and only the uploads resource. */
class UploadClient extends NodaroClientCore {
  readonly uploads = new UploadsResource(this)
}

/**
 * One client per workspace (and per base URL and auth), so the limits the SDK
 * reads before sending are kept between uploads, as the editor keeps its own.
 */
const clients = new WeakMap<ClientOptions, Map<string, UploadClient>>()

function uploadClient(options: ClientOptions, workspaceId: string | null): UploadClient {
  let byWorkspace = clients.get(options)
  if (!byWorkspace) {
    byWorkspace = new Map()
    clients.set(options, byWorkspace)
  }
  const id = workspaceId ?? ""
  let client = byWorkspace.get(id)
  if (!client) {
    // The workspace header, as every other request of the editor sends it
    // (`getAuthHeaders`): the file lands in the workspace being worked in.
    client = new UploadClient({ ...options, ...(workspaceId ? { workspaceId } : {}) })
    byWorkspace.set(id, client)
  }
  return client
}

/** The prefix of the editor's retry keys in `sessionStorage`. */
export const EDITOR_RESUME_PREFIX = "nodaro-editor-upload-key:"

/** The tab's own store of retry keys, or none where `sessionStorage` cannot be used (the upload is then not resumed). */
function sessionResume(): UploadResumeStore | undefined {
  try {
    const storage = globalThis.sessionStorage
    return storage ? webStorageResume(storage, EDITOR_RESUME_PREFIX) : undefined
  } catch {
    return undefined
  }
}

/** The stored file, as `POST /v1/upload` answers it (the lane's complete answers the same fields). */
export interface SdkUploadResult {
  readonly url: string
  readonly thumbnailUrl: string | null
  readonly assetId: string | null
  readonly category: "image" | "video" | "audio" | "data" | "document"
  readonly filename: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly metadata: Readonly<Record<string, unknown>> | null
  readonly r2Key: string
}

export interface SdkUploadOptions {
  /** The app's SDK client options (base URL, auth). */
  readonly client: ClientOptions
  /** The workspace the file lands in; null for the personal space. */
  readonly workspaceId: string | null
  /** The file's bytes sent so far, and its size; never goes down. */
  readonly onProgress?: (loaded: number, total: number) => void
  /** Cancels the upload: the call rejects with the signal's reason. */
  readonly signal?: AbortSignal
  /** Where the retry key is kept between tries and page loads; the tab's `sessionStorage` by default. */
  readonly resume?: UploadResumeStore | null
  /**
   * What `planUpload` decided. `direct`: one request (a failure on the way is
   * told as a file not sent, as it always was). `lane`: whether the direct
   * route also takes the file, and the kind and direct limit it is refused
   * with when it does not and the SDK would not send it through the lane
   * after all (its own read of the limits failed, or reads them otherwise).
   * Such a file is never sent whole.
   */
  readonly plan?:
    | { readonly route: "direct"; readonly mayBeTooLarge: boolean }
    | { readonly route: "lane"; readonly directTakes: boolean; readonly kind: UploadKind; readonly directLimitBytes: number }
}

/**
 * A retry key the SDK takes from a store (its `UPLOAD_KEY_PATTERN`, held equal
 * by `sdk-upload.test.ts`): any other value it passes over and starts afresh.
 */
export const RETRY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,200}$/

/**
 * The longest a store's answer is counted as reaching it. Shorter than the
 * SDK's own wait for a store (which passes over a slower one): a store counted
 * here was counted by the SDK too, so the person is never promised a resume
 * the SDK did not keep. The tab's `sessionStorage` answers at once.
 */
const STORE_COUNTED_MS = 1_000

/**
 * A resume store that records whether it really holds this upload's key: one
 * it saved, or one it gave back, in time. Only then can trying again continue
 * the upload. It does not where no store could be used: no `crypto.subtle` to
 * name the file (a page not served over https or from localhost), a
 * `sessionStorage` that throws, or a store that did not answer in time.
 */
function recordingStore(inner: UploadResumeStore): { readonly store: UploadResumeStore; readonly holdsKey: () => boolean } {
  let holds = false
  const inTime = (started: number) => Date.now() - started < STORE_COUNTED_MS
  const store: UploadResumeStore = {
    load: async (id) => {
      const started = Date.now()
      const key = await inner.load(id)
      if (typeof key === "string" && RETRY_KEY_PATTERN.test(key) && inTime(started)) holds = true
      return key
    },
    save: async (id, key) => {
      const started = Date.now()
      await inner.save(id, key)
      if (inTime(started)) holds = true
    },
    clear: (id) => {
      holds = false
      return inner.clear(id)
    },
  }
  return { store, holdsKey: () => holds }
}

/** Why a lane upload failed, with nothing from the error but what the editor shows. */
export type SdkUploadFailure =
  | { readonly kind: "tooLarge"; readonly limitBytes: number | null; readonly uploadKind: UploadKind | null }
  | {
      readonly kind: "storageFull"
      readonly serverMessage: string | undefined
      readonly usedBytes: number
      readonly quotaBytes: number
      readonly remainingBytes: number
      readonly tier: string
    }
  | { readonly kind: "lane"; readonly reason: LaneFailureReason }
  /** No answer came back for a file sent in one request; `mayBeTooLarge`: it may have met a size cap on the way. */
  | { readonly kind: "notSent"; readonly mayBeTooLarge: boolean }
  | { readonly kind: "refused"; readonly code: string | undefined; readonly serverMessage: string | undefined; readonly status: number }

/** An upload that failed: only its {@link SdkUploadFailure}, never the SDK's error. */
export class SdkUploadFailed extends Error {
  readonly failure: SdkUploadFailure

  constructor(failure: SdkUploadFailure) {
    super(`upload failed: ${failure.kind === "lane" ? failure.reason : failure.kind}`)
    this.name = "SdkUploadFailed"
    this.failure = failure
  }
}

const numberOr = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback)

/** Every upload kind (a kind added to `UploadKind` fails tsc here until it is listed). */
const IS_UPLOAD_KIND: Readonly<Record<UploadKind, true>> = { image: true, audio: true, video: true, document: true }

function uploadKindOrNull(value: unknown): UploadKind | null {
  return typeof value === "string" && Object.hasOwn(IS_UPLOAD_KIND, value) ? (value as UploadKind) : null
}

/** Codes the lane answers whose meaning is fixed, and what the person is told. */
const LANE_REASON_BY_CODE: Readonly<Record<string, LaneFailureReason>> = {
  upload_part_failed: "interrupted",
  large_upload_unavailable: "unavailable",
  large_upload_busy: "busy",
  too_many_open_uploads: "tooManyOpen",
  upload_in_progress: "inProgress",
  upload_completing: "inProgress",
  media_too_long: "tooLong",
}

/**
 * What the editor tells of a lane upload's failure (the caller's abort is not
 * one: it is rethrown as it is). `resumable`: the retry key was really kept.
 * Only parts that stopped going to storage, with the key kept, are told that
 * trying again continues where the upload stopped; any other interruption
 * only says to try again.
 */
export function uploadFailureOf(err: unknown, resumable: boolean, direct?: { readonly mayBeTooLarge: boolean }): SdkUploadFailure {
  const neutral: SdkUploadFailure = { kind: "lane", reason: "interruptedRetry" }
  if (err instanceof FileTooLargeError) {
    const limitBytes = typeof err.limitBytes === "number" && err.limitBytes > 0 ? err.limitBytes : null
    if (limitBytes !== null) return { kind: "tooLarge", limitBytes, uploadKind: uploadKindOrNull(err.details.kind) }
    // A server from before the refusal's own fields: its limit is read from its words, as the editor always read them.
    const worded = serverTooLargeRefusal(400, { error: { ...err.details, code: "validation_error", message: err.message } })
    return { kind: "tooLarge", limitBytes: worded?.limitBytes ?? null, uploadKind: worded?.kind ?? uploadKindOrNull(err.details.kind) }
  }
  if (err instanceof SdkStorageExceededError && err.reason !== "storage_limit_exceeded") {
    // Any other 413 is about the file's size, as the direct route reads it: never the SDK's own words.
    return { kind: "tooLarge", limitBytes: typeof err.limitBytes === "number" && err.limitBytes > 0 ? err.limitBytes : null, uploadKind: uploadKindOrNull(err.details.kind) }
  }
  if (err instanceof SdkStorageExceededError) {
    const d = err.details
    return {
      kind: "storageFull",
      serverMessage: err.message || undefined,
      usedBytes: numberOr(d.usedBytes, 0),
      quotaBytes: numberOr(d.quotaBytes, 0),
      remainingBytes: numberOr(d.remainingBytes, 0),
      tier: typeof d.tier === "string" ? d.tier : "free",
    }
  }
  if (err instanceof MediaTooLongError) return { kind: "lane", reason: "tooLong" }
  if (err instanceof LargeUploadUnavailableError) return { kind: "lane", reason: "unavailable" }
  if (err instanceof UploadInProgressError) return { kind: "lane", reason: "inProgress" }
  if (err instanceof NodaroError) {
    const reason = LANE_REASON_BY_CODE[err.code]
    // Parts stopped going to storage: the upload stays open there, and the kept key continues it.
    if (reason === "interrupted") return resumable ? { kind: "lane", reason: "interrupted" } : neutral
    if (reason) return { kind: "lane", reason }
    // One request, as it always was: the server's refusal in its own words (a gateway's answer has none).
    if (direct && err.status !== 0) return { kind: "refused", code: err.code, serverMessage: serverWords(err), status: err.status }
    // No answer, or one the server did not word (a gateway, a timeout): trying again is right, but it may have
    // come from the direct route the file fell back to, where nothing continues, so nothing is promised.
    if (err.status === 0 || err.status === 408 || err.status >= 500) return direct ? { kind: "notSent", mayBeTooLarge: direct.mayBeTooLarge } : neutral
    // A key reused for another file is the SDK's to settle; its words are about a header the person never sees.
    const serverMessage = err.code === "idempotency_key_reused" ? undefined : serverWords(err)
    return { kind: "refused", code: err.code, serverMessage, status: err.status }
  }
  // One request that got no answer (the connection, a cut on the way): not sent, as it always was told.
  if (direct) return { kind: "notSent", mayBeTooLarge: direct.mayBeTooLarge }
  // A failure on the way (the connection, the runtime) or of an unknown kind: never its own text, which can
  // name an address, and no promise that the upload continues.
  return neutral
}

/**
 * The server's own words of a refusal; none when the SDK only has its
 * default ("Request failed", or the code), as for an answer that was not the
 * server's (a gateway's page).
 */
function serverWords(err: NodaroError): string | undefined {
  const message = err.message.trim()
  return message === "" || message === "Request failed" || message === err.code ? undefined : message
}

/**
 * Upload `file` through the SDK (`uploads.upload`), the route it takes being
 * the SDK's by the same limits `planUpload` read. Rejects with the signal's
 * reason when cancelled, else with {@link SdkUploadFailed}.
 */
export async function uploadWithSdk(file: File, options: SdkUploadOptions): Promise<SdkUploadResult> {
  const { onProgress, signal, plan } = options
  const inner = options.resume === undefined ? sessionResume() : options.resume ?? undefined
  const recording = inner ? recordingStore(inner) : undefined
  const client = uploadClient(options.client, options.workspaceId)
  if (plan?.route === "lane" && !plan.directTakes) await mustTakeLane(client, file, plan, signal)
  try {
    const result = await client.uploads.upload(file, {
      ...(signal ? { signal } : {}),
      ...(recording ? { resume: recording.store } : {}),
      ...(onProgress ? { onProgress: ({ loaded, total }) => onProgress(loaded, total) } : {}),
    })
    // The SDK types only the fields it promises; the answer is the route's whole `data`.
    return result as unknown as SdkUploadResult
  } catch (err) {
    if (signal?.aborted) throw signal.reason
    const direct = plan?.route === "direct" ? { mayBeTooLarge: plan.mayBeTooLarge } : undefined
    throw new SdkUploadFailed(uploadFailureOf(err, recording?.holdsKey() ?? false, direct))
  }
}

/**
 * A file only the lane can take is sent only when the SDK, by its own read of
 * the limits (kept for the upload that follows), sends it through the lane.
 * Otherwise it would go whole down the direct route, which cannot take it: it
 * is refused as too large instead, before a byte is sent.
 */
async function mustTakeLane(
  client: UploadClient,
  file: File,
  planned: Extract<NonNullable<SdkUploadOptions["plan"]>, { route: "lane" }>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const limits = await client.uploads.limits(signal ? { signal } : {}).catch(() => {
    if (signal?.aborted) throw signal.reason
    return undefined
  })
  const route = limits ? laneRouteOf(file, limits) : null
  if (route?.route === "lane") return
  throw new SdkUploadFailed(
    route?.route === "refused"
      ? { kind: "tooLarge", limitBytes: route.limitBytes, uploadKind: uploadKindOrNull(route.kind) }
      : { kind: "tooLarge", limitBytes: planned.directLimitBytes, uploadKind: planned.kind },
  )
}
