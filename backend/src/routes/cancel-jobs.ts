import { followedLane, finishesWhenStopped, stopsAtSegmentBoundary, withUnsentFilters, VIDEO_SEGMENT_STOP_JOB_TYPES, STOP_RULE_COLUMNS, UNSENT_FILTER_COLUMNS, type StopRuleRow } from "../lib/stop-rule.js"
import { stopRuleSelect, videoRouteSchemaReady } from "../lib/video-route-schema.js"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { sendInternalError } from "../lib/http-errors.js"
import { PODCAST_PACK_JOB_TYPE } from "../lib/use-case/pack-job-type.js"
import { oneScanAtATime, tryRemoveFromQueue } from "../lib/queue.js"
import { withdrawFromLane } from "../lib/concurrency-lanes/withdraw.js"
import { cancelOwnedJob, cancelRunningChildJobs, refundReservedHolds } from "../lib/cancel-job.js"
import { cancelDeadTextCalls } from "../lib/cancel-dead-text-call.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "../lib/job-status.js"
import { invalidateBalanceCache } from "../ee/routes/credits.js"

/** How many queue removals cancel-all runs at once. */
const REMOVE_CONCURRENCY = 10

export async function cancelJobsRoutes(app: FastifyInstance) {
  // Cancel a single job
  app.post<{ Params: { jobId: string } }>(
    "/v1/jobs/:jobId/cancel",
    async (req, reply) => {
      const { jobId } = req.params
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      if (!z.string().uuid().safeParse(jobId).success) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "Invalid job id" },
        })
      }

      try {
        const result = await cancelOwnedJob(jobId, userId)
        switch (result.kind) {
          case "not_found":
            return reply.status(404).send({ error: { code: "not_found", message: "Job not found" } })
          case "forbidden":
            return reply.status(403).send({ error: { code: "forbidden", message: "You do not own this job" } })
          case "invalid_status":
            return reply.status(400).send({
              error: { code: "invalid_status", message: `Job cannot be cancelled (status: ${result.status})` },
            })
          case "in_flight":
            // The provider call already went out and a live worker is polling
            // it — let it finish (the user keeps the result they paid for) and
            // report `inFlight` so the UI shows "Stopping…" honestly.
            return { success: true, cancelled: 0, inFlight: true }
          case "lost_race":
            // A terminal writer beat us; its lifecycle handled the credits.
            return { success: true, cancelled: 0, inFlight: false }
          case "cancelled":
            break
        }

        // The parent takes its STILL-RUNNING children with it: the analysis
        // child a POST /v1/llm/structured/jobs parent spawned with videoUrl
        // (`input_data.analysisJobId` — nobody will draft from an analysis
        // whose draft was cancelled) and every job whose `parent_job_id` names
        // it. Each goes through the same single-job cancel; a finished child
        // is left alone (Draft again reuses a finished analysis), and one
        // already out at the provider is left to finish, like any in-flight
        // job. Best effort: a child's failure never fails this cancel.
        await cancelRunningChildJobs(jobId, userId, { analysisJobId: result.analysisJobId })

        invalidateBalanceCache(userId)
        return { success: true, cancelled: 1, inFlight: false }
      } catch (err) {
        console.error("[cancel-job] Error:", err)
        return sendInternalError(reply, req, err, "Failed to cancel job")
      }
    }
  )

  // Cancel all pending/processing jobs for a user
  app.post("/v1/jobs/cancel-all", async (req, reply) => {
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    try {
      // Get all cancellable jobs for this user: not yet at the external
      // provider (provider_task_id IS NULL), OR parked in review. A job whose
      // paid call already went out is never cancelled and refunded (the stop
      // rule, lib/stop-rule.ts — in recovery or a background scrape too,
      // decided 2026-12-05): it runs to completion and is charged, so we
      // leave it alone.
      //
      // A held job fails BOTH halves of the old predicate (it is
      // `pending_review`, and it has a provider task because the provider
      // already delivered), so "Cancel all" used to skip it in silence and
      // strand its reservation (spec D18).
      const jobsSelect = await stopRuleSelect(`id, status, provider, setHoldCreditId:input_data->>setHoldCreditId, ${STOP_RULE_COLUMNS}`)
      const { data: jobs, error: fetchError } = await supabase
        // trash-read: cancelling stops work: a deleted job still running is stopped too.
        .from("jobs")
        .select(jobsSelect)
        .eq("user_id", userId)
        .in("status", [...IN_FLIGHT_JOB_STATUSES])
        .or(`provider_task_id.is.null,status.eq.pending_review,job_type.in.(${VIDEO_SEGMENT_STOP_JOB_TYPES.join(",")})`)

      if (fetchError) {
        return sendInternalError(reply, req, fetchError, "Failed to fetch jobs")
      }

      if (!jobs || jobs.length === 0) {
        return { success: true, cancelled: 0 }
      }

      // Held rows cannot go through the bulk path: each needs its own refund,
      // its own withheld-object deletion and its own audit row. Delegate them
      // to the single-job helper — bounded, because a user has 0-2 held rows.
      // A use-case wrapper goes there too: only that helper also stops the
      // hidden run the wrapper owns (a bulk flip would refund its fee and
      // leave the run dispatching and billing).
      const delegated = (j: { status: unknown; provider?: unknown } & StopRuleRow) =>
        isParkedJobStatus(j.status as string) || j.provider === "use-case" || followedLane(j) || finishesWhenStopped(j) || stopsAtSegmentBoundary(j)
      // A podcast pack's job is never cancelled: it holds the price of the tools it started (its tools are cancelled above or below).
      const cancellable = jobs.filter((j) => j.provider !== PODCAST_PACK_JOB_TYPE)
      const delegatedIds = cancellable.filter(delegated).map((j) => j.id as string)
      // A run whose text call had already stopped responding is cancelled here
      // and its credits come back (lib/cancel-dead-text-call.ts); the bulk path
      // below keeps the hold of every call that started.
      const plain = cancellable.filter((j) => !delegated(j)).map((j) => ({ ...j, id: j.id as string }))
      const dead = new Set(await cancelDeadTextCalls(plain, userId))
      const jobIds = plain.map((j) => j.id).filter((id) => !dead.has(id))

      let singlyCancelled = dead.size
      for (const heldId of delegatedIds) {
        const result = await cancelOwnedJob(heldId, userId).catch((err) => {
          console.error(`[cancel-all] delegated job ${heldId}:`, err)
          return { kind: "lost_race" as const }
        })
        if (result.kind === "cancelled") singlyCancelled++
      }

      if (jobIds.length === 0) {
        if (singlyCancelled > 0) invalidateBalanceCache(userId)
        return { success: true, cancelled: singlyCancelled }
      }

      // Try to remove each job from BullMQ queue. Held jobs are deliberately
      // absent: their BullMQ entry is long gone by the time a result is held.
      // At most REMOVE_CONCURRENCY at a time (each removal withdraws the job
      // from its lane and reads its stored BullMQ entry); the fallback scans,
      // for jobs with no stored entry, still run one at a time, as they did
      // when the removals ran one by one (lib/queue.ts oneScanAtATime). All of
      // them finish before the flip.
      const scans = oneScanAtATime()
      let next = 0
      const remover = async (): Promise<void> => {
        while (next < jobIds.length) await tryRemoveFromQueue(jobIds[next++]!, scans)
      }
      await Promise.all(Array.from({ length: Math.min(REMOVE_CONCURRENCY, jobIds.length) }, remover))

      // CAS-update to cancelled (live rows whose paid call has not gone out)
      // and refund ONLY the rows we actually flipped — a job that completed,
      // or sent its call, between the SELECT and this UPDATE keeps its credits.
      const { data: cancelledRows, error: updateError } = await withUnsentFilters(
        supabase
          .from("jobs")
          .update({ status: "cancelled" })
          .in("id", jobIds)
          .in("status", ["pending", "queued", "processing"]),
        await videoRouteSchemaReady(),
      ).select(`id, ${UNSENT_FILTER_COLUMNS}`)

      if (updateError) {
        return sendInternalError(reply, req, updateError, "Failed to cancel jobs")
      }

      const cancelledIds = (cancelledRows ?? []).map((r) => r.id as string)
      // Out of their concurrency lanes again, now that the rows are cancelled:
      // a pickup between the removal above and the flip could have parked one
      // once more. Bounded, never throws.
      await Promise.all(cancelledIds.map((id) => withdrawFromLane(id)))
      if (cancelledIds.length > 0) {
        // Refund reserved credits for every cancelled job in one pass.
        await refundReservedHolds(cancelledIds)
        // A cancelled SET job leaves no picture behind.
        const sets = new Set(((jobs ?? []) as Array<{ id: string; setHoldCreditId?: string | null }>).filter((r) => typeof r.setHoldCreditId === "string" && r.setHoldCreditId.length > 0).map((r) => r.id))
        const cancelledSets = cancelledIds.filter((id) => sets.has(id))
        if (cancelledSets.length > 0) {
          const { discardEndedSetImages } = await import("../lib/image-set-storage.js")
          await Promise.all(cancelledSets.map((id) => discardEndedSetImages(id)))
        }
      }
      if (cancelledIds.length > 0 || singlyCancelled > 0) invalidateBalanceCache(userId)

      return { success: true, cancelled: cancelledIds.length + singlyCancelled }
    } catch (err) {
      console.error("[cancel-all] Error:", err)
      return sendInternalError(reply, req, err, "Failed to cancel jobs")
    }
  })
}
