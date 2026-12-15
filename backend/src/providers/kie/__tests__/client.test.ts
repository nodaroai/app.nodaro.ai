import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/config.js", () => ({
  config: { KIE_API_KEY: "test-key", NODE_ENV: "test" },
}))

// ---------------------------------------------------------------------------
// Import module under test (after mocks are registered)
// ---------------------------------------------------------------------------

import {
  KieError,
  createSanitizedError,
  createUpstreamFailureError,
  isUpstreamKieFailure,
  pollDelay,
} from "../client.js"
import { isRetryableFailure } from "../../../lib/mcp/tools/_job-error.js"

/** What these sends carry for the content check: no checker is installed here, so it is inert. */
const TEST_SEND = { check: { texts: ["prompt"] } } as const

describe("createUpstreamFailureError + isUpstreamKieFailure", () => {
  it("flags the KieError as a terminal upstream failure (sanitized message preserved)", () => {
    const err = createUpstreamFailureError("task failed: [400] audio too long", "Generation")
    expect(err).toBeInstanceOf(KieError)
    expect(err.isUpstreamFailure).toBe(true)
    expect(err.internalDetails).toBe("task failed: [400] audio too long")
  })

  it("plain createSanitizedError is NOT flagged (transient/timeout default)", () => {
    expect(createSanitizedError("task timed out after 60 attempts", "Generation").isUpstreamFailure).toBe(false)
  })

  it("marks the provider's own task timeout by the task's code, never by words or a content block", async () => {
    const { isProviderTaskTimeout } = await import("../client.js")
    expect(isProviderTaskTimeout(createUpstreamFailureError("task failed: [524] generate task timeout.", "Generation", { upstreamStatus: "524" }))).toBe(true)
    expect(isProviderTaskTimeout(createUpstreamFailureError("VEO failed: generate task timeout.", "Video generation", { taskCode: 524 }))).toBe(true)
    // The same words with no code, or another code: not a timeout.
    expect(isProviderTaskTimeout(createUpstreamFailureError("task failed: [524] generate task timeout.", "Generation"))).toBe(false)
    expect(isProviderTaskTimeout(createUpstreamFailureError("task failed: [500] generate task timeout.", "Generation", { upstreamStatus: "500" }))).toBe(false)
    // A content block is never sent again, whatever its code.
    expect(isProviderTaskTimeout(createUpstreamFailureError("task failed: [524] content policy violation", "Generation", { upstreamStatus: "524" }))).toBe(false)
    // Not a terminal task failure at all.
    expect(isProviderTaskTimeout(createSanitizedError("createTask failed: 524 - gateway timeout", "Generation", false, false, { upstreamStatus: 524 }))).toBe(false)
    expect(isProviderTaskTimeout(new Error("task failed: [524]"))).toBe(false)
  })

  it("isUpstreamKieFailure is true only for a flagged KieError", () => {
    expect(isUpstreamKieFailure(createUpstreamFailureError("x", "Generation"))).toBe(true)
    expect(isUpstreamKieFailure(createSanitizedError("x", "Generation"))).toBe(false)
    expect(isUpstreamKieFailure(new Error("x"))).toBe(false)
    expect(isUpstreamKieFailure(null)).toBe(false)
  })
})

