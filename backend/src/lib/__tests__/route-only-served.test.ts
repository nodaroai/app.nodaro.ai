/**
 * A model served only by a route (`routeOnly`, decided 2026-12-21) is a model
 * here exactly where the loaded route service serves it
 * (lib/route-only-served.ts), through the house rule's ONE judgment in
 * `isModelDenied` (lib/surface-deny.ts):
 *  - with no route service, an older one that does not say what it serves,
 *    one missing a member a run needs, one that never takes the model at the
 *    platform's price, or one whose answer throws: hidden everywhere;
 *  - where it says it serves the model: offered, with no routing setting
 *    saved, and listed in the answer the orchestrator reads;
 *  - never a restriction (`modelRestrictionConfigured` stays off), and an
 *    admin's switch-off still hides it like any other model.
 * Against the test-only fixtures (the shipped catalog marks no model yet).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

import { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO } from "../../__tests__/helpers/route-only-fixture.js"
import { _resetPluginServicesForTests, setPluginServices } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import { effectiveDeniedModelIds, filterDeniedModels, isHouseModelUnserved, isModelDenied, modelRestrictionConfigured } from "../surface-deny.js"
import { resetOwnLabelModelIdsForTests, servedHouseModelIds, servesEveryHouseModel } from "../house-models-served.js"
import { resetRouteOnlyServedForTests, routeOnlyServedByLoadedPlugin } from "../route-only-served.js"
import { __resetModelSwitchForTests } from "../model-switch.js"
import { registerPresetPack, resetPresetPacks } from "../presets/app-presets.js"
import { presetPackHouseModelWarnings } from "../presets/preset-pack-check.js"

const VIDEO = ROUTE_ONLY_FIXTURE_VIDEO
const IMAGE = ROUTE_ONLY_FIXTURE_IMAGE

/** A route service with every member a run of either kind needs; `over` replaces or removes (undefined) members. */
function routeService(over: Partial<Record<keyof PluginAlternateRoutesService, unknown>> = {}): void {
  const service: Record<string, unknown> = {
    accepts: () => null,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" }),
    prices: () => [],
    platformRoute: () => ({ routeId: "r" }),
    platformRouteWanted: () => true,
    startImage: async () => ({ taskRef: "t" }),
    pollImage: async () => ({ state: "running" }),
    platformRouteImage: () => ({ routeId: "r" }),
    platformRouteImageWanted: () => true,
    servesRouteOnly: (id: string) => id === VIDEO || id === IMAGE,
  }
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete service[k]
    else service[k] = v
  }
  setPluginServices({ alternateRoutes: service as unknown as PluginAlternateRoutesService })
}

beforeEach(() => {
  _resetPluginServicesForTests()
  resetOwnLabelModelIdsForTests()
  resetRouteOnlyServedForTests()
  __resetModelSwitchForTests()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  _resetPluginServicesForTests()
  __resetModelSwitchForTests()
  vi.restoreAllMocks()
})

