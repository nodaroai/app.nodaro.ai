import { STILL_VIDEO_RATE, stillVideoCredits, videoSecondRateRow } from "@nodaro/render-rules"
import type { GeneratedResult, WorkflowNode, WorkflowEdge, GenerateVideoProNodeData, EditVideoProNodeData, ProbedVideoInfo } from "@/types/nodes";
import { StorageExceededError, SubscriptionRequiredError } from "@/lib/api";
import { promptCreditsShortfall, type CreditsShortfall } from "./credits-shortfall";
import { NO_RERUNS, readNodeRuns } from "./priced-run";
import { useWorkflowStore } from "@/hooks/use-workflow-store";
import { resolveApplyEdlEstimateMinutes, speakerFramesEstimateBlocks } from "@/lib/apply-edl-estimate";
import { editPlanOutputOf } from "@/lib/edit-plan-saved-output";
import { editVideoProSpan } from "@/lib/edit-video-pro-span";
import { EACH_WIRE_FAN_OUT as SHARED_EACH_WIRE_FAN_OUT, GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC, gvpRenderResolution, gvpSegmentAudio, nodeFanOut, PRODUCER_FAN_OUT as SHARED_PRODUCER_FAN_OUT, runsCounted, renderEstimateCreditId, videoProSeconds, type ProducerFanOut } from "@nodaro/render-rules";
import { audioIsolationQuotedSec, audioIsolationPricingUnits, dubbingQuotedMinutesOf, lipSyncPricingUnits, maskCompositePricingUnits, motionTransferPricingUnits, motionTransferQuote, videoOverlayPricingUnits, videoToVideoQuote, videoUpscalePricingUnits, videoUtilityPricingUnits, voiceChangerPricingUnits } from "@/lib/video-utility-estimate";
import { extendVideoPricingUnits } from "@/lib/extend-video-estimate";
import { videoRetakePricingUnits } from "@/lib/video-retake-estimate";
import { videoProQuoteKey } from "@/lib/video-pro-quote";
import { audioSyncCreditId, audioSyncWiredSourceCount } from "@/lib/audio-sync";
import { wiredSocialPostsVideoSec } from "@/lib/video-analysis-handles";
import { AUDIO_ISOLATION_RATE_ID, VOICE_CHANGER_RATE_ID, V2V_CLIP_RATE_IDS, WAN_VIDEOEDIT_FLOOR_CREDIT_ID, v2vSeededRowCredits, buildVideoAnalysisCreditId, bucketSecondsFromCreditId, smartAnalysisBase, VIDEO_ANALYSIS_BUCKET_CREDITS, buildVideoAuditCreditId, VIDEO_AUDIT_BUCKET_CREDITS, buildVideoCreditModelIdentifier, contentRecipeCreditId, contentIdeasCreditId } from "@nodaro/shared/credits"
import type { SelectorFields } from "@nodaro/shared/workflow"
import { buildScraperCreditId, isScraperActor, SCRAPER_CREDIT_COSTS, META_ADS_SCRAPE_CREDIT_COSTS, metaAdsScrapeCreditIdFromNode, INSTAGRAM_SCRAPE_CREDIT_COSTS, instagramScrapeCreditIdFromNode, SOCIAL_SEARCH_CREDIT_COSTS, socialSearchCreditIdFromNode } from "@nodaro/shared/social"
import { resolveVideoAnalysisModel } from "@nodaro/shared/llm-models"
import { FAN_OUT_EACH_TYPES, withWiredSettings, FAN_IN_TARGETS, isRenderNodeType } from "@nodaro/shared/nodes"
import { SEEDANCE_2_CONTINUATION_REF_SEC, isSeedance2Provider, isMinimaxH3Provider, maxSegmentSecFor, sunoSeparateCreditId } from "@nodaro/shared/models"
import { getModel } from "@nodaro/shared/model-catalog"
import { PRO3D_RENDER_CREDIT_ID } from "@nodaro/shared/scene3d"
// getCachedCredits reads the live React-Query model-cost cache (an `ee/`
// concern — credits are enterprise-only). Allowlisted in
// tools/check-ee-imports.mjs (same coupling as ./run-handlers.ts).
import { getCachedCredits } from "@/ee/hooks/use-model-credits"
import { speechQuote, upstreamSpeechText } from "@/lib/speech-estimate"
import { getCachedComponentCredits } from "@/lib/component-credits"
import { expectNodeOf } from "@/lib/workflow-node"
// Node units (tools/units/README.md): EXECUTABLE_TYPES and the price mirror
// are the legacy tables below ∪ every unit (its execution.kind / priceRows).
import { UNIT_NODE_DEFINITIONS } from "@/lib/unit-definitions"
import { composeRecord, composeSet, unitPriceRows } from "@/lib/unit-compose"
// estimateNodeCredits asks the one node type it prices for its unit price id (unitCreditIdOf(nodeType, data)).
import { unitCreditIdOf, wiredInputsOf } from "@/lib/unit-price-ids"

/** Sentinel error thrown when a polling callback detects that the active
 *  workflow has changed. Callers should catch this silently (no error toast). */
export class WorkflowStaleError extends Error {
  constructor() {
    super("Workflow changed during execution");
  }
}

