// @test-units-by-name names no node type: it reserves video jobs by the price ids it names
/**
 * The route guard's reservation lane with the platform-priced video route
 * (ee/billing/video-route-platform.ts): a job held as a default run is asked
 * about right after its hold. A run the route takes keeps its hold and the
 * request goes on; a request the route refuses has already failed with its
 * hold released, so the guard answers that refusal (503, the "try again later"
 * sentence) and the job is never queued (the caller sees a sent reply).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  writes: [] as string[],
  mayAsk: true,
  answer: null as unknown,
}))
const platform = vi.hoisted(() => ({
  platformRouteMayAsk: vi.fn(() => h.mayAsk),
  admitPlatformRoute: vi.fn(async () => h.answer),
}))

vi.mock("@/lib/supabase.js", () => {
  const chain = (table: string): Record<string, unknown> => {
    const c: Record<string, unknown> = {}
    for (const m of ["select", "eq", "in", "gte", "order", "limit", "is"]) c[m] = () => c
    c.single = async () => ({ data: null, error: { code: "PGRST116" } })
    c.maybeSingle = async () => ({ data: null, error: null })
    for (const m of ["insert", "update", "upsert", "delete"]) c[m] = () => { h.writes.push(`${m}:${table}`); return c }
    c.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null })
    return c
  }
  return { supabase: { from: vi.fn((t: string) => chain(t)), auth: { getUser: vi.fn() }, rpc: vi.fn(async () => ({ data: null, error: null })) } }
})
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: vi.fn().mockResolvedValue({ ai_provider: "kie", cost_markup_percent: 0 }) }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  hasCredits: () => true,
  isCloud: () => true,
}))
vi.mock("@/ee/billing/video-route-admission.js", () => ({ admitRoutedVideo: vi.fn(async () => null) }))
vi.mock("@/ee/billing/video-route-platform.js", () => platform)
vi.mock("@/ee/billing/image-route-admission.js", () => ({
  imageRouteAdmissionMayAsk: () => false,
  admitRoutedImage: vi.fn(async () => null),
  platformImageRouteMayAsk: () => false,
  admitPlatformImageRoute: vi.fn(async () => null),
}))

const { reserveCreditsForJobImpl } = await import("../credit-guard-impl.js")
const { CreditsService } = await import("../../billing/credits.js")
const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")

const JOB = "99999999-9999-4999-8999-999999999999"
const PRICE = "seedance-2-5:8s:720p"

function req(): Record<string, unknown> {
  return { userId: "user-1", method: "POST", url: "/v1/generate-video", routeOptions: { url: "/v1/generate-video" }, headers: {}, body: {} }
}
function reply() {
  const r: Record<string, unknown> = { sent: false }
  r.status = (code: number) => { r.statusCode = code; return r }
  r.send = (body: unknown) => { r.sent = true; r.body = body; return r }
  return r
}

const reserve = vi.spyOn(CreditsService, "reserveCredits")
const check = vi.spyOn(CreditsService, "checkCredits")

beforeEach(() => {
  h.writes = []
  h.mayAsk = true
  h.answer = null
  platform.admitPlatformRoute.mockClear()
  reserve.mockReset()
  reserve.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 110, watermark: false } as never)
  check.mockReset()
  check.mockResolvedValue({ allowed: true, balance: 10_000 } as never)
})

describe("the route guard's reservation with the platform-priced video route", () => {
  it("asks right after the default hold, with what was held; a run the route takes keeps its hold", async () => {
    h.answer = { route: "alternate", routeId: "rt:x", priceMode: "platform" }
    const r = reply()
    const reservation = await reserveCreditsForJobImpl(req() as never, r as never, JOB, PRICE)
    expect(platform.admitPlatformRoute).toHaveBeenCalledWith({ jobId: JOB, priceId: PRICE, heldCredits: 110, addonCredits: 0 })
    expect(reservation).toMatchObject({ usageLogId: "log-1", creditsReserved: 110 })
    expect(r.sent).toBe(false)
  })

  it("a refused request is answered with the refusal (503, try later) and no reservation goes back to the caller", async () => {
    h.answer = new RouteCannotTakeRequestError(PRICE, "unavailable", "platform-refused")
    const r = reply()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const reservation = await reserveCreditsForJobImpl(req() as never, r as never, JOB, PRICE)
    warn.mockRestore()
    expect(reservation).toBeUndefined()
    expect(r.statusCode).toBe(503)
    expect(r.body).toEqual({ error: { code: "route_cannot_take_request", reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable, identifier: PRICE } })
    // The guard does not delete the job the route refused: it was failed, and refunded, where it was refused.
    expect(h.writes).not.toContain("delete:jobs")
  })

  it("a job no platform route is asked about is held as always", async () => {
    h.mayAsk = false
    const reservation = await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)
    expect(platform.admitPlatformRoute).not.toHaveBeenCalled()
    expect(reservation).toMatchObject({ usageLogId: "log-1" })
  })
})
