/**
 * Split into Layers' run rules — one image in, a base picture and its layers
 * out — read alike by the editor (the node, its config panel, the Run price)
 * and the server (the route, the workflow payload, the worker, price.ee.ts).
 * Pure, with no node type in it: each caller passes the unit's own type (its
 * generated definition / descriptor), so the type id stays in the unit's folders.
 *
 * Prices are not here: the credit ids name rows of the unit's price.ee.ts and
 * its model_pricing seed. A run holds the row for the most images it may return
 * (the layers it may make, plus the base) and settles on the row for the images
 * it really returned.
 *
 * Two models (the node's `provider`): Seedream 5.5, the default, with a size
 * and Max layers; and Nano Banana 3, with a resolution, a layer count (the
 * background included) and a description per layer. With its layer count on
 * auto and no descriptions, Nano Banana 3 decides how many layers it returns
 * (held for LAYER_SPLIT_NB3_HOLD_IMAGES images); with either set, a run holds
 * that many images (decided 2026-12-19). It takes no aspect ratio: with one
 * sent, the model returned the background alone and no layers, so the layers
 * keep the picture's own shape and a ratio saved on a node or sent by a caller
 * is never read (decided 2026-12-21).
 */
import { listCountIsOpen } from "./open-list-count"

/** The sizes a run may ask for: a pixel budget per image (each layer is cropped to its element at about that many pixels), or `auto` — the picture's own size, between 1K and 2K. */
export const LAYER_SPLIT_SIZES = ["1K", "1.5K", "2K", "auto"] as const
export type LayerSplitSize = (typeof LAYER_SPLIT_SIZES)[number]
/** The size a run asks for when none is set. */
export const LAYER_SPLIT_DEFAULT_SIZE: LayerSplitSize = "1K"

/** "Max layers": how many layers a run may make (the base comes on top). More elements than this merge into fewer layers; none are dropped. */
export const LAYER_SPLIT_MAX_LAYERS = { min: 1, max: 99, default: 9 } as const
/** The most images one run returns: the most layers plus the base. */
export const LAYER_SPLIT_MAX_IMAGES = LAYER_SPLIT_MAX_LAYERS.max + 1

/** The longest "what to separate" description, in characters. */
export const LAYER_SPLIT_PROMPT_MAX = 2000

/** The price tier of a size: 1K and 1.5K bill alike, 2K and `auto` alike. */
export type LayerSplitTier = "1k" | "2k"
export const LAYER_SPLIT_TIERS: readonly LayerSplitTier[] = ["1k", "2k"]

const isSize = (v: unknown): v is LayerSplitSize => typeof v === "string" && (LAYER_SPLIT_SIZES as readonly string[]).includes(v)

/** The size a node's data asks for: one of LAYER_SPLIT_SIZES, else the default. */
export function layerSplitSize(size: unknown): LayerSplitSize {
  return isSize(size) ? size : LAYER_SPLIT_DEFAULT_SIZE
}

/** The tier a size bills at. */
export function layerSplitTier(size: unknown): LayerSplitTier {
  const s = layerSplitSize(size)
  return s === "2K" || s === "auto" ? "2k" : "1k"
}

/** "Max layers" from a node's data: a whole number from 1 to 99, else the default (a fraction rounds down). */
export function layerSplitMaxLayers(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN
  if (!Number.isFinite(n)) return LAYER_SPLIT_MAX_LAYERS.default
  return Math.min(LAYER_SPLIT_MAX_LAYERS.max, Math.max(LAYER_SPLIT_MAX_LAYERS.min, Math.floor(n)))
}

/** The most images a run may return for its "Max layers": the layers plus the base (2 to 100) — what the provider is asked for, and what a run holds. */
export function layerSplitImagesHeld(maxLayers: unknown): number {
  return layerSplitMaxLayers(maxLayers) + 1
}

/** The credit id of `images` images (1 to 100, the base included) at `tier`, for the unit of type `type`. */
export function layerSplitCreditId(type: string, tier: LayerSplitTier, images: number): string {
  const k = Math.min(LAYER_SPLIT_MAX_IMAGES, Math.max(1, Math.floor(images)))
  return `${type}:${tier}:${k}`
}

