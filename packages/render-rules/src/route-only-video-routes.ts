/**
 * What the platform states about each video model served only by a route
 * (`routeOnly`, route-only.ts; decided 2026-12-21), keyed by its id, as the
 * listed routable models state theirs in `video-routes.ts`: what its request
 * asks when a setting is unset, and whether a routed run is billed on its
 * reference videos' seconds. Facts of the platform's route, so they live in
 * this private package, never in the public catalog.
 *
 * Every video model the catalog marks `routeOnly` has exactly one row, and
 * every row names such a model (`routeOnlyCatalogIssues`, route-only.ts).
 *
 * Read when asked, never copied at load: `video-routes.ts` reads a row each
 * time it is asked (the test-only fixtures add theirs to this table, as they
 * add their catalog entries).
 */
import type { RouteRequestDefaults } from "./video-routes"

/** One video model served only by a route, as the platform states it. */
export interface RouteOnlyVideoRoute {
  /**
   * What its request asks when it leaves a setting unset. The length is
   * always stated, and is the length an unset request is priced at (the
   * catalog's `defaultDuration`), so an unset length is asked as it is held.
   */
  readonly requestDefaults: RouteRequestDefaults & { readonly durationSec: number }
  /** Whether a routed run is billed on its reference videos' seconds as well as its output's. */
  readonly billsReferenceVideoSeconds: boolean
  /**
   * The id of the model's own Extend Video entry, served only by a route like
   * it (an entry whose only mode is `extend`): its runs are the model's routed
   * extend runs, priced at that id (`RoutedPriceKind` "extend"). Absent: the
   * model extends nothing. Such an entry has no row of its own, and exactly one
   * row names it (`routeOnlyCatalogIssues`).
   */
  readonly extendId?: string
}

/**
 * What a Seedance 2.6 request asks when it leaves a setting unset: 720p, 8 s
 * (the length an unset request is priced at), the start frame's own shape
 * ("adaptive"; a request that sends no picture asks 16:9, the shape the route
 * renders it at, through `pictureOnlyAspectRatios`, decided 2026-12-21) and sound.
 */
const SEEDANCE_2_6_ASKS = { resolution: "720p", durationSec: 8, aspectRatio: "adaptive", sound: true } as const

/** The rows, by model id. */
export const ROUTE_ONLY_VIDEO_ROUTES: Readonly<Record<string, RouteOnlyVideoRoute>> = {
  // Seedance 2.6 and 2.6 Flash (decided 2026-12-21): a run with a reference
  // video is billed on its clips' seconds and its own, as the 2.x family's.
  "seedance-2-6": { requestDefaults: SEEDANCE_2_6_ASKS, billsReferenceVideoSeconds: true },
  "seedance-2-6-flash": { requestDefaults: SEEDANCE_2_6_ASKS, billsReferenceVideoSeconds: true, extendId: "seedance-2-6-flash-extend" },
}

/** The model whose row names `extendId` as its Extend Video entry; undefined for any other id. */
export function routeOnlyVideoModelOfExtend(extendId: unknown): string | undefined {
  if (typeof extendId !== "string") return undefined
  return Object.keys(ROUTE_ONLY_VIDEO_ROUTES).find((id) => ROUTE_ONLY_VIDEO_ROUTES[id]!.extendId === extendId)
}

/** The row of `id`; undefined for an id with none. */
export function routeOnlyVideoRouteOf(id: unknown): RouteOnlyVideoRoute | undefined {
  return typeof id === "string" && Object.hasOwn(ROUTE_ONLY_VIDEO_ROUTES, id) ? ROUTE_ONLY_VIDEO_ROUTES[id] : undefined
}
