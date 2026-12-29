/**
 * The picture an edit follows the size of, stored on this install before the
 * run is priced (decided 2026-12-27).
 *
 * On a model whose "auto" renders its source at the source's own size, and is
 * billed by it (the catalog's `autoRendersSourceSize`: Ideogram 4.6 Dev's
 * edit), the provider renders whatever picture it fetches. A link on another
 * host can serve one picture to our read and another to the provider's, so the
 * price is bound to the bytes only when the provider is sent a file of this
 * install's own storage. A run that follows its source's size (the ratio on
 * "auto", or not named) therefore goes through the platform's copy helper
 * (`lib/outside-input-copy.ts`: its size cap, its type check, the deployment's
 * link-import switch and upload policy) where its price is decided:
 *
 *   - the image routes, in the credit guard's `beforePricing` step: a flat
 *     scratch copy, which the 7-day sweep removes (a quote stores nothing);
 *   - a workflow run's source-size step (`source-size-build.ts`): a copy in
 *     the job's scratch folder, emptied when the job ends;
 *   - any other lane, at the worker, before the provider is called
 *     (`autoSourceForSend`): the job's scratch folder.
 *
 * A file already on our storage is never fetched or copied. The size is read
 * from the bytes in hand: the copy's local file, or the stored file, by the
 * header reader first and, when that answers nothing (a WebP with EXIF ahead
 * of its frame), by decoding the picture. A picture nothing reads is refused
 * before anything is held.
 *
 * The stored copy rides beside the caller's own link, which is kept as it was
 * sent (`autoSourceUrl`, `autoSourceStoredUrl` on the job): the job's inputs
 * show the caller's link, and the worker sends the copy.
 */
import { kieImageModelSent } from "../providers/kie/image-edit-sibling.js"
import sharp from "sharp"
import { open } from "node:fs/promises"
import { autoRendersSourceSize, isAutoAspectToken, type SourceImageSize } from "@nodaro/shared/model-catalog"
import {
  copyOutsideInput,
  inspectOutsideInput,
  isOutsideInputRefusal,
  OutsideInputFailedError,
  OutsideInputInspectRefusedError,
  OutsideInputRefusal,
} from "./outside-input-copy.js"
import { LinkImportsDisabledError } from "./link-imports.js"
import { UploadBlockedError } from "./upload-policy.js"
import { probeImageDisplaySize } from "./image-source-size.js"
import { fetchOwnMedia } from "./fetch-own-media.js"
import { IMAGE_HEADER_MAX_READ_BYTES, imageDimensionsOf } from "./image-dimensions.js"
import { isOwnStoredFileUrl } from "./own-storage-url.js"
import { DeterministicJobError } from "./deterministic-job-error.js"

/** The largest source picture such a run takes, stored or copied. */
export const AUTO_SOURCE_MAX_BYTES = 30 * 1024 * 1024

const unset = (v: unknown): boolean => v === undefined || v === null || v === ""

/**
 * True when a run of `modelId` at `aspectRatio` returns a picture of its
 * source's own size: the ratio on "auto", or not named, on a model that
 * declares `autoRendersSourceSize`.
 */
export function runFollowsSourceSize(modelId: string | undefined, aspectRatio: unknown): boolean {
  return autoRendersSourceSize(modelId, "auto") && (unset(aspectRatio) || isAutoAspectToken(aspectRatio))
}

/** The picture could be stored but nothing reads its size. */
export class AutoSourceUnreadableSizeError extends OutsideInputRefusal {
  readonly code = "input_refused" as const
  constructor() {
    super(UNREADABLE_SIZE_MESSAGE)
    this.name = "AutoSourceUnreadableSizeError"
  }
}

const UNREADABLE_SIZE_MESSAGE =
  "The size of the source image could not be read, so an edit that keeps its size cannot start. Use a PNG, JPEG or WebP image, or choose an aspect ratio."

const usable = (size: { width?: number; height?: number } | undefined): size is SourceImageSize =>
  size !== undefined && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width! > 0 && size.height! > 0

