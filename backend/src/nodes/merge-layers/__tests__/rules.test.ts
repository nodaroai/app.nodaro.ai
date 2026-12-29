/**
 * The Merge Layers rule (@nodaro/render-rules `layer-merge.ts`): which layers a
 * run draws, in what order, and where each goes on the base. The route, the
 * workflow payload, the worker and the editor all read it.
 */
import { describe, it, expect } from "vitest"
import {
  LAYER_MERGE_MAX_ENTRIES,
  LAYER_MERGE_MAX_LAYERS,
  layerMergeFormat,
  layerMergePlacement,
  layerMergePlan,
  layerMergeProblemText,
  layerMergeRunSettings,
} from "@nodaro/render-rules"

const BASE = "https://media.test/base.png"
const A = "https://media.test/a.png"
const B = "https://media.test/b.png"
const C = "https://media.test/c.png"
const NORM = { x1: 100, y1: 200, x2: 600, y2: 700 }
const PX = { x1: 10, y1: 20, x2: 110, y2: 220 }

const layersOf = (request: Parameters<typeof layerMergePlan>[0]) => {
  const plan = layerMergePlan(request)
  if ("problem" in plan) throw new Error(`refused: ${plan.problem.code}`)
  return plan.layers
}
const problemOf = (request: Parameters<typeof layerMergePlan>[0]) => {
  const plan = layerMergePlan(request)
  if ("layers" in plan) throw new Error("not refused")
  return plan.problem
}

