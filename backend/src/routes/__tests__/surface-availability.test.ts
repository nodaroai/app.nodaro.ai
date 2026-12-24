import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * GET /v1/surface/availability — the list the browser's node picker filters by.
 *
 * It answers PER VIEWER: the admin switch hides a node from users, so a user's
 * `denied` carries it, while an admin's does not and names it under
 * `hiddenFromUsers` instead (the picker marks those). A non-admin must never
 * receive `hiddenFromUsers`, and the response must never be shared-cacheable
 * now that it depends on who asked.
 */

const admins = vi.hoisted(() => ({ ids: new Set<string>(), fail: false }))
vi.mock("@/lib/admin-check.js", () => ({
  checkIsAdmin: async (userId: string) => {
    if (admins.fail) throw new Error("Admin check failed: db down")
    return admins.ids.has(userId)
  },
}))
vi.mock("@/lib/node-registry.js", () => ({
  NODE_REGISTRY: [
    { type: "text-prompt", category: "input" },
    { type: "generate-image", category: "ai-image" },
    { type: "generate-video", category: "ai-video" },
    { type: "text-to-video", category: "ai-video" },
    { type: "suno-generate", category: "ai-audio" },
    { type: "voice-changer-pro", category: "ai-audio" },
    { type: "instagram-scrape", category: "input" },
    { type: "meta-ads-scrape", category: "input" },
    { type: "web-scrape", category: "input" },
  ],
}))
/** Whether this install can run Nodaro Video Upscale's Transparent mode (`models.deniedModes`): on unless a test turns it off. */
const transparent = vi.hoisted(() => ({ available: true }))
vi.mock("@/lib/nodaro-transparent-available.js", () => ({ nodaroTransparentAvailable: () => transparent.available }))
/** The pairs this environment switched the alternate route on for (`video_route_task_types`): none unless a test switches one on. */
const switches = vi.hoisted(() => ({ on: new Set<string>() }))
vi.mock("@/lib/video-route-task-types.js", () => ({
  videoRouteTakesTaskTypeHere: async (model: string, taskType: string) => switches.on.has(`${model}:${taskType}`),
}))
/** The routing settings of a model (`video_route_policy`): nothing routed unless a test routes one. */
const routing = vi.hoisted(() => ({ policy: { models: {} } as unknown }))
vi.mock("@/ee/billing/video-route-settings.js", () => ({ getVideoRouteSettings: async () => ({ video_route_policy: routing.policy }) }))
// surfaceGateOpen() must be true for the profile case below.
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  isBusiness: () => false,
  isCloud: () => true,
  isCommunity: () => false,
  hasCredits: () => true,
  hasAdmin: () => true,
}))

import { WORLD_IDS } from "@nodaro/shared/runtime-config"
import { surfaceAvailabilityRoutes } from "../surface-availability.js"
import {
  __resetAvailabilityOverridesForTests,
  __availabilityUniverseReadyForTests,
  GATEABLE_MODEL_IDS,
} from "../../lib/availability-override.js"
import { __resetSurfaceProfileCacheForTests } from "../../lib/surface-profile.js"
import { __resetModelSwitchForTests } from "../../lib/model-switch.js"
import { ownLabelModelIds, pluginOnlyModelIds } from "../../lib/house-models-served.js"
import { routeOnlyModelIds } from "@nodaro/render-rules"
import { serveEveryHouseModel, serveNoHouseModel } from "../../test/house-models.js"
import { adoptUgcClipModels, clearUgcClipCeiling } from "../../lib/private-plugins/ugc-clip-ceiling-registry.js"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { setPluginServices, _resetPluginServicesForTests } from "../../lib/private-plugins/services-registry.js"
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "../../lib/private-plugins/types.js"
import { LLM_MODELS } from "@nodaro/shared/llm-models"
import { WITHDRAWN_MODEL_IDS } from "@nodaro/shared/models"

/**
 * The models nothing serves any more (GPT-6 Luna) and the withdrawn ones
 * (`isModelWithdrawn`, decided 2026-12-20; none today): refused on every
 * install, so listed as denied on every install.
 */
const NO_LONGER_SERVED = [...LLM_MODELS.filter((m) => m.noLongerServed).map((m) => m.id), ...WITHDRAWN_MODEL_IDS]

const USER = "user-1"
const ADMIN = "admin-1"
let app: FastifyInstance

beforeAll(() => __availabilityUniverseReadyForTests())

