/**
 * Labels a model wrote are delivered in English (lib/english-labels.ts): a
 * pure check decides which labels are sent, one structured call translates
 * them all, and every way that call can go wrong keeps the original text.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const llm = vi.hoisted(() => ({
  structured: vi.fn(async (_req: Record<string, unknown>, _schema: unknown, _opts?: Record<string, unknown>): Promise<unknown> => ({ output: { translations: [] } })),
  keySet: vi.fn(() => true),
}))
vi.mock("@/lib/llm-client.js", () => ({ llmCompleteStructured: llm.structured }))
vi.mock("@/lib/llm/anthropic-availability.js", () => ({ localLlmKeySet: llm.keySet }))

import { LLM_FEATURE_DEFAULTS } from "@nodaro/shared/llm-models"
import {
  ENGLISH_DESCRIPTIONS_PER_CALL,
  ENGLISH_DESCRIPTION_CHARS_PER_CALL,
  ENGLISH_LABELS_LANE_TIMEOUT_MS,
  ENGLISH_LABELS_PARALLEL_CALLS,
  ENGLISH_LABELS_TIMEOUT_MS,
  ENGLISH_NAMES_PER_CALL,
  cutAtWord,
  englishLabels,
  needsEnglish,
  plainLabel,
} from "@/lib/english-labels.js"

const name = (text: string) => ({ text, maxLength: 100, singleLine: true })
const description = (text: string) => ({ text, maxLength: 500 })
/** The model answers each item asked with the text `of` gives for it. */
const answers = (of: (text: string, index: number) => string) => {
  llm.structured.mockImplementation(async (req) => {
    const { items } = JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ index: number; text: string }> }
    return { output: { translations: items.map((item) => ({ index: item.index, text: of(item.text, item.index) })) } }
  })
}
type Item = { index: number; kind: string; text: string }
const itemsOf = (req: Record<string, unknown>) => (JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Item[] }).items
/** What each call was sent, in the order the calls started. */
const sent = () => llm.structured.mock.calls.map(([req]) => itemsOf(req))
const warn = vi.fn()
/** Every warning line of the run, joined. */
const warned = () => warn.mock.calls.map((args) => args.join(" ")).join("\n")

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  llm.keySet.mockReturnValue(true)
  vi.spyOn(console, "warn").mockImplementation(warn)
})

describe("needsEnglish", () => {
  it.each([
    ["", false],
    ["Fox", false],
    ["Red car, 2nd row (left) - 50% off!", false],
    ["Layer #2 @ 10:30 ~ [a|b] {c} \\ / ^ $", false],
    // Punctuation, digits and symbols outside ASCII are not letters.
    ["Price: 10 € · 25°C × 2 « ok » ½ — “quoted”", false],
    ["Sunset 🌅", false],
    ["。、！", false],
    ["狐狸", true],
    ["赤い車", true],
    ["Рыжая лиса", true],
    ["שועל", true],
    ["ثعلب", true],
    ["여우", true],
    ["Fox 狐狸", true],
    // An accented Latin letter is a letter outside A-Z.
    ["Árbol", true],
    ["Café", true],
    ["Straße", true],
  ])("%j → %s", (text, expected) => {
    expect(needsEnglish(text)).toBe(expected)
  })
})

describe("plainLabel", () => {
  it("a name is one line of plain text: tags, emphasis, code marks, a heading mark and control characters go", () => {
    expect(plainLabel("  **Red** `fox`\n<b>running</b>\u0007 ", true)).toBe("Red fox running")
    expect(plainLabel("# Title", true)).toBe("Title")
    expect(plainLabel("*Red* fox <br/> <span class=\"x\">here</span>", true)).toBe("Red fox here")
  })

  it("text that only looks like markup stays", () => {
    expect(plainLabel("Layer #2 of snake_case", true)).toBe("Layer #2 of snake_case")
    expect(plainLabel("5 * 3 * 2 and a < b > c", true)).toBe("5 * 3 * 2 and a < b > c")
    expect(plainLabel("Rated 4* by 2 <3 fans", true)).toBe("Rated 4* by 2 <3 fans")
  })

  it("invisible formatting characters, C1 controls and leading dots go", () => {
    // A right-to-left override, a zero-width space, a zero-width joiner, a byte-order mark, a C1 control.
    expect(plainLabel("\u202Egnp.\u200Bfox\u200D\uFEFF\u0085tail", true)).toBe("gnp.fox tail")
    expect(plainLabel("..hidden", true)).toBe("hidden")
    expect(plainLabel(" . \u200B.env", true)).toBe("env")
    expect(plainLabel("Mr. Fox v1.2", true)).toBe("Mr. Fox v1.2")
  })

  it("a description keeps its line breaks, each line trimmed and blank lines dropped", () => {
    expect(plainLabel(" A red  fox. \n\n  It *runs*.\t", false)).toBe("A red fox.\nIt runs.")
  })
})

