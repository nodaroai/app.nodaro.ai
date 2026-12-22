/**
 * Models served only by a route (`routeOnly`, decided 2026-12-21;
 * docs/design/alternate-routes.md, "Models served only by a route"): the
 * catalog's flag is the one source, held both ways.
 *
 *  - A model marked `routeOnly` has no default provider: no KIE config, and
 *    no default provider declares it.
 *  - A generation model (text or image to video, text or image to image) that
 *    no default provider declares is marked `routeOnly`, or is a house model
 *    (`ownLabel`): no generation model can be listed with nothing to run it.
 *  - Everything the platform derives from the flag follows it, and nothing
 *    else: the routable video table, the no-default-send table, the house
 *    rule's plugin-only ids, the image route's scope, the provider dispatch.
 *
 * The shipped catalog marks no model yet, so the test-only fixtures are
 * installed first (helpers/route-only-fixture.ts) and every rule below is
 * held over them as well as over every shipped entry.
 */
import { describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("./helpers/route-only-fixture.js")).installRouteOnlyFixtures())

import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import {
  LISTED_ROUTABLE_VIDEO_MODEL_IDS,
  ROUTABLE_VIDEO_MODELS,
  ROUTE_ONLY_VIDEO_ROUTES,
  type RouteOnlyVideoRoute,
  isRoutablePriceId,
  isRouteOnlyModel,
  routeIgnoresSeed,
  routeOnlyCatalogIssues,
  routeOnlyKindOf,
  routeOnlyModelIds,
  routeOnlyVideoModelOfExtend,
  routeRequestDefaultsOf,
  routedOnlyByPolicy,
  routedPriceHeadOf,
  routedRunBillsReferenceVideoSeconds,
} from "@nodaro/render-rules"
import { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_ROUTE } from "./helpers/route-only-fixture.js"
import { routeOnlyLeverCatalogIssues } from "../lib/route-only-levers.js"
import { DECLARED_PROVIDER_INFO } from "../providers/declared.js"
import { KIE_IMAGE_MODELS, KIE_VIDEO_MODELS } from "../providers/kie/models.js"
import { DEFAULT_SEND_COST, NO_DEFAULT_SEND, NO_DEFAULT_SEND_COST } from "../providers/kie/default-send-cost.js"
import { imageRouteSendable } from "../providers/kie/image-route-scope.js"
import { routeOnlyServesCapability } from "../providers/route-only/index.js"
import { isPluginOnlyModel, ownLabelModelIds, pluginOnlyModelIds } from "../lib/house-models-served.js"
import { ROUTE_ONLY_MODELS_PROVIDER, hasNoDefaultProvider } from "../lib/route-only-models.js"
import { primaryProviderOfJob } from "../lib/concurrency-lanes/provider-of.js"

const GENERATION_MODES = new Set(["t2v", "i2v", "t2i", "i2i"])

/** Every model id some default provider declares, under any capability. */
function declaredByDefaultProviders(): ReadonlySet<string> {
  const out = new Set<string>()
  for (const info of Object.values(DECLARED_PROVIDER_INFO)) {
    for (const list of Object.values(info.supportedModels ?? {})) for (const id of (list as readonly string[] | undefined) ?? []) out.add(id)
  }
  return out
}

const entries = (): ModelCatalogEntry[] => Object.values(MODEL_CATALOG)

/** The video models served only by a route that generate: every one but an Extend Video entry (its only mode `extend`). */
const generatingRouteOnlyVideo = (): string[] => routeOnlyModelIds("video").filter((id) => MODEL_CATALOG[id]!.modes.join() !== "extend")

describe("the fixtures are installed (the rules below are not vacuous)", () => {
  it("reads both fixture models as served only by a route, each of its kind", () => {
    expect(routeOnlyModelIds()).toEqual(expect.arrayContaining([ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_IMAGE]))
    expect(routeOnlyKindOf(ROUTE_ONLY_FIXTURE_VIDEO)).toBe("video")
    expect(routeOnlyKindOf(ROUTE_ONLY_FIXTURE_IMAGE)).toBe("image")
    expect(routeOnlyModelIds("video")).toContain(ROUTE_ONLY_FIXTURE_VIDEO)
    expect(routeOnlyModelIds("video")).not.toContain(ROUTE_ONLY_FIXTURE_IMAGE)
  })
})

