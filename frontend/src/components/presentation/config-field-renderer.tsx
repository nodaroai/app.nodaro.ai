import { useContext, useEffect, useRef } from "react"
import { AutoCorrectContext } from "./auto-correct-context"
import { CardRepickContext } from "./card-repick-context"
import {
  IMAGE_GEN_MODELS,
  VIDEO_T2V_MODELS,
  VIDEO_GEN_MODELS,
  GVP_PROVIDERS,
  EVP_PROVIDERS,
  imageStylePresets,
  getAspectRatiosForModel,
  getSourcePhotoAspectRatios,
  getAspectRatiosForVideoModel,
  gvpVideoResolutionOptions,
  gvpShownResolution,
  IMAGE_QUALITY_OPTIONS,
  IMAGE_RESOLUTION_OPTIONS,
  declaredDefaultResolution,
  defaultQualityFor,
} from "@/components/editor/config-panels/model-options"
// Single source of truth for the duration-slider cap — defined once in the
// config panel (frontend/src/components/editor/config-panels/video-configs.tsx)
// and imported here so the two never drift.
import { GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK } from "@/components/editor/config-panels/video-configs"
import { UGC_SCRIPT_DEFAULT_TARGET_SEC, UGC_SCRIPT_MAX_TARGET_SEC, UGC_SCRIPT_MIN_TARGET_SEC } from "@nodaro/shared/ugc"
import { lipSyncModelSwitchPatch, lipSyncResolutionChoices, retiredLipSyncProviderName } from "@nodaro/shared/models"
import { LIP_SYNC_DEFAULT_PROVIDER } from "@nodaro/render-rules"
import { AspectRatioSelector } from "@/components/editor/config-panels/aspect-ratio-selector"
import type { RouteChoiceNode } from "@/lib/route-choice-options"
import { GlassCard } from "./output-cards/shared"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { useT, type MessageKey, type TFunction } from "@/lib/i18n"
import { useProviderSafeLabel } from "@/lib/provider-details-cache"
import { Label } from "@/components/ui/label"
import { forgetRetiredChoice, repickForgets, withPickedChoice } from "@/lib/retired-choices"
import { videoSoundShown } from "@/lib/video-sound"
import { cn } from "@/lib/utils"
import type { WorkflowNode } from "@/types/nodes"
import { FieldInputCard } from "./field-input-card"
import { findExposableField } from "./helpers"
import { QuickFieldCard, type RunGraph } from "./quick-field-card"

interface ConfigFieldRendererProps {
  nodeType: string
  field: string
  value: unknown
  nodeData: Record<string, unknown>
  onChange: (value: unknown) => void
  allowedValues?: Array<string | number | boolean>
  /** The node the card sets and the graph of its run, where the page has one: a setting's choices may follow what the run starts from. */
  nodeId?: string
  runGraph?: RunGraph
  /** A text input's character limit, as the publisher set it on the item. */
  maxLength?: number
  readOnly?: boolean
  customLabel?: string
  /**
   * May the card correct a value on its own (snap a stale one, apply a restriction to an unset one)? Default
   * true. Pass false where a write lands in the saved node (the editor's Present tab): see AutoCorrectContext.
   */
  autoCorrect?: boolean
  /**
   * Applies a node-data patch. A field derived from a quick-strip control can write more than its own key
   * (Draft also pins 480p; a model switch clears what the new model does not take), and a model picked on a node
   * that remembers the retired one it was saved on forgets it in the same write. Without it, only the field's own
   * value reaches `onChange`.
   */
  onPatch?: (patch: Record<string, unknown>) => void
}

const LABEL_CLS =
  "text-xs font-medium text-muted-foreground uppercase tracking-wider"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type OptionEntry = { value: string; label: string; desc?: string }

// ---------------------------------------------------------------------------
// Auto-reset hook: when current value is not in available options, reset to
// `resetTo` when it is one of them, else to the first valid option.
// Called unconditionally at top level of the sub-components that need it.
// ---------------------------------------------------------------------------

