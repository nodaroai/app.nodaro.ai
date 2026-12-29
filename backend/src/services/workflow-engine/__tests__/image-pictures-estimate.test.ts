// @test-units-by-name it prices image nodes and hands them the saved lists of the units it names, never a unit's own price
/**
 * The estimate of an image node counts the pictures its run sends, for the
 * models priced by them. The run is the real one up to its price: its wires are
 * resolved, a List runs the node once per row, and the hold is the price of the
 * id its payload asks for.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/reference-format.js", () => ({ backendHybridRoles: () => true }))

import { bypassTeleports } from "@nodaro/render-rules"
import { planFanOut } from "@nodaro/shared/workflow"
import { CreditsService, STATIC_CREDIT_COSTS, type EstimateNode } from "../../../ee/billing/credits.js"
import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"
import { isSourceNode } from "../execution-graph.js"
import { getListFanOutForNode, resolveNodeInputs } from "../input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../output-extractor.js"
import { buildPayload } from "../payload-builder.js"
import { seededFromSavedData } from "../saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../types.js"

type Wire = Omit<SimpleEdge, "id">
/** Some nodes, and the wire that leaves them for the image node. */
interface Source {
  readonly nodes: SimpleNode[]
  readonly out: Pick<SimpleEdge, "source" | "sourceHandle" | "data">
  readonly inside?: Wire[]
}

const ID = "made"
const pic = (name: string) => `https://cdn.example.com/${name}.png`
const pics = (name: string, count: number) => Array.from({ length: count }, (_, i) => pic(`${name}-${i + 1}`))
const PRICES = { base: (id: string) => STATIC_CREDIT_COSTS[id], charge: (_id: string, base: number) => base }

const upload = (id: string): Source => ({ nodes: [{ id, type: "upload-image", data: { url: pic(id) } }], out: { source: id, sourceHandle: "image" } })
const text = (id: string, words: string): Source => ({ nodes: [{ id, type: "text-prompt", data: { text: words } }], out: { source: id, sourceHandle: "text" } })
const layers = (id: string, data: Record<string, unknown>): Source => ({
  nodes: [{ id, type: "split-into-layers", data: { generatedImageUrl: pic(id), generatedLayerUrls: pics(id, 3) } }],
  out: { source: id, sourceHandle: "layers", data },
})
const panels = (id: string): Source => ({
  nodes: [{ id, type: "reference-sheet", data: { generatedResults: [{ url: pic(id) }], activeResultIndex: 0, panelUrls: pics(id, 3) } }],
  out: { source: id, sourceHandle: "panels" },
})
const stills = (id: string): Source => {
  const url = "https://cdn.example.com/render.mp4"
  return {
    nodes: [{ id, type: "pro-3d-render", data: { generatedVideoUrl: url, activeResultIndex: 0, generatedResults: [{ url, shotStills: pics(id, 3).map((still, i) => ({ url: still, shotIndex: i, frame: i * 10, assetId: `asset-${i}` })) }] } }],
    out: { source: id, sourceHandle: "stills" },
  }
}
const kira = (name: string | undefined = "Kira"): Source => ({
  nodes: [{ id: "kira", type: "character", data: { ...(name ? { characterName: name } : {}), sourceImageUrl: pic("kira"), expressions: ["smile", "frown", "laugh"].map((view) => ({ name: view, url: pic(`kira-${view}`) })) } }],
  out: { source: "kira", sourceHandle: "characterRef" },
})
const harbour = (photos: number): Source => ({
  nodes: [{ id: "harbour", type: "location", data: {
    locationName: "Harbour", sourceImageUrl: pic("harbour"),
    weather: [{ name: "rain", url: pic("harbour-rain") }],
    referencePhotos: ["wide", "interior", "exterior", "detail"].slice(0, photos).map((kind) => ({ kind, url: pic(`harbour-${kind}`) })),
  } }],
  out: { source: "harbour", sourceHandle: "locationRef" },
})
/** A script whose latest version has these scenes: the prompt of each, and its picture where one was made. */
const script = (data: Record<string, unknown> | undefined, ...scenes: ReadonlyArray<readonly [prompt: string, picture?: string]>): Source => {
  const versions = [[["an earlier version", "earlier"]] as const, scenes].map((version) => ({
    script: { scenes: version.map(([imagePrompt, picture]) => ({ imagePrompt, ...(picture ? { generatedImages: [{ url: pic("first") }, { url: pic(picture) }], activeImageIndex: 1 } : {}) })) },
  }))
  return { nodes: [{ id: "script", type: "generate-script", data: { generatedResults: versions, activeResultIndex: 1 } }], out: { source: "script", sourceHandle: "images", data } }
}
/** A List with a prompt and a picture in each row. */
const takes = (pip: "prompt" | "picture", ...rows: ReadonlyArray<readonly [prompt: string, picture: string]>): Source => ({
  nodes: [{ id: `takes-${pip}`, type: "list", data: { columns: [{ handleId: "prompt", type: "text" }, { handleId: "picture", type: "image-url" }], rows: rows.map(([prompt, picture]) => [prompt, picture ? pic(picture) : ""]) } }],
  out: { source: `takes-${pip}`, sourceHandle: pip },
})
const cup = (data: Record<string, unknown> = {}): Source => ({ nodes: [{ id: "cup", type: "object", data: { objectName: "Cup", sourceImageUrl: pic("cup"), ...data } }], out: { source: "cup", sourceHandle: "objectRef" } })
const scene: Source = {
  nodes: [
    { id: "cast", type: "character", data: { characterName: "Noa", sourceImageUrl: pic("noa") } },
    { id: "set", type: "location", data: { locationName: "Attic", sourceImageUrl: pic("attic") } },
    { id: "scene", type: "scene", data: { generatedImageUrl: pic("scene"), characters: [{ assetId: "cast" }], locations: [{ assetId: "set" }, { assetId: "gone" }] } },
  ],
  out: { source: "scene", sourceHandle: "image" },
}
/** A text a model wrote about some pictures, and the pictures. */
const written = (id: string, about: number): Source => {
  const seen = Array.from({ length: about }, (_, i) => upload(`${id}-seen-${i}`))
  return {
    nodes: [...seen.flatMap(({ nodes }) => nodes), { id, type: "llm-chat", data: { userInput: "Describe it", generatedText: "a fox on a hill" } }],
    out: { source: id, sourceHandle: "text" },
    inside: seen.map(({ out }) => ({ ...out, target: id, targetHandle: "image" })),
  }
}

