/**
 * Remove FX on the market lane (`ai-music-api/remove-fx` through
 * `jobs/createTask` + `jobs/recordInfo`): the request body (an allow-list:
 * the documented input and nothing else), the state the poll reads
 * (`data.state`: `success`, `fail` with `failCode` / `failMsg`, anything else
 * still running) and the two dry files of a finished task.
 *
 * The records are hand-made from the provider's documented shapes (its
 * callback example); no real task has run yet.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: {
    KIE_API_KEY: "test-kie-key",
    KIE_API_BASE_URL: "https://api.kie.ai",
    NODE_ENV: "test",
    EDITION: "cloud",
  },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

import { isUpstreamKieFailure } from "../client.js"
import { SUNO_REMOVE_FX_KIE_CREDITS, SUNO_REMOVE_FX_MODEL, SUNO_REMOVE_FX_PROVIDER_COST_USD, sunoRemoveFx, sunoRemoveFxFilesOf, sunoRemoveFxInput } from "../suno-market.js"

const DRY_1 = "https://example.com/results/dry-1.mp3"
const DRY_2 = "https://example.com/results/dry-2.mp3"

/** The documented result of a finished task (`resultJson`, parsed). */
const RESULT = {
  resultUrls: [DRY_1, DRY_2],
  resultObject: {
    origin_data: [
      { id: "a1f0-1", audio_url: DRY_1, duration: 128.76, stem_type_group_name: "Dry" },
      { id: "b7c2-2", audio_url: DRY_2, duration: 128.76, stem_type_group_name: "Dry" },
    ],
  },
}

const successRecord = (result: unknown = RESULT, extra: Record<string, unknown> = {}) => ({
  code: 200,
  msg: "success",
  data: { taskId: "t-fx", model: SUNO_REMOVE_FX_MODEL, state: "success", resultJson: JSON.stringify(result), costTime: 42, ...extra },
})

const failRecord = { code: 200, msg: "success", data: { taskId: "t-fx", state: "fail", failCode: "500", failMsg: "The audio could not be processed.", creditsConsumed: 0 } }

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

async function withTimers<T>(fn: () => Promise<T>, advanceMs = 600_000): Promise<T> {
  const promise = fn()
  promise.catch(() => undefined)
  await vi.advanceTimersByTimeAsync(advanceMs)
  return promise
}

/** createTask answers with a task id; the polls answer with `records` in order (the last one repeats). */
function mockCreateThenRecords(...records: unknown[]): void {
  let polls = 0
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("/jobs/createTask")) return new Response(JSON.stringify({ code: 200, data: { taskId: "t-fx" } }), { status: 200 })
    if (url.includes("/jobs/recordInfo")) {
      const record = records[Math.min(polls, records.length - 1)]
      polls++
      return new Response(JSON.stringify(record), { status: 200 })
    }
    throw new Error(`unexpected url ${url}`)
  })
}

const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part))

function createTaskBody(): Record<string, unknown> {
  const call = calls("/jobs/createTask")[0]
  expect(call, "createTask was called").toBeDefined()
  return JSON.parse((call![1] as { body: string }).body) as Record<string, unknown>
}

describe("the request body", () => {
  it("any audio goes as audio_url alone", () => {
    expect(sunoRemoveFxInput({ audioUrl: "https://cdn.example/vocals.mp3" })).toStrictEqual({ audio_url: "https://cdn.example/vocals.mp3" })
  })

  it("a track of a finished task goes as task_id + audio_id, with no audio_url", () => {
    expect(sunoRemoveFxInput({ taskId: "task-1", audioId: "audio-1" })).toStrictEqual({ task_id: "task-1", audio_id: "audio-1" })
  })

  it("is an allow-list: a field the source carries beside the documented input is never sent", () => {
    const stray = { audioUrl: "https://cdn.example/v.mp3", taskId: "task-1", audioId: "audio-1", type: "separate_vocal", prompt: "x" } as never
    expect(sunoRemoveFxInput(stray)).toStrictEqual({ audio_url: "https://cdn.example/v.mp3" })
  })

  it("the create carries the documented model and that input, and nothing else in it", async () => {
    mockCreateThenRecords(successRecord())
    await withTimers(() => sunoRemoveFx({ audioUrl: "https://cdn.example/vocals.mp3" }))
    const body = createTaskBody()
    expect(body.model).toBe("ai-music-api/remove-fx")
    expect(body.input).toStrictEqual({ audio_url: "https://cdn.example/vocals.mp3" })
  })
})

