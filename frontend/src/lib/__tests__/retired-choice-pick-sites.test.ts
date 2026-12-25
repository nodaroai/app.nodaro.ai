// @test-watches frontend/src/components/editor/config-panels/video-configs.tsx frontend/src/components/editor/config-panels/kling3-studio-config.tsx frontend/src/components/nodes/use-generate-video-strip-model.ts frontend/src/components/nodes/node-quick-configs.tsx frontend/src/components/presentation/quick-field-card.tsx
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { NODE_MAPPABLE_FIELDS } from "@nodaro/shared/nodes"
import { NODE_QUICK_CONFIGS, quickConfigChoicePatch } from "@/components/nodes/node-quick-configs"
import { generateVideoModelSwitchPatch } from "@/components/nodes/use-generate-video-strip-model"
import { RETIRED_NOTE_NODES } from "./retired-note-nodes.fixture"

/**
 * The note under a node's model goes in exactly two ways: the note's own close
 * button, or a person's pick of a model on that node — any pick, the running
 * model picked again included. So EVERY place a person picks the model of a
 * node the note is shown on writes the pick through `withPickedChoice` (the
 * pick and the forgetting in one write), and every Radix Select among them,
 * which tells `onValueChange` nothing of the running model picked again, also
 * forgets through `onRepick`. A fail-safe snap or a preset is not a pick: it
 * goes through none of these, and the note's own guard hides the note when it
 * moves the model.
 *
 * The node types the note is shown on (`RETIRED_NOTE_NODES`), and every surface
 * that picks their model, by file. A new model picker for one of them joins
 * this census. The model's card in the editor's Present tab is held by the real
 * tab, opened on each of these types:
 * components/presentation/__tests__/model-card-retired-choice.test.tsx.
 */

const HELD = { provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } }
const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8")

/** A settings panel's model field: the JSX of its `field="provider"` MappableField, and the panel from there on. */
function modelFieldOf(src: string, panel: string): { readonly jsx: string; readonly from: string } {
  const start = src.indexOf(`function ${panel}(`)
  expect(start, panel).toBeGreaterThan(-1)
  const field = src.indexOf('<MappableField field="provider"', start)
  const end = src.indexOf("</MappableField>", field)
  expect(field, panel).toBeGreaterThan(-1)
  expect(end, panel).toBeGreaterThan(field)
  return { jsx: src.slice(field, end), from: src.slice(field) }
}
/** The panels whose model is Radix's Select; Generate Video's is the searchable list, which reports the running model picked again. */
const RADIX_PANELS: ReadonlySet<string> = new Set(["GenerateVideoProConfigImpl", "ExtendVideoConfig"])

