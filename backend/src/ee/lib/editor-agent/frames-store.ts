/**
 * The frames an agent asked of the editor tab, kept briefly so the agent can
 * read them by address. The tab renders them and sends JPEGs in its answer;
 * each is checked (at most `MAX_FRAME_BYTES`, then decoded for real: a JPEG
 * of at most `MAX_FRAME_WIDTH` × `MAX_FRAME_HEIGHT`), re-encoded at the best
 * quality that keeps it within `MAX_FRAME_BYTES` — so only the picture is kept,
 * never bytes riding along with it, and never more than the cap — asked of the
 * upload policy on its own lane (`editor-frame`), and stored under
 * `editor-frames-tmp/<sessionId>/<commandId>/` with `Cache-Control: private,
 * no-store`. A daily sweep removes them once a day old
 * (`sweepEditorFramesTmp`); they never count against the person's storage.
 * How many an account may store an hour is reserved before the command is
 * sent, and what was not stored is given back (`FRAME_BUDGET_PER_HOUR`).
 */
import { randomBytes } from "node:crypto"
import sharp from "sharp"
import { applyUploadPolicies, type UploadCheckInput, type UploadDecision } from "../../../lib/upload-policy.js"
import { uploadBufferToR2 } from "../../../lib/storage.js"
import { EditorAgentRefusal } from "./errors.js"
import { EDITOR_FRAMES_TMP_PREFIX, MAX_FRAMES } from "./keys.js"

/** One frame or the contact sheet: a JPEG of at most 512 KiB, as sent and as stored. */
export const MAX_FRAME_BYTES = 512 * 1024
/** The widest frame or sheet taken (the panel renders frames 320, 480 or 640 wide). */
export const MAX_FRAME_WIDTH = 1280
/** The tallest: a sheet of portrait frames. */
export const MAX_FRAME_HEIGHT = 2048
/**
 * The qualities a frame is encoded at, best first: the first copy within the
 * size cap is stored. A picture the tab sent under the cap can grow past it at
 * a higher quality than the tab used (noise, fine detail).
 */
const FRAME_QUALITIES = [85, 75, 65, 55, 45, 35, 25] as const
/** How frames are served: never kept by a browser or the CDN, since they are removed within a day. */
export const FRAME_CACHE_CONTROL = "private, no-store"
/** How long a stored frame is kept at least: the sweep removes it once older (within the next day). */
export const FRAMES_KEEP_HOURS = 24

/** The base64 length of the largest frame taken, so a larger one is refused before it is decoded. */
const MAX_FRAME_BASE64 = Math.ceil(MAX_FRAME_BYTES / 3) * 4
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** What the tab sent: base64 JPEGs, in the order the times were asked, and the sheet when one was asked. */
export interface FrameImages {
  frames: string[]
  sheet?: string
}

export interface StoredFrames {
  /** One address per frame, in the order sent. */
  urls: string[]
  sheetUrl?: string
  /** Kept at least until then (ms since the epoch, as every time an editor agent session answers). */
  expiresAt: number
  /** The image an agent sees inline: the sheet, else the one frame (absent for several frames without a sheet). */
  image?: { mimeType: "image/jpeg"; data: string }
}

export interface FrameStoreDeps {
  policy: (input: UploadCheckInput) => Promise<UploadDecision>
  upload: (buffer: Buffer, key: string, contentType: string) => Promise<string>
  now: () => number
}

const DEFAULT_DEPS: FrameStoreDeps = {
  policy: (input) => applyUploadPolicies(input),
  // No user to track: these frames never count against the person's storage.
  upload: (buffer, key, contentType) => uploadBufferToR2(buffer, key, contentType, undefined, undefined, { cacheControl: FRAME_CACHE_CONTROL }),
  now: () => Date.now(),
}

export type FrameStore = (input: { sessionId: string; commandId: string; userId: string; images: FrameImages }) => Promise<StoredFrames>

/** The JPEG `b64` holds, or null when it is not one this server takes. */
export function frameBytesOf(b64: string): Buffer | null {
  if (b64.length === 0 || b64.length > MAX_FRAME_BASE64 || b64.length % 4 !== 0 || !BASE64.test(b64)) return null
  const bytes = Buffer.from(b64, "base64")
  if (bytes.length < 3 || bytes.length > MAX_FRAME_BYTES) return null
  // Every JPEG starts with SOI (FF D8) and a marker (FF).
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null
  return bytes
}

/**
 * The picture `bytes` hold, re-encoded as a JPEG of at most `maxBytes`
 * (`MAX_FRAME_BYTES`), or null when they are not a JPEG of a size this server
 * takes, or no quality it encodes at fits. The header is read first, so an
 * oversized picture is refused before it is decoded.
 */
