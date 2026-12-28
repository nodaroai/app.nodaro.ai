"use client"
import { isDrivingAudioLipSyncProvider } from "@nodaro/shared/credits"
import { lipSyncModelSwitchPatch, lipSyncResolutionChoices, type LipSyncResolution } from "@nodaro/shared/models"
import { surfaceVoiceGenderAllowed } from "@/lib/surface-selectors"

import { useMemo, useCallback, useEffect, useId } from "react"
import { findUpstreamSunoIds, sunoSeparateLane, type UpstreamSunoIds } from "@/lib/suno-ids"
import { SUNO_SEPARATE_STEM_LABEL_KEYS, SUNO_SEPARATE_TYPE_LABEL_KEYS } from "@/lib/suno-separate-labels"
import { AlertTriangle, Plus, Trash2, Wand2 } from "lucide-react"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { TagTextarea } from "./tag-textarea"
import { EngineSelect, SeedAudioOutputFormatSelect, SeedAudioPromptField } from "./seed-audio-fields"
import { getLanguagesForModel, ALL_LANGUAGES } from "@/lib/audio-tags"
import { TtsVoiceSettings } from "./tts-voice-settings"
import { TtsContinuitySection } from "./tts-continuity-section"
import { TtsNamedVoiceSelect } from "./tts-named-voice-select"
import { TtsDirectionSection } from "./tts-direction-section"
import { getTtsCapabilities, ttsLanguageCodes, ttsNamedVoices, ttsTakesReplica } from "@nodaro/shared/model-catalog"
import { speechTextBeforeCap } from "@nodaro/prompts/prompt-fields"
import { VcpVoiceSettings } from "./vcp-voice-settings"
import { ttsModelSwitchPatch } from "@/lib/tts-model-switch"
import { DialogueVoiceSettings } from "./dialogue-voice-settings"
import { dialogueModelSwitchPatch } from "@/lib/dialogue-model-switch"
import {
  dialogueFillerWordsOffered,
  dialogueLineStyleMax,
  dialogueNewLineVoice,
  dialogueSpeakerVoices,
  dialogueTagProvider,
  dialogueTakesElevenLabsOptions,
  dialogueTakesSpeakerDirection,
  withDialogueVoices,
} from "@/lib/dialogue-direction"
import { DialogueClonesSection, TtsCloneSection, useOneOffCloneWithheld } from "./voice-clone-fields"
import { dialogueCloneLabels, panelDialogueVoices } from "@/lib/voice-clone"
import { DialogueFileFormatSelect, DialogueFillerWordsSwitch, DialogueLineStyleInput, DialogueLineVoiceSelect, DialogueSpeakersSection } from "./dialogue-direction-fields"
import { SpeechFileFormatSelect } from "./speech-file-format-select"
import { ttsOutputFormatOf } from "@/lib/speech-output-format"
import { SUNO_SUGGESTION_ITEMS, SUNO_LYRICS_SUGGESTION_ITEMS, SUNO_STYLE_SUGGESTION_ITEMS } from "@/lib/suno-tags"
import { SUNO_SLIDER_META, SUNO_SLIDER_LABEL_KEYS, SUNO_SLIDER_DESC_KEYS } from "@/lib/suno-sliders"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { VoiceBrowser } from "./voice-browser"
import { savedDesignedVoice } from "@nodaro/render-rules"
import { useSavedVoicesStatus } from "@/hooks/use-voice-clones"
import { wordlessTranscriptWarning } from "./transcribe-word-timings"
import { TRANSCRIBE_TARGET_LANGUAGE_LABEL_KEYS, TRANSCRIBE_TARGET_LANGUAGE_OPTIONS, transcribeTranslationSnap } from "./transcribe-translation"
import { DEFAULT_DIALOGUE_VOICE } from "@/lib/tts-voices"
import type {
  TextToSpeechData,
  TextToAudioData,
  AudioIsolationData,
  SunoVoiceData,
  SunoGenerateData,
  SunoCoverData,
  SunoExtendData,
  SunoLyricsData,
  SunoSeparateData,
  AudioSeparationData,
  SilenceDetectNodeData,
  AudioSyncNodeData,
  AudioFxData,
  SunoMusicVideoData,
  SunoMashupData,
  SunoReplaceSectionData,
  SunoStyleBoostData,
  SunoAddInstrumentalData,
  SunoAddVocalsData,
  SunoConvertWavData,
  SunoUploadExtendData,
  TranscribeData,
  LipSyncData,
  TextToDialogueData,
  DialogueLine,
  VoiceChangerData,
  VoiceChangerProData,
  VoiceRemixData,
  VoiceDesignData,
  ForcedAlignmentData,
  GeneratedScript,
} from "@/types/nodes"
import { VOICE_CHANGER_MODELS, DEFAULT_VOICE_CHANGER_MODEL, REPLICATE_LIP_SYNC_PROVIDERS, retiredLipSyncProviderName, FAL_LIP_SYNC_PROVIDERS, VIDEO_INPUT_LIP_SYNC_PROVIDERS, SEEDANCE_LIP_SYNC_PROVIDERS, MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER, lipSyncTakesLever, SUNO_ADD_TRACK_MODELS, DEFAULT_SUNO_MODEL, sunoModelHonoursDuration, SUNO_HARD_CEILING, SUNO_TITLE_MAX, getMaxSunoPromptChars, getMaxSunoStyleChars, getMaxTtsChars, DEFAULT_TEXT_TO_AUDIO_PROVIDER, DEFAULT_TTS_PROVIDER, TTS_OUTPUT_FORMATS, dialogueProviderOf, getDialogueCapabilities, dialogueMaxSpeakers, dialogueVoicesForModel, SUNO_SEPARATE_TYPES, SUNO_STEM_NAMES, DEFAULT_SUNO_STEM_NAME, SUNO_SEPARATE_STEM_FIELDS, SUNO_MASHUP_LYRICS_MAX, SUNO_MASHUP_STYLE_MAX, sunoMashupVocalsOf, sunoMashupVocalsRefusal, sunoMashupLinesPerTurnOf, type SunoSeparateType, type SunoStemName } from "@nodaro/shared/models"
import { AUDIO_FX_PRESETS, AUDIO_FX_REVERB_PRESETS, type AudioFxPreset } from "@nodaro/shared/media"
import { lipSyncFifteenSecondCreditId, sunoCreditType, sunoMashupCreditId, sunoMaxProblem } from "@nodaro/shared/credits"
import { MashupAdvancedSettings, MashupVocalsChoice } from "./suno-mashup-vocals"
import { SunoMidiField } from "./suno-midi-field"
import { getEffectiveSunoCustomMode } from "@nodaro/prompts/assembly"
import { dialogueTextBeforeCap } from "@nodaro/prompts/prompt-fields"
import { MappableField } from "./mappable-field"
import { CompareModelsLink } from "@/components/editor/node-docs/compare-models-link"
import { SunoField, isSunoFieldWired } from "./suno-field"
import { SunoAddTrackFields } from "./suno-add-track-fields"
import { PromptHelperButton } from "./prompt-helper-button"
import { SnippetMenuButton } from "./snippet-menu-button"
import { useSnippetPool } from "@/hooks/queries/use-prompt-snippets-queries"
import { PromptFieldFinalView, PromptFieldModeToggle } from "./prompt-field-final-view"
import { useFinalPromptSegments } from "./use-final-prompt-segments"
import { usePromptFieldMode } from "@/hooks/use-prompt-field-mode"
import { ModelSelectOption } from "./model-select-option"
import { ModelDescriptionHint } from "./model-description-hint"
import { ProviderAudioTagWarning } from "./provider-audio-tag-warning"
import { ConnectedAudioSources } from "./connected-audio-sources"
import { FinalAudioPromptPreview } from "./final-audio-prompt-preview"
import { LIP_SYNC_MODELS, TTS_MODELS, DIALOGUE_MODELS, SUNO_MODELS } from "./model-options"
import { useOfferedModels } from "./use-offered-models"
import { PromptLengthCounter } from "./prompt-length-counter"
// The speech price as the run reserves it (flat, or by length when the server
// serves the unit row) — an `ee/` hook; allowlisted in tools/check-ee-imports.mjs
// like the sibling config panels' credit hooks.
import { useSpeechPricing, type SpeechPricing } from "@/ee/hooks/use-speech-pricing"
import { SUNO_FIELD_EDIT_META, SunoFieldEditor, type SunoEditField } from "./suno-field-editor"
import { SunoFieldAiButton, isSunoAiField } from "@/components/nodes/suno-field-ai-button"
import { InjectedReferenceList } from "./injected-reference-list"
import { SeedanceReferenceTip } from "./seedance-reference-tip"
import { WaveformAudioPlayer } from "@/components/audio-player"
import { removeMentionToken, makeRemoveWiredSource, appendSuppressedSlug } from "./injected-reference-helpers"
import { buildConnectedRefsFromSources } from "./connected-refs-builder"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { hasCredits } from "@/lib/edition"
import { useLocalizeModelDescription, useLocalizeNodeLabel, useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge } from "@/types/nodes"
import type { ConfigProps } from "./types"
import { ConnectedMediaList } from "./connected-media-list"
import { applyMediaOrder } from "@/lib/media-order"
import { AUDIO_SYNC_SOURCES_HANDLE } from "@/lib/audio-sync"

// Hoisted to avoid creating a fresh empty array on every render — preserves
// referential equality so memoised children don't re-run.
const EMPTY_EDGES: ReadonlyArray<WorkflowEdge> = []
// Add-instrumental / add-vocals accept a NARROWER version set than the other
// Suno routes (SUNO_ADD_TRACK_MODELS), so their dropdown is the shared table
// filtered by it — a version those routes would reject is never offered.
const SUNO_ADD_TRACK_MODEL_OPTIONS = SUNO_MODELS.filter(m => (SUNO_ADD_TRACK_MODELS as readonly string[]).includes(m.value))

// i18n key maps that PARALLEL the English constant tables (AUDIO_FX_PRESET_LABELS
// in @nodaro/shared, SUNO_SLIDER_META, SUNO_FIELD_EDIT_META). The tables stay the
// English source of truth — other modules and tests read them — so nothing there
// is mutated; every render site in this file translates through these maps.
// Typed Record<…> so a missing/typo'd id is a compile error, not a silent
// English leak.
const AUDIO_FX_PRESET_LABEL_KEYS: Record<AudioFxPreset, MessageKey> = {
  room: "audiocfg.fxRoom",
  bathroom: "audiocfg.fxBathroom",
  car: "audiocfg.fxCar",
  hall: "audiocfg.fxHall",
  "concert-hall": "audiocfg.fxConcertHall",
  church: "audiocfg.fxChurch",
  cave: "audiocfg.fxCave",
  arena: "audiocfg.fxArena",
  outdoor: "audiocfg.fxOutdoor",
  telephone: "audiocfg.fxTelephone",
  megaphone: "audiocfg.fxMegaphone",
  echo: "audiocfg.fxEcho",
  custom: "cfgshared.custom",
}


const SUNO_FIELD_LABEL_KEYS: Record<SunoEditField, MessageKey> = {
  title: "audiocfg.titleOptional",
  lyrics: "audiocfg.lyricsOptional",
  style: "audiocfg.styleOptional",
  negativeStyle: "audiocfg.negativeStyleOptional",
}

/**
 * One line under a speech node's text: what the run will reserve while the
 * server prices speech by length — exact for a literal text (credits ·
 * characters · units), a range for a text that arrives at run time. The
 * credits are the server's price for the whole request, so the line never
 * shows a unit price that the units would multiply to a different total.
 * Nothing on the flat path (the pill already says the row).
 */
function SpeechPriceLine({ price }: { price: SpeechPricing }) {
  const t = useT()
  const q = price.quote
  if (!q) return null
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="speech-price-line">
      {q.exact
        ? t("audiocfg.speechPriceExact", { credits: q.credits, chars: q.chars, units: q.units })
        : t("audiocfg.speechPriceRange", { min: q.range?.min ?? q.credits, max: q.credits })}
    </p>
  )
}

