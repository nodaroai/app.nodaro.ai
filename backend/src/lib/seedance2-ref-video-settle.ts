import { billsReferenceVideoInputPart, billsReferenceVideoSeconds, geminiOmniBillsSourceClip, supportsAutoVideoDuration } from "@nodaro/shared/models"
import { isAutoVideoDuration } from "@nodaro/shared/model-catalog"
import { hasCredits } from "./config.js"
import { pricedRefVideoInput } from "./ref-video-probe.js"
import { videoHdrAddonBaseCredits } from "./video-hdr-addon.js"

/**
 * The BASE credits a Seedance 2 reference-video run actually billed, measured
 * from the clip the provider delivered — or `undefined` when there is nothing
 * to measure (no credits in this edition, another provider, neither a
 * reference video nor an Auto duration) or the measurement failed, in which case the caller commits the
 * reservation exactly as before (never under-bills).
 *
 * WHY: the reservation for such a run is a worst case. Seedance decides from
 * the prompt whether the run is a style run (renders the requested duration)
 * or an EDIT of the wired clip (renders the clip's own length, however long),
 * and the verdict is only known once the provider has spoken — so the reserve
 * holds the longer of the two and this measurement settles the difference.
 * Handed to `finalizeJobWithMedia` as `meteredBaseCredits` by every lane that
 * completes such a run: the i2v/t2v worker handlers (through
 * {@link measureSeedance2Settle}, which also returns the seconds), the voiced
 * lane and the reconcile cron's generic recovery.
 *
 * `refVideoDurationsSec` is the reservation's own probe of the reference
 * clips, carried on the job (`input_data` and the queue payload) by both
 * reservation lanes; the settlement reads it instead of probing again.
 *
 * Core shim over the ee helper (dynamic import, the credit-guard pattern):
 * community/business never load a billing module.
 */
export async function measureSeedance2RefVideoBaseCredits(args: Seedance2SettleArgs): Promise<number | undefined> {
  return (await measureSeedance2Settle(args)).baseCredits
}

/**
 * Whether a run of `provider` with an automatic length and no reference clip
 * is held at the model's longest clip and settled to the length it delivered
 * ({@link measureSeedance2Settle}): every model that takes an automatic length
 * (`supportsAutoVideoDuration`, the catalog's `autoDuration`) — an Auto run is
 * held at the longest clip (`pricedOutputDurationSec`), so each one settles on
 * its delivered seconds. The ONE test the settlement and the quotes'
 * `settles_to_actual` note read, so a quote warns exactly where the charge
 * settles (decided 2026-12-10; widened 2026-12-19 to a model whose reference
 * clips are free, Muse Video 2.0, which settles the same way with clips too).
 */
export function autoDurationRunSettles(provider: string | undefined): boolean {
  return provider !== undefined && supportsAutoVideoDuration(provider)
}

/**
 * The size an Auto run is charged at: the job's own, else the one its open hold
 * names. Every job queued now records its size; one queued before that names
 * none, and its hold is the only word on the size it was priced at. Undefined
 * (nothing held, no size on the hold, a read that failed): the model's default.
 */
async function heldSizeOf(args: Seedance2SettleArgs): Promise<string | undefined> {
  if (args.resolution !== undefined || !args.jobId) return args.resolution
  try {
    const { supabase } = await import("./supabase.js")
    const { data } = await supabase.from("usage_logs").select("action").eq("job_id", args.jobId).eq("status", "reserved").limit(1)
    return /:(\d+p|4k)$/.exec(String(data?.[0]?.action ?? ""))?.[1]
  } catch {
    return undefined
  }
}

/**
 * An Auto run settled on its delivered whole seconds alone (no reference
 * seconds): Seedance and HappyWan with nothing wired, and a model whose clips
 * are not billed (Muse Video 2.0) with or without them.
 */
async function settleAutoDuration(args: Seedance2SettleArgs, provider: string): Promise<Seedance2Settle> {
  try {
    const resolution = await heldSizeOf(args)
    const { seedance2AutoDurationMeasure, seedance2AutoDurationActualBaseCredits } = await import("../ee/billing/seedance2-ref-video-credits.js")
    const { outputSec, measuredSec } = await seedance2AutoDurationMeasure({ outputUrl: args.outputUrl })
    return await priceMeasured(
      { outputSec, inputSec: 0 },
      // The HDR add-on (HappyWan Prime at 4K) on the seconds delivered, as the clip's own row:
      // the hold was the longest clip's, so the settle would otherwise drop the add-on.
      async () => (await seedance2AutoDurationActualBaseCredits({ provider, resolution, outputUrl: args.outputUrl }, outputSec))
        + (await videoHdrAddonBaseCredits({ provider, duration: outputSec, resolution, dynamicRange: args.dynamicRange })),
      "auto-duration run",
      measuredSec,
    )
  } catch (err) {
    console.warn(`[billing] could not measure the delivered auto-duration run; committing the reservation:`, err)
    return NOT_MEASURED
  }
}

