/**
 * The lengths, sizes and shapes an app's page offers for a node, and where it moves one the app was saved with that
 * is not among them. The server reads it for a run no page starts (the API, the SDK, the CLI, MCP), so the run makes
 * what the app's own page would have made.
 *
 * WHERE a value goes is one rule, the one the page's cards call (`setting-correction.ts`). WHAT each card lists is
 * said here by field, from the lists the editor's menus are made of: those menus also carry labels, icons and the
 * limits of the person looking at them. The table is held to the cards, for every model, by
 * frontend/src/components/presentation/__tests__/app-setting-correction.test.tsx, which also fails for a field of
 * this kind whose card moves a value and which is missing here.
 */
import { resolveVideoDepthProvider, VIDEO_DEPTH_RESOLUTIONS, videoDepthLevers } from "@nodaro/shared/media"
import {
  getModel,
  IMAGE_MODEL_ROLE_DEFAULTS,
  imageResolutionFor8K,
  normalizeVideoUpscaleResolution,
  VIDEO_DURATION_AUTO,
  videoEditResolutions,
  videoUpscaleResolutionsFor,
  type ModelKind,
} from "@nodaro/shared/model-catalog"
import {
  isSeedanceVideoEditProvider,
  lipSyncModelSwitchPatch,
  lipSyncResolutionChoices,
  NODARO_VIDEO_UPSCALE_PROVIDER,
  retiredLipSyncProviderName,
  TOPAZ_VIDEO_DEFAULT_RESOLUTION,
  TOPAZ_VIDEO_RESOLUTIONS,
  videoToVideoProviderOf,
} from "@nodaro/shared/models"
import { SCENE3D_LIMITS } from "@nodaro/shared/scene3d"
import { VIDEO_OVERLAY_OUTPUT_ASPECTS } from "@nodaro/shared/video"
import { gvpOfferedResolutions, gvpRenderResolution } from "./gvp-resolution"
import { nodaroVideoUpscaleDecidedMode, nodaroVideoUpscaleModeTierOf } from "./nodaro-video-upscale-pricing"
import { LIP_SYNC_DEFAULT_PROVIDER } from "./node-default-models"
import { menuHiddenChoices, offeredRouteChoiceOptions, routeSettingOfField, type RouteHiddenChoices } from "./route-choices"
import { offersAutoLengthGeneration } from "./route-only"
import { listCardCorrection, menuCardCorrection, type SettingMenu, type SettingOption } from "./setting-correction"
import { generateVideoQuoteLane, offersVideoLength, offersVideoSize, videoEditRunSize, videoRunLength, videoSizeShown } from "./video-quote-lane"
import type { VideoRunStart } from "./video-run-start"
import { draftLockedResolutions, hdrResolutionOptions, staleVideoHdrPatch } from "./video-size-choices"

type Data = Record<string, unknown>

/** What a card reads beside its node's settings. */
export interface AppSettingRun {
  /** What the node's video starts from in this run. Asked only by the cards that read it. */
  readonly start?: () => VideoRunStart | undefined
  /** The choices of a model no path of its routing serves right now (`routeHiddenChoices`). */
  readonly hiddenOf?: (model: string) => RouteHiddenChoices | null
  /** Whether this install runs Nodaro Video Upscale's Transparent mode; true when unset. */
  readonly transparentRuns?: boolean
}

/** A card that lists its choices whole (tiles, a select): a value it does not list goes to `goesTo`, else to the first. */
interface ListCard {
  readonly values: readonly string[]
  readonly goesTo?: string
}

/** A card over a menu of the node's quick strip: a value it does not list goes where the menu says. */
interface MenuCard {
  readonly values: readonly string[]
  readonly menu: SettingMenu<AppSettingRun>
  /** The value it shows for the node's settings, where that is not the field's own text. */
  readonly read?: (data: Data) => string
}

