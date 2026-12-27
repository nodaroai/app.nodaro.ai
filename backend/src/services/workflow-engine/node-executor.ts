import { midiRefusal } from "../../lib/suno-midi.js"
import { pixverseFusionProblem } from "../../lib/pixverse-fusion.js"
import { videoReferencesOverLimitProblem } from "@nodaro/shared/models"
import { routedWorkflowVideoAddonBase } from "../../lib/loop-trim-addon.js"
import { stopRuleSelect, videoRouteSchemaReady } from "../../lib/video-route-schema.js"
import { ALTERNATE_ROUTE_JOB_TYPES } from "../../lib/alternate-route-request.js"
import { projectDubbingCreditOverride, stampDubbingDuration } from "../../lib/dubbing-pricing.js"
import { STOP_RULE_COLUMNS, finishesWhenStopped, stopsAtSegmentBoundary, unstartedSegmentJob, withUnsentFilters, stoppedFinishingError, type StopRuleRow } from "../../lib/stop-rule.js"
import { bindRowlessRouteToken, rowlessRunTokenFor } from "../../lib/video-route-decision.js"
import { isRouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"
import { routeOnlyHoldRefusal } from "../../lib/route-only-gate.js"
import { dubbingRunImportRequest, dubbingSourceRefusal } from "../../lib/dubbing-source.js"
import { SYNC_ROUTE_LANE_RULES } from "../../lib/concurrency-lanes/sync-route-lanes.js"
import type { LeafLane } from "../../lib/concurrency-lanes/leaf-lanes.js"
import { withSyncNodeSlot } from "./sync-node-slot.js"
import { applyEdlCreditOverride } from "../../lib/apply-edl-plan.js"
import { speakerViewCreditOverride } from "../../lib/speaker-view-plan.js"
import { speakerFramesCreditOverride } from "../../lib/speaker-frames-plan.js"
import { isPreviewRender } from "../../lib/preview-render.js"
import { LLM_NODE_MAX_TOKENS_DEFAULTS } from "../../lib/llm-node-output-cap.js"
import { assertCanvasExecutionAllowed } from "@nodaro/shared/pipeline"
import { imageOverlayCredits, lipSyncAudioRateOf } from "@nodaro/shared/credits"
import {
  applySettingsInput,
  SETTINGS_INPUT_CONSUMERS,
  PREVIEW_RENDER_NESTED,
  PREVIEW_REVIEW_REQUIRED,
  isCollectionUrl,
  fitCollectionField,
  nodeRunRoute,
  readPromptAffixes,
  siteCaptureMaxStills,
  siteCapturePageUrl,
} from "@nodaro/shared/nodes"
import {
  SOCIAL_POST_NODE_PLATFORM,
  SOCIAL_POST_NODE_TYPES,
  metaAdsScrapeWireSources,
  splitInstagramTargets,
  instagramScrapeMode,
} from "@nodaro/shared/social"
import { previewRefusalMessage } from "../../lib/preview-refusal-copy.js"
/**
 * Node executor — dispatches node execution based on type category.
 *
 * Category 1: Worker-queued — creates job, reserves credits, enqueues to BullMQ, polls for completion
 * Category 2: Sync HTTP — calls internal route (ai-writer, scene-graph-ai, after-effects-ai, etc.)
 * Category 3: Inline — runs in-process (combine-text, split-text, composite)
 * Category 4: Source — no execution (text-prompt, upload-*, triggers)
 * Category 5: Skipped — manual-edit, etc.
 * Category 6: Component — executes a published app as a sub-execution
 */

import { supabase } from "../../lib/supabase.js"
import { CONTENT_RESTRICTED_MESSAGE, restrictedInputKey } from "../../lib/content-restriction-gate.js"
// The gate's two light halves, loaded with this module rather than on the
// first run that names an address: the executor's step order (payload, gate,
// probes, reservation, poll) must not depend on a module load in its middle.
import "../../lib/content-restriction-address.js"
import "../../lib/content-restriction-set.js"
import { insertInternalJob, JobBlockedError } from "../../lib/insert-job.js"
import { hasContentGuard, refuseProhibitedContent } from "../../lib/content-guard.js"
import { subjectOfInputData } from "../../lib/content-guard-subject.js"
import { resolvedModelOfJob } from "../../lib/job-resolved-model.js"
import { videoQueue } from "../../lib/queue.js"
import { renderQueue } from "../../lib/render-queue.js"
import { hasCredits, config, llmMeteredPricing } from "../../lib/config.js"
import { speechChargeOverride } from "../../lib/speech-estimate.js"
import { mapReserveError, walletRefusalFieldsOfJobHint } from "../../lib/reserve-errors.js"
import { holdShortfallMessage } from "../../lib/stated-credit-messages.js"
import { CreditsService } from "../../ee/billing/credits.js"
import { videoHdrAddonBaseCredits } from "../../lib/video-hdr-addon.js"
import { freeVideoRequestForJob } from "../../ee/billing/free-video-limits.js"
import { refundJobCredits } from "../../workers/shared.js"
import { buildLottieRequest, type MotionGraphicsLottiePayload } from "../../lib/lottie-request.js"
import { buildScriptRequest, type ScriptProvider } from "../../providers/script/script-generator.js"
import { settleMeteredHoldAfterFlip, settleMeteredHoldsBeforeCancel } from "../../lib/cancel-job.js"
import { settleSideHoldsAfterFlip } from "../../lib/llm-side-hold.js"
import { runCreditsFor, runCreditsOf, withRunCharges } from "../../lib/job-credit-status.js"
import { noteStepCharges } from "./run-step-charges.js"
import type { LlmAdvancedInput } from "../../lib/llm-advanced-mode.js"
import type { LlmPlannedCall, MeteredLlmFeature } from "../../lib/llm-billing.js"
import { buildScene3DHttpBody, isScene3DAuthoringType } from "./scene3d-http.js"
import { REPLACE_AUDIO_SYNC_TYPES, buildReplaceAudioSyncBody, replaceAudioFailure } from "./replace-audio-sync.js"
import {
  PLUGIN_SERVED_SYNC_TYPES, UGC_JOB_TYPES, buildUgcSyncBody, runUgcCards, runUgcClips, runUgcCreator, runUgcFinish, ugcJobIsThisRuns, ugcPersonPicks, ugcRunSeed,
  type UgcDeps,
} from "./ugc-sync-nodes.js"
import { computeFingerprint } from "../../lib/dedup-fingerprint.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../lib/provider-words.js"
import { loopbackFetch } from "./loopback-fetch.js"
import { routeWalletRefusalFields, syncHttpCallError } from "./sync-http-failure.js"
import { buildNodeRefMap, type WorkflowSettings } from "./payload-builder.js"
import { pluginVoicesTheBuildDispatches, voicesTheBuildDispatches } from "./dispatched-voices.js"
import { buildPayloadWithSourceSize, type BuiltPayload } from "./source-size-build.js"
import { resolveVoiceGenders } from "../../lib/voice-gender.js"
import { userDirectionForNode } from "./node-user-direction.js"
import { analysisRefusal } from "../../middleware/video-analysis-access.js"
import { assertNodeAvailableForUser, viewerForNode } from "../../lib/availability-viewer.js"
import { passThroughFor } from "./pass-through.js"
import { ensureWorkflowSheetPanels } from "./reference-sheet-stage-a.js"
import { buildNodeOutputFromJobData } from "./output-extractor.js"
import { failedJobErrorCode, retainedOutputOfFailedJob, withChargedCredits } from "./failed-node-output.js"
import { resolveFieldMappings, NODE_MAPPABLE_FIELDS } from "./resolve-field-mappings.js"
import { videoAnalysisPostDuration } from "./video-analysis-post-probe.js"

import { executeCombineText, executeSplitText, executeComposite, executeWebhookOutput, executePreview, executeTeleporterPassthrough, executeRouter, executeExtractField, executeJsonProcess, executeFilterList, executeDeduplicateList, executeMergeLists, executeSortList, executeSelector } from "./inline-executor.js"
import { executeSubWorkflow } from "./sub-workflow-handler.js"
import { idempotencyScopeSegment, syncHttpIdempotencyKey } from "./idempotency-key.js"
import {
  mergeExposedSettings,
  applyHandleInputOverride,
  isHandleInputWired,
  type ComponentMetadata,
} from "@nodaro/shared/apps"
import { getEffectiveProviders, resolveNodeRefs } from "@nodaro/shared/workflow"
import { billsReferenceVideoSeconds, editResolutionProblem, editSourceProblem, pricedOutputDurationSec, isMinimaxH3Provider } from "@nodaro/shared/models"
import { WORKSPACE_HEADER_LOWER } from "@nodaro/shared/organizations"
import { ugcFailure, ugcKeptOutputs } from "@nodaro/shared/ugc"
import { computeAiWriterInput, computeLlmChatFields, computeNodePrompt, applyPromptAffixes } from "@nodaro/prompts/prompt-fields"
import { pickerFanoutTargets } from "@nodaro/prompts/picker-catalogs"
import { syncLaneHeaders } from "./sync-lane-headers.js"
import { PARENT_EXECUTION_HEADER } from "../../lib/concurrency-lanes/parent-execution.js"
import { STEP_OF_RUN_HEADER } from "../../lib/step-of-run.js"
import { afterDeadSend, executionCancelledNow } from "./execution-cancel-check.js"
import { executeUseCaseNode } from "./use-case-node.js"
import { isRoutablePriceId, isUseCaseNodeType, previewRefusalOfCode } from "@nodaro/render-rules"
import { getAppSettings } from "../../lib/app-settings.js"
import { isImageRouteJobType } from "../../lib/image-route-request.js"
import { videoUtilityChargeBaseCredits } from "../../lib/video-utility-credits.js"
import { stampVideoUtilityLength, videoUtilityMeasuredBaseCredits, videoUtilityReserveUnits } from "../../lib/video-utility-length.js"
import { stampVideoSfxDuration, videoSfxReserveId } from "../../lib/video-sfx-duration.js"
import { imageVideoReferenceRefusal } from "../../lib/image-video-reference.js"
import { seedAudioReserveId, stampSeedAudioInput } from "../../lib/seed-audio-input.js"
import { aiAvatarReserveId, stampAiAvatarAudioLength } from "../../lib/ai-avatar-audio-length.js"
import { stampVideoDepthInput, videoDepthReserveId } from "../../lib/video-depth-input.js"
import { motionTransferReserveId, motionTransferStampedBaseCredits, stampMotionTransferInput } from "../../lib/motion-transfer-input.js"
import { stampVideoToVideoClipInput, videoToVideoReserveId, videoToVideoStampedBaseCredits } from "../../lib/video-to-video-clip-input.js"
import { STILL_VIDEO_RATE } from "@nodaro/render-rules"
import { stampStillVideo, stillVideoCharge } from "../../lib/still-video-price.js"
import { audioIsolationReserveId, audioIsolationStampedBaseCredits, stampAudioIsolationInput } from "../../lib/audio-isolation-input.js"
import { stampVoiceChangerInput, voiceChangerReserveId, voiceChangerStampedBaseCredits } from "../../lib/voice-changer-input.js"
import { stampFaceSwapInput } from "../../lib/face-swap-input.js"
import { checkAddCaptionsLength } from "../../lib/add-captions-length.js"
import { stampPitchTempoDuration, pitchTempoReserveId } from "../../lib/pitch-tempo-duration.js"
import { stampNemotronTranscribeInput, nemotronTranscribeReserveId } from "../../lib/nemotron-transcribe-input.js"
import { stampAddCaptionsNemotronInput, addCaptionsNemotronReserveId } from "../../lib/add-captions-nemotron.js"
import {
  seedanceDraftFinalizeStamp,
  seedanceDraftFinalizeReserveId,
  seedanceDraftFinalizeStampedBaseCredits,
} from "../../lib/seedance-draft-finalize.js"
import { stampVideoMaskLength, videoMaskReserveId } from "../../lib/video-mask-length.js"
import { maskCompositeBaseCredits, maskCompositeReserveUnits, stampMaskCompositeLength } from "../../lib/mask-composite-length.js"
import { stampVideoOverlayLength, videoOverlayBaseCredits, videoOverlayReserveId, videoOverlayReserveUnits } from "../../lib/video-overlay-length.js"
import { ltxExtendBaseCredits } from "../../lib/ltx-extend-credits.js"
import { seedanceExtendStampedBaseCredits, stampSeedanceExtendSource } from "../../lib/seedance-extend-credits.js"
import { grokExtendReserveId, stampGrokExtendSource } from "../../lib/grok-extend-stamp.js"
import { stampSunoIdSource } from "../../lib/suno-id-source.js"
import { lipSyncBucketReserveId, lipSyncRateBaseCredits, stampLipSyncInputs, stampedLipSyncBilledSeconds } from "../../lib/lip-sync-inputs.js"
import { stampTopazVideoUpscale, topazVideoStampedBaseCredits } from "../../lib/topaz-video-plan.js"
import { isNodaroVideoUpscaleJob, nodaroVideoUpscaleReserveId, nodaroVideoUpscaleStampedBaseCredits, stampNodaroVideoUpscale } from "../../lib/nodaro-video-upscale-plan.js"
import { stampTopazImageSize, topazImageStampedBaseCredits } from "../../lib/topaz-image-size.js"
import { isNodaroImageUpscaleJob, nodaroImageUpscaleReserveId } from "../../lib/nodaro-image-upscale-size.js"
import { stampNodaroImageUpscaleInput } from "../../lib/nodaro-image-upscale-lane.js"
import { runStopSignal } from "./run-stop-signal.js"
import { discardDeletedJobScratch } from "../../lib/job-scratch.js"
import { ltxRetakeBaseCredits } from "../../lib/ltx-retake-credits.js"
import { pricedRefVideoInput, probeAndCheckRefVideoDurations, probeRefVideoDurations } from "../../lib/ref-video-probe.js"
import { geminiOmniEditedSec, geminiOmniTrimProblem } from "../../lib/gemini-omni-12-source.js"
import { geminiOmniInputProblem } from "../../lib/gemini-omni-inputs.js"
import { payloadReplicas, readReplica, ReplicaRecordingError, withoutReplicaLinks } from "../../lib/voice-replica.js"
import { stampSeedanceReferenceTaskTypeForRun } from "../../lib/seedance-task-type-stamp.js"
import { applyAudioSoundtrack } from "../../lib/audio-soundtrack.js"
import { probeAndCheckRefAudio, sentReferenceAudioUrls } from "../../lib/ref-audio-probe.js"
import { drivingAudioFreeVideoRequest, stampDrivingAudioRun } from "../../lib/driving-audio-measure.js"
import { computeEditPlanReserveId } from "../../lib/edit-plan-pricing.js"
import { editPlanPerMinuteActive } from "../../lib/private-plugins/edit-plan-per-minute.js"
import type {
  SimpleNode,
  SimpleEdge,
  ResolvedInputs,
  NodeOutput,
  NodeExecutionState,
  OrchestratorContext,
  AdoptedJobClocks,
} from "./types.js"
import { JOB_POLL_INTERVAL_MS, NODE_TIMEOUT_MS, POLL_ABSOLUTE_TIMEOUT_MS } from "./types.js"
import { addBudgetExcess, declaredJobBudgetMs, nodeCeilings, type NodeCeilings } from "../../lib/job-budget.js"
import { ROUTED_WAIT_BUDGET_MS, ROUTED_WAIT_COLUMNS, waitsOnRoute, type RoutedWaitRow } from "../../lib/routed-wait.js"
import { BudgetedDeadline, executionBudgetExcessMs } from "../../lib/execution-budget.js"
import { addRunLaneWait, executionQueuedMs } from "../../lib/concurrency-lanes/execution-wait.js"
import { isParkedJobStatus, PARKED_JOB_STATUSES } from "../../lib/job-status.js"
import { isSourceNode, isSkipNode } from "./execution-graph.js"
import { isSubWorkflowJob, subWorkflowScopeStamp, takeAdoptedJob } from "./adopted-jobs.js"
import { cancelInFlightChildJobs } from "../../lib/reconcile/cancel-inflight-jobs.js"
import { DeadSendReplacedError, deadSendRunEndedError, deadSendStatusUnreadError, deadSendStoppedError, isDeadSend, isSweptDeadSend, replaceDeadSend } from "../../lib/reconcile/dead-send.js"
import { withdrawFromLane } from "../../lib/concurrency-lanes/withdraw.js"
import { refundReservedCreditsForJob } from "../../lib/credits-job-lifecycle.js"
import { isWorkerDraining, DrainAbortError } from "../../lib/worker-drain.js"
import { isKeptChargeHint, type ErrorHint } from "../../lib/safety-block.js"
import { readPollJobRow } from "./poll-job-row.js"
import { cappedQueuedMs } from "../../lib/concurrency-lanes/queued-clock.js"
import { GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC } from "../../lib/generate-video-pro-length.js"
import { speakerViewDispatchGate } from "./speaker-view-source.js"
import { judgeNodeInputLinks, judgeNodePayloadLinks, nodeInputLinkRefusal } from "./node-input-links.js"

// ---------------------------------------------------------------------------
// Sync HTTP node types — called via internal fetch
// ---------------------------------------------------------------------------

// Exported for the parity guard: this set and SYNC_HTTP_ROUTES must name the
// same node types, or a node falls through to the worker-queued path and
// buildPayload throws "Unknown node type" mid-run.
export const SYNC_HTTP_NODES = new Set([
  "generate-3d-scene",
  "edit-3d-scene",
  "pro-3d-render",
  "ai-writer",
  "llm-chat",
  "video-composer",
  "after-effects",
  "lottie-overlay",
  "3d-title",
  "motion-graphics",
  "image-to-text",
  "describe-to-picker",
  "suno-style-boost",
  "telegram-channel-feed",
  "instagram-post",
  "tiktok-post",
  "youtube-upload",
  "linkedin-post",
  "x-post",
  "facebook-post",
  "telegram-post",
  "publish-social",
  "qa-check",
  "image-critic",
  "save-to-storage",
  "web-scrape",
  // Site Capture: POST /v1/site-capture answers with a job id; the run polls it.
  "site-capture",
  "meta-ads-scrape",
  "instagram-scrape",
  "reduce",
  "collection-write",
  "collection-read",
  "inspiration-read",
  "competitor-read",
  // The UGC nodes: the Nodaro Cloud plugin serves every one of their routes.
  ...PLUGIN_SERVED_SYNC_TYPES,
  // Replace Audio: POST /v1/replace-audio (the Nodaro Cloud plugin) answers with a job; the run polls it.
  ...REPLACE_AUDIO_SYNC_TYPES,
])

/**
 * Sync-HTTP routes whose Zod takes `cheapLanesOnly` (the LLM routes that
 * honour it — see `WorkflowExecutionJob.cheapLanesOnly`). The flag rides the
 * body only to these: a route that does not declare the key may be strict,
 * and a 400 mid-run for a key it never reads would be worse than a fallback.
 * Add a route here once its Zod declares the field. Exported for the dispatch test.
 */
export const CHEAP_LANES_BODY_NODES: ReadonlySet<string> = new Set(["llm-chat", "ai-writer", "image-to-text"])

/** The body a sync-HTTP call sends, with `cheapLanesOnly` when the run is kept to the cheap lanes and the route reads it. */
export function withCheapLanesOnly(
  nodeType: string,
  body: Record<string, unknown>,
  ctx: Pick<OrchestratorContext, "cheapLanesOnly">,
): Record<string, unknown> {
  return ctx.cheapLanesOnly === true && CHEAP_LANES_BODY_NODES.has(nodeType) ? { ...body, cheapLanesOnly: true } : body
}

/**
 * Sync-HTTP nodes whose route takes an `Idempotency-Key`: the orchestrator sends
 * `wf-<executionId>-<nodeId>[-<iteration>]`, so a re-pick of the node buys /
 * writes once. Exported for the dispatch test.
 */
export const IDEMPOTENT_SYNC_HTTP_NODES: ReadonlySet<string> = new Set([
  "pro-3d-render",
  "collection-write",
  // The UGC nodes: every call carries the run's key for the node.
  ...PLUGIN_SERVED_SYNC_TYPES,
  // Replace Audio: a re-pick of the node is handed the job the first call started, never a second run.
  ...REPLACE_AUDIO_SYNC_TYPES,
])

// Maps node type to internal route path. Derived from the shared node-route
// table (`nodeRunRoute` in @nodaro/shared), the same one the SDK's
// `nodes.run` posts through, so the engine and the SDK cannot disagree on a
// node's route. Exported for testing so a regression test can assert every
// entry is actually routable.
export const SYNC_HTTP_ROUTES: Record<string, string> = Object.fromEntries(
  [...SYNC_HTTP_NODES].map((type) => {
    const route = nodeRunRoute(type)
    if (!route) throw new Error(`SYNC_HTTP_NODES lists "${type}", which has no run route`)
    return [type, route]
  }),
)
/**
 * Node type → the lane its sync-HTTP route takes in the request: the route's
 * own rule (lib/concurrency-lanes/sync-route-lanes.ts, which the route's
 * laneGuard is built from), joined through SYNC_HTTP_ROUTES. Static, so the
 * orchestrator process — which registers no route — reads the same table. A
 * node listed here takes that slot before its hop (sync-node-slot.ts); a node
 * not listed takes none (sync-node-lanes-totality.test.ts says why, per node).
 */
export const ROUTE_LANES: ReadonlyMap<string, LeafLane> = new Map(
  Object.entries(SYNC_HTTP_ROUTES).flatMap(([type, url]): Array<[string, LeafLane]> => {
    const rule = SYNC_ROUTE_LANE_RULES[url]
    return rule ? [[type, rule.lane]] : []
  }),
)

// Maps social node type to platform name
const SOCIAL_NODE_TO_PLATFORM: Readonly<Record<string, string>> = SOCIAL_POST_NODE_PLATFORM

// ---------------------------------------------------------------------------
// User-typed prompt template extraction
// ---------------------------------------------------------------------------

/**
 * Extract the user's UNRESOLVED prompt template from a source node.
 *
 * This is the raw text the user typed into the config panel BEFORE any
 * variable resolution (e.g. `"a man aged {age}"`, not the resolved
 * `"a man aged 27"` sent to the AI provider).
 *
 * Mirrored from the frontend `setUserPromptTemplate(...)` call site so
 * orchestrator-driven runs land the same value in `jobs.input_data.userPrompt`
 * as single-node Run executions. Field map matches the per-node-type prompt
 * fields used by the frontend executor + payload-builder.
 *
 * Returns undefined for nodes with no user-typed prompt (FFmpeg processing,
 * upscale, audio-isolation, voice-changer, dubbing, etc.).
 */
export function extractUserPromptTemplate(node: SimpleNode): string | undefined {
  const data = node.data as Record<string, unknown>
  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = data[key]
      if (typeof value === "string" && value.trim().length > 0) return value
    }
    return undefined
  }

  switch (node.type) {
    // --- Image generation ---
    case "generate-image":
    case "edit-image":
    case "image-to-image":
    case "modify-image":
      return pick("prompt")

    // --- Segmentation (the subject description, a plain prompt) ---
    case "generate-mask":
    case "video-mask":
      return pick("prompt")

    // --- Video generation ---
    case "image-to-video":
      // Frontend reads `motionPrompt` as a fallback for the i2v prompt field.
      return pick("prompt", "motionPrompt")
    case "text-to-video":
    case "video-to-video":
    case "lip-sync":
    case "speech-to-video":
    case "motion-transfer":
    case "extend-video":
    case "video-retake":
      return pick("prompt")
    // ai-avatar uses the verbatim `script` field for TTS (not `prompt`).
    case "ai-avatar":
      return pick("script")
    case "cinematic-avatar":
      return pick("prompt")

    // --- Entity / scene ---
    case "character":
    case "face":
    case "object":
    case "creature":
    case "location":
      // Entity nodes have BOTH a free-form `prompt` and a structured
      // `description`. The route-level enrichment uses `description` first.
      return pick("description", "prompt")
    case "scene":
      return pick("prompt")

    // --- Audio / TTS ---
    case "text-to-speech":
      // `directText` is the in-node text field when textSource === "direct";
      // `text` is the legacy field name.
      return pick("directText", "text")
    case "text-to-audio":
      return pick("prompt", "text")
    case "voice-remix":
    case "voice-design":
      return pick("text")
    case "forced-alignment":
      return pick("transcript")
    case "video-analysis":
      return pick("analysisFocus")
    case "edit-plan":
      return pick("instructions")

    // --- Music ---
    case "generate-music":
      return pick("prompt", "lyrics")

    // --- Suno ---
    case "suno-generate":
    case "suno-cover":
      return pick("prompt", "lyrics")
    case "suno-extend":
    case "suno-lyrics":
    case "suno-replace-section":
    case "suno-upload-extend":
      return pick("prompt")

    // --- Captions / FFmpeg text overlay ---
    case "add-captions":
      return pick("captions", "text")

    // --- Script generation ---
    case "generate-script":
      return pick("prompt")

    // --- Sync HTTP nodes (also called via fetch — included so the same
    //     helper drives both worker-queued and sync HTTP code paths) ---
    case "ai-writer":
    case "llm-chat":
      return pick("userInput", "prompt")
    case "video-composer":
      return pick("compositionPrompt", "prompt")
    case "after-effects":
      return pick("effectPrompt", "prompt")
    case "lottie-overlay":
      return pick("overlayPrompt", "prompt")
    case "generate-3d-scene":
      return pick("scenePrompt", "prompt")
    case "edit-3d-scene":
      return pick("editPrompt", "prompt")
    case "pro-3d-render":
      return pick("scenePrompt", "prompt")
    case "3d-title":
      return pick("titlePrompt", "prompt")
    case "motion-graphics":
      return pick("motionPrompt", "prompt")
    case "image-to-text":
      return pick("customPrompt", "prompt")
    case "suno-style-boost":
      return pick("content", "prompt")
    case "qa-check":
      return pick("content")
    case "image-critic":
      return pick("prompt")
    case "web-scrape":
      return pick("query", "url", "target")
    case "meta-ads-scrape":
      return pick("query", "pageUrls")
    case "instagram-scrape":
      return pick("targets")
    case "social-search":
      return pick("query")

    // --- Social posts ---
    case "instagram-post":
    case "tiktok-post":
    case "youtube-upload":
    case "linkedin-post":
    case "x-post":
    case "facebook-post":
    case "telegram-post":
    case "publish-social":
      return pick("caption", "text")

    default:
      return undefined
  }
}

// ---------------------------------------------------------------------------
// Inline node types — executed in-process
// ---------------------------------------------------------------------------

const INLINE_NODES = new Set([
  "combine-text",
  "split-text",
  "composite",
  "webhook-output",
  "preview",
  "teleport-send",
  "teleport-receive",
  "router",
  "extract-field",
  "json-process",
  "filter-list",
  "deduplicate",
  "merge-lists",
  "sort-list",
  "selector",
])

// ---------------------------------------------------------------------------
// Main executor
// ---------------------------------------------------------------------------

export interface ExecuteNodeResult {
  output: NodeOutput
  jobId?: string
  /** All job IDs from fan-out iterations. */
  jobIds?: string[]
  usageLogId?: string
  creditsUsed?: number
}

/**
 * Execute a single node. Returns the output once execution is complete.
 * Throws on failure (caller handles error state).
 */
