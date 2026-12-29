import { MODEL3D_FORMATS, model3dIsSingleFile, type Model3dFormat, type Model3dResult } from "@nodaro/shared/media"
import type { LibraryAsset } from "@/lib/api"

/**
 * A Library file that is a 3D model (decided 2026-12-27), as the file card
 * reads it: its download, its name, its format and its size, and whether a
 * viewer may open it. The format is the
 * one its job recorded (`metadata.modelFormat`), else the file name's
 * extension or its package's name; a format that is several files is its ZIP package. Null for any
 * other file.
 */
export function libraryModel3d(asset: LibraryAsset): Model3dResult | null {
  if (asset.type !== "model3d" || !asset.url) return null
  const recorded = typeof asset.metadata?.modelFormat === "string" ? asset.metadata.modelFormat.toLowerCase() : ""
  const extension = asset.filename.includes(".") ? asset.filename.slice(asset.filename.lastIndexOf(".") + 1).toLowerCase() : ""
  // A package is named after its format (`model-obj.zip`).
  const packaged = /-([a-z0-9]+)\.zip$/.exec(asset.filename.toLowerCase())?.[1] ?? ""
  const format = [recorded, extension, packaged].map((name) => MODEL3D_FORMATS.find((f) => f === name)).find((f) => f !== undefined)
  if (!format) return null
  const isArchive = !model3dIsSingleFile(format as Model3dFormat)
  return {
    ...(isArchive ? { modelArchiveUrl: asset.url } : { modelUrl: asset.url }),
    downloadUrl: asset.url,
    format,
    fileName: asset.filename,
    ...(asset.sizeBytes > 0 ? { bytes: asset.sizeBytes } : {}),
    isArchive,
    // A GLB whose job recorded that the stored file passed the check (`metadata.modelPreviewable`): a viewer may open it.
    previewable: !isArchive && format === "glb" && asset.metadata?.modelPreviewable === true,
  }
}

/** Whether the preview can show the file: every type but a 3D model, which is a download. */
export function isPreviewableAsset(asset: Pick<LibraryAsset, "type">): boolean {
  return asset.type !== "model3d"
}

/** The nearest file before (`step` -1) or after (+1) `from` that has a preview, or null. */
export function nextPreviewableIndex(assets: readonly Pick<LibraryAsset, "type">[], from: number, step: 1 | -1): number | null {
  for (let i = from + step; i >= 0 && i < assets.length; i += step) {
    if (isPreviewableAsset(assets[i]!)) return i
  }
  return null
}