// Legacy rows ∪ each node unit's priceRows (every staticCosts row of its price.ee.ts, projected by gen:units).
export const NODE_CREDIT_COSTS: Record<string, number> = composeRecord("NODE_CREDIT_COSTS", {
  "generate-script": 20,
  "generate-image": 20,
  "modify-image": 20,
  "upscale-image": 10,
  "remove-background": 10,
  "image-to-video": 500,
  "video-to-video": 250,
  "text-to-video": 500,
  "text-to-speech": 30,
  "generate-music": 180,
  "text-to-audio": 30,
  "suno-generate": 30,
  "suno-v5": 30,
  "suno-cover": 30,
  "suno-extend": 30,
  "suno-lyrics": 10,
  "suno-separate": 40,
  // Full stems and one instrument price at their own ids (sunoSeparateCreditId).
  [sunoSeparateCreditId("split_stem")]: 130,
  [sunoSeparateCreditId("split_stem_advanced")]: 80,
  "audio-separation": 30,
  "suno-music-video": 10,
  // Song Mashup, one row per Vocals choice (sunoMashupCreditId).
  "suno-mashup": 65,
  "suno-mashup:song1": 60,
  "suno-mashup:song2": 60,
  "suno-mashup:music-only": 54,
  "suno-mashup:lyrics": 54,
  "suno-replace-section": 20,
  "suno-style-boost": 10,
  "suno-add-instrumental": 30,
  "suno-add-vocals": 30,
  "suno-convert-wav": 10,
  "suno-upload-extend": 30,
  "lip-sync": 130,
  "speech-to-video": 150,
  "motion-transfer": 150,
  "video-upscale": 150,
  // Topaz video upscale: the RATE of one Topaz unit (decided 2026-10-25);
  // every estimate multiplies it by the units (PRICING_UNIT_ESTIMATORS). Pinned
  // to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "topaz-video:per-unit": 40,
  // LongCat Avatar and OmniHuman 2.0 (Lip Sync): the RATE per second of its audio; every estimate
  // multiplies it by the billed seconds (PRICING_UNIT_ESTIMATORS). Pinned to
  // STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "longcat-avatar-1-6:480p:per-second": 15,
  "longcat-avatar-1-6:720p:per-second": 30,
  "omnihuman-2-0:per-second": 35,
  // Motion Transfer, every model and size: the RATE of four seconds of driving
  // video; every estimate multiplies it by the billed seconds ÷ 4
  // (PRICING_UNIT_ESTIMATORS). Wan Animate's flat rows are its floor, quoted
  // once when they are the larger. Pinned to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "kling-3.0-motion:720p:per-4s": 228,
  "kling-3.0-motion:1080p:per-4s": 302,
  "motion-transfer:720p:per-4s": 126,
  "motion-transfer:1080p:per-4s": 203,
  "wan-animate-replace:480p:per-4s": 60,
  "wan-animate-replace:580p:per-4s": 95,
  "wan-animate-replace:720p:per-4s": 125,
  "wan-animate-move:720p:per-4s": 125,
  "wan-animate-replace": 255,
  "wan-animate-replace:580p": 330,
  "wan-animate-replace:720p": 410,
  "wan-animate-move:720p": 410,
  // Video to Video on HappyHorse Edit and Wan 2.7 VideoEdit: the RATE of four
  // seconds of clip; every estimate multiplies it by the billed seconds ÷ 4
  // (PRICING_UNIT_ESTIMATORS). Wan 2.7 VideoEdit is never charged below its
  // flat row, listed here so a cold-cache estimate can tell which one a run
  // pays (`videoToVideoClipPrice`). Pinned to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "happyhorse-edit:720p:per-4s": 560,
  "happyhorse-edit:1080p:per-4s": 960,
  "wan-videoedit:720p:per-4s": 160,
  "wan-videoedit:1080p:per-4s": 240,
  "wan-videoedit": 320,
  // Audio Isolation: the RATE of ten seconds of audio; every estimate
  // multiplies it by the started ten seconds (PRICING_UNIT_ESTIMATORS). Pinned
  // to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "elevenlabs-isolation:per-10s": 10,
  // Voice Changer: the RATE of ten seconds of the audio it revoices; every
  // estimate multiplies it by the started ten seconds (PRICING_UNIT_ESTIMATORS).
  // Pinned to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "elevenlabs-voice-changer:per-10s": 10,
  "video-depth": 300,
  "extend-video": 400,
  "face-swap": 160,
  // Video Mask: the bare id is the ceiling row (the 60 s bucket) — a cold-cache
  // quote for a clip of unknown length, never under what a run reserves.
  "video-mask": 2825,
  "transcribe": 10,
  "combine-videos": 10,
  // apply-edl: per-minute RATES, one row per render quality (applyEdlCreditId)
  // — a final (decided 2026-10-04), and a preview (`quality: "proxy"`,
  // decided 2026-10-05).
  // Pinned to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "apply-edl": 10,
  "apply-edl:proxy": 1,
  // speaker-view: per-minute RATES, one row per quality × price tier
  // (speakerViewCreditId, decided 2026-10-10) — up to two speakers on screen
  // and no zoom, else three to six or any zoom. Pinned to STATIC_CREDIT_COSTS
  // by backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "speaker-view": 10,
  "speaker-view:proxy": 2,
  "speaker-view:complex": 12,
  "speaker-view:complex:proxy": 3,
  // speaker-frames: the RATE per started block of 1,000 sampled frames
  // (decided 2026-10-16); every estimate multiplies it by the blocks
  // (PRICING_UNIT_ESTIMATORS). Pinned to STATIC_CREDIT_COSTS by
  // backend/src/lib/__tests__/frontend-credit-fallback-parity.test.ts.
  "speaker-frames": 2,
  "silence-detect": 10,
  // audio-sync: 10 × (sources − 1), keyed by the wired source count — the
  // run-level estimate names the composite (getModelIdentifier) and reads it
  // here on a cold cache. Mirrors AUDIO_SYNC_CREDIT_COSTS (backend).
  "audio-sync:2src": 10,
  "audio-sync:3src": 20,
  "audio-sync:4src": 30,
  "audio-sync:5src": 40,
  "audio-sync:6src": 50,
  // edit-plan's live per-run cost is dynamic (getModelIdentifier → the seeded
  // mode×tier×duration row). This is the COLD-CACHE fallback only: the table MAX
  // (clips·premium·180m = 1480), never-under-quote — mirrors video-analysis's
  // fallback rationale so a run never fails mid-DAG after transcribe charged.
  "edit-plan": 1480,
  // camera-switch: flat (decided 2026-10-03, migration 448).
  "camera-switch": 10,
  // Content Recipe / Content Ideas: the node badge and the run-level estimate
  // name the composite (contentRecipeCreditId / contentIdeasCreditId — model
  // tier, and for ideas the per-five-ideas bucket) and read it here on a cold
  // cache. Mirrors STATIC_CREDIT_COSTS.
  "content-recipe:economy": 5,
  "content-recipe": 20,
  "content-recipe:premium": 35,
  "content-recipe:premium-direct": 88,
  "content-ideas:economy": 10,
  "content-ideas": 35,
  "content-ideas:premium": 50,
  "content-ideas:premium-direct": 125,
  "content-ideas:10:economy": 20,
  "content-ideas:10": 70,
  "content-ideas:10:premium": 100,
  "content-ideas:10:premium-direct": 250,
  // UGC video: UGC Script's flat price; UGC Creator, UGC Clips and UGC Cards
  // charge nothing of their own (each image, reading, clip and timing job they
  // start is billed by its own route). UGC Clip has no row: it is priced per
  // clip by the platform's quote. Mirrors STATIC_CREDIT_COSTS.
  "ugc-creator": 0,
  "ugc-script": 20,
  "ugc-clips": 0,
  "ugc-cards": 0,
  // UGC Finish: free of its own (its finish job, on a video cut from one recorded speech, is billed by its route).
  "ugc-finish-clips": 0,
  "assemble-narrated-video": 10,
  "image-collage": 20,
  "image-overlay": 10,
  "video-overlay": 20,
  // A run with a video layer: one unit = 5 s of the output (the base's length).
  "video-overlay:video": 10,
  "merge-video-audio": 20,
  "trim-audio": 10,
  "split-media": 20,
  "extract-audio": 10,
  "trim-video": 10,
  "extract-frame": 10,
  "speed-ramp": 20,
  "loop-video": 10,
  "fade-video": 10,
  "mask-composite": 10,
  "resize-video": 20,
  "adjust-volume": 10,
  "pitch-tempo": 20,
  "audio-fx": 20,
  "add-captions": 30,
  // Add Captions prices by RENDERER, so the node has TWO rows: the cheap
  // FFmpeg drawtext burn above, and the Remotion render that anything styled /
  // timed / transcribed / segmented needs. `getModelIdentifier` already picks
  // between them (edge-aware), and `estimateRunCredits` now falls back to the
  // composite row before the node-type row — without this key a cold cache
  // quoted the ffmpeg price for a Remotion run and the reserve was 20 higher.
  "add-captions:kinetic": 50,
  "mix-audio": 20,
  "combine-audio": 10,
  "video-composer": 30,
  "after-effects": 20,
  "lottie-overlay": 5,
  "3d-title": 20,
  // LLM authoring only — the MP4 is billed by the downstream render-video node.
  "generate-3d-scene": 15,
  "edit-3d-scene": 15,
  "motion-graphics": 10, // lottie engine standard tier (the default); live cost comes from useModelCredits
  "composite": 0,
  "render-video": 50,
  "character": 20,
  "object": 20,
  "location": 20,
  "voice-changer": 40,
  "voice-changer-pro": 60,
  "dubbing": 80,
  "voice-remix": 40,
  "voice-design": 50,
  "forced-alignment": 30,
  "audio-isolation": 80,
  "image-to-text": 3,
  // The standard rung (migration 546); the badge and the run estimate quote the model's own rung.
  "describe-to-picker": 18,
  "text-to-dialogue": 25,
  "transcode-video": 10,
  "sub-workflow": 0,
  "filter-list": 0,
  "deduplicate": 0,
  "merge-lists": 0,
  "sort-list": 0,
  "selector": 0,
  "social-media-format": 20,
  "instagram-post": 10,
  "tiktok-post": 10,
  "youtube-upload": 10,
  "linkedin-post": 10,
  "x-post": 10,
  "facebook-post": 10,
  "telegram-post": 10,
  "publish-social": 10,
  "telegram-account-send": 10,
  "telegram-channel-feed": 10,
  "collection-read": 0,
  "collection-write": 0,
  "inspiration-read": 0,
  "competitor-read": 0,
  "save-to-storage": 0,
  "qa-check": 20,
  "image-critic": 20,
  "web-scrape": 20,
  // Site Capture: flat per capture (STATIC_CREDIT_COSTS["site-capture"]).
  "site-capture": 10,
  "meta-ads-scrape": 20,
  "instagram-scrape": 20,
  // Social Search: per page of up to 20 results (packages/shared is the table).
  ...SOCIAL_SEARCH_CREDIT_COSTS,
  // Flash floor — the real per-run cost is duration/model-bucketed (see
  // estimateNodeCredits below + the node's live useModelCredits estimate).
  // Kept equal to VIDEO_ANALYSIS_BUCKET_CREDITS' table-wide ceiling
  // (smart:600s) so this rare-path fallback never under-quotes; re-sync by
  // hand whenever that table reprices (last: 2026-11-13, the fast-tier move).
  "video-analysis": 2271,
  // Like video-analysis above, the real per-run cost is bucketed — here by
  // FAMILY × duration (see estimateNodeCredits + the node's live badge). This
  // key is the bare `video-audit` model id, so it carries that id's catalog
  // price: the re-audit family's 600s ceiling (credit-estimate-tables.test.ts
  // pins the two together). It is NOT the table-wide max — the auto family is
  // a SEPARATE catalog id (`video-audit:auto`, 1953) — so treat this purely as
  // a last-resort floor: every real quoting path (node badge, canvas total,
  // run-confirm, precheck) resolves a bucketed composite first.
  "video-audit": 1073,
}, unitPriceRows(UNIT_NODE_DEFINITIONS));

/** Motion-transfer composite credit costs (mirrors STATIC_CREDIT_COSTS in backend) */
const MOTION_CREDIT_COSTS: Record<string, number> = {
  "kling-3.0-motion:5s": 150,
  "kling-3.0-motion:10s": 300,
  "kling-3.0-motion:15s": 450,
  "kling-3.0-motion:30s": 900,
  "kling-3.0-motion:1080p:5s": 250,
  "kling-3.0-motion:1080p:10s": 500,
  "kling-3.0-motion:1080p:15s": 750,
  "kling-3.0-motion:1080p:30s": 1500,
  "motion-transfer:5s": 80,
  "motion-transfer:10s": 150,
  "motion-transfer:15s": 230,
  "motion-transfer:30s": 450,
  "motion-transfer:1080p:5s": 120,
  "motion-transfer:1080p:10s": 230,
  "motion-transfer:1080p:15s": 340,
  "motion-transfer:1080p:30s": 680,
}

// ---------------------------------------------------------------------------
// generate-video-pro — DISPLAY-ONLY credit estimate.
//
// UI-side twin of the money-authoritative closed-form in
// `backend/src/ee/billing/generate-video-pro-credits.ts`
// (`computeGenerateVideoProPricing`). `gvpSplit` transcribes the SAME
// segment-split algorithm as that file's module-local `computeSplit` (itself
// a verbatim copy of the plan's Task 2 `computeSplit`) — keep all three in
// sync if the split algorithm ever changes. This function is NEVER
// authoritative for billing; only the backend helper is.
// ---------------------------------------------------------------------------

const GVP_SPLIT = { minSeg: 4, maxSeg: 15, lossSec: 0.3, capSec: 120 } as const

/** Segment-count ceiling — mirrors EXPLICIT_MAX_SEGMENTS in the backend's
 *  `ee/billing/generate-video-pro-credits.ts` and the plugin plan schema's
 *  own 24. On a short-segment provider this binds BEFORE the duration cap
 *  (veo3 at 8s/segment delivers ~185s of a 300s request), and the run is
 *  shortened to fit — so the estimate must bound its count the same way. */
