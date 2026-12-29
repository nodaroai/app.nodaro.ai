/**
 * What a provider's 3D model package may hold (decided 2026-12-27), judged on
 * the archive's directory before a single byte is unpacked. The package is one
 * ZIP with the model in the format asked for:
 *
 *   glb / usdz / 3mf / stl   model.<format>                         (one file)
 *   obj                      model.obj, model.mtl, textures/<pictures>
 *   fbx / usd                model.<format>, textures/<pictures>
 *
 * A texture is a picture one level under `textures/`: its extension in either
 * case, its name any plain characters (spaces included), never a separator, a
 * colon, a control character or a leading dot or space.
 *
 * What an archiver adds by itself is DROPPED, neither stored nor a failure
 * (a paid run is not failed for it): `__MACOSX/…`, `.DS_Store`, `Thumbs.db`,
 * and folder entries (the files carry their folder in their names). A dropped
 * entry is never unpacked. A junk or folder name is no pass for an unsafe
 * one: a symbolic link, or a name that climbs out, is absolute or holds a
 * backslash, refuses the package whatever it is called.
 *
 * Any other name refuses the whole package (a nested folder, the model under
 * another case, a file the format does not come with), every such name listed
 * for an admin (`internalDetails`). So does a name listed twice, two names
 * that differ only in letter case, too many entries, an unpacked size over
 * the cap, or an entry packed tighter than a real model ever is.
 *
 * A single-file format is delivered as that file, taken out of the package; a
 * multi-file format is delivered as a package written from the kept entries
 * (lib/model3d-store.ts), which is why every entry in it is held to this list.
 */
import { model3dIsSingleFile, type Model3dFormat } from "@nodaro/shared/media"
import { DeterministicJobError } from "./deterministic-job-error.js"
import type { ZipEntry } from "./zip-archive.js"

const MIB = 1024 * 1024

/**
 * The largest package fetched: the public download path's own ceiling
 * (lib/safe-fetch-bytes.ts). It is streamed to disk, never held in memory.
 */
export const MODEL3D_ARCHIVE_MAX_BYTES = 500 * MIB

/** The most a package may unpack to, over all its entries: the largest model file stored. */
export const MODEL3D_MAX_UNPACKED_BYTES = 1024 * MIB

/** The most entries a package may list: a model, a material file and a folder of texture maps come to far fewer. */
export const MODEL3D_ARCHIVE_MAX_ENTRIES = 64

/**
 * The tightest an entry may be packed (unpacked bytes per packed byte). Text
 * formats (OBJ, USD) pack a few times over and binary ones barely; deflate
 * itself tops out near 1000, which only padding reaches.
 */
export const MODEL3D_MAX_COMPRESSION_RATIO = 100

/** The longest the unpacking of one package may take. */
export const MODEL3D_UNPACK_TIMEOUT_MS = 10 * 60_000

const TEXTURES_FOLDER = "textures/"
/** A picture file's own name inside the textures folder: no separator, colon or control character, no leading dot or space. */
// eslint-disable-next-line no-control-regex
const TEXTURE_FILE = /^(?![ .])[^/\\:\u0000-\u001f\u007f]{1,200}\.(?:png|jpg|jpeg|webp|tga|bmp|tif|tiff|exr|ktx2)$/i
const isTexture = (name: string): boolean => name.startsWith(TEXTURES_FOLDER) && TEXTURE_FILE.test(name.slice(TEXTURES_FOLDER.length))

/** A name that stays where it is put: relative, forward slashes, no `.`/`..`/empty part, no backslash, colon or control character. */
function staysInside(name: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (name.length === 0 || /[\\:\u0000-\u001f\u007f]/.test(name)) return false
  const parts = (name.endsWith("/") ? name.slice(0, -1) : name).split("/")
  return parts.every((part) => part !== "" && part !== "." && part !== "..")
}

/** What an archiver adds by itself: dropped, never stored and never a failure. */
function isArchiverJunk(name: string): boolean {
  if (name.startsWith("__MACOSX/")) return true
  const base = name.slice(name.lastIndexOf("/") + 1).toLowerCase()
  return base === ".ds_store" || base === "thumbs.db"
}

/** How many unexpected names an admin is shown. */
const SHOWN_UNEXPECTED = 20

export type Model3dArchiveRefusal = "no_model" | "unexpected_file" | "duplicate_file" | "too_many_files" | "too_large" | "compression_ratio"

