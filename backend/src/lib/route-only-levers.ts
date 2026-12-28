/**
 * The settings of a run of a model served only by a route (`routeOnly`,
 * decided 2026-12-21; lib/route-only-models.ts), judged by ONE table per kind:
 * what each setting a run may carry is, and whether the model's catalog entry
 * offers it. Read by admission before any credit is held (a setting the model
 * offers that its route request cannot carry is refused, naming it) and by
 * the send (a setting the model does not offer is dropped, as a default body
 * builder drops another model's settings), so the two can never disagree.
 * Pure, no I/O.
 *
 * A node switched from another model keeps that model's settings (a Kling
 * mode, a CFG scale, a camera lock): the model it now names does not offer
 * them, so they are dropped and the run goes ahead. Only a setting the model
 * itself offers can refuse a run, and the catalog may not offer one its route
 * request can never carry (`routeOnlyLeverCatalogIssues`), so for a catalog
 * that is right a refusal names only a value the route has no field for
 * (HDR on, web search on, a set of several images, a GIF).
 */
import { isSeedanceDraftCapable, MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import type { ProviderOptions } from "../providers/provider.interface.js"

/** A setting the catalog may offer: its name as the person reads it, whether the entry offers it, and which of its values the route request carries. */
export interface RouteOnlyLever {
  readonly kind: "lever"
  readonly label: string
  readonly offered: (e: ModelCatalogEntry) => boolean
  /** The values the route request carries for the model `e`; absent: none (the request has no field for it). */
  readonly carries?: (value: unknown, e: ModelCatalogEntry) => boolean
  /** Whether a model served only by a route may not offer it at all: every value it offers, or some, cannot be carried. */
  readonly mayNotOffer?: true
}

/**
 * What one key of a run is:
 *  - `plumbing`: how the call is made (progress, frame handling), never a setting of the request;
 *  - `request`: part of every route request, carried as it is (size, shape, media);
 *  - `prompt`: folded into the prompt as the default request folds it (a negative prompt);
 *  - `media`: an input the lanes of a model served only by a route do not take yet (a mask, a base to edit): refused;
 *  - a lever (above).
 */
export type RouteOnlyKeyRule = { readonly kind: "plumbing" | "request" | "prompt" | "media"; readonly label?: string } | RouteOnlyLever

const PLUMBING = { kind: "plumbing" } as const
const REQUEST = { kind: "request" } as const

const has = (e: ModelCatalogEntry, feature: string): boolean => e.features?.includes(feature) === true
/** A setting no catalog field offers (another model's own): always dropped. */
const notOffered = (label: string): RouteOnlyLever => ({ kind: "lever", label, offered: () => false })
const always = (): boolean => true

/** Whether a run carries `v` at all: a value, not an unset, empty or off one. Zero is a value (seed 0). */
export function isSetValue(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === "") return false
  if (Array.isArray(v)) return v.length > 0
  return true
}

/**
 * Every option a video call may carry (`ProviderOptions`), each with its rule.
 * A `Record` over the interface's keys: a new option does not compile until
 * it is given one.
 */
