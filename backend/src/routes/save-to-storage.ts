import type { FastifyInstance } from "fastify"
import { sendInternalError } from "../lib/http-errors.js"
import { insertSyncJob } from "../lib/insert-job.js"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { uploadToR2 } from "../lib/storage.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { creditGuard } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { getSizeLimit, type FileCategory } from "../utils/file-validation.js"
import { formatZodError } from "../lib/zod-error.js"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"
import { linkImportRefusal } from "../lib/link-imports.js"

const saveToStorageBody = z.object({
  mediaUrl: safeUrlSchema,
  filename: z.string().optional(),
  mediaType: z.enum(["image", "video", "audio"]).optional(),
})

type MediaType = "image" | "video" | "audio"

const VIDEO_EXTS = [".mp4", ".webm", ".mov", ".avi"]
const AUDIO_EXTS = [".mp3", ".wav", ".ogg", ".m4a", ".flac"]

function detectMediaType(url: string): MediaType {
  const lower = url.toLowerCase().split("?")[0] ?? ""
  if (VIDEO_EXTS.some((ext) => lower.endsWith(ext))) return "video"
  if (AUDIO_EXTS.some((ext) => lower.endsWith(ext))) return "audio"
  return "image"
}

function isStorageLimitExceededError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("storage-limit-exceeded:")
}

function isUploadSizeExceededError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("upload-size-exceeded:")
}

function buildStorageLimitError(
  snap: { usedBytes: number; limitBytes: number; tier: string } | undefined,
) {
  return {
    code: "storage_limit_exceeded" as const,
    message: "Storage limit exceeded",
    usedBytes: snap?.usedBytes ?? 0,
    quotaBytes: snap?.limitBytes ?? 0,
    remainingBytes: snap ? Math.max(0, snap.limitBytes - snap.usedBytes) : 0,
    tier: snap?.tier ?? "free",
  }
}

export async function saveToStorageRoutes(app: FastifyInstance) {
  // 0 credits — creditGuard still enforces storage quota and daily limits
  app.post("/v1/save-to-storage", {
    preHandler: creditGuard(() => "save-to-storage", { checkOnly: true }),
  }, async (req, reply) => {
    const parsed = saveToStorageBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { mediaUrl, filename } = parsed.data
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // A copy of a link into the account's storage is an import of it: refused
    // here, before any job row, on a deployment that turned link imports off.
    const refused = linkImportRefusal(mediaUrl)
    if (refused) return reply.status(403).send({ error: refused })

    const detectedType: MediaType = parsed.data.mediaType ?? detectMediaType(mediaUrl)

    // Create a job record
    const { data: job, error: jobError } = await insertSyncJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: { ...buildJobInputData(parsed.data, "save-to-storage"), mediaType: detectedType },
      })

    if (jobError) {
      return sendInternalError(reply, req, jobError, "Failed to save to storage")
    }

    // Snapshot hints at how much to reserve; the authoritative check is the
    // reserve_storage_if_within_limit RPC inside uploadToR2, which takes a
    // row lock on profiles so concurrent callers can't all pass a stale
    // pre-upload usage read.
    const snap = req.storageSnapshot
    const remainingQuotaBytes = snap
      ? Math.max(0, snap.limitBytes - snap.usedBytes)
      : undefined
    const typeCap = getSizeLimit(detectedType as FileCategory)

    try {
      const r2Url = await uploadToR2(mediaUrl, job.id, detectedType, userId, {
        remainingQuotaBytes,
        reserveQuota: true,
        // A saved WebP or JPEG keeps its own extension and content type.
        imageFormatFromBytes: true,
      })

      await supabase
        .from("jobs") // tenant-scope-ignore: job.id is server-generated in this request
        .update({
          status: "completed",
          ...completedJobColumns(),
          output_data: {
            url: r2Url,
            filename: filename ?? null,
            type: detectedType,
          },
        })
        .eq("id", job.id)

      return reply.send({ jobId: job.id, url: r2Url })
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save media to storage"

      await markJobFailed(job.id, { error_message: message, extra: { output_data: { error: message } } })

      if (isStorageLimitExceededError(err)) {
        return reply.status(413).send({
          error: buildStorageLimitError(snap),
        })
      }

      if (isUploadSizeExceededError(err)) {
        if (remainingQuotaBytes !== undefined && remainingQuotaBytes < typeCap) {
          return reply.status(413).send({
            error: buildStorageLimitError(snap),
          })
        }

        return reply.status(413).send({
          error: {
            code: "payload_too_large",
            message: `${detectedType} media exceeds the allowed upload size`,
          },
        })
      }

      return reply.status(502).send({
        error: { code: "storage_error", message },
      })
    }
  })
}
