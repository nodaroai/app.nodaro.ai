import { MODEL3D_FORMATS, model3dFileExtension, model3dFileName } from "@nodaro/shared/media"

/** A stored 3D model's address: `…/models/<name>.<ext>` (lib/storage.ts `modelObjectKey`). */
const STORED_MODEL_PATH = /\/models\/[^/]+\.([a-z0-9]+)$/i

/**
 * The name a stored 3D model is saved under by `GET /v1/download`, or null
 * for an address that is not one: `model.<format>` for a single model file,
 * and for a package (a format that is several files) the format's own package
 * name (`model-obj.zip`).
 *
 * A package's stored file says `zip` and not which format it holds, so the
 * caller states the name its result carries (`modelFileName`) as `asked`. It
 * is used only when it is exactly one of the package names of the formats
 * stored under that extension; any other value is ignored and the file is
 * `model.zip`. So the header only ever carries one of a few fixed names.
 */
export function model3dDownloadName(address: string, asked?: string): string | null {
  let pathname: string
  try {
    pathname = new URL(address).pathname
  } catch {
    return null
  }
  const extension = STORED_MODEL_PATH.exec(pathname)?.[1]?.toLowerCase()
  if (!extension) return null
  const names = MODEL3D_FORMATS.filter((format) => model3dFileExtension(format) === extension).map(model3dFileName)
  if (names.length === 0) return null
  if (names.length === 1) return names[0]!
  return names.find((name) => name === asked) ?? `model.${extension}`
}
