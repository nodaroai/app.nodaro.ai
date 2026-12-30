/**
 * The size of the image an image-to-image or edit request transforms, read
 * from the first bytes of the file — the input that lets "auto" keep the
 * source photo's shape on a model without a native auto
 * (`normalizeModelInput`'s `sourceImage` in @nodaro/shared).
 *
 * Shared by the two places a run starts: the image routes (`/v1/image-to-image`,
 * `/v1/edit-image`) and the workflow run (node-executor, ahead of the
 * synchronous payload build). Both probe the SAME image the provider is sent,
 * through this one function, so a source resolves to one ratio wherever it runs.
 *
 * Three promises:
 *   1. HEADER ONLY. A byte range of at most `SOURCE_SIZE_MAX_READ_BYTES`; the
 *      read stops as soon as the size is known, and a server that ignores the
 *      range is cut off at the cap rather than downloaded.
 *   2. BOUNDED. `SOURCE_SIZE_DEADLINE_MS` covers everything: the request, the
 *      read and `fetchOwnMedia`'s retry pauses all run on one abort signal, and
 *      the answer itself is raced against the same deadline, so nothing past
 *      it — a stalled body included — can hold a caller.
 *   3. FAIL-OPEN. Any failure — refused, missing, slow, not an image — answers
 *      `undefined`, which leaves "auto" on its usual fallback. Never a reason
 *      for a run to fail.
 */
import { sourceImageSizeNeeded, type SourceImageSize } from "@nodaro/shared/model-catalog"
import { fetchOwnMedia } from "./fetch-own-media.js"
import { safeFetch, type SafeFetchInit } from "./safe-fetch.js"
import { isOwnStoredFileUrl } from "./own-storage-url.js"
import { IMAGE_HEADER_FIRST_READ_BYTES, IMAGE_HEADER_MAX_READ_BYTES, imageDimensionsOf } from "./image-dimensions.js"

/** One deadline for the whole probe. */
export const SOURCE_SIZE_DEADLINE_MS = 4_000

/** First decode attempt: covers PNG / WebP / GIF / AVIF headers and most JPEGs. */
export const SOURCE_SIZE_FIRST_READ_BYTES = IMAGE_HEADER_FIRST_READ_BYTES

/**
 * The most this ever reads. A phone JPEG can carry an EXIF thumbnail, ICC
 * profile and XMP ahead of its frame header, which can push that header past
 * the first read.
 */
export const SOURCE_SIZE_MAX_READ_BYTES = IMAGE_HEADER_MAX_READ_BYTES

/**
 * Sizes already read, by url — files of our own storage only
 * (`isOwnStoredFileUrl`): we write those objects under fresh keys, so a url's
 * bytes never change. A transform address on our host (`/cdn-cgi/…`) can name
 * another host's picture, so it is not one of them. A third-party url can serve
 * different bytes tomorrow, so it is read every time.
 */
const sizeByUrl = new Map<string, SourceImageSize>()
const MAX_REMEMBERED = 500

function remember(url: string, size: SourceImageSize): void {
  if (!isOwnStoredFileUrl(url)) return
  if (sizeByUrl.size >= MAX_REMEMBERED) {
    const oldest = sizeByUrl.keys().next().value
    if (oldest !== undefined) sizeByUrl.delete(oldest)
  }
  sizeByUrl.set(url, size)
}

/** Clears the sizes already read — for tests. */
export function forgetProbedImageSizes(): void {
  sizeByUrl.clear()
}

/** Host only: object keys can carry signed query values. */
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return "<unparsable>"
  }
}

/** The DISPLAYED size (EXIF orientation applied) from an image's leading bytes, or undefined —
 *  through the one reader the job-output stamp uses too (`image-dimensions.ts`). */
async function sizeFromHeader(bytes: Buffer): Promise<SourceImageSize | undefined> {
  return imageDimensionsOf(bytes)
}

/** How a probe asks for the file's leading bytes. */
type HeaderFetch = (url: string, init: SafeFetchInit) => Promise<Response>

/**
 * The size lookup's request: asked once, as written. A redirect is not
 * followed (the answer must come from the address asked, a file of our own
 * storage) and a missing file is not asked for again under another address.
 */
const fetchOnceNoRedirect: HeaderFetch = (url, init) => safeFetch(url, { ...init, followRedirects: false })

/**
 * The request and the bounded read, on `signal`. Never throws. `settled` is
 * called when "no size" is the file's own answer (it is not there, or it is
 * no picture whose header states a size): asking again would say the same.
 * Any other "no size" is a read that did not finish (the storage failed, was
 * busy, or the deadline passed), which a later ask may answer.
 */
