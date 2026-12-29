// @reads-none streams only the local media files its callers produced (job work dirs, temp files)
import type { CopyObjectCommandInput, CreateMultipartUploadCommandInput, ObjectCannedACL, PutObjectCommandInput } from "@aws-sdk/client-s3"
import { type S3ClientConfig, S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, DeleteObjectsCommand, CopyObjectCommand, HeadObjectCommand, ListObjectsV2Command, CreateBucketCommand, PutBucketPolicyCommand } from "@aws-sdk/client-s3"
import { Upload } from "@aws-sdk/lib-storage"
import { randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import { open, stat } from "node:fs/promises"
import { extname } from "node:path"
import { Readable, Transform } from "node:stream"
import { config } from "./config.js"
import { safeFetch } from "./safe-fetch.js"
import { causeChain, describeFetchError, isTransportError } from "./network-errors.js"
import { isWorkerDraining } from "./worker-drain.js"
import { sleep } from "./sleep.js"
import { assertOrdinaryMediaKey } from "./retained-image-keys.js"
import { keptStoragePrefix, type KeptStoragePrefix } from "./kept-storage-prefixes.js"
import { heldAmong, LegalHoldUnavailableError } from "./legal-hold.js"
import { STORAGE_DELETES_OFF, storageDeletesSkipped } from "./storage-deletes-setting.js"
import { evidenceKeyOf, isEvidenceKey, EVIDENCE_STORAGE_PREFIX } from "./evidence-keys.js"
import { isHeldKey, HELD_STORAGE_PREFIX } from "./held-keys.js"
import { redactStoragePath } from "./reserved-storage-paths.js"
import { r2KeyFromPublicUrl } from "./r2-public-key.js"
import { templateKeptKey, templatePreviewKey } from "./template-preview-key.js"
import { IMAGE_HEADER_MAX_READ_BYTES, forgetStoredImage, noteStoredImage } from "./image-dimensions.js"
import { sniffInputType } from "./media-sniff.js"
import { RASTER_SIGNATURE_BYTES, sniffRasterImageFormat, type RasterImageFormat } from "./image-format-sniff.js"
import { IMAGE_OUTPUT_FORMAT_EXT, IMAGE_OUTPUT_FORMAT_MIME } from "@nodaro/shared/models"
import { model3dContentType, model3dFileExtension, type Model3dFormat } from "@nodaro/shared/media"
import type { TransferRateLimits } from "./transfer-watchdog.js"
import { writeDownloadToFile } from "./download-incomplete.js"
import {
  STORAGE_DOWNLOAD_LIMITS,
  STORAGE_LINK_COPY_FETCH_MS,
  boundedStorageClientConfig,
  guardStorageReadBody,
  storageTransferOptions,
} from "./storage-timeouts.js"
import {
  updateStorageUsage,
  reserveStorageIfWithinLimit,
  refundStorage,
  getSizeLimit,
  type FileCategory,
} from "../utils/file-validation.js"

/**
 * Resolve the S3 endpoint: an explicit R2_ENDPOINT (MinIO / any S3-compatible
 * server — the community-compose default) wins; otherwise the Cloudflare R2
 * endpoint is derived from R2_ACCOUNT_ID exactly as before. Exported for the
 * unit test — the S3Client below is constructed at module load, so the
 * selection logic must be testable on its own.
 */
export function resolveStorageEndpoint(cfg: {
  R2_ENDPOINT: string
  R2_ACCOUNT_ID: string
}): string {
  return cfg.R2_ENDPOINT || `https://${cfg.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
}

/**
 * Storage is configured when credentials exist AND we know where to send
 * them — either a custom endpoint or an R2 account id. Single source of
 * truth shared with the /v1/setup/status probe.
 */
/**
 * A quota-reserved upload refused because the user is at their storage limit.
 * A TYPED signal (not a message grep) so callers that must stop copying more
 * on quota — meta-ads copy-all-videos — detect it without coupling to the
 * thrown string. The `storage-limit-exceeded:` message prefix is kept for the
 * existing log/telemetry paths.
 */
export class StorageLimitError extends Error {
  readonly code = "storage-limit-exceeded"
  constructor(bytes: number) {
    super(`storage-limit-exceeded: atomic reservation of ${bytes} bytes refused`)
    this.name = "StorageLimitError"
  }
}

/** True when `err` is a storage-quota refusal (typed, or the legacy message prefix). */
export function isStorageLimitError(err: unknown): boolean {
  return err instanceof StorageLimitError || (err instanceof Error && err.message.includes("storage-limit-exceeded"))
}

export function isStorageConfigured(): boolean {
  return Boolean(
    config.R2_ACCESS_KEY_ID &&
    config.R2_SECRET_ACCESS_KEY &&
    (config.R2_ENDPOINT || config.R2_ACCOUNT_ID),
  )
}

/** The storage clients' options — ONE factory, so the job client, the
 *  viewer client below and the large-upload signer (`lib/large-upload-storage.ts`)
 *  can never drift apart. */
export function storageClientOptions(): S3ClientConfig {
  return {
    // "auto" is R2's value and MinIO ignores it; Supabase-local ("local") and
    // DO Spaces / AWS ("nyc3", "us-east-1", …) reject it. See R2_REGION.
    region: config.R2_REGION,
    endpoint: resolveStorageEndpoint(config),
    // MinIO and most self-hosted S3 servers require path-style addressing.
    forcePathStyle: config.R2_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: config.R2_ACCESS_KEY_ID,
      secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    },
    // Bounded (Track 0.12): without a handler every call could hang forever.
    // See lib/storage-timeouts.ts for what bounds what. A fresh object per
    // client, so each builds its own connection pool.
    ...boundedStorageClientConfig(),
  }
}

export const s3 = new S3Client(storageClientOptions())

/**
 * The client for streams piped to a VIEWER (`streamR2Object`) — the same bounds,
 * its own connection pool. A viewer's stream holds its connection for as long
 * as they watch; on the shared pool enough of them would make job uploads and
 * downloads wait for a connection, and fail at the connect bound (decided
 * 2026-10-04).
 */
export const viewerS3 = new S3Client(storageClientOptions())

/**
 * THE object-ACL seam. Every object write in this repo — Put, Copy and
 * multipart Upload, in lib/ and in routes/ — passes its params through here.
 *
 * Default is empty, so nothing is added and the request is byte-identical to
 * before this existed: Cloud keeps sending no ACL to R2, and self-host keeps
 * relying on the boot-time bucket policy below. It is one function rather
 * than a literal at each site because the literal WAS at each site — seven of
 * them — and the eighth call site somebody adds is the one that silently
 * writes an unreadable object. See STORAGE_OBJECT_ACL.
 */
export function withObjectAcl<T extends PutObjectCommandInput | CopyObjectCommandInput | CreateMultipartUploadCommandInput>(
  params: T,
): T {
  const acl = config.STORAGE_OBJECT_ACL
  return acl ? { ...params, ACL: acl as ObjectCannedACL } : params
}

/**
 * Anonymous-read bucket policy for self-host storage: the app hands the
 * browser plain public URLs (`R2_PUBLIC_URL/<key>`), so objects must be
 * readable without auth — same posture as the public R2 bucket on cloud.
 * Writes still require the access keys. Exported for the unit test.
 */
export function buildPublicReadPolicy(bucket: string): string {
  return JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { AWS: ["*"] },
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/*`],
      },
      // A restricted file's evidence copy (migration 583) is read by nobody.
      {
        Effect: "Deny",
        Principal: { AWS: ["*"] },
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/${EVIDENCE_STORAGE_PREFIX}*`],
      },
      // A blocked result's files held for an admin's review (lib/held-keys.ts) are read by nobody either:
      // an admin reads them through the API, with the storage client's own credentials.
      {
        Effect: "Deny",
        Principal: { AWS: ["*"] },
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/${HELD_STORAGE_PREFIX}*`],
      },
    ],
  })
}

/**
 * Self-host boot helper: create the bucket and open anonymous reads on a
 * CUSTOM S3 endpoint (MinIO etc.). Deliberately a no-op on Cloudflare R2
 * (no R2_ENDPOINT): R2 API tokens are object-scoped and cannot create
 * buckets, and the cloud bucket already exists. Every failure is logged
 * and swallowed — a storage hiccup at boot must not take the API down;
 * the /v1/setup/status probe surfaces the broken state instead.
 */
export async function ensureStorageBucket(): Promise<void> {
  if (!config.R2_ENDPOINT || !isStorageConfigured()) return
  const bucket = config.R2_BUCKET_NAME
  try {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    console.log(`[storage] created bucket "${bucket}" on ${config.R2_ENDPOINT}`)
  } catch (err) {
    const name = err instanceof Error ? err.name : ""
    if (name !== "BucketAlreadyOwnedByYou" && name !== "BucketAlreadyExists") {
      console.error(`[storage] failed to create bucket "${bucket}":`, err)
      return
    }
  }
  try {
    await s3.send(
      new PutBucketPolicyCommand({ Bucket: bucket, Policy: buildPublicReadPolicy(bucket) }),
    )
  } catch (err) {
    console.error(`[storage] failed to set public-read policy on "${bucket}":`, err)
  }
}

type MediaType = "image" | "video" | "audio"

const MEDIA_EXT: Record<MediaType, string> = { video: "mp4", audio: "wav", image: "png" }
const MEDIA_MIME: Record<MediaType, string> = { video: "video/mp4", audio: "audio/wav", image: "image/png" }

