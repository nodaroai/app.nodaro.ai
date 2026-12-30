/**
 * A price-list id read as the pricing page states it: the request it prices
 * (seconds, size, level, with a reference or with sound), what one price buys
 * (one result, or a unit of a rate), and what the model makes.
 *
 * Read from the id's own parts, which the platform composes when it prices a
 * run (`<model>:8s:720p`, `<model>:2K`, `<model>:high`, `<model>:per-1k-chars`).
 * A part this reader does not know leaves `clean` false: the full table lists
 * only ids read whole, so it never states a request it cannot word. The bare
 * model id is what a request that names no setting is charged: its seconds and
 * size are the defaults the catalog declares for the model ({@link bareDefaults}).
 */
import type { ModelCatalogEntry, ModelMode } from "@nodaro/shared/model-catalog"
import { FRAME_REFS_PRICE_PART } from "@nodaro/shared/models"
import type { PricingPageKind, PricingPageResultKind, PricingPageSetting, PricingPageUnit } from "@nodaro/shared/pricing-page"

export interface ReadRequest {
  readonly setting: PricingPageSetting
  readonly unit: PricingPageUnit
  /** Every part of the id was read. */
  readonly clean: boolean
}

/** Levels as the price ids name them (lower-cased). `auto` is not one: its price is the most a run may cost, held and settled after. */
const QUALITIES: ReadonlySet<string> = new Set(["low", "medium", "high", "xhigh", "max", "quality", "turbo"])

type Entry = Pick<ModelCatalogEntry, "id" | "kind" | "modes" | "defaultDuration" | "defaultResolution">

/**
 * What a request that names no setting runs at: only what the catalog declares
 * on the model (`defaultDuration`, `defaultResolution`), its size spelled as a
 * price id's own part is read (`readMeasure`: "1080P" and "2 MP" read as
 * "1080p" and "2MP"), so the default request reads exactly as the named row of
 * the same request. Never a price's note (free text) nor a family's editor
 * default: a size the catalog does not declare is not stated (decided on 6
 * December 2026, in code, in this file).
 */
export function bareDefaults(entry: Entry): { readonly seconds: number | null; readonly resolution: string | null } {
  const seconds = typeof entry.defaultDuration === "number" ? entry.defaultDuration : null
  const declared = typeof entry.defaultResolution === "string" ? readMeasure(entry.defaultResolution.replace(/\s+/g, ""), false, true) : null
  return { seconds, resolution: declared?.resolution ?? null }
}

/** What the model makes, as the page groups it. */
export function kindOf(entry: Pick<ModelCatalogEntry, "kind" | "modes">): PricingPageKind {
  const modes: ReadonlySet<string> = new Set(entry.modes)
  if (entry.kind === "video") return modes.has("t2v") || modes.has("i2v") ? "video" : "other"
  if (entry.kind === "image") return modes.has("t2i") || modes.has("i2i") || modes.has("edit") ? "image" : "other"
  if (modes.has("tts") || modes.has("dialogue")) return "voice"
  if (modes.has("music")) return "music"
  return "other"
}

/**
 * What one result of a model running in each mode is: an image, a video, a
 * sound, or none of the three (a transcript, timings, an analysis: null).
 * Every mode is listed, so a new mode fails the typecheck until it says what
 * it makes; `__tests__/setting.test.ts` holds each to what the node it runs in
 * outputs (lib/node-registry.ts).
 */
export const RESULT_KIND_OF_MODE: Readonly<Record<ModelMode, PricingPageResultKind | null>> = {
  t2i: "image",
  i2i: "image",
  edit: "image",
  upscale: "image",
  "remove-bg": "image",
  i2v: "video",
  t2v: "video",
  v2v: "video",
  extend: "video",
  "motion-transfer": "video",
  "lip-sync": "video",
  "video-upscale": "video",
  "video-depth": "video",
  tts: "audio",
  music: "audio",
  sfx: "audio",
  "voice-design": "audio",
  "voice-changer": "audio",
  isolation: "audio",
  dubbing: "audio",
  dialogue: "audio",
  "scene-audio": "audio",
  // Laid over the video on the Video SFX node, which outputs the video.
  "video-to-audio": "video",
  separation: "audio",
  stt: null,
  "forced-alignment": null,
  "video-analysis": null,
  "video-audit": null,
}

/**
 * What one result of the model is: the one its modes agree on; null where
 * they make none of the three, or disagree. A model that lists no mode makes
 * what its catalog `kind` is (an image, a video or a sound).
 */
export function resultKindOf(entry: Pick<ModelCatalogEntry, "modes" | "kind">): PricingPageResultKind | null {
  if (entry.modes.length === 0) return entry.kind
  const kinds = new Set(entry.modes.map((mode) => RESULT_KIND_OF_MODE[mode] ?? null))
  return kinds.size === 1 ? [...kinds][0]! : null
}

/** Whether `priceId` is one of the model's own: the model's id, or the id followed by its parts. */
export function isOwnPriceId(modelId: string, priceId: string): boolean {
  return priceId === modelId || priceId.startsWith(`${modelId}:`)
}

interface Parts {
  seconds: number | null
  resolution: string | null
  quality: string | null
  withReference: boolean
  framesWithReferences?: true
  withAudio: boolean
  unit: PricingPageUnit
}

