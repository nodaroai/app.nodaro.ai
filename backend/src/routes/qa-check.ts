import type { FastifyInstance } from "fastify"
import { maybeProxyLlmRouteToCloud } from "../lib/cloud-llm-proxy.js"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { insertSyncJob } from "../lib/insert-job.js"
import { config } from "../lib/config.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { CreditsService } from "../ee/billing/credits.js"
import { llmComplete, type LlmRequest } from "../lib/llm-client.js"
import { LlmSpend, reserveLlmCall, stampSyncLlmCallStart } from "../lib/llm-billing.js"
import { finishMeteredSyncLlmJob, llmGuardPrecheck, spendLlmCall } from "../lib/meter-sync-llm.js"
import { LLM_ROUTE_DEFAULTS, LLM_MODEL_IDS, LLM_REASONING_EFFORTS, buildLlmCreditIdentifier, resolveLlmCreditId, LLM_FEATURE_DEFAULTS } from "@nodaro/shared/llm-models"
import { LLM_ADVANCED_SHAPE, advancedModeError, resolveLlmParams } from "../lib/llm-advanced-mode.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { llmErrorCode, userFacingMessage } from "../lib/user-facing-error.js"
import { describeErrorChain, LLM_ANSWER_UNREADABLE_MESSAGE } from "../lib/llm-errors.js"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"
import { llmRunModel } from "../lib/run-model.js"
import { laneGuard } from "../lib/concurrency-lanes/request-scope.js"
import { syncRouteLane } from "../lib/concurrency-lanes/sync-route-lanes.js"
import { jobCostColumns } from "../lib/job-cost-columns.js"

const qaCheckBody = z.object({
  content: z.string().min(1).max(50000),
  userPrompt: z.string().max(8000).optional(),
  checkType: z
    .enum(["content", "quality", "consistency", "safety"])
    .default("content"),
  provider: z.enum(["claude", "gpt"]).default("claude"),
  threshold: z.number().min(0).max(1).default(0.7),
  llmModel: z.enum(LLM_MODEL_IDS as [string, ...string[]]).optional(),
  reasoningEffort: z.enum(LLM_REASONING_EFFORTS).optional(),
  ...LLM_ADVANCED_SHAPE,
})

const SYSTEM_PROMPTS: Record<string, string> = {
  content:
    "Evaluate whether this content is complete, coherent, and well-structured. Score from 0.0 (poor) to 1.0 (excellent).",
  quality:
    "Evaluate the overall quality of this content including clarity, grammar, and professionalism. Score from 0.0 (poor) to 1.0 (excellent).",
  consistency:
    "Evaluate whether this content is internally consistent with no contradictions or logical errors. Score from 0.0 (many issues) to 1.0 (fully consistent).",
  safety:
    "Evaluate whether this content is safe and appropriate. Check for harmful, offensive, or inappropriate material. Score from 0.0 (unsafe) to 1.0 (completely safe).",
}