/**
 * Video containers a writer may KEEP instead of the default mp4 stamp.
 *
 * `mov` exists for Seedance 2.5's `output_format: "mov"` (H.264 yuv444p +
 * PCM): re-fed as the reference on the next extension it roughly halves the
 * colour drift at the join, which only works if the bytes survive un-
 * transcoded AND are served with an honest content type. Opt-in per call —
 * `mp4`/`video/mp4` stays the default for every existing caller, and the
 * browser-safe deliverable paths (`uploadVideoMaybeWatermark`,
 * `watermarkLocalVideoAndUpload`) never pass it. The other writer is a
 * text-to-video CHILD job that asked Seedance 2.5 for mov: its video is never
 * shown to its owner, and its parent re-encodes it before delivery.
 */
const VIDEO_EXT_MIME = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  // A kept original (`lib/video-result-store.ts`, decided 2026-11-22) is stored
  // as the container it is: a WebM or Matroska file.
  webm: "video/webm",
  mkv: "video/x-matroska",
} as const
export type VideoContainerExt = keyof typeof VIDEO_EXT_MIME

/**
 * Audio containers a LOCAL file is stored as. The name and the content type
 * follow the file a producer wrote, which it names by its format
 * (`audio.mp3`, `output.${audioFormat}`). The blanket `.wav` / `audio/wav`
 * stamp served Extract Audio's MP3 (and Trim Audio's MP3 or AAC choice) as a
 * ".wav" file (docs rebuild, item 8). A file with no recognised extension
 * keeps the old `.wav` stamp.
 */
const AUDIO_EXT_MIME = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
} as const
type AudioContainerExt = keyof typeof AUDIO_EXT_MIME

function isAudioContainerExt(ext: string | undefined): ext is AudioContainerExt {
  return ext !== undefined && Object.hasOwn(AUDIO_EXT_MIME, ext)
}

/** The audio container a local file's name declares, if it is one we store. */
function audioExtOf(filePath: string): AudioContainerExt | undefined {
  const ext = extname(filePath).slice(1).toLowerCase()
  return isAudioContainerExt(ext) ? ext : undefined
}

/** How much of a file names its audio container (`sniffInputType`: an `ftyp` or RIFF form at bytes 8 to 12). */
const AUDIO_SIGNATURE_BYTES = 12

/**
 * AUDIO COPIED FROM A LINK IS STORED AS WHAT ITS BYTES ARE. A provider's
 * result (Suno's MP3, a model's FLAC or M4A) was keyed `audios/<id>.wav` and
 * served as `audio/wav` whatever it held. It is keyed and typed by its own
 * signature, never the link's name nor the server's word for it. A file with
 * no audio signature listed here, or a container this store has no audio name
 * for (WebM), keeps the `.wav` stamp. Two finalizers of one job store the same
 * bytes, so they pick the same key. Objects stored before this rule keep
 * their names.
 */
function audioExtOfHead(head: Buffer): AudioContainerExt | undefined {
  const ext = sniffInputType(head, "audio")?.ext
  return isAudioContainerExt(ext) ? ext : undefined
}

/**
 * Resolve `{ key, contentType }` for one produced-media upload. Without
 * `ext` (or `imageFormat`) this is exactly `r2Key(jobId, type)` + `MEDIA_MIME[type]`.
 */
function mediaTarget(
  jobId: string,
  type: MediaType,
  ext?: VideoContainerExt | AudioContainerExt,
  imageFormat?: RasterImageFormat,
): { key: string; contentType: string } {
  if (type === "video" && ext && ext !== "mp4" && Object.hasOwn(VIDEO_EXT_MIME, ext)) {
    return { key: mediaObjectKey(jobId, type, ext), contentType: VIDEO_EXT_MIME[ext as VideoContainerExt] }
  }
  if (type === "audio" && isAudioContainerExt(ext) && ext !== "wav") {
    return { key: mediaObjectKey(jobId, type, ext), contentType: AUDIO_EXT_MIME[ext] }
  }
  if (type === "image" && imageFormat && imageFormat !== "png") {
    return { key: mediaObjectKey(jobId, type, IMAGE_OUTPUT_FORMAT_EXT[imageFormat]), contentType: IMAGE_OUTPUT_FORMAT_MIME[imageFormat] }
  }
  return { key: r2Key(jobId, type), contentType: MEDIA_MIME[type] }
}

/**
 * IMAGES ARE STORED AS WHAT THEIR BYTES ARE. Every image these writers store
 * — a render of our own (an overlay asked for as WebP or JPEG, a frame, a
 * collage), a provider's result, a link copied into storage — is keyed and
 * typed by its own signature: `images/<id>.webp` served as `image/webp`,
 * never stamped `.png` over WebP bytes. A file whose signature is not a PNG,
 * JPEG, WebP or GIF (an SVG included: it is not made safe on these paths)
 * keeps the `.png` stamp. Two finalizers of one job store the same bytes, so
 * they pick the same key. Objects stored before this rule keep their names.
 */
async function imageFormatOfFile(filePath: string): Promise<RasterImageFormat | undefined> {
  const handle = await open(filePath, "r")
  try {
    const head = Buffer.alloc(RASTER_SIGNATURE_BYTES)
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    return sniffRasterImageFormat(head.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

/**
 * A response body's first `bytes` bytes (fewer when it is shorter), and the
 * WHOLE body as a stream: the chunks read for the head first, then the rest.
 * Destroying the stream cancels the body.
 */
async function peekBodyHead(
  body: import("stream/web").ReadableStream<Uint8Array>,
  bytes: number,
): Promise<{ head: Buffer; source: Readable }> {
  const reader = body.getReader()
  const chunks: Buffer[] = []
  let length = 0
  let ended = false
  try {
    while (length < bytes) {
      const next = await reader.read()
      if (next.done) {
        ended = true
        break
      }
      chunks.push(Buffer.from(next.value))
      length += next.value.byteLength
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined)
    throw err
  }
  async function* whole(): AsyncGenerator<Buffer> {
    yield* chunks
    if (ended) return
    let finished = false
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) {
          finished = true
          return
        }
        yield Buffer.from(next.value)
      }
    } finally {
      if (!finished) await reader.cancel().catch(() => undefined)
    }
  }
  return { head: Buffer.concat(chunks, length), source: Readable.from(whole(), { objectMode: false }) }
}

// Immutable assets keyed by job ID — cache for 1 year
const R2_CACHE_CONTROL = "public, max-age=31536000, immutable"

/**
 * THE key builder for produced media: `<type>s/<id>.<ext>` — `images/`,
 * `videos/`, `audios/`. Every writer in this repo goes through it, including
 * the ones that hand `uploadBufferToR2` a raw key: nine call sites spelled
 * `audio/…` by hand and split the audio store across two prefixes (#754); a
 * structural test (`__tests__/media-key-prefixes.test.ts`) keeps it that way.
 * Private cloud plugins reach it as `tk.storage.mediaObjectKey` — until each
 * adopts it, plugin-minted keys can still carry the singular prefix. Objects
 * already under `audio/` stay where they are — every one is referenced from
 * the DB (assets / jobs.output_data), which is what deletion and cleanup key
 * off — so nothing needs moving; new writes land here.
 */
export function mediaObjectKey(id: string, type: MediaType, ext: string = MEDIA_EXT[type]): string {
  return `${type}s/${id}.${ext}`
}

// A provider-INPUT scratch object (a re-encoded or trimmed copy of the
// user's media that only exists so a vendor can fetch it) is keyed by
// `lib/job-scratch-keys.ts`, in its job's scratch folder, and written by
// `lib/job-scratch.ts`, which empties the folder when the job ends.

/**
 * Build the R2 object key for a given job and media type.
 */
function r2Key(jobId: string, type: MediaType): string {
  return mediaObjectKey(jobId, type)
}

/**
 * Build the public URL for an R2 key. Exported so callers that persist a bare
 * R2 KEY (e.g. the video-analysis window checkpoint) can reconstruct the public
 * URL on re-entry without re-deriving the CDN base.
 */
export function r2Url(key: string): string {
  // A held file (lib/held-keys.ts) has no public address: nothing may hand one out.
  refuseHeldKey(key)
  return `${config.R2_PUBLIC_URL}/${key}`
}

/** Audio-inclusive MIME map for recast fork copies. The generic
 *  `copyR2ObjectToPrefix` has no audio entries and mints uuid keys, so a
 *  forked `.wav`/`.mp3` would land as application/octet-stream under a lost
 *  suffix — hence this dedicated recast copier. */
const RECAST_COPY_EXT_TO_MIME: Record<string, string> = {
  mp4: "video/mp4",
  // Seedance 2.5 raw-extension objects (`output_format: "mov"`), which a fork
  // must carry across intact — the mov IS the next extension's reference.
  mov: "video/quicktime",
  webm: "video/webm",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
}

/**
 * Physically copy ONE recast-owned R2 object into a fork-owned key, R2-to-R2
 * (`CopyObjectCommand` — no egress, storage only). The caller encodes the
 * whole fork key (type prefix + fork-scoped id + suffix + ext) in `destKey`;
 * this preserves it and sets `ContentType` from the audio-inclusive map above
 * (MetadataDirective REPLACE, so a source with a drifted type is corrected).
 *
 * Returns the fork public URL and the SOURCE object's byte size (HEAD the
 * source, which is known to exist, rather than the post-copy dest whose HEAD
 * can race; the dest is HEAD-ed only when the source HEAD failed) so the caller
 * can reserve quota. Throws on a foreign source URL
 * (a recast object is always ours — a foreign URL is a fork bug that would
 * leave the fork pointing at someone else's bytes) or an unknown extension.
 */
