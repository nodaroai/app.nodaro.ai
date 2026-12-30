import { guardedToast } from "./toast-hold";
import { useWorkflowStore } from "@/hooks/use-workflow-store";
import { getJobStatusLean, getExecutionEstimate, cancelJob } from "@/lib/api";
import { estimateDurationSec, estimateModelKey } from "@/lib/execution-estimate-key";
import { calculateProgress } from "@nodaro/shared/workflow"
import { noteJobStoredImages } from "@/lib/stored-image-sizes"
import { BACKGROUND_SCRAPE_POLL_BUDGET_MS } from "@nodaro/render-rules"

/** How long a job polled here is waited for when its caller names no budget. */
export const JOB_POLL_DEFAULT_BUDGET_MS = 12 * 60_000;

/**
 * How long a background scrape (Web Scrape, Meta Ads Library scrape, Instagram
 * scrape, Site Capture) is waited for: as long as the server may take to finish
 * it through one deploy (@nodaro/render-rules).
 */
export const SCRAPE_POLL_BUDGET_MS = BACKGROUND_SCRAPE_POLL_BUDGET_MS;
import type { GeneratedResult } from "@/types/nodes";
import type { RunResultIdentity } from "@/lib/run-result-identity";
import type { UnitJsonLanding } from "@/lib/unit-compose";
import { JSON_JOB_NO_RESULT, handleJsonJobCompleted, jsonLandingReset } from "./poll-json-landing";
import { buildVariantResults } from "./variant-results";
import { sunoVariantFields } from "@/lib/suno-ids";
import { outputTaskIdOf } from "@/lib/job-output-task";
import { shouldAbandonNode } from "./abandon-guard";
import { isInputWarningCode } from "@/lib/input-warning-codes";
import { tx } from "@/lib/i18n";
import { failedJobError } from "@/lib/failed-job-error";
import { localizeJobLabel } from "./job-label";
import { clearJobConnectionLost, jobGoneMessage, shouldStopPolling } from "./poll-connection";
import { isUgcFinishNode } from "@/lib/ugc-run-patch";
import { serverNowIso } from "@/lib/server-clock";
import { resultsRunMark } from "./triggered-run-follow";
import {
  WorkflowStaleError,
  checkStorageError,
  updateProgressIfChanged,
  updateRecoveringIfChanged,
  updateAwaitingReviewIfChanged,
  type ExecutionContext,
} from "./types";
import { creditsShortfallOf } from "./credits-shortfall";
import { walletOfferToastArgs, walletOfferToastOptions, walletRefusalOf, walletRefusalOfJobHint } from "@/lib/wallet-refusal-copy";
import { updateQueueInfoIfChanged } from "./node-queue-info";
import { QueuedPollClock } from "@/lib/queued-poll-clock";

/**
 * `getJobStatusLean` plus the ONE side effect every node-owning poll loop
 * needs: keep `data.jobAwaitingReview` in sync with the row, so a job parked in
 * `pending_review` paints BaseNode's "Awaiting review" overlay instead of a
 * bare, unexplained spinner.
 *
 * It exists because the flag is READ centrally (one `<NodePolicyOverlay>`
 * mounted by BaseNode) but must be WRITTEN by 22 independent poll loops in seven
 * files — and `jobRecovering` proved that "each loop remembers to do it" does
 * not survive contact with this codebase (1 of 98 call sites remembered).
 * `__tests__/poll-job-wrapper.test.ts` fails the build on loop #23 — and on any
 * raw read whose call site does not carry a `raw-status-ok` marker comment
 * naming the reason it owns no node.
 *
 * Clearing on a non-held tick is also half of the stale-overlay fix; the other
 * half is `jobAwaitingReview: undefined` on every terminal patch, plus the
 * overlay's own `executionStatus === "running"` gate.
 *
 * `queueInfo` (where a job waiting for a free slot stands in line, read by
 * BaseNode's queue badge) is kept here for the same reason: one write for
 * every loop, cleared by the first read that finds the job out of `queued`.
 *
 * The same one-place reasoning covers `jobConnectionLost`: every loop's failed
 * check goes through `shouldStopPolling` (poll-connection.ts), which raises the
 * flag, and the first check that gets through clears it here.
 */
export async function getJobStatusLeanForNode(jobId: string, nodeId: string) {
  const job = await getJobStatusLean(jobId); // raw-status-ok: this IS the wrapper
  const { updateNodeData } = useWorkflowStore.getState();
  updateAwaitingReviewIfChanged(nodeId, job.status === "pending_review", updateNodeData);
  // Where the job stands in line while it waits for a free slot — the queue
  // badge — gone the moment a read finds it anything but `queued`.
  updateQueueInfoIfChanged(nodeId, jobId, job, useWorkflowStore.getState());
  clearJobConnectionLost({ nodeId, jobId });
  return job;
}

