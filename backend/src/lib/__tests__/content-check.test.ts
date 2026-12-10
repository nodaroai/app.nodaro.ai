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
  CONTENT_CHECK_REPLACEMENT_MAX_UNITS,
  CONTENT_CHECK_MIN_WAIT_MS,
  CONTENT_CHECK_SETTING_MODES,
  cleanContentCheckRecord,
  clearContentChecker,
  CONTENT_CHECKER_DEFAULT_SUPPLIERS,
  contentCheckerServes,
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
  it("a hook runs in record or enforce, and is set to off or one of them; nothing else is a mode", () => {
    expect(CONTENT_CHECK_ACTIVE_MODES).toEqual(["record", "enforce"])
    expect(CONTENT_CHECK_SETTING_MODES).toEqual(["off", "record", "enforce"])
    expect(isContentCheckSettingMode("enforce")).toBe(true)
    expect(isContentCheckSettingMode("record")).toBe(true)
    expect(isContentCheckSettingMode("off")).toBe(true)
    expect(isContentCheckSettingMode("Enforce")).toBe(false)
    expect(isContentCheckSettingMode("block")).toBe(false)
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

// The suppliers a checker judges (decided 2026-12-10): it is never asked about one it does not list.
describe("the suppliers a checker judges", () => {
  it("one that lists none judges the three it always has, never the default provider", () => {
    registerContentChecker(checker())
    expect(getContentChecker()!.suppliers).toEqual(CONTENT_CHECKER_DEFAULT_SUPPLIERS)
    expect(CONTENT_CHECKER_DEFAULT_SUPPLIERS).toEqual(["alternate-route", "fal", "replicate"])
    expect(contentCheckerServes("fal")).toBe(true)
    expect(contentCheckerServes("kie")).toBe(false)
  })

  it("one that lists them judges those only, once each, in its order", () => {
    registerContentChecker(checker({ suppliers: ["kie", "fal", "kie"] }))
    expect(getContentChecker()!.suppliers).toEqual(["kie", "fal"])
    expect(contentCheckerServes("kie")).toBe(true)
    expect(contentCheckerServes("replicate")).toBe(false)
    expect(contentCheckerServes("alternate-route")).toBe(false)
  })

  it("a supplier this build does not know is dropped with a log; a list in another shape is the default three", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    registerContentChecker(checker({ suppliers: ["kie", "elsewhere"] as never }))
    expect(getContentChecker()!.suppliers).toEqual(["kie"])
    registerContentChecker(checker({ suppliers: "kie" as never }))
    expect(getContentChecker()!.suppliers).toEqual(CONTENT_CHECKER_DEFAULT_SUPPLIERS)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it("an empty list reads as none listed (the default three); one of only unknown suppliers judges none; with no checker, nothing is judged", () => {
    registerContentChecker(checker({ suppliers: [] }))
    expect(getContentChecker()!.suppliers).toEqual(CONTENT_CHECKER_DEFAULT_SUPPLIERS)
    expect(contentCheckerServes("fal")).toBe(true)
    expect(contentCheckerServes("kie")).toBe(false)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    registerContentChecker(checker({ suppliers: ["elsewhere"] as never }))
    for (const s of ["alternate-route", "fal", "replicate", "kie"] as const) expect(contentCheckerServes(s)).toBe(false)
    clearContentChecker()
    expect(contentCheckerServes("fal")).toBe(false)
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
    expect(readContentCheckAnswer({ outcome: "pass" }, 0, "enforce")).toEqual({ outcome: "pass" })
    expect(readContentCheckAnswer({ outcome: "fail", severe: true, record: { level: "x" } }, 1, "enforce")).toMatchObject({ outcome: "fail", severe: true, record: { level: "x" } })
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: ["a", null, undefined] }, 3, "enforce")?.replacementTexts).toEqual(["a", null, undefined])
  })

  it("answers null for any other shape (which blocks)", () => {
    expect(readContentCheckAnswer(undefined, 0, "enforce")).toBeNull()
    expect(readContentCheckAnswer({ outcome: "maybe" }, 0, "enforce")).toBeNull()
    expect(readContentCheckAnswer({ outcome: "pass", severe: "yes" }, 0, "enforce")).toBeNull()
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: [""] }, 1, "enforce")).toBeNull()
  })

  it("an oversize replacement is not read under a mode that sends it; a mode that sends the request's own text reads it", () => {
    const long = "x".repeat(CONTENT_CHECK_REPLACEMENT_MAX_UNITS + 1)
    const answer = { outcome: "pass", replacementTexts: [long] }
    expect(readContentCheckAnswer(answer, 1, "enforce")).toBeNull()
    expect(readContentCheckAnswer(answer, 1, "record")?.replacementTexts).toEqual([long])
    // At the bound, both read it.
    const atBound = { outcome: "pass", replacementTexts: ["x".repeat(CONTENT_CHECK_REPLACEMENT_MAX_UNITS)] }
    expect(readContentCheckAnswer(atBound, 1, "enforce")).not.toBeNull()
  })

  it("a replacement list must have one entry per text item", () => {
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: ["a"] }, 2, "enforce")).toBeNull()
    expect(readContentCheckAnswer({ outcome: "pass", replacementTexts: ["a", "b", "c"] }, 2, "enforce")).toBeNull()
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

  it("enforce: pass passes", () => {
    expect(decideContentCheck("enforce", { outcome: "pass" }, texts)).toEqual({ decision: "pass", block: false, texts, textReplaced: null })
  })

  it("enforce: fail stops the run, with the request's own texts", () => {
    expect(decideContentCheck("enforce", { outcome: "fail" }, texts)).toEqual({ decision: "blocked", block: true, texts, textReplaced: null })
    // A replacement on a failing answer is never read: the run stops.
    expect(decideContentCheck("enforce", { outcome: "fail", replacementTexts: ["x", "y"] }, texts)).toEqual({ decision: "blocked", block: true, texts, textReplaced: null })
  })

  it("enforce: skipped is recorded and the run goes on, its own texts sent", () => {
    expect(decideContentCheck("enforce", { outcome: "skipped", replacementTexts: ["x", "y"] }, texts)).toEqual({ decision: "skipped", block: false, texts, textReplaced: null })
  })

  it("enforce: severe blocks whatever the outcome", () => {
    for (const outcome of ["pass", "fail", "skipped"] as const) {
      expect(decideContentCheck("enforce", { outcome, severe: true, replacementTexts: ["x", "y"] }, texts)).toEqual({ decision: "blocked", block: true, texts, textReplaced: null })
    }
  })

  it("enforce: a replacement is what is sent, each text in its own place, recorded as rewritten", () => {
    expect(decideContentCheck("enforce", { outcome: "pass", replacementTexts: [undefined, "other text"] }, texts)).toEqual({
      decision: "rewritten",
      block: false,
      texts: ["first text", "other text"],
      textReplaced: true,
    })
    expect(decideContentCheck("enforce", { outcome: "pass", replacementTexts: ["one", null] }, texts)).toMatchObject({ decision: "rewritten", texts: ["one", "second text"] })
  })

  it("enforce: a replacement equal to the text it replaces is no replacement", () => {
    expect(decideContentCheck("enforce", { outcome: "pass", replacementTexts: ["first text", null] }, texts)).toEqual({ decision: "pass", block: false, texts, textReplaced: null })
  })

  it("enforce: a checker that says it would replace but sends no text has nothing to apply: recorded as would_rewrite, the original texts sent", () => {
    // Enforce applies a replacement only when the checker sends one; a pass that only says it would is sent as written.
    expect(decideContentCheck("enforce", { outcome: "pass", wouldReplaceText: true }, texts)).toEqual({ decision: "would_rewrite", block: false, texts, textReplaced: false })
  })

  it("the same answer reads differently under each mode, and only the mode decides", () => {
    const fail = { outcome: "fail" as const }
    const replace = { outcome: "pass" as const, replacementTexts: ["x", null] }
    expect(CONTENT_CHECK_ACTIVE_MODES.map((mode) => [mode, decideContentCheck(mode, fail, texts).decision, decideContentCheck(mode, replace, texts).decision])).toEqual([
      ["record", "would_block", "would_rewrite"],
      ["enforce", "blocked", "rewritten"],
    ])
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
