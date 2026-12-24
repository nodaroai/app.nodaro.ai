// @reads-none talks only to the database; reads no repo file
import { supabase } from "./supabase.js"
import { deploymentPayerActive } from "./deployment-payer.js"
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "./postgrest-errors.js"

/**
 * A file's storage, reserved and returned once — keyed by the Media id the
 * file is recorded under (migration 983, `upload_storage_reservations`):
 *
 *   - `reserveFileStorage` counts the bytes once per id: a second call for
 *     the same file counts nothing (`held`), and a file already recorded
 *     counts nothing (`recorded`);
 *   - `returnFileStorage` gives them back once, and only while no Media row
 *     has the id — so a caller whose return succeeded knows nothing names the
 *     file and may remove it;
 *   - the Media row's insert takes the reservation over (a trigger), and a
 *     row under an id whose storage was returned is refused.
 *
 * Used by the large-upload lane (`lib/large-upload-reservation.ts`). Only
 * where storage is counted (`hasCredits()`); a deployment payer counts
 * without the quota check, as `reserveStorageIfWithinLimit` does.
 *
 * Migration 988 adds (same file): the reserve that names the upload and its
 * object (`reserve_upload_storage_for`: a new upload under an id another
 * upload left, with no Media row, takes that row over), the release of an
 * unfinished file (begin, the caller deletes the file, finish), the reopening
 * of an id a named upload gave up, and the hourly cleanup's claim of unfinished
 * files (`lib/large-upload-release.ts`). Every step after the reserve is bound
 * to the upload that reserved: a refund, a release or a reopening asked for one
 * upload never touches another upload's reservation under the same id.
 *
 * BEFORE A MIGRATION IS IN THE DATABASE: migrations reach the shared database
 * only when `main` deploys, while staging runs this code earlier. A missing
 * 983 function answers `unavailable` (the caller keeps to the account-total
 * RPCs, with its own guard); a missing 988 function falls back to 983's
 * reserve, and its other calls answer `unavailable` (the caller keeps to what
 * it did before 988: nothing released, a given-up id stays given up).
 */

/**
 * The metadata key a large upload's Media insert names its upload with (migration 988's insert trigger): the row is
 * recorded only while a `reserved` reservation of exactly that upload holds the id, and the key is removed before the
 * row is stored. Sent only once a 988 reserve has answered (the trigger then reads it).
 */
export const UPLOAD_RESERVATION_METADATA_KEY = "upload_reservation"

/** `busy`: another upload's reservation still holds the id (it may still be completing); asked again. */
export type ReserveFileStorageAnswer = "reserved" | "held" | "recorded" | "refunded" | "releasing" | "busy" | "refused" | "unavailable"

const MISSING_RECHECK_MS = 10 * 60 * 1000
/** Until when the functions are known to be missing (a short cache, re-asked after). */
let missingUntil = 0
let loggedMissing = false

function noteMissing(): void {
  missingUntil = Date.now() + MISSING_RECHECK_MS
  if (!loggedMissing) {
    loggedMissing = true
    console.warn("[upload-storage-ledger] reserve_upload_storage is not in this database yet; using the account-total storage calls")
  }
}

/**
 * Until when migration 988's functions are known to be missing: a minute, so a stale schema cache right after the
 * migration lands keeps a process on the older behaviour only briefly.
 */
const RELEASE_RECHECK_MS = 60 * 1000
let releaseMissingUntil = 0
let loggedReleaseMissing = false
/** A 988 function or column answered in this process: a later "missing" is a passing fault, never a downgrade. */
let releaseSeen = false

function noteReleaseSeen(): void {
  releaseSeen = true
}

/** A 988 function or column is missing: before any answered, keep to the older behaviour for a minute; after, throw. */
function noteReleaseMissing(): void {
  if (releaseSeen) throw new Error("an upload release function did not answer just now (it answered before); asked again later")
  releaseMissingUntil = Date.now() + RELEASE_RECHECK_MS
  if (!loggedReleaseMissing) {
    loggedReleaseMissing = true
    console.warn("[upload-storage-ledger] the upload release functions are not in this database yet; unfinished uploads are kept as before")
  }
}

/** Test-only: forget what was learned about the functions. */
export function _resetUploadStorageLedgerForTests(): void {
  missingUntil = 0
  loggedMissing = false
  releaseMissingUntil = 0
  loggedReleaseMissing = false
  releaseSeen = false
}