function useAutoReset(
  value: unknown,
  options: readonly { value: string }[],
  onChange: (v: unknown) => void,
  enabled = true,
  resetTo?: string,
) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  // The editor's Present tab writes into the saved node: no automatic correction there.
  const autoCorrect = useContext(AutoCorrectContext)

  useEffect(() => {
    if (!enabled || !autoCorrect || options.length === 0) return
    const str = String(value ?? "")
    if (!options.some((o) => o.value === str)) {
      const target = resetTo !== undefined && options.some((o) => o.value === resetTo) ? resetTo : options[0].value
      onChangeRef.current(target)
    }
  }, [value, options, enabled, autoCorrect, resetTo])
}

// ---------------------------------------------------------------------------
// Sub-components — each one is a proper React component with hooks at top level
// ---------------------------------------------------------------------------

function AspectRatioField({
  label,
  options,
  value,
  onChange,
  allowedValues,
  readOnly,
  autoReset,
  resetTo,
  routeNode,
}: {
  label: string
  options: readonly { value: string; label: string }[]
  value: unknown
  onChange: (v: unknown) => void
  allowedValues?: Array<string | number | boolean>
  readOnly?: boolean
  autoReset?: boolean
  /** What a stale value resets to, when it is one of the options (else the first option). */
  resetTo?: string
  /** The node (its type, and its data): a ratio its model is not offered right now is not offered
   *  here where its run is judged on its shape, and a value that is one stays, shown as unavailable
   *  (`AspectRatioSelector`), never reset. */
  routeNode?: RouteChoiceNode
}) {
  const filtered = allowedValues
    ? options.filter((o) =>
        allowedValues.some((av) => String(av) === o.value),
      )
    : options

  useAutoReset(value, filtered, onChange, autoReset ?? false, resetTo)

  const strValue = String(value ?? "")

  return (
    <GlassCard>
      <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
      <div className={cn(readOnly && "opacity-70 pointer-events-none")}>
        <AspectRatioSelector
          options={filtered}
          value={strValue}
          onValueChange={(v) => onChange(v)}
          routeNode={routeNode}
        />
      </div>
    </GlassCard>
  )
}

function SliderField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  readOnly,
}: {
  label: string
  value: unknown
  onChange: (v: unknown) => void
  min: number
  max: number
  step: number
  readOnly?: boolean
}) {
  const numValue = Number(value ?? min)

  return (
    <GlassCard>
      <div className="flex items-center justify-between mb-2">
        <Label className={LABEL_CLS}>{label}</Label>
        <span className="text-xs text-muted-foreground tabular-nums">
          {numValue}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={numValue}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          disabled={readOnly}
          className={cn("flex-1", readOnly && "opacity-70 cursor-default")}
        />
      </div>
    </GlassCard>
  )
}

/** Plain numeric input (as opposed to SliderField's range control) — used for
 *  fields with no natural fixed upper bound (e.g. edit-video-pro's span
 *  endpoints, which can legitimately exceed 120s for a long source video).
 *  Optional `helpText` renders a small muted caveat below the input. */
function NumberField({
  label,
  value,
  onChange,
  min,
  step,
  readOnly,
  helpText,
}: {
  label: string
  value: unknown
  onChange: (v: unknown) => void
  min?: number
  step?: number
  readOnly?: boolean
  helpText?: string
}) {
  const numValue = Number(value ?? min ?? 0)

  return (
    <GlassCard>
      <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
      <Input
        type="number"
        min={min}
        step={step ?? 0.1}
        value={numValue}
        onChange={(e) => {
          if (e.target.value === "") return
          const parsed = parseFloat(e.target.value)
          if (Number.isNaN(parsed)) return
          onChange(min !== undefined ? Math.max(min, parsed) : parsed)
        }}
        disabled={readOnly}
        className={cn(readOnly && "opacity-70 cursor-default")}
      />
      {helpText && (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          {helpText}
        </p>
      )}
    </GlassCard>
  )
}

function ToggleField({
  label,
  value,
  onChange,
  readOnly,
}: {
  label: string
  value: unknown
  onChange: (v: unknown) => void
  readOnly?: boolean
}) {
  const checked = Boolean(value)

  return (
    <GlassCard>
      <div className="flex items-center justify-between">
        <Label className={LABEL_CLS}>{label}</Label>
        <Switch
          checked={checked}
          onCheckedChange={(v) => onChange(v)}
          disabled={readOnly}
          className={cn(readOnly && "opacity-70 cursor-default")}
        />
      </div>
    </GlassCard>
  )
}

