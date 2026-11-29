/**
 * Whether anything still uses a file of a job deleted for good (decided
 * 2026-11-23): the one check a deleted job's deliverable passes before it is
 * removed — its preview, images, thumbnails, audio, a set's pictures, any other
 * file its output names — asked by the delete itself (lib/deleted-job-files.ts)
 * and again by the storage-delete retry pass before it retries one
 * (lib/storage-delete-retries.ts, source "job-delete").
 *
 * A job's addresses are copied verbatim into places that have no other index:
 * a duplicated or copied workflow's nodes and settings (Studio's
 * `settings.studio` among them), a published app's snapshot, a run's node
 * states, a view link's snapshot, a character's, location's or creature's
 * pictures, another job's input, a Library item's metadata and companion files, and the other
 * places the lookup migration lists (`*_file_tokens_named_anywhere.sql`). Each
 * of them is read by the names of the files it holds (798's
 * `named_file_tokens`), and the check asks all of them at once. Seven places
 * have their index on those names (migrations 800 to 806); the other places'
 * index builds are deferred (decided 2026-11-29: they exceeded the migration
 * statement limit on production-sized tables), so until they are built the
 * lookup reads those tables whole, and the removal stays off
 * (DELETED_JOB_FILE_REMOVAL). A file is KEPT when:
 *   - the deployment deletes nothing (STORAGE_DELETES=skip);
 *   - storage would refuse its key outright (a retained image or video);
 *   - its key does not read as exactly one file name (`fileTokenOfKey`): no
 *     index could tell it is unused;
 *   - a Library row of any user names it, or, for a kept original, the preview
 *     it was kept beside (the original goes with that item, lib/asset-delete.ts);
 *   - it is held as evidence of a complaint;
 *   - our relay target made it;
 *   - an unfinished job (its input, output, record or cover) or a running run
 *     (its node states, graph and inputs) names its job, by id: every name of
 *     the job's files carries it (`in_flight_rows_naming`). Asked FIRST: a job
 *     or run settles by writing its status, so one that settles between the
 *     two questions is seen by the second;
 *   - any settled row of any place names it (`file_tokens_named_anywhere`),
 *     whoever owns the row: another job's input or output, a copy of a
 *     workflow, a snapshot, an entity's picture, a Library item's thumbnail,
 *     any user's video-editor project or version (by the names the backend
 *     recorded with its content, migration 858; while any project's names are
 *     not read yet, every file is kept).
 * Any lookup that fails throws, and the caller keeps every file it asked
 * about; a lookup the database does not have yet (staging ahead of `main`)
 * throws `DeliverableLookupUnavailableError`, so a caller can tell it apart.
 *
 * WHAT THIS CANNOT SEE. A row written after the check and before the storage
 * delete, naming the file for the first time (a copy made in that moment). A
 * name with one of its own characters percent-escaped.
 */
import { supabase } from "./supabase.js"
import { keysHeldByOtherLibraryRows } from "./key-ownership.js"
import { heldAmong } from "./legal-hold.js"
import { relayOwnedKeysStrict } from "./asset-delete.js"
import { isRetryableDeleteKey } from "./storage-delete.js"
import { storageDeletesSkipped } from "./storage-deletes-setting.js"
import { fileTokenOfKey } from "./named-file-tokens.js"
import { isKeptOriginalKey, previewKeyOfKeptOriginal } from "./video-original-keys.js"
import { isMissingFunctionError } from "./postgrest-errors.js"

/** The lookup migration: which file names any settled row of any place names. */
export const NAMED_ANYWHERE_FN = "file_tokens_named_anywhere"
/** The lookup migration: which job ids an unfinished job or a running run names. */
export const IN_FLIGHT_ROWS_FN = "in_flight_rows_naming"
/**
 * Names per lookup call: the lookup asks each place once for all of them, so
 * fewer, larger calls cost less (a few hundred names is a small request).
 */
const NAMES_PER_CALL = 500
/** Job ids per in-flight call: each is read against the unfinished rows' text. */
const IDS_PER_CALL = 100

