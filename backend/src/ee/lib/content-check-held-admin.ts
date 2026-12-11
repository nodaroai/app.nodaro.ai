/**
 * Admin → Content Check: a blocked result's held files (lib/content-check-hold.ts,
 * decided 2026-12-09), as the two admin routes serve them.
 *
 *  - The manifest says how many files a check holds, of what kind and size,
 *    the hold's state and its expiry. Never a key, a source key or an
 *    address: the keys' random part is what keeps a held file unreachable.
 *  - One file is served only while its record holds it (`held`, before its
 *    expiry), only at a key in the exact shape the hold writes for that
 *    record's job, and only after its `admin_actions` row is written: a view
 *    is never unrecorded (an audit row that cannot be written refuses the view).
 *  - It is served as one of a few media types inline, never one a browser
 *    would run (an SVG or a page runs script on the API's origin in an
 *    admin's session); anything else goes out as a download.
 */
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import type { HeldSource, HeldState, HoldRecord } from "../../lib/content-check-hold.js"
import { isContentCheckHeldKeyOf, jobIdOfContentCheckHeldKey } from "../../lib/held-keys.js"

export type HeldFileKind = "image" | "video" | "audio" | "other"

/** One held file, as the page lists it. */
export interface HeldFileView {
  readonly index: number
  readonly kind: HeldFileKind
  readonly sizeBytes: number | null
  /** Whether a held copy exists (false: its source was gone, or its copy failed; it was deleted all the same). */
  readonly held: boolean
  /** The job's own output, or a file its video store kept beside it (an original, a raw clip). */
  readonly from: HeldSource["from"]
}

export interface HeldManifest {
  readonly state: HeldState
  readonly heldUntil: string | null
  readonly purgedAt: string | null
  /** How many files the hold names; `heldCount` of them have a held copy. */
  readonly count: number
  readonly heldCount: number
  readonly files: readonly HeldFileView[]
}

const EXT_KIND: Readonly<Record<string, HeldFileKind>> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", avif: "image",
  mp4: "video", webm: "video", mov: "video", m4v: "video",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", aac: "audio",
}

function kindOf(source: HeldSource): HeldFileKind {
  const type = (source.contentType ?? "").split(";")[0]!.trim().toLowerCase()
  if (type.startsWith("image/")) return "image"
  if (type.startsWith("video/")) return "video"
  if (type.startsWith("audio/")) return "audio"
  const ext = source.source.slice(source.source.lastIndexOf(".") + 1).toLowerCase()
  return EXT_KIND[ext] ?? "other"
}

/** The manifest of a record's hold: counts, kinds, sizes, state and expiry, never a key. */
export function heldManifestOf(record: HoldRecord): HeldManifest {
  const files = record.sources.map((source, index): HeldFileView => ({
    index,
    kind: kindOf(source),
    sizeBytes: typeof source.bytes === "number" ? source.bytes : null,
    held: source.held === true,
    from: source.from,
  }))
  return {
    state: record.state,
    heldUntil: record.heldUntil,
    purgedAt: record.purgedAt,
    count: files.length,
    heldCount: files.filter((f) => f.held).length,
    files,
  }
}

/**
 * The key of file `index` of a record, when it may be served now: the record
 * holds it (`held`, its copy exists, before `held_until`), and the key is in
 * the exact shape the hold writes for the record's job (for a record whose job
 * was deleted since, the shape alone). Null otherwise.
 */
export function viewableHeldKey(record: HoldRecord, index: number, now = Date.now()): string | null {
  if (record.state !== "held") return null
  if (record.heldUntil === null || Date.parse(record.heldUntil) <= now) return null
  const source = record.sources[index]
  const key = record.keys[index]
  if (!source || source.held !== true || typeof key !== "string") return null
  const shaped = record.jobId ? isContentCheckHeldKeyOf(record.jobId, key) : jobIdOfContentCheckHeldKey(key) !== null
  return shaped ? key : null
}

/** The action an admin's view of a held file is recorded under. */
export const HELD_VIEW_ACTION = "content_check_held_view"

/**
 * An admin's view of one held file, written to `admin_actions` BEFORE any byte
 * is served. Throws when it cannot be written: the route then serves nothing
 * (503).
 */
export async function recordHeldView(adminId: string, checkId: string, jobId: string | null, index: number, range: string | null): Promise<void> {
  const { error } = await supabase.from("admin_actions").insert({
    admin_user_id: adminId,
    action: HELD_VIEW_ACTION,
    target_type: "content_check",
    target_id: checkId,
    payload: { jobId, index, range, env: getRuntimeEnv() },
  })
  if (error) throw new Error(`Could not write the audit row: ${error.message}`)
}

/** The media types a held file is shown inline as; nothing a browser runs (no SVG, no page, no script). */
const INLINE_TYPES: ReadonlySet<string> = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "video/mp4", "video/webm", "video/quicktime",
  "audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/ogg", "audio/aac",
])

/** How a held file is served: one of `INLINE_TYPES` inline, anything else as a download of unknown type. */
export function servedTypeOf(stored: string | null): { readonly contentType: string; readonly disposition: "inline" | "attachment" } {
  const type = (stored ?? "").split(";")[0]!.trim().toLowerCase()
  return INLINE_TYPES.has(type) ? { contentType: type, disposition: "inline" } : { contentType: "application/octet-stream", disposition: "attachment" }
}

/** A single byte range as a viewer asks for one (`bytes=a-b`, `bytes=a-`, `bytes=-n`); anything else is not passed on. */
export function singleRangeOf(header: unknown): string | null {
  return typeof header === "string" && /^bytes=(\d+-\d*|-\d+)$/.test(header.trim()) ? header.trim() : null
}