export async function executeNode(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  ctx: OrchestratorContext,
  // Fan-out iteration index — stamped onto the worker job's input_data so a
  // crashed fan-out can REUSE this iteration's output on re-pick instead of
  // re-running + re-charging it (loadCompletedFanOutIterations). Undefined for
  // single (non-fan-out) executions.
  iterationIndex?: number,
  // The ROW that iteration reads its inputs on (`plan.rows[i]`) — a render
  // stamps the plan clip of that row on its result. Undefined when not fanned out.
  listRow?: number,
  // The sub-workflow nodes this node sits under, each with the fan-out
  // iteration that entered it — the scope of its Idempotency-Key
  // (`syncHttpIdempotencyKey`). Empty for a top-level node.
  idempotencyScope?: readonly string[],
): Promise<ExecuteNodeResult> {
  assertCanvasExecutionAllowed([node])
  // Source nodes — should already have output set
  if (isSourceNode(node.type)) {
    throw new Error(`Source node ${node.type} should not be executed`)
  }

  // Skip nodes
  if (isSkipNode(node.type)) {
    return { output: {} }
  }

  // ONE availability door for every lane. Below this point the lanes used to
  // decide for themselves, and most decided nothing: worker-queued nodes hit
  // buildPayload's backstop, a sync-HTTP node relied on its route's creditGuard
  // — which derives the node type from the route path, so it only ever matched
  // when the path IS the type (llm-chat → /v1/llm-chat/generate, the social
  // posts → /v1/social/publish and a dozen more slipped through) — and inline,
  // sub-workflow and component nodes were checked by nobody. Asked here, once,
  // as the EXECUTION's own user (an app run executes as its runner, a scheduled
  // run as the workflow's owner) and before any job row or reservation exists.
  // The per-lane checks stay as defence in depth.
  await assertNodeAvailableForUser(node.type, ctx.userId, node.data)
  if (node.type === "video-analysis") {
    const refusal = await analysisRefusal(ctx.userId, node.data.llmModel)
    if (refusal) throw new Error(refusal.error)
  }

  // A paid node that feeds a Speaker View fed a bare video waits for that video
  // and is refused here, free, when the video is already as narrow as the target
  // or (for a node that opts in) shows no face (decided 2026-10-12, R5). Inert
  // in a graph without one.
  // The top-level run set only describes the top-level graph: a node inside a
  // sub-workflow (non-empty idempotency scope) runs a graph that executes whole.
  const insideSubWorkflow = (idempotencyScope?.length ?? 0) > 0
  await speakerViewSourceGate(node, allNodes, edges, nodeStates, ctx.triggerData, insideSubWorkflow ? undefined : ctx.speakerViewRunIds)

  // Capture the UNRESOLVED user-typed prompt template BEFORE field mapping
  // resolution rewrites `node.data.<field>`. Plumbed down to worker / sync HTTP
  // executors so `jobs.input_data.userPrompt` mirrors the frontend's
  // `setUserPromptTemplate` value (the raw template, not the resolved one).
  const userPromptTemplate = extractUserPromptTemplate(node)

  // Same reason, one field wider: `node.data` as the AUTHOR left it, captured
  // BEFORE the mapping block below reassigns `node` with resolved data. The
  // §4.6 settle pass in `payload-builder.ts` may only refuse / substitute
  // `{Label}` tokens on fields this snapshot still matches — anything a
  // mapping wrote is upstream DATA, not an authored prompt. Travels down as
  // `PayloadBuildContext.authoredData` (executeWorkerNode is the only
  // buildPayload caller).
  const authoredData = node.data

  // --- Field mapping resolution + {} injection (centralized) ---
  const mappableFields = NODE_MAPPABLE_FIELDS[node.type]
  if (mappableFields?.length) {
    const resolvedData = resolveFieldMappings(
      node.data,
      nodeStates,
      allNodes,
      resolvedInputs.prompt,
      mappableFields,
      node.id,
      edges,
    )
    node = { ...node, data: resolvedData }
  }

  // The Settings input (Generation Settings nodes wired into one handle): the
  // resolver above wrote each wired value into its field; this snaps a wired
  // Duration to a length the model renders and refuses a wired Provider the
  // node cannot run — before any job row or reservation exists.
  if (SETTINGS_INPUT_CONSUMERS[node.type]) {
    const settings = applySettingsInput(node.type, node.id, node.data, edges, (id) => allNodes.find((n) => n.id === id)?.type)
    if (settings.problem) {
      const source = allNodes.find((n) => n.id === settings.problem!.sourceId)
      const sourceLabel = ((source?.data as { label?: string } | undefined)?.label) || "Provider"
      const err = new Error(
        `settings_provider_not_accepted: the ${sourceLabel} node wired into Settings is set to "${settings.problem.value}", ` +
          `which this node cannot run. Choose one of this node's models in the ${sourceLabel} node.`,
      ) as Error & { code?: string }
      err.code = "settings_provider_not_accepted"
      throw err
    }
    node = { ...node, data: settings.data }
  }

  // Media inputs given as links to other sites, where the deployment makes them
  // follow its link-import switch (`imports.inputLinks`, node-input-links.ts):
  // judged here, on every lane a node runs on, before anything is read, created
  // or held. Inert (one env read) on a deployment that has not set it. A node
  // that runs nothing outside (inline, or a no-op leaf) is not judged.
  if (!INLINE_NODES.has(node.type) && node.type !== "generative-pipeline" && node.type !== "scene") {
    if (judgeNodeInputLinks(node, resolvedInputs, ctx.userId).refusal) throw nodeInputLinkRefusal()
  }

  // Component nodes (published apps executed as sub-executions).
  // creditsUsed = the inner (separate) execution's total_credits_used, surfaced
  // via the wrapper job's credits_actual — without it the orchestrator's
  // `totalCredits += result.creditsUsed ?? 0` ignored all component spend
  // (under-reported total + under-paid monetized creators).
  if (node.type === "component") {
    const result = await executeComponentNode(node, resolvedInputs, ctx)
    return { output: result.output, jobId: result.jobId, creditsUsed: result.creditsUsed }
  }

  // Use-case nodes (Tighten Episode): one wrapper job per run, see use-case-node.ts.
  if (isUseCaseNodeType(node.type)) {
    const result = await executeUseCaseNode(node, resolvedInputs, ctx, iterationIndex, idempotencyScope)
    return { output: result.output, jobId: result.jobId, creditsUsed: result.creditsUsed }
  }

  // Sub-workflow nodes. creditsUsed = sum of inner nodes' committed credits
  // (rolled up recursively for nested sub-workflows) so it contributes to the
  // parent execution's total + monetization base.
  if (node.type === "sub-workflow") {
    // The inner nodes' idempotency keys carry THIS node and the iteration that
    // entered it: a fan-out into a sub-workflow writes once per iteration.
    const scope = [...(idempotencyScope ?? []), idempotencyScopeSegment(node.id, iterationIndex)]
    const result = await executeSubWorkflow(node, resolvedInputs, ctx, 0, new Set(), scope)
    return { output: result.output, creditsUsed: result.creditsUsed }
  }

  // Generative Pipeline — runs via the dedicated pipeline-orchestration queue
  // (POST /v1/pipelines), not the DAG. From the DAG perspective the node is a
  // leaf: it returns the existing pipeline_id (if any) without triggering work.
  // Mirrors the frontend execute-node.ts no-op behavior for Phase 1A.
  if (node.type === "generative-pipeline") {
    // Returning an empty output marked the run GREEN while nothing ran, and
    // downstream nodes consumed `{}` as if it were real (community grind,
    // 2026-08-13). The pipeline lane is Cloud-only, so on other editions this
    // is a hard, explained failure instead of a silent pass.
    if (!hasCredits()) {
      throw new Error(
        "Generative Pipeline runs on Nodaro Cloud only \u2014 this workflow can't execute it on a self-hosted install. Remove the node, or run the workflow on nodaro.ai.",
      )
    }
    return { output: {} }
  }

  // Phase 1B.2 pipeline-managed SceneNode — its internal pipeline (keyframe
  // gen → animate → speech → lip_sync → combine) is driven by the pipeline
  // orchestrator in Phase 1C, NOT the workflow DAG worker. From the DAG
  // perspective the node is a no-op success leaf: outputs (composite_video,
  // last_frame, scene_audio_track) are populated by the pipeline. Mirrors
  // the generative-pipeline short-circuit above + the frontend execute-node
  // no-op. The legacy case "scene" in payload-builder.ts is dead as long
  // as this short-circuit fires before the worker-queued path.
  if (node.type === "scene") {
    return { output: {} }
  }

  // Nothing to do → the input, unchanged: no job, no reservation (spec R14).
  const passThrough = passThroughFor(node, resolvedInputs)
  if (passThrough) {
    return { output: { videoUrl: passThrough.videoUrl, passThroughWarning: passThrough.warning } }
  }

  // Inline nodes
  if (INLINE_NODES.has(node.type)) {
    return executeInlineNode(node, resolvedInputs, edges, allNodes, nodeStates, ctx, listRow)
  }

  // Sync HTTP nodes. Exception: motion-graphics with the lottie engine runs
  // worker-queued (async LLM job — generate-script precedent); elements stays sync.
  const isLottieMotionGraphics =
    node.type === "motion-graphics" && (node.data.engine as string | undefined) === "lottie"
  if (SYNC_HTTP_NODES.has(node.type) && !isLottieMotionGraphics) {
    return executeSyncHttpNode(node, resolvedInputs, ctx, userPromptTemplate, edges, allNodes, nodeStates, authoredData, iterationIndex, idempotencyScope)
  }

  // Reference Sheet — run Stage A (generate the panels the chosen type needs but
  // the connected entity lacks, off its main image) BEFORE the compose job, so a
  // workflow run produces a full sheet like single-node Run does. No-op when
  // every panel already exists; throws main_image_required / entity_not_ready
  // (the compose payload) for the unready cases. Then fall through to the normal
  // worker-queued compose, which re-fetches the entity and finds the new panels.
  if (node.type === "reference-sheet") {
    await ensureWorkflowSheetPanels(node, ctx, { nodes: allNodes, edges, nodeStates })
    return executeWorkerNode(node, resolvedInputs, ctx, edges, allNodes, nodeStates, userPromptTemplate, iterationIndex, authoredData, listRow, idempotencyScope)
  }

  // Worker-queued nodes (default)
  return executeWorkerNode(node, resolvedInputs, ctx, edges, allNodes, nodeStates, userPromptTemplate, iterationIndex, authoredData, listRow, idempotencyScope)
}

// ---------------------------------------------------------------------------
// Inline execution
// ---------------------------------------------------------------------------

async function executeInlineNode(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  ctx: OrchestratorContext,
  // The fan-out row this iteration reads (`plan.rows[k]`) — a Webhook Output
  // run once per item posts that row's values. Undefined when not fanned out.
  listRow?: number,
): Promise<ExecuteNodeResult> {
  let output: NodeOutput

  switch (node.type) {
    case "combine-text":
      output = executeCombineText(node, edges, allNodes, nodeStates)
      break
    case "split-text":
      output = executeSplitText(node, resolvedInputs, edges, allNodes, nodeStates)
      break
    case "extract-field":
      output = executeExtractField(node, edges, allNodes, nodeStates)
      break
    case "json-process":
      output = executeJsonProcess(node, edges, allNodes, nodeStates)
      break
    case "filter-list":
      output = executeFilterList(node, edges, allNodes, nodeStates, ctx.triggerData)
      break
    case "deduplicate":
      output = executeDeduplicateList(node, edges, allNodes, nodeStates)
      break
    case "merge-lists":
      output = executeMergeLists(node, edges, allNodes, nodeStates)
      break
    case "sort-list":
      output = executeSortList(node, edges, allNodes, nodeStates)
      break
    case "selector":
      output = executeSelector(node, edges, allNodes, nodeStates, ctx.triggerData)
      break
    case "composite":
      output = executeComposite(node, edges, allNodes, nodeStates)
      break
    case "webhook-output":
      output = await executeWebhookOutput(node, edges, allNodes, nodeStates, ctx, listRow)
      break
    case "preview":
      output = executePreview(node, edges, allNodes, nodeStates)
      break
    case "teleport-send":
    case "teleport-receive":
      output = executeTeleporterPassthrough(node, resolvedInputs)
      break
    case "router":
      output = executeRouter(node, edges, allNodes, nodeStates, ctx.triggerData)
      break
    default:
      throw new Error(`Unknown inline node type: ${node.type}`)
  }

  return { output }
}

// ---------------------------------------------------------------------------
// Sync HTTP execution
// ---------------------------------------------------------------------------

/**
 * The calls UGC Creator's and UGC Cards' runners make, on this lane's headers. Every child call
 * carries an idempotency key of its own — the node's key, the call's step and a fingerprint of
 * its request — never the node's key (two children of one node would otherwise be answered as
 * each other): a re-pick of the run sends the same key for the same request, so the route hands
 * back the job it already started instead of buying it again, and a different request (an
 * unpinned creator drawn again) is a job of its own. The node's own calls keep the node's key.
 * A run that is stopping starts nothing new.
 */
/** @internal exported for the step-charge test (R53) only. */
export function ugcDepsFor(node: SimpleNode, ctx: OrchestratorContext, iterationIndex?: number, idempotencyScope: readonly string[] = []): UgcDeps {
  const port = process.env.BACKEND_PORT || process.env.PORT || "8000"
  const base = `http://localhost:${port}`
  const keyOf = (path: string, body: Record<string, unknown>, step?: string) =>
    syncHttpIdempotencyKey(
      ctx.executionId,
      step === undefined ? node.id : `${node.id}:${step}:${computeFingerprint(path, body).slice(0, 16)}`,
      iterationIndex,
      idempotencyScope,
    )
  const call = async (method: "GET" | "POST", path: string, body?: Record<string, unknown>, step?: string) => {
    if (isWorkerDraining()) throw new DrainAbortError()
    if (ctx.cancelled) throw new Error("Execution cancelled")
    const headers = syncLaneHeaders(ctx)
    if (body) {
      headers["Idempotency-Key"] = keyOf(path, body, step)
    } else {
      // A bodyless call: the user rides X-Internal-User-Id alone (auth.ts reads it there).
      delete headers["Content-Type"]
    }
    const res = await loopbackFetch(
      `${base}${path}`,
      { method, headers, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(NODE_TIMEOUT_MS) },
      { label: `UGC call to ${path}` },
    )
    return { status: res.status, text: await res.text() }
  }
  return {
    post: (path, body, step) => call("POST", path, body, step),
    get: (path) => call("GET", path),
    poll: (jobId, nodeType) => pollJobToCompletion(jobId, nodeType, ctx),
    onJobCreated: (jobId) => ctx.onJobCreated?.(node.id, jobId),
    jobCharge: async (jobId) => {
      const { data } = await supabase.from("jobs").select("credits_actual, credits").eq("id", jobId).single()
      const row = data as { credits_actual?: number | null; credits?: number | null } | null
      // R53: plus its settled metered side holds (554) and its settled steps (child jobs),
      // noted so the run's end can count a step that settles later (run-step-charges.ts).
      const credits = await runCreditsFor([{ id: jobId }], ctx.userId)
      noteStepCharges(ctx, jobId, credits)
      return withRunCharges(row?.credits_actual ?? row?.credits ?? 0, jobId, credits)
    },
  }
}

async function executeSyncHttpNode(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  ctx: OrchestratorContext,
  userPromptTemplate?: string,
  edges?: SimpleEdge[],
  allNodes?: SimpleNode[],
  nodeStates?: Record<string, NodeExecutionState>,
  authoredData?: Record<string, unknown>,
  iterationIndex?: number,
  idempotencyScope?: readonly string[],
): Promise<ExecuteNodeResult> {
  const isScene3D = isScene3DAuthoringType(node.type)
  // A UGC Script or UGC Clip: its route answers with a job of its own, which
  // this run stamps, registers and — on a resume — adopts, as the 3D nodes'.
  const isUgcJob = UGC_JOB_TYPES.has(node.type)
  const ownsJob = isScene3D || isUgcJob
  // (Single-shot only: a UGC or 3D job is not a lane the stop rule leaves to
  // finish, so the resume never adopts one for a fan-out iteration.)
  const adopted = ownsJob && iterationIndex === undefined ? takeAdoptedJob(ctx, node.id, undefined, idempotencyScope) : undefined
  if (adopted) {
    ctx.onJobCreated?.(node.id, adopted.jobId)
    if (isScene3D) return pollJobToCompletion(adopted.jobId, node.type, ctx, adopted.usageLogId, adopted.creditsReserved)
    // A UGC job on the clocks its first dispatch started. Its reservation is
    // the route's ceiling, never its charge: the charge is read off the row.
    const adoptedCeilings = nodeCeilings(adopted.budgetMs)
    addBudgetExcess(ctx, adoptedCeilings.excessMs)
    return pollJobToCompletion(adopted.jobId, node.type, ctx, undefined, undefined, adoptedCeilings, adopted.clocks)
  }
  // A UGC Creator or UGC Script with Keep on hands on the result it holds: no
  // call, no charge. A creator whose options wait for a pick keeps nothing.
  if (node.type === "ugc-creator" || node.type === "ugc-script") {
    const kept = ugcKeptOutputs(node.type, node.data)
    if (kept) return { output: { ugcOutputs: kept, ...(node.type === "ugc-creator" && kept.image ? { imageUrl: kept.image } : {}) } }
  }
  // UGC Creator and UGC Cards start child jobs of their own (the images and readings, the two
  // timing jobs): their runners make every call, on this lane's headers.
  if (node.type === "ugc-creator") {
    return runUgcCreator(node, resolvedInputs, ctx, ugcDepsFor(node, ctx, iterationIndex, idempotencyScope), {
      personPicks: ugcPersonPicks(ctx, iterationIndex, idempotencyScope),
      // A creator nobody pinned draws the run's own seed: a re-pick redraws the same creator, and
      // its routes hand back the jobs the first attempt bought.
      runSeed: ugcRunSeed(syncHttpIdempotencyKey(ctx.executionId, node.id, iterationIndex, idempotencyScope)),
    })
  }
  if (node.type === "ugc-cards") {
    return runUgcCards(node, resolvedInputs, ctx, ugcDepsFor(node, ctx, iterationIndex, idempotencyScope))
  }
  // UGC Clips answers in its own call; on a video cut from one recorded speech it first runs the speech, its
  // word timings and its split as child jobs. UGC Finish runs the finish job over the video's clips, or none.
  if (node.type === "ugc-clips") {
    return runUgcClips(node, resolvedInputs, ctx, ugcDepsFor(node, ctx, iterationIndex, idempotencyScope), { nodes: allNodes ?? [], edges: edges ?? [] })
  }
  if (node.type === "ugc-finish-clips") {
    return runUgcFinish(node, resolvedInputs, ctx, ugcDepsFor(node, ctx, iterationIndex, idempotencyScope))
  }
  const route = SYNC_HTTP_ROUTES[node.type]
  if (!route) {
    throw new Error(`No route mapping for sync HTTP node: ${node.type}`)
  }

  // Backend listens on BACKEND_PORT (9000 in Docker), not Railway's PORT (Caddy)
  const port = process.env.BACKEND_PORT || process.env.PORT || "8000"
  const url = `http://localhost:${port}${route}`

  // {Node Label} ref map for typed-primary prompt resolution. Only llm-chat,
  // social-post, and lottie-overlay nodes consume it in buildSyncHttpBody
  // (via computeLlmChatFields / computeNodePrompt / the lottie-overlay case —
  // whose factory presets lean on {variable || default} tokens), so build it
  // lazily for those types only — every other sync-HTTP node passes the
  // empty-map default (buildSyncHttpBody defaults `refMap = new Map()`).
  // Empty when the graph context isn't threaded (direct unit-test entry) —
  // resolvePrompt then skips ref substitution.
  // Save to Collection resolves `{Node}` refs typed into its title / text /
  // link / dedupe key (#1890), so it needs the map only when one of them
  // holds a `{` (it runs once per item of a fan-out).
  const collectionRefs =
    node.type === "collection-write" &&
    (["title", "text", "link", "dedupeKey"] as const).some((key) => {
      const typed = (authoredData ?? node.data)[key]
      return typeof typed === "string" && typed.includes("{")
    })
  const needsRefMap =
    node.type === "llm-chat" || node.type === "lottie-overlay" || collectionRefs ||
    SOCIAL_POST_NODE_TYPES.has(node.type)
  const refMap = needsRefMap
    ? buildNodeRefMap(node.id, { nodes: allNodes, edges, nodeStates })
    : new Map<string, string>()

  // describe-to-picker fans its analyzed JSON out to the picker node types wired
  // to its `picker-json` output — derived identically to the frontend execute
  // path via the SHARED helper so the headless run analyzes the same set.
  const downstreamPickerTypes =
    node.type === "describe-to-picker" && edges && allNodes
      ? pickerFanoutTargets(node.id, edges, allNodes)
      : []

  // Build request body from node data + resolved inputs
  const builtBody = isScene3D
    ? buildScene3DHttpBody(node, resolvedInputs, ctx, {
        settings: ctx.workflowSettings as WorkflowSettings | undefined,
        nodes: allNodes, edges, nodeStates, authoredData,
        viewer: await viewerForNode(node.type, ctx.userId),
      }, userPromptTemplate)
    : buildSyncHttpBody(node, resolvedInputs, ctx, userPromptTemplate, refMap, downstreamPickerTypes, authoredData)
  const body = withCheapLanesOnly(node.type, builtBody, ctx)

  // What the body adds from elsewhere (a scene's entity references), judged
  // like a worker's payload (node-input-links.ts): the route the engine calls
  // is an internal call, which the REST hook leaves to this lane.
  if (judgeNodePayloadLinks(node, resolvedInputs, body, ctx.userId).refusal) throw nodeInputLinkRefusal()

  // Polling sources (Telegram Channel Feed): the ROUTE owns the durable cursor
  // (node_cursors) since PR 2 — it reads and advances the position itself from
  // the workflowId / nodeId the body carries (buildSyncHttpBody), so the
  // editor's single-node Run and a scheduled run move the SAME position and
  // the engine keeps no second copy of the rule.

  // Scrapers copy the featured item's video into the library only when its
  // `video` output is actually wired — videos are the expensive bytes, and an
  // unwired one would just sit in the quota. Same rule as the editors.
  if ((node.type === "meta-ads-scrape" || node.type === "instagram-scrape") && edges) {
    body.ingestVideo = edges.some((e) => e.source === node.id && e.sourceHandle === "video")
  }

  const headers = syncLaneHeaders(ctx)

  // 3D Render Pro is quote-then-run: the run route refuses a body with no
  // `quoteId`, so a headless execution has to obtain one with the SAME body it
  // is about to submit. Two HTTP calls, still ONE paid job — the quote reserves
  // and spends nothing, and its `normalizedInputHash` is what admission
  // re-checks, which is exactly what stops an orchestrated run from executing
  // at a price nothing ever produced.
  //
  // The idempotency key is DERIVED from the execution, not random: a BullMQ
  // re-pick of the same node must resolve to the same run rather than buy a
  // second one.
  if (node.type === "pro-3d-render") {
    const quoted = await loopbackFetch(
      `${url}/quote`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(NODE_TIMEOUT_MS),
      },
      { label: `Sync HTTP call to ${route}/quote` },
    )
    if (!quoted.ok) {
      throw syncHttpCallError(`Sync HTTP call to ${route}/quote`, quoted.status, await quoted.text(), {
        nodeId: node.id, nodeType: node.type, executionId: ctx.executionId,
      })
    }
    const quote = (await quoted.json()) as { quoteId?: unknown }
    if (typeof quote.quoteId !== "string" || quote.quoteId.length === 0) {
      throw new Error(`3D Render Pro quote returned no quoteId`)
    }
    body.quoteId = quote.quoteId
  }
  // A re-pick of the same node (and fan-out iteration) must resolve to the same
  // write, not a second one: the route keys the request on this header.
  if (IDEMPOTENT_SYNC_HTTP_NODES.has(node.type)) {
    headers["Idempotency-Key"] = syncHttpIdempotencyKey(ctx.executionId, node.id, iterationIndex, idempotencyScope)
  }

  // The route's slot is taken here, before the hop, and named in the request
  // (sync-node-slot.ts). The node's own timeout starts only once it is held.
  const response = await withSyncNodeSlot(node, ctx, route, { body, headers }, (laneHeaders) =>
    loopbackFetch(
      url,
      {
        method: "POST",
        headers: { ...headers, ...laneHeaders },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(NODE_TIMEOUT_MS),
      },
      { label: `Sync HTTP call to ${route}` },
    ),
  )

  if (!response.ok) {
    const errorBody = await response.text()
    // A UGC route is the plugin's: a deployment without it answers the
    // router's 404 (the Cloud sentence); a refusal reads as its own message.
    // Any other route's failure reads as a short sentence — its raw reply is
    // kept in the error's internalDetails and the server log, never shown.
    // Either keeps a deployment wallet's reason and offer for the node state, as every lane does.
    if (PLUGIN_SERVED_SYNC_TYPES.has(node.type)) {
      throw Object.assign(new Error(ugcFailure(response.status, errorBody)), routeWalletRefusalFields(response.status, errorBody))
    }
    if (REPLACE_AUDIO_SYNC_TYPES.has(node.type)) {
      throw Object.assign(new Error(replaceAudioFailure(response.status, errorBody)), routeWalletRefusalFields(response.status, errorBody))
    }
    throw syncHttpCallError(`Sync HTTP call to ${route}`, response.status, errorBody, {
      nodeId: node.id, nodeType: node.type, executionId: ctx.executionId,
    })
  }

  const result = await response.json() as Record<string, unknown>

  if (result.jobId) {
    // Stamp `node_id` on the jobs row so the reconcile cron's Path-2 can
    // recover sync-HTTP orphans the same way it does worker-queued ones.
    // Sync-HTTP routes call `buildJobInputData(body, type)` which doesn't
    // know orchestrator-internal context; doing this stamp here covers all
    // ~22 sync-HTTP node types from one call site without touching every
    // route's Zod schema. RMW pattern is safe because input_data is written
    // by the route INSERT then only updated by the worker writing
    // output_data (a different field) — no concurrent writers contend on
    // input_data after this point. Best-effort: a failed stamp only
    // degrades reconciler recovery (back to the 4h abandon threshold for
    // this job), so we log + continue rather than fail the workflow.
    //
    // A job the route owns (the 3D nodes, UGC Script, UGC Clip) is also
    // stamped with this execution — what a run's cancel, a resume
    // (`cancelInFlightChildJobs`, `reconcileNodeStatesFromJobs`) and a fan-out's
    // reuse of finished iterations select its jobs by — and registered with the
    // run (`onJobCreated`: the node's job link and its progress). A UGC route
    // can hand back a job another run made (UGC Clip's finished clip of the
    // same ticket): that job is never re-stamped, and its charge is that run's.
    const stampJobId = result.jobId as string
    if (ownsJob) ctx.onJobCreated?.(node.id, stampJobId)
    let thisRunsJob = true
    try {
      const { data: jobRow } = await supabase
        .from("jobs")
        .select(isUgcJob ? "input_data, workflow_execution_id, status" : "input_data")
        .eq("id", stampJobId)
        .single()
      const row = jobRow as { input_data?: unknown; workflow_execution_id?: unknown; status?: unknown } | null
      if (isUgcJob) thisRunsJob = ugcJobIsThisRuns(row, ctx.executionId)
      if (thisRunsJob) {
        const existing = (row?.input_data as Record<string, unknown>) ?? {}
        await supabase
          .from("jobs")
          .update({
            input_data: {
              ...existing,
              node_id: node.id,
              ...(ownsJob && iterationIndex !== undefined ? { iterationIndex } : {}),
              // Inside a sub-workflow: the path it ran under (decided 2026-12-09), so neither a
              // resume nor the crash recovery hands this job to another instance of the node.
              ...subWorkflowScopeStamp(idempotencyScope),
            },
            ...(ownsJob ? { workflow_execution_id: ctx.executionId } : {}),
          })
          .eq("id", stampJobId)
      }
    } catch (err) {
      console.warn(`[orchestrator] Failed to stamp node_id on sync-HTTP job ${stampJobId}:`, err)
    }
    // Route created a job — poll for completion
    const polled = await pollJobToCompletion(stampJobId, node.type, ctx)
    return thisRunsJob ? polled : { ...polled, creditsUsed: undefined }
  }

  // Normalize generatedText -> text for ai-writer responses
  if (result.generatedText && !result.text) {
    result.text = result.generatedText
  }

  const output = buildNodeOutputFromJobData(result, node.type)

  // Sync result with no job row: surface any credits the route reported so the
  // execution total isn't under-counted (most sync-HTTP nodes return a jobId and
  // take the path above; this covers the rare no-job responders).
  const reportedCredits = result.creditsUsed ?? result.creditsReserved
  return {
    output,
    jobId: result.jobId as string | undefined,
    usageLogId: result.usageLogId as string | undefined,
    creditsUsed: typeof reportedCredits === "number" ? reportedCredits : undefined,
  }
}

// Exported for testing so regression tests can assert sync-HTTP body shape.
/**
 * The LLM knobs an LLM node forwards from its canvas data into the route body.
 *
 * ONE helper rather than a hand-written pair per node type: this used to be 11
 * copies of `llmModel` + `reasoningEffort`, so adding a knob meant remembering
 * all 11. Miss one and that node silently ignores the setting in an
 * orchestrated run while single-node Run honours it — different output AND
 * different billing for the same configuration, with nothing to catch it.
 *
 * `temperature`/`maxTokens` are forwarded unconditionally; routes ignore them
 * unless `advancedMode` is set (see lib/llm-advanced-mode.ts), and a caller
 * that wants its own default simply lists the field again after the spread.
 */
