import { fitsTimeline } from "../../lib/video-prompt-duration.js"
/**
 * `llm-structured` — the async twin of POST /v1/llm/structured. The route
 * (`routes/llm-structured-jobs.ts`) inserted the row, reserved the LLM
 * credits and, for a movie run, created a `video-analysis` child through the
 * analysis route; this handler waits for the child, composes the input, runs
 * the completion and completes the row. Handler body: see below (Task 6).
 */
import { formatPrompts } from "../../lib/video-prompt-format.js"
import { promptEvidence } from "../../lib/video-prompt-evidence.js"
import type { Job } from "bullmq"
import { stripDerivedAnalysisFields, videoAnalysisResultSchema, type VideoAnalysisResult } from "@nodaro/shared/video"
import { LLM_TEXT_INPUT_MAX } from "@nodaro/shared/models"
import { supabase } from "../../lib/supabase.js"
import { markProviderCallStart } from "../../lib/reconcile/persistence.js"
import { throwIfJobCancelled } from "../../lib/job-cancellation.js"
import { commitReservedCreditsForJob } from "../../lib/credits-job-lifecycle.js"
import { prepareStructuredRequest, runStructuredCompletion } from "../../lib/llm-structured-request.js"
import { billedProviderCost } from "../../lib/llm-errors.js"
import { structuredJsonSchema, StructuredLlmError } from "../../lib/llm/structured.js"
import { attachLlmSpend, markJobCompleted, setJobProgress, workerLlmBilling, type HandlerFn, type JobContext, type WorkerLlmBilling } from "../shared.js"
import type { LlmRequest } from "../../lib/llm/types.js"
import type { LlmStructuredBody } from "../../lib/llm-structured-request.js"
import { jobCostColumns } from "../../lib/job-cost-columns.js"
import { STORED_COPY, jobFailureTextFor } from "../../lib/provider-words-readers.js"

/** The BullMQ `job.data` the route enqueues and this handler reads. The full
 *  `system` / `jsonSchema` ride HERE, not on the row (the row stores a digest
 *  and a size — a 100k-char prompt per row is not something to store; a
 *  1000-entry `removeOnComplete` window in Redis is). */
export interface LlmStructuredJobPayload extends LlmStructuredBody {
  jobId: string
  usageLogId?: string | null
  /** Set by the route for movie runs: the `video-analysis` child to wait on. */
  analysisJobId?: string
  /** The child was a finished analysis the caller handed in (already paid
   *  for by the run that made it): the wait returns at once, and its price
   *  is NOT this run's to report. */
  analysisReused?: boolean
}

/** Re-stamp the `pre-task` sentinel this often: the parent may wait 10+
 *  minutes on an analysis and then hold a 240 s LLM window, and the reconcile
 *  sweep fails a `pre-task` row untouched for 30 min (video-analysis
 *  precedent). */
export const LLM_STRUCTURED_HEARTBEAT_MS = 60_000
export const ANALYSIS_POLL_MS = 5_000
/** Longer than recast's 15 min: a 600 s source at the Standard tier is the
 *  slowest analysis a run can wait on. Shorter than the sweep's 30 min. */
export const ANALYSIS_WAIT_BUDGET_MS = 20 * 60_000
/** Progress bands on the parent: the analysis owns 0–70, the draft sits at
 *  75 until completion writes 100. */
const ANALYSIS_PROGRESS_CAP = 70
const DRAFT_PROGRESS = 75

const ANALYSIS_TERMINAL_FAILURE: ReadonlySet<string> = new Set(["failed", "cancelled"])

export interface AnalysisRow {
  status: string
  progress: number | null
  output_data: unknown
  error_message: string | null
  user_id: string | null
  credits: number | null
}

export interface AnalysisWaitDeps {
  /** `null` = the row is genuinely gone. A REJECTION is a transient read
   *  failure — the waiter retries those instead of declaring the child lost. */
  readJob: (id: string) => Promise<AnalysisRow | null>
  onProgress: (pct: number) => Promise<void>
  sleep: (ms: number) => Promise<void>
  now: () => number
}

/**
 * Poll the analysis child until terminal (recast's `waitForAnalysis` shape).
 * Checks the PARENT's cancellation every tick so a cancelled draft stops
 * waiting; mirrors the child's progress into the analysis band; validates
 * the finished result against the canonical schema before handing it on.
 * A failed READ is retried, not reported as absence — see the loop.
 */
