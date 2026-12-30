"use client"

import { useStoredImageSizesVersion } from "@/hooks/use-stored-image-sizes-version"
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
import { nodeRunCount } from "@/components/editor/workflow-editor/node-run-count"
import { useUnlikeRunsOf } from "@/hooks/use-unlike-runs-credits"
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
import { useComponentCredits } from "@/hooks/use-component-credits"
import { useSeveralModelsPriceIds } from "@/hooks/use-several-models-price-ids"
import { nodeOf } from "@/lib/workflow-node"
import { RUN_BUTTON_CLASS } from "@/lib/run-button-style"
import { videoImageGateBlocked } from "@/lib/video-image-gate"
import { isTiktokPost, tiktokPostProblem } from "@/lib/tiktok-post"
import { useProvidersCreditsSum } from "@/ee/hooks/use-providers-credits-sum"
import { createClient } from "@/lib/supabase"
// @registry-enumerates lists the autoExecute types of NODE_DEFINITIONS (and renders a unit panel by type, UNIT_CONFIGS[nodeType])
import { UNIT_CONFIGS } from "@/nodes/_generated/configs"
import type { UnitConfigKit, UnitConfigPanel } from "@/nodes/exec-kit"
import { pipelinesApi } from "@/lib/pipelines-api"
import {
  NODE_DEFINITIONS,
  type AnyWorkflowNode,
  type WorkflowNodeOf,
  type WorkflowNodeIn,
  type UnitNodeDataByType,
  type FieldMappings,
  type PresentationDisplay,
} from "@/types/nodes"
import { PresentationDisplayConfig } from "./config-panels/presentation-display-config"
import type { ConfigProps } from "./config-panels/types"
import { PresetDropdown } from "./config-panels/node-preset-dropdown"
import { KLING_VIDEO_NODE_TYPES } from "./config-panels/kling-settings"
import { PromptInjectionSection } from "./config-panels/prompt-injection-section"
import { PromptAffixSection } from "./config-panels/prompt-affix-section"
import { ParameterPreviewContext } from "./config-panels/parameter-preview-context"
// A scene node's panel is SceneNodeConfig (`./config-panels/scene-node-config`):
// the Scene Director's panel, or the legacy `./scene-config` for a legacy scene.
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
  SceneNodeConfig,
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

/** What every panel gets beside its node's data (the data is passed per case, typed by the node's type). */
type PanelBaseProps = Omit<ConfigProps<unknown>, "data"> & { readonly onRemoveColumnEdges: (colHandleId: string) => void }

/** The node units' types (UNIT_CONFIGS holds the panel of each unit that has one). */
type UnitPanelType = keyof typeof UNIT_CONFIGS
/** A node whose unit has its own panel (the aggregate has a null prototype, so `in` sees only units). */
const isUnitNode = (node: AnyWorkflowNode): node is WorkflowNodeIn<UnitPanelType> => node.type in UNIT_CONFIGS

/** A node unit's own panel (frontend/src/nodes/<type>/config.tsx), handed its own node's data. */
function UnitConfigBody<K extends UnitPanelType>({ node, base, kit, nodeId }: {
  readonly node: WorkflowNodeOf<K>
  readonly base: PanelBaseProps
  readonly kit: UnitConfigKit
  readonly nodeId: string
}) {
  const Panel: UnitConfigPanel<UnitNodeDataByType[K]> | undefined = UNIT_CONFIGS[node.type]
  return Panel ? <Panel {...base} data={node.data} kit={kit} nodeId={nodeId} /> : null
}