export function llmNodeParams(data: Record<string, unknown>) {
  return {
    llmModel: data.llmModel,
    reasoningEffort: data.reasoningEffort,
    advancedMode: data.advancedMode,
    temperature: data.temperature,
    maxTokens: data.maxTokens,
  }
}

export function buildSyncHttpBody(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  ctx: OrchestratorContext,
  userPromptTemplate?: string,
  refMap: ReadonlyMap<string, string> = new Map(),
  downstreamPickerTypes: ReadonlyArray<string> = [],
  // `node.data` as the author left it, before field mappings wrote into it.
  // Defaults to `node.data` for a direct caller that applied no mappings.
  authoredData?: Record<string, unknown>,
): Record<string, unknown> {
  const data = node.data
  // UNRESOLVED user-typed prompt template — passed through to the internal
  // route, which preserves it via `buildJobInputData` so single-node Run jobs
  // and orchestrated jobs land identical `jobs.input_data.userPrompt` values.
  // Caller (executeNode) captures this BEFORE field-mapping resolution so the
  // raw template (not the resolved/injected version) ends up in the body.
  const userPrompt = userPromptTemplate ?? extractUserPromptTemplate(node)
  const withUserPrompt = <T extends Record<string, unknown>>(body: T): T =>
    userPrompt !== undefined ? ({ ...body, userPrompt } as T) : body

  switch (node.type) {
    case "ai-writer":
      return withUserPrompt({
        systemPrompt: data.systemPrompt || data.template,
        // The one rule (@nodaro/prompts): the orchestrator's empty-input skip asks the same function.
        userInput: computeAiWriterInput(data as Record<string, unknown>, { wired: resolvedInputs.prompt }),
        userId: ctx.userId,
        ...llmNodeParams(data),
        temperature: data.temperature ?? 0.7,
        maxTokens: data.maxTokens ?? LLM_NODE_MAX_TOKENS_DEFAULTS["ai-writer"],
      })

    case "llm-chat": {
      // Typed-primary precedence via the shared helper (same as payload-builder
      // + the frontend executor). override applies to userInput only; each field
      // resolves independently: data.{userInput,systemPrompt} > wired > "".
      const { userInput, systemPrompt } = computeLlmChatFields(data as Record<string, unknown>, {
        override: resolvedInputs.overridePrompt,
        wiredUserInput: resolvedInputs.prompt,
        wiredSystemPrompt: resolvedInputs.systemPrompt,
        refMap,
      })
      return withUserPrompt({
        systemPrompt,
        userInput,
        referenceImageUrls: resolvedInputs.referenceImageUrls,
        referenceVideoUrls: resolvedInputs.referenceVideoUrls,
        referenceAudioUrls: resolvedInputs.referenceAudioUrls,
        // Documents are the node's own links (no node outputs one); the route
        // reads, checks and counts them before it holds anything. Always sent,
        // as the editor's Run does: on a model that reads none the route
        // refuses them (`modality_not_supported`) rather than the node
        // answering about a document it never saw (decided 2026-11-13).
        ...(Array.isArray(data.referenceFileUrls) && data.referenceFileUrls.length ? { referenceFileUrls: data.referenceFileUrls } : {}),
        ...llmNodeParams(data),
        temperature: data.temperature ?? 0.7,
        maxTokens: data.maxTokens ?? LLM_NODE_MAX_TOKENS_DEFAULTS["llm-chat"],
        userId: ctx.userId,
      })
    }

    case "video-composer": {
      // Build assets array from resolved inputs (matches frontend collectMediaAssets)
      const assets: Array<{ id: string; type: string; url: string }> = []
      if (resolvedInputs.referenceImageUrls) {
        for (const url of resolvedInputs.referenceImageUrls) {
          assets.push({ id: `img_${assets.length}`, type: "image", url })
        }
      }
      if (resolvedInputs.videoUrl) {
        assets.push({ id: `vid_${assets.length}`, type: "video", url: resolvedInputs.videoUrl })
      }
      if (resolvedInputs.videoUrls) {
        for (const url of resolvedInputs.videoUrls) {
          assets.push({ id: `vid_${assets.length}`, type: "video", url })
        }
      }
      if (resolvedInputs.audioUrl) {
        assets.push({ id: `aud_${assets.length}`, type: "audio", url: resolvedInputs.audioUrl })
      }
      return withUserPrompt({
        prompt: resolvedInputs.prompt || data.compositionPrompt || data.prompt,
        assets: assets.length > 0 ? assets : undefined,
        videoUrl: resolvedInputs.videoUrl,
        imageUrls: resolvedInputs.referenceImageUrls,
        audioUrl: resolvedInputs.audioUrl,
        fps: data.fps,
        aspectRatio: data.aspectRatio,
        durationSeconds: data.durationSeconds,
        ...llmNodeParams(data),
        userId: ctx.userId,
      })
    }

    case "after-effects":
      return withUserPrompt({
        prompt: resolvedInputs.prompt || data.effectPrompt || data.prompt,
        // Route schema requires `inputVideoUrl`; sending `videoUrl` fails Zod validation.
        inputVideoUrl: resolvedInputs.videoUrl || data.sourceVideoUrl || data.inputVideoUrl,
        fps: data.fps,
        width: data.width,
        height: data.height,
        durationSeconds: data.durationSeconds,
        ...llmNodeParams(data),
        userId: ctx.userId,
      })

    case "lottie-overlay": {
      // Lottie assets come from upstream edges with targetHandle "lottie" (resolved
      // by input-resolver into resolvedInputs.lottieAssets) with a fallback to
      // node data for direct API calls.
      const lottieAssets =
        resolvedInputs.lottieAssets ??
        (data.lottieAssets as Array<{ url: string; name?: string }> | undefined)
      // Resolve {Node Label} / {variable || default} refs on the chosen prompt
      // (factory presets lean on the default-value tokens) — mirrors the
      // frontend executor; executeSyncHttpNode builds refMap for this type.
      const loPrompt = (resolvedInputs.prompt || data.overlayPrompt || data.prompt) as string | undefined
      return withUserPrompt({
        prompt: loPrompt && refMap.size > 0 ? resolveNodeRefs(loPrompt, refMap) : loPrompt,
        // Route schema requires `inputVideoUrl`.
        inputVideoUrl: resolvedInputs.videoUrl || data.sourceVideoUrl || data.inputVideoUrl,
        lottieAssets: lottieAssets && lottieAssets.length > 0 ? lottieAssets : undefined,
        fps: data.fps,
        width: data.width,
        height: data.height,
        durationSeconds: data.durationSeconds,
        ...llmNodeParams(data),
        userId: ctx.userId,
      })
    }

    case "3d-title":
      return withUserPrompt({
        prompt: applyPromptAffixes((resolvedInputs.prompt || data.titlePrompt || data.prompt) as string | undefined, readPromptAffixes(data as Record<string, unknown>), refMap),
        backgroundMediaUrl: resolvedInputs.videoUrl || resolvedInputs.imageUrl || data.backgroundMediaUrl,
        fps: data.fps,
        aspectRatio: data.aspectRatio,
        width: data.width,
        height: data.height,
        durationSeconds: data.durationSeconds,
        backgroundColor: data.backgroundColor,
        ...llmNodeParams(data),
        userId: ctx.userId,
      })

    case "motion-graphics":
      return withUserPrompt({
        prompt: applyPromptAffixes((resolvedInputs.prompt || data.motionPrompt || data.prompt) as string | undefined, readPromptAffixes(data as Record<string, unknown>), refMap),
        fps: data.fps,
        aspectRatio: data.aspectRatio,
        width: data.width,
        height: data.height,
        durationSeconds: data.durationSeconds,
        backgroundColor: data.backgroundColor,
        ...llmNodeParams(data),
        userId: ctx.userId,
      })

    case "image-to-text":
      return withUserPrompt({
        imageUrl: resolvedInputs.imageUrl || data.imageUrl,
        customPrompt: applyPromptAffixes((resolvedInputs.prompt || data.customPrompt || data.prompt) as string | undefined, readPromptAffixes(data as Record<string, unknown>), refMap),
        detailLevel: data.detailLevel || "detailed",
        ...llmNodeParams(data),
        userId: ctx.userId,
      })

    case "describe-to-picker":
      return {
        imageUrl: resolvedInputs.imageUrl || data.imageUrl,
        targetPickers: downstreamPickerTypes,
        instructions: data.instructions,
        ...llmNodeParams(data),
        userId: ctx.userId,
      }

    case "suno-style-boost":
      return withUserPrompt({
        // Typed content resolves {Label} refs (parity with the editor's Final view
        // and the frontend executor); a wired prompt arrives already resolved.
        content: applyPromptAffixes(
          (resolvedInputs.prompt as string | undefined) ||
            (() => {
              const typed = (data.content || data.prompt) as string | undefined
              return typed && refMap.size > 0 ? resolveNodeRefs(typed, refMap) : typed
            })(),
          readPromptAffixes(data as Record<string, unknown>),
          refMap,
        ),
        userId: ctx.userId,
      })

    case "qa-check":
      return withUserPrompt({
        content: resolvedInputs.prompt || data.content,
        checkType: data.checkType || "content",
        provider: data.provider || "claude",
        threshold: data.threshold ?? 0.7,
        ...llmNodeParams(data),
        userId: ctx.userId,
      })

    case "image-critic":
      return withUserPrompt({
        imageUrl: resolvedInputs.imageUrl,
        referenceImageUrl: resolvedInputs.referenceImageUrl,
        prompt: applyPromptAffixes(resolvedInputs.prompt ?? (data.prompt as string | undefined), readPromptAffixes(data as Record<string, unknown>), refMap),
        mode: data.mode,
        threshold: data.threshold,
        ...llmNodeParams(data),
        workflowId: ctx.workflowId ?? undefined,
        userId: ctx.userId,
      })

    case "collection-write": {
      // One record per call: the item the node received on `in` (JSON text
      // from a json wire, or plain text), the mapped title / text / link /
      // dedupe key, the picture and the video wired in. The link field is
      // `link` on the node (the Copilot deny-list locks node-data keys ending
      // in url); the route takes it as `link` too.
      // Only a real address rides along as a medium: a fan-out guess that put
      // something else into imageUrl must not become a 400 for the whole item.
      const media: Array<{ type: "image" | "video"; url: string }> = []
      if (isCollectionUrl(resolvedInputs.imageUrl)) media.push({ type: "image", url: resolvedInputs.imageUrl })
      if (isCollectionUrl(resolvedInputs.videoUrl)) media.push({ type: "video", url: resolvedInputs.videoUrl })
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined)
      // A `{Node}` reference TYPED into one of the four fields resolves to that
      // node's output, as in a caption: `{name || fallback}` gives the fallback
      // when the node has nothing, and an unknown name stays as typed. A value a
      // field mapping wrote is upstream DATA, so a `{` in it is sent untouched:
      // only a field still equal to what the author typed is resolved (#1890).
      // Mirror of the editor's collection-write block (execute-node.ts).
      // Resolved even when no upstream node produced anything (an empty map),
      // so `{name || fallback}` still gives its fallback. A resolved value can
      // be far longer than what was typed, so it is held to the route's limit
      // (fitCollectionField, the rule the editor applies too).
      const authored = authoredData ?? data
      const typedField = (key: "title" | "text" | "link" | "dedupeKey") => {
        const value = str(data[key])
        if (value === undefined || authored[key] !== data[key]) return value
        const resolved = str(resolveNodeRefs(value, refMap))
        return resolved === undefined || resolved === value ? resolved : fitCollectionField(key, resolved)
      }
      return {
        collectionId: data.collectionId,
        item: resolvedInputs.overridePrompt ?? resolvedInputs.prompt,
        title: typedField("title"),
        text: typedField("text"),
        link: typedField("link"),
        dedupeKey: typedField("dedupeKey"),
        ...(media.length > 0 ? { media } : {}),
        // "Mark the item as used": the saved item was a Read Collection row — stamp that row after the save.
        markSourceUsed: data.markSourceUsed === true,
        executionId: ctx.executionId,
        workflowId: ctx.workflowId ?? undefined,
        nodeId: node.id,
        userId: ctx.userId,
      }
    }

    case "collection-read":
      // Reads by the node's own settings; nothing is wired in.
      return {
        collectionId: data.collectionId,
        windowAmount: data.windowAmount,
        windowUnit: data.windowUnit,
        limit: data.limit,
        order: data.order,
        textFormat: data.textFormat,
        ...(typeof data.usage === "string" ? { usage: data.usage } : {}),
        workflowId: ctx.workflowId ?? undefined,
        nodeId: node.id,
        userId: ctx.userId,
      }

    case "inspiration-read":
    case "competitor-read":
      // Reads by the node's own settings; nothing is wired in. A day is sent
      // only in day mode, with the timezone the editor stored when it was picked.
      return {
        ...(node.type === "competitor-read" ? { competitorId: data.competitorId, role: data.role } : { tag: data.tag }),
        platform: data.platform,
        period: data.period,
        windowAmount: data.windowAmount,
        windowUnit: data.windowUnit,
        ...(data.period === "day" ? { day: data.day, timezone: data.timezone } : {}),
        limit: data.limit,
        order: data.order,
        workflowId: ctx.workflowId ?? undefined,
        nodeId: node.id,
        userId: ctx.userId,
      }

    case "save-to-storage":
      // No user-typed prompt — operates on upstream URLs only.
      return {
        mediaUrl: resolvedInputs.videoUrl || resolvedInputs.imageUrl || resolvedInputs.audioUrl,
        filename: data.filename,
        userId: ctx.userId,
      }

    case "instagram-post":
    case "tiktok-post":
    case "youtube-upload":
    case "linkedin-post":
    case "x-post":
    case "facebook-post":
    case "telegram-post":
    case "publish-social": {
      // Platform: the 7 legacy nodes derive it from node.type; the unified
      // `publish-social` node derives it from the chosen connection
      // (data.platform), which the config panel writes alongside connectionId.
      const platform = (data.platform as string | undefined) ?? SOCIAL_NODE_TO_PLATFORM[node.type]
      const mediaUrl = resolvedInputs.videoUrl || resolvedInputs.imageUrl || resolvedInputs.audioUrl
      // Auto-detect Telegram action and collect all connected media
      let action = data.action as string
      let mediaItems: Array<{ type: string; url: string }> | undefined
      if (platform === "telegram") {
        const items: Array<{ type: "photo" | "video"; url: string }> = []
        if (resolvedInputs.imageUrl) items.push({ type: "photo", url: resolvedInputs.imageUrl })
        if (resolvedInputs.videoUrl) items.push({ type: "video", url: resolvedInputs.videoUrl })

        if (items.length >= 2) {
          action = "send-media-group"
          mediaItems = items
        } else if (items.length === 1) {
          action = items[0].type === "video" ? "send-video" : "send-photo"
        } else if (resolvedInputs.audioUrl) {
          action = "send-audio"
        } else {
          action = "send-message"
        }
      } else if (action === "post-carousel" && resolvedInputs.mediaItems?.length) {
        mediaItems = resolvedInputs.mediaItems
      }
      // Typed-primary caption resolution via the shared helper
      // (NODE_PROMPT_CANDIDATE_FIELDS maps each per-platform type → ["caption"]).
      // The wired caption arrives as
      // resolvedInputs.caption (input-resolver routes a text upstream into
      // `caption` for social nodes, not `prompt`); fall back to `prompt`
      // defensively. override carries the list fan-out per-item value.
      const caption = computeNodePrompt(node.type, data as Record<string, unknown>, {
        wired: resolvedInputs.caption ?? resolvedInputs.prompt,
        override: resolvedInputs.overridePrompt,
        refMap,
      })
      return withUserPrompt({
        platform,
        action,
        connectionId: data.connectionId,
        caption,
        mediaUrl,
        mediaItems,
        title: data.title,
        description: data.description,
        tags: data.tags,
        privacy: data.privacy,
        tiktok: data.tiktok,
        aiGenerated: data.aiGenerated,
        madeForKids: data.madeForKids,
        categoryId: data.categoryId,
        chatId: data.chatId,
        parseMode: data.parseMode,
        userId: ctx.userId,
      })
    }

    case "telegram-channel-feed":
      return withUserPrompt({
        channel: (data.channel as string) || resolvedInputs.prompt || "",
        // The route owns the position: it reads node_cursors for this
        // workflow + node and advances it to the highest post emitted. The
        // editor's legacy cursor (data.lastSeenId) rides as a one-shot seed for
        // a node that never ran statefully.
        mode: "poll",
        workflowId: ctx.workflowId ?? undefined,
        nodeId: node.id,
        sinceId: typeof data.lastSeenId === "number" ? data.lastSeenId : undefined,
        limit: typeof data.limit === "number" ? data.limit : undefined,
        userId: ctx.userId,
      })

    case "web-scrape": {
      // Default to google-search — cheapest SKU, avoids the max-cost fallback.
      const actor = (data.actor as string | undefined) ?? "google-search"
      const upstreamText = resolvedInputs.prompt

      const body: Record<string, unknown> = {
        actor,
        userId: ctx.userId,
      }
      if (actor === "content-crawler") {
        body.url = (data.url as string) || upstreamText
        body.mode = data.mode || "page"
      } else if (actor === "google-search") {
        body.query = (data.query as string) || upstreamText
        body.maxResults = data.maxResults
        body.countryCode = data.countryCode
      } else if (actor === "rss") {
        // Same shape as content-crawler but resolved via direct fetch, not Apify.
        body.url = (data.url as string) || upstreamText
        body.resultsLimit = data.resultsLimit
      } else {
        body.target = (data.target as string) || upstreamText
        body.resultsLimit = data.resultsLimit
      }
      return withUserPrompt(body)
    }

    case "site-capture":
      // The same body the editor sends (site-capture-execute.ts): the page typed on the node, else the
      // first web address in the text wired into `in`, and the stills count clamped to the route's bounds.
      return withUserPrompt({
        url: siteCapturePageUrl(data.url, resolvedInputs.prompt),
        maxStills: siteCaptureMaxStills(data.maxStills),
        userId: ctx.userId,
      })

    case "meta-ads-scrape": {
      // The same ONE mapping the editor's buildMetaAdsScrapeParams uses: the
      // keyword (search) or the page list (pages) falls back to the upstream
      // text so a Prompt / list node can drive the scrape; advertiser picks
      // run as their Page urls (the route knows only search / pages).
      const body: Record<string, unknown> = {
        ...metaAdsScrapeWireSources(data, resolvedInputs.prompt),
        count: data.count,
        period: data.period,
        activeStatus: data.activeStatus,
        countryCode: data.countryCode,
        platforms: Array.isArray(data.platforms) ? data.platforms : undefined,
        formats: Array.isArray(data.formats) ? data.formats : undefined,
        // No featuredIndex: a run features its FIRST result. The saved index
        // points into the previous run's results, and the editor resets it to
        // 0 on every completion — sending it featured (and copied the video
        // of) a different item than the node then shows.
        // Copy every ad's video (the expensive bytes) — opt-in node setting,
        // independent of the featured-video-when-wired rule below.
        ingestAllVideos: data.ingestAllVideos === true ? true : undefined,
        // Optional per-ad AI analysis — priced into the same identifier the
        // route's guard resolves, so the node's quote and the reservation agree.
        analyze: data.analyze === true ? true : undefined,
        analysisModel: typeof data.analysisModel === "string" && data.analysisModel ? data.analysisModel : undefined,
        analysisFocus: typeof data.analysisFocus === "string" && data.analysisFocus.trim() ? data.analysisFocus : undefined,
        userId: ctx.userId,
      }
      return withUserPrompt(body)
    }

    case "instagram-scrape": {
      // Targets (profiles / hashtags / post links) are typed one per line, or
      // arrive as the upstream text so a Prompt / List node can drive the scrape.
      const mode = instagramScrapeMode(data.mode)
      const own = splitInstagramTargets(data.targets, mode)
      const targets = own.length > 0 ? own : splitInstagramTargets(resolvedInputs.prompt, mode)
      const body: Record<string, unknown> = {
        mode,
        targets,
        count: data.count,
        period: data.period,
        formats: Array.isArray(data.formats) ? data.formats : undefined,
        // No featuredIndex: a run features its FIRST result. The saved index
        // points into the previous run's results, and the editor resets it to
        // 0 on every completion — sending it featured (and copied the video
        // of) a different item than the node then shows.
        ingestAllVideos: data.ingestAllVideos === true ? true : undefined,
        analyze: data.analyze === true ? true : undefined,
        analysisModel: typeof data.analysisModel === "string" && data.analysisModel ? data.analysisModel : undefined,
        analysisFocus: typeof data.analysisFocus === "string" && data.analysisFocus.trim() ? data.analysisFocus : undefined,
        userId: ctx.userId,
      }
      return withUserPrompt(body)
    }

    case "reduce": {
      // Fan-in node — `resolvedInputs.inputs` is populated by the input-resolver's
      // FAN_IN_NODE_TYPES branch with the upstream listResults (or a single
      // upstream output wrapped as `[output]`). The strategy + its config come
      // straight from node data; strategyConfig falls back to {} so the route's
      // Zod default applies cleanly. workflowId is informational — forwarded
      // so the route's `extractWorkflowId` can attribute the standalone job to
      // the parent workflow for execution-history display.
      return {
        strategyId: (data.strategyId as string | undefined) ?? "concat",
        strategyConfig: (data.strategyConfig as Record<string, unknown> | undefined) ?? {},
        inputs: resolvedInputs.inputs ?? [],
        workflowId: ctx.workflowId ?? undefined,
        userId: ctx.userId,
      }
    }

    // UGC Script, UGC Clips and UGC Clip: the bodies of the shared UGC wires
    // (the editor's own), each with the run's user; a missing input throws its
    // sentence here, before any call.
    case "ugc-script":
    case "ugc-clips":
    case "ugc-clip":
      return buildUgcSyncBody(node, resolvedInputs, ctx)

    // Replace Audio: the shared client body (@nodaro/render-rules), with the
    // run's user; a missing or doubled input throws its sentence before any call.
    case "replace-audio":
      return buildReplaceAudioSyncBody(node, resolvedInputs, ctx)

    // UGC Creator and UGC Cards never reach here: their runners make every
    // call (ugc-sync-nodes.ts), so there is no single body to build.
    case "ugc-creator":
    case "ugc-cards":
      throw new Error(`${node.type} makes its own calls; it has no single request body`)

    default: {
      // P14/W9 guard: the default case spreads the WHOLE node data into the
      // loopback body — and `workflowId` in a request body is a payer
      // selector at the billing hook (rung 1). This case is UNREACHABLE
      // today (every sync-HTTP type has a named case above); the strip is
      // pure future-proofing for the day a new type falls through carrying
      // such a key — it becomes a plain dropped field, never a payer lever,
      // and an author who wants it must route it deliberately. (The
      // internal lane also strips rung 1 wholesale — this is defense in
      // depth at the producer.) The run's own id rides ctx, never node data.
      const { workflowId: _neverAPayerSelector, ...safeData } = data as Record<string, unknown>
      return withUserPrompt({ ...safeData, userId: ctx.userId } as Record<string, unknown>)
    }
  }
}

// ---------------------------------------------------------------------------
// Worker-queued execution
// ---------------------------------------------------------------------------

/**
 * Compute the BASE-then-markup credit override for a Seedance 2 reference-video
 * run, or `undefined` when the override doesn't apply (non-seedance-2 provider,
 * or no reference videos wired).
 *
 * The orchestrator reserves credits by `modelIdentifier` alone, and the seeded
 * `-ref` composite only encodes the per-8s OUTPUT rate. KIE actually bills
 * `unit × (input_video_duration + output_duration)` for these runs, and
 * `commit_credits` can only refund — never up-charge — so we must reserve the
 * FULL scaled amount up front. This mirrors the route's `computeCredits` hook
 * (A2): the SAME shared helper ffprobes the reference videos and returns BASE
 * (0%-markup) credits, then we apply `cost_markup_percent` ONCE here exactly
 * the way `credit-guard-impl.ts` does for the route — `reserveCredits` uses an
 * explicit `creditOverride` verbatim (no further markup), whereas its DB-lookup
 * path returns an already-marked-up cost. Applying markup here keeps the
 * orchestrated reservation numerically identical to the single-node route path
 * (no double-markup, no metered recompute).
 *
 * The ee billing helper is loaded via DYNAMIC `import()` so this CORE engine
 * file never statically depends on `ee/` for it — `tools/check-ee-imports.mjs`
 * stays clean (the same escape hatch the credit-guard shim uses).
 */
/**
 * The reference-clip probe for a run the gate did not probe (no declared
 * bound) but whose reservation is scaled by input seconds — the Seedance 2
 * family. `undefined` for every other payload, so the DAG's behaviour for them
 * is byte-identical.
 */
async function probeRefVideosForReservation(payload: Record<string, unknown>): Promise<number[] | undefined> {
  const provider = payload.provider as string | undefined
  const referenceVideoUrls = payload.referenceVideoUrls
  if (!billsReferenceVideoSeconds(provider) || !Array.isArray(referenceVideoUrls) || referenceVideoUrls.length === 0) {
    return undefined
  }
  return probeRefVideoDurations({ provider: provider as string, referenceVideoUrls })
}

/**
 * Video-utility nodes (Trim, Loop, Combine, Assemble Narrated Video) are priced
 * by the length or count of what they make. The workflow run reserves what the
 * single-node route charges for the same request — one mapping,
 * lib/video-utility-credits.ts — instead of the node's flat one-unit row,
 * which priced a two-minute trim like a five-second one. Each unit at the
 * node's own row, the row its quote reads. Trim, Loop and Combine Videos
 * reserve the units `stampVideoUtilityLength` measured from their clips.
 */
async function computeVideoUtilityCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  const measuredUnits = videoUtilityReserveUnits(jobName, payload)
  const base = measuredUnits !== undefined ? await videoUtilityMeasuredBaseCredits(jobName, measuredUnits) : await videoUtilityChargeBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * Mask Composite is priced per started 5 s of its foreground: the workflow run
 * reserves what the route's guard charges — the one-unit row times the units
 * `stampMaskCompositeLength` measured — instead of the one-unit row alone.
 * Undefined for every other job.
 */
async function computeMaskCompositeCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  const units = maskCompositeReserveUnits(jobName, payload)
  if (units === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(await maskCompositeBaseCredits(units), await getAppSettings(), modelIdentifier)
}

/**
 * Video Overlay with a video layer is priced per started 5 s of its base: the
 * workflow run reserves what the route's guard charges — the `video-overlay:video`
 * row times the units `stampVideoOverlayLength` measured, marked up at that row
 * (the id the reservation is keyed on, `videoOverlayReserveId`). Undefined for
 * an image-only run (its flat row prices it) and every other job.
 */
async function computeVideoOverlayCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
): Promise<number | undefined> {
  const units = videoOverlayReserveUnits(jobName, payload)
  const reserveId = videoOverlayReserveId(jobName, payload)
  if (units === undefined || reserveId === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(await videoOverlayBaseCredits(units), await getAppSettings(), reserveId)
}

/**
 * LTX 2.3 Pro Extend is priced per second added. The workflow run reserves what
 * the route's guard charges for the same request — the per-second row times
 * the seconds the payload sends (lib/ltx-extend-credits.ts) — instead of the
 * per-second row alone. Undefined for every other job.
 */
export async function computeLtxExtendCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  if (jobName !== "extend-video" || payload.provider !== "ltx-2.3-pro") return undefined
  const base = await ltxExtendBaseCredits(payload.duration)
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * Seedance 2.5 Extend is charged per second sent and added. The workflow run
 * reserves what the route's guard charges for the same request — its
 * resolution's two-second row × (seconds sent + seconds added) ÷ 2, on the
 * source length `stampSeedanceExtendSource` measured (the whole 10-second
 * window when it could not), marked up once at that row. Undefined for every
 * other job.
 */
export async function computeSeedanceExtendCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  const base = await seedanceExtendStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * A lip-sync model charged per second of its audio at a rate (OmniHuman 2.0)
 * is priced at the rate's row × the seconds `stampLipSyncInputs` measured —
 * what the route's guard charges for the same audio (`lipSyncRateBaseCredits`)
 * — instead of the one-second row alone. Undefined for every other job. A
 * rate run that reached here unmeasured is refused, never priced at a guess.
 */
export async function computeLipSyncRateCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  if (jobName !== "lip-sync") return undefined
  const rate = lipSyncAudioRateOf(payload.provider, payload.resolution)
  if (!rate) return undefined
  const billed = stampedLipSyncBilledSeconds(payload)
  if (billed === undefined) throw new Error("lip-sync: a per-second-rate run reached its reservation without its measured audio")
  const base = await lipSyncRateBaseCredits(rate, billed)
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * Motion Transfer is priced at the row `stampMotionTransferInput` chose: a
 * per-second rate row × the units it stamped, rounded up once, marked up once
 * at the row — what the route's guard holds for the same video. Undefined for
 * every other job and for a run charged a floor row (Wan Animate; its stamped
 * row prices it).
 */
export async function computeMotionTransferRateCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  reserveId: string,
): Promise<number | undefined> {
  const base = await motionTransferStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), reserveId)
}

