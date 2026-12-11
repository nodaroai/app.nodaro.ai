// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * Discovery text on a deployment that hides its provider details
 * (lib/discovery-text.ts): a phrase that only says where a model runs is
 * dropped, any other mention reads "the provider", and ids stay ids. With the
 * variable unset every text comes back as the very string it was.
 *
 * The census at the end reads every text the discovery surfaces serve today
 * (the catalog's labels, descriptions, price notes and prompt tips, the
 * recommendations, the node registry's labels and descriptions) and holds
 * that none names a provider once hidden, and that none was left saying
 * "via the provider": a new catalog sentence that needs a new rule fails here.
 */
import { describe, it, expect, afterEach } from "vitest"
import { MODEL_CATALOG, MODEL_RECOMMENDATIONS } from "@nodaro/shared/model-catalog"
import { getPromptTips } from "@nodaro/prompts/doctrine"
import { discoveryFields, discoveryText } from "../discovery-text.js"
import { replaceProviderNames } from "../provider-names.js"
import { getEnrichedRegistry } from "../node-registry.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

function hide(): void {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

/** Every text the discovery surfaces serve from the catalog and the registry. */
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

describe("discoveryText with the variable unset", () => {
  it("returns the very string, and discoveryFields the very object, for every served text", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    for (const text of servedTexts()) expect(discoveryText(text)).toBe(text)
    const row = { label: MODEL_CATALOG["runway-kie"]!.label, description: MODEL_CATALOG["runway-kie"]!.description }
    expect(discoveryFields(row, ["label", "description"])).toBe(row)
  })

  it("is off for false and 0 too", () => {
    for (const value of ["false", "0", ""]) {
      process.env.HIDE_PROVIDER_DETAILS = value
      expect(discoveryText("Runway (via KIE)")).toBe("Runway (via KIE)")
    }
  })
})

describe("discoveryText where the details are hidden", () => {
  it.each([
    ["Runway (via KIE)", "Runway"],
    ["Runway Gen-3 routed through KIE. 5/10s at 720p/1080p.", "Runway Gen-3. 5/10s at 720p/1080p."],
    ["Open Flux 2 9B from BFL — fast. Runs direct on Replicate.", "Open Flux 2 9B from BFL — fast."],
    [
      "Kling 3 Omni via Replicate — 3-15s, 720p/1080p, end frame + reference images, native audio.",
      "Kling 3 Omni — 3-15s, 720p/1080p, end frame + reference images, native audio.",
    ],
    ["BFL Flux 2 Pro flagship via Replicate. Accepts up to 4 reference images.", "BFL Flux 2 Pro flagship. Accepts up to 4 reference images."],
    [
      "BFL Flux 2 Max — even larger sibling of Pro via Replicate, up to 8 reference images.",
      "BFL Flux 2 Max — even larger sibling of Pro, up to 8 reference images.",
    ],
    ["Masked inpainting from BFL via Replicate: repaints the mask's white area.", "Masked inpainting from BFL: repaints the mask's white area."],
    ["Split stems using Demucs on Replicate. Works on any audio.", "Split stems using Demucs. Works on any audio."],
    ["SFX for a clip using Replicate's mmaudio, or Seed Audio.", "SFX for a clip using mmaudio, or Seed Audio."],
    ["runs the 2-step KIE voice/validate + voice/generate flow", "runs the 2-step voice/validate + voice/generate flow"],
    ["Runs on fal.ai. Fast dubbing, billed per second.", "Fast dubbing, billed per second."],
    ["Prompt cap is 1800 chars; KIE's own guidance: be specific.", "Prompt cap is 1800 chars; the provider's own guidance: be specific."],
  ])("%s", (text, shown) => {
    hide()
    expect(discoveryText(text)).toBe(shown)
  })

  it("keeps ids that hold a provider's name, and text that names none", () => {
    hide()
    for (const text of ["Pick `runway-kie` or `replicate-mmaudio:30s`.", "Kling 3.0 renders 3-15 s at 1080p."]) {
      expect(discoveryText(text)).toBe(text)
    }
  })

  it("discoveryFields changes only the keys it names, without touching the row it was given", () => {
    hide()
    const row = { id: "runway-kie", label: "Runway (via KIE)", note: "Runway (via KIE)" }
    const shown = discoveryFields(row, ["label"])
    expect(shown).toEqual({ id: "runway-kie", label: "Runway", note: "Runway (via KIE)" })
    expect(row.label).toBe("Runway (via KIE)")
  })

  it("leaves no provider name and no 'via the provider' in any text the discovery surfaces serve", () => {
    hide()
    for (const text of servedTexts()) {
      const shown = discoveryText(text)
      expect(replaceProviderNames(shown), text).toBe(shown)
      expect(shown, text).not.toMatch(/\b(?:via|through|by)\s+the provider\b|\(the provider\)/i)
    }
  })

  it("reads the served catalog text it was written for", () => {
    hide()
    expect(discoveryText(MODEL_CATALOG["kling-3-omni"]!.description)).toBe(
      "Kling 3 Omni — 3-15s, 720p/1080p, end frame + reference images, native audio.",
    )
    expect(discoveryText(MODEL_CATALOG["runway-kie"]!.label)).toBe("Runway")
  })
})