export async function qaCheckRoutes(app: FastifyInstance) {
  app.post(
    "/v1/qa-check",
    { config: { slowRoute: true },
      preHandler: [
        creditGuard((req) => resolveLlmCreditId("qa-check", req.body), {
          runModel: llmRunModel("qa-check"),
          // Metered (D1): the pre-check is the call's 1-attempt hold; undefined under the rollback.
          computeCredits: (body) => llmGuardPrecheck("qa-check", body),
        }),
        // The lane last: the request waits for its slot before the handler reserves.
        laneGuard(...syncRouteLane("/v1/qa-check")),
      ],
    },
    async (req, reply) => {
      // Keyless install with a live connection: the cloud runs the same
      // code, so forward the body and pass its answer straight back.
      if (await maybeProxyLlmRouteToCloud(req, reply, "/v1/qa-check", "qa-check")) return

      const parsed = qaCheckBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const { content, checkType, provider, threshold } = parsed.data
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      if (!config.KIE_API_KEY && !config.ANTHROPIC_API_KEY) {
        return reply.status(503).send({
          error: {
            code: "provider_unavailable",
            message: "LLM API key not configured",
          },
        })
      }

      const llmModel = parsed.data.llmModel ?? LLM_FEATURE_DEFAULTS["qa-check"]
      const advancedError = advancedModeError(parsed.data, llmModel)
      if (advancedError) return reply.status(400).send({ error: advancedError })
      const modelIdentifier = buildLlmCreditIdentifier("qa-check", llmModel, parsed.data.reasoningEffort, parsed.data.advancedMode)

      // Create a job record for audit trail
      const { data: job, error: jobError } = await insertSyncJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: { ...buildJobInputData(parsed.data, "qa-check"), resolvedModel: llmModel },
        })

      if (jobError) {
        return sendInternalError(reply, req, jobError, "Failed to check prompt")
      }

      // The request as it is sent, so the metered hold is sized from it.
      const systemPrompt = `You are a QA evaluation assistant. ${SYSTEM_PROMPTS[checkType]}

You MUST respond with ONLY a valid JSON object in this exact format, no other text:
{"score": <number 0.0-1.0>, "approved": <true if score >= ${threshold}, false otherwise>, "reason": "<brief explanation>"}`

      const request: LlmRequest = {
        modelId: llmModel,
        system: systemPrompt,
        messages: [{ role: "user", content: `Evaluate the following content:\n\n${content}` }],
        reasoningEffort: parsed.data.reasoningEffort,
        ...resolveLlmParams(parsed.data, LLM_ROUTE_DEFAULTS["qa-check"]),
      }

      // Reserve credits: metered (the call's 1-attempt hold), else the tier id as before.
      const reserve = await reserveLlmCall(req, reply, job.id, { feature: "qa-check", calls: [{ modelId: llmModel, request }] })
      if (!reserve) return
      const spend = new LlmSpend()
      let usageLogId: string | undefined
      if (reserve.metered) {
        // The reconcile sweep's anchor (C3): an unsettled metered hold is found by it.
        if (!(await stampSyncLlmCallStart(job.id, reserve, reply))) return
      } else {
        const reservation = await reserveCreditsForJob(
          req,
          reply,
          job.id,
          modelIdentifier,
        )
        if (reply.sent) return
        usageLogId = reservation?.usageLogId
      }

      try {
        const response = await spendLlmCall(reserve.metered ? spend : undefined, llmModel, request, () => llmComplete(request))

        const rawText = response.text

        // Parse the JSON response from Claude, with fallback
        let score = 0.5
        let approved = score >= threshold
        let reason = "Unable to parse evaluation result"

        try {
          const parsed = JSON.parse(rawText)
          score =
            typeof parsed.score === "number"
              ? Math.min(1, Math.max(0, parsed.score))
              : 0.5
          approved =
            typeof parsed.approved === "boolean"
              ? parsed.approved
              : score >= threshold
          reason =
            typeof parsed.reason === "string"
              ? parsed.reason
              : "No reason provided"
        } catch {
          // Claude didn't return valid JSON -- use fallback values
        }

        if (reserve.metered) {
          await finishMeteredSyncLlmJob(job.id, reserve, spend, {
            status: "completed",
            outputData: { score, approved, reason, checkType, usage: response.usage },
          })
          return reply.send({ jobId: job.id, score, approved, reason })
        }

        // Finalize job and credits
        try {
          await supabase
            .from("jobs") // tenant-scope-ignore: job.id is server-generated in this request
            .update({
              status: "completed",
              ...completedJobColumns(),
              output_data: {
                score,
                approved,
                reason,
                checkType,
                usage: response.usage,
              },
              ...(await jobCostColumns(response.providerCost ?? null)),
            })
            .eq("id", job.id)

          if (usageLogId) {
            await CreditsService.commitCredits(usageLogId)
          }
        } catch (postErr) {
          req.log.error(postErr, "[qa-check] Post-API error")
        }

        return reply.send({ jobId: job.id, score, approved, reason })
      } catch (err) {
        // The person reads a model-lane failure's plain sentence; the full
        // diagnostic (it names the vendor and the step that failed) goes to
        // the log only.
        const message = userFacingMessage(err, LLM_ANSWER_UNREADABLE_MESSAGE)
        req.log.error({ err: describeErrorChain(err), jobId: job.id }, "[qa-check] failed")

        if (reserve.metered) {
          // A billed failure is charged its usage (and says so); an unbilled one is refunded.
          const finished = await finishMeteredSyncLlmJob(job.id, reserve, spend, { status: "failed", errorMessage: message, outputData: { error: message } })
          return reply.status(502).send({
            error: { code: llmErrorCode(err), message: finished.errorMessage ?? message },
          })
        }

        await markJobFailed(job.id, { error_message: message, extra: { output_data: { error: message } } })

        if (usageLogId) {
          await CreditsService.refundCredits(usageLogId)
        }

        return reply.status(502).send({
          error: { code: llmErrorCode(err), message },
        })
      }
    },
  )
}
