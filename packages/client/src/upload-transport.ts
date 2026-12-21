/**
 * How the SDK sends and times a request that carries a body worth waiting for:
 * a file (`uploads.upload`, any multipart call), a part of a large file, or a
 * large JSON document (`uploads.uploadJson`).
 *
 * The rule: while the body goes up, the request is cut only when no bytes have
 * moved for the upload stall limit (`uploadStallTimeoutMs`, 60 s by default),
 * never by the time since it started, so a slow connection finishes a long
 * upload. Once the last byte is sent, the server has the answer allowance
 * (`uploadAnswerTimeoutMs`, 5 minutes by default) to answer: it may still
 * convert, remux and thumbnail a large video before it does.
 *
 * How the bytes are counted depends on what the runtime can do, never on what
 * it calls itself:
 *
 * - **`XMLHttpRequest` exists** (a browser, a web worker, React Native): the
 *   request goes out with it (a `fetch` given to the client is not called),
 *   and its upload progress events are the count.
 * - **Otherwise, where `fetch` takes a stream as a request body** (Node 18
 *   and later; Deno and Bun do not pass the check today): the body is sent
 *   as a stream the SDK hands out to the runtime piece by piece, and what the
 *   runtime has read is the count. The body's length is still sent
 *   (`Content-Length`), so the server sees the same request.
 * - **Neither** (or, outside a browser, a `fetch` given to the client, which
 *   the SDK cannot look into): the body goes as it is, under one generous
 *   total limit ({@link uncountedLimitMs}): the answer allowance plus the
 *   body's size at {@link UPLOAD_FLOOR_BYTES_PER_SEC}. The caller's `signal`
 *   still cancels it.
 */
import { canReportUploadProgress, xhrFetch, type UploadProgressListener } from "./xhr-transport.js"

/** The default upload stall limit: no bytes sent for this long cuts the upload. */
export const DEFAULT_UPLOAD_STALL_TIMEOUT_MS = 60_000
/**
 * The default answer allowance: the time the server has to answer once the
 * last byte of an upload is sent. A 500 MB video may be remuxed, converted
 * and thumbnailed before the answer, which can take minutes.
 */
export const DEFAULT_UPLOAD_ANSWER_TIMEOUT_MS = 5 * 60_000

/**
 * The slowest connection a body that cannot be counted is allowed:
 * 16 KB/s. Such a body gets the answer allowance plus its size at this rate
 * ({@link uncountedLimitMs}); a 100 MB file, about 1 h 50 min.
 */
export const UPLOAD_FLOOR_BYTES_PER_SEC = 16 * 1024
/** The body's share of {@link uncountedLimitMs} when its size cannot be told. */
export const UPLOAD_UNKNOWN_SIZE_MS = 30 * 60_000

/**
 * The one total limit of a body whose bytes the SDK cannot count: the answer
 * allowance, plus the body's size at {@link UPLOAD_FLOOR_BYTES_PER_SEC}
 * (30 minutes when the size is unknown). Derived from the client's answer
 * allowance, so it has no option of its own.
 */
export function uncountedLimitMs(size: number | undefined, answerMs: number): number {
  const bodyMs = size === undefined ? UPLOAD_UNKNOWN_SIZE_MS : Math.ceil((size / UPLOAD_FLOOR_BYTES_PER_SEC) * 1000)
  return answerMs + bodyMs
}

/**
 * The timer of one body-carrying request: the stall limit while the body goes
 * up, restarted each time bytes move, then the answer allowance once the body
 * is sent. `expire` is called when the running limit runs out.
 */
export class UploadClock {
  private timer: ReturnType<typeof setTimeout> | undefined
  private sending = true
  private movedOnce = false

  constructor(
    private readonly expire: () => void,
    private readonly stallMs: number,
    private readonly answerMs: number,
  ) {}

  /**
   * The body starts going up. With `untilFirstMoveMs`, a body that has not
   * reported a single byte when the stall limit runs out is not cut then: the
   * runtime may report no progress at all, so it gets that total limit
   * (counted from now) instead.
   */
  start(untilFirstMoveMs?: number): void {
    this.sending = true
    this.movedOnce = false
    if (untilFirstMoveMs === undefined || untilFirstMoveMs <= this.stallMs) {
      this.arm(this.stallMs)
      return
    }
    this.arm(this.stallMs, () => {
      if (this.movedOnce || !this.sending) return this.expire()
      this.arm(untilFirstMoveMs - this.stallMs)
    })
  }

  /** Bytes moved: the stall limit starts again from them. */
  moved(): void {
    this.movedOnce = true
    if (this.sending) this.arm(this.stallMs)
  }

  /** The last byte is sent (or the server answered first): the answer allowance runs. Said once per body. */
  bodySent(): void {
    if (!this.sending) return
    this.sending = false
    this.arm(this.answerMs)
  }

  /** The body cannot be counted: one total limit, until {@link bodySent}. */
  total(ms: number): void {
    this.sending = true
    this.arm(ms)
  }