interface Graph { readonly nodes: SimpleNode[]; readonly edges: SimpleEdge[] }
function graph(type: string, data: Record<string, unknown>, wired: ReadonlyArray<readonly [Source, string]>): Graph {
  const edits = type === "modify-image"
  const all = [...(edits ? [[upload("source"), "image"] as const] : []), ...wired]
  const nodes: SimpleNode[] = [...all.flatMap(([source]) => source.nodes), { id: ID, type, data: { provider: edits ? "gpt-image-2-6-flare-i2i" : "gpt-image-2-6-flare", ...data } }]
  const wires: Wire[] = all.flatMap(([{ out, inside = [] }, targetHandle]) => [...inside, { ...out, target: ID, targetHandle }])
  return { nodes, edges: bypassTeleports(nodes, wires.map((wire, i): SimpleEdge => ({ id: `e${i}`, ...wire }))) }
}

/** What the node is estimated at in a run of it, and of the nodes `beside` it. */
function estimated({ nodes, edges }: Graph, beside: readonly string[] = []): number {
  let credits = 0
  CreditsService.estimateWorkflowCreditsAt(PRICES, nodes as EstimateNode[], edges, { runNodeIds: new Set([ID, ...beside]) }, (id, figure) => { if (id === ID) credits = figure })
  return credits
}

/** The price id of each of the node's runs. */
function runsOf({ nodes, edges }: Graph): string[] {
  const node = nodes.find((n) => n.id === ID)!
  const nodeStates: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    if (n === node) continue
    const saved = isSourceNode(n.type) ? extractSourceNodeOutput(n) : extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n)
    if (saved) nodeStates[n.id] = seededFromSavedData(saved)
  }
  const plan = planFanOut(getListFanOutForNode(node, edges, nodeStates, nodes), node.type, node.data)
  const inputs = plan ? plan.items.map((_, i) => resolveFanOutIterationInputs(node, plan, i, edges, nodeStates, nodes)) : [resolveNodeInputs(node, edges, nodeStates, nodes)]
  return inputs.map((each) => buildPayload(node, "job", each, "usage", { nodes, edges, nodeStates }).modelIdentifier!)
}

