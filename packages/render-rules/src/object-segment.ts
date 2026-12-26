/**
 * Segment Objects' run rules — one picture in, one transparent PNG per object
 * out (Nano Banana 3 Segment) — read alike by the editor (the node, its config
 * panel, the Run price) and the server (the route, the workflow payload, the
 * worker, price.ee.ts). Pure, with no node type in it: each caller passes the
 * unit's own type (its generated definition / descriptor), so the type id stays
 * in the unit's folders.
 *
 * What to cut is named (`objects`, 1 to 6 names) and/or marked on a copy of the
 * picture (a red box or circle around it, wired into the node's marked-image
 * input). The model returns one cutout per name, in the names' order; with a
 * marked copy alone it returns the marked object.
 *
 * Prices are not here: the credit ids name rows of the unit's price.ee.ts and
 * its model_pricing seed. A run is priced per object returned (decided
 * 2026-12-19): it holds the row for the objects it asks for (its names, or
 * OBJECT_SEGMENT_MAX_OBJECTS when only a marked copy says what to cut) and
 * settles on the row for the cutouts it really stored, never above the hold.
 */
import { listCountIsOpen } from "./open-list-count"

/** The sizes every cutout may be made at. */
export const OBJECT_SEGMENT_RESOLUTIONS = ["1K", "2K", "4K", "8K"] as const
export type ObjectSegmentResolution = (typeof OBJECT_SEGMENT_RESOLUTIONS)[number]
/** The size a run asks for when none is set (the model's own default). */
export const OBJECT_SEGMENT_DEFAULT_RESOLUTION: ObjectSegmentResolution = "1K"

/**
 * Where each cutout sits: `original` keeps the picture's shape with the object
 * in its place and everything else transparent; `centered` crops tightly
 * around the object (its size varies) and redraws it as a cleaner version.
 */
export const OBJECT_SEGMENT_PLACEMENTS = ["original", "centered"] as const
export type ObjectSegmentPlacement = (typeof OBJECT_SEGMENT_PLACEMENTS)[number]
/** The placement a run asks for when none is set (the model's own default, the faithful one). */
export const OBJECT_SEGMENT_DEFAULT_PLACEMENT: ObjectSegmentPlacement = "original"

/** The object names a run may send: 1 to 6, each 1 to 200 characters. */
export const OBJECT_SEGMENT_OBJECTS = { min: 1, max: 6, maxChars: 200 } as const
/** The most cutouts one run returns, and the most it is held and charged for. */
export const OBJECT_SEGMENT_MAX_OBJECTS = OBJECT_SEGMENT_OBJECTS.max
/** The longest extra instruction (`prompt`), in characters. */
export const OBJECT_SEGMENT_PROMPT_MAX = 500

/** The resolution a node's data asks for: one of OBJECT_SEGMENT_RESOLUTIONS (any case), else the default. */
export function objectSegmentResolution(v: unknown): ObjectSegmentResolution {
  const s = typeof v === "string" ? v.trim().toUpperCase() : ""
  return OBJECT_SEGMENT_RESOLUTIONS.find((r) => r === s) ?? OBJECT_SEGMENT_DEFAULT_RESOLUTION
}

/** The placement a node's data asks for: one of OBJECT_SEGMENT_PLACEMENTS (any case), else the default. */
export function objectSegmentPlacement(v: unknown): ObjectSegmentPlacement {
  const s = typeof v === "string" ? v.trim().toLowerCase() : ""
  return OBJECT_SEGMENT_PLACEMENTS.find((p) => p === s) ?? OBJECT_SEGMENT_DEFAULT_PLACEMENT
}

/**
 * A node's object names as a run sends them: each trimmed (a value that is not
 * text is an empty one), in order; undefined when there are none (no list, or
 * an empty one). Never shortened, dropped or padded: a list the model would
 * refuse is refused by `objectSegmentProblem`, not quietly changed.
 */
export function objectSegmentObjects(v: unknown): readonly string[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined
  return v.map((name) => (typeof name === "string" ? name.trim() : ""))
}

