"use client"

import { tx, useT, type MessageKey } from "@/lib/i18n"
import { useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { useEffect, useMemo, useRef, useState } from "react"
import type { LucideIcon } from "lucide-react"
import { Sparkles, Languages, Image as ImageIcon, LayoutGrid, Palette, Ratio, Maximize2, Clock, Wand2, Hash, Music2, Mic, Volume2, Gauge, Layers, Sun } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { speakerViewQuickConfigs } from "./speaker-view-quick-configs"
import { ClampedNumberInput } from "@/components/ui/clamped-number-input"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { repickForgets, withPickedChoice } from "@/lib/retired-choices"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { llmPickerPriceLabel, useLlmModelPrices } from "@/hooks/use-llm-price"
import { llmPricingMode, useLlmPricingMode } from "@/hooks/use-llm-pricing-mode"
import { llmModelFor, llmNodeFeature } from "@/lib/llm-price-ids"
import { llmModelShownName } from "@/lib/llm-model-shown-name"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import {
  MODIFY_IMAGE_MODELS,
  UPSCALE_IMAGE_MODELS,
  VIDEO_V2V_MODELS,
  V2V_RESOLUTION_OPTIONS,
  EXTEND_VIDEO_MODELS,
  LIP_SYNC_MODELS,
  TTS_MODELS,
  DIALOGUE_MODELS,
  SUNO_MODELS,
  MOTION_TRANSFER_MODELS,
  VIDEO_DEPTH_MODELS,
  AI_AVATAR_ENGINE_OPTIONS,
  AI_AVATAR_RESOLUTION_OPTIONS,
  AI_AVATAR_SPEECH_MODES,
  AI_AVATAR_SOURCE_OPTIONS,
  CINEMATIC_ASPECT_RATIO_OPTIONS,
  CINEMATIC_RESOLUTION_OPTIONS,
  COLLAGE_ASPECT_RATIOS,
  COMPOSITION_RATIOS,
  IMAGE_GEN_MODELS,
  getAspectRatiosForModel,
  getSourcePhotoAspectRatios,
  IMAGE_RESOLUTION_OPTIONS,
  declaredDefaultResolution,
  IMAGE_QUALITY_OPTIONS,
  defaultQualityFor,
  writesGif,
  imageFormatFailSafe,
  type ImageFormatNodeLevers,
  REFERENCE_BOARD_PROVIDER_OPTIONS,
  VIDEO_GEN_MODELS,
  GVP_PROVIDERS,
  EVP_PROVIDERS,
  GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK,
  gvpAspectRatioOptions,
  gvpAspectRatioRunsAs,
  getAspectRatiosForVideoRun,
  getDurationsForVideoModel,
  getVideoEditResolutionOptions,
  gvpShownResolution,
  gvpVideoResolutionOptions,
  GVP_RETAINED_RESOLUTION_OPTIONS,
  VIDEO_RESOLUTION_OPTIONS,
  VIDEO_FPS_OPTIONS,
  isMenuRowWithheld,
} from "@/components/editor/config-panels/model-options"
import { useAnalysisAccess } from "@/hooks/use-analysis-access"
import { rememberAnalysisMode } from "@/lib/analysis-mode"
import { availableReasoningEfforts, defaultReasoningEffort, DESCRIBE_TO_PICKER_MODELS, LLM_FEATURE_DEFAULTS, LLM_MODELS, type LlmFeature, type LlmModelDef, orderedLlmModels, VIDEO_ANALYSIS_TIER_ORDER, VIDEO_ANALYSIS_TIER_LABELS, DEFAULT_VIDEO_ANALYSIS_TIER } from "@nodaro/shared/llm-models"
import {
  isSeedanceVideoEditProvider,
  videoDurationCappedAt,
  videoToVideoProviderOf,
  DEFAULT_VIDEO_TO_VIDEO_PROVIDER,
  DEFAULT_TTS_PROVIDER,
  DEFAULT_DIALOGUE_PROVIDER,
  getDialogueCapabilities,
  VOICE_CHANGER_MODELS,
  DEFAULT_VOICE_CHANGER_MODEL,
  SUNO_SEPARATE_TYPES,
  TOPAZ_VIDEO_DEFAULT_RESOLUTION,
  TOPAZ_VIDEO_RESOLUTIONS,
  lipSyncModelSwitchPatch,
  NODARO_VIDEO_UPSCALE_PROVIDER,
  RETIRED_LIP_SYNC_PROVIDERS,
  videoTakesHdr,
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_DUBBING_LANGUAGES,
  SEED_AUDIO_SEPARATION_ID,
  defaultVideoAspectRatio,
} from "@nodaro/shared/models"
import {
  EXTEND_VIDEO_DEFAULT_PROVIDER,
  generateVideoQuoteLane,
  nodaroVideoUpscaleModeTierOf,
  nodeReferenceRun,
  offersVideoLength,
  offersVideoSize,
  videoEditRunSize,
  videoRunLength,
  videoSizeChoice,
  videoSizeShown,
  type VideoRunStart,
} from "@nodaro/render-rules"
import { videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { countFrameEdges, countRefModalityEdges } from "@nodaro/shared/workflow"
import { TOPAZ_VIDEO_RESOLUTION_LABELS, VIDEO_UPSCALE_RESOLUTION_LABELS } from "@/lib/topaz-video-labels"
import { isTopazVideoUpscaleProvider, nodaroTransparentRunsHere, nodaroVideoUpscaleShownMode } from "@/lib/video-utility-estimate"
import { upscaleFactorSnapPatch } from "@/lib/upscale-factor-snap"
import { videoUpscaleProviderSwitchPatch } from "@/lib/video-upscale-provider-switch"
import { SUNO_SEPARATE_TYPE_LABEL_KEYS } from "@/lib/suno-separate-labels"
import {
  imageResolutionFor8K,
  isSeedanceDraftCapable,
  SEEDANCE_DRAFT_FINALIZE_PROVIDER,
  SEEDANCE_DRAFT_RESOLUTION,
  IMAGE_MODEL_ROLE_DEFAULTS,
  videoUpscaleResolutionsFor,
  normalizeVideoUpscaleResolution,
  getModel,
  videoAspectRatioThatRenders,
  pictureOnlyAspectRatioAt,
  isAutoVideoDuration,
} from "@nodaro/shared/model-catalog"
import { uiResolutionFill } from "@nodaro/shared/video"
import { wiredVideoSendsPicture } from "@/lib/video-start-frame-only"
import { seedanceClipKeptInGraph, type SeedanceClipKept } from "@/lib/seedance-task-type"
import { hdrResolutionOptions, staleVideoHdrPatch, videoHdrSnap } from "@/lib/generate-video-provider-snap"
import { SHEET_TYPES, SHEET_SKINS, type SheetType, type SheetSkin } from "@nodaro/shared/entities"
import { SCENE3D_LIMITS } from "@nodaro/shared/scene3d"
import { VIDEO_OVERLAY_OUTPUT_ASPECTS } from "@nodaro/shared/video"
import { EFFORT_LABELS } from "@/components/editor/config-panels/reasoning-effort-select"
import { ALL_LANGUAGES } from "@/lib/audio-tags"
import { ttsModelSwitchPatch, type TtsSwitchFields } from "@/lib/tts-model-switch"
import { dialogueModelSwitchPatch, type DialogueSwitchFields } from "@/lib/dialogue-model-switch"
import {
  VIDEO_DEPTH_MODEL_SIZES,
  VIDEO_DEPTH_RESOLUTIONS,
  resolveVideoDepthProvider,
  videoDepthColormaps,
  videoDepthLevers,
  VIDEO_MASK_LIMITS,
  MASK_COMPOSITE_AUDIO_SOURCES,
  MASK_COMPOSITE_BACKGROUND_FITS,
  MASK_COMPOSITE_DEFAULTS,
  maskCompositeFillOf,
  maskCompositeUsesForeground
} from "@nodaro/shared/media"
import { MASK_COMPOSITE_AUDIO_LABEL_KEYS, MASK_COMPOSITE_FIT_LABEL_KEYS } from "@/components/editor/config-panels/mask-composite-config"
import { EXTEND_VIDEO_ROW_LOCK, cachedFreeVideoLimits, lockedVideoDuration, lockedVideoModel, lockedVideoResolution, type FreeVideoLimits } from "@/lib/free-video-locks"
import { HIDDEN_ROUTE_ROW, klingPreviewLeversOffered, klingPreviewPictureWires, offeredRouteOptions, routeDraftLeverOffered, routeSettingOfField, seedanceDraftFinish4kLeftOutForLength, seedanceDraftFinishRowLock, seedanceFinishDraftOf, type SeedanceDraftFinishTexts, type SeedanceFinishDraft } from "@/lib/route-choice-options"

/**
 * Data-driven quick-config controls for {@link NodeQuickStrip}. Each AI node
 * type maps to the inline dropdown(s) shown between the Prompt button and Run
 * (the "configurations" middle of the strip). Options reuse the SAME lists the
 * full config panels use (`model-options.ts`), so they can't drift.
 */
export interface QuickConfigOption {
  readonly value: string
  readonly label: string
  /** Optional one-line explanation shown UNDER the label in the dropdown menu
   *  (not in the compact trigger). Use when the labels alone are ambiguous —
   *  e.g. SwitchX alpha modes (auto/fill/select/custom). */
  readonly description?: string
  /** Greyed rather than removed (Speaker View's Crossfade when no speaker change
   *  crosses a clock jump): the row stays in the menu and reachable by keyboard
   *  (`aria-disabled`, not the hard `disabled` that skips it), shows `reason` on
   *  hover and as visible text, and never writes its value. A stored value that
   *  is only greyed is NOT snapped away. Give it a `reason`. */
  readonly disabled?: boolean
  /** Why it is greyed, already localized. */
  readonly reason?: string
}

/** What an options function may read besides the node's own data (SV10):
 *  the graph it sits in. Additive — existing options functions ignore it. */
export interface QuickConfigContext {
  readonly nodeId: string
  readonly nodes: ReadonlyArray<WorkflowNode>
  readonly edges: ReadonlyArray<WorkflowEdge>
  /** The nodes the run makes, where the control's surface starts a whole run (a published app's page); absent for the node's own Run, which makes no picture first. */
  readonly rerunIds?: ReadonlySet<string>
}

/**
 * A strip control as a node type's registry hands it out (`getQuickConfigs`):
 * stamped with that node type, so a control that lists models judges each row
 * as the model it makes THIS node run.
 */
export type NodeQuickConfigControl = QuickConfigControl & { readonly nodeType: string }

export interface QuickConfigControl {
  /** Node data field this dropdown writes. */
  readonly field: string
  readonly ariaLabel: string
  readonly icon?: LucideIcon
  /** Dropdown options. Pass a function to make the list provider-aware (it
   *  receives the node's `data`); return `[]` when the current provider has no
   *  such lever — {@link QuickConfigSelect} then HIDES the control and clears
   *  any stale value, so a provider switch can't leave an out-of-range value
   *  that the route's Zod enum would reject (the recurring provider-sync trap).
   *  The valid set must come from the SAME source the config panel uses
   *  (model-options.ts) so the two can't drift. */
  readonly options:
    | ReadonlyArray<QuickConfigOption>
    | ((data: Record<string, unknown>, ctx?: QuickConfigContext) => ReadonlyArray<QuickConfigOption>)
  /** The option list reads the GRAPH around the node (SV10: Speaker View's valid
   *  layouts depend on the edit wired into it). Set it so the strip hands the
   *  options function a {@link QuickConfigContext}; without it the strip does
   *  not subscribe to the graph at all. */
  readonly needsGraph?: boolean
  /** The option list and the value shown read the wires INTO the node where
   *  the strip can see them (the editor): Seedance 2.6 renders "Adaptive" only
   *  from a wired picture (decided 2026-12-21). Unlike `needsGraph` the control
   *  stays exposable: an app card, which has no graph, hands the functions no
   *  {@link QuickConfigContext}, and they treat the wiring as not known. A
   *  function of the node's data reads them only where it says so (Video
   *  Upscale: Seedance 2.5 HD's sizes alone), so every other node's strip
   *  stays off the graph and is not recomputed on each node drag. */
  readonly readsWires?: boolean | ((data: Record<string, unknown>) => boolean)
  /** The option list and the value shown read what the node's run STARTS FROM
   *  (a picture or its text): Hailuo 02 Standard renders 512P from a picture
   *  only. Read in the editor's strips and on a published app's page, whose run
   *  is known (`QuickConfigContext.rerunIds`), and in a component's settings
   *  (`componentRunGraphOf`). Until the component's published version is read
   *  the functions get no context and list what either run renders. */
  readonly readsRunStart?: boolean
  /** A line shown under the menu's rows (not in the trigger), already
   *  localized: why a row the node could expect is left out (Seedance 2.5 HD's
   *  4K for a draft too long for it). Undefined: no line. */
  readonly menuNote?: (data: Record<string, unknown>, ctx?: QuickConfigContext) => string | undefined
  /** The value the control shows, and judges stale, for the one the node holds
   *  (or an unset one, as ""), where the run makes another of it: Seedance
   *  2.6's "Adaptive" with no picture wired is made, and shown, at 16:9. One the
   *  wires alone make another is never written: the node keeps what it holds, so
   *  wiring a picture brings it back. One the run makes another however the node
   *  is wired (a size of another model) moves to that value where the menu does
   *  not list it. Returns the value as given where the run makes it as held. */
  readonly shown?: (value: string, data: Record<string, unknown>, ctx?: QuickConfigContext) => string
  /** Why the run itself fixes this setting right now (a Seedance edit keeps
   *  its clip's shape and length), already localized; undefined while it does
   *  not. The control then shows the value the run takes (`shown`), fixed,
   *  with the reason on hover. Never written: the node keeps what it holds. */
  readonly fixedReason?: (data: Record<string, unknown>, ctx?: QuickConfigContext) => string | undefined
  /** Values a stored node may carry that the menu no longer OFFERS: a retired
   *  LLM model, which still runs (on the model that answers it) unless nothing
   *  serves it any more, or a model retired from Lip Sync; a run of one that is
   *  not served is refused by the server with its own sentence. Never snapped away (the person
   *  picks what replaces it), labelled on the trigger, accepted on an app run
   *  (to be run, or refused with that sentence), and never listed. Static on
   *  purpose, so a static `options` list stays one an app publisher can
   *  restrict. */
  readonly retainedOptions?: ReadonlyArray<QuickConfigOption>
  /** Which option a stale stored value snaps to. Default: the first option. A
   *  control whose valid set has a better answer than "first" (Speaker View's
   *  layout twin: side by side → stacked) names it here. Must return one of the
   *  options' values, or `undefined` for a value the run renders though the menu
   *  has no row for it (Kling 3.0 set to 4K): that one is kept. */
  readonly snap?: (value: string, data: Record<string, unknown>, ctx?: QuickConfigContext) => string | undefined
  /** A stored value the menu offers (or an unset one) beside OTHER settings of
   *  the node it makes stale (HDR on at a size HDR does not render): the patch
   *  the fail-safe writes for it, or undefined when it holds. Never consulted
   *  for a value the menu does not offer (that one snaps); the person can still
   *  pick any option again (its `write` then does what a choice does). */
  readonly staleFix?: (value: string, data: Record<string, unknown>) => Record<string, unknown> | undefined
  /** Write the chosen value as a number (option values are strings). */
  readonly numeric?: boolean
  /** Additional node-data fields to set to `undefined` whenever this control's
   *  value changes. Use when selecting a new value must invalidate a sibling
   *  field (e.g. provider change on generate-image must clear `providers` so the
   *  multi-provider array doesn't override the new single choice). */
  readonly additionalClear?: readonly string[]
  /** When `true`, returning `[]` from {@link options} HIDES the control WITHOUT
   *  clearing the stored value. Use for fields whose value is preserved across
   *  modes and re-applied when the lever returns (e.g. ai-avatar `engine`: hidden
   *  in image-source mode but the data type still requires it, and billing pins
   *  to a neutral rate regardless). Default behaviour (flag absent) clears the
   *  field on hide — the provider-sync trap fix for enum fields like
   *  v2v-resolution. A function decides per node: a hide that is a mode keeps
   *  the value, a hide because the model has no such lever clears it
   *  (generate-image's size: kept while the node writes a GIF). */
  readonly preserveOnHide?: boolean | ((data: Record<string, unknown>) => boolean)
  /** Write the chosen value as a boolean (`"true"`/`"false"` option values). For
   *  boolean node-data fields surfaced as a 2-option dropdown (suno `instrumental`).
   *  Mutually exclusive with `numeric`. */
  readonly boolean?: boolean
  /** When the chosen option value equals this string, write `undefined` instead —
   *  the sentinel "no value" choice (suno Vocal "auto" → undefined, since the API
   *  only accepts male/female). Make the sentinel the FIRST option so an unset
   *  field falls back to its label. */
  readonly sentinelUndefined?: string
  /** Displayed (and treated as selected) when the field is UNSET — for fields
   *  whose runtime default is a specific option that is NOT the list's first
   *  entry (gvp aspectRatio: the backend defaults to "adaptive", which sits
   *  LAST in the shared aspect list; without this the trigger showed "16:9"
   *  while runs were actually adaptive). Must be one of the options' values. */
  readonly defaultValue?: string
  /** `defaultValue` when it depends on the node (a model's own default quality). */
  readonly defaultFor?: (data: Record<string, unknown>) => string | undefined
  /** Numeric free-entry range: appends a "Custom…" item that opens a popover
   *  with a slider + number input (the same pair the config panels use), so
   *  ANY in-range value is one tap away — not just the preset list. In-range
   *  values are also exempt from the stale-value snap and render on the
   *  trigger as `${value}${unit}`. Implies `numeric`. */
  readonly customRange?: { readonly min: number; readonly max: number; readonly step?: number; readonly unit?: string }
  /** Derive the dropdown's current value from the node data instead of reading
   *  `data[field]` — for a control that PROJECTS several fields into one choice
   *  (image-collage "Badges": `numbered` + `badgePosition` → none/top-left/top-right).
   *  Must return one of the option values. Pairs with {@link write}. */
  readonly read?: (data: Record<string, unknown>) => string
  /** Build the whole node-data patch for a chosen value instead of writing
   *  `data[field]`; the fail-safe snap uses it too, so a projected control can
   *  never write its virtual `field` into the data. Pairs with {@link read}.
   *  `data` is the node's current data when the USER made the choice, and absent
   *  for the fail-safe snap (an effect must not clean up what it did not ask
   *  about) — a `write` that reads it must work without. */
  readonly write?: (value: string, data?: Record<string, unknown>) => Record<string, unknown>
  /** `false` keeps this control out of a published app. By default every
   *  control is also a field the publisher can expose on the app's input form
   *  (`presentation/exposable-fields.ts` derives it, with this same option list,
   *  write and snap). Opt out a control a stranger running the app must not set,
   *  or one the app cannot render, and say why:
   *   - a cost multiplier (`repeatCount`: a run's price ×N);
   *   - a VIRTUAL `field` that is not a node-data key (a `read`/`write`
   *     projection over other fields, e.g. collage `badges`);
   *   - a `needsGraph` control (the app card has no graph to read).
   *  A guard test holds the last two. */
  readonly exposable?: false
  /** An LLM model control: each model's estimated price beside it, while
   *  metered pricing is on (D7) — none under the tier-pricing rollback. The
   *  node's metered feature is read from its type (`llmNodeFeature`). */
  readonly llmModelPrices?: true
}

/** The strip's current value for a control — the projection when it has one,
 *  else the raw field (stringified; "" when unset). */
export function readQuickConfigValue(control: QuickConfigControl, data: Record<string, unknown>): string {
  if (control.read) return control.read(data)
  const v = data[control.field]
  return v != null ? String(v) : ""
}

/** The node-data fields that hold a MODEL id: a generation provider, an LLM
 *  model, a Suno / voice model. A control over one of them lists models. */
export const MODEL_ID_FIELDS: ReadonlySet<string> = new Set(["provider", "llmModel", "model"])

/** A control whose options are models — the ones a deployment may not offer
 *  (lib/surface-availability.ts: the profile, the admin override, the admin's
 *  model switch — the LLM models page included). Their menus hide what the
 *  backend refuses. */
function listsModels(control: QuickConfigControl): boolean {
  return MODEL_ID_FIELDS.has(control.field)
}

/** Every option the control declares for this node, offered or not. */
export function allQuickConfigOptions(
  control: QuickConfigControl,
  data: Record<string, unknown>,
  ctx?: QuickConfigContext,
): ReadonlyArray<QuickConfigOption> {
  return typeof control.options === "function" ? control.options(data, ctx) : control.options
}

/** Resolve a control's options against the node's current data — minus the
 *  models this deployment does not offer (the config panels' `withoutDeniedModels`,
 *  applied here once for every strip and app card), each row judged as the
 *  model it makes the control's node run (`isMenuRowWithheld`): Generate
 *  Music's `minimax` engine is never the MiniMax video model. A component that
 *  renders these must subscribe with `useSurfaceAvailability()`: the set
 *  arrives after the first paint. */
export function resolveQuickConfigOptions(
  control: NodeQuickConfigControl,
  data: Record<string, unknown>,
  ctx?: QuickConfigContext,
): ReadonlyArray<QuickConfigOption> {
  const all = allQuickConfigOptions(control, data, ctx)
  if (!listsModels(control)) return withoutHiddenRouteChoices(control, data, all)
  // Each row judged as the model it makes this node run (an engine name is no model that shares its id).
  const menu = { nodeType: control.nodeType, field: control.field, data }
  return all.filter((o) => !isMenuRowWithheld(menu, o.value))
}

/**
 * A setting's options without the choices the node's model is not offered
 * right now (lib/route-choice-options.ts): left out, except the value the node
 * holds, which stays greyed with the reason — so the fail-safe snap finds it
 * listed and never moves it (the server refuses its run and names it). Every
 * strip and every published app's field reads its options here. The options
 * themselves where nothing is hidden.
 */
function withoutHiddenRouteChoices(
  control: NodeQuickConfigControl,
  data: Record<string, unknown>,
  options: ReadonlyArray<QuickConfigOption>,
): ReadonlyArray<QuickConfigOption> {
  const setting = routeSettingOfField(control.field)
  if (!setting) return options
  const offered = offeredRouteOptions(control.nodeType, data, setting, options, readQuickConfigValue(control, data))
  if (offered === options) return options
  return offered.map(({ routeHidden, ...o }) => (routeHidden ? { ...o, disabled: true, reason: tx("routeChoice.unavailable") } : o))
}
const resolveOptions = resolveQuickConfigOptions

/** Coerce a dropdown's chosen string value to the node-data value, honoring the
 *  control's `sentinelUndefined` / `boolean` / `numeric` flags. Single source for
 *  BOTH the change-write and the fail-safe snap so they can't diverge. */
export function coerceQuickConfigValue(control: QuickConfigControl, v: string): unknown {
  if (control.sentinelUndefined !== undefined && v === control.sentinelUndefined) return undefined
  if (control.boolean) return v === "true"
  if (control.numeric) return Number(v)
  return v
}

/** Whether `v` is a numeric value inside the control's `customRange` (any
 *  such value is valid, listed or not). False for a control without one. */
export function isInQuickConfigRange(control: QuickConfigControl, v: string): boolean {
  const range = control.customRange
  if (!range) return false
  const n = Number(v)
  return Number.isFinite(n) && n >= range.min && n <= range.max
}

/** The node-data patch a USER's choice of `v` writes: the control's projection
 *  (given the node's data) or its coerced field, plus `additionalClear`, and
 *  the retired value the node was saved on in that field forgotten (a pick
 *  ends the note under the model, `withPickedChoice`). The strip and a
 *  published app's card both write through this. */
export function quickConfigChoicePatch(
  control: QuickConfigControl,
  v: string,
  data?: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = control.write
    ? control.write(v, data)
    : { [control.field]: coerceQuickConfigValue(control, v) }
  if (control.additionalClear) {
    for (const f of control.additionalClear) patch[f] = undefined
  }
  return withPickedChoice(data, control.field, patch)
}

/** The option for a stored value the control keeps without offering it
 *  ({@link QuickConfigControl.retainedOptions}), else undefined. */
export function quickConfigRetainedOption(control: QuickConfigControl, v: string): QuickConfigOption | undefined {
  return control.retainedOptions?.find((o) => o.value === v)
}

/** The fail-safe for a stale value (mirrors the config panels' provider-change
 *  snap): `undefined` when there is nothing to do — the value is unset, valid
 *  (unless its control's `staleFix` finds it stale beside the node's other
 *  settings, which writes that patch), or an in-range custom numeric — else
 *  the patch that snaps it to a valid
 *  option (`snap`'s pick, else the first), or clears it when the current
 *  provider has no such lever (kept when `preserveOnHide`). Unlike a user's
 *  choice it calls `write` WITHOUT data and clears nothing else: an effect must
 *  not clean up what it did not ask about. */
export function quickConfigSnapPatch(
  control: QuickConfigControl,
  value: string,
  options: ReadonlyArray<QuickConfigOption>,
  data: Record<string, unknown>,
  ctx?: QuickConfigContext,
): Record<string, unknown> | undefined {
  // An unset value has nothing to snap; a stale sibling (HDR at the size the node renders) still gets its fix.
  if (value === "" || value == null) return control.staleFix?.("", data)
  // A model the deployment HIDES is not stale: the node keeps it (labelled on
  // the trigger, refused at run with its own message) — never silently moved
  // to the first listed model, nor cleared when the hidden one was the only
  // option, because an admin switched it off. Before the empty-list branch on
  // purpose: a one-model list whose model is hidden is empty.
  if (listsModels(control) && allQuickConfigOptions(control, data, ctx).some((o) => o.value === value)) return undefined
  if (options.length === 0) {
    const preserve = typeof control.preserveOnHide === "function" ? control.preserveOnHide(data) : control.preserveOnHide === true
    return preserve ? undefined : { [control.field]: undefined }
  }
  if (options.some((o) => o.value === value) || isInQuickConfigRange(control, value)) return control.staleFix?.(value, data)
  // A value the run makes as another the menu offers (`shown`): kept where the
  // wires alone make it another, or while the run fixes the setting; else moved
  // to the one the run makes of it.
  const made = control.shown?.(value, data, ctx)
  if (made !== undefined && options.some((o) => o.value === made)) {
    const kept = control.fixedReason?.(data, ctx) !== undefined || control.shown?.(value, data) === value
    return kept ? undefined : quickConfigSnapWrite(control, made)
  }
  if (quickConfigRetainedOption(control, value)) return undefined
  const snapped = control.snap?.(value, data, ctx)
  if (control.snap && snapped === undefined) return undefined
  // A fail-safe writes an OPEN option: the first that is not greyed (the
  // free-credit video limits), else the first.
  const next = snapped !== undefined && options.some((o) => o.value === snapped) ? snapped : (options.find((o) => !o.disabled) ?? options[0]!).value
  return quickConfigSnapWrite(control, next)
}

/** What a fail-safe move onto option `next` writes: the projection WITHOUT the
 *  node's data, or the coerced field — never `additionalClear`. */
export function quickConfigSnapWrite(control: QuickConfigControl, next: string): Record<string, unknown> {
  return control.write ? control.write(next) : { [control.field]: coerceQuickConfigValue(control, next) }
}

/** The value option `v` puts in the control's OWN field — what the node's data
 *  (and a run's inputs) carry for it: the projection's value for that field, or
 *  the coerced option. `undefined` means the option leaves the field unset (a
 *  sentinel, Draft's "full", Video Overlay's "source"). */
export function quickConfigOptionValue(control: QuickConfigControl, v: string): unknown {
  return control.write ? control.write(v)[control.field] : coerceQuickConfigValue(control, v)
}

/** A Generate Video node's ratio and length while its run's Edit or Extend
 *  holds (`seedanceClipKept`), read from the graph the strip sees; undefined
 *  without one (an app card: the wiring is not known). */
const generateVideoClipKept = (data: Record<string, unknown>, ctx: QuickConfigContext | undefined): SeedanceClipKept | undefined =>
  ctx
    ? seedanceClipKeptInGraph({ nodeId: ctx.nodeId, provider: typeof data.provider === "string" ? data.provider : "seedance-2-fast", data, nodes: ctx.nodes, edges: ctx.edges })
    : undefined

/** Why such a run fixes the setting: the config panel's own note. */
const clipKeptReason = (kept: SeedanceClipKept | undefined): string | undefined =>
  kept ? tx(kept.taskType === "edit" ? "vidcfg.seedanceTaskTypeEditLocked" : "vidcfg.seedanceTaskTypeExtendLocked") : undefined

/** The model a Generate Video node runs: the default one for a node that stores none. */
const generateVideoProviderOf = (data: Record<string, unknown>): string => (typeof data.provider === "string" && data.provider) || "seedance-2-fast"

/** What a Generate Video node's run starts from, where the control sees its graph; undefined without one (a component's card). */
const generateVideoStartOf = (ctx: QuickConfigContext | undefined): VideoRunStart | undefined =>
  ctx ? videoRunStart(ctx.nodeId, ctx.nodes, ctx.edges, ctx.rerunIds) : undefined

/** What the size and the length of a Generate Video run are read from. Named one by one: a component publishes with a setting the fields its control reads. */
const generateVideoRunSettings = (data: Record<string, unknown>) =>
  ({ resolution: data.resolution, duration: data.duration, fps: data.fps, draft: data.draft, mode: data.mode, kling3Mode: data.kling3Mode })

/** The size a Generate Video run renders for the size it holds, by the run's own rule. A control reads an empty text
 *  as nothing chosen; the run reads it as stored, a size the model does not list, so the rule is given what is stored. */
const generateVideoSizeShown = (value: string, data: Record<string, unknown>, ctx: QuickConfigContext | undefined): string | undefined =>
  videoSizeShown(generateVideoProviderOf(data), generateVideoStartOf(ctx), { ...generateVideoRunSettings(data), resolution: value || data.resolution })

/**
 * Greys the options the free-credit video limits would refuse (the account
 * never paid), with the reason — never removes them, never snaps a stored
 * value. Reads the limits from the cached balance; null = no locks.
 */
const withFreeVideoLocks = (
  options: readonly QuickConfigOption[],
  lockOf: (value: string, limits: FreeVideoLimits) => string | null,
): QuickConfigOption[] => {
  const limits = cachedFreeVideoLimits()
  if (!limits) return [...options]
  return options.map((o) => {
    const reason = lockOf(o.value, limits)
    return reason ? { ...o, disabled: true, reason } : o
  })
}

const toOptions = (
  list: ReadonlyArray<{ readonly value: string | number; readonly label: string }>,
): QuickConfigOption[] => list.map((o) => ({ value: String(o.value), label: o.label }))

/** A provider/model dropdown writing `data.provider`. `runsAs` is the model a
 *  node with NO stored provider actually runs on (its executor's fallback); pass
 *  it whenever that is not the list's first entry, or the strip shows one model
 *  while the node runs, prices and offers the levers of another (a fresh Video
 *  to Video node read "Seedance 2.5 Edit" while it ran Wan, so its Draft lever
 *  never appeared). */
const providerControl = (
  list: ReadonlyArray<{ readonly value: string | number; readonly label: string }>,
  runsAs?: string,
): QuickConfigControl => ({
  field: "provider",
  ariaLabel: tx("field.model"),
  icon: Sparkles,
  options: toOptions(list),
  ...(runsAs !== undefined ? { defaultValue: runsAs } : {}),
})

/** Lip Sync model dropdown. The user's choice also clears the levers the new
 *  model does not take (OmniHuman 2.0: a resolution, fast mode or seed left
 *  from 1.5) — the shared table the config panel's dropdown and fail-safe
 *  effect clear by (`lipSyncLeverClearPatch`). The fail-safe snap calls
 *  `write` without data and so writes the provider alone. */
const lipSyncProviderControl = (): QuickConfigControl => ({
  ...providerControl(LIP_SYNC_MODELS, "kling-avatar"),
  write: (value, data) => ({ provider: value, ...lipSyncModelSwitchPatch(value, data ?? {}) }),
})

/** Upscale Image model dropdown. Switching to a model that does not take the
 *  stored factor also writes what the run would render there
 *  (`upscaleFactorSnapPatch`, what the config panel's dropdown and fail-safe
 *  write): a Nodaro Image Upscale 8x moved to Topaz snaps to 2, and one moved
 *  to Recraft drops the 8 (only the house model takes it); any other factor
 *  stands. The fail-safe snap calls `write` without data and so writes the
 *  provider alone. */
const upscaleImageProviderControl = (): QuickConfigControl => ({
  ...providerControl(UPSCALE_IMAGE_MODELS),
  write: (value, data) => ({ provider: value, ...(data ? upscaleFactorSnapPatch(value, data) : undefined) }),
})

/** An image model dropdown on a node that writes a file format (Generate Image,
 *  Modify Image). The user's choice also writes the config panel's format
 *  fail-safe for the new model (`imageFormatFailSafe`, Provider Enum Sync 12b):
 *  a format it does not write is cleared, a GIF's / an SVG's levers move into
 *  its range, a transparent background becomes auto with a format that cannot
 *  keep it. A format the new model also writes is kept, as the panel keeps it
 *  (decided 2026-12-19). The fail-safe snap calls `write` without data and so
 *  writes the provider alone. */
const imageFormatProviderControl = (
  list: ReadonlyArray<{ readonly value: string | number; readonly label: string }>,
  runsAs?: string,
): QuickConfigControl => ({
  ...providerControl(list, runsAs),
  write: (value, data) => ({ provider: value, ...(data ? imageFormatFailSafe(value, data as ImageFormatNodeLevers) : undefined) }),
})

/** Text-to-speech model dropdown. The user's choice also clears the voice
 *  settings the new model does not honour, a language it is not offered in and
 *  a style direction it does not take, and moves the voice onto one it speaks —
 *  exactly what the config panel's dropdown does (`ttsModelSwitchPatch`), so the
 *  two surfaces cannot disagree. The fail-safe snap calls `write` without data
 *  and so writes the provider alone (with no data, the patch would read an empty
 *  node and snap a voice it never had). */
const ttsProviderControl = (): QuickConfigControl => ({
  field: "provider",
  ariaLabel: tx("field.model"),
  icon: Sparkles,
  options: toOptions(TTS_MODELS),
  // A node with no stored model runs on the default speech model — show that, not
  // whichever model happens to be listed first.
  defaultValue: DEFAULT_TTS_PROVIDER,
  write: (value, data) => ({ provider: value, ...(data ? ttsModelSwitchPatch(value, data as TtsSwitchFields) : undefined) }),
})

/** Suno model dropdown (writes `data.model`), shared by all Suno nodes that
 *  carry a `model: SunoModel`. */
const sunoModelControl = (): QuickConfigControl => ({
  field: "model",
  ariaLabel: tx("field.model"),
  icon: Sparkles,
  options: toOptions(SUNO_MODELS),
})

/** Suno Instrumental toggle as a 2-option dropdown (writes boolean `data.instrumental`).
 *  Undefined reads as "With vocals" — executor treats `instrumental ?? false`. */
const sunoInstrumentalControl = (): QuickConfigControl => ({
  field: "instrumental",
  ariaLabel: tx("audiocfg.instrumentalToggle"),
  icon: Music2,
  boolean: true,
  options: [
    { value: "false", label: tx("node.withVocals") },
    { value: "true", label: tx("node.instrumentalNoVocals") },
  ],
})

/** Suno Vocal gender (writes `data.vocalGender`); "Auto" → undefined (API accepts
 *  only male/female). Hidden when instrumental is on (no vocals to gender),
 *  preserving the stored value. Auto first so an unset field shows "Auto". */
const sunoVocalControl = (): QuickConfigControl => ({
  field: "vocalGender",
  ariaLabel: tx("audiocfg.vocal"),
  icon: Mic,
  sentinelUndefined: "auto",
  preserveOnHide: true,
  options: (data) =>
    data.instrumental
      ? []
      : [
          { value: "auto", label: tx("common.auto") },
          { value: "male", label: tx("audiocfg.male") },
          { value: "female", label: tx("audiocfg.female") },
        ],
})

/** LLM model dropdown (writes `data.llmModel`), shared by the LLM-backed nodes.
 *  Vendor-clustered + tier-ordered via the shared ordering (the strip's compact
 *  Select can't render group headers, but the clustering still scans). */
/** Models retired from Lip Sync: a saved node keeps one (its run is refused), the strip never offers it. */
const RETIRED_LIP_SYNC_OPTIONS: ReadonlyArray<QuickConfigOption> = Object.entries(RETIRED_LIP_SYNC_PROVIDERS).map(([value, label]) => ({ value, label }))

/** Retired LLM models: a saved node keeps one, the strip never offers it. It runs on the model that
 *  answers it, or, for one nothing serves any more, is refused with its own sentence: its label says so. */
const retiredLlmOptions = (models: readonly LlmModelDef[]): ReadonlyArray<QuickConfigOption> =>
  models.filter((m) => m.retired).map((m) => ({ value: m.id, label: llmModelShownName(m) }))

const llmModelControl = (): QuickConfigControl => ({
  field: "llmModel",
  ariaLabel: tx("field.model"),
  icon: Sparkles,
  options: orderedLlmModels().map((m) => ({ value: m.id, label: m.displayName })),
  retainedOptions: retiredLlmOptions(LLM_MODELS),
  llmModelPrices: true,
  // Clearing `advancedMode` on ANY model switch is deliberately blunt: the
  // registry's additionalClear is unconditional, so a Gemini→Gemini switch also
  // turns Advanced off and the user has to re-enable it. That is a visible,
  // recoverable annoyance. The alternative — leaving the flag set — strands the
  // node on a model with no direct lane, where the badge still looks right and
  // an orchestrated run fails with `advanced_mode_unsupported` and no visible
  // cause. Prefer the annoyance.
  additionalClear: ["advancedMode"],
})

/** Effort dropdown for reasoning-capable models (writes `data.reasoningEffort`).
 *  Provider-aware: options are derived from the CURRENTLY selected `llmModel`'s
 *  effort levels ON THE ACTIVE LANE — empty on non-reasoning models, so
 *  {@link QuickConfigSelect} self-hides the control. Its generic fail-safe
 *  `useEffect` (same mechanism every provider-aware control here relies on)
 *  snaps or clears a stale stored effort whenever the model switch changes
 *  this list — no bespoke onChange wiring needed.
 *
 *  `feature` is for a node whose run has a DEFAULT effort
 *  (`defaultReasoningEffort` — describe-to-picker's Opus 5.5 at high). The
 *  node stores neither its default model nor that effort, so without it the
 *  strip would hide the control on an untouched node and read Auto for a run
 *  that goes out at high. With it, an unset model reads as the feature's
 *  default model and an unset effort as the effort the run will use. On that
 *  model Auto is not offered (decided 2026-10-09): an omitted effort IS the
 *  default there, so Auto would be a second name for it, and a stale stored
 *  effort snaps to the default, as it did when it snapped to Auto. Nodes
 *  without a default effort pass no feature and keep the control as it was. */
const reasoningEffortControl = (feature?: LlmFeature): QuickConfigControl => {
  const modelOf = (data: Record<string, unknown>): string => {
    const stored = typeof data.llmModel === "string" ? data.llmModel : ""
    return stored || (feature ? LLM_FEATURE_DEFAULTS[feature] : "")
  }
  /** The effort an omitted one runs at on this node's model, if it has one. */
  const defaultFor = (data: Record<string, unknown>) => (feature ? defaultReasoningEffort(feature, modelOf(data)) : undefined)
  return {
    field: "reasoningEffort",
    ariaLabel: tx("node.effort"),
    icon: Gauge,
    sentinelUndefined: "auto",
    options: (data) => {
      // Lane-aware: Advanced mode runs the model on the vendor API, which
      // accepts a wider ladder than the aggregator. Reading the raw
      // `reasoningEfforts` here would hide levels the node can actually use
      // — and on gemini-3-flash would hide the control entirely.
      const levels = availableReasoningEfforts(modelOf(data), data.advancedMode === true)
      if (levels.length === 0) return []
      return [
        ...(defaultFor(data) === undefined ? [{ value: "auto", label: tx("common.auto") }] : []),
        ...levels.map((level) => ({ value: level, label: EFFORT_LABELS(llmPricingMode())[level] })),
      ]
    },
    ...(feature && {
      read: (data: Record<string, unknown>) =>
        typeof data.reasoningEffort === "string" ? data.reasoningEffort : (defaultFor(data) ?? ""),
      snap: (_value: string, data: Record<string, unknown>) => defaultFor(data) ?? "auto",
    }),
  }
}

/** Vision LLM model dropdown (writes `data.llmModel`). The describe-to-picker
 *  analyzer forces a schema over an image, so the strip offers exactly the
 *  vision models that can return guaranteed structured output and that the
 *  node offers — the shared {@link DESCRIBE_TO_PICKER_MODELS} list the route
 *  gate also enforces, so the picker and the gate can't drift. A stored model
 *  outside it (Claude Fable 5, withheld 2026-10-20) is snapped by the generic
 *  fail-safe to the first option — the default, see `snap` below. */
const visionModelControl = (): QuickConfigControl => ({
  field: "llmModel",
  ariaLabel: tx("field.model"),
  icon: Sparkles,
  options: orderedLlmModels(DESCRIBE_TO_PICKER_MODELS).map((m) => ({ value: m.id, label: m.displayName })),
  retainedOptions: retiredLlmOptions(DESCRIBE_TO_PICKER_MODELS),
  llmModelPrices: true,
  // A node with no stored model runs on the analyzer's default model — show
  // that, not whichever vision model happens to be listed first.
  defaultValue: LLM_FEATURE_DEFAULTS["describe-to-picker"],
  // A stale model the node no longer offers snaps to the analyzer's default,
  // the model the run would use anyway — not to the first listed vendor's —
  // and choosing or snapping to the default leaves the field UNSET: the
  // default is never stored (DescribeToPickerData), so a later default move
  // reaches the node, exactly as the config panel's clear does.
  snap: () => LLM_FEATURE_DEFAULTS["describe-to-picker"],
  write: (v) => ({ llmModel: v === LLM_FEATURE_DEFAULTS["describe-to-picker"] ? undefined : v }),
  // Same rationale as llmModelControl: a stranded advancedMode fails an
  // orchestrated run invisibly, so clear it on any model switch.
  additionalClear: ["advancedMode"],
})

// NOTE: the lists below mirror INLINE `<SelectItem>`s in the referenced config
// panels (not yet exported). Several are single-option today (others are
// commented out in the panel). Cleanup: lift each into `model-options.ts` and
// import in both places (as done for EXTEND_VIDEO_MODELS) to remove the mirror.

/** transcribe provider — mirrors audio-configs.tsx `TranscribeConfig`. A translation
 *  (`targetLanguage`) is Nemotron's alone, so any engine switch clears it. */
const sttProviderControl = (): QuickConfigControl => ({
  field: "provider", ariaLabel: tx("field.provider"), icon: Sparkles,
  options: [
    { value: "elevenlabs-stt", label: "ElevenLabs STT" },
    { value: "nemotron-3-5-transcribe", label: "Nemotron 3.5 Transcribe" },
  ],
  additionalClear: ["targetLanguage"],
})
/** generate-music provider — mirrors music-config.tsx (~L75). */
const musicProviderControl = (): QuickConfigControl => ({
  field: "provider", ariaLabel: tx("field.provider"), icon: Sparkles,
  options: [{ value: "minimax", label: "MiniMax Music" }],
})
/** text-to-audio provider — mirrors audio-configs.tsx (~L229). */
const audioSfxProviderControl = (): QuickConfigControl => ({
  field: "provider", ariaLabel: tx("field.provider"), icon: Sparkles,
  options: [{ value: "elevenlabs-sfx", label: "ElevenLabs SFX v2" }],
})
/** voice-design model — mirrors audio-configs.tsx (~L1518). */
const voiceDesignModelControl = (): QuickConfigControl => ({
  field: "model", ariaLabel: tx("field.model"), icon: Sparkles,
  options: [
    { value: "eleven_multilingual_ttv_v2", label: "ElevenLabs Multilingual v2" },
    { value: "eleven_ttv_v3", label: "ElevenLabs v3" },
  ],
})
/** video-upscale provider — mirrors video-configs.tsx `VideoUpscaleConfig` (VEO rows' prices there).
 *  A person's move into Seedance 2.5 HD also starts its finish at 1080p
 *  (`videoUpscaleProviderSwitchPatch`, what the config panel's dropdown
 *  writes), so a size left from another provider never becomes a 4K finish
 *  unseen. The fail-safe snap calls `write` without data and so writes the
 *  provider alone. */
const videoUpscaleProviderControl = (): QuickConfigControl => ({
  field: "provider", ariaLabel: tx("field.provider"), icon: Sparkles,
  write: (value, data) => ({ provider: value, ...(data ? videoUpscaleProviderSwitchPatch(value, data) : undefined) }),
  options: (_data) => withFreeVideoLocks([
    { value: "topaz", label: "Topaz" },
    { value: "veo-1080p", label: "VEO 1080p" },
    { value: "veo-4k", label: "VEO 4K" },
    { value: "kling-4-5-preview-hd", label: "Kling 4.5 Preview HD (from draft)" },
    { value: "seedance-2-5-hd", label: "Seedance 2.5 HD (from draft)" },
    // Withheld (like every model row) where this deployment does not serve it.
    { value: NODARO_VIDEO_UPSCALE_PROVIDER, label: tx("vidcfg.nodaroUpscale") },
  ], (v, limits) => lockedVideoModel(limits, v)),
})
/** Extend Video model — mirrors video-configs.tsx `ExtendVideoConfig`: each
 *  row is an extension, locked on free credits as its lever says. */
const extendVideoProviderControl = (): QuickConfigControl => ({
  ...providerControl(EXTEND_VIDEO_MODELS, EXTEND_VIDEO_DEFAULT_PROVIDER),
  options: (_data) => withFreeVideoLocks(toOptions(EXTEND_VIDEO_MODELS), (v, limits) => lockedVideoModel(limits, v, EXTEND_VIDEO_ROW_LOCK)),
})
/** What a withheld Seedance 2.5 HD 4K row says (lib/route-choice-options.ts). */
const seedanceFinishTexts = (): SeedanceDraftFinishTexts => ({
  unavailable: tx("routeChoice.unavailable"),
  tooLong: (maxSec) => tx("routeChoice.finish4kDraftLength", { seconds: maxSec }),
})
/** The wired draft the route's 4K rules are judged by, where the strip sees the wires. */
const stripFinishDraft = (data: Record<string, unknown>, ctx: QuickConfigContext | undefined): SeedanceFinishDraft | undefined =>
  ctx ? seedanceFinishDraftOf({ id: ctx.nodeId, type: "video-upscale", data }, ctx.nodes, ctx.edges) : undefined
/** video-upscale target resolution — Topaz's lever (the shared
 *  `TOPAZ_VIDEO_RESOLUTIONS`, as `VideoUpscaleConfig` lists it) and that of
 *  every provider whose catalog entry declares its sizes
 *  (`videoUpscaleResolutionsFor`: Nodaro Video Upscale's 1080p / 2K / 4K,
 *  Seedance 2.5 HD's 1080p / 4K finish): `[]` on every other provider, so the
 *  strip hides it and clears the stale value. A stale Topaz value snaps to the
 *  first option, as every control does; a Nodaro Video Upscale one to its
 *  default tier (`nodaroVideoUpscaleTierOf`, the catalog's); any other one as
 *  the config panel snaps it (`normalizeVideoUpscaleResolution`: Topaz's 720p
 *  is Seedance 2.5 HD's 1080p). Choosing one clears the old 1×/2×/4× factor,
 *  which the run reads only without it. Seedance 2.5 HD's 4K is withheld where
 *  the route that makes this deployment's drafts does not finish them at 4K
 *  (`seedanceDraftFinishRowLock`, decided 2026-12-22), and where it finishes
 *  at 4K only drafts up to some length, for a node whose wired draft is known
 *  to be longer (decided 2026-12-23: read from the wires where the strip sees
 *  them, `readsWires`; an app card, which has none, keeps 4K and its run is
 *  judged by the server): left out, or kept greyed with why on a node that
 *  holds it, as a hidden route choice is; left out for length, the menu says
 *  why (`menuNote`). Neither applies to a wired take the default provider
 *  made, which the server's finish admission sends to that provider at 4K
 *  whatever the route does (`seedanceFinishDraftOf`). */
const videoUpscaleResolutionControl = (): QuickConfigControl => ({
  field: "targetResolution", ariaLabel: tx("field.resolution"), icon: Maximize2,
  defaultValue: TOPAZ_VIDEO_DEFAULT_RESOLUTION,
  additionalClear: ["upscaleFactor"],
  // Only Seedance 2.5 HD's sizes read the wires: every other provider's strip stays off the graph.
  readsWires: (data) => data.provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER,
  options: (data, ctx) =>
    isTopazVideoUpscaleProvider(data.provider)
      ? TOPAZ_VIDEO_RESOLUTIONS.map((r) => ({ value: r, label: TOPAZ_VIDEO_RESOLUTION_LABELS[r] }))
      // The sizes its catalog entry declares (Nodaro Video Upscale's follow its
      // mode: transparent adds 720p); none for a single-size upscale.
      : videoUpscaleResolutionsFor(typeof data.provider === "string" ? data.provider : undefined, data.provider === NODARO_VIDEO_UPSCALE_PROVIDER ? nodaroVideoUpscaleShownMode(data.mode) : undefined)
        .flatMap((r): QuickConfigOption[] => {
          const option = { value: r, label: (VIDEO_UPSCALE_RESOLUTION_LABELS as Readonly<Record<string, string>>)[r] ?? r }
          const lock = data.provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER
            ? seedanceDraftFinishRowLock(r, data.targetResolution, seedanceFinishTexts(), stripFinishDraft(data, ctx))
            : null
          return lock === null ? [option] : lock === HIDDEN_ROUTE_ROW ? [] : [{ ...option, disabled: true, reason: lock }]
        }),
  // Where 4K is left out because the wired draft is too long for it, the menu says so (decided 2026-12-23).
  menuNote: (data, ctx) => {
    if (data.provider !== SEEDANCE_DRAFT_FINALIZE_PROVIDER) return undefined
    const maxSec = seedanceDraftFinish4kLeftOutForLength(data.targetResolution, stripFinishDraft(data, ctx))
    return maxSec === undefined ? undefined : tx("routeChoice.finish4kLeftOutForLength", { seconds: maxSec })
  },
  // A value that is no option falls back to the first option (Topaz's rule);
  // Nodaro Video Upscale's to its mode's tier for it (sharp's 720p → 1080p);
  // any other provider's to what its catalog makes of it (its default, or the
  // canonical spelling: "4K" → "4k").
  snap: (value, data) =>
    data.provider === NODARO_VIDEO_UPSCALE_PROVIDER
      ? nodaroVideoUpscaleModeTierOf(nodaroVideoUpscaleShownMode(data.mode), value)
      : isTopazVideoUpscaleProvider(data.provider)
        ? ""
        : normalizeVideoUpscaleResolution(typeof data.provider === "string" ? data.provider : undefined, value).targetResolution ?? "",
})
/** Nodaro Video Upscale's mode: transparent (the default) or sharp. Hidden, and
 *  cleared, on every other provider, which has no such lever. Where this
 *  deployment cannot run Transparent it is greyed with why (a node that names
 *  it keeps it: its run is refused), and a node with no mode shows Sharp, the
 *  mode its run takes (`nodaroVideoUpscaleShownMode`). */
const videoUpscaleModeControl = (): QuickConfigControl => ({
  field: "mode", ariaLabel: tx("vidcfg.nodaroUpscaleMode"), icon: Sparkles,
  defaultFor: (data) => nodaroVideoUpscaleShownMode(data.mode),
  options: (data) =>
    data.provider === NODARO_VIDEO_UPSCALE_PROVIDER
      ? [
          nodaroTransparentRunsHere()
            ? { value: "transparent", label: tx("vidcfg.nodaroModeTransparent") }
            : { value: "transparent", label: tx("vidcfg.nodaroModeTransparent"), disabled: true, reason: tx("vidcfg.nodaroModeTransparentUnavailable") },
          { value: "sharp", label: tx("vidcfg.nodaroModeSharp") },
        ]
      : [],
})
/** Video Depth levers. The valid set per provider comes from the shared
 *  contract (`videoDepthLevers` / `videoDepthColormaps`) — the same functions
 *  the config panel, the route and the payload builder read — so a provider
 *  without a lever returns `[]` and the strip hides it and clears the value. */
const videoDepthProviderOf = (data: Record<string, unknown>) => resolveVideoDepthProvider(data.provider)
const videoDepthSizeControl = (): QuickConfigControl => ({
  field: "modelSize", ariaLabel: tx("field.modelSize"), icon: Layers,
  options: VIDEO_DEPTH_MODEL_SIZES.map((v) => ({ value: v, label: tx(`vidcfg.depthSize.${v}`) })),
})
const videoDepthColormapControl = (): QuickConfigControl => ({
  field: "colormap", ariaLabel: tx("field.colormap"), icon: Palette,
  options: (data) => videoDepthColormaps(videoDepthProviderOf(data)).map((v) => ({ value: v, label: tx(`vidcfg.colormap.${v}`) })),
})
const videoDepthResolutionControl = (): QuickConfigControl => ({
  field: "resolution", ariaLabel: tx("field.resolution"), icon: Maximize2,
  options: (data) =>
    videoDepthLevers(videoDepthProviderOf(data)).has("resolution")
      ? VIDEO_DEPTH_RESOLUTIONS.map((v) => ({ value: v, label: v === "auto" ? tx("common.auto") : v }))
      : [],
})
const videoDepthSideBySideControl = (): QuickConfigControl => ({
  field: "sideBySide", ariaLabel: tx("field.sideBySide"), icon: LayoutGrid, boolean: true,
  options: (data) =>
    videoDepthLevers(videoDepthProviderOf(data)).has("sideBySide")
      ? [{ value: "false", label: tx("common.stateOff") }, { value: "true", label: tx("common.stateOn") }]
      : [],
})
/** Language dropdowns reuse the exported ALL_LANGUAGES list (no drift). */
const targetLanguageControl = (): QuickConfigControl => ({
  field: "targetLanguage", ariaLabel: tx("field.language"), icon: Languages, options: ALL_LANGUAGES,
})
/** Dubbing's language: Seed Audio 1.5 dubs into its own 30 (regional variants included), ElevenLabs into ALL_LANGUAGES. */
const SEED_AUDIO_DUBBING_OPTIONS = SEED_AUDIO_DUBBING_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))
const dubbingLanguageControl = (): QuickConfigControl => ({
  ...targetLanguageControl(),
  options: (data) => (data.provider === SEED_AUDIO_DUBBING_ID ? SEED_AUDIO_DUBBING_OPTIONS : ALL_LANGUAGES),
})
/** Only on a dialogue model offered in a language (its sheet's `languageCode`): none on Gemini, whose language follows the text. */
const dialogueLanguageControl = (): QuickConfigControl => ({
  field: "languageCode", ariaLabel: tx("field.language"), icon: Languages,
  options: (data) => (data.provider !== SEED_AUDIO_DIALOGUE_ID && getDialogueCapabilities(data.provider).languageCode ? ALL_LANGUAGES : []),
})
/** Text to Dialogue model dropdown. The user's choice also snaps / clears what
 *  the new model does not take (levers, language, the lines' voices and styles,
 *  the speakers' direction, filler words) — exactly the panel's patch
 *  (`dialogueModelSwitchPatch`), so the two surfaces cannot disagree. The
 *  fail-safe snap calls `write` without data and writes the provider alone; an
 *  unset node shows v3 dialogue (what it runs as) without a write. */