/** What its runs hold together. It was every run at the dearest of them: the estimate said so when only one row had the most pictures. */
const held = (ids: readonly string[]) => ids.reduce((sum, id) => sum + STATIC_CREDIT_COSTS[id]!, 0)
const refsOf = (id: string) => Number(/:(\d+)ref$/.exec(id)?.[1] ?? 0)

/** The pictures the dearest run sends, once the estimate is found to be its hold. */
function sentAsEstimated(type: string, data: Record<string, unknown>, ...wired: ReadonlyArray<readonly [Source, string]>): number {
  const made = graph(type, { prompt: "a cat on a red sofa", ...data }, wired)
  const ids = runsOf(made)
  expect(estimated(made), ids.join(", ")).toBe(held(ids))
  return Math.max(...ids.map(refsOf))
}

const BUNDLE = { outputMode: "all" }
const INPUTS: Record<string, readonly string[]> = {
  "generate-image": ["references", "assets", "prompt", "elements"],
  "modify-image": ["references"],
  "reference-board": ["references", "assets", "prompt"],
}
const NODES = Object.keys(INPUTS)
/** A Modify Image sends its source too. */
const beside = (type: string) => (type === "modify-image" ? 1 : 0)

describe("a wire that brings several pictures is counted for each of them", () => {
  it.each(NODES)("of a unit's list on a Bundle wire: %s", (type) => {
    for (const input of INPUTS[type]!) {
      expect(sentAsEstimated(type, {}, [layers("l", BUNDLE), input]), input).toBe(3 + beside(type))
      expect(sentAsEstimated(type, {}, [layers("l", { ...BUNDLE, selectorMode: "range", rangeFrom: "1", rangeTo: "2" }), input]), input).toBe(2 + beside(type))
      expect(sentAsEstimated(type, {}, [layers("l", { outputMode: "item", itemIndex: "2" }), input]), input).toBe(1 + beside(type))
    }
  })

  it.each(NODES)("of a sheet's panels and a render's stills, on any input: %s", (type) => {
    for (const input of [...INPUTS[type]!, ...(type === "reference-board" ? [] : ["image"])]) {
      expect(sentAsEstimated(type, {}, [panels("sheet"), input]), input).toBe(3 + beside(type))
      expect(sentAsEstimated(type, {}, [stills("render"), input]), input).toBe(3 + beside(type))
    }
  })

  it.each(NODES)("and for one of a 3D render the run is still to make, whose stills nobody can count yet: %s", (type) => {
    const unmade: Source = { nodes: [{ id: "render", type: "pro-3d-render", data: {} }], out: stills("render").out }
    const none = estimated(graph(type, {}, [])), one = estimated(graph(type, {}, [[upload("one"), "references"]]))
    expect(one).toBeGreaterThan(none)
    for (const input of ["references", "assets", "prompt"]) {
      const wired = graph(type, {}, [[unmade, input]])
      expect(estimated(wired, ["render"]), input).toBe(one)
      // References and Assets count a wire as one picture whatever stands behind it.
      expect(estimated(wired), input).toBe(input === "prompt" ? none : one)
    }
  })

  it("a picture on a Modify Image's Prompt is one more to look at, beside the one on Image", () => {
    expect(sentAsEstimated("modify-image", {}, [upload("a"), "prompt"], [upload("b"), "prompt"])).toBe(3)
  })

  it.each(NODES)("of a scene with the characters and places that stand on the canvas: %s", (type) => {
    expect(sentAsEstimated(type, {}, [scene, "references"])).toBe(1 + beside(type))
    // On a Modify Image its own picture took the place of the source; it is a reference now, beside the picture on Image.
    expect(sentAsEstimated(type, {}, [scene, "assets"])).toBe(3 + beside(type))
  })
})

