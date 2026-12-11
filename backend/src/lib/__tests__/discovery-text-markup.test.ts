// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * Discovery text never speaks of the platform's markup on a deployment that
 * hides its provider details (lib/discovery-text.ts): a phrase that only says
 * a figure is before or after the markup is dropped, so the sentence still
 * reads as written. With the variable unset every text is the very string it
 * was.
 *
 * The census reads every text the discovery surfaces serve today (the model
 * catalog's labels, descriptions, price notes and prompt tips, the
 * recommendations, the node registry's labels and descriptions): a new
 * sentence that mentions markup in a way no rule drops fails here.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { MODEL_CATALOG, MODEL_RECOMMENDATIONS } from "@nodaro/shared/model-catalog"
import { getPromptTips } from "@nodaro/prompts/doctrine"
import { discoveryText } from "../discovery-text.js"
import { getEnrichedRegistry } from "../node-registry.js"
import { replaceProviderNames } from "../provider-names.js"

const MARKUP = /mark-?up/i

function servedTexts(): string[] {
  const models = Object.values(MODEL_CATALOG).flatMap((m) => [
    m.label,
    m.description,
    ...getPromptTips(m.id),
    ...m.pricing.flatMap((row) => (row.note ? [row.note] : [])),
  ])
  const recommendations = MODEL_RECOMMENDATIONS.flatMap((r) => [r.intent, r.note])
  const nodes = getEnrichedRegistry().flatMap((n) => [n.label, n.description])
  return [...models, ...recommendations, ...nodes]
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("discoveryText and the platform's markup", () => {
  it("unset: a text that mentions the markup is the very string it was", () => {
    const text = "Credit cost scales with input clip duration, spanning the advertised band pre-markup."
    expect(discoveryText(text)).toBe(text)
  })

  it.each([
    ["Spanning the advertised band pre-markup.", "Spanning the advertised band."],
    ["The rate (pre-markup) is per second.", "The rate is per second."],
    ["The rate (before the platform's markup) is per second.", "The rate is per second."],
    ["A flat 5 credits, post-markup, per call.", "A flat 5 credits, per call."],
    ["Charged per started minute, including markup.", "Charged per started minute."],
    ["Billed per image excl. markup; a 4K image costs more.", "Billed per image; a 4K image costs more."],
    ["The band before markup is narrow.", "The band is narrow."],
  ])("hidden: %s", (text, shown) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(discoveryText(text)).toBe(shown)
  })

  it("hidden: markup that is not about a price stays", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const text = "Writes the page's HTML markup with markup-safe quotes."
    expect(discoveryText(text)).toBe(text)
  })

  it("hidden: the node registry's descriptions name no provider and no markup", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const sfx = getEnrichedRegistry().find((n) => n.type === "video-sfx")
    expect(sfx, "the census below reads the node this rule was written for").toBeDefined()
    const shown = discoveryText(sfx!.description)
    expect(shown).not.toMatch(MARKUP)
    // Names replaced; an id holding one (`replicate-mmaudio:<bucket>s`) stays an id.
    expect(replaceProviderNames(shown)).toBe(shown)
    expect(shown).toMatch(/spanning the advertised band\.$/)
  })

  it("hidden: no text the discovery surfaces serve mentions markup", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const mentions = servedTexts().filter((text) => typeof text === "string" && MARKUP.test(discoveryText(text)))
    expect(mentions).toEqual([])
  })
})
