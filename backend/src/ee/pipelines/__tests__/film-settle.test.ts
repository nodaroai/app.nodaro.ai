import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  film: {} as Record<string, unknown>,
  hold: {} as Record<string, unknown>,
  calls: [] as Array<{ role: string; cost_usd: number | null }>,
  callsError: null as { message: string } | null,
}))
const commitCredits = vi.hoisted(() => vi.fn())
const refundPipelineCredits = vi.hoisted(() => vi.fn())
vi.mock("../../billing/credits.js", () => ({ CreditsService: { commitCredits } }))
// One credit per cent: the arithmetic is this test's, never a price.
vi.mock("../../billing/credit-anomaly.js", () => ({ computeActualCredits: async (usd: number) => Math.round(usd * 100) }))
vi.mock("../credits.js", () => ({ refundPipelineCredits }))

import { settleFinishedFilm, settleFinishedFilms } from "../film-settle.js"

/** Filters are recorded, not applied: each table holds one film's rows. */
const filters: unknown[][] = []
function table(name: string) {
  let patch: Record<string, unknown> | null = null
  const answer = () => {
    if (patch) {
      Object.assign(db.film, patch)
      return { data: null, error: null }
    }
    if (name === "llm_calls") return { data: db.callsError ? null : db.calls, error: db.callsError }
    return { data: [{ id: "film" }], error: null }
  }
  const q: Record<string, unknown> = {
    update: (p: Record<string, unknown>) => ((patch = p), q),
    maybeSingle: async () => ({ data: { ...(name === "pipelines" ? db.film : db.hold) }, error: null }),
    then: (done: (v: unknown) => unknown) => Promise.resolve(answer()).then(done),
  }
  for (const m of ["select", "eq", "is", "or", "not", "order", "range", "limit"]) q[m] = (...a: unknown[]) => (filters.push([name, m, ...a]), q)
  return q
}
const supabase = { from: table } as never

beforeEach(() => {
  vi.clearAllMocks()
  filters.length = 0
  db.film = { user_id: "u", status: "completed", reservation_usage_log_id: "log" }
  db.hold = { status: "reserved", credits_used: 550 }
  db.calls = [{ role: "showrunner", cost_usd: 0.5 }, { role: "critic", cost_usd: 0.25 }]
  db.callsError = null
  commitCredits.mockImplementation(async () => void (db.hold.status = "committed"))
  refundPipelineCredits.mockImplementation(async () => void (db.hold.status = "refunded"))
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("a finished film's hold", () => {
  it("is charged for the planning it used, once", async () => {
    expect(await settleFinishedFilm(supabase, "film")).toBe(true)
    expect(commitCredits).toHaveBeenCalledExactlyOnceWith("log", 75)
    expect(db.film.reservation_usage_log_id).toBeNull()
    expect(await settleFinishedFilm(supabase, "film")).toBe(true)
    expect(commitCredits).toHaveBeenCalledTimes(1)
  })

  it("leaves out a scene helper, which pays its own price", async () => {
    db.calls.push({ role: "helper", cost_usd: 1 })
    await settleFinishedFilm(supabase, "film")
    expect(commitCredits).toHaveBeenCalledWith("log", 75)
  })

  it("never charges more than was held", async () => {
    db.calls = [{ role: "critic", cost_usd: 9 }]
    await settleFinishedFilm(supabase, "film")
    expect(commitCredits).toHaveBeenCalledWith("log", 550)
  })

  it("comes back whole when nothing was planned", async () => {
    db.calls = []
    expect(await settleFinishedFilm(supabase, "film")).toBe(true)
    expect(refundPipelineCredits).toHaveBeenCalledTimes(1)
    expect(commitCredits).not.toHaveBeenCalled()
  })

  it.each([
    ["the calls cannot be read", () => { db.callsError = { message: "down" } }],
    ["a call has no cost", () => { db.calls.push({ role: "critic", cost_usd: null }) }],
    ["the charge was refused", () => { commitCredits.mockImplementation(async () => undefined) }],
  ])("stays on the work list when %s", async (_why, arrange) => {
    arrange()
    expect(await settleFinishedFilm(supabase, "film")).toBe(false)
    expect(db.film.reservation_usage_log_id).toBe("log")
  })

  it("is not touched while the film is still being made", async () => {
    db.film.status = "running"
    expect(await settleFinishedFilm(supabase, "film")).toBe(false)
    expect(commitCredits).not.toHaveBeenCalled()
  })

  it("is settled later by the sweep, which asks only for finished films with a hold", async () => {
    expect(await settleFinishedFilms(supabase)).toBe(1)
    expect(filters).toContainEqual(["pipelines", "eq", "status", "completed"])
    expect(filters).toContainEqual(["pipelines", "not", "reservation_usage_log_id", "is", null])
  })
})
