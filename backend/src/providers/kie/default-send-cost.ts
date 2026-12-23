import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { seedance25CostUsd, seedance25FlashCostUsd } from "./seedance-cost.js"
import { normalizeMinimaxH3Resolution, VIDEO_REF_VIDEO_DURATION_LIMITS } from "@nodaro/shared/models"
import { KIE_CREDIT_USD, KLING_45_PREVIEW_KIE_TENTHS_PER_SEC } from "./models.js"
import { MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS, MINIMAX_H3_FREE_INPUT_IMAGES, MINIMAX_H3_KIE_CREDITS_PER_SEC } from "./minimax-h3-request.js"
import { refVideoInputPartBilledSec, refVideoLadderBilledSec } from "../../lib/ref-video-ladder-seconds.js"
import { refVideoWorstCaseSecFor } from "../../lib/ref-video-worst-case.js"
import { museVideo2CostUsd } from "./muse-video-2.js"
import { ROUTE_ONLY_VIDEO_ENTRIES } from "@nodaro/render-rules"

/**
 * What the default provider bills for ONE send of a routable video model, from
 * the request body about to be sent (and what the runner knows beside it: the
 * measured lengths of its reference clips): THE figure both the runner records
 * as the job's provider cost and the default send's cost check
 * (lib/default-run-gate.ts) holds the customer's charge to, so the two can
 * never drift apart. USD; null when this send's cost cannot be told (a
 * model that bills reference seconds at its own rate): the check is then not
 * made for it. A Wan 3.0 reference clip whose seconds are not known is costed
 * at the most it can be ({@link wan3ReferenceSec}), as its run is held.
 *
 * A send that leaves its length to the model (`duration` 0 or below, "Auto")
 * is costed at the model's longest length, the length its order is priced at.
 *
 * One entry per model; a routable model without one is named in
 * {@link NO_DEFAULT_SEND_COST} with its reason
 * (`__tests__/default-send-cost.test.ts` holds the two lists to the routable
 * list). No new rates live here: each entry reads the rate its runner already
 * records the cost from.
 */
export type DefaultSendCost = (body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts) => number | null

/** What the runner knows of a send beside its body. */
export interface DefaultSendFacts {
  /** The measured length of each reference clip, in the order sent; a clip not measured is null. */
  readonly referenceVideoSec?: ReadonlyArray<number | null>
}

/**
 * Per-second rate (USD) of the Wan 3.0 family, by WIRE resolution tier. The
 * provider publishes credits per second — 8 / 16 / 32 for wan-3 and
 * 12.2 / 25.2 / 50.4 for wan-3-prime — at $0.005 a credit, and bills the
 * output's seconds plus every reference clip's. The runner reports it as the
 * job's provider cost; the customer's charge is the seeded
 * (duration × resolution) row, not this.
 */
export const WAN_3_RATE_USD_PER_SEC: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "wan-3": { "480P": 0.04, "720P": 0.08, "1080P": 0.16 },
  "wan-3-prime": { "480P": 0.061, "720P": 0.126, "1080P": 0.252 },
}

/** A Wan 3.0 render's cost: its tier's rate × the seconds billed; null for a tier with no rate. */
export function wan3CostUsd(model: string, wireResolution: string, billedSec: number): number | null {
  const rate = WAN_3_RATE_USD_PER_SEC[model]?.[wireResolution]
  return rate === undefined ? null : rate * billedSec
}

/**
 * A Wan 3.0 send's cost from its output seconds and its reference clips'
 * summed seconds (0 without any): the seconds billed are the ones the
 * customer's charge bills (`refVideoLadderBilledSec`: output + clips, rounded
 * up to a whole second, at most the input + output cap), so the recorded cost,
 * the default send's check and the charge count one length. THE Wan 3.0 cost:
 * the runner, the worker's measured re-pricing and the check all read it.
 */
export function wan3SendCostUsd(model: string, wireResolution: string, outputSec: number, referenceSec: number): number | null {
  const billedSec = referenceSec > 0 ? refVideoLadderBilledSec(model, outputSec, referenceSec) : outputSec
  return wan3CostUsd(model, wireResolution, billedSec)
}