describe("layerMergePlan: which layers, and each one's data", () => {
  it("layer files with no data: every layer, in list order, with no box", () => {
    expect(layersOf({ layerUrls: [A, B] })).toEqual([
      { url: A, position: 1, zIndex: 1 },
      { url: B, position: 2, zIndex: 2 },
    ])
  })

  it("data is matched by the file's link, never by its place in the list", () => {
    const layers = layersOf({
      layerUrls: [A, B],
      layerData: [
        { url: B, zIndex: 1, boxNormalized: NORM },
        { url: A, zIndex: 2, box: PX },
      ],
    })
    // Drawn lowest first: B (zIndex 1) under A (zIndex 2); each keeps its place in the layer list.
    expect(layers).toEqual([
      { url: B, position: 2, zIndex: 1, boxNormalized: NORM },
      { url: A, position: 1, zIndex: 2, box: PX },
    ])
  })

  it("with layer data given, a file no entry names is refused by its place, never stretched over the picture", () => {
    expect(problemOf({ layerUrls: [A, C], layerData: [{ url: A, zIndex: 5, boxNormalized: NORM }] })).toEqual({ code: "layer-unmatched", position: 2 })
    // By place too: two files, one entry.
    expect(problemOf({ layerUrls: [A, B], layerData: [{ zIndex: 1 }] })).toEqual({ code: "layer-unmatched", position: 2 })
    // A layer the run leaves out is not asked for an entry.
    expect(layersOf({ layerUrls: [A, C], layerData: [{ url: A, zIndex: 5 }], layersToMerge: [1] })).toEqual([{ url: A, position: 1, zIndex: 5 }])
    expect(layerMergeProblemText({ code: "layer-unmatched", position: 2 })).toContain("layer 2")
  })

  it("a file whose link differs from its entry's only past the ? or # takes that entry; an exact link is matched first", () => {
    const signed = `${A}?X-Signature=abc#frag`
    expect(layersOf({ layerUrls: [signed], layerData: [{ url: `${A}?X-Signature=other`, zIndex: 3, boxNormalized: NORM }] })).toEqual([
      { url: signed, position: 1, zIndex: 3, boxNormalized: NORM },
    ])
    // Two copies of one file: the exact one keeps its own entry, the other takes what is left.
    expect(layersOf({ layerUrls: [`${A}?v=2`, `${A}?v=1`], layerData: [{ url: `${A}?v=1`, zIndex: 1, box: PX }, { url: `${A}?v=9`, zIndex: 2, boxNormalized: NORM }] })).toEqual([
      { url: `${A}?v=1`, position: 2, zIndex: 1, box: PX },
      { url: `${A}?v=2`, position: 1, zIndex: 2, boxNormalized: NORM },
    ])
    // A different file is no match.
    expect(problemOf({ layerUrls: [B], layerData: [{ url: A }] })).toEqual({ code: "layer-unmatched", position: 1 })
  })

  it("a box far outside the picture is refused: a share past one whole picture either side, a pixel no picture has", () => {
    expect(problemOf({ layerData: [{ url: A, boxNormalized: { x1: 0, y1: 0, x2: 2001, y2: 500 } }] })).toEqual({ code: "box-out-of-range", position: 1 })
    expect(problemOf({ layerData: [{ url: A, boxNormalized: { x1: -1001, y1: 0, x2: 500, y2: 500 } }] })).toEqual({ code: "box-out-of-range", position: 1 })
    expect(problemOf({ layerData: [{ url: A }, { url: B, box: { x1: 0, y1: 0, x2: 1e9, y2: 10 } }] })).toEqual({ code: "box-out-of-range", position: 2 })
    expect(problemOf({ layerData: [{ url: A, box: { x1: 0, y1: 0, x2: Infinity, y2: 10 } }] })).toEqual({ code: "box-invalid", position: 1 })
    // Partly outside is a layer to crop, not a mistake.
    expect(layersOf({ layerData: [{ url: A, boxNormalized: { x1: -200, y1: 900, x2: 300, y2: 1400 } }] })).toHaveLength(1)
    expect(layersOf({ layerData: [{ url: A, box: { x1: -50, y1: 0, x2: 9000, y2: 100 } }] })).toHaveLength(1)
    expect(layerMergeProblemText({ code: "box-out-of-range", position: 4 })).toContain("Layer 4")
  })

  it("data is read by place only when no entry carries a link", () => {
    expect(layersOf({ layerUrls: [A, B], layerData: [{ zIndex: 2, boxNormalized: NORM }, { zIndex: 1 }] })).toEqual([
      { url: B, position: 2, zIndex: 1 },
      { url: A, position: 1, zIndex: 2, boxNormalized: NORM },
    ])
  })

  it("the same file listed twice takes one entry each, in order", () => {
    const layers = layersOf({ layerUrls: [A, A], layerData: [{ url: A, zIndex: 1, box: PX }, { url: A, zIndex: 2, boxNormalized: NORM }] })
    expect(layers).toEqual([
      { url: A, position: 1, zIndex: 1, box: PX },
      { url: A, position: 2, zIndex: 2, boxNormalized: NORM },
    ])
  })

  it("no layer files: the layers are the ones the data names by url", () => {
    expect(layersOf({ layerData: [{ url: A, zIndex: 2 }, { url: B }, { zIndex: 9 }] })).toEqual([
      { url: A, position: 1, zIndex: 2 },
      { url: B, position: 2, zIndex: 2 },
    ])
  })

  it("a split's layer data is read as it is delivered: its names, translated or not, are not the merge's to read", () => {
    const entry = { url: A, zIndex: 4, boxNormalized: NORM, name: "Fox", description: "A red fox", nameOriginal: "狐狸", descriptionOriginal: "一只红狐狸", baseUrl: BASE }
    expect(layersOf({ baseUrl: BASE, layerData: [entry] })).toEqual([{ url: A, position: 1, zIndex: 4, boxNormalized: NORM }])
    expect(layersOf({ baseUrl: BASE, layerData: JSON.stringify([entry]) })).toEqual([{ url: A, position: 1, zIndex: 4, boxNormalized: NORM }])
  })

  it("an entry is an object: a bare link in the list is refused, so every link sits under a field that names it", () => {
    expect(problemOf({ layerData: [{ url: A }, B] })).toEqual({ code: "data-unreadable" })
    expect(problemOf({ layerData: JSON.stringify([B]) })).toEqual({ code: "data-unreadable" })
  })

  it("the wire's JSON text reads as the list it carries; empty text is no data", () => {
    expect(layersOf({ layerData: JSON.stringify([{ url: A, zIndex: 1 }]) })).toEqual([{ url: A, position: 1, zIndex: 1 }])
    expect(problemOf({ layerData: "" })).toEqual({ code: "no-layers" })
    expect(problemOf({ layerData: "  " })).toEqual({ code: "no-layers" })
  })

  it("boxNormalized wins over box; a whole-picture box is kept as given", () => {
    const whole = { x1: 0, y1: 0, x2: 1000, y2: 1000 }
    expect(layersOf({ layerData: [{ url: A, zIndex: 1, box: PX, boxNormalized: whole }] })).toEqual([{ url: A, position: 1, zIndex: 1, boxNormalized: whole }])
  })

  it("equal stacking orders keep the list's order", () => {
    expect(layersOf({ layerData: [{ url: A, zIndex: 1 }, { url: B, zIndex: 1 }, { url: C, zIndex: 0 }] }).map((l) => l.url)).toEqual([C, A, B])
  })
})

