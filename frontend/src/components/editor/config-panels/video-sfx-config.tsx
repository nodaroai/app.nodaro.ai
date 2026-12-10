"use client"

import { useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { MappableField } from "./mappable-field"
import { TagTextarea } from "./tag-textarea"
import { PromptHelperButton } from "./prompt-helper-button"
import { SnippetMenuButton } from "./snippet-menu-button"
import { useSnippetPool } from "@/hooks/queries/use-prompt-snippets-queries"
import { PromptFieldFinalView, PromptFieldModeToggle } from "./prompt-field-final-view"
import { useFinalPromptSegments, negativeRoutingCaption } from "./use-final-prompt-segments"
import { usePromptFieldMode } from "@/hooks/use-prompt-field-mode"
import { useT } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import type { VideoSfxNodeData } from "@/types/nodes"
import type { ConfigProps } from "./types"
import { EngineSelect, SeedAudioOutputFormatSelect } from "./seed-audio-fields"

/** The engines Video SFX runs on (product names, never translated). */
const VIDEO_SFX_ENGINES = [
  { value: "replicate-mmaudio", label: "MMAudio" },
  { value: "seed-audio-1-5-v2a", label: "Seed Audio 1.5" },
] as const

/**
 * Settings panel for the Video SFX node — opens when the node is selected
 * and the user clicks its settings button.
 *
 * UI order (matches the Task 22 spec):
 *   1. Audio-replacement disclaimer (top, muted) — the single most common
 *      user confusion about this node is that it REPLACES the original
 *      audio track. Pin the warning at the top so it's seen before any
 *      knob is touched. Suggests Merge Video + Audio as the workaround.
 *   2. Prompt textarea (mappable) with inline AI helper button. The
 *      helper self-gates on LLM availability (useLlmAvailability — #752),
 *      so it renders in any edition that can actually reach an LLM.
 *   3. Negative prompt (single-line) with the default value `"music"`
 *      surfaced in the label so users understand why prompts like
 *      "epic orchestral score" produce silence — MMAudio's Replicate-
 *      side default actively suppresses music.
 *   4. Versions (1-4) — linear credit multiplier, mirrored by the quick
 *      toolbar's × selector.
 *   5. Advanced (collapsed by default):
 *        cfgStrength (1-10, default 4.5) — Slider
 *        numSteps (10-50, default 25) — Slider
 *        seed (blank/-1 = random) — number Input
 *
 * Note: `videoUrl` is NOT a configurable field — it's resolved at
 * execution time from the connected video edge (see VideoSfxNodeData
 * docblock in `frontend/src/types/nodes.ts`).
 *
 * The engine (`provider`): MMAudio (the default) or Seed Audio 1.5, which
 * makes a soundtrack with speech (the prompt quotes the lines), takes up to 6
 * reference voices on the Audio Refs handle and returns one take a run — so
 * on it the negative prompt, the versions and the advanced knobs are hidden.
 */
export function VideoSfxConfig({
  data,
  onUpdate,
  sources,
  fieldMappings,
  onMapField,
  nodes,
  edges,
  nodeRefs,
  refMap,
  variableDisplayMode,
  nodeId,
}: ConfigProps<VideoSfxNodeData> & { nodeId?: string }) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const localizeNode = useLocalizeNodeLabel()
  const [showAdvanced, setShowAdvanced] = useState(false)
  const promptSnippets = useSnippetPool("audio", "prompt")
  const negativeSnippets = useSnippetPool("audio", "negative")

  // Edit⇄Final toggles. Provider-less path (this panel had no preview before);
  // persistence keys = the real field names.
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
  })

  const seedAudio = data.provider === "seed-audio-1-5-v2a"
  const versions = Math.min(Math.max(1, data.versions ?? 1), 4)
  const cfgStrength = data.cfgStrength ?? 4.5
  const numSteps = data.numSteps ?? 25

  return (
    <div className="flex flex-col gap-3">
      {/* 1. Audio-replacement disclaimer — pinned at the top. The MMAudio
          model writes an entirely new audio track over the input video; any
          dialogue / music / ambient already there is lost. The user
          workaround is to mux the SFX back into the original via Merge
          Video + Audio downstream. */}
      <p className="text-xs text-muted-foreground leading-snug">
        {t("cfgext.sfxReplacesAudioBefore")}{t("common.fragmentGap")}
        <span className="font-medium text-foreground">{localizeNode("Merge Video & Audio")}</span>
        {t("common.fragmentGap")}{t("cfgext.sfxReplacesAudioAfter")}
      </p>

      <EngineSelect
        value={data.provider ?? "replicate-mmaudio"}
        choices={VIDEO_SFX_ENGINES}
        onChange={(provider) => onUpdate(provider === "seed-audio-1-5-v2a" ? { provider, versions: 1 } : { provider })}
      />

      {/* 2. Prompt — mappable from upstream text nodes. The AI helper
          button is wired to `audio-prompt-styles` via `prompt-helper-styles.ts`
          and self-gates on LLM availability (#752) — no external gate here,
          PromptHelperButton owns the decision for every render site. */}
      <MappableField
        field="prompt"
        label={t("node.prompt")}
        sources={sources}
        fieldMappings={fieldMappings}
        onMapField={onMapField}
        labelAction={
          <span className="inline-flex items-center gap-0.5">
            <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
            <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="audio" />
            <PromptHelperButton
              nodeType="video-sfx"
              currentPrompt={data.prompt ?? ""}
              provider={data.provider}
              onAccept={(prompt) => onUpdate({ prompt })}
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
              rows={3}
              value={data.prompt ?? ""}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t(seedAudio ? "audiocfg.seedV2aPh" : "cfgext.sfxPromptPlaceholder")}
              maxLength={seedAudio ? 10_000 : 2000}
              tagMode="none"
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t(seedAudio ? "audiocfg.seedV2aHint" : "cfgext.sfxPromptBlankHint")}
            </p>
          </>
        )}
      </MappableField>

      {seedAudio ? (
        <SeedAudioOutputFormatSelect value={data.outputFormat} onChange={(outputFormat) => onUpdate({ outputFormat })} />
      ) : (<>
      {/* 3. Negative prompt — surface the default value `"music"` in the
          label so users don't get silent output from "epic orchestral score"-
          style prompts and not understand why. Max 500 chars (route Zod cap). */}
      <MappableField
        field="negativePrompt"
        label={t("cfgext.sfxNegativePromptLabel")}
        sources={sources}
        fieldMappings={fieldMappings}
        onMapField={onMapField}
        labelAction={<span className="inline-flex items-center gap-0.5">
          <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
          <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt ?? "music"} onInsert={(v) => onUpdate({ negativePrompt: v })} target="negative" media="audio" />
        </span>}
      >
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2.5}
          />
        ) : (
          <>
            <Input
              type="text"
              value={data.negativePrompt ?? "music"}
              onChange={(e) => onUpdate({ negativePrompt: e.target.value })}
              placeholder="music"
              maxLength={500}
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t("cfgext.sfxNegativeDefaultHint")}
            </p>
          </>
        )}
      </MappableField>

      {/* 4. Versions — linear credit multiplier (1-4 takes per run).
          Same lever exposed in the hover quick toolbar. */}
      <MappableField
        field="versions"
        label={t("cfgext.sfxVersionsLabel")}
        sources={sources}
        fieldMappings={fieldMappings}
        onMapField={onMapField}
      >
        <Select
          value={String(versions)}
          onValueChange={(v) => {
            const n = parseInt(v, 10)
            onUpdate({ versions: Number.isFinite(n) ? Math.min(Math.max(1, n), 4) : 1 })
          }}
        >
          <SelectTrigger aria-label={t("cfgext.sfxVersionsLabel")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {[1, 2, 3, 4].map((n) => (
              <SelectItem key={n} value={String(n)}>
                {t(n === 1 ? "cfgext.sfxTakeCountOne" : "cfgext.sfxTakeCountMany", { n })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground mt-1">
          {t("cfgext.sfxVersionsHint")}
        </p>
      </MappableField>

      {/* 5. Advanced — collapsed by default. CFG / steps / seed are model-
          internal knobs most users never touch; hiding them keeps the panel
          uncluttered without removing access. Mirror the chevron-toggle
          pattern used by `TranscodeVideoConfig` and other config panels. */}
      <button
        type="button"
        onClick={() => setShowAdvanced((v) => !v)}
        className="flex items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className={cn("w-3 h-3", isRtl && "rotate-180")} />}
        {t("utilcfg.modeAdvanced")}
      </button>

      {showAdvanced && (
        <div className="flex flex-col gap-3 ps-1 border-s-2 border-muted-foreground/10 ms-1">
          {/* CFG strength — higher = closer to prompt, lower = more
              grounded in the video. Default 4.5 is MMAudio's reference. */}
          <div>
            <Label>{t("cfgext.sfxCfgStrength", { value: cfgStrength.toFixed(1) })}</Label>
            <Slider
              min={1}
              max={10}
              step={0.1}
              value={[cfgStrength]}
              onValueChange={(vals) => onUpdate({ cfgStrength: vals[0] })}
            />
            <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
              <span>{t("cfgext.sfxCfgLoose")}</span>
              <span>{t("cfgext.sfxCfgDefault")}</span>
              <span>{t("cfgext.sfxCfgStrict")}</span>
            </div>
          </div>

          {/* Inference steps — more steps = cleaner SFX but slower (and
              hits the duration-bucketed credit cost the same either way). */}
          <div>
            <Label>{t("cfgext.sfxInferenceSteps", { value: numSteps })}</Label>
            <Slider
              min={10}
              max={50}
              step={1}
              value={[numSteps]}
              onValueChange={(vals) => onUpdate({ numSteps: vals[0] })}
            />
            <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
              <span>{t("cfgext.sfxStepsFast")}</span>
              <span>{t("cfgext.sfxStepsDefault")}</span>
              <span>{t("cfgext.sfxStepsClean")}</span>
            </div>
          </div>

          {/* Seed — int; blank or -1 = random per generation. The Zod
              schema in `backend/src/routes/video-sfx.ts` treats `seed`
              as optional, so we send `undefined` for both empty-string
              and -1 to match "random" intent without poking the backend
              with a sentinel it'd have to translate. */}
          <div>
            <Label>{t("field.seed")}</Label>
            <Input
              type="number"
              value={data.seed ?? ""}
              placeholder={t("cfgext.sfxSeedPlaceholder")}
              onChange={(e) => {
                const raw = e.target.value
                if (raw === "" || raw === "-1") {
                  onUpdate({ seed: undefined })
                  return
                }
                const n = parseInt(raw, 10)
                onUpdate({ seed: Number.isFinite(n) ? n : undefined })
              }}
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t("cfgext.sfxSeedHint")}
            </p>
          </div>
        </div>
      )}
      </>)}
    </div>
  )
}