async function readSize(url: string, signal: AbortSignal, fetchHeader: HeaderFetch = fetchOwnMedia, settled?: () => void): Promise<SourceImageSize | undefined> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const res = await fetchHeader(url, {
      headers: { Range: `bytes=0-${SOURCE_SIZE_MAX_READ_BYTES - 1}` },
      timeoutMs: SOURCE_SIZE_DEADLINE_MS,
      signal,
    })
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => {})
      console.warn(`[source-image-size] ${hostOf(url)} answered HTTP ${res.status}; "auto" keeps its usual ratio`)
      // Busy or failing storage may answer later; any other refusal (not found, a redirect) is the file's answer.
      if (res.status < 500 && res.status !== 408 && res.status !== 429) settled?.()
      return undefined
    }
    reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    let decodeAt = SOURCE_SIZE_FIRST_READ_BYTES
    for (;;) {
      const { done, value } = await reader.read()
      if (value) {
        chunks.push(value)
        total += value.byteLength
      }
      if (!done && total < decodeAt) continue
      const size = await sizeFromHeader(Buffer.concat(chunks, Math.min(total, SOURCE_SIZE_MAX_READ_BYTES)))
      if (size) return size
      if (done || total >= SOURCE_SIZE_MAX_READ_BYTES) {
        console.warn(`[source-image-size] no readable image header from ${hostOf(url)}; "auto" keeps its usual ratio`)
        settled?.()
        return undefined
      }
      decodeAt = SOURCE_SIZE_MAX_READ_BYTES
    }
  } catch (err) {
    // An abort is the deadline, which the caller reports.
    if (!signal.aborted) {
      console.warn(
        `[source-image-size] could not read the source image from ${hostOf(url)} (${err instanceof Error ? err.message : String(err)}); "auto" keeps its usual ratio`,
      )
    }
    return undefined
  } finally {
    // Frees the socket when the size was found before the body ended.
    void reader?.cancel().catch(() => {})
  }
}

/**
 * The displayed pixel size of the image at `url`, read from its header.
 * `undefined` when it cannot be read within the deadline (see the module doc).
 */
export async function probeImageDisplaySize(url: string): Promise<SourceImageSize | undefined> {
  const known = sizeByUrl.get(url)
  if (known) return known

  const deadline = new AbortController()
  const timer = setTimeout(
    () => deadline.abort(new DOMException("source image size: deadline passed", "TimeoutError")),
    SOURCE_SIZE_DEADLINE_MS,
  )
  const deadlinePassed = new Promise<undefined>((resolve) => {
    deadline.signal.addEventListener("abort", () => resolve(undefined), { once: true })
  })
  try {
    const size = await Promise.race([readSize(url, deadline.signal), deadlinePassed])
    if (size) {
      remember(url, size)
      return size
    }
    if (deadline.signal.aborted) {
      console.warn(`[source-image-size] ${hostOf(url)} did not answer within ${SOURCE_SIZE_DEADLINE_MS} ms; "auto" keeps its usual ratio`)
    }
    return undefined
  } finally {
    clearTimeout(timer)
    // Settles the race's loser: an unfinished read is cancelled, never left running.
    if (!deadline.signal.aborted) deadline.abort()
  }
}

/**
 * The displayed pixel size of a file of our own storage, for the size lookup
 * route (`POST /v1/uploads/image-sizes`): the same header read and the same
 * decode as {@link probeImageDisplaySize}, so the two cannot disagree on a
 * file, with the bounds a route anyone signed in may call needs:
 *
 *  - only an address `isOwnStoredFileUrl` accepts, with no query and no
 *    fragment (a stored file's address has neither, and a variant of one
 *    address is then never read as another file); anything else answers
 *    `undefined` with no request made;
 *  - one request, redirects not followed, no second try for a missing file;
 *  - at most `SOURCE_SIZE_MAX_READ_BYTES` read, within
 *    `SOURCE_SIZE_DEADLINE_MS` and the caller's own `signal`;
 *  - nothing remembered: a stored key can be written again (a job's result
 *    file is keyed by its job), so every ask reads the file as it is served.
 */
export async function probeOwnStoredImageSize(url: string, signal?: AbortSignal): Promise<SourceImageSize | undefined> {
  return (await probeOwnStoredImage(url, signal)).size
}

/**
 * {@link probeOwnStoredImageSize}, and whether a missing size is settled.
 * `settled: true` with no size: the address is refused, the file is not
 * there, or it is no picture. `settled: false`: the read did not finish (the
 * storage failed or was busy, or a deadline passed), so a later ask may
 * answer.
 */
export async function probeOwnStoredImage(url: string, signal?: AbortSignal): Promise<{ readonly size?: SourceImageSize; readonly settled: boolean }> {
  if (url.includes("?") || url.includes("#") || !isOwnStoredFileUrl(url)) return { settled: true }
  if (signal?.aborted) return { settled: false }
  const deadline = new AbortController()
  const end = () => deadline.abort(new DOMException("stored image size: deadline passed", "TimeoutError"))
  const timer = setTimeout(end, SOURCE_SIZE_DEADLINE_MS)
  signal?.addEventListener("abort", end, { once: true })
  const deadlinePassed = new Promise<undefined>((resolve) => {
    deadline.signal.addEventListener("abort", () => resolve(undefined), { once: true })
  })
  let settled = false
  try {
    const size = await Promise.race([readSize(url, deadline.signal, fetchOnceNoRedirect, () => { settled = true }), deadlinePassed])
    return size ? { size, settled: true } : { settled }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", end)
    if (!deadline.signal.aborted) deadline.abort()
  }
}

/**
 * The source size an image request needs, or undefined without any I/O when
 * it would not be used: only "auto" that keeps the photo's shape (at the size
 * the request asks, `resolution`: Seedream 5.5's edit takes no "auto" at 3K),
 * or a masked edit on a model that follows its photo, reads it
 * (`sourceImageSizeNeeded`), and only for a real url.
 */
export async function sourceImageForAutoAspect(
  modelId: string | undefined,
  aspectRatio: unknown,
  imageUrl: unknown,
  masked = false,
  resolution?: unknown,
): Promise<SourceImageSize | undefined> {
  if (!sourceImageSizeNeeded(modelId, aspectRatio, masked, resolution)) return undefined
  if (typeof imageUrl !== "string" || imageUrl.length === 0) return undefined
  return probeImageDisplaySize(imageUrl)
}
