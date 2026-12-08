/**
 * Running a content check (`lib/content-check-run.ts`, decided 2026-12-08):
 * inert with no checker, off unless the hook and the supplier are on, the
 * platform's mapping of every answer, what a throw, a malformed answer or no
 * answer within the checker's own wait does (as the checker declared), and
 * the texts a send point sends.
 * Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ContentCheckSettings } from "../content-check-settings.js"

const state = vi.hoisted(() => ({ settings: null as unknown }))
const mockGetAppSettings = vi.hoisted(() => vi.fn(async () => ({ content_check_settings: state.settings })))
const mockRecord = vi.hoisted(() => vi.fn(async (_row: unknown) => "check-row-id" as string | null))
const mockBuildTools = vi.hoisted(() => vi.fn())

vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: mockGetAppSettings }))
vi.mock("@/lib/content-check-audit.js", () => ({ recordContentCheck: mockRecord }))
vi.mock("@/lib/content-check-tools.js", () => ({ buildContentCheckTools: mockBuildTools }))
vi.mock("@/lib/fetch-own-media.js", () => ({
  isOwnMediaUrl: (url: string) => url.startsWith("https://own.example.test/"),
  cacheBustedUrl: (url: string) => `${url}?fresh`,
}))

import { clearContentChecker, registerContentChecker, type ContentChecker, type ContentCheckItem, type ContentCheckRequest, type ContentCheckTools } from "../content-check.js"
import { cacheSafeUrl, checkSupplierRequest, runContentCheck, type ContentCheckInput, requestCheckedHere } from "../content-check-run.js"
import { JobCancelledError } from "../job-cancellation.js"

const JOB = "00000000-0000-4000-8000-000000000001"
const USER = "00000000-0000-4000-8000-000000000002"
const items: ContentCheckItem[] = [
  { kind: "text", role: "prompt", text: "first text" },
  { kind: "image", role: "frame", url: "https://example.test/a.png" },
  { kind: "text", role: "extra", text: "second text" },
]
const input: ContentCheckInput = { hook: "request", supplier: "replicate", jobId: JOB, userId: USER, model: "model-a", jobType: "type-b", items }

const on = (over: Partial<ContentCheckSettings> = {}): ContentCheckSettings => ({
  request: "record",
  result: "record",
  suppliers: { alternateRoute: true, fal: true, replicate: true },
  checker: {},
  ...over,
})

/** The test's own wait (an invented number within the platform's range). */
const WAIT_MS = 45_000

function useChecker(
  check: ContentChecker["check"],
  settingFields: ContentChecker["settingFields"] = [],
  onFailure: ContentChecker["onFailure"] = "block",
) {
  registerContentChecker({ id: "example-checker", settingFields, onFailure, maxWaitMs: WAIT_MS, check })
}

const recorded = () => mockRecord.mock.calls.at(-1)![0] as Record<string, unknown>

beforeEach(() => {
  state.settings = on()
  mockGetAppSettings.mockClear()
  mockRecord.mockClear()
  mockBuildTools.mockReset()
})