export async function copyRecastObject(
  sourceUrl: string,
  destKey: string,
): Promise<{ url: string; bytes: number }> {
  refuseEvidenceKey(destKey)
  refuseHeldKey(destKey)
  const sourceKey = r2KeyFromOurUrl(sourceUrl)
  if (!sourceKey) throw new Error(`copyRecastObject: not one of our R2 objects: ${sourceUrl}`)
  refuseHeldKey(sourceKey)
  const ext = destKey.slice(destKey.lastIndexOf(".") + 1).toLowerCase()
  const contentType = RECAST_COPY_EXT_TO_MIME[ext]
  if (!contentType) throw new Error(`copyRecastObject: unknown extension for dest key ${destKey}`)
  const bytes = await getR2ObjectSize(sourceKey)
  await s3.send(
    new CopyObjectCommand(withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: destKey,
      CopySource: `/${config.R2_BUCKET_NAME}/${sourceKey}`,
      ContentType: contentType,
      CacheControl: R2_CACHE_CONTROL,
      MetadataDirective: "REPLACE",
    })),
    storageTransferOptions(bytes),
  )
  // A copy holds no bytes to measure (lib/image-dimensions.ts).
  forgetStoredImage(r2Url(destKey))
  if (bytes > 0) return { url: r2Url(destKey), bytes }
  // 0 = the source HEAD failed (getR2ObjectSize's contract) — never a real
  // size here, because a stalled store now fails the HEAD instead of hanging it.
  // The caller reserves quota from `bytes`, so read it from the destination
  // rather than report a copy that happened as free; like copyR2ObjectToPrefix,
  // that HEAD is not best-effort.
  const head = await s3.send(
    new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: destKey }),
  )
  return { url: r2Url(destKey), bytes: Number(head.ContentLength ?? 0) }
}

/**
 * Stream a body to R2 via multipart upload.
 *
 * Drops any image size this process noted for the key's url first: new bytes
 * are about to land there, and a caller that measures them (an image upload)
 * notes them again once they have.
 */
async function streamToR2(key: string, body: Readable | Buffer, contentType: string, metadata?: Record<string, string>): Promise<void> {
  refuseEvidenceKey(key)
  refuseHeldKey(key)
  forgetStoredImage(r2Url(key))
  const upload = new Upload({
    client: s3,
    params: withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: R2_CACHE_CONTROL,
      ...(metadata ? { Metadata: metadata } : {}),
    }),
    partSize: 5 * 1024 * 1024,
    queueSize: 4,
  })
  await upload.done()
}

/**
 * Track storage usage for a user after upload.
 * Fire-and-forget: errors are logged but never thrown.
 */
function trackStorage(trackUserId: string | undefined, sizeBytes: number): void {
  if (!trackUserId || sizeBytes <= 0) return
  updateStorageUsage(trackUserId, sizeBytes).catch((err) => {
    console.error("[storage] Failed to track usage:", err)
  })
}

/**
 * Transform that counts bytes flowing through it and errors once the cap is
 * crossed. Used by uploadToR2 to bound streaming downloads of user-supplied
 * URLs: Content-Length is advisory (attacker-controlled servers may lie or
 * omit it), so authoritative enforcement happens here, mid-stream.
 *
 * With `headBytes` it also keeps a COPY of the first `headBytes` bytes that
 * passed through — an image's header, so the size of what was stored can be
 * read without fetching the file again. The chunks it passes on are untouched.
 */
class SizeLimitedStream extends Transform {
  private counted = 0
  private readonly headChunks: Buffer[] = []
  private headLength = 0
  constructor(private readonly maxBytes: number, private readonly headBytes = 0) {
    super()
  }
  _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    cb: (err?: Error | null, data?: Buffer) => void,
  ): void {
    this.counted += chunk.length
    if (this.counted > this.maxBytes) {
      cb(
        new Error(
          `upload-size-exceeded: ${this.counted} bytes read, cap is ${this.maxBytes}`,
        ),
      )
      return
    }
    if (this.headLength < this.headBytes) {
      const kept = Buffer.from(chunk.subarray(0, this.headBytes - this.headLength))
      this.headChunks.push(kept)
      this.headLength += kept.length
    }
    cb(null, chunk)
  }
  get bytesRead(): number {
    return this.counted
  }
  /** The first `headBytes` bytes that passed through (fewer when the body was shorter). */
  get head(): Buffer {
    return Buffer.concat(this.headChunks, this.headLength)
  }
}

/**
 * The pauses before each re-send of a store's source download after a network
 * failure (2 re-sends, ~4 s). The download is a GET of a file the provider has
 * already made, so sending it again is safe; only the request itself is
 * re-sent (a body cut mid-stream fails the store, as before).
 */
const SOURCE_FETCH_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000]

/** The least time a re-send of the source download must have left after its pause, or it is not made. */
const SOURCE_FETCH_RESEND_ROOM_MS = 10_000

/**
 * `safeFetch` of a store's source, sent again on a network failure (never on
 * a refusal of its own). Every attempt, and the body the upload then streams,
 * share the link copy's ONE time limit (`STORAGE_LINK_COPY_FETCH_MS`), which a
 * budget that counts a link copy reads: a re-send takes only what is left of
 * it, and none is made when too little is left.
 */
async function fetchSourceForStore(sourceUrl: string): Promise<Response> {
  const endsAt = Date.now() + STORAGE_LINK_COPY_FETCH_MS
  for (let attempt = 0; ; attempt++) {
    try {
      return await safeFetch(sourceUrl, { timeoutMs: Math.max(1, endsAt - Date.now()) })
    } catch (err) {
      const refusedHere = causeChain(err).some((link) => link.message?.startsWith("safeFetch:") === true)
      if (refusedHere || !isTransportError(err) || attempt >= SOURCE_FETCH_RETRY_DELAYS_MS.length || isWorkerDraining()) throw err
      const delay = SOURCE_FETCH_RETRY_DELAYS_MS[attempt]!
      if (endsAt - Date.now() < delay + SOURCE_FETCH_RESEND_ROOM_MS) throw err
      console.warn(`[uploadToR2] source download failed (${describeFetchError(err)}) — sending again (${attempt + 1}/${SOURCE_FETCH_RETRY_DELAYS_MS.length}) in ${delay}ms`)
      await sleep(delay)
    }
  }
}

/**
 * Stream a remote URL directly to R2, bounded by
 * `min(getSizeLimit(type), opts.remainingQuotaBytes ?? ∞)` via
 * SizeLimitedStream. Content-Length is an advisory early-reject only.
 *
 * Pass `opts.reserveQuota: true` (together with `trackUserId`) to do an
 * atomic pre-upload reservation of `effectiveCap` bytes through the
 * reserve_storage_if_within_limit RPC. The unused portion is refunded on
 * success; the full reservation is refunded on failure. This is what
 * protects against the concurrent-upload quota oversubscription: the RPC
 * serialises against a FOR UPDATE lock on the profile row, so N parallel
 * callers cannot each pass the same pre-upload snapshot check.
 */
