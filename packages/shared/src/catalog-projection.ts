import type { CharacterMotionMetadata } from "./character-motion-metadata.js"
/**
 * Tag-free, policy-free wire shape for the `GET /v1/catalogs` projection — the
 * server-driven, pack-composed catalog view thin clients render their own
 * pickers from. This is the ONLY catalog-related type in `@nodaro/shared`
 * (Apache): catalog DATA stays in `@nodaro/prompts` (FSL), and the deferred
 * `CatalogPolicy` (tags / deny-by-tag / per-read-kind filter) is deliberately
 * NOT represented here — nothing tag- or policy-shaped may cross this boundary.
 */
export interface ProjectedCatalogOption {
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
  params?: ProjectedCatalogDimension[]
  /**
   * Absolute URL of the option's picture (a photo, 3D emoji, flag or rendered
   * look preview), on the installation's own host — or the Nodaro CDN for the
   * look previews, which only Nodaro Cloud serves. Absent when the option has
   * no picture. Content-hashed where self-hosted: a changed picture gets a new
   * URL, so it can be cached indefinitely.
   *
   * On a deployment that shows its own pictures (`catalogs.images: "own"`) it
   * is the deployment's picture: an absolute URL on its media host, or — on
   * the REST replies — a path on the deployment's own site (`/brand/…`), which
   * resolves against the address the API was called at (a page on that site
   * uses it as it is; a client elsewhere resolves it against its API base).
   * The MCP tools give that path absolute.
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
   * The option's enlarged picture: the larger version to show where a picker
   * shows the option big (hover, zoom, a detail view). Present only on a
   * deployment that shows its own pictures (`catalogs.images: "own"`) and gave
   * one for this option, on the REST replies; on its media host or a path on
   * its site, like `imageUrl`. Absent otherwise — draw `imageUrl` there instead.
   */
  imageLargeUrl?: string
  /**
   * A short clip of the option to play over its picture (`imageUrl`) wherever
   * the picker shows it, the enlarged view included: looping, muted, only
   * while it is on screen, the picture staying until the clip plays and
   * whenever it cannot. Present only on a deployment that shows its own
   * pictures (`catalogs.images: "own"`) and gave one for this option, on the
   * REST replies: an absolute https address on its media host (`.mp4`,
   * `.webm`, `.mov` or `.m4v`). Absent otherwise — the picture alone.
   */
  imageClipUrl?: string
}

export interface ProjectedCatalogDimension {
  field: string
  label: string
  options: ProjectedCatalogOption[]
}

/** A topic the editor groups a multi-dim catalog's settings under (Person, Styling). */
export interface ProjectedCatalogSection {
  /** English topic name, e.g. "Identity", "Beauty & Hair". */
  label: string
  /** Node-data fields of the settings in this topic, in display order. */
  fields: readonly string[]
  /** Absolute URL of the topic's round picture. Absent when it has none. */
  imageUrl?: string
}

export interface ProjectedCatalog {
  nodeType: string
  label: string
  catalogId: string
  kind: "single" | "multi"
  /** single only — the node-data field the chosen id writes to. */
  valueField?: string
  defaultValue?: string
  categoryOrder?: readonly string[]
  categoryLabels?: Readonly<Record<string, string>>
  detail: "compact" | "full"
  /** single-dim catalogs. */
  options?: ProjectedCatalogOption[]
  /** multi-dim catalogs. */
  fields?: readonly string[]
  /** Per-field option lists. Multi-dim catalogs always carry these; a
   *  single-dim catalog carries them when it has secondary parameter
   *  fields beside its main picker (transition position/duration/intensity). */
  dimensions?: ProjectedCatalogDimension[]
  /** Person and Styling: the topics their settings are grouped under, in order. */
  sections?: ProjectedCatalogSection[]
}
