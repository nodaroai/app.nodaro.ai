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
 *  - the hold is bound BEFORE any route may take the run; a route that then
 *    refuses it releases the hold and the claim is given back with it;
 *  - a reservation that fails gives the claim back, except on a lane that
 *    keeps its holds (a reply lost may leave one standing): there it is kept
 *    until its job's hold is known;
 *  - a run label that did not check out on a route no run part is started
 *    on, or a checked run named on such a route, is refused where the
 *    request would hold, before anything is held;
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
  parent: undefined as string | undefined,
  parentRun: vi.fn(async (_parentJobId: string, _userId: string): Promise<unknown> => null),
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
  parentAgentRunOf: h.parentRun,
}))
// A child job a worker starts (the plugin toolkit's request with a parent): the parent it names.
vi.mock("@/lib/job-submission-context.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/job-submission-context.js")>()),
  createsChildJob: () => h.parent !== undefined,
  jobSubmissionParentJobId: () => h.parent,
}))

const { reserveCreditsForJobImpl } = await import("../credit-guard-impl.js")
const { CreditsService } = await import("../../billing/credits.js")
const { AGENT_RUN_MARK_FAILED_BODY, AgentRunMarkError } = await import("../../billing/agent-run-cap.js")
const { AgentRunPartRefused, RUN_PART_REFUSED } = await import("../editor-agent/run-job-binding.js")
const { EditorAgentRunUnverifiable, checkEditorAgentRun, registerEditorAgentRunVerifier } = await import("../../../lib/editor-agent-run.js")
const { RouteCannotTakeRequestError } = await import("../../../lib/video-route-refusal.js")
const { config } = await import("../../../lib/config.js")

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
  h.parent = undefined
  h.parentRun.mockReset()
  h.parentRun.mockResolvedValue(null)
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

  it("binds the hold before a route may take the run, and gives the claim back with the hold a route that refuses releases", async () => {
    h.platformAnswer = new RouteCannotTakeRequestError(PRICE, "unavailable", "platform-refused")
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(out.statusCode).toBe(503)
    // Bound first: a binding that fails never leaves a route's decision behind for a job that will not run.
    expect(h.bind).toHaveBeenCalledWith(HANDLE, { usageLogId: LOG, creditsReserved: 110, jobId: JOB, sourceDetail: "app.nodaro.ai" })
    expect(h.release).toHaveBeenCalledWith(HANDLE, LOG)
  })

  it("asks no route to take a run whose hold could not be bound", async () => {
    const { admitPlatformRoute } = await import("@/ee/billing/video-route-platform.js")
    vi.mocked(admitPlatformRoute).mockClear()
    h.platformAnswer = new RouteCannotTakeRequestError(PRICE, "unavailable", "platform-refused")
    h.bind.mockRejectedValue(new AgentRunMarkError(LOG, "the write was not confirmed"))
    const r = await checkedRequest()
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(out.statusCode).toBe(503)
    expect(out.body).toEqual(AGENT_RUN_MARK_FAILED_BODY)
    expect(admitPlatformRoute).not.toHaveBeenCalled()
    expect(refundLog).toHaveBeenCalledWith(LOG)
  })

  for (const lane of [{ oncePerJob: true }, { retainJobOnFailure: true }] as const) {
    it(`keeps the claim when the reservation fails on a lane that keeps its holds (${JSON.stringify(lane)}): a hold whose reply was lost may stand`, async () => {
      reserve.mockRejectedValue(new Error("fetch failed"))
      const r = await checkedRequest()
      await reserveCreditsForJobImpl(r as never, reply() as never, JOB, PRICE, lane)
      // Given back only once its job's hold is known (editor-agent/run-job-binding.ts settleClaims).
      expect(h.release).not.toHaveBeenCalled()
      expect(h.bind).not.toHaveBeenCalled()
    })
  }

  it("refuses, where it would hold, a request whose run label did not check out on a route no run part is started on", async () => {
    registerEditorAgentRunVerifier(async () => ({ refused: "not_live", runId: RUN.runId, atOnce: false }))
    const r = { ...req({ "x-editor-run": `${RUN.sessionId}/${RUN.runId}` }), url: "/v1/generate-video", routeOptions: { url: "/v1/generate-video" } }
    const hook = reply()
    // The hook lets it on: a request that reserves nothing (a read, an upload) is never refused for its label.
    await checkEditorAgentRun(r as never, hook as never)
    expect(hook.sent).toBe(false)
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(out.statusCode).toBe(409)
    expect(out.body).toMatchObject({ error: { code: RUN_PART_REFUSED, details: { runId: RUN.runId, reason: "not_live" } } })
    expect(String((out.body as { error: { message: string } }).error.message)).toMatch(/is not going/)
    expect(h.claim).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
    expect(priced).not.toHaveBeenCalled()
    expect(h.writes).toContain("delete:jobs")
  })

  it("refuses, 503, where it would hold, a request whose run could not be checked on such a route", async () => {
    registerEditorAgentRunVerifier(async () => { throw new EditorAgentRunUnverifiable(new Error("down"), false) })
    const r = { ...req({ "x-editor-run": `${RUN.sessionId}/${RUN.runId}` }), url: "/v1/jobs/x", routeOptions: { url: "/v1/jobs/:id" } }
    const hook = reply()
    await checkEditorAgentRun(r as never, hook as never)
    expect(hook.sent).toBe(false)
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE, { retainJobOnFailure: true })).toBeUndefined()
    expect(out.statusCode).toBe(503)
    expect(reserve).not.toHaveBeenCalled()
    expect(h.writes).not.toContain("delete:jobs")
  })

  it("refuses a checked run's job on a route no part of a run is started on: not_a_run_route, nothing held", async () => {
    registerEditorAgentRunVerifier(async () => RUN)
    const r = { ...req({ "x-editor-run": `${RUN.sessionId}/${RUN.runId}` }), url: "/v1/generate-video", routeOptions: { url: "/v1/generate-video" } }
    await checkEditorAgentRun(r as never, reply() as never)
    const out = reply()
    expect(await reserveCreditsForJobImpl(r as never, out as never, JOB, PRICE)).toBeUndefined()
    expect(out.statusCode).toBe(409)
    expect(out.body).toMatchObject({ error: { code: RUN_PART_REFUSED, details: { runId: RUN.runId, reason: "not_a_run_route" } } })
    expect(h.claim).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
  })

  it("checks, where it would hold, a labelled request the hook never saw, as the hook would", async () => {
    const PART_ROUTE = { url: "/v1/trim-video", routeOptions: { url: "/v1/trim-video" } }
    const OTHER_ROUTE = { url: "/v1/generate-video", routeOptions: { url: "/v1/generate-video" } }
    const labelled = (route: typeof PART_ROUTE) => ({ ...req({ "x-editor-run": `${RUN.sessionId}/${RUN.runId}` }), ...route })

    registerEditorAgentRunVerifier(async () => ({ refused: "not_live", runId: RUN.runId, atOnce: true }))
    let out = reply()
    expect(await reserveCreditsForJobImpl(labelled(PART_ROUTE) as never, out as never, JOB, PRICE)).toBeUndefined()
    expect([out.statusCode, (out.body as { error: { details: { reason: string } } }).error.details.reason]).toEqual([409, "not_live"])

    registerEditorAgentRunVerifier(async () => RUN)
    out = reply()
    expect(await reserveCreditsForJobImpl(labelled(OTHER_ROUTE) as never, out as never, JOB, PRICE)).toBeUndefined()
    expect([out.statusCode, (out.body as { error: { details: { reason: string } } }).error.details.reason]).toEqual([409, "not_a_run_route"])
    expect(reserve).not.toHaveBeenCalled()

    // Checked out on a run part's route: claimed and bound as the hook's run is.
    expect(await reserveCreditsForJobImpl(labelled(PART_ROUTE) as never, reply() as never, JOB, PRICE)).toMatchObject({ usageLogId: LOG })
    expect(h.claim).toHaveBeenCalledWith(RUN, expect.objectContaining({ route: "/v1/trim-video", claimKey: JOB }))
    expect(h.bind).toHaveBeenCalled()

    // Dropped by the verifier (another sign-in, a label not in a run's shape): an ordinary job.
    h.claim.mockClear()
    registerEditorAgentRunVerifier(async () => null)
    expect(await reserveCreditsForJobImpl(labelled(PART_ROUTE) as never, reply() as never, JOB, PRICE)).toMatchObject({ usageLogId: LOG })
    expect(h.claim).not.toHaveBeenCalled()
  })

  it("where runs were turned off, refuses the person's job that names a run (runs_off), with nothing read and nothing held", async () => {
    const { verifyEditorAgentRun } = await import("../editor-agent/run-label.js")
    const featuresBefore = config.EDITOR_AGENT_FEATURES
    config.EDITOR_AGENT_FEATURES = []
    try {
      registerEditorAgentRunVerifier((r, label) => verifyEditorAgentRun(r, label))
      const label = { "x-editor-run": `${RUN.sessionId}/${RUN.runId}` }
      const reasonOf = (out: Record<string, unknown>) => (out.body as { error: { details: { reason: string } } }).error.details.reason
      // On a route a run's part is started on: answered before the route runs.
      const part = { ...req(label), authKind: "jwt" }
      const hook = reply()
      await checkEditorAgentRun(part as never, hook as never)
      expect([hook.statusCode, reasonOf(hook)]).toEqual([409, "runs_off"])
      // On any other: let on (it may reserve nothing), and refused where it would hold.
      const other = { ...req(label), authKind: "jwt", url: "/v1/generate-video", routeOptions: { url: "/v1/generate-video" } }
      const passed = reply()
      await checkEditorAgentRun(other as never, passed as never)
      expect(passed.sent).toBe(false)
      const out = reply()
      expect(await reserveCreditsForJobImpl(other as never, out as never, JOB, PRICE)).toBeUndefined()
      expect([out.statusCode, reasonOf(out)]).toEqual([409, "runs_off"])
      expect(String((out.body as { error: { message: string } }).error.message)).toMatch(/turned off/)
      expect(h.claim).not.toHaveBeenCalled()
      expect(reserve).not.toHaveBeenCalled()
      // Without the label nothing changes: an ordinary job.
      expect(await reserveCreditsForJobImpl({ ...req(), authKind: "jwt" } as never, reply() as never, JOB, PRICE)).toMatchObject({ usageLogId: LOG })
      expect(h.claim).not.toHaveBeenCalled()
    } finally {
      config.EDITOR_AGENT_FEATURES = featuresBefore
    }
  })

  describe("a child job a job of the run starts from its worker (a step on its own hold)", () => {
    const PARENT = "88888888-8888-4888-8888-888888888888"
    const featuresBefore = config.EDITOR_AGENT_FEATURES
    beforeEach(() => {
      config.EDITOR_AGENT_FEATURES = ["runs"]
    })
    afterEach(() => {
      config.EDITOR_AGENT_FEATURES = featuresBefore
    })

    it("is not looked into, nor the binding loaded, while runs are off", async () => {
      config.EDITOR_AGENT_FEATURES = []
      h.parent = PARENT
      expect(await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)).toMatchObject({ usageLogId: LOG })
      expect(h.parentRun).not.toHaveBeenCalled()
      expect(h.claim).not.toHaveBeenCalled()
    })

    it("is claimed under its parent's part, beside it, before it is held, and its hold bound to the run", async () => {
      h.parent = PARENT
      h.parentRun.mockResolvedValue(RUN)
      const reservation = await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)
      expect(reservation).toMatchObject({ usageLogId: LOG })
      expect(h.parentRun).toHaveBeenCalledWith(PARENT, "user-1")
      expect(h.claim).toHaveBeenCalledWith(RUN, { besideKey: PARENT, userId: "user-1", credits: 110, claimKey: JOB, creditId: PRICE })
      expect(h.claim.mock.invocationCallOrder[0]!).toBeLessThan(reserve.mock.invocationCallOrder[0]!)
      expect(h.bind).toHaveBeenCalledWith(HANDLE, { usageLogId: LOG, creditsReserved: 110, jobId: JOB, sourceDetail: "app.nodaro.ai" })
    })

    it("of a job that is no run's is an ordinary job", async () => {
      h.parent = PARENT
      expect(await reserveCreditsForJobImpl(req() as never, reply() as never, JOB, PRICE)).toMatchObject({ usageLogId: LOG })
      expect(h.claim).not.toHaveBeenCalled()
      expect(h.bind).not.toHaveBeenCalled()
    })

    it("is refused, with nothing held, when it does not fit what is left of its parent's part or of the run", async () => {
      h.parent = PARENT
      h.parentRun.mockResolvedValue(RUN)
      h.claim.mockRejectedValue(new AgentRunPartRefused(RUN.runId, "part_spent"))
      const out = reply()
      expect(await reserveCreditsForJobImpl(req() as never, out as never, JOB, PRICE)).toBeUndefined()
      expect(out.statusCode).toBe(409)
      expect(out.body).toMatchObject({ error: { code: RUN_PART_REFUSED, details: { runId: RUN.runId, reason: "part_spent" } } })
      expect(reserve).not.toHaveBeenCalled()
    })

    it("is refused 503, never started unbound, when its parent cannot be read", async () => {
      h.parent = PARENT
      h.parentRun.mockRejectedValue(new AgentRunMarkError(PARENT, "its parent job could not be read"))
      const out = reply()
      expect(await reserveCreditsForJobImpl(req() as never, out as never, JOB, PRICE)).toBeUndefined()
      expect(out.statusCode).toBe(503)
      expect(out.body).toEqual(AGENT_RUN_MARK_FAILED_BODY)
      expect(reserve).not.toHaveBeenCalled()
    })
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
    expect(h.parentRun).not.toHaveBeenCalled()
    expect(priced).not.toHaveBeenCalled()
    expect(after).toEqual(before)
    expect(h.writes).toEqual(writesWithout)
  })
})