describe("how the catalog marks a model served only by a route", () => {
  it("the shipped catalog (with the fixtures) has no wrong marking", () => {
    expect(routeOnlyCatalogIssues(MODEL_CATALOG)).toEqual([])
  })

  const base = MODEL_CATALOG[ROUTE_ONLY_FIXTURE_VIDEO]!
  const image = MODEL_CATALOG[ROUTE_ONLY_FIXTURE_IMAGE]!
  const one = (e: Record<string, unknown>) => ({ [String(e.id)]: e as unknown as ModelCatalogEntry })
  it.each([
    ["the flag on a kind no route carries", { ...base, id: "x", kind: "audio" }, "routeOnly on a audio model"],
    ["the flag beside ownLabel", { ...image, id: "x", ownLabel: true, maker: undefined }, "routeOnly beside ownLabel"],
    ["a video mode no route send carries", { ...base, id: "x", modes: ["i2v", "t2v", "lip-sync"] }, "a mode no route send carries yet (lip-sync)"],
    ["an image mode no route send carries", { ...image, id: "x", modes: ["t2i", "upscale"] }, "a mode no route send carries yet (upscale)"],
    ["a video model with no row of its own", { ...base, id: "x" }, "has no row in ROUTE_ONLY_VIDEO_ROUTES"],
  ])("refuses %s", (_name, entry, issue) => {
    const issues = routeOnlyCatalogIssues(one(entry), {})
    expect(issues.join("\n")).toContain(issue)
  })

  // The platform's own row for a video model served only by a route (render-rules
  // `ROUTE_ONLY_VIDEO_ROUTES`): its request defaults and its billing rule, keyed by id.
  const row = ROUTE_ONLY_FIXTURE_VIDEO_ROUTE
  const routes = (r: object) => ({ [ROUTE_ONLY_FIXTURE_VIDEO]: r as unknown as RouteOnlyVideoRoute })
  it.each([
    ["no length for an unset request", { ...row, requestDefaults: { ...row.requestDefaults, durationSec: undefined } }, "states no length (durationSec)"],
    ["a length other than the one an unset request is priced at", { ...row, requestDefaults: { ...row.requestDefaults, durationSec: 8 } }, "asks 8 s for an unset length, but an unset length is priced at 5 s"],
    ["a resolution the model does not offer", { ...row, requestDefaults: { ...row.requestDefaults, resolution: "4k" } }, "4k"],
    ["sound on a model with no sound", { ...row }, "sound"],
    ["no billing rule", { requestDefaults: row.requestDefaults }, "billsReferenceVideoSeconds"],
  ])("refuses a row with %s", (name, r, issue) => {
    const catalog = { [ROUTE_ONLY_FIXTURE_VIDEO]: name.startsWith("sound") ? { ...base, features: base.features?.filter((f) => f !== "audio") } : base }
    expect(routeOnlyCatalogIssues(catalog as Record<string, ModelCatalogEntry>, routes(r)).join("\n")).toContain(issue)
  })

  it("refuses a model that states no default length, and a row for a model that is not served only by a route", () => {
    expect(routeOnlyCatalogIssues({ [ROUTE_ONLY_FIXTURE_VIDEO]: { ...base, defaultDuration: undefined } }, routes(row)).join("\n")).toContain("states no defaultDuration")
    expect(routeOnlyCatalogIssues({}, routes(row)).join("\n")).toContain("a ROUTE_ONLY_VIDEO_ROUTES row for a model that is not a video model served only by a route")
  })

  it("offers no setting its route request cannot carry", () => {
    expect(routeOnlyLeverCatalogIssues(MODEL_CATALOG)).toEqual([])
    expect(routeOnlyLeverCatalogIssues({ x: { ...base, id: "x", noSeed: undefined } })).toEqual(["x: offers Seed, which a route request cannot carry"])
    expect(routeOnlyLeverCatalogIssues({ x: { ...base, id: "x", features: [...(base.features ?? []), "google-search"] } })).toEqual(["x: offers Web search, which a route request cannot carry"])
    expect(routeOnlyLeverCatalogIssues({ y: { ...image, id: "y", imageSet: { max: 4 } as never } })).toEqual(["y: offers Image set, which a route request cannot carry"])
  })
})

describe("a model served only by a route has no default provider", () => {
  it("has no KIE config, and no default provider declares it", () => {
    const declared = declaredByDefaultProviders()
    for (const id of routeOnlyModelIds()) {
      expect(Object.hasOwn(KIE_VIDEO_MODELS, id), `${id} has a KIE video config`).toBe(false)
      expect(Object.hasOwn(KIE_IMAGE_MODELS, id), `${id} has a KIE image config`).toBe(false)
      expect(declared.has(id), `${id} is declared by a default provider`).toBe(false)
    }
  })

  it("a generation model no default provider declares is served only by a route, or a house model", () => {
    const declared = declaredByDefaultProviders()
    const unserved = entries()
      .filter((e) => (e.kind === "video" || e.kind === "image") && e.modes.some((m) => GENERATION_MODES.has(m)))
      .filter((e) => !declared.has(e.id) && e.routeOnly !== true && e.ownLabel !== true)
      .map((e) => e.id)
    expect(unserved).toEqual([])
  })
})

