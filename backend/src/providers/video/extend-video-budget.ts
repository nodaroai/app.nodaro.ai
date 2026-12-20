/**
 * Extend Video's job budget (decided 2026-12-10) — a PURE leaf: no ffmpeg, no
 * storage, no config (`lib/__tests__/job-budget-leaf.test.ts`), so the
 * job-budget registry (read by the workflow engine) can reach it.
 *
 * Declared for a FOLLOWED tail recipe only (`extendResumesProviderTask`: every
 * Seedance 2.x extend, HappyWan's, HappyWan Prime's and Kling 4.0's), whose
 * render can outlast the 90-minute default on its own — Seedance 2.5 at 4K
 * renders for close to an hour — and which then stitches the source and the
 * new seconds. Every other Extend Video provider (Gemini Omni Flash 1.2,
 * PixVerse V6, Grok, VEO, Runway, LTX) declares none, so its ceilings and its
 * heartbeat are exactly today's.
 *
 * An upper bound summed from the kill ceilings of the run's steps, around the
 * render's own poll budget at the payload's provider, seconds and resolution:
 *  - the downloads at the default path's ceiling (`DEFAULT_DOWNLOAD_MAX_MS`):
 *    the source and the source's kept original for a 10-bit join (a source
 *    can be any length);
 *  - the short clips, fetched under the clip ceiling at the run's size
 *    (`ceilingMs`, `extendClipDownloadMaxMs`: 15 minutes, 22 at 4K): the
 *    extension and a chained MOV, each counted once;
 *  - the raw MOV's copy to storage, at its own bound
 *    (`EXTEND_RAW_MOV_COPY_MAX_MS`);
 *  - the ffmpeg runs, each at the default ceiling: the tail's cut, the last
 *    frame, a chained MOV's cut (two runs), the stitch's two boundary proxies
 *    and its two passes (which cover the 10-bit join's single encode, whose
 *    own ceiling is lower), the watermark pass and the poster frame;
 *  - the probes, each at its ceiling, counted generously: the source's (its
 *    size, its picture, its shape), a chained MOV's, the extension's, and the
 *    stitch's of both clips (their picture, overlay base and sound rate);
 *  - the render: its poll budget (`longRenderPollAttempts`, the waits
 *    `pollDelay` takes between polls, as the send polls it), twice for a model
 *    the send may resubmit once as an edit (the Seedance 2.x family,
 *    `isSeedance2Provider`).
 *
 * The payload is the queue's or a row's `input_data` (the route body, or the
 * workflow run's payload spread): `provider`, `duration`, `resolution`. A
 * payload that is not an object, or names no followed provider, declares none.
 */
import { canonicalVideoProvider, isSeedance2Provider } from "@nodaro/shared/models"
import { tailExtendResolution } from "@nodaro/shared/credits"
import { isTailRecipeProvider, tailRecipeSeconds, TAIL_RECIPES } from "../../lib/extend-recipe.js"
import { extendResumesProviderTask } from "../../lib/extend-sent-task.js"
import { longRenderPollAttempts } from "../kie/long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO, pollDelay } from "../kie/poll-delay.js"
import { DEFAULT_DOWNLOAD_MAX_MS, DEFAULT_FFMPEG_TIMEOUT_MS, extendClipDownloadMaxMs, FFPROBE_TIMEOUT_MS } from "./ffmpeg-timeouts.js"

/** The downloads a run takes at the default path's ceiling: the source and its 10-bit original (see the module doc). */
export const EXTEND_DOWNLOADS = 2

/** The short clips a run fetches under the clip ceiling: the extension and a chained MOV (see the module doc). */
export const EXTEND_CLIP_DOWNLOADS = 2

/**
 * The most the raw MOV's copy to storage takes (`uploadToR2`, a link copy).
 * Its fetch is one two-minute total over the response and the body the upload
 * streams from (`STORAGE_LINK_COPY_FETCH_MS`, `lib/storage-timeouts.ts`).
 * After it come two storage calls in a row: the upload's parts still in flight
 * (sent side by side), then its completing call (or, on a failure, its
 * abort). Each call takes at most 3 attempts of 10 s to connect and 120 s to
 * answer, with at most 20 s (the SDK's cap) between attempts: 7 min 10 s. So
 * 2 min + 2 × 7 min 10 s = 16 min 20 s, counted as 17 minutes (pinned against
 * the storage client's numbers in `extend-video-budget.test.ts`).
 */
export const EXTEND_RAW_MOV_COPY_MAX_MS = 17 * 60_000

/** The ffmpeg runs a run takes at the default ceiling (see the module doc). */
export const EXTEND_FFMPEG_RUNS = 10

/** The probes a run takes, at most (see the module doc). */
export const EXTEND_PROBES = 12

/** The time a KIE video task of `genModel` is polled for, from its poll budget: the waits before each poll. */
export function extendRenderPollMs(genModel: string, resolution: string, addedSec: number): number {
  const attempts = longRenderPollAttempts(genModel, { resolution, duration: addedSec }, MAX_POLL_ATTEMPTS_VIDEO)
  let ms = 0
  for (let attempt = 1; attempt <= attempts; attempt++) ms += pollDelay(attempt)
  return ms
}

/** Extend Video's declared budget for this payload (see the module doc), or undefined for a provider it does not cover. */
export function extendVideoJobBudgetMs(data: unknown): number | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined
  const d = data as { provider?: unknown; duration?: unknown; resolution?: unknown }
  if (!extendResumesProviderTask(d.provider)) return undefined
  const provider = canonicalVideoProvider(d.provider as string)
  if (typeof provider !== "string" || !isTailRecipeProvider(provider)) return undefined
  const genModel = TAIL_RECIPES[provider].genModel
  const resolution = tailExtendResolution(provider, d.resolution)
  const render = extendRenderPollMs(genModel, resolution, tailRecipeSeconds(provider, d.duration))
  const renders = isSeedance2Provider(genModel) ? 2 : 1
  return EXTEND_DOWNLOADS * DEFAULT_DOWNLOAD_MAX_MS
    + EXTEND_CLIP_DOWNLOADS * extendClipDownloadMaxMs(resolution)
    + EXTEND_RAW_MOV_COPY_MAX_MS
    + EXTEND_FFMPEG_RUNS * DEFAULT_FFMPEG_TIMEOUT_MS
    + EXTEND_PROBES * FFPROBE_TIMEOUT_MS
    + renders * render
}