export function TextToSpeechConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<TextToSpeechData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const voiceLabelId = useId()
  const textSource = data.textSource || "connected"
  const price = useSpeechPricing(nodeId, "text-to-speech", data as unknown as Record<string, unknown>)
  // The model the dropdown, the description hint and the length counter show: a node
  // with no model runs on DEFAULT_TTS_PROVIDER up to that model's cap (every run lane's
  // omitted-provider rule; text over the cap runs on turbo, which this display does not
  // follow — a known gap), so it shows that. The legacy `elevenlabs` id still shows as v3 although it runs as turbo
  // — a known display mismatch, unchanged here (it has no entry in TTS_MODELS).
  const shownModel = data.provider === "elevenlabs" ? "elevenlabs-v3" : (data.provider || DEFAULT_TTS_PROVIDER)
  const offeredTtsModels = useOfferedModels(TTS_MODELS, { nodeType: "text-to-speech" }, shownModel)
  // A one-off clone (decided 2026-11-13) on a model that clones speaks in place of the voice — unless the
  // deployment withholds clones, where the clone section says so and the voice list stays.
  const cloneWithheld = useOneOffCloneWithheld()
  const cloneOn = data.replica != null && ttsTakesReplica(shownModel) && !cloneWithheld
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "directText")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.directText,
    promptField: "directText",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("audiocfg.textSource")}</Label>
        <div className="flex gap-2 mt-1">
          <button
            type="button"
            onClick={() => onUpdate({ textSource: "connected" })}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${textSource === "connected" ? "border-primary bg-primary/10 text-primary-ink" : "hover:bg-muted"}`}
          >
            {t("audiocfg.fromConnectedNode")}
          </button>
          <button
            type="button"
            onClick={() => onUpdate({ textSource: "direct" })}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${textSource === "direct" ? "border-primary bg-primary/10 text-primary-ink" : "hover:bg-muted"}`}
          >
            {t("audiocfg.writeDirectly")}
          </button>
        </div>
      </div>
      <MappableField field="provider" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="voice">
        <Select
          value={shownModel}
          onValueChange={(v) => onUpdate({ provider: v as TextToSpeechData["provider"], ...ttsModelSwitchPatch(v, data) })}
        >
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredTtsModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <ProviderAudioTagWarning provider={data.provider} fieldValues={[data.directText]} />
      <ModelDescriptionHint modelId={shownModel} />
      {textSource === "direct" && (
        <MappableField field="directText" label={t("field.text")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
          <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        </span>}>
          {promptFieldMode.mode === "final" ? (
            <PromptFieldFinalView
              segments={finalPrompt.promptSegments}
              plainText={finalPrompt.promptText}
              placeholder={t("audiocfg.phPromptPreviewEmpty")}
              minHeightRem={4 * 1.5}
            />
          ) : (
            <>
              <TagTextarea
                rows={4}
                value={data.directText || ""}
                onChange={(v) => onUpdate({ directText: v })}
                placeholder={t("audiocfg.phEnterTts")}
                tagMode="audio"
                provider={data.provider}
                nodeRefs={nodeRefs}
                displayMode={variableDisplayMode}
                refMap={refMap}
              />
              {/* Counted as the model takes the text before its cap — on Gemini 3.8 its tags rewritten (`[pause]` → `<short
                  pause>`) — the length a workflow run measures against the cap (decided 2026-11-13). */}
              <PromptLengthCounter value={speechTextBeforeCap(data.directText || "", getTtsCapabilities(shownModel))} max={getMaxTtsChars(shownModel)} modelLabel={shownModel} noun={t("audiocfg.text")} />
              <p className="text-[11px] text-muted-foreground mt-1">{t("audiocfg.hintTypeTags")}</p>
            </>
          )}
        </MappableField>
      )}
      <SpeechPriceLine price={price} />
      <div>
        <Label id={voiceLabelId}>{t("field.voice")}</Label>
        {/* A one-off clone speaks in place of any listed voice; a model that speaks only its own named voices
            (Gemini) lists those; the others browse the ElevenLabs voices. */}
        {cloneOn ? (
          <p className="text-xs text-muted-foreground" data-testid="tts-clone-speaks">{t("audiocfg.cloneSpeaksInstead")}</p>
        ) : ttsNamedVoices(shownModel) ? (
          <TtsNamedVoiceSelect provider={shownModel} voiceId={data.voiceId} labelledBy={voiceLabelId} onUpdate={onUpdate} />
        ) : (
        <VoiceBrowser
          triggerLabelledBy={voiceLabelId}
          value={data.voiceId || (surfaceVoiceGenderAllowed("female") ? "Rachel" : "")}
          valueLabel={data.voiceDisplayName || data.voiceLabel}
          onSelect={(id, name, voiceType, providerMeta) => {
            if (voiceType === "custom" || voiceType === "library") {
              // Preview-fidelity guard: a library voice picked while the node
              // is on a v2 model the voice ISN'T verified for would render
              // audibly different from its preview — snap to the voice's
              // verified provider. Explicit picks WITHIN the verified set are
              // respected, and v3 (the default) renders any voice unmodified.
              const current = data.provider === "elevenlabs" ? "elevenlabs-turbo" : data.provider
              const verified = providerMeta?.verifiedProviders ?? []
              const snap =
                voiceType === "library" &&
                providerMeta?.recommendedProvider &&
                (current === "elevenlabs-turbo" || current === "elevenlabs-multilingual") &&
                !verified.includes(current)
                  ? { provider: providerMeta.recommendedProvider, ...ttsModelSwitchPatch(providerMeta.recommendedProvider, data) }
                  : {}
              onUpdate({ voiceId: id, voiceType: voiceType, voiceDisplayName: name, voiceLabel: name, ...snap })
            } else {
              onUpdate({ voiceId: id, voiceType: "premade", voiceDisplayName: name, voiceLabel: name })
            }
          }}
          showCustomVoices
        />
        )}
      </div>
      {/* Only on a model that clones (Gemini 3.8 Flash), off by default. */}
      <TtsCloneSection provider={shownModel} data={data} onUpdate={onUpdate} nodeId={nodeId} />
      {/* No picker for a model offered in no language (Gemini: the language follows the text). */}
      {ttsLanguageCodes(shownModel).length > 0 && (
      <div>
        <Label>{t("field.language")}</Label>
        <Select
          value={data.languageCode || "auto"}
          onValueChange={(v) => onUpdate({ languageCode: v === "auto" ? "" : v })}
        >
          <SelectTrigger aria-label={t("field.language")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.phAutoDetect")}</SelectItem>
            {getLanguagesForModel(data.provider).map((l) => (
              <SelectItem key={l.value} value={l.value}>{localizeOption(l.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      )}
      <TtsDirectionSection provider={shownModel} data={data} onUpdate={onUpdate} />
      <TtsVoiceSettings provider={data.provider} data={data} onUpdate={onUpdate} />
      {/* `shownModel`, not `data.provider`: a node storing no model runs on the default speech model, and the section shows for what the node shows and runs as. */}
      <TtsContinuitySection provider={shownModel} data={data} onUpdate={onUpdate} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} />
      {/* The file (decided 2026-11-13): every speech model delivers MP3 128 / 192 or WAV, as its API does. */}
      <SpeechFileFormatSelect
        formats={TTS_OUTPUT_FORMATS}
        value={ttsOutputFormatOf(data.outputFormat)}
        onChange={(outputFormat) => onUpdate({ outputFormat })}
        testId="tts-file-format"
      />
    </div>
  )
}

export function TextToAudioConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<TextToAudioData> & { nodeId?: string }) {
  const t = useT()
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  // No provider saved = the default engine, which is the SFX model.
  const isSfx = (data.provider || DEFAULT_TEXT_TO_AUDIO_PROVIDER) === "elevenlabs-sfx"
  const maxPromptLen = isSfx ? 450 : 2000
  const minDuration = isSfx ? 0.5 : 1
  const maxDuration = isSfx ? 22 : 30

  return (
    <div className="flex flex-col gap-3">
      <ConnectedAudioSources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? EMPTY_EDGES} />
      <FinalAudioPromptPreview
        consumerNodeId={nodeId}
        consumerType="text-to-audio"
        userPrompt={data.prompt}
        nodes={nodes}
        edges={edges ?? EMPTY_EDGES}
      />
      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => { if (v.length <= maxPromptLen) onUpdate({ prompt: v }) }} target="prompt" media="audio" />
        <PromptHelperButton nodeType="text-to-audio" currentPrompt={data.prompt || ""} provider={data.provider} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={3}
              value={data.prompt}
              onChange={(v) => {
                if (v.length <= maxPromptLen) onUpdate({ prompt: v })
              }}
              placeholder={isSfx ? t("audiocfg.phDescribeSfxCapped") : t("audiocfg.phDescribeSfx")}
              tagMode="none"
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            {isSfx && (
              <p className="text-xs text-muted-foreground mt-1">{data.prompt.length}/{maxPromptLen}</p>
            )}
          </>
        )}
      </MappableField>
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select
          value={data.provider || DEFAULT_TEXT_TO_AUDIO_PROVIDER}
          onValueChange={(v) => onUpdate({ provider: v as TextToAudioData["provider"] })}
        >
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {/* Replicate disabled */}
            {/* <SelectItem value="tangoflux">TangoFlux (default)</SelectItem> */}
            <SelectItem value="elevenlabs-sfx">ElevenLabs SFX v2</SelectItem>
          </SelectContent>
        </Select>
      </MappableField>
      <MappableField field="duration" label={t("audiocfg.durationSeconds")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input
          type="number"
          min={minDuration}
          max={maxDuration}
          step={isSfx ? 0.5 : 1}
          value={data.duration ?? ""}
          onChange={(e) => onUpdate({ duration: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
        />
      </MappableField>
      {isSfx && (
        <>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("field.loop")}</label>
            <Select value={data.loop ? "true" : "false"} onValueChange={(v) => onUpdate({ loop: v === "true" })}>
              <SelectTrigger aria-label={t("field.loop")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="false">{t("audiocfg.off")}</SelectItem>
                <SelectItem value="true">{t("audiocfg.onSeamlessLoop")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.promptInfluence")}</label>
              <span className="text-xs text-muted-foreground">{(data.promptInfluence ?? 0.3).toFixed(1)}</span>
            </div>
            <input
              type="range" min={0} max={1} step={0.1}
              value={data.promptInfluence ?? 0.3}
              onChange={(e) => onUpdate({ promptInfluence: parseFloat(e.target.value) })}
              className="w-full accent-[#ff0073]"
            />
            <div className="flex justify-between text-[11px] text-muted-foreground"><span>{t("audiocfg.moreRandom")}</span><span>{t("audiocfg.moreFaithful")}</span></div>
          </div>
        </>
      )}
    </div>
  )
}

// Voice Persona node has no traditional fields — all setup happens in the
// node's setup modal. The config panel just summarizes what was configured
// and links back to the modal via the node card.
export function SunoVoiceConfig({ data }: ConfigProps<SunoVoiceData>) {
  const t = useT()
  const voiceCreateCredits = useModelCredits("suno-voice-create", 200)
  const ready = Boolean(data.voiceId) && data.status === "success"
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
          {t("audiocfg.voicePersona")}
        </div>
        <div className="font-semibold">
          {data.voiceName?.trim() || (ready ? t("audiocfg.untitledVoice") : t("audiocfg.notConfigured"))}
        </div>
        {data.style && (
          <div className="text-[11px] text-muted-foreground mt-0.5">{data.style}</div>
        )}
        {data.description && (
          <div className="text-[11px] text-muted-foreground mt-0.5">{data.description}</div>
        )}
        {data.voiceId && (
          <div className="text-[11px] font-mono text-muted-foreground mt-2 break-all">
            {t("audiocfg.idPrefix")} {data.voiceId}
          </div>
        )}
        {!ready && (
          <div className="text-[11px] text-muted-foreground mt-2">
            {t("audiocfg.svClickPre")}<span className="font-medium">{t("audiocfg.configureVoiceBtn")}</span>{t("audiocfg.svClickPost")}
            {/* The live price (the charge is the "suno-voice-create" row), only where there is billing. */}
            {hasCredits() && <>{t("common.fragmentGap")}{t("audiocfg.svCost", { n: voiceCreateCredits })}</>}
          </div>
        )}
      </div>
      {data.errorMessage && (
        <div className="rounded-md border border-red-500/30 bg-red-500/5 p-2 text-[11px] text-red-500">
          {data.errorMessage}
        </div>
      )}
      <div className="text-[11px] text-muted-foreground">
        {t("audiocfg.svWirePre")}<span className="font-medium">{t("audiocfg.svWireHandleIn")}</span>{t("audiocfg.svWirePost")}
      </div>
    </div>
  )
}

function SunoMaxSwitch({ data, customMode, onChange }: {
  data: { model?: string; maxMode?: boolean }
  customMode?: boolean
  onChange: (active: boolean) => void
}) {
  const t = useT()
  const id = useId()
  const blocked = !!sunoMaxProblem({ model: data.model, maxMode: true, customMode }, customMode !== undefined)
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">{t("audiocfg.maxMode")}</label>
        <Switch id={id} checked={data.maxMode === true} disabled={blocked && !data.maxMode} onCheckedChange={onChange} aria-describedby={id + "-hint"} />
      </div>
      <p id={id + "-hint"} className="text-xs text-muted-foreground">
        {blocked ? t("audiocfg.maxRequires") : t("audiocfg.maxCost")}
      </p>
    </div>
  )
}

export function SunoGenerateConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoGenerateData> & { nodeId?: string }) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_MODELS, { nodeType: "suno-generate", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  // A Suno field is "wired" (read-only) per the SINGLE shared predicate: a live
  // edge into its handle (bare `prompt` for the prompt field, `field-<key>` for
  // the secondary fields) OR a legacy `fieldMappings[field]` entry. Using the same
  // `isSunoFieldWired` the AI button uses keeps read-only ⇔ button-hidden in lockstep.
  const sunoEdges = edges ?? EMPTY_EDGES
  return (
    <div className="flex flex-col gap-3">
      <ConnectedAudioSources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? EMPTY_EDGES} />
      <FinalAudioPromptPreview
        consumerNodeId={nodeId}
        consumerType="suno-generate"
        userPrompt={data.prompt}
        userStyle={data.style}
        customMode={getEffectiveSunoCustomMode(data)}
        nodes={nodes}
        edges={edges ?? EMPTY_EDGES}
      />
      <SunoField field="prompt" label={t("node.prompt")} wired={isSunoFieldWired("prompt", data, sunoEdges, nodeId)} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <PromptHelperButton nodeType="suno-generate" currentPrompt={data.prompt || ""} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            {/* Warn-don't-block (prompt-length-counter.tsx): the field stays
                editable up to SUNO_HARD_CEILING — the same bound the route
                accepts — while PromptLengthCounter below surfaces the SELECTED
                version's cap and says the backend will truncate to it. */}
            <TagTextarea
              rows={3}
              value={data.prompt}
              onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ prompt: v }) }}
              placeholder={t("audiocfg.phDescribeSong")}
              maxLength={SUNO_HARD_CEILING}
              tagMode="suno"
              customTags={SUNO_SUGGESTION_ITEMS}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxSunoPromptChars(data.model, getEffectiveSunoCustomMode(data))} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.promptLyrics")} />
          </>
        )}
      </SunoField>
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoGenerateData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoCreditType(m.value, "suno-generate", data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} customMode={getEffectiveSunoCustomMode(data)} onChange={(maxMode) => onUpdate({ maxMode })} />
      <MappableField field="midiUrl" label={t("audiocfg.midiLabel")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <SunoMidiField value={data.midiUrl} custom={getEffectiveSunoCustomMode(data)} model={data.model}
          {...(nodeId ? { uploadId: `${nodeId}:midi` } : {})}
          onChange={(midiUrl) => onUpdate({ midiUrl })} />
      </MappableField>
      <ModelDescriptionHint modelId={data.model} />
      {/* KIE honours `duration` in custom mode on the V6 family only — the
          shared predicate is the single source of truth for that. */}
      {sunoModelHonoursDuration(data.model ?? DEFAULT_SUNO_MODEL) && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.durationSecondsOptional")}</label>
          <Input
            type="number" min={10} max={360} step={1}
            value={data.duration ?? ""}
            onChange={(e) => onUpdate({ duration: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            placeholder={t("audiocfg.phAuto")}
          />
          <p className="text-[11px] text-muted-foreground">
            {t("audiocfg.hintV6Duration")}
            {getEffectiveSunoCustomMode(data) ? t("common.sentenceEnd") : t("audiocfg.hintV6DurationInactive")}
          </p>
        </div>
      )}
      {(["title", "lyrics", "style", "negativeStyle"] as const).map((f) => {
        const meta = SUNO_FIELD_EDIT_META()[f]
        return (
          <SunoField key={f} field={meta.field} label={t(SUNO_FIELD_LABEL_KEYS[f])} wired={isSunoFieldWired(meta.field, data, sunoEdges, nodeId)} labelAction={isSunoAiField(meta.field) && nodeId ? <SunoFieldAiButton nodeId={nodeId} field={meta.field} /> : undefined}>
            <SunoFieldEditor meta={meta} data={data} onUpdate={onUpdate} nodeRefs={nodeRefs} refMap={refMap} variableDisplayMode={variableDisplayMode} />
          </SunoField>
        )
      })}
      <MappableField field="vocalGender" label={t("audiocfg.vocalGenderOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.vocalGender ?? "auto"} onValueChange={(v) => onUpdate({ vocalGender: v === "auto" ? undefined : v })}>
          <SelectTrigger aria-label={t("audiocfg.vocalGenderOptional")}><SelectValue placeholder={t("audiocfg.phAuto")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.phAuto")}</SelectItem>
            {surfaceVoiceGenderAllowed("male") && <SelectItem value="male">{t("audiocfg.male")}</SelectItem>}
            {surfaceVoiceGenderAllowed("female") && <SelectItem value="female">{t("audiocfg.female")}</SelectItem>}
          </SelectContent>
        </Select>
      </MappableField>
      {SUNO_SLIDER_META.map((s) => (
        <div key={s.key} className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-muted-foreground">{t(SUNO_SLIDER_LABEL_KEYS[s.key])}</label>
            <span className="text-xs text-muted-foreground">{(data[s.key] as number | undefined) ?? s.default}</span>
          </div>
          <input
            type="range" min={s.min} max={s.max} step={s.step}
            value={(data[s.key] as number | undefined) ?? s.default}
            onChange={(e) => onUpdate({ [s.key]: parseFloat(e.target.value) } as Partial<SunoGenerateData>)}
            className="w-full accent-[#ff0073]"
          />
          <p className="text-[11px] leading-tight text-muted-foreground">{t(SUNO_SLIDER_DESC_KEYS[s.key])}</p>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <input type="checkbox" id="suno-instrumental" checked={data.instrumental ?? false} onChange={(e) => onUpdate({ instrumental: e.target.checked })} className="accent-[#ff0073]" />
        <label htmlFor="suno-instrumental" className="text-xs font-medium text-muted-foreground">{t("audiocfg.instrumentalNoVocals")}</label>
      </div>
      {((data.sunoTaskId as string | undefined) || (data.sunoTrackId as string | undefined)) && (
        <div className="flex flex-col gap-2 pt-2 border-t border-border">
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">{t("audiocfg.outputIds")}</label>
          {(data.sunoTaskId as string | undefined) && (
            <div className="flex flex-col gap-0.5">
              <label className="text-[11px] text-muted-foreground">{t("audiocfg.taskId")}</label>
              <div className="text-[11px] font-mono bg-muted/40 px-2 py-1 rounded break-all select-all">{data.sunoTaskId as string}</div>
            </div>
          )}
          {(data.sunoTrackId as string | undefined) && (
            <div className="flex flex-col gap-0.5">
              <label className="text-[11px] text-muted-foreground">{t("audiocfg.trackId")}</label>
              <div className="text-[11px] font-mono bg-muted/40 px-2 py-1 rounded break-all select-all">{data.sunoTrackId as string}</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function SunoCoverConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoCoverData> & { nodeId?: string }) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_MODELS, { nodeType: "suno-cover", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintCoverReleased")}</p>
      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={3}
              value={data.prompt}
              onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ prompt: v }) }}
              placeholder={t("audiocfg.phDescribeCover")}
              maxLength={SUNO_HARD_CEILING}
              tagMode="suno"
              customTags={SUNO_SUGGESTION_ITEMS}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxSunoPromptChars(data.model, getEffectiveSunoCustomMode(data))} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.promptLyrics")} />
          </>
        )}
      </MappableField>
      <MappableField field="uploadUrl" label={t("audiocfg.sourceAudioUrl")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.uploadUrl ?? ""} onChange={(e) => onUpdate({ uploadUrl: e.target.value })} placeholder={t("audiocfg.phCoverUrl")} />
      </MappableField>
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoCoverData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoCreditType(m.value, "suno-cover", data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <ModelDescriptionHint modelId={data.model} />
      <MappableField field="title" label={t("audiocfg.titleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.title ?? ""} maxLength={SUNO_TITLE_MAX} onChange={(e) => onUpdate({ title: e.target.value })} placeholder={t("audiocfg.phCoverTitle")} />
      </MappableField>
      <MappableField field="lyrics" label={t("audiocfg.lyricsOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <>
          <TagTextarea
            rows={4}
            value={data.lyrics ?? ""}
            onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ lyrics: v }) }}
            placeholder={t("audiocfg.phWriteCoverLyrics")}
            maxLength={SUNO_HARD_CEILING}
            tagMode="suno"
            customTags={SUNO_LYRICS_SUGGESTION_ITEMS}
            nodeRefs={nodeRefs}
            displayMode={variableDisplayMode}
            refMap={refMap}
          />
          <PromptLengthCounter value={data.lyrics ?? ""} max={getMaxSunoPromptChars(data.model, getEffectiveSunoCustomMode(data))} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.lyrics")} />
        </>
      </MappableField>
      <MappableField field="style" label={t("audiocfg.styleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <>
          <TagTextarea
            rows={2}
            value={data.style ?? ""}
            onChange={(v) => { if (v.length <= 1000) onUpdate({ style: v }) }}
            placeholder={t("audiocfg.phGenreTags1")}
            maxLength={1000}
            tagMode="suno"
            customTags={SUNO_STYLE_SUGGESTION_ITEMS}
            nodeRefs={nodeRefs}
            displayMode={variableDisplayMode}
            refMap={refMap}
          />
          <PromptLengthCounter value={data.style ?? ""} max={getMaxSunoStyleChars(data.model)} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.style")} />
        </>
      </MappableField>
      <MappableField field="negativeStyle" label={t("audiocfg.negativeStyleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <TagTextarea
          rows={2}
          value={data.negativeStyle ?? ""}
          onChange={(v) => { if (v.length <= 500) onUpdate({ negativeStyle: v }) }}
          placeholder={t("audiocfg.phStylesToAvoidTags")}
          maxLength={500}
          tagMode="suno"
          customTags={SUNO_STYLE_SUGGESTION_ITEMS}
          nodeRefs={nodeRefs}
          displayMode={variableDisplayMode}
          refMap={refMap}
        />
      </MappableField>
      <MappableField field="vocalGender" label={t("audiocfg.vocalGenderOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.vocalGender ?? "auto"} onValueChange={(v) => onUpdate({ vocalGender: v === "auto" ? undefined : v })}>
          <SelectTrigger aria-label={t("audiocfg.vocalGenderOptional")}><SelectValue placeholder={t("audiocfg.phAuto")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.phAuto")}</SelectItem>
            {surfaceVoiceGenderAllowed("male") && <SelectItem value="male">{t("audiocfg.male")}</SelectItem>}
            {surfaceVoiceGenderAllowed("female") && <SelectItem value="female">{t("audiocfg.female")}</SelectItem>}
          </SelectContent>
        </Select>
      </MappableField>
      <div className="flex items-center gap-2">
        <input type="checkbox" id="suno-cover-instrumental" checked={data.instrumental ?? false} onChange={(e) => onUpdate({ instrumental: e.target.checked })} className="accent-[#ff0073]" />
        <label htmlFor="suno-cover-instrumental" className="text-xs font-medium text-muted-foreground">{t("audiocfg.instrumentalNoVocals")}</label>
      </div>
    </div>
  )
}

export function SunoExtendConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoExtendData> & { nodeId?: string }) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_MODELS, { nodeType: "suno-extend", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])

  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <MappableField field="audioId" label={t("audiocfg.audioIdFromSuno")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.audioId ?? ""} onChange={(e) => onUpdate({ audioId: e.target.value })} placeholder={t("audiocfg.phSunoTrackId")} />
      </MappableField>
      <SunoInheritedHint what="track" manual={data.audioId} inherited={inherited?.trackId} sourceLabel={inherited?.sourceLabel} />
      <MappableField field="continueAt" label={t("audiocfg.continueFrom")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input type="number" min={1} value={data.continueAt ?? 0} onChange={(e) => onUpdate({ continueAt: Number(e.target.value) })} placeholder={t("audiocfg.continueAtPlaceholder")} />
      </MappableField>
      <MappableField field="prompt" label={t("audiocfg.extensionPrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={3}
              value={data.prompt ?? ""}
              onChange={(v) => { if (v.length <= 5000) onUpdate({ prompt: v }) }}
              placeholder={t("audiocfg.phDescribeContinue")}
              maxLength={5000}
              tagMode="suno"
              customTags={SUNO_SUGGESTION_ITEMS}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt ?? ""} max={getMaxSunoPromptChars(data.model, getEffectiveSunoCustomMode(data))} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.promptLyrics")} />
          </>
        )}
      </MappableField>
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoExtendData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoCreditType(m.value, "suno-extend", data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <ModelDescriptionHint modelId={data.model} />
      <MappableField field="title" label={t("audiocfg.titleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.title ?? ""} maxLength={SUNO_TITLE_MAX} onChange={(e) => onUpdate({ title: e.target.value })} placeholder={t("audiocfg.phExtendedTitle")} />
      </MappableField>
      <MappableField field="style" label={t("audiocfg.styleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <>
          <TagTextarea
            rows={2}
            value={data.style ?? ""}
            onChange={(v) => { if (v.length <= 1000) onUpdate({ style: v }) }}
            placeholder={t("audiocfg.phGenreTags2")}
            maxLength={1000}
            tagMode="suno"
            customTags={SUNO_STYLE_SUGGESTION_ITEMS}
            nodeRefs={nodeRefs}
            displayMode={variableDisplayMode}
            refMap={refMap}
          />
          <PromptLengthCounter value={data.style ?? ""} max={getMaxSunoStyleChars(data.model)} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.style")} />
        </>
      </MappableField>
      <div className="flex items-center gap-2">
        <input type="checkbox" id="suno-extend-customParams" checked={data.defaultParamFlag ?? true} onChange={(e) => onUpdate({ defaultParamFlag: e.target.checked })} className="accent-[#ff0073]" />
        {/* Checked sends defaultParamFlag: true, which the provider reads as CUSTOM
            mode (your style, title and continue-from), despite the flag's name. */}
        <label htmlFor="suno-extend-customParams" className="text-xs font-medium text-muted-foreground">{t("audiocfg.extendUseMySettings")}</label>
      </div>
    </div>
  )
}

export function SunoLyricsConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoLyricsData> & { nodeId?: string }) {
  const t = useT()
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={3}
              value={data.prompt}
              onChange={(v) => { if (v.length <= 1000) onUpdate({ prompt: v }) }}
              placeholder={t("audiocfg.phDescribeLyrics")}
              maxLength={1000}
              tagMode="suno"
              customTags={SUNO_STYLE_SUGGESTION_ITEMS}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <p className="text-xs text-muted-foreground mt-1">{data.prompt.length}/1000</p>
          </>
        )}
      </MappableField>
      {data.generatedText && (
        <div className="rounded-md border bg-muted/30 p-2 text-xs max-h-40 overflow-y-auto whitespace-pre-wrap">
          {data.generatedTitle && <p className="font-medium mb-1">{data.generatedTitle}</p>}
          {data.generatedText}
        </div>
      )}
    </div>
  )
}

/**
 * Shared manual Task ID / Audio ID entry for Suno consumer nodes (separate /
 * music-video / replace-section / add-instrumental / add-vocals / convert-wav).
 * At run time a wired Suno connection wins over these fields (inputs-first in
 * both the FE run and the orchestrator); manual entry unlocks running against
 * a track from an earlier session without re-generating it.
 */
function SunoIdFields({ taskId, audioId, inherited, onUpdate }: {
  readonly taskId?: string
  readonly audioId?: string
  /** What a connected Suno node hands this node at run time (#819). */
  readonly inherited?: UpstreamSunoIds | null
  readonly onUpdate: (updates: { taskId?: string; audioId?: string }) => void
}) {
  const t = useT()
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.taskId")}</label>
        <Input value={taskId ?? ""} onChange={(e) => onUpdate({ taskId: e.target.value })} placeholder={inherited?.taskId ? t("audiocfg.inheritedValue", { value: inherited.taskId }) : t("audiocfg.phSunoTaskId")} aria-describedby={inherited?.taskId ? sunoInheritedHintId("task") : undefined} />
        <SunoInheritedHint what="task" manual={taskId} inherited={inherited?.taskId} sourceLabel={inherited?.sourceLabel} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.audioId")}</label>
        <Input value={audioId ?? ""} onChange={(e) => onUpdate({ audioId: e.target.value })} placeholder={inherited?.trackId ? t("audiocfg.inheritedValue", { value: inherited.trackId }) : t("audiocfg.phSunoAudioId")} aria-describedby={inherited?.trackId ? sunoInheritedHintId("track") : undefined} />
        <SunoInheritedHint what="track" manual={audioId} inherited={inherited?.trackId} sourceLabel={inherited?.sourceLabel} />
      </div>
      {!inherited && (
        <p className="text-[11px] text-muted-foreground">{t("audiocfg.resolvedFromSunoNode")}</p>
      )}
    </>
  )
}

/** The hint's DOM id — the manual field points at it via `aria-describedby`, since the inherited id otherwise lives only in a placeholder that vanishes on typing. One Suno panel is mounted at a time. */
function sunoInheritedHintId(what: "track" | "task"): string {
  return `suno-inherited-${what}`
}

/**
 * The id a connected Suno node hands this node, rendered under the manual
 * field. A wired Extend/Separate/… used to show an EMPTY required-looking
 * field while the run resolved the id fine (#819) — the only rational response
 * was to copy the id by hand. Precedence is unchanged and stated: a live
 * connection wins over the manual value.
 */
export function SunoInheritedHint({ what, manual, inherited, sourceLabel }: {
  readonly what: "track" | "task"
  readonly manual?: string
  readonly inherited?: string
  readonly sourceLabel?: string
}) {
  const t = useT()
  if (!inherited) return null
  const from = sourceLabel ? t("audiocfg.fromSource", { source: sourceLabel }) : t("audiocfg.fromConnectedNodeLower")
  return (
    <p id={sunoInheritedHintId(what)} className="text-[11px] text-muted-foreground" data-testid={`suno-inherited-${what}`}>
      {manual?.trim()
        ? <>{t(what === "task" ? "audiocfg.inheritedPrecedencePreTask" : "audiocfg.inheritedPrecedencePreTrack")} <span className="font-mono text-foreground/80">{inherited}</span> {t("audiocfg.inheritedPrecedencePost")}</>
        : <>{t("audiocfg.inheritedFromPre", { from })} <span className="font-mono text-foreground/80">{inherited}</span> {t("audiocfg.inheritedFromPost")}</>}
    </p>
  )
}

export function SunoSeparateConfig({ data, onUpdate, nodes, edges, nodeId }: ConfigProps<SunoSeparateData> & { nodeId?: string }) {
  const t = useT()
  const fallbackSwitchId = useId()
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])
  const lane = useMemo(() => sunoSeparateLane(nodeId, nodes, edges, data.taskId), [nodeId, nodes, edges, data.taskId])
  const mode: SunoSeparateType = data.type ?? "separate_vocal"
  const oneInstrument = mode === "split_stem_advanced"
  // Other audio wired and no Suno id anywhere: the run separates by URL, so the
  // id fields would only invite pasting ids that are not needed.
  const showSunoIds = !(lane === "upload" && !inherited && !data.audioId?.trim())
  // Every stem the last run returned, beyond the vocals / instrumental shown above.
  const stems = SUNO_SEPARATE_STEM_FIELDS
    .filter((field) => field !== "vocalUrl" && field !== "instrumentalUrl")
    .flatMap((field) => (data[field] ? [{ field, url: data[field] }] : []))
  const takes = [
    { n: 1, isolated: data.isolatedUrl, without: data.withoutUrl },
    { n: 2, isolated: data.isolated2Url, without: data.without2Url },
  ].filter((take) => take.isolated || take.without)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.separationType")}</label>
        <Select value={mode} onValueChange={(v) => onUpdate({ type: v as SunoSeparateType })}>
          <SelectTrigger aria-label={t("audiocfg.separationType")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {SUNO_SEPARATE_TYPES.map((type) => (
              <SelectItem key={type} value={type}>{t(SUNO_SEPARATE_TYPE_LABEL_KEYS[type])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {oneInstrument && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.stemToIsolate")}</label>
          {/* KIE's instrument names, shown verbatim (decided 2026-10-19: not translated). */}
          <Select value={data.stemName ?? DEFAULT_SUNO_STEM_NAME} onValueChange={(v) => onUpdate({ stemName: v as SunoStemName })}>
            <SelectTrigger aria-label={t("audiocfg.stemToIsolate")}><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-72">
              {SUNO_STEM_NAMES.map((name) => (
                <SelectItem key={name} value={name}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={fallbackSwitchId}>{t("audiocfg.fallbackToDemucs")}</Label>
          <Switch
            id={fallbackSwitchId}
            checked={data.fallbackToDemucs ?? false}
            disabled={oneInstrument}
            onCheckedChange={(v) => onUpdate({ fallbackToDemucs: v })}
            aria-describedby={`${fallbackSwitchId}-hint`}
          />
        </div>
        <p id={`${fallbackSwitchId}-hint`} className="text-[11px] text-muted-foreground">{t("audiocfg.fallbackToDemucsHint")}</p>
      </div>
      {showSunoIds && <SunoIdFields taskId={data.taskId} audioId={data.audioId} inherited={inherited} onUpdate={onUpdate} />}
      {data.vocalUrl && (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.vocal")}</label>
          <WaveformAudioPlayer url={data.vocalUrl} label={t("audiocfg.vocal")} variant="compact" className="w-full" />
        </div>
      )}
      {data.instrumentalUrl && (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.instrumental")}</label>
          <WaveformAudioPlayer url={data.instrumentalUrl} label={t("audiocfg.instrumental")} variant="compact" className="w-full" />
        </div>
      )}
      {stems.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="suno-separate-stems">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.stems")}</label>
          {stems.map(({ field, url }) => (
            <div key={field} className="flex flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground">{t(SUNO_SEPARATE_STEM_LABEL_KEYS[field])}</span>
              <WaveformAudioPlayer url={url} label={t(SUNO_SEPARATE_STEM_LABEL_KEYS[field])} variant="compact" className="w-full" />
            </div>
          ))}
        </div>
      )}
      {takes.map((take) => (
        <div key={take.n} className="flex flex-col gap-1.5" data-testid={`suno-separate-take-${take.n}`}>
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.take", { n: take.n })}</label>
          {take.isolated && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground">{t("audiocfg.takeIsolated")}</span>
              <WaveformAudioPlayer url={take.isolated} label={t("audiocfg.takeIsolated")} variant="compact" className="w-full" />
            </div>
          )}
          {take.without && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground">{t("audiocfg.takeWithout")}</span>
              <WaveformAudioPlayer url={take.without} label={t("audiocfg.takeWithout")} variant="compact" className="w-full" />
            </div>
          )}
        </div>
      ))}
      {/* Runs saved before the per-stem fields kept their stems in one record. */}
      {data.stems && Object.keys(data.stems).length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.stems")}</label>
          {Object.entries(data.stems).map(([name, url]) => (
            <div key={name} className="flex flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground capitalize">{name.replace(/_/g, " ")}</span>
              <WaveformAudioPlayer url={url} variant="compact" className="w-full" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function AudioFxConfig({ data, onUpdate }: { readonly data: AudioFxData; readonly onUpdate: (updates: Partial<AudioFxData>) => void }) {
  const t = useT()
  const isCustom = data.preset === "custom"
  const isReverb = AUDIO_FX_REVERB_PRESETS.has(data.preset)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("field.effect")}</label>
        <Select value={data.preset} onValueChange={(v) => onUpdate({ preset: v as AudioFxData["preset"] })}>
          <SelectTrigger aria-label={t("field.effect")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {AUDIO_FX_PRESETS.map((p) => (<SelectItem key={p} value={p}>{t(AUDIO_FX_PRESET_LABEL_KEYS[p])}</SelectItem>))}
          </SelectContent>
        </Select>
      </div>
      {isReverb && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.wetDryMix")}{t("common.labelColon")}{data.mix ?? t("vidcfg.phAutoLower")}</label>
          <Slider min={0} max={100} step={1} value={[data.mix ?? 30]} onValueChange={(vals) => onUpdate({ mix: vals[0] })} />
          <p className="text-[11px] text-muted-foreground">{t("audiocfg.hintHigherRoom")}</p>
        </div>
      )}
      {(isCustom || data.preset === "echo") && (
        <>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.delayMs")}{t("common.labelColon")}{data.delayMs ?? 250}</label>
            <Slider min={20} max={2000} step={10} value={[data.delayMs ?? 250]} onValueChange={(vals) => onUpdate({ delayMs: vals[0] })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.decay")}{t("common.labelColon")}{data.decay ?? 0.4}</label>
            <Slider min={0.1} max={0.9} step={0.05} value={[data.decay ?? 0.4]} onValueChange={(vals) => onUpdate({ decay: vals[0] })} />
          </div>
        </>
      )}
      {isCustom && (
        <>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.eqLow")}{t("common.labelColon")}{data.eqLow ?? 0}</label>
            <Slider min={-20} max={20} step={1} value={[data.eqLow ?? 0]} onValueChange={(vals) => onUpdate({ eqLow: vals[0] })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.eqHigh")}{t("common.labelColon")}{data.eqHigh ?? 0}</label>
            <Slider min={-20} max={20} step={1} value={[data.eqHigh ?? 0]} onValueChange={(vals) => onUpdate({ eqHigh: vals[0] })} />
          </div>
        </>
      )}
    </div>
  )
}

export function SilenceDetectConfig({ data, onUpdate }: { readonly data: SilenceDetectNodeData; readonly onUpdate: (updates: Partial<SilenceDetectNodeData>) => void }) {
  const t = useT()
  const thresholdDb = data.thresholdDb ?? -35
  const minSilenceMs = data.minSilenceMs ?? 700
  const padMs = data.padMs ?? 120
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.silenceThreshold")}{t("common.labelColon")}{thresholdDb}</label>
        <Slider min={-60} max={-10} step={1} value={[thresholdDb]} onValueChange={(vals) => onUpdate({ thresholdDb: vals[0] })} />
        <p className="text-[11px] text-muted-foreground">{t("audiocfg.silenceThresholdHint")}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.silenceMinSilence")}{t("common.labelColon")}{minSilenceMs}</label>
        <Slider min={100} max={3000} step={50} value={[minSilenceMs]} onValueChange={(vals) => onUpdate({ minSilenceMs: vals[0] })} />
        <p className="text-[11px] text-muted-foreground">{t("audiocfg.silenceMinSilenceHint")}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.silencePadding")}{t("common.labelColon")}{padMs}</label>
        <Slider min={0} max={1000} step={10} value={[padMs]} onValueChange={(vals) => onUpdate({ padMs: vals[0] })} />
        <p className="text-[11px] text-muted-foreground">{t("audiocfg.silencePaddingHint")}</p>
      </div>
    </div>
  )
}

/** The reference Select's value for "no explicit reference" (the first source). */
const AUDIO_SYNC_FIRST_SOURCE = "__first__"

export function AudioSyncConfig({ data, onUpdate, sources }: ConfigProps<AudioSyncNodeData>) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  // Only the recordings wired into `sources` belong here, one row per upstream
  // node (the node id IS the recording's id in the result).
  const recordings = useMemo(() => {
    const seen = new Set<string>()
    return sources.filter((s) => s.targetHandle === AUDIO_SYNC_SOURCES_HANDLE && !seen.has(s.id) && (seen.add(s.id), true))
  }, [sources])
  const ordered = applyMediaOrder(recordings, data.sourceOrder ?? [])
  const reference = data.reference && recordings.some((r) => r.id === data.reference) ? data.reference : undefined
  const recordingIds = recordings.map((r) => r.id).join("\u0000")

  // Fail-safe: a reference whose recording was unwired is cleared, so the panel
  // shows what a run will do (measure against the first source) — the runtime
  // makes the same call itself (payload-builder / execute-node), so this is the
  // display half, not the invariant.
  useEffect(() => {
    if (data.reference && recordings.length > 0 && !recordings.some((r) => r.id === data.reference)) {
      onUpdate({ reference: undefined })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingIds, data.reference])

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-muted-foreground">{t("audiocfg.audioSyncHint")}</p>

      <div className="flex flex-col gap-1.5">
        <Label>{t("audiocfg.audioSyncSources")}</Label>
        <ConnectedMediaList
          sources={recordings}
          mediaOrder={data.sourceOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ sourceOrder: order })}
          mediaType="any"
          primaryLabel={reference ? undefined : t("audiocfg.audioSyncReference")}
          emptyMessage={t("audiocfg.audioSyncSourcesEmpty")}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("audiocfg.audioSyncReference")}</Label>
        <Select
          value={reference ?? AUDIO_SYNC_FIRST_SOURCE}
          onValueChange={(v) => onUpdate({ reference: v === AUDIO_SYNC_FIRST_SOURCE ? undefined : v })}
          disabled={recordings.length === 0}
        >
          <SelectTrigger aria-label={t("audiocfg.audioSyncReferenceAria")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={AUDIO_SYNC_FIRST_SOURCE}>{t("audiocfg.audioSyncReferenceFirst")}</SelectItem>
            {ordered.map((r) => (
              <SelectItem key={r.id} value={r.id}>{localizeNode(r.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">{t("audiocfg.audioSyncReferenceHint")}</p>
      </div>
    </div>
  )
}

const SEPARATION_ENGINES = [
  { value: "demucs", label: "Demucs" },
  { value: "seed-audio-1-5-separation", label: "Seed Audio 1.5" },
] as const

export function AudioSeparationConfig({ data, onUpdate }: { readonly data: AudioSeparationData; readonly onUpdate: (updates: Partial<AudioSeparationData>) => void }) {
  const t = useT()
  const engine = data.provider ?? "demucs"
  if (engine === "seed-audio-1-5-separation") {
    return (
      <div className="flex flex-col gap-3">
        <EngineSelect value={engine} choices={SEPARATION_ENGINES} onChange={(v) => onUpdate({ provider: v })} />
        <SeedAudioPromptField
          value={data.prompt}
          onChange={(prompt) => onUpdate({ prompt })}
          labelKey="audiocfg.seedTracksPrompt"
          placeholderKey="audiocfg.seedTracksPh"
          hintKey="audiocfg.seedTracksHint"
        />
        <SeedAudioOutputFormatSelect value={data.outputFormat} onChange={(outputFormat) => onUpdate({ outputFormat })} />
        {data.vocalUrl && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.vocals")}</label>
            <WaveformAudioPlayer url={data.vocalUrl} variant="compact" className="w-full" />
          </div>
        )}
        {data.instrumentalUrl && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.instrumental")}</label>
            <WaveformAudioPlayer url={data.instrumentalUrl} variant="compact" className="w-full" />
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <EngineSelect value={engine} choices={SEPARATION_ENGINES} onChange={(v) => onUpdate({ provider: v })} />
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("field.mode")}</label>
        <Select value={data.mode} onValueChange={(v) => onUpdate({ mode: v as AudioSeparationData["mode"] })}>
          <SelectTrigger aria-label={t("field.mode")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="vocal_instrumental">{t("audiocfg.vocalInstrumental")}</SelectItem>
            <SelectItem value="stems">{t("audiocfg.fullStems")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("field.quality")}</label>
        <Select value={data.quality} onValueChange={(v) => onUpdate({ quality: v as AudioSeparationData["quality"] })}>
          <SelectTrigger aria-label={t("field.quality")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.phAuto")}</SelectItem>
            <SelectItem value="fast">{t("audiocfg.fast")}</SelectItem>
            <SelectItem value="best">{t("audiocfg.bestSlower")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {data.vocalUrl && (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.vocals")}</label>
          <WaveformAudioPlayer url={data.vocalUrl} variant="compact" className="w-full" />
        </div>
      )}
      {data.instrumentalUrl && (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">{t("audiocfg.instrumental")}</label>
          <WaveformAudioPlayer url={data.instrumentalUrl} variant="compact" className="w-full" />
        </div>
      )}
    </div>
  )
}

export function SunoMusicVideoConfig({ data, onUpdate, nodes, edges, nodeId }: ConfigProps<SunoMusicVideoData> & { nodeId?: string }) {
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])

  return (
    <div className="flex flex-col gap-3">
      <SunoIdFields taskId={data.taskId} audioId={data.audioId} inherited={inherited} onUpdate={onUpdate} />
      {data.generatedVideoUrl && (
        <div className="rounded-md border overflow-hidden">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption -- the music video Suno generated; no captions exist for it */}
          <video src={data.generatedVideoUrl} controls className="w-full" />
        </div>
      )}
    </div>
  )
}

export function SunoMashupConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodeRefs, refMap, variableDisplayMode }: ConfigProps<SunoMashupData>) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_MODELS, { nodeType: "suno-mashup", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  const vocals = sunoMashupVocalsOf(data.vocals)
  // A stored value that is none of the five shows no choice (the run refuses
  // it), so picking any option, the default included, replaces it.
  const vocalsUnknown = sunoMashupVocalsRefusal(data.vocals) !== undefined
  // The server cuts the style to the model's limit (V4: 200), so the box stops there too.
  const styleMax = Math.min(SUNO_MASHUP_STYLE_MAX, getMaxSunoStyleChars(data.model))
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintMashup")}</p>
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoMashupData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoMashupCreditId(vocals, data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <ModelDescriptionHint modelId={data.model} />
      <MashupVocalsChoice maxMode={data.maxMode} value={vocals} unknown={vocalsUnknown} onChange={(v) => onUpdate({ vocals: v })} />
      {vocals === "lyrics" && (
        <MappableField field="lyrics" label={t("audiocfg.fieldLyrics")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <>
            <TagTextarea
              rows={5}
              value={data.lyrics ?? ""}
              onChange={(v) => { if (v.length <= SUNO_MASHUP_LYRICS_MAX) onUpdate({ lyrics: v }) }}
              placeholder={t("audiocfg.phMashupLyrics")}
              maxLength={SUNO_MASHUP_LYRICS_MAX}
              tagMode="suno"
              customTags={SUNO_LYRICS_SUGGESTION_ITEMS}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
            />
            <PromptLengthCounter value={data.lyrics ?? ""} max={SUNO_MASHUP_LYRICS_MAX} noun={t("audiocfg.lyrics")} />
          </>
        </MappableField>
      )}
      <MappableField field="title" label={t("audiocfg.titleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.title ?? ""} maxLength={SUNO_TITLE_MAX} onChange={(e) => onUpdate({ title: e.target.value })} placeholder={t("audiocfg.phMashupTitle")} />
      </MappableField>
      <MappableField field="style" label={t("audiocfg.styleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <>
          <TagTextarea rows={2} value={data.style ?? ""} onChange={(v) => { if (v.length <= styleMax || v.length < (data.style ?? "").length) onUpdate({ style: v }) }} placeholder={t("audiocfg.phMashupStyle")} maxLength={styleMax} tagMode="suno" customTags={SUNO_STYLE_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} />
          <PromptLengthCounter value={data.style ?? ""} max={styleMax} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.style")} />
        </>
      </MappableField>
      {vocals !== "music-only" && (
        <MappableField field="vocalGender" label={t("audiocfg.vocalGenderOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select value={data.vocalGender || "auto"} onValueChange={(v) => onUpdate({ vocalGender: v === "auto" ? "" : v })}>
            <SelectTrigger aria-label={t("audiocfg.vocalGender")}><SelectValue placeholder={t("audiocfg.phAuto")} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{t("audiocfg.phAuto")}</SelectItem>
              {surfaceVoiceGenderAllowed("male") && <SelectItem value="male">{t("audiocfg.male")}</SelectItem>}
              {surfaceVoiceGenderAllowed("female") && <SelectItem value="female">{t("audiocfg.female")}</SelectItem>}
            </SelectContent>
          </Select>
        </MappableField>
      )}
      {vocals === "songs" && (
        <MashupAdvancedSettings
          linesPerTurn={sunoMashupLinesPerTurnOf(data.linesPerTurn)}
          onChange={(linesPerTurn) => onUpdate({ linesPerTurn })}
        />
      )}
    </div>
  )
}

export function SunoReplaceSectionConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoReplaceSectionData> & { nodeId?: string }) {
  const t = useT()
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])

  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintReplaceSection")}</p>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <SunoIdFields taskId={data.taskId} audioId={data.audioId} inherited={inherited} onUpdate={onUpdate} />
      <MappableField field="infillStartS" label={t("audiocfg.startTime")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input type="number" min={0} step={1} value={data.infillStartS ?? ""} onChange={(e) => onUpdate({ infillStartS: e.target.value === "" ? undefined : parseFloat(e.target.value) })} placeholder="0" />
      </MappableField>
      <MappableField field="infillEndS" label={t("audiocfg.endTime")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input type="number" min={0} step={1} value={data.infillEndS ?? ""} onChange={(e) => onUpdate({ infillEndS: e.target.value === "" ? undefined : parseFloat(e.target.value) })} placeholder="30" />
      </MappableField>
      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            {/* No `model` field on this route (sunoReplaceSectionBody) — the
                backend always clamps with clampSunoFields(parsed.data, { customMode: true }),
                so the cap here mirrors that call exactly (undefined model, custom mode true). */}
            <TagTextarea rows={3} value={data.prompt ?? ""} onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ prompt: v }) }} placeholder={t("audiocfg.phDescribeReplacement")} maxLength={SUNO_HARD_CEILING} tagMode="suno" customTags={SUNO_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} snippets={promptSnippets} />
            <PromptLengthCounter value={data.prompt ?? ""} max={getMaxSunoPromptChars(undefined, true)} noun={t("audiocfg.prompt")} />
          </>
        )}
      </MappableField>
      <MappableField field="tags" label={t("audiocfg.tagsOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <TagTextarea rows={2} value={data.tags ?? ""} onChange={(v) => { if (v.length <= 500) onUpdate({ tags: v }) }} placeholder={t("audiocfg.phStyleTags")} maxLength={500} tagMode="suno" customTags={SUNO_STYLE_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} />
      </MappableField>
      <MappableField field="title" label={t("audiocfg.titleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.title ?? ""} maxLength={SUNO_TITLE_MAX} onChange={(e) => onUpdate({ title: e.target.value })} placeholder={t("audiocfg.phSongTitle")} />
      </MappableField>
      <MappableField field="fullLyrics" label={t("audiocfg.fullLyricsPostEdit")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <>
          <TagTextarea rows={4} value={data.fullLyrics ?? ""} onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ fullLyrics: v }) }} placeholder={t("audiocfg.phFullLyrics")} maxLength={SUNO_HARD_CEILING} tagMode="suno" customTags={SUNO_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} />
          <PromptLengthCounter value={data.fullLyrics ?? ""} max={getMaxSunoPromptChars(undefined, true)} noun={t("audiocfg.lyrics")} />
        </>
      </MappableField>
      <MappableField field="negativeTags" label={t("audiocfg.negativeTagsOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.negativeTags ?? ""} maxLength={500} onChange={(e) => onUpdate({ negativeTags: e.target.value })} placeholder={t("audiocfg.phStylesToAvoidRock")} />
      </MappableField>
    </div>
  )
}

export function SunoStyleBoostConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoStyleBoostData> & { nodeId?: string }) {
  const t = useT()
  const styleBoostSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "content")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.content,
    promptField: "content",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: styleBoostSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintEnhanceStyle")}</p>
      <MappableField field="content" label={t("field.content")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={styleBoostSnippets} value={data.content || ""} onInsert={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ content: v }) }} target="prompt" media="audio" />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={4 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={4}
              value={data.content ?? ""}
              onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ content: v }) }}
              placeholder={t("audiocfg.phEnhanceStyle")}
              maxLength={SUNO_HARD_CEILING}
              tagMode="suno"
              customTags={SUNO_STYLE_SUGGESTION_ITEMS}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={styleBoostSnippets}
            />
            <PromptLengthCounter value={data.content ?? ""} max={getMaxSunoPromptChars(undefined, true)} noun={t("audiocfg.content")} />
          </>
        )}
      </MappableField>
      {data.generatedText && (
        <div>
          <Label>{t("audiocfg.result")}</Label>
          <div className="rounded-md border bg-muted/30 p-2 text-xs max-h-40 overflow-y-auto whitespace-pre-wrap">
            {data.generatedText}
          </div>
        </div>
      )}
    </div>
  )
}

export function SunoAddInstrumentalConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoAddInstrumentalData> & { nodeId?: string }) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_ADD_TRACK_MODEL_OPTIONS, { nodeType: "suno-add-instrumental", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintAddInstrumental")}</p>
      <SunoIdFields taskId={data.taskId} audioId={data.audioId} inherited={inherited} onUpdate={onUpdate} />
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoAddInstrumentalData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoCreditType(m.value, "suno-add-instrumental", data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <ModelDescriptionHint modelId={data.model} />
      <SunoAddTrackFields data={data} onUpdate={onUpdate} withPrompt={false} nodeRefs={nodeRefs} refMap={refMap} variableDisplayMode={variableDisplayMode} />
    </div>
  )
}

export function SunoAddVocalsConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoAddVocalsData> & { nodeId?: string }) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_ADD_TRACK_MODEL_OPTIONS, { nodeType: "suno-add-vocals", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintAddVocals")}</p>
      <SunoIdFields taskId={data.taskId} audioId={data.audioId} inherited={inherited} onUpdate={onUpdate} />
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoAddVocalsData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoCreditType(m.value, "suno-add-vocals", data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <ModelDescriptionHint modelId={data.model} />
      <SunoAddTrackFields data={data} onUpdate={onUpdate} withPrompt={true} nodeRefs={nodeRefs} refMap={refMap} variableDisplayMode={variableDisplayMode} />
    </div>
  )
}

export function SunoConvertWavConfig({ data, onUpdate, nodes, edges, nodeId }: ConfigProps<SunoConvertWavData> & { nodeId?: string }) {
  const t = useT()
  // The ids a connected Suno node will hand this node at run time — shown so a
  // wired node reads as configured, not empty (#819).
  const inherited = useMemo(() => findUpstreamSunoIds(nodeId, nodes, edges), [nodeId, nodes, edges])

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintConvertWav")}</p>
      <SunoIdFields taskId={data.taskId} audioId={data.audioId} inherited={inherited} onUpdate={onUpdate} />
    </div>
  )
}

export function SunoUploadExtendConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SunoUploadExtendData> & { nodeId?: string }) {
  const t = useT()
  const offeredSunoModels = useOfferedModels(SUNO_MODELS, { nodeType: "suno-upload-extend", field: "model" }, data.model || DEFAULT_SUNO_MODEL)
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t("audiocfg.hintExtendUploaded")}</p>
      <MappableField field="model" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.model || DEFAULT_SUNO_MODEL} onValueChange={(v) => onUpdate({ model: v as SunoUploadExtendData["model"] })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredSunoModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} creditId={sunoCreditType(m.value, "suno-upload-extend", data.maxMode)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <SunoMaxSwitch data={data} onChange={(maxMode) => onUpdate({ maxMode })} />
      <ModelDescriptionHint modelId={data.model} />
      <MappableField field="prompt" label={t("audiocfg.promptOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            {/* sunoUploadExtendBody has no `customMode` field — the backend
                always clamps with clampSunoFields(parsed.data), i.e.
                custom = data.customMode ?? false, so this passes `false`
                literally rather than getEffectiveSunoCustomMode(data) (whose
                style/title heuristic would disagree with the route here). */}
            <TagTextarea rows={3} value={data.prompt ?? ""} onChange={(v) => { if (v.length <= SUNO_HARD_CEILING) onUpdate({ prompt: v }) }} placeholder={t("audiocfg.phDescribeExtension")} maxLength={SUNO_HARD_CEILING} tagMode="suno" customTags={SUNO_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} snippets={promptSnippets} />
            <PromptLengthCounter value={data.prompt ?? ""} max={getMaxSunoPromptChars(data.model, false)} modelLabel={data.model ?? DEFAULT_SUNO_MODEL} noun={t("audiocfg.prompt")} />
          </>
        )}
      </MappableField>
      <MappableField field="continueAt" label={t("audiocfg.continueAt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input type="number" min={1} step={1} value={data.continueAt ?? ""} onChange={(e) => onUpdate({ continueAt: e.target.value === "" ? undefined : parseFloat(e.target.value) })} placeholder={t("audiocfg.continueAtPlaceholder")} />
      </MappableField>
      <div className="flex items-center gap-2">
        <Checkbox id="upload-extend-default" checked={data.defaultParamFlag} onCheckedChange={(v) => onUpdate({ defaultParamFlag: !!v })} />
        {/* Checked = defaultParamFlag: true = the provider's custom mode (see Suno Extend). */}
        <Label htmlFor="upload-extend-default" className="text-xs">{t("audiocfg.uploadExtendUseMySettings")}</Label>
      </div>
      <MappableField field="title" label={t("audiocfg.titleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input value={data.title ?? ""} maxLength={SUNO_TITLE_MAX} onChange={(e) => onUpdate({ title: e.target.value })} placeholder={t("audiocfg.phSongTitle")} />
      </MappableField>
      <MappableField field="style" label={t("audiocfg.styleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <TagTextarea rows={2} value={data.style ?? ""} onChange={(v) => { if (v.length <= 500) onUpdate({ style: v }) }} placeholder={t("audiocfg.phGenreTags3")} maxLength={500} tagMode="suno" customTags={SUNO_STYLE_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} />
      </MappableField>
      <MappableField field="negativeStyle" label={t("audiocfg.negativeStyleOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <TagTextarea rows={2} value={data.negativeStyle ?? ""} onChange={(v) => { if (v.length <= 500) onUpdate({ negativeStyle: v }) }} placeholder={t("audiocfg.phStylesToAvoid")} maxLength={500} tagMode="suno" customTags={SUNO_STYLE_SUGGESTION_ITEMS} nodeRefs={nodeRefs} displayMode={variableDisplayMode} refMap={refMap} />
      </MappableField>
      <MappableField field="vocalGender" label={t("audiocfg.vocalGenderOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.vocalGender ?? "auto"} onValueChange={(v) => onUpdate({ vocalGender: v === "auto" ? "" : v })}>
          <SelectTrigger aria-label={t("audiocfg.vocalGender")}><SelectValue placeholder={t("audiocfg.phAuto")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.phAuto")}</SelectItem>
            {surfaceVoiceGenderAllowed("male") && <SelectItem value="male">{t("audiocfg.male")}</SelectItem>}
            {surfaceVoiceGenderAllowed("female") && <SelectItem value="female">{t("audiocfg.female")}</SelectItem>}
          </SelectContent>
        </Select>
      </MappableField>
    </div>
  )
}

export function TranscribeConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeId }: ConfigProps<TranscribeData> & { nodeId?: string }) {
  const t = useT()
  // This node's transcript feeds an Add Captions node on a lane that returns no
  // word timings — the run can only fail, AFTER paying for the transcription.
  // Same shared graph walk the pre-run gate uses, so the panel and the refusal
  // can't disagree about which graphs are broken.
  const wordlessWarning = useMemo(
    () => wordlessTranscriptWarning(nodeId, nodes, edges),
    [nodeId, nodes, edges],
  )
  // Persist the UI's default (step-12b fail-safe pattern): the Select SHOWS
  // elevenlabs-stt when provider is undefined, but the backend defaults an
  // absent provider to whisper — so an untouched node ran a different lane
  // than the panel displayed (surfaced by the #761 review, worse once all
  // three lanes became selectable). Writing the shown default makes the
  // stored data match the pixels.
  useEffect(() => {
    if (data.provider === undefined) onUpdate({ provider: "elevenlabs-stt" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.provider])
  // Step-12b fail-safe: a translation is Nemotron's alone, so switching to an
  // engine that cannot translate clears the stale choice (the run would refuse it).
  useEffect(() => {
    const patch = transcribeTranslationSnap(data.provider, data.targetLanguage)
    if (patch) onUpdate(patch)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.provider, data.targetLanguage])
  const isNemotron = data.provider === "nemotron-3-5-transcribe"
  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.provider || "elevenlabs-stt"} onValueChange={(v) => onUpdate({ provider: v as TranscribeData["provider"] })}>
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {/* All three backend lanes are selectable again (#761): the two
                whisper lanes run on a Replicate key locally and — like
                elevenlabs-stt — through the nodaro.ai connection on keyless
                installs (the cloud holds keys for both). They were commented
                out as dead code while no lane could serve them. */}
            <SelectItem value="elevenlabs-stt">{t("audiocfg.providerElevenLabsStt")}</SelectItem>
            {/* Whisper is the one lane with no per-word timings — say so in the
                option itself, so the trade-off is visible before it is picked
                rather than after a paid run hands back `words: []`. */}
            <SelectItem value="whisper">{t("audiocfg.providerWhisper")} — {t("audiocfg.noWordTimings")}</SelectItem>
            <SelectItem value="incredibly-fast-whisper">{t("audiocfg.providerIncrediblyFastWhisper")}</SelectItem>
            <SelectItem value="nemotron-3-5-transcribe">{t("audiocfg.providerNemotron")}</SelectItem>
          </SelectContent>
        </Select>
      </MappableField>
      {wordlessWarning && (
        <div className="flex items-start gap-1.5 text-[11px] text-amber-600 dark:text-amber-400 leading-snug" role="status">
          <AlertTriangle className="size-3 shrink-0 mt-0.5" aria-hidden />
          {/* A translating Nemotron node is wordless by choice, not by engine: say which fix applies. */}
          {isNemotron && data.targetLanguage ? t("audiocfg.translationTranscriptWarning") : t("audiocfg.wordlessTranscriptWarning")}
        </div>
      )}
      {isNemotron && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="transcribe-target-language">{t("audiocfg.translateTo")}</Label>
          <Select
            value={data.targetLanguage ?? "none"}
            onValueChange={(v) => onUpdate({ targetLanguage: v === "none" ? undefined : (v as TranscribeData["targetLanguage"]) })}
          >
            <SelectTrigger id="transcribe-target-language" aria-label={t("audiocfg.translateTo")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("audiocfg.translateNone")}</SelectItem>
              {TRANSCRIBE_TARGET_LANGUAGE_OPTIONS.map((code) => (
                <SelectItem key={code} value={code}>{t(TRANSCRIBE_TARGET_LANGUAGE_LABEL_KEYS[code])}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground leading-snug">{t("audiocfg.translateHint")}</p>
        </div>
      )}
      {/* Nemotron takes no language: it detects the spoken one itself, so no picker is shown for it. */}
      {isNemotron ? (
        <p className="text-[11px] text-muted-foreground leading-snug">{t("audiocfg.nemotronDetectsLanguage")}</p>
      ) : (
      <MappableField field="language" label={t("field.language")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={data.language || "auto"} onValueChange={(v) => onUpdate({ language: v })}>
          <SelectTrigger aria-label={t("field.language")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("langname.autoDetect")}</SelectItem>
            <SelectItem value="en">{t("langname.en")}</SelectItem>
            <SelectItem value="he">{t("langname.he")}</SelectItem>
            <SelectItem value="es">{t("langname.es")}</SelectItem>
            <SelectItem value="fr">{t("langname.fr")}</SelectItem>
            <SelectItem value="de">{t("langname.de")}</SelectItem>
            <SelectItem value="it">{t("langname.it")}</SelectItem>
            <SelectItem value="pt">{t("langname.pt")}</SelectItem>
            <SelectItem value="ja">{t("langname.ja")}</SelectItem>
            <SelectItem value="zh">{t("langname.zh")}</SelectItem>
            <SelectItem value="ko">{t("langname.ko")}</SelectItem>
            <SelectItem value="ar">{t("langname.ar")}</SelectItem>
            <SelectItem value="ru">{t("langname.ru")}</SelectItem>
            <SelectItem value="hi">{t("langname.hi")}</SelectItem>
            <SelectItem value="nl">{t("langname.nl")}</SelectItem>
            <SelectItem value="tr">{t("langname.tr")}</SelectItem>
            <SelectItem value="pl">{t("langname.pl")}</SelectItem>
            <SelectItem value="sv">{t("langname.sv")}</SelectItem>
            <SelectItem value="th">{t("langname.th")}</SelectItem>
            <SelectItem value="vi">{t("langname.vi")}</SelectItem>
            <SelectItem value="uk">{t("langname.uk")}</SelectItem>
          </SelectContent>
        </Select>
      </MappableField>
      )}
      {data.provider === "elevenlabs-stt" && (
        <>
          <div className="flex items-center gap-2">
            <Checkbox
              id="diarize"
              checked={data.diarize ?? false}
              onCheckedChange={(v: boolean) => onUpdate({ diarize: v })}
            />
            <Label htmlFor="diarize">{t("audiocfg.speakerDiarization")}</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="tagAudioEvents"
              checked={data.tagAudioEvents ?? false}
              onCheckedChange={(v: boolean) => onUpdate({ tagAudioEvents: v })}
            />
            <Label htmlFor="tagAudioEvents">{t("audiocfg.tagAudioEvents")}</Label>
          </div>
        </>
      )}
    </div>
  )
}

// Per-provider resolution option set for the Lip Sync node: the shared table
// (`lipSyncResolutionChoices`, @nodaro/shared/models) the quick strip's model
// switch, the route and the workflow run read too. A model with no choice
// renders no dropdown, so its fallback here is never shown.
function lipSyncResolutionOptions(provider: string): { values: readonly LipSyncResolution[]; def: LipSyncResolution } {
  return lipSyncResolutionChoices(provider) ?? { values: ["480p", "720p"], def: "720p" }
}

export function LipSyncConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<LipSyncData> & { nodeId?: string }) {
  const t = useT()
  const offeredLipSyncModels = useOfferedModels(LIP_SYNC_MODELS, { nodeType: "lip-sync" }, data.provider || "kling-avatar")
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  const provider = data.provider || "kling-avatar"
  const retiredModel = retiredLipSyncProviderName(data.provider)
  // KIE providers (Kling Avatar / InfiniTalk / Seedance) expose the resolution
  // lever. Replicate AND fal providers do NOT — both must be excluded here so a
  // fal provider (sync-lipsync-v3) doesn't wrongly render the KIE resolution
  // dropdown and write a stale `data.resolution` the route's Zod enum rejects.
  const isKie =
    !REPLICATE_LIP_SYNC_PROVIDERS.has(provider as never) &&
    !FAL_LIP_SYNC_PROVIDERS.has(provider as never)
  // Per-provider resolution shape (values + default). See lipSyncResolutionOptions.
  const resOpts = lipSyncResolutionOptions(provider)
  // A model that takes no resolution (OmniHuman 2.0 is always 720p) shows no
  // dropdown and keeps no value — the shared lever table decides
  // (`lipSyncTakesLever`), the one the route and the workflow run drop by.
  const takesResolution = lipSyncTakesLever(provider, "resolution")
  // A dedicated lip-sync model with a prompt limit of its own (OmniHuman 2.0:
  // 300 characters, cut to it before the request) shows its counter. The
  // Seedance / Hailuo lanes keep their video-model limits, unshown here.
  const promptCap = SEEDANCE_LIP_SYNC_PROVIDERS.has(provider) ? undefined : MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER[provider]

  // Volcengine is KIE-hosted but VIDEO-input dubbing — no resolution lever and
  // no motion prompt. The image-input KIE talking-head set (kling-avatar*,
  // infinitalk, seedance*, omnihuman-1-5) is `isKie` minus the video-input
  // providers (data-driven via the shared set) — gates the resolution dropdown,
  // motion prompt, and KIE help text so they stay hidden for Volcengine and any
  // future KIE video-input dubbing model.
  const imageInputKie =
    isKie && !VIDEO_INPUT_LIP_SYNC_PROVIDERS.has(provider as never)
  const isVolcengine = provider === "volcengine-lipsync"

  // Fail-safe: only image-input KIE providers expose the resolution lever. When
  // the user switches to a Replicate/fal provider, to Volcengine (video-input,
  // no resolution), or the cached resolution isn't valid for the current
  // provider, clear/snap so the lip-sync route's Zod enum never sees a stale value.
  //
  // A model that does not take a lever at all (OmniHuman 2.0: no resolution,
  // fast mode or seed) has every such value cleared, whichever model left it.
  useEffect(() => {
    // A retired model is the person's to replace: nothing is rewritten under it.
    if (retiredModel !== undefined) return
    // The model-switch patch the dropdown and the quick strip write (one rule): the levers it does not
    // take, and a resolution it does not list snapped (LTX 2.5 Fast: its run's own rule) or cleared.
    const patch = lipSyncModelSwitchPatch(provider, { ...data, provider })
    if (Object.keys(patch).length > 0) onUpdate(patch as Partial<LipSyncData>)
  }, [provider]) // eslint-disable-line react-hooks/exhaustive-deps

  // A saved node on a model retired from Lip Sync (decided 2026-11-12): it says
  // so, and the menu offers the models that run. Nothing is switched for the
  // person — the models' inputs and prices differ — and a run is refused with
  // the same sentence until another model is picked.
  if (retiredModel !== undefined) {
    return (
      <div className="flex flex-col gap-3">
        <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select value="" onValueChange={(v) => onUpdate({ provider: v as LipSyncData["provider"], ...lipSyncModelSwitchPatch(v, data as Record<string, unknown>) } as Partial<LipSyncData>)}>
            <SelectTrigger aria-label={t("field.provider")}><SelectValue placeholder={retiredModel} /></SelectTrigger>
            <SelectContent>
              {offeredLipSyncModels.map((m) => (
                <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} perSecondCreditId={lipSyncFifteenSecondCreditId(m.value)} />
              ))}
            </SelectContent>
          </Select>
        </MappableField>
        <p role="alert" className="text-xs text-destructive">
          {t("audiocfg.retiredLipSyncModel", { model: retiredModel })}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select value={provider} onValueChange={(v) => onUpdate({ provider: v as LipSyncData["provider"], ...lipSyncModelSwitchPatch(v, data as Record<string, unknown>) } as Partial<LipSyncData>)}>
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredLipSyncModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} perSecondCreditId={lipSyncFifteenSecondCreditId(m.value)} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>
      <ModelDescriptionHint modelId={provider} />

      {/* Resolution — image-input KIE providers that take one (per-provider option set) */}
      {imageInputKie && takesResolution && (
        <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select value={data.resolution || resOpts.def} onValueChange={(v) => onUpdate({ resolution: v as LipSyncData["resolution"] })}>
            <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {resOpts.values.map((r) => (
                <SelectItem key={r} value={r}>{r === resOpts.def ? t("audiocfg.optDefaultSuffix", { value: r }) : r}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </MappableField>
      )}

      {/* Motion Prompt — image-input KIE providers only (Kling Avatar / InfiniTalk / Seedance) */}
      {imageInputKie && (
        <MappableField field="prompt" label={t("audiocfg.motionPromptOptional")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={
          <span className="inline-flex items-center gap-0.5">
            <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
            <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="audio" />
          </span>
        }>
          {promptFieldMode.mode === "final" ? (
            <PromptFieldFinalView
              segments={finalPrompt.promptSegments}
              plainText={finalPrompt.promptText}
              placeholder={t("audiocfg.phPromptPreviewEmpty")}
              minHeightRem={2 * 1.5}
            />
          ) : (
            <TagTextarea
              rows={2}
              value={data.prompt ?? ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("audiocfg.phMotions")}
              tagMode="none"
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
          )}
          {promptCap !== undefined && (
            <PromptLengthCounter value={data.prompt || ""} max={promptCap} modelLabel={provider} />
          )}
        </MappableField>
      )}

      {/* Unified injected-references list — surfaces wired character canonicals
          + @-mention variants (resolved from the motion prompt) so the user can
          see and reorder the actual references the API will receive. Skipped
          entirely when no refs are wired (empty-state suppression). */}
      <InjectedReferenceList
        connectedReferences={buildConnectedRefsFromSources(sources)}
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
      <SeedanceReferenceTip provider={provider} />

      {/* OmniHuman 1.5 — fast mode + seed (prompt + resolution are above) */}
      {provider === "omnihuman-1-5" && (
        <>
          <div className="flex items-center justify-between">
            <Label>{t("audiocfg.fastMode")}</Label>
            <Switch checked={data.fastMode ?? false} onCheckedChange={(v) => onUpdate({ fastMode: v })} />
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintTradeQuality")}</p>
          <div>
            <Label>{t("field.seed")}</Label>
            <Input
              type="number"
              value={data.seed ?? -1}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10)
                onUpdate({ seed: Number.isNaN(n) ? -1 : n })
              }}
              placeholder={t("audiocfg.phNegOneRandom")}
            />
            <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintSameSeed")}</p>
          </div>
        </>
      )}

      {/* LTX 2.5 Fast — a seed (empty for a random one each run); its resolution is above. */}
      {(isDrivingAudioLipSyncProvider(provider) || provider === "longcat-avatar-1-6") && (
        <div>
          <Label>{t("field.seed")}</Label>
          <Input
            type="number"
            min={0}
            max={provider === "longcat-avatar-1-6" ? 2147483647 : undefined}
            value={data.seed ?? ""}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10)
              onUpdate({ seed: Number.isNaN(n) || n < 0 ? undefined : n })
            }}
            placeholder={t("audiocfg.phSeedEmptyRandom")}
          />
          <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintSameSeed")}</p>
        </div>
      )}

      {/* LatentSync params */}
      {provider === "latentsync" && (
        <>
          <div>
            <Label>{t("field.guidanceScale")} ({data.guidanceScale ?? 2})</Label>
            <Slider min={1} max={3} step={0.1} value={[data.guidanceScale ?? 2]} onValueChange={(vals) => onUpdate({ guidanceScale: vals[0] })} />
            <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintHigherSync")}</p>
          </div>
          <div>
            <Label>{t("audiocfg.inferenceSteps")} ({data.inferenceSteps ?? 20})</Label>
            <Slider min={20} max={50} step={1} value={[data.inferenceSteps ?? 20]} onValueChange={(vals) => onUpdate({ inferenceSteps: vals[0] })} />
            <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintMoreSteps")}</p>
          </div>
          <div>
            <Label>{t("field.seed")}</Label>
            <Input type="number" value={data.seed ?? 0} onChange={(e) => onUpdate({ seed: parseInt(e.target.value) || 0 })} placeholder={t("audiocfg.phZeroRandom")} />
          </div>
        </>
      )}

      {/* HeyGen Lipsync Precision params */}
      {provider === "heygen-lipsync-precision" && (
        <>
          <div className="flex items-center justify-between">
            <Label>{t("audiocfg.dynamicDuration")}</Label>
            <Switch checked={data.enableDynamicDuration !== false} onCheckedChange={(v) => onUpdate({ enableDynamicDuration: v })} />
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintAdjustLength")}</p>
          <div className="flex items-center justify-between">
            <Label>{t("audiocfg.removeMusicTrack")}</Label>
            <Switch checked={data.disableMusicTrack ?? false} onCheckedChange={(v) => onUpdate({ disableMusicTrack: v })} />
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintStripMusic")}</p>
          <div className="flex items-center justify-between">
            <Label>{t("audiocfg.speechEnhancement")}</Label>
            <Switch checked={data.enableSpeechEnhancement ?? false} onCheckedChange={(v) => onUpdate({ enableSpeechEnhancement: v })} />
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintImproveClarity")}</p>
        </>
      )}

      {/* Sync Mode — sync.so family (Lipsync 2 Pro on Replicate + Sync Lipsync
          v3 on fal). Both accept the same 5-value enum and bind data.syncMode. */}
      {(provider === "lipsync-2-pro" || provider === "sync-lipsync-v3") && (
        <div>
          <Label>{t("audiocfg.syncMode")}</Label>
          {/* Default to each model's native API default: cut_off for fal's
              sync v3, loop for sync.so Lipsync 2 Pro (Replicate). */}
          <Select value={data.syncMode ?? (provider === "sync-lipsync-v3" ? "cut_off" : "loop")} onValueChange={(v) => onUpdate({ syncMode: v as LipSyncData["syncMode"] })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="loop">{t("field.loop")}</SelectItem>
              <SelectItem value="bounce">{t("audiocfg.bounce")}</SelectItem>
              <SelectItem value="cut_off">{t("audiocfg.cutOff")}</SelectItem>
              <SelectItem value="silence">{t("audiocfg.silence")}</SelectItem>
              <SelectItem value="remap">{t("audiocfg.remap")}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintDurationDiffer")}</p>
        </div>
      )}

      {/* Temperature — Lipsync 2 Pro only (sync-3 manages expressiveness natively and ignores it). */}
      {provider === "lipsync-2-pro" && (
        <div>
          <Label>{t("audiocfg.temperature")} ({(data.temperature ?? 0.5).toFixed(1)})</Label>
          <Slider min={0} max={1} step={0.1} value={[data.temperature ?? 0.5]} onValueChange={(vals) => onUpdate({ temperature: vals[0] })} />
          <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintExpressiveLipSync")}</p>
        </div>
      )}

      {/* Active Speaker Detection — the sync.so family (Lipsync 2 Pro on Replicate, Sync
          Lipsync v3 on fal). Both bind data.activeSpeaker; the v3 path forwards it as
          fal's options.active_speaker_detection (auto-detect, v3). */}
      {(provider === "lipsync-2-pro" || provider === "sync-lipsync-v3") && (
        <>
          <div className="flex items-center justify-between">
            <Label>{t("audiocfg.activeSpeakerDetection")}</Label>
            <Switch checked={data.activeSpeaker ?? false} onCheckedChange={(v) => onUpdate({ activeSpeaker: v })} />
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintLipSyncSpeaker")}</p>
        </>
      )}

      {/* Volcengine video-to-video dubbing — mode-conditional controls. Lite =
          single-speaker frontal (loop levers); Basic = complex scenes + the
          multi-speaker scene-detection differentiator. */}
      {isVolcengine && (
        <>
          <div>
            <Label>{t("field.mode")}</Label>
            <Select value={data.mode ?? "lite"} onValueChange={(v) => onUpdate({ mode: v as "lite" | "basic" })}>
              <SelectTrigger aria-label={t("field.mode")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="lite">{t("audiocfg.modeLite")}</SelectItem>
                <SelectItem value="basic">{t("audiocfg.modeBasic")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between">
            <Label>{t("audiocfg.separateVocals")}</Label>
            <Switch checked={data.separateVocal ?? false} onCheckedChange={(v) => onUpdate({ separateVocal: v })} />
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintStripNoise")}</p>

          {/* Basic mode only — multi-speaker scene detection + speaker ID */}
          {(data.mode ?? "lite") === "basic" && (
            <>
              <div className="flex items-center justify-between">
                <Label>{t("audiocfg.sceneDetectionSpeakerId")}</Label>
                <Switch checked={data.openScenedet ?? false} onCheckedChange={(v) => onUpdate({ openScenedet: v })} />
              </div>
              <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintSegmentScenes")}</p>
            </>
          )}

          {/* Lite mode only — loop the video when the audio runs longer */}
          {(data.mode ?? "lite") === "lite" && (
            <>
              <div className="flex items-center justify-between">
                <Label>{t("audiocfg.loopIfAudioLonger")}</Label>
                <Switch checked={data.alignAudio !== false} onCheckedChange={(v) => onUpdate({ alignAudio: v })} />
              </div>
              <div className="flex items-center justify-between">
                <Label>{t("audiocfg.reverseLoop")}</Label>
                <Switch checked={data.alignAudioReverse ?? false} onCheckedChange={(v) => onUpdate({ alignAudioReverse: v })} disabled={data.alignAudio === false} />
              </div>
              <p className="text-xs text-muted-foreground -mt-1">{t("audiocfg.hintReverseLoopReq")}</p>
            </>
          )}

          <div>
            <Label>{t("audiocfg.templateStartTime")}</Label>
            <Input type="number" min={0} value={data.templStartSeconds ?? 0} onChange={(e) => onUpdate({ templStartSeconds: parseFloat(e.target.value) || 0 })} />
            <p className="text-xs text-muted-foreground mt-1">{t("audiocfg.hintLipStart")}</p>
          </div>
        </>
      )}

      {/* Help text per provider category */}
      {imageInputKie && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descPortraitTalkingHead")}
        </p>
      )}
      {provider === "latentsync" && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descSingingDiffusion")}
        </p>
      )}
      {provider === "heygen-lipsync-precision" && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descAvatarInference")}
        </p>
      )}
      {provider === "lipsync-2-pro" && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descStudioGrade")}
        </p>
      )}
      {provider === "sync-lipsync-v3" && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descSyncSo")}
        </p>
      )}
      {isVolcengine && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descVolcengine")}
        </p>
      )}
    </div>
  )
}

export function AudioIsolationConfig({ data, onUpdate }: ConfigProps<AudioIsolationData>) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("configPanel.label")}</Label>
        <Input
          value={data.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
          placeholder={t("audiocfg.phVoiceExtractor")}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("audiocfg.descVoiceExtractor")}
      </p>
    </div>
  )
}

export function TextToDialogueConfig({ data, onUpdate, sources, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<TextToDialogueData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const dialogue = data.dialogue ?? [{ id: "1", text: "", voice: DEFAULT_DIALOGUE_VOICE }]
  // The chosen model's cap, from its capability sheet — the same getter the
  // route's Zod refine and the MCP verb read, so the counter can't drift from
  // what the backend accepts (three copies drifted before). An unset provider
  // reads as v3 dialogue, which is what the node runs as.
  const shownModel = dialogueProviderOf(data.provider)
  const offeredDialogueModels = useOfferedModels(DIALOGUE_MODELS, { nodeType: "text-to-dialogue" }, shownModel)
  const sheet = getDialogueCapabilities(shownModel)
  const maxChars = sheet.maxChars
  // Measured as the route measures it: each line as the model takes it before the cap (on Gemini 3.8 its
  // tags rewritten), the lines' texts as written on any other model.
  const totalChars = dialogueTextBeforeCap(dialogue, sheet)
  // Every decision below is the sheet's, never a model id: named voices (Gemini) in place of the
  // ElevenLabs voice browser, a style per line or a direction per speaker, filler words, the language.
  const namedVoices = sheet.voices !== undefined
  const lineStyleMax = dialogueLineStyleMax(shownModel)
  const tagProvider = dialogueTagProvider(shownModel)
  // The voice each line runs with (the model and the voices may have been chosen apart): what every
  // voice control, the speaker count and the speakers' blocks show.
  // A cloned speaker's label (`speakers[].replica`, Gemini 3.8 Flash) stays as it is: an edit must not move it.
  // A clone being set up keeps its label as a ready one does (`panelDialogueVoices`), so a line given it is never moved.
  const sentVoices = useMemo(() => panelDialogueVoices(shownModel, dialogue.map((l) => l.voice), data.speakers), [shownModel, dialogue, data.speakers])
  // Clones are offered in the line pickers only where the deployment offers them.
  const cloneWithheld = useOneOffCloneWithheld()
  const cloneLabels = cloneWithheld ? [] : dialogueCloneLabels(shownModel, data.speakers)
  const speakerVoices = dialogueSpeakerVoices(sentVoices)
  const uniqueVoices = speakerVoices.length
  const maxSpeakers = dialogueMaxSpeakers(shownModel)
  // On a model with named voices every edit writes the voices the lines show, so an edit never moves another line's voice.
  const lines = namedVoices ? withDialogueVoices(dialogue, sentVoices) : dialogue
  // The script is on the node (no graph context needed): exact for literal lines.
  const price = useSpeechPricing(undefined, "text-to-dialogue", data as unknown as Record<string, unknown>)

  const scriptSource = sources.find(
    (s) => s.type === "generate-script" && s.sourceHandle === "dialogue"
  )
  const scriptDialogue = useMemo(() => {
    if (!scriptSource?.nodeData) return []
    const sd = scriptSource.nodeData as Record<string, unknown>
    const results = sd.generatedResults as Array<{ script: unknown }> | undefined
    const activeIndex = (sd.activeResultIndex as number | undefined) ?? 0
    const script = (results?.[activeIndex]?.script ?? sd.generatedScript) as GeneratedScript | undefined
    if (!script?.scenes) return []
    const lines: Array<{ speaker: string; text: string }> = []
    for (const scene of script.scenes) {
      if (scene.dialogue) {
        for (const d of scene.dialogue) {
          lines.push({ speaker: d.speaker, text: d.text })
        }
      }
    }
    return lines
  }, [scriptSource?.nodeData])

  const fillFromScript = useCallback(() => {
    if (!scriptDialogue.length) return
    const filled: DialogueLine[] = scriptDialogue.map((d) => ({
      id: crypto.randomUUID(),
      text: d.text,
      voice: DEFAULT_DIALOGUE_VOICE,
      voiceLabel: d.speaker,
    }))
    // On a model with named voices the lines take the voice they run with (one speaker, the model's own).
    const newDialogue = namedVoices ? withDialogueVoices(filled, dialogueVoicesForModel(shownModel, filled.map((l) => l.voice))) : filled
    onUpdate({ dialogue: newDialogue })
    toast.success(tx("audiocfg.toastFilledDialogueLines", { count: newDialogue.length }))
  }, [scriptDialogue, onUpdate, namedVoices, shownModel])

  function updateLine(index: number, updates: Partial<DialogueLine>) {
    const newDialogue = lines.map((line, i) =>
      i === index ? { ...line, ...updates } : line
    )
    onUpdate({ dialogue: newDialogue })
  }

  function addLine() {
    const newId = String(Date.now())
    const voice = dialogueNewLineVoice(shownModel, sentVoices)
    const line: DialogueLine = voice ? { id: newId, text: "", voice, voiceLabel: voice } : { id: newId, text: "", voice: DEFAULT_DIALOGUE_VOICE }
    onUpdate({ dialogue: [...lines, line] })
  }

  function removeLine(index: number) {
    if (dialogue.length <= 1) return
    onUpdate({ dialogue: lines.filter((_, i) => i !== index) })
  }

  // Seed Audio 1.5 is offered beside the dialogue models: one prompt for the whole scene, no script.
  const seedAudio = data.provider === "seed-audio-1-5"
  const modelSelect = (
    <>
      <div>
        <Label>{t("field.model")}</Label>
        <Select
          value={seedAudio ? "seed-audio-1-5" : shownModel}
          // The snap / clear rides on the USER's pick only — never an effect on
          // `data.provider` (one panel instance is reused across dialogue nodes).
          onValueChange={(v) => onUpdate(v === "seed-audio-1-5"
            ? { provider: "seed-audio-1-5" }
            : { provider: v as TextToDialogueData["provider"], ...dialogueModelSwitchPatch(v, data) })}
        >
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredDialogueModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.desc} />
            ))}
            <ModelSelectOption value="seed-audio-1-5" label="Seed Audio 1.5" desc={t("audiocfg.seedSceneHint")} />
          </SelectContent>
        </Select>
      </div>
      <ModelDescriptionHint modelId={seedAudio ? "seed-audio-1-5" : shownModel} />
    </>
  )
  if (seedAudio) {
    return (
      <div className="flex flex-col gap-3">
        {modelSelect}
        <SeedAudioPromptField
          value={data.scenePrompt}
          onChange={(scenePrompt) => onUpdate({ scenePrompt })}
          labelKey="node.prompt"
          placeholderKey="audiocfg.seedScenePh"
          hintKey="audiocfg.seedSceneHint"
        />
        <p className="text-xs text-muted-foreground">{t("audiocfg.seedSceneRefsHint")}</p>
        <SeedAudioOutputFormatSelect value={data.seedOutputFormat} onChange={(seedOutputFormat) => onUpdate({ seedOutputFormat })} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {modelSelect}

      <div className="flex items-center justify-between">
        <Label>{t("audiocfg.dialogueLines")}</Label>
        <div className="flex items-center gap-2">
          <span className={`text-xs ${uniqueVoices > maxSpeakers ? "text-red-500" : "text-muted-foreground"}`} title={t("audiocfg.hintDialogueVoiceCap", { max: maxSpeakers })}>
            {t("audiocfg.dialogueVoiceCount", { count: uniqueVoices, max: maxSpeakers })}
          </span>
          <span className={`text-xs ${totalChars > maxChars ? "text-red-500" : "text-muted-foreground"}`}>
            {totalChars}/{maxChars}
          </span>
        </div>
      </div>
      {uniqueVoices > maxSpeakers && (
        <p className="text-[11px] text-red-500 -mt-2" role="status" data-testid="dialogue-speaker-limit">
          {t("audiocfg.dialogueTooManySpeakers", { max: maxSpeakers })}
        </p>
      )}
      {dialogueTakesElevenLabsOptions(shownModel) && (
        <p className="text-[11px] text-muted-foreground -mt-2">{t("audiocfg.hintDialogueRecommended")}</p>
      )}
      <SpeechPriceLine price={price} />

      {scriptDialogue.length > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="w-full h-8 text-xs gap-1.5"
          onClick={fillFromScript}
        >
          <Wand2 className="w-3.5 h-3.5" />
          {t("audiocfg.fillLinesFromScript", { count: scriptDialogue.length })}
        </Button>
      )}

      <div className="flex flex-col gap-2 max-h-[400px] overflow-y-auto">
        {dialogue.map((line, i) => (
          <div key={line.id} className="flex flex-col gap-1 p-2 rounded-md border border-border bg-muted/20">
            <div className="flex items-center gap-2">
              {namedVoices ? (
                <DialogueLineVoiceSelect
                  provider={shownModel}
                  voice={sentVoices[i] ?? ""}
                  n={i + 1}
                  onPick={(voice) => updateLine(i, { voice, voiceLabel: voice })}
                  cloneLabels={cloneLabels}
                />
              ) : (
              <VoiceBrowser
                compact
                showCustomVoices
                value={line.voice}
                valueLabel={line.voiceLabel}
                onSelect={(id, name) => updateLine(i, { voice: id, voiceLabel: name })}
              />
              )}
              {dialogue.length > 1 && (
                <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t("audiocfg.removeDialogueLine")} onClick={() => removeLine(i)}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              )}
            </div>
            <TagTextarea
              rows={2}
              value={line.text}
              onChange={(v) => updateLine(i, { text: v })}
              placeholder={t("audiocfg.phDialogueLine", { n: i + 1 })}
              className="text-sm"
              tagMode="audio"
              provider={tagProvider}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
            />
            {lineStyleMax !== undefined && (
              <DialogueLineStyleInput
                max={lineStyleMax}
                value={line.styleDirection ?? ""}
                n={i + 1}
                onChange={(v) => updateLine(i, { styleDirection: v || undefined })}
              />
            )}
          </div>
        ))}
      </div>

      <Button variant="outline" size="sm" onClick={addLine} className="w-full">
        <Plus className="h-3 w-3 me-1" /> {t("audiocfg.addLine")}
      </Button>

      {/* Only on a model that clones (Gemini 3.8 Flash): speakers in a person's own voice. */}
      <DialogueClonesSection provider={shownModel} lines={lines} speakers={data.speakers} onUpdate={onUpdate} nodeId={nodeId} />

      {dialogueFillerWordsOffered(shownModel, sentVoices) && (
        <DialogueFillerWordsSwitch checked={data.fillerWords === true} onChange={(v) => onUpdate({ fillerWords: v })} />
      )}

      {dialogueTakesSpeakerDirection(shownModel) && (
        <DialogueSpeakersSection provider={shownModel} voices={speakerVoices} speakers={data.speakers} onUpdate={onUpdate} />
      )}

      <DialogueVoiceSettings provider={data.provider} data={data} onUpdate={onUpdate} />

      {/* No picker for a model offered in no language (Gemini: the language follows the text). */}
      {sheet.languageCode && (
      <div>
        <Label>{t("field.language")}</Label>
        <Select
          value={data.languageCode || "auto"}
          onValueChange={(v) => onUpdate({ languageCode: v === "auto" ? "" : v })}
        >
          <SelectTrigger aria-label={t("field.language")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.phAutoDetect")}</SelectItem>
            {ALL_LANGUAGES.map((l) => (
              <SelectItem key={l.value} value={l.value}>{localizeOption(l.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      )}

      {/* Only on a model that offers more than one file (Gemini); the default clears the field. */}
      <DialogueFileFormatSelect provider={shownModel} value={data.outputFormat} onChange={(outputFormat) => onUpdate({ outputFormat })} />

      {dialogueTakesElevenLabsOptions(shownModel) && (
      <>
      <div>
        <Label htmlFor="dlg-seed">{t("field.seed")}</Label>
        <Input
          id="dlg-seed"
          type="number"
          min={0}
          max={4294967295}
          placeholder={t("audiocfg.phRandom")}
          value={data.seed ?? ""}
          onChange={(e) => {
            const raw = e.target.value.trim()
            if (raw === "") { onUpdate({ seed: undefined }); return }
            const n = parseInt(raw, 10)
            if (Number.isFinite(n)) onUpdate({ seed: n })
          }}
        />
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("audiocfg.hintSeedReproducible")}
        </p>
      </div>

      <div>
        <Label>{t("audiocfg.textNormalization")}</Label>
        <Select
          value={data.applyTextNormalization ?? "auto"}
          onValueChange={(v) => onUpdate({ applyTextNormalization: v === "auto" ? undefined : (v as TextToDialogueData["applyTextNormalization"]) })}
        >
          <SelectTrigger aria-label={t("audiocfg.textNormalization")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("audiocfg.normalizationAuto")}</SelectItem>
            <SelectItem value="on">{t("audiocfg.normalizationOn")}</SelectItem>
            <SelectItem value="off">{t("audiocfg.normalizationOff")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("audiocfg.hintTextNormalization")}
        </p>
      </div>
      </>
      )}

      <p className="text-xs text-muted-foreground">
        {namedVoices ? t("audiocfg.descTextToDialogueNamed", { max: maxSpeakers }) : t("audiocfg.descTextToDialogue")}
      </p>
    </div>
  )
}

export function VoiceChangerConfig({ data, onUpdate }: ConfigProps<VoiceChangerData>) {
  const localizeOption = useLocalizeOptionLabel()
  const offeredVoiceChangerModels = useOfferedModels(VOICE_CHANGER_MODELS, { nodeType: "voice-changer", field: "model" }, data.model || DEFAULT_VOICE_CHANGER_MODEL)
  const t = useT()
  const localizeDesc = useLocalizeModelDescription()
  const voiceLabelId = useId()
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label id={voiceLabelId}>{t("field.voice")}</Label>
        <VoiceBrowser
          triggerLabelledBy={voiceLabelId}
          value={data.voiceId || (surfaceVoiceGenderAllowed("female") ? "Rachel" : "")}
          valueLabel={data.voiceLabel}
          onSelect={(id, name, voiceType) => {
            if (voiceType === "custom" || voiceType === "library") {
              onUpdate({ voiceId: id, voiceType: voiceType, voiceLabel: name })
            } else {
              onUpdate({ voiceId: id, voiceType: "premade", voiceLabel: name })
            }
          }}
          showCustomVoices
        />
      </div>
      <div>
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="vc-model">{t("field.model")}</Label>
          <CompareModelsLink />
        </div>
        <Select
          value={data.model || DEFAULT_VOICE_CHANGER_MODEL}
          onValueChange={(v) => onUpdate({ model: v as VoiceChangerData["model"] })}
        >
          <SelectTrigger id="vc-model" aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredVoiceChangerModels.map((m) => (
              <SelectItem key={m.value} value={m.value}>{localizeOption(m.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground mt-1">
          {localizeDesc(VOICE_CHANGER_MODELS.find((m) => m.value === (data.model || DEFAULT_VOICE_CHANGER_MODEL))?.desc ?? "")}
        </p>
      </div>
      <div>
        <Label htmlFor="vc-stability">{t("field.stability")} ({data.stability ?? 0.5})</Label>
        <Input id="vc-stability" type="range" min={0} max={1} step={0.05} value={data.stability ?? 0.5} onChange={(e) => onUpdate({ stability: parseFloat(e.target.value) })} className="h-2" />
        <div className="flex justify-between text-[11px] text-muted-foreground mt-0.5"><span>{t("audiocfg.variable")}</span><span>{t("audiocfg.stable")}</span></div>
      </div>
      <div>
        <Label htmlFor="vc-similarity">{t("audiocfg.similarity")} ({data.similarityBoost ?? 0.75})</Label>
        <Input id="vc-similarity" type="range" min={0} max={1} step={0.05} value={data.similarityBoost ?? 0.75} onChange={(e) => onUpdate({ similarityBoost: parseFloat(e.target.value) })} className="h-2" />
        <div className="flex justify-between text-[11px] text-muted-foreground mt-0.5"><span>{t("audiocfg.low")}</span><span>{t("audiocfg.high")}</span></div>
      </div>
      <div>
        <Label htmlFor="vc-style">{t("audiocfg.styleExaggeration")} ({data.style ?? 0})</Label>
        <Input id="vc-style" type="range" min={0} max={1} step={0.05} value={data.style ?? 0} onChange={(e) => onUpdate({ style: parseFloat(e.target.value) })} className="h-2" />
        <div className="flex justify-between text-[11px] text-muted-foreground mt-0.5"><span>{t("audiocfg.none")}</span><span>{t("audiocfg.exaggerated")}</span></div>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("audiocfg.hintSpeakerBoostDesc")}
        </p>
      </div>
      <div>
        <div className="flex items-center justify-between">
          <Label htmlFor="vc-speaker-boost">{t("field.speakerBoost")}</Label>
          <Switch id="vc-speaker-boost" checked={data.useSpeakerBoost ?? true} onCheckedChange={(c: boolean) => onUpdate({ useSpeakerBoost: c })} />
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("audiocfg.hintSimilarityBoostDesc")}
        </p>
      </div>
      <div>
        <Label htmlFor="vc-seed">{t("field.seed")}</Label>
        <Input
          id="vc-seed"
          type="number"
          min={0}
          max={4294967295}
          placeholder={t("audiocfg.phRandom")}
          value={data.seed ?? ""}
          onChange={(e) => {
            const raw = e.target.value.trim()
            if (raw === "") { onUpdate({ seed: undefined }); return }
            const n = parseInt(raw, 10)
            if (Number.isFinite(n)) onUpdate({ seed: n })
          }}
        />
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("audiocfg.hintSeedReproducible")}
        </p>
      </div>
      <div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="vc-remove-bg"
            checked={data.removeBackgroundNoise ?? false}
            onCheckedChange={(v: boolean) => onUpdate({ removeBackgroundNoise: v })}
          />
          <Label htmlFor="vc-remove-bg">{t("audiocfg.removeBackgroundNoise")}</Label>
        </div>
        <p className="text-[11px] text-muted-foreground mt-1 ms-6">
          {t("audiocfg.hintRevoiceOffOn")}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("audiocfg.hintRevoicePre")}<span className="font-medium">{t("audiocfg.optAudio")}</span>{t("audiocfg.hintRevoiceMid")}<span className="font-medium">{t("audiocfg.optVideo")}</span>{t("audiocfg.hintRevoicePost")}
      </p>
    </div>
  )
}

// DubbingConfig moved to ./dubbing-config.tsx (file-size cap + the full-surface
// upgrade: video mode, source links, dub windows, per-minute pricing).
export { DubbingConfig } from "./dubbing-config"

export function VoiceRemixConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<VoiceRemixData> & { nodeId?: string }) {
  const t = useT()
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "voiceDescription")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.voiceDescription,
    promptField: "voiceDescription",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <ConnectedAudioSources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? EMPTY_EDGES} />
      <FinalAudioPromptPreview
        consumerNodeId={nodeId}
        consumerType="voice-remix"
        userVoiceDescription={data.voiceDescription}
        nodes={nodes}
        edges={edges ?? EMPTY_EDGES}
      />
      <MappableField field="voiceDescription" label={t("audiocfg.voiceDescription")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={
        <span className="inline-flex items-center gap-0.5">
          <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
          <SnippetMenuButton pool={promptSnippets} value={data.voiceDescription || ""} onInsert={(v) => onUpdate({ voiceDescription: v })} target="prompt" media="audio" />
        </span>
      }>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <TagTextarea
            rows={3}
            value={data.voiceDescription || ""}
            onChange={(v) => onUpdate({ voiceDescription: v })}
            placeholder={t("audiocfg.phDescribeVoice")}
            tagMode="none"
            nodeRefs={nodeRefs}
            displayMode={variableDisplayMode}
            refMap={refMap}
            snippets={promptSnippets}
          />
        )}
      </MappableField>
      <MappableField field="text" label={t("audiocfg.previewText")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <TagTextarea
          rows={2}
          value={data.text || ""}
          onChange={(v) => onUpdate({ text: v })}
          placeholder={t("audiocfg.phPreviewVoice")}
          tagMode="none"
          nodeRefs={nodeRefs}
          displayMode={variableDisplayMode}
          refMap={refMap}
        />
      </MappableField>
      <p className="text-xs text-muted-foreground">
        {t("audiocfg.descVoiceDesign")}
      </p>
    </div>
  )
}

