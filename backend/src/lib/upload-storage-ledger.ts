// @reads-none talks only to the database; reads no repo file
import { supabase } from "./supabase.js"
import { deploymentPayerActive } from "./deployment-payer.js"
import { isMissingFunctionError } from "./postgrest-errors.js"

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
 * NOT YET IN PRODUCTION: the functions arrive with migration 983, which
 * reaches the shared database only when `main` deploys, while staging runs
 * this code earlier. Until then each call answers `unavailable` and the
 * caller keeps to the account-total RPCs (with its own guard). Remove the
 * `unavailable` answers and the caller's other path once 983 is in
 * production.
 */

export type ReserveFileStorageAnswer = "reserved" | "held" | "recorded" | "refunded" | "refused" | "unavailable"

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

/** Test-only: forget what was learned about the functions. */
export function _resetUploadStorageLedgerForTests(): void {
  missingUntil = 0
  loggedMissing = false
}

const ANSWERS: ReadonlySet<string> = new Set(["reserved", "held", "recorded", "refunded", "refused"])

/** Reserve `bytes` for the file recorded as `assetId`, once. Throws on a database error other than a missing function. */
export async function reserveFileStorage(userId: string, assetId: string, bytes: number): Promise<ReserveFileStorageAnswer> {
  if (Date.now() < missingUntil) return "unavailable"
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
 * Give back the file's reservation, once, and only while no Media row has the
 * id. True when it was given back (nothing names the file); false otherwise.
 * Throws on a database error other than a missing function (`unavailable`).
 */
export async function returnFileStorage(userId: string, assetId: string): Promise<boolean | "unavailable"> {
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
