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
 * pictures, another job's input, a Library item's metadata and companion
 * files, and the other places the lookup migrations list. Every one of them is
 * read by the names of the files it holds; jobs, runs and app runs keep those
 * names beside each row (migration 884), read by the backend's filler
 * (lib/stored-file-names/) for every settled row (queued by 885). A file is
 * KEPT when:
 *   - the deployment deletes nothing (STORAGE_DELETES=skip);
 *   - storage would refuse its key outright (a retained image or video);
 *   - its key does not read as exactly one file name (`fileTokenOfKey`): no
 *     lookup could tell it is unused;
 *   - a Library row of any user names it, or, for a kept original, the preview
 *     it was kept beside (the original goes with that item, lib/asset-delete.ts);
 *   - it is held as evidence of a complaint;
 *   - our relay target made it;
 *   - then ONE database call per batch of names (`file_names_kept`, migration
 *     886) answers the rest, each name with why, in one snapshot (the calling
 *     statement's), asked in this order:
 *       `in-flight`: an unfinished job (its input, output, record, cover or
 *         title) or a running run (its node states, graph and inputs) names
 *         the job the file is of, by id (the name's first 36 characters);
 *       `names-unread`: a job, run or app run whose names will never be read
 *         (too large) exists, or one not read yet that the lookup does not
 *         read: stored past the size it reads, marked to be read in slices,
 *         or too long for the one whole read it makes of a row (it never
 *         reads a row in slices). Every name left is kept, FOR NOW: unlike
 *         the other reasons this is no final answer (`WAITING_ON_UNREAD_NAMES`).
 *         The callers leave such a file on the storage-delete retry list,
 *         and the retry pass asks again a day later, up to its cap of tries
 *         (lib/storage-delete-retries.ts), by when the row is usually read;
 *         a file still waiting then is given up and stays in storage. Never
 *         removed while it waits;
 *       `named-elsewhere`: any settled row of any place names it, whoever owns
 *         the row: another job's input or output, a copy of a workflow, a
 *         snapshot, an entity's picture, a Library item's thumbnail, any user's
 *         video-editor project or version. A job, run or app run is asked by
 *         its stored names, or, while its names are not read yet, by the file
 *         names themselves in its text (never by a bare job id: a run that
 *         only mentions a job keeps none of that job's files).
 *
 * WHILE MANY NAMES ARE UNREAD THE CHECK WAITS. The lookup reads every row not
 * read yet, so it is asked only while those are few: first one
 * `file_names_unread_load` call, and over `UNREAD_LOOKUP_MAX_ROWS` rows or
 * `UNREAD_LOOKUP_MAX_STORED_BYTES` of their stored bytes the check throws
 * `DeliverableLookupDeferredError` (the backfill after the release). That is a
 * `DeliverableLookupUnavailableError`, so both callers wait on it as on a
 * lookup the database does not have yet (staging ahead of `main`): the delete
 * leaves the files on the retry list, and the retry pass leaves those records
 * for its next pass. Any other lookup that fails throws, and the caller keeps
 * every file it asked about.
 *
 * WHAT THIS CANNOT SEE. A row written after the check and before the storage
 * delete, naming the file for the first time (a copy made in that moment). A
 * name with one of its own characters percent-escaped. The load and each
 * batch's lookup are separate statements: the snapshot is one per call.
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

/** Migration 886: which of the names something still names, each with why. */
export const KEPT_FN = "file_names_kept"
/** Migration 886: how many rows' file names are not read yet, and their bytes as stored. */
export const UNREAD_LOAD_FN = "file_names_unread_load"
/** Rows not read yet past which the check waits (the lookup reads each of them). */
export const UNREAD_LOOKUP_MAX_ROWS = 500
/** Their bytes as stored past which the check waits. */
export const UNREAD_LOOKUP_MAX_STORED_BYTES = 16 * 1024 ** 2
/** Names per lookup call: each place is asked once for all of them. */
export const NAMES_PER_CALL = 200

/** A lookup the database does not have yet (staging runs this code before `main` applies its migration). */
export class DeliverableLookupUnavailableError extends Error {
  readonly code = "deliverable_lookup_unavailable" as const
  constructor(fn: string, message = `${fn} is not on this database yet`) {
    super(message)
    this.name = "DeliverableLookupUnavailableError"
  }
}

/**
 * The file names of too many rows are still being read: the check waits for a
 * later pass, as for a lookup the database does not have yet (it is one).
 */
export class DeliverableLookupDeferredError extends DeliverableLookupUnavailableError {
  readonly unread: number
  readonly unreadStoredBytes: number
  constructor(load: UnreadLoad) {
    super(UNREAD_LOAD_FN, `the file names of ${load.unread} rows (${load.unreadStoredBytes} bytes stored) are not read yet`)
    this.name = "DeliverableLookupDeferredError"
    this.unread = load.unread
    this.unreadStoredBytes = load.unreadStoredBytes
  }
}

/** Why the database lookup keeps a name (`file_names_kept`'s `kept_because`). */
const LOOKUP_REASONS = ["in-flight", "names-unread", "named-elsewhere"] as const
type LookupKeptBecause = (typeof LOOKUP_REASONS)[number]

/**
 * The one reason that is no final answer: a row whose file names are not read
 * yet (and that the lookup cannot read) might name the file. Its callers leave
 * the file on the storage-delete retry list to be asked again, never keeping
 * it for good on this answer alone.
 */
export const WAITING_ON_UNREAD_NAMES: DeliverableKeptBecause = "names-unread"

/** Why a deliverable stayed. */
export type DeliverableKeptBecause =
  | "storage-deletes-off"
  | "not-deletable"
  | "not-indexable"
  | "library"
  | "held"
  | "relay"
  | LookupKeptBecause

/** One file of a deleted job. */
export interface DeliverableFile {
  readonly key: string
  /** The job whose key family it is in. */
  readonly jobId: string
}

interface UnreadLoad {
  readonly unread: number
  readonly unreadStoredBytes: number
  readonly tooLarge: number
}

let tooLargeReported = false

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** A count the database answered, or null when it is not one. */
function countOf(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null
}

/** How much is not read yet. Throws on a failed call or an answer it cannot read (never reads one as none). */
async function unreadLoad(): Promise<UnreadLoad> {
  const { data, error } = await supabase.rpc(UNREAD_LOAD_FN)
  if (error && isMissingFunctionError(error)) throw new DeliverableLookupUnavailableError(UNREAD_LOAD_FN)
  if (error) throw new Error(`${UNREAD_LOAD_FN} failed: ${error.message ?? "unknown error"}`)
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined
  const unread = countOf(row?.unread)
  const unreadStoredBytes = countOf(row?.unread_stored_bytes)
  const tooLarge = countOf(row?.too_large)
  if (unread === null || unreadStoredBytes === null || tooLarge === null) throw new Error(`${UNREAD_LOAD_FN} answered no counts`)
  return { unread, unreadStoredBytes, tooLarge }
}

/** The names among `tokens` something still names, each with why. Throws on a failed call or a reason it does not know. */
async function keptNames(tokens: readonly string[]): Promise<Map<string, LookupKeptBecause>> {
  const out = new Map<string, LookupKeptBecause>()
  for (const chunk of chunks([...new Set(tokens)], NAMES_PER_CALL)) {
    const { data, error } = await supabase.rpc(KEPT_FN, { p_tokens: chunk })
    if (error && isMissingFunctionError(error)) throw new DeliverableLookupUnavailableError(KEPT_FN)
    if (error) throw new Error(`${KEPT_FN} failed: ${error.message ?? "unknown error"}`)
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const why = row?.kept_because
      if (!LOOKUP_REASONS.includes(why as LookupKeptBecause)) throw new Error(`${KEPT_FN} answered a reason this backend does not know`)
      if (typeof row.token !== "string") throw new Error(`${KEPT_FN} answered a row without its name`)
      const token = row.token.toLowerCase()
      if (!out.has(token)) out.set(token, why as LookupKeptBecause)
    }
  }
  return out
}

/**
 * The files among `files` that something may still use, each with why (see
 * the note at the top); every other file may be removed. Throws when a lookup
 * fails (the caller keeps every file then), and `DeliverableLookupDeferredError`
 * while too many rows' file names are not read yet (the caller waits).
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
  if (pending.length === 0) return kept

  // The lookup reads every row not read yet: asked only while they are few.
  const load = await unreadLoad()
  if (load.unread > UNREAD_LOOKUP_MAX_ROWS || load.unreadStoredBytes > UNREAD_LOOKUP_MAX_STORED_BYTES) {
    throw new DeliverableLookupDeferredError(load)
  }
  if (load.tooLarge > 0 && !tooLargeReported) {
    tooLargeReported = true
    console.warn(`[deleted-job-files] ${load.tooLarge} rows' file names are too large to read: while they exist, no deleted job's file is removed (each waits on the storage-delete retry list, checked again daily up to its cap of tries, then left in storage)`)
  }
  const named = await keptNames(pending.map((key) => fileTokenOfKey(key)!))
  for (const key of pending) {
    const why = named.get(fileTokenOfKey(key)!)
    if (why) kept.set(key, why)
  }

  return kept
}