export async function waitForAnalysis(
  analysisJobId: string,
  userId: string | undefined,
  deps: AnalysisWaitDeps,
): Promise<{ analysis: VideoAnalysisResult; credits: number | null }> {
  const deadline = deps.now() + ANALYSIS_WAIT_BUDGET_MS
  for (;;) {
    await throwIfJobCancelled()
    if (deps.now() >= deadline) throw new Error("Video analysis did not finish in time")
    let row: AnalysisRow | null
    try {
      row = await deps.readJob(analysisJobId)
    } catch (err) {
      // A transient read failure is NOT absence. Reporting "not found" here
      // would fail and refund the PARENT while the child keeps running and
      // billing; retry instead — the budget checked above still bounds us.
      console.warn(`[worker] analysis read failed for ${analysisJobId}:`, err)
      await deps.sleep(ANALYSIS_POLL_MS)
      continue
    }
    if (!row || (userId && row.user_id !== userId)) throw new Error("Video analysis job not found")
    if (ANALYSIS_TERMINAL_FAILURE.has(row.status)) {
      throw new Error(`Video analysis ${row.status}${row.error_message ? `: ${row.error_message}` : ""}`)
    }
    if (row.status === "completed") {
      const json = (row.output_data as Record<string, unknown> | null)?.json
      const parsed = videoAnalysisResultSchema.safeParse(json)
      if (!parsed.success) throw new Error("Video analysis finished without a readable result")
      return { analysis: parsed.data, credits: row.credits }
    }
    await deps.onProgress(Math.min(ANALYSIS_PROGRESS_CAP, Math.round(((row.progress ?? 0) * ANALYSIS_PROGRESS_CAP) / 100)))
    await deps.sleep(ANALYSIS_POLL_MS)
  }
}

/** The caller's input + the analysis in the ONE compact form both sides
 *  read (`stripDerivedAnalysisFields`, shared). Compact, not pretty-printed:
 *  a 600 s analysis at two-space indentation approaches the 100k-char input
 *  ceiling; whitespace carries no meaning for the mapping. */
export function composeAnalysisInput(input: string, analysis: VideoAnalysisResult): string {
  return `${input}\n\n${JSON.stringify(stripDerivedAnalysisFields(analysis))}`
}

/** The child row, or `null` when it genuinely does not exist (PostgREST's
 *  `single()` "no rows"). Every OTHER read failure THROWS: absence fails the
 *  parent for good, so a transient one must not be spelled the same way. */
async function readAnalysisRow(id: string): Promise<AnalysisRow | null> {
  const { data, error } = await supabase
    .from("jobs")
    .select("status, progress, output_data, error_message, user_id, credits")
    .eq("id", id)
    .single()
  if (error) {
    if (error.code === "PGRST116") return null
    throw new Error(`Failed to read analysis job ${id}: ${error.message}`, { cause: error })
  }
  if (!data) return null
  // Its failure text as a reader who is not an admin reads it: a failure here becomes the
  // parent's, which its owner reads (lib/provider-words-readers.ts).
  return jobFailureTextFor(id, data as AnalysisRow, STORED_COPY)
}