describe("a character is counted for every view its prompt mentions", () => {
  const NAMED = "@kira:1:smile beside @kira:2:frown and @kira:3:laugh"

  it.each(["generate-image", "modify-image"])("%s", (type) => {
    const own = beside(type)
    for (const input of ["references", "assets", "prompt", "image"]) {
      expect(sentAsEstimated(type, {}, [kira(), input]), input).toBe(1 + own)
      expect(sentAsEstimated(type, { prompt: NAMED }, [kira(), input]), input).toBe(3 + own)
      expect(sentAsEstimated(type, { prompt: "@kira:1 and @kira:2:laugh" }, [kira(), input]), input).toBe(2 + own)
      expect(sentAsEstimated(type, { prompt: "@kira:1:clothes" }, [kira(), input]), input).toBe(1 + own)
    }
  })

  it("whose name it never had, by its number and by the older name", () => {
    expect(sentAsEstimated("generate-image", { prompt: "@character-1:1:smile and @character-1:1:frown" }, [kira(""), "references"])).toBe(2)
    expect(sentAsEstimated("generate-image", { prompt: "@character:1:smile and @character:1:frown" }, [kira(""), "references"])).toBe(2)
  })

  it("wherever the prompt says it: before or after the typed one, in a wired text, in a text placed by its name, in a List's row", () => {
    const rows: Source = { nodes: [{ id: "rows", type: "list", data: { columns: [{ handleId: "p", type: "text" }], rows: [["a street"], [NAMED], ["a dog"]] } }], out: { source: "rows", sourceHandle: "p" } }
    const words = text("words", NAMED)
    const placed: Source = { ...words, nodes: [{ ...words.nodes[0]!, data: { text: NAMED, label: "Words" } }] }
    for (const type of ["generate-image", "modify-image"]) {
      const sent = 3 + beside(type)
      expect(sentAsEstimated(type, { promptSuffix: NAMED }, [kira(), "assets"])).toBe(sent)
      expect(sentAsEstimated(type, { prompt: undefined }, [kira(), "assets"], [words, "prompt"])).toBe(sent)
      expect(sentAsEstimated(type, { prompt: "See {Words}" }, [kira(), "assets"], [placed, "prompt"])).toBe(sent)
      expect(sentAsEstimated(type, { prompt: undefined }, [kira(), "assets"], [rows, "prompt"])).toBe(sent)
      expect(sentAsEstimated(type, { prompt: undefined, injectPrompt: false }, [kira(), "assets"], [rows, "prompt"])).toBe(sent)
    }
  })

  it.each(["generate-image", "modify-image"])("however it is written: joined, put together from two texts, over the rows of a whole List, in a text named from further back: %s", (type) => {
    const own = beside(type)
    const called = (label: string, said: string): readonly [Source, string] => [{ nodes: [{ id: label, type: "text-prompt", data: { label, text: said } }], out: { source: label, sourceHandle: "text" } }, "prompt"]
    const whole: Source = { nodes: [{ id: "rows", type: "list", data: { columns: [{ handleId: "p", type: "text" }], rows: [["@kira:1:smile"], ["@kira:1:frown"]] } }], out: { source: "rows", sourceHandle: "p", data: BUNDLE } }
    const sketch: Source = {
      nodes: [{ id: "story", type: "text-prompt", data: { label: "Story", text: NAMED } }, { id: "sketch", type: "generate-image", data: { generatedImageUrl: pic("sketch"), generatedResults: [{ url: pic("sketch") }] } }],
      out: { source: "sketch", sourceHandle: "image" },
      inside: [{ source: "story", sourceHandle: "text", target: "sketch", targetHandle: "prompt" }],
    }
    expect(sentAsEstimated(type, { prompt: "@kira:1:smile/@kira:2:frown" }, [kira(), "assets"])).toBe(2 + own)
    expect(sentAsEstimated(type, { prompt: "@kira:1:{Mood} beside @kira:2:{Look}" }, [kira(), "assets"], called("Mood", "smile"), called("Look", "frown"))).toBe(2 + own)
    expect(sentAsEstimated(type, { prompt: undefined }, [kira(), "assets"], [whole, "prompt"])).toBe(2 + own)
    expect(sentAsEstimated(type, { prompt: "{Story}, at night" }, [kira(), "assets"], [sketch, "references"])).toBe(4 + own)
  })

  it("and for all of them past the rows that are read one by one", () => {
    const rows = [...Array.from({ length: 20_000 }, (_, i) => [`@kira:1:look-${i}`]), [NAMED]]
    const list: Source = { nodes: [{ id: "rows", type: "list", data: { columns: [{ handleId: "p", type: "text" }], rows } }], out: { source: "rows", sourceHandle: "p" } }
    // The three views and, for a look it has no picture of, the portrait. Rows that are read cost what they send; the rest cost the most.
    const [one, most] = [NAMED.split(" ")[0]!, `${NAMED} @kira:1`].map((prompt) => estimated(graph("generate-image", { prompt }, [[kira(), "assets"]]))) as [number, number]
    const priced = estimated(graph("generate-image", { prompt: "a street" }, [[kira(), "assets"], [list, "prompt"]]))
    expect(priced).toBeGreaterThanOrEqual((rows.length - 1_000) * most + 1_000 * one)
    expect(priced).toBeLessThanOrEqual(rows.length * most)
    // (It was all of them at the most.)
  })

  it("in a prompt of a million characters, beside a List of a thousand rows", () => {
    const long = `${"a quiet street in the rain, ".repeat(36_000)}${NAMED}`
    const rows = Array.from({ length: 1_000 }, (_, i) => [i === 700 ? "@kira:1" : `street ${i}`])
    const list: Source = { nodes: [{ id: "rows", type: "list", data: { columns: [{ handleId: "p", type: "text" }], rows } }], out: { source: "rows", sourceHandle: "p", data: BUNDLE } }
    const priced = (prompt: string) => estimated(graph("generate-image", { prompt }, [[kira(), "assets"], [list, "prompt"]]))
    // The three views, and in one row the portrait.
    expect(priced(long)).toBe(estimated(graph("generate-image", { prompt: `${NAMED} @kira:1` }, [[kira(), "assets"]])))
    expect(priced(long)).toBeGreaterThan(priced("a plain street"))
  })

  it.each(["generate-image", "modify-image"])("in the prompts of a script's scenes, whose pictures come with them: %s", (type) => {
    const own = beside(type)
    const shots = takes("picture", ["", "a"], ["", "b"], ["", "c"])
    const scenes = [["@kira:1:smile waves", "one"], ["@kira:1:frown sits"]] as const
    // A List of pictures runs the node: each run reads all the scenes.
    expect(sentAsEstimated(type, { prompt: "@kira:1:laugh runs" }, [kira(), "assets"], [shots, "references"], [script(BUNDLE, ...scenes), "prompt"])).toBe((type === "modify-image" ? 2 : 3) + 1 + 1 + own)
    expect(sentAsEstimated(type, { prompt: undefined }, [kira(), "assets"], [shots, "references"], [script({ ...BUNDLE, rangeFrom: "2" }, ...scenes), "prompt"])).toBe(1 + 1 + own)
  })

  it("where a row of a List has no prompt of its own, in the typed one", () => {
    const pictures = takes("picture", ["", "a"], ["", "b"], ["", "c"])
    for (const type of ["generate-image", "modify-image"]) {
      expect(sentAsEstimated(type, { prompt: NAMED }, [kira(), "assets"], [pictures, "references"], [takes("prompt", ["a street", ""], ["", "x"], ["a dog", ""]), "prompt"])).toBe(4 + beside(type))
    }
  })

  it("in a prompt that another node fills in, wired to it or not", () => {
    const { nodes, edges } = graph("generate-image", { fieldMappings: { prompt: { sourceNodeId: "words" } } }, [[kira(), "assets"]])
    const told = (said: string) => estimated({ nodes: [...nodes, ...text("words", said).nodes], edges })
    expect(told(NAMED)).toBe(estimated(graph("generate-image", { prompt: NAMED }, [[kira(), "assets"]])))
    expect(told("a street")).toBe(estimated(graph("generate-image", {}, [[kira(), "assets"]])))
  })

  it("but not when the text stays out of the prompt", () => {
    expect(sentAsEstimated("generate-image", { injectPrompt: false }, [kira(), "assets"], [text("words", NAMED), "prompt"])).toBe(1)
    // A Modify Image reads the wired text in place of its own.
    expect(sentAsEstimated("modify-image", { prompt: NAMED }, [kira(), "assets"], [text("words", "a plain street"), "prompt"])).toBe(2)
  })
})