export async function reencodedFrame(bytes: Buffer, { maxBytes = MAX_FRAME_BYTES }: { maxBytes?: number } = {}): Promise<Buffer | null> {
  const opts = { limitInputPixels: MAX_FRAME_WIDTH * MAX_FRAME_HEIGHT, failOn: "error" as const }
  try {
    const meta = await sharp(bytes, opts).metadata()
    if (meta.format !== "jpeg" || (meta.pages ?? 1) !== 1) return null
    if (!meta.width || !meta.height || meta.width > MAX_FRAME_WIDTH || meta.height > MAX_FRAME_HEIGHT) return null
    // Decoded once; each quality is encoded from the same pixels.
    const { data, info } = await sharp(bytes, opts).raw().toBuffer({ resolveWithObject: true })
    for (const quality of FRAME_QUALITIES) {
      const encoded = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).jpeg({ quality }).toBuffer()
      if (encoded.length <= maxBytes) return encoded
    }
    return null
  } catch {
    return null
  }
}

/** Storage failed after some of an answer's images were stored: `stored` of them are (and count against the budget). */
export class FramesNotStoredError extends Error {
  constructor(
    readonly stored: number,
    readonly cause: unknown,
  ) {
    super(`editor agent frames: ${stored} stored before storage failed`)
    this.name = "FramesNotStoredError"
  }
}

/** How many images a stored answer holds: its frames and its sheet. */
export function storedImageCount(stored: StoredFrames): number {
  return stored.urls.length + (stored.sheetUrl ? 1 : 0)
}

/** Checks, asks the upload policy about, and stores the frames of one command's answer. */
export function createFrameStore(deps: Partial<FrameStoreDeps> = {}): FrameStore {
  const { policy, upload, now } = { ...DEFAULT_DEPS, ...deps }
  return async ({ sessionId, commandId, userId, images }) => {
    if (images.frames.length === 0 || images.frames.length > MAX_FRAMES) {
      throw new EditorAgentRefusal("frames_refused", { frames: images.frames.length })
    }
    const named = [
      ...images.frames.map((b64, n) => ({ b64, name: `${n}` })),
      ...(images.sheet !== undefined ? [{ b64: images.sheet, name: "sheet" }] : []),
    ]
    const decoded: Array<{ name: string; bytes: Buffer }> = []
    for (const { b64, name } of named) {
      const sent = frameBytesOf(b64)
      const bytes = sent ? await reencodedFrame(sent) : null
      if (!bytes) throw new EditorAgentRefusal("frames_refused", { image: name })
      decoded.push({ name, bytes })
    }
    // Every image is asked before any is stored: a refused one stores nothing.
    for (const { name, bytes } of decoded) {
      const decision = await policy({
        kind: "image",
        lane: "editor-frame",
        mime: "image/jpeg",
        sizeBytes: bytes.length,
        userId,
        filename: `${name}.jpg`,
        buffer: bytes,
      })
      if (!decision.allow) throw new EditorAgentRefusal("upload_blocked", decision.reason ? { policyMessage: decision.reason } : {})
    }
    const folder = `${EDITOR_FRAMES_TMP_PREFIX}/${sessionId}/${commandId}`
    // Settled one by one, so a failure says how many did reach storage (they are charged; the sweep removes them).
    const settled = await Promise.allSettled(
      decoded.map(({ name, bytes }) => upload(bytes, `${folder}/${name}-${randomBytes(8).toString("hex")}.jpg`, "image/jpeg")),
    )
    const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected")
    if (failed) throw new FramesNotStoredError(settled.filter((s) => s.status === "fulfilled").length, failed.reason)
    const stored = settled.map((s) => (s as PromiseFulfilledResult<string>).value)
    const sheetUrl = images.sheet !== undefined ? stored[stored.length - 1] : undefined
    // What the agent sees inline is what was stored, never the bytes as the tab sent them.
    const inlineBytes = images.sheet !== undefined ? decoded[decoded.length - 1].bytes : images.frames.length === 1 ? decoded[0].bytes : undefined
    const inline = inlineBytes?.toString("base64")
    return {
      urls: stored.slice(0, images.frames.length),
      ...(sheetUrl ? { sheetUrl } : {}),
      expiresAt: now() + FRAMES_KEEP_HOURS * 3_600_000,
      ...(inline ? { image: { mimeType: "image/jpeg" as const, data: inline } } : {}),
    }
  }
}

let defaultStore: FrameStore | null = null

export function editorAgentFrames(): FrameStore {
  defaultStore ??= createFrameStore()
  return defaultStore
}
