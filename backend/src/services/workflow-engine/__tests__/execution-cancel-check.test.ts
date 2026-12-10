// @test-reads-none a mocked database; reads no repo file
/**
 * What a step whose adopted send died does next (decided 2026-12-09), by the
 * run's own status — every status `workflow_executions` can hold (migration
 * 182's check: pending, running, completed, failed, cancelled, timed_out,
 * stopping, discarded):
 *  - nobody stopped it (`running`, or `pending` after a claim write that
 *    failed): the step runs again;
 *  - a user stopped it (`stopping`, `cancelled`, `discarded`): nothing new
 *    starts — the Stop's ending;
 *  - the run already ended (`completed`, `failed`, `timed_out`, written by a
 *    sweep onto a live run): nothing new starts, and the end is not a Stop;
 *  - its status cannot be read, after one retry: nothing new starts either
 *    (`unknown`) — the step fails plainly, its dead send already refunded.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  status: "running" as string | null,
  error: null as { message: string } | null,
  /** Reads that fail before the status answers: a database error, or a throw. */
  failFirst: 0,
  throws: false,
  reads: 0,
}))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            h.reads++
            if (h.reads <= h.failFirst) {
              if (h.throws) throw new Error("socket hang up")
              return { data: null, error: { message: "connection reset" } }
            }
            return { data: h.status === null ? null : { status: h.status }, error: h.error }
          },
        }),
      }),
    }),
  },
}))

const { afterDeadSend } = await import("../execution-cancel-check.js")
import type { OrchestratorContext } from "../types.js"

const ctx = (over: Partial<OrchestratorContext> = {}) => ({ executionId: "exec-1", cancelled: false, ...over }) as OrchestratorContext

beforeEach(() => {
  h.status = "running"
  h.error = null
  h.failFirst = 0
  h.throws = false
  h.reads = 0
})

describe("afterDeadSend", () => {
  it.each([
    ["running", "run-again"],
    ["pending", "run-again"],
    ["stopping", "stopped"],
    ["cancelled", "stopped"],
    ["discarded", "stopped"],
    ["completed", "ended"],
    ["failed", "ended"],
    ["timed_out", "ended"],
  ])("a run whose status is %s: %s", async (status, next) => {
    h.status = status
    expect(await afterDeadSend(ctx())).toBe(next)
  })

  it("a cancel this attempt already saw, or a Stop after current finishing adopted jobs: stopped, without asking", async () => {
    h.status = "running"
    expect(await afterDeadSend(ctx({ cancelled: true }))).toBe("stopped")
    expect(await afterDeadSend(ctx({ finishingAdoptedOnly: true }))).toBe("stopped")
  })

  it("a read that fails once is tried again, and the second answer decides", async () => {
    h.failFirst = 1
    expect(await afterDeadSend(ctx())).toBe("run-again")
    expect(h.reads).toBe(2)
    h.reads = 0
    h.throws = true
    h.status = "stopping"
    expect(await afterDeadSend(ctx())).toBe("stopped")
    expect(h.reads).toBe(2)
  })

  it("a status still not read after the retry, or one it does not know, starts nothing new: unknown", async () => {
    h.error = { message: "connection reset" }
    expect(await afterDeadSend(ctx())).toBe("unknown")
    expect(h.reads).toBe(2)
    h.error = null
    h.status = null
    expect(await afterDeadSend(ctx())).toBe("unknown")
    h.status = "something-new"
    expect(await afterDeadSend(ctx())).toBe("unknown")
    h.reads = 0
    h.failFirst = 2
    h.throws = true
    h.status = "running"
    expect(await afterDeadSend(ctx())).toBe("unknown")
    expect(h.reads).toBe(2)
  })
})