export const ROUTE_ONLY_VIDEO_KEYS: Readonly<Record<keyof ProviderOptions, RouteOnlyKeyRule>> = {
  onProgress: PLUMBING,
  frameFit: PLUMBING,
  frameDelivery: PLUMBING,
  deliveredFrameUrls: PLUMBING,
  referenceVideoDurationsSec: PLUMBING,
  videoToVideoBilledSeconds: PLUMBING,
  // Read by the worker's handler, or a hint a provider derives from the inputs itself.
  contentPolicyRewrite: PLUMBING,
  enableTranslation: PLUMBING,
  generationType: PLUMBING,

  resolution: REQUEST,
  aspectRatio: REQUEST,
  referenceImageUrls: REQUEST,
  referenceVideoUrls: REQUEST,
  referenceAudioUrls: REQUEST,
  negativePrompt: { kind: "prompt", label: "Negative prompt" },

  sound: { kind: "lever", label: "Sound", offered: (e) => has(e, "audio"), carries: always },
  generateAudio: { kind: "lever", label: "Sound", offered: (e) => has(e, "audio"), carries: always },
  draft: { kind: "lever", label: "Draft", offered: (e) => isSeedanceDraftCapable(e.id), carries: always },
  // Only a mode the model lists is carried (Seedance 2.6 Flash's edit and extend; plain 2.6 lists none, so
  // it never sends one): any other refuses the run, never sent as a mode the model was not offered.
  referenceTaskType: {
    kind: "lever", label: "Reference mode",
    offered: (e) => (e.referenceTaskTypes?.length ?? 0) > 0,
    carries: (v, e) => typeof v === "string" && (e.referenceTaskTypes as readonly string[] | undefined)?.includes(v) === true,
  },
  outputFormat: { kind: "lever", label: "Output format", offered: (e) => (e.outputFormats?.length ?? 0) > 0, carries: (v) => v === "mp4" || v === "mov" },
  seed: { kind: "lever", label: "Seed", offered: (e) => e.noSeed !== true, mayNotOffer: true },
  fps: { kind: "lever", label: "Frame rate", offered: (e) => (e.frameRates?.length ?? 0) > 0, mayNotOffer: true },
  audioToVideo: { kind: "lever", label: "Audio to video", offered: (e) => has(e, "audio-to-video") || e.drivingAudio !== undefined, mayNotOffer: true },
  characterReferences: { kind: "lever", label: "Character subjects", offered: (e) => has(e, "character-subjects"), mayNotOffer: true },
  dynamicRange: { kind: "lever", label: "HDR", offered: (e) => has(e, "hdr") || e.hdr !== undefined, carries: (v) => v !== "hdr", mayNotOffer: true },
  webSearch: { kind: "lever", label: "Web search", offered: (e) => has(e, "google-search"), carries: (v) => v === false, mayNotOffer: true },

  // Another model's own settings: no catalog field offers them.
  nsfwChecker: notOffered("Content filter"),
  mode: notOffered("Mode"),
  motionPrompt: notOffered("Motion prompt"),
  cfgScale: notOffered("CFG scale"),
  multiShots: notOffered("Multi-shot"),
  multiPrompt: notOffered("Shots"),
  klingElements: notOffered("Elements"),
  grokMode: notOffered("Grok mode"),
  cameraFixed: notOffered("Fixed camera"),
  acceleration: notOffered("Acceleration"),
  enablePromptExpansion: notOffered("Prompt expansion"),
  promptOptimizer: notOffered("Prompt optimizer"),
  keepOriginalSound: notOffered("Keep original sound"),
  videoTrimStart: notOffered("Trim start"),
  videoTrimEnd: notOffered("Trim end"),
  referenceImageUrl: notOffered("Style reference image"),
  audio: notOffered("Audio"),
  duration: notOffered("Duration"),
  audioSetting: notOffered("Source audio"),
  promptExtend: notOffered("Prompt extension"),
  videoEditDuration: notOffered("Edit length"),
}

/**
 * Every key an image run may carry, by the job input's name and the name the
 * image handlers send it under (`extraParams`), each with its rule.
 */
