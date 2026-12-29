/**
 * The run rules of a node that paints a texture onto a 3D model from photos of
 * the same object (decided 2026-12-27) — read alike by the editor (the node,
 * its config panel, the Run price) and the server (the route, the quote, the
 * workflow payload, the worker, price.ee.ts). Pure, with no node type in it:
 * each caller passes the unit's own type, so the type id stays in the unit's
 * folders.
 *
 * A run takes ONE 3D model, a GLB file — wired from a node that makes a 3D
 * model, or given as a link — a front photo of the object and up to five more
 * views (the photo inputs and their rules are the ones a photos-to-3D-model
 * node has, image-model3d.ts), and three settings: the texture size (4K or
 * 8K), the file format of the textured model, and optionally whether the
 * model's own UV layout is kept.
 *
 * The model takes a GLB and nothing else: no ZIP package, no other 3D format.
 * A model input that holds no single GLB file — a node that made an OBJ, FBX
 * or USD package, or nothing yet — is refused by name before anything is held.
 *
 * Prices are not here: the credit ids name rows of the unit's price.ee.ts and
 * its model_pricing seed. A run is priced by its texture size alone.
 */
import type { Model3dFormat } from "@nodaro/shared/media"

/** The texture sizes, smaller first. */
export const MESH_TEXTURE_RESOLUTIONS = ["4k", "8k"] as const
export type MeshTextureResolution = (typeof MESH_TEXTURE_RESOLUTIONS)[number]
export const MESH_TEXTURE_DEFAULT_RESOLUTION: MeshTextureResolution = "4k"

/** The file formats a textured model is delivered in. STL carries no texture, so it is not one. */
export const MESH_TEXTURE_FORMATS = ["glb", "obj", "usd", "usdz", "fbx", "3mf"] as const satisfies readonly Model3dFormat[]
export type MeshTextureFormat = (typeof MESH_TEXTURE_FORMATS)[number]
export const MESH_TEXTURE_DEFAULT_FORMAT: MeshTextureFormat = "glb"

/** The input a 3D model is wired into (the unit's input id), and the node-data field a link to one is typed into. */
export const MESH_TEXTURE_MODEL_INPUT = "model"
export const MESH_TEXTURE_MODEL_FIELD = "meshUrl"


/** The one format the model to texture may be in. */
export const MESH_TEXTURE_INPUT_FORMAT: Model3dFormat = "glb"

/** The longest link the model accepts. */
export const MESH_TEXTURE_LINK_MAX_LENGTH = 2048

/**
 * The largest model file a run takes, from an outside link or from the
 * deployment's own storage alike: 500 MB, as the refusal says it (just under
 * the ceiling of the platform's own outside-link copy). The model documents
 * no size limit of its own.
 */
export const MESH_TEXTURE_LINK_MAX_BYTES = 500_000_000

const lower = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "")
const isUnset = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "")

/** The texture size a node's data asks for: one of the sizes (any case), else the default. */
export function meshTextureResolution(v: unknown): MeshTextureResolution {
  return MESH_TEXTURE_RESOLUTIONS.find((r) => r === lower(v)) ?? MESH_TEXTURE_DEFAULT_RESOLUTION
}

/** The file format a node's data asks for: one of the formats (any case), else the default. */
export function meshTextureFormat(v: unknown): MeshTextureFormat {
  return MESH_TEXTURE_FORMATS.find((f) => f === lower(v)) ?? MESH_TEXTURE_DEFAULT_FORMAT
}

/** Whether the model's UV layout is kept, as a node's data says it: true or false (also spelled as text), else unset. */
function preserveUvOf(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v
  const s = lower(v)
  return s === "true" ? true : s === "false" ? false : undefined
}

/** Why a run's settings cannot be sent, as `meshTextureProblem` names it. */
export type MeshTextureProblem =
  | { readonly code: "resolution-unknown" }
  | { readonly code: "format-unknown" }
  | { readonly code: "stl-format" }
  | { readonly code: "preserve-uv-unknown" }

/** A setting that is set (in any case) to something its list does not hold. */
const offList = (v: unknown, list: readonly string[]): boolean => !isUnset(v) && !list.includes(lower(v))

/**
 * Why a run of `data` cannot be sent, or null: STL as the file format (it
 * carries no texture, and the model does not make it), a texture size or a
 * file format the model does not make (never changed to the default for the
 * person: the texture size is the price), or a UV setting that is neither on
 * nor off. The route answers it with a 400, the quote refuses to
 * price it and the workflow payload fails the node with it, all before
 * anything is held.
 */
export function meshTextureProblem(data: Readonly<Record<string, unknown>> | null | undefined): MeshTextureProblem | null {
  if (lower(data?.fileFormat) === "stl") return { code: "stl-format" }
  if (offList(data?.textureResolution, MESH_TEXTURE_RESOLUTIONS)) return { code: "resolution-unknown" }
  if (offList(data?.fileFormat, MESH_TEXTURE_FORMATS)) return { code: "format-unknown" }
  if (!isUnset(data?.preserveUv) && preserveUvOf(data?.preserveUv) === undefined) return { code: "preserve-uv-unknown" }
  return null
}

/** The sentence the server says for a problem (the editor says its own, in the person's language, from the code). */
export function meshTextureProblemText(problem: MeshTextureProblem): string {
  switch (problem.code) {
    case "resolution-unknown": return `The texture size must be ${MESH_TEXTURE_RESOLUTIONS.join(" or ")}.`
    case "format-unknown": return `The file format must be one of ${MESH_TEXTURE_FORMATS.join(", ")}.`
    case "stl-format": return "STL files carry no texture: pick another file format."
    case "preserve-uv-unknown": return "Keep the model's UV layout must be on or off."
  }
}