export const handleLlmStructured: HandlerFn = async function handleLlmStructured(job: Job, ctx: JobContext) {
  const p = job.data as LlmStructuredJobPayload
  const heartbeat = setInterval(() => {
    void markProviderCallStart(ctx.jobId, "pre-task")
  }, LLM_STRUCTURED_HEARTBEAT_MS)
  let billing: WorkerLlmBilling | undefined
  try {
    billing = await workerLlmBilling(ctx, job)
    // The route already ran this; re-running it here converts the schema
    // for THIS process and keeps the two entry points on one pre-flight.
    const prepared = prepareStructuredRequest(p)
    if (!prepared.ok) throw new Error(prepared.error.message)

    let input = p.input
    let analysisCredits: number | null = null
    if (p.analysisJobId) {
      const waited = await waitForAnalysis(p.analysisJobId, ctx.jobUserId, {
        readJob: readAnalysisRow,
        onProgress: (pct) => setJobProgress(job, ctx.jobId, pct),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: Date.now,
      })
      // A reused child's price belongs to the run that bought it.
      analysisCredits = p.analysisReused ? null : waited.credits
      input = composeAnalysisInput(p.input, waited.analysis)
      if (input.length > LLM_TEXT_INPUT_MAX) {
        throw new Error(`The analysis is too long to draft from (${input.length} characters; the limit is ${LLM_TEXT_INPUT_MAX})`)
      }
    }

    await throwIfJobCancelled()
    // D13: a spend opened unseeded (the start read failed on a final attempt —
    // a stall-restart included) is seeded from the row BEFORE the first call,
    // floored like a start carry. Still unreadable → a later read seeds it.
    // The running billing ledger lives in its own server-only column (R32), so
    // the stage write below — which REPLACES output_data — never touches it. A
    // tier job writes exactly what it always has.
    if (!(await billing.seedFromRow())) {
      console.warn(`[llm-structured] Job ${ctx.jobId}: its billing ledger cannot be read yet — seeded by a later read`)
    }
    await supabase
      .from("jobs")
      // This write REPLACES output_data, so the child's price (stamped at
      // create) has to ride it or the row forgets what its analysis cost
      // until completion.
      .update({
        output_data: {
          stage: "drafting",
          ...(p.analysisJobId ? { analysisJobId: p.analysisJobId } : {}),
          ...(analysisCredits != null ? { analysisCredits } : {}),
        },
      })
      .eq("id", ctx.jobId)
    await setJobProgress(job, ctx.jobId, DRAFT_PROGRESS)

    // The draft as it is sent — what the spend's attempts are recorded against.
    const evidence = p.origin === "video-analysis" ? await promptEvidence(p, ctx.jobUserId) : undefined
    // Only the authenticated, contract-checked writer gets this effort.
    // Keep the public model, offer, and the router's existing fallback.
    const draft = evidence ? { ...p, system: evidence.system, reasoningEffort: "high" as const } : p
    const content = evidence?.content ?? input
    const draftRequest: LlmRequest = {
      modelId: prepared.model.id,
      system: draft.system,
      reasoningEffort: draft.reasoningEffort,
      messages: [{ role: "user", content }],
      // Record the actual provider contract even when the job returns assembled prose.
      jsonSchema: { name: p.schemaName ?? "structured_output", schema: evidence?.beatSchema
        ? structuredJsonSchema(evidence.beatSchema) : p.jsonSchema as Record<string, unknown> },
    }
    // R38: the row stops being "pre-call" only now — a cancel during the
    // analysis wait above refunded the hold at once; a row cancelled first
    // throws here and is never sent the call.
    await billing.callStarting()
    let completion: Awaited<ReturnType<typeof runStructuredCompletion>>
    try {
      // Use the structured writer's existing correction loop before accepting a retimed draft.
      const target = evidence?.target
      const checked = evidence?.beatSchema ? { ...prepared, schema: evidence.beatSchema } : target ? {
        ...prepared,
        schema: prepared.schema.refine(value => fitsTimeline(value, target),
          `Return nonempty prompts in order, each at most ${target.maxSeconds}s, ending exactly at ${target.endMs}ms. Use one clip if it fits.`),
      } : prepared
      completion = await runStructuredCompletion(draft, checked, content)
    } catch (err) {
      // Every attempt the failure billed (each validation re-ask, a billed
      // refusal, a cap stop) — the failure net charges them on a metered hold.
      billing.recorder.add(prepared.model.id, draftRequest, { error: err })
      await billing.noteSpend()
      throw attachLlmSpend(err, billing.spend)
    }
    billing.recorder.add(prepared.model.id, draftRequest, { output: completion })
    // On the row before the settle: a settle that throws before writing its
    // ledger still leaves the job billed for the sweep (never a refund).
    await billing.noteSpend()
    const { output, inputTokens, outputTokens, providerCost, lane } = completion

    // Metered: settle BEFORE the completion — every attempt charged what it
    // cost (the settle writes provider_cost and the server-only ledger); an
    // unconfirmed settle leaves the row for the reconcile sweep.
    const settled = await billing.settle()
    if (settled.metered && settled.outcome === "unsettled") return

    // markJobCompleted REPLACES output_data — the ids must ride this write.
    const ok = await markJobCompleted(ctx.jobId, {
      output_data: {
        output: evidence ? formatPrompts(output, evidence.ratio) : output,
        inputTokens,
        outputTokens,
        ...(p.analysisJobId ? { analysisJobId: p.analysisJobId } : {}),
        ...(analysisCredits != null ? { analysisCredits } : {}),
      },
      // The lane that served the draft and what it cost the platform there —
      // the sync route's columns, so the async path is not blind to the cost
      // reports. Admin-only columns, never in output_data. A metered settle
      // already wrote the cost of EVERY attempt.
      provider: lane,
      ...(settled.metered ? {} : { provider_cost: providerCost ?? null }),
      ...(settled.metered && settled.charged !== undefined ? { credits_actual: settled.charged } : {}),
    })
    if (!ok) return // cancelled mid-flight — the cancel route owns the refund
    // Flat per tier, exactly as the synchronous route commits.
    if (!settled.metered) await commitReservedCreditsForJob(ctx.jobId)
    console.log(`[worker] Job ${ctx.jobId} completed: llm-structured (${inputTokens} in / ${outputTokens} out${p.analysisJobId ? `, analysis ${p.analysisJobId}` : ""})`)
  } catch (err) {
    // The worker funnel fails and refunds the row; it records no provider
    // cost, so a failure that carried usage (every attempt of a validation
    // failure, a billed refusal, a cap stop) writes its cost — and the lane
    // that served it — here first, as the sync route does. Best-effort: the
    // failure itself is what must reach the funnel. A METERED job's
    // `provider_cost` is the cumulative figure `noteSpend` wrote (every
    // attempt, earlier BullMQ attempts included): only the lane is added.
    const cost = billedProviderCost(err)
    const lane = err instanceof StructuredLlmError ? err.lane : undefined
    const metered = billing?.metered === true
    if ((cost !== null && !metered) || lane) {
      const { error } = await supabase
        .from("jobs")
        .update({ ...(metered ? {} : await jobCostColumns(cost)), ...(lane ? { provider: lane } : {}) })
        .eq("id", ctx.jobId)
      if (error) console.warn(`[worker] Job ${ctx.jobId}: could not record the failed draft's provider cost: ${error.message}`)
    }
    // Any failure — a pre-call one too (the pre-flight, the analysis wait, the
    // input limit) — carries the job's spend, which holds the billed calls an
    // earlier BullMQ attempt made (R31): the failure net charges them.
    throw billing ? attachLlmSpend(err, billing.spend) : err
  } finally {
    clearInterval(heartbeat)
  }
}

export const llmStructuredHandlers: Record<string, HandlerFn> = {
  "llm-structured": handleLlmStructured,
}