describe("createSanitizedError — provider account balance exhausted", () => {
  it("maps KIE 'Credits insufficient' to a distinct service-capacity message (prod job 3b2f644d)", () => {
    const err = createSanitizedError(
      `createTask error (code 500): {"code":500,"msg":"Credits insufficient : Your current balance isn’t enough to run this request. Please top up to continue.","data":null}`,
      "Generation",
    )
    expect(err.message).toContain("out of capacity on our side")
    expect(err.message).toContain("credits were not charged")
    // Never leak the provider name or its top-up phrasing to the user, and
    // never the generic retry fallback — retrying can't fix a drained account.
    expect(err.message).not.toMatch(/kie/i)
    expect(err.message).not.toContain("top up")
    expect(err.message).not.toContain("Please try again or contact support if the issue persists")
  })

  describe("the operator alert names the environment", () => {
    const saved = { runtime: process.env.RUNTIME_ENV, railway: process.env.RAILWAY_ENVIRONMENT_NAME }
    afterEach(() => {
      if (saved.runtime === undefined) delete process.env.RUNTIME_ENV
      else process.env.RUNTIME_ENV = saved.runtime
      if (saved.railway === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME
      else process.env.RAILWAY_ENVIRONMENT_NAME = saved.railway
      vi.restoreAllMocks()
    })

    function alertFor(internal: string): string | undefined {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {})
      spy.mockClear()
      const err = createSanitizedError(internal, "Generation", false, false, { upstreamStatus: 402 })
      // The user-facing message is unchanged: it never names an environment.
      expect(err.message).toContain("out of capacity on our side")
      expect(err.message).not.toMatch(/staging|production/i)
      return spy.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[ALERT] KIE.ai account balance exhausted"))
    }

    it("a createTask 402 'Credits insufficient' logs the Railway environment", () => {
      delete process.env.RUNTIME_ENV
      process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
      const line = alertFor(
        `createTask failed: 402 - {"code":402,"msg":"Credits insufficient : Your current balance isn’t enough to run this request. Please top up to continue.","data":null}`,
      )
      expect(line).toBe("[ALERT] KIE.ai account balance exhausted — top up required (env: staging, context: Generation)")
    })

    it("names production, and an explicit RUNTIME_ENV override", () => {
      delete process.env.RUNTIME_ENV
      process.env.RAILWAY_ENVIRONMENT_NAME = "production"
      expect(alertFor("Credits insufficient")).toContain("(env: production,")
      process.env.RUNTIME_ENV = "self-host-a"
      expect(alertFor("Credits insufficient")).toContain("(env: self-host-a,")
    })
  })

  it("matches the 'insufficient credits' / 'insufficient balance' spellings too", () => {
    expect(createSanitizedError("insufficient credits on account", "Generation").message).toContain("out of capacity")
    expect(createSanitizedError("Insufficient balance for this request", "Generation").message).toContain("out of capacity")
  })
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("KieError", () => {
  it("has correct properties", () => {
    const error = new KieError(
      "Something went wrong",
      "raw kie.ai error details",
      "Image generation"
    )

    expect(error.message).toBe("Something went wrong")
    expect(error.internalDetails).toBe("raw kie.ai error details")
    expect(error.context).toBe("Image generation")
    expect(error.name).toBe("KieError")
    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(KieError)
  })

  it("getFullMessage returns formatted string", () => {
    const error = new KieError(
      "User-friendly message",
      "internal details here",
      "Video generation"
    )

    expect(error.getFullMessage()).toBe(
      "[Video generation] User-friendly message | Internal: internal details here"
    )
  })
})

describe("createSanitizedError", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("maps aspect_ratio errors to sanitized message", () => {
    const error = createSanitizedError(
      "Invalid aspect_ratio value: 3:2",
      "Image generation"
    )

    expect(error).toBeInstanceOf(KieError)
    // The provider's own words name the ratio it was sent.
    expect(error.message).toBe("This model doesn't take 3:2. Pick another aspect ratio and run again.")
    expect(error.internalDetails).toBe("Invalid aspect_ratio value: 3:2")
    expect(error.context).toBe("Image generation")
  })

  it.each([
    ["the ratio it takes", "task failed: [400] aspect_ratio must be one of 16:9, 9:16", "This model doesn't take 3:2. It takes 16:9 and 9:16. Pick one of them and run again."],
    ["a bracketed list", "task failed: [400] Aspect ratio only supports [16:9, 9:16]", "This model doesn't take 3:2. It takes 16:9 and 9:16. Pick one of them and run again."],
    ["no list", "task failed: [400] Invalid aspect ratio setting", "This model doesn't take 3:2. Pick another aspect ratio and run again."],
  ])("an aspect ratio refusal names the chosen ratio and %s", (_name, internal, sentence) => {
    const error = createSanitizedError(internal, "Generation", true, false, { upstreamStatus: "400", requestedAspectRatio: "3:2" })
    expect(error.message).toBe(sentence)
    // Unchanged: a refused request is still a refused request.
    expect(error.requestRefused).toBe(true)
  })

  it("reads the provider's own words, never our wrapper around them", () => {
    // The status in our wrapper ("[400]") must not read as the start of a list: the ratio named is the one it was sent.
    const error = createSanitizedError("task failed: [400] Invalid aspect_ratio value: 3:2", "Generation", true, false, { upstreamStatus: "400" })
    expect(error.message).toBe("This model doesn't take 3:2. Pick another aspect ratio and run again.")
  })

  it("an aspect ratio refusal with no ratio known says the chosen aspect ratio", () => {
    const error = createSanitizedError("task failed: [400] Invalid aspect ratio setting", "Generation", true, false, { upstreamStatus: "400" })
    expect(error.message).toBe("This model doesn't take the chosen aspect ratio. Pick another aspect ratio and run again.")
  })

  it("a request's own spelling of a ratio is never quoted", () => {
    const error = createSanitizedError("task failed: [400] Invalid aspect ratio setting", "Generation", true, false, {
      upstreamStatus: "400",
      requestedAspectRatio: "landscape_16_9",
    })
    expect(error.message).toBe("This model doesn't take the chosen aspect ratio. Pick another aspect ratio and run again.")
  })

  it("maps unknown errors to generic fallback message", () => {
    const error = createSanitizedError(
      "Unexpected internal server error xyz123",
      "Image generation"
    )

    expect(error).toBeInstanceOf(KieError)
    expect(error.message).toBe(
      "Image generation failed. Please try again or contact support if the issue persists."
    )
    expect(error.internalDetails).toBe("Unexpected internal server error xyz123")
  })

  it("maps content policy errors to content policy message", () => {
    const error = createSanitizedError(
      "NSFW content detected in output",
      "Image generation"
    )

    expect(error).toBeInstanceOf(KieError)
    expect(error.message).toBe(
      "Content policy violation: The output was blocked by the provider's safety filter. Try modifying your prompt or input image."
    )
    expect(error.internalDetails).toBe("NSFW content detected in output")
  })

  it("maps timeout errors to timed out message", () => {
    const error = createSanitizedError(
      "Request timed out after 30s",
      "Video generation"
    )

    expect(error).toBeInstanceOf(KieError)
    expect(error.message).toBe("Generation timed out. Please try again.")
    expect(error.internalDetails).toBe("Request timed out after 30s")
    expect(error.context).toBe("Video generation")
  })

  it("maps a prompt-length overrun to a PROMPT message, not the oversized-file one", () => {
    // Verbatim prod errorDetail (2026-09-07, z-image): the "cannot exceed"
    // branch below claimed it and told three users to "use a shorter or smaller
    // file" for a run that uploaded no file at all.
    const error = createSanitizedError(
      'createTask error (code 500): {"code":500,"msg":"The text length cannot exceed the maximum limit","data":null}',
      "Image generation"
    )

    expect(error.message).toBe(
      "That prompt is too long for this model. Shorten it, or pick a model with a larger prompt limit."
    )
    // "too long" keeps it inside INPUT_LIMIT_PATTERNS → non-retryable, which is
    // the truth: the same prompt fails the same way.
    expect(isRetryableFailure(error.message)).toBe(false)
  })

  it("still maps a real file-size overrun to the oversized-file message", () => {
    const error = createSanitizedError(
      "Image file size cannot exceed 10MB",
      "Image generation"
    )

    expect(error.message).toBe(
      "Input file exceeds the size or duration limit. Please use a shorter or smaller file."
    )
  })

  it("maps KIE's Kling 4 combined reference cap (a 422) to the size-or-duration message, non-retryable", () => {
    const error = createSanitizedError(
      '{"code":422,"msg":"video_urls total duration must not exceed 30 seconds"}',
      "Video generation",
      false,
      false,
      { upstreamStatus: 422 },
    )
    expect(error.message).toBe(
      "Input file exceeds the size or duration limit. Please use a shorter or smaller file."
    )
    expect(isRetryableFailure(error.message)).toBe(false)
    // "exceeds" as before; "exceeded" is no input limit.
    expect(createSanitizedError("Video duration exceeds 30s", "Video generation").message).toMatch(/size or duration limit/)
    expect(createSanitizedError("maximum retries exceeded", "Video generation").message).not.toMatch(/size or duration limit/)
  })

  it("maps copyright-restriction failures to a copyright message, not the generic retry fallback", () => {
    // Verbatim prod failMsg (2026-08-03): the generic "please try again" answer
    // is actively wrong for this class — the block is deterministic on the same
    // inputs, so retrying only burns credits.
    const error = createSanitizedError(
      "task failed: [500] The request failed because the output video may be related to copyright restrictions.",
      "Generation"
    )

    expect(error).toBeInstanceOf(KieError)
    expect(error.message).toBe(
      "Blocked for copyright: the provider refused this generation because the output may contain copyrighted material (recognizable characters, footage, music, or logos). Change the input image/clip or rephrase the prompt — retrying the same request will fail again."
    )
    expect(error.internalDetails).toContain("copyright restrictions")
  })

  it("prefers the copyright message when a message mentions both copyright and violation", () => {
    const error = createSanitizedError(
      "copyright violation detected in output",
      "Generation"
    )
    expect(error.message).toContain("Blocked for copyright")
  })
})

describe("pollDelay", () => {
  it("returns correct delays for various attempt numbers", () => {
    // First 5 attempts: fixed 2000ms
    expect(pollDelay(1)).toBe(2000)
    expect(pollDelay(5)).toBe(2000)

    // Attempts 6-15: ramp from 2000 toward 10000
    // attempt 10: 2000 + (10-5)*1000 = 7000
    expect(pollDelay(10)).toBe(7000)

    // Attempts > 15: capped at 10000
    expect(pollDelay(20)).toBe(10000)
  })
})

// ---------------------------------------------------------------------------
// split tasks: createKieTask + pollKieTask + runKieTask wrapper
// ---------------------------------------------------------------------------
//
// The Phase 1 reconciliation refactor splits `runKieTask` into three pieces so
// callers can persist the upstream taskId BEFORE polling (closing a small
// window where a KIE task could leak credits if the worker crashed between
// createTask success and the first DB write). `runKieTask` becomes a thin
// backwards-compat wrapper: create → opts.onTaskCreated → poll.
describe("split tasks", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  async function withTimers<T>(fn: () => Promise<T>, advanceMs = 60_000): Promise<T> {
    const promise = fn()
    promise.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(advanceMs)
    return promise
  }

  it("calls onTaskCreated with the taskId BEFORE the first poll", async () => {
    const order: string[] = []
    const onTaskCreated = vi.fn(async (id: string) => {
      order.push(`onTaskCreated:${id}`)
    })

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/createTask")) {
        return new Response(JSON.stringify({ code: 0, data: { taskId: "t1" } }), { status: 200 })
      }
      if (url.includes("/recordInfo")) {
        order.push("recordInfo")
        return new Response(JSON.stringify({
          code: 0,
          data: { taskId: "t1", state: "success", resultJson: JSON.stringify({ resultUrls: ["https://r.example/1.png"] }) },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const { runKieTask } = await import("../client.js")
    await withTimers(() => runKieTask("nano-banana", { prompt: "x" }, TEST_SEND, undefined, undefined, { onTaskCreated }))

    expect(onTaskCreated).toHaveBeenCalledWith("t1")
    expect(order[0]).toBe("onTaskCreated:t1")
    expect(order).toContain("recordInfo")
    expect(order.indexOf("onTaskCreated:t1")).toBeLessThan(order.indexOf("recordInfo"))
  })

  it("createKieTask returns the taskId without polling", async () => {
    fetchMock.mockImplementation(async () => {
      return new Response(JSON.stringify({ code: 0, data: { taskId: "t-create-only" } }), { status: 200 })
    })
    const { createKieTask } = await import("../client.js")
    const { taskId } = await createKieTask("nano-banana", { prompt: "x" }, TEST_SEND)
    expect(taskId).toBe("t-create-only")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("createKieTask with omitResponseText keeps KIE's answer out of the log and the error", async () => {
    fetchMock.mockImplementation(async () => new Response("refused: a quoted request text", { status: 400 }))
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const { createKieTask } = await import("../client.js")
      const err = (await createKieTask("example/model", { prompt: "x" }, TEST_SEND, undefined, { omitResponseText: true }).catch((e: unknown) => e)) as Error & { internalDetails?: string }
      expect(err).toBeInstanceOf(Error)
      expect(`${err.message} ${err.internalDetails ?? ""}`).not.toContain("a quoted request text")
      expect(error.mock.calls.flat().join(" ")).not.toContain("a quoted request text")
      expect(error.mock.calls.flat().join(" ")).toContain("400")
    } finally {
      error.mockRestore()
    }
  })

  it("createKieTask with a signal stops when it is aborted", async () => {
    fetchMock.mockImplementation((_url: string, init: { signal: AbortSignal }) =>
      new Promise((_, reject) => {
        if (init.signal.aborted) reject(init.signal.reason)
        else init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true })
      }),
    )
    const { createKieTask } = await import("../client.js")
    const controller = new AbortController()
    const pending = createKieTask("example/model", { prompt: "x" }, TEST_SEND, undefined, { signal: controller.signal }).catch((e: unknown) => e)
    controller.abort(new Error("caller stopped"))
    expect(((await pending) as Error).message).toBe("caller stopped")
  })

  /** A task the provider takes, then fails with `failMsg`. */
  function failsLater(failMsg: string) {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/createTask")) return new Response(JSON.stringify({ code: 0, data: { taskId: "t-ar" } }), { status: 200 })
      return new Response(JSON.stringify({ code: 200, data: { taskId: "t-ar", state: "fail", failCode: "400", failMsg } }), { status: 200 })
    })
  }

  it("runKieTask: a task failed on its ratio names the ratio the request chose", async () => {
    failsLater("Invalid aspect ratio setting")
    const { runKieTask } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x", aspect_ratio: "3:2" }, TEST_SEND)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(KieError)
    expect((err as KieError).message).toBe("This model doesn't take 3:2. Pick another aspect ratio and run again.")
  })

  it("runKieTask: and the ratios the model takes, when its words name them", async () => {
    failsLater("aspect_ratio must be one of 16:9, 9:16")
    const { runKieTask } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x", aspectRatio: "3:2" }, TEST_SEND)).catch((e: unknown) => e)
    expect((err as KieError).message).toBe("This model doesn't take 3:2. It takes 16:9 and 9:16. Pick one of them and run again.")
  })

  it("runKieTask: a request refused on its ratio at creation names the ratio too", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ code: 422, message: "Invalid aspect_ratio" }), { status: 200 }))
    const { runKieTask } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x", aspect_ratio: "3:2" }, TEST_SEND)).catch((e: unknown) => e)
    expect((err as KieError).message).toBe("This model doesn't take 3:2. Pick another aspect ratio and run again.")
  })

  it("runKieTask: a request refused on its ratio with an HTTP error at creation names the ratio too", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ code: 422, msg: "Invalid aspect_ratio" }), { status: 422 }))
    const { runKieTask } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x", aspect_ratio: "3:2" }, TEST_SEND)).catch((e: unknown) => e)
    expect((err as KieError).message).toBe("This model doesn't take 3:2. Pick another aspect ratio and run again.")
  })

  /** Counts tasks created; task N ends in `ends[N]`: a fail code, or "ok". */
  function tasksEnd(...ends: string[]) {
    let created = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/createTask")) {
        created++
        return new Response(JSON.stringify({ code: 0, data: { taskId: `t-${created}` } }), { status: 200 })
      }
      const id = /taskId=([\w-]+)/.exec(url)![1]!
      const end = ends[Number(id.slice(2)) - 1]
      const data = end === "ok"
        ? { taskId: id, state: "success", resultJson: JSON.stringify({ resultUrls: [`https://x/${id}.mp4`] }) }
        : { taskId: id, state: "fail", failCode: end, failMsg: end === "524" ? "generate task timeout." : "Generation failed." }
      return new Response(JSON.stringify({ code: 200, data }), { status: 200 })
    })
    return () => created
  }

  it("runKieTask: a task the provider timed out (524) is created once more, and the second task's id is the one saved", async () => {
    const created = tasksEnd("524", "ok")
    const onTaskCreated = vi.fn()
    const { runKieTask } = await import("../client.js")
    const run = await withTimers(() => runKieTask("nano-banana", { prompt: "x" }, TEST_SEND, 3, undefined, { onTaskCreated }))
    expect(created()).toBe(2)
    expect(run.taskId).toBe("t-2")
    expect(run.resultJson.resultUrls).toEqual(["https://x/t-2.mp4"])
    expect(onTaskCreated.mock.calls.map((c) => c[0])).toEqual(["t-1", "t-2"])
  })

  it("runKieTask: a second timeout fails the run, with no third task", async () => {
    const created = tasksEnd("524", "524", "ok")
    const { runKieTask, isProviderTaskTimeout } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x" }, TEST_SEND, 3)).catch((e: unknown) => e)
    expect(isProviderTaskTimeout(err)).toBe(true)
    expect(created()).toBe(2)
  })

  it("runKieTask: any other failed task is not sent again", async () => {
    const created = tasksEnd("400", "ok")
    const { runKieTask, isProviderTaskTimeout } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x" }, TEST_SEND, 3)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(KieError)
    expect(isProviderTaskTimeout(err)).toBe(false)
    expect(created()).toBe(1)
  })

  it("runKieTask: an HTTP 524 on the create call is not a task timeout: the task may be running", async () => {
    let calls = 0
    fetchMock.mockImplementation(async () => { calls++; return new Response("gateway timeout", { status: 524 }) })
    const { runKieTask, isProviderTaskTimeout } = await import("../client.js")
    const err = await withTimers(() => runKieTask("nano-banana", { prompt: "x" }, TEST_SEND, 3)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(KieError)
    expect(isProviderTaskTimeout(err)).toBe(false)
    expect(calls).toBe(1)
  })

  it("pollKieTask alone (a resumed task) reports the timeout and sends nothing: it has no request", async () => {
    const created = tasksEnd("524")
    const { pollKieTask, isProviderTaskTimeout } = await import("../client.js")
    const err = await withTimers(() => pollKieTask("t-1", 3)).catch((e: unknown) => e)
    expect(isProviderTaskTimeout(err)).toBe(true)
    expect(created()).toBe(0)
  })

  it("pollKieTask alone (a resumed task) has no request, so it says the chosen aspect ratio", async () => {
    failsLater("Invalid aspect ratio setting")
    const { pollKieTask } = await import("../client.js")
    const err = await withTimers(() => pollKieTask("t-ar", 3)).catch((e: unknown) => e)
    expect((err as KieError).message).toBe("This model doesn't take the chosen aspect ratio. Pick another aspect ratio and run again.")
  })

  it("pollKieTask onFail hook replaces the generic failure", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({
      code: 200,
      data: { taskId: "t-fail", state: "fail", failCode: "413", failMsg: "matched" },
    }), { status: 200 }))
    const { pollKieTask } = await import("../client.js")
    const typed = new Error("typed refusal")
    const onFail = vi.fn(() => typed)
    const err = await withTimers(() => pollKieTask("t-fail", 3, undefined, { onFail })).catch((e: unknown) => e)
    expect(onFail).toHaveBeenCalledWith("413", "matched")
    expect(err).toBe(typed)
  })

  it("pollKieTask onFail returning undefined keeps the generic upstream failure", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({
      code: 200,
      data: { taskId: "t-fail", state: "fail", failCode: "500", failMsg: "boom" },
    }), { status: 200 }))
    const { pollKieTask } = await import("../client.js")
    const err = await withTimers(() => pollKieTask("t-fail", 3, undefined, { onFail: () => undefined })).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(KieError)
    expect((err as KieError).isUpstreamFailure).toBe(true)
    expect((err as KieError).internalDetails).toBe("task failed: [500] boom")
  })
})