describe("cutAtWord", () => {
  it("a text within the limit is kept", () => {
    expect(cutAtWord("A red fox", 9)).toBe("A red fox")
  })

  it("a longer text is cut at the last whole word that fits", () => {
    expect(cutAtWord("A red fox runs", 11)).toBe("A red fox")
    expect(cutAtWord("A red fox runs", 9)).toBe("A red fox")
    expect(cutAtWord("A red fox runs", 12)).toBe("A red fox")
  })

  it("one long word is cut where the limit falls", () => {
    expect(cutAtWord("x".repeat(20), 8)).toBe("x".repeat(8))
    expect(cutAtWord(`a ${"x".repeat(20)}`, 10)).toBe(`a ${"x".repeat(8)}`)
  })
})

describe("englishLabels", () => {
  it("every label already English: no call, every label kept, nothing logged", async () => {
    expect(await englishLabels([name("Fox"), description("A red fox, 2nd from the left.")])).toEqual([undefined, undefined])
    expect(llm.structured).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it("no labels: no call", async () => {
    expect(await englishLabels([])).toEqual([])
    expect(llm.structured).not.toHaveBeenCalled()
  })

  it("no text provider configured: nothing is sent and every label is kept", async () => {
    llm.keySet.mockReturnValue(false)
    expect(await englishLabels([name("狐狸")])).toEqual([undefined])
    expect(llm.structured).not.toHaveBeenCalled()
  })

  it("the names go in a call of their own, first, and the descriptions in another: on the translate model, at its lowest reasoning effort, never asked again, with the lane's time limit", async () => {
    answers((text) => ({ 狐狸: "Fox", 一只红色的狐狸: "A red fox", 树: "Tree" } as Record<string, string>)[text] ?? text)
    expect(await englishLabels([name("狐狸"), description("一只红色的狐狸"), name("树")])).toEqual(["Fox", "A red fox", "Tree"])
    expect(sent()).toEqual([
      [{ index: 0, kind: "name", text: "狐狸" }, { index: 1, kind: "name", text: "树" }],
      [{ index: 0, kind: "description", text: "一只红色的狐狸" }],
    ])
    for (const [req, , opts] of llm.structured.mock.calls) {
      expect(req).toMatchObject({ modelId: LLM_FEATURE_DEFAULTS.translate, temperature: 0, reasoningEffort: "low", timeoutMs: ENGLISH_LABELS_LANE_TIMEOUT_MS, retryStreamOnError: false })
      expect(opts).toMatchObject({ maxRetries: 0 })
    }
    expect(ENGLISH_LABELS_LANE_TIMEOUT_MS).toBeLessThan(ENGLISH_LABELS_TIMEOUT_MS)
    expect(warn).not.toHaveBeenCalled()
  })

  it("a partly non-English set: only the labels that need it are sent, and the answers land on their own labels", async () => {
    answers((text) => ({ 树: "Tree", 蓝色的天空: "Blue sky" } as Record<string, string>)[text]!)
    expect(await englishLabels([name("Fox"), name("树"), description("A caption."), description("蓝色的天空")])).toEqual([undefined, "Tree", undefined, "Blue sky"])
    expect(sent()).toEqual([[{ index: 0, kind: "name", text: "树" }], [{ index: 0, kind: "description", text: "蓝色的天空" }]])
  })

  it("answers in another order are mapped back by index", async () => {
    llm.structured.mockResolvedValue({ output: { translations: [{ index: 1, text: "Tree" }, { index: 0, text: "Fox" }] } })
    expect(await englishLabels([name("狐狸"), name("树")])).toEqual(["Fox", "Tree"])
  })

  it("descriptions are sent in chunks: at most 10, and at most 6,000 characters, a call", async () => {
    expect([ENGLISH_NAMES_PER_CALL, ENGLISH_DESCRIPTIONS_PER_CALL, ENGLISH_DESCRIPTION_CHARS_PER_CALL]).toEqual([100, 10, 6000])
    answers((_text, index) => `Text ${index}`)
    const short = Array.from({ length: 23 }, (_, i) => description(`描述${i}`))
    await englishLabels(short)
    expect(sent().map((items) => items.length)).toEqual([10, 10, 3])

    vi.clearAllMocks()
    // Three descriptions of 2,500 characters: two fit a call, the third starts the next.
    const long = Array.from({ length: 3 }, () => description("长".repeat(2500)))
    expect(await englishLabels(long)).toEqual(["Text 0", "Text 1", "Text 0"])
    expect(sent().map((items) => items.length)).toEqual([2, 1])
  })

  it("a description longer than a call's limit is sent alone, its first 6,000 characters", async () => {
    answers(() => "A long text")
    await englishLabels([description("短"), description("长".repeat(9000)), description("短")])
    expect(sent().map((items) => items.map((item) => item.text.length))).toEqual([[1], [6000], [1]])
  })

  it("a run's 99 named and described layers: one call of names and ten of descriptions, at most 4 at once, the names' call the first to start", async () => {
    let running = 0
    let most = 0
    llm.structured.mockImplementation(async (req) => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 1))
      running--
      return { output: { translations: itemsOf(req).map((item) => ({ index: item.index, text: `Text ${item.index}` })) } }
    })
    const labels = Array.from({ length: 99 }, (_, i) => [name(`名${i}`), description(`描述${i}`)]).flat()
    const english = await englishLabels(labels)
    expect(english.every((text) => text !== undefined)).toBe(true)
    expect(sent().map((items) => [items[0]!.kind, items.length])).toEqual([["name", 99], ...Array.from({ length: 9 }, () => ["description", 10]), ["description", 9]])
    expect(most).toBe(ENGLISH_LABELS_PARALLEL_CALLS)
    expect(ENGLISH_LABELS_PARALLEL_CALLS).toBe(4)
  })

  it("a call that throws (a provider error, a refusal, a malformed answer) keeps the originals of ITS labels only, and nothing is thrown", async () => {
    llm.structured.mockImplementation(async (req) => {
      const items = itemsOf(req)
      if (items[0]!.kind === "description") throw new Error("structured output did not match the schema: 一只红色的狐狸")
      return { output: { translations: items.map((item) => ({ index: item.index, text: "Fox" })) } }
    })
    expect(await englishLabels([name("狐狸"), description("一只红色的狐狸"), description("蓝色的天空")])).toEqual(["Fox", undefined, undefined])
    expect(warned()).toMatch(/2 of 3 label\(s\) kept their original text \(2 call\(s\)\): call_failed=2/)
  })

  it("the names' call fails and the descriptions' call does not: the descriptions are still translated", async () => {
    llm.structured.mockImplementation(async (req) => {
      const items = itemsOf(req)
      if (items[0]!.kind === "name") throw new Error("provider down")
      return { output: { translations: items.map((item) => ({ index: item.index, text: "A red fox" })) } }
    })
    expect(await englishLabels([name("狐狸"), description("一只红色的狐狸")])).toEqual([undefined, "A red fox"])
  })

  it.each([
    ["an index left out", [{ index: 0, text: "Fox" }, { index: 2, text: "Sky" }], ["Fox", undefined, "Sky"], "no_answer=1"],
    ["an index given twice", [{ index: 0, text: "Fox" }, { index: 1, text: "Tree" }, { index: 1, text: "Bush" }, { index: 2, text: "Sky" }], ["Fox", undefined, "Sky"], "no_answer=1"],
    ["an index out of range beside the real ones", [{ index: 0, text: "Fox" }, { index: 1, text: "Tree" }, { index: 2, text: "Sky" }, { index: 7, text: "Sea" }], ["Fox", "Tree", "Sky"], ""],
    ["an index that is not whole", [{ index: 0, text: "Fox" }, { index: 1.5, text: "Tree" }, { index: 2, text: "Sky" }], ["Fox", undefined, "Sky"], "no_answer=1"],
    ["no answers at all", [], [undefined, undefined, undefined], "no_answer=3"],
  ])("%s loses that label only, never the whole answer", async (_what, translations, expected, logged) => {
    llm.structured.mockResolvedValue({ output: { translations } })
    expect(await englishLabels([name("狐狸"), name("树"), name("天空")])).toEqual(expected)
    if (logged) expect(warned()).toContain(logged)
    else expect(warn).not.toHaveBeenCalled()
  })

  it("an answer that is empty, still not English or the same text, and a name that is too long, keep that label only; the reasons are logged as counts", async () => {
    const answer: Record<string, string> = { 空: "   ", 长: "x".repeat(101), 狐狸: "狐狸 fox", 树: "<b>Tree</b>", 点: "\u200B." }
    answers((text) => answer[text]!)
    expect(await englishLabels([name("空"), name("长"), name("狐狸"), name("树"), name("点")])).toEqual([undefined, undefined, undefined, "Tree", undefined])
    expect(warned()).toMatch(/4 of 5 label\(s\) kept their original text \(1 call\(s\)\): /)
    expect(warned()).toContain("empty=2")
    expect(warned()).toContain("too_long=1")
    expect(warned()).toContain("not_english=1")
  })

  it("a description's translation over its limit is kept, cut at a word; one at the limit is kept whole", async () => {
    const answer: Record<string, string> = { 描述: `${"word ".repeat(120)}end`, 天空: "z".repeat(500) }
    answers((text) => answer[text]!)
    const [cut, whole] = await englishLabels([description("描述"), description("天空")])
    expect(cut).toBe("word ".repeat(100).trim())
    expect(cut!.length).toBeLessThanOrEqual(500)
    expect(whole).toBe("z".repeat(500))
    expect(warn).not.toHaveBeenCalled()
  })

  it("a name's answer is made one plain line before it is measured", async () => {
    answers(() => "**Red**\nfox")
    expect(await englishLabels([name("红狐狸")])).toEqual(["Red fox"])
  })

  it("the log never carries a label's text, whatever went wrong", async () => {
    llm.structured.mockImplementation(async (req) => {
      const items = itemsOf(req)
      if (items[0]!.kind === "description") throw new Error(`cannot translate 秘密的描述`)
      return { output: { translations: [{ index: 0, text: "秘密 still" }] } }
    })
    await englishLabels([name("秘密"), name("机密"), description("秘密的描述")])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warned()).not.toMatch(/秘密|机密|still/)
    expect(warned()).toMatch(/3 of 3 label\(s\)/)
  })

  it("a call that does not answer in time keeps its labels once the overall limit passes; a call that answered keeps its translations", async () => {
    vi.useFakeTimers()
    llm.structured.mockImplementation((req) => {
      const items = itemsOf(req)
      // The names answer; the descriptions never do.
      return items[0]!.kind === "name"
        ? Promise.resolve({ output: { translations: items.map((item) => ({ index: item.index, text: "Fox" })) } })
        : new Promise(() => undefined)
    })
    const pending = englishLabels([name("狐狸"), description("一只红色的狐狸")])
    let settled: unknown
    void pending.then((v) => { settled = v })
    await vi.advanceTimersByTimeAsync(ENGLISH_LABELS_TIMEOUT_MS - 1)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toEqual(["Fox", undefined])
    expect(warned()).toContain("timed_out=1")
  })

  it("calls still waiting their turn when the limit passes are never started", async () => {
    vi.useFakeTimers()
    llm.structured.mockImplementation(() => new Promise(() => undefined))
    // 50 descriptions are 5 calls: 4 start, the fifth waits behind them.
    const pending = englishLabels(Array.from({ length: 50 }, (_, i) => description(`描述${i}`)))
    await vi.advanceTimersByTimeAsync(ENGLISH_LABELS_TIMEOUT_MS)
    expect((await pending).every((text) => text === undefined)).toBe(true)
    expect(llm.structured).toHaveBeenCalledTimes(4)
    expect(warned()).toContain("timed_out=40")
    expect(warned()).toContain("not_started=10")
  })

  it("a call that fails after the limit passed is not an unhandled rejection", async () => {
    vi.useFakeTimers()
    let fail: (err: Error) => void = () => undefined
    llm.structured.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
    const pending = englishLabels([name("狐狸")])
    await vi.advanceTimersByTimeAsync(ENGLISH_LABELS_TIMEOUT_MS)
    expect(await pending).toEqual([undefined])
    fail(new Error("late"))
    await vi.advanceTimersByTimeAsync(0)
  })
})
