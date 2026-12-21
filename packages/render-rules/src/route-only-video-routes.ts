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
}

/** The rows, by model id. Empty while the catalog marks no video model `routeOnly`. */
export const ROUTE_ONLY_VIDEO_ROUTES: Readonly<Record<string, RouteOnlyVideoRoute>> = {}

/** The row of `id`; undefined for an id with none. */
export function routeOnlyVideoRouteOf(id: unknown): RouteOnlyVideoRoute | undefined {
  return typeof id === "string" && Object.hasOwn(ROUTE_ONLY_VIDEO_ROUTES, id) ? ROUTE_ONLY_VIDEO_ROUTES[id] : undefined
}
