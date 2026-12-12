// @test-units-by-name names no node type: it reserves jobs by the price ids it names
/**
 * The route guard's reservation lane for a job of an agent-started editor run
 * (lib/editor-agent-run.ts):
 *  - the hold is claimed for the run BEFORE it is reserved, at what it will
 *    hold; a job the run's quote does not cover is refused 409
 *    `run_part_refused` with nothing held;
 *  - once the hold stands it is bound to its claim; a binding that cannot be
 *    made refuses the request 503 with its hold released, whatever the lane
 *    (a lane that keeps its job keeps it), and the claim given back;
 *  - a reservation that fails, or a route admission that releases the hold,
 *    gives the claim back;
 *  - a request without a checked run never loads the binding, prices nothing
 *    more and writes exactly what it wrote before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  writes: [] as string[],
  claim: vi.fn(async (_run: unknown, _request: Record<string, unknown>): Promise<unknown> => ({ run: null, claimKey: "", credits: 110, part: "read", replayed: false })),
  bind: vi.fn(async (_handle: unknown, _hold: Record<string, unknown>) => {}),
  release: vi.fn(async (_handle: unknown) => {}),
  refund: vi.fn(async (_jobId: string) => 0),
  platformAnswer: null as unknown,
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
vi.mock("@/lib/credits-job-lifecycle.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/credits-job-lifecycle.js")>()),
  refundReservedCreditsForJob: h.refund,
}))
vi.mock("@/ee/billing/video-route-admission.js", () => ({ admitRoutedVideo: vi.fn(async () => null) }))
vi.mock("@/ee/billing/video-route-platform.js", () => ({ platformRouteMayAsk: () => h.platformAnswer !== null, admitPlatformRoute: vi.fn(async () => h.platformAnswer) }))
vi.mock("@/ee/billing/image-route-admission.js", () => ({
  imageRouteAdmissionMayAsk: () => false,
  admitRoutedImage: vi.fn(async () => null),
  platformImageRouteMayAsk: () => false,
  admitPlatformImageRoute: vi.fn(async () => null),
}))
vi.mock("@/ee/lib/editor-agent/run-job-binding.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/editor-agent/run-job-binding.js")>()),
  claimForAgentRun: h.claim,
  bindClaimedHold: h.bind,
  releaseAgentRunClaim: h.release,
}))

const { reserveCreditsForJobImpl } = await import("../credit-guard-impl.js")
const { CreditsService } = await import("../../billing/credits.js")
const { AGENT_RUN_MARK_FAILED_BODY, AgentRunMarkError } = await import("../../billing/agent-run-cap.js")
const { AgentRunPartRefused, RUN_PART_REFUSED } = await import("../editor-agent/run-job-binding.js")
const { checkEditorAgentRun, registerEditorAgentRunVerifier } = await import("../../../lib/editor-agent-run.js")
const { RouteCannotTakeRequestError } = await import("../../../lib/video-route-refusal.js")

const JOB = "99999999-9999-4999-8999-999999999999"
const LOG = "11111111-2222-4333-8444-555555555555"
const PRICE = "trim-video:2u"
const RUN = { sessionId: `eas_${"a".repeat(32)}`, runId: "run_11111111-2222-4333-8444-555555555555", appId: "app-1" }
const HANDLE = { run: RUN, claimKey: JOB, credits: 110, part: "picture", replayed: false }

function req(headers: Record<string, string> = {}): Record<string, unknown> {
  return { userId: "user-1", method: "POST", url: "/v1/trim-video", routeOptions: { url: "/v1/trim-video" }, headers: { origin: "https://app.nodaro.ai", ...headers }, body: {} }
}
function reply() {
  const r: Record<string, unknown> = { sent: false, headers: {} }
  r.status = (code: number) => { r.statusCode = code; return r }
  r.header = (name: string, value: string) => { (r.headers as Record<string, string>)[name] = value; return r }
  r.send = (body: unknown) => { r.sent = true; r.body = body; return r }
  return r
}

/** A request the run seam checked: the run kept for it, as the hook keeps it. */
async function checkedRequest() {
  registerEditorAgentRunVerifier(async () => RUN)
  const r = req({ "x-editor-run": `${RUN.sessionId}/${RUN.runId}` })
  await checkEditorAgentRun(r as never, reply() as never)
  return r
}

const reserve = vi.spyOn(CreditsService, "reserveCredits")
const priced = vi.spyOn(CreditsService, "reservationCredits")
const refundLog = vi.spyOn(CreditsService, "refundCredits")

