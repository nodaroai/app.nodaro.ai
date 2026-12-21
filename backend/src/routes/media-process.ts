// @reads-none reads only the output and thumbnail it renders into a work dir
import { FastifyInstance } from "fastify"
import { z } from "zod"
import { randomUUID } from "crypto"
import { promises as fs } from "node:fs"
import { join } from "node:path"
import { supabase } from "../lib/supabase.js"
import { uploadBufferToR2, r2KeyFromOurUrl } from "../lib/storage.js"
import { deleteKeyRecordingFailure } from "../lib/storage-delete.js"
import { updateStorageUsage } from "../utils/file-validation.js"
import { isRelayOwnedObject } from "../lib/asset-delete.js"
import { judgeAssetRowDelete } from "../lib/key-ownership.js"
import { jobOutputReferrerPaths } from "../lib/job-output-urls.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { linkImportRefusal } from "../lib/link-imports.js"
import {
  downloadFile,
  runFfmpeg,
  runFfprobe,
  createWorkDir,
  cleanupWorkDir,
  COMBINE_DELIVERY_CRF,
} from "../providers/video/ffmpeg-utils.js"
import { mp3EncodeArgs } from "../providers/video/mp3-encode.js"
import { DOWNLOAD_TIMEOUT_MS } from "../providers/video/ffmpeg-timeouts.js"
import { CLIENT_CLOSED, clientGoneSignal } from "../lib/client-gone.js"

const MIME_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
}

/** Allowed on-disk extensions — kept in lockstep with MIME_TYPES (single source of truth). */
const ALLOWED_MEDIA_EXT = new Set(Object.keys(MIME_TYPES))

/**
 * Derive a filesystem-safe extension from an attacker-controllable source URL.
 * The extension is only used to name a temp file under a server-owned workDir, but
 * clamping it to a known allowlist removes any path-shaping input entirely (defense
 * in depth — mirrors the regex-allowlist pattern in providers/kie/video.ts).
 */
export function safeMediaExt(url: string, fallback: string): string {
  const raw = url.split("?")[0].split(".").pop()?.toLowerCase() ?? ""
  return ALLOWED_MEDIA_EXT.has(raw) ? raw : fallback
}

const MediaProcessSchema = z.object({
  sourceUrl: safeUrlSchema,
  type: z.enum(["video", "audio"]),
  crop: z
    .object({
      x: z.number().min(0),
      y: z.number().min(0),
      width: z.number().positive(),
      height: z.number().positive(),
    })
    .optional(),
  trim: z
    .object({
      startTime: z.number().min(0),
      endTime: z.number().positive(),
    })
    .refine((d) => d.endTime > d.startTime, {
      message: "endTime must be after startTime",
    })
    .optional(),
  format: z.enum(["mp4", "webm", "mp3", "wav", "m4a", "aac"]).optional(),
  // "The cut replaces the original": after processing succeeds and the output
  // is uploaded, best-effort delete the SOURCE object from R2 (only when it is
  // our bucket, the requester has an assets row for it AND provably made it).
  deleteSource: z.boolean().optional().default(false),
})

/**
 * Best-effort source cleanup for `deleteSource: true` — the caller has declared
 * "the processed output replaces the original". Runs only AFTER the new output
 * is fully uploaded and the response payload is built, and NEVER throws: a
 * delete problem must not fail a request whose real work already succeeded.
 *
 * Mirrors the platform's canonical asset delete, DELETE /v1/library/:id
 * ?permanent=true (routes/library.ts):
 *   1. Bucket gate — only objects in OUR R2 bucket (`r2KeyFromOurUrl`); foreign
 *      URLs are silently skipped.
 *   2. Ownership gate — the requesting user must have an `assets` row naming
 *      the key (user_id + r2_key); no row → skip with a warn. The row alone
 *      proves nothing about the object, so the object itself goes only when
 *      the platform recorded the user as its maker and no other user claims
 *      it (`judgeAssetRowDelete`, lib/key-ownership.ts); otherwise only the
 *      row goes.
 *   3. Referrer safety — the R2 object is removed only when NO other assets row
 *      and NO job output references it (content-addressed safety: R2 objects
 *      are unrecoverable, see library.ts). Lookup errors fail safe toward
 *      keeping data.
 *   4. The user's asset row is deleted and their tracked storage decremented by
 *      the row's size_bytes — the same way the quota was charged at upload —
 *      when that row was the charge (an owned object and an origin row).
 *      (Like library.ts, no thumbnail-object chase: the existing delete path
 *      removes only the primary object + row.)
 *
 * Exported for testability.
 */