/** The card of one field for a node's settings; undefined where the page moves nothing. */
type CardOf = (data: Data, run: AppSettingRun) => ListCard | MenuCard | undefined

const NONE: readonly string[] = []

const modelOfKind = (kind: ModelKind, provider: string) => {
  const model = getModel(provider)
  return model?.kind === kind ? model : undefined
}
const imageSizesOf = (provider: string): readonly string[] | undefined => modelOfKind("image", provider)?.resolutions
const videoSizesOf = (provider: string): readonly string[] | undefined => modelOfKind("video", provider)?.resolutions
const imageRatiosOf = (provider: string): readonly string[] => modelOfKind("image", provider)?.aspectRatios ?? ["1:1", "16:9", "9:16", "4:3"]
const videoRatiosOf = (provider: string): readonly string[] => modelOfKind("video", provider)?.aspectRatios ?? ["16:9", "9:16", "1:1"]

const nonEmpty = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined)
const optionsOf = (values: readonly string[]): SettingOption[] => values.map((value) => ({ value }))
const valuesOf = (options: readonly SettingOption[] | undefined): readonly string[] => (options ?? []).map((o) => o.value)

/** Whether the node writes a GIF: a picture whose size is its own, not a setting. The first format listed is the model's default. */
function writesGif(provider: string, outputFormat: unknown): boolean {
  const formats: readonly string[] = modelOfKind("image", provider)?.outputFormats ?? NONE
  if (formats.length < 2) return false
  return (formats.includes(outputFormat as string) ? outputFormat : formats[0]) === "gif"
}

/** The lengths a Generate Video menu lists for a model, in seconds: Auto last, where its generation takes it. */
function videoLengthsOf(provider: string): readonly number[] {
  const own = lengthsMadeBy(provider)
  // Grok's lengths are listed under its image-to-video name.
  return own.length === 0 && provider === "grok" ? lengthsMadeBy("grok-i2v") : own
}

function lengthsMadeBy(provider: string): readonly number[] {
  const model = getModel(provider)
  if (!model?.durations?.length || !(model.modes.includes("i2v") || model.modes.includes("t2v"))) return []
  const lengths = [...new Set(model.durations)].sort((a, b) => a - b)
  return offersAutoLengthGeneration(provider) ? [...lengths, VIDEO_DURATION_AUTO] : lengths
}

const SEEDANCE_2_FAST = "seedance-2-fast"

/** The ratios of the model a clip is made with, whole. */
const videoRatioCard = (whenUnset: string): CardOf => (data) => ({ values: videoRatiosOf(String(data.provider ?? whenUnset)) })

const generateImageRatio: CardOf = (data) => {
  const listed = imageRatiosOf(String(data.provider ?? ""))
  // Auto (keep a wired photo's shape) on every model; a value it does not list never goes to it.
  return { values: ["auto", ...listed.filter((ratio) => ratio !== "auto")], goesTo: listed[0] }
}

const generateImageSize: CardOf = (data) => {
  const listed = imageSizesOf(String(data.provider ?? ""))
  if (listed) return { values: listed, goesTo: getModel(String(data.provider ?? ""))?.defaultResolution }
  const provider = typeof data.provider === "string" ? data.provider : IMAGE_MODEL_ROLE_DEFAULTS.general
  const gif = writesGif(provider, data.outputFormat)
  return {
    values: gif ? NONE : imageSizesOf(provider) ?? NONE,
    menu: {
      field: "resolution",
      preserveOnHide: gif,
      snap: (value) => imageResolutionFor8K(provider, value) ?? getModel(provider)?.defaultResolution ?? "",
    },
  }
}

const referenceBoardModel = (data: Data): string => nonEmpty(data.provider) ?? "gpt-image-2-6-sunburst"

