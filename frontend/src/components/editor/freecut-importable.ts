import type { LibraryAsset } from "@/lib/api"

/** What the video editor can place on its timeline. */
const TIMELINE_KINDS: ReadonlySet<string> = new Set(["video", "image", "audio"])

/**
 * The Library files the video editor's import picker lists and imports: a
 * picture, a video or a sound. Any other kind of file in the Library (a 3D
 * model) has no place on a timeline, so it is neither shown nor imported.
 */
export function timelineImportable<T extends Pick<LibraryAsset, "type">>(assets: readonly T[]): T[] {
  return assets.filter((asset) => TIMELINE_KINDS.has(asset.type))
}
