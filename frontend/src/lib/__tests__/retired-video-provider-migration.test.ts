// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { migrateRetiredVeoExtendTiers, migrateRetiredVideoProviders } from "../retired-video-provider-migration"

// @test-watches frontend/src/hooks/use-workflow-store.ts frontend/src/hooks/use-app-runner-store.ts frontend/src/hooks/use-presentation-store.ts frontend/src/components/templates/template-preview-modal.tsx frontend/src/components/tutorials/migrate-snapshot.ts

/**
 * A node saved with Seedance 1.5 (retired 2026-10-25) loads as Seedance 2 Mini,
 * the model the server runs it as, so its picker and its quoted price name
 * the model the run is charged for.
 */
describe("migrateRetiredVideoProviders", () => {
  it("loads a retired model as the model it runs as, by copy", () => {
    const saved = { id: "v", type: "generate-video", data: { provider: "seedance", duration: 8 } }
    const [loaded] = migrateRetiredVideoProviders([saved])
    expect(loaded.data).toEqual({ provider: "seedance-2-mini", duration: 8 })
    expect(saved.data.provider).toBe("seedance")
  })

  it("a node saved on seedance-2-extend loads on seedance-2-5-extend", () => {
    const saved = { id: "x", type: "extend-video", data: { provider: "seedance-2-extend", duration: 12, resolution: "1080p" } }
    const [loaded] = migrateRetiredVideoProviders([saved])
    expect(loaded.data).toEqual({ provider: "seedance-2-5-extend", duration: 12, resolution: "1080p" })
    expect(saved.data.provider).toBe("seedance-2-extend")
  })

  it("passes every other node through by reference", () => {
    const live = { id: "v", type: "generate-video", data: { provider: "kling" } }
    const none = { id: "t", type: "text", data: { text: "seedance" } }
    const out = migrateRetiredVideoProviders([live, none])
    expect(out[0]).toBe(live)
    expect(out[1]).toBe(none)
  })

  it("leaves what a node remembers of a retired model as it is, and never needs it", () => {
    const remembered = { id: "v", type: "generate-video", data: { provider: "veo3.1", __retiredChoices: { provider: "veo3.1" } } }
    const [loaded] = migrateRetiredVideoProviders([remembered])
    expect(loaded.data).toEqual({ provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } })
    // A node already on the model it runs as, still remembering: passed through untouched.
    const settled = { id: "w", type: "generate-video", data: { provider: "veo3_lite", __retiredChoices: { provider: "veo3" } } }
    expect(migrateRetiredVideoProviders([settled])[0]).toBe(settled)
    // A node with no memory migrates exactly as before.
    expect(migrateRetiredVideoProviders([{ id: "x", data: { provider: "veo3" } }])[0]!.data).toEqual({ provider: "veo3_lite" })
  })

  it.each([
    "hooks/use-workflow-store.ts",
    "hooks/use-app-runner-store.ts",
    "hooks/use-presentation-store.ts",
    "components/templates/template-preview-modal.tsx",
    "components/tutorials/migrate-snapshot.ts",
  ])("every load path runs it: %s", (file) => {
    const src = readFileSync(resolve(__dirname, "../..", file), "utf8")
    expect(src).toMatch(/migrateRetiredVideoProviders\(/)
  })
})

/**
 * The editor's load (decided 2026-12-15): a VEO Extend node saved on a retired
 * tier loads on Lite, the tier every run and price already reads it as.
 */
describe("migrateRetiredVeoExtendTiers", () => {
  it.each(["fast", "quality", "FAST", " Quality "])("a VEO Extend node on %j loads on lite, by copy, its memory carried", (model) => {
    const saved = { id: "x", type: "extend-video", data: { provider: "veo-extend", model, seeds: 12345, __retiredChoices: { model } } }
    const [loaded] = migrateRetiredVeoExtendTiers([saved])
    expect(loaded!.data).toEqual({ provider: "veo-extend", model: "lite", seeds: 12345, __retiredChoices: { model } })
    expect(saved.data.model).toBe(model)
  })

  it("leaves Lite, no tier, an unknown value, another model's and another node's `model` exactly as stored", () => {
    const nodes = [
      { id: "a", type: "extend-video", data: { provider: "veo-extend", model: "lite" } },
      { id: "b", type: "extend-video", data: { provider: "veo-extend", model: "LITE" } },
      { id: "c", type: "extend-video", data: { provider: "veo-extend" } },
      { id: "d", type: "extend-video", data: { provider: "veo-extend", model: "" } },
      { id: "e", type: "extend-video", data: { provider: "veo-extend", model: "ultra" } },
      { id: "f", type: "extend-video", data: { provider: "runway-extend", model: "fast" } },
      { id: "g", type: "generate-video", data: { provider: "veo3_lite", model: "quality" } },
      { id: "h", type: "extend-video", data: undefined },
    ]
    const out = migrateRetiredVeoExtendTiers(nodes)
    nodes.forEach((n, i) => expect(out[i], n.id).toBe(n))
  })

  it("is the editor's alone: its two load paths run it, after the memory", () => {
    const src = readFileSync(resolve(__dirname, "../..", "hooks/use-workflow-store.ts"), "utf8")
    expect(src.match(/migrateRetiredVeoExtendTiers\(/g)?.length).toBe(2)
    expect(src).toMatch(/migrateRetiredVeoExtendTiers\(migrateRetiredVideoProviders\(migrateRetiredImageNodes\(rememberRetiredChoices\(nodes\)\)\)\)/)
  })
})
