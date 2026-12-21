// @test-units-by-name it names only video node types and a test-only model's id, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Every estimate of a workflow refuses a node whose run of a model served
 * only by a route its route request cannot carry (lib/route-only-gate.ts), as
 * that run's hold refuses it: `route_cannot_take_request`, `step_not_offered`,
 * whatever choices are hidden, a listing's included. A run its route carries
 * is priced.
 */
await vi.hoisted(async () => (await import("../../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
      chain.maybeSingle = async () => ({ data: null, error: null })
      chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
      // The price table's read: no stored rows (the static prices, the catalog's for the fixture).
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))

const { CreditsService, estimateWorkflowListingCredits, estimateWorkflowListingRange } = await import("../credits.js")
const { _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")
const { ROUTE_ONLY_FIXTURE_VIDEO } = await import("../../../__tests__/helpers/route-only-fixture.js")

beforeEach(() => {
  h.settings = { cost_markup_percent: 0, service_margin_percent: {} }
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
})

const first = { id: "gv", type: "generate-video", data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, generateAudio: false } }

describe("a workflow estimate of a node whose run of a model served only by a route its route cannot carry", () => {
  it("is refused as its hold refuses it, with nothing hidden", async () => {
    const lipSync = { id: "ls", type: "lip-sync", data: { provider: ROUTE_ONLY_FIXTURE_VIDEO } }
    await expect(CreditsService.estimateWorkflowCredits([first, lipSync], [{ source: "gv", target: "ls", targetHandle: "video" }])).rejects.toMatchObject({
      name: "RouteCannotTakeRequestError", reason: "step_not_offered", message: ROUTE_REFUSAL_MESSAGES.step_not_offered,
    })
  })

  it("a listing refuses it too: it never runs anywhere, so a publish whose saved settings make it is refused", async () => {
    const lipSync = { id: "ls", type: "lip-sync", data: { provider: ROUTE_ONLY_FIXTURE_VIDEO } }
    await expect(estimateWorkflowListingCredits([first, lipSync], [{ source: "gv", target: "ls", targetHandle: "video" }], { publishType: "template" })).rejects.toMatchObject({
      name: "RouteCannotTakeRequestError", reason: "step_not_offered",
    })
  })

  it("an app's publish leaves out a choice that makes it, with the hold's reason, for its runs to refuse", async () => {
    const lipSync = { id: "ls", type: "lip-sync", data: { provider: "kling-avatar" } }
    const items = [{ type: "field", id: "ls-provider", nodeId: "ls", field: "provider", allowedValues: ["kling-avatar", ROUTE_ONLY_FIXTURE_VIDEO] }]
    const r = await estimateWorkflowListingRange([lipSync], [], {
      publishType: "app", replaceableMediaNodeIds: new Set(), snapshotSettings: { presentationSettings: { inputItems: items } }, leaveOutRefusedChoices: true,
    })
    expect(r.leftOut?.choices).toEqual([{ values: [ROUTE_ONLY_FIXTURE_VIDEO], reason: "step_not_offered", identifier: ROUTE_ONLY_FIXTURE_VIDEO }])
  })

  it("a run its route carries is priced, not refused", async () => {
    const video = { id: "v2", type: "generate-video", data: { provider: ROUTE_ONLY_FIXTURE_VIDEO, prompt: "a fox", duration: 5 } }
    expect(await CreditsService.estimateWorkflowCredits([first, video], [])).toBeGreaterThan(0)
  })
})
