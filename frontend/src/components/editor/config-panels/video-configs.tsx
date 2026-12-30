"use client"

import { useLocalizeNodeLabel, useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { useMemo, useState, useEffect, useRef, Suspense, memo } from "react"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { useOfferedModels } from "./use-offered-models"
import { hasCredits } from "@/lib/edition"
import { creditUnits, creditUnitLabel } from "@/lib/credit-units"
import { lazyWithRetry } from "@/lib/lazy-with-retry"
import { VideoProSegmentPicker } from "./video-pro-segment-picker"
import { Input } from "@/components/ui/input"
import { ClampedNumberInput } from "@/components/ui/clamped-number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { getCachedCredits, prefetchModelCredits, useSeedanceHdMinimumCredits } from "@/ee/hooks/use-model-credits"
import { EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC } from "@/types/nodes"
import type {
  ImageToVideoData,
  VideoToVideoData,
  TextToVideoData,
  GenerateVideoNodeData,
  GenerateVideoProNodeData,
  EditVideoProNodeData,
  MotionTransferData,
  VideoUpscaleData,
  VideoDepthData,
  ExtendVideoData,
  SpeechToVideoData,
  FaceSwapData,
  VideoRetakeData,
  CharacterNodeData,
  SwitchXData,
  VideoAnalysisNodeData,
  VideoAuditNodeData,
  WorkflowNode,
} from "@/types/nodes"
import { GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK, VIDEO_I2V_MODELS, VIDEO_T2V_MODELS, VIDEO_V2V_MODELS, VIDEO_GEN_MODELS, GVP_PROVIDERS, EVP_PROVIDERS, MOTION_TRANSFER_MODELS, VIDEO_DEPTH_MODELS, KIE_VIDEO_DURATIONS, KIE_T2V_DURATIONS, VIDEO_DURATION_OPTIONS, PROVIDERS_WITH_END_FRAME, VIDEO_RATIOS, SEEDANCE_2_VIDEO_RATIOS, PROVIDERS_WITH_REFERENCES, V2V_DURATION_OPTIONS, V2V_RESOLUTION_OPTIONS, V2V_ALEPH_ASPECT_RATIOS, EXTEND_VIDEO_MODELS, getVideoResolutionOptions, getVideoEditResolutionOptions, gvpVideoResolutionOptions, gvpShownResolution, gvpAspectRatioOptions, gvpAspectRatioRunsAs, getAspectRatiosForVideoModel, getAspectRatiosForVideoRun, videoRunAspectRatioShown, getVideoModelCapabilitiesTooltip, withoutDeniedModels } from "./model-options"
import { isMenuRowWithheld } from "./model-options"
import {
  SEEDANCE_DRAFT_FINALIZE_PROVIDER,
  seedanceDraftFinalizeResolutionOf,
  modelTakesSeed,
  isAutoVideoDuration,
  hasFeature,
  MODEL_CATALOG,
  normalizeVideoUpscaleResolution,
  videoUpscaleResolutionsFor,
  videoAspectRatioThatRenders,
  videoRunSendsPicture,
} from "@nodaro/shared/model-catalog"
import { TOPAZ_VIDEO_FPS_CHOICES, TOPAZ_VIDEO_RESOLUTIONS, clampTopazVideoFps, isTopazVideoResolution, NODARO_VIDEO_UPSCALE_PROVIDER, type NodaroVideoUpscaleMode, type TopazVideoResolution } from "@nodaro/shared/models"
import { EXTEND_VIDEO_DEFAULT_PROVIDER, geminiOmniExtendEstimateSource, geminiOmniExtendResolution, isGeminiOmniExtendProvider, isSeedanceExtendPricedBySecondsSent, seedanceExtendOfferedResolutions, nodaroVideoUpscaleModeTierOf, seedanceExtendRateCreditId } from "@nodaro/render-rules"
import { extendVideoPricingUnits } from "@/lib/extend-video-estimate"
import { unitQuoteCredits, unitQuoteIdFor } from "@/lib/unit-quote"
import { motionTransferShownSize, motionTransferSizes, motionTransferSnap } from "@/lib/motion-transfer-sizes"
import { TOPAZ_VIDEO_RESOLUTION_LABELS, VIDEO_UPSCALE_RESOLUTION_LABELS } from "@/lib/topaz-video-labels"
import { nodeStartFrameOnlyProblem, offersVideoResolution, startFrameOnlyText } from "@/lib/video-start-frame-only"
import { catalogModelLabel } from "@/lib/catalog-model-text"
import { nodaroTransparentRunsHere, nodaroVideoUpscaleShownMode, topazVideoQuotedTarget } from "@/lib/video-utility-estimate"
import { isVeoProvider, isSeedance2Provider, isSeedanceVideoEditProvider, isMinimaxH3Provider, isGeminiOmniProvider, isHappyWanProvider, editResolutionProblem, speaksWan3Request, isViduQ4Provider, isMagi2Provider, isKling4Provider, isKling4FlashProvider, kling4KeyframeFrameCap, isGrokVideo15Provider, isPixverseV6MaxProvider, isLtx25Provider, videoTakesHdr, videoKeyframesMiddleCap, VIDEO_REF_LIMITS_BY_PROVIDER, defaultVideoAspectRatio, maxSegmentSecFor, supportsExtendRender, SEEDANCE_2_REF_LIMITS, VIDEO_PROMPT_MAX, getMaxVideoPromptChars, getMaxVideoPromptCharsForRun, getMaxNegativePromptChars, type GvpAnchorChoice, isMuseVideo2Provider, videoReferenceRunLengthSec, type VideoRunReferenceInputs } from "@nodaro/shared/models"
import { generateVideoQuoteLane, gvpAnchorChoicesFor, offersVideoSize, seedanceFinalizeResolutionOfNode, videoEditRunSize, videoRunLength, videoRunSize, videoSizeShown, nodeReferenceRun } from "@nodaro/render-rules"
import { isQuotedForFramesWithReferences, videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { videoUpscaleProviderSwitchPatch } from "@/lib/video-upscale-provider-switch"
import { HAILUO_DEFAULT_RESOLUTION, videoToVideoProviderOf, videoSourceTrimMaxSec, extendHasSoundSwitch, isCatalogExtendProvider, isGrokExtendProvider, isPixverseExtendProvider, pricedOutputDurationSec, snapToNearestDuration, GROK_EXTEND_PROVIDER, type CatalogExtendProvider, wanRun } from "@nodaro/shared/models"
import { VIDEO_AUDIT_BUCKET_CREDITS, catalogExtendCreditId, geminiOmniExtendQuoteCreditId, grokExtendCreditId, grokExtendSeconds, grokExtendWiredSourceResolution, ltxExtendDurationSec, pixverseExtendQuality, drivingAudioMaxSec, drivingAudioMinSec, drivingAudioOf, isDrivingAudioRun, speechToVideoRun, SPEECH_TO_VIDEO_FPS, SPEECH_TO_VIDEO_FRAMES, SPEECH_TO_VIDEO_RESOLUTIONS, SPEECH_TO_VIDEO_STEPS } from "@nodaro/shared/credits"
import { characterMentionSlug, characterMentionableAssetArrays, entityImageUrl, locationMentionSlug, resolveEffectiveSourceType } from "@nodaro/shared/entities"
import { sourceCharacterNames, sourceOriginId } from "./source-character-names"
import { DEFAULT_LABEL_BY_SOURCE, type ReferenceSource, type ConnectedReference } from "@nodaro/shared/types"
import { FRAME_TARGET_HANDLES, referenceModalityForHandle } from "@nodaro/shared/workflow"
import { useAnalysisAccess } from "@/hooks/use-analysis-access"
import { rememberAnalysisMode } from "@/lib/analysis-mode"
import { videoAnalysisTierOptions, VIDEO_ANALYSIS_TIER_LABELS, VIDEO_ANALYSIS_TIERS, VIDEO_ANALYSIS_LEGACY_MODELS, DEFAULT_VIDEO_ANALYSIS_TIER, isVideoAnalysisTier, pickableLlmModels } from "@nodaro/shared/llm-models"
import { llmModelShownName } from "@/lib/llm-model-shown-name"
import { clampSmartCutWindow, SMART_CUT_WINDOW_MIN, SMART_CUT_WINDOW_MAX, SMART_CUT_WINDOW_DEFAULT } from "@nodaro/shared/edl"
import { uiResolutionFill } from "@nodaro/shared/video"
import { VIDEO_DEPTH_PROVIDERS, VIDEO_DEPTH_MODEL_SIZES, VIDEO_DEPTH_RESOLUTIONS, videoDepthLevers, videoDepthColormaps, resolveVideoDepthColormap, resolveVideoDepthProvider } from "@nodaro/shared/media"
import { DEFAULT_OWN_MOTION } from "@nodaro/prompts/doctrine"
import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { probeVideoAnalysis } from "@/lib/api"
import { entityActiveImageUrl } from "@/lib/entity-output-url"
import { PromptLengthCounter } from "./prompt-length-counter"
import { ModelSearchSelect } from "./model-search-select"
import { ModelDescriptionHint } from "./model-description-hint"
import { ModelSelectOption } from "./model-select-option"
import { SeedanceDraftToggle, SeedanceDraftResolutionHint, isSeedanceDraftOn, hasStaleSeedanceDraft } from "./seedance-draft-toggle"
import { SeedanceTaskTypeSelect, SeedanceExtendAutoLengthHint, seedanceTaskTypePanelState, hasStaleSeedanceTaskType } from "./seedance-task-type-select"
import { seedanceClipKept, withShownDuration } from "@/lib/seedance-task-type"
import { useWiredSettingField } from "./wired-settings-context"
import { useSeedanceTaskTypeAsRun } from "@/hooks/use-seedance-task-type-as-run"
import { generateVideoProviderSnap, hdrResolutionOptions, videoHdrSnap, videoSizeAndLengthSnap } from "@/lib/generate-video-provider-snap"
import { Switch } from "@/components/ui/switch"
import { MappableField } from "./mappable-field"
import { TagTextarea } from "./tag-textarea"
import type { RefImageItem } from "./tag-textarea"
// `{video:N}` / `{audio:N}` autocomplete builders live in a neutral module to
// avoid a circular import (this file imports `usePromptEditorRefs`, which in
// turn consumes these builders). Imported here so the config-panel
// `referenceImages` can append them (full image+video+audio parity with the
// inline/modal surface), and re-exported so callers + the Task 3.1 test keep
// importing them from `../video-configs`.
import { buildVideoRefVideoAutocomplete, buildVideoRefAudioAutocomplete } from "./video-audio-ref-items"
export { buildVideoRefVideoAutocomplete, buildVideoRefAudioAutocomplete }
import { PromptEditor } from "@/lib/picker-ui"
import { usePromptEditorRefs } from "@/components/nodes/inline-node-prompt/use-prompt-editor-refs"
// Lazy-loaded so the heavy Kling3 studio panel ships in its OWN chunk instead
// of being statically bundled into the video-configs chunk. config-panel.tsx
// lazy-imports the same module path, so both share a single on-demand chunk.
const Kling3StudioConfig = lazyWithRetry(() => import("./kling3-studio-config").then(m => ({ default: m.Kling3StudioConfig })))
import { AspectRatioSelector } from "./aspect-ratio-selector"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Checkbox } from "@/components/ui/checkbox"
import { ConnectedMediaList, getSourceThumbnail } from "./connected-media-list"
import { InjectedReferenceList } from "./injected-reference-list"
import { SeedanceReferenceTip } from "./seedance-reference-tip"
import { FramesAndReferencesTip } from "./frames-references-tip"
import { FrameFitFields, previewFrameDelivery, supportsReferenceDelivery, isFrameFit, isFrameDelivery } from "./frame-fit-fields"
import { removeMentionToken, makeRemoveWiredSource, appendSuppressedSlug } from "./injected-reference-helpers"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { RetiredModelNote } from "./retired-model-note"
import { repickForgets, withPickedChoice } from "@/lib/retired-choices"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { PromptFieldFinalView, PromptFieldModeToggle } from "./prompt-field-final-view"
import { useFinalPromptSegments, negativeRoutingCaption } from "./use-final-prompt-segments"
import { usePromptFieldMode } from "@/hooks/use-prompt-field-mode"
import { ConnectedCinematographySources } from "./connected-cinematography-sources"
import { ExtraRefsSection } from "./extra-refs-section"
import type { ConfigProps, SourceNodeInfo } from "./types"
import { PromptHelperButton } from "./prompt-helper-button"
import { SpanRangeSlider } from "./span-range-slider"
import { SnippetMenuButton } from "./snippet-menu-button"
import { useFreeVideoLimits } from "@/hooks/use-free-video-limits"
import { EXTEND_VIDEO_ROW_LOCK, lockedVideoDuration, lockedVideoModel, lockedVideoResolution } from "@/lib/free-video-locks"
import { klingPreviewOffered } from "@/lib/surface-availability"
import { videoSoundOn, videoSoundPatch } from "@/lib/video-sound"
import { KLING_PREVIEW_MAX_IMAGES, klingPreviewLeversOffered, klingPreviewPictureWires, klingPreviewPicturesNotUsed, routeChoiceRowLock, routeSoundSwitch, seedanceDraftFinish4kLeftOutForLength, seedanceDraftFinishRowLock, seedanceFinishDraftOf } from "@/lib/route-choice-options"
import { RouteChoiceNotice } from "./route-choice-notice"
import { LockableSelectItem } from "./lockable-select-item"
import { kling26SoundOn, klingSoundPatch } from "./kling-settings"
import { PixverseV6MaxFields, type PixverseV6MaxFieldData } from "./pixverse-v6-max-fields"
import { Ltx25Fields, ltx25LengthSnap, ltx25OfferedDurations, type Ltx25FieldData } from "./ltx-2-5-fields"
import { Magi2Fields, type Magi2FieldData } from "./magi-2-fields"
import { MuseVideo2Fields, type MuseVideo2FieldData } from "./muse-video-2-fields"
import { useSnippetPool } from "@/hooks/queries/use-prompt-snippets-queries"
import { NsfwFilterCheckbox } from "./nsfw-filter-checkbox"
import { useWalletNotedState } from "@/hooks/use-wallet-refusal-note"
import { WalletRefusalNote } from "@/components/wallet-refusal-note"

// ---------------------------------------------------------------------------
// Character @-mention autocomplete — builds the RefImageItem[] passed as
// `referenceImages` to <TagTextarea>. Each wired upstream character expands
// into a canonical entry plus one entry per asset variant (expressions /
// poses / motions / angles / bodyAngles / lighting) so typing `@kira-smile`
// in the prompt resolves the right asset. Mirrors the editor-side builder in
// image-configs.tsx (GenerateImageConfig / ModifyImageConfig) — simplified
// because video data types have no `characterDefinitionIds` (only wired
// upstreams). Generic image upstreams (generate-image, upload-image, etc.)
// are included so users can also reference them positionally via the @
// suggestion list, mirroring image-configs behavior.
// ---------------------------------------------------------------------------

const VIDEO_REF_SOURCE_BY_TYPE: Record<string, ReferenceSource> = {
  "upload-image": "wired-image",
  "generate-image": "wired-image",
  "edit-image": "wired-image",
  "image-to-image": "wired-image",
  "modify-image": "wired-image",
  "upscale-image": "wired-image",
  "remove-background": "wired-image",
  "extract-frame": "wired-image",
  "scene": "wired-image",
  "character": "wired-character",
  "face": "wired-face",
  "object": "wired-object",
  "creature": "wired-creature",
  "location": "wired-location",
}

/** Location variant buckets — kept in lockstep with backend
 *  `LOCATION_VARIANT_BUCKETS` in payload-builder.ts and the runtime path in
 *  `execute-node.ts`. */
const VIDEO_LOCATION_VARIANT_BUCKETS = [
  "timeOfDay",
  "weather",
  "seasons",
  "angles",
  "lighting",
  "atmosphereMotions",
] as const

interface VideoRefAutocompleteEntry {
  readonly id: string
  readonly url: string
  readonly defaultName: string
  readonly source: ReferenceSource
  /**
   * The CONSUMER node's target handle this upstream is wired into
   * (`"references"` / `"imageReferences"` for image refs, `"startFrame"` /
   * `"endFrame"` for frames). Carried so the `{image:N}` token numbering in
   * `toRefImageItems` can exclude frames — editor token N must equal backend
   * `reference_image_urls` slot N (frames are appended at the tail by
   * `resolveSeedance2Inputs`, never numbered). The connected-references DISPLAY
   * path (`toConnectedReferences`) ignores this field, so its output is
   * unchanged.
   */
  readonly targetHandle?: string
  readonly characterSlug?: string
  readonly variantSlug?: string
  readonly variantDisplayName?: string
  /** Character asset bucket this entry came from ("boards", "expressions", …);
   *  undefined = canonical. Display-only (menu ordering + Board badge). */
  readonly bucket?: string
  /**
   * Location fields, populated for `source === "wired-location"` entries.
   * Mirror the analogous character fields. The canonical entry has only
   * `locationSlug` set; per-variant entries set bucket + slug + displayName
   * as well. Slice 3 of Location Studio Phase 2 #2 surfaces these in the
   * `@`-autocomplete.
   */
  readonly locationSlug?: string
  readonly locationVariantBucket?: string
  readonly locationVariantSlug?: string
  readonly locationVariantDisplayName?: string
  readonly defaultUsageMode?: import("@nodaro/shared/entities").UsageMode
  /** Character LoRA training status — drives `<TrainedPill>` in autocomplete. */
  readonly loraTrainingStatus?: string | null
}

export function buildVideoRefAutocomplete(
  sources: ReadonlyArray<SourceNodeInfo>,
): VideoRefAutocompleteEntry[] {
  const out: VideoRefAutocompleteEntry[] = []
  // What each wired character is called — the run's own rule (each unnamed node its own "Character N").
  const characterNames = sourceCharacterNames(sources)
  for (const s of sources) {
    const effectiveType = resolveEffectiveSourceType(s.type, s.sourceHandle)
    const refSource = VIDEO_REF_SOURCE_BY_TYPE[effectiveType]
    if (!refSource) continue
    const nd = s.nodeData ?? {}

    // Character upstream: expand into canonical + one entry per asset variant
    // so the `@kira` / `@kira-smile` typeahead in the prompt editor sees them.
    if (effectiveType === "character") {
      const charData = nd as unknown as CharacterNodeData
      // Latin identity seed, NOT display copy: the same `wiredCharacterNames`
      // the run reads, never a localized fallback (a slug keeps only [a-z0-9]).
      const named = characterNames.get(sourceOriginId(s))
      const charName = named?.name ?? ""
      const slug = named?.slug ?? ""
      if (slug) {
        const defaultUsageMode = charData.defaultUsageMode
        const loraTrainingStatus = charData.loraTrainingStatus ?? null
        const canonicalUrl =
          // The portrait the run sends: the node's output (entityImageUrl).
          entityImageUrl(nd) ||
          (nd.generatedImageUrl as string) ||
          (nd.url as string) ||
          ""
        if (canonicalUrl) {
          out.push({
            id: s.id,
            url: canonicalUrl,
            defaultName: charName,
            source: "wired-character",
            targetHandle: s.targetHandle,
            characterSlug: slug,
            variantSlug: undefined,
            variantDisplayName: "canonical",
            defaultUsageMode,
            loraTrainingStatus,
          })
        }
        // All {name,url}[] variant buckets (incl. wardrobe + detail close-ups) +
        // sheets — single source of truth shared with the image expansion sites.
        const assetArrays = characterMentionableAssetArrays(charData as unknown as Record<string, unknown>)
        for (const [arrayName, items] of Object.entries(assetArrays)) {
          for (const item of items) {
            if (!item.url) continue
            const variantSlug = characterMentionSlug(item.name)
            if (!variantSlug) continue
            out.push({
              id: `${s.id}_${arrayName}_${variantSlug}`,
              url: item.url,
              defaultName: `${charName} / ${item.name}`,
              source: "wired-character",
              targetHandle: s.targetHandle,
              characterSlug: slug,
              variantSlug,
              bucket: arrayName,
              variantDisplayName: item.name,
              defaultUsageMode,
              loraTrainingStatus,
            })
          }
        }
        continue
      }
      // Unnamed character — fall through to generic upstream handling.
    }

    // Location upstream: expand into canonical + per-bucket-variant entries
    // so `@oldlibrary:1` and `@oldlibrary:1:weather/rain` both surface in
    // the autocomplete. Mirrors `expandLocationNodeIntoRefs` in
    // execute-node.ts (runtime path) for slice 3 of Location Studio Phase 2 #2.
    if (effectiveType === "location") {
      // Latin identity seed — see the character note above.
      const locName = (nd.locationName as string) || s.label || "Location"
      const locSlug = locationMentionSlug(locName) || undefined
      const sourceUrl = nd.sourceImageUrl as string | undefined
      if (sourceUrl && locSlug) {
        out.push({
          id: s.id,
          url: sourceUrl,
          defaultName: locName,
          source: "wired-location",
          targetHandle: s.targetHandle,
          locationSlug: locSlug,
          locationVariantDisplayName: "canonical",
        })
        for (const bucket of VIDEO_LOCATION_VARIANT_BUCKETS) {
          const items = nd[bucket]
          if (!Array.isArray(items)) continue
          for (const item of items) {
            const variantName = (item as { name?: string }).name
            const variantUrl = (item as { url?: string }).url
            if (!variantName || !variantUrl) continue
            const variantSlug = locationMentionSlug(variantName)
            if (!variantSlug) continue
            out.push({
              id: `${s.id}_${bucket}_${variantSlug}`,
              url: variantUrl,
              defaultName: `${locName} / ${variantName}`,
              source: "wired-location",
              targetHandle: s.targetHandle,
              locationSlug: locSlug,
              locationVariantBucket: bucket,
              locationVariantSlug: variantSlug,
              locationVariantDisplayName: variantName,
            })
          }
        }
        continue
      }
      // Fall through to generic upstream handling when the location has no
      // source image yet (still-rendering or empty node).
    }

    const url =
      entityActiveImageUrl(nd) ||
      (nd.generatedImageUrl as string) ||
      (nd.url as string) ||
      (nd.sourceImageUrl as string) ||
      (nd.referenceImageUrl as string) ||
      ""
    if (!url) continue
    out.push({
      id: s.id,
      url,
      defaultName: s.label || s.type,
      source: refSource,
      targetHandle: s.targetHandle,
    })
  }
  return out
}

/**
 * Convert the autocomplete entries into `ConnectedReference[]` for the
 * `<InjectedReferenceList>` component. Drops the imageIndex (which is just
 * the position in this list — the component recomputes it).
 */
function toConnectedReferences(entries: ReadonlyArray<VideoRefAutocompleteEntry>): ConnectedReference[] {
  return entries.map((ref) => ({
    id: ref.id,
    defaultName: ref.defaultName,
    source: ref.source,
    url: ref.url,
    characterSlug: ref.characterSlug,
    variantSlug: ref.variantSlug,
    variantDisplayName: ref.variantDisplayName,
    locationSlug: ref.locationSlug,
    locationVariantBucket: ref.locationVariantBucket,
    locationVariantSlug: ref.locationVariantSlug,
    locationVariantDisplayName: ref.locationVariantDisplayName,
    defaultUsageMode: ref.defaultUsageMode,
  }))
}

// Frame target handles (start/end keyframes) are excluded from `{image:N}`
// numbering — see the shared `FRAME_TARGET_HANDLES` (single source of truth,
// also consumed by the inline/modal builder in `connected-references.ts` so the
// two surfaces can't drift). A wired start frame must NOT steal slot 1; the
// backend appends frames at the TAIL of `reference_image_urls`.
export function toRefImageItems(entries: ReadonlyArray<VideoRefAutocompleteEntry>): RefImageItem[] {
  return entries
    .filter((ref) => !FRAME_TARGET_HANDLES.has(ref.targetHandle ?? ""))
    .map((ref, i) => ({
    url: ref.url,
    label: ref.defaultName,
    // Map `wired-location` → "location" so the autocomplete renders cyan
    // location pills (slice 3 of Location Studio Phase 2 #2). Other
    // `wired-*` sources keep the existing "character" routing — they
    // share the violet pill until their own pill types ship.
    source:
      ref.source === "wired-image" ? "wired"
      : ref.source === "wired-location" ? "location"
      : "character",
    index: i + 1,
    defaultLabel: DEFAULT_LABEL_BY_SOURCE[ref.source],
    // NB deliberately NO `isExtraRef` here: this list is built from wired graph
    // EDGES only (`buildVideoRefAutocomplete`), so an extra ref can never reach
    // it — unlike the image path, which appends
    // `expandExtraRefsToConnectedReferences`. Leaving it undefined is correct,
    // not an omission.
    characterSlug: ref.characterSlug,
    variantSlug: ref.variantSlug,
    variantDisplayName: ref.variantDisplayName,
    bucket: ref.bucket,
    locationSlug: ref.locationSlug,
    locationVariantBucket: ref.locationVariantBucket,
    locationVariantSlug: ref.locationVariantSlug,
    locationVariantDisplayName: ref.locationVariantDisplayName,
    defaultUsageMode: ref.defaultUsageMode,
    loraTrainingStatus: ref.loraTrainingStatus,
  }))
}

/**
 * Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): with an audio clip wired the clip is as long as its
 * audio, so the panel shows this in place of the length (whose stored value is kept). Every video panel
 * shows it for the same wiring the price reads (`isDrivingAudioRun` over the node's audio wires).
 */
function DrivingAudioLengthNote({ provider }: { provider: string }) {
  const t = useT()
  return (
    <p className="text-[11px] leading-snug text-muted-foreground px-1">
      {t("vidcfg.drivingAudioLength", {
        min: drivingAudioMinSec(provider),
        max: drivingAudioOf(provider)?.maxSec ?? 0,
        short: drivingAudioMaxSec(provider, { resolution: "1440p" }),
      })}
    </p>
  )
}

/** The audio clips wired into a video node, on any audio reference handle (`audioReferences`, `reference-audio`). */
function wiredAudioCount(sources: ReadonlyArray<{ readonly targetHandle?: string | null }>): number {
  return sources.filter((s) => referenceModalityForHandle(s.targetHandle) === "audio").length
}

/**
 * The note beside a resolution that takes a start frame only (Grok Imagine
 * Video 1.5 at 1080p) while other frames are wired: the run's refusal, in the
 * same sentence. The saved value is kept, never snapped to another tier.
 */
function StartFrameOnlyResolutionNote({ provider, data, hasEndFrame, inBetweenFrameCount }: {
  provider: string
  data: { readonly resolution?: unknown; readonly duration?: unknown }
  hasEndFrame: boolean
  inBetweenFrameCount: number
}) {
  const t = useT()
  const problem = nodeStartFrameOnlyProblem(provider, data, { hasEndFrame, inBetweenFrameCount })
  if (!problem) return null
  return (
    <p role="status" className="px-1 text-[11px] leading-snug text-amber-500">
      {startFrameOnlyText(provider, problem, "vidcfg.startFrameOnlyResolution", t)}
    </p>
  )
}

/**
 * The note under the length of a model that renders a reference run at one
 * length only (the catalog's `referenceRunDurationSec`, VEO 3.1 Lite: 8 s),
 * shown while the node is set up as such a run at another length: the length
 * it renders. `run` is what the node sends as references (`nodeReferenceRun`),
 * the reading the server's own rules take. The saved length is kept.
 */
function ReferenceRunLengthNote({ provider, duration, run }: {
  provider: string | undefined
  duration: unknown
  run: VideoRunReferenceInputs
}) {
  const t = useT()
  const seconds = videoReferenceRunLengthSec(provider, run)
  if (seconds === undefined || typeof duration !== "number" || duration <= 0 || duration === seconds) return null
  return (
    <p role="status" className="px-1 text-[11px] leading-snug text-muted-foreground">
      {t("vidcfg.referenceRunLengthNote", { n: seconds })}
    </p>
  )
}

/** Every handle id that carries a reference (image, video or audio) into an
 * image-to-video run: the ids the input resolver reads as references. */
const MAGI_2_I2V_REFERENCE_HANDLES: ReadonlySet<string> = new Set([
  "references", "reference-videos", "reference-audio",
  "imageReferences", "videoReferences", "audioReferences",
])

function KlingPreviewFields({
  data, onUpdate, sources, fieldMappings, onMapField, nodeType, freeResLock, soundSwitch, referenceImages, frames = 0,
}: Pick<ConfigProps<ImageToVideoData | TextToVideoData | GenerateVideoNodeData>, "data" | "onUpdate" | "sources" | "fieldMappings" | "onMapField"> & {
  nodeType: "image-to-video" | "text-to-video" | "generate-video"
  freeResLock: (resolution: string) => string | null | undefined
  soundSwitch: ReturnType<typeof routeSoundSwitch>
  /** How many reference pictures are wired into the node. */
  referenceImages: number
  /** How many frames (start, end) are wired beside them. */
  frames?: number
}) {
  const t = useT()
  const provider = "kling-4-5-preview"
  // A draft and a silent run take no reference pictures (decided 2026-12-27): with any wired,
  // neither lever is offered. One that is already on stays shown, so it can be turned off.
  const leversOffered = klingPreviewLeversOffered(referenceImages)
  // The frames keep their seats: the pictures past the limit are not used, and the panel says so before the run.
  const notUsed = klingPreviewPicturesNotUsed(referenceImages, frames)
  const soundOn = videoSoundOn(provider, data)
  return (
    <>
      {notUsed > 0 && (
        <span className="text-[11px] leading-snug text-amber-500">
          {notUsed === 1
            ? t("vidcfg.droppedRefImage", { limit: KLING_PREVIEW_MAX_IMAGES })
            : t("vidcfg.droppedRefImages", { count: notUsed, limit: KLING_PREVIEW_MAX_IMAGES })}
        </span>
      )}
      {(data.draft || (leversOffered && data.duration !== 3 && data.aspectRatio !== "auto")) && (
        <SeedanceDraftToggle provider={provider} draft={data.draft} resolutionField="resolution" onUpdate={onUpdate} />
      )}
      <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={videoSizeShown(provider, undefined, data)} disabled={data.draft === true} onValueChange={(resolution) => onUpdate({ resolution })}>
          <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {getVideoResolutionOptions(provider)?.map(o => <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{o.label}</LockableSelectItem>)}
          </SelectContent>
        </Select>
      </MappableField>
      {nodeType !== "text-to-video" && <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <AspectRatioSelector routeNode={{ nodeType, data: { ...data, provider } }}
          options={getAspectRatiosForVideoModel(provider)} value={data.aspectRatio || defaultVideoAspectRatio(provider)}
          onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })} />
      </MappableField>}
      {(!soundOn || (leversOffered && klingPreviewOffered("silent") && (data.draft || data.resolution !== "480p") && data.duration !== 3 && data.aspectRatio !== "auto")) && (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={soundOn} {...soundSwitch} onChange={e => onUpdate(videoSoundPatch(e.target.checked))} />
          {t("vidcfg.generateAudioDefaultOn")}
        </label>
      )}
    </>
  )
}

function ImageToVideoConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, onUpdateNode, nodeRefs, refMap, nodeId }: ConfigProps<ImageToVideoData> & { nodeId?: string }) {
  // The free-credit video limits: what the server would refuse is shown locked, with why.
  const freeVideoLimits = useFreeVideoLimits()
  // A choice the model is not offered right now (lib/route-choice-options.ts) is left out of the
  // menu, or greyed when the node still holds it; then the free-credit limits.
  const freeResLock = (r: string) => routeChoiceRowLock({ nodeType: "image-to-video", data: { ...data, provider: data.provider || "seedance-2-fast" } }, "resolution", r, data.resolution, t("routeChoice.unavailable")) ?? lockedVideoResolution(freeVideoLimits, (data.provider || "seedance-2-fast"), r)
  const freeDurLock = (d: number | string) => routeChoiceRowLock({ nodeType: "image-to-video", data: { ...data, provider: data.provider || "seedance-2-fast" } }, "duration", d, data.duration, t("routeChoice.unavailable")) ?? lockedVideoDuration(freeVideoLimits, (data.provider || "seedance-2-fast"), d, referenceRun)
  const localizeOption = useLocalizeOptionLabel()
  // Re-render when the deployment's availability sets arrive: they land
  // after the first paint, and without a subscription this dropdown would
  // keep showing every model for the rest of the session.
  useSurfaceAvailability()
  const t = useT()
  const promptSnippets = useSnippetPool("video", "prompt")
  const negativeSnippets = useSnippetPool("video", "negative")
  // Per-field Edit⇄Final toggle (persisted in node data). Provider-less path —
  // this panel's preview was provider-less; behavior-preserving downgrade per
  // spec (no buildImagePrompt-style upgrade in this task).
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    negativeSnippets,
    // Predict the video provider's negative routing (native vs appended Avoid:)
    // via the shared helper — matches the panel's own effective provider.
    videoProvider: data.provider || "seedance-2-fast",
  })
  useEffect(() => { prefetchModelCredits(VIDEO_I2V_MODELS.map((m) => m.value)) }, [])
  const [lightboxImage, setLightboxImage] = useState<string | null>(null)

  const currentI2VProvider = data.provider || "seedance-2-fast"
  // The clip the run makes, as the Generate Video panel reads it: what the size and length controls below show.
  const runSize = videoRunSize(data.provider, "image-to-video", data)
  const runLength = videoRunLength(data.provider, "image-to-video", data)
  // The sound switch is never moved onto a value the model is not offered right now (lib/route-choice-options.ts).
  const soundSwitch = routeSoundSwitch({ nodeType: "image-to-video", data: { ...data, provider: currentI2VProvider } }, t("routeChoice.unavailable"))

  // Fail-safe: when the current provider doesn't expose a resolution lever
  // (or the cached value isn't in its valid set), clear/snap so admin
  // defaults and stale state can't poison the request payload. Same for
  // duration — the rendered Select defaults to allowedDurations[0] when
  // data.duration is invalid, but without a snap data.duration carries the
  // stale value into the request and into credit pricing.
  // The size and the length move by `videoSizeAndLengthSnap`: on a switch of the
  // model to its own default, as the panel opens to the ones the run makes.
  const isLtx25I2v = isLtx25Provider(currentI2VProvider)
  // The model the snap last ran for: a value the model is not offered right now moves only on a switch.
  const snappedFor = useRef(currentI2VProvider)
  useEffect(() => {
    const switched = snappedFor.current !== currentI2VProvider
    snappedFor.current = currentI2VProvider
    const updates: Partial<ImageToVideoData> = videoSizeAndLengthSnap(data, currentI2VProvider, "image-to-video", freeVideoLimits, switched)
    // Start/end frame handling — a stale value the select cannot render is
    // cleared, and delivery is cleared outright on a model with no reference-
    // image support (the lever does not exist there; the backend collapses it
    // to frame mode anyway).
    if (data.frameFit !== undefined && !isFrameFit(data.frameFit)) {
      updates.frameFit = undefined
    }
    if (data.frameDelivery !== undefined && (!isFrameDelivery(data.frameDelivery) || !supportsReferenceDelivery(currentI2VProvider))) {
      updates.frameDelivery = undefined
    }
    // Aspect ratio — snap a stale EXPLICIT value (e.g. Seedance's "adaptive" /
    // "21:9" / "4:3" / "3:4") to the new provider's first valid option when it
    // isn't in that provider's set. Reads the same option source the dropdown
    // renders, so it's data-driven (no hardcoded provider list) and prevents a
    // backend Zod reject at generate-time. Left untouched when unset (undefined
    // resolves to the provider's own run default).
    const aspectOpts = getAspectRatiosForVideoModel(currentI2VProvider)
    if (data.aspectRatio && !aspectOpts.some((o) => o.value === data.aspectRatio)) {
      updates.aspectRatio = aspectOpts[0]?.value as ImageToVideoData["aspectRatio"]
    }
    if (hasStaleSeedanceDraft(currentI2VProvider, data.draft)) updates.draft = undefined
    if (hasStaleSeedanceTaskType(currentI2VProvider, data.referenceTaskType)) updates.referenceTaskType = undefined
    // LTX 2.5: the Generate Video rule (`generateVideoProviderSnap` — its 1080p /
    // 10 s defaults, its frame rate, no negative prompt), then the length its
    // resolution and frame rate allow, moved in view as the server moves it.
    if (isLtx25I2v) {
      const ltx25 = generateVideoProviderSnap(data as Record<string, unknown>, currentI2VProvider, freeVideoLimits, { switched })
      Object.assign(updates, ltx25)
    }
    if (Object.keys(updates).length > 0) {
      onUpdate(updates)
    }
  }, [currentI2VProvider]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!isLtx25I2v) return
    const snap = ltx25LengthSnap(currentI2VProvider, data as unknown as Ltx25FieldData)
    if (Object.keys(snap).length > 0) onUpdate(snap as Partial<ImageToVideoData>)
  }, [currentI2VProvider, data.resolution, data.fps, data.duration]) // eslint-disable-line react-hooks/exhaustive-deps

  const baseDurations = KIE_VIDEO_DURATIONS[data.provider || "seedance-2-fast"] || null
  // Hailuo 2.3 Pro/Standard: 1080P only supports 6s duration
  const allowedDurations = isLtx25I2v
    ? [...ltx25OfferedDurations(currentI2VProvider, data as unknown as Ltx25FieldData)]
    : baseDurations && (data.provider === "hailuo-2.3-pro" || data.provider === "hailuo-2.3") && data.resolution === "1080P"
      ? baseDurations.filter((d) => d <= 6)
      : baseDurations
  const supportsEndFrame = PROVIDERS_WITH_END_FRAME.includes(data.provider || "seedance-2-fast")
  const supportsReferences = PROVIDERS_WITH_REFERENCES.includes(data.provider || "seedance-2-fast")
  const isVeo = isVeoProvider(data.provider)
  const isVeoRefMode = isVeo && data.veoMode === "reference"

  const connectedImages = useMemo(() => {
    const imageTypes = ["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"]
    return sources.filter((s) => imageTypes.includes(s.type) && s.targetHandle !== "references").map((s) => {
      let displayLabel = s.label
      if (s.targetHandle === "startFrame") {
        displayLabel = t("vidcfg.frameStartPrefix", { label: s.label })
      } else if (s.targetHandle === "endFrame") {
        displayLabel = t("vidcfg.frameEndPrefix", { label: s.label })
      }

      return {
        id: s.id,
        type: s.type,
        label: displayLabel,
        imageUrl: getSourceThumbnail(s),
        targetHandle: s.targetHandle,
      }
    })
  }, [sources, t])

  const connectedRefImages = useMemo(() => {
    return sources.filter((s) => s.targetHandle === "references").map((s) => ({
      id: s.id, type: s.type, label: s.label, imageUrl: getSourceThumbnail(s),
    }))
  }, [sources])
  // The wires that bring the run a reference picture, a wired Character's or Location's included: what the prompt counter and Kling 4.5 Preview's levers read.
  const pictureWires = Math.max(connectedRefImages.length, klingPreviewPictureWires(sources))
  // What the node sends as references, as its run and the server's rules read it (the length a reference run renders, its free-credit lock).
  const referenceRun = nodeReferenceRun("image-to-video", data as unknown as Record<string, unknown>, connectedRefImages.length, "image-to-video")
  // Sources wired specifically into the `references` handle. Pre-filtered here
  // so `<ConnectedMediaList>` only sees (and reorders) the reference-image
  // connections — start/end frame edges live in their own pre-existing media
  // list above and have their own ordering field.
  const refSources = useMemo(
    () => sources.filter((s) => s.targetHandle === "references"),
    [sources],
  )

  // Character @-mention autocomplete: wired-character upstreams expand into
  // canonical + per-variant entries (mirrors image-configs.tsx Task 6 + 8b3b3c13).
  const refImagesForAutocomplete = useMemo<RefImageItem[]>(
    () => [
      // Image refs (frame-excluded) first, then the independently-numbered
      // reference-VIDEO + reference-AUDIO items — full {image:N}/{video:N}/
      // {audio:N} parity with the inline/modal surface (usePromptEditorRefs).
      // The video/audio builders self-gate on referenceModalityForHandle, so
      // they yield [] for panels with no such handle wired (no-op there).
      ...toRefImageItems(buildVideoRefAutocomplete(sources)),
      ...buildVideoRefVideoAutocomplete(sources),
      ...buildVideoRefAudioAutocomplete(sources),
    ],
    [sources],
  )


  const maxRefImages = data.provider === "grok-i2v" ? 6 : data.provider === "kling-3-omni" ? 7 : 3

  const hasEndFrame = connectedImages.some((img) => img.targetHandle === "endFrame")
  // Whether the run sends a picture (its image, or a reference image):
  // Seedance 2.6 renders "Adaptive" from one only, and a run with none at
  // 16:9 (`pictureOnlyAspectRatios`, decided 2026-12-21).
  const i2vSendsPicture = videoRunSendsPicture({
    frame: connectedImages.length > 0 || (typeof data.imageUrl === "string" && data.imageUrl.length > 0),
    referenceImages: connectedRefImages.length,
  })

  if (data.provider === "kling-3.0") {
    return <Suspense fallback={null}><Kling3StudioConfig data={data} onUpdate={onUpdate} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} nodes={nodes} edges={edges} onUpdateNode={onUpdateNode} nodeId={nodeId} /></Suspense>
  }

  return (
    <div className="flex flex-col gap-3">
      <RouteChoiceNotice nodeType="image-to-video" nodeId={nodeId} data={data as unknown as Record<string, unknown>} edges={edges} />
      {connectedImages.length > 0 && (
        <ConnectedMediaList
          sources={sources}
          mediaOrder={data.connectedImageOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ connectedImageOrder: order })}
          acceptedTypes={new Set(["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"])}
          mediaType="image"
          primaryLabel={t("vidcfg.startFrame")}
        />
      )}
      <StartFrameOnlyResolutionNote provider={currentI2VProvider} data={data} hasEndFrame={hasEndFrame} inBetweenFrameCount={connectedRefImages.length} />

      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video">
        <ModelSearchSelect
          value={data.provider || "seedance-2-fast"}
          onChange={(v) => onUpdate({ provider: v as ImageToVideoData["provider"] })}
          options={withoutDeniedModels(VIDEO_I2V_MODELS, { nodeType: "image-to-video" })}
          getTooltip={getVideoModelCapabilitiesTooltip}
          lockFor={(v) => lockedVideoModel(freeVideoLimits, v)}
          ariaLabel={t("field.provider")}
        />
      </MappableField>
      <ModelDescriptionHint modelId={data.provider} />

      {/* Resolved-mode indicator — see the twin in GenerateVideoConfigImpl.
          Wan 3.0 runs the SAME resolveSeedance2Inputs resolver, so it folds a
          frame into the reference pool exactly like Seedance 2 / MiniMax H3
          and needs the same preview; `limits` keeps the drop count on the
          provider's own image cap (wan-3 = 10, not Seedance's 9). */}
      {(isSeedance2Provider(currentI2VProvider) || isMinimaxH3Provider(currentI2VProvider) || speaksWan3Request(currentI2VProvider) || isViduQ4Provider(currentI2VProvider) || isMagi2Provider(currentI2VProvider)) && (() => {
        const modeLimits = { ...SEEDANCE_2_REF_LIMITS, ...(VIDEO_REF_LIMITS_BY_PROVIDER[currentI2VProvider] ?? {}) }
        const s2 = resolveSeedance2Inputs({
          firstFrameUrl: connectedImages.some((img) => img.targetHandle !== "endFrame") ? "first" : undefined,
          lastFrameUrl: hasEndFrame ? "last" : undefined,
          refImageUrls: Array.from({ length: connectedRefImages.length }, (_, i) => `r${i}`),
          refVideoUrls: Array.from({ length: ((data.referenceVideoUrls as readonly unknown[] | undefined) ?? []).length }, (_, i) => `v${i}`),
          refAudioUrls: Array.from({ length: ((data.referenceAudioUrls as readonly unknown[] | undefined) ?? []).length }, (_, i) => `a${i}`),
          limits: modeLimits,
        })
        // Frame delivery runs BEFORE this resolver on the backend: when it
        // resolves to reference (auto on the Seedance 2.0 family, or chosen),
        // the frames reach the provider as reference images and the sentence
        // the dispatch step appends is the one that lands in the prompt.
        const dv = previewFrameDelivery({
          provider: currentI2VProvider,
          requested: data.frameDelivery,
          hasStartFrame: connectedImages.some((img) => img.targetHandle !== "endFrame"),
          hasEndFrame,
          userRefCount: connectedRefImages.length,
          prompt: data.prompt,
        })
        const mode = dv.delivery === "reference" ? "reference" : s2.mode
        const promptSuffix = dv.delivery === "reference" ? dv.promptSuffix : s2.promptSuffix
        const label = mode === "reference"
          ? t("vidcfg.modeReference")
          : mode === "first-last-frame" ? t("vidcfg.modeFirstLastFrame") : t("vidcfg.modeFirstFrame")
        return (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2">
            <span className="text-[11px] font-medium text-foreground">{t("vidcfg.modeLabel", { label })}</span>
            {promptSuffix && (
              <span className="text-[11px] leading-snug text-muted-foreground">
                {t("vidcfg.appendedToPrompt", { suffix: promptSuffix })}
              </span>
            )}
            {s2.droppedRefImages > 0 && (
              <span className="text-[11px] leading-snug text-amber-500">
                {s2.droppedRefImages === 1
                  ? t("vidcfg.droppedRefImage", { limit: modeLimits.images })
                  : t("vidcfg.droppedRefImages", { count: s2.droppedRefImages, limit: modeLimits.images })}
              </span>
            )}
          </div>
        )
      })()}

      {/* VEO mode toggle */}
      {isVeo && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("vidcfg.generationMode")}</Label>
          <Select value={data.veoMode || "frame-to-frame"} onValueChange={(v) => onUpdate({ veoMode: v as "frame-to-frame" | "reference" })}>
            <SelectTrigger className="h-8 text-xs" aria-label={t("vidcfg.generationMode")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="frame-to-frame">{t("vidcfg.frameToFrame")}</SelectItem>
              <SelectItem value="reference">{t("vidcfg.referenceMode")}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground px-1">
            {isVeoRefMode
              ? t("vidcfg.veoReferenceModeNote")
              : t("vidcfg.veoFrameToFrameNote")}
          </p>
        </div>
      )}

      {/* Reference images section (Grok / VEO reference mode). Drag-to-reorder
          is essential because the positional Image-N letters in the assembled
          prompt are assigned by array index — without reorder the user can't
          control which character is "Image 1" vs "Image 2". */}
      {supportsReferences && (!isVeo || isVeoRefMode) && connectedRefImages.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("vidcfg.referenceImages")} ({connectedRefImages.length}/{maxRefImages})</Label>
          <ConnectedMediaList
            sources={refSources}
            mediaOrder={data.connectedRefImageOrder ?? []}
            onUpdateOrder={(order) => onUpdate({ connectedRefImageOrder: order })}
            mediaType="image"
          />
          <p className="text-[11px] text-muted-foreground px-1">
            {t("vidcfg.connectRefImagesNote", { max: maxRefImages })}
          </p>
        </div>
      )}

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="image-to-video" currentPrompt={data.prompt || ""} provider={data.provider} duration={isAutoVideoDuration(data.duration) ? undefined : data.duration} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt || ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("vidcfg.phDescribeMotion")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptCharsForRun(currentI2VProvider, pictureWires, isQuotedForFramesWithReferences(currentI2VProvider, { id: nodeId ?? "", type: "image-to-video", data }, nodes, edges))} modelLabel={currentI2VProvider} />
          </>
        )}
      </MappableField>

      {/* Negative Prompt — visible for every model that takes one (a model
          with catalog `noNegativePrompt`, LTX 2.5, hides it). Kling family
          providers send it natively as `negative_prompt`; non-native providers
          get it appended to the prompt as "Avoid: …" by the backend helper. */}
      {MODEL_CATALOG[currentI2VProvider]?.noNegativePrompt !== true && (
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={(data as Record<string, unknown>).negativePrompt as string || ""} onInsert={(v) => onUpdate({ negativePrompt: v })} target="negative" media="video" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <Textarea
              rows={2}
              value={(data as Record<string, unknown>).negativePrompt as string || ""}
              onChange={(e) => onUpdate({ negativePrompt: e.target.value })}
              placeholder={t("imgcfg.thingsToAvoid")}
            />
            <PromptLengthCounter value={(data as Record<string, unknown>).negativePrompt as string || ""} max={getMaxNegativePromptChars(currentI2VProvider)} modelLabel={currentI2VProvider} noun={t("vidcfg.negativePrompt")} />
          </>
        )}
      </MappableField>
      )}

      {/* Unified injected-references list — shows wired upstreams, character
          canonicals, @-mention variants AND canonical fallbacks in the final
          API order. Drag to reorder; × removes the edge, mention token, or
          adds to the canonical-suppression list. */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />
      <FramesAndReferencesTip
        hasFrame={connectedImages.some((img) => img.targetHandle === "startFrame" || img.targetHandle === "endFrame")}
        hasReference={connectedRefImages.length > 0}
      />

      <ExtraRefsSection
        extraRefs={data.extraRefs}
        onChange={(next) => onUpdate({ extraRefs: next })}
        consumerNodeId={nodeId}
        nodes={nodes}
        edges={edges ?? []}
      />

      {(isVeoProvider(data.provider)) && (
        <>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              options={[
                { value: "Auto", label: t("vidcfg.autoFromImage") },
                { value: "16:9", label: t("vidcfg.169Landscape") },
                { value: "9:16", label: t("vidcfg.916Portrait") },
              ]}
              value={data.aspectRatio || "16:9"}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          {(() => {
            const opts = getVideoResolutionOptions(currentI2VProvider)
            return opts && opts.length > 0 ? (
              <div>
                <Label className="text-xs">{t("field.resolution")}</Label>
                <Select
                  value={(data.resolution as string) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {t("vidcfg.veo4kUpscaleNote")}
                </p>
              </div>
            ) : null
          })()}
          <div>
            <Label className="text-xs">{t("field.seedOptional")}</Label>
            <Input
              type="number"
              min={10000}
              max={99999}
              placeholder="10000–99999"
              value={data.seed ?? ""}
              onChange={(e) => onUpdate({ seed: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
            <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.sameSeedSimilar")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="generateAudio"
                checked={videoSoundOn(data.provider, data)}
                onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
                {...soundSwitch}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="generateAudio" className="text-xs">{t("vidcfg.generateAudio")}</label>
            </div>
            <p className="text-xs text-muted-foreground px-1">{t("vidcfg.veo31Audio")}</p>
          </div>
          {/* VEO auto-translate — the provider silently translates
              non-English prompts (and lightly rewrites English ones).
              Disable when the exact wording is load-bearing, e.g. the
              perfect-loop seal phrase. */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="i2v-enableTranslation"
                checked={data.enableTranslation !== false}
                onChange={(e) => onUpdate({ enableTranslation: e.target.checked })}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="i2v-enableTranslation" className="text-xs">{t("vidcfg.autoTranslateEnglish")}</label>
            </div>
            <p className="text-xs text-muted-foreground px-1">
              {t("vidcfg.veoAutoTranslateNote")}
            </p>
          </div>
        </>
      )}
      {isDrivingAudioRun(currentI2VProvider, wiredAudioCount(sources)) ? (
        <DrivingAudioLengthNote provider={currentI2VProvider} />
      ) : (
      <MappableField field="duration" label={t("field.durationSeconds")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        {allowedDurations ? (
          <Select
            value={String(runLength ?? allowedDurations[0])}
            onValueChange={(v) => onUpdate({ duration: parseInt(v, 10) })}
          >
            <SelectTrigger aria-label={t("field.durationSeconds")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {withShownDuration(allowedDurations, runLength).map((d) => (
                <LockableSelectItem key={d} value={String(d)} locked={freeDurLock(String(d))}>{isAutoVideoDuration(d) ? t("vidcfg.durationAuto") : t("vidcfg.nSeconds", { n: d })}</LockableSelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            type="number"
            min={1}
            max={30}
            value={data.duration ?? ""}
            onChange={(e) => onUpdate({ duration: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
          />
        )}
      </MappableField>
      )}
      {allowedDurations && allowedDurations.length === 1 && (
        <p className="text-xs text-muted-foreground px-1">
          {t("vidcfg.providerProducesNSecondVideos", { provider: data.provider || t("vidcfg.thisProvider"), n: allowedDurations[0] })}
        </p>
      )}
      <ReferenceRunLengthNote provider={currentI2VProvider} duration={data.duration} run={referenceRun} />
      {/* Start/end frame handling — only while a frame is wired, and not in
          VEO reference mode, where the wired images are references, not
          frames. Sits with duration / end frame: the run-shape levers. */}
      <FrameFitFields
        provider={currentI2VProvider}
        resolution={data.resolution}
        aspectRatio={data.aspectRatio}
        frameFit={data.frameFit}
        frameDelivery={data.frameDelivery}
        hasFrame={connectedImages.length > 0 && !isVeoRefMode}
        onUpdate={onUpdate}
      />
      {supportsEndFrame && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("vidcfg.endFrameOptional")}</Label>
          <p className="text-xs text-muted-foreground px-1">
            {t("vidcfg.connectEndFrameNote")}
          </p>
        </div>
      )}
      {/* Loop trim — generic smart-loop-cut post-process */}
      <div className="flex flex-col gap-1.5 pt-2 border-t border-border">
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="loopTrim-enabled"
            checked={data.loopTrim?.enabled ?? false}
            onChange={(e) => onUpdate({
              loopTrim: e.target.checked
                ? { enabled: true, framesToTest: data.loopTrim?.framesToTest ?? 16, quality: data.loopTrim?.quality ?? "precise" }
                : { enabled: false },
            })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="loopTrim-enabled" className="text-xs">{t("vidcfg.loopTrim")}</label>
        </div>
        {data.loopTrim?.enabled && (
          <>
            <div className="px-1">
              <label htmlFor="loopTrim-frames" className="text-[11px] text-muted-foreground">
                {t("vidcfg.framesToTest", { n: data.loopTrim.framesToTest ?? 16 })}
              </label>
              <input
                id="loopTrim-frames"
                type="range"
                min={4}
                max={64}
                step={1}
                value={data.loopTrim.framesToTest ?? 16}
                onChange={(e) => onUpdate({
                  loopTrim: { ...data.loopTrim!, framesToTest: parseInt(e.target.value, 10) },
                })}
                className="w-full h-1.5 rounded-lg cursor-pointer accent-[#ff0073]"
              />
            </div>
            <div className="px-1">
              <label htmlFor="loopTrim-quality" className="text-[11px] text-muted-foreground">{t("field.quality")}</label>
              <Select
                value={data.loopTrim.quality ?? "precise"}
                onValueChange={(v) => onUpdate({
                  loopTrim: { ...data.loopTrim!, quality: v as "lossless" | "precise" },
                })}
              >
                <SelectTrigger id="loopTrim-quality" className="h-7 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="precise">{t("vidcfg.trimPrecise")}</SelectItem>
                  <SelectItem value="lossless">{t("vidcfg.trimLossless")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {!connectedImages.some((img) => img.targetHandle === "endFrame") && (
              <p className="px-1 text-[11px] text-amber-500/80 leading-snug">
                {t("vidcfg.worksBestSameFrames")}
              </p>
            )}
          </>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="motionEnabled"
            checked={!!data.motionEnabled}
            onChange={(e) => onUpdate({ motionEnabled: e.target.checked, ...(!e.target.checked ? { motion: undefined } : {}) })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="motionEnabled" className="text-xs">{t("vidcfg.motionHint")}</label>
        </div>
        {data.motionEnabled && (
          <MappableField field="motion" label={t("field.motion")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.motion || DEFAULT_OWN_MOTION}
              onValueChange={(v) => onUpdate({ motion: v as ImageToVideoData["motion"] })}
            >
              <SelectTrigger aria-label={t("field.motion")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="subtle">{t("vidcfg.subtle")}</SelectItem>
                <SelectItem value="moderate">{t("vidcfg.moderate")}</SelectItem>
                <SelectItem value="dynamic">{t("vidcfg.dynamic")}</SelectItem>
              </SelectContent>
            </Select>
          </MappableField>
        )}
      </div>

      {data.provider === "kling" && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="klingSound"
            checked={kling26SoundOn(data)}
            onChange={(e) => onUpdate(klingSoundPatch(e.target.checked))}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="klingSound" className="text-xs">{t("vidcfg.enableSound")}</label>
        </div>
      )}

      {(data.provider === "kling-turbo" || data.provider === "kling-master") && (
        <div>
          <Label className="text-xs">{t("vidcfg.cfgScale", { value: String((data as Record<string, unknown>).cfgScale ?? 0.5) })}</Label>
          <Input
            type="number"
            min={0}
            max={1}
            step={0.1}
            value={((data as Record<string, unknown>).cfgScale as number) ?? ""}
            onChange={(e) => onUpdate({ cfgScale: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
          />
          <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.cfgScaleHint")}</p>
        </div>
      )}

      {data.provider === "kling-3-omni" && (
        <>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              options={VIDEO_RATIOS}
              value={data.aspectRatio || "16:9"}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div>
            <Label className="text-xs">{t("field.quality")}</Label>
            <Select
              value={data.resolution || "720p"}
              onValueChange={(v) => onUpdate({ resolution: v })}
            >
              <SelectTrigger aria-label={t("field.quality")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <LockableSelectItem value="720p" locked={freeResLock("720p")}>{t("vidcfg.standard720p")}</LockableSelectItem>
                <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>{t("vidcfg.pro1080p")}</LockableSelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="kling3OmniAudio"
              checked={videoSoundOn(currentI2VProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="kling3OmniAudio" className="text-xs">{t("vidcfg.generateAudio")}</label>
          </div>
        </>
      )}

      {data.provider === "grok-i2v" && (
        <>
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <LockableSelectItem value="480p" locked={freeResLock("480p")}>480p</LockableSelectItem>
                <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">{t("field.mode")}</Label>
            <Select
              value={data.grokMode || "normal"}
              onValueChange={(v) => onUpdate({ grokMode: v as "fun" | "normal" | "spicy" })}
            >
              <SelectTrigger aria-label={t("field.mode")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="normal">{t("vidcfg.normal")}</SelectItem>
                <SelectItem value="fun">{t("vidcfg.fun")}</SelectItem>
                <SelectItem value="spicy">{t("vidcfg.spicy")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {currentI2VProvider === "kling-4-5-preview" && (
        <KlingPreviewFields nodeType="image-to-video" referenceImages={pictureWires} frames={(connectedImages.some((img) => img.targetHandle !== "endFrame") ? 1 : 0) + (hasEndFrame ? 1 : 0)} {...{ data, onUpdate, sources, fieldMappings, onMapField, freeResLock, soundSwitch }} />
      )}
      {isSeedance2Provider(data.provider) && (
        <>
          <SeedanceDraftToggle provider={currentI2VProvider} draft={data.draft} resolutionField="resolution" onUpdate={onUpdate} />
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
              disabled={isSeedanceDraftOn(currentI2VProvider, data.draft)}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {/* Catalog-driven: seedance-2/-fast expose 480p/720p/1080p; seedance-2-mini 480p/720p */}
                {(getVideoResolutionOptions(currentI2VProvider) ?? []).map((o) => (
                  <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                ))}
              </SelectContent>
            </Select>
            <SeedanceDraftResolutionHint provider={currentI2VProvider} draft={data.draft} />
          </div>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "image-to-video", data: { ...data, provider: currentI2VProvider } }}
              // Seedance 2.6 renders "Adaptive" from a picture only; with none it runs, and shows, 16:9 (decided 2026-12-21).
              options={getAspectRatiosForVideoRun(currentI2VProvider, { resolution: data.resolution ?? uiResolutionFill(currentI2VProvider), framed: true, pictured: i2vSendsPicture }, SEEDANCE_2_VIDEO_RATIOS)}
              value={videoRunAspectRatioShown(currentI2VProvider, data.aspectRatio, { resolution: data.resolution ?? uiResolutionFill(currentI2VProvider), framed: true, pictured: i2vSendsPicture })}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="seedance2Audio"
              checked={videoSoundOn(currentI2VProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="seedance2Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="seedance2WebSearch"
              checked={data.webSearch || false}
              onChange={(e) => onUpdate({ webSearch: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="seedance2WebSearch" className="text-xs">{t("vidcfg.enableWebSearch")}</label>
          </div>
          <NsfwFilterCheckbox id="seedance2Nsfw" provider={data.provider as string | undefined} checked={Boolean(data.nsfwChecker)} onChange={(checked) => onUpdate({ nsfwChecker: checked })} />
        </>
      )}

      {isMinimaxH3Provider(data.provider) && (
        <>
          {/* Two-rate resolution lever (2K default / 768P cheaper) — options
              are catalog-driven; the fail-safe effect snaps stale values to
              opts[0] ("2K"). */}
          {(() => {
            const opts = getVideoResolutionOptions(currentI2VProvider)
            return opts && opts.length > 0 ? (
              <div>
                <Label className="text-xs">{t("field.resolution")}</Label>
                <Select
                  value={(data.resolution as string) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null
          })()}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "image-to-video", data: { ...data, provider: currentI2VProvider } }}
              options={getAspectRatiosForVideoModel(currentI2VProvider)}
              value={data.aspectRatio || defaultVideoAspectRatio(currentI2VProvider)}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <p className="text-[11px] text-muted-foreground px-1">
            {t("vidcfg.minimaxH3ResNote")}
          </p>
        </>
      )}

      {/* Wan 3.0 (and HappyWan, which speaks its request) — the same three levers the unified Generate Video panel
          exposes. `wan-3` / `wan-3-prime` are offered in VIDEO_I2V_MODELS, so
          this node must be able to configure them; without the block the
          model rendered at defaults with no visible control. The displayed
          resolution default is `uiResolutionFill` (720p), never opts[0] —
          the catalog list is ascending and 480p is neither what the credit
          identifier bills nor what `runWan3` renders. */}
      {speaksWan3Request(currentI2VProvider) && (
        <>
          {(() => {
            const opts = getVideoResolutionOptions(currentI2VProvider)
            return opts && opts.length > 0 ? (
              <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
                <Select
                  value={(data.resolution as string) || uiResolutionFill(currentI2VProvider) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MappableField>
            ) : null
          })()}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "image-to-video", data: { ...data, provider: currentI2VProvider } }}
              // Its image is a start frame: HappyWan Prime's UHD / DCI (no frame only) are not offered.
              options={getAspectRatiosForVideoRun(currentI2VProvider, { resolution: data.resolution ?? uiResolutionFill(currentI2VProvider), framed: true })}
              value={data.aspectRatio || defaultVideoAspectRatio(currentI2VProvider)}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="i2v-wan3Audio"
              checked={videoSoundOn(currentI2VProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="i2v-wan3Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <p className="text-[11px] text-muted-foreground px-1">{t(isHappyWanProvider(currentI2VProvider) ? "vidcfg.happywanNote" : "vidcfg.wan3Note")}</p>
        </>
      )}

      {/* Vidu Q4 — the same levers the unified Generate Video panel exposes;
          resolution defaults to `uiResolutionFill` (720p), never opts[0]. */}
      {isViduQ4Provider(currentI2VProvider) && (
        <>
          {(() => {
            const opts = getVideoResolutionOptions(currentI2VProvider)
            return opts && opts.length > 0 ? (
              <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
                <Select
                  value={(data.resolution as string) || uiResolutionFill(currentI2VProvider) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MappableField>
            ) : null
          })()}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "image-to-video", data: { ...data, provider: currentI2VProvider } }}
              options={getAspectRatiosForVideoModel(currentI2VProvider)}
              value={data.aspectRatio || defaultVideoAspectRatio(currentI2VProvider)}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="i2v-viduQ4Audio"
              checked={videoSoundOn(currentI2VProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="i2v-viduQ4Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.viduQ4Note")}</p>
        </>
      )}

      {/* PixVerse V6 Max — quality (720p default, never the 360p first entry),
          the audio switch (the price depends on it) and the seed. No aspect
          ratio: an image-to-video run takes its frame's shape. */}
      {(currentI2VProvider === "pixverse-v7" || isPixverseV6MaxProvider(currentI2VProvider)) && (
        <PixverseV6MaxFields
          provider={currentI2VProvider}
          data={data as unknown as PixverseV6MaxFieldData}
          onUpdate={(u) => onUpdate(u as Partial<ImageToVideoData>)}
          showAspectRatio={false}
          idPrefix="i2v"
          freeResLock={freeResLock}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* LTX 2.5 — resolution, frame rate and seed. No aspect ratio: the
          start frame sets the shape. */}
      {isLtx25I2v && (
        <Ltx25Fields
          provider={currentI2VProvider}
          data={data as unknown as Ltx25FieldData}
          onUpdate={(u) => onUpdate(u as Partial<ImageToVideoData>)}
          showAspectRatio={false}
          frameSetsShape={true}
          idPrefix="i2v"
          freeResLock={freeResLock}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* MAGI-2 — the aspect ratio (reference runs only: a frames-only run keeps
          the first frame's shape), the sound switch and the seed. A reference
          of any kind makes it a reference run, so a wired video or audio
          reference shows the aspect ratio like a wired image does. */}
      {isMagi2Provider(currentI2VProvider) && (() => {
        const anyReference = sources.some((s) => MAGI_2_I2V_REFERENCE_HANDLES.has(s.targetHandle ?? ""))
        return (
          <Magi2Fields
            provider={currentI2VProvider}
            data={data as unknown as Magi2FieldData}
            onUpdate={(u) => onUpdate(u as Partial<ImageToVideoData>)}
            showAspectRatio={anyReference}
            unsetFollowsFrame={anyReference && connectedImages.length > 0}
            showReferenceLimits={anyReference}
            idPrefix="i2v"
            sources={sources}
            fieldMappings={fieldMappings}
            onMapField={onMapField}
          />
        )
      })()}

      {/* Muse Video 2.0 — the aspect ratio on every run (the start frame rides
          as a reference image, so with no ratio chosen the clip follows the
          frame's shape). Sound is always on: no switch. */}
      {isMuseVideo2Provider(currentI2VProvider) && (
        <MuseVideo2Fields
          provider={currentI2VProvider}
          data={data as unknown as MuseVideo2FieldData}
          onUpdate={(u) => onUpdate(u as Partial<ImageToVideoData>)}
          frameWired={connectedImages.length > 0}
          showReferenceLimits={sources.some((s) => MAGI_2_I2V_REFERENCE_HANDLES.has(s.targetHandle ?? ""))}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {(data.provider === "wan-i2v" || data.provider === "wan-turbo") && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            value={data.resolution || (data.provider === "wan-turbo" ? "480p" : "720p")}
            onValueChange={(v) => onUpdate({ resolution: v })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {data.provider === "wan-turbo" ? (
                <>
                  <LockableSelectItem value="480p" locked={freeResLock("480p")}>480p</LockableSelectItem>
                  <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
                </>
              ) : (
                <>
                  <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
                  <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>1080p</LockableSelectItem>
                </>
              )}
            </SelectContent>
          </Select>
        </div>
      )}

      {(data.provider === "hailuo-2.3-pro" || data.provider === "hailuo-2.3" || data.provider === "hailuo-standard") && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            value={data.resolution || HAILUO_DEFAULT_RESOLUTION}
            onValueChange={(v) => {
              const updates: Record<string, unknown> = { resolution: v }
              // 1080P only supports 6s — snap duration if needed
              if (v === "1080P" && data.duration && data.duration > 6) {
                updates.duration = 6
              }
              onUpdate(updates)
            }}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {data.provider === "hailuo-standard" ? (
                <>
                  <SelectItem value="512P">512P</SelectItem>
                  <SelectItem value="768P">768P</SelectItem>
                </>
              ) : (
                <>
                  <SelectItem value="768P">768P</SelectItem>
                  <SelectItem value="1080P">{t("vidcfg.res1080PMax6s")}</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>
        </div>
      )}

      {(data.provider === "bytedance-lite" || data.provider === "bytedance-pro") && (
        <>
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <LockableSelectItem value="480p" locked={freeResLock("480p")}>480p</LockableSelectItem>
                <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
                <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>1080p</LockableSelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="bytedanceCameraFixed"
              checked={data.cameraFixed || false}
              onChange={(e) => onUpdate({ cameraFixed: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="bytedanceCameraFixed" className="text-xs">{t("vidcfg.cameraFixed")}</label>
          </div>
          <div>
            <Label className="text-xs">{t("vidcfg.seedNeg1")}</Label>
            <Input
              type="number"
              min={-1}
              max={2147483647}
              value={data.seed ?? -1}
              onChange={(e) => onUpdate({ seed: parseInt(e.target.value, 10) })}
            />
          </div>
        </>
      )}

      {data.provider === "bytedance-pro-fast" && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            value={data.resolution || "720p"}
            onValueChange={(v) => onUpdate({ resolution: v })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
              <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>1080p</LockableSelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage}
          alt={t("vidcfg.connectedImage")}
          onClose={() => setLightboxImage(null)}
        />
      )}

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

// Memoized so an unrelated ConfigPanel re-render (stable configProps) skips
// reconciling this large subtree. See the topology-signature memos in
// config-panel.tsx that keep configProps' source/ref props stable.
export const ImageToVideoConfig = memo(ImageToVideoConfigImpl)

const V2V_IMAGE_TYPES = ["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"]

function VideoToVideoConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<VideoToVideoData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const promptSnippets = useSnippetPool("video", "prompt")
  const negativeSnippets = useSnippetPool("video", "negative")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    negativeSnippets,
    // Video negative-routing prediction — matches this panel's effective provider.
    videoProvider: videoToVideoProviderOf(data.provider),
  })
  const provider = videoToVideoProviderOf(data.provider)
  // The sound switch is never moved onto a value the model is not offered right now (lib/route-choice-options.ts).
  const soundSwitch = routeSoundSwitch({ nodeType: "video-to-video", data: { ...data, provider } }, t("routeChoice.unavailable"))
  const offeredV2vModels = useOfferedModels(VIDEO_V2V_MODELS, { nodeType: "video-to-video" }, provider)
  const isWan = provider === "wan" || provider === "wan-flash"
  const isWanFlash = provider === "wan-flash"
  const isAleph = provider === "runway-aleph"
  const isVideoEdit = provider === "wan-videoedit"
  const isHappyHorseEdit = provider === "happyhorse-edit"
  // Seedance has no v2v endpoint — it EDITS a reference video — so this lane is
  // dispatched as a text-to-video job in edit shape. None of the Wan/Aleph
  // levers apply (length and ratio come from the source clip), so its own
  // fields live in their own block below.
  const isSeedanceEdit = isSeedanceVideoEditProvider(provider)
  // Provider-aware resolution list, straight off MODEL_CATALOG (never a literal
  // — a retune of the model's resolutions reaches this select for free), less
  // a size the model renders only on a new clip (HappyWan Prime's 4K).
  const seedanceResolutions = getVideoEditResolutionOptions(provider) ?? []
  // The size the run renders and is charged for, for whatever size the node holds.
  const runSize = videoEditRunSize(provider, data)
  // Seed is shown only where it reaches the provider — MODEL_CATALOG `noSeed`,
  // pinned to the KIE configs' `omitSeed` (seed-capability-parity.test.ts).
  // Seedance 2.5 takes none, so its Edit lane has no Seed field.
  const takesSeed = modelTakesSeed(provider)

  // Fail-safe (CLAUDE.md Provider Enum Sync step 12b). Keyed on the PROVIDER,
  // not on one boolean: `v2vResolution` is the node's ONE resolution field and
  // its valid set differs per lane (Seedance adds 480p, the Wan lanes do not),
  // so a wan→seedance→wan round trip could otherwise leave `480p` on the node
  // and the /v1/video-to-video Zod enum would reject it at generate time.
  useEffect(() => {
    const updates: Partial<VideoToVideoData> = {}
    if (isVideoEdit) {
      // Snap any stale/invalid values that would fail route Zod validation
      if (!["0", "5", "10"].includes(data.videoEditDuration as string)) {
        // A length stored as a number is the one it says.
        const asked = String(data.videoEditDuration)
        updates.videoEditDuration = asked === "5" || asked === "10" ? asked : "0"
      }
      if (data.audioSetting !== undefined && !["auto", "origin"].includes(data.audioSetting)) updates.audioSetting = undefined
      // The size its run reads ("720P" is 720p, none is 1080p), so opening the panel never changes what runs.
      if (data.v2vResolution !== runSize) updates.v2vResolution = runSize as VideoToVideoData["v2vResolution"]
    } else {
      // Clear wan-videoedit-exclusive fields when switching to another provider
      if (data.videoEditDuration !== undefined) updates.videoEditDuration = undefined
      if (data.audioSetting !== undefined) updates.audioSetting = undefined
      if (data.promptExtend !== undefined) updates.promptExtend = undefined
    }
    if (!isVideoEdit && data.v2vResolution !== undefined) {
      // Leaving Seedance: 480p is not a Wan resolution, and entering one of its
      // models may leave 4K behind: a size the model does not offer moves to
      // the one its run renders for it (480p on Wan → 720p, 4K → 1080p), so
      // opening the panel never changes what runs.
      const valid = isSeedanceEdit
        ? seedanceResolutions.map((o) => o.value)
        : V2V_RESOLUTION_OPTIONS.map((o) => o.value as string)
      if (!valid.includes(data.v2vResolution)) {
        updates.v2vResolution = (runSize !== undefined && valid.includes(runSize) ? runSize : valid[0]) as VideoToVideoData["v2vResolution"]
      }
    }
    if (hasStaleSeedanceDraft(provider, data.draft)) updates.draft = undefined
    // A seed carried over from a provider that takes one would sit hidden on
    // the node and never be sent — clear it so the node says what runs.
    if (!takesSeed && data.seed !== undefined) updates.seed = undefined
    if (Object.keys(updates).length > 0) onUpdate(updates)
  }, [provider]) // eslint-disable-line react-hooks/exhaustive-deps

  const connectedImages = useMemo(() => {
    return sources.filter((s) => V2V_IMAGE_TYPES.includes(s.type)).map((s) => ({
      id: s.id, type: s.type, label: s.label, imageUrl: getSourceThumbnail(s),
    }))
  }, [sources])

  // Character @-mention autocomplete: wired-character upstreams expand into
  // canonical + per-variant entries (mirrors image-configs.tsx Task 6 + 8b3b3c13).
  const refImagesForAutocomplete = useMemo<RefImageItem[]>(
    () => [
      // Image refs (frame-excluded) first, then the independently-numbered
      // reference-VIDEO + reference-AUDIO items — full {image:N}/{video:N}/
      // {audio:N} parity with the inline/modal surface (usePromptEditorRefs).
      // The video/audio builders self-gate on referenceModalityForHandle, so
      // they yield [] for panels with no such handle wired (no-op there).
      ...toRefImageItems(buildVideoRefAutocomplete(sources)),
      ...buildVideoRefVideoAutocomplete(sources),
      ...buildVideoRefAudioAutocomplete(sources),
    ],
    [sources],
  )

  return (
    <div className="flex flex-col gap-3">
      {connectedImages.length > 0 && (
        <ConnectedMediaList
          sources={sources}
          mediaOrder={data.connectedImageOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ connectedImageOrder: order })}
          acceptedTypes={new Set(V2V_IMAGE_TYPES)}
          mediaType="image"
        />
      )}
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video">
        <ModelSearchSelect
          value={provider}
          onChange={(v) => onUpdate({ provider: v as VideoToVideoData["provider"] })}
          options={offeredV2vModels}
          getTooltip={getVideoModelCapabilitiesTooltip}
          ariaLabel={t("field.provider")}
        />
      </MappableField>
      <ModelDescriptionHint modelId={data.provider} />

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="video-to-video" currentPrompt={data.prompt || ""} provider={data.provider} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("vidcfg.phDescribeChangeContinue")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxVideoPromptChars(provider)} modelLabel={provider} />
          </>
        )}
      </MappableField>

      {/* Negative Prompt — visible on every ROUTE lane. Wan family providers
          send it natively as `negative_prompt`; the other route providers get
          it appended to the prompt as "Avoid: …" by the backend helper. Hidden
          on the Seedance EDIT lane: that dispatch (execute-node.ts +
          payload-builder.ts) carries no negative field at all, and Seedance is
          not in NATIVE_NEGATIVE_VIDEO_PROVIDERS — showing the box would promise
          an effect the run cannot deliver. */}
      {!isSeedanceEdit && (
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt || ""} onInsert={(v) => onUpdate({ negativePrompt: v || undefined })} target="negative" media="video" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              value={data.negativePrompt || ""}
              onChange={(v) => onUpdate({ negativePrompt: v || undefined })}
              placeholder={t("vidcfg.phWhatToAvoid")}
              rows={2}
              nodeRefs={nodeRefs}
              referenceImages={refImagesForAutocomplete}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={negativeSnippets}
            />
            <PromptLengthCounter value={data.negativePrompt || ""} max={getMaxNegativePromptChars(provider)} modelLabel={provider} noun={t("vidcfg.negativePrompt")} />
          </>
        )}
      </MappableField>
      )}

      <ExtraRefsSection
        extraRefs={data.extraRefs}
        onChange={(next) => onUpdate({ extraRefs: next })}
        consumerNodeId={nodeId}
        nodes={nodes}
        edges={edges ?? []}
      />

      {/* Unified injected-references list. */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />

      {/* Seedance EDIT lane: Resolution, native audio, and a seed only where the
          model takes one (Seedance 2.5 does not — see `takesSeed`).
          Deliberately NO duration / aspect-ratio / audio-setting / multi-shot /
          prompt-extend levers — the output takes the SOURCE clip's own length
          and ratio (the lane sends `adaptive` + Auto up front), so any of those
          controls would be a promise the provider ignores. */}
      {isSeedanceEdit && (
        <>
          <SeedanceDraftToggle provider={provider} draft={data.draft} resolutionField="v2vResolution" onUpdate={onUpdate} />
          <MappableField field="v2vResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.v2vResolution || uiResolutionFill(provider)}
              onValueChange={(v) => onUpdate({ v2vResolution: v as VideoToVideoData["v2vResolution"] })}
              disabled={isSeedanceDraftOn(provider, data.draft)}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {seedanceResolutions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
          <SeedanceDraftResolutionHint provider={provider} draft={data.draft} />
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="v2vSeedanceAudio"
              checked={data.generateAudio ?? true}
              onChange={(e) => onUpdate({ generateAudio: e.target.checked })}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="v2vSeedanceAudio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          {takesSeed && (
            <MappableField field="seed" label={t("field.seed")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <Input
                type="number"
                min={0}
                value={data.seed ?? ""}
                onChange={(e) => onUpdate({ seed: e.target.value ? Number(e.target.value) : undefined })}
                placeholder={t("vidcfg.phRandom")}
              />
            </MappableField>
          )}
          <p className="px-1 text-[11px] leading-snug text-muted-foreground">{t(isHappyWanProvider(provider) ? "vidcfg.v2vHappyWanEditHint" : "vidcfg.v2vSeedanceEditHint")}</p>
        </>
      )}

      {/* Wan / Wan Flash: Duration & Resolution */}
      {isWan && (
        <>
          <MappableField field="v2vDuration" label={t("field.duration")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select value={String(wanRun(provider, "video-to-video", { duration: data.v2vDuration })?.durationSec)} onValueChange={(v) => onUpdate({ v2vDuration: v as "5" | "10" })}>
              <SelectTrigger aria-label={t("field.duration")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {V2V_DURATION_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
          <MappableField field="v2vResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select value={runSize} onValueChange={(v) => onUpdate({ v2vResolution: v as "720p" | "1080p" })}>
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {V2V_RESOLUTION_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
        </>
      )}

      {/* HappyHorse Edit: the size it is priced at and runs at — 720p unless
          1080p is chosen (the server sends and charges that same size). */}
      {isHappyHorseEdit && (
        <MappableField field="v2vResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select value={data.v2vResolution === "1080p" ? "1080p" : "720p"} onValueChange={(v) => onUpdate({ v2vResolution: v as "720p" | "1080p" })}>
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {V2V_RESOLUTION_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </MappableField>
      )}

      {/* Wan Flash: Audio & Multi-shots */}
      {isWanFlash && (
        <>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="v2vAudio"
              checked={data.audio || false}
              onChange={(e) => onUpdate({ audio: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="v2vAudio" className="text-xs">{t("vidcfg.generateAudioPricing")}</label>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="v2vMultiShots"
              checked={data.multiShots || false}
              onChange={(e) => onUpdate({ multiShots: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="v2vMultiShots" className="text-xs">{t("vidcfg.multiShot")}</label>
          </div>
        </>
      )}

      {/* Runway Aleph: Aspect Ratio & Seed */}
      {isAleph && (
        <>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select value={data.aspectRatio || ""} onValueChange={(v) => onUpdate({ aspectRatio: v || undefined })}>
              <SelectTrigger aria-label={t("field.aspectRatio")}><SelectValue placeholder={t("vidcfg.phAuto")} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">{t("vidcfg.phAuto")}</SelectItem>
                {V2V_ALEPH_ASPECT_RATIOS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
          <MappableField field="seed" label={t("field.seed")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Input
              type="number"
              min={0}
              value={data.seed ?? ""}
              onChange={(e) => onUpdate({ seed: e.target.value ? Number(e.target.value) : undefined })}
              placeholder={t("vidcfg.phRandom")}
            />
          </MappableField>
        </>
      )}

      {/* Wan 2.7 VideoEdit: Duration, Resolution, Audio Setting, Prompt Extend, Negative Prompt, Seed */}
      {isVideoEdit && (
        <>
          <MappableField field="videoEditDuration" label={t("field.duration")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.videoEditDuration || "0"}
              onValueChange={(v) => onUpdate({ videoEditDuration: v as "0" | "5" | "10" })}
            >
              <SelectTrigger aria-label={t("field.duration")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="0">{t("vidcfg.phAuto")}</SelectItem>
                <SelectItem value="5">{t("vidcfg.nSeconds", { n: 5 })}</SelectItem>
                <SelectItem value="10">{t("vidcfg.nSeconds", { n: 10 })}</SelectItem>
              </SelectContent>
            </Select>
          </MappableField>
          <MappableField field="v2vResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.v2vResolution || "1080p"}
              onValueChange={(v) => onUpdate({ v2vResolution: v as "720p" | "1080p" })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {V2V_RESOLUTION_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
          <MappableField field="audioSetting" label={t("field.audio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.audioSetting || "auto"}
              onValueChange={(v) => onUpdate({ audioSetting: v as "auto" | "origin" })}
            >
              <SelectTrigger aria-label={t("vidcfg.audioSetting")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">{t("vidcfg.autoAiGenerated")}</SelectItem>
                <SelectItem value="origin">{t("vidcfg.originalAudio")}</SelectItem>
              </SelectContent>
            </Select>
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="v2vPromptExtend"
              checked={data.promptExtend || false}
              onChange={(e) => onUpdate({ promptExtend: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="v2vPromptExtend" className="text-xs">{t("vidcfg.expandPromptAi")}</label>
          </div>
          <MappableField field="seed" label={t("field.seed")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Input
              type="number"
              min={0}
              value={data.seed ?? ""}
              onChange={(e) => onUpdate({ seed: e.target.value ? Number(e.target.value) : undefined })}
              placeholder={t("vidcfg.phRandom")}
            />
          </MappableField>
        </>
      )}

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

export const VideoToVideoConfig = memo(VideoToVideoConfigImpl)

function SWITCHX_MODE_HELP(): Record<string, string> {
  return {
  auto: tx("vidcfg.switchxHelpAuto"),
  fill: tx("vidcfg.switchxHelpFill"),
  select: tx("vidcfg.switchxHelpSelect"),
  custom: tx("vidcfg.switchxHelpCustom"),
}
}

function SwitchXConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, nodeId }: ConfigProps<SwitchXData> & { nodeId?: string }) {
  const t = useT()
  const mode = data.alphaMode ?? "auto"
  // Rich prompt UX (matches Generate Video / Video-to-Video): snippets, edit/final
  // toggle, @-reference autocomplete + variables, "generate with AI" helper.
  const promptSnippets = useSnippetPool("video", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    videoProvider: "beeble",
  })
  const refImagesForAutocomplete = useMemo<RefImageItem[]>(
    () => [
      // Image refs (frame-excluded) first, then the independently-numbered
      // reference-VIDEO + reference-AUDIO items — full {image:N}/{video:N}/
      // {audio:N} parity with the inline/modal surface (usePromptEditorRefs).
      // The video/audio builders self-gate on referenceModalityForHandle, so
      // they yield [] for panels with no such handle wired (no-op there).
      ...toRefImageItems(buildVideoRefAutocomplete(sources)),
      ...buildVideoRefVideoAutocomplete(sources),
      ...buildVideoRefAudioAutocomplete(sources),
    ],
    [sources],
  )

  // Fail-safe (Provider-Enum-Sync step 12b): snap stale values when the mode
  // changes so the route's Zod never rejects — clear the mask when leaving the
  // mask modes, clear the keyframe outside select, snap an out-of-range resolution.
  useEffect(() => {
    const updates: Partial<SwitchXData> = {}
    if (mode !== "select" && mode !== "custom" && data.maskUrl) updates.maskUrl = undefined
    if (mode !== "select" && data.alphaKeyframeIndex !== undefined) updates.alphaKeyframeIndex = undefined
    if (data.maxResolution !== 720 && data.maxResolution !== 1080) updates.maxResolution = 1080
    if (Object.keys(updates).length > 0) onUpdate(updates)
  }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <div className="text-[11px] text-muted-foreground -mb-1">{t("vidcfg.poweredBySwitchx")}</div>

      <MappableField field="alphaMode" label={t("field.mode")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={mode} onValueChange={(v) => onUpdate({ alphaMode: v as SwitchXData["alphaMode"] })}>
          <SelectTrigger className="h-8 text-xs" aria-label={t("field.mode")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("vidcfg.relightAuto")}</SelectItem>
            <SelectItem value="fill">{t("vidcfg.relightFill")}</SelectItem>
            <SelectItem value="select">{t("vidcfg.relightSelect")}</SelectItem>
            <SelectItem value="custom">{t("vidcfg.relightCustom")}</SelectItem>
          </SelectContent>
        </Select>
      </MappableField>
      <p className="text-[11px] text-muted-foreground -mt-1">{SWITCHX_MODE_HELP()[mode]}</p>

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="switchx" currentPrompt={data.prompt || ""} onAccept={(prompt) => onUpdate({ prompt })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("vidcfg.phDescribeLook")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={2000} modelLabel="SwitchX" />
          </>
        )}
      </MappableField>

      {mode === "select" && (
        <MappableField field="alphaKeyframeIndex" label={t("vidcfg.keyframeIndex")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            type="number"
            min={0}
            className="h-8 text-xs"
            value={data.alphaKeyframeIndex ?? 0}
            onChange={(e) => onUpdate({ alphaKeyframeIndex: Math.max(0, parseInt(e.target.value, 10) || 0) })}
          />
        </MappableField>
      )}

      <MappableField field="maxResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={String(data.maxResolution ?? 1080)} onValueChange={(v) => onUpdate({ maxResolution: Number(v) as 720 | 1080 })}>
          <SelectTrigger className="h-8 text-xs" aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="1080">1080p</SelectItem>
            <SelectItem value="720">720p</SelectItem>
          </SelectContent>
        </Select>
      </MappableField>

      <MappableField field="seed" label={t("field.seedOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input
          type="number"
          min={0}
          max={4294967295}
          className="h-8 text-xs"
          placeholder={t("vidcfg.phRandom")}
          value={data.seed ?? ""}
          onChange={(e) => {
            const v = e.target.value.trim()
            onUpdate({ seed: v === "" ? undefined : Math.max(0, parseInt(v, 10) || 0) })
          }}
        />
      </MappableField>
    </div>
  )
}

export const SwitchXConfig = memo(SwitchXConfigImpl)

const MOTION_VIDEO_NODE_TYPES = new Set(["image-to-video", "text-to-video", "video-to-video", "upload-video", "motion-transfer", "extend-video", "speech-to-video"])

function MotionTransferConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<MotionTransferData> & { nodeId?: string }) {
  const t = useT()
  const promptSnippets = useSnippetPool("video", "prompt")
  const negativeSnippets = useSnippetPool("video", "negative")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    negativeSnippets,
    // Video negative-routing prediction — matches this panel's effective provider.
    videoProvider: data.provider || "kling",
  })
  const provider = data.provider || "kling"
  const offeredMotionModels = useOfferedModels(MOTION_TRANSFER_MODELS, { nodeType: "motion-transfer" }, provider)

  // Detect video duration from connected upstream video node's metadata or URL
  const connectedVideoInfo = useMemo(() => {
    for (const s of sources) {
      if (MOTION_VIDEO_NODE_TYPES.has(s.type)) {
        // Try metadata duration first (instant, no network)
        const meta = s.nodeData?.metadata as { durationSeconds?: number } | undefined
        if (meta?.durationSeconds && meta.durationSeconds > 0) {
          return { durationSeconds: meta.durationSeconds }
        }
        const url = (s.nodeData?.generatedVideoUrl as string) || (s.nodeData?.videoUrl as string) || (s.nodeData?.url as string)
        if (url) return { url }
      }
    }
    return undefined
  }, [sources])

  useEffect(() => {
    if (!connectedVideoInfo) {
      if (data.videoDuration != null) onUpdate({ videoDuration: undefined })
      return
    }
    // If we already have duration from metadata, use it directly
    if ("durationSeconds" in connectedVideoInfo) {
      const dur = Math.floor(connectedVideoInfo.durationSeconds!)
      if (dur !== data.videoDuration) onUpdate({ videoDuration: dur })
      return
    }
    // Fallback: load video metadata from URL
    const video = document.createElement("video")
    video.preload = "metadata"
    video.src = connectedVideoInfo.url!
    video.onloadedmetadata = () => {
      if (video.duration && video.duration !== Infinity && isFinite(video.duration)) {
        const dur = Math.floor(video.duration)
        if (dur !== data.videoDuration) onUpdate({ videoDuration: dur })
      }
    }
    return () => { video.onloadedmetadata = null; video.src = "" }
  }, [connectedVideoInfo])

  // Fail-safe (Provider Enum Sync step 12b): when the provider changes, a
  // stale size the new model does not offer moves to the size the server would
  // run it at (Wan Animate's 1080p → 720p), from the catalog and the shared
  // size rule (lib/motion-transfer-sizes.ts). Mirrors ImageToVideoConfig /
  // LipSyncConfig.
  useEffect(() => {
    const snapped = motionTransferSnap(provider, data.resolution)
    if (snapped !== undefined) onUpdate({ resolution: snapped as MotionTransferData["resolution"] })
  }, [provider]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <ModelSearchSelect
          value={provider}
          onChange={(v) => onUpdate({ provider: v as MotionTransferData["provider"] })}
          options={offeredMotionModels}
          ariaLabel={t("field.provider")}
        />
      </MappableField>
      <MappableField field="prompt" label={t("field.promptOptionalCap")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v.slice(0, VIDEO_PROMPT_MAX) })} target="prompt" media="video" />
        <PromptHelperButton nodeType="motion-transfer" currentPrompt={data.prompt || ""} provider={data.provider} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              value={data.prompt}
              onChange={(v) => onUpdate({ prompt: v.slice(0, VIDEO_PROMPT_MAX) })}
              placeholder={t("vidcfg.phOptMotionTransfer")}
              rows={2}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxVideoPromptChars(provider)} modelLabel={provider} />
          </>
        )}
      </MappableField>
      {/* Negative Prompt — always visible. Kling 2.6/3.0 send it natively as
          `negative_prompt`; Wan Animate gets it appended to the prompt as
          "Avoid: …" by the backend helper. */}
      <MappableField field="negativePrompt" label={t("field.negativePromptOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt ?? ""} onInsert={(v) => onUpdate({ negativePrompt: v.slice(0, VIDEO_PROMPT_MAX) })} target="negative" media="video" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              value={data.negativePrompt ?? ""}
              onChange={(v) => onUpdate({ negativePrompt: v.slice(0, VIDEO_PROMPT_MAX) })}
              placeholder={t("vidcfg.phOptAvoid")}
              rows={2}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={negativeSnippets}
            />
            <PromptLengthCounter value={data.negativePrompt} max={getMaxNegativePromptChars(provider)} modelLabel={provider} noun={t("vidcfg.negativePrompt")} />
          </>
        )}
      </MappableField>
      {provider !== "wan-animate-move" && provider !== "wan-animate-replace" && (
        <MappableField field="characterOrientation" label={t("vidcfg.characterOrientation")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={data.characterOrientation || "video"}
            onValueChange={(v) => onUpdate({ characterOrientation: v as MotionTransferData["characterOrientation"] })}
          >
            <SelectTrigger aria-label={t("vidcfg.characterOrientation")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="image">{t("vidcfg.orientImage", { suffix: provider === "kling" ? t("vidcfg.orientImageKlingSuffix") : "" })}</SelectItem>
              <SelectItem value="video">{t("vidcfg.orientVideo", { suffix: provider === "kling" ? t("vidcfg.orientVideoKlingSuffix") : "" })}</SelectItem>
            </SelectContent>
          </Select>
        </MappableField>
      )}
      {provider === "kling-3.0" && (
        <MappableField field="backgroundSource" label={t("vidcfg.backgroundSource")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={data.backgroundSource || "input_video"}
            onValueChange={(v) => onUpdate({ backgroundSource: v as MotionTransferData["backgroundSource"] })}
          >
            <SelectTrigger aria-label={t("vidcfg.backgroundSource")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="input_video">{t("vidcfg.inputVideo")}</SelectItem>
              <SelectItem value="input_image">{t("vidcfg.inputImage")}</SelectItem>
            </SelectContent>
          </Select>
        </MappableField>
      )}
      <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        {/* The size the run is sent and priced at: an unset size shows the run's fill (720p). */}
        <Select
          value={motionTransferShownSize(provider, data.resolution)}
          onValueChange={(v) => onUpdate({ resolution: v as MotionTransferData["resolution"] })}
        >
          <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {motionTransferSizes(provider).map((size) => (
              <SelectItem key={size} value={size}>{size}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      {data.videoDuration != null && (
        <p className="text-xs text-muted-foreground px-1">
          {t("vidcfg.videoDurationDetected", { n: data.videoDuration })}
        </p>
      )}
      <p className="text-xs text-muted-foreground px-1">
        {({ "kling-3.0": t("vidcfg.motionTransferKling3"),
           "wan-animate-move": t("vidcfg.motionTransferWanMove"),
           "wan-animate-replace": t("vidcfg.motionTransferWanReplace"),
        } as Record<string, string>)[provider] ?? t("vidcfg.motionTransferKling26")}
      </p>

      {/* Unified injected-references list — surfaces wired character canonicals
          + @-mention variants from the optional motion prompt. */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />
    </div>
  )
}

export const MotionTransferConfig = memo(MotionTransferConfigImpl)

export function VideoUpscaleConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeId }: ConfigProps<VideoUpscaleData> & { nodeId?: string }) {
  const t = useT()
  // Upscaling is not on free credits: the rows stay listed, locked, with why.
  const freeVideoLimits = useFreeVideoLimits()
  // VEO upscales are flat rows, quoted in the dropdown. Topaz is metered — its
  // price follows the clip's length, resolution and frame rate — so its option
  // quotes nothing; the node's pill and Run button show the clip's estimate.
  useEffect(() => { prefetchModelCredits(["veo-1080p", "veo-4k"]) }, [])
  // The draft finalize is priced by the DRAFT (its length, its reference
  // video), so no row is its price. The dropdown quotes the lowest price any
  // draft can finalize for, from the server (it follows admin-edited rows and
  // the markup), as "from N" (decided 2026-10-12), at the size the node's
  // finish is set to, as its price pill does (decided 2026-12-21): 4K on a
  // Seedance 2.5 HD node set to 4K, else 1080p (a node moved into it starts at
  // 1080p). The node's Run button shows the exact price once a draft is wired
  // (/v1/credits/seedance-hd-estimate).
  const seedanceHdMinimum = useSeedanceHdMinimumCredits(true, false, seedanceFinalizeResolutionOfNode(data as unknown as Record<string, unknown>))
  const provider = data.provider || "topaz"
  const isTopaz = provider === "topaz"
  const isNodaro = provider === NODARO_VIDEO_UPSCALE_PROVIDER
  // The sizes the provider's catalog entry declares (Nodaro Video Upscale's
  // tiers, Seedance 2.5 HD's 1080p / 4K finish); none for Topaz (its own list)
  // and the single-size upscales.
  const declaresSizes = videoUpscaleResolutionsFor(provider).length > 0
  // Seedance 2.5 HD: the size its draft is finished at (decided 2026-12-19) —
  // what its run renders at, the 1080p default unless the node asks for 4K.
  const isSeedanceHd = provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER
  // The wired draft's length, where the graph knows it: a 4K finish is left out
  // for a draft longer than this deployment finishes at 4K (decided 2026-12-23).
  const finishDraft = isSeedanceHd ? seedanceFinishDraftOf({ id: nodeId ?? "", type: "video-upscale", data }, nodes ?? [], edges ?? []) : undefined
  const finishTexts = { unavailable: t("routeChoice.unavailable"), tooLong: (maxSec: number) => t("routeChoice.finish4kDraftLength", { seconds: maxSec }) }
  const finish4kLeftOutMaxSec = isSeedanceHd ? seedanceDraftFinish4kLeftOutForLength(data.targetResolution, finishDraft) : undefined
  // Nodaro Video Upscale is offered only where this deployment serves it (the
  // fetched availability, which the server answers from the house-model seam);
  // a node that already holds it keeps it listed (its run refuses it there).
  useSurfaceAvailability()
  // Whether this deployment can run Transparent (the server's answer; true until it lands). Where it
  // cannot, Transparent is listed greyed with why, and a node with no mode shows (and is priced in) Sharp,
  // the mode its run takes. A node that names Transparent keeps it, with a notice: its run is refused.
  const transparentRuns = nodaroTransparentRunsHere()
  // Nodaro Video Upscale's mode as its run decides it before the clip is known (`nodaroVideoUpscaleShownMode`).
  const nodaroMode = nodaroVideoUpscaleShownMode(data.mode, transparentRuns)
  const offerNodaro = isNodaro || !isMenuRowWithheld({ nodeType: "video-upscale" }, NODARO_VIDEO_UPSCALE_PROVIDER)
  // Shown: the resolution the node is quoted at — the one reading its price
  // reads (`topazVideoQuotedResolution`). A saved node that still holds only the
  // old 1×/2×/4× factor shows the target that factor maps to over the wired
  // clip's measured size, else 1080p, and says so beneath (decided 2026-10-25).
  // The note reads the same wired settings the select does, so they cannot disagree.
  const { resolution, legacyFactor } = topazVideoQuotedTarget({ id: nodeId ?? "", type: "video-upscale", data }, nodes, edges ?? [])
  const fps = typeof data.targetFps === "number" && Number.isFinite(data.targetFps) ? clampTopazVideoFps(data.targetFps) : undefined
  // A rate set elsewhere (an agent, the API) that the menu does not list stays selectable.
  const fpsChoices: readonly number[] = fps === undefined || (TOPAZ_VIDEO_FPS_CHOICES as readonly number[]).includes(fps)
    ? TOPAZ_VIDEO_FPS_CHOICES
    : [...TOPAZ_VIDEO_FPS_CHOICES, fps].sort((a, b) => a - b)
  // Fail-safe (CLAUDE.md step 12b): the target is the lever of Topaz and of
  // every provider whose catalog entry declares its sizes (Nodaro Video
  // Upscale, Seedance 2.5 HD) — cleared on any other provider; on Topaz a
  // value it cannot take is cleared (the run then uses its default) and a frame
  // rate out of range is clamped; on a provider that declares its sizes a value
  // it cannot take snaps to its default (the catalog's,
  // `normalizeVideoUpscaleResolution`: Topaz's 720p is Seedance 2.5 HD's
  // 1080p, its 4K is kept), and the frame rate and the old factor, levers it
  // does not have, are cleared. An unset value is left unset.
  // Nodaro Video Upscale's tiers follow its mode: sharp does not take 720p, so a
  // 720p left from transparent snaps to the default when the mode turns sharp
  // (`normalizeVideoUpscaleResolution` with the mode). Its `mode` is cleared on
  // any other provider, which has no such lever.
  useEffect(() => {
    const updates: Partial<VideoUpscaleData> = {}
    if (declaresSizes) {
      const snapped = normalizeVideoUpscaleResolution(provider, data.targetResolution, data.mode).targetResolution
      if (data.targetResolution !== undefined && snapped !== data.targetResolution) updates.targetResolution = snapped as VideoUpscaleData["targetResolution"]
      if (data.targetFps !== undefined) updates.targetFps = undefined
      if (data.upscaleFactor !== undefined) updates.upscaleFactor = undefined
    } else if (!isTopaz) {
      if (data.targetResolution !== undefined) updates.targetResolution = undefined
      if (data.targetFps !== undefined) updates.targetFps = undefined
      if (data.upscaleFactor !== undefined) updates.upscaleFactor = undefined
    } else {
      if (data.targetResolution !== undefined && !isTopazVideoResolution(data.targetResolution)) updates.targetResolution = undefined
      if (data.targetFps !== undefined && fps !== data.targetFps) updates.targetFps = fps
    }
    if (!isNodaro && data.mode !== undefined) updates.mode = undefined
    if (Object.keys(updates).length > 0) onUpdate(updates)
  }, [provider, data.mode]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select
          value={provider}
          // Moving into Seedance 2.5 HD starts its finish at 1080p: a size left
          // from another provider never becomes a 4K finish unseen (`videoUpscaleProviderSwitchPatch`).
          onValueChange={(v) => onUpdate({ provider: v as VideoUpscaleData["provider"], ...videoUpscaleProviderSwitchPatch(v, data) })}
        >
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {/* The credit cache is never populated without billing, so the
                hardcoded fallbacks below rendered as real prices on a
                self-host (community grind, 2026-08-13). */}
            <LockableSelectItem value="topaz" locked={lockedVideoModel(freeVideoLimits, "topaz")}>{t("vidcfg.topazTarget")}</LockableSelectItem>
            <LockableSelectItem value="veo-1080p" locked={lockedVideoModel(freeVideoLimits, "veo-1080p")}>{`VEO 1080p${hasCredits() ? ` (${creditUnits(getCachedCredits("veo-1080p") ?? 2)} ${creditUnitLabel(t("credits.unitShort"))})` : ""}`}</LockableSelectItem>
            <LockableSelectItem value="veo-4k" locked={lockedVideoModel(freeVideoLimits, "veo-4k")}>{`VEO 4K${hasCredits() ? ` (${creditUnits(getCachedCredits("veo-4k") ?? 38)} ${creditUnitLabel(t("credits.unitShort"))})` : ""}`}</LockableSelectItem>
            <LockableSelectItem value="kling-4-5-preview-hd" locked={lockedVideoModel(freeVideoLimits, "kling-4-5-preview-hd")}>{t("node.klingPreviewHdUpscale")}</LockableSelectItem>
            <LockableSelectItem value={SEEDANCE_DRAFT_FINALIZE_PROVIDER} locked={lockedVideoModel(freeVideoLimits, SEEDANCE_DRAFT_FINALIZE_PROVIDER)}>{`${t("vidcfg.seedanceHdFromDraft")}${hasCredits() && seedanceHdMinimum != null ? ` (${t("vidcfg.seedanceHdFromPrice", { credits: `${creditUnits(seedanceHdMinimum)} ${creditUnitLabel(t("credits.unitShort"))}` })})` : ""}`}</LockableSelectItem>
            {/* Priced per second of the clip, so the row quotes nothing; the node's pill and Run button show the clip's estimate. */}
            {offerNodaro && (
              <LockableSelectItem value={NODARO_VIDEO_UPSCALE_PROVIDER} locked={lockedVideoModel(freeVideoLimits, NODARO_VIDEO_UPSCALE_PROVIDER)}>{t("vidcfg.nodaroUpscale")}</LockableSelectItem>
            )}
          </SelectContent>
        </Select>
      </MappableField>

      {isTopaz && (
        <MappableField field="targetResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={resolution}
            // The target replaces the old factor, which the run reads only while no target is set.
            onValueChange={(v) => onUpdate({ targetResolution: v as TopazVideoResolution, upscaleFactor: undefined })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {TOPAZ_VIDEO_RESOLUTIONS.map((r) => <SelectItem key={r} value={r}>{TOPAZ_VIDEO_RESOLUTION_LABELS[r]}</SelectItem>)}
            </SelectContent>
          </Select>
          {legacyFactor !== undefined && (
            <p className="mt-1 px-1 text-xs text-muted-foreground">{t("vidcfg.topazLegacyFactorNote", { factor: legacyFactor })}</p>
          )}
        </MappableField>
      )}

      {isNodaro && (
        <MappableField field="mode" label={t("vidcfg.nodaroUpscaleMode")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={nodaroMode}
            onValueChange={(v) => onUpdate({ mode: v as NodaroVideoUpscaleMode })}
          >
            <SelectTrigger aria-label={t("vidcfg.nodaroUpscaleMode")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <LockableSelectItem value="transparent" locked={transparentRuns ? null : t("vidcfg.nodaroModeTransparentUnavailable")}>{t("vidcfg.nodaroModeTransparent")}</LockableSelectItem>
              <SelectItem value="sharp">{t("vidcfg.nodaroModeSharp")}</SelectItem>
            </SelectContent>
          </Select>
          {nodaroMode === "transparent" && !transparentRuns ? (
            <p role="status" className="mt-1 px-1 text-xs text-amber-600 dark:text-amber-400">{t("vidcfg.nodaroModeTransparentUnavailableNotice")}</p>
          ) : (
            <p className="mt-1 px-1 text-xs text-muted-foreground">{t(nodaroMode === "sharp" ? "vidcfg.nodaroModeSharpHelp" : "vidcfg.nodaroModeTransparentHelp")}</p>
          )}
        </MappableField>
      )}

      {isNodaro && (
        <MappableField field="targetResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={nodaroVideoUpscaleModeTierOf(nodaroMode, data.targetResolution)}
            onValueChange={(v) => onUpdate({ targetResolution: v as VideoUpscaleData["targetResolution"] })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {/* The tiers its mode takes, from the catalog (`videoUpscaleResolutionsFor`). */}
              {videoUpscaleResolutionsFor(provider, nodaroMode).map((r) => (
                <SelectItem key={r} value={r}>{(VIDEO_UPSCALE_RESOLUTION_LABELS as Readonly<Record<string, string>>)[r] ?? r}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </MappableField>
      )}

      {isSeedanceHd && (
        <MappableField field="targetResolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={seedanceDraftFinalizeResolutionOf(data.targetResolution)}
            onValueChange={(v) => onUpdate({ targetResolution: v as VideoUpscaleData["targetResolution"] })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {/* The sizes its draft is finished at, from the catalog (`videoUpscaleResolutionsFor`);
                  4K withheld where the route that makes this deployment's drafts does not finish
                  them at 4K (decided 2026-12-22), or not a draft this long (decided 2026-12-23):
                  left out, or kept greyed on a node that holds it. Never for a take the default
                  provider made, which is finished on that provider (decided 2026-12-23). */}
              {videoUpscaleResolutionsFor(provider).map((r) => (
                <LockableSelectItem key={r} value={r} locked={seedanceDraftFinishRowLock(r, data.targetResolution, finishTexts, finishDraft)}>{(VIDEO_UPSCALE_RESOLUTION_LABELS as Readonly<Record<string, string>>)[r] ?? r}</LockableSelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* 4K left out because the draft is too long for it: say so, so a node that never held 4K learns why (decided 2026-12-23). */}
          {finish4kLeftOutMaxSec !== undefined && (
            <p className="mt-1 px-1 text-xs text-muted-foreground" data-testid="seedance-finish-4k-length-note">{t("routeChoice.finish4kLeftOutForLength", { seconds: finish4kLeftOutMaxSec })}</p>
          )}
        </MappableField>
      )}

      {isTopaz && (
        <MappableField field="targetFps" label={t("field.fps")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={fps === undefined ? TOPAZ_FPS_SAME_AS_SOURCE : String(fps)}
            onValueChange={(v) => onUpdate({ targetFps: v === TOPAZ_FPS_SAME_AS_SOURCE ? undefined : Number(v) })}
          >
            <SelectTrigger aria-label={t("field.fps")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TOPAZ_FPS_SAME_AS_SOURCE}>{t("vidcfg.topazFpsSameAsSource")}</SelectItem>
              {fpsChoices.map((f) => <SelectItem key={f} value={String(f)}>{`${f} fps`}</SelectItem>)}
            </SelectContent>
          </Select>
        </MappableField>
      )}

      <p className="text-xs text-muted-foreground px-1">
        {isTopaz
          ? t("vidcfg.descTopazUpscale")
          : provider === "kling-4-5-preview-hd" ? t("vidcfg.klingPreviewDraftHelp")
          : provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER
            ? t("vidcfg.descSeedanceHdUpscale")
            : isNodaro
              ? t("vidcfg.descNodaroUpscale")
              : t("vidcfg.descVeoUpscale")}
      </p>
    </div>
  )
}

/** The FPS menu's "same as source" entry — stored as no `targetFps` at all. */
const TOPAZ_FPS_SAME_AS_SOURCE = "source"

export function VideoDepthConfig({ data, onUpdate, sources, fieldMappings, onMapField }: ConfigProps<VideoDepthData>) {
  const t = useT()
  // The provider the run uses — the route, the payload builder and the strip
  // resolve an unknown / missing value the same way.
  const provider = resolveVideoDepthProvider(data.provider)
  const offeredDepthModels = useOfferedModels(VIDEO_DEPTH_MODELS, { nodeType: "video-depth" }, provider)
  const levers = videoDepthLevers(provider)
  const colormaps = videoDepthColormaps(provider)
  useEffect(() => {
    prefetchModelCredits(VIDEO_DEPTH_PROVIDERS.map((p) => `${p}:15s`))
  }, [])
  // Fail-safe (CLAUDE.md step 12b): a colormap the provider cannot deliver
  // snaps through the shared resolver (cleared when it has no colormap lever);
  // the fal-only levers are cleared on a provider without them, and a stale
  // resolution snaps to auto. An unset value is left unset.
  useEffect(() => {
    const updates: Partial<VideoDepthData> = {}
    if (data.colormap !== undefined) {
      const colormap = resolveVideoDepthColormap(provider, data.colormap)
      if (colormap !== data.colormap) updates.colormap = colormap
    }
    if (!levers.has("resolution")) {
      if (data.resolution !== undefined) updates.resolution = undefined
    } else if (data.resolution !== undefined && !VIDEO_DEPTH_RESOLUTIONS.includes(data.resolution)) {
      updates.resolution = "auto"
    }
    if (!levers.has("sideBySide") && data.sideBySide !== undefined) updates.sideBySide = undefined
    if (Object.keys(updates).length > 0) onUpdate(updates)
  }, [provider]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={provider} onValueChange={(v) => onUpdate({ provider: v as VideoDepthData["provider"] })}>
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredDepthModels.map((m) => <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} perSecond />)}
          </SelectContent>
        </Select>
      </MappableField>
      <ModelDescriptionHint modelId={provider} />

      <MappableField field="modelSize" label={t("field.modelSize")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.modelSize || "large"} onValueChange={(v) => onUpdate({ modelSize: v as VideoDepthData["modelSize"] })}>
          <SelectTrigger aria-label={t("field.modelSize")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {VIDEO_DEPTH_MODEL_SIZES.map((v) => <SelectItem key={v} value={v}>{t(`vidcfg.depthSize.${v}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </MappableField>

      {colormaps.length > 0 && (
        <MappableField field="colormap" label={t("field.colormap")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select value={data.colormap || "grayscale"} onValueChange={(v) => onUpdate({ colormap: v as VideoDepthData["colormap"] })}>
            <SelectTrigger aria-label={t("field.colormap")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {colormaps.map((v) => <SelectItem key={v} value={v}>{t(`vidcfg.colormap.${v}`)}</SelectItem>)}
            </SelectContent>
          </Select>
        </MappableField>
      )}
      {levers.has("resolution") && (
        <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select value={data.resolution || "auto"} onValueChange={(v) => onUpdate({ resolution: v as VideoDepthData["resolution"] })}>
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {VIDEO_DEPTH_RESOLUTIONS.map((v) => <SelectItem key={v} value={v}>{v === "auto" ? t("common.auto") : v}</SelectItem>)}
            </SelectContent>
          </Select>
        </MappableField>
      )}
      {levers.has("sideBySide") && (
        <label className="flex items-center justify-between text-sm">
          <span>{t("field.sideBySide")}</span>
          <Switch checked={!!data.sideBySide} onCheckedChange={(v) => onUpdate({ sideBySide: v })} aria-label={t("field.sideBySide")} />
        </label>
      )}
      <p className="text-xs text-muted-foreground px-1">{t("vidcfg.descVideoDepth")}</p>
    </div>
  )
}

function TextToVideoConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<TextToVideoData> & { nodeId?: string }) {
  // The free-credit video limits: what the server would refuse is shown locked, with why.
  const freeVideoLimits = useFreeVideoLimits()
  // A choice the model is not offered right now (lib/route-choice-options.ts) is left out of the
  // menu, or greyed when the node still holds it; then the free-credit limits.
  const freeResLock = (r: string) => routeChoiceRowLock({ nodeType: "text-to-video", data: { ...data, provider: currentProvider } }, "resolution", r, data.resolution, t("routeChoice.unavailable")) ?? lockedVideoResolution(freeVideoLimits, currentProvider, r)
  const freeDurLock = (d: number | string) => routeChoiceRowLock({ nodeType: "text-to-video", data: { ...data, provider: currentProvider } }, "duration", d, data.duration, t("routeChoice.unavailable")) ?? lockedVideoDuration(freeVideoLimits, currentProvider, d, referenceRun)
  const localizeOption = useLocalizeOptionLabel()
  // Re-render when the deployment's availability sets arrive: they land
  // after the first paint, and without a subscription this dropdown would
  // keep showing every model for the rest of the session.
  useSurfaceAvailability()
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const promptSnippets = useSnippetPool("video", "prompt")
  const negativeSnippets = useSnippetPool("video", "negative")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    negativeSnippets,
    // Video negative-routing prediction — matches this panel's effective provider.
    videoProvider: data.provider || "seedance-2-fast",
  })
  useEffect(() => { prefetchModelCredits(VIDEO_T2V_MODELS.map((m) => m.value)) }, [])
  const currentProvider = data.provider || "seedance-2-fast"
  // The clip the run makes, as the Generate Video panel reads it: what the size and length controls below show.
  const runSize = videoRunSize(data.provider, "text-to-video", data)
  const runLength = videoRunLength(data.provider, "text-to-video", data)
  // The sound switch is never moved onto a value the model is not offered right now (lib/route-choice-options.ts).
  const soundSwitch = routeSoundSwitch({ nodeType: "text-to-video", data: { ...data, provider: currentProvider } }, t("routeChoice.unavailable"))
  const isLtx25T2v = isLtx25Provider(currentProvider)
  // LTX 2.5: the lengths its resolution and frame rate allow (`ltx25OfferedDurations`).
  const allowedDurations = isLtx25T2v
    ? [...ltx25OfferedDurations(currentProvider, data as unknown as Ltx25FieldData)]
    : KIE_T2V_DURATIONS[currentProvider] || null
  const isSeedance2 = isSeedance2Provider(currentProvider)
  const isMinimaxH3 = isMinimaxH3Provider(currentProvider)

  // Fail-safe: keep `data.resolution` and `data.duration` consistent with
  // the current provider's valid sets, or clear/snap when invalid.
  // See ImageToVideoConfig for the rationale.
  // The model the snap last ran for: a value the model is not offered right now moves only on a switch.
  const snappedFor = useRef(currentProvider)
  useEffect(() => {
    const switched = snappedFor.current !== currentProvider
    snappedFor.current = currentProvider
    const updates: Partial<TextToVideoData> = videoSizeAndLengthSnap(data, currentProvider, "text-to-video", freeVideoLimits, switched)
    // Aspect ratio — snap a stale EXPLICIT value (Seedance "adaptive"/"21:9"/
    // "4:3"/"3:4") to the new provider's first valid option. See ImageToVideo
    // for the rationale; data-driven off the dropdown's own option source.
    const aspectOpts = getAspectRatiosForVideoModel(currentProvider)
    if (data.aspectRatio && !aspectOpts.some((o) => o.value === data.aspectRatio)) {
      updates.aspectRatio = aspectOpts[0]?.value as TextToVideoData["aspectRatio"]
    }
    if (hasStaleSeedanceDraft(currentProvider, data.draft)) updates.draft = undefined
    if (hasStaleSeedanceTaskType(currentProvider, data.referenceTaskType)) updates.referenceTaskType = undefined
    // LTX 2.5: the Generate Video rule (its 1080p / 10 s defaults, its frame
    // rate, no negative prompt), then the length its resolution and frame rate
    // allow, moved in view as the server moves it.
    if (isLtx25T2v) {
      const ltx25 = generateVideoProviderSnap(data as Record<string, unknown>, currentProvider, freeVideoLimits, { switched })
      Object.assign(updates, ltx25)
    }
    if (Object.keys(updates).length > 0) {
      onUpdate(updates)
    }
  }, [currentProvider]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!isLtx25T2v) return
    const snap = ltx25LengthSnap(currentProvider, data as unknown as Ltx25FieldData)
    if (Object.keys(snap).length > 0) onUpdate(snap as Partial<TextToVideoData>)
  }, [currentProvider, data.resolution, data.fps, data.duration]) // eslint-disable-line react-hooks/exhaustive-deps

  const T2V_IMAGE_TYPES = ["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"]

  const connectedRefImages = useMemo(() => {
    return sources.filter((s) => T2V_IMAGE_TYPES.includes(s.type)).map((s) => ({
      id: s.id, type: s.type, label: s.label, imageUrl: getSourceThumbnail(s),
    }))
  }, [sources])
  // The wires that bring the run a reference picture, a wired Character's or Location's included: what the prompt counter and Kling 4.5 Preview's levers read.
  const pictureWires = Math.max(connectedRefImages.length, klingPreviewPictureWires(sources))
  // What the node sends as references, as its run and the server's rules read it (the length a reference run renders, its free-credit lock).
  const referenceRun = nodeReferenceRun("text-to-video", data as unknown as Record<string, unknown>, connectedRefImages.length, "text-to-video")
  // Same filter as `connectedRefImages` above but kept as the original
  // SourceNodeInfo shape — passed straight into `<ConnectedMediaList>` for
  // drag-to-reorder. Without explicit ordering, the positional Image-N
  // letters in the assembled t2v prompt are assigned by upstream edge order
  // (which the user has no control over).
  const refSources = useMemo(
    () => sources.filter((s) => T2V_IMAGE_TYPES.includes(s.type)),
    [sources],
  )

  const connectedRefVideos = useMemo(
    () => sources.filter((s) => s.targetHandle === "reference-videos"),
    [sources],
  )
  const connectedRefAudio = useMemo(
    () => sources.filter((s) => s.targetHandle === "reference-audio"),
    [sources],
  )

  // Character @-mention autocomplete: wired-character upstreams expand into
  // canonical + per-variant entries (mirrors image-configs.tsx Task 6 + 8b3b3c13).
  const refImagesForAutocomplete = useMemo<RefImageItem[]>(
    () => [
      // Image refs (frame-excluded) first, then the independently-numbered
      // reference-VIDEO + reference-AUDIO items — full {image:N}/{video:N}/
      // {audio:N} parity with the inline/modal surface (usePromptEditorRefs).
      // The video/audio builders self-gate on referenceModalityForHandle, so
      // they yield [] for panels with no such handle wired (no-op there).
      ...toRefImageItems(buildVideoRefAutocomplete(sources)),
      ...buildVideoRefVideoAutocomplete(sources),
      ...buildVideoRefAudioAutocomplete(sources),
    ],
    [sources],
  )

  if (data.provider === "kling-3.0") {
    return <Suspense fallback={null}><Kling3StudioConfig data={data as unknown as ImageToVideoData} onUpdate={onUpdate} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} nodes={nodes} nodeId={nodeId} /></Suspense>
  }

  return (
    <div className="flex flex-col gap-3">
      <RouteChoiceNotice nodeType="text-to-video" nodeId={nodeId} data={data as unknown as Record<string, unknown>} edges={edges} />
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video">
        <ModelSearchSelect
          value={currentProvider}
          onChange={(v) => onUpdate({ provider: v })}
          options={withoutDeniedModels(VIDEO_T2V_MODELS, { nodeType: "text-to-video" })}
          getTooltip={getVideoModelCapabilitiesTooltip}
          lockFor={(v) => lockedVideoModel(freeVideoLimits, v)}
          ariaLabel={t("field.provider")}
        />
      </MappableField>
      <ModelDescriptionHint modelId={currentProvider} />
      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="text-to-video" currentPrompt={data.prompt || ""} provider={currentProvider} duration={isAutoVideoDuration(data.duration) ? undefined : data.duration} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("vidcfg.phDescribeVideoGen")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxVideoPromptCharsForRun(currentProvider, pictureWires)} modelLabel={currentProvider} />
          </>
        )}
      </MappableField>
      <ExtraRefsSection
        extraRefs={data.extraRefs}
        onChange={(next) => onUpdate({ extraRefs: next })}
        consumerNodeId={nodeId}
        nodes={nodes}
        edges={edges ?? []}
      />

      {/* Unified injected-references list — surfaces wired character canonicals
          AND @-mention variants that the prompt-builder will resolve. */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />

      {isDrivingAudioRun(currentProvider, wiredAudioCount(sources)) ? (
        <DrivingAudioLengthNote provider={currentProvider} />
      ) : (
      <MappableField field="duration" label={t("field.durationSeconds")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        {allowedDurations ? (
          <Select
            value={String(runLength ?? allowedDurations[0])}
            onValueChange={(v) => onUpdate({ duration: parseInt(v, 10) })}
          >
            <SelectTrigger aria-label={t("field.durationSeconds")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {withShownDuration(allowedDurations, runLength).map((d) => (
                <LockableSelectItem key={d} value={String(d)} locked={freeDurLock(String(d))}>{isAutoVideoDuration(d) ? t("vidcfg.durationAuto") : t("vidcfg.nSeconds", { n: d })}</LockableSelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            type="number"
            min={1}
            max={30}
            value={data.duration ?? ""}
            onChange={(e) => onUpdate({ duration: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
          />
        )}
      </MappableField>
      )}
      {allowedDurations && allowedDurations.length === 1 && (
        <p className="text-xs text-muted-foreground px-1">
          {t("vidcfg.providerProducesNSecondVideos", { provider: data.provider || t("vidcfg.thisProvider"), n: allowedDurations[0] })}
        </p>
      )}
      <ReferenceRunLengthNote provider={currentProvider} duration={data.duration} run={referenceRun} />
      {(isVeoProvider(data.provider)) && (
        <>
          {(() => {
            const opts = getVideoResolutionOptions(currentProvider)
            return opts && opts.length > 0 ? (
              <div>
                <Label className="text-xs">{t("field.resolution")}</Label>
                <Select
                  value={(data.resolution as string) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {t("vidcfg.veo4kUpscaleNote")}
                </p>
              </div>
            ) : null
          })()}
          <div>
            <Label className="text-xs">{t("field.seedOptional")}</Label>
            <Input
              type="number"
              min={10000}
              max={99999}
              placeholder="10000–99999"
              value={data.seed ?? ""}
              onChange={(e) => onUpdate({ seed: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
            <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.sameSeedSimilar")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="t2v-enableTranslation"
                checked={data.enableTranslation !== false}
                onChange={(e) => onUpdate({ enableTranslation: e.target.checked })}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="t2v-enableTranslation" className="text-xs">{t("vidcfg.autoTranslateEnglish")}</label>
            </div>
            <p className="text-xs text-muted-foreground px-1">
              {t("vidcfg.veoAutoTranslateNoteShort")}
            </p>
          </div>
        </>
      )}
      {data.provider === "kling" && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="t2vKlingSound"
            checked={kling26SoundOn(data)}
            onChange={(e) => onUpdate(klingSoundPatch(e.target.checked))}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="t2vKlingSound" className="text-xs">{t("vidcfg.enableSound")}</label>
        </div>
      )}

      {data.provider === "kling-turbo" && (
        <div>
          <Label className="text-xs">{t("vidcfg.cfgScale", { value: String((data as Record<string, unknown>).cfgScale ?? 0.5) })}</Label>
          <Input
            type="number"
            min={0}
            max={1}
            step={0.1}
            value={((data as Record<string, unknown>).cfgScale as number) ?? ""}
            onChange={(e) => onUpdate({ cfgScale: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
          />
          <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.cfgScaleHint")}</p>
        </div>
      )}

      {/* Multimodal reference sections — Seedance 2 family + MiniMax H3
          (identical 9/3/3 caps, same shared resolver). */}
      {(isSeedance2 || isMinimaxH3) && (
        <>
          {connectedRefImages.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">{t("vidcfg.referenceImages")} ({connectedRefImages.length}/{SEEDANCE_2_REF_LIMITS.images})</Label>
              <ConnectedMediaList
                sources={refSources}
                mediaOrder={data.connectedRefImageOrder ?? []}
                onUpdateOrder={(order) => onUpdate({ connectedRefImageOrder: order })}
                mediaType="image"
              />
            </div>
          )}
          {connectedRefVideos.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">{t("vidcfg.referenceVideos")} ({connectedRefVideos.length}/{SEEDANCE_2_REF_LIMITS.videos})</Label>
              <div className="flex flex-col gap-1">
                {connectedRefVideos.map((s) => (
                  <div key={s.id} className="text-[11px] px-2 py-1 rounded bg-muted/50 text-muted-foreground truncate">
                    {localizeNode(s.label)}
                  </div>
                ))}
              </div>
            </div>
          )}
          {connectedRefAudio.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">{t("vidcfg.referenceAudio")} ({connectedRefAudio.length}/{SEEDANCE_2_REF_LIMITS.audio})</Label>
              <div className="flex flex-col gap-1">
                {connectedRefAudio.map((s) => (
                  <div key={s.id} className="text-[11px] px-2 py-1 rounded bg-muted/50 text-muted-foreground truncate">
                    {localizeNode(s.label)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Wan 3.0 (and HappyWan, which speaks its request) — same three levers as the unified Generate Video panel.
          `wan-3` / `wan-3-prime` are offered in VIDEO_T2V_MODELS, so this node
          must be able to configure them. Displayed resolution default is
          `uiResolutionFill` (720p), never opts[0]: the catalog list is
          ascending and 480p is neither the billed nor the rendered tier. */}
      {speaksWan3Request(currentProvider) && (
        <>
          {(() => {
            const opts = getVideoResolutionOptions(currentProvider)
            return opts && opts.length > 0 ? (
              <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
                <Select
                  value={(data.resolution as string) || uiResolutionFill(currentProvider) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MappableField>
            ) : null
          })()}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "text-to-video", data: { ...data, provider: currentProvider } }}
              options={getAspectRatiosForVideoRun(currentProvider, { resolution: data.resolution ?? uiResolutionFill(currentProvider), framed: false })}
              value={data.aspectRatio || defaultVideoAspectRatio(currentProvider)}
              onValueChange={(v) => onUpdate({ aspectRatio: v as TextToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="t2v-wan3Audio"
              checked={videoSoundOn(currentProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="t2v-wan3Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <p className="text-[11px] text-muted-foreground px-1">{t(isHappyWanProvider(currentProvider) ? "vidcfg.happywanNote" : "vidcfg.wan3Note")}</p>
        </>
      )}

      {/* PixVerse V6 Max — quality, the audio switch and the seed; its eight
          aspect ratios render in the panel's own selector below. */}
      {(currentProvider === "pixverse-v7" || isPixverseV6MaxProvider(currentProvider)) && (
        <PixverseV6MaxFields
          provider={currentProvider}
          data={data as unknown as PixverseV6MaxFieldData}
          onUpdate={(u) => onUpdate(u as Partial<TextToVideoData>)}
          showAspectRatio={false}
          idPrefix="t2v"
          freeResLock={freeResLock}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* LTX 2.5 — resolution, frame rate and seed; its five aspect ratios
          render in the panel's own selector below. */}
      {isLtx25T2v && (
        <Ltx25Fields
          provider={currentProvider}
          data={data as unknown as Ltx25FieldData}
          onUpdate={(u) => onUpdate(u as Partial<TextToVideoData>)}
          showAspectRatio={false}
          frameSetsShape={false}
          idPrefix="t2v"
          freeResLock={freeResLock}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* MAGI-2 — the sound switch and the seed; its six aspect ratios render
          in the panel's own selector below. */}
      {isMagi2Provider(currentProvider) && (
        <Magi2Fields
          provider={currentProvider}
          data={data as unknown as Magi2FieldData}
          onUpdate={(u) => onUpdate(u as Partial<TextToVideoData>)}
          showAspectRatio={false}
          showReferenceLimits={false}
          idPrefix="t2v"
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* Muse Video 2.0 — the note; its aspect ratios render in the panel's
          own selector below. Sound is always on, so there is no switch. */}
      {isMuseVideo2Provider(currentProvider) && (
        <MuseVideo2Fields
          provider={currentProvider}
          data={data as unknown as MuseVideo2FieldData}
          onUpdate={(u) => onUpdate(u as Partial<TextToVideoData>)}
          showAspectRatio={false}
          frameWired={false}
          showReferenceLimits={false}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {isMinimaxH3 && (
        <>
          {/* Two-rate resolution lever (2K default / 768P cheaper) — catalog-
              driven; the fail-safe effect snaps stale values to opts[0]. */}
          {(() => {
            const opts = getVideoResolutionOptions(currentProvider)
            return opts && opts.length > 0 ? (
              <div>
                <Label className="text-xs">{t("field.resolution")}</Label>
                <Select
                  value={(data.resolution as string) || opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null
          })()}
          <p className="text-[11px] text-muted-foreground px-1">
            {t("vidcfg.minimaxH3ResNoteT2v")}
          </p>
        </>
      )}

      {currentProvider === "kling-4-5-preview" && (
        <KlingPreviewFields nodeType="text-to-video" referenceImages={pictureWires} {...{ data, onUpdate, sources, fieldMappings, onMapField, freeResLock, soundSwitch }} />
      )}
      {isSeedance2 && (
        <>
          <SeedanceDraftToggle provider={currentProvider} draft={data.draft} resolutionField="resolution" onUpdate={onUpdate} />
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
              disabled={isSeedanceDraftOn(currentProvider, data.draft)}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {/* Catalog-driven: seedance-2/-fast expose 480p/720p/1080p; seedance-2-mini 480p/720p */}
                {(getVideoResolutionOptions(currentProvider) ?? []).map((o) => (
                  <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                ))}
              </SelectContent>
            </Select>
            <SeedanceDraftResolutionHint provider={currentProvider} draft={data.draft} />
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="seedance2T2VAudio"
              checked={videoSoundOn(currentProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="seedance2T2VAudio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="seedance2T2VWebSearch"
              checked={(data.webSearch as boolean | undefined) || false}
              onChange={(e) => onUpdate({ webSearch: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="seedance2T2VWebSearch" className="text-xs">{t("vidcfg.enableWebSearch")}</label>
          </div>
          <NsfwFilterCheckbox id="seedance2T2VNsfw" provider={data.provider as string | undefined} checked={Boolean(data.nsfwChecker)} onChange={(checked) => onUpdate({ nsfwChecker: checked })} />
        </>
      )}

      {/* Seedance / MiniMax H3 default to adaptive (preview = run, matching
          execute-node's effectiveT2vAspect); other providers keep no default →
          undefined, so the run still sends undefined (provider's own default)
          rather than a 16:9 the run wouldn't send. (H3's pure-t2v endpoint has
          no adaptive member — the KIE layer coerces adaptive → 16:9 there.) */}
      <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <AspectRatioSelector
          routeNode={{ nodeType: "text-to-video", data: { ...data, provider: currentProvider } }}
          options={isSeedance2 ? getAspectRatiosForVideoRun(currentProvider, { resolution: data.resolution ?? uiResolutionFill(currentProvider), framed: false, pictured: connectedRefImages.length > 0 }, SEEDANCE_2_VIDEO_RATIOS) : isMinimaxH3 || (currentProvider === "pixverse-v7" || isPixverseV6MaxProvider(currentProvider)) || isLtx25T2v || isMagi2Provider(currentProvider) || isMuseVideo2Provider(currentProvider) || currentProvider === "kling-4-5-preview" ? getAspectRatiosForVideoModel(currentProvider) : VIDEO_RATIOS}
          value={isSeedance2 ? videoRunAspectRatioShown(currentProvider, data.aspectRatio, { resolution: data.resolution ?? uiResolutionFill(currentProvider), framed: false, pictured: connectedRefImages.length > 0 }) : data.aspectRatio || (isSeedance2 || isMinimaxH3 || (currentProvider === "pixverse-v7" || isPixverseV6MaxProvider(currentProvider)) || isLtx25T2v || isMagi2Provider(currentProvider) || isMuseVideo2Provider(currentProvider) || currentProvider === "kling-4-5-preview" ? defaultVideoAspectRatio(currentProvider) : undefined)}
          onValueChange={(v) => onUpdate({ aspectRatio: v as TextToVideoData["aspectRatio"] })}
        />
      </MappableField>
      {MODEL_CATALOG[currentProvider]?.noNegativePrompt !== true && (
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt || ""} onInsert={(v) => onUpdate({ negativePrompt: v })} target="negative" media="video" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={2}
              value={data.negativePrompt}
              onChange={(v) => onUpdate({ negativePrompt: v })}
              placeholder={t("imgcfg.thingsToAvoid")}
              nodeRefs={nodeRefs}
              referenceImages={refImagesForAutocomplete}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={negativeSnippets}
            />
            <PromptLengthCounter value={data.negativePrompt} max={getMaxNegativePromptChars(currentProvider)} modelLabel={currentProvider} noun={t("vidcfg.negativePrompt")} />
          </>
        )}
      </MappableField>
      )}

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

export const TextToVideoConfig = memo(TextToVideoConfigImpl)

// ---------------------------------------------------------------------------
// GenerateVideoConfig — unified i2v + t2v configuration panel for the
// `generate-video` node (Task 7.2). Renders the structural superset of the
// legacy ImageToVideoConfig + TextToVideoConfig controls, gated by the chosen
// provider. The runtime path re-dispatches generate-video as i2v or t2v based
// on whether an upstream image is wired (see execute-node.ts ~line 2014); the
// config here just exposes every lever the chosen provider supports.
//
// Differences vs legacy i2v/t2v configs:
//   - Provider dropdown uses VIDEO_GEN_MODELS (i2v ∪ t2v) instead of the
//     per-mode sets.
//   - Duration map: VIDEO_DURATION_OPTIONS — merged i2v + t2v per provider.
//   - Reference handle ids match generate-video-handle-migration.ts:
//     "imageReferences" / "videoReferences" / "audioReferences"
//     (legacy nodes had "references" / "reference-videos" / "reference-audio").
//   - Reference image ordering uses `data.referenceImageOrder` (legacy was
//     `connectedRefImageOrder`).
//   - Kling 3.0 dispatches to Kling3StudioConfig (same as i2v/t2v).
// ---------------------------------------------------------------------------
/** The Generate Video models whose own block of settings shows their sizes, beside the families `showsOwnSizes` reads by their flags. */
const OWN_SIZE_CONTROL: ReadonlySet<string> = new Set([
  "kling-3-omni", "kling-4-5-preview", "grok-i2v", "pixverse-v7", "pixverse-v6-max",
  "hailuo-2.3", "hailuo-2.3-pro", "hailuo-standard",
  "bytedance-lite", "bytedance-pro", "bytedance-pro-fast",
])

/** What an LTX 2.3 Fast clip longer than 10 s takes beside its length: 1080p, at 24 or 25 fps. Nothing for any other clip. */
const ltxLongClipSettings = (
  provider: string,
  held: { readonly resolution?: unknown; readonly fps?: unknown },
  seconds: number | undefined,
): { resolution?: "1080p"; fps?: 25 } =>
  provider !== "ltx-2.3-fast" || seconds === undefined || seconds <= 10
    ? {}
    : {
        ...(held.resolution !== "1080p" ? { resolution: "1080p" as const } : {}),
        ...(held.fps !== undefined && held.fps !== 24 && held.fps !== 25 ? { fps: 25 as const } : {}),
      }

function GenerateVideoConfigImpl({ data, onUpdate: rawOnUpdate, sources, fieldMappings, onMapField, nodes, edges, onUpdateNode, nodeId }: ConfigProps<GenerateVideoNodeData> & { nodeId?: string }) {
  // The free-credit video limits: what the server would refuse is shown locked, with why.
  const freeVideoLimits = useFreeVideoLimits()
  // A choice the model is not offered right now (lib/route-choice-options.ts) is left out of the
  // menu, or greyed when the node still holds it; then the free-credit limits.
  const freeResLock = (r: string) => routeChoiceRowLock({ nodeType: "generate-video", data: { ...data, provider: currentProvider } }, "resolution", r, data.resolution, t("routeChoice.unavailable")) ?? lockedVideoResolution(freeVideoLimits, currentProvider, r)
  const freeDurLock = (d: number | string) => routeChoiceRowLock({ nodeType: "generate-video", data: { ...data, provider: currentProvider } }, "duration", d, data.duration, t("routeChoice.unavailable")) ?? lockedVideoDuration(freeVideoLimits, currentProvider, d, referenceRun)
  const localizeOption = useLocalizeOptionLabel()
  // Re-render when the deployment's availability sets arrive: they land
  // after the first paint, and without a subscription this dropdown would
  // keep showing every model for the rest of the session.
  useSurfaceAvailability()
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  // Single source for the prompt editor's @-refs / variables / snippets — shared
  // with the inline canvas editor + quick-edit modal so they never drift. Supplies
  // referenceImages (was the local refImagesForAutocomplete via buildVideoRefAutocomplete;
  // the hook's buildImageConnectedReferences is the validated superset and also
  // surfaces video extraRefs), nodeRefs, refMap (were function props), and
  // promptSnippets (was useSnippetPool("video","prompt")).
  const { referenceImages, nodeRefs, refMap, promptSnippets } = usePromptEditorRefs(nodeId ?? "")
  const negativeSnippets = useSnippetPool("video", "negative")
  useEffect(() => { prefetchModelCredits(VIDEO_GEN_MODELS.map((m) => m.value)) }, [])
  const [lightboxImage, setLightboxImage] = useState<string | null>(null)
  // GenerateVideoNodeData keeps every field it inherits from ImageToVideoData and
  // TextToVideoData with its own type (OmitKnown, types/nodes.ts), so the panel
  // reads it as it is and writes a typed patch.
  const onUpdate: (u: Partial<GenerateVideoNodeData>) => void = rawOnUpdate

  // Per-field Edit⇄Final toggle (provider-less path — preserves the prior
  // provider-less preview behavior; no buildImagePrompt upgrade in this task
  // even though `currentProvider` is in scope — kept tight per spec).
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    negativeSnippets,
    // Video negative-routing prediction — matches this panel's effective provider
    // (the unified node's `currentProvider`, resolved by image presence at run).
    videoProvider: (data.provider || "seedance-2-fast") as string,
  })

  const currentProvider = (data.provider || "seedance-2-fast") as string
  // The sound switch is never moved onto a value the model is not offered right now (lib/route-choice-options.ts).
  const soundSwitch = routeSoundSwitch({ nodeType: "generate-video", data: { ...data, provider: currentProvider } }, t("routeChoice.unavailable"))

  // A wired-in Character enables the optional "save result to character"
  // control — the finished clip is appended to that character's
  // reference_videos_by_variant on completion (see
  // ImageToVideoData.attachReferenceVideoVariant). Hidden when no Character is
  // connected (the attach has nowhere to go).
  const connectedCharacter = useMemo(
    () => sources.find((s) => s.type === "character"),
    [sources],
  )

  // Provider FAMILY flags — set-based predicates from @nodaro/shared, never a
  // prefix match (`startsWith("wan")` would swallow wan-i2v / wan-turbo /
  // wan-2.7-*). `refCaps` is the single source of truth for
  // reference-input caps — the SAME map `handle-limits.ts` reads, so the panel
  // denominators and the handle popover can no longer disagree.
  const isGeminiOmni = isGeminiOmniProvider(currentProvider)
  // Wan 3.0 and HappyWan share one request (`speaksWan3Request`) and these levers.
  const isWan3 = speaksWan3Request(currentProvider)
  const isHappyWan = isHappyWanProvider(currentProvider)
  const isViduQ4 = isViduQ4Provider(currentProvider)
  const isMagi2 = isMagi2Provider(currentProvider)
  const isKling4 = isKling4Provider(currentProvider)
  // Kling 4.0 Flash shares the Kling 4.0 block below (720p only, no frames
  // past the start, no 1080p) — never a member of the Kling 4.0 family set.
  const isKling4Flash = isKling4FlashProvider(currentProvider)
  // A keyframes model's Image References are in-between FRAMES (catalog
  // feature `keyframes`): Kling 4.0 Keyframes (capped with the start/end frames
  // by the clip's length) and Grok Imagine Video 1.5 (one per whole second
  // inside the clip, at most 4; the start/end frames ride their own fields).
  const isKeyframesModel = hasFeature(currentProvider, "keyframes")
  const isKling4Keyframes = isKling4 && isKeyframesModel
  const isGrokVideo15 = isGrokVideo15Provider(currentProvider)
  // Kling 4.0 plays its first audio clip as the soundtrack unless turned off
  // (catalog feature `audio-soundtrack`, @nodaro/shared audio-soundtrack.ts).
  const soundtrackModel = hasFeature(currentProvider, "audio-soundtrack")
  const soundtrackOn = soundtrackModel && data.audioSoundtrack !== false
  const refCaps = VIDEO_REF_LIMITS_BY_PROVIDER[currentProvider]
  // The clip the run makes, by the run's own rules: what it starts from, the
  // size it renders and its seconds. The size and length controls below show
  // these, as the run strip does: the stored value where the model renders it,
  // the one it renders instead where it does not, its default for none. Asked
  // with the model the node names: one that names none has a length of its own.
  const runStart = videoRunStart(nodeId, nodes, edges)
  const runLane = generateVideoQuoteLane(currentProvider, runStart)
  const runSize = videoRunSize(data.provider, runLane, data)
  const runLength = videoRunLength(data.provider, runLane, data)

  // Fail-safe: snap stale resolution / duration / fps / aspect / frame / draft /
  // reference task type values that don't apply to the current provider
  // (Provider Enum Sync step 12b). The rules live in `generateVideoProviderSnap` — the SAME function the
  // node's run strip applies on a model switch, so the two surfaces cannot
  // disagree about what a model accepts.
  // The model the snap last ran for: a value the model is not offered right now moves only on a switch.
  const snappedFor = useRef(currentProvider)
  useEffect(() => {
    const switched = snappedFor.current !== currentProvider
    snappedFor.current = currentProvider
    const updates = generateVideoProviderSnap(data as Record<string, unknown>, currentProvider, freeVideoLimits, { switched, start: runStart })
    if (Object.keys(updates).length > 0) {
      onUpdate(updates as Partial<ImageToVideoData>)
    }
  }, [currentProvider]) // eslint-disable-line react-hooks/exhaustive-deps

  // LTX 2.3 Fast: when duration > 10s, the model only supports 1080p output at
  // 24 or 25 fps. Snap resolution + fps when the user lands in that band so
  // backend Zod doesn't reject the stale 2k/4k/48/50 values that were valid at
  // shorter durations. Runs on both provider AND duration changes — the
  // constraint depends on duration so the provider-only effect above can't
  // catch the case where the user bumps duration from 8s -> 16s while on Fast.
  // Not as the panel opens: a saved 16s at 4k runs 10s at 4k, so there the
  // length moves (the snap above) and the size stays.
  const currentDuration = data.duration
  const ltxLengthSeen = useRef(`${currentProvider}:${currentDuration}`)
  useEffect(() => {
    const asSaved = ltxLengthSeen.current === `${currentProvider}:${currentDuration}`
    ltxLengthSeen.current = `${currentProvider}:${currentDuration}`
    if (asSaved && runLength !== currentDuration) return
    const updates = ltxLongClipSettings(currentProvider, data, currentDuration)
    if (Object.keys(updates).length > 0) onUpdate(updates)
  }, [currentProvider, currentDuration]) // eslint-disable-line react-hooks/exhaustive-deps

  // LTX 2.5: the lengths its resolution and frame rate allow (catalog
  // `longClipLimit` — Fast shows only 6 / 8 / 10 s at 1440p or 48 / 50 fps);
  // a stored length past them moves to the nearest one, in view, as the server
  // moves it (`ltx25LengthSnap`). Runs on the provider, resolution AND frame
  // rate, since the limit depends on all three.
  const isLtx25 = isLtx25Provider(currentProvider)
  useEffect(() => {
    if (!isLtx25) return
    const snap = ltx25LengthSnap(currentProvider, data as unknown as Ltx25FieldData)
    if (Object.keys(snap).length > 0) onUpdate(snap)
  }, [currentProvider, data.resolution, data.fps, data.duration]) // eslint-disable-line react-hooks/exhaustive-deps

  const baseDurations = VIDEO_DURATION_OPTIONS[currentProvider]?.map((o) => o.value) ?? null
  // Hailuo 2.3 Pro/Standard: 1080P only supports 6s duration
  const allowedDurations = isLtx25
    ? [...ltx25OfferedDurations(currentProvider, data as unknown as Ltx25FieldData)]
    : baseDurations && (currentProvider === "hailuo-2.3-pro" || currentProvider === "hailuo-2.3") && runSize === "1080P"
      ? baseDurations.filter((d) => d <= 6)
      : baseDurations
  const supportsEndFrame = PROVIDERS_WITH_END_FRAME.includes(currentProvider)
  const supportsReferences = PROVIDERS_WITH_REFERENCES.includes(currentProvider)
  // A model that takes no negative prompt (catalog `noNegativePrompt`, LTX 2.5): the field is hidden (and cleared on a switch, generateVideoProviderSnap).
  const takesNegativePrompt = MODEL_CATALOG[currentProvider]?.noNegativePrompt !== true
  const isVeo = isVeoProvider(currentProvider)
  const isVeoRefMode = isVeo && data.veoMode === "reference"
  const isSeedance2 = isSeedance2Provider(currentProvider)
  const isMinimaxH3 = isMinimaxH3Provider(currentProvider)

  const connectedImages = useMemo(() => {
    const imageTypes = ["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"]
    return sources.filter((s) => imageTypes.includes(s.type) && s.targetHandle !== "imageReferences").map((s) => {
      let displayLabel = s.label
      if (s.targetHandle === "startFrame") {
        displayLabel = t("vidcfg.frameStartPrefix", { label: s.label })
      } else if (s.targetHandle === "endFrame") {
        displayLabel = t("vidcfg.frameEndPrefix", { label: s.label })
      }

      return {
        id: s.id,
        type: s.type,
        label: displayLabel,
        imageUrl: getSourceThumbnail(s),
        targetHandle: s.targetHandle,
      }
    })
  }, [sources, t])

  const connectedRefImages = useMemo(() => {
    return sources.filter((s) => s.targetHandle === "imageReferences").map((s) => ({
      id: s.id, type: s.type, label: s.label, imageUrl: getSourceThumbnail(s),
    }))
  }, [sources])
  // The wires that bring the run a reference picture, a wired Character's or Location's included: what the prompt counter and Kling 4.5 Preview's levers read.
  const pictureWires = Math.max(connectedRefImages.length, klingPreviewPictureWires(sources))
  // What the node sends as references, as its run and the server's rules read it (the length a reference run renders, its free-credit lock).
  const referenceRun = nodeReferenceRun("generate-video", data as unknown as Record<string, unknown>, connectedRefImages.length, "image-to-video", sources.filter((s) => FRAME_TARGET_HANDLES.has(s.targetHandle ?? "")).length)

  // Sources wired specifically into the `imageReferences` handle. Pre-filtered
  // here so `<ConnectedMediaList>` only sees (and reorders) the reference-image
  // connections — start/end frame edges live in their own pre-existing media
  // list above and have their own ordering field.
  const refSources = useMemo(
    () => sources.filter((s) => s.targetHandle === "imageReferences"),
    [sources],
  )

  // Seedance-2 reference video / audio sources (t2v-only on the legacy node;
  // generate-video accepts them under the renamed handle ids).
  const connectedRefVideos = useMemo(
    () => sources.filter((s) => s.targetHandle === "videoReferences"),
    [sources],
  )
  const connectedRefAudio = useMemo(
    () => sources.filter((s) => s.targetHandle === "audioReferences"),
    [sources],
  )
  // Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): with an audio clip wired the clip is as long
  // as its audio, so the length (and, without a start frame, the shape: 16:9) is not a setting. The stored
  // values are kept, not cleared — unwiring the clip brings them back.
  const drivingAudioRun = isDrivingAudioRun(currentProvider, wiredAudioCount(sources))
  // Whether the run sends a wired start or end frame AS a frame: only with no
  // reference media, which would otherwise take it in as a reference image
  // (`resolveSeedance2Inputs`). HappyWan Prime's UHD and DCI render with none.
  const sendsFrames = connectedImages.some((i) => i.targetHandle === "startFrame" || i.targetHandle === "endFrame")
    && connectedRefImages.length + connectedRefVideos.length + connectedRefAudio.length === 0
  // Whether the run sends a picture (a start or end frame, a character's or
  // any other wired image, or a reference image): Seedance 2.6 renders
  // "Adaptive" from one only, and a run with none at 16:9 (decided 2026-12-21).
  // Shown, never written: wiring a picture again brings "Adaptive" back.
  const sendsPicture = connectedImages.length > 0 || connectedRefImages.length > 0
  // Fail-safe (Provider Enum Sync step 12b): a ratio this model renders only at
  // some sizes and with no frame (HappyWan Prime's UHD / DCI: 4K, decided
  // 2026-12-19) moves to the ratio the run renders once the size or a frame
  // says otherwise, so the node shows the shape and the run sends it.
  const runRatio = data.aspectRatio
    ? videoAspectRatioThatRenders(currentProvider, data.aspectRatio, { resolution: (data.resolution as string | undefined) ?? uiResolutionFill(currentProvider), framed: sendsFrames })
    : undefined
  useEffect(() => {
    if (runRatio !== undefined && runRatio !== data.aspectRatio) onUpdate({ aspectRatio: runRatio as GenerateVideoNodeData["aspectRatio"] })
  }, [runRatio, data.aspectRatio, onUpdate])
  // Seedance 2.5 "Use the reference video as": the controls the RUN's
  // declaration decides are locked, read from the wired clips' lengths through
  // the same answer the node's price reads (`seedanceTaskTypeAsRun`); one line
  // under the select says why. The stored ratio and length are never
  // rewritten — the server resolves the declaration and coerces them.
  const taskTypeAsRun = useSeedanceTaskTypeAsRun(nodeId ?? "", currentProvider, data.duration, data as Record<string, unknown>)
  const taskTypeState = seedanceTaskTypePanelState({
    provider: currentProvider,
    value: data.referenceTaskType,
    hasReferenceVideo: connectedRefVideos.length > 0,
    referenceVideoCount: connectedRefVideos.length,
    asRun: taskTypeAsRun,
  })
  const taskTypeLock = taskTypeState.lock
  // The ratio and length the fixed controls show while the run's Edit or
  // Extend holds: the run's own (the clip's shape; an edit's Auto length),
  // never the stored values the run moves.
  const clipKept = taskTypeLock ? seedanceClipKept(taskTypeAsRun) : undefined
  // A size the model renders a new clip at but never edits at (HappyWan Prime's
  // 4K, decided 2026-12-19): with "The video to edit" set and a clip connected
  // the menu leaves it out, and a stored one moves to the largest size an edit
  // takes, HDR (4K only) off with it. The server refuses that pair before
  // anything is held (`editResolutionProblem`); this keeps the node runnable.
  const editsClip = editResolutionProblem(currentProvider, data.referenceTaskType, connectedRefVideos.length, "4k") !== undefined
  const editSizeProblem = editResolutionProblem(currentProvider, data.referenceTaskType, connectedRefVideos.length, data.resolution)
  useEffect(() => {
    if (editSizeProblem === undefined) return
    const sizes = getVideoEditResolutionOptions(currentProvider) ?? []
    const largest = sizes[sizes.length - 1]?.value
    if (largest !== undefined) onUpdate({ resolution: largest, dynamicRange: undefined })
  }, [editSizeProblem, currentProvider, onUpdate])
  // A Duration wired in from a Settings node is what the panel shows (and what
  // runs) in place of the stored one, so the line below says nothing then.
  const wiredDuration = useWiredSettingField("duration")
  // Extend with Duration on Auto runs at a set length: the Duration line names it.
  const extendAutoSeconds =
    !wiredDuration && taskTypeLock === "extend" && isAutoVideoDuration(data.duration) && typeof taskTypeAsRun.duration === "number"
      ? taskTypeAsRun.duration
      : undefined

  // Gemini Omni shares a 7-unit input budget: images (1 each) + startFrame (1) +
  // videos (2 each) ≤ 7. Surface the remaining image budget in the label and an
  // over-quota warning below, so the user isn't surprised by the runtime rejection.
  const geminiVideoCount = connectedRefVideos.length
  const geminiHasStartFrame = connectedImages.some((i) => i.targetHandle === "startFrame")
  const geminiHasEndFrame = connectedImages.some((i) => i.targetHandle === "endFrame")
  const geminiImagesUsed = (geminiHasStartFrame ? 1 : 0) + (geminiHasEndFrame ? 1 : 0) + connectedRefImages.length
  const geminiQuotaUsed = geminiImagesUsed + geminiVideoCount * 2
  // Flash 1.2 caps the images on their own too, at 6 (`refCaps.images`).
  const geminiQuotaExceeded = isGeminiOmni && (geminiQuotaUsed > 7 || geminiImagesUsed > (refCaps?.images ?? 7))
  // The widest trim window: 15 s on Flash 1.2, 10 s on the other Omni models.
  const geminiTrimMax = videoSourceTrimMaxSec(currentProvider)
  // Capability-first: the Gemini Omni family's budget is DYNAMIC (images +
  // startFrame + 2×videos ≤ 7) so it stays a computed branch; everything else
  // reads its flat cap from the shared VIDEO_REF_LIMITS_BY_PROVIDER map that
  // handle-limits.ts already honours, so a new ref-capable model needs no edit
  // here. grok-i2v/kling-3-omni keep their pre-map literals.
  const hasEndFrame = connectedImages.some((img) => img.targetHandle === "endFrame")
  // Kling 4.0 Keyframes: start + in-between + end ≤ the duration's frame cap.
  const keyframeSeconds = typeof data.duration === "number" && data.duration > 0 ? data.duration : 5
  const keyframeCap = kling4KeyframeFrameCap(keyframeSeconds)
  const hasStartFrameWired = connectedImages.some((i) => i.targetHandle === "startFrame")
  const keyframeEnds = (hasStartFrameWired ? 1 : 0) + (hasEndFrame ? 1 : 0)
  // A keyframes model: the in-between frames this clip takes — the one rule the
  // handle cap and the runner read (Kling 4.0 Keyframes shares its cap with the
  // start/end frames; Grok Imagine Video 1.5 takes one per whole second).
  const keyframesMiddleCap = isKeyframesModel
    ? videoKeyframesMiddleCap(currentProvider, data.duration, { hasStartFrame: hasStartFrameWired, hasEndFrame })
    : undefined
  // Grok Imagine Video 1.5: the length it renders (its 8s default when unset),
  // for the in-between frame line; frames past the cap are left out at run time.
  const grokSeconds = pricedOutputDurationSec(currentProvider, data.duration)
  const grokSlots = keyframesMiddleCap ?? 0
  const keyframeUsed = keyframeEnds + connectedRefImages.length
  // Kling 4.0 Flash runs a start frame ALONE on its keyframe endpoint (the
  // frame is the exact opening frame and the clip takes its shape); anything
  // beside it — a reference image or video, a character — takes the reference
  // endpoint, where the ratio applies (backend kie/kling4.ts kling4FlashEndpoint).
  const flashStartFrameOnly = isKling4Flash
    && connectedImages.some((i) => i.targetHandle === "startFrame")
    && connectedRefImages.length === 0 && connectedRefVideos.length === 0 && !connectedCharacter

  const maxRefImages = isGeminiOmni
    ? Math.max(0, Math.min(refCaps?.images ?? 7, 7 - geminiVideoCount * 2) - (geminiHasStartFrame ? 1 : 0) - (geminiHasEndFrame ? 1 : 0))
    : currentProvider === "grok-i2v" ? 6
    : currentProvider === "kling-3-omni" ? 7
    : keyframesMiddleCap !== undefined ? keyframesMiddleCap
    : (refCaps?.images ?? 3)

  // The sizes of a model with no settings block of its own that shows them
  // (the control below): the ones its run strip lists.
  const showsOwnSizes = isVeo || isSeedance2 || isMinimaxH3 || isWan3 || isViduQ4 || isKling4 || isKling4Flash || isLtx25 || isGeminiOmni || OWN_SIZE_CONTROL.has(currentProvider)
  const plainSizeOptions = showsOwnSizes ? [] : (getVideoResolutionOptions(currentProvider) ?? []).filter((o) =>
    offersVideoSize(currentProvider, runStart, o.value)
    && offersVideoResolution(currentProvider, o.value, data, { hasEndFrame, inBetweenFrameCount: connectedRefImages.length }))

  // LTX 2.5: a wired frame sets the clip's shape (the image endpoints take no
  // ratio), so the ratio control hides and a stored ratio is cleared.
  const ltx25FrameWired = isLtx25 && connectedImages.length > 0
  useEffect(() => {
    if (ltx25FrameWired && data.aspectRatio !== undefined) onUpdate({ aspectRatio: undefined })
  }, [ltx25FrameWired]) // eslint-disable-line react-hooks/exhaustive-deps

  if (currentProvider === "kling-3.0") {
    return <Suspense fallback={null}><Kling3StudioConfig data={data as unknown as ImageToVideoData} onUpdate={onUpdate as (u: Partial<ImageToVideoData>) => void} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} nodes={nodes} edges={edges} onUpdateNode={onUpdateNode} nodeId={nodeId} /></Suspense>
  }

  return (
    <div className="flex flex-col gap-3">
      <RouteChoiceNotice nodeType="generate-video" nodeId={nodeId} data={data as unknown as Record<string, unknown>} edges={edges} />
      {connectedImages.length > 0 && (
        <ConnectedMediaList
          sources={sources}
          mediaOrder={data.connectedImageOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ connectedImageOrder: order })}
          acceptedTypes={new Set(["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"])}
          mediaType="image"
          primaryLabel={t("vidcfg.startFrame")}
        />
      )}

      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video"
        note={<RetiredModelNote data={data} field="provider" value={currentProvider} onUpdate={onUpdate} />}>
        <ModelSearchSelect
          value={currentProvider}
          // A pick (the running model again included) forgets the retired model the node was saved on.
          onChange={(v) => onUpdate(withPickedChoice(data, "provider", { provider: v as ImageToVideoData["provider"] }))}
          options={withoutDeniedModels(VIDEO_GEN_MODELS, { nodeType: "generate-video" })}
          getTooltip={getVideoModelCapabilitiesTooltip}
          // An audio-to-video model with a clip wired is judged by its shortest audio-driven clip.
          lockFor={(v) => lockedVideoModel(freeVideoLimits, v, isDrivingAudioRun(v, wiredAudioCount(sources)) ? { audioDriven: true } : undefined)}
          ariaLabel={t("field.provider")}
        />
      </MappableField>
      <ModelDescriptionHint modelId={currentProvider} />

      {/* Seedance 2 / MiniMax H3 / Wan 3.0 resolved-mode indicator — the
          backend resolver (resolveSeedance2Inputs, shared by all three
          families) decides frames-vs-references from the connected inputs at
          run time, so the panel only DISPLAYS the resolved mode + the prompt
          directive it appends. Wan 3.0 belongs here for the same reason the
          others do: its frame is folded into `reference_image_urls` and bound
          in prose whenever a reference is wired, and the preview is the only
          place the user sees that before spending credits. `limits` is passed
          so the drop count uses the PROVIDER's image cap (wan-3 = 10) instead
          of the Seedance default (9). Mirror of the indicator in
          ImageToVideoConfigImpl. */}
      {(isSeedance2 || isMinimaxH3 || isWan3 || isViduQ4 || isMagi2) && (() => {
        const modeLimits = { ...SEEDANCE_2_REF_LIMITS, ...(refCaps ?? {}) }
        const s2 = resolveSeedance2Inputs({
          firstFrameUrl: connectedImages.some((img) => img.targetHandle !== "endFrame") ? "first" : undefined,
          lastFrameUrl: hasEndFrame ? "last" : undefined,
          refImageUrls: Array.from({ length: connectedRefImages.length }, (_, i) => `r${i}`),
          refVideoUrls: Array.from({ length: connectedRefVideos.length }, (_, i) => `v${i}`),
          refAudioUrls: Array.from({ length: connectedRefAudio.length }, (_, i) => `a${i}`),
          limits: modeLimits,
        })
        // Frame delivery runs BEFORE this resolver on the backend: when it
        // resolves to reference (auto on the Seedance 2.0 family, or chosen),
        // the frames reach the provider as reference images and the sentence
        // the dispatch step appends is the one that lands in the prompt.
        const dv = previewFrameDelivery({
          provider: currentProvider,
          requested: data.frameDelivery,
          hasStartFrame: connectedImages.some((img) => img.targetHandle !== "endFrame"),
          hasEndFrame,
          userRefCount: connectedRefImages.length,
          prompt: data.prompt,
        })
        const mode = dv.delivery === "reference" ? "reference" : s2.mode
        const promptSuffix = dv.delivery === "reference" ? dv.promptSuffix : s2.promptSuffix
        const label = mode === "reference"
          ? t("vidcfg.modeReference")
          : mode === "first-last-frame" ? t("vidcfg.modeFirstLastFrame") : t("vidcfg.modeFirstFrame")
        return (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2">
            <span className="text-[11px] font-medium text-foreground">{t("vidcfg.modeLabel", { label })}</span>
            {promptSuffix && (
              <span className="text-[11px] leading-snug text-muted-foreground">
                {t("vidcfg.appendedToPrompt", { suffix: promptSuffix })}
              </span>
            )}
            {s2.droppedRefImages > 0 && (
              <span className="text-[11px] leading-snug text-amber-500">
                {s2.droppedRefImages === 1
                  ? t("vidcfg.droppedRefImage", { limit: modeLimits.images })
                  : t("vidcfg.droppedRefImages", { count: s2.droppedRefImages, limit: modeLimits.images })}
              </span>
            )}
          </div>
        )
      })()}

      {/* Kling 4.0 Keyframes — frames counted against the clip's length (KIE
          refuses more; the route and the DAG refuse it before any credits). */}
      {isKling4Keyframes && (
        <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2">
          <span className="text-[11px] font-medium text-foreground">{t("vidcfg.modeLabel", { label: t("vidcfg.modeKeyframes") })}</span>
          {keyframeUsed > keyframeCap ? (
            <span className="text-[11px] leading-snug text-amber-500">
              {t("vidcfg.kling4FramesOverCap", { seconds: keyframeSeconds, used: keyframeUsed, max: keyframeCap })}
            </span>
          ) : (
            <span className="text-[11px] leading-snug text-muted-foreground">
              {t("vidcfg.kling4FramesUsed", { seconds: keyframeSeconds, used: keyframeUsed, max: keyframeCap })}
            </span>
          )}
        </div>
      )}

      {/* Grok Imagine Video 1.5 — in-between frames spread over the clip at
          whole seconds; extras are left out (never refused). The same image as
          start and end frame makes a seamless loop. */}
      {isGrokVideo15 && (
        <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2">
          <span className="text-[11px] font-medium text-foreground">{t("vidcfg.modeLabel", { label: t("vidcfg.modeKeyframes") })}</span>
          {connectedRefImages.length > grokSlots ? (
            <span className="text-[11px] leading-snug text-amber-500">
              {t("vidcfg.grokVideo15FramesOverCap", { seconds: grokSeconds, max: grokSlots, extra: connectedRefImages.length - grokSlots })}
            </span>
          ) : (
            <span className="text-[11px] leading-snug text-muted-foreground">
              {t("vidcfg.grokVideo15FramesUsed", { seconds: grokSeconds, used: connectedRefImages.length, max: grokSlots })}
            </span>
          )}
          <span className="text-[11px] leading-snug text-muted-foreground">{t("vidcfg.grokVideo15LoopNote")}</span>
          <StartFrameOnlyResolutionNote provider={currentProvider} data={data} hasEndFrame={hasEndFrame} inBetweenFrameCount={connectedRefImages.length} />
        </div>
      )}

      {/* VEO mode toggle */}
      {isVeo && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("vidcfg.generationMode")}</Label>
          <Select value={data.veoMode || "frame-to-frame"} onValueChange={(v) => onUpdate({ veoMode: v as "frame-to-frame" | "reference" })}>
            <SelectTrigger className="h-8 text-xs" aria-label={t("vidcfg.generationMode")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="frame-to-frame">{t("vidcfg.frameToFrame")}</SelectItem>
              <SelectItem value="reference">{t("vidcfg.referenceMode")}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground px-1">
            {isVeoRefMode
              ? t("vidcfg.veoReferenceModeNote")
              : t("vidcfg.veoFrameToFrameNote")}
          </p>
        </div>
      )}

      {/* Reference images section (Grok / VEO reference mode / Seedance 2). */}
      {(supportsReferences && (!isVeo || isVeoRefMode)) && connectedRefImages.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t(isKeyframesModel ? "vidcfg.inBetweenFrames" : "vidcfg.referenceImages")} ({connectedRefImages.length}/{maxRefImages})</Label>
          <ConnectedMediaList
            sources={refSources}
            mediaOrder={data.referenceImageOrder ?? []}
            onUpdateOrder={(order) => onUpdate({ referenceImageOrder: order })}
            mediaType="image"
          />
          <p className="text-[11px] text-muted-foreground px-1">
            {t(isKeyframesModel ? "vidcfg.connectInBetweenFramesNote" : "vidcfg.connectRefImagesNote", { max: maxRefImages })}
          </p>
        </div>
      )}

      {/* Reference videos — shown for ANY provider whose shared capability row
          declares a video-reference cap (Seedance 2 family, MiniMax H3, Wan 3,
          the Gemini Omni family). Family-gating this tray is what hid Wan 3's
          five source-clip slots and Gemini's single one. */}
      {(refCaps?.videos ?? 0) > 0 && connectedRefVideos.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("vidcfg.referenceVideos")} ({connectedRefVideos.length}/{refCaps?.videos})</Label>
          <div className="flex flex-col gap-1">
            {connectedRefVideos.map((s) => (
              <div key={s.id} className="text-[11px] px-2 py-1 rounded bg-muted/50 text-muted-foreground truncate">
                {localizeNode(s.label)}
              </div>
            ))}
          </div>
          {isWan3 && (
            <p className="text-[11px] leading-snug text-muted-foreground px-1">{t(isHappyWan ? "vidcfg.happywanVideoRefLimits" : "vidcfg.wan3VideoRefLimits")}</p>
          )}
        </div>
      )}

      {/* Reference audio — same capability gate as the video tray above. */}
      {(refCaps?.audio ?? 0) > 0 && connectedRefAudio.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t(hasFeature(currentProvider, "voice-references") && !soundtrackOn ? "vidcfg.referenceVoices" : "vidcfg.referenceAudio")} ({connectedRefAudio.length}/{refCaps?.audio})</Label>
          <div className="flex flex-col gap-1">
            {connectedRefAudio.map((s) => (
              <div key={s.id} className="text-[11px] px-2 py-1 rounded bg-muted/50 text-muted-foreground truncate">
                {localizeNode(s.label)}
              </div>
            ))}
          </div>
          {isWan3 && (
            <p className="text-[11px] leading-snug text-muted-foreground px-1">{t(isHappyWan ? "vidcfg.happywanAudioRefLimits" : "vidcfg.wan3AudioRefLimits")}</p>
          )}
          {isViduQ4 && (
            <p className="text-[11px] leading-snug text-muted-foreground px-1">{t("vidcfg.viduQ4AudioRefLimits")}</p>
          )}
          {soundtrackModel && (
            <>
              <div className="flex items-center gap-2 px-1">
                <input
                  type="checkbox"
                  id="gv-audioSoundtrack"
                  checked={soundtrackOn}
                  onChange={(e) => onUpdate({ audioSoundtrack: e.target.checked })}
                  className="rounded border-muted-foreground/40"
                />
                <label htmlFor="gv-audioSoundtrack" className="text-xs">{t("vidcfg.audioSoundtrack")}</label>
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground px-1">{t(soundtrackOn ? "vidcfg.audioSoundtrackOnNote" : "vidcfg.audioSoundtrackOffNote")}</p>
            </>
          )}
        </div>
      )}

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="image-to-video" currentPrompt={data.prompt || ""} provider={currentProvider} duration={isAutoVideoDuration(data.duration) ? undefined : data.duration} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt || ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={connectedImages.length > 0 ? t("vidcfg.phDescribeMotion") : t("vidcfg.phDescribeVideoGen")}
              referenceImages={referenceImages}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptCharsForRun(currentProvider, pictureWires, isQuotedForFramesWithReferences(currentProvider, { id: nodeId ?? "", type: "generate-video", data }, nodes, edges))} modelLabel={currentProvider} />
          </>
        )}
      </MappableField>

      {/* Negative Prompt — visible for every model that takes one. Kling family providers send it
          natively as `negative_prompt`; non-native providers get it
          appended to the prompt as "Avoid: …" by the backend helper. A
          model that takes none (catalog `noNegativePrompt`, LTX 2.5) hides it. */}
      {takesNegativePrompt && (
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={(data as Record<string, unknown>).negativePrompt as string || ""} onInsert={(v) => onUpdate({ negativePrompt: v })} target="negative" media="video" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <Textarea
              rows={2}
              value={(data as Record<string, unknown>).negativePrompt as string || ""}
              onChange={(e) => onUpdate({ negativePrompt: e.target.value })}
              placeholder={t("imgcfg.thingsToAvoid")}
            />
            <PromptLengthCounter value={(data as Record<string, unknown>).negativePrompt as string || ""} max={getMaxNegativePromptChars(currentProvider)} modelLabel={currentProvider} noun={t("vidcfg.negativePrompt")} />
          </>
        )}
      </MappableField>
      )}

      {/* Unified injected-references list */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />
      {/* Any reference modality triggers the fold — `resolveSeedance2Inputs`
          demotes the frame when images OR videos OR audio are wired, so the
          hint must not test images alone. */}
      <FramesAndReferencesTip
        hasFrame={connectedImages.some((img) => img.targetHandle === "startFrame" || img.targetHandle === "endFrame")}
        hasReference={connectedRefImages.length > 0 || connectedRefVideos.length > 0 || connectedRefAudio.length > 0}
      />

      <ExtraRefsSection
        extraRefs={data.extraRefs}
        onChange={(next) => onUpdate({ extraRefs: next })}
        consumerNodeId={nodeId}
        nodes={nodes}
        edges={edges ?? []}
      />

      {isVeo && (
        <>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              options={[
                { value: "Auto", label: t("vidcfg.autoFromImage") },
                { value: "16:9", label: t("vidcfg.169Landscape") },
                { value: "9:16", label: t("vidcfg.916Portrait") },
              ]}
              value={data.aspectRatio || "16:9"}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          {(() => {
            const opts = getVideoResolutionOptions(currentProvider)
            return opts && opts.length > 0 ? (
              <div>
                <Label className="text-xs">{t("field.resolution")}</Label>
                <Select
                  value={runSize ?? opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {t("vidcfg.veo4kUpscaleNote")}
                </p>
              </div>
            ) : null
          })()}
          <div>
            <Label className="text-xs">{t("field.seedOptional")}</Label>
            <Input
              type="number"
              min={10000}
              max={99999}
              placeholder="10000–99999"
              value={data.seed ?? ""}
              onChange={(e) => onUpdate({ seed: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
            <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.sameSeedSimilar")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="gv-generateAudio"
                checked={videoSoundOn(data.provider, data)}
                onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
                {...soundSwitch}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="gv-generateAudio" className="text-xs">{t("vidcfg.generateAudio")}</label>
            </div>
            <p className="text-xs text-muted-foreground px-1">{t("vidcfg.veo31Audio")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="gv-enableTranslation"
                checked={data.enableTranslation !== false}
                onChange={(e) => onUpdate({ enableTranslation: e.target.checked })}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="gv-enableTranslation" className="text-xs">{t("vidcfg.autoTranslateEnglish")}</label>
            </div>
            <p className="text-xs text-muted-foreground px-1">
              {t("vidcfg.veoAutoTranslateNote")}
            </p>
          </div>
        </>
      )}
      {drivingAudioRun ? (
        <DrivingAudioLengthNote provider={currentProvider} />
      ) : (
      <MappableField field="duration" label={t("field.durationSeconds")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        {allowedDurations ? (
          <Select
            // An edit runs at its clip's own length (Auto), whatever the node
            // holds: the fixed select shows that, never the stored length.
            value={String(clipKept?.duration ?? runLength ?? allowedDurations[0])}
            // With what a long LTX 2.3 Fast clip needs: at 4k a stored 14 s
            // shows as 10 s, and choosing 14 s again must still give 14 s.
            onValueChange={(v) => {
              const duration = parseInt(v, 10)
              onUpdate({ duration, ...ltxLongClipSettings(currentProvider, data, duration) })
            }}
            disabled={(isGeminiOmni && connectedRefVideos.length > 0) || taskTypeLock === "edit"}
          >
            <SelectTrigger aria-label={t("field.durationSeconds")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {withShownDuration(allowedDurations, clipKept?.duration ?? runLength).map((d) => (
                <LockableSelectItem key={d} value={String(d)} locked={freeDurLock(String(d))}>{isAutoVideoDuration(d) ? t("vidcfg.durationAuto") : t("vidcfg.nSeconds", { n: d })}</LockableSelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            type="number"
            min={1}
            max={30}
            value={data.duration ?? ""}
            onChange={(e) => onUpdate({ duration: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            disabled={taskTypeLock === "edit"}
          />
        )}
      </MappableField>
      )}
      {isGeminiOmni && connectedRefVideos.length > 0 && (
        <p className="text-[11px] text-muted-foreground">{t("vidcfg.durationAutoFromClip")}</p>
      )}
      {/* Read from the length the select shows: an edit runs at Auto
          whatever the node holds, so its Auto line shows where the model
          offers Auto (Seedance 2.5, not 2.6 Flash, whose edit is not held
          and refunded that way). */}
      {extendAutoSeconds !== undefined ? (
        <SeedanceExtendAutoLengthHint seconds={extendAutoSeconds} />
      ) : isAutoVideoDuration(clipKept?.duration ?? data.duration) && allowedDurations?.includes((clipKept?.duration ?? data.duration) as number) && (
        <p className="text-[11px] text-muted-foreground">{t("vidcfg.durationAutoHint")}</p>
      )}
      {!drivingAudioRun && allowedDurations && allowedDurations.length === 1 && (
        <p className="text-xs text-muted-foreground px-1">
          {t("vidcfg.providerProducesNSecondVideos", { provider: currentProvider || t("vidcfg.thisProvider"), n: allowedDurations[0] })}
        </p>
      )}
      <ReferenceRunLengthNote provider={currentProvider} duration={clipKept?.duration ?? data.duration} run={referenceRun} />
      {/* Start/end frame handling — twin of the ImageToVideoConfigImpl mount. */}
      <FrameFitFields
        provider={currentProvider}
        resolution={data.resolution}
        aspectRatio={data.aspectRatio}
        frameFit={data.frameFit}
        frameDelivery={data.frameDelivery}
        hasFrame={connectedImages.length > 0 && !isVeoRefMode}
        onUpdate={onUpdate}
        idPrefix="gv-"
      />
      {supportsEndFrame && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">{t("vidcfg.endFrameOptional")}</Label>
          <p className="text-xs text-muted-foreground px-1">
            {t("vidcfg.connectEndFrameNote")}
          </p>
        </div>
      )}
      {/* Loop trim — generic smart-loop-cut post-process */}
      <div className="flex flex-col gap-1.5 pt-2 border-t border-border">
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="gv-loopTrim-enabled"
            checked={data.loopTrim?.enabled ?? false}
            onChange={(e) => onUpdate({
              loopTrim: e.target.checked
                ? { enabled: true, framesToTest: data.loopTrim?.framesToTest ?? 16, quality: data.loopTrim?.quality ?? "precise" }
                : { enabled: false },
            })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="gv-loopTrim-enabled" className="text-xs">{t("vidcfg.loopTrim")}</label>
        </div>
        {data.loopTrim?.enabled && (
          <>
            <div className="px-1">
              <label htmlFor="gv-loopTrim-frames" className="text-[11px] text-muted-foreground">
                {t("vidcfg.framesToTest", { n: data.loopTrim.framesToTest ?? 16 })}
              </label>
              <input
                id="gv-loopTrim-frames"
                type="range"
                min={4}
                max={64}
                step={1}
                value={data.loopTrim.framesToTest ?? 16}
                onChange={(e) => onUpdate({
                  loopTrim: { ...data.loopTrim!, framesToTest: parseInt(e.target.value, 10) },
                })}
                className="w-full h-1.5 rounded-lg cursor-pointer accent-[#ff0073]"
              />
            </div>
            <div className="px-1">
              <label htmlFor="gv-loopTrim-quality" className="text-[11px] text-muted-foreground">{t("field.quality")}</label>
              <Select
                value={data.loopTrim.quality ?? "precise"}
                onValueChange={(v) => onUpdate({
                  loopTrim: { ...data.loopTrim!, quality: v as "lossless" | "precise" },
                })}
              >
                <SelectTrigger id="gv-loopTrim-quality" className="h-7 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="precise">{t("vidcfg.trimPrecise")}</SelectItem>
                  <SelectItem value="lossless">{t("vidcfg.trimLossless")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {!connectedImages.some((img) => img.targetHandle === "endFrame") && (
              <p className="px-1 text-[11px] text-amber-500/80 leading-snug">
                {t("vidcfg.worksBestSameFrames")}
              </p>
            )}
          </>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="gv-motionEnabled"
            checked={!!data.motionEnabled}
            onChange={(e) => onUpdate({ motionEnabled: e.target.checked, ...(!e.target.checked ? { motion: undefined } : {}) })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="gv-motionEnabled" className="text-xs">{t("vidcfg.motionHint")}</label>
        </div>
        {data.motionEnabled && (
          <MappableField field="motion" label={t("field.motion")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.motion || DEFAULT_OWN_MOTION}
              onValueChange={(v) => onUpdate({ motion: v as ImageToVideoData["motion"] })}
            >
              <SelectTrigger aria-label={t("field.motion")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="subtle">{t("vidcfg.subtle")}</SelectItem>
                <SelectItem value="moderate">{t("vidcfg.moderate")}</SelectItem>
                <SelectItem value="dynamic">{t("vidcfg.dynamic")}</SelectItem>
              </SelectContent>
            </Select>
          </MappableField>
        )}
      </div>

      {currentProvider === "kling" && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="gv-klingSound"
            checked={kling26SoundOn(data)}
            onChange={(e) => onUpdate(klingSoundPatch(e.target.checked))}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="gv-klingSound" className="text-xs">{t("vidcfg.enableSound")}</label>
        </div>
      )}

      {(currentProvider === "kling-turbo" || currentProvider === "kling-master") && (
        <div>
          <Label className="text-xs">{t("vidcfg.cfgScale", { value: String((data as Record<string, unknown>).cfgScale ?? 0.5) })}</Label>
          <Input
            type="number"
            min={0}
            max={1}
            step={0.1}
            value={((data as Record<string, unknown>).cfgScale as number) ?? ""}
            onChange={(e) => onUpdate({ cfgScale: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
          />
          <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.cfgScaleHint")}</p>
        </div>
      )}

      {currentProvider === "kling-3-omni" && (
        <>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              options={VIDEO_RATIOS}
              value={data.aspectRatio || "16:9"}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div>
            <Label className="text-xs">{t("field.quality")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
            >
              <SelectTrigger aria-label={t("field.quality")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <LockableSelectItem value="720p" locked={freeResLock("720p")}>{t("vidcfg.standard720p")}</LockableSelectItem>
                <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>{t("vidcfg.pro1080p")}</LockableSelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="gv-kling3OmniAudio"
              checked={videoSoundOn(currentProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="gv-kling3OmniAudio" className="text-xs">{t("vidcfg.generateAudio")}</label>
          </div>
        </>
      )}

      {currentProvider === "grok-i2v" && (
        <>
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <LockableSelectItem value="480p" locked={freeResLock("480p")}>480p</LockableSelectItem>
                <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
                {/* A saved size a run from text renders though the menu does not offer it (1080p): named, so the control is never blank. */}
                {runSize !== undefined && runSize !== "480p" && runSize !== "720p" && <SelectItem value={runSize}>{runSize}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">{t("field.mode")}</Label>
            <Select
              value={data.grokMode || "normal"}
              onValueChange={(v) => onUpdate({ grokMode: v as "fun" | "normal" | "spicy" })}
            >
              <SelectTrigger aria-label={t("field.mode")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="normal">{t("vidcfg.normal")}</SelectItem>
                <SelectItem value="fun">{t("vidcfg.fun")}</SelectItem>
                <SelectItem value="spicy">{t("vidcfg.spicy")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {currentProvider === "kling-4-5-preview" && (
        <KlingPreviewFields nodeType="generate-video" referenceImages={pictureWires} frames={(connectedImages.some((img) => img.targetHandle !== "endFrame") ? 1 : 0) + (hasEndFrame ? 1 : 0)} {...{ data, onUpdate, sources, fieldMappings, onMapField, freeResLock, soundSwitch }} />
      )}
      {isSeedance2 && (
        <>
          <SeedanceDraftToggle provider={currentProvider} draft={data.draft} resolutionField="resolution" onUpdate={onUpdate} />
          {/* Shown only on a model that takes a task type, with a reference
              video wired; a draft declares as any other run, so Draft does
              not disable it. The one line under it explains the locks (or
              why Edit does not apply). */}
          <SeedanceTaskTypeSelect
            provider={currentProvider}
            routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
            value={data.referenceTaskType}
            hasReferenceVideo={connectedRefVideos.length > 0}
            note={taskTypeState.note}
            onUpdate={onUpdate}
          />
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
              disabled={isSeedanceDraftOn(currentProvider, data.draft)}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {/* Catalog-driven: seedance-2/-fast expose 480p/720p/1080p; seedance-2-mini 480p/720p */}
                {(getVideoResolutionOptions(currentProvider) ?? []).map((o) => (
                  <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                ))}
              </SelectContent>
            </Select>
            <SeedanceDraftResolutionHint provider={currentProvider} draft={data.draft} />
          </div>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
              // Seedance 2.6 renders "Adaptive" from a picture only; with none it runs, and shows, 16:9 (decided 2026-12-21).
              // A declared edit or extend keeps its clip's shape: that rule is a generation's (decided 2026-12-22).
              options={getAspectRatiosForVideoRun(currentProvider, { resolution: (data.resolution as string | undefined) ?? uiResolutionFill(currentProvider), framed: sendsFrames, pictured: taskTypeLock ? undefined : sendsPicture }, SEEDANCE_2_VIDEO_RATIOS)}
              // While it holds, the fixed menu shows the shape the run keeps (the clip's), never the stored ratio.
              value={clipKept?.aspectRatio ?? videoRunAspectRatioShown(currentProvider, data.aspectRatio as string | undefined, { resolution: (data.resolution as string | undefined) ?? uiResolutionFill(currentProvider), framed: sendsFrames, pictured: taskTypeLock ? undefined : sendsPicture })}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
              disabled={taskTypeLock !== undefined}
            />
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="gv-seedance2Audio"
              checked={videoSoundOn(currentProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="gv-seedance2Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="gv-seedance2WebSearch"
              checked={data.webSearch || false}
              onChange={(e) => onUpdate({ webSearch: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="gv-seedance2WebSearch" className="text-xs">{t("vidcfg.enableWebSearch")}</label>
          </div>
          <NsfwFilterCheckbox id="gv-seedance2Nsfw" provider={data.provider as string | undefined} checked={Boolean(data.nsfwChecker)} onChange={(checked) => onUpdate({ nsfwChecker: checked })} />
        </>
      )}

      {isMinimaxH3 && (
        <>
          {/* Two-rate resolution lever (2K default / 768P cheaper) — options
              are catalog-driven; the fail-safe effect moves a stale value to the
              one the run renders for it. */}
          {(() => {
            const opts = getVideoResolutionOptions(currentProvider)
            return opts && opts.length > 0 ? (
              <div>
                <Label className="text-xs">{t("field.resolution")}</Label>
                <Select
                  value={runSize ?? opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null
          })()}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
              options={getAspectRatiosForVideoModel(currentProvider)}
              value={data.aspectRatio || defaultVideoAspectRatio(currentProvider)}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <p className="text-[11px] text-muted-foreground px-1">
            {t("vidcfg.minimaxH3ResNote")}
          </p>
        </>
      )}

      {isWan3 && (
        <>
          {/* No frame-vs-reference warning here on purpose. Wan 3.0's frame and
              reference arrays are mutually exclusive ON THE WIRE, but the
              platform never sends the pair: `runWan3` reuses
              `resolveSeedance2Inputs`, which DEMOTES a wired start/end frame
              into `reference_image_urls` (appended after the user's own images,
              so their ordinals don't shift) and names it in the prompt — the
              same fold Seedance 2, MiniMax H3 and Gemini Omni do. The generic
              <FramesAndReferencesTip> rendered above already tells the user the
              frame becomes an approximation rather than a pixel-exact endpoint,
              for every provider; a wan-only "the run will be rejected" note
              would contradict both it and the runner. */}
          {/* Resolution — catalog-driven (480p/720p/1080p, ascending). The
              displayed default is 720p, NOT opts[0]: 720p is the tier the bare
              credit identifier, the fail-safe persist above and the KIE runner
              all default to, so panel, badge and render agree. */}
          {(() => {
            // With HDR on at 4K (HappyWan Prime), only the sizes HDR renders at (4K;
            // a stale HDR below 4K is turned off by the fail-safe, never the size raised);
            // in an edit, only the sizes an edit renders at (no 4K).
            const opts = hdrResolutionOptions(currentProvider, data, editsClip ? getVideoEditResolutionOptions(currentProvider) : getVideoResolutionOptions(currentProvider))
            return opts && opts.length > 0 ? (
              <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
                <Select
                  value={runSize ?? "720p"}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MappableField>
            ) : null
          })()}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
              options={getAspectRatiosForVideoRun(currentProvider, { resolution: (data.resolution as string | undefined) ?? uiResolutionFill(currentProvider), framed: sendsFrames })}
              // A HappyWan edit keeps its clip's shape (it runs at "adaptive",
              // `resolveSeedanceTaskType`): shown fixed, as Seedance's is.
              value={clipKept?.aspectRatio ?? ((data.aspectRatio as string) || defaultVideoAspectRatio(currentProvider))}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
              disabled={taskTypeLock !== undefined}
            />
          </MappableField>
          {/* This block shows no task-type select, so the line under Seedance's
              select that says why the ratio and length are fixed is said here. */}
          {taskTypeLock === "edit" && (
            <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.seedanceTaskTypeEditLocked")}</p>
          )}
          {videoTakesHdr(currentProvider) && !editsClip && (
            <div className="space-y-1">
              <div className="flex items-center gap-2 px-1">
                <input
                  type="checkbox"
                  id="gv-wan3Hdr"
                  checked={data.dynamicRange === "hdr"}
                  // On below 4K moves the size up to 4K, shown here with its price (videoHdrSnap).
                  onChange={(e) => onUpdate(e.target.checked
                    ? { dynamicRange: "hdr", ...videoHdrSnap({ ...data, dynamicRange: "hdr" }, currentProvider, { turnedOn: true }) }
                    : { dynamicRange: undefined })}
                  className="rounded border-muted-foreground/40"
                />
                <label htmlFor="gv-wan3Hdr" className="text-xs">{t("vidcfg.hdr4kOnly")}</label>
              </div>
              <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.hdrNote")}</p>
            </div>
          )}
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="gv-wan3Audio"
              checked={videoSoundOn(currentProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="gv-wan3Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <p className="text-[11px] text-muted-foreground px-1">{t(isHappyWan ? "vidcfg.happywanNote" : "vidcfg.wan3Note")}</p>
        </>
      )}

      {isViduQ4 && (
        <>
          {/* Resolution — catalog-driven (540p…4k, ascending). The displayed
              default is 720p (uiResolutionFill), NOT opts[0]: 720p is the tier
              the bare credit identifier, the fail-safe persist above and
              `runViduQ4` all default to, so panel, badge and render agree. */}
          {(() => {
            const opts = getVideoResolutionOptions(currentProvider)
            return opts && opts.length > 0 ? (
              <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
                <Select
                  value={runSize ?? opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MappableField>
            ) : null
          })()}
          {/* Aspect ratio reaches the provider on reference runs only — a
              start-frame run keeps the frame's own shape (the note says so). */}
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
              options={getAspectRatiosForVideoModel(currentProvider)}
              value={(data.aspectRatio as string) || defaultVideoAspectRatio(currentProvider)}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="gv-viduQ4Audio"
              checked={videoSoundOn(currentProvider, data)}
              onChange={(e) => onUpdate(videoSoundPatch(e.target.checked))}
              {...soundSwitch}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="gv-viduQ4Audio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
          </div>
          <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.viduQ4Note")}</p>
        </>
      )}

      {(isKling4 || isKling4Flash) && (
        <>
          {/* Resolution — catalog-driven (720p / 1080p / 4K; Flash 720p only). The
              displayed default is 720p (uiResolutionFill): the tier the bare
              credit identifier, the fail-safe persist above and `runKling4` all
              default to. With HDR on, only the sizes HDR renders at are offered. */}
          {(() => {
            const opts = hdrResolutionOptions(currentProvider, data, getVideoResolutionOptions(currentProvider))
            return opts && opts.length > 0 ? (
              <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
                <Select
                  value={runSize ?? opts[0].value}
                  onValueChange={(v) => onUpdate({ resolution: v })}
                >
                  <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {opts.map((o) => (
                      <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MappableField>
            ) : null
          })()}
          {/* Keyframes follows the start frame's shape once any frame is
              attached, so the ratio is offered only for a frameless run. */}
          {!(isKling4Keyframes && keyframeUsed > 0) && !flashStartFrameOnly && (
            <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <AspectRatioSelector
                routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
                options={getAspectRatiosForVideoModel(currentProvider)}
                value={(data.aspectRatio as string) || defaultVideoAspectRatio(currentProvider)}
                onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
              />
            </MappableField>
          )}
          {videoTakesHdr(currentProvider) && (
            <div className="space-y-1">
              <div className="flex items-center gap-2 px-1">
                <input
                  type="checkbox"
                  id="gv-kling4Hdr"
                  checked={data.dynamicRange === "hdr"}
                  // On at a size HDR does not render (720p) moves the size up
                  // to 1080p, shown here with its price (videoHdrSnap).
                  onChange={(e) => onUpdate(e.target.checked
                    ? { dynamicRange: "hdr", ...videoHdrSnap({ ...data, dynamicRange: "hdr" }, currentProvider, { turnedOn: true }) }
                    : { dynamicRange: undefined })}
                  className="rounded border-muted-foreground/40"
                />
                <label htmlFor="gv-kling4Hdr" className="text-xs">{t("vidcfg.hdr")}</label>
              </div>
              <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.hdrNote")}</p>
            </div>
          )}
          {!isKling4Keyframes && connectedRefVideos.length > 0 && (
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="gv-kling4KeepSound"
                checked={data.keepOriginalSound === true}
                onChange={(e) => onUpdate({ keepOriginalSound: e.target.checked })}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="gv-kling4KeepSound" className="text-xs">{t("vidcfg.keepOriginalSound")}</label>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground px-1">{t(isKling4Keyframes ? "vidcfg.kling4KeyframesNote" : isKling4Flash ? "vidcfg.kling4FlashNote" : "vidcfg.kling4Note")}</p>
        </>
      )}

      {/* PixVerse V6 Max — quality, the aspect ratio (text-only runs; a start
          frame keeps its shape, the note says so), the audio switch (the
          price depends on it) and the seed. */}
      {(currentProvider === "pixverse-v7" || isPixverseV6MaxProvider(currentProvider)) && (
        <PixverseV6MaxFields
          provider={currentProvider}
          data={data as unknown as PixverseV6MaxFieldData}
          onUpdate={(u) => onUpdate(u as Partial<GenerateVideoNodeData>)}
          showAspectRatio={true}
          idPrefix="gv"
          freeResLock={freeResLock}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* LTX 2.5 — resolution, frame rate (the lengths offered follow both),
          the aspect ratio (text-only runs: hidden while a start frame is wired,
          which sets the shape) and the seed. No audio switch: sound is always
          generated. */}
      {isLtx25 && (
        <Ltx25Fields
          provider={currentProvider}
          data={data as unknown as Ltx25FieldData}
          onUpdate={(u) => onUpdate(u as Partial<GenerateVideoNodeData>)}
          showAspectRatio={connectedImages.length === 0 && !drivingAudioRun}
          frameSetsShape={connectedImages.length > 0}
          idPrefix="gv"
          freeResLock={freeResLock}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* MAGI-2 — the aspect ratio (text and reference runs: hidden while only
          frames are wired, since the first frame sets the shape), the sound
          switch and the seed. 1080p only, so no resolution choice. */}
      {isMagi2 && (() => {
        const anyReference = connectedRefImages.length > 0 || connectedRefVideos.length > 0 || connectedRefAudio.length > 0
        return (
          <Magi2Fields
            provider={currentProvider}
            data={data as unknown as Magi2FieldData}
            onUpdate={(u) => onUpdate(u as Partial<GenerateVideoNodeData>)}
            showAspectRatio={connectedImages.length === 0 || anyReference}
            unsetFollowsFrame={anyReference && connectedImages.length > 0}
            showReferenceLimits={anyReference}
            idPrefix="gv"
            sources={sources}
            fieldMappings={fieldMappings}
            onMapField={onMapField}
          />
        )
      })()}

      {/* Muse Video 2.0 — the aspect ratio on every run (a wired start frame
          rides as a reference image, so with no ratio chosen the clip follows
          the frame's shape). 720p only and sound always on: no other lever. */}
      {isMuseVideo2Provider(currentProvider) && (
        <MuseVideo2Fields
          provider={currentProvider}
          data={data as unknown as MuseVideo2FieldData}
          onUpdate={(u) => onUpdate(u as Partial<GenerateVideoNodeData>)}
          frameWired={connectedImages.length > 0}
          showReferenceLimits={connectedRefImages.length > 0 || connectedRefVideos.length > 0 || connectedRefAudio.length > 0}
          sources={sources}
          fieldMappings={fieldMappings}
          onMapField={onMapField}
        />
      )}

      {/* The size of every model that has more than one and no block of its own
          that shows it: Wan 2.6, 2.2 Turbo and 2.7, HappyHorse, Runway, LTX 2.3
          and Grok Imagine Video 1.5 (its 1080p only while a start frame alone is
          wired, as the run strip). */}
      {plainSizeOptions.length > 1 && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            value={runSize}
            onValueChange={(v) => onUpdate({ resolution: v })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {plainSizeOptions.map((o) => (
                <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {(currentProvider === "hailuo-2.3-pro" || currentProvider === "hailuo-2.3" || currentProvider === "hailuo-standard") && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            value={runSize}
            onValueChange={(v) => {
              const updates: Record<string, unknown> = { resolution: v }
              // 1080P only supports 6s — snap duration if needed
              if (v === "1080P" && data.duration && data.duration > 6) {
                updates.duration = 6
              }
              onUpdate(updates)
            }}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {currentProvider === "hailuo-standard" ? (
                <>
                  {/* From a picture only: from text it always renders 768P. */}
                  {offersVideoSize(currentProvider, runStart, "512P") && <SelectItem value="512P">512P</SelectItem>}
                  <SelectItem value="768P">768P</SelectItem>
                </>
              ) : (
                <>
                  <SelectItem value="768P">768P</SelectItem>
                  <SelectItem value="1080P">{t("vidcfg.res1080PMax6s")}</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>
        </div>
      )}

      {(currentProvider === "bytedance-lite" || currentProvider === "bytedance-pro") && (
        <>
          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={runSize}
              onValueChange={(v) => onUpdate({ resolution: v })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <LockableSelectItem value="480p" locked={freeResLock("480p")}>480p</LockableSelectItem>
                <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
                <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>1080p</LockableSelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 px-1">
            <input
              type="checkbox"
              id="gv-bytedanceCameraFixed"
              checked={data.cameraFixed || false}
              onChange={(e) => onUpdate({ cameraFixed: e.target.checked })}
              className="rounded border-muted-foreground/40"
            />
            <label htmlFor="gv-bytedanceCameraFixed" className="text-xs">{t("vidcfg.cameraFixed")}</label>
          </div>
          <div>
            <Label className="text-xs">{t("vidcfg.seedNeg1")}</Label>
            <Input
              type="number"
              min={-1}
              max={2147483647}
              value={data.seed ?? -1}
              onChange={(e) => onUpdate({ seed: parseInt(e.target.value, 10) })}
            />
          </div>
        </>
      )}

      {currentProvider === "bytedance-pro-fast" && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            value={runSize}
            onValueChange={(v) => onUpdate({ resolution: v })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <LockableSelectItem value="720p" locked={freeResLock("720p")}>720p</LockableSelectItem>
              <LockableSelectItem value="1080p" locked={freeResLock("1080p")}>1080p</LockableSelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {isGeminiOmni && (
        <>
          {geminiQuotaExceeded && (
            <div className="rounded border border-red-500/40 bg-red-500/10 p-2 text-[11px] leading-snug text-red-300">
              {t("vidcfg.geminiOmniQuotaExceeded", { used: geminiQuotaUsed })}
            </div>
          )}
          <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select value={runSize ?? "720p"} onValueChange={(v) => onUpdate({ resolution: v })}>
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {(getVideoResolutionOptions(currentProvider) ?? []).map((o) => (
                  <LockableSelectItem key={o.value} value={o.value} locked={freeResLock(o.value)}>{localizeOption(o.label)}</LockableSelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
          <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <AspectRatioSelector
              routeNode={{ nodeType: "generate-video", data: { ...data, provider: currentProvider } }}
              options={getAspectRatiosForVideoModel(currentProvider)}
              value={(data.aspectRatio as string) || "16:9"}
              onValueChange={(v) => onUpdate({ aspectRatio: v as ImageToVideoData["aspectRatio"] })}
            />
          </MappableField>
          {connectedRefVideos.length > 0 && (
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">{t("vidcfg.sourceClipTrim")}</label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={0}
                  value={(data.videoTrimStart as number) ?? 0}
                  onChange={(e) => {
                    const start = Math.max(0, Math.floor(Number(e.target.value) || 0))
                    // Re-clamp end so raising start past it can't create an inverted /
                    // over-wide window that the backend would reject only at submit.
                    const end = (data.videoTrimEnd as number) ?? start + geminiTrimMax
                    onUpdate({ videoTrimStart: start, videoTrimEnd: Math.min(Math.max(end, start + 1), start + geminiTrimMax) })
                  }}
                  placeholder={t("vidcfg.phStart")}
                />
                <Input
                  type="number"
                  min={0}
                  value={(data.videoTrimEnd as number) ?? geminiTrimMax}
                  onChange={(e) => {
                    const start = (data.videoTrimStart as number) ?? 0
                    const end = Math.floor(Number(e.target.value) || 0)
                    onUpdate({ videoTrimEnd: Math.min(Math.max(end, start + 1), start + geminiTrimMax) })
                  }}
                  placeholder={t("vidcfg.phEnd")}
                />
              </div>
            </div>
          )}
        </>
      )}

      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage}
          alt={t("vidcfg.connectedImage")}
          onClose={() => setLightboxImage(null)}
        />
      )}

      {connectedCharacter && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2.5">
          <div className="flex items-center gap-2">
            <Checkbox
              id="gv-save-to-character"
              checked={data.attachReferenceVideoVariant !== undefined}
              onCheckedChange={(v) =>
                onUpdate({
                  attachReferenceVideoVariant: v
                    ? (data.attachReferenceVideoVariant && data.attachReferenceVideoVariant.length > 0
                        ? data.attachReferenceVideoVariant
                        : "generated")
                    : undefined,
                })
              }
            />
            <Label htmlFor="gv-save-to-character" className="text-xs cursor-pointer">
              {t("vidcfg.saveClipToCharacter", { name: connectedCharacter.label })}
            </Label>
          </div>
          {data.attachReferenceVideoVariant !== undefined && (
            <div className="flex flex-col gap-1 ps-6">
              <Label htmlFor="gv-save-variant" className="text-[11px] text-muted-foreground">
                {t("vidcfg.variantLabel")}
              </Label>
              <Input
                id="gv-save-variant"
                value={data.attachReferenceVideoVariant ?? ""}
                onChange={(e) => onUpdate({ attachReferenceVideoVariant: e.target.value })}
                placeholder={t("vidcfg.phEgHappyTake2")}
                className="h-7 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                {t("vidcfg.savedToCharacterNote", { name: connectedCharacter.label })}
              </p>
            </div>
          )}
        </div>
      )}

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

export const GenerateVideoConfig = memo(GenerateVideoConfigImpl)

/**
 * Duration cap fallback — now DECLARED in model-options.ts (so the node quick
 * strip's custom-duration control shares it without importing this module);
 * re-exported here for existing consumers (config-field-renderer.tsx).
 */
export { GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK } from "./model-options"

/**
 * Generate Video Pro — trimmed config panel for the multi-segment stitch
 * node (see GenerateVideoProNodeData). Deliberately a
 * simplified subset of GenerateVideoConfig above: one prompt field (no
 * negative), a supported-SKUs-only provider Select (GVP_PROVIDERS: Seedance 2
 * + Fast; no search), a continuous duration range
 * (4s..cap, NOT the single-segment catalog list — durations above 15s span
 * multiple stitched segments server-side), the shared AspectRatioSelector,
 * a provider-aware resolution Select, and the audio toggle.
 */
/** What each anchor mode actually does to the render, in the user's terms —
 *  the panel's only explanation of a lever whose failure mode (a shot bending
 *  its world to reach a pre-guessed closing frame) is invisible until it
 *  happens. Keyed by the node's stored choice, "auto" included. */
function GVP_ANCHOR_MODE_LABELS(): Record<GvpAnchorChoice, string> {
  return {
  auto: tx("vidcfg.anchorAuto"),
  "start-end": tx("vidcfg.anchorStartEnd"),
  "start-only": tx("vidcfg.anchorStartOnly"),
  reference: tx("vidcfg.anchorReferenceOnly"),
}
}

function GVP_ANCHOR_MODE_HINTS(): Record<GvpAnchorChoice, string> {
  return {
  auto: tx("vidcfg.anchorAutoHint"),
  "start-end": tx("vidcfg.anchorStartEndHint"),
  "start-only": tx("vidcfg.anchorStartOnlyHint"),
  reference: tx("vidcfg.anchorReferenceHint"),
}
}

/** A stored resolution the fail-safe below leaves alone: one the model's catalog
 *  lists runs (as the tier `gvpShownResolution` shows) even when the Pro menu
 *  does not offer it, so it is never rewritten. */
function gvpKeepsResolution(provider: string, value: string): boolean {
  return getVideoResolutionOptions(provider)?.some((o) => o.value === value) === true
}

function GenerateVideoProConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodeRefs, refMap }: ConfigProps<GenerateVideoProNodeData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const offeredGvpProviders = useOfferedModels(GVP_PROVIDERS, { nodeType: "generate-video-pro" }, data.provider || "seedance-2")
  const promptSnippets = useSnippetPool("video", "prompt")
  const currentProvider = data.provider || "seedance-2"
  const maxDuration = GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK
  const duration = data.duration ?? 8

  // Fail-safe (Provider Enum Sync step 12b / CLAUDE.md pitfall 5): providers
  // can be WITHDRAWN from the pro support list (seedance-2-mini, 2026-07-21)
  // — a workflow saved with one keeps its stale value while the dropdown no
  // longer offers it; snap to the default supported SKU. (The plugin route
  // stays tolerant of the old value, so in-flight runs are unaffected.)
  useEffect(() => {
    if (data.provider && !GVP_PROVIDERS.some((m) => m.value === data.provider)) {
      onUpdate({ provider: "seedance-2" })
    }
  }, [data.provider]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fail-safe (Provider Enum Sync step 12b / CLAUDE.md pitfall 5): mini/fast
  // have no 1080p/4k — a size the model does not list moves to the one its run
  // renders it at, the one the select shows. A value the model's catalog lists
  // is kept even when the Pro menu does not offer it (it runs as the tier the
  // select shows).
  useEffect(() => {
    const opts = gvpVideoResolutionOptions(currentProvider)
    if (opts && data.resolution && !gvpKeepsResolution(currentProvider, data.resolution)) {
      onUpdate({ resolution: gvpShownResolution(currentProvider, data.resolution) ?? opts[0]?.value })
    }
  }, [currentProvider]) // eslint-disable-line react-hooks/exhaustive-deps

  const resolutionOptions = gvpVideoResolutionOptions(currentProvider)
  // The ratios a pro run renders as named (no HappyWan Prime UHD / DCI: 4K only).
  const aspectOptions = gvpAspectRatioOptions(currentProvider)
  const canExtend = supportsExtendRender(currentProvider)
  // Anchor frames are a KEYFRAMES concept — under the extend chain each segment
  // continues the previous one's video tail, so there is no anchor to choose.
  // Mirrors the render-method select's own resolution (a provider that cannot
  // extend is always on keyframes, whatever the stored value says).
  const keyframesActive = !canExtend || data.renderMethod === "keyframes"
  const naturalSegments = data.segmentMode === "short" || data.segmentMode === "long"
  const bestPairAvailable = keyframesActive || !naturalSegments
  const audioTailAvailable = !keyframesActive && data.generateAudio !== false
    && (VIDEO_REF_LIMITS_BY_PROVIDER[currentProvider]?.audio ?? 0) > 0
    && !sources.some(source => source.targetHandle === "audioReferences")
  // A reference-driven run has no closing-frame lane, so the engine REJECTS a
  // wired end frame under it ("endFrameUrl cannot ride anchorMode \"none\"") —
  // a 400 on every run. Drop the choice while an end frame is connected rather
  // than offer one the run cannot honour.
  const hasWiredEndFrame = sources.some((s) => s.targetHandle === "endFrame")
  // A model with no reference images offers no "reference" choice either
  // (`gvpAnchorChoicesFor`): a reference-driven shot needs identity references.
  const anchorChoices = hasWiredEndFrame
    ? gvpAnchorChoicesFor(currentProvider).filter((choice) => choice !== "reference")
    : gvpAnchorChoicesFor(currentProvider)

  // Fail-safe (Provider Enum Sync step 12b / CLAUDE.md pitfall 5): `extend`
  // sends the previous segment's tail as a reference VIDEO, which only the
  // r2v family accepts — the backend refuses to price the combination rather
  // than reserve credits for a run that cannot render. `renderMethod` defaults
  // to "extend", so WITHOUT this snap every provider blessed on 2026-08-05
  // (veo3 family, Gemini Omni, Grok, HappyHorse) fails on its first run with
  // "has no reference-video transport" — the whole expansion unusable from the
  // panel. Pin those providers to the method they can actually render.
  useEffect(() => {
    if (!canExtend && data.renderMethod !== "keyframes") {
      onUpdate({ renderMethod: "keyframes" })
    }
  }, [currentProvider]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fail-safe (Provider Enum Sync step 12b / CLAUDE.md pitfall 5): the aspect
  // list is PROVIDER-AWARE since the pro node opened past the Seedance-2 family
  // (2026-08-05) — it used to be pinned to `getAspectRatiosForVideoModel(
  // "seedance-2")`, a static superset. Seedance-2 offers 21:9/4:3/3:4/adaptive
  // that VEO and Grok do not, so a node configured 21:9 and then switched to
  // veo3 kept a value the dropdown no longer shows and the backend Zod rejects
  // at run time. Snap to the new provider's own default.
  useEffect(() => {
    const opts = gvpAspectRatioOptions(currentProvider)
    if (data.aspectRatio && !opts.some((o) => o.value === data.aspectRatio)) {
      // A ratio the pro run renders as another (HappyWan Prime's UHD → 16:9) moves
      // to that one; else prefer the provider's documented default, then its first
      // offered ratio, so the snap can never write another unsupported value.
      const preferred = gvpAspectRatioRunsAs(currentProvider, data.aspectRatio) ?? defaultVideoAspectRatio(currentProvider)
      const next = opts.some((o) => o.value === preferred) ? preferred : opts[0]?.value
      if (next) onUpdate({ aspectRatio: next })
    }
  }, [currentProvider]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fail-safe (CLAUDE.md pitfall 5 pattern): the preroll smart-cut modes need
  // the LAST-FRAME transport — under a KEYFRAME overlap anchor the engine gates
  // them off and warns. Snap a stale preroll value back to legacy so the panel
  // never shows a mode the run won't actually use.
  const keyframeAnchored = data.overlapAnchor === true && (data.overlapAnchorMode ?? "keyframe") === "keyframe"
  useEffect(() => {
    if ((keyframeAnchored || keyframesActive) && (data.smartCutMode === "preroll-keep-prev" || data.smartCutMode === "preroll-keep-next")) {
      onUpdate({ smartCutMode: "legacy-8x8" })
    }
  }, [keyframeAnchored, keyframesActive]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fail-safe (CLAUDE.md pitfall 5 pattern): hiding the option only protects a
  // node configured AFTER the end frame was wired. One already set to
  // "reference" keeps that value when the edge is drawn, and the dropdown no
  // longer shows it — the classic "value persists while the option hides, then
  // the backend rejects it" trap. Snap back to the engine default instead.
  useEffect(() => {
    if (hasWiredEndFrame && data.anchorMode === "reference") {
      onUpdate({ anchorMode: "auto" })
    }
  }, [hasWiredEndFrame]) // eslint-disable-line react-hooks/exhaustive-deps

  // The same snap on a switch to a model that takes no reference images: its
  // menu has no "reference" (and the run would send it as Auto anyway).
  useEffect(() => {
    if (data.anchorMode === "reference" && !gvpAnchorChoicesFor(currentProvider).includes("reference")) {
      onUpdate({ anchorMode: "auto" })
    }
  }, [currentProvider]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video"
        note={<RetiredModelNote data={data} field="provider" value={currentProvider} onUpdate={onUpdate} />}>
        <Select
          value={currentProvider}
          // A pick (the running model again included) forgets the retired model the node was saved on.
          onValueChange={(v) => onUpdate(withPickedChoice(data, "provider", { provider: v as GenerateVideoProNodeData["provider"] }))}
          onRepick={repickForgets(data, "provider", onUpdate)}
        >
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredGvpProviders.map((m) => (
              <SelectItem key={m.value} value={m.value}>{localizeOption(m.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <ModelDescriptionHint modelId={currentProvider} />

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="generate-video-pro" currentPrompt={data.prompt || ""} provider={currentProvider} duration={duration} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        <PromptEditor
          rows={3}
          value={data.prompt || ""}
          onChange={(v) => onUpdate({ prompt: v })}
          placeholder={t("vidcfg.phDescribeVideoWant")}
          nodeRefs={nodeRefs}
          refMap={refMap}
          snippets={promptSnippets}
        />
        <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptChars(currentProvider)} modelLabel={currentProvider} />
      </MappableField>

      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Textarea
          rows={2}
          value={data.negativePrompt || ""}
          onChange={(e) => onUpdate({ negativePrompt: e.target.value })}
          placeholder={t("vidcfg.phAvoidSuffix")}
        />
      </MappableField>

      <MappableField field="duration" label={t("field.durationSeconds")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={4}
            max={maxDuration}
            step={1}
            value={duration}
            onChange={(e) => onUpdate({ duration: parseInt(e.target.value, 10) })}
            className="flex-1 h-1.5 rounded-lg cursor-pointer accent-[#ff0073]"
            aria-label={t("field.durationSeconds")}
          />
          {/* Commits on blur / Enter. Clamping per keystroke made any two-digit
              length untypeable: "12" starts as "1", which snapped to 4 before
              the "2" could land (reported 2026-09-16). */}
          <ClampedNumberInput
            min={4}
            max={maxDuration}
            step={1}
            value={duration}
            onCommit={(n) => {
              if (n !== undefined) onUpdate({ duration: n })
            }}
            className="w-16 h-7 text-xs shrink-0"
          />
        </div>
        <p className="text-[11px] text-muted-foreground px-1">
          {maxSegmentSecFor(currentProvider) > 0
            ? t("vidcfg.aboveNSecondsSplit", { n: maxSegmentSecFor(currentProvider) })
            : t("vidcfg.longerRequestsSplit")}
        </p>
      </MappableField>

      <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <AspectRatioSelector
          options={aspectOptions}
          value={data.aspectRatio || defaultVideoAspectRatio(currentProvider)}
          onValueChange={(v) => onUpdate({ aspectRatio: v })}
        />
      </MappableField>

      {resolutionOptions && resolutionOptions.length > 0 && (
        <div>
          <Label className="text-xs">{t("field.resolution")}</Label>
          <Select
            // A node that stores none runs at 720p, or at the size its model renders for it.
            value={gvpShownResolution(currentProvider, data.resolution || "720p") ?? resolutionOptions[0].value}
            onValueChange={(v) => onUpdate({ resolution: v })}
          >
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {resolutionOptions.map((o) => (
                <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-generateAudio"
          checked={data.generateAudio ?? true}
          onChange={(e) => onUpdate({ generateAudio: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-generateAudio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
      </div>

      {(data.generateAudio ?? true) && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="gvp-noBackgroundMusic"
            checked={data.noBackgroundMusic ?? false}
            onChange={(e) => onUpdate({ noBackgroundMusic: e.target.checked })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="gvp-noBackgroundMusic" className="text-xs">{t("vidcfg.noBackgroundMusic")}</label>
        </div>
      )}

      {/* Render method — how the segments are produced: the classic extend
          chain (each segment continues the previous one's tail) or keyframes
          (each scene is rendered from its own generated start/end frames, so
          scenes are independent and can be re-rendered one at a time).
          "extend" is written EXPLICITLY rather than cleared to undefined —
          `updateNodeData` merges by spread and never deletes keys, and the
          payload builder only puts the field on the wire when it is exactly
          "keyframes" (same pattern as the Planner style select above). */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gvp-render-method">{t("vidcfg.renderMethod")}</Label>
        <Select
          value={canExtend ? (data.renderMethod ?? "extend") : "keyframes"}
          disabled={!canExtend}
          onValueChange={(v) => onUpdate({ renderMethod: v === "keyframes" ? "keyframes" : "extend" })}
        >
          <SelectTrigger id="gvp-render-method" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="extend">{t("vidcfg.renderExtend")}</SelectItem>
            <SelectItem value="keyframes">{t("vidcfg.renderKeyframes")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {canExtend
            ? t("vidcfg.renderKeyframesNote")
            : t("vidcfg.renderKeyframesForced", { model: catalogModelLabel(currentProvider) })}
        </p>
      </div>

      {/* Anchor frames — how much each shot is pinned to pre-generated stills.
          Keyframes-only: the extend chain conditions on the previous segment's
          video tail and has no anchors to choose. Stored in the node's own
          product vocabulary and translated to the engine's chain mode by the
          shared `resolveGvpAnchorWire`, so the canvas Run path and a workflow
          run cannot disagree about what was picked. */}
      {keyframesActive && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="gvp-anchor-mode">{t("vidcfg.anchorFrames")}</Label>
          <Select
            value={data.anchorMode ?? "auto"}
            onValueChange={(v) => onUpdate({ anchorMode: v as NonNullable<GenerateVideoProNodeData["anchorMode"]> })}
          >
            <SelectTrigger id="gvp-anchor-mode" className="h-9 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {anchorChoices.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {GVP_ANCHOR_MODE_LABELS()[choice]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            {GVP_ANCHOR_MODE_HINTS()[data.anchorMode ?? "auto"]}
            {hasWiredEndFrame
              ? `${t("common.fragmentGap")}${t("vidcfg.anchorReferenceUnavailable")}`
              : ""}
          </p>
        </div>
      )}

      {/* Planner model — the LLM that splits the script into segment prompts. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gvp-planner-model">{t("vidcfg.plannerModel")}</Label>
        {/* Placeholder MUST name the model the ENGINE actually defaults to when
            plannerModel is unset — that default lives engine-side, not here
            (nothing on this path sends it). When the engine default changes,
            flip this string and the doc in the same PR, not before. */}
        <Select value={data.plannerModel ?? "claude-opus-4.7"} onValueChange={(v) => onUpdate({ plannerModel: v })}>
          <SelectTrigger id="gvp-planner-model" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {pickableLlmModels(data.plannerModel ?? "claude-opus-4.7").map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {llmModelShownName(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.splitsScript")}
        </p>
      </div>

      {/* Planner style — A/B lever: faithful split (source timing kept,
          rebased per segment) vs condensed rewrite (cast sheet +
          timestamp-free beats). Auto picks by input shape. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gvp-planner-mode">{t("vidcfg.plannerStyle")}</Label>
        <Select value={data.plannerMode ?? "auto"} onValueChange={(v) => onUpdate({ plannerMode: v as "auto" | "fidelity" | "condense" | "anchored" | "hybrid" | "hybrid-plus" | "hybrid-max" })}>
          <SelectTrigger id="gvp-planner-mode" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("vidcfg.splitAuto")}</SelectItem>
            <SelectItem value="fidelity">{t("vidcfg.splitFidelity")}</SelectItem>
            <SelectItem value="condense">{t("vidcfg.splitCondense")}</SelectItem>
            <SelectItem value="anchored">{t("vidcfg.splitAnchored")}</SelectItem>
            <SelectItem value="hybrid">{t("vidcfg.splitHybrid")}</SelectItem>
            <SelectItem value="hybrid-plus">{t("vidcfg.splitHybridPlus")}</SelectItem>
            <SelectItem value="hybrid-max">{t("vidcfg.splitHybridMax")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.plannerStyleHint")}
        </p>
        {(data.plannerMode === "hybrid-plus" || data.plannerMode === "hybrid-max") && !keyframesActive && !data.rollingRefs && (
          <p className="text-[11px] font-medium text-amber-500">
            {t("vidcfg.hybridNeedsRollingRefs", { mode: data.plannerMode === "hybrid-max" ? t("vidcfg.hybridMaxName") : t("vidcfg.hybridPlusName") })}
          </p>
        )}
      </div>

      {!keyframesActive && (<>
      {/* Context tail — continuation-reference length per join (A/B lever:
          longer = more boundary-motion context for slow moves/tempo, small
          per-join surcharge at the ref rate). */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gvp-context-tail">{t("vidcfg.continuationContext")}</Label>
        <Select value={String(data.contextTailSec ?? 2)} onValueChange={(v) => onUpdate({ contextTailSec: Number(v) })}>
          <SelectTrigger id="gvp-context-tail" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: 14 }, (_, i) => i + 2).map((s) => (
              <SelectItem key={s} value={String(s)}>
                {s}s{s === 2 ? t("vidcfg.suffixDefault") : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.contextTailHint")}
        </p>
        {(data.contextTailSec ?? 2) > 5 && (
          <p className="text-[11px] font-medium text-amber-500">
            {t("vidcfg.contextTailHighWarning")}
          </p>
        )}
      </div>

      </>)}

      {/* AUTO-CAST — analysis-supplied per-slot frames as identity refs. */}
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-autoCast"
          checked={data.autoCastFromAnalysis ?? false}
          onChange={(e) => onUpdate({ autoCastFromAnalysis: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-autoCast" className="text-xs">
          {t("vidcfg.autoCastFromAnalysis")}
        </label>
      </div>

      {!keyframesActive && (<>
      {/* ROLLING REFS — continuity v4: re-anchor returning entities with
          their last-seen moment (memory clip/frame refs, role-assigned). */}
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-rollingRefs"
          checked={data.rollingRefs ?? false}
          onChange={(e) => onUpdate({ rollingRefs: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-rollingRefs" className="text-xs">
          {t("vidcfg.rollingReferences")}
        </label>
      </div>

      </>)}

      {!keyframesActive && !naturalSegments && (<>
      {/* WORD CUT — boundaries respect the soundtrack: +1s overshoot per
          segment, lossless end-trim at the nearest inter-word gap so tails
          never end mid-sung-word. */}
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-wordCut"
          checked={data.wordCut ?? false}
          onChange={(e) => onUpdate({ wordCut: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-wordCut" className="text-xs">
          {t("vidcfg.cleanWordCut")}
        </label>
      </div>

      </>)}

      {/* SHOT TIMESTAMPS — A/B lever: inject segment-local time ranges into
          the beats for the condense/hybrid planner styles (they are
          timestamp-free by default). Fidelity/Anchored keep the script's own
          timestamps either way. */}
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-shotTimestamps"
          checked={data.shotTimestamps ?? false}
          onChange={(e) => onUpdate({ shotTimestamps: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-shotTimestamps" className="text-xs">
          {t("vidcfg.shotTimestamps")}
        </label>
      </div>

      <VideoProSegmentPicker
        value={data.segmentMode ?? (data.preferredSegmentSec !== undefined || data.segmentDurations?.length ? undefined : "max")}
        onChange={(segmentMode) => onUpdate({segmentMode,preferredSegmentSec:undefined,segmentDurations:undefined,sourceSegmentDurations:undefined})}
      />
      {data.preferredSegmentSec !== undefined && (
      <div className="flex items-center gap-2 px-1">
        <label htmlFor="gvp-preferredSegmentSec" className="text-xs shrink-0">
          {t("vidcfg.preferredSegmentLength")}
        </label>
        <ClampedNumberInput
          id="gvp-preferredSegmentSec"
          min={4}
          max={15}
          step={1}
          allowEmpty
          placeholder={t("vidcfg.phAutoLower")}
          value={data.preferredSegmentSec}
          onCommit={(n) => onUpdate({ segmentMode: undefined, preferredSegmentSec: n })}
          className="h-7 w-20 text-xs"
        />
        <span className="text-[11px] text-muted-foreground">
          {t("vidcfg.preferredSegmentHint")}
        </span>
      </div>
      )}

      {audioTailAvailable && (<>
      {/* AUDIO TAIL — A/B lever: ~8s of the soundtrack-so-far rides every
          continuation as an audio reference (more music context than the
          2-5s video tail; guards sound drift). */}
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-audioTail"
          checked={data.audioTail ?? false}
          onChange={(e) => onUpdate({ audioTail: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-audioTail" className="text-xs">
          {t("vidcfg.audioContextTail")}
        </label>
      </div>

      </>)}

      {!keyframesActive && !naturalSegments && (<>
      {/* OVERLAP ANCHOR — continuity A/B: anchor each continuation on the
          previous segment's last KEYFRAME (re-enact warm-up) or its very
          LAST frame; the stitch handles either behavior (mode probe). */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gvp-overlap-anchor">{t("vidcfg.overlapAnchor")}</Label>
        <Select
          value={data.overlapAnchor ? (data.overlapAnchorMode ?? "keyframe") : "off"}
          onValueChange={(v) => onUpdate(v === "off"
            ? { overlapAnchor: false }
            : { overlapAnchor: true, overlapAnchorMode: v as "keyframe" | "last-frame" })}
        >
          <SelectTrigger id="gvp-overlap-anchor" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="off">{t("audiocfg.off")}</SelectItem>
            <SelectItem value="keyframe">{t("vidcfg.overlapKeyframe")}</SelectItem>
            <SelectItem value="last-frame">{t("vidcfg.overlapLastFrame")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.overlapAnchorHint")}
        </p>
      </div>

      </>)}

      {bestPairAvailable && (<>
      {/* SMART CUT — last-frame-overlap stitch A/B: the model can begin a
          continuation up to ~24 frames early and re-enact the previous tail;
          the pre-roll modes detect that replay and cut cleanly. Legacy = the
          current 8×8 smart cut (unchanged). */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gvp-smart-cut">{t("vidcfg.smartCut")}</Label>
        <Select
          value={keyframesActive ? "legacy-8x8" : data.smartCutMode ?? "legacy-8x8"}
          onValueChange={(v) => onUpdate({ smartCutMode: v as "legacy-8x8" | "preroll-keep-prev" | "preroll-keep-next" })}
        >
          <SelectTrigger id="gvp-smart-cut" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="legacy-8x8">{t("vidcfg.cutBestPair")}</SelectItem>
            <SelectItem value="preroll-keep-next" disabled={keyframeAnchored || keyframesActive}>{t("vidcfg.cutPrerollKeepNext")}</SelectItem>
            <SelectItem value="preroll-keep-prev" disabled={keyframeAnchored || keyframesActive}>{t("vidcfg.cutPrerollKeepPrev")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {keyframesActive
            ? t("vidcfg.smartCutContinuousKeyframes")
            : keyframeAnchored
            ? t("vidcfg.smartCutKeyframeNote")
            : t("vidcfg.smartCutLastFrameNote")}
        </p>
      </div>

      {/* BEST-PAIR SEARCH WINDOWS — how far back / forward the PSNR matcher
          looks for the boundary twin. Only the best-pair mode uses them (the
          pre-roll modes run their own diagonal search), so they're hidden
          under a pre-roll selection. Blank = the engine's 8/8 default. */}
      {(keyframesActive || (data.smartCutMode ?? "legacy-8x8") === "legacy-8x8") && (
        <div className="flex flex-col gap-1.5">
          <Label>{t("vidcfg.bestPairSearchWindow")}</Label>
          <div className="flex items-center gap-2">
            <div className="flex flex-1 flex-col gap-1">
              <Label htmlFor="gvp-smartCutFramesPrev" className="text-[11px] font-normal text-muted-foreground">
                {t("vidcfg.fromPreviousEnd")}
              </Label>
              <ClampedNumberInput
                id="gvp-smartCutFramesPrev"
                min={SMART_CUT_WINDOW_MIN}
                max={SMART_CUT_WINDOW_MAX}
                step={1}
                allowEmpty
                placeholder={String(SMART_CUT_WINDOW_DEFAULT)}
                value={data.smartCutFramesPrev}
                onCommit={(n) => onUpdate({ smartCutFramesPrev: n === undefined ? undefined : clampSmartCutWindow(n) })}
                className="h-9 text-sm"
              />
            </div>
            <div className="flex flex-1 flex-col gap-1">
              <Label htmlFor="gvp-smartCutFramesNext" className="text-[11px] font-normal text-muted-foreground">
                {t("vidcfg.fromNextStart")}
              </Label>
              <ClampedNumberInput
                id="gvp-smartCutFramesNext"
                min={SMART_CUT_WINDOW_MIN}
                max={SMART_CUT_WINDOW_MAX}
                step={1}
                allowEmpty
                placeholder={String(SMART_CUT_WINDOW_DEFAULT)}
                value={data.smartCutFramesNext}
                onCommit={(n) => onUpdate({ smartCutFramesNext: n === undefined ? undefined : clampSmartCutWindow(n) })}
                className="h-9 text-sm"
              />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t("vidcfg.bestPairWindowHint", { default: SMART_CUT_WINDOW_DEFAULT, max: SMART_CUT_WINDOW_MAX })}
          </p>
        </div>
      )}

      {/* SMART-CUT AUDIO — only meaningful under a pre-roll mode. */}
      {!keyframesActive && (data.smartCutMode === "preroll-keep-prev" || data.smartCutMode === "preroll-keep-next") && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="gvp-smartCutAudio"
            checked={data.smartCutAudio ?? false}
            onChange={(e) => onUpdate({ smartCutAudio: e.target.checked })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="gvp-smartCutAudio" className="text-xs">
            {t("vidcfg.audioAssistedCut")}
          </label>
        </div>
      )}

      </>)}

      {/* PLAN ONLY — cheap plan iteration without video generation. */}
      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="gvp-planOnly"
          checked={data.planOnly ?? false}
          onChange={(e) => onUpdate({ planOnly: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="gvp-planOnly" className="text-xs">
          {t("vidcfg.planOnlyLabel")}
        </label>
      </div>
    </div>
  )
}

export const GenerateVideoProConfig = memo(GenerateVideoProConfigImpl)

/**
 * Span-length cap fallback (seconds) when no node-registry descriptor is
 * available to read the real cap from. Mirrors the backend default
 * (`EDIT_VIDEO_PRO_MAX_SPAN` env var, `ee/billing/edit-video-pro-credits.ts`)
 * — same pattern as GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK above. This is
 * the SPAN LENGTH cap (spanEnd - spanStart), not an absolute bound on
 * spanEnd's value, so it is surfaced as validation-hint text only — never a
 * hard HTML `max` on the spanEnd field (spanStart can itself be large for a
 * long source video, which would make a flat max on spanEnd's absolute value
 * incorrectly reject valid spans).
 */
export const EDIT_VIDEO_PRO_MAX_SPAN_FALLBACK = 120

/**
 * Edit Video Pro — span-replace sibling of Generate Video Pro (see
 * EditVideoProNodeData). Deliberately has NO resolution/aspect controls —
 * both are source-derived by design (the replaced span inherits the source
 * clip's own dimensions). Provider select (EVP_PROVIDERS — the Seedance-only
 * pro subset), one prompt
 * field (no negative), the SpanRangeSlider synced with two numeric From/To
 * fields (the slider itself only renders once sourceDurationSec has been
 * probed — see edit-video-pro-node.tsx's onLoadedMetadata stamping), and the
 * audio toggle.
 */
function EditVideoProConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodeRefs, refMap }: ConfigProps<EditVideoProNodeData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const offeredEvpProviders = useOfferedModels(EVP_PROVIDERS, { nodeType: "edit-video-pro" }, data.provider || "seedance-2")
  const promptSnippets = useSnippetPool("video", "prompt")
  const currentProvider = data.provider || "seedance-2"
  const spanStart = Math.max(0, data.spanStart ?? 0)
  const spanEnd = data.spanEnd ?? spanStart + EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC
  const sourceDuration = data.sourceDurationSec

  // Fail-safe (Provider Enum Sync step 12b): same withdrawn-provider snap as
  // the gvp panel above — but against EVP's OWN Seedance-only list (gvp gained
  // minimax-h3 2026-08-02; EVP deliberately did not — no v2v mode, no -ref
  // pricing axis), so a gvp-only SKU pasted into an EVP node snaps back too.
  useEffect(() => {
    if (data.provider && !EVP_PROVIDERS.some((m) => m.value === data.provider)) {
      onUpdate({ provider: "seedance-2" })
    }
  }, [data.provider]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video">
        <Select
          value={currentProvider}
          onValueChange={(v) => onUpdate({ provider: v as EditVideoProNodeData["provider"] })}
        >
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredEvpProviders.map((m) => (
              <SelectItem key={m.value} value={m.value}>{localizeOption(m.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <ModelDescriptionHint modelId={currentProvider} />

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="edit-video-pro" currentPrompt={data.prompt || ""} provider={currentProvider} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        <PromptEditor
          rows={3}
          value={data.prompt || ""}
          onChange={(v) => onUpdate({ prompt: v })}
          placeholder={t("vidcfg.phDescribeReplaceSpan")}
          nodeRefs={nodeRefs}
          refMap={refMap}
          snippets={promptSnippets}
        />
        <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptChars(currentProvider)} modelLabel={currentProvider} />
      </MappableField>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs">{t("vidcfg.replaceSpan")}</Label>
        {sourceDuration === undefined ? (
          <p className="text-[11px] leading-snug text-muted-foreground">
            {t("vidcfg.connectVideoSlider")}
          </p>
        ) : (
          <SpanRangeSlider
            videoDuration={sourceDuration}
            spanStart={spanStart}
            spanEnd={spanEnd}
            onChange={({ spanStart: s, spanEnd: e }) => onUpdate({ spanStart: s, spanEnd: e })}
          />
        )}
        <div className="grid grid-cols-2 gap-2">
          <MappableField field="spanStart" label={t("vidcfg.fromS")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Input
              type="number"
              step={0.1}
              min={0}
              value={spanStart}
              onChange={(e) => {
                if (e.target.value === "") return
                const parsed = parseFloat(e.target.value)
                if (Number.isNaN(parsed)) return
                onUpdate({ spanStart: Math.max(0, parsed) })
              }}
            />
          </MappableField>
          <MappableField field="spanEnd" label={t("vidcfg.toS")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Input
              type="number"
              step={0.1}
              min={0}
              value={spanEnd}
              onChange={(e) => {
                if (e.target.value === "") return
                const parsed = parseFloat(e.target.value)
                if (Number.isNaN(parsed)) return
                onUpdate({ spanEnd: Math.max(0, parsed) })
              }}
            />
          </MappableField>
        </div>
        <p className="text-[11px] text-muted-foreground px-1">
          {t("vidcfg.replaceSpanHint", { max: EDIT_VIDEO_PRO_MAX_SPAN_FALLBACK })}
        </p>
      </div>

      <div className="flex items-center gap-2 px-1">
        <input
          type="checkbox"
          id="evp-generateAudio"
          checked={data.generateAudio ?? true}
          onChange={(e) => onUpdate({ generateAudio: e.target.checked })}
          className="rounded border-muted-foreground/40"
        />
        <label htmlFor="evp-generateAudio" className="text-xs">{t("vidcfg.generateAudioDefaultOn")}</label>
      </div>
    </div>
  )
}

export const EditVideoProConfig = memo(EditVideoProConfigImpl)

/** What each catalog Extend Video provider says it does — one per provider, so a new one names its own. */
const CATALOG_EXTEND_DESCRIPTION: Readonly<Record<CatalogExtendProvider, MessageKey>> = {
  "seedance-2-5-extend": "vidcfg.descSeedanceExtend",
  "seedance-2-5-flash-extend": "vidcfg.descSeedanceExtend",
  "seedance-2-6-flash-extend": "vidcfg.descSeedanceExtend",
  "seedance-2-0-extend": "vidcfg.descSeedanceExtend",
  "kling-4-extend": "vidcfg.descKlingExtend",
  "gemini-omni-flash-1-2-extend": "vidcfg.descGeminiOmniExtend",
  "happywan-extend": "vidcfg.descHappyWanExtend",
  "happywan-prime-extend": "vidcfg.descHappyWanExtend",
  "muse-video-2-extend": "vidcfg.descMuseExtend",
  "pixverse-v6-extend": "vidcfg.descPixverseExtend",
}

export function ExtendVideoConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<ExtendVideoData> & { nodeId?: string }) {
  // Extending video is not on free credits: the models stay listed, locked, with why.
  const freeVideoLimits = useFreeVideoLimits()
  const offeredExtendModels = useOfferedModels(EXTEND_VIDEO_MODELS, { nodeType: "extend-video" }, data.provider || EXTEND_VIDEO_DEFAULT_PROVIDER)
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const promptSnippets = useSnippetPool("video", "prompt")
  // Prompt-only toggle: this panel renders no negative editor (the old preview
  // surfaced the negative for reference only). Provider-less path.
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    // No extend provider takes a native negative → the helper folds it into the
    // prompt as `Avoid: …` (matches the /v1/extend-video route + payload-builder).
    videoProvider: data.provider || EXTEND_VIDEO_DEFAULT_PROVIDER,
  })
  // The catalog extend providers continue ANY video, one per model: Seedance
  // 2.5, Seedance 2.0 and Kling 4 (from the source's tail) and PixVerse V6
  // (natively). The sound switch is Seedance's and PixVerse V6's (Kling 4.0's
  // sound is always on).
  const catalogProvider: CatalogExtendProvider | null = isCatalogExtendProvider(data.provider) ? data.provider : null
  const isCatalogExtend = catalogProvider !== null
  const hasSoundSwitch = extendHasSoundSwitch(data.provider)
  // Levers are catalog-driven, per model (single source of truth shared with
  // the backend route/worker): Seedance 2.5 adds 4–30 s, Seedance 2.0 4–15 s,
  // Kling 4 3–30 s, PixVerse V6 1–15 s, each at its own resolutions.
  const catalogEntry = catalogProvider ? MODEL_CATALOG[catalogProvider] : undefined
  const catalogDurations = catalogEntry?.durations ?? []
  // Seedance 2.5 Extend renders 4K only for a source that is already 4K
  // (decided 2026-11-25): with the source's size known and under 4K, 4K is not
  // offered (a source of unknown size is left to the server's check).
  const extendSourceFrame = isSeedanceExtendPricedBySecondsSent(catalogProvider) && nodeId
    ? geminiOmniExtendEstimateSource({ id: nodeId }, (nodes ?? []) as never, (edges ?? []) as never, new Set()).frame
    : undefined
  const extendSourceWidth = extendSourceFrame?.width
  const extendSourceHeight = extendSourceFrame?.height
  const catalogResolutions = catalogProvider ? seedanceExtendOfferedResolutions(catalogProvider, extendSourceFrame) : []
  // A 4K set before the source was known to be smaller is cleared, as a
  // resolution the model does not render is (the fail-safe below).
  useEffect(() => {
    if (data.resolution !== undefined && catalogProvider && !catalogResolutions.includes(data.resolution)
      && (MODEL_CATALOG[catalogProvider]?.resolutions ?? []).includes(data.resolution)) {
      onUpdate({ resolution: undefined })
    }
  }, [catalogProvider, extendSourceWidth, extendSourceHeight]) // eslint-disable-line react-hooks/exhaustive-deps
  // The length the run is priced and sent at: the stored seconds in the
  // model's window, else its catalog default.
  const catalogDuration = catalogProvider ? pricedOutputDurationSec(catalogProvider, data.duration) : 0
  // The sound the run is priced with where it is priced (PixVerse V6's
  // `:audio` rows): on until it is turned off.
  const catalogSound = data.generateAudio !== false
  // Seedance 2.5 is charged per second sent and added: each resolution's
  // two-second row × the run's units, read off the canvas as the node's pill
  // and the Run button read them (`extendVideoPricingUnits`; the whole 10 s
  // window while the source's length is not known). Every other catalog
  // model (Seedance 2.0, Kling 4, PixVerse V6): its row for the length,
  // resolution and (PixVerse V6) sound.
  const sentPriced = isSeedanceExtendPricedBySecondsSent(catalogProvider)
  const sentUnits = sentPriced
    ? extendVideoPricingUnits({ id: nodeId ?? "", type: "extend-video", position: { x: 0, y: 0 }, data } as unknown as WorkflowNode, nodes, edges ?? [])
    : 1
  // Gemini Omni Flash 1.2 Extend (decided 2026-11-17): each resolution's
  // whole-run quote on the source the canvas knows (the whole 10 s window
  // when it does not), the id the node's pill and the Run button price.
  // A tier above the source's is priced (and runs) at the source's.
  const geminiSource = isGeminiOmniExtendProvider(catalogProvider) && nodeId
    ? geminiOmniExtendEstimateSource({ id: nodeId }, (nodes ?? []) as never, (edges ?? []) as never, new Set())
    : {}
  const geminiSourceSec = geminiSource.sourcePictureSec
  // The source's size caps the tier each resolution is priced at, so the
  // prices are fetched again when it changes (a 720p clip swapped for a
  // 1080p one of the same length).
  const geminiSourceWidth = geminiSource.frame?.width
  const geminiSourceHeight = geminiSource.frame?.height
  const catalogPriceIds = (r: string): { rateId: string; quoteId: string | undefined } => {
    if (isGeminiOmniExtendProvider(catalogProvider)) {
      return { rateId: geminiOmniExtendQuoteCreditId({ sourcePictureSec: geminiSourceSec, duration: catalogDuration, resolution: geminiOmniExtendResolution(r, geminiSource.frame) }), quoteId: undefined }
    }
    if (sentPriced) {
      const rateId = seedanceExtendRateCreditId(r, catalogProvider)
      return { rateId, quoteId: unitQuoteIdFor(rateId, sentUnits) }
    }
    return { rateId: catalogProvider ? catalogExtendCreditId(catalogProvider, catalogDuration, r, catalogSound) : "", quoteId: undefined }
  }

  // Grok extends only its own clips, by the upstream task: its one lever is
  // the seconds it adds (6 or 10); the resolution is its SOURCE's, never a
  // choice. Each length is labelled with its price at the wired source's
  // resolution when the wiring says for sure (a Grok Imagine node set to
  // 480p), else at the dearer 720p row — the rule every estimate reads.
  const isGrok = isGrokExtendProvider(data.provider)
  const grokDurations = isGrok ? MODEL_CATALOG[GROK_EXTEND_PROVIDER]?.durations ?? [] : []
  const grokDuration = isGrok ? grokExtendSeconds(data.duration) : 0
  const grokSourceResolution = grokExtendWiredSourceResolution(nodeId, nodes ?? [], edges)
  useEffect(() => {
    if (!isGrok) return
    prefetchModelCredits(grokDurations.map((s) => grokExtendCreditId(s, grokSourceResolution)))
  }, [isGrok, grokSourceResolution]) // eslint-disable-line react-hooks/exhaustive-deps

  // Credit labels name each resolution's price for the run chosen — re-prefetch when any of it changes.
  useEffect(() => {
    if (!catalogProvider) return
    prefetchModelCredits(catalogResolutions.flatMap((r) => {
      const { rateId, quoteId } = catalogPriceIds(r)
      return quoteId ? [rateId, quoteId] : [rateId]
    }))
  }, [catalogProvider, catalogDuration, catalogSound, sentUnits, geminiSourceSec, geminiSourceWidth, geminiSourceHeight]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fail-safe (Provider Enum Sync step 12b): when the provider changes, snap
  // a stale length into the new provider's window (a catalog model's lengths;
  // LTX's 1–20 s) and handle the levers the provider lacks: a resolution it
  // does not render is cleared (the 720p a run with none is priced at) — on
  // PixVerse V6 snapped to the quality its run is priced at instead
  // (`pixverseExtendQuality`: 480p → 540p), the one a quick-strip switch or a
  // workflow written elsewhere runs at too; the sound switch is cleared off
  // Seedance and PixVerse V6, and both off a provider with no catalog levers —
  // the dropdowns hide but the stale values would still be forwarded, and the
  // route refuses a length or resolution the provider does not offer.
  useEffect(() => {
    const patch: Partial<ExtendVideoData> = {}
    if (catalogProvider) {
      const entry = MODEL_CATALOG[catalogProvider]
      if (data.duration !== undefined) {
        const snapped = snapToNearestDuration(data.duration, entry?.durations)
        if (snapped !== data.duration) patch.duration = snapped
      }
      if (data.resolution !== undefined && entry?.resolutions && !entry.resolutions.includes(data.resolution)) {
        patch.resolution = isPixverseExtendProvider(catalogProvider) ? pixverseExtendQuality(data.resolution) : undefined
      }
      if (!hasSoundSwitch && data.generateAudio !== undefined) patch.generateAudio = undefined
    } else if (isGrokExtendProvider(data.provider)) {
      // Grok: a stale length snaps to the nearer of 6 and 10 (the one its run
      // adds and is priced at); it has no resolution or sound lever.
      if (data.duration !== undefined) {
        const snapped = grokExtendSeconds(data.duration)
        if (snapped !== data.duration) patch.duration = snapped
      }
      if (data.resolution !== undefined || data.generateAudio !== undefined) {
        patch.resolution = undefined
        patch.generateAudio = undefined
      }
    } else {
      if (data.resolution !== undefined || data.generateAudio !== undefined) {
        patch.resolution = undefined
        patch.generateAudio = undefined
      }
      if (data.provider === "ltx-2.3-pro" && data.duration !== undefined) {
        const ltxSeconds = ltxExtendDurationSec(data.duration)
        if (ltxSeconds !== data.duration) patch.duration = ltxSeconds
      }
    }
    if (Object.keys(patch).length > 0) onUpdate(patch)
  }, [data.provider]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video">
        <Select
          value={data.provider || EXTEND_VIDEO_DEFAULT_PROVIDER}
          // A pick (the running model again included) forgets the retired model the node was saved on.
          onValueChange={(v) => onUpdate(withPickedChoice(data, "provider", { provider: v as ExtendVideoData["provider"] }))}
          onRepick={repickForgets(data, "provider", onUpdate)}
        >
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredExtendModels.map((m) => (
              <LockableSelectItem key={m.value} value={m.value} locked={lockedVideoModel(freeVideoLimits, m.value, EXTEND_VIDEO_ROW_LOCK)}>{localizeOption(m.label)}</LockableSelectItem>
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      {/* Beside the field, not in its `note`: a run of this node takes no model from a source (NODE_MAPPABLE_FIELDS), so what the note says is what runs. */}
      <RetiredModelNote data={data} field="provider" value={data.provider || EXTEND_VIDEO_DEFAULT_PROVIDER} onUpdate={onUpdate} />
      {/* A node saved on VEO Extend's retired tier (fast, quality) runs on Lite: said while it is on VEO Extend, until closed (no tier to pick). */}
      <RetiredModelNote data={data} field="model" value={data.provider === "veo-extend" ? (data as Record<string, unknown>).model : undefined} onUpdate={onUpdate} />

      <MappableField field="prompt" label={isCatalogExtend || isGrok ? t("vidcfg.whatHappensNext") : t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
        <PromptHelperButton nodeType="extend-video" currentPrompt={data.prompt || ""} provider={data.provider} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              value={data.prompt || ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={isCatalogExtend || isGrok ? t("vidcfg.phWhatHappensNext") : t("vidcfg.phDescribeContinue")}
              rows={3}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptChars(data.provider || EXTEND_VIDEO_DEFAULT_PROVIDER)} modelLabel={data.provider || EXTEND_VIDEO_DEFAULT_PROVIDER} />
          </>
        )}
      </MappableField>


      {/* VEO Extend has one tier, Lite (a node saved on the retired `fast` / `quality` runs as Lite): no tier menu. */}
      {data.provider === "veo-extend" && (
        <div>
          <Label className="text-xs">{t("field.seedOptional")}</Label>
          <Input
            type="number"
            min={10000}
            max={99999}
            placeholder="10000–99999"
            value={(data.seeds as number | undefined) ?? ""}
            onChange={(e) => onUpdate({ seeds: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
          />
          <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.sameSeedSimilar")}</p>
        </div>
      )}

      {data.provider === "runway-extend" && (
        <div>
          <Label className="text-xs">{t("field.quality")}</Label>
          <Select
            value={data.quality || "720p"}
            onValueChange={(v) => onUpdate({ quality: v as "720p" | "1080p" })}
          >
            <SelectTrigger aria-label={t("field.quality")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="720p">720p</SelectItem>
              <SelectItem value="1080p">1080p</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {data.provider === "ltx-2.3-pro" && (
        <>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">{t("vidcfg.extendMode")}</Label>
            <RadioGroup
              value={data.extendMode || "end"}
              onValueChange={(v) => onUpdate({ extendMode: v as "start" | "end" })}
              className="flex gap-4"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="end" id="extend-mode-end" />
                <Label htmlFor="extend-mode-end" className="text-xs cursor-pointer">
                  {t("vidcfg.extendEnd")}
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="start" id="extend-mode-start" />
                <Label htmlFor="extend-mode-start" className="text-xs cursor-pointer">
                  {t("vidcfg.extendStart")}
                </Label>
              </div>
            </RadioGroup>
          </div>

          <MappableField field="duration" label={t("vidcfg.durationSecondsToAdd")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Input
              type="number"
              min={1}
              max={20}
              placeholder="1–20"
              value={data.duration ?? ""}
              onChange={(e) => onUpdate({ duration: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
          </MappableField>
        </>
      )}

      {catalogProvider && (
        <>
          <MappableField field="duration" label={t("vidcfg.secondsToAdd")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={String(catalogDuration)}
              onValueChange={(v) => onUpdate({ duration: parseInt(v, 10) })}
            >
              <SelectTrigger aria-label={t("vidcfg.secondsToAdd")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {catalogDurations.map((s) => (
                  <SelectItem key={s} value={String(s)}>{t("vidcfg.nSeconds", { n: s })}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>

          <div>
            <Label className="text-xs">{t("field.resolution")}</Label>
            <Select
              value={data.resolution || "720p"}
              onValueChange={(v) => onUpdate({ resolution: v as ExtendVideoData["resolution"] })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {catalogResolutions.map((r) => {
                  const credits = unitQuoteCredits(catalogPriceIds(r).rateId, sentUnits, getCachedCredits)
                  return (
                    <SelectItem key={r} value={r}>{credits != null ? t("vidcfg.resWithCredits", { res: r, credits: creditUnits(credits) }) : r}</SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.matchResSeam")}</p>
          </div>

          {hasSoundSwitch && (
            <div className="flex items-center gap-2 px-1">
              <input
                type="checkbox"
                id="extendGenerateAudio"
                checked={data.generateAudio !== false}
                onChange={(e) => onUpdate({ generateAudio: e.target.checked })}
                className="rounded border-muted-foreground/40"
              />
              <label htmlFor="extendGenerateAudio" className="text-xs">{t("vidcfg.generateAudio")}</label>
            </div>
          )}
        </>
      )}

      {isGrok && (
        <MappableField field="duration" label={t("vidcfg.secondsToAdd")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={String(grokDuration)}
            onValueChange={(v) => onUpdate({ duration: parseInt(v, 10) })}
          >
            <SelectTrigger aria-label={t("vidcfg.secondsToAdd")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {grokDurations.map((s) => {
                const credits = unitQuoteCredits(grokExtendCreditId(s, grokSourceResolution), 1, getCachedCredits)
                const label = t("vidcfg.nSeconds", { n: s })
                return (
                  <SelectItem key={s} value={String(s)}>{credits != null ? t("vidcfg.resWithCredits", { res: label, credits: creditUnits(credits) }) : label}</SelectItem>
                )
              })}
            </SelectContent>
          </Select>
        </MappableField>
      )}

      <p className="text-xs text-muted-foreground px-1">
        {t(catalogProvider ? CATALOG_EXTEND_DESCRIPTION[catalogProvider] : isGrok ? "vidcfg.descGrokExtend" : "vidcfg.descOtherExtend")}
      </p>

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}


export function SpeechToVideoConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, nodeId }: ConfigProps<SpeechToVideoData> & { nodeId?: string }) {
  const t = useT()
  const promptSnippets = useSnippetPool("video", "prompt")
  const negativeSnippets = useSnippetPool("video", "negative")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    negativeSnippets,
    // Speech-to-video always runs on `wan-s2v`, which takes negative_prompt
    // natively (backend kie/video.ts::speechToVideo sends it as a native param;
    // wan-s2v ∈ NATIVE_NEGATIVE_VIDEO_PROVIDERS) → routing is "native", no Avoid.
    videoProvider: "wan-s2v",
  })
  // The clip the node runs: its size, frames, frame rate and steps as the run
  // sends them and the price reads them, so a saved one outside the model's
  // range shows as the one it renders.
  const clip = speechToVideoRun({ resolution: data.resolution, numFrames: data.numFrames, fps: data.fps, inferenceSteps: data.inferenceSteps })
  // Each resolution at the length the node's frames and frame rate make.
  const resolutionCreditIds = SPEECH_TO_VIDEO_RESOLUTIONS.map((resolution) => speechToVideoRun({ resolution, numFrames: data.numFrames, fps: data.fps }).creditId)
  const resolutionCreditKey = resolutionCreditIds.join(",")
  useEffect(() => { prefetchModelCredits(resolutionCreditKey.split(",")) }, [resolutionCreditKey])
  const [showAdvanced, setShowAdvanced] = useState(false)
  // Reference images for the PromptEditor `@`-autocomplete (wired character /
  // image producers), matching the i2v / t2v sibling panels.
  const refImagesForAutocomplete = useMemo<RefImageItem[]>(
    () => [
      // Image refs (frame-excluded) first, then the independently-numbered
      // reference-VIDEO + reference-AUDIO items — full {image:N}/{video:N}/
      // {audio:N} parity with the inline/modal surface (usePromptEditorRefs).
      // The video/audio builders self-gate on referenceModalityForHandle, so
      // they yield [] for panels with no such handle wired (no-op there).
      ...toRefImageItems(buildVideoRefAutocomplete(sources)),
      ...buildVideoRefVideoAutocomplete(sources),
      ...buildVideoRefAudioAutocomplete(sources),
    ],
    [sources],
  )

  return (
    <div className="flex flex-col gap-3">
      {/* Resolution */}
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground">{t("field.resolution")}</Label>
        <Select
          value={clip.resolution}
          onValueChange={(v) => onUpdate({ resolution: v as "480p" | "580p" | "720p" })}
        >
          <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {SPEECH_TO_VIDEO_RESOLUTIONS.map((res, i) => {
              const credits = getCachedCredits(resolutionCreditIds[i]!)
              return (
                <SelectItem key={res} value={res}>{credits != null ? t("vidcfg.resWithCredits", { res, credits: creditUnits(credits) }) : res}</SelectItem>
              )
            })}
          </SelectContent>
        </Select>
      </div>

      {/* Prompt */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <Label className="text-xs text-muted-foreground">{t("node.prompt")}</Label>
          <span className="inline-flex items-center gap-0.5">
            <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
            <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
            <PromptHelperButton
              nodeType="speech-to-video"
              currentPrompt={data.prompt || ""}
              onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })}
            />
          </span>
        </div>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={80 / 16}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt || ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("vidcfg.phDescribeSpeakingScene")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptChars(data.provider as string | undefined)} modelLabel={(data.provider as string | undefined) || "wan-s2v"} />
          </>
        )}
      </div>

      {/* Unified injected-references list — surfaces wired character canonicals
          + @-mention variants. Hidden when nothing is wired. */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />

      {/* Negative Prompt */}
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt || ""} onInsert={(v) => onUpdate({ negativePrompt: v || undefined })} target="negative" media="video" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={60 / 16}
          />
        ) : (
          <>
            <Textarea
              value={data.negativePrompt || ""}
              onChange={(e) => onUpdate({ negativePrompt: e.target.value || undefined })}
              placeholder={t("vidcfg.phWhatToAvoid")}
              className="min-h-[60px] text-sm"
            />
            <PromptLengthCounter value={data.negativePrompt || ""} max={getMaxNegativePromptChars(data.provider as string | undefined)} modelLabel={(data.provider as string | undefined) || "wan-s2v"} noun={t("vidcfg.negativePrompt")} />
          </>
        )}
      </MappableField>

      {/* Advanced Settings */}
      <button
        type="button"
        className="text-xs text-muted-foreground hover:text-foreground transition-colors text-start"
        onClick={() => setShowAdvanced(!showAdvanced)}
      >
        {showAdvanced ? t("vidcfg.hideAdvancedSettings") : t("vidcfg.showAdvancedSettings")}
      </button>

      {showAdvanced && (
        <div className="flex flex-col gap-3 border-t pt-3 border-muted-foreground/10">
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">{t("field.seedOptional")}</Label>
            <ClampedNumberInput
              value={data.seed}
              onCommit={(n) => onUpdate({ seed: n })}
              allowEmpty
              placeholder={t("vidcfg.phRandom")}
              aria-label={t("field.seedOptional")}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">{t("vidcfg.numFrames")}</Label>
            {/* The model renders whole steps of frames: the number kept is the one it renders. */}
            <ClampedNumberInput
              value={data.numFrames == null ? undefined : clip.numFrames}
              onCommit={(n) => onUpdate({ numFrames: n })}
              allowEmpty
              placeholder={t("vidcfg.phDefault")}
              min={SPEECH_TO_VIDEO_FRAMES.min}
              max={SPEECH_TO_VIDEO_FRAMES.max}
              step={SPEECH_TO_VIDEO_FRAMES.step}
              snapToStep
              aria-label={t("vidcfg.numFrames")}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">{t("vidcfg.fps824")}</Label>
            <ClampedNumberInput
              value={data.fps == null ? undefined : clip.fps}
              onCommit={(n) => onUpdate({ fps: n })}
              allowEmpty
              placeholder={t("vidcfg.phDefault")}
              min={SPEECH_TO_VIDEO_FPS.min}
              max={SPEECH_TO_VIDEO_FPS.max}
              aria-label={t("vidcfg.fps824")}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">{t("vidcfg.inferenceSteps150")}</Label>
            <ClampedNumberInput
              value={clip.inferenceSteps}
              onCommit={(n) => onUpdate({ inferenceSteps: n })}
              allowEmpty
              placeholder={t("vidcfg.phDefault")}
              min={SPEECH_TO_VIDEO_STEPS.min}
              max={SPEECH_TO_VIDEO_STEPS.max}
              aria-label={t("vidcfg.inferenceSteps150")}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">{t("vidcfg.guidanceScale020")}</Label>
            <ClampedNumberInput
              step={0.1}
              value={data.guidanceScale}
              onCommit={(n) => onUpdate({ guidanceScale: n })}
              allowEmpty
              placeholder={t("vidcfg.phDefault")}
              min={0}
              max={20}
              aria-label={t("vidcfg.guidanceScale020")}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">{t("vidcfg.shift020")}</Label>
            <ClampedNumberInput
              step={0.1}
              value={data.shift}
              onCommit={(n) => onUpdate({ shift: n })}
              allowEmpty
              placeholder={t("vidcfg.phDefault")}
              min={0}
              max={20}
              aria-label={t("vidcfg.shift020")}
            />
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground px-1">
        {t("vidcfg.descSpeechToVideo")}
      </p>

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

export function FaceSwapConfig({ data, onUpdate, sources, edges, nodeId }: ConfigProps<FaceSwapData> & { nodeId?: string }) {
  const t = useT()
  useEffect(() => { prefetchModelCredits(["roop-face-swap"]) }, [])
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground px-1">
        {t("vidcfg.descFaceSwap1")}
        {t("vidcfg.descFaceSwap2")}
        {t("vidcfg.poweredByRoop", { credits: creditUnits(getCachedCredits("roop-face-swap") ?? 16), unit: creditUnitLabel(t("credits.unitShort")) })}
      </p>

      {/* Unified injected-references list — face-swap doesn't have a prompt to
          @-mention against, so this list only shows wired upstreams + character
          canonicals. Drag-reorder still useful when multiple face refs are wired. */}
      <InjectedReferenceList
        connectedReferences={toConnectedReferences(buildVideoRefAutocomplete(sources))}
        prompt=""
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
      />
      <SeedanceReferenceTip provider={data.provider} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// VideoRetakeConfig — "full settings" surface for the video-retake node.
// The canvas toolbar exposes the common levers (aspect / mode / versions);
// this panel surfaces the complete set: prompt, retake mode, start time +
// duration, aspect ratio, fps, and generate-audio toggle. Resolution is
// locked at 1080p for retake (LTX 2.3 Pro contract).
// ---------------------------------------------------------------------------
function VideoRetakeConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<VideoRetakeData> & { nodeId?: string }) {
  const t = useT()
  useEffect(() => { prefetchModelCredits(["ltx-2.3-pro"]) }, [])
  const promptSnippets = useSnippetPool("video", "prompt")
  // Prompt-only toggle (video-retake has no negative field). Provider-less.
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    // Video negative-routing prediction. video-retake exposes no negative field,
    // so this is a no-op today (routing stays null) — wired for consistency so a
    // future negative field gets truthful routing for free. ltx-2.3-pro has no
    // native negative → would fold into the prompt as `Avoid: …`.
    videoProvider: data.provider || "ltx-2.3-pro",
  })
  return (
    <div className="flex flex-col gap-3">
      <MappableField
        field="prompt"
        label={t("node.prompt")}
        sources={sources}
        fieldMappings={fieldMappings}
        onMapField={onMapField}
        labelAction={
          <span className="inline-flex items-center gap-0.5">
            <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
            <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="video" />
            <PromptHelperButton
              nodeType="video-retake"
              currentPrompt={data.prompt || ""}
              provider={data.provider}
              aspectRatio={data.aspectRatio}
              onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })}
            />
          </span>
        }
      >
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              value={data.prompt || ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("vidcfg.phDescribeChangeRange")}
              rows={3}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt || ""} max={getMaxVideoPromptChars(data.provider || "ltx-2.3-pro")} modelLabel={data.provider || "ltx-2.3-pro"} />
          </>
        )}
      </MappableField>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs">{t("vidcfg.retakeMode")}</Label>
        <RadioGroup
          value={data.retakeMode || "replace_audio_and_video"}
          onValueChange={(v) => onUpdate({ retakeMode: v as VideoRetakeData["retakeMode"] })}
          className="flex flex-col gap-1"
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem value="replace_audio_and_video" id="retake-mode-both" />
            <Label htmlFor="retake-mode-both" className="text-xs cursor-pointer">{t("vidcfg.replaceBoth")}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="replace_audio" id="retake-mode-audio" />
            <Label htmlFor="retake-mode-audio" className="text-xs cursor-pointer">{t("vidcfg.replaceAudioOnly")}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="replace_video" id="retake-mode-video" />
            <Label htmlFor="retake-mode-video" className="text-xs cursor-pointer">{t("vidcfg.replaceVideoOnly")}</Label>
          </div>
        </RadioGroup>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <MappableField field="retakeStartTime" label={t("vidcfg.startTimeS")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            type="number"
            step={0.1}
            min={0}
            value={data.retakeStartTime ?? 0}
            onChange={(e) => onUpdate({ retakeStartTime: parseFloat(e.target.value) || 0 })}
          />
        </MappableField>
        <MappableField field="retakeDuration" label={t("vidcfg.durationSMin2")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            type="number"
            step={0.1}
            min={2}
            value={data.retakeDuration ?? 2}
            onChange={(e) => onUpdate({ retakeDuration: Math.max(2, parseFloat(e.target.value) || 2) })}
          />
        </MappableField>
      </div>

      <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <AspectRatioSelector
          value={data.aspectRatio || "16:9"}
          onValueChange={(v) => onUpdate({ aspectRatio: v as VideoRetakeData["aspectRatio"] })}
          options={[
            { value: "16:9", label: "16:9" },
            { value: "9:16", label: "9:16" },
          ]}
        />
      </MappableField>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs">{t("field.resolution")}</Label>
        <Select value="1080p" disabled>
          <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="1080p">{t("vidcfg.res1080pLockedRetake")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <MappableField field="fps" label={t("field.fps")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select
          value={String(data.fps ?? 25)}
          onValueChange={(v) => onUpdate({ fps: parseInt(v, 10) as VideoRetakeData["fps"] })}
        >
          <SelectTrigger aria-label={t("field.fps")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="24">24</SelectItem>
            <SelectItem value="25">25</SelectItem>
            <SelectItem value="48">48</SelectItem>
            <SelectItem value="50">50</SelectItem>
          </SelectContent>
        </Select>
      </MappableField>

      <div className="flex items-center gap-2">
        <Checkbox
          id="retake-gen-audio"
          checked={data.generateAudio ?? true}
          onCheckedChange={(v) => onUpdate({ generateAudio: !!v })}
        />
        <Label htmlFor="retake-gen-audio" className="text-xs cursor-pointer">{t("vidcfg.generateAudioLabel")}</Label>
      </div>

      <p className="text-xs text-muted-foreground px-1">
        {t("vidcfg.descVideoRetake")}
      </p>

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

export const VideoRetakeConfig = memo(VideoRetakeConfigImpl)

// --- Video Analysis -------------------------------------------------------

/** Client-side YouTube-shape check (hostname suffix) — gates the probe so we
 *  never hit the endpoint for a non-YouTube URL (or mid-type garbage). Mirrors
 *  the backend's YOUTUBE_HOSTS allowlist intent; the backend re-validates. */
function isYoutubeShapedUrl(url: string): boolean {
  try {
    return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(new URL(url).hostname)
  } catch {
    return false
  }
}

function formatProbedDuration(sec: number): string {
  const s = Math.round(sec)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, "0")}`
}

export function VideoAnalysisConfig({ data, onUpdate }: ConfigProps<VideoAnalysisNodeData>) {
  const t = useT()
  const localizeTier = useLocalizeOptionLabel()
  const { userId, isAdmin, canSmart } = useAnalysisAccess()
  const tiers = videoAnalysisTierOptions(isAdmin)
  const tier = data.llmModel ?? DEFAULT_VIDEO_ANALYSIS_TIER
  const legacy = !isAdmin && tier !== "smart" && tier !== "lite"
  // Only administrators can map a historical engine back to its comparison tier.
  useEffect(() => {
    const v = data.llmModel
    if (!isAdmin || !v || isVideoAnalysisTier(v)) return
    // Reverse-map over the MODEL-BACKED tier map only — mixed tiers are
    // roll-plan sentinels with no model to reverse-map (and isVideoAnalysisTier
    // already returned above for them). A model no tier currently targets may
    // still be a LEGACY tier backing (e.g. gemini-3-flash was `fast` until
    // 2026-07) — map it to the tier the user originally chose, never up-tier.
    const trueTier =
      (Object.entries(VIDEO_ANALYSIS_TIERS).find(([, model]) => model === v)?.[0] as string | undefined) ??
      VIDEO_ANALYSIS_LEGACY_MODELS[v] ??
      DEFAULT_VIDEO_ANALYSIS_TIER
    onUpdate({ llmModel: trueTier })
  }, [data.llmModel, isAdmin, onUpdate])
  const url = data.youtubeUrl ?? ""
  const [probeError, setProbeError, { withWalletNote, walletRefusalFor }] = useWalletNotedState<string | undefined>(undefined)
  const [probing, setProbing] = useState(false)

  // A stored probe is trusted only while it still matches the current URL — a
  // URL edit invalidates it (cleared synchronously in onChange below).
  const probed = data.probedYoutube && data.probedYoutube.url === url ? data.probedYoutube : undefined

  // INTEGRITY CONTRACT: on URL change the field is written synchronously with
  // probedYoutube cleared (below). Here we debounce ~600ms, YouTube-shape-gate,
  // then probe — guarding the async result with a `cancelled` closure flag so an
  // out-of-order response (stale URL) can never write a mismatched duration.
  useEffect(() => {
    setProbeError(undefined)
    const v = url
    if (!v || !isYoutubeShapedUrl(v)) {
      setProbing(false)
      return
    }
    // Already have a fresh probe for this exact URL — don't re-hit the endpoint
    // (avoids a redundant rate-limited probe every time the panel re-opens).
    if (data.probedYoutube?.url === v) {
      setProbing(false)
      return
    }
    let cancelled = false
    setProbing(true)
    const timer = setTimeout(async () => {
      try {
        const { durationSec } = await probeVideoAnalysis({ youtubeUrl: v })
        if (cancelled) return
        onUpdate({ probedYoutube: { url: v, durationSec } })
        setProbeError(undefined)
      } catch (err) {
        if (cancelled) return
        setProbeError(withWalletNote(err, err instanceof Error ? err.message : t("vidcfg.probeReadError")))
      } finally {
        if (!cancelled) setProbing(false)
      }
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // data.probedYoutube is read (not depended-on) so a successful probe writing
    // it back doesn't retrigger; the URL is the only trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, onUpdate, withWalletNote])

  return (
    <div className="flex flex-col gap-3">
      {/* Model */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="video-analysis-model">{t("vidcfg.analysisQuality")}</Label>
        <Select value={legacy ? "" : tier} onValueChange={(v) => {
          if (!v || (v === "smart" && !canSmart)) return
          rememberAnalysisMode(userId, v)
          onUpdate({ llmModel: v })
        }}>
          <SelectTrigger id="video-analysis-model" className="h-9 text-sm">
            <SelectValue placeholder={t("vidcfg.chooseAnalysis")} />
          </SelectTrigger>
          <SelectContent>
            {tiers.map((tier) => (
              <SelectItem key={tier} value={tier} disabled={tier === "smart" && !canSmart}>
                {localizeTier(VIDEO_ANALYSIS_TIER_LABELS[tier])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!canSmart && <p className="text-sm">{t("vidcfg.smartLocked")}</p>}
      {/* reasoning-effort selector deliberately absent: video-analysis models expose no effort levels (v1) */}

      {isAdmin && tier !== "lite" && tier !== "smart" && (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="video-analysis-selection">{t("vidcfg.resultSelection")}</Label>
        <Select
          value={data.selectionMode === "combine" ? "combine" : "choose"}
          onValueChange={(v) => onUpdate({ selectionMode: v as "choose" | "combine" })}
        >
          <SelectTrigger id="video-analysis-selection" className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="choose">{t("vidcfg.choose")}</SelectItem>
            <SelectItem value="combine">{t("vidcfg.combine")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.resultSelectionHint")}
        </p>
      </div>

      )}
      {tier !== "lite" && <>
      {/* Cast variations opt-in. Off (the default) omits the field entirely so
          the request body is byte-identical to the pre-feature build. The
          warning copy is honest about the measured smart-tier recall trade
          (2026-08-02 probes) — this toggle exists so it can be A/B'd. */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Checkbox
            id="video-analysis-variations"
            checked={data.variations === true}
            onCheckedChange={(v) => onUpdate({ variations: v === true ? true : undefined })}
          />
          <Label htmlFor="video-analysis-variations" className="text-xs cursor-pointer font-normal">
            {t("vidcfg.castVariations")}
          </Label>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.castVariationsHint")}
        </p>
      </div>

      </>}
      {/* Output language — two INDEPENDENT levers. Both off (the default) means
          the analysis keeps the footage's own language and the request body is
          byte-for-byte what it was before the feature existed. They are separate
          because they change different things about a recreation: speech is what
          the regenerated video SAYS, on-screen text is what it SHOWS. */}
      <div className="flex flex-col gap-2">
        <Label>{t("vidcfg.translateToEnglish")}</Label>
        <div className="flex items-center gap-2">
          <Checkbox
            id="video-analysis-translate-speech"
            checked={data.translateSpeechToEnglish === true}
            onCheckedChange={(v) => onUpdate({ translateSpeechToEnglish: v === true ? true : undefined })}
          />
          <Label htmlFor="video-analysis-translate-speech" className="text-xs cursor-pointer font-normal">
            {t("vidcfg.translateSpeech")}
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="video-analysis-translate-onscreen"
            checked={data.translateOnScreenTextToEnglish === true}
            onCheckedChange={(v) => onUpdate({ translateOnScreenTextToEnglish: v === true ? true : undefined })}
          />
          <Label htmlFor="video-analysis-translate-onscreen" className="text-xs cursor-pointer font-normal">
            {t("vidcfg.translateOnScreenText")}
          </Label>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {t("vidcfg.translateHint")}
        </p>
      </div>

      {/* YouTube URL (alternative to a wired video source) */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="video-analysis-url">{t("vidcfg.youtubeUrl")}</Label>
        <Input
          id="video-analysis-url"
          value={url}
          onChange={(e) => onUpdate({ youtubeUrl: e.target.value, probedYoutube: undefined })}
          placeholder={t("vidcfg.phYoutubeUrl")}
          className="text-sm"
        />
        {probed ? (
          <p className="text-[11px] text-muted-foreground">
            {t("vidcfg.probedDuration", { duration: formatProbedDuration(probed.durationSec) })}
          </p>
        ) : probing ? (
          <p className="text-[11px] text-muted-foreground">{t("vidcfg.checkingVideo")}</p>
        ) : probeError ? (
          <>
            <p className="text-[11px] text-red-500">{probeError}</p>
            <WalletRefusalNote refusal={walletRefusalFor(probeError)} />
          </>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            {t("vidcfg.analyzeLeaveBlank")}
          </p>
        )}
      </div>

      {/* Analysis focus */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="video-analysis-focus">{t("vidcfg.analysisFocusOptional")}</Label>
        <Textarea
          id="video-analysis-focus"
          value={data.analysisFocus ?? ""}
          onChange={(e) => onUpdate({ analysisFocus: e.target.value })}
          placeholder={t("vidcfg.phAnalysisPriority")}
          maxLength={2000}
          rows={4}
          className="text-sm"
        />
      </div>

      <p className="text-xs text-muted-foreground">
        {t("vidcfg.descVideoAnalysis")}
      </p>
    </div>
  )
}

// --- AI Audit (video-audit) -----------------------------------------------

/** The credit span of one audit family, DERIVED from the shared bucket table
 *  so a reprice can never leave stale numbers in this panel's copy. Raw
 *  Nodaro credits — the render site converts each bound to the display unit. */
function auditCreditRange(auto: boolean): { readonly min: number; readonly max: number } {
  const values = Object.entries(VIDEO_AUDIT_BUCKET_CREDITS)
    .filter(([id]) => id.startsWith("video-audit:auto:") === auto)
    .map(([, credits]) => credits)
  return { min: Math.min(...values), max: Math.max(...values) }
}

/**
 * AI Audit config — deliberately KNOB-FREE in v1. The audit has exactly one
 * lever and it is not a setting: whether a finished analysis is wired into the
 * `analysis` target. That single fact picks the credit family, so the panel's
 * whole job is to state it honestly (and the node itself repeats it on canvas).
 */
export function VideoAuditConfig({ sources }: ConfigProps<VideoAuditNodeData>) {
  const t = useT()
  const analysisSource = sources.find((s) => s.targetHandle === "analysis")
  const videoSource = sources.find((s) => s.targetHandle === "video")
  const wiredRange = auditCreditRange(false)
  const autoRange = auditCreditRange(true)

  return (
    <div className="flex flex-col gap-3">
      <div
        className={`flex flex-col gap-1 rounded-md border p-2.5 ${
          analysisSource ? "border-border bg-muted/30" : "border-amber-500/30 bg-amber-500/5"
        }`}
      >
        <p className="text-xs font-medium">
          {analysisSource ? t("vidcfg.auditingAnalysisFrom", { name: analysisSource.label }) : t("vidcfg.noAnalysisWired")}
        </p>
        <p className="text-[11px] text-muted-foreground leading-snug">
          {analysisSource
            ? t("vidcfg.auditWiredDesc", { min: creditUnits(wiredRange.min), max: creditUnits(wiredRange.max) })
            : t("vidcfg.auditUnwiredDesc", { autoMin: creditUnits(autoRange.min), autoMax: creditUnits(autoRange.max), min: creditUnits(wiredRange.min), max: creditUnits(wiredRange.max) })}
        </p>
      </div>

      {!videoSource && (
        <p className="text-[11px] text-amber-600 dark:text-amber-500 leading-snug">
          {t("vidcfg.auditConnectVideo")}
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        {t("vidcfg.descVideoAudit")}
      </p>
    </div>
  )
}