export const ROUTE_ONLY_IMAGE_KEYS: ReadonlyArray<{ readonly input: string; readonly send: readonly string[]; readonly rule: RouteOnlyKeyRule }> = [
  { input: "resolution", send: ["resolution"], rule: REQUEST },
  // The edit-image lane sends its ratio as `image_size` (workers/handlers/image-ai.ts handleEditImage); the
  // route request reads it under the first name (`routeOnlyImageSendSettings`).
  { input: "aspectRatio", send: ["aspect_ratio", "image_size"], rule: REQUEST },
  { input: "quality", send: ["quality"], rule: { kind: "lever", label: "Quality", offered: (e) => (e.qualities?.length ?? 0) > 0, carries: always } },
  { input: "background", send: ["background"], rule: { kind: "lever", label: "Background", offered: (e) => (e.backgrounds?.length ?? 0) > 0, carries: always } },
  { input: "outputFormat", send: ["output_format"], rule: { kind: "lever", label: "Output format", offered: (e) => (e.outputFormats?.length ?? 0) > 0, carries: (v) => v !== "gif" && v !== "svg" } },
  { input: "gifFrames", send: ["frame_count"], rule: { kind: "lever", label: "GIF frames", offered: (e) => e.outputFormats?.includes("gif") === true, mayNotOffer: true } },
  { input: "gifFrameDurationMs", send: ["frame_duration_ms"], rule: { kind: "lever", label: "GIF frame length", offered: (e) => e.outputFormats?.includes("gif") === true, mayNotOffer: true } },
  { input: "svgLevel", send: ["svg_level"], rule: { kind: "lever", label: "SVG detail", offered: (e) => e.outputFormats?.includes("svg") === true || (e.svgLevels?.length ?? 0) > 0, mayNotOffer: true } },
  { input: "imageSetCount", send: ["image_set_count"], rule: { kind: "lever", label: "Image set", offered: (e) => e.imageSet !== undefined, carries: (v) => typeof v === "number" && v <= 1, mayNotOffer: true } },
  { input: "seed", send: ["seed"], rule: { kind: "lever", label: "Seed", offered: (e) => e.noSeed !== true, mayNotOffer: true } },
  { input: "maskUrl", send: ["mask_url"], rule: { kind: "media", label: "A mask (inpainting)" } },
  { input: "baseImageUrl", send: [], rule: { kind: "media", label: "Editing a base picture" } },
  // Another model's own settings: no catalog field offers them.
  { input: "negativePrompt", send: ["negative_prompt"], rule: notOffered("Negative prompt") },
  { input: "imageSubjects", send: ["image_subjects"], rule: notOffered("Named subjects") },
  { input: "renderingSpeed", send: ["rendering_speed"], rule: notOffered("Rendering speed") },
  { input: "styleType", send: ["style_type"], rule: notOffered("Style type") },
  { input: "style", send: [], rule: notOffered("Style") },
  { input: "expandPrompt", send: ["expand_prompt"], rule: notOffered("Prompt expansion") },
  { input: "strength", send: ["strength"], rule: notOffered("Strength") },
  { input: "guidanceScale", send: ["guidance_scale"], rule: notOffered("Guidance scale") },
  { input: "extraParams", send: [], rule: notOffered("Provider settings") },
  { input: "upscaleFactor", send: ["upscale_factor"], rule: notOffered("Upscale factor") },
  { input: "targetResolution", send: [], rule: notOffered("Target resolution") },
  { input: "maskIndexes", send: ["mask_indexs"], rule: notOffered("Mask regions") },
  { input: "taskId", send: [], rule: notOffered("Source task") },
]

const IMAGE_BY_SEND: ReadonlyMap<string, { readonly rule: RouteOnlyKeyRule; readonly name: string }> = new Map(
  ROUTE_ONLY_IMAGE_KEYS.flatMap((k) => k.send.map((s) => [s, { rule: k.rule, name: k.send[0]! }] as const)),
)

/** The entry of `model`, or undefined for a model the catalog does not mark `routeOnly`. */
export function routeOnlyEntryOf(model: unknown): ModelCatalogEntry | undefined {
  const e = typeof model === "string" && Object.hasOwn(MODEL_CATALOG, model) ? MODEL_CATALOG[model] : undefined
  return e?.routeOnly === true ? e : undefined
}

/** What judging one key decided. */
type Verdict = "keep" | "drop" | "refuse"

function judge(rule: RouteOnlyKeyRule | undefined, value: unknown, e: ModelCatalogEntry): Verdict {
  if (!rule) return "drop"
  if (rule.kind !== "lever") return rule.kind === "media" ? (isSetValue(value) ? "refuse" : "drop") : "keep"
  if (!rule.offered(e)) return "drop"
  if (!isSetValue(value)) return "keep"
  return rule.carries?.(value, e) === true ? "keep" : "refuse"
}

/** A setting a run carries that its model offers but its route request cannot carry, and refuses the run. */
export interface RouteOnlyRefusedSetting {
  /** The key as the job input names it. */
  readonly key: string
  /** The setting's name as the person reads it. */
  readonly label: string
}

/**
 * The settings of a video job's input (`input_data`) that refuse the run:
 * set, offered by the model, and not carried by its route request. Empty for
 * a run that can go ahead (every other key is carried or dropped at the send).
 * The input names these keys as the call does.
 */
export function routeOnlyVideoRefusals(e: ModelCatalogEntry, input: Readonly<Record<string, unknown>>): RouteOnlyRefusedSetting[] {
  const out: RouteOnlyRefusedSetting[] = []
  for (const [key, rule] of Object.entries(ROUTE_ONLY_VIDEO_KEYS) as Array<[string, RouteOnlyKeyRule]>) {
    if (judge(rule, input[key], e) === "refuse") out.push({ key, label: rule.label ?? key })
  }
  return out
}