const ANSWERS: ReadonlySet<string> = new Set(["reserved", "held", "recorded", "refunded", "releasing", "busy", "refused"])

/** Which upload reserves, where its file is stored, and the tag it wrote on the object (migration 988 keeps all three). */
export interface ReservingUpload {
  readonly uploadId: string
  readonly objectKey: string
  readonly objectTag?: string
}

/**
 * Reserve `bytes` for the file recorded as `assetId`, once. With `by` (and migration 988 in the database), the row
 * names the upload and its object, and a row another upload left under the id is taken over (see the migration).
 * Throws on a database error other than a missing function.
 */
export async function reserveFileStorage(userId: string, assetId: string, bytes: number, by?: ReservingUpload): Promise<ReserveFileStorageAnswer> {
  if (Date.now() < missingUntil) return "unavailable"
  if (by && Date.now() >= releaseMissingUntil) {
    const { data, error } = await supabase.rpc("reserve_upload_storage_for", {
      p_user_id: userId,
      p_asset_id: assetId,
      p_bytes: bytes,
      p_enforce: !deploymentPayerActive(),
      p_upload_id: by.uploadId,
      p_object_key: by.objectKey,
      p_object_tag: by.objectTag ?? null,
    })
    if (!error) {
      if (typeof data !== "string" || !ANSWERS.has(data)) throw new Error(`reserve_upload_storage_for answered ${String(data)}`)
      noteReleaseSeen()
      return data as ReserveFileStorageAnswer
    }
    if (!isMissingFunctionError(error)) throw new Error(`reserve_upload_storage_for failed: ${error.message}`)
    noteReleaseMissing()
  }
  const { data, error } = await supabase.rpc("reserve_upload_storage", {
    p_user_id: userId,
    p_asset_id: assetId,
    p_bytes: bytes,
    p_enforce: !deploymentPayerActive(),
  })
  if (error) {
    if (isMissingFunctionError(error)) {
      noteMissing()
      return "unavailable"
    }
    throw new Error(`reserve_upload_storage failed: ${error.message}`)
  }
  if (typeof data !== "string" || !ANSWERS.has(data)) throw new Error(`reserve_upload_storage answered ${String(data)}`)
  return data as ReserveFileStorageAnswer
}

/**
 * Migration 988's reserve alone, with no fallback: `unavailable` where 983's ledger or 988's reserve is not in the
 * database (the caller keeps to the order it had before 988). Used to reserve before the parts are joined
 * (lib/large-upload-complete.ts). Throws on any other database error.
 */
export async function reserveNamedFileStorage(userId: string, assetId: string, bytes: number, by: ReservingUpload): Promise<ReserveFileStorageAnswer> {
  if (Date.now() < missingUntil || Date.now() < releaseMissingUntil) return "unavailable"
  const { data, error } = await supabase.rpc("reserve_upload_storage_for", {
    p_user_id: userId,
    p_asset_id: assetId,
    p_bytes: bytes,
    p_enforce: !deploymentPayerActive(),
    p_upload_id: by.uploadId,
    p_object_key: by.objectKey,
    p_object_tag: by.objectTag ?? null,
  })
  if (!error) {
    if (typeof data !== "string" || !ANSWERS.has(data)) throw new Error(`reserve_upload_storage_for answered ${String(data)}`)
    noteReleaseSeen()
    return data as ReserveFileStorageAnswer
  }
  if (!isMissingFunctionError(error)) throw new Error(`reserve_upload_storage_for failed: ${error.message}`)
  noteReleaseMissing()
  return "unavailable"
}

/**
 * Give back the file's reservation, once, and only while no Media row has the
 * id. With `uploadId` (and migration 988 in the database), only that upload's
 * reservation (or one written before uploads were named): another upload's
 * reservation under the same id is never given back. True when it was given
 * back (nothing names the file); false otherwise. Throws on a database error
 * other than a missing function (`unavailable`).
 */
