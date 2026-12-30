/**
 * The choices a model's run cannot be offered because no path of the model's
 * routing can serve them (docs/design/alternate-routes.md, "Choices a route
 * cannot serve"). A deployment's route service says, per model, which values
 * of which settings no path can serve; the host turns that into the hidden
 * choices of the model (backend `lib/route-choices.ts`, the ONE place that
 * decides them) and every surface reads them from there. What a run is judged
 * on, how a request's unset settings are filled and how a request is read are
 * decided here once ({@link routeChoiceJudgedSettings}, {@link routeRequestSettings},
 * {@link routeChoiceAskOf}), for the host and the editor alike.
 *
 * ONE reading, shared by the server (the listings, the quote, every admission)
 * and the editor (which values a dropdown offers, and whether a node holds one
 * it no longer offers): a setting's value is compared as its text
 * ({@link routeChoiceKey}), the way the route's answer is normalized.
 *
 * Nothing here names a route, a supplier or a price. With no hidden choices
 * (no route service, a model whose fallback is the default provider, Community
 * and Business) every function here leaves what it is given as it is.
 */
import { canonicalVideoProvider, explicitFourKOf, SEEDANCE_VIDEO_EDIT_TASK_TYPE, videoAudioIntent, videoToVideoProviderOf } from "@nodaro/shared/models"
import { getModel, pictureOnlyAspectRatioAt, videoRunSendsPicture, isSeedanceDraftCapable, SEEDANCE_DRAFT_FINALIZE_PROVIDER, SEEDANCE_DRAFT_FINALIZE_RESOLUTION, SEEDANCE_DRAFT_RESOLUTION, seedanceDraftFinalizeResolutionOf, type SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"
import { uiAspectRatioFill, uiDurationFill, uiResolutionFill } from "@nodaro/shared/video"
import { FRAME_TARGET_HANDLES, referenceModalityForHandle } from "@nodaro/shared/workflow"
import { EXTEND_VIDEO_DEFAULT_PROVIDER } from "./node-default-models"
import { providerModelOf } from "./provider-model"
import { isRoutableVideoModel, routedPriceHeadOf, routeRequestDefaultsOf } from "./video-routes"

/** The settings a route may be unable to serve, in the platform's own words, in the order a refusal names them. */
export const ROUTE_CHOICE_SETTINGS = ["mode", "input", "resolution", "duration", "aspectRatio", "sound", "referenceTaskType"] as const
export type RouteChoiceSetting = (typeof ROUTE_CHOICE_SETTINGS)[number]

/** The kinds of input a request may carry (setting `input`). */
export const ROUTE_CHOICE_INPUTS = ["first-frame", "last-frame", "reference-image", "reference-video", "reference-audio", "keyframes"] as const
export type RouteChoiceInput = (typeof ROUTE_CHOICE_INPUTS)[number]

/** The values of each setting a model's run is not offered, as their text ({@link routeChoiceKey}). */
export type RouteHiddenChoices = Readonly<Partial<Record<RouteChoiceSetting, readonly string[]>>>

/** One hidden choice a request makes: the setting and its value's text. */
export interface HiddenRouteChoice {
  readonly setting: RouteChoiceSetting
  readonly value: string
}

const SETTINGS: ReadonlySet<string> = new Set(ROUTE_CHOICE_SETTINGS)
const INPUTS: ReadonlySet<string> = new Set(ROUTE_CHOICE_INPUTS)

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * A setting's value as the comparison reads it, or undefined for "not set".
 * Sound is `on` / `off`; a length is its whole seconds, and Auto (`-1`, `auto`)
 * is `auto`; every other value is its text.
 */
export function routeChoiceKey(setting: RouteChoiceSetting, value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (setting === "sound") {
    if (value === true || value === "on" || value === "true") return "on"
    if (value === false || value === "off" || value === "false") return "off"
    return undefined
  }
  if (setting === "duration") {
    if (value === "auto" || value === "Auto") return "auto"
    const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN
    if (!Number.isFinite(n)) return undefined
    return n === -1 ? "auto" : String(n)
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value !== "string") return undefined
  const text = value.trim()
  if (text.length === 0) return undefined
  if (setting === "input" && !INPUTS.has(text)) return undefined
  return text
}

/**
 * The hidden choices an untrusted answer names (a route service's, or the copy
 * an environment published of it), normalized: only the known settings, each
 * value as its text, each once. Null when it names none.
 */
export function parseRouteHiddenChoices(raw: unknown): RouteHiddenChoices | null {
  if (!isRecord(raw)) return null
  const out: Partial<Record<RouteChoiceSetting, string[]>> = {}
  for (const setting of ROUTE_CHOICE_SETTINGS) {
    const values = raw[setting]
    if (!Array.isArray(values)) continue
    const keys = [...new Set(values.map((v) => routeChoiceKey(setting, v)).filter((k): k is string => k !== undefined))]
    if (keys.length > 0) out[setting] = keys
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Whether `value` of `setting` is a hidden choice. False with no hidden choices or an unset value. */
export function isRouteChoiceHidden(hidden: RouteHiddenChoices | null | undefined, setting: RouteChoiceSetting, value: unknown): boolean {
  const list = hidden?.[setting]
  if (!list || list.length === 0) return false
  const key = routeChoiceKey(setting, value)
  return key !== undefined && list.includes(key)
}

/**
 * The node-data field each setting is written in (a quick strip control's
 * `field`, an app's exposed field): one table for the editor's levers and the
 * app input lists the server serves.
 */
export const ROUTE_CHOICE_FIELD_SETTINGS: Readonly<Record<string, RouteChoiceSetting>> = Object.freeze({
  resolution: "resolution",
  duration: "duration",
  aspectRatio: "aspectRatio",
  generateAudio: "sound",
  sound: "sound",
  referenceTaskType: "referenceTaskType",
})

/** The setting a node-data field writes, or undefined for a field no setting names. */
export function routeSettingOfField(field: string): RouteChoiceSetting | undefined {
  return Object.hasOwn(ROUTE_CHOICE_FIELD_SETTINGS, field) ? ROUTE_CHOICE_FIELD_SETTINGS[field] : undefined
}

/** What a run wires into its node (or a request carries), as the choices read it. */
export interface RouteChoiceWiring {
  readonly firstFrame?: boolean
  readonly lastFrame?: boolean
  readonly referenceImages?: number
  readonly referenceVideos?: number
  readonly referenceAudios?: number
  readonly keyframes?: number
}

/** Whether `wiring` sends a picture, a start or end frame or a reference image (`videoRunSendsPicture`); undefined without wiring. */
export function wiringSendsPicture(wiring: RouteChoiceWiring | undefined): boolean | undefined {
  if (!wiring) return undefined
  return videoRunSendsPicture({ frame: wiring.firstFrame === true || wiring.lastFrame === true, referenceImages: wiring.referenceImages ?? 0 })
}

/** The kinds of input `wiring` carries, in the `input` setting's words. */
export function routeChoiceInputs(wiring: RouteChoiceWiring): string[] {
  return [
    ...(wiring.firstFrame ? ["first-frame"] : []),
    ...(wiring.lastFrame ? ["last-frame"] : []),
    ...((wiring.referenceImages ?? 0) > 0 ? ["reference-image"] : []),
    ...((wiring.referenceVideos ?? 0) > 0 ? ["reference-video"] : []),
    ...((wiring.referenceAudios ?? 0) > 0 ? ["reference-audio"] : []),
    ...((wiring.keyframes ?? 0) > 0 ? ["keyframes"] : []),
  ]
}

/** The generation lanes: a request there carries the person's own choices. */
export const ROUTE_CHOICE_GENERATION_LANES: ReadonlySet<string> = new Set(["image-to-video", "text-to-video"])

/**
 * The catalog mode a run makes, by its lane (the job type its run is held
 * under) and what it wires: an extend lane extends and a lip-sync lane syncs
 * lips; on a generation lane a declared edit edits (`v2v`), a declared extend
 * extends, a frame or a reference picture makes a video from a picture (`i2v`),
 * and anything else (words, reference clips or audio) makes one from text
 * (`t2v`). Undefined for a lane no mode names.
 */
export function routeChoiceMode(lane: string | undefined, wiring: RouteChoiceWiring, referenceTaskType?: unknown): string | undefined {
  if (lane === "extend-video") return "extend"
  if (lane === "lip-sync") return "lip-sync"
  if (lane === undefined || !ROUTE_CHOICE_GENERATION_LANES.has(lane)) return undefined
  if (referenceTaskType === "edit") return "v2v"
  if (referenceTaskType === "extend") return "extend"
  return wiring.firstFrame || wiring.lastFrame || (wiring.referenceImages ?? 0) > 0 ? "i2v" : "t2v"
}

/**
 * The node types whose run is a generation request carrying the person's own
 * settings (Generate Video, Image to Video, Text to Video): only their size,
 * length, shape, sound and reference mode are judged, and only their dropdowns
 * and app inputs are narrowed. Every other node's fields mean something else
 * (Generate Video Pro's length is the whole video's, an extend's and a video
 * edit's are set by the platform), so it is judged by the mode its run makes
 * (and Pro also by the clip lengths it plans, {@link nodeRouteChoiceAsk}).
 */
export const ROUTE_CHOICE_SETTING_NODE_TYPES: ReadonlySet<string> = new Set(["generate-video", "image-to-video", "text-to-video"])

/**
 * The lane a node's run is held under (its job type): Generate Video, Image to
 * Video and Generate Video Pro's clips run the image-to-video lane, Text to
 * Video and a Video to Video edit the text-to-video one, an extend and a lip
 * sync their own. Undefined for any other node.
 */
export function routeChoiceLaneOfNode(nodeType: string | undefined): string | undefined {
  if (nodeType === "generate-video" || nodeType === "image-to-video" || nodeType === "generate-video-pro") return "image-to-video"
  if (nodeType === "text-to-video" || nodeType === "video-to-video") return "text-to-video"
  if (nodeType === "extend-video") return "extend-video"
  if (nodeType === "lip-sync") return "lip-sync"
  return undefined
}

/** A run or a node, as {@link routeChoiceJudgedSettings} reads it. */
export interface RouteChoiceSubject {
  /** A node's type (the editor, a graph check); undefined for a request, or a generation panel's own control. */
  readonly nodeType?: string
  /** A request's lane (its job type); read from `nodeType` when unset. */
  readonly lane?: string
  /** Its declared reference mode. */
  readonly referenceTaskType?: unknown
  /** Dialogue in its characters' voices (`routeRequestVoiced`). */
  readonly voiced?: boolean
}

const ALL_SETTINGS: ReadonlySet<RouteChoiceSetting> = new Set(ROUTE_CHOICE_SETTINGS)
const MODE_ONLY: ReadonlySet<RouteChoiceSetting> = new Set<RouteChoiceSetting>(["mode"])
const MODE_AND_REFERENCE_MODE: ReadonlySet<RouteChoiceSetting> = new Set<RouteChoiceSetting>(["mode", "referenceTaskType"])
const PRO_SETTINGS: ReadonlySet<RouteChoiceSetting> = new Set<RouteChoiceSetting>(["mode", "duration"])
const FINALIZE_SETTINGS: ReadonlySet<RouteChoiceSetting> = new Set<RouteChoiceSetting>(["resolution"])
const NO_SETTINGS: ReadonlySet<RouteChoiceSetting> = new Set<RouteChoiceSetting>()

/**
 * THE settings a run is judged on — the ONE decision the host (admission, the
 * check before a run, every estimate, the app input lists) and the editor
 * (its panels' and quick strips' filtering, its notice) read, so a value is
 * hidden or refused only where a run is judged on it:
 *  - a generation run (Generate Video, Image to Video, Text to Video; the
 *    image-to-video and text-to-video lanes): every setting;
 *  - one that declares an edit or an extend as its reference mode: the mode it
 *    makes and that reference mode, never its size, length, shape or sound
 *    (the platform sets them for it);
 *  - a voiced run, a Video to Video edit, an Extend Video, a Lip Sync (any
 *    other lane): its mode alone;
 *  - Generate Video Pro: its first clip's mode and the clip lengths its plan
 *    states (never its whole length);
 *  - a draft's finalize: the size it renders at;
 *  - any other node: nothing.
 */
export function routeChoiceJudgedSettings(s: RouteChoiceSubject): ReadonlySet<RouteChoiceSetting> {
  if (s.nodeType === "video-upscale" || s.lane === "video-upscale") return FINALIZE_SETTINGS
  if (s.nodeType === "generate-video-pro") return PRO_SETTINGS
  if (s.nodeType !== undefined && !ROUTE_CHOICE_SETTING_NODE_TYPES.has(s.nodeType)) return routeChoiceLaneOfNode(s.nodeType) ? MODE_ONLY : NO_SETTINGS
  const lane = s.lane ?? routeChoiceLaneOfNode(s.nodeType)
  if (lane !== undefined && !ROUTE_CHOICE_GENERATION_LANES.has(lane)) return MODE_ONLY
  if (s.voiced === true) return MODE_ONLY
  if (s.referenceTaskType === "edit" || s.referenceTaskType === "extend") return MODE_AND_REFERENCE_MODE
  return ALL_SETTINGS
}

/** What a request asks for, in the settings' own terms (each may be unset; a list asks each of its values). */
export interface RouteChoiceAsk {
  readonly mode?: string
  readonly inputs?: readonly string[]
  readonly resolution?: unknown
  readonly duration?: unknown
  readonly aspectRatio?: unknown
  readonly sound?: unknown
  readonly referenceTaskType?: unknown
}

/** The first hidden choice `ask` makes, in {@link ROUTE_CHOICE_SETTINGS} order; null when it makes none. */
export function hiddenRouteChoiceOf(hidden: RouteHiddenChoices | null | undefined, ask: RouteChoiceAsk): HiddenRouteChoice | null {
  if (!hidden) return null
  for (const setting of ROUTE_CHOICE_SETTINGS) {
    const list = hidden[setting]
    if (!list || list.length === 0) continue
    const asked = setting === "input" ? ask.inputs : ask[setting]
    const values: readonly unknown[] = Array.isArray(asked) ? asked : asked === undefined ? [] : [asked]
    for (const v of values) {
      const key = routeChoiceKey(setting, v)
      if (key !== undefined && list.includes(key)) return { setting, value: key }
    }
  }
  return null
}

/**
 * The routable video model whose settings a node's own fields choose, as its
 * menu names it (a retired id read as the model it runs as): what a dropdown,
 * a quick strip or an app input narrows by. Null for a node that runs no
 * routable video model, and for a node type outside
 * {@link ROUTE_CHOICE_SETTING_NODE_TYPES} (its fields are not the run's
 * settings). An undefined `nodeType` is a generation panel's own control.
 */
export function routeChoiceModelOfNode(nodeType: string | undefined, data: Readonly<Record<string, unknown>> | null | undefined): string | null {
  if (nodeType !== undefined && !ROUTE_CHOICE_SETTING_NODE_TYPES.has(nodeType)) return null
  return routableModelOfProvider(nodeType, data)
}

/**
 * The hidden values of `setting` a node's own control leaves out (a dropdown, a
 * quick strip, a sound switch, the reference-mode menu, an app input): its
 * model's, only where its run is judged on that setting
 * ({@link routeChoiceJudgedSettings}: a generation node, and not a declared
 * edit or extend or a voiced run for its size, length, shape and sound). Null
 * otherwise: a lane judged by its mode alone never hides or greys a value.
 */
export function nodeSettingHiddenChoices(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
  setting: RouteChoiceSetting,
  hiddenOf: (model: string) => RouteHiddenChoices | null,
): RouteHiddenChoices | null {
  const model = routeChoiceModelOfNode(nodeType, data)
  if (!model) return null
  const d = data ?? {}
  if (!routeChoiceJudgedSettings({ nodeType, referenceTaskType: d.referenceTaskType, voiced: routeRequestVoiced(d) }).has(setting)) return null
  return hiddenOf(model)
}

/**
 * {@link nodeSettingHiddenChoices} as a node's own menu takes it: also what
 * Kling 4.5 Preview's menus leave out while the node makes a draft, or a clip
 * without sound (its 3 s and Auto, and 480p on a clip that is no draft). Its
 * strip, its panel, the cards of an app's page and an app's run all read it.
 */
export function menuHiddenChoices(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>>,
  setting: RouteChoiceSetting,
  hiddenOf: (model: string) => RouteHiddenChoices | null,
): RouteHiddenChoices | null {
  const hidden = nodeSettingHiddenChoices(nodeType, data, setting, hiddenOf)
  if (data.provider !== "kling-4-5-preview") return hidden
  const drafts = data.draft === true
  // `kling3Sound` is the older name of `sound`.
  const sound = videoAudioIntent(data.provider, { sound: (data.sound ?? data.kling3Sound) as boolean | undefined, generateAudio: data.generateAudio as boolean | undefined }) ?? true
  if (!drafts && sound) return hidden
  const left = setting === "duration" ? "3" : setting === "aspectRatio" ? "auto" : setting === "resolution" && !drafts ? "480p" : undefined
  return left ? { ...hidden, [setting]: [...(hidden?.[setting] ?? []), left] } : hidden
}

function routableModelOfProvider(nodeType: string | undefined, data: Readonly<Record<string, unknown>> | null | undefined): string | null {
  const provider = data?.provider
  if (typeof provider !== "string" || provider.length === 0) return null
  const model = providerModelOf(nodeType, provider, data ?? {})
  if (model === null) return null
  const runs = canonicalVideoProvider(model)
  return isRoutableVideoModel(runs) ? runs : null
}

/**
 * The routable video model a node's run asks a route for, whatever its type:
 * a generation node's (and Generate Video Pro's clips') model, a Video to
 * Video edit's model (its default when it names none), an Extend Video's model
 * by its extend price head, and a Video Upscale finalizing a draft by the
 * finalize's head. Null for a node whose run no route may take.
 */
export function routeChoiceRunModelOfNode(nodeType: string | undefined, data: Readonly<Record<string, unknown>> | null | undefined): string | null {
  const d = data ?? {}
  if (nodeType === "video-to-video") return routableModelOfProvider(nodeType, { ...d, provider: videoToVideoProviderOf(d.provider) })
  if (nodeType === "extend-video" || nodeType === "video-upscale") {
    const named = typeof d.provider === "string" && d.provider.length > 0 ? d.provider : nodeType === "extend-video" ? EXTEND_VIDEO_DEFAULT_PROVIDER : undefined
    const head = named === undefined ? undefined : routedPriceHeadOf(canonicalVideoProvider(named))
    const kind = nodeType === "extend-video" ? "extend" : "draft-finalize"
    return head?.kind === kind ? head.model : null
  }
  return routableModelOfProvider(nodeType, d)
}

// ── What a request asks ──

const textOf = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
const switchOf = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined)
const secondsOf = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN
  return Number.isFinite(n) ? n : undefined
}

/** The one resolution a model renders, when its catalog lists exactly one (MAGI-2: 1080p); else undefined. */
function soleResolutionOf(model: string): string | undefined {
  const listed = getModel(model)?.resolutions
  return listed?.length === 1 ? listed[0] : undefined
}

/** Whether a request speaks dialogue in its characters' voices: its sound is that track, never generated. */
export function routeRequestVoiced(input: Readonly<Record<string, unknown>> | null | undefined): boolean {
  const i = input ?? {}
  return Array.isArray(i.dialogue) && i.dialogue.length > 0 && typeof i.characterVoices === "object" && i.characterVoices !== null
}

/** A request's settings as it holds them (each may be unset). */
export interface RouteRequestSettingsInput {
  readonly model: string
  readonly resolution?: unknown
  readonly duration?: unknown
  readonly aspectRatio?: unknown
  readonly generateAudio?: unknown
  readonly sound?: unknown
  readonly draft?: unknown
  readonly referenceTaskType?: unknown
  /** Dialogue in the characters' voices (`routeRequestVoiced`). */
  readonly voiced?: boolean
  /** The output seconds its price id names (`:8s:`), used when nothing else gives a length. */
  readonly pricedSec?: number
  /**
   * The request sends a picture, a start or end frame or a reference image
   * (`videoRunSendsPicture`); undefined: not known. False moves a ratio the
   * model renders only from a picture to the one it renders with none
   * (`pictureOnlyAspectRatioAt`).
   */
  readonly pictured?: boolean
}

/** What a request asks once every unset setting is filled. */
export interface RouteRequestSettings {
  readonly resolution?: string
  readonly durationSec?: number
  readonly aspectRatio?: string
  readonly generateAudio: boolean
}

/**
 * The ONE filling of a request's unset settings, as the route is asked them:
 * the run's admission builds its request with it (backend
 * `ee/billing/video-route-request.ts`), and every check before the run (the
 * orchestrator's, every estimate's, the editor's notice) reads a node through
 * it, so a value the person left unset is judged as the value the run will
 * ask. A draft asks the draft's size; a model that renders one size asks it;
 * a 4K spelling reads as `4k`; then the request's own value; then the model's
 * own default (`routeRequestDefaultsOf`). A length is the request's, else the
 * model's default, else its price id's. An extend or an edit keeps the
 * source's shape (`adaptive`); any other request's ratio that its model
 * renders only from a picture, on a request that sends none, is the one the
 * model renders then (`pictureOnlyAspectRatioAt`, Seedance 2.6's 16:9). Sound is off
 * for a voiced request, else what the request asks of the model
 * (`videoAudioIntent`, the reading every provider's send makes), else the
 * model's default.
 */
export function routeRequestSettings(i: RouteRequestSettingsInput): RouteRequestSettings {
  const asks = routeRequestDefaultsOf(i.model)
  const resolution = i.draft === true && isSeedanceDraftCapable(i.model)
    ? SEEDANCE_DRAFT_RESOLUTION
    : soleResolutionOf(i.model) ?? explicitFourKOf(i.model, i.resolution) ?? textOf(i.resolution) ?? asks.resolution
  const durationSec = secondsOf(i.duration) ?? asks.durationSec ?? i.pricedSec
  const asked = textOf(i.aspectRatio) ?? asks.aspectRatio
  const aspectRatio = i.referenceTaskType === "extend" || i.referenceTaskType === "edit"
    ? "adaptive"
    : asked !== undefined ? pictureOnlyAspectRatioAt(i.model, asked, i.pictured) : undefined
  const generateAudio = i.voiced === true ? false : videoAudioIntent(i.model, { sound: switchOf(i.sound), generateAudio: switchOf(i.generateAudio) }) ?? asks.sound
  return {
    ...(resolution !== undefined ? { resolution } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    generateAudio,
  }
}

/** The sizes a draft makes: its own, and the size its finalize renders the same take at. */
const DRAFT_RESOLUTIONS: readonly string[] = [SEEDANCE_DRAFT_RESOLUTION, SEEDANCE_DRAFT_FINALIZE_RESOLUTION]

/** A run as the choices read it: its model, lane, wiring and settings (`routeRequestSettings`). */
export interface RouteChoiceRun {
  readonly model: string
  /** The lane its run is held under (its job type). */
  readonly lane: string | undefined
  /** What it wires; unknown (undefined) leaves the inputs and the mode they make unjudged. */
  readonly wiring?: RouteChoiceWiring
  readonly referenceTaskType?: unknown
  readonly draft?: unknown
  /** Dialogue in its characters' voices (`routeRequestVoiced`): judged by its mode alone. */
  readonly voiced?: boolean
  readonly settings: RouteRequestSettings
}

/**
 * What a run asks, the ONE reading admission and every check before the run
 * share: the mode its lane and wiring make, and of the rest only what
 * {@link routeChoiceJudgedSettings} judges it on (a generation run: the kinds
 * of input it sends, its size, length, shape, sound and reference mode). A
 * draft on a model that offers drafts asks both the draft's size and the size
 * its finalize renders at (1080p), on every lane (an edit's draft too): a
 * draft whose finalize cannot be served is not offered either.
 */
export function routeChoiceAskOf(run: RouteChoiceRun): RouteChoiceAsk {
  const judged = routeChoiceJudgedSettings({ lane: run.lane ?? "", referenceTaskType: run.referenceTaskType, voiced: run.voiced })
  const mode = run.wiring ? routeChoiceMode(run.lane, run.wiring, run.referenceTaskType) : undefined
  const drafting = run.draft === true && isSeedanceDraftCapable(run.model)
  const ask: RouteChoiceAsk = {
    ...(mode ? { mode } : {}),
    ...(run.wiring ? { inputs: routeChoiceInputs(run.wiring) } : {}),
    resolution: run.settings.resolution,
    duration: run.settings.durationSec,
    aspectRatio: run.settings.aspectRatio,
    sound: run.settings.generateAudio,
    referenceTaskType: run.referenceTaskType,
  }
  const judgedAsk = judgedOnly(ask, judged)
  return drafting ? { ...judgedAsk, resolution: DRAFT_RESOLUTIONS } : judgedAsk
}

/** `ask` with only the settings in `judged` (the inputs ride with `input`). */
function judgedOnly(ask: RouteChoiceAsk, judged: ReadonlySet<RouteChoiceSetting>): RouteChoiceAsk {
  return Object.fromEntries(
    Object.entries(ask).filter(([key, value]) => value !== undefined && judged.has(key === "inputs" ? "input" : (key as RouteChoiceSetting))),
  ) as RouteChoiceAsk
}

/** The length a node's run is priced at when it names none: what the node renders and bills by default. */
export function routeChoiceDefaultSec(model: string): number | undefined {
  return uiDurationFill(model) ?? getModel(model)?.defaultDuration
}

/**
 * The settings a generation node's run asks, from its fields (or its run's
 * levers, which hold the same names): the size and shape its picker shows
 * when unset (`uiResolutionFill`, `uiAspectRatioFill`, as the payload fills
 * them), then {@link routeRequestSettings}.
 */
export function nodeRouteRequestSettings(
  model: string,
  data: Readonly<Record<string, unknown>>,
  /** The node's run sends a picture (`wiringSendsPicture`); undefined: its wiring is not known. */
  pictured?: boolean,
): RouteRequestSettings {
  return routeRequestSettings({
    model,
    resolution: data.resolution ?? uiResolutionFill(model),
    duration: data.duration,
    aspectRatio: data.aspectRatio ?? uiAspectRatioFill(model),
    generateAudio: data.generateAudio,
    sound: data.sound ?? data.kling3Sound,
    draft: data.draft,
    referenceTaskType: data.referenceTaskType,
    voiced: routeRequestVoiced(data),
    pricedSec: routeChoiceDefaultSec(model),
    ...(pictured !== undefined ? { pictured } : {}),
  })
}

/** Generate Video Pro's clip lengths when its plan states them (`segmentDurations`); undefined while the planner decides them. */
function plannedClipLengths(data: Readonly<Record<string, unknown>>): number[] | undefined {
  const planned = data.segmentDurations
  if (!Array.isArray(planned) || planned.length === 0) return undefined
  return planned.every((d) => typeof d === "number" && Number.isFinite(d) && d > 0) ? (planned as number[]) : undefined
}

/**
 * What a node asks for, by its type ({@link routeChoiceJudgedSettings} decides
 * what is read):
 *  - Generate Video, Image to Video, Text to Video: its run's settings
 *    ({@link nodeRouteRequestSettings}: unset ones as the run fills them), and —
 *    given what is wired into it — the kinds of input it sends and the mode they
 *    make (a declared edit or extend, or a voiced run: its mode, and the
 *    reference mode it declares);
 *  - Generate Video Pro: the mode its first clip makes, and each clip length its
 *    plan states (none while the planner decides them);
 *  - Video to Video, Extend Video, Lip Sync: the mode its run makes;
 *  - a Video Upscale finalizing a draft: the size the finalize renders at
 *    (1080p, or 4K when its `targetResolution` asks for it);
 *  - anything else: nothing.
 * Without `wiring` the inputs and a generation node's mode are left to the run's admission.
 */
export function nodeRouteChoiceAsk(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
  wiring?: RouteChoiceWiring,
): RouteChoiceAsk {
  const d = data ?? {}
  const model = routeChoiceRunModelOfNode(nodeType, d)
  if (!model) return {}
  const lane = routeChoiceLaneOfNode(nodeType)
  if (nodeType !== undefined && ROUTE_CHOICE_SETTING_NODE_TYPES.has(nodeType)) {
    return routeChoiceAskOf({ model, lane, wiring, referenceTaskType: d.referenceTaskType, draft: d.draft, voiced: routeRequestVoiced(d), settings: nodeRouteRequestSettings(model, d, wiringSendsPicture(wiring)) })
  }
  // The size its finish renders at: 1080p, or a Seedance 2.5 finish at 4K when the node asks for it (decided 2026-12-19).
  if (nodeType === "video-upscale") return { resolution: d.provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER ? seedanceDraftFinalizeResolutionOf(d.targetResolution) : SEEDANCE_DRAFT_FINALIZE_RESOLUTION }
  if (nodeType === "generate-video-pro") {
    const mode = wiring ? routeChoiceMode(lane, wiring) : undefined
    const lengths = plannedClipLengths(d)
    return { ...(mode ? { mode } : {}), ...(lengths ? { duration: lengths } : {}) }
  }
  // An edit always edits; an extend extends and a lip sync syncs lips, whatever is wired.
  const mode = routeChoiceMode(lane, wiring ?? {}, nodeType === "video-to-video" ? SEEDANCE_VIDEO_EDIT_TASK_TYPE : undefined)
  // A Video to Video draft asks its sizes as any draft does (routeChoiceAskOf).
  const drafting = nodeType === "video-to-video" && d.draft === true && isSeedanceDraftCapable(model)
  return { ...(mode ? { mode } : {}), ...(drafting ? { resolution: DRAFT_RESOLUTIONS } : {}) }
}

/** The hidden choice a node makes for the model its run asks (its settings, and its wiring when given), or null (no routable model, nothing hidden, or none made). */
export function nodeHiddenRouteChoice(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
  hiddenOf: (model: string) => RouteHiddenChoices | null,
  wiring?: RouteChoiceWiring,
): HiddenRouteChoice | null {
  const model = routeChoiceRunModelOfNode(nodeType, data)
  if (!model) return null
  return hiddenRouteChoiceOf(hiddenOf(model), nodeRouteChoiceAsk(nodeType, data, wiring))
}

/**
 * Whether a model's Draft lever is offered: a draft renders at the draft's
 * size and its finalize at 1080p, so it is not offered when either is hidden.
 * True with nothing hidden.
 */
export function routeDraftOffered(hidden: RouteHiddenChoices | null | undefined): boolean {
  return !DRAFT_RESOLUTIONS.some((size) => isRouteChoiceHidden(hidden, "resolution", size))
}

/** The hidden choice a draft's finalize makes (the size it renders at: 1080p unless named), or null. */
export function finalizeHiddenRouteChoice(
  hidden: RouteHiddenChoices | null | undefined,
  resolution: SeedanceDraftFinalizeSize = SEEDANCE_DRAFT_FINALIZE_RESOLUTION,
): HiddenRouteChoice | null {
  return isRouteChoiceHidden(hidden, "resolution", resolution) ? { setting: "resolution", value: resolution } : null
}

/** A node in a graph, as the wiring reads it. */
export interface RouteChoiceWiringNode {
  readonly id?: string
  readonly type?: string | null
  readonly data?: unknown
}

/** An edge in a graph, as the wiring reads it. */
export interface RouteChoiceWiringEdge {
  readonly source?: string | null
  readonly target?: string | null
  readonly targetHandle?: string | null
}

/**
 * What is wired into a node, as the choices read it — ONE reading for the
 * editor and the server's checks: its start frame (a `startFrame` or legacy
 * `image` wire, a picked frame node, a frame URL), its end frame (an `endFrame`
 * wire, a picked frame node, a frame URL), and its reference images, clips and
 * audio by the reference handle map the run reads (`referenceModalityForHandle`).
 * A Video to Video edit sends its source as a reference clip. `nodeIds`, when
 * given, are the graph's nodes: a wire or a pick that names none is ignored.
 */
export function routeChoiceWiringOfNode(
  node: RouteChoiceWiringNode,
  edges: ReadonlyArray<RouteChoiceWiringEdge> | null | undefined,
  nodeIds?: ReadonlySet<string>,
): RouteChoiceWiring {
  const d = (isRecord(node.data) ? node.data : {}) as Record<string, unknown>
  const known = (id: unknown) => typeof id === "string" && id.length > 0 && (!nodeIds || nodeIds.has(id))
  let firstFrame = known(d.selectedStartFrameNodeId) || textOf(d.startFrameUrl) !== undefined || textOf(d.imageUrl) !== undefined
  let lastFrame = known(d.selectedEndFrameNodeId) || textOf(d.endFrameUrl) !== undefined
  let referenceImages = 0
  let referenceVideos = 0
  let referenceAudios = 0
  for (const e of edges ?? []) {
    if (!node.id || e.target !== node.id || (nodeIds && !known(e.source))) continue
    const handle = e.targetHandle ?? ""
    if (handle === "endFrame") lastFrame = true
    else if (FRAME_TARGET_HANDLES.has(handle) || handle === "image") firstFrame = true
    else {
      const modality = referenceModalityForHandle(handle)
      if (modality === "image") referenceImages++
      else if (modality === "video") referenceVideos++
      else if (modality === "audio") referenceAudios++
    }
  }
  if (node.type === "video-to-video") referenceVideos = Math.max(1, referenceVideos)
  return { firstFrame, lastFrame, referenceImages, referenceVideos, referenceAudios }
}

/**
 * An app's input options without the values hidden right now: the list an
 * app's input schema serves. The model the node runs is its saved one, or —
 * when the app's user picks the model too (`providerOptions`, the values its
 * model input offers) — any of those: an option is listed when at least one
 * offered model can serve it, and dropped only when every one hides it. The
 * options themselves for a field no setting names, a node that runs no routable
 * model, or nothing hidden. A model input's own options are never narrowed here
 * (pass them through unchanged). Never mutates.
 */
export function offeredAppInputOptions<T>(
  node: { readonly type?: string | null; readonly data?: unknown } | undefined,
  field: string,
  options: readonly T[],
  hiddenOf: (model: string) => RouteHiddenChoices | null,
  providerOptions?: readonly unknown[],
): readonly T[] {
  const setting = routeSettingOfField(field)
  if (!setting || !node) return options
  const data = (node.data ?? {}) as Record<string, unknown>
  const providers = providerOptions && providerOptions.length > 0 ? providerOptions : [data.provider]
  // Only a node judged on this setting narrows it (routeChoiceJudgedSettings): a lane judged by its mode never does.
  const hiddens = providers.map((provider) => nodeSettingHiddenChoices(node.type ?? undefined, { ...data, provider }, setting, hiddenOf))
  // A model that hides nothing of this setting serves every value.
  if (hiddens.some((hidden) => !hidden?.[setting]?.length)) return options
  return options.filter((o) => hiddens.some((hidden) => !isRouteChoiceHidden(hidden, setting, o)))
}

const INPUT_WORDS: Readonly<Record<string, string>> = {
  "first-frame": "A start frame isn't",
  "last-frame": "An end frame isn't",
  "reference-image": "Reference images aren't",
  "reference-video": "Reference videos aren't",
  "reference-audio": "Reference audio isn't",
  "keyframes": "In-between frames aren't",
}

const MODE_WORDS: Readonly<Record<string, string>> = {
  t2v: "Making a video from text alone",
  i2v: "Making a video from a picture",
  v2v: "Editing a video",
  extend: "Extending a video",
  "lip-sync": "Lip sync",
}

/** A resolution as a person reads it: a size in K upper-case ("4k" → "4K", "2k" → "2K"); "1080p" as it is. */
function resolutionWord(value: string): string {
  return /^\d+k$/i.test(value) ? value.toUpperCase() : value
}

/**
 * The person's sentence for a hidden choice: it names the choice and what to
 * do instead, and nothing about where the model runs.
 */
export function hiddenRouteChoiceSentence(choice: HiddenRouteChoice): string {
  const { setting, value } = choice
  const tail = "available for this model right now."
  switch (setting) {
    case "resolution":
      return `The ${resolutionWord(value)} resolution isn't ${tail} Pick another resolution.`
    case "duration":
      return value === "auto" ? `Auto length isn't ${tail} Pick a length.` : `A ${value}-second length isn't ${tail} Pick another length.`
    case "aspectRatio":
      return `The ${value} aspect ratio isn't ${tail} Pick another aspect ratio.`
    case "sound":
      return value === "on" ? `Sound isn't ${tail} Turn sound off.` : `A silent video isn't ${tail} Turn sound on.`
    case "referenceTaskType":
      return `The "${value}" reference mode isn't ${tail} Pick another one.`
    case "input":
      return `${INPUT_WORDS[value] ?? "This input isn't"} ${tail} Remove it, or pick another model.`
    case "mode":
      return `${MODE_WORDS[value] ?? `The "${value}" mode`} isn't ${tail} Pick another model.`
  }
}

// ── Listings ──

/** The catalog features a hidden input or sound takes away from a listed model. */
const FEATURE_OF_INPUT: Readonly<Record<string, string>> = {
  "last-frame": "end-frame",
  "reference-image": "reference-image",
  "reference-video": "video-reference",
  keyframes: "keyframes",
}

/** The fields of a listed model a hidden choice narrows (a catalog entry, or its projection). */
export interface RouteChoiceListed {
  readonly modes?: readonly string[]
  readonly features?: readonly string[]
  readonly resolutions?: readonly string[]
  readonly resolutionsByAspectRatio?: Readonly<Record<string, readonly string[]>>
  readonly defaultResolution?: string
  readonly durations?: readonly number[]
  readonly defaultDuration?: number
  readonly autoDuration?: boolean
  readonly referenceRunDurationSec?: number
  readonly referenceRunIgnoresLoneEndFrame?: true
  readonly aspectRatios?: readonly string[]
  readonly referenceTaskTypes?: readonly string[]
  readonly pricing?: ReadonlyArray<{ readonly identifier: string }>
}

const RESOLUTION_SEGMENT = /^(360p|480p|540p|720p|768p|1080p|2k|4k)(-ref)?$/i
const SECONDS_SEGMENT = /^(\d{1,3})s(-ref)?$/

/**
 * Whether a price id prices a hidden choice of its model: a resolution or a
 * length it names (`seedance-2-5:8s:1080p`), or a reference video (`-ref`)
 * where reference videos are hidden.
 */
export function priceIdMakesHiddenRouteChoice(identifier: string, hidden: RouteHiddenChoices | null | undefined): boolean {
  if (!hidden) return false
  for (const seg of identifier.split(":").slice(1)) {
    const res = RESOLUTION_SEGMENT.exec(seg)
    const sec = SECONDS_SEGMENT.exec(seg)
    if (res && isRouteChoiceHidden(hidden, "resolution", res[1]!.toLowerCase())) return true
    if (sec && isRouteChoiceHidden(hidden, "duration", Number(sec[1]))) return true
    if ((res?.[2] || sec?.[2]) && isRouteChoiceHidden(hidden, "input", "reference-video")) return true
  }
  return false
}

/**
 * A listed model without the choices it is not offered: its hidden modes,
 * resolutions, lengths, aspect ratios and reference modes taken out of its
 * lists, the features of a hidden input or of hidden sound dropped, a default
 * that is hidden dropped (a request that names none would be refused), what a
 * run with reference pictures renders dropped where such a run is hidden, and the
 * pricing rows of a hidden resolution, length or reference video removed. The
 * entry itself when nothing is hidden. Never mutates.
 */
export function withoutHiddenRouteChoices<T extends RouteChoiceListed>(entry: T, hidden: RouteHiddenChoices | null | undefined): T {
  if (!hidden) return entry
  const keep = (setting: RouteChoiceSetting) => (v: unknown) => !isRouteChoiceHidden(hidden, setting, v)
  const lostFeatures = new Set<string>([
    ...(isRouteChoiceHidden(hidden, "sound", "on") ? ["audio"] : []),
    ...(hidden.input ?? []).flatMap((input) => (FEATURE_OF_INPUT[input] ? [FEATURE_OF_INPUT[input]!] : [])),
  ])
  const out: Record<string, unknown> = { ...(entry as Record<string, unknown>) }
  if (entry.modes) out.modes = entry.modes.filter(keep("mode"))
  if (entry.features) out.features = entry.features.filter((f) => !lostFeatures.has(f))
  if (entry.resolutions) out.resolutions = entry.resolutions.filter(keep("resolution"))
  if (entry.resolutionsByAspectRatio) {
    out.resolutionsByAspectRatio = Object.fromEntries(
      Object.entries(entry.resolutionsByAspectRatio)
        .filter(([ratio]) => keep("aspectRatio")(ratio))
        .map(([ratio, sizes]) => [ratio, sizes.filter(keep("resolution"))]),
    )
  }
  if (entry.defaultResolution !== undefined && !keep("resolution")(entry.defaultResolution)) delete out.defaultResolution
  if (entry.durations) out.durations = entry.durations.filter(keep("duration"))
  if (entry.defaultDuration !== undefined && !keep("duration")(entry.defaultDuration)) delete out.defaultDuration
  if (entry.autoDuration && !keep("duration")("auto")) delete out.autoDuration
  // What a run with reference pictures renders: not listed where such a run is
  // not offered (reference pictures hidden, or the length it renders at hidden).
  if (!keep("input")("reference-image") || (entry.referenceRunDurationSec !== undefined && !keep("duration")(entry.referenceRunDurationSec))) {
    delete out.referenceRunDurationSec
    delete out.referenceRunIgnoresLoneEndFrame
  }
  if (entry.aspectRatios) out.aspectRatios = entry.aspectRatios.filter(keep("aspectRatio"))
  if (entry.referenceTaskTypes) out.referenceTaskTypes = entry.referenceTaskTypes.filter(keep("referenceTaskType"))
  if (entry.pricing) out.pricing = entry.pricing.filter((row) => !priceIdMakesHiddenRouteChoice(row.identifier, hidden))
  return out as T
}

/**
 * The options of one setting a dropdown offers for a model: the hidden values
 * left out, except the value the node already holds (`stored`), which stays
 * listed and is marked `routeHidden` so the control shows it as unavailable
 * and never moves it. The options themselves when nothing is hidden.
 */
export function offeredRouteChoiceOptions<T extends { readonly value: unknown }>(
  hidden: RouteHiddenChoices | null | undefined,
  setting: RouteChoiceSetting,
  options: readonly T[],
  stored?: unknown,
): ReadonlyArray<T & { readonly routeHidden?: true }> {
  if (!hidden?.[setting]?.length) return options
  const storedKey = routeChoiceKey(setting, stored)
  return options.flatMap((o) => {
    if (!isRouteChoiceHidden(hidden, setting, o.value)) return [o]
    return storedKey !== undefined && routeChoiceKey(setting, o.value) === storedKey ? [{ ...o, routeHidden: true as const }] : []
  })
}
