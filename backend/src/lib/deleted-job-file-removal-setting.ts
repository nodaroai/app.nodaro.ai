/**
 * DELETED_JOB_FILE_REMOVAL (lib/config.ts): whether a job deleted for good
 * takes its result files with it on this deployment.
 *
 * `off` (the default, and what a deployment that never set it runs): a delete
 * for good behaves as it did before that removal existed.
 *   - The files the job's output names (its preview, images, thumbnails,
 *     audio, a set's pictures) stay in storage, and nothing is given back for
 *     them.
 *   - The files its server-only record held (a kept original, a raw clip) are
 *     still removed under their own rules, inside the request, and their
 *     recorded storage is still given back by the delete.
 *   - Nothing is written on the storage-delete retry list ahead of the check
 *     (lib/deleted-job-file-deferral.ts).
 *   - The storage-delete retry pass does not read or claim a "job-delete"
 *     record: each stays exactly as it is, for a deployment where the removal
 *     is on, or for this one once it is (lib/storage-delete-retries.ts). Two
 *     deployments can share one database, and a record another one wrote ahead
 *     of its check names a file nothing has checked yet.
 * What a deleted job's files are checked against is kept up to date either
 * way (the file names each place holds, the video-editor projects' names).
 * Keep it off until the file-name indexes the check reads are all built: most
 * are built later, outside the migrations (decided 2026-11-29), and until then
 * each check reads the largest tables whole (a check that cannot finish keeps
 * every file).
 *
 * `on`: the whole removal (lib/deleted-job-files.ts).
 *
 * Asked at call time, not at import: `config` is parsed once at boot, and a
 * test sets the field on its config. A config with no such field (a test's
 * plain stub) reads as `off`.
 */
import { config } from "./config.js"

/** Whether a job deleted for good takes its result files with it here (`DELETED_JOB_FILE_REMOVAL=on`). */
export function deletedJobFileRemovalOn(): boolean {
  return config.DELETED_JOB_FILE_REMOVAL === "on"
}

/**
 * The line a process logs at boot, naming itself and the mode in effect:
 * every process that can delete a job reads the setting on its own, so an
 * operator checks each one after changing it.
 */
export function deletedJobFileRemovalBootLine(processName: string): string {
  return deletedJobFileRemovalOn()
    ? `[storage] ${processName}: a job deleted for good takes its result files with it (DELETED_JOB_FILE_REMOVAL=on)`
    : `[storage] ${processName}: a job deleted for good leaves its result files in storage (DELETED_JOB_FILE_REMOVAL is off)`
}
