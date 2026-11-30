// The recording half (config + the key-family rule): the worker records
// companions at asset creation; the delete half lives in
// asset-companion-release.ts.
import { config } from "./config.js"
import { isOwnedObjectKey, objectKeyJobIdCandidates } from "./job-policy-outputs.js"
import { isCanonicalObjectKey } from "./key-ownership.js"

/**
 * COMPANION FILES: a job's own secondary files that belong to one of its
 * Library items and go with it.
 *
 * A job's Library row names one object (`assets.r2_key`). Some results ride
 * with a second file of the same job that is not a Library item of its own but
 * that the owner can still play and download beside the result — Video
 * Remake's engine version beside an upscaled result (`engineVideoUrl`). Such a
 * file is uploaded under the job's key family and charged to the user's
 * storage quota at upload (the engine uploads it as `<jobId>-engine` with the
 * user id, so `trackStorage` counts it), so a permanent Library delete that removed only
 * `r2_key` would leave both the object and its charge behind.
 *
 * The rule: `createAssetFromJob` records each companion on the result's row
 * (`[{ key, sizeBytes }]`), and only a key in the job's OWN key family
 * (`isOwnedObjectKey`) — never a url the output merely repeats or a relayed
 * far-end object.
 *
 * WHERE THEY LIVE: the row's server-only `companions` column (migration 864),
 * which no browser role can read: the keys are of files a person cannot
 * otherwise reach, on their own rows and on every shared or library row the
 * table's SELECT policy shows them. A writer hands them in as
 * `metadata.companions`, the row's shape on every database, and the database
 * moves them into the column as the row is written (`assets_keep_companions_private`,
 * migration 866), so no writer can leave them in `metadata`; on a database
 * before 864 (staging runs ahead of production's schema) they stay in
 * `metadata`, as they always were. A row written before the column keeps them
 * in `metadata` until a later migration moves them (it ships once this
 * release, which reads both places, is the one serving). Every reader reads
 * both (`companionsOf`), and nothing answers either (`withoutCompanions`,
 * `answerableAssetRow`).
 *
 * A permanent delete of that row
 * (`permanentlyDeleteAsset`, through `releaseCompanions` in
 * asset-companion-release.ts) then releases each companion under the same checks
 * the row's own object takes: the legal hold, whose file
 * (`judgeKeys`, the row's own proof covering its family), no other Library row naming it, and — where the caller
 * keeps objects its own jobs still read — no job output naming its url
 * (`JOB_OUTPUT_URL_PATHS`). A companion goes only when its result's object
 * went, and its recorded bytes are refunded in the same decrement as the
 * row's.
 *
 * An UNCOUNTED companion (a file kept for the platform's use, stored with
 * `uploadFileToR2`'s `uncounted`, lib/storage.ts) was never charged: it is
 * recorded `{ key, sizeBytes: 0, uncounted: true }`, read from the object's own
 * mark when the row is made, so its delete still removes it and gives nothing
 * back. A recorded companion with no `uncounted` was charged, as every one
 * recorded before the mark existed.
 *
 * A new kind of companion joins by adding its output field below; nothing else
 * names one.
 */
export const COMPANION_OUTPUT_FIELDS: ReadonlyArray<{
  /** The `output_data` field holding the companion's url. */
  readonly field: string
  /** The media type of the Library row it accompanies. */
  readonly of: "image" | "video" | "audio"
}> = [
  { field: "engineVideoUrl", of: "video" },
  // The same file of a run whose `resolution` is the size delivered, kept server-only (lib/video-remake-delivered-resolution.ts).
  { field: "__castSwapEngineVideoUrl", of: "video" },
]

/** The `output_data` lists of a video's parts (each `{ url }`), recorded as its row's companions too. */
export const COMPANION_LIST_FIELDS = ["unassembledClips", "assemblyClips"] as const

/**
 * The urls a job's output names as the companions of its `type` row: each
 * declared field's url, and for a video each of its parts'. Not yet fenced to
 * the job's own key family (`companionsForRow` does that).
 */
export function companionOutputUrls(output: Record<string, unknown>, type: "image" | "video" | "audio"): string[] {
  const urls: unknown[] = COMPANION_OUTPUT_FIELDS.filter((field) => field.of === type).map(({ field }) => output[field])
  if (type === "video") {
    for (const field of COMPANION_LIST_FIELDS) {
      const list = output[field]
      if (Array.isArray(list)) urls.push(...list.map((part) => (part as { url?: unknown } | null)?.url))
    }
  }
  return urls.filter((url): url is string => typeof url === "string" && url.length > 0)
}

export interface AssetCompanion {
  readonly key: string
  /** The bytes charged for it at upload, given back when it is deleted (0 for an uncounted one). */
  readonly sizeBytes: number
  /** Stored uncounted: never charged, never given back. Absent: charged. */
  readonly uncounted?: true
}

/** What a companion's object cost its owner's storage (`storageChargeOf`, lib/storage.ts). */
export interface CompanionCharge {
  readonly bytes: number
  readonly uncounted: boolean
}