const dialogueProviderControl = (): QuickConfigControl => ({
  field: "provider",
  ariaLabel: tx("field.model"),
  icon: Sparkles,
  // Seed Audio 1.5 sits beside the dialogue models (one prompt for the scene, no script):
  // listed, so the fail-safe never snaps a Seed Audio node back to a dialogue model.
  options: [...toOptions(DIALOGUE_MODELS), { value: SEED_AUDIO_DIALOGUE_ID, label: "Seed Audio 1.5" }],
  defaultValue: DEFAULT_DIALOGUE_PROVIDER,
  write: (value, data) => (value === SEED_AUDIO_DIALOGUE_ID
    ? { provider: value }
    : { provider: value, ...dialogueModelSwitchPatch(value, (data ?? {}) as DialogueSwitchFields) }),
})
/** speech-to-video resolution — mirrors video-configs.tsx (dynamic credit labels there). */
const speechVideoResControl = (): QuickConfigControl => ({
  field: "resolution", ariaLabel: tx("field.resolution"), icon: Sparkles,
  options: [
    { value: "480p", label: "480p" },
    { value: "580p", label: "580p" },
    { value: "720p", label: "720p" },
  ],
})
/** face-swap provider — fixed to roop in the panel today. */
const faceSwapProviderControl = (): QuickConfigControl => ({
  field: "provider", ariaLabel: tx("field.provider"), icon: Sparkles,
  options: [{ value: "roop", label: "Roop" }],
})
/** video-to-video resolution. Provider-aware, three ways:
 *   - a model with no resolution lever (Runway Aleph, which has an
 *     aspect-ratio control instead — see video-configs.tsx — and Luma Modify)
 *     → `[]`, so QuickConfigSelect hides the control AND clears the stale value.
 *   - the Seedance EDIT lane adds 480p, read straight off MODEL_CATALOG via
 *     `getVideoEditResolutionOptions` (less a size the model renders only on a
 *     new clip) — the SAME source that panel's select and its fail-safe snap
 *     read, so the two can never drift.
 *   - every other route provider keeps V2V_RESOLUTION_OPTIONS (720p/1080p).
 *  A static superset here would be the Zod-reject trap CLAUDE.md calls out:
 *  480p written by the strip and then carried onto a Wan provider is rejected
 *  by the /v1/video-to-video enum at generate time. */
