// @registry-enumerates walks STATIC_CREDIT_COSTS' ids for the price bands; reads one use-case unit's input schema (usecaseInputSchemaOf)
import {
  IMAGE_GEN_PROVIDERS,
  IMAGE_TO_VIDEO_PROVIDERS,
  TEXT_TO_VIDEO_PROVIDERS,
  VIDEO_GEN_PROVIDERS,
  LIP_SYNC_PROVIDERS,
  lipSyncResolutions,
  VOICE_CHANGER_MODEL_IDS,
  GVP_SUPPORTED_PROVIDERS,
  SEEDANCE_2_PROVIDERS,
  isEditVideoProProvider,
  MUSIC_PROVIDERS,
  TRANSCRIBE_PROVIDERS,
  MODIFY_IMAGE_PROVIDERS,
  UPSCALE_IMAGE_PROVIDERS,
  TTS_PROVIDERS,
  DIALOGUE_PROVIDERS,
  TTS_OUTPUT_FORMATS,
  TEXT_TO_AUDIO_PROVIDERS,
  hasContiguousSegmentDurations,
  isMinimaxH3Provider,
  getDialogueCapabilities,
  getMaxTtsChars,
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_SEPARATION_ID,
  SEED_AUDIO_V2A_ID,
  SEED_AUDIO_OUTPUT_FORMATS,
  VIDEO_SFX_PROVIDERS,
  AUDIO_SEPARATION_PROVIDERS,
  DUBBING_PROVIDERS,
} from "@nodaro/shared/models"
import { VIDEO_ANALYSIS_TIER_ORDER, llmTierCreditIds } from "@nodaro/shared/llm-models"
import { REFERENCE_BOARD_PROVIDERS } from "@nodaro/shared/entities"
import {
  AUDIO_ISOLATION_MAX_UNITS,
  AUDIO_ISOLATION_RATE_ID,
  VOICE_CHANGER_MAX_UNITS,
  VOICE_CHANGER_RATE_ID,
  isSpeechLengthPriceId,
  MOTION_TRANSFER_FLOOR_IDS,
  MOTION_TRANSFER_MAX_SEC,
  MOTION_TRANSFER_MIN_SEC,
  MOTION_TRANSFER_RATE_IDS,
  MOTION_TRANSFER_SECOND_RATES,
  SPEECH_FLOOR_UNITS,
  speechPriceUnits,
  speechRowUnits,
  speechUnitCreditId,
  VIDEO_OVERLAY_PRICING,
  videoOverlayVideoUnits,
  NEMOTRON_TRANSCRIBE_ID,
  NEMOTRON_TRANSCRIBE_PRICING,
  nemotronTranscribeBaseCredits,
  nemotronTranscribeCreditId,
  ADD_CAPTIONS_KINETIC_CREDIT_ID,
  addCaptionsNemotronMinutesId,
} from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY } from "@nodaro/shared/nodes"
import { OVERLAY_PLATFORM_IDS, VIDEO_DEPTH_PROVIDERS } from "@nodaro/shared/media"
import { EDIT_PLAN_MODES, EDIT_PLAN_TIERS, EDIT_PLAN_MAX_MINUTES, editPlanFlatCreditId, editPlanRateCreditId, editPlanMinutesBaseCredits } from "@nodaro/shared/edl"
import { VIDEO_OVERLAY_OUTPUT_ASPECTS, VIDEO_OVERLAY_FITS, VIDEO_OVERLAY_LAYOUT_IDS } from "@nodaro/shared/video"
import type { OutputType } from "@nodaro/shared/apps"
import { nodeSupportsPromptAffixes } from "@nodaro/prompts/prompt-fields"
import { SCRAPER_ACTOR_LABELS, type ScraperActorId } from "@nodaro/shared/social"
import { SPEAKER_FRAMES_CREDIT_ID, gvpRendersResolutionAsNamed, isUseCaseNodeType, usecaseFeeCreditId } from "@nodaro/render-rules"
import { STATIC_CREDIT_COSTS, meteredLlmDefaultKeyOfType, meteredLlmOptionKeyOfType } from "../ee/billing/credits.js"
import { parseMeteredLlmId } from "../ee/billing/metered-llm-id.js"
import { FIXED_ROW_CREDIT_IDS } from "./fixed-row-credit-ids.js"
import { quoteBaseCredits } from "./credit-base-cost.js"
import { hasCredits, speechLengthPricingEnabled } from "./config.js"
import type { ChargedPrices, LlmKeyQuote } from "./pricing/charged-prices.js"
import type { UnitDescriptor } from "../nodes/kit.js"
import { UNIT_NODE_DESCRIPTORS } from "./unit-descriptors.js"
import { placeAfter, registryCategoryOf } from "./unit-compose.js"
import { usecaseInputSchemaOf } from "./use-case/bodies.js"
import { NODE_HANDLES } from "./mcp/generated/node-handles.js"

// ===========================================================================
// Credit bands — DERIVED from the price table, never hand-typed
// ===========================================================================
//
// `creditCost` on a descriptor is the discovery contract: it is what
// `GET /v1/nodes` serves and what `backend/skills/nodes/*.md` prints as
// "**Credit cost:**" for every MCP agent. It is NOT what bills — the route's
// `creditGuard` and the orchestrator's payload-builder resolve a specific
// identifier and price it against `model_pricing` (falling back to
// `STATIC_CREDIT_COSTS`).
//
// Hand-written bands therefore fail SILENTLY: nothing breaks, the number is
// just a lie. Most of them were, before this file started deriving them — the
// 2026-07-30 ×10 credit re-denomination swept `STATIC_CREDIT_COSTS`,
// `model_pricing` and `MODEL_CATALOG`, and left every literal here at a tenth
// of the real price for over a month.
//
// So a band is now stated ONCE, as the set of identifiers the node can
// actually reserve on, and the min/max is read off the price table at module
// load. Add a model to a provider enum, reprice a bucket, add a tier composite
// — the advertised band follows with no edit here. `CREDIT_BAND_SOURCES` is
// exported so `__tests__/node-registry-credit-bands.test.ts` can prove every
// declared band is the derivation and every named id is really priced.

/** Text to Speech's advertised models: the route's ids that are catalog models. */
const TTS_CATALOG_PROVIDERS: string[] = TTS_PROVIDERS.filter((id) => MODEL_CATALOG[id] !== undefined)

/** Snapshot of the price table's keys, for the prefix scans below. */
const STATIC_CREDIT_IDS = Object.keys(STATIC_CREDIT_COSTS)

/**
 * The bare id `base` (when it is priced) plus every composite under it
 * (`base:*`) — i.e. "this provider/feature's whole priced family".
 *
 * The colon is required, so `familyIds("grok")` does not swallow `grok-2` and
 * `familyIds("voice-changer")` does not swallow `voice-changer-pro`.
 */
function familyIds(...bases: string[]): string[] {
  const out: string[] = []
  for (const base of bases) {
    if (typeof STATIC_CREDIT_COSTS[base] === "number") out.push(base)
    const prefix = `${base}:`
    for (const id of STATIC_CREDIT_IDS) if (id.startsWith(prefix) && !MANY_SECOND_RATE_ROW.test(id)) out.push(id)
  }
  return [...new Set(out)]
}

/**
 * A row that is the price of thousands of seconds (Seedance 2.6's exact
 * per-second rates, stored as the price of 2,000 seconds, decided 2026-12-21)
 * is what a run's billed seconds are multiplied by, never a run's price: no
 * band reads it.
 */
const MANY_SECOND_RATE_ROW = /:per-\d{4,}s$/

/** Every priced id matching a shape — for families whose members are generated
 *  (one row per engine × resolution × bucket) rather than named. */
function idsMatching(pattern: RegExp): string[] {
  return STATIC_CREDIT_IDS.filter((id) => pattern.test(id))
}

/**
 * Motion Transfer's rows (decided 2026-11-18): every model and size is charged
 * per second of its driving video at its four-second rate row, and Wan Animate
 * never below its flat row for the size (`MOTION_TRANSFER_SECOND_RATES`). The
 * rate rows and the floor rows are what a run reserves on.
 */
function motionTransferIds(): string[] {
  return [...new Set([...MOTION_TRANSFER_RATE_IDS, ...MOTION_TRANSFER_FLOOR_IDS])]
}

/**
 * Motion Transfer's band: the cheapest run (the shortest video, 3 s, on the
 * cheapest model and size, never below its floor) to the priciest (the
 * longest, 30 s). A rate row alone prices four seconds, no run.
 */
function motionTransferBand(credits: (id: string, units?: number) => number | undefined): readonly [number, number] | undefined {
  let low = Infinity
  let high = 0
  for (const rate of Object.values(MOTION_TRANSFER_SECOND_RATES)) {
    const floor = rate.floorId === undefined ? 0 : (credits(rate.floorId) ?? 0)
    const shortest = credits(rate.rateId, MOTION_TRANSFER_MIN_SEC / rate.rateSeconds)
    const longest = credits(rate.rateId, MOTION_TRANSFER_MAX_SEC / rate.rateSeconds)
    if (shortest === undefined || longest === undefined) return undefined
    low = Math.min(low, Math.max(shortest, floor))
    high = Math.max(high, Math.max(longest, floor))
  }
  return Number.isFinite(low) ? [low, high] : undefined
}

/** Retake bills `ltx-2.3-pro-retake:per-second × retakeDuration`. 2s is the
 *  model's hard minimum (`routes/video-retake.ts` Zod); 10s is the longest
 *  window the public doc works through, NOT a cap — a longer window scales
 *  linearly past the advertised ceiling. */
const RETAKE_PER_SECOND_ID = "ltx-2.3-pro-retake:per-second"
const RETAKE_BAND_SECONDS = [2, 10] as const

/** How a node's advertised band is derived from the price table. */
export interface CreditBandSource {
  /** The `STATIC_CREDIT_COSTS` ids this node can reserve on. */
  ids: readonly string[]
  /**
   * Units to multiply the cheapest/priciest row by, when the row is a RATE
   * rather than a whole charge. Only video-retake needs one (a per-second
   * row); everything else leaves it at the implicit `[1, 1]`.
   */
  span?: readonly [number, number]
  /**
   * A band `ids × span` cannot express — a rate row whose unit count differs
   * per model (speech: 8 units up to each model's own cap). Consulted first
   * with the price lookup in force (the static table at module load, the
   * charged table for `GET /v1/nodes`); undefined falls through to `ids`.
   */
  band?: (credits: (id: string, units?: number) => number | undefined) => readonly [low: number, high: number] | undefined
  /** Why this id set, when the answer is not "the node's provider enum". */
  note?: string
}

/**
 * Node type → the identifiers its price comes from.
 *
 * A node absent from this table keeps whatever `creditCost` its descriptor
 * declares; the guard test fails the build if that is a hand-typed BAND (a
 * `"min-max"` string), and fails it if a hand-typed NUMBER disagrees with the
 * node-type row the enrichment pass would have supplied. The renders
 * (`apply-edl`, `speaker-view`) are the deliberate non-numeric strings
 * (`"per-minute"`) — they are priced per minute of rendered output, so there
 * is no band to state.
 */
export const CREDIT_BAND_SOURCES: Readonly<Record<string, CreditBandSource>> = {
  // ── Image ──
  "generate-image": { ids: familyIds(...IMAGE_GEN_PROVIDERS) },
  "modify-image": { ids: familyIds(...MODIFY_IMAGE_PROVIDERS) },
  "upscale-image": { ids: familyIds(...UPSCALE_IMAGE_PROVIDERS) },
  "remove-background": { ids: [FIXED_ROW_CREDIT_IDS["remove-background"]] },
  "generate-mask": { ids: familyIds("generate-mask") },
  "video-mask": { ids: idsMatching(/^sam-3(?:\.1)?-video:\d+s$/) },
  "reference-board": {
    // A board is a still image: a GPT Image 2.6 GIF or SVG row is not one it is charged.
    ids: familyIds(...REFERENCE_BOARD_PROVIDERS).filter((id) => !/:(gif|svg)-/.test(id)),
    note: "Pass-through: reserves under the chosen IMAGE provider's own row (routes/reference-board.ts), with no pricing row of its own.",
  },
  "reference-sheet": {
    ids: familyIds("reference-sheet"),
    note: "The flat assembly fee only (still vs motion). Panels the entity is missing are generated and priced by the entity's image provider on top.",
  },
  // ── Video ──
  "image-to-video": { ids: familyIds(...IMAGE_TO_VIDEO_PROVIDERS) },
  "text-to-video": { ids: familyIds(...TEXT_TO_VIDEO_PROVIDERS) },
  "generate-video": {
    ids: familyIds(...VIDEO_GEN_PROVIDERS),
    note: "Inherits the i2v/t2v span — payload-builder routes to the same worker handlers and the same rows based on mode.",
  },
  "video-sfx": {
    ids: familyIds("replicate-mmaudio", SEED_AUDIO_V2A_ID),
    note: "One row per clip length on each engine: MMAudio's bucketed rows, Seed Audio 1.5's per second of the video (`seed-audio-1-5-v2a:<n>s`, 4-360 s).",
  },
  "video-depth": {
    ids: familyIds(...VIDEO_DEPTH_PROVIDERS),
    note: "One row per whole second of the input clip per provider (`<provider>:<n>s`: 1–300 s on video-depth-anything, 1–80 s on depth-anything-frames; each bare id is the provider's longest clip) — the clip is measured before anything is reserved.",
  },
  "video-retake": { ids: [RETAKE_PER_SECOND_ID], span: RETAKE_BAND_SECONDS },
  "speech-to-video": { ids: familyIds("speech-to-video") },
  "motion-transfer": { ids: motionTransferIds(), band: motionTransferBand },
  "ai-avatar": {
    ids: idsMatching(/^heygen-avatar-[^:]+:/),
    note: "One reserve-hold row per engine × resolution × duration bucket; the shape (not a fixed engine list) so a new HeyGen avatar engine joins the band on its own.",
  },
  "cinematic-avatar": { ids: familyIds("cinematic-avatar") },
  "face-swap": { ids: familyIds("roop-face-swap") },
  // ── Audio ──
  "text-to-speech": {
    // The `<model>:per-100-chars` rows are a RATE (one started 100 characters,
    // read only while SPEECH_LENGTH_PRICING_ENABLED is on), not a whole charge:
    // folding them into `ids` would advertise "2-30" for a run that is never
    // below 16. With the flag off the band is the flat per-request rows (what a
    // run then costs); with it on, `band` states the length rule's own range —
    // the cheapest model's floor up to the priciest model's cap.
    ids: familyIds(...TTS_PROVIDERS).filter((id) => !isSpeechLengthPriceId(id)),
    band: speechLengthBand(TTS_CATALOG_PROVIDERS, getMaxTtsChars),
    note: "Reserves on the model's own row, not a node-type row (the legacy `elevenlabs` alias prices as turbo).",
  },
  "text-to-audio": {
    ids: familyIds(...TEXT_TO_AUDIO_PROVIDERS),
    note: "Priced per whole second of audio asked for (`elevenlabs-sfx:<n>s`, 1–30 s, rounded up); a request with no duration is billed as 5 s.",
  },
  "text-to-dialogue": {
    // Seed Audio 1.5 (one prompt for the scene) holds its 60-second row and is charged per second delivered.
    ids: [...DIALOGUE_PROVIDERS, ...familyIds(SEED_AUDIO_DIALOGUE_ID)],
    band: speechLengthBand(DIALOGUE_PROVIDERS, (model) => getDialogueCapabilities(model).maxChars, familyIds(SEED_AUDIO_DIALOGUE_ID)),
    note: "Reserves on the dialogue model's row (elevenlabs-dialogue, …) — never the node-type row. Flat per request with length pricing off; by length (its :per-100-chars row) with it on.",
  },
  "audio-separation": {
    ids: familyIds("audio-separation", SEED_AUDIO_SEPARATION_ID),
    note: "Demucs: a flat row per quality. Seed Audio 1.5: per started 10 seconds of every returned track, added up (`seed-audio-1-5-separation:<n>s`), held at three tracks of the measured audio.",
  },
  // One fixed row each (`fixed-row-credit-ids.ts`): never the node-type alias
  // row, which nothing charges.
  // Per started ten seconds of the audio (decided 2026-11-18): 1 to the 30-minute cap's 180 units.
  "audio-isolation": {
    ids: [AUDIO_ISOLATION_RATE_ID],
    span: [1, AUDIO_ISOLATION_MAX_UNITS],
    note: "Per started 10 seconds of the audio, up to 30 minutes: a run reserves the `elevenlabs-isolation:per-10s` row × its units.",
  },
  "forced-alignment": { ids: [FIXED_ROW_CREDIT_IDS["forced-alignment"]] },
  "audio-fx": { ids: familyIds("audio-fx") },
  "pitch-tempo": {
    ids: familyIds("pitch-tempo"),
    span: [1, 30],
    note: "Per started minute of the input, 1–30: a run reserves `pitch-tempo:<N>m`, priced as the `pitch-tempo` rate row × N.",
  },
  // Per started ten seconds of the audio it revoices (decided 2026-11-22): 1 to the 5-minute cap's 30 units.
  "voice-changer": {
    ids: [VOICE_CHANGER_RATE_ID],
    span: [1, VOICE_CHANGER_MAX_UNITS],
    note: "Per started 10 seconds of the audio (a video's sound), up to 5 minutes: a run reserves the `elevenlabs-voice-changer:per-10s` row × its units.",
  },
  "suno-voice": { ids: familyIds("suno-voice-create") },
  // ── Text / analysis ──
  "llm-chat": { ids: familyIds("llm-chat") },
  "generate-script": { ids: familyIds("generate-script") },
  "image-critic": { ids: familyIds("image-critic") },
  "describe-to-picker": {
    ids: familyIds("describe-to-picker"),
    note: "Four rungs by the model's tier and lane: an untouched node reserves economy (Gemini 3.8 Flash at Auto, on the aggregator); the top of the band is premium-direct — a premium model on the vendor's own API (Advanced mode, or Opus 5.5 at its recipe effort high).",
  },
  "transcribe": {
    ids: familyIds(...TRANSCRIBE_PROVIDERS),
    band: transcribeBand,
    note: "Reserves on the ENGINE id (guard and reservation both resolve `provider ?? default`), never the node-type fallback key — except Nemotron 3.5 Transcribe, per started minute of the file (1–60): a run reserves `nemotron-3-5-transcribe:<N>m`, priced as its four-minute rate row × N ÷ 4, rounded up once.",
  },
  "video-analysis": { ids: familyIds("video-analysis") },
  "video-audit": { ids: familyIds("video-audit") },
  "edit-plan": {
    ids: familyIds("edit-plan"),
    // The stored rows are a rate and a flat per mode × tier (decided
    // 2026-10-07), not whole charges: the band is the cheapest run (one
    // started minute) up to the dearest (180 minutes), flat + rate × N.
    band: editPlanBand,
    note: "Charged flat + rate × N per mode and tier (`edit-plan:<mode>:<tier>:per-minute` and `:flat`): N is the source's started minutes on a server that charges per started minute, else the 15/30/60/90/120/180-minute step it rounds up to.",
  },
  "camera-switch": { ids: familyIds("camera-switch") },
  "content-recipe": { ids: familyIds("content-recipe") },
  "content-ideas": {
    ids: familyIds("content-ideas"),
    note: "Charged per batch of up to five ideas: a run of 6–10 ideas bills two batches (the `content-ideas:10` rows).",
  },
  "social-search": {
    ids: familyIds("social-search"),
    note: "Priced per page of up to 20 results: a search for 20, 40 or 60 posts bills one, two or three pages, on any platform.",
  },
  "audio-sync": {
    ids: familyIds("audio-sync"),
    note: "Priced per source aligned to the reference: 10 × (sources − 1), 2 to 6 sources.",
  },
  // ── UGC video (Cloud only) ──
  // One flat price per UGC Script run, however many rewrites it takes. The other
  // four UGC nodes state no band: three are free, and UGC Clip is priced per clip
  // when it is admitted (its "per-clip" is a documented non-band string).
  "ugc-script": { ids: familyIds("ugc-script") },
  // ── Processing / composition ──
  "add-captions": {
    ids: familyIds("add-captions"),
    band: addCaptionsBand,
    note: "Prices by RENDERER, not by node: the cheap FFmpeg drawtext burn vs the Remotion render anything styled / timed / transcribed / segmented needs — except a render that transcribes on Nemotron 3.5 Transcribe, one charge of the Remotion render plus the video's started minutes (1–60): a run reserves `add-captions:kinetic:nemotron:<N>m`.",
  },
  "image-collage": { ids: familyIds("image-collage") },
  // Every run bills its source's row (web-scrape:<source>); the bare row is
  // never charged, so the quote is the range across the sources.
  "web-scrape": { ids: familyIds("web-scrape") },
  "speed-ramp": { ids: familyIds("speed-ramp") },
  // One-unit row = 5 s of the result; a run is 1 unit per started 5 s, up to the 300 s cap (60 units).
  "mask-composite": { ids: familyIds("mask-composite"), span: [1, 60] },
  // Two shapes `ids × span` cannot state: an image-only run is the flat row,
  // a run with a video layer is the video row per started 5 s of its base (1
  // unit, up to the 60 s cap's 12). From the cheaper of the flat row and one
  // video unit, up to the dearer of the flat row and the cap.
  "video-overlay": {
    ids: familyIds("video-overlay"),
    band: (credits) => {
      const image = credits(VIDEO_OVERLAY_PRICING.IMAGE_CREDIT_ID)
      const low = credits(VIDEO_OVERLAY_PRICING.VIDEO_CREDIT_ID, 1)
      const high = credits(VIDEO_OVERLAY_PRICING.VIDEO_CREDIT_ID, videoOverlayVideoUnits(undefined))
      return image === undefined || low === undefined || high === undefined ? undefined : [Math.min(image, low), Math.max(image, high)]
    },
    note: "An image-only run is the flat `video-overlay` row; a run with a video layer is the `video-overlay:video` row per started 5 s of its base, up to the 60 s cap.",
  },
  // One-unit row; a run is 3 units + 1 per 6 blocks: 1–60 blocks span 4–13 units.
  "assemble-narrated-video": { ids: familyIds("assemble-narrated-video"), span: [4, 13] },
  "after-effects": { ids: familyIds("after-effects") },
  "motion-graphics": { ids: familyIds("motion-graphics") },
  // Billed on the scene-graph-ai rows (routes/scene-graph-ai.ts) — the band
  // reads those, so an admin repricing reaches the quote too.
  "video-composer": { ids: familyIds("scene-graph-ai") },
  "lottie-overlay": { ids: familyIds("lottie-overlay") },
  "3d-title": { ids: familyIds("3d-title") },
  "render-video": {
    ids: familyIds("render-video"),
    note: "A frame-size ladder for 3D scene plans — advertise the whole range rather than one end of it.",
  },
  "generate-3d-scene": {
    ids: familyIds("3d-scene"),
    note: "Authoring tiers only — the optional video-reference analysis job is priced separately.",
  },
  "edit-3d-scene": {
    ids: ["3d-scene-ops", ...familyIds("3d-scene")],
    note: "Deterministic edits reserve the free `3d-scene-ops` row; an instruction re-authors at the LLM tiers above.",
  },
  // ── Control ──
  "reduce": { ids: familyIds("reduce") },
  "generative-pipeline": { ids: familyIds("generative-pipeline") },
}

