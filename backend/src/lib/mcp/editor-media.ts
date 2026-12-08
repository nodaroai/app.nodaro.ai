/**
 * The files `editor_add_media` puts in the person's editor: Media asset ids
 * the agent names, resolved here, as the caller, to the stored file's address,
 * name and type. The agent never gives an address: the tab fetches what it is
 * told to add, so the address comes only from the caller's own rows.
 *
 * An id is an upload (`assets`) or a finished generation (`jobs`), as every
 * other `*_asset_id` argument takes (`asset-resolver.ts`). Ownership is part of
 * each query, so an id of another account's file and an id that names nothing
 * read the same (`not_found`): the answer says nothing about files that are not
 * the caller's. A file in the Trash, or under a content restriction, is not
 * found either.
 */
import { resolveUploadMime } from "../../utils/file-validation.js"
import { RESTRICTED_ASSET_COLUMN, RESTRICTED_JOB_COLUMN } from "../content-restrictions-column.js"
import { TRASHED_JOB_COLUMN } from "../public-job-data.js"
import { supabase } from "../supabase.js"
import { jobTypeGives, type AssetKind } from "./asset-resolver.js"

export interface EditorMediaItem {
  assetId: string
  /** The stored file's address. The server checks it is this deployment's own storage. */
  url: string
  name: string
  mime: string
}

/**
 * Why an id was not resolved: it names no file of the caller's, its
 * generation has no image, video or audio (yet), or the file is not one.
 */
export type EditorMediaRefusalReason = "not_found" | "no_media_yet" | "not_media"

export interface EditorMediaRefusal {
  assetId: string
  reason: EditorMediaRefusalReason
}

export interface EditorMediaResolution {
  /** In the order asked, one per id asked (an id named twice is added twice). */
  items: EditorMediaItem[]
  refused: EditorMediaRefusal[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A generation that gives a video and a sound (a voice changed over a video) goes in as the video. */
const JOB_KIND_ORDER: readonly AssetKind[] = ["video", "image", "audio"]
const URL_FIELD: Readonly<Record<AssetKind, string>> = { image: "imageUrl", video: "videoUrl", audio: "audioUrl" }
const DEFAULT_MIME: Readonly<Record<AssetKind, string>> = { image: "image/png", video: "video/mp4", audio: "audio/mpeg" }
/** The type shape the editor session route takes. */
const MIME_SHAPE = /^(image|video|audio)\/[A-Za-z0-9.+-]{1,100}$/
/** Containers that hold either sound or picture: their subtype stands for both kinds. */
const EITHER_KIND = new Set(["webm", "mp4", "ogg"])
const NAME_MAX = 255

const isKind = (value: unknown): value is AssetKind => value === "image" || value === "video" || value === "audio"

/** The last path segment of an address, decoded where it can be. */
function fileNameOf(url: string): string {
  let path = url
  try {
    path = new URL(url).pathname
  } catch {
    // not an absolute address: its own last segment
  }
  const last = path.split("/").filter(Boolean).pop() ?? ""
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".")
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ""
}

/** The file's type for the editor: the stored one when it is of this kind, else by its extension, else the kind's usual one. */
export function editorMimeOf(kind: AssetKind, stored: string | null | undefined, fileName: string): string {
  const resolved = resolveUploadMime(stored ?? "", fileName)
  if (MIME_SHAPE.test(resolved) && resolved.startsWith(`${kind}/`)) return resolved
  const subtype = resolved.split("/")[1] ?? ""
  if (EITHER_KIND.has(subtype)) return `${kind}/${subtype}`
  return DEFAULT_MIME[kind]
}

/** A name the editor can show: the file's own, else the generation's type and the id's first characters. */
function nameOf(stored: string | null | undefined, fallbackStem: string, id: string, url: string, kind: AssetKind, mime: string): string {
  const own = (stored ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  if (own) return Array.from(own).slice(0, NAME_MAX).join("")
  const ext = extensionOf(fileNameOf(url)) || (mime.split("/")[1] ?? kind)
  return `${fallbackStem}-${id.slice(0, 8)}.${ext}`.slice(0, NAME_MAX)
}

interface JobRow {
  id: string
  job_type: string | null
  output_data: Record<string, unknown> | null
}

interface AssetRow {
  id: string
  type: string | null
  filename: string | null
  mime_type: string | null
  r2_url: string | null
}

function fromJob(row: JobRow, assetId: string): EditorMediaItem | EditorMediaRefusalReason {
  const jobType = row.job_type ?? ""
  const output = row.output_data ?? {}
  for (const kind of JOB_KIND_ORDER) {
    if (!jobTypeGives(jobType, kind)) continue
    const url = output[URL_FIELD[kind]]
    if (typeof url !== "string" || url.length === 0) continue
    const mime = editorMimeOf(kind, null, fileNameOf(url))
    return { assetId, url, mime, name: nameOf(null, jobType || kind, row.id, url, kind, mime) }
  }
  return "no_media_yet"
}

function fromAsset(row: AssetRow, assetId: string): EditorMediaItem | EditorMediaRefusalReason {
  if (!isKind(row.type)) return "not_media"
  if (!row.r2_url) return "not_found"
  const fileName = row.filename ?? fileNameOf(row.r2_url)
  const mime = editorMimeOf(row.type, row.mime_type, fileName)
  return { assetId, url: row.r2_url, mime, name: nameOf(row.filename, row.type, row.id, row.r2_url, row.type, mime) }
}

/**
 * Resolves the ids for `userId`. Throws only when the database cannot be read;
 * an id that resolves to nothing is listed in `refused`, never thrown.
 */
export async function resolveEditorMedia(userId: string, assetIds: readonly string[]): Promise<EditorMediaResolution> {
  const wanted = [...new Set(assetIds.filter((id) => UUID.test(id)).map((id) => id.toLowerCase()))]
  const found = new Map<string, EditorMediaItem | EditorMediaRefusalReason>()

  if (wanted.length > 0) {
    const jobs = await supabase
      .from("jobs")
      .select("id, job_type, output_data")
      .in("id", wanted)
      .eq("user_id", userId)
      .is(TRASHED_JOB_COLUMN, null)
      .is(RESTRICTED_JOB_COLUMN, null)
    if (jobs.error) throw new Error(`Failed to read the files: ${jobs.error.message}`)
    for (const row of (jobs.data ?? []) as JobRow[]) found.set(row.id.toLowerCase(), fromJob(row, row.id))
  }

  const rest = wanted.filter((id) => !found.has(id))
  if (rest.length > 0) {
    const assets = await supabase
      .from("assets")
      // fileless-read: a lookup by id; a row with no address is refused in fromAsset
      .select("id, type, filename, mime_type, r2_url")
      .in("id", rest)
      .eq("user_id", userId)
      .is(RESTRICTED_ASSET_COLUMN, null)
    if (assets.error) throw new Error(`Failed to read the files: ${assets.error.message}`)
    for (const row of (assets.data ?? []) as AssetRow[]) found.set(row.id.toLowerCase(), fromAsset(row, row.id))
  }

  const items: EditorMediaItem[] = []
  const refused: EditorMediaRefusal[] = []
  for (const assetId of assetIds) {
    const hit = UUID.test(assetId) ? found.get(assetId.toLowerCase()) : undefined
    if (hit === undefined) refused.push({ assetId, reason: "not_found" })
    else if (typeof hit === "string") refused.push({ assetId, reason: hit })
    else items.push({ ...hit, assetId })
  }
  return { items, refused }
}
