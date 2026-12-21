// @test-units-by-name names no node type: it reserves jobs by the price ids it names
/**
 * The run routes' reservation (ee/lib/credit-guard-impl.ts) with a model
 * served only by a route (lib/route-only-gate.ts): a run its route request
 * cannot carry is refused before anything is held. The job is answered 422
 * with the reason (a step the model is not run on, or a setting named), its
 * row removed, no credit reserved; a run its route carries goes on to its
 * hold; a hold under any other price id reads nothing for the gate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("../../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

const h = vi.hoisted(() => ({
  writes: [] as string[],
  reads: [] as string[],
  row: null as null | { job_type: string | null; input_data: Record<string, unknown> | null },
}))

vi.mock("@/lib/supabase.js", () => {
  const chain = (table: string): Record<string, unknown> => {
    const c: Record<string, unknown> = {}
    for (const m of ["eq", "in", "gte", "order", "limit", "is"]) c[m] = () => c
    c.select = (cols: string) => { h.reads.push(`${table}:${cols}`); return c }
    c.single = async () => ({ data: null, error: { code: "PGRST116" } })
    c.maybeSingle = async () => ({ data: table === "jobs" ? h.row : null, error: null })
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
vi.mock("@/ee/billing/image-route-admission.js", () => ({
  imageRouteAdmissionMayAsk: () => false,
  admitRoutedImage: vi.fn(async () => null),
  platformImageRouteMayAsk: () => false,
  admitPlatformImageRoute: vi.fn(async () => null),
}))

const { reserveCreditsForJobImpl } = await import("../credit-guard-impl.js")
const { CreditsService } = await import("../../billing/credits.js")
const { ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")
const { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } = await import("../../../__tests__/helpers/route-only-fixture.js")

const JOB = "99999999-9999-4999-8999-999999999999"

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

beforeEach(() => {
  h.writes = []
  h.reads = []
  h.row = null
  reserve.mockReset()
  reserve.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 100, watermark: false } as never)
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("a run of a model served only by a route, at the run routes' hold", () => {
  it("a lip sync on it is refused before anything is held: 422, the step's sentence, its job removed", async () => {
    h.row = { job_type: "lip-sync", input_data: { provider: "x" } }
    const r = reply()
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID)).toBeUndefined()
    expect(r.statusCode).toBe(422)
    expect(r.body).toEqual({ error: { code: "route_cannot_take_request", reason: "step_not_offered", message: ROUTE_REFUSAL_MESSAGES.step_not_offered, identifier: ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } })
    expect(reserve).not.toHaveBeenCalled()
    expect(h.writes).toContain("delete:jobs")
  })

  it("a character's picture on it (the job type in its input) is refused the same way", async () => {
    h.row = { job_type: null, input_data: { type: "generate-face", provider: ROUTE_ONLY_FIXTURE_IMAGE } }
    const r = reply()
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, ROUTE_ONLY_FIXTURE_IMAGE)).toBeUndefined()
    expect(r.body).toMatchObject({ error: { reason: "step_not_offered" } })
    expect(reserve).not.toHaveBeenCalled()
  })

  it("a metered hold under its price id is refused without reading the job", async () => {
    const r = reply()
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID, { holdCredits: 50 })).toBeUndefined()
    expect(r.body).toMatchObject({ error: { reason: "step_not_offered" } })
    expect(h.reads.filter((x) => x.startsWith("jobs:"))).toEqual([])
    expect(reserve).not.toHaveBeenCalled()
  })

  it("an image to video run carrying another model's settings goes on to its hold", async () => {
    h.row = { job_type: "image-to-video", input_data: { prompt: "a cat", imageUrl: "https://media.example/f.png", cfgScale: 0.5, mode: "pro", cameraFixed: true, nsfwChecker: true } }
    const r = reply()
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID)).toMatchObject({ usageLogId: "log-1" })
    expect(r.sent).toBe(false)
    expect(reserve).toHaveBeenCalledOnce()
  })

  it("a job that cannot be read is never held unjudged: 503", async () => {
    h.row = null
    const r = reply()
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID)).toBeUndefined()
    err.mockRestore()
    expect(r.statusCode).toBe(503)
    expect(r.body).toMatchObject({ error: { reason: "unavailable" } })
    expect(reserve).not.toHaveBeenCalled()
  })

  it("any other price id reads nothing for the gate and is held as always", async () => {
    const r = reply()
    expect(await reserveCreditsForJobImpl(req() as never, r as never, JOB, "seedance-2-5:8s:720p")).toMatchObject({ usageLogId: "log-1" })
    expect(h.reads.filter((x) => x === "jobs:job_type, input_data")).toEqual([])
  })
})