/**
 * A per-unit price as `GET /v1/nodes` serves it (`NodeDescriptor.creditRate`).
 *
 * `GET /v1/credits/model-cost?model=<identifier>` answers ONE unit's charge,
 * rounded up to a whole credit — the least a run pays, not what a run of N
 * units costs: a run is charged `ceil(units × creditsPerUnit)` once, so N ×
 * that rounded figure overshoots. `creditsPerUnit` is the exact figure to
 * multiply; `<identifier>:<N>u` is the exact price of N units at the price
 * lookups, and `POST /v1/credits/estimate-workflow` quotes a whole run.
 */
export interface CreditRate {
  /** The price id the rate is read from. */
  identifier: string
  /** What one unit is, as a token (`"1000-frames"`: one started block of 1,000 sampled frames). */
  unit: string
  /** The credits one unit adds to a run's total — exact, not rounded (2.2, where `model-cost` answers 3). */
  creditsPerUnit: number
  /** The fewest units a run is charged for. */
  minUnits: number
  /** `"ceil-run-total"`: a run's total is `ceil(units × creditsPerUnit)`, rounded up once per run, never per unit. */
  rounding: "ceil-run-total"
  /** The rule in words. */
  note: string
}

/** How a node's {@link CreditRate} is stated — every field but the price, which is read from the charged prices. */
export type CreditRateSource = Omit<CreditRate, "creditsPerUnit">

/**
 * Node type → its per-unit rate. A node here has a word for `creditCost` (the
 * band guard's `NON_BAND_CREDIT_STRINGS`); the served descriptor adds the
 * charged price of one unit.
 */
export const CREDIT_RATE_SOURCES: Readonly<Record<string, CreditRateSource>> = {
  "speaker-frames": {
    identifier: SPEAKER_FRAMES_CREDIT_ID,
    unit: "1000-frames",
    minUnits: 1,
    rounding: "ceil-run-total",
    note: "Per started block of 1,000 sampled frames, at least one block a run; the run's total (blocks × creditsPerUnit) is rounded up to a whole credit once.",
  },
}

/**
 * How a use-case node's description ends (Tighten Episode, Chapters,
 * Trailer): its steps at their own rates, plus a per-run fee. The registry
 * names no figure — the fee is a charged price, so `chargedDescriptor` writes
 * it in where the description is served (`usecaseFeeSentence`), and an
 * edition that charges nothing serves the sentence as it is.
 */
export const USE_CASE_FEE_SENTENCE = "Its steps are priced at their own rates, plus a per-run fee."

/** The fee sentence with its charged figure. */
export function usecaseFeeSentence(fee: number): string {
  return `Its steps are priced at their own rates, plus a per-run fee of ${fee} ${fee === 1 ? "credit" : "credits"}.`
}

/**
 * The advertised band for a node: `"min-max"`, or a single number when the
 * whole id set prices identically.
 *
 * An id the table does not price is SKIPPED rather than thrown on — the
 * discovery registry is built at boot and must not be able to take the process
 * down over a pricing gap. The guard test is what refuses to let such a gap
 * exist (a provider enum that gained a member with no row is already a runtime
 * `price_not_configured`, which `hard-fail-coverage.test.ts` owns).
 */
function creditBandFor(type: string): number | string {
  const source = CREDIT_BAND_SOURCES[type]
  if (!source) throw new Error(`node-registry: no credit-band source declared for "${type}"`)
  const computed = source.band?.(staticCredits)
  if (computed) return formatBand(computed[0], computed[1])
  const [minUnits, maxUnits] = source.span ?? [1, 1]
  const prices = source.ids
    .map((id) => STATIC_CREDIT_COSTS[id])
    .filter((cost): cost is number => typeof cost === "number")
  if (prices.length === 0) {
    throw new Error(`node-registry: credit-band source for "${type}" names no priced identifier`)
  }
  return formatBand(Math.min(...prices) * minUnits, Math.max(...prices) * maxUnits)
}

/** Edit Plan's band: flat + rate × N over every mode and tier, from 1 to 180 minutes. */
function editPlanBand(credit: (id: string, units?: number) => number | undefined): [number, number] | undefined {
  const at = (minutes: number) =>
    EDIT_PLAN_MODES.flatMap((mode) =>
      EDIT_PLAN_TIERS.flatMap((tier) => {
        const flat = credit(editPlanFlatCreditId(mode, tier))
        const rate = credit(editPlanRateCreditId(mode, tier))
        return flat === undefined || rate === undefined ? [] : [editPlanMinutesBaseCredits(flat, rate, minutes)]
      }),
    )
  const low = at(1)
  const high = at(EDIT_PLAN_MAX_MINUTES)
  return low.length && high.length ? [Math.min(...low), Math.max(...high)] : undefined
}

/**
 * Transcribe's band: every engine priced per request on its own row, and
 * Nemotron 3.5 Transcribe from one started minute to its 60 (its `:<N>m` id
 * where the lookup prices one, else the rate row × N ÷ 4, rounded up once).
 */
function transcribeBand(credit: (id: string, units?: number) => number | undefined): [number, number] | undefined {
  const prices: number[] = []
  for (const engine of TRANSCRIBE_PROVIDERS) {
    if (engine === NEMOTRON_TRANSCRIBE_ID) continue
    const price = credit(engine)
    if (price !== undefined) prices.push(price)
  }
  const rate = credit(NEMOTRON_TRANSCRIBE_PRICING.RATE_CREDIT_ID)
  for (const minutes of [1, NEMOTRON_TRANSCRIBE_PRICING.MAX_MINUTES]) {
    const price = credit(nemotronTranscribeCreditId(minutes * 60)) ?? (rate === undefined ? undefined : nemotronTranscribeBaseCredits(rate, minutes))
    if (price !== undefined) prices.push(price)
  }
  return prices.length ? [Math.min(...prices), Math.max(...prices)] : undefined
}

/**
 * Add Captions' band: its two renderer rows, and a render that transcribes on
 * Nemotron 3.5 Transcribe from one started minute of the video to its 60 — one
 * charge, the Remotion render plus the video's minutes (decided 2026-11-13; its
 * `add-captions:kinetic:nemotron:<N>m` id where the lookup prices one, else the
 * kinetic row plus Nemotron's own minutes, as `transcribeBand` reads them).
 */
function addCaptionsBand(credit: (id: string, units?: number) => number | undefined): [number, number] | undefined {
  const prices: number[] = []
  for (const id of familyIds("add-captions")) {
    const price = credit(id)
    if (price !== undefined) prices.push(price)
  }
  const kinetic = credit(ADD_CAPTIONS_KINETIC_CREDIT_ID)
  const rate = credit(NEMOTRON_TRANSCRIBE_PRICING.RATE_CREDIT_ID)
  for (const minutes of [1, NEMOTRON_TRANSCRIBE_PRICING.MAX_MINUTES]) {
    const minutesPrice = credit(nemotronTranscribeCreditId(minutes * 60)) ?? (rate === undefined ? undefined : nemotronTranscribeBaseCredits(rate, minutes))
    const price = credit(addCaptionsNemotronMinutesId(minutes)) ?? (kinetic === undefined || minutesPrice === undefined ? undefined : kinetic + minutesPrice)
    if (price !== undefined) prices.push(price)
  }
  return prices.length ? [Math.min(...prices), Math.max(...prices)] : undefined
}

function formatBand(min: number, max: number): number | string {
  return min === max ? min : `${min}-${max}`
}

/** `STATIC_CREDIT_COSTS` as the price lookup a `band` computer takes: the base price × units, rounded up like a charge. */
function staticCredits(id: string, units = 1): number | undefined {
  const base = STATIC_CREDIT_COSTS[id]
  return typeof base === "number" ? quoteBaseCredits(base, units) : undefined
}

/**
 * The speech band where length pricing is on (decided 2026-10-06): from the
 * cheapest model's floor (8 units of its `:per-100-chars` row) up to the
 * priciest model's cap (its per-request cap, in started hundreds, on its row).
 * `span` cannot say this — one [min, max] unit pair would price every model at
 * the same unit count, and v4's row at turbo's 400 units is a ceiling no v4 run
 * can reach. Undefined while the flag is off: the flat per-request rows.
 */
function speechLengthBand(
  models: readonly string[],
  capOf: (model: string) => number,
  /** Whole-charge rows of another engine on the same node (never priced by characters), folded in as they are. */
  alsoIds: readonly string[] = [],
): CreditBandSource["band"] {
  return (credits) => {
    if (!speechLengthPricingEnabled()) return undefined
    const lows: number[] = []
    const highs: number[] = []
    for (const id of alsoIds) {
      const c = credits(id)
      if (c !== undefined) { lows.push(c); highs.push(c) }
    }
    for (const model of models) {
      // A model quoted per 1,000 characters reads its row as 10 units (speechRowUnits): N hundreds = N ÷ 10 rows.
      const unitId = speechUnitCreditId(model)
      const perRow = speechRowUnits(model)
      const low = credits(unitId, SPEECH_FLOOR_UNITS / perRow)
      const high = credits(unitId, speechPriceUnits(capOf(model)) / perRow)
      if (low !== undefined) lows.push(low)
      if (high !== undefined) highs.push(high)
    }
    if (lows.length === 0 || highs.length === 0) return undefined
    return [Math.min(...lows), Math.max(...highs)]
  }
}

/** How Web Scrape's description names each source. A Record over the actor
 *  ids, so a new source cannot ship without a name here. */
const WEB_SCRAPE_SOURCE_NAMES: Readonly<Record<ScraperActorId, string>> = {
  "content-crawler": "web pages",
  "google-search": "Google Search",
  instagram: "Instagram",
  tiktok: "TikTok",
  rss: "RSS feeds",
}

/**
 * Web Scrape's description, naming the sources it offers. The registry states
 * every source; `GET /v1/nodes` passes the ones this deployment withdraws from
 * its users (the Instagram source follows the Instagram node's availability),
 * so the description never promises a source a user cannot pick.
 */
export function webScrapeDescription(withdrawn: ReadonlySet<string> = new Set()): string {
  // The shared actor table's order, which is the order the sources are listed in.
  const names = (Object.keys(SCRAPER_ACTOR_LABELS) as ScraperActorId[])
    .filter((id) => !withdrawn.has(id))
    .map((id) => WEB_SCRAPE_SOURCE_NAMES[id])
  const list = names.length <= 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")}, or ${names[names.length - 1]}`
  return `Fetch data from ${list} and emit structured JSON.`
}

export type NodeCategory =
  | "input"
  | "parameter"
  | "ai-image"
  | "ai-video"
  | "ai-audio"
  | "ai-text"
  | "processing"
  | "composition"
  | "trigger"
  | "output"
  | "control"
  | "entity"
  | "utility"

export interface NodeDescriptor {
  type: string
  label: string
  category: NodeCategory
  description: string
  outputType: OutputType | "none"
  /** Credit cost; undefined if free. May be a range like "1-8" if model-dependent. */
  creditCost?: number | string
  /**
   * `creditCost` is an ESTIMATE — a metered LLM node's typical call on its
   * default model (spec §8.5), charged its actual usage after the run (`≈`).
   * Never on the static registry: the served descriptor sets it
   * (`chargedDescriptor`) while metered pricing is on. Absent otherwise.
   */
  estimate?: true
  /**
   * For a node charged per unit of its own measure (whose `creditCost` is a
   * word like `"per-1000-frames"`, not a number): the charged price of one
   * unit and how a run's total is rounded. Never on the static registry — the
   * served descriptor fills it from the charged prices (`chargedDescriptor`),
   * from {@link CREDIT_RATE_SOURCES}.
   */
  creditRate?: CreditRate
  /** Input fields the node exposes for user override (subset of full config). */
  inputSchema?: { fields: Array<{ key: string; type: string; required?: boolean; options?: string[] }> }
  /** For AI nodes: list of provider IDs supported. */
  providers?: string[]
  /**
   * The subset of `providers` whose duration menu is NOT every integer between
   * its min and max — veo3's 4/6/8, grok-i2v's 6/10.
   *
   * Such a model renders in FIXED clip lengths, so a scene-aligned request is
   * snapped onto its menu at pricing time and the delivered parts cannot land
   * exactly on the scene cuts. Clients surface that; nobody should have to
   * derive it, and a client cannot — its own catalog copy lags this one.
   */
  sparseProviders?: string[]
  /**
   * Per provider, the output resolutions it can render — expressed in the
   * CLIENT's vocabulary (`480p` / `720p` / `1080p` / `4k`), low to high.
   *
   * Served rather than derived for the same reason `providers` is: a client's
   * own catalog copy lags this one, so it would be wrong for exactly the newest
   * models. A consumer disables the tiers a model lacks, which is what stops
   * anyone picking one that pricing would then clamp UPWARD to the model's
   * priciest supported tier.
   */
  providerResolutions?: Record<string, string[]>
  /**
   * For a model whose OWN resolution names differ from the client vocabulary,
   * the string to actually send per tier.
   *
   * Only `minimax-h3` needs one today (`720p`→`768P`, `1080p`→`2K`): sending
   * the vocabulary name gets its 2K default silently, at 2K's price, because
   * its normalizer selects the cheaper tier only for a literal `"768p"`.
   * Sending the model's own value makes both tiers reachable, and billing
   * collapses through that same normalizer so render and price cannot disagree.
   *
   * A model absent from this map sends the tier verbatim — true for every other
   * provider, and what an older client does regardless.
   */
  providerResolutionWire?: Record<string, Record<string, string>>
  /** Capabilities flags (e.g. "supports-reference-image", "supports-end-frame"). */
  capabilities?: string[]
  /** generate-video-pro: the deployed plugin bundle accepts the `soundtrack`
   *  input (recast original-audio S1). Clients gate their Music lever on this
   *  marker — the create schema strips unknown keys, so an ungated client
   *  against an older bundle would silently lose the user's track. */
  soundtrack?: boolean
  /**
   * Dynamic upper bound for a bounded numeric input, when the input isn't a
   * fixed catalog list and the cap itself is runtime-configurable (env var).
   * `inputSchema.fields` has no min/max shape, so nodes with this need surface
   * it here instead. Currently only generate-video-pro's `duration` field
   * (env `GENERATE_VIDEO_PRO_MAX_DURATION`, default 120s). See also
   * `spanMinSec`/`maxSpanSec` below (edit-video-pro's analogous span bounds).
   */
  maxDurationSec?: number
  /** Fixed minimum span length in seconds for edit-video-pro's spanStart/
   *  spanEnd replace window (Seedance-2's minimum segment length — not
   *  env-configurable, unlike maxSpanSec below). */
  spanMinSec?: number
  /** Dynamic upper bound for edit-video-pro's span window (env
   *  `EDIT_VIDEO_PRO_MAX_SPAN`, default 120s) — same rationale as
   *  maxDurationSec above, mirrored for the span-replace node. */
  maxSpanSec?: number
}

// Canonical provider list for generate-video-pro — the shared DERIVATION
// (single source of truth): every catalogued video model that does i2v, accepts
// reference images, and declares segment durations. Was a hand-kept literal
// until 2026-08-05.
const GVP_PROVIDERS = [...GVP_SUPPORTED_PROVIDERS]
// Offered models whose duration menu is SPARSE (veo3's 4/6/8,
// gemini-omni-video's 4/6/8/10, grok-i2v's 6/10). Derived from the catalog for
// the same reason GVP_PROVIDERS is — a hand-kept list goes stale the day a
// model's durations change. Serving it lets a client say that such a model
// renders in fixed clip lengths without owning a catalog copy of its own.
const GVP_SPARSE_PROVIDERS = GVP_PROVIDERS.filter((p) => !hasContiguousSegmentDurations(p))

/** The resolution vocabulary clients speak, low → high. */
const GVP_RESOLUTION_VOCABULARY = ["480p", "720p", "1080p", "2k", "4k"] as const

