/**
 * Models served only by a route (decided 2026-12-21; docs/design/alternate-routes.md,
 * "Models served only by a route"): the catalog entries marked `routeOnly`.
 * The platform has no request of its own for such a model, so it runs only
 * where a deployment's route carries it, at the platform's price, and nowhere
 * else. This is the ONE reading of the flag: every site that asks whether a
 * model is one (the backend's served check, its send path, every exit that
 * could otherwise reach a default provider, the routable video list in
 * `video-routes.ts`) asks here, and no other list of ids exists.
 *
 * Read once, when this module loads: the catalog is fixed for the process.
 */
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { ROUTE_ONLY_VIDEO_ROUTES, type RouteOnlyVideoRoute } from "./route-only-video-routes"

/** The kinds a model served only by a route may be. */
export type RouteOnlyKind = "video" | "image"

const ROUTE_ONLY_KINDS: ReadonlySet<string> = new Set<RouteOnlyKind>(["video", "image"])

/**
 * The modes a model served only by a route may declare, by kind: the lanes its
 * send path carries (providers/route-only: text or image to video; text or
 * image to image). A mode beyond these needs its own route send first.
 */
const ROUTE_ONLY_MODES: Readonly<Record<RouteOnlyKind, ReadonlySet<string>>> = {
  video: new Set(["t2v", "i2v"]),
  image: new Set(["t2i", "i2i"]),
}

/**
 * The job types a run of a model served only by a route may be held under, by
 * kind: the lanes its route send carries. Every other lane (a lip sync, an
 * extend, an edit, a Generate Video Pro segment, a character's or a
 * location's picture) is refused before anything is held (backend
 * lib/route-only-gate.ts). A voiced video also needs a model that takes the
 * dialogue track as reference audio (backend's own condition).
 */
const ROUTE_ONLY_JOB_TYPES: Readonly<Record<RouteOnlyKind, ReadonlySet<string>>> = {
  video: new Set(["image-to-video", "text-to-video", "voiced-video"]),
  image: new Set(["generate-image", "image-to-image"]),
}

/**
 * The node types whose model menu may offer a model served only by a route,
 * by kind: the nodes whose runs are held under the lanes above. Every other
 * menu (a character's picture, Generate Video Pro, an edit) leaves it out.
 */
const ROUTE_ONLY_NODE_TYPES: Readonly<Record<RouteOnlyKind, ReadonlySet<string>>> = {
  // `provider`: the Provider parameter node, whose model a node of these feeds on.
  video: new Set(["generate-video", "image-to-video", "text-to-video", "provider"]),
  image: new Set(["generate-image", "provider"]),
}

function routeOnlyEntriesOf(catalog: Readonly<Record<string, ModelCatalogEntry>>): readonly ModelCatalogEntry[] {
  return Object.values(catalog).filter((e) => e.routeOnly === true && ROUTE_ONLY_KINDS.has(e.kind))
}

const ROUTE_ONLY_ENTRIES: readonly ModelCatalogEntry[] = Object.freeze(routeOnlyEntriesOf(MODEL_CATALOG))
const ROUTE_ONLY_IDS: ReadonlySet<string> = new Set(ROUTE_ONLY_ENTRIES.map((e) => e.id))

/** The catalog's video entries served only by a route, in catalog order (what `video-routes.ts` makes routable). */
export const ROUTE_ONLY_VIDEO_ENTRIES: readonly ModelCatalogEntry[] = Object.freeze(ROUTE_ONLY_ENTRIES.filter((e) => e.kind === "video"))

/** Whether the catalog marks `id` as served only by a route (a video or image model). */
export function isRouteOnlyModel(id: unknown): id is string {
  return typeof id === "string" && ROUTE_ONLY_IDS.has(id)
}

/** The ids served only by a route, of one kind or of both, in catalog order. Empty while the catalog marks none. */
export function routeOnlyModelIds(kind?: RouteOnlyKind): readonly string[] {
  return ROUTE_ONLY_ENTRIES.filter((e) => kind === undefined || e.kind === kind).map((e) => e.id)
}

/** The kind of a model served only by a route; undefined for any other id. */
export function routeOnlyKindOf(id: unknown): RouteOnlyKind | undefined {
  if (!isRouteOnlyModel(id)) return undefined
  const kind = MODEL_CATALOG[id]?.kind
  return kind === "video" || kind === "image" ? kind : undefined
}