afterEach(() => {
  clearContentChecker()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("inert", () => {
  it("with no checker: the texts as given, and nothing read or written", async () => {
    const out = await runContentCheck(input)
    expect(out).toEqual({ decision: null, texts: ["first text", "second text"], block: null, checkId: null })
    expect(mockGetAppSettings).not.toHaveBeenCalled()
    expect(mockRecord).not.toHaveBeenCalled()
  })

  it("the hook off: no check and no record", async () => {
    const check = vi.fn(async () => ({ outcome: "fail" as const }))
    useChecker(check)
    state.settings = on({ request: "off" })
    expect(await runContentCheck(input)).toEqual({ decision: null, texts: ["first text", "second text"], block: null, checkId: null })
    expect(check).not.toHaveBeenCalled()
    expect(mockRecord).not.toHaveBeenCalled()
  })

  it("the supplier's switch off: no check and no record", async () => {
    const check = vi.fn(async () => ({ outcome: "fail" as const }))
    useChecker(check)
    state.settings = on({ suppliers: { alternateRoute: true, fal: true, replicate: false } })
    expect((await runContentCheck(input)).decision).toBeNull()
    expect(check).not.toHaveBeenCalled()
  })

  it("each hook reads its own mode", async () => {
    const check = vi.fn(async () => ({ outcome: "pass" as const }))
    useChecker(check)
    state.settings = on({ request: "off", result: "record" })
    expect((await runContentCheck({ ...input, hook: "result" })).decision).toBe("pass")
    expect((await runContentCheck(input)).decision).toBeNull()
    expect(check).toHaveBeenCalledOnce()
  })
})

describe("what the checker is asked", () => {
  it("the request, the mode, and its declared settings resolved against the saved ones", async () => {
    let asked: ContentCheckRequest | null = null
    useChecker(
      async (request) => {
        asked = request
        return { outcome: "pass" }
      },
      [{ key: "alpha", label: "Alpha", kind: "number", min: 1, max: 9, default: 3 }],
    )
    state.settings = on({ checker: { alpha: 5, stray: true } })
    await runContentCheck(input)
    expect(asked).toMatchObject({ hook: "request", supplier: "replicate", mode: "record", jobId: JOB, userId: USER, model: "model-a", jobType: "type-b", items, settings: { alpha: 5 } })
    expect(asked!.signal.aborted).toBe(true) // the platform is done with it once the answer is read
  })
})

describe("the platform's mapping, recorded", () => {
  it("pass", async () => {
    useChecker(async () => ({ outcome: "pass" }))
    const out = await runContentCheck(input)
    expect(out).toEqual({ decision: "pass", texts: ["first text", "second text"], block: null, checkId: "check-row-id" })
    expect(recorded()).toMatchObject({ jobId: JOB, userId: USER, hook: "request", supplier: "replicate", mode: "record", decision: "pass", severe: false, textReplaced: null, checkError: null, record: null })
  })

  it("record: fail is would_block and the run goes on", async () => {
    useChecker(async () => ({ outcome: "fail", record: { level: "level-a", itemsChecked: 3 } }))
    const out = await runContentCheck(input)
    expect(out.decision).toBe("would_block")
    expect(out.block).toBeNull()
    expect(recorded()).toMatchObject({ decision: "would_block", record: { level: "level-a", itemsChecked: 3, categories: null } })
  })

  it("severe blocks, with the platform's words for the hook", async () => {
    useChecker(async () => ({ outcome: "fail", severe: true }))
    const request = await runContentCheck(input)
    expect(request.block).toEqual({ message: "This request isn't allowed under our content rules.", reason: "content-check" })
    const result = await runContentCheck({ ...input, hook: "result" })
    expect(result.block).toEqual({ message: "This result was blocked by our content rules.", reason: "content-check" })
    expect(recorded()).toMatchObject({ decision: "blocked", severe: true })
  })

  it("record: a replacement is would_rewrite, and the original texts are what is sent", async () => {
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", undefined] }))
    const out = await checkSupplierRequest({ supplier: "fal", jobId: JOB, userId: USER, model: null, jobType: null, items })
    expect(out.texts).toEqual(["first text", "second text"])
    expect(out.decision).toBe("would_rewrite")
    expect(recorded()).toMatchObject({ hook: "request", supplier: "fal", decision: "would_rewrite", textReplaced: false })
  })

  it("skipped", async () => {
    useChecker(async () => ({ outcome: "skipped", record: { skipReason: "reason-a" } }))
    expect((await runContentCheck(input)).decision).toBe("skipped")
    expect(recorded()).toMatchObject({ decision: "skipped", record: { skipReason: "reason-a" } })
  })

  it("a record that could not be written still answers the decision", async () => {
    mockRecord.mockResolvedValueOnce(null)
    useChecker(async () => ({ outcome: "pass" }))
    expect(await runContentCheck(input)).toMatchObject({ decision: "pass", checkId: null })
  })

  it("this process remembers whose request it checked (the result step reads it), never a result's", async () => {
    const other = "00000000-0000-4000-8000-0000000000aa"
    const result = "00000000-0000-4000-8000-0000000000ab"
    useChecker(async () => ({ outcome: "pass" }))
    expect(requestCheckedHere(other)).toBe(false)
    await runContentCheck({ ...input, jobId: other })
    await runContentCheck({ ...input, hook: "result", jobId: result })
    expect(requestCheckedHere(other)).toBe(true)
    expect(requestCheckedHere(result)).toBe(false)
  })
})

describe("a check that cannot answer, when the checker declares it blocks", () => {
  it("a checker that throws blocks the run, recorded as threw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker(async () => {
      throw new Error("checker broke")
    })
    const out = await runContentCheck(input)
    expect(out.decision).toBe("blocked")
    expect(out.block).not.toBeNull()
    expect(out.texts).toEqual(["first text", "second text"])
    expect(recorded()).toMatchObject({ decision: "blocked", checkError: "threw", severe: false })
  })

  it("a checker that throws before it returns a promise blocks too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker((() => {
      throw new Error("sync throw")
    }) as never)
    expect((await runContentCheck(input)).decision).toBe("blocked")
    expect(recorded()).toMatchObject({ checkError: "threw" })
  })

  it("an answer the platform does not read blocks, recorded as malformed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker(async () => ({ outcome: "fine" }) as never)
    expect((await runContentCheck(input)).decision).toBe("blocked")
    expect(recorded()).toMatchObject({ checkError: "malformed" })
  })

  it("a replacement list of the wrong length is malformed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["only one"] }))
    expect((await runContentCheck(input)).decision).toBe("blocked")
    expect(recorded()).toMatchObject({ checkError: "malformed" })
  })

  it("no answer within the checker's own wait blocks, recorded as timed_out, and the checker's signal is aborted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.useFakeTimers()
    let signal: AbortSignal | null = null
    let called!: () => void
    const wasCalled = new Promise<void>((resolve) => {
      called = resolve
    })
    useChecker((request) => {
      signal = request.signal
      called()
      return new Promise(() => {})
    })
    const pending = runContentCheck(input)
    await wasCalled
    await vi.advanceTimersByTimeAsync(WAIT_MS - 1)
    expect(signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const out = await pending
    expect(out.decision).toBe("blocked")
    expect(signal!.aborted).toBe(true)
    expect(recorded()).toMatchObject({ checkError: "timed_out" })
  })

  it("the log names the failure in a short, redacted reason, never the checker's whole message", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker(async () => {
      throw new Error(`upstream said: ${"a quoted request text ".repeat(40)} https://example.test/secret.png`)
    })
    await runContentCheck(input)
    const line = String(error.mock.calls.at(-1)?.[0])
    expect(line).toContain(JOB)
    expect(line).not.toContain("https://example.test/secret.png")
    expect(line.length).toBeLessThan(400)
  })

  it("a cancelled job is not the checker's failure: the error goes on to the caller, with no record", async () => {
    useChecker(async () => {
      throw new JobCancelledError(JOB)
    })
    await expect(runContentCheck(input)).rejects.toBeInstanceOf(JobCancelledError)
    expect(mockRecord).not.toHaveBeenCalled()
  })

  it("nor is one the checker wrapped in an error of its own", async () => {
    useChecker(async () => {
      throw new Error("a task ended", { cause: new JobCancelledError(JOB) })
    })
    await expect(runContentCheck(input)).rejects.toBeInstanceOf(JobCancelledError)
    expect(mockRecord).not.toHaveBeenCalled()
  })
})