/**
 * MODELS WHOSE OWN RESOLUTION NAMES ARE NOT THIS VOCABULARY.
 *
 * `minimax-h3` renders in `768P` / `2K`, and `normalizeMinimaxH3Resolution`
 * selects the cheaper tier ONLY for a literal `"768p"`. A caller sending
 * `"720p"` therefore gets 2K — quietly, at 2K's price — because "anything not
 * 768p" collapses to the default.
 *
 * So the tier alone is not enough to act on: a caller also needs the string to
 * SEND. Serving that mapping is what makes 768P reachable at all, and it is
 * contained — the caller sends the model's own value, `applyMinimaxH3Params`
 * passes it through, and billing collapses through the same normalizer, so
 * render and price agree by construction. Nothing changes for a caller that
 * keeps sending `"720p"`.
 *
 * 768P ↔ 720p and 2K ↔ 1080p are the honest pairings by pixel height; they are
 * a judgement about naming, which is exactly why they are written here once
 * rather than guessed by each client.
 */
const GVP_RESOLUTION_WIRE: Record<string, Record<string, string>> = Object.fromEntries(
  GVP_PROVIDERS.filter(isMinimaxH3Provider).map((p) => [p, { "720p": "768P", "1080p": "2K" }]),
)

/**
 * The subset of that vocabulary a provider renders AS NAMED in a pro run —
 * derived from the rule the run itself resolves its resolution by
 * (`gvpRenderResolution`, the value the pricing echoes and the engine
 * renders), so the list can never offer a tier that runs as another.
 *
 * A model with a wire mapping above is asked in its own vocabulary: a tier is
 * offered when the value it sends renders as that value (MiniMax Hailuo 3:
 * 720p → 768P, 1080p → 2K).
 */
function gvpResolutionsFor(provider: string): string[] {
  const wire = GVP_RESOLUTION_WIRE[provider]
  return GVP_RESOLUTION_VOCABULARY.filter((r) => gvpRendersResolutionAsNamed(provider, wire?.[r] ?? r))
}

const GVP_PROVIDER_RESOLUTIONS: Record<string, string[]> = Object.fromEntries(
  GVP_PROVIDERS.map((p) => [p, gvpResolutionsFor(p)]),
)
// edit-video-pro stays Seedance-only (no minimax-h3: it has no v2v mode /
// -ref pricing axis — same reasoning as the frontend's EVP_PROVIDERS subset).
// Less the family members it holds back (Seedance 2.5 Flash, isEditVideoProProvider).
const EVP_REGISTRY_PROVIDERS = [...SEEDANCE_2_PROVIDERS].filter(isEditVideoProProvider)

/**
 * Hand-curated registry. Source of truth for `GET /v1/nodes`.
 * Add new entries when adding a new node type — see CLAUDE.md "New Node Registration".
 */
