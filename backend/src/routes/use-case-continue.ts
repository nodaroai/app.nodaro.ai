/**
 * Continue a use-case run (podcast use-case nodes, decided 2026-10-13): a NEW
 * wrapper job whose hidden run continues the earlier run's inner execution,
 * on that run's stored snapshot. One `<route>/continue` per registered type;
 * a run is continued only through its own type's route.
 *
 *  - from-failed: runs every step the failed run did not complete; the
 *    completed ones are handed on, never run or billed again. The run's fee
 *    is held again on the new wrapper — the failed run's was refunded — so a
 *    run is charged its fee once overall. A Render final's chain has none.
 *  - render-final: after a review-on run held its preview, renders the
 *    delivery at Final and runs what follows the render, with the reviewer's
 *    edited plan. No fee: one fee per run.
 *
 * Every refusal (someone else's run, a run in the wrong state, a snapshot that
 * is gone or does not match, a second Render final of one run, a balance that
 * cannot cover what the run still executes) happens before any row or credit
 * hold. Requests arriving at once are settled by a claim on the lineage's root
 * (a first run's continues) or on the preview run (a Render final and its
 * continues) — lib/use-case/continue-claim.ts: one wins, the others are
 * refused, and every failure before the run starts gives the claim back. What
 * runs is worked out in lib/use-case/continuation.ts.
 */
import { renderFinalHoldShortfallMessage } from "../lib/stated-credit-messages.js"
import { randomUUID } from "node:crypto"
import type { FastifyInstance } from "fastify"
import { USE_CASE_NODE_TYPES, usecaseContinuePath, usecaseFeeCreditId, usecasePlanNodeId, usecaseRunPlan, type UseCaseNodeType } from "@nodaro/render-rules"
import { PREVIEW_REVIEW_REQUIRED } from "@nodaro/shared/nodes"
import { previewRefusalMessage } from "../lib/preview-refusal-copy.js"
import { hasCredits } from "../lib/config.js"
import { supabase } from "../lib/supabase.js"
import { insertJob, insertJobIdempotent } from "../lib/insert-job.js"
import { KEYED_JOB_COLUMNS, keyedJobOf } from "../lib/dedup-fingerprint.js"
import { creditGuard, reserveCreditsForJob, resolveWebSurfaceFlag } from "../middleware/credit-guard.js"
import { usecaseContinueCover, type UseCaseCover } from "../lib/use-case/pack-cover.js"
import { WRAPPER_COVERED_BY_KEY } from "../lib/covered-step.js"
import { isNodeDeniedForUser } from "../lib/availability-viewer.js"
import { deniedNodeRejectionMessage } from "../lib/surface-deny.js"
import { ensureInlineGraphColumns } from "../lib/execution-inline-graph.js"
import { markJobFailed } from "../lib/job-failure.js"
import { refundReservedCreditsForJob } from "../lib/credits-job-lifecycle.js"
import { sendInternalError } from "../lib/http-errors.js"
import { findUnitFieldOverrideRefusals, unitFieldOverrideErrorBody } from "../lib/exposed-unit-field-check.js"
import { formatZodError } from "../lib/zod-error.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { RENDER_FINAL_ALREADY_RUNNING } from "../lib/render-final-codes.js"
import { renderFinalCredits } from "../lib/render-final-run.js"
import { claimContinuation, releaseContinuation, type ContinueClaim } from "../lib/use-case/continue-claim.js"
import {
  IDEMPOTENCY_KEY_REUSED,
  USE_CASE_MAX_DEPTH,
  adoptForwardedPayer,
  idempotencyKeyOf,
  isInternalLane,
  usecaseKeyedRetry,
  usecaseKeyedRunIsOwn,
  usecaseUnavailable,
} from "../lib/use-case/lanes.js"
import { usecaseContinueBody, usecaseReviewerPresent } from "../lib/use-case/request.js"
import { resolveUseCaseContinuation, type UseCaseContinuation } from "../lib/use-case/continuation.js"
import { fromFailedCover } from "../lib/use-case/continue-credits.js"
import { usecaseShortfallBody } from "../lib/use-case/credits-refusal.js"
import { usecaseInnerDenial } from "../lib/use-case/inner-availability.js"
import { usecaseKeptSpeakerNames } from "../lib/use-case/wrapper-output-speakers.js"
import { continuationInputOverrides } from "../services/workflow-engine/run-continuation.js"
import { executeInlineGraph, InlineGraphUnavailableError } from "../services/use-case-execution.js"
import { UnqueuedRunError } from "../lib/enqueue-execution.js"
import { replyIfEstimateRefused } from "../lib/estimate-refusal.js"
import { parentExecutionIdOf } from "../lib/concurrency-lanes/parent-execution.js"
import { importViaOf } from "../lib/import-via.js"

