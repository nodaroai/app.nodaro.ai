/**
 * `jobHasEnded`: a hint read once. A job in a final state answers true; any
 * other state, a missing row, a failed read and a read that does not answer
 * in time all answer false, and nothing is thrown.
 */
// @test-reads-none mocks the database client
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: m.read }) }) }) },
}))

import { JOB_ENDED_READ_TIMEOUT_MS, jobHasEnded } from "../job-ended.js"

beforeEach(() => vi.clearAllMocks())

describe("jobHasEnded", () => {
  it("a completed, failed or cancelled job has ended; a running one, or no row, has not", async () => {
    for (const status of ["completed", "failed", "cancelled"]) {
      m.read.mockResolvedValueOnce({ data: { status } })
      expect(await jobHasEnded("j")).toBe(true)
    }
    for (const data of [{ status: "processing" }, { status: "pending" }, null]) {
      m.read.mockResolvedValueOnce({ data })
      expect(await jobHasEnded("j")).toBe(false)
    }
  })

  it("a read that fails answers false and throws nothing", async () => {
    m.read.mockRejectedValueOnce(new Error("no database"))
    expect(await jobHasEnded("j")).toBe(false)
  })

  it("a read that does not answer in time is given up: false at the timeout, also when it fails later", async () => {
    expect(JOB_ENDED_READ_TIMEOUT_MS).toBe(3_000)
    let fail: (e: Error) => void = () => undefined
    m.read.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const started = Date.now()
    expect(await jobHasEnded("j", 60)).toBe(false)
    expect(Date.now() - started).toBeLessThan(2_000)
    fail(new Error("late"))
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
})
