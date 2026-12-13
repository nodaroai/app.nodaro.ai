/**
 * The content check's record (`lib/content-check-audit.ts`, migration 916): it
 * never throws, it names the install that wrote it, and it holds no text.
 * Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const insert = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn(() => ({ insert })))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from } }))

import { REPLACED_TEXT_READ_CHUNK, REPLACED_TEXT_READ_TIMEOUT_MS, contentCheckInsert, jobsWithRequestTextReplaced, readDecidingItems, recordContentCheck, type ContentCheckRow } from "../content-check-audit.js"
import { cleanContentCheckRecord, decidingItemOf } from "../content-check.js"

const JOB = "00000000-0000-4000-8000-000000000001"
const USER = "00000000-0000-4000-8000-000000000002"
const row: ContentCheckRow = {
  jobId: JOB,
  userId: USER,
  hook: "request",
  supplier: "replicate",
  model: "model-a",
  jobType: "type-b",
  mode: "record",
  decision: "would_block",
  severe: false,
  textReplaced: null,
  checkError: null,
  latencyMs: 123.4,
  record: cleanContentCheckRecord({ level: "level-a", categories: ["c1"], itemsChecked: 2 }),
  decidingItem: null,
}

const answers = (result: { data: unknown; error: unknown } | Error) =>
  insert.mockReturnValue({
    select: () => ({ single: () => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result)) }),
  })

const savedEnv = process.env.RUNTIME_ENV
beforeEach(() => {
  insert.mockReset()
  from.mockClear()
  process.env.RUNTIME_ENV = "example-env"
})
afterEach(() => {
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
  vi.restoreAllMocks()
})

describe("the row", () => {
  it("maps every field to its column and names the install", () => {
    expect(contentCheckInsert(row, "example-env")).toEqual({
      runtime_env: "example-env",
      job_id: JOB,
      user_id: USER,
      hook: "request",
      supplier: "replicate",
      model: "model-a",
      job_type: "type-b",
      mode: "record",
      decision: "would_block",
      severe: false,
      text_replaced: null,
      check_error: null,
      latency_ms: 123,
      level: "level-a",
      checker_verdict: null,
      categories: ["c1"],
      signals: null,
      items_checked: 2,
      worst_item: null,
      worst_item_kind: null,
      worst_item_role: null,
      checker_version: null,
      provider_credits: null,
      skip_reason: null,
    })
  })

  it("an id that is not one the table can hold is null; a long name is cut; latency is held in range", () => {
    const out = contentCheckInsert({ ...row, jobId: "not-a-uuid", userId: null, model: "m".repeat(300), latencyMs: -5, record: null }, "example-env")
    expect(out).toMatchObject({ job_id: null, user_id: null, latency_ms: 0, level: null, categories: null })
    expect((out.model as string).length).toBe(200)
    expect(contentCheckInsert({ ...row, model: "a\u0000b" }, "example-env").model).toBe("ab")
    expect(contentCheckInsert({ ...row, model: "\u0000" }, "example-env").model).toBeNull()
  })

  it("the checker's signals reach their column as the cleaner kept them", () => {
    const record = cleanContentCheckRecord({ signals: { s1: 0.5, s2: "w", "Bad Key": 1 } })
    expect(contentCheckInsert({ ...row, record }, "example-env").signals).toEqual({ s1: 0.5, s2: "w" })
  })

  it("holds no text of the request", () => {
    const columns = Object.keys(contentCheckInsert(row, "example-env"))
    expect(columns.filter((c) => /text|prompt|url/.test(c) && c !== "text_replaced")).toEqual([])
  })

  it("names what the deciding item was: its kind and the field it came from, never its value (migration 950)", () => {
    const record = cleanContentCheckRecord({ level: "level-a", worstItem: 1 })
    const out = contentCheckInsert({ ...row, record, decidingItem: { kind: "image", role: "field_a" } }, "example-env")
    expect(out).toMatchObject({ worst_item: 1, worst_item_kind: "image", worst_item_role: "field_a" })
    // A field with no key is kept as none, and so is anything that is not a key (the column's CHECK would refuse the whole record): never cut to fit.
    expect(contentCheckInsert({ ...row, record, decidingItem: { kind: "text", role: null } }, "example-env")).toMatchObject({ worst_item_kind: "text", worst_item_role: null })
    for (const role of ["f".repeat(65), "https://files.example.test/a.png", "a field", ""]) {
      expect(contentCheckInsert({ ...row, record, decidingItem: { kind: "text", role } }, "example-env")).toMatchObject({ worst_item_kind: "text", worst_item_role: null })
    }
    expect(contentCheckInsert({ ...row, record, decidingItem: { kind: "image", role: "list_a[].field-b.0" } }, "example-env").worst_item_role).toBe("list_a[].field-b.0")
  })
})

describe("decidingItemOf (the item a record's worstItem points at)", () => {
  const items = [
    { kind: "text" as const, role: "field_a", text: "an invented text" },
    { kind: "image" as const, role: "list_b[].field_c", url: "https://files.example.test/a.png" },
    { kind: "video" as const, role: "a field with spaces", url: "https://files.example.test/b.mp4" },
  ]

  it("answers the item's kind and its field's key, and nothing of its value", () => {
    expect(decidingItemOf(items, 0)).toEqual({ kind: "text", role: "field_a" })
    expect(decidingItemOf(items, 1)).toEqual({ kind: "image", role: "list_b[].field_c" })
    expect(JSON.stringify([decidingItemOf(items, 0), decidingItemOf(items, 1)])).not.toMatch(/invented|example\.test/)
  })

  it("a field that is not a short key is kept as none", () => {
    expect(decidingItemOf(items, 2)).toEqual({ kind: "video", role: null })
    expect(decidingItemOf([{ kind: "text", role: "k".repeat(65), text: "t" }], 0)).toEqual({ kind: "text", role: null })
  })

  it("no item named, or one the request did not have: none", () => {
    for (const index of [null, undefined, -1, 3, 1.5, Number.NaN]) expect(decidingItemOf(items, index)).toBeNull()
    expect(decidingItemOf([], 0)).toBeNull()
  })
})

describe("recordContentCheck", () => {
  it("writes to content_checks, stamped with this install, and answers the id", async () => {
    answers({ data: { id: "row-1" }, error: null })
    expect(await recordContentCheck(row)).toBe("row-1")
    expect(from).toHaveBeenCalledWith("content_checks")
    expect(insert.mock.calls[0]![0]).toMatchObject({ runtime_env: "example-env", decision: "would_block" })
  })

  it("a refused write is logged at error level with the job and the hook, never the database's words, and answers null", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    answers({ data: null, error: { message: 'Failing row contains (a quoted value)', code: "23514" } })
    await expect(recordContentCheck(row)).resolves.toBeNull()
    const logged = error.mock.calls.flat().join(" ")
    expect(logged).toContain(`job ${row.jobId}`)
    expect(logged).toContain(`the ${row.hook} check`)
    expect(logged).toContain("23514")
    expect(logged).not.toContain("a quoted value")
    error.mockRestore()
  })

  it("a write that throws is logged at error level, never with its message, and answers null, never a throw", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    answers(new Error("connection lost to a quoted host"))
    await expect(recordContentCheck(row)).resolves.toBeNull()
    insert.mockImplementation(() => {
      throw new Error("client broke")
    })
    await expect(recordContentCheck(row)).resolves.toBeNull()
    expect(error).toHaveBeenCalledTimes(2)
    expect(error.mock.calls.flat().join(" ")).not.toMatch(/quoted host|client broke/)
    error.mockRestore()
  })
})

describe("recordContentCheck on a database without migration 950's columns", () => {
  const marked: ContentCheckRow = { ...row, record: cleanContentCheckRecord({ worstItem: 0 }), decidingItem: { kind: "text", role: "field_a" } }
  /** Each insert's answer in turn. */
  const answersInTurn = (...results: Array<{ data: unknown; error: unknown }>) => {
    for (const result of results) insert.mockReturnValueOnce({ select: () => ({ single: () => Promise.resolve(result) }) })
  }

  it.each(["PGRST204", "42703"])("a write refused for a missing column (%s) is written again without the two columns, and answers its id", async (code) => {
    answersInTurn({ data: null, error: { message: "no such column", code } }, { data: { id: "row-2" }, error: null })
    expect(await recordContentCheck(marked)).toBe("row-2")
    expect(insert).toHaveBeenCalledTimes(2)
    expect(insert.mock.calls[0]![0]).toMatchObject({ worst_item: 0, worst_item_kind: "text", worst_item_role: "field_a" })
    const second = insert.mock.calls[1]![0] as Record<string, unknown>
    expect(second).not.toHaveProperty("worst_item_kind")
    expect(second).not.toHaveProperty("worst_item_role")
    // Everything else of the record is kept, its position included.
    const { worst_item_kind: _kind, worst_item_role: _role, ...rest } = insert.mock.calls[0]![0] as Record<string, unknown>
    expect(second).toEqual(rest)
  })

  it("any other refusal is not written again", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    answersInTurn({ data: null, error: { message: "refused", code: "23514" } })
    await expect(recordContentCheck(marked)).resolves.toBeNull()
    expect(insert).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it("a second write that is refused too is logged once and answers null", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    answersInTurn({ data: null, error: { message: "no such column", code: "PGRST204" } }, { data: null, error: { message: "refused", code: "23514" } })
    await expect(recordContentCheck(marked)).resolves.toBeNull()
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

describe("readDecidingItems (what decided each of these checks)", () => {
  const A = "00000000-0000-4000-8000-0000000000a1"
  const B = "00000000-0000-4000-8000-0000000000a2"
  /** The table for one call: each of its reads answered in turn, with what it asked. */
  function reads(...results: Array<{ data: unknown; error: unknown }>) {
    const asked: Array<{ columns: string; ids: string[]; env: string }> = []
    const pending = [...results]
    from.mockReturnValueOnce({
      select: (columns: string) => ({ in: (_c: string, ids: string[]) => ({ eq: (_e: string, env: string) => (asked.push({ columns, ids, env }), Promise.resolve(pending.shift())) }) }),
    } as never)
    return asked
  }

  it("one read by id, this install's: each check whose record names an item, with what the item was", async () => {
    const asked = reads({
      data: [
        { id: A, worst_item: 3, worst_item_kind: "video", worst_item_role: "field_a" },
        { id: B, worst_item: null, worst_item_kind: null, worst_item_role: null },
        { id: 7, worst_item: 1 },
        null,
      ],
      error: null,
    })
    const items = await readDecidingItems([A, B, A, "not-an-id"])
    expect([...items]).toEqual([[A, { index: 3, kind: "video", role: "field_a" }]])
    expect(asked).toEqual([{ columns: "id, worst_item, worst_item_kind, worst_item_role", ids: [A, B], env: "example-env" }])
  })

  it("a place that is not a whole number from 0 is no item; a kind that is not one is none", async () => {
    reads({ data: [{ id: A, worst_item: -1 }, { id: B, worst_item: 2, worst_item_kind: "other", worst_item_role: "" }], error: null })
    expect([...(await readDecidingItems([A, B]))]).toEqual([[B, { index: 2, kind: null, role: null }]])
  })

  it("a database without the two columns answers places alone, from a second read", async () => {
    const asked = reads({ data: null, error: { message: "no such column", code: "42703" } }, { data: [{ id: A, worst_item: 0 }], error: null })
    expect([...(await readDecidingItems([A]))]).toEqual([[A, { index: 0, kind: null, role: null }]])
    expect(asked.map((a) => a.columns)).toEqual(["id, worst_item, worst_item_kind, worst_item_role", "id, worst_item"])
  })

  it("no id asks nothing; a database without the table holds none; any other error throws without the database's words", async () => {
    expect((await readDecidingItems([])).size).toBe(0)
    expect((await readDecidingItems(["not-an-id"])).size).toBe(0)
    expect(from).not.toHaveBeenCalled()
    reads({ data: null, error: { message: "no such table", code: "PGRST205" } })
    expect((await readDecidingItems([A])).size).toBe(0)
    reads({ data: null, error: { message: "a quoted value", code: "08006" } })
    await expect(readDecidingItems([A])).rejects.toThrow(/could not be read \(08006\)$/)
  })
})

describe("jobsWithRequestTextReplaced (a job whose request went with the check's texts)", () => {
  const OTHER = "00000000-0000-4000-8000-000000000003"
  /** One read's answer (or one that never comes): its filters, and the signal it was given. */
  function reads(result: { data: unknown; error: unknown } | Error | "never") {
    const read = { asked: [] as unknown[][], signal: undefined as AbortSignal | undefined }
    const chain = {
      select: (...a: unknown[]) => (read.asked.push(["select", ...a]), chain),
      in: (...a: unknown[]) => (read.asked.push(["in", ...a]), chain),
      eq: (...a: unknown[]) => (read.asked.push(["eq", ...a]), chain),
      abortSignal: (signal: AbortSignal) => {
        read.signal = signal
        if (result === "never") return new Promise(() => {})
        return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
      },
    }
    from.mockReturnValueOnce(chain as never)
    return read
  }

  it("one read of the request checks recorded with replaced texts, for every job at once, given an abort signal", async () => {
    const read = reads({ data: [{ job_id: JOB }], error: null })
    expect(await jobsWithRequestTextReplaced([JOB, OTHER, JOB])).toEqual(new Set([JOB]))
    expect(from).toHaveBeenCalledOnce()
    expect(from).toHaveBeenCalledWith("content_checks")
    expect(read.asked).toEqual([["select", "job_id"], ["in", "job_id", [JOB, OTHER]], ["eq", "hook", "request"], ["eq", "text_replaced", true]])
    expect(read.signal).toBeInstanceOf(AbortSignal)
  })

  it("a supplier named: only that supplier's checks", async () => {
    const read = reads({ data: [], error: null })
    expect(await jobsWithRequestTextReplaced([JOB], "alternate-route")).toEqual(new Set())
    expect(read.asked.at(-1)).toEqual(["eq", "supplier", "alternate-route"])
  })

  it(`more jobs than one read names: reads of at most ${REPLACED_TEXT_READ_CHUNK}, all answered together`, async () => {
    const ids = Array.from({ length: REPLACED_TEXT_READ_CHUNK * 2 + 3 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`)
    const parts = [reads({ data: [{ job_id: ids[0] }], error: null }), reads({ data: [], error: null }), reads({ data: [{ job_id: ids.at(-1) }], error: null })]
    expect(await jobsWithRequestTextReplaced(ids)).toEqual(new Set([ids[0], ids.at(-1)]))
    expect(parts.map((p) => (p.asked[1]![2] as string[]).length)).toEqual([REPLACED_TEXT_READ_CHUNK, REPLACED_TEXT_READ_CHUNK, 3])
    // One part that cannot be read: the whole answer is unknown.
    reads({ data: [], error: null })
    reads({ data: null, error: { message: "connection reset", code: "08006" } })
    reads({ data: [], error: null })
    expect(await jobsWithRequestTextReplaced(ids)).toBeNull()
  })

  it("no id that names a job: nothing read", async () => {
    expect(await jobsWithRequestTextReplaced([])).toEqual(new Set())
    expect(await jobsWithRequestTextReplaced(["not-a-job"])).toEqual(new Set())
    expect(from).not.toHaveBeenCalled()
  })

  it.each(["42P01", "PGRST205"])("a database without the table (%s) holds no record: none of them", async (code) => {
    reads({ data: null, error: { message: "relation does not exist", code } })
    expect(await jobsWithRequestTextReplaced([JOB])).toEqual(new Set())
  })

  it.each([
    ["a read that fails", { data: null, error: { message: "connection reset", code: "08006" } }],
    ["a read that fails with no code", { data: null, error: { message: "fetch failed" } }],
    ["a read that throws", new Error("socket hang up")],
  ] as const)("%s: unknown (null), never thrown", async (_label, result) => {
    reads(result as { data: unknown; error: unknown } | Error)
    expect(await jobsWithRequestTextReplaced([JOB])).toBeNull()
  })

  it("no answer in time: unknown (null), and the read is aborted at the limit", async () => {
    vi.useFakeTimers()
    try {
      const read = reads("never")
      const answer = jobsWithRequestTextReplaced([JOB])
      await vi.advanceTimersByTimeAsync(REPLACED_TEXT_READ_TIMEOUT_MS - 1)
      expect(read.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(read.signal?.aborted).toBe(true)
      expect(await answer).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