const STAMP_ATTEMPTS = 3

/** Stamp the wrapper with its run, a few times before giving up. Never throws. */
async function stampRun(wrapperId: string, userId: string, inputData: Record<string, unknown>): Promise<void> {
  for (let attempt = 1; attempt <= STAMP_ATTEMPTS; attempt++) {
    let message: string
    try {
      const { error } = await supabase.from("jobs").update({ input_data: inputData }).eq("id", wrapperId).eq("user_id", userId)
      if (!error) return
      message = error.message
    } catch (err) {
      message = (err as Error).message
    }
    if (attempt === STAMP_ATTEMPTS) {
      console.warn(`[use-case-continue] wrapper ${wrapperId} not stamped with run ${String(inputData._executionId)}: ${message}`)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt))
  }
}

function registerContinue(app: FastifyInstance, type: UseCaseNodeType): void {
  const FEE_ID = usecaseFeeCreditId(type)
  app.post(
    usecaseContinuePath(type),
    // A run a podcast pack paid for continues free (lib/use-case/pack-cover.ts): its guard checks 0.
    { preHandler: [adoptForwardedPayer, usecaseKeyedRetry(type), creditGuard(() => FEE_ID, { computeCredits: async (_body, req) => ((await usecaseContinueCover(req, type)).kind === "covered" ? 0 : undefined) })] },
    async (req, reply) => {
      const parsed = usecaseContinueBody.safeParse(req.body)
      if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
      const userId = req.userId
      if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
      if (await isNodeDeniedForUser(type, userId)) {
        return reply.status(403).send({ error: { code: "node_not_available", message: deniedNodeRejectionMessage([type]) } })
      }
      const body = parsed.data
      const internal = isInternalLane(req)
      if (internal && (body.componentDepth ?? 0) >= USE_CASE_MAX_DEPTH) {
        return reply
          .status(400)
          .send({ error: { code: "nesting_too_deep", message: `Nodes inside components can nest ${USE_CASE_MAX_DEPTH} levels deep.` } })
      }
      if (!(await ensureInlineGraphColumns())) return reply.status(503).send({ error: usecaseUnavailable(type) })

      let plan: UseCaseContinuation
      try {
        const resolved = await resolveUseCaseContinuation({ nodeType: type, jobId: body.jobId, userId, mode: body.mode, editedEdl: body.editedEdl })
        if (!resolved.ok) {
          return reply
            .status(resolved.status)
            .send({ error: { code: resolved.code, message: resolved.message }, ...(resolved.jobId ? { jobId: resolved.jobId } : {}) })
        }
        plan = resolved
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to continue the run")
      }
      // A step it would run that this caller may not (Speaker Map, withheld
      // since the run started) refuses before any balance check or claim. Only
      // the steps it runs: a Render final re-runs no Speaker Map.
      const runs = new Set(plan.nodeIds)
      const denial = await usecaseInnerDenial(type, plan.graph.nodes.filter((n) => runs.has(n.id)), userId)
      if (denial) return reply.status(denial.status).send({ error: { code: denial.code, message: denial.message } })
      // A resumed preview inside another run with nobody to review it would
      // hold a preview no one sees — refused as the run route refuses it.
      if (internal && plan.reviewBeforeRender && body.reviewerPresent !== true) {
        return reply.status(409).send({ error: { code: PREVIEW_REVIEW_REQUIRED, message: previewRefusalMessage("headless", "review") } })
      }
      // A node unit's app fields (unit.json appFields) take only the values they declare, on the overrides
      // this continuation applies — the earlier run's pin with this run's own over it, as the orchestrator
      // merges them (lib/exposed-unit-field-check.ts). Refused before any balance check, claim or fee.
      const unitRefusals = findUnitFieldOverrideRefusals(plan.graph.nodes, continuationInputOverrides(plan.source, plan.inputOverrides))
      if (unitRefusals.length > 0) return reply.status(400).send({ error: unitFieldOverrideErrorBody(unitRefusals) })
      const billingContext = req.billingContext

      const webFreeMode = req.webFreeMode === true || (await resolveWebSurfaceFlag(req))
      // A run its podcast pack paid for continues free, from where it failed or to its Render final:
      // no fee and no balance check, and its steps hold 0 (the new wrapper names the pack too).
      let cover: UseCaseCover
      try {
        cover = await usecaseContinueCover(req, type)
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to continue the run")
      }
      // Its pack held for review (suspected abuse): everything under it stops — refused, never charged in its place.
      if (cover.kind === "refused") return reply.status(409).send({ error: { code: "pack_under_review", message: cover.message } })
      const covered = cover.kind === "covered"
      // From-failed: the balance must cover what the run still executes plus
      // the fee it holds, priced on the graph it executes (the earlier run's
      // pin applied) — the run route's whole-run check, for the rest of a run.
      if (body.mode === "from-failed" && !covered) {
        try {
          const cover = await fromFailedCover({
            userId,
            graph: plan.graph,
            nodeIds: plan.nodeIds,
            source: plan.source,
            overrides: continuationInputOverrides(plan.source, undefined),
            feeCredits: hasCredits() ? plan.feeCredits : 0,
            billingContext,
            webFreeMode,
          })
          if (cover && !cover.ok) return reply.status(402).send(usecaseShortfallBody(cover))
        } catch (err) {
          // A metered LLM model with no price (R49), or a routed video step its route cannot take: refused
          // before anything runs, with the refusal's own status and reason (lib/estimate-refusal.ts).
          if (await replyIfEstimateRefused(reply, err, `POST ${usecaseContinuePath(type)}`)) return reply
          return sendInternalError(reply, req, err, "Failed to continue the run")
        }
      }
      // Render final: the balance must cover the run, priced on the graph it
      // executes (the earlier run's pin with this run's overrides over it) by
      // the one funnel every Render final quote and run reads.
      if (body.mode === "render-final" && !covered) {
        try {
          // The run's plan on its plan node (this quote only), under the reviewer's
          // edit: the final is quoted on the edited cut, as its steps then hold.
          const planNodeId = usecasePlanNodeId(plan.graph.outputMap)
          const runPlan = planNodeId !== null ? usecaseRunPlan(plan.source.nodeStates?.[planNodeId]) : undefined
          const credits = await renderFinalCredits({
            userId,
            nodes: plan.graph.nodes.map((n) => ({
              ...n,
              data: { ...n.data, ...(n.id === planNodeId && runPlan !== undefined ? { generatedJson: runPlan } : {}) },
            })),
            edges: plan.graph.edges.map((e) => ({ ...e })),
            runNodeIds: plan.nodeIds,
            overrides: continuationInputOverrides(plan.source, plan.inputOverrides),
            continuation: { source: async () => plan.source, sentOverrides: plan.inputOverrides },
            surface: { billingContext, webFreeMode },
          })
          if (credits && !credits.sufficient) {
            // The check worded its message from `holdCredits` and the balance it
            // read (`available`): those are the figures beside the error
            // (credits-refusal.ts) — withheld for a deployment's pool (or any
            // balance not the caller's to see), a web surface's free pool, and a
            // hold above the run's price.
            const message = credits.message ?? renderFinalHoldShortfallMessage(credits.holdCredits)
            const balance = credits.available
            const withhold = billingContext?.payer === "deployment" || credits.subscriptionRequired === true || credits.holdCredits > credits.estimatedCredits
            return reply
              .status(402)
              .send(usecaseShortfallBody(withhold || balance === null ? { message } : { message, figures: { required: credits.holdCredits, balance } }))
          }
        } catch (err) {
          // A metered LLM model with no price (R49), or a routed video step its route cannot take: refused
          // before anything runs, with the refusal's own status and reason (lib/estimate-refusal.ts).
          if (await replyIfEstimateRefused(reply, err, `POST ${usecaseContinuePath(type)}`)) return reply
          return sendInternalError(reply, req, err, "Failed to continue the run")
        }
      }

      // The fee held is the run's own fee, as its first wrapper recorded it.
      const feeCredits = hasCredits() && !covered ? plan.feeCredits : 0
      if (feeCredits > 0) {
        req.creditReservation = { usageLogId: "", creditsReserved: 0, watermark: false, ...req.creditReservation, creditOverride: feeCredits }
      }
      const inputData = {
        type,
        mode: body.mode,
        sourceJobId: body.jobId,
        settings: plan.input.settings ?? {},
        mediaUrl: plan.input.mediaUrl ?? null,
        ...(plan.input.musicUrl !== undefined ? { musicUrl: plan.input.musicUrl } : {}),
        ...(plan.input.introCardUrl !== undefined ? { introCardUrl: plan.input.introCardUrl } : {}),
        // A run on several recordings or a Master audio: what it ran on, as its source recorded it.
        ...(plan.input.mediaUrls !== undefined ? { mediaUrls: plan.input.mediaUrls } : {}),
        ...(plan.input.masterAudioUrl !== undefined ? { masterAudioUrl: plan.input.masterAudioUrl } : {}),
        ...(plan.input.mediaKind !== undefined ? { mediaKind: plan.input.mediaKind } : {}),
        ...(plan.input.durationSec !== undefined ? { durationSec: plan.input.durationSec } : {}),
        // The speakers' names the run kept, reported back on this job's output too.
        ...usecaseKeptSpeakerNames(plan.input.speakerNames),
        ...(plan.finalChain ? { _finalChain: true } : {}),
        ...(plan.finalOf ? { _finalOf: plan.finalOf } : {}),
        ...(plan.finalEdit ? { _finalEdit: plan.finalEdit } : {}),
        ...(plan.chainOf ? { _chainOf: plan.chainOf } : {}),
        _feeCredits: feeCredits,
        // The pack that paid for the run it continues: this run's steps hold 0 too.
        ...(cover.kind === "covered" ? { [WRAPPER_COVERED_BY_KEY]: cover.packId } : {}),
      }
      // Never `workflow_execution_id`: the wrapper reaches its run only through
      // `input_data._executionId` (and the run's own pointer back).
      const newWrapperId = randomUUID()
      const wrapperRow = {
        id: newWrapperId,
        user_id: userId,
        provider: "use-case",
        job_type: type,
        status: "processing",
        started_at: new Date().toISOString(),
        input_data: inputData,
        ...(body.workflowId ? { workflow_id: body.workflowId } : {}),
        ...(body.nodeId ? { node_id: body.nodeId } : {}),
      }
      // The claim, last before anything is written: of two requests at once,
      // exactly one gets past here.
      let claim: ContinueClaim
      try {
        const claimed = await claimContinuation({ rowId: plan.claim.rowId, userId, key: plan.claim.key, newWrapperId })
        if (!claimed.ok) {
          const message = plan.finalChain ? "A Render final of this run is already in progress." : "This run is already being continued."
          return reply.status(409).send({ error: { code: RENDER_FINAL_ALREADY_RUNNING, message }, jobId: claimed.blockedBy })
        }
        claim = claimed.claim
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to continue the run")
      }

      const headerKey = idempotencyKeyOf(req)
      let wrapperId: string
      try {
        if (headerKey) {
          const dedup = await insertJobIdempotent<{ id: string } & Record<string, unknown>>(req, wrapperRow, headerKey, KEYED_JOB_COLUMNS)
          if (!dedup.created) {
            await releaseContinuation(claim)
            // The key is taken (another request won the race to it): only a run
            // of this type answers; any other job under it refuses the request.
            if (!usecaseKeyedRunIsOwn(keyedJobOf(dedup.row), type)) {
              return reply.status(409).send({ error: IDEMPOTENCY_KEY_REUSED })
            }
            reply.header("X-Dedup-Hit", "1")
            return reply.status(202).send({ jobId: dedup.row.id, deduped: true })
          }
          wrapperId = dedup.row.id
        } else {
          const inserted = await insertJob(req, wrapperRow)
          if (inserted.error) {
            await releaseContinuation(claim)
            return sendInternalError(reply, req, inserted.error, "Failed to continue the run")
          }
          wrapperId = inserted.data.id
        }
      } catch (err) {
        await releaseContinuation(claim)
        return sendInternalError(reply, req, err, "Failed to continue the run")
      }

      if (feeCredits > 0) {
        try {
          await reserveCreditsForJob(req, reply, wrapperId, FEE_ID)
        } catch (err) {
          // The wrapper fails, any hold the throw left behind is refunded
          // (idempotent: only a reserved hold moves), the claim goes back.
          await markJobFailed(wrapperId, { error_message: "The run's fee could not be held", from: ["processing"], extra: { idempotency_key: null } })
          await refundReservedCreditsForJob(wrapperId)
          await releaseContinuation(claim)
          return sendInternalError(reply, req, err, "Failed to continue the run")
        }
        if (reply.sent) {
          // The hold was refused (its own reply says why). A refused hold has
          // already removed the row; this only covers one that kept it.
          await markJobFailed(wrapperId, { error_message: "The run's fee could not be held", from: ["processing"], extra: { idempotency_key: null } })
          await releaseContinuation(claim)
          return
        }
      }

      // Who can review: a resumed review-on first part may hold its preview
      // again for its caller; a run that renders the delivery never holds one.
      const review = { reviewBeforeRender: plan.reviewBeforeRender }
      let executionId: string
      try {
        const started = await executeInlineGraph({
          userId,
          graph: plan.graph,
          wrapperJobId: wrapperId,
          billingContext,
          componentDepth: internal ? (body.componentDepth ?? 0) : 0,
          executingComponentIds: internal ? (body.executingComponentIds ?? []) : [],
          reviewerPresent: usecaseReviewerPresent(review, { internal, forwarded: body.reviewerPresent }),
          ...(internal && body.previewStopRule !== undefined ? { previewStopRule: body.previewStopRule } : {}),
          nodeIds: plan.nodeIds,
          continueFromExecutionId: plan.sourceExecutionId,
          ...(body.mode === "from-failed" ? { continueMode: "from-failed" as const } : {}),
          ...(plan.inputOverrides ? { inputOverrides: plan.inputOverrides } : {}),
          idempotencyKey: `uc-exec-${wrapperId}`,
          mcpClient: extractMcpClient(req.body),
          // A node of a running run started it (internal lane only): no run slot of its own.
          parentExecutionId: parentExecutionIdOf(req),
          // The run it works for: that running run, else the one the run it continues works for
          // (a continuation from outside a run keeps its source's link; lib/use-case-outer-run.ts).
          outerRunId: parentExecutionIdOf(req) ?? plan.source.outerRun ?? undefined,
          // The run's steps reserve under the rules its balance check and fee hold used.
          webFreeMode,
          appRun: req.isAppRun === true,
          // How the run was started: its imports of links are held to the same authorization as the caller's own.
          ...(importViaOf(req) ? { importVia: importViaOf(req)! } : {}),
        })
        executionId = started.executionId
      } catch (err) {
        if (err instanceof UnqueuedRunError && err.outcome === "unsettled") {
          // The queue refused the run and what became of it is unknown: it may
          // still be pending (the never-started sweep fails it and settles the
          // wrapper), failed with its answer lost, or running. Nothing here
          // may fail the wrapper, refund its fee or give the claim back (a
          // second continuation would start beside a run that may be live),
          // and its key stays. It is answered as started and followed like
          // any run: the run's own completion or failure path settles it.
          console.warn(`[use-case-continue] the queue refused run ${err.executionId} of wrapper ${wrapperId} and its state is unknown — answered as started`)
          executionId = err.executionId
        } else {
          // Only a run that never started unwinds the wrapper and its fee, and
          // releases the caller's key with it, so a retry starts a new run. (A
          // run the queue refused and failed has already settled the wrapper
          // through its own failure path, key released.)
          if (await markJobFailed(wrapperId, { error_message: "The run could not continue", from: ["processing"], extra: { idempotency_key: null } })) {
            await refundReservedCreditsForJob(wrapperId)
          }
          await releaseContinuation(claim)
          if (err instanceof InlineGraphUnavailableError) return reply.status(503).send({ error: usecaseUnavailable(type) })
          return sendInternalError(reply, req, err, "Failed to continue the run")
        }
      }

      // The run is live from here: a stamp that fails (or throws) never fails
      // the wrapper or refunds its fee. It is tried a few times; one that never
      // lands is written by the finaliser as the wrapper settles, and until
      // then the run's own pointer names its wrapper (the sweep, a cancel).
      await stampRun(wrapperId, userId, { ...inputData, _executionId: executionId })
      return reply.status(202).send({ jobId: wrapperId, executionId })
    },
  )
}

/** One continue route per registered use-case type. */
export async function usecaseContinueRoutes(app: FastifyInstance) {
  for (const type of USE_CASE_NODE_TYPES) registerContinue(app, type)
}