const v2vResolutionControl = (): QuickConfigControl => ({
  field: "v2vResolution", ariaLabel: tx("field.resolution"), icon: Sparkles,
  options: (data) => {
    const provider = videoToVideoProviderOf(data.provider)
    if (videoEditRunSize(provider, {}) === undefined) return []
    if (isSeedanceVideoEditProvider(provider)) return draftLockedResolutions(provider, data.draft, getVideoEditResolutionOptions(provider) ?? [])
    return toOptions(V2V_RESOLUTION_OPTIONS)
  },
  // The size the run renders and is charged for, as the panel shows it, never the first option:
  // unset, Wan 2.6 and Wan 2.7 VideoEdit make 1080p; a size of another model runs as another.
  shown: (value, data) => videoEditRunSize(videoToVideoProviderOf(data.provider), { v2vResolution: value || data.v2vResolution, draft: data.draft }) ?? value,
})
/** A Seedance draft renders at 480p only: while Draft is on, the resolution
 *  lever offers just that (and the strip's snap moves a stale value onto it). */
export const draftLockedResolutions = (
  provider: string,
  draft: unknown,
  opts: ReadonlyArray<QuickConfigOption>,
): ReadonlyArray<QuickConfigOption> =>
  draft === true && isSeedanceDraftCapable(provider) ? opts.filter((o) => o.value === SEEDANCE_DRAFT_RESOLUTION) : opts
