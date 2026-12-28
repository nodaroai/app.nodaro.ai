import { describe, expect, it } from "vitest"
import { klingImage4EstimatedItems, klingImage4ItemsFromSubjects } from "../kling-image-4-items.js"
import { pricedEstimatedImages } from "../input-image-pricing.js"

// A Character node with a portrait and `extra` further views (poses).
const character = (id: string, name: string, extra: number) => ({
  id,
  type: "character",
  data: {
    characterName: name,
    defaultAssetUrl: `https://cdn.test/${id}-portrait.png`,
    poses: Array.from({ length: extra }, (_, i) => ({ name: `pose ${i + 1}`, url: `https://cdn.test/${id}-pose-${i + 1}.png` })),
  },
})
const node = { id: "g", type: "generate-image", data: {} }
const assets = (source: string) => ({ source, target: "g", targetHandle: "assets", sourceHandle: "output" })
const items = (nodes: { id: string; type: string; data: unknown }[], edges: { source: string; target: string; targetHandle: string; sourceHandle?: string }[], data: Record<string, unknown> = {}) =>
  klingImage4EstimatedItems("kling-image-4", data, "g", [node, ...nodes], edges)

describe("Kling Image 4.0 input items: the route's count and every estimate's", () => {
  it("a subject is one item of at most 4 views; its further views are plain references", () => {
    expect(klingImage4ItemsFromSubjects(4, [4])).toBe(1)
    expect(klingImage4ItemsFromSubjects(5, [5])).toBe(2)
    expect(klingImage4ItemsFromSubjects(6, [6])).toBe(3)
    expect(klingImage4ItemsFromSubjects(1, [1])).toBe(1)
  })

  it("a wired character with 1, 4, 5 and 6 views", () => {
    expect(items([character("c", "Kira", 0)], [assets("c")])).toBe(1)
    expect(items([character("c", "Kira", 3)], [assets("c")])).toBe(1)
    expect(items([character("c", "Kira", 4)], [assets("c")])).toBe(2)
    expect(items([character("c", "Kira", 5)], [assets("c")])).toBe(3)
  })

  it("a reference wired twice, or listed twice, counts once", () => {
    const upload = { id: "u", type: "upload-image", data: { imageUrl: "https://cdn.test/u.png" } }
    const ref = { source: "u", target: "g", targetHandle: "references", sourceHandle: "output" }
    expect(items([upload], [ref, { ...ref }])).toBe(1)
    expect(items([], [], { referenceImageUrls: ["https://cdn.test/a.png", "https://cdn.test/a.png"] })).toBe(1)
  })

  it("a Reference Sheet's panels are an item each, one sent already counted once", () => {
    const panels = ["https://cdn.test/front.png", "https://cdn.test/back.png", "https://cdn.test/side.png"]
    const sheet = (panelUrls: string[]) => ({ id: "s", type: "reference-sheet", data: { panelUrls } })
    const wire = { source: "s", target: "g", targetHandle: "references", sourceHandle: "panels" }
    expect(items([sheet(panels)], [wire])).toBe(3)
    expect(items([sheet(panels)], [wire], { referenceImageUrls: [panels[0]!] })).toBe(3)
    expect(items([sheet([])], [wire])).toBe(1)
  })

  it("a sheet's panels wired to the source input: the first is the source, every other one an item", () => {
    const panels = ["https://cdn.test/front.png", "https://cdn.test/back.png", "https://cdn.test/side.png"]
    const sheet = { id: "s", type: "reference-sheet", data: { panelUrls: panels } }
    const wire = { source: "s", target: "g", targetHandle: "image", sourceHandle: "panels" }
    expect(items([sheet], [wire])).toBe(2)
    expect(items([sheet], [wire, { source: "u", target: "g", targetHandle: "image", sourceHandle: "output" }])).toBe(3)
    expect(items([sheet], [{ ...wire, sourceHandle: "sheet" }])).toBe(0)
  })

  it("three 4-view characters and a plain reference are four items", () => {
    expect(items([character("a", "Ann", 3), character("b", "Bo", 3), character("c", "Cy", 3)], [assets("a"), assets("b"), assets("c")], { referenceImageUrls: ["https://cdn.test/x.png"] })).toBe(4)
  })

  it("pricedEstimatedImages uses it for Kling with a graph; other models keep their count", () => {
    const graph = { nodeId: "g", nodes: [node, character("c", "Kira", 5)], edges: [assets("c")] }
    expect(pricedEstimatedImages("kling-image-4", {}, 1, graph)).toBe(3)
    expect(pricedEstimatedImages("seedream-5-5", {}, 1, graph)).toBe(1)
  })
})