/** A lookup the database does not have yet (staging runs this code before `main` applies its migration). */
export class DeliverableLookupUnavailableError extends Error {
  readonly code = "deliverable_lookup_unavailable" as const
  constructor(fn: string) {
    super(`${fn} is not on this database yet`)
    this.name = "DeliverableLookupUnavailableError"
  }
}

/** Why a deliverable stayed. */
export type DeliverableKeptBecause =
  | "storage-deletes-off"
  | "not-deletable"
  | "not-indexable"
  | "library"
  | "held"
  | "relay"
  | "in-flight"
  | "named-elsewhere"

/** One file of a deleted job. */
export interface DeliverableFile {
  readonly key: string
  /** The job whose key family it is in. */
  readonly jobId: string
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** The values among `values` the function answers, `perCall` at a time. Throws on a failed call. */
async function answered(fn: string, arg: string, values: readonly string[], perCall: number): Promise<Set<string>> {
  const out = new Set<string>()
  for (const chunk of chunks([...new Set(values)], perCall)) {
    const { data, error } = await supabase.rpc(fn, { [arg]: chunk })
    if (error && isMissingFunctionError(error)) throw new DeliverableLookupUnavailableError(fn)
    if (error) throw new Error(`${fn} failed: ${error.message ?? "unknown error"}`)
    for (const v of (data ?? []) as unknown[]) if (typeof v === "string") out.add(v.toLowerCase())
  }
  return out
}

/**
 * The files among `files` that something may still use, each with why (see
 * the note at the top); every other file may be removed. Throws when a lookup
 * fails: the caller keeps every file then.
 */
export async function deliverablesStillInUse(files: readonly DeliverableFile[]): Promise<Map<string, DeliverableKeptBecause>> {
  const kept = new Map<string, DeliverableKeptBecause>()
  const byKey = new Map<string, DeliverableFile>()
  for (const file of files) if (!byKey.has(file.key)) byKey.set(file.key, file)
  let pending = [...byKey.keys()]
  const keep = (keys: Iterable<string>, why: DeliverableKeptBecause): void => {
    const gone = new Set(keys)
    if (gone.size === 0) return
    for (const key of gone) if (!kept.has(key)) kept.set(key, why)
    pending = pending.filter((key) => !gone.has(key))
  }
  const jobOf = (key: string): string => byKey.get(key)!.jobId.toLowerCase()

  if (storageDeletesSkipped()) {
    keep(pending, "storage-deletes-off")
    return kept
  }
  keep(pending.filter((key) => !isRetryableDeleteKey(key)), "not-deletable")
  keep(pending.filter((key) => fileTokenOfKey(key) === null), "not-indexable")
  if (pending.length === 0) return kept

  // A Library row naming the file, or the preview a kept original was kept beside.
  const previewOf = (key: string): string | undefined => (isKeptOriginalKey(key) ? previewKeyOfKeptOriginal(key) : undefined)
  const inLibrary = await keysHeldByOtherLibraryRows([...pending, ...pending.flatMap((key) => previewOf(key) ?? [])], () => false)
  keep(pending.filter((key) => inLibrary.has(key) || inLibrary.has(previewOf(key) ?? "")), "library")
  if (pending.length > 0) keep(await heldAmong(pending), "held")
  if (pending.length > 0) keep(await relayOwnedKeysStrict(pending), "relay")

  // Unfinished rows first, then the settled indexes (see the note at the top).
  if (pending.length > 0) {
    const named = await answered(IN_FLIGHT_ROWS_FN, "p_needles", pending.map(jobOf), IDS_PER_CALL)
    keep(pending.filter((key) => named.has(jobOf(key))), "in-flight")
  }
  if (pending.length > 0) {
    const named = await answered(NAMED_ANYWHERE_FN, "p_tokens", pending.map((key) => fileTokenOfKey(key)!), NAMES_PER_CALL)
    keep(pending.filter((key) => named.has(fileTokenOfKey(key)!)), "named-elsewhere")
  }

  return kept
}