/**
 * Video to Video on HappyHorse Edit, and on Wan 2.7 VideoEdit past its flat
 * row, is priced at its four-second row × the units `stampVideoToVideoClipInput`
 * stamped from the clip's length, rounded up once, marked up once at the row —
 * what the route's guard holds for the same clip. Undefined for every other job
 * and model, and for a Wan 2.7 VideoEdit run charged its flat row (its stamped
 * row prices it).
 */
export async function computeVideoToVideoClipCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  reserveId: string,
): Promise<number | undefined> {
  const base = await videoToVideoStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), reserveId)
}

/**
 * Audio Isolation is priced per started ten seconds of its audio: the
 * per-10-second row × the units `stampAudioIsolationInput` read, rounded up
 * once, marked up once at the row — what the route's guard holds for the same
 * audio. Undefined for every other job.
 */
export async function computeAudioIsolationCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  reserveId: string,
): Promise<number | undefined> {
  const base = await audioIsolationStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), reserveId)
}

/**
 * Voice Changer is priced per started ten seconds of the audio it revoices:
 * the per-10-second row × the units `stampVoiceChangerInput` read, rounded up
 * once, marked up once at the row — what the route's guard holds for the same
 * audio. Undefined for every other job.
 */
export async function computeVoiceChangerCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  reserveId: string,
): Promise<number | undefined> {
  const base = await voiceChangerStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), reserveId)
}

/**
 * LTX 2.3 Pro Retake is priced per second of the replaced window. The workflow
 * run reserves what the route's guard charges for the same request — the
 * per-second row times the window the payload sends (lib/ltx-retake-credits.ts)
 * — instead of the flat `video-retake` row it used to. Undefined for every
 * other job.
 */
export async function computeLtxRetakeCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  if (jobName !== "video-retake") return undefined
  const base = await ltxRetakeBaseCredits(payload.retake_duration)
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * Text to Speech / Text to Dialogue are priced by length (decided 2026-10-06):
 * the model's per-100-characters row × started hundreds of the text this payload
 * sends, at least 8 units — exactly what the route's guard charges for the same
 * request (lib/speech-credits.ts is the one counter and reader), marked up once
 * at the MODEL id's margin. Undefined for every other job, and for every speech
 * job while SPEECH_LENGTH_PRICING_ENABLED is off: the flat DB row then reserves
 * as it always has. Gated on the explicit jobName, not a payload heuristic; the
 * flag is consulted only for a speech job, so no other job's reservation reads it.
 */
export async function computeSpeechCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  // One function for every seam that holds a payload — this orchestrator and
  // the pipeline services: lib/speech-estimate.ts :: speechChargeOverride.
  return speechChargeOverride(jobName, payload, modelIdentifier)
}

/**
 * The one call a worker-queued metered LLM job makes for certain, built from
 * its payload with the SAME request builder the worker sends it with
 * (`buildScriptRequest`, `buildLottieRequest`) — so the DAG's hold and the
 * route's hold for the same settings are one figure. Undefined for every
 * other job. (The Scene3D nodes run through their route, which reserves.)
 */
function meteredLlmPlannedCall(
  jobName: string,
  payload: Record<string, unknown>,
): { feature: MeteredLlmFeature; call: LlmPlannedCall } | undefined {
  const cheapLanesOnly = payload.cheapLanesOnly === true
  if (jobName === "generate-script") {
    const request = buildScriptRequest({
      prompt: typeof payload.prompt === "string" ? payload.prompt : "",
      sceneCount: payload.sceneCount as number | undefined,
      tone: payload.tone as string | undefined,
      targetDuration: payload.targetDuration as number | undefined,
      provider: payload.provider as ScriptProvider | undefined,
      llmModel: payload.llmModel as string | undefined,
      reasoningEffort: payload.reasoningEffort as string | undefined,
      advanced: payload.advanced as LlmAdvancedInput | undefined,
      brief: { styleGuide: payload.styleGuide as string | undefined },
      lanes: { cheapLanesOnly },
    })
    return { feature: "generate-script", call: { modelId: request.modelId, request, cheapLanesOnly } }
  }
  if (jobName === "motion-graphics-lottie") {
    const request = buildLottieRequest({ ...(payload as unknown as MotionGraphicsLottiePayload), cheapLanesOnly })
    return { feature: "motion-graphics-lottie", call: { modelId: request.modelId, request, cheapLanesOnly } }
  }
  return undefined
}

/**
 * The metered hold of a worker-queued LLM node (D1, A5): `{ chargeId,
 * holdCredits }` — `<feature>:<model>` and the marked-up one-attempt hold,
 * from the ONE hold formula the route guard reserves through
 * (`llmHoldForCalls`). Undefined when the job is not a metered LLM job, and
 * under the rollback (the payload's tier id then reserves exactly as before).
 * Throws `LlmUnpricedModelError` for a model with no price on a lane it may be
 * served on — refused before any reservation.
 */
export async function computeLlmMeteredHold(
  jobName: string,
  payload: Record<string, unknown>,
): Promise<{ chargeId: string; holdCredits: number } | undefined> {
  const planned = meteredLlmPlannedCall(jobName, payload)
  if (!planned || !hasCredits() || !llmMeteredPricing()) return undefined
  const { llmHoldForCalls } = await import("../../ee/billing/llm-billing-impl.js")
  return llmHoldForCalls(planned.feature, [planned.call])
}

/** A refusal the metered reservation raises itself, with its stable code (kept through the reservation catch). */
function meteredReserveRefusal(message: string, errorCode: string): Error {
  return Object.assign(new Error(message), { errorCode, meteredRefusal: true as const })
}

/**
 * A Topaz video upscale holds its output-gigapixel ceiling — the unit's row ×
 * the units `stampTopazVideoUpscale` stamped, marked up once at the unit id
 * (the route's guard holds the same) — and is charged the units Replicate
 * reports when it completes. Undefined for every other job.
 */
async function computeTopazVideoCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  const base = await topazVideoStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * A Nodaro Video Upscale holds exactly its charge: its tier's row × the billed
 * seconds `stampNodaroVideoUpscale` measured ÷ 4, rounded up once, marked up
 * once at the tier's row (the route's guard holds the same). Undefined for
 * every other job.
 */
async function computeNodaroVideoUpscaleCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  reserveId: string,
): Promise<number | undefined> {
  const base = await nodaroVideoUpscaleStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), reserveId)
}

/**
 * A Topaz image upscale whose output costs more by its size than by its tier:
 * the one-unit row × its size units (`stampTopazImageSize`), marked up once at
 * the tier id — what the route's guard charges. Undefined otherwise.
 */
async function computeTopazImageCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  const base = await topazImageStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
}

/**
 * A Seedance draft finalize whose draft had a reference VIDEO bills input +
 * output seconds, which its per-second `-ref` row cannot express alone — the
 * stamped plan's exact base, marked up once at the stamped id (the same basis
 * the route's guard uses). Undefined for every other job, and for a no-ref
 * finalize (its stamped row prices it).
 */
async function computeSeedanceDraftFinalizeCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
): Promise<number | undefined> {
  const base = await seedanceDraftFinalizeStampedBaseCredits(jobName, payload)
  if (base === undefined) return undefined
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(base, await getAppSettings(), seedanceDraftFinalizeReserveId(jobName, payload) ?? "")
}

async function computeSeedance2RefVideoCreditOverride(
  payload: Record<string, unknown>,
  probedDurationsSec?: number[],
  modelIdentifier = "",
): Promise<number | undefined> {
  const provider = payload.provider as string | undefined
  // Priced on the clips the provider bills as reference video: on Kling 4.0
  // or Flash a character's video subject is not one (decided 2026-11-14). The
  // duration gate above still read every sent clip.
  const priced = pricedRefVideoInput({ provider, referenceVideoUrls: payload.referenceVideoUrls, characterReferences: payload.characterReferences, durationsSec: probedDurationsSec })
  const referenceVideoUrls = priced.referenceVideoUrls
  if (!billsReferenceVideoSeconds(provider) || !Array.isArray(referenceVideoUrls) || referenceVideoUrls.length === 0) {
    return undefined
  }
  const pricedDurationsSec = priced.durationsSec ? [...priced.durationsSec] : undefined

  const { seedance2RefVideoBaseCreditsFromUrls, seedance2RefVideoBaseCreditsFromDurations, pricedWithStoredRows } =
    await import("../../ee/billing/seedance2-ref-video-credits.js")
  const priceArgs = {
    provider: provider as string,
    resolution: (payload.resolution as string | undefined) ?? "720p",
    // The seconds the run RENDERS when the node carries no duration — the
    // provider's own default, the same source the identifier's tier reads
    // (#1397: a literal 5 under-reserved seedance-2-5's 8s render).
    outputDurationSec: pricedOutputDurationSec(provider as string, payload.duration as number | string | undefined),
    // Auto (-1) is the edit shape: its hold follows the longest reference clip.
    requestedDuration: payload.duration,
    // The RESOLVED declaration: the 2b+ stamp ran before this, so the payload
    // carries a declared type or no key. A declared `reference` with an
    // automatic length holds the worst case, not the edit's.
    referenceTaskType: payload.referenceTaskType,
    // Gemini Omni Video and Flash 1.2: the node's trim decides what is billed.
    videoTrim: { start: payload.videoTrimStart, end: payload.videoTrimEnd },
  }
  // Probe once, use twice (R15) — the duration gate above already ffprobed
  // this payload for any provider with a declared bound, so the DEBIT prices
  // from the very array the CHECK read (NaN entries included, still charged at
  // the worst case). No stash => no gate ran for this provider => probe here.
  const refBaseCredits = pricedDurationsSec
    // A model priced on its own ladder (Wan 3.0) reads the admin's rows, as the routes do.
    ? await pricedWithStoredRows((rowBase) => seedance2RefVideoBaseCreditsFromDurations({ ...priceArgs, durationsSec: pricedDurationsSec, rowBase }))
    : await seedance2RefVideoBaseCreditsFromUrls({
        ...priceArgs,
        referenceVideoUrls: referenceVideoUrls as unknown[],
      })
  // The HDR add-on (Kling 4.0) rides on top as its own line on the output
  // seconds, as the routes hold it (`withVideoHdrAddon`).
  const baseCredits = refBaseCredits + await payloadHdrAddonBaseCredits(payload)

  // Apply the markup ONCE, at this identifier's effective percent — the same
  // helper credit-guard-impl.ts applies to a route reservation and the
  // count-based commit applies to the settlement, so all three share a basis.
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(baseCredits, await getAppSettings(), modelIdentifier)
}

/** The HDR add-on's BASE credits for a video payload (0 on an SDR run). */
function payloadHdrAddonBaseCredits(payload: Record<string, unknown>): Promise<number> {
  return videoHdrAddonBaseCredits({
    provider: payload.provider as string | undefined,
    duration: payload.duration as number | string | undefined,
    resolution: payload.resolution as string | undefined,
    dynamicRange: payload.dynamicRange,
  })
}

/**
 * The hold of an HDR video run with no reference video (Kling 4.0, decided
 * 2026-11-22): the clip's own row plus the HDR add-on's row on the output
 * seconds, marked up ONCE at the clip's identifier, exactly as the routes
 * reserve it. `undefined` on every SDR run and every other job, so their hold
 * is the identifier's price as before. A reference-video run's HDR rides on
 * {@link computeSeedance2RefVideoCreditOverride} instead.
 */
async function computeVideoHdrCreditOverride(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string,
): Promise<number | undefined> {
  if (jobName !== "image-to-video" && jobName !== "text-to-video") return undefined
  const hdrBase = await payloadHdrAddonBaseCredits(payload)
  if (hdrBase <= 0) return undefined
  const { getModelCreditBaseCost } = await import("../../ee/billing/credits.js")
  const clipBase = (await getModelCreditBaseCost(modelIdentifier)).creditCost
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(clipBase + hdrBase, await getAppSettings(), modelIdentifier)
}

/**
 * Compute the BASE-then-markup credit override for a MiniMax Hailuo 3 run, or
 * `undefined` when the override doesn't apply (non-h3 provider, or no
 * reference videos AND ≤5 input images — the seeded duration composite
 * already prices those). Sibling of computeSeedance2RefVideoCreditOverride
 * above with the same markup mechanics, but two billable dimensions instead
 * of one: the run is billed `unit × (input_video + output)` seconds AND each
 * input image beyond the first 5. The billable image count is derived through
 * the SAME shared input resolver the KIE provider layer uses (frames fold
 * into the reference pool in reference mode), so reserve == what ships.
 */
async function computeMinimaxH3CreditOverride(
  payload: Record<string, unknown>,
  probedDurationsSec?: number[],
  modelIdentifier = "",
): Promise<number | undefined> {
  const provider = payload.provider as string | undefined
  if (!isMinimaxH3Provider(provider)) return undefined

  const { minimaxH3BaseCreditsFromUrls, minimaxH3BaseCreditsFromDurations, minimaxH3BillableRefImageCount, MINIMAX_H3_FREE_INPUT_IMAGES } =
    await import("../../ee/billing/minimax-h3-credits.js")
  const refVideos = Array.isArray(payload.referenceVideoUrls) ? (payload.referenceVideoUrls as unknown[]) : []
  const refImageCount = minimaxH3BillableRefImageCount({
    referenceImageUrls: Array.isArray(payload.referenceImageUrls) ? (payload.referenceImageUrls as unknown[]) : undefined,
    firstFrameUrl: payload.imageUrl,
    lastFrameUrl: payload.endFrameUrl,
    referenceVideoUrls: refVideos,
    referenceAudioUrls: Array.isArray(payload.referenceAudioUrls) ? (payload.referenceAudioUrls as unknown[]) : undefined,
  })
  if (refVideos.length === 0 && refImageCount <= MINIMAX_H3_FREE_INPUT_IMAGES) return undefined

  const h3PriceArgs = {
    outputDurationSec: pricedOutputDurationSec(provider as string, payload.duration as number | string | undefined),
    referenceImageCount: refImageCount,
    resolution: payload.resolution,
  }
  // Probe once, use twice (R15) — same contract as the seedance twin above.
  const baseCredits = probedDurationsSec
    ? minimaxH3BaseCreditsFromDurations({ ...h3PriceArgs, durationsSec: probedDurationsSec })
    : await minimaxH3BaseCreditsFromUrls({ ...h3PriceArgs, referenceVideoUrls: refVideos })

  // Apply the markup ONCE at this identifier's effective percent — same helper
  // as the route reservation (credit-guard-impl.ts) and the seedance twin.
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  return applyServiceMarkup(baseCredits, await getAppSettings(), modelIdentifier)
}

/**
 * Compute the CLAMPED-then-markup credit override for a generate-video-pro
 * dispatch, or `undefined` when the payload isn't one (every other node
 * type). Mirrors `computeSeedance2RefVideoCreditOverride` above — same
 * reasoning: `generate-video-pro`'s flat modelIdentifier
 * (STATIC_CREDIT_COSTS["generate-video-pro"] = 10, the multi-mode fee-base
 * only) does NOT capture the real reservation, which depends on the
 * requested duration's split/segment math (`computeGenerateVideoProPricing`
 * in ee/billing/generate-video-pro-credits.ts). Reserving the flat fee-base
 * would under-reserve every multi-segment run — see the payload-builder
 * NOTE at case "generate-video-pro" for why that reservation logic does NOT
 * live there.
 *
 * CLAMPS FIRST: the orchestrator DAG path never runs the (not-yet-built)
 * single-node route's Zod clamp, so THIS is the clamp. `payload.duration` is
 * rewritten to the pricing helper's `clampedDurationSec` and
 * `payload.proPricing` is stamped with the full breakdown BEFORE this
 * returns — both mutations land on the SAME object reference the caller
 * already holds (`buildResult.payload`), so the enqueued worker payload
 * (built from that reference after this call) never asks the private-plugin
 * engine to generate more video than what was actually priced.
 *
 * The ee billing helper is loaded via DYNAMIC `import()` so this CORE engine
 * file never statically depends on `ee/` for it — `tools/check-ee-imports.mjs`
 * stays clean (same escape hatch `computeSeedance2RefVideoCreditOverride`
 * uses). `pricing` stays `unknown` in the return type for the same reason:
 * even a type-only static import of the ee module's interface would trip the
 * textual import guard.
 */
/**
 * Image Overlay: base + 2 per extra platform render (`variants`). Mirrors the
 * route's creditGuard computeCredits so a workflow run reserves what a single
 * node run would. Undefined for every other job.
 */
export function computeImageOverlayCreditOverride(payload: Record<string, unknown>): number | undefined {
  if (payload?.jobName !== "image-overlay" && payload?.type !== "image-overlay") return undefined
  return imageOverlayCredits(Array.isArray(payload.variants) ? payload.variants : undefined)
}

/**
 * A workflow run's routed Pro pricing as the engine receives it: the host
 * holds it here (the override), so the send token is bound now to the job and
 * its user (`proPricing.route.token`). Without a job to bind to, no token: the
 * run's segments cannot be sent on the route (they fail, refunded), never sent
 * on a quote.
 */
function boundRoute<R extends { quote: string }>(route: R, bind: { jobId: string; userId: string } | undefined): R & { token?: string } {
  const token = bind ? bindRowlessRouteToken(route.quote, { parentJobId: bind.jobId, userId: bind.userId }) : undefined
  if (bind && !token) throw new Error("The video route reservation could not be verified")
  return token ? { ...route, token } : route
}

export async function computeGenerateVideoProCreditOverride(
  payload: Record<string, unknown>,
  modelIdentifier = "",
  /** The job that holds the run and its user: a routed run's segments are sent with a token bound to them. */
  bind?: { jobId: string; userId: string },
): Promise<{ override: number; pricing: unknown } | undefined> {
  if (payload?.jobName !== "generate-video-pro" && payload?.type !== "generate-video-pro") return undefined

  const { computeGenerateVideoProPricing } = await import("../../ee/billing/generate-video-pro-credits.js")
  const pricing = await computeGenerateVideoProPricing({
    provider: String(payload.provider ?? "seedance-2"),
    resolution: String(payload.resolution ?? "720p"),
    durationSec: Number(payload.duration ?? GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC),
    // Context-tail override (helper clamps to [2,5]; undefined → default 2).
    ...(typeof payload.contextTailSec === "number" ? { tailSec: payload.contextTailSec } : {}),
    // Segment levers (2026-08-03): the DAG path must forward BOTH, or its
    // reserve diverges from the plugin route's for the same payload
    // (preferredSegmentSec was silently dropped here before — levered DAG
    // runs over-reserved at the maxSeg padding).
    ...((payload.segmentMode === "short" || payload.segmentMode === "long" || payload.segmentMode === "max") ? {segmentMode:payload.segmentMode} : {}),
    ...(Array.isArray(payload.sourceSegmentDurations) ? {sourceSegmentDurations:payload.sourceSegmentDurations as number[]} : {}),
    ...(payload.segmentMode ? {aspectRatio:typeof payload.aspectRatio === "string" && payload.aspectRatio !== "adaptive" ? payload.aspectRatio : "16:9", ...(payload.anchorMode === "none" ? {anchorsSeeded:true} : {})} : {}),
    ...(typeof payload.preferredSegmentSec === "number" ? { preferredSegmentSec: payload.preferredSegmentSec } : {}),
    ...(Array.isArray(payload.segmentDurations) && payload.segmentDurations.length > 0
      ? { segmentDurations: payload.segmentDurations as number[] }
      : {}),
    // Render method (2026-08-03): only the "keyframes" opt-in is forwarded —
    // absent/"extend" must leave the pricing args (and thus the reserve)
    // byte-identical to pre-renderMethod runs.
    ...(payload.renderMethod === "keyframes" ? { renderMethod: "keyframes" as const } : {}),
    // The audio the run sends each segment: each is priced at the audio its
    // model renders from it (gvpSegmentAudio).
    ...(typeof payload.generateAudio === "boolean" ? { generateAudio: payload.generateAudio } : {}),
  })

  // DAG clamp (spec §5/§6 — the route's Zod clamp never runs on this path).
  payload.duration = pricing.clampedDurationSec
  payload.proPricing = pricing

  // PLAN-ONLY reserves the plan fee only (mirror of the plugin route's own
  // computeCredits: max(2, feeBase)) — the engine makes zero provider calls in
  // this mode and commits the reserved amount at completion, so reserving
  // reserveBase here would bill the full video price for a plan.
  const base = payload.planOnly === true ? Math.max(2, pricing.feeBase) : pricing.reserveBase
  // Markup ONCE at this identifier's effective percent (credit-guard-impl.ts's helper).
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  // A model the admin routed for the service: the run holds the routed price and
  // its segments carry the route's token (`proPricing.route`), as on the plugin's own route.
  if (payload.planOnly !== true) {
    const { routedGenerateVideoProPricing } = await import("../../ee/billing/video-route-planned.js")
    const route = await routedGenerateVideoProPricing(pricing, {
      ...(payload.extendVideoUrl ? { hasOpeningVideo: true } : {}),
      provider: String(payload.provider ?? "seedance-2"), resolution: String(payload.resolution ?? "720p"),
      renderMethod: String(payload.renderMethod ?? "extend"),
      generateAudio: typeof payload.generateAudio === "boolean" ? payload.generateAudio : undefined,
    }, true)
    if (route) {
      payload.proPricing = { ...pricing, route: boundRoute(route, bind) }
      return { override: route.reserveChargedCredits, pricing: payload.proPricing }
    }
  }
  const override = applyServiceMarkup(base, await getAppSettings(), modelIdentifier)
  return { override, pricing }
}

/**
 * Compute the PROBE-AT-RESERVE credit override for an edit-video-pro
 * dispatch, or `undefined` when the payload isn't one / isn't a "replace"
 * (edit-mode reserves nothing in v1 — "mode: edit" is reserved for a future
 * version, see `EditVideoProPricing`'s doc comment). Sibling of
 * `computeGenerateVideoProCreditOverride` above, but with a materially
 * different money model: generate-video-pro trusts the client's requested
 * duration, while edit-video-pro PROBES the source video server-side
 * (`computeEditVideoProPricing` in ee/billing/edit-video-pro-credits.ts,
 * itself built on the `seedance2RefVideoBaseCreditsFromUrls` "never
 * under-reserve" precedent) so the resolution tier, the tail edge, and both
 * MIN_REF floors are knowable on a successful probe — reserve == commit
 * exactly in that case; a failed probe worst-cases (top catalog tier, both
 * edges assumed present) so it can only ever OVER-reserve.
 *
 * CLAMPS FIRST, same as gvp: the orchestrator DAG path never runs the
 * (not-yet-built) single-node route's Zod span refine, so THIS is the clamp.
 * `payload.spanStart`/`payload.spanEnd` are rewritten to the pricing helper's
 * `spanStartSec`/`spanEndSec` and `payload.proPricing` is stamped with the
 * full breakdown BEFORE this returns — both mutations land on the SAME
 * object reference the caller already holds (`buildResult.payload`), so the
 * enqueued worker payload (built from that reference after this call) never
 * asks the private-plugin engine to replace more of the source than what was
 * actually priced.
 *
 * `spanExceedsSource` (the requested span reaches past the probed source's
 * actual length) THROWS before any reservation math runs at all — unlike a
 * plain clamp, asking the engine to replace footage that doesn't exist is a
 * user input error, not a money-rounding detail, so the whole dispatch fails
 * fast with a descriptive message instead of silently reserving for (and
 * later replacing) less video than requested.
 *
 * The probe's ONLY input is `payload.videoUrl` (the payload's own resolved
 * video source) — a client-supplied `sourceDurationSec` display hint (the
 * source `<video>` element's `loadedmetadata` duration, cached on node data
 * for the span slider's UI range) is NEVER read here. Trusting a client
 * duration hint for money would let a stale/spoofed value under-reserve.
 *
 * Same dynamic-`import()` / `pricing: unknown` escape hatch as gvp — see its
 * doc comment above for why (`tools/check-ee-imports.mjs` boundary).
 */
export async function computeEditVideoProCreditOverride(
  payload: Record<string, unknown>,
  modelIdentifier = "",
  /** The job that holds the run and its user: a routed run's segments are sent with a token bound to them. */
  bind?: { jobId: string; userId: string },
): Promise<{ override: number; pricing: unknown } | undefined> {
  if (payload?.jobName !== "edit-video-pro" && payload?.type !== "edit-video-pro") return undefined
  if (((payload.mode as string | undefined) ?? "replace") !== "replace") return undefined

  const { computeEditVideoProPricing } = await import("../../ee/billing/edit-video-pro-credits.js")
  const spanStart = Number(payload.spanStart ?? 0)
  const pricing = await computeEditVideoProPricing({
    provider: String(payload.provider ?? "seedance-2"),
    sourceUrl: typeof payload.videoUrl === "string" ? payload.videoUrl : undefined,
    spanStart,
    spanEnd: Number(payload.spanEnd ?? spanStart + 8),
  })
  if (pricing.spanExceedsSource) {
    throw new Error(
      `edit-video-pro: the span end (${payload.spanEnd}s) is beyond the end of the source video (${pricing.probe?.durationSec.toFixed(1)}s)`,
    )
  }
  // DAG clamp (the route's Zod refines never run on this path): stamp the
  // PRICED span back so the engine never replaces more than what was reserved.
  payload.spanStart = pricing.spanStartSec
  payload.spanEnd = pricing.spanEndSec
  payload.proPricing = pricing

  // A model the admin routed for Edit Video Pro: the routed hold and the token its segments carry.
  const { routedEditVideoProPricing } = await import("../../ee/billing/video-route-admission.js")
  const route = await routedEditVideoProPricing(String(payload.provider ?? "seedance-2"), pricing, true)
  if (route) {
    payload.proPricing = { ...pricing, route: boundRoute(route, bind) }
    return { override: route.reserveChargedCredits, pricing: payload.proPricing }
  }
  // Markup ONCE at this identifier's effective percent (credit-guard-impl.ts's helper).
  const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
  const override = applyServiceMarkup(pricing.reserveBase, await getAppSettings(), modelIdentifier)
  return { override, pricing }
}

/**
 * The restriction gate of a worker node (lib/content-restriction-gate.ts): a
 * file an administrator restricted after a complaint is not an input to any
 * job. A refusal deletes the placeholder row, like every refusal of the
 * stage, and fails the node with `content_restricted` and the one sentence.
 */
async function refuseRestrictedInput(jobId: string, input: Record<string, unknown>, userId: string | undefined): Promise<void> {
  if (!(await restrictedInputKey(input, { userId }))) return
  await supabase.from("jobs").delete().eq("id", jobId)
  const refused = new Error(CONTENT_RESTRICTED_MESSAGE) as Error & { errorCode?: string }
  refused.errorCode = "content_restricted"
  throw refused
}

/**
 * The workflow engine's content-guard check (lib/content-guard.ts): a refusal
 * deletes the placeholder row and fails the node with the guard's sentence.
 * Before the reservation, so nothing is charged and nothing is refunded.
 */
async function refuseProhibitedPayload(
  jobId: string,
  input: Record<string, unknown>,
  userId: string | undefined,
  jobType: string,
): Promise<void> {
  if (!hasContentGuard()) return
  const block = refuseProhibitedContent(subjectOfInputData(input), { lane: "workflow-payload", userId, jobType })
  if (!block) return
  await supabase.from("jobs").delete().eq("id", jobId)
  throw new JobBlockedError(block)
}

