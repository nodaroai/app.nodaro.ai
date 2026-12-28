"use client"

import { useLocalizeNodeLabel, useLocalizeHandleLabel, useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { useState, useEffect, useMemo, Suspense } from "react"
import { lazyWithRetry } from "@/lib/lazy-with-retry"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { AspectRatioSelector } from "./aspect-ratio-selector"
import { MIX_DUCK_DEFAULT_AMOUNT } from "@/lib/mix-audio-duck"
import { COMPOSITION_RATIOS, COLLAGE_ASPECT_RATIOS } from "./model-options"
import { CombineTransitionPicker } from "@/lib/picker-ui"
import { AUDIO_CROSSFADE_CURVES, DEFAULT_AUDIO_CROSSFADE_CURVE_ID, clampSmartCutWindow, SMART_CUT_WINDOW_MIN, SMART_CUT_WINDOW_MAX, SMART_CUT_WINDOW_DEFAULT } from "@nodaro/shared/edl"
import {
  CAPTION_LOOK_IDS,
  DEFAULT_CAPTION_LOOK,
  CAPTION_MAX_WORDS_PER_LINE_MIN,
  CAPTION_MAX_WORDS_PER_LINE_MAX,
  CAPTION_LEVER_BOUNDS,
  SUPPORTED_FONT_NAMES,
  type CaptionLookId,
  type CaptionLookLevers,
  type SupportedFontName,
  ALL_CAPTION_STYLES,
  captionsNeedTranscription,
} from "@nodaro/shared/captions"
import { speedRampCreditId, PITCH_TEMPO_LIMITS } from "@nodaro/shared/credits"
import { VIDEO_PRODUCER_TYPES, DYNAMIC_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { CAPTION_TRANSCRIBE_LANES, type CaptionTranscribeLane } from "@nodaro/shared/models"
import { CAPTION_STYLE_LABEL_KEYS } from "./caption-style-labels"
import { splitMediaMinPartSec } from "@nodaro/render-rules"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { useOfferedModels } from "./use-offered-models"
import { addCaptionsEngineHere } from "@/lib/caption-engine"
import { hasCredits } from "@/lib/edition"
import { resolveCaptionPanelLevers } from "../caption-panel-levers"
import { isCloud } from "@/lib/edition"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useCarriedEdges } from "@/hooks/use-carried-edges"
import { WaveformAudioPlayer } from "@/components/audio-player"
import type {
  CombineVideosData,
  ApplyEdlData,
  EditPlanNodeData,
  EditPlanSourceConfig,
  ImageCollageData,
  AddCaptionsData,
  ResizeVideoData,
  TrimAudioData,
  MixAudioData,
  AdjustVolumeData,
  PitchTempoData,
  TrimVideoData,
  ExtractFrameData,
  SpeedRampData,
  LoopVideoData,
  FadeVideoData,
  TranscodeVideoData,
  ManualEditData,
  SocialMediaFormatData,
  SplitMediaData,
  ExtractAudioData,
} from "@/types/nodes"
import type { WorkflowNode } from "@/types/nodes"
import { savedNodeType } from "@/lib/workflow-node"
import { ConnectedMediaList, getSourceThumbnail } from "./connected-media-list"
import { applyMediaOrder } from "@/lib/media-order"
import { isVideoUrl } from "@/lib/media-type"
import { PLATFORM_SPECS, CONTENT_TYPES_BY_PLATFORM, PLATFORM_LABELS, type SocialMediaPlatform } from "@/lib/social-media-specs"
import { PlatformPreview } from "@/components/nodes/platform-preview"
import { Textarea } from "@/components/ui/textarea"
import { MappableField } from "./mappable-field"
import type { ConfigProps } from "./types"
import { wiredInputNodes } from "./helpers"
import { formatNumber } from "@/lib/i18n/format"
import { EdlValidityBadge } from "@/components/inspector/edl-validity-badge"
import { ReplaceRenderNodeAction } from "@/components/editor/replace-render-node-action"
import { rendersNeedingSpeakerView, SPEAKER_VIEW_TYPE } from "@/lib/replace-render-node"
import { useApplyEdlRenders } from "@/hooks/use-apply-edl-renders"
import { RunUpToHereNotice } from "./run-up-to-here-notice"
import { applyEdlRenderSettings } from "@/lib/apply-edl-render-input"
import { loopVideoRepeatCount, loopVideoRepeatCountEdit } from "@/lib/loop-video-count"
import { videoDownloadLinkProps } from "@/lib/video-result-download"
import {
  editPlanModeUnavailableReason,
  refreshEditPlanModesIfStale,
  useEditPlanModes,
  type EditPlanModeUnavailableReason,
} from "@/lib/edit-plan-modes"

// Lazy — pulls @remotion/player + remotion (~63KB gz) out of the editor chunk;
// only fetched when an Add Captions node's config panel is opened.
const CaptionsStylePreview = lazyWithRetry(() =>
  import("../captions-style-preview").then((m) => ({ default: m.CaptionsStylePreview })),
)

const KINETIC_STYLE_FONT_DEFAULT = 64
const STATIC_STYLE_FONT_DEFAULT = 32

// Parallel i18n key maps for the two SHARED constant tables rendered below
// (`CONTENT_TYPES_BY_PLATFORM` and `AUDIO_CROSSFADE_CURVES` both live in
// @nodaro/shared and are read by the backend + package tests). The tables keep
// their English as the source of truth; the pickers translate at render and
// fall back to the table's own label/description for any id added upstream
// before a key exists.
const CONTENT_TYPE_LABEL_KEYS: Record<string, MessageKey | undefined> = {
  "instagram:feed-square": "proccfg.feedSquare10801080",
  "instagram:feed-portrait": "proccfg.feedPortrait10801350",
  "instagram:feed-landscape": "proccfg.feedLandscape1080566",
  "instagram:story-reel": "proccfg.storyReel10801920",
  "tiktok:video": "proccfg.video10801920",
  "x:image-landscape": "proccfg.imageLandscape1200675",
  "x:image-square": "proccfg.imageSquare10801080",
  "x:x-video": "proccfg.video19201080",
  "youtube:short": "proccfg.short10801920",
  "facebook:fb-feed-portrait": "proccfg.feedPortrait10801350",
  "facebook:reel": "proccfg.reel10801920",
  "linkedin:li-image-landscape": "proccfg.imageLandscape1200627",
  "linkedin:li-image-square": "proccfg.imageSquare10801080",
  "linkedin:li-video": "proccfg.video19201080",
  "telegram:message": "proccfg.messageText",
}

const CROSSFADE_CURVE_KEYS: Record<
  string,
  { label: MessageKey; description: MessageKey } | undefined
> = {
  linear: { label: "proccfg.linear", description: "proccfg.straightLineFadeDefaultPredictableBut" },
  "equal-power": { label: "proccfg.equalPower", description: "proccfg.quarterSineKeepsPerceivedLoudnessRoughly" },
  smooth: { label: "proccfg.smoothSine", description: "proccfg.halfSineGentlerThanEqualPower" },
  logarithmic: { label: "proccfg.logarithmic", description: "proccfg.compensatesForTheEarSLogarithmic" },
  exponential: { label: "proccfg.exponential", description: "proccfg.sharpOutSlowInOrVice" },
}

export function CombineVideosConfig({ data, onUpdate, sources }: ConfigProps<CombineVideosData>) {
  const t = useT()
  const localizeOption = useLocalizeOptionLabel()
  // Fail-safe (CLAUDE.md pitfall-5 pattern): the manual trim fields are
  // HIDDEN under the smart methods (2026-07-24 — manual and smart are
  // ALTERNATIVE boundary-cut methods, not layers), so custom manual values
  // lingering from older workflows would invisibly steer the
  // unmatched-boundary fallback. Clear them — the backend's documented
  // defaults (start 1 / end 2) are the fallback under smart methods.
  useEffect(() => {
    if (data.smartCutEnabled && (data.trimStartFrames !== undefined || data.trimEndFrames !== undefined)) {
      onUpdate({ trimStartFrames: undefined, trimEndFrames: undefined })
    }
  }, [data.smartCutEnabled]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <ConnectedMediaList
        sources={sources}
        mediaOrder={data.clipOrder ?? []}
        onUpdateOrder={(order) => onUpdate({ clipOrder: order })}
        mediaType="video"
      />

      <div className="flex flex-col gap-1.5">
        <Label>{t("proccfg.transition")}</Label>
        <CombineTransitionPicker
          value={data.transition}
          onChange={(id) => onUpdate({ transition: id })}
          localizeLabel={localizeOption}
        />
      </div>

      {data.transition !== "cut" && (
        <div>
          <Label htmlFor="transition-duration">
            {t("proccfg.transitionDurationS", { n: data.transitionDuration ?? 0.5 })}
          </Label>
          <Input
            id="transition-duration"
            type="number"
            min={0.1}
            max={2}
            step={0.1}
            value={data.transitionDuration ?? ""}
            onChange={(e) =>
              onUpdate({ transitionDuration: e.target.value === "" ? undefined : parseFloat(e.target.value) })
            }
          />
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label>{t("field.audio")}</Label>
        <Select
          value={data.audioMode ?? "crossfade"}
          onValueChange={(v) => onUpdate({ audioMode: v as CombineVideosData["audioMode"] })}
        >
          <SelectTrigger aria-label={t("field.audio")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="keep">{t("audiocfg.keepOriginal")}</SelectItem>
            <SelectItem value="crossfade">{t("proccfg.crossfade")}</SelectItem>
            <SelectItem value="remove">{t("proccfg.removeAudio")}</SelectItem>
          </SelectContent>
        </Select>
        {(data.audioMode ?? "crossfade") === "crossfade" && (
          <div className="flex flex-col gap-2 ps-3 border-s-2 border-muted-foreground/20">
            <div className="flex flex-col gap-1">
              <Label htmlFor="audio-crossfade-duration" className="text-[11px] text-muted-foreground">
                {t("proccfg.crossfadeDurationSAudioOnly", { n: data.audioCrossfadeDuration ?? data.transitionDuration ?? 0.5 })}
              </Label>
              <Input
                id="audio-crossfade-duration"
                type="number"
                min={0}
                max={5}
                step={0.1}
                className="h-8 text-xs"
                value={data.audioCrossfadeDuration ?? data.transitionDuration ?? 0.5}
                onChange={(e) =>
                  onUpdate({ audioCrossfadeDuration: e.target.value === "" ? undefined : parseFloat(e.target.value) })
                }
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="audio-crossfade-curve" className="text-[11px] text-muted-foreground">
                {t("proccfg.crossfadeCurve")}
              </Label>
              <Select
                value={data.audioCrossfadeCurve ?? DEFAULT_AUDIO_CROSSFADE_CURVE_ID}
                onValueChange={(v) => onUpdate({ audioCrossfadeCurve: v })}
              >
                <SelectTrigger id="audio-crossfade-curve" aria-label={t("proccfg.crossfadeCurve")} className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AUDIO_CROSSFADE_CURVES.map((c) => {
                    const ck = CROSSFADE_CURVE_KEYS[c.id]
                    return (
                      <SelectItem key={c.id} value={c.id} title={ck ? t(ck.description) : c.description}>
                        {ck ? t(ck.label) : c.label}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
      </div>

      {/* BOUNDARY CUT METHOD (2026-07-24): ONE selector so Manual and
          the smart algorithms read as ALTERNATIVES, not layers. Manual =
          exact frame trims (available in every edition). The smart methods
          are Cloud-only (the algorithms live in the private plugins
          package; the backend route rejects them elsewhere) and HIDE the
          manual fields — unmatched boundaries fall back to the DEFAULT
          trims (start 1 / end 2), never to hidden custom values (the
          fail-safe effect above clears any that linger). */}
      {isCloud() && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="boundary-cut-method">{t("proccfg.boundaryCut")}</Label>
          <Select
            value={data.smartCutEnabled ? (data.smartCutMode ?? "best-pair") : "manual"}
            onValueChange={(v) =>
              v === "manual"
                ? onUpdate({ smartCutEnabled: false })
                : onUpdate({
                    smartCutEnabled: true,
                    smartCutMode: v as CombineVideosData["smartCutMode"],
                    trimStartFrames: undefined,
                    trimEndFrames: undefined,
                  })
            }
          >
            <SelectTrigger id="boundary-cut-method" aria-label={t("proccfg.boundaryCutMethod")} className="h-9 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="manual">{t("proccfg.manualTrimAnExactNumberOf")}</SelectItem>
              <SelectItem value="best-pair">{t("proccfg.smartBestPairCutAtThe")}</SelectItem>
              <SelectItem value="preroll-keep-next">{t("proccfg.smartPreRollKeepNextDetect")}</SelectItem>
              <SelectItem value="preroll-keep-prev">{t("proccfg.smartPreRollKeepPrevDetect")}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            {data.smartCutEnabled
              ? t("proccfg.searchesTheWindowsBelowAtEvery")
              : t("proccfg.dropsAFixedNumberOfFrames")}
          </p>
          {(data.smartCutMode === "preroll-keep-prev" || data.smartCutMode === "preroll-keep-next") && data.smartCutEnabled && (
            <p className="text-[11px] text-muted-foreground">
              {t("proccfg.thePreRollMethodsSuitContinuation")}
            </p>
          )}
        </div>
      )}

      {isCloud() && data.smartCutEnabled && (
        <div className="flex flex-col gap-2 ps-3 border-s-2 border-muted-foreground/20">
          <div>
            <Label htmlFor="smart-cut-prev" className="text-[11px] text-muted-foreground">
              {t((data.smartCutFramesPrev ?? SMART_CUT_WINDOW_DEFAULT) === 1 ? "proccfg.searchWindowEndOfPreviousClipOne" : "proccfg.searchWindowEndOfPreviousClip", { n: data.smartCutFramesPrev ?? SMART_CUT_WINDOW_DEFAULT })}
            </Label>
            <Input
              id="smart-cut-prev"
              type="number"
              min={SMART_CUT_WINDOW_MIN}
              max={SMART_CUT_WINDOW_MAX}
              step={1}
              className="h-8 text-xs"
              value={data.smartCutFramesPrev ?? SMART_CUT_WINDOW_DEFAULT}
              onChange={(e) =>
                onUpdate({ smartCutFramesPrev: e.target.value === "" ? undefined : clampSmartCutWindow(parseInt(e.target.value, 10)) })
              }
            />
          </div>
          <div>
            <Label htmlFor="smart-cut-next" className="text-[11px] text-muted-foreground">
              {t((data.smartCutFramesNext ?? SMART_CUT_WINDOW_DEFAULT) === 1 ? "proccfg.searchWindowStartOfNextClipOne" : "proccfg.searchWindowStartOfNextClip", { n: data.smartCutFramesNext ?? SMART_CUT_WINDOW_DEFAULT })}
            </Label>
            <Input
              id="smart-cut-next"
              type="number"
              min={SMART_CUT_WINDOW_MIN}
              max={SMART_CUT_WINDOW_MAX}
              step={1}
              className="h-8 text-xs"
              value={data.smartCutFramesNext ?? SMART_CUT_WINDOW_DEFAULT}
              onChange={(e) =>
                onUpdate({ smartCutFramesNext: e.target.value === "" ? undefined : clampSmartCutWindow(parseInt(e.target.value, 10)) })
              }
            />
          </div>
        </div>
      )}

      {/* Manual trim fields — ONLY for the Manual method (or non-cloud
          builds, where Manual is the only method). Hidden under the smart
          methods per the boundary-cut-method design above. */}
      {(!isCloud() || !data.smartCutEnabled) && (
        <>
          <div>
            <Label htmlFor="trim-end-frames">
              {t("proccfg.trimEachClipEndFramesExcept", { n: data.trimEndFrames ?? 2 })}
            </Label>
            <Input
              id="trim-end-frames"
              type="number"
              min={0}
              max={120}
              step={1}
              value={data.trimEndFrames ?? 2}
              onChange={(e) =>
                onUpdate({ trimEndFrames: e.target.value === "" ? 0 : parseInt(e.target.value, 10) })
              }
            />
          </div>

          <div>
            <Label htmlFor="trim-start-frames">
              {t("proccfg.trimEachClipStartFramesExcept", { n: data.trimStartFrames ?? 1 })}
            </Label>
            <Input
              id="trim-start-frames"
              type="number"
              min={0}
              max={120}
              step={1}
              value={data.trimStartFrames ?? 1}
              onChange={(e) =>
                onUpdate({ trimStartFrames: e.target.value === "" ? 0 : parseInt(e.target.value, 10) })
              }
            />
          </div>
        </>
      )}
    </div>
  )
}

// The explicit lever overrides the config panel reads off node data. The pure
// styling levers apply to EVERY style (subtitle included); `highlightColor` is
// kinetic-only, harmless in the resolved set (subtitle never shows/sets it).
// `look`/`fontSize`/`color`/`position` have their own controls above.
function explicitFromData(data: AddCaptionsData): CaptionLookLevers {
  const e: CaptionLookLevers = {}
  if (data.fontFamily !== undefined) e.fontFamily = data.fontFamily
  if (data.fontWeight !== undefined) e.fontWeight = data.fontWeight
  if (data.strokeColor !== undefined) e.strokeColor = data.strokeColor
  if (data.strokeWidth !== undefined) e.strokeWidth = data.strokeWidth
  if (data.highlightColor !== undefined) e.highlightColor = data.highlightColor
  if (data.uppercase !== undefined) e.uppercase = data.uppercase
  return e
}

const FONT_FAMILY_AUTO = "__auto"
// Sentinel for "no explicit weight" — the look's own weight wins. Written as
// `undefined` into node data (never the sentinel), like FONT_FAMILY_AUTO.
const FONT_WEIGHT_AUTO = "__auto"
/** Every weight the wire accepts, DERIVED from the shared bounds the route Zod
 *  and the render plan enforce (100–900 in 100s — `normalizeCaptionNumericLevers`
 *  snaps to the nearest 100). Offering only 400+ left an authored `fontWeight:
 *  300` showing an EMPTY trigger — a lever that renders and the panel cannot
 *  name — and made the doc's "100–900, in 100s" false. Each weight needs a
 *  `proccfg.fontWeight<N>` label (guard test: caption-font-weights.test.ts). */
export const CAPTION_FONT_WEIGHTS: ReadonlyArray<number> = Array.from(
  { length: (CAPTION_LEVER_BOUNDS.fontWeight.max - CAPTION_LEVER_BOUNDS.fontWeight.min) / 100 + 1 },
  (_, i) => CAPTION_LEVER_BOUNDS.fontWeight.min + i * 100,
)
// Where the slider handle SITS while `positionY` is unset, per named slot —
// display only, so the first drag starts from roughly where the caption already
// is instead of jumping to 0%. The render keeps using the real anchors
// (CAPTION_EDGE_INSET: 12% from the top, 18% from the bottom).
const POSITION_Y_HANDLE_AT: Record<AddCaptionsData["position"], number> = {
  top: 12,
  center: 50,
  bottom: 82,
}

/**
 * A caption number field's value on write: `undefined` when cleared (Auto),
 * never NaN, and clamped to the lever's own bounds. The `min`/`max` attributes
 * are advisory — a browser happily accepts a typed 99 — and the route's Zod is
 * not, so coercing here is what keeps the panel from authoring a value that
 * only fails mid-run, after credits reserve.
 */
export function captionIntField(raw: string, min: number, max: number): number | undefined {
  if (raw === "") return undefined
  const n = parseInt(raw, 10)
  if (Number.isNaN(n)) return undefined
  return Math.min(max, Math.max(min, n))
}

/**
 * Font size WHILE TYPING: the upper bound clamped, the lower one left alone.
 *
 * The full clamp belongs on commit, not on every keystroke: with a minimum of 12
 * the first digit of "24" snaps to 12 and the field reads "124". So the ceiling
 * (the only bound a single keystroke can cross upward) is enforced live and the
 * floor on blur, via `captionIntField` — the panel still never COMMITS a value
 * the route's Zod would 400 on.
 */
export function captionFontSizeDraft(raw: string): number | undefined {
  if (raw === "") return undefined
  const n = parseInt(raw, 10)
  if (Number.isNaN(n)) return undefined
  return Math.min(CAPTION_LEVER_BOUNDS.fontSize.max, n)
}

/** Outline width in px. 0 is a real value ("no outline"); unset follows the look. */
export const CAPTION_STROKE_WIDTH_MAX = 40
// Sentinel for "no look" on a subtitle. A bare subtitle (look === undefined)
// renders PLAIN, not the outline preset — so unlike a kinetic style it needs an
// explicit, re-selectable "none" entry (re-picking the value already shown fires
// no onValueChange, so without this the user couldn't switch back to plain).
const LOOK_NONE = "__none"

/** Add Captions' engines as menu rows, in the lanes' order; the menu offers those the deployment offers (`useOfferedModels`). */
const CAPTION_ENGINE_ROWS: readonly { readonly value: CaptionTranscribeLane }[] = CAPTION_TRANSCRIBE_LANES.map((value) => ({ value }))

/** Each Add Captions engine's name (whisper's says it gives no word timings, which the kinetic styles need). */
const CAPTION_ENGINE_LABEL_KEYS: Readonly<Record<CaptionTranscribeLane, MessageKey>> = {
  whisper: "audiocfg.providerWhisper",
  "incredibly-fast-whisper": "audiocfg.providerIncrediblyFastWhisper",
  "elevenlabs-stt": "audiocfg.providerElevenLabsStt",
  "nemotron-3-5-transcribe": "audiocfg.providerNemotron",
}

export function AddCaptionsConfig({ data, onUpdate, nodeId }: ConfigProps<AddCaptionsData> & { readonly nodeId?: string }) {
  const t = useT()
  // A wired caption plan styles the opening line with Hook Plate and the rest with this node's style.
  const planWired = useCarriedEdges().some((e) => nodeId !== undefined && e.target === nodeId && e.targetHandle === "captionPlan")
  const localizeHandle = useLocalizeHandleLabel()
  const isKinetic = data.style !== "subtitle"
  // Every current style honours the pure styling levers (look / font / uppercase
  // / stroke): kinetic via Remotion, and a `subtitle` now routes to the Remotion
  // SubtitleOverlay when it carries one. Only `highlightColor` + `animate` stay
  // kinetic-only (subtitle has no per-word spoken cursor or motion).
  const takesStylingLevers = isKinetic || data.style === "subtitle"
  function handleStyleChange(next: AddCaptionsData["style"]) {
    const isKineticNext = next !== "subtitle"
    const update: Partial<AddCaptionsData> = { style: next }
    if (isKineticNext && data.fontSize === STATIC_STYLE_FONT_DEFAULT) {
      update.fontSize = KINETIC_STYLE_FONT_DEFAULT
    } else if (!isKineticNext && data.fontSize === KINETIC_STYLE_FONT_DEFAULT) {
      update.fontSize = STATIC_STYLE_FONT_DEFAULT
    }
    onUpdate(update)
  }

  // What the caption will actually render as, so the controls below seed from
  // the RESOLVED look (a control left untouched shows the preset's value; a
  // change becomes an explicit override). Editing here only writes on user
  // interaction, so switching to `clean` still drops the preset's levers.
  // Uses the render's rule (mirror of ffmpeg.ts): a bare `subtitle` seeds from
  // its explicit levers only, never the outline preset — so an untouched
  // subtitle's controls match its plain render.
  const resolved = resolveCaptionPanelLevers(data.style, data.look, explicitFromData(data), data.fontSize ?? KINETIC_STYLE_FONT_DEFAULT)
  // The look's OWN casing, with no explicit lever — what the Uppercase switch
  // would show if it had never been touched. `resolved` cannot answer this: it
  // already folds `data.uppercase` in, so comparing the switch against it
  // compares the switch to itself. Used to write `undefined` (unset) instead of
  // a lever that changes nothing: a persisted `uppercase: false` on a plain
  // subtitle routes it to the pricier Remotion renderer for no visible change.
  const lookUppercase =
    resolveCaptionPanelLevers(data.style, data.look, {}, data.fontSize ?? KINETIC_STYLE_FONT_DEFAULT).uppercase ?? false
  // A free vertical position wins over the named Position slot at render, so the
  // slot is shown muted while one is set (see the Position select below).
  const positionYSet = data.positionY !== undefined
  // Whether this node may transcribe the video's speech (the run's own rule): a
  // `{Label}` reference in the text may resolve to nothing, so only a literal
  // text proves a subtitle's static block.
  const rawText = typeof data.text === "string" ? data.text : undefined
  const mayTranscribe = captionsNeedTranscription({
    style: data.style,
    text: rawText && !/\{[^{}]+\}/.test(rawText) ? rawText : undefined,
    captions: Array.isArray(data.captions) ? data.captions : undefined,
    transcript: data.transcript,
    segments: Array.isArray(data.segments) ? (data.segments as Array<{ text?: unknown; captions?: unknown[] }>) : undefined,
    auto_transcribe: data.autoTranscribe,
  })
  // The engine the run transcribes on: the node's own, else the one the server
  // will take (`addCaptionsEngineHere` — where the deployment restricts models,
  // the first engine it offers). Shown, never written: an unset engine is
  // decided at run. A stored engine the deployment withholds stays listed and
  // shown (`keep`, every model menu's rule) and is refused at run, never swapped.
  const shownEngine = addCaptionsEngineHere(data.transcribeProvider)
  const offeredEngines = useOfferedModels(CAPTION_ENGINE_ROWS, { nodeType: "add-captions", field: "transcribeProvider" }, shownEngine)

  return (
    <div className="flex flex-col gap-3">
      {planWired && <p className="text-xs text-muted-foreground">{t("addCaptions.captionPlanNote")}</p>}
      <div>
        <Label>{t("field.style")}</Label>
        <Select
          value={data.style}
          onValueChange={(v) => handleStyleChange(v as AddCaptionsData["style"])}
        >
          <SelectTrigger aria-label={t("field.style")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {ALL_CAPTION_STYLES.map((style) => <SelectItem key={style} value={style}>{t(CAPTION_STYLE_LABEL_KEYS[style])}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* The engine the node transcribes the video's speech on, while it may
          auto-transcribe: never on a node whose own data supplies the words
          (a subtitle's text, its own captions or transcript). Nemotron 3.5
          Transcribe is priced by the video's started minutes on top of the
          render (decided 2026-11-13). */}
      {mayTranscribe && (
        <div>
          <Label>{t("proccfg.captionEngine")}</Label>
          <Select
            value={shownEngine ?? ""}
            onValueChange={(v) => onUpdate({ transcribeProvider: v as CaptionTranscribeLane })}
          >
            <SelectTrigger aria-label={t("proccfg.captionEngine")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {offeredEngines.map(({ value: lane }) => (
                <SelectItem key={lane} value={lane}>
                  {t(CAPTION_ENGINE_LABEL_KEYS[lane])}{lane === "whisper" ? ` — ${t("audiocfg.noWordTimings")}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {shownEngine === undefined && (
            <p className="mt-1 text-xs text-muted-foreground">{t("proccfg.captionEngineNoneOffered")}</p>
          )}
          {shownEngine === "nemotron-3-5-transcribe" && (
            <p className="mt-1 text-xs text-muted-foreground">{t("proccfg.captionEngineNemotronNote")}</p>
          )}
        </div>
      )}

      {takesStylingLevers && (
        <div>
          <Label>{t("proccfg.look")}</Label>
          <Select
            // Kinetic: unset look ≡ the default (outline) preset. Subtitle: unset
            // look ≡ plain (no preset), so it shows/offers the "none" sentinel.
            value={data.look ?? (isKinetic ? DEFAULT_CAPTION_LOOK : LOOK_NONE)}
            onValueChange={(v) => onUpdate({ look: v === LOOK_NONE ? undefined : (v as CaptionLookId) })}
          >
            <SelectTrigger aria-label={t("proccfg.look")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {!isKinetic && <SelectItem value={LOOK_NONE}>{t("proccfg.lookPlain")}</SelectItem>}
              {CAPTION_LOOK_IDS.map((id) => (
                <SelectItem key={id} value={id}>{t(`proccfg.look_${id}` as MessageKey)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 text-xs text-muted-foreground">{t("proccfg.lookHint")}</p>
        </div>
      )}

      <Suspense fallback={<div className="text-xs text-muted-foreground py-2">{t("proccfg.loadingPreview")}</div>}>
        <CaptionsStylePreview
          style={data.style}
          position={data.position}
          fontSize={data.fontSize}
          color={data.color}
          backgroundColor={data.backgroundColor as string | undefined}
          look={data.look}
          fontFamily={data.fontFamily}
          fontWeight={data.fontWeight}
          strokeColor={data.strokeColor}
          strokeWidth={data.strokeWidth}
          highlightColor={data.highlightColor}
          uppercase={data.uppercase}
          positionY={data.positionY}
          animate={data.animate}
          maxWordsPerLine={data.maxWordsPerLine}
        />
      </Suspense>

      <div>
        <Label>{t("proccfg.position")}</Label>
        <Select value={data.position} onValueChange={(v) => onUpdate({ position: v as AddCaptionsData["position"] })}>
          {/* Muted, not disabled, while a free vertical position is set: the slot
              is still editable (it is what Auto falls back to), it just isn't
              what the render anchors on. */}
          <SelectTrigger aria-label={t("proccfg.position")} className={positionYSet ? "opacity-50" : undefined}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="bottom">{t("proccfg.bottom")}</SelectItem>
            <SelectItem value="top">{t("proccfg.top")}</SelectItem>
            <SelectItem value="center">{t("proccfg.center")}</SelectItem>
          </SelectContent>
        </Select>
        {positionYSet && (
          <p className="mt-1 text-xs text-muted-foreground">{t("proccfg.positionOverridden")}</p>
        )}
      </div>
      {takesStylingLevers && (
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label>{t("proccfg.verticalPosition")}</Label>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground tabular-nums">
                {positionYSet
                  ? t("proccfg.positionYValue", { n: String(data.positionY) })
                  : t("proccfg.leverAuto")}
              </span>
              {positionYSet && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => onUpdate({ positionY: undefined })}
                >
                  {t("proccfg.leverAuto")}
                </Button>
              )}
            </div>
          </div>
          <Slider
            aria-label={t("proccfg.verticalPosition")}
            value={[data.positionY ?? POSITION_Y_HANDLE_AT[data.position] ?? 50]}
            min={0}
            max={100}
            step={1}
            onValueChange={([v]) => onUpdate({ positionY: v })}
            className="w-full"
          />
        </div>
      )}
      <div>
        <Label htmlFor="font-size">{t("proccfg.fontSize")}</Label>
        {/* Bounds from the shared lever table — the same 12–200 the route's Zod
            and the render plan enforce. `min={8}` plus a raw parseInt let the
            panel author a 10 that only failed at generate-time (the orchestrator
            silently coerces the same node to 12 — two engines, one node, two
            answers). Ceiling on every keystroke, floor on commit: see
            captionFontSizeDraft. */}
        <Input id="font-size" type="number"
          min={CAPTION_LEVER_BOUNDS.fontSize.min}
          max={CAPTION_LEVER_BOUNDS.fontSize.max}
          value={data.fontSize ?? ""}
          onChange={(e) => onUpdate({ fontSize: captionFontSizeDraft(e.target.value) })}
          onBlur={(e) => {
            const settled = captionIntField(e.target.value, CAPTION_LEVER_BOUNDS.fontSize.min, CAPTION_LEVER_BOUNDS.fontSize.max)
            if (settled !== data.fontSize) onUpdate({ fontSize: settled })
          }}
        />
      </div>
      <div>
        <Label htmlFor="caption-color">{t("proccfg.color")}</Label>
        <Input id="caption-color" type="color" value={data.color} onChange={(e) => onUpdate({ color: e.target.value })} />
      </div>
      {takesStylingLevers && (
        <>
          <div>
            <Label>{t("proccfg.font")}</Label>
            <Select
              value={data.fontFamily ?? FONT_FAMILY_AUTO}
              onValueChange={(v) => onUpdate({ fontFamily: v === FONT_FAMILY_AUTO ? undefined : (v as SupportedFontName) })}
            >
              <SelectTrigger aria-label={t("proccfg.font")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={FONT_FAMILY_AUTO}>{t("proccfg.fontAuto")}</SelectItem>
                {SUPPORTED_FONT_NAMES.map((f) => (
                  <SelectItem key={f} value={f}>{f}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>{t("proccfg.fontWeight")}</Label>
            <Select
              // Auto ≡ the look's own weight — NOT seeded from `resolved`, so an
              // untouched node keeps following whichever look it carries.
              value={data.fontWeight === undefined ? FONT_WEIGHT_AUTO : String(data.fontWeight)}
              onValueChange={(v) => onUpdate({ fontWeight: v === FONT_WEIGHT_AUTO ? undefined : parseInt(v, 10) })}
            >
              <SelectTrigger aria-label={t("proccfg.fontWeight")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={FONT_WEIGHT_AUTO}>{t("proccfg.fontWeightAuto")}</SelectItem>
                {CAPTION_FONT_WEIGHTS.map((w) => (
                  <SelectItem key={w} value={String(w)}>{t(`proccfg.fontWeight${w}` as MessageKey)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Line grouping — inert on word-pop, which always shows one word. */}
          {data.style !== "word-pop" && (
            <div>
              <Label htmlFor="caption-max-words">{t("proccfg.maxWordsPerLine")}</Label>
              <Input
                id="caption-max-words"
                type="number"
                min={CAPTION_MAX_WORDS_PER_LINE_MIN}
                max={CAPTION_MAX_WORDS_PER_LINE_MAX}
                placeholder={t("proccfg.leverAuto")}
                value={data.maxWordsPerLine ?? ""}
                onChange={(e) => onUpdate({ maxWordsPerLine: captionIntField(e.target.value, CAPTION_MAX_WORDS_PER_LINE_MIN, CAPTION_MAX_WORDS_PER_LINE_MAX) })}
              />
              <p className="mt-1 text-xs text-muted-foreground">{t("proccfg.maxWordsPerLineHint")}</p>
            </div>
          )}
          <div className="flex items-center justify-between">
            <Label htmlFor="caption-uppercase">{t("proccfg.uppercase")}</Label>
            <Switch
              id="caption-uppercase"
              checked={resolved.uppercase ?? false}
              // Back to the look's own casing ⇒ UNSET, not `false`: a no-op
              // lever still counts as a lever for the renderer (and the price).
              onCheckedChange={(v) => onUpdate({ uppercase: v === lookUppercase ? undefined : v })}
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="caption-stroke">{t("proccfg.strokeColor")}</Label>
              {/* A colour input cannot express "unset", so once touched the
                  lever would stay set for good — and on a subtitle whose look
                  draws no outline it is invisible yet still buys the Remotion
                  renderer and its price. Auto hands the colour back to the look,
                  the same affordance the vertical-position slider has. */}
              {data.strokeColor !== undefined && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  aria-label={t("proccfg.strokeColorAuto")}
                  onClick={() => onUpdate({ strokeColor: undefined })}
                >
                  {t("proccfg.leverAuto")}
                </Button>
              )}
            </div>
            <Input id="caption-stroke" type="color"
              value={resolved.strokeColor ?? "#000000"}
              onChange={(e) => onUpdate({ strokeColor: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="caption-stroke-width">{t("proccfg.strokeWidth")}</Label>
            <Input
              id="caption-stroke-width"
              type="number"
              min={0}
              max={CAPTION_STROKE_WIDTH_MAX}
              placeholder={t("proccfg.leverAuto")}
              // `0` is a real value ("no outline"), so captionIntField reads the
              // empty string — never a falsy check, which would swallow it.
              value={data.strokeWidth ?? ""}
              onChange={(e) => onUpdate({ strokeWidth: captionIntField(e.target.value, 0, CAPTION_STROKE_WIDTH_MAX) })}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t("proccfg.strokeWidthHint")}</p>
          </div>
        </>
      )}
      {/* Kinetic-only: spoken-word colour + the per-word motion switch have no
          effect on the static subtitle path (KINETIC_ONLY_CAPTION_LEVER_KEYS). */}
      {isKinetic && (
        <>
          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="caption-highlight">{t("proccfg.highlightColor")}</Label>
              {data.highlightColor !== undefined && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  aria-label={t("proccfg.highlightColorAuto")}
                  onClick={() => onUpdate({ highlightColor: undefined })}
                >
                  {t("proccfg.leverAuto")}
                </Button>
              )}
            </div>
            <Input id="caption-highlight" type="color"
              value={resolved.highlightColor ?? "#FFE600"}
              onChange={(e) => onUpdate({ highlightColor: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="captions-animate" className="text-xs font-medium">
                {t("proccfg.animate")}
              </Label>
              <Switch
                id="captions-animate"
                // Default ON (animated). Store `false` only when turned off, so an
                // untouched node stays byte-identical to a pre-feature workflow.
                checked={data.animate !== false}
                onCheckedChange={(v) => onUpdate({ animate: v ? undefined : false })}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t("proccfg.animateHint")}
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="captions-word-level" className="text-xs font-medium">
                {t("proccfg.wordLevelCaptions")}
              </Label>
              <Switch
                id="captions-word-level"
                // Default ON (word-level) — matches the mapper default. Store
                // `false` only when turned off, so an untouched node stays
                // byte-identical to a pre-feature workflow.
                checked={data.wordLevel !== false}
                onCheckedChange={(v) => onUpdate({ wordLevel: v ? undefined : false })}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t("proccfg.wordLevelCaptionsHint")}
            </p>
          </div>
          <div className="text-xs text-muted-foreground">
            {t("proccfg.kineticStylesRenderViaRemotion5", { handle: localizeHandle("Transcript") })}
          </div>
        </>
      )}
    </div>
  )
}

export function ResizeVideoConfig({ data, onUpdate }: ConfigProps<ResizeVideoData>) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.targetAspectRatio")}</Label>
        <AspectRatioSelector
          options={COMPOSITION_RATIOS}
          value={data.targetAspect}
          onValueChange={(v) => onUpdate({ targetAspect: v as ResizeVideoData["targetAspect"] })}
        />
      </div>
      <div>
        <Label>{t("proccfg.method")}</Label>
        <Select
          value={data.method}
          onValueChange={(v) => onUpdate({ method: v as ResizeVideoData["method"] })}
        >
          <SelectTrigger aria-label={t("proccfg.method")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="crop">{t("audiocfg.crop")}</SelectItem>
            <SelectItem value="pad">{t("proccfg.pad")}</SelectItem>
            <SelectItem value="stretch">{t("proccfg.stretch")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="pad-color">{t("proccfg.padColor")}</Label>
        <Input
          id="pad-color"
          type="color"
          value={data.padColor}
          onChange={(e) => onUpdate({ padColor: e.target.value })}
        />
      </div>
    </div>
  )
}

export function TrimAudioConfig({ data, onUpdate }: ConfigProps<TrimAudioData>) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.audioFormat")}</Label>
        <Select
          value={data.audioFormat}
          onValueChange={(v) => onUpdate({ audioFormat: v as TrimAudioData["audioFormat"] })}
        >
          <SelectTrigger aria-label={t("proccfg.audioFormat2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="mp3">MP3</SelectItem>
            <SelectItem value="wav">WAV</SelectItem>
            <SelectItem value="aac">AAC</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="start-time">{t("proccfg.startTimeSOptional")}</Label>
        <Input
          id="start-time"
          type="number"
          min={0}
          step={0.1}
          placeholder="0"
          value={(data.startTime as number | undefined) ?? ""}
          onChange={(e) => onUpdate({ startTime: e.target.value ? parseFloat(e.target.value) : undefined })}
        />
      </div>
      <div>
        <Label htmlFor="end-time">{t("proccfg.endTimeSOptional")}</Label>
        <Input
          id="end-time"
          type="number"
          min={0}
          step={0.1}
          placeholder={t("proccfg.endOfFile")}
          value={(data.endTime as number | undefined) ?? ""}
          onChange={(e) => onUpdate({ endTime: e.target.value ? parseFloat(e.target.value) : undefined })}
        />
      </div>
    </div>
  )
}

export function ApplyEdlConfig({ data, onUpdate, nodeId, nodes, edges }: ConfigProps<ApplyEdlData> & { readonly nodeId?: string }) {
  const t = useT()
  // Every render this node's Run would make now — each with the EDL it reads
  // (what the wired producer holds, or its inline EDL) and its wired sources —
  // judged with Apply EDL's own render rule and the node's settings, as the
  // server will judge the run.
  const renders = useApplyEdlRenders(nodeId)
  const { output, crossfadeMs } = applyEdlRenderSettings(data)
  const settings = useMemo(() => ({ output, crossfadeMs }), [output, crossfadeMs])
  // An edit with layouts or regions is Speaker View's to draw (G1): the badge
  // offers the swap under its issues (U6, SV16 b).
  const hinted = useMemo(() => rendersNeedingSpeakerView(renders, settings), [renders, settings])
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-muted-foreground">
        {t("proccfg.applyEdlHint")}
      </p>
      <EdlValidityBadge
        renders={renders}
        settings={settings}
        action={nodeId && hinted ? <ReplaceRenderNodeAction nodeId={nodeId} toType={SPEAKER_VIEW_TYPE} className="border-t pt-2" /> : undefined}
      />
      {nodeId && <RunUpToHereNotice nodeId={nodeId} nodes={nodes} edges={edges ?? []} />}
      <div>
        <Label>{t("proccfg.applyEdlOutput")}</Label>
        <Select value={data.output ?? "video"} onValueChange={(v) => onUpdate({ output: v as "video" | "audio" })}>
          <SelectTrigger aria-label={t("proccfg.applyEdlOutputMedium")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="video">{t("proccfg.applyEdlVideo")}</SelectItem>
            <SelectItem value="audio">{t("proccfg.applyEdlAudioOnly")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label>{t("proccfg.applyEdlQuality")}</Label>
        <Select value={data.quality ?? "final"} onValueChange={(v) => onUpdate({ quality: v as "proxy" | "final" })}>
          <SelectTrigger aria-label={t("proccfg.applyEdlRenderQuality")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="final">{t("proccfg.applyEdlFinal")}</SelectItem>
            <SelectItem value="proxy">{t("proccfg.applyEdlProxy")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="apply-edl-crossfade">{t("proccfg.applyEdlCrossfade")}</Label>
        <Input
          id="apply-edl-crossfade"
          type="number"
          min={0}
          max={5000}
          step={50}
          value={data.crossfadeMs ?? 0}
          onChange={(e) => onUpdate({ crossfadeMs: Math.max(0, Math.min(5000, parseInt(e.target.value) || 0)) })}
        />
        <p className="text-[11px] text-muted-foreground mt-1">{t("proccfg.applyEdlCrossfadeHint")}</p>
      </div>
    </div>
  )
}

const EDIT_PLAN_ROLES = ["auto", "master-audio", "camera", "wide", "screen"] as const

/** A source's hand-set offset, in seconds (stored as `offsetMs`). A draft is
 *  kept while typing ("-", "1.") and committed on blur / Enter; empty clears
 *  it, so Audio Sync's measurement applies. */
function EditPlanOffsetInput({ offsetMs, onCommit, ariaLabel, placeholder }: {
  offsetMs: number | undefined
  onCommit: (seconds: number | undefined) => void
  ariaLabel: string
  placeholder: string
}) {
  const shown = typeof offsetMs === "number" ? String(offsetMs / 1000) : ""
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    const secs = draft.trim() === "" ? undefined : Number(draft)
    if (secs === undefined) onCommit(undefined)
    else if (Number.isFinite(secs)) onCommit(secs)
    else setDraft(shown)
  }
  return (
    <Input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder={placeholder}
      className="h-7 w-20 text-xs"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit() }}
    />
  )
}

/** Why Trailer is greyed out (round 7, decided 2026-10-06): nodaro.ai needs a
 *  plugin update; a connected self-host waits on nodaro.ai, or could not reach it. */
const TRAILER_UNAVAILABLE_LABEL = {
  "plugin-update": "proccfg.editPlanModeNeedsPluginUpdate",
  "nodaro-unsupported": "proccfg.editPlanModeAvailableOnceNodaro",
  "nodaro-unreachable": "proccfg.editPlanModeNodaroUnreachable",
} as const satisfies Record<EditPlanModeUnavailableReason, string>

/** The notice under a node saved in trailer mode. A self-host's notice is its
 *  reason, as is: neither case is a plugin this install could update. */
const TRAILER_UNAVAILABLE_NOTICE = {
  "plugin-update": "proccfg.editPlanTrailerUnavailable",
  "nodaro-unsupported": "proccfg.editPlanModeAvailableOnceNodaro",
  "nodaro-unreachable": "proccfg.editPlanModeNodaroUnreachable",
} as const satisfies Record<EditPlanModeUnavailableReason, string>

export function EditPlanConfig({ data, onUpdate, sources }: ConfigProps<EditPlanNodeData>) {
  const t = useT()
  const mode = data.mode ?? "tighten"
  useEditPlanModes()
  // The answer can change mid-session (a connected self-host follows nodaro.ai's).
  useEffect(() => {
    void refreshEditPlanModesIfStale()
  }, [])
  const trailerUnavailable = editPlanModeUnavailableReason("trailer")
  const trailerSupported = trailerUnavailable === null
  const sourceConfig = data.sourceConfig ?? {}
  // Only the media wired into the `sources` handle (not the transcript/silence
  // json edges) belongs in the source table.
  const mediaSources = sources.filter((s) => s.targetHandle === "sources")

  const setSourceRole = (nodeId: string, role: string) => {
    const next: Record<string, EditPlanSourceConfig> = { ...sourceConfig }
    const existing = next[nodeId] ?? {}
    if (role === "auto") {
      const { role: _drop, ...rest } = existing
      if (Object.keys(rest).length === 0) delete next[nodeId]
      else next[nodeId] = rest
    } else {
      next[nodeId] = { ...existing, role: role as EditPlanSourceConfig["role"] }
    }
    onUpdate({ sourceConfig: next })
  }

  // A hand-set offset always wins over Audio Sync's measurement (B4).
  const setSourceOffset = (nodeId: string, seconds: number | undefined) => {
    const next: Record<string, EditPlanSourceConfig> = { ...sourceConfig }
    const existing = next[nodeId] ?? {}
    if (seconds === undefined) {
      const { offsetMs: _drop, ...rest } = existing
      if (Object.keys(rest).length === 0) delete next[nodeId]
      else next[nodeId] = rest
    } else {
      next[nodeId] = { ...existing, offsetMs: Math.round(seconds * 1000) }
    }
    onUpdate({ sourceConfig: next })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-muted-foreground">{t("proccfg.editPlanHint")}</p>

      <div>
        <Label>{t("proccfg.editPlanMode")}</Label>
        <Select value={mode} onValueChange={(v) => onUpdate({ mode: v as EditPlanNodeData["mode"] })}>
          <SelectTrigger aria-label={t("proccfg.editPlanModeAria")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="tighten">{t("proccfg.editPlanModeTighten")}</SelectItem>
            <SelectItem value="clips">{t("proccfg.editPlanModeClips")}</SelectItem>
            <SelectItem value="chapters">{t("proccfg.editPlanModeChapters")}</SelectItem>
            {/* Greyed out, with the reason, until the server's plugin plans
                trailers (GET /v1/edit-plan/capabilities; decided 2026-10-06).
                A saved trailer node keeps its mode — the notice below says
                why its run may be refused (on nodaro.ai it is; a self-hosted
                install relays it to nodaro.ai, which may plan it). */}
            <SelectItem value="trailer" disabled={!trailerSupported}>
              {t("proccfg.editPlanModeTrailer")}
              {trailerUnavailable && ` (${t(TRAILER_UNAVAILABLE_LABEL[trailerUnavailable])})`}
            </SelectItem>
          </SelectContent>
        </Select>
        {mode === "trailer" && trailerUnavailable && (
          <p role="status" className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
            {t(TRAILER_UNAVAILABLE_NOTICE[trailerUnavailable])}
          </p>
        )}
      </div>

      <div>
        <Label>{t("proccfg.editPlanTier")}</Label>
        <Select value={data.planTier ?? "standard"} onValueChange={(v) => onUpdate({ planTier: v as EditPlanNodeData["planTier"] })}>
          <SelectTrigger aria-label={t("proccfg.editPlanTierAria")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="economy">{t("proccfg.editPlanTierEconomy")}</SelectItem>
            <SelectItem value="standard">{t("proccfg.editPlanTierStandard")}</SelectItem>
            <SelectItem value="premium">{t("proccfg.editPlanTierPremium")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label htmlFor="edit-plan-instructions">{t("proccfg.editPlanInstructions")}</Label>
        <Textarea
          id="edit-plan-instructions"
          value={data.instructions ?? ""}
          placeholder={t("proccfg.editPlanInstructionsPlaceholder")}
          rows={2}
          onChange={(e) => onUpdate({ instructions: e.target.value })}
        />
      </div>

      <div>
        <Label htmlFor="edit-plan-style-guide">{t("proccfg.editPlanStyleGuide")}</Label>
        <Textarea
          id="edit-plan-style-guide"
          value={data.styleGuide ?? ""}
          placeholder={t("proccfg.editPlanStyleGuidePlaceholder")}
          rows={2}
          onChange={(e) => onUpdate({ styleGuide: e.target.value })}
        />
      </div>

      {mode === "clips" && (
        <>
          <div>
            <Label htmlFor="edit-plan-count">{t("proccfg.editPlanCount")}</Label>
            <Input
              id="edit-plan-count"
              type="number"
              min={1}
              max={50}
              value={data.count ?? ""}
              placeholder={t("proccfg.editPlanCountPlaceholder")}
              onChange={(e) => onUpdate({ count: e.target.value ? Math.max(1, Math.min(50, parseInt(e.target.value) || 1)) : undefined })}
            />
          </div>
          <div>
            <Label htmlFor="edit-plan-target-duration">{t("proccfg.editPlanTargetDuration")}</Label>
            <Input
              id="edit-plan-target-duration"
              type="number"
              min={5}
              max={180}
              value={data.targetDurationSec ?? ""}
              placeholder={t("proccfg.editPlanTargetDurationPlaceholder")}
              onChange={(e) => onUpdate({ targetDurationSec: e.target.value ? Math.max(5, Math.min(180, parseInt(e.target.value) || 5)) : undefined })}
            />
          </div>
        </>
      )}

      {/* Clips and trailer both write the delivery aspect into the EDL
          (`meta.targetAspect`); count and clip length are clips-only. */}
      {(mode === "clips" || mode === "trailer") && (
        <div>
          <Label>{t("proccfg.editPlanTargetAspect")}</Label>
          <Select value={data.targetAspect ?? "none"} onValueChange={(v) => onUpdate({ targetAspect: v === "none" ? undefined : (v as EditPlanNodeData["targetAspect"]) })}>
            <SelectTrigger aria-label={t("proccfg.editPlanTargetAspectAria")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("proccfg.editPlanTargetAspectAny")}</SelectItem>
              <SelectItem value="16:9">16:9</SelectItem>
              <SelectItem value="9:16">9:16</SelectItem>
              <SelectItem value="1:1">1:1</SelectItem>
              <SelectItem value="4:5">4:5</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label>{t("proccfg.editPlanSources")}</Label>
        <ConnectedMediaList
          sources={mediaSources}
          mediaOrder={data.sourceOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ sourceOrder: order })}
          mediaType="any"
          emptyMessage={t("proccfg.editPlanSourcesEmpty")}
          renderRowExtra={(entry) => (
            <div className="flex items-center gap-1.5">
              <Select
                value={sourceConfig[entry.id]?.role ?? "auto"}
                onValueChange={(v) => setSourceRole(entry.id, v)}
              >
                <SelectTrigger aria-label={t("proccfg.editPlanRoleAria")} className="h-7 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {EDIT_PLAN_ROLES.map((r) => (
                    <SelectItem key={r} value={r}>{t(`proccfg.editPlanRole.${r}` as MessageKey)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <EditPlanOffsetInput
                offsetMs={sourceConfig[entry.id]?.offsetMs}
                onCommit={(secs) => setSourceOffset(entry.id, secs)}
                ariaLabel={t("proccfg.editPlanOffsetAria")}
                placeholder={t("proccfg.editPlanOffsetPlaceholder")}
              />
            </div>
          )}
        />
        {mediaSources.length > 0 && (
          <p className="text-[11px] text-muted-foreground">{t("proccfg.editPlanOffsetHint")}</p>
        )}
      </div>
    </div>
  )
}

export function SplitMediaConfig({ data, onUpdate }: ConfigProps<SplitMediaData>) {
  const t = useT()
  const maxSec = data.chunkDuration ?? 10
  // What the run uses: the node's own minimum, else the default — never above the max.
  const minSec = splitMediaMinPartSec(maxSec, data.minPartDuration)
  const partCount = Math.max(data.generatedVideoUrls?.length ?? 0, data.generatedAudioUrls?.length ?? 0)
  const shotsMode = data.mode === "shots"
  const shotOf = (i: number) => data.generatedShots?.[i]
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.splitMode")}</Label>
        <Select value={shotsMode ? "shots" : "duration"} onValueChange={(v) => onUpdate({ mode: v === "shots" ? "shots" : undefined })}>
          <SelectTrigger aria-label={t("proccfg.splitMode")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="duration">{t("proccfg.splitModeDuration")}</SelectItem>
            <SelectItem value="shots">{t("proccfg.splitModeShots")}</SelectItem>
          </SelectContent>
        </Select>
        {shotsMode && <p className="text-[11px] text-muted-foreground mt-1">{t("proccfg.splitModeShotsHint")}</p>}
      </div>
      {!shotsMode && (<>
      <div>
        <Label htmlFor="chunk-duration">{t("proccfg.chunkDurationSeconds")}</Label>
        <Input
          id="chunk-duration"
          type="number"
          min={1}
          step={1}
          value={maxSec}
          onChange={(e) => {
            const next = Math.max(1, parseInt(e.target.value) || 1)
            // A minimum above the new max would be refused — bring it down with it.
            onUpdate(data.minPartDuration !== undefined && data.minPartDuration > next
              ? { chunkDuration: next, minPartDuration: next }
              : { chunkDuration: next })
          }}
        />
      </div>
      <div>
        <Label htmlFor="min-chunk-length">{t("proccfg.minChunkLengthSeconds")}</Label>
        <Input
          id="min-chunk-length"
          type="number"
          min={0}
          max={maxSec}
          step={1}
          value={minSec}
          onChange={(e) => onUpdate({ minPartDuration: Math.min(maxSec, Math.max(0, parseInt(e.target.value) || 0)) })}
        />
        <p className="text-[11px] text-muted-foreground mt-1">{t("proccfg.chunkLengthHint")}</p>
      </div>
      <div>
        <Label>{t("proccfg.audioFormat")}</Label>
        <Select
          value={data.audioFormat ?? "mp3"}
          onValueChange={(v) => onUpdate({ audioFormat: v as "mp3" | "wav" | "aac" })}
        >
          <SelectTrigger aria-label={t("proccfg.audioFormat2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="mp3">MP3</SelectItem>
            <SelectItem value="wav">WAV</SelectItem>
            <SelectItem value="aac">AAC</SelectItem>
          </SelectContent>
        </Select>
      </div>
      </>)}
      {partCount > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("proccfg.outputChunk")}</label>
          <select
            value={data.outputChunkIndex ?? 0}
            onChange={(e) => {
              const val = Number(e.target.value)
              onUpdate({ outputChunkIndex: val })
            }}
            className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          >
            {Array.from({ length: partCount }, (_, i) => {
              const shot = shotOf(i)
              return (
                <option key={i} value={i}>
                  {t("proccfg.chunk", { n: i + 1 })}{shot ? ` (${shot.startSec}s – ${shot.endSec}s)` : ""}
                </option>
              )
            })}
          </select>
          <p className="text-[11px] text-muted-foreground">{t("proccfg.selectWhichChunkToOutputWhen")}</p>
        </div>
      )}
      {(data.generatedAudioUrls?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2 pt-2 border-t border-border">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
              {t("proccfg.audioChunks", { count: data.generatedAudioUrls!.length })}
            </label>
            <button
              type="button"
              className="text-[11px] text-primary-ink hover:underline"
              onClick={() => {
                const allSelected = !data.selectedAudioChunks || data.selectedAudioChunks.length === data.generatedAudioUrls!.length
                onUpdate({ selectedAudioChunks: allSelected ? [] : data.generatedAudioUrls!.map((_, idx) => idx) })
              }}
            >
              {!data.selectedAudioChunks || data.selectedAudioChunks.length === data.generatedAudioUrls!.length ? t("lib.deselectAll") : t("lib.selectAll")}
            </button>
          </div>
          <div className="flex flex-col gap-3 max-h-64 overflow-y-auto">
            {data.generatedAudioUrls!.map((url, i) => (
              <div key={i} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!data.selectedAudioChunks || data.selectedAudioChunks.includes(i)}
                    onChange={(e) => {
                      const current = data.selectedAudioChunks ?? data.generatedAudioUrls!.map((_, idx) => idx)
                      const next = e.target.checked ? [...current, i] : current.filter(x => x !== i)
                      onUpdate({ selectedAudioChunks: next.sort((a, b) => a - b) })
                    }}
                    className="w-3.5 h-3.5"
                  />
                  <span className="text-[11px] text-muted-foreground">{t("proccfg.chunk", { n: i + 1 })}</span>
                  <a /* download-site: a sound part of a split */ href={url} download className="text-[11px] text-primary-ink hover:underline ms-auto" onClick={(e) => e.stopPropagation()}>{t("proccfg.download")}</a>
                </div>
                <WaveformAudioPlayer url={url} variant="compact" className="w-full" />
              </div>
            ))}
          </div>
        </div>
      )}
      {(data.generatedVideoUrls?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2 pt-2 border-t border-border">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
              {t("proccfg.videoChunks", { count: data.generatedVideoUrls!.length })}
            </label>
            <button
              type="button"
              className="text-[11px] text-primary-ink hover:underline"
              onClick={() => {
                const allSelected = !data.selectedVideoChunks || data.selectedVideoChunks.length === data.generatedVideoUrls!.length
                onUpdate({ selectedVideoChunks: allSelected ? [] : data.generatedVideoUrls!.map((_, idx) => idx) })
              }}
            >
              {!data.selectedVideoChunks || data.selectedVideoChunks.length === data.generatedVideoUrls!.length ? t("lib.deselectAll") : t("lib.selectAll")}
            </button>
          </div>
          <div className="flex flex-col gap-3 max-h-64 overflow-y-auto">
            {data.generatedVideoUrls!.map((url, i) => (
              <div key={i} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!data.selectedVideoChunks || data.selectedVideoChunks.includes(i)}
                    onChange={(e) => {
                      const current = data.selectedVideoChunks ?? data.generatedVideoUrls!.map((_, idx) => idx)
                      const next = e.target.checked ? [...current, i] : current.filter(x => x !== i)
                      onUpdate({ selectedVideoChunks: next.sort((a, b) => a - b) })
                    }}
                    className="w-3.5 h-3.5"
                  />
                  <span className="text-[11px] text-muted-foreground">{t("proccfg.chunk", { n: i + 1 })}</span>
                  <ChunkDownloadLink url={url} label={t("proccfg.download")} />
                </div>
                {/* eslint-disable-next-line jsx-a11y/media-has-caption -- a video chunk the node generated; no captions exist for it */}
                <video controls src={url} className="w-full rounded" style={{ maxHeight: '80px' }} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// Extract Audio has no settings — connect a video and run.
export function ExtractAudioConfig(_props: ConfigProps<ExtractAudioData>) {
  const localizeNode = useLocalizeNodeLabel()
  const t = useT()
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      <p>{t("proccfg.extractsTheAudioTrackFromThe")}</p>
      <p className="text-xs">{t("proccfg.noSettingsConnectAVideoTo", { node: localizeNode("Remove Audio") })}</p>
    </div>
  )
}

export function MixAudioConfig({ data, onUpdate, nodes, sources }: ConfigProps<MixAudioData>) {
  const t = useT()
  const edges = useCarriedEdges()
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)

  // Keyed by the node each wire was drawn from (a Teleport Receive's id), showing
  // the node it carries — trackOrder/trackVolumes/duckUnder are saved per wire.
  const connectedNodes: ReadonlyArray<WorkflowNode> = wiredInputNodes(selectedNodeId, edges, nodes ?? [])

  // Apply track order
  const orderedNodes = applyMediaOrder(
    connectedNodes.map((n) => ({ ...n })),
    data.trackOrder ?? [],
  )

  const trackVolumes = data.trackVolumes ?? {}

  // The key track is stored by node id, so reordering the tracks cannot
  // re-point it. One that is no longer connected reads as Off (the run sends
  // no duck for it either).
  const duckKey = orderedNodes.some((n) => n.id === data.duckUnder) ? data.duckUnder : undefined
  const duckAmount = data.duckAmount ?? MIX_DUCK_DEFAULT_AMOUNT

  return (
    <div className="flex flex-col gap-3">
      {connectedNodes.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("proccfg.connectAudioNodesToSetPer")}</p>
      )}
      {connectedNodes.length > 1 && (
        <ConnectedMediaList
          sources={sources}
          mediaOrder={data.trackOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ trackOrder: order })}
          mediaType="audio"
        />
      )}
      <div className="flex flex-col gap-3">
        {orderedNodes.map((node) => {
          const volume = trackVolumes[node.id] ?? 100
          const label = (node.data as Record<string, unknown>)?.label as string ?? savedNodeType(node) ?? node.id
          return (
            <div key={node.id}>
              <div className="flex items-center justify-between mb-1">
                <Label className="text-xs truncate flex-1">{label}</Label>
                <span className="text-xs text-muted-foreground ms-2 tabular-nums">{volume}%</span>
              </div>
              <Input
                type="range"
                min={0}
                max={200}
                step={1}
                value={volume}
                onChange={(e) => onUpdate({
                  trackVolumes: { ...trackVolumes, [node.id]: parseInt(e.target.value, 10) },
                })}
                className="w-full h-2 accent-[#ff0073]"
              />
            </div>
          )
        })}
      </div>
      {orderedNodes.length >= 2 && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div>
            <Label>{t("proccfg.mixDuckUnder")}</Label>
            <Select
              value={duckKey ?? "off"}
              onValueChange={(v) =>
                onUpdate(
                  v === "off"
                    ? { duckUnder: undefined, duckAmount: undefined, endAt: undefined }
                    : { duckUnder: v, duckAmount }
                )
              }
            >
              <SelectTrigger aria-label={t("proccfg.mixDuckUnderAria")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="off">{t("proccfg.mixDuckOff")}</SelectItem>
                {orderedNodes.map((node) => (
                  <SelectItem key={node.id} value={node.id}>
                    {((node.data as Record<string, unknown>)?.label as string) ?? savedNodeType(node) ?? node.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {duckKey && (
            <>
              <p className="text-xs text-muted-foreground">{t("proccfg.mixDuckHint")}</p>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label htmlFor="mix-duck-amount" className="text-xs">{t("proccfg.mixDuckAmount")}</Label>
                  <span className="text-xs text-muted-foreground ms-2 tabular-nums">{duckAmount}%</span>
                </div>
                <Input
                  id="mix-duck-amount"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={duckAmount}
                  onChange={(e) => onUpdate({ duckAmount: parseInt(e.target.value, 10) })}
                  className="w-full h-2 accent-[#ff0073]"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t("proccfg.mixEndAt")}</Label>
                <Select
                  value={data.endAt ?? "longest"}
                  onValueChange={(v) => onUpdate({ endAt: v === "voice" ? "voice" : undefined })}
                >
                  <SelectTrigger aria-label={t("proccfg.mixEndAt")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="longest">{t("proccfg.mixEndAtLongest")}</SelectItem>
                    <SelectItem value="voice">{t("proccfg.mixEndAtVoice")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function AdjustVolumeConfig({ data, onUpdate }: ConfigProps<AdjustVolumeData>) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label htmlFor="volume">{t("proccfg.volume")}</Label>
        <Input
          id="volume"
          type="number"
          min={0}
          max={200}
          value={data.volume ?? ""}
          onChange={(e) => onUpdate({ volume: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
        />
      </div>
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="normalize"
          checked={data.normalize}
          onChange={(e) => onUpdate({ normalize: e.target.checked })}
        />
        <Label htmlFor="normalize">{t("audiocfg.normalize")}</Label>
      </div>
      <div>
        <Label htmlFor="fade-in">{t("proccfg.fadeInS")}</Label>
        <Input
          id="fade-in"
          type="number"
          min={0}
          max={10}
          step={0.1}
          value={data.fadeIn ?? ""}
          onChange={(e) => onUpdate({ fadeIn: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
        />
      </div>
      <div>
        <Label htmlFor="fade-out">{t("proccfg.fadeOutS")}</Label>
        <Input
          id="fade-out"
          type="number"
          min={0}
          max={10}
          step={0.1}
          value={data.fadeOut ?? ""}
          onChange={(e) => onUpdate({ fadeOut: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
        />
      </div>
    </div>
  )
}

/**
 * Pitch & Tempo: semitones, tempo (pitch kept) and formant preservation. On a
 * video input the run fixes tempo at 1× — a stretched soundtrack would no
 * longer match its picture — so the tempo control is disabled with the reason.
 */
export function PitchTempoConfig({ data, onUpdate, sources }: ConfigProps<PitchTempoData>) {
  const t = useT()
  const semitones = data.semitones ?? 0
  const tempo = data.tempo ?? 1
  // The wired source decides; the kind of the last run only stands in when
  // nothing is wired (a rewire from a video to an audio frees tempo at once).
  const wired = sources.filter((s) => s.targetHandle === undefined || s.targetHandle === "in")
  const videoInput =
    wired.length > 0
      ? wired.some(
          (s) =>
            VIDEO_PRODUCER_TYPES.has(s.type) ||
            (DYNAMIC_PRODUCER_TYPES.has(s.type) && (s.nodeData?.lastInputType === "video" || Boolean(s.nodeData?.generatedVideoUrl))),
        )
      : data.lastInputType === "video"
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="pt-semitones">{t("proccfg.ptSemitones")}</Label>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums text-muted-foreground">{semitones > 0 ? `+${semitones}` : semitones}</span>
            {semitones !== 0 && (
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onUpdate({ semitones: 0 })}>
                {t("common.reset")}
              </Button>
            )}
          </div>
        </div>
        <Slider
          id="pt-semitones"
          aria-label={t("proccfg.ptSemitones")}
          value={[semitones]}
          min={PITCH_TEMPO_LIMITS.SEMITONES_MIN}
          max={PITCH_TEMPO_LIMITS.SEMITONES_MAX}
          step={0.1}
          onValueChange={([v]) => onUpdate({ semitones: Math.round(v * 10) / 10 })}
          className="w-full"
        />
        <p className="text-xs text-muted-foreground">{t("proccfg.ptSemitonesHint")}</p>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="pt-tempo">{t("proccfg.ptTempo")}</Label>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums text-muted-foreground">{videoInput ? 1 : tempo}×</span>
            {!videoInput && tempo !== 1 && (
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onUpdate({ tempo: 1 })}>
                {t("common.reset")}
              </Button>
            )}
          </div>
        </div>
        <Slider
          id="pt-tempo"
          aria-label={t("proccfg.ptTempo")}
          value={[videoInput ? 1 : tempo]}
          min={PITCH_TEMPO_LIMITS.TEMPO_MIN}
          max={PITCH_TEMPO_LIMITS.TEMPO_MAX}
          step={0.05}
          disabled={videoInput}
          onValueChange={([v]) => onUpdate({ tempo: Math.round(v * 100) / 100 })}
          className="w-full"
        />
        <p className="text-xs text-muted-foreground">{t(videoInput ? "proccfg.ptTempoVideoLocked" : "proccfg.ptTempoHint")}</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="pt-formants">{t("proccfg.ptPreserveFormants")}</Label>
        <Switch id="pt-formants" checked={data.preserveFormants !== false} onCheckedChange={(v) => onUpdate({ preserveFormants: v })} />
      </div>
      <p className="text-xs text-muted-foreground">{t("proccfg.ptPerMinute")}</p>
    </div>
  )
}

export function TrimVideoConfig({ data, onUpdate }: ConfigProps<TrimVideoData>) {
  const t = useT()
  const mode = data.trimMode ?? "time"
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.trimMode")}</Label>
        <Select value={mode} onValueChange={(v) => onUpdate({ trimMode: v as TrimVideoData["trimMode"] })}>
          <SelectTrigger aria-label={t("proccfg.trimMode2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="time">{t("proccfg.rangeStartEndSeconds")}</SelectItem>
            <SelectItem value="seconds">{t("proccfg.trimEdgesSeconds")}</SelectItem>
            <SelectItem value="keep-first-seconds">{t("proccfg.keepFirstNSeconds")}</SelectItem>
            <SelectItem value="keep-last-seconds">{t("proccfg.keepLastNSeconds")}</SelectItem>
            <SelectItem value="frames">{t("proccfg.trimEdgesFrames")}</SelectItem>
            <SelectItem value="smart-loop-cut">{t("proccfg.smartLoopCut")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {mode !== "smart-loop-cut" && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="trim-lossless-kf"
            checked={data.losslessKeyframe ?? false}
            onChange={(e) => onUpdate({ losslessKeyframe: e.target.checked })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="trim-lossless-kf" className="text-xs">
            {t("proccfg.losslessSnapToKeyframeNoRe")}
          </label>
        </div>
      )}

      {mode === "time" && (
        <>
          <div>
            <Label htmlFor="start-time">{t("proccfg.startTimeS")}</Label>
            <Input
              id="start-time"
              type="number"
              min={0}
              step={0.1}
              value={data.startTime ?? ""}
              onChange={(e) => onUpdate({ startTime: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            />
          </div>
          <div>
            <Label htmlFor="end-time">{t("proccfg.endTimeS")}</Label>
            <Input
              id="end-time"
              type="number"
              min={0}
              step={0.1}
              value={data.endTime ?? ""}
              onChange={(e) => onUpdate({ endTime: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            />
          </div>
        </>
      )}

      {mode === "seconds" && (
        <>
          <div>
            <Label htmlFor="trim-start-seconds">{t("proccfg.trimFromStartS")}</Label>
            <Input
              id="trim-start-seconds"
              type="number"
              min={0}
              step={0.1}
              placeholder="0"
              value={data.trimStartSeconds ?? ""}
              onChange={(e) => onUpdate({ trimStartSeconds: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            />
          </div>
          <div>
            <Label htmlFor="trim-end-seconds">{t("proccfg.trimFromEndS")}</Label>
            <Input
              id="trim-end-seconds"
              type="number"
              min={0}
              step={0.1}
              placeholder="0"
              value={data.trimEndSeconds ?? ""}
              onChange={(e) => onUpdate({ trimEndSeconds: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            />
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug">
            {t("proccfg.secondsMirrorOfTheFramesMode")}
          </p>
        </>
      )}

      {mode === "keep-first-seconds" && (
        <>
          <div>
            <Label htmlFor="keep-first-seconds">{t("proccfg.keepFirstS")}</Label>
            <Input
              id="keep-first-seconds"
              type="number"
              min={0.1}
              step={0.1}
              placeholder="10"
              value={data.keepFirstSeconds ?? ""}
              onChange={(e) => onUpdate({ keepFirstSeconds: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            />
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug">
            {t("proccfg.outputIsTheFirstNSeconds")}
          </p>
        </>
      )}

      {mode === "keep-last-seconds" && (
        <>
          <div>
            <Label htmlFor="keep-last-seconds">{t("proccfg.keepLastS")}</Label>
            <Input
              id="keep-last-seconds"
              type="number"
              min={0.1}
              step={0.1}
              placeholder="10"
              value={data.keepLastSeconds ?? ""}
              onChange={(e) => onUpdate({ keepLastSeconds: e.target.value === "" ? undefined : parseFloat(e.target.value) })}
            />
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug">
            {t("proccfg.outputIsTheLastNSeconds")}
          </p>
        </>
      )}

      {mode === "frames" && (
        <>
          <div>
            <Label htmlFor="trim-start-frames">{t("proccfg.trimFromStartFrames")}</Label>
            <Input
              id="trim-start-frames"
              type="number"
              min={0}
              step={1}
              placeholder="0"
              value={data.trimStartFrames ?? ""}
              onChange={(e) => onUpdate({ trimStartFrames: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
          </div>
          <div>
            <Label htmlFor="trim-end-frames">{t("proccfg.trimFromEndFrames")}</Label>
            <Input
              id="trim-end-frames"
              type="number"
              min={0}
              step={1}
              placeholder="0"
              value={data.trimEndFrames ?? ""}
              onChange={(e) => onUpdate({ trimEndFrames: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug">
            {t("proccfg.theWorkerProbesTheSourceS")}
          </p>
        </>
      )}

      {mode === "smart-loop-cut" && (
        <>
          <div>
            <Label htmlFor="smart-lookback">{t("proccfg.lookbackWindowFrames")}</Label>
            <Input
              id="smart-lookback"
              type="number"
              min={2}
              max={64}
              step={1}
              placeholder="16"
              value={data.smartLoopCutLookback ?? ""}
              onChange={(e) => onUpdate({ smartLoopCutLookback: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug">
            {t("proccfg.picksTheTrailingFrameClosestTo")}
          </p>
        </>
      )}

      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="outputSilentVideo"
          checked={data.outputSilentVideo ?? false}
          onChange={(e) => onUpdate({ outputSilentVideo: e.target.checked })}
          className="w-4 h-4"
        />
        <label htmlFor="outputSilentVideo" className="text-xs text-muted-foreground">{t("proccfg.outputSilentVideo")}</label>
      </div>
    </div>
  )
}

export function ExtractFrameConfig({ data, onUpdate }: ConfigProps<ExtractFrameData>) {
  const t = useT()
  const mode = data.mode || "first"
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label htmlFor="extract-mode">{t("proccfg.frameSelection")}</Label>
        <Select value={mode} onValueChange={(v) => onUpdate({ mode: v as ExtractFrameData["mode"] })}>
          <SelectTrigger id="extract-mode"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="first">{t("proccfg.firstFrame")}</SelectItem>
            <SelectItem value="last">{t("proccfg.lastFrame")}</SelectItem>
            <SelectItem value="timestamp">{t("proccfg.atTimestampS")}</SelectItem>
            <SelectItem value="frame-index">{t("proccfg.frameFromStart")}</SelectItem>
            <SelectItem value="frame-from-end">{t("proccfg.frameFromEnd")}</SelectItem>
            <SelectItem value="keyframe">{t("proccfg.nearestKeyframe")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {(mode === "timestamp" || mode === "keyframe") && (
        <div>
          <Label htmlFor="extract-timestamp">
            {mode === "keyframe" ? t("proccfg.seekToSeconds") : t("proccfg.timestampSeconds")}
          </Label>
          <Input
            id="extract-timestamp"
            type="number"
            min={0}
            step={0.1}
            value={data.timestamp ?? 0}
            onChange={(e) => onUpdate({ timestamp: e.target.value === "" ? 0 : parseFloat(e.target.value) })}
          />
          {mode === "keyframe" && (
            <p className="text-[11px] text-muted-foreground leading-snug mt-1">
              {t("proccfg.snapsToTheNearestKeyframeAt")}
            </p>
          )}
        </div>
      )}
      {mode === "frame-index" && (
        <div>
          <Label htmlFor="extract-frame-index">{t("proccfg.frameIndexFromStart")}</Label>
          <Input
            id="extract-frame-index"
            type="number"
            min={0}
            step={1}
            placeholder="0"
            value={data.frameIndex ?? ""}
            onChange={(e) => onUpdate({ frameIndex: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
          />
          <p className="text-[11px] text-muted-foreground leading-snug mt-1">
            {t("proccfg.0FirstFrameWorkerProbesSource")}
          </p>
        </div>
      )}
      {mode === "frame-from-end" && (
        <div>
          <Label htmlFor="extract-frames-from-end">{t("proccfg.framesBackFromEnd")}</Label>
          <Input
            id="extract-frames-from-end"
            type="number"
            min={0}
            step={1}
            placeholder="0"
            value={data.framesFromEnd ?? ""}
            onChange={(e) => onUpdate({ framesFromEnd: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
          />
          <p className="text-[11px] text-muted-foreground leading-snug mt-1">
            {t("proccfg.0LastFrame1SecondTo")}
          </p>
        </div>
      )}
    </div>
  )
}

export function SpeedRampConfig({ data, onUpdate }: ConfigProps<SpeedRampData>) {
  const t = useT()
  const speedLabel = data.speed === 1 ? t("proccfg.1xNormal") : data.speed < 1 ? t("proccfg.xSlowMo", { speed: data.speed }) : t("proccfg.xFast", { speed: data.speed })
  // Resolve effective audio mode for the UI, honoring the legacy adjustAudio shim.
  const audioMode: "pitch-preserve" | "pitch-shift" | "drop" =
    data.audioMode ?? (data.adjustAudio === false ? "drop" : "pitch-preserve")
  const quality = data.quality ?? "fast"
  // Live prices for both tiers (the ids the route and the orchestrator reserve).
  const fastCredits = useModelCredits(speedRampCreditId("fast"), 20)
  const smoothCredits = useModelCredits(speedRampCreditId("smooth"), 50)
  const reverse = data.reverse ?? false
  const ramps = data.ramps ?? []
  const usingRamps = ramps.length > 0

  function updateRamp(index: number, patch: Partial<{ start: number; end: number; speed: number }>) {
    const next = ramps.map((r, i) => (i === index ? { ...r, ...patch } : r))
    onUpdate({ ramps: next })
  }
  function addRamp() {
    const last = ramps[ramps.length - 1]
    const start = last ? last.end : 0
    onUpdate({ ramps: [...ramps, { start, end: start + 1, speed: 0.5 }] })
  }
  function removeRamp(index: number) {
    onUpdate({ ramps: ramps.filter((_, i) => i !== index) })
  }

  return (
    <div className="flex flex-col gap-3">
      {!usingRamps && (
        <div>
          <Label htmlFor="speed">{t("proccfg.speed", { label: speedLabel })}</Label>
          <input
            id="speed"
            type="range"
            min={0.1}
            max={10.0}
            step={0.05}
            value={data.speed}
            onChange={(e) => onUpdate({ speed: parseFloat(e.target.value) })}
            className="w-full h-2 rounded-lg appearance-none cursor-pointer accent-[#ff0073] bg-[#F8FAFC] dark:bg-[#121212]"
          />
          <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
            <span>{t("proccfg.x", { n: 0.1 })}</span>
            <span>{t("proccfg.x", { n: 1 })}</span>
            <span>{t("proccfg.x", { n: 10 })}</span>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="speed-reverse"
          checked={reverse}
          onChange={(e) => onUpdate({ reverse: e.target.checked })}
        />
        <Label htmlFor="speed-reverse">{t("proccfg.reversePlayback")}</Label>
      </div>

      <div>
        <Label>{t("field.audio")}</Label>
        <Select
          value={audioMode}
          onValueChange={(v) => onUpdate({
            audioMode: v as "pitch-preserve" | "pitch-shift" | "drop",
            adjustAudio: undefined,
          })}
        >
          <SelectTrigger aria-label={t("proccfg.audioMode")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="pitch-preserve">{t("proccfg.pitchPreservedNaturalVoice")}</SelectItem>
            <SelectItem value="pitch-shift">{t("proccfg.pitchShiftedChipmunkGiant")}</SelectItem>
            <SelectItem value="drop">{t("proccfg.dropAudio")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label>{t("proccfg.frameQuality")}</Label>
        <Select value={quality} onValueChange={(v) => onUpdate({ quality: v as "fast" | "smooth" })}>
          <SelectTrigger aria-label={t("proccfg.frameQuality")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {/* A price only where there is billing (a community build has none). */}
            <SelectItem value="fast">{hasCredits() ? t("proccfg.fastFrameDuplicateCr", { n: fastCredits }) : t("proccfg.fastFrameDuplicate")}</SelectItem>
            <SelectItem value="smooth">{hasCredits() ? t("proccfg.smoothMotionInterpolationCr", { n: smoothCredits }) : t("proccfg.smoothMotionInterpolation")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("proccfg.smoothSynthesizesInBetweenFramesFor")}
        </p>
      </div>

      <div className="border-t border-border/40 pt-3">
        <div className="flex items-center justify-between mb-2">
          <Label>{t("proccfg.speedRampsVariableSpeed")}</Label>
          <button
            type="button"
            onClick={addRamp}
            className="text-[11px] px-2 py-0.5 rounded bg-[#ff0073]/10 text-primary-ink hover:bg-[#ff0073]/20"
          >
            {t("proccfg.addSegment")}
          </button>
        </div>
        {ramps.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            {t("proccfg.addSegmentsForVariableSpeedE")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {ramps.map((r, i) => (
              <div key={i} className="flex items-center gap-1.5 text-[11px]">
                <span className="text-muted-foreground w-4">{i + 1}</span>
                <input
                  type="number" min={0} step={0.1} value={r.start}
                  onChange={(e) => updateRamp(i, { start: parseFloat(e.target.value) || 0 })}
                  className="w-14 px-1 py-0.5 rounded border bg-background"
                  aria-label={t("proccfg.segmentStart", { n: i + 1 })}
                />
                <span className="text-muted-foreground">→</span>
                <input
                  type="number" min={0} step={0.1} value={r.end}
                  onChange={(e) => updateRamp(i, { end: parseFloat(e.target.value) || 0 })}
                  className="w-14 px-1 py-0.5 rounded border bg-background"
                  aria-label={t("proccfg.segmentEnd", { n: i + 1 })}
                />
                <span className="text-muted-foreground">{t("proccfg.s")}</span>
                <input
                  type="number" min={0.05} max={100} step={0.05} value={r.speed}
                  onChange={(e) => updateRamp(i, { speed: parseFloat(e.target.value) || 1 })}
                  className="w-14 px-1 py-0.5 rounded border bg-background"
                  aria-label={t("proccfg.segmentSpeed", { n: i + 1 })}
                />
                <span className="text-muted-foreground">x</span>
                <button
                  type="button" aria-label={t("proccfg.removeSegment", { n: i + 1 })}
                  onClick={() => removeRamp(i)}
                  className="ms-auto text-muted-foreground hover:text-red-500"
                >×</button>
              </div>
            ))}
            <p className="text-[11px] text-muted-foreground">
              {t("proccfg.audioIsDroppedWhileRampsAre")}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

export function LoopVideoConfig({ data, onUpdate }: ConfigProps<LoopVideoData>) {
  const t = useT()
  const mode = data.mode ?? "repeat"
  // The count every run reads (an older node's `loops` included); an edit writes the current field and clears `loops`.
  const repeatCount = loopVideoRepeatCount(data)
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("field.mode")}</Label>
        <Select value={mode} onValueChange={(v) => onUpdate({ mode: v as LoopVideoData["mode"] })}>
          <SelectTrigger aria-label={t("proccfg.loopMode")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="repeat">{t("proccfg.repeatNTimes")}</SelectItem>
            <SelectItem value="duration">{t("proccfg.loopToDuration")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {mode === "repeat" && (
        <div>
          <Label htmlFor="repeat-count">{t("proccfg.repeatX", { n: repeatCount })}</Label>
          <input
            id="repeat-count"
            type="range"
            min={2}
            max={20}
            step={1}
            value={repeatCount}
            onChange={(e) => onUpdate(loopVideoRepeatCountEdit(parseInt(e.target.value, 10)))}
            className="w-full h-2 rounded-lg appearance-none cursor-pointer accent-[#ff0073] bg-[#F8FAFC] dark:bg-[#121212]"
          />
          <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
            <span>{t("proccfg.x", { n: 2 })}</span>
            <span>{t("proccfg.x", { n: 10 })}</span>
            <span>{t("proccfg.x", { n: 20 })}</span>
          </div>
        </div>
      )}

      {mode === "duration" && (
        <div>
          <Label htmlFor="target-duration">{t("proccfg.targetDurationS", { n: data.targetDuration ?? 10 })}</Label>
          <input
            id="target-duration"
            type="range"
            min={1}
            max={300}
            step={1}
            value={data.targetDuration ?? 10}
            onChange={(e) => onUpdate({ targetDuration: parseInt(e.target.value, 10) })}
            className="w-full h-2 rounded-lg appearance-none cursor-pointer accent-[#ff0073] bg-[#F8FAFC] dark:bg-[#121212]"
          />
          <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
            <span>{t("proccfg.s2", { n: 1 })}</span>
            <span>{t("proccfg.s2", { n: 150 })}</span>
            <span>{t("proccfg.s2", { n: 300 })}</span>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        {mode === "repeat"
          ? t("proccfg.theInputVideoWillBeRepeated")
          : t("proccfg.theInputVideoWillLoopUntil")}
      </p>

      <div className="flex flex-col gap-1.5 pt-2 border-t border-border">
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            id="loop-video-smart-cut-pre"
            checked={data.smartLoopCutBeforeRepeat ?? false}
            onChange={(e) => onUpdate({ smartLoopCutBeforeRepeat: e.target.checked })}
            className="rounded border-muted-foreground/40"
          />
          <label htmlFor="loop-video-smart-cut-pre" className="text-xs">{t("proccfg.smartCutBeforeLooping")}</label>
        </div>
        <p className="text-[11px] text-muted-foreground px-1 leading-snug">
          {t("proccfg.trimsTheInputClipToIts")}
        </p>
        {data.smartLoopCutBeforeRepeat && (
          <div>
            <Label htmlFor="loop-video-smart-lookback" className="text-xs">{t("proccfg.lookbackWindowFrames")}</Label>
            <Input
              id="loop-video-smart-lookback"
              type="number"
              min={2}
              max={64}
              step={1}
              placeholder="16"
              value={data.smartLoopCutLookback ?? ""}
              onChange={(e) => onUpdate({ smartLoopCutLookback: e.target.value === "" ? undefined : parseInt(e.target.value, 10) })}
            />
          </div>
        )}
      </div>
    </div>
  )
}

export function FadeVideoConfig({ data, onUpdate }: { data: FadeVideoData; onUpdate: (patch: Partial<FadeVideoData>) => void }) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.fadeColor")}</Label>
        <Select value={data.color ?? "black"} onValueChange={(v) => onUpdate({ color: v as "black" | "white" })}>
          <SelectTrigger aria-label={t("proccfg.fadeColor2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="black">{t("proccfg.black")}</SelectItem>
            <SelectItem value="white">{t("proccfg.white")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="fade-in-toggle"
          checked={data.fadeIn !== false}
          onChange={(e) => onUpdate({ fadeIn: e.target.checked })}
          className="accent-[#ff0073]"
        />
        <Label htmlFor="fade-in-toggle" className="mb-0">{t("proccfg.fadeIn")}</Label>
      </div>
      {data.fadeIn !== false && (
        <div>
          <Label htmlFor="fade-in-dur">{t("proccfg.durationS", { n: data.fadeInDuration ?? 0.5 })}</Label>
          <input
            id="fade-in-dur"
            type="range"
            min={0.1}
            max={3}
            step={0.1}
            value={data.fadeInDuration ?? 0.5}
            onChange={(e) => onUpdate({ fadeInDuration: parseFloat(e.target.value) })}
            className="w-full h-2 rounded-lg appearance-none cursor-pointer accent-[#ff0073] bg-[#F8FAFC] dark:bg-[#121212]"
          />
          <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
            <span>{t("proccfg.s2", { n: 0.1 })}</span>
            <span>{t("proccfg.s2", { n: 1.5 })}</span>
            <span>{t("proccfg.s2", { n: 3 })}</span>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="fade-out-toggle"
          checked={data.fadeOut !== false}
          onChange={(e) => onUpdate({ fadeOut: e.target.checked })}
          className="accent-[#ff0073]"
        />
        <Label htmlFor="fade-out-toggle" className="mb-0">{t("proccfg.fadeOut")}</Label>
      </div>
      {data.fadeOut !== false && (
        <div>
          <Label htmlFor="fade-out-dur">{t("proccfg.durationS", { n: data.fadeOutDuration ?? 0.5 })}</Label>
          <input
            id="fade-out-dur"
            type="range"
            min={0.1}
            max={3}
            step={0.1}
            value={data.fadeOutDuration ?? 0.5}
            onChange={(e) => onUpdate({ fadeOutDuration: parseFloat(e.target.value) })}
            className="w-full h-2 rounded-lg appearance-none cursor-pointer accent-[#ff0073] bg-[#F8FAFC] dark:bg-[#121212]"
          />
          <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
            <span>{t("proccfg.s2", { n: 0.1 })}</span>
            <span>{t("proccfg.s2", { n: 1.5 })}</span>
            <span>{t("proccfg.s2", { n: 3 })}</span>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        {t("proccfg.applyFadeInOutTransitionsTo")}
      </p>
    </div>
  )
}

export function TranscodeVideoConfig({ data, onUpdate }: ConfigProps<TranscodeVideoData>) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const [showAdvanced, setShowAdvanced] = useState(false)
  const isDefault = data.codec === "h264" && (data.crf ?? 23) === 23 && data.resolution === "original" && data.audioBitrate === "128k"

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {t("proccfg.autoTranscodesVideoToBrowserPhone")}
      </p>

      <button
        type="button"
        onClick={() => setShowAdvanced((v) => !v)}
        className="flex items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className={cn("w-3 h-3", isRtl && "rotate-180")} />}
        {t("proccfg.advancedSettings")}{t("common.fragmentGap")}{isDefault && t("proccfg.usingDefaults")}
      </button>

      {showAdvanced && (
        <div className="flex flex-col gap-3 ps-1 border-s-2 border-muted-foreground/10 ms-1">
          <div>
            <Label>{t("proccfg.codec")}</Label>
            <Select
              value={data.codec ?? "h264"}
              onValueChange={(v) => onUpdate({ codec: v as TranscodeVideoData["codec"] })}
            >
              <SelectTrigger aria-label={t("proccfg.codec")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="h264">{t("proccfg.h264Recommended")}</SelectItem>
                <SelectItem value="h265">H.265 (HEVC)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="transcode-crf">{t("proccfg.qualityCrf", { n: data.crf ?? 23 })}</Label>
            <input
              id="transcode-crf"
              type="range"
              min={0}
              max={51}
              step={1}
              value={data.crf ?? 23}
              onChange={(e) => onUpdate({ crf: parseInt(e.target.value, 10) })}
              className="w-full h-2 rounded-lg appearance-none cursor-pointer accent-[#ff0073] bg-[#F8FAFC] dark:bg-[#121212]"
            />
            <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
              <span>{t("proccfg.0Best")}</span>
              <span>{t("proccfg.23Default")}</span>
              <span>{t("proccfg.51Worst")}</span>
            </div>
          </div>

          <div>
            <Label>{t("field.resolution")}</Label>
            <Select
              value={data.resolution ?? "original"}
              onValueChange={(v) => onUpdate({ resolution: v as TranscodeVideoData["resolution"] })}
            >
              <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="original">{t("proccfg.original")}</SelectItem>
                <SelectItem value="1080p">1080p</SelectItem>
                <SelectItem value="720p">720p</SelectItem>
                <SelectItem value="480p">480p</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label>{t("proccfg.audioBitrate")}</Label>
            <Select
              value={data.audioBitrate ?? "128k"}
              onValueChange={(v) => onUpdate({ audioBitrate: v as TranscodeVideoData["audioBitrate"] })}
            >
              <SelectTrigger aria-label={t("proccfg.audioBitrate2")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="128k">{t("proccfg.128KbpsDefault")}</SelectItem>
                <SelectItem value="192k">192 kbps</SelectItem>
                <SelectItem value="256k">256 kbps</SelectItem>
                <SelectItem value="320k">320 kbps</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
    </div>
  )
}

/** Per-image size hint options — wire values 0–3 (see ImageCollageData.imageSizeBySource). */
function COLLAGE_SIZE_OPTIONS() {
  return [
  { value: 0, label: tx("imgcfg.styleAuto") },
  { value: 1, label: tx("proccfg.big") },
  { value: 2, label: tx("proccfg.med") },
  { value: 3, label: tx("proccfg.small") },
] as const
}

export function ImageCollageConfig({ data, onUpdate, sources }: ConfigProps<ImageCollageData>) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground px-1">
        {t("proccfg.arrangesEveryConnectedImageIntoOne")}
      </p>
      <div>
        <Label>{t("proccfg.layout")}</Label>
        <Select
          value={data.layout ?? "smart"}
          onValueChange={(v) => onUpdate({ layout: v as ImageCollageData["layout"] })}
        >
          <SelectTrigger aria-label={t("proccfg.layout")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="smart">{t("proccfg.smartJustifiedAspectAware")}</SelectItem>
            <SelectItem value="grid">{t("proccfg.gridUniformCells")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <Label htmlFor="collage-numbered" className="text-xs font-medium">
            {t("proccfg.numberImagesStoryboard")}
          </Label>
          <Switch
            id="collage-numbered"
            checked={!!data.numbered}
            // `undefined` rather than `false` when off, so a node that never
            // touched this stays byte-identical to a pre-feature workflow.
            onCheckedChange={(v) => onUpdate({ numbered: v ? true : undefined })}
          />
        </div>
        <p className="text-[11px] text-muted-foreground">
          {t("proccfg.123AtEachImage")}
        </p>
      </div>
      <div>
        <Label>{t("proccfg.badgeCorner")}</Label>
        <Select
          value={data.badgePosition === "top-right" ? "top-right" : "top-left"}
          // Top-left is the default: store `undefined` for it so a node that never
          // touched this stays byte-identical to a pre-feature workflow.
          onValueChange={(v) => onUpdate({ badgePosition: v === "top-right" ? "top-right" : undefined })}
        >
          <SelectTrigger aria-label={t("proccfg.badgeCorner")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="top-left">{t("proccfg.topLeftStoryboardConvention")}</SelectItem>
            <SelectItem value="top-right">{t("proccfg.topRight")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("proccfg.whereTheNumberAndLabelSit")}
        </p>
      </div>
      {sources.length > 0 && (
        <div>
          {/* ONE sortable list for both concerns: drag rows to set the collage
              order (persisted as imageOrder — the `in` handle's parallel order
              field, cleared when the handle popover reorders edges), and pick
              each input's size hint on the row's second line. The collage
              accepts ANY image producer, so the accepted set is simply every
              connected source (the handle's accepts-gate already filtered),
              with a generic generated-image thumbnail fallback for types the
              default resolver doesn't know (extract-frame, modify-image, …). */}
          <ConnectedMediaList
            sources={sources}
            mediaOrder={data.imageOrder ?? []}
            onUpdateOrder={(order) => onUpdate({ imageOrder: order })}
            acceptedTypes={new Set(sources.map((s) => s.type))}
            mediaType="image"
            emptyMessage={t("proccfg.connect2ImageProducersToArrange")}
            thumbnailFor={(s) => {
              const nd = s.nodeData ?? {}
              const results = nd.generatedResults as Array<{ url?: string }> | undefined
              return (
                getSourceThumbnail(s) ??
                results?.[(nd.activeResultIndex as number) ?? 0]?.url ??
                (nd.generatedImageUrl as string | undefined) ??
                (nd.url as string | undefined)
              )
            }}
            renderRowExtra={(entry) => {
              const current = data.imageSizeBySource?.[entry.id] ?? 0
              return (
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    className="flex rounded-md border border-border overflow-hidden w-fit"
                    role="radiogroup"
                    aria-label={t("proccfg.sizeFor", { label: entry.label })}
                  >
                    {COLLAGE_SIZE_OPTIONS().map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={current === opt.value}
                        className={`px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                          current === opt.value
                            ? "bg-cta text-white"
                            : "bg-transparent text-muted-foreground hover:bg-muted"
                        }`}
                        onClick={() =>
                          onUpdate({
                            imageSizeBySource: {
                              ...(data.imageSizeBySource ?? {}),
                              [entry.id]: opt.value,
                            },
                          })
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <Input
                    className="h-6 w-32 text-[11px]"
                    placeholder={t("proccfg.labelOptional")}
                    maxLength={80}
                    aria-label={t("proccfg.labelFor", { label: entry.label })}
                    value={data.imageLabelBySource?.[entry.id] ?? ""}
                    onChange={(e) => {
                      const next = { ...(data.imageLabelBySource ?? {}) }
                      const v = e.target.value
                      if (v) next[entry.id] = v
                      else delete next[entry.id]
                      onUpdate({ imageLabelBySource: next })
                    }}
                  />
                </div>
              )
            }}
          />
          <p className="text-[11px] text-muted-foreground mt-1">
            {(data.layout ?? "smart") === "grid"
              ? t("proccfg.dragToReorderReadingOrderSize")
              : t("proccfg.dragToReorderReadingOrderSizes")}
          </p>
          <p className="text-[11px] text-muted-foreground mt-1">
            {t("proccfg.labelsShowAfterTheNumberE")}
          </p>
        </div>
      )}
      <div>
        <Label>{t("field.aspectRatio")}</Label>
        <AspectRatioSelector
          options={COLLAGE_ASPECT_RATIOS}
          value={data.aspectRatio ?? "4:3"}
          onValueChange={(v) => onUpdate({ aspectRatio: v })}
        />
      </div>
      <div>
        <Label>{t("field.resolution")}</Label>
        <Select
          value={data.resolution ?? "2K"}
          onValueChange={(v) => onUpdate({ resolution: v as ImageCollageData["resolution"] })}
        >
          <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="2K">{t("proccfg.2k2560PxLongEdge")}</SelectItem>
            <SelectItem value="4K">{t("proccfg.4k3840PxLongEdge")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="collage-gap">{t("proccfg.gapPx", { n: data.gap ?? 24 })}</Label>
        <input
          id="collage-gap"
          type="range"
          min={0}
          max={120}
          step={2}
          value={data.gap ?? 24}
          onChange={(e) => onUpdate({ gap: parseInt(e.target.value, 10) })}
          className="w-full accent-[#ff0073]"
        />
      </div>
      <div>
        <Label htmlFor="collage-bg">{t("proccfg.backgroundColor")}</Label>
        <Input
          id="collage-bg"
          type="color"
          value={data.backgroundColor ?? "#ffffff"}
          onChange={(e) => onUpdate({ backgroundColor: e.target.value })}
        />
      </div>
    </div>
  )
}

export function SocialMediaFormatConfig({ data, onUpdate, sources, fieldMappings, onMapField }: ConfigProps<SocialMediaFormatData>) {
  const t = useT()
  const platform = (data.platform ?? "instagram") as SocialMediaPlatform
  const contentTypes = CONTENT_TYPES_BY_PLATFORM[platform] ?? []
  const spec = PLATFORM_SPECS[data.specKey]
  const textLen = (data.formattedText ?? "").length
  const textLimit = spec?.textLimit ?? 2200
  const isOverLimit = textLen > textLimit

  function handlePlatformChange(newPlatform: string) {
    const types = CONTENT_TYPES_BY_PLATFORM[newPlatform as SocialMediaPlatform]
    const firstKey = types?.[0]?.key ?? `${newPlatform}:video`
    const firstSpec = PLATFORM_SPECS[firstKey]
    onUpdate({
      platform: newPlatform,
      specKey: firstKey,
      contentType: firstSpec?.contentType ?? "",
    })
  }

  function handleContentTypeChange(specKey: string) {
    const s = PLATFORM_SPECS[specKey]
    onUpdate({
      specKey,
      contentType: s?.contentType ?? "",
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.platform")}</Label>
        <Select value={platform} onValueChange={handlePlatformChange}>
          <SelectTrigger aria-label={t("proccfg.platform")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(PLATFORM_LABELS) as SocialMediaPlatform[]).map((p) => (
              <SelectItem key={p} value={p}>{PLATFORM_LABELS[p]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label>{t("proccfg.contentType")}</Label>
        <Select value={data.specKey} onValueChange={handleContentTypeChange}>
          <SelectTrigger aria-label={t("proccfg.contentType2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {contentTypes.map((ct) => {
              const labelKey = CONTENT_TYPE_LABEL_KEYS[ct.key]
              return (
                <SelectItem key={ct.key} value={ct.key}>{labelKey ? t(labelKey) : ct.label}</SelectItem>
              )
            })}
          </SelectContent>
        </Select>
      </div>

      {spec && (
        <div className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground space-y-1">
          <div className="flex justify-between"><span>{t("proccfg.dimensions")}</span><span className="font-medium text-foreground">{spec.width}×{spec.height}</span></div>
          <div className="flex justify-between"><span>{t("field.aspectRatio")}</span><span className="font-medium text-foreground">{(spec.width / spec.height).toFixed(2)}:1</span></div>
          {spec.maxDurationSeconds && (
            <div className="flex justify-between"><span>{t("proccfg.maxDuration")}</span><span className="font-medium text-foreground">{t("proccfg.s2", { n: spec.maxDurationSeconds })}</span></div>
          )}
          <div className="flex justify-between"><span>{t("proccfg.textLimit")}</span><span className="font-medium text-foreground">{t("proccfg.chars", { count: formatNumber(spec.textLimit) })}</span></div>
        </div>
      )}

      <PlatformPreview
        platform={platform}
        specKey={data.specKey}
        mediaUrl={data.generatedVideoUrl ?? data.generatedImageUrl}
        isVideo={data.generatedVideoUrl ? isVideoUrl(data.generatedVideoUrl) : false}
        caption={data.formattedText}
        size="lg"
      />

      <div>
        <Label>{t("proccfg.resizeMethod")}</Label>
        <Select value={data.method} onValueChange={(v) => onUpdate({ method: v as SocialMediaFormatData["method"] })}>
          <SelectTrigger aria-label={t("proccfg.resizeMethod2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="crop">{t("proccfg.cropFillCutEdges")}</SelectItem>
            <SelectItem value="pad">{t("proccfg.padFitAddBars")}</SelectItem>
            <SelectItem value="stretch">{t("proccfg.stretchDistort")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {data.method === "pad" && (
        <div>
          <Label htmlFor="smf-pad-color">{t("proccfg.padColor")}</Label>
          <Input
            id="smf-pad-color"
            type="color"
            value={data.padColor}
            onChange={(e) => onUpdate({ padColor: e.target.value })}
          />
        </div>
      )}

      <MappableField
        field="formattedText"
        label={t("proccfg.captionPostText")}
        sources={sources}
        fieldMappings={fieldMappings}
        onMapField={onMapField}
      >
        <div className="flex items-center justify-end mb-1">
          <span className={`text-[11px] font-mono ${isOverLimit ? "text-red-500 font-bold" : "text-muted-foreground"}`}>
            {textLen}/{textLimit}
          </span>
        </div>
        <Textarea
          value={data.formattedText ?? ""}
          onChange={(e) => onUpdate({ formattedText: e.target.value })}
          placeholder={t("proccfg.enterPostTextOptional")}
          className="min-h-[60px] text-xs"
        />
        {isOverLimit && (
          <p className="text-[11px] text-red-500 mt-1">
            {t("proccfg.textExceedsSCharacterLimitBy", { platform: PLATFORM_LABELS[platform], limit: textLimit, over: textLen - textLimit })}
          </p>
        )}
      </MappableField>

      <p className="text-[11px] text-muted-foreground">
        {t("proccfg.ffmpegProcessingReformatsMediaToSpecs", { platform: PLATFORM_LABELS[platform] })}
      </p>
    </div>
  )
}

export function ManualEditConfig({ data, onUpdate }: ConfigProps<ManualEditData>) {
  const t = useT()
  const status = data.executionStatus ?? "idle"
  const mode = data.mode ?? "bypass"
  const editorLoad = data.editorLoad ?? "first"

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("proccfg.runMode")}</Label>
        <Select value={mode} onValueChange={(v) => onUpdate({ mode: v as "bypass" | "wait" })}>
          <SelectTrigger aria-label={t("proccfg.runMode")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="bypass">{t("proccfg.bypassPassThrough")}</SelectItem>
            <SelectItem value="wait">{t("proccfg.waitForEdit")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground mt-1">
          {mode === "bypass" ? t("proccfg.passesInputThroughDuringWorkflowRun") : t("proccfg.pausesWorkflowUntilYouFinishEditing")}
        </p>
      </div>

      <div>
        <Label>{t("proccfg.editorLoad")}</Label>
        <Select value={editorLoad} onValueChange={(v) => onUpdate({ editorLoad: v as "first" | "all" })}>
          <SelectTrigger aria-label={t("proccfg.editorLoad")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="first">{t("proccfg.firstAssetToTimeline")}</SelectItem>
            <SelectItem value="all">{t("proccfg.allAssetsToTimeline")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground mt-1">
          {editorLoad === "first" ? t("proccfg.firstVideoOnTimelineOthersIn") : t("proccfg.allAssetsLoadedToTimelineOn")}
        </p>
      </div>

      {status === "awaiting-user" && (
        <div className="flex items-center gap-2 rounded-md bg-amber-500/10 border border-amber-500/30 px-3 py-2">
          <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
          <span className="text-xs font-medium text-amber-500">{t("proccfg.waitingForYourEdit")}</span>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        {t("proccfg.0CreditsConnectVideosImagesAnd")}
      </p>
    </div>
  )
}

/** A generated video chunk's Download link: a video result, so it goes through the shared download helper. */
function ChunkDownloadLink({ url, label }: { readonly url: string; readonly label: string }) {
  const link = videoDownloadLinkProps(url)
  return (
    <a href={link.href} download={link.download} target={link.target} rel={link.rel} className="text-[11px] text-primary-ink hover:underline ms-auto" onClick={(e) => e.stopPropagation()}>{label}</a>
  )
}
