/**
 * The "3D model" result kind (decided 2026-12-27): what a node that makes a 3D
 * model file hands on, and what its job's output says about it. One vocabulary
 * for the editor, the server, the API and the SDK.
 *
 * A finished job's output carries:
 *   - `modelUrl`: the model as ONE file (GLB, USDZ, 3MF, STL) — what a viewer
 *     or a next node can load;
 *   - `modelArchiveUrl`: a ZIP package, for a format that is several files
 *     (OBJ, FBX, USD: the model beside its materials and textures);
 *   - exactly one of the two, and beside it `modelFormat` (the format asked
 *     for), `modelFileName` (the download's name) and `modelBytes` (its size);
 *   - for a GLB, `modelPreviewable`: whether the stored file is one a viewer
 *     may open (a self-contained glTF 2.0 binary that names no other file,
 *     needs no decoder and is within the preview's limits). Absent for every other format, which has no preview.
 */

/** The wire name of the kind: a handle kind, a producer kind, an output type and a Library asset type. */
export const MODEL3D_KIND = "model3d"

/** Every 3D file format a model can be delivered in. */
export const MODEL3D_FORMATS = ["glb", "obj", "usd", "usdz", "fbx", "3mf", "stl"] as const
export type Model3dFormat = (typeof MODEL3D_FORMATS)[number]

/** The formats that are one self-contained file: delivered as that file (`modelUrl`). Every other format is a ZIP package (`modelArchiveUrl`). */
export const MODEL3D_SINGLE_FILE_FORMATS = ["glb", "usdz", "3mf", "stl"] as const satisfies readonly Model3dFormat[]

const SINGLE_FILE: ReadonlySet<string> = new Set(MODEL3D_SINGLE_FILE_FORMATS)
const FORMATS: ReadonlySet<string> = new Set(MODEL3D_FORMATS)

const SINGLE_FILE_CONTENT_TYPES: Readonly<Record<(typeof MODEL3D_SINGLE_FILE_FORMATS)[number], string>> = {
  glb: "model/gltf-binary",
  usdz: "model/vnd.usdz+zip",
  "3mf": "model/3mf",
  stl: "model/stl",
}

/** The content type of a ZIP package. */
export const MODEL3D_ARCHIVE_CONTENT_TYPE = "application/zip"

export function isModel3dFormat(value: unknown): value is Model3dFormat {
  return typeof value === "string" && FORMATS.has(value)
}

/** Whether `format` is delivered as the model file itself (true) or as a ZIP package (false). */
export function model3dIsSingleFile(format: Model3dFormat): boolean {
  return SINGLE_FILE.has(format)
}

/** The download's file name: `model.<format>` for a single file, `model-<format>.zip` for a package. */
export function model3dFileName(format: Model3dFormat): string {
  return model3dIsSingleFile(format) ? `model.${format}` : `model-${format}.zip`
}

/** The stored file's extension: the format's own for a single file, `zip` for a package. */
export function model3dFileExtension(format: Model3dFormat): string {
  return model3dIsSingleFile(format) ? format : "zip"
}

/** The download's content type. */
export function model3dContentType(format: Model3dFormat): string {
  return model3dIsSingleFile(format) ? SINGLE_FILE_CONTENT_TYPES[format as keyof typeof SINGLE_FILE_CONTENT_TYPES] : MODEL3D_ARCHIVE_CONTENT_TYPE
}

/** The fields a finished job's `output_data` carries for a 3D model. */
export interface Model3dJobOutput {
  /** The model as one file (GLB, USDZ, 3MF, STL). Absent for a format delivered as a package. */
  modelUrl?: string
  /** The ZIP package of a format that is several files (OBJ, FBX, USD). Absent for a single-file format. */
  modelArchiveUrl?: string
  /** The file format asked for. */
  modelFormat: Model3dFormat
  /** The download's file name (`model.glb`, `model-obj.zip`). */
  modelFileName: string
  /** The download's size in bytes. */
  modelBytes: number
  /**
   * A GLB only: the stored file was checked when it was stored and is one a
   * viewer may open — a glTF 2.0 binary whose stated length is the file's,
   * that names no file outside itself and needs no decoder. `false`: the file
   * is delivered as a download only. Absent for every other format.
   */
  modelPreviewable?: boolean
}

/** A 3D model result as every surface shows it: its download, and the bare model when there is one. */
export interface Model3dResult {
  /** The model as one file, when the format is a single file. */
  readonly modelUrl?: string
  /** The ZIP package, when the format is several files. */
  readonly modelArchiveUrl?: string
  /** What a person downloads: the model file, else the package. */
  readonly downloadUrl: string
  readonly format: Model3dFormat
  readonly fileName: string
  /** The download's size in bytes, when the output states it. */
  readonly bytes?: number
  /** The download is a ZIP package. */
  readonly isArchive: boolean
  /**
   * A viewer may open the model: it is a GLB in one file and its output says
   * the stored file passed the check (`modelPreviewable: true`). False for
   * every other format and for a GLB whose output does not say so.
   */
  readonly previewable: boolean
}

function linkOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

/**
 * Read a 3D model result off a job's output (or a node's saved result): the
 * one reader every surface uses, so none decides on its own which link is the
 * download. Nothing when the output names no model or an unknown format.
 */
export function model3dOutputOf(output: unknown): Model3dResult | undefined {
  if (typeof output !== "object" || output === null || Array.isArray(output)) return undefined
  const o = output as Record<string, unknown>
  if (!isModel3dFormat(o.modelFormat)) return undefined
  const modelUrl = linkOf(o.modelUrl)
  const modelArchiveUrl = modelUrl === undefined ? linkOf(o.modelArchiveUrl) : undefined
  const downloadUrl = modelUrl ?? modelArchiveUrl
  if (downloadUrl === undefined) return undefined
  const fileName = linkOf(o.modelFileName) ?? model3dFileName(o.modelFormat)
  const bytes = typeof o.modelBytes === "number" && Number.isFinite(o.modelBytes) && o.modelBytes >= 0 ? o.modelBytes : undefined
  return {
    ...(modelUrl !== undefined ? { modelUrl } : { modelArchiveUrl: modelArchiveUrl as string }),
    downloadUrl,
    format: o.modelFormat,
    fileName,
    ...(bytes !== undefined ? { bytes } : {}),
    isArchive: modelUrl === undefined,
    previewable: modelUrl !== undefined && o.modelFormat === "glb" && o.modelPreviewable === true,
  }
}