const GVP_MAX_SEGMENTS = 24

interface GvpSplitResult {
  mode: "single" | "multi"
  clampedD: number
  n: number
  s: number
  durations: number[]
}

function gvpSplit(requestedSec: number): GvpSplitResult {
  const d = Math.min(Math.max(Math.round(requestedSec), GVP_SPLIT.minSeg), GVP_SPLIT.capSec)
  if (d <= GVP_SPLIT.maxSeg) return { mode: "single", clampedD: d, n: 1, s: d, durations: [d] }
  let n = 2
  while (n * GVP_SPLIT.maxSeg < d + GVP_SPLIT.lossSec * (n - 1)) n++
  const s = Math.ceil(d + GVP_SPLIT.lossSec * (n - 1))
  const base = Math.floor(s / n)
  const durations = new Array<number>(n).fill(base)
  durations[0] += s - base * n
  for (let i = 0; i < n - 1; i++) {
    if (durations[i] > GVP_SPLIT.maxSeg) {
      durations[i + 1] += durations[i] - GVP_SPLIT.maxSeg
      durations[i] = GVP_SPLIT.maxSeg
    }
  }
  return { mode: "multi", clampedD: d, n, s, durations }
}

/** Static fallback for the generate-video-pro flat fee (STATIC_CREDIT_COSTS in
 *  backend/src/ee/billing/credits.ts), used only while the live cache is cold. */
const GVP_FEE_FALLBACK = 100

/** Reads the live price of a price row: undefined while it has none. */
type PriceOf = (rowId: string) => number | undefined

/** Per-second BASE rate for a (provider, resolution, ref) combination: the live
 *  cached price of the row the server's formulas read it from
 *  (`videoSecondRateRow`, `@nodaro/render-rules`). While that row has no live
 *  price, the model's OWN listed 8-second price at that size (`MODEL_CATALOG`),
 *  never another model's. 0 for a provider priced per segment (`gvpSegmentCost`). */
function gvpPerSecRate(provider: string, resolution: string, ref: boolean, priceOf: PriceOf): number {
  const row = videoSecondRateRow(provider, resolution, ref)
  const cached = priceOf(row.id)
  if (cached !== undefined) return cached / row.seconds
  if (!gvpIsPerSecPriced(provider)) return 0
  // MiniMax H3's row is its 8-second price already (it names only the smaller size, and a reference costs the same).
  const listed = isMinimaxH3Provider(provider) ? row.id : `${provider}:8s:${resolution}${ref ? "-ref" : ""}`
  return (getModel(provider)?.pricing.find((price) => price.identifier === listed)?.credits ?? 0) / 8
}

/** True when this provider prices on the LINEAR per-second axis (the
 *  Seedance-2 family + minimax-h3). UI twin of the backend's `hasPerSecRate`. */
function gvpIsPerSecPriced(provider: string): boolean {
  return isSeedance2Provider(provider) || isMinimaxH3Provider(provider)
}

/** Display-side cost of ONE keyframes segment on a flat-priced provider —
 *  exactly one plain image-to-video generation, through the same canonical
 *  identifier the backend's `segmentCost` builds. 0 while the cache is cold
 *  (the badge fills in once `useModelCredits` resolves) rather than a
 *  borrowed number from another model. The audio is the backend's
 *  (`gvpSegmentAudio`): what the model renders from the node's
 *  `generateAudio` (on when unset) — the same row the run reserves. */
function gvpSegmentCost(provider: string, resolution: string, durationSec: number, generateAudio: boolean | undefined, priceOf: PriceOf): number {
  const identifier = buildVideoCreditModelIdentifier(
    provider, durationSec, gvpSegmentAudio(generateAudio), "image-to-video", undefined, resolution, false,
  )
  return priceOf(identifier) ?? priceOf(provider) ?? 0
}

/** UI twin of the backend's `computePreferredSplit` (preferred-point lever,
 *  ee/billing/generate-video-pro-credits.ts) — keep in lock-step. Before
 *  2026-08-03 the estimate ignored `preferredSegmentSec` entirely and
 *  misquoted every levered run. */
function gvpPreferredSplit(requestedSec: number, preferredSec: number): GvpSplitResult {
  const d = Math.min(Math.max(Math.round(requestedSec), GVP_SPLIT.minSeg), GVP_SPLIT.capSec)
  const pref = Math.min(Math.max(Math.round(preferredSec), GVP_SPLIT.minSeg), GVP_SPLIT.maxSeg)
  let n = Math.max(1, Math.round(d / pref))
  const sOf = (k: number): number => Math.ceil(d + GVP_SPLIT.lossSec * (k - 1))
  while (n > 1 && Math.floor(sOf(n) / n) < GVP_SPLIT.minSeg) n--
  while (Math.ceil(sOf(n) / n) > GVP_SPLIT.maxSeg) n++
  if (n === 1) return { mode: "single", clampedD: d, n: 1, s: d, durations: [d] }
  const s = sOf(n)
  const base = Math.floor(s / n)
  const r = s - base * n
  const durations = new Array<number>(n).fill(base)
  for (let i = 0; i < r; i++) durations[i] += 1
  return { mode: "multi", clampedD: d, n, s, durations }
}

/** Explicit-durations adoption (scene-aligned runs, 2026-08-03) — display-side
 *  mirror of the backend's `explicitSplit`, minus the throw: a malformed array
 *  returns null → classic split for the badge (the server rejects the run
 *  loudly at reserve; the estimate must merely not lie about a valid one). */
function gvpExplicitSplit(requestedSec: number, segmentDurations: number[]): GvpSplitResult | null {
  const d = Math.min(Math.max(Math.round(requestedSec), GVP_SPLIT.minSeg), GVP_SPLIT.capSec)
  const n = segmentDurations.length
  if (
    n < 1 || n > 24 ||
    segmentDurations.some((x) => !Number.isInteger(x) || x < GVP_SPLIT.minSeg || x > GVP_SPLIT.maxSeg)
  ) {
    return null
  }
  const s = segmentDurations.reduce((a, b) => a + b, 0)
  if (n === 1) return { mode: "single", clampedD: d, n: 1, s: d, durations: [d] }
  return { mode: "multi", clampedD: d, n, s, durations: [...segmentDurations] }
}

/** Display-only credit estimate for a generate-video-pro node's popup/badge.
 *  Exported so the node's Run strip shows the SAME closed-form number the
 *  popup does (single-segment composite for ≤15s, fee + per-second segment
 *  math beyond) instead of a fixed single-segment approximation. Honors the
 *  same split-selection precedence as the backend: explicit `segmentDurations`
 *  > `preferredSegmentSec` > classic pack-to-cap. Once the server's
 *  own price of the node's Run (`lib/video-pro-quote.ts`) is in, that. */
export function estimateGenerateVideoProCredits(data: GenerateVideoProNodeData, hasOpeningVideo = false): number {
  return getCachedCredits(videoProQuoteKey(data, hasOpeningVideo)) ?? countGenerateVideoPro(data, getCachedCredits)
}

/** The run counted from its price rows, each read through `priceOf`. */
function countGenerateVideoPro(data: GenerateVideoProNodeData, priceOf: PriceOf): number {
  const provider = data.provider || "seedance-2"
  // The tier the run renders and is billed at (the pro pricing's own rule): a
  // stored tier the model renders as another (Vidu Q4's 540p, a 360p written
  // into JSON) is quoted at the tier it runs at, never at its own row.
  const resolution = gvpRenderResolution(provider, data.resolution || "720p")
  const duration = videoProSeconds(data.duration) ?? GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC
  const explicit =
    Array.isArray(data.segmentDurations) && data.segmentDurations.length > 0
      ? gvpExplicitSplit(duration, data.segmentDurations)
      : null
  const usePreferred =
    explicit === null && typeof data.preferredSegmentSec === "number" && Number.isFinite(data.preferredSegmentSec)
  const split =
    explicit ?? (usePreferred ? gvpPreferredSplit(duration, data.preferredSegmentSec as number) : gvpSplit(duration))

  if (split.mode === "single") {
    // Single-segment run behaves like a normal t2v run — same identifier the
    // backend's single-mode path uses, so the cached composite (when warm)
    // tracks the real reservation exactly for the common ≤15s case.
    const identifier = buildVideoCreditModelIdentifier(
      provider, split.clampedD, gvpSegmentAudio(data.generateAudio), "text-to-video", undefined, resolution, false,
    )
    const cached = priceOf(identifier)
    if (cached !== undefined) return cached
    return Math.ceil(gvpPerSecRate(provider, resolution, false, priceOf) * split.clampedD)
  }

  const fee = priceOf("generate-video-pro") ?? GVP_FEE_FALLBACK

  // FLAT-PRICED providers (veo3 family, the Gemini Omni family, grok-i2v,
  // happyhorse-ref2v, wan-3/wan-3-prime, happywan/happywan-prime) have no per-second axis HERE — GVP
  // prices them per SEGMENT composite, matching the backend's `segmentCost`
  // reserve. (Wan is duration-priced on the plain generate-video path, but it
  // is deliberately out of GVP_EXTEND_PROVIDERS, so the pro engine renders it
  // keyframes-only like the rest of this branch.) They render keyframes-only:
  // every segment is an independent image-to-video generation, so the estimate
  // is the fee plus each segment's own composite. Mirrors the backend's
  // `segmentCosts` reserve; the per-second formula below would multiply a
  // meaningless 0 rate.
  //
  // Segment COUNT comes from the provider's own longest segment, not the
  // Seedance-shaped 15s in GVP_SPLIT — veo3 caps at 8s, so a 30s request is 4
  // segments there and 2 here if the constant were used. The backend's packer
  // picks the exact lengths; this display estimate only needs the count and a
  // representative length (flat-priced models charge the same for any length,
  // and the duration-tiered one is close enough for a badge).
  if (!gvpIsPerSecPriced(provider)) {
    const maxSeg = maxSegmentSecFor(provider) || GVP_SPLIT.maxSeg
    // Bounded by the same 24-segment ceiling the backend packer honours: on a
    // short-segment provider the ceiling binds before the duration cap (veo3
    // at 8s/segment delivers ~185s), and the run is SHORTENED to fit. An
    // unbounded count here would quote segments the run will never generate —
    // reachable via an imported workflow carrying a duration above the
    // slider's own limit.
    const n = Math.min(GVP_MAX_SEGMENTS, Math.max(1, Math.ceil(split.clampedD / maxSeg)))
    const per = Math.max(1, Math.round(split.clampedD / n))
    return fee + n * gvpSegmentCost(provider, resolution, per, data.generateAudio, priceOf)
  }

  const noRefPerSec = gvpPerSecRate(provider, resolution, false, priceOf)
  const refPerSec = gvpPerSecRate(provider, resolution, true, priceOf)
  // Context-tail override — same [2,15] clamp as the backend helper so the
  // strip estimate tracks the real reservation when the user raises the tail.
  const tailSec = Math.min(15, Math.max(SEEDANCE_2_CONTINUATION_REF_SEC,
    typeof data.contextTailSec === "number" && Number.isFinite(data.contextTailSec) ? data.contextTailSec : SEEDANCE_2_CONTINUATION_REF_SEC))
  // First-segment bill mirrors the backend's `firstSegBillSec`: the classic
  // path pads at maxSeg (worst case); levered/explicit paths bill durations[0]
  // (the constant would over-pad and can go negative in the ref term).
  const firstSegBillSec = explicit !== null || usePreferred ? split.durations[0]! : GVP_SPLIT.maxSeg
  return (
    fee +
    Math.ceil(noRefPerSec * firstSegBillSec) +
    Math.ceil(refPerSec * ((split.n - 1) * tailSec + (split.s - firstSegBillSec)))
  )
}