/**
 * The credit id a run of `data` holds: Seedream's size tier at the most images
 * it may return, or Nano Banana 3's resolution at the images it holds for
 * (`layerSplitNb3ImagesHeld`: its layer count, else its number of layer
 * descriptions, else `LAYER_SPLIT_NB3_HOLD_IMAGES`).
 */
export function layerSplitHoldCreditId(type: string, data: Readonly<Record<string, unknown>> | null | undefined): string {
  // Settings whose list count is open (a listing's "up to", open-list-count.ts): the most images a run of the model holds for.
  const open = listCountIsOpen(data)
  if (layerSplitModel(data?.provider) === "nano-banana-3") return layerSplitNb3CreditId(data?.resolution, open ? LAYER_SPLIT_NB3_HOLD_IMAGES : layerSplitNb3ImagesHeld(data))
  return layerSplitCreditId(type, layerSplitTier(data?.size), open ? LAYER_SPLIT_MAX_IMAGES : layerSplitImagesHeld(data?.maxLayers))
}

/** Every credit id of the unit (2 tiers × 1 to 100 images), in order — what price.ee.ts and its seed list. */
export function layerSplitCreditIds(type: string): string[] {
  return LAYER_SPLIT_TIERS.flatMap((tier) => Array.from({ length: LAYER_SPLIT_MAX_IMAGES }, (_, i) => layerSplitCreditId(type, tier, i + 1)))
}

/** A "what to separate" description as a run sends it: trimmed, no longer than LAYER_SPLIT_PROMPT_MAX; undefined when empty (the model then finds the main elements itself). */
export function layerSplitPrompt(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined
  const s = v.trim()
  return s === "" ? undefined : s.slice(0, LAYER_SPLIT_PROMPT_MAX)
}

// =============================================================================
// THE MODEL — Seedream 5.5 (the default) or Nano Banana 3
// =============================================================================

/**
 * The models a run may split with (the node data's `provider`). Seedream 5.5 is the default and takes the
 * size and Max layers above; Nano Banana 3 takes a resolution instead, and its
 * own layer count and layer descriptions (below).
 */
export const LAYER_SPLIT_MODELS = ["seedream-5.5", "nano-banana-3"] as const
export type LayerSplitModel = (typeof LAYER_SPLIT_MODELS)[number]
/** The model a run uses when none is set (every node saved before the choice existed). */
export const LAYER_SPLIT_DEFAULT_MODEL: LayerSplitModel = "seedream-5.5"

/** The model a node's data names: one of LAYER_SPLIT_MODELS, else the default. */
export function layerSplitModel(v: unknown): LayerSplitModel {
  return typeof v === "string" && (LAYER_SPLIT_MODELS as readonly string[]).includes(v) ? (v as LayerSplitModel) : LAYER_SPLIT_DEFAULT_MODEL
}

/** Nano Banana 3's resolutions: each output image (the background and every layer) is made at it. */
export const LAYER_SPLIT_NB3_RESOLUTIONS = ["1K", "2K", "4K", "8K"] as const
export type LayerSplitNb3Resolution = (typeof LAYER_SPLIT_NB3_RESOLUTIONS)[number]
export const LAYER_SPLIT_NB3_DEFAULT_RESOLUTION: LayerSplitNb3Resolution = "1K"

/** The resolution a node's data asks Nano Banana 3 for: one of LAYER_SPLIT_NB3_RESOLUTIONS (any case), else the default. */
export function layerSplitNb3Resolution(v: unknown): LayerSplitNb3Resolution {
  const s = typeof v === "string" ? v.trim().toUpperCase() : ""
  return LAYER_SPLIT_NB3_RESOLUTIONS.find((r) => r === s) ?? LAYER_SPLIT_NB3_DEFAULT_RESOLUTION
}

/**
 * The images a Nano Banana 3 run holds for when the model decides the count
 * (its layer count on auto and no layer descriptions) — the background plus 9
 * layers — and the most it is charged for, as are the most priced rows. A run
 * that returns fewer is charged for what it returned, and one that returns
 * more gets every image but is charged no more than its hold (a run that names
 * its layers gets only the images it was held for: `layerSplitRunImagesDelivered`).
 */
export const LAYER_SPLIT_NB3_HOLD_IMAGES = 10