beforeEach(async () => {
  admins.ids = new Set([ADMIN])
  admins.fail = false
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-user-id"]
    if (typeof header === "string") (req as { userId?: string }).userId = header
  })
  await app.register(surfaceAvailabilityRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  __resetAvailabilityOverridesForTests()
  delete process.env.NODARO_SURFACE_PROFILE
  __resetSurfaceProfileCacheForTests()
  __resetModelSwitchForTests()
  transparent.available = true
  switches.on = new Set()
  clearUgcClipCeiling()
  routing.policy = { models: {} }
  _resetPluginServicesForTests()
})

const get = (userId?: string) =>
  app.inject({ method: "GET", url: "/v1/surface/availability", headers: userId ? { "x-user-id": userId } : {} })

/** Every node type of the mocked registry. */
const ALL_NODES = ["text-prompt", "generate-image", "generate-video", "text-to-video", "suno-generate", "voice-changer-pro", "instagram-scrape", "meta-ads-scrape", "web-scrape"]
const SCRAPERS = ["instagram-scrape", "meta-ads-scrape"]

/** The production shape: everything on except the two scrapers. */
const hideScrapers = () => __resetAvailabilityOverridesForTests({ nodes: new Set(ALL_NODES.filter((t) => !SCRAPERS.includes(t))) })