describe("the state the poll reads", () => {
  it("success: both dry files, in the provider's order, with the task's bill and time", async () => {
    mockCreateThenRecords(successRecord(RESULT, { creditsConsumed: 7 }))
    const result = await withTimers(() => sunoRemoveFx({ audioUrl: "https://cdn.example/vocals.mp3" }))
    expect(result).toStrictEqual({
      taskId: "t-fx",
      files: [
        { url: DRY_1, id: "a1f0-1", duration: 128.76 },
        { url: DRY_2, id: "b7c2-2", duration: 128.76 },
      ],
      kieCredits: 7,
      providerMs: 42_000,
    })
  })

  it("still running (waiting, queuing, generating): keeps polling until the task ends", async () => {
    const running = (state: string) => ({ code: 200, data: { taskId: "t-fx", state } })
    mockCreateThenRecords(running("waiting"), running("queuing"), running("generating"), successRecord())
    const result = await withTimers(() => sunoRemoveFx({ audioUrl: "https://cdn.example/vocals.mp3" }))
    expect(result.files).toHaveLength(2)
    expect(calls("/jobs/recordInfo")).toHaveLength(4)
  })

  it("fail: fails at once with the provider's own message, as a provider failure (refunded), never waiting out the poll limit", async () => {
    mockCreateThenRecords(failRecord)
    const err = await withTimers(() => sunoRemoveFx({ audioUrl: "https://cdn.example/vocals.mp3" })).catch((e: unknown) => e)
    expect(isUpstreamKieFailure(err)).toBe(true)
    expect((err as { internalDetails: string }).internalDetails).toContain("[500] The audio could not be processed.")
    expect(calls("/jobs/recordInfo")).toHaveLength(1)
    expect(calls("/jobs/createTask")).toHaveLength(1)
  })

  it("success with no file is a failure, never an empty success", async () => {
    mockCreateThenRecords(successRecord({ resultUrls: [], resultObject: { origin_data: [] } }))
    await expect(withTimers(() => sunoRemoveFx({ audioUrl: "https://cdn.example/vocals.mp3" }))).rejects.toThrow()
  })

  it("the saved task id is handed on before the first poll", async () => {
    mockCreateThenRecords(successRecord())
    const seen: number[] = []
    const onTaskCreated = vi.fn(async () => { seen.push(calls("/jobs/recordInfo").length) })
    await withTimers(() => sunoRemoveFx({ audioUrl: "https://cdn.example/vocals.mp3" }, { onTaskCreated } as never))
    expect(onTaskCreated).toHaveBeenCalledWith("t-fx")
    expect(seen).toStrictEqual([0])
  })
})

describe("the files of a finished task", () => {
  it("reads resultUrls, each with its own id and duration from origin_data", () => {
    expect(sunoRemoveFxFilesOf(RESULT)).toStrictEqual([
      { url: DRY_1, id: "a1f0-1", duration: 128.76 },
      { url: DRY_2, id: "b7c2-2", duration: 128.76 },
    ])
  })

  it("resultUrls alone still delivers both files", () => {
    expect(sunoRemoveFxFilesOf({ resultUrls: [DRY_1, DRY_2] })).toStrictEqual([{ url: DRY_1 }, { url: DRY_2 }])
  })

  it("origin_data alone still delivers both files", () => {
    expect(sunoRemoveFxFilesOf({ resultObject: RESULT.resultObject }).map((f) => f.url)).toStrictEqual([DRY_1, DRY_2])
  })

  it("the same address is one file, and anything that is not an address is dropped", () => {
    expect(sunoRemoveFxFilesOf({ resultUrls: [DRY_1, DRY_1, "", 5, null] })).toStrictEqual([{ url: DRY_1 }])
    expect(sunoRemoveFxFilesOf(undefined)).toStrictEqual([])
    expect(sunoRemoveFxFilesOf("not json")).toStrictEqual([])
  })
})

describe("the provider's listed price of one request", () => {
  it("is 12 of its credits per request (its price list, read 2026-12-27), both dry files included", () => {
    expect(SUNO_REMOVE_FX_KIE_CREDITS).toBe(12)
    expect(SUNO_REMOVE_FX_PROVIDER_COST_USD).toBeCloseTo(0.06, 10)
  })
})