const RAW_NODE_REGISTRY: NodeDescriptor[] = [
  {
    type: "text-prompt",
    label: "Text Prompt",
    category: "input",
    description: "User-supplied text prompt. Connect to AI nodes' prompt input.",
    outputType: "text",
    inputSchema: { fields: [{ key: "text", type: "text", required: true }] },
  },
  {
    type: "upload-image",
    label: "Upload Image",
    category: "input",
    description: "Upload an image asset. Output is the image URL.",
    outputType: "image",
    inputSchema: { fields: [{ key: "url", type: "image-url", required: true }] },
  },
  {
    type: "upload-video",
    label: "Upload Video",
    category: "input",
    description: "Upload a video asset.",
    outputType: "video",
    inputSchema: { fields: [{ key: "url", type: "video-url", required: true }] },
  },
  {
    type: "upload-audio",
    label: "Upload Audio",
    category: "input",
    description: "Upload an audio asset.",
    outputType: "audio",
    inputSchema: { fields: [{ key: "url", type: "audio-url", required: true }] },
  },
  {
    type: "youtube-video",
    label: "Video URL",
    category: "input",
    // outputType: video — input-resolver isVideoSourceType() treats youtube-video as a video source.
    description: "Download the video or audio behind a link to where the video is.",
    outputType: "video",
    // `youtubeUrl` is the field a run override and a published app's input write
    // (INPUT_FIELD_MAP in @nodaro/shared); it holds a link, not an upload.
    inputSchema: { fields: [{ key: "youtubeUrl", type: "text", required: true }] },
  },
  {
    type: "reference-audio",
    label: "Reference Audio",
    category: "input",
    // outputType: audio — source node (SOURCE_NODE_TYPES) that emits an audio URL.
    description: "Extract audio from YouTube videos or provide audio via upload/URL.",
    outputType: "audio",
  },
  {
    type: "rss-feed",
    label: "RSS Feed",
    category: "input",
    // outputType: data — source node that emits the selected RSS/Atom item (title/description/link).
    description: "Pull content from RSS/Atom feeds for automated content pipelines.",
    outputType: "data",
  },
  {
    type: "web-scrape",
    label: "Web Scrape",
    category: "input",
    // outputType: data — emits a structured JSON array via the `json` handle. creditCost is the
    // band across the per-source rows a run is billed on (CREDIT_BAND_SOURCES).
    description: webScrapeDescription(),
    outputType: "data",
    creditCost: creditBandFor("web-scrape"),
  },
  {
    type: "site-capture",
    label: "Site Capture",
    category: "input",
    // outputType: image — its `image` pip hands on the section stills in page order (one list); its `json` pip the
    // whole capture (creditCost auto-filled from STATIC_CREDIT_COSTS).
    description:
      "Capture a web page the way a phone shows it: up to 8 section stills in page order on `image` (an Each wire runs once per still), and on `json` the full-page image, the section map and the page's exact figures. The page comes from `url`, or from the text wired into `in`. Available where capture is enabled on the install.",
    outputType: "image",
  },
  {
    type: "meta-ads-scrape",
    label: "Meta Ads",
    category: "input",
    // outputType: data — emits a JSON array of Ad Library ads via the `json` handle (creditCost auto-filled from STATIC_CREDIT_COSTS).
    description: "Pull public Facebook and Instagram ads from Meta's Ad Library by keyword, advertiser or Facebook Page and emit structured JSON (copy, CTA, images, videos).",
    outputType: "data",
  },
  {
    type: "instagram-scrape",
    label: "Instagram",
    category: "input",
    // outputType: data — emits a JSON array of Instagram posts via the `json` handle (creditCost auto-filled from STATIC_CREDIT_COSTS).
    description: "Pull public Instagram posts (images, carousels, reels) by profile, by hashtag or by post link and emit structured JSON (caption, media, likes, comments).",
    outputType: "data",
  },
  {
    type: "social-search",
    label: "Social Search",
    category: "input",
    // Cloud-only (a private plugin runs the search). Outputs: `json` (the
    // posts a run passes on — a person's picks, else the first `pickTop`) and
    // `text` (the same posts as a digest). Each post is a SocialPost.
    description:
      "Search TikTok, Instagram, YouTube, X, Reddit, LinkedIn or Meta's Ad Library by keyword or account and get up to 60 posts with their numbers. Pick the ones to keep in the editor; a workflow run without picks passes on the first few.",
    outputType: "data",
    creditCost: creditBandFor("social-search"),
    inputSchema: {
      fields: [
        { key: "platform", type: "string" },
        { key: "mode", type: "string" },
        { key: "query", type: "string" },
        { key: "count", type: "number" },
        { key: "period", type: "string" },
        { key: "sort", type: "string" },
        { key: "pickTop", type: "number" },
      ],
    },
  },
  {
    type: "video-analysis",
    label: "Video Analysis",
    category: "processing",
    // outputType: data — emits the scene-segmented analysis JSON via the `json` handle.
    // Duration-bucketed pricing: <model>:60s → <model>:600s (181cr small clip on the legacy
    // fast tier → 2097cr @10min smart — the range below is the table's min..max);
    // unknown duration reserves the 600s ceiling. See @nodaro/shared video-analysis-pricing.ts.
    description: "Scene-segmented analysis of a video: prompt-ready visuals, camera language, mode-tagged audio, castable entity slots.",
    outputType: "data",
    creditCost: creditBandFor("video-analysis"),
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "string" },
        { key: "youtubeUrl", type: "string" },
        { key: "llmModel", type: "select", options: [...VIDEO_ANALYSIS_TIER_ORDER] },
        // Cast-variations opt-in: per-slot appearance looks + per-scene bindings.
        { key: "variations", type: "boolean" },
        { key: "translateSpeechToEnglish", type: "boolean" },
        { key: "translateOnScreenTextToEnglish", type: "boolean" },
        { key: "analysisFocus", type: "string" },
      ],
    },
  },
  {
    type: "video-audit",
    label: "AI Audit",
    category: "processing",
    // outputType: data — emits a disclosed audit report JSON via the `json` handle, mirroring video-analysis.
    // Re-watches a clip against a wired analysis (fix-and-disclose: applies video-verified corrections under
    // guards, reports what was checked/fixed/left open). Two credit families selected by whether an upstream
    // analysis is wired: video-audit:<bucket>s (analysis provided) vs video-audit:auto:<bucket>s (no analysis
    // wired — auto-runs a fast analysis first). Same duration-bucket ladder as video-analysis (60s → 600s
    // ceiling). See @nodaro/shared video-analysis-pricing.ts (VIDEO_AUDIT_BUCKET_CREDITS / buildVideoAuditCreditId).
    description:
      "Re-watches a clip against a wired analysis (or auto-runs a fast analysis first when none is wired), applies video-verified corrections under guards, and returns a disclosed report of what was checked, fixed, and left open.",
    outputType: "data",
    creditCost: creditBandFor("video-audit"),
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        // Optional upstream analysis JSON — wire a video-analysis or video-audit node's
        // output here to price under the cheaper `video-audit` family; leave it unwired
        // and the node auto-runs a fast analysis first (prices under `video-audit:auto`).
        { key: "analysis", type: "object" },
      ],
    },
  },

  {
    type: "edit-plan",
    label: "Edit Plan",
    category: "processing",
    // outputType: data — emits an edit-decision-list (EDL) plan via the `edl` (json)
    // handle. tighten → one Edl (tightened timeline); clips → a bare Edl[] that fans
    // out one downstream render per clip; chapters → a { version, chapters } list;
    // trailer → one Edl (a short teaser from the strongest moments).
    // Cloud-EXCLUSIVE (relayed). Per-source-minute pricing × tier (+ a flat
    // component on clips and trailer), one rate row and one flat row per mode ×
    // tier. See backend/src/ee/billing/credits.ts (EDIT_PLAN_STATIC) + migration 484.
    description:
      "Turn a transcript into an edit-decision-list plan: tighten a recording, find short clips, mark chapters, or cut a short trailer. Reads the transcript, never pixels; emits an EDL that Apply Edit renders.",
    outputType: "data",
    creditCost: creditBandFor("edit-plan"),
    inputSchema: {
      fields: [
        { key: "mode", type: "select", required: true, options: [...EDIT_PLAN_MODES] },
        { key: "planTier", type: "select", options: [...EDIT_PLAN_TIERS] },
        // The timed word transcript (json) — required. Wire a Transcribe node's
        // json output, or supply an inline Transcript object.
        { key: "transcript", type: "object", required: true },
        // The recordings the plan cuts (1-6). Each row's offsetMs places it on
        // the timeline. A raw `offsets` value is refused here (422
        // offsets_not_applied): on the canvas an Audio Sync node fills each
        // source's offsetMs before the plan runs, and a direct call sets them
        // on the rows itself.
        { key: "sources", type: "array", required: true },
        // Optional silence ranges (json) — wire a Silence Detect node's output.
        { key: "silence", type: "object" },
        // Free-text editing instructions (affix-capable).
        { key: "instructions", type: "string" },
        { key: "styleGuide", type: "string" },
        // clips-only levers.
        { key: "count", type: "number" },
        { key: "targetDurationSec", type: "number" },
        { key: "targetAspect", type: "select", options: ["16:9", "9:16", "1:1", "4:5"] },
        { key: "platform", type: "string" },
      ],
    },
  },

  {
    type: "camera-switch",
    label: "Camera Switch",
    category: "processing",
    // outputType: data — the switched EDL on `edl` (json) and the renamed
    // transcript on `transcript` (json). Cloud-EXCLUSIVE (relayed); deterministic
    // (no model); FLAT price (decided 2026-10-03, migration 448).
    description:
      "Choose which camera shows each cut of an edit by who is speaking. Wire an Edit Plan's EDL and a diarized transcript; emits the switched EDL for Apply Edit and the transcript with your speaker names.",
    outputType: "data",
    creditCost: creditBandFor("camera-switch"),
    inputSchema: {
      fields: [
        // The edit (an Edit Plan EDL) and the diarized word transcript — both required.
        { key: "edl", type: "object", required: true },
        { key: "transcript", type: "object", required: true },
        // Speaker label → camera source id; unset speakers are filled by order.
        { key: "speakerMap", type: "object" },
        // Speaker label → display name (segments + the renamed transcript).
        { key: "speakerNames", type: "object" },
        { key: "minShotMs", type: "number" },
        { key: "leadMs", type: "number" },
        { key: "maxShotMs", type: "number" },
        { key: "wideEvery", type: "number" },
        { key: "layoutHints", type: "boolean" },
      ],
    },
  },

  {
    type: "generate-image",
    label: "Generate Image",
    category: "ai-image",
    description: "Generate an image from a text prompt using an AI provider.",
    outputType: "image",
    creditCost: creditBandFor("generate-image"),
    providers: [...IMAGE_GEN_PROVIDERS],
    capabilities: ["supports-reference-image", "supports-aspect-ratio"],
    inputSchema: {
      fields: [
        { key: "prompt", type: "text", required: true },
        { key: "provider", type: "select", options: [...IMAGE_GEN_PROVIDERS] },
        { key: "aspectRatio", type: "select" },
      ],
    },
  },
  {
    type: "image-to-video",
    label: "Image to Video",
    category: "ai-video",
    description: "Animate a still image into a video.",
    outputType: "video",
    creditCost: creditBandFor("image-to-video"),
    providers: [...IMAGE_TO_VIDEO_PROVIDERS],
    capabilities: ["supports-end-frame", "supports-duration"],
    inputSchema: {
      fields: [
        { key: "imageUrl", type: "image-url", required: true },
        { key: "prompt", type: "text" },
        { key: "provider", type: "select", options: [...IMAGE_TO_VIDEO_PROVIDERS] },
        { key: "duration", type: "number" },
      ],
    },
  },
  {
    type: "text-to-video",
    label: "Text to Video",
    category: "ai-video",
    description: "Generate video from a text prompt.",
    outputType: "video",
    creditCost: creditBandFor("text-to-video"),
    providers: [...TEXT_TO_VIDEO_PROVIDERS],
    inputSchema: {
      fields: [
        { key: "prompt", type: "text", required: true },
        { key: "provider", type: "select", options: [...TEXT_TO_VIDEO_PROVIDERS] },
      ],
    },
  },
  {
    type: "generate-video",
    label: "Generate Video",
    category: "ai-video",
    description:
      "Unified video generation node — dispatches dynamically to image-to-video when a start frame is wired, otherwise text-to-video. One node, both modes, full VIDEO_GEN_PROVIDERS catalog.",
    outputType: "video",
    creditCost: creditBandFor("generate-video"),
    providers: [...VIDEO_GEN_PROVIDERS],
    capabilities: ["supports-end-frame", "supports-duration", "supports-reference-image", "supports-reference-video", "supports-reference-audio"],
    inputSchema: {
      fields: [
        { key: "prompt", type: "text" },
        { key: "negativePrompt", type: "text" },
        { key: "startFrame", type: "image-url" },
        { key: "endFrame", type: "image-url" },
        { key: "imageReferences", type: "image-url-array" },
        { key: "videoReferences", type: "video-url-array" },
        { key: "audio", type: "audio-url" },
        { key: "audioReferences", type: "audio-url-array" },
        { key: "provider", type: "select", options: [...VIDEO_GEN_PROVIDERS] },
        { key: "duration", type: "number" },
      ],
    },
  },
  {
    type: "generate-video-pro",
    label: "Generate Video Pro",
    category: "ai-video",
    description:
      "Long-form video generation on any model that accepts reference images (Seedance 2 family, MiniMax H3, VEO 3.1 family, Gemini Omni, Kling 3 Omni, Grok, HappyHorse). Requests above the model's single-segment cap are auto-split into multiple segments and stitched into one clip. Cloud edition only.",
    outputType: "video",
    // Multi-mode fee-base (STATIC_CREDIT_COSTS["generate-video-pro"] = 100), reserved
    // on top of the per-second segment cost once the request splits into multiple
    // segments (> 15s). Below that, the node prices identically to a normal
    // single-shot t2v run on the same provider/resolution/duration. See
    // ee/billing/generate-video-pro-credits.ts for the full closed-form.
    creditCost: 100,
    providers: GVP_PROVIDERS,
    sparseProviders: GVP_SPARSE_PROVIDERS,
    soundtrack: true,
    providerResolutions: GVP_PROVIDER_RESOLUTIONS,
    providerResolutionWire: GVP_RESOLUTION_WIRE,
    capabilities: ["long-form", "auto-segmentation", "seamless-stitch"],
    inputSchema: {
      fields: [
        { key: "prompt", type: "text" },
        { key: "provider", type: "select", options: GVP_PROVIDERS },
        // 4..maxDurationSec below — inputSchema has no min/max shape, see maxDurationSec.
        { key: "duration", type: "number" },
        { key: "aspectRatio", type: "select" },
        { key: "resolution", type: "select" },
        { key: "generateAudio", type: "boolean" },
        { key: "noBackgroundMusic", type: "boolean" },
        // Planner LLM override (shared llm-models registry id); omitted → engine default.
        { key: "plannerModel", type: "select" },
        // PLAN-ONLY: return the full per-segment plan without generating video
        // (charged the plan fee only) — cheap plan iteration/testing.
        { key: "planOnly", type: "boolean" },
        // Continuation-tail seconds per join (2-5, default 2).
        { key: "contextTailSec", type: "number" },
        // AUTO-CAST analysis reference frames (default on).
        { key: "autoCastFromAnalysis", type: "boolean" },
        { key: "plannerMode", type: "string" },
        { key: "rollingRefs", type: "boolean" },
        { key: "wordCut", type: "boolean" },
        { key: "shotTimestamps", type: "boolean" },
        { key: "preferredSegmentSec", type: "number" },
        // EXPLICIT per-segment durations (scene-aligned split) — ints 4-15
        // summing to ceil(duration + 0.3×(n−1)), ≤24 entries; mutually
        // exclusive with preferredSegmentSec.
        { key: "segmentDurations", type: "number-array" },
        { key: "audioTail", type: "boolean" },
        { key: "overlapAnchor", type: "boolean" },
        { key: "overlapAnchorMode", type: "string" },
        { key: "smartCutMode", type: "string" },
        { key: "smartCutAudio", type: "boolean" },
        // Keyframes anchor mode — how much each shot is pinned to
        // pre-generated stills. No-op under the extend render method.
        { key: "anchorMode", type: "string", options: ["auto", "start-end", "start-only", "reference"] },
      ],
    },
    // Env-configurable cap (`GENERATE_VIDEO_PRO_MAX_DURATION`, default 120s) — read at
    // registry build the same way `computeGenerateVideoProPricing` reads it per-call;
    // module-level is equivalent here since env vars don't change within a process
    // lifetime. Mirrors GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK in
    // frontend/src/components/editor/config-panels/video-configs.tsx (kept in sync by
    // hand there since that module can't import this one — see its own comment).
    maxDurationSec: Number(process.env.GENERATE_VIDEO_PRO_MAX_DURATION || 120),
  },
  {
    type: "edit-video-pro",
    label: "Edit Video Pro",
    category: "ai-video",
    description:
      "Replace a span of an existing video with newly generated content — Seedance-2-family reference bridge, seamlessly stitched back into the source. Cloud edition only.",
    outputType: "video",
    // Flat fee-base (STATIC_CREDIT_COSTS["edit-video-pro"] = 100), reserved on
    // top of the per-second reference-bridge segment cost. Unlike
    // generate-video-pro, the reserve PROBES the source video server-side —
    // see ee/billing/edit-video-pro-credits.ts for the full closed-form.
    creditCost: 100,
    providers: EVP_REGISTRY_PROVIDERS,
    capabilities: ["span-replace", "reference-bridge", "seamless-stitch"],
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        { key: "spanStart", type: "number" },
        { key: "spanEnd", type: "number" },
        { key: "prompt", type: "text" },
        { key: "generateAudio", type: "boolean" },
      ],
    },
    // Fixed floor — Seedance-2's minimum segment length (see SPLIT.minSeg in
    // ee/billing/edit-video-pro-credits.ts). Env-configurable ceiling, same
    // pattern as generate-video-pro's maxDurationSec above.
    spanMinSec: 4,
    maxSpanSec: Number(process.env.EDIT_VIDEO_PRO_MAX_SPAN || 120),
  },
  // UGC video (Cloud only: a private plugin serves every route). UGC Creator and
  // UGC Script feed UGC Clips, whose Clips output is a list, so UGC Clip runs
  // once per clip; UGC Cards times the screenshot cards and the captions that
  // Video Overlay and Add Captions draw.
  {
    type: "ugc-creator",
    label: "UGC Creator",
    category: "ai-video",
    description:
      "The person who presents a UGC video: an AI creator, or your own photo (adults only); each new draw is a different person. In the editor it draws options for you to pick from.",
    outputType: "image",
    // Free: each image it draws and each check of it is a job of its own, priced under its own row.
    creditCost: 0,
  },
  {
    type: "ugc-script",
    label: "UGC Script",
    category: "ai-video",
    description:
      "Writes a UGC video's script from up to 8 screenshots and the product name or website (the opening line, the beats and the closing line), checks it against the video rules and rewrites it when it breaks one, three tries in all.",
    outputType: "data",
    creditCost: creditBandFor("ugc-script"),
  },
  {
    type: "ugc-clips",
    label: "UGC Clips",
    category: "ai-video",
    description:
      "Splits a UGC script into clips, one per take; its Clips output is a list, so UGC Clip runs once per clip. After a run of the node itself it shows what the clips will cost.",
    outputType: "data",
    creditCost: 0,
  },
  {
    type: "ugc-clip",
    label: "UGC Clip",
    category: "ai-video",
    description:
      "Renders one clip of a UGC video and checks two of its frames, rendering once more if the check fails and keeping that take if it passes, else the first.",
    outputType: "video",
    // Priced per clip, from the clip's own model and length, when it is admitted: no fixed band to state.
    creditCost: "per-clip",
  },
  {
    type: "ugc-cards",
    label: "UGC Cards",
    category: "ai-video",
    description:
      "Times a UGC video's screenshot cards and captions from the spoken words, checks that each clip said its line, and writes the Notes.",
    outputType: "data",
    // Free of its own: its word alignment and its transcription are jobs of their own, each priced under its own row.
    creditCost: 0,
  },
  {
    type: "ugc-finish-clips",
    label: "UGC Finish",
    category: "ai-video",
    description:
      "Takes every clip of a UGC video at once and hands them on in order, ready to join. On a video cut from one recorded speech, it lays that speech back over each clip and trims the pauses between words.",
    outputType: "video",
    // Free of its own: on a video cut from one recorded speech its finish is a job of its own, priced under its own row.
    creditCost: 0,
  },
  {
    type: "video-sfx",
    label: "Video SFX",
    category: "ai-video",
    description:
      "Generate synchronized SFX / foley / ambient audio for a video clip using Replicate's mmaudio, or (`provider` seed-audio-1-5-v2a) a soundtrack with speech from Seed Audio 1.5: the prompt quotes every spoken line, up to 6 `referenceAudioUrls` voices, 4-360 s videos, one take a run, MP3 or WAV (`outputFormat`). Credit cost scales with input clip duration — one row per clip length (`replicate-mmaudio:<bucket>s`, `seed-audio-1-5-v2a:<n>s`), spanning the advertised band pre-markup.",
    outputType: "video",
    // Duration-bucketed pricing — see `STATIC_CREDIT_COSTS["replicate-mmaudio:*"]`
    // in `ee/billing/credits.ts` and `videoSfxCreditId` in `@nodaro/shared`,
    // which picks the row for a clip's length on every path a run takes.
    creditCost: creditBandFor("video-sfx"),
    providers: [...VIDEO_SFX_PROVIDERS],
    capabilities: ["sound-effect"],
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        { key: "prompt", type: "text" },
        { key: "negativePrompt", type: "text" },
        { key: "provider", type: "select", options: [...VIDEO_SFX_PROVIDERS] },
        { key: "referenceAudioUrls", type: "json" },
        { key: "outputFormat", type: "select", options: [...SEED_AUDIO_OUTPUT_FORMATS] },
      ],
    },
  },
  {
    type: "video-depth",
    label: "Video Depth",
    category: "ai-video",
    description:
      "Turn a video into a depth video (near is bright, far is dark) with Video Depth Anything or Depth Anything per frame. Grayscale or a colormap. Credits are per whole second of the input clip, on both providers.",
    outputType: "video",
    // Length-priced, one row per second — see `STATIC_CREDIT_COSTS["video-depth-anything:*"]`
    // / `["depth-anything-frames:*"]` and `videoDepthCreditId` in `@nodaro/shared`.
    creditCost: creditBandFor("video-depth"),
    providers: [...VIDEO_DEPTH_PROVIDERS],
    inputSchema: { fields: [{ key: "videoUrl", type: "video-url", required: true }] },
  },
  {
    type: "reference-sheet",
    label: "Reference Sheet",
    category: "ai-image",
    description:
      "Composite a reference sheet (turnaround / expression board / variation board / detail) from a connected character, object, or location. Compose-only — uses panels the entity already has; emits the sheet image plus a clean panel set for downstream multi-image consistency.",
    outputType: "image",
    creditCost: creditBandFor("reference-sheet"),
    capabilities: ["reference-sheet"],
    inputSchema: { fields: [{ key: "entityRef", type: "image-url", required: true }] },
  },
  {
    type: "reference-board",
    label: "Reference Board",
    category: "ai-image",
    description:
      "Generate a dense reference board (hero + metadata + panels + 6-HEX palette) in one AI pass from reference image(s); refine globally, with a mask, or re-roll. Output is one cohesive board image for downstream consistency.",
    outputType: "image",
    creditCost: creditBandFor("reference-board"),
    providers: [...REFERENCE_BOARD_PROVIDERS],
    inputSchema: { fields: [
      { key: "referenceImageUrls", type: "image-url" },
      { key: "boardTemplate", type: "text", required: true },
    ] },
  },
  {
    type: "text-to-speech",
    label: "Text to Speech",
    category: "ai-audio",
    description:
      "Synthesize speech from text using ElevenLabs. Where length pricing is on, priced per started 100 characters of the text sent, at least 8 units (32 credits on v4, v3 and Multilingual v2; 16 on Turbo v2.5); otherwise the flat per-request row.",
    outputType: "audio",
    creditCost: creditBandFor("text-to-speech"),
    // The ids the route takes (`provider` on /v1/text-to-speech) and the model
    // catalog lists — never ElevenLabs' own wire names (eleven_v3 …), which the
    // route rejects. The legacy `elevenlabs` alias stays accepted but is not
    // advertised: it is not a catalog model.
    providers: TTS_CATALOG_PROVIDERS,
    inputSchema: {
      fields: [
        { key: "text", type: "text", required: true },
        { key: "voiceId", type: "text" },
        { key: "provider", type: "select", options: TTS_CATALOG_PROVIDERS },
        // Continuity across clips: the lines spoken just before / after this one (context, not spoken).
        { key: "previousText", type: "text" },
        { key: "nextText", type: "text" },
        // The file (decided 2026-11-13): MP3 128 kbps (the default), MP3 192 kbps or WAV 24 kHz, on every model.
        { key: "outputFormat", type: "select", options: [...TTS_OUTPUT_FORMATS] },
      ],
    },
  },
  {
    // Suno is NOT reachable through this node — it runs through the dedicated
    // suno-* nodes on a separate client path (docs/nodes/ai-audio/generate-music.md:30).
    // `providers` is derived from the shared MUSIC_PROVIDERS list, and NO literal
    // creditCost is declared: a declared one short-circuits getEnrichedRegistry()
    // (:1253), which is how /v1/nodes came to advertise "7-13" for a
    // 180-credit node.
    type: "generate-music",
    label: "Generate Music",
    category: "ai-audio",
    description: "Generate music from a text prompt with MiniMax.",
    outputType: "audio",
    providers: [...MUSIC_PROVIDERS],
  },
  {
    type: "suno-voice",
    label: "Suno Voice Persona",
    category: "ai-audio",
    description:
      "Create a custom Suno voice persona from a short recording. Configured once via a setup modal that runs the 2-step KIE voice/validate + voice/generate flow; emits a voiceId for use as personaId in suno-generate / suno-cover / suno-extend.",
    outputType: "none",
    creditCost: creditBandFor("suno-voice"),
  },
  // ---- Additional ai-audio nodes (outputType: AUDIO_OUTPUT_NODE_TYPES in input-resolver.ts; creditCost auto-filled from STATIC_CREDIT_COSTS) ----
  { type: "text-to-audio", label: "Text to Audio", category: "ai-audio", description: "Generate sound effects and ambient audio from a text description using ElevenLabs SFX. Priced per second of audio requested (rounded up; no duration is billed as 5 s).", outputType: "audio", creditCost: creditBandFor("text-to-audio") },
  {
    type: "text-to-dialogue",
    label: "Text to Dialogue",
    category: "ai-audio",
    description: "Generate multi-speaker dialogue audio where each line is spoken by a different voice (ElevenLabs Dialogue v3 by default or Dialogue v4 via `provider`, direct API — any voice: premade, library, or cloned). `stability` is 0–1: v3 takes exactly 0, 0.5 or 1, v4 any value; `similarityBoost` (0–1) is v4 only. Priced under the chosen model's identifier: where length pricing is on, per started 100 characters of the script, at least 8 units (32 credits on either ElevenLabs dialogue model); otherwise flat per request. Its `json` output carries the timings (one segment per line, per-word timings) on both ElevenLabs models. Google's Gemini speech models (`provider` gemini-3-8-flash-lite-tts, gemini-3-8-flash-tts, gemini-3-1-flash-tts, gemini-2-5-pro-tts) voice one or two of their own named voices at their one-speaker rate per character, with no timings: a line's `styleDirection` and `fillerWords` on 3.8, `speakers` (each voice's styleDirection, pace, accent, audioProfile) on 3.1 / 2.5, and `outputFormat` (MP3 or the WAV as rendered) on each. Seed Audio 1.5 (`provider` seed-audio-1-5) takes no script: one `prompt` for the whole scene (every spoken line in double quotes, the sounds and music around them), up to 6 `referenceAudioUrls` voices OR one `referenceImageUrl` scene image, `outputFormat` mp3 or wav; held at 60 s and charged per second delivered (up to 180 s).",
    outputType: "audio",
    creditCost: creditBandFor("text-to-dialogue"),
    inputSchema: {
      fields: [
        { key: "dialogue", type: "json", required: true },
        { key: "provider", type: "select", options: [...DIALOGUE_PROVIDERS, SEED_AUDIO_DIALOGUE_ID] },
        { key: "prompt", type: "text" },
        { key: "referenceAudioUrls", type: "json" },
        { key: "referenceImageUrl", type: "image-url" },
        { key: "stability", type: "number" },
        { key: "similarityBoost", type: "number" },
        { key: "languageCode", type: "text" },
        { key: "seed", type: "number" },
        { key: "applyTextNormalization", type: "select", options: ["auto", "on", "off"] },
        { key: "speakers", type: "json" },
        { key: "fillerWords", type: "boolean" },
        { key: "outputFormat", type: "select", options: [...TTS_OUTPUT_FORMATS] },
      ],
    },
  },
  { type: "audio-isolation", label: "Audio Isolation", category: "ai-audio", description: "Isolate and clean up vocal audio by removing background noise and non-speech elements. Audio (or a video's sound) up to 30 minutes, priced per started 10 seconds.", outputType: "audio", creditCost: creditBandFor("audio-isolation") },
  {
    type: "audio-separation",
    label: "Audio Separation",
    category: "ai-audio",
    description: "Separate ANY audio into vocals + instrumental, or full stems (drums, bass, other, guitar, piano), using Demucs on Replicate. Works on any uploaded or upstream audio, including commercially released recordings that Suno Separate refuses. Seed Audio 1.5 (`provider` seed-audio-1-5-separation) splits 2-360 s of MP3 or WAV into dialogue or vocals (vocals), music (instrumental) and sound effects (other), or into the tracks a `prompt` describes, MP3 or WAV.",
    outputType: "audio",
    creditCost: creditBandFor("audio-separation"),
    capabilities: ["audio-to-audio", "multi-stem-output"],
    inputSchema: {
      fields: [
        { key: "audioUrl", type: "audio-url", required: true },
        { key: "provider", type: "select", options: [...AUDIO_SEPARATION_PROVIDERS] },
        { key: "mode", type: "string" },
        { key: "quality", type: "string" },
        { key: "prompt", type: "text" },
        { key: "outputFormat", type: "select", options: [...SEED_AUDIO_OUTPUT_FORMATS] },
      ],
    },
  },
  {
    type: "voice-changer",
    label: "Voice Changer",
    category: "ai-audio",
    description: "Replace the voice in an audio recording — or in an entire talking video — with a different voice, preserving the original emotion, cadence, and timing. Audio in → audio out; video in → revoiced video out (plus the new audio track). Video wins when both inputs are wired. Audio (or a video's sound) up to 5 minutes, priced per started 10 seconds.",
    outputType: "audio",
    creditCost: creditBandFor("voice-changer"),
    capabilities: ["audio-to-audio", "video-revoice", "dual-output-handles"],
    inputSchema: {
      fields: [
        { key: "audioUrl", type: "audio-url" },
        { key: "videoUrl", type: "video-url" },
        { key: "voiceId", type: "string", required: true },
        { key: "model", type: "select", options: [...VOICE_CHANGER_MODEL_IDS] },
        { key: "removeBackgroundNoise", type: "boolean" },
      ],
    },
  },
  {
    type: "voice-changer-pro",
    label: "Voice Changer Pro",
    category: "ai-audio",
    description: "Detect each speaker in a multi-speaker recording and replace each one's voice independently, preserving words, timing and lip-sync. Provide an ordered list of target voices — voice N recasts the N-th speaker to talk; a null entry is a keep-slot (that speaker keeps their original voice). Per-voice engine: \"sts\" (default recast), \"v3\" (Re-speak — regenerates the performance from the transcript with eleven_v3) or \"v4\" (Re-speak with eleven_v4 — any stability 0–1, similarity honoured, each line generated with its neighbours as context). Cloud edition only.",
    outputType: "audio",
    // Per started minute of one speech-to-speech voice's stem; Re-speak voices
    // are priced per started 1K characters. See docs/nodes/ai-audio/voice-changer-pro.md.
    creditCost: 60,
    capabilities: ["multi-speaker", "video-revoice", "dual-output-handles"],
    inputSchema: {
      fields: [
        { key: "audioUrl", type: "audio-url" },
        { key: "videoUrl", type: "video-url" },
        // Each entry is a voiceId string OR a per-voice settings object
        // { voiceId, engine?, stability?, similarityBoost?, style?, useSpeakerBoost?, seed?, volumeMode?, volume? }
        // OR null — a keep-slot: that speaker keeps their original voice.
        { key: "orderedVoices", type: "voice[]", required: true },
        { key: "model", type: "select", options: [...VOICE_CHANGER_MODEL_IDS] },
        { key: "preserveBackground", type: "boolean" },
        { key: "separationQuality", type: "select", options: ["fast", "best"] },
        { key: "removeBackgroundNoise", type: "boolean" },
      ],
    },
  },
  {
    type: "dubbing",
    label: "Dubbing",
    category: "ai-audio",
    description: "Translate spoken audio OR video into another language while preserving each speaker's voice. Video in (or a public source link) delivers the dubbed VIDEO plus the dubbed audio track; priced per minute of the dubbed span (max 30 minutes — use the start/end window for longer sources). Seed Audio 1.5 (`provider` seed-audio-1-5-dubbing) dubs a 4-360 s `videoUrl` whose speech is Chinese or English into one of 30 languages, priced per second of the video, MP3 or WAV (`outputFormat`).",
    outputType: "audio",
    inputSchema: {
      fields: [
        { key: "audioUrl", type: "audio-url" },
        { key: "videoUrl", type: "video-url" },
        { key: "sourceUrl", type: "text" },
        { key: "targetLanguage", type: "text", required: true },
        { key: "provider", type: "select", options: [...DUBBING_PROVIDERS] },
        { key: "outputFormat", type: "select", options: [...SEED_AUDIO_OUTPUT_FORMATS] },
        { key: "sourceLanguage", type: "text" },
        { key: "numSpeakers", type: "number" },
        { key: "disableVoiceCloning", type: "boolean" },
        { key: "dropBackgroundAudio", type: "boolean" },
        { key: "startTime", type: "number" },
        { key: "endTime", type: "number" },
        { key: "highestResolution", type: "boolean" },
        { key: "useProfanityFilter", type: "boolean" },
        { key: "targetAccent", type: "text" },
        { key: "watermark", type: "boolean" },
      ],
    },
  },
  { type: "voice-remix", label: "Voice Remix", category: "ai-audio", description: "Generate a voice from a natural language description and hear it speak preview text.", outputType: "audio" },
  { type: "voice-design", label: "Voice Design", category: "ai-audio", description: "Design a custom voice from a description with full parameter controls; a run returns an audio preview, and saving the result keeps it as a voice you can use again.", outputType: "audio" },
  // Suno audio-track nodes (output audio) — suno-music-video is ai-video (above), suno-lyrics / suno-style-boost are ai-text (below).
  { type: "suno-generate", label: "Suno Create Music", category: "ai-audio", description: "Full song generation using Suno AI with extensive creative controls.", outputType: "audio" },
  { type: "suno-cover", label: "Suno Cover", category: "ai-audio", description: "Create a cover version of an existing audio track using Suno AI.", outputType: "audio" },
  { type: "suno-extend", label: "Suno Extend", category: "ai-audio", description: "Extend an existing Suno-generated track by continuing from a specified timestamp.", outputType: "audio" },
  { type: "suno-separate", label: "Suno Separate Stems", category: "ai-audio", description: "Separate any audio with Suno — a Suno track or uploaded/upstream audio — into vocals + instrumental, full stems, or one named instrument (alone and the song without it). Suno refuses commercially released recordings; optionally falls back to Demucs.", outputType: "audio" },
  { type: "suno-mashup", label: "Suno Mashup", category: "ai-audio", description: "Blend two songs into one mashup using Suno AI. `vocals` picks what it sings: both songs' own words (`songs`, default), one song's (`song1` / `song2`), none (`music-only`) or your own (`lyrics`). `linesPerTurn` (2, 4 or 8, default 4) sets how many lines each song sings before the other.", outputType: "audio" },
  { type: "suno-replace-section", label: "Suno Replace Section", category: "ai-audio", description: "Replace a specific time range within a Suno-generated track with new content.", outputType: "audio" },
  { type: "suno-add-instrumental", label: "Suno Add Instrumental", category: "ai-audio", description: "Add an AI-generated instrumental backing track to an existing vocal track.", outputType: "audio" },
  { type: "suno-add-vocals", label: "Suno Add Vocals", category: "ai-audio", description: "Add AI-generated vocals to an existing instrumental track.", outputType: "audio" },
  { type: "suno-convert-wav", label: "Suno Convert WAV", category: "ai-audio", description: "Convert a Suno-generated MP3 audio track to lossless WAV format.", outputType: "audio" },
  { type: "suno-upload-extend", label: "Suno Upload & Extend", category: "ai-audio", description: "Extend any audio file (not limited to Suno-generated tracks) using Suno AI.", outputType: "audio" },
  // Suno text nodes (output text) — input-resolver TEXT_SOURCE_NODE_TYPES.
  { type: "suno-lyrics", label: "Suno Lyrics", category: "ai-text", description: "Generate song lyrics from a text prompt using Suno AI.", outputType: "text" },
  { type: "suno-style-boost", label: "Suno Style Boost", category: "ai-text", description: "Enhance and refine the style of lyrics or text content using Suno AI.", outputType: "text" },
  {
    type: "llm-chat",
    label: "Generate Text - Any LLM",
    category: "ai-text",
    description: "LLM text generation from a prompt (+ optional image/video/audio refs, and PDF documents on a model that reads files: referenceFileUrls). Stream-capable. Two outputs: full text and a fan-out item list split on ===NEXT===.",
    outputType: "text",
    creditCost: creditBandFor("llm-chat"),
  },
  {
    type: "generate-script",
    label: "Generate Script",
    category: "ai-text",
    // outputType: structured GeneratedScript (docs) — execution-graph TEXT_SOURCE_TYPES.
    description: "AI-powered multi-scene script generation with cinematography details, character actions, and structured scene breakdowns.",
    outputType: "text",
    creditCost: creditBandFor("generate-script"),
  },
  {
    type: "content-recipe",
    label: "Content Recipe",
    category: "ai-text",
    // Cloud-only (a private plugin runs it). One structured model call over one
    // post's material — a Video Analysis result, a scraped post, or text.
    // Outputs: `json` (the recipe object) and `text` (the readable recipe).
    description:
      "Why a post worked, as a reusable recipe: the hook (what is said, written and seen in the first 3 seconds), a format label with confidence, timed beats, why it works, CTA, sound and pace. Reads a Video Analysis, a scraped post or text; wire the Video URL node into Source post to cite the link.",
    outputType: "data",
    creditCost: creditBandFor("content-recipe"),
    inputSchema: {
      fields: [
        { key: "llmModel", type: "string" },
        { key: "focus", type: "string" },
        { key: "sourceUrl", type: "string" },
      ],
    },
  },
  {
    type: "content-ideas",
    label: "Content Ideas",
    category: "ai-text",
    // Cloud-only (a private plugin runs it). Folds every recipe wired into
    // `recipes`; emits one creative brief per idea on listResults, so the node
    // after it runs once per idea (FAN_OUT_EACH_TYPES).
    description:
      "Turn one or more Content Recipes plus a brand profile into concrete post ideas — hook, format, beats, shot list, why it fits the brand, and the post that inspired it. Borrows structure, never the original's words, footage, music or faces. Emits a list: the next node runs once per idea.",
    outputType: "text",
    creditCost: creditBandFor("content-ideas"),
    inputSchema: {
      fields: [
        { key: "brand", type: "string" },
        { key: "count", type: "number" },
        { key: "language", type: "string" },
        { key: "llmModel", type: "string" },
      ],
    },
  },
  {
    type: "image-to-text",
    label: "Describe Image",
    category: "ai-text",
    // outputType: text (docs: "output is text, not an image") — input-resolver TEXT_SOURCE_NODE_TYPES.
    description: "Extract a text description from an image using Claude Sonnet vision, with configurable detail levels.",
    outputType: "text",
    // Flat 1cr across LLM tiers (image-to-text / :economy / :premium all = 1) — auto-filled from STATIC_CREDIT_COSTS.
  },
  {
    type: "describe-to-picker",
    label: "Describe to Picker",
    category: "ai-text",
    description: "Analyze an image with a vision LLM and emit catalog-valid picker JSON (Person) to auto-fill a parameter picker.",
    outputType: "data",
    creditCost: creditBandFor("describe-to-picker"),
  },
  {
    type: "transcribe",
    label: "Transcribe",
    category: "ai-text",
    // outputType: text — the PRIMARY output (input-resolver TEXT_SOURCE_NODE_TYPES;
    // `{Label}` refs resolve the plain transcript). A second `json` handle emits
    // the normalized Transcript (word/segment timings); the descriptor carries a
    // single primary type, same as video-analysis (json+text) declaring "data".
    description: "Convert spoken audio to text (plain transcript on `text`, a normalized Transcript with word/segment timings on `json`), with optional speaker diarization and audio event tagging, or translate it. Four engines: `elevenlabs-stt` (Scribe — always word-level, the one lane that tags audio events), `incredibly-fast-whisper` (word timings on request), `whisper` (no word timings at all) and `nemotron-3-5-transcribe` (NVIDIA, 40 languages detected automatically; word timings with a speaker per word on request, or a translation to or from English with `targetLanguage` — never both; priced per started minute of the file, up to 60 minutes and 200 MB).",
    outputType: "text",
    creditCost: creditBandFor("transcribe"),
    providers: [...TRANSCRIBE_PROVIDERS],
  },
  {
    type: "qa-check",
    label: "QA Check",
    category: "ai-text",
    description: "LLM quality gate — scores upstream text 0.0-1.0 against a check type (content / quality / consistency / safety) and returns score + approved + reason. Flat 1cr across LLM tiers (qa-check / :economy / :premium all = 1).",
    outputType: "text",
  },
  {
    type: "forced-alignment",
    label: "Forced Alignment",
    category: "ai-audio",
    // outputType: data — node is in input-resolver TEXT_SOURCE_NODE_TYPES, but its output is
    // JSON word-level timestamps (docs: "data-producing node — it outputs timing information,
    // not audio"). Overridden to "data" per the image-critic precedent (also in
    // TEXT_SOURCE_NODE_TYPES, registry classifies as data).
    description: "Generate word-level timestamps by aligning a transcript to its corresponding audio.",
    outputType: "data",
    creditCost: creditBandFor("forced-alignment"),
  },

  {
    type: "face-swap",
    label: "Face Swap",
    category: "ai-video",
    description: "Replace the face in a video with a face from a reference image.",
    outputType: "video",
    creditCost: creditBandFor("face-swap"),
    providers: ["roop"],
    inputSchema: {
      fields: [
        { key: "faceImageUrl", type: "image-url", required: true },
        { key: "videoUrl", type: "video-url", required: true },
      ],
    },
  },
  {
    type: "video-retake",
    label: "Retake Video",
    category: "ai-video",
    description:
      "Replace a portion of an existing video — audio only, video only, or both — using Lightricks LTX 2.3 Pro's `retake` task. Billed per second of replaced material.",
    outputType: "video",
    creditCost: creditBandFor("video-retake"),
    providers: ["ltx-2.3-pro"],
    capabilities: ["partial-replace", "audio-only", "video-only", "audio-and-video"],
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        { key: "prompt", type: "text" },
        { key: "retakeStartTime", type: "number", required: true },
        { key: "retakeDuration", type: "number", required: true },
        { key: "retakeMode", type: "select", required: true, options: ["replace_audio", "replace_video", "replace_audio_and_video"] },
        { key: "aspectRatio", type: "select", options: ["16:9", "9:16"] },
        { key: "fps", type: "select", options: ["24", "25", "48", "50"] },
        { key: "generateAudio", type: "boolean" },
      ],
    },
  },
  // ---- Additional ai-video nodes (outputType: VIDEO_OUTPUT_NODE_TYPES in input-resolver.ts) ----
  {
    type: "video-to-video",
    label: "Video to Video",
    category: "ai-video",
    description: "Transform existing video using AI with a text prompt.",
    outputType: "video",
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        { key: "prompt", type: "text" },
      ],
    },
  },
  {
    type: "switchx",
    label: "Relight & Switch",
    category: "ai-video",
    description:
      "Relight a video and switch/composite elements, driven by the original pixels: source video + alpha mask (auto/fill/select/custom) + reference image and/or prompt. Powered by Beeble SwitchX.",
    outputType: "video",
    providers: ["beeble-switchx"],
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        { key: "referenceImageUrl", type: "image-url" },
        { key: "maskUrl", type: "image-url" },
        { key: "prompt", type: "text" },
        { key: "alphaMode", type: "select", options: ["auto", "fill", "select", "custom"] },
        { key: "maxResolution", type: "select", options: ["720", "1080"] },
        { key: "alphaKeyframeIndex", type: "number" },
        { key: "seed", type: "number" },
      ],
    },
  },
  {
    type: "lip-sync",
    label: "Lip Sync",
    category: "ai-video",
    description: "Sync audio to a character's face to create a talking head video.",
    outputType: "video",
    providers: [...LIP_SYNC_PROVIDERS],
    inputSchema: {
      fields: [
        { key: "imageUrl", type: "image-url" },
        { key: "videoUrl", type: "video-url" },
        { key: "audioUrl", type: "audio-url", required: true },
        { key: "provider", type: "select", options: [...LIP_SYNC_PROVIDERS] },
        { key: "prompt", type: "text" },
        // Every resolution some Lip Sync model offers (`lipSyncResolutions`, the panel's table).
        { key: "resolution", type: "select", options: [...lipSyncResolutions()] },
        { key: "fastMode", type: "boolean" },
        { key: "seed", type: "number" },
      ],
    },
  },
  {
    type: "speech-to-video",
    label: "Speech to Video",
    category: "ai-video",
    description: "Generate video driven by speech audio input using Wan 2.2.",
    outputType: "video",
    creditCost: creditBandFor("speech-to-video"),
    inputSchema: {
      fields: [
        { key: "imageUrl", type: "image-url" },
        { key: "audioUrl", type: "audio-url", required: true },
        { key: "prompt", type: "text" },
      ],
    },
  },
  {
    type: "ai-avatar",
    label: "AI Avatar",
    category: "ai-video",
    description: "Generate a talking-avatar video from a HeyGen avatar + voice + script, or wired audio.",
    outputType: "video",
    // Duration-bucketed (heygen-<engine>:<resolution>:<bucket>s in STATIC_CREDIT_COSTS):
    // the band spans the WHOLE hold table, cheapest engine/resolution at the
    // shortest bucket to priciest at the 900s ceiling. The real charge is
    // metered at commit from the delivered clip and any surplus refunded.
    creditCost: creditBandFor("ai-avatar"),
    providers: ["heygen"],
    capabilities: ["text-to-speech", "audio-input", "captions"],
    inputSchema: {
      fields: [
        // avatarSource determines which of the two source paths is active.
        // When avatarSource="image", avatarId is omitted and imageUrl is used.
        { key: "avatarSource", type: "select", options: ["avatar", "image"] },
        { key: "avatarId", type: "text", required: false },
        { key: "imageUrl", type: "image-url" },
        { key: "speechMode", type: "select", required: true, options: ["text", "audio"] },
        { key: "script", type: "text" },
        { key: "voiceId", type: "text" },
        { key: "audioUrl", type: "audio-url" },
        { key: "engine", type: "select", options: ["avatar-iv", "avatar-v"] },
        { key: "resolution", type: "select", options: ["720p", "1080p", "4k"] },
        { key: "aspectRatio", type: "select", options: ["16:9", "9:16"] },
      ],
    },
  },
  {
    type: "cinematic-avatar",
    label: "Cinematic Avatar",
    category: "ai-video",
    description:
      "Generate a cinematic, prompt-driven avatar clip from 1-3 HeyGen avatar looks (generative Seedance pipeline). No script/voice — the prompt IS the direction.",
    outputType: "video",
    // Duration × resolution tiered (cinematic-avatar:<resolution>:<durationSec>s in
    // STATIC_CREDIT_COSTS): 2 resolutions × 12 exact durations (4-15s), so the
    // band runs 720p:4s → 1080p:15s.
    creditCost: creditBandFor("cinematic-avatar"),
    providers: ["heygen"],
    capabilities: ["prompt-driven", "multi-avatar-look"],
    inputSchema: {
      fields: [
        { key: "prompt", type: "text", required: true },
        // 1-3 catalog avatar look ids (string array; same /v3/avatars/looks picker).
        { key: "avatarLooks", type: "text", required: true },
        { key: "duration", type: "number" },
        { key: "aspectRatio", type: "select", options: ["16:9", "9:16", "1:1"] },
        { key: "resolution", type: "select", options: ["720p", "1080p"] },
        { key: "enhancePrompt", type: "boolean" },
      ],
    },
  },
  {
    type: "motion-transfer",
    label: "Motion Transfer",
    category: "ai-video",
    description: "Apply motion from a reference video to a static character image.",
    outputType: "video",
    creditCost: creditBandFor("motion-transfer"),
  },
  {
    type: "video-upscale",
    label: "Upscale Video",
    category: "ai-video",
    description: "Upscale a video to 720p, 1080p or 4K at 15–60 fps with Topaz, or a clip of up to 60 s to 1080p, 2K or 4K with Nodaro Video Upscale (where offered), re-render a VEO generation at 1080p or 4K, or finalize a Seedance 2.5 draft at 1080p (same take).",
    outputType: "video",
  },
  {
    type: "extend-video",
    label: "Extend Video",
    category: "ai-video",
    description: "Continue a generated video with a new prompt direction.",
    outputType: "video",
  },
  {
    type: "suno-music-video",
    label: "Suno Music Video",
    category: "ai-video",
    description: "Generate a music video for a Suno-generated track.",
    outputType: "video",
  },

  {
    type: "video-mask",
    label: "Video Mask",
    category: "ai-video",
    description:
      "Track a subject described in plain text through a video and output a black-and-white mask video (white = the subject), using SAM 3.1 (default) or SAM 3 (half the price). Credit cost scales with the clip's length at 30 fps — one row per model and length (`sam-3.1-video:<bucket>s` / `sam-3-video:<bucket>s`, up to 300 s; long clips are segmented in 60-second chunks). Pair it with Mask Composite to put the subject over another video.",
    outputType: "video",
    creditCost: creditBandFor("video-mask"),
    providers: ["sam-3.1", "sam-3"],
    capabilities: ["segmentation", "video-matting"],
    inputSchema: {
      fields: [
        { key: "videoUrl", type: "video-url", required: true },
        { key: "prompt", type: "text", required: true },
      ],
    },
  },
  {
    type: "generate-mask",
    label: "Generate Mask",
    category: "ai-image",
    description: "Produce a binary segmentation mask for a subject described by a text prompt (Grounded SAM).",
    outputType: "image",
    creditCost: creditBandFor("generate-mask"),
    providers: ["grounded-sam"],
    capabilities: ["segmentation", "inpainting-prep"],
    inputSchema: {
      fields: [
        { key: "imageUrl", type: "image-url", required: true },
        { key: "prompt", type: "text", required: true },
      ],
    },
  },
  {
    type: "paint-mask",
    label: "Paint Mask",
    category: "processing",
    description: "Hand-paint a mask over a connected image in the editor; emits the painted mask PNG (white = edit, black = preserve) for any mask input. Source node — never executes; optionally seeded by a Generate Mask output for hand-refinement.",
    outputType: "image",
    creditCost: 0,
    capabilities: ["inpainting-prep", "manual"],
    inputSchema: {
      fields: [
        { key: "maskUrl", type: "image-url" },
      ],
    },
  },
  // ---- Additional ai-image nodes (creditCost auto-filled from STATIC_CREDIT_COSTS; per-provider variable pricing) ----
  { type: "modify-image", label: "Modify Image", category: "ai-image", description: "Transform an existing image with a text prompt across 20+ image-to-image / editing providers (Flux, GPT Image, Ideogram, Nano Banana, Qwen, Seedream, + Nano Banana Edit). Migrated successor of edit-image.", outputType: "image", creditCost: creditBandFor("modify-image") },
  { type: "upscale-image", label: "Upscale Image", category: "ai-image", description: "Increase image resolution with Recraft Upscale, Topaz Upscale (1x / 2x / 4x factor), Nodaro Image Upscale (1x to 8x) or Nano Banana 3 Upscale (a 2K / 4K / 8K target size). No prompt — pure enhancement utility.", outputType: "image", creditCost: creditBandFor("upscale-image") },
  { type: "remove-background", label: "Remove Background", category: "ai-image", description: "Remove the background from an image and output a transparent PNG (Recraft).", outputType: "image", creditCost: creditBandFor("remove-background") },

  {
    type: "image-critic",
    label: "Image Critic",
    category: "processing",
    description: "Score an image on realism / character consistency / prompt adherence / anatomy / aesthetic / style match via VLM. Two output handles (approved/rejected) for self-correction loops.",
    outputType: "data",
    creditCost: creditBandFor("image-critic"),
    inputSchema: {
      fields: [
        { key: "imageUrl", type: "image-url", required: true },
        { key: "mode", type: "select", required: true, options: ["character-consistency", "realism", "prompt-adherence", "anatomy", "aesthetic", "style-match", "all"] },
        { key: "threshold", type: "number" },
        { key: "prompt", type: "text" },
        { key: "referenceImageUrl", type: "image-url" },
      ],
    },
    capabilities: ["dual-output-handles", "vlm-based"],
  },

  { type: "combine-videos", label: "Combine Videos", category: "processing", description: "Concatenate multiple videos with transitions, audio handling, boundary trims, and smart cut. Clips are conformed to their most common source frame rate (a tie goes to the higher); where smart cut finds a match it replaces the fixed boundary trims at that boundary.", outputType: "video", inputSchema: { fields: [
    { key: "videoUrls", type: "video-url-array", required: true },
    { key: "transition", type: "text" },
    { key: "transitionDuration", type: "number" },
    { key: "audioMode", type: "select", options: ["keep", "crossfade", "remove"] },
    { key: "audioCrossfadeCurve", type: "text" },
    { key: "audioCrossfadeDuration", type: "number" },
    { key: "smartCutEnabled", type: "boolean" },
    { key: "smartCutMode", type: "select", options: ["best-pair", "preroll-keep-prev", "preroll-keep-next"] },
    { key: "smartCutFramesPrev", type: "number" },
    { key: "smartCutFramesNext", type: "number" },
    { key: "trimStartFrames", type: "number" },
    { key: "trimEndFrames", type: "number" },
  ] } },
  { type: "apply-edl", label: "Apply EDL", category: "processing", description: "Render an edit decision list (EDL) into ONE media file (video OR audio, per `output`). The EDL's segment order is the output timeline; each segment names a source time-window on the master clock. Hard-cut boundaries abut, crossfade boundaries overlap (the rendered length is the overlap-compressed duration). When a transcript is wired, it is remapped through the cut on the `json` output handle so downstream captions stay aligned. Media resolves from each EdlSource.url; `sources` positionally overrides those URLs. Priced per minute of rendered output. Local ffmpeg, keyless.", outputType: "video", creditCost: "per-minute", inputSchema: { fields: [
    { key: "edl", type: "json", required: true },
    { key: "transcript", type: "json" },
    { key: "sources", type: "video-url-array" },
    { key: "output", type: "select", options: ["video", "audio"] },
    { key: "quality", type: "select", options: ["proxy", "final"] },
    { key: "crossfadeMs", type: "number" },
  ] } },
  {
    type: "speaker-view",
    label: "Speaker View",
    category: "processing",
    // outputType: video — the rendered cut on the default handle; its `json`
    // handle is the EDL as it drew it (turns split, layouts written), NOT a
    // Transcript; its `transcript` handle is the wired transcript remapped
    // through that edit (decided 2026-10-08). Nodaro-EXCLUSIVE (relayed). Priced per output minute in two
    // tiers by how many speakers it shows at once (C4, decided 2026-10-10; lib/speaker-view-plan.ts).
    description:
      "Render an edit with its speakers on screen: a layout (single, side by side, stacked, grid, picture-in-picture, or Camera Switch's hints), a switch at each speaker change (cut, pan, zoom, crossfade) and an emphasis on who is speaking (scale, border, dim). Wire an EDL (Edit Plan's or Camera Switch's) and a diarized transcript, or a plain video into `video` (instead of the EDL, never both) with the diarized transcript required; the clip is cut whole at the speakers' turns and defaults to 9:16, priced at the clip's measured length. Emits the video, the EDL as drawn on `json`, and the transcript remapped through that edit on `transcript` (what Add Captions reads). Wire Speaker Frames' face tracks into `tracks` and each speaker's crop follows their face (`motion`: glide, or static per segment). Priced per minute of rendered output: up to two speakers on screen at once and no zoom is the standard rate, three to six or any zoom the complex rate; a preview (`quality: proxy`) costs less than a final.",
    outputType: "video",
    creditCost: "per-minute",
    inputSchema: {
      fields: [
        // Exactly one of `edl` and `videoUrl` (decided 2026-10-11): a bare video
        // is cut whole at the speakers' turns, and then `transcript` is required.
        { key: "edl", type: "json" },
        { key: "videoUrl", type: "string" },
        { key: "transcript", type: "json" },
        { key: "targetAspect", type: "select", options: ["16:9", "9:16", "1:1", "4:5"] },
        { key: "layout", type: "select", options: ["auto", "single", "side-by-side", "stacked", "grid", "pip"] },
        // The route's own keys, as `nodes run` posts them: `{ type, durationMs? }`
        // and `{ style, durationMs? }` (the node data's flat `switchType` /
        // `emphasisStyle` are renamed on the way, by speakerViewWireSettings).
        { key: "switch", type: "object" },
        { key: "emphasis", type: "object" },
        { key: "accentColor", type: "string" },
        { key: "speakerRegions", type: "object" },
        { key: "quality", type: "select", options: ["proxy", "final"] },
        // P3.9: how tracked slots move. The face tracks themselves come only
        // from Speaker Frames' `tracks` wire (§5), never from a data field.
        { key: "motion", type: "select", options: ["static", "glide"] },
        // `requireFaces` is node data a workflow run reads (a wired Video), not a key the route takes.
      ],
    },
  },
  {
    type: "speaker-frames",
    label: "Speaker Frames",
    category: "processing",
    // outputType: data — its `tracks` handle (json) is the stored face-track file's
    // descriptor (url, sha256, bytes, per-track summaries; P3-22), what Speaker
    // View's tracked framing reads. Nodaro-EXCLUSIVE (relayed from a connected
    // self-host as detection proxies). Priced per started block of 1,000
    // sampled frames, one rate for every footage class (P3.7, decided
    // 2026-10-16; lib/speaker-frames-plan.ts).
    description:
      "Find where each speaker's face is, over time, on every camera of an edit. Wire an EDL (Edit Plan's or Camera Switch's; a clip pack runs once over all its clips) or a single video, and the same renamed transcript Camera Switch outputs; it samples only the footage the edit keeps (plus 2 s each side) at 2 frames per second, on the cameras you leave ticked. Emits the face tracks as a stored file's descriptor on `tracks`. Priced per started block of 1,000 sampled frames, at least one block per run: reserved from the frames the server counts when the run starts (the edit's spans on the ticked cameras, or a bare video's measured length) and charged on the frames actually sampled. Tracks follow each face but aren't named after a speaker yet — Speaker View uses your drawn regions, or asks which face is whom.",
    outputType: "data",
    creditCost: "per-1000-frames",
    inputSchema: {
      fields: [
        { key: "edl", type: "json" },
        { key: "videoUrl", type: "string" },
        { key: "transcript", type: "json" },
        { key: "excludeSourceIds", type: "object" },
        // `trackAssignments` is node data (who each track is), not a key the route takes.
      ],
    },
  },
  {
    type: "assemble-narrated-video",
    label: "Assemble Narrated Video",
    category: "processing",
    outputType: "video",
    creditCost: creditBandFor("assemble-narrated-video"),
    description: "Fit N ordered (clip, voice) blocks into one MP4: center short voice, slow-to-fit long voice, never crop audio.",
  },
  { type: "image-collage", label: "Image Collage", category: "processing", description: "Composite N images into one 2K/4K image with a smart (justified) or grid layout. No image is cropped — smart floats the output height; grid letterboxes. Per-image size hints via imageSizes (0 auto / 1 big / 2 medium / 3 small, index-aligned with imageUrls; relative, smart layout only). Storyboard badges: set numbered to stamp 1-based sequence numbers, and imageLabels for per-image captions, at each image's top-left corner — or top-right via badgePosition (rendered as \"3 · Close-up\"). Local ffmpeg — priced by resolution (see the credit cost band; 4K is the dearer tier).", outputType: "image", creditCost: creditBandFor("image-collage"), inputSchema: { fields: [
    { key: "imageUrls", type: "image-url-array", required: true },
    { key: "imageSizes", type: "number-array" },
    { key: "numbered", type: "boolean" },
    { key: "imageLabels", type: "string-array" },
    { key: "badgePosition", type: "select", options: ["top-left", "top-right"] },
    { key: "layout", type: "select", options: ["smart", "grid"] },
    { key: "resolution", type: "select", options: ["2K", "4K"] },
    { key: "aspectRatio", type: "select", options: ["1:1", "4:3", "3:2", "16:9", "21:9", "4:5", "3:4", "2:3", "9:16"] },
    { key: "gap", type: "number" },
    { key: "backgroundColor", type: "text" },
  ] } },
  { type: "image-overlay", label: "Image Overlay", category: "processing", description: "Place up to 12 layers — wired pictures (logo, badge, cut-out), real text from bundled fonts (kind text), QR codes (kind qr) and flat shapes (kind shape) — on a base image, pixel-exactly. Each layer has an anchor (9 positions), x/y offset and width in PERCENT of the base image (so the same node works on a 1K preview and a 4K render), optional explicit height, opacity, rotation (any angle), blend mode (over / multiply / screen), fit, drop shadow and rounded corners. SVG logos are rasterised at the target size (crisp). Output keeps the base image's pixel size unless an output canvas is set. Local sharp — no AI, deterministic. Base image ← the image handle; layers ← overlay, overlay2 … overlay12 (index-aligned with layers[]; zIndex reorders the stack); a QR layer with qr.fromInput takes its link from the qrText text handle (a Text node, a List column — one QR per row in a batch). Outputs: image (the composite), mask, and one variant:<platformId> handle per platform in variants[] (e.g. variant:x-header, variant:youtube-thumbnail) so each platform render feeds its own publisher in the same run. Price: 10 credits + 2 per platform in variants[].", outputType: "image", creditCost: 10, inputSchema: { fields: [
    { key: "imageUrl", type: "image-url", required: true },
    { key: "layers", type: "json", required: true },
    { key: "canvas", type: "json" },
    { key: "baseFit", type: "select", options: ["contain", "cover"] },
    { key: "outputFormat", type: "select", options: ["png", "jpg", "webp"] },
    { key: "variants", type: "string-array", options: [...OVERLAY_PLATFORM_IDS] },
    { key: "qrText", type: "text" },
    { key: "maskMode", type: "select", options: ["none", "layers", "around", "outside"] },
    { key: "maskSpread", type: "number" },
  ] } },
  { type: "video-overlay", label: "Video Overlay", category: "processing", description: "Place up to 20 timed layers — images (logos, product shots, screenshots, cards) or up to 2 videos — over a video in one local FFmpeg pass. Each layer carries one source, imageUrl or videoUrl, start / end seconds (no end = to the end of the video) and a placement: a preset (card · corner-badge with a corner · full-frame) or a box in PERCENT of the output frame (anchor, x, y, width, optional height, fit contain / cover), plus opacity, animate (0.15 s fade and slight scale; default on for an image, off for a video) and zIndex. An explicit box field overrides the preset; a layer with neither is a corner badge (bottom-right, or the corner it names). A video layer plays from its first frame at its start and holds its last frame until its window ends; it is silent unless it sets sound.volume (0–1), which mixes it with the base's audio — with no sound set, the base audio is kept untouched. Base video ← the video handle; layer images or videos ← overlay, overlay2 … overlay12 (index-aligned with layers[]; layers 13 and up carry an imageUrl or a videoUrl). Optional outputAspect (16:9 / 9:16 / 1:1 / 4:5) with baseFit, backgroundColor and baseBox (where the base sits, in the layer box vocabulary); without it the output keeps the video's own size and frame rate. Optional layout writes the boxes: video-bottom / video-top (the base whole against that edge), stack-whole / stack-filled (the base above the first video layer, whole or cropped to half each), pip (the first video layer in a corner); every layout but pip needs an outputAspect. Layers past the end are clipped or skipped and an animated image renders its first frame — both reported in the output's warnings[]. Priced by what it carries: an image-only run is one `video-overlay` row, whatever its layers or length; a run with a video layer is one `video-overlay:video` row per started 5 s of the output (the base's length), and its base may be up to 60 s — measured before anything is charged, and quoted at 60 s while not known.", outputType: "video", creditCost: creditBandFor("video-overlay"), inputSchema: { fields: [
    { key: "videoUrl", type: "video-url", required: true },
    { key: "layers", type: "json", required: true },
    { key: "outputAspect", type: "select", options: [...VIDEO_OVERLAY_OUTPUT_ASPECTS] },
    { key: "baseFit", type: "select", options: [...VIDEO_OVERLAY_FITS] },
    { key: "backgroundColor", type: "text" },
    { key: "baseBox", type: "json" },
    { key: "layout", type: "select", options: [...VIDEO_OVERLAY_LAYOUT_IDS] },
  ] } },
  { type: "merge-video-audio", label: "Merge Video + Audio", category: "processing", description: "Mux a video and an audio track.", outputType: "video" },
  // Replace Audio (Nodaro Cloud only): the run is served by the cloud plugin at
  // POST /v1/replace-audio, which prices it per run by mode and music source.
  { type: "replace-audio", label: "Replace Audio", category: "processing", description: "Keep a video's speech and replace its music, as one run: the speech is separated from the rest, the new music (a file, or a track made from a prompt) dips under it, and the mix replaces the video's sound. Or replace all the sound. Nodaro Cloud only.", outputType: "video", inputSchema: { fields: [
    { key: "videoUrl", type: "video-url", required: true },
    { key: "musicUrl", type: "audio-url" },
    { key: "musicPrompt", type: "text" },
    { key: "mode", type: "select", options: ["keep-speech", "replace-all"] },
    { key: "musicVolume", type: "number" },
    { key: "speechVolume", type: "number" },
    { key: "duckAmount", type: "number" },
  ] } },
  { type: "still-to-video", label: "Still to Video", category: "processing", description: "Turn one still image + one audio track into an MP4 with an optional motion effect (zoom / pan / Ken Burns). Priced by audio duration and resolution. The output duration is the audio's duration (no duration field).", outputType: "video", creditCost: "per-minute", inputSchema: { fields: [
    { key: "imageUrl", type: "image-url", required: true },
    { key: "audioUrl", type: "audio-url", required: true },
    { key: "motion", type: "select", options: ["none", "zoom-in", "zoom-out", "pan-left", "pan-right", "ken-burns"] },
    { key: "intensity", type: "number" },
    { key: "resolution", type: "select", options: ["720p", "1080p", "4K"] },
    { key: "aspectRatio", type: "select", options: ["16:9", "9:16", "1:1", "4:3"] },
    { key: "fps", type: "select", options: ["24", "30"] },
    { key: "fit", type: "select", options: ["cover", "contain"] },
    { key: "padColor", type: "text" },
  ] } },
  { type: "slideshow", label: "Slideshow", category: "processing", description: "Turn 2-100 images + one optional audio track into an MP4 slideshow with per-slide motion (zoom / ken-burns / alternate) and transitions. Local FFmpeg — no provider, no GPU, zero credits. Audio wired: the output duration IS the audio's duration (never cropped); unwired: N x perImageDuration, silent output. Per-image duration overrides supported via imageDurations (null = auto).", outputType: "video", creditCost: 0, inputSchema: { fields: [
    { key: "imageUrls", type: "image-url-array", required: true },
    { key: "audioUrl", type: "audio-url" },
    { key: "imageDurations", type: "number-array" },
    { key: "perImageDuration", type: "number" },
    { key: "transition", type: "text" },
    { key: "transitionDuration", type: "number" },
    { key: "motion", type: "select", options: ["none", "zoom-in", "zoom-out", "ken-burns", "alternate"] },
    { key: "intensity", type: "number" },
    { key: "resolution", type: "select", options: ["720p", "1080p", "4K"] },
    { key: "aspectRatio", type: "select", options: ["16:9", "9:16", "1:1", "4:3"] },
    { key: "fps", type: "select", options: ["24", "30"] },
    { key: "fit", type: "select", options: ["cover", "contain"] },
    { key: "padColor", type: "text" },
  ] } },
  { type: "trim-video", label: "Trim Video", category: "processing", description: "Trim a video by start/end seconds.", outputType: "video" },
  { type: "resize-video", label: "Resize Video", category: "processing", description: "Resize a video.", outputType: "video" },
  { type: "extract-frame", label: "Extract Frame", category: "processing", description: "Extract a single frame as an image.", outputType: "image" },
  { type: "add-captions", label: "Add Captions", category: "processing", description: "Burn captions into a video. A plain static subtitle is a cheap FFmpeg drawtext burn; a kinetic style (word-highlight, karaoke, tiktok-words, word-pop, bouncy) — or a subtitle that is styled, per-segment, or timed from a transcript / auto-transcription — renders via Remotion and bills at the higher end of the range.", outputType: "video", creditCost: creditBandFor("add-captions") },
  { type: "speed-ramp", label: "Adjust Speed", category: "processing", description: "Change playback speed (0.05x to 100x), reverse, choose audio treatment (pitch-preserve / pitch-shift / drop), opt into motion-compensated frame interpolation (smooth slow-mo), or define a piecewise speed ramp via segments. FFmpeg only.", outputType: "video", creditCost: creditBandFor("speed-ramp") },
  { type: "split-media", label: "Split into Chunks", category: "processing", description: "Cut a video or audio file into frame-exact parts, each between minPartDuration (default 4 s) and chunkDuration seconds — video parts on the video output, audio parts on the audio output (at most 200 per file). With mode \"shots\", a video is cut into one part per shot at its measured cuts instead (up to 30 minutes and 200 shots). A wire with outputMode \"each\" runs the next node once per part; a wire with no mode passes the part outputChunkIndex names.", outputType: "video" },
  // ---- Additional processing nodes (video → VIDEO_OUTPUT_NODE_TYPES, audio → AUDIO_OUTPUT_NODE_TYPES in input-resolver.ts; creditCost auto-filled from STATIC_CREDIT_COSTS) ----
  { type: "loop-video", label: "Loop Video", category: "processing", description: "Repeat video to reach a target duration or count, with optional smart-loop-cut for seamless seams.", outputType: "video" },
  { type: "mask-composite", label: "Mask Composite", category: "processing", description: "Put a foreground video over a background video through a mask video (white = foreground) — e.g. the subject from Video Mask over a new scene — or pixelate / blur the background itself inside the mask (no foreground). Feather, grow/shrink and invert the mask; fit the background; pick the audio. Local FFmpeg — no provider. Priced per started 5 s of the result (one `mask-composite` row each, up to 300 s).", outputType: "video", creditCost: creditBandFor("mask-composite") },
  { type: "fade-video", label: "Fade Video", category: "processing", description: "Add fade transitions to the beginning and end of video.", outputType: "video" },
  { type: "transcode-video", label: "Transcode Video", category: "processing", description: "Convert video codec, quality, and resolution.", outputType: "video" },
  { type: "social-media-format", label: "Social Media Format", category: "processing", description: "Auto-format video for specific platform specifications.", outputType: "video" },
  { type: "manual-edit", label: "Manual Edit", category: "processing", description: "Open video in a browser-based web editor for manual adjustments.", outputType: "video" },
  { type: "trim-audio", label: "Trim Audio", category: "processing", description: "Extract a section of audio or extract audio from video.", outputType: "audio" },
  { type: "mix-audio", label: "Mix Audio", category: "processing", description: "Blend multiple audio tracks with individual volume control.", outputType: "audio" },
  { type: "combine-audio", label: "Combine Audio", category: "processing", description: "Concatenate audio tracks end-to-end in order, with optional per-segment trim. (Mix Audio layers tracks; this joins them sequentially.)", outputType: "audio" },
  { type: "extract-audio", label: "Extract Audio", category: "processing", description: "Demux the audio track from a video to a standalone MP3.", outputType: "audio" },
  // outputType: data — emits { version, ranges:[{startMs,endMs}], durationMs } JSON on the `json` handle (creditCost auto-filled from STATIC_CREDIT_COSTS).
  { type: "silence-detect", label: "Silence Detect", category: "processing", description: "Detect silent spans in an audio or video track (local FFmpeg silencedetect) and emit them as source-clock ranges.", outputType: "data" },
  { type: "audio-sync", label: "Audio Sync", category: "processing", description: "Measure how far apart the clocks of 2-6 recordings of one conversation are (camera files and/or a master mic), by cross-correlating their audio, so a multicam edit lines up without typed offsets. Wire the recordings (audio or video) into `sources`; `reference` picks the source every offset is measured against (default: the first). Emits { version, reference, offsets: [{ sourceId, offsetMs, confidence, driftMsPerHour }], notes } with referenceMs = sourceMs + offsetMs; drift is measured and warned, never corrected. Priced per source aligned to the reference. Local ffmpeg, keyless.", outputType: "data", creditCost: creditBandFor("audio-sync"), inputSchema: { fields: [
    // The source every offset is measured against: one of the wired sources'
    // node ids. Unset (or no longer wired) → the first source.
    { key: "reference", type: "string" },
  ] } },
  { type: "adjust-volume", label: "Adjust Volume", category: "processing", description: "Change audio volume with optional normalize and fade-in / fade-out transitions (FFmpeg). (creditCost auto-filled from STATIC_CREDIT_COSTS = 1)", outputType: "audio" },
  {
    type: "audio-fx",
    label: "Audio FX",
    category: "processing",
    description: "Apply creative audio effects (FFmpeg) — scenario reverbs (Room, Bathroom, Car, Hall, Concert Hall, Church, Cave, Arena, Outdoor), Telephone, Megaphone, Echo, or Custom (delay + EQ). Places a dry voice into a believable space before mixing onto video.",
    outputType: "audio",
    creditCost: creditBandFor("audio-fx"),
    capabilities: ["audio-to-audio"],
    inputSchema: {
      fields: [
        { key: "audioUrl", type: "audio-url", required: true },
        { key: "preset", type: "string" },
        { key: "mix", type: "number" },
      ],
    },
  },
  {
    type: "pitch-tempo",
    label: "Pitch & Tempo",
    category: "processing",
    description: "Shift pitch by semitones (−12…+12) and change tempo without changing pitch (0.5×–2×), with optional formant preservation — FFmpeg's Rubber Band filter. Audio in → audio out; video in → video out with the picture untouched (tempo is fixed at 1× for video). Priced per started minute of the input, up to 30 minutes.",
    outputType: "audio",
    creditCost: creditBandFor("pitch-tempo"),
    capabilities: ["audio-to-audio"],
    inputSchema: {
      fields: [
        { key: "audioUrl", type: "audio-url" },
        { key: "videoUrl", type: "video-url" },
        { key: "semitones", type: "number" },
        { key: "tempo", type: "number" },
        { key: "preserveFormants", type: "boolean" },
      ],
    },
  },

  {
    type: "render-video", label: "Render Video", category: "composition",
    description: "Render a Remotion composition to MP4. A 3D scene plan is priced by frame size: the flat price up to 1920 px on the longest side, 1.5x above that, 2.5x for a large square frame.",
    outputType: "video", creditCost: creditBandFor("render-video"),
  },
  { type: "after-effects", label: "After Effects", category: "composition", description: "AI-generated post-processing layer.", outputType: "video", creditCost: creditBandFor("after-effects") },
  { type: "motion-graphics", label: "Motion Graphics", category: "composition", description: "AI-generated 2D motion graphics (classic elements or AI-authored Lottie).", outputType: "video", creditCost: creditBandFor("motion-graphics") },
  {
    type: "generate-3d-scene", label: "Generate 3D Scene", category: "composition",
    description: "Generate an editable animated 3D clay scene from a prompt and optional image/video references. Video reference analysis is charged separately.",
    creditCost: creditBandFor("generate-3d-scene"),
    outputType: "data", capabilities: ["supports-reference-image", "supports-reference-video", "editable-3d-scene", "scene3d-embed-v1"],
    inputSchema: { fields: [
      { key: "prompt", type: "string", required: true },
      { key: "engine", type: "string", options: ["basic", "blender-cloud", "blender-local"] },
      { key: "inputAssets", type: "array" },
      { key: "acceptedSceneSchemaVersions", type: "array" },
      { key: "durationSeconds", type: "number" }, { key: "fps", type: "number" },
      { key: "aspectRatio", type: "string" }, { key: "references", type: "array" },
      { key: "llmModel", type: "string" }, { key: "reasoningEffort", type: "string" },
    ] },
  },
  {
    type: "edit-3d-scene", label: "Edit 3D Scene", category: "composition",
    description: "Create a new 3D scene revision from an instruction or deterministic edits; preserve locked objects. Deterministic edits are free; optional video reference analysis is charged separately.",
    creditCost: creditBandFor("edit-3d-scene"),
    outputType: "data", capabilities: ["supports-reference-image", "supports-reference-video", "editable-3d-scene"],
    inputSchema: { fields: [
      { key: "scenePlan", type: "object", required: true },
      { key: "expectedRevisionId", type: "string", required: true },
      { key: "prompt", type: "string" }, { key: "operations", type: "array" },
      { key: "references", type: "array" }, { key: "lockedObjectIds", type: "array" },
      { key: "selectedObjectIds", type: "array" }, { key: "llmModel", type: "string" },
    ] },
  },
  {
    type: "pro-3d-render", label: "3D Render Pro", category: "composition",
    description: "ONE durable operation producing both a 3D scene composition and its rendered MP4. `source` is exactly one of: {kind:'prompt'} to author a new scene from a brief plus optional references; {kind:'scene', revisionId, sourceJobId} to use an existing revision — with no editPrompt this is a render-only export that costs no authoring, with one it revises the scene first; or {kind:'local-export'} where a paired desktop Blender is available. Quote it first at POST /v1/pro-3d-render/quote and submit the returned quoteId. The result carries the MP4, the scene revision, and `shotStills` — one still per shot of the composition, ordered by shotIndex — on the `stills` output handle.",
    // NO number, and no STATIC_CREDIT_COSTS entry to enrich from either: this
    // aggregates several paid stages and its price is deployment
    // configuration. Discovery therefore reports no cost rather than a wrong
    // one, and an install with no configured price refuses the run outright.
    outputType: "video",
    capabilities: ["supports-reference-image", "supports-reference-video", "editable-3d-scene", "scene3d-embed-v1"],
    inputSchema: { fields: [
      { key: "source", type: "object", required: true },
      { key: "quoteId", type: "string", required: true },
      { key: "engine", type: "string", options: ["blender-cloud", "blender-local"] },
      { key: "quality", type: "string", options: ["standard"] },
      { key: "style", type: "string", options: ["clay"] },
      { key: "maxRepairPasses", type: "number" },
      // Omit these for a scene source unless deliberately re-timing it: the
      // platform rejects a conflicting override rather than applying it.
      { key: "durationSeconds", type: "number" }, { key: "fps", type: "number" },
      { key: "aspectRatio", type: "string", options: ["16:9", "9:16", "1:1", "4:5", "21:9"] },
      { key: "acceptedSceneSchemaVersions", type: "array" },
    ] },
  },
  { type: "3d-title", label: "3D Title", category: "composition", description: "AI-generated 3D animated text.", outputType: "video", creditCost: creditBandFor("3d-title") },
  // composition siblings of after-effects / motion-graphics / 3d-title (rendered video output).
  { type: "video-composer", label: "Video Composer", category: "composition", description: "AI-powered scene-graph video composition from natural language prompts.", outputType: "video", creditCost: creditBandFor("video-composer") },
  { type: "lottie-overlay", label: "Lottie Overlay", category: "composition", description: "AI-placed timed Lottie animations overlaid on video.", outputType: "video", creditCost: creditBandFor("lottie-overlay") },
  { type: "composite", label: "Composite", category: "composition", description: "Multi-layer video compositor (up to 4 layers) with per-layer positioning, scale, blending, and opacity. Client-side plan, no AI — deterministic and free.", outputType: "video", creditCost: 0 },

  { type: "webhook-trigger", label: "Webhook Trigger", category: "trigger", description: "Trigger the workflow via HTTP POST.", outputType: "data" },
  { type: "schedule-trigger", label: "Schedule Trigger", category: "trigger", description: "Run the workflow on a schedule: a list of rules (every N minutes / hours / days / weeks / months, or a cron expression) read in a timezone. Fires only while `active` is true — a new schedule starts paused. A wired trigger runs only the branch behind it.", outputType: "data" },
  { type: "telegram-account-trigger", label: "Telegram Account Trigger", category: "trigger", description: "Trigger the workflow when a message arrives in a chosen chat of a Telegram account you connected (Integrations → Telegram account; Cloud, preview). Listens only while switched on with an account and at least one chat. Emits the message text (`out`) and the post it points at: `videoLink` (a post with a video to analyze), `postText` (a post's words when it has no video) and `postLink`; chatId, messageId, senderId and chatType ride along. Inbox mode: only the owner's own shares start a run, one run per post link (up to 3) or one per forwarded post. Free — downstream nodes incur their own costs.", outputType: "text" },
  { type: "telegram-trigger", label: "Telegram Trigger", category: "trigger", description: "Trigger the workflow when a connected Telegram bot receives a message. Emits text + chatId + messageId + messageType (+ imageUrl/videoUrl/audioUrl for media). Free — downstream nodes incur their own costs.", outputType: "data" },

  { type: "save-to-storage", label: "Save to Storage", category: "output", description: "Persist a node output to user storage.", outputType: "none" },
  { type: "webhook-output", label: "Webhook Output", category: "output", description: "POST a node output to a URL.", outputType: "none" },
  // ---- Social-post nodes (SOCIAL_POST_NODE_TYPES in @nodaro/shared; outputType: none — terminal publish, matches sibling output nodes; creditCost auto-filled from STATIC_CREDIT_COSTS) ----
  { type: "instagram-post", label: "Instagram Post", category: "output", description: "Publish images, reels, stories, and carousels directly to Instagram.", outputType: "none" },
  { type: "tiktok-post", label: "TikTok Post", category: "output", description: "Publish video content directly to TikTok.", outputType: "none" },
  { type: "youtube-upload", label: "YouTube Upload", category: "output", description: "Upload videos and Shorts to YouTube with full metadata control.", outputType: "none" },
  { type: "linkedin-post", label: "LinkedIn Post", category: "output", description: "Post text, images, and video to LinkedIn.", outputType: "none" },
  { type: "x-post", label: "X Post", category: "output", description: "Post text, images, and video to X (Twitter).", outputType: "none" },
  { type: "facebook-post", label: "Facebook Post", category: "output", description: "Post text, images, video, and stories to Facebook.", outputType: "none" },
  { type: "telegram-post", label: "Telegram Post", category: "output", description: "Send a message, photo, or video to a Telegram chat, channel, or group via a connected bot (send type auto-detected from connected media).", outputType: "none" },
  { type: "publish-social", label: "Publish to Social", category: "output", description: "Publish to any connected social account (Instagram, Facebook, X, LinkedIn, TikTok, YouTube, Telegram, Bluesky, Reddit, and more) — pick the account and the platform follows.", outputType: "none" },
  // Cloud-only (a private plugin sends). Every destination is the run's owner;
  // none is written in node data — the chat of a reply comes from the run.
  { type: "telegram-account-send", label: "Telegram Reply", category: "output", description: "Send the text wired in back to yourself on Telegram (Cloud, preview): as your connected account — under the post that started the run (Telegram Account Trigger runs), or to your Saved Messages — or from your own connected bot, as a private message. Never to anyone else. Whatever is wired in arrives as one message per run (up to 3 parts). 10 credits per message.", outputType: "none" },
  { type: "telegram-channel-feed", label: "Telegram Channel Feed", category: "input", description: "Read recent posts from a PUBLIC Telegram channel (t.me/s/<channel>) — emits their text for rewrite/repost workflows. Pair with a Schedule Trigger to poll; dedupes via a per-node cursor so each post is processed once.", outputType: "text" },
  // ---- Collections (migration 462): where a workflow's records live. Free; the plan's caps apply. ----
  { type: "collection-read", label: "Read Collection", category: "input", description: "Read a collection's records saved in the last N hours or days — newest or oldest first, up to a limit — as structured records (json), one item per record for an each-wire, and as text (headlines, or the full text). A window with nothing in it emits empty text, so a text node behind it is skipped and the run ends nothing-new. Free.", outputType: "data", creditCost: 0 },
  // ---- Post readers: posts the account already holds, emitted the way Social Search emits its results. Free. ----
  { type: "inspiration-read", label: "Read Inspiration", category: "input", description: "Read the posts saved to your Inspiration library in the last N hours or days, or on one day — optionally one platform (X, Instagram, TikTok, …) and one tag — as posts (json, the Social Search post shape, with when each was saved, its note and tags; one item per post for an each-wire) and as text (their digest). The still copied when the post was saved replaces the platform's expiring thumbnail. Nothing in the period emits empty text, so a text node behind it is skipped and the run ends nothing-new. Free.", outputType: "data", creditCost: 0 },
  { type: "competitor-read", label: "Read Competitor", category: "input", description: "Read a tracked competitor's posts as its scans found them — published in the last N hours or days, or on one day; optionally one platform (X, Instagram, TikTok, …) and the brand's own posts or the posts about it — as posts (json, the Social Search post shape with a role; one item per post for an each-wire) and as text (their digest). It reads what the scans already found: a day no scan covered has no posts, and each scan reads up to 20 posts per account. Nodaro Cloud. Free.", outputType: "data", creditCost: 0 },
  { type: "collection-write", label: "Save to Collection", category: "output", description: "Save what is wired in as one record of a collection: the item (a feed post, a search result, an article object, or plain text) mapped to title / text / link / media / fields, with the node's own title, text, link and dedupe key winning; the picture and video wired in ride along as links. The same link twice is one record (duplicate); a re-run of the same step writes once (replayed); past the plan's cap the oldest records are evicted. Emits the saved record. Free.", outputType: "data", creditCost: 0 },

  { type: "list", label: "List", category: "control", description: "Static list of items for fan-out.", outputType: "data" },
  { type: "group", label: "Group", category: "utility", description: "Visual container that groups child nodes via React Flow parentId — emits members as a structured list to downstream consumers (Loop, Merge Lists, sub-workflow).", outputType: "data" },
  { type: "collect", label: "Collect", category: "utility", description: "Explicit list-builder — multiple inputs converge on a single 'in' handle in connection order and emit as a structured list downstream.", outputType: "data" },
  { type: "teleport-send", label: "Teleport Send", category: "utility", description: "Broadcast its upstream value on a named channel (A-F) without a visible wire — every Teleport Receive tuned to the same channel gets the value.", outputType: "data", creditCost: 0 },
  { type: "teleport-receive", label: "Teleport Receive", category: "utility", description: "Receive a value from a Teleport Send node on the same channel (A-F), without a visible wire. Multiple receivers can listen on one channel.", outputType: "data", creditCost: 0 },
  // ---- List / JSON utility nodes (inline-executor; outputType data; free — STATIC_CREDIT_COSTS = 0) ----
  { type: "filter-list", label: "Filter List", category: "utility", description: "Keep only the upstream list items matching one or more field conditions (AND/OR), with 12 operators (equals, contains, regex, in-list, ...).", outputType: "data", creditCost: 0 },
  { type: "sort-list", label: "Sort List", category: "utility", description: "Sort an upstream list by value or by a dot-path field, with Auto/Text/Number/Date comparison and asc/desc direction (missing values sort last).", outputType: "data", creditCost: 0 },
  { type: "deduplicate", label: "Deduplicate", category: "utility", description: "Remove duplicate items from an upstream list, keeping the first occurrence. Compares whole items or a dot-path field.", outputType: "data", creditCost: 0 },
  { type: "merge-lists", label: "Merge Lists", category: "utility", description: "Combine multiple upstream lists into one — concatenate (append in edge order) or zip (element-wise merge with modulo-wrap), with optional dedupe.", outputType: "data", creditCost: 0 },
  { type: "json-process", label: "JSON Process", category: "utility", description: "Transform upstream JSON — input-path drill, filter conditions, and field projection via a visual builder, or a raw transformation expression in Advanced mode.", outputType: "data", creditCost: 0 },
  { type: "extract-field", label: "Extract Field", category: "utility", description: "Pull a specific field or dot-notation path from upstream JSON — output can be a single string, a list for fan-out, or a raw JSON value.", outputType: "data", creditCost: 0 },
  { type: "router", label: "Router", category: "utility", description: "Conditionally split workflow execution into one or more named routes (radio / checkbox / conditional modes). Passes the upstream value through to each active route.", outputType: "data", creditCost: 0 },
  { type: "preview", label: "Preview", category: "utility", description: "Display any upstream result (text, image, video, or audio) inline on the canvas for inspection. Display-only sink — no downstream output.", outputType: "none", creditCost: 0 },
  { type: "sticky-note", label: "Sticky Note", category: "utility", description: "Place annotated notes on the workflow canvas for documentation and organization.", outputType: "none" },
  { type: "selector", label: "Selector", category: "utility", description: "Pick item(s) from a list — supports item/range/list/random/modulo/predicate/named-key modes. Two outputs: picked + rest.", outputType: "text", creditCost: 0 },
  { type: "combine-text", label: "Combine Text", category: "control", description: "Concatenate text inputs.", outputType: "text" },
  { type: "split-text", label: "Split Text", category: "control", description: "Split text by delimiter.", outputType: "text" },
  { type: "sub-workflow", label: "Sub-Workflow", category: "control", description: "Embed another workflow as a node. Selects a route (matched input+output pair) on the referenced workflow; ports become handles on the parent canvas. Expand opens the child for editing with a breadcrumb back to the parent.", outputType: "data", creditCost: 0 },
  { type: "sub-workflow-input", label: "Sub-Workflow Input", category: "control", description: "Entry boundary of a callable sub-workflow route. Declares per-port handles consumed by nodes inside the sub-workflow.", outputType: "data", creditCost: 0 },
  { type: "sub-workflow-output", label: "Sub-Workflow Output", category: "control", description: "Exit boundary of a callable sub-workflow route. Declares per-port handles collected from inner nodes and returned to the caller.", outputType: "none", creditCost: 0 },
  // category: utility per NODE_DEFINITIONS; placed near the sub-workflow nodes as a workflow-embedding construct.
  { type: "component", label: "Component", category: "utility", description: "Embed a published Nodaro Component (a curated, versioned sub-workflow from the marketplace or your own apps) as a black-box node — its exposed inputs/settings/outputs surface in the config panel.", outputType: "data", creditCost: 0 },
  {
    type: "reduce",
    label: "Choose Best",
    category: "control",
    description: "Turns N candidate results into ONE: an AI judge picks the best against your criteria (pick-best-llm), or the candidates are joined (concat), the first non-empty is taken (first-non-empty), counted (count), voted (vote), or merged as JSON (merge-json). Credit cost varies per strategy via the `reduce:<strategyId>` composite key.",
    outputType: "text",
    creditCost: creditBandFor("reduce"),
    inputSchema: {
      fields: [
        { key: "strategyId", type: "select", required: true, options: ["pick-best-llm", "concat", "first-non-empty", "count", "vote", "merge-json"] },
        { key: "strategyConfig", type: "object" },
      ],
    },
    capabilities: ["fan-in"],
  },

  { type: "character", label: "Character", category: "entity", description: "Reusable character — portrait, expressions, poses, motion clips, voice & personality, edited in the full-screen Character Studio.", outputType: "data" },
  { type: "face", label: "Face", category: "entity", description: "Reusable face reference.", outputType: "data" },
  { type: "object", label: "Object/Props", category: "entity", description: "Reusable object / prop reference.", outputType: "data" },
  { type: "creature", label: "Animal/Creature", category: "entity", description: "Reusable animal / creature reference — species, angles, poses, variations, motion clips, edited in the full-screen Creature Studio.", outputType: "data" },
  { type: "location", label: "Location", category: "entity", description: "Reusable location reference.", outputType: "data" },

  {
    type: "generative-pipeline",
    label: "Story → Video",
    category: "composition",
    description: "Conversational pipeline: prompt + duration + format → editable film graph. Runs in the pipeline orchestrator, not the workflow DAG.",
    outputType: "video",
    creditCost: creditBandFor("generative-pipeline"),
    inputSchema: {
      fields: [
        { key: "story_prompt", type: "text", required: true },
        { key: "target_duration_seconds", type: "number", required: true },
        { key: "format", type: "select", required: true, options: ["trailer", "short_film", "music_video", "reel", "commercial"] },
        { key: "output_resolution", type: "select", options: ["480p", "720p", "1080p", "4K"] },
        { key: "mode", type: "select", options: ["manual", "auto"] },
      ],
    },
    capabilities: ["runs-in-pipeline-engine", "requires-edition-cloud"],
  },

  {
    type: "scene",
    label: "Scene",
    category: "composition",
    description: "Structured scene container with shot list, camera, motion. Pipeline-managed — populated by the Scene Director LLM and animated by the pipeline orchestrator (Phase 1C). Outputs: composite_video / last_frame / audio_track. Not directly user-editable in 1B.2; users approve/reject scenes via the pipeline panel.",
    outputType: "video",
    creditCost: 0,
    inputSchema: { fields: [] },
    capabilities: ["runs-in-pipeline-engine", "requires-edition-cloud"],
  },

  { type: "music-genre",     label: "Music Genre",     category: "parameter", description: "Pick a music genre (single or up to 3 for fusion) with optional subgenre and era. Emits a prompt-hint for Suno/MiniMax/Text-to-Audio.", outputType: "text" },
  { type: "music-mood",      label: "Music Mood",      category: "parameter", description: "Pick energy + emotion + vibe for music generation.", outputType: "text" },
  { type: "instrumentation", label: "Instrumentation", category: "parameter", description: "Pick instruments (up to 5) + production style + vocal presence (up to 3) + singing style (up to 3). 'instrumental' vocal-presence flips MiniMax instrumental flag.", outputType: "text" },
  { type: "voice-character", label: "Voice Character", category: "parameter", description: "Pick age + gender + language (up to 3 for multilingual) + accent + timbre for ElevenLabs Voice Design.", outputType: "text" },
  { type: "voice-delivery",  label: "Voice Delivery",  category: "parameter", description: "Pick pace + emotion + archetype for ElevenLabs Voice Design.", outputType: "text" },

  // ---- Text / value parameter pickers (PARAMETER_NODE_TYPES in @nodaro/shared → outputType text) ----
  { type: "provider",     label: "Provider",     category: "parameter", description: "Choose a model (image or video) for the nodes it is wired into: its provider output sets the model of a Generate Image, Generate Video or Generate Video Pro node through that node's settings input.", outputType: "text", creditCost: 0 },
  { type: "tone",         label: "Tone",         category: "parameter", description: "Define a tone or style modifier text (e.g., \"cinematic\", \"cheerful\") to influence connected AI nodes.", outputType: "text" },
  { type: "style-guide",  label: "Style Guide",  category: "parameter", description: "Define visual style reference text for consistent aesthetics across AI generation nodes in a workflow.", outputType: "text" },
  { type: "motion",       label: "Motion",       category: "parameter", description: "Set how much a video moves: adds a subtle / moderate / dynamic clause to a Generate Video or Generate Video Pro prompt through that node's settings input.", outputType: "text" },
  { type: "scene-count",  label: "Scene Count",  category: "parameter", description: "Specify the number of scenes for script generation nodes.", outputType: "text" },
  { type: "duration",     label: "Duration",     category: "parameter", description: "Set a length in seconds: a Generate Script node's target length (its field-targetLength input) or a Generate Video / Generate Video Pro duration (their settings input).", outputType: "text" },
  { type: "aspect-ratio", label: "Aspect Ratio", category: "parameter", description: "Set the aspect ratio of a Generate Image, Generate Video or Generate Video Pro node through its settings input.", outputType: "text" },

  // ---- Look family (15) — visual style, look, mood, atmosphere ----
  { type: "setting",              label: "Setting",              category: "parameter", description: "Pick a setting from 63 entries across 4 categories (indoor, urban, nature, fantastical). Emits a setting-description prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "atmosphere",           label: "Atmosphere",           category: "parameter", description: "Pick an atmospheric condition from 40 entries (clear, fog, dust, rain, snow, smoke, ...). Emits an atmosphere prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "style",                label: "Style",                category: "parameter", description: "Pick a style preset from 54 entries (cinematic, anime, oil-painting, photoreal, ...). Emits a style-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "color-look",           label: "Color / Look",         category: "parameter", description: "Pick a color-grading look from 41 entries (warm, teal-orange, bleached, vintage, ...). Emits a color-grading prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "mood",                 label: "Mood",                 category: "parameter", description: "Pick a mood from 50 entries (calm, tense, melancholic, joyful, ominous, ...). Emits a mood/emotion prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "photographer",         label: "Photographer / Artist",category: "parameter", description: "Pick from 67 photographers, artists, directors, illustrators, or painters (Tim Walker, Deakins, Lubezki, Ghibli, Rutkowski, ...). Emits a 'style of X' prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "aesthetic",            label: "Aesthetic / Microtrend",category:"parameter", description: "Pick a microtrend aesthetic from 46 entries (y2k, cottagecore, vaporwave, dark-academia, ...). Emits an aesthetic-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "era",                  label: "Era / Period",         category: "parameter", description: "Pick a historical era from 32 entries (1950s, 1990s-mall, ancient-rome, victorian, ...). Emits a period prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "photo-genre",          label: "Photo Genre",          category: "parameter", description: "Pick a photography genre from 46 entries (fashion-editorial, street, macro, documentary, ...). Emits a genre/composition prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "backdrop",             label: "Backdrop",             category: "parameter", description: "Pick a studio backdrop from 40 entries (white-seamless, cyc-wall, gradient, painted, ...). Emits a backdrop prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "render-quality",       label: "Render Quality",       category: "parameter", description: "Pick a render-pipeline preset from 24 entries (raytracing, octane, unreal, blender, ...). Emits a render-quality prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "composition-effects",  label: "Composition Effect",   category: "parameter", description: "Pick a composition effect from 19 entries (none, bursting-through-frame, pixel-disintegration, ...). Emits a composition prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "post-process-effects", label: "Post-Process Effect",  category: "parameter", description: "Pick a post-processing effect from 18 entries (vignette-soft, film-grain, light-leak, chromatic-aberration, ...). Emits a post-process prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "action-fx",            label: "Action FX",            category: "parameter", description: "Pick environmental effects (multi-pick) from the action-fx catalog (earthquake, lightning, explosion, falling-objects, ...). Emits a scene-event prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "loop-subject",         label: "Loop Subject",         category: "parameter", description: "Pick a loop subject from 35 entries across 2 categories. Emits a subject descriptor for seamlessly looped video content.", outputType: "text" },

  // ---- Camera family (6) — lens, format, motion, transition, character FX, character motion ----
  { type: "camera-motion",        label: "Camera Motion",        category: "parameter", description: "Pick a camera motion from 71 entries across categories (static/pan/tilt/dolly/zoom/track). Graph-aware: walks startState/endState input handles. Emits a 'beginning with X, ending with Y' prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "lens",                 label: "Lens",                 category: "parameter", description: "Pick a lens from 16 entries (wide-angle, normal-50mm, telephoto, fisheye, anamorphic, ...). Emits a lens-characteristic prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "camera-format",        label: "Camera / Film Stock",  category: "parameter", description: "Pick a camera or film format from 31 entries (35mm-film, IMAX, super-8, polaroid, vhs, ...). Emits a camera-medium prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "transition",           label: "Transition",           category: "parameter", description: "Pick a cinematic transition (76 entries, 8 categories) with position/duration/intensity timing fields. Multi-pick supported. Graph-aware startState/endState handles. Emits a transition prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "character-fx",         label: "Character FX",         category: "parameter", description: "Pick character-driven effects (57 entries, 5 categories — transformation, power, body-mod, face FX, aura) with position/duration/intensity timing. Multi-pick supported. Target ref-name substitution via the `target` input handle. Emits a subject-bound prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "character-motion",     label: "Character Motion",     category: "parameter", description: "Pick what the subject does across the clip (1054 moves, 20 categories — entrances, turns, head and hand gestures, walks, runway, dance, expressions, camera interaction, stylized combat, athletics, falls, posture, everyday actions, vehicles, animals, two-person moves, idle life, stage, uncanny). Up to 3 ordered picks joined with \"then\", with position/pace timing. `target` names the subject and `partner` a second person, animal or object recipient. Emits a subject-bound prompt fragment via the cinematography handle.", outputType: "text" },

  // ---- Subject / Object family (6) — pose, material, animal, vehicle, weapon, prop ----
  { type: "pose",                 label: "Pose",                 category: "parameter", description: "Pick a pose from 81 entries across categories (standing, sitting, action, dynamic). Emits a pose-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "material",             label: "Material",             category: "parameter", description: "Pick a material from 66 entries (silk, leather, metal, glass, marble, ...). Emits a material-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "animal",               label: "Animal",               category: "parameter", description: "Pick an animal from 126 entries across subcategories (mammal, bird, reptile, sea, insect, etc.). Emits 'featuring a X' prompt fragment with description via the cinematography handle.", outputType: "text" },
  { type: "vehicle",              label: "Vehicle",              category: "parameter", description: "Pick a vehicle from 107 entries across subcategories (car, truck, motorcycle, boat, aircraft, spaceship, etc.). Emits 'featuring a X' prompt fragment with description via the cinematography handle.", outputType: "text" },
  { type: "weapon",               label: "Weapon",               category: "parameter", description: "Pick a weapon from 85 entries across subcategories (blade, ranged, firearm, fantasy, sci-fi, etc.). Emits 'with a X' prompt fragment with description via the cinematography handle.", outputType: "text" },
  { type: "held-prop",            label: "Held Prop",            category: "parameter", description: "Pick a held prop from 59 entries (smartphone, umbrella, bouquet, briefcase, ...). Emits a held-prop prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "furniture",            label: "Furniture",            category: "parameter", description: "Pick a furniture piece from 78 entries across 9 categories (seating, tables, beds, storage, lighting, kitchen-dining, outdoor, decorative, bath). Emits an 'including a X' prompt fragment with description via the cinematography handle.", outputType: "text" },

  // ---- Multi-dim family (6) — composed pickers with multiple fields ----
  { type: "framing",              label: "Framing",              category: "parameter", description: "Multi-dim picker for shot-size + angle + coverage + composition + vantage (72 catalog options across 5 fields). Emits a framing-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "lighting",             label: "Lighting",             category: "parameter", description: "Multi-dim picker for time-of-day + lighting-style + lighting-direction (72 catalog options across 3 fields). Emits a lighting-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "person",               label: "Person",               category: "parameter", description: "Multi-dim picker for person attributes — type, age, ethnicity, build, body proportions, face shape, jawline, cheekbones, facial fullness, eyes (shape, eyelid type, canthal tilt, spacing, brow distance), nose, nose tip, lip fullness, lip shape, hair, eyebrows, skin, facial hair, distinctive features (~573 options across 29 fields, incl. a dedicated facial-geometry layer). Emits a detailed person-description prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "styling",              label: "Styling",              category: "parameter", description: "Multi-dim picker for makeup + eyewear + headwear + hair cut/treatment + jewelry + nails + face-paint + fabric (262 catalog options across 9 fields). Emits a styling-descriptor prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "temporal",             label: "Temporal",             category: "parameter", description: "Multi-dim picker for temporal-speed + freeze + direction + shutter (18 catalog options across 4 fields). Emits a temporal-effect prompt fragment via the cinematography handle.", outputType: "text" },
  { type: "exposure-settings",    label: "Exposure Settings",    category: "parameter", description: "Multi-dim picker for aperture + shutter-speed + ISO (20 catalog options across 3 fields). Emits a camera-exposure prompt fragment via the cinematography handle.", outputType: "text" },
]