describe("everything derived from the flag follows it, and nothing else", () => {
  it("the routable video table: the listed models plus exactly the video models served only by a route that generate", () => {
    const derived = ROUTABLE_VIDEO_MODELS.filter((id) => !LISTED_ROUTABLE_VIDEO_MODEL_IDS.includes(id))
    expect([...derived].sort()).toEqual([...generatingRouteOnlyVideo()].sort())
    // An Extend Video entry is no routable model of its own: its runs are its model's extends.
    for (const id of routeOnlyModelIds("video").filter((m) => !generatingRouteOnlyVideo().includes(m))) {
      expect(ROUTABLE_VIDEO_MODELS, id).not.toContain(id)
      const owner = routeOnlyVideoModelOfExtend(id)
      expect(owner, id).toBeDefined()
      expect(routedPriceHeadOf(`${id}:720p:per-2000s:0.009u`), id).toEqual({ model: owner, kind: "extend" })
    }
    for (const id of LISTED_ROUTABLE_VIDEO_MODEL_IDS) expect(isRouteOnlyModel(id), `${id} is listed and marked`).toBe(false)
  })

  it("each derived video row reads the catalog's own statements", () => {
    for (const id of generatingRouteOnlyVideo()) {
      const e = MODEL_CATALOG[id]!
      expect(routedOnlyByPolicy(id), id).toBe(true)
      expect(isRoutablePriceId(id), id).toBe(true)
      expect(routeRequestDefaultsOf(id), id).toEqual(ROUTE_ONLY_VIDEO_ROUTES[id]!.requestDefaults)
      expect(routedRunBillsReferenceVideoSeconds(id), id).toBe(ROUTE_ONLY_VIDEO_ROUTES[id]!.billsReferenceVideoSeconds)
      expect(routeIgnoresSeed(id), id).toBe(e.noSeed === true)
    }
  })

  it("the no-default-send table names every routable video model served only by a route, and only those, for that reason", () => {
    for (const id of routeOnlyModelIds("video")) expect(Object.hasOwn(DEFAULT_SEND_COST, id), id).toBe(false)
    for (const id of generatingRouteOnlyVideo()) expect(NO_DEFAULT_SEND_COST[id], id).toBe(NO_DEFAULT_SEND)
    const named = Object.entries(NO_DEFAULT_SEND_COST).filter(([, why]) => why === NO_DEFAULT_SEND).map(([id]) => id)
    // An Extend Video entry is its model's extend, not a routable model: the table (of routable models) leaves it out.
    expect(named.sort()).toEqual(generatingRouteOnlyVideo().sort())
  })

  it("the house rule's plugin-only ids are the house models and the models served only by a route", () => {
    expect([...pluginOnlyModelIds()].sort()).toEqual([...ownLabelModelIds(), ...routeOnlyModelIds()].sort())
    for (const id of routeOnlyModelIds()) expect(isPluginOnlyModel(id), id).toBe(true)
  })

  it("the send path: no default provider, the route-only provider's capabilities, the image route's scope", () => {
    for (const id of routeOnlyModelIds()) expect(hasNoDefaultProvider(id), id).toBe(true)
    for (const id of routeOnlyModelIds("video")) {
      expect(routeOnlyServesCapability("image-to-video", id)).toBe(true)
      expect(routeOnlyServesCapability("text-to-video", id)).toBe(true)
      expect(routeOnlyServesCapability("image-generation", id)).toBe(false)
    }
    for (const id of routeOnlyModelIds("image")) {
      expect(routeOnlyServesCapability("image-generation", id)).toBe(true)
      expect(routeOnlyServesCapability("image-editing", id)).toBe(true)
      expect(routeOnlyServesCapability("image-to-video", id)).toBe(false)
      expect(imageRouteSendable(id), id).toBe(true)
    }
    // Every other catalog model reads as having its default provider.
    for (const e of entries()) if (e.routeOnly !== true) expect(hasNoDefaultProvider(e.id), e.id).toBe(false)
  })

  it("its jobs count against one neutral concurrency name, whatever the job, and no other model's do", () => {
    expect(ROUTE_ONLY_MODELS_PROVIDER).toBe("route-only-models")
    for (const e of entries()) {
      for (const job of ["image-to-video", "text-to-video", "generate-image", "image-to-image", "edit-image", "extend-video"]) {
        expect(primaryProviderOfJob(job, { provider: e.id }) === ROUTE_ONLY_MODELS_PROVIDER, `${job} ${e.id}`).toBe(e.routeOnly === true)
      }
    }
  })
})