describe("a check that cannot answer, when the checker declares the run goes on", () => {
  it("a throw: the run goes on with its own texts, recorded as skipped with its error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker(async () => {
      throw new Error("checker broke")
    }, [], "continue")
    const out = await runContentCheck(input)
    expect(out).toMatchObject({ decision: "skipped", block: null, texts: ["first text", "second text"] })
    expect(recorded()).toMatchObject({ decision: "skipped", checkError: "threw", severe: false })
  })

  it("a malformed answer and a late one go on the same way", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    useChecker(async () => ({ outcome: "fine" }) as never, [], "continue")
    expect((await runContentCheck(input)).decision).toBe("skipped")
    expect(recorded()).toMatchObject({ decision: "skipped", checkError: "malformed" })

    vi.useFakeTimers()
    useChecker(() => new Promise(() => {}), [], "continue")
    const pending = runContentCheck(input)
    await vi.advanceTimersByTimeAsync(WAIT_MS)
    expect((await pending).decision).toBe("skipped")
    expect(recorded()).toMatchObject({ decision: "skipped", checkError: "timed_out" })
  })

  it("a severe answer still blocks: it is an answer, not a failure", async () => {
    useChecker(async () => ({ outcome: "fail", severe: true }), [], "continue")
    expect((await runContentCheck(input)).decision).toBe("blocked")
  })

  it("a cancelled job still goes on to the caller", async () => {
    useChecker(async () => {
      throw new JobCancelledError(JOB)
    }, [], "continue")
    await expect(runContentCheck(input)).rejects.toBeInstanceOf(JobCancelledError)
  })
})

describe("the tools a checker is handed", () => {
  it("load their module only when one is called, bound to the request's job and signal", async () => {
    const sampleVideoFrames = vi.fn(async () => ({ frames: [], durationSec: 1, dispose: async () => {} }))
    mockBuildTools.mockReturnValue({ sampleVideoFrames, runKieMarketTask: vi.fn() })
    let tools: ContentCheckTools | null = null
    useChecker(async (_request, t) => {
      tools = t
      return { outcome: "pass" }
    })
    await runContentCheck(input)
    expect(mockBuildTools).not.toHaveBeenCalled()
    await tools!.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })
    expect(mockBuildTools).toHaveBeenCalledOnce()
    expect(mockBuildTools.mock.calls[0]![0]).toMatchObject({ jobId: JOB })
    expect(sampleVideoFrames).toHaveBeenCalledOnce()
  })

  it("cacheSafeUrl answers at once: our own address past the cached copy, any other as it is", () => {
    expect(cacheSafeUrl("https://own.example.test/images/a.png")).toBe("https://own.example.test/images/a.png?fresh")
    expect(cacheSafeUrl("https://elsewhere.example.test/a.png")).toBe("https://elsewhere.example.test/a.png")
  })
})