const PROMPT_AFFIX_FIELDS = [
  { key: PROMPT_PREFIX_KEY, type: "text" },
  { key: PROMPT_SUFFIX_KEY, type: "text" },
] as const

/** Every affix-capable node advertises promptPrefix/promptSuffix — derived from
 *  the prompt-field registry, never hand-listed per node. */
function withPromptAffixFields(registry: NodeDescriptor[]): NodeDescriptor[] {
  return registry.map((d) => {
    if (!nodeSupportsPromptAffixes(d.type)) return d
    const fields = d.inputSchema?.fields ?? []
    if (fields.some((f) => f.key === PROMPT_PREFIX_KEY)) return d
    return { ...d, inputSchema: { fields: [...fields, ...PROMPT_AFFIX_FIELDS.map((f) => ({ ...f }))] } }
  })
}

// The /v1/nodes categories a unit's manifest category maps onto (tools/units/vocabulary.mjs REGISTRY_CATEGORIES).
const UNIT_REGISTRY_CATEGORIES = ["input", "parameter", "processing", "output", "utility"] as const satisfies readonly NodeCategory[]

// Every NodeCategory (tools/units/vocabulary.mjs SERVER_CATEGORIES): what a unit's
// registry.category may name when its own category is not one the server shares.
// `satisfies` keeps it inside the union; the Record below makes it every member.
const NODE_CATEGORY_MEMBERS = {
  input: true, parameter: true, "ai-image": true, "ai-video": true, "ai-audio": true, "ai-text": true, processing: true,
  composition: true, trigger: true, output: true, control: true, entity: true, utility: true,
} as const satisfies Record<NodeCategory, true>
const NODE_CATEGORIES = Object.keys(NODE_CATEGORY_MEMBERS) as NodeCategory[]

