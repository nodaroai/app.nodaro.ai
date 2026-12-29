import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { insertSyncJob } from "../lib/insert-job.js"
import { sendInternalError } from "../lib/http-errors.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { MEDIA_REQUIRED_ACTIONS as SHARED_MEDIA_REQUIRED, VALID_ACTIONS as SHARED_ACTIONS } from "../services/social/actions.js"
import {
  executePublish,
  NotConnectedError,
  UnknownOutcomeError,
} from "../services/social/execute-publish.js"
import type { PublishRequest } from "../services/social/platforms/index.js"
import { providerIds } from "../services/social/providers/registry.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../services/social/providers/types.js"
import { saveFirstComment } from "../services/social/first-comment.js"
import { postRulesProblem } from "../services/social/post-rules.js"
import { postSettingsFields } from "../services/social/post-settings.js"
import { tiktokChoiceProblem, tiktokSettingsSchema } from "../services/social/tiktok-settings.js"
import { extractWorkflowId, extractForcePrivate } from "../lib/request-helpers.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { CreditsService } from "../ee/billing/credits.js"
import { INSTAGRAM_CAROUSEL_MIN_ITEMS, INSTAGRAM_CAROUSEL_MAX_ITEMS } from "@nodaro/shared/social"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"

// Shared with scheduled-posts CRUD (services/social/actions.ts) so the two
// routes can't drift.
const VALID_ACTIONS = SHARED_ACTIONS
const MEDIA_REQUIRED_ACTIONS = SHARED_MEDIA_REQUIRED

// This sync route must produce response HEADERS before its callers give up:
// the orchestrator's internal fetch (undici's default headersTimeout) and
// browsers both cut a headers-less response at ~300s. Slow publishers
// (Instagram container ingestion can take minutes) clamp their polling and
// retry budget to this deadline via metadata.publishDeadlineMs, so the route
// always answers — with a typed retryable failure when the platform was too
// slow — instead of the socket dying mid-handler and the client seeing an
// unknown outcome. The scheduled worker holds no HTTP response and sets no
// deadline, keeping the full budgets.
const SYNC_PUBLISH_DEADLINE_MS = 250_000

const publishSchema = z.object({
  // Derived from the provider registry — adding a network there updates this
  // enum automatically (no hand-maintained platform list).
  platform: z.enum(providerIds()),
  action: z.enum(VALID_ACTIONS),
  connectionId: z.string().uuid().optional(),
  caption: z.string().optional(),
  // SSRF gate: x/youtube/linkedin fetch these URLs server-side (see platforms/*.ts),
  // so they must use safeUrlSchema, not a bare url(). safeFetch in those clients
  // re-validates the resolved IP at connect time (DNS-rebinding defense).
  mediaUrl: safeUrlSchema.optional(),
  mediaItems: z.array(z.object({ type: z.enum(["photo", "video"]), url: safeUrlSchema })).optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  privacy: z.enum(["private", "unlisted", "public"]).optional(),
  tiktok: tiktokSettingsSchema.optional(),
  ...postSettingsFields,
  thumbnailUrl: safeUrlSchema.nullish(),
  chatId: z.string().optional(),
  parseMode: z.enum(["Markdown", "HTML"]).optional(),
})

/**
 * Whether a failed publish is KNOWN to have posted nothing: no account to post
 * to, a sign-in the network refused before taking the post, or a publisher that
 * stopped before the post (the typed errors' meanings:
 * services/social/execute-publish.ts). Anything else MAY have posted, a network
 * that answered with an error (`BadBodyError`) included: it can store the post
 * and fail after it.
 */
const postedNothing = (err: unknown): boolean =>
  err instanceof NotConnectedError || err instanceof RefreshTokenError || err instanceof NotPublishedError

