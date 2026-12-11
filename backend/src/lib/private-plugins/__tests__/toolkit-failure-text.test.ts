/**
 * A plugin's job reads (tk.jobs.readJob, readJobStrict, readJobsOwnedBy and
 * findJobByIdempotencyKey) read a failed job's failure text as a reader who is
 * not an admin: they hand rows to a caller (a plugin shows its owner what it
 * reads). A job whose request the content check answered with other texts
 * (or whose record cannot be read) reads with the neutral sentence
 * (lib/provider-words-readers.ts `jobsFailureTextFor`); with the database's
 * mark unset nothing asks the record and the job's own sentence is read, as
 * before. The record's reader and the mark are stubbed; the read point runs
 * for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { QueryResult, RecordedQuery } from "../../__tests__/fake-supabase-query.js"

const OWNER = "00000000-0000-4000-8000-0000000000a1"
const JOB = "00000000-0000-4000-8000-0000000000b1"
const OTHER = "00000000-0000-4000-8000-0000000000b2"
const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"

const db = vi.hoisted(() => ({
  log: [] as RecordedQuery[],
  respond: null as null | ((q: RecordedQuery) => QueryResult),
}))

vi.mock("@/lib/supabase.js", async () => {
  const { makeFakeFrom: make } = await import("../../__tests__/fake-supabase-query.js")
  return { supabase: { from: make(db.log, (q) => db.respond!(q)) } }
})

// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts).
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("@/lib/content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("@/lib/content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

import { buildToolkit } from "../toolkit.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../provider-words.js"

const failedRow = (id: string) => ({ id, status: "failed", user_id: OWNER, output_data: null, error_message: SENTENCE, error_hint: null, job_type: "generate-video", input_data: {} })

beforeEach(() => {
  db.log.length = 0
  db.respond = (q) => (q.table === "jobs" ? { data: failedRow(JOB), error: null } : { data: null, error: null })
  check.marked = false
  check.unreadable = false
  check.unknown = false
  check.hang = false
  check.answered.clear()
  check.reads.length = 0
})

/** Each read's failure sentence for JOB. */
async function sentences(): Promise<Record<string, unknown>> {
  const tk = buildToolkit()
  const read = await tk.jobs.readJob(JOB)
  const strict = await tk.jobs.readJobStrict!(JOB)
  const replay = await tk.jobs.findJobByIdempotencyKey!(OWNER, "key-1")
  db.respond = (q) => (q.table === "jobs" ? { data: [failedRow(JOB), failedRow(OTHER)], error: null } : { data: null, error: null })
  const owned = await tk.jobs.readJobsOwnedBy!(OWNER, [JOB, OTHER])
  return {
    readJob: read?.error_message,
    readJobStrict: strict?.error_message,
    findJobByIdempotencyKey: replay?.error_message,
    readJobsOwnedBy: Object.fromEntries(owned.map((row) => [row.id, row.error_message])),
  }
}

describe("a plugin's job reads of a failed job whose request the content check answered with other texts", () => {
  it("each reads the neutral sentence for that job (and the other job's own), one read of the record per read", async () => {
    check.marked = true
    check.answered.add(JOB)
    expect(await sentences()).toEqual({
      readJob: ANSWERED_REQUEST_FAILURE_MESSAGE,
      readJobStrict: ANSWERED_REQUEST_FAILURE_MESSAGE,
      findJobByIdempotencyKey: ANSWERED_REQUEST_FAILURE_MESSAGE,
      readJobsOwnedBy: { [JOB]: ANSWERED_REQUEST_FAILURE_MESSAGE, [OTHER]: SENTENCE },
    })
    expect(check.reads).toEqual([[JOB], [JOB], [JOB], [JOB, OTHER]])
  })

  it("a process that never read the mark, with the record unreadable too: each reads the neutral sentence (these reads hand rows to a caller: the read rule)", async () => {
    check.unreadable = true
    check.unknown = true
    expect(await sentences()).toEqual({
      readJob: ANSWERED_REQUEST_FAILURE_MESSAGE,
      readJobStrict: ANSWERED_REQUEST_FAILURE_MESSAGE,
      findJobByIdempotencyKey: ANSWERED_REQUEST_FAILURE_MESSAGE,
      readJobsOwnedBy: { [JOB]: ANSWERED_REQUEST_FAILURE_MESSAGE, [OTHER]: ANSWERED_REQUEST_FAILURE_MESSAGE },
    })
  })

  it("the database's mark unset: each reads the job's own sentence, and nothing asks the record", async () => {
    check.answered.add(JOB)
    expect(await sentences()).toEqual({
      readJob: SENTENCE,
      readJobStrict: SENTENCE,
      findJobByIdempotencyKey: SENTENCE,
      readJobsOwnedBy: { [JOB]: SENTENCE, [OTHER]: SENTENCE },
    })
    expect(check.reads).toEqual([])
  })
})

describe("readJobsOwnedBy where the deployment hides its provider details (HIDE_PROVIDER_DETAILS)", () => {
  const storedRow = (id: string) => ({
    id,
    status: "failed",
    user_id: OWNER,
    output_data: { videoUrl: "https://cdn.example/v.mp4", unchanged: { message: "KIE refused the face." } },
    error_message: "KIE task failed: timeout",
    error_hint: null,
    job_type: "generate-video",
    input_data: {},
  })

  beforeEach(() => {
    db.respond = (q) => (q.table === "jobs" ? { data: [storedRow(JOB)], error: null } : { data: null, error: null })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("unset: the failure text and the output's notices as stored", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
    const [owned] = await buildToolkit().jobs.readJobsOwnedBy!(OWNER, [JOB])
    expect(owned).toStrictEqual({
      id: JOB,
      status: "failed",
      output_data: { videoUrl: "https://cdn.example/v.mp4", unchanged: { message: "KIE refused the face." } },
      error_message: "KIE task failed: timeout",
      error_hint: null,
    })
  })

  it("hidden: neither names the provider; the status and the result are as stored", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const [owned] = await buildToolkit().jobs.readJobsOwnedBy!(OWNER, [JOB])
    expect(owned).toStrictEqual({
      id: JOB,
      status: "failed",
      output_data: { videoUrl: "https://cdn.example/v.mp4", unchanged: { message: "The provider refused the face." } },
      error_message: "The provider task failed: timeout",
      error_hint: null,
    })
  })

  it("hidden: every key of the result is where it was stored, a task under a provider's name and a long video's checkpoint included", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const stored = { videoUrl: "https://cdn.example/v.mp4", providerTaskId: "t-1", kieTaskId: "t-1", fallbackUsed: true, pro: { pricing: { reserveBase: 40 }, segments: [{ status: "done", taskId: "t-1" }] } }
    db.respond = (q) => (q.table === "jobs" ? { data: [{ ...storedRow(JOB), status: "completed", error_message: null, output_data: stored }], error: null } : { data: null, error: null })
    const [owned] = await buildToolkit().jobs.readJobsOwnedBy!(OWNER, [JOB])
    expect(owned!.output_data).toStrictEqual(stored)
  })
})