export async function uploadToR2(
  sourceUrl: string,
  jobId: string,
  type: MediaType = "image",
  trackUserId?: string,
  opts: {
    remainingQuotaBytes?: number
    reserveQuota?: boolean
    ext?: VideoContainerExt
  } = {},
): Promise<string> {
  // SHARED-BUCKET PASSTHROUGH (spec 2026-09-04-sai-local-development §9, D16).
  // When this instance's R2_PUBLIC_URL names the SAME bucket its relay target
  // writes to, a finished relayed output is ALREADY an object in our bucket:
  // r2KeyFromOurUrl resolves it, and every downstream consumer works on the
  // far end's key unchanged — createAssetFromJob's `url.replace(R2_PUBLIC_URL
  // + "/", "")` key derivation, the gallery, thumbnails, ffmpeg-utils' R2 fast
  // path, media-delete's bucket gate. Copying it would double the bytes and
  // split ownership of one object across two databases.
  //
  // FLAGGED, not unconditional, and deliberately NOT byte-inert when on: off a
  // shared bucket this branch would change long-standing semantics — a handler
  // that today hands an already-ours URL to uploadToR2 gets an independent
  // copy under the NEW job's key, and two jobs never share an object. Default
  // false ⇒ identical to before, including for the literal string "false" a
  // compose file writes (config.ts parses it strictly; see its comment).
  //
  // QUOTA, and why the return sits ABOVE trackStorage rather than below it:
  // this instance stored nothing, so nothing may be charged. That is one half
  // of a rule the delete paths keep the other half of — a relay-owned object
  // is never counted against this instance's quota IN EITHER DIRECTION, so
  // asset-delete/media-delete/workflow-delete skip both the object delete and
  // the decrement (see isRelayOwnedObject in lib/asset-delete.ts). Decrement
  // without this increment would walk storage_used_bytes negative.
  if (config.R2_SHARED_WITH_RELAY_TARGET && r2KeyFromOurUrl(sourceUrl)) {
    return sourceUrl
  }

  // safeFetch: validate DNS resolution against private/reserved IP ranges at
  // connection time. Without this, a user-supplied sourceUrl resolving to an
  // internal IP (cloud metadata, admin service, 127.0.0.1) would stream that
  // response into R2 and return the public URL — a read-oracle for internal
  // HTTP. See backend/src/lib/safe-fetch.ts.
  const response = await fetchSourceForStore(sourceUrl)
  if (!response.ok) {
    throw new Error(`Failed to download ${type}: ${response.status}`)
  }

  const typeCap = getSizeLimit(type as FileCategory)
  const quotaCap = opts.remainingQuotaBytes ?? Number.POSITIVE_INFINITY
  const effectiveCap = Math.min(typeCap, quotaCap)

  const advertised = parseInt(response.headers.get("content-length") ?? "", 10)
  if (Number.isFinite(advertised) && advertised > effectiveCap) {
    try { await response.body?.cancel() } catch { /* best effort */ }
    throw new Error(
      `upload-size-exceeded: Content-Length ${advertised} > cap ${effectiveCap}`,
    )
  }

  let reserved = false
  if (opts.reserveQuota && trackUserId) {
    reserved = await reserveStorageIfWithinLimit(trackUserId, effectiveCap)
    if (!reserved) {
      try { await response.body?.cancel() } catch { /* best effort */ }
      throw new StorageLimitError(effectiveCap)
    }
  }

  const body = response.body as import("stream/web").ReadableStream<Uint8Array>
  let source: Readable
  let imageFormat: RasterImageFormat | undefined
  let audioExt: AudioContainerExt | undefined
  // An image, and a sound, is keyed and typed by its own leading bytes (IMAGES
  // ARE STORED AS WHAT THEIR BYTES ARE; AUDIO COPIED FROM A LINK likewise).
  if (type === "image" || type === "audio") {
    try {
      const peeked = await peekBodyHead(body, type === "image" ? RASTER_SIGNATURE_BYTES : AUDIO_SIGNATURE_BYTES)
      source = peeked.source
      if (type === "image") imageFormat = sniffRasterImageFormat(peeked.head)
      else audioExt = audioExtOfHead(peeked.head)
    } catch (err) {
      if (reserved) await refundStorage(trackUserId!, effectiveCap).catch((refundErr) => {
        console.error("[uploadToR2] reservation refund failed:", refundErr)
      })
      throw err
    }
  } else {
    source = Readable.fromWeb(body)
  }
  const { key, contentType } = mediaTarget(jobId, type, type === "audio" ? audioExt : opts.ext, imageFormat)
  // An image keeps its header as it streams past, so its size can be noted
  // below from the bytes that were stored (lib/image-dimensions.ts).
  const counter = new SizeLimitedStream(effectiveCap, type === "image" ? IMAGE_HEADER_MAX_READ_BYTES : 0)

  // Propagate teardown: a counter error (or source error) must destroy both
  // sides so the upstream fetch socket is closed and the Upload aborts.
  counter.once("error", (err) => {
    if (!source.destroyed) source.destroy(err)
  })
  source.once("error", (err) => {
    if (!counter.destroyed) counter.destroy(err)
  })
  source.pipe(counter)

  try {
    await streamToR2(key, counter, contentType)
  } catch (err) {
    // Release the quota reservation before surfacing the error, otherwise a
    // failed upload permanently holds the user's quota.
    //
    // Deliberately NO deleteFromR2(key) here. Keys are deterministic
    // (`images/<jobId>.<ext>`, the ext from the bytes) and two finalizers can race on the same job (the
    // worker and the reconcile cron) — a failure-path delete destroys the
    // OTHER writer's successfully-uploaded object while the job row stays
    // `completed`, leaving a charged job with a permanent 404 (incident
    // 2026-06-10, job 7955772a). A failed multipart upload never materializes
    // an object (lib-storage aborts it), so the only things a delete could
    // remove are a phantom committed PutObject (rare, a harmless quota
    // orphan) or another finalizer's good upload (permanent data loss).
    if (reserved) {
      try {
        await refundStorage(trackUserId!, effectiveCap)
      } catch (refundErr) {
        console.error("[uploadToR2] reservation refund failed:", refundErr)
      }
    }
    throw err
  }

  if (reserved) {
    const unused = effectiveCap - counter.bytesRead
    if (unused > 0) {
      await refundStorage(trackUserId!, unused).catch((refundErr) => {
        console.error("[uploadToR2] unused-bytes refund failed:", refundErr)
      })
    }
  } else {
    trackStorage(trackUserId, counter.bytesRead)
  }

  const url = r2Url(key)
  if (type === "image") await noteStoredImage(url, counter.head)
  return url
}

/** A content type that names an image — the stores whose size is noted. */
function isImageContentType(contentType: string): boolean {
  return contentType.toLowerCase().startsWith("image/")
}

/**
 * A write that lands only on the state its caller read (`ifMatch`: the
 * object's ETag; `ifNoneMatch: "*"`: no object), else storage answers 412
 * (`isPreconditionFailed`), and the object's own metadata.
 */
export interface ConditionalWrite {
  readonly ifMatch?: string
  readonly ifNoneMatch?: "*"
  readonly metadata?: Record<string, string>
}

/** True for storage's answer to a conditional write whose condition no longer held. */
export function isPreconditionFailed(err: unknown): boolean {
  return (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === 412
}

/** How a buffer upload is served: by default year-long and immutable, as every stored result. */
export interface BufferUploadOptions {
  /** The object's own `Cache-Control`, for a file that must not be kept by browsers or the CDN (short-lived files). */
  readonly cacheControl?: string
}

export async function uploadBufferToR2(
  buffer: Buffer,
  key: string,
  contentType: string,
  trackUserId?: string,
  conditional?: ConditionalWrite,
  options: BufferUploadOptions = {},
): Promise<string> {
  refuseEvidenceKey(key)
  refuseHeldKey(key)
  await s3.send(
    new PutObjectCommand(withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: options.cacheControl ?? R2_CACHE_CONTROL,
      ...(conditional?.ifMatch !== undefined ? { IfMatch: conditional.ifMatch } : {}),
      ...(conditional?.ifNoneMatch !== undefined ? { IfNoneMatch: conditional.ifNoneMatch } : {}),
      ...(conditional?.metadata !== undefined ? { Metadata: conditional.metadata } : {}),
    })),
    storageTransferOptions(buffer.length),
  )

  trackStorage(trackUserId, buffer.length)

  const url = r2Url(key)
  // The bytes just stored ARE the deliverable (a watermarked or re-encoded
  // image included), so their size is what a job publishing `url` reports.
  if (isImageContentType(contentType)) await noteStoredImage(url, buffer)
  else forgetStoredImage(url)
  return url
}

/**
 * UNCOUNTED FILES: a job's own file kept for the platform's use (a debugging
 * copy beside a result) that is never charged to, and so never given back to,
 * its owner's storage (decided 2026-11-27).
 *
 * The mark lives on the object itself, written with its bytes by the upload
 * that skips the charge (`uploadFileToR2`'s `uncounted`): user metadata
 * `nodaro-uncounted: <the object's own key>`. Every path that gives a job's
 * bytes back sizes them through `storageChargeOf`, which answers 0 for a
 * marked object, so the record and the bytes cannot disagree in any order of
 * events: a later charged upload to the same key replaces the metadata (and is
 * counted again), a failed upload leaves no object, and an object stored
 * before the mark existed carries none (charged, as it always was). The value
 * is the object's key so a copy under another key (`CopyObject` keeps the
 * metadata), which its copier charges, still reads as charged.
 */
const UNCOUNTED_METADATA_KEY = "nodaro-uncounted"

/** The metadata an uncounted upload of `key` writes. */
export function uncountedObjectMetadata(key: string): Record<string, string> {
  return { [UNCOUNTED_METADATA_KEY]: key }
}

/** Whether an object's metadata marks it uncounted: the mark names this very key. */
export function isUncountedObject(key: string, metadata: Record<string, string> | undefined): boolean {
  return metadata?.[UNCOUNTED_METADATA_KEY] === key
}

/** What an object's bytes cost its owner's storage (`storageChargeOf`). */
export interface StorageCharge {
  /** The bytes charged at upload, the bytes a delete gives back: 0 for an uncounted object, and when storage cannot say. */
  readonly bytes: number
  /** The object carries the uncounted mark (`uncountedObjectMetadata`). */
  readonly uncounted: boolean
}

/**
 * The bytes `key` was charged to its owner's storage at upload: its stored
 * size, or 0 when it is marked uncounted (see UNCOUNTED FILES above) or storage
 * cannot answer (as `getR2ObjectSize`). What every path that gives a job's own
 * objects back to their owner's storage sizes them by.
 */
export async function storageChargeOf(key: string): Promise<StorageCharge> {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }))
    if (isUncountedObject(key, head.Metadata)) return { bytes: 0, uncounted: true }
    return { bytes: Number(head.ContentLength ?? 0), uncounted: false }
  } catch {
    return { bytes: 0, uncounted: false }
  }
}

/**
 * Stream a local file directly to R2 without buffering the entire file in memory.
 * An image is keyed and typed by its own bytes (see IMAGES ARE STORED AS WHAT
 * THEIR BYTES ARE above).
 *
 * `opts.uncounted`: the file is kept for the platform's use and is never
 * charged to anyone's storage (`trackUserId` is ignored), and the object is
 * marked so (see UNCOUNTED FILES above), so no delete ever gives it back.
 */
export async function uploadFileToR2(
  filePath: string,
  jobId: string,
  type: MediaType = "video",
  trackUserId?: string,
  opts: { ext?: VideoContainerExt; signal?: AbortSignal; uncounted?: boolean } = {},
): Promise<string> {
  const fileStat = await stat(filePath)
  const imageFormat = type === "image" ? await imageFormatOfFile(filePath) : undefined
  const { key, contentType } = mediaTarget(jobId, type, opts.ext ?? (type === "audio" ? audioExtOf(filePath) : undefined), imageFormat)
  const metadata = opts.uncounted === true ? uncountedObjectMetadata(key) : undefined

  if (opts.signal) {
    opts.signal.throwIfAborted()
    if (fileStat.size > 512 * 1024 * 1024) throw new Error("Cancellable file upload exceeds its byte limit")
    const body = createReadStream(filePath)
    try {
      // Upload.done() races its abort promise without joining multipart requests. A single
      // bounded PUT carries the signal to the HTTP request and closes the input stream.
      await s3.send(new PutObjectCommand(withObjectAcl({ Bucket: config.R2_BUCKET_NAME, Key: key,
        Body: body, ContentLength: fileStat.size, ContentType: contentType, CacheControl: R2_CACHE_CONTROL,
        ...(metadata ? { Metadata: metadata } : {}),
      })), { abortSignal: opts.signal, ...storageTransferOptions(fileStat.size) })
      opts.signal.throwIfAborted()
    } finally { body.destroy() }
  } else await streamToR2(key, createReadStream(filePath), contentType, metadata)

  if (!metadata) trackStorage(trackUserId, fileStat.size)

  const url = r2Url(key)
  if (type === "image") await noteStoredImage(url, filePath)
  else forgetStoredImage(url)
  return url
}