/** Seedance Draft lever (draft-capable models only — `[]` hides it and clears a
 *  stale flag). Turning it on also writes 480p into the node's resolution field,
 *  exactly like the config panel's toggle. */
export const seedanceDraftControl = (resolutionField: "resolution" | "v2vResolution", fallbackProvider: string): QuickConfigControl => ({
  field: "draft", ariaLabel: tx("vidcfg.seedanceDraft"), icon: Gauge,
  defaultValue: "full",
  read: (data) => (data.draft === true ? "draft" : data.draft === false ? "full" : ""),
  write: (value) => (value === "draft" ? { draft: true, [resolutionField]: SEEDANCE_DRAFT_RESOLUTION } : { draft: undefined }),
  // Kling 4.5 Preview's draft takes no reference pictures (decided 2026-12-27): its strip reads the node's wires.
  readsWires: (data) => data.provider === "kling-4-5-preview",
  // Not offered where the draft's size or its finalize's 1080p is hidden right now, unless the node is set to draft (it may turn it off).
  options: (data, ctx) =>
    isSeedanceDraftCapable(typeof data.provider === "string" ? data.provider : fallbackProvider) &&
    (data.provider !== "kling-4-5-preview" || data.draft === true ||
      (Number(data.duration) !== 3 && !/^(auto|adaptive)$/i.test(String(data.aspectRatio)) &&
        klingPreviewLeversOffered(ctx ? klingPreviewPictureWires(ctx.edges.filter((e) => e.target === ctx.nodeId), ctx.nodes) : 0))) &&
    (data.draft === true || routeDraftLeverOffered(typeof data.provider === "string" ? data.provider : fallbackProvider))
      ? [
          { value: "full", label: tx("vidcfg.seedanceDraftOff") },
          { value: "draft", label: tx("vidcfg.seedanceDraftShort") },
        ]
      : [],
})
/** cinematic-avatar duration (numeric, 4–15s). Provider-aware: when
 *  `data.autoDuration` is on, HeyGen picks the length, so there's no duration
 *  lever — return [] and QuickConfigSelect hides the control. preserveOnHide so
 *  the stored duration is kept and re-applied when auto-duration is turned off
 *  (matches the config panel, which hides the slider but keeps `data.duration`). */