describe("GET /v1/surface/availability", () => {
  // A stock install serves no house model and no model served only by a route
  // (no plugin): each is hidden, and is no restriction — it withholds only itself.
  it("stock deployment: nothing denied but the unserved house model and the models nothing serves, nothing hidden, no restriction, for anyone", async () => {
    for (const who of [USER, ADMIN]) {
      const body = (await get(who)).json()
      expect(body.nodes).toEqual({ denied: [], hiddenFromUsers: [] })
      expect({ ...body.models, denied: [...body.models.denied].sort() }).toEqual({
        denied: [...pluginOnlyModelIds(), ...NO_LONGER_SERVED].sort(),
        restricted: false,
        deniedModes: [],
      })
    }
    expect([...ownLabelModelIds()]).toContain("nodaro-image-upscale")
    expect(NO_LONGER_SERVED).toEqual(["gpt-6-luna"])
  })

  it("a model the admin switched off on its pricing row is denied for everyone — admins too", async () => {
    __resetModelSwitchForTests(["flux-flex"])
    for (const who of [USER, ADMIN]) {
      const body = (await get(who)).json()
      expect([...body.models.denied].sort()).toEqual(["flux-flex", ...pluginOnlyModelIds(), ...NO_LONGER_SERVED].sort())
      expect(body.models.restricted).toBe(false)
    }
  })

  it("a deployment that serves its house models lists none of them as denied", async () => {
    serveEveryHouseModel()
    try {
      const models = (await get(USER)).json().models
      // The models served only by a route stay withheld: no route serves them here.
      expect({ ...models, denied: [...models.denied].sort() }).toEqual({ denied: [...routeOnlyModelIds(), ...NO_LONGER_SERVED].sort(), restricted: false, deniedModes: [] })
    } finally {
      serveNoHouseModel()
    }
  })

  // `deniedModes` is what the editor prices a Nodaro Video Upscale with no mode by, and greys Transparent by:
  // the run's own reading (`nodaroTransparentAvailable`), the same for every viewer.
  it("names the model modes this install cannot run: none where Transparent runs, Nodaro Video Upscale's Transparent where it cannot", async () => {
    serveEveryHouseModel()
    try {
      for (const who of [undefined, USER, ADMIN]) expect((await get(who)).json().models.deniedModes).toEqual([])
      transparent.available = false
      for (const who of [undefined, USER, ADMIN]) expect((await get(who)).json().models.deniedModes).toEqual(["nodaro-video-upscale:transparent"])
      // The mode is withheld, not the model: the model stays offered.
      expect((await get(USER)).json().models.denied).not.toContain("nodaro-video-upscale")
    } finally {
      serveNoHouseModel()
    }
  })

  // `restricted` is what the editor reads to decide whether a new node may start
  // on another model than its default; a switched-off row alone is no restriction.
  it("names the longest clip of the deployment's UGC clip models, for anyone, only where the deployment names those models", async () => {
    for (const who of [USER, ADMIN]) expect((await get(who)).json().models).not.toHaveProperty("ugcClipCeilingSec")
    // A catalog video model whose longest clip is 30 s, beside the catalog's 45 s (HappyWan's): picked by its length, never named.
    const id = Object.keys(MODEL_CATALOG).find((m) => MODEL_CATALOG[m]!.kind === "video" && Math.max(0, ...(MODEL_CATALOG[m]!.durations ?? [])) === 30)!
    expect(adoptUgcClipModels({ clipModels: () => [id] })).toBe(30)
    for (const who of [USER, ADMIN]) expect((await get(who)).json().models.ugcClipCeilingSec).toBe(30)
  })

  // The editor prices a run the alternate route takes only where it is switched on (HappyWan's edit) as
  // the route's: it is told the switches' answer here, never the rule or the row.
  it("names the task types the alternate route is switched on to take here, for anyone, only where one is", async () => {
    for (const who of [USER, ADMIN]) expect((await get(who)).json().models).not.toHaveProperty("routeTaskTypes")
    switches.on = new Set(["happywan:edit"])
    for (const who of [USER, ADMIN]) expect((await get(who)).json().models.routeTaskTypes).toEqual({ happywan: ["edit"] })
    switches.on = new Set(["happywan:edit", "happywan-prime:edit"])
    expect((await get(USER)).json().models.routeTaskTypes).toEqual({ happywan: ["edit"], "happywan-prime": ["edit"] })
  })

  it("says whether the deployment restricts models — never for a switched-off row alone", async () => {
    __resetModelSwitchForTests(["flux-flex"])
    expect((await get(USER)).json().models.restricted).toBe(false)

    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ models: { allow: ["flux-flex"] } })
    __resetSurfaceProfileCacheForTests()
    expect((await get(USER)).json().models.restricted).toBe(true)

    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ models: { deny: ["gpt-image-2"] } })
    __resetSurfaceProfileCacheForTests()
    expect((await get(ADMIN)).json().models.restricted).toBe(true)
  })

  it("a models override restricts only when it leaves a gateable model off", async () => {
    __resetAvailabilityOverridesForTests({ models: new Set(GATEABLE_MODEL_IDS) })
    expect((await get(USER)).json().models.restricted).toBe(false)

    __resetAvailabilityOverridesForTests({ models: new Set([...GATEABLE_MODEL_IDS].filter((id) => id !== "flux-flex")) })
    const body = (await get(USER)).json()
    expect(body.models.restricted).toBe(true)
    expect(body.models.denied).toContain("flux-flex")
  })

  it("a user gets the hidden nodes as denied and is told nothing about what is hidden", async () => {
    hideScrapers()
    const body = (await get(USER)).json()
    expect([...body.nodes.denied].sort()).toEqual(["instagram-scrape", "meta-ads-scrape"])
    expect(body.nodes.hiddenFromUsers).toEqual([])
  })

  it("an admin keeps the hidden nodes, and gets them named so the picker can mark them", async () => {
    hideScrapers()
    const body = (await get(ADMIN)).json()
    expect(body.nodes.denied).toEqual([])
    expect([...body.nodes.hiddenFromUsers].sort()).toEqual(["instagram-scrape", "meta-ads-scrape"])
  })

  it("an admin does not get back what the deployment PROFILE removed", async () => {
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ nodes: { deny: ["generate-video"] } })
    __resetSurfaceProfileCacheForTests()
    __resetAvailabilityOverridesForTests({ nodes: new Set(ALL_NODES.filter((t) => t !== "generate-video" && !SCRAPERS.includes(t))) })
    const body = (await get(ADMIN)).json()
    expect(body.nodes.denied).toEqual(["generate-video"])
    expect([...body.nodes.hiddenFromUsers].sort()).toEqual(["instagram-scrape", "meta-ads-scrape"])
  })

  it("no user id, or an admin-check outage, is the USER view", async () => {
    hideScrapers()
    expect([...(await get()).json().nodes.denied].sort()).toEqual(["instagram-scrape", "meta-ads-scrape"])

    admins.fail = true
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const body = (await get(ADMIN)).json()
    expect([...body.nodes.denied].sort()).toEqual(["instagram-scrape", "meta-ads-scrape"])
    expect(body.nodes.hiddenFromUsers).toEqual([])
    errors.mockRestore()
  })

  it("Web Scrape's Instagram source follows the Instagram node — denied for a user, marked for an admin", async () => {
    expect((await get(USER)).json().webScrapeSources).toEqual({ denied: [], hiddenFromUsers: [] })

    hideScrapers()
    expect((await get(USER)).json().webScrapeSources).toEqual({ denied: ["instagram"], hiddenFromUsers: [] })
    expect((await get(ADMIN)).json().webScrapeSources).toEqual({ denied: [], hiddenFromUsers: ["instagram"] })
  })

  it("is never shared-cacheable — the answer depends on who asked", async () => {
    const res = await get(ADMIN)
    expect(res.headers["cache-control"]).toBe("private, no-store")
  })
})

