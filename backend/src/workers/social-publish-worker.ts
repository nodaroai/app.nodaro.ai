// @registry-enumerates reserves the social-publish credit id through CreditsService — a credit id, not a node type, so not a @registry-lookup
import { DelayedError, UnrecoverableError, Worker, type ConnectionOptions, type Job } from "bullmq"
import { redis } from "../lib/queue.js"
import type { SocialPublishJobData } from "../lib/social-queue.js"
import { supabase } from "../lib/supabase.js"
import { insertInternalJob } from "../lib/insert-job.js"
import { JobBlockedError } from "../lib/job-policy.js"
import { hasCredits } from "../lib/config.js"
import { payloadBillingContext, type BillingContext } from "../lib/billing-context.js"
import { acquireConnectionLock, keepConnectionLock, releaseConnectionLock } from "../services/social/connection-lock.js"
import { FIRST_COMMENT_ACTION } from "../services/social/actions.js"
import { isCharged, saveFirstComment } from "../services/social/first-comment.js"
import {
  executePublish,
  NotConnectedError,
  UnknownOutcomeError,
} from "../services/social/execute-publish.js"
import { resolveMediaRefs, type ScheduledMediaRef } from "../services/social/media-refs.js"
import type { PublishRequest, SubmissionHooks } from "../services/social/platforms/index.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../services/social/providers/types.js"
import { commitJobCredits, isFinalJobAttempt, refundJobCredits } from "./shared.js"
import { commitReservedCreditsForJob, refundReservedCreditsForJob } from "../lib/credits-job-lifecycle.js"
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
 *
 * A post's first comment (services/social/first-comment.ts) is a row of its own
 * and follows the same rules. A comment, and a post on X, LinkedIn or YouTube,
 * is marked right before the call that creates it, so a run cut off after that
 * is an unknown outcome, never a second one. An id left by a cut-off run stays
 * on the row through every later failure, unless the network proved that nothing
 * was posted: without it the next attempt would post again.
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
  platform_post_url?: string | null
  last_error?: string | null
  updated_at?: string
  scheduled_at?: string | null
}

/** In `platform_post_id` while a post or a first comment is being sent. */
const SENDING = "sending"

async function readRow(id: string): Promise<ScheduledPostRow | null> {
  const { data } = await supabase.from("scheduled_posts").select("*").eq("id", id).single()
  return data as ScheduledPostRow | null
}

const canPublish = (row: ScheduledPostRow | null): row is ScheduledPostRow =>
  row !== null && ["queued", "publishing"].includes(row.status)

/** Put the first comment of a post that is out on the calendar; saving it again changes nothing. */
function saveCommentOf(
  row: ScheduledPostRow,
  connectionId: string,
  post: { readonly platformPostId?: string | null; readonly platformPostUrl?: string | null },
  publishedAt: Date,
): Promise<string | null> {
  return saveFirstComment({
    userId: row.user_id,
    connectionId,
    platform: row.platform,
    parentId: row.id,
    parentPostId: row.id,
    ...post,
    publishedAt,
    text: row.payload?.firstComment,
    delayMinutes: row.payload?.firstCommentDelayMinutes,
  })
}

/** Moved to a later time while it waited to be tried again: the scanner takes it then. */
const isMovedLater = (row: ScheduledPostRow): boolean =>
  row.status === "queued" && !!row.scheduled_at && new Date(row.scheduled_at).getTime() > Date.now()

