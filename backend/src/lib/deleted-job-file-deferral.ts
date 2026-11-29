/**
 * A delete for good's files, put on the storage-delete retry list before they
 * are removed (decided 2026-11-23). The removal (lib/deleted-job-files.ts) runs
 * after the delete has answered; a process that stops before it finishes
 * (a deploy, a crash) would otherwise leave those files in storage with
 * nothing left that names them. So the delete first writes each file it
 * leaves to remove as a `storage_delete_retries` record (migration 496, source
 * `job-delete`, its job, and — for a file whose charge the removal gives back —
 * whose storage gets it back, `give_back_to`, migration 863). The removal
 * then takes off the records of what it settled (removed, or kept on purpose)
 * and leaves the rest: a file it could not check, or whose delete storage did
 * not confirm. The retry pass (lib/storage-delete-retries.ts) runs the same
 * check on a `job-delete` record, deletes what nothing uses, and gives back
 * what it deletes.
 *
 * A record is written with `last_attempt_at` set to its own moment, so the
 * retry pass leaves it for a day (`MIN_HOURS_BETWEEN_ATTEMPTS`): it never
 * races the removal that wrote it, and a give-back happens only in the path
 * that deleted the file (a file already gone gives nothing back to either).
 * A key already on the list keeps its record as it is (never overwritten).
 * The records go in one upsert per `ROWS_PER_WRITE` files.
 *
 * ONLY ON A DATABASE WITH `give_back_to` (migration 863). Staging and
 * production share one database, and the retry pass of an earlier release
 * treats every `job-delete` record as one whose file was already checked (its
 * first delete failed after the check). A record written here is written
 * BEFORE the check, so on a database without the column nothing is written,
 * and the delete behaves as it did before this list existed (`unsupported`):
 * the column arrives with the release that reads these records.
 *
 * Never throws: a write that fails is logged, and the removal still runs (that
 * delete's files are then as durable as before this existed).
 */
import { supabase } from "./supabase.js"
import { isMissingColumnError, isMissingTableError } from "./postgrest-errors.js"
import { publicUrlOfKey, STORAGE_DELETE_RETRIES_TABLE as TABLE } from "./storage-delete.js"

interface Logger {
  warn(fields: Record<string, unknown>, message: string): void
}

/** What a delete wrote on the retry list: the moment, and the keys whose record is this delete's. */
export interface Deferral {
  readonly stamp: string
  readonly keys: ReadonlySet<string>
}

/**
 * What writing a delete's files on the retry list did:
 *   - `written`: the records of `deferral.keys` are on it, with their owners;
 *   - `none`: nothing is (nothing to write, or the write failed): a file whose
 *     first delete fails is recorded by the storage funnel, with no owner;
 *   - `unsupported`: this database has no `give_back_to` (migration 863), or no
 *     retry list: nothing is written, and the delete behaves as before this
 *     list existed — no retry pass gives a charge back there, so the removal
 *     gives back what it leaves to the retry pass at its first try.
 */
export type DeferralWrite =
  | { readonly status: "written"; readonly deferral: Deferral }
  | { readonly status: "none" }
  | { readonly status: "unsupported" }

export const NO_DEFERRAL: DeferralWrite = { status: "none" }
const UNSUPPORTED: DeferralWrite = { status: "unsupported" }

export interface DeferredFile {
  readonly key: string
  readonly jobId: string
  /** The owner whose storage gets the file's charge back when it is deleted; null for none. */
  readonly giveBackTo: string | null
}

/** Files one upsert writes: a project delete can answer thousands. */
const ROWS_PER_WRITE = 1000
/** Keys one clear names (they go in the request's address). */
const KEYS_PER_CLEAR = 100

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function warn(logger: Logger | undefined, fields: Record<string, unknown>, message: string): void {
  if (logger) logger.warn(fields, message)
  else console.warn(`[deleted-job-file-deferral] ${message}`, fields)
}

/** A database without migration 863's column (or without the list itself). */
function unsupportedHere(error: { code?: string | null; message?: string | null }): boolean {
  return isMissingTableError(error) || isMissingColumnError(error)
}

/**
 * Writes `files` on the retry list, each a new record unless its key already
 * has one (see `DeferralWrite`).
 */
export async function writeDeferral(files: readonly DeferredFile[], logger?: Logger): Promise<DeferralWrite> {
  if (files.length === 0) return NO_DEFERRAL
  const stamp = new Date().toISOString()
  const written = new Set<string>()
  for (const chunk of chunks(files, ROWS_PER_WRITE)) {
    const rows = chunk.map((f) => ({
      r2_key: f.key,
      url: publicUrlOfKey(f.key),
      source: "job-delete",
      job_id: f.jobId,
      failed_at: stamp,
      last_attempt_at: stamp,
      give_back_to: f.giveBackTo,
    }))
    const { data, error } = await supabase.from(TABLE).upsert(rows, { onConflict: "r2_key", ignoreDuplicates: true }).select("r2_key")
    if (error) {
      // Never written without the column: see the note at the top.
      if (written.size === 0 && unsupportedHere(error)) return UNSUPPORTED
      warn(logger, { files: files.length, error: error.code ?? "error" }, "a deleted job's files could not be put on the retry list; they are removed now, without that record")
      break
    }
    for (const row of (data ?? []) as Array<{ r2_key?: unknown }>) if (typeof row.r2_key === "string") written.add(row.r2_key)
  }
  return written.size > 0 ? { status: "written", deferral: { stamp, keys: written } } : NO_DEFERRAL
}

/**
 * Takes the deferral's records of `keys` off the retry list — only a record
 * still this deferral's (a failed delete since moved its moment, and stays).
 * Never throws: a record left behind is checked again by the retry pass, which
 * finds the file gone or still in use.
 */
export async function clearDeferral(deferral: Deferral, keys: readonly string[], logger?: Logger): Promise<void> {
  const mine = [...new Set(keys)].filter((key) => deferral.keys.has(key))
  for (const chunk of chunks(mine, KEYS_PER_CLEAR)) {
    try {
      const { error } = await supabase.from(TABLE).delete().in("r2_key", chunk).eq("failed_at", deferral.stamp)
      if (error) throw new Error(error.message)
    } catch (err) {
      warn(logger, { keys: chunk.length, err: err instanceof Error ? err.message : String(err) }, "a deleted job's settled files stay on the retry list; the retry pass checks them again")
      return
    }
  }
}