// ---------------------------------------------------------------------------
// edit-video-pro — DISPLAY-ONLY credit estimate. Span-replace sibling of
// generate-video-pro above: reuses the SAME gvpSplit/gvpPerSecRate helpers
// (single source of truth for the split algorithm + per-second rate lookup).
// UI-side twin of `computeEditVideoProPricing` in
// `backend/src/ee/billing/edit-video-pro-credits.ts` — keep both in sync if
// the reserve formula ever changes. NEVER authoritative for billing.
// ---------------------------------------------------------------------------

/** Static fallback for the edit-video-pro flat fee (STATIC_CREDIT_COSTS in
 *  backend/src/ee/billing/credits.ts), used only while the live cache is cold.
 *  Post-redenomination value (2026-08-03 fix — was the stale pre-x10 10). */
const EVP_FEE_FALLBACK = 100

/** Display-only estimate for an edit-video-pro node. The client can't know
 *  the source's resolution tier (server probes at reserve) — display at 720p. */
function estimateEditVideoProCredits(data: EditVideoProNodeData, priceOf: PriceOf): number {
  const provider = data.provider || "seedance-2"
  const given = editVideoProSpan(data)
  const spanStart = Math.max(0, given.spanStart)
  const spanEnd = given.spanEnd
  const span = Math.min(Math.max(spanEnd - spanStart, 4), 120)
  const D = data.sourceDurationSec
  const headExists = spanStart > 0
  const tailExists = D === undefined ? true : D - spanEnd > 0.05
  const loss = 0.3 * ((headExists ? 1 : 0) + (tailExists ? 1 : 0))
  const split = gvpSplit(span + loss)
  const refOut = spanStart >= SEEDANCE_2_CONTINUATION_REF_SEC ? 1 : 0
  const refIn = D === undefined ? 1 : (tailExists && D - spanEnd >= SEEDANCE_2_CONTINUATION_REF_SEC ? 1 : 0)
  const fee = priceOf("edit-video-pro") ?? EVP_FEE_FALLBACK
  const refPerSec = gvpPerSecRate(provider, "720p", true, priceOf)
  return fee + Math.ceil(refPerSec * (split.s + (refOut + (split.n - 1) + refIn) * SEEDANCE_2_CONTINUATION_REF_SEC))
}

/**
 * The run of a Generate Video Pro or an Edit Video Pro node counted from its
 * price rows, each read through `priceOf`: what a run estimate shows while it
 * has no price of the whole run from the server. Undefined for any other node.
 */
export function countVideoPro(node: WorkflowNode, nodes: ReadonlyArray<WorkflowNode>, edges: ReadonlyArray<WorkflowEdge>, priceOf: PriceOf): number | undefined {
  if (node.type === "edit-video-pro") return estimateEditVideoProCredits(node.data as EditVideoProNodeData, priceOf)
  if (node.type !== "generate-video-pro") return undefined
  return countGenerateVideoPro(withWiredSettings(node, nodes, edges).data as GenerateVideoProNodeData, priceOf)
}

/**
 * WHICH VIDEO-AUDIT CREDIT FAMILY — the node badge's rule verbatim
 * (video-audit-node.tsx): an edge into the `analysis` target prices under the
 * cheaper `video-audit` family (re-audit only); nothing wired prices under
 * `video-audit:auto`, because the node runs its own fast analysis first.
 *
 * It is a GRAPH fact, not a node-data field, so it needs the edges. Callers
 * WITHOUT graph context (no edges / no node id) get `false` → the pricier auto
 * family: an estimate may over-quote, it must never under-quote. The ONE rule
 * lives here so `getModelIdentifier` (the live-cost path) and
 * `estimateNodeCredits` (the cold-cache fallback) can't disagree with the badge.
 */
export function videoAuditAnalysisWired(
  nodeId: string | undefined,
  edges?: ReadonlyArray<{ target: string; targetHandle?: string | null }>,
): boolean {
  if (!nodeId || !edges) return false
  return edges.some((e) => e.target === nodeId && e.targetHandle === "analysis")
}

/**
 * The rows the editor compares when Wan 2.7 VideoEdit is charged the larger of
 * its flat row and its size's rate (`videoToVideoClipPrice`): the live charged
 * prices when ALL of its rows are cached, else the seeded rows
 * (`v2vSeededRowCredits`) — never one of each, which would compare a marked-up
 * price with a base one.
 */
export function videoToVideoClipRowOf(id: string): number | undefined {
  const rows = [WAN_VIDEOEDIT_FLOOR_CREDIT_ID, ...V2V_CLIP_RATE_IDS.filter((r) => r.startsWith(`${WAN_VIDEOEDIT_FLOOR_CREDIT_ID}:`))]
  if (rows.every((r) => getCachedCredits(r) !== undefined)) return getCachedCredits(id) ?? v2vSeededRowCredits(id)
  return v2vSeededRowCredits(id)
}

/**
 * Estimate credit cost for a single node, reading node data for variable-cost nodes.
 *
 * `edges` is optional graph context — only edge-priced node types read it
 * (today: video-audit, whose credit FAMILY depends on whether an analysis is
 * wired). Omitting it never throws; it just falls back to that type's
 * never-under-quoting default.
 */
