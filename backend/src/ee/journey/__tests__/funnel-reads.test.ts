import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { FastifyBaseLogger } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("@/ee/analytics/facts/refresh.js", () => ({ readInternalAccounts: async () => [] }))

import { sinceOnce, __clearFunnelCache } from "../funnel-reads.js"

/**
 * The "from when" side reads (visitsSince, the journey steps, the marks' first
 * days): read once every ten minutes, a failure said once and tried again after
 * a minute, and requests that come while a read is out share it.
 */
function logger() {
  const warn = vi.fn()
  return { warn, log: { warn } as unknown as FastifyBaseLogger }
}

describe("sinceOnce", () => {
  beforeEach(() => {
    __clearFunnelCache()
    vi.useFakeTimers({ now: Date.parse("2026-12-02T10:00:00Z") })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("warns once for a failed read, answers null until the retry, then reads again", async () => {
    const { warn, log } = logger()
    const read = vi.fn().mockRejectedValue(new Error("statement timeout"))
    expect(await sinceOnce("visits", log, "reading the first visit failed", read)).toBeNull()
    expect(await sinceOnce("visits", log, "reading the first visit failed", read)).toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith({ err: "statement timeout" }, "reading the first visit failed")

    vi.advanceTimersByTime(60_000)
    read.mockResolvedValueOnce("2026-11-29T08:00:00.000Z")
    expect(await sinceOnce("visits", log, "reading the first visit failed", read)).toBe("2026-11-29T08:00:00.000Z")
    expect(read).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it("keeps a good answer for ten minutes", async () => {
    const { log } = logger()
    const read = vi.fn().mockResolvedValue("2026-11-29T08:00:00.000Z")
    await sinceOnce("visits", log, "x", read)
    vi.advanceTimersByTime(10 * 60_000 - 1)
    await sinceOnce("visits", log, "x", read)
    expect(read).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    await sinceOnce("visits", log, "x", read)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("shares a read that is still out: one read, one warning", async () => {
    const { warn, log } = logger()
    let fail: (err: Error) => void = () => {}
    const read = vi.fn(() => new Promise<string | null>((_, reject) => (fail = reject)))
    const answers = Promise.all([sinceOnce("visits", log, "x", read), sinceOnce("visits", log, "x", read), sinceOnce("visits", log, "x", read)])
    fail(new Error("down"))
    expect(await answers).toEqual([null, null, null])
    expect(read).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it("keeps each read apart by its name", async () => {
    const { log } = logger()
    const a = vi.fn().mockResolvedValue("a")
    const b = vi.fn().mockResolvedValue("b")
    expect(await Promise.all([sinceOnce("visits", log, "x", a), sinceOnce("account-steps", log, "x", b)])).toEqual(["a", "b"])
  })
})