describe("GET /v1/surface/availability — worlds", () => {
  type World = { id: string; enabled: boolean }
  const worldsOf = async (who?: string): Promise<World[]> => (await get(who)).json().worlds
  const enabled = (worlds: World[]) => worlds.filter((w) => w.enabled).map((w) => w.id)
  const setProfile = (profile: unknown) => {
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify(profile)
    __resetSurfaceProfileCacheForTests()
  }

  it("stock deployment: every world, in the shared header's order, enabled for anyone", async () => {
    for (const who of [undefined, USER, ADMIN]) {
      expect(await worldsOf(who)).toEqual(WORLD_IDS.map((id) => ({ id, enabled: true })))
    }
  })

  it("a world is off when a node type it runs is not offered — every one is required", async () => {
    setProfile({ nodes: { allow: ["generate-image", "text-to-video", "voice-changer-pro"] } })
    const worlds = await worldsOf(USER)
    // video also runs generate-video, which the allowlist leaves out; music runs suno-generate.
    expect(worlds.find((w) => w.id === "video")?.enabled).toBe(false)
    expect(worlds.find((w) => w.id === "music")?.enabled).toBe(false)
    expect(worlds.find((w) => w.id === "image")?.enabled).toBe(true)
    expect(worlds.find((w) => w.id === "voice")?.enabled).toBe(true)
    // Worlds that run no node of their own are untouched by the node lists.
    for (const id of ["explore", "app", "studio"]) expect(worlds.find((w) => w.id === id)?.enabled, id).toBe(true)
  })

  it("Trends and Motion follow Cast Swap: denying it turns both off", async () => {
    setProfile({ nodes: { deny: ["cast-swap"] } })
    const worlds = await worldsOf(USER)
    expect(worlds.find((w) => w.id === "trends")?.enabled).toBe(false)
    expect(worlds.find((w) => w.id === "motion")?.enabled).toBe(false)
    expect(worlds.find((w) => w.id === "video")?.enabled).toBe(true)
  })

  it("worlds.allow narrows by presence; order leads; worlds left out are still listed, off", async () => {
    setProfile({ worlds: { allow: ["image", "app"], order: ["app", "image"] } })
    const worlds = await worldsOf(USER)
    expect(worlds.map((w) => w.id)).toEqual(["app", "image", "explore", "video", "music", "trends", "motion", "voice", "studio"])
    expect(enabled(worlds)).toEqual(["app", "image"])

    setProfile({ worlds: { allow: [] } })
    expect(enabled(await worldsOf(USER))).toEqual([])
  })

  it("both conditions hold: an allowed world whose node is not offered stays off", async () => {
    setProfile({ worlds: { allow: ["image", "video"] }, nodes: { deny: ["generate-video"] } })
    expect(enabled(await worldsOf(USER))).toEqual(["image"])
  })

  it("per viewer: a node the admin switch withholds from users turns its world off for a user, not for an admin", async () => {
    // Everything released except Voice Changer Pro.
    __resetAvailabilityOverridesForTests({ nodes: new Set(ALL_NODES.filter((t) => t !== "voice-changer-pro")) })
    expect((await worldsOf(USER)).find((w) => w.id === "voice")?.enabled).toBe(false)
    expect((await worldsOf(ADMIN)).find((w) => w.id === "voice")?.enabled).toBe(true)
  })
})

/**
 * `models.seedanceDraftFinish4k` (decided 2026-12-22): false only where this
 * deployment's Seedance 2.5 drafts are made on the alternate route and that
 * route finishes them at 1080p but not at 4K, so the editor withholds the 4K
 * finish the server would refuse. Absent everywhere else.
 */