describe("with the prompt known, a character counts the views the run attaches", () => {
  it("named nowhere: its portrait alone; named by two views: those two", () => {
    const c = character("c", "Kira", 5)
    expect(items([c], [assets("c")], { prompt: "a walk in the park" })).toBe(1)
    expect(items([c], [assets("c")], { prompt: "@kira:1:pose-1 then @kira:1:pose-2" })).toBe(1)
    expect(items([c], [assets("c")], { prompt: "@kira:1 @kira:1:pose-1 @kira:1:pose-2 @kira:1:pose-3 @kira:1:pose-4" })).toBe(2)
  })

  it("a mention that names a role and no view is the portrait", () => {
    const c = character("c", "Kira", 5)
    expect(items([c], [assets("c")], { prompt: "@kira:1:clothes" })).toBe(1)
    // The portrait and four views: one subject, and one plain reference.
    expect(items([c], [assets("c")], { prompt: "@kira:1:clothes @kira:1:pose-1 @kira:1:pose-2 @kira:1:pose-3 @kira:1:pose-4" })).toBe(2)
  })

  it("a character that never had a name answers to its former one", () => {
    const unnamed = { id: "c", type: "character", data: { ...character("c", "", 5).data, characterName: undefined } }
    const named = (name: string) => ["", ":pose-1", ":pose-2", ":pose-3", ":pose-4"].map((view) => `@${name}:1${view}`).join(" ")
    expect(items([unnamed], [assets("c")], { prompt: named("character-1") })).toBe(2)
    expect(items([unnamed], [assets("c")], { prompt: named("character") })).toBe(2)
  })

  it("a prompt wired in, or a {Label} in it, is not known: every view counts", () => {
    const c = character("c", "Kira", 5)
    expect(items([c], [assets("c"), { source: "t", target: "g", targetHandle: "prompt" }], { prompt: "x" })).toBe(3)
    expect(items([c], [assets("c")], { prompt: "{Scene}" })).toBe(3)
  })

  it("an edit counts its source once, its own or its first image wire", () => {
    expect(klingImage4EstimatedItems("kling-image-4-i2i", { sourceImageUrl: "https://cdn.test/s.png" }, "g", [node], [])).toBe(1)
    expect(klingImage4EstimatedItems("kling-image-4-i2i", {}, "g", [node], [{ source: "u", target: "g", targetHandle: "image" }])).toBe(1)
  })
})