const CINEMATIC_DURATION_OPTIONS: ReadonlyArray<QuickConfigOption> = Array.from(
  { length: 12 },
  (_, i) => ({ value: String(i + 4), label: `${i + 4}s` }),
)
const cinematicDurationControl = (): QuickConfigControl => ({
  field: "duration", ariaLabel: tx("field.duration"), numeric: true, preserveOnHide: true,
  options: (data) => (data.autoDuration === true ? [] : CINEMATIC_DURATION_OPTIONS),
})

/** generate-mask segmentation threshold (numeric — Grounded SAM confidence). */
/** generate-3d-scene aspect — the SAME COMPOSITION_RATIOS list the config
 *  panel renders (and the `/v1/3d-scene/generate` Zod enum accepts), labels
 *  compacted to the bare ratio for the pill. Deliberately NOT
 *  PRO3D_ASPECT_RATIOS: 21:9 is a 3D Render Pro capability this route refuses. */
const scene3dAspectControl = (): QuickConfigControl => ({
  field: "aspectRatio",
  ariaLabel: tx("node.aspect"),
  icon: Ratio,
  options: COMPOSITION_RATIOS.map((r) => ({ value: r.value, label: r.value })),
})

/** generate-3d-scene length — writes `durationSeconds` (the node's own field,
 *  not the video strip's `duration`). Presets cover the previz sweet spot and
 *  include the node default (4s); "Custom…" opens the slider/number popover
 *  for ANY value inside the route's SCENE3D_LIMITS bounds, so the strip can
 *  never offer a length the route rejects. */
const scene3dDurationControl = (): QuickConfigControl => ({
  field: "durationSeconds",
  ariaLabel: tx("field.duration"),
  icon: Clock,
  numeric: true,
  options: [2, 4, 6, 8, 10, 15, 20, 30].map((v) => ({ value: String(v), label: `${v}s` })),
  customRange: { min: SCENE3D_LIMITS.minDurationSeconds, max: SCENE3D_LIMITS.maxDurationSeconds, unit: "s" },
})

/** Suno Separate: vocals + instrumental, the full-stems split, or one
 *  instrument — the panel's modes, from the shared list (each prices
 *  differently; the run reads `type`). */
const sunoSeparateTypeControl = (): QuickConfigControl => ({
  field: "type", ariaLabel: tx("audiocfg.separationType"), icon: Layers,
  options: SUNO_SEPARATE_TYPES.map((type) => ({ value: type, label: tx(SUNO_SEPARATE_TYPE_LABEL_KEYS[type]) })),
})
/** Voice Changer / Voice Changer Pro speech-to-speech model — the shared list
 *  the panels render; an unset node runs the default model. */
const voiceChangerModelControl = (): QuickConfigControl => ({
  field: "model", ariaLabel: tx("field.model"), icon: Sparkles,
  options: VOICE_CHANGER_MODELS.map((m) => ({ value: m.value, label: m.label })),
  defaultValue: DEFAULT_VOICE_CHANGER_MODEL,
})
/** Audio Separation: mode + quality, exactly the panel's two selects. */
/** Demucs' levers; Seed Audio 1.5 has neither (its tracks follow the prompt), so both hide on it. */
const demucsOnly = (options: ReadonlyArray<{ value: string; label: string }>) =>
  (data: Record<string, unknown>) => (data.provider === SEED_AUDIO_SEPARATION_ID ? [] : options)
const audioSeparationQuickConfigs = (): ReadonlyArray<QuickConfigControl> => [
  {
    field: "mode", ariaLabel: tx("field.mode"), icon: Layers,
    options: demucsOnly([
      { value: "vocal_instrumental", label: tx("audiocfg.vocalInstrumental") },
      { value: "stems", label: tx("audiocfg.fullStems") },
    ]),
  },
  {
    field: "quality", ariaLabel: tx("field.quality"), icon: Gauge,
    options: demucsOnly([
      { value: "auto", label: tx("audiocfg.phAuto") },
      { value: "fast", label: tx("audiocfg.fast") },
      { value: "best", label: tx("audiocfg.bestSlower") },
    ]),
  },
]
/** Content Recipe / Content Ideas model — every LLM, as the panel's model
 *  select offers; an unset node runs the feature's default model. */
const contentModelControl = (feature: "content-recipe" | "content-ideas"): QuickConfigControl => ({
  ...llmModelControl(),
  defaultValue: LLM_FEATURE_DEFAULTS[feature],
})
/** Generate Image's model, as its strip reads it (the role default when unset). */
const generateImageProviderOf = (data: Record<string, unknown>): string =>
  typeof data.provider === "string" ? data.provider : IMAGE_MODEL_ROLE_DEFAULTS.general
/** Reference Board: model, then the aspect / resolution / quality the chosen
 *  model takes — the SAME per-model sources its config panel reads, so a model
 *  switch snaps a value the new model would reject. */
const referenceBoardProviderOf = (data: Record<string, unknown>): string =>
  typeof data.provider === "string" && data.provider ? data.provider : "gpt-image-2-6-sunburst"
const referenceBoardQuickConfigs = (): ReadonlyArray<QuickConfigControl> => [
  {
    field: "provider", ariaLabel: tx("field.model"), icon: Sparkles,
    options: toOptions(REFERENCE_BOARD_PROVIDER_OPTIONS),
  },
  {
    field: "aspectRatio", ariaLabel: tx("node.aspect"), icon: Ratio,
    options: (data) => toOptions(getAspectRatiosForModel(referenceBoardProviderOf(data))),
  },
  {
    field: "resolution", ariaLabel: tx("field.resolution"), icon: Maximize2,
    options: (data) => toOptions(IMAGE_RESOLUTION_OPTIONS[referenceBoardProviderOf(data)] ?? []),
    // "8K" on a model that does not list it lands on its largest size, as its run does.
    snap: (value, data) => imageResolutionFor8K(referenceBoardProviderOf(data), value) ?? "",
  },
  {
    field: "quality", ariaLabel: tx("field.quality"), icon: Gauge,
    options: (data) => toOptions(IMAGE_QUALITY_OPTIONS[referenceBoardProviderOf(data)] ?? []),
    defaultFor: (data) => defaultQualityFor(referenceBoardProviderOf(data)),
    snap: (_value, data) => defaultQualityFor(referenceBoardProviderOf(data)) ?? "",
  },
]

const maskThresholdControl = (): QuickConfigControl => ({
  field: "threshold", ariaLabel: tx("scriptcfg.threshold"), icon: Sparkles, numeric: true,
  options: [
    { value: "0.2", label: tx("node.thresholdLow") },
    { value: "0.3", label: tx("node.thresholdMed") },
    { value: "0.45", label: tx("node.thresholdHigh") },
  ],
})

/** video-mask detection threshold. Three presets around the shared default,
 *  plus "Custom…" for any value the panel slider can set — `customRange` (the
 *  route's own VIDEO_MASK_LIMITS bounds) also exempts in-range values from the
 *  stale-value snap, so the strip never overwrites a slider value. */
const videoMaskThresholdControl = (): QuickConfigControl => ({
  field: "threshold", ariaLabel: tx("scriptcfg.threshold"), icon: Sparkles, numeric: true,
  defaultValue: String(VIDEO_MASK_LIMITS.THRESHOLD_DEFAULT),
  options: [
    { value: "0.3", label: tx("node.thresholdLow") },
    { value: String(VIDEO_MASK_LIMITS.THRESHOLD_DEFAULT), label: tx("node.thresholdMed") },
    { value: "0.7", label: tx("node.thresholdHigh") },
  ],
  customRange: { min: VIDEO_MASK_LIMITS.THRESHOLD_MIN, max: VIDEO_MASK_LIMITS.THRESHOLD_MAX, step: VIDEO_MASK_LIMITS.THRESHOLD_STEP },
})

/** mask-composite's two enum levers — static lists straight from the shared
 *  enums (no provider lever), captions from the panel's own label maps. */
/** Background fit and Audio do nothing with a pixelate / blur / solid fill (the background is the frame and
 *  the only sound), so both hide there — like the panel — keeping the stored value for the Video fill. */
const maskCompositeQuickConfigs = (): ReadonlyArray<QuickConfigControl> => {
  const fits = MASK_COMPOSITE_BACKGROUND_FITS.map((v) => ({ value: v, label: tx(MASK_COMPOSITE_FIT_LABEL_KEYS[v]) }))
  const sounds = MASK_COMPOSITE_AUDIO_SOURCES.map((v) => ({ value: v, label: tx(MASK_COMPOSITE_AUDIO_LABEL_KEYS[v]) }))
  const onVideoFill = (data: Record<string, unknown>) => maskCompositeUsesForeground(maskCompositeFillOf(data))
  return [
    {
      field: "backgroundFit", ariaLabel: tx("proccfg.maskCompositeBackgroundFit"), icon: Maximize2,
      defaultValue: MASK_COMPOSITE_DEFAULTS.backgroundFit,
      preserveOnHide: true,
      options: (data) => (onVideoFill(data) ? fits : []),
    },
    {
      field: "audioSource", ariaLabel: tx("proccfg.maskCompositeAudio"), icon: Volume2,
      defaultValue: MASK_COMPOSITE_DEFAULTS.audioSource,
      preserveOnHide: true,
      options: (data) => (onVideoFill(data) ? sounds : []),
    },
  ]
}

/** assemble-narrated-video's three ffmpeg-fit knobs. No provider lever exists
 *  on this node (pure ffmpeg logic — see assemble-narrated-video-config.tsx),
 *  so these are static option lists; every value is within the route's Zod
 *  bounds (voiceVolume/clipAudioVolume 0-200, maxSlowdown 1-2 — see
 *  backend/src/routes/assemble-narrated-video.ts), so the static-superset
 *  Zod-reject trap does not apply. trimStartFrames/trimEndFrames stay
 *  config-panel-only (fine-trim, not part of the quick-strip set). */
const ASSEMBLE_NARRATED_VIDEO_VOICE_VOLUME_OPTIONS: ReadonlyArray<QuickConfigOption> = [
  0, 25, 50, 75, 100, 125, 150, 200,
].map((v) => ({ value: String(v), label: `${v}%` }))
const ASSEMBLE_NARRATED_VIDEO_CLIP_VOLUME_OPTIONS: ReadonlyArray<QuickConfigOption> = [
  0, 10, 20, 30, 40, 60, 80, 100,
].map((v) => ({ value: String(v), label: `${v}%` }))
const ASSEMBLE_NARRATED_VIDEO_MAX_SLOWDOWN_OPTIONS: ReadonlyArray<QuickConfigOption> = [
  1, 1.1, 1.25, 1.5, 1.75, 2,
].map((v) => ({ value: String(v), label: `${v}×` }))

/** Sheet type / skin display keys — the SAME cfgext keys the config panel's
 *  TYPE_LABELS / SKIN_LABELS read. Exhaustive over SheetType / SheetSkin, so a
 *  new SHEET_TYPES / SHEET_SKINS entry is a compile error until it has a label. */
export const SHEET_TYPE_LABEL_KEYS: Readonly<Record<SheetType, MessageKey>> = {
  turnaround: "cfgext.refSheetTypeTurnaround",
  "variation-board": "cfgext.refSheetTypeVariationBoard",
  detail: "cfgext.refSheetTypeDetail",
  "full-reference": "cfgext.refSheetTypeFullReference",
}
export const SHEET_SKIN_LABEL_KEYS: Readonly<Record<SheetSkin, MessageKey>> = {
  studio: "cfgext.refSheetSkinStudio",
  cinematic: "cfgext.refSheetSkinCinematic",
  blueprint: "cfgext.refSheetSkinBlueprint",
  illustrated: "cfgext.refSheetSkinIllustrated",
}

