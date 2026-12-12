// @test-units-by-name names no node type: it settles usage logs through CreditsService.commitCredits
/**
 * A job of an agent-started editor run is never charged more than its hold
 * (agent-run-cap.ts): every settle that could charge above a hold sends at
 * most the hold for a hold the run's binding marked, and records what it
 * asked; a charge below the hold is released as always; an unmarked hold
 * settles exactly as before (the same RPC, the same arguments, no write). The
 * credit movement stays one RPC.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => {
  const state = {
    row: {} as Record<string, unknown>,
    updates: [] as Array<{ table: string; patch: Record<string, unknown> }>,
    updateError: null as { message: string } | null,
    updateRows: 1,
    readError: null as { message: string } | null,
  }
  const chain = (table: string) => {
    const obj: Record<string, unknown> = {}
    let updating = false
    for (const m of ["eq", "insert", "in", "limit"]) obj[m] = vi.fn(() => obj)
    obj.select = vi.fn(() => {
      if (updating) {
        return Promise.resolve({ data: state.updateError ? null : Array.from({ length: state.updateRows }, () => ({ id: "log" })), error: state.updateError })
      }
      return obj
    })
    obj.update = vi.fn((patch: Record<string, unknown>) => {
      updating = true
      state.updates.push({ table, patch })
      return obj
    })
    obj.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: state.updateError })
    obj.single = vi.fn(async () => ({ data: state.row, error: null }))
    obj.maybeSingle = vi.fn(async () => ({ data: state.readError ? null : state.row, error: state.readError }))
    return obj
  }
  return {
    state,
    from: vi.fn((table: string) => chain(table)),
    rpc: vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: null, error: null }) as { data: unknown; error: { message: string } | null }),
    report: vi.fn(async (..._a: unknown[]) => true),
  }
})

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: h.from, rpc: h.rpc } }))
vi.mock("../../../lib/app-reports.js", () => ({ insertAppReport: h.report }))

const { CreditsService } = await import("../credits.js")
const { AGENT_RUN_CAP_METADATA_KEY, AgentRunMarkError, markAgentRunReservation } = await import("../agent-run-cap.js")
const { AGENT_RUN_METADATA_KEY } = await import("../../../lib/editor-agent-run.js")

const LOG = "11111111-2222-4333-8444-555555555555"
const RUN = { sessionId: `eas_${"a".repeat(32)}`, runId: "run_11111111-2222-4333-8444-555555555555", appId: "app-1" }
const MARK = { [AGENT_RUN_METADATA_KEY]: { session_id: RUN.sessionId, run_id: RUN.runId, app_id: RUN.appId } }

const settleCalls = () => h.rpc.mock.calls.filter(([fn]) => /^commit_/.test(String(fn)))
const metadataWrites = () => h.state.updates.filter((u) => u.table === "usage_logs")
const receipt = (charged: number, collected = 0) => ({ data: { charged, collected_over_hold: collected, shortfall: 0, payer: "personal" }, error: null })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  h.state.row = { workspace_id: null, credits_used: 40, metadata: { status: "reserved", ...MARK }, on_behalf_of: null }
  h.state.updates = []
  h.state.updateError = null
  h.state.updateRows = 1
  h.state.readError = null
  h.rpc.mockImplementation(async () => ({ data: null, error: null }))
})

describe("the metered settle of a run's job", () => {
  it("sends the hold, not the actual above it, and records what it asked", async () => {
    h.rpc.mockResolvedValue(receipt(40))
    expect(await CreditsService.commitCredits(LOG, 95, { collectOverHold: true })).toEqual({ charged: 40, collectedOverHold: 0, shortfall: 0 })
    expect(settleCalls()).toEqual([["commit_credits_metered", { p_usage_log_id: LOG, p_actual_credits: 40 }]])
    const [record] = metadataWrites()
    expect(record!.patch.metadata).toMatchObject({ ...MARK, [AGENT_RUN_CAP_METADATA_KEY]: { asked: 95, hold: 40, charged: 40 } })
    expect(h.report).not.toHaveBeenCalled()
  })

  it("settles a charge below the hold as asked: the rest is released as always", async () => {
    h.rpc.mockResolvedValue(receipt(12))
    expect(await CreditsService.commitCredits(LOG, 12, { collectOverHold: true })).toEqual({ charged: 12, collectedOverHold: 0, shortfall: 0 })
    expect(settleCalls()).toEqual([["commit_credits_metered", { p_usage_log_id: LOG, p_actual_credits: 12 }]])
    expect(metadataWrites()).toEqual([])
  })

  it("settles a charge exactly at the hold as asked, with nothing to record", async () => {
    h.rpc.mockResolvedValue(receipt(40))
    await CreditsService.commitCredits(LOG, 40, { collectOverHold: true })
    expect(settleCalls()).toEqual([["commit_credits_metered", { p_usage_log_id: LOG, p_actual_credits: 40 }]])
    expect(metadataWrites()).toEqual([])
  })

  it("sends the hold through the routed settle too", async () => {
    h.rpc.mockResolvedValue(receipt(40))
    await CreditsService.commitCredits(LOG, 95, { collectOverHold: true, routedJobId: "job-1" })
    expect(settleCalls()).toEqual([["commit_video_route_credits", { p_job_id: "job-1", p_usage_log_id: LOG, p_actual_credits: 40 }]])
  })

  it("leaves a run's hold whose size cannot be read reserved: nothing is sent that could collect over it", async () => {
    h.state.row = { metadata: MARK }
    expect(await CreditsService.commitCredits(LOG, 95, { collectOverHold: true })).toBeUndefined()
    expect(settleCalls()).toEqual([])
  })

  it("a covered step still settles at 0, whatever else it carries", async () => {
    h.state.row = { credits_used: 0, metadata: { ...MARK, covered: { by: "pack-1", credits: 120 } } }
    expect(await CreditsService.commitCredits(LOG, 95, { collectOverHold: true })).toEqual({ charged: 0, collectedOverHold: 0, shortfall: 0 })
    expect(settleCalls()).toEqual([["commit_credits", { p_usage_log_id: LOG, p_actual_credits: 0 }]])
  })

  it("files an app report when the record cannot be written, and the charge stands", async () => {
    h.rpc.mockResolvedValue(receipt(40))
    h.state.updateError = { message: "boom" }
    expect(await CreditsService.commitCredits(LOG, 95, { collectOverHold: true })).toMatchObject({ charged: 40 })
    expect(h.report).toHaveBeenCalledTimes(1)
    expect(h.report.mock.calls[0]![0]).toMatchObject({ kind: "agent-run-over-hold-unrecorded", payload: { usageLogId: LOG, asked: 95, hold: 40, charged: 40 } })
  })
})

describe("an ordinary hold settles exactly as before", () => {
  for (const metadata of [{ status: "reserved" }, { [AGENT_RUN_METADATA_KEY]: { run_id: RUN.runId } }, { [AGENT_RUN_METADATA_KEY]: "run" }, {}]) {
    it(`metered, collecting the overrun (${JSON.stringify(metadata)})`, async () => {
      h.state.row = { credits_used: 40, metadata }
      h.rpc.mockResolvedValue(receipt(95, 55))
      expect(await CreditsService.commitCredits(LOG, 95, { collectOverHold: true })).toEqual({ charged: 95, collectedOverHold: 55, shortfall: 0 })
      expect(settleCalls()).toEqual([["commit_credits_metered", { p_usage_log_id: LOG, p_actual_credits: 95 }]])
      expect(metadataWrites()).toEqual([])
    })

    it(`plain, with or without an actual (${JSON.stringify(metadata)})`, async () => {
      h.state.row = { credits_used: 40, metadata }
      await CreditsService.commitCredits(LOG, 95)
      await CreditsService.commitCredits(LOG)
      expect(settleCalls()).toEqual([
        ["commit_credits", { p_usage_log_id: LOG, p_actual_credits: 95 }],
        ["commit_credits", { p_usage_log_id: LOG, p_actual_credits: undefined }],
      ])
      expect(metadataWrites()).toEqual([])
    })
  }
})

describe("the plain commit of a run's job", () => {
  it("is sent the hold when given an actual above it (a workspace budget or an allowance would pay the rest)", async () => {
    await CreditsService.commitCredits(LOG, 95)
    expect(settleCalls()).toEqual([["commit_credits", { p_usage_log_id: LOG, p_actual_credits: 40 }]])
    expect(metadataWrites()[0]!.patch.metadata).toMatchObject({ [AGENT_RUN_CAP_METADATA_KEY]: { asked: 95, hold: 40, charged: 40 } })
  })

  it("commits the hold, or a charge below it, as asked", async () => {
    await CreditsService.commitCredits(LOG)
    await CreditsService.commitCredits(LOG, 25)
    expect(settleCalls()).toEqual([
      ["commit_credits", { p_usage_log_id: LOG, p_actual_credits: undefined }],
      ["commit_credits", { p_usage_log_id: LOG, p_actual_credits: 25 }],
    ])
    expect(metadataWrites()).toEqual([])
  })
})

describe("marking a run's hold", () => {
  it("merges the mark into the hold's metadata, confirmed by the row written", async () => {
    h.state.row = { metadata: { status: "reserved", display_cost_usd: 0 } }
    await markAgentRunReservation(LOG, RUN)
    expect(metadataWrites()).toEqual([{ table: "usage_logs", patch: { metadata: { status: "reserved", display_cost_usd: 0, ...MARK } } }])
  })

  it("throws when the write cannot be confirmed, or the hold cannot be read", async () => {
    h.state.updateRows = 0
    await expect(markAgentRunReservation(LOG, RUN)).rejects.toBeInstanceOf(AgentRunMarkError)
    h.state.updateRows = 1
    h.state.updateError = { message: "boom" }
    await expect(markAgentRunReservation(LOG, RUN)).rejects.toBeInstanceOf(AgentRunMarkError)
    h.state.updateError = null
    h.state.readError = { message: "boom" }
    await expect(markAgentRunReservation(LOG, RUN)).rejects.toBeInstanceOf(AgentRunMarkError)
  })

  it("writes nothing for a reservation with no usage log of its own", async () => {
    await markAgentRunReservation("self-hosted-skip", RUN)
    await markAgentRunReservation("log-failed", RUN)
    expect(h.from).not.toHaveBeenCalled()
  })
})
