import type { CharacterMotionMetadata } from "@nodaro/shared/types"
import type { NodaroClientCore } from "../core.js"

/**
 * Picker-catalog types. Mirrors `@nodaro/shared`'s `ProjectedPickerCatalog` /
 * `PickerCatalogSummary` so the SDK stays dependency-free (same convention as
 * `NodeDescriptor` mirroring node-registry).
 */
export interface PickerOption {
  id: string
  label: string
  description?: string
  category?: string
  /** The prompt fragment this id injects downstream. Present only when detail="full". */
  promptHint?: string
  /**
   * Short professional term injected by compact hint mode; `label` is for
   * display. Present at BOTH detail levels — a thin client renders `label`
   * and injects `term`. Empty for a no-op ("auto"/"none") entry that injects
   * nothing.
   */
  term?: string
  icon?: string
  /** Authored Character Motion prerequisites and sequence state. Missing means unknown. */
  motion?: CharacterMotionMetadata
  /**
   * Style only: the outputs the style is offered for. Present only on a style
   * offered for one of them (`["video"]`: a look that only works in motion);
   * absent means both. An image style list leaves out an option without
   * "image".
   */
  media?: Array<"image" | "video">
  /**
   * Style only: `false` on a style that does not hold up as a restyle of
   * filmed footage; a restyle style list leaves it out. Absent means offered.
   * Video generation still offers it.
   */
  restyle?: false
  /**
   * Per-option parameters — node-data fields that apply only while THIS option
   * is picked (the Transition catalog's `wipe` → `wipeDirection`). Same shape
   * as a catalog's `dimensions`, at both detail levels; `auto` leads each list
   * and means "send nothing". Absent on every other option.
   */
  params?: PickerDimension[]
  /**
   * Absolute URL of the option's picture — a photo, 3D emoji, flag or (Nodaro
   * Cloud only) rendered look preview — on the installation's own host, or the
   * Nodaro CDN for look previews. Absent when the option has no picture. Use it
   * as given: file names carry a content hash, so it can be cached for good.
   *
   * On a deployment that shows its own pictures (`catalogs.images: "own"`) it
   * is the deployment's picture: an absolute URL on its media host, or a path
   * on the deployment's own site (`/brand/…`). Resolve a path against the
   * address you call the API at (`new URL(imageUrl, baseUrl)`); a page served
   * by that site can use it as it is.
   */
  imageUrl?: string
  /**
   * The same picture at several widths, as an HTML `srcset` value
   * (`<url> 240w, <url> 480w, <url> 960w, <url> 1920w`) — present only for a
   * render the Nodaro CDN resizes (Nodaro Cloud: the look previews and the
   * music pickers' pictures). Pass it to `<img srcset>` with a `sizes` so a
   * large tile stays sharp; `imageUrl` is its 480px member.
   */
  imageSrcSet?: string
  /**
   * The option's enlarged picture (an absolute URL or a path on the site, like
   * `imageUrl`): the larger version to show where your picker shows the
   * option big (hover, zoom, a detail view).
   * Present only on a deployment that shows its own pictures (its surface
   * profile's `catalogs.images: "own"`) and gave one for this option; absent
   * everywhere else, so draw `imageUrl` there instead.
   */
  imageLargeUrl?: string
  /**
   * A short clip of the option (an absolute https address of an .mp4, .webm,
   * .mov or .m4v file) to play over `imageUrl` wherever your picker shows it,
   * the enlarged view included: looping, muted, only while it is on screen,
   * with the picture shown until the clip plays and whenever it cannot.
   * Present only on a deployment that shows its own pictures (its surface
   * profile's `catalogs.images: "own"`) and gave one for this option; absent
   * everywhere else, so draw the picture alone there.
   */
  imageClipUrl?: string
}

export interface PickerDimension {
  field: string
  label: string
  options: PickerOption[]
}

