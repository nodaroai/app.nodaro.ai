import { describe, it, expect } from "vitest"
import { PICKER_CATALOGS } from "../picker-catalogs.js"
import { directionDropGroup } from "../direction-registry.js"
import { getParameterCustomText, getParameterPromptHint } from "../parameter-prompt-hint.js"
import { videoDropGroupForPicker, wiredPickerHint } from "../wired-video-hint.js"

/**
 * A WIRED picker's drop group is derived from two registries — its catalog's
 * value fields (`PICKER_CATALOGS`) and those fields' direction rows
 * (`DIRECTION_FIELDS.dropGroup`) — so the same pick drops in the same turn
 * whether it is wired or stored on the node (decided 2026-12-13). These tests
 * pin the derivation and what each hint keeps.
 */

/** The value fields a catalog's pick is written to. */
const valueFields = (c: (typeof PICKER_CATALOGS)[number]): readonly string[] =>
  c.kind === "single" ? (c.valueField !== undefined ? [c.valueField] : []) : (c.fields ?? [])

/** A node of the catalog's type with a real pick (one that renders) on its first value field. */
function pickedNode(nodeType: string, extra: Record<string, unknown> = {}) {
  const catalog = PICKER_CATALOGS.find((c) => c.nodeType === nodeType)!
  const field = valueFields(catalog)[0]!
  const options = catalog.kind === "single" ? catalog.options! : catalog.dimensions!.find((d) => d.field === field)!.options
  const node = (id: string) => ({ id: `n-${nodeType}`, type: nodeType, data: { [field]: id, ...extra } })
  const option = options.find((o) => getParameterPromptHint(node(o.id), undefined, { surface: "video" }) !== getParameterCustomText(node(o.id)))
  return node(option!.id)
}

describe("videoDropGroupForPicker — derived from the two registries", () => {
  it("pins the picker types that take a group", () => {
    const grouped = Object.fromEntries(
      PICKER_CATALOGS.flatMap((c) => {
        const group = videoDropGroupForPicker(c.nodeType)
        return group ? [[c.nodeType, group]] : []
      }),
    )
    expect(grouped).toEqual({
      setting: "scene",
      atmosphere: "scene",
      style: "look",
      "color-look": "look",
      mood: "look",
      photographer: "look",
      aesthetic: "look",
      era: "scene",
      "photo-genre": "look",
      backdrop: "scene",
      "render-quality": "look",
      "composition-effects": "look",
      "action-fx": "effect",
      "loop-subject": "effect",
      "post-process-effects": "look",
      "camera-motion": "camera",
      lens: "framing",
      "camera-format": "look",
      transition: "effect",
      pose: "framing",
      framing: "framing",
      // Its rows span two groups: with no pick named, the more important one.
      lighting: "scene",
      temporal: "effect",
      "exposure-settings": "look",
    })
  })

  it("gives no group to the user's own text, the Motion setting or a non-direction picker", () => {
    for (const type of [
      "text-prompt",
      "tone",
      "style-guide",
      "motion",
      "person",
      "styling",
      "held-prop",
      "character-motion",
      "character-fx",
      // Its fields share one name (`era`) with a direction row; not all of them do.
      "music-genre",
      undefined,
    ]) {
      expect(videoDropGroupForPicker(type), String(type)).toBeUndefined()
    }
  })

  it("names every catalog whose value fields span groups: only Lighting", () => {
    // A new one is a decision: its pick drops in the turn of the most
    // important group among the fields it sets.
    const spanning = PICKER_CATALOGS.filter((catalog) => {
      const groups = new Set(valueFields(catalog).map((f) => directionDropGroup(f)))
      return groups.size > 1 && !groups.has(undefined)
    }).map((c) => c.nodeType)
    expect(spanning).toEqual(["lighting"])
  })

  it("gives a Lighting pick the most important group among the fields it sets", () => {
    expect(videoDropGroupForPicker("lighting", { lightingStyle: "rembrandt" })).toBe("look")
    expect(videoDropGroupForPicker("lighting", { timeOfDay: "night" })).toBe("scene")
    expect(videoDropGroupForPicker("lighting", { timeOfDay: "night", lightingStyle: "rembrandt" })).toBe("scene")
    expect(videoDropGroupForPicker("lighting", { timeOfDay: "", lightingStyle: ["rembrandt"] })).toBe("look")
    expect(wiredPickerHint({ id: "l", type: "lighting", data: { timeOfDay: "night", hintMode: "compact" } }, undefined, "video")).toEqual({
      text: "night lighting",
      group: "scene",
    })
  })
})

