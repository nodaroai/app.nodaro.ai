/**
 * The pre-call marker on `jobs.llm_billing` (`lib/llm-billing-ledger.ts`), over
 * tables that apply each write's own filters: from the moment a worker job's
 * metered billing opens until its first call, the mark is what lets a cancel
 * give the hold back at once. So it must land where nothing was billed, never
 * over what an earlier attempt billed, and never on a run that has ended.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryDb } from "../../test/memory-tables.js"

const h = vi.hoisted(() => ({ db: { tables: {} } as unknown as MemoryDb }))
vi.mock("../supabase.js", async () => {
  const { memorySupabase } = await import("../../test/memory-tables.js")
  return { supabase: { from: (table: string) => memorySupabase(h.db).from(table) } }
})

const { clearLlmPreCallMarker, writeLlmPreCallMarker } = await import("../llm-billing-ledger.js")

const CHARGE = "generate-script:claude-sonnet-5.5"
const MARK = { preCall: true, chargeId: CHARGE }
const row = () => h.db.tables.jobs![0]!
const given = (over: Record<string, unknown>) => {
  h.db = { tables: { jobs: [{ id: "j1", status: "processing", llm_billing: null, provider_call_started_at: null, ...over }] } }
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  given({})
})

describe("writeLlmPreCallMarker", () => {
  it.each([
    ["a run with nothing on its ledger", null],
    ["a run an earlier attempt had marked and never started", { preCall: true, chargeId: "older" }],
  ])("marks %s, and says so", async (_label, llm_billing) => {
    given({ llm_billing })
    expect(await writeLlmPreCallMarker("j1", CHARGE)).toBe(true)
    expect(row().llm_billing).toEqual(MARK)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it.each([
    ["what an earlier attempt billed", { llm_billing: { calls: 1, costUsd: 0.02 } }],
    ["a run that was cancelled", { status: "cancelled" }],
    ["a run that waits for a reviewer", { status: "pending_review" }],
  ])("leaves %s as it is, and says it wrote nothing", async (_label, over) => {
    given(over)
    const before = { ...row() }
    expect(await writeLlmPreCallMarker("j1", CHARGE)).toBe(false)
    expect(row()).toEqual(before)
  })

  it("is taken off again when the first call starts", async () => {
    await writeLlmPreCallMarker("j1", CHARGE)
    expect(await clearLlmPreCallMarker("j1")).toBe("started")
    expect(row()).toMatchObject({ llm_billing: null, provider_call_started_at: expect.any(String) })
  })
})
