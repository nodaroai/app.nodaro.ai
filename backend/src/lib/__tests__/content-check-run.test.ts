/**
 * Running a content check (`lib/content-check-run.ts`, decided 2026-12-08):
 * inert with no checker, off unless the hook and the supplier are on, the
 * platform's mapping of every answer, what a throw, a malformed answer or no
 * answer within the checker's own wait does (as the checker declared), and
 * the texts a send point sends.
 * Every fixture is invented.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import type { ContentCheckSettings } from "../content-check-settings.js"

const state = vi.hoisted(() => ({ settings: null as unknown }))
const mockGetAppSettings = vi.hoisted(() => vi.fn(async () => ({ content_check_settings: state.settings })))
const mockRecord = vi.hoisted(() => vi.fn(async (_row: unknown) => "check-row-id" as string | null))
const mockBuildTools = vi.hoisted(() => vi.fn())
const mockStoreSent = vi.hoisted(() => vi.fn(async (_row: unknown) => true))


vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: mockGetAppSettings }))
vi.mock("@/lib/content-check-audit.js", () => ({ recordContentCheck: mockRecord }))
// The content guard's refusal record (a refusal is the only thing that writes it).
vi.mock("@/lib/job-policy-audit.js", () => ({ recordJobPolicyDecision: vi.fn(async () => undefined), hashGateSubject: () => "hash" }))
vi.mock("@/lib/content-check-sent-texts.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../content-check-sent-texts.js")>()),
  storeSentTexts: mockStoreSent,
}))
vi.mock("@/lib/content-check-tools.js", () => ({ buildContentCheckTools: mockBuildTools }))
vi.mock("@/lib/fetch-own-media.js", () => ({
  isOwnMediaUrl: (url: string) => url.startsWith("https://own.example.test/"),
  cacheBustedUrl: (url: string) => `${url}?fresh`,
}))

import { getMaxImagePromptChars, getMaxNegativePromptChars, getMaxVideoPromptChars, PROMPT_HARD_CEILING } from "@nodaro/shared/models"
import { clearContentChecker, CONTENT_CHECK_REPLACEMENT_MAX_UNITS, registerContentChecker, registerContentCheckTools, type ContentChecker, type ContentCheckItem, type ContentCheckRequest, type ContentCheckTools } from "../content-check.js"
import { cacheSafeUrl, checkSupplierRequest, runContentCheck, type ContentCheckInput, requestCheckedHere } from "../content-check-run.js"
import { JobCancelledError } from "../job-cancellation.js"
import { __flushContentGuardAuditForTests, clearContentGuard, registerContentGuard } from "../content-guard.js"
import { JobBlockedError } from "../job-policy.js"
import { isContentCheckBlocked } from "../content-check-send.js"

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
  suppliers: { alternateRoute: true, fal: true, replicate: true, kie: "off" },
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
  registerContentChecker({ id: "example-checker", settingFields, onFailure, maxWaitMs: WAIT_MS, suppliers: ["alternate-route", "fal", "replicate", "kie"], check })
}

const recorded = () => mockRecord.mock.calls.at(-1)![0] as Record<string, unknown>

// The run loads what fits a replacement to its send (the model catalog among it) on its first
// rewrite: loaded once here, so no single case pays for it.
beforeAll(async () => {
  await import("../content-check-fit.js")
}, scaledTimeout(60_000))

beforeEach(() => {
  // The host tools, as the plugin loader registers them beside the checker.
  registerContentCheckTools(async () => mockBuildTools)
  state.settings = on()
  mockGetAppSettings.mockClear()
  mockRecord.mockClear()
  mockBuildTools.mockReset()
  mockStoreSent.mockClear()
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
    state.settings = on({ suppliers: { alternateRoute: true, fal: true, replicate: false, kie: "off" } })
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

  // The default provider's own request mode (decided 2026-12-10): never the request hook's.
  it("a request to the default provider runs in its own mode; record never sends a replacement; its results never run", async () => {
    const modes: string[] = []
    useChecker(async (request) => {
      modes.push(request.mode)
      return { outcome: "pass" as const, replacementTexts: ["answered", undefined] }
    })
    const kie: ContentCheckInput = { ...input, supplier: "kie" }
    state.settings = on({ request: "off", suppliers: { alternateRoute: true, fal: true, replicate: true, kie: "enforce" } })
    expect(await runContentCheck(kie)).toMatchObject({ decision: "rewritten", texts: ["answered", "second text"] })
    state.settings = on({ request: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true, kie: "record" } })
    expect(await runContentCheck(kie)).toMatchObject({ decision: "would_rewrite", texts: ["first text", "second text"] })
    state.settings = on({ request: "enforce", result: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true, kie: "off" } })
    expect((await runContentCheck(kie)).decision).toBeNull()
    state.settings = on({ result: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true, kie: "enforce" } })
    expect((await runContentCheck({ ...kie, hook: "result" })).decision).toBeNull()
    expect(modes).toEqual(["enforce", "record"])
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
    expect(out).toEqual({ decision: "pass", texts: ["first text", "second text"], block: null, checkId: "check-row-id", mode: "record" })
    expect(recorded()).toMatchObject({ jobId: JOB, userId: USER, hook: "request", supplier: "replicate", mode: "record", decision: "pass", severe: false, textReplaced: null, checkError: null, record: null })
  })

  it("record: fail is would_block and the run goes on", async () => {
    useChecker(async () => ({ outcome: "fail", record: { level: "level-a", itemsChecked: 3 } }))
    const out = await runContentCheck(input)
    expect(out.decision).toBe("would_block")
    expect(out.block).toBeNull()
    expect(recorded()).toMatchObject({ decision: "would_block", record: { level: "level-a", itemsChecked: 3, categories: null } })
  })

  it("the record says what the item its worstItem points at was, from the items the check was asked about (migration 950)", async () => {
    useChecker(async () => ({ outcome: "fail", record: { level: "level-a", worstItem: 1 } }))
    await runContentCheck(input)
    expect(recorded()).toMatchObject({ record: { worstItem: 1 }, decidingItem: { kind: "image", role: "frame" } })
    // No item named, an item the request did not have, or no record at all: none.
    useChecker(async () => ({ outcome: "fail", record: { level: "level-a" } }))
    await runContentCheck(input)
    expect(recorded().decidingItem).toBeNull()
    useChecker(async () => ({ outcome: "fail", record: { level: "level-a", worstItem: 9 } }))
    await runContentCheck(input)
    expect(recorded()).toMatchObject({ record: { worstItem: 9 }, decidingItem: null })
    useChecker(async () => ({ outcome: "pass" }))
    await runContentCheck(input)
    expect(recorded().decidingItem).toBeNull()
  })

  it("severe blocks, with the platform's words for the hook", async () => {
    useChecker(async () => ({ outcome: "fail", severe: true }))
    const request = await runContentCheck(input)
    expect(request.block).toEqual({ message: "This request isn't allowed under our content rules.", reason: "content-check", mode: "record", severe: true, fromCheckError: false })
    const result = await runContentCheck({ ...input, hook: "result" })
    expect(result.block).toEqual({ message: "This result was blocked by our content rules.", reason: "content-check", mode: "record", severe: true, fromCheckError: false })
    expect(recorded()).toMatchObject({ decision: "blocked", severe: true })
  })

  it("record: a replacement is would_rewrite, and the original texts are what is sent", async () => {
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", undefined] }))
    const out = await checkSupplierRequest({ supplier: "fal", jobId: JOB, userId: USER, model: null, jobType: null, items })
    expect(out.texts).toEqual(["first text", "second text"])
    expect(out.decision).toBe("would_rewrite")
    expect(recorded()).toMatchObject({ hook: "request", supplier: "fal", decision: "would_rewrite", textReplaced: false })
  })

  it("identifies incomplete checks caused by the checker deadline", async () => {
    useChecker(async () => ({ outcome: "skipped", record: { skipReason: "partial:0/3", categories: ["timed-out"] } }))
    expect(await runContentCheck(input)).toMatchObject({ decision: "skipped", timedOut: true })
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

  it("record: a replacement keeps no text anywhere", async () => {
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", undefined] }))
    await runContentCheck(input)
    expect(mockStoreSent).not.toHaveBeenCalled()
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

describe("enforce", () => {
  beforeEach(() => {
    state.settings = on({ request: "enforce", result: "enforce" })
  })

  it("the checker is told the mode", async () => {
    let asked: ContentCheckRequest | null = null
    useChecker(async (request) => {
      asked = request
      return { outcome: "pass" }
    })
    await runContentCheck(input)
    expect(asked).toMatchObject({ mode: "enforce" })
  })

  it("a fail stops a request with the request's sentence, recorded as blocked under enforce, keeping no text", async () => {
    useChecker(async () => ({ outcome: "fail", record: { level: "level-a" } }))
    const out = await runContentCheck(input)
    expect(out).toEqual({
      decision: "blocked",
      texts: ["first text", "second text"],
      block: { message: "This request isn't allowed under our content rules.", reason: "content-check", mode: "enforce", severe: false, fromCheckError: false },
      checkId: "check-row-id",
      mode: "enforce",
    })
    expect(recorded()).toMatchObject({ hook: "request", mode: "enforce", decision: "blocked", severe: false, textReplaced: null, checkError: null })
    expect(mockStoreSent).not.toHaveBeenCalled()
  })

  it("a fail stops a result with the result's sentence", async () => {
    useChecker(async () => ({ outcome: "fail" }))
    const out = await runContentCheck({ ...input, hook: "result", items: [{ kind: "image", role: "imageUrl", url: "https://example.test/out.png" }] })
    expect(out.block).toEqual({ message: "This result was blocked by our content rules.", reason: "content-check", mode: "enforce", severe: false, fromCheckError: false })
    expect(recorded()).toMatchObject({ hook: "result", mode: "enforce", decision: "blocked" })
  })

  it("a replacement is the texts the send point sends, recorded as rewritten, and what was sent is kept for admins under the check's record", async () => {
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", undefined] }))
    const out = await checkSupplierRequest({ supplier: "alternate-route", jobId: JOB, userId: USER, model: "model-a", jobType: "type-b", items })
    expect(out).toEqual({ decision: "rewritten", texts: ["other text", "second text"], block: null, checkId: "check-row-id", mode: "enforce" })
    expect(recorded()).toMatchObject({ hook: "request", supplier: "alternate-route", mode: "enforce", decision: "rewritten", textReplaced: true })
    expect(mockStoreSent).toHaveBeenCalledOnce()
    expect(mockStoreSent).toHaveBeenCalledWith({
      checkId: "check-row-id",
      jobId: JOB,
      texts: [
        { role: "prompt", text: "other text", replaced: true, cut: false },
        { role: "extra", text: "second text", replaced: false, cut: false },
      ],
    })
    // The items the send point passed are not changed: the job keeps its own text.
    expect(items[0]).toEqual({ kind: "text", role: "prompt", text: "first text" })
  })

  it("the sent texts are kept after the record, so they name its row", async () => {
    const order: string[] = []
    mockRecord.mockImplementationOnce(async () => {
      order.push("record")
      return "check-row-id"
    })
    mockStoreSent.mockImplementationOnce(async () => {
      order.push("store")
      return true
    })
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", undefined] }))
    await runContentCheck(input)
    expect(order).toEqual(["record", "store"])
  })

  it("texts that could not be kept never stop the send: the decision and the texts stand", async () => {
    mockStoreSent.mockResolvedValueOnce(false)
    useChecker(async () => ({ outcome: "pass", replacementTexts: [undefined, "other second"] }))
    expect(await runContentCheck(input)).toMatchObject({ decision: "rewritten", texts: ["first text", "other second"], block: null })
  })

  it("a pass, a skip, and a would-rewrite with no text keep nothing", async () => {
    for (const answer of [{ outcome: "pass" as const }, { outcome: "skipped" as const }, { outcome: "pass" as const, wouldReplaceText: true }]) {
      useChecker(async () => answer)
      const out = await runContentCheck(input)
      expect(out.block).toBeNull()
      expect(out.texts).toEqual(["first text", "second text"])
    }
    expect(mockStoreSent).not.toHaveBeenCalled()
  })

  it("a check that cannot answer does what the checker declared, as in record", async () => {
    useChecker(async () => {
      throw new Error("checker down")
    }, [], "continue")
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await runContentCheck(input)).toMatchObject({ decision: "skipped", block: null, texts: ["first text", "second text"] })
    expect(recorded()).toMatchObject({ mode: "enforce", decision: "skipped", checkError: "threw" })
  })
})

/**
 * A replacement text goes through what the request's own text goes through
 * before it is sent: cut to the length the send's model takes, and asked of
 * the content guard. A replacement longer than any prompt the platform takes
 * is an answer the platform does not read.
 */