  stop(): void {
    this.sending = false
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private arm(ms: number, onExpire: () => void = this.expire): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(onExpire, ms)
  }
}

/** A body-carrying request, already authorized and addressed. */
export interface CountedRequest {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  /** A multipart form, a file (or part of one), or a JSON document already serialized. */
  readonly body: FormData | Blob | string
  readonly signal: AbortSignal
}

export interface CountedRequestOptions {
  readonly clock: UploadClock
  /** The client's answer allowance, from which the limit of a body that cannot be counted is derived. */
  readonly answerMs: number
  /** The fetch the client sends with. */
  readonly fetch: typeof fetch
  /** Whether that fetch is the runtime's own (no `fetch` was given to the client); only then is a body streamed. */
  readonly ownFetch: boolean
  /** The caller's progress listener, if it gave one. */
  readonly onProgress?: UploadProgressListener
  /**
   * Whether the body may go as a stream outside a browser. Off for a part of a
   * large file: its address has its exact length signed in, and a runtime that
   * drops a `Content-Length` it was given on a stream would send it chunked.
   */
  readonly stream: boolean
}

/** Sends a body-carrying request under {@link UploadClock}'s rule; resolves with the answer like `fetch`. */
export async function sendCountedBody(req: CountedRequest, opts: CountedRequestOptions): Promise<Response> {
  const { clock, onProgress } = opts
  const uncountedMs = uncountedLimitMs(bodySize(req.body), opts.answerMs)

  // Where XMLHttpRequest exists its progress events count the bytes, with or
  // without a listener of the caller's, and a fetch given to the client is
  // not called for a file (as for a call with onProgress before). A JSON
  // document stays on such a fetch: a wrapper may rewrite the JSON it sends.
  if (canReportUploadProgress() && (opts.ownFetch || typeof req.body !== "string")) {
    // A runtime that reports no progress at all is held to the total limit.
    clock.start(uncountedMs)
    const res = await xhrFetch(
      req.url,
      req,
      (loaded, total) => {
        clock.moved()
        onProgress?.(loaded, total)
        // Every byte of a known size reported: the answer allowance runs, also
        // where the upload's `load` event never fires (React Native).
        if (total > 0 && loaded >= total) clock.bodySent()
      },
      () => clock.bodySent(),
    )
    clock.bodySent()
    return res
  }

  if (opts.ownFetch && opts.stream && supportsRequestStreams()) {
    const { blob, contentType } = bodyBlob(req.body)
    const headers: Record<string, string> = {
      ...req.headers,
      ...(contentType ? { "Content-Type": contentType } : {}),
      "Content-Length": String(blob.size),
    }
    const streamed = streamedRequest(req, headers, blob, clock)
    if (streamed) return followRedirects(req, headers, blob, clock, opts.fetch, await opts.fetch(streamed))
    // The runtime refused a stream body for this request: it goes whole, below.
  }

  clock.total(uncountedMs)
  const res = await opts.fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: req.signal })
  clock.bodySent()
  return res
}

/** The most redirects a streamed upload follows, as `fetch` does (it allows 20). */
const MAX_REDIRECTS = 20
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * The request carrying `blob` as a counted stream to `url`, with redirects
 * left to {@link followRedirects}; `undefined` when the runtime refuses a
 * stream body here (its `Request` throws), the one failure that sends the
 * body whole instead. A network failure is never retried: the stream path
 * rejects as `fetch` does.
 */
function streamedRequest(
  req: CountedRequest,
  headers: Record<string, string>,
  blob: Blob,
  clock: UploadClock,
  url: string = req.url,
  method: string = req.method,
): Request | undefined {
  clock.start()
  try {
    return new Request(url, {
      method,
      headers,
      body: countingStream(blob, () => clock.moved(), () => clock.bodySent()),
      duplex: "half",
      redirect: "manual",
      signal: req.signal,
    } as RequestInit)
  } catch (err) {
    if (err instanceof TypeError) return undefined
    throw err
  }
}

/**
 * Follows a redirect of a streamed upload the way `fetch` follows one for a
 * body it holds whole: a 307 or 308 sends the same body again (a fresh stream
 * of the same blob, counted afresh) to the new address; a 303, or a 301 or
 * 302 to a POST, goes on as a GET without the body. `Authorization` is
 * dropped when the new address is on another origin. A runtime cannot follow
 * these by itself for a stream it has already read.
 */
