import { describe, it, expect } from "vitest"
import {
  NATIVE_NEGATIVE_VIDEO_PROVIDERS,
  getMaxVideoPromptChars,
  applyVideoNegativePrompt,
  videoNegativeSuffix,
} from "@nodaro/shared/models"
import { appendToVideoPrompt, effectiveVideoPromptCeiling } from "../video-prompt-ceiling.js"
import { videoPromptCeilingFor } from "@nodaro/prompts/assembly"

/**
 * The helper exists to keep the direction-fold truncation warning honest. Its
 * only contract is "agree with `applyVideoNegativePrompt`", so the tests assert
 * against that function's real behaviour rather than against a re-derived
 * number.
 *
 * The clamp's separator depends on the prompt (a blank line closes an open
 * `[style]` section), and this ceiling is computed before that prompt exists —
 * so it budgets the WIDEST suffix and is exact for a sectioned prompt, one byte
 * conservative for a plain one.
 */
/** A composed prompt that ends with the `[style]` section — the common shape
 *  once a `direction` folds, and the one the wide separator is for. */
const SECTION_TAIL = "\n\n[style]:\nanime style"
describe("effectiveVideoPromptCeiling", () => {
  const NATIVE = "kling"
  const NON_NATIVE = "minimax"

  it("is the raw model cap when there is no negative prompt", () => {
    expect(effectiveVideoPromptCeiling(NON_NATIVE, undefined)).toBe(getMaxVideoPromptChars(NON_NATIVE))
    expect(effectiveVideoPromptCeiling(NON_NATIVE, "   ")).toBe(getMaxVideoPromptChars(NON_NATIVE))
  })

  it("is the raw model cap for a native-negative provider (the negative rides its own param)", () => {
    expect(NATIVE_NEGATIVE_VIDEO_PROVIDERS.has(NATIVE)).toBe(true)
    expect(effectiveVideoPromptCeiling(NATIVE, "blurry, low quality")).toBe(getMaxVideoPromptChars(NATIVE))
  })

  it("reserves the WIDEST 'Avoid: …' suffix for a non-native provider", () => {
    expect(NATIVE_NEGATIVE_VIDEO_PROVIDERS.has(NON_NATIVE)).toBe(false)
    const neg = "blurry, low quality"
    expect(effectiveVideoPromptCeiling(NON_NATIVE, neg)).toBe(
      getMaxVideoPromptChars(NON_NATIVE) - `\n\nAvoid: ${neg}`.length,
    )
    // …which is the clamp's own suffix helper, measured with no base prompt.
    expect(effectiveVideoPromptCeiling(NON_NATIVE, neg)).toBe(
      getMaxVideoPromptChars(NON_NATIVE) - videoNegativeSuffix(neg).length,
    )
  })

  it("is exactly the length at which the clamp starts cutting a sectioned prompt", () => {
    const neg = "blurry"
    const ceiling = effectiveVideoPromptCeiling(NON_NATIVE, neg)
    const atCeiling = "a".repeat(ceiling - SECTION_TAIL.length) + SECTION_TAIL
    const overCeiling = "a".repeat(ceiling - SECTION_TAIL.length + 1) + SECTION_TAIL

    // At the ceiling the base survives whole; one char over and it is cut.
    expect(applyVideoNegativePrompt(atCeiling, neg, NON_NATIVE).prompt)
      .toContain(atCeiling)
    expect(applyVideoNegativePrompt(overCeiling, neg, NON_NATIVE).prompt)
      .not.toContain(overCeiling)
  })

  it("is one byte conservative for a prompt with no section", () => {
    // A plain prompt takes the narrow `"\nAvoid: "`, so the budget leaves one
    // byte on the table rather than handing a byte back to the order-blind cut.
    const neg = "blurry"
    const ceiling = effectiveVideoPromptCeiling(NON_NATIVE, neg)
    const oneOver = "a".repeat(ceiling + 1)
    expect(applyVideoNegativePrompt(oneOver, neg, NON_NATIVE).prompt).toContain(oneOver)
    expect(applyVideoNegativePrompt("a".repeat(ceiling + 2), neg, NON_NATIVE).prompt)
      .not.toContain("a".repeat(ceiling + 2))
  })

  it("never returns a negative ceiling for an absurdly long negative", () => {
    expect(effectiveVideoPromptCeiling(NON_NATIVE, "x".repeat(100_000))).toBe(0)
  })
})