describe("every model pick on a node the note is shown on forgets the retired model", () => {
  const panels = read("components/editor/config-panels/video-configs.tsx")

  it("the note is under the model of exactly the listed panels, each reading the node's data", () => {
    // Their model notes, and Extend Video's note of VEO Extend's retired tier (below).
    expect(panels.match(/<RetiredModelNote /g)?.length).toBe(RETIRED_NOTE_NODES.length + 1)
    expect(panels.match(/<RetiredModelNote data=\{data\} field="provider" /g)?.length).toBe(RETIRED_NOTE_NODES.length)
  })

  it("VEO Extend's retired tier has a note of its own in Extend Video, under the model's, and no picker: only its close forgets it", () => {
    const start = panels.indexOf("function ExtendVideoConfig(")
    const modelNote = panels.indexOf('<RetiredModelNote data={data} field="provider"', start)
    const tierNote = panels.indexOf('<RetiredModelNote data={data} field="model"', start)
    expect(modelNote).toBeGreaterThan(start)
    expect(tierNote).toBeGreaterThan(modelNote)
    expect(panels.slice(tierNote, panels.indexOf("/>", tierNote))).toContain('value={data.provider === "veo-extend" ? (data as Record<string, unknown>).model : undefined}')
    // Nothing in the panels picks a tier, so nothing forgets one but the note itself.
    expect(panels).not.toMatch(/withPickedChoice\(data, "model"/)
    expect(panels).not.toMatch(/repickForgets\(data, "model"/)
  })

  it.each(RETIRED_NOTE_NODES)("$panel: its picker writes through withPickedChoice, and its note reads the model it shows", ({ panel }) => {
    const { jsx, from } = modelFieldOf(panels, panel)
    expect(jsx).toMatch(/withPickedChoice\(data, "provider", \{ provider: v/)
    if (RADIX_PANELS.has(panel)) expect(jsx).toContain('onRepick={repickForgets(data, "provider", onUpdate)}')
    expect(from.slice(from.indexOf("<RetiredModelNote"))).toMatch(/^<RetiredModelNote data=\{data\} field="provider" value=\{[^}]+\} onUpdate=\{onUpdate\} \/>/)
  })

  // A run of Generate Video or Generate Video Pro takes the model a connected Provider names, so the note about the
  // node's own goes with the control that Provider replaces (MappableField's `note`). A run of Extend Video reads the
  // node's own model whatever is connected, so its note stays.
  it.each(RETIRED_NOTE_NODES)("$type: its note goes while a source sets the model exactly where a run takes the model from one", ({ type, panel }) => {
    const runTakesIt = (NODE_MAPPABLE_FIELDS[type] ?? []).includes("provider")
    expect(/\snote=\{<RetiredModelNote data=\{data\} field="provider" /.test(modelFieldOf(panels, panel).jsx)).toBe(runTakesIt)
  })

  it("Kling 3.0's studio panel, the settings panel of a Generate Video node on that model, picks through withPickedChoice too", () => {
    expect(panels).toMatch(/if \(currentProvider === "kling-3\.0"\) \{\s*return <Suspense fallback=\{null\}><Kling3StudioConfig /)
    const studio = read("components/editor/config-panels/kling3-studio-config.tsx")
    // Its one model list, and no write of a model past it.
    expect(studio.match(/<ModelSearchSelect$/gm)?.length).toBe(1)
    expect(studio.match(/provider: v as ImageToVideoData/g)?.length).toBe(1)
    expect(studio).toMatch(/onChange=\{\(v\) => onUpdate\(withPickedChoice\(data, "provider", \{ provider: v/)
  })

  it("the canvas strip of a node (Generate Video's own model list) forgets, the running model picked again included", () => {
    expect(generateVideoModelSwitchPatch(HELD, "kling-4")).toMatchObject({ provider: "kling-4", __retiredChoices: undefined })
    expect(generateVideoModelSwitchPatch(HELD, "veo3_lite")).toMatchObject({ provider: "veo3_lite", __retiredChoices: undefined })
    expect(generateVideoModelSwitchPatch({ provider: "veo3_lite" }, "kling-4")).not.toHaveProperty("__retiredChoices")
  })

  it.each(RETIRED_NOTE_NODES)(
    "the quick strip's model control of $type forgets on a pick, and its Select forgets the running model picked again",
    ({ type }) => {
      const control = NODE_QUICK_CONFIGS()[type]?.find((c) => c.field === "provider")
      expect(control, type).toBeDefined()
      expect(quickConfigChoicePatch(control!, "veo3_lite", HELD)).toMatchObject({ __retiredChoices: undefined })
      expect(quickConfigChoicePatch(control!, "veo3_lite", { provider: "veo3_lite" })).not.toHaveProperty("__retiredChoices")
    },
  )

  it("a quick control of another field leaves the model's memory", () => {
    const aspect = NODE_QUICK_CONFIGS()["generate-video"]?.find((c) => c.field === "aspectRatio")
    expect(aspect).toBeDefined()
    expect(quickConfigChoicePatch(aspect!, "9:16", HELD)).not.toHaveProperty("__retiredChoices")
  })

  // The app card of a strip-derived field draws none of these types' models today (each declares its own model
  // field), and follows the strip's rule for the type whose model it would.
  it.each([
    ["the strip", "components/nodes/node-quick-configs.tsx", /onRepick=\{\(v\) => \{[\s\S]{0,200}repickForgets\(data, control\.field/],
    ["the card of a strip-derived field", "components/presentation/quick-field-card.tsx", /onRepick=\{\(v\) => \{[\s\S]{0,200}repickForgets\(nodeData, control\.field/],
  ])("%s (%s): its Radix Select forgets the value picked again", (_surface, file, re) => {
    expect(read(file)).toMatch(re)
  })
})