describe("layerMergePlan: data of a run over several pictures", () => {
  const BASE_2 = "https://media.test/base-2.png"
  const data = [
    { url: A, zIndex: 1, baseUrl: BASE, row: 0 },
    { url: B, zIndex: 1, baseUrl: BASE_2, row: 1 },
    { url: C, zIndex: 2, baseUrl: BASE_2, row: 1 },
  ]

  it("is narrowed to the run's base when an entry names it", () => {
    expect(layersOf({ baseUrl: BASE_2, layerData: data }).map((l) => l.url)).toEqual([B, C])
    expect(layersOf({ baseUrl: BASE, layerData: data }).map((l) => l.url)).toEqual([A])
  })

  it("is used whole on a base none of it names (one split's layers on another picture)", () => {
    expect(layersOf({ baseUrl: "https://media.test/other.png", layerData: data }).map((l) => l.url)).toEqual([A, B, C])
  })

  it("an entry that names no base stays when the data is narrowed", () => {
    expect(layersOf({ baseUrl: BASE, layerData: [...data, { url: "https://media.test/d.png", zIndex: 3 }] }).map((l) => l.url)).toEqual([A, "https://media.test/d.png"])
  })
})

describe("layerMergePlan: layersToMerge", () => {
  const data = [{ url: A, zIndex: 3 }, { url: B, zIndex: 2 }, { url: C, zIndex: 1 }]

  it("keeps the layers at those places in the list, still drawn in stacking order", () => {
    expect(layersOf({ layerData: data, layersToMerge: [1, 3] })).toEqual([
      { url: C, position: 3, zIndex: 1 },
      { url: A, position: 1, zIndex: 3 },
    ])
  })

  it("none, or an empty list, keeps every layer; a place named twice counts once", () => {
    expect(layersOf({ layerData: data, layersToMerge: [] })).toHaveLength(3)
    expect(layersOf({ layerData: data })).toHaveLength(3)
    expect(layersOf({ layerData: data, layersToMerge: [2, 2] })).toEqual([{ url: B, position: 2, zIndex: 2 }])
  })

  it("a place past the end of the list is refused, naming it", () => {
    expect(problemOf({ layerData: data, layersToMerge: [4] })).toEqual({ code: "selection-missing", position: 4, count: 3 })
    expect(layerMergeProblemText({ code: "selection-missing", position: 4, count: 3 })).toBe("Layers to merge names layer 4, but there are 3 layers.")
    expect(layerMergeProblemText({ code: "selection-missing", position: 2, count: 1 })).toBe("Layers to merge names layer 2, but there is 1 layer.")
  })

  it("anything but whole numbers from 1 is refused", () => {
    for (const bad of [[0], [1.5], ["1"], [LAYER_MERGE_MAX_LAYERS + 1], "1,2", 3]) {
      expect(problemOf({ layerData: data, layersToMerge: bad }), JSON.stringify(bad)).toEqual({ code: "selection-invalid" })
    }
  })

  it("picks under the limit out of a list over it", () => {
    const many = Array.from({ length: LAYER_MERGE_MAX_LAYERS + 5 }, (_, i) => ({ url: `https://media.test/${i}.png`, zIndex: i }))
    expect(problemOf({ layerData: many })).toEqual({ code: "too-many-layers", count: LAYER_MERGE_MAX_LAYERS + 5 })
    expect(layersOf({ layerData: many, layersToMerge: [1, 2] })).toHaveLength(2)
    expect(layersOf({ layerData: many.slice(0, LAYER_MERGE_MAX_LAYERS) })).toHaveLength(LAYER_MERGE_MAX_LAYERS)
  })
})