/** The request field a problem is about (the path a 400 names). */
export function meshTextureProblemPath(problem: MeshTextureProblem): string {
  switch (problem.code) {
    case "resolution-unknown": return "textureResolution"
    case "format-unknown": return "fileFormat"
    case "stl-format": return "fileFormat"
    case "preserve-uv-unknown": return "preserveUv"
  }
}

/** The credit id of one texture size: `<type>:<size>`. */
export function meshTextureCreditId(type: string, resolution: MeshTextureResolution): string {
  return `${type}:${resolution}`
}

/** The credit id a run of `data` holds and is charged: its texture size. */
export function meshTextureHoldCreditId(type: string, data: Readonly<Record<string, unknown>> | null | undefined): string {
  return meshTextureCreditId(type, meshTextureResolution(data?.textureResolution))
}

/** Every credit id of the unit (one per texture size), in order — what price.ee.ts and its seed list beside the bare id. */
export function meshTextureCreditIds(type: string): string[] {
  return MESH_TEXTURE_RESOLUTIONS.map((r) => meshTextureCreditId(type, r))
}

/** A run's settings as the route and the workflow payload send them (beside its model and photos), under the node's own field names. */
export type MeshTextureRunSettings = {
  readonly textureResolution: MeshTextureResolution
  readonly fileFormat: MeshTextureFormat
  /** Only when set. */
  readonly preserveUv?: boolean
}

/** The settings a run of `data` sends, normalized. Whether they can be sent is `meshTextureProblem`'s to say. */
export function meshTextureRunSettings(data: Readonly<Record<string, unknown>> | null | undefined): MeshTextureRunSettings {
  const preserveUv = preserveUvOf(data?.preserveUv)
  return {
    textureResolution: meshTextureResolution(data?.textureResolution),
    fileFormat: meshTextureFormat(data?.fileFormat),
    ...(preserveUv !== undefined ? { preserveUv } : {}),
  }
}

/** Why the model to texture cannot be sent. */
export type MeshTextureModelProblem = "model-missing" | "model-empty" | "model-not-link" | "model-link-long" | "model-format"

/**
 * A file extension that names a 3D file (or a package of one) that is not a
 * GLB. A link whose name ends in one is refused by that name; any other name
 * is read by its bytes on the server (a GLB says so in its first four).
 */
const OTHER_MODEL_EXTENSIONS: ReadonlySet<string> = new Set(["obj", "mtl", "fbx", "usd", "usda", "usdc", "usdz", "3mf", "stl", "gltf", "ply", "dae", "blend", "zip"])

/** The extension of a link's file name, lower-cased ("" when it has none or is not a web address). */
export function meshTextureLinkExtension(link: string): string {
  let path: string
  try {
    path = new URL(link).pathname
  } catch {
    return ""
  }
  const name = path.slice(path.lastIndexOf("/") + 1)
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

const isWebAddress = (v: string): boolean => /^https?:\/\/\S+$/i.test(v)

/** Why `link` cannot be the model to texture, judged on the link alone; undefined when it may be one. */
export function meshTextureLinkProblem(link: string): { readonly code: MeshTextureModelProblem; readonly problem: string; readonly format?: string } | undefined {
  if (!isWebAddress(link)) return { code: "model-not-link", problem: "The 3D model must be a link to a GLB file." }
  if (link.length > MESH_TEXTURE_LINK_MAX_LENGTH) return { code: "model-link-long", problem: `The link to the 3D model is longer than ${MESH_TEXTURE_LINK_MAX_LENGTH} characters.` }
  const ext = meshTextureLinkExtension(link)
  if (OTHER_MODEL_EXTENSIONS.has(ext)) {
    const format = ext.toUpperCase()
    return { code: "model-format", format, problem: `The 3D model must be a GLB file: ${format} files cannot be textured.` }
  }
  return undefined
}

/**
 * The model a run textures: the one wired into the node's model input (the
 * lane value both engines resolve, `unitInputs`, by input id), else the link
 * in the node's data. A wired input that holds nothing is a problem, never
 * read as unwired: its node made a package of several files (OBJ, FBX, USD),
 * which has no single model file to hand on, or has not run. `problem` is the
 * sentence the server says, `code` (and `format`) what the editor says in the
 * person's language.
 */
export function meshTextureModel(
  unitInputs: Readonly<Record<string, unknown>> | null | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
): { readonly url?: string; readonly code?: MeshTextureModelProblem; readonly problem?: string; readonly format?: string } {
  const wired = unitInputs?.[MESH_TEXTURE_MODEL_INPUT]
  let link: string
  if (wired !== undefined && wired !== null) {
    link = typeof wired === "string" ? wired.trim() : ""
    if (link === "") return { code: "model-empty", problem: "The 3D model input is wired, but it holds no GLB file: set the node before it to the GLB format and run it." }
  } else {
    const typed = data?.[MESH_TEXTURE_MODEL_FIELD]
    link = typeof typed === "string" ? typed.trim() : ""
    if (link === "") return { code: "model-missing", problem: "Connect a 3D model (a GLB file), or give a link to one." }
  }
  const refused = meshTextureLinkProblem(link)
  return refused ?? { url: link }
}