/**
 * Poll a scrape job (web-scrape / meta-ads-scrape / instagram-scrape) to a terminal state and
 * return its `output_data`. Scrapes now respond with `{ jobId }` and finish
 * server-side — a real run outlasts the ~100s edge timeout, which would 524 a
 * held request — so the editor's single-node Run polls the job instead. Only
 * `completed` (→ output_data) and `failed` / `cancelled` (→ throw) are terminal;
 * `pending` / `processing` / `pending_review` are in-flight. Aborting (Stop)
 * cancels the job so it stops charging, then throws an AbortError the caller
 * treats as a non-failure.
 */
export async function pollScrapeJobOutput(
  jobId: string,
  nodeId: string,
  opts: { signal?: AbortSignal; budgetMs?: number } = {},
): Promise<Record<string, unknown>> {
  return (await pollJobOutputWithEnd(jobId, nodeId, opts)).output;
}

/**
 * {@link pollScrapeJobOutput}, also saying when the server finished the job
 * (`completed_at`, on the server's clock; absent where the server does not say):
 * a result landed from it is stamped with that time, so a later reload can tell
 * it from an older or a newer one on one clock.
 */
export async function pollJobOutputWithEnd(
  jobId: string,
  nodeId: string,
  opts: { signal?: AbortSignal; budgetMs?: number } = {},
): Promise<{ output: Record<string, unknown>; completedAt?: string }> {
  const budgetMs = opts.budgetMs ?? JOB_POLL_DEFAULT_BUDGET_MS;
  const startedAt = Date.now();
  // The budget is extended by the time the job is seen waiting for a free
  // slot (`queued`): waiting in line never uses it up.
  const queued = new QueuedPollClock(startedAt);
  let attempt = 0;
  let transientFailures = 0;
  while (queued.countedMs(startedAt) < budgetMs) {
    if (opts.signal?.aborted) {
      void cancelJob(jobId).catch(() => {});
      throw new DOMException("Aborted", "AbortError");
    }
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, attempt < 5 ? 1500 : 3000));
    }
    attempt += 1;
    let job: Awaited<ReturnType<typeof getJobStatusLeanForNode>>;
    try {
      // The wrapper (not the raw read) so a job HELD for review paints
      // BaseNode's "Awaiting review" overlay instead of a bare spinner.
      job = await getJobStatusLeanForNode(jobId, nodeId);
      queued.observe(job.status);
    } catch (err) {
      queued.observe(undefined);
      transientFailures += 1;
      if (shouldStopPolling(err, transientFailures, { nodeId, jobId })) {
        throw new Error(jobGoneMessage(), { cause: err });
      }
      continue;
    }
    transientFailures = 0;
    if (job.status === "completed") {
      const output = (job.output_data as Record<string, unknown> | null) ?? {};
      return typeof job.completed_at === "string" && job.completed_at !== "" ? { output, completedAt: job.completed_at } : { output };
    }
    if (job.status === "failed" || job.status === "cancelled") {
      // The route's classified hint travels with the error, so a caller can tell a
      // moderation block from any other failure (UGC Creator drops a blocked option),
      // and so do the provider's words, for the node the caller writes the failure on.
      throw failedJobError(job.error_message || "Scrape failed", job);
    }
  }
  throw new Error("The scrape did not finish in time");
}

/** The run's toast hold (a list run's items toast nothing until it ends): defined in a leaf, toast-hold.ts. */
export { guardedToast, setSuppressToasts } from "./toast-hold";

export type OutputKey = "generatedVideoUrl" | "generatedAudioUrl" | "generatedImageUrl";

/**
 * A single key, or an ORDERED list of acceptable keys ("media-typed
 * completion"): the poller resets every listed key on start and, on
 * completion, writes the FIRST key the job actually produced.
 *
 * voice-changer-pro with a video input wired can legitimately deliver AUDIO —
 * the backend decides audio-vs-video from the media's real streams (an
 * audio-only .mp4 has no video to remux onto) — so it polls with
 * ["generatedVideoUrl", "generatedAudioUrl"]. With a single static key the
 * poller failed such a completed job with "No output URL returned".
 */
export type OutputKeySpec = OutputKey | readonly OutputKey[];

function outputKeyList(spec: OutputKeySpec): readonly OutputKey[] {
  return typeof spec === "string" ? [spec] : spec;
}

/** Map store output key → backend output_data field. */
const OUTPUT_URL_KEY: Record<OutputKey, string> = {
  generatedVideoUrl: "videoUrl",
  generatedImageUrl: "imageUrl",
  generatedAudioUrl: "audioUrl",
};