describe("layerMergePlan: what it refuses", () => {
  it("data that is not a list of layers", () => {
    expect(problemOf({ layerData: "{not json" })).toEqual({ code: "data-unreadable" })
    expect(problemOf({ layerData: '{"url":"x"}' })).toEqual({ code: "data-unreadable" })
    expect(problemOf({ layerData: [1] })).toEqual({ code: "data-unreadable" })
  })

  it("more entries than one request may carry", () => {
    const count = LAYER_MERGE_MAX_ENTRIES + 1
    expect(problemOf({ layerData: Array.from({ length: count }, () => A) })).toEqual({ code: "data-too-long", count })
  })

  it("no layer at all", () => {
    expect(problemOf({})).toEqual({ code: "no-layers" })
    expect(problemOf({ layerUrls: [], layerData: [{ zIndex: 1 }] })).toEqual({ code: "no-layers" })
  })

  it("a box that is given but is no rectangle, naming the layer (never stretched over the whole picture)", () => {
    expect(problemOf({ layerData: [{ url: A }, { url: B, boxNormalized: { x1: 500, y1: 0, x2: 500, y2: 10 } }] })).toEqual({ code: "box-invalid", position: 2 })
    expect(problemOf({ layerData: [{ url: A, box: { x1: 0, y1: 0, x2: "9", y2: 9 } }] })).toEqual({ code: "box-invalid", position: 1 })
    expect(layerMergeProblemText({ code: "box-invalid", position: 2 })).toBe("Layer 2's position box is not a rectangle.")
  })

  it("a layer left out by layersToMerge is not judged", () => {
    expect(layersOf({ layerData: [{ url: A }, { url: B, box: "nope" }], layersToMerge: [1] })).toEqual([{ url: A, position: 1, zIndex: 1 }])
  })
})

describe("layerMergePlacement: where a layer goes on the base", () => {
  const base = { w: 2000, h: 1000 }

  it("no box: the whole base", () => {
    expect(layerMergePlacement({}, base)).toEqual({ left: 0, top: 0, width: 2000, height: 1000 })
  })

  it("boxNormalized: a 0 to 1000 share of the base's width and height, whatever the base's size", () => {
    expect(layerMergePlacement({ boxNormalized: NORM }, base)).toEqual({ left: 200, top: 200, width: 1000, height: 500 })
    expect(layerMergePlacement({ boxNormalized: NORM }, { w: 500, h: 500 })).toEqual({ left: 50, top: 100, width: 250, height: 250 })
    expect(layerMergePlacement({ boxNormalized: { x1: 0, y1: 0, x2: 1000, y2: 1000 } }, base)).toEqual({ left: 0, top: 0, width: 2000, height: 1000 })
  })

  it("box: the base's own pixels, scaled when the base was scaled since", () => {
    expect(layerMergePlacement({ box: PX }, base)).toEqual({ left: 10, top: 20, width: 100, height: 200 })
    expect(layerMergePlacement({ box: PX }, { w: 1000, h: 500 }, base)).toEqual({ left: 5, top: 10, width: 50, height: 100 })
  })

  it("partly outside the base: the whole rectangle, for the compositor to crop", () => {
    expect(layerMergePlacement({ box: { x1: -50, y1: 900, x2: 150, y2: 1100 } }, base)).toEqual({ left: -50, top: 900, width: 200, height: 200 })
  })

  it("wholly outside the base: left out", () => {
    expect(layerMergePlacement({ box: { x1: 2000, y1: 0, x2: 2100, y2: 100 } }, base)).toBeNull()
    expect(layerMergePlacement({ box: { x1: -100, y1: 0, x2: 0, y2: 100 } }, base)).toBeNull()
    expect(layerMergePlacement({ boxNormalized: { x1: 0, y1: 1000, x2: 10, y2: 1100 } }, base)).toBeNull()
  })

  it("a box thinner than a pixel is one pixel", () => {
    expect(layerMergePlacement({ boxNormalized: { x1: 0, y1: 0, x2: 0.1, y2: 0.1 } }, base)).toEqual({ left: 0, top: 0, width: 1, height: 1 })
  })
})

describe("the run's settings", () => {
  it("the format is PNG unless JPEG is named", () => {
    expect(layerMergeFormat("jpeg")).toBe("jpeg")
    expect(layerMergeFormat("png")).toBe("png")
    expect(layerMergeFormat("webp")).toBe("png")
    expect(layerMergeFormat(undefined)).toBe("png")
  })

  it("layersToMerge is sent only when some are named", () => {
    expect(layerMergeRunSettings({})).toEqual({ format: "png" })
    expect(layerMergeRunSettings({ layersToMerge: [], format: "jpeg" })).toEqual({ format: "jpeg" })
    expect(layerMergeRunSettings({ layersToMerge: [2, 1] })).toEqual({ layersToMerge: [2, 1], format: "png" })
  })
})