beforeEach(() => {
  h.writes = []
  h.platformAnswer = null
  h.claim.mockReset()
  h.claim.mockResolvedValue(HANDLE)
  h.bind.mockReset()
  h.bind.mockResolvedValue(undefined)
  h.release.mockClear()
  h.refund.mockClear()
  reserve.mockReset()
  reserve.mockResolvedValue({ usageLogId: LOG, creditsReserved: 110, watermark: false } as never)
  priced.mockReset()
  priced.mockResolvedValue(110)
  refundLog.mockReset()
  refundLog.mockResolvedValue(undefined)
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => registerEditorAgentRunVerifier(null))

describe("the reservation of a job of an agent-started editor run", () => {
  it("claims the hold before it is reserved, at what it will hold, then binds it once it stands", async () => {
    const r = await checkedRequest()
    const reservation = await reserveCreditsForJobImpl(r as never, reply() as never, JOB, PRICE)
    expect(reservation).toMatchObject({ usageLogId: LOG, creditsReserved: 110 })
    expect(priced).toHaveBeenCalledWith(PRICE, undefined)
    expect(h.claim).toHaveBeenCalledWith(RUN, { route: "/v1/trim-video", userId: "user-1", credits: 110, claimKey: JOB, creditId: PRICE })
    expect(h.claim.mock.invocationCallOrder[0]!).toBeLessThan(reserve.mock.invocationCallOrder[0]!)
    expect(h.bind).toHaveBeenCalledWith(HANDLE, { usageLogId: LOG, creditsReserved: 110, jobId: JOB, sourceDetail: "app.nodaro.ai" })
    expect(h.release).not.toHaveBeenCalled()
  })

  it("claims a model call at its metered hold", async () => {
    vi.spyOn(CreditsService, "checkCredits").mockResolvedValue({ allowed: true, balance: 10_000 } as never)
    const r = await checkedRequest()
    await reserveCreditsForJobImpl(r as never, reply() as never, JOB, "llm-structured:claude-sonnet-5.5", { holdCredits: 42 })
    expect(priced).toHaveBeenCalledWith("llm-structured:claude-sonnet-5.5", 42)
  })

  it("refuses a job the run's quote does not cover, 409, with nothing held", async () => {
    h.claim.mockRejectedValue(new AgentRunPartRefused(RUN.runId, "part_spent"))
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(reserve).not.toHaveBeenCalled()
    expect(out.statusCode).toBe(409)
    expect(out.body).toMatchObject({ error: { code: RUN_PART_REFUSED, details: { runId: RUN.runId, reason: "part_spent" } } })
    // Refused before reserving: nothing of the job's is refunded.
    expect(refundLog).not.toHaveBeenCalled()
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.writes).toContain("delete:jobs")
  })

  it("refuses it in a lane that keeps its job too, keeping the job and holding nothing", async () => {
    h.claim.mockRejectedValue(new AgentRunPartRefused(RUN.runId, "not_in_plan"))
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE, { retainJobOnFailure: true })).toBeUndefined()
    expect(reserve).not.toHaveBeenCalled()
    expect(out.statusCode).toBe(409)
    expect(h.writes).not.toContain("delete:jobs")
  })

  for (const lane of [{}, { oncePerJob: true }, { retainJobOnFailure: true }] as const) {
    it(`refuses a hold that cannot be bound, releasing the hold THIS call made and giving the claim back, whatever the lane (${JSON.stringify(lane)})`, async () => {
      h.bind.mockRejectedValue(new AgentRunMarkError(LOG, "the write was not confirmed"))
      const r = await checkedRequest()
      const out = reply()
      expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE, lane)).toBeUndefined()
      expect(out.statusCode).toBe(503)
      expect(out.body).toEqual(AGENT_RUN_MARK_FAILED_BODY)
      expect(refundLog).toHaveBeenCalledWith(LOG)
      // Never every hold of the job: only this call's own.
      expect(h.refund).not.toHaveBeenCalled()
      expect(h.release).toHaveBeenCalledWith(HANDLE, LOG)
      expect(h.writes.includes("delete:jobs")).toBe(Object.keys(lane).length === 0)
    })
  }

  it("leaves a once-per-job hold an earlier call made, and its claim, as they are when its binding fails", async () => {
    reserve.mockResolvedValue({ usageLogId: LOG, creditsReserved: 110, watermark: false, replayed: true } as never)
    h.claim.mockResolvedValue({ ...HANDLE, replayed: true })
    h.bind.mockRejectedValue(new AgentRunMarkError(LOG, "boom"))
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE, { oncePerJob: true })).toBeUndefined()
    expect(out.statusCode).toBe(503)
    expect(refundLog).not.toHaveBeenCalled()
    expect(h.refund).not.toHaveBeenCalled()
    // The binding's own release keeps a replayed claim (run-job-binding.test.ts); the lane hands it no hold of its own.
    expect(h.release).toHaveBeenCalledWith({ ...HANDLE, replayed: true }, undefined)
    expect(h.writes).not.toContain("delete:jobs")
  })

  it("refuses when the claim cannot be made, 503, with nothing held", async () => {
    h.claim.mockRejectedValue(new AgentRunMarkError(JOB, "its run claim could not be made"))
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(reserve).not.toHaveBeenCalled()
    expect(out.statusCode).toBe(503)
  })

  it("gives the claim back when the reservation itself fails", async () => {
    reserve.mockRejectedValue(new Error("Insufficient credits"))
    const r = await checkedRequest()
    await reserveCreditsForJobImpl(r as never, reply() as never, JOB, PRICE)
    expect(h.release).toHaveBeenCalledWith(HANDLE, undefined)
    expect(h.bind).not.toHaveBeenCalled()
  })

  it("gives the claim back when a route admission releases the hold", async () => {
    h.platformAnswer = new RouteCannotTakeRequestError(PRICE, "unavailable", "platform-refused")
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(out.statusCode).toBe(503)
    expect(h.release).toHaveBeenCalledWith(HANDLE, LOG)
    expect(h.bind).not.toHaveBeenCalled()
  })

  it("never binds a request whose run was not checked: a header alone, or none — nothing more priced, read or written", async () => {
    const before = await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)
    const writesWithout = [...h.writes]
    h.writes = []
    // A label no verifier kept (none registered here) is a header only.
    const labelled = req({ "x-editor-run": `${RUN.sessionId}/${RUN.runId}` })
    await checkEditorAgentRun(labelled as never, reply() as never)
    const after = await reserveCreditsForJobImpl(labelled as never, reply() as never, JOB, PRICE)
    expect(h.claim).not.toHaveBeenCalled()
    expect(h.bind).not.toHaveBeenCalled()
    expect(priced).not.toHaveBeenCalled()
    expect(after).toEqual(before)
    expect(h.writes).toEqual(writesWithout)
  })
})
