import { z } from "zod"
import { creditHint, creditLadderHint, lipSyncPriceSuffix, motionTransferPriceHint, videoToVideoClipPriceHint } from "./_credit-hint.js"
import { unitFields } from "../amounts.js"
import { MAX_LIP_SYNC_AUDIO_SEC } from "./_audio-length.js"
import { resolveAssetId } from "../asset-resolver.js"
import { COMBINE_VIDEOS_MAX_CLIPS, combineVideosTooManyClipsMessage } from "../../video-utility-credits.js"
import { buildCompositePrompt } from "../prompt-builder-bridge.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import type { RegisterOpts } from "./verbs-image.js"
import { videoRemakeEnginesSizes, videoRemakeOfferedOf } from "../video-remake-sizes.js"
import { registerOverlayImagesVerb } from "./verbs-video-overlay.js"
import { registerVideoMaskVerbs } from "./verbs-video-mask.js"
import { registerReplaceVideoSpanVerb } from "./verbs-video-span.js"
import { estimateOnlySchema, estimateOutputSchema, nodeQuoteResult } from "./_node-quote.js"
import { registerUseCaseVerbs } from "./verbs-use-case.js"
import { registerSplitMediaVerb } from "./verbs-split-media.js"
import { registerShotCutsVerb } from "./verbs-shot-cuts.js"
import { registerSpeakerMapVerb } from "./verbs-speaker-map.js"
import { registerSpeakerViewVerb } from "./verbs-speaker-view.js"
import { connectedReferenceSchema, describedReferenceSchema, DESCRIBED_REFERENCE_LIMIT } from "../../connected-reference-schema.js"
import {
  coerceStringArray,
  errorResult,
  dispatchJob,
  resolveRefArray,
  StructuredFields,
  JOB_OUTPUT_SCHEMA,
  uiMeta,
} from "./_verb-helpers.js"
import { WIDGET_URI } from "../widgets/registrar.js"
import { widgetModelOf } from "../widget-models.js"
import { MODEL_CATALOG, modelIdsByKindMode, isDraftFinalizeProvider, isSeedanceDraftCapable, SEEDANCE_DRAFT_FINALIZE_PROVIDER, seedanceDraftFinalizeResolutionOf, VIDEO_UPSCALE_RESOLUTIONS, videoEditResolutions } from "@nodaro/shared/model-catalog"
import { getMaxVideoPromptChars, VIDEO_PROMPT_MAX, EXPLICIT_4K_ONLY_VIDEO_MODELS, explicitFourKOf, isFourKResolution, lipSyncResolutions, lipSyncResolutionSummary, VIDEO_DYNAMIC_RANGES, videoNamedFrameProblem } from "@nodaro/shared/models"
import { getVideoAudioCapability, isVeoProvider, videoReferenceRunDurationSec, VIDEO_REF_LIMITS_BY_PROVIDER, VIDEO_REF_WIRE_MAX, videoRefWireCaps, SEEDANCE_2_REF_LIMITS, MOTION_TRANSFER_PROVIDERS, LIP_SYNC_PROVIDERS, VIDEO_TO_VIDEO_NODE_PROVIDERS, isSeedanceVideoEditProvider, editTakesOneSourceVideo, SEEDANCE_VIDEO_EDIT_PROVIDERS, videoToVideoProviderOf, SEEDANCE_VIDEO_EDIT_SHAPE, SEEDANCE_VIDEO_EDIT_TASK_TYPE, SEEDANCE_REFERENCE_TASK_TYPES, CAPTION_TRANSCRIBE_LANES, TOPAZ_VIDEO_FPS_MAX, TOPAZ_VIDEO_FPS_MIN, VIDEO_UPSCALE_PROVIDERS, NODARO_MOTION_ENGINES, TEXT_TO_VIDEO_PROVIDERS, VIDEO_GEN_PROVIDERS, resolveVideoModeForInputs, EXTEND_VIDEO_PROVIDERS, canonicalVideoProvider, extendHasSoundSwitch, isModelWithdrawn, modelWithdrawnMessage, isGrokExtendProvider, type ExtendVideoProvider, NODARO_VIDEO_UPSCALE_PROVIDER, NODARO_VIDEO_UPSCALE_MODES, TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER } from "@nodaro/shared/models"
import { ALL_CAPTION_STYLES, CAPTION_LOOK_IDS, SUPPORTED_FONT_NAMES, CAPTION_MAX_WORDS_PER_LINE_MIN, CAPTION_MAX_WORDS_PER_LINE_MAX } from "@nodaro/shared/captions"
import { COMBINE_TRANSITION_IDS, AUDIO_CROSSFADE_CURVE_IDS, EDIT_PLAN_MODES, EDIT_PLAN_TIERS, EDL_SOURCE_ROLES, resolveEditPlanSources, describeAudioSyncOffsetIssue, transcriptSpeakerLabels, cameraSwitchEdlProblem, cameraSwitchSpeakerMap, speakerMapResultOf, cleanSpeakerNames, CAMERA_SWITCH_BOUNDS } from "@nodaro/shared/edl"
import { type VideoAnalysisTier, VIDEO_ANALYSIS_TIER_LABELS, resolveVideoAnalysisModel } from "@nodaro/shared/llm-models"
import { VIDEO_ANALYSIS_DURATION_BUCKETS, VIDEO_ANALYSIS_MAX_DURATION_SEC, buildVideoAnalysisCreditId, buildVideoAuditCreditId, geminiOmniExtendQuoteCreditId, motionTransferResolution, takesDrivingAudio } from "@nodaro/shared/credits"
import { VIDEO_ANALYSIS_MAX_SCENE_SEC, VIDEO_CHARACTER_REFS_WIRE_MAX, VIDEO_CHARACTER_EXTRA_IMAGES_MAX, videoCharacterRefProviders, uiResolutionFill } from "@nodaro/shared/video"
import { readPromptAffixes } from "@nodaro/shared/nodes"
import { VIDEO_DEPTH_PROVIDERS, VIDEO_DEPTH_MODEL_SIZES, VIDEO_DEPTH_COLORMAPS, VIDEO_DEPTH_RESOLUTIONS } from "@nodaro/shared/media"
import { applyPromptAffixes } from "@nodaro/prompts/prompt-fields"
import { buildSeedanceVideoEditPrompt } from "@nodaro/prompts/assembly"

// Map list_models catalog/display ids → /v1/motion-transfer route providers.
// The catalog advertises `motion-transfer` / `kling-3.0-motion` (the credit/
// display layer); the route's Zod enum only accepts the canonical providers.
const MOTION_TRANSFER_PROVIDER_ALIASES: Record<string, string> = {
  "motion-transfer": "kling",
  "kling-3.0-motion": "kling-3.0",
}
import { normalizeVideoInput, savedVideoModel, videoModelForLane, videoModelRefusal } from "../normalize.js"
import { buildEffectiveEdl, validateEffectiveEdl } from "../../apply-edl-plan.js"
import { APPLY_EDL_CLIP_KEY_PATTERN } from "../../apply-edl-output.js"
import { hasCredits } from "../../config.js"
import { EXTEND_DURATION_SECONDS, describeSeconds } from "../../extend-durations.js"
import { EXTEND_REFERENCE_IMAGE_PROVIDERS } from "../../extend-recipe.js"
import { editPlanModeRefusal, editPlanModeVerdict } from "../../private-plugins/edit-plan-mode-gate.js"
import { plannableEditPlanModes } from "../../private-plugins/plannable-edit-plan-modes.js"
import { getUserMcpPreferences } from "../user-preferences.js"
import { resolvePreset } from "../../presets/resolve-preset.js"
import { mcpInject } from "../internal-request.js"
import { videoRemakeQuote, videoRemakeRefusal, type VideoRemakeInstructionRun } from "./cast-swap.js"
import { VIDEO_REMAKE_DELIVERED_SIZES } from "../../video-remake-delivered-resolution.js"
import { MOTION_TRANSFER_REMAKE_POINTER, RECAST_POINTER, recastOffered, videoRemakeOffered } from "./_video-lanes.js"

// Derive video model enums from MODEL_CATALOG. `includeHidden: true` keeps
// legacy ids (seedance V1.5 etc.) accepted for cached Claude.ai sessions —
// they're filtered out of `list_models` output but the schema is permissive.
//
// These are kept for description hints; the actual schema is `z.string()`
// so unknown values silently normalize to the catalog default in the
// handler (per the "tool calls should never reject" principle).
const T2V_MODEL_IDS = modelIdsByKindMode(null, ["t2v"], { includeHidden: true })
const I2V_MODEL_IDS = modelIdsByKindMode("video", ["i2v"], { includeHidden: true })

/**
 * The listed models of a lane, by how `sound` reaches them (`VIDEO_AUDIO_CAPABILITY`):
 * a sound switch (the tools map `sound` onto both route levers; VEO has none, and
 * its run takes the sound off the clip); sound always on with no switch (e.g. Kling
 * 4.0), where `sound: false` changes nothing; or no sound at all, where
 * `sound: true` changes nothing.
 */
const soundModels = (ids: readonly string[], kind: "switch" | "always"): string =>
  ids
    .filter((id) => !MODEL_CATALOG[id]?.docsHidden)
    .filter((id) => {
      const { mode, field } = getVideoAudioCapability(id)
      const switched = field !== undefined || isVeoProvider(id)
      return kind === "switch" ? switched : mode !== "none" && !switched
    })
    .join(", ")

/** The `sound` argument of a video tool: what each value does, on which models, and what to do where it cannot. */
const soundArg = (ids: readonly string[]) =>
  z.boolean().optional().describe(
    `true = with a sound track, false = without, on models with a sound switch: ${soundModels(ids, "switch")}. ` +
    `Kling Preview off: supported routes only, 4–45s, prompt, fixed ratio, Draft or 1080p. These always make sound, so false does nothing: ${soundModels(ids, "always")}. Every other model is silent. ` +
    "For a silent clip on an always-on model, pick a switch model or remove the sound afterwards with trim_video " +
    "(silent: true, trim_end_frames: 0).",
  )

// Keep existing calls on Smart. Only an explicit quality can opt into Lite.
const MCP_VIDEO_ANALYSIS_TIER: VideoAnalysisTier = "smart"

// Credit hint for the video_analysis tool description — the CHARGED price of
// each duration bucket's credit id (`creditLadderHint`, `_credit-hint.ts`;
// NEVER hand-write the numbers).
// Renders the one tier's ladder, a figure per duration bucket, like
// "<a>/<b>/<c>/<d> credits" — deliberately no example VALUES here: this comment
// sat three repricings stale, which is exactly the failure the derived hint
// exists to prevent.
// Priced per quality TIER — the underlying model is never surfaced.
// resolveVideoAnalysisModel is sentinel-aware: `smart` resolves to its own
// engine-plan sentinel, which buildVideoAnalysisCreditId prices under the
// `smart` credit family.
// In credits it is built once per process, as it always was; on a deployment
// with its own unit it is built at each registration, in that unit
// (lib/mcp/amounts.ts), so the figures follow the unit.
const onceInCredits = (build: () => string): (() => string) => {
  let inCredits: string | undefined
  return () => (unitFields().unit !== undefined ? build() : (inCredits ??= build()))
}
const videoAnalysisPricingHint = onceInCredits(() => creditLadderHint(
  VIDEO_ANALYSIS_DURATION_BUCKETS.map((b) => buildVideoAnalysisCreditId(resolveVideoAnalysisModel(MCP_VIDEO_ANALYSIS_TIER), b)),
))

// Credit hint for the video_audit tool description — same derivation
// discipline as videoAnalysisPricingHint above (never hand-write the
// numbers). Two families instead of per-tier: `analysis wired` (an existing
// analysis was passed — re-audits it) and `auto-run analysis` (none passed —
// the tool runs a fast analysis first, hence the higher price).
const videoAuditPricingHint = onceInCredits(() => [true, false]
  .map((analysisProvided) => {
    const familyLabel = analysisProvided ? "analysis wired" : "auto-run analysis"
    return `${familyLabel} ${creditLadderHint(VIDEO_ANALYSIS_DURATION_BUCKETS.map((b) => buildVideoAuditCreditId({ analysisProvided, durationSec: b })))}`
  })
  .join("; "))

/**
 * How `extend_video` names the clip each Extend Video provider continues: the
 * prior generation's task id (`task`), the video itself by URL or asset id
 * (`url`), or `null` for a provider the tool does not offer. Keyed by the
 * provider type, so a new provider fails the typecheck here until it says which.
 */
const EXTEND_SOURCE_INPUT: Readonly<Record<ExtendVideoProvider, "task" | "url" | null>> = {
  // VEO continues a VEO 3.1 clip made here, by its task. It runs on one tier, Lite, so the tool
  // has no tier lever (the fast / quality one, `veo_quality`, left with those retired tiers).
  "veo-extend": "task",
  // Hidden with the other Runway models (`docsHidden`), so EXTEND_MODELS leaves it out; its
  // 720p / 1080p lever (`runway_resolution`) left the tool with it.
  "runway-extend": "task",
  // LTX 2.3 Pro Extend (prepend or append, its `extendMode`) is not offered by this tool.
  "ltx-2.3-pro": null,
  "seedance-2-5-extend": "url",
  "seedance-2-5-flash-extend": "url",
  // Served only by a route (catalog `routeOnly`): offered where a deployment's route carries it.
  "seedance-2-6-flash-extend": "url",
  "seedance-2-0-extend": "url",
  "kling-4-extend": "url",
  "gemini-omni-flash-1-2-extend": "url",
  "happywan-extend": "url",
  "happywan-prime-extend": "url",
  "muse-video-2-extend": "url",
  "pixverse-v6-extend": "url",
  // Grok continues only a Grok Imagine video made here, by its task (as VEO's).
  "grok-extend": "task",
}

/**
 * The models `extend_video` offers, in the provider list's order. Never one the
 * catalog hides from the docs (`docsHidden`: a model its provider cannot serve now),
 * nor a withdrawn one (`isModelWithdrawn`), whether or not its entry is hidden.
 * Built once, so the admin's model switch (`model_pricing.is_enabled`) is not
 * read here: a switched-off model (VEO Extend, as it ships) is still named, and
 * a call naming it is refused by the run route's model door before anything is
 * held, while `list_models` leaves it out.
 */
const EXTEND_MODELS = EXTEND_VIDEO_PROVIDERS.filter((p) => EXTEND_SOURCE_INPUT[p] !== null && !MODEL_CATALOG[p]?.docsHidden && !isModelWithdrawn(p))
/** The Video to Video models `modify_video` names: never one the catalog hides from the docs (`docsHidden`). */
const V2V_LISTED_MODELS = VIDEO_TO_VIDEO_NODE_PROVIDERS.filter((p) => !MODEL_CATALOG[p]?.docsHidden)
/** The offered models that continue any video by URL, with their length and resolution levers. */
const URL_EXTEND_MODELS = EXTEND_MODELS.filter((p) => EXTEND_SOURCE_INPUT[p] === "url")
const URL_EXTEND_LABEL = URL_EXTEND_MODELS.join(" / ")
/** The offered models that continue a prior generation by its task id. */
const TASK_EXTEND_LABEL = EXTEND_MODELS.filter((p) => EXTEND_SOURCE_INPUT[p] === "task").join(" / ")
/**
 * The offered models the `duration` lever sets: every URL model, and Grok
 * (6 or 10 s). VEO adds a length of its own and is sent none.
 */
const LENGTH_EXTEND_MODELS = EXTEND_MODELS.filter((p) => EXTEND_SOURCE_INPUT[p] === "url" || isGrokExtendProvider(p))
const LENGTH_EXTEND_SECONDS = LENGTH_EXTEND_MODELS.flatMap((p) => EXTEND_DURATION_SECONDS[p])
/** A resolution's lines of picture, for the order: "4k" is 2160. */
const resolutionLines = (r: string): number => (r.toLowerCase() === "4k" ? 2160 : parseInt(r, 10))
/** The resolutions the URL models render, as their catalog entries declare them, ascending ("360p" < "1080p" < "4k"). */
const URL_EXTEND_RESOLUTIONS = [...new Set(URL_EXTEND_MODELS.flatMap((p) => MODEL_CATALOG[p]?.resolutions ?? []))]
  .sort((a, b) => resolutionLines(a) - resolutionLines(b))
  // Seedance 2.5 Extend reads 2160p and uhd as 4k (decided 2026-11-27); the route refuses them elsewhere.
  .concat(URL_EXTEND_MODELS.some((p) => EXPLICIT_4K_ONLY_VIDEO_MODELS.has(p)) ? ["2160p", "uhd"] : [])