/** The displayed size of a picture, decoded from its bytes or its local file. */
async function decodedSize(input: Buffer | string): Promise<SourceImageSize | undefined> {
  try {
    const meta = await sharp(input).metadata()
    if (!meta.width || !meta.height) return undefined
    // EXIF orientations 5 to 8 turn the picture a quarter: it is shown turned.
    const turned = (meta.orientation ?? 1) >= 5
    return turned ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height }
  } catch {
    return undefined
  }
}

/**
 * The copy helper's `inspect` for a source picture: its size from the local
 * file, by the header reader, else by decoding it. Throws when neither reads
 * it, which refuses the input with nothing stored.
 */
export async function localImageSize(localPath: string, signal: AbortSignal): Promise<SourceImageSize> {
  signal.throwIfAborted()
  const file = await open(localPath, "r")
  let head: Buffer
  try {
    const buffer = Buffer.alloc(IMAGE_HEADER_MAX_READ_BYTES)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    head = buffer.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
  const fromHeader = await imageDimensionsOf(head)
  if (usable(fromHeader)) return { width: fromHeader.width, height: fromHeader.height }
  signal.throwIfAborted()
  const decoded = await decodedSize(localPath)
  if (!decoded) throw new Error("the image's size could not be read")
  return decoded
}

/**
 * The size of a file on this install's own storage: its header, else the
 * whole picture decoded (at most {@link AUTO_SOURCE_MAX_BYTES} read).
 * `undefined` when neither reads it.
 */
export async function ownImageSize(url: string): Promise<SourceImageSize | undefined> {
  const fromHeader = await probeImageDisplaySize(url).catch(() => undefined)
  if (usable(fromHeader)) return fromHeader
  try {
    const res = await fetchOwnMedia(url)
    if (!res.ok || !res.body) return undefined
    const chunks: Buffer[] = []
    let read = 0
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      read += value.byteLength
      if (read > AUTO_SOURCE_MAX_BYTES) {
        void reader.cancel().catch(() => {})
        return undefined
      }
      chunks.push(Buffer.from(value))
    }
    return await decodedSize(Buffer.concat(chunks))
  } catch {
    return undefined
  }
}

export interface AutoSourceStored {
  /** A file of this install's own storage: what is priced and sent (for a quote, the caller's own link). */
  readonly url: string
  /** Its size, read from the stored bytes. */
  readonly size: SourceImageSize
  /** True when the picture was copied here; false when it was already stored (or for a quote). */
  readonly copied: boolean
}

/**
 * `url` as a file of our own storage, with its size. Throws the copy
 * helper's errors, or {@link AutoSourceUnreadableSizeError}:
 * {@link autoSourceRefusal} reads them.
 */
export async function storeAutoSource(
  url: string,
  opts: { readonly userId: string; readonly jobId?: string; readonly signal?: AbortSignal; readonly quote?: boolean },
): Promise<AutoSourceStored> {
  const base = { kind: "image" as const, maxBytes: AUTO_SOURCE_MAX_BYTES, userId: opts.userId, inspect: localImageSize, ...(opts.signal ? { signal: opts.signal } : {}) }
  if (opts.quote) {
    // A quote stores nothing: the same checks and the same read, on the caller's link.
    const read = await inspectOutsideInput(url, base)
    const size = read.inspected ?? (await ownImageSize(url))
    if (!usable(size)) throw new AutoSourceUnreadableSizeError()
    return { url, size, copied: false }
  }
  const stored = await copyOutsideInput(url, { ...base, ...(opts.jobId ? { jobId: opts.jobId } : {}) })
  const size = stored.inspected ?? (await ownImageSize(stored.url))
  if (!usable(size)) throw new AutoSourceUnreadableSizeError()
  return { url: stored.url, size, copied: stored.copied }
}

/** A refusal of the source picture, as a route answers it. */
export interface AutoSourceRefusal {
  readonly status: number
  readonly code: string
  readonly message: string
}

/**
 * How a refusal of the source reads to the person, or undefined for an error
 * that is not one (a cancellation, a drain): those go on as they are. Final
 * ones are 400 (403 where the deployment turned outside links off, or its
 * upload policy refused the file); a busy, slow or failed copy is 429 / 503.
 */
