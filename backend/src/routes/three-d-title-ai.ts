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

const aiRateLimit = rateLimiter({ windowMs: 60_000, max: 10, keyPrefix: "ai-3d" })
import { CreditsService } from "../ee/billing/credits.js"
import { THREE_D_TITLE_SYSTEM_PROMPT } from "../prompts/three-d-title-system.js"
import { validateThreeDTitlePlan } from "../lib/three-d-title-validator.js"
import { extractJsonFromAIResponse } from "../lib/json-utils.js"
import { llmStream, type LlmRequest } from "../lib/llm-client.js"
import { LlmSpend, reserveLlmCall, stampSyncLlmCallStart } from "../lib/llm-billing.js"
import { finishMeteredSyncLlmJob, llmGuardPrecheck, spendLlmCall } from "../lib/meter-sync-llm.js"
import { LLM_ROUTE_DEFAULTS, LLM_MODEL_IDS, LLM_REASONING_EFFORTS, buildLlmCreditIdentifier, resolveLlmCreditId, LLM_FEATURE_DEFAULTS } from "@nodaro/shared/llm-models"
import { LLM_ADVANCED_SHAPE, advancedModeError, resolveLlmParams } from "../lib/llm-advanced-mode.js"
import { ASPECT_DIMENSIONS } from "../lib/aspect-dimensions.js"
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

const generateBody = z.object({
  prompt: z.string().min(1).max(2000),
  userPrompt: z.string().max(8000).optional(),
  fps: z.number().min(15).max(60).default(30),
  aspectRatio: z.string().optional(),
  width: z.number().min(100).max(3840).optional(),
  height: z.number().min(100).max(3840).optional(),
  durationSeconds: z.number().min(1).max(60),
  backgroundColor: z.string().optional(),
  backgroundMediaUrl: safeUrlSchema.optional(),
  userId: z.string().uuid(),
  llmModel: z.enum(LLM_MODEL_IDS as [string, ...string[]]).optional(),
  reasoningEffort: z.enum(LLM_REASONING_EFFORTS).optional(),
  ...LLM_ADVANCED_SHAPE,
})

export async function threeDTitleAIRoutes(app: FastifyInstance) {
  app.post(
    "/v1/3d-title/generate",
    {
      preHandler: [
        aiRateLimit,
        creditGuard((req) => resolveLlmCreditId("3d-title", req.body), {
          runModel: llmRunModel("3d-title"),
          // Metered (D1): the pre-check is the call's 1-attempt hold; undefined under the rollback.
          computeCredits: (body) => llmGuardPrecheck("3d-title", body),
        }),
        // The lane last: the request waits for its slot before the handler reserves.
        laneGuard(...syncRouteLane("/v1/3d-title/generate")),
      ],
      // Waits on a model for up to its budget (holdRouteForWork below).
      config: { slowRoute: true },
    },
    async (req, reply) => {
      // Keyless install with a live connection: the cloud runs the same
      // code, so forward the body and pass its answer straight back.
      if (await maybeProxyLlmRouteToCloud(req, reply, "/v1/3d-title/generate", "3d-title")) return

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

      const { prompt, fps, durationSeconds, backgroundMediaUrl } = parsed.data
      const userId = req.userId

      if (!config.KIE_API_KEY && !config.ANTHROPIC_API_KEY) {
        return reply.status(503).send({
          error: {
            code: "provider_unavailable",
            message: "LLM API key not configured",
          },
        })
      }

      const llmModel = parsed.data.llmModel ?? LLM_FEATURE_DEFAULTS["3d-title"]

      // Resolve dimensions from aspectRatio or explicit width/height
      let width = parsed.data.width ?? 1920
      let height = parsed.data.height ?? 1080
      if (parsed.data.aspectRatio && ASPECT_DIMENSIONS[parsed.data.aspectRatio]) {
        const dims = ASPECT_DIMENSIONS[parsed.data.aspectRatio]
        width = dims.width
        height = dims.height
      }

      const backgroundColor = parsed.data.backgroundColor ?? "#000000"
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
          input_data: { ...buildJobInputData(parsed.data, "3d-title"), width, height, backgroundColor, resolvedModel: llmModel },
        })

      if (jobError) {
        return sendInternalError(reply, req, jobError, "Failed to create job")
      }

      // The request as it is sent, so the metered hold is sized from it.
      const bgSection = backgroundMediaUrl
        ? `\n- Background media: ${backgroundMediaUrl}`
        : ""

      const userMessage = `Create an animated 3D title scene:
- FPS: ${fps}
- Resolution: ${width}x${height}
- Duration: ${durationSeconds} seconds (${durationInFrames} frames)
- Background color: ${backgroundColor}${bgSection}

Title prompt: ${prompt}`

      const request: LlmRequest = {
        modelId: llmModel,
        system: THREE_D_TITLE_SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
        ...resolveLlmParams(parsed.data, LLM_ROUTE_DEFAULTS["3d-title"]),
        reasoningEffort: parsed.data.reasoningEffort,
        // Each serving lane's own limit, inside the route's budget.
        timeoutMs: budget.workMs,
      }

      // Reserve credits: metered (the call's 1-attempt hold), else the tier id as before.
      const reserve = await reserveLlmCall(req, reply, job.id, { feature: "3d-title", calls: [{ modelId: llmModel, request }] })
      if (!reserve) return
      const spend = new LlmSpend()
      let usageLogId: string | undefined
      if (!reserve.metered) {
        const modelIdentifier = buildLlmCreditIdentifier("3d-title", llmModel, parsed.data.reasoningEffort, parsed.data.advancedMode)
        const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
        if (reply.sent) return
        usageLogId = reservation?.usageLogId
      }

      // Reconciliation: mark this job inflight before invoking the LLM. The
      // sync-sweep cron uses this to detect stuck rows that the route
      // handler never completed. Best-effort — never throws.
      if (!(await stampSyncLlmCallStart(job.id, reserve, reply))) return

      try {
        console.log(`[3d-title-ai] Generating for job ${job.id}, ${durationSeconds}s`)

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
          console.error(`[3d-title-ai] Failed to parse JSON for job ${job.id}`)
          throw new Error("AI returned invalid JSON. Please try again with a different prompt.")
        }

        // Validate and auto-fix
        const validation = validateThreeDTitlePlan(
          rawJson,
          fps,
          durationInFrames,
          width,
          height,
          backgroundMediaUrl,
        )

        if (validation.autoFixed.length > 0) {
          console.log(`[3d-title-ai] Auto-fixed ${validation.autoFixed.length} issues for job ${job.id}`)
        }

        const titlePlan = validation.plan ?? rawJson

        const outputData = {
          titlePlan,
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

        console.log(`[3d-title-ai] Job ${job.id} completed, tokens: ${response.usage?.outputTokens}`)

        return reply.send({
          jobId: job.id,
          titlePlan,
          validationErrors: validation.errors,
          autoFixes: validation.autoFixed,
        })
      } catch (err) {
        const timedOut = err instanceof RouteDeadlineError
        const message = timedOut ? err.message : userFacingMessage(err, "3D title plan generation failed")
        console.error(`[3d-title-ai] Error for job ${job.id}:`, message)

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
