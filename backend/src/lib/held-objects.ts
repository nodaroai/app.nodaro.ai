/**
 * The storage calls of a blocked result's held files (lib/held-keys.ts,
 * decided 2026-12-09): the one copy that writes under the held prefix, and
 * the one delete that removes a key under it.
 *
 * THE COPY is private whatever the deployment does for its public files:
 *   - never the deployment's object ACL (`withObjectAcl` stamps it, and where
 *     that is `public-read` the copy would be public): the canned ACL
 *     `private` where objects carry ACLs at all (`STORAGE_OBJECT_ACL` set),
 *     else none (Cloudflare R2 has no object ACLs and refuses the field);
 *   - its metadata REPLACED: `Cache-Control: private, no-store` instead of the
 *     source's year-long public one, so even an edge that served the path by
 *     mistake keeps no copy; the source's content type kept.
 *   - only from an ordinary key (never a kept prefix's, a retained snapshot's
 *     or another held file), only to a key in the exact shape the hold writes,
 *     and never on a deployment that deletes nothing (it could never be
 *     deleted again there).
 *
 * THE DELETE. `held/` is a kept prefix, so the media bucket's delete helpers
 * (`deleteFromR2` / `batchDeleteFromR2`) skip every key under it on purpose:
 * this sends `DeleteObjects` itself, for content-check held keys alone (any
 * other key throws before anything is sent), and asks the STORAGE_DELETES
 * setting first (`storage-delete-census.test.ts` lists it).
 */
import { CopyObjectCommand, DeleteObjectsCommand, type CopyObjectCommandInput } from "@aws-sdk/client-s3"
import { config } from "./config.js"
import { headR2Object, s3 } from "./storage.js"
import { storageTransferOptions } from "./storage-timeouts.js"
import { isHeldKey, jobIdOfContentCheckHeldKey } from "./held-keys.js"
import { redactStoragePath } from "./reserved-storage-paths.js"
import { keptStoragePrefix } from "./kept-storage-prefixes.js"
import { assertOrdinaryMediaKey } from "./retained-image-keys.js"
import { STORAGE_DELETES_OFF, storageDeletesSkipped } from "./storage-deletes-setting.js"

/** What a held copy is served with, should anything ever serve it: never cached. */
export const HELD_OBJECT_CACHE_CONTROL = "private, no-store"

/**
 * The held copy's own params (`object-acl-coverage.test.ts` admits this
 * builder in this file alone): the canned ACL `private` where this deployment
 * gives objects ACLs, else nothing.
 */
export function withHeldObjectParams(params: CopyObjectCommandInput): CopyObjectCommandInput {
  return config.STORAGE_OBJECT_ACL ? { ...params, ACL: "private" } : params
}

/** What one copy came to. */
export type HeldCopyOutcome =
  | { readonly status: "copied"; readonly bytes: number; readonly contentType: string | null }
  /** Nothing was stored at the source key (already deleted, or never written). */
  | { readonly status: "missing" }
  /** Larger than one copy call takes (`MAX_SINGLE_COPY_BYTES`): not copied; the caller deletes it all the same. */
  | { readonly status: "too_large" }

/** The most one storage copy call copies (the S3 API's single-copy limit); a larger file is not held. */
export const MAX_SINGLE_COPY_BYTES = 5 * 1024 ** 3

/** A key's path as a copy source names it (each segment escaped, the slashes kept). */
const copySourceOf = (key: string): string => `/${config.R2_BUCKET_NAME}/${encodeURIComponent(key).replace(/%2F/g, "/")}`

/**
 * Copy `sourceKey`'s bytes to the held key `heldKey`, confirmed by a HEAD of
 * the copy. Throws on a refused key, a failed copy, a copy that did not land,
 * or `signal` aborting it (the hold's deadline); answers `missing` when the
 * source is not there and `too_large` for a file one copy call does not take.
 * No message names a held key's random part.
 */