/**
 * Per-second rate (USD) of HappyWan, by WIRE resolution tier, for the output
 * and for the reference clips. The provider publishes credits per second at
 * $0.005 a credit: 10 / 20 / 40 for happywan (its clips at the same rate) and
 * 13.6 / 28 / 56 / 102 (4K) for happywan-prime (its clips at 8.16 / 16.8 /
 * 33.6 / 62), and 118 for a Prime 4K HDR output (`outputHdr`, its clips at the
 * 4K rate). It bills the output's seconds plus the clips'. The runner reports
 * it as the job's provider cost; the customer's charge is the seeded rows, not this.
 */
export const HAPPYWAN_RATE_USD_PER_SEC: Readonly<Record<string, {
  readonly output: Readonly<Record<string, number>>
  readonly reference: Readonly<Record<string, number>>
  /** The output's rate on an HDR run, at the sizes HDR renders at. */
  readonly outputHdr?: Readonly<Record<string, number>>
}>> = {
  "happywan": {
    output: { "480P": 0.05, "720P": 0.1, "1080P": 0.2 },
    reference: { "480P": 0.05, "720P": 0.1, "1080P": 0.2 },
  },
  "happywan-prime": {
    output: { "480P": 0.068, "720P": 0.14, "1080P": 0.28, "4K": 0.51 },
    reference: { "480P": 0.0408, "720P": 0.084, "1080P": 0.168, "4K": 0.31 },
    outputHdr: { "4K": 0.59 },
  },
}

/**
 * A HappyWan send's cost: the output's seconds at the output rate plus the
 * reference clips' seconds as the charge bills them (`refVideoInputPartBilledSec`:
 * rounded up, at most the 45 s clip total) at the clips' rate. THE HappyWan
 * cost: the runner, the worker's measured re-pricing and the default send's
 * check all read it. Null for a tier with no rate (HDR included: a size with
 * no HDR rate has no HDR cost to name).
 */
export function happywanSendCostUsd(model: string, wireResolution: string, outputSec: number, referenceSec: number, dynamicRange?: unknown): number | null {
  const rates = HAPPYWAN_RATE_USD_PER_SEC[model]
  const hdr = typeof dynamicRange === "string" && dynamicRange.trim().toLowerCase() === "hdr"
  const output = hdr ? rates?.outputHdr?.[wireResolution] : rates?.output[wireResolution]
  const reference = rates?.reference[wireResolution]
  if (output === undefined || reference === undefined) return null
  return output * outputSec + reference * refVideoInputPartBilledSec(model, referenceSec)
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? n : undefined
}
const refCount = (body: Readonly<Record<string, unknown>>): number =>
  Array.isArray(body.reference_video_urls) ? body.reference_video_urls.length : Array.isArray(body.video_references) ? body.video_references.length : 0
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)

/** The longest length the model's catalog offers: what an Auto run is priced and costed at. */
export function longestVideoSec(provider: string): number | undefined {
  const durations = MODEL_CATALOG[provider]?.durations
  return durations && durations.length > 0 ? Math.max(...durations) : undefined
}

/** The output seconds a send bills: its length, or the model's longest for an Auto run; undefined when neither is known. */
export function sendOutputSec(provider: string, body: Readonly<Record<string, unknown>>): number | undefined {
  const d = num(body.duration)
  if (d === undefined) return undefined
  return d > 0 ? d : longestVideoSec(provider)
}

/** The summed reference seconds, when every clip sent was measured (0 with none); undefined otherwise. */
export function measuredReferenceSec(body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts): number | undefined {
  const n = refCount(body)
  if (n === 0) return 0
  const sec = facts.referenceVideoSec
  if (!sec || sec.length !== n || !sec.every((s) => typeof s === "number" && Number.isFinite(s) && s > 0)) return undefined
  return (sec as readonly number[]).reduce((a, b) => a + b, 0)
}