/** A node unit's descriptor as /v1/nodes serves it (its price comes from STATIC_CREDIT_COSTS, as for every node). */
function unitNodeDescriptor(u: UnitDescriptor): NodeDescriptor {
  const base = { type: u.type, label: u.label, category: registryCategoryOf(u, UNIT_REGISTRY_CATEGORIES, NODE_CATEGORIES), description: u.description, outputType: u.outputType }
  if (u.execution.kind !== "use-case") return base
  // A use-case node: its steps bill per minute at their own rates plus its per-run fee
  // (price.ee.ts) — the band every use-case entry declares; its fields are its body's (use-case.ts).
  const inputSchema = usecaseInputSchemaOf(u.type)
  return { ...base, creditCost: "per-minute", ...(inputSchema ? { inputSchema } : {}) }
}

/**
 * Source of truth for `GET /v1/nodes` (hand-curated entries + derived prompt-affix fields):
 * the hand-curated entries ∪ every node unit (unit.json registry), each after its registry.after
 * (when stated — this list keeps its own hand-curated order) or else its position.after.
 */
export const NODE_REGISTRY: NodeDescriptor[] = withPromptAffixFields(placeAfter(
  RAW_NODE_REGISTRY,
  (d) => d.type,
  UNIT_NODE_DESCRIPTORS.map((u) => ({ type: u.type, after: (u.registryPosition ?? u.position).after, entry: unitNodeDescriptor(u) })),
  // An anchor this list does not carry may still be a node (every hand-written
  // NODE_DEFINITIONS type has its MCP handle row): placed last. Anything else throws.
  new Set(Object.keys(NODE_HANDLES)),
))