export function estimateNodeCredits(
  storedNode: { id?: string; type?: string; data?: Record<string, unknown> },
  edges?: ReadonlyArray<{ source?: string; target: string; targetHandle?: string | null }>,
  /** With `edges`, lets a node with a Settings input be priced as it runs. */
  nodes?: ReadonlyArray<{ id: string; type?: string | null; data?: unknown }>,
  /** The nodes about to run, for a whole-run estimate (see `getCostMultiplier`). */
  reruns?: ReadonlySet<string>,
): number {
  const node = withWiredSettings(storedNode, nodes, edges)
  const nodeType = node.type ?? ""
  // A node unit priced by its settings (its price-id.ts): the row its run
  // reserves — the live charged price when cached, else the price mirror's
  // row, else its type's own row. A unit without one is priced below.
  const unitCreditId = unitCreditIdOf(nodeType, node.data, wiredInputsOf(node.id, edges))
  if (unitCreditId !== undefined) {
    return getCachedCredits(unitCreditId) ?? NODE_CREDIT_COSTS[unitCreditId] ?? NODE_CREDIT_COSTS[nodeType] ?? 0
  }
  // Component nodes: the published price stored on the node data, or a run's without the pictures it is not given
  if (nodeType === "component" && node.data) {
    const component = expectNodeOf({ ...node, id: node.id ?? "" } as WorkflowNode, "component")
    return getCachedComponentCredits(component.id, component.data, edges)
  }
  // 3D Render Pro aggregates several paid stages and has no flat price, so the
  // estimate is the LIVE configured cost or nothing. A constant here would be
  // printed on every canvas and be wrong on every install.
  if (nodeType === "pro-3d-render") {
    return getCachedCredits(PRO3D_RENDER_CREDIT_ID) ?? 0
  }
  if (nodeType === "generate-video-pro" && node.data) {
    return estimateGenerateVideoProCredits(node.data as GenerateVideoProNodeData, edges?.some(edge => edge.target === node.id && edge.targetHandle === "videoReferences"))
  }
  if (nodeType === "edit-video-pro" && node.data) {
    return estimateEditVideoProCredits(node.data as EditVideoProNodeData, getCachedCredits)
  }
  if (nodeType === "still-to-video") {
    const sec = audioIsolationQuotedSec({ id: node.id ?? "" }, (nodes ?? []) as WorkflowNode[], (edges ?? []) as WorkflowEdge[], reruns)
    return stillVideoCredits(getCachedCredits(STILL_VIDEO_RATE) ?? 2, node.data?.resolution, sec ?? 60)
  }
  if (nodeType === "motion-transfer" && node.data) {
    // The driving video's length as the graph gives it, else the most its
    // orientation runs — never the node's own `videoDuration` (decided 2026-11-18).
    const quote = motionTransferQuote(
      { ...storedNode, id: storedNode.id ?? "" } as WorkflowNode,
      (nodes ?? []) as WorkflowNode[],
      (edges ?? []) as WorkflowEdge[],
      reruns,
      getCachedCredits,
    )
    // A per-second rate is the price of ONE unit (four seconds): every estimate
    // multiplies it by the units (PRICING_UNIT_ESTIMATORS); a Wan Animate floor
    // row is the whole price (units 1).
    return MOTION_CREDIT_COSTS[quote.creditId] ?? NODE_CREDIT_COSTS[quote.creditId] ?? NODE_CREDIT_COSTS["motion-transfer"] ?? 0
  }
  if (nodeType === "video-to-video" && node.data) {
    // HappyHorse Edit / Wan 2.7 VideoEdit: the row of the clip's length as the
    // graph gives it, else the model's longest clip (decided 2026-11-18). A
    // rate row is the price of ONE unit (four seconds): every estimate
    // multiplies it by the units (PRICING_UNIT_ESTIMATORS).
    const quote = videoToVideoQuote(
      { ...storedNode, id: storedNode.id ?? "" } as WorkflowNode,
      (nodes ?? []) as WorkflowNode[],
      (edges ?? []) as WorkflowEdge[],
      videoToVideoClipRowOf,
      reruns,
    )
    if (quote) return getCachedCredits(quote.creditId) ?? NODE_CREDIT_COSTS[quote.creditId] ?? NODE_CREDIT_COSTS["video-to-video"] ?? 0
  }
  // Audio Isolation (decided 2026-11-18): the price of ONE started ten seconds
  // of its audio; every estimate multiplies it by the units (PRICING_UNIT_ESTIMATORS).
  if (nodeType === "audio-isolation") {
    return getCachedCredits(AUDIO_ISOLATION_RATE_ID) ?? NODE_CREDIT_COSTS[AUDIO_ISOLATION_RATE_ID] ?? 0
  }
  // Voice Changer (decided 2026-11-22): the price of ONE started ten seconds
  // of the audio it revoices; every estimate multiplies it by the units (PRICING_UNIT_ESTIMATORS).
  if (nodeType === "voice-changer") {
    return getCachedCredits(VOICE_CHANGER_RATE_ID) ?? NODE_CREDIT_COSTS[VOICE_CHANGER_RATE_ID] ?? 0
  }
  if (nodeType === "web-scrape" && node.data) {
    const rawActor = node.data.actor
    const actor = isScraperActor(rawActor) ? rawActor : "google-search"
    const mode = node.data.mode === "site" ? "site" : "page"
    const modelId = buildScraperCreditId({ actor, mode })
    return SCRAPER_CREDIT_COSTS[modelId] ?? NODE_CREDIT_COSTS["web-scrape"] ?? 0
  }
  if (nodeType === "meta-ads-scrape" && node.data) {
    // 1 credit per requested ad, tiered on count × sources, plus the optional
    // per-ad analysis multiple — the same builder the backend uses (shared).
    const modelId = metaAdsScrapeCreditIdFromNode(node.data)
    return META_ADS_SCRAPE_CREDIT_COSTS[modelId] ?? NODE_CREDIT_COSTS["meta-ads-scrape"] ?? 0
  }
  if (nodeType === "instagram-scrape" && node.data) {
    const modelId = instagramScrapeCreditIdFromNode(node.data)
    return INSTAGRAM_SCRAPE_CREDIT_COSTS[modelId] ?? NODE_CREDIT_COSTS["instagram-scrape"] ?? 0
  }
  if (nodeType === "social-search" && node.data) {
    // The page count the run reserves — the same builder the backend uses.
    const modelId = socialSearchCreditIdFromNode(node.data)
    return getCachedCredits(modelId) ?? SOCIAL_SEARCH_CREDIT_COSTS[modelId] ?? NODE_CREDIT_COSTS["social-search"] ?? 0
  }
  if (nodeType === "video-analysis" && node.data) {
    // data.llmModel stores the TIER string ("fast"/"pro"/"ultra"/"mixed"/…) —
    // resolve it to the engine id first (audit fix: the raw tier built
    // non-existent ids like "video-analysis:fast:180s", silently falling back
    // to the flat 1-credit placeholder for every fast/pro node).
    const model = resolveVideoAnalysisModel(node.data.llmModel as string | undefined)
    // A probed YouTube duration is trusted only while it still matches the node's
    // current youtubeUrl (a URL edit invalidates it). For a WIRED video the
    // upstream-probe hook caches the metadata-read duration on the node as
    // `probedVideo` (url-bound; rewritten when the upstream changes) — read it
    // as the fallback so this estimate agrees with the node's own live badge
    // instead of quoting the :600s ceiling (reported 2026-08-02: the confirm
    // dialog said ~1868 for a 72s clip the run then billed at 470). No graph
    // context here to re-verify the url, and none needed: this is display-only
    // (the reserve is computed server-side from the real length), and a stale
    // window only exists for the moment between rewire and the hook's re-probe.
    const probed = node.data.probedYoutube as { url: string; durationSec: number } | undefined
    const probedWired = node.data.probedVideo as ProbedVideoInfo | undefined
    // A Social Search's posts wired in: the longest of their videos (each post
    // is charged by its own) — never a `probedVideo` left from an earlier wire.
    const fromPosts = wiredSocialPostsVideoSec(node.id ?? "", edges, nodes, reruns)
    const durationSec = fromPosts !== null
      ? fromPosts
      : (probed && probed.url === node.data.youtubeUrl ? probed.durationSec : undefined) ?? probedWired?.durationSec
    if (model === "smart" || model === "lite") return smartAnalysisBase(buildVideoAnalysisCreditId(model, durationSec)) ?? NODE_CREDIT_COSTS["video-analysis"] ?? 0
    const bucketSec = bucketSecondsFromCreditId(buildVideoAnalysisCreditId(model, durationSec))
    // The $-derived formula moved to the private @nodaroai/cloud-plugins formula (output published as VIDEO_ANALYSIS_BUCKET_CREDITS)
    // (S5) — look up the precomputed credit table instead of computing it here.
    return bucketSec !== null
      ? VIDEO_ANALYSIS_BUCKET_CREDITS[buildVideoAnalysisCreditId(model, bucketSec)] ?? NODE_CREDIT_COSTS["video-analysis"] ?? 0
      : NODE_CREDIT_COSTS["video-analysis"] ?? 0
  }
  // Content Recipe / Content Ideas: the composite the run reserves (the
  // effective model's tier; for ideas, the per-five-ideas bucket) — the live
  // charged price when cached, else the cold-cache table above.
  if (nodeType === "content-recipe" && node.data) {
    const id = contentRecipeCreditId(node.data.llmModel, node.data.reasoningEffort as string | undefined)
    return getCachedCredits(id) ?? NODE_CREDIT_COSTS[id] ?? 0
  }
  if (nodeType === "content-ideas" && node.data) {
    const id = contentIdeasCreditId(node.data.count, node.data.llmModel, node.data.reasoningEffort as string | undefined)
    return getCachedCredits(id) ?? NODE_CREDIT_COSTS[id] ?? 0
  }
  // Audio Sync: priced per source aligned to the reference — the wired source
  // count, from the edges (the SAME count getModelIdentifier and the node pill
  // read). No edges → the 6-source ceiling (never under-quote).
  if (nodeType === "audio-sync") {
    return NODE_CREDIT_COSTS[audioSyncCreditId(audioSyncWiredSourceCount(node.id, edges))] ?? 0
  }
  // A render (Apply EDL, Speaker View): the per-minute rate of the row its
  // registry entry names for the render's quality (and Speaker View's price
  // tier, read off the graph) — the SAME id getModelIdentifier names. A rate:
  // every estimate multiplies it by the render's minutes.
  if (isRenderNodeType(nodeType)) {
    const id = renderEstimateCreditId({ id: node.id, type: nodeType, data: node.data }, nodes as never, edges as never, reruns ?? NO_RERUNS, readPlan)
    return (id !== undefined ? NODE_CREDIT_COSTS[id] : undefined) ?? 0
  }
  if (nodeType === "video-audit" && node.data) {
    // Family from the edges (see videoAuditAnalysisWired), duration from the
    // node's url-bound `probedVideo` cache — the SAME two inputs the node badge
    // feeds buildVideoAuditCreditId, so the canvas total and the per-node pill
    // can only ever quote the same row. No YouTube alternative on this node, so
    // there is no probedYoutube fallback to consider. Unknown duration →
    // buildVideoAuditCreditId's own 600s ceiling composite (never a bare id).
    const probedWired = node.data.probedVideo as ProbedVideoInfo | undefined
    const creditId = buildVideoAuditCreditId({
      analysisProvided: videoAuditAnalysisWired(node.id, edges),
      durationSec: probedWired?.durationSec,
    })
    return VIDEO_AUDIT_BUCKET_CREDITS[creditId] ?? NODE_CREDIT_COSTS["video-audit"] ?? 0
  }
  return NODE_CREDIT_COSTS[nodeType] ?? 0
}

/**
 * Executable types that run on the SERVER only — the editor has no single-node
 * path for them (a private plugin runs them, against facts of the run such as
 * the message that started it). Every "Run this node" entry point runs them
 * "from here" on the server instead; execute-node.ts refuses them.
 */