export async function returnFileStorage(userId: string, assetId: string, uploadId?: string): Promise<boolean | "unavailable"> {
  if (uploadId !== undefined && Date.now() >= releaseMissingUntil) {
    const bound = await supabase.rpc("refund_upload_storage_for", { p_user_id: userId, p_asset_id: assetId, p_upload_id: uploadId })
    if (!bound.error) {
      noteReleaseSeen()
      return bound.data === true
    }
    if (!isMissingFunctionError(bound.error)) throw new Error(`refund_upload_storage_for failed: ${bound.error.message}`)
    noteReleaseMissing()
  }
  const { data, error } = await supabase.rpc("refund_upload_storage", { p_user_id: userId, p_asset_id: assetId })
  if (error) {
    if (isMissingFunctionError(error)) {
      noteMissing()
      return "unavailable"
    }
    throw new Error(`refund_upload_storage failed: ${error.message}`)
  }
  return data === true
}

/**
 * The daily cleanup (ee/billing/cleanup-cron.ts): every account's reservations
 * older than two days are removed, a bounded batch a call, and one that was
 * never recorded gives its bytes back. Answers how many were removed (0 where
 * the function is not in the database yet).
 */
export async function returnStaleUploadReservations(limit = 500): Promise<number> {
  const { data, error } = await supabase.rpc("return_stale_upload_reservations", { p_limit: limit })
  if (error) {
    if (isMissingFunctionError(error)) return 0
    throw new Error(`return_stale_upload_reservations failed: ${error.message}`)
  }
  return typeof data === "number" ? data : 0
}

export type BeginReleaseAnswer = "releasing" | "none" | "recorded" | "refunded" | "other" | "unavailable"

/**
 * Step 1 of releasing an unfinished file (migration 988): its reservation moves to `releasing` (still counted; no
 * Media row can be written under the id). `none`: no reservation (nothing counted for the file); `recorded`: a Media
 * row has the id or names `objectKey` (never released); `refunded`: already given back; `other`: the row is another
 * upload's (nothing changed, nothing may be deleted). `uploadId`: the upload that left the file, the only one whose
 * row is released (named on a row reserved before the migration, so a later upload can take the released row over).
 * Throws on a database error other than a missing function (`unavailable`).
 */
export async function beginUploadStorageRelease(userId: string, assetId: string, objectKey: string, uploadId: string): Promise<BeginReleaseAnswer> {
  if (Date.now() < releaseMissingUntil) return "unavailable"
  const { data, error } = await supabase.rpc("begin_upload_storage_release", {
    p_user_id: userId,
    p_asset_id: assetId,
    p_object_key: objectKey,
    p_upload_id: uploadId,
  })
  if (error) {
    if (isMissingFunctionError(error)) {
      noteReleaseMissing()
      return "unavailable"
    }
    throw new Error(`begin_upload_storage_release failed: ${error.message}`)
  }
  noteReleaseSeen()
  if (data === "releasing" || data === "none" || data === "recorded" || data === "refunded" || data === "other") return data
  throw new Error(`begin_upload_storage_release answered ${String(data)}`)
}

/**
 * Step 3, once the file is deleted (or found not to be the upload's any more): the `releasing` reservation of upload
 * `uploadId` is given back, once. True when this call gave it back. Throws on a database error other than a missing
 * function (`unavailable`).
 */
export async function finishUploadStorageRelease(userId: string, assetId: string, uploadId: string | null): Promise<boolean | "unavailable"> {
  const { data, error } = await supabase.rpc("finish_upload_storage_release", { p_user_id: userId, p_asset_id: assetId, p_upload_id: uploadId })
  if (error) {
    if (isMissingFunctionError(error)) {
      noteReleaseMissing()
      return "unavailable"
    }
    throw new Error(`finish_upload_storage_release failed: ${error.message}`)
  }
  noteReleaseSeen()
  return data === true
}

export type ReopenAnswer = "reopened" | "none" | "kept" | "unavailable"

/**
 * Remove the `refunded` reservation upload `uploadId` left under `assetId` (migration 988), so the id can take a file
 * again: `reopened`, or `none` (the id was free). `kept`: a Media row has the id, or the row is not that upload's
 * refunded one. The caller knows that upload's completion has ended. Throws on a database error other than a missing
 * function (`unavailable`).
 */
export async function reopenUploadReservation(userId: string, assetId: string, uploadId: string): Promise<ReopenAnswer> {
  if (Date.now() < releaseMissingUntil) return "unavailable"
  const { data, error } = await supabase.rpc("reopen_upload_reservation", { p_user_id: userId, p_asset_id: assetId, p_upload_id: uploadId })
  if (error) {
    if (isMissingFunctionError(error)) {
      noteReleaseMissing()
      return "unavailable"
    }
    throw new Error(`reopen_upload_reservation failed: ${error.message}`)
  }
  noteReleaseSeen()
  if (data === "reopened" || data === "none") return data
  if (typeof data !== "string") throw new Error(`reopen_upload_reservation answered ${String(data)}`)
  return "kept"
}

