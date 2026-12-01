import { getR2ObjectSize, r2KeyFromOurUrl } from "./storage.js"
import { safeFetch } from "./safe-fetch.js"
import { isOurMediaUrl } from "../providers/nodaro/client.js"

const SIZE_PROBE_TIMEOUT_MS = 10_000

/**
 * The size in bytes of the media at `url`, or `undefined` when it cannot be
 * told. Our own media is sized by the bucket; any other URL by a safe HEAD's
 * `content-length`. Never throws.
 */
export async function mediaByteSize(url: string): Promise<number | undefined> {
  try {
    if (isOurMediaUrl(url)) {
      const key = r2KeyFromOurUrl(url)
      const stored = key ? await getR2ObjectSize(key) : 0
      if (stored > 0) return stored
    }
    const head = await safeFetch(url, { method: "HEAD", timeoutMs: SIZE_PROBE_TIMEOUT_MS })
    if (!head.ok) return undefined
    const declared = Number(head.headers.get("content-length") ?? "")
    return Number.isFinite(declared) && declared > 0 ? declared : undefined
  } catch {
    return undefined
  }
}