/**
 * Enrich descriptors with live credit costs from STATIC_CREDIT_COSTS.
 *
 * On an edition without a credit system (community / business) the
 * descriptors carry NO `creditCost` at all — not the enriched one and not
 * the literal declared on the entry. `GET /v1/nodes` is the discovery
 * contract SDK / CLI / MCP callers build against; telling them each node
 * costs N credits on an install with no wallet and no billing routes was the
 * same family as the editor's credit badges, one layer lower (#646).
 */
export function getEnrichedRegistry(): NodeDescriptor[] {
  if (!hasCredits()) {
    return NODE_REGISTRY.map(({ creditCost: _omit, ...desc }) => desc)
  }
  return NODE_REGISTRY.map((desc) => {
    if (desc.creditCost !== undefined) return desc
    const cost = STATIC_CREDIT_COSTS[desc.type]
    return typeof cost === "number" ? { ...desc, creditCost: cost } : desc
  })
}

export function findNode(type: string): NodeDescriptor | undefined {
  return getEnrichedRegistry().find((n) => n.type === type)
}

/**
 * A descriptor with its `creditCost` at the credits a run is charged — what
 * `GET /v1/nodes` serves. The registry keeps the base figures derived above
 * (gen:skills and the band guard read those, and must not depend on runtime
 * pricing); this re-reads each one from `prices` at request time.
 *
 * A band keeps its derivation — the cheapest and the priciest identifier the
 * node can reserve on — but takes each end from the charged prices, identifier
 * by identifier, since a per-service price can reorder a band's members. A
 * number stands for the node type's own row. Anything else ("per-minute", a
 * node nothing prices) is served as declared.
 */