describe("an edit whose media were put in an order", () => {
  const picture = (name: string) => ({ generatedResults: [{ url: `https://cdn.test/${name}.png` }] })
  const sheet = { id: "s", type: "reference-sheet", data: { ...picture("sheet"), panelUrls: ["front", "back", "side"].map((name) => `https://cdn.test/${name}.png`) } }
  const upload = { id: "u", type: "upload-image", data: { url: "https://cdn.test/u.png" } }
  const onImage = (source: string, sourceHandle: string, targetHandle = "image") => ({ source, target: "g", targetHandle, sourceHandle })
  const panels = onImage("s", "panels")
  const photo = onImage("u", "image")
  const edited = (nodes: { id: string; type: string; data: unknown }[], edges: Parameters<typeof items>[1], data: Record<string, unknown> = { connectedMediaOrder: ["u", "s"] }) =>
    klingImage4EstimatedItems("kling-image-4-i2i", { prompt: "a hat", ...data }, "g", [node, ...nodes], edges)

  it("sends a Reference Sheet as one picture, wired first or last; as wired, each of its panels is one", () => {
    for (const edges of [[panels, photo], [photo, panels]]) {
      expect(edited([sheet, upload], edges, {})).toBe(4)
      expect(edited([sheet, upload], edges, { connectedMediaOrder: [] })).toBe(4)
      expect(edited([sheet, upload], edges)).toBe(2)
    }
    expect(edited([sheet], [panels])).toBe(1)
  })

  it("the panels stay counted for a sheet that has no picture of its own, and beside what may send more than one", () => {
    expect(edited([{ ...sheet, data: { panelUrls: sheet.data.panelUrls } }], [panels])).toBe(3)
    expect(edited([sheet, character("c", "Kira", 2)], [panels, onImage("c", "characterRef")])).toBe(4)
    expect(edited([sheet, upload], [panels, onImage("u", "image", "mask")])).toBe(3)
    expect(edited([sheet], [panels], { connectedMediaOrder: ["s"], characterDefinitionIds: ["kira"] })).toBe(4)
    expect(edited([sheet], [panels], { connectedMediaOrder: ["s"], extraRefs: [{ url: "https://cdn.test/x.png", characterSlug: "kira" }] })).toBe(4)
    // A character wired by its plain image pip is a picture like any other.
    expect(edited([sheet, character("c", "Kira", 2)], [panels, onImage("c", "image")])).toBe(2)
  })
})

describe("a character the run cannot group", () => {
  it("one with no slug counts each image it sends as its own item, as the run does", () => {
    // A Character node wired by its plain image pip has no slug for the node it feeds.
    const plain = { ...character("c", "Kira", 3), data: { defaultAssetUrl: "https://cdn.test/c.png", poses: [{ name: "pose 1", url: "https://cdn.test/c-0.png" }] } }
    const n = klingImage4EstimatedItems("kling-image-4", {}, "g", [node, plain], [{ source: "c", target: "g", targetHandle: "assets", sourceHandle: "image" }])
    expect(n).toBe(1)
  })
})

describe("pictures attached by hand, in the editor's shape", () => {
  it("{ id, url } uploads count, each once, as the run reads them", async () => {
    const { manualReferenceImages } = await import("../manual-reference-images.js")
    const uploads = [{ id: "a", url: "https://cdn.test/a.png" }, { id: "b", url: "https://cdn.test/b.png" }, { id: "c", url: "https://cdn.test/a.png" }]
    expect(manualReferenceImages({ referenceImageUrls: uploads }).map((r) => r.url)).toEqual(["https://cdn.test/a.png", "https://cdn.test/b.png", "https://cdn.test/a.png"])
    expect(items([], [], { referenceImageUrls: [{ id: "a", url: "https://cdn.test/a.png" }] })).toBe(1)
    expect(items([], [], { referenceImageUrls: uploads })).toBe(2)
    // The older single field counts only when there is no list, as the run reads it.
    expect(items([], [], { referenceImageUrl: "https://cdn.test/old.png" })).toBe(1)
    expect(items([], [], { referenceImageUrls: [{ id: "a", url: "https://cdn.test/a.png" }], referenceImageUrl: "https://cdn.test/old.png" })).toBe(1)
  })
})

describe("pictures a story step placed on the node", () => {
  const placed = { extractedReferenceUrls: ["https://cdn.test/kept.png", "https://cdn.test/kept-too.png"] }

  it("are counted, on Kling Image 4.0 each once", () => {
    expect(items([], [], placed)).toBe(2)
    expect(items([], [], { ...placed, referenceImageUrls: ["https://cdn.test/kept.png"] })).toBe(2)
    expect(pricedEstimatedImages("seedream-5-5", placed, 1)).toBe(3)
  })
})