// Map voice design model IDs to TTS provider IDs for TagTextarea audio tag support
const VOICE_DESIGN_MODEL_TO_TTS_PROVIDER: Record<string, string> = {
  "eleven_ttv_v3": "elevenlabs-v3",
  "eleven_multilingual_ttv_v2": "elevenlabs-multilingual",
}

export function VoiceDesignConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<VoiceDesignData> & { nodeId?: string }) {
  const t = useT()
  // An unknown Voice Design model reads as its default, eleven_ttv_v3 (Voice Design stays on v3).
  const ttsProvider = VOICE_DESIGN_MODEL_TO_TTS_PROVIDER[data.model || "eleven_ttv_v3"] ?? VOICE_DESIGN_MODEL_TO_TTS_PROVIDER.eleven_ttv_v3
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "voiceDescription")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.voiceDescription,
    promptField: "voiceDescription",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  // The voice the shown result was saved as (Save voice, drawn on the node and
  // under this panel's Latest results), and whether this deployment offers
  // saving at all: the panel never points at an action that is not drawn.
  const savedVoice = savedDesignedVoice(data)
  const { data: savedVoices } = useSavedVoicesStatus()
  return (
    <div className="flex flex-col gap-3">
      <ConnectedAudioSources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? EMPTY_EDGES} />
      <FinalAudioPromptPreview
        consumerNodeId={nodeId}
        consumerType="voice-design"
        userVoiceDescription={data.voiceDescription}
        nodes={nodes}
        edges={edges ?? EMPTY_EDGES}
      />
      <MappableField field="voiceDescription" label={t("audiocfg.voiceDescription")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={
        <span className="inline-flex items-center gap-0.5">
          <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
          <SnippetMenuButton pool={promptSnippets} value={data.voiceDescription || ""} onInsert={(v) => onUpdate({ voiceDescription: v })} target="prompt" media="audio" />
        </span>
      }>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <TagTextarea
            rows={3}
            value={data.voiceDescription || ""}
            onChange={(v) => onUpdate({ voiceDescription: v })}
            placeholder={t("audiocfg.phDescribeVoice")}
            tagMode="none"
            nodeRefs={nodeRefs}
            displayMode={variableDisplayMode}
            refMap={refMap}
            snippets={promptSnippets}
          />
        )}
      </MappableField>
      <MappableField field="text" label={t("audiocfg.previewTextRange")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <TagTextarea
          rows={3}
          value={data.text || ""}
          onChange={(v) => { if (v.length <= 1000) onUpdate({ text: v }) }}
          placeholder={t("audiocfg.phPreviewVoiceMin")}
          maxLength={1000}
          tagMode="audio"
          provider={ttsProvider}
          nodeRefs={nodeRefs}
          displayMode={variableDisplayMode}
          refMap={refMap}
        />
        {data.text && data.text.length < 100 && (
          <p className="text-[11px] text-amber-500 mt-0.5">{t("audiocfg.minChars100", { n: data.text.length })}</p>
        )}
      </MappableField>
      <div>
        <div className="flex items-center justify-between gap-2">
          <Label>{t("field.model")}</Label>
          <CompareModelsLink />
        </div>
        <Select value={data.model || "eleven_ttv_v3"} onValueChange={(v) => onUpdate({ model: v })}>
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="eleven_multilingual_ttv_v2">ElevenLabs Multilingual v2</SelectItem>
            <SelectItem value="eleven_ttv_v3">{t("audiocfg.optElevenV3Recommended")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <ProviderAudioTagWarning provider={ttsProvider} fieldValues={[data.text]} />
      <div>
        <Label>{t("audiocfg.loudness")}{t("common.labelColon")}{data.loudness?.toFixed(1) ?? "0.0"}</Label>
        <Input
          type="range"
          min={-1}
          max={1}
          step={0.1}
          value={data.loudness ?? 0}
          onChange={(e) => onUpdate({ loudness: parseFloat(e.target.value) })}
          className="w-full"
        />
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>{t("audiocfg.quiet")}</span>
          <span>{t("audiocfg.loud")}</span>
        </div>
      </div>
      <div>
        <Label>{t("field.guidanceScale")}{t("common.labelColon")}{data.guidanceScale ?? 5}</Label>
        <Input
          type="range"
          min={0}
          max={100}
          step={1}
          value={data.guidanceScale ?? 5}
          onChange={(e) => onUpdate({ guidanceScale: parseInt(e.target.value) })}
          className="w-full"
        />
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>{t("audiocfg.creative")}</span>
          <span>{t("audiocfg.strict")}</span>
        </div>
      </div>
      <div>
        <Label>{t("field.seedOptional")}</Label>
        <Input
          type="number"
          value={data.seed ?? ""}
          onChange={(e) => onUpdate({ seed: e.target.value ? parseInt(e.target.value) : undefined })}
          placeholder={t("audiocfg.phRandom")}
        />
      </div>
      <div>
        <Label>{t("field.qualityOptional")}</Label>
        <Input
          type="number"
          value={data.quality ?? ""}
          onChange={(e) => onUpdate({ quality: e.target.value ? parseFloat(e.target.value) : undefined })}
          placeholder={t("audiocfg.phQualityDefault")}
        />
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id="should-enhance"
          checked={data.shouldEnhance ?? false}
          onCheckedChange={(v) => onUpdate({ shouldEnhance: !!v })}
        />
        <Label htmlFor="should-enhance" className="cursor-pointer">{t("audiocfg.enhanceAudioQuality")}</Label>
      </div>
      {savedVoice && (
        <div className="rounded-md bg-muted/50 p-2">
          <Label className="text-[11px] text-muted-foreground">{t("audiocfg.savedVoice")}</Label>
          <p className="text-xs break-words" dir="auto">{savedVoice.name}</p>
          <p className="text-xs font-mono break-all select-all" dir="ltr">{savedVoice.voiceId}</p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t("audiocfg.descVoiceDesignFull")}
      </p>
      {savedVoices?.enabled && (
        <p className="text-xs text-muted-foreground">
          {t("audiocfg.descVoiceDesignSave")}
        </p>
      )}
    </div>
  )
}

export function ForcedAlignmentConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<ForcedAlignmentData> & { nodeId?: string }) {
  const t = useT()
  const promptSnippets = useSnippetPool("audio", "prompt")
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "transcript")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.transcript,
    promptField: "transcript",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? EMPTY_EDGES,
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-3">
      <MappableField field="transcript" label={t("audiocfg.transcript")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("audiocfg.phPromptPreviewEmpty")}
            minHeightRem={5 * 1.5}
          />
        ) : (
          <TagTextarea
            rows={5}
            value={data.transcript || ""}
            onChange={(v) => onUpdate({ transcript: v })}
            placeholder={t("audiocfg.phEnterTranscript")}
            tagMode="none"
            nodeRefs={nodeRefs}
            displayMode={variableDisplayMode}
            refMap={refMap}
            snippets={promptSnippets}
          />
        )}
      </MappableField>
      <p className="text-xs text-muted-foreground">
        {t("audiocfg.descForcedAlign")}
      </p>
    </div>
  )
}