async function executeWorkerNode(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  ctx: OrchestratorContext,
  edges?: SimpleEdge[],
  allNodes?: SimpleNode[],
  nodeStates?: Record<string, NodeExecutionState>,
  userPromptTemplate?: string,
  iterationIndex?: number,
  // `node.data` before `resolveFieldMappings` rewrote it — see the snapshot in
  // `executeNode`. Handed to buildPayload as `PayloadBuildContext.authoredData`
  // so its §4.6 settle pass can tell an authored prompt field from a mapped one.
  authoredData?: Record<string, unknown>,
  listRow?: number,
  // The sub-workflow path the node runs under (`executeNode`'s idempotency
  // scope); empty or undefined at the top level. Stamped on the job and keyed
  // on for adoption (decided 2026-12-09).
  idempotencyScope?: readonly string[],
): Promise<ExecuteNodeResult> {
  // 0. Adoption: a prior orchestrator attempt's in-flight job for THIS node —
  // or for THIS iteration of a fan-out (decided 2026-12-09) — that must not be
  // re-run: its provider call already went out (audit A2: a cancel+re-run
  // would pay the provider a second time for the same content; a started run
  // the stop rule leaves to finish would be paid for twice), or it is a
  // budgeted render whose worker is still heartbeating (Track 0.11 follow-up:
  // a re-run would restart hours of render from zero). Poll it to completion
  // instead of creating a new job. The adopted job keeps its original credit
  // reservation (committed on completion / refunded on failure by the normal
  // lifecycle), and the reconcile system owns its terminal outcome if its
  // worker is gone — so the poll below sees a terminal status, or gives up at
  // its ceilings through the stop rule (the job left to finish, charged) like
  // any dispatch's poll. Which jobs are adopted: cancelInFlightChildJobs.
  // A node inside a sub-workflow takes only its own instance's job (its path).
  const adopted = takeAdoptedJob(ctx, node.id, iterationIndex, idempotencyScope)
  if (adopted) {
    console.log(
      `[orchestrator/resume] node ${node.id}${iterationIndex === undefined ? "" : ` iteration ${iterationIndex}`}: ` +
      `adopting in-flight job ${adopted.jobId} (provider already paid) — polling instead of re-running`,
    )
    ctx.onJobCreated?.(node.id, adopted.jobId)
    // Same ceilings the original dispatch had: the budget the adopted job's
    // row declares (`cancelInFlightChildJobs` reads it through the registry).
    // A live render's clocks also start where the original dispatch's did
    // (`adopted.clocks`), so no re-pick hands it a fresh budget.
    const adoptedCeilings = nodeCeilings(adopted.budgetMs)
    addBudgetExcess(ctx, adoptedCeilings.excessMs)
    try {
      return await pollJobToCompletion(
        adopted.jobId, node.type, ctx, adopted.usageLogId, adopted.creditsReserved, adoptedCeilings, adopted.clocks,
        adopted.watchDeadSend === true,
      )
    } catch (err) {
      if (!(err instanceof DeadSendReplacedError)) throw err
      // Its send died before its task id came back: failed and refunded by
      // the poll. The step runs fresh below — unless the run was stopped, has
      // already ended, or its status cannot be read: then nothing new starts
      // (decided 2026-12-09). An ended run's attempt then writes no status over
      // the end it has (`ctx.runAlreadyEnded`, read at the level boundary).
      const next = await afterDeadSend(ctx)
      if (next === "stopped") throw deadSendStoppedError()
      if (next === "ended") {
        ctx.runAlreadyEnded = true
        throw deadSendRunEndedError()
      }
      if (next === "unknown") throw deadSendStatusUnreadError()
      console.warn(`[orchestrator/resume] node ${node.id}${iterationIndex === undefined ? "" : ` iteration ${iterationIndex}`}: adopted job ${adopted.jobId} never started — running it fresh`)
    }
  }

  // 0b. Video Analysis given a post's LINK (from a trigger, a mapping or the
  // field): its length before any row or reservation, so the run is priced by
  // the post's own bucket, and a live or over-long post is refused for free.
  const postDurationSec = await videoAnalysisPostDuration(node, resolvedInputs)
  if (postDurationSec !== null) resolvedInputs = { ...resolvedInputs, videoDuration: postDurationSec }

  // 0c. A palette / moodboard the node's stored direction names
  // (`colorLook: "palette:<id>"`, `style: "moodboard:<id>"`): resolved through
  // the route's own resolver BEFORE any jobs row, so one that is not the
  // workflow owner's or the runner's fails the node with nothing created or
  // reserved. The builder is synchronous, so the result rides the build ctx.
  const userDirection = await userDirectionForNode(node, ctx)

  // 1. Create placeholder job record (we need the jobId for payload building).
  // `node_id` is recorded in `input_data` so the reconcile cron can map a
  // `jobs` row back to its owning node even when the orchestrator died
  // before `ctx.onJobCreated` got to persist `node_states[X].jobId`. Without
  // this, a mid-flight orchestrator crash leaves the execution stuck and
  // eventually marked "orphaned" even though the child job succeeded.
  const isUploadDescendant = ctx.uploadDescendantIds?.has(node.id) ?? false
  const { data: job, error: jobError } = await insertInternalJob("orchestrator", {
    workflow_id: null,
    workflow_execution_id: ctx.executionId,
    user_id: ctx.userId,
    status: "pending",
    input_data: { type: node.type, node_id: node.id, ...(iterationIndex !== undefined ? { iterationIndex } : {}), ...subWorkflowScopeStamp(idempotencyScope) },
    job_type: node.type,
    // An Apply EDL preview (proxy) is private on every lane (F1). The node's
    // data already carries this run's overrides (merged before seeding).
    ...((isUploadDescendant || isPreviewRender(node.type, node.data.quality)) && { force_private: true }),
  }, { billingContext: ctx.billingContext })

  // A registered job policy refused this generation at the REQUEST gate (spec
  // 2026-09-03-job-policy-hook-design §5.3, D4): no row, no reservation, no
  // provider call. Rethrow the coded error instead of collapsing it into the
  // generic "Failed to create job" below — that is what carries the policy's
  // own user-safe message onto `nodeStates[nodeId].error` and lets
  // `sendInternalError` answer 422 (not 500) on any route that surfaces this
  // run's failure.
  if (jobError?.blocked) {
    throw new JobBlockedError(jobError.blocked)
  }

  if (jobError || !job) {
    throw new Error(`Failed to create job for node ${node.id}: ${jobError?.message ?? "unknown"}`)
  }

  const jobId = job.id

  // Notify orchestrator so jobId is visible in nodeStates immediately
  ctx.onJobCreated?.(node.id, jobId)

  // 2. Build payload (needs jobId)
  // buildPayload may THROW for a structurally-invalid node (e.g. the
  // ai-avatar / cinematic-avatar payload validators reject a workflow/app/MCP
  // input that bypassed the route Zod). The pending jobs row was already
  // inserted above, so delete it on throw before propagating — mirrors the
  // reservation catch below so a validation failure never leaves an orphan
  // pending row for the reconciler to sweep.
  const settings = ctx.workflowSettings as WorkflowSettings | undefined
  // No admin lookup unless this node type is hidden from users (the common
  // path resolves synchronously to the user view).
  const viewer = await viewerForNode(node.type, ctx.userId)
  // Edit Plan per started minute (decided 2026-10-07): asked only for an
  // edit-plan node — the standalone orchestrator learns it from this
  // container's API (cached, fails closed to the steps).
  const editPlanPerMinute = node.type === "edit-plan" ? await editPlanPerMinuteActive() : false
  let buildResult: BuiltPayload
  try {
    // Speaker View's face tracks (P3.9): the app's labels (the rename map, the
    // corrections, and — from the stored body — the region match) and the
    // Speaker Frames job behind them, read here because the builder is
    // synchronous. Nothing is read without a `tracks` wire.
    const speakerViewTracks = node.type === "speaker-view" ? await speakerViewTracksOfRun(node, resolvedInputs, ctx.userId) : undefined
    // Speaker View fed a bare video (decided 2026-10-11, D16): the clip's real
    // length and size, measured once here, behind the checks that cost nothing.
    const speakerViewClip = node.type === "speaker-view" ? await speakerViewClipOfRun(node, resolvedInputs) : undefined
    // The voice lock (B4c): the builder is synchronous, so the gender of each
    // voice a speech node dispatches is looked up here, from the node as the
    // build sees it, and handed in. A node a plugin serves runs on the plugin's
    // handler, past the plugin's own route: its voices are read with the reader
    // its plugin declares (under a lock only) and handed in too. Under a lock
    // the builder refuses a voice it finds unresolved, and a plugin speech node
    // whose voices nobody could read (fail-closed). No lock, or no voice:
    // nothing is read.
    const pluginNodeVoices = await pluginVoicesTheBuildDispatches(node, resolvedInputs, edges)
    const voiceGenders = await resolveVoiceGenders(
      [...voicesTheBuildDispatches(node, resolvedInputs, edges), ...(pluginNodeVoices ?? [])],
      { userId: ctx.userId },
    )
    // "auto" on a model without a native auto keeps the photo's shape. The
    // builder is synchronous, so `buildPayloadWithSourceSize` reads the size of
    // the photo the build sends first, through the same probe the image routes
    // use, and hands it to the build — or builds without it when no photo is
    // sent or its size cannot be read, and "auto" snaps as it always has.
    buildResult = await buildPayloadWithSourceSize(
      node,
      jobId,
      resolvedInputs,
      undefined,
      {
        settings,
        nodes: allNodes,
        edges,
        nodeStates,
        authoredData,
        viewer,
        // A one-off voice clone runs only on its runner's own consent (decided 2026-11-13).
        ...(ctx.userId ? { runUserId: ctx.userId } : {}),
        listRow,
        editPlanPerMinute,
        ...(speakerViewTracks ? { speakerViewTracks } : {}),
        ...(speakerViewClip ? { speakerViewClip } : {}),
        ...(voiceGenders ? { voiceGenders } : {}),
        ...(pluginNodeVoices ? { pluginNodeVoices } : {}),
        ...(userDirection ? { userDirection } : {}),
      },
    )
  } catch (err) {
    await supabase.from("jobs").delete().eq("id", jobId)
    throw err instanceof Error
      ? err
      : new Error(`Failed to build payload for ${node.type}: ${String(err)}`)
  }
  const { jobName, queueName } = buildResult
  // `let`: the reference task type stamp (2b+) and the Seedance draft-finalize
  // stamp (2b'++) rebind the payload to a copy, and the reference task type
  // stamp rebinds the id when the length it resolves moves the price. Every
  // reader below — the reservation, its preflight, the overrides, the usage
  // log — reads these two bindings, never the build's own payload or id.
  let { payload, modelIdentifier } = buildResult

  // 1b. What the build added from elsewhere (an entity's reference pictures, a
  // preset's), judged like the node's inputs were at dispatch: before the
  // restriction gate below and the reservation, the placeholder row going with
  // a refusal (node-input-links.ts).
  if (judgeNodePayloadLinks(node, resolvedInputs, payload, ctx.userId).refusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    throw nodeInputLinkRefusal()
  }

  // 2. The restriction gate, FIRST: a file an administrator restricted after
  // a complaint is not an input to any job, and not fetched by the steps
  // below either (the soundtrack render reads the first audio clip into a new
  // file, the duration probes read every reference clip). The placeholder row
  // goes with the refusal, like every refusal of this stage; the payload
  // write further down asks once more, as a backstop.
  await refuseRestrictedInput(jobId, { ...resolvedInputs, ...payload }, ctx.userId)

  // 2.1. The content guard, on the built payload: the placeholder row carried
  // none of this content past the insert funnel, and the prompt funnel saw only
  // what its assembly point handled. The row goes with a refusal; nothing has
  // been reserved yet (lib/content-guard.ts).
  await refuseProhibitedPayload(jobId, { ...resolvedInputs, ...payload }, ctx.userId, node.type)

  // 2a. Audio soundtrack — the DAG twin of the routes'
  // `applyAudioSoundtrackPreHandler`: on a model that takes reference audio
  // only as voice samples (Kling 4.0), the first clip becomes a reference video
  // carrying it (lib/audio-soundtrack.ts), BEFORE the reference checks, the
  // reservation and input_data below, so all of them read the run as sent.
  const soundtrack = await applyAudioSoundtrack(payload, ctx.userId)
  if (!soundtrack.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(soundtrack.message) as Error & { errorCode?: string }
    err.errorCode = "validation_error"
    throw err
  }
  if (soundtrack.applied) payload = soundtrack.request

  // 2a'. An edit takes the one clip it edits (HappyWan, decided 2026-12-09):
  // the DAG twin of the routes' `refuseEditSourceVideosPreHandler`, asked on
  // the payload as sent, before any clip is probed or anything is reserved.
  const editVideoCount = Array.isArray(payload.referenceVideoUrls)
    ? payload.referenceVideoUrls.filter((u) => typeof u === "string" && u.trim().length > 0).length
    : 0
  const editProblem = editSourceProblem(payload.provider as string | undefined, payload.referenceTaskType, editVideoCount)
  if (editProblem) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(editProblem) as Error & { errorCode?: string }
    err.errorCode = "too_many_references"
    throw err
  }
  // ... and never at a size the model renders only on a new clip (HappyWan Prime's 4K, decided 2026-12-19).
  const editSizeProblem = editResolutionProblem(payload.provider as string | undefined, payload.referenceTaskType, editVideoCount, payload.resolution)
  if (editSizeProblem) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(editSizeProblem) as Error & { errorCode?: string }
    err.errorCode = "validation_error"
    throw err
  }

  // ... and a Gemini Omni run with more source clips or pictures than the model takes: the DAG twin of the
  // routes' `refuseGeminiOmniInputsPreHandlerFor`. A text-to-video job sends no start frame.
  const omniInputProblem = geminiOmniInputProblem({
    provider: payload.provider as string | undefined,
    imageCount: Array.isArray(payload.referenceImageUrls) ? payload.referenceImageUrls.filter(Boolean).length : 0,
    videoCount: editVideoCount,
    hasStartFrame: jobName !== "text-to-video" && Boolean(payload.imageUrl),
  })
  if (omniInputProblem) {
    await supabase.from("jobs").delete().eq("id", jobId)
    throw Object.assign(new Error(omniInputProblem), { errorCode: "too_many_references" })
  }

  // 2a''. An image run's video reference (Nano Banana 3, decided 2026-12-23):
  // the DAG twin of the image routes' preHandler, through the SAME core check —
  // what the run states (payload-builder judged it already) and then the file,
  // read once (container, length, size, picture), before anything is reserved.
  if ((jobName === "generate-image" || jobName === "image-to-image") && Array.isArray(payload.referenceVideoUrls) && payload.referenceVideoUrls.length > 0) {
    const imageRunModel = (typeof payload.model === "string" && payload.model.length > 0 ? payload.model : payload.provider) as string | undefined
    const videoRefusal = await imageVideoReferenceRefusal({
      models: [...(getEffectiveProviders(node.data as Record<string, unknown>) ?? []), imageRunModel],
      videoUrls: payload.referenceVideoUrls.filter((u): u is string => typeof u === "string"),
      masked: jobName === "image-to-image" && typeof payload.maskUrl === "string" && payload.maskUrl.length > 0,
      onProbeFailure: (err) => console.warn("[node-executor] image video reference: ffprobe failed; refusing the run:", err),
    })
    if (videoRefusal) {
      await supabase.from("jobs").delete().eq("id", jobId)
      throw Object.assign(new Error(videoRefusal.message), { errorCode: videoRefusal.code })
    }
  }

  // 2b. Reference-video duration gate — the DAG twin of the routes'
  // `validateRefVideoDurationPreHandler`, through the SAME core helper.
  //
  // Without it a workflow / published-app run with an out-of-bounds reference
  // clip reserved credits, dispatched, and only then collected the provider's
  // reject ("video duration 52838 ms, expected [2000, 15000] ms") — taking the
  // rest of the run with it. Runs in EVERY edition and BEFORE the reservation
  // block below (which is itself gated on hasCredits()): this is input
  // validation, not a credit feature.
  //
  // The placeholder jobs row exists at this point, so it is deleted on
  // rejection exactly like the buildPayload catch above does — the throw
  // therefore leaves NO jobs row, no usage log and no reservation. The coded
  // error rides `errorCode` into the node state the way a mapped billing
  // refusal does, while `message` (a finished user-facing sentence) is what the
  // orchestrator stores in `nodeStates[node.id].error`.
  if (payload.provider === "pixverse-v7") {
    const count = (value: unknown) => Array.isArray(value) ? value.length : 0
    const counts = {
      images: count(payload.referenceImageUrls),
      videos: count(payload.referenceVideoUrls),
      audio: count(payload.referenceAudioUrls),
      frames: payload.imageUrl ? 1 : 0,
    }
    const problem = videoReferencesOverLimitProblem(payload.provider, counts) ?? pixverseFusionProblem(payload.prompt, counts)
    if (problem) {
      await supabase.from("jobs").delete().eq("id", jobId)
      throw Object.assign(new Error(problem), { errorCode: "validation_error" })
    }
  }
  const refVideoCheck = await probeAndCheckRefVideoDurations({
    provider: payload.provider as string | undefined,
    referenceVideoUrls: payload.referenceVideoUrls,
    // A video subject's clip is seated among the reference videos (payload
    // builder, seatCharacterVideos) and held to its own length bound too.
    characterReferences: payload.characterReferences,
    // A provider that caps the clips and the output together (Wan 3.0, 30 s)
    // is refused here with the routes' own sentence, before the reservation.
    outputDurationSec: typeof payload.provider === "string"
      ? pricedOutputDurationSec(payload.provider, payload.duration as number | string | undefined)
      : undefined,
  })
  if (!refVideoCheck.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(refVideoCheck.message) as Error & { errorCode?: string }
    err.errorCode = refVideoCheck.code ?? "video_too_long"
    throw err
  }
  // ... and a Gemini Omni edit whose trim starts where its clip has ended: the
  // DAG twin of the route's `refuseTrimPastSourceEndPreHandler`.
  const omniTrim = { start: payload.videoTrimStart, end: payload.videoTrimEnd }
  const trimProblem = geminiOmniTrimProblem({ provider: payload.provider as string | undefined, clipSec: refVideoCheck.durationsSec?.[0], trim: omniTrim })
  if (trimProblem) {
    await supabase.from("jobs").delete().eq("id", jobId)
    throw Object.assign(new Error(trimProblem), { errorCode: "validation_error" })
  }
  // Same gate for a provider's reference-AUDIO contract (format + length,
  // VIDEO_REF_AUDIO_RULES — Vidu Q4 takes MP3 only, 3-12s each): the route's
  // preHandler runs the very same core check, so single-node, workflow and app
  // runs refuse a clip the provider would reject before anything is reserved.
  const refAudioCheck = await probeAndCheckRefAudio({
    provider: payload.provider as string | undefined,
    // A Seedance Lip Sync run sends its voice line as reference audio 1.
    referenceAudioUrls: sentReferenceAudioUrls({
      provider: payload.provider,
      referenceAudioUrls: payload.referenceAudioUrls,
      audioUrl: payload.audioUrl,
      lipSync: node.type === "lip-sync",
    }),
  })
  if (!refAudioCheck.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(refAudioCheck.message) as Error & { errorCode?: string }
    err.errorCode = refAudioCheck.code
    throw err
  }
  // Same gate for a one-off voice clone's recordings (Gemini 3.8 Flash, decided 2026-11-13): the routes judge
  // them before their hold through the same reader (`lib/voice-replica.ts`), so a workflow or app run refuses a
  // recording KIE would not take (not a WAV, over 10 MB, a reference outside 10–30 s, an unreachable link)
  // before anything is reserved. The worker judges them again and sends its own scratch copies.
  for (const replica of payloadReplicas(payload)) {
    try {
      await readReplica(replica)
    } catch (err) {
      if (!(err instanceof ReplicaRecordingError)) throw err
      await supabase.from("jobs").delete().eq("id", jobId)
      const refusal = new Error(err.message) as Error & { errorCode?: string }
      refusal.errorCode = err.code
      throw refusal
    }
  }
  // Reused by the reservation below so a legal set is ffprobed ONCE per run (R15).
  // The gate probes only a provider with a DECLARED bound. A Seedance
  // reference run on a provider without one still needs the probe — for its
  // reservation here and for the settlement that reads the very same numbers
  // off the job — so probe it once now rather than leaving the pricer to probe
  // privately and the settlement to probe again.
  const refVideoDurationsSec = refVideoCheck.durationsSec ?? (await probeRefVideosForReservation(payload))

  // 2b+. A requested reference task type (the video lanes request the node's
  // setting; the Video to Video node's Seedance edit requests `edit`), resolved
  // by the routes' own rule now that the clips are measured — BEFORE input_data,
  // the reservation and the queued payload below, which all read this `payload`
  // and this `modelIdentifier`. Undeclared → no key at all. A resolution that
  // moves the length is re-priced from the lane's own price arguments, so the
  // reservation is for the length that runs; without them the run goes out as
  // built, undeclared (lib/seedance-task-type-stamp.ts). A payload that requests
  // nothing is the same object at the same id.
  const taskTypeRun = stampSeedanceReferenceTaskTypeForRun(
    { payload, modelIdentifier, videoCreditIdArgs: buildResult.videoCreditIdArgs },
    refVideoDurationsSec,
  )
  if (taskTypeRun.droppedUnpriced) {
    console.warn(
      `[node-executor] ${node.type} node ${node.id}: its reference task type would change the length the run is priced at, ` +
      "but the build carried no price arguments — sent undeclared, as built",
    )
  }
  payload = taskTypeRun.payload
  modelIdentifier = taskTypeRun.modelIdentifier

  // 2b+'. Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast — decided 2026-11-23): the payload
  // builder marks a run of such a model with an audio clip; measure the clip by the routes' own rule
  // (`measureDrivingAudio`) and stamp the run it prices — the length sent, the resolution, the row —
  // BEFORE input_data, the free-credit check and the reservation below, which all read this payload
  // and this id. A clip the route would refuse leaves no jobs row, like the gates above.
  const drivingAudioRun = await stampDrivingAudioRun(payload, modelIdentifier, ctx.userId, node.type === "lip-sync" ? { face: true } : {})
  if (!drivingAudioRun.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(drivingAudioRun.message) as Error & { errorCode?: string }
    err.errorCode = drivingAudioRun.code
    throw err
  }
  payload = drivingAudioRun.payload
  modelIdentifier = drivingAudioRun.modelIdentifier
  // The free-credit check judges an audio-to-video run from this measurement only, never from the payload.
  const drivingAudioMeasured = drivingAudioRun.measured

  // 2b'. Video SFX: measure the clip by the route's own rule and stamp the
  // length (what the model scores) and its price row on the payload, BEFORE
  // input_data is written below — the worker reads the row, not the queue
  // payload. Every edition: without the length the model scores only its
  // default 8 seconds of a longer clip. A clip the route would refuse leaves no
  // jobs row, like the gate above.
  const sfxRefusal = await stampVideoSfxDuration(jobName, payload)
  if (sfxRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(sfxRefusal.message) as Error & { errorCode?: string }
    err.errorCode = sfxRefusal.code
    throw err
  }
  // Seed Audio 1.5 (dialogue, video to audio, dubbing, separation): the routes'
  // own checks — the spoken line, the voices, the video's or the audio's length
  // — and the row the run holds, stamped before input_data is written and
  // before anything is reserved. A refusal leaves no jobs row.
  const seedAudioRefusal = await stampSeedAudioInput(jobName, payload)
  if (seedAudioRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(seedAudioRefusal.message) as Error & { errorCode?: string }
    err.errorCode = seedAudioRefusal.code
    throw err
  }
  // AI Avatar in audio mode: the route's own rule — measure the audio through
  // the probe guard and stamp the duration bucket it holds — before input_data
  // is written and before anything is reserved. Every edition, as the route's
  // preHandler. Audio the route refuses (a link that cannot be reached for
  // now, audio that cannot be read) leaves no jobs row.
  const aiAvatarRefusal = await stampAiAvatarAudioLength(jobName, payload)
  if (aiAvatarRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(aiAvatarRefusal.message) as Error & { errorCode?: string }
    err.errorCode = aiAvatarRefusal.code
    throw err
  }
  // Lip Sync on a model priced by its audio's length (OmniHuman 2.0's rate,
  // the bucketed models — Kling AI Avatar, OmniHuman 1.5, the dubbing models):
  // the route's own rule — measure the audio (and a rate model's image),
  // refuse what the model cannot take, stamp the measured length and the held
  // seconds — before input_data is written and before anything is reserved.
  // Every edition: the length a node carried (a browser's reading, maybe of an
  // older clip) is never what the run is priced on. A refusal leaves no jobs row.
  const lipSyncRefusal = await stampLipSyncInputs(jobName, payload, ctx.userId)
  if (lipSyncRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(lipSyncRefusal.message) as Error & { errorCode?: string }
    err.errorCode = lipSyncRefusal.code
    throw err
  }
  // Motion Transfer: the route's own rule — measure the driving video, refuse
  // one the model cannot take (under 3 s, past its limit, unreadable) and stamp
  // the measured length, the billed seconds and the row it reserves — before
  // input_data is written and before anything is reserved. Every edition: the
  // length a node carried is never what the run is priced on. A refusal leaves
  // no jobs row.
  const motionRefusal = await stampMotionTransferInput(jobName, payload)
  if (motionRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(motionRefusal.message) as Error & { errorCode?: string }
    err.errorCode = motionRefusal.code
    throw err
  }
  // Video to Video on HappyHorse Edit / Wan 2.7 VideoEdit: the route's own
  // rule — read the clip's length, refuse one the model cannot take, and stamp
  // the length, the billed seconds and the row it reserves — before input_data
  // is written and before anything is reserved. A refusal leaves no jobs row.
  const v2vRefusal = await stampVideoToVideoClipInput(jobName, payload)
  if (v2vRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(v2vRefusal.message) as Error & { errorCode?: string }
    err.errorCode = v2vRefusal.code
    throw err
  }
  // Audio Isolation: the route's own rule — read the audio's length, refuse
  // audio past 30 minutes or that cannot be read, and stamp the length and the
  // units it is held and charged — before input_data is written and before
  // anything is reserved. Every edition. A refusal leaves no jobs row.
  const isolationRefusal = await stampStillVideo(jobName, payload) ?? await stampAudioIsolationInput(jobName, payload)
  if (isolationRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(isolationRefusal.message) as Error & { errorCode?: string }
    err.errorCode = isolationRefusal.code
    throw err
  }
  // Voice Changer: the same — read the length of the audio it revoices (the
  // video's when it is given one), refuse audio past 5 minutes or that cannot
  // be read, and stamp the length and the units it is held and charged —
  // before input_data is written and before anything is reserved. Every
  // edition. A refusal leaves no jobs row.
  const voiceChangerRefusal = await stampVoiceChangerInput(jobName, payload)
  if (voiceChangerRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(voiceChangerRefusal.message) as Error & { errorCode?: string }
    err.errorCode = voiceChangerRefusal.code
    throw err
  }
  // Face Swap: the route's own rule — read the target video's length, refuse a
  // video past 60 seconds or that cannot be read, and stamp the length
  // (decided 2026-11-22) — before input_data is written and before anything is
  // reserved. Every edition. A refusal leaves no jobs row.
  const faceSwapRefusal = await stampFaceSwapInput(jobName, payload)
  if (faceSwapRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(faceSwapRefusal.message) as Error & { errorCode?: string }
    err.errorCode = faceSwapRefusal.code
    throw err
  }
  // Video Mask: the same — measure the clip by the route's rule and stamp the
  // price row before input_data is written; a clip the route refuses (unreadable,
  // over the cap) leaves no jobs row.
  // Video Overlay with a video layer: the same — measure the base by the route's
  // rule and stamp the units before input_data is written; a base the route
  // refuses (unreadable, past 60 s, a length that leaves nothing to draw or to
  // stack) leaves no jobs row. An image-only run is not measured.
  // Trim / Loop / Combine Videos: the same — measure each clip by the routes'
  // rule and stamp the units and the lengths they were charged for, in place of
  // the length the graph forwarded; a clip the routes refuse (unreadable)
  // leaves no jobs row.
  const maskRefusal =
    (await stampVideoUtilityLength(jobName, payload)) ??
    (await stampVideoMaskLength(jobName, payload)) ??
    (await stampMaskCompositeLength(jobName, payload)) ??
    (await stampVideoOverlayLength(jobName, payload))
  if (maskRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(maskRefusal.message) as Error & { errorCode?: string }
    err.errorCode = maskRefusal.code
    throw err
  }

  // 2b'+. Pitch & Tempo: the same measure-and-stamp, by the route's own rule
  // (lib/pitch-tempo-duration.ts) — the per-minute id the run reserves. No
  // fallback length (decided 2026-10-12): media whose length cannot be read, or
  // longer than 30 minutes, leaves no jobs row and charges nothing.
  // 2b'++. Seedance draft finalize: resolve the draft the upstream task id
  // names, by the route's own fail-closed rule (owner, model, draft flag,
  // completed, rendered on this install's KIE lane), and stamp its exact price
  // row — the finalize renders the draft's own length, so the reservation is
  // the charge. Every edition; a refused draft leaves no jobs row.
  const draftFinalizeStamp = await seedanceDraftFinalizeStamp(jobName, payload, ctx.userId)
  if (!draftFinalizeStamp.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(draftFinalizeStamp.refusal.message) as Error & { errorCode?: string }
    err.errorCode = draftFinalizeStamp.refusal.code
    throw err
  }
  // A merged copy, never a mutation — and only for a finalize, so every other
  // job keeps the very object the stamps around it write into.
  if (Object.keys(draftFinalizeStamp.patch).length > 0) payload = { ...payload, ...draftFinalizeStamp.patch }

  // 2b'++. Grok Extend: check the source the upstream task names by the
  // route's own fail-closed rule (the caller's completed Grok Imagine text- or
  // image-to-video run, on this install's KIE lane) and stamp what the run
  // sends and holds — the matched task, the source's length and resolution,
  // and the source's row. Every edition; a refused source leaves no jobs row.
  const grokExtendStamp = await stampGrokExtendSource(jobName, payload, ctx.userId)
  if (!grokExtendStamp.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(grokExtendStamp.refusal.message) as Error & { errorCode?: string }
    err.errorCode = grokExtendStamp.refusal.code
    throw err
  }
  if (Object.keys(grokExtendStamp.patch).length > 0) payload = { ...payload, ...grokExtendStamp.patch }

  // 2b'++. Suno tracks named by their ids (lib/suno-id-source.ts), by the
  // routes' own rule: Suno Cover keeps its ids only for a cover that goes by
  // id (its file URL, when it has one, stays beside them); Suno Convert to WAV
  // names its lane (a stem of a Suno separation); a Suno Speech take handed to
  // a track tool is refused. A refusal — or a lookup that throws — leaves no
  // placeholder row behind.
  let sunoIdStamp: Awaited<ReturnType<typeof stampSunoIdSource>>
  try {
    if (jobName === "suno-generate" && payload.midiUrl !== undefined) {
      const refusal = await midiRefusal(payload)
      if (refusal) throw new Error(refusal)
    }
    sunoIdStamp = await stampSunoIdSource(jobName, payload, ctx.userId)
  } catch (err) {
    await supabase.from("jobs").delete().eq("id", jobId)
    throw err
  }
  if (!sunoIdStamp.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(sunoIdStamp.refusal.message) as Error & { errorCode?: string }
    err.errorCode = sunoIdStamp.refusal.code
    throw err
  }
  if (Object.keys(sunoIdStamp.patch).length > 0) payload = { ...payload, ...sunoIdStamp.patch }

  // 2b'++. Topaz video upscale: measure the source by the route's own rule
  // (lib/topaz-video-plan.ts), stamp the resolved target and the units it
  // holds. An unreadable source leaves no jobs row and charges nothing.
  const topazStamp = await stampTopazVideoUpscale(jobName, payload)
  if (!topazStamp.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(topazStamp.refusal.message) as Error & { errorCode?: string }
    err.errorCode = topazStamp.refusal.code
    throw err
  }
  if (Object.keys(topazStamp.patch).length > 0) payload = { ...payload, ...topazStamp.patch }
  // Nodaro Video Upscale: copy the clip into this job's scratch folder (an
  // outside clip; a stored one is used as it is), measure it by the route's
  // own rule (lib/nodaro-video-upscale-plan.ts) and stamp the plan — the
  // stored clip's URL included, so input_data and the worker's payload carry
  // the same URL; a clip past 60 s / 50 MB, or unreadable, leaves no jobs row
  // and charges nothing. A deployment that does not serve the model never gets
  // here: the build above refused it (buildPayload's model check, the generic
  // sentence); the stamp's own not-served refusal is a backstop. The copy
  // stops when the run is cancelled or this worker drains (`runStopSignal`),
  // and a stamp that throws instead of refusing leaves no jobs row either and
  // is rethrown as it is; the copy stored for it goes with the row.
  const nodaroVideoUpscaleStop = isNodaroVideoUpscaleJob(jobName, payload) ? runStopSignal(ctx) : undefined
  const nodaroUpscaleStamp = await stampNodaroVideoUpscale(jobName, payload, {
    userId: ctx.userId,
    jobId,
    ...(nodaroVideoUpscaleStop ? { signal: nodaroVideoUpscaleStop.signal } : {}),
  })
    .catch(async (err: unknown) => {
      await dropRefusedStampedJob(jobId)
      throw err
    })
    .finally(() => nodaroVideoUpscaleStop?.dispose())
  if (!nodaroUpscaleStamp.ok) {
    await dropRefusedStampedJob(jobId)
    const err = new Error(nodaroUpscaleStamp.refusal.message) as Error & { errorCode?: string }
    err.errorCode = nodaroUpscaleStamp.refusal.code
    throw err
  }
  if (Object.keys(nodaroUpscaleStamp.patch).length > 0) payload = { ...payload, ...nodaroUpscaleStamp.patch }
  // Topaz image upscale: read the image's size by the route's rule and stamp
  // its units (a large output costs its size); refuse one past the largest size.
  const topazImageStamp = await stampTopazImageSize(jobName, payload, hasCredits())
  if (!topazImageStamp.ok) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(topazImageStamp.message) as Error & { errorCode?: string }
    err.errorCode = topazImageStamp.code
    throw err
  }
  if (Object.keys(topazImageStamp.patch).length > 0) payload = { ...payload, ...topazImageStamp.patch }
  // Nodaro Image Upscale (a house model): its image goes through the copy helper
  // into this job's scratch folder and is measured there, by the route's rule;
  // an output past the limits, or an image the helper refuses, ends the node
  // before a jobs row is kept. The stored copy (beside the node's own
  // `imageUrl`, kept as it was), its bytes and the tier its output is charged
  // are stamped (lib/nodaro-image-upscale-lane.ts). An unreadable size stamps
  // the hold (settled to what the run delivers). The copy stops when the run is
  // cancelled or this worker drains (`runStopSignal`), and a stamp that throws
  // instead of refusing — a stop, the upload policy's own refusal, the served
  // ids not known yet — leaves no jobs row either, and is rethrown as it is (a
  // drain or an unknown answer still hands the run back). Either way the copy
  // already stored for it (an output past the limits is refused after the
  // copy; a stop can land after the upload) is deleted with the row, and a
  // cleanup that fails never replaces the error the node ends with.
  const nodaroImageUpscaleStop = isNodaroImageUpscaleJob(jobName, payload) ? runStopSignal(ctx) : undefined
  const nodaroImageUpscaleStamp = await stampNodaroImageUpscaleInput(jobName, payload, {
    userId: ctx.userId,
    jobId,
    ...(nodaroImageUpscaleStop ? { signal: nodaroImageUpscaleStop.signal } : {}),
  })
    .catch(async (err: unknown) => {
      await dropRefusedStampedJob(jobId)
      throw err
    })
    .finally(() => nodaroImageUpscaleStop?.dispose())
  if (!nodaroImageUpscaleStamp.ok) {
    await dropRefusedStampedJob(jobId)
    const err = new Error(nodaroImageUpscaleStamp.message) as Error & { errorCode?: string }
    err.errorCode = nodaroImageUpscaleStamp.code
    throw err
  }
  if (Object.keys(nodaroImageUpscaleStamp.patch).length > 0) payload = { ...payload, ...nodaroImageUpscaleStamp.patch }
  // Seedance 2.5 Extend: charged per second of the source it sends, so the
  // source's picture is measured (best effort, as the route measures it) and
  // its length stamped before anything is held. Unmeasured: the whole
  // 10-second window is held and the worker settles on the source it measures.
  // A source whose shape the model does not take (Seedance 2.5 Flash: 1:2.5
  // to 2.5:1) is refused here, as the route refuses it: no row, no hold.
  const seedanceExtendStamp = await stampSeedanceExtendSource(jobName, payload, (err) => {
    console.warn(`[node-executor] extend-video ${jobId}: source ffprobe failed; holding the whole window, the worker measures it again:`, err)
  })
  if (!seedanceExtendStamp.ok) {
    await dropRefusedStampedJob(jobId)
    const err = new Error(seedanceExtendStamp.message) as Error & { errorCode?: string }
    err.errorCode = seedanceExtendStamp.code
    throw err
  }
  if (Object.keys(seedanceExtendStamp.patch).length > 0) payload = { ...payload, ...seedanceExtendStamp.patch }
  // Gemini Omni Flash 1.2: the capped tier's row is the id the job is held at.
  if (seedanceExtendStamp.modelIdentifier) modelIdentifier = seedanceExtendStamp.modelIdentifier

  const pitchTempoRefusal = await stampPitchTempoDuration(jobName, payload)
  if (pitchTempoRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(pitchTempoRefusal.message) as Error & { errorCode?: string }
    err.errorCode = pitchTempoRefusal.code
    throw err
  }

  // Transcribe on Nemotron 3.5 Transcribe: the same shape, the route's own
  // rule (per started minute of the measured file, refused over 60 minutes or
  // 200 MB, or unreadable). Stamps the length and its `:<N>m` id before
  // input_data is written; a refusal leaves no jobs row and nothing reserved.
  const nemotronRefusal = await stampNemotronTranscribeInput(jobName, payload)
  if (nemotronRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(nemotronRefusal.message) as Error & { errorCode?: string }
    err.errorCode = nemotronRefusal.code
    throw err
  }

  // Add Captions transcribing on Nemotron 3.5 Transcribe: the route's rule —
  // one charge, the render plus the video's minutes (decided 2026-11-13),
  // measured before anything is held (a video over 60 minutes refused, one
  // whose length cannot be read held at 60 minutes; an install that relays the
  // transcription holds the render alone). Stamps the hold before input_data.
  const captionsNemotronRefusal = await stampAddCaptionsNemotronInput(jobName, payload)
  if (captionsNemotronRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(captionsNemotronRefusal.message) as Error & { errorCode?: string }
    err.errorCode = captionsNemotronRefusal.code
    throw err
  }
  // Add Captions drawn by the Remotion render (decided 2026-11-22): a video
  // past 5 minutes, or one whose length cannot be read, is refused — after the
  // Nemotron measure, in the route's order (its preHandler, then the guard's
  // `beforePricing` step). Every edition. A refusal leaves no jobs row.
  const captionsLengthRefusal = await checkAddCaptionsLength(jobName, payload)
  if (captionsLengthRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(captionsLengthRefusal.message) as Error & { errorCode?: string }
    err.errorCode = captionsLengthRefusal.code
    throw err
  }

  // 2b' (cont.). Video Depth: the same shape. Measure the clip by the route's own
  // rule, refuse one the provider cannot take (over its frame/seconds cap, or
  // unreadable — including a videoUrl that is not an http(s) link), and stamp
  // the resolved provider, the length and its price row before input_data is
  // written below. A refusal leaves no jobs row and nothing reserved.
  const depthRefusal = await stampVideoDepthInput(jobName, payload)
  if (depthRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(depthRefusal.message) as Error & { errorCode?: string }
    err.errorCode = depthRefusal.code
    throw err
  }

  // 2b''-. Dubbing given a link that is not a file of ours: the dubbing service
  // fetches it, an import of someone else's link (lib/dubbing-source.ts). Before the stamp
  // below probes the link, a link two URL parsers would read differently is
  // refused and the gate is read with the confirmation this run's request put
  // on the node and the run's way in; the worker spends it right before the
  // service is asked. A refusal leaves no jobs row and nothing reserved, and so
  // does a gate that could not answer.
  const dubSourceRefusal = await dubbingSourceRefusal(jobName, payload, { userId: ctx.userId, via: ctx.importVia ?? null })
    .catch(async (err: unknown) => {
      await supabase.from("jobs").delete().eq("id", jobId)
      throw err
    })
  if (dubSourceRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(dubSourceRefusal.message) as Error & { errorCode?: string }
    err.errorCode = dubSourceRefusal.code
    throw err
  }

  // 2b''. Dubbing (every language but Hebrew, which probes in its credit
  // override): measure the source by the route's own rule and stamp the span,
  // or the 30-minute ceiling hold, before input_data is written — the
  // reconcile lane that delivers long dubs reads the stamp from the row. A
  // span past 30 minutes is refused before anything is reserved.
  const dubRefusal = await stampDubbingDuration(jobName, payload)
  if (dubRefusal) {
    await supabase.from("jobs").delete().eq("id", jobId)
    const err = new Error(dubRefusal.message) as Error & { errorCode?: string }
    err.errorCode = dubRefusal.code
    throw err
  }

  // 2c. Update job with full input_data from the built payload
  // Store all payload fields so the execution detail modal can show complete inputs.
  // Internal fields (jobId, userId, usageLogId) are kept — useful for admin debugging;
  // regular users never see raw input_data anyway (sanitizeJobForPublic strips sensitive job fields).
  // Build the post-payload-build input_data. `type` and `node_id` are
  // listed AFTER the spread so a future payload field that happens to share
  // either key can't silently override them — the reconciler's Path-2 relies
  // on `node_id` matching `node.id` exactly to map orphan-recovered rows
  // back to their owning node.
  // The model the worker runs, from the built payload, decided as its handler
  // decides (lib/job-resolved-model.ts) — the same key the routes record. A
  // payload that already carries one keeps its own.
  const resolvedModel = resolvedModelOfJob(jobName, payload)
  const inputData: Record<string, unknown> = {
    ...(resolvedModel ? { resolvedModel } : {}),
    // A one-off clone's recording links never reach the job row (`withoutReplicaLinks`); the payload keeps them.
    ...withoutReplicaLinks(payload),
    type: node.type,
    node_id: node.id,
    ...(iterationIndex !== undefined ? { iterationIndex } : {}),
    // Inside a sub-workflow, the path the node ran under — after the payload
    // too, so no payload field can drop or replace it (decided 2026-12-09).
    ...subWorkflowScopeStamp(idempotencyScope),
    // The gate's ffprobe of the reference clips, so the settlement (worker or
    // reconcile cron) prices from the SAME numbers the reservation below does.
    ...(refVideoDurationsSec ? { refVideoDurationsSec } : {}),
  }
  // Backfill resolved inputs that payload may not carry (e.g. upstream media URLs)
  if (!inputData.imageUrl && resolvedInputs.imageUrl) inputData.imageUrl = resolvedInputs.imageUrl
  if (!inputData.videoUrl && resolvedInputs.videoUrl) inputData.videoUrl = resolvedInputs.videoUrl
  if (!inputData.audioUrl && resolvedInputs.audioUrl) inputData.audioUrl = resolvedInputs.audioUrl
  // Capture the UNRESOLVED user-typed prompt template so single-node Run jobs
  // and orchestrated jobs land identical `jobs.input_data.userPrompt` values
  // (matches the frontend `setUserPromptTemplate` + `withWorkflowId` pattern).
  // The template is captured by the caller BEFORE field-mapping rewrites
  // `node.data.<field>`; the fallback to `extractUserPromptTemplate(node)` here
  // covers callers that bypass `executeNode` (e.g. direct unit-test entry).
  if (inputData.userPrompt === undefined) {
    const template = userPromptTemplate ?? extractUserPromptTemplate(node)
    if (template !== undefined) inputData.userPrompt = template
  }

  // A DAG child's real payload is written here, past the insert funnel's
  // gate (lib/insert-job.ts) and after the steps above rewrote it, so the
  // restriction gate asks once more (the first ask is step 2 above).
  await refuseRestrictedInput(jobId, inputData, ctx.userId)

  // A unified video node can dispatch a differently named job (including voiced video).
  // Persist its paid lane before admission and Stop examine the row.
  const isVideoLane = (ALTERNATE_ROUTE_JOB_TYPES as readonly string[]).includes(jobName)
  const { error: inputError } = await supabase.from("jobs")
    .update({ input_data: inputData, ...(isVideoLane ? { job_type: jobName } : {}) })
    .eq("id", jobId)
  if (inputError) throw new Error(`Could not save job inputs before reservation: ${inputError.message}`)

  // 3. Reserve credits (skip for FFmpeg / 0-credit nodes)
  let usageLogId: string | undefined
  let creditsUsed = 0
  // A request the route refused at the platform's price (its job failed and refunded already).
  let platformRefusal: { readonly message: string; readonly code: string } | null = null

  if (hasCredits() && modelIdentifier !== "ffmpeg") {
    try {
      // generate-video-pro reserves its own CLAMPED dynamic base
      // (computeGenerateVideoProCreditOverride) — evaluated FIRST since it
      // gates on the payload's own explicit generate-video-pro marker
      // (jobName/type === "generate-video-pro"), a drift-resistant check.
      //
      // edit-video-pro reserves its own PROBE-AT-RESERVE dynamic base
      // (computeEditVideoProCreditOverride) — evaluated SECOND, on the same
      // drift-resistant explicit-marker basis (jobName/type ===
      // "edit-video-pro"), plus a mode gate (only "replace" reserves; a
      // future "edit" mode reserves nothing here). Can THROW (span beyond
      // the probed source) — that throw propagates out of this whole `try`,
      // same as any other pre-reservation validation failure below.
      //
      // Seedance 2 reference-video runs are billed unit×(input+output). The
      // seeded `-ref` composite (used as `modelIdentifier`) only encodes the
      // per-8s OUTPUT rate, so we ffprobe the connected reference videos and
      // reserve the FULL scaled BASE up front via an explicit creditOverride
      // (commit_credits only refunds — never up-charges) — evaluated LAST,
      // as a fallback: it gates on a heuristic (provider+referenceVideoUrls)
      // rather than an explicit marker. Undefined for every other provider /
      // no-ref run → unchanged DB-priced reservation.
      //
      // The three overrides are mutually exclusive by payload shape (never
      // more than one applies to a single dispatch), so a plain `??` combine
      // is safe and short-circuits any later (unneeded) dynamic import +
      // pricing call once an earlier one already applies.
      //
      // edit-plan is priced by a DB-seeded duration BUCKET id (a model_pricing
      // row per composite), not a dynamic per-unit number, so its
      // probe-at-reserve REWRITES the reserve id rather than supplying a
      // creditOverride number: the reserve amount then comes from the DB row for
      // the CORRECT bucket (admin-retunable, the same path a known-duration
      // reserve takes) — a number override would leave modelIdentifier / the
      // usage log at the wrong bucket and the gate reading a mismatched id.
      // `computeEditPlanReserveId` ffprobes the master source and, on success,
      // returns the duration-correct bucket id (and stamps
      // `payload.reservedCreditId`, which the plugin gate reads). We key BOTH
      // the preflight and the reservation — hence the usage log — off that id so
      // the reserve, the gate, and the usage log agree on the exact bucket.
      // `modelIdentifier` is buildPayload's (the transcript/ceiling basis for
      // edit-plan; only the reference task type stamp above ever rebinds it, for
      // a video job); an unprobeable master falls back to it, the safe
      // over-reserve direction.
      //
      // video-sfx and video-depth are the same shape: a row per clip length,
      // and the length was measured and stamped above, so the reservation keys
      // off that row.
      // A worker-queued metered LLM node (generate-script, lottie motion
      // graphics) reserves its metered hold under `<feature>:<model>` — never
      // a tier row. The hold is its own override: no other override applies
      // to an LLM job, so it short-circuits the chain below.
      let meteredHold: { chargeId: string; holdCredits: number } | undefined
      try {
        meteredHold = await computeLlmMeteredHold(jobName, { ...payload, ...(ctx.cheapLanesOnly ? { cheapLanesOnly: true } : {}) })
      } catch (err) {
        if (!(err instanceof Error && err.name === "LlmUnpricedModelError")) throw err
        const { llmModelUnpricedMessage } = await import("../../ee/billing/llm-unpriced-reply.js")
        throw meteredReserveRefusal(llmModelUnpricedMessage(err as Parameters<typeof llmModelUnpricedMessage>[0]), "llm_model_unpriced")
      }

      const reserveModelIdentifier =
        meteredHold?.chargeId ??
        (await computeEditPlanReserveId(jobName, payload, editPlanPerMinute)) ??
        // Seed Audio 1.5: the row `stampSeedAudioInput` stamped above.
        seedAudioReserveId(jobName, payload) ??
        videoSfxReserveId(jobName, payload) ??
        // AI Avatar in audio mode: the bucket of the audio `stampAiAvatarAudioLength` measured above.
        aiAvatarReserveId(jobName, payload) ??
        // Lip Sync on a model priced by a length bucket: the bucket of the audio
        // `stampLipSyncInputs` measured above — the route's own row for it.
        lipSyncBucketReserveId(jobName, payload) ??
        // Nodaro Image Upscale: the tier stamped from its output's size, else the hold.
        nodaroImageUpscaleReserveId(jobName, payload) ??
        videoDepthReserveId(jobName, payload) ??
        // Motion Transfer: the row of the driving video `stampMotionTransferInput` measured above.
        motionTransferReserveId(jobName, payload) ??
        // Video to Video on a clip-priced model: the row `stampVideoToVideoClipInput` chose above.
        videoToVideoReserveId(jobName, payload) ??
        // Audio Isolation: its per-10-second row, once `stampAudioIsolationInput` read the audio.
        (jobName === "still-to-video" ? STILL_VIDEO_RATE : undefined) ??
        audioIsolationReserveId(jobName, payload) ??
        // Voice Changer: its per-10-second row, once `stampVoiceChangerInput` read the audio.
        voiceChangerReserveId(jobName, payload) ??
        pitchTempoReserveId(jobName, payload) ??
        nemotronTranscribeReserveId(jobName, payload) ??
        addCaptionsNemotronReserveId(jobName, payload) ??
        seedanceDraftFinalizeReserveId(jobName, payload) ??
        // Grok Extend: its source's row, as the stamp above answered it.
        grokExtendReserveId(jobName, payload) ??
        videoMaskReserveId(jobName, payload) ??
        nodaroVideoUpscaleReserveId(jobName, payload) ??
        videoOverlayReserveId(jobName, payload) ??
        modelIdentifier

      // A model served only by a route (lib/route-only-gate.ts): a run its route request cannot
      // carry (a step it is not run on, a setting the request has no field for, a hold no
      // route's admission sees) is refused here, before anything is held.
      const routeOnlyRefusal = routeOnlyHoldRefusal({
        priceId: reserveModelIdentifier,
        jobType: jobName,
        input: payload as Record<string, unknown>,
        ...(meteredHold ? { unseen: "metered" as const } : ctx.coveredBy ? { unseen: "covered" as const } : {}),
      })
      if (routeOnlyRefusal) throw routeOnlyRefusal

      // A routable video model the admin put on the alternate route: the route
      // is decided and stored on the job here, and the node is held at the
      // route's quote (ee/billing/video-route-admission.ts). Null — the
      // shipped state — leaves the chain below as it always was.
      // Asked only for a routable model's price id (`isRoutablePriceId`, the one shared list), so every other node's reservation is untouched.
      const routedVideo = meteredHold || !isRoutablePriceId(reserveModelIdentifier)
        ? null
        : await (await import("../../ee/billing/video-route-admission.js")).admitRoutedVideoAnywhere({ jobId, priceId: reserveModelIdentifier, payload })
      const routedAddon = routedVideo ? routedWorkflowVideoAddonBase(jobName, payload) : 0
      const routedHold = routedVideo && routedVideo.holdCredits + (routedAddon > 0
        ? (await import("../../ee/billing/service-margin.js")).applyServiceMarkup(routedAddon, await getAppSettings(), reserveModelIdentifier) : 0)
      // An image node the route service takes at the route's price: its quote, marked up, is
      // the hold (ee/billing/image-route-admission.ts). Asked only for an image job type, and
      // never for a step a pack covers; null leaves the chain below as it always was.
      const routedImage = meteredHold || routedVideo || ctx.coveredBy || !isImageRouteJobType(jobName)
        ? null
        : await (await import("../../ee/billing/image-route-admission.js")).admitRoutedImageAnywhere({ jobId, priceId: reserveModelIdentifier, jobType: jobName })
      const creditOverride =
        meteredHold?.holdCredits ??
        routedHold ??
        routedImage?.holdCredits ??
        (jobName === "still-to-video" ? await stillVideoCharge(payload.stillAudioSeconds, payload.resolution) : undefined) ??
        await applyEdlCreditOverride(jobName, payload) ??
        await speakerViewCreditOverride(jobName, payload) ??
        await speakerFramesCreditOverride(jobName, payload) ??
        await projectDubbingCreditOverride(jobName, payload) ??
        computeImageOverlayCreditOverride(payload) ??
        (await computeSeedanceDraftFinalizeCreditOverride(jobName, payload)) ??
        (await computeTopazVideoCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeNodaroVideoUpscaleCreditOverride(jobName, payload, reserveModelIdentifier)) ??
        (await computeTopazImageCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeSpeechCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeVideoUtilityCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeMaskCompositeCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeVideoOverlayCreditOverride(jobName, payload)) ??
        (await computeLtxExtendCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeSeedanceExtendCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeLipSyncRateCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeMotionTransferRateCreditOverride(jobName, payload, reserveModelIdentifier)) ??
        (await computeVideoToVideoClipCreditOverride(jobName, payload, reserveModelIdentifier)) ??
        (await computeAudioIsolationCreditOverride(jobName, payload, reserveModelIdentifier)) ??
        (await computeVoiceChangerCreditOverride(jobName, payload, reserveModelIdentifier)) ??
        (await computeLtxRetakeCreditOverride(jobName, payload, modelIdentifier)) ??
        (await computeGenerateVideoProCreditOverride(payload, modelIdentifier, { jobId, userId: ctx.userId }))?.override ??
        (await computeEditVideoProCreditOverride(payload, modelIdentifier, { jobId, userId: ctx.userId }))?.override ??
        (await computeSeedance2RefVideoCreditOverride(payload, refVideoDurationsSec, modelIdentifier)) ??
        // MiniMax Hailuo 3 twin — unit×(input+output) ref-video billing plus
        // the >5-input-images surcharge (same heuristic-gated fallback slot).
        (await computeMinimaxH3CreditOverride(payload, refVideoDurationsSec, modelIdentifier)) ??
        // An HDR run with no reference video (Kling 4.0): the clip's row plus its HDR add-on.
        (await computeVideoHdrCreditOverride(jobName, payload, modelIdentifier))

      // Free-tier / blocked-models gate. reserveCredits does NOT check
      // blockedModels, so without this a free-tier workflow/app run could
      // generate a blocked model (e.g. 4K gemini-omni-video). checkCredits
      // self-fetches the profile and reports blocked/over-limit; the
      // surrounding catch deletes the orphaned pending jobs row on throw.
      const preflight = await CreditsService.checkCredits(ctx.userId, reserveModelIdentifier, ctx.isAppRun, creditOverride, {
        webFreeMode: ctx.webFreeMode ?? false,
        // P14: the execution's resolved payer — preflight and reserve read
        // the SAME context, so they can never disagree about entitlements.
        billingContext: ctx.billingContext,
        // The free-credit video limits judge what this node will generate.
        video: drivingAudioMeasured
          ? drivingAudioFreeVideoRequest(String(payload.provider), drivingAudioMeasured)
          : freeVideoRequestForJob(jobName, reserveModelIdentifier, payload as Record<string, unknown>,
              geminiOmniEditedSec({ provider: payload.provider as string | undefined, clipsSec: refVideoDurationsSec, trim: omniTrim })),
        // A step a pack paid for (lib/covered-step.ts): only what refuses the model is asked.
        ...(ctx.coveredBy ? { covered: true } : {}),
      })
      if (!preflight.allowed) {
        // B15: a metered hold the balance cannot cover says how much the node
        // may need — the hold, as the route's 402 does (credit-guard-impl).
        if (meteredHold && preflight.balance !== undefined && preflight.balance < meteredHold.holdCredits) {
          throw meteredReserveRefusal(holdShortfallMessage(meteredHold.holdCredits), "insufficient_credits")
        }
        throw new Error(preflight.error ?? "Model not available on your plan or insufficient credits")
      }

      const proPricing = jobName === "generate-video-pro" || jobName === "edit-video-pro"
        ? payload.proPricing as { route?: { token?: string } } | undefined : undefined
      const token = proPricing?.route?.token
      const run = rowlessRunTokenFor(token, jobId)
      if (proPricing?.route && (!run || run.userId !== ctx.userId || run.service !== jobName || run.reserveChargedCredits !== creditOverride)) {
        throw new Error("The video route reservation does not match this job")
      }
      const reservation = await CreditsService.reserveCredits(
        ctx.userId,
        jobId,
        reserveModelIdentifier,
        0, // provider cost calculated in worker
        0, // display cost calculated in worker
        {
          // P14: resolved at enqueue, carried on the payload — never
          // re-derived here (one payer per execution).
          billingContext: ctx.billingContext,
          isAppRun: ctx.isAppRun,
          creditOverride,
          ...(run && token ? { oncePerJob: true, routedRun: { token, env: run.env } } : {}),
          webFreeMode: ctx.webFreeMode ?? false,
          // …and it holds 0 credits, its usage log naming the pack and its own price.
          ...(ctx.coveredBy ? { covered: ctx.coveredBy } : {}),
        },
      ).catch((err: unknown) => {
        // B15: the balance moved between the preflight and the reserve — the
        // same sentence for a metered hold (a mapped refusal keeps its own).
        if (meteredHold && !mapReserveError(err) && err instanceof Error && /insufficient/i.test(err.message)) {
          throw meteredReserveRefusal(holdShortfallMessage(meteredHold.holdCredits), "insufficient_credits")
        }
        throw err
      })
      usageLogId = reservation.usageLogId
      creditsUsed = reservation.creditsReserved

      if (run && token && proPricing?.route) {
        // A replay uses the original bound token (its signed first admission),
        // which the reservation stored atomically on the job.
        const saved = rowlessRunTokenFor(reservation.routedRunToken, jobId, 0)
        if (!saved || saved.service !== jobName || saved.userId !== ctx.userId || saved.reserveChargedCredits !== reservation.creditsReserved) {
          throw new Error("The video reservation could not be verified")
        }
        payload.proPricing = { ...proPricing, route: { ...proPricing.route, token: reservation.routedRunToken } }
      } else {
        await supabase.from("jobs").update({
          usage_log_id: reservation.usageLogId,
          credits: reservation.creditsReserved,
          should_watermark: reservation.watermark,
        }).eq("id", jobId)
        // Held as a default run: the route service may still take the run at this very price
        // (ee/billing/video-route-platform.ts). Never throws; a run it takes keeps its hold. A
        // request it refuses has already failed and been refunded where it was refused: the
        // node fails with that refusal below, outside this block (which deletes its job).
        if (!meteredHold && !routedVideo && isRoutablePriceId(reserveModelIdentifier)) {
          const addonBase = routedWorkflowVideoAddonBase(jobName, payload)
          const addonCredits = addonBase > 0
            ? (await import("../../ee/billing/service-margin.js")).applyServiceMarkup(addonBase, await getAppSettings(), reserveModelIdentifier) : 0
          platformRefusal = await (await import("../../ee/billing/video-route-platform.js")).admitPlatformRouteAnywhere({
            jobId, priceId: reserveModelIdentifier, heldCredits: reservation.creditsReserved, addonCredits,
          })
        }
        // Held as a default run: an image route may still take the run at this very price
        // (ee/billing/image-route-admission.ts). Never throws; a run it takes keeps its hold. A
        // request it refuses has already failed and been refunded where it was refused: the
        // node fails with that refusal below, as a video's does.
        if (!platformRefusal && !meteredHold && !routedVideo && !routedImage && !ctx.coveredBy && isImageRouteJobType(jobName)) {
          platformRefusal = await (await import("../../ee/billing/image-route-admission.js")).admitPlatformImageRouteAnywhere({
            jobId, priceId: reserveModelIdentifier, heldCredits: reservation.creditsReserved, jobType: jobName,
          })
        }
      }
    } catch (err) {
      // A lost reply can follow a committed routed hold. Keep its job and
      // reconciliation pointer unless the database confirms it was never debited.
      const orphan = supabase.from("jobs").delete().eq("id", jobId)
      if (jobName === "generate-video-pro" || jobName === "edit-video-pro") await orphan.is("usage_log_id", null)
      else await orphan
      // P14/W3: a mapped billing refusal keeps its stable code (the worker
      // copies it into the node state) and its FIXED message — the raw RPC
      // text never reaches user-visible node states.
      // A video request the model's selected route cannot take is no billing
      // failure: the node says why in the refusal's own sentence, with its code.
      if (isRouteCannotTakeRequestError(err)) throw Object.assign(new Error(err.message), { errorCode: err.code })
      const mapped = mapReserveError(err)
      const wrapped = new Error(
        `Credit reservation failed for ${node.type}: ${mapped ? mapped.message : err instanceof Error ? err.message : String(err)}`,
      )
      if (mapped) (wrapped as Error & { errorCode?: string }).errorCode = mapped.code
      // …and a deployment wallet's reason and offer, which the worker copies beside it.
      if (mapped?.walletRefusal) Object.assign(wrapped, { walletRefusal: mapped.walletRefusal })
      // A metered refusal (B15 "Needs up to N credits", an unpriced model) keeps its stable code.
      const metered = err as { meteredRefusal?: true; errorCode?: string } | null
      if (!mapped && metered?.meteredRefusal && metered.errorCode) (wrapped as Error & { errorCode?: string }).errorCode = metered.errorCode
      throw wrapped
    }
  }

  // The route refused this request at the platform's price: its job already failed with
  // the same sentence and its hold was released, so it is kept (never deleted) and never queued.
  if (platformRefusal) throw Object.assign(new Error(platformRefusal.message), { errorCode: platformRefusal.code })

  // 4. Update payload with usageLogId. A run kept to the cheap lanes says so
  // on every worker payload (a handler that makes a model call reads it;
  // every other one ignores the key), so no node type has to be listed. The
  // way the run was started rides the same way (`importVia`): a handler that
  // fetches a link reads it through `importRightsOf` (workers/shared.ts), so a
  // key's or an agent's run stands on the account's standing authorization in
  // its worker-queued nodes as it does in its routes; every other handler
  // ignores the key. An import such a handler makes is recorded as the run's
  // (`importLane`), not a route's. A dub of the node's own link spends the
  // run's one confirmation for the node under the run and node, so every
  // iteration of a repeated node passes (`importRequestId`, dubbing-source.ts).
  const importRequestId = dubbingRunImportRequest(jobName, payload, ctx.executionId, node.id)
  const enrichedPayload = {
    ...payload,
    usageLogId,
    ...(refVideoDurationsSec ? { refVideoDurationsSec } : {}),
    ...(ctx.cheapLanesOnly ? { cheapLanesOnly: true } : {}),
    ...(ctx.importVia ? { importVia: ctx.importVia } : {}),
    importLane: "run" as const,
    ...(importRequestId ? { importRequestId } : {}),
  }

  // 5. Enqueue to BullMQ (lower priority than interactive single-node runs)
  const queue = queueName === "video-render" ? renderQueue : videoQueue
  await queue.add(jobName, enrichedPayload, { priority: 10 })

  // 6. Poll for job completion — under ceilings sized by the budget this job
  // declares (podcast Track 0.11). `declaredJobBudgetMs` is the SAME call the
  // worker's handler makes for its liveness budget, on the SAME payload, so the
  // orchestrator and the heartbeat agree on how long this job may legitimately
  // run. No declared budget → today's 90-minute ceilings, untouched context.
  // The excess also grows the execution's cap (`workflowCapMs`), summed across
  // every budgeted dispatch of the run (fan-out iterations and inline
  // sub-workflow nodes included — they share this context).
  const ceilings = nodeCeilings(declaredJobBudgetMs(jobName, enrichedPayload))
  addBudgetExcess(ctx, ceilings.excessMs)
  return pollJobToCompletion(jobId, node.type, ctx, usageLogId, creditsUsed, ceilings)
}

