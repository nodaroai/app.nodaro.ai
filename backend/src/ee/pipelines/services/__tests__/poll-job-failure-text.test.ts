/**
 * A pipeline stage keeps its job's failure where the pipeline's owner reads
 * it (`pollJobUntilComplete`'s error becomes the stage's): a failed job whose
 * request the content check answered with other texts (or whose record cannot
 * be read) leaves the neutral sentence, decided as a reader who is not an
 * admin reads it (lib/provider-words-readers.ts `jobFailureTextFor`). With the
 * database's mark unset nothing asks the record and the job's own sentence is
 * kept, as before. The record's reader and the mark are stubbed; the read
 * point runs for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts).
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../../../../lib/content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("../../../../lib/content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../../../lib/content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

import { pollJobUntilComplete } from "../_poll.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../../../lib/provider-words.js"

const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"

function failedJobClient() {
  const maybeSingle = vi.fn().mockResolvedValue({ data: { status: "failed", output_data: null, error_message: SENTENCE, credits_actual: null }, error: null })
  return { from: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle }) }) }) }
}

async function stageError(): Promise<string> {
  const err = await pollJobUntilComplete(failedJobClient() as never, "job-1", { pollIntervalMs: 1, timeoutMs: 60_000 }).catch((e: unknown) => e)
  return (err as Error).message
}

beforeEach(() => {
  check.marked = false
  check.unreadable = false
  check.unknown = false
  check.hang = false
  check.answered.clear()
  check.reads.length = 0
})

describe("pollJobUntilComplete — a failed job whose request the content check answered with other texts", () => {
  it("the stage's error carries the neutral sentence, decided with one read of the record", async () => {
    check.marked = true
    check.answered.add("job-1")
    expect(await stageError()).toBe(`Job failed: ${ANSWERED_REQUEST_FAILURE_MESSAGE}`)
    expect(check.reads).toEqual([["job-1"]])
  })

  it("a job the check never answered: the stage's error carries its own sentence", async () => {
    check.marked = true
    expect(await stageError()).toBe(`Job failed: ${SENTENCE}`)
  })

  it("the database's mark unset: its own sentence, and nothing asks the record", async () => {
    check.answered.add("job-1")
    expect(await stageError()).toBe(`Job failed: ${SENTENCE}`)
    expect(check.reads).toEqual([])
  })
})