describe("wiredPickerHint", () => {
  it("keeps exactly the picker's own pre/post text when dropped, for every grouped type", () => {
    for (const catalog of PICKER_CATALOGS) {
      if (videoDropGroupForPicker(catalog.nodeType) === undefined) continue
      for (const custom of [{}, { preText: "before words" }, { postText: "after words" }, { preText: "before words", postText: "after words" }]) {
        const node = pickedNode(catalog.nodeType, custom)
        // The same node with no pick: what the hint reads with the catalog fragment gone.
        const cleared = { ...node, data: { ...custom } }
        expect(getParameterCustomText(node), catalog.nodeType).toBe(getParameterPromptHint(cleared, undefined, { surface: "video" }))
        const hint = wiredPickerHint(node, undefined, "video")
        expect(hint, catalog.nodeType).toBeDefined()
        expect(hint!.remains ?? "", catalog.nodeType).toBe(getParameterCustomText(node))
      }
    }
  })

  it("a full look picker falls back to its compact form; a compact one has no shorter form", () => {
    const full = wiredPickerHint({ id: "s", type: "style", data: { style: "cinematic", preText: "moody" } }, undefined, "video")!
    expect(full).toEqual({
      text: "moody, Live-action cinema footage, shot on film: dramatic motivated lighting, rich cinematic colour grading, shallow depth of field, widescreen framing, fine film grain.",
      shorter: ["moody, cinematic"],
      group: "look",
      remains: "moody",
    })
    expect(wiredPickerHint({ id: "s", type: "style", data: { style: "cinematic", hintMode: "compact" } }, undefined, "video")).toEqual({
      text: "cinematic",
      group: "look",
    })
  })

  it("a full framing picker falls back to its compact form too", () => {
    expect(wiredPickerHint({ id: "f", type: "framing", data: { shotSize: "close-up" } }, undefined, "video")).toEqual({
      text: "close-up shot, the subject's face fills the frame",
      shorter: ["close-up"],
      group: "framing",
    })
  })

  it("a compact motion picker falls back to its bare term; a full one to its compact form, then its bare term", () => {
    const node = { id: "cm", type: "camera-motion", data: { cameraMotion: "dolly-in", hintMode: "compact" } }
    const graph = { nodes: [node], edges: [] }
    const compactText = getParameterPromptHint(node, graph, { surface: "video" })
    expect(wiredPickerHint(node, graph, "video")).toEqual({
      text: compactText,
      shorter: ["dolly in"],
      group: "camera",
    })
    const fullNode = { ...node, data: { cameraMotion: "dolly-in" } }
    expect(wiredPickerHint(fullNode, { nodes: [fullNode], edges: [] }, "video")).toEqual({
      text: getParameterPromptHint(fullNode, { nodes: [fullNode], edges: [] }, { surface: "video" }),
      shorter: [compactText, "dolly in"],
      group: "camera",
    })
  })

  it("reads the kept-text helpers from inside the package: no entry exports them", async () => {
    const entry = await import("../entries/picker-catalogs.js")
    for (const name of ["getParameterKeptText", "getParameterPromptHintKeepingNested"]) {
      expect(entry).not.toHaveProperty(name)
    }
    expect(entry).toHaveProperty("getParameterPromptHint")
    expect(entry).toHaveProperty("wiredPickerHint")
  })

  it("off video, and for a type with no group, is the text alone", () => {
    expect(wiredPickerHint({ id: "s", type: "style", data: { style: "cinematic" } }, undefined, "image")).toEqual({
      text: getParameterPromptHint({ id: "s", type: "style", data: { style: "cinematic" } }),
    })
    expect(wiredPickerHint({ id: "t", type: "text-prompt", data: { text: "a quiet harbour" } }, undefined, "video")).toEqual(
      { text: getParameterPromptHint({ id: "t", type: "text-prompt", data: { text: "a quiet harbour" } }, undefined, { surface: "video" }) },
    )
    expect(wiredPickerHint({ id: "x", type: "style", data: {} }, undefined, "video")).toBeUndefined()
  })
})
