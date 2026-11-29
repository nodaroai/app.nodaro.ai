/** A view a panel of a character sheet shows. */
export type PresetSheetPanel = "face-front" | "face-45" | "face-profile" | "body-front" | "body-side" | "body-back"

/** A photo a preset works from. */
export interface PresetReference {
  readonly role: "face" | "body"
  readonly required: boolean
}

/** The regular grid of views a preset makes, so a client can cut it into separate images. */
export interface PresetSheet {
  readonly cols: number
  readonly rows: number
  /** The panels, row by row, left to right (`cols * rows` of them). */
  readonly panels: readonly PresetSheetPanel[]
}

export interface FactoryPreset {
  /** Stable slug "<nodeType>/<kebab-name>" — used as a React key and in exports. */
  readonly id: string
  readonly name: string
  readonly description?: string
  /** Optional folder/section label this preset is grouped under in the picker.
   *  Presets sharing a `group` render together; "variants of one idea" (e.g. the
   *  character-sheet family) are simply siblings in the same group. */
  readonly group?: string
  /** How the group renders: a collapsible "folder" (default) or a flat "section"
   *  label. Taken from the first preset that opens the group. */
  readonly groupKind?: "folder" | "section"
  /**
   * A sub-heading inside the group, for a group large enough to need them (the
   * YouTube tab's topics: "AI & Tech", "Finance & Crypto"; the social tab's
   * "Instagram feed", "Stories"). Presets sharing a `section` render together
   * under it, in array order. Absent on a preset filed straight under its group.
   */
  readonly section?: string
  /**
   * Where the result is meant to be posted ("YouTube", "TikTok", "LinkedIn",
   * "Print"…), most fitting first, for a preset that makes a deliverable for a
   * place. A client shows the first as a badge and filters a tab by them.
   * Absent on a look or a layout, which has no destination of its own.
   */
  readonly platforms?: readonly string[]
  /** Capture-shaped config (no label / fieldMappings / runtime keys). */
  readonly data: Readonly<Record<string, unknown>>
  /**
   * How many connected reference images the preset works from, stated for a
   * preset whose prompt refers to "the attached photo" in words (Reference
   * Sheet, Portrait Transformations, Stylized Subject, Edits, …). Leave it out
   * otherwise: `{image:N}` tokens in the prompt are counted on their own, and
   * the count a client sees is the larger of the two (`presetMinReferences`).
   */
  readonly minReferences?: number
  /**
   * The photos the preset works from, in the order they are sent, when each has
   * a job of its own (a face photo, then an optional full body photo). Absent
   * when any connected photo will do.
   */
  readonly references?: readonly PresetReference[]
  /** The grid of views the preset makes; absent on a preset that makes one picture. */
  readonly sheet?: PresetSheet
}

/** A render-ready bucket of factory presets sharing one `group` (or the leading
 *  ungrouped bucket, `group: null`). Produced by {@link groupFactoryPresets}. */
export interface FactoryPresetGroup<T> {
  /** Stable key for React + collapse state ("__root__" for the ungrouped bucket). */
  readonly key: string
  /** Group label, or null for the ungrouped bucket. */
  readonly group: string | null
  readonly groupKind: "folder" | "section"
  readonly presets: T[]
}

/**
 * Bucket an ordered list of presets by their `group` field for rendering. Groups
 * appear in first-appearance order; presets keep their array order within a
 * group; ungrouped presets collect into a single leading `null` bucket. Pure and
 * UI-agnostic (operates on anything carrying `group`/`groupKind`) so the config
 * panel dropdown reuses it and it stays unit-testable.
 */
export function groupFactoryPresets<
  T extends { group?: string; groupKind?: "folder" | "section" },
>(presets: readonly T[]): FactoryPresetGroup<T>[] {
  const buckets: FactoryPresetGroup<T>[] = []
  const byKey = new Map<string, FactoryPresetGroup<T>>()
  for (const p of presets) {
    const key = p.group ?? "__root__"
    let bucket = byKey.get(key)
    if (!bucket) {
      bucket = { key, group: p.group ?? null, groupKind: p.groupKind ?? "folder", presets: [] }
      byKey.set(key, bucket)
      buckets.push(bucket)
    }
    bucket.presets.push(p)
  }
  return buckets
}