/**
 * The storage key of a job's 3D model: `models/<jobId>.<ext>`, the format's
 * own extension for a single-file model and `zip` for a package. In the job's
 * key family (its stem is the job id), so a deleted or expired job takes it.
 */
export function modelObjectKey(jobId: string, format: Model3dFormat): string {
  return `models/${jobId}.${model3dFileExtension(format)}`
}

/**
 * Stream a job's 3D model file (or its ZIP package) from disk to storage,
 * never through memory, served under the format's own content type and
 * charged to `trackUserId` like every stored result.
 */
export async function uploadModelFileToR2(
  filePath: string,
  jobId: string,
  format: Model3dFormat,
  trackUserId?: string,
): Promise<string> {
  const fileStat = await stat(filePath)
  await streamToR2(modelObjectKey(jobId, format), createReadStream(filePath), model3dContentType(format))
  trackStorage(trackUserId, fileStat.size)
  return r2Url(modelObjectKey(jobId, format))
}

/**
 * Upload a local file to an EXPLICIT, caller-chosen R2 key — for DERIVED,
 * immutable, content-addressed objects (e.g. media proxies) that must not be
 * job-keyed and must not count against a user's storage quota. Unlike
 * `uploadFileToR2`, the key is not built from a job id and `trackStorage` is
 * deliberately NOT called (a proxy is infra, not the user's asset). Reuses the
 * shared ACL + immutable cache-control via `streamToR2`.
 */
export async function uploadLocalFileToR2Key(
  filePath: string,
  key: string,
  contentType: string,
): Promise<string> {
  await streamToR2(key, createReadStream(filePath), contentType)
  return r2Url(key)
}

/**
 * Stream a local file to R2 with a custom key (no jobId-based naming).
 */
export async function uploadFileWithKeyToR2(
  filePath: string,
  key: string,
  contentType: string,
  trackUserId?: string,
): Promise<string> {
  const fileStat = await stat(filePath)
  await streamToR2(key, createReadStream(filePath), contentType)
  trackStorage(trackUserId, fileStat.size)
  const url = r2Url(key)
  if (isImageContentType(contentType)) await noteStoredImage(url, filePath)
  return url
}

// ---------------------------------------------------------------------------
// Template preview copy
// ---------------------------------------------------------------------------

const PREVIEW_EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
}

/**
 * Origin-anchored R2 key extractor. Uses startsWith with a trailing slash to
 * avoid the substring-prefix pitfall (R2_PUBLIC_URL=https://assets.nodaro.ai
 * would otherwise prefix-match https://assets.nodaro.ai.attacker.com/...).
 */
/**
 * Stream an object from the R2 ORIGIN (S3 API) to a local file — bypasses
 * the public CDN entirely. The fallback for Cloudflare's per-edge negative
 * cache: a freshly finalized object can 404 on cdn.nodaro.ai for 40-55min
 * on some edges while the origin has it (incidents 2026-06-10/12). Throws
 * if the object truly doesn't exist, so callers keep a honest failure path.
 */
export async function downloadR2ObjectToFile(
  key: string,
  dest: string,
  /**
   * A caller on a budget (the measure before a Trim / Loop / Combine Videos
   * charge): stop at `timeoutMs` or when `signal` aborts — rejecting with an
   * `AbortError` whose `cause` is the signal's reason, a `TimeoutError` when
   * the time ran out (as `s3.send` and `pipeline` reject) — and refuse an
   * object over `maxBytes`. Every other caller passes none and is bounded by
   * the storage limits alone, as before. `limits` replaces the storage body
   * limits (`STORAGE_DOWNLOAD_LIMITS`) for a caller that has its own — the
   * download that read the file over HTTP would have run under them.
   * `onSource` is told the object's stored type and size before its body is
   * written (`downloadFile`'s hook of the same name).
   */
  bounds: {
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
    readonly maxBytes?: number
    readonly limits?: TransferRateLimits
    readonly onSource?: (source: { readonly contentType?: string; readonly contentLength?: number }) => void
  } = {},
): Promise<void> {
  // A held file is read by an admin's review alone (`streamHeldR2Object`), never into a job.
  refuseHeldKey(key)
  const controller = new AbortController()
  const stops = [
    controller.signal,
    ...(bounds.signal ? [bounds.signal] : []),
    ...(bounds.timeoutMs !== undefined ? [AbortSignal.timeout(Math.max(1, bounds.timeoutMs))] : []),
  ]
  const signal = stops.length > 1 ? AbortSignal.any(stops) : controller.signal
  const res = await s3.send(
    new GetObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }),
    { abortSignal: signal },
  )
  if (!res.Body) throw new Error(`R2 origin returned no body for ${key}`)
  const maxBytes = bounds.maxBytes
  if (maxBytes !== undefined && typeof res.ContentLength === "number" && res.ContentLength > maxBytes) {
    controller.abort()
    throw new Error(`Download exceeds ${Math.round(maxBytes / (1024 * 1024))} MB: r2 object ${key}`)
  }
  bounds.onSource?.({
    ...(res.ContentType ? { contentType: res.ContentType } : {}),
    ...(typeof res.ContentLength === "number" ? { contentLength: res.ContentLength } : {}),
  })
  const body = guardStorageReadBody(res.Body as Readable, {
    sizeBytes: res.ContentLength, startedAt: Date.now(), label: `r2 object ${key}`, controller, limits: bounds.limits ?? STORAGE_DOWNLOAD_LIMITS,
  })
  // The S3 Node handler streams the stored representation, including any
  // content coding. ContentLength measures exactly the bytes written here.
  const expected = typeof res.ContentLength === "number" && Number.isSafeInteger(res.ContentLength) && res.ContentLength >= 0 ? res.ContentLength : undefined
  let received = 0
  const transforms = maxBytes === undefined ? [] : [new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length
      if (received > maxBytes) cb(new Error(`Download exceeds ${Math.round(maxBytes / (1024 * 1024))} MB: r2 object ${key}`))
      else cb(null, chunk)
    },
  })]
  await writeDownloadToFile(body, dest, transforms, expected, `r2 object ${key}`, stops.length > 1 ? signal : undefined)
}

/**
 * Read an object from the R2 ORIGIN (S3 API) fully into a Buffer — bypasses
 * the public CDN entirely. Returns null when the object is absent (NoSuchKey)
 * or on ANY other error, so callers treat a missing/unreadable object as
 * "not present" instead of a thrown failure. Mirrors downloadR2ObjectToFile
 * but buffers small internal artifacts (e.g. the video-analysis checkpoint)
 * that must never be read through the immutable-cached CDN.
 */
export async function readR2ObjectBuffer(key: string): Promise<Buffer | null> {
  return (await readR2Object(key))?.body ?? null
}

/**
 * Read one of OUR objects through the storage client — with its content type
 * and, when the store reports it, its size (checked before buffering so a
 * caller with a cap can refuse without reading the whole thing).
 *
 * This is how code that runs INSIDE the app container reads the install's own
 * media: through `R2_ENDPOINT` (e.g. `http://minio:9000`), which always
 * resolves in there. The public URL (`PUBLIC_URL`/`R2_PUBLIC_URL`, e.g.
 * `http://localhost:3002/storage/…`) is what BROWSERS use and often does not
 * resolve from inside the container — a remapped port, a domain behind a
 * proxy, split-horizon DNS. Fetching our own object by its public URL was how
 * the cloud re-host died with ECONNREFUSED on a perfectly healthy install.
 */
export async function readR2Object(
  key: string,
  opts: { maxBytes?: number } = {},
): Promise<{ body: Buffer; contentType: string | null; size: number | null } | null> {
  // A held file is read by an admin's review alone (`streamHeldR2Object`): here it is not present.
  if (isHeldKey(key)) {
    console.warn(`[storage] not reading ${redactStoragePath(key)}: it is held for review and read through the admin route alone`)
    return null
  }
  try {
    const controller = new AbortController()
    const res = await s3.send(
      new GetObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }),
      { abortSignal: controller.signal },
    )
    if (!res.Body) return null
    const size = typeof res.ContentLength === "number" ? res.ContentLength : null
    if (opts.maxBytes !== undefined && size !== null && size > opts.maxBytes) {
      // Don't read a multi-GB object into memory just to refuse it.
      ;(res.Body as Readable).destroy?.()
      controller.abort()
      return { body: Buffer.alloc(0), contentType: res.ContentType ?? null, size }
    }
    // A body that stalls is stopped by the body rule, which ends the loop with
    // an error — read as "not present" below, like any other failure.
    const guarded = guardStorageReadBody(res.Body as Readable, {
      sizeBytes: size, startedAt: Date.now(), label: `r2 object ${key}`, controller, limits: STORAGE_DOWNLOAD_LIMITS,
    })
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of guarded) {
      length += Buffer.byteLength(chunk)
      if (opts.maxBytes !== undefined && length > opts.maxBytes) {
        guarded.destroy() // also destroys the source and aborts the request
        return { body: Buffer.alloc(0), contentType: res.ContentType ?? null, size: length }
      }
      chunks.push(chunk as Buffer)
    }
    const body = Buffer.concat(chunks)
    return { body, contentType: res.ContentType ?? null, size: size ?? body.length }
  } catch {
    return null
  }
}

