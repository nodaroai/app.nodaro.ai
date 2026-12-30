import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../../lib/supabase.js"
import { listObjectsByPrefix } from "../../../lib/storage.js"
import { deleteKeysRecordingFailures } from "../../../lib/storage-delete.js"
import { keysUserMayDelete } from "../../../lib/key-ownership.js"
import { ownedJobOutputFiles, r2KeyFromUrl } from "../../../lib/job-output-keys.js"
import { serverOutputOf, withServerOutput } from "../../../lib/job-server-output.js"
import { isOwnedObjectKey } from "../../../lib/job-policy-outputs.js"
import { editorProjectsStore } from "../editor-projects/bucket.js"

/**
 * The stored files of one account, found BEFORE the account is deleted: the
 * rows that name most of them (library items, job outputs, video-editor
 * projects) go with the account, and nothing could find those files again.
 *
 * Two kinds of place:
 *   - folders named by the account id (uploads, clones, exports, covers,
 *     preset previews, Telegram media, a character's training set). Every
 *     object in them is the account's own.
 *   - files named by the account's rows (its library items and its jobs'
 *     outputs). These go through the same ownership rule every user delete
 *     uses (`keysUserMayDelete`): a file another account also uses (a
 *     community clone, a shared workspace) is kept, and counted.
 *
 * Not here, on purpose: Scene3D artifacts and retained image/video copies.
 * Deleting their rows (the account's cascade) queues their bytes for the
 * cleanup that already owns them (migrations 389, 396, 400). Files under
 * legal hold, `held/` and `evidence/` are never deleted by the storage layer;
 * an account under legal hold is refused before anything runs.
 */

/** Upload kinds the server writes under `uploads/<kind>/<userId>/` (lib/mcp/tools/upload.ts, lib/large-upload-keys.ts). */
const UPLOAD_KINDS = ["image", "video", "audio"] as const

/** Folders of the main bucket named by the account id. */
export function accountPrefixes(userId: string): string[] {
  return [
    ...UPLOAD_KINDS.map((k) => `uploads/${k}/${userId}/`),
    ...UPLOAD_KINDS.map((k) => `uploads/handoff/${k}/${userId}/`),
    `user-clones/${userId}/`,
    `exports/${userId}/`,
    `job-covers/${userId}/`,
    `node-presets/${userId}/`,
    `telegram/${userId}/`,
  ]
}

const PAGE = 500

export interface StoragePlan {
  /** Main-bucket folders listed (the account's own and its characters' training sets). */
  readonly prefixes: readonly string[]
  /** Main-bucket keys to delete: every object in those folders, and the row-named files provably theirs alone. */
  readonly keys: readonly string[]
  /** Row-named files kept because another account also uses them (or they cannot be shown to be theirs alone). */
  readonly keptShared: number
  /** Video-editor project files in their private bucket. */
  readonly editorKeys: readonly string[]
  /** Whether the video-editor bucket is configured here (its files are not deletable without it). */
  readonly editorBucket: boolean
}

export interface StorageOutcome {
  readonly deleted: number
  /** Keys storage did not confirm gone; recorded for the retry pass. */
  readonly failed: readonly string[]
  /** Kept by the storage layer itself (a kept prefix, legal hold, deletes switched off on this deployment). */
  readonly kept: number
  readonly editorDeleted: number
  readonly editorFailed: number
}

async function pagedIds<T extends { id: string }>(
  read: (afterId: string | null) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  what: string,
): Promise<T[]> {
  const out: T[] = []
  let after: string | null = null
  for (;;) {
    const { data, error } = await read(after)
    if (error) throw new Error(`${what} could not be read: ${error.message}`)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
    after = rows[rows.length - 1]!.id
  }
}

/** The files the account's library items name. */
async function assetKeys(userId: string): Promise<string[]> {
  const rows = await pagedIds<{ id: string; r2_key: string | null; r2_url: string | null; metadata: unknown }>((after) => {
    // restricted-read: erasing the account deletes every file it holds (an account under legal hold is refused first).
    // fileless-read: reads only the file addresses to delete; a row with no file adds none.
    // companions-read: the thumbnail is read from metadata and deleted with its file; the rows themselves go with the account.
    const q = supabase.from("assets").select("id, r2_key, r2_url, metadata").eq("user_id", userId)
    return (after ? q.gt("id", after) : q).order("id").limit(PAGE)
  }, "The library items")
  const keys: string[] = []
  for (const r of rows) {
    if (r.r2_key) keys.push(r.r2_key)
    const fromUrl = r.r2_url ? r2KeyFromUrl(r.r2_url) : null
    if (fromUrl) keys.push(fromUrl)
    const thumb = (r.metadata as { thumbnail_url?: unknown } | null)?.thumbnail_url
    const thumbKey = typeof thumb === "string" ? r2KeyFromUrl(thumb) : null
    if (thumbKey) keys.push(thumbKey)
  }
  return keys
}