/** A getter, not a module constant: option labels resolve through the live locale. */
export function NODE_QUICK_CONFIGS(): Readonly<Record<string, ReadonlyArray<QuickConfigControl>>> {
  return {
  // ── Speaker View: layout + switch, filtered by the wired edit (SV10) ──
  "speaker-view": speakerViewQuickConfigs(),
  // ── Generate Image (bespoke toolbar — model / aspect / resolution) ──
  "generate-image": [
    {
      // The format the new model does not write is cleared with the choice.
      ...imageFormatProviderControl(IMAGE_GEN_MODELS),
      // Clearing `providers` on change collapses multi-provider mode to single.
      additionalClear: ["providers"],
    },
    {
      field: "aspectRatio",
      ariaLabel: tx("node.aspect"),
      icon: Ratio,
      // Auto (keep a wired photo's shape) on every model; a stale ratio snaps to
      // the model's first LISTED ratio, never to that Auto tile. A GIF is
      // square: hidden while the node writes one, its ratio kept for another format.
      options: (data) => {
        const provider = generateImageProviderOf(data)
        return writesGif(provider, data.outputFormat) ? [] : getSourcePhotoAspectRatios(provider)
      },
      preserveOnHide: (data) => writesGif(generateImageProviderOf(data), data.outputFormat),
      snap: (_value, data) => {
        const provider = generateImageProviderOf(data)
        return getAspectRatiosForModel(provider)[0]?.value ?? "1:1"
      },
    },
    {
      field: "resolution",
      ariaLabel: tx("field.resolution"),
      icon: Maximize2,
      // Hidden (and kept) while the node writes a GIF, 512 a frame; cleared on
      // a model with no size setting.
      options: (data) => {
        const provider = generateImageProviderOf(data)
        return writesGif(provider, data.outputFormat) ? [] : (IMAGE_RESOLUTION_OPTIONS[provider] ?? [])
      },
      preserveOnHide: (data) => writesGif(generateImageProviderOf(data), data.outputFormat),
      // A stale size snaps to the size the model renders unset where its
      // catalog declares one (MiniMax H3 Image: 2K); else ("" is no option) to
      // the first listed, as before.
      // "8K" on a model that does not list it lands on its largest size, as its run does.
      snap: (value, data) => imageResolutionFor8K(generateImageProviderOf(data), value) ?? declaredDefaultResolution(generateImageProviderOf(data)) ?? "",
    },
    {
      field: "repeatCount",
      ariaLabel: tx("node.runs"),
      // A cost multiplier (the run's price ×N): never a stranger's choice in an app.
      exposable: false,
      numeric: true,
      options: [
        { value: "1", label: "× 1" },
        { value: "2", label: "× 2" },
        { value: "3", label: "× 3" },
        { value: "4", label: "× 4" },
      ],
    },
  ],
  // ── Generate Video (bespoke toolbar — model / aspect / duration / resolution) ──
  "generate-video": [
    {
      field: "provider",
      ariaLabel: tx("field.model"),
      icon: Sparkles,
      options: (_data) => withFreeVideoLocks(toOptions(VIDEO_GEN_MODELS), (v, limits) => lockedVideoModel(limits, v)),
    },
    {
      field: "aspectRatio",
      ariaLabel: tx("node.aspect"),
      icon: Ratio,
      // A ratio the model renders only at some sizes (HappyWan Prime's UHD /
      // DCI: 4K) is offered at those sizes only; a frame is left to the config
      // panel and the run. A ratio it renders only from a wired picture
      // (Seedance 2.6's "Adaptive", decided 2026-12-21) is offered only while
      // one is wired, where the strip sees the wires (`readsWires`); with none
      // a held one shows the ratio the run makes (16:9), and is kept.
      // A run whose Edit or Extend holds keeps its clip's shape (decided
      // 2026-12-22): the picture rule is a generation's, so the menu lists
      // "Adaptive" and the control shows it, fixed, as the config panel does.
      readsWires: true,
      options: (data, ctx) => {
        const provider = typeof data.provider === "string" ? data.provider : "seedance-2-fast"
        return getAspectRatiosForVideoRun(provider, {
          resolution: (typeof data.resolution === "string" ? data.resolution : undefined) ?? uiResolutionFill(provider),
          framed: false,
          pictured: ctx && !generateVideoClipKept(data, ctx) ? wiredVideoSendsPicture(ctx.nodeId, ctx.edges) : undefined,
        })
      },
      fixedReason: (data, ctx) => clipKeptReason(generateVideoClipKept(data, ctx)),
      shown: (value, data, ctx) => {
        const provider = typeof data.provider === "string" ? data.provider : "seedance-2-fast"
        const kept = generateVideoClipKept(data, ctx)
        if (kept) return kept.aspectRatio
        const held = value || defaultVideoAspectRatio(provider)
        const made = pictureOnlyAspectRatioAt(provider, held, ctx ? wiredVideoSendsPicture(ctx.nodeId, ctx.edges) : undefined)
        return made !== held ? made : value
      },
      // Such a ratio at another size moves to the one the run renders there (16:9); else the first listed.
      snap: (value, data) => {
        const provider = typeof data.provider === "string" ? data.provider : "seedance-2-fast"
        const renders = videoAspectRatioThatRenders(provider, value, { resolution: (typeof data.resolution === "string" ? data.resolution : undefined) ?? uiResolutionFill(provider), framed: false })
        return renders !== value ? renders : ""
      },
    },
    {
      field: "duration",
      ariaLabel: tx("field.duration"),
      icon: Clock,
      numeric: true,
      // An edit runs at its clip's own length (Auto), whatever the node holds:
      // shown, fixed, as the config panel does (where the menu lists no Auto,
      // Seedance 2.6 Flash's, it is added for the fixed control to name).
      readsWires: true,
      options: (data, ctx) => {
        const provider = generateVideoProviderOf(data)
        // Only the lengths the run renders at the node's resolution and frame
        // rate, the two settings that cap one (LTX 2.5 Fast: 10 s at 1440p).
        const lane = generateVideoQuoteLane(provider, generateVideoStartOf(ctx))
        const at = { resolution: data.resolution, fps: data.fps }
        const listed = withFreeVideoLocks(
          getDurationsForVideoModel(provider)
            .filter((o) => offersVideoLength(provider, lane, at, o.value))
            .map((o) => ({ value: String(o.value), label: o.label })),
          // With the wires known, a reference run its model renders at one length is locked on that length.
          (v, limits) => lockedVideoDuration(limits, provider, Number(v), ctx ? nodeReferenceRun("generate-video", data, countRefModalityEdges(ctx.edges, ctx.nodeId, "image"), "image-to-video", countFrameEdges(ctx.edges, ctx.nodeId)) : undefined),
        )
        const kept = generateVideoClipKept(data, ctx)?.duration
        if (kept === undefined || listed.some((o) => o.value === String(kept))) return listed
        return [...listed, { value: String(kept), label: isAutoVideoDuration(kept) ? tx("vidcfg.durationAuto") : `${kept}s` }]
      },
      fixedReason: (data, ctx) => {
        const kept = generateVideoClipKept(data, ctx)
        return kept?.duration !== undefined ? clipKeptReason(kept) : undefined
      },
      // The seconds the run renders and is charged for: an unset length is the
      // model's own default, one it does not list the nearest it renders (at
      // the size and frame rate, where those cap it: 16 s at 1440p → 10 s).
      shown: (value, data, ctx) => {
        const kept = generateVideoClipKept(data, ctx)?.duration
        if (kept !== undefined) return String(kept)
        const provider = typeof data.provider === "string" ? data.provider : undefined
        const lane = generateVideoQuoteLane(provider, generateVideoStartOf(ctx))
        const length = videoRunLength(provider, lane, { ...generateVideoRunSettings(data), duration: value || data.duration })
        return length === undefined ? value : String(length)
      },
    },
    {
      field: "resolution",
      ariaLabel: tx("field.resolution"),
      icon: Maximize2,
      readsRunStart: true,
      options: (data, ctx) => {
        const provider = generateVideoProviderOf(data)
        const start = generateVideoStartOf(ctx)
        return withFreeVideoLocks(
          // With HDR on at a size it renders (Kling 4.0 at 1080p, HappyWan Prime at 4K), only
          // the sizes HDR renders at. A stale HDR (on below them) leaves the list whole: the
          // HDR control's fail-safe turns it off and the size stays (decided 2026-12-19).
          draftLockedResolutions(provider, data.draft, hdrResolutionOptions(provider, data, VIDEO_RESOLUTION_OPTIONS[provider] ?? []) ?? [])
            .filter((o) => offersVideoSize(provider, start, o.value)),
          (v, limits) => lockedVideoResolution(limits, provider, v),
        )
      },
      // The size the run renders and is charged for (Kling 3.0's by its quality, which its run reads first).
      shown: (value, data, ctx) => generateVideoSizeShown(value, data, ctx) ?? value,
      // One it renders with no row in this menu (Kling 3.0 set to 4K) is kept; any other goes by the first option.
      snap: (value, data, ctx) => {
        const made = generateVideoSizeShown(value, data, ctx)
        return made !== undefined && !(VIDEO_RESOLUTION_OPTIONS[generateVideoProviderOf(data)] ?? []).some((o) => o.value === made) ? undefined : ""
      },
      // On Kling 3.0 the quality moves with the size, so the size chosen is the one that runs.
      write: (value, data) => ({ ...videoSizeChoice(typeof data?.provider === "string" ? data.provider : undefined, value) }),
      // The same fail-safe as the HDR control's: a published app shows this card
      // alone (HDR is not an app field), so it turns a stale HDR off too and keeps
      // the size (decided 2026-12-19).
      staleFix: (_value, data) => staleVideoHdrPatch(typeof data.provider === "string" ? data.provider : "seedance-2-fast", data),
    },
    {
      // HDR, on a model with the setting (catalog `hdr`, Kling 4.0); [] for
      // every other model, so the strip hides it and clears a stale one.
      // Turning it on at a size HDR does not render moves the size up to the
      // first it does (videoHdrSnap, turnedOn), as the config panel's switch does.
      field: "dynamicRange",
      ariaLabel: tx("vidcfg.hdr"),
      icon: Sun,
      options: (data) => {
        const provider = typeof data.provider === "string" ? data.provider : "seedance-2-fast"
        return videoTakesHdr(provider) ? [{ value: "sdr", label: "SDR" }, { value: "hdr", label: "HDR" }] : []
      },
      write: (value, data) => {
        if (value !== "hdr") return { dynamicRange: undefined }
        const provider = typeof data?.provider === "string" ? data.provider : undefined
        return provider && data ? { dynamicRange: "hdr", ...videoHdrSnap({ ...data, dynamicRange: "hdr" }, provider, { turnedOn: true }) } : { dynamicRange: "hdr" }
      },
      // A stored HDR at a size it does not render (a model switch made elsewhere,
      // an import): HDR turns off and the size stays, the one rule a workflow write
      // applies too — only ticking HDR here raises the size (decided 2026-12-19).
      staleFix: (_value, data) => staleVideoHdrPatch(typeof data.provider === "string" ? data.provider : "seedance-2-fast", data),
      // Not a published app's input: its HDR choice moves the size with it,
      // which an app's input card does not apply, and offering HDR to an app's
      // visitors was not part of the decision (2026-11-22).
      exposable: false,
    },
    {
      // The frame rate, on a model whose catalog entry lists them (LTX 2.5);
      // [] for every other model, so the strip hides it and clears a stale one.
      field: "fps",
      ariaLabel: tx("field.fps"),
      icon: Gauge,
      numeric: true,
      options: (data) => {
        const provider = typeof data.provider === "string" ? data.provider : "seedance-2-fast"
        return (getModel(provider)?.frameRates ?? []).map((n) => ({ value: String(n), label: `${n} fps` }))
      },
      // LTX 2.3 keeps the frame rate a node carries (its catalog lists none,
      // and its workflow run sends what is stored): the strip only hides it.
      preserveOnHide: (data) => typeof data.provider === "string" && VIDEO_FPS_OPTIONS[data.provider] !== undefined,
      // A user's choice also moves a length the new frame rate does not render
      // (LTX 2.5 Fast at 48 / 50 fps: 10 s at most), the server's own move.
      write: (value, data) => {
        const fps = Number(value)
        const provider = typeof data?.provider === "string" ? data.provider : undefined
        const duration = typeof data?.duration === "number" ? data.duration : undefined
        if (!data || !provider || duration === undefined || !getModel(provider)?.longClipLimit) return { fps }
        const capped = videoDurationCappedAt(provider, duration, { resolution: (typeof data.resolution === "string" ? data.resolution : undefined) ?? uiResolutionFill(provider), fps })
        return capped !== duration ? { fps, duration: capped } : { fps }
      },
    },
    seedanceDraftControl("resolution", "seedance-2-fast"),
    {
      field: "repeatCount",
      ariaLabel: tx("node.runs"),
      // A cost multiplier (the run's price ×N): never a stranger's choice in an app.
      exposable: false,
      numeric: true,
      options: [
        { value: "1", label: "× 1" },
        { value: "2", label: "× 2" },
        { value: "3", label: "× 3" },
        { value: "4", label: "× 4" },
      ],
    },
  ],
  // ── Generate Video Pro (model · aspect · duration · resolution — mirrors
  // generate-video's strip order; the config panel owns prompt/audio) ──
  "generate-video-pro": [
    {
      field: "provider",
      ariaLabel: tx("field.model"),
      icon: Sparkles,
      options: toOptions(GVP_PROVIDERS),
    },
    {
      field: "aspectRatio",
      ariaLabel: tx("node.aspect"),
      icon: Ratio,
      // PROVIDER-AWARE (2026-08-05): the pro node now offers models well past
      // the Seedance-2 family, and Seedance's set (21:9/4:3/3:4/adaptive) is a
      // strict superset of what VEO or Grok render. A static list here is the
      // Zod-reject trap CLAUDE.md calls out — it would let the strip write an
      // aspect the selected model rejects at generate time. Same source as the
      // config panel's selector + its fail-safe snap, so the two cannot drift.
      // Only the ratios a pro run renders as named (gvpAspectRatioOptions: no HappyWan
      // Prime UHD / DCI, 4K only); a stale one moves to the ratio it runs as.
      options: (data) => gvpAspectRatioOptions(typeof data.provider === "string" ? data.provider : "seedance-2"),
      snap: (v, data) => gvpAspectRatioRunsAs(typeof data.provider === "string" ? data.provider : "seedance-2", v) ?? "",
      // The runtime default (payload-builder/route both fall back to
      // "adaptive") sits LAST in the seedance list — without this the unset
      // trigger displayed the list's first entry ("16:9") instead.
      defaultValue: "adaptive",
    },
    {
      field: "duration",
      ariaLabel: tx("field.duration"),
      icon: Clock,
      numeric: true,
      // Long-form presets — the pro node spans 4–120s and splits into stitched
      // segments above 15s, so the single-segment catalog list
      // (getDurationsForVideoModel, 4–15s) is deliberately NOT used here.
      options: [8, 15, 20, 30, 45, 60, 90, 120].map((v) => ({ value: String(v), label: `${v}s` })),
      // "Custom…" → slider + number input popover for ANY 4–120s value (the
      // same pair the config panel's Duration field renders). In-range values
      // are exempt from the stale-value snap and label the trigger directly,
      // so a panel-slider value like 46s survives and displays.
      customRange: { min: 4, max: GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK, unit: "s" },
    },
    {
      field: "resolution",
      ariaLabel: tx("field.resolution"),
      icon: Maximize2,
      // Provider-aware: seedance-2 exposes 480p/720p/1080p/4k, fast/mini stop
      // at 720p. Same VIDEO_RESOLUTION_OPTIONS source the config panel's
      // fail-safe useEffect reads, so the two can't drift. Only the tiers a
      // pro run renders as named are offered; a node already carrying one it
      // renders as another (Vidu Q4's 540p) keeps it and runs as before.
      options: (data) => {
        const provider = typeof data.provider === "string" ? data.provider : "seedance-2"
        return gvpVideoResolutionOptions(provider) ?? []
      },
      // A size the model does not list moves to the one the run renders it at, as the panel moves it.
      snap: (v, data) => gvpShownResolution(typeof data.provider === "string" ? data.provider : "seedance-2", v) ?? "",
      retainedOptions: GVP_RETAINED_RESOLUTION_OPTIONS,
    },
  ],
  // ── Edit Video Pro (model only — no resolution lever, both are
  // source-derived by design; the config panel owns prompt/span/audio).
  // EVP_PROVIDERS, not GVP_PROVIDERS: EVP stays Seedance-only (minimax-h3 is
  // a generation-side blessing) ──
  "edit-video-pro": [
    {
      field: "provider",
      ariaLabel: tx("field.model"),
      icon: Sparkles,
      options: toOptions(EVP_PROVIDERS),
    },
  ],
  // ── Image Collage (layout · aspect · resolution · badges) ──
  // No provider/model — a local FFmpeg composite. Aspect values are single-sourced
  // from COMPOSITION_RATIOS (the same list the config panel renders) so the strip
  // and panel can't drift; labels are compacted to the bare ratio for the pill.
  "image-collage": [
    {
      field: "layout",
      ariaLabel: tx("proccfg.layout"),
      icon: LayoutGrid,
      options: [
        { value: "smart", label: tx("node.layoutSmart") },
        { value: "grid", label: tx("node.layoutGrid") },
      ],
    },
    {
      field: "aspectRatio",
      ariaLabel: tx("node.aspect"),
      icon: Ratio,
      options: COLLAGE_ASPECT_RATIOS.map((r) => ({ value: r.value, label: r.value })),
    },
    {
      field: "resolution",
      ariaLabel: tx("field.resolution"),
      icon: Maximize2,
      options: [
        { value: "2K", label: "2K" },
        { value: "4K", label: "4K" },
      ],
    },
    // Storyboard numbering as ONE choice — it projects two data fields
    // (`numbered` + `badgePosition`) so the strip stays one pill, while the
    // config panel keeps them as separate controls (the corner also applies to
    // labels-only badges). "None" only turns the numbers off: it leaves the
    // corner alone so any labels keep rendering where the user put them.
    {
      field: "badges",
      ariaLabel: tx("node.numbers"),
      icon: Hash,
      // A virtual field (a projection over `numbered` + `badgePosition`): an app
      // field must be a node-data key.
      exposable: false,
      options: [
        { value: "none", label: tx("common.none"), description: tx("node.noSequenceNumbers") },
        { value: "top-left", label: tx("node.topLeft"), description: tx("node.numbersTopLeftDesc") },
        { value: "top-right", label: tx("proccfg.topRight"), description: tx("node.numbersTopRightDesc") },
      ],
      read: (data) =>
        data.numbered === true ? (data.badgePosition === "top-right" ? "top-right" : "top-left") : "none",
      write: (v) =>
        v === "none"
          ? { numbered: undefined }
          : { numbered: true, badgePosition: v === "top-right" ? "top-right" : undefined },
    },
  ],
  // ── Video Overlay (output aspect only — every layer lever lives in the panel) ──
  // "Source" = no outputAspect: the video's own size and frame rate. The ratios
  // are the shared wire contract (VIDEO_OVERLAY_OUTPUT_ASPECTS, the panel's list
  // too), so the strip can never offer an aspect the route refuses. "Source"
  // clears baseFit and the padding colour WITH the aspect — exactly what the
  // panel's "Same as video" writes — because without an aspect they are refused
  // (fit_without_aspect, spec §3.5). Switching between two ratios keeps them.
  "video-overlay": [
    {
      field: "outputAspect",
      ariaLabel: tx("node.aspect"),
      icon: Ratio,
      options: [{ value: "source", label: "Source" }, ...VIDEO_OVERLAY_OUTPUT_ASPECTS.map((a) => ({ value: a, label: a }))],
      read: (data) => (typeof data.outputAspect === "string" && data.outputAspect !== "" ? data.outputAspect : "source"),
      write: (value) => (value === "source" ? { outputAspect: undefined, baseFit: undefined, backgroundColor: undefined } : { outputAspect: value }),
    },
  ],
  // ── Assemble Narrated Video (voice / ambient / max-slow — per original
  // design spec; trims stay config-panel-only) ──
  "assemble-narrated-video": [
    { field: "voiceVolume", ariaLabel: tx("node.voicePercent"), icon: Mic, numeric: true, options: ASSEMBLE_NARRATED_VIDEO_VOICE_VOLUME_OPTIONS },
    { field: "clipAudioVolume", ariaLabel: tx("node.ambientPercent"), icon: Volume2, numeric: true, options: ASSEMBLE_NARRATED_VIDEO_CLIP_VOLUME_OPTIONS },
    { field: "maxSlowdown", ariaLabel: tx("node.maxSlow"), icon: Gauge, numeric: true, options: ASSEMBLE_NARRATED_VIDEO_MAX_SLOWDOWN_OPTIONS },
  ],
  // `edit-image` / `image-to-image` are legacy types folded into `modify-image`
  // (not creatable, never mounted) — no quick-config entry; guard test enforces.
  "modify-image": [imageFormatProviderControl(MODIFY_IMAGE_MODELS, IMAGE_MODEL_ROLE_DEFAULTS.edit)],
  "upscale-image": [upscaleImageProviderControl()],
  "video-to-video": [providerControl(VIDEO_V2V_MODELS, DEFAULT_VIDEO_TO_VIDEO_PROVIDER), v2vResolutionControl(), seedanceDraftControl("v2vResolution", DEFAULT_VIDEO_TO_VIDEO_PROVIDER)],
  // SwitchX (Beeble) — mirrors Generate Video's strip: mode · keyframe (select-only)
  // · resolution · runs. The prompt button + Run come from NodeQuickStrip itself.
  "switchx": [
    {
      field: "alphaMode",
      ariaLabel: tx("node.mode"),
      icon: Wand2,
      options: [
        { value: "auto", label: tx("common.auto"), description: tx("node.alphaAutoDesc") },
        { value: "fill", label: tx("node.alphaFill"), description: tx("node.alphaFillDesc") },
        { value: "select", label: tx("common.select"), description: tx("node.youSupplyAMaskFor") },
        { value: "custom", label: tx("common.custom"), description: tx("node.youSupplyAFullPer") },
      ],
    },
    {
      field: "alphaKeyframeIndex",
      ariaLabel: tx("node.keyframe"),
      icon: Hash,
      numeric: true,
      // Only meaningful in select mode → return [] otherwise so QuickConfigSelect
      // hides the control AND clears the stale value (provider-sync trap fix).
      options: (data) =>
        data.alphaMode === "select"
          ? Array.from({ length: 10 }, (_, i) => ({ value: String(i), label: tx("node.frameN", { n: i }) }))
          : [],
    },
    {
      field: "maxResolution",
      ariaLabel: tx("field.resolution"),
      icon: Maximize2,
      numeric: true,
      options: [
        { value: "1080", label: "1080p" },
        { value: "720", label: "720p" },
      ],
    },
    {
      field: "repeatCount",
      ariaLabel: tx("node.runs"),
      // A cost multiplier (the run's price ×N): never a stranger's choice in an app.
      exposable: false,
      numeric: true,
      options: [
        { value: "1", label: "× 1" },
        { value: "2", label: "× 2" },
        { value: "3", label: "× 3" },
        { value: "4", label: "× 4" },
      ],
    },
  ],
  "extend-video": [extendVideoProviderControl()],
  // A saved node on a model retired from Lip Sync keeps it (named on the
  // trigger, never offered, never snapped to another model and price); its run
  // is refused with the retirement's sentence until the person picks another.
  "lip-sync": [{ ...lipSyncProviderControl(), retainedOptions: RETIRED_LIP_SYNC_OPTIONS }],
  "text-to-speech": [ttsProviderControl()],
  "motion-transfer": [providerControl(MOTION_TRANSFER_MODELS)],
  // ── Suno (model: SunoModel) ──
  "suno-generate": [sunoModelControl(), sunoInstrumentalControl(), sunoVocalControl()],
  "suno-cover": [sunoModelControl()],
  "suno-extend": [sunoModelControl()],
  "suno-mashup": [sunoModelControl()],
  "suno-upload-extend": [sunoModelControl()],
  "suno-add-instrumental": [sunoModelControl()],
  "suno-add-vocals": [sunoModelControl()],
  // Suno Separate's one lever is what it splits into. Lyrics, Style Boost, Replace
  // Section, Music Video and Convert to WAV take no model on the wire (KIE's
  // lyrics / boost-style / replace-section / mp4 / wav endpoints have none), so
  // they have no strip control: a model dropdown there moved nothing.
  "suno-separate": [sunoSeparateTypeControl()],
  // ── LLM-backed (llmModel) ──
  "generate-script": [llmModelControl(), reasoningEffortControl()],
  "qa-check": [llmModelControl(), reasoningEffortControl()],
  "image-to-text": [llmModelControl(), reasoningEffortControl()],
  "describe-to-picker": [visionModelControl(), reasoningEffortControl("describe-to-picker")],
  "image-critic": [llmModelControl(), reasoningEffortControl()],
  // forced-alignment is a fixed ElevenLabs feature (static "elevenlabs-forced-
  // alignment" credit id in forced-alignment-node.tsx) — ForcedAlignmentData
  // forced-alignment is deliberately ABSENT: it's a fixed-price ElevenLabs
  // feature — ForcedAlignmentData has no llmModel/reasoningEffort field, and a
  // model dropdown here wrote a field the node never reads.
  "motion-graphics": [llmModelControl(), reasoningEffortControl()],
  "3d-title": [llmModelControl(), reasoningEffortControl()],
  // Length + aspect sit on the strip like generate-image / generate-video —
  // they are the generation parameters a user reaches for on every run.
  "generate-3d-scene": [llmModelControl(), reasoningEffortControl(), scene3dAspectControl(), scene3dDurationControl()],
  "edit-3d-scene": [llmModelControl(), reasoningEffortControl()],
  // ── Audio / voice (inline-mirrored lists) ──
  "transcribe": [sttProviderControl()],
  // audio-isolation has no strip control: it runs one fixed model, and the
  // provider dropdown it used to show wrote a field the run never read.
  "generate-music": [musicProviderControl()],
  "text-to-audio": [audioSfxProviderControl()],
  "voice-design": [voiceDesignModelControl()],
  // voice-remix has no strip control: its endpoint takes no model, so the
  // model dropdown it used to show wrote a field the run never read.
  "video-upscale": [videoUpscaleProviderControl(), videoUpscaleModeControl(), videoUpscaleResolutionControl()],
  "video-depth": [providerControl(VIDEO_DEPTH_MODELS), videoDepthSizeControl(), videoDepthColormapControl(), videoDepthResolutionControl(), videoDepthSideBySideControl()],
  // ── Language / resolution (other dropdown configs) ──
  "dubbing": [dubbingLanguageControl()],
  // The speech-to-speech model (the run sends `model`); its old Language
  // dropdown wrote `targetLanguage`, which speech-to-speech does not take.
  "voice-changer": [voiceChangerModelControl()],
  "voice-changer-pro": [voiceChangerModelControl()],
  "audio-separation": audioSeparationQuickConfigs(),
  "content-recipe": [contentModelControl("content-recipe")],
  "content-ideas": [contentModelControl("content-ideas")],
  "reference-board": referenceBoardQuickConfigs(),
  "text-to-dialogue": [dialogueProviderControl(), dialogueLanguageControl()],
  "speech-to-video": [speechVideoResControl()],
  // ── Last holdouts (their only configurable field) ──
  "face-swap": [faceSwapProviderControl()],
  // remove-background has no strip control: one fixed model, and the motion
  // dropdown it used to show wrote a field the image node never declared or read.
  "generate-mask": [maskThresholdControl()],
  "video-mask": [videoMaskThresholdControl()],
  "mask-composite": maskCompositeQuickConfigs(),
  // ── Video Analysis — the two "how should this run" levers the config panel
  // exposes: Analysis quality (tier) + best-of-N Result selection. Both are
  // static enums (not provider-dependent), sourced from the SAME shared lists /
  // strings the panel renders so the strip and panel can't drift. `llmModel`
  // holds the TIER string (identical field the panel's quality <Select> writes);
  // `defaultValue: "pro"` makes an unset node show "Pro" without the strip
  // writing anything on mount (QuickConfigSelect skips the snap for unset
  // fields). The optional `analysisFocus` prompt stays reachable via the strip's
  // Prompt button (NODE_PROMPT_FIELDS); the translate-to-English toggles remain
  // in the config panel. Registering here also suppresses the fallback Settings
  // strip button. ──
  "video-analysis": [
    {
      field: "llmModel",
      ariaLabel: tx("vidcfg.analysisQuality"),
      icon: Gauge,
      defaultValue: DEFAULT_VIDEO_ANALYSIS_TIER,
      options: VIDEO_ANALYSIS_TIER_ORDER.map((t) => ({ value: t, label: VIDEO_ANALYSIS_TIER_LABELS[t] })),
    },
  ],
  // ── Reference Sheet — top-level `type` + `skin` (flat fields the strip can
  // address). `aspect`/`withText`/`showLabels` live under `flavour` (nested) so
  // they stay in the config panel. Registering entries also suppresses the
  // fallback "Settings" strip button (the node has its own on-body gear). ──
  "reference-sheet": [
    { field: "type", ariaLabel: tx("cfgext.refSheetSheetType"), icon: LayoutGrid, options: SHEET_TYPES.map((t) => ({ value: t, label: tx(SHEET_TYPE_LABEL_KEYS[t]) })) },
    { field: "skin", ariaLabel: tx("cfgext.refSheetSkinLabel"), icon: Palette, options: SHEET_SKINS.map((s) => ({ value: s, label: tx(SHEET_SKIN_LABEL_KEYS[s]) })) },
  ],
  // ── AI Avatar (HeyGen) ──
  "ai-avatar": [
    {
      // On-node source toggle (catalog avatar vs. raw image). Surfaced here so
      // users can flip to image mode without opening the config panel — the
      // Image input pip's disabled-gate (disabled={avatarSource!=="image"})
      // keys off this same field. Static list lifted to model-options.ts so the
      // panel Source radio and this toggle can't drift.
      field: "avatarSource",
      ariaLabel: tx("inputcfg.source"),
      icon: ImageIcon,
      options: AI_AVATAR_SOURCE_OPTIONS,
    },
    {
      field: "engine",
      ariaLabel: tx("node.engine"),
      icon: Sparkles,
      // Provider-aware: image-source mode has no IV/V engine lever (HeyGen's
      // type:"image" uses its own engine), so return [] there — QuickConfigSelect
      // then hides the control, matching the config panel which gates the engine
      // selector behind avatarSource==="avatar". Returning [] does NOT clear the
      // stored engine here because the engine value is preserved across modes
      // (the data type requires `engine`; image-mode billing pins to avatar-iv via
      // resolveAiAvatarCreditId regardless of the stored value).
      options: (data) =>
        data.avatarSource === "image" ? [] : AI_AVATAR_ENGINE_OPTIONS,
      preserveOnHide: true,
    },
    {
      // Resolution is per-engine but both engines share the same set today.
      // Provider-aware: if a future engine has no resolution lever, return []
      // and QuickConfigSelect hides + clears the stale value automatically.
      field: "resolution",
      ariaLabel: tx("field.resolution"),
      options: (data) =>
        (AI_AVATAR_RESOLUTION_OPTIONS[String(data.engine ?? "avatar-iv")] ??
         AI_AVATAR_RESOLUTION_OPTIONS["avatar-iv"]!) as ReadonlyArray<QuickConfigOption>,
    },
    {
      field: "speechMode",
      ariaLabel: tx("node.mode"),
      options: AI_AVATAR_SPEECH_MODES,
    },
  ],
  // ── Cinematic Avatar (HeyGen type:"cinematic_avatar") ──
  // Prompt-driven generative clip referencing 1–3 avatar looks. No engine /
  // speech / voice lever — just resolution, aspect ratio, and (optional)
  // duration. Option lists are the SAME CINEMATIC_* lists the config panel
  // renders, single-sourced from model-options.ts (mirrors the route Zod enums).
  "cinematic-avatar": [
    {
      field: "resolution",
      ariaLabel: tx("field.resolution"),
      options: CINEMATIC_RESOLUTION_OPTIONS,
    },
    {
      field: "aspectRatio",
      ariaLabel: tx("field.aspectRatio"),
      options: CINEMATIC_ASPECT_RATIO_OPTIONS,
    },
    cinematicDurationControl(),
  ],
  }
}