describe("appendToVideoPrompt — a text the run cannot do without is never what the limit cuts", () => {
  const LINE = 'Spoken dialogue: "good morning"'
  /** What the provider runner makes of it. */
  const sent = (prompt: string, provider: string, negative?: string) => applyVideoNegativePrompt(prompt, negative, provider).prompt!

  it("joins a prompt that fits as it is", () => {
    expect(appendToVideoPrompt("  she waves ", "\n\n", LINE, { provider: "minimax" })).toBe(`she waves\n\n${LINE}`)
    expect(appendToVideoPrompt(undefined, "\n\n", LINE, { provider: "minimax" })).toBe(LINE)
  })

  it.each([["minimax", undefined], ["minimax", "blurry"], ["kling-3-omni", undefined], ["kling-3-omni", "blurry"], ["kling", "blurry"]])("%s, negative %s: the prompt before it gives the room", (provider, negativePrompt) => {
    const max = getMaxVideoPromptChars(provider)
    const out = sent(appendToVideoPrompt("a".repeat(max), "\n\n", LINE, { provider, negativePrompt }), provider, negativePrompt)
    expect(out).toContain(`a\n\n${LINE}`)
    expect(out.length).toBeLessThanOrEqual(max)
    expect(out.length).toBeGreaterThan(max - 5)
  })

  it("a run with a shorter limit beside its reference images keeps the text within that one", () => {
    const provider = "kling-4-5-preview"
    const out = appendToVideoPrompt("a".repeat(25_000), "\n\n", LINE, { provider, referenceImages: 2 })
    expect(out.endsWith(`a\n\n${LINE}`)).toBe(true)
    expect(out).toHaveLength(effectiveVideoPromptCeiling(provider, undefined, { referenceImages: 2 }))
    expect(appendToVideoPrompt("a".repeat(25_000), "\n\n", LINE, { provider })).toHaveLength(25_002 + LINE.length)
  })

  it("leaves a run made apart whole, and a text with no room of its own to the limit", () => {
    const long = "a".repeat(9000)
    expect(appendToVideoPrompt(long, "\n", LINE, { provider: "kling-3-omni", framesWithReferences: true })).toBe(`${long}\n${LINE}`)
    expect(appendToVideoPrompt("a cat", "\n", long, { provider: "minimax" })).toBe(`a cat\n${long}`)
  })
})

describe("the ceiling of the run that will be sent", () => {
  const MODEL = "kling-4-5-preview"
  it("a run with reference pictures is sized to its own request, less the widest frame sentence", () => {
    const own = effectiveVideoPromptCeiling(MODEL, undefined)
    const run = effectiveVideoPromptCeiling(MODEL, undefined, { referenceImages: 2 })
    expect(own).toBe(30000)
    expect(run).toBeLessThan(20000)
    // Room for the sentence naming a start and an end frame, and the join before it.
    expect(20000 - run).toBeGreaterThan(40)
    expect(20000 - run).toBeLessThan(400)
    // No picture: the model's own cap; the run is the same as no run.
    expect(effectiveVideoPromptCeiling(MODEL, undefined, { referenceImages: 0 })).toBe(own)
    expect(videoPromptCeilingFor(MODEL, undefined, { referenceImages: 2 })).toBe(run)
  })
  it("a run made apart keeps the limit and the negative field of its own, however many pictures it sends", () => {
    const apart = { referenceImages: 2, framesWithReferences: true }
    expect(effectiveVideoPromptCeiling("kling-3-omni", "blurry", apart)).toBe(getMaxVideoPromptChars("kling-3-omni", true))
    expect(effectiveVideoPromptCeiling("kling-3-omni", undefined, { referenceImages: 2 })).toBe(getMaxVideoPromptChars("kling-3-omni"))
  })
  it("a model whose limit does not follow its pictures answers as before", () => {
    expect(effectiveVideoPromptCeiling("seedance-2", undefined, { referenceImages: 4 })).toBe(effectiveVideoPromptCeiling("seedance-2", undefined))
    expect(effectiveVideoPromptCeiling("seedance-2", "blurry", { referenceImages: 4 })).toBe(effectiveVideoPromptCeiling("seedance-2", "blurry"))
  })
})