export async function deleteSourceAfterProcess(sourceUrl: string, userId: string): Promise<void> {
  try {
    const sourceKey = r2KeyFromOurUrl(sourceUrl)
    if (!sourceKey) return // foreign URL — not our bucket, nothing to delete

    // restricted-read: a delete's own pre-check, never an answer with the file
    const { data: owned, error: ownedError } = await supabase
      .from("assets")
      // `job_id` + `relay_job_id` are the relay delete rule's inputs
      // (lib/asset-delete.ts). Selected here so this path applies the same rule
      // the canonical delete does — it is the FOURTH copy of that logic, and
      // the one the rule had not reached.
      .select("id, user_id, r2_key, size_bytes, job_id, relay_job_id")
      .eq("r2_key", sourceKey)
      .eq("user_id", userId)
      .limit(1)
      .maybeSingle()

    if (ownedError || !owned) {
      console.warn(
        `[media-process] deleteSource skipped for ${sourceKey}: ` +
          (ownedError
            ? `ownership lookup failed (${ownedError.message})`
            : "no asset record establishes the requester's ownership"),
      )
      return
    }

    // THE RELAY RULE, first — the same step 0 permanentlyDeleteAsset takes
    // (lib/asset-delete.ts). When our relay target created these bytes we drop
    // our row and nothing else: not the object, and NOT the quota, which the
    // shared-bucket passthrough never charged (invariant 10a). The asset's own
    // `relay_job_id` answers without a query; the job-row read behind it is the
    // fallback for rows written before this asset column, and comes back NULL
    // on every deployment that never relays.
    const relayOwned = await isRelayOwnedObject(owned.job_id, sourceKey, owned.relay_job_id)

    // Whose file (lib/key-ownership.ts; decided 2026-10-06, the allow proof
    // 2026-10-15). The lookup above proves the caller owns a ROW naming the
    // key, and a row names whatever its writer recorded. The source object
    // goes only when the platform recorded this caller as its maker and no
    // other user claims it; otherwise the row goes, the object stays, and the
    // row's size is refunded only if it was a charge to the caller
    // (`judgeAssetRowDelete`). If whose cannot be told, nothing is touched.
    let deleteObject = false
    let refundable = false
    if (!relayOwned) {
      try {
        const verdict = await judgeAssetRowDelete(userId, owned)
        deleteObject = verdict.deleteObject
        refundable = verdict.refundable
      } catch (err) {
        console.warn(`[media-process] deleteSource skipped for ${sourceKey}: ownership lookup failed:`, err)
        return
      }
    }

    if (relayOwned) {
      console.warn(
        `[media-process] deleteSource kept R2 object ${sourceKey}: created by our relay target ` +
          "— row removed, bytes and quota left alone",
      )
    } else if (!deleteObject) {
      console.warn(
        `[media-process] deleteSource kept R2 object ${sourceKey}: not provably this user's alone ` +
          "— row removed, bytes kept",
      )
    } else {
      // Content-addressed safety (same checks as library.ts): another assets row
      // (e.g. saved from the gallery by another user) or one of the user's job
      // outputs may point at the SAME object — deleting it would permanently
      // break them. Any lookup error counts as "a referrer may exist".
      // restricted-read: a delete's referrer count; a restricted row still refers to its bytes
      const { count: otherAssetRefs, error: assetRefError } = await supabase
        .from("assets")
        // fileless-read: a referrer count by key; a row with no file has no key and never matches
        .select("id", { count: "exact", head: true })
        .eq("r2_key", sourceKey)
        .neq("id", owned.id)
      const assetRefsExist = !!assetRefError || (!!otherAssetRefs && otherAssetRefs > 0)

      let jobRefsExist = false
      if (!assetRefsExist) {
        // One .eq() per output_data path — never a hand-built .or() string; the
        // URL's reserved chars corrupt an unquoted PostgREST filter (library.ts).
        // The list is shared with the other three delete paths and flag-gated:
        // the same three paths off the shared-bucket flag, the full list on it,
        // where a second near-end job can alias this object with no assets row
        // (`save-to-storage` writes `output_data.url`).
        for (const path of jobOutputReferrerPaths()) {
          const { count, error } = await supabase
            // trash-read: a still-referenced check before deleting stored media: a deleted job still holds its media until the purge.
            .from("jobs")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId)
            .eq(path, sourceUrl)
          if (error || (count ?? 0) > 0) {
            jobRefsExist = true
            break
          }
        }
      }

      if (!assetRefsExist && !jobRefsExist) {
        try {
          // A failed delete is recorded for the retry pass, then rethrown.
          await deleteKeyRecordingFailure(sourceKey, "media")
        } catch (err) {
          // Object survives; continue to the record cleanup like library.ts does.
          console.warn(`[media-process] deleteSource R2 delete failed for ${sourceKey} (continuing):`, err)
        }
      } else {
        console.warn(
          `[media-process] deleteSource kept R2 object ${sourceKey}: other asset/job referrers exist`,
        )
      }
    }

    const { error: rowError } = await supabase.from("assets").delete().eq("id", owned.id).eq("user_id", userId)
    if (rowError) {
      // Row survives → its quota charge must survive with it; skip the decrement.
      console.warn(`[media-process] deleteSource failed to delete asset row ${owned.id}: ${rowError.message}`)
      return
    }

    // A relay-owned object is never counted against this instance's quota in
    // EITHER direction: `uploadToR2`'s passthrough returns above trackStorage,
    // so no increment ever happened and a decrement here walks
    // storage_used_bytes down toward migration 022's GREATEST(0,…) floor. Nor
    // is a row that was never a charge to this caller (`refundable`).
    const sizeBytes = !relayOwned && refundable ? owned.size_bytes ?? 0 : 0
    if (sizeBytes > 0) {
      await updateStorageUsage(userId, -sizeBytes).catch((err) => {
        console.warn("[media-process] deleteSource storage decrement failed:", err)
      })
    }
  } catch (err) {
    console.warn("[media-process] deleteSource failed (response unaffected):", err)
  }
}