// ---------------------------------------------------------------------------
// Job polling
// ---------------------------------------------------------------------------

/**
 * Whether a completed job was settled METERED (A5): its settle wrote the
 * billing ledger (the server-only ledger column, R32 — read through the
 * helper, never `output_data`) and `credits_actual` from the commit receipt.
 * Only asked when it can change the answer — a numeric `credits_actual`
 * beside a caller's `creditsUsed` (the hold). A read that fails answers false:
 * the node reports the hold, as before metered pricing.
 */
async function settledMetered(jobId: string, jobRecord: { credits_actual?: unknown }, creditsUsed: number | undefined): Promise<boolean> {
  if (creditsUsed === undefined || typeof jobRecord.credits_actual !== "number") return false
  const { readLlmBillingLedger } = await import("../../lib/llm-billing-ledger.js")
  const read = await readLlmBillingLedger(jobId)
  if (!read.ok) {
    console.warn(`[node-executor] job ${jobId}: its billing ledger could not be read — reporting the hold: ${read.error}`)
    return false
  }
  return read.ledger !== null
}

/**
 * A completed node's charge as a run step: its own figure plus its settled
 * metered side holds (R53, 554) and its settled steps — the child jobs its
 * job ran (`parent_job_id`), each billed on its own — through the one run
 * loader (`runCreditsFor`). The execution total, the app-run total and a
 * monetized app's creator fee base all sum this. Steps are read as the run's
 * user's only. What it counted is NOTED on the run (`noteStepCharges`): a step
 * that settles after its parent completed, or whose read failed, is counted
 * when the run ends (`settleRunStepCharges`), never frozen at a partial figure.
 */