/** A size, a length or a level (a part that may end in `-ref`), or null. */
function readMeasure(core: string, video: boolean, ref: boolean): Partial<Parts> | null {
  let m: RegExpExecArray | null
  if ((m = /^(\d+(?:\.\d+)?)s$/.exec(core))) return { seconds: Number(m[1]) }
  if (!ref && video && (m = /^(\d+)$/.exec(core))) return { seconds: Number(m[1]) }
  if ((m = /^(\d+)p$/i.exec(core))) return { resolution: `${m[1]}p` }
  if ((m = /^(\d+)k$/i.exec(core))) return { resolution: `${m[1]}K` }
  if ((m = /^(\d+(?:\.\d+)?)mp$/i.exec(core))) return { resolution: `${m[1]}MP` }
  return null
}

/** A rate's unit, or null. */
function readUnit(part: string): PricingPageUnit | null {
  let m: RegExpExecArray | null
  if ((m = /^per-(\d+)(k)?-chars$/.exec(part))) return { kind: "characters", per: Number(m[1]) * (m[2] ? 1000 : 1) }
  if ((m = /^per-(\d+)s$/.exec(part))) return { kind: "seconds", per: Number(m[1]) }
  if (part === "per-sec" || part === "per-second") return { kind: "seconds", per: 1 }
  if ((m = /^per-(\d+)m$/.exec(part))) return { kind: "minutes", per: Number(m[1]) }
  return null
}

/** What one part says, or null when the part is not one this reader knows. */
function readPart(part: string, video: boolean): Partial<Parts> | null {
  const ref = part.endsWith("-ref")
  if (ref) {
    const measure = readMeasure(part.slice(0, -"-ref".length), video, true)
    return measure ? { ...measure, withReference: true } : null
  }
  const measure = readMeasure(part, video, false)
  if (measure) return measure
  if (part === "vref") return { withReference: true }
  // Reference images beside the frames of the run (Kling 3 Omni): not what its run from reference images alone is charged.
  if (part === FRAME_REFS_PRICE_PART) return { withReference: true, framesWithReferences: true }
  if (part === "audio") return { withAudio: true }
  if (QUALITIES.has(part.toLowerCase())) return { quality: part.toLowerCase() }
  const unit = readUnit(part)
  return unit ? { unit } : null
}

/** `priceId` (one of `entry`'s own, {@link isOwnPriceId}) read as the request it prices. */
export function readRequest(entry: Entry, priceId: string): ReadRequest {
  if (priceId === entry.id) {
    const defaults = bareDefaults(entry)
    return {
      setting: {
        seconds: defaults.seconds,
        resolution: defaults.resolution,
        quality: null,
        withReference: false,
        withAudio: false,
        isDefault: true,
      },
      unit: { kind: "result" },
      clean: true,
    }
  }
  const empty: Parts = { seconds: null, resolution: null, quality: null, withReference: false, withAudio: false, unit: { kind: "result" } }
  const rest = isOwnPriceId(entry.id, priceId) ? priceId.slice(entry.id.length + 1) : ""
  const video = entry.kind === "video"
  const read = rest.split(":").map((part) => readPart(part, video))
  const parts = read.reduce<Parts>((acc, part) => (part ? { ...acc, ...part } : acc), empty)
  const clean = rest.length > 0 && read.every((part) => part !== null)
  const { unit, ...setting } = parts
  return { setting: { ...setting, isDefault: false }, unit, clean }
}

/**
 * The parts of a price id that name no setting of a request that names none:
 * no input images (`0ref`), and on a model that only edits its one source
 * image (`1ref`), which every edit carries.
 */
function impliedPart(entry: Entry, part: string): boolean {
  return part === "0ref" || (part === "1ref" && !entry.modes.some((mode) => mode === "t2i" || mode === "t2v"))
}

/**
 * A request that names no setting, read from the id it is charged under
 * (`chargedId`, `no-settings.ts`), so the row says what its price is for: the
 * size, length and level that id names ("1MP" where that is what such a run
 * renders), the parts every such run carries left out. Where the id is the
 * bare one, not one of the model's own, or names something this reader cannot
 * word whole, the defaults the catalog declares (`readRequest` of the bare id).
 */
export function chargedDefaultRead(entry: Entry, chargedId: string): ReadRequest {
  const declared = readRequest(entry, entry.id)
  if (chargedId === entry.id || !isOwnPriceId(entry.id, chargedId)) return declared
  const named = chargedId.slice(entry.id.length + 1).split(":").filter((part) => !impliedPart(entry, part))
  if (named.length === 0) return declared
  const read = readRequest(entry, `${entry.id}:${named.join(":")}`)
  if (!read.clean || read.unit.kind !== "result") return declared
  return { ...read, setting: { ...read.setting, isDefault: true } }
}

/** Two requests that state the same thing (the default flag aside). */
export function sameRequest(a: ReadRequest, b: ReadRequest): boolean {
  const s = a.setting
  const t = b.setting
  return (
    s.seconds === t.seconds &&
    s.resolution === t.resolution &&
    s.quality === t.quality &&
    s.withReference === t.withReference &&
    s.framesWithReferences === t.framesWithReferences &&
    s.withAudio === t.withAudio &&
    JSON.stringify(a.unit) === JSON.stringify(b.unit)
  )
}