/**
 * A video call's options as its route request takes them: the options the
 * model does not offer dropped. `refused` names any it offers but the request
 * cannot carry (admission refuses such a run first, so a send meets one only
 * if admission was skipped: the send then fails closed), and any key the
 * table does not know (fail closed: a new option is never sent unjudged).
 */
export function routeOnlyVideoOptions(e: ModelCatalogEntry, options: ProviderOptions | undefined): { options: ProviderOptions; refused: string[] } {
  const kept: Record<string, unknown> = {}
  const refused: string[] = []
  for (const [key, value] of Object.entries(options ?? {})) {
    const rule = Object.hasOwn(ROUTE_ONLY_VIDEO_KEYS, key) ? ROUTE_ONLY_VIDEO_KEYS[key as keyof ProviderOptions] : undefined
    if (!rule) {
      if (isSetValue(value)) refused.push(key)
      continue
    }
    const verdict = judge(rule, value, e)
    if (verdict === "keep") kept[key] = value
    else if (verdict === "refuse") refused.push(rule.label ?? key)
  }
  return { options: kept as ProviderOptions, refused }
}

/**
 * The settings of an image job's input that refuse the run (see
 * {@link routeOnlyVideoRefusals}), and the input with every setting the model
 * does not offer left out: what admission builds its request from.
 */
export function routeOnlyImageInput(e: ModelCatalogEntry, input: Readonly<Record<string, unknown>>): { input: Record<string, unknown>; refused: RouteOnlyRefusedSetting[] } {
  const kept: Record<string, unknown> = { ...input }
  const refused: RouteOnlyRefusedSetting[] = []
  for (const k of ROUTE_ONLY_IMAGE_KEYS) {
    if (!Object.hasOwn(input, k.input)) continue
    const verdict = judge(k.rule, input[k.input], e)
    if (verdict === "drop") delete kept[k.input]
    else if (verdict === "refuse") refused.push({ key: k.input, label: k.rule.label ?? k.input })
  }
  return { input: kept, refused }
}

/**
 * An image send's settings (`extraParams`) as the route request takes them:
 * every key the model does not offer dropped, a key the image handlers do not
 * send (a caller's own extras) dropped too, as the default provider ignores a
 * key it does not know; a kept key under the name the route request reads (a
 * lane's other name for it, the edit lane's `image_size`, becomes
 * `aspect_ratio`). `refused` as for {@link routeOnlyVideoOptions}.
 */
export function routeOnlyImageSendSettings(e: ModelCatalogEntry, settings: Readonly<Record<string, unknown>> | undefined): { settings: Record<string, unknown>; refused: string[] } {
  const kept: Record<string, unknown> = {}
  const refused: string[] = []
  for (const [key, value] of Object.entries(settings ?? {})) {
    const known = IMAGE_BY_SEND.get(key)
    const rule = known?.rule
    const verdict = judge(rule, value, e)
    // Two names for one setting: a set value wins over an unset one (a lane sends one of them).
    if (verdict === "keep" && known && !(Object.hasOwn(kept, known.name) && isSetValue(kept[known.name]))) kept[known.name] = value
    else if (verdict === "refuse") refused.push(rule?.label ?? key)
  }
  return { settings: kept, refused }
}

/**
 * What is wrong with how `catalog` offers settings on its models served only
 * by a route: a setting offered whose route request has no field for it, or
 * carries only some of its values (a seed without `noSeed`, a frame rate, HDR,
 * web search, a set of images, a GIF or SVG). Empty when every entry is right.
 */
export function routeOnlyLeverCatalogIssues(catalog: Readonly<Record<string, ModelCatalogEntry>>): string[] {
  const issues: string[] = []
  for (const e of Object.values(catalog)) {
    if (e.routeOnly !== true) continue
    const rules = e.kind === "video" ? Object.values(ROUTE_ONLY_VIDEO_KEYS) : e.kind === "image" ? ROUTE_ONLY_IMAGE_KEYS.map((k) => k.rule) : []
    const labels = new Set<string>()
    for (const rule of rules) if (rule.kind === "lever" && rule.mayNotOffer === true && rule.offered(e)) labels.add(rule.label)
    for (const label of labels) issues.push(`${e.id}: offers ${label}, which a route request cannot carry`)
  }
  return issues
}