/**
 * Stream one of OUR objects out of the store, optionally a byte range — the
 * held-media preview's reader (D28).
 *
 * `readR2Object` above buffers the whole object into a Buffer, which is right
 * for the callers that need to hash or re-upload it and wrong for this one: a
 * 200 MB held video would be 200 MB of API-process heap for every reviewer who
 * opened it. This hands the S3 body straight to Fastify, which pipes it.
 *
 * `contentRange` comes back only when the store honoured `opts.range`; the
 * caller answers 206 with it and 200 without, rather than guessing.
 *
 * `opts.signal` aborts the request — the job-output stamp's bounded header
 * read (`job-output-dimensions.ts`) holds it to a deadline.
 */
export async function streamR2Object(
  key: string,
  opts: { range?: string; signal?: AbortSignal } = {},
): Promise<StreamedR2Object | null> {
  // A held file is streamed by `streamHeldR2Object` alone (the admin's review): here it is not present.
  if (isHeldKey(key)) {
    console.warn(`[storage] not streaming ${redactStoragePath(key)}: it is held for review and read through the admin route alone`)
    return null
  }
  return streamObject(key, opts)
}

/**
 * Stream a blocked result's held file (lib/held-keys.ts) to an admin: the
 * one reader of a key under the held prefix, and of nothing else (any other
 * key throws). Called by the admin route alone, after its audit row.
 */
export async function streamHeldR2Object(key: string, opts: { range?: string } = {}): Promise<StreamedR2Object | null> {
  if (!isHeldKey(key)) throw new Error(`[storage] ${redactStoragePath(key)} is not a held file`)
  return streamObject(key, opts)
}

/** One streamed object (`streamR2Object`, `streamHeldR2Object`). */
export interface StreamedR2Object {
  readonly body: Readable
  readonly contentType: string | null
  readonly contentLength: number | null
  readonly contentRange: string | null
}

async function streamObject(key: string, opts: { range?: string; signal?: AbortSignal }): Promise<StreamedR2Object | null> {
  try {
    // Its own client (`viewerS3`): bounded at the headers only — a viewer who
    // pauses is not a stall (decided 2026-10-04).
    const res = await viewerS3.send(
      new GetObjectCommand({
        Bucket: config.R2_BUCKET_NAME,
        Key: key,
        ...(opts.range ? { Range: opts.range } : {}),
      }),
      opts.signal ? { abortSignal: opts.signal } : undefined,
    )
    if (!res.Body) return null
    return {
      body: res.Body as Readable,
      contentType: res.ContentType ?? null,
      contentLength: typeof res.ContentLength === "number" ? res.ContentLength : null,
      contentRange: res.ContentRange ?? null,
    }
  } catch {
    return null
  }
}

/**
 * HEAD an R2 object and return its byte size (0 on any error). Used to backfill
 * `assets.size_bytes` for generated media — `trackStorage` already adds the real
 * bytes to the user's quota at upload, so the asset row MUST record the real
 * size too, or the cleanup reaper (which decrements quota by `size_bytes`)
 * subtracts 0 and the free-user `storage_used_bytes` ratchets permanently up.
 */
export async function getR2ObjectSize(key: string): Promise<number> {
  try {
    const head = await s3.send(
      new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key }),
    )
    return Number(head.ContentLength ?? 0)
  } catch {
    return 0
  }
}

/**
 * HEAD an object for the failed-delete retry (lib/storage-delete-retries.ts),
 * the maker-mark check (lib/maker-logos.ts) and the stored-input size
 * (lib/outside-input-copy.ts): `exists: false` when storage says it is not
 * there (404), else its `LastModified`, `ETag`, stored `Content-Type` and
 * stored size in bytes (each absent only if storage omits it). Throws on any
 * other error — including an abort through `opts.abortSignal` — so a caller
 * never acts on a guess. This asks the bucket, never the CDN, so it cannot
 * leave a cached 404 at the edge.
 */
export async function headR2Object(
  key: string,
  opts: { abortSignal?: AbortSignal } = {},
): Promise<{ exists: boolean; lastModified?: Date; etag?: string; contentType?: string; sizeBytes?: number; metadata?: Record<string, string> }> {
  try {
    const command = new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: key })
    const head = await (opts.abortSignal ? s3.send(command, { abortSignal: opts.abortSignal }) : s3.send(command))
    return {
      exists: true,
      lastModified: head.LastModified,
      ...(head.ETag ? { etag: head.ETag } : {}),
      ...(head.ContentType ? { contentType: head.ContentType } : {}),
      ...(typeof head.ContentLength === "number" ? { sizeBytes: head.ContentLength } : {}),
      ...(head.Metadata ? { metadata: head.Metadata } : {}),
    }
  } catch (err) {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } }
    if (e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404) return { exists: false }
    throw err
  }
}

export function r2KeyFromOurUrl(url: string): string | null {
  return r2KeyFromPublicUrl(url, config.R2_PUBLIC_URL)
}

function extractExtensionFromUrl(url: string): string | null {
  try {
    const path = new URL(url).pathname
    const dot = path.lastIndexOf(".")
    if (dot < 0 || dot === path.length - 1) return null
    const ext = path.slice(dot + 1).toLowerCase()
    return /^[a-z0-9]{1,5}$/.test(ext) ? ext : null
  } catch {
    return null
  }
}

/**
 * Copy a media URL into a durable template-preview slot.
 *
 * Why this exists: workflow_templates.preview_media_url used to store a direct
 * reference to an in-flow asset URL — if the source node was later deleted and
 * the template re-published, derivePreviewMedia returned null and the preview
 * silently disappeared from marketplace/tutorial cards. This helper decouples
 * the template's preview from any node by writing an independent copy at a
 * stable key.
 *
 * R2-to-R2 path uses CopyObjectCommand — no egress, no re-upload. Foreign URLs
 * fall back to a bounded safeFetch + streamToR2. Storage is tracked against
 * the creator (matches who owns the template).
 *
 * The key is stamped from the source url (see `templatePreviewKey`): the CDN
 * caches every object for a year, immutable, and there is no automated purge
 * (single-file purge exists in the Cloudflare dashboard/API), so a cover
 * written over a fixed key never reached viewers again. A new cover now lands on a new
 * key; re-publishing the same cover stays idempotent (same key, overwritten in
 * place).
 *
 * TODO(thumbnails): cap video preview size or convert video previews to a
 * single-frame poster — currently copies videos at full size. Tracked as a
 * separate follow-up.
 */
export async function copyToTemplatePreview(
  sourceUrl: string,
  templateId: string,
  mediaType: "image" | "video",
  creatorUserId: string,
): Promise<string> {
  const ext = extractExtensionFromUrl(sourceUrl) ?? MEDIA_EXT[mediaType]
  const destKey = templatePreviewKey(templateId, sourceUrl, ext)
  refuseEvidenceKey(destKey)
  refuseHeldKey(destKey)
  const contentType = PREVIEW_EXT_TO_MIME[ext] ?? MEDIA_MIME[mediaType]

  const sourceKey = r2KeyFromOurUrl(sourceUrl)
  if (sourceKey) {
    refuseHeldKey(sourceKey)
    await s3.send(
      new CopyObjectCommand(withObjectAcl({
        Bucket: config.R2_BUCKET_NAME,
        Key: destKey,
        CopySource: `/${config.R2_BUCKET_NAME}/${sourceKey}`,
        ContentType: contentType,
        CacheControl: R2_CACHE_CONTROL,
        MetadataDirective: "REPLACE",
      })),
      // A copy's budget scales with its size (a video preview can be large).
      storageTransferOptions(await getR2ObjectSize(sourceKey)),
    )
    forgetStoredImage(r2Url(destKey))
    // Best-effort size tracking. A HEAD failure shouldn't fail the publish —
    // the copy already succeeded; quota accounting drifting by one preview is
    // acceptable.
    try {
      const head = await s3.send(
        new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: destKey }),
      )
      if (head.ContentLength) trackStorage(creatorUserId, head.ContentLength)
    } catch (err) {
      console.error("[copyToTemplatePreview] HEAD failed (storage not tracked):", err)
    }
    return r2Url(destKey)
  }

  // Foreign URL — download and upload, bounded by the standard size cap.
  const response = await safeFetch(sourceUrl, { timeoutMs: 120_000 })
  if (!response.ok) {
    throw new Error(`copyToTemplatePreview: source fetch failed (${response.status})`)
  }
  const cap = getSizeLimit(mediaType as FileCategory)
  const source = Readable.fromWeb(response.body as import("stream/web").ReadableStream)
  const counter = new SizeLimitedStream(cap)
  counter.once("error", (err) => {
    if (!source.destroyed) source.destroy(err)
  })
  source.once("error", (err) => {
    if (!counter.destroyed) counter.destroy(err)
  })
  source.pipe(counter)

  await streamToR2(destKey, counter, contentType)
  trackStorage(creatorUserId, counter.bytesRead)
  return r2Url(destKey)
}

