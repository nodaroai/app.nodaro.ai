/**
 * A `fetch`-shaped transport over `XMLHttpRequest`, for the one thing `fetch`
 * cannot do: report a request body's progress while it goes up. The SDK uses
 * it for a request that carries a file (see `upload-transport.ts`), and only
 * where `XMLHttpRequest` exists (a browser); everything else stays on `fetch`.
 *
 * It answers like `fetch` so the code around it does not change: it resolves
 * with a `Response` for any HTTP status, rejects with a `TypeError` when the
 * request never got an answer (offline, refused by CORS), and rejects with the
 * signal's `reason` when the signal aborts, exactly as `fetch` does.
 */

/** Called with the body's bytes sent so far and its total size (0 when the runtime cannot tell). */
export type UploadProgressListener = (loaded: number, total: number) => void

/** The part of `RequestInit` this transport reads. */
export interface XhrRequestInit {
  readonly method: string
  readonly headers?: Record<string, string>
  readonly body?: XMLHttpRequestBodyInit | null
  readonly signal?: AbortSignal
}

/** Whether this runtime can report upload progress (it has `XMLHttpRequest`). Read at call time, so a test can stub it. */
export function canReportUploadProgress(): boolean {
  return typeof XMLHttpRequest !== "undefined"
}

/** Statuses whose `Response` cannot carry a body (the constructor throws on one with a body). */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304])

/**
 * `onBodySent` is called once the whole body has been sent (the upload's
 * `load` event), before the server's answer arrives.
 */
export function xhrFetch(
  url: string,
  init: XhrRequestInit,
  onUploadProgress: UploadProgressListener,
  onBodySent?: () => void,
): Promise<Response> {
  const { signal } = init
  // Like fetch: an already-aborted signal rejects before anything is sent.
  if (signal?.aborted) return Promise.reject(signal.reason)

  return new Promise<Response>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let settled = false
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener("abort", onAbort)
      finish()
    }
    const onAbort = (): void => {
      settle(() => reject(signal!.reason))
      xhr.abort()
    }

    xhr.open(init.method, url, true)
    for (const [name, value] of Object.entries(init.headers ?? {})) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = (event: ProgressEvent) => {
      if (!settled) onUploadProgress(event.loaded, event.lengthComputable ? event.total : 0)
    }
    if (onBodySent) {
      xhr.upload.onload = () => {
        if (!settled) onBodySent()
      }
    }
    xhr.onload = () => {
      settle(() => {
        try {
          resolve(responseOf(xhr))
        } catch (err) {
          reject(err)
        }
      })
    }
    xhr.onerror = () => settle(() => reject(new TypeError("Failed to fetch")))
    xhr.onabort = () => settle(() => reject(signal?.reason ?? new DOMException("The request was aborted.", "AbortError")))
    signal?.addEventListener("abort", onAbort, { once: true })
    xhr.send(init.body ?? null)
  })
}

/** The finished request as a `Response`, so callers read it exactly as they read fetch's. */
function responseOf(xhr: XMLHttpRequest): Response {
  const status = xhr.status
  // Status 0 on load is a request that never got an HTTP answer; fetch rejects one.
  if (status < 200 || status > 599) throw new TypeError("Failed to fetch")
  return new Response(NULL_BODY_STATUSES.has(status) ? null : xhr.responseText, {
    status,
    statusText: xhr.statusText,
    headers: headersOf(xhr.getAllResponseHeaders()),
  })
}

function headersOf(raw: string): Headers {
  const headers = new Headers()
  for (const line of raw.split(/\r?\n/)) {
    const colon = line.indexOf(":")
    if (colon <= 0) continue
    try {
      headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
    } catch {
      // A header name the Headers class refuses carries nothing the SDK reads.
    }
  }
  return headers
}
