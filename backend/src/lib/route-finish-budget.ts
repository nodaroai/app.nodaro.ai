/**
 * How long a 4K finish of a draft the alternate route made is waited for
 * (decided 2026-12-22) — a PURE leaf: no storage, no config, no ffmpeg
 * (`lib/__tests__/job-budget-leaf.test.ts`), so the route's read loop
 * (lib/alternate-route.ts `pollToResult`) and the job-budget registry
 * (lib/job-budget.ts, read by the workflow engine) share one number.
 *
 * A 4K finish renders far longer than the 20 minutes a routed run's read
 * otherwise gets per attempt (`ALTERNATE_ROUTE_BUDGET_MS`): a 4-second take
 * took 8.4 minutes on the route, and a 30-second take is expected to take
 * about an hour. Such a run cannot be finished once its worker stops reading:
 * its handler lays the draft's sound on the render again and stores the
 * 10-bit original beside a browser-safe preview, which the recovery does not
 * do (lib/routed-wait.ts). So its worker reads on for ONE window, counted from
 * the task's start (the route record's `at`), whichever attempt is reading —
 * a re-pick never starts the window again:
 *
 *   ROUTED_4K_FINISH_READ_MS (100 minutes)
 *     ≥ the longest a 4K finish of the longest take (30 seconds) is expected
 *       to run on the route, its slow cases included (about 95 minutes);
 *     ≥ the wait a 4K Seedance 2.5 render of the longest take gets on the
 *       default provider (`longRenderPollAttempts`: about 56 minutes);
 *     < the earliest moment the recovery can end a run whose task still runs:
 *       its staleness threshold for the route (30 minutes) plus `MAX_ATTEMPTS`
 *       − 1 ticks of its five-minute cadence (115 minutes), so the recovery
 *       never fails a run its worker still reads.
 *   All three pinned in `lib/__tests__/route-finish-budget.test.ts`.
 *
 * Every other routed run, a 1080p finish included, reads as it always did.
 */
import {
  SEEDANCE_DRAFT_FINALIZE_PROVIDER,
  seedanceDraftFinalizeResolutionOf,
  seedanceDraftFinalizeResolutionOfCreditId,
  type SeedanceDraftFinalizeSize,
} from "@nodaro/shared/model-catalog"
import { ALTERNATE_ROUTE_REF_PREFIX } from "./alternate-route-request.js"
import { DEFAULT_DOWNLOAD_MAX_MS, DEFAULT_FFMPEG_TIMEOUT_MS, FFPROBE_TIMEOUT_MS } from "../providers/video/ffmpeg-timeouts.js"

/** The one read window of a route-made draft's 4K finish, from its task's start (see the module doc). */
export const ROUTED_4K_FINISH_READ_MS = 100 * 60_000

/**
 * The size a queued finalize renders at (decided 2026-12-19): the size of the
 * id it was held under (`reservedCreditId`, a workflow run's stamp), else the
 * `targetResolution` the route queued for it — the route queues "4k" only
 * for a finish it held at 4K. Every finalize queued before the 4K finish
 * names neither and renders at 1080p, as it was held.
 */
export function seedanceDraftFinalizeQueuedResolution(payload: Readonly<Record<string, unknown>>): SeedanceDraftFinalizeSize {
  if (payload.provider !== SEEDANCE_DRAFT_FINALIZE_PROVIDER) return "1080p"
  if (typeof payload.reservedCreditId === "string") return seedanceDraftFinalizeResolutionOfCreditId(payload.reservedCreditId)
  return seedanceDraftFinalizeResolutionOf(payload.targetResolution)
}

/** What a routed run's stamp says of a finish: the id it was priced under and the draft task it finishes. */
export interface RoutedFinishStamp {
  readonly priceId?: unknown
  readonly draftRouteTaskRef?: unknown
}

/** Whether a routed run is a 4K finish of a draft the route made: its stamp names the draft's task and a 4K id. */
export function isRouted4kFinish(stamp: RoutedFinishStamp | null | undefined): boolean {
  return !!stamp &&
    typeof stamp.draftRouteTaskRef === "string" && stamp.draftRouteTaskRef.length > 0 &&
    seedanceDraftFinalizeResolutionOfCreditId(stamp.priceId) === "4k"
}

/**
 * When a routed read stops reading and leaves the run to its next attempt or
 * the recovery: for a route-made draft's 4K finish, the window above from the
 * task's start (`startedAt`, the route record's `at`; a missing, unreadable,
 * zero or negative, or future stamp counts from `now`); for every other run,
 * `defaultMs` from now,
 * as before.
 */
export function routedReadDeadline(
  stamp: RoutedFinishStamp | null | undefined,
  startedAt: unknown,
  now: number,
  defaultMs: number,
): number {
  if (!isRouted4kFinish(stamp)) return now + defaultMs
  const start = typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0 && startedAt <= now ? startedAt : now
  return start + ROUTED_4K_FINISH_READ_MS
}

/** The downloads after the render, at the default path's ceiling: the render, the draft whose sound is laid on it again, and its sound. */
export const ROUTED_FINISH_DOWNLOADS = 3

/** The ffmpeg runs after the render, at the default ceiling: the sound laid on again, the browser-safe preview, the watermark and the poster frame. */
export const ROUTED_FINISH_FFMPEG_RUNS = 4

/** The probes after the render, at their ceiling, counted generously: the render's, the draft's, the muxed file's and the stored file's. */
export const ROUTED_FINISH_PROBES = 4

/**
 * Video Upscale's declared budget (lib/job-budget.ts) for this payload: for a
 * 4K finish of a draft the route made (`provider` Seedance 2.5 HD, a draft
 * task the route holds, a 4K size by {@link seedanceDraftFinalizeQueuedResolution}),
 * the read window plus the steps after the render at their kill ceilings;
 * every other upscale declares none, so its ceilings stay exactly today's.
 * The payload is the queue's or a row's `input_data` (the route's body, or the
 * workflow run's payload with its stamp spread).
 */
export function videoUpscaleJobBudgetMs(data: unknown): number | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined
  const d = data as Record<string, unknown>
  if (d.provider !== SEEDANCE_DRAFT_FINALIZE_PROVIDER) return undefined
  if (typeof d.kieTaskId !== "string" || !d.kieTaskId.startsWith(ALTERNATE_ROUTE_REF_PREFIX)) return undefined
  if (seedanceDraftFinalizeQueuedResolution(d) !== "4k") return undefined
  return ROUTED_4K_FINISH_READ_MS
    + ROUTED_FINISH_DOWNLOADS * DEFAULT_DOWNLOAD_MAX_MS
    + ROUTED_FINISH_FFMPEG_RUNS * DEFAULT_FFMPEG_TIMEOUT_MS
    + ROUTED_FINISH_PROBES * FFPROBE_TIMEOUT_MS
}