export const SERVER_RUN_ONLY_TYPES: ReadonlySet<string> = new Set(["telegram-account-send"])

// Group/Collect are non-executable aggregators (resolved at field-resolution time, no jobs created).
// DO NOT add "group" or "collect" to EXECUTABLE_TYPES — they fall through to no-op cases in execute-node.ts.
// Legacy types ∪ every node unit that runs something (execution.kind ≠ "source").
export const EXECUTABLE_TYPES = composeSet("EXECUTABLE_TYPES", new Set([
  "generate-script",
  "generate-image",
  "modify-image",
  "upscale-image",
  "remove-background",
  "image-to-video",
  "video-to-video",
  "switchx",
  "text-to-video",
  // Unified video node — backend registers in NODE_REGISTRY + payload-builder
  // (Tasks 3.1/3.4). Listed here ahead of the dedicated frontend wire-up
  // (Task 5.1) so the backend's NODE_REGISTRY × EXECUTABLE_TYPES parity check
  // (node-registry-sync.test.ts) stays green.
  "generate-video",
  // Seedance-2-family multi-segment stitch variant of generate-video (Task 13).
  "generate-video-pro",
  // Span-replace sibling of generate-video-pro (Task 14) — Seedance-2-family
  // reference-bridge edit of an existing video's [spanStart, spanEnd) window.
  "edit-video-pro",
  "text-to-speech",
  "generate-music",
  "text-to-audio",
  "suno-generate",
  "suno-cover",
  "suno-extend",
  "suno-lyrics",
  "suno-separate",
  "audio-separation",
  "suno-music-video",
  "suno-mashup",
  "suno-replace-section",
  "suno-style-boost",
  "suno-add-instrumental",
  "suno-add-vocals",
  "suno-convert-wav",
  "suno-upload-extend",
  "transcribe",
  "lip-sync",
  "speech-to-video",
  "ai-avatar",
  "cinematic-avatar",
  "motion-transfer",
  "video-upscale",
  "video-depth",
  "extend-video",
  "video-retake",
  "face-swap",
  "video-sfx",
  "video-mask",
  "generate-mask",
  "video-composer",
  "after-effects",
  "lottie-overlay",
  "3d-title",
  "generate-3d-scene",
  "edit-3d-scene",
  "pro-3d-render",
  "motion-graphics",
  "composite",
  "render-video",
  "combine-videos",
  "apply-edl",
  "edit-plan",
  "camera-switch",
  "speaker-frames",
  "speaker-view",
  "assemble-narrated-video",
  "image-collage",
  "image-overlay",
  "video-overlay",
  "merge-video-audio",
  // Replace Audio — a cloud plugin node (job + poll, like merge-video-audio).
  "replace-audio",
  "still-to-video",
  "slideshow",
  "trim-audio",
  "split-media",
  "extract-audio",
  "silence-detect",
  "audio-sync",
  "trim-video",
  "extract-frame",
  "transcode-video",
  "speed-ramp",
  "loop-video",
  "fade-video",
  "mask-composite",
  "resize-video",
  "adjust-volume",
  "pitch-tempo",
  "audio-fx",
  "add-captions",
  "mix-audio",
  "combine-audio",
  "scene",
  "character",
  "face",
  "object",
  "creature",
  "location",
  "llm-chat",
  "combine-text",
  "split-text",
  "extract-field",
  "json-process",
  "filter-list",
  "deduplicate",
  "merge-lists",
  "sort-list",
  "selector",
  "audio-isolation",
  "text-to-dialogue",
  "image-to-text",
  "describe-to-picker",
  "voice-changer",
  "voice-changer-pro",
  "dubbing",
  "voice-remix",
  "voice-design",
  "forced-alignment",
  "sub-workflow",
  "webhook-output",
  "social-media-format",
  "instagram-post",
  "tiktok-post",
  "youtube-upload",
  "linkedin-post",
  "x-post",
  "facebook-post",
  "telegram-post",
  "publish-social",
  // Runs on the server only (Run from here): a private plugin sends it.
  "telegram-account-send",
  "telegram-channel-feed",
  "save-to-storage",
  // Collections: both answer from their route directly (no job to poll).
  "collection-read",
  "collection-write",
  // The post readers answer from their route directly too.
  "inspiration-read",
  "competitor-read",
  "qa-check",
  "image-critic",
  "web-scrape",
  // Site Capture — the route answers with a job id; the run polls it (site-capture-execute.ts).
  "site-capture",
  "meta-ads-scrape",
  "instagram-scrape",
  // Social Search — a cloud plugin node (job + poll, like video-analysis).
  "social-search",
  "video-analysis",
  // AI Audit — re-watches a clip against an analysis and emits the CORRECTED
  // analysis (same payload shape as video-analysis, so it chains anywhere an
  // analysis does). Priced per family × duration bucket (estimateNodeCredits).
  "video-audit",
  // Steal-the-format pair — cloud plugin nodes (job + poll, like video-analysis).
  "content-recipe",
  "content-ideas",
  // UGC video — Nodaro Cloud plugin nodes (ugc-execute.ts here; the
  // orchestrator's sync-HTTP lane on the server).
  "ugc-creator",
  "ugc-script",
  "ugc-clips",
  "ugc-clip",
  "ugc-cards",
  "ugc-finish-clips",
  "router",
  "teleport-send",
  "teleport-receive",
  "component",
  "generative-pipeline",
  "reduce",
  "reference-sheet",
  "reference-board",
]), UNIT_NODE_DEFINITIONS.filter((u) => u.execution.kind !== "source").map((u) => u.type));

/** The node types that fold their inputs into one run (Choose Best, Content
 * Ideas) — DERIVED from @nodaro/shared FAN_IN_TARGETS, the one table both
 * engines read (per edge, via isFanInEdge). */
export const FAN_IN_NODE_TYPES: ReadonlySet<string> = new Set(Object.keys(FAN_IN_TARGETS))

export const MAX_CONSECUTIVE_POLL_FAILURES = 20;

/** Update currentJobProgress only if value changed, avoiding no-op store updates. */
export function updateProgressIfChanged(
  nodeId: string,
  newProgress: number,
  updateNodeData: (id: string, data: Record<string, unknown>) => void,
): void {
  const prev = (useWorkflowStore.getState().nodes.find(n => n.id === nodeId)?.data as Record<string, unknown>)?.currentJobProgress;
  if (newProgress !== prev) {
    updateNodeData(nodeId, { currentJobProgress: newProgress });
  }
}

/** Mirror of updateProgressIfChanged for the self-heal "Recovering" flag —
 *  only writes on transitions so the 2s poll doesn't churn node data. */
export function updateRecoveringIfChanged(
  nodeId: string,
  recovering: boolean,
  updateNodeData: (id: string, data: Record<string, unknown>) => void,
): void {
  const prev = (useWorkflowStore.getState().nodes.find(n => n.id === nodeId)?.data as Record<string, unknown>)?.jobRecovering;
  if (recovering !== Boolean(prev)) {
    updateNodeData(nodeId, { jobRecovering: recovering });
  }
}

/** Twin of `updateRecoveringIfChanged` for the `pending_review` hold flag —
 *  writes ONLY on a real transition, so a 2s poll tick neither re-renders nor
 *  re-dirties every node it touches. Read by BaseNode's `<NodePolicyOverlay>`;
 *  written by `getJobStatusLeanForNode` on behalf of the ~19 poll loops. */
export function updateAwaitingReviewIfChanged(
  nodeId: string,
  awaiting: boolean,
  updateNodeData: (id: string, data: Record<string, unknown>) => void,
): void {
  const prev = (useWorkflowStore.getState().nodes.find(n => n.id === nodeId)?.data as Record<string, unknown>)?.jobAwaitingReview;
  if (awaiting !== Boolean(prev)) {
    updateNodeData(nodeId, { jobAwaitingReview: awaiting });
  }
}

export function isExecutableNode(node: WorkflowNode): boolean {
  return EXECUTABLE_TYPES.has(node.type ?? "");
}

// Re-exported from @nodaro/shared (single source of truth) so this set and the
// backend's DEFAULT_EACH_TYPES can never drift apart.
export { FAN_OUT_EACH_TYPES };

/**
 * Estimate the fan-out multiplier for a node based on upstream list/loop nodes.
 * Returns 1 if no fan-out, or the number of list items if fan-out is detected.
 * Multiplies by repeatCount so credit estimates reflect repeated execution.
 */
export function getFanOutMultiplier(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): number {
  // `@nodaro/render-rules`' rule — the stored listing reads it too (decided 2026-10-07).
  const counted = nodeFanOut(node, allNodes, edges, rerunIds, readPlan);
  // The two whose price needs the run's own count: a Generate Video, and a node of several models.
  return runsCounted(node, counted, (id) => readNodeRuns(id, allNodes, edges, rerunIds));
}

export { NO_RERUNS };

/**
 * Node types priced per UNIT of what they make → how many units the estimate
 * prices: minutes of an Apply EDL render, 5-second steps of a trimmed, looped
 * or combined video, steps of an Assemble Narrated Video. Their model cost is
 * the price of ONE unit, so quoting it bare prices one unit of a run that
 * reserves for all of them. Data-driven on purpose: the next per-unit node is
 * one entry here, and every estimate surface picks it up.
 */
const PRICING_UNIT_ESTIMATORS: Readonly<
  Record<
    string,
    (node: WorkflowNode, allNodes: WorkflowNode[], edges: WorkflowEdge[], rerunIds: ReadonlySet<string>) => number
  >
