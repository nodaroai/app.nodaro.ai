/**
 * Recover an image job a route holds (provider_kind "alternate-image-route",
 * lib/image-route.ts) whose worker died or left it to the recovery.
 *
 * The saved provider_task_id is the route's opaque task reference. Recovery
 * reads its status through the same plugin (`pollImage`) — never a re-start
 * and never the default provider, so a premature takeover costs a read, not a
 * second image. The cron reads once a tick; the worker's inline re-pick
 * (`pollToEnd`) reads on to the send's own budget:
 *   - done with a file → `finalizeJobWithMedia`, exactly as the worker
 *     delivers it (watermark, stored format, result gate), the route's
 *     reported cost as the job's provider cost;
 *   - failed / expired → the platform's own sentence (a content refusal its
 *     content-refusal sentence), failed and refunded;
 *   - running, done without a file, unreadable, or a read that throws → bump
 *     toward exhaustion, which fails the job and refunds it;
 *   - a claim whose reference was never saved, past a short grace (a start
 *     may still be in flight in a live worker) → failed and refunded with an
 *     alert: it can never progress, and a task it may have made is never
 *     sent again;
 *   - a process without the plugins loaded leaves the row alone (no bump).
 */
import { markJobFailed } from "../job-failure.js"
import { finalizeJobWithMedia, isFinalizeJobType, type FinalizeClaimant } from "../job-finalize.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { redactProviderDetail } from "../provider-error-detail.js"
import { getPluginServices, pluginServicesLoaded } from "../private-plugins/services-registry.js"
import type { PluginAlternateImagePoll } from "../private-plugins/types.js"
import { routedProviderUsed } from "../alternate-route-request.js"
import { isRouteContentRefusal } from "../routed-content-refusal.js"
import { refusalHintFor, safetyBlockOf, jobModelIdOf } from "../safety-block.js"
import { DrainAbortError, isWorkerDraining } from "../worker-drain.js"
import { sleep } from "../sleep.js"
import { foreignImageRouteStamp, imageRouteStampOf } from "../image-route-decision.js"
import {
  IMAGE_ROUTE_BUDGET_MS,
  IMAGE_ROUTE_MAX_READ_FAILURES,
  ROUTED_IMAGE_FAILURE_MESSAGE,
  imageRouteReadWaitMs,
  recordImageRouteEnd,
  routeReportedFigure,
  routedImageContentRefusal,
} from "../image-route.js"
import { imageRouteRunOf, imageRouteServiceOf, imageRouteTaskRefOf } from "../image-route-request.js"
import { bumpAttemptsOrExhaust } from "./bump-attempts.js"

/** How long a claim with no saved reference is given before it is failed: a live worker's start may still save it. */
export const IMAGE_ROUTE_CLAIM_GRACE_MS = 5 * 60_000

export interface ImageRouteJobRow {
  id: string
  provider_task_id: string | null
  reconcile_attempts: number
  job_type: string | null
  input_data: Record<string, unknown> | null
  provider_call_started_at?: string | null
}

function ageMs(stamp: string | null | undefined): number {
  const t = stamp ? Date.parse(stamp) : Number.NaN
  return Number.isFinite(t) ? Date.now() - t : Number.POSITIVE_INFINITY
}

async function failAndRefund(jobId: string, fields: Parameters<typeof markJobFailed>[1]): Promise<void> {
  const flipped = await markJobFailed(jobId, fields)
  if (flipped) await refundReservedCreditsForJob(jobId)
}