async function withSideHoldChargeOf(result: ExecuteNodeResult, ctx: Pick<OrchestratorContext, "userId" | "stepCharges">): Promise<ExecuteNodeResult> {
  if (!result.jobId) return result
  const credits = await runCreditsFor([{ id: result.jobId }], ctx.userId)
  noteStepCharges(ctx, result.jobId, credits)
  const creditsUsed = withRunCharges(result.creditsUsed, result.jobId, credits)
  return creditsUsed === result.creditsUsed ? result : { ...result, creditsUsed }
}

/** Build the ExecuteNodeResult for a completed job row. Shared by the poll
 *  success path and the cancel-race adoption path so both extract output and
 *  credits identically. Throws if the job completed with no usable output.
 *  `meteredSettled`: {@link settledMetered} for this row. */
function completedJobResult(
  jobRecord: { output_data?: unknown; credits_actual?: unknown; credits?: unknown },
  nodeType: string,
  jobId: string,
  usageLogId: string | undefined,
  creditsUsed: number | undefined,
  meteredSettled = false,
): ExecuteNodeResult {
  const outputData = (jobRecord.output_data as Record<string, unknown>) ?? {}
  const output = buildNodeOutputFromJobData(outputData, nodeType, jobId)
  const hasOutput = Object.values(output).some((v) => v != null)
  if (!hasOutput) {
    throw new Error(`Job ${jobId} completed but produced no output — provider may have returned an empty result`)
  }
  const isScene3D = isScene3DAuthoringType(nodeType)
  // A metered LLM job reports what it was CHARGED (A5): its settle wrote the
  // billing ledger and `credits_actual` from the commit receipt, and that
  // actual — not the hold the caller reserved — is what the execution total
  // and an app creator's percentage are computed on. Read off the row, so a
  // resumed (adopted) job and a cancel-race adoption report it too.
  const meteredActual = typeof jobRecord.credits_actual === "number" && meteredSettled
    ? jobRecord.credits_actual
    : undefined
  // Scene authoring commits the reserved fixed-tier charge without mirroring
  // credits_actual. Keep the parent charge alongside its analysis child.
  const effectiveCreditsUsed = meteredActual
    ?? creditsUsed
    ?? (typeof jobRecord.credits_actual === "number" ? jobRecord.credits_actual : undefined)
    ?? (isScene3D && typeof jobRecord.credits === "number" ? jobRecord.credits : undefined)
  const analysisCredits = isScene3D
    && typeof outputData.analysisCredits === "number" ? outputData.analysisCredits : 0
  return { output, jobId, usageLogId,
    creditsUsed: analysisCredits > 0 ? (effectiveCreditsUsed ?? 0) + analysisCredits : effectiveCreditsUsed }
}

/**
 * Per-iteration resume for fan-out nodes. On an orchestrator crash + BullMQ
 * re-pick, the fan-out node re-runs (reconcile leaves it "running" — its
 * assembled output was never persisted). Without this, every iteration that had
 * ALREADY completed (and committed credits) on the prior attempt would re-run →
 * double-charge + duplicate provider spend.
 *
 * This loads the prior attempt's COMPLETED iteration jobs (matched by
 * executionId + node_id + the `iterationIndex` stamped on input_data) so the
 * re-run REUSES their output instead of re-executing them. An iteration still
 * in flight whose paid call already went out, and which the stop rule leaves
 * to finish, was ADOPTED by cancelInFlightChildJobs under the same (node,
 * iteration) identity (`ctx.adoptableIterations`, decided 2026-12-09): the
 * re-run polls that job for its index instead of dispatching it again
 * (executeWorkerNode, `takeAdoptedJob`). Every other pending/processing
 * iteration was cancelled+refunded there, so it re-runs fresh and charges
 * once. Net: no data-loss, no double-charge, no duplicate provider spend.
 *
 * Safe by construction: the items list is derived from the carried-forward
 * (immutable, already-completed) upstream, so index i maps to the same item
 * across the original run and the re-run. On a FIRST run no prior completed
 * iteration jobs exist yet, so this returns an empty map (no behaviour change).
 *
 * Only the execution owner's jobs (`ownerId`): a job row naming this execution
 * is not proof it belongs to it (decided 2026-10-06; migration 474), and a
 * reused iteration's output flows straight into the run.
 */
export async function loadCompletedFanOutIterations(
  executionId: string,
  ownerId: string,
  nodeId: string,
  nodeType: string,
  /** The run's notes of its nodes' step charges (`OrchestratorContext.stepCharges`). */
  stepNotes?: Pick<OrchestratorContext, "stepCharges">,
): Promise<Map<number, ExecuteNodeResult>> {
  const byIndex = new Map<number, ExecuteNodeResult>()
  const { data: jobs, error } = await supabase
    .from("jobs")
    .select("id, output_data, credits_actual, credits, input_data")
    .eq("workflow_execution_id", executionId)
    .eq("user_id", ownerId)
    .eq("status", "completed")
  if (error || !jobs) return byIndex
  for (const j of jobs) {
    const inp = (j.input_data as Record<string, unknown> | null) ?? {}
    // A job a node inside a sub-workflow made is that inner node's, whatever
    // its id (decided 2026-12-09): never an item of this top-level node.
    if (inp.node_id !== nodeId || isSubWorkflowJob(inp)) continue
    const idx = typeof inp.iterationIndex === "number" ? inp.iterationIndex : undefined
    if (idx === undefined || byIndex.has(idx)) continue
    try {
      byIndex.set(
        idx,
        completedJobResult(
          { output_data: j.output_data, credits_actual: j.credits_actual, credits: j.credits },
          nodeType,
          j.id as string,
          undefined, // usageLogId — already committed on the prior attempt; not needed for reuse
          undefined,
        ),
      )
    } catch {
      // Completed-but-no-output (shouldn't happen for a committed job) → skip so
      // the iteration re-runs rather than reusing an empty result.
    }
  }
  // R53: each reused step's charge includes its settled side holds (554) and
  // its settled steps (child jobs) — one read per table for the batch, noted on
  // the run like any other node's (run-step-charges.ts).
  const credits = await runCreditsFor([...byIndex.values()].flatMap((r) => (r.jobId ? [{ id: r.jobId }] : [])), ownerId)
  for (const [idx, r] of byIndex) {
    if (stepNotes) noteStepCharges(stepNotes, r.jobId, credits)
    byIndex.set(idx, { ...r, creditsUsed: withRunCharges(r.creditsUsed, r.jobId, credits) })
  }
  return byIndex
}

/**
 * Cancel the underlying job and refund, then throw `reason`.
 *
 * Race-safe: the UPDATE only flips a NON-terminal job. If the worker completed
 * + committed the job within the ≤3s poll gap (so the cancel raced a real
 * completion), we must NOT overwrite completed→cancelled (audit corruption) and
 * must NOT discard a result the user already paid for (the refund CAS no-ops
 * against committed credits → charge-without-delivery). In that case we ADOPT
 * the completion and return its result instead of throwing.
 */
export async function cancelJobAndThrow(
  jobId: string,
  usageLogId: string | undefined,
  reason: string,
  nodeType: string,
  creditsUsed: number | undefined,
  /** The run: its user (whose steps an adopted completion counts) and its step-charge notes. */
  ctx: Pick<OrchestratorContext, "userId" | "stepCharges">,
): Promise<ExecuteNodeResult> {
  // D10, BEFORE the flip: a metered LLM hold whose job already recorded a
  // billed cost is committed, never refunded (the reconcile sweep's rule).
  // One that cannot be committed yet stays with the sweep: the job is left
  // as it is — not cancelled, nothing refunded.
  // The stop rule (lib/stop-rule.ts): a job whose paid call already went out
  // is not cancelled or refunded — it finishes in its owner's library and is
  // charged; the node reads as stopped. A timeout follows the same rule (the
  // run goes on and is delivered late; only the node stops waiting).
  // The rule's one exception is a held job (parked on a reviewer): its call
  // went out, but a cancel withdraws it and refunds it, as on every cancel
  // path (D17) — a reservation is never left parked behind a reviewer.
  const timedOut = reason !== "Execution cancelled"
  let stopRow = await readStopRuleRow(jobId)
  if (!stopRow && (nodeType === "generate-video" || nodeType === "video-to-video"
    || stopsAtSegmentBoundary({ job_type: nodeType }) || ALTERNATE_ROUTE_JOB_TYPES.some(type => type === nodeType))) {
    stopRow = await readStopRuleRow(jobId)
    // A database outage is not evidence that a paid video is safe to cancel.
    if (!stopRow) throw new Error("Could not verify whether the video had already started")
  }
  const parked = stopRow?.live === true && typeof stopRow.status === "string" && isParkedJobStatus(stopRow.status)
  if (!parked && stopRow?.live && stopsAtSegmentBoundary(stopRow) && !unstartedSegmentJob(stopRow)) {
    await (await import("../../workers/shared.js")).requestJobStop(jobId)
    throw stoppedFinishingError(timedOut)
  }
  if (!parked && stopRow?.live && finishesWhenStopped(stopRow)) throw stoppedFinishingError(timedOut)
  const meteredVerdict = hasCredits() ? await settleMeteredHoldsBeforeCancel(jobId) : "not-metered"
  if (meteredVerdict === "retry") {
    throw new Error(reason)
  }
  // A job is cancelled only while its paid call has not gone out (a free
  // cancel): a call sent between the read above and this write keeps it running.
  // A held job is cancelled while it is still held.
  const live = supabase
    .from("jobs")
    .update({ status: "cancelled" })
    .eq("id", jobId)
    .not("status", "in", "(completed,failed,cancelled)")
  let flip = parked ? live.in("status", [...PARKED_JOB_STATUSES]) : withUnsentFilters(live, await videoRouteSchemaReady())
  if (stopRow && unstartedSegmentJob(stopRow)) flip = flip.in("status", ["queued", "pending"])
  const { data: flipped } = await flip
    // Real columns only: a returned column the table lacks fails the whole
    // UPDATE (it is one statement), which left the job running and unrefunded.
    .select("id, setHoldCreditId:input_data->>setHoldCreditId")

  if (flipped && flipped.length > 0) {
    // A cancelled SET job leaves no picture behind (no extra read for any other job).
    if (typeof (flipped[0] as { setHoldCreditId?: unknown }).setHoldCreditId === "string") {
      await (await import("../../lib/image-set-storage.js")).discardEndedSetImages(jobId)
    }
    // A job waiting for a concurrency slot leaves its line (harmless for one
    // that was running: only wait entries are dropped). Bounded, never throws.
    await withdrawFromLane(jobId)
    // 552: the job's metered SIDE holds settle on their own call-start
    // markers, after the flip, whatever its own hold's verdict below.
    await settleSideHoldsAfterFlip([jobId])
    // R38: a metered worker job judged pre-call before the flip may have sent
    // its first call in between — re-read now that the row is cancelled (the
    // worker can no longer start one). Started → its hold is kept and
    // reported, never refunded: the worker settles it when its call ends.
    // N1: nothing was committed before the flip — a hold with nothing in
    // flight is settled at its actual only now (the worker's call-start CAS
    // can no longer win).
    const afterFlip = meteredVerdict === "not-started" ? await settleMeteredHoldAfterFlip(jobId) : "refund"
    if (afterFlip === "kept") {
      throw new Error(reason)
    }
    // We genuinely cancelled a still-running job → refund + propagate cancel.
    // A hold settled at its actual just now is committed: only what is still
    // reserved is refunded (never a second metered settle of it).
    if (afterFlip === "settled") await refundReservedCreditsForJob(jobId).catch(() => {})
    else await refundJobCredits(usageLogId, jobId, reason)
    // A job polled without its usage log — one its own route reserved (a UGC
    // node's child step, any sync-HTTP job): its reservation is found by the
    // job. The worker drops the result of a job it finds cancelled, trusting
    // the canceller to have refunded, so without this the reservation stays
    // held. Once only: the settler refunds a log that is still `reserved`.
    if (!usageLogId && hasCredits()) {
      await refundReservedCreditsForJob(jobId).catch((err: unknown) => {
        console.warn(`[node-executor] refund of cancelled job ${jobId} failed:`, err)
      })
    }
    // (A job whose provider call was already out is never flipped here — the
    // stop rule's filters above — so no cancel refunds what the provider billed.)
    throw new Error(reason)
  }

  // 0 rows flipped on a job that is still live: its call went out in between.
  const now = await readStopRuleRow(jobId)
  if (now?.live && stopsAtSegmentBoundary(now)) {
    await (await import("../../workers/shared.js")).requestJobStop(jobId)
    throw stoppedFinishingError(timedOut)
  }
  if (now?.live && finishesWhenStopped(now)) throw stoppedFinishingError(timedOut)
  // 0 rows flipped → the job reached a terminal state in the poll gap.
  const { data: jobRecord } = await supabase
    .from("jobs")
    .select("status, output_data, error_message, credits_actual, credits, error_hint")
    .eq("id", jobId)
    .single()
  if (jobRecord?.status === "completed") {
    // Charge-with-delivery: honor the completion the user already paid for
    // rather than throwing "cancelled" and discarding the committed output.
    return withSideHoldChargeOf(completedJobResult(jobRecord, nodeType, jobId, usageLogId, creditsUsed, await settledMetered(jobId, jobRecord, creditsUsed)), ctx)
  }
  // Already failed (worker refunds failed jobs) or already cancelled — no
  // double-refund. Surface the job's own error if present, else the reason,
  // and the stable code a failed row recorded beside it (as the poll does).
  // A failed job's sentence goes on the run's copy as the poll's does: not for a
  // job whose request the content check answered (lib/content-check-replaced.ts).
  const gapWithheld = jobRecord?.status === "failed" && await failureTextWithheldFromRun(jobId)
  const gapErr = new Error(gapWithheld ? ANSWERED_REQUEST_FAILURE_MESSAGE : (jobRecord?.error_message as string) || reason) as Error & { errorCode?: string }
  const gapCode = jobRecord?.status === "failed" ? failedJobErrorCode(jobRecord.output_data, nodeType) : undefined
  if (gapCode) gapErr.errorCode = gapCode
  // …and a deployment wallet's reason and offer, as the poll carries them.
  if (jobRecord?.status === "failed") Object.assign(gapErr, walletRefusalFieldsOfJobHint(jobRecord.error_hint))
  throw gapErr
}

/** The job's columns the stop rule reads, and whether it is still live; null when the row cannot be read. */
async function readStopRuleRow(jobId: string): Promise<(StopRuleRow & { live: boolean }) | null> {
  try {
    // trash-read: stopping a run reads the job it stops, whatever became of it.
    const { data, error } = await supabase.from("jobs").select(await stopRuleSelect(`status, ${STOP_RULE_COLUMNS}`)).eq("id", jobId).maybeSingle()
    if (error || !data) return null
    const row = data as StopRuleRow & { status?: unknown }
    return { ...row, live: typeof row.status === "string" && !["completed", "failed", "cancelled"].includes(row.status) }
  } catch {
    return null
  }
}

/** Today's ceilings — what every job that declares no budget polls under. */
const DEFAULT_NODE_CEILINGS: NodeCeilings = nodeCeilings()

/** What a watched send's poll reads besides (`dead-send.ts`). */
const WATCHED_SEND_COLUMNS = "provider_task_id, provider_call_started_at, reconcile_last_error"

/** The row `pollJobToCompletion` reads each tick. */
interface JobPollRow extends RoutedWaitRow {
  status: string
  output_data: unknown
  error_message: string | null
  progress: number | null
  credits_actual: number | null
  credits: number | null
  error_hint: unknown
  error_detail?: string | null
  slot_wait_ms?: number | null
  lane_wait_ms?: number | null
  provider_task_id?: string | null
  provider_call_started_at?: string | null
  reconcile_last_error?: string | null
}