/** An extra instruction as a run sends it: trimmed; undefined when empty. Its length is judged by `objectSegmentProblem`. */
export function objectSegmentPrompt(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined
  const s = v.trim()
  return s === "" ? undefined : s
}

/** Why a run cannot be sent, as `objectSegmentProblem` names it. */
export type ObjectSegmentProblem =
  | { readonly code: "nothing-to-cut" }
  | { readonly code: "object-count"; readonly count: number }
  | { readonly code: "object-blank"; readonly index: number }
  | { readonly code: "object-too-long"; readonly index: number }
  | { readonly code: "prompt-too-long" }

/**
 * Why a run of `data` cannot be sent, or null: it names no object and has no
 * marked copy (`hasMarkedImage`), names more than 6, one name is blank or
 * longer than 200 characters, or its extra instruction is longer than 500. The
 * route answers it with a 400 and the workflow payload fails the node with it,
 * both before anything is held.
 */
export function objectSegmentProblem(
  data: Readonly<Record<string, unknown>> | null | undefined,
  hasMarkedImage: boolean,
): ObjectSegmentProblem | null {
  const names = objectSegmentObjects(data?.objects)
  if (!names && !hasMarkedImage) return { code: "nothing-to-cut" }
  if (names) {
    if (names.length > OBJECT_SEGMENT_OBJECTS.max) return { code: "object-count", count: names.length }
    const blank = names.findIndex((n) => n === "")
    if (blank >= 0) return { code: "object-blank", index: blank }
    const long = names.findIndex((n) => n.length > OBJECT_SEGMENT_OBJECTS.maxChars)
    if (long >= 0) return { code: "object-too-long", index: long }
  }
  const prompt = objectSegmentPrompt(data?.prompt)
  if (prompt && prompt.length > OBJECT_SEGMENT_PROMPT_MAX) return { code: "prompt-too-long" }
  return null
}

/** A problem's sentence, as the route's 400 and the workflow node's error say it (the editor says it in the person's language). */
export function objectSegmentProblemText(problem: ObjectSegmentProblem): string {
  const { max, maxChars } = OBJECT_SEGMENT_OBJECTS
  switch (problem.code) {
    case "nothing-to-cut":
      return "Name at least one object to cut out, or wire a marked image (a copy of the picture with a red box or circle around the object)."
    case "object-count":
      return `Objects: name at most ${max}, not ${problem.count}.`
    case "object-blank":
      return `Objects: object ${problem.index + 1} is empty. Fill it in or remove it.`
    case "object-too-long":
      return `Objects: object ${problem.index + 1} is longer than ${maxChars} characters.`
    case "prompt-too-long":
      return `Extra instructions: longer than ${OBJECT_SEGMENT_PROMPT_MAX} characters.`
  }
}

/** The field a problem is about, as a validation issue's path. */
export function objectSegmentProblemPath(problem: ObjectSegmentProblem): string {
  switch (problem.code) {
    case "nothing-to-cut":
    case "object-count":
      return "objects"
    case "object-blank":
    case "object-too-long":
      return `objects.${problem.index}`
    case "prompt-too-long":
      return "prompt"
  }
}

/**
 * The cutouts a run of `data` holds for, and the most it is charged for and
 * delivers: one per object name (1 to 6), or OBJECT_SEGMENT_MAX_OBJECTS when it
 * names none (a marked copy alone: the model decides what the marks hold).
 */
export function objectSegmentImagesHeld(data: Readonly<Record<string, unknown>> | null | undefined): number {
  const names = objectSegmentObjects(data?.objects)
  return names ? Math.min(OBJECT_SEGMENT_MAX_OBJECTS, Math.max(1, names.length)) : OBJECT_SEGMENT_MAX_OBJECTS
}

/**
 * The credit id of `images` cutouts (1 to OBJECT_SEGMENT_MAX_OBJECTS: fewer is
 * 1, more is the most) at `resolution`, for the unit of type `type`: the
 * per-object row `<type>:<resolution>` for one, `…:x<N>` for N.
 */
