import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({ fromMock: vi.fn() }))

vi.mock("../supabase.js", () => ({ supabase: { from: mocks.fromMock } }))

import { computeFingerprint, findJobByIdempotencyKey, findStartedJob, keyedJobOf } from "../dedup-fingerprint.js"

/** The jobs table: it applies every `.eq` it is given, and has no other filter (a lookup that adds one fails). */
function table(rows: Array<Record<string, unknown>>) {
  const filters: Array<[string, unknown]> = []
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => (filters.push([col, v]), q),
    limit: () => q,
    maybeSingle: async () => ({ data: rows.find((r) => filters.every(([c, v]) => r[c] === v)) ?? null, error: null }),
  }
  mocks.fromMock.mockImplementationOnce((() => q) as never)
  return filters
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("computeFingerprint", () => {
  it("is deterministic for identical inputs", () => {
    const a = computeFingerprint("/v1/x", { foo: "bar", n: 1 })
    const b = computeFingerprint("/v1/x", { foo: "bar", n: 1 })
    expect(a).toBe(b)
  })

  it("is order-invariant for object keys (stable stringification)", () => {
    const a = computeFingerprint("/v1/x", { foo: "bar", n: 1 })
    const b = computeFingerprint("/v1/x", { n: 1, foo: "bar" })
    expect(a).toBe(b)
  })

  it("recursively sorts nested object keys", () => {
    const a = computeFingerprint("/v1/x", { outer: { a: 1, b: 2 } })
    const b = computeFingerprint("/v1/x", { outer: { b: 2, a: 1 } })
    expect(a).toBe(b)
  })

  it("differs for different routeKeys (even with same body)", () => {
    const a = computeFingerprint("/v1/generate-image", { p: "cat" })
    const b = computeFingerprint("/v1/image-to-video", { p: "cat" })
    expect(a).not.toBe(b)
  })

  it("differs for different bodies", () => {
    const a = computeFingerprint("/v1/x", { p: "cat" })
    const b = computeFingerprint("/v1/x", { p: "dog" })
    expect(a).not.toBe(b)
  })

  it("preserves array order (different orders → different hashes)", () => {
    const a = computeFingerprint("/v1/x", { refs: ["url1", "url2"] })
    const b = computeFingerprint("/v1/x", { refs: ["url2", "url1"] })
    expect(a).not.toBe(b)
  })

  it("produces a 64-char hex digest (SHA-256)", () => {
    const fp = computeFingerprint("/v1/x", { p: "cat" })
    expect(fp).toMatch(/^[a-f0-9]{64}$/)
  })

  it("handles undefined fields in body", () => {
    // JSON.stringify drops undefined; our stable stringifier maps to null.
    // Either way, identical bodies must collide.
    const a = computeFingerprint("/v1/x", { p: "cat", optional: undefined })
    const b = computeFingerprint("/v1/x", { p: "cat", optional: undefined })
    expect(a).toBe(b)
  })
})

describe("findStartedJob", () => {
  const started = { id: "job-1", user_id: "user-1", idempotency_key: "key-123456", input_data: { prompt: "a cat" } }

  it("null when the caller started nothing under the key", async () => {
    table([])
    expect(await findStartedJob("user-1", "key-123456")).toBeNull()
  })

  it("the caller's job under the key, with the input a replay is answered from", async () => {
    table([started])
    expect(await findStartedJob("user-1", "key-123456")).toMatchObject({ id: "job-1", input_data: { prompt: "a cat" } })
  })

  it("only the caller's own, and only that key's", async () => {
    table([started])
    expect(await findStartedJob("user-2", "key-123456")).toBeNull()
    table([started])
    expect(await findStartedJob("user-1", "key-654321")).toBeNull()
  })

  it("whatever its age and state: a repeat a day later is answered with it too", async () => {
    const filters = table([{ ...started, status: "failed", created_at: new Date(Date.now() - 86_400_000).toISOString() }])
    expect(await findStartedJob("user-1", "key-123456")).toMatchObject({ id: "job-1" })
    // The key alone finds it: no filter on when the job was made or how it stands.
    expect(filters.map(([col]) => col)).toEqual(["user_id", "idempotency_key"])
  })

  it("null when the read fails (best effort: the insert's unique key still answers the repeat)", async () => {
    mocks.fromMock.mockImplementationOnce(() => {
      throw new Error("DB down")
    })
    expect(await findStartedJob("user-1", "key-123456")).toBeNull()
  })
})

describe("findJobByIdempotencyKey", () => {
  const rows = [{ id: "job-other", user_id: "u1", idempotency_key: "key-123456", provider: "kie" }]

  it("finds the caller's job under the key, at any age", async () => {
    table(rows)
    expect(await findJobByIdempotencyKey("u1", "key-123456")).toMatchObject({ id: "job-other" })
  })

  it("with a provider, a job of another provider under the same key does not answer", async () => {
    const filters = table(rows)
    expect(await findJobByIdempotencyKey("u1", "key-123456", { provider: "use-case" })).toBeNull()
    expect(filters).toContainEqual(["provider", "use-case"])
    table([...rows, { id: "job-w", user_id: "u1", idempotency_key: "key-123456", provider: "use-case" }])
    expect(await findJobByIdempotencyKey("u1", "key-123456", { provider: "use-case" })).toMatchObject({ id: "job-w" })
  })

  it("names the job's kind and run type: the type its input records, else its job_type", async () => {
    const w = { user_id: "u1", idempotency_key: "key-123456", provider: "use-case" }
    table([{ ...w, id: "job-a", job_type: "tighten-episode", run_type: "episode-chapters" }])
    expect(await findJobByIdempotencyKey("u1", "key-123456")).toEqual({ id: "job-a", provider: "use-case", jobType: "episode-chapters" })
    table([{ ...w, id: "job-b", job_type: "tighten-episode", run_type: null }])
    expect(await findJobByIdempotencyKey("u1", "key-123456")).toEqual({ id: "job-b", provider: "use-case", jobType: "tighten-episode" })
    table([{ ...w, id: "job-c" }])
    expect(await findJobByIdempotencyKey("u1", "key-123456")).toEqual({ id: "job-c", provider: "use-case", jobType: null })
  })

  it("reads a row the insert found under a key the same way (another kind of job: its provider, no run type)", () => {
    expect(keyedJobOf({ id: "job-img", provider: "kie", job_type: "generate-image", run_type: null })).toEqual({ id: "job-img", provider: "kie", jobType: "generate-image" })
    expect(keyedJobOf({ id: "job-x" })).toEqual({ id: "job-x", provider: null, jobType: null })
  })
})
