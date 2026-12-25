/**
 * The kept original a RECORD names beside the video it shows (decided
 * 2026-12-25: every record a client lists names the original its Download
 * gives, as a job's own output does with `originalVideoUrl`).
 *
 * A job's output names its kept original itself. A record that is not that
 * output (a trend run, a Library item, a clip of a clip set, a shared result)
 * shows the same preview without it, so its client could only download the
 * preview. Such a record gains `originalVideoUrl` here, by the ONE rule the
 * Download route reads (`lib/video-download-original.ts`): the job the
 * preview's key names is completed, not in the Trash, names that very preview
 * as its `videoUrl` and a kept original beside it as its `originalVideoUrl`.
 * Nothing is stored: the field is read off the job's record each time, so it
 * is gone once that job is (deleted for good, moved to the Trash).
 *
 * On the records this module decorates, the field is named only to the
 * OWNER of the job that made the video (decided 2026-12-25): `jobs.user_id`
 * is the reader. Anyone else who is shown such a record (a person listing a
 * library item another user shared, an admin reading the clip rows of
 * another person's run) gets it without the field. A share link's results
 * are not decorated at all.
 *
 * This module gates only what it adds. A job's OWN output
 * (`output_data.originalVideoUrl`, stored by the result store) is not gated
 * here: it follows the job read's rule, so whoever that read answers (the
 * owner, and an admin on `GET /v1/jobs/:id`) reads it as before.
 *
 * Never more than the Download route gives for the same address either: a
 * preview or an original an administrator restricted names none (the route's
 * own check, `isRestrictedAddress`, on both files), and a read that fails
 * names none.
 *
 * Two entries:
 * - `namedOriginalOf(previewUrl, output)`: the pair check and the two
 *   restriction checks, for a caller that holds the job's row and has
 *   itself established that the reader owns it (`withRunOriginals` compares
 *   the row's `user_id` with the reader). No read.
 * - `keptOriginalsOf(previewUrls, readerUserId)`: the caller holds addresses
 *   only. ONE read of the reader's own `jobs` for the whole list, none when
 *   no address is a preview's.
 */
import { isRestrictedAddress } from "./content-restrictions.js"
import { TRASHED_JOB_COLUMN } from "./public-job-data.js"
import { supabase } from "./supabase.js"
import { jobIdOfPreviewAddress, keptOriginalNamedBeside, type VideoOutputPair } from "./video-download-original.js"

/** The most jobs one read asks for: a list page is at most this many rows (a longer list is read in parts). */
const JOBS_PER_READ = 200

/**
 * The kept original the job output `output` names beside `previewUrl`, when a
 * record may name it: the Download rule's own pair check, and neither file
 * restricted. `output` must be the output of a completed job out of the Trash
 * that the reader owns (the caller read that row by its `user_id`).
 * Undefined otherwise.
 */
export async function namedOriginalOf(previewUrl: string | null | undefined, output: unknown): Promise<string | undefined> {
  if (!previewUrl || !output || typeof output !== "object" || Array.isArray(output)) return undefined
  const original = keptOriginalNamedBeside(previewUrl, output as VideoOutputPair)
  if (!original) return undefined
  if ((await isRestrictedAddress(previewUrl)) || (await isRestrictedAddress(original))) return undefined
  return original
}

/**
 * For each address in `previewUrls` that is a preview with a kept original
 * its job names, when `readerUserId` owns that job: that original, keyed by
 * the address as given. One read of the reader's `jobs` for all of them (none
 * when no address is a preview's, or there is no reader); an address with no
 * original, another person's video, a restricted one and a failed read are
 * simply absent.
 */
