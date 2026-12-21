import type { FastifyInstance } from "fastify"
import { maybeProxyLlmRouteToCloud } from "../lib/cloud-llm-proxy.js"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertSyncJob } from "../lib/insert-job.js"
import { supabase } from "../lib/supabase.js"
import { config } from "../lib/config.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { rateLimiter } from "../middleware/rate-limit.js"
import { formatZodError } from "../lib/zod-error.js"

const aiRateLimit = rateLimiter({ windowMs: 60_000, max: 10, keyPrefix: "ai-lo" })
import { CreditsService } from "../ee/billing/credits.js"
import { LOTTIE_OVERLAY_SYSTEM_PROMPT } from "../prompts/lottie-overlay-system.js"
import { validateLottieOverlayPlan } from "../lib/lottie-overlay-validator.js"
import { extractJsonFromAIResponse } from "../lib/json-utils.js"
import { llmStream, type LlmRequest } from "../lib/llm-client.js"
import { LlmSpend, reserveLlmCall, stampSyncLlmCallStart } from "../lib/llm-billing.js"
import { finishMeteredSyncLlmJob, llmGuardPrecheck, spendLlmCall } from "../lib/meter-sync-llm.js"
import { LLM_ROUTE_DEFAULTS, LLM_MODEL_IDS, LLM_REASONING_EFFORTS, buildLlmCreditIdentifier, resolveLlmCreditId, LLM_FEATURE_DEFAULTS } from "@nodaro/shared/llm-models"
import { LLM_ADVANCED_SHAPE, advancedModeError, resolveLlmParams } from "../lib/llm-advanced-mode.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { sendInternalError } from "../lib/http-errors.js"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"
import { llmErrorCode, userFacingMessage } from "../lib/user-facing-error.js"
import { RouteDeadlineError, holdRouteForWork } from "../lib/llm-route-timeout.js"
import { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"
import { llmRunModel } from "../lib/run-model.js"
import { laneGuard } from "../lib/concurrency-lanes/request-scope.js"
import { syncRouteLane } from "../lib/concurrency-lanes/sync-route-lanes.js"
import { jobCostColumns } from "../lib/job-cost-columns.js"

const lottieAssetSchema = z.object({
  id: z.string(),
  url: safeUrlSchema,
  name: z.string(),
  durationSeconds: z.number().optional(),
})

const generateBody = z.object({
  prompt: z.string().min(1).max(2000),
  userPrompt: z.string().max(8000).optional(),
  inputVideoUrl: safeUrlSchema,
  fps: z.number().min(15).max(60).default(30),
  durationSeconds: z.number().min(1).max(300),
  width: z.number().min(100).max(3840).optional(),
  height: z.number().min(100).max(3840).optional(),
  lottieAssets: z.array(lottieAssetSchema).optional(),
  userId: z.string().uuid(),
  llmModel: z.enum(LLM_MODEL_IDS as [string, ...string[]]).optional(),
  reasoningEffort: z.enum(LLM_REASONING_EFFORTS).optional(),
  ...LLM_ADVANCED_SHAPE,
})

export async function lottieOverlayAIRoutes(app: FastifyInstance) {
  app.post(
    "/v1/lottie-overlay/generate",
    {
      preHandler: [
        aiRateLimit,
        creditGuard((req) => resolveLlmCreditId("lottie-overlay", req.body), {
          runModel: llmRunModel("lottie-overlay"),
          // Metered (D1): the pre-check is the call's 1-attempt hold; undefined under the rollback.
          computeCredits: (body) => llmGuardPrecheck("lottie-overlay", body),
        }),
        // The lane last: the request waits for its slot before the handler reserves.
        laneGuard(...syncRouteLane("/v1/lottie-overlay/generate")),
      ],
      // Waits on a model for up to its budget (holdRouteForWork below).
      config: { slowRoute: true },
    },
    async (req, reply) => {
      // Keyless install with a live connection: the cloud runs the same
      // code, so forward the body and pass its answer straight back.
      if (await maybeProxyLlmRouteToCloud(req, reply, "/v1/lottie-overlay/generate", "lottie-overlay")) return

      // One budget for the whole route (SYNC_ROUTE_DEADLINE_MS from arrival):
      // it bounds the model call below AND sets the socket's idle timeout to
      // outlast it, so the route always answers — its result, or 504 llm_timeout.
      const budget = holdRouteForWork(req, reply)

      const parsed = generateBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const { prompt, inputVideoUrl, fps, durationSeconds, lottieAssets } = parsed.data
      const userId = req.userId

      if (!config.KIE_API_KEY && !config.ANTHROPIC_API_KEY) {
        return reply.status(503).send({
          error: {
            code: "provider_unavailable",
            message: "LLM API key not configured",
          },
        })
      }

      const llmModel = parsed.data.llmModel ?? LLM_FEATURE_DEFAULTS["lottie-overlay"]

      const width = parsed.data.width ?? 1920
      const height = parsed.data.height ?? 1080
      const durationInFrames = Math.round(durationSeconds * fps)

      // Create job record
      // Reject BEFORE the jobs row exists — a 400 after the insert leaves an
      // orphan `pending` row with no reservation and no queue entry.
      const advancedError = advancedModeError(parsed.data, llmModel)
      if (advancedError) return reply.status(400).send({ error: advancedError })

      const { data: job, error: jobError } = await insertSyncJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: { ...buildJobInputData(parsed.data, "lottie-overlay"), width, height, resolvedModel: llmModel },
        })

      if (jobError) {
        return sendInternalError(reply, req, jobError, "Failed to create job")
      }

      // The request as it is sent, so the metered hold is sized from it.
      const assetLines = lottieAssets?.map((a) =>
        `- ${a.name} (${a.url})${a.durationSeconds ? ` [${a.durationSeconds}s]` : ""}`,
      )
      const assetSection = assetLines?.length
        ? `\n\nUser-provided Lottie assets (prefer these over built-in ones):\n${assetLines.join("\n")}`
        : ""

      const userMessage = `Add Lottie animation overlays to this video:
- Source video: ${inputVideoUrl}
- FPS: ${fps}
- Resolution: ${width}x${height}
- Duration: ${durationSeconds} seconds (${durationInFrames} frames)

Overlay style: ${prompt}${assetSection}`

      const request: LlmRequest = {
        modelId: llmModel,
        system: LOTTIE_OVERLAY_SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
        ...resolveLlmParams(parsed.data, LLM_ROUTE_DEFAULTS["lottie-overlay"]),
        reasoningEffort: parsed.data.reasoningEffort,
        // Each serving lane's own limit, inside the route's budget.
        timeoutMs: budget.workMs,
      }

      // Reserve credits: metered (the call's 1-attempt hold), else the tier id as before.
      const reserve = await reserveLlmCall(req, reply, job.id, { feature: "lottie-overlay", calls: [{ modelId: llmModel, request }] })
      if (!reserve) return
      const spend = new LlmSpend()
      let usageLogId: string | undefined
      if (!reserve.metered) {
        const modelIdentifier = buildLlmCreditIdentifier("lottie-overlay", llmModel, parsed.data.reasoningEffort, parsed.data.advancedMode)
        const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
        if (reply.sent) return
        usageLogId = reservation?.usageLogId
      }

      // Reconciliation: mark this job inflight before invoking the LLM. The
      // sync-sweep cron uses this to detect stuck rows that the route
      // handler never completed. Best-effort — never throws.
      if (!(await stampSyncLlmCallStart(job.id, reserve, reply))) return

      try {
        console.log(`[lottie-overlay-ai] Generating for job ${job.id}, ${durationSeconds}s video`)

        const response = await budget.within(() =>
          // Streamed so the budget's signal stops the provider's work on every lane
          // when it runs out (a TimeoutError: billed nothing, refunded); the text is
          // read whole, as before.
          spendLlmCall(reserve.metered ? spend : undefined, llmModel, request, () => withLiveStreamHeartbeat(job.id, () => llmStream(request, () => {}, budget.signal))),
        )

        const rawText = response.text

        // Parse JSON from response
        let rawJson: unknown
        try {
          rawJson = JSON.parse(extractJsonFromAIResponse(rawText))
        } catch {
          console.error(`[lottie-overlay-ai] Failed to parse JSON for job ${job.id}`)
          throw new Error("AI returned invalid JSON. Please try again with a different prompt.")
        }

        // Validate and auto-fix
        const validation = validateLottieOverlayPlan(rawJson, inputVideoUrl, fps, durationInFrames)

        if (validation.autoFixed.length > 0) {
          console.log(`[lottie-overlay-ai] Auto-fixed ${validation.autoFixed.length} issues for job ${job.id}`)
        }

        const overlayPlan = validation.plan ?? rawJson

        const outputData = {
          overlayPlan,
          validationErrors: validation.errors,
          autoFixes: validation.autoFixed,
          usage: response.usage,
        }
        if (reserve.metered) {
          // Result first, then the settle (what the call cost), then the terminal write.
          await finishMeteredSyncLlmJob(job.id, reserve, spend, { status: "completed", outputData })
        } else {
          // Finalize job
          await supabase
            .from("jobs") // tenant-scope-ignore: job.id is server-generated in this request
            .update({
              status: "completed",
              ...completedJobColumns(),
              output_data: outputData,
              ...(await jobCostColumns(response.providerCost ?? null)),
            })
            .eq("id", job.id)

          if (usageLogId) {
            await CreditsService.commitCredits(usageLogId)
          }
        }

        console.log(`[lottie-overlay-ai] Job ${job.id} completed, tokens: ${response.usage?.outputTokens}`)

        return reply.send({
          jobId: job.id,
          overlayPlan,
          validationErrors: validation.errors,
          autoFixes: validation.autoFixed,
        })
      } catch (err) {
        const timedOut = err instanceof RouteDeadlineError
        const message = timedOut ? err.message : userFacingMessage(err, "Lottie overlay plan generation failed")
        console.error(`[lottie-overlay-ai] Error for job ${job.id}:`, message)

        if (reserve.metered) {
          // A billed failure is charged its usage (and says so); an unbilled one is refunded.
          const finished = await finishMeteredSyncLlmJob(job.id, reserve, spend, { status: "failed", errorMessage: message, outputData: { error: message } })
          return reply.status(timedOut ? err.statusCode : 502).send({
            error: { code: timedOut ? err.code : llmErrorCode(err), message: finished.errorMessage ?? message },
          })
        }

        await markJobFailed(job.id, { error_message: message, extra: { output_data: { error: message } } })

        if (usageLogId) {
          await CreditsService.refundCredits(usageLogId)
        }

        return reply.status(timedOut ? err.statusCode : 502).send({
          error: { code: timedOut ? err.code : llmErrorCode(err), message },
        })
      }
    },
  )
}
