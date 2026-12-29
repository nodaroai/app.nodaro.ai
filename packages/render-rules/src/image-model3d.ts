/**
 * The run rules of a node that turns photos of an object into a 3D model file
 * (decided 2026-12-27) — read alike by the editor (the node, its config panel,
 * the Run price) and the server (the route, the quote, the workflow payload,
 * the worker, price.ee.ts). Pure, with no node type in it: each caller passes
 * the unit's own type, so the type id stays in the unit's folders.
 *
 * A run takes a front photo and up to five more views (back, left, right, top,
 * bottom), and four settings: the geometry quality, the texture (none, 4K or
 * 8K), the file format, and optionally a face count and a geometry detail.
 * Some settings only go together, and the model refuses a run that breaks one
 * of these rules: `imageModel3dProblem` names it before anything is held.
 *
 * Prices are not here: the credit ids name rows of the unit's price.ee.ts and
 * its model_pricing seed. A run is priced by its quality and its texture
 * alone; the format, the face count, the detail and the number of photos do
 * not change it.
 */
import { MODEL3D_FORMATS, type Model3dFormat } from "@nodaro/shared/media"

/** The geometry qualities, lowest first. */
export const IMAGE_MODEL3D_QUALITIES = ["low", "medium", "high", "xhigh", "ultra"] as const
export type ImageModel3dQuality = (typeof IMAGE_MODEL3D_QUALITIES)[number]
export const IMAGE_MODEL3D_DEFAULT_QUALITY: ImageModel3dQuality = "medium"

/** The texture a model is made with: none (bare geometry), or a 4K or 8K texture. */
export const IMAGE_MODEL3D_TEXTURES = ["none", "4k", "8k"] as const
export type ImageModel3dTexture = (typeof IMAGE_MODEL3D_TEXTURES)[number]
export const IMAGE_MODEL3D_DEFAULT_TEXTURE: ImageModel3dTexture = "4k"

export const IMAGE_MODEL3D_DEFAULT_FORMAT: Model3dFormat = "glb"

/** How fine surface detail is shaped. Only from high quality up. */
export const IMAGE_MODEL3D_DETAILS = ["micro", "smooth"] as const
export type ImageModel3dDetail = (typeof IMAGE_MODEL3D_DETAILS)[number]

/** The face count each quality accepts (both ends included). */
export const IMAGE_MODEL3D_FACE_COUNTS: Readonly<Record<ImageModel3dQuality, { readonly min: number; readonly max: number }>> = {
  low: { min: 10_000, max: 500_000 },
  medium: { min: 30_000, max: 1_000_000 },
  high: { min: 30_000, max: 2_000_000 },
  xhigh: { min: 1_500_000, max: 2_500_000 },
  ultra: { min: 2_000_000, max: 3_500_000 },
}

/** The photo inputs, by input id: the front view (required) first. */
export const IMAGE_MODEL3D_IMAGE_INPUTS = ["front", "back", "left", "right", "top", "bottom"] as const
export type ImageModel3dView = (typeof IMAGE_MODEL3D_IMAGE_INPUTS)[number]

const lower = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "")

/** The quality a node's data asks for: one of the qualities (any case), else the default. */
export function imageModel3dQuality(v: unknown): ImageModel3dQuality {
  return IMAGE_MODEL3D_QUALITIES.find((q) => q === lower(v)) ?? IMAGE_MODEL3D_DEFAULT_QUALITY
}

/** The texture a node's data asks for: one of the textures (any case), else the default. */
export function imageModel3dTexture(v: unknown): ImageModel3dTexture {
  return IMAGE_MODEL3D_TEXTURES.find((t) => t === lower(v)) ?? IMAGE_MODEL3D_DEFAULT_TEXTURE
}

/** The file format a node's data asks for: one of the formats (any case), else the default. */
export function imageModel3dFormat(v: unknown): Model3dFormat {
  return MODEL3D_FORMATS.find((f) => f === lower(v)) ?? IMAGE_MODEL3D_DEFAULT_FORMAT
}

/** Whether a geometry detail can be set at `quality`. */
export function imageModel3dDetailAllowed(quality: ImageModel3dQuality): boolean {
  return quality === "high" || quality === "xhigh" || quality === "ultra"
}

/** The file formats a run with `texture` may ask for: STL carries no texture. */
export function imageModel3dFormats(texture: ImageModel3dTexture): readonly Model3dFormat[] {
  return texture === "none" ? MODEL3D_FORMATS : MODEL3D_FORMATS.filter((f) => f !== "stl")
}