/** The price ids' stem: `nano-banana-3-layers:<resolution>` prices ONE image; `…:x<N>` prices N. */
export const LAYER_SPLIT_NB3_PRICE_STEM = "nano-banana-3-layers"

/**
 * The credit id of `images` Nano Banana 3 images (1 to LAYER_SPLIT_NB3_HOLD_IMAGES:
 * fewer is 1, more is the hold) at `resolution`: the per-image row for one,
 * `:x<N>` for N (the Kling Image 4.0 set convention).
 */
export function layerSplitNb3CreditId(resolution: unknown, images: number): string {
  const n = Number.isFinite(images) ? Math.min(LAYER_SPLIT_NB3_HOLD_IMAGES, Math.max(1, Math.floor(images))) : LAYER_SPLIT_NB3_HOLD_IMAGES
  const base = `${LAYER_SPLIT_NB3_PRICE_STEM}:${layerSplitNb3Resolution(resolution)}`
  return n === 1 ? base : `${base}:x${n}`
}

/** Every Nano Banana 3 credit id (4 resolutions × 1 to 10 images), in order — what price.ee.ts and its seed list. */
export function layerSplitNb3CreditIds(): string[] {
  return LAYER_SPLIT_NB3_RESOLUTIONS.flatMap((r) => Array.from({ length: LAYER_SPLIT_NB3_HOLD_IMAGES }, (_, i) => layerSplitNb3CreditId(r, i + 1)))
}

// =============================================================================
// NANO BANANA 3'S LAYER CONTROLS — layer count, a description per layer
// (decided 2026-12-19). Each is sent only when set, so a run that sets none
// sends the request it always did. No aspect ratio (decided 2026-12-21): with
// one, the model returned the background alone; `aspectRatio` in a node's data
// or a request is never read.
// =============================================================================

/**
 * The layer counts a Nano Banana 3 run may ask for. The count is the TOTAL,
 * the background included: 4 is the background and 3 element layers.
 */
export const LAYER_SPLIT_NB3_LAYERS = { min: 3, max: 6 } as const

/** A Nano Banana 3 run's layer count: a whole number from 3 to 6, or `auto` (the model decides). */
export type LayerSplitNb3NumLayers = number | "auto"

/**
 * The layer count a node's data asks Nano Banana 3 for: a whole number from 3
 * to 6 (a fraction rounds down, a number out of range moves to the nearer
 * end), else `auto` — `"auto"`, nothing, or anything that is not a number.
 */
export function layerSplitNb3NumLayers(v: unknown): LayerSplitNb3NumLayers {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN
  if (!Number.isFinite(n)) return "auto"
  return Math.min(LAYER_SPLIT_NB3_LAYERS.max, Math.max(LAYER_SPLIT_NB3_LAYERS.min, Math.floor(n)))
}

/**
 * The layer descriptions a Nano Banana 3 run may send: one per layer, the
 * first the background's, then one for each element layer; 3 to 6
 * of them, each 1 to 500 characters.
 */
export const LAYER_SPLIT_NB3_LAYER_PROMPTS = { min: 3, max: 6, maxChars: 500 } as const

/**
 * A node's layer descriptions as a run sends them: each trimmed (a value that
 * is not text is an empty one), in order; undefined when there are none (no
 * list, or an empty one). Never shortened, dropped or padded: a list the model
 * would refuse is refused by `layerSplitNb3Problem`, not quietly changed.
 */
export function layerSplitNb3LayerPrompts(v: unknown): readonly string[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined
  return v.map((p) => (typeof p === "string" ? p.trim() : ""))
}

/** Why a Nano Banana 3 run cannot be sent, as `layerSplitNb3Problem` names it. */
export type LayerSplitNb3Problem =
  | { readonly code: "prompt-count"; readonly count: number }
  | { readonly code: "prompt-blank"; readonly index: number }
  | { readonly code: "prompt-too-long"; readonly index: number }
  | { readonly code: "count-mismatch"; readonly numLayers: number; readonly count: number }

/**
 * Why a run of `data` cannot be sent to Nano Banana 3, or null: its layer
 * descriptions are fewer than 3 or more than 6, one is blank or longer than
 * 500 characters, or its layer count is a number that is not their number
 * (with descriptions, the count is auto or theirs). Null for a Seedream run,
 * which carries none of these. The route answers it with a 400 and the
 * workflow payload fails the node with it, both before anything is held.
 */
