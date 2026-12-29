/**
 * Which of a job's files the Library files, and so whose storage charge a
 * Library row carries (decided 2026-11-23). One definition, read by the worker
 * that files a completed job into its owner's Library (`createAssetFromJob`,
 * workers/shared.ts) and by a job deleted for good, which must not give back a
 * charge a Library row carries (lib/deleted-job-files.ts): that row gives it
 * back when it is deleted (lib/asset-delete.ts), even when the file stays.
 *
 * A completed job that is not a child job files, each as a row whose size is
 * what the file was charged:
 *   - its `imageUrl`, `videoUrl` and `audioUrl` (only the kinds
 *     `output_data.libraryMedia` names, when it names any);
 *   - each of `output_data.libraryImages`;
 *   - beside a filed row, its companions (lib/asset-companions.ts), whose
 *     charge joins that row's.
 *
 * The delete reads these facts off the deleted rows in its own transaction
 * (migration 799's function, as migration 999020 last defined it, answers
 * `LIBRARY_FILING_OUTPUT_FIELDS` of each output, held equal to this list by a
 * test), so the rule here is the only one.
 */
import { COMPANION_LIST_FIELDS, COMPANION_OUTPUT_FIELDS, companionOutputUrls } from "./asset-companions.js"

/** The kind of Library row a filed output field makes (`assets.type`). */
export type LibraryMediaType = "image" | "video" | "audio" | "model3d"

/** The output fields filed as Library items, with the row each makes. */
export const LIBRARY_MEDIA_FIELDS: ReadonlyArray<{ readonly key: string; readonly type: LibraryMediaType; readonly mime: string }> = [
  { key: "imageUrl", type: "image", mime: "image/png" },
  { key: "videoUrl", type: "video", mime: "video/mp4" },
  { key: "audioUrl", type: "audio", mime: "audio/mpeg" },
  // A 3D model result (decided 2026-12-27): the model file, or the ZIP package
  // of a format that is several files — a job's output names exactly one. The
  // row's content type is the format's own (`model3dContentType`), read off
  // `output_data.modelFormat`; these are the fallbacks.
  { key: "modelUrl", type: "model3d", mime: "model/gltf-binary" },
  { key: "modelArchiveUrl", type: "model3d", mime: "application/zip" },
]

/** Every top-level output field the filing reads: what the delete answers of a deleted job's output. */
export const LIBRARY_FILING_OUTPUT_FIELDS: readonly string[] = [
  ...LIBRARY_MEDIA_FIELDS.map((f) => f.key),
  "libraryMedia",
  "libraryImages",
  ...COMPANION_OUTPUT_FIELDS.map((f) => f.field),
  ...COMPANION_LIST_FIELDS,
]

/**
 * `output_data.libraryMedia`: the media kinds of a job's output that are Library
 * items, when the job says so — a result that rides with by-products of its own
 * (Replace Audio: the video is the result; the mix, the music and the speech
 * beside it are the job's files, not Library items). Undefined when the job
 * says nothing the Library files: every media field is filed, as before.
 */
export function libraryMediaOf(output: Record<string, unknown>): ReadonlySet<LibraryMediaType> | undefined {
  const raw = output.libraryMedia
  if (!Array.isArray(raw)) return undefined
  const kinds = raw.filter((k): k is LibraryMediaType => k === "image" || k === "video" || k === "audio" || k === "model3d")
  return kinds.length > 0 ? new Set(kinds) : undefined
}

/** `output_data.libraryImages`: the extra images to file, each a stored url and, when given, its name. */
export function libraryImagesOf(output: Record<string, unknown>): Array<{ url: string; name?: string }> {
  const raw = output.libraryImages
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return []
    const { url, name } = entry as { url?: unknown; name?: unknown }
    if (typeof url !== "string" || !url) return []
    return [{ url, ...(typeof name === "string" && name.trim() ? { name: name.trim() } : {}) }]
  })
}

/**
 * The urls whose storage charge a Library row of the job carries: what the
 * Library files of a completed, non-child job's output (see the note at the
 * top). Generous on purpose — a url listed here is never given back by the
 * job's delete, so listing one the Library did not file only leaves a charge,
 * never gives one back twice.
 */
export function libraryChargedUrls(output: unknown, job: { readonly completed: boolean; readonly child: boolean }): Set<string> {
  const out = new Set<string>()
  if (!job.completed || job.child || typeof output !== "object" || output === null || Array.isArray(output)) return out
  const o = output as Record<string, unknown>
  const filed = libraryMediaOf(o)
  for (const { key, type } of LIBRARY_MEDIA_FIELDS) {
    if (filed && !filed.has(type)) continue
    const url = o[key]
    if (typeof url !== "string" || !url) continue
    out.add(url)
    if (type !== "model3d") for (const companion of companionOutputUrls(o, type)) out.add(companion)
  }
  for (const image of libraryImagesOf(o)) out.add(image.url)
  return out
}

/** The longest Library filename stem made from an image's name, in characters (`libraryFileStem`, workers/shared.ts). */
export const LIBRARY_FILE_STEM_MAX = 100