describe("GET /v1/surface/availability — a Seedance 2.5 draft's 4K finish", () => {
  /** A route that makes Seedance 2.5 drafts (`draftsOnRoute`) and finishes them at `finishes`. */
  const route = (finishes: readonly string[], draftsOnRoute = true) => {
    const accepts = vi.fn((req: PluginAlternateRouteRequest) =>
      req.kind === "draft-finalize" && req.model === "seedance-2-5" && finishes.includes(req.resolution ?? "") ? { routeId: "route-1" } : null)
    setPluginServices({
      alternateRoutes: {
        accepts, start: vi.fn(), poll: vi.fn(), prices: () => [],
        platformRouteDrafts: draftsOnRoute,
        platformRouteWanted: (model: string) => draftsOnRoute && model === "seedance-2-5",
      } as unknown as PluginAlternateRoutesService,
    })
    return accepts
  }

  it("a route that makes the drafts and finishes them at 1080p only: false, for everyone", async () => {
    const accepts = route(["1080p"])
    for (const who of [USER, ADMIN]) expect((await get(who)).json().models.seedanceDraftFinish4k).toBe(false)
    // Asked as the admission asks: a finish of a route-made draft, at 4K, then at 1080p.
    expect(accepts).toHaveBeenCalledWith(expect.objectContaining({ jobType: "video-upscale", kind: "draft-finalize", model: "seedance-2-5", resolution: "4k", draft: false }))
  })

  it("a route that finishes its drafts at 4K: absent", async () => {
    route(["1080p", "4k"])
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  it("a route that takes no finish at all keeps its own refusal: absent", async () => {
    route([])
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  it("drafts made on the default provider here (the route does not take them): absent, so a default draft keeps its 4K", async () => {
    route(["1080p"], false)
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  it("drafts sent to the route by the routing policy for both generation lanes: false", async () => {
    route(["1080p"], false)
    routing.policy = { models: { "seedance-2-5": { route: "alternate" } } }
    expect((await get(USER)).json().models.seedanceDraftFinish4k).toBe(false)
    // One lane left on the default provider: its drafts keep their 4K.
    routing.policy = { models: { "seedance-2-5": { route: "alternate", services: { "text-to-video": "default" } } } }
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  it("no route loaded: absent", async () => {
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  /**
   * `models.seedanceDraftFinish4kMaxSec` (decided 2026-12-23): the longest draft
   * the route finishes at 4K where it finishes only shorter ones, read from its
   * `accepts` at each length a finish is sent with.
   */
  const routeUpTo = (maxSec: number, draftsOnRoute = true) => {
    const accepts = vi.fn((req: PluginAlternateRouteRequest) =>
      req.kind === "draft-finalize" && req.model === "seedance-2-5" && (req.resolution === "1080p" || (req.resolution === "4k" && (req.outputSec ?? 0) <= maxSec)) ? { routeId: "route-1" } : null)
    setPluginServices({
      alternateRoutes: {
        accepts, start: vi.fn(), poll: vi.fn(), prices: () => [],
        platformRouteDrafts: draftsOnRoute,
        platformRouteWanted: (model: string) => draftsOnRoute && model === "seedance-2-5",
      } as unknown as PluginAlternateRoutesService,
    })
    return accepts
  }

  it("a route that finishes at 4K only drafts up to 10 s: the limit, for everyone, and 4K is not withheld outright", async () => {
    routeUpTo(10)
    for (const who of [USER, ADMIN]) {
      const models = (await get(who)).json().models
      expect(models.seedanceDraftFinish4kMaxSec).toBe(10)
      expect(models).not.toHaveProperty("seedanceDraftFinish4k")
    }
  })

  it("a limit under the 8 s it was once asked at is still a limit, never 'no 4K'", async () => {
    routeUpTo(6)
    const models = (await get(USER)).json().models
    expect(models.seedanceDraftFinish4kMaxSec).toBe(6)
    expect(models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  it("a route that finishes at 4K every draft it is sent (up to 30 s): neither field", async () => {
    routeUpTo(30)
    const models = (await get(USER)).json().models
    expect(models).not.toHaveProperty("seedanceDraftFinish4kMaxSec")
    expect(models).not.toHaveProperty("seedanceDraftFinish4k")
  })

  it("a route that finishes at 1080p only: false and no limit, as before", async () => {
    route(["1080p"])
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4kMaxSec")
  })

  it("drafts made on the default provider here: no limit, whatever the route finishes", async () => {
    routeUpTo(10, false)
    expect((await get(USER)).json().models).not.toHaveProperty("seedanceDraftFinish4kMaxSec")
  })
})
