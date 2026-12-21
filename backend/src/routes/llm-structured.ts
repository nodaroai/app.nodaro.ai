import type { FastifyInstance } from "fastify"
import { LLM_FEATURE_DEFAULTS, resolveLlmCreditId } from "@nodaro/shared/llm-models"
import { laneGuard } from "../lib/concurrency-lanes/request-scope.js"
import { llmProviderOfBody } from "../lib/concurrency-lanes/live-routes.js"
import { maybeProxyLlmRouteToCloud } from "../lib/cloud-llm-proxy.js"
import { supabase } from "../lib/supabase.js"
import { insertSyncJob } from "../lib/insert-job.js"
import { config } from "../lib/config.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { markProviderCallStart } from "../lib/reconcile/persistence.js"
import { commitReservedCreditsForJob, refundReservedCreditsForJob } from "../lib/credits-job-lifecycle.js"
import {
  llmStructuredBody,
  plannedStructuredCall,
  prepareStructuredRequest,
  runStructuredCompletion,
  structuredCompletionRequest,
  structuredJobInputData,
} from "../lib/llm-structured-request.js"
import { LlmSpend, llmPrecheckBaseCredits, reserveLlmCall, settleLlmJob, stampSyncLlmCallStart } from "../lib/llm-billing.js"
import { chargedFailureMessage, llmPrecheckBody, llmTextChars } from "../lib/llm-metered-route.js"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"
import { billedContentRefusal, billedProviderCost } from "../lib/llm-errors.js"
// From its own module, not the client facade a route test replaces.
import { StructuredLlmError } from "../lib/llm/structured.js"
import { llmErrorCode, userFacingMessage } from "../lib/user-facing-error.js"
import { completeSettledSyncJob } from "../lib/metered-sync-completion.js"
import { llmRunModel } from "../lib/run-model.js"
import { jobCostColumns } from "../lib/job-cost-columns.js"

/**
 * The pre-flight, the body schema and the completion live in
 * `lib/llm-structured-request.ts` so the asynchronous sibling route and the
 * `llm-structured` worker share them; re-exported here because they are this
 * route's validation surface and its tests read them from the route.
 */
export {
  JSON_SCHEMA_MAX_BYTES,
  JSON_SCHEMA_MAX_DEPTH,
  STRUCTURED_LLM_TIMEOUT_MS,
  jsonSchemaDepth,
  digestText,
  convertJsonSchema,
  llmStructuredBody,
} from "../lib/llm-structured-request.js"

/**
 * POST /v1/llm/structured — one forced-schema LLM call, any caller's JSON
 * Schema in, the validated object out.
 *
 * The generic primitive the platform was missing: a client whose vocabulary
 * the platform cannot know (Nodaro Studio's production format is app-owned —
 * picker keys are the app's) renders its own schema and its own system prompt,
 * and the platform supplies exactly the parts it owns: the model lane, forced
 * structured output with validation + error-fed retries, the job row, and the
 * credit lifecycle. Built like text-to-picker; billed under its OWN
 * `llm-structured` feature id (migration 358).
 */