/** The files the account's jobs made: their outputs, held outputs and the server's own record, each in its job's key family. */
async function jobKeys(userId: string): Promise<string[]> {
  const rows = await pagedIds<{ id: string; output_data: unknown; restricted_output_data: unknown; server_output?: unknown }>(
    (after) =>
      withServerOutput("id, output_data, restricted_output_data", (cols) => {
        // trash-read: erasing the account deletes every job file, the Trash included.
        const q = supabase.from("jobs").select(cols).eq("user_id", userId)
        return (after ? q.gt("id", after) : q).order("id").limit(PAGE)
      }),
    "The jobs",
  )
  const keys: string[] = []
  for (const r of rows) {
    for (const f of ownedJobOutputFiles(r.id, [r.output_data, r.restricted_output_data]).files) keys.push(f.key)
    const stored = serverOutputOf(r.server_output).stored ?? {}
    for (const key of Object.keys(stored)) if (isOwnedObjectKey(r.id, key)) keys.push(key)
  }
  return keys
}

/** A character's training set: `character-training/<characterId>/` (lib/character-lora.ts). */
async function characterPrefixes(userId: string): Promise<string[]> {
  const rows = await pagedIds<{ id: string }>((after) => {
    const q = supabase.from("characters").select("id").eq("user_id", userId)
    return (after ? q.gt("id", after) : q).order("id").limit(PAGE)
  }, "The characters")
  return rows.map((r) => `character-training/${r.id}/`)
}

async function editorProjectKeys(userId: string): Promise<string[]> {
  const projects = await pagedIds<{ id: string; blob_key: string | null }>((after) => {
    const q = supabase.from("editor_projects").select("id, blob_key").eq("user_id", userId)
    return (after ? q.gt("id", after) : q).order("id").limit(PAGE)
  }, "The video-editor projects")
  const keys = projects.flatMap((p) => (p.blob_key ? [p.blob_key] : []))
  for (let i = 0; i < projects.length; i += 100) {
    const ids = projects.slice(i, i + 100).map((p) => p.id)
    const { data, error } = await supabase.from("editor_project_versions").select("blob_key").in("project_id", ids)
    if (error) throw new Error(`The video-editor versions could not be read: ${error.message}`)
    for (const v of (data ?? []) as { blob_key: string | null }[]) if (v.blob_key) keys.push(v.blob_key)
  }
  return keys
}

/** Everything to delete, read while the rows that name it still exist. Throws when any part cannot be read. */
export async function planStorage(userId: string, log: FastifyBaseLogger): Promise<StoragePlan> {
  const prefixes = [...accountPrefixes(userId), ...(await characterPrefixes(userId))]
  const listed = new Set<string>()
  for (const prefix of prefixes) for (const key of await listObjectsByPrefix(prefix)) listed.add(key)

  const rowNamed = [...new Set([...(await assetKeys(userId)), ...(await jobKeys(userId))])].filter((k) => !listed.has(k))
  const theirs = rowNamed.length > 0 ? await keysUserMayDelete(userId, rowNamed) : new Set<string>()
  const keys = [...new Set([...listed, ...rowNamed.filter((k) => theirs.has(k))])]

  const editorBucket = editorProjectsStore(log) !== null
  const editorKeys = await editorProjectKeys(userId)
  return { prefixes, keys, keptShared: rowNamed.length - theirs.size, editorKeys, editorBucket }
}

/** Deletes what the plan found. A failed key is recorded for the storage layer's retry pass and reported. */
export async function deleteStorage(plan: StoragePlan, log: FastifyBaseLogger): Promise<StorageOutcome> {
  let deleted = 0
  let kept = 0
  const failed: string[] = []
  for (let i = 0; i < plan.keys.length; i += 1000) {
    const out = await deleteKeysRecordingFailures(plan.keys.slice(i, i + 1000), "account-erasure")
    deleted += out.deleted
    kept += out.kept.length
    failed.push(...out.failed)
  }
  let editorDeleted = 0
  let editorFailed = 0
  const store = plan.editorKeys.length > 0 ? editorProjectsStore(log) : null
  if (plan.editorKeys.length > 0 && !store) editorFailed = plan.editorKeys.length
  if (store) {
    for (const key of plan.editorKeys) {
      try {
        await store.delete(key)
        editorDeleted++
      } catch (err) {
        editorFailed++
        log.error({ err }, "account erasure: a video-editor file could not be deleted")
      }
    }
  }
  return { deleted, failed, kept, editorDeleted, editorFailed }
}

/** What is still in the account's own folders (the check after the erase). Throws when a folder cannot be listed. */
export async function remainingInAccountFolders(userId: string): Promise<number> {
  let n = 0
  for (const prefix of accountPrefixes(userId)) n += (await listObjectsByPrefix(prefix)).length
  return n
}