export function layerSplitNb3Problem(data: Readonly<Record<string, unknown>> | null | undefined): LayerSplitNb3Problem | null {
  if (layerSplitModel(data?.provider) !== "nano-banana-3") return null
  const prompts = layerSplitNb3LayerPrompts(data?.layerPrompts)
  if (!prompts) return null
  const { min, max, maxChars } = LAYER_SPLIT_NB3_LAYER_PROMPTS
  if (prompts.length < min || prompts.length > max) return { code: "prompt-count", count: prompts.length }
  const blank = prompts.findIndex((p) => p === "")
  if (blank >= 0) return { code: "prompt-blank", index: blank }
  const long = prompts.findIndex((p) => p.length > maxChars)
  if (long >= 0) return { code: "prompt-too-long", index: long }
  const numLayers = layerSplitNb3NumLayers(data?.numLayers)
  if (numLayers !== "auto" && numLayers !== prompts.length) return { code: "count-mismatch", numLayers, count: prompts.length }
  return null
}

/** A problem's sentence, as the route's 400 and the workflow node's error say it (the editor says it in the person's language). */
export function layerSplitNb3ProblemText(problem: LayerSplitNb3Problem): string {
  const { min, max, maxChars } = LAYER_SPLIT_NB3_LAYER_PROMPTS
  switch (problem.code) {
    case "prompt-count":
      return `Layer descriptions: give ${min} to ${max} (the first describes the background), not ${problem.count}.`
    case "prompt-blank":
      return `Layer descriptions: description ${problem.index + 1} is empty. Fill it in or remove it.`
    case "prompt-too-long":
      return `Layer descriptions: description ${problem.index + 1} is longer than ${maxChars} characters.`
    case "count-mismatch":
      return `Layers is ${problem.numLayers}, but there are ${problem.count} layer descriptions: set Layers to auto or to ${problem.count}.`
  }
}

/**
 * The images a Nano Banana 3 run of `data` holds for, and the most it is
 * charged for: its layer count when one is set (the background included),
 * else the number of its layer descriptions, else LAYER_SPLIT_NB3_HOLD_IMAGES
 * (the model decides). Always 1 to LAYER_SPLIT_NB3_HOLD_IMAGES.
 */
export function layerSplitNb3ImagesHeld(data: Readonly<Record<string, unknown>> | null | undefined): number {
  const numLayers = layerSplitNb3NumLayers(data?.numLayers)
  if (numLayers !== "auto") return numLayers
  const prompts = layerSplitNb3LayerPrompts(data?.layerPrompts)
  return prompts ? Math.min(LAYER_SPLIT_NB3_HOLD_IMAGES, prompts.length) : LAYER_SPLIT_NB3_HOLD_IMAGES
}

// =============================================================================
// A RUN — what it holds, settles on and sends
// =============================================================================

/**
 * The images a run of `data` may be charged for: Seedream's Max layers plus
 * the base, or Nano Banana 3's hold (`layerSplitNb3ImagesHeld`). What the
 * worker asks Seedream for, and what the delivery never charges above.
 */
export function layerSplitRunImagesHeld(data: Readonly<Record<string, unknown>> | null | undefined): number {
  return layerSplitModel(data?.provider) === "nano-banana-3" ? layerSplitNb3ImagesHeld(data) : layerSplitImagesHeld(data?.maxLayers)
}

/**
 * Whether the model decides how many layers a run of `data` returns: Nano
 * Banana 3 with its layer count on auto and no layer descriptions. Such a run
 * is held for LAYER_SPLIT_NB3_HOLD_IMAGES images.
 */
export function layerSplitNb3ModelDecides(data: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return layerSplitModel(data?.provider) === "nano-banana-3" && layerSplitNb3NumLayers(data?.numLayers) === "auto" && !layerSplitNb3LayerPrompts(data?.layerPrompts)
}

/**
 * The most images a run of `data` delivers, the base included (decided
 * 2026-12-21): the images it was held for (`layerSplitRunImagesHeld`), so a
 * model that returns more than it was asked for delivers only what was held
 * and charged — Seedream's Max layers plus the base, or the layers a Nano
 * Banana 3 run names (its layer count, else its number of layer descriptions).
 * When Nano Banana 3 decides the count itself, every image it returns is
 * delivered (up to LAYER_SPLIT_MAX_IMAGES) and the charge stops at its hold of
 * 10, as before.
 */