/**
 * A package that is not what the format's documentation describes. Final: the
 * same package would be refused again, so the run fails once and is refunded.
 */
export class Model3dArchiveError extends DeterministicJobError {
  readonly reason: Model3dArchiveRefusal
  /** More than the person's sentence says, for an admin (read by `providerDetailOf`): every unexpected name. */
  internalDetails?: string
  constructor(reason: Model3dArchiveRefusal, message: string) {
    super(message)
    this.name = "Model3dArchiveError"
    this.reason = reason
  }
}

/** A name made safe for an error line a person reads: control characters out, cut short. */
function shown(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, "?").slice(0, 60)
}

function refuse(reason: Model3dArchiveRefusal, detail: string): never {
  throw new Model3dArchiveError(reason, `The 3D model package could not be used: ${detail}.`)
}

/** What to do with an accepted package. */
export type Model3dArchivePlan =
  /** Take this one entry out: it is the model. */
  | { readonly kind: "file"; readonly entry: ZipEntry }
  /** Write a package of these entries, in this order: the model with its materials and textures. */
  | { readonly kind: "package"; readonly entries: readonly ZipEntry[] }

/**
 * Judge a package's directory for `format`. `archiveBytes` is the package's
 * own size. Throws `Model3dArchiveError` on anything outside the documented
 * layout or the caps; otherwise says how the model is delivered.
 */
export function planModel3dArchive(entries: readonly ZipEntry[], format: Model3dFormat, archiveBytes: number): Model3dArchivePlan {
  if (archiveBytes > MODEL3D_ARCHIVE_MAX_BYTES) refuse("too_large", `it is larger than ${MODEL3D_ARCHIVE_MAX_BYTES / MIB} MB`)
  if (entries.length > MODEL3D_ARCHIVE_MAX_ENTRIES) refuse("too_many_files", `it lists ${entries.length} files, more than a model comes with`)
  const single = model3dIsSingleFile(format)
  const modelName = `model.${format}`
  const kept: ZipEntry[] = []
  const unexpected: string[] = []
  for (const entry of entries) {
    // Unsafe whatever it is called: never dropped as junk, never kept.
    if (entry.isSymlink || !staysInside(entry.name)) {
      unexpected.push(entry.name)
      continue
    }
    if (entry.isDirectory || isArchiverJunk(entry.name)) continue
    const accepted = entry.name === modelName || (!single && isTexture(entry.name)) || (format === "obj" && entry.name === "model.mtl")
    if (accepted) kept.push(entry)
    else unexpected.push(entry.name)
  }
  if (unexpected.length > 0) {
    const error = new Model3dArchiveError("unexpected_file", `The 3D model package could not be used: it holds "${shown(unexpected[0]!)}", which a ${format.toUpperCase()} model does not come with.`)
    const more = unexpected.length > SHOWN_UNEXPECTED ? ` and ${unexpected.length - SHOWN_UNEXPECTED} more` : ""
    error.internalDetails = `3D model package (${format}): unexpected entries: ${unexpected.slice(0, SHOWN_UNEXPECTED).map((name) => `"${shown(name)}"`).join(", ")}${more}`
    throw error
  }
  const seen = new Set<string>()
  let model: ZipEntry | undefined
  let unpacked = 0
  for (const entry of kept) {
    // Letter case and the form of an accented letter aside: on many disks one such name overwrites the other.
    const folded = entry.name.normalize("NFC").toLowerCase()
    if (seen.has(folded)) refuse("duplicate_file", `it lists "${shown(entry.name)}" twice`)
    seen.add(folded)
    unpacked += entry.uncompressedSize
    if (unpacked > MODEL3D_MAX_UNPACKED_BYTES) refuse("too_large", `it unpacks to more than ${MODEL3D_MAX_UNPACKED_BYTES / MIB} MB`)
    if (entry.uncompressedSize > entry.compressedSize * MODEL3D_MAX_COMPRESSION_RATIO) {
      refuse("compression_ratio", `"${shown(entry.name)}" is packed tighter than a 3D model can be`)
    }
    if (entry.name === modelName) model = entry
  }
  if (!model || model.uncompressedSize === 0) refuse("no_model", `it holds no ${modelName}`)
  return single ? { kind: "file", entry: model } : { kind: "package", entries: kept }
}
