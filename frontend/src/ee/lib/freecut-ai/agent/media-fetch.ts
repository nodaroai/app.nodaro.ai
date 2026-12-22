/**
 * A file from the person's Media, fetched by the panel itself for an agent's
 * `add_media` (its bytes never pass through the server's relay), so the
 * editor imports it as if the person had. No sign-in is sent: the address is
 * a public file of the deployment's own storage, and only an https address is
 * fetched.
 *
 * The editor imports a file only as one ArrayBuffer (`NODARO_IMPORT_FILES`),
 * so the whole file is held in this tab, then copied to the editor's (another
 * origin, so another process). It is held once: read straight into a buffer
 * of its stated length, or, without one, folded into Blobs as it arrives (as
 * the editor's own fetches do) and read out into one buffer at the end. At
 * most `MAX_MEDIA_BYTES`, by the stated length or as it streams, and it can be
 * stopped.
 */

/**
 * The largest file fetched: what one in-tab ArrayBuffer, plus its copy in the
 * editor's process while it is handed over, can safely be. A memory bound, not
 * an upload limit: it holds any file one upload takes (500 MB at most, less
 * where the deployment lowers it); a larger one is refused `too_large`.
 */
export const MAX_MEDIA_BYTES = 512 * 1024 ** 2
/** How much of a body without a length is held as loose pieces before they are folded into a Blob. */
const FOLD_BYTES = 8 * 1024 ** 2

export type MediaFetchResult =
  | { readonly ok: true; readonly buffer: ArrayBuffer; readonly type: string }
  | { readonly ok: false; readonly reason: "too_large" | "not_found" | "failed" | "aborted" | "not_https" }

/** An address this tab fetches a file from: https only. */
export function fetchableAddress(address: string): boolean {
  try {
    return new URL(address).protocol === "https:"
  } catch {
    return false
  }
}

/** Where a body is written as it arrives: one buffer of the stated length, or folded Blobs once that is outgrown or unknown. */
function createSink(stated: number) {
  let bytes: Uint8Array | null = stated > 0 ? new Uint8Array(stated) : null
  let filled = 0
  const folded: Blob[] = []
  let loose: Uint8Array[] = []
  let looseBytes = 0
  const fold = () => {
    if (looseBytes === 0) return
    folded.push(new Blob(loose as BlobPart[]))
    loose = []
    looseBytes = 0
  }
  return {
    write(chunk: Uint8Array) {
      if (bytes && filled + chunk.byteLength <= bytes.byteLength) {
        bytes.set(chunk, filled)
        filled += chunk.byteLength
        return
      }
      if (bytes) {
        // Longer than stated (sent compressed): what arrived so far goes first.
        folded.push(new Blob([bytes.subarray(0, filled) as BlobPart]))
        bytes = null
      }
      loose.push(chunk)
      looseBytes += chunk.byteLength
      if (looseBytes >= FOLD_BYTES) fold()
    },
    /** The file, or null when the body ended short of its stated length. */
    async finish(): Promise<ArrayBuffer | null> {
      if (bytes) return filled === bytes.byteLength ? (bytes.buffer as ArrayBuffer) : null
      fold()
      return new Blob(folded).arrayBuffer()
    },
  }
}

export async function fetchMedia(
  url: string,
  { signal, maxBytes = MAX_MEDIA_BYTES, fetch = (input, init) => globalThis.fetch(input, init), fallbackType = "application/octet-stream" }: {
    readonly signal?: AbortSignal
    readonly maxBytes?: number
    readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>
    readonly fallbackType?: string
  } = {},
): Promise<MediaFetchResult> {
  if (!fetchableAddress(url)) return { ok: false, reason: "not_https" }
  const stopped = () => (signal?.aborted ? ({ ok: false, reason: "aborted" } as const) : ({ ok: false, reason: "failed" } as const))
  let response: Response
  try {
    response = await fetch(url, { signal, credentials: "omit" })
  } catch {
    return stopped()
  }
  if (!response.ok) return { ok: false, reason: response.status === 404 || response.status === 403 || response.status === 410 ? "not_found" : "failed" }
  const type = response.headers.get("content-type")?.split(";")[0]?.trim() || fallbackType
  // A missing header reads as 0, which is no length at all.
  const stated = Number(response.headers.get("content-length") ?? "")
  const length = Number.isSafeInteger(stated) && stated > 0 ? stated : 0
  if (length > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    return { ok: false, reason: "too_large" }
  }
  if (!response.body) return { ok: false, reason: "failed" }
  const reader = response.body.getReader()
  const sink = createSink(length)
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return { ok: false, reason: "too_large" }
      }
      sink.write(value)
    }
    const buffer = await sink.finish()
    return buffer ? { ok: true, buffer, type } : { ok: false, reason: "failed" }
  } catch {
    return stopped()
  }
}
