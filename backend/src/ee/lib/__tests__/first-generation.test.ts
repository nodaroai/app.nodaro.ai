import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * `readFirstGenerationAt` — the one definition of an account's first
 * generation (its earliest completed job) behind `GET /v1/user/credits` →
 * `firstGenerationAt`. Pinned:
 *  - the query: the account's jobs, completed with a completion time, earliest first, one row;
 *  - the three answers: an ISO string (normalized to `…Z`), `null` (none yet),
 *    `undefined` (could not read — the route leaves the key out);
 *  - a found value is kept for the process (the polled read stops asking), a
 *    `null` is not (a first completion shows on the next read).
 */

const { calls, result } = vi.hoisted(() => ({
  calls: [] as Array<[string, unknown[]]>,
  result: { value: { data: [] as unknown, error: null as unknown } as unknown, throws: false },
}))

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["from", "select", "eq", "not", "order", "limit", "gt", "lte"]) {
    chain[m] = vi.fn((...args: unknown[]) => {
      calls.push([m, args])
      return chain
    })
  }
  // Awaiting the builder resolves the query, as PostgREST's does.
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
    if (result.throws) return Promise.reject(new Error("network down")).then(resolve, reject)
    return Promise.resolve(result.value).then(resolve, reject)
  }
  return { supabase: chain }
})

import { completedGenerations, readFirstGenerationAt, resetFirstGenerationMemo } from "../first-generation.js"

const USER = "00000000-0000-4000-8000-000000000001"

beforeEach(() => {
  calls.length = 0
  result.throws = false
  result.value = { data: [], error: null }
  resetFirstGenerationMemo()
})

describe("readFirstGenerationAt", () => {
  it("reads the account's earliest completed job, one row", async () => {
    result.value = { data: [{ completed_at: "2026-12-01T10:00:00+00:00" }], error: null }
    await readFirstGenerationAt(USER)
    expect(calls).toEqual([
      ["from", ["jobs"]],
      ["select", ["completed_at"]],
      ["eq", ["user_id", USER]],
      ["eq", ["status", "completed"]],
      ["not", ["completed_at", "is", null]],
      ["order", ["completed_at", { ascending: true }]],
      ["limit", [1]],
    ])
  })

  it("answers the completion time as ISO-8601 UTC with a Z", async () => {
    result.value = { data: [{ completed_at: "2026-12-01T10:00:00.5+00:00" }], error: null }
    expect(await readFirstGenerationAt(USER)).toBe("2026-12-01T10:00:00.500Z")
  })

  it("answers null when the account has no completed job", async () => {
    expect(await readFirstGenerationAt(USER)).toBeNull()
  })

  it("answers undefined (unknown) on a read error, never null", async () => {
    result.value = { data: null, error: { message: "timeout" } }
    expect(await readFirstGenerationAt(USER)).toBeUndefined()
  })

  it("answers undefined (unknown) when the read throws", async () => {
    result.throws = true
    expect(await readFirstGenerationAt(USER)).toBeUndefined()
  })

  it("answers undefined for a completion time it cannot parse", async () => {
    result.value = { data: [{ completed_at: "not a time" }], error: null }
    expect(await readFirstGenerationAt(USER)).toBeUndefined()
  })

  it("keeps a found value: the next read asks the database nothing", async () => {
    result.value = { data: [{ completed_at: "2026-12-01T10:00:00Z" }], error: null }
    expect(await readFirstGenerationAt(USER)).toBe("2026-12-01T10:00:00.000Z")
    calls.length = 0
    result.value = { data: [], error: null }
    expect(await readFirstGenerationAt(USER)).toBe("2026-12-01T10:00:00.000Z")
    expect(calls).toEqual([])
  })

  it("does not keep a null: the first completion shows on the next read", async () => {
    expect(await readFirstGenerationAt(USER)).toBeNull()
    result.value = { data: [{ completed_at: "2026-12-02T08:30:00Z" }], error: null }
    expect(await readFirstGenerationAt(USER)).toBe("2026-12-02T08:30:00.000Z")
  })
})

describe("completedGenerations", () => {
  it("is the completed-with-a-completion-time filter, in that order", () => {
    const q = { eq: vi.fn(), not: vi.fn() }
    q.eq.mockReturnValue(q)
    q.not.mockReturnValue(q)
    expect(completedGenerations(q)).toBe(q)
    expect(q.eq).toHaveBeenCalledWith("status", "completed")
    expect(q.not).toHaveBeenCalledWith("completed_at", "is", null)
  })
})