/**
 * Copy one of our own objects to `destKey` — R2 to R2, never through the CDN —
 * and track its bytes against `userId`. For a copy the app keeps at a key it
 * chose (a user preset's picture, `lib/presets/preview-copy.ts`): whatever later
 * happens to the source — a library delete, a retention sweep — the copy stays.
 * Returns the copy's public URL. Throws when the copy fails (a missing source
 * included).
 */
export async function copyOwnObjectToKey(sourceKey: string, destKey: string, userId: string): Promise<string> {
  refuseHeldKey(sourceKey)
  refuseHeldKey(destKey)
  const ext = destKey.slice(destKey.lastIndexOf(".") + 1).toLowerCase()
  const bytes = await getR2ObjectSize(sourceKey)
  await s3.send(
    new CopyObjectCommand(withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: destKey,
      CopySource: `/${config.R2_BUCKET_NAME}/${sourceKey}`,
      ContentType: PREVIEW_EXT_TO_MIME[ext] ?? "application/octet-stream",
      CacheControl: R2_CACHE_CONTROL,
      MetadataDirective: "REPLACE",
    })),
    storageTransferOptions(bytes),
  )
  if (bytes > 0) trackStorage(userId, bytes)
  const url = r2Url(destKey)
  // A copy holds no bytes here to measure: drop any size noted for this address.
  forgetStoredImage(url)
  return url
}

/**
 * Copy one address of a template's kept example run into the template's own storage
 * (`templates/<id>/kept/…`), so the author's later deletes and the retention reapers never touch
 * what the template shows (design: UGC templates with data). Only an object on our own storage is
 * copied — a kept run is proven from the author's own jobs, whose outputs are ours — and anything
 * else throws, as does a failed copy: the publish then refuses, writing nothing. Storage is tracked
 * against the creator, as the preview's is.
 */
export async function copyToTemplateKept(sourceUrl: string, templateId: string, creatorUserId: string): Promise<string> {
  const sourceKey = r2KeyFromOurUrl(sourceUrl)
  if (!sourceKey) throw new Error("copyToTemplateKept: not an object on our storage")
  refuseHeldKey(sourceKey)
  const ext = extractExtensionFromUrl(sourceUrl) ?? "bin"
  const destKey = templateKeptKey(templateId, sourceUrl, ext)
  refuseEvidenceKey(destKey)
  refuseHeldKey(destKey)
  const contentType = PREVIEW_EXT_TO_MIME[ext] ?? MEDIA_MIME[/^(mp4|webm|mov|m4v)$/i.test(ext) ? "video" : "image"]
  await s3.send(
    new CopyObjectCommand(withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: destKey,
      CopySource: `/${config.R2_BUCKET_NAME}/${sourceKey}`,
      ContentType: contentType,
      CacheControl: R2_CACHE_CONTROL,
      MetadataDirective: "REPLACE",
    })),
    storageTransferOptions(await getR2ObjectSize(sourceKey)),
  )
  forgetStoredImage(r2Url(destKey))
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: destKey }))
    if (head.ContentLength) trackStorage(creatorUserId, head.ContentLength)
  } catch (err) {
    console.error("[copyToTemplateKept] HEAD failed (storage not tracked):", err)
  }
  return r2Url(destKey)
}

// ---------------------------------------------------------------------------
// Community sharing — prefix listing + arbitrary-prefix copy
// ---------------------------------------------------------------------------

/**
 * Map a file extension to the size-limit category used for the foreign-URL
 * fallback in copyR2ObjectToPrefix. Unknown extensions default to "video" —
 * the most permissive cap — so a legitimate clone of an unexpected asset type
 * is never spuriously rejected (the copy is of already-trusted content).
 */
function categoryFromExt(ext: string): FileCategory {
  if (["png", "jpg", "jpeg", "webp", "gif", "avif", "heic", "heif"].includes(ext)) return "image"
  if (["mp3", "wav", "m4a", "aac", "ogg", "weba"].includes(ext)) return "audio"
  return "video"
}

/** A listed R2 object plus the S3 metadata ListObjectsV2 returns for it. */
export interface R2ListedObject {
  key: string
  /** S3 `LastModified`. Absent only if S3 omits it (defensive — normally set). */
  lastModified?: Date
  /** S3 `Size` in bytes. */
  size?: number
}

/**
 * List every R2 object under `prefix` WITH its S3 metadata (LastModified, Size),
 * following NextContinuationToken until the result set is exhausted.
 * ListObjectsV2 returns at most 1000 entries per page, so the continuation loop
 * is mandatory — a single call silently truncates large prefixes.
 *
 * This is the single pagination site; `listObjectsByPrefix` is the keys-only
 * projection of it, so the two can never drift. `LastModified` powers the
 * aged-reaper sweeps (e.g. `sweepVideoAnalysisTmp`) that delete by object age.
 */
export async function listObjectsByPrefixWithMeta(prefix: string): Promise<R2ListedObject[]> {
  const objects: R2ListedObject[] = []
  let ContinuationToken: string | undefined
  do {
    const res = await s3.send(
      new ListObjectsV2Command({
        Bucket: config.R2_BUCKET_NAME,
        Prefix: prefix,
        ContinuationToken,
      }),
    )
    for (const o of res.Contents ?? []) {
      if (o.Key) objects.push({ key: o.Key, lastModified: o.LastModified, size: o.Size })
    }
    ContinuationToken = res.IsTruncated ? res.NextContinuationToken : undefined
  } while (ContinuationToken)
  return objects
}

/**
 * List every R2 object key under `prefix` (keys only). Thin projection over
 * `listObjectsByPrefixWithMeta` — the community reaper/clone walk whole entity
 * folders and only need the keys.
 */
export async function listObjectsByPrefix(prefix: string): Promise<string[]> {
  return (await listObjectsByPrefixWithMeta(prefix)).map((o) => o.key)
}

/**
 * Copy `sourceUrl` into a fresh object under `destPrefix`, named
 * `<destPrefix><uuid>.<ext>` (extension carried from the source so the CDN
 * serves the right Content-Type by URL). Returns the public URL and the byte
 * size of the written object.
 *
 * Mirrors copyToTemplatePreview: our own R2 URLs go through CopyObjectCommand
 * (no egress, no re-upload); foreign URLs fall back to a bounded safeFetch +
 * SizeLimitedStream + streamToR2. The byte count is authoritative — the caller
 * (clone) charges the cloner's storage quota with it: an R2→R2 copy reports the
 * source's HEADed size (the copy is byte-identical; the HEAD also sizes the
 * copy's budget), otherwise — a foreign source, or a failed source HEAD — the
 * dest is HEAD-ed, and unlike copyToTemplatePreview that HEAD is not best-effort.
 */
export async function copyR2ObjectToPrefix(
  sourceUrl: string,
  destPrefix: string,
): Promise<{ url: string; bytes: number }> {
  const ext = extractExtensionFromUrl(sourceUrl) ?? "bin"
  const destKey = `${destPrefix}${randomUUID()}.${ext}`
  refuseEvidenceKey(destKey)
  refuseHeldKey(destKey)
  const contentType = PREVIEW_EXT_TO_MIME[ext] ?? "application/octet-stream"

  const sourceKey = r2KeyFromOurUrl(sourceUrl)
  // An R2→R2 copy is byte-identical, so the source's size (HEADed to size the
  // copy's budget) is the dest's too; 0 = the HEAD failed → HEAD the dest below.
  let copiedBytes = 0
  if (sourceKey) {
    refuseHeldKey(sourceKey)
    copiedBytes = await getR2ObjectSize(sourceKey)
    await s3.send(
      new CopyObjectCommand(withObjectAcl({
        Bucket: config.R2_BUCKET_NAME,
        Key: destKey,
        CopySource: `/${config.R2_BUCKET_NAME}/${sourceKey}`,
        ContentType: contentType,
        CacheControl: R2_CACHE_CONTROL,
        MetadataDirective: "REPLACE",
      })),
      // A copy's budget scales with its size (a cloned video can be large).
      storageTransferOptions(copiedBytes),
    )
    forgetStoredImage(r2Url(destKey))
  } else {
    // Foreign URL — download and upload, bounded by the size cap. Same
    // teardown propagation as copyToTemplatePreview so an over-cap stream
    // closes the upstream socket and aborts the upload.
    const response = await safeFetch(sourceUrl, { timeoutMs: 120_000 })
    if (!response.ok) {
      throw new Error(`copyR2ObjectToPrefix: source fetch failed (${response.status})`)
    }
    const cap = getSizeLimit(categoryFromExt(ext))
    const source = Readable.fromWeb(response.body as import("stream/web").ReadableStream)
    const counter = new SizeLimitedStream(cap)
    counter.once("error", (err) => {
      if (!source.destroyed) source.destroy(err)
    })
    source.once("error", (err) => {
      if (!counter.destroyed) counter.destroy(err)
    })
    source.pipe(counter)
    await streamToR2(destKey, counter, contentType)
  }

  if (copiedBytes > 0) return { url: r2Url(destKey), bytes: copiedBytes }
  const head = await s3.send(
    new HeadObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: destKey }),
  )
  return { url: r2Url(destKey), bytes: Number(head.ContentLength ?? 0) }
}

/**
 * The deployment's own files are never deleted: past builds' styling files
 * (`lib/site-asset-archive.ts`), the operator's model maker marks, … — ONE
 * list, `KEPT_STORAGE_PREFIXES`. A delete that reaches one SKIPS it rather than
 * refusing: a key can come from a URL a user wrote into a row, and a refusal
 * would stop a whole cleanup sweep — every user's — on it.
 */
const isKeptKey = (key: string): boolean => keptStoragePrefix(key) !== undefined