describe("where no route serves it, it is no model here", () => {
  it("with no plugin loaded (Community, Business)", () => {
    for (const id of [VIDEO, IMAGE]) {
      expect(isHouseModelUnserved(id), id).toBe(true)
      expect(isModelDenied(id), id).toBe(true)
      expect(effectiveDeniedModelIds()).toContain(id)
    }
    expect(filterDeniedModels([{ id: VIDEO }, { id: "seedance-2-5" }]).map((m) => m.id)).toEqual(["seedance-2-5"])
  })

  it("with plugins loaded but no route service", () => {
    setPluginServices({})
    expect(isModelDenied(VIDEO)).toBe(true)
    expect(isModelDenied(IMAGE)).toBe(true)
  })

  it("with an older route service that does not say what it serves", () => {
    routeService({ servesRouteOnly: undefined })
    expect(isModelDenied(VIDEO)).toBe(true)
    expect(isModelDenied(IMAGE)).toBe(true)
  })

  it("when the service says it does not serve the model", () => {
    routeService({ servesRouteOnly: (id: string) => id === IMAGE })
    expect(isModelDenied(VIDEO)).toBe(true)
    expect(isModelDenied(IMAGE)).toBe(false)
  })

  it.each([
    ["the video send", VIDEO, "start"],
    ["the video status read", VIDEO, "poll"],
    ["the video admission", VIDEO, "platformRoute"],
    ["the image send", IMAGE, "startImage"],
    ["the image status read", IMAGE, "pollImage"],
    ["the image admission", IMAGE, "platformRouteImage"],
  ] as const)("when the service lacks %s", (_name, id, member) => {
    routeService({ [member]: undefined })
    expect(isModelDenied(id)).toBe(true)
  })

  it("when the service never takes the model at the platform's price", () => {
    routeService({ platformRouteWanted: () => false, platformRouteImageWanted: () => false })
    expect(isModelDenied(VIDEO)).toBe(true)
    expect(isModelDenied(IMAGE)).toBe(true)
  })

  it("when the service's answer throws: hidden, logged once", () => {
    const warn = vi.mocked(console.warn)
    routeService({ servesRouteOnly: () => { throw new Error("boom") } })
    expect(isModelDenied(VIDEO)).toBe(true)
    expect(isModelDenied(IMAGE)).toBe(true)
    expect(warn.mock.calls.filter((c) => String(c[0]).startsWith("[route-only]"))).toHaveLength(1)
  })
})

describe("where the route service serves it, it is offered with no routing setting saved", () => {
  it("offered, and listed among the served ids the orchestrator reads", () => {
    routeService()
    for (const id of [VIDEO, IMAGE]) {
      expect(routeOnlyServedByLoadedPlugin(id), id).toBe(true)
      expect(isModelDenied(id), id).toBe(false)
      expect(effectiveDeniedModelIds()).not.toContain(id)
    }
    expect(servedHouseModelIds()).toEqual(expect.arrayContaining([VIDEO, IMAGE]))
    expect(filterDeniedModels([{ id: VIDEO }, { id: IMAGE }]).map((m) => m.id)).toEqual([VIDEO, IMAGE])
  })

  it("a service with no `platformRouteWanted` member at all still serves it (the member is optional)", () => {
    routeService({ platformRouteWanted: undefined, platformRouteImageWanted: undefined })
    expect(isModelDenied(VIDEO)).toBe(false)
    expect(isModelDenied(IMAGE)).toBe(false)
  })

  it("never asks the service about a model the catalog does not mark", () => {
    const servesRouteOnly = vi.fn(() => true)
    routeService({ servesRouteOnly })
    expect(routeOnlyServedByLoadedPlugin("seedance-2-5")).toBe(false)
    expect(isHouseModelUnserved("seedance-2-5")).toBe(false)
    expect(servesRouteOnly).not.toHaveBeenCalledWith("seedance-2-5")
  })

  it("an admin's switch-off still hides it", () => {
    routeService()
    __resetModelSwitchForTests([VIDEO])
    expect(isModelDenied(VIDEO)).toBe(true)
    expect(isModelDenied(IMAGE)).toBe(false)
  })
})

describe("it is never a restriction", () => {
  it("whether it is served or not, `modelRestrictionConfigured` stays off", () => {
    expect(modelRestrictionConfigured()).toBe(false)
    expect(servesEveryHouseModel()).toBe(false)
    routeService()
    expect(modelRestrictionConfigured()).toBe(false)
  })
})

describe("a preset pack naming it", () => {
  afterEach(() => resetPresetPacks())

  it("warns at boot where no loaded route serves it, and is quiet where one does", () => {
    registerPresetPack({ nodeType: "generate-video", presets: [{ id: "generate-video/routed", name: "Routed", data: { provider: VIDEO } }] })
    setPluginServices({})
    expect(presetPackHouseModelWarnings()).toEqual([
      `preset pack for "generate-video": preset "generate-video/routed" names route-only model "${VIDEO}" (data.provider), ` +
        "which this process does not serve — the preset is refused when it runs",
    ])
    resetRouteOnlyServedForTests()
    routeService()
    expect(presetPackHouseModelWarnings()).toEqual([])
  })
})