const generateVideoLength: CardOf = (data) => {
  const provider = nonEmpty(data.provider) ?? SEEDANCE_2_FAST
  const named = typeof data.provider === "string" ? data.provider : undefined
  // Its card is not told what the run starts from.
  const lane = (model: string | undefined) => generateVideoQuoteLane(model, undefined)
  return {
    values: videoLengthsOf(provider).filter((sec) => offersVideoLength(provider, lane(provider), { resolution: data.resolution, fps: data.fps }, sec)).map(String),
    menu: {
      field: "duration",
      numeric: true,
      shown: (value) => {
        const made = videoRunLength(named, lane(named), { ...generateVideoSettings(data), duration: value || data.duration })
        return made === undefined ? value : String(made)
      },
    },
  }
}

const generateVideoSettings = (data: Data) =>
  ({ resolution: data.resolution, duration: data.duration, fps: data.fps, draft: data.draft, mode: data.mode, kling3Mode: data.kling3Mode })

const generateVideoSize: CardOf = (data, run) => {
  const provider = nonEmpty(data.provider) ?? SEEDANCE_2_FAST
  const listed = videoSizesOf(provider) ?? NONE
  const made = (value: string, at: AppSettingRun | undefined) => videoSizeShown(provider, at?.start?.(), { ...generateVideoSettings(data), resolution: value || data.resolution })
  return {
    values: valuesOf(draftLockedResolutions(provider, data.draft, hdrResolutionOptions(provider, data, optionsOf(listed)) ?? []))
      .filter((size) => offersVideoSize(provider, run.start?.(), size)),
    menu: {
      field: "resolution",
      shown: (value, _data, at) => made(value, at) ?? value,
      // One the run makes with no row in the menu (Kling 3.0 set to 4K) is kept; any other goes by the first.
      snap: (value, _data, at) => {
        const size = made(value, at)
        return size !== undefined && !listed.includes(size) ? undefined : ""
      },
      staleFix: () => staleVideoHdrPatch(typeof data.provider === "string" ? data.provider : SEEDANCE_2_FAST, data),
    },
  }
}

const generateVideoProSize: CardOf = (data) => {
  const provider = String(data.provider ?? "seedance-2")
  const listed = videoSizesOf(provider) ?? NONE
  const offered = gvpOfferedResolutions(provider)
  const stored = nonEmpty(data.resolution)
  return { values: listed.filter((size) => offered.includes(size)), goesTo: stored === undefined ? undefined : gvpRenderResolution(provider, stored) }
}

const lipSyncSize: CardOf = (data) => {
  const provider = nonEmpty(data.provider) ?? LIP_SYNC_DEFAULT_PROVIDER
  // A retired model is the creator's to replace: nothing is moved for it.
  if (retiredLipSyncProviderName(provider) !== undefined) return undefined
  const choices = lipSyncResolutionChoices(provider)
  // A model that takes no size: one held is cleared.
  if (!choices) return { values: NONE, menu: { field: "resolution" } }
  const moved = lipSyncModelSwitchPatch(provider, { ...data, provider }).resolution
  return { values: choices.values, goesTo: typeof moved === "string" ? moved : choices.def }
}

const videoUpscaleSize: CardOf = (data, run) => {
  const provider = typeof data.provider === "string" ? data.provider : undefined
  const topaz = data.provider === undefined || data.provider === null || data.provider === "" || data.provider === "topaz"
  const nodaro = provider === NODARO_VIDEO_UPSCALE_PROVIDER
  const mode = nodaroVideoUpscaleDecidedMode(data.mode, undefined, undefined, run.transparentRuns ?? true)
  return {
    values: topaz ? TOPAZ_VIDEO_RESOLUTIONS : videoUpscaleResolutionsFor(provider, nodaro ? mode : undefined),
    menu: {
      field: "targetResolution",
      defaultValue: TOPAZ_VIDEO_DEFAULT_RESOLUTION,
      snap: (value) => (nodaro ? nodaroVideoUpscaleModeTierOf(mode, value) : topaz ? "" : normalizeVideoUpscaleResolution(provider, value).targetResolution ?? ""),
    },
  }
}