> = {
  "apply-edl": resolveApplyEdlEstimateMinutes,
  // Speaker View renders the edit on its `edl` wire as Apply EDL does: the same
  // length rule. Its reserve is the edit as given, before the turns are split
  // (SV14 b), which a crossfade switch can only shorten — so this leans high.
  "speaker-view": resolveApplyEdlEstimateMinutes,
  // Speaker Frames: started blocks of 1,000 sampled frames — the edit wired in
  // when it is known now; a length not known before the run, 180 min on each
  // camera the run will frame (at most 6); else the 180 min × 6 cameras
  // ceiling (130 blocks).
  // The server's estimate reads the same rule; the reserve counts the run's
  // own frames, and the charge the frames it sampled.
  "speaker-frames": speakerFramesEstimateBlocks,
  "trim-video": videoUtilityPricingUnits,
  "loop-video": videoUtilityPricingUnits,
  "combine-videos": videoUtilityPricingUnits,
  "assemble-narrated-video": videoUtilityPricingUnits,
  // Mask Composite: the started 5 s of its leading video as the graph gives it
  // (`maskCompositeQuotedSec`) — the cap's 60 while it is not known.
  "mask-composite": maskCompositePricingUnits,
  // Video Overlay: 1 for an image-only node (its flat row); with a video layer,
  // the started 5 s of its base — the cap's 12 while the base is not known.
  "video-overlay": videoOverlayPricingUnits,
  "extend-video": extendVideoPricingUnits,
  "video-retake": videoRetakePricingUnits,
  "text-to-speech": speechPricingUnits,
  "text-to-dialogue": speechPricingUnits,
  // Dubbing: the started minutes of its span (the window, else the source's
  // length the measured walk gives), at most 30 — one minute when it is not
  // known (a minimum: the run measures the source).
  "dubbing": (node, allNodes, edges, rerunIds) => dubbingQuotedMinutesOf(withWiredSettings(node, allNodes, edges), allNodes, edges, rerunIds),
  // Video Upscale on Topaz: the Topaz units its target renders at the length
  // the measured walk gives its video wire (else 10 s, a minimum), on the
  // clip's known frame and declared rate (else 16:9 at 30 fps) — the server's
  // estimate reads the same rule (`topazVideoQuoteUnits`). The run measures the
  // real clip, holds that, and is charged the units Topaz reports. Other providers: 1.
  "video-upscale": videoUpscalePricingUnits,
  // Lip Sync on a model charged per second of its audio (OmniHuman 2.0): the
  // billed seconds of the audio the graph or the node's last run gives, else
  // 15 s, shown as an estimate (the server measures the audio before it holds
  // anything). Every other lip-sync model: 1.
  "lip-sync": lipSyncPricingUnits,
  // Motion Transfer at a per-second rate (Kling 3.0 at 720p): a quarter of its
  // four-second row per billed second of the driving video the graph gives,
  // else of the most its orientation runs (10 s / 30 s), shown as an estimate
  // (the server measures the video before it holds anything). Every other
  // model and size: 1 (its tier row is the whole price).
  // The editor's price cache decides a Wan Animate floor, as getModelIdentifier's id does.
  "motion-transfer": (node, allNodes, edges, rerunIds) => motionTransferPricingUnits(node, allNodes, edges, rerunIds, getCachedCredits),
  // Video to Video on HappyHorse Edit / Wan 2.7 VideoEdit: the rate's units
  // for the clip the graph gives (billed seconds ÷ 4), else for the model's
  // longest clip, shown as an estimate (the server reads the clip before it
  // holds anything). 1 for Wan 2.7 VideoEdit at its flat row and every other model.
  "video-to-video": (node, allNodes, edges, rerunIds) => videoToVideoQuote(node, allNodes, edges, videoToVideoClipRowOf, rerunIds)?.units ?? 1,
  // Audio Isolation: one unit of its ten-second row per started ten seconds of
  // the audio the graph gives, else the 30-minute cap's 180, shown as an
  // estimate (the server reads the audio before it holds anything).
  "audio-isolation": audioIsolationPricingUnits,
  // Voice Changer: one unit of its ten-second row per started ten seconds of
  // the audio it revoices (a wired video's sound wins), else the 5-minute cap's
  // 30, shown as an estimate (the server reads the audio before it holds anything).
  "voice-changer": voiceChangerPricingUnits,
};

/**
 * Speech by length (decided 2026-10-06): the units of the (id, units) pair the
 * SAME call `getModelIdentifier` (helpers.ts) reads, so the id and the units
 * flip together — 1 once the server's price for the whole request is cached
 * (that price IS the run's cost), the started hundreds while only the unit row
 * is; 1 when the row is not served (flag off, or a cold cache): the flat row,
 * today's number.
 */
function speechPricingUnits(node: WorkflowNode, allNodes: WorkflowNode[], edges: WorkflowEdge[]): number {
  // Priced as it runs — the same wired view getModelIdentifier reads, so the two never disagree.
  const wired = withWiredSettings(node, allNodes, edges)
  return speechQuote(wired.type ?? "", wired.data as Record<string, unknown>, upstreamSpeechText(wired, allNodes, edges, {}), getCachedCredits)?.priced.units ?? 1
}

/** The node types priced per unit (the registry above) — what the quote-equals-charge parity suite iterates. */
export const PRICING_UNIT_NODE_TYPES: readonly string[] = Object.freeze(Object.keys(PRICING_UNIT_ESTIMATORS));

/**
 * The units a per-unit node's run is CHARGED for, exactly as the server reads
 * them — fractional where the run's are (a retake window set to the frame);
 * 1 for every other node. The id of the whole run's price is built from this
 * (`lib/unit-quote.ts`), so the server prices the same count it reserves.
 */
export function getExactPricingUnits(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
): number {
  const estimator = PRICING_UNIT_ESTIMATORS[node.type ?? ""];
  if (!estimator) return 1;
  const units = estimator(node, allNodes, edges, rerunIds);
  return Number.isFinite(units) && units >= 1 ? units : 1;
}

/** Units a per-unit node's estimate shows (whole units, at least 1); 1 for every other node. */
export function getPricingUnits(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
): number {
  return Math.ceil(getExactPricingUnits(node, allNodes, edges, rerunIds));
}

/**
 * Everything a node's per-unit cost is multiplied by in an ESTIMATE: how many
 * times it runs (list fan-out × repeat) and, for a per-output-minute node, how
 * many minutes it renders. Every estimate loop multiplies by THIS — never by
 * `getFanOutMultiplier` alone, which silently prices a 45-minute render as one
 * minute. `__tests__/cost-multiplier.test.ts` fails the build otherwise.
 *
 * `rerunIds` is REQUIRED so every caller states which situation it is pricing:
 * the ids of the nodes about to execute (a whole-workflow / run-selected
 * estimate, where an upstream planner re-plans and the plan on the canvas is
 * stale), or {@link NO_RERUNS} for a single-node estimate (where the persisted
 * upstream result is exactly what will run, so the cost is exact).
 */
export function getCostMultiplier(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
): number {
  const { fanOut, units } = getCostFactors(node, allNodes, edges, rerunIds);
  return fanOut * units;
}

/**
 * The two factors of {@link getCostMultiplier}, kept apart for a surface that
 * SHOWS them (the Render final confirm's "final · ×6 · 12 min"). Price with
 * BOTH: `fanOut × units` is the multiplier. `unitKind` names what a unit is
 * when the confirm can say it ("minute" for an Apply EDL render); null for
 * every other node, whose units (if any) are not shown.
 */
export function getCostFactors(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
): RunCreditQuantity {
  const exactUnits = getExactPricingUnits(node, allNodes, edges, rerunIds);
  const units = Math.ceil(exactUnits);
  return {
    fanOut: getFanOutMultiplier(node, allNodes, edges, rerunIds),
    units,
    ...(units !== exactUnits ? { exactUnits } : {}),
    unitKind: isRenderNodeType(node.type) ? "minute" : null,
  };
}

/** The editor's Edit Plan reader, handed to the shared fan-out rule. */
const readPlan = (data: Readonly<Record<string, unknown>>) => editPlanOutputOf(data);

/** A shared producer table with the editor's Edit Plan reader bound. */
function withEditorPlanReader(
  table: Readonly<Record<string, ProducerFanOut>>,
): Readonly<Record<string, (data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields) => number>> {
  return Object.fromEntries(
    Object.entries(table).map(([type, fanOut]) => [type, (data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields) => fanOut(data, reruns, selector, readPlan)]),
  );
}

/**
 * Downstream executions one run of a fan-out producer makes (Edit Plan in
 * `clips` mode, Content Ideas) — `@nodaro/render-rules`' table, the one the
 * stored listing reads too (decided 2026-10-07). A producer missing there is
 * estimated as ONE run downstream, which under-quotes and lets a run pass the
 * balance precheck it cannot finish, so `__tests__/cost-multiplier.test.ts`
 * fails the build for any such producer.
 */
export const PRODUCER_FAN_OUT = withEditorPlanReader(SHARED_PRODUCER_FAN_OUT);

/** Producers whose wire, once set to Each, runs the next node once per item (Social Search, …). */
export const EACH_WIRE_FAN_OUT = withEditorPlanReader(SHARED_EACH_WIRE_FAN_OUT);

/** A yes/no question a run asks before it goes on (the text is already translated). */
export interface AskConfirmInfo {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
}

/** How many times a node runs and how many units each run prices. */
export interface RunCreditQuantity {
  /** Runs of the node: list fan-out × repeat. */
  readonly fanOut: number;
  /** Units each run is priced for, in whole units (output minutes of a render; 1 for most nodes). */
  readonly units: number;
  /** The run's exact units, present only when they are fractional (a retake window set to the frame): what the whole run's price is asked for at. */
  readonly exactUnits?: number;
  /** What a unit is, when a confirm can say it; null otherwise. */
  readonly unitKind: "minute" | null;
}