/** Extracted to isolate type checking scope — TS JSX children inference limit */
function NodeTypeConfig({ node, nodeData, configProps: base, updateNodeData, onExpandDirector, selectedNodeId, displayedNodeId }: {
  /** The node the panel shows, typed by its type: each case below reads its own node's data. */
  node: AnyWorkflowNode
  nodeData: Record<string, unknown>
  configProps: PanelBaseProps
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
  const nodeType = node.type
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
  if (isUnitNode(node)) return <UnitConfigBody node={node} base={base} kit={unitConfigKit} nodeId={displayedNodeId} />

  switch (node.type) {
    case "text-prompt": return <TextPromptConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "list":
      return <LoopConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "upload-image": return <UploadImageConfig {...base} data={node.data} />
    case "upload-video": return <UploadVideoConfig {...base} data={node.data} />
    case "upload-audio": return <UploadAudioConfig {...base} data={node.data} />
    case "rss-feed": return <RSSFeedConfig {...base} data={node.data} />
    case "youtube-video": return <YouTubeVideoConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "web-scrape": return <WebScrapeConfig {...base} data={node.data} />
    case "site-capture": return <SiteCaptureConfig {...base} data={node.data} />
    case "meta-ads-scrape": return <MetaAdsScrapeConfig {...base} data={node.data} />
    case "instagram-scrape": return <InstagramScrapeConfig {...base} data={node.data} />
    case "social-search": return <SocialSearchConfig {...base} data={node.data} />
    case "video-analysis": return <VideoAnalysisConfig {...base} data={node.data} />
    case "video-audit": return <VideoAuditConfig {...base} data={node.data} />
    case "reference-audio": return <ReferenceAudioConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "webhook-trigger": return <WebhookTriggerConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "schedule-trigger": return <ScheduleTriggerConfig {...base} data={node.data} />
    case "tone": return <ToneConfig {...base} data={node.data} />
    case "style-guide": return <StyleGuideConfig {...base} data={node.data} />
    case "provider": return <ProviderConfig {...base} data={node.data} />
    case "scene-count": return <SceneCountConfig {...base} data={node.data} />
    case "duration": return <DurationConfig {...base} data={node.data} />
    case "aspect-ratio": return <AspectRatioConfig {...base} data={node.data} />
    case "motion": return <MotionConfig {...base} data={node.data} />
    case "camera-motion": return <CameraMotionConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "music-genre": return <MusicGenreConfig {...base} data={node.data} />
    case "music-mood": return <MusicMoodConfig {...base} data={node.data} />
    case "instrumentation": return <InstrumentationConfig {...base} data={node.data} />
    case "voice-character": return <VoiceCharacterConfig {...base} data={node.data} />
    case "voice-delivery": return <VoiceDeliveryConfig {...base} data={node.data} />
    case "framing": return <FramingConfig {...base} data={node.data} />
    case "lens": return <LensConfig {...base} data={node.data} />
    case "camera-format": return <CameraFormatConfig {...base} data={node.data} />
    case "lighting": return <LightingConfig {...base} data={node.data} />
    case "color-look": return <ColorLookConfig {...base} data={node.data} />
    case "atmosphere": return <AtmosphereConfig {...base} data={node.data} />
    case "action-fx": return <ActionFxConfig {...base} data={node.data} />
    case "style": return <StyleConfig {...base} data={node.data} />
    case "setting": return <SettingConfig {...base} data={node.data} />
    case "loop-subject": return <LoopSubjectConfig {...base} data={node.data} />
    case "person": return <PersonConfig {...base} data={node.data} />
    case "mood": return <MoodConfig {...base} data={node.data} />
    case "photographer": return <PhotographerConfig {...base} data={node.data} />
    case "aesthetic": return <AestheticConfig {...base} data={node.data} />
    case "era": return <EraConfig {...base} data={node.data} />
    case "pose": return <PoseConfig {...base} data={node.data} />
    case "styling": return <StylingConfig {...base} data={node.data} />
    case "material": return <MaterialConfig {...base} data={node.data} />
    case "animal": return <AnimalConfig {...base} data={node.data} />
    case "vehicle": return <VehicleConfig {...base} data={node.data} />
    case "weapon": return <WeaponConfig {...base} data={node.data} />
    case "furniture": return <FurnitureConfig {...base} data={node.data} />
    case "photo-genre": return <PhotoGenreConfig {...base} data={node.data} />
    case "backdrop": return <BackdropConfig {...base} data={node.data} />
    case "held-prop": return <HeldPropConfig {...base} data={node.data} />
    case "temporal": return <TemporalConfig {...base} data={node.data} />
    case "exposure-settings": return <ExposureSettingsConfig {...base} data={node.data} />
    case "render-quality": return <RenderQualityConfig {...base} data={node.data} />
    case "composition-effects": return <CompositionEffectsConfig {...base} data={node.data} />
    case "post-process-effects": return <PostProcessEffectsConfig {...base} data={node.data} />
    case "transition": return <TransitionConfig {...base} data={node.data} />
    case "character-fx": return <CharacterFxConfig {...base} data={node.data} />
    case "character-motion": return <CharacterMotionConfig {...base} data={node.data} />
    case "generate-script": return <GenerateScriptConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "generate-image": return <GenerateImageConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "modify-image": return <ModifyImageConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "upscale-image": return <UpscaleImageConfig {...base} data={node.data} />
    case "remove-background": return <RemoveBackgroundConfig {...base} data={node.data} />
    case "generate-mask": return <GenerateMaskConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "paint-mask": return <PaintMaskConfig {...base} data={node.data} nodeId={selectedNodeId} />
    // ImageToVideoConfig dispatches the kling-3.0 provider to the
    // (lazy-loaded) Kling3StudioConfig internally — no separate branch needed
    // here, which keeps the studio panel in a single on-demand chunk.
    // This panel and the two below are keyed by their node: each remembers the model it last saw, and a node on
    // another one selected right after it is opened, not switched to that model.
    case "image-to-video": return <ImageToVideoConfig key={displayedNodeId} {...base} data={node.data} onUpdateNode={updateNodeData} nodeId={selectedNodeId} />
    case "video-to-video": return <VideoToVideoConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "switchx": return <SwitchXConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "text-to-video": return (
      <>
        <TextToVideoConfig key={displayedNodeId} {...base} data={node.data} nodeId={selectedNodeId} />
        {node.data.provider === "kling-3.0" && (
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
        <GenerateVideoConfig key={displayedNodeId} {...base} data={node.data} onUpdateNode={updateNodeData} nodeId={selectedNodeId} />
        {node.data.provider === "kling-3.0" && (
          <Button variant="outline" className="w-full mt-2" onClick={onExpandDirector}>
            <Maximize2 className="w-4 h-4 me-2" />
            {t("configPanel.expandDirector")}
          </Button>
        )}
      </>
    )
    case "generate-video-pro": return <GenerateVideoProConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "edit-video-pro": return <EditVideoProConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "text-to-speech": return <TextToSpeechConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "qa-check": return <QACheckConfig {...base} data={node.data} />
    case "image-critic": return <ImageCriticConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "generate-music": return <GenerateMusicConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "text-to-audio": return <TextToAudioConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "audio-isolation": return <AudioIsolationConfig {...base} data={node.data} />
    case "text-to-dialogue": return <TextToDialogueConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "voice-changer": return <VoiceChangerConfig {...base} data={node.data} />
    case "voice-changer-pro": return <VoiceChangerProConfig {...base} data={node.data} />
    case "dubbing": return <DubbingConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "voice-remix": return <VoiceRemixConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "voice-design": return <VoiceDesignConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "forced-alignment": return <ForcedAlignmentConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-voice": return <SunoVoiceConfig {...base} data={node.data} />
    case "suno-generate": return <SunoGenerateConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-cover": return <SunoCoverConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-extend": return <SunoExtendConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-lyrics": return <SunoLyricsConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-separate": return <SunoSeparateConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "audio-separation": return <AudioSeparationConfig {...base} data={node.data} />
    case "suno-music-video": return <SunoMusicVideoConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-mashup": return <SunoMashupConfig {...base} data={node.data} />
    case "suno-replace-section": return <SunoReplaceSectionConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-style-boost": return <SunoStyleBoostConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-add-instrumental": return <SunoAddInstrumentalConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-add-vocals": return <SunoAddVocalsConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-convert-wav": return <SunoConvertWavConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "suno-upload-extend": return <SunoUploadExtendConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "lip-sync": return <LipSyncConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "speech-to-video": return <SpeechToVideoConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "ai-avatar": return <AiAvatarConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "cinematic-avatar": return <CinematicAvatarConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "motion-transfer": return <MotionTransferConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "transcribe": return <TranscribeConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "image-to-text": return <ImageToTextConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "describe-to-picker": return <DescribeToPickerConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "llm-chat": return <LLMChatConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "video-upscale": return <VideoUpscaleConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "video-depth": return <VideoDepthConfig {...base} data={node.data} />
    case "extend-video": return <ExtendVideoConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "video-retake": return <VideoRetakeConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "face-swap": return <FaceSwapConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "video-sfx": return <VideoSfxConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "video-mask": return <VideoMaskConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "combine-videos": return <CombineVideosConfig {...base} data={node.data} />
    case "apply-edl": return <ApplyEdlConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "edit-plan": return <EditPlanConfig {...base} data={node.data} />
    case "camera-switch": return <CameraSwitchConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "speaker-view": return <SpeakerViewConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "speaker-frames": return <SpeakerFramesConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "content-recipe": return <ContentRecipeConfig {...base} data={node.data} />
    case "content-ideas": return <ContentIdeasConfig {...base} data={node.data} />
    case "ugc-creator": return <UgcCreatorConfig {...base} data={node.data} nodeId={selectedNodeId} />
    // Keyed by its node: a line edit in progress belongs to the node it was begun on.
    case "ugc-script": return <UgcScriptConfig key={displayedNodeId} {...base} data={node.data} />
    case "ugc-clips": return <UgcClipsConfig {...base} data={node.data} />
    case "ugc-clip": return <UgcClipConfig {...base} data={node.data} />
    case "ugc-cards": return <UgcCardsConfig {...base} data={node.data} />
    case "ugc-finish-clips": return <UgcFinishClipsConfig />
    case "assemble-narrated-video": return <AssembleNarratedVideoConfig {...base} data={node.data} />
    case "image-collage": return <ImageCollageConfig {...base} data={node.data} />
    case "image-overlay": return <ImageOverlayConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "video-overlay": return <VideoOverlayConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "merge-video-audio": return <MergeVideoAudioConfig {...base} data={node.data} />
    case "replace-audio": return <ReplaceAudioConfig {...base} data={node.data} />
    case "add-captions": return <AddCaptionsConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "resize-video": return <ResizeVideoConfig {...base} data={node.data} />
    case "social-media-format": return <SocialMediaFormatConfig {...base} data={node.data} />
    case "trim-audio": return <TrimAudioConfig {...base} data={node.data} />
    case "split-media": return <SplitMediaConfig {...base} data={node.data} />
    case "extract-audio": return <ExtractAudioConfig {...base} data={node.data} />
    case "silence-detect": return <SilenceDetectConfig {...base} data={node.data} />
    case "audio-sync": return <AudioSyncConfig {...base} data={node.data} />
    case "mix-audio": return <MixAudioConfig {...base} data={node.data} />
    case "combine-audio": return <CombineAudioConfig {...base} data={node.data} />
    case "adjust-volume": return <AdjustVolumeConfig {...base} data={node.data} />
    case "pitch-tempo": return <PitchTempoConfig {...base} data={node.data} />
    case "audio-fx": return <AudioFxConfig {...base} data={node.data} />
    case "trim-video": return <TrimVideoConfig {...base} data={node.data} />
    case "extract-frame": return <ExtractFrameConfig {...base} data={node.data} />
    case "video-composer": return <VideoComposerConfig {...base} data={node.data} />
    case "after-effects": return <AfterEffectsConfig {...base} data={node.data} />
    case "lottie-overlay": return <LottieOverlayConfig {...base} data={node.data} />
    case "3d-title": return <ThreeDTitleConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "generate-3d-scene": return <Generate3DSceneConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "edit-3d-scene": return <Edit3DSceneConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "pro-3d-render": return <Pro3DRenderConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "motion-graphics": return <MotionGraphicsConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "composite": return <CompositeConfig {...base} data={node.data} />
    case "render-video": return <RenderVideoConfig {...base} data={node.data} />
    case "speed-ramp": return <SpeedRampConfig {...base} data={node.data} />
    case "loop-video": return <LoopVideoConfig {...base} data={node.data} />
    case "fade-video": return <FadeVideoConfig {...base} data={node.data} />
    case "mask-composite": return <MaskCompositeConfig {...base} data={node.data} />
    case "still-to-video": return <StillToVideoConfig {...base} data={node.data} />
    case "slideshow": return <SlideshowConfig {...base} data={node.data} />
    case "transcode-video": return <TranscodeVideoConfig {...base} data={node.data} />
    case "manual-edit": return <ManualEditConfig {...base} data={node.data} />
    case "combine-text": return <CombineTextConfig {...base} data={node.data} />
    case "split-text": return <SplitTextConfig {...base} data={node.data} />
    case "extract-field": return <ExtractFieldConfig {...base} data={node.data} />
    case "json-process": return <JsonProcessConfig {...base} data={node.data} />
    case "filter-list": return <FilterListConfig {...base} data={node.data} />
    case "deduplicate": return <DeduplicateConfig {...base} data={node.data} />
    case "merge-lists": return <MergeListsConfig {...base} data={node.data} />
    case "sort-list": return <SortListConfig {...base} data={node.data} />
    case "selector": return <SelectorConfig {...base} data={node.data} />
    case "reference-sheet": return <ReferenceSheetConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "reference-board": return <ReferenceBoardConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "preview": return <PreviewConfig {...base} data={node.data} />
    case "teleport-send": case "teleport-receive": return <TeleporterConfig {...base} data={node.data} nodeType={nodeType} />
    case "router": return <RouterConfig {...base} data={node.data} />
    // Group has no config panel (title is inline on the node); Collect uses CollectConfig for handle reorder.
    case "collect": return <CollectConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "reduce": return <ReduceConfig {...base} data={node.data} />
    case "save-to-storage": return <SaveToStorageConfig {...base} data={node.data} />
    case "webhook-output": return <WebhookOutputConfig {...base} data={node.data} />
    case "instagram-post": return <InstagramPostConfig {...base} data={node.data} />
    case "tiktok-post": return <TiktokPostConfig {...base} data={node.data} />
    case "youtube-upload": return <YoutubeUploadConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "linkedin-post": return <LinkedinPostConfig {...base} data={node.data} />
    case "x-post": return <XPostConfig {...base} data={node.data} />
    case "facebook-post": return <FacebookPostConfig {...base} data={node.data} />
    case "telegram-post": return <TelegramPostConfig {...base} data={node.data} />
    case "telegram-account-send": return <TelegramAccountSendConfig {...base} data={node.data} />
    case "publish-social": return <PublishSocialConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "telegram-trigger": return <TelegramTriggerConfig {...base} data={node.data} />
    // Keyed by node: a draft typed for one trigger never lands on another.
    case "telegram-account-trigger": return <TelegramAccountTriggerConfig key={selectedNodeId ?? ""} {...base} data={node.data} onUpdate={updateAccountTrigger} />
    case "telegram-channel-feed": return <TelegramChannelFeedConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "collection-read": return <CollectionReadConfig {...base} data={node.data} />
    case "inspiration-read": return <InspirationReadConfig {...base} data={node.data} />
    case "competitor-read": return <CompetitorReadConfig {...base} data={node.data} />
    case "collection-write": return <CollectionWriteConfig {...base} data={node.data} />
    case "sub-workflow-input": return <SubWorkflowInputConfig {...base} data={node.data} />
    case "sub-workflow-output": return <SubWorkflowOutputConfig {...base} data={node.data} />
    case "sub-workflow": return <SubWorkflowConfig {...base} data={node.data} />
    case "component": return <ComponentConfig key={displayedNodeId} {...base} data={node.data} nodeId={selectedNodeId} />
    case "character": return <CharacterConfig {...base} data={node.data} nodeId={selectedNodeId} />
    case "face": return <FaceConfig {...base} data={node.data} />
    case "object": return <ObjectConfig {...base} data={node.data} nodeId={selectedNodeId!} />
    case "creature": return <CreatureConfig {...base} data={node.data} nodeId={selectedNodeId!} />
    case "location": return <LocationConfig {...base} data={node.data} nodeId={selectedNodeId!} />
    // Either shape (NodeDataByType["scene"]): SceneNodeConfig picks the panel that reads it.
    case "scene": return (
      <SceneNodeConfig
        {...base} data={node.data} nodeId={selectedNodeId}
        stageOutput={sceneImagesStage?.output as { match_cut_verdicts?: Record<string, import("@nodaro/shared/pipeline").MatchCutVerdict>; match_cut_break_pending?: string[] } | undefined}
      />
    )
    case "generative-pipeline": return <GenerativePipelineConfig {...base} data={node.data} />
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
    (): PanelBaseProps => ({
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
    [update, sources, fieldMappings, handleMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, removeLoopColumnEdges]
  )

  // The sum of the models one press runs, for the GenerateButton's displayed total.
  // Hooks called unconditionally with safe defaults when no node is selected.
  const _earlyType = displayNode?.type as string | undefined
  const _severalModelsIds = useSeveralModelsPriceIds(displayNode?.id ?? "")
  const _isMultiProviderNode = _severalModelsIds.length > 0
  const _providerSum = useProvidersCreditsSum(_severalModelsIds)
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
  // A Component: its stored price, or that of the run its inputs make.
  const _componentCredits = useComponentCredits(displayNode?.id ?? "", nodeOf(displayNode, "component")?.data)
  // A per-unit node (minutes of a render, seconds of a retake, …): its model
  // cost is a RATE, so the Run button prices every unit it will reserve — as
  // the server's price for the whole run (lib/unit-quote.ts), never the
  // one-unit price × the units. This is a SINGLE-node run, so nothing upstream
  // re-plans and the persisted upstream result is exactly what renders.
  // Priced on the wires the run reads: through a Teleport pair, the wire leaving
  // its Receive is the wire feeding its Send (a wired reference video moves a
  // Seedance price to its -ref ladder), exactly as configProps.edges above.
  const _pricedEdges = useMemo(() => carriedEdges(nodes, edges), [nodes, edges])
  // Priced again when a stored picture's size becomes known (lib/stored-image-sizes.ts).
  useStoredImageSizesVersion()
  const _units = displayNode ? getExactPricingUnits(displayNode, nodes, _pricedEdges, NO_RERUNS) : 1
  const _unitRateId = displayNode && _units !== 1 ? getModelIdentifier(displayNode, _pricedEdges, nodes) : undefined
  const _unitQuote = useUnitQuote(_unitRateId, _units)
  // A Seedance run with reference video(s): the server's quote from the probed
  // clips, exactly as the node prices it (never the -ref row, below the reserve).
  const _videoPrice = useNodeVideoPrice(displayNode?.id ?? "", 0)
  // Kling 4.0 HDR: the add-on's own row on top of the clip's, as the run holds both (and as the node's pill shows).
  const _hdrAddonId = displayNode ? hdrAddonCreditIdOf(displayNode, nodes, _pricedEdges) : undefined
  const _hdrAddonCredits = useModelCredits(_hdrAddonId, 0)
  const _hdrClipCredits = useModelCredits(_hdrAddonId && displayNode ? getModelIdentifier(displayNode, _pricedEdges, nodes) : undefined, 0)
  // One press runs the node once per item of the list that drives it, times its
  // repeats: the node's own Run button multiplies by the same count.
  const _runMultiplier = (displayNode ? nodeRunCount(displayNode, nodes, edges) : 1)
    * (_unitRateId !== undefined && _unitQuote === undefined ? Math.ceil(_units) : 1)
  // Runs that do not all cost the same: the sum of theirs, as on that button.
  const _unlikeRuns = useUnlikeRunsOf(displayNode?.id ?? "")

  if (!displayNode) {
    // On mobile, render nothing when no node selected (bottom sheet simply gone)
    if (isMobile) return null
    return (
      <div className={`absolute inset-0 z-10 bg-white dark:bg-[#1E1E1E] shadow-2xl flex flex-col sm:inset-auto sm:top-0 sm:end-0 sm:h-full sm:w-96 sm:border-s border-gray-200 dark:border-[#2D2D2D] transition-transform duration-200 ease-in-out ${isRtl ? "-translate-x-full" : "translate-x-full"} pointer-events-none`} />
    )
  }

  const selectedNode = displayNode
  // The store's node with its data tied to its type, so each panel below is handed its own
  // type's data. WorkflowNode does not tie them yet; once it is AnyWorkflowNode this view goes.
  const selectedDisplayNode = selectedNode as AnyWorkflowNode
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
  // TikTok asks that a post missing a required choice cannot be published.
  const tiktokProblem = nodeData.movedToCalendar !== true && isTiktokPost(nodeType, nodeData.platform as string | undefined)
    ? tiktokPostProblem(nodeData)
    : null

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
                    node={selectedDisplayNode}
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
                  node={selectedDisplayNode}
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
                    disabled={imageGateBlocked || tiktokProblem !== null || (nodeType === "speaker-view" && !SPEAKER_VIEW_PRICED)}
                    disabledReason={
                      imageGateBlocked
                        ? t("node.imageRequiredHint", { model: (nodeData.provider as string | undefined) ?? "" })
                        : nodeType === "speaker-view" && !SPEAKER_VIEW_PRICED
                          ? t("speakerView.notPriced")
                          : tiktokProblem
                            ? t(tiktokProblem)
                            : undefined
                    }
                    creditOverride={_unlikeRuns?.credits ?? runButtonCreditOverride(_videoPrice,
                      isUseCaseNodeType(nodeType)
                        ? _usecaseCredits
                        : nodeType === "component"
                        ? _componentCredits || undefined
                        : _isMultiProviderNode && _providerSum > 0
                          ? _providerSum
                          : _hdrAddonId && _hdrAddonCredits > 0 && _hdrClipCredits > 0
                            ? _hdrClipCredits + _hdrAddonCredits
                            : _unitQuote,
                    )}
                    multiplier={_unlikeRuns ? 1 : _runMultiplier}
                    isEstimate={_unlikeRuns?.approx}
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
                      walletRefusals={d.__listWalletRefusals}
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
          storyboard view). */}
      {KLING_VIDEO_NODE_TYPES.has(nodeType) && expandDirectorOpen && (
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