/**
 * The ffmpeg arguments of one process run: a seek to the trim's start on the
 * input, then its length cut on the output, a crop (video), and the encode the
 * output's extension names. An MP3 takes the length cut inside its chain,
 * ahead of the encoder's frame size (mp3-encode.ts).
 */
export function mediaProcessArgs(opts: {
  readonly inputPath: string
  readonly outputPath: string
  readonly outputExt: string
  readonly type: "video" | "audio"
  readonly crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  readonly trim?: { readonly startTime: number; readonly endTime: number }
}): string[] {
  const { inputPath, outputPath, outputExt, type, crop, trim } = opts
  const args: string[] = ["-y"]
  if (trim) {
    args.push("-ss", String(trim.startTime))
  }
  args.push("-i", inputPath)
  const duration = trim ? trim.endTime - trim.startTime : undefined
  const mp3 = type === "audio" && outputExt === "mp3"
  if (duration !== undefined && !mp3) {
    args.push("-t", String(duration))
  }

  const vFilters: string[] = []
  if (crop && type === "video") {
    vFilters.push(`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`)
  }
  if (vFilters.length > 0) {
    args.push("-vf", vFilters.join(","))
  }

  if (type === "video") {
    // Explicit CRF — without it x264 defaults to 23, a visible generation
    // loss on every import cut (same bug class as the combine path fixed
    // 2026-08-02; COMBINE_DELIVERY_CRF is the platform's delivery floor).
    args.push("-c:v", "libx264", "-crf", COMBINE_DELIVERY_CRF, "-c:a", "aac", "-movflags", "+faststart")
  } else if (mp3) {
    args.push(...mp3EncodeArgs(duration !== undefined ? { cut: { duration } } : {}))
  } else {
    args.push(...(outputExt === "wav" ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac"]))
  }

  args.push(outputPath)
  return args
}

export async function mediaProcessRoutes(app: FastifyInstance) {
  app.post("/v1/media/process", { config: { slowRoute: true } }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = MediaProcessSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: parsed.error.issues.map((e) => e.message).join(", "),
        },
      })
    }

    const { sourceUrl, type, crop, trim, format, deleteSource } = parsed.data

    // The output is stored as the account's own file, so an outside source is
    // an import of it: refused here on a deployment that turned link imports off.
    const refused = linkImportRefusal(sourceUrl)
    if (refused) return reply.status(403).send({ error: refused })

    const inputExt = safeMediaExt(sourceUrl, type === "video" ? "mp4" : "mp3")
    const outputExt = format ?? inputExt
    const workDir = await createWorkDir("media-process")
    const inputPath = join(workDir, `input.${inputExt}`)
    const outputPath = join(workDir, `output.${outputExt}`)

    try {
      // A request someone waits on: the source within 120 s in all (the response
      // and the body), and not a moment past the client going away.
      const clientGone = clientGoneSignal(reply)
      try {
        await downloadFile(sourceUrl, inputPath, { timeoutMs: DOWNLOAD_TIMEOUT_MS, signal: clientGone })
      } catch (err) {
        if (clientGone.aborted) return reply.status(499).send({ error: CLIENT_CLOSED })
        throw err
      }

      await runFfmpeg(mediaProcessArgs({ inputPath, outputPath, outputExt, type, crop, trim }), 300_000)

      const processedBuffer = await fs.readFile(outputPath)
      const fileId = randomUUID()
      const category = type === "video" ? "videos" : "audio"
      const r2Key = `uploads/${category}/${fileId}.${outputExt}`
      const mimeType = MIME_TYPES[outputExt] ?? "application/octet-stream"

      const publicUrl = await uploadBufferToR2(processedBuffer, r2Key, mimeType, userId)

      let thumbnailUrl: string | null = null
      if (type === "video") {
        try {
          const thumbPath = join(workDir, "thumb.png")
          await runFfmpeg([
            "-y", "-i", outputPath,
            "-ss", "0", "-frames:v", "1", "-vf", "scale=320:-1",
            thumbPath,
          ])
          const thumbBuffer = await fs.readFile(thumbPath)
          const thumbKey = `uploads/${category}/${fileId}_thumb.png`
          thumbnailUrl = await uploadBufferToR2(thumbBuffer, thumbKey, "image/png", userId)
        } catch {
          // Thumbnail generation is best-effort
        }
      }

      let metadata: Record<string, unknown> = {}
      try {
        const probeOutput = await runFfprobe([
          "-v", "quiet", "-print_format", "json",
          "-show_streams", "-show_format",
          outputPath,
        ])
        const probe = JSON.parse(probeOutput)
        const videoStream = probe.streams?.find(
          (s: { codec_type: string }) => s.codec_type === "video",
        )
        if (videoStream) {
          metadata.width = Number(videoStream.width)
          metadata.height = Number(videoStream.height)
        }
        if (probe.format?.duration) {
          metadata.durationSeconds = Number(probe.format.duration)
        }
      } catch {
        // Metadata extraction is best-effort
      }

      let assetId: string | null = null
      const { data: asset } = await supabase
        .from("assets")
        .insert({
          user_id: userId,
          type: type === "video" ? "video" : "audio",
          filename: `processed_${fileId}.${outputExt}`,
          mime_type: mimeType,
          size_bytes: processedBuffer.length,
          r2_key: r2Key,
          r2_url: publicUrl,
          upload_source: "media_process",
          metadata: { ...metadata, thumbnail_url: thumbnailUrl },
        })
        .select("id")
        .single()

      if (asset) assetId = asset.id

      const responsePayload = {
        data: {
          url: publicUrl,
          thumbnailUrl,
          assetId,
          metadata,
          sizeBytes: processedBuffer.length,
          mimeType,
        },
      }

      // Best-effort housekeeping, strictly AFTER the new output is uploaded and
      // the response payload is built. The helper never throws, so a delete
      // problem can never turn a successful process into a failed request.
      if (deleteSource) {
        await deleteSourceAfterProcess(sourceUrl, userId)
      }

      return responsePayload
    } finally {
      await cleanupWorkDir(workDir)
    }
  })
}