/** Sentinel for the "no Voice FX" Select option. Distinct from every
 *  AudioFxPreset id so picking it can't be mistaken for a real preset; chosen ⇒
 *  `voiceFx` is cleared to undefined (the default = no effect). */
const VOICE_FX_NONE = "__none__"

export function VoiceChangerProConfig({ data, onUpdate }: ConfigProps<VoiceChangerProData>) {
  const localizeOption = useLocalizeOptionLabel()
  const offeredVoiceChangerModels = useOfferedModels(VOICE_CHANGER_MODELS, { nodeType: "voice-changer-pro", field: "model" }, data.model || DEFAULT_VOICE_CHANGER_MODEL)
  const t = useT()
  const voices = data.orderedVoices ?? []
  const addVoice = (voiceId: string, voiceLabel: string, voiceType: "premade" | "custom" | "library") =>
    onUpdate({ orderedVoices: [...voices, { voiceId, voiceLabel, voiceType }] })
  // Append a keep-slot — a null entry meaning "keep this speaker's original
  // voice" (cloud-plugins orderedVoices keep-slot contract).
  const addKeepSlot = () => onUpdate({ orderedVoices: [...voices, null] })
  // Replace the entry at i with a whole new value (copy the array) — the
  // position-preserving primitive both keep-slot conversions share.
  const replaceAt = (i: number, value: VoiceChangerProData["orderedVoices"][number]) =>
    onUpdate({ orderedVoices: voices.map((v, idx) => (idx === i ? value : v)) })
  // Convert the voice at i to a keep-slot in place. Per-voice settings are
  // intentionally discarded — a keep-slot has nothing to configure.
  const keepAt = (i: number) => replaceAt(i, null)
  // Fill the keep-slot at i with a picked voice, preserving its position.
  const setVoiceAt = (i: number, voiceId: string, voiceLabel: string, voiceType: "premade" | "custom" | "library") =>
    replaceAt(i, { voiceId, voiceLabel, voiceType })
  const removeVoice = (i: number) =>
    onUpdate({ orderedVoices: voices.filter((_, idx) => idx !== i) })
  const move = (i: number, delta: number) => {
    const j = i + delta
    if (j < 0 || j >= voices.length) return
    const next = [...voices]
    ;[next[i], next[j]] = [next[j], next[i]]
    onUpdate({ orderedVoices: next })
  }
  // Immutably patch one voice entry's per-voice settings (copy array + entry).
  // Never invoked for a null "keep original" slot — its row hides the
  // settings drawer that calls this, per the render guard below.
  const updateVoice = (i: number, patch: Partial<NonNullable<VoiceChangerProData["orderedVoices"][number]>>) => {
    const next = voices.map((v, idx) => (idx === i ? { ...v, ...patch } : v))
    onUpdate({ orderedVoices: next })
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {t("audiocfg.descRecast")}
      </p>
      <div>
        <Label>{t("audiocfg.addVoice")}</Label>
        <VoiceBrowser
          value=""
          onSelect={(id, name, voiceType) => addVoice(id, name, voiceType ?? "premade")}
          showCustomVoices
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-1 h-7 w-full text-xs text-muted-foreground"
          aria-label={t("audiocfg.addKeepOriginalSlot")}
          onClick={addKeepSlot}
        >
          <Plus className="h-3 w-3 me-1" /> {t("audiocfg.keepOriginalSlotBtn")}
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        {voices.map((v, i) => (
          // A null entry means "keep this speaker's original voice"
          // (cloud-plugins orderedVoices keep-slot contract) — it has no
          // per-voice settings to tune, so the details drawer below is
          // skipped entirely for it.
          <div key={v ? `${v.voiceId}-${i}` : `keep-${i}`} className="rounded border">
            <div className="flex items-center gap-2 px-2 py-1">
              <span className="text-xs text-muted-foreground w-16">{t("audiocfg.speakerN", { n: i + 1 })}</span>
              {v ? (
                <span className="text-sm flex-1 truncate">{v.voiceLabel}</span>
              ) : (
                <div className="flex flex-1 items-center gap-2 min-w-0">
                  <span className="text-sm text-muted-foreground truncate">{t("audiocfg.keepOriginal")}</span>
                  <VoiceBrowser
                    value=""
                    valueLabel={t("audiocfg.chooseVoice")}
                    compact
                    showCustomVoices
                    triggerAriaLabel={t("audiocfg.chooseVoiceForSpeaker", { n: i + 1 })}
                    onSelect={(id, name, voiceType) => setVoiceAt(i, id, name, voiceType ?? "premade")}
                  />
                </div>
              )}
              {v && (
                <button
                  aria-label={t("audiocfg.keepOriginalForSpeaker", { n: i + 1 })}
                  title={t("audiocfg.keepOriginalVoiceTitle")}
                  onClick={() => keepAt(i)}
                  className="text-[11px] px-1 text-muted-foreground hover:text-foreground"
                >
                  {t("audiocfg.keepOriginalButton")}
                </button>
              )}
              <button aria-label={t("audiocfg.moveUp")} onClick={() => move(i, -1)} className="text-xs px-1">↑</button>
              <button aria-label={t("audiocfg.moveDown")} onClick={() => move(i, 1)} className="text-xs px-1">↓</button>
              <button aria-label={t("audiocfg.removeVoice")} onClick={() => removeVoice(i)} className="text-xs px-1">✕</button>
            </div>
            {v && (
            <details className="border-t px-2 py-1">
              <summary className="cursor-pointer text-[11px] text-muted-foreground select-none">{t("audiocfg.voiceSettings")}</summary>
              <div className="flex flex-col gap-2 pt-2">
                {/* Engine radio (Recast / Re-speak v3 / Re-speak v4) and the
                    levers each engine honours — its own file so the
                    per-engine rules live in one place. */}
                <VcpVoiceSettings index={i} voice={v} updateVoice={updateVoice} />
                <div>
                  <Label htmlFor={`volume-mode-${i}`}>{t("field.volume")}</Label>
                  <Select
                    value={v.volumeMode ?? "match"}
                    onValueChange={(mode) => updateVoice(i, { volumeMode: mode as NonNullable<VoiceChangerProData["orderedVoices"][number]>["volumeMode"] })}
                  >
                    <SelectTrigger id={`volume-mode-${i}`} aria-label={t("audiocfg.volumeModeForSpeaker", { n: i + 1 })} className="h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="match">{t("audiocfg.matchSource")}</SelectItem>
                      <SelectItem value="normalize">{t("audiocfg.normalize")}</SelectItem>
                      <SelectItem value="manual">{t("audiocfg.manual")}</SelectItem>
                    </SelectContent>
                  </Select>
                  {(v.volumeMode ?? "match") === "manual" && (
                    <div className="mt-2">
                      <Label htmlFor={`volume-${i}`}>{t("field.volume")} ({v.volume ?? 100}%)</Label>
                      <Input id={`volume-${i}`} type="range" min={0} max={200} step={5} value={v.volume ?? 100} onChange={(e) => updateVoice(i, { volume: parseFloat(e.target.value) })} className="h-2" />
                      <div className="flex justify-between text-[11px] text-muted-foreground mt-0.5"><span>0%</span><span>200%</span></div>
                    </div>
                  )}
                </div>
                <div>
                  <Label htmlFor={`seed-${i}`}>{t("field.seed")}</Label>
                  <Input
                    id={`seed-${i}`}
                    type="number"
                    min={0}
                    max={4294967295}
                    step={1}
                    inputMode="numeric"
                    placeholder={t("audiocfg.phRandomLower")}
                    value={v.seed ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value.trim()
                      // Empty/blank clears the seed (random); only a parseable
                      // integer is stored — never coerce blank to 0.
                      if (raw === "") {
                        updateVoice(i, { seed: undefined })
                        return
                      }
                      const n = Number.parseInt(raw, 10)
                      if (Number.isFinite(n)) updateVoice(i, { seed: n })
                    }}
                    className="h-8"
                  />
                  <p className="text-[11px] text-muted-foreground mt-0.5">{t("audiocfg.hintBlankRandomSeed")}</p>
                </div>
              </div>
            </details>
            )}
          </div>
        ))}
      </div>
      <div>
        <div className="flex items-center justify-between gap-2">
          <Label>{t("field.model")}</Label>
          <CompareModelsLink />
        </div>
        <Select
          value={data.model ?? DEFAULT_VOICE_CHANGER_MODEL}
          onValueChange={(v) => onUpdate({ model: v as VoiceChangerProData["model"] })}
        >
          <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredVoiceChangerModels.map((m) => (
              <SelectItem key={m.value} value={m.value}>{localizeOption(m.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label>{t("audiocfg.separationQuality")}</Label>
        <Select
          value={data.separationQuality ?? "fast"}
          onValueChange={(v) => onUpdate({ separationQuality: v as NonNullable<VoiceChangerProData["separationQuality"]> })}
        >
          <SelectTrigger aria-label={t("audiocfg.separationQuality")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="fast">{t("audiocfg.qualityFast")}</SelectItem>
            <SelectItem value="best">{t("audiocfg.qualityBest")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between">
        <Label>{t("audiocfg.preserveBackgroundMusic")}</Label>
        <Switch checked={data.preserveBackground ?? true} onCheckedChange={(v) => onUpdate({ preserveBackground: v })} />
      </div>
      {data.preserveBackground !== false && (
        <div>
          <Label htmlFor="music-volume-mode">{t("audiocfg.musicVolume")}</Label>
          <Select
            value={data.musicVolumeMode ?? "match"}
            onValueChange={(mode) => onUpdate({ musicVolumeMode: mode as NonNullable<VoiceChangerProData["musicVolumeMode"]> })}
          >
            <SelectTrigger id="music-volume-mode" aria-label={t("audiocfg.musicVolumeMode")} className="h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="match">{t("audiocfg.matchSource")}</SelectItem>
              <SelectItem value="normalize">{t("audiocfg.normalize")}</SelectItem>
              <SelectItem value="manual">{t("audiocfg.manual")}</SelectItem>
            </SelectContent>
          </Select>
          {(data.musicVolumeMode ?? "match") === "manual" && (
            <div className="mt-2">
              <Label htmlFor="music-volume">{t("audiocfg.musicLevel")} ({data.musicVolume ?? 100}%)</Label>
              <Input id="music-volume" type="range" min={0} max={200} step={5} value={data.musicVolume ?? 100} onChange={(e) => onUpdate({ musicVolume: parseFloat(e.target.value) })} className="h-2" />
              <div className="flex justify-between text-[11px] text-muted-foreground mt-0.5"><span>0%</span><span>200%</span></div>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {t("audiocfg.hintPreservedMusicLevel")}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-1.5 rounded border p-2">
        <Label htmlFor="voice-fx-preset">{t("audiocfg.voiceFx")}</Label>
        <Select
          value={data.voiceFx?.preset ?? VOICE_FX_NONE}
          onValueChange={(v) => {
            if (v === VOICE_FX_NONE) {
              onUpdate({ voiceFx: undefined })
              return
            }
            onUpdate({ voiceFx: { ...data.voiceFx, preset: v as AudioFxPreset } })
          }}
        >
          <SelectTrigger id="voice-fx-preset" aria-label={t("audiocfg.voiceFx")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={VOICE_FX_NONE}>{t("audiocfg.none")}</SelectItem>
            {AUDIO_FX_PRESETS.map((p) => (
              <SelectItem key={p} value={p}>{t(AUDIO_FX_PRESET_LABEL_KEYS[p])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {data.voiceFx && AUDIO_FX_REVERB_PRESETS.has(data.voiceFx.preset) && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="voice-fx-mix">{t("audiocfg.wetDryMix")}{t("common.labelColon")}{data.voiceFx.wetDryMix ?? t("vidcfg.phAutoLower")}</Label>
            <Slider id="voice-fx-mix" min={0} max={100} step={1} value={[data.voiceFx.wetDryMix ?? 30]} onValueChange={(vals) => onUpdate({ voiceFx: { ...data.voiceFx!, wetDryMix: vals[0] } })} />
          </div>
        )}
        {data.voiceFx && (data.voiceFx.preset === "echo" || data.voiceFx.preset === "custom") && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="voice-fx-delay">{t("audiocfg.delayMs")}{t("common.labelColon")}{data.voiceFx.delayMs ?? 250}</Label>
              <Slider id="voice-fx-delay" min={20} max={2000} step={10} value={[data.voiceFx.delayMs ?? 250]} onValueChange={(vals) => onUpdate({ voiceFx: { ...data.voiceFx!, delayMs: vals[0] } })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="voice-fx-decay">{t("audiocfg.decay")}{t("common.labelColon")}{data.voiceFx.decay ?? 0.4}</Label>
              <Slider id="voice-fx-decay" min={0} max={1} step={0.05} value={[data.voiceFx.decay ?? 0.4]} onValueChange={(vals) => onUpdate({ voiceFx: { ...data.voiceFx!, decay: vals[0] } })} />
            </div>
          </>
        )}
        <p className="text-[11px] text-muted-foreground">
          {t("audiocfg.hintVoiceFxReverb")}
        </p>
      </div>
      <div>
        <div className="flex items-center justify-between">
          <Label>{t("audiocfg.removeBackgroundNoiseLower")}</Label>
          <Switch checked={data.removeBackgroundNoise ?? false} onCheckedChange={(v) => onUpdate({ removeBackgroundNoise: v })} />
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("audiocfg.hintRemoveBgNoiseUnderEval")}
        </p>
      </div>
    </div>
  )
}
