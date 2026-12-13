import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { translate } from "@/lib/i18n"
import type { ApiResult, LimitState } from "../agent-api"
import { createRunReporter, reasonOf, type RunReport } from "../run-reporter"

const JOB = "0f8fad5b-d9cb-469f-a165-70867728950e"
const BATCH = "p_7c9e6679-7425-40de-944b-e07fc1f90ae7"

function setup(answer: () => ApiResult<{ readonly limit: LimitState } | null> | null = () => ({ ok: true, value: null }), onLimit?: (limit: LimitState) => void) {
  const posts: RunReport[] = []
  const reporter = createRunReporter({
    ...(onLimit ? { onLimit } : {}),
    post: (body) => {
      const result = answer()
      if (!result) return null
      posts.push(body)
      return Promise.resolve(result)
    },
    english: (key, vars) => translate("en", key, vars),
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })
  return { posts, reporter }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("what an agent's run reports to the server", () => {
  it("posts what changed at most about once a second, each report with a newer seq", async () => {
    const { posts, reporter } = setup()
    reporter.event({ type: "phase", phase: "reading" })
    await vi.advanceTimersByTimeAsync(0)
    reporter.event({ type: "phase", phase: "listening" })
    reporter.event({ type: "agents", working: ["lead"] })
    await vi.advanceTimersByTimeAsync(500)
    expect(posts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(600)
    expect(posts).toHaveLength(2)
    expect(posts.map((p) => p.seq)).toEqual([1, 2])
    expect(posts[1]).toMatchObject({ state: "listening", stage: "listening", working: ["lead"] })
  })

  it("says each step and log line in English, with the agent that does it", async () => {
    const { posts, reporter } = setup()
    reporter.event({ type: "step", step: "captions", state: "done", key: "freecutAi.summaryCaptions", vars: { n: 4 }, progress: 1 })
    reporter.event({ type: "feed", agent: "cutter", key: "freecutAi.cutPause" })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posts[0]!.steps).toEqual([{ step: "captions", agent: "captions", state: "done", says: translate("en", "freecutAi.summaryCaptions", { n: 4 }), progress: 1 }])
    expect(posts[0]!.feed).toEqual([{ seq: 1, atS: 0, agent: "cutter", text: translate("en", "freecutAi.cutPause") }])
  })

  it("puts a failed step in the log with its reason, so a refused job reads plainly", async () => {
    const { posts, reporter } = setup()
    reporter.event({ type: "step", step: "broll", state: "failed", key: "freecutAi.partRefused.spent", progress: 1 })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posts[0]!.feed?.[0]?.text).toContain(translate("en", "freecutAi.partRefused.spent"))
  })

  it("keeps the newest fifty log lines, and only well-formed jobs and batches, each once", async () => {
    const { posts, reporter } = setup()
    for (let i = 0; i < 60; i++) reporter.event({ type: "feed", agent: "lead", key: "freecutAi.cutPause" })
    reporter.job(JOB)
    reporter.job(JOB)
    reporter.job("not-a-job")
    reporter.event({ type: "recorded", label: "Cut", batchId: BATCH, step: "pauses" })
    reporter.event({ type: "recorded", label: "Cut", batchId: undefined, step: "pauses" })
    await vi.advanceTimersByTimeAsync(1_000)
    const last = posts.at(-1)!
    expect(last.feed).toHaveLength(50)
    expect(last.feed![0]!.seq).toBe(11)
    expect(last.jobIds).toEqual([JOB])
    expect(last.batches).toEqual([BATCH])
  })

  it("says its question at once, and goes back to its stage once it is answered", async () => {
    const { posts, reporter } = setup()
    reporter.event({ type: "phase", phase: "working" })
    await vi.advanceTimersByTimeAsync(0)
    reporter.question({ id: "q1", kind: "cannot", text: "Run the rest?", extraCredits: 0, cannot: [{ step: "cameras", why: "unavailable" }] })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posts.at(-1)).toMatchObject({ state: "awaiting_answer", question: { id: "q1", kind: "cannot", extraCredits: 0 } })
    reporter.answered("q1", "agent")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posts.at(-1)).toMatchObject({ state: "working", answered: { questionId: "q1", by: "agent" } })
    expect(posts.at(-1)!.question).toBeUndefined()
  })

  it("ends with its state and reason, and posts nothing after", async () => {
    const { posts, reporter } = setup()
    reporter.end("failed", reasonOf("freecutAi.listenFailed"))
    await vi.advanceTimersByTimeAsync(0)
    expect(posts.at(-1)).toMatchObject({ state: "failed", reason: "listen_failed" })
    reporter.event({ type: "phase", phase: "working" })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(posts).toHaveLength(1)
  })

  it("waits while the server cannot take it yet, and stops for good once it refuses the run", async () => {
    let live = false
    let refuse = false
    const { posts, reporter } = setup(() => (!live ? null : refuse ? { ok: false, status: 409, code: "run_ended", transient: false } : { ok: true, value: null }))
    reporter.event({ type: "phase", phase: "reading" })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(posts).toHaveLength(0)
    live = true
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posts).toHaveLength(1)
    refuse = true
    reporter.event({ type: "phase", phase: "working" })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posts).toHaveLength(2)
    reporter.event({ type: "phase", phase: "listening" })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(posts).toHaveLength(2)
  })

  it("posts nothing more once dropped (agent runs turned off, the session ended)", async () => {
    const { posts, reporter } = setup()
    reporter.event({ type: "phase", phase: "reading" })
    reporter.drop()
    reporter.end("stopped")
    await vi.advanceTimersByTimeAsync(3_000)
    expect(posts).toHaveLength(0)
  })

  it("tries a report that could not go out again, waiting longer each time", async () => {
    let tries = 0
    const { posts, reporter } = setup(() => {
      tries += 1
      return tries <= 3 ? { ok: false, status: 503, code: "store_unavailable", transient: true } : { ok: true, value: null }
    })
    reporter.end("declined")
    await vi.advanceTimersByTimeAsync(0)
    expect(tries).toBe(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(tries).toBe(2)
    await vi.advanceTimersByTimeAsync(3_000)
    // The third try waits four seconds after the second.
    expect(tries).toBe(2)
    await vi.advanceTimersByTimeAsync(1_100)
    expect(tries).toBe(3)
    await vi.advanceTimersByTimeAsync(8_100)
    expect(tries).toBe(4)
    // Each try is a newer report, so the server keeps the one that arrives.
    expect(posts.map((p) => p.seq)).toEqual([1, 2, 3, 4])
    expect(posts.at(-1)).toMatchObject({ state: "declined" })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tries).toBe(4)
  })

  it("hands on the limit the server answered the run's end with", async () => {
    const limits: LimitState[] = []
    const { reporter } = setup(() => ({ ok: true, value: { limit: { set: true, credits: 100, spent: 30, left: 70 } } }), (limit) => limits.push(limit))
    reporter.end("done")
    await vi.advanceTimersByTimeAsync(0)
    expect(limits).toEqual([{ set: true, credits: 100, spent: 30, left: 70 }])
  })
})