/** Map store output key → backend output_data array field (multi-variant).
 *  Video providers are single-result today; the key is `undefined` so the
 *  fan-out branch falls through to the single-URL path. */
const OUTPUT_URLS_KEY: Record<OutputKey, string | undefined> = {
  generatedVideoUrl: undefined,
  generatedImageUrl: "imageUrls",
  generatedAudioUrl: "audioUrls",
};

/**
 * The keys EVERY run-start patch must write, so nothing from the previous run
 * is painted over this one. `updateNodeData` is a shallow merge, so an omitted
 * key SURVIVES — and with the policy overlay in play that is not cosmetic: a
 * stale `errorHint.kind === "policy-block"` makes <NodePolicyOverlay> paint an
 * opaque "Blocked by content policy: <the OLD reason>" panel over this run's
 * real, unrelated failure, while the node cards suppress their own failed block
 * in favour of an empty amber spacer. The user then sees run 1's block text and
 * no trace of run 2's actual error.
 *
 * Exported so the other run-start patches spread ONE object instead of each
 * remembering the list. All 39 of them now do — execute-node.ts's 27 (20 of
 * which used to clear `errorMessage` and nothing else, 7 of which cleared
 * nothing at all), plus asset-executors' 5, node-executors' 2,
 * component-executor, list-execution, sub-workflow-executor and this file's own
 * two (pollJobWithNodeUpdate + pollImageRefineToNode).
 * `__tests__/run-start-reset.test.ts` pins that per-file count, so it fails the
 * build on the 40th — and on any key dropped from this object.
 */
export const RUN_START_RESET = {
  executionStatus: "running",
  errorMessage: undefined,
  errorHint: undefined,
  errorDetail: undefined,
  currentJobId: undefined,
  currentJobProgress: 0,
  // Re-running after a hold must not flash the previous run's overlay.
  jobAwaitingReview: undefined,
  // Nor the previous run's "Reconnecting…" badge.
  jobConnectionLost: undefined,
  // Nor the chip of a run that skipped this node for want of input.
  __runSkipReason: undefined,
  // Nor the previous run's place in line.
  queueInfo: undefined,
  // Nor what a deployment's wallet said when it declined the previous run.
  walletRefusal: undefined,
} as const;

export function pollJobToCompletion(
  jobId: string,
  ctx: ExecutionContext,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let pollFailures = 0;
    const poll = ctx.trackInterval(
      setInterval(async () => {
        if (ctx.isWorkflowStale()) {
          ctx.untrackInterval(poll);
          reject(new WorkflowStaleError());
          return;
        }
        try {
          // Owns no node: it RESOLVES a URL to a caller that paints
          // (asset-executors' sheet/reference loops), so there is no nodeId
          // here to write the hold flag onto.
          const job = await getJobStatusLean(jobId); // raw-status-ok: resolves a URL, owns no node
          pollFailures = 0;
          if (job.status === "completed") {
            ctx.untrackInterval(poll);
            resolve(job.output_data?.imageUrl ?? "");
          } else if (job.status === "failed") {
            ctx.untrackInterval(poll);
            reject(failedJobError(job.error_message ?? "Failed", job));
          }
        } catch (err) {
          pollFailures++;
          if (shouldStopPolling(err, pollFailures)) {
            ctx.untrackInterval(poll);
            // Final verification: the job may have completed while polling was failing
            try {
              const finalJob = await getJobStatusLean(jobId);
              if (finalJob.status === "completed") {
                resolve(finalJob.output_data?.imageUrl ?? "");
                return;
              }
              if (finalJob.status === "failed") {
                reject(failedJobError(finalJob.error_message ?? "Failed", finalJob));
                return;
              }
            } catch { /* final check also failed */ }
            reject(err);
          }
        }
      }, 2000),
    );
  });
}

/**
 * Build the canonical single-URL `GeneratedResult` object. Extracted so the
 * DAG completion path and the in-component refine poller (`pollImageRefineToNode`)
 * produce byte-identical version objects — no drift between the two paths.
 */
function buildSingleResult(
  url: string,
  jobId: string,
  extra?: { thumbnailUrl?: string; extraFields?: Record<string, unknown> },
): GeneratedResult {
  return {
    url,
    thumbnailUrl: extra?.thumbnailUrl,
    timestamp: new Date().toISOString(),
    jobId,
    ...(extra?.extraFields ?? {}),
  };
}

/**
 * Handle a completed job: extract URL, build result, update store.
 * Shared between the normal completion path and the error-recovery path.
 * Returns true if the completion was handled, false if no URL was found.
 */