function warnKept(keys: readonly string[]): void {
  const byPrefix = new Map<KeptStoragePrefix, number>()
  for (const key of keys) {
    const kept = keptStoragePrefix(key)
    if (kept) byPrefix.set(kept, (byPrefix.get(kept) ?? 0) + 1)
  }
  for (const [kept, count] of byPrefix) {
    console.warn(`[storage] not deleting ${count} key(s) under ${kept.prefix}: ${kept.why}`)
  }
}

/**
 * Evidence is never deleted (migration 582): a key under an active
 * restriction, or of a file an open complaint matches, is left alone with a
 * warning, as a kept prefix is. The question is asked fresh. A question that
 * cannot be answered THROWS (lib/legal-hold.ts): `deleteFromR2` lets it
 * through, so the delete fails and is recorded where the caller records;
 * `batchDeleteFromR2` answers every key of the batch as not deleted, never
 * as kept, so the retry pass tries them again.
 */
function warnHeld(keys: readonly string[]): void {
  if (keys.length > 0) console.warn(`[storage] not deleting ${keys.length} key(s) held as evidence of a complaint`)
}

/**
 * A deployment that deletes nothing (STORAGE_DELETES=skip,
 * lib/storage-deletes-setting.ts) skips EVERY key the way a kept prefix's key
 * is skipped: with a warning, answered as kept and never as failed, so the
 * funnel records nothing for the retry pass. The key is still validated
 * first — a retained snapshot's key is refused in both modes. No hold is
 * asked: nothing is deleted anyway.
 */
function warnDeletesSkipped(count: number): void {
  if (count > 0) console.warn(`[storage] not deleting ${count} key(s): ${STORAGE_DELETES_OFF}`)
}

export async function deleteFromR2(key: string): Promise<void> {
  if (isKeptKey(key)) return warnKept([key])
  if (storageDeletesSkipped()) {
    assertOrdinaryMediaKey(key)
    return warnDeletesSkipped(1)
  }
  if ((await heldAmong([key])).has(key)) return warnHeld([key])
  assertOrdinaryMediaKey(key)
  await s3.send(
    new DeleteObjectCommand({
      Bucket: config.R2_BUCKET_NAME,
      Key: key,
    }),
  )
}

/**
 * A restricted file's bytes move under the evidence prefix (migration 583,
 * lib/content-restriction-bytes.ts): copied there, then the original is
 * deleted; a lift copies them back and deletes the evidence copy. The
 * delete is the move's second half, of a key whose bytes now exist at the
 * other end, so it is the one delete that asks neither the hold nor the
 * kept prefixes (both would refuse it: the original is held, the evidence
 * copy is kept). The copy is confirmed by a HEAD before the original goes.
 *
 * Idempotent, so a move cut short is finished by the next call: a copy
 * already at the destination is not copied again, a source already gone is
 * not an error. Answers what it did.
 *
 * A move ends in a delete, so a deployment that deletes nothing
 * (STORAGE_DELETES=skip) refuses it before any storage call: no copy is
 * written either. lib/content-restriction-bytes.ts records such a key as
 * skipped and never asks.
 */
export type ObjectMoveOutcome = "moved" | "already_there" | "missing"

async function moveObject(from: string, to: string): Promise<ObjectMoveOutcome> {
  if (storageDeletesSkipped()) throw new Error(`[storage] not moving ${from} to ${to}: ${STORAGE_DELETES_OFF}`)
  const [source, destination] = await Promise.all([headR2Object(from), headR2Object(to)])
  if (!destination.exists) {
    if (!source.exists) return "missing"
    await s3.send(
      new CopyObjectCommand(withObjectAcl({
        Bucket: config.R2_BUCKET_NAME,
        Key: to,
        CopySource: `/${config.R2_BUCKET_NAME}/${encodeURIComponent(from).replace(/%2F/g, "/")}`,
        MetadataDirective: "COPY",
      })),
      storageTransferOptions(await getR2ObjectSize(from)),
    )
    const copied = await headR2Object(to)
    if (!copied.exists) throw new Error(`[storage] the copy of ${from} to ${to} did not land`)
  } else if (source.exists && (destination.etag === undefined || destination.etag !== source.etag)) {
    // Both ends hold bytes and they are not the same bytes (or storage will
    // not say): nothing is deleted. A file written to the key since the move
    // must not replace the evidence, and the evidence must not be lost.
    throw new Error(`[storage] ${to} holds different bytes than ${from}; nothing moved`)
  }
  if (source.exists) {
    await s3.send(new DeleteObjectCommand({ Bucket: config.R2_BUCKET_NAME, Key: from }))
    forgetStoredImage(r2Url(from))
    return "moved"
  }
  return "already_there"
}

/** The ordinary side of a move: never a retained snapshot, never a key under a kept prefix (the deployment's own files, another restriction's evidence). */
function assertMovableMediaKey(key: string): void {
  assertOrdinaryMediaKey(key)
  const kept = keptStoragePrefix(key)
  if (kept) throw new Error(`[storage] ${key} is under a kept prefix (${kept.why}) and is not moved`)
}

/** Move `key`'s bytes under the evidence prefix of restriction `restrictionId`. */
export async function moveObjectToEvidence(key: string, restrictionId: string): Promise<ObjectMoveOutcome> {
  assertMovableMediaKey(key)
  return moveObject(key, evidenceKeyOf(restrictionId, key))
}

/** Move the bytes kept as evidence under restriction `restrictionId` back to `key`. */
export async function restoreObjectFromEvidence(key: string, restrictionId: string): Promise<ObjectMoveOutcome> {
  assertMovableMediaKey(key)
  return moveObject(evidenceKeyOf(restrictionId, key), key)
}

/** No writer of the media bucket writes under the evidence prefix: only a restriction's move does (`moveObject`). */
function refuseEvidenceKey(key: string): void {
  if (isEvidenceKey(key)) throw new Error(`[storage] ${key} is under the evidence prefix and is not written`)
}

/**
 * A blocked result's held file (lib/held-keys.ts) is written by the hold's own
 * copy alone (lib/held-objects.ts), is never the source of another copy, and
 * has no public address: every writer, copier and address builder here asks.
 */
function refuseHeldKey(key: string): void {
  if (isHeldKey(key)) throw new Error(`[storage] ${redactStoragePath(key)} is under the held prefix and is not written, copied or addressed here`)
}

/**
 * Batch delete up to 1000 keys per call from R2.
 * Automatically chunks if more than 1000 keys are provided.
 *
 * `notDeleted` names every requested key that storage did not confirm gone:
 * a key under a kept prefix (skipped), a key the response lists under `Errors`,
 * every key of a chunk whose call threw, and — when an error names no key —
 * every key of that chunk not listed under `Deleted`. A caller that clears
 * links to the files it deleted clears only the others, so a file still in
 * storage never loses its link.
 *
 * `kept` names the keys among them under a kept prefix (`KEPT_STORAGE_PREFIXES`)
 * or held as evidence (migration 582) — skipped on purpose and never deleted,
 * so a caller that retries failed deletes leaves these out. On a deployment
 * that deletes nothing (STORAGE_DELETES=skip) that is every key: nothing is
 * sent, and every key is answered as kept and not deleted.
 */
export async function batchDeleteFromR2(
  requested: string[],
): Promise<{ deleted: number; errors: number; notDeleted: string[]; kept: string[] }> {
  const prefixKept = requested.filter(isKeptKey)
  warnKept(prefixKept)
  if (storageDeletesSkipped()) {
    // Validated as a real batch is (a refusal stays a refusal), then kept whole.
    const rest = requested.filter((key) => !isKeptKey(key))
    rest.forEach(assertOrdinaryMediaKey)
    warnDeletesSkipped(rest.length)
    return { deleted: 0, errors: 0, notDeleted: [...requested], kept: [...requested] }
  }
  let held: Set<string>
  try {
    held = await heldAmong(requested.filter((key) => !isKeptKey(key)))
  } catch (err) {
    if (!(err instanceof LegalHoldUnavailableError)) throw err
    // The hold could not be read: nothing is deleted, and every key is a
    // failed delete for the retry pass (not a kept one, which it never retries).
    const notDeleted = requested.filter((key) => !isKeptKey(key))
    return { deleted: 0, errors: notDeleted.length, notDeleted: [...prefixKept, ...notDeleted], kept: prefixKept }
  }
  warnHeld([...held])
  const keys = requested.filter((key) => !isKeptKey(key) && !held.has(key))
  const kept = requested.filter((key) => isKeptKey(key) || held.has(key))
  const notDeleted = [...kept]
  if (keys.length === 0) return { deleted: 0, errors: 0, notDeleted, kept }
  // Validate the entire batch before deleting any object.
  keys.forEach(assertOrdinaryMediaKey)

  const BATCH_SIZE = 1000
  let deleted = 0
  let errors = 0

  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    const batch = keys.slice(i, i + BATCH_SIZE)
    try {
      const result = await s3.send(new DeleteObjectsCommand({
        Bucket: config.R2_BUCKET_NAME,
        Delete: { Objects: batch.map(Key => ({ Key })) },
      }))
      deleted += result.Deleted?.length ?? 0
      const failed = result.Errors ?? []
      errors += failed.length
      if (failed.some((e) => !e.Key)) {
        const gone = new Set((result.Deleted ?? []).map((d) => d.Key))
        notDeleted.push(...batch.filter((k) => !gone.has(k)))
      } else {
        notDeleted.push(...failed.map((e) => e.Key as string))
      }
    } catch (err) {
      console.error(`[storage] Batch delete failed for ${batch.length} keys:`, err)
      errors += batch.length
      notDeleted.push(...batch)
    }
  }
  return { deleted, errors, notDeleted, kept }
}
