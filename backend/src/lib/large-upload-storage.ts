// @reads-none talks only to object storage; reads no repo file
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { config } from "./config.js"
import { s3, storageClientOptions, withObjectAcl } from "./storage.js"
import { boundedStorageClientConfig } from "./storage-timeouts.js"
import { hasUploadPolicies } from "./upload-policy.js"
import { MEDIA_IMPORT_MAX_BYTES, MEDIA_IMPORT_MAX_SEC } from "./media-import-length.js"

/**
 * The large-upload lane's storage side (decided 2026-11-17): a browser sends a
 * long video or audio file straight to object storage in parts, through
 * presigned UploadPart URLs, so the file never passes through (or is buffered
 * by) this server and any size works. `routes/large-upload.ts` is its only
 * caller.
 *
 * THE UPLOAD-POLICY RULE. A deployment's upload policy (`lib/upload-policy.ts`)
 * reads the bytes of every upload before it is stored. On this lane the bytes
 * never reach us, so no policy could see them: while ANY policy is registered
 * the lane is closed. Every function here that mints a capability or finishes
 * an object asks {@link assertLargeUploadLaneOpen} first, so the refusal lives
 * in the module that holds the signer, not only in the route — the presigner
 * scan in `lib/__tests__/upload-policy.test.ts` allows this file on that proof.
 * A refused client falls back to `POST /v1/upload`, whose bytes the policy sees.
 */

/** How long a part's presigned PUT stays valid: a few hours, so a slow link can send a big file. */
export const LARGE_UPLOAD_PART_URL_TTL_SEC = 6 * 60 * 60

/** How long the presigned GET the server probes the finished object with stays valid. */
const READ_URL_TTL_SEC = 15 * 60

/** The smallest part (16 MiB): well over the store's 5 MiB minimum. */
export const LARGE_UPLOAD_MIN_PART_BYTES = 16 * 1024 * 1024

/** At most this many parts (the store allows 10,000; the margin keeps rounding honest). */
export const LARGE_UPLOAD_MAX_PARTS = 9_000

/**
 * The part size for a file of `sizeBytes`: max(16 MiB, ceil(size / 9,000)).
 * Every part but the last has exactly this size — Cloudflare R2 requires equal
 * parts, so the browser must cut at this size.
 */
export function largeUploadPartSize(sizeBytes: number): number {
  return Math.max(LARGE_UPLOAD_MIN_PART_BYTES, Math.ceil(sizeBytes / LARGE_UPLOAD_MAX_PARTS))
}

/** How many parts a file of `sizeBytes` is sent in at `partSize`. */
export function largeUploadPartCount(sizeBytes: number, partSize: number): number {
  return Math.max(1, Math.ceil(sizeBytes / partSize))
}

/** The lane is closed on this deployment (an upload policy is registered). */
export class LargeUploadUnavailableError extends Error {
  readonly code = "large_upload_unavailable"
  constructor() {
    super("Large uploads are not available on this deployment. Upload the file with POST /v1/upload instead.")
    this.name = "LargeUploadUnavailableError"
  }
}

/**
 * The biggest file the lane takes: the editor's import ceiling
 * (`MEDIA_IMPORT_MAX_BYTES`, 10 GiB), the same the direct-file link lane holds.
 * At most 640 parts of 16 MiB.
 */
export const LARGE_UPLOAD_MAX_BYTES = MEDIA_IMPORT_MAX_BYTES

/** The longest file the lane takes: the import length rule (`MEDIA_IMPORT_MAX_SEC`), checked when it completes. */
export const LARGE_UPLOAD_MAX_DURATION_SEC = MEDIA_IMPORT_MAX_SEC

/** The kinds of file the lane takes. */
export const LARGE_UPLOAD_KINDS = ["video", "audio"] as const
export type LargeUploadKind = (typeof LARGE_UPLOAD_KINDS)[number]

/** Whether a file of `category` may take the lane. */
export function isLargeUploadKind(category: string | null | undefined): category is LargeUploadKind {
  return LARGE_UPLOAD_KINDS.some((kind) => kind === category)
}

/** Whether the lane is open on this deployment: closed while any upload policy is registered (as {@link assertLargeUploadLaneOpen} refuses). */
export function largeUploadLaneOpen(): boolean {
  return !hasUploadPolicies()
}