describe("a place is counted with its reference photos", () => {
  it("on a Modify Image always, on a Generate Image beside a character", () => {
    expect(sentAsEstimated("modify-image", {}, [harbour(3), "assets"])).toBe(5)
    expect(sentAsEstimated("modify-image", { prompt: "make it @harbour:1:weather/rain" }, [harbour(3), "assets"])).toBe(6)
    expect(sentAsEstimated("generate-image", {}, [harbour(3), "assets"])).toBe(1)
    expect(sentAsEstimated("generate-image", {}, [harbour(3), "assets"], [kira(), "assets"])).toBe(5)
  })

  it("but with the one picture its prompt names, only where every run has that prompt", () => {
    const named = { prompt: "the boats of @harbour:1" }
    const place = [[harbour(3), "assets"], [kira(), "assets"]] as const
    expect(sentAsEstimated("generate-image", named, ...place)).toBe(2)
    // A run on a row of a List, or on a scene of a script, has the words of that one alone.
    expect(sentAsEstimated("generate-image", named, ...place, [takes("prompt", ["a street", ""], ["a dog", ""]), "prompt"])).toBe(5)
    const onScenes = graph("generate-image", named, [...place, [script(undefined, ["at dawn"], ["at dusk"]), "assets"]])
    expect(runsOf(onScenes).map(refsOf)).toEqual([5, 5])
    expect(estimated(onScenes)).toBeGreaterThanOrEqual(STATIC_CREDIT_COSTS[runsOf(onScenes)[0]!]!)
    // One row is no list: its words stand beside the typed ones, as a text's do.
    expect(sentAsEstimated("generate-image", named, ...place, [takes("prompt", ["a street", ""]), "prompt"])).toBe(2)
    const told = text("told", "@harbour:1 at night")
    expect(sentAsEstimated("generate-image", {}, ...place, [told, "prompt"])).toBe(2)
    // Of two texts the last is read.
    expect(sentAsEstimated("generate-image", {}, ...place, [told, "prompt"], [text("last", "a street"), "prompt"])).toBe(5)
  })

  it("and with all of them where a text that does not name it fills the prompt in", () => {
    for (const type of ["generate-image", "modify-image"]) {
      const place = [[harbour(3), "assets"], [kira(), "assets"]] as const
      const { nodes, edges } = graph(type, { prompt: "the boats of @harbour:1", fieldMappings: { prompt: { sourceNodeId: "words" } } }, place)
      expect(estimated({ nodes: [...nodes, ...text("words", "a street").nodes], edges }), type).toBe(estimated(graph(type, { prompt: "a street" }, place)))
    }
  })

  it("and an object with the picture its card shows, where that is another", () => {
    const starred = cup({ defaultAssetUrl: pic("cup-star") })
    expect(sentAsEstimated("generate-image", {}, [starred, "assets"])).toBe(1)
    expect(sentAsEstimated("generate-image", { prompt: "@cup:1 on a table" }, [starred, "assets"])).toBe(2)
    expect(sentAsEstimated("generate-image", { prompt: "@cup:1 on a table" }, [cup(), "assets"])).toBe(1)
  })
})