/** The storage key a stored url names (the inverse of the public url). */
function keyOfUrl(url: string): string {
  return config.R2_PUBLIC_URL ? url.replace(config.R2_PUBLIC_URL + "/", "") : url
}

/**
 * The companions to record on a job's `type` row whose object is `primaryKey`:
 * each declared field's url, kept only when its key is canonical and in the
 * job's own key family and is not the row's own object, each with what it was
 * charged (`chargeOf`: 0 when unknown, and for an uncounted one, then marked so).
 */
export async function companionsForRow(
  jobId: string,
  output: Record<string, unknown>,
  type: "image" | "video" | "audio",
  primaryKey: string,
  chargeOf: (key: string) => Promise<CompanionCharge>,
): Promise<AssetCompanion[]> {
  const companions: AssetCompanion[] = []
  for (const url of companionOutputUrls(output, type)) {
    const key = keyOfUrl(url)
    if (key === primaryKey || !isCanonicalObjectKey(key) || !isOwnedObjectKey(jobId, key)) continue
    if (companions.some((c) => c.key === key)) continue
    const charge = await chargeOf(key)
    companions.push(charge.uncounted ? { key, sizeBytes: 0, uncounted: true } : { key, sizeBytes: charge.bytes })
  }
  return companions
}

/** An `assets` row as read for its companions: the column (absent on a database before migration 864) and `metadata`. */
export interface CompanionsRow {
  readonly companions?: unknown
  readonly metadata?: unknown
}

/** The entries a row records, wherever it records them: the column's first, then `metadata`'s. */
function recordedEntries(row: CompanionsRow): unknown[] {
  const metadata = row.metadata
  const inMetadata = typeof metadata === "object" && metadata !== null ? (metadata as Record<string, unknown>).companions : undefined
  return [...(Array.isArray(row.companions) ? row.companions : []), ...(Array.isArray(inMetadata) ? inMetadata : [])]
}

/**
 * The companions a row records, read defensively from both places they can
 * be (the column, then `metadata`: a row written before the column holds them
 * there until a later migration moves them, and so does every row on a
 * database before 864, so its delete still releases and refunds them), the
 * first entry of a key
 * kept: only entries whose key is in the SAME key family as the row's own
 * object (so a row cannot name another job's file as its companion), each
 * size a non-negative integer (anything else counts 0), and an uncounted
 * one's always 0.
 */
export function companionsOf(row: CompanionsRow | null | undefined, primaryKey: string | null): AssetCompanion[] {
  if (!primaryKey || typeof row !== "object" || row === null) return []
  const raw = recordedEntries(row)
  if (raw.length === 0) return []
  const families = objectKeyJobIdCandidates(primaryKey)
  const out: AssetCompanion[] = []
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue
    const { key, sizeBytes, uncounted } = entry as { key?: unknown; sizeBytes?: unknown; uncounted?: unknown }
    if (typeof key !== "string" || !key || key === primaryKey) continue
    if (!families.some((jobId) => isOwnedObjectKey(jobId, key))) continue
    if (out.some((c) => c.key === key)) continue
    if (uncounted === true) {
      out.push({ key, sizeBytes: 0, uncounted: true })
      continue
    }
    const size = typeof sizeBytes === "number" && Number.isInteger(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0
    out.push({ key, sizeBytes: size })
  }
  return out
}

/**
 * `metadata` with any `companions` taken out, every other key kept (anything
 * but an object reads as none). The one rule for both directions:
 *   - a WRITE from a caller's body: only `createAssetFromJob` records
 *     companions, never a request (a row naming companions it did not make
 *     would steer what its delete removes). The database moves a written
 *     `metadata.companions` into the row's private column, so a caller's
 *     body that kept them would set that column;
 *   - an ANSWER of a row's `metadata` to a caller (`GET /v1/library`, the
 *     admin's promote and demote): companions are the platform's bookkeeping
 *     for the row's delete and refund (the keys of a job's hidden files), never
 *     a caller's. The row itself keeps them; only what is answered drops them.
 *     A row written before the column still holds them here until they are moved.
 * The reads that delete, refund or account for files read the row as stored
 * (`companionsOf`), never through this.
 */
export function withoutCompanions(metadata: unknown): Record<string, unknown> {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return {}
  const { companions: _dropped, ...rest } = metadata as Record<string, unknown>
  return rest
}

/**
 * A whole `assets` row (every column: a write's `.select()`, a `*`) as it may
 * be answered to a caller: without its `companions` column, and its
 * `metadata` without them (`withoutCompanions`). Every other column as stored.
 */
export function answerableAssetRow<T extends { readonly metadata?: unknown }>(
  row: T,
): Omit<T, "companions" | "metadata"> & { metadata: Record<string, unknown> } {
  const { companions: _column, ...rest } = row as T & { companions?: unknown }
  return { ...(rest as Omit<T, "companions" | "metadata">), metadata: withoutCompanions(row.metadata) }
}
