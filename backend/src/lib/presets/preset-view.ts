import {
  factoryPresetPreviewSize,
  factoryPresetPreviewSrcSet,
  factoryPresetPreviewUrl,
  presetMinReferences,
  type PresetReference,
  type PresetSheet,
} from "@nodaro/prompts/presets"
import { appBaseUrl } from "../deployment-urls.js"
import { sitePictureAddress } from "../site-picture-path.js"

/**
 * The metadata every preset carries over the API (REST, SDK, CLI, MCP), on
 * factory and user presets alike:
 *   - `minReferences` — how many connected reference images the preset works
 *     from (0 = none), and `needsImage` = `minReferences > 0`. One function
 *     (`presetMinReferences`) for both: a user preset counts its `{image:N}`
 *     tokens; a factory preset also counts its own declaration.
 *   - `previewUrl` — an example picture: for a factory preset, its committed
 *     file on this installation's public origin (null until one is committed);
 *     for a deployment's pack preset, the picture it registered (a path on its
 *     site stays a path on the REST replies, see `factoryPresetView`); for a
 *     user preset, the image the user stored with it (null when unset).
 *   - `previewSrcSet` — a factory preset's picture at its two sizes (512w and
 *     up to 1024w) for an `<img srcset>`; only when both files are committed.
 */
export interface PresetReferenceFields {
  readonly minReferences: number
  readonly needsImage: boolean
}

export function referenceFields(
  nodeType: string,
  data: Readonly<Record<string, unknown>>,
  declared?: number,
): PresetReferenceFields {
  const minReferences = presetMinReferences(nodeType, data, declared)
  return { minReferences, needsImage: minReferences > 0 }
}

/** A factory catalog entry as `presetCatalog` lists it (node presets and app namespaces alike). */
export interface CatalogEntry {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly group?: string
  /** "folder" / "section" for node presets; an app namespace may name its own. */
  readonly groupKind?: string
  /** A sub-heading inside the group (a YouTube topic, "Instagram feed"); see `FactoryPreset`. */
  readonly section?: string
  /** Where the result is meant to be posted, most fitting first; see `FactoryPreset`. */
  readonly platforms?: readonly string[]
  readonly data: Readonly<Record<string, unknown>>
  readonly minReferences?: number
  /** The photos it works from, when each has a job of its own; see `FactoryPreset`. */
  readonly references?: readonly PresetReference[]
  /** The grid of views it makes; see `FactoryPreset`. */
  readonly sheet?: PresetSheet
  /**
   * A deployment preset's own example picture (lib/presets/app-presets.ts,
   * `PackPreset`). Bundled presets never carry one: theirs is the committed file.
   */
  readonly previewUrl?: string
}

/** Who reads a preset view (see `factoryPresetView`). */
export interface PresetViewReader {
  /**
   * A browser on the site that served the reply (the REST routes): a deployment
   * preset's picture that is a path on its site stays that path, so it resolves
   * on whichever of the deployment's hosts the person is on and the reply is
   * the same on every host. Absent: the reader is off the site (the MCP tools),
   * and gets that path absolute on `baseUrl`.
   */
  readonly onSite?: boolean
}

/**
 * A factory preset as the API serves it (`GET /v1/node-presets/factory`).
 * `baseUrl`: where the bundled example pictures are served — the install's
 * public origin, or, for the MCP tools, their session's pictures host
 * (lib/mcp-lane-addresses.ts: on a deployment that serves MCP by path, the
 * host the client connected through). A deployment preset's own picture is
 * served as it registered it when absolute; when it is a path on its site,
 * as `reader` says (lib/site-picture-path.ts `sitePictureAddress`).
 */
export function factoryPresetView(nodeType: string, preset: CatalogEntry, baseUrl: string = appBaseUrl(), reader: PresetViewReader = {}) {
  return {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    group: preset.group,
    groupKind: preset.groupKind,
    ...(preset.section ? { section: preset.section } : {}),
    ...(preset.platforms && preset.platforms.length > 0 ? { platforms: preset.platforms } : {}),
    data: preset.data,
    ...referenceFields(nodeType, preset.data, preset.minReferences),
    ...(preset.references ? { references: preset.references } : {}),
    ...(preset.sheet ? { sheet: preset.sheet } : {}),
    // A deployment preset names its own picture, at one size; a bundled one is
    // looked up among the committed files (null until one is committed).
    previewUrl:
      typeof preset.previewUrl === "string"
        ? sitePictureAddress(preset.previewUrl, { onSite: reader.onSite === true, base: baseUrl })
        : (preset.previewUrl ?? factoryPresetPreviewUrl(preset.id, baseUrl)),
    ...(preset.previewUrl === undefined ? previewSrcSetField(preset.id, baseUrl) : {}),
    ...(preset.previewUrl === undefined ? previewSizeFields(preset.id) : {}),
  }
}

/**
 * `previewWidth` / `previewHeight` — the committed tile picture's real size, so a client draws each
 * preset's picture in a box of its own shape before the picture loads (a preset's `aspectRatio` is
 * what it generates, not always its picture's shape). A deployment preset's own picture states none.
 */
function previewSizeFields(presetId: string): { previewWidth?: number; previewHeight?: number } {
  const size = factoryPresetPreviewSize(presetId)
  return size ? { previewWidth: size.width, previewHeight: size.height } : {}
}

/**
 * `previewSrcSet` — the example picture at its two sizes (512w and up to
 * 1024w) for an `<img srcset>`, present only when the preset has both files. REST only:
 * the MCP listing picks its own fields and leaves it out (dead weight to an
 * agent, as with the picker catalogs' `imageSrcSet`).
 */
function previewSrcSetField(presetId: string, baseUrl: string): { previewSrcSet?: string } {
  const srcSet = factoryPresetPreviewSrcSet(presetId, baseUrl)
  return srcSet ? { previewSrcSet: srcSet } : {}
}