const isUnset = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "")

/** A face count as set: the number, or the number a text spells; NaN for anything else. Undefined when unset. */
function faceCountOf(v: unknown): number | undefined {
  if (isUnset(v)) return undefined
  if (typeof v === "number") return v
  return typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : Number.NaN
}

/** Why a run cannot be sent, as `imageModel3dProblem` names it. */
export type ImageModel3dProblem =
  | { readonly code: "detail-needs-high"; readonly quality: ImageModel3dQuality }
  | { readonly code: "detail-unknown" }
  | { readonly code: "stl-textured" }
  | { readonly code: "face-count-whole" }
  | { readonly code: "face-count-range"; readonly quality: ImageModel3dQuality; readonly min: number; readonly max: number }

/**
 * Why a run of `data` cannot be sent, or null. Each is a combination the model
 * refuses: a geometry detail below high quality, STL with a texture, a face
 * count outside the quality's range. The route answers it with a 400, the
 * quote refuses to price it and the workflow payload fails the node with it,
 * all before anything is held.
 */
export function imageModel3dProblem(data: Readonly<Record<string, unknown>> | null | undefined): ImageModel3dProblem | null {
  const quality = imageModel3dQuality(data?.geometryQuality)
  if (!isUnset(data?.geometryDetail)) {
    if (!IMAGE_MODEL3D_DETAILS.some((d) => d === lower(data?.geometryDetail))) return { code: "detail-unknown" }
    if (!imageModel3dDetailAllowed(quality)) return { code: "detail-needs-high", quality }
  }
  if (imageModel3dFormat(data?.fileFormat) === "stl" && imageModel3dTexture(data?.texture) !== "none") return { code: "stl-textured" }
  const faces = faceCountOf(data?.faceCount)
  if (faces !== undefined) {
    if (!Number.isSafeInteger(faces)) return { code: "face-count-whole" }
    const { min, max } = IMAGE_MODEL3D_FACE_COUNTS[quality]
    if (faces < min || faces > max) return { code: "face-count-range", quality, min, max }
  }
  return null
}

const QUALITY_NAMES: Readonly<Record<ImageModel3dQuality, string>> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", ultra: "Ultra" }
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",")

/** The sentence the server says for a problem (the editor says its own, in the person's language, from the code). */
export function imageModel3dProblemText(problem: ImageModel3dProblem): string {
  switch (problem.code) {
    case "detail-needs-high": return "Geometry detail needs High quality or above: raise the geometry quality, or clear the geometry detail."
    case "detail-unknown": return "Geometry detail must be micro or smooth."
    case "stl-textured": return "STL files carry no texture: set Texture to None, or pick another file format."
    case "face-count-whole": return "Face count must be a whole number."
    case "face-count-range": return `Face count must be between ${thousands(problem.min)} and ${thousands(problem.max)} at ${QUALITY_NAMES[problem.quality]} quality.`
  }
}

/** The request field a problem is about (the path a 400 names). */
export function imageModel3dProblemPath(problem: ImageModel3dProblem): string {
  switch (problem.code) {
    case "detail-needs-high":
    case "detail-unknown": return "geometryDetail"
    case "stl-textured": return "fileFormat"
    case "face-count-whole":
    case "face-count-range": return "faceCount"
  }
}

/** The credit id of one quality and texture: `<type>:<quality>:<texture>`. */
export function imageModel3dCreditId(type: string, quality: ImageModel3dQuality, texture: ImageModel3dTexture): string {
  return `${type}:${quality}:${texture}`
}

/** The credit id a run of `data` holds and is charged: its quality and its texture. */
export function imageModel3dHoldCreditId(type: string, data: Readonly<Record<string, unknown>> | null | undefined): string {
  return imageModel3dCreditId(type, imageModel3dQuality(data?.geometryQuality), imageModel3dTexture(data?.texture))
}

/** Every credit id of the unit (5 qualities × 3 textures), in order — what price.ee.ts and its seed list. */
export function imageModel3dCreditIds(type: string): string[] {
  return IMAGE_MODEL3D_QUALITIES.flatMap((q) => IMAGE_MODEL3D_TEXTURES.map((t) => imageModel3dCreditId(type, q, t)))
}