/** Whether a run of `model`, a model served only by a route, may be held under `jobType` (see `ROUTE_ONLY_JOB_TYPES`). True for any other model. */
export function routeOnlyRunsOnJobType(model: unknown, jobType: unknown): boolean {
  const kind = routeOnlyKindOf(model)
  return kind === undefined || (typeof jobType === "string" && ROUTE_ONLY_JOB_TYPES[kind].has(jobType))
}

/** Whether the model menu of `nodeType` may offer `model` (see `ROUTE_ONLY_NODE_TYPES`). True for any model not served only by a route. */
export function routeOnlyOfferedOnNode(model: unknown, nodeType: unknown): boolean {
  const kind = routeOnlyKindOf(model)
  return kind === undefined || (typeof nodeType === "string" && ROUTE_ONLY_NODE_TYPES[kind].has(nodeType))
}

/**
 * What is wrong with how `catalog` marks its models served only by a route,
 * read with the platform's rows for them (`routes`, route-only-video-routes.ts):
 * a flag on a kind no route carries, a flag beside `ownLabel` (a house model is
 * served by another member of the deployment's plugin), a mode the route send
 * does not carry (a video edit, an extend), a video model with no row or no
 * `defaultDuration`, a row whose defaults the model does not offer (a length
 * other than the one an unset request is priced at, a size or shape it does
 * not list, sound on a model without it), or a row for an id that is not a
 * video model served only by a route. Empty when every entry is right. Pure;
 * the backend's guard test reads it over the shipped catalog and over
 * fixtures.
 */
export function routeOnlyCatalogIssues(
  catalog: Readonly<Record<string, ModelCatalogEntry>>,
  routes: Readonly<Record<string, RouteOnlyVideoRoute>> = ROUTE_ONLY_VIDEO_ROUTES,
): string[] {
  const issues: string[] = []
  for (const e of Object.values(catalog)) {
    const marked = e.routeOnly === true
    if (marked && !ROUTE_ONLY_KINDS.has(e.kind)) issues.push(`${e.id}: routeOnly on a ${e.kind} model (video and image only)`)
    if (marked && e.ownLabel === true) issues.push(`${e.id}: routeOnly beside ownLabel`)
    if (marked && ROUTE_ONLY_KINDS.has(e.kind)) {
      const carried = ROUTE_ONLY_MODES[e.kind as RouteOnlyKind]
      const other = e.modes.filter((m) => !carried.has(m))
      if (other.length > 0) issues.push(`${e.id}: routeOnly on a mode no route send carries yet (${other.join(", ")})`)
    }
    if (!(marked && e.kind === "video")) continue
    const row = Object.hasOwn(routes, e.id) ? routes[e.id] : undefined
    if (!row) {
      issues.push(`${e.id}: a video model served only by a route has no row in ROUTE_ONLY_VIDEO_ROUTES`)
      continue
    }
    issues.push(...rowIssues(e, row))
  }
  for (const id of Object.keys(routes)) {
    const e = Object.hasOwn(catalog, id) ? catalog[id] : undefined
    if (!e || e.routeOnly !== true || e.kind !== "video") issues.push(`${id}: a ROUTE_ONLY_VIDEO_ROUTES row for a model that is not a video model served only by a route`)
  }
  return issues
}

function rowIssues(e: ModelCatalogEntry, row: RouteOnlyVideoRoute): string[] {
  const issues: string[] = []
  const asks = row.requestDefaults
  if (typeof row.billsReferenceVideoSeconds !== "boolean") issues.push(`${e.id}: its row states no billsReferenceVideoSeconds`)
  if (typeof e.defaultDuration !== "number") issues.push(`${e.id}: a video model served only by a route states no defaultDuration`)
  if (!(typeof asks?.durationSec === "number" && asks.durationSec > 0)) {
    issues.push(`${e.id}: its row's requestDefaults states no length (durationSec)`)
  } else if (typeof e.defaultDuration === "number" && asks.durationSec !== e.defaultDuration) {
    issues.push(`${e.id}: its row asks ${asks.durationSec} s for an unset length, but an unset length is priced at ${e.defaultDuration} s (defaultDuration)`)
  }
  if (asks?.resolution !== undefined && e.resolutions && !e.resolutions.includes(asks.resolution)) issues.push(`${e.id}: its row asks a size the model does not list (${asks.resolution})`)
  if (asks?.aspectRatio !== undefined && e.aspectRatios && !e.aspectRatios.includes(asks.aspectRatio)) issues.push(`${e.id}: its row asks a shape the model does not list (${asks.aspectRatio})`)
  if (asks?.sound === true && e.features?.includes("audio") !== true) issues.push(`${e.id}: its row asks for sound, but the model has no "audio" feature`)
  return issues
}