/** Quick-config controls for a node type (empty array when none registered). */
export function getQuickConfigs(nodeType: string | undefined): ReadonlyArray<NodeQuickConfigControl> {
  if (!nodeType) return []
  const controls = NODE_QUICK_CONFIGS()[nodeType]
  return controls ? controls.map((control) => ({ ...control, nodeType })) : []
}

const NO_NODES: ReadonlyArray<WorkflowNode> = []
const NO_EDGES: ReadonlyArray<WorkflowEdge> = []

const ghostTriggerClass =
  "!h-6 !px-1.5 !gap-1 !border-0 !bg-transparent text-[11px] " +
  "text-neutral-900/85 hover:!bg-black/10 dark:text-white/85 dark:hover:!bg-white/10 " +
  "rounded-md min-w-0 w-auto whitespace-nowrap [&_svg]:!size-3 [&_svg]:opacity-70 " +
  "[&[data-state=open]]:bg-black/10 dark:[&[data-state=open]]:bg-white/10"

/** One inline ghost dropdown in the strip, bound to `data[control.field]`. */
type QuickProps = Parameters<typeof QuickSelect>[0]
export function QuickConfigSelect(props: QuickProps) {
  return props.control.nodeType === "video-analysis" ? <AnalysisSelect {...props}/> : <QuickSelect {...props}/>
}