export function layerSplitRunImagesDelivered(data: Readonly<Record<string, unknown>> | null | undefined): number {
  return layerSplitNb3ModelDecides(data) ? LAYER_SPLIT_MAX_IMAGES : layerSplitRunImagesHeld(data)
}

/**
 * The most LAYERS a run of `data` delivers on the node's Layers list, the base
 * picture apart: the images it delivers less the base
 * (`layerSplitRunImagesDelivered`). The delivery keeps the model's first ones
 * up to this, and the run estimate counts an Each wire from Layers by it
 * before a first run (unit.json `listRule`), so the two never disagree.
 */
export function layerSplitRunLayersDelivered(data: Readonly<Record<string, unknown>> | null | undefined): number {
  return Math.max(0, layerSplitRunImagesDelivered(data) - 1)
}

/**
 * The credit id a run of `data` settles on when `images` images were stored
 * (the base included): the same model and size or resolution as its hold, at
 * the images stored — never above the hold.
 */
export function layerSplitSettledCreditId(type: string, data: Readonly<Record<string, unknown>> | null | undefined, images: number): string {
  const n = Math.min(Math.max(1, Math.floor(images)), layerSplitRunImagesHeld(data))
  return layerSplitModel(data?.provider) === "nano-banana-3"
    ? layerSplitNb3CreditId(data?.resolution, n)
    : layerSplitCreditId(type, layerSplitTier(data?.size), n)
}

/** A Nano Banana 3 run's settings as the route and the workflow payload send them (beside its image). A type, not an interface, so it reads as a plain record. Never an aspect ratio (decided 2026-12-21). */
export type LayerSplitNb3RunSettings = {
  readonly provider: "nano-banana-3"
  readonly resolution: LayerSplitNb3Resolution
  readonly prompt?: string
  /** The layer count sent: the one set, else the number of layer descriptions (when 3 to 6); absent = auto. */
  readonly numLayers?: number
  /** Only when there are any. */
  readonly layerPrompts?: readonly string[]
}

/** A run's settings as the route and the workflow payload send them (beside its image). */
export type LayerSplitRunSettings =
  | { readonly maxLayers: number; readonly size: LayerSplitSize; readonly prompt?: string }
  | LayerSplitNb3RunSettings

/**
 * The settings a run of `data` sends, normalized: Seedream's Max layers and
 * size (no `provider`: a Seedream run's job reads as it always did), or Nano
 * Banana 3's `provider` and resolution, with its layer count and layer
 * descriptions only when set. With descriptions and the count on auto, the
 * count sent is their number, so the model returns exactly the layers they
 * describe and the hold is theirs. The prompt only when there is one. An
 * `aspectRatio` in `data` (a node saved with one, a caller that still sends
 * one, a job queued with one) is not read, so it is never sent (decided
 * 2026-12-21).
 */
export function layerSplitRunSettings(data: Readonly<Record<string, unknown>> | null | undefined): LayerSplitRunSettings {
  const prompt = layerSplitPrompt(data?.prompt)
  if (layerSplitModel(data?.provider) === "nano-banana-3") {
    const layerPrompts = layerSplitNb3LayerPrompts(data?.layerPrompts)
    const setCount = layerSplitNb3NumLayers(data?.numLayers)
    const promptCount = layerPrompts && layerPrompts.length >= LAYER_SPLIT_NB3_LAYERS.min && layerPrompts.length <= LAYER_SPLIT_NB3_LAYERS.max ? layerPrompts.length : undefined
    const numLayers = setCount !== "auto" ? setCount : promptCount
    return {
      provider: "nano-banana-3",
      resolution: layerSplitNb3Resolution(data?.resolution),
      ...(prompt ? { prompt } : {}),
      ...(numLayers !== undefined ? { numLayers } : {}),
      ...(layerPrompts ? { layerPrompts } : {}),
    }
  }
  return { maxLayers: layerSplitMaxLayers(data?.maxLayers), size: layerSplitSize(data?.size), ...(prompt ? { prompt } : {}) }
}
