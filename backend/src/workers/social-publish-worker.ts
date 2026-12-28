// @registry-enumerates reserves the social-publish credit id through CreditsService — a credit id, not a node type, so not a @registry-lookup
import { DelayedError, UnrecoverableError, Worker, type ConnectionOptions, type Job } from "bullmq"
import { redis } from "../lib/queue.js"
import type { SocialPublishJobData } from "../lib/social-queue.js"
import { supabase } from "../lib/supabase.js"
import { insertInternalJob } from "../lib/insert-job.js"
import { JobBlockedError } from "../lib/job-policy.js"
import { hasCredits } from "../lib/config.js"
import { payloadBillingContext, type BillingContext } from "../lib/billing-context.js"
import { acquireConnectionLock, releaseConnectionLock } from "../services/social/connection-lock.js"
import {
  executePublish,
  NotConnectedError,
  UnknownOutcomeError,
} from "../services/social/execute-publish.js"
import { resolveMediaRefs, type ScheduledMediaRef } from "../services/social/media-refs.js"
import type { PublishRequest, SubmissionHooks } from "../services/social/platforms/index.js"
import { BadBodyError, RefreshTokenError } from "../services/social/providers/types.js"
import { commitJobCredits, isFinalJobAttempt, refundJobCredits } from "./shared.js"
import { mapReserveError } from "../lib/reserve-errors.js"
import { isUserBlocked } from "../lib/access-blocks.js"
import { completedJobColumns } from "../lib/job-status.js"

/** A blocked account's post is refused for good (lib/access-blocks.ts). */
class AccountBlockedError extends Error {}

/**
 * Scheduled social publish worker.
 *
 * Retry semantics (a crash in the middle of a publish must never post twice):
 * - lock busy                → delay + re-schedule (no attempt consumed)
 * - NotConnected/Refresh/BadBody → definitive: row error (+refund), NO retry
 * - UnknownOutcome           → the provider call already started: row error
 *                              "may have published", refund, NO retry — a
 *                              human decides whether to re-schedule
 * - NotPublished             → the publisher PROVED nothing was posted and the
 *                              cause is transient (Instagram 9007): refund this
 *                              attempt and let BullMQ back off. Deliberately
 *                              NOT in the `definitive` set below — adding it
 *                              there would re-break the bug it exists to fix.
 * - anything else            → failed BEFORE the provider call: refund this
 *                              attempt, rethrow for BullMQ backoff retry
 */

interface ScheduledPostRow {
  id: string
  user_id: string
  /** Null once its account was disconnected (migration 999018). */
  connection_id: string | null
  platform: string
  action: string
  payload: Record<string, unknown>
  media: ScheduledMediaRef[]
  status: string
  attempts: number
  job_id: string | null
  platform_post_id?: string | null
}

async function updateRow(id: string, patch: Record<string, unknown>): Promise<void> {
  await supabase
    .from("scheduled_posts")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
}

/**
 * The job row is this lane's billing record AND the request gate's only seat in
 * it, so a failure to create one is a failure to publish — it THROWS.
 *
 * It used to drop the insert error and return null, and the caller published
 * anyway under `if (jobId)`: an unbilled publish on any insert failure, and —
 * once a policy is registered — a blocked request posted to the user's account
 * regardless. `JobBlockedError` is definitive (see the `definitive` set in the
 * catch): re-running would be blocked identically, so BullMQ must not retry.
 */
async function ensureJobRow(row: ScheduledPostRow, billingContext: BillingContext): Promise<string> {
  if (row.job_id) return row.job_id
  const { data, error } = await insertInternalJob("social-publish-worker", {
    user_id: row.user_id,
    status: "processing",
    provider: "social-publish",
    job_type: "social-publish",
    // Not gallery media — see routes/social-publish.ts: is_public defaults
    // TRUE and the gallery RLS makes completed public rows world-readable.
    is_public: false,
    input_data: {
      type: "social-publish",
      scheduled: true,
      scheduledPostId: row.id,
      platform: row.platform,
      action: row.action,
    },
  }, { billingContext })
  if (error?.blocked) throw new JobBlockedError(error.blocked)
  const jobId = data?.id ?? null
  if (!jobId) {
    throw new Error(
      `[social-publish] could not create the job row for scheduled post ${row.id}: ${error?.message ?? "no id returned"}`,
    )
  }
  await updateRow(row.id, { job_id: jobId })
  return jobId
}

/** Reserve credits from worker context (no req/reply). EE import stays dynamic.
 * @internal Exported only for the payer-carry unit test — the happy-path
 * harness runs hasCredits()=false and cannot see this path. */
export async function reserveScheduledCredits(userId: string, jobId: string, billingContext: BillingContext): Promise<string | null> {
  if (!hasCredits()) return null
  const { CreditsService } = await import("../ee/services/credits.js")
  // P14/W4e: the payload's resolved payer rides the reservation — the worker
  // reads, never resolves (absent payloads coalesced by the caller).
  const result = await CreditsService.reserveCredits(userId, jobId, "social-publish", 0, 0, { billingContext })
  return result.usageLogId
}