async function followRedirects(
  req: CountedRequest,
  headers: Record<string, string>,
  blob: Blob,
  clock: UploadClock,
  fetchFn: typeof fetch,
  first: Response,
): Promise<Response> {
  let res = first
  let url = req.url
  let method = req.method
  let sendHeaders = headers
  let withBody = true
  for (let hop = 0; REDIRECT_STATUSES.has(res.status); hop++) {
    const location = res.headers.get("location")
    if (location === null) break
    if (hop >= MAX_REDIRECTS) throw new TypeError("Too many redirects")
    await res.body?.cancel().catch(() => undefined)
    const next = new URL(location, url)
    if (new URL(url).origin !== next.origin) sendHeaders = withoutHeader(sendHeaders, "authorization")
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      if (method !== "HEAD") method = "GET"
      withBody = false
      sendHeaders = withoutHeader(withoutHeader(withoutHeader(sendHeaders, "content-type"), "content-length"), "content-encoding")
    }
    url = next.toString()
    if (withBody) {
      const again = streamedRequest(req, sendHeaders, blob, clock, url, method)
      if (!again) throw new TypeError("The runtime refused the upload's body on a redirect")
      res = await fetchFn(again)
    } else {
      clock.bodySent()
      res = await fetchFn(url, { method, headers: sendHeaders, redirect: "manual", signal: req.signal })
    }
  }
  clock.bodySent()
  return res
}

function withoutHeader(headers: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== name))
}

/** The body's size in bytes, without reading it; `undefined` when it cannot be told. */
function bodySize(body: FormData | Blob | string): number | undefined {
  try {
    if (typeof body === "string") return new Blob([body]).size
    if (body instanceof Blob) return body.size
    return multipartBlob(body).blob.size
  } catch {
    return undefined
  }
}

/**
 * Whether this runtime's `fetch` sends a `ReadableStream` request body (with
 * `duplex: "half"`). The standard test: a runtime that does reads `duplex`,
 * and does not take the stream for text (which would give it a
 * `Content-Type`). Checked at call time, so a test can stub it.
 */
export function supportsRequestStreams(): boolean {
  if (typeof Request === "undefined" || typeof ReadableStream === "undefined") return false
  try {
    let duplexRead = false
    const hasContentType = new Request("http://localhost/", {
      method: "POST",
      body: new ReadableStream(),
      get duplex() {
        duplexRead = true
        return "half"
      },
    } as RequestInit).headers.has("Content-Type")
    return duplexRead && !hasContentType
  } catch {
    return false
  }
}

/** The body as one `Blob` of known size (nothing is read into memory), and the `Content-Type` it needs. */
function bodyBlob(body: FormData | Blob | string): { blob: Blob; contentType: string | undefined } {
  if (typeof body === "string") return { blob: new Blob([body]), contentType: undefined }
  if (body instanceof Blob) return { blob: body, contentType: body.type || undefined }
  return multipartBlob(body)
}

/** Escapes a multipart field or file name the way the HTML standard's form encoder does. */
const escapeName = (name: string): string => name.replace(/\n/g, "%0A").replace(/\r/g, "%0D").replace(/"/g, "%22")

/**
 * A `FormData` as the `multipart/form-data` body a runtime would send for it,
 * built from its own parts, so a file stays a file on disk (or in memory where
 * it already is) and the body's size is known up front.
 */
export function multipartBlob(form: FormData): { blob: Blob; contentType: string } {
  const boundary = `----NodaroSdkBoundary${randomHex(16)}`
  const parts: BlobPart[] = []
  for (const [name, value] of form.entries()) {
    if (typeof value === "string") {
      const text = value.replace(/\r\n|\r|\n/g, "\r\n")
      parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${escapeName(name)}"\r\n\r\n${text}\r\n`)
    } else {
      parts.push(
        `--${boundary}\r\nContent-Disposition: form-data; name="${escapeName(name)}"; filename="${escapeName(value.name)}"\r\n` +
          `Content-Type: ${value.type || "application/octet-stream"}\r\n\r\n`,
        value,
        "\r\n",
      )
    }
  }
  parts.push(`--${boundary}--\r\n`)
  return { blob: new Blob(parts), contentType: `multipart/form-data; boundary=${boundary}` }
}

function randomHex(bytes: number): string {
  const values = new Uint8Array(bytes)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(values)
  else for (let i = 0; i < bytes; i++) values[i] = Math.floor(Math.random() * 256)
  return Array.from(values, (v) => v.toString(16).padStart(2, "0")).join("")
}

/** The size of the pieces a counted body is handed to the runtime in. */
const STREAM_CHUNK_BYTES = 64 * 1024

/**
 * The blob as a stream that says how many bytes the runtime has read from it
 * and when it read the last. It hands out one small piece at a time and only
 * when asked (`highWaterMark: 0`), so what it has handed out follows what the
 * runtime could send. (A blob's own `stream()` may hand out the whole file as
 * one chunk, which would say every byte was sent at once.) A runtime that
 * reads the body ahead of the network says the last byte was sent early; the
 * answer allowance then covers the rest.
 */
function countingStream(blob: Blob, moved: (bytes: number) => void, finished: () => void): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (offset >= blob.size) {
          controller.close()
          finished()
          return
        }
        const piece = new Uint8Array(await blob.slice(offset, offset + STREAM_CHUNK_BYTES).arrayBuffer())
        offset += piece.byteLength
        controller.enqueue(piece)
        moved(piece.byteLength)
      },
    },
    { highWaterMark: 0 },
  )
}