export function chargedDescriptor(desc: NodeDescriptor, prices: ChargedPrices): NodeDescriptor {
  const llmQuote = chargedLlmQuote(desc, prices)
  if (llmQuote?.kind === "estimate") {
    return { ...desc, creditCost: llmQuote.credits, estimate: true, description: chargedDescription(desc, prices) }
  }
  // Its default model has no price on its lane (R49, fail closed): the node lists no figure — the
  // word `"unpriced"`, never its tier band, as a run on it is refused (`llm_model_unpriced`).
  if (llmQuote?.kind === "unpriced") return { ...desc, creditCost: UNPRICED_CREDIT_COST, description: chargedDescription(desc, prices) }
  const option = chargedLlmOptionBand(desc, prices)
  if (option) return { ...desc, ...option, description: chargedDescription(desc, prices) }
  const creditCost = chargedCreditCost(desc, prices)
  const creditRate = chargedCreditRate(desc, prices)
  const description = chargedDescription(desc, prices)
  if (creditCost === desc.creditCost && !creditRate && description === desc.description) return desc
  return { ...desc, creditCost, ...(creditRate ? { creditRate } : {}), description }
}

/**
 * A metered LLM node's figure (Task 12, spec §8.5): its untouched run's price
 * key — the default model, every lever at its default
 * (`meteredLlmDefaultKeyOfType`) — as `prices` quote it: its estimate (its run
 * is charged its actual usage, so the figure is an estimate, never the tier
 * band), or `unpriced` when that model has no price on its lane. Null for every
 * other node, and wherever `prices` price no metered key: the tier-pricing
 * rollback, an edition without credits — then the band below, exactly as before.
 */
function chargedLlmQuote(desc: NodeDescriptor, prices: ChargedPrices): LlmKeyQuote | null {
  if (desc.creditCost === undefined) return null
  const key = meteredLlmDefaultKeyOfType(desc.type)
  return key ? (prices.llmQuote?.(key) ?? null) : null
}

/**
 * A node whose untouched run makes no metered call but which OFFERS one
 * (Choose Best: free strategies, or its AI judge — `meteredLlmOptionKeyOfType`):
 * its band from its free members up to the judge's default-model estimate,
 * marked an estimate (the judge is charged its actual usage), never the
 * judge's tier rows. `"unpriced"` when that model has no price on its lane
 * (R49). Null for every other node, and wherever `prices` price no metered
 * key (the rollback, an edition without credits): then the band, as before.
 */
function chargedLlmOptionBand(desc: NodeDescriptor, prices: ChargedPrices): Pick<NodeDescriptor, "creditCost" | "estimate"> | null {
  if (desc.creditCost === undefined) return null
  const key = meteredLlmOptionKeyOfType(desc.type)
  const quote = key ? (prices.llmQuote?.(key) ?? null) : null
  if (!quote) return null
  if (quote.kind === "unpriced") return { creditCost: UNPRICED_CREDIT_COST }
  // The option's own tier rows are what it billed before metered pricing: not a member of the band now.
  const feature = parseMeteredLlmId(key!)?.feature
  const optionRows = new Set(feature ? llmTierCreditIds(feature) : [])
  const free = (CREDIT_BAND_SOURCES[desc.type]?.ids ?? [])
    .filter((id) => !optionRows.has(id))
    .flatMap((id) => {
      const credits = prices.credits(id)
      return credits === undefined ? [] : [credits]
    })
  const min = Math.min(quote.credits, ...free)
  const max = Math.max(quote.credits, ...free)
  return { creditCost: formatBand(min, max), estimate: true }
}

/**
 * The `creditCost` of a metered LLM node whose DEFAULT model has no price on
 * its lane (R49): a word, like `"per-minute"`, so every client that reads a
 * string as "not a fixed number" keeps working — and never a tier band.
 */
export const UNPRICED_CREDIT_COST = "unpriced"

/**
 * A use-case node's description with its fee at the charged price (the same
 * figure the Run button and the docs state). As declared when nothing prices
 * the fee (an edition that charges nothing).
 */
function chargedDescription(desc: NodeDescriptor, prices: ChargedPrices): string {
  if (!isUseCaseNodeType(desc.type) || !desc.description.endsWith(USE_CASE_FEE_SENTENCE)) return desc.description
  const fee = prices.credits(usecaseFeeCreditId(desc.type))
  if (fee === undefined) return desc.description
  return desc.description.slice(0, -USE_CASE_FEE_SENTENCE.length) + usecaseFeeSentence(fee)
}

/**
 * The node's per-unit rate at the charged price of one unit — the exact figure
 * (`prices.rate`), so `ceil(units × creditsPerUnit)` is what a run is charged.
 * Absent for a node with no rate, where nothing is charged (no `creditCost`:
 * an edition without credits), or when the rate is priced nowhere.
 */
function chargedCreditRate(desc: NodeDescriptor, prices: ChargedPrices): CreditRate | undefined {
  const source = CREDIT_RATE_SOURCES[desc.type]
  if (!source || desc.creditCost === undefined) return undefined
  const creditsPerUnit = prices.rate(source.identifier)
  return creditsPerUnit === undefined ? undefined : { ...source, creditsPerUnit }
}

function chargedCreditCost(desc: NodeDescriptor, prices: ChargedPrices): number | string | undefined {
  if (desc.creditCost === undefined) return undefined
  const source = CREDIT_BAND_SOURCES[desc.type]
  if (source) {
    const computed = source.band?.((id, units) => prices.credits(id, units))
    if (computed) return formatBand(computed[0], computed[1])
    const [minUnits, maxUnits] = source.span ?? [1, 1]
    const lows: number[] = []
    const highs: number[] = []
    for (const id of source.ids) {
      const low = prices.credits(id, minUnits)
      const high = prices.credits(id, maxUnits)
      if (low !== undefined) lows.push(low)
      if (high !== undefined) highs.push(high)
    }
    if (lows.length === 0 || highs.length === 0) return desc.creditCost
    const min = Math.min(...lows)
    const max = Math.max(...highs)
    return min === max ? min : `${min}-${max}`
  }
  if (typeof desc.creditCost === "number") return prices.credits(desc.type) ?? desc.creditCost
  return desc.creditCost
}