export async function keptOriginalsOf(
  previewUrls: ReadonlyArray<string | null | undefined>,
  readerUserId: string | null | undefined,
): Promise<Map<string, string>> {
  const jobOf = new Map<string, string>()
  for (const url of previewUrls) {
    if (typeof url !== "string" || jobOf.has(url)) continue
    const jobId = jobIdOfPreviewAddress(url)
    if (jobId) jobOf.set(url, jobId)
  }
  const named = new Map<string, string>()
  if (jobOf.size === 0 || !readerUserId) return named
  const ids = [...new Set(jobOf.values())]
  const outputs = new Map<string, VideoOutputPair>()
  try {
    for (let from = 0; from < ids.length; from += JOBS_PER_READ) {
      const { data, error } = await supabase
        .from("jobs")
        .select("id, videoUrl:output_data->>videoUrl, originalVideoUrl:output_data->>originalVideoUrl")
        .in("id", ids.slice(from, from + JOBS_PER_READ))
        // The owner alone is told of the original: the job read's own rule (`GET /v1/jobs/:id`).
        .eq("user_id", readerUserId)
        .eq("status", "completed")
        // A job in the Trash reads as one that does not exist: its record names no original.
        .is(TRASHED_JOB_COLUMN, null)
      if (error) return new Map()
      for (const row of (data ?? []) as unknown as Array<VideoOutputPair & { id: string }>) outputs.set(row.id, row)
    }
  } catch {
    return new Map()
  }
  for (const [url, jobId] of jobOf) {
    const original = await namedOriginalOf(url, outputs.get(jobId))
    if (original) named.set(url, original)
  }
  return named
}

/**
 * `records`, each with `originalVideoUrl` beside the video it shows where its
 * job, owned by `readerUserId`, keeps an original (`videoOf` reads the
 * record's preview address; null for a record that is no video). One read for
 * the whole list. A record that names none is returned as it was, with no key
 * added.
 */
export async function withKeptOriginals<T extends object>(
  records: readonly T[],
  videoOf: (record: T) => string | null | undefined,
  readerUserId: string | null | undefined,
): Promise<Array<T & { originalVideoUrl?: string }>> {
  const originals = await keptOriginalsOf(records.map(videoOf), readerUserId)
  if (originals.size === 0) return [...records]
  return records.map((record) => {
    const original = originals.get(videoOf(record) ?? "")
    return original ? { ...record, originalVideoUrl: original } : record
  })
}

/**
 * The lists of a job's output whose rows are files of their own, each
 * `{ url, … }`: a clip set's clips, a run's delivered formats
 * (lib/use-case/wrapper-output-lists.ts). Each row is its own step's video,
 * so the run's own `originalVideoUrl` says nothing about it.
 */
export const OUTPUT_VIDEO_LISTS = ["clips", "formats"] as const

function isRow(value: unknown): value is Record<string, unknown> & { url: string } {
  return !!value && typeof value === "object" && !Array.isArray(value) && typeof (value as { url?: unknown }).url === "string"
}

/**
 * A completed job's output, each row of its video lists
 * ({@link OUTPUT_VIDEO_LISTS}) naming the kept original beside its `url`
 * where the step that made it keeps one and `readerUserId` owns that step's
 * job (the run's owner does; an admin reading another person's run does
 * not). One read for the whole output, none when it holds no such list (every
 * job but a run of several clips or formats) or no row is a stored video. The
 * output is returned as it was when nothing is named.
 */
export async function withListedOriginals<T>(output: T, readerUserId: string | null | undefined): Promise<T> {
  if (!output || typeof output !== "object" || Array.isArray(output)) return output
  const out = output as Record<string, unknown>
  const lists = OUTPUT_VIDEO_LISTS.filter((key) => Array.isArray(out[key]))
  if (lists.length === 0) return output
  const originals = await keptOriginalsOf(lists.flatMap((key) => (out[key] as unknown[]).filter(isRow).map((row) => row.url)), readerUserId)
  if (originals.size === 0) return output
  const named: Record<string, unknown> = { ...out }
  for (const key of lists) {
    named[key] = (out[key] as unknown[]).map((row) => {
      if (!isRow(row)) return row
      const original = originals.get(row.url)
      return original ? { ...row, originalVideoUrl: original } : row
    })
  }
  return named as T
}