describe("enforce: a replacement is made what the request's own text is", () => {
  const sendItems: ContentCheckItem[] = [
    { kind: "text", role: "prompt", text: "first text" },
    { kind: "text", role: "negative_prompt", text: "second text" },
  ]
  const send = (over: Partial<ContentCheckInput> = {}): ContentCheckInput => ({
    ...input,
    items: sendItems,
    textFields: ["prompt", "negative_prompt"],
    kind: "video",
    ...over,
  })

  beforeEach(() => {
    state.settings = on({ request: "enforce" })
  })

  afterEach(async () => {
    await __flushContentGuardAuditForTests()
    clearContentGuard()
  })

  it("a video send's replacement is cut where its model's prompt is cut, and a negative prompt's at the negative cap", async () => {
    const cap = getMaxVideoPromptChars("model-a")
    const negativeCap = getMaxNegativePromptChars("model-a")
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["y".repeat(cap + 50), "n".repeat(negativeCap + 9)] }))
    const out = await runContentCheck(send())
    expect(out.texts).toEqual(["y".repeat(cap), "n".repeat(negativeCap)])
    expect(out.decision).toBe("rewritten")
  })

  it("an image send's replacement is cut as its own prompt is (ending in ...), never inside a pair", async () => {
    const cap = getMaxImagePromptChars("model-a")
    const long = `${"z".repeat(cap - 4)}\u{1F600}${"z".repeat(20)}`
    useChecker(async () => ({ outcome: "pass", replacementTexts: [long, undefined] }))
    const out = await runContentCheck(send({ kind: "image" }))
    expect(out.texts[0]).toBe(`${"z".repeat(cap - 4)}...`)
    expect(out.texts[0]!.length).toBeLessThanOrEqual(cap)
  })

  it("the kind is the model's in the catalog when the send does not say it", async () => {
    const model = "seedance-2"
    const cap = getMaxVideoPromptChars(model)
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["w".repeat(cap + 1), undefined] }))
    expect((await runContentCheck(send({ kind: null, model }))).texts[0]).toHaveLength(cap)
  })

  it("a text inside a list is cut to its own declared limit; a shot's prompt, which declares none, to its model's prompt limit", async () => {
    const items: ContentCheckItem[] = [
      { kind: "text", role: "prompt", text: "the whole prompt" },
      { kind: "text", role: "description", text: "a red fox" },
      { kind: "text", role: "prompt", text: "shot one" },
    ]
    const promptCap = getMaxVideoPromptChars("model-a")
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["p".repeat(promptCap + 5), "d".repeat(500), "s".repeat(500)] }))
    const out = await runContentCheck(send({
      items,
      textFields: ["prompt", "elements[].description", "multi_prompt[].prompt"],
      textCaps: [undefined, 100, undefined],
    }))
    // The whole prompt at its model's limit; a subject's description at its own 100; a shot's prompt,
    // with no limit of its own declared anywhere, at its model's prompt limit (never its original's length).
    expect(out.texts).toEqual(["p".repeat(promptCap), "d".repeat(100), "s".repeat(Math.min(500, promptCap))])
  })

  // A replacement the send cannot carry is unreadable, never "no replacement" (decided 2026-12-10).
  describe("a replacement fitted back to its text, or blank", () => {
    const girl = (over: Partial<ContentCheckInput> = {}) => send({
      items: [{ kind: "text", role: "prompt", text: "a girl" }],
      textFields: ["prompt"],
      ...over,
    })

    it("growth within the cap is sent whole", async () => {
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["a girl, adult"] }))
      expect(await runContentCheck(girl())).toMatchObject({ decision: "rewritten", texts: ["a girl, adult"], block: null })
    })

    it("a cut that would restore the original is unreadable: what the checker declares a check that cannot answer does", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {})
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["a girl, adult"] }))
      const out = await runContentCheck(girl({ textCaps: [6] }))
      expect(out).toMatchObject({ decision: "blocked", texts: ["a girl"], block: { fromCheckError: true, mode: "enforce" } })
      expect(recorded()).toMatchObject({ checkError: "malformed", textReplaced: null })
      expect(mockStoreSent).not.toHaveBeenCalled()
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["a girl, adult"] }), [], "continue")
      expect(await runContentCheck(girl({ textCaps: [6] }))).toMatchObject({ decision: "skipped", texts: ["a girl"], block: null })
    })

    it("a blank replacement (empty or whitespace only) is malformed", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {})
      for (const blank of ["", "   ", "\n\t"]) {
        useChecker(async () => ({ outcome: "pass", replacementTexts: [blank] }))
        expect(await runContentCheck(girl()), JSON.stringify(blank)).toMatchObject({ decision: "blocked", block: { fromCheckError: true } })
        expect(recorded()).toMatchObject({ checkError: "malformed" })
      }
    })

    it("record applies nothing: a blank replacement is no rewrite, a cut one still recorded as one", async () => {
      state.settings = on({ request: "record" })
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["   "] }))
      expect(await runContentCheck(girl())).toMatchObject({ decision: "pass", texts: ["a girl"] })
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["a girl, adult"] }))
      expect(await runContentCheck(girl({ textCaps: [6] }))).toMatchObject({ decision: "pass", texts: ["a girl"] })
    })
  })

  // A text that is read but never replaced (decided 2026-12-10): a subject's name.
  describe("a text never replaced", () => {
    const named = (over: Partial<ContentCheckInput> = {}) => send({
      items: [{ kind: "text", role: "prompt", text: "first text" }, { kind: "text", role: "name", text: "Ada" }],
      textFields: ["prompt", "elements[].name"],
      fixedTexts: [false, true],
      ...over,
    })

    it("enforce: an answer that would replace it refuses the request, recorded as blocked, keeping no text", async () => {
      useChecker(async () => ({ outcome: "pass", replacementTexts: [undefined, "Someone"] }))
      const out = await runContentCheck(named())
      expect(out).toMatchObject({ decision: "blocked", texts: ["first text", "Ada"], block: { message: "This request isn't allowed under our content rules.", reason: "content-check", mode: "enforce", fromCheckError: false } })
      expect(recorded()).toMatchObject({ mode: "enforce", decision: "blocked", textReplaced: false })
      expect(mockStoreSent).not.toHaveBeenCalled()
    })

    it("enforce: a replaced prompt beside a name left as it is is applied", async () => {
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", "Ada"] }))
      expect(await runContentCheck(named())).toMatchObject({ decision: "rewritten", texts: ["other text", "Ada"], block: null })
    })

    it("record: recorded as today, the request's own texts sent", async () => {
      state.settings = on({ request: "record" })
      useChecker(async () => ({ outcome: "pass", replacementTexts: ["other text", "Someone"] }))
      expect(await runContentCheck(named())).toMatchObject({ decision: "would_rewrite", texts: ["first text", "Ada"], block: null })
    })
  })

  it("a send of no known kind keeps the replacement as it came (within the answer's own bound)", async () => {
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["v".repeat(25_000), undefined] }))
    expect((await runContentCheck(send({ kind: null, model: "model-a" }))).texts[0]).toHaveLength(25_000)
  })

  it("a replacement longer than any prompt the platform takes is a malformed answer: what the checker declared (here, a block)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(CONTENT_CHECK_REPLACEMENT_MAX_UNITS).toBe(PROMPT_HARD_CEILING)
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["x".repeat(CONTENT_CHECK_REPLACEMENT_MAX_UNITS + 1), undefined] }))
    const out = await runContentCheck(send())
    // A block that is the check failing, never its answer: a result blocked so is refunded (content-check-charge.ts).
    expect(out).toMatchObject({ decision: "blocked", block: { reason: "content-check", mode: "enforce", severe: false, fromCheckError: true } })
    expect(recorded()).toMatchObject({ checkError: "malformed", textReplaced: null })
    expect(mockStoreSent).not.toHaveBeenCalled()
  })

  it("record: an oversize replacement is read as any other (recorded would_rewrite), and the run goes on with its own text", async () => {
    state.settings = on({ request: "record" })
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["x".repeat(CONTENT_CHECK_REPLACEMENT_MAX_UNITS + 1), undefined] }))
    const out = await runContentCheck(send())
    expect(out).toMatchObject({ decision: "would_rewrite", block: null, texts: ["first text", "second text"] })
    expect(recorded()).toMatchObject({ mode: "record", decision: "would_rewrite", checkError: null, textReplaced: false })
    expect(mockStoreSent).not.toHaveBeenCalled()
  })

  it("the texts it would be sent with are asked of the content guard: a refusal is recorded as a block, stops the send, and keeps nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    registerContentGuard({
      id: "example-guard",
      proveReady: () => true,
      check: (subject) => (subject.texts.some((t) => t.includes("forbidden-pair")) ? { refused: true, reason: "example-refusal" } : { refused: false }),
    })
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["a forbidden-pair here", undefined] }))
    const err = await runContentCheck(send()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JobBlockedError)
    expect(isContentCheckBlocked(err)).toBe(false)
    // Recorded as what happened to it: refused, never sent with the answered texts.
    expect(recorded()).toMatchObject({ hook: "request", mode: "enforce", decision: "blocked", textReplaced: false })
    expect(mockStoreSent).not.toHaveBeenCalled()
  })

  it("the guard passing the answered texts changes nothing", async () => {
    registerContentGuard({ id: "example-guard", proveReady: () => true, check: () => ({ refused: false }) })
    useChecker(async () => ({ outcome: "pass", replacementTexts: ["calm text", undefined] }))
    expect((await runContentCheck(send())).texts).toEqual(["calm text", "second text"])
    expect(mockStoreSent).toHaveBeenCalledOnce()
  })

  it("the guard is not asked when nothing was replaced", async () => {
    const check = vi.fn(() => ({ refused: true as const, reason: "example-refusal" }))
    registerContentGuard({ id: "example-guard", proveReady: () => true, check })
    useChecker(async () => ({ outcome: "pass" }))
    await runContentCheck(send())
    expect(check).not.toHaveBeenCalled()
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
    expect(out.timedOut).toBe(true)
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