/**
 * The reference seconds a Wan 3.0 send is held, charged and costed at — the
 * reservation's own input rule: each clip sent at its measured length, a clip
 * not measured (or no measurement at all) at the longest the model takes
 * (`refVideoWorstCaseSecFor`, 15 s), the sum capped at the model's clip total
 * (`maxTotalSec`, 15 s). 0 with no clip. Never undefined, so no Wan 3.0 send
 * with clips goes unchecked: a clip of unknown length is checked at the most
 * it can cost, against the most the run is held at.
 */
export function wan3ReferenceSec(model: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts): number {
  return heldReferenceSec(model, body, facts)
}

/**
 * The reference seconds a send is costed at, for a model that bills its clips'
 * seconds (Wan 3.0, MiniMax H3, HappyWan): each clip at its measured length, a clip not
 * measured at the longest the model takes, the sum capped at the model's clip
 * total. 0 with no clip.
 */
export function heldReferenceSec(model: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts): number {
  const n = refCount(body)
  if (n === 0) return 0
  const worst = refVideoWorstCaseSecFor(model)
  const measured = facts.referenceVideoSec?.length === n ? facts.referenceVideoSec : undefined
  const perClip = Array.from({ length: n }, (_, i) => {
    const s = measured?.[i]
    return typeof s === "number" && Number.isFinite(s) && s > 0 ? s : worst
  })
  const sum = perClip.reduce((a, b) => a + b, 0)
  const cap = VIDEO_REF_VIDEO_DURATION_LIMITS[model]?.maxTotalSec
  return cap === undefined ? sum : Math.min(sum, cap)
}

const wan3 = (model: string): DefaultSendCost => (body, facts) => {
  const sec = sendOutputSec(model, body)
  const res = str(body.resolution)
  return sec === undefined || !res ? null : wan3SendCostUsd(model, res.toUpperCase(), sec, wan3ReferenceSec(model, body, facts))
}

const happywan = (model: string): DefaultSendCost => (body, facts) => {
  const sec = sendOutputSec(model, body)
  const res = str(body.resolution)
  return sec === undefined || !res ? null : happywanSendCostUsd(model, res.toUpperCase(), sec, heldReferenceSec(model, body, facts), body.dynamic_range)
}

/** The input images a MiniMax H3 send is billed for past the free ones (its reference images; a frame run sends none). */
export function minimaxH3ExtraImages(body: Readonly<Record<string, unknown>>): number {
  const images = Array.isArray(body.reference_image_urls) ? body.reference_image_urls.length : 0
  return Math.max(0, images - MINIMAX_H3_FREE_INPUT_IMAGES)
}

/**
 * A MiniMax H3 send's cost: its size's per-second rate (an unknown size renders
 * at 2K, as the adapter sends it) × the output's seconds plus its reference
 * clips' ({@link heldReferenceSec}: unknown ones at the most they can be), and
 * each input image past the free ones.
 */
const minimaxH3: DefaultSendCost = (body, facts) => {
  const sec = sendOutputSec("minimax-h3", body)
  if (sec === undefined) return null
  const size = normalizeMinimaxH3Resolution(str(body.resolution)) === "768P" ? "768P" : "2K"
  const kieCredits = MINIMAX_H3_KIE_CREDITS_PER_SEC[size] * (sec + heldReferenceSec("minimax-h3", body, facts))
    + MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS * minimaxH3ExtraImages(body)
  return kieCredits * KIE_CREDIT_USD
}

const seedance25: DefaultSendCost = (body) => {
  // A reference run bills its clips at the reference rate, priced on its own rows: not checked here.
  if (refCount(body) > 0) return null
  const sec = sendOutputSec("seedance-2-5", body)
  if (sec === undefined) return null
  return seedance25CostUsd({ resolution: str(body.resolution), draft: body.draft === true, hasVideoRef: false, outputSec: sec, inputSec: 0 })
}

const seedance25Flash: DefaultSendCost = (body) => {
  if (refCount(body) > 0) return null
  const sec = sendOutputSec("seedance-2-5-flash", body)
  if (sec === undefined) return null
  return seedance25FlashCostUsd({ resolution: str(body.resolution), hasVideoRef: false, outputSec: sec, inputSec: 0 })
}

