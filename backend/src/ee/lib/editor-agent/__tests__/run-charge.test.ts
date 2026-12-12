// What an agent's Edit with AI run really charged: the sum over the run's own jobs, of the session's own
// account only, read through the one loader of a job's charge; and the balance a quote is checked against.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  credits: true,
  query: [] as Array<[string, ...unknown[]]>,
  rows: [] as Array<Record<string, unknown>>,
  error: null as { message: string } | null,
  figures: new Map<string, { charged: number | null; settled: boolean }>(),
  loaded: [] as Array<{ rows: unknown[]; owners: unknown }>,
  check: vi.fn(),
  billing: vi.fn(),
  webBlock: false,
}))

vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), hasCredits: () => h.credits }))
vi.mock("@/lib/supabase.js", () => {
  const chain = {
    select: (...args: unknown[]) => (h.query.push(["select", ...args]), chain),
    eq: (...args: unknown[]) => (h.query.push(["eq", ...args]), chain),
    in: (...args: unknown[]) => (h.query.push(["in", ...args]), Promise.resolve({ data: h.error ? null : h.rows, error: h.error })),
  }
  return { supabase: { from: (table: string) => (h.query.push(["from", table]), chain) } }
})
vi.mock("@/lib/job-credit-status.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runCreditsFor: async (rows: unknown[], owners: unknown) => {
    h.loaded.push({ rows, owners })
    return h.figures
  },
}))
vi.mock("@/ee/billing/credits.js", () => ({ checkRunSetCredits: h.check }))
vi.mock("@/lib/billing-context.js", () => ({ requestBillingContext: h.billing }))
vi.mock("@/ee/lib/payg-surface-guard.js", () => ({ paygWebBlockEnabled: () => h.webBlock }))

const { quoteBalanceOf, runChargeOf } = await import("../run-charge.js")

const ME = "00000000-0000-4000-8000-000000000001"
const A = "00000000-0000-4000-8000-00000000000a"
const B = "00000000-0000-4000-8000-00000000000b"
const C = "00000000-0000-4000-8000-00000000000c"

beforeEach(() => {
  h.credits = true
  h.query = []
  h.rows = []
  h.error = null
  h.figures = new Map()
  h.loaded = []
  h.check.mockReset()
  h.billing.mockReset()
  h.webBlock = false
})

describe("what a run charged", () => {
  it("sums only the session user's jobs among the reported ids, each through the run loader", async () => {
    // B is another account's job: the read asks for the session's own only, so it is not among the rows.
    h.rows = [{ id: A, user_id: ME }, { id: C, user_id: ME }]
    h.figures = new Map([
      [A, { charged: 30, settled: true }],
      [C, { charged: 12, settled: true }],
    ])
    expect(await runChargeOf(ME, [A, B, C.toUpperCase(), A, "not-a-job"])).toEqual({ credits: 42, settled: true })
    expect(h.query).toEqual([
      ["from", "jobs"],
      ["select", "id, usage_log_id, credits, user_id, input_data"],
      ["eq", "user_id", ME],
      ["in", "id", [A, B, C]],
    ])
    expect(h.loaded).toEqual([{ rows: h.rows, owners: ME }])
  })

  it("a job whose hold is still open adds nothing yet and says the charge has not settled", async () => {
    h.rows = [{ id: A, user_id: ME }, { id: B, user_id: ME }]
    h.figures = new Map([
      [A, { charged: 30, settled: true }],
      [B, { charged: null, settled: false }],
    ])
    expect(await runChargeOf(ME, [A, B])).toEqual({ credits: 30, settled: false })
  })

  it("no job is no charge, read from nothing; a failed read, or a deployment without credits, says nothing", async () => {
    expect(await runChargeOf(ME, [])).toEqual({ credits: 0, settled: true })
    expect(h.query).toEqual([])
    h.error = { message: "down" }
    expect(await runChargeOf(ME, [A])).toBeNull()
    h.credits = false
    h.error = null
    expect(await runChargeOf(ME, [A])).toBeNull()
  })

  it("at most the most job ids a record names are read", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`)
    await runChargeOf(ME, ids)
    expect((h.query.find(([verb]) => verb === "in")![2] as string[]).length).toBe(200)
  })
})

describe("the balance a quote is checked against", () => {
  it("is read on the surface the run's jobs are charged on: the person's browser session, under its payer", async () => {
    h.webBlock = true
    h.billing.mockResolvedValue({ payer: "personal", userId: ME })
    h.check.mockResolvedValue({ sufficient: false, required: 60, available: 40 })
    expect(await quoteBalanceOf(ME, 60)).toEqual({ available: 40, sufficient: false })
    expect(h.billing).toHaveBeenCalledWith({ userId: ME, isAppRun: false, internal: false })
    expect(h.check).toHaveBeenCalledWith(ME, 60, { billingContext: { payer: "personal", userId: ME }, webFreeMode: true })
  })

  it("says nothing when it cannot be told, or without credits", async () => {
    h.billing.mockRejectedValue(new Error("down"))
    expect(await quoteBalanceOf(ME, 60)).toEqual({ available: null, sufficient: null })
    h.credits = false
    expect(await quoteBalanceOf(ME, 60)).toEqual({ available: null, sufficient: null })
  })
})