/** A topic a multi-dim catalog's settings are grouped under in the editor (person, styling). */
export interface PickerCatalogSection {
  /** English topic name, e.g. "Identity", "Beauty & Hair". */
  label: string
  /** Node-data fields of the settings in this topic, in display order. */
  fields: string[]
  /** Absolute URL of the topic's round picture. Absent when it has none. */
  imageUrl?: string
}

export interface PickerCatalog {
  nodeType: string
  label: string
  catalogId: string
  kind: "single" | "multi"
  /** single only — the node-data field the chosen id writes to. */
  valueField?: string
  defaultValue?: string
  categoryOrder?: string[]
  categoryLabels?: Record<string, string>
  /** single-dim catalogs. */
  options?: PickerOption[]
  /** multi-dim catalogs. */
  fields?: string[]
  /** Per-field option lists. Multi-dim catalogs always carry these; a
   *  single-dim catalog carries them when it has secondary parameter
   *  fields beside its main picker (transition position/duration/intensity). */
  dimensions?: PickerDimension[]
  detail?: "compact" | "full"
  /** person and styling: the topics their settings are grouped under, in order, each with its picture. */
  sections?: PickerCatalogSection[]
}

export interface PickerCatalogSummary {
  nodeType: string
  label: string
  catalogId: string
  kind: "single" | "multi"
  valueField?: string
  fields?: string[]
  optionCount: number
  /** How many of those options carry an `imageUrl` (0 = no pictures). Absent from servers that predate pictures. */
  imageCount?: number
}

export interface GetPickerCatalogOptions {
  /** "compact" (default) = id, label, category, term, icon, imageUrl; "full" additionally includes description + promptHint. */
  detail?: "compact" | "full"
  /** single-dim: filter to one category. */
  category?: string
  /** multi-dim: only this dimension field. */
  field?: string
}

/** Input for `analyzeText` (POST /v1/text-to-picker). */
export interface TextToPickerParams {
  /** Free-text scene/shot description to analyze. */
  text: string
  /** Picker node types to fill. Omit for ALL analyzable pickers (the server
   *  fans the analysis out per family and merges). */
  targetPickers?: string[]
  /** Extra guidance appended to the analyzer system prompt. */
  instructions?: string
  /** Originating client app slug (e.g. "cine") — attribution only. */
  origin?: string
  llmModel?: string
  reasoningEffort?: string
}

export interface TextToPickerResult {
  jobId: string
  /** pickerType → dimension → chosen catalog id(s) — same shape as
   *  describe-to-picker; hydrate pickers from it verbatim. */
  pickerJson: Record<string, Record<string, string | string[]>>
  /** Catalog-coverage feedback (attributes the text described that no
   *  catalog id represents well). Surface as "we couldn't infer X". */
  gaps?: {
    missingItems: Array<{ picker: string; dimension: string; observed: string }>
    missingCategories: Array<{ picker: string; suggestedDimension: string; observed: string }>
  }
}

export class PickerCatalogsResource {
  constructor(private client: NodaroClientCore) {}

  /** List every parameter-picker node type + its option count. Cached publicly 5 min. */
  list(): Promise<{ data: PickerCatalogSummary[] }> {
    return this.client.request("GET", "/v1/picker-catalogs")
  }

  /** Fill pickers from a free-text description (Cine "AI Fill"): returns the
   *  same pickerJson shape as describe-to-picker, keyed by picker node type. */
  analyzeText(params: TextToPickerParams): Promise<TextToPickerResult> {
    return this.client.request("POST", "/v1/text-to-picker", { body: params })
  }

  /** Get one picker's catalog of valid values. */
  get(nodeType: string, opts: GetPickerCatalogOptions = {}): Promise<{ data: PickerCatalog }> {
    const qs = new URLSearchParams()
    if (opts.detail) qs.set("detail", opts.detail)
    if (opts.category) qs.set("category", opts.category)
    if (opts.field) qs.set("field", opts.field)
    const query = qs.toString()
    return this.client.request(
      "GET",
      `/v1/picker-catalogs/${encodeURIComponent(nodeType)}${query ? `?${query}` : ""}`,
    )
  }
}
