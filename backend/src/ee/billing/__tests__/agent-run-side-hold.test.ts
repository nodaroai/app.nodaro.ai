// @test-units-by-name names no node type: it reserves LLM side holds for a job id
/**
 * A side hold a job of an agent-started editor run reserves beside its own
 * hold (its own hold carries the run's mark) counts against the run: claimed
 * under the job's own quoted part and the run's debit BEFORE it is reserved,
 * refused when the run's quote does not cover it (nothing reserved), and
 * marked once it stands, like the job's own hold. A job of no run reserves as
 * before, with no claim and no binding loaded.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const JOB = "11111111-1111-4111-8111-111111111111"
const USER = "44444444-4444-4444-8444-444444444444"
const LOG = "22222222-2222-4222-8222-222222222222"
const SIDE_LOG = "33333333-3333-4333-8333-333333333333"
const RUN = { sessionId: `eas_${"a".repeat(32)}`, runId: "run_11111111-2222-4333-8444-555555555555", appId: "app-1" }
const MARK = { agent_run: { session_id: RUN.sessionId, run_id: RUN.runId, app_id: RUN.appId } }

const h = vi.hoisted(() => {
  const rows = new Map<string, { data: unknown; error: unknown }>()
  const chain = (table: string) => {
    const obj: Record<string, unknown> = {}
    for (const m of ["select", "eq", "is", "in", "order", "limit", "update"]) obj[m] = vi.fn(() => obj)
    const answer = () => Promise.resolve(rows.get(table) ?? { data: null, error: null })
    obj.single = vi.fn(answer)
    obj.maybeSingle = vi.fn(answer)
    obj.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => answer().then(resolve, reject)
    return obj
  }
  return {
    rows,
    from: vi.fn((table: string) => chain(table)),
    rpc: vi.fn(async () => ({ data: null, error: null })),
    claim: vi.fn(async (_run: unknown, _request: Record<string, unknown>): Promise<unknown> => ({ run: null, claimKey: "s", credits: 12, part: "choose", replayed: false })),
    bind: vi.fn(async (_handle: unknown, _hold: Record<string, unknown>) => {}),
    release: vi.fn(async (_handle: unknown) => {}),
  }
})

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: h.from, rpc: h.rpc } }))
vi.mock("../llm-hold-for-calls.js", () => ({ llmHoldForCalls: vi.fn(async () => ({ chargeId: "generate-script:gemini-3.8-flash", holdCredits: 12 })) }))
vi.mock("../../lib/first-remake-offer.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/first-remake-offer.js")>()),
  firstRemakeCoverAvailable: vi.fn(async () => 0),
}))
vi.mock("../../lib/editor-agent/run-job-binding.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/editor-agent/run-job-binding.js")>()),
  claimForAgentRun: h.claim,
  bindClaimedHold: h.bind,
  releaseAgentRunClaim: h.release,
}))

const reserveCredits = vi.fn()
const checkCredits = vi.fn()
vi.mock("../credits.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../credits.js")>()
  return {
    ...actual,
    CreditsService: { ...actual.CreditsService, reserveCredits: (...a: unknown[]) => reserveCredits(...a), checkCredits: (...a: unknown[]) => checkCredits(...a) },
  }
})

const { reserveLlmSideHoldImpl } = await import("../llm-side-hold-impl.js")
const { AgentRunPartRefused } = await import("../../lib/editor-agent/run-job-binding.js")

const args = {
  jobId: JOB,
  userId: USER,
  key: "reading-1",
  feature: "generate-script",
  calls: [{ modelId: "gemini-3.8-flash", inputTokens: 1000, outputTokens: 1000 }],
} as unknown as Parameters<typeof reserveLlmSideHoldImpl>[0]

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  h.rows.clear()
  h.rows.set("jobs", { data: { usage_log_id: LOG }, error: null })
  h.rows.set("usage_logs", { data: { metadata: { status: "reserved", ...MARK } }, error: null })
  h.claim.mockResolvedValue({ run: RUN, claimKey: "s-x", credits: 12, part: "choose", replayed: false })
  h.bind.mockResolvedValue(undefined)
  checkCredits.mockResolvedValue({ allowed: true, balance: 10_000 })
  reserveCredits.mockResolvedValue({ usageLogId: SIDE_LOG, creditsReserved: 12, watermark: false, replayed: false })
})

describe("a side hold of a job of an agent-started run", () => {
  it("is claimed under its job's part before it is reserved, and bound once it stands", async () => {
    expect(await reserveLlmSideHoldImpl(args)).toMatchObject({ ok: true, usageLogId: SIDE_LOG, holdCredits: 12 })
    expect(h.claim).toHaveBeenCalledWith(RUN, {
      userId: USER,
      credits: 12,
      claimKey: expect.stringMatching(/^s-[0-9a-f]{48}$/),
      creditId: "generate-script:gemini-3.8-flash",
      besideKey: JOB,
    })
    expect(h.claim.mock.invocationCallOrder[0]!).toBeLessThan(reserveCredits.mock.invocationCallOrder[0]!)
    expect(h.bind).toHaveBeenCalledWith({ run: RUN, claimKey: "s-x", credits: 12, part: "choose", replayed: false }, { usageLogId: SIDE_LOG, creditsReserved: 12 })
  })

  it("is refused, with nothing reserved, when the run's quote does not cover it", async () => {
    h.claim.mockRejectedValue(new AgentRunPartRefused(RUN.runId, "part_spent"))
    expect(await reserveLlmSideHoldImpl(args)).toMatchObject({ ok: false, code: "run_part_refused" })
    expect(reserveCredits).not.toHaveBeenCalled()
  })

  it("is refused when it cannot be bound once reserved", async () => {
    h.bind.mockRejectedValue(new Error("boom"))
    expect(await reserveLlmSideHoldImpl(args)).toMatchObject({ ok: false, code: "reservation_failed" })
  })

  it("gives its claim back when the reservation fails", async () => {
    reserveCredits.mockRejectedValue(new Error("Insufficient credits"))
    expect(await reserveLlmSideHoldImpl(args)).toMatchObject({ ok: false })
    expect(h.release).toHaveBeenCalledTimes(1)
    expect(h.bind).not.toHaveBeenCalled()
  })

  it("a job of no run reserves as before: no claim, no binding", async () => {
    h.rows.set("usage_logs", { data: { metadata: { status: "reserved" } }, error: null })
    expect(await reserveLlmSideHoldImpl(args)).toMatchObject({ ok: true, usageLogId: SIDE_LOG })
    expect(h.claim).not.toHaveBeenCalled()
    expect(h.bind).not.toHaveBeenCalled()
  })
})