export async function copyObjectToHeldKey(sourceKey: string, heldKey: string, opts: { readonly signal?: AbortSignal } = {}): Promise<HeldCopyOutcome> {
  if (jobIdOfContentCheckHeldKey(heldKey) === null) throw new Error(`[held-objects] ${redactStoragePath(heldKey)} is not a content-check held key`)
  if (isHeldKey(sourceKey) || keptStoragePrefix(sourceKey)) throw new Error(`[held-objects] ${redactStoragePath(sourceKey)} is under a kept prefix and is not held`)
  assertOrdinaryMediaKey(sourceKey)
  if (storageDeletesSkipped()) throw new Error(`[held-objects] not holding ${sourceKey}: ${STORAGE_DELETES_OFF}`)
  const signalled = opts.signal ? { abortSignal: opts.signal } : {}
  const source = await headR2Object(sourceKey, signalled)
  if (!source.exists) return { status: "missing" }
  if ((source.sizeBytes ?? 0) > MAX_SINGLE_COPY_BYTES) return { status: "too_large" }
  await s3.send(
    new CopyObjectCommand(withHeldObjectParams({
      Bucket: config.R2_BUCKET_NAME,
      Key: heldKey,
      CopySource: copySourceOf(sourceKey),
      MetadataDirective: "REPLACE",
      ContentType: source.contentType ?? "application/octet-stream",
      CacheControl: HELD_OBJECT_CACHE_CONTROL,
    })),
    { ...storageTransferOptions(source.sizeBytes ?? 0), ...signalled },
  )
  const copied = await headR2Object(heldKey, signalled)
  if (!copied.exists) throw new Error(`[held-objects] the copy of ${sourceKey} did not land`)
  return { status: "copied", bytes: copied.sizeBytes ?? source.sizeBytes ?? 0, contentType: copied.contentType ?? source.contentType ?? null }
}

/** What a delete of held keys came to. */
export interface HeldDeleteOutcome {
  /** Keys storage confirmed gone (a key already gone counts: a delete is idempotent). */
  readonly deleted: readonly string[]
  /** Keys still there, or whose delete could not be confirmed. */
  readonly notDeleted: readonly string[]
  /** This deployment deletes nothing (STORAGE_DELETES=skip): nothing was sent. */
  readonly skipped: boolean
}

const DELETE_BATCH = 1000

/**
 * Delete held keys. Every key must be a content-check held key, or nothing is
 * sent (throws). Never throws for storage's own failures: a key it does not
 * confirm gone is answered in `notDeleted`, for the caller's next pass.
 */
export async function deleteHeldObjects(keys: readonly string[]): Promise<HeldDeleteOutcome> {
  const unique = [...new Set(keys)]
  const foreign = unique.find((key) => jobIdOfContentCheckHeldKey(key) === null)
  if (foreign !== undefined) throw new Error(`[held-objects] ${redactStoragePath(foreign)} is not a content-check held key; nothing deleted`)
  if (unique.length === 0) return { deleted: [], notDeleted: [], skipped: false }
  if (storageDeletesSkipped()) {
    console.warn(`[held-objects] not deleting ${unique.length} held file(s): ${STORAGE_DELETES_OFF}`)
    return { deleted: [], notDeleted: unique, skipped: true }
  }
  const deleted: string[] = []
  const notDeleted: string[] = []
  for (let i = 0; i < unique.length; i += DELETE_BATCH) {
    const batch = unique.slice(i, i + DELETE_BATCH)
    try {
      const result = await s3.send(new DeleteObjectsCommand({ Bucket: config.R2_BUCKET_NAME, Delete: { Objects: batch.map((Key) => ({ Key })) } }))
      const failed = result.Errors ?? []
      if (failed.some((e) => !e.Key)) {
        // An error that names no key: only what storage listed as deleted is gone.
        const gone = new Set((result.Deleted ?? []).map((d) => d.Key))
        for (const key of batch) (gone.has(key) ? deleted : notDeleted).push(key)
      } else {
        const kept = new Set(failed.map((e) => e.Key as string))
        for (const key of batch) (kept.has(key) ? notDeleted : deleted).push(key)
      }
    } catch (err) {
      console.error(`[held-objects] the delete of ${batch.length} held file(s) failed: ${err instanceof Error ? err.message : String(err)}`)
      notDeleted.push(...batch)
    }
  }
  return { deleted, notDeleted, skipped: false }
}
