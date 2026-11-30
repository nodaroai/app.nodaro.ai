"use client"

import { SPEAKER_VIEW_PRICED, isUseCaseNodeType } from "@nodaro/render-rules"
import { useMemo, useCallback, useState, useRef, useEffect, Suspense, type TouchEvent as ReactTouchEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { useLlmPrices } from "@/hooks/use-llm-price"
import { llmNodePriceIds } from "@/lib/llm-price-ids"
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry"
import { X, Play, Maximize2, Minimize2, Loader2, FastForward } from "lucide-react"
import { useIsMobile } from "@/hooks/use-is-mobile"
import { useAppDir } from "@/lib/locale-store"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { carriedEdges } from "@/components/editor/workflow-editor/carried-edges"
import { useNodeVideoPrice, runButtonCreditOverride } from "@/hooks/use-seedance-ref-price"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { hdrAddonCreditIdOf } from "@/lib/video-hdr"
import { recordingAccountTriggerUpdate } from "@/lib/account-trigger-intent"
import { useT } from "@/lib/i18n"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { useLocaleStore } from "@/lib/locale-store"
import { nodeLabelFieldValue, nodeLabelFieldCommit, nodeTypeDefaultLabel } from "./config-panel-label"
const Kling3DirectorModal = lazy(() => import("@/components/editor/kling3-director-modal").then(m => ({ default: m.Kling3DirectorModal })))
import { GenerateButton } from "@/ee/components/credits/GenerateButton"
import { useUseCaseCredits } from "@/hooks/use-use-case-credits"
import { RUN_BUTTON_CLASS } from "@/lib/run-button-style"
import { videoImageGateBlocked } from "@/lib/video-image-gate"
import { useProvidersCreditsSum } from "@/ee/hooks/use-providers-credits-sum"
import { createClient } from "@/lib/supabase"
// @registry-enumerates lists the autoExecute types of NODE_DEFINITIONS (and renders a unit panel by type, UNIT_CONFIGS[nodeType])
import { UNIT_CONFIGS } from "@/nodes/_generated/configs"
import { pipelinesApi } from "@/lib/pipelines-api"
import {
  NODE_DEFINITIONS,
  type TextToVideoData,
  type GenerateVideoNodeData,
  type FieldMappings,
  type PresentationDisplay,
} from "@/types/nodes"
import { PresentationDisplayConfig } from "./config-panels/presentation-display-config"
import { PresetDropdown } from "./config-panels/node-preset-dropdown"
import { PromptInjectionSection } from "./config-panels/prompt-injection-section"
import { PromptAffixSection } from "./config-panels/prompt-affix-section"
import { ParameterPreviewContext } from "./config-panels/parameter-preview-context"
// Phase 1B.2: SceneConfig now ships from `./config-panels/scene-configs`.
// Legacy `./scene-config` + `./scene-editor-modal` are dead code pending cleanup.
import { IterationResultsPanel } from "./iteration-results-panel"
import { iterationResultsShown } from "@/lib/iteration-results"
import { getUpstreamNodes, buildNodeRefMap } from "@/lib/node-refs"
import { isTileGridPickerType } from "@/lib/picker-handles"
import { REPEATABLE_NODE_TYPES, getEffectiveRepeatCount } from "@nodaro/shared/workflow"
import { getExactPricingUnits, NO_RERUNS } from "@/components/editor/workflow-editor/types"
import { useUnitQuote } from "@/hooks/use-unit-quote-credits"
import { NodeLookPreviewStyleScope } from "@/components/nodes/look-preview-style"
import { NodeDocsPill } from "@/components/editor/node-docs/node-docs-pill"
import { NodeDocsTypeContext } from "@/components/editor/node-docs/node-docs-context"
import { McpProvenanceSection } from "@/components/editor/config-panels/mcp-provenance-section"
import { WiredSettingsScope } from "@/components/editor/config-panels/wired-settings-context"
import {
  getConnectedSources,
  getModelIdentifier,
  type SourceNodeInfo,
  TextPromptConfig,
  LoopConfig,
  UploadImageConfig,
  UploadVideoConfig,
  UploadAudioConfig,
  RSSFeedConfig,
  YouTubeVideoConfig,
  ReferenceAudioConfig,
  ToneConfig,
  StyleGuideConfig,
  ProviderConfig,
  SceneCountConfig,
  DurationConfig,
  AspectRatioConfig,
  MotionConfig,
  CameraMotionConfig,
  FramingConfig,
  LensConfig,
  CameraFormatConfig,
  LightingConfig,
  ColorLookConfig,
  AtmosphereConfig,
  ActionFxConfig,
  StyleConfig,
  SettingConfig,
  LoopSubjectConfig,
  PersonConfig,
  MoodConfig,
  PhotographerConfig,
  AestheticConfig,
  EraConfig,
  PoseConfig,
  StylingConfig,
  MaterialConfig,
  AnimalConfig,
  VehicleConfig,
  WeaponConfig,
  FurnitureConfig,
  PhotoGenreConfig,
  BackdropConfig,
  HeldPropConfig,
  TemporalConfig,
  ExposureSettingsConfig,
  RenderQualityConfig,
  CompositionEffectsConfig,
  PostProcessEffectsConfig,
  TransitionConfig,
  CharacterFxConfig,
  CharacterMotionConfig,
  GenerateScriptConfig,
  QACheckConfig,
  ImageCriticConfig,
  GenerateImageConfig,
  ModifyImageConfig,
  UpscaleImageConfig,
  RemoveBackgroundConfig,
  GenerateMaskConfig,
  PaintMaskConfig,
  ImageToVideoConfig,
  VideoToVideoConfig,
  SwitchXConfig,
  MotionTransferConfig,
  VideoUpscaleConfig,
  VideoDepthConfig,
  ExtendVideoConfig,
  SpeechToVideoConfig,
  FaceSwapConfig,
  VideoRetakeConfig,
  TextToVideoConfig,
  GenerateVideoConfig,
  GenerateVideoProConfig,
  EditVideoProConfig,
  VideoSfxConfig,
  VideoMaskConfig,
  MaskCompositeConfig,
  TextToSpeechConfig,
  TextToAudioConfig,
  AudioIsolationConfig,
  TextToDialogueConfig,
  VoiceChangerConfig,
  VoiceChangerProConfig,
  DubbingConfig,
  VoiceRemixConfig,
  VoiceDesignConfig,
  ForcedAlignmentConfig,
  SunoVoiceConfig,
  SunoGenerateConfig,
  SunoCoverConfig,
  SunoExtendConfig,
  SunoLyricsConfig,
  SunoSeparateConfig,
  AudioSeparationConfig,
  SilenceDetectConfig,
  AudioSyncConfig,
  SunoMusicVideoConfig,
  SunoMashupConfig,
  SunoReplaceSectionConfig,
  SunoStyleBoostConfig,
  SunoAddInstrumentalConfig,
  SunoAddVocalsConfig,
  SunoConvertWavConfig,
  SunoUploadExtendConfig,
  TranscribeConfig,
  ImageToTextConfig,
  DescribeToPickerConfig,
  LipSyncConfig,
  GenerateMusicConfig,
  CombineVideosConfig,
  ApplyEdlConfig,
  EditPlanConfig,
  CameraSwitchConfig,
  SpeakerViewConfig,
  SpeakerFramesConfig,
  ContentRecipeConfig,
  ContentIdeasConfig,
  UgcCreatorConfig,
  UgcScriptConfig,
  UgcClipsConfig,
  UgcClipConfig,
  UgcCardsConfig,
  UgcFinishClipsConfig,
  AssembleNarratedVideoConfig,
  ImageCollageConfig,
  ImageOverlayConfig,
  VideoOverlayConfig,
  AddCaptionsConfig,
  ResizeVideoConfig,
  SocialMediaFormatConfig,
  TrimAudioConfig,
  SplitMediaConfig,
  ExtractAudioConfig,
  MixAudioConfig,
  CombineAudioConfig,
  AdjustVolumeConfig,
  PitchTempoConfig,
  AudioFxConfig,
  TrimVideoConfig,
  ExtractFrameConfig,
  SpeedRampConfig,
  LoopVideoConfig,
  FadeVideoConfig,
  StillToVideoConfig,
  SlideshowConfig,
  TranscodeVideoConfig,
  ManualEditConfig,
  VideoComposerConfig,
  AfterEffectsConfig,
  LottieOverlayConfig,
  ThreeDTitleConfig,
  Generate3DSceneConfig,
  Pro3DRenderConfig,
  Edit3DSceneConfig,
  MotionGraphicsConfig,
  CompositeConfig,
  RenderVideoConfig,
  MergeVideoAudioConfig,
  ReplaceAudioConfig,
  CharacterConfig,
  FaceConfig,
  ObjectConfig,
  CreatureConfig,
  LocationConfig,
  LLMChatConfig,
  WebScrapeConfig,
  SiteCaptureConfig,
  MetaAdsScrapeConfig,
  InstagramScrapeConfig,
  SocialSearchConfig,
  VideoAnalysisConfig,
  VideoAuditConfig,
  CombineTextConfig,
  SaveToStorageConfig,
  WebhookOutputConfig,
  SplitTextConfig,
  ExtractFieldConfig,
  JsonProcessConfig,
  FilterListConfig,
  DeduplicateConfig,
  MergeListsConfig,
  SortListConfig,
  PreviewConfig,
  TeleporterConfig,
  RouterConfig,
  SubWorkflowInputConfig,
  SubWorkflowOutputConfig,
  SubWorkflowConfig,
  ComponentConfig,
  WebhookTriggerConfig,
  ScheduleTriggerConfig,
  TelegramTriggerConfig,
  TelegramAccountTriggerConfig,
  TelegramAccountSendConfig,
  TelegramChannelFeedConfig,
  CollectionReadConfig,
  InspirationReadConfig,
  CompetitorReadConfig,
  CollectionWriteConfig,
  InstagramPostConfig,
  TiktokPostConfig,
  YoutubeUploadConfig,
  LinkedinPostConfig,
  XPostConfig,
  FacebookPostConfig,
  TelegramPostConfig,
  PublishSocialConfig,
  MusicGenreConfig,
  MusicMoodConfig,
  InstrumentationConfig,
  VoiceCharacterConfig,
  VoiceDeliveryConfig,
  GenerativePipelineConfig,
  SceneConfig,
  CollectConfig,
  ReduceConfig,
  SelectorConfig,
  ReferenceSheetConfig,
  ResultsGallery,
  AiAvatarConfig,
  CinematicAvatarConfig,
  ReferenceBoardConfig,
} from "./config-panels"
import { TileCommitContext } from "@/lib/picker-ui"
import { createRovingTabIndexRef, handleConfigPanelNavKeyDown } from "@/lib/picker-ui"

// NODE_TYPE_DISPLAY_NAMES + getNodeTypeDisplayName live in ./config-panel-label
// (dependency-light, so tests import the real table instead of a copy).
export { getNodeTypeDisplayName } from "./config-panel-label"

// The Generate / Run button and results-gallery node sets live in
// ./config-panel-node-sets for the same reason.
import { GENERATE_BUTTON_TYPES, RUN_BUTTON_TYPES, RESULT_PRODUCING_TYPES } from "./config-panel-node-sets"
export { GENERATE_BUTTON_TYPES, RUN_BUTTON_TYPES }

/** Nodes that show "Run from here" as primary action instead of "Run". */
const RUN_FROM_HERE_TYPES: Set<string> = new Set([
  ...NODE_DEFINITIONS.filter((d) => d.autoExecute).map((d) => d.type),
  "preview", "list",
  // Telegram Reply runs on the server only (a private plugin sends it).
  "telegram-account-send",
])

const KLING3_DIRECTOR_TYPES = new Set(["image-to-video", "text-to-video", "generate-video"])

/** Extracted to isolate type checking scope — TS JSX children inference limit */
function NodeTypeConfig({ nodeType, nodeData, configProps, updateNodeData, onExpandDirector, selectedNodeId, displayedNodeId }: {
  nodeType: string
  nodeData: Record<string, unknown>
  configProps: any
  updateNodeData: (id: string, data: Record<string, unknown>) => void
  onExpandDirector: () => void
  update: (data: Record<string, unknown>) => void
  selectedNodeId: string | undefined
  /** The node the panel shows — it outlives a deselect (unlike `selectedNodeId`), so a panel keyed by it keeps its state through a click away and back. */
  displayedNodeId: string
}) {
  const t = useT()
  // A Telegram account trigger's panel is the one place its owner sets what it
  // listens to: what it says after each change here is what the next trigger
  // sync names as theirs (account-trigger-intent.ts).
  const updateAccountTrigger = useMemo(
    () => (selectedNodeId ? recordingAccountTriggerUpdate(selectedNodeId, updateNodeData, () => useWorkflowStore.getState()) : () => {}),
    [selectedNodeId, updateNodeData],
  )
  // Phase 1D.1 — Stage 6 (scene_images) query for match-cut verdict display.
  // Runs only when a scene node is selected and its data carries pipeline_id.
  // Polls at 5 s intervals while the panel is open (same cadence as the
  // pipeline-panel's script-stage query). Stops polling once the stage reaches
  // "approved" (verdicts are immutable after that).
  const localizeUnitNodeLabel = useLocalizeNodeLabel()
  const unitConfigKit = useMemo(() => ({ localizeNodeLabel: localizeUnitNodeLabel }), [localizeUnitNodeLabel])
  const scenePipelineId = nodeType === "scene" ? (nodeData.pipeline_id as string | undefined) : undefined
  const { data: sceneImagesStage } = useQuery({
    queryKey: ["pipeline-stage", scenePipelineId, "scene_images"],
    queryFn: () => pipelinesApi.getStage(scenePipelineId!, "scene_images"),
    enabled: Boolean(scenePipelineId),
    refetchInterval: (q) => (q.state.data?.status === "approved" ? false : 5000),
    retry: false,
  })

  // A node unit's own panel (frontend/src/nodes/<type>/config.tsx) — never a
  // legacy type below — with the services a unit may not import (UnitConfigKit).
  // `nodeId` is the DISPLAYED node, where a legacy case passes `selectedNodeId`.
  // The two differ only during the ~200 ms slide-out after a deselect, when a
  // unit panel can still render its nodeId-gated parts (Chapters'
  // RunUpToHereNotice). This is a deliberate, negligible delta (decided 2026-10-18).
  const UnitConfig = UNIT_CONFIGS[nodeType]
  if (UnitConfig) return <UnitConfig {...configProps} kit={unitConfigKit} nodeId={displayedNodeId} />

  switch (nodeType) {
    case "text-prompt": return <TextPromptConfig {...configProps} nodeId={selectedNodeId} />
    case "list":
      return <LoopConfig {...configProps} nodeId={selectedNodeId} />
    case "upload-image": return <UploadImageConfig {...configProps} />
    case "upload-video": return <UploadVideoConfig {...configProps} />
    case "upload-audio": return <UploadAudioConfig {...configProps} />
    case "rss-feed": return <RSSFeedConfig {...configProps} />
    case "youtube-video": return <YouTubeVideoConfig {...configProps} nodeId={selectedNodeId} />
    case "web-scrape": return <WebScrapeConfig {...configProps} />
    case "site-capture": return <SiteCaptureConfig {...configProps} />
    case "meta-ads-scrape": return <MetaAdsScrapeConfig {...configProps} />
    case "instagram-scrape": return <InstagramScrapeConfig {...configProps} />
    case "social-search": return <SocialSearchConfig {...configProps} />
    case "video-analysis": return <VideoAnalysisConfig {...configProps} />
    case "video-audit": return <VideoAuditConfig {...configProps} />
    case "reference-audio": return <ReferenceAudioConfig {...configProps} nodeId={selectedNodeId} />
    case "webhook-trigger": return <WebhookTriggerConfig {...configProps} nodeId={selectedNodeId} />
    case "schedule-trigger": return <ScheduleTriggerConfig {...configProps} />
    case "tone": return <ToneConfig {...configProps} />
    case "style-guide": return <StyleGuideConfig {...configProps} />
    case "provider": return <ProviderConfig {...configProps} />
    case "scene-count": return <SceneCountConfig {...configProps} />
    case "duration": return <DurationConfig {...configProps} />
    case "aspect-ratio": return <AspectRatioConfig {...configProps} />
    case "motion": return <MotionConfig {...configProps} />
    case "camera-motion": return <CameraMotionConfig {...configProps} nodeId={selectedNodeId} />
    case "music-genre": return <MusicGenreConfig {...configProps} />
    case "music-mood": return <MusicMoodConfig {...configProps} />
    case "instrumentation": return <InstrumentationConfig {...configProps} />
    case "voice-character": return <VoiceCharacterConfig {...configProps} />
    case "voice-delivery": return <VoiceDeliveryConfig {...configProps} />
    case "framing": return <FramingConfig {...configProps} />
    case "lens": return <LensConfig {...configProps} />
    case "camera-format": return <CameraFormatConfig {...configProps} />
    case "lighting": return <LightingConfig {...configProps} />
    case "color-look": return <ColorLookConfig {...configProps} />
    case "atmosphere": return <AtmosphereConfig {...configProps} />
    case "action-fx": return <ActionFxConfig {...configProps} />
    case "style": return <StyleConfig {...configProps} />
    case "setting": return <SettingConfig {...configProps} />
    case "loop-subject": return <LoopSubjectConfig {...configProps} />
    case "person": return <PersonConfig {...configProps} />
    case "mood": return <MoodConfig {...configProps} />
    case "photographer": return <PhotographerConfig {...configProps} />
    case "aesthetic": return <AestheticConfig {...configProps} />
    case "era": return <EraConfig {...configProps} />
    case "pose": return <PoseConfig {...configProps} />
    case "styling": return <StylingConfig {...configProps} />
    case "material": return <MaterialConfig {...configProps} />
    case "animal": return <AnimalConfig {...configProps} />
    case "vehicle": return <VehicleConfig {...configProps} />
    case "weapon": return <WeaponConfig {...configProps} />
    case "furniture": return <FurnitureConfig {...configProps} />
    case "photo-genre": return <PhotoGenreConfig {...configProps} />
    case "backdrop": return <BackdropConfig {...configProps} />
    case "held-prop": return <HeldPropConfig {...configProps} />
    case "temporal": return <TemporalConfig {...configProps} />
    case "exposure-settings": return <ExposureSettingsConfig {...configProps} />
    case "render-quality": return <RenderQualityConfig {...configProps} />
    case "composition-effects": return <CompositionEffectsConfig {...configProps} />
    case "post-process-effects": return <PostProcessEffectsConfig {...configProps} />
    case "transition": return <TransitionConfig {...configProps} />
    case "character-fx": return <CharacterFxConfig {...configProps} />
    case "character-motion": return <CharacterMotionConfig {...configProps} />
    case "generate-script": return <GenerateScriptConfig {...configProps} nodeId={selectedNodeId} />
    case "generate-image": return <GenerateImageConfig {...configProps} nodeId={selectedNodeId} />
    case "modify-image": return <ModifyImageConfig {...configProps} nodeId={selectedNodeId} />
    case "upscale-image": return <UpscaleImageConfig {...configProps} />
    case "remove-background": return <RemoveBackgroundConfig {...configProps} />
    case "generate-mask": return <GenerateMaskConfig {...configProps} nodeId={selectedNodeId} />
    case "paint-mask": return <PaintMaskConfig {...configProps} nodeId={selectedNodeId} />
    // ImageToVideoConfig dispatches the kling-3.0 provider to the
    // (lazy-loaded) Kling3StudioConfig internally — no separate branch needed
    // here, which keeps the studio panel in a single on-demand chunk.
    case "image-to-video": return <ImageToVideoConfig {...configProps} onUpdateNode={updateNodeData} nodeId={selectedNodeId} />
    case "video-to-video": return <VideoToVideoConfig {...configProps} nodeId={selectedNodeId} />
    case "switchx": return <SwitchXConfig {...configProps} nodeId={selectedNodeId} />
    case "text-to-video": return (
      <>
        <TextToVideoConfig {...configProps} nodeId={selectedNodeId} />
        {(nodeData as TextToVideoData).provider === "kling-3.0" && (
          <Button variant="outline" className="w-full mt-2" onClick={onExpandDirector}>
            <Maximize2 className="w-4 h-4 me-2" />
            {t("configPanel.expandDirector")}
          </Button>
        )}
      </>
    )
    // generate-video: unified i2v + t2v node (Task 7.1 + 7.2). Uses the
    // GenerateVideoConfig union panel — Kling3 director button mirrors the
    // t2v branch above so users keep the storyboard/element studio UX
    // when targeting kling-3.0 from the unified node.
    case "generate-video": return (
      <>
        <GenerateVideoConfig {...configProps} onUpdateNode={updateNodeData} nodeId={selectedNodeId} />
        {(nodeData as GenerateVideoNodeData).provider === "kling-3.0" && (
          <Button variant="outline" className="w-full mt-2" onClick={onExpandDirector}>
            <Maximize2 className="w-4 h-4 me-2" />
            {t("configPanel.expandDirector")}
          </Button>
        )}
      </>
    )
    case "generate-video-pro": return <GenerateVideoProConfig {...configProps} nodeId={selectedNodeId} />
    case "edit-video-pro": return <EditVideoProConfig {...configProps} nodeId={selectedNodeId} />
    case "text-to-speech": return <TextToSpeechConfig {...configProps} nodeId={selectedNodeId} />
    case "qa-check": return <QACheckConfig {...configProps} />
    case "image-critic": return <ImageCriticConfig {...configProps} nodeId={selectedNodeId} />
    case "generate-music": return <GenerateMusicConfig {...configProps} nodeId={selectedNodeId} />
    case "text-to-audio": return <TextToAudioConfig {...configProps} nodeId={selectedNodeId} />
    case "audio-isolation": return <AudioIsolationConfig {...configProps} />
    case "text-to-dialogue": return <TextToDialogueConfig {...configProps} />
    case "voice-changer": return <VoiceChangerConfig {...configProps} />
    case "voice-changer-pro": return <VoiceChangerProConfig {...configProps} />
    case "dubbing": return <DubbingConfig {...configProps} nodeId={selectedNodeId} />
    case "voice-remix": return <VoiceRemixConfig {...configProps} nodeId={selectedNodeId} />
    case "voice-design": return <VoiceDesignConfig {...configProps} nodeId={selectedNodeId} />
    case "forced-alignment": return <ForcedAlignmentConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-voice": return <SunoVoiceConfig {...configProps} />
    case "suno-generate": return <SunoGenerateConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-cover": return <SunoCoverConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-extend": return <SunoExtendConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-lyrics": return <SunoLyricsConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-separate": return <SunoSeparateConfig {...configProps} nodeId={selectedNodeId} />
    case "audio-separation": return <AudioSeparationConfig {...configProps} />
    case "suno-music-video": return <SunoMusicVideoConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-mashup": return <SunoMashupConfig {...configProps} />
    case "suno-replace-section": return <SunoReplaceSectionConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-style-boost": return <SunoStyleBoostConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-add-instrumental": return <SunoAddInstrumentalConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-add-vocals": return <SunoAddVocalsConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-convert-wav": return <SunoConvertWavConfig {...configProps} nodeId={selectedNodeId} />
    case "suno-upload-extend": return <SunoUploadExtendConfig {...configProps} nodeId={selectedNodeId} />
    case "lip-sync": return <LipSyncConfig {...configProps} nodeId={selectedNodeId} />
    case "speech-to-video": return <SpeechToVideoConfig {...configProps} nodeId={selectedNodeId} />
    case "ai-avatar": return <AiAvatarConfig {...configProps} />
    case "cinematic-avatar": return <CinematicAvatarConfig {...configProps} nodeId={selectedNodeId} />
    case "motion-transfer": return <MotionTransferConfig {...configProps} nodeId={selectedNodeId} />
    case "transcribe": return <TranscribeConfig {...configProps} nodeId={selectedNodeId} />
    case "image-to-text": return <ImageToTextConfig {...configProps} nodeId={selectedNodeId} />
    case "describe-to-picker": return <DescribeToPickerConfig {...configProps} nodeId={selectedNodeId} />
    case "llm-chat": return <LLMChatConfig {...configProps} nodeId={selectedNodeId} />
    case "video-upscale": return <VideoUpscaleConfig {...configProps} nodeId={selectedNodeId} />
    case "video-depth": return <VideoDepthConfig {...configProps} />
    case "extend-video": return <ExtendVideoConfig {...configProps} nodeId={selectedNodeId} />
    case "video-retake": return <VideoRetakeConfig {...configProps} nodeId={selectedNodeId} />
    case "face-swap": return <FaceSwapConfig {...configProps} nodeId={selectedNodeId} />
    case "video-sfx": return <VideoSfxConfig {...configProps} nodeId={selectedNodeId} />
    case "video-mask": return <VideoMaskConfig {...configProps} nodeId={selectedNodeId} />
    case "combine-videos": return <CombineVideosConfig {...configProps} />
    case "apply-edl": return <ApplyEdlConfig {...configProps} nodeId={selectedNodeId} />
    case "edit-plan": return <EditPlanConfig {...configProps} />
    case "camera-switch": return <CameraSwitchConfig {...configProps} nodeId={selectedNodeId} />
    case "speaker-view": return <SpeakerViewConfig {...configProps} nodeId={selectedNodeId} />
    case "speaker-frames": return <SpeakerFramesConfig {...configProps} nodeId={selectedNodeId} />
    case "content-recipe": return <ContentRecipeConfig {...configProps} />
    case "content-ideas": return <ContentIdeasConfig {...configProps} />
    case "ugc-creator": return <UgcCreatorConfig {...configProps} nodeId={selectedNodeId} />
    // Keyed by its node: a line edit in progress belongs to the node it was begun on.
    case "ugc-script": return <UgcScriptConfig key={displayedNodeId} {...configProps} />
    case "ugc-clips": return <UgcClipsConfig {...configProps} />
    case "ugc-clip": return <UgcClipConfig {...configProps} />
    case "ugc-cards": return <UgcCardsConfig {...configProps} />
    case "ugc-finish-clips": return <UgcFinishClipsConfig />
    case "assemble-narrated-video": return <AssembleNarratedVideoConfig {...configProps} />
    case "image-collage": return <ImageCollageConfig {...configProps} />
    case "image-overlay": return <ImageOverlayConfig {...configProps} nodeId={selectedNodeId} />
    case "video-overlay": return <VideoOverlayConfig {...configProps} nodeId={selectedNodeId} />
    case "merge-video-audio": return <MergeVideoAudioConfig {...configProps} />
    case "replace-audio": return <ReplaceAudioConfig {...configProps} />
    case "add-captions": return <AddCaptionsConfig {...configProps} nodeId={selectedNodeId} />
    case "resize-video": return <ResizeVideoConfig {...configProps} />
    case "social-media-format": return <SocialMediaFormatConfig {...configProps} />
    case "trim-audio": return <TrimAudioConfig {...configProps} />
    case "split-media": return <SplitMediaConfig {...configProps} />
    case "extract-audio": return <ExtractAudioConfig {...configProps} />
    case "silence-detect": return <SilenceDetectConfig {...configProps} />
    case "audio-sync": return <AudioSyncConfig {...configProps} />
    case "mix-audio": return <MixAudioConfig {...configProps} />
    case "combine-audio": return <CombineAudioConfig {...configProps} />
    case "adjust-volume": return <AdjustVolumeConfig {...configProps} />
    case "pitch-tempo": return <PitchTempoConfig {...configProps} />
    case "audio-fx": return <AudioFxConfig {...configProps} />
    case "trim-video": return <TrimVideoConfig {...configProps} />
    case "extract-frame": return <ExtractFrameConfig {...configProps} />
    case "video-composer": return <VideoComposerConfig {...configProps} />
    case "after-effects": return <AfterEffectsConfig {...configProps} />
    case "lottie-overlay": return <LottieOverlayConfig {...configProps} />
    case "3d-title": return <ThreeDTitleConfig {...configProps} nodeId={selectedNodeId} />
    case "generate-3d-scene": return <Generate3DSceneConfig {...configProps} nodeId={selectedNodeId} />
    case "edit-3d-scene": return <Edit3DSceneConfig {...configProps} nodeId={selectedNodeId} />
    case "pro-3d-render": return <Pro3DRenderConfig {...configProps} nodeId={selectedNodeId} />
    case "motion-graphics": return <MotionGraphicsConfig {...configProps} nodeId={selectedNodeId} />
    case "composite": return <CompositeConfig {...configProps} />
    case "render-video": return <RenderVideoConfig {...configProps} />
    case "speed-ramp": return <SpeedRampConfig {...configProps} />
    case "loop-video": return <LoopVideoConfig {...configProps} />
    case "fade-video": return <FadeVideoConfig {...configProps} />
    case "mask-composite": return <MaskCompositeConfig {...configProps} />
    case "still-to-video": return <StillToVideoConfig {...configProps} />
    case "slideshow": return <SlideshowConfig {...configProps} />
    case "transcode-video": return <TranscodeVideoConfig {...configProps} />
    case "manual-edit": return <ManualEditConfig {...configProps} />
    case "combine-text": return <CombineTextConfig {...configProps} />
    case "split-text": return <SplitTextConfig {...configProps} />
    case "extract-field": return <ExtractFieldConfig {...configProps} />
    case "json-process": return <JsonProcessConfig {...configProps} />
    case "filter-list": return <FilterListConfig {...configProps} />
    case "deduplicate": return <DeduplicateConfig {...configProps} />
    case "merge-lists": return <MergeListsConfig {...configProps} />
    case "sort-list": return <SortListConfig {...configProps} />
    case "selector": return <SelectorConfig {...configProps} />
    case "reference-sheet": return <ReferenceSheetConfig {...configProps} nodeId={selectedNodeId} />
    case "reference-board": return <ReferenceBoardConfig {...configProps} nodeId={selectedNodeId} />
    case "preview": return <PreviewConfig {...configProps} />
    case "teleport-send": case "teleport-receive": return <TeleporterConfig {...configProps} nodeType={nodeType} />
    case "router": return <RouterConfig {...configProps} />
    // Group has no config panel (title is inline on the node); Collect uses CollectConfig for handle reorder.
    case "collect": return <CollectConfig {...configProps} nodeId={selectedNodeId} />
    case "reduce": return <ReduceConfig {...configProps} />
    case "save-to-storage": return <SaveToStorageConfig {...configProps} />
    case "webhook-output": return <WebhookOutputConfig {...configProps} />
    case "instagram-post": return <InstagramPostConfig {...configProps} />
    case "tiktok-post": return <TiktokPostConfig {...configProps} />
    case "youtube-upload": return <YoutubeUploadConfig {...configProps} />
    case "linkedin-post": return <LinkedinPostConfig {...configProps} />
    case "x-post": return <XPostConfig {...configProps} />
    case "facebook-post": return <FacebookPostConfig {...configProps} />
    case "telegram-post": return <TelegramPostConfig {...configProps} />
    case "telegram-account-send": return <TelegramAccountSendConfig {...configProps} />
    case "publish-social": return <PublishSocialConfig {...configProps} />
    case "telegram-trigger": return <TelegramTriggerConfig {...configProps} />
    // Keyed by node: a draft typed for one trigger never lands on another.
    case "telegram-account-trigger": return <TelegramAccountTriggerConfig key={selectedNodeId ?? ""} {...configProps} onUpdate={updateAccountTrigger} />
    case "telegram-channel-feed": return <TelegramChannelFeedConfig {...configProps} nodeId={selectedNodeId} />
    case "collection-read": return <CollectionReadConfig {...configProps} />
    case "inspiration-read": return <InspirationReadConfig {...configProps} />
    case "competitor-read": return <CompetitorReadConfig {...configProps} />
    case "collection-write": return <CollectionWriteConfig {...configProps} />
    case "sub-workflow-input": return <SubWorkflowInputConfig {...configProps} />
    case "sub-workflow-output": return <SubWorkflowOutputConfig {...configProps} />
    case "sub-workflow": return <SubWorkflowConfig {...configProps} />
    case "component": return <ComponentConfig {...configProps} nodeId={selectedNodeId} />
    case "character": return <CharacterConfig {...configProps} nodeId={selectedNodeId} />
    case "face": return <FaceConfig {...configProps} />
    case "object": return <ObjectConfig {...configProps} nodeId={selectedNodeId!} />
    case "creature": return <CreatureConfig {...configProps} nodeId={selectedNodeId!} />
    case "location": return <LocationConfig {...configProps} nodeId={selectedNodeId!} />
    case "scene": return (
      <SceneConfig
        {...configProps}
        stageOutput={sceneImagesStage?.output as { match_cut_verdicts?: Record<string, import("@nodaro/shared/pipeline").MatchCutVerdict>; match_cut_break_pending?: string[] } | undefined}
      />
    )
    case "generative-pipeline": return <GenerativePipelineConfig {...configProps} />
    default: return null
  }
}

export function ConfigPanel() {
  const t = useT()
  const localizeNodeLabel = useLocalizeNodeLabel()
  const locale = useLocaleStore((s) => s.locale)
  const nodes = useWorkflowStore((s) => s.nodes)
  const edges = useWorkflowStore((s) => s.edges)
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const deleteEdge = useWorkflowStore((s) => s.deleteEdge)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const runFromHere = useWorkflowStore((s) => s.runFromHere)
  const variableDisplayMode = useWorkflowStore((s) => s.variableDisplayMode)
  const isReadOnly = useWorkflowStore((s) => s.isReadOnly)
  const [userId, setUserId] = useState<string | undefined>(undefined)

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUserId(user?.id ?? undefined)
    })
  }, [])

  const foundNode = nodes.find((n) => n.id === selectedNodeId)

  // Topology signature that EXCLUDES the selected node's own data. Editing the
  // selected node creates a fresh `nodes` array (and a new data object for that
  // node) on every keystroke; keying the heavy whole-graph BFS memos directly
  // on [nodes, edges] would re-run them all on each keystroke even though only
  // the selected node changed. We bump `topoVersion` only when `edges` change
  // or when ANY non-selected node's identity/type/data reference changes — so
  // the BFS memos still recompute when an UPSTREAM node's data changes
  // (liveRefMap reads upstream output via extractNodeOutput) but stay put while
  // the user types into the selected node. Zustand does immutable updates, so a
  // changed node always carries a new `data` reference (reference compare is
  // sufficient and cheap).
  const topoVersionRef = useRef(0)
  const prevTopoRef = useRef<{ edges: typeof edges; sig: ReadonlyArray<unknown> } | null>(null)
  const topoVersion = useMemo(() => {
    const sig: unknown[] = []
    for (const n of nodes) {
      if (n.id === selectedNodeId) continue
      sig.push(n.id, n.type, n.data)
    }
    const prev = prevTopoRef.current
    const changed =
      !prev ||
      prev.edges !== edges ||
      prev.sig.length !== sig.length ||
      sig.some((v, i) => v !== prev.sig[i])
    if (changed) {
      topoVersionRef.current += 1
      prevTopoRef.current = { edges, sig }
    }
    return topoVersionRef.current
  }, [nodes, edges, selectedNodeId])

  const liveSources = useMemo(() => {
    if (!selectedNodeId) return [] as SourceNodeInfo[]
    return getConnectedSources(selectedNodeId, edges, nodes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topoVersion, selectedNodeId])

  const liveNodeRefs = useMemo(() => {
    if (!selectedNodeId) return []
    return getUpstreamNodes(selectedNodeId, nodes, edges)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topoVersion, selectedNodeId])

  const liveRefMap = useMemo(() => {
    if (!selectedNodeId) return new Map<string, string>()
    return buildNodeRefMap(selectedNodeId, nodes, edges)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topoVersion, selectedNodeId])

  const liveHasDownstream = useMemo(() => {
    if (!selectedNodeId) return false
    return edges.some((e) => e.source === selectedNodeId)
  }, [selectedNodeId, edges])

  const liveFieldMappings: FieldMappings = useMemo(() => {
    if (!foundNode) return {}
    const d = foundNode.data as Record<string, unknown>
    return (d.fieldMappings as FieldMappings) ?? {}
  }, [foundNode])

  // Phase 1B.2: `expandSceneOpen` state removed along with SceneEditorModal —
  // the new SceneNode uses the pipeline panel for editing, not a legacy modal.
  const [expandDirectorOpen, setExpandDirectorOpen] = useState(false)
  const isMobile = useIsMobile()
  // The desktop drawer pins to the inline END — the edge the canvas toolbar
  // rail does NOT occupy (the rail sits at the inline start; both flip
  // together under RTL). Its off-screen slide has no logical form, so pick the
  // side by the live direction — never a `rtl:` variant.
  const isRtl = useAppDir() === "rtl"
  // `isExpanded` is sourced from the store so external code — e.g. picker-node
  // creation in workflow-canvas / node-toolbar — can open the panel in fullscreen
  // by calling `setConfigPanelFullscreen(true)`.
  const isExpanded = useWorkflowStore((s) => s.configPanelFullscreen)
  const setConfigPanelFullscreen = useWorkflowStore((s) => s.setConfigPanelFullscreen)
  const closeFullscreenSettings = useWorkflowStore((s) => s.closeFullscreenSettings)

  // Mobile bottom sheet: peek (collapsed) / expanded states with bidirectional drag
  const [sheetState, setSheetState] = useState<"peek" | "expanded">("peek")
  const dragStartY = useRef(0)
  const dragDelta = useRef(0)
  const dragStartState = useRef<"peek" | "expanded">("peek")
  const sheetRef = useRef<HTMLDivElement>(null)

  // Roving tabindex across the panel: each picker section (tablist, radiogroup,
  // tile grid) is ONE Tab stop — Tab jumps between sections, arrows move within.
  const rovingTabIndexRef = useMemo(() => createRovingTabIndexRef(), [])
  const panelBodyRef = useCallback((el: HTMLDivElement | null) => {
    rovingTabIndexRef(el)
    sheetRef.current = el
  }, [rovingTabIndexRef])

  // Reset to peek when node changes
  useEffect(() => {
    if (isMobile && selectedNodeId) setSheetState("peek")
  }, [isMobile, selectedNodeId])

  const handleSheetTouchStart = useCallback((e: ReactTouchEvent) => {
    dragStartY.current = e.touches[0].clientY
    dragDelta.current = 0
    dragStartState.current = sheetState
  }, [sheetState])

  const handleSheetTouchMove = useCallback((e: ReactTouchEvent) => {
    const dy = e.touches[0].clientY - dragStartY.current
    dragDelta.current = dy
    if (sheetRef.current) {
      if (dragStartState.current === "expanded" && dy > 0) {
        // Expanded: allow downward drag to collapse
        sheetRef.current.style.transform = `translateY(${dy}px)`
      } else if (dragStartState.current === "peek") {
        // Peek: allow upward drag (expand) or downward drag (dismiss)
        sheetRef.current.style.transform = `translateY(${dy}px)`
      }
    }
  }, [])

  const handleSheetTouchEnd = useCallback(() => {
    const dy = dragDelta.current
    const fromState = dragStartState.current

    if (fromState === "expanded") {
      if (dy > 60) setSheetState("peek")
    } else if (fromState === "peek") {
      if (dy < -60) {
        setSheetState("expanded")
      } else if (dy > 80) {
        useWorkflowStore.setState({ selectedNodeId: null })
      }
    }

    if (sheetRef.current) sheetRef.current.style.transform = ""
    dragDelta.current = 0
  }, [])

  // Group has no config panel — its title is edited inline on the node itself
  // (same UX rule as sticky-note: visual-only containers).
  const isVisible = !!foundNode && foundNode.type !== "sticky-note" && foundNode.type !== "group"
  const lastNodeRef = useRef(foundNode)
  if (foundNode) lastNodeRef.current = foundNode
  const displayNode = foundNode ?? lastNodeRef.current

  const frozenSourcesRef = useRef(liveSources)
  const frozenFieldMappingsRef = useRef(liveFieldMappings)
  const frozenHasDownstreamRef = useRef(liveHasDownstream)
  const frozenNodeRefsRef = useRef(liveNodeRefs)
  const frozenRefMapRef = useRef(liveRefMap)
  if (isVisible) {
    frozenSourcesRef.current = liveSources
    frozenFieldMappingsRef.current = liveFieldMappings
    frozenHasDownstreamRef.current = liveHasDownstream
    frozenNodeRefsRef.current = liveNodeRefs
    frozenRefMapRef.current = liveRefMap
  }
  const sources = isVisible ? liveSources : frozenSourcesRef.current
  const fieldMappings = isVisible ? liveFieldMappings : frozenFieldMappingsRef.current
  const hasDownstream = isVisible ? liveHasDownstream : frozenHasDownstreamRef.current
  const nodeRefs = isVisible ? liveNodeRefs : frozenNodeRefsRef.current
  const refMap = isVisible ? liveRefMap : frozenRefMapRef.current

  useEffect(() => {
    if (!isVisible) setConfigPanelFullscreen(false)
  }, [isVisible, setConfigPanelFullscreen])

  // Unmount-cleanup: configPanelFullscreen is a global Zustand flag that
  // OTHER components read (workflow-editor-main.tsx hides the floating
  // bottom action bar when it's true; workflow-canvas.tsx gates keyboard
  // shortcuts). If ConfigPanel unmounts while the flag is true — e.g.,
  // route change to a different workflow, editor remount — the flag would
  // leak into the next mount and the UI would render with no panel but
  // the bottom rail hidden / shortcuts dead.
  useEffect(() => {
    return () => {
      setConfigPanelFullscreen(false)
    }
  }, [setConfigPanelFullscreen])

  // Scroll-to-top on fullscreen entry. Without this, opening a fresh picker
  // inherits whatever scroll position the side-panel scroller had — pickers
  // that auto-open in fullscreen (addNodeAndOpenPicker) would land halfway
  // down the tile grid, and the Maximize2 toggle would keep the prior offset
  // instead of giving the wider modal a clean top-aligned view. Re-fires when
  // the selected node changes too so opening a different node in fullscreen
  // doesn't carry over the previous node's offset.
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isExpanded && scrollRef.current) {
      scrollRef.current.scrollTop = 0
    }
  }, [isExpanded, selectedNodeId])

  const update = useCallback((data: Record<string, unknown>) => {
    if (!selectedNodeId) return
    updateNodeData(selectedNodeId, data)
  }, [selectedNodeId, updateNodeData])


  const handleMapField = useCallback((field: string, sourceNodeId: string | null) => {
    const current = { ...fieldMappings }
    if (sourceNodeId === null) {
      const { [field]: _, ...rest } = current
      update({ fieldMappings: rest })
    } else {
      update({ fieldMappings: { ...current, [field]: { sourceNodeId } } })
    }
  }, [fieldMappings, update])

  const removeLoopColumnEdges = useCallback((colHandleId: string) => {
    const targetHandle = `${colHandleId}_in`
    const edgesToRemove = edges.filter(
      (e) => e.target === selectedNodeId && e.targetHandle === targetHandle,
    )
    for (const edge of edgesToRemove) {
      deleteEdge(edge.id)
    }
  }, [edges, selectedNodeId, deleteEdge])

  // useMemo must be called unconditionally (before any early return) to satisfy React's rules of hooks
  const configProps = useMemo(
    () => ({
      data: (displayNode?.data ?? {}) as any,
      onUpdate: update,
      sources,
      fieldMappings,
      onMapField: handleMapField,
      nodes,
      // As the run reads them: a wire leaving a Teleport Receive is the wire
      // leaving the node feeding its Send (@nodaro/render-rules teleport-bypass.ts).
      // Per-wire keys and deletions go through `drawnSourceId`, never `edge.source`.
      edges: carriedEdges(nodes, edges),
      nodeRefs,
      refMap,
      variableDisplayMode,
      onRemoveColumnEdges: removeLoopColumnEdges,
    }),
    [displayNode?.data, update, sources, fieldMappings, handleMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, removeLoopColumnEdges]
  )

  // Multi-provider sum + repeat count for the GenerateButton's displayed total.
  // Hooks called unconditionally with safe defaults when no node is selected.
  const _earlyType = displayNode?.type as string | undefined
  const _earlyData = (displayNode?.data ?? {}) as Record<string, unknown>
  const _isMultiProviderNode = _earlyType === "generate-image"
    && Array.isArray(_earlyData.providers)
    && (_earlyData.providers as unknown[]).length >= 2
  const _providersForSum = _isMultiProviderNode ? (_earlyData.providers as readonly string[]) : []
  const _providerSum = useProvidersCreditsSum(_providersForSum, _earlyData)
  // A metered LLM node: its two price ids in one batch (the metered key and the
  // tier id). Subscribing re-renders the panel when the answer lands, so the
  // Run button below re-reads `getModelIdentifier` — the key, shown `≈N`, once
  // the server marked it an estimate; the tier id under the rollback.
  const _llmPriceIdsList = useMemo(() => {
    const ids = displayNode ? llmNodePriceIds(displayNode) : undefined
    return ids ? [ids] : []
  }, [displayNode])
  useLlmPrices(_llmPriceIdsList)
  // A use-case node (any type): its chain on its real source plus its fee —
  // the node's own pill figure — never the bare fee its credit id names.
  const _usecaseCredits = useUseCaseCredits(isUseCaseNodeType(_earlyType) && displayNode ? displayNode.id : "")
  // A per-unit node (minutes of a render, seconds of a retake, …): its model
  // cost is a RATE, so the Run button prices every unit it will reserve — as
  // the server's price for the whole run (lib/unit-quote.ts), never the
  // one-unit price × the units. This is a SINGLE-node run, so nothing upstream
  // re-plans and the persisted upstream result is exactly what renders.
  // Priced on the wires the run reads: through a Teleport pair, the wire leaving
  // its Receive is the wire feeding its Send (a wired reference video moves a
  // Seedance price to its -ref ladder), exactly as configProps.edges above.
  const _pricedEdges = useMemo(() => carriedEdges(nodes, edges), [nodes, edges])
  const _units = displayNode ? getExactPricingUnits(displayNode, nodes, _pricedEdges, NO_RERUNS) : 1
  const _unitRateId = displayNode && _units !== 1 ? getModelIdentifier(displayNode, _pricedEdges, nodes) : undefined
  const _unitQuote = useUnitQuote(_unitRateId, _units)
  // A Seedance run with reference video(s): the server's quote from the probed
  // clips, exactly as the node prices it (never the -ref row, below the reserve).
  const _videoPrice = useNodeVideoPrice(displayNode?.id ?? "", 0)
  // Kling 4.0 HDR: the add-on's own row on top of the clip's, as the run holds both (and as the node's pill shows).
  const _hdrAddonId = displayNode ? hdrAddonCreditIdOf(displayNode) : undefined
  const _hdrAddonCredits = useModelCredits(_hdrAddonId, 0)
  const _hdrClipCredits = useModelCredits(_hdrAddonId && displayNode ? getModelIdentifier(displayNode, _pricedEdges, nodes) : undefined, 0)
  const _repeatMultiplier = (_earlyType && REPEATABLE_NODE_TYPES.has(_earlyType)
    ? getEffectiveRepeatCount(_earlyData)
    : 1) * (_unitRateId !== undefined && _unitQuote === undefined ? Math.ceil(_units) : 1)

  if (!displayNode) {
    // On mobile, render nothing when no node selected (bottom sheet simply gone)
    if (isMobile) return null
    return (
      <div className={`absolute inset-0 z-10 bg-white dark:bg-[#1E1E1E] shadow-2xl flex flex-col sm:inset-auto sm:top-0 sm:end-0 sm:h-full sm:w-96 sm:border-s border-gray-200 dark:border-[#2D2D2D] transition-transform duration-200 ease-in-out ${isRtl ? "-translate-x-full" : "translate-x-full"} pointer-events-none`} />
    )
  }

  const selectedNode = displayNode
  const nodeType = selectedNode.type as string
  const nodeData = selectedNode.data as Record<string, unknown>
  // Locks run-affecting config (model, resolution, prompt, pickers, …) while
  // the node is executing or initiating. Name / results / run buttons / the
  // fullscreen toggle stay interactive — see the fieldset around NodeTypeConfig.
  const isNodeRunning =
    nodeData.executionStatus === "running" || nodeData.executionStatus === "pending"
  // Engine-parity Run gate for an image-required video model with no image
  // wired — see frontend/src/lib/video-image-gate.ts. No-op for every other
  // node type (the predicate itself checks `type === "generate-video"`).
  const imageGateBlocked = videoImageGateBlocked(
    selectedNode as { id: string; type?: string; data?: Record<string, unknown> } | undefined,
    edges,
  )

  // Cross-cutting preset dropdown — one component, reads its node from the store by id. Self-hides
  // for nodes with no portable config (and asset/structural nodes). Placed below the heading in the
  // side panel; inline "on the side" of the header row in fullscreen.
  const presetDropdown = <PresetDropdown nodeId={selectedNode.id} variant="panel" />

  // --- Shared content for both desktop and mobile ---
  const panelHeader = (
    <div className="flex flex-col border-b border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] shrink-0">
      <div className="flex items-center justify-between px-4 py-3">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-gray-700 dark:text-[#ff0073]">
          {t("configPanel.nodeSettingsTitle", { name: localizeNodeLabel(nodeTypeDefaultLabel(nodeType)) })}
        </h3>
        <div className="flex items-center gap-2">
          {/* Fullscreen: preset dropdown on the side (inline in the header row). */}
          {isExpanded && <div className="w-56">{presetDropdown}</div>}
          <NodeDocsPill nodeType={nodeType} nodeLabel={localizeNodeLabel(nodeTypeDefaultLabel(nodeType))} />
          {!isMobile && (
            <Button
              variant="ghost"
              size="icon"
              className="text-gray-400 dark:text-[#64748B] hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]"
              onClick={() => {
                // Read from the store imperatively so rapid double-clicks in
                // the same React batch still toggle correctly — `isExpanded`
                // from the selector is captured at render time, so two clicks
                // before the next render would both write the same value and
                // collapse to a single toggle. Mirrors the prior local-state
                // `setIsExpanded(v => !v)` functional-updater behavior.
                const current = useWorkflowStore.getState().configPanelFullscreen
                setConfigPanelFullscreen(!current)
              }}
              title={isExpanded ? t("configPanel.collapseToSide") : t("configPanel.expandFullScreen")}
              aria-label={isExpanded ? t("configPanel.collapsePanel") : t("configPanel.expandPanel")}
            >
              {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          )}
          {isExpanded ? (
            // Fullscreen: a prominent text "Close" button reads as the
            // primary exit affordance — the small X icon was easy to miss
            // against the wider modal chrome.
            <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={(e) => { e.stopPropagation(); closeFullscreenSettings() }}>
              {t("common.close")}
            </Button>
          ) : (
            <Button variant="ghost" size="icon" className="text-gray-400 dark:text-[#64748B] hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]" onClick={() => useWorkflowStore.setState({ selectedNodeId: null })} aria-label={t("configPanel.closePanel")}>
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {/* Side panel: preset dropdown on its own row, just below the node-type heading. */}
      {!isExpanded && <div className="px-4 pb-3">{presetDropdown}</div>}
    </div>
  )

  // --- Desktop: side panel (unchanged) ---
  const panelContent = (
    <div className={isExpanded
      ? "fixed inset-0 z-50 flex items-center justify-center"
      : isMobile
        ? `fixed bottom-0 inset-x-0 z-50 transition-transform duration-200 ease-in-out ${isVisible ? "translate-y-0" : "translate-y-full pointer-events-none"}`
        : `absolute inset-0 z-10 bg-white dark:bg-[#1E1E1E] shadow-2xl flex flex-col sm:inset-auto sm:top-0 sm:end-0 sm:h-full sm:w-96 sm:border-s border-gray-200 dark:border-[#2D2D2D] ${isVisible && !isExpanded ? "transition-transform duration-200 ease-in-out translate-x-0" : "hidden"}`
    }>
      {isExpanded && (
        <div aria-hidden="true" className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={(e) => { e.stopPropagation(); closeFullscreenSettings() }} />
      )}
      <div className={isExpanded
        ? "relative w-full max-w-[900px] max-h-[90vh] mx-4 bg-white dark:bg-[#1E1E1E] rounded-xl shadow-2xl border border-gray-200 dark:border-[#2D2D2D] flex flex-col overflow-hidden min-h-0"
        : isMobile
          ? `bg-white dark:bg-[#1E1E1E] rounded-t-2xl shadow-2xl flex flex-col transition-[max-height] duration-300 ease-in-out ${sheetState === "expanded" ? "max-h-[70vh]" : "max-h-[15vh]"} min-h-0`
          : "flex flex-col h-full min-h-0"
      }
        ref={panelBodyRef}
        // Not a control: its key and double-click handlers only catch what
        // bubbles up from the controls inside it (jsx-a11y's documented use
        // of role="presentation" for a delegating container).
        role="presentation"
        // Marker consumed by workflow-canvas's document-level shortcut handler:
        // keydown events originating inside the panel are the panel's to handle
        // (tile grids, tabs, selects) — the canvas must not hijack them.
        data-config-panel-body="true"
        // Delegated ARIA keyboard nav: any picker inside the panel using
        // role="tablist"/"tab" or role="radiogroup|group" with radio/checkbox
        // tile buttons gets arrow-key navigation with zero per-picker wiring.
        onKeyDown={handleConfigPanelNavKeyDown}
        // Delegate dblclick on the fullscreen modal: when the target is a
        // role="radio"/role="checkbox" tile button anywhere inside (custom
        // pickers like Lens, Framing, Animal, Camera Motion, Person,
        // Styling, etc. don't go through DimensionTileGrid but they all
        // share this role convention on their tiles), close the modal.
        // DimensionTileGrid handles its own dblclick + stopPropagation so
        // its events don't reach here — that's deliberate: it owns the
        // override path used inside a sub-Dialog (modal browser) to close
        // the dialog instead of the panel underneath.
        onDoubleClick={isExpanded && isTileGridPickerType(nodeType) ? (e) => {
          const el = e.target as HTMLElement | null
          if (!el) return
          const tile = el.closest('button[role="radio"], button[role="checkbox"]')
          if (tile) closeFullscreenSettings()
        } : undefined}
      >
        {/* Mobile drag handle + peek header */}
        {isMobile && (
          <div
            className="shrink-0 cursor-grab touch-manipulation"
            onTouchStart={handleSheetTouchStart}
            onTouchMove={handleSheetTouchMove}
            onTouchEnd={handleSheetTouchEnd}
          >
            <div className="flex justify-center pt-2 pb-1">
              <div className="w-10 h-1 rounded-full bg-gray-300 dark:bg-gray-600" />
            </div>
            <div className="flex items-center justify-between px-4 pb-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-400 dark:text-[#64748B]">
                  {localizeNodeLabel(nodeTypeDefaultLabel(nodeType))}
                </span>
                <span className="text-sm font-medium text-gray-900 dark:text-white truncate">
                  {localizeNodeLabel((selectedNode.data as { label: string }).label)}
                </span>
              </div>
              <Button variant="ghost" size="icon" className="shrink-0 h-7 w-7 text-gray-400 dark:text-[#64748B]" onClick={() => useWorkflowStore.setState({ selectedNodeId: null })} aria-label={t("configPanel.closePanel")}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
        {!isMobile && panelHeader}

      {(!isMobile || sheetState === "expanded") && (
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F8FAFC] dark:bg-[#121212]">
        <div className="flex flex-col gap-5 p-4">
          <div className="rounded-xl border border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] p-3 shadow-sm">
            <Label htmlFor="node-label" className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("configPanel.label")}</Label>
            {/* Shows the localized default (like the canvas header); a typed
                name persists verbatim, and typing the localized default back
                restores the English default — see config-panel-label.ts. */}
            <Input
              id="node-label"
              value={nodeLabelFieldValue((selectedNode.data as { label: string }).label, locale)}
              onChange={(e) => update({ label: nodeLabelFieldCommit(e.target.value, nodeTypeDefaultLabel(nodeType), locale) })}
              className="mt-2 bg-[#F8FAFC] dark:bg-[#121212] border-gray-200 dark:border-[#2D2D2D] text-gray-900 dark:text-[#E2E8F0] focus:border-[#ff0073] focus:ring-[#ff0073]/20"
            />
          </div>

          {sources.length > 0 && (
            <div className="text-xs text-gray-500 dark:text-[#94A3B8] bg-gray-100 dark:bg-[#2D2D2D] rounded-lg px-3 py-2 border border-gray-200 dark:border-[#2D2D2D]">
              <span className="font-medium">
                {sources.length === 1
                  ? t("configPanel.connectedSourcesOne")
                  : t("configPanel.connectedSourcesMany", { count: sources.length })}
              </span>
              {": "}
              {sources.map((s) => localizeNodeLabel(s.label)).join(", ")}
            </div>
          )}

          <Separator />

          {/* Node-type-specific config. In fullscreen, expose a "commit"
              channel via context so DimensionTileGrid (used by Pose, Mood,
              Person, Styling, etc.) closes the modal on a double-click pick.
              Side-panel mode leaves the context null — double-click is a
              no-op there, which matches the surrounding-non-tile picker UX. */}
          {/* While the node runs, lock the run-affecting parameters (model,
              resolution, prompt, pickers, …) — these all live inside
              NodeTypeConfig. The node name, Results Gallery (replacing the
              selected output), run/stop buttons, and the fullscreen toggle are
              rendered OUTSIDE this fieldset, so they stay interactive.
              Read-only (Studio/shared) workflows lock the same body: native
              form controls go inert via the disabled fieldset (custom Radix
              controls can still focus, but `updateNodeData` is already gated
              for read-only so edits can't persist). */}
          {/* A node an assistant made in an MCP conversation: where it came from, first —
              outside the fieldset, so its Details open while the node runs too. */}
          <McpProvenanceSection data={nodeData} />
          <fieldset
            disabled={isNodeRunning || isReadOnly}
            className="border-0 p-0 m-0 min-w-0 disabled:opacity-70 disabled:pointer-events-none"
          >
            {/* The node + graph the panel is editing, for any config-panel
                descendant that must compose EXACTLY what the node injects
                downstream. PromptInjectionPreview reads it to run the node
                through `getParameterPromptHint` (the DAG/orchestrator's own
                function) instead of re-deriving the fragment from a bare
                catalog id — which ignored `data.hintMode` — and to render the
                shared Full / Compact lever. Provided once here so every picker
                panel, present and future, is covered with no per-panel work. */}
            {/* The node type, for the docs links inside the node's config
                (the model picker's "Compare models"). */}
            <NodeDocsTypeContext.Provider value={nodeType}>
            <ParameterPreviewContext.Provider value={{ node: selectedNode, nodes, edges }}>
              {/* The picker grid pictures its options the way this node is
                  set (real render / illustration), and the switch above the
                  grid writes the node — so grid and canvas card never differ. */}
              <NodeLookPreviewStyleScope nodeId={selectedNodeId ?? undefined} nodeType={nodeType} data={nodeData}>
              {/* Fields a wired Generation Settings node sets show as wired in every MappableField. */}
              <WiredSettingsScope nodeId={selectedNodeId ?? ""} nodeType={nodeType} data={nodeData as Record<string, unknown>}>
              {isExpanded ? (
                <TileCommitContext.Provider value={{ commit: closeFullscreenSettings }}>
                  <NodeTypeConfig
                    nodeType={nodeType}
                    nodeData={nodeData}
                    configProps={configProps}
                    updateNodeData={updateNodeData}
                    onExpandDirector={() => setExpandDirectorOpen(true)}
                    update={update}
                    selectedNodeId={selectedNodeId ?? undefined}
                    displayedNodeId={selectedNode.id}
                  />
                </TileCommitContext.Provider>
              ) : (
                <NodeTypeConfig
                  nodeType={nodeType}
                  nodeData={nodeData}
                  configProps={configProps}
                  updateNodeData={updateNodeData}
                  onExpandDirector={() => setExpandDirectorOpen(true)}
                  update={update}
                  selectedNodeId={selectedNodeId ?? undefined}
                  displayedNodeId={selectedNode.id}
                />
              )}
              </WiredSettingsScope>
              </NodeLookPreviewStyleScope>
            </ParameterPreviewContext.Provider>
            </NodeDocsTypeContext.Provider>
            {/* Prompt Injection — opt out of auto-injecting Look / Elements.
               Renders only for nodes with a look/cinematography or elements
               handle (gated inside the component). */}
            <PromptInjectionSection
              nodeType={nodeType}
              nodeData={nodeData}
              selectedNodeId={selectedNodeId ?? undefined}
              updateNodeData={updateNodeData}
            />
            {/* Pre & post text — optional promptPrefix / promptSuffix wrapped around
                the prompt at run time (settings-only; gated inside the component). */}
            <PromptAffixSection
              nodeType={nodeType}
              nodeData={nodeData}
              selectedNodeId={selectedNodeId ?? undefined}
              updateNodeData={updateNodeData}
            />
          </fieldset>

          <Separator />

          {/* Results Gallery — shown before run buttons for result-producing nodes.
              It reads the results, the selected one and the medium from the
              node's data itself (renders nothing while there are no results). */}
          {RESULT_PRODUCING_TYPES.has(nodeType) && (
            <ResultsGallery nodeId={selectedNodeId} nodeType={nodeType} nodeData={nodeData} onUpdate={update} />
          )}

          {REPEATABLE_NODE_TYPES.has(nodeType) && (
            <div className="flex items-center gap-2 pt-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap">{t("configPanel.repeat")}</span>
              <input
                type="number"
                min={1}
                max={20}
                step={1}
                value={getEffectiveRepeatCount(nodeData as Record<string, unknown>)}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10)
                  update({ repeatCount: isNaN(val) || val <= 1 ? undefined : Math.min(val, 20) })
                }}
                className="w-14 h-7 rounded border border-border bg-background text-center text-sm font-mono"
              />
              <span className="text-xs text-muted-foreground">{t("configPanel.times")}</span>
            </div>
          )}

          <div className="flex flex-col gap-2 pt-2">
            {/* Tile-grid pickers in fullscreen hide the Run button (pickers
                emit a prompt fragment via fieldMappings — they never execute,
                so a Run action is meaningless). Delete stays available next
                to Close so the user can dismiss a just-auto-opened picker
                without first leaving fullscreen to find the node on the
                canvas. text-prompt / tone (registered as picker node types
                for handle compatibility) keep the normal rail because their
                config UI is a plain Input/Textarea, not a tile grid. */}
            {isExpanded && isTileGridPickerType(nodeType) ? (
              <div className="flex flex-col gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={(e) => { e.stopPropagation(); closeFullscreenSettings() }}
                >
                  {t("common.close")}
                </Button>
              </div>
            ) : (
              <>
                {!isReadOnly && GENERATE_BUTTON_TYPES.has(nodeType) && (
                  <GenerateButton
                    onClick={() => runSingleNode?.(selectedNode.id)}
                    modelIdentifier={getModelIdentifier(selectedNode, _pricedEdges, nodes)}
                    userId={userId ?? ""}
                    label={t("configPanel.runThisNode")}
                    isRunning={nodeData.executionStatus === "running"}
                    // A Speaker View whose price is withdrawn (priced since C4) has
                    // no price: the button says so and does not run.
                    disabled={imageGateBlocked || (nodeType === "speaker-view" && !SPEAKER_VIEW_PRICED)}
                    disabledReason={
                      imageGateBlocked
                        ? t("node.imageRequiredHint", { model: (nodeData.provider as string | undefined) ?? "" })
                        : nodeType === "speaker-view" && !SPEAKER_VIEW_PRICED
                          ? t("speakerView.notPriced")
                          : undefined
                    }
                    creditOverride={runButtonCreditOverride(_videoPrice,
                      isUseCaseNodeType(nodeType)
                        ? _usecaseCredits
                        : nodeType === "component"
                        ? (nodeData.estimatedCredits as number) || undefined
                        : _isMultiProviderNode && _providerSum > 0
                          ? _providerSum
                          : _hdrAddonId && _hdrAddonCredits > 0 && _hdrClipCredits > 0
                            ? _hdrClipCredits + _hdrAddonCredits
                            : _unitQuote,
                    )}
                    multiplier={_repeatMultiplier}
                  />
                )}

                {!isReadOnly && RUN_BUTTON_TYPES.has(nodeType) && (
                  <button
                    type="button"
                    onClick={() => runSingleNode?.(selectedNode.id)}
                    disabled={nodeData.executionStatus === "running"}
                    className={`w-full flex items-center justify-center gap-2 h-10 rounded-lg font-medium disabled:opacity-50 ${RUN_BUTTON_CLASS}`}
                  >
                    {nodeData.executionStatus === "running"
                      ? <Loader2 className="w-4 h-4 animate-spin" />
                      : <Play className="w-4 h-4" />
                    }
                    {nodeData.executionStatus === "running" ? t("configPanel.running") : t("common.run")}
                  </button>
                )}

                {!isReadOnly && RUN_FROM_HERE_TYPES.has(nodeType) && (
                  <button
                    type="button"
                    onClick={() => runFromHere?.(selectedNode.id)}
                    disabled={nodeData.executionStatus === "running"}
                    className={`w-full flex items-center justify-center gap-2 h-10 rounded-lg font-medium disabled:opacity-50 ${RUN_BUTTON_CLASS}`}
                    title={t("configPanel.runFromHereTooltip")}
                  >
                    {nodeData.executionStatus === "running"
                      ? <Loader2 className="w-4 h-4 animate-spin" />
                      : <FastForward className="w-4 h-4" />
                    }
                    {nodeData.executionStatus === "running" ? t("configPanel.running") : t("node.runFromHere")}
                  </button>
                )}

                {!isReadOnly && hasDownstream && !RUN_FROM_HERE_TYPES.has(nodeType) && (
                  <button
                    type="button"
                    onClick={() => runFromHere?.(selectedNode.id)}
                    disabled={nodeData.executionStatus === "running" || nodeData.executionStatus === "pending"}
                    className="w-full flex items-center justify-center gap-2 h-9 rounded-lg text-xs font-medium border border-[#ff0073]/30 text-primary-ink hover:bg-[#ff0073]/10 disabled:opacity-50 transition-colors"
                    title={t("configPanel.runFromHereTooltip")}
                  >
                    <FastForward className="w-3.5 h-3.5" />
                    {t("node.runFromHere")}
                  </button>
                )}

                {(() => {
                  const d = nodeData
                  const listResults = d.__listResults as string[] | undefined
                  const listInputs = d.__listInputs as string[] | undefined
                  // Only show iteration results when fan-out data exists AND the
                  // node still has visible results (user may have deleted them).
                  if (!listResults || !iterationResultsShown(nodeType, d)) return null
                  return (
                    <IterationResultsPanel
                      nodeId={selectedNode.id}
                      nodeType={nodeType}
                      listResults={listResults}
                      listInputs={listInputs ?? []}
                    />
                  )
                })()}

              </>
            )}
          </div>
          {/* Presentation display settings */}
          {!!(nodeData.presentationInput || nodeData.presentationOutput) && (
            <div className="rounded-xl border border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] p-3 shadow-sm">
              <PresentationDisplayConfig
                display={nodeData.presentationDisplay as PresentationDisplay ?? {}}
                onChange={(d) => updateNodeData(selectedNodeId!, { presentationDisplay: d })}
                showElementSize={nodeType !== "text-prompt"}
                viewModes={nodeType === "list" ? [{ value: "cards", label: t("configPanel.viewCards") }, { value: "table", label: t("configPanel.viewTable") }] : undefined}
              />
            </div>
          )}

          {/* Safe area padding for mobile bottom sheet */}
          {isMobile && <div className="h-[env(safe-area-inset-bottom)]" />}
        </div>
      </div>
      )}
      {/* Phase 1B.2: legacy SceneEditorModal removed — new SceneNode is
          pipeline-managed (see Section L's pipeline panel + Section H's
          storyboard view). The expandSceneOpen state is retained as dead
          state until the legacy scene-editor-modal.tsx cleanup pass. */}
      {KLING3_DIRECTOR_TYPES.has(nodeType) && expandDirectorOpen && (
        <Suspense fallback={null}>
          <Kling3DirectorModal
            isOpen={expandDirectorOpen}
            onClose={() => setExpandDirectorOpen(false)}
            nodeId={selectedNode.id}
          />
        </Suspense>
      )}
      </div>
    </div>
  )

  return panelContent
}
