/**
 * The content check's registry and its pure rules (`lib/content-check.ts`,
 * decided 2026-12-08): how a checker is registered, how its declared settings
 * are read, how an answer is read, and THE mapping from an answer to what
 * happens under a mode. Every fixture is invented.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  adoptPluginContentChecker,
  CONTENT_CHECK_ACTIVE_MODES,
  CONTENT_CHECK_BACKSTOP_MS,
  CONTENT_CHECK_MIN_WAIT_MS,
  CONTENT_CHECK_SETTING_MODES,
  cleanContentCheckRecord,
  clearContentChecker,
  contentCheckerProblem,
  contentCheckWaitMs,
  decideContentCheck,
  failedCheckVerdict,
  getContentChecker,
  hasContentChecker,
  isContentCheckSettingMode,
  readContentCheckAnswer,
  readSettingFields,
  registerContentChecker,
  resolveCheckerSettings,
  textsOf,
  type ContentCheckSettingField,
  type ContentChecker,
} from "../content-check.js"

const pass = async () => ({ outcome: "pass" as const })
const checker = (over: Partial<ContentChecker> = {}): ContentChecker => ({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, check: pass, ...over })

afterEach(() => {
  clearContentChecker()
  vi.restoreAllMocks()
})

describe("modes", () => {
  it("record is the only mode a hook runs in today; enforce is not accepted yet", () => {
    expect(CONTENT_CHECK_ACTIVE_MODES).toEqual(["record"])
    expect(CONTENT_CHECK_SETTING_MODES).toEqual(["off", "record"])
    expect(isContentCheckSettingMode("enforce")).toBe(false)
    expect(isContentCheckSettingMode("record")).toBe(true)
    expect(isContentCheckSettingMode("off")).toBe(true)
    expect(isContentCheckSettingMode(1)).toBe(false)
  })
})

describe("the registry", () => {
  it("is empty until a checker is registered", () => {
    expect(getContentChecker()).toBeNull()
    expect(hasContentChecker()).toBe(false)
  })

  it("registers a checker and clears it", () => {
    registerContentChecker(checker())
    expect(hasContentChecker()).toBe(true)
    expect(getContentChecker()?.id).toBe("example-checker")
    clearContentChecker()
    expect(getContentChecker()).toBeNull()
  })

  it("a later checker replaces an earlier one", () => {
    registerContentChecker(checker({ id: "first" }))
    registerContentChecker(checker({ id: "second" }))
    expect(getContentChecker()?.id).toBe("second")
  })

  it("refuses one that cannot run", () => {
    expect(contentCheckerProblem(null)).toBe("is not an object")
    expect(contentCheckerProblem({ id: "Bad Id", check: pass })).toBe("has no valid id")
    expect(contentCheckerProblem({ id: "ok-id" })).toBe("has no check function")
    expect(contentCheckerProblem(checker())).toBeNull()
    expect(() => registerContentChecker(checker({ id: "" }))).toThrow(/content checker has no valid id/)
  })

  it("refuses one that does not say what a check that cannot answer does, or how long to wait", () => {
    const { onFailure: _onFailure, ...noEffect } = checker()
    expect(contentCheckerProblem(noEffect)).toMatch(/onFailure/)
    expect(contentCheckerProblem(checker({ onFailure: "maybe" as never }))).toMatch(/onFailure/)
    const { maxWaitMs: _maxWaitMs, ...noWait } = checker()
    expect(contentCheckerProblem(noWait)).toMatch(/maxWaitMs/)
    for (const maxWaitMs of [1.5, Number.NaN, Number.POSITIVE_INFINITY, "60000" as never]) {
      expect(contentCheckerProblem(checker({ maxWaitMs }))).toMatch(/maxWaitMs/)
    }
    expect(contentCheckerProblem(checker({ onFailure: "continue" }))).toBeNull()
    expect(() => registerContentChecker(noWait as ContentChecker)).toThrow(/maxWaitMs/)
  })

  it("keeps the checker's own failure effect, and its wait within range", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    registerContentChecker(checker({ onFailure: "continue", maxWaitMs: 45_000 }))
    expect(getContentChecker()).toMatchObject({ onFailure: "continue", maxWaitMs: 45_000 })
    expect(warn).not.toHaveBeenCalled()
    registerContentChecker(checker({ maxWaitMs: 10 }))
    expect(getContentChecker()?.maxWaitMs).toBe(CONTENT_CHECK_MIN_WAIT_MS)
    registerContentChecker(checker({ maxWaitMs: CONTENT_CHECK_BACKSTOP_MS * 2 }))
    expect(getContentChecker()?.maxWaitMs).toBe(CONTENT_CHECK_BACKSTOP_MS)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(contentCheckWaitMs(-5)).toBe(CONTENT_CHECK_MIN_WAIT_MS)
  })

  it("the registered checker calls the plugin's check", async () => {
    const check = vi.fn(pass)
    registerContentChecker(checker({ check }))
    await getContentChecker()!.check({} as never, {} as never)
    expect(check).toHaveBeenCalledOnce()
  })

  it("the loader's entry: undefined clears, a broken one is refused with a log and clears, a good one registers", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(adoptPluginContentChecker(checker())).toBe(true)
    expect(hasContentChecker()).toBe(true)
    expect(adoptPluginContentChecker(undefined)).toBe(false)
    expect(hasContentChecker()).toBe(false)
    registerContentChecker(checker())
    expect(adoptPluginContentChecker({ id: "x" })).toBe(false)
    expect(hasContentChecker()).toBe(false)
    expect(warn).toHaveBeenCalled()
  })
})

describe("the checker's declared settings", () => {
  const fields: ContentCheckSettingField[] = [
    { key: "alpha", label: "Alpha", kind: "number", min: 1, max: 9, integer: true, default: 3 },
    { key: "beta", label: "Beta", kind: "select", options: [{ value: "one", label: "One" }, { value: "two", label: "Two" }], default: "one" },
    { key: "gamma", label: "Gamma", kind: "boolean", default: false },
  ]

  it("keeps well-formed fields", () => {
    expect(readSettingFields("example-checker", fields)).toEqual(fields)
  })

  it("drops a malformed field, a default that does not fit, and a repeated key, each with a log", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const kept = readSettingFields("example-checker", [
      fields[0],
      { key: "delta", label: "Delta", kind: "number", min: 1, max: 9, default: 12 },
      { key: "alpha", label: "Again", kind: "boolean", default: true },
      { key: "9bad", label: "Bad key", kind: "boolean", default: true },
      { label: "No kind" },
      "not an object",
    ])
    expect(kept.map((f) => f.key)).toEqual(["alpha"])
    expect(warn).toHaveBeenCalledTimes(5)
  })

  it("a list that is not a list is no settings", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(readSettingFields("example-checker", undefined)).toEqual([])
  })

  it("registration keeps only the fields that can be read", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    registerContentChecker(checker({ settingFields: [fields[2]!, { key: "x", label: "X", kind: "select", options: [], default: "" } as never] }))
    expect(getContentChecker()!.settingFields).toEqual([fields[2]])
  })

  it("a run's settings: each declared field's saved value when it fits, else its default; nothing undeclared", () => {
    expect(resolveCheckerSettings(fields, { alpha: 7, beta: "two", gamma: true, extra: "kept out" })).toEqual({ alpha: 7, beta: "two", gamma: true })
    expect(resolveCheckerSettings(fields, { alpha: 10, beta: "three", gamma: "yes" })).toEqual({ alpha: 3, beta: "one", gamma: false })
    expect(resolveCheckerSettings(fields, { alpha: 2.5 })).toEqual({ alpha: 3, beta: "one", gamma: false })
    expect(resolveCheckerSettings(fields, {})).toEqual({ alpha: 3, beta: "one", gamma: false })
  })
})

describe("reading an answer", () => {
  it("reads the shapes the contract allows", () => {
    expect(readContentCheckAnswer({ outcome: "pass" }, 0)).toEqual({ outcome: "pass" })
    expect(readContentCheckAnswer({ outcome: "fail", severe: true, record: { level: "x" } }, 1)).toMatchObject({ outcome: "fail", severe: true, record: { level: "x" } })
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: ["a", null, undefined] }, 3)?.replacementTexts).toEqual(["a", null, undefined])
  })

  it("answers null for any other shape (which blocks)", () => {
    expect(readContentCheckAnswer(undefined, 0)).toBeNull()
    expect(readContentCheckAnswer({ outcome: "maybe" }, 0)).toBeNull()
    expect(readContentCheckAnswer({ outcome: "pass", severe: "yes" }, 0)).toBeNull()
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: [""] }, 1)).toBeNull()
  })

  it("a replacement list must have one entry per text item", () => {
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: ["a"] }, 2)).toBeNull()
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: ["a", "b", "c"] }, 2)).toBeNull()
  })
})

describe("THE mapping from an answer to what happens", () => {
  const texts = ["first text", "second text"]
  const items = [
    { kind: "text" as const, role: "prompt", text: "first text" },
    { kind: "image" as const, role: "frame", url: "https://example.test/a.png" },
    { kind: "text" as const, role: "extra", text: "second text" },
  ]

  it("takes the text items' texts in order", () => {
    expect(textsOf(items)).toEqual(texts)
  })

  it("record: pass passes", () => {
    expect(decideContentCheck("record", { outcome: "pass" }, texts)).toEqual({ decision: "pass", block: false, texts, textReplaced: null })
  })

  it("record: fail is recorded as a block that would have happened, and the run goes on", () => {
    expect(decideContentCheck("record", { outcome: "fail" }, texts)).toEqual({ decision: "would_block", block: false, texts, textReplaced: null })
  })

  it("record: skipped is recorded and the run goes on", () => {
    expect(decideContentCheck("record", { outcome: "skipped" }, texts)).toEqual({ decision: "skipped", block: false, texts, textReplaced: null })
  })

  it("severe blocks whatever the outcome", () => {
    for (const outcome of ["pass", "fail", "skipped"] as const) {
      expect(decideContentCheck("record", { outcome, severe: true }, texts)).toEqual({ decision: "blocked", block: true, texts, textReplaced: null })
    }
  })

  it("record: a replacement is recorded as one that would have been made, and the original texts are sent", () => {
    expect(decideContentCheck("record", { outcome: "pass", replacementTexts: [undefined, "other text"] }, texts)).toEqual({
      decision: "would_rewrite",
      block: false,
      texts,
      textReplaced: false,
    })
  })

  it("record: a checker that says it would replace, sending no text, is recorded the same way", () => {
    expect(decideContentCheck("record", { outcome: "pass", wouldReplaceText: true }, texts)).toMatchObject({ decision: "would_rewrite", textReplaced: false, texts })
  })

  it("a replacement equal to the text it replaces is no replacement", () => {
    expect(decideContentCheck("record", { outcome: "pass", replacementTexts: ["first text", null] }, texts)).toMatchObject({ decision: "pass", textReplaced: null })
  })

  it("a replacement is read only with pass", () => {
    expect(decideContentCheck("record", { outcome: "fail", replacementTexts: ["x", "y"] }, texts)).toMatchObject({ decision: "would_block", texts, textReplaced: null })
    expect(decideContentCheck("record", { outcome: "skipped", replacementTexts: ["x", "y"] }, texts)).toMatchObject({ decision: "skipped", texts, textReplaced: null })
  })

  it("a check with no usable answer does what the checker declared, with the request's own texts either way", () => {
    expect(failedCheckVerdict("block", texts)).toEqual({ decision: "blocked", block: true, texts, textReplaced: null })
    expect(failedCheckVerdict("continue", texts)).toEqual({ decision: "skipped", block: false, texts, textReplaced: null })
  })
})

describe("the checker's record, as stored", () => {
  it("keeps each field of its kind", () => {
    expect(
      cleanContentCheckRecord({
        level: "level-a",
        checkerVerdict: "block",
        categories: ["c1", "cat:c2"],
        signals: { "s.one": 0.42, s2: "v-b", s3: 31 },
        itemsChecked: 4,
        worstItem: 2,
        checkerVersion: "v9.1",
        providerCredits: 1.5,
        skipReason: "reason/e",
      }),
    ).toEqual({
      level: "level-a",
      checkerVerdict: "block",
      categories: ["c1", "cat:c2"],
      signals: { "s.one": 0.42, s2: "v-b", s3: 31 },
      itemsChecked: 4,
      worstItem: 2,
      checkerVersion: "v9.1",
      providerCredits: 1.5,
      skipReason: "reason/e",
    })
  })

  it("nulls a field the table would refuse, or that is not of its kind", () => {
    const clean = cleanContentCheckRecord({
      level: 5,
      checkerVerdict: "",
      categories: ["ok", 3, ""],
      itemsChecked: 2.5,
      worstItem: -3,
      providerCredits: Number.POSITIVE_INFINITY,
      skipReason: "r".repeat(500),
    })
    expect(clean).toMatchObject({ level: null, checkerVerdict: null, categories: ["ok"], signals: null, itemsChecked: null, worstItem: null, providerCredits: null, skipReason: null })
    expect(cleanContentCheckRecord("not a record")).toMatchObject({ level: null, categories: null, signals: null })
    expect(cleanContentCheckRecord({ categories: Array.from({ length: 50 }, (_, i) => `c${i}`) }).categories).toHaveLength(32)
  })

  it("the verdict is pass or block, nothing else", () => {
    for (const checkerVerdict of ["Pass", "fail", "would_block", "pass ", 1]) {
      expect(cleanContentCheckRecord({ checkerVerdict }).checkerVerdict).toBeNull()
    }
    expect(cleanContentCheckRecord({ checkerVerdict: "pass" }).checkerVerdict).toBe("pass")
  })

  it("drops every word that is not a short slug, never cutting one to fit: no text or address is stored", () => {
    const clean = cleanContentCheckRecord({
      level: "High",
      categories: ["ok", "two words", "https://example.test/a.png", "x".repeat(65), "x".repeat(64)],
      checkerVersion: "v 2",
      skipReason: "a sentence. with words",
    })
    expect(clean).toMatchObject({ level: null, checkerVersion: null, skipReason: null })
    expect(clean.categories).toEqual(["ok", "x".repeat(64)])
    expect(cleanContentCheckRecord({ level: "a/b" }).level).toBeNull()
    expect(cleanContentCheckRecord({ skipReason: "a/b" }).skipReason).toBe("a/b")
  })

  it("takes NUL out before it reads a word", () => {
    expect(cleanContentCheckRecord({ level: "lo\u0000w", categories: ["\u0000"] })).toMatchObject({ level: "low", categories: null })
  })

  it("keeps a signal only when its key is a slug and its value a finite number or a slug, each judged on its own, at most 16", () => {
    const clean = cleanContentCheckRecord({
      signals: {
        good: 1,
        "Bad Key": 2,
        nan: Number.NaN,
        inf: Number.NEGATIVE_INFINITY,
        sentence: "two words",
        url: "https://example.test",
        nested: { a: 1 },
        flag: true,
        word: "w-1",
      },
    })
    expect(clean.signals).toEqual({ good: 1, word: "w-1" })
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]))
    expect(Object.keys(cleanContentCheckRecord({ signals: { "Bad Key": 0, ...many } }).signals ?? {})).toHaveLength(16)
    expect(cleanContentCheckRecord({ signals: [1, 2] }).signals).toBeNull()
    expect(cleanContentCheckRecord({ signals: { "Bad Key": 1 } }).signals).toBeNull()
  })
})