/** What a lane completing a Seedance run hands the settlement (see {@link measureSeedance2RefVideoBaseCredits}). */
export interface Seedance2SettleArgs {
  provider: string | undefined
  resolution: string | undefined
  outputUrl: string
  referenceVideoUrls: unknown
  refVideoDurationsSec?: unknown
  /** The run's character references (the job's `input_data.characterReferences`): a
   *  character's video subject seated among the reference videos is priced only where
   *  the model bills it as one (`pricedRefVideoInput`; not on Kling 4.0 or Flash, decided
   *  2026-11-14), so the settlement prices what the hold priced. Required so no lane can
   *  skip it. */
  characterReferences: unknown
  /** The REQUESTED duration. Only Auto (-1) matters here: with no reference
   *  video wired it is the one other run reserved at a worst case; with one,
   *  the hold was sized from the longest clip, and a delivered clip past it is
   *  charged at the hold and alerted. */
  duration?: unknown
  /** The run's DECLARED reference task type — the job's `input_data.referenceTaskType` (or its
   *  queued payload's), present only when one was declared. A declared `reference` with an
   *  Auto duration was held at the worst case, so it is charged what it delivered up to that
   *  hold, not capped at the edit's. Required so no lane can skip it. */
  referenceTaskType: unknown
  /** The run's dynamic range (the job's `input_data.dynamicRange`). An HDR run's
   *  add-on (Kling 4.0) is its own line on the output seconds: the measured
   *  base replaces the hold, so the add-on is added back to it here, never
   *  priced on the reference-video ladder and never refunded. Required so no
   *  lane can skip it. */
  dynamicRange: unknown
  /** The job being settled — named by the over-the-hold alert. */
  jobId?: string
}

/** One measurement of a delivered Seedance run — see {@link measureSeedance2Settle}. */
export interface Seedance2Settle {
  /** The BASE credits to commit in place of the reservation; undefined = commit the reservation. */
  baseCredits: number | undefined
  /** The seconds those credits were measured from: `outputSec` is the output seconds the
   *  provider bills — the delivered clip's length (what was rendered, never capped at a
   *  hold), except on a model whose charge reads the provider's own billed seconds
   *  (HappyWan, `billsReferenceVideoInputPart`: the requested length, or an automatic
   *  length's whole delivered seconds past a container's overhang), where it is those —
   *  and `inputSec` the reference clips as billed (0 without one). Undefined when nothing
   *  was measured; kept when only the pricing failed (`baseCredits` undefined: the
   *  reservation is committed). */
  seconds: { outputSec: number; inputSec: number } | undefined
  /** The delivered clip's length as measured, unrounded — what a length-following
   *  run records for the step after it (`finalizeJobWithMedia`'s
   *  `deliveredVideoSec`), so the clip is probed once. Absent when nothing was
   *  measured (and kept when only the pricing failed, like `seconds`). */
  deliveredSec?: number
}

const NOT_MEASURED: Seedance2Settle = { baseCredits: undefined, seconds: undefined }

/** `{ deliveredSec }` when the measurement carries one, else nothing (the shape stays today's). */
const deliveredOf = (measuredSec: unknown): { deliveredSec?: number } =>
  typeof measuredSec === "number" && Number.isFinite(measuredSec) && measuredSec > 0 ? { deliveredSec: measuredSec } : {}

const everyClipMeasured = (durationsSec: unknown): boolean =>
  Array.isArray(durationsSec) && durationsSec.length > 0
  && durationsSec.every((d) => typeof d === "number" && Number.isFinite(d) && d > 0)

/**
 * Price a measurement already taken. A pricing failure (a missing price row)
 * commits the reservation, as before, and keeps the seconds: the length is
 * known, so the run's provider cost can still be recorded.
 */
async function priceMeasured(
  seconds: { outputSec: number; inputSec: number },
  price: () => Promise<number>,
  run: string,
  measuredSec: unknown,
): Promise<Seedance2Settle> {
  const delivered = deliveredOf(measuredSec)
  try {
    return { baseCredits: await price(), seconds, ...delivered }
  } catch (err) {
    console.warn(`[billing] could not price the delivered Seedance ${run}; committing the reservation:`, err)
    return { baseCredits: undefined, seconds, ...delivered }
  }
}