/** Refuse when any upload policy is registered: its check could never see this lane's bytes. */
export function assertLargeUploadLaneOpen(): void {
  if (hasUploadPolicies()) throw new LargeUploadUnavailableError()
}

let signer: S3Client | undefined

/**
 * The client presigned URLs are made with: the storage client's own options,
 * but with checksums only where the store requires them — otherwise the SDK
 * signs a checksum into each part's URL that a browser's plain PUT cannot send.
 */
function signingClient(): S3Client {
  signer ??= new S3Client({ ...storageClientOptions(), ...boundedStorageClientConfig(), requestChecksumCalculation: "WHEN_REQUIRED" })
  return signer
}

/** The origin part addresses are signed for, once known (it depends only on the storage configuration). */
let partOrigin: Promise<string> | undefined

/**
 * The origin (scheme and host, nothing else) every part address points at: what a page with a strict
 * Content-Security-Policy must allow in `connect-src` before it can send parts. Taken from an address
 * signed by the same client and configuration as the real ones, so it cannot drift from them. Null while
 * the lane is closed, or when no address can be signed.
 */
export async function largeUploadOrigin(): Promise<string | null> {
  if (!largeUploadLaneOpen()) return null
  // Signed exactly as a real part is (the same function), for a one-byte part of no upload: only its origin is kept.
  partOrigin ??= presignLargeUploadParts("origin", "origin", 1, LARGE_UPLOAD_MIN_PART_BYTES, undefined, 1).then(([signed]) => new URL(signed!).origin)
  try {
    knownPartOrigin = await partOrigin
    return knownPartOrigin
  } catch {
    partOrigin = undefined
    return null
  }
}

/** {@link largeUploadOrigin}'s answer once it has been read. */
let knownPartOrigin: string | undefined

/**
 * {@link largeUploadOrigin} for a caller that cannot wait (a widget's
 * Content-Security-Policy, declared while an MCP session registers): the
 * origin once it has been read, null before that (the read is started then)
 * and while the lane is closed. The upload-link routes read it when they
 * register, at boot.
 */
export function largeUploadOriginNow(): string | null {
  if (!largeUploadLaneOpen()) return null
  if (knownPartOrigin === undefined) {
    void largeUploadOrigin()
    return null
  }
  return knownPartOrigin
}

/** The object metadata entry that names which upload joined the object (`x-amz-meta-upload-tag`). */
const UPLOAD_TAG_METADATA = "upload-tag"

/**
 * Open a multipart upload for `key`; answers its upload id. `tag` (a random id the upload's token carries) is
 * written into the joined object's metadata, so a completion can tell its own join from another file at the same key.
 */
export async function createLargeUpload(key: string, mimeType: string, tag?: string): Promise<string> {
  assertLargeUploadLaneOpen()
  const res = await s3.send(
    new CreateMultipartUploadCommand(withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: key,
      ContentType: mimeType,
      CacheControl: "public, max-age=31536000, immutable",
      ...(tag ? { Metadata: { [UPLOAD_TAG_METADATA]: tag } } : {}),
    })),
  )
  if (!res.UploadId) throw new Error("Storage opened no multipart upload")
  return res.UploadId
}

/** The exact byte length of part `partNumber` (1-based): `partSize`, the last part the remainder. */
export function largeUploadPartLength(sizeBytes: number, partSize: number, partNumber: number): number {
  return Math.min(partSize, sizeBytes - (partNumber - 1) * partSize)
}

/**
 * One presigned UploadPart PUT URL per part, part 1 first. Each URL has its
 * part's exact length signed in (`content-length` among its signed headers),
 * so storage itself refuses a part of any other size — a client cannot send
 * more than it declared. A browser sets Content-Length from the body itself,
 * so a PUT of exactly that slice matches the signature; no other header is
 * signed but `host`.
 *
 * `only`: sign just these part numbers (fresh URLs for the parts a resumed
 * upload still has to send), in the order given; numbers outside the upload
 * are dropped. `expiresInSec`: how long they stay valid (at most
 * {@link LARGE_UPLOAD_PART_URL_TTL_SEC}, at least 1 s).
 */
