/**
 * Character Pack for Video (video-character-sheets.ts): a sheet a client can cut
 * into equal panels, that asks for the face photo only and fills the clothes
 * field where clients look for it.
 */
import { describe, expect, it } from "vitest"
import { getFactoryPresets, presetMinReferences } from "../factory-presets.js"
import { CLOTHES_FIELD, PANEL_TEXT, VIDEO_CHARACTER_SHEET_PRESET as preset } from "../factory-presets/video-character-sheets.js"

describe("Character Pack for Video", () => {
  it("is in the catalog once", () => {
    expect(getFactoryPresets("generate-image").filter((p) => p.id === preset.id)).toEqual([preset])
  })

  it("is a full grid of different panels, each two units wide and three tall", () => {
    const { cols, rows, panels } = preset.sheet!
    expect(panels).toHaveLength(cols * rows)
    expect(new Set(panels).size).toBe(panels.length)
    expect(preset.data.aspectRatio).toBe("1:1")
    expect(rows / cols).toBeCloseTo(2 / 3, 2)
  })

  it("asks for equal rows and names the panels in the grid's order", () => {
    const text = String(preset.data.promptPrefix)
    expect(text).toContain("the boundary between them is exactly at the middle of the image's height")
    const at = preset.sheet!.panels.map((panel) => text.indexOf(PANEL_TEXT[panel]))
    expect(at.every((n) => n > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it("runs on GPT Image 2 at 4K", () => {
    expect(preset.data).toMatchObject({ provider: "gpt-image-2", resolution: "4K" })
  })

  it("needs one photo and takes a second: face first, the full body optional", () => {
    expect(preset.references).toEqual([
      { role: "face", required: true },
      { role: "body", required: false },
    ])
    expect(presetMinReferences("generate-image", preset.data, preset.minReferences)).toBe(1)
  })

  it("keeps the clothes field in the prompt, under a name no client takes for the photo's subject", () => {
    expect(String(preset.data.prompt)).toContain(`{${CLOTHES_FIELD} || `)
    expect(CLOTHES_FIELD).not.toMatch(/character|subject|person|creature/i)
    expect(`${preset.data.promptPrefix}${preset.data.promptSuffix}`).not.toContain("{")
  })
})