function AnalysisSelect(props: QuickProps) {
  const access = useAnalysisAccess()
  return <QuickSelect {...props} analysis={access}/>
}

function QuickSelect({
  analysis,
  nodeId,
  control,
  value,
  data,
  disabled,
  onOpenChange,
  wiredFrom,
  ownData,
}: {
  readonly analysis?: ReturnType<typeof useAnalysisAccess>
  readonly nodeId: string
  readonly control: NodeQuickConfigControl
  readonly value: string
  /** Full node data — drives provider-aware option lists (see {@link QuickConfigControl.options}). */
  readonly data: Record<string, unknown>
  readonly disabled?: boolean
  readonly onOpenChange?: (open: boolean) => void
  /** The label of the node that sets this field through a Settings input: the
   *  control shows its value, fixed, and never snaps the node's own field. */
  readonly wiredFrom?: string
  /** The node's own data, when the model in `data` reached it through a Teleport
   *  pair: a value the node holds that this model does not list keeps the name it
   *  has on the node's own model, and is never written: the run takes it as held. */
  readonly ownData?: Record<string, unknown>
}) {
  const t = useT()
  const localizeOption = useLocalizeOptionLabel()
  // Re-render, and rebuild the options, when the deployment's model
  // availability lands (the model menus hide what it denies —
  // resolveQuickConfigOptions). The version is the memo's dependency.
  const availability = useSurfaceAvailability()
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const [customOpen, setCustomOpen] = useState(false)
  // The Select trigger doubles as the popover ANCHOR (not a PopoverTrigger), so
  // Radix treats focus landing on it as "outside" — see onInteractOutside below.
  const anchorRef = useRef<HTMLSpanElement>(null)
  // The custom editor's open state MUST be counted by the host strip exactly
  // like the Select's: NodeQuickStrip pins the hover toolbar only while
  // `openCount > 0`, and choosing "Custom…" closes the Select (count → 0 a
  // macrotask later). Uncounted, the strip unpinned with the cursor still over
  // the just-closed menu, unmounted, and took the freshly opened popover with
  // it — the "shows for a second and hides" report (2026-09-16, verified with a
  // MutationObserver on staging). Reporting +1 here first keeps the count net
  // positive across the hand-off; the popover's own close reports the −1.
  const setCustomOpenCounted = (next: boolean) => {
    setCustomOpen(next)
    onOpenChange?.(next)
  }
  const Icon = control.icon
  // The graph is read only by a control that asks for it (Speaker View's
  // layouts, a ratio read from the wires); every other strip stays off the
  // nodes/edges subscription.
  const readsGraph = control.needsGraph === true || control.readsRunStart === true || (typeof control.readsWires === "function" ? control.readsWires(data) : control.readsWires === true)
  const graphNodes = useWorkflowStore((s) => (readsGraph ? s.nodes : NO_NODES))
  const graphEdges = useWorkflowStore((s) => (readsGraph ? s.edges : NO_EDGES))
  const ctx = useMemo<QuickConfigContext | undefined>(
    () => (readsGraph ? { nodeId, nodes: graphNodes, edges: graphEdges } : undefined),
    [readsGraph, nodeId, graphNodes, graphEdges],
  )
  // An option builder may word its labels by the server's LLM pricing mode (the
  // effort levels): re-resolved when an answer changes it.
  const pricingMode = useLlmPricingMode()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `pricingMode` and `availability` are the versions the resolver reads through
  const baseOptions = useMemo(() => resolveOptions(control, data, ctx), [control, data, ctx, pricingMode, availability])
  // `availability` is the version the note reads through (the route's 4K limit).
  const menuNote = useMemo(() => control.menuNote?.(data, ctx), [control, data, ctx, availability])
  const options = analysis && !analysis.canSmart ? baseOptions.map(o =>
    o.value === "smart" ? { ...o, disabled: true, reason: t("vidcfg.smartLocked") } : o) : baseOptions
  // An LLM model control: each model's estimate beside it (metered pricing
  // only, D7), ONE batch for the list. A model switch here clears Advanced
  // (`additionalClear`), so only the current model is quoted with it.
  const llmNodeType = useWorkflowStore((s) => (control.llmModelPrices ? s.nodes?.find((n) => n.id === nodeId)?.type : undefined))
  const llmFeature = llmNodeType ? llmNodeFeature({ type: llmNodeType, data }) : undefined
  const llmOptionIds = useMemo(() => (llmFeature ? options.map((o) => o.value) : []), [llmFeature, options])
  const llmPrices = useLlmModelPrices(
    llmFeature ?? "",
    llmOptionIds,
    typeof data.reasoningEffort === "string" ? data.reasoningEffort : undefined,
    data.advancedMode === true,
    // The model the node runs now: the stored one, else its feature's default.
    llmFeature ? llmModelFor(llmFeature, typeof data.llmModel === "string" ? data.llmModel : undefined) : undefined,
  )
  const unitShort = t("credits.unitShort")
  const llmPriceOf = (value: string) => llmPickerPriceLabel(llmPrices.get(value), unitShort)
  const range = control.customRange
  const inRange = (v: string): boolean => isInQuickConfigRange(control, v)
  // Unset field → the control's declared default (e.g. gvp aspect "adaptive"),
  // both for the trigger label and for what reads as selected in the menu.
  const heldValue = value !== "" && value != null ? value : (control.defaultFor?.(data) ?? control.defaultValue ?? "")
  // What the run makes of it, where that differs (`shown`): displayed, never written.
  const effectiveValue = control.shown ? control.shown(heldValue, data, ctx) : heldValue
  const fixedReason = control.fixedReason?.(data, ctx)

  // Fail-safe (mirrors the config panels' provider-change snap; valid set is
  // single-sourced from model-options): if the current provider invalidated
  // this field, snap a stale value to the first valid option, or clear it when
  // the provider has no such lever. Keeps the strip from leaving an
  // out-of-range value the route's Zod enum would reject. (For static option
  // lists `options` is a stable ref, so this only runs when `value` changes.)
  // A customRange control accepts ANY in-range numeric — never snap those.
  useEffect(() => {
    if (analysis || wiredFrom !== undefined || ownData) return
    // Hide-only fields (preserveOnHide) keep their stored value across modes;
    // others clear on hide to avoid an out-of-range value the route rejects.
    const patch = quickConfigSnapPatch(control, value, options, data, ctx)
    if (patch) updateNodeData(nodeId, patch)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, options, nodeId, control, updateNodeData, wiredFrom, ownData, data, ctx])

  // No lever for the current provider → render nothing (matches the panel,
  // which hides provider-irrelevant controls).
  if (options.length === 0) return null

  const current = options.find((o) => o.value === effectiveValue)
  const triggerLabel =
    current?.label ??
    // A retired value a saved node keeps (not listed, still runs) → its own name.
    quickConfigRetainedOption(control, effectiveValue)?.label ??
    // A value only the node's own model lists, beside a model from a Teleport pair → its name there.
    (ownData ? resolveOptions(control, ownData, ctx).find((o) => o.value === effectiveValue)?.label : undefined) ??
    // A model the deployment hides from the menu but the node still holds → its own name.
    (listsModels(control) ? allQuickConfigOptions(control, data, ctx).find((o) => o.value === effectiveValue)?.label : undefined) ??
    // In-range custom numeric (customRange) → render it directly ("46s").
    (effectiveValue !== "" && inRange(effectiveValue) ? `${effectiveValue}${range?.unit ?? ""}` : undefined) ??
    // What the run makes, with no row in the menu (Kling 3.0's 4K) → as it is.
    (control.shown && effectiveValue !== "" ? effectiveValue : undefined) ??
    // Fall back to the first option label when the field is unset — avoids
    // a blank dropdown when the node was created before this control existed.
    options[0]?.label ??
    effectiveValue
  const shownLabel = analysis && !current
    ? analysis.isAdmin && Object.hasOwn(VIDEO_ANALYSIS_TIER_LABELS, effectiveValue)
      ? VIDEO_ANALYSIS_TIER_LABELS[effectiveValue as keyof typeof VIDEO_ANALYSIS_TIER_LABELS]
      : t("vidcfg.chooseAnalysis")
    : localizeOption(triggerLabel)
  const CUSTOM = "__custom__"
  const writeValue = (v: string) => updateNodeData(nodeId, quickConfigChoicePatch(control, v, data))
  const draft = inRange(effectiveValue) ? Number(effectiveValue) : range?.min ?? 0
  return (
    <Popover open={customOpen} onOpenChange={setCustomOpenCounted}>
      <PopoverAnchor asChild>
        <span ref={anchorRef} className="inline-flex">
          <Select
            value={current ? effectiveValue : undefined}
            onValueChange={(v) => {
              // The Custom… item never writes — it opens the slider+input
              // popover (the same pair the config panels' Duration field
              // renders) for any in-range manual value.
              if (v === CUSTOM) {
                setCustomOpenCounted(true)
                return
              }
              // A greyed row is explained, never chosen.
              if (options.find((o) => o.value === v)?.disabled) return
              if (analysis) rememberAnalysisMode(analysis.userId, v)
              writeValue(v)
            }}
            // The value it already holds, picked again: that pick too forgets
            // the retired value the node was saved on in this field.
            onRepick={(v) => {
              if (options.find((o) => o.value === v)?.disabled) return
              repickForgets(data, control.field, (patch) => updateNodeData(nodeId, patch))()
            }}
            onOpenChange={onOpenChange}
            disabled={disabled || wiredFrom !== undefined || fixedReason !== undefined}
          >
            <SelectTrigger className={ghostTriggerClass} aria-label={control.ariaLabel} title={wiredFrom !== undefined ? t("node.fromSource", { source: wiredFrom }) : fixedReason ?? control.ariaLabel}>
              {Icon && <Icon />}
              <SelectValue placeholder={shownLabel}>{shownLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent className="node-menu-surface">
              {options.map((o) => {
                const price = llmPriceOf(o.value)
                const priceTag =
                  price ? <span className="ms-2 text-[11px] text-muted-foreground" data-testid={`quick-llm-price-${o.value}`}>{price}</span> : null
                // A greyed row explains itself in place of its description.
                const note = o.disabled ? o.reason : o.description
                return (
                  <SelectItem
                    key={o.value}
                    value={o.value}
                    className={o.disabled ? "text-xs opacity-60 cursor-not-allowed" : "text-xs"}
                    {...(o.disabled ? { "aria-disabled": true, title: o.reason } : {})}
                  >
                    {note ? (
                      <span className="flex flex-col gap-0.5">
                        <span>{localizeOption(o.label)}{priceTag}</span>
                        <span className="text-[11px] leading-tight text-muted-foreground">{note}</span>
                      </span>
                    ) : (
                      <>{localizeOption(o.label)}{priceTag}</>
                    )}
                  </SelectItem>
                )
              })}
              {range && (
                <SelectItem key={CUSTOM} value={CUSTOM} className="text-xs">
                  {t("node.customEllipsis")}
                </SelectItem>
              )}
              {menuNote && (
                <p role="note" className="px-2 py-1.5 text-[11px] leading-tight text-muted-foreground">{menuNote}</p>
              )}
            </SelectContent>
          </Select>
        </span>
      </PopoverAnchor>
      {range && (
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={6}
          className="node-menu-surface w-56 p-3"
          onOpenAutoFocus={(e) => e.preventDefault()}
          // Choosing "Custom…" closes the Select, which returns focus to its
          // trigger. That trigger lives inside PopoverAnchor, not PopoverTrigger,
          // so Radix's non-modal popover reads the focus-in as an OUTSIDE
          // interaction and dismissed the editor one frame after it opened
          // ("shows for a second and hides"). Anchor-internal interactions are
          // never "outside"; everything else (pane click, other controls) still
          // dismisses.
          onInteractOutside={(e) => {
            const target = e.target as Node | null
            if (target && anchorRef.current?.contains(target)) e.preventDefault()
          }}
        >
          <div className="flex flex-col gap-2">
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {control.ariaLabel} — {range.min}–{range.max}
              {range.unit ?? ""}
            </span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={range.min}
                max={range.max}
                step={range.step ?? 1}
                value={draft}
                onChange={(e) => writeValue(e.target.value)}
                className="flex-1 h-1.5 rounded-lg cursor-pointer accent-[#ff0073]"
                aria-label={t("node.customAria", { label: control.ariaLabel })}
              />
              {/* Commits on blur / Enter — clamping per keystroke made "12"
                  untypeable (the "1" snapped to the 4s floor first). */}
              <ClampedNumberInput
                min={range.min}
                max={range.max}
                step={range.step ?? 1}
                value={draft}
                onCommit={(n) => {
                  if (n !== undefined) writeValue(String(n))
                }}
                className="w-16 h-7 text-xs shrink-0"
                aria-label={t("node.customValueAria", { label: control.ariaLabel })}
              />
            </div>
          </div>
        </PopoverContent>
      )}
    </Popover>
  )
}
