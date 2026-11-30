/**
 * The standalone orchestrator loads no plugin: it asks this container's API
 * to admit a routed video job (`POST /v1/video-route/internal/admit`) and to
 * price a routed multi-segment plan (`/plan`). A request the selected route
 * cannot take must come back across that loopback with its reason, and be
 * raised in the orchestrator as the SAME refusal — so the node fails with the
 * sentence that says why, never "Pricing is not configured".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  admitError: null as Error | null,
  planError: null as Error | null,
  loopback: null as null | { status: number; body: unknown },
}))

vi.mock("../../billing/video-route-admission.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../billing/video-route-admission.js")>()),
  admitRoutedVideo: vi.fn(async () => {
    if (h.admitError) throw h.admitError
    return null
  }),
}))
vi.mock("../../billing/video-route-planned.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../billing/video-route-planned.js")>()),
  routedRunPricing: vi.fn(async () => {
    if (h.planError) throw h.planError
    return undefined
  }),
}))
vi.mock("../../../services/workflow-engine/loopback-fetch.js", () => ({
  loopbackFetch: vi.fn(async () => new Response(JSON.stringify(h.loopback!.body), { status: h.loopback!.status, headers: { "Content-Type": "application/json" } })),
}))
vi.mock("../../billing/video-route-settings.js", async () => {
  const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
  return { getVideoRouteSettings: async () => ({ video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }) }
})

const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")
const { videoRouteInternalRoutes } = await import("../video-route-internal.js")
const { _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")

const JOB = "11111111-1111-4111-8111-111111111111"
let app: FastifyInstance

beforeEach(async () => {
  h.admitError = null
  h.planError = null
  h.loopback = null
  app = Fastify()
  app.decorateRequest("authKind", "internal")
  await videoRouteInternalRoutes(app)
})
afterEach(async () => { await app.close() })

describe("the internal doors answer a routed refusal with its reason", () => {
  it.each([["draft_edit", 422], ["reference_unreadable", 422], ["size_or_length", 422], ["unavailable", 503]] as const)("admit: %s → %s", async (reason, status) => {
    h.admitError = new RouteCannotTakeRequestError("seedance-2-5:30s:480p-ref", reason, "not-accepted:some-route-code")
    const res = await app.inject({ method: "POST", url: "/v1/video-route/internal/admit", payload: { jobId: JOB, priceId: "seedance-2-5:30s:480p-ref" } })
    expect(res.statusCode).toBe(status)
    expect(res.json()).toEqual({ error: { code: "route_cannot_take_request", reason, message: ROUTE_REFUSAL_MESSAGES[reason], identifier: "seedance-2-5:30s:480p-ref" } })
    expect(res.body).not.toContain("some-route-code")
  })

  it("plan: a segment plan the route will not quote", async () => {
    h.planError = new RouteCannotTakeRequestError("generate-video-pro", "other", "plan-not-quoted")
    const res = await app.inject({
      method: "POST", url: "/v1/video-route/internal/plan",
      payload: { service: "generate-video-pro", provider: "seedance-2-5", resolution: "720p", segmentDurations: [8], tailSec: 0, feeBase: 0, feeId: "generate-video-pro" },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toMatchObject({ code: "route_cannot_take_request", reason: "other", message: ROUTE_REFUSAL_MESSAGES.other })
  })
})

describe("the orchestrator raises the same refusal from the loopback's answer", () => {
  beforeEach(() => { _resetPluginServicesForTests() })

  it("admitRoutedVideoAnywhere: the node fails with the reason's sentence", async () => {
    const { admitRoutedVideoAnywhere } = await import("../../billing/video-route-admission.js")
    h.loopback = { status: 422, body: { error: { code: "route_cannot_take_request", reason: "draft_edit", message: ROUTE_REFUSAL_MESSAGES.draft_edit } } }
    await expect(admitRoutedVideoAnywhere({ jobId: JOB, priceId: "seedance-2-5:30s:480p-ref" })).rejects.toMatchObject({
      name: "RouteCannotTakeRequestError", reason: "draft_edit", status: 422, message: ROUTE_REFUSAL_MESSAGES.draft_edit, priceId: "seedance-2-5:30s:480p-ref",
    })
  })

  it("routedRunPricingAnywhere: the plan's refusal, and any other failure is unavailable — never the default price", async () => {
    const { routedRunPricingAnywhere } = await import("../../billing/video-route-planned.js")
    const plan = { service: "generate-video-pro", provider: "seedance-2-5", resolution: "720p", segmentDurations: [8], tailSec: 0, feeBase: 0, feeId: "generate-video-pro" }
    h.loopback = { status: 422, body: { error: { code: "route_cannot_take_request", reason: "size_or_length", message: ROUTE_REFUSAL_MESSAGES.size_or_length } } }
    await expect(routedRunPricingAnywhere(plan)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError", reason: "size_or_length" })
    h.loopback = { status: 500, body: { error: { code: "internal_error", message: "x" } } }
    await expect(routedRunPricingAnywhere(plan)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError", reason: "unavailable", status: 503 })
  })
})
