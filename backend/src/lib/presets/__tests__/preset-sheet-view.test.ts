/** A factory preset's photo roles and grid reach the API's readers, and no other preset gains the fields. */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))

const { presetCatalog } = await import("../app-presets.js")
const { factoryPresetView } = await import("../preset-view.js")
const { resolvePreset } = await import("../resolve-preset.js")

const ID = "generate-image/character-pack-video"
const SERVED = {
  minReferences: 1,
  references: [
    { role: "face", required: true },
    { role: "body", required: false },
  ],
  sheet: { cols: 3, rows: 2, panels: ["face-front", "face-45", "face-profile", "body-front", "body-side", "body-back"] },
}

describe("references and sheet on a factory preset", () => {
  it("are served by the catalog and by id", async () => {
    const preset = presetCatalog("generate-image").find((p) => p.id === ID)!
    expect(factoryPresetView("generate-image", preset)).toMatchObject(SERVED)
    expect(await resolvePreset({ nodeType: "generate-image", presetId: ID })).toMatchObject(SERVED)
  })

  it("are absent on a preset that has none", () => {
    const board = presetCatalog("generate-image").find((p) => p.id === "generate-image/character-reference-grid")!
    const view = factoryPresetView("generate-image", board)
    expect(view).not.toHaveProperty("references")
    expect(view).not.toHaveProperty("sheet")
  })
})
