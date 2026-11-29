import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../../lib/supabase.js"
import { isMissingColumnError, isMissingTableError } from "../../../lib/postgrest-errors.js"
import { editorProjectsStore, type EditorProjectsStore } from "./bucket.js"
import { fileNames } from "./heavy.js"
import { PROJECT_TEXT_MAX_BYTES } from "./limits.js"
import { isProjectFileKey, isVersionFileKey } from "./store.js"
import { EditorProjectRefusal } from "./refusal.js"

/**
 * The names of our stored files existing video-editor projects hold, read once
 * (decided 2026-11-23). Migration 858 records them with every save and every
 * version from then on (`named_files`); a project or version saved before has
 * none (NULL), and while any row has none a job deleted for good keeps every
 * file (`file_tokens_named_anywhere`). Their content is in the private bucket,
 * which a migration cannot read, so this pass reads it: on Cloud, once at boot
 * and whenever it finds rows left, a page at a time.
 *
 * For each row with no names: the file its row names, read and inflated on the
 * heavy-work thread, and its names written back ONLY while the row still names
 * that file and still has none (a save meanwhile wrote its own). A file that is
 * absent, not the project's own key, or does not inflate within the project cap
 * holds nothing an editor could load, so it names nothing (`{}`). A read that
 * fails leaves the row for the next pass. Never throws.
 */

const PAGE = 50
const PROJECTS = "editor_projects"
const VERSIONS = "editor_project_versions"

export interface BackfillResult {
  readonly filled: number
  readonly left: number
}

/** The names `key`'s file holds, `{}` when it holds nothing an editor can load; undefined when it cannot be read now. */
async function namesOf(store: EditorProjectsStore, key: string, ownKey: boolean): Promise<string[] | undefined> {
  if (!ownKey) return []
  let gz: Buffer | null
  try {
    gz = await store.read(key, PROJECT_TEXT_MAX_BYTES)
  } catch (err) {
    // Too large to be a project's file: nothing an editor loads.
    if (err instanceof EditorProjectRefusal) return []
    return undefined
  }
  if (gz === null) return []
  try {
    return (await fileNames(gz)) ?? []
  } catch {
    return undefined
  }
}

/** One pass over both tables. Stops at the first failed database call; what it filled stays filled. */
export async function backfillEditorProjectNames(store: EditorProjectsStore, log: FastifyBaseLogger): Promise<BackfillResult> {
  let filled = 0
  let left = 0
  try {
    // Projects (soft-deleted ones too: they can be restored).
    let after: string | null = null
    for (;;) {
      const base = supabase.from(PROJECTS).select("id, user_id, blob_key").is("named_files", null).order("id").limit(PAGE)
      const { data, error } = await (after === null ? base : base.gt("id", after))
      if (error) throw error
      const rows = (data ?? []) as Array<{ id: string; user_id: string; blob_key: string | null }>
      for (const row of rows) {
        const names = row.blob_key === null ? [] : await namesOf(store, row.blob_key, isProjectFileKey(row.user_id, row.id, row.blob_key))
        if (names === undefined) {
          left++
          continue
        }
        let write = supabase.from(PROJECTS).update({ named_files: names }).eq("id", row.id).is("named_files", null)
        write = row.blob_key === null ? write.is("blob_key", null) : write.eq("blob_key", row.blob_key)
        const { error: writeError } = await write
        if (writeError) throw writeError
        filled++
      }
      if (rows.length < PAGE) break
      after = rows[rows.length - 1]!.id
    }
    // Versions: their project's owner names the key's folder.
    after = null
    for (;;) {
      const base = supabase.from(VERSIONS).select("id, project_id, blob_key").is("named_files", null).order("id").limit(PAGE)
      const { data, error } = await (after === null ? base : base.gt("id", after))
      if (error) throw error
      const rows = (data ?? []) as Array<{ id: string; project_id: string; blob_key: string }>
      if (rows.length > 0) {
        const { data: projects, error: projectsError } = await supabase
          .from(PROJECTS)
          .select("id, user_id")
          .in("id", [...new Set(rows.map((r) => r.project_id))])
        if (projectsError) throw projectsError
        const ownerOf = new Map(((projects ?? []) as Array<{ id: string; user_id: string }>).map((p) => [p.id, p.user_id]))
        for (const row of rows) {
          const owner = ownerOf.get(row.project_id)
          const names = await namesOf(store, row.blob_key, owner !== undefined && isVersionFileKey(owner, row.project_id, row.blob_key))
          if (names === undefined) {
            left++
            continue
          }
          const { error: writeError } = await supabase.from(VERSIONS).update({ named_files: names }).eq("id", row.id).eq("blob_key", row.blob_key).is("named_files", null)
          if (writeError) throw writeError
          filled++
        }
      }
      if (rows.length < PAGE) break
      after = rows[rows.length - 1]!.id
    }
  } catch (err) {
    const e = err as { code?: string; message?: string }
    // A database without migration 858 yet (staging ahead of `main`): nothing to read.
    if (isMissingColumnError(e) || isMissingTableError(e)) return { filled, left }
    log.warn({ filled, error: e?.code ?? "error" }, "[editor-projects] reading existing projects' file names stopped; the next pass goes on")
    return { filled, left: left + 1 }
  }
  if (filled > 0 || left > 0) log.info({ filled, left }, "[editor-projects] read existing projects' file names")
  return { filled, left }
}

const RETRY_MS = 60 * 60 * 1000

/**
 * Runs the pass at boot, and again every hour while rows are left (a read that
 * failed). Cloud only, where editor projects exist; a no-op without the private
 * bucket. Returns the stop function the server's `onClose` awaits.
 */
export function startEditorProjectNamesBackfill(log: FastifyBaseLogger): () => Promise<void> {
  const store = editorProjectsStore(log)
  if (!store) return async () => {}
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let pending: Promise<void> | undefined
  const tick = (): void => {
    if (stopped) return
    pending = backfillEditorProjectNames(store, log).then((result) => {
      if (!stopped && result.left > 0) {
        timer = setTimeout(tick, RETRY_MS)
        timer.unref()
      }
    })
  }
  tick()
  return async () => {
    stopped = true
    if (timer) clearTimeout(timer)
    await pending
  }
}