describe("a Generate Image with no picture of its own", () => {
  it("is counted with those behind the text steps wired to it", () => {
    expect(sentAsEstimated("generate-image", {}, [written("w", 2), "prompt"])).toBe(2)
    expect(sentAsEstimated("generate-image", {}, [written("w", 0), "prompt"])).toBe(0)
  })

  it("and with one of its own is not", () => {
    expect(sentAsEstimated("generate-image", {}, [written("w", 2), "prompt"], [upload("own"), "references"])).toBe(1)
    expect(sentAsEstimated("generate-image", { extractedReferenceUrls: pics("told", 2) }, [written("w", 1), "prompt"])).toBe(2)
    expect(sentAsEstimated("modify-image", {}, [written("w", 2), "prompt"])).toBe(1)
  })
})

describe("the other models priced by their pictures", () => {
  it("Kling Image 4.0 counts a character's views once on a Generate Image, each on a Modify Image", () => {
    const NAMED = "@kira:1:smile and @kira:1:frown and @kira:1:laugh"
    for (const input of ["references", "assets", "prompt"]) {
      expect(sentAsEstimated("generate-image", { provider: "kling-image-4", prompt: NAMED }, [kira(), input]), input).toBe(1)
      expect(sentAsEstimated("modify-image", { provider: "kling-image-4-i2i", prompt: NAMED }, [kira(), input]), input).toBe(4)
    }
    expect(sentAsEstimated("generate-image", { provider: "kling-image-4" }, [layers("l", BUNDLE), "references"])).toBe(3)
  })

  it("FLUX.2 counts them on a Reference Board too", () => {
    for (const type of NODES) expect(sentAsEstimated(type, { provider: "flux-2-pro" }, [layers("l", BUNDLE), "references"]), type).toBe(3 + beside(type))
  })

  it("a Modify Image that names the model that makes pictures is priced as the one that edits them", () => {
    expect(sentAsEstimated("modify-image", { provider: "gpt-image-2-6-flare" }, [panels("sheet"), "references"])).toBe(4)
  })
})

