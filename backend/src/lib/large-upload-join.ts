// @reads-none talks only to object storage; reads no repo file
import { largeUploadObjectFacts } from "./large-upload-storage.js"
import type { LargeUploadTokenPayload } from "./large-upload-token.js"

/**
 * Whether the object at an upload's key is that upload's own join. Uploads through one MCP upload link, or one
 * signed-in `Idempotency-Key`, all write to the same key, so an object there may be another upload's file: a
 * completion carries on from a join only when it is its own (and never removes another's).
 *
 *   - `none`: nothing is stored at the key;
 *   - `ours`: the object has the size this upload declared and, when the upload's token carries an object tag, the
 *     same tag in its metadata (lib/large-upload-storage.ts `createLargeUpload`);
 *   - `other`: any other object.
 *
 * Throws when storage cannot say.
 */
export async function storedJoinOf(payload: Pick<LargeUploadTokenPayload, "key" | "sizeBytes" | "objectTag">): Promise<"none" | "ours" | "other"> {
  let facts: Awaited<ReturnType<typeof largeUploadObjectFacts>>
  try {
    facts = await largeUploadObjectFacts(payload.key)
  } catch (err) {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null
    if (e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404) return "none"
    throw err
  }
  if (facts.sizeBytes !== payload.sizeBytes) return "other"
  if (payload.objectTag !== undefined && facts.tag !== payload.objectTag) return "other"
  return "ours"
}