export async function socialPublishRoutes(app: FastifyInstance) {
  app.post("/v1/social/publish", { config: { slowRoute: true },
    preHandler: creditGuard(() => "social-publish"),
  }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })

    const workflowId = extractWorkflowId(req.body as Record<string, unknown>)
    const parsed = publishSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: parsed.error.message } })
    }

    const { platform, action, connectionId, caption, mediaUrl, mediaItems, title, description, tags, privacy, tiktok, aiGenerated, paidPromotion, madeForKids, categoryId, collaborators, thumbnailUrl, replySettings, linkUrl, firstComment, firstCommentDelayMinutes, chatId, parseMode } = parsed.data

    if (MEDIA_REQUIRED_ACTIONS.has(action) && !mediaUrl && (!mediaItems || mediaItems.length === 0)) {
      return reply.status(400).send({
        error: { code: "validation_error", message: `Action "${action}" requires media` },
      })
    }

    const rule = postRulesProblem({ platform, action, media: mediaItems ?? [], firstComment })
    if (rule) return reply.status(400).send({ error: { code: "validation_error", message: rule } })

    const tiktokProblem = platform === "tiktok" ? tiktokChoiceProblem(tiktok) : null
    if (tiktokProblem) {
      return reply.status(400).send({ error: { code: "validation_error", message: tiktokProblem } })
    }

    // Instagram carousel rules: min/max items, all same type, no mixing.
    if (action === "post-carousel") {
      if (platform !== "instagram") {
        return reply.status(400).send({
          error: { code: "validation_error", message: `Carousel is only supported on Instagram right now` },
        })
      }
      const items = mediaItems ?? []
      if (items.length < INSTAGRAM_CAROUSEL_MIN_ITEMS || items.length > INSTAGRAM_CAROUSEL_MAX_ITEMS) {
        return reply.status(400).send({
          error: { code: "validation_error", message: `Instagram carousel needs ${INSTAGRAM_CAROUSEL_MIN_ITEMS}-${INSTAGRAM_CAROUSEL_MAX_ITEMS} items (got ${items.length})` },
        })
      }
      const types = new Set(items.map((m) => m.type))
      if (types.size > 1) {
        return reply.status(400).send({
          error: { code: "validation_error", message: `Instagram carousel can't mix photos and videos — pick one type` },
        })
      }
    }

    // Create job record.
    // is_public MUST be false: jobs.is_public defaults TRUE for the public
    // gallery (migration 011), and the gallery RLS lets ANY Supabase REST
    // caller read completed public rows. A social publish row carries the
    // caption + media URL in input_data and the platform post id/url in
    // output_data — not gallery media, never world-readable. Same rule in
    // the scheduled worker's ensureJobRow; migration 268 flips old rows.
    const { data: job, error: jobErr } = await insertSyncJob(req, {
        user_id: userId,
        workflow_id: workflowId || null,
        status: "processing",
        input_data: buildJobInputData(parsed.data, "social-publish"),
        provider: "social-publish",
        job_type: "social-publish",
        is_public: false,
      })

    if (jobErr || !job) {
      // sendInternalError leads with `jobBlockOf`, so a request-gate BLOCK
      // answers 422 `job_blocked` with the policy's message (F10); a real
      // insert failure keeps its 500 internal_error.
      return sendInternalError(reply, req, jobErr, "Failed to create job")
    }

    // Reserve credits
    const reservation = await reserveCreditsForJob(req, reply, job.id, "social-publish")
    if (reply.sent) return

    try {
      const publishReq: PublishRequest = { action, caption, mediaUrl, mediaItems, title, description, tags, privacy, tiktok, aiGenerated, paidPromotion, madeForKids, categoryId, collaborators, thumbnailUrl, replySettings, linkUrl }
      const extraMetadata: Record<string, unknown> = {}
      if (chatId) extraMetadata.chatId = chatId
      if (parseMode) extraMetadata.parseMode = parseMode
      extraMetadata.publishDeadlineMs = Date.now() + SYNC_PUBLISH_DEADLINE_MS

      // Shared executor — same token-refresh/reconnect/typed-error semantics
      // as the scheduled-publish worker (services/social/execute-publish.ts).
      const result = await executePublish({
        userId,
        platform,
        connectionId,
        request: publishReq,
        extraMetadata,
        jobId: job.id,
        billingContext: req.billingContext,
      })

      // Its first comment waits on the calendar. Never throws: the post is out.
      const commentProblem = await saveFirstComment({
        userId,
        connectionId: result.connectionId,
        platform,
        parentId: job.id,
        platformPostId: result.platformPostId,
        platformPostUrl: result.platformPostUrl,
        publishedAt: new Date(),
        text: firstComment,
        delayMinutes: firstCommentDelayMinutes,
      })
      const warning = [result.warning, commentProblem].filter(Boolean).join(" ")

      // Update job as completed
      await supabase
        .from("jobs") // tenant-scope-ignore: job.id is server-generated in this request
        .update({
          status: "completed",
          ...completedJobColumns(),
          output_data: {
            platformPostId: result.platformPostId,
            platformPostUrl: result.platformPostUrl,
            ...(result.processing ? { processing: true } : {}),
            ...(warning ? { warning } : {}),
          },
        })
        .eq("id", job.id)

      // Settle the hold now the post is out. The scheduled worker does the same
      // (social-publish-worker.ts → commitJobCredits). Before this, the sync
      // route left every successful publish's reservation `reserved` forever.
      // Its own try/catch: the post IS published, so a commit failure must
      // never reach the catch below, which would mark the job failed and refund.
      if (reservation?.usageLogId) {
        try {
          await CreditsService.commitCredits(reservation.usageLogId)
        } catch (commitErr) {
          app.log.error({ commitErr, jobId: job.id }, "Failed to commit credits after social publish")
        }
      }

      return {
        jobId: job.id,
        success: true,
        platformPostId: result.platformPostId,
        platformPostUrl: result.platformPostUrl,
        ...(result.processing ? { processing: true } : {}),
        ...(warning ? { warning } : {}),
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Publish failed"
      app.log.error({ err, platform, action }, "Social publish failed")

      // Where nothing was posted, the failed job gives the request's
      // Idempotency-Key back in the same write: the same request sent again (a
      // 503 `publish_retryable` asks for it, a reconnected account allows it)
      // publishes, instead of being answered with this job as if it had. A post
      // that may be out keeps its key, so that its repeat never posts twice.
      await markJobFailed(job.id, {
        error_message: message,
        extra: { output_data: { error: message }, ...(postedNothing(err) ? { idempotency_key: null } : {}) },
      })

      // Refund reserved credits on failure
      if (reservation?.usageLogId) {
        try {
          await CreditsService.refundCredits(reservation.usageLogId)
        } catch (refundErr) {
          app.log.error({ refundErr, jobId: job.id }, "Failed to refund credits after social publish failure")
        }
      }

      // Typed outcomes map to the same wire responses as before the refactor.
      if (err instanceof NotConnectedError) {
        return reply.status(400).send({ error: { code: "not_connected", message } })
      }
      if (err instanceof RefreshTokenError) {
        const code = (err as RefreshTokenError & { code?: string }).code ?? "token_expired"
        return reply.status(400).send({ error: { code, message } })
      }
      if (err instanceof BadBodyError) {
        return reply.status(400).send({ error: { code: "publish_failed", message } })
      }
      if (err instanceof NotPublishedError) {
        // Nothing was posted and a retry is duplicate-free. 503 + a distinct
        // code so a client can safely re-issue this one — unlike the 500
        // below, which it must NOT blind-retry.
        return reply.status(503).send({ error: { code: "publish_retryable", message } })
      }
      // UnknownOutcomeError (provider call in flight when it failed — the
      // message says the post MAY have gone out) + unexpected errors: 500.
      return reply.status(500).send({ error: { code: "publish_failed", message } })
    }
  })
}