function handleJobCompleted(
  job: Awaited<ReturnType<typeof getJobStatusLean>>,
  nodeId: string,
  jobId: string,
  outputKeySpec: OutputKeySpec,
  label: string,
  extraOutputFields: ((od: Record<string, unknown>) => Record<string, unknown>) | undefined,
  updateNodeData: ReturnType<typeof useWorkflowStore.getState>["updateNodeData"],
  resolve: (url: string) => void,
  resultFields?: PollJobResultOptions["resultFields"],
  nodeFields?: PollJobResultOptions["nodeFields"],
  onMediaTake?: ExecutionContext["onMediaTake"],
): boolean {
  // Media-typed completion: the first listed key the job actually produced.
  const outputKey = outputKeyList(outputKeySpec).find(
    (k) => Boolean(job.output_data?.[OUTPUT_URL_KEY[k]]),
  );
  if (!outputKey) return false;
  const url = job.output_data?.[OUTPUT_URL_KEY[outputKey]];

  if (!url) return false;

  // Only video jobs return thumbnailUrl from the backend
  const thumbnailUrl =
    outputKey === "generatedVideoUrl"
      ? (job.output_data?.thumbnailUrl as string | undefined)
      : undefined;

  const existingResults =
    ((
      useWorkflowStore
        .getState()
        .nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown>
    )?.generatedResults as readonly GeneratedResult[] | undefined) ?? [];

  const extraFields =
    extraOutputFields && job.output_data
      ? extraOutputFields(job.output_data as Record<string, unknown>)
      : {};
  // On the result only (after the node fields, which also ride on the result).
  const resultOnly = resultFields && job.output_data ? resultFields(job.output_data as Record<string, unknown>) : {};
  // On the node only, in the write that lands this take (never on the result).
  const nodeOnly = nodeFields && job.output_data ? nodeFields(job.output_data as Record<string, unknown>) : {};
  const resultExtra = { ...extraFields, ...resultOnly };

  const urlsKey = OUTPUT_URLS_KEY[outputKey];
  const allUrlsRaw = urlsKey ? job.output_data?.[urlsKey] : undefined;
  const variantUrls = Array.isArray(allUrlsRaw)
    ? (allUrlsRaw.filter((u) => typeof u === "string" && u.length > 0) as string[])
    : [];

  const builtResults: GeneratedResult[] =
    variantUrls.length > 1
      ? buildVariantResults(variantUrls, jobId, {
          thumbnailUrl,
          extraFields: resultExtra,
          // Each Suno track carries its OWN id (#819).
          perVariantFields: sunoVariantFields(job.output_data as Record<string, unknown> | undefined),
        })
      : [buildSingleResult(url as string, jobId, { thumbnailUrl, extraFields: resultExtra })];
  // The stored files' sizes the server stamped on the job: kept for this session's estimates, never on the node.
  noteJobStoredImages(job.output_data);
  const newResults = builtResults;

  if (newResults[0]) onMediaTake?.(nodeId, newResults[0]);

  // A UGC video's join, overlay or captions (its finish nodes, by their place in the chain) is
  // stamped with the job on the server's clock, as every lane stamps it: a reopen then tells this
  // video from an older or a newer run's (lib/ugc-run-patch.ts).
  const ugcFinishStamp = isUgcFinishNode(nodeId, useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.type, useWorkflowStore.getState())
    ? resultsRunMark(jobId, typeof job.completed_at === "string" && job.completed_at !== "" ? job.completed_at : serverNowIso())
    : {};

  updateNodeData(nodeId, {
    executionStatus: "completed",
    [outputKey]: url,
    generatedResults: [...newResults, ...existingResults],
    activeResultIndex: 0,
    currentJobId: undefined,
    currentJobProgress: undefined,
    // An APPROVE goes pending_review -> completed with no intervening poll
    // tick, so this is the only place the hold flag gets cleared on the happy
    // path. Without it the overlay would paint over the delivered result.
    jobAwaitingReview: undefined,
    ...extraFields,
    ...nodeOnly,
    ...ugcFinishStamp,
  });
  guardedToast.success(tx("nodeRun.complete", { label: localizeJobLabel(label) }));
  resolve(url as string);
  return true;
}

/** What a landed take carries beyond the node's own fields. */
export interface PollJobResultOptions {
  /** Fields that go on the new RESULT only, never onto the node (a render's
   *  `quality`, `clipKey`, `planBasis` and `renderBasis`: the node's
   *  `quality` is its own setting). */
  readonly resultFields?: (outputData: Record<string, unknown>) => Readonly<Record<string, unknown>> | RunResultIdentity
  /** Fields that go on the NODE only, in the same write that lands the take —
   *  never on the result, and never when no take lands (an abort, a discard, a
   *  failure): a node unit's batch-ending patch (unit-exec-kit.ts). */
  readonly nodeFields?: (outputData: Record<string, unknown>) => Readonly<Record<string, unknown>>
  /** A job whose result is JSON (a worker node unit's look outputs): its
   *  fields are emptied at the start and its patch lands on completion, in
   *  place of the media take. */
  readonly jsonLanding?: UnitJsonLanding
}

