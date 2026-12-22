// @reads-none pure key arithmetic; reads no file
/**
 * Where the large-upload lane (`routes/large-upload.ts`) stores a file and its
 * poster. The key sits in the uploader's own folder, the shape the MCP upload
 * lanes already use: `uploads/<video|audio>/<userId>/<uuid>.<ext>`, the poster
 * beside it as `<same stem>_thumb.png`. The ownership proof
 * (`lib/key-ownership.ts`) reads the uploader from that folder, so the file and
 * its poster are provably the person's own from the moment they are stored —
 * before the Media record exists, and for the poster, which no record names.
 *
 * An account id that is not a uuid (none is today) falls back to the web
 * upload's shape, `uploads/<kind>s/<uuid>.<ext>`, which the proof accepts
 * through the Media record.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The object key of a large upload: `id` is the file's uuid (also its Media id), `ext` its extension. */
export function largeUploadObjectKey(userId: string, category: "video" | "audio", id: string, ext: string): string {
  if (UUID_RE.test(userId)) return `uploads/${category}/${userId.toLowerCase()}/${id}.${ext}`
  return `uploads/${category}s/${id}.${ext}`
}

/** The poster's key: beside the file, its extension replaced by `_thumb.png` (as `POST /v1/upload` names it). */
export function largeUploadPosterKey(key: string): string {
  return `${key.replace(/\.[^./]+$/, "")}_thumb.png`
}