/**
 * A run's settings as the route and the workflow payload send them (beside its
 * photos), under the node's own field names, so every rule here reads a node's
 * data and a run's request alike. The geometry quality is `geometryQuality`,
 * never `quality`: a server run writes `quality` into a node's settings itself
 * (its draft or full render), which must not change the model made or its price.
 */
export type ImageModel3dRunSettings = {
  readonly geometryQuality: ImageModel3dQuality
  readonly texture: ImageModel3dTexture
  readonly fileFormat: Model3dFormat
  /** Only when set. */
  readonly faceCount?: number
  /** Only when set. */
  readonly geometryDetail?: ImageModel3dDetail
}

/** The settings a run of `data` sends, normalized. Whether they go together is `imageModel3dProblem`'s to say. */
export function imageModel3dRunSettings(data: Readonly<Record<string, unknown>> | null | undefined): ImageModel3dRunSettings {
  const faces = faceCountOf(data?.faceCount)
  const detail = IMAGE_MODEL3D_DETAILS.find((d) => d === lower(data?.geometryDetail))
  return {
    geometryQuality: imageModel3dQuality(data?.geometryQuality),
    texture: imageModel3dTexture(data?.texture),
    fileFormat: imageModel3dFormat(data?.fileFormat),
    ...(faces !== undefined && Number.isSafeInteger(faces) ? { faceCount: faces } : {}),
    ...(detail ? { geometryDetail: detail } : {}),
  }
}

const isWebAddress = (v: string): boolean => /^https?:\/\/\S+$/i.test(v)

/** Why the wired photos cannot be sent. */
export type ImageModel3dImagesProblem = "front-missing" | "view-empty" | "view-not-image"

/**
 * The photos wired into a node's view inputs, from the lane values both
 * engines resolve (`unitInputs`, by input id). The front view is required. A
 * view that is wired but holds nothing (its upstream made no picture), or
 * holds something that is not a web address, is a problem: the run is refused
 * rather than sent without that view. `problem` is the sentence the server
 * says, `code` (and `view`) what the editor says in the person's language.
 */
export function imageModel3dWiredImages(unitInputs: Readonly<Record<string, unknown>> | null | undefined): {
  readonly images: Partial<Record<ImageModel3dView, string>>
  readonly problem?: string
  readonly code?: ImageModel3dImagesProblem
  readonly view?: ImageModel3dView
} {
  const images: Partial<Record<ImageModel3dView, string>> = {}
  for (const view of IMAGE_MODEL3D_IMAGE_INPUTS) {
    const v = unitInputs?.[view]
    if (v === undefined || v === null) continue
    const s = typeof v === "string" ? v.trim() : ""
    if (s === "") return { images, code: "view-empty", view, problem: `The ${view} photo is wired, but its input made no picture.` }
    if (!isWebAddress(s)) return { images, code: "view-not-image", view, problem: `The ${view} photo is wired to something that is not a picture.` }
    images[view] = s
  }
  if (images.front === undefined) return { images, code: "front-missing", problem: "Connect a front photo of the object." }
  return { images }
}

/** The request field each view's photo is sent under (the route's body, the job's payload and its `input_data`). */
export const IMAGE_MODEL3D_VIEW_FIELDS: Readonly<Record<ImageModel3dView, string>> = {
  front: "frontImageUrl",
  back: "backImageUrl",
  left: "leftImageUrl",
  right: "rightImageUrl",
  top: "topImageUrl",
  bottom: "bottomImageUrl",
}

/** The photos as a request carries them: each view under its own field, only the ones given. */
export function imageModel3dRequestImages(images: Partial<Record<ImageModel3dView, string>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const view of IMAGE_MODEL3D_IMAGE_INPUTS) {
    const url = images[view]
    if (typeof url === "string" && url !== "") out[IMAGE_MODEL3D_VIEW_FIELDS[view]] = url
  }
  return out
}

/** The photos a request (or a job's payload) carries, by view: the reverse of `imageModel3dRequestImages`. */
export function imageModel3dImagesOfRequest(request: Readonly<Record<string, unknown>> | null | undefined): Partial<Record<ImageModel3dView, string>> {
  const out: Partial<Record<ImageModel3dView, string>> = {}
  for (const view of IMAGE_MODEL3D_IMAGE_INPUTS) {
    const url = request?.[IMAGE_MODEL3D_VIEW_FIELDS[view]]
    if (typeof url === "string" && url !== "") out[view] = url
  }
  return out
}