const videoToVideoSize: CardOf = (data) => {
  const provider = videoToVideoProviderOf(data.provider)
  const editable = videoEditResolutions(provider)
  return {
    values: videoEditRunSize(provider, {}) === undefined ? NONE
      : isSeedanceVideoEditProvider(provider) ? valuesOf(draftLockedResolutions(provider, data.draft, optionsOf((videoSizesOf(provider) ?? NONE).filter((size) => editable.includes(size)))))
      : ["720p", "1080p"],
    menu: { field: "v2vResolution", shown: (value) => videoEditRunSize(provider, { v2vResolution: value || data.v2vResolution, draft: data.draft }) ?? value },
  }
}

/** A menu that lists the same values whatever else the node is set to. */
const fixedMenu = (values: readonly string[], menu: SettingMenu<AppSettingRun>): CardOf => () => ({ values, menu })

const CARDS: Readonly<Record<string, Readonly<Record<string, CardOf>>>> = {
  "generate-image": { aspectRatio: generateImageRatio, resolution: generateImageSize },
  "reference-board": {
    aspectRatio: (data) => ({ values: imageRatiosOf(referenceBoardModel(data)), menu: { field: "aspectRatio" } }),
    resolution: (data) => ({
      values: imageSizesOf(referenceBoardModel(data)) ?? NONE,
      menu: { field: "resolution", snap: (value) => imageResolutionFor8K(referenceBoardModel(data), value) ?? "" },
    }),
  },
  "image-collage": {
    aspectRatio: fixedMenu(["1:1", "4:3", "3:2", "16:9", "21:9", "4:5", "3:4", "2:3", "9:16"], { field: "aspectRatio" }),
    resolution: fixedMenu(["2K", "4K"], { field: "resolution" }),
  },
  "text-to-video": { aspectRatio: videoRatioCard(SEEDANCE_2_FAST) },
  "generate-video": { aspectRatio: videoRatioCard(SEEDANCE_2_FAST), duration: generateVideoLength, resolution: generateVideoSize },
  "generate-video-pro": { aspectRatio: videoRatioCard("seedance-2"), resolution: generateVideoProSize },
  "lip-sync": { resolution: lipSyncSize },
  "speech-to-video": { resolution: fixedMenu(["480p", "580p", "720p"], { field: "resolution" }) },
  "cinematic-avatar": {
    // With the length left to the model, the one it holds is kept for later.
    duration: (data) => ({
      values: data.autoDuration === true ? NONE : ["4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"],
      menu: { field: "duration", numeric: true, preserveOnHide: true },
    }),
  },
  "video-to-video": { v2vResolution: videoToVideoSize },
  "video-upscale": { targetResolution: videoUpscaleSize },
  "video-depth": {
    resolution: (data) => ({
      values: videoDepthLevers(resolveVideoDepthProvider(data.provider)).has("resolution") ? VIDEO_DEPTH_RESOLUTIONS : NONE,
      menu: { field: "resolution" },
    }),
  },
  "video-overlay": {
    outputAspect: () => ({
      values: ["source", ...VIDEO_OVERLAY_OUTPUT_ASPECTS],
      read: (data) => nonEmpty(data.outputAspect) ?? "source",
      menu: {
        field: "outputAspect",
        write: (value) => (value === "source" ? { outputAspect: undefined, baseFit: undefined, backgroundColor: undefined } : { outputAspect: value }),
      },
    }),
  },
  "generate-3d-scene": {
    aspectRatio: fixedMenu(["16:9", "9:16", "1:1", "4:5"], { field: "aspectRatio" }),
    durationSeconds: fixedMenu(["2", "4", "6", "8", "10", "15", "20", "30"], {
      field: "durationSeconds",
      numeric: true,
      customRange: { min: SCENE3D_LIMITS.minDurationSeconds, max: SCENE3D_LIMITS.maxDurationSeconds },
    }),
  },
  "switchx": { maxResolution: fixedMenu(["1080", "720"], { field: "maxResolution", numeric: true }) },
}