export async function presignLargeUploadParts(
  key: string,
  uploadId: string,
  sizeBytes: number,
  partSize: number,
  only?: readonly number[],
  expiresInSec: number = LARGE_UPLOAD_PART_URL_TTL_SEC,
): Promise<string[]> {
  assertLargeUploadLaneOpen()
  const client = signingClient()
  const count = largeUploadPartCount(sizeBytes, partSize)
  const numbers = only
    ? only.filter((n) => Number.isInteger(n) && n >= 1 && n <= count)
    : Array.from({ length: count }, (_, i) => i + 1)
  return Promise.all(
    numbers.map((PartNumber) =>
      getSignedUrl(
        client,
        new UploadPartCommand({
          Bucket: config.R2_BUCKET_NAME,
          Key: key,
          UploadId: uploadId,
          PartNumber,
          ContentLength: largeUploadPartLength(sizeBytes, partSize, PartNumber),
        }),
        { expiresIn: Math.max(1, Math.min(LARGE_UPLOAD_PART_URL_TTL_SEC, Math.floor(expiresInSec))), signableHeaders: new Set(["content-length"]) },
      ),
    ),
  )
}

export interface UploadedPart {
  readonly partNumber: number
  readonly etag: string
  readonly sizeBytes: number
}

/** Every part the store holds for the upload, in part order (follows the listing's pages). */
export async function listLargeUploadParts(key: string, uploadId: string): Promise<UploadedPart[]> {
  const parts: UploadedPart[] = []
  let marker: string | undefined
  for (;;) {
    const res = await s3.send(
      new ListPartsCommand({
        Bucket: config.R2_BUCKET_NAME,
        Key: key,
        UploadId: uploadId,
        ...(marker ? { PartNumberMarker: marker } : {}),
      }),
    )
    for (const p of res.Parts ?? []) {
      if (p.PartNumber !== undefined && p.ETag) parts.push({ partNumber: p.PartNumber, etag: p.ETag, sizeBytes: p.Size ?? 0 })
    }
    if (!res.IsTruncated || !res.NextPartNumberMarker) break
    marker = res.NextPartNumberMarker
  }
  return [...parts].sort((a, b) => a.partNumber - b.partNumber)
}

/** Join the parts into the object. The ETags come from the store's own listing, never the browser. */
export async function completeLargeUpload(key: string, uploadId: string, parts: readonly UploadedPart[]): Promise<void> {
  assertLargeUploadLaneOpen()
  await s3.send(
    new CompleteMultipartUploadCommand({
      Bucket: config.R2_BUCKET_NAME,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
    }),
  )
}

/** The finished object's byte size, as the store reports it. */
export async function largeUploadObjectSize(key: string): Promise<number | undefined> {
  const res = await s3.send(new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }))
  return res.ContentLength
}

/** The finished object's byte size and the upload tag it was joined with (none: not joined by a tagged upload). */
export async function largeUploadObjectFacts(key: string): Promise<{ readonly sizeBytes: number | undefined; readonly tag: string | null }> {
  const res = await s3.send(new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }))
  return { sizeBytes: res.ContentLength, tag: res.Metadata?.[UPLOAD_TAG_METADATA] ?? null }
}

/**
 * Up to `length` bytes of the finished object from `start` (a ranged read
 * through the storage client; fewer at the object's end). The lane reads a
 * few header bytes with it to learn where an MP4/MOV keeps its index.
 */
export async function readLargeUploadRange(key: string, start: number, length: number): Promise<Buffer> {
  const res = await s3.send(
    new GetObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key, Range: `bytes=${start}-${start + length - 1}` }),
  )
  const body = res.Body as { transformToByteArray?: () => Promise<Uint8Array> } | undefined
  if (!body?.transformToByteArray) return Buffer.alloc(0)
  return Buffer.from(await body.transformToByteArray())
}

/** A short-lived presigned GET of the finished object, for the server's own probe and thumbnail. */
export async function presignLargeUploadRead(key: string): Promise<string> {
  return getSignedUrl(signingClient(), new GetObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }), {
    expiresIn: READ_URL_TTL_SEC,
  })
}

/**
 * Abort the upload: the store drops the parts it holds. Not a delete of any
 * object — the upload is one this deployment opened and no object exists yet —
 * so it does not ask the STORAGE_DELETES setting.
 */
export async function abortLargeUpload(key: string, uploadId: string): Promise<void> {
  await s3.send(new AbortMultipartUploadCommand({ Bucket: config.R2_BUCKET_NAME, Key: key, UploadId: uploadId }))
}
