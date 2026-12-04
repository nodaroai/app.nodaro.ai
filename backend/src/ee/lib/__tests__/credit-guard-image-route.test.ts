// @test-units-by-name names no node type: it reserves image jobs by the price ids it names
/**
 * The route guard's reservation lane with image route admission
 * (ee/billing/image-route-admission.ts): a route-priced image is held at the
 * route's quote; a platform-priced one is asked right after the default
 * hold, which it never changes; with no image route member the reservation
 * is exactly what it always was.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  writes: [] as string[],
  mayAskRoute: false,
  mayAskPlatform: false,
  routeHold: null as { holdCredits: number } | null,
  platformAnswer: null as unknown,
}))
const admission = vi.hoisted(() => ({
  imageRouteAdmissionMayAsk: vi.fn(() => h.mayAskRoute),
  admitRoutedImage: vi.fn(async () => h.routeHold),
  platformImageRouteMayAsk: vi.fn((_priceId?: string) => h.mayAskPlatform),
  admitPlatformImageRoute: vi.fn(async () => h.platformAnswer),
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
vi.mock("@/ee/billing/video-route-platform.js", () => ({ platformRouteMayAsk: () => false, admitPlatformRoute: vi.fn(async () => null) }))
vi.mock("@/ee/billing/image-route-admission.js", () => admission)

const { reserveCreditsForJobImpl } = await import("../credit-guard-impl.js")
const { CreditsService } = await import("../../billing/credits.js")
const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")

const JOB = "88888888-8888-4888-8888-888888888888"
const PRICE = "nano-banana-pro:2k"

function req(): Record<string, unknown> {
  return { userId: "user-1", method: "POST", url: "/v1/generate-image", routeOptions: { url: "/v1/generate-image" }, headers: {}, body: {} }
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
  h.mayAskRoute = false
  h.mayAskPlatform = false
  h.routeHold = null
  h.platformAnswer = null
  for (const f of Object.values(admission)) f.mockClear()
  reserve.mockReset()
  reserve.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 110, watermark: false } as never)
  check.mockReset()
  check.mockResolvedValue({ allowed: true, balance: 10_000 } as never)
})

describe("the route guard's reservation with image route admission", () => {
  it("with no image route member, admission is never asked and the reservation is the default one", async () => {
    await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)
    expect(admission.admitRoutedImage).not.toHaveBeenCalled()
    expect(admission.admitPlatformImageRoute).not.toHaveBeenCalled()
    expect(reserve.mock.calls[0]![5]).toMatchObject({ creditOverride: undefined })
  })

  it("a route-priced image is held at the route's quote, checked against the balance first, and never asked at the platform's price", async () => {
    h.mayAskRoute = true
    h.mayAskPlatform = true
    h.routeHold = { holdCredits: 28 }
    await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)
    expect(admission.admitRoutedImage).toHaveBeenCalledWith({ jobId: JOB, priceId: PRICE })
    expect(check.mock.calls[0]![3]).toBe(28)
    expect(reserve.mock.calls[0]![5]).toMatchObject({ creditOverride: 28 })
    expect(admission.admitPlatformImageRoute).not.toHaveBeenCalled()
  })

  it("a job the route does not take at its price is held as always, then asked at the platform's price with what was held", async () => {
    h.mayAskRoute = true
    h.mayAskPlatform = true
    await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)
    expect(reserve.mock.calls[0]![5]).toMatchObject({ creditOverride: undefined })
    // Whether to ask at all is decided on the price id (the route's wanted models), before anything is read.
    expect(admission.platformImageRouteMayAsk).toHaveBeenCalledWith(PRICE)
    expect(admission.admitPlatformImageRoute).toHaveBeenCalledWith({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
  })

  it("a request the route refuses at the platform's price is answered with that refusal (503), and the reservation is not handed on", async () => {
    h.mayAskPlatform = true
    h.platformAnswer = new RouteCannotTakeRequestError(PRICE, "unavailable", "platform-refused")
    const r = reply()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const reservation = await reserveCreditsForJobImpl(req() as never, r as never, JOB, PRICE)
    warn.mockRestore()
    expect(reservation).toBeUndefined()
    expect(r.statusCode).toBe(503)
    expect(r.body).toEqual({ error: { code: "route_cannot_take_request", reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable, identifier: PRICE } })
  })

  it("a route that takes the run, or leaves it, hands the reservation on as always", async () => {
    h.mayAskPlatform = true
    const r = reply()
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, PRICE)).toMatchObject({ usageLogId: "log-1", creditsReserved: 110 })
    expect(r.sent).toBe(false)
  })

  it("a caller's own hold (a metered or planned hold) is never replaced, nor asked about", async () => {
    h.mayAskRoute = true
    h.mayAskPlatform = true
    h.routeHold = { holdCredits: 28 }
    await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE, { holdCredits: 300 })
    expect(admission.admitRoutedImage).not.toHaveBeenCalled()
    expect(admission.admitPlatformImageRoute).not.toHaveBeenCalled()
    expect(reserve.mock.calls[0]![5]).toMatchObject({ creditOverride: 300 })
  })
})
