/**
 * The content check's record (`lib/content-check-audit.ts`, migration 916): it
 * never throws, it names the install that wrote it, and it holds no text.
 * Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const insert = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn(() => ({ insert })))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from } }))

import { contentCheckInsert, recordContentCheck, type ContentCheckRow } from "../content-check-audit.js"
import { cleanContentCheckRecord } from "../content-check.js"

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