// ---------------------------------------------------------------------------
// VEO onTaskCreated — Phase 1 reconciliation hook for VEO variants
// ---------------------------------------------------------------------------
//
// runVeoTask / runVeoExtendTask / runVeo4kTask all create their own upstream
// task with a fresh taskId, just like runKieTask. Same Phase 1 reconciliation
// requirement applies: the caller needs a chance to persist
// jobs.provider_task_id BEFORE polling starts so a worker crash mid-poll can
// be reconciled later. runVeo1080pTask is excluded — it takes an EXISTING
// taskId as input and does NOT create a new one.
describe("VEO onTaskCreated", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  async function withTimers<T>(fn: () => Promise<T>, advanceMs = 60_000): Promise<T> {
    const promise = fn()
    promise.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(advanceMs)
    return promise
  }

  it("runVeoTask calls onTaskCreated with the VEO taskId before polling", async () => {
    let onTaskCreatedTaskId: string | null = null
    let recordInfoCalled = false

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/veo/generate")) {
        return new Response(JSON.stringify({ code: 0, data: { taskId: "veo-1" } }), { status: 200 })
      }
      if (url.includes("/veo/record-info")) {
        recordInfoCalled = true
        // Assert onTaskCreated already fired by the time we poll
        expect(onTaskCreatedTaskId).toBe("veo-1")
        return new Response(JSON.stringify({
          code: 0,
          data: {
            taskId: "veo-1",
            successFlag: 1,
            response: { resultUrls: ["https://veo.example/clip.mp4"] },
          },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const { runVeoTask } = await import("../client.js")
    await withTimers(() => runVeoTask("veo3", "a prompt", undefined, undefined, {
      onTaskCreated: async (id) => { onTaskCreatedTaskId = id },
    }))

    expect(onTaskCreatedTaskId).toBe("veo-1")
    expect(recordInfoCalled).toBe(true)
  })

  it("runVeoTask: a task failed on its ratio names the ratio its request chose", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/veo/generate")) return new Response(JSON.stringify({ code: 0, data: { taskId: "veo-ar" } }), { status: 200 })
      return new Response(JSON.stringify({ code: 0, data: { taskId: "veo-ar", successFlag: 2, errorMessage: "Invalid aspect ratio setting" } }), { status: 200 })
    })
    const { runVeoTask } = await import("../client.js")
    const err = await withTimers(() => runVeoTask("veo3", "a prompt", undefined, { aspectRatio: "1:1" })).catch((e: unknown) => e)
    expect((err as KieError).message).toBe("This model doesn't take 1:1. Pick another aspect ratio and run again.")
  })

  it("runVeoExtendTask calls onTaskCreated with the extend taskId before polling", async () => {
    let onTaskCreatedTaskId: string | null = null
    let recordInfoCalled = false

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/veo/extend")) {
        return new Response(JSON.stringify({ code: 0, data: { taskId: "veo-extend-1" } }), { status: 200 })
      }
      if (url.includes("/veo/record-info")) {
        recordInfoCalled = true
        expect(onTaskCreatedTaskId).toBe("veo-extend-1")
        return new Response(JSON.stringify({
          code: 0,
          data: {
            taskId: "veo-extend-1",
            successFlag: 1,
            response: { resultUrls: ["https://veo.example/extended.mp4"] },
          },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const { runVeoExtendTask } = await import("../client.js")
    await withTimers(() => runVeoExtendTask("prior-task-id", "extend prompt", undefined, undefined, {
      onTaskCreated: async (id) => { onTaskCreatedTaskId = id },
    }))

    expect(onTaskCreatedTaskId).toBe("veo-extend-1")
    expect(recordInfoCalled).toBe(true)
  })

  // The endpoint's own default tier is `fast`, retired on 2026-12-09: the
  // body always names Lite, the one tier the provider serves.
  it("runVeoExtendTask always sends the Lite tier, with the task, the prompt and the seed", async () => {
    const bodies: Record<string, unknown>[] = []
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/veo/extend")) {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return new Response(JSON.stringify({ code: 0, data: { taskId: "veo-extend-2" } }), { status: 200 })
      }
      if (url.includes("/veo/record-info")) {
        return new Response(JSON.stringify({
          code: 0,
          data: { taskId: "veo-extend-2", successFlag: 1, response: { resultUrls: ["https://veo.example/extended.mp4"] } },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const { runVeoExtendTask } = await import("../client.js")
    await withTimers(() => runVeoExtendTask("prior-task-id", "keep walking"))
    await withTimers(() => runVeoExtendTask("prior-task-id", "keep walking", "lite", 12345))

    expect(bodies).toEqual([
      { taskId: "prior-task-id", prompt: "keep walking", model: "lite" },
      { taskId: "prior-task-id", prompt: "keep walking", model: "lite", seeds: 12345 },
    ])
  })

  it("runVeo4kTask calls onTaskCreated in the async path (taskId for polling)", async () => {
    let onTaskCreatedTaskId: string | null = null
    let recordInfoCalled = false

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/veo/get-4k-video")) {
        // code 422 = still processing, taskId returned for polling
        return new Response(JSON.stringify({
          code: 422,
          data: { taskId: "veo-4k-1" },
        }), { status: 200 })
      }
      if (url.includes("/veo/record-info")) {
        recordInfoCalled = true
        expect(onTaskCreatedTaskId).toBe("veo-4k-1")
        return new Response(JSON.stringify({
          code: 0,
          data: {
            taskId: "veo-4k-1",
            successFlag: 1,
            response: { resultUrls: ["https://veo.example/4k.mp4"] },
          },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const { runVeo4kTask } = await import("../client.js")
    await withTimers(() => runVeo4kTask("prior-task-id", 0, {
      onTaskCreated: async (id) => { onTaskCreatedTaskId = id },
    }))

    expect(onTaskCreatedTaskId).toBe("veo-4k-1")
    expect(recordInfoCalled).toBe(true)
  })

  it("runVeo4kTask does NOT call onTaskCreated in the synchronous immediate-result path", async () => {
    const onTaskCreated = vi.fn(async () => {})

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/veo/get-4k-video")) {
        // code 200 with resultUrls = immediate sync return, no new task created
        return new Response(JSON.stringify({
          code: 200,
          data: { resultUrls: ["https://veo.example/already-4k.mp4"] },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const { runVeo4kTask } = await import("../client.js")
    const result = await runVeo4kTask("prior-task-id", 0, { onTaskCreated })

    expect(onTaskCreated).not.toHaveBeenCalled()
    expect(result.resultJson.resultUrls).toEqual(["https://veo.example/already-4k.mp4"])
  })
})

describe("readKieTaskRequest", () => {
  const recordWith = (data: unknown, ok = true) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ code: 200, data }), { status: ok ? 200 : 500 }))

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("reads the model and the input KIE recorded, its input a JSON string", async () => {
    const input = { duration: 4, aspect_ratio: "9:16", reference_video_urls: ["https://cdn.example/a.mov"] }
    recordWith({ model: "bytedance/seedance-2-5", param: JSON.stringify({ input: JSON.stringify(input), model: "bytedance/seedance-2-5" }) })
    const { readKieTaskRequest } = await import("../client.js")
    await expect(readKieTaskRequest("t-1")).resolves.toEqual({ model: "bytedance/seedance-2-5", input })
  })

  it("reads an input that is an object, and the model from the param", async () => {
    recordWith({ param: JSON.stringify({ input: { duration: 4 }, model: "m" }) })
    const { readKieTaskRequest } = await import("../client.js")
    await expect(readKieTaskRequest("t-1")).resolves.toEqual({ model: "m", input: { duration: 4 } })
  })

  it.each([
    ["no param", { model: "m" }],
    ["a param that is not JSON", { model: "m", param: "not json" }],
    ["no model", { param: JSON.stringify({ input: {} }) }],
    ["an input that is no object", { model: "m", param: JSON.stringify({ input: "[1]" }) }],
  ])("answers null on %s", async (_name, data) => {
    recordWith(data)
    const { readKieTaskRequest } = await import("../client.js")
    await expect(readKieTaskRequest("t-1")).resolves.toBeNull()
  })

  it("answers null when the record cannot be read", async () => {
    recordWith({}, false)
    const { readKieTaskRequest } = await import("../client.js")
    await expect(readKieTaskRequest("t-1")).resolves.toBeNull()
  })
})
