import { safeFetch } from "../../../lib/safe-fetch.js"
import { NotPublishedError } from "../providers/types.js"

/**
 * A video read a part at a time while it uploads, so a file of several GB
 * never sits in memory: at most the part being sent and the one after it.
 */

/** One part. Networks that take uploads in parts want multiples of 256 KB. */
export const PART_BYTES = 16 * 1024 * 1024

const READ_TIMEOUT_MS = 2 * 60_000
const TRIES = 3
const RETRY_WAIT_MS = 2_000

export interface VideoSource {
  readonly size: number
  /** The part that starts at `from`; the one after it is read meanwhile. */
  part(from: number): Promise<Buffer>
}

interface Piece {
  readonly bytes: Buffer
  readonly total: number
  /** Tells one version of the file from another, when the server names it; empty otherwise. */
  readonly version: string
}

export function bufferSource(bytes: Buffer): VideoSource {
  return { size: bytes.length, part: async (from) => bytes.subarray(from, from + PART_BYTES) }
}

async function readExactly(res: Response, length: number): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let read = 0
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    read += chunk.byteLength
    if (read > length) break
    chunks.push(chunk)
  }
  if (read !== length) throw new Error(`expected ${length} bytes`)
  return Buffer.concat(chunks, read)
}

/** One read by Range, or null when the server does not serve parts of this file. */
async function readPiece(url: string, from: number, timeoutMs: number): Promise<Piece | null> {
  // safeFetch: the URL is user-supplied, so internal hosts are blocked.
  const res = await safeFetch(url, { timeoutMs, headers: { Range: `bytes=${from}-${from + PART_BYTES - 1}` } })
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get("content-range") ?? "")
  if (res.status !== 206 || !range) {
    await res.body?.cancel().catch(() => {})
    if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`)
    return null
  }
  const [first, last, total] = range.slice(1).map(Number)
  if (first !== from || last !== Math.min(from + PART_BYTES, total) - 1) {
    await res.body?.cancel().catch(() => {})
    throw new Error("another range than the one asked for")
  }
  return { bytes: await readExactly(res, last - first + 1), total, version: (res.headers.get("etag") ?? "").replace(/^W\//, "") }
}

/**
 * The video at `url`, read in parts, or null when its server serves only whole
 * files. `timeFor` gives the time a step may take and throws when none is left.
 */
export async function openVideoSource(url: string, network: string, timeFor: (stepMs: number) => number): Promise<VideoSource | null> {
  const unreadable = () => new NotPublishedError(`Could not read the file to post to ${network}. Nothing was posted.`)

  const read = async (from: number): Promise<Piece | null> => {
    for (let attempt = 1; ; attempt += 1) {
      const timeoutMs = timeFor(READ_TIMEOUT_MS)
      try {
        return await readPiece(url, from, timeoutMs)
      } catch {
        if (attempt === TRIES) throw unreadable()
        await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS))
      }
    }
  }

  const start = await read(0)
  if (!start) return null
  const { total: size, version } = start

  const readPart = async (from: number): Promise<Buffer> => {
    const piece = await read(from)
    // Another file took its place meanwhile: the two must never be mixed.
    if (!piece || piece.total !== size || piece.version !== version) throw unreadable()
    return piece.bytes
  }

  let ahead: { readonly from: number; readonly bytes: Promise<Buffer> } | null = { from: 0, bytes: Promise.resolve(start.bytes) }
  const readAhead = (from: number): void => {
    ahead = from < size ? { from, bytes: readPart(from) } : null
    // Reported by the part() that asks for it, if one ever does.
    ahead?.bytes.catch(() => {})
  }

  return {
    size,
    async part(from) {
      const bytes = await (ahead?.from === from ? ahead.bytes : readPart(from))
      readAhead(from + bytes.length)
      return bytes
    },
  }
}
