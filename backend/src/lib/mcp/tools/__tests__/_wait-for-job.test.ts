import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const maybeSingle = vi.fn()
  return {
    maybeSingle,
    select: vi.fn((_columns: string) => ({ eq: vi.fn(() => ({ maybeSingle })) })),
    queueInfoFor: vi.fn(async (_rows: Array<{ id: string; queuedAt: string | null }>) => new Map<string, unknown>()),
  }
})

vi.mock("../../../supabase.js", () => ({
  supabase: { from: vi.fn(() => ({ select: mocks.select })) },
}))

vi.mock("../../../concurrency-lanes/queue-info.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../concurrency-lanes/queue-info.js")>()),
  queueInfoFor: mocks.queueInfoFor,
}))

// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts):
// unset, and no job answered, unless a test says so; the read point itself runs for real.
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../../../content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("../../../content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../../content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

import { waitForJob } from "../_wait-for-job.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../../provider-words.js"
import type { ErrorHint } from "../../../safety-block.js"
import type { PluginJobErrorHint, PluginWaitForJobResult } from "../../../private-plugins/types.js"

describe("waitForJob", () => {
  beforeEach(() => {
    mocks.maybeSingle.mockReset()
    check.marked = false
    check.unreadable = false
    check.unknown = false
    check.hang = false
    check.answered.clear()
    check.reads.length = 0
  })

  describe("a failed job whose request the content check answered with other texts", () => {
    const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"
    const failed = () => mocks.maybeSingle.mockResolvedValue({ data: { status: "failed", output_data: null, job_type: "generate-image", error_message: SENTENCE }, error: null })

    it("is answered with the neutral sentence (every caller reads as one who is not an admin), in one read of the record", async () => {
      check.marked = true
      check.answered.add("job-1")
      failed()
      expect((await waitForJob({ jobId: "job-1", timeoutMs: 100 })).error).toBe(ANSWERED_REQUEST_FAILURE_MESSAGE)
      expect(check.reads).toEqual([["job-1"]])
    })

    it("a job the check never answered keeps its own sentence", async () => {
      check.marked = true
      failed()
      expect((await waitForJob({ jobId: "job-1", timeoutMs: 100 })).error).toBe(SENTENCE)
    })

    it("the database's mark unset: its own sentence, and nothing asks the record", async () => {
      check.answered.add("job-1")
      failed()
      expect((await waitForJob({ jobId: "job-1", timeoutMs: 100 })).error).toBe(SENTENCE)
      expect(check.reads).toEqual([])
    })

    it("a process that never read the mark, with the record unreadable too: the neutral sentence (a read withholds)", async () => {
      check.unreadable = true
      check.unknown = true
      failed()
      expect((await waitForJob({ jobId: "job-1", timeoutMs: 100 })).error).toBe(ANSWERED_REQUEST_FAILURE_MESSAGE)
    })

    it("an abort while the record is asked ends the wait at once, as an abort does anywhere in it", async () => {
      check.marked = true
      check.hang = true
      failed()
      const controller = new AbortController()
      const waiting = waitForJob({ jobId: "job-1", timeoutMs: 100, signal: controller.signal })
      await vi.waitFor(() => expect(check.reads).toEqual([["job-1"]]))
      controller.abort()
      expect(await waiting).toMatchObject({ status: "aborted", error: "Wait for job job-1 was aborted", jobType: null })
    })
  })

  it("redacts private Recast remux bases from terminal output data", async () => {
    const outputData = {
      videoUrl: "https://public.example/final.mp4",
      pro: {
        unscoredUrl: "https://private.example/base.mp4?token=secret",
        audio: { revision: "audio-v2" },
      },
    }
    mocks.maybeSingle.mockResolvedValue({
      data: {
        status: "completed",
        output_data: outputData,
        job_type: "generate-video-pro",
        error_message: null,
      },
      error: null,
    })

    const result = await waitForJob({ jobId: "job-1", timeoutMs: 100 })

    expect(result.outputUrl).toBe("https://public.example/final.mp4")
    expect(result.outputData).toEqual({
      videoUrl: "https://public.example/final.mp4",
      pro: { audio: { revision: "audio-v2" } },
    })
    expect(outputData.pro.unscoredUrl).toContain("private.example")
  })

  it("hands back a Read Collection job's text, derived from the records its route stores (an older row keeps its own)", async () => {
    const records = [{ id: "r1", title: "First", text: "Body", url: "https://a.test/1", createdAt: "2026-10-06T09:00:00.000Z" }]
    mocks.maybeSingle.mockResolvedValue({
      data: { status: "completed", output_data: { json: records, count: 1, collectionName: "News", textFormat: "headlines" }, job_type: "collection-read", error_message: null },
      error: null,
    })
    const result = await waitForJob({ jobId: "job-c", timeoutMs: 100 })
    expect(result.outputData).toMatchObject({ text: "- First · 2026-10-06 · https://a.test/1", generatedText: "- First · 2026-10-06 · https://a.test/1" })

    mocks.maybeSingle.mockResolvedValue({
      data: { status: "completed", output_data: { json: records, text: "as stored", generatedText: "as stored" }, job_type: "collection-read", error_message: null },
      error: null,
    })
    expect((await waitForJob({ jobId: "job-d", timeoutMs: 100 })).outputData).toMatchObject({ text: "as stored", generatedText: "as stored" })
  })

  // Its callers run on what it returns (a plugin matches a refusal in a child's error, the director
  // keeps it as its own job's failure), so the setting never changes it: the reader's view is applied
  // where a waited job is served (the wait_for_job tool), never here.
  describe("the stored words whatever HIDE_PROVIDER_DETAILS says", () => {
    /** A finished job's output: its result, and the sentences it carries for its reader. */
    const stored = () => ({
      videoUrl: "https://public.example/final.mp4",
      generatedText: "KIE and Replicate are companies.",
      providerTaskId: "task-123",
      error: { code: "part_failed", message: "KIE returned 500 on the third part" },
      partial: { deliveredSec: 48.25, sourceSec: 120, parts: { delivered: 2, planned: 5 }, reason: "part_failed", message: "Replicate stopped: we remade the first 0:48 of 2:00." },
      unchanged: { message: "fal refused the face." },
    })
    const finished = (output: Record<string, unknown>) =>
      mocks.maybeSingle.mockResolvedValue({ data: { status: "completed", output_data: output, job_type: "cast-swap", error_message: null }, error: null })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it.each(["", "false", "true"])("HIDE_PROVIDER_DETAILS=%j: the output as the row holds it", async (value) => {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
      const output = stored()
      finished(output)
      const result = await waitForJob({ jobId: "job-1", timeoutMs: 100 })
      expect(result.outputData).toStrictEqual(stored())
      expect(result.outputUrl).toBe("https://public.example/final.mp4")
      expect(output).toStrictEqual(stored())
    })

    /** A failed job: the sentence it ended with, and a failure hint whose reason is a sentence too. */
    const hint = () => ({ kind: "policy-block", class: "policy", retried: false, reason: "Replicate refused this request." })
    const failedRow = (errorHint: Record<string, unknown>, errorMessage = "KIE returned 500: the request failed") =>
      mocks.maybeSingle.mockResolvedValue({ data: { status: "failed", output_data: null, job_type: "image-to-video", error_message: errorMessage, error_hint: errorHint }, error: null })

    it.each(["", "0", "true"])("HIDE_PROVIDER_DETAILS=%j: a failed job's sentence and hint as the row holds them, the hint the very object", async (value) => {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
      const storedHint = hint()
      failedRow(storedHint)
      const result = await waitForJob({ jobId: "job-f", timeoutMs: 100 })
      expect(result.status).toBe("failed")
      expect(result.error).toBe("KIE returned 500: the request failed")
      expect(result.errorHint).toBe(storedHint)
    })

    it("hidden: a refusal sentence a plugin matches on reaches it as the provider wrote it", async () => {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
      const refusal = "KIE: one of your pictures as possibly copyrighted"
      failedRow({ kind: "input-image-refused", class: "policy", retried: false }, refusal)
      const result = await waitForJob({ jobId: "job-r", timeoutMs: 100 })
      expect(result.error).toBe(refusal)
    })
  })

  it("returns a terminal job's error_hint as errorHint", async () => {
    const hint = { kind: "safety-block", class: "safety", retried: false }
    mocks.maybeSingle.mockResolvedValue({
      data: { status: "failed", output_data: null, job_type: "image-to-video", error_message: "Blocked.", error_hint: hint },
      error: null,
    })

    const result = await waitForJob({ jobId: "job-f", timeoutMs: 100 })

    expect(result.status).toBe("failed")
    expect(result.error).toBe("Blocked.")
    expect(result.errorHint).toEqual(hint)
  })

  it("a terminal job without a hint reads errorHint null", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { status: "completed", output_data: { videoUrl: "https://r2/v.mp4" }, job_type: "image-to-video", error_message: null },
      error: null,
    })

    expect((await waitForJob({ jobId: "job-c", timeoutMs: 100 })).errorHint).toBeNull()
  })

  /**
   * A held job (spec 2026-09-03-job-policy-hook-design §6.4) is neither
   * terminal nor a timeout: it is parked on a human, for an unbounded time.
   * Polling to the deadline and answering `"timeout"` is a LIE that makes an
   * MCP client re-run a request already sitting in a review queue — and the
   * duplicate would be held too.
   */
  it("returns pending_review at once instead of burning the deadline and reporting a timeout", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        status: "pending_review",
        // `output_data` is NULL on a held row by contract (D6) — the assertion
        // below pins that nothing is invented from it either.
        output_data: null,
        job_type: "image-generate",
        error_message: null,
      },
      error: null,
    })

    const started = Date.now()
    const result = await waitForJob({ jobId: "job-held", timeoutMs: 120_000 })
    const elapsed = Date.now() - started

    expect(result.status).toBe("pending_review")
    expect(result.outputUrl).toBeNull()
    expect(result.outputData).toBeNull()
    // Not a failure, so nothing to report as an error.
    expect(result.error).toBeNull()
    expect(result.jobType).toBe("image-generate")
    // Returned on the FIRST read — well inside one 1.5s poll interval, and
    // nowhere near the 120s deadline it used to burn.
    expect(elapsed).toBeLessThan(1500)
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(1)
  })
})