/** Kling 4.5 Preview: its length at the size's rate (`KLING_45_PREVIEW_KIE_TENTHS_PER_SEC`), 480p or 1080p. */
export function kling45CostUsd(body: Readonly<Record<string, unknown>>): number {
  const tenthsPerSec = KLING_45_PREVIEW_KIE_TENTHS_PER_SEC[body.resolution === "480p" ? "480p" : "1080p"]
  return ((Number(body.duration) * tenthsPerSec) / 10) * KIE_CREDIT_USD
}

/** The models whose default send's cost is told here. */
export const DEFAULT_SEND_COST: Readonly<Record<string, DefaultSendCost>> = {
  "kling-4-5-preview": kling45CostUsd,
  "pixverse-v7": (body, facts) => {
    const seconds = sendOutputSec("pixverse-v7", body)
    const resolution = str(body.resolution) ?? str(body.quality)
    const rates: Record<string, number> = { "480p": 0.036, "720p": 0.071, "1080p": 0.142, "2k": 0.267 }
    const rate = resolution && rates[resolution]
    if (!rate || !seconds) return null
    return rate * (seconds + Math.ceil(heldReferenceSec("pixverse-v7", body, facts) - 1e-9))
  },
  "wan-3": wan3("wan-3"),
  "wan-3-prime": wan3("wan-3-prime"),
  "happywan": happywan("happywan"),
  "happywan-prime": happywan("happywan-prime"),
  "seedance-2-5": seedance25,
  "seedance-2-5-flash": seedance25Flash,
  "minimax-h3": minimaxH3,
  // References are not billed (KIE lists one output rate and no input rate):
  // the output's seconds alone, an automatic length at the longest clip.
  "muse-video-2": (body) => {
    const sec = sendOutputSec("muse-video-2", body)
    return sec === undefined ? null : museVideo2CostUsd(sec)
  },
}

/** Why a model served only by a route has no entry: it has no default send. */
export const NO_DEFAULT_SEND = "no default send: the model is served only by a route"

/** The routable models with no entry above, and why: their sends are checked against the saved routing only. */
export const NO_DEFAULT_SEND_COST: Readonly<Record<string, string>> = {
  "seedance-2": "no per-send cost function of its own yet (the job records the model entry's nominal figure)",
  "seedance-2-fast": "no per-send cost function of its own yet (the job records the model entry's nominal figure)",
  "seedance-2-mini": "no per-send cost function of its own yet (the job records the model entry's nominal figure)",
  "magi-2": "its cost is told from the delivered clip's seconds, not from the request body",
  "kling-4": "its cost depends on HDR and reference seconds the body alone does not settle; not wired yet",
  "kling-4-flash": "its cost depends on reference seconds the body alone does not settle; not wired yet",
  "gemini-omni-flash-1-2": "its cost follows a source clip's length the body does not carry; not wired yet",
  "grok-imagine-video-1.5": "no per-send cost function of its own yet",
  // Every video model served only by a route (`routeOnly`, decided 2026-12-21), derived from the
  // catalog's flag: it has no default send at all (lib/route-only-models.ts). The routable ones,
  // the models that generate: an Extend Video entry is its model's extend, never a routable model.
  ...Object.fromEntries(ROUTE_ONLY_VIDEO_ENTRIES.map((e) => [e.id, NO_DEFAULT_SEND])),
}

/** The default provider's cost of this send (USD), or null when it cannot be told (see {@link DefaultSendCost}). */
export function defaultSendCostUsd(provider: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts = {}): number | null {
  const fn = Object.hasOwn(DEFAULT_SEND_COST, provider) ? DEFAULT_SEND_COST[provider] : undefined
  if (!fn) return null
  try {
    const usd = fn(body, facts)
    return typeof usd === "number" && Number.isFinite(usd) && usd >= 0 ? usd : null
  } catch {
    return null
  }
}