export async function reconcileImageRouteJob(
  row: ImageRouteJobRow,
  opts?: { claimant?: FinalizeClaimant; pollToEnd?: boolean },
): Promise<void> {
  // Only where the plugins are loaded can the task be read; elsewhere the row waits.
  if (!pluginServicesLoaded()) return
  const input = row.input_data ?? null
  // Another environment's decision: its own recovery reads it (environments share one job database).
  if (foreignImageRouteStamp(input)) return
  const service = imageRouteServiceOf(getPluginServices().alternateRoutes)
  const taskRef = imageRouteTaskRefOf(row.provider_task_id)
  if (!taskRef) {
    if (ageMs(row.provider_call_started_at) < IMAGE_ROUTE_CLAIM_GRACE_MS) return
    console.error(`[ALERT] job ${row.id}: claimed for an image route, but its task reference was never saved; failing and refunding it (possible orphan paid task).`)
    await failAndRefund(row.id, {
      error_message: ROUTED_IMAGE_FAILURE_MESSAGE,
      error_detail: "Image route run claimed, but its reference was never saved.",
      reconcile_last_error: "claimed_without_reference",
    })
    return
  }
  const stamp = imageRouteStampOf(input, row.id)
  const routeId = stamp?.routeId ?? imageRouteRunOf(input)?.routeId
  if (!service || !routeId) {
    await bumpAttemptsOrExhaust(row.id, new Error("image route not served in this process"))
    return
  }

  const deadline = Date.now() + (opts?.pollToEnd ? IMAGE_ROUTE_BUDGET_MS : 0)
  let readFailures = 0
  let polled: PluginAlternateImagePoll | undefined
  for (;;) {
    if (opts?.pollToEnd && isWorkerDraining()) throw new DrainAbortError()
    try {
      polled = await service.pollImage(routeId, taskRef)
      readFailures = 0
    } catch (err) {
      readFailures++
      console.warn(`[image-route] job ${row.id}: status read failed: ${redactProviderDetail(err instanceof Error ? err.message : String(err)) ?? "(no words)"}`)
      if (!opts?.pollToEnd || readFailures >= IMAGE_ROUTE_MAX_READ_FAILURES || Date.now() >= deadline) {
        await bumpAttemptsOrExhaust(row.id, new Error("image route status read failed"))
        return
      }
      await sleep(imageRouteReadWaitMs())
      continue
    }
    const ended = polled?.state === "failed" || polled?.state === "expired" || (polled?.state === "done" && typeof polled.resultUrl === "string" && polled.resultUrl.length > 0)
    if (ended) break
    if (!opts?.pollToEnd || Date.now() >= deadline) {
      await bumpAttemptsOrExhaust(row.id, new Error(`image route task still ${polled?.state ?? "unknown"}`))
      return
    }
    await sleep(imageRouteReadWaitMs())
  }

  const held = row.provider_task_id as string
  if (polled?.state === "failed" || polled?.state === "expired") {
    await recordImageRouteEnd(row.id, held, input, { state: "failed", at: Date.now(), routeId, taskRef })
    if (polled.state === "failed" && isRouteContentRefusal(polled)) {
      const err = routedImageContentRefusal(row.id, polled.message)
      const hint = refusalHintFor(safetyBlockOf(err, jobModelIdOf(input)), false, false, err.inputImageRefused, null, err.promptRefused, false)
      await failAndRefund(row.id, {
        error_message: err.message,
        error_detail: err.internalDetails,
        reconcile_last_error: "upstream_failed",
        ...(hint ? { error_hint: hint } : {}),
      })
      return
    }
    console.warn(`[image-route] job ${row.id}: task ${taskRef} ${polled.state}: ${redactProviderDetail(polled.message) ?? "(no words)"}`)
    await failAndRefund(row.id, {
      error_message: ROUTED_IMAGE_FAILURE_MESSAGE,
      error_detail: `Image route task ${polled.state}.`,
      reconcile_last_error: "upstream_failed",
    })
    return
  }
  if (!isFinalizeJobType(row.job_type)) {
    await bumpAttemptsOrExhaust(row.id, new Error(`unknown job_type for finalize: ${row.job_type ?? "null"}`))
    return
  }
  const done = polled as Extract<PluginAlternateImagePoll, { state: "done" }>
  const billedUsd = routeReportedFigure(done.providerCostUsd) ?? null
  await recordImageRouteEnd(row.id, held, input, { state: "done", at: Date.now(), routeId, taskRef, billedUsd })
  const providerMs = routeReportedFigure(done.providerMs)
  try {
    await finalizeJobWithMedia({
      jobId: row.id,
      jobType: row.job_type,
      result: {
        url: done.resultUrl,
        cost: billedUsd,
        providerUsed: routedProviderUsed(service, routeId),
        ...(providerMs !== undefined ? { providerMs } : {}),
      },
      claimant: opts?.claimant ?? "cron",
    })
  } catch (err) {
    await bumpAttemptsOrExhaust(row.id, err)
  }
}