describe("a picture that passes through Routers", () => {
  /** Rows of two Routers, each fed by both of the row before: more ways through than could be walked one by one. */
  const mesh = (first: Source): Source => {
    const rows = Array.from({ length: 40 }, (_, row) => ["a", "b"].map((side) => `${side}${row}`))
    return {
      nodes: [...first.nodes, ...rows.flat().map((id): SimpleNode => ({ id, type: "router", data: {} }))],
      out: { source: "a39", sourceHandle: "out" },
      inside: rows.flatMap((ids, row) => ids.flatMap((target) => (row === 0 ? [{ ...first.out, target, targetHandle: "in" }] : rows[row - 1]!.map((source) => ({ source, sourceHandle: "out", target, targetHandle: "in" }))))),
    }
  }

  it("is counted, however many ways lead to it", () => {
    const withPictures = (count: number) => estimated(graph("generate-image", {}, Array.from({ length: count }, (_, i) => [upload(`u${i}`), "references"] as const)))
    const price = (first: Source) => estimated(graph("generate-image", {}, [[mesh(first), "prompt"]]))
    expect(price(upload("a"))).toBe(withPictures(1))
    expect(price(text("t", "a plain street"))).toBe(withPictures(0))
  })
})

describe("on any graph", () => {
  const SOURCES: ReadonlyArray<readonly [Source, string]> = [
    [upload("a"), ""], [upload("b"), ""], [layers("l", BUNDLE), ""], [panels("sheet"), ""], [stills("render"), ""], [scene, ""], [written("w", 2), ""],
    [text("t", "a plain street"), ""], [kira(), "@kira:1:smile and @kira:1"], [harbour(4), "@harbour:1:weather/rain"], [harbour(2), "in the rain"], [cup({ defaultAssetUrl: pic("cup-star") }), "@cup:1"],
  ]
  /** Numbers that look drawn, the same on every run of the test. */
  const drawn = (seed: number) => {
    let state = seed * 48271
    return (below: number) => {
      state = (state * 48271 + 11) % 2147483647
      return state % below
    }
  }

  it("the estimate is never below what the runs hold", () => {
    let compared = 0
    for (let seed = 1; seed <= 1500; seed++) {
      const draw = drawn(seed)
      const type = NODES[draw(NODES.length)]!
      const model = ["gpt-image-2-6-flare", "kling-image-4", "flux-2-pro"][draw(3)]!
      const provider = type === "modify-image" && model !== "flux-2-pro" ? `${model}-i2i` : model
      const inputs = ["references", "assets", "prompt", "image"]
      const picked = [...new Set(Array.from({ length: 1 + draw(3) }, () => draw(SOURCES.length)))].map((i) => SOURCES[i]!)
      const said = `a cat ${picked.map(([, words]) => words).join(" ")}`
      const wired = picked.map(([source]) => [source, inputs[draw(type === "reference-board" ? 3 : 4)]!] as const)
      // The words are typed, or wired to a node with no prompt of its own or with another one.
      const typed = [undefined, "a street", said, said][draw(4)]
      const made = graph(type, { provider: type === "reference-board" && model === "kling-image-4" ? "flux-2-pro" : provider, ...(typed ? { prompt: typed } : {}) }, typed === said ? wired : [...wired, [text("said", said), "prompt"]])
      let ids: string[]
      try {
        ids = runsOf(made)
      } catch {
        continue // Too many pictures for the model: the run is refused before it holds anything.
      }
      compared++
      expect(estimated(made), `${seed}: ${type} ${provider} ${wired.map(([{ out }, input]) => `${out.source}@${input}`).join(" ")} → ${ids.join(", ")}`).toBeGreaterThanOrEqual(held(ids))
    }
    expect(compared).toBeGreaterThan(1300)
  })
})