export function objectSegmentCreditId(type: string, resolution: unknown, images: number): string {
  const n = Number.isFinite(images) ? Math.min(OBJECT_SEGMENT_MAX_OBJECTS, Math.max(1, Math.floor(images))) : OBJECT_SEGMENT_MAX_OBJECTS
  const base = `${type}:${objectSegmentResolution(resolution)}`
  return n === 1 ? base : `${base}:x${n}`
}

/**
 * The credit id a run of `data` holds: its resolution at the cutouts it holds
 * for (`objectSegmentImagesHeld`). Settings whose list count is open (a
 * listing's "up to", open-list-count.ts: the names are typed at run time)
 * price the most a run holds for.
 */
export function objectSegmentHoldCreditId(type: string, data: Readonly<Record<string, unknown>> | null | undefined): string {
  return objectSegmentCreditId(type, data?.resolution, listCountIsOpen(data) ? OBJECT_SEGMENT_MAX_OBJECTS : objectSegmentImagesHeld(data))
}

/**
 * The credit id a run of `data` settles on when `images` cutouts were stored:
 * the same resolution as its hold, at the cutouts stored — never above the hold.
 */
export function objectSegmentSettledCreditId(type: string, data: Readonly<Record<string, unknown>> | null | undefined, images: number): string {
  const n = Math.min(Math.max(1, Math.floor(images)), objectSegmentImagesHeld(data))
  return objectSegmentCreditId(type, data?.resolution, n)
}

/** Every credit id of the unit (4 resolutions × 1 to 6 cutouts), in order — what price.ee.ts and its seed list. */
export function objectSegmentCreditIds(type: string): string[] {
  return OBJECT_SEGMENT_RESOLUTIONS.flatMap((r) => Array.from({ length: OBJECT_SEGMENT_MAX_OBJECTS }, (_, i) => objectSegmentCreditId(type, r, i + 1)))
}

/** A run's settings as the route and the workflow payload send them (beside its picture and its marked copy). */
export type ObjectSegmentRunSettings = {
  /** Only when there are any. */
  readonly objects?: readonly string[]
  readonly placement: ObjectSegmentPlacement
  readonly resolution: ObjectSegmentResolution
  /** Only when there is one. */
  readonly prompt?: string
}

/** The settings a run of `data` sends, normalized: the names and the extra instruction only when set. */
export function objectSegmentRunSettings(data: Readonly<Record<string, unknown>> | null | undefined): ObjectSegmentRunSettings {
  const objects = objectSegmentObjects(data?.objects)
  const prompt = objectSegmentPrompt(data?.prompt)
  return {
    ...(objects ? { objects } : {}),
    placement: objectSegmentPlacement(data?.placement),
    resolution: objectSegmentResolution(data?.resolution),
    ...(prompt ? { prompt } : {}),
  }
}

const isWebAddress = (v: string): boolean => /^https?:\/\/\S+$/i.test(v)

/** Why a wired marked-image input cannot be sent: it made no picture, or holds something that is not one. */
export type ObjectSegmentMarkedProblem = "marked-empty" | "marked-not-image"

/**
 * The marked copy wired into a node's marked-image input, from the lane value
 * both engines resolve (`unitInputs`, by input id). An input that is wired but
 * holds nothing (its upstream made no picture), or holds something that is not
 * a web address, is a problem: the run is refused rather than sent without it.
 * `problem` is the sentence the server says, `code` what the editor says in
 * the person's language.
 */
export function objectSegmentWiredMarkedImage(
  unitInputs: Readonly<Record<string, unknown>> | null | undefined,
  inputId: string,
): { readonly url?: string; readonly problem?: string; readonly code?: ObjectSegmentMarkedProblem } {
  const v = unitInputs?.[inputId]
  if (v === undefined || v === null) return {}
  const s = typeof v === "string" ? v.trim() : ""
  if (s === "") return { problem: "Marked image is wired, but its input made no picture.", code: "marked-empty" }
  if (!isWebAddress(s)) return { problem: "Marked image is wired to something that is not a picture.", code: "marked-not-image" }
  return { url: s }
}