/**
 * {@link measureSeedance2RefVideoBaseCredits}, with the seconds behind its
 * answer: ONE measurement of the delivered clip gives the credits the charge
 * commits and the seconds the worker records the run's provider cost from, so
 * the two can never read different lengths. Same gates, same fallback: nothing
 * measured (or a failed measurement) is neither credits nor seconds; a
 * measurement that cannot be priced keeps its seconds (see `priceMeasured`).
 */
export async function measureSeedance2Settle(args: Seedance2SettleArgs): Promise<Seedance2Settle> {
  if (!hasCredits()) return NOT_MEASURED
  const { provider } = args
  // The clips the hold was priced on, and the hold's own probe of them.
  const priced = pricedRefVideoInput({
    provider,
    referenceVideoUrls: args.referenceVideoUrls,
    characterReferences: args.characterReferences,
    durationsSec: Array.isArray(args.refVideoDurationsSec) ? (args.refVideoDurationsSec as unknown[]) : undefined,
  })
  const referenceVideoUrls = priced.referenceVideoUrls
  const refVideoDurationsSec = priced.referenceVideoUrls === args.referenceVideoUrls ? args.refVideoDurationsSec : priced.durationsSec
  // A model whose clips are not billed (Muse Video 2.0) settles only an Auto
  // run, on its delivered seconds, whatever is wired.
  if (!billsReferenceVideoSeconds(provider)) {
    return autoDurationRunSettles(provider) && isAutoVideoDuration(args.duration) ? settleAutoDuration(args, provider as string) : NOT_MEASURED
  }
  // Every model whose reference-video runs bill the clips' seconds (Seedance 2,
  // Kling 4.0, HappyWan) settles here; only Seedance and HappyWan have the
  // Auto-duration case below.
  // A Gemini Omni Video or Flash 1.2 edit is billed for its source clip, and the
  // hold is already that clip's price. Only a clip the hold could not read settles
  // on the clip delivered.
  if (geminiOmniBillsSourceClip(provider) && everyClipMeasured(refVideoDurationsSec)) return NOT_MEASURED
  const hasVideoRef = Array.isArray(referenceVideoUrls) && referenceVideoUrls.length > 0
  if (!hasVideoRef) {
    // AUTO duration, nothing wired: reserved at the model's longest clip, so
    // settle to the tier of the length the model actually chose (Seedance 2,
    // HappyWan).
    if (!autoDurationRunSettles(provider) || !isAutoVideoDuration(args.duration)) return NOT_MEASURED
    return settleAutoDuration(args, provider as string)
  }
  try {
    const { editBilledOnSourceClip, seedance2RefVideoActualSeconds, seedance2RefVideoActualBaseCredits } = await import("../ee/billing/seedance2-ref-video-credits.js")
    const run = {
      provider: provider as string,
      resolution: args.resolution ?? "720p",
      outputUrl: args.outputUrl,
      referenceVideoUrls,
      ...(Array.isArray(refVideoDurationsSec) ? { durationsSec: refVideoDurationsSec } : {}),
      requestedDuration: args.duration,
      referenceTaskType: args.referenceTaskType,
      ...(args.jobId ? { jobId: args.jobId } : {}),
    }
    const measured = await seedance2RefVideoActualSeconds(run)
    // HappyWan is billed the seconds its charge reads (decided 2026-12-09): an
    // automatic length's whole delivered seconds past a container's overhang,
    // never the clip rounded to the nearest second (a 6.4 s clip is billed 7).
    // An edit billed on its source clip is billed that clip's seconds, whatever it delivered (decided 2026-12-22).
    const outputSec = billsReferenceVideoInputPart(provider) || editBilledOnSourceClip(provider, args.referenceTaskType)
      ? measured.chargedOutputSec
      : measured.deliveredSec
    // The HDR add-on rides on the measured base at the requested seconds, which
    // a set length renders exactly (Kling 4.0, HappyWan Prime); an automatic
    // length (HappyWan Prime at 4K) at the seconds it delivered, as its clip.
    const hdrSec = isAutoVideoDuration(args.duration) ? outputSec : typeof args.duration === "number" || typeof args.duration === "string" ? args.duration : undefined
    return await priceMeasured(
      { outputSec, inputSec: measured.inputSec },
      async () => (await seedance2RefVideoActualBaseCredits(run, measured))
        + (await videoHdrAddonBaseCredits({ provider, duration: hdrSec, resolution: args.resolution, dynamicRange: args.dynamicRange })),
      "reference run",
      measured.measuredSec,
    )
  } catch (err) {
    console.warn(`[billing] could not measure the delivered Seedance reference run; committing the reservation:`, err)
    return NOT_MEASURED
  }
}