// Audit 2026-09-06 fix #2 (A-9 / D-7): the helper polled every 1.5 s with no
// signal, no backoff, turned one DB hiccup into `failed`, and the two tests
// returned on the first read — the poll, timeout and error arms were never
// exercised. Fake timers drive the loop here.
describe("waitForJob — the loop", () => {
  beforeEach(() => {
    mocks.maybeSingle.mockReset()
  })

  it("polls until the row is terminal, backing off between reads", async () => {
    vi.useFakeTimers()
    try {
      mocks.maybeSingle
        .mockResolvedValueOnce({ data: { status: "processing", output_data: null, job_type: "generate-image", error_message: null }, error: null })
        .mockResolvedValueOnce({ data: { status: "processing", output_data: null, job_type: "generate-image", error_message: null }, error: null })
        .mockResolvedValueOnce({ data: { status: "completed", output_data: { imageUrl: "https://r2/x.png" }, job_type: "generate-image", error_message: null }, error: null })
      const p = waitForJob({ jobId: "job-1", timeoutMs: 60_000 })
      await vi.advanceTimersByTimeAsync(20_000)
      const result = await p
      expect(result.status).toBe("completed")
      expect(result.outputUrl).toBe("https://r2/x.png")
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("answers timeout when the deadline passes with the job still running", async () => {
    vi.useFakeTimers()
    try {
      mocks.maybeSingle.mockResolvedValue({ data: { status: "processing", output_data: null, job_type: "generate-video", error_message: null }, error: null })
      const p = waitForJob({ jobId: "job-2", timeoutMs: 10_000 })
      await vi.advanceTimersByTimeAsync(12_000)
      const result = await p
      expect(result.status).toBe("timeout")
      expect(result.error).toContain("did not complete")
    } finally {
      vi.useRealTimers()
    }
  })

  it("stops when the caller's signal aborts, reporting aborted rather than timeout", async () => {
    vi.useFakeTimers()
    try {
      mocks.maybeSingle.mockResolvedValue({ data: { status: "processing", output_data: null, job_type: "generate-video", error_message: null }, error: null })
      const ac = new AbortController()
      const p = waitForJob({ jobId: "job-3", timeoutMs: 60_000, signal: ac.signal })
      await vi.advanceTimersByTimeAsync(2_000)
      ac.abort()
      await vi.advanceTimersByTimeAsync(6_000)
      const result = await p
      expect(result.status).toBe("aborted")
    } finally {
      vi.useRealTimers()
    }
  })

  it("retries one transient DB error before giving up", async () => {
    vi.useFakeTimers()
    try {
      mocks.maybeSingle
        .mockResolvedValueOnce({ data: null, error: { message: "connection reset" } })
        .mockResolvedValueOnce({ data: { status: "completed", output_data: { videoUrl: "https://r2/v.mp4" }, job_type: "generate-video", error_message: null }, error: null })
      const p = waitForJob({ jobId: "job-4", timeoutMs: 60_000 })
      await vi.advanceTimersByTimeAsync(10_000)
      const result = await p
      expect(result.status).toBe("completed")
      expect(result.outputUrl).toBe("https://r2/v.mp4")
    } finally {
      vi.useRealTimers()
    }
  })

  it("fails on a second consecutive DB error", async () => {
    vi.useFakeTimers()
    try {
      mocks.maybeSingle.mockResolvedValue({ data: null, error: { message: "connection reset" } })
      const p = waitForJob({ jobId: "job-5", timeoutMs: 60_000 })
      await vi.advanceTimersByTimeAsync(10_000)
      const result = await p
      expect(result.status).toBe("failed")
      expect(result.error).toContain("DB error")
    } finally {
      vi.useRealTimers()
    }
  })
})

// A cloud plugin waits on its child job through the toolkit's `jobs.waitForJob`
// and decides a retry from the child's structured failure verdict
// (`jobs.error_hint`), never from its message text.
describe("waitForJob — the child's error_hint", () => {
  beforeEach(() => {
    mocks.maybeSingle.mockReset()
  })

  it("reads error_hint in the poll", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { status: "completed", output_data: { videoUrl: "https://r2/v.mp4" }, job_type: "video-to-video", error_message: null, error_hint: null },
      error: null,
    })
    await waitForJob({ jobId: "job-1", timeoutMs: 100 })
    expect(String(mocks.select.mock.calls.at(-1)?.[0])).toContain("error_hint")
  })

  it("returns a failed job's error_hint", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        status: "failed",
        output_data: null,
        job_type: "video-to-video",
        error_message: "The provider refused the input video",
        error_hint: { kind: "input-refused", subject: "input_video" },
      },
      error: null,
    })
    const result = await waitForJob({ jobId: "job-1", timeoutMs: 100 })
    expect(result.status).toBe("failed")
    expect(result.errorHint).toEqual({ kind: "input-refused", subject: "input_video" })
  })

  it("answers errorHint null for a failed job without one", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { status: "failed", output_data: null, job_type: "video-to-video", error_message: "boom" },
      error: null,
    })
    const result = await waitForJob({ jobId: "job-1", timeoutMs: 100 })
    expect(result.errorHint).toBeNull()
  })

  // The column is shape-checked on `kind` only: anything else is not a hint.
  it.each([
    ["an array", [{ kind: "input-refused" }]],
    ["an object with no kind", { subject: "input_video" }],
    ["a non-string kind", { kind: 3, subject: "input_video" }],
    ["a string", "input-refused"],
  ])("answers errorHint null for a failed job whose error_hint is %s", async (_label, errorHint) => {
    mocks.maybeSingle.mockResolvedValue({
      data: { status: "failed", output_data: null, job_type: "video-to-video", error_message: "boom", error_hint: errorHint },
      error: null,
    })
    const result = await waitForJob({ jobId: "job-1", timeoutMs: 100 })
    expect(result.status).toBe("failed")
    expect(result.errorHint).toBeNull()
  })

  it("answers errorHint null for a completed job", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        status: "completed",
        output_data: { videoUrl: "https://r2/v.mp4" },
        job_type: "video-to-video",
        error_message: null,
        // Never read off a job that did not fail.
        error_hint: { kind: "input-refused", subject: "input_video" },
      },
      error: null,
    })
    const result = await waitForJob({ jobId: "job-1", timeoutMs: 100 })
    expect(result.status).toBe("completed")
    expect(result.errorHint).toBeNull()
  })

  it("answers errorHint null when the job is not found", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null })
    const result = await waitForJob({ jobId: "job-gone", timeoutMs: 100 })
    expect(result.status).toBe("failed")
    expect(result.errorHint).toBeNull()
  })

  it("types the hint a plugin gets exactly like the plugin contract's PluginJobErrorHint", () => {
    // The contract's union is a hand-copied mirror of the host's: a new arm
    // on either side without the other fails here, not in a plugin.
    expectTypeOf<PluginJobErrorHint>().toEqualTypeOf<ErrorHint>()
    expectTypeOf<PluginWaitForJobResult["errorHint"]>().toEqualTypeOf<PluginJobErrorHint | null | undefined>()
    expectTypeOf<Awaited<ReturnType<typeof waitForJob>>["errorHint"]>().toExtend<PluginWaitForJobResult["errorHint"]>()
  })
})