/**
 * Generic poll-based node executor. Starts an API call, polls until
 * completed/failed, and updates the node in the store.
 */
export function pollJobWithNodeUpdate(
  nodeId: string,
  apiCall: () => Promise<{ jobId: string }>,
  outputKey: OutputKeySpec,
  label: string,
  ctx: ExecutionContext,
  extraOutputFields?: (
    outputData: Record<string, unknown>,
  ) => Record<string, unknown>,
  estimatedMs?: number,
  opts: PollJobResultOptions = {},
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, {
    ...RUN_START_RESET,
    // Every listed key is reset — a stale video result must not survive into
    // a run that ends up delivering audio (or vice versa).
    ...Object.fromEntries(outputKeyList(outputKey).map((k) => [k, undefined])),
    // …and so is every field a JSON landing writes.
    ...jsonLandingReset(opts.jsonLanding),
  });
  const completed = (job: Awaited<ReturnType<typeof getJobStatusLean>>, jobId: string, resolve: (result: string) => void) =>
    opts.jsonLanding
      ? handleJsonJobCompleted(job.output_data as Record<string, unknown> | null | undefined, opts.jsonLanding, { nodeId, label, updateNodeData, resolve, success: (m) => guardedToast.success(m) })
      : handleJobCompleted(job, nodeId, jobId, outputKey, label, extraOutputFields, updateNodeData, resolve, opts.resultFields, opts.nodeFields, ctx.onMediaTake);

  /**
   * A failed job, read by the poll or by its last check after the status went quiet: the node
   * shows its sentence, its classified hint and the provider's words, and the run ends with an
   * error that carries them (`failedJobError`). A step a deployment's wallet declined saying
   * why (the job's credits hint) keeps the job's own sentence, as every decline does: the reason
   * is said while the session lasts, on the node (`walletRefusal`, run state never saved) and in
   * the toast, which offers the wallet's next step. Any other failure reads as before.
   */
  const landFailedJob = (job: Awaited<ReturnType<typeof getJobStatusLean>>, reject: (err: Error) => void) => {
    const errMsg = job.error_message ?? "Unknown error";
    const walletRefusal = walletRefusalOfJobHint(job.error_hint);
    updateNodeData(nodeId, {
      executionStatus: "failed",
      errorMessage: errMsg,
      // Structured safety-block detail (kind/class/retried/suggestedProvider),
      // when the backend attached one — the editor's one-click fallback reads
      // this. `?? undefined` clears any hint left over from a previous failure.
      errorHint: job.error_hint ?? undefined,
      // The provider's own words, for the owner to read beside the
      // sentence; `?? undefined` clears a previous failure's.
      errorDetail: job.error_detail ?? undefined,
      currentJobId: undefined,
      currentJobProgress: undefined,
      // A REJECTED hold arrives here: pending_review -> failed. The
      // hold flag must go with it, or the amber "awaiting review"
      // chrome would sit on top of the block explanation.
      jobAwaitingReview: undefined,
      // A failure read after the status went quiet: the reconnecting badge goes with it.
      jobConnectionLost: undefined,
      ...(walletRefusal ? { walletRefusal } : {}),
    });
    guardedToast.error(tx("nodeRun.failed", { label: localizeJobLabel(label) }), { description: errMsg, ...walletOfferToastOptions({ errorHint: job.error_hint }, errMsg) });
    reject(failedJobError(errMsg, job));
  };

  return new Promise<string>((resolve, reject) => {
    apiCall()
      .then(async ({ jobId }) => {
        if (ctx.signal?.aborted) {
          // Run was discarded/aborted while the create-job request was in
          // flight. Don't re-attach currentJobId or start polling — that would
          // defeat the discard and paint the result over the existing one.
          // Cancel phase-aware (pre-call cancels+refunds; in-flight finishes →
          // My Library), then bail. This is a `new Promise`, so unwind by
          // resolving "" — mirroring the shouldAbandonNode abandon-branch below.
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("run.jobStarted", { label: localizeJobLabel(label) }), { description: tx("run.jobIdLine", { id: jobId }) });
        updateNodeData(nodeId, { currentJobId: jobId });

        // Auto-fetch estimate for smooth progress if not provided
        let resolvedEstimate = estimatedMs;
        if (!resolvedEstimate) {
          try {
            const node = useWorkflowStore.getState().nodes.find(n => n.id === nodeId);
            const nodeData = (node?.data ?? {}) as Record<string, unknown>;
            const est = await getExecutionEstimate(
              estimateModelKey(node?.type, nodeData),
              (nodeData.aspect_ratio as string) ?? (nodeData.aspectRatio as string),
              (nodeData.resolution as string) ?? (nodeData.quality as string),
              estimateDurationSec(nodeData),
            );
            resolvedEstimate = est.estimatedMs;
          } catch { /* use raw progress if estimate fetch fails */ }
        }

        // Start timing AFTER job creation + estimate fetch, not before
        const pollStartTime = Date.now();
        let pollFailures = 0;
        const poll = ctx.trackInterval(
          setInterval(async () => {
            if (ctx.isWorkflowStale()) {
              ctx.untrackInterval(poll);
              reject(new WorkflowStaleError());
              return;
            }
            try {
              // The wrapper keeps `jobAwaitingReview` in sync on every tick —
              // one mechanism for this loop and the other 18. `pending_review`
              // is IN-FLIGHT, so the loop keeps polling and the job completes
              // normally the moment a reviewer approves it.
              const job = await getJobStatusLeanForNode(jobId, nodeId);
              pollFailures = 0;

              if (job.status === "processing") {
                // Self-heal visibility: surface "Recovering" instead of a
                // silently stuck bar (node components pass data.jobRecovering
                // into <NodeJobProgress recovering>).
                updateRecoveringIfChanged(nodeId, job.recovering === true, updateNodeData);
                if (resolvedEstimate && resolvedEstimate > 0) {
                  const elapsed = Date.now() - pollStartTime;
                  const simulated = calculateProgress(elapsed, resolvedEstimate);
                  const real = job.progress ?? 0;
                  const next = Math.max(simulated, real);
                  updateProgressIfChanged(nodeId, next, updateNodeData);
                } else if (job.progress != null) {
                  updateProgressIfChanged(nodeId, job.progress, updateNodeData);
                }
              }

              if (job.status === "completed" || job.status === "failed") {
                if (shouldAbandonNode(nodeId, jobId)) {
                  // Run was discarded or replaced — the job still lands in My
                  // Library, but we must not write its result/error onto the
                  // canvas. Stop polling and resolve so the executor unwinds.
                  ctx.untrackInterval(poll);
                  resolve("");
                  return;
                }
              }

              if (job.status === "completed") {
                ctx.untrackInterval(poll);
                if (!completed(job, jobId, resolve)) {
                  const errMsg = opts.jsonLanding ? JSON_JOB_NO_RESULT : "No output URL returned from job";
                  updateNodeData(nodeId, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    // Defensive: this is a different failure than any prior
                    // safety-block, so a stale hint must not survive onto it.
                    errorHint: undefined,
                    errorDetail: undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobAwaitingReview: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failed", { label: localizeJobLabel(label) }), { description: errMsg });
                  reject(new Error(errMsg));
                }
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                landFailedJob(job, reject);
              }
            } catch (err) {
              pollFailures++;
              if (shouldStopPolling(err, pollFailures, { nodeId, jobId })) {
                ctx.untrackInterval(poll);
                if (shouldAbandonNode(nodeId, jobId)) {
                  // Run discarded/replaced — don't write a failure onto the
                  // canvas; the job still lands in My Library.
                  resolve("");
                  return;
                }
                // Final verification: the job may have completed while polling was failing
                try {
                  const finalJob = await getJobStatusLean(jobId);
                  // Re-check after the await: a discard/replace may have landed
                  // while this final status request was in flight. Never write a
                  // terminal result for a job the node no longer points at.
                  if (shouldAbandonNode(nodeId, jobId)) {
                    resolve("");
                    return;
                  }
                  if (finalJob.status === "completed") {
                    if (completed(finalJob, jobId, resolve)) {
                      return;
                    }
                  }
                  // The job failed while its status could not be read: that failure, not "gone".
                  if (finalJob.status === "failed") {
                    landFailedJob(finalJob, reject);
                    return;
                  }
                } catch { /* final check also failed */ }
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: jobGoneMessage(),
                  // Defence in depth beside the run-start reset: giving up is a
                  // different failure than any earlier policy block.
                  errorHint: undefined,
                  errorDetail: undefined,
                  currentJobId: undefined,
                  currentJobProgress: undefined,
                  jobAwaitingReview: undefined,
                  jobConnectionLost: undefined,
                });
                guardedToast.error(tx("nodeRun.failedToCheckStatus", { label: localizeJobLabel(label) }));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        // A user-fixable input problem (source too long / too large) is a WARNING,
        // not a system error: surface it in orange + keep the message on the node,
        // so "trim your clip and retry" reads as guidance rather than a crash.
        const code = (err as { code?: unknown })?.code;
        const isWarning = isInputWarningCode(code);
        // A REQUEST-gate policy block never creates a job, so there is no row
        // and no `jobs.error_hint` — the API rejects with 422 `job_blocked`.
        // Synthesize the SAME hint shape the result gate writes, so ONE overlay
        // renders both hook points. `err.code` is verified to survive on both
        // transports (packages/client/src/errors.ts, lib/api.ts's
        // `Object.assign(new Error(msg), { code })`), so no plumbing is needed.
        //
        // Deliberately NOT added to INPUT_WARNING_CODES: that set means "the
        // user can fix their input", it drives a SwitchX preflight, and it is
        // pinned by its route's own test. A policy block is a different thing.
        const isPolicyBlock = code === "job_blocked";
        const msg = err instanceof Error ? err.message : "Unknown error";
        // A refusal the editor answers with a dialog (credits, storage, the
        // subscription ask) shows no toast. A credits refusal — the one this
        // dialog newly takes — keeps the server's sentence on the node, so it
        // still says why once the dialog is closed; storage and the
        // subscription ask leave the node as they always did.
        const takenByDialog = checkStorageError(err, ctx);
        const creditsRefusal = takenByDialog && creditsShortfallOf(err) !== null;
        // A deployment's wallet that said why it declined: the node says it while the session
        // lasts (`walletRefusal`, never saved), and is otherwise left as every decline leaves it.
        const walletRefusal = walletRefusalOf(err);
        updateNodeData(nodeId, {
          executionStatus: "failed",
          currentJobId: undefined,
          currentJobProgress: undefined,
          jobAwaitingReview: undefined,
          // Written on EVERY arm, not just the policy one: a start failure that
          // carries no hint of its own must CLEAR the last run's, or the
          // overlay paints that block over this unrelated error.
          errorHint: isPolicyBlock
            ? { kind: "policy-block", policyId: "", reason: msg, hookPoint: "request" }
            : undefined,
          errorDetail: undefined,
          ...(isPolicyBlock || creditsRefusal
            ? { errorMessage: msg }
            : isWarning
              ? { errorMessage: msg, errorCode: code }
              : {}),
          ...(walletRefusal ? { walletRefusal } : {}),
        });
        if (!takenByDialog) {
          if (isPolicyBlock) {
            guardedToast.warning(tx("run.jobBlocked", { label: localizeJobLabel(label) }));
          } else if (isWarning) {
            guardedToast.warning(msg, ...walletOfferToastArgs(err));
          } else {
            guardedToast.error(tx("nodeRun.failedToStart", { label: localizeJobLabel(label) }), { description: msg, ...walletOfferToastOptions(err, msg) });
          }
        }
        reject(err);
      });
  });
}

/**
 * Self-contained image-job poller for in-component "refine" actions (the
 * reference-board refine bar: global / masked edits + re-roll).
 *
 * Unlike `pollJobWithNodeUpdate`, this does NOT need an `ExecutionContext` —
 * it owns a plain `setInterval` and writes directly to the workflow store. It
 * starts an image API call (image-to-image or reference-board generation),
 * polls to completion, and **prepends** a new version to `generatedResults`
 * with `activeResultIndex: 0`, exactly like the DAG completion path
 * (`handleJobCompleted` → `buildSingleResult`), so refined versions land in the
 * board's version strip identically.
 *
 * Resolves with the new image URL on success, or "" if it was abandoned;
 * rejects on failure (the node already shows the failed state via the store).
 */
export function pollImageRefineToNode(
  nodeId: string,
  apiCall: () => Promise<{ jobId: string }>,
  label: string,
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, { ...RUN_START_RESET });

  return new Promise<string>((resolve, reject) => {
    apiCall()
      .then(({ jobId }) => {
        guardedToast.info(tx("run.jobStarted", { label: localizeJobLabel(label) }), { description: tx("run.jobIdLine", { id: jobId }) });
        updateNodeData(nodeId, { currentJobId: jobId });

        let pollFailures = 0;

        const poll = setInterval(async () => {
          try {
            // Through the wrapper like every other node-owning loop: a refine
            // job is single-node + finalize-funnel, so it IS hold-eligible, and
            // without this a held refine spins with no explanation for hours
            // (`pending_review` matches none of the branches below).
            const job = await getJobStatusLeanForNode(jobId, nodeId);
            pollFailures = 0;

            if (job.status === "processing" && job.progress != null) {
              updateProgressIfChanged(nodeId, job.progress, updateNodeData);
              return;
            }

            if (job.status === "completed") {
              clearInterval(poll);
              const url = job.output_data?.imageUrl as string | undefined;
              if (!url) {
                const errMsg = "No output URL returned from job";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorHint: undefined,
                  errorDetail: undefined,
                  currentJobId: undefined,
                  currentJobProgress: undefined,
                  jobAwaitingReview: undefined,
                });
                guardedToast.error(tx("nodeRun.failed", { label: localizeJobLabel(label) }), { description: errMsg });
                reject(new Error(errMsg));
                return;
              }
              const existing =
                ((useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as
                  Record<string, unknown>)?.generatedResults as
                  readonly GeneratedResult[] | undefined) ?? [];
              // Carry the provider task id per-result (and node-level) so
              // grok task-chained ops can keep chaining off a refined result
              // (read under either of its names: lib/job-output-task.ts).
              const kieTaskId = outputTaskIdOf(job.output_data);
              updateNodeData(nodeId, {
                executionStatus: "completed",
                generatedImageUrl: url,
                generatedResults: [
                  buildSingleResult(url, jobId, kieTaskId ? { extraFields: { kieTaskId } } : undefined),
                  ...existing,
                ],
                activeResultIndex: 0,
                currentJobId: undefined,
                currentJobProgress: undefined,
                // An APPROVE goes pending_review -> completed with no
                // intervening tick, so this is the only place the hold flag
                // gets cleared on the happy path.
                jobAwaitingReview: undefined,
                ...(kieTaskId ? { kieTaskId } : {}),
              });
              guardedToast.success(tx("nodeRun.complete", { label: localizeJobLabel(label) }));
              resolve(url);
              return;
            }

            if (job.status === "failed") {
              clearInterval(poll);
              const errMsg = job.error_message ?? "Unknown error";
              // A step a deployment's wallet declined saying why: said while the session lasts (landFailedJob's rule).
              const walletRefusal = walletRefusalOfJobHint(job.error_hint);
              updateNodeData(nodeId, {
                executionStatus: "failed",
                errorMessage: errMsg,
                // A result-gate BLOCK or a reviewer REJECT arrives here with the
                // row's own hint; carrying it renders the policy overlay instead
                // of a generic red failure. `?? undefined` clears a stale one.
                errorHint: job.error_hint ?? undefined,
                errorDetail: job.error_detail ?? undefined,
                currentJobId: undefined,
                currentJobProgress: undefined,
                // A REJECTED hold is pending_review -> failed: the amber chrome
                // must not sit on top of the block explanation.
                jobAwaitingReview: undefined,
                ...(walletRefusal ? { walletRefusal } : {}),
              });
              guardedToast.error(tx("nodeRun.failed", { label: localizeJobLabel(label) }), { description: errMsg, ...walletOfferToastOptions({ errorHint: job.error_hint }, errMsg) });
              reject(failedJobError(errMsg, job));
            }
          } catch (err) {
            pollFailures++;
            if (shouldStopPolling(err, pollFailures, { nodeId, jobId })) {
              clearInterval(poll);
              // The node has moved on to another run: that run's card is not
              // this job's to fail.
              if (shouldAbandonNode(nodeId, jobId)) {
                resolve("");
                return;
              }
              updateNodeData(nodeId, {
                executionStatus: "failed",
                errorMessage: jobGoneMessage(),
                errorHint: undefined,
                errorDetail: undefined,
                currentJobId: undefined,
                currentJobProgress: undefined,
                jobAwaitingReview: undefined,
                jobConnectionLost: undefined,
              });
              guardedToast.error(tx("nodeRun.failedToCheckStatus", { label: localizeJobLabel(label) }));
              reject(err);
            }
          }
        }, 2000);
      })
      .catch((err) => {
        // Same branch as pollJobWithNodeUpdate: a REQUEST-gate block answers 422
        // `job_blocked` and creates no job row, so there is no `jobs.error_hint`
        // to read — synthesize the same shape, and warn rather than shouting a
        // red "Failed to start" at the user for OUR policy decision.
        const isPolicyBlock = (err as { code?: unknown })?.code === "job_blocked";
        const msg = err instanceof Error ? err.message : "Unknown error";
        // A deployment's wallet that said why it declined: said while the session lasts, never saved.
        const walletRefusal = walletRefusalOf(err);
        updateNodeData(nodeId, {
          executionStatus: "failed",
          // The message is written on BOTH arms: without it an ordinary start
          // failure leaves the card blank (or, worse, carrying the last run's).
          errorMessage: msg,
          errorHint: isPolicyBlock
            ? { kind: "policy-block", policyId: "", reason: msg, hookPoint: "request" }
            : undefined,
          errorDetail: undefined,
          currentJobId: undefined,
          currentJobProgress: undefined,
          jobAwaitingReview: undefined,
          ...(walletRefusal ? { walletRefusal } : {}),
        });
        if (isPolicyBlock) {
          guardedToast.warning(tx("run.jobBlocked", { label: localizeJobLabel(label) }));
        } else {
          guardedToast.error(tx("nodeRun.failedToStart", { label: localizeJobLabel(label) }), { description: msg, ...walletOfferToastOptions(err, msg) });
        }
        reject(err);
      });
  });
}