async function pollJobToCompletion(
  jobId: string,
  nodeType: string,
  ctx: OrchestratorContext,
  usageLogId?: string,
  creditsUsed?: number,
  initialCeilings: NodeCeilings = DEFAULT_NODE_CEILINGS,
  /** An ADOPTED live render's original start (see `AdoptedJobClocks`): both
   *  clocks count from the row, not from this call. Omitted → today's clocks
   *  (dispatch = now, processing = first poll that sees `processing`). */
  clocks?: AdoptedJobClocks,
  /** An ADOPTED send whose task id is not back (decided 2026-12-09): each
   *  tick also reads its heartbeat, and a send whose worker is gone is failed
   *  and refunded — `DeadSendReplacedError`, the step runs fresh. Watched until
   *  its task id comes back. */
  watchDeadSend = false,
): Promise<ExecuteNodeResult> {
  let watchingSend = watchDeadSend
  let processingStartTime: number | null = clocks?.processingStartedAtMs ?? null
  /** Raised once, the first tick the row reads as a routed run waiting on its
   *  route (lib/routed-wait.ts): both node clocks grow to the routed wait, and
   *  the run's cap by the same excess, so the node is never cancelled (and
   *  refunded) while the route may still finish and bill its task. */
  let ceilings = initialCeilings
  let routedWaitCounted = false
  let pollCycle = 0
  const pollStartTime = clocks?.dispatchedAtMs ?? Date.now()
  // A `pending_review` row is parked on a HUMAN, not on a worker (spec
  // 2026-09-03-job-policy-hook-design §6.3). Both clocks below must stop while
  // it is: without this, 90 minutes of review reaches `cancelJobAndThrow`,
  // whose CAS is `.not("status","in","(completed,failed,cancelled)")` — a
  // predicate that MATCHES `pending_review` — so the DAG cancels and refunds a
  // job a reviewer is actively looking at.
  let heldSinceMs: number | null = null
  let heldTotalMs = 0
  /** Held time already banked when the worker picked the job up, so the NODE
   *  timeout (which starts there) never gets credited for a hold that predates
   *  it. Zero in every real lane — the result gate can only hold a job that has
   *  already been processing — but it keeps the two clocks independent. */
  let heldBeforeProcessingMs = 0
  const heldSoFar = (): number => heldTotalMs + (heldSinceMs === null ? 0 : Date.now() - heldSinceMs)
  /** The job's total wait for an ffmpeg slot, as its worker last reported it
   *  (`jobs.slot_wait_ms`, Track 0.13, decided 2026-10-04). Queued behind other
   *  renders is not hung, so both node clocks below leave it out — but not the
   *  workflow cap (`maxChildHeldMs` is review holds only). It accumulates across
   *  a re-picked job's attempts and never shrinks here (two processors on one
   *  job would otherwise make it flap); an adopted render starts from the row's
   *  value, read before its first tick. Up to one heartbeat (60 s) behind. */
  let slotWaitMs = clocks?.slotWaitMs ?? 0
  /** What the row already held when this poll's clocks started fresh (an
   *  adoption with no clocks — those waits predate this poll's clocks, so they
   *  are not credited). Undefined until the first read; 0 with adopted clocks,
   *  which count from the row's own start. */
  let slotWaitAtStart: number | undefined = clocks ? 0 : undefined
  /** Concurrency lanes: how long the row has waited for a slot (`queued`) —
   *  the time between consecutive reads that found it `queued` (decided
   *  2026-10-30: nothing fails for waiting; only the queue timeout ends a
   *  wait). Both node clocks leave it out, and each wait also grows the run's
   *  `ctx.laneWaitMs`, which the workflow cap leaves out. A queued child
   *  adopted on a resume starts from its wait so far (`clocks.queuedMs`),
   *  which predates this attempt and so is never added to the run's. Stays 0
   *  — every clock exactly as before — for a job that never waits. */
  let queuedMs = clocks?.queuedMs ?? 0
  /** The queued time banked when the worker picked the job up: the processing
   *  clock starts there, so only a wait after it (none today — a started job
   *  is never parked) would come off it. */
  let queuedBeforeProcessingMs = 0
  /** Concurrency lanes: the time the job, once running, waited INSIDE its
   *  handler — for slots of its own calls, or on children that waited
   *  (`jobs.lane_wait_ms`, written while the wait lasts by
   *  `lib/concurrency-lanes/coordinator-wait.ts`). Both node clocks leave it
   *  out, and each growth is reported to the run (`addRunLaneWait`), so the
   *  workflow cap and the persisted run figure leave it out too. Counted from
   *  the row's figure at the first read that finds it `processing` (an
   *  adopted render's clocks count from the row's own start, so from 0), and
   *  capped at the queue timeout's bound. Stays 0 — every clock exactly as
   *  before — for a job that never waits. */
  let childLaneWaitMs = 0
  let laneWaitAtStart: number | undefined = clocks ? 0 : undefined
  let lastReadMs = Date.now()
  /** When this poll first found the job failed with a blocked result that keeps its charge, still unsettled. */
  let keptChargeSeenMs: number | null = null

  while (true) {
    // Check cancellation (fast path — already flagged by orchestrator or sibling node)
    if (ctx.cancelled) {
      return await cancelJobAndThrow(jobId, usageLogId, "Execution cancelled", nodeType, creditsUsed, ctx)
    }

    // Absolute timeout — prevents infinite polling when job never leaves "pending"
    // (e.g. worker down, queue full). Safety net beyond NODE_TIMEOUT_MS which only
    // starts counting after the worker picks up the job. Both clocks are
    // `POLL_ABSOLUTE_TIMEOUT_MS` / `NODE_TIMEOUT_MS` plus the job's declared
    // budget excess (`ceilings`, 0 for a job that declares none).
    if (Date.now() - pollStartTime - heldSoFar() - slotWaitMs - queuedMs - childLaneWaitMs > ceilings.pollAbsoluteMs) {
      return await cancelJobAndThrow(jobId, usageLogId, `Poll timeout: job did not complete within ${ceilings.pollAbsoluteMs / 1000}s (may still be pending in queue)`, nodeType, creditsUsed, ctx)
    }

    // Periodically re-check execution status from DB so mid-level cancellation
    // is detected without waiting for the level to finish.  Shared timestamp on
    // ctx ensures only one parallel node queries the DB per interval.
    pollCycle++
    if (await executionCancelledNow(ctx, pollCycle)) {
      return await cancelJobAndThrow(jobId, usageLogId, "Execution cancelled", nodeType, creditsUsed, ctx)
    }

    // Poll job status. credits_actual lets sync-HTTP nodes (which reserve +
    // commit inside their own route, so the orchestrator never received a
    // creditsUsed) report what they spent into the execution total. error_hint
    // (migration 376) is the worker's structured safety-block verdict — carried
    // onto the thrown Error below so it can ride into nodeStates[nodeId] the
    // way a mapped billing refusal's errorCode already does.
    // `slot_wait_ms` (migration 451) and `lane_wait_ms` (migration 568) only
    // once each has reached this shared database: naming a missing column
    // fails the whole select (poll-job-row.ts drops exactly the missing one).
    const POLL_COLUMNS = `status, output_data, error_message, progress, credits_actual, credits, error_hint, error_detail, ${ROUTED_WAIT_COLUMNS}${watchingSend ? `, ${WATCHED_SEND_COLUMNS}` : ""}`
    const { data: jobRecord } = await readPollJobRow<JobPollRow>(jobId, POLL_COLUMNS)

    if (!jobRecord) {
      throw new Error(`Job ${jobId} not found`)
    }
    // A watched send (decided 2026-12-09): its task id back → an adopted job
    // like any other; its worker gone (or the sweep got there first) → the
    // send is replaced and the step runs fresh, before the failure below
    // would end the node.
    if (watchingSend) {
      if (jobRecord.provider_task_id) watchingSend = false
      else if ((isDeadSend(jobRecord, Date.now()) || isSweptDeadSend(jobRecord)) && (await replaceDeadSend(jobId, Date.now()))) {
        throw new DeadSendReplacedError(jobId)
      }
    }
    if (!routedWaitCounted && waitsOnRoute(jobRecord)) {
      routedWaitCounted = true
      const routed = nodeCeilings(ROUTED_WAIT_BUDGET_MS)
      if (routed.excessMs > ceilings.excessMs) {
        addBudgetExcess(ctx, routed.excessMs - ceilings.excessMs)
        ceilings = routed
      }
    }

    const reportedSlotWait = Number(jobRecord.slot_wait_ms ?? 0)
    if (Number.isFinite(reportedSlotWait)) {
      slotWaitAtStart ??= reportedSlotWait
      const sinceStart = reportedSlotWait - slotWaitAtStart
      if (sinceStart > slotWaitMs) slotWaitMs = sinceStart
    }

    // Surface progress to the orchestrator so the UI can render a progress bar
    // during backend runs (Run-from-here, triggers). Without this, node-level
    // currentJobProgress stayed undefined and the bar never appeared.
    const status = jobRecord.status as string
    const readMs = Date.now()
    if (status === "queued") {
      queuedMs += readMs - lastReadMs
      addRunLaneWait(ctx, lastReadMs, readMs)
    }
    lastReadMs = readMs
    const reportedLaneWait = Number(jobRecord.lane_wait_ms ?? 0)
    if (Number.isFinite(reportedLaneWait)) {
      if (laneWaitAtStart === undefined && status === "processing") laneWaitAtStart = reportedLaneWait
      if (laneWaitAtStart !== undefined) {
        const sinceStart = cappedQueuedMs(reportedLaneWait - laneWaitAtStart)
        if (sinceStart > childLaneWaitMs) {
          addRunLaneWait(ctx, readMs - (sinceStart - childLaneWaitMs), readMs)
          childLaneWaitMs = sinceStart
        }
      }
    }

    // Accumulate the parked time BEFORE either timeout is evaluated, so the
    // tick that discovers the hold already counts. `heldSinceMs` stays set for
    // as long as the row is parked; it closes into `heldTotalMs` the moment the
    // review resolves (approve → completed, reject → failed, or a cancel).
    const awaitingReview = isParkedJobStatus(status)
    if (awaitingReview) {
      if (heldSinceMs === null) heldSinceMs = Date.now()
    } else if (heldSinceMs !== null) {
      heldTotalMs += Date.now() - heldSinceMs
      heldSinceMs = null
    }
    // Carried up so the orchestrator can take the same time off the
    // execution-level WORKFLOW_TIMEOUT_MS (types.ts :: maxChildHeldMs).
    const heldMs = heldSoFar()
    if (heldMs > (ctx.maxChildHeldMs ?? 0)) ctx.maxChildHeldMs = heldMs

    const progressValue = jobRecord.progress as number | null | undefined
    // A held job's progress never moves again, so the `typeof progress ===
    // "number"` guard alone would leave the canvas on a frozen bar with no
    // explanation. Emit on a parked tick regardless of the progress column,
    // and keep emitting once more when the hold clears so the flag is reset.
    if (ctx.onJobProgress && (typeof progressValue === "number" || awaitingReview)) {
      ctx.onJobProgress(jobId, typeof progressValue === "number" ? progressValue : 0, awaitingReview)
    }

    // Check terminal statuses BEFORE timeout — avoids cancelling a just-completed job
    if (status === "completed") {
      // R53: a step's charge includes its settled metered side holds (554) and its settled steps (child jobs).
      return withSideHoldChargeOf(completedJobResult(jobRecord, nodeType, jobId, usageLogId, creditsUsed, await settledMetered(jobId, jobRecord, creditsUsed)), ctx)
    }

    if (status === "failed" || status === "cancelled") {
      // A failed job whose request the content check answered with other texts: the run carries
      // neither its sentence nor its words, which may quote them (lib/content-check-replaced.ts;
      // the job keeps both, for admins).
      const withheld = status === "failed" && await failureTextWithheldFromRun(jobId)
      const errorMsg = withheld ? ANSWERED_REQUEST_FAILURE_MESSAGE : (jobRecord.error_message as string) ?? `Job ${status}`
      const err = new Error(errorMsg) as Error & { errorCode?: string; errorHint?: ErrorHint; errorDetail?: string; output?: NodeOutput }
      // Mirrors the mapped-billing-refusal errorCode precedent above:
      // the caller (orchestrator-worker.ts) copies this onto
      // nodeStates[nodeId] so the editor/MCP can act on it without
      // re-parsing the error_message prose.
      const hint = jobRecord.error_hint as ErrorHint | null | undefined
      if (hint) err.errorHint = hint
      // …and a credits hint a deployment's wallet decline wrote with its reason and offer reads as
      // that refusal (the code and the fields), as a node's own refused hold does.
      Object.assign(err, walletRefusalFieldsOfJobHint(hint))
      // …and the provider's own words (`jobs.error_detail`, redacted at the
      // write): the owner reads them beside the sentence, in the editor's run
      // history and over the API. Display only; never classified from. Not
      // for a job whose failure text is withheld (above).
      const detail = jobRecord.error_detail
      if (typeof detail === "string" && detail !== "" && !withheld) err.errorDetail = detail
      // …and so does what the refused run RETAINED. `failed` only: a CANCELLED
      // job never published a result, and a refund is in flight for it.
      if (status === "failed") {
        const retained = retainedOutputOfFailedJob(jobRecord.output_data, nodeType)
        if (retained) err.output = retained
        // …and the stable code a failed row recorded beside its sentence (UGC
        // Clip's `clipError.code`, e.g. `clip_voice_too_long`): the sentence
        // stays the error the canvas shows; the code is what clients branch on.
        const code = failedJobErrorCode(jobRecord.output_data, nodeType)
        if (code) err.errorCode = code
      }
      // A blocked result that keeps its charge (decided 2026-12-09): the node carries what its job was
      // charged, so the run's total counts it. The charge is settled a moment after the job fails: the poll
      // waits for it, bounded, and past the bound counts what has settled.
      if (status === "failed" && isKeptChargeHint(hint)) {
        const credits = await runCreditsFor([{ id: jobId }], ctx.userId)
        const figures = runCreditsOf(jobId, credits)
        if (figures?.status === "reserved" && Date.now() - (keptChargeSeenMs ??= Date.now()) < KEPT_CHARGE_SETTLE_WAIT_MS) {
          if (isWorkerDraining()) throw new DrainAbortError()
          await sleep(JOB_POLL_INTERVAL_MS)
          continue
        }
        noteStepCharges(ctx, jobId, credits)
        throw withChargedCredits(err, figures?.charged ?? 0)
      }
      throw err
    }

    // Detect when the worker picks up the job. `status === "processing"` (not
    // `!== "pending"`) is what the line above has always claimed: `queued` is
    // waiting for a concurrency slot, which no clock above counts,
    // and `pending_review` is a HOLD — starting the processing clock on it
    // would hand the node's whole 90-minute budget to the review queue.
    if (processingStartTime === null && status === "processing") {
      processingStartTime = Date.now()
      heldBeforeProcessingMs = heldMs
      queuedBeforeProcessingMs = queuedMs
    }

    // Check processing timeout — only starts once the worker picks up the job.
    // Queue wait time is bounded by the workflow-level timeout (WORKFLOW_TIMEOUT_MS).
    if (
      processingStartTime !== null &&
      Date.now() - processingStartTime - (heldMs - heldBeforeProcessingMs) - slotWaitMs - (queuedMs - queuedBeforeProcessingMs) - childLaneWaitMs > ceilings.processingMs
    ) {
      return await cancelJobAndThrow(jobId, usageLogId, `Node timeout after ${ceilings.processingMs / 1000}s of processing`, nodeType, creditsUsed, ctx)
    }

    // Deploy drain (SIGTERM): abort the wait so worker.close() returns inside
    // the drain window instead of sitting on a 90-minute node poll. THROW —
    // never cancelJobAndThrow: the child job is running in the video worker's
    // own process, and cancelling it HERE would refund a live provider call.
    // The orchestrator's BullMQ job is requeued (attempt not spent). What the
    // resume then does with the child depends on its row, NOT on this throw:
    // one that finished meanwhile is picked up by `reconcileNodeStatesFromJobs`;
    // one still in flight WITH `provider_task_id` is adopted and re-polled
    // (`cancelInFlightChildJobs`), and so is a started run the stop rule
    // leaves to finish — a fan-out iteration's included, for its own index
    // (decided 2026-12-09); a BUDGETED render (apply-edl) whose worker
    // is still heartbeating is adopted too, and polled on its original clocks —
    // the render never restarts because the orchestrator did. Any other job
    // still in flight WITHOUT a provider task (a short ffmpeg job, or a render
    // whose heartbeat went stale) is cancelled + refunded and the node
    // re-dispatched under a NEW jobId.
    if (isWorkerDraining()) throw new DrainAbortError()

    // Wait before next poll
    await sleep(JOB_POLL_INTERVAL_MS)
  }
}

// ---------------------------------------------------------------------------
// Component node execution
// ---------------------------------------------------------------------------

const COMPONENT_POLL_INTERVAL_MS = 3_000 // 3 seconds
// Audit A4: aligned with POLL_ABSOLUTE_TIMEOUT_MS (90 min) — the inner
// execution is allowed 90 minutes of work, so a 30-min parent wait failed the
// parent while the inner run kept executing AND kept charging.
// Track 0.11: the BASE wait. An inner execution that dispatched a long render
// (apply-edl) grows it by that execution's budget excess, exactly as the inner
// run's own clocks grew (`BudgetedDeadline` below).
const COMPONENT_TIMEOUT_MS = POLL_ABSOLUTE_TIMEOUT_MS

/** The copy (en) a component's canvas node shows for a preview refusal its
 *  inner run recorded as a stable code, which carries what held that run
 *  (`previewRefusalOfCode`; a render's code reads as it always has). */
function componentRefusalCopy(code: string | null | undefined): string | undefined {
  const refusal = previewRefusalOfCode(code)
  return refusal ? previewRefusalMessage(refusal.family, refusal.kind) : undefined
}

/** The inner execution a component wrapper job runs — stamped on the wrapper's
 *  `input_data._executionId` by the component route right after it starts it. */
async function componentInnerExecutionId(wrapperJobId: string): Promise<string | undefined> {
  const { data } = await supabase.from("jobs").select("input_data").eq("id", wrapperJobId).maybeSingle()
  const id = (data?.input_data as Record<string, unknown> | null | undefined)?._executionId
  return typeof id === "string" ? id : undefined
}

async function executeComponentNode(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  ctx: OrchestratorContext,
): Promise<{ output: NodeOutput; jobId: string; creditsUsed: number }> {
  const data = node.data as Record<string, unknown>
  const appSlug = data.appSlug as string
  const componentMetadata = data.componentMetadata as ComponentMetadata
  const exposedSettings = (data.exposedSettings as Record<string, unknown>) ?? {}
  const depth = ctx.componentDepth ?? 0
  const ancestorIds = ctx.executingComponentIds ?? []

  // Cycle detection
  if (ancestorIds.includes(appSlug)) {
    throw new Error(`Component cycle detected: ${appSlug} is already executing in the ancestor chain`)
  }

  // Depth check
  if (depth >= 5) {
    throw new Error(`Component nesting depth exceeded (max 5). Current depth: ${depth}`)
  }

  // Build inputOverrides (handle-aware). Compound handle ids (nodeId::portId)
  // get routed to the sub-workflow-input node's __injectedPortValues slot via
  // applyHandleInputOverride — mirrors the frontend component-executor.
  const inputOverrides: Record<string, Record<string, unknown>> = {}

  for (const handle of componentMetadata.inputs) {
    const value =
      resolvedInputs.componentInputMap?.[handle.id] ??
      resolvedInputs[handle.fieldKey as keyof ResolvedInputs] ??
      (handle.type === "image" ? resolvedInputs.imageUrl : undefined) ??
      (handle.type === "video" ? resolvedInputs.videoUrl : undefined) ??
      (handle.type === "audio" ? resolvedInputs.audioUrl : undefined) ??
      (handle.type === "text" ? resolvedInputs.prompt : undefined)
    if (value !== undefined) {
      applyHandleInputOverride(inputOverrides, handle, value)
    }
  }

  // Pick up config-panel input values (stored in exposedSettings as "nodeId:fieldKey")
  for (const handle of componentMetadata.inputs) {
    if (isHandleInputWired(inputOverrides, handle)) continue
    const settingKey = `${handle.id}:${handle.fieldKey}`
    const settingVal = exposedSettings[settingKey]
    if (settingVal !== undefined && settingVal !== "") {
      applyHandleInputOverride(inputOverrides, handle, settingVal)
    }
  }

  const mergedOverrides = mergeExposedSettings(inputOverrides, exposedSettings, componentMetadata)

  // Call the component-execute route via internal HTTP.
  // Uses the shared-secret internal-orchestrator auth, same as other sync HTTP nodes.
  const port = process.env.BACKEND_PORT || process.env.PORT || "8000"
  const res = await loopbackFetch(
    `http://localhost:${port}/v1/component/execute`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Orchestrator-Secret": config.INTERNAL_ORCHESTRATOR_SECRET,
        // The rate limiter's key; the body's userId stays the identity (#1888).
        "X-Internal-User-Id": ctx.userId,
        // The component's inner run is nested in this one: it takes no run slot (concurrency lanes).
        [PARENT_EXECUTION_HEADER]: ctx.executionId,
        // And the component's own job is a step of it (`lib/step-of-run.ts`).
        [STEP_OF_RUN_HEADER]: ctx.executionId,
      },
      body: JSON.stringify({
        appSlug,
        inputOverrides: mergedOverrides,
        pinnedVersion: (data.pinnedVersion as number) || undefined,
        componentDepth: depth + 1,
        executingComponentIds: [...ancestorIds, appSlug],
        userId: ctx.userId,
        // The inner run is a NEW job: without this a parent the preview stop
        // rule does not apply to (queued before the deploy) would still have
        // its component refused. The route honors it on the internal lane only.
        previewStopRule: ctx.previewStopRule === true,
        // A run kept to the cheap lanes keeps its component's inner run there too.
        ...(ctx.cheapLanesOnly === true ? { cheapLanesOnly: true } : {}),
        // P14: the component route replies 202 and starts a SEPARATE execution
        // in the background — a header would die with this wrapper request, so
        // the parent's resolved payer rides the BODY into the child execution's
        // payload (the route honors it on the internal lane only).
        billingContext: ctx.billingContext,
      }),
    },
    { label: "Component execute call to /v1/component/execute" },
  )

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}))
    throw new Error((errBody as Record<string, { message?: string }>).error?.message ?? `Component execute failed (${res.status})`)
  }

  const { jobId } = (await res.json()) as { jobId: string }

  // Surface the wrapper jobId so the orchestrator can track it
  if (ctx.onJobCreated) ctx.onJobCreated(node.id, jobId)

  // Poll wrapper job. The wait is COMPONENT_TIMEOUT_MS plus the inner
  // execution's budget excess (Track 0.11), looked up from the database only
  // once the base is spent — so a component with nothing budgeted inside times
  // out exactly as before, and one whose inner run renders for hours is not
  // abandoned (and its inner run cancelled) at minute 90.
  // …and by the time the inner run has waited for concurrency slots (its own
  // run slot, if it took one, and its jobs'), looked up the same lazy way:
  // queued time never counts (decided 2026-10-30).
  const deadline = new BudgetedDeadline(
    COMPONENT_TIMEOUT_MS,
    async () => {
      const innerId = await componentInnerExecutionId(jobId)
      return innerId ? executionBudgetExcessMs(innerId, ctx.userId) : 0
    },
    async () => {
      const innerId = await componentInnerExecutionId(jobId)
      return innerId ? executionQueuedMs(innerId, ctx.userId, { includeOwnWait: true }) : 0
    },
  )
  const startTime = Date.now()
  while (!(await deadline.reached(Date.now() - startTime))) {
    if (ctx.cancelled) throw new Error("Component execution cancelled")

    const { data: job } = await supabase
      .from("jobs")
      .select("status, output_data, error_message, credits_actual, progress, error_hint")
      .eq("id", jobId)
      .single()

    if (!job) throw new Error("Component wrapper job not found")

    if (job.status === "completed") {
      const outputData = (job.output_data ?? {}) as Record<string, string>
      // The component node's excess is its inner execution's: the parent's cap
      // grows by it exactly as it would for a long render dispatched directly.
      const innerId = (job.output_data as Record<string, unknown> | null)?._executionId
      addBudgetExcess(
        ctx,
        Math.max(deadline.excessMs, typeof innerId === "string" ? await executionBudgetExcessMs(innerId, ctx.userId) : 0),
      )
      // …and its queued time, as a direct child's wait would: the parent's
      // cap leaves it out. Credited as a wait that ended now, no longer than
      // this node has waited. Read only when the deadline already saw a wait
      // or the run started with lanes enforced: nothing queues otherwise.
      if (deadline.queuedMs > 0 || ctx.runDispatch?.lanesEnforced === true) {
        const innerQueued = Math.max(deadline.queuedMs, typeof innerId === "string" ? await executionQueuedMs(innerId, ctx.userId, { includeOwnWait: true }) : 0)
        const now = Date.now()
        addRunLaneWait(ctx, now - Math.min(innerQueued, now - startTime), now)
      }
      // credits_actual on the wrapper job = the inner execution's
      // total_credits_used (set by component-execute.ts on completion). This is
      // a SEPARATE workflow_executions row, so surfacing it here is the ONLY
      // path that folds component spend into the parent execution total — no
      // double-count (the inner total is never otherwise added to the parent).
      const creditsActual = job.credits_actual
      return {
        output: { _outputResults: outputData },
        jobId,
        creditsUsed: typeof creditsActual === "number" ? creditsActual : 0,
      }
    }

    if (job.status === "failed") {
      // A refusal the inner run recorded as a STABLE CODE (the preview stop
      // rule) reads as its copy on the canvas node; the code rides `errorCode`
      // for clients that branch on it, as the sub-workflow backstop does.
      const copy = componentRefusalCopy(job.error_message)
      if (copy) {
        const err = new Error(copy) as Error & { errorCode?: string }
        err.errorCode = job.error_message!
        throw err
      }
      // An inner step a deployment's wallet declined with its reason and offer: the wrapper's
      // hint (routes/component-execute.ts) reads as that refusal on this node, as on the step's own.
      throw Object.assign(new Error(job.error_message ?? "Component execution failed"), walletRefusalFieldsOfJobHint(job.error_hint))
    }

    // Same drain contract as the job poll above: THROW, never cancel. The inner
    // component execution is its own orchestrator job and resumes on its own.
    if (isWorkerDraining()) throw new DrainAbortError()

    await sleep(COMPONENT_POLL_INTERVAL_MS)
  }

  // Audit A4: on timeout, CANCEL the inner execution instead of abandoning it
  // — previously the parent failed while the inner run kept executing and
  // charging until its own 90-min limits. Cancel the inner child jobs
  // (pre-provider refunded; in-flight left to their own lifecycle), flip the
  // inner execution, and CAS-fail the wrapper job + refund its reservation so
  // the component sweep doesn't have to mop up an hour later. All best-effort
  // — the timeout error must propagate regardless.
  try {
    const { data: wrapperRow } = await supabase
      .from("jobs")
      .select("input_data")
      .eq("id", jobId)
      .maybeSingle()
    const innerExecutionId = (wrapperRow?.input_data as Record<string, unknown> | null)?._executionId
    if (typeof innerExecutionId === "string") {
      // No `adoptLiveBudgetedRenders`: the parent has given up, so an inner
      // render that is still running is cancelled (it stops at its next chunk
      // boundary), not kept alive for a resume that will never come.
      await cancelInFlightChildJobs(innerExecutionId, ctx.userId)
      await supabase
        .from("workflow_executions")
        .update({
          status: "cancelled",
          error_message: "Cancelled: parent component node timed out",
          completed_at: new Date().toISOString(),
        })
        .eq("id", innerExecutionId)
        // The inner run is this run's owner's (component-execute creates it for them).
        .eq("user_id", ctx.userId)
        .in("status", ["pending", "running", "stopping"])
      // An inner run still waiting to start leaves its line (keyed by its id).
      await withdrawFromLane(innerExecutionId)
    }
    const { data: failedWrapper } = await supabase
      .from("jobs")
      .update({
        status: "failed",
        error_message: `Component execution timed out after ${Math.round(deadline.limitMs / 60000)} minutes`,
        completed_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .in("status", ["pending", "processing"])
      .select("id")
    if (failedWrapper && failedWrapper.length > 0) {
      await refundReservedCreditsForJob(jobId)
    }
  } catch (err) {
    console.warn(`[node-executor] component-timeout cleanup failed for ${jobId}:`, err)
  }

  throw new Error(`Component execution timed out after ${Math.round(deadline.limitMs / 60000)} minutes`)
}

/** How long a poll waits for a blocked result's kept charge to settle before it counts what has (decided 2026-12-09). */
export const KEPT_CHARGE_SETTLE_WAIT_MS = 60_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Speaker View's source check at a feeder's dispatch (R5): see `speaker-view-source.ts`. */
async function speakerViewSourceGate(
  node: SimpleNode,
  allNodes: SimpleNode[],
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData: Record<string, unknown> | undefined,
  runNodeIds: ReadonlySet<string> | undefined,
): Promise<void> {
  if (!allNodes.some((n) => n.type === "speaker-view")) return
  await speakerViewDispatchGate(node, allNodes, edges, nodeStates, undefined, triggerData, runNodeIds)
}

/** Speaker View's wired video, measured (D16): see `lib/speaker-view-clip-run.ts`. */
async function speakerViewClipOfRun(node: SimpleNode, resolvedInputs: ResolvedInputs) {
  const { speakerViewClipOfRun: measure } = await import("../../lib/speaker-view-clip-run.js")
  // `data.edl` is read as an edit by the builder (like the wired one), so it
  // is passed too: a node with both is refused without a download.
  const inlineEdl = (node.data as { edl?: unknown } | undefined)?.edl
  return measure({ ...resolvedInputs, inlineEdl })
}

/** Speaker View's face tracks as its run sends them (P3.9): the shared glue
 *  (`resolveSpeakerViewTracksOfNode`) with this user's server reads. */
async function speakerViewTracksOfRun(node: SimpleNode, resolvedInputs: ResolvedInputs, userId: string) {
  const { resolveSpeakerViewTracksOfNode, speakerViewTracksServerDeps } = await import("../../lib/speaker-view-tracks-io.js")
  return resolveSpeakerViewTracksOfNode(node, resolvedInputs, speakerViewTracksServerDeps(userId))
}

/**
 * The placeholder row of a node refused at its input stamp, and the copy the
 * stamp already stored in the job's scratch folder (`discardDeletedJobScratch`):
 * both go. Never throws — it runs while the node unwinds a refusal or a stop,
 * and a failed cleanup must not replace that error (a `DrainAbortError` stays
 * one, so the run is still handed back). A row or a file left behind is the
 * daily sweep's.
 */
async function dropRefusedStampedJob(jobId: string): Promise<void> {
  try {
    await supabase.from("jobs").delete().eq("id", jobId)
  } catch (err) {
    console.warn(`[orchestrator] Could not delete refused job ${jobId}'s placeholder row: ${err instanceof Error ? err.message : String(err)}`)
  }
  await discardDeletedJobScratch(jobId)
}

/**
 * Whether a failed job's failure text stays off the run's copy of it: the
 * content check answered its request with other texts, or its record could
 * not be read (lib/content-check-replaced.ts; never asked until the database
 * may hold such a request). The job keeps it, for admins. Loaded only here.
 */
async function failureTextWithheldFromRun(jobId: string): Promise<boolean> {
  const { runCopyWithheld } = await import("../../lib/content-check-replaced.js")
  return runCopyWithheld(jobId)
}
