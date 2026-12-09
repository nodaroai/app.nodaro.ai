/**
 * The texts a rewritten request sent (`lib/content-check-sent-texts.ts`,
 * migration 933, decided 2026-12-09): bounded before they are stored, written
 * under the check's record for this environment only, never a throw, and a
 * table the database does not have yet is nothing stored or read.
 * Every fixture is invented.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  inserted: [] as Array<{ table: string; row: Record<string, unknown> }>,
  insertError: null as { message: string; code?: string } | null,
  insertThrows: false,
  reads: [] as Array<{ table: string; columns: string; filters: Array<[string, string]>; order: string; limit: number }>,
  readData: [] as unknown[] | null,
  readError: null as { message: string; code?: string } | null,
}))

vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        if (db.insertThrows) throw new TypeError("socket closed")
        db.inserted.push({ table, row })
        return { error: db.insertError }
      },
      select: (columns: string) => {
        const read = { table, columns, filters: [] as Array<[string, string]>, order: "", limit: 0 }
        const chain = {
          eq: (column: string, value: string) => {
            read.filters.push([column, value])
            return chain
          },
          order: (column: string) => {
            read.order = column
            return chain
          },
          limit: async (n: number) => {
            read.limit = n
            db.reads.push(read)
            return { data: db.readData, error: db.readError }
          },
        }
        return chain
      },
    }),
  },
}))

import { boundedText, readSentTexts, SENT_TEXT_MAX_UNITS, SENT_TEXTS_MAX, sentTextsOf, storeSentTexts } from "../content-check-sent-texts.js"
import type { ContentCheckItem } from "../content-check.js"

const JOB = "00000000-0000-4000-8000-0000000000a1"
const CHECK = "00000000-0000-4000-8000-0000000000c1"

beforeEach(() => {
  db.inserted = []
  db.insertError = null
  db.insertThrows = false
  db.reads = []
  db.readData = []
  db.readError = null
  vi.restoreAllMocks()
})

describe("what is kept of a text", () => {
  it("a text within the bound is kept whole", () => {
    expect(boundedText("a calm lake")).toEqual({ text: "a calm lake", cut: false })
    const full = "x".repeat(SENT_TEXT_MAX_UNITS)
    expect(boundedText(full)).toEqual({ text: full, cut: false })
  })

  it("a longer one is cut to the bound, and says so", () => {
    const out = boundedText("y".repeat(SENT_TEXT_MAX_UNITS + 10))
    expect(out.cut).toBe(true)
    expect(out.text.length).toBe(SENT_TEXT_MAX_UNITS)
    expect(SENT_TEXT_MAX_UNITS).toBe(20_000)
  })

  it("never cuts inside a surrogate pair (a lone half is refused by the database)", () => {
    // 4 units: "ab" then one character of two units; a bound of 3 falls inside it.
    const out = boundedText("ab\u{1F98A}c", 3)
    expect(out).toEqual({ text: "ab", cut: true })
    expect(boundedText("ab\u{1F98A}c", 4)).toEqual({ text: "ab\u{1F98A}", cut: true })
  })

  it("takes NUL out (the database refuses one) before it measures", () => {
    expect(boundedText("a\u0000b")).toEqual({ text: "ab", cut: false })
    expect(boundedText("\u0000".repeat(5) + "abc", 3)).toEqual({ text: "abc", cut: false })
  })

  it("makes a lone surrogate U+FFFD (the database refuses one, and would drop the row), and keeps a whole pair", () => {
    expect(boundedText("a\uD83Db")).toEqual({ text: "a�b", cut: false })
    expect(boundedText("a\uDE0Ab")).toEqual({ text: "a�b", cut: false })
    expect(boundedText("end\uD83D")).toEqual({ text: "end�", cut: false })
    expect(boundedText("\uDE0A\uD83D")).toEqual({ text: "��", cut: false })
    expect(boundedText("a\u{1F98A}b")).toEqual({ text: "a\u{1F98A}b", cut: false })
    // Every text kept is well formed (what the database takes): URI encoding throws on a lone surrogate.
    for (const raw of ["x\uD800", "\uDC00y", "\uD800𐀀", "p\u0000\uDBFFq"]) {
      expect(() => encodeURIComponent(raw), JSON.stringify(raw)).toThrow(URIError)
      const { text } = boundedText(raw)
      expect(() => encodeURIComponent(text), JSON.stringify(raw)).not.toThrow()
    }
  })

  it("a text that would be refused is stored, made well formed (the row is kept)", async () => {
    const items: ContentCheckItem[] = [{ kind: "text", role: "prompt", text: "a calm lake" }]
    const texts = sentTextsOf(items, ["a calm \uD83D lake"])
    expect(texts).toEqual([{ role: "prompt", text: "a calm � lake", replaced: true, cut: false }])
    await expect(storeSentTexts({ checkId: CHECK, jobId: JOB, texts })).resolves.toBe(true)
    expect(db.inserted.at(-1)?.row).toMatchObject({ texts: [{ text: "a calm � lake" }] })
  })
})

describe("the texts a request sent", () => {
  const items: ContentCheckItem[] = [
    { kind: "text", role: "prompt", text: "first text" },
    { kind: "image", role: "frame", url: "https://example.test/a.png" },
    { kind: "text", role: "negative_prompt", text: "second text" },
  ]

  it("each text item's role and the text that went out, in order, marking the ones the check changed", () => {
    expect(sentTextsOf(items, ["other text", "second text"])).toEqual([
      { role: "prompt", text: "other text", replaced: true, cut: false },
      { role: "negative_prompt", text: "second text", replaced: false, cut: false },
    ])
  })

  it("never more than the bound, each text bounded", () => {
    const many: ContentCheckItem[] = Array.from({ length: SENT_TEXTS_MAX + 3 }, (_, i) => ({ kind: "text", role: `field_${i}`, text: `text ${i}` }))
    const sent = many.map((_, i) => (i === 0 ? "z".repeat(SENT_TEXT_MAX_UNITS + 1) : `text ${i}`))
    const out = sentTextsOf(many, sent)
    expect(out).toHaveLength(SENT_TEXTS_MAX)
    expect(SENT_TEXTS_MAX).toBe(8)
    expect(out[0]).toMatchObject({ replaced: true, cut: true })
    expect(out[0]!.text.length).toBe(SENT_TEXT_MAX_UNITS)
  })
})

describe("storing them", () => {
  const texts = [{ role: "prompt", text: "other text", replaced: true, cut: false }]

  it("writes one row under the check's record, for this environment", async () => {
    expect(await storeSentTexts({ checkId: CHECK, jobId: JOB, texts })).toBe(true)
    expect(db.inserted).toEqual([{ table: "content_check_sent_texts", row: { check_id: CHECK, job_id: JOB, runtime_env: "env-a", texts } }])
  })

  it("writes nothing without a record of the check, or a job to show them on (logged)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await storeSentTexts({ checkId: null, jobId: JOB, texts })).toBe(false)
    expect(await storeSentTexts({ checkId: CHECK, jobId: null, texts })).toBe(false)
    expect(await storeSentTexts({ checkId: CHECK, jobId: "not-a-job", texts })).toBe(false)
    expect(await storeSentTexts({ checkId: CHECK, jobId: JOB, texts: [] })).toBe(false)
    expect(db.inserted).toEqual([])
    expect(log).toHaveBeenCalledTimes(3)
  })

  it("a failed write never throws, and its log names the job and the code, never the database's words", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    db.insertError = { message: "row (other text) violates a check", code: "23514" }
    expect(await storeSentTexts({ checkId: CHECK, jobId: JOB, texts })).toBe(false)
    db.insertError = null
    db.insertThrows = true
    expect(await storeSentTexts({ checkId: CHECK, jobId: JOB, texts })).toBe(false)
    const lines = log.mock.calls.map((c) => String(c[0]))
    expect(lines[0]).toContain(JOB)
    expect(lines[0]).toContain("23514")
    expect(lines.join("\n")).not.toContain("other text")
  })

  it("a database without the table yet stores nothing, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    db.insertError = { message: "relation does not exist", code: "42P01" }
    expect(await storeSentTexts({ checkId: CHECK, jobId: JOB, texts })).toBe(false)
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe("reading them for the admin job page", () => {
  it("this environment's rows of the job, oldest first, each text read tolerantly", async () => {
    db.readData = [
      { check_id: CHECK, created_at: "2026-12-09T10:00:00Z", texts: [{ role: "prompt", text: "other text", replaced: true, cut: false }, { text: 7 }, "x"] },
      { check_id: "00000000-0000-4000-8000-0000000000c2", created_at: "2026-12-09T10:01:00Z", texts: "not a list" },
      { created_at: "2026-12-09T10:02:00Z", texts: [{ text: "no check" }] },
    ]
    expect(await readSentTexts(JOB)).toEqual([
      { checkId: CHECK, createdAt: "2026-12-09T10:00:00Z", texts: [{ role: "prompt", text: "other text", replaced: true, cut: false }] },
    ])
    expect(db.reads).toEqual([
      { table: "content_check_sent_texts", columns: "check_id, created_at, texts", filters: [["job_id", JOB], ["runtime_env", "env-a"]], order: "created_at", limit: 50 },
    ])
  })

  it("a database without the table yet has none; any other error is thrown", async () => {
    db.readError = { message: "relation does not exist", code: "42P01" }
    expect(await readSentTexts(JOB)).toEqual([])
    db.readError = { message: "connection reset", code: "08006" }
    await expect(readSentTexts(JOB)).rejects.toThrow("Could not read the texts sent")
  })
})
