/**
 * The standalone orchestrator's doors to image route admission
 * (ee/routes/image-route-internal.ts): each admission is given a deadline
 * that ends before the orchestrator stops waiting, so a decision is never
 * stored after the asker has gone on without it; and each door says whether
 * IT is served, so the orchestrator pauses only the door that serves nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  routeMayAsk: true,
  platformMayAsk: true,
  wanted: true,
  platformAnswer: null as unknown,
  routedArgs: [] as Array<Record<string, unknown>>,
  platformArgs: [] as Array<Record<string, unknown>>,
}))

vi.mock("../../billing/image-route-admission.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../billing/image-route-admission.js")>()),
  imageRouteAdmissionMayAsk: () => h.routeMayAsk,
  platformImageRouteMayAsk: () => h.platformMayAsk,
  platformImageRouteWanted: () => h.wanted,
  admitRoutedImage: vi.fn(async (args: Record<string, unknown>) => { h.routedArgs.push(args); return null }),
  admitPlatformImageRoute: vi.fn(async (args: Record<string, unknown>) => { h.platformArgs.push(args); return h.platformAnswer }),
}))

const { imageRouteInternalRoutes } = await import("../image-route-internal.js")
const { IMAGE_ROUTE_ADMIT_DEADLINE_MS, IMAGE_ROUTE_LOOPBACK_TIMEOUT_MS } = await import("../../billing/image-route-admission.js")
const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")

const JOB = "66666666-6666-4666-8666-666666666666"
let app: FastifyInstance

beforeEach(async () => {
  h.routeMayAsk = true
  h.platformMayAsk = true
  h.wanted = true
  h.platformAnswer = null
  h.routedArgs = []
  h.platformArgs = []
  app = Fastify()
  app.decorateRequest("authKind", "internal")
  await imageRouteInternalRoutes(app)
})
afterEach(async () => { await app.close() })

describe("the image route doors", () => {
  it("give each admission a deadline that ends before the asker stops waiting", async () => {
    const before = Date.now()
    await app.inject({ method: "POST", url: "/v1/image-route/internal/admit", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", jobType: "generate-image" } })
    await app.inject({ method: "POST", url: "/v1/image-route/internal/admit-platform", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", heldCredits: 110, jobType: "generate-image" } })
    const after = Date.now()
    for (const args of [h.routedArgs[0]!, h.platformArgs[0]!]) {
      const deadlineAt = args.deadlineAt as number
      expect(deadlineAt).toBeGreaterThanOrEqual(before + IMAGE_ROUTE_ADMIT_DEADLINE_MS)
      expect(deadlineAt).toBeLessThanOrEqual(after + IMAGE_ROUTE_ADMIT_DEADLINE_MS)
    }
    expect(IMAGE_ROUTE_ADMIT_DEADLINE_MS).toBeLessThan(IMAGE_ROUTE_LOOPBACK_TIMEOUT_MS)
  })

  it("each door says whether it is served itself", async () => {
    h.routeMayAsk = false
    const admit = await app.inject({ method: "POST", url: "/v1/image-route/internal/admit", payload: { jobId: JOB, priceId: "nano-banana-pro:2k" } })
    expect(admit.json()).toEqual({ admitted: null, served: false })
    const platform = await app.inject({ method: "POST", url: "/v1/image-route/internal/admit-platform", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", heldCredits: 110 } })
    expect(platform.json()).toEqual({ platform: false, served: true })
    h.platformMayAsk = false
    const neither = await app.inject({ method: "POST", url: "/v1/image-route/internal/admit-platform", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", heldCredits: 110 } })
    expect(neither.json()).toEqual({ platform: false, served: false })
  })

  it("the platform door says when its route never takes the job's model", async () => {
    h.wanted = false
    const unwanted = await app.inject({ method: "POST", url: "/v1/image-route/internal/admit-platform", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", heldCredits: 110 } })
    expect(unwanted.json()).toEqual({ platform: false, served: true, wanted: false })
    // An unserved door says only that.
    h.platformMayAsk = false
    const unserved = await app.inject({ method: "POST", url: "/v1/image-route/internal/admit-platform", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", heldCredits: 110 } })
    expect(unserved.json()).toEqual({ platform: false, served: false })
  })

  it("the platform door answers the route's refusal as the 503 refusal (the job already failed and refunded there)", async () => {
    h.platformAnswer = new RouteCannotTakeRequestError("nano-banana-pro:2k", "unavailable", "platform-refused")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const refused = await app.inject({ method: "POST", url: "/v1/image-route/internal/admit-platform", payload: { jobId: JOB, priceId: "nano-banana-pro:2k", heldCredits: 110 } })
    warn.mockRestore()
    expect(refused.statusCode).toBe(503)
    expect(refused.json()).toEqual({ error: { code: "route_cannot_take_request", reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable, identifier: "nano-banana-pro:2k" } })
    // The route's own reason never leaves the server.
    expect(refused.body).not.toContain("platform-refused")
  })
})
