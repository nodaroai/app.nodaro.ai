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
 *
 * ONLY FILES THE PERSON MADE OR UPLOADED (decided 2026-12-20), the rule a
 * connected app's project save holds the media it adds to
 * (`ee/lib/editor-projects/own-media.ts`). A row of the caller's says where a
 * file is, not whose it is: an `assets` row can be a library save that only
 * records another person's file, and a generation's output can repeat an
 * address its input named. So the address each resolved row gives is judged
 * by the platform's writer proof (`judgeUrlsForRecording`,
 * lib/key-ownership.ts): a file one of the caller's jobs made, one in their
 * own upload folder, or one whose storing row is theirs. A library save of
 * their own generation passes (its key names their job); one of anyone
 * else's file does not. The address is read against the hosts the editor
 * session route reads it against (`ownStorageHosts`), and anything but a file
 * proven theirs (one off this storage included) is `not_found`, the answer an
 * id that names nothing gets. The editor is handed the address as judged: the
 * canonical address of the key proven theirs (`answer.url`), never the stored
 * spelling, so what was judged and what the tab fetches are the same.
 *
 * What the answer reveals: the two reads by id are filtered to the caller, so
 * an id of another account's row reads exactly like a missing one. A row of
 * the caller's that the proof refuses costs the judgment's reads as well;
 * that tells only of the caller's own row (which `browse_uploads` lists
 * anyway), and the judgment reads the same tables whether or not the file it
 * names is anyone's. `not_media` and `no_media_yet` say only what the
 * caller's own row holds and are given before the judgment.
 *
 * Cost: the two reads by id, then, when any row resolved to a file, one
 * judgment of the N ≤ `MAX_ADD_ITEMS` distinct addresses (`judgeKeys`): one
 * read of `jobs` (job ids the keys carry) and one of `assets` (rows naming
 * the keys; two on a database without `recorded_reference`), plus one of
 * relayed jobs where a relay is possible and one of job covers for
 * `job-covers/` keys only.
 */
import { getExtensionFromMime, resolveUploadMime } from "../../utils/file-validation.js"
import { RESTRICTED_ASSET_COLUMN, RESTRICTED_JOB_COLUMN } from "../content-restrictions-column.js"
import { judgeUrlsForRecording } from "../key-ownership.js"
import { ownStorageHosts } from "../own-storage-address.js"
import { TRASHED_JOB_COLUMN } from "../public-job-data.js"
import { supabase } from "../supabase.js"
import { jobTypeGives, type AssetKind } from "./asset-resolver.js"

export interface EditorMediaItem {
  assetId: string
  /** The stored file's address. The server checks it is this deployment's own storage. */
  url: string
  /** The file's own stored name, else `madeName`: never one the agent gives. */
  name: string
  mime: string
  /**
   * The name made for the file from its kind (or generation type) and id,
   * always ending in a media file's extension. The editor session route hands
   * the tab this one instead when the stored name reads as a web address, so a
   * person's own file is never refused for the name they gave it.
   */
  madeName: string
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

const MEDIA_TYPE = /^(image|video|audio)\//

/**
 * The extension a name made here ends in: the address's own when the uploads
 * know it as a media file's, else the one of the file's type ("audio/mpeg" is
 * "mp3", never "mpeg"), else the kind's usual one. Always a media file's
 * extension, so the editor session route never reads the name as a web
 * address (it lets a media file's name through, and nothing else dotted).
 */
function madeNameExtension(url: string, kind: AssetKind, mime: string): string {
  const own = extensionOf(fileNameOf(url))
  if (own && MEDIA_TYPE.test(resolveUploadMime("", `file.${own}`))) return own
  const ofType = getExtensionFromMime(mime)
  return ofType !== "bin" ? ofType : getExtensionFromMime(DEFAULT_MIME[kind])
}

/** A name made for a file: the generation's type (or the file's kind), the id's first characters, and a media file's extension. */
function madeNameOf(stem: string, id: string, url: string, kind: AssetKind, mime: string): string {
  return `${stem}-${id.slice(0, 8)}.${madeNameExtension(url, kind, mime)}`.slice(0, NAME_MAX)
}

/** The name the editor shows: the file's own as stored, else the one made for it. */
function nameOf(stored: string | null | undefined, made: string): string {
  const own = (stored ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  return own ? Array.from(own).slice(0, NAME_MAX).join("") : made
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
    const madeName = madeNameOf(jobType || kind, row.id, url, kind, mime)
    return { assetId, url, mime, name: nameOf(null, madeName), madeName }
  }
  return "no_media_yet"
}

function fromAsset(row: AssetRow, assetId: string): EditorMediaItem | EditorMediaRefusalReason {
  if (!isKind(row.type)) return "not_media"
  if (!row.r2_url) return "not_found"
  const fileName = row.filename ?? fileNameOf(row.r2_url)
  const mime = editorMimeOf(row.type, row.mime_type, fileName)
  const madeName = madeNameOf(row.type, row.id, row.r2_url, row.type, mime)
  return { assetId, url: row.r2_url, mime, name: nameOf(row.filename, madeName), madeName }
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

  // Only a file proven the caller's: one judgment for every address resolved, read against the session route's hosts.
  const urls = [...new Set([...found.values()].flatMap((hit) => (typeof hit === "string" ? [] : [hit.url])))]
  if (urls.length > 0) {
    let answers: Awaited<ReturnType<typeof judgeUrlsForRecording>>
    try {
      answers = await judgeUrlsForRecording(userId, urls, supabase, ownStorageHosts())
    } catch (err) {
      throw new Error(`Failed to read the files: ${err instanceof Error ? err.message : String(err)}`)
    }
    for (const [id, hit] of found) {
      if (typeof hit === "string") continue
      const answer = answers.get(hit.url)
      // The editor is handed exactly the address judged: the canonical one of the key proven theirs.
      found.set(id, answer?.kind === "owned" ? { ...hit, url: answer.url } : "not_found")
    }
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