function TextareaField({
  label,
  value,
  onChange,
  readOnly,
}: {
  label: string
  value: unknown
  onChange: (v: unknown) => void
  readOnly?: boolean
}) {
  const t = useT()
  const strValue = String(value ?? "")

  return (
    <GlassCard>
      <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
      <Textarea
        value={strValue}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("present.enterFieldPlaceholder", { label: label.toLowerCase() })}
        readOnly={readOnly}
        className={cn(
          "min-h-[72px] resize-none",
          readOnly && "opacity-70 cursor-default",
        )}
      />
    </GlassCard>
  )
}

function OptionSelect({
  label,
  options,
  value,
  onChange,
  allowedValues,
  readOnly,
  autoReset,
  resetTo,
  showDesc,
}: {
  label: string
  options: readonly OptionEntry[]
  value: unknown
  onChange: (v: unknown) => void
  allowedValues?: Array<string | number | boolean>
  readOnly?: boolean
  autoReset?: boolean
  resetTo?: string
  showDesc?: boolean
}) {
  const filtered = allowedValues
    ? options.filter((o) =>
        allowedValues.some((av) => String(av) === o.value),
      )
    : options

  useAutoReset(value, filtered, onChange, autoReset ?? false, resetTo)
  const t = useT()
  const shownDesc = useProviderSafeLabel()
  const onRepick = useContext(CardRepickContext)

  const strValue = String(value ?? "")

  return (
    <GlassCard>
      <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
      <Select
        value={strValue}
        onValueChange={(v) => onChange(v)}
        onRepick={onRepick}
        disabled={readOnly}
      >
        <SelectTrigger
          className={cn("w-full", readOnly && "opacity-70 cursor-default")}
          aria-label={label}
        >
          <SelectValue placeholder={t("present.selectFieldPlaceholder", { label: label.toLowerCase() })} />
        </SelectTrigger>
        <SelectContent>
          {filtered.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              <span>{opt.label}</span>
              {showDesc && opt.desc && (
                <span className="ms-1.5 text-xs text-muted-foreground">
                  - {shownDesc(opt.desc)}
                </span>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </GlassCard>
  )
}

/**
 * A choice among a few numbers, written back as the NUMBER picked: the select itself works in
 * strings, so each choice is mapped back to its number. A value outside the choices shows no
 * selection rather than a wrong one.
 */
function NumberChoiceField({
  label,
  choices,
  format,
  value,
  onChange,
  readOnly,
}: {
  label: string
  choices: readonly number[]
  format: (n: number) => string
  value: unknown
  onChange: (v: unknown) => void
  readOnly?: boolean
}) {
  const t = useT()
  const current = typeof value === "number" && choices.includes(value) ? String(value) : ""

  return (
    <GlassCard>
      <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
      <Select
        value={current}
        onValueChange={(v) => {
          const picked = choices.find((n) => String(n) === v)
          if (picked !== undefined) onChange(picked)
        }}
        disabled={readOnly}
      >
        <SelectTrigger
          className={cn("w-full", readOnly && "opacity-70 cursor-default")}
          aria-label={label}
        >
          <SelectValue placeholder={t("present.selectFieldPlaceholder", { label: label.toLowerCase() })} />
        </SelectTrigger>
        <SelectContent>
          {choices.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {format(n)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </GlassCard>
  )
}

/**
 * A setting the chosen model does not have: no card, and a value left from another model is cleared from the run,
 * as switching the model in the editor clears it.
 */
function SettingNotTaken({ value, onClear }: { value: unknown; onClear: () => void }) {
  const onClearRef = useRef(onClear)
  onClearRef.current = onClear
  // The editor's Present tab writes into the saved node: no automatic correction there.
  const autoCorrect = useContext(AutoCorrectContext)
  const held = value !== undefined && value !== null && value !== ""
  useEffect(() => {
    if (held && autoCorrect) onClearRef.current()
  }, [held, autoCorrect])
  return null
}

// ---------------------------------------------------------------------------
// Node-specific renderers — dispatch to sub-components that may use hooks.
// Auto-reset is handled by the sub-components via the autoReset prop.
// ---------------------------------------------------------------------------

/**
 * UGC Script — the video's length (`targetDurationSec`, in seconds). A run reads it as a number,
 * and an app run's value is checked against the item's `allowedValues` as given, so the card writes
 * numbers: restricted, a choice of exactly the allowed lengths; otherwise a slider over the
 * lengths UGC Script takes.
 */
function renderUgcScript(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, onChange, allowedValues, readOnly, customLabel } = props
  if (field !== "targetDurationSec") return null
  const label = customLabel ?? t("ugc.script.length")
  const lengths = (allowedValues ?? []).filter((v): v is number => typeof v === "number" && Number.isFinite(v))
  if (lengths.length > 0) {
    return (
      <NumberChoiceField
        label={label}
        choices={lengths}
        format={(n) => t("proccfg.s2", { n })}
        value={value}
        onChange={onChange}
        readOnly={readOnly}
      />
    )
  }
  return (
    <SliderField
      label={label}
      value={value ?? UGC_SCRIPT_DEFAULT_TARGET_SEC}
      onChange={onChange}
      min={UGC_SCRIPT_MIN_TARGET_SEC}
      max={UGC_SCRIPT_MAX_TARGET_SEC}
      step={1}
      readOnly={readOnly}
    />
  )
}

function renderGenerateImage(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, nodeData, onChange, allowedValues, readOnly, customLabel } = props
  const provider = String(nodeData.provider ?? "")

  switch (field) {
    case "provider":
      return (
        <OptionSelect
          label={customLabel ?? t("field.model")}
          options={IMAGE_GEN_MODELS}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          showDesc
        />
      )
    case "aspectRatio":
      return (
        // Auto (keep a wired photo's shape) on every model; a stale value
        // resets to the model's first LISTED ratio, never to that Auto tile.
        <AspectRatioField
          label={customLabel ?? t("field.aspectRatio")}
          options={getSourcePhotoAspectRatios(provider)}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
          resetTo={getAspectRatiosForModel(provider)[0]?.value}
        />
      )
    case "quality": {
      const qualityOpts = IMAGE_QUALITY_OPTIONS[provider]
      if (!qualityOpts) return null
      return (
        <OptionSelect
          label={customLabel ?? t("field.quality")}
          options={qualityOpts}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
          resetTo={defaultQualityFor(provider)}
        />
      )
    }
    case "resolution": {
      const resOpts = IMAGE_RESOLUTION_OPTIONS[provider]
      if (!resOpts) return null
      return (
        <OptionSelect
          label={customLabel ?? t("field.resolution")}
          options={resOpts}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
          resetTo={declaredDefaultResolution(provider)}
        />
      )
    }
    case "style": {
      const styleOptions: readonly OptionEntry[] = [
        { value: "__none__", label: t("common.none") },
        ...imageStylePresets().map((s) => ({ value: s.value, label: s.label })),
      ]
      return (
        <OptionSelect
          label={customLabel ?? t("field.style")}
          options={styleOptions}
          value={value === "" ? "__none__" : value}
          onChange={(v) => onChange(v === "__none__" ? "" : v)}
          allowedValues={allowedValues}
          readOnly={readOnly}
        />
      )
    }
    case "negativePrompt":
      return (
        <TextareaField
          label={customLabel ?? t("field.negativePrompt")}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    default:
      return null
  }
}

function renderTextToVideo(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, onChange, allowedValues, readOnly, customLabel } = props

  switch (field) {
    case "provider":
      return (
        <OptionSelect
          label={customLabel ?? t("field.model")}
          options={VIDEO_T2V_MODELS}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          showDesc
        />
      )
    case "aspectRatio":
      // Provider-aware (was a hardcoded 3-ratio VIDEO_RATIOS list): wide/tall
      // sets like Seedance 2 / MiniMax H3 (adaptive, 21:9, 4:3, 3:4) surface in
      // curated app cards exactly as in the editor. Falls back to VIDEO_RATIOS
      // for providers without a catalog aspect list.
      return (
        <AspectRatioField
          label={customLabel ?? t("field.aspectRatio")}
          routeNode={{ nodeType: props.nodeType, data: { ...props.nodeData, provider: String(props.nodeData.provider ?? "seedance-2-fast") } }}
          options={getAspectRatiosForVideoModel(String(props.nodeData.provider ?? "seedance-2-fast"))}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
        />
      )
    case "motion":
      return (
        <SliderField
          label={customLabel ?? t("present.motionAmount")}
          value={value}
          onChange={onChange}
          min={1}
          max={255}
          step={1}
          readOnly={readOnly}
        />
      )
    case "generateAudio":
      return (
        <ToggleField
          label={customLabel ?? t("vidcfg.generateAudio")}
          value={videoSoundShown(props.nodeType, props.nodeData, value)}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    default:
      return null
  }
}

function renderGenerateVideo(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, onChange, allowedValues, readOnly, customLabel } = props

  switch (field) {
    case "provider":
      return (
        <OptionSelect
          label={customLabel ?? t("field.model")}
          options={VIDEO_GEN_MODELS}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          showDesc
        />
      )
    case "aspectRatio":
      // Provider-aware (was a hardcoded 3-ratio VIDEO_RATIOS list): wide/tall
      // sets like Seedance 2 / MiniMax H3 (adaptive, 21:9, 4:3, 3:4) surface in
      // curated app cards exactly as in the editor. Falls back to VIDEO_RATIOS
      // for providers without a catalog aspect list.
      return (
        <AspectRatioField
          label={customLabel ?? t("field.aspectRatio")}
          routeNode={{ nodeType: props.nodeType, data: { ...props.nodeData, provider: String(props.nodeData.provider ?? "seedance-2-fast") } }}
          options={getAspectRatiosForVideoModel(String(props.nodeData.provider ?? "seedance-2-fast"))}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
        />
      )
    case "motion":
      return (
        <SliderField
          label={customLabel ?? t("present.motionAmount")}
          value={value}
          onChange={onChange}
          min={1}
          max={255}
          step={1}
          readOnly={readOnly}
        />
      )
    case "generateAudio":
      return (
        <ToggleField
          label={customLabel ?? t("vidcfg.generateAudio")}
          value={videoSoundShown(props.nodeType, props.nodeData, value)}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    default:
      return null
  }
}

/**
 * Generate Video Pro — Seedance-2-family multi-segment stitch node (Task 13).
 * Trimmed sibling of renderGenerateVideo above: adds prompt/duration/resolution
 * cases (the trimmed config panel exposes fewer, simpler levers than the full
 * generate-video node) and drops "motion" (no motion-amount field on this
 * node). Provider set is GVP_PROVIDERS (the supported pro SKUs only —
 * never the full VIDEO_GEN_MODELS superset). Aspect ratio + resolution read
 * the node's OWN current provider so options can never silently drift from
 * what the model actually supports (no hardcoded static superset lists).
 */
function renderGenerateVideoPro(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, nodeData, onChange, allowedValues, readOnly, customLabel } = props
  const provider = String(nodeData.provider ?? "seedance-2")

  switch (field) {
    case "prompt":
      return (
        <TextareaField
          label={customLabel ?? t("present.prompt")}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    case "provider":
      return (
        <OptionSelect
          label={customLabel ?? t("field.model")}
          options={GVP_PROVIDERS}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          showDesc
        />
      )
    case "duration":
      return (
        <SliderField
          label={customLabel ?? t("field.durationSeconds")}
          value={value}
          onChange={onChange}
          min={4}
          max={GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK}
          step={1}
          readOnly={readOnly}
        />
      )
    case "aspectRatio":
      return (
        <AspectRatioField
          label={customLabel ?? t("field.aspectRatio")}
          options={getAspectRatiosForVideoModel(provider)}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
        />
      )
    case "resolution": {
      const resOpts = gvpVideoResolutionOptions(provider)
      if (!resOpts) return null
      return (
        <OptionSelect
          label={customLabel ?? t("field.resolution")}
          options={resOpts}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          autoReset
          // A stored tier the menu does not offer moves to the tier it already
          // renders at (Vidu Q4's 540p → 720p), so the run is unchanged.
          resetTo={gvpShownResolution(provider, typeof value === "string" ? value : undefined)}
        />
      )
    }
    case "generateAudio":
      return (
        <ToggleField
          label={customLabel ?? t("vidcfg.generateAudio")}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    default:
      return null
  }
}

/**
 * Lip Sync — each model renders sizes of its own, so the Resolution card lists the chosen model's
 * (`lipSyncResolutionChoices`: the table the node's panel and the server read). A size it does not list moves to the
 * one a model switch in the editor writes, and a model that takes none shows no card.
 */
function renderLipSync(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, nodeData, onChange, onPatch, allowedValues, readOnly, customLabel } = props
  if (field !== "resolution") return null
  const provider = typeof nodeData.provider === "string" && nodeData.provider !== "" ? nodeData.provider : LIP_SYNC_DEFAULT_PROVIDER
  // A retired model is the person's to replace: nothing is offered, or cleared, for it.
  if (retiredLipSyncProviderName(provider) !== undefined) return <></>
  const choices = lipSyncResolutionChoices(provider)
  if (!choices) return <SettingNotTaken value={value} onClear={() => onPatch?.({ resolution: undefined })} />
  const moved = lipSyncModelSwitchPatch(provider, { ...nodeData, provider }).resolution
  return (
    <OptionSelect
      label={customLabel ?? t("field.resolution")}
      options={choices.values.map((r) => ({ value: r, label: r }))}
      value={value}
      onChange={onChange}
      allowedValues={allowedValues}
      readOnly={readOnly}
      autoReset
      resetTo={typeof moved === "string" ? moved : choices.def}
    />
  )
}

/** Surfaced on both span fields (spanStart/spanEnd) so the caveat is visible
 *  regardless of which one an app curator chose to expose as a card — the two
 *  numeric fields render as independent cards in the app runner, so there's
 *  no single "group footer" slot to hang a one-time note on. */
const EDIT_VIDEO_PRO_SPAN_HELP_TEXT: MessageKey = "present.spanHelpText"

/**
 * Edit Video Pro — span-replace sibling of Generate Video Pro (Task 14).
 * Mirrors renderGenerateVideoPro's structure: prompt + provider
 * (EVP_PROVIDERS — the Seedance-only pro subset; gvp gained minimax-h3
 * 2026-08-02, EVP deliberately did not) + generateAudio. Unlike gvp,
 * NO aspectRatio/resolution cases — both are source-derived by design (see
 * EditVideoProNodeData). Adds the two span fields (spanStart/spanEnd) as
 * plain numeric inputs (NumberField, not SliderField — no natural fixed
 * upper bound, mirrors the editor panel's own un-capped span inputs in
 * video-configs.tsx) plus the reserve/refund caveat help text.
 */
function renderEditVideoPro(
  props: ConfigFieldRendererProps,
  t: TFunction,
): React.ReactNode | null {
  const { field, value, onChange, readOnly, customLabel, allowedValues } = props

  switch (field) {
    case "prompt":
      return (
        <TextareaField
          label={customLabel ?? t("present.prompt")}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    case "provider":
      return (
        <OptionSelect
          label={customLabel ?? t("field.model")}
          options={EVP_PROVIDERS}
          value={value}
          onChange={onChange}
          allowedValues={allowedValues}
          readOnly={readOnly}
          showDesc
        />
      )
    case "spanStart":
      return (
        <NumberField
          label={customLabel ?? t("present.spanStartSeconds")}
          value={value}
          onChange={onChange}
          min={0}
          step={0.1}
          readOnly={readOnly}
          helpText={t(EDIT_VIDEO_PRO_SPAN_HELP_TEXT)}
        />
      )
    case "spanEnd":
      return (
        <NumberField
          label={customLabel ?? t("present.spanEndSeconds")}
          value={value}
          onChange={onChange}
          min={0}
          step={0.1}
          readOnly={readOnly}
          helpText={t(EDIT_VIDEO_PRO_SPAN_HELP_TEXT)}
        />
      )
    case "generateAudio":
      return (
        <ToggleField
          label={customLabel ?? t("vidcfg.generateAudio")}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Fallback: delegate to generic FieldInputCard using the shared exposable-field
// resolver (static NODE_DEFINITIONS fields + dynamic lottie slot fields)
// ---------------------------------------------------------------------------

function FallbackField(props: ConfigFieldRendererProps): React.ReactNode | null {
  const { nodeType, field, value, nodeData, nodeId, runGraph, onChange, onPatch, allowedValues, maxLength, readOnly, customLabel } = props
  // Hand-declared fields, the quick-strip-derived ones, plus dynamic lottie slot
  // fields derived from a motion-graphics plan — resolved through the shared
  // single source of truth.
  const fieldDef = findExposableField(
    { type: nodeType, data: nodeData } as unknown as WorkflowNode,
    field,
  )
  if (!fieldDef) return null

  if (fieldDef.quick) {
    return (
      <QuickFieldCard
        control={fieldDef.quick}
        nodeData={nodeData}
        nodeId={nodeId}
        runGraph={runGraph}
        allowedValues={allowedValues}
        readOnly={readOnly}
        customLabel={customLabel}
        onPatch={onPatch ?? ((patch) => {
          if (Object.hasOwn(patch, fieldDef.key)) onChange(patch[fieldDef.key])
        })}
      />
    )
  }

  return (
    <FieldInputCard
      field={fieldDef}
      value={value}
      onChange={onChange}
      allowedValues={allowedValues}
      maxLength={maxLength}
      readOnly={readOnly}
      customLabel={customLabel}
    />
  )
}

// ---------------------------------------------------------------------------
// Main dispatcher
// ---------------------------------------------------------------------------

/** Lookup: nodeType -> render function that returns hook-using components. */
const NODE_RENDERERS: Record<
  string,
  (props: ConfigFieldRendererProps, t: TFunction) => React.ReactNode | null
> = {
  "generate-image": renderGenerateImage,
  "text-to-video": renderTextToVideo,
  "generate-video": renderGenerateVideo,
  "generate-video-pro": renderGenerateVideoPro,
  "edit-video-pro": renderEditVideoPro,
  "lip-sync": renderLipSync,
  "ugc-script": renderUgcScript,
}

/**
 * A value picked on a card is a person's pick in that field on the node, as one in its settings or on the canvas is:
 * it forgets the retired choice the node was saved on there (lib/retired-choices.ts), in the pick's own write. Held
 * here for every card, whichever renderer draws it: a card gives its value to `onChange`, and its select hears the
 * value picked again from CardRepickContext. The surface's `onPatch` says where the write lands: the saved node in
 * the editor's Present tab, a run's input elsewhere, which leaves the memory out (`patchAsRunValues`). A card's own
 * correction comes through `onChange` too, but only in a run (AutoCorrectContext), so it never forgets anything.
 */
export function ConfigFieldRenderer(
  props: ConfigFieldRendererProps,
): React.ReactNode | null {
  const t = useT()
  const { nodeData, field, onChange, onPatch } = props
  const cardProps: ConfigFieldRendererProps = {
    ...props,
    onChange: (value) => {
      if (onPatch && forgetRetiredChoice(nodeData, field)) onPatch(withPickedChoice(nodeData, field, { [field]: value }))
      else onChange(value)
    },
  }
  const renderer = NODE_RENDERERS[props.nodeType]
  let card: React.ReactNode | null = null
  if (renderer) {
    // If the node-specific renderer handled this field, use it.
    // If it returned null (unrecognized field within that node type), fall back.
    card = renderer(cardProps, t)
  }
  if (card === null) card = <FallbackField {...cardProps} />
  card = (
    <CardRepickContext.Provider value={repickForgets(nodeData, field, (patch) => onPatch?.(patch))}>
      {card}
    </CardRepickContext.Provider>
  )
  if (props.autoCorrect === false) {
    return <AutoCorrectContext.Provider value={false}>{card}</AutoCorrectContext.Provider>
  }
  return card
}