/** One node's share of a run's estimate (`estimateRunCreditLines`). */
export interface RunCreditLine {
  readonly nodeId: string;
  readonly label: string;
  readonly quantity: RunCreditQuantity;
  /** One run's price × fanOut — a per-unit node's run priced as the whole the server charges (`lib/unit-quote.ts`), each of several providers at its own price, summed: exactly what the run's total adds for this node. */
  readonly credits: number;
  /** `credits` includes a metered LLM call's ESTIMATE (charged its actual usage after the run): shown `≈N`. */
  readonly estimate?: true;
  /** The node's metered LLM call is on a model the server refuses to price (`llm_model_unpriced`),
   *  or it is a Nodaro Video Upscale of a clip the graph knows is past its 60-second limit:
   *  it adds nothing here — never its tier's figure — and the run itself is refused. Every total
   *  this line is part of then says it is unpriced (`runLinesUnpriced`). */
  readonly unpriced?: true;
  /** With `unpriced`: the sentence for the refusal (`llm_model_unpriced`'s message from the server, or the clip's length limit), when there is one. */
  readonly unpricedMessage?: string;
}

/** A line as the Render final / Update preview confirm shows it. */
export interface RunConfirmLine extends RunCreditLine {
  /** Runs before the render (Camera Switch between the plan and the render). */
  readonly rerunsFirst?: boolean;
  /** An Apply EDL render's quality in this run. */
  readonly renderQuality?: "final" | "proxy";
  /** The macro group this node sits in (Reframe): the confirm sums its lines under the group's name. */
  readonly group?: { readonly id: string; readonly label: string };
}

/** A macro group's summed row in a run confirm (R8, decided 2026-10-12). */
export interface RunConfirmGroup {
  readonly id: string;
  /** The group's stored label; the dialog localizes it like the canvas header. */
  readonly label: string;
  /** The sum of the group's own lines in this run (a fold, never a second estimate). */
  readonly credits: number;
}

/** Payload for the run-confirmation dialog (Execute-All always; any run >100cr). */
export interface RunConfirmInfo {
  /** "render-final" / "update-preview": a run of a review's render set (`handleRenderFinal`).
   *  "continue-failed" / "finish-review": a run continuing an earlier one
   *  (`continue-failed-run.ts`) — always asked, itemised like Render final. */
  readonly trigger: "all" | "selected" | "from-here" | "up-to-here" | "single" | "render-final" | "update-preview" | "continue-failed" | "finish-review";
  readonly nodeCount: number;
  /** Estimated credits, or null in non-credit editions (cost line hidden). */
  readonly estimatedCredits: number | null;
  /** True for Execute-All (confirm regardless of cost). */
  readonly alwaysConfirm: boolean;
  /**
   * Render final / Update preview only (U1, decided 2026-10-06), and a
   * continuation (Continue from failed, Finish review): one line per node the
   * run executes, in graph order. `estimatedCredits` is their sum.
   */
  readonly lines?: readonly RunConfirmLine[];
  /**
   * Every OTHER run confirm (Run, Run selected, Run from here, Run up to here, a
   * single ▶; decided 2026-10-12): the sum of each macro group (Reframe) the run
   * touches, shown as one row above the total. Absent when the run touches none,
   * and in a non-credit edition. Render final / Update preview carry the group in
   * `lines` instead.
   */
  readonly groups?: readonly RunConfirmGroup[];
  /**
   * The labels of the render's executable ancestors outside the run, one per
   * node: they keep their saved output. The dialog groups repeats after
   * translating them.
   */
  readonly kept?: readonly string[];
  /** Update preview only: the labels of the nodes the preview leaves for this render's Render final (not billed now). */
  readonly gated?: readonly string[];
  /**
   * Render final (round 2, decided 2026-10-06) and Update preview (decided
   * 2026-10-06): the labels of the nodes behind another render still set to
   * Preview. They do not run in this run, and a Render final of this render
   * would not run them either: they wait for that render's own (not billed now).
   */
  readonly waits?: readonly string[];
  /**
   * Said under the figure, one sentence each: why the run's UGC price is not
   * the server's checked one, what its clips hold while they render, and that
   * unchanged clips are reused at no cost.
   */
  readonly priceNotes?: readonly string[];
  /**
   * The run's UGC price could not be checked: the run asks first whatever its
   * figure, and the title states no price.
   */
  readonly priceUnchecked?: boolean;
}

export interface ExecutionContext {
  /** The take this fan-out iteration landed, before the batch reorders its rows. */
  onMediaTake?: (nodeId: string, take: GeneratedResult) => void;
  userId: string | undefined;
  projectId: string | undefined;
  /**
   * Per-run cancellation signal. Set by `handleRunSingleNode` from a per-node
   * `AbortController` (see `lib/node-run-abort.ts`) and threaded into the
   * execution so the node's Stop button can abort an in-flight stream/request
   * immediately. Undefined for runs that don't support per-node cancellation.
   */
  signal?: AbortSignal;
  trackInterval: (
    interval: ReturnType<typeof setInterval>,
  ) => ReturnType<typeof setInterval>;
  untrackInterval: (interval: ReturnType<typeof setInterval>) => void;
  save: (projectId: string) => Promise<void>;
  setIsRunning: (v: boolean) => void;
  isWorkflowStale: () => boolean;
  /**
   * How many times the editor has left a workflow for another in place. A run click captures it
   * (`clickLiveness`): a switch away and back to the same workflow still ends the click.
   */
  workflowSwitches?: () => number;
  isStorageError: (err: unknown) => boolean;
  setShowStorageExceeded: (v: boolean) => void;
  setStorageExceededData: (
    data: { usedBytes: number; quotaBytes: number; tier: string } | null,
  ) => void;
  setShowInsufficientCredits: (v: boolean) => void;
  setInsufficientCreditsData: (
    /** `note`: said under the figures, when `required` is what the run holds rather than its price. */
    data: { required: number; available: number; tier: string; note?: string } | null,
  ) => void;
  /**
   * Open the not-enough-credits dialog for a node's run the server refused for
   * a credits shortfall, with the refusal's figures (`credits-shortfall.ts`).
   * Set only by the editor, which mounts that dialog. Absent (the inline
   * auto-run context, tests), such a refusal keeps its per-node toast — never
   * a dialog nobody mounted and no word at all.
   */
  openCreditsDialog?: (shortfall: CreditsShortfall) => void;
  /** Spend-surface block (payg account in the studio). Optional so existing
   *  ctx mocks and non-editor callers keep working; absent → the error falls
   *  through to generic per-node handling. */
  setShowSubscriptionRequired?: (v: boolean) => void;
  /**
   * Idempotency key for this user-click intent. Set by the click handler
   * (handleRunSingleNode, handleRun, etc.) — one UUID per click. Run*
   * wrappers in node-executors.ts read this and pass it to api.ts so the
   * backend can dedupe React StrictMode / network retries of THIS click
   * WITHOUT collapsing intentional re-runs (the next click generates a
   * fresh UUID → fresh ctx → fresh keys → new jobs).
   *
   * For fan-out (list iteration), each iteration must produce a distinct
   * job, so the run* wrappers append `:iter:N` per iteration via
   * `iterationIdempotencyKey()` — same intent, distinct rows.
   *
   * Undefined when the execution is not user-triggered (auto-execute
   * cascades, programmatic re-runs); in that case, no dedup is applied
   * and every call creates a fresh row.
   */
  idempotencyKey?: string;
  /**
   * Run-confirmation gate. Resolves true to proceed, false to abort. Provided by
   * the editor (backed by a single-flight AlertDialog). Optional so non-editor
   * callers (and tests) can omit it — handlers treat an absent gate as "proceed".
   */
  confirmRun?: (info: RunConfirmInfo) => Promise<boolean>;
  /**
   * A question a run asks that is not about its price (re-running replaces a
   * review's edits; Render final with nothing changed since the last final).
   * Same contract as `confirmRun`: absent means "proceed".
   */
  askConfirm?: (info: AskConfirmInfo) => Promise<boolean>;
  /**
   * Continue a server run of this workflow that FAILED, from where it stopped
   * (`continue-failed-run.ts`). The failure toast offers it; absent (tests, a
   * read-only canvas), the toast offers nothing.
   */
  continueFailedRun?: (executionId: string) => void;
}

// `iterationIdempotencyKey` lives in `frontend/src/lib/idempotency-key.ts`
// (not here in types.ts) — many tests in this directory mock `../types`
// and re-exporting the helper through types would force every such mock
// to also stub it. Keeping it in the lib file means execute-node.ts can
// import it directly from `@/lib/idempotency-key` and tests don't need
// per-file updates.

/** Check if an error is a blocking-modal error (storage exceeded, the payg
 *  spend-surface block, or a credits shortfall the refusal names the figures
 *  of) and show the matching modal. Returns true if handled — callers skip
 *  their generic per-node error handling. Kept under the original name so
 *  every call site (and their test mocks) picks this up unchanged. */
export function checkStorageError(
  err: unknown,
  ctx: ExecutionContext,
): boolean {
  if (err instanceof StorageExceededError) {
    ctx.setStorageExceededData({
      usedBytes: err.usedBytes,
      quotaBytes: err.quotaBytes,
      tier: err.tier,
    });
    ctx.setShowStorageExceeded(true);
    return true;
  }
  if (err instanceof SubscriptionRequiredError && ctx.setShowSubscriptionRequired) {
    ctx.setShowSubscriptionRequired(true);
    return true;
  }
  return promptCreditsShortfall(err, ctx);
}