export async function llmStructuredRoutes(app: FastifyInstance) {
  app.post(
    "/v1/llm/structured",
    { config: { slowRoute: true },
      preHandler: [
        creditGuard((req) => resolveLlmCreditId("llm-structured", req.body), {
          runModel: llmRunModel("llm-structured"),
          // Metered (D1): pre-checked at the body's 1-attempt hold — its text
          // only. Undefined under the rollback, so the tier row prices it as before.
          computeCredits: (body) => {
            const precheck = llmPrecheckBody(body)
            const raw = (body ?? {}) as Record<string, unknown>
            return precheck && llmPrecheckBaseCredits("llm-structured", precheck, llmTextChars(raw.system, raw.input, raw.jsonSchema))
          },
        }),
        // The lane last: the request waits for its slot before the handler reserves.
        laneGuard("llm", { provider: llmProviderOfBody(LLM_FEATURE_DEFAULTS["llm-chat"]) }),
      ],
    },
    async (req, reply) => {
      // Keyless install with a live connection: the cloud runs the same code,
      // so forward the body and pass its answer straight back. FIRST, before
      // any local row — the proxy mirrors its own job from the cloud's answer,
      // so an insert ahead of it leaves an orphan and a local reservation
      // beside the cloud's billing.
      if (await maybeProxyLlmRouteToCloud(req, reply, "/v1/llm/structured", "llm-structured")) return

      const parsed = llmStructuredBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
      }
      const { input } = parsed.data
      const userId = req.userId
      if (!userId) {
        return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
      }
      // Text-only structured output — either LLM key works (mirrors text-to-picker).
      if (!config.KIE_API_KEY && !config.ANTHROPIC_API_KEY) {
        return reply.status(503).send({ error: { code: "provider_unavailable", message: "LLM API key not configured" } })
      }

      const prepared = prepareStructuredRequest(parsed.data)
      if (!prepared.ok) return reply.status(prepared.status).send({ error: prepared.error })

      const { data: job, error: jobError } = await insertSyncJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: structuredJobInputData(parsed.data, prepared),
      })
      if (jobError) {
        return sendInternalError(reply, req, jobError, "Failed to create job")
      }

      // Metered (D1): one attempt of the call, as it will be sent, held under
      // `llm-structured:<model>`; under the rollback `{ metered: false }` and
      // the tier id below is reserved exactly as before.
      const planned = plannedStructuredCall(structuredCompletionRequest(parsed.data, prepared, input), prepared.schema, parsed.data.schemaName)
      const reserve = await reserveLlmCall(req, reply, job.id, { feature: "llm-structured", calls: [planned] })
      if (reply.sent || !reserve) return
      if (reserve.metered) {
        // The reconcile sweep's anchor (C3), then call → spend → settle → status.
        if (!(await stampSyncLlmCallStart(job.id, reserve, reply))) return
        const spend = new LlmSpend()
        let answered: Awaited<ReturnType<typeof runStructuredCompletion>>
        try {
          answered = await runStructuredCompletion(parsed.data, prepared, input)
        } catch (err) {
          spend.add(prepared.model.id, planned.request, { error: err })
          const message = userFacingMessage(err, "Structured generation failed")
          const lane = err instanceof StructuredLlmError ? err.lane : undefined
          // The output first, non-terminal: the settle writes provider_cost and
          // credits_actual (its ledger to the server-only ledger column), so
          // nothing may overwrite them after.
          await supabase.from("jobs").update({ output_data: { error: message }, ...(lane ? { provider: lane } : {}) }).eq("id", job.id).eq("user_id", userId)
          const settled = await settleLlmJob(job.id, reserve, spend)
          const shown = chargedFailureMessage(message, settled)
          // Unsettled: the row stays non-terminal; the sweep fails it and settles the hold.
          if (settled.outcome !== "unsettled") await markJobFailed(job.id, { error_message: shown })
          return reply.status(502).send({ error: { code: llmErrorCode(err), message: shown } })
        }
        const { output, inputTokens, outputTokens, lane } = answered
        spend.add(prepared.model.id, planned.request, { output: answered })
        const usage = { inputTokens, outputTokens }
        await supabase.from("jobs").update({ output_data: { output, ...usage }, provider: lane }).eq("id", job.id).eq("user_id", userId)
        const settled = await settleLlmJob(job.id, reserve, spend)
        if (settled.outcome !== "unsettled") await completeSettledSyncJob(job.id, { userId })
        // The answer was delivered either way; an unsettled hold is the sweep's.
        return reply.send({ jobId: job.id, output, usage })
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, prepared.modelIdentifier)
      if (reply.sent) return
      void reservation

      await markProviderCallStart(job.id, "anthropic-sync")

      try {
        const { output, inputTokens, outputTokens, providerCost, lane } = await runStructuredCompletion(parsed.data, prepared, input)
        const usage = { inputTokens, outputTokens }

        await supabase
          .from("jobs")
          .update({
            status: "completed",
            ...completedJobColumns(),
            output_data: { output, ...usage },
            // Which LLM lane served the answer and what it cost the platform
            // there (the direct rate table on the vendor's own API) — what the
            // cost reports read; a row with only token counts was invisible to
            // them (production cost audit, 2026-10-20). Both admin-only —
            // outside PUBLIC_JOB_KEYS (routes/jobs.ts) and the browser's column
            // grant on jobs (migration 347) — while output_data is owner-
            // readable, so neither rides there.
            provider: lane,
            ...(await jobCostColumns(providerCost ?? null)),
          })
          .eq("id", job.id)
          .eq("user_id", userId)
        await commitReservedCreditsForJob(job.id)

        // Usage rides the RESPONSE, not just output_data (text-to-picker's
        // choice): a synchronous caller sizing its next prompt should not have
        // to fetch the job row to learn what the last one cost it.
        return reply.send({ jobId: job.id, output, usage })
      } catch (err) {
        const message = userFacingMessage(err, "Structured generation failed")
        // A failure that carried usage (a billed refusal, a cap stop, every
        // attempt of a validation failure) was paid for: its cost stays on the
        // row, with the lane that served the failing attempt when it is known.
        const lane = err instanceof StructuredLlmError ? err.lane : undefined
        await markJobFailed(job.id, {
          error_message: message,
          extra: { output_data: { error: message }, provider_cost: billedProviderCost(err), ...(lane ? { provider: lane } : {}) },
        })
        // A content refusal the provider billed is a paid answer: committed, not refunded.
        if (billedContentRefusal(err)) await commitReservedCreditsForJob(job.id)
        else await refundReservedCreditsForJob(job.id)
        return reply.status(502).send({ error: { code: llmErrorCode(err), message } })
      }
    },
  )
}