/** Take the row, unless it was cancelled or edited since it was read. */
async function claimRow(row: ScheduledPostRow): Promise<boolean> {
  const claim = supabase
    .from("scheduled_posts")
    .update({ status: "publishing", attempts: row.attempts + 1, updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", row.status)
  const { data, error } = await (row.updated_at ? claim.eq("updated_at", row.updated_at) : claim).select("id")
  if (error) throw new Error(`could not take the scheduled post: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/** Before the call that creates the post or the comment. When it cannot be recorded, nothing is sent. */
async function markSending(id: string): Promise<void> {
  const { error } = await supabase
    .from("scheduled_posts")
    .update({ platform_post_id: SENDING, updated_at: new Date().toISOString() })
    .eq("id", id)
  if (error) throw new Error(`could not record that it is being sent: ${error.message}`)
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

/** The job of a post that is out, when the run that sent it was cut off before closing it. */
async function closeJobOf(row: ScheduledPostRow): Promise<void> {
  if (!row.job_id) return
  await supabase
    .from("jobs")
    .update({
      status: "completed",
      ...completedJobColumns(),
      output_data: { platformPostId: row.platform_post_id, platformPostUrl: row.platform_post_url, scheduledPostId: row.id },
    })
    .eq("id", row.job_id)
    .eq("status", "processing")
  if (hasCredits()) await commitReservedCreditsForJob(row.job_id)
}

export async function processScheduledPost(job: Job<SocialPublishJobData>, token?: string): Promise<void> {
  const { scheduledPostId } = job.data

  const found = await readRow(scheduledPostId)
  // A run cut off right after its post went out left the first comment unsaved.
  if (found?.status === "published" && found.connection_id && found.payload?.firstComment) {
    const post = { platformPostId: found.platform_post_id, platformPostUrl: found.platform_post_url }
    const problem = await saveCommentOf(found, found.connection_id, post, new Date(found.updated_at ?? Date.now()))
    if (problem) await updateRow(found.id, { last_error: [found.last_error, problem].filter(Boolean).join(" ") })
  }
  if (found?.status === "published") {
    await closeJobOf(found)
    return
  }
  // Row gone or no longer publishable (canceled/edited/published elsewhere) — drop silently.
  if (!canPublish(found)) return

  // Its account is gone. Without an id the publisher would fall back to the
  // person's DEFAULT account, so this must never reach it.
  const connectionId = found.connection_id
  if (!connectionId) {
    await updateRow(found.id, { status: "error", last_error: "account_disconnected" })
    throw new UnrecoverableError("The account was disconnected.")
  }

  // Per-connection serialization: one in-flight publish per connection.
  const lockToken = await acquireConnectionLock(connectionId)
  if (!lockToken) {
    await job.moveToDelayed(Date.now() + 15_000, token)
    throw new DelayedError()
  }

  const stopKeeping = keepConnectionLock(connectionId, lockToken)

  let usageLogId: string | null = null
  let jobId: string | null = null
  let row = found
  /** The post a cut-off run already sent: this run only follows it, on that run's job and hold. */
  let sentId: string | null = null
  try {
    // Read again under the lock: another run may have published it meanwhile.
    const current = await readRow(scheduledPostId)
    if (!canPublish(current) || current.connection_id !== connectionId) return
    row = current
    const isComment = row.action === FIRST_COMMENT_ACTION

    // Before anything that can fail for another reason: the mark must not be lost.
    if (row.platform_post_id === SENDING) {
      if (row.job_id && hasCredits()) await refundReservedCreditsForJob(row.job_id)
      jobId = row.job_id // The cut-off run's job is closed with this one.
      throw new UnknownOutcomeError(
        isComment
          ? "The comment MAY have been added, so it is not sent again. Check the post."
          : "The post MAY have been published, so it is not sent again. Check the account before you schedule it again.",
      )
    }
    if (row.status === "publishing" && row.platform_post_id) {
      sentId = row.platform_post_id
      jobId = row.job_id
    }

    if (await isUserBlocked(row.user_id)) throw new AccountBlockedError("This account is blocked.")
    if (isMovedLater(row)) return
    if (!(await claimRow(row))) return
    // Held by a run that was cut off before it sent anything. This run holds its own.
    if (!sentId && row.job_id && hasCredits()) await refundReservedCreditsForJob(row.job_id)

    // P14: one coalesce for both the job row and the reservation.
    const scheduledCtx = payloadBillingContext({ userId: row.user_id, billingContext: job.data.billingContext })
    jobId = await ensureJobRow(row, scheduledCtx)
    // A post that is already out is paid from the hold of the run that sent it.
    if (!sentId && isCharged(row.platform, row.action)) usageLogId = await reserveScheduledCredits(row.user_id, jobId, scheduledCtx)

    const payload = row.payload ?? {}
    const request: PublishRequest = {
      action: row.action,
      caption: (isComment ? payload.commentText : payload.caption) as string | undefined,
      title: payload.title as string | undefined,
      description: payload.description as string | undefined,
      tags: payload.tags as string[] | undefined,
      privacy: payload.privacy as string | undefined,
      tiktok: payload.tiktok as PublishRequest["tiktok"],
      aiGenerated: payload.aiGenerated as boolean | undefined,
      paidPromotion: payload.paidPromotion as boolean | undefined,
      madeForKids: payload.madeForKids as boolean | undefined,
      categoryId: payload.categoryId as string | undefined,
      collaborators: payload.collaborators as string[] | undefined,
      thumbnailUrl: payload.thumbnailUrl as string | null | undefined,
      replySettings: payload.replySettings as string | undefined,
      linkUrl: payload.linkUrl as string | null | undefined,
    }
    const media = resolveMediaRefs(row.media ?? [])
    if (media.length === 1) request.mediaUrl = media[0]!.url
    if (media.length >= 1) request.mediaItems = media

    // The ids name the post and the account on a refusal's server log line (publish-steps.ts).
    const extraMetadata: Record<string, unknown> = { scheduledPostId: row.id, connectionId }
    if (payload.chatId) extraMetadata.chatId = payload.chatId
    if (payload.parseMode) extraMetadata.parseMode = payload.parseMode

    // A row still "publishing" with an id was sent by a run that was cut off
    // (a deploy): follow that post instead of sending it a second time.
    const submission: SubmissionHooks = {
      ...(sentId ? { submittedPostId: sentId } : {}),
      onSubmitted: (submittedPostId) => updateRow(row.id, { platform_post_id: submittedPostId }),
      onSending: () => markSending(row.id),
    }
    Object.assign(extraMetadata, submission)

    const result = await executePublish({
      userId: row.user_id,
      platform: row.platform,
      connectionId,
      request,
      ...(isComment ? { commentOn: payload.targetPostId as string | undefined } : {}),
      extraMetadata,
      jobId,
      // A scheduled post carries no workspace, so its payer always reads as
      // personal here: the account was judged when the post was scheduled.
      accountChecked: true,
    })

    const publishedAt = new Date()
    await updateRow(row.id, {
      status: "published",
      // Out, though not all that was asked for: kept where the person reads it.
      last_error: result.warning ?? null,
      platform_post_id: result.platformPostId ?? null,
      platform_post_url: result.platformPostUrl ?? (isComment ? payload.parentPostUrl : null) ?? null,
    })
    // After the row says "published": a cut-off run may save the comment twice, never post twice.
    const commentProblem = isComment ? null : await saveCommentOf(row, connectionId, result, publishedAt)
    const warning = [result.warning, commentProblem].filter(Boolean).join(" ")
    if (commentProblem) await updateRow(row.id, { last_error: warning })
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
            ...(warning ? { warning } : {}),
            scheduledPostId: row.id,
          },
        })
        .eq("id", jobId)
      await commitJobCredits(usageLogId, jobId)
      if (sentId && hasCredits()) await commitReservedCreditsForJob(jobId)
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

    const keptId = err instanceof NotPublishedError ? null : sentId
    if (definitive || isFinalJobAttempt(job)) {
      await updateRow(row.id, { status: "error", last_error: message, platform_post_id: keptId })
      if (jobId) {
        await supabase
          .from("jobs")
          .update({ status: "failed", output_data: { error: message }, completed_at: new Date().toISOString() })
          .eq("id", jobId)
        await refundJobCredits(usageLogId, jobId, err)
        if (sentId && hasCredits()) await refundReservedCreditsForJob(jobId)
      }
      if (definitive) throw new UnrecoverableError(message)
      throw err
    }

    // Retryable (failed BEFORE the provider call): refund this attempt's
    // reservation — the next attempt re-reserves — and let BullMQ back off.
    if (jobId) await refundJobCredits(usageLogId, jobId, err)
    // One that is out stays "publishing", so it cannot be edited or sent anew, and keeps its hold.
    await updateRow(row.id, { status: keptId ? "publishing" : "queued", last_error: message, platform_post_id: keptId })
    throw err
  } finally {
    stopKeeping()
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
