import type { NodaroClientCore } from "../core.js"

/**
 * Catalog projection types. Mirror `@nodaro/shared`'s `ProjectedCatalog` so the
 * SDK stays dependency-free (same convention as `picker-catalogs.ts`). Tag-free
 * by design — the deferred `CatalogPolicy` never crosses the wire.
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
export interface ProjectedCatalogDimension {
  field: string
  label: string
  options: ProjectedCatalogOption[]
}
export interface ProjectedCatalog {
  nodeType: string
  label: string
  catalogId: string
  kind: "single" | "multi"
  valueField?: string
  defaultValue?: string
  categoryOrder?: string[]
  categoryLabels?: Record<string, string>
  detail: "compact" | "full"
  options?: ProjectedCatalogOption[]
  fields?: string[]
  dimensions?: ProjectedCatalogDimension[]
  /** person and styling: the topics their settings are grouped under, in order, each with its picture. */
  sections?: ProjectedCatalogSection[]
}

/** A topic a multi-dim catalog's settings are grouped under in the editor (person, styling). */
export interface ProjectedCatalogSection {
  label: string
  fields: string[]
  imageUrl?: string
}

/**
 * `GET /v1/catalogs`. `data` is present when the deployment registered
 * catalog packs (`curated: true`), and when it shows its own picker pictures
 * (`curated: false`: the catalogs are the bundled ones, the pictures in them
 * are the deployment's). Otherwise it is absent and the catalogs are the
 * bundled ones — read them per picker with `client.pickerCatalogs.get(nodeType)`.
 */
export interface CatalogsListResponse {
  curated: boolean
  packs: number
  version: number
  data?: ProjectedCatalog[]
}

export class CatalogsResource {
  constructor(private client: NodaroClientCore) {}

  /** Every catalog, projected & pack-composed (honors the deployment's
   *  registered vendored packs). Cached publicly 5 min. `data` is absent
   *  when the deployment registered no packs and shows none of its own
   *  picker pictures. */
  list(opts: { detail?: "compact" | "full" } = {}): Promise<CatalogsListResponse> {
    const qs = opts.detail ? `?detail=${opts.detail}` : ""
    return this.client.request("GET", `/v1/catalogs${qs}`)
  }
}
