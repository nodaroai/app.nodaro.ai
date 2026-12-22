/**
 * Test-only models served only by a route (`routeOnly`, decided 2026-12-21):
 * the mechanism is driven with these, so its tests hold whatever the shipped
 * catalog marks. {@link installRouteOnlyFixtures} adds them to the in-memory
 * `MODEL_CATALOG`, and the video model's row to the platform's
 * `ROUTE_ONLY_VIDEO_ROUTES`, and must run BEFORE any module that reads the
 * flag is loaded (the render-rules tables read it when they load), so a test
 * calls it inside `vi.hoisted`:
 *
 *   await vi.hoisted(async () => (await import("<relative path>/route-only-fixture.js")).installRouteOnlyFixtures())
 *
 * Never imported by product code.
 */
import type { ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import type { RouteOnlyVideoRoute } from "@nodaro/render-rules"

export const ROUTE_ONLY_FIXTURE_VIDEO = "route-only-fixture-video"
export const ROUTE_ONLY_FIXTURE_IMAGE = "route-only-fixture-image"

/** The platform's row for the fixture video model (`ROUTE_ONLY_VIDEO_ROUTES`). */
export const ROUTE_ONLY_FIXTURE_VIDEO_ROUTE: RouteOnlyVideoRoute = {
  requestDefaults: { resolution: "720p", durationSec: 5, aspectRatio: "16:9", sound: true },
  billsReferenceVideoSeconds: true,
}

/** The fixture video model's price id at its default request (5 s, 720p). */
export const ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID = `${ROUTE_ONLY_FIXTURE_VIDEO}:5s:720p`

const VIDEO: ModelCatalogEntry = {
  id: ROUTE_ONLY_FIXTURE_VIDEO,
  kind: "video",
  modes: ["i2v", "t2v"],
  family: "Fixture",
  maker: "bytedance",
  label: "Route-only fixture video",
  series: "Fixture",
  description: "A test-only video model served only by a route.",
  useCases: ["test"],
  features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
  aspectRatios: ["16:9", "9:16", "1:1", "adaptive"],
  durations: [5, 8, 10],
  defaultDuration: 5,
  resolutions: ["720p", "1080p"],
  noSeed: true,
  routeOnly: true,
  pricing: [
    { identifier: ROUTE_ONLY_FIXTURE_VIDEO, credits: 100, note: "default 5s 720p" },
    { identifier: ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID, credits: 100, note: "5s 720p" },
  ],
}

const IMAGE: ModelCatalogEntry = {
  id: ROUTE_ONLY_FIXTURE_IMAGE,
  kind: "image",
  modes: ["t2i", "i2i"],
  family: "Fixture",
  maker: "meta",
  label: "Route-only fixture image",
  series: "Fixture",
  description: "A test-only image model served only by a route.",
  useCases: ["test"],
  aspectRatios: ["1:1", "16:9", "9:16"],
  resolutions: ["1K", "2K"],
  noSeed: true,
  routeOnly: true,
  pricing: [{ identifier: ROUTE_ONLY_FIXTURE_IMAGE, credits: 8, note: "one image" }],
}

/** Adds the fixture models to the in-memory catalog (idempotent). Call inside `vi.hoisted`, before anything reads the flag. */
export async function installRouteOnlyFixtures(): Promise<void> {
  const { MODEL_CATALOG } = await import("@nodaro/shared/model-catalog")
  const catalog = MODEL_CATALOG as Record<string, ModelCatalogEntry>
  catalog[ROUTE_ONLY_FIXTURE_VIDEO] = VIDEO
  catalog[ROUTE_ONLY_FIXTURE_IMAGE] = IMAGE
  // Loaded after the catalog holds the fixtures: the render-rules tables read the flag when they load.
  const { ROUTE_ONLY_VIDEO_ROUTES } = await import("@nodaro/render-rules")
  ;(ROUTE_ONLY_VIDEO_ROUTES as Record<string, RouteOnlyVideoRoute>)[ROUTE_ONLY_FIXTURE_VIDEO] = ROUTE_ONLY_FIXTURE_VIDEO_ROUTE
}

/**
 * A route service, for `setPluginServices({ alternateRoutes })`, that serves
 * every model served only by a route (the shipped ones and the fixtures):
 * what a test of the house rule loads beside its house-model service when it
 * means "every model only a plugin serves is served". Its members do nothing.
 */
export function routeServingEveryRouteOnlyModel(): Record<string, unknown> {
  const none = async () => ({ state: "running" as const })
  return {
    start: async () => ({ taskRef: "unused" }),
    poll: none,
    platformRoute: () => null,
    startImage: async () => ({ taskRef: "unused" }),
    pollImage: none,
    platformRouteImage: () => null,
    servesRouteOnly: () => true,
  }
}

/**
 * Publishes fake plugin services that serve every model only a plugin serves:
 * every own-label model and every model served only by a route
 * (`pluginOnlyModelIds`), for a test that builds every catalog model. Nothing
 * is ever run through them; `setPluginServices({})` undoes it.
 */
export async function serveEveryPluginOnlyModel(): Promise<void> {
  const { setPluginServices } = await import("../../lib/private-plugins/services-registry.js")
  const { ownLabelModelIds } = await import("../../lib/house-models-served.js")
  setPluginServices({
    houseModels: {
      ids: () => [...ownLabelModelIds()],
      plan: () => ({ providerCostUsd: 0 }),
      start: async () => ({ taskRef: "never" }),
      poll: async () => ({ state: "running" }),
    },
    alternateRoutes: routeServingEveryRouteOnlyModel() as never,
  })
}