export function autoSourceRefusal(err: unknown): AutoSourceRefusal | undefined {
  if (err instanceof LinkImportsDisabledError) return { status: 403, code: err.code, message: err.message }
  if (err instanceof UploadBlockedError) return { status: 403, code: "upload_blocked", message: err.message }
  if (err instanceof OutsideInputInspectRefusedError) return { status: 400, code: err.code, message: UNREADABLE_SIZE_MESSAGE }
  if (isOutsideInputRefusal(err)) {
    const status = err.code === "input_busy" ? 429 : err.code === "input_timed_out" ? 503 : 400
    return { status, code: err.code, message: err.message }
  }
  if (err instanceof OutsideInputFailedError) return { status: 503, code: err.code, message: err.message }
  return undefined
}

/** The waits between tries of a copy that was busy, slow or failed: about 20 seconds in all. */
export const AUTO_SOURCE_BUSY_WAITS_MS: readonly number[] = [2_000, 6_000, 12_000]

/**
 * `storeAutoSource` for a caller with no request to answer (a workflow's
 * source-size step, a worker): a copy that was busy, slow or failed is tried
 * again after each wait above, so several such runs started at once by one
 * person queue for the copy lane's slots; the last refusal is thrown as it
 * came. A refusal of the picture itself is thrown at once.
 */
export async function storeAutoSourceWaiting(
  url: string,
  opts: { userId: string; jobId?: string; signal?: AbortSignal },
  { wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }: { wait?: (ms: number) => Promise<void> } = {},
): Promise<AutoSourceStored> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await storeAutoSource(url, opts)
    } catch (err) {
      const refusal = autoSourceRefusal(err)
      const waitMs = AUTO_SOURCE_BUSY_WAITS_MS[attempt]
      if (!refusal || refusal.status < 429 || waitMs === undefined) throw err
      await wait(waitMs)
    }
  }
}

/** What a job carries when the picture sent is not the caller's own link. */
export function autoSourceStamp(callerUrl: string, storedUrl: string): { autoSourceUrl?: string; autoSourceStoredUrl?: string } {
  return callerUrl === storedUrl ? {} : { autoSourceUrl: callerUrl, autoSourceStoredUrl: storedUrl }
}

/** The address to send for `url`: the job's stored copy of it, when it carries one. */
export function autoSourceSent(job: Readonly<Record<string, unknown>>, url: string): string {
  const stored = job.autoSourceStoredUrl
  return job.autoSourceUrl === url && typeof stored === "string" && isOwnStoredFileUrl(stored) ? stored : url
}

/**
 * At the worker, before the provider is called: the address to send for a
 * run's first picture. The job's stored copy when it carries one; otherwise,
 * for a run that follows its source's size and whose picture is not a file of
 * our storage (a lane that prices without the copy), a copy made now, in the
 * job's scratch folder. A picture that is refused fails the job, final.
 */
export async function autoSourceForSend(
  job: Readonly<Record<string, unknown>>,
  run: { readonly modelId: string | undefined; readonly aspectRatio: unknown; readonly url: string | undefined },
  ctx: { readonly userId: string | undefined; readonly jobId: string },
): Promise<string | undefined> {
  if (run.url === undefined) return undefined
  const sent = autoSourceSent(job, run.url)
  // A picture goes with the request, so the model asked about is the one the
  // request reaches: a text-to-image id runs on its edit (`kieImageModelSent`).
  const sentModel = run.modelId === undefined ? undefined : kieImageModelSent(run.modelId, 1)
  if (sent !== run.url || !runFollowsSourceSize(sentModel, run.aspectRatio) || isOwnStoredFileUrl(sent) || !ctx.userId) return sent
  try {
    return (await storeAutoSourceWaiting(sent, { userId: ctx.userId, jobId: ctx.jobId })).url
  } catch (err) {
    // A refusal of the picture is final; a busy, slow or failed copy is not the picture's fault.
    const refusal = autoSourceRefusal(err)
    if (refusal && refusal.status < 429) throw new DeterministicJobError(refusal.message)
    throw err
  }
}