// The MCP wait_for_job tool answers a job still waiting for a slot with its
// place in line: on a timeout of a job last seen `queued`, and only when the
// caller asks (`withQueue`), the wait reads the queue once onto lastSeen.
describe("waitForJob — a queued job's place in line", () => {
  const QUEUE = { lane: "provider", position: 3, limit: 4, running: 4, reason: "user_lane", waitedSeconds: 30, upgradeHint: null }

  beforeEach(() => {
    mocks.maybeSingle.mockReset()
    mocks.queueInfoFor.mockReset()
    mocks.queueInfoFor.mockResolvedValue(new Map())
  })

  const STAMP = "2026-10-30T12:00:00.000Z"
  const queuedRow = { id: "job-q", status: "queued", output_data: null, job_type: "generate-video", error_message: null, lane_queued_at: STAMP }

  it("a queued job's timeout carries its queue on lastSeen, read once, its wait counted from the row's lane stamp", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: queuedRow, error: null })
    mocks.queueInfoFor.mockResolvedValue(new Map([["job-q", QUEUE]]))
    const result = await waitForJob({ jobId: "job-q", timeoutMs: 1, withQueue: true })
    expect(result.status).toBe("timeout")
    expect(result.lastSeen).toMatchObject({ status: "queued", queue: QUEUE })
    expect(mocks.queueInfoFor).toHaveBeenCalledTimes(1)
    expect(mocks.queueInfoFor).toHaveBeenCalledWith([{ id: "job-q", queuedAt: STAMP }])
    // The place-in-line read names the stamp.
    expect(mocks.select.mock.calls.at(-1)![0]).toContain("lane_queued_at")
  })

  it("a job queued with no lane stamp (not written by the park) is not waiting: no gate read, no queue key", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { ...queuedRow, lane_queued_at: null }, error: null })
    const result = await waitForJob({ jobId: "job-q", timeoutMs: 1, withQueue: true })
    expect(result.status).toBe("timeout")
    expect(result.lastSeen).not.toHaveProperty("queue")
    expect(mocks.queueInfoFor).not.toHaveBeenCalled()
  })

  it("a queued job the gate has no answer for carries no queue key", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: queuedRow, error: null })
    const result = await waitForJob({ jobId: "job-q", timeoutMs: 1, withQueue: true })
    expect(result.status).toBe("timeout")
    expect(result.lastSeen).not.toHaveProperty("queue")
  })

  it("never asks the gate for a job not last seen queued, nor for a caller that did not ask", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { status: "processing", output_data: null, job_type: "generate-video", error_message: null }, error: null })
    expect((await waitForJob({ jobId: "job-p", timeoutMs: 1, withQueue: true })).lastSeen).not.toHaveProperty("queue")
    mocks.maybeSingle.mockResolvedValue({ data: { status: "queued", output_data: null, job_type: "generate-video", error_message: null }, error: null })
    expect((await waitForJob({ jobId: "job-q", timeoutMs: 1 })).lastSeen).not.toHaveProperty("queue")
    expect(mocks.queueInfoFor).not.toHaveBeenCalled()
  })
})