/** "a or b", "a, b or c". */
const orList = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}` : (items[0] ?? "")
/**
 * Each URL model's resolutions, models that render the same ones together:
 * "seedance-2-5-extend / seedance-2-0-extend: 480p, 720p or 1080p; kling-4-extend: 720p or 1080p".
 * The route refuses a resolution the named model does not render.
 */
const URL_EXTEND_RESOLUTIONS_BY_MODEL = [
  ...URL_EXTEND_MODELS.reduce((groups, p) => {
    const key = orList(MODEL_CATALOG[p]?.resolutions ?? [])
    return groups.set(key, [...(groups.get(key) ?? []), p])
  }, new Map<string, string[]>()),
].map(([resolutions, models]) => `${models.join(" / ")}: ${resolutions}`).join("; ")
/**
 * The offered models that take the user's reference images: the route's own
 * list (`EXTEND_REFERENCE_IMAGE_PROVIDERS`), which refuses them on any other.
 */
const REFERENCE_EXTEND_LABEL = URL_EXTEND_MODELS.filter((p) => (EXTEND_REFERENCE_IMAGE_PROVIDERS as readonly string[]).includes(p)).join(" / ")
/** The offered models with a sound switch: Seedance's and PixVerse V6's (Kling 4's sound is always on). */
const SOUND_EXTEND_LABEL = URL_EXTEND_MODELS.filter(extendHasSoundSwitch).join(" / ")
/**
 * "seedance-2-5-extend 4–30 seconds (default 8)", per model the `duration`
 * lever sets, models with the same window together ("happywan-extend /
 * happywan-prime-extend 2–45 seconds (default 5)"), as the resolutions are.
 */
const LENGTH_EXTEND_WINDOWS = [
  ...LENGTH_EXTEND_MODELS.reduce((groups, p) => {
    const defaultSec = MODEL_CATALOG[p]?.defaultDuration
    const key = `${describeSeconds(EXTEND_DURATION_SECONDS[p])}${defaultSec !== undefined ? ` (default ${defaultSec})` : ""}`
    return groups.set(key, [...(groups.get(key) ?? []), p])
  }, new Map<string, string[]>()),
].map(([window, models]) => `${models.join(" / ")} ${window}`).join(", ")

/**
 * The `model` argument: one of {@link EXTEND_MODELS}. A retired id (the earlier
 * `seedance-2-extend`) is still accepted, never listed, and read as the model
 * it runs as (`canonicalVideoProvider`). `nonoptional()` keeps it listed as
 * required: a preprocess alone is listed as optional, its input being anything.
 * The preprocess reads the id before the handler, so a retired id named here
 * is not told in the result, as `generate_video` tells one: an argument that
 * kept the id it was given would have to list it, in the tool list or in its
 * refusal, which this tool never does.
 */
const extendModelArg = z
  .preprocess(
    (v) => canonicalVideoProvider(v),
    // A withdrawn model (`isModelWithdrawn`, decided 2026-12-20) is no
    // `EXTEND_MODELS` member: a call naming it is refused with its own
    // sentence, before anything is sent or held.
    z.enum(EXTEND_MODELS, { error: (issue) => modelWithdrawnMessage(issue.input) }),
  )
  .nonoptional()

/**
 * The reference caps an MCP video call cuts its lists at: the model's own
 * (`VIDEO_REF_LIMITS_BY_PROVIDER`), except on a model that refuses an
 * over-limit request (`requestRefusesOverLimit`, Seedance 2.5 Flash — decided
 * 2026-11-16), whose lists go to the route uncut up to the route's own bound
 * for that model (`videoRefWireCaps`) so the route refuses them with the
 * limit named.
 */
function mcpVideoRefCaps(provider: string): { images?: number; videos?: number; audio?: number } {
  // An audio-to-video model (catalog `drivingAudio`, LTX 2.5 Fast): its audio list goes to the route uncut
  // (up to the route's own bound for that model), which measures and prices the one clip and refuses a
  // second with the reason — as the API and SDK do — rather than this tool dropping it.
  const row = takesDrivingAudio(provider)
    ? { ...(VIDEO_REF_LIMITS_BY_PROVIDER[provider] ?? {}), audio: videoRefWireCaps(provider).audio }
    : (VIDEO_REF_LIMITS_BY_PROVIDER[provider] ?? {})
  if (!row.requestRefusesOverLimit) return row
  return videoRefWireCaps(provider)
}

// A field schema cannot see the model selected by a preset or saved preference.
// Keep the original caller-only cap on every other model, including preset calls.
const pixversePromptMax = getMaxVideoPromptChars("pixverse-v7")
const klingPreviewMax = getMaxVideoPromptChars("kling-4-5-preview")
const videoPromptMax = Math.max(VIDEO_PROMPT_MAX, pixversePromptMax, klingPreviewMax)
const videoPromptHint = `${VIDEO_PROMPT_MAX}; PixVerse V7 ${pixversePromptMax}; Kling 4.5 ${klingPreviewMax}.`

function videoInputError(
  model: string,
  args: { prompt?: string; reference_image_urls?: string | string[]; aspect_ratio?: string },
  composed = args.prompt,
) {
  const v7 = model === "pixverse-v7"
  const limit = v7 ? pixversePromptMax : model === "kling-4-5-preview" ? klingPreviewMax : VIDEO_PROMPT_MAX
  const refuse = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true as const })
  // A named 4K frame (UHD, DCI: HappyWan Prime's) asked of a model that does
  // not list it is refused, as the routes refuse it, never fitted to another
  // ratio like any other unsupported value (decided 2026-12-19).
  const frame = videoNamedFrameProblem(model, args.aspect_ratio)
  if (frame) return refuse(frame.message)
  if ((args.prompt?.length ?? 0) > limit || (limit !== VIDEO_PROMPT_MAX && (composed?.length ?? 0) > limit)) {
    return refuse(`${model}: prompt must be at most ${limit} characters.`)
  }
  if (v7) {
    // V7 fills the entire image wire allowance. Catch overflow before resolveRefArray
    // slices it away. The route counts the start frame and connected images too.
    const max = videoRefWireCaps(model).images
    if (coerceStringArray(args.reference_image_urls, max + 1).length > max) {
      return refuse(`${model}: supply at most ${max} reference images.`)
    }
  }
}

/** A-14 (audit 2026-09-06): the lip_sync model list derives from LIP_SYNC_PROVIDERS and
 *  its prices and billing units from `lipSyncPriceSuffix` (`_credit-hint.ts`). */

const executeGate: ToolGate = { required: ["workflows:execute"] }

export function registerVideoVerbs({ server, session, fastify, videoRemakeSizes }: RegisterOpts): void {
  if (!passesGate(session, executeGate)) return

  // ── generate_video (text-to-video) ──
  server.registerTool(
    "generate_video",
    {
      title: "Generate Video",
      description:
        "Generate a video from a text prompt (text-to-video). Returns a job_id.\n\n" +
        "**Picking a model**: call `list_models { kind: \"video\", mode: \"t2v\" }` first when the user " +
        "hasn't specified one — its recommendations say which is best for cinematic / cheap-batch / " +
        "audio-synced, and pricing is duration-tiered for most providers, so check the chosen model's " +
        "`pricing` before quoting a cost.\n\n" +
        "**First try of a shot**: short and at 720p, or `draft: true` on `seedance-2-5`. " +
        "Spend on 1080p or a long run once it works, and build a long hold from a clip that works with `extend_video`.\n\n" +
        "**Exact composition** (where the subject starts, the framing, exact lettering): do not rely on the prompt. " +
        "Make that frame with `generate_image`, then animate it with `animate_image` from a start frame, a start and " +
        "an end frame, or keyframes (`kling-4-keyframes`).\n\n" +
        "**Prompting** (Seedance is the default family): storyboard multi-moment videos as " +
        "`Shot 1: … Shot 2: …`, one camera move per shot, native audio cued inline. The per-family " +
        "doctrine — timestamps, audio cues, closing quality line — is `get_node_skill(\"generate-video\")`; " +
        "read it before the first render on a family you have not used in this session.\n\n" +
        "**Presets**: list_node_presets { nodeType: \"generate-video\" } to browse, get_node_preset to read " +
        "one, or pass presetId here to apply it.",
      inputSchema: {
        // Optional in the preset path: when presetId is supplied the preset
        // provides the prompt, so the caller may omit it. The handler enforces
        // "prompt OR presetId required" (the guard moved from Zod to hand-rolled).
        prompt: z.string().min(1).max(videoPromptMax).optional().describe(videoPromptHint),
        presetId: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Apply a built-in/custom preset by id from list_node_presets; " +
            "explicit fields below override it. A preset's promptPrefix/promptSuffix " +
            "wrap your prompt.",
          ),
        // Schemas are permissive — handler normalizes to closest valid value.
        // Description carries the recommended set for Claude's guidance.
        model: z
          .string()
          .optional()
          .describe(
            `Video model. Default seedance-2-fast. Recommended: ${T2V_MODEL_IDS.join(", ")}. ` +
            `Unknown values silently fall back to the default. Call list_models ` +
            `{ kind: "video", mode: "t2v" } for capability details.`,
          ),
        duration: z
          .number()
          .optional()
          .describe("Duration (seconds). Snaps to nearest supported value. -1 = Auto (Seedance 2): the model picks the length."),
        aspect_ratio: z
          .string()
          .optional()
          .describe("Aspect ratio (16:9, 9:16, 1:1, etc.). Variations and unsupported values fall back, except UHD and DCI (HappyWan Prime's 4K frames), refused on any other model."),
        resolution: z
          .string()
          .optional()
          .describe("Output resolution. Provider-dependent — common values: 480p, 720p, 1080p, 4k."),
        sound: soundArg(modelIdsByKindMode(null, ["t2v"])),
        fps: z.union([z.number(), z.string()]).optional().describe("Frame rate, ltx-2.5-*: 24 (default), 25, 48, 50; Fast at 48/50 runs 10s at most."),
        negative_prompt: z.string().max(8000).optional(),
        seed: z.number().int().min(0).max(2147483647).optional(),
        draft: z.boolean().optional().describe("480p draft: seedance-2-5 or supported kling-4-5-preview (4–45s, prompt, fixed ratio). Finalize via video_upscale with matching -hd."),
        reference_task_type: z.enum(SEEDANCE_REFERENCE_TASK_TYPES).optional()
          .describe("seedance-2-5: what the references are for (auto: model guesses). edit: the reference video's own ratio+length (each 4-30s); extend: adaptive, set length. happywan(-prime): edit only, one clip (2-45s)."),
        structured: StructuredFields.optional(),
        connected_references: z.array(connectedReferenceSchema).max(14).optional()
          .describe(
            "Advanced structured references — the editor's wired-reference shape (each needs at least " +
            "{id, defaultName, source, url}, url a public https URL). Assembled server-side into per-ref " +
            "@image_N directives + {image:N} token resolution (labeled/ordered refs, unlike flat " +
            "reference_image_urls). Only models with image-reference support attach them.",
          ),
        described_references: z.array(describedReferenceSchema).max(DESCRIBED_REFERENCE_LIMIT).optional()
          .describe(
            "References you can NAME and DESCRIBE but have no image for — an un-bound cast role, " +
            "a character that exists only in the script. No url, so nothing is attached and no " +
            "@image_N seat is used: each becomes a `<Name> — <description>.` line, so a name in " +
            "your prompt reaches the model as a real, described subject.",
          ),
        reference_order: z.array(z.string()).max(14).optional()
          .describe("Advanced: reorder connected_references by their stable ids; renumbers the @image_N bindings."),
        reference_image_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Images (URLs or Nodaro asset IDs), model " +
            "limit (happywan(-prime) 50, pixverse-v7 / seedance-2-5 30, muse-video-2 20/5/5, seedance-2-5-flash / magi-2 10/5/5 img/vid/audio, more refused, seedance-2 family + minimax-h3 9, wan-3 / wan-3-prime 10, " +
            "gemini-omni-video / gemini-omni-flash 7, gemini-omni-flash-1-2 6, veo3_lite 3, ...). " +
            "Dropped if unsupported. grok switches to grok-i2v (7). Array, single URL or JSON array string.",
          ),
        reference_video_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Style/motion videos by model " +
            "(seedance-2-5 / happywan(-prime) 10, seedance-2 family + minimax-h3 3, pixverse-v7 / wan-3 / wan-3-prime / kling-4(-flash) / seedance-2-5-flash / magi-2 / muse-video-2 5, " +
            "gemini-omni-video / gemini-omni-flash / gemini-omni-flash-1-2 1). Wan 3.0 takes each clip at 1-15s and " +
            "≤15s combined, and input video seconds + output duration must stay ≤30s; HappyWan 2-45s each, ≤45s combined, ≤90s with the output. " +
            "Dropped if unsupported. Clips influence lighting, framing and camera motion. Explain each in reference_video_captions.",
          ),
        reference_video_captions: z
          .array(z.string().max(500))
          .max(VIDEO_REF_WIRE_MAX.videos)
          .optional()
          .describe(
            "Index-aligned with reference_video_urls: what each clip is FOR. Rendered `@video_N: <caption>.`",
          ),
        reference_audio_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Audio (pixverse-v7 5 with image/video, seedance-2-5 10; seedance-2 family, minimax-h3 3; " +
            "wan-3 5, 1-15s each, ≤15s total; happywan(-prime) 10, 2-45s each, ≤45s total; magi-2 5, 2-30s each, ≤30s total; muse-video-2 5; kling-4 3, clip 1 = soundtrack; kling-4-flash 7, clip N = character N's voice if it's a subject); else dropped.",
          ),
        character_references: z
          .array(z.object({
            image_url: z.string(),
            body_image_url: z.string().optional(),
            extra_image_urls: z.array(z.string()).max(VIDEO_CHARACTER_EXTRA_IMAGES_MAX).optional().describe("kling-4(-flash): more views (2-4 per subject)."),
            description: z.string(),
            name: z.string().optional(),
            voice_preset: z.string().optional().describe("Gemini voice id (e.g. kore): pins this character's voice."),
            video_url: z.string().optional().describe("kling-4(-flash): 3-8s clip; a video subject."),
          }))
          .max(VIDEO_CHARACTER_REFS_WIRE_MAX)
          .optional()
          .describe(
            `Keeps a person's face (${videoCharacterRefProviders().join(" / ")} only); see docs/nodes/ai-video/generate-video.md.`,
          ),
        keep_original_sound: z.boolean().optional().describe("kling-4(-flash): keep ref videos' sound."),
        dynamic_range: z.enum(VIDEO_DYNAMIC_RANGES).optional().describe("kling-4(-keyframes): hdr at 1080p/4k; happywan-prime: hdr at 4k; extra cost."),
        audio_soundtrack: z.boolean().optional().describe("kling-4: false = every audio clip a voice, no soundtrack."),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-video",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      // ── Preset application (server-side, faithful) ──────────────────────
      // Mirrors generate_image: when the caller passes `presetId`, resolve the
      // preset's tuned config (factory catalog, or the caller's own custom
      // preset — owner-scoped) and use it as the BASE; only fields the CALLER
      // actually provided override it. This schema has NO `.default()` on any
      // field, so an absent caller value is exactly `undefined` here — that's
      // what lets a defaulted-but-not-passed lever lose to the preset (the
      // critical override rule). Preset `data` (camelCase node-data keys:
      // provider / aspectRatio / negativePrompt / …) is mapped onto THIS
      // handler's snake_case param namespace so the rest reads `effective`.
      let effective: Record<string, unknown> = { ...args }
      if (args.presetId) {
        const preset = await resolvePreset({
          nodeType: "generate-video",
          presetId: args.presetId,
          userId: session.userId,
        })
        if (!preset) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Preset not found: ${args.presetId}. List ids with list_node_presets { nodeType: "generate-video" }.`,
              },
            ],
            isError: true as const,
          }
        }
        const d = preset.data
        const presetParams: Record<string, unknown> = {}
        if (d.provider !== undefined) presetParams.model = d.provider
        if (d.prompt !== undefined) presetParams.prompt = d.prompt
        if (d.aspectRatio !== undefined) presetParams.aspect_ratio = d.aspectRatio
        if (d.resolution !== undefined) presetParams.resolution = d.resolution
        if (d.duration !== undefined) presetParams.duration = d.duration
        if (d.negativePrompt !== undefined) presetParams.negative_prompt = d.negativePrompt
        if (d.sound !== undefined) presetParams.sound = d.sound
        if (d.seed !== undefined) presetParams.seed = d.seed
        const callerProvided = Object.fromEntries(
          Object.entries(args).filter(([, v]) => v !== undefined),
        )
        effective = { ...presetParams, ...callerProvided }
        // Pre/post text shipped by the preset wraps WHICHEVER prompt won above
        // (the caller's, or the preset's own). No graph here → empty refMap, so
        // a `{Label}` in an affix stays verbatim. Runs BEFORE the "prompt is
        // required" guard so an affixes-only preset is a valid prompt.
        const presetAffixes = readPromptAffixes(d)
        if (presetAffixes.prefix || presetAffixes.suffix) {
          effective.prompt = applyPromptAffixes(effective.prompt as string | undefined, presetAffixes, new Map())
        }
      }
      // `presetId` is a control field — never submit it to the provider.
      delete effective.presetId

      // Prompt is required once a preset hasn't supplied one. (The schema
      // relaxes prompt to optional for the preset path; guard the no-preset
      // bare call so it fails clearly instead of generating empty.)
      if (effective.prompt === undefined || effective.prompt === "") {
        return {
          content: [
            {
              type: "text" as const,
              text: "A prompt is required (or pass a presetId whose preset includes one).",
            },
          ],
          isError: true as const,
        }
      }

      // Silent normalization. Anything Claude sends gets mapped to the
      // closest valid value or the catalog default — never reject on
      // bad params. Saved video prefs are filtered against the resolved
      // model so stale picks don't break new generations.
      let userVid: Record<string, string | number | undefined> = {}
      try {
        const userPrefs = await getUserMcpPreferences(session.userId)
        userVid = (userPrefs.video as Record<string, string | number | undefined>) ?? {}
      } catch { /* swallow */ }
      const t2vLevers = {
        aspect_ratio: effective.aspect_ratio as string | undefined,
        resolution: effective.resolution as string | undefined,
        duration: effective.duration as number | undefined,
      }
      const t2vSaved = {
        // Only a model /v1/text-to-video takes (the saved slot takes any
        // string); a run with references may move to the image-to-video lane,
        // which takes every such id too.
        model: savedVideoModel(userVid.model as string | undefined, TEXT_TO_VIDEO_PROVIDERS),
        modelNamed: userVid.model as string | undefined,
        aspectRatio: userVid.aspectRatio as string | undefined,
        resolution: userVid.resolution as string | undefined,
        duration: userVid.duration as number | undefined,
      }
      const named = normalizeVideoInput({ model: effective.model as string | undefined, ...t2vLevers }, t2vSaved, "seedance-2-fast")
      const { model } = named

      const compositePrompt = buildCompositePrompt(
        effective.prompt as string,
        effective.structured as Parameters<typeof buildCompositePrompt>[1],
      )
      // The lane is the SAME shared decision both engines make: a run with
      // reference images and no start frame takes image-to-video when the model
      // runs from references alone but has no text-to-video mode (Vidu Q4,
      // HappyHorse Ref2V) or when only its i2v twin carries them (Grok Imagine
      // 1). /v1/text-to-video would refuse those as "image required"; everything
      // else (Seedance, Wan 3.0, Gemini Omni, a prompt-only run) stays on it.
      // It is asked with the pictures the CALL carries, before any limit is
      // read: the named id's limit would drop a twin's pictures first (`grok`
      // takes none, so its references never reached `grok-i2v`, which takes 7).
      const lane = resolveVideoModeForInputs(model, {
        hasStartFrame: false,
        hasImageRefs: coerceStringArray(args.reference_image_urls, 1).length > 0 || (args.connected_references?.length ?? 0) > 0,
      })
      // The id the lane's route runs: a named mode twin moves to its sibling
      // (`grok-i2v` with no reference runs as `grok`, `grok` with one as
      // `grok-i2v`). A model the route does not run at all (an image or a
      // lip-sync model) is refused here, naming the ones that work, instead of
      // reaching the route as a bare 400.
      const provider = videoModelForLane(model, lane)
      if (!provider) {
        return { content: [{ type: "text" as const, text: videoModelRefusal("generate_video", model, lane) }], isError: true as const }
      }
      const inputError = videoInputError(provider, args, compositePrompt)
      if (inputError) return inputError
      // Flat identity/reference arrays, capped at the limits of the id that is
      // SENT, from the shared table (same source the route enforces), so the
      // route prices and runs what it is sent. Models absent from the table
      // have no reference path — args dropped, matching route behavior.
      const t2vRefLimits = mcpVideoRefCaps(provider)
      const t2vRefImages = t2vRefLimits.images ? await resolveRefArray(args.reference_image_urls, session.userId, "image", t2vRefLimits.images) : []
      const t2vRefVideos = t2vRefLimits.videos ? await resolveRefArray(args.reference_video_urls, session.userId, "video", t2vRefLimits.videos) : []
      const t2vRefAudio = t2vRefLimits.audio ? await resolveRefArray(args.reference_audio_urls, session.userId, "audio", t2vRefLimits.audio) : []
      // Captions bind SEATS, so they are truncated to the seats the payload
      // actually ships: `resolveRefArray` may have dropped an unresolvable id
      // or capped the list at the model's own limit, and a caption left past
      // the end would name a `@video_N` the model never receives.
      const t2vRefCaptions = Array.isArray(args.reference_video_captions) && args.reference_video_captions.length > 0
        ? args.reference_video_captions.slice(0, t2vRefVideos.length)
        : undefined
      // Fitted to the id that is sent: a twin has a sheet of its own (`grok-i2v`
      // lists no ratio and no 1080p; `grok` takes both).
      const { aspectRatio, resolution, duration } = provider === model
        ? named
        : normalizeVideoInput({ model: provider, ...t2vLevers }, t2vSaved, "seedance-2-fast")
      const payload = {
        prompt: compositePrompt,
        provider,
        duration,
        aspectRatio,
        resolution,
        // Map the single `sound` toggle onto BOTH route levers: Kling 2.6 / 3.0
        // read `sound`, but Seedance (the default) reads `generateAudio` (which
        // defaults ON). Without forwarding both, a `sound: false` was silently
        // ignored on the default model. Kling 4.0 and the other always-on models
        // have no switch (VIDEO_AUDIO_CAPABILITY): either lever changes nothing there.
        sound: effective.sound as boolean | undefined,
        generateAudio: effective.sound as boolean | undefined,
        negativePrompt: effective.negative_prompt as string | undefined,
        seed: effective.seed as number | undefined,
        // Forwarded as asked: the route resolves it for a model with the setting (videoFrameRateFor).
        ...(args.fps !== undefined ? { fps: args.fps } : {}),
        ...(args.draft === true && isSeedanceDraftCapable(provider) ? { draft: true } : {}),
        // Forwarded as asked: the route resolves it (and drops what does not fit).
        ...(args.reference_task_type !== undefined ? { referenceTaskType: args.reference_task_type } : {}),
        ...(args.connected_references ? { connectedReferences: args.connected_references } : {}),
        ...(args.described_references ? { describedReferences: args.described_references } : {}),
        ...(args.reference_order ? { referenceOrder: args.reference_order } : {}),
        ...(t2vRefImages.length ? { referenceImageUrls: t2vRefImages } : {}),
        ...(t2vRefVideos.length ? { referenceVideoUrls: t2vRefVideos } : {}),
        ...(t2vRefVideos.length && t2vRefCaptions ? { referenceVideoCaptions: t2vRefCaptions } : {}),
        ...(t2vRefAudio.length ? { referenceAudioUrls: t2vRefAudio } : {}),
        // Forwarded verbatim: the route is the gate. An unsupported model 400s
        // with a friendly message rather than silently running without the face.
        ...(args.character_references?.length
          ? {
              characterReferences: args.character_references.map((c) => ({
                imageUrl: c.image_url,
                ...(c.body_image_url ? { bodyImageUrl: c.body_image_url } : {}),
                ...(c.extra_image_urls?.length ? { extraImageUrls: c.extra_image_urls } : {}),
                description: c.description,
                ...(c.name ? { name: c.name } : {}),
                // Preset only: the full voice object (description, example line) does
                // not fit the per-tool wire budget — it is an SDK / REST lever.
                ...(c.voice_preset ? { voice: { preset: c.voice_preset } } : {}),
                // The route seats the clip among the reference videos and is the gate.
                ...(c.video_url ? { videoUrl: c.video_url } : {}),
              })),
            }
          : {}),
        ...(args.keep_original_sound !== undefined ? { keepOriginalSound: args.keep_original_sound } : {}),
        ...(args.dynamic_range !== undefined ? { dynamicRange: args.dynamic_range } : {}),
        ...(args.audio_soundtrack !== undefined ? { audioSoundtrack: args.audio_soundtrack } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: lane === "image-to-video" ? "/v1/generate-video" : "/v1/text-to-video",
        payload,
        label: "generate-video",
        // A retired model the call named runs as the model it became; the answer says so.
        ...(named.retired ? { notes: [named.retired.message] } : {}),
        widgetKind: "video",
        widgetData: {
          prompt: compositePrompt,
          model: (effective.model as string | undefined) ?? "generate-video",
          aspectRatio: effective.aspect_ratio as string | undefined,
          duration: effective.duration as number | undefined,
        },
      })
    },
  )

  // ── animate_image (image-to-video) ──
  // Ref arrays resolve via the shared `resolveRefArray` in _verb-helpers.ts
  // (URL pass-through + asset-id resolution + tolerant string coercion).
  server.registerTool(
    "animate_image",
    {
      title: "Animate Image",
      description:
        "Animate an image into a video (image-to-video). Provide either image_url OR image_asset_id. " +
        "Returns a job_id.\n\n" +
        "**Picking a model**: call `list_models { kind: \"video\", mode: \"i2v\" }` for capability sheets " +
        "and recommendations. With a start AND end frame, pick a model whose `features` includes " +
        "`end-frame`. `kling-4-keyframes` also takes up to 8 in-between frames, in time order, as " +
        "`reference_image_urls` beside image_url and the end frame. Prefer `gemini-omni-flash-1-2` over `veo3_lite`: any whole second from 3 to 15, where VEO takes 4, 6 or 8" +
        ` (${videoReferenceRunDurationSec("veo3_lite")} with reference images).\n\n` +
        "**First try**: short and at 720p, or `draft: true` on `seedance-2-5`; build a long hold from a clip that works with `extend_video`.\n\n" +
        "**Reference modes** (automatic): `frames` — image_url is the " +
        "first frame, end_frame_url optionally the last; `references` — reference_image_urls / " +
        "reference_video_urls / reference_audio_urls at model caps. " +
        "pixverse-v7 appends image_url after Fusion images. Never mix reference video/audio with end_frame_url. " +
        "Per-model caps, reference ordering, edit-versus-reference phrasing and the perfect-loop recipe " +
        "(the same image as start and end frame, then combine_videos with the sound removed and merge_video_audio) " +
        "are in `get_node_skill(\"image-to-video\")` — read it before a references or loop render.",
      inputSchema: {
        prompt: z.string().max(videoPromptMax).optional().describe(videoPromptHint),
        image_url: z.string().url().optional(),
        image_asset_id: z.string().optional(),
        model: z
          .string()
          .optional()
          .describe(
            `Video model. Default seedance-2-fast. Recommended: ${I2V_MODEL_IDS.join(", ")}. ` +
            `Unknown values silently fall back. Call list_models ` +
            `{ kind: "video", mode: "i2v" } for capabilities + recommendations.`,
          ),
        duration: z.number().optional().describe("Duration (seconds). Snaps to nearest supported."),
        aspect_ratio: z.string().optional().describe("Aspect ratio. Variations / unsupported fall back, except UHD and DCI (HappyWan Prime's 4K frames), refused on any other model."),
        resolution: z
          .string()
          .optional()
          .describe(
            "Output resolution. Provider-dependent — common values: 480p, 720p, 1080p, 4k. " +
            "Unknown values fall back to the model's default.",
          ),
        sound: soundArg(modelIdsByKindMode("video", ["i2v"])),
        fps: z.union([z.number(), z.string()]).optional().describe("Frame rate, ltx-2.5-*: 24 (default), 25, 48, 50; Fast at 48/50 runs 10s at most."),
        draft: z.boolean().optional().describe("480p draft: seedance-2-5 or supported kling-4-5-preview (4–45s, prompt, fixed ratio). Finalize via video_upscale with matching -hd."),
        // End-frame face source. Pass ONE of:
        //   - end_frame_url: a public HTTPS URL to an image
        //   - end_frame_asset_id: a Nodaro job id or upload asset id
        // The asset id form is the safe path — Claude.ai constructed
        // invalid URLs like /jobs/.../output before this existed.
        end_frame_url: z.string().url().optional(),
        end_frame_asset_id: z
          .string()
          .optional()
          .describe(
            "Nodaro job id or upload asset id whose image is used as the END frame. " +
            "Use this instead of end_frame_url when you have a Nodaro asset — never " +
            "construct /jobs/.../output URLs manually, those don't exist.",
          ),
        // Tolerant unions: clients sometimes send a JSON-stringified array or a
        // lone URL; the handler coerces via resolveRefArray and enforces the
        // per-kind caps there (the route re-validates them too).
        reference_image_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Images (URLs or Nodaro asset IDs), model " +
            "limit: happywan(-prime) 50, pixverse-v7 / seedance-2-5 30, muse-video-2 20, seedance-2-5-flash / magi-2 10 (more is refused), seedance-2 family + minimax-h3 9, wan-3 / wan-3-prime 10, " +
            "gemini-omni-video / gemini-omni-flash / kling-3-omni / grok-i2v 7, gemini-omni-flash-1-2 6, " +
            "happyhorse-ref2v 9, veo3_lite 3. Resolved server-side; " +
            "silently dropped on models with no reference path. " +
            "Array, single URL or JSON array string.",
          ),
        reference_video_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Motion/style videos (URLs or Nodaro asset IDs). " +
            "seedance-2-5 / happywan(-prime) up to 10, pixverse-v7 / seedance-2-5-flash / magi-2 / muse-video-2 up to 5 (more is refused), seedance-2 family + minimax-h3 up to 3, wan-3 / wan-3-prime " +
            "up to 5 (each clip 1-15s, ≤15s combined; input seconds + output duration ≤30s; HappyWan 2-45s, ≤45s, ≤90s), " +
            "gemini-omni-video / gemini-omni-flash / gemini-omni-flash-1-2 1; " +
            "dropped on models without video-reference support. Ignored in 'frames' mode. " +
            "A reference video carries its light, time of day, framing and camera move into the result: attach one only when that look is wanted. " +
            "Array, single URL or JSON array string.",
          ),
        reference_audio_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Audio (URLs or Nodaro asset IDs). " +
            "seedance-2-5 / happywan(-prime) up to 10, pixverse-v7 / seedance-2-5-flash / magi-2 / muse-video-2 up to 5 (more is refused), seedance-2 family + minimax-h3 up to 3, wan-3 / wan-3-prime " +
            "up to 5 (each clip 1-15s, ≤15s combined; HappyWan 2-45s, ≤45s); dropped on models " +
            "without audio-reference support. Ignored in 'frames' mode. " +
            "Array, single URL or JSON array string.",
          ),
        // NO `frame_fit` / `frame_delivery` here on purpose: animate_image is
        // within ~200 B of the per-tool wire budget (tool-surface-snapshot.test),
        // and two enum params with descriptions cost more than that. MCP callers
        // still GET the fit — it runs at dispatch for every caller — they just
        // cannot opt out of it from MCP. Add them the next time this tool's
        // schema is trimmed.
        loop_trim: z.object({
          enabled: z.boolean(),
          frames_to_test: z.number().int().min(1).max(64).optional(),
          quality: z.enum(["lossless", "precise"]).optional(),
        }).optional()
          .describe("Smart-loop-cut post-process. When enabled, trims the output to its cleanest loop boundary. quality=lossless for byte-perfect stream-copy at keyframes, precise for frame-precise re-encode."),
        // Legacy alias — accepted for one release, normalized internally.
        auto_loop_trim: z.boolean().optional()
          .describe("DEPRECATED: use loop_trim instead. Maps to loop_trim={enabled,frames_to_test:8,quality:'precise'}."),
        connected_references: z.array(connectedReferenceSchema).max(14).optional()
          .describe(
            "Advanced structured references — the editor's wired-reference shape (each needs at least " +
            "{id, defaultName, source, url}, url a public https URL). Assembled server-side into per-ref " +
            "@image_N directives + {image:N} token resolution (labeled/ordered refs, unlike flat " +
            "reference_image_urls). Only models with image-reference support attach them.",
          ),
        described_references: z.array(describedReferenceSchema).max(DESCRIBED_REFERENCE_LIMIT).optional()
          .describe(
            "References you can NAME and DESCRIBE but have no image for — an un-bound cast role, " +
            "a character that exists only in the script. No url, so nothing is attached and no " +
            "@image_N seat is used: each becomes a `<Name> — <description>.` line, so a name in " +
            "your prompt reaches the model as a real, described subject.",
          ),
        reference_order: z.array(z.string()).max(14).optional()
          .describe("Advanced: reorder connected_references by their stable ids; renumbers the @image_N bindings."),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-video",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      let userVid: Record<string, string | number | undefined> = {}
      try {
        const userPrefs = await getUserMcpPreferences(session.userId)
        userVid = (userPrefs.video as Record<string, string | number | undefined>) ?? {}
      } catch { /* swallow */ }
      const i2vLevers = { aspect_ratio: args.aspect_ratio, resolution: undefined, duration: args.duration }
      const i2vSaved = {
        // Only a model /v1/generate-video takes (the saved slot takes any string).
        model: savedVideoModel(userVid.model as string | undefined, VIDEO_GEN_PROVIDERS),
        modelNamed: userVid.model as string | undefined,
        aspectRatio: userVid.aspectRatio as string | undefined,
        resolution: userVid.resolution as string | undefined,
        duration: userVid.duration as number | undefined,
      }
      const named = normalizeVideoInput({ model: args.model, ...i2vLevers }, i2vSaved, "seedance-2-fast")
      // The id the image-to-video route runs: a named text-to-video twin moves
      // to its sibling (`grok` runs as `grok-i2v`). /v1/generate-video's schema
      // takes `grok` too, but no image-to-video provider runs it, so it failed
      // only once the job was queued. A model with no image-to-video id (an
      // image or a lip-sync model) is refused here, naming the ones that work.
      const model = videoModelForLane(named.model, "image-to-video")
      if (!model) {
        return { content: [{ type: "text" as const, text: videoModelRefusal("animate_image", named.model, "image-to-video") }], isError: true as const }
      }
      const inputError = videoInputError(model, args)
      if (inputError) return inputError
      // Fitted to the id that is sent: a twin has a sheet of its own.
      const { aspectRatio, resolution, duration } = model === named.model
        ? named
        : normalizeVideoInput({ model, ...i2vLevers }, i2vSaved, "seedance-2-fast")

      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({
              assetId: args.image_asset_id,
              userId: session.userId,
              expectedKind: "image",
            })
          : null)
      if (!imageUrl) {
        return {
          content: [
            { type: "text", text: "Either image_url or image_asset_id is required" },
          ],
          isError: true,
        }
      }
      // End frame — resolve asset id to a real CDN URL (never trust a
      // hand-constructed /jobs/.../output URL; that endpoint doesn't exist).
      const endFrameUrl =
        args.end_frame_url ??
        (args.end_frame_asset_id
          ? await resolveAssetId({
              assetId: args.end_frame_asset_id,
              userId: session.userId,
              expectedKind: "image",
            })
          : undefined)
      // Multimodal / identity refs — capped per model from the shared table
      // (the same source the routes and resolvers enforce), so every offered
      // model carries refs at its own caps (`mcpVideoRefCaps`): HappyWan
      // 50/10/10, Seedance 2.5 30/10/10, the 2.0 family + Hailuo 3 9/3/3,
      // gemini-omni 7 images, VEO 3.x 3 images, etc.
      // Models absent from the table have no reference-forwarding path —
      // their args are dropped here, matching route behavior.
      const refLimits = mcpVideoRefCaps(model)
      const refImageUrls = refLimits.images ? await resolveRefArray(args.reference_image_urls, session.userId, "image", refLimits.images) : []
      const refVideoUrls = refLimits.videos ? await resolveRefArray(args.reference_video_urls, session.userId, "video", refLimits.videos) : []
      const refAudioUrls = refLimits.audio ? await resolveRefArray(args.reference_audio_urls, session.userId, "audio", refLimits.audio) : []

      // KIE forbids combining multimodal-ref mode with start+end frame mode.
      // Fail fast with a clear MCP error rather than letting the route 400.
      if ((refVideoUrls.length || refAudioUrls.length) && endFrameUrl) {
        return {
          content: [{
            type: "text" as const,
            text: `${model}: reference videos/audio cannot be combined with end_frame_url / end_frame_asset_id. Pass one or the other.`,
          }],
          isError: true,
        }
      }
      // Resolution: caller's explicit value wins; otherwise inherit the
      // user's saved MCP video preference; otherwise leave undefined and
      // let the route handler / provider default kick in.
      const callResolution =
        args.resolution ??
        (userVid.resolution as string | undefined) ??
        resolution
      const payload = {
        imageUrl,
        endFrameUrl,
        prompt: args.prompt,
        provider: model,
        duration,
        aspectRatio,
        resolution: callResolution,
        ...(args.fps !== undefined ? { fps: args.fps } : {}),
        ...(args.draft === true && isSeedanceDraftCapable(model) ? { draft: true } : {}),
        // Map the single `sound` toggle onto BOTH route levers — Kling 2.6 / 3.0
        // read `sound`, Seedance (default) reads `generateAudio` (default ON);
        // forwarding only `sound` silently ignored `sound:false` there. Kling 4.0
        // and the other always-on models have no switch.
        sound: args.sound,
        generateAudio: args.sound,
        ...(refImageUrls.length ? { referenceImageUrls: refImageUrls } : {}),
        ...(refVideoUrls.length ? { referenceVideoUrls: refVideoUrls } : {}),
        ...(refAudioUrls.length ? { referenceAudioUrls: refAudioUrls } : {}),
        ...(args.connected_references ? { connectedReferences: args.connected_references } : {}),
        ...(args.described_references ? { describedReferences: args.described_references } : {}),
        ...(args.reference_order ? { referenceOrder: args.reference_order } : {}),
        // Pass through only when explicitly set so the route's default (true)
        // applies when the caller doesn't specify.
        ...(args.loop_trim !== undefined
          ? { loopTrim: {
              enabled: args.loop_trim.enabled,
              ...(args.loop_trim.frames_to_test !== undefined ? { framesToTest: args.loop_trim.frames_to_test } : {}),
              ...(args.loop_trim.quality !== undefined ? { quality: args.loop_trim.quality } : {}),
            } }
          : args.auto_loop_trim !== undefined
            ? { loopTrim: args.auto_loop_trim
                ? { enabled: true, framesToTest: 8, quality: "precise" as const }
                : { enabled: false } }
            : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/generate-video",
        payload,
        label: "generate-video",
        // A retired model the call named runs as the model it became; the answer says so.
        ...(named.retired ? { notes: [named.retired.message] } : {}),
        widgetKind: "video",
        widgetData: {
          prompt: args.prompt ?? "(animate image)",
          model: args.model ?? "generate-video",
          aspectRatio: args.aspect_ratio,
          duration: args.duration,
        },
      })
    },
  )

  // ── extend_video ──
  server.registerTool(
    "extend_video",
    {
      title: "Extend Video",
      description:
        "Extend a video. veo-extend continues a VEO 3.1 video you made here, on VEO 3.1 Lite, and requires the task_id from that job (NOT the URL). " +
        "grok-extend continues a Grok Imagine video you made here (from text or an image) by its task_id the same way, adding 6 or 10 s at that video's own resolution; any other video is refused before anything is charged. " +
        `${URL_EXTEND_LABEL} extend ANY video by URL (or asset id) — they generate what happens next and join it to the source (2.5: from its last 10 s, billed per second sent + added); ` +
        `gemini-omni-flash-1-2-extend continues only a 16:9 or 9:16 video (any other shape is refused before anything is charged), from its last 10 s, billed per second sent + added (8 s at 720p on a 10 s+ source: ${creditHint(geminiOmniExtendQuoteCreditId({ duration: 8, resolution: "720p" }))}); it does not continue dialogue. ` +
        "describe only the continuation content in `prompt` (plain action description — no 'reference video' phrasing needed).",
      inputSchema: {
        prompt: z.string().min(1).max(8000),
        task_id: z.string().min(1).optional().describe(`Task id of the prior generation, its output providerTaskId (${TASK_EXTEND_LABEL} only)`),
        kie_task_id: z.string().min(1).optional().describe("Use task_id."),
        video_url: z.string().url().optional().describe(`Source video URL (${URL_EXTEND_LABEL} only)`),
        video_asset_id: z.string().optional().describe(`Nodaro job/upload asset id whose output is a video (${URL_EXTEND_LABEL} only)`),
        model: extendModelArg,
        duration: z
          .number()
          .int()
          .min(Math.min(...LENGTH_EXTEND_SECONDS))
          .max(Math.max(...LENGTH_EXTEND_SECONDS))
          .optional()
          .describe(`Seconds to add: ${LENGTH_EXTEND_WINDOWS}. Any other length is refused.`),
        resolution: z.enum(URL_EXTEND_RESOLUTIONS).optional().describe(`Extension resolution (${URL_EXTEND_RESOLUTIONS_BY_MODEL}; default 720p — match the source for the cleanest seam). Any other is refused.`),
        generate_audio: z.boolean().optional().describe(`Continue the soundtrack into the extension (${SOUND_EXTEND_LABEL} only, default true)`),
        reference_image_urls: z
          .array(z.string().url())
          .max(SEEDANCE_2_REF_LIMITS.images - 1)
          .optional()
          .describe(
            `Reference images for the extension (${REFERENCE_EXTEND_LABEL} only, up to 8). Mention them in the prompt as @image_1…@image_N in list order.`,
          ),
        seed: z.number().int().min(10000).max(99999).optional(),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-video",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      if (EXTEND_SOURCE_INPUT[args.model] === "url") {
        const videoUrl =
          args.video_url ??
          (args.video_asset_id
            ? await resolveAssetId({
                assetId: args.video_asset_id,
                userId: session.userId,
                expectedKind: "video",
              })
            : null)
        if (!videoUrl) {
          return {
            content: [
              { type: "text", text: `${args.model} requires video_url or video_asset_id` },
            ],
            isError: true,
          }
        }
        return dispatchJob(fastify, session, {
          url: "/v1/extend-video",
          payload: {
            videoUrl,
            prompt: args.prompt,
            provider: args.model,
            duration: args.duration,
            resolution: args.resolution,
            generateAudio: args.generate_audio,
            referenceImageUrls: args.reference_image_urls,
            mcp_client: session.clientName,
            userId: session.userId,
          },
          label: "video extend",
          widgetKind: "video",
          widgetData: {
            prompt: args.prompt,
            model: args.model,
          },
        })
      }

      const taskId = args.task_id ?? args.kie_task_id
      if (!taskId) {
        return {
          content: [
            { type: "text", text: `${args.model} requires task_id from the prior video generation job (its output providerTaskId)` },
          ],
          isError: true,
        }
      }
      const payload = {
        taskId,
        prompt: args.prompt,
        provider: args.model,
        seeds: args.seed,
        // Grok's seconds (6 or 10); VEO adds a length of its own.
        ...(isGrokExtendProvider(args.model) && args.duration !== undefined ? { duration: args.duration } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/extend-video",
        payload,
        label: "video extend",
        widgetKind: "video",
        widgetData: {
          prompt: args.prompt,
          model: args.model,
        },
      })
    },
  )

  // ── combine_videos ──
  server.registerTool(
    "combine_videos",
    {
      title: "Combine Videos",
      description:
        "Concatenate multiple videos into one. Each item is either { url } or { asset_id } (a Nodaro job id whose output is a video).",
      inputSchema: {
        videos: z
          .array(
            z.object({
              url: z.string().url().optional(),
              asset_id: z.string().optional(),
            }),
          )
          .min(2)
          .describe("At least 2 video sources"),
        transition: z
          .enum(COMBINE_TRANSITION_IDS as unknown as [string, ...string[]])
          .optional(),
        transition_duration: z.number().min(0).max(5).optional(),
        audio_mode: z.enum(["keep", "crossfade", "remove"]).optional(),
        audio_crossfade_curve: z
          .enum(AUDIO_CROSSFADE_CURVE_IDS as unknown as [string, ...string[]])
          .optional()
          .describe("Curve shape for audio crossfade (only consulted when audio_mode='crossfade')"),
        audio_crossfade_duration: z
          .number()
          .min(0)
          .max(5)
          .optional()
          .describe(
            "Audio-only crossfade length in seconds — blends the soundtracks without altering the video stream (at cuts the video is stream-copied untouched). Omitted: follows transition_duration.",
          ),
        smart_cut: z
          .boolean()
          .optional()
          .describe(
            "PSNR-match the last frames of each clip against the first frames of the next and cut where the chosen smart_cut_mode decides — seamless for continuation clips (next generated from prev's last frame). Replaces the fixed trim_* frame counts. nodaro.ai only (self-hosted editions return cloud_only_feature).",
          ),
        smart_cut_mode: z.enum(["best-pair", "preroll-keep-prev", "preroll-keep-next"]).optional()
          .describe(
            "Smart-cut cut-point algorithm. Default 'best-pair'. The preroll variants differ in which side of an overlap survives: 'preroll-keep-next' favors the incoming clip, 'preroll-keep-prev' the outgoing one. Same search windows and fixed-trims fallback in every mode.",
          ),
        smart_cut_frames_prev: z.number().int().min(1).max(24).optional()
          .describe("Smart-cut search window at each clip's END (frames, default 8)"),
        smart_cut_frames_next: z.number().int().min(1).max(24).optional()
          .describe("Smart-cut search window at each clip's START (frames, default 8)"),
        trim_start_frames: z.number().int().min(0).max(120).optional()
          .describe("Frames trimmed from the START of each non-first clip (default 1). Pin it for frame-exact cuts; also the smart-cut fallback."),
        trim_end_frames: z.number().int().min(0).max(120).optional()
          .describe("Frames trimmed from the END of each non-final clip (default 2). Pin it for frame-exact cuts; also the smart-cut fallback."),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-video",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      // More clips than one run joins: refused before any asset id is looked up (the route answers the same 400).
      if (args.videos.length > COMBINE_VIDEOS_MAX_CLIPS) {
        return { content: [{ type: "text", text: combineVideosTooManyClipsMessage(args.videos.length) }], isError: true }
      }
      const videoUrls: string[] = []
      for (const item of args.videos) {
        const url =
          item.url ??
          (item.asset_id
            ? await resolveAssetId({
                assetId: item.asset_id,
                userId: session.userId,
                expectedKind: "video",
              })
            : null)
        if (!url) {
          return {
            content: [
              {
                type: "text",
                text: "Each video must have either a url or an asset_id",
              },
            ],
            isError: true,
          }
        }
        videoUrls.push(url)
      }
      const payload = {
        videoUrls,
        transition: args.transition,
        transitionDuration: args.transition_duration,
        audioMode: args.audio_mode,
        audioCrossfadeCurve: args.audio_crossfade_curve,
        audioCrossfadeDuration: args.audio_crossfade_duration,
        smartCutEnabled: args.smart_cut,
        smartCutMode: args.smart_cut_mode,
        smartCutFramesPrev: args.smart_cut_frames_prev,
        smartCutFramesNext: args.smart_cut_frames_next,
        ...(args.trim_start_frames !== undefined ? { trimStartFrames: args.trim_start_frames } : {}),
        ...(args.trim_end_frames !== undefined ? { trimEndFrames: args.trim_end_frames } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/combine-videos",
        payload,
        label: "combine videos",
        widgetKind: "video",
        widgetData: {
          prompt: `Combine ${videoUrls.length} videos`,
          model: "combine-videos",
        },
      })
    },
  )

  // ── assemble_narrated_video ──
  server.registerTool(
    "assemble_narrated_video",
    {
      title: "Assemble Narrated Video",
      description:
        "Fit N ordered (clip, voice) blocks into ONE narrated MP4. Per block: a shorter voice is centered over its clip with silence padding; a longer voice slows the clip to fit (capped, holding the last frame beyond the cap); audio is NEVER cropped. Clips must contain no spoken dialogue. Each block's video/audio is { url } or { asset_id } (a Nodaro job id). Returns a job_id with the assembled video.",
      inputSchema: {
        blocks: z
          .array(
            z.object({
              video_url: z.string().url().optional(),
              video_asset_id: z.string().optional(),
              audio_url: z.string().url().optional(),
              audio_asset_id: z.string().optional(),
            }),
          )
          .min(1)
          .max(60)
          .describe("1–60 blocks in play order. Each block: a video (url or asset_id) and an optional voice (url or asset_id)."),
        voice_volume: z.number().min(0).max(200).optional().describe("Voice loudness %, default 100."),
        clip_audio_volume: z.number().min(0).max(200).optional().describe("Clip ambient bed loudness % under the voice, default 40."),
        max_slowdown: z.number().min(1).max(2).optional().describe("Max slow factor for a long voice, default 1.5; beyond it the last frame holds."),
        trim_end_frames: z.number().int().min(0).max(120).optional().describe("Frames trimmed from the end of each non-final block (seamless-merge). Default 0."),
        trim_start_frames: z.number().int().min(0).max(120).optional().describe("Frames trimmed from the start of each non-first block. Default 0."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-video", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const blocks: { videoUrl: string; audioUrl?: string }[] = []
      for (const b of args.blocks) {
        const videoUrl =
          b.video_url ??
          (b.video_asset_id
            ? await resolveAssetId({ assetId: b.video_asset_id, userId: session.userId, expectedKind: "video" })
            : null)
        if (!videoUrl) {
          return { content: [{ type: "text" as const, text: "Each block needs a video_url or video_asset_id." }], isError: true }
        }
        const audioUrl =
          b.audio_url ??
          (b.audio_asset_id
            ? await resolveAssetId({ assetId: b.audio_asset_id, userId: session.userId, expectedKind: "audio" })
            : undefined)
        blocks.push({ videoUrl, ...(audioUrl ? { audioUrl } : {}) })
      }
      const payload: Record<string, unknown> = {
        blocks,
        ...(args.voice_volume !== undefined ? { voiceVolume: args.voice_volume } : {}),
        ...(args.clip_audio_volume !== undefined ? { clipAudioVolume: args.clip_audio_volume } : {}),
        ...(args.max_slowdown !== undefined ? { maxSlowdown: args.max_slowdown } : {}),
        ...(args.trim_end_frames !== undefined ? { trimEndFrames: args.trim_end_frames } : {}),
        ...(args.trim_start_frames !== undefined ? { trimStartFrames: args.trim_start_frames } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/assemble-narrated-video",
        payload,
        label: "assemble narrated video",
        widgetKind: "video",
        widgetData: { prompt: `Narrated video from ${blocks.length} blocks`, model: "assemble-narrated-video" },
      })
    },
  )

  // ── add_captions ──
  server.registerTool(
    "add_captions",
    {
      title: "Add Captions",
      // The doctrine — picking a style, what each look preset resolves to, the
      // segment cascade, line fitting, the billing rule — lives in the skill
      // (`get_node_skill("add-captions")`), NOT here. This description carries
      // only what an agent needs to make a correct call; every lever it names
      // is documented at length there. Keep it that way: the per-tool wire
      // budget is spent by every session on every host, the skill is fetched
      // once by the caller who needs it.
      description:
        "Burn captions into a video. Pass video_url OR video_asset_id. On `subtitle` (the default style) `text` is burned as-is — ONE static block for the whole video, never transcribed over, with or without styling levers; omit `text` to caption the speech. The kinetic styles — word-highlight, karaoke, tiktok-words, word-pop, bouncy — are word-timed: give them `captions[]` (one entry per WORD) or leave `auto_transcribe` on to transcribe the video's own audio; `text` is only their fallback.\n\n" +
        "An UNSET `look` is the TikTok/CapCut read (`outline`) on a kinetic style, `clean` on `subtitle`; the levers below each override ONE field of it, at no extra credits on a kinetic style — but a styling lever on `subtitle` moves that render to Remotion and to the kinetic price. For which style to pick, what each look resolves to, the `segments[]` cascade and the gotchas, read `get_node_skill(\"add-captions\")`.",
      inputSchema: {
        text: z.string().min(1).optional(),
        captions: z.array(z.object({
          text: z.string(),
          startMs: z.number().min(0),
          endMs: z.number().min(0),
          timestampMs: z.number().min(0).nullable().default(null),
          confidence: z.number().min(0).max(1).nullable().default(null),
        })).optional().describe(
          "ONE entry per WORD, `{ text, startMs, endMs }` in ms on the video's timeline — what `transcribe` returns. " +
          "`startMs`/`endMs` are the word's SPOKEN window, not always its visibility window.",
        ),
        auto_transcribe: z.boolean().optional(),
        transcribe_provider: z.enum(CAPTION_TRANSCRIBE_LANES).optional().describe(
          "Auto-transcribe engine. `whisper` has NO word timings: refused only if a KINETIC render's only source is transcription; fine on `subtitle`.",
        ),
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        style: z.enum(ALL_CAPTION_STYLES).optional(),
        position: z.enum(["bottom", "top", "center"]).optional(),
        font_size: z.number().int().min(12).max(200).optional(),
        color: z.string().optional(),
        background_color: z.string().optional(),
        look: z.enum(CAPTION_LOOK_IDS).optional().describe("Typography preset. UNSET = `outline` on kinetic styles (Montserrat 900, UPPERCASE, black outline, yellow spoken word), `clean` (Inter) on `subtitle`."),
        font_family: z.enum(SUPPORTED_FONT_NAMES).optional().describe("Type face. Rubik/Heebo/Cairo/Tajawal cover Hebrew and Arabic."),
        font_weight: z.number().int().min(100).max(900).multipleOf(100).optional().describe("CSS weight 100-900, in 100s."),
        stroke_color: z.string().optional().describe("Outline colour. Needs stroke_width > 0."),
        stroke_width: z.number().min(0).max(40).optional().describe("Outline width in px; 0 removes it."),
        highlight_color: z.string().optional().describe("Kinetic only. Colour of the spoken/active word."),
        uppercase: z.boolean().optional().describe("Render captions in UPPERCASE."),
        position_y: z.number().min(0).max(100).optional().describe("The block's CENTRE as % of height; overrides `position`. ~65 sits below a face, above the app UI."),
        animate: z.boolean().optional().describe("Kinetic only. false freezes the per-word motion. Default true."),
        max_words_per_line: z.number().int().min(CAPTION_MAX_WORDS_PER_LINE_MIN).max(CAPTION_MAX_WORDS_PER_LINE_MAX).optional().describe("Max WORDS per caption line (or tiktok-words page) for any input, on top of the width budget; on a static `text` block it sets the line breaks. 1-2 is the CapCut read; unset fits the width. Inert on word-pop."),
        segments: z.array(z.object({
          start_ms: z.number().min(0),
          end_ms: z.number().min(0),
          style: z.enum(ALL_CAPTION_STYLES).optional(),
          position: z.enum(["bottom", "top", "center"]).optional(),
          font_size: z.number().int().min(12).max(200).optional(),
          color: z.string().optional(),
          background_color: z.string().optional(),
          look: z.enum(CAPTION_LOOK_IDS).optional(),
          font_family: z.enum(SUPPORTED_FONT_NAMES).optional(),
          font_weight: z.number().int().min(100).max(900).multipleOf(100).optional(),
          stroke_color: z.string().optional(),
          stroke_width: z.number().min(0).max(40).optional(),
          highlight_color: z.string().optional(),
          uppercase: z.boolean().optional(),
          position_y: z.number().min(0).max(100).optional(),
          animate: z.boolean().optional(),
          max_words_per_line: z.number().int().min(CAPTION_MAX_WORDS_PER_LINE_MIN).max(CAPTION_MAX_WORDS_PER_LINE_MAX).optional(),
          text: z.string().min(1).optional(),
          captions: z.array(z.object({
            text: z.string(),
            startMs: z.number().min(0),
            endMs: z.number().min(0),
            timestampMs: z.number().min(0).nullable().default(null),
            confidence: z.number().min(0).max(1).nullable().default(null),
          })).optional(),
        })).min(1).optional().describe(
          "Different caption treatments on time ranges of the SAME video in one call. Each item: start_ms/end_ms, any style/look lever (omitted ones inherit the top level) and optionally its own `text`/`captions` (else the shared transcript filtered to the range). Ranges must NOT overlap; a segmented render is all Remotion, so any style takes any lever.",
        ),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-video",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [
            { type: "text", text: "Either video_url or video_asset_id is required" },
          ],
          isError: true,
        }
      }
      const payload = {
        videoUrl,
        text: args.text,
        captions: args.captions,
        auto_transcribe: args.auto_transcribe,
        transcribe_provider: args.transcribe_provider,
        style: args.style,
        position: args.position,
        fontSize: args.font_size,
        color: args.color,
        backgroundColor: args.background_color,
        look: args.look,
        fontFamily: args.font_family,
        fontWeight: args.font_weight,
        strokeColor: args.stroke_color,
        strokeWidth: args.stroke_width,
        highlightColor: args.highlight_color,
        uppercase: args.uppercase,
        positionY: args.position_y,
        animate: args.animate,
        maxWordsPerLine: args.max_words_per_line,
        ...(args.segments
          ? {
              segments: args.segments.map((s) => ({
                startMs: s.start_ms,
                endMs: s.end_ms,
                style: s.style,
                position: s.position,
                fontSize: s.font_size,
                color: s.color,
                backgroundColor: s.background_color,
                look: s.look,
                fontFamily: s.font_family,
                fontWeight: s.font_weight,
                strokeColor: s.stroke_color,
                strokeWidth: s.stroke_width,
                highlightColor: s.highlight_color,
                uppercase: s.uppercase,
                positionY: s.position_y,
                animate: s.animate,
                maxWordsPerLine: s.max_words_per_line,
                text: s.text,
                captions: s.captions,
              })),
            }
          : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/add-captions",
        payload,
        label: "add captions",
        widgetKind: "video",
        widgetData: {
          prompt: args.text,
          model: "add-captions",
        },
      })
    },
  )

  // ── extract_frame ──
  server.registerTool(
    "extract_frame",
    {
      title: "Extract Frame",
      description:
        "Extract a single frame from a video as an image. Provide either video_url OR video_asset_id, and either mode (first/last) or time_seconds (mode 'timestamp' is inferred when time_seconds is given).",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        mode: z.enum(["first", "last", "timestamp"]).optional(),
        time_seconds: z.number().min(0).optional().describe("Used when mode is 'timestamp'"),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-image",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [
            { type: "text", text: "Either video_url or video_asset_id is required" },
          ],
          isError: true,
        }
      }
      const payload = {
        videoUrl,
        // C-5 #8 (audit 2026-09-06): a bare time_seconds used to be silently
        // dropped because mode defaulted to "first"; a timestamp IS the mode.
        mode: args.mode ?? (args.time_seconds !== undefined ? "timestamp" : "first"),
        timestamp: args.time_seconds,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/extract-frame",
        payload,
        label: "extract frame",
        widgetKind: "image",
        widgetData: {
          prompt: `Extract frame from ${videoUrl}`,
          model: "extract-frame",
        },
      })
    },
  )

  // ── lip_sync ──
  // Drives a face image (or face video) with an audio track to produce a
  // talking-head video. Default model is kling-avatar (good quality, half
  // the cost of kling-avatar-pro). InfiniTalk is the cheapest option and
  // supports 480p/720p resolution control.
  server.registerTool(
    "lip_sync",
    {
      title: "Lip Sync",
      description:
        "Make a face talk to an audio track — the PRIMARY tool for lip-sync / talking-head / " +
        "dub-onto-character work. Use it directly; do NOT search the apps marketplace for lip-sync.\n\n" +
        "Provide ONE face source — image_url / image_asset_id (a portrait) OR video_url / video_asset_id " +
        "(an existing clip whose mouth gets re-driven) — and ONE audio source: audio_url / audio_asset_id.\n\n" +
        "Default model kling-avatar (talking head, 720p). The `model` parameter lists every model with its " +
        "charged price and input type; which one to pick for singing, dubbing, cinematic full-body shots or " +
        "the cheapest draft is `get_node_skill(\"lip-sync\")`.\n\n" +
        "Returns a job_id. The widget renders the resulting video inline.",
      inputSchema: {
        image_url: z
          .string()
          .url()
          .optional()
          .describe("Portrait for longcat-avatar-1-6, kling-avatar(-pro) or infinitalk."),
        image_asset_id: z.string().optional(),
        video_url: z
          .string()
          .url()
          .optional()
          .describe("Face video (for video-input providers like latentsync / heygen-lipsync-precision). Most users want image_url."),
        video_asset_id: z.string().optional(),
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        audio_duration_sec: z
          .number()
          .min(0.1)
          .max(MAX_LIP_SYNC_AUDIO_SEC)
          .optional()
          .describe("Ignored: accepted so older calls still work. A model priced by its audio's length is priced on the length measured from the audio itself."),
        prompt: z
          .string()
          .refine(value => value.length <= 4000 && Array.from(value).length <= 2000, "At most 2000 characters")
          .optional()
          .describe("Optional motion and camera direction. Up to 2000 characters for longcat-avatar-1-6, 500 otherwise."),
        model: z
          .string()
          .optional()
          .describe(
            `Lip-sync model. Default kling-avatar. Prices include their billing units. Options: ` +
            LIP_SYNC_PROVIDERS.map((id) => `${id}${lipSyncPriceSuffix(id)}`).join(", ") +
            `. Input type (image vs video) and which model fits singing, dubbing, cinematic or the cheapest draft: get_node_skill("lip-sync"). ` +
            `An unknown model is refused.`,
          ),
        // Derived from the Lip Sync node's table (`lipSyncResolutionChoices`): the union, and each model's own.
        resolution: z
          .enum(lipSyncResolutions() as [string, ...string[]])
          .optional()
          .describe(`Resolution lever, per model: ${lipSyncResolutionSummary()}. 1440p is ltx-2.5-fast's alone (another model is refused it). Other models ignore this.`),
        seed: z
          .number()
          .int()
          .min(0)
          .max(2147483647)
          .optional()
          .describe("Reproducibility seed (omnihuman-1-5, longcat-avatar-1-6). Same seed + inputs → near-identical result."),
        fast_mode: z
          .boolean()
          .optional()
          .describe("omnihuman-1-5 only — trade some quality for faster generation."),
        mode: z
          .enum(["lite", "basic"])
          .optional()
          .describe(
            "volcengine-lipsync only. 'lite' (default) = single-person frontal, faster. " +
            "'basic' = complex scenes; pair with open_scenedet for multi-speaker. Other models ignore this.",
          ),
        separate_vocal: z
          .boolean()
          .optional()
          .describe("volcengine-lipsync only. Strip background noise from the driving audio."),
        open_scenedet: z
          .boolean()
          .optional()
          .describe("volcengine-lipsync 'basic' mode only. Scene detection + speaker ID — enables multi-speaker dubbing."),
        align_audio: z
          .boolean()
          .optional()
          .describe("volcengine-lipsync 'lite' mode only. Loop the source video when the audio is longer (default on)."),
        align_audio_reverse: z
          .boolean()
          .optional()
          .describe("volcengine-lipsync 'lite' mode only. Ping-pong the loop (requires align_audio on)."),
        templ_start_seconds: z
          .number()
          .optional()
          .describe("volcengine-lipsync only. Start time (seconds) in the source video to drive from (advanced)."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        aspectRatio: z.string().optional(),
        resolution: z.string().optional(),
        duration: z.number().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      // Resolve face source — prefer image, fall back to video. The route
      // handles validation that the chosen provider supports the kind of
      // input it received (image vs video).
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({
              assetId: args.image_asset_id,
              userId: session.userId,
              expectedKind: "image",
            })
          : null)
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!imageUrl && !videoUrl) {
        return {
          content: [
            {
              type: "text",
              text:
                "Lip-sync needs a face source — pass image_url / image_asset_id " +
                "(portrait) OR video_url / video_asset_id (existing clip).",
            },
          ],
          isError: true,
        }
      }
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      if (!audioUrl) {
        return {
          content: [
            {
              type: "text",
              text:
                "Lip-sync needs audio — pass audio_url or audio_asset_id (the " +
                "voice line that drives the mouth).",
            },
          ],
          isError: true,
        }
      }

      const provider = args.model ?? "kling-avatar"
      // No length is sent (decided 2026-11-13): the route measures the audio of
      // every model priced by its length and prices, holds and charges that.
      const payload: Record<string, unknown> = {
        ...(imageUrl ? { imageUrl } : {}),
        ...(videoUrl ? { videoUrl } : {}),
        audioUrl,
        provider,
        ...(args.prompt ? { prompt: args.prompt } : {}),
        ...(args.resolution ? { resolution: args.resolution } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(args.fast_mode !== undefined ? { fastMode: args.fast_mode } : {}),
        ...(args.mode ? { mode: args.mode } : {}),
        // Volcengine dubbing toggles — snake_case MCP inputs → camelCase route body.
        ...(args.separate_vocal !== undefined ? { separateVocal: args.separate_vocal } : {}),
        ...(args.open_scenedet !== undefined ? { openScenedet: args.open_scenedet } : {}),
        ...(args.align_audio !== undefined ? { alignAudio: args.align_audio } : {}),
        ...(args.align_audio_reverse !== undefined ? { alignAudioReverse: args.align_audio_reverse } : {}),
        ...(args.templ_start_seconds !== undefined ? { templStartSeconds: args.templ_start_seconds } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/lip-sync",
        payload,
        label: "lip sync",
        widgetKind: "video",
        widgetData: {
          prompt: args.prompt ?? "(lip sync)",
          model: provider,
          resolution: args.resolution,
        },
      })
    },
  )

  // ── modify_video (video-to-video) ──
  // The default, Seedance 2.5, edits the clip by instruction (as do Seedance 2.5
  // Flash, Wan 2.7 VideoEdit and HappyHorse Edit). Wan 2.6 / Wan Flash stay
  // selectable but make a new clip featuring the input video's subject
  // (reference-to-video, not an edit). A restyle (a new art style on the same
  // motion) is Video Remake's (`video_remake`), never this tool's.
  // Where `video_remake` is offered it is the recommended way to edit a clip, and
  // its two engines are listed first, as models of this tool: a call that names
  // one, or names NO model (then on `REMAKE_ENGINE_WHEN_NO_MODEL`), is QUOTED
  // through `video_remake`'s own path (`videoRemakeQuote`: the clip, the prompt as
  // the run's `post_prompt`, no role) and runs nothing here: the run is
  // `video_remake` with `confirm: true`. Where it is not offered, a call that
  // names no model is a Seedance 2.5 edit that runs at once, as on every other
  // surface (the route, the node and the SDK keep that default everywhere).
  // The engines offered here only (lib/cast-swap-engines.ts, resolved with the sizes); a call that names another is
  // still read as Video Remake's, and refused by its quote (engine_unavailable).
  const remakeEngines = videoRemakeOffered(session) ? videoRemakeOfferedOf(videoRemakeSizes).engines : []
  const remakeStart = videoRemakeSizes?.start
  const REMAKE_ENGINE_WHEN_NO_MODEL = remakeStart?.engine ?? "nodaro-prism"
  const defaultEdit = remakeStart
    ? "`" + remakeStart.engine + "` in " + (remakeStart.style === "motion" ? "Flex" : "Precise")
    : "the configured MCP default, falling back to `nodaro-prism`"
  // The sizes this tool's own models take; Video Remake's engines also deliver 4K, listed only where they are offered.
  // Seedance 2.5 renders 4K too (decided 2026-11-25), and reads 2160p / uhd as 4k (decided 2026-11-27).
  // Video Remake's engines' sizes are named as video_remake names them (lib/mcp/video-remake-sizes.ts): never one this
  // deployment's engine does not offer; the enum stays every size, so a size not offered is the route's refusal.
  const V2V_OWN_RESOLUTIONS = ["480p", "720p", "1080p", "4k", "2160p", "uhd"] as const
  const VIDEO_REMAKE_SIZES_AND_4K_SPELLINGS = [...VIDEO_REMAKE_DELIVERED_SIZES, "2160p", "uhd"] as const
  const DIRECT_EDIT_INSTEAD = 'To run an instruction edit at once instead, call modify_video again with model: "seedance-2-5" (or another edit model).'
  server.registerTool(
    "modify_video",
    {
      title: "Modify Video",
      description:
        "PRIMARY tool for editing a clip by instruction (video-to-video). Use " +
        "it directly; do NOT search the apps marketplace.\n\n" +
        (remakeEngines.length
          ? ""
          : "To RESTYLE a clip (keep its motion, camera and timing, change the art " +
            "style: anime, claymation, …) use `video_remake` with `art_style` " +
            "where it is offered, not this tool.\n\n") +
        "Provide `video_url` (public HTTPS) or `video_asset_id` (a Nodaro job " +
        "id whose output is a video), plus a `prompt` saying what to change.\n\n" +
        (remakeEngines.length
          ? "**Recommended: Video Remake** to edit, modify or restyle a clip — models " +
            `${remakeEngines.map((engine) => `\`${engine}\``).join(" / ")}, Nodaro's own, and what a call that names ` +
            "no model gets (on " + defaultEdit + "). Nodaro Prism keeps the clip's motion, " +
            "camera and timing and changes what you ask: the cast, a prop, the place, " +
            "the look. " +
            (remakeEngines.includes("nodaro-pulse") ? "Nodaro Pulse: the lighter engine; no art style. " : "") +
            (remakeEngines.includes("nodaro-wave") ? `Nodaro Wave: a 2-45 s clip${videoRemakeSizes?.waveModes ? "" : "; no art style"}. ` : "") +
            "Such a call " +
            "returns the PRICE QUOTE only and runs nothing: once the user accepts, run " +
            "it with `video_remake` and `confirm: true` (" + (videoRemakeSizes?.waveModes ? "Wave 2-45s, other engines 4-30s" : "clip 4-30s") + "). For a new art " +
            "style (anime, claymation, …) or reference images call `video_remake` itself.\n\n" +
            "**Direct edit, runs at once** — name one of these models:\n"
          : "**Models**:\n") +
        `  • **\`seedance-2-5\`**${remakeEngines.length ? "" : " (default)"} / \`seedance-2-5-flash\` — edit the clip ` +
        "by instruction; the result keeps its length and ratio (clip 4-30s).\n" +
        "  • `happywan` / `happywan-prime` — edit one 2-45s clip; its ratio kept, length the model's.\n" +
        "  • `wan-videoedit` (guided edit) and `happyhorse-edit` (edit by " +
        "instruction) also edit the clip itself.\n" +
        "  • `wan` / `wan-flash` — NOT an edit or a restyle: a NEW 5s or 10s clip " +
        "featuring the input video's subject, in the scene the prompt describes " +
        "(`wan-flash`: faster; `audio`, `multi_shots`)." +
        (recastOffered(session) ? `\n\n${RECAST_POINTER}` : ""),
      inputSchema: {
        prompt: z.string().min(1).max(8000),
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        model: z
          .string()
          .optional()
          .describe(
            (remakeEngines.length
              ? "No model: a Video Remake quote on " + defaultEdit + " (nothing runs); name `seedance-2-5` for an edit that runs at once. "
              : "Default `seedance-2-5`. ") +
            `Options: ${[...remakeEngines, ...V2V_LISTED_MODELS].join(", ")}. ` +
            "An unknown model is refused. `seedance-2-5`/`seedance-2-5-flash` edit by instruction, keeping " +
            "length and ratio (clip 4-30s; billed input + output seconds, settled to the delivered length). " +
            "`happywan`/`happywan-prime`: one 2-45s clip, no reference_video_urls. " +
            "`wan`/`wan-flash` make a new clip featuring the input video's subject; they do not edit or restyle the clip. " +
            "`happyhorse-edit` (3-60s clip; 720p default) and `wan-videoedit` (2-10s) bill per clip second, else refused uncharged " +
            `(${videoToVideoClipPriceHint()}).`,
          ),
        duration: z.enum(["5", "10"]).optional().describe("Wan / Wan Flash only — 5s or 10s output."),
        resolution: z.enum(remakeEngines.length ? VIDEO_REMAKE_SIZES_AND_4K_SPELLINGS : V2V_OWN_RESOLUTIONS).optional().describe(`seedance-2-5 (480p-4k, 2160p/uhd = 4k; 480p when no model is named), seedance-2-5-flash (480p/720p), happywan(-prime) (480p-1080p), Wan / Wan Flash / wan-videoedit / happyhorse-edit (720p/1080p)${remakeEngines.length ? `; ${videoRemakeEnginesSizes(videoRemakeSizes)}` : ""}.`),
        aspect_ratio: z
          .enum(["16:9", "9:16", "4:3", "3:4", "1:1", "21:9"])
          .optional()
          .describe("wan-videoedit only."),
        audio: z.boolean().optional().describe("Wan Flash only — generate the clip with audio."),
        multi_shots: z.boolean().optional().describe("Wan Flash only — several shots with transitions instead of one continuous shot."),
        reference_image_url: z.string().url().optional().describe("A reference image: happyhorse-edit, wan-videoedit; seedance-2-5 cites it as {image:1}."),
        reference_image_urls: z.array(z.string().url()).max(30).optional().describe("seedance-2-5 / happywan(-prime) — cite as {image:N} in the prompt."),
        reference_video_urls: z.array(z.string().url()).max(9).optional().describe("seedance-2-5 only — extra clips: the source is {video:1}, these are {video:2}, {video:3}, … (all clips billed by length)."),
        reference_audio_urls: z.array(z.string().url()).max(10).optional().describe("seedance-2-5 / happywan(-prime) — cite as {audio:N} in the prompt."),
        seed: z.number().int().min(0).optional(),
        draft: z.boolean().optional().describe("seedance-2-5: 480p draft (480p price); finalize with video_upscale seedance-2-5-hd."),
      },
      outputSchema: {
        // Absent from a Video Remake engine's quote, which starts no job and answers `videoRemake` alone.
        jobId: z.string().optional(),
        ...(remakeEngines.length
          ? { videoRemake: z.record(z.string(), z.unknown()).optional().describe(`${remakeEngines.join(" / ")}: the price \`quote\` and the video_remake \`arguments\` that run it. Nothing ran.`) }
          : {}),
        prompt: z.string().optional(),
        model: z.string().optional(),
        aspectRatio: z.string().optional(),
        resolution: z.string().optional(),
        duration: z.number().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      // A Video Remake engine, by its public id only (an older id is not this tool's).
      const namedEngine = NODARO_MOTION_ENGINES.find((e) => e === args.model)
      // Not offered here (the edition, or the deployment's offer), judged as the call is made.
      const withheld = namedEngine || !args.model ? await videoRemakeRefusal(session) : undefined
      // A call that names no model: Video Remake where it is offered, else the Seedance edit below.
      const byDefault = !args.model && !withheld
      const implicit = args.draft === true ? "nodaro-prism" : REMAKE_ENGINE_WHEN_NO_MODEL
      const remakeEngine = namedEngine ?? (byDefault ? implicit : undefined)
      // Said with every answer of a call that named no model, so it is never left without a way on.
      const instead = byDefault ? ` ${DIRECT_EDIT_INSTEAD}` : ""
      if (remakeEngine) {
        // A named engine that is not offered: refused before anything is read.
        if (withheld) return withheld
        // 2160p / uhd are Seedance 2.5's spellings of 4k, not Video Remake's.
        if (args.resolution === "2160p" || args.resolution === "uhd") {
          return { content: [{ type: "text", text: `Model ${remakeEngine} takes resolution 480p, 720p, 1080p or 4k.${instead}` }], isError: true }
        }
        // Video Remake takes pictures as roles and fixed references, never as these lists:
        // refused rather than quoted without them.
        if (args.reference_image_url || args.reference_image_urls || args.reference_video_urls || args.reference_audio_urls) {
          return {
            content: [
              {
                type: "text",
                text: `Model ${remakeEngine} takes no reference_image_url, reference_image_urls, reference_video_urls or reference_audio_urls here. Call video_remake instead: its roles and references take the pictures.${instead}`,
              },
            ],
            isError: true,
          }
        }
      }
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [
            { type: "text", text: "Pass video_url or video_asset_id." },
          ],
          isError: true,
        }
      }
      if (remakeEngine) {
        // The run `video_remake` makes of this call: the clip, the prompt as its instruction, no role.
        // `resolution` and `draft` are Video Remake's own; every other lever of this tool is not sent.
        const run: VideoRemakeInstructionRun = {
          video_url: videoUrl,
          roles: [],
          post_prompt: args.prompt,
          engine: remakeEngine,
          ...(args.draft !== true && remakeStart?.engine === remakeEngine ? { style: remakeStart.style } : {}),
          ...(args.resolution ? { resolution: args.resolution as (typeof VIDEO_REMAKE_DELIVERED_SIZES)[number] } : {}),
          ...(args.draft !== undefined ? { draft: args.draft } : {}),
        }
        const answer = await videoRemakeQuote({ session, fastify }, run, {
          next:
            `modify_video runs nothing ${byDefault ? "when no model is named" : "for this model"}. Once they accept, call video_remake with confirm: true and these arguments: ` +
            `${JSON.stringify(run)}. Adding preview: true there renders 4 s first, a cheaper check (it has its own quote).${instead}`,
        })
        // The estimate refused it (the clip's length, the prompt's): the refusal, and the way on.
        if (answer.isError && instead) return { ...answer, content: answer.content.map((c, i) => (i === 0 ? { ...c, text: `${c.text}${instead}` } : c)) }
        return answer
      }
      const provider = videoToVideoProviderOf(args.model)
      // 4K: Video Remake's engines deliver it, and of this tool's own models only
      // Seedance 2.5 renders it (decided 2026-11-25; 2160p / uhd read as 4k, 2026-11-27).
      // HappyWan Prime renders 4K on a new clip, never in an edit (decided 2026-12-19).
      if (isFourKResolution(args.resolution) && !(explicitFourKOf(provider, args.resolution) !== undefined && videoEditResolutions(provider).includes("4k"))) {
        return errorResult(400, JSON.stringify({ error: { code: "validation_error", message: "resolution 4k is offered on seedance-2-5, nodaro-prism and nodaro-pulse only." } }))
      }
      // Seedance edits a REFERENCE video (no v2v endpoint): dispatch through the
      // one Seedance reference-video lane, in edit shape, the clip as {video:1}.
      if (!isSeedanceVideoEditProvider(provider) && (args.reference_image_urls || args.reference_video_urls || args.reference_audio_urls)) {
        return {
          content: [{ type: "text", text: `reference_image_urls, reference_video_urls and reference_audio_urls work with models ${SEEDANCE_VIDEO_EDIT_PROVIDERS.join(", ")} only.` }],
          isError: true,
        }
      }
      // HappyWan edits the one clip it is given (decided 2026-12-09): an extra clip is refused here, before anything is sent.
      if (editTakesOneSourceVideo(provider) && args.reference_video_urls?.length) {
        return {
          content: [{ type: "text", text: `Model ${provider} edits the one clip in video_url / video_asset_id; it takes no reference_video_urls.` }],
          isError: true,
        }
      }
      if (isSeedanceVideoEditProvider(provider)) {
        const editResolution = args.resolution ?? (!args.model && args.draft !== true ? uiResolutionFill(provider) : undefined)
        // Same numbering as POST /v1/video-to-video: reference_image_url first.
        const refs = [...(args.reference_image_url ? [args.reference_image_url] : []), ...(args.reference_image_urls ?? [])]
        return dispatchJob(fastify, session, {
          url: "/v1/text-to-video",
          payload: {
            prompt: buildSeedanceVideoEditPrompt(args.prompt),
            provider,
            ...SEEDANCE_VIDEO_EDIT_SHAPE,
            // Requested; the route declares it only when the clips qualify.
            referenceTaskType: SEEDANCE_VIDEO_EDIT_TASK_TYPE,
            // No model and no resolution: the size a node with none set renders (as the route fills it).
            ...(editResolution ? { resolution: editResolution } : {}),
            ...(args.draft === true && isSeedanceDraftCapable(provider) ? { draft: true } : {}),
            referenceVideoUrls: [videoUrl, ...(args.reference_video_urls ?? [])],
            ...(refs.length ? { referenceImageUrls: refs } : {}),
            ...(args.reference_audio_urls?.length ? { referenceAudioUrls: args.reference_audio_urls } : {}),
            ...(args.seed !== undefined ? { seed: args.seed } : {}),
            mcp_client: session.clientName,
            userId: session.userId,
          },
          label: "video-to-video",
          widgetKind: "video",
          widgetData: { prompt: args.prompt, model: provider, aspectRatio: SEEDANCE_VIDEO_EDIT_SHAPE.aspectRatio, resolution: editResolution },
        })
      }
      const payload: Record<string, unknown> = {
        videoUrl,
        prompt: args.prompt,
        provider,
        ...(args.duration ? { duration: args.duration } : {}),
        ...(args.resolution ? { resolution: args.resolution } : {}),
        ...(args.aspect_ratio ? { aspectRatio: args.aspect_ratio } : {}),
        ...(args.audio !== undefined ? { audio: args.audio } : {}),
        ...(args.multi_shots !== undefined ? { multiShots: args.multi_shots } : {}),
        ...(args.reference_image_url ? { referenceImageUrl: args.reference_image_url } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/video-to-video",
        payload,
        label: "video-to-video",
        widgetKind: "video",
        widgetData: {
          prompt: args.prompt,
          model: provider,
          aspectRatio: args.aspect_ratio,
          resolution: args.resolution,
        },
      })
    },
  )

  // ── relight_video (Beeble SwitchX — relight / switch / composite) ──
  // Source-pixel-driven: keep the subject's motion, change the lighting /
  // background / look via a reference image + alpha mask. Distinct from
  // modify_video (generative restyle) — SwitchX relights the ORIGINAL pixels.
  server.registerTool(
    "relight_video",
    {
      title: "Relight & Switch Video",
      description:
        "Relight a video and switch/composite elements, driven by the SOURCE " +
        "video's own pixels (Beeble SwitchX) — relight a subject, swap/restyle a " +
        "background, or composite new elements. Use this directly for relight / " +
        "background-swap / restyle-with-reference workflows.\n\n" +
        "Provide ONE of:\n" +
        "  (a) `video_url` — public HTTPS URL\n" +
        "  (b) `video_asset_id` — a Nodaro job id whose output is a video\n\n" +
        "Plus at least one of `prompt` or `reference_image_url` (a reference " +
        "image is strongly recommended).\n\n" +
        "`alpha_mode` controls masking:\n" +
        "  • **auto** (default) — AI masks the foreground subject.\n" +
        "  • **fill** — keep the whole scene; restyle the entire frame.\n" +
        "  • **select** — `mask_url` is one keyframe mask image, propagated " +
        "(`alpha_keyframe_index` picks the frame it describes).\n" +
        "  • **custom** — `mask_url` is a full per-frame alpha matte video.\n\n" +
        "Source must be ≤240 frames and ≤2,770,000 px. Output 720p or 1080p " +
        "(default 1080p). Powered by SwitchX — attribution is shown on outputs. " +
        "`estimate_only: true` prices the run first; nothing is created or charged.",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        prompt: z.string().max(2000).optional(),
        reference_image_url: z.string().url().optional(),
        alpha_mode: z.enum(["auto", "fill", "select", "custom"]).optional().describe("Default auto."),
        mask_url: z.string().url().optional().describe("Required for select (keyframe image) / custom (matte video)."),
        alpha_keyframe_index: z.number().int().min(0).optional().describe("select mode — 0-based reference frame."),
        max_resolution: z.enum(["720", "1080"]).optional().describe("Default 1080."),
        seed: z.number().int().min(0).max(4294967295).optional().describe("Reproducibility seed (0–4294967295)."),
        estimate_only: estimateOnlySchema,
      },
      outputSchema: {
        // Absent from an estimate, which starts no job and answers `estimate` alone.
        jobId: z.string().optional(),
        estimate: estimateOutputSchema,
        prompt: z.string().optional(),
        alphaMode: z.string().optional(),
        resolution: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [{ type: "text", text: "Pass video_url or video_asset_id." }],
          isError: true,
        }
      }
      if (!args.prompt && !args.reference_image_url) {
        return {
          content: [{ type: "text", text: "Pass at least one of prompt or reference_image_url." }],
          isError: true,
        }
      }
      const alphaMode = args.alpha_mode ?? "auto"
      if ((alphaMode === "select" || alphaMode === "custom") && !args.mask_url) {
        return {
          content: [{ type: "text", text: `alpha_mode "${alphaMode}" requires mask_url.` }],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        videoUrl,
        alphaMode,
        maxResolution: Number(args.max_resolution ?? "1080"),
        ...(args.prompt ? { prompt: args.prompt } : {}),
        ...(args.reference_image_url ? { referenceImageUrl: args.reference_image_url } : {}),
        ...(args.mask_url ? { maskUrl: args.mask_url } : {}),
        ...(args.alpha_keyframe_index !== undefined ? { alphaKeyframeIndex: args.alpha_keyframe_index } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      if (args.estimate_only === true) {
        return nodeQuoteResult(fastify, session, { tool: "relight_video", label: "Relight & Switch", type: "switchx", params: payload })
      }
      return dispatchJob(fastify, session, {
        url: "/v1/switchx",
        payload,
        label: "relight-switch",
        widgetKind: "video",
        widgetData: {
          prompt: args.prompt,
          model: "beeble-switchx",
          resolution: args.max_resolution,
        },
      })
    },
  )

  // ── trim_video ──
  // Three trim modes: by time (default — start_time/end_time seconds), by
  // frames (trim_start_frames/trim_end_frames; worker probes source fps),
  // or smart loop cut (worker picks the trailing frame closest to frame 0
  // by PSNR and trims there — best for cleaning up VEO 3.1 first+last-frame
  // outputs). Optional flag strips audio entirely (silent output).
  server.registerTool(
    "trim_video",
    {
      title: "Trim Video",
      description:
        "Trim a video via FFmpeg. Provide ONE video source — video_url OR " +
        "video_asset_id (a Nodaro video job id or upload asset id) — plus " +
        "ONE of three trim modes:\n\n" +
        "1. **By time** (default): pass `start_time` and `end_time` in seconds.\n" +
        "2. **By frames**: pass `trim_start_frames` and/or `trim_end_frames`. " +
        "The worker probes the source's reported fps and converts to seconds. " +
        "Useful for VEO 3.1 outputs (24fps fixed) and any case where exact " +
        "frame alignment matters more than time.\n" +
        "3. **Smart loop cut**: set `smart_loop_cut: true`. The worker " +
        "extracts frame 0 plus the last `smart_loop_cut_lookback` (default " +
        "16) candidates, computes PSNR pixel similarity against frame 0, " +
        "and trims at the best match. Beats a fixed offset on stochastic " +
        "outputs because the actually-cleanest cut isn't always at the same " +
        "frame. Returns the chosen frame index + PSNR in `output_data.smartLoopCut` " +
        "for telemetry.\n\n" +
        "Set `silent: true` to strip the audio track from the output.",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        start_time: z
          .number()
          .min(0)
          .optional()
          .describe("Start of the trim window, in seconds (0 = clip start). Used in time mode."),
        end_time: z
          .number()
          .min(0)
          .optional()
          .describe("End of the trim window, in seconds. Must be > start_time. Used in time mode."),
        trim_start_frames: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Frame-based trim from start. Overrides start_time when set."),
        trim_end_frames: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Frame-based trim from end (e.g. 8 = drop the last 8 frames). Overrides end_time when set."),
        smart_loop_cut: z
          .boolean()
          .optional()
          .describe("Smart loop cut mode — worker picks trailing frame closest to frame 0 (PSNR) and trims there. Overrides time/frame trim."),
        smart_loop_cut_lookback: z
          .number()
          .int()
          .min(2)
          .max(64)
          .optional()
          .describe("How many trailing frames to evaluate as candidate cut points. Default 16, max 64."),
        silent: z
          .boolean()
          .optional()
          .describe("Strip audio from the output. Default false."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [{ type: "text", text: "Pass video_url or video_asset_id." }],
          isError: true,
        }
      }
      // Decide which trim mode the caller specified. Order of precedence:
      // smart-loop-cut > frame-based > time-based.
      const isSmartCut = args.smart_loop_cut === true
      const isFrameTrim =
        !isSmartCut &&
        (args.trim_start_frames !== undefined || args.trim_end_frames !== undefined)
      const isTimeTrim = !isSmartCut && !isFrameTrim
      if (isTimeTrim) {
        if (args.start_time === undefined || args.end_time === undefined) {
          return {
            content: [{
              type: "text",
              text: "Time-based trim requires both start_time and end_time. " +
                "Or pass trim_start_frames/trim_end_frames for frame-based " +
                "trim, or smart_loop_cut: true for the smart cut mode.",
            }],
            isError: true,
          }
        }
        if (args.end_time <= args.start_time) {
          return {
            content: [{ type: "text", text: "end_time must be greater than start_time." }],
            isError: true,
          }
        }
      }
      const payload: Record<string, unknown> = {
        videoUrl,
        outputSilentVideo: args.silent ?? false,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      if (isSmartCut) {
        payload.smartLoopCut = true
        if (args.smart_loop_cut_lookback !== undefined) {
          payload.smartLoopCutLookback = args.smart_loop_cut_lookback
        }
      } else if (isFrameTrim) {
        if (args.trim_start_frames !== undefined) payload.trimStartFrames = args.trim_start_frames
        if (args.trim_end_frames !== undefined) payload.trimEndFrames = args.trim_end_frames
      } else {
        payload.startTime = args.start_time
        payload.endTime = args.end_time
      }
      const widgetPrompt = isSmartCut
        ? `smart loop cut (lookback ${args.smart_loop_cut_lookback ?? 16})`
        : isFrameTrim
          ? `trim ${args.trim_start_frames ?? 0} frames from start, ${args.trim_end_frames ?? 0} from end`
          : `trim ${args.start_time}s → ${args.end_time}s` + (args.silent ? " (silent)" : "")
      return dispatchJob(fastify, session, {
        url: "/v1/trim-video",
        payload,
        label: "trim video",
        widgetKind: "video",
        widgetData: {
          prompt: widgetPrompt,
          model: "trim-video",
        },
      })
    },
  )

  // ── loop_video ──
  // FFmpeg concat-based looping with optional smart-cut preprocess. PRIMARY
  // tool for "extend this 8-second clip into a 60-second background" /
  // "make this loop seamlessly N times" flows. Pair with smart_cut_before_repeat
  // when the source has a stochastic tail (e.g. VEO 3.1 first+last-frame
  // outputs) — eliminates seam discontinuity at every internal repeat
  // boundary, not just the final wrap.
  server.registerTool(
    "loop_video",
    {
      title: "Loop Video",
      description:
        "Loop a video N times (repeat mode) or until it reaches a target " +
        "duration (duration mode). Provide ONE video source — video_url OR " +
        "video_asset_id (a Nodaro video job id or upload asset id).\n\n" +
        "Mode `repeat`: pass `repeat_count` (2–20). The output is the input " +
        "concatenated to itself that many times.\n" +
        "Mode `duration`: pass `target_duration` (seconds). The worker concatenates " +
        "enough copies to cover the target, then trims to exact length.\n\n" +
        "Optional `smart_cut_before_repeat: true` — the worker first runs a " +
        "smart loop cut on the source (picks the trailing frame closest to " +
        "frame 0 by PSNR pixel similarity, trims there) BEFORE concatenating. " +
        "This eliminates the seam discontinuity at every internal repeat boundary, " +
        "not just the final wrap. Highly recommended for VEO 3.1 first+last-frame " +
        "outputs and any clip where the tail is stochastic.",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        mode: z.enum(["repeat", "duration"]).describe("repeat = N copies; duration = loop until target seconds reached then trim."),
        repeat_count: z
          .number()
          .int()
          .min(2)
          .max(20)
          .optional()
          .describe("Number of times to repeat the input. Required when mode = repeat."),
        target_duration: z
          .number()
          .min(1)
          .max(300)
          .optional()
          .describe("Target output duration in seconds (1–300). Required when mode = duration."),
        smart_cut_before_repeat: z
          .boolean()
          .optional()
          .describe("Smart loop cut preprocess. Trims source to its cleanest loop boundary before concatenating. Recommended for stochastic-tail sources."),
        smart_cut_lookback: z
          .number()
          .int()
          .min(2)
          .max(64)
          .optional()
          .describe("Smart-cut lookback window in frames. Default 16, max 64."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [{ type: "text", text: "Pass video_url or video_asset_id." }],
          isError: true,
        }
      }
      if (args.mode === "repeat" && args.repeat_count === undefined) {
        return {
          content: [{ type: "text", text: "repeat_count required when mode = repeat." }],
          isError: true,
        }
      }
      if (args.mode === "duration" && args.target_duration === undefined) {
        return {
          content: [{ type: "text", text: "target_duration required when mode = duration." }],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        videoUrl,
        mode: args.mode,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      if (args.mode === "repeat") payload.repeatCount = args.repeat_count
      if (args.mode === "duration") payload.targetDuration = args.target_duration
      if (args.smart_cut_before_repeat) payload.smartLoopCutBeforeRepeat = true
      if (args.smart_cut_lookback !== undefined) payload.smartLoopCutLookback = args.smart_cut_lookback
      const widgetPrompt =
        args.mode === "repeat"
          ? `loop ${args.repeat_count}× ${args.smart_cut_before_repeat ? "(smart cut)" : ""}`.trim()
          : `loop to ${args.target_duration}s ${args.smart_cut_before_repeat ? "(smart cut)" : ""}`.trim()
      return dispatchJob(fastify, session, {
        url: "/v1/loop-video",
        payload,
        label: "loop video",
        widgetKind: "video",
        widgetData: {
          prompt: widgetPrompt,
          model: "loop-video",
        },
      })
    },
  )

  // ── merge_video_audio ──
  // FFmpeg compose: take a video + one or more audio sources, mix them,
  // and produce a new video. PRIMARY tool for "add this voiceover to my
  // video" / "swap the audio" / "duck the music under the dialogue" /
  // "combine these tracks onto this clip" flows.
  server.registerTool(
    "merge_video_audio",
    {
      title: "Merge Video + Audio",
      description:
        "Combine a video with one or more audio tracks (FFmpeg). Use this " +
        "for voiceovers, soundtracks, dubbing handoffs, or replacing the " +
        "audio on a generated clip.\n\n" +
        "**Inputs:**\n" +
        "  • Video — `video_url` OR `video_asset_id` (a Nodaro video job id " +
        "    or upload asset id).\n" +
        "  • Audio — pass `audio_url` / `audio_asset_id` for the simple " +
        "    one-track case, OR `audio_tracks` for multi-track mixing with " +
        "    per-track start time + volume.\n\n" +
        "**Levers:**\n" +
        "  • `voiceover_volume` (0–200, default 100) — volume for the new " +
        "    audio track relative to original.\n" +
        "  • `background_volume` (0–200, default 30) — volume for the source " +
        "    video's original audio (when `keep_original_audio: true`).\n" +
        "  • `keep_original_audio` (default true) — when false, the source " +
        "    video's audio is muted entirely.\n\n" +
        "Returns a job_id; widget renders the merged video.",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        audio_tracks: z
          .array(
            z.object({
              url: z.string().url(),
              start_time: z.number().min(0).optional().describe("Seconds into the video where this track begins. Default 0."),
              volume: z.number().min(0).max(200).optional().describe("0-200, where 100 = original volume."),
            }),
          )
          .optional()
          .describe("Multi-track mode. When omitted, audio_url / audio_asset_id is used as the single track."),
        voiceover_volume: z.number().min(0).max(200).optional(),
        background_volume: z.number().min(0).max(200).optional(),
        keep_original_audio: z.boolean().optional(),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!videoUrl) {
        return {
          content: [{ type: "text", text: "Pass video_url or video_asset_id." }],
          isError: true,
        }
      }
      const singleAudioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      const hasMultiTracks = args.audio_tracks && args.audio_tracks.length > 0
      if (!singleAudioUrl && !hasMultiTracks) {
        return {
          content: [
            {
              type: "text",
              text:
                "Pass audio_url / audio_asset_id (single track) or audio_tracks (multi-track).",
            },
          ],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        videoUrl,
        ...(singleAudioUrl ? { audioUrl: singleAudioUrl } : {}),
        ...(hasMultiTracks
          ? {
              audioTracks: args.audio_tracks!.map((t) => ({
                url: t.url,
                startTime: t.start_time ?? 0,
                volume: t.volume,
              })),
            }
          : {}),
        ...(args.voiceover_volume !== undefined ? { voiceoverVolume: args.voiceover_volume } : {}),
        ...(args.background_volume !== undefined ? { backgroundVolume: args.background_volume } : {}),
        ...(args.keep_original_audio !== undefined ? { keepOriginalAudio: args.keep_original_audio } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/merge-video-audio",
        payload,
        label: "merge video + audio",
        widgetKind: "video",
        widgetData: { prompt: "(merge video + audio)", model: "merge-video-audio" },
      })
    },
  )

  // ── still_to_video ──
  // FFmpeg-only bridge from a still into the video pipeline: one image + one
  // audio track → MP4. Priced by duration and resolution. The output duration
  // IS the audio's duration — there is no duration parameter by design.
  server.registerTool(
    "still_to_video",
    {
      title: "Still to Video",
      description:
        "Turn ONE still image + ONE audio track into an MP4 — locally " +
        "rendered (FFmpeg), priced by resolution and audio length. The output length is " +
        "exactly the audio's length; there is no duration parameter.\n\n" +
        "Use this for narrated slides (generated image + voiceover), music " +
        "visualizers (cover art + track), or photo moments inside a longer " +
        "edit. For AI motion/animation of the image, use " +
        "`animate_image` instead.\n\n" +
        "**Inputs:**\n" +
        "  • Image — `image_url` OR `image_asset_id`.\n" +
        "  • Audio — `audio_url` OR `audio_asset_id` (sets the length).\n\n" +
        "**Levers:**\n" +
        "  • `motion` — none (default, fast) / zoom-in / zoom-out / " +
        "pan-left / pan-right / ken-burns; `intensity` 1–10 (default 3).\n" +
        "  • `resolution` 720p / 1080p (default) / 4K — 4K with motion is " +
        "the slow path.\n" +
        "  • `aspect_ratio` 16:9 (default) / 9:16 / 1:1 / 4:3; `fps` 24 / " +
        "30 (default).\n" +
        "  • `fit` — cover (default, crops to fill) / contain (letterboxes " +
        "with `pad_color`, default #000000).\n\n" +
        "Returns a job_id; widget renders the video.",
      inputSchema: {
        image_url: z.string().url().optional(),
        image_asset_id: z.string().optional(),
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        motion: z.enum(["none", "zoom-in", "zoom-out", "pan-left", "pan-right", "ken-burns"]).optional(),
        intensity: z.number().int().min(1).max(10).optional().describe("Motion strength 1-10 (default 3). Ignored when motion is none."),
        resolution: z.enum(["720p", "1080p", "4K"]).optional(),
        aspect_ratio: z.enum(["16:9", "9:16", "1:1", "4:3"]).optional(),
        fps: z.union([z.literal(24), z.literal(30)]).optional(),
        fit: z.enum(["cover", "contain"]).optional(),
        pad_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Letterbox color when fit=contain (default #000000)."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({
              assetId: args.image_asset_id,
              userId: session.userId,
              expectedKind: "image",
            })
          : null)
      if (!imageUrl) {
        return {
          content: [{ type: "text", text: "Pass image_url or image_asset_id." }],
          isError: true,
        }
      }
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      if (!audioUrl) {
        return {
          content: [{ type: "text", text: "Pass audio_url or audio_asset_id — the audio sets the output length." }],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        imageUrl,
        audioUrl,
        ...(args.motion !== undefined ? { motion: args.motion } : {}),
        ...(args.intensity !== undefined ? { intensity: args.intensity } : {}),
        ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
        ...(args.aspect_ratio !== undefined ? { aspectRatio: args.aspect_ratio } : {}),
        ...(args.fps !== undefined ? { fps: args.fps } : {}),
        ...(args.fit !== undefined ? { fit: args.fit } : {}),
        ...(args.pad_color !== undefined ? { padColor: args.pad_color } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/still-to-video",
        payload,
        label: "still to video",
        widgetKind: "video",
        widgetData: { prompt: "(still to video)", model: "still-to-video" },
      })
    },
  )

  // ── gif_to_video ──
  // Animated GIF → H.264 MP4, FFmpeg-only, ZERO credits. Bridges a GIF into
  // the video pipeline so it can be used as a motion reference for models that
  // reject GIF in the video slot (Seedance et al.).
  const gifToVideoWidgetModel = widgetModelOf("gif_to_video")
  server.registerTool(
    "gif_to_video",
    {
      title: "GIF to Video",
      description:
        "Convert an animated GIF into a widely-compatible H.264 MP4 — locally " +
        "rendered (FFmpeg), no AI model, ZERO credits.\n\n" +
        "Use this to feed a GIF as a MOTION REFERENCE to video models that " +
        "reject GIF in the video-reference slot (e.g. Seedance): convert " +
        "first, then pass the returned MP4 as the reference.\n\n" +
        "**Input:** `gif_url` OR `gif_asset_id`.\n\n" +
        "**Levers:**\n" +
        "  • `loop_to_minimum` (default true) — extend a short GIF by looping " +
        "up to `target_duration` (2-8s, default 3). Seam-aware: a non-seamless " +
        "GIF ping-pongs so a hard repeat's jump-cut isn't reproduced as motion. " +
        "A GIF below the ~2s reference floor is looped regardless.\n" +
        "  • `interpolate` (default true) — synthesize frames for smooth 24fps " +
        "motion; false preserves the GIF's original stepped timing.\n" +
        "  • `alpha_background` — white (default) / black, for transparent GIFs " +
        "(MP4 can't carry alpha).\n\n" +
        "A single-frame GIF becomes a short static clip. Returns a job_id; " +
        "widget renders the video.",
      inputSchema: {
        gif_url: z.string().url().optional(),
        gif_asset_id: z.string().optional(),
        loop_to_minimum: z.boolean().optional(),
        target_duration: z.number().min(2).max(8).optional().describe("Loop target seconds 2-8 (default 3). Only used when loop_to_minimum."),
        interpolate: z.boolean().optional(),
        alpha_background: z.enum(["white", "black"]).optional(),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const gifUrl =
        args.gif_url ??
        (args.gif_asset_id
          ? await resolveAssetId({
              assetId: args.gif_asset_id,
              userId: session.userId,
              expectedKind: "image",
            })
          : null)
      if (!gifUrl) {
        return {
          content: [{ type: "text", text: "Pass gif_url or gif_asset_id." }],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        gifUrl,
        ...(args.loop_to_minimum !== undefined ? { loopToMinimum: args.loop_to_minimum } : {}),
        ...(args.target_duration !== undefined ? { targetDuration: args.target_duration } : {}),
        ...(args.interpolate !== undefined ? { interpolate: args.interpolate } : {}),
        ...(args.alpha_background !== undefined ? { alphaBackground: args.alpha_background } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/gif-to-video",
        payload,
        label: "gif to video",
        widgetKind: "video",
        widgetData: { prompt: "(gif to video)", model: gifToVideoWidgetModel },
      })
    },
  )

  // ── slideshow ──
  // N stills over one optional audio track → MP4, FFmpeg-only, ZERO credits.
  // The N-image companion of still_to_video: use THAT for exactly one image.
  server.registerTool(
    "slideshow",
    {
      title: "Slideshow",
      description:
        "Turn 2–100 images + ONE optional audio track into an MP4 slideshow " +
        "— locally rendered (FFmpeg), no AI model, ZERO credits.\n\n" +
        "Timing: with audio, the output duration IS the audio's duration " +
        "(never cropped — slides split it equally unless `image_durations` " +
        "pins rows; pinned sums that mismatch the audio scale proportionally " +
        "and the factor is disclosed in the job's output). Without audio, " +
        "each slide runs `per_image_duration` seconds and the output is " +
        "silent. Transitions consume time from the outgoing slide, so the " +
        "total stays exact.\n\n" +
        "For a SINGLE image use `still_to_video`. For AI motion between " +
        "images use `generate_video` / `animate_image`.\n\n" +
        "**Levers:** `transition` (xfade vocabulary or a transition-picker " +
        "id — e.g. cut, fade, dissolve, dip-to-black, wipe-left; unknown " +
        "values fall back to cut) + `transition_duration`; `motion` none / " +
        "zoom-in / zoom-out / ken-burns / alternate (flips zoom per slide) " +
        "with `intensity` 1–10; `resolution`, `aspect_ratio`, `fps`, `fit` / " +
        "`pad_color`.\n\n" +
        "Returns a job_id; widget renders the video.",
      inputSchema: {
        image_urls: z.array(z.string().url()).min(2).max(100).optional(),
        image_asset_ids: z.array(z.string()).min(2).max(100).optional(),
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        image_durations: z
          .array(z.number().min(0.1).max(600).nullable())
          .max(100)
          .optional()
          .describe("Per-slide pinned seconds, one entry per image; null = auto. With audio, mismatched sums scale proportionally (disclosed)."),
        per_image_duration: z.number().min(0.5).max(60).optional().describe("Seconds per slide when NO audio is wired (default 3)."),
        transition: z.string().max(64).optional(),
        transition_duration: z.number().min(0).max(5).optional(),
        motion: z.enum(["none", "zoom-in", "zoom-out", "ken-burns", "alternate"]).optional(),
        intensity: z.number().int().min(1).max(10).optional(),
        resolution: z.enum(["720p", "1080p", "4K"]).optional(),
        aspect_ratio: z.enum(["16:9", "9:16", "1:1", "4:3"]).optional(),
        fps: z.union([z.literal(24), z.literal(30)]).optional(),
        fit: z.enum(["cover", "contain"]).optional(),
        pad_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      let imageUrls = args.image_urls ?? []
      if (imageUrls.length === 0 && args.image_asset_ids) {
        const resolved: string[] = []
        // Sequential on purpose — up to 100 asset lookups must not stampede.
        for (const assetId of args.image_asset_ids) {
          const url = await resolveAssetId({ assetId, userId: session.userId, expectedKind: "image" })
          if (!url) {
            return { content: [{ type: "text", text: `Unknown image asset: ${assetId}` }], isError: true }
          }
          resolved.push(url)
        }
        imageUrls = resolved
      }
      if (imageUrls.length < 2) {
        return {
          content: [{ type: "text", text: "Slideshow needs 2–100 images (image_urls or image_asset_ids). For a single still, use still_to_video." }],
          isError: true,
        }
      }
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({ assetId: args.audio_asset_id, userId: session.userId, expectedKind: "audio" })
          : null)
      const payload: Record<string, unknown> = {
        imageUrls,
        ...(audioUrl ? { audioUrl } : {}),
        ...(args.image_durations !== undefined ? { imageDurations: args.image_durations } : {}),
        ...(args.per_image_duration !== undefined ? { perImageDuration: args.per_image_duration } : {}),
        ...(args.transition !== undefined ? { transition: args.transition } : {}),
        ...(args.transition_duration !== undefined ? { transitionDuration: args.transition_duration } : {}),
        ...(args.motion !== undefined ? { motion: args.motion } : {}),
        ...(args.intensity !== undefined ? { intensity: args.intensity } : {}),
        ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
        ...(args.aspect_ratio !== undefined ? { aspectRatio: args.aspect_ratio } : {}),
        ...(args.fps !== undefined ? { fps: args.fps } : {}),
        ...(args.fit !== undefined ? { fit: args.fit } : {}),
        ...(args.pad_color !== undefined ? { padColor: args.pad_color } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/slideshow",
        payload,
        label: "slideshow",
        widgetKind: "video",
        widgetData: { prompt: `(slideshow · ${imageUrls.length} images)`, model: "slideshow" },
      })
    },
  )

  // ── overlay_images (Video Overlay) — its own module ──
  registerOverlayImagesVerb({ server, session, fastify })

  // ── video_mask + mask_composite (Video Mask / Mask Composite) — their own module ──
  registerVideoMaskVerbs({ server, session, fastify })

  // ── replace_video_span (Edit Video Pro) — its own module ──
  registerReplaceVideoSpanVerb({ server, session, fastify })

  // ── tighten_episode + continue_use_case (podcast use-case nodes) — their own module ──
  registerUseCaseVerbs({ server, session, fastify })

  // ── split_media (Split into Chunks) — its own module ──
  registerSplitMediaVerb({ server, session, fastify })

  // ── shot_cuts (Shot Cuts) — its own module ──
  registerShotCutsVerb({ server, session, fastify })

  // ── motion_transfer ──
  // Drives a character image with the motion of a driver video. KIE provides
  // multiple providers; default `kling` matches the route default.
  server.registerTool(
    "motion_transfer",
    {
      title: "Motion Transfer",
      description:
        "Drive a character image (image_url/image_asset_id) with a driver video's " +
        "motion (video_url/video_asset_id); `prompt` optional. Default " +
        "provider `kling`; resolution 480p-1080p (default 720p; `wan-animate-move` 720p only); " +
        "`character_orientation` `image` (default) or `video`. Priced by the driver " +
        "video's length: 3-10 s (30 s with `video` or Wan Animate), else refused uncharged. " +
        motionTransferPriceHint() +
        (videoRemakeOffered(session) ? ` ${MOTION_TRANSFER_REMAKE_POINTER}` : ""),
      inputSchema: {
        image_url: z.string().url().optional(),
        image_asset_id: z.string().optional(),
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        prompt: z.string().max(8000).optional(),
        character_orientation: z.enum(["image", "video"]).optional(),
        resolution: z.enum(["480p", "580p", "720p", "1080p"]).optional(),
        provider: z
          .string()
          .optional()
          .describe("Default kling."),
        background_source: z
          .enum(["input_video", "input_image"])
          .optional()
          .describe("Background source; provider-dependent."),
        video_duration: z
          .number()
          .min(1)
          .max(60)
          .optional()
          .describe("Ignored."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        resolution: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({
              assetId: args.image_asset_id,
              userId: session.userId,
              expectedKind: "image",
            })
          : null)
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!imageUrl) {
        return {
          content: [
            {
              type: "text",
              text: "Motion transfer needs a character image — pass image_url or image_asset_id.",
            },
          ],
          isError: true,
        }
      }
      if (!videoUrl) {
        return {
          content: [
            {
              type: "text",
              text: "Motion transfer needs a driver video — pass video_url or video_asset_id.",
            },
          ],
          isError: true,
        }
      }
      // list_models advertises the catalog/display ids (motion-transfer,
      // kling-3.0-motion); the /v1/motion-transfer route validates against
      // MOTION_TRANSFER_PROVIDERS (kling, kling-3.0, wan-animate-*). Map the
      // display ids → route providers and snap anything unknown to the kling
      // default so an advertised id never 400s at the route enum.
      const rawProvider = args.provider ?? "kling"
      const mappedProvider =
        MOTION_TRANSFER_PROVIDER_ALIASES[rawProvider] ?? rawProvider
      const provider = (MOTION_TRANSFER_PROVIDERS as readonly string[]).includes(mappedProvider)
        ? mappedProvider
        : "kling"
      // The size the model runs at (a Wan Animate run at 1080p runs as 720p),
      // as the route will send and charge it, so the job's card says so too.
      const resolution = motionTransferResolution(provider, args.resolution ?? "720p").resolution
      const payload: Record<string, unknown> = {
        imageUrl,
        videoUrl,
        prompt: args.prompt,
        provider,
        resolution,
        characterOrientation: args.character_orientation ?? "image",
        ...(args.background_source ? { backgroundSource: args.background_source } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/motion-transfer",
        payload,
        label: "motion transfer",
        widgetKind: "video",
        widgetData: {
          prompt: args.prompt ?? "(motion transfer)",
          model: provider,
          resolution,
        },
      })
    },
  )

  // ── face_swap ──
  server.registerTool(
    "face_swap",
    {
      title: "Face Swap",
      description:
        "Replace the face in a video with a face from a reference image. " +
        "Provide the source video and a portrait image whose face will be transplanted. " +
        "Returns a job_id with the face-swapped video.",
      inputSchema: {
        video_url: z.string().url().optional().describe("Source video URL."),
        video_asset_id: z.string().optional().describe("Nodaro video job id."),
        face_image_url: z.string().url().optional().describe("Portrait image whose face to use."),
        face_image_asset_id: z.string().optional().describe("Nodaro image job id for the face."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-video", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })
          : null)
      if (!videoUrl) return { content: [{ type: "text" as const, text: "Pass video_url or video_asset_id." }], isError: true }

      const faceImageUrl =
        args.face_image_url ??
        (args.face_image_asset_id
          ? await resolveAssetId({ assetId: args.face_image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!faceImageUrl) return { content: [{ type: "text" as const, text: "Pass face_image_url or face_image_asset_id (portrait for the replacement face)." }], isError: true }

      return dispatchJob(fastify, session, { url: "/v1/face-swap", payload: { videoUrl, faceImageUrl, provider: "roop", mcp_client: session.clientName, userId: session.userId }, label: "face swap", widgetKind: "video", widgetData: { prompt: "(face swap)", model: "roop" } })
    },
  )

  // ── video_upscale ──
  server.registerTool(
    "video_upscale",
    {
      title: "Video Upscale",
      description:
        "Upscale with Topaz AI, Nodaro Video Upscale or VEO, or finalize a Kling draft at 1080p or a Seedance draft at 1080p or 4K. " +
        "Returns a job_id with the enhanced video.\n\n" +
        "**Models**:\n" +
        "  • `topaz` (default) — Topaz upscale to target_resolution at target_fps. Metered: charged the actual cost, at most the quote.\n" +
        "  • `nodaro-video-upscale` — any clip up to 60 s and 50 MB, keeping its shape, frame rate, length and sound; offered only where list_models lists it. mode: transparent (default; keeps the original colours and look, safer for people; 720p/1080p/2k/4k, priced per second at the exact length) or sharp (adds crisp detail for objects, products, scenery, text; 1080p/2k/4k, per whole second).\n" +
        "  • `veo-1080p` — VEO upscale to 1080p (requires task_id from the original VEO generation).\n" +
        "  • `veo-4k` — VEO upscale to 4K (requires task_id from the original VEO generation).\n" +
        "  • `kling-4-5-preview-hd` — finalize a Kling 4.5 Preview draft once within seven days at 1080p.\n" +
        "  • `seedance-2-5-hd` — finalize a Seedance 2.5 DRAFT (a generate_video / animate_image / modify_video run with draft: true): " +
        "the same take re-rendered at 1080p (default) or, with target_resolution 4k, at 4K, at the draft's own length. Pass source_job_id (the draft's job id) or task_id (its providerTaskId). " +
        "Priced from the draft's length and the size (see list_models); drafts are kept about 7 days.",
      inputSchema: {
        video_url: z.string().url().optional().describe("Source video URL (required for topaz and nodaro-video-upscale)."),
        video_asset_id: z.string().optional().describe("Nodaro video job id (required for topaz and nodaro-video-upscale)."),
        model: z.enum(VIDEO_UPSCALE_PROVIDERS).optional().describe("Upscale model. Default topaz."),
        target_resolution: z.enum(VIDEO_UPSCALE_RESOLUTIONS).optional().describe("topaz: 720p/1080p/4k (short side; 2k is refused); nodaro-video-upscale: transparent 720p/1080p/2k/4k, sharp 1080p/2k/4k (720p runs at 1080p); seedance-2-5-hd: 1080p/4k (any other size runs at 1080p). Default 1080p."),
        mode: z.enum(NODARO_VIDEO_UPSCALE_MODES).optional().describe("nodaro-video-upscale only: transparent (default) or sharp."),
        target_fps: z.number().int().min(TOPAZ_VIDEO_FPS_MIN).max(TOPAZ_VIDEO_FPS_MAX).optional().describe("topaz: output fps. Default: the source's."),
        upscale_factor: z.enum(["1", "2", "4"]).optional().describe("Legacy; use target_resolution."),
        task_id: z.string().optional().describe("Pass providerTaskId from the original VEO generation or matching draft."),
        source_job_id: z.string().optional().describe("Draft HD models: the job id of the matching draft to finalize (alternative to task_id)."),
        kie_task_id: z.string().optional().describe("Use task_id."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-video", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const provider = args.model ?? "topaz"
      const isVeo = provider === "veo-1080p" || provider === "veo-4k"
      const isDraftFinalize = isDraftFinalizeProvider(provider)
      const taskId = args.task_id ?? args.kie_task_id

      if (isVeo && !taskId) {
        return { content: [{ type: "text" as const, text: "veo-1080p and veo-4k require task_id from the original VEO generation (its output providerTaskId)." }], isError: true }
      }
      if (isDraftFinalize) {
        if (!taskId && !args.source_job_id) {
          return { content: [{ type: "text" as const, text: "To finalize a matching draft, pass source_job_id (the draft's job id) or task_id (its providerTaskId)." }], isError: true }
        }
        // A Seedance 2.5 finish at 4K (decided 2026-12-19); any other size runs at its 1080p default, sent as before.
        const finishResolution = provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER ? seedanceDraftFinalizeResolutionOf(args.target_resolution) : "1080p"
        const draftPayload: Record<string, unknown> = {
          provider,
          ...(taskId ? { taskId } : {}),
          ...(args.source_job_id ? { sourceJobId: args.source_job_id } : {}),
          ...(finishResolution === "4k" ? { targetResolution: finishResolution } : {}),
          mcp_client: session.clientName,
          userId: session.userId,
        }
        return dispatchJob(fastify, session, { url: "/v1/video-upscale", payload: draftPayload, label: provider === "kling-4-5-preview-hd" ? "Kling 4.5 Preview draft finalize" : "Seedance draft finalize", widgetKind: "video", widgetData: { prompt: finishResolution === "4k" ? "(4K from draft)" : "(1080p from draft)", model: provider } })
      }

      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })
          : null)
      if (!isVeo && !videoUrl) {
        return { content: [{ type: "text" as const, text: "Pass video_url or video_asset_id." }], isError: true }
      }

      // Topaz: an explicit target wins; a legacy factor is sent only without one
      // (the route maps it over the source's size); neither = 1080p.
      const topazTarget = provider === "topaz"
        ? {
            ...(args.target_resolution ? { targetResolution: args.target_resolution } : args.upscale_factor ? { upscaleFactor: args.upscale_factor } : { targetResolution: "1080p" }),
            ...(args.target_fps !== undefined ? { targetFps: args.target_fps } : {}),
          }
        // Nodaro Video Upscale: its box (no frame rate, no factor); unset = the
        // route's default, a value it does not take is coerced there.
        // Nodaro Video Upscale and Topaz Rhea: the target only (no frame
        // rate, no factor); unset = the route's default (1080p).
        : provider === NODARO_VIDEO_UPSCALE_PROVIDER || provider === TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER
          ? {
              ...(args.target_resolution ? { targetResolution: args.target_resolution } : {}),
              // The mode only with its provider (the route refuses it with any other); unset = transparent.
              ...(provider === NODARO_VIDEO_UPSCALE_PROVIDER && args.mode ? { mode: args.mode } : {}),
            }
          : {}
      const payload: Record<string, unknown> = {
        provider,
        ...topazTarget,
        ...(videoUrl ? { videoUrl } : {}),
        ...(taskId ? { taskId } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      const upscaleLabel = args.target_resolution ?? (args.upscale_factor ? `${args.upscale_factor}×` : "1080p")
      return dispatchJob(fastify, session, { url: "/v1/video-upscale", payload, label: "video upscale", widgetKind: "video", widgetData: { prompt: `(upscale ${upscaleLabel})`, model: provider } })
    },
  )

  // ── video_depth ──
  server.registerTool(
    "video_depth",
    {
      title: "Video Depth",
      description:
        "Turn a video into a depth video (near = bright, far = dark). video-depth-anything (default) is temporally consistent and accepts colormap (grayscale, turbo, inferno, magma, viridis), resolution and side_by_side; depth-anything-frames runs Depth Anything per frame (may flicker, ≤80 s) and accepts colormap grayscale or inferno only. Clips over 2,400 frames (≈80 s at 30 fps) or 300 s are rejected before any credits are reserved.",
      inputSchema: {
        video_url: z.string().url().optional().describe("Source video URL."),
        video_asset_id: z.string().optional().describe("Nodaro video job id."),
        provider: z.enum(VIDEO_DEPTH_PROVIDERS).optional().describe("Default video-depth-anything."),
        model_size: z.enum(VIDEO_DEPTH_MODEL_SIZES).optional().describe("Default large."),
        colormap: z.enum(VIDEO_DEPTH_COLORMAPS).optional().describe("Default grayscale. depth-anything-frames: grayscale or inferno only."),
        resolution: z.enum(VIDEO_DEPTH_RESOLUTIONS).optional().describe("video-depth-anything only. Default auto."),
        side_by_side: z.boolean().optional().describe("video-depth-anything only."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-video", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })
          : null)
      if (!videoUrl) {
        return { content: [{ type: "text" as const, text: "Pass video_url or video_asset_id." }], isError: true }
      }

      // Levers pass through as given: the route drops the ones the provider
      // ignores and coerces an unsupported colormap to grayscale.
      const payload: Record<string, unknown> = {
        videoUrl,
        ...(args.provider ? { provider: args.provider } : {}),
        ...(args.model_size ? { modelSize: args.model_size } : {}),
        ...(args.colormap ? { colormap: args.colormap } : {}),
        ...(args.resolution ? { resolution: args.resolution } : {}),
        ...(args.side_by_side !== undefined ? { sideBySide: args.side_by_side } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/video-depth", payload, label: "video depth", widgetKind: "video", widgetData: { prompt: "(depth)", model: args.provider ?? "video-depth-anything" } })
    },
  )

  // ── speech_to_video ──
  server.registerTool(
    "speech_to_video",
    {
      title: "Speech to Video",
      description:
        "Animate a portrait image to speak a line of audio (Wan SpeechToVideo / Wan S2V). " +
        "Provide a portrait image and an audio clip — the face will be lip-synced and " +
        "animated to match the speech. Returns a job_id.",
      inputSchema: {
        image_url: z.string().url().optional().describe("Portrait image URL."),
        image_asset_id: z.string().optional().describe("Nodaro image job id."),
        audio_url: z.string().url().optional().describe("Speech audio URL."),
        audio_asset_id: z.string().optional().describe("Nodaro audio job id."),
        prompt: z.string().min(1).max(2500).describe("Motion/scene description to guide the animation."),
        resolution: z.enum(["480p", "580p", "720p"]).optional().describe("Output resolution. Default 480p."),
        negative_prompt: z.string().max(2500).optional(),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-video", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!imageUrl) return { content: [{ type: "text" as const, text: "Pass image_url or image_asset_id (portrait)." }], isError: true }

      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({ assetId: args.audio_asset_id, userId: session.userId, expectedKind: "audio" })
          : null)
      if (!audioUrl) return { content: [{ type: "text" as const, text: "Pass audio_url or audio_asset_id (speech)." }], isError: true }

      const payload: Record<string, unknown> = {
        imageUrl,
        audioUrl,
        prompt: args.prompt,
        resolution: args.resolution ?? "480p",
        ...(args.negative_prompt ? { negativePrompt: args.negative_prompt } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/speech-to-video", payload, label: "speech to video", widgetKind: "video", widgetData: { prompt: args.prompt.slice(0, 80), model: "wan-s2v", resolution: args.resolution ?? "480p" } })
    },
  )

  // ── video_analysis ──
  // Scene-by-scene video → structured JSON (no media output). The job-auto
  // card renders the result; the full analysis stays in the job's output_data.
  server.registerTool(
    "video_analysis",
    {
      title: "Video Analysis",
      description:
        "Analyze video for questions, original work or recreation. Load the video-understanding recipe via get_recipe when available. Reuse a matching analysis. Ask Smart or Lite and confirm cost before a new run. Answer questions and write original same-style prompts yourself. For recreation use video_analysis_prompts when listed. " +
        `Each scene (up to ${VIDEO_ANALYSIS_MAX_SCENE_SEC}s) includes a visualResolved description, ` +
        "shot type, camera movement and audio (speech in its original language unless translated, music, effects or silence). " +
        "Recast recurring people, objects and places with slots. Poll get_job with the job_id for structuredContent.outputData.json " +
        "(meta, slots, scenes).\n\n" +
        "**Source** — pass EXACTLY ONE of `video_asset_id`, `video_url`, or " +
        `\`youtube_url\`. Maximum duration ${VIDEO_ANALYSIS_MAX_DURATION_SEC / 60} minutes ` +
        `(${VIDEO_ANALYSIS_MAX_DURATION_SEC}s) for any source; YouTube live streams are rejected.\n\n` +
        `**Pricing** — the default is ${VIDEO_ANALYSIS_TIER_LABELS[MCP_VIDEO_ANALYSIS_TIER]} analysis ` +
        "(the highest-accuracy tier), billed per started second. Lite costs 60% of regular Smart, rounded up. Smart prices for (" +
        `${VIDEO_ANALYSIS_DURATION_BUCKETS.map((b) => `${b}s`).join(" / ")}): ` +
        `${videoAnalysisPricingHint()}.`,
      inputSchema: {
        quality: z.enum(["smart", "lite"]).optional().describe("Smart (default) requires a subscription and uses multiple models and passes. Lite uses one tuned pass. Both check timing automatically. Cast variations require Smart."),
        video_asset_id: z.string().uuid().optional().describe("Nodaro video job id or uploaded-asset id."),
        video_url: z.string().url().optional().describe("Direct URL of a video file."),
        youtube_url: z.string().optional().describe("YouTube video URL (youtube.com / youtu.be). Max 10 minutes; no live streams."),
        variations: z
          .boolean()
          .optional()
          .describe(
            "Cast-variations opt-in: the analysis also detects per-entity appearance LOOKS — a plain " +
              "wardrobe change between scenes counts exactly as much as a dream / flashback / disguise / " +
              "era look — and binds each look to its scenes (`slots[].variations` + `scenes[].slotVariations`). " +
              "Default false: the result keeps the pre-variations shape.",
          ),
        state_looks: z
          .boolean()
          .optional()
          .describe("With variations: a lasting state (soaked, muddy) is a look too."),
        music_video: z
          .boolean()
          .optional()
          .describe(
            "Declare the clip a MUSIC VIDEO: the song IS the piece, so ALL sung lyrics are transcribed " +
              "verbatim as per-scene `speech` layers (the instrumental bed stays its own `music` layer). " +
              "Default false: soundtrack vocals nobody on screen performs are folded into the `music` " +
              "layer's description, and `speech` carries only words uttered inside the story world.",
          ),
        translate_speech_to_english: z
          .boolean()
          .optional()
          .describe(
            "Translate spoken and sung words to English. Default false: speech is quoted verbatim in the language " +
              "actually spoken. Independent of `translate_on_screen_text_to_english` — set this alone for English " +
              "narration over footage whose signage stays in its original script.",
          ),
        translate_on_screen_text_to_english: z
          .boolean()
          .optional()
          .describe(
            "Translate on-screen text (signs, captions, titles) to English. Default false: transcribed verbatim in " +
              "its original script. Note this text lives in `visual`, the generation prompt — so translating it means " +
              "a regenerated shot renders the English wording. Brand, product, person, and place names keep their " +
              "original form under both flags, and the result's `language` always reports the language actually " +
              "spoken in the footage.",
          ),
        analysis_focus: z
          .string()
          .max(2000)
          .optional()
          .describe("Optional steer for the analysis (e.g. 'focus on the product shots and on-screen text')."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      // EXACTLY-ONE source — deliberately stricter than the route's precedence
      // rule (there, a stale youtubeUrl in node data must not reject a wired
      // videoUrl). MCP args are explicit, so two sources is caller ambiguity
      // worth surfacing — name what was provided so the LLM can self-correct.
      const provided = [
        args.video_asset_id ? "video_asset_id" : null,
        args.video_url ? "video_url" : null,
        args.youtube_url ? "youtube_url" : null,
      ].filter((s): s is string => s !== null)
      if (provided.length !== 1) {
        return {
          content: [
            {
              type: "text" as const,
              text:
                provided.length === 0
                  ? "Pass exactly one of video_asset_id, video_url, or youtube_url (none provided)."
                  : `Pass exactly one of video_asset_id, video_url, or youtube_url — got ${provided.join(" + ")}.`,
            },
          ],
          isError: true,
        }
      }

      let videoUrl = args.video_url
      if (args.video_asset_id) {
        // resolveAssetId throws on not-found / foreign-user / wrong-kind ids
        // (loud-fail, same contract as every sibling *_asset_id param).
        videoUrl =
          (await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })) ??
          undefined
        if (!videoUrl) {
          return { content: [{ type: "text" as const, text: "Could not resolve video_asset_id to a video URL." }], isError: true }
        }
      }

      const payload: Record<string, unknown> = {
        ...(videoUrl ? { videoUrl } : {}),
        ...(args.youtube_url ? { youtubeUrl: args.youtube_url } : {}),
        llmModel: args.quality ?? MCP_VIDEO_ANALYSIS_TIER,
        ...(args.variations && args.quality !== "lite" ? { variations: true, ...(args.state_looks ? { stateLooks: true } : {}) } : {}),
        ...(args.music_video ? { musicVideo: true } : {}),
        ...(args.translate_speech_to_english ? { translateSpeechToEnglish: true } : {}),
        ...(args.translate_on_screen_text_to_english ? { translateOnScreenTextToEnglish: true } : {}),
        ...(args.analysis_focus ? { analysisFocus: args.analysis_focus } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/video-analysis",
        payload,
        label: "Video analysis",
        widgetKind: "generic",
        widgetData: {
          prompt: args.analysis_focus ? args.analysis_focus.slice(0, 80) : "(video analysis)",
          model: args.quality ?? MCP_VIDEO_ANALYSIS_TIER,
        },
      })
    },
  )

  server.registerTool(
    "video_analysis_prompts",
    {
      title: "Write video prompts",
      description: "Turn a video into timed prompts for faithful recreation from a completed Smart or Lite job. Skip this tool for questions, new work in the same style or requests to write it yourself. Follow the video-understanding recipe via get_recipe when available. Ask only missing choices together (full video or ranges, keep or change duration, descriptive text or reference categories, automatic or limited clip length, instructions). Confirm costs first. Omit ranges for the entire video. Quote video-prompt:<S>s with list_models for the selected source seconds rounded up once. Poll get_job for structuredContent.outputData.output.clips (and .references, the guide to each @token).",
      inputSchema: {
        analysis_job_id: z.string().uuid(),
        prompt_quote_credits: z.number().int().nonnegative().describe("Confirmed prompt price, or 0 for an eligible free prompt."),
        ranges: z.array(z.object({ start_sec: z.number().min(0), end_sec: z.number().positive() })).min(1).max(100).optional().describe("Ordered, non-overlapping source intervals in seconds."),
        references: z.array(z.enum(["character", "location", "object"])).min(1).max(3).optional().describe("Use named @tokens for these categories."),
        target_seconds: z.number().int().min(2).max(1200).optional().describe("Total output duration, 10% to 200% of the selection."),
        max_seconds: z.number().int().min(2).max(45).optional().describe("Maximum seconds per clip. Omit for automatic splitting."),
        instructions: z.string().max(4000).optional(),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async args => dispatchJob(fastify, session, {
      url: "/v1/video-analysis/prompts",
      payload: {
        analysisJobId: args.analysis_job_id, promptQuoteCredits: args.prompt_quote_credits,
        ranges: args.ranges?.map(r => ({ startSec: r.start_sec, endSec: r.end_sec })),
        references: args.references, targetSeconds: args.target_seconds, maxSeconds: args.max_seconds,
        instructions: args.instructions, mcp_client: session.clientName, userId: session.userId,
      },
      label: "Video prompts",
      widgetKind: "generic",
      widgetData: { prompt: args.instructions || "(video prompts)" },
    }),
  )

  // ── video_audit ──
  // Re-watch a clip against its analysis and fix what's wrong — "fix and
  // disclose": corrections are applied under guards and every one of them is
  // reported, nothing is silently rewritten. Same job-auto card / no-media-
  // output shape as video_analysis (the job's output_data carries the report).
  server.registerTool(
    "video_audit",
    {
      title: "Video Audit",
      description:
        "Re-watch a video against its analysis (the AI Audit node's server-side twin) and " +
        "fix what's wrong — a fix-and-disclose pass, not a silent rewrite. Corrections are " +
        "applied under guards and every one is reported: the job's `output_data` carries a " +
        "disclosed report of what was checked, what changed, and what was left open (flagged, " +
        "not auto-fixed). Returns a job_id — poll `get_job` for the report.\n\n" +
        "**Analysis** — pass `analysis` (the JSON result — `meta` + `slots` + `scenes[]` — " +
        "from a prior `video_analysis` or `video_audit` call) to re-verify that analysis " +
        "against the actual footage. Omit it and the tool auto-runs a fast analysis first, " +
        "then audits that.\n\n" +
        "**Pricing** — duration-bucketed credits per family (buckets " +
        `${VIDEO_ANALYSIS_DURATION_BUCKETS.map((b) => `≤${b}s`).join(" / ")}), selected by ` +
        `whether \`analysis\` was passed: ${videoAuditPricingHint()}.`,
      inputSchema: {
        video_url: z.string().url().describe("Direct URL of the video to audit."),
        analysis: z
          .record(z.string(), z.unknown())
          .optional()
          .describe(
            "The analysis JSON from a prior video_analysis or video_audit call, passed " +
              "through verbatim. Wiring this prices the cheaper `video-audit` family; omit " +
              "it and the tool auto-runs a fast analysis first (the pricier `video-audit:auto` family).",
          ),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        videoUrl: args.video_url,
        ...(args.analysis ? { analysis: args.analysis } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/video-audit",
        payload,
        label: "Video audit",
        widgetKind: "generic",
        widgetData: {
          prompt: args.analysis ? "(re-audit wired analysis)" : "(auto-run analysis + audit)",
        },
      })
    },
  )

  // ── stop_video_pro (graceful stop of a segmented pro run) ──
  server.registerTool(
    "stop_video_pro",
    {
      title: "Stop Video Pro Run",
      description:
        "Gracefully stop a RUNNING generate-video-pro job (the segmented long-video engine). " +
        "The engine abandons the segment currently generating (that segment is still billed — " +
        "the provider keeps rendering it), skips all remaining segments, stitches everything " +
        "completed so far into the job's FINAL video, and refunds the untouched remainder of " +
        "the credit reserve. A job that hasn't started yet is cancelled with a full refund. " +
        "Poll the job with get_job — it completes with output_data.pro.stopped=true and the " +
        "partial video as its result. Resume later with continue_video_pro.",
      inputSchema: {
        job_id: z.string().describe("The generate-video-pro job id to stop."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const res = await mcpInject(fastify, session, {
        method: "POST",
        url: `/v1/generate-video-pro/${encodeURIComponent(args.job_id)}/stop`,
        payload: { userId: session.userId },
      })
      if (res.statusCode >= 400) return errorResult(res.statusCode, res.body)
      return { content: [{ type: "text" as const, text: res.body }] }
    },
  )

  // ── continue_video_pro (resume a pro run from a segment) ──
  server.registerTool(
    "continue_video_pro",
    {
      title: "Continue Video Pro Run",
      description:
        "Continue a stopped, failed (with at least one delivered segment), or completed " +
        "generate-video-pro run as a NEW job. Segments before from_segment are reused from " +
        "the original run; everything from it on is regenerated (overriding the original's " +
        "takes). Billed only for the regenerated segments plus the flat pro fee. Omit " +
        "from_segment to continue from the first not-yet-delivered segment; pass an earlier " +
        "one to redo from that point (works on fully completed runs too — a tail re-roll). " +
        "Returns the NEW job_id to poll.",
      inputSchema: {
        job_id: z.string().describe("The original generate-video-pro job id."),
        from_segment: z.number().int().min(1).max(24).optional()
          .describe("1-based segment to regenerate from. Default: first missing segment."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-video", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        fromJobId: args.job_id,
        ...(args.from_segment !== undefined ? { fromSegment: args.from_segment } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/generate-video-pro/continue",
        payload,
        label: "video-pro continue",
        widgetKind: "video",
        widgetData: { prompt: `(continue ${args.job_id.slice(0, 8)}…${args.from_segment !== undefined ? ` from segment ${args.from_segment}` : ""})` },
      })
    },
  )

  // ── silence_detect (podcast editing — CORE, ungated) ──
  // Keyless ffmpeg silencedetect pass over a source's audio proxy — the
  // analysis half of a tighten, no transcript and no pixels. The silence
  // ranges land in the job's output_data (feed them to plan_edit, or hand-cut
  // an EDL). Core verb: registers on EVERY install (no hasCredits() gate),
  // unlike the cloud-only plan_edit below — the deliberate connected-self-host
  // asymmetry (the editorial planner is cloud-only; the primitives are not).
  server.registerTool(
    "silence_detect",
    {
      title: "Silence Detect",
      description:
        "Detect the silent ranges in a recording — one ffmpeg pass over the source's audio, " +
        "no transcript and no pixels. `audio_url` accepts an audio OR a video source (the " +
        "audio track is read either way). Tune `threshold_db` (dBFS, at or below 0), " +
        "`min_silence_ms`, and `pad_ms` (speech kept around each range). Returns a job_id — " +
        "poll `get_job`; the silence result is the job's `output_data.json` (`{ ranges, " +
        "durationMs }`). Pass THAT object (not the whole `output_data`) as `plan_edit`'s " +
        "`silence`, or read `ranges` to hand-cut an EDL for `apply_edl`.",
      inputSchema: {
        audio_url: z.string().url().describe("Audio OR video source URL — the audio track is read either way."),
        threshold_db: z.number().min(-90).max(0).optional().describe("Silence threshold in dBFS (at or below 0). Default -35, a good spoken-word floor."),
        min_silence_ms: z.number().int().min(1).max(600_000).optional().describe("Shortest silence to report, in ms. Default 700."),
        pad_ms: z.number().int().min(0).max(60_000).optional().describe("Speech kept around each range, in ms (shrinks each range inward). Default 120."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        audioUrl: args.audio_url,
        ...(args.threshold_db !== undefined ? { thresholdDb: args.threshold_db } : {}),
        ...(args.min_silence_ms !== undefined ? { minSilenceMs: args.min_silence_ms } : {}),
        ...(args.pad_ms !== undefined ? { padMs: args.pad_ms } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/silence-detect",
        payload,
        label: "Silence detect",
        widgetKind: "generic",
        widgetData: { prompt: "(silence detect)" },
      })
    },
  )

  // ── audio_sync (podcast editing — CORE, ungated) ──
  // Keyless: measures how far apart 2–6 recordings' clocks are by
  // cross-correlating their audio, so a multicam edit lines up without typed
  // offsets. The offsets land in the job's output_data.json (D19 sign — the
  // shape `mergeEdlSourceOffsets` folds into an EDL). Core verb: registers on
  // EVERY install, like silence_detect.
  server.registerTool(
    "audio_sync",
    {
      title: "Audio Sync",
      description:
        "Measure how far apart the clocks of 2-6 recordings of one conversation are (camera " +
        "files and/or a master mic) by cross-correlating their audio. `sources` is a list of " +
        "`{ id, url }` (audio OR video URLs, unique ids); `reference` (one of the ids, default " +
        "the first) is the clock every offset is measured against. Returns a job_id - poll " +
        "`get_job`; the result is `output_data.json` = `{ reference, offsets: [{ sourceId, " +
        "offsetMs, confidence, driftMsPerHour }], notes }`, where referenceMs = sourceMs + " +
        "offsetMs. Low confidence or drift is reported in `notes`, never corrected. Priced per " +
        "source aligned to the reference. Feed the result to `plan_edit` as `offsets`.",
      inputSchema: {
        sources: z
          .array(z.object({
            id: z.string().min(1).max(200).describe("Your id for this recording - echoed back as the offset's sourceId."),
            url: z.string().url().describe("Audio OR video URL - the audio track is read either way."),
          }))
          .min(2)
          .max(6)
          .describe("The 2-6 recordings to align, each with a unique id."),
        reference: z.string().min(1).max(200).optional().describe("The id of the source every offset is measured against. Default: the first source."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        sources: args.sources,
        ...(args.reference !== undefined ? { reference: args.reference } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/audio-sync",
        payload,
        label: "Audio sync",
        widgetKind: "generic",
        widgetData: { prompt: `(audio sync, ${args.sources.length} sources)` },
      })
    },
  )

  // ── speaker_map (podcast editing — CORE, keyless; its own module) ──
  registerSpeakerMapVerb({ server, session, fastify })

  // ── apply_edl (podcast editing — CORE, ungated) ──
  // Render an edit-decision list into a finished cut — the executor half of the
  // podcast primitives. Consumes an EDL (from plan_edit, or hand-written to the
  // @nodaro/shared Edl contract) and emits a video or audio file. Core verb:
  // registers on EVERY install; the EDL it renders may come from the cloud-only
  // plan_edit OR be hand-authored, so the renderer is available everywhere.
  server.registerTool(
    "apply_edl",
    {
      title: "Apply EDL",
      description:
        "Render an edit-decision list (EDL) into a finished cut. Pass `edl` (an object or a " +
        "JSON string) — the plan from a `plan_edit` step, or hand-written to the " +
        "@nodaro/shared `Edl` contract (integer-ms `segments` on a `master` clock, each " +
        "naming a `sources[].id`; a video render needs a `video` source on every segment). " +
        "Media resolves from each source's `url`; `sources` optionally overrides those URLs " +
        "positionally, in the EDL's `sources` order. `output`: `video` (default) or `audio`. " +
        "An optional `transcript` is remapped through the cut. At most 180 minutes of output per " +
        "render. A malformed or over-long EDL is rejected " +
        "up front naming the offending segment and rule, so you can fix and retry. Returns a " +
        "job_id — poll `get_job` for the rendered file. Priced per rendered minute; a `proxy` " +
        "preview has its own, lower rate.",
      inputSchema: {
        edl: z.union([z.record(z.string(), z.unknown()), z.string()]).describe("The edit-decision list, as an object OR a JSON string — from plan_edit, or hand-authored to the @nodaro/shared Edl contract."),
        sources: z.array(z.string().url()).optional().describe("Positional media-URL overrides for the EDL's sources[], in sources order."),
        transcript: z.record(z.string(), z.unknown()).optional().describe("Optional upstream transcript object, remapped through the cut for the result's transcript output."),
        output: z.enum(["video", "audio"]).optional().describe("Render a video (default) or an audio-only cut."),
        quality: z.enum(["proxy", "final"]).optional().describe("proxy (a fast 720p preview, at its own lower per-minute rate) or final (default)."),
        crossfade_ms: z.number().min(0).max(5000).optional().describe("Default crossfade on boundaries with no explicit transition, in ms. 0 = hard cuts (default)."),
        clip_key: z.string().regex(APPLY_EDL_CLIP_KEY_PATTERN).optional()
          .describe("clips-mode plan_edit clip this render cuts, \"<first inMs>-<last outMs>\" of the plan's clip; returned as clipKey on the result."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      // An SDK/MCP caller may send the EDL (or transcript) as a JSON string —
      // parse it before validating, mirroring the route's own `parseEdlMaybe`.
      const parseMaybe = (v: unknown): unknown => {
        if (typeof v !== "string") return v
        try { return JSON.parse(v) } catch { return undefined }
      }
      const edl = parseMaybe(args.edl)
      // An unparseable JSON STRING would normalize to an empty EDL and report
      // "segments is empty" — misleading. Name the real problem instead.
      if (typeof args.edl === "string" && edl === undefined) {
        return {
          isError: true as const,
          content: [{ type: "text" as const, text: "apply_edl: `edl` is a string but not valid JSON — pass the EDL object, or a correctly JSON-encoded string." }],
        }
      }
      // Pre-validate at the verb, mirroring the DAG payload-builder: the route
      // already 400s a bad EDL, but the MCP error formatter surfaces only the
      // code+message and DROPS the `issues[]`, so an agent would see an unnamed
      // 400 and could not self-correct. Build the SAME effective EDL the route
      // renders and validate it here so the offending segment id + rule reach
      // the model. The route keeps its own validation (defense in depth).
      const output = args.output ?? "video"
      const eff = buildEffectiveEdl(edl, {
        crossfadeMs: args.crossfade_ms ?? 0,
        sourceOverrides: args.sources,
      })
      const v = validateEffectiveEdl(eff, output)
      if (!v.ok) {
        return {
          isError: true as const,
          content: [{ type: "text" as const, text: `apply_edl: the EDL failed validation — fix and retry: ${v.issues.join("; ")}` }],
        }
      }
      const payload: Record<string, unknown> = {
        edl,
        ...(args.sources ? { sources: args.sources } : {}),
        ...(args.transcript !== undefined ? { transcript: args.transcript } : {}),
        ...(args.output ? { output: args.output } : {}),
        ...(args.quality ? { quality: args.quality } : {}),
        ...(args.crossfade_ms !== undefined ? { crossfadeMs: args.crossfade_ms } : {}),
        ...(args.clip_key ? { clipKey: args.clip_key } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/apply-edl",
        payload,
        label: "Apply EDL",
        widgetKind: output === "audio" ? "audio" : "video",
        widgetData: { prompt: `(apply edl · ${output})` },
      })
    },
  )

  // ── plan_edit (podcast editing) ──
  // Turn a timed transcript into an edit-decision-list (EDL) plan — no media
  // output; the EDL is in the job's output_data. Cloud feature: gated on
  // hasCredits() so it appears only where the /v1/edit-plan route + settlement
  // live (on a self-host the canvas node still relays; this MCP surface stays
  // cloud-only). Returns a job_id — poll get_job.
  if (hasCredits()) {
    server.registerTool(
      "plan_edit",
      {
        title: "Edit Plan",
        description:
          "Turn a timed transcript into an edit-decision-list (EDL) plan for a recording. " +
          "`mode`: `tighten` (remove silence/filler/false-starts → one tightened EDL), " +
          "`clips` (find N short shareable clips → one EDL per clip), `chapters` " +
          "(mark chapter boundaries with titles), or `trailer` (one short teaser EDL from the " +
          "strongest moments; `trailer` is refused, before any charge, until this server can plan it). " +
          "Reads the transcript, never pixels. " +
          "Pass the timed `transcript` (word-level, from a transcribe step) and the media " +
          "`sources` (1–6). Multicam: give each source the `id` you gave `audio_sync` and pass " +
          "its result as `offsets`; refused before any charge if a source was not measured or " +
          "matched weakly (set its `offset_ms`). Returns a job_id — poll `get_job`; the EDL plan " +
          "is in the job's `output_data`.",
        inputSchema: {
          // An unknown mode is refused in the words every lane uses (decided
          // 2026-10-06), not the schema's stock message; the enum stays, so
          // the tool's published schema still lists the modes.
          mode: z.enum(EDIT_PLAN_MODES as unknown as [string, ...string[]], {
            error: (iss) => editPlanModeRefusal(iss.input, new Set(EDIT_PLAN_MODES)) ?? undefined,
          }).describe("tighten | clips | chapters | trailer."),
          plan_tier: z.enum(EDIT_PLAN_TIERS as unknown as [string, ...string[]]).optional()
            .describe("Reasoning tier: economy | standard (default) | premium."),
          transcript: z.record(z.string(), z.unknown()).describe("The timed word-level transcript object (from a transcribe step)."),
          silence: z.record(z.string(), z.unknown()).optional().describe("Optional silence ranges object (from a silence-detect step)."),
          sources: z.array(z.object({
            id: z.string().min(1).max(200).optional()
              .describe("The id you gave this recording in audio_sync (required with `offsets`)."),
            url: z.string().url().describe("Media URL for this source."),
            kind: z.enum(["video", "audio"]).optional(),
            role: z.enum(EDL_SOURCE_ROLES).optional(),
            speakers: z.array(z.string()).max(16).optional(),
            offset_ms: z.number().optional().describe("This source's origin on the master clock (masterMs = sourceMs + offsetMs)."),
          })).min(1).max(6).describe("1–6 media sources for the edit."),
          offsets: z.union([z.record(z.string(), z.unknown()), z.string()]).optional()
            .describe("An audio_sync job's `output_data.json` (object or JSON string)."),
          transcript_source_id: z.string().min(1).max(200).optional()
            .describe("The source the transcript was made from, if known."),
          instructions: z.string().max(4000).optional().describe("Free-text editing steer."),
          style_guide: z.string().max(8000).optional(),
          count: z.number().int().min(1).max(50).optional().describe("clips only: how many clips to find."),
          target_duration_sec: z.number().int().min(5).max(180).optional().describe("clips only: target clip length."),
          target_aspect: z.enum(["16:9", "9:16", "1:1", "4:5"]).optional(),
          platform: z.string().max(64).optional(),
        },
        outputSchema: JOB_OUTPUT_SCHEMA,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        _meta: uiMeta(WIDGET_URI.jobAuto),
      },
      async (args) => {
        // The same capability check the editor (GET /v1/edit-plan/capabilities)
        // and the video worker read — decided 2026-10-06; one helper since round 6.
        // Read at CALL time: the tool is registered before the plugins load.
        // Refused before dispatch, so nothing is charged and the agent reads
        // why, not a raw 400.
        // Round 7 (decided 2026-10-06): on a connected self-host that can't
        // reach nodaro.ai, a known mode is dispatched — the job's worker gate
        // retries "could not reach nodaro.ai"; nodaro.ai's answer refuses.
        const plannable = await plannableEditPlanModes()
        const verdict = editPlanModeVerdict(args.mode, plannable)
        if (verdict.kind === "refuse") {
          return {
            content: [{
              type: "text" as const,
              text: `plan_edit: ${verdict.message} Modes this server plans: ${[...plannable.modes].join(", ")}.`,
            }],
            isError: true as const,
          }
        }
        const sources = args.sources.map((s) => ({
          ...(s.id ? { id: s.id } : {}),
          url: s.url,
          ...(s.kind ? { kind: s.kind } : {}),
          ...(s.role ? { role: s.role } : {}),
          ...(s.speakers && s.speakers.length > 0 ? { speakers: s.speakers } : {}),
          ...(s.offset_ms !== undefined ? { offsetMs: s.offset_ms } : {}),
        }))
        // B4: the same pre-dispatch check the canvas runs (resolveEditPlanSources)
        // — offsets onto the sources, the master's clock, the transcript's clock
        // — so a plan that would render out of sync is refused before charging.
        if (args.offsets !== undefined && sources.some((s) => !s.id)) {
          return {
            content: [{ type: "text" as const, text: "plan_edit: give every source the `id` you gave audio_sync, so `offsets` can be matched to it" }],
            isError: true as const,
          }
        }
        const planned = resolveEditPlanSources(sources.map((s, i) => ({ ...s, id: s.id ?? `#${i + 1}` })), {
          offsets: args.offsets,
          transcriptSourceId: args.transcript_source_id,
        })
        if (!planned.ok) {
          return {
            content: [{ type: "text" as const, text: `plan_edit: ${planned.issues.map((i) => describeAudioSyncOffsetIssue(i)).join("; ")}` }],
            isError: true as const,
          }
        }
        // Sources the caller left unnamed stay unnamed (the plugin mints ids).
        const plannedSources = planned.sources.map((s, i) => {
          if (sources[i]!.id) return s
          const { id: _minted, ...rest } = s
          return rest
        })
        const transcript = planned.transcriptSourceId
          ? { ...args.transcript, sourceId: planned.transcriptSourceId }
          : args.transcript
        const payload: Record<string, unknown> = {
          mode: args.mode,
          ...(args.plan_tier ? { planTier: args.plan_tier } : {}),
          transcript,
          ...(args.silence ? { silence: args.silence } : {}),
          sources: plannedSources,
          ...(args.instructions ? { instructions: args.instructions } : {}),
          ...(args.style_guide ? { styleGuide: args.style_guide } : {}),
          ...(args.count !== undefined ? { count: args.count } : {}),
          ...(args.target_duration_sec !== undefined ? { targetDurationSec: args.target_duration_sec } : {}),
          ...(args.target_aspect ? { targetAspect: args.target_aspect } : {}),
          ...(args.platform ? { platform: args.platform } : {}),
          mcp_client: session.clientName,
          userId: session.userId,
        }
        return dispatchJob(fastify, session, {
          url: "/v1/edit-plan",
          payload,
          label: "Edit plan",
          widgetKind: "generic",
          widgetData: {
            prompt: args.instructions ? args.instructions.slice(0, 80) : `(edit plan · ${args.mode})`,
            model: args.plan_tier ?? "standard",
          },
        })
      },
    )

    // switch_cameras — podcast B5: an edit + a diarized transcript → the edit
    // with each cut on the speaker's camera (flat price, Cloud). The same
    // refusal the canvas runs: no speaker labels → refused before any charge.
    server.registerTool(
      "switch_cameras",
      {
        title: "Camera Switch",
        description:
          "Choose which camera shows each cut of an edit by who is speaking (multicam). Pass the `edl` " +
          "(a plan_edit result) and the diarized `transcript` (transcribe with speaker detection); " +
          "`speaker_map` maps each speaker label to a camera source id; `speaker_map_result` takes a `speaker_map` " +
          "job's output_data.json whole — a label in `speaker_map` wins over it, and a speaker neither names gets " +
          "camera n for speaker n. The sound never changes. " +
          "Returns a job_id; output_data.json is the switched EDL for apply_edl.",
        inputSchema: {
          edl: z.union([z.record(z.string(), z.unknown()), z.string()]).describe("One EDL (a plan_edit result), object or JSON string."),
          transcript: z.union([z.record(z.string(), z.unknown()), z.string()]).describe("The word transcript with speaker labels."),
          speaker_map: z.record(z.string(), z.string()).optional().describe("Speaker label → EDL source id of their camera (\"\" = no camera of their own: the wide shot)."),
          speaker_map_result: z.union([z.record(z.string(), z.unknown()), z.string()]).optional().describe("A speaker_map job's output_data.json (object or JSON string): who is on which camera, worked out from the cameras' microphones."),
          speaker_names: z.record(z.string(), z.string()).optional().describe("Speaker label → display name."),
          min_shot_ms: z.number().int().min(CAMERA_SWITCH_BOUNDS.minShotMs.min).max(CAMERA_SWITCH_BOUNDS.minShotMs.max).optional(),
          lead_ms: z.number().int().min(CAMERA_SWITCH_BOUNDS.leadMs.min).max(CAMERA_SWITCH_BOUNDS.leadMs.max).optional(),
          max_shot_ms: z.number().int().min(CAMERA_SWITCH_BOUNDS.maxShotMs.min).max(CAMERA_SWITCH_BOUNDS.maxShotMs.max).optional(),
          wide_every: z.number().int().min(CAMERA_SWITCH_BOUNDS.wideEvery.min).max(CAMERA_SWITCH_BOUNDS.wideEvery.max).optional(),
          layout_hints: z.boolean().optional(),
        },
        outputSchema: JOB_OUTPUT_SCHEMA,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        _meta: uiMeta(WIDGET_URI.jobAuto),
      },
      async (args) => {
        const edlProblem = cameraSwitchEdlProblem(args.edl)
        if (edlProblem) return { content: [{ type: "text" as const, text: `switch_cameras: ${edlProblem}` }], isError: true as const }
        if (transcriptSpeakerLabels(args.transcript).length === 0) {
          return {
            content: [{ type: "text" as const, text: "switch_cameras: the transcript has no speaker labels — transcribe with speaker detection on" }],
            isError: true as const,
          }
        }
        if (args.speaker_map_result !== undefined && speakerMapResultOf(args.speaker_map_result) === null) {
          return {
            content: [{ type: "text" as const, text: "switch_cameras: `speaker_map_result` is not a speaker_map result — pass that job's output_data.json" }],
            isError: true as const,
          }
        }
        // A Speaker Map result folds into the map by the canvas's own rule
        // (cameraSwitchSpeakerMap): a label set in speaker_map wins, then the result.
        const speakerMap = args.speaker_map_result !== undefined
          ? cameraSwitchSpeakerMap({ speakerMap: args.speaker_map }, args.edl, args.transcript, { speakerMap: args.speaker_map_result })
          : args.speaker_map
        const payload: Record<string, unknown> = {
          edl: args.edl,
          transcript: args.transcript,
          ...(speakerMap ? { speakerMap } : {}),
          ...(args.speaker_names ? { speakerNames: cleanSpeakerNames(args.speaker_names) } : {}),
          ...(args.min_shot_ms !== undefined ? { minShotMs: args.min_shot_ms } : {}),
          ...(args.lead_ms !== undefined ? { leadMs: args.lead_ms } : {}),
          ...(args.max_shot_ms !== undefined ? { maxShotMs: args.max_shot_ms } : {}),
          ...(args.wide_every !== undefined ? { wideEvery: args.wide_every } : {}),
          ...(args.layout_hints !== undefined ? { layoutHints: args.layout_hints } : {}),
          mcp_client: session.clientName,
          userId: session.userId,
        }
        return dispatchJob(fastify, session, {
          url: "/v1/camera-switch",
          payload,
          label: "Camera switch",
          widgetKind: "generic",
          widgetData: { prompt: "(camera switch)", model: "camera-switch" },
        })
      },
    )

    // speaker_view — the speakers laid out on screen (Cloud, like switch_cameras); its own module.
    registerSpeakerViewVerb({ server, session, fastify })
  }
}