export async function processScheduledPost(job: Job<SocialPublishJobData>, token?: string): Promise<void> {
  const { scheduledPostId } = job.data

  const { data: rowData } = await supabase
    .from("scheduled_posts")
    .select("*")
    .eq("id", scheduledPostId)
    .single()
  const row = rowData as ScheduledPostRow | null
  // Row gone or no longer publishable (canceled/edited/published elsewhere) — drop silently.
  if (!row || !["queued", "publishing"].includes(row.status)) return

  // Its account is gone. Without an id the publisher would fall back to the
  // person's DEFAULT account, so this must never reach it.
  const connectionId = row.connection_id
  if (!connectionId) {
    await updateRow(row.id, { status: "error", last_error: "account_disconnected" })
    throw new UnrecoverableError("The account was disconnected.")
  }

  // Per-connection serialization: one in-flight publish per connection.
  const lockToken = await acquireConnectionLock(connectionId)
  if (!lockToken) {
    await job.moveToDelayed(Date.now() + 15_000, token)
    throw new DelayedError()
  }

  let usageLogId: string | null = null
  let jobId: string | null = null
  try {
    if (await isUserBlocked(row.user_id)) throw new AccountBlockedError("This account is blocked.")
    await updateRow(row.id, { status: "publishing", attempts: row.attempts + 1 })

    // P14: one coalesce for both the job row and the reservation.
    const scheduledCtx = payloadBillingContext({ userId: row.user_id, billingContext: job.data.billingContext })
    jobId = await ensureJobRow(row, scheduledCtx)
    usageLogId = await reserveScheduledCredits(row.user_id, jobId, scheduledCtx)

    const payload = row.payload ?? {}
    const request: PublishRequest = {
      action: row.action,
      caption: payload.caption as string | undefined,
      title: payload.title as string | undefined,
      description: payload.description as string | undefined,
      tags: payload.tags as string[] | undefined,
      privacy: payload.privacy as string | undefined,
      tiktok: payload.tiktok as PublishRequest["tiktok"],
      aiGenerated: payload.aiGenerated as boolean | undefined,
      madeForKids: payload.madeForKids as boolean | undefined,
      categoryId: payload.categoryId as string | undefined,
    }
    const media = resolveMediaRefs(row.media ?? [])
    if (media.length === 1) request.mediaUrl = media[0]!.url
    if (media.length >= 1) request.mediaItems = media

    const extraMetadata: Record<string, unknown> = {}
    if (payload.chatId) extraMetadata.chatId = payload.chatId
    if (payload.parseMode) extraMetadata.parseMode = payload.parseMode

    // A row still "publishing" with an id was sent by a run that was cut off
    // (a deploy): follow that post instead of sending it a second time.
    const submission: SubmissionHooks = {
      ...(row.status === "publishing" && row.platform_post_id ? { submittedPostId: row.platform_post_id } : {}),
      onSubmitted: (submittedPostId) => updateRow(row.id, { platform_post_id: submittedPostId }),
    }
    Object.assign(extraMetadata, submission)

    const result = await executePublish({
      userId: row.user_id,
      platform: row.platform,
      connectionId,
      request,
      extraMetadata,
      jobId,
      // A scheduled post carries no workspace, so its payer always reads as
      // personal here: the account was judged when the post was scheduled.
      accountChecked: true,
    })

    await updateRow(row.id, {
      status: "published",
      last_error: null,
      platform_post_id: result.platformPostId ?? null,
      platform_post_url: result.platformPostUrl ?? null,
    })
    if (jobId) {
      await supabase
        .from("jobs")
        .update({
          status: "completed",
          ...completedJobColumns(),
          output_data: {
            platformPostId: result.platformPostId,
            platformPostUrl: result.platformPostUrl,
            ...(result.processing ? { processing: true } : {}),
            scheduledPostId: row.id,
          },
        })
        .eq("id", jobId)
      await commitJobCredits(usageLogId, jobId)
    }
  } catch (err) {
    if (err instanceof DelayedError) throw err

    const message = err instanceof Error ? err.message : "Publish failed"
    const definitive =
      err instanceof NotConnectedError ||
      err instanceof RefreshTokenError ||
      err instanceof BadBodyError ||
      err instanceof UnknownOutcomeError ||
      // A policy block is deterministic on the same content: retrying spends
      // attempts to be refused identically three times.
      err instanceof JobBlockedError ||
      // So is a blocked account (lib/access-blocks.ts) — refused up front or
      // at the reservation, identically, until an admin lifts it.
      err instanceof AccountBlockedError ||
      mapReserveError(err)?.code === "access_blocked" ||
      // And spending a purchase lock froze: refused identically until the lock ends.
      mapReserveError(err)?.code === "spending_paused"

    if (definitive || isFinalJobAttempt(job)) {
      await updateRow(row.id, { status: "error", last_error: message, platform_post_id: null })
      if (jobId) {
        await supabase
          .from("jobs")
          .update({ status: "failed", output_data: { error: message }, completed_at: new Date().toISOString() })
          .eq("id", jobId)
        await refundJobCredits(usageLogId, jobId, err)
      }
      if (definitive) throw new UnrecoverableError(message)
      throw err
    }

    // Retryable (failed BEFORE the provider call): refund this attempt's
    // reservation — the next attempt re-reserves — and let BullMQ back off.
    if (jobId) await refundJobCredits(usageLogId, jobId, err)
    await updateRow(row.id, { status: "queued", last_error: message, platform_post_id: null })
    throw err
  } finally {
    await releaseConnectionLock(connectionId, lockToken)
  }
}

export function createSocialPublishWorker(): Worker<SocialPublishJobData> {
  const worker = new Worker<SocialPublishJobData>("social-publish", processScheduledPost, {
    connection: redis as unknown as ConnectionOptions,
    concurrency: 5,
  })
  worker.on("failed", (job, err) => {
    if (!(err instanceof UnrecoverableError)) {
      console.error(`[social-publish] job ${job?.id} failed:`, err.message)
    }
  })
  return worker
}