const cardOf = (nodeType: string | undefined, field: string): CardOf | undefined => {
  const fields = nodeType !== undefined && Object.hasOwn(CARDS, nodeType) ? CARDS[nodeType]! : undefined
  return fields && Object.hasOwn(fields, field) ? fields[field] : undefined
}

/** Whether a node's field is a length, a size or a shape the page corrects. */
export const isAppSettingField = (nodeType: string | undefined, field: string): boolean => cardOf(nodeType, field) !== undefined

/** The lengths, sizes and shapes the page corrects, by node type. */
export const APP_SETTING_FIELDS: Readonly<Record<string, readonly string[]>> =
  Object.freeze(Object.fromEntries(Object.entries(CARDS).map(([nodeType, fields]) => [nodeType, Object.keys(fields)])))

/** One exposed field of an app, as a run without the page finds it. */
export interface AppSetting {
  readonly nodeType: string | undefined
  /** The field's canonical key. */
  readonly field: string
  /** The node's settings with the run's own values over them. */
  readonly data: Data
  /** The node's settings as the app was saved, where the run has values of its own: what the page opened with. */
  readonly saved?: Data
  /** The publisher's restriction less the choices the app leaves out (`appOfferedValues`). */
  readonly allowedValues?: ReadonlyArray<unknown>
}

/**
 * What the app's page writes over a length, a size or a shape the app was saved with and does not offer: a patch of
 * the node's settings (`undefined` clears one), or undefined where the value is offered or the field is none of
 * these. A field saved empty is left so: the run makes the model's own, which is no choice of the app's to
 * correct; where the publisher restricts the field, it goes to a value they left.
 *
 * A model the run names may take none of the values the publisher left. A menu then clears the field; a card that
 * lists its choices whole keeps what it holds, which on the page is what it had moved the value to for the model the
 * app was saved with (`saved`), so the value goes there.
 */
export function appSettingCorrection(setting: AppSetting, run: AppSettingRun = {}): Data | undefined {
  const { nodeType, field, data, saved, allowedValues } = setting
  const card = cardOf(nodeType, field)?.(data, run)
  if (!card) return undefined
  const allowed = (o: SettingOption) => !allowedValues || allowedValues.some((v) => String(v) === o.value)
  if (!("menu" in card)) {
    if (String(data[field] ?? "") === "" && !allowedValues) return undefined
    const options = optionsOf(card.values).filter(allowed)
    const goesTo = listCardCorrection(data[field], options, card.goesTo)
    if (goesTo !== undefined) return { [field]: goesTo }
    const opened = options.length === 0 && saved ? appSettingCorrection({ nodeType, field, data: saved, allowedValues }, run) : undefined
    return opened && opened[field] !== data[field] ? opened : undefined
  }
  const stored = card.read ? card.read(data) : String(data[field] ?? "")
  const options = offeredNow(nodeType, field, data, optionsOf(card.values), stored, run).filter(allowed)
  return menuCardCorrection(card.menu, { stored, options, data, ctx: run, allowedValues })
}

/** A menu without the choices its model is not offered right now: left out, but for the one the node holds, which stays greyed and is never moved. */
function offeredNow(nodeType: string | undefined, field: string, data: Data, options: readonly SettingOption[], stored: string, run: AppSettingRun): readonly SettingOption[] {
  const setting = routeSettingOfField(field)
  if (!setting) return options
  const hidden = menuHiddenChoices(nodeType, data, setting, run.hiddenOf ?? (() => null))
  return offeredRouteChoiceOptions(hidden, setting, options, stored).map(({ routeHidden, ...o }) => (routeHidden ? { ...o, disabled: true } : o))
}