/** An unfinished file the hourly cleanup is to delete (its reservation `releasing`), then finish. */
export interface UnfinishedUpload {
  readonly assetId: string
  readonly userId: string
  readonly objectKey: string
  /** The upload that left it (null on a row written before uploads were named). */
  readonly uploadId: string | null
  /** The bytes counted for it (given back once by the finish; the delete goes by the tag alone). */
  readonly bytes: number
  /** The tag that upload wrote on its object: deleted only when the stored one carries it (none: never deleted). */
  readonly objectTag: string | null
}

/**
 * The cleanup's batch (migration 988): unfinished files whose upload can no longer complete (reserved longer ago than
 * an upload token lives, plus an hour), moved to `releasing`, and releases that stopped. Null where the function is not in the database yet. Throws on any other database error.
 */
export async function claimUnfinishedUploadReservations(limit: number, reservedAgeSec: number): Promise<UnfinishedUpload[] | null> {
  const { data, error } = await supabase.rpc("claim_unfinished_upload_reservations", {
    p_limit: limit,
    p_reserved_age_seconds: reservedAgeSec,
  })
  if (error) {
    if (isMissingFunctionError(error)) return null
    throw new Error(`claim_unfinished_upload_reservations failed: ${error.message}`)
  }
  noteReleaseSeen()
  type Row = { asset_id?: unknown; user_id?: unknown; object_key?: unknown; upload_id?: unknown; bytes?: unknown; object_tag?: unknown }
  const rows = Array.isArray(data) ? (data as Row[]) : []
  return rows.flatMap((r) => {
    const bytes = typeof r.bytes === "number" ? r.bytes : typeof r.bytes === "string" ? Number(r.bytes) : NaN
    if (typeof r.asset_id !== "string" || typeof r.user_id !== "string" || typeof r.object_key !== "string" || r.object_key === "") return []
    if (!Number.isSafeInteger(bytes) || bytes <= 0) return []
    return [{
      assetId: r.asset_id,
      userId: r.user_id,
      objectKey: r.object_key,
      uploadId: typeof r.upload_id === "string" ? r.upload_id : null,
      bytes,
      objectTag: typeof r.object_tag === "string" && r.object_tag !== "" ? r.object_tag : null,
    }]
  })
}

/** A reservation row as the release needs it: whose upload holds the id, where its file is, and what it is. */
export interface UploadReservationRow {
  readonly state: string
  readonly uploadId: string | null
  readonly objectKey: string | null
  readonly bytes: number
  readonly objectTag: string | null
  /** When it was reserved (a takeover reserves anew), in milliseconds; null when the database did not say. */
  readonly createdAtMs: number | null
}

/**
 * The reservation under `assetId` for this account, or null when there is none. `unavailable` before migration 988
 * is in the database (its columns, or 983's table, missing). Throws when the database errs otherwise.
 */
export async function readUploadReservation(userId: string, assetId: string): Promise<UploadReservationRow | null | "unavailable"> {
  // Known missing (983's table, or 988's columns): not asked again until the short cache runs out.
  if (Date.now() < missingUntil || Date.now() < releaseMissingUntil) return "unavailable"
  const { data, error } = await supabase
    .from("upload_storage_reservations")
    .select("state, upload_id, object_key, bytes, object_tag, created_at")
    .eq("asset_id", assetId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) {
    if (isMissingTableError(error)) {
      noteMissing()
      return "unavailable"
    }
    if (isMissingColumnError(error)) {
      noteReleaseMissing()
      return "unavailable"
    }
    throw new Error(`upload reservation read failed: ${error.message}`)
  }
  noteReleaseSeen()
  if (!data) return null
  const row = data as { state: string; upload_id: string | null; object_key: string | null; bytes: number | string; object_tag: string | null; created_at?: string | null }
  const createdAtMs = row.created_at ? Date.parse(row.created_at) : NaN
  return {
    state: row.state,
    uploadId: row.upload_id,
    objectKey: row.object_key,
    bytes: Number(row.bytes),
    objectTag: row.object_tag ?? null,
    createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : null,
  }
}
