import { ALTERNATE_ROUTE_DRAFT_MESSAGE, ALTERNATE_ROUTE_REF_PREFIX } from "../../lib/alternate-route-request.js"
import { SEEDANCE_DRAFT_FINALIZE_PROVIDER, SEEDANCE_DRAFT_FINALIZE_RESOLUTION } from "@nodaro/shared/model-catalog"
import type { ReconcileOpts } from "../provider.interface.js"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { KieError, runKieTask, type ProgressCallback } from "./client.js"
import type { KieSendCheck } from "./content-check-fields.js"
import { seedance25OutputFormat } from "./video.js"
import { seedanceDraftFinalizeCostUsd } from "./seedance-cost.js"
import { kieRecordedCost } from "./billed-cost.js"
import type { ProviderCostBasis } from "../../lib/job-cost-basis.js"

/**
 * Seedance 2.5 Draft finalize on KIE: a SEPARATE market task that re-renders a
 * draft (made with `input.draft: true` on `bytedance/seedance-2-5`) as the same
 * take at 1080p. Nothing creative is re-sent — the task names the draft and
 * nothing else; seed, prompt, references, duration and audio are the draft's.
 *
 * Wire contract (paid probes, 2026-10-12):
 *  - only `1080p` is accepted;
 *  - `output_format` is REQUIRED in practice although the doc marks it optional
 *    (omitting it answers `500 "This field is required"`);
 *  - polls on the standard `/api/v1/jobs/recordInfo`.
 */
export const SEEDANCE_DRAFT_FINALIZE_KIE_MODEL = "bytedance/seedance-2-5-draft"

/** The user-facing message for a draft KIE no longer knows (expired or unknown). */
export const SEEDANCE_DRAFT_UNAVAILABLE_MESSAGE =
  "This Seedance draft can no longer be finalized — drafts are kept for about 7 days. Make a new draft and finalize it."

export function buildSeedanceDraftFinalizeInput(draftTaskId: string, opts: { nsfwChecker?: boolean } = {}): Record<string, unknown> {
  return {
    draft_task_id: draftTaskId,
    resolution: SEEDANCE_DRAFT_FINALIZE_RESOLUTION,
    output_format: seedance25OutputFormat(),
    // The draft's own filter choice: only sent when the draft asked for it, so
    // a finalize of any other draft is byte-identical.
    ...(opts.nsfwChecker === true ? { nsfw_checker: true } : {}),
  }
}

// KIE's words for a draft it cannot use. Its exact expired-draft wording is
// unverified, so this matches only text that names the draft reference, an
// expiry OF THE DRAFT (an expired token / key / signature is a credentials
// problem, not the draft) or a missing task — never a bare "draft", a bare
// "expired" or a generic failure, which
// stay on the normal retry / refund path. (A bogus id answered a generic
// "This field is required" in the probe; that is deliberately NOT matched —
// it does not say which field.)
const DRAFT_UNAVAILABLE_RE = /draft_task_id|\bdraft\b[^.]{0,40}\bexpired?\b|\bexpired?\b[^.]{0,40}\bdraft\b|\b(?:draft|task)\s+(?:id\s+)?(?:does\s+not\s+exist|not\s+(?:found|exist))\b/i

/** True when a KIE error says the draft itself is unusable (expired / unknown). */
export function isSeedanceDraftUnavailableError(err: unknown): boolean {
  if (!(err instanceof KieError)) return false
  if (err.contentPolicy) return false
  return DRAFT_UNAVAILABLE_RE.test(err.internalDetails)
}

/** A finalize renders a draft task of the job's own: the draft's request was checked when it was sent (the content check's request hook). */
const SEEDANCE_DRAFT_FINALIZE_SEND: KieSendCheck = { exempt: "renders a draft task of the job's own: no text, picture or video is sent" }

/**
 * Run the finalize task for `draftTaskId` and return the 1080p clip. An expired
 * or unknown draft fails DETERMINISTICALLY (no queue retry — the same id fails
 * the same way) with {@link SEEDANCE_DRAFT_UNAVAILABLE_MESSAGE}.
 *
 * `billing` — the seconds the finalize's charge bills and whether the draft had
 * a reference video — makes it also return `cost`, what KIE bills for the
 * render (`seedanceDraftFinalizeCostUsd`), recorded as the job's provider
 * cost. Without it there is no `cost` key. The request is the same either way.
 */
export async function runSeedanceDraftFinalize(
  draftTaskId: string,
  opts: {
    onProgress?: ProgressCallback
    reconcile?: ReconcileOpts
    billing?: { billedSec: number; hasRefVideo: boolean }
    /** The node's filter choice, carried from the draft: the finalize must not drop it. */
    nsfwChecker?: boolean
  } = {},
): Promise<{ url: string; kieTaskId?: string; providerMs?: number; cost?: number; costBasis?: ProviderCostBasis }> {
  // A draft the alternate route made holds the route's own reference
  // (`alt:<ref>`, lib/alternate-route-request.ts), never a task of this
  // upstream: it is never sent here, where it would be read as one.
  if (draftTaskId.startsWith(ALTERNATE_ROUTE_REF_PREFIX)) {
    throw new DeterministicJobError(ALTERNATE_ROUTE_DRAFT_MESSAGE)
  }
  try {
    const r = await runKieTask(
      SEEDANCE_DRAFT_FINALIZE_KIE_MODEL,
      buildSeedanceDraftFinalizeInput(draftTaskId, { nsfwChecker: opts.nsfwChecker }),
      SEEDANCE_DRAFT_FINALIZE_SEND,
      undefined,
      opts.onProgress,
      {
        ...opts.reconcile,
        modelKey: SEEDANCE_DRAFT_FINALIZE_PROVIDER,
        dimensions: { resolution: SEEDANCE_DRAFT_FINALIZE_RESOLUTION },
      },
    )
    const url = r.resultJson.resultUrls?.[0] ?? r.resultJson.videoUrl
    if (!url) throw new Error("Seedance draft finalize succeeded but returned no video URL")
    return {
      url,
      kieTaskId: r.taskId,
      providerMs: r.providerMs,
      // The task's bill when its record states it, else the render's figure from its seconds.
      ...(opts.billing ? kieRecordedCost(r.rawRecordInfo, seedanceDraftFinalizeCostUsd(opts.billing.billedSec, opts.billing.hasRefVideo), "formula") : {}),
    }
  } catch (err) {
    if (isSeedanceDraftUnavailableError(err)) {
      throw new DeterministicJobError(SEEDANCE_DRAFT_UNAVAILABLE_MESSAGE, { cause: err })
    }
    throw err
  }
}
