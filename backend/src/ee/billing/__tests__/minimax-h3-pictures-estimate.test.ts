// @test-units-by-name wires pictures into a MiniMax H3 video; Split into Layers is there as a node that hands on a list of its own
/**
 * MiniMax H3 charges for every picture past the fifth that a run sends. A
 * workflow run's estimate and an app's listed price count the pictures the
 * wires will bring, an app's user's own among them, as the server engine sends
 * them.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { componentRunOf } from "../../../lib/component-picture-inputs.js"
import { exposedListNodeIds, exposedMediaNodeIds } from "../../../lib/exposed-text-caps.js"
import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const link = (name: string) => `https://cdn.example/${name}.png`
const count = (n: number) => Array.from({ length: n }, (_, i) => i)
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

const video = (settings: Record<string, unknown> = {}, type = "generate-video"): SimpleNode =>
  ({ id: "v", type, data: { prompt: "a fox in the snow", provider: "minimax-h3", duration: 6, resolution: "768P", ...settings } })
const wire = (source: string, sourceHandle: string, targetHandle = "imageReferences", target = "v"): DrawnWire => ({ source, target, sourceHandle, targetHandle })
const uploads = (n: number, name = "up"): SimpleNode[] => count(n).map((i) => ({ id: `${name}${i}`, type: "upload-image", data: { url: link(`${name}${i}`) } }))
const onReferences = (from: readonly SimpleNode[]): DrawnWire[] => from.map(({ id }) => wire(id, "image"))
/** A List with a prompt, a picture and a second picture in each row. */
const shots = (id: string, rows: number): SimpleNode => ({
  id, type: "list",
  data: {
    columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "r", handleId: "r", name: "Other", type: "image-url" }],
    rows: count(rows).map((i) => [`a fox, take ${i + 1}`, link(`${id}-q${i}`), link(`${id}-r${i}`)]),
  },
})

const estimated = (nodes: SimpleNode[], wires: readonly DrawnWire[], givenInputIds?: ReadonlySet<string>) => CreditsService.estimateWorkflowCreditsAt(
  { base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => base }, nodes as EstimateNode[], wires as EstimateEdge[], { runNodeIds: new Set(["v"]), givenInputIds },
)

/** What an app is listed at, its user's inputs as empty as the page shows them, or as its creator left them. */
async function listed(nodes: SimpleNode[], wires: readonly DrawnWire[], exposes: readonly string[], { emptied = true } = {}) {
  const settings = { presentationSettings: { inputItems: exposes.map((nodeId) => ({ type: "node", nodeId })) } }
  const empty = nodes.map((n) => (emptied && exposes.includes(n.id) && n.type === "upload-image" ? { ...n, data: {} } : n))
  const { floor, ceiling } = await estimateWorkflowListingRange(empty as EstimateNode[], wires as EstimateEdge[], {
    publishType: "app", replaceableMediaNodeIds: exposedMediaNodeIds(settings, empty), exposedListNodeIds: exposedListNodeIds(settings, empty), snapshotSettings: settings,
  })
  return { from: floor.preview, upTo: ceiling.preview }
}

/** What it is listed at for its video alone. */
async function listedVideo(nodes: SimpleNode[], wires: readonly DrawnWire[], exposes: readonly string[]) {
  const others = await listed(nodes.filter(({ id }) => id !== "v"), wires.filter(({ target }) => target !== "v"), exposes, { emptied: false })
  return (await listed(nodes, wires, exposes, { emptied: false })).from - others.from
}

/** A graph, and what each of its runs is held at. */
type Case = readonly [name: string, nodes: SimpleNode[], wires: DrawnWire[], held: readonly number[]]

const five = uploads(5)
const CASES: readonly Case[] = [
  ...([[1, 120], [5, 120], [6, 130], [7, 140], [9, 160], [10, 160]] as const).map(([n, held]): Case =>
    [`${n} pictures as references`, [...uploads(n), video()], onReferences(uploads(n)), [held]]),
  ["eight pictures at 2K", [...uploads(8), video({ resolution: undefined })], onReferences(uploads(8)), [225]],
  ["four references with a start and an end frame", [...uploads(4), ...uploads(2, "frame"), video()],
    [...onReferences(uploads(4)), wire("frame0", "image", "startFrame"), wire("frame1", "image", "endFrame")], [130]],
  ["five references and an end frame alone, sent as the start", [...five, ...uploads(1, "frame"), video()], [...onReferences(five), wire("frame0", "image", "endFrame")], [130]],
  ["a start and an end frame alone", [...uploads(2, "frame"), video()], [wire("frame0", "image", "startFrame"), wire("frame1", "image", "endFrame")], [120]],
  ["a Reference Sheet's eight panels", [{ id: "sheet", type: "reference-sheet", data: { panelUrls: count(8).map((i) => link(`panel${i}`)), generatedResults: [{ url: link("sheet") }] } }, video()], [wire("sheet", "panels")], [150]],
  ["six characters", [...count(6).map((i): SimpleNode => ({ id: `c${i}`, type: "character", data: { label: `C${i}`, characterName: `C${i}`, sourceImageUrl: link(`c${i}`) } })), video()], count(6).map((i) => wire(`c${i}`, "image", "assets")), [130]],
  ["a Group's seven pictures", [{ id: "g", type: "group", data: {} }, ...uploads(7).map((n) => ({ ...n, parentId: "g" })), video()], [wire("g", "out-image")], [140]], // every picture of a Group on Image References is one of the run's
  ["three pictures added to the node itself beside four", [...uploads(4), video({ extraRefs: count(3).map((i) => ({ id: `x${i}`, url: link(`x${i}`) })) })], onReferences(uploads(4)), [140]],
  // A picture of the List is one more reference of its run: it was once its start frame as well, and paid for twice.
  ["a List of three pictures beside five", [...five, shots("l", 3), video()], [...onReferences(five), wire("l", "q")], [130, 130, 130]],
  ["the same with an end frame", [...five, shots("l", 3), ...uploads(1, "frame"), video()], [...onReferences(five), wire("l", "q"), wire("frame0", "image", "endFrame")], [140, 140, 140]],
  ["a List of three end frames beside five", [...five, shots("l", 3), video()], [...onReferences(five), wire("l", "q", "endFrame")], [130, 130, 130]],
  // The prompts run it: the picture beside each is a reference.
  ["a List of three prompts with a picture each beside five", [...five, shots("l", 3), video()], [wire("l", "p", "prompt"), ...onReferences(five), wire("l", "q")], [130, 130, 130]],
  ["a List of three prompts with an end frame each beside five", [...five, shots("l", 3), video()], [wire("l", "p", "prompt"), ...onReferences(five), wire("l", "q", "endFrame")], [130, 130, 130]],
  ["a List's one picture beside five", [...five, shots("l", 1), video()], [...onReferences(five), wire("l", "q")], [130]],
]

/** A character whose portrait and four variants a prompt can mention. */
const kira: SimpleNode = {
  id: "kira", type: "character",
  data: { characterName: "Kira", sourceImageUrl: link("kira"), expressions: ["smile", "angry", "sad", "calm"].map((name) => ({ name, url: link(`kira-${name}`) })) },
}
const park: SimpleNode = { id: "park", type: "location", data: { locationName: "Park", sourceImageUrl: link("park") } }
const sheet: SimpleNode = { id: "sheet", type: "reference-sheet", data: { panelUrls: count(4).map((i) => link(`panel${i}`)), generatedResults: [{ url: link("sheet") }] } }
/** A List of prompts, with a picture beside each. */
const takes = (id: string, ...rows: ReadonlyArray<readonly [prompt: string, picture?: string]>): SimpleNode => ({
  id, type: "list",
  data: {
    label: "Takes",
    columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }],
    rows: rows.map(([prompt, picture]) => [prompt, picture ? link(picture) : ""]),
  },
})
/** A List of two pictures in each row, of which one may be missing. */
const pairs = (id: string, ...rows: ReadonlyArray<readonly [picture: string, other: string]>): SimpleNode => ({
  id, type: "list",
  data: { columns: ["q", "r"].map((column) => ({ id: column, handleId: column, name: column, type: "image-url" })), rows: rows.map((row) => row.map((name) => (name ? link(name) : ""))) },
})
/** Outputs that hand on several pictures through one wire: a 3D render's stills, a script's scenes, the layers of a picture. */
const render: SimpleNode = { id: "render", type: "pro-3d-render", data: { generatedResults: [{ url: "https://cdn.example/render.mp4", shotStills: count(4).map((i) => ({ shotIndex: i, frame: i, assetId: `s${i}`, url: link(`still${i}`) })) }], activeResultIndex: 0 } }
const sketch: SimpleNode = { id: "sketch", type: "generate-image", data: { prompt: "a sketch", generatedResults: [{ url: link("sketch") }] } }
const script = (...scenes: ReadonlyArray<readonly [prompt: string, picture?: string]>): SimpleNode => ({
  id: "script", type: "generate-script",
  data: { generatedScript: { scenes: scenes.map(([imagePrompt, picture], i) => ({ sceneNumber: i + 1, imagePrompt, ...(picture ? { generatedImages: [{ url: link("old") }, { url: link(picture) }], activeImageIndex: 1 } : {}) })) } },
})
/** An image node that holds two results, and shows the first. */
const twice: SimpleNode = { id: "twice", type: "generate-image", data: { prompt: "a fox", provider: "nano-banana", generatedResults: [{ url: link("first") }, { url: link("second") }] } }
/** A List whose words stand in its second column, beside a picture that is wired already. */
const noted: SimpleNode = { id: "noted", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "p", handleId: "p", name: "Note" }], rows: [[link("up0"), "a fox"]] } }
const layers: SimpleNode = { id: "layers", type: "split-into-layers", data: { generatedImageUrl: link("base"), generatedLayerUrls: count(3).map((i) => link(`layer${i}`)) } }
const text = (id: string, data: Record<string, unknown>): SimpleNode => ({ id, type: "text-prompt", data })
const extras = (n: number) => count(n).map((i) => ({ id: `x${i}`, url: link(`x${i}`) }))
const on = (drawn: DrawnWire, data: Record<string, unknown>): DrawnWire => ({ ...drawn, data })

const skipped = (node: SimpleNode): SimpleNode => ({ ...node, data: { ...node.data, skipped: true } })
const withKira = [...five, kira]
const kirasWires = [...onReferences(five), wire("kira", "characterRef")]
/**
 * What a run adds to its wired pictures, and the graphs whose runs do not all send the same. Five pictures and Kira are six.
 * A picture of a List, a script, a Group or a sheet is one picture of its run, on the input it is wired to: runs once
 * sent it as their start frame besides, and were held for it twice. A pick on a wire is obeyed, and words on an input
 * for pictures are none.
 */
const RUNS: readonly Case[] = [
  ["a List of prompts that each mention another variant", [...withKira, takes("l", ["@kira:1:smile waves"], ["@kira:1:angry waves"]), video()], [...kirasWires, wire("l", "p", "prompt")], [140, 140]],
  ["a List with two variants in one of its prompts", [...withKira, takes("l", ["@kira:1:smile, then @kira:1:angry"], ["a fox"]), video()], [...kirasWires, wire("l", "p", "prompt")], [150, 130]],
  ["a List of prompts in place of a typed one that mentions a variant", [...withKira, takes("l", ["a fox"], ["a hare"]), video({ prompt: "@kira:1:sad waves" })], [...kirasWires, wire("l", "p", "prompt")], [130, 130]],
  ["a List's last prompt alone", [...withKira, takes("l", ["@kira:1:smile, then @kira:1:angry"], ["@kira:1:sad waves"]), video()], [...kirasWires, on(wire("l", "p", "prompt"), { outputMode: "last" })], [140]],
  ["a List set to one prompt, in a row that has none of its own", [...uploads(3), kira, takes("l", ["@kira:1:smile waves"]), takes("m", ["a fox", "a"], ["", "b"]), video()], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("l", "p", "prompt"), on(wire("m", "p", "prompt"), { outputMode: "item:0" }), wire("m", "q")], [120, 120]],
  ["a List that fills in a Text", [...withKira, takes("l", ["a fox"], ["@kira:1:smile waves"]), text("t", { text: "{Takes} in the snow" }), video()], [...kirasWires, wire("l", "p", "in", "t"), wire("t", "text", "prompt")], [130, 140]],
  ["the same on an input for pictures", [...uploads(4), takes("l", ["a fox"], ["a hare"]), text("t", { text: "{Takes} in the snow" }), video()], [...onReferences(uploads(4)), wire("l", "p", "in", "t"), wire("t", "text")], [120, 120]],
  ["a List that fills in a Text beside a List of pictures, each run with the text of its own row", [...withKira, takes("l", ["a fox"], ["@kira:1:smile, then @kira:1:angry"], ["a hare"]), text("t", { text: "{Takes} in the snow" }), takes("m", ["", "a"], ["", "b"]), video()], [...kirasWires, wire("l", "p", "in", "t"), wire("t", "text", "prompt"), wire("m", "q")], [140, 160]],
  ["a Text that names the Text wired to it, beside three pictures", [...uploads(3), kira, text("t1", { label: "Scene", text: "@kira:1:smile, then @kira:1:angry" }), text("t2", { text: "{Scene} in the snow" }), video()], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("t1", "text", "in", "t2"), wire("t2", "text", "prompt")], [130]],
  ["a Text kept out of the prompt", [...withKira, text("t", { text: "@kira:1:smile waves" }), video({ injectPrompt: false })], [...kirasWires, wire("t", "text", "prompt")], [130]],
  ["the last of the texts a model wrote", [...withKira, { id: "llm", type: "llm-chat", data: { generatedText: "@kira:1:sad waves\n===NEXT===\n@kira:1:smile, then @kira:1:angry" } }, video()], [...kirasWires, on(wire("llm", "items", "prompt"), { outputMode: "last" })], [150]],
  ["four variants in the second prompt, beside one picture", [...uploads(1), kira, takes("l", ["a fox"], ["@kira:1:smile, @kira:1:angry, @kira:1:sad, then @kira:1:calm"]), video()], [...onReferences(uploads(1)), wire("kira", "characterRef"), wire("l", "p", "prompt")], [120, 130]],
  ["a List whose first picture is one of those wired, and the second is not", [...uploads(3), takes("l", ["", "up0"], ["", "a"]), video({ extraRefs: extras(1) })], [...onReferences(uploads(3)), wire("l", "q")], [120, 120]],
  ["a List's one picture on a wire set to its last, which is wired already", [...uploads(4), takes("l", ["a fox", "up0"]), video({ extraRefs: extras(1) })], [...onReferences(uploads(4)), on(wire("l", "q"), { outputMode: "last" })], [120]],
  ["a prompt that names a List whose first prompt is empty", [...withKira, takes("l", ["", "a"], ["@kira:1:smile waves", "b"]), video({ prompt: "{Takes}" })], [...kirasWires, wire("l", "q")], [140, 140]],
  ["the same of a List wired twice, whose name goes by the prompt set on one of its wires", [...withKira, takes("l", ["@kira:1:smile waves", "a"], ["a hare", "b"]), video({ prompt: "{Takes}" })], [...kirasWires, wire("l", "q", "prompt"), on(wire("l", "p", "prompt"), { outputMode: "item:1" })], [140, 140]],
  ["two Texts of one name", [...withKira, text("t1", { label: "Scene", text: "@kira:1:smile waves" }), text("t2", { label: "Scene", text: "@kira:1:angry leaves" }), video({ prompt: "{Scene}" })], [...kirasWires, wire("t1", "text", "prompt"), wire("t2", "text", "prompt")], [150]],
  ["a start frame in one row and a variant in the other", [...withKira, takes("l", ["a fox", "a"], ["@kira:1:smile waves"]), video()], [...kirasWires, wire("l", "p", "prompt"), wire("l", "q", "startFrame")], [140, 140]],
  ["a shorter List that starts over", [...withKira, takes("l", ["a fox"], ["a hare"], ["@kira:1:smile waves"]), takes("m", ["no picture"], ["", "a"]), video()], [...kirasWires, wire("l", "p", "prompt"), wire("m", "q")], [130, 140, 140]],
  ["a List's one picture beside five put in order by hand", [...five, takes("l", ["a fox", "a"]), video({ referenceImageOrder: ["up1"] })], [...onReferences(five), wire("l", "q")], [130]],
  ["a Reference Sheet's own picture among those put in order by hand", [...uploads(4), sheet, video({ referenceImageOrder: ["sheet"] })], [...onReferences(uploads(4)), wire("sheet", "sheet")], [120]],
  ["a place on both frames, beside a picture and two added", [park, ...uploads(1), video({ extraRefs: extras(2) })], [wire("park", "locationRef", "startFrame"), wire("park", "locationRef", "endFrame"), ...onReferences(uploads(1))], [130]],
  ["a Reference Sheet on the end frame, which starts the clip instead", [...five, ...uploads(1, "frame"), sheet, video()], [...onReferences(five), wire("frame0", "image", "startFrame"), wire("sheet", "image", "endFrame")], [130]],
  ["variants that Texts of their own name", [...uploads(3), kira, text("t1", { label: "First", text: "smile" }), text("t2", { label: "Then", text: "angry" }), video({ prompt: "@kira:1:{First}, then @kira:1:{Then}" })], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("t1", "text", "prompt"), wire("t2", "text", "prompt")], [130]],
  ["a List of three pictures beside four, each one reference of its run", [...uploads(4), shots("l", 3), video()], [...onReferences(uploads(4)), wire("l", "q")], [120, 120, 120]],
  ["the same on an older node", [...uploads(4), shots("l", 3), video({}, "image-to-video")], [...uploads(4).map(({ id }) => wire(id, "image", "references")), wire("l", "q", "references")], [120, 120, 120]],
  ["every still of a 3D render", [...uploads(2), render, video()], [...onReferences(uploads(2)), wire("render", "stills")], [130]],
  ["the same beside five, in an order set by hand", [...five, render, video({ referenceImageOrder: ["render"] })], [...onReferences(five), wire("render", "stills")], [160]],
  ["four panels of a Reference Sheet beside five, which are the sheet's one picture in an order set by hand", [...five, sheet, video({ referenceImageOrder: ["sheet"] })], [...onReferences(five), wire("sheet", "panels")], [130]],
  ["every still of a 3D render on the start frame, which takes no set", [...uploads(2), render, video()], [...onReferences(uploads(2)), wire("render", "stills", "startFrame")], [130]],
  ["the last picture of a script's scenes, picked on its wire", [...uploads(4), kira, script(["@kira:1:smile waves", "scene0"], ["a fox"], ["a hare", "scene2"]), video()], [...onReferences(uploads(4)), wire("kira", "characterRef"), on(wire("script", "images", "prompt"), { outputMode: "last" })], [130]],
  ["all the prompts of a script that runs nothing itself", [kira, script(["@kira:1:smile waves", "scene0"], ["@kira:1:angry waves"]), shots("l", 3), video()], [wire("kira", "characterRef"), wire("script", "images", "prompt"), wire("l", "q")], [120, 120, 120]],
  ["the first scene of one, picked on its wire: its picture, and none of the words of the other", [...five, kira, script(["a fox", "scene0"], ["@kira:1:smile, then @kira:1:angry"]), video()], [...kirasWires, on(wire("script", "images", "prompt"), { rangeTo: "1" })], [140]],
  ["the second one: its words, and not the picture of the first", [...five, kira, script(["a fox", "scene0"], ["@kira:1:smile, then @kira:1:angry"]), video()], [...kirasWires, on(wire("script", "images", "prompt"), { rangeFrom: "2" })], [150]],
  ["the same on Assets, where a run reads them as on the prompt", [...uploads(2), kira, script(["@kira:1:smile waves", "scene0"], ["a fox"], ["a hare", "scene2"]), video()], [...onReferences(uploads(2)), wire("kira", "characterRef"), wire("script", "images", "assets")], [120, 120, 120]],
  ["a script on an input for pictures, which takes its words for one", [...five, script(["a fox", "scene0"], ["a hare", "scene1"]), video()], [...onReferences(five), wire("script", "images")], [130, 130]],
  ["the same words on it from a List too, and one added", [...uploads(3), takes("l", ["a fox"]), script(["a fox"], ["a hare"]), video({ extraRefs: extras(1) })], [...onReferences(uploads(3)), wire("l", "p"), wire("script", "images")], [120, 120]],
  ["a Text on Assets that mentions a variant", [...withKira, text("t", { text: "@kira:1:smile waves" }), video()], [...kirasWires, wire("t", "text", "assets")], [140]],
  ["a script kept out of the prompt, with its pictures", [...five, script(["a fox", "scene0"]), video({ injectPrompt: false })], [...onReferences(five), wire("script", "images", "prompt")], [120]],
  ["every layer of a picture on one wire", [...five, layers, video()], [...onReferences(five), on(wire("layers", "layers"), { outputMode: "all" })], [150]],
  ["the first two of them", [...five, layers, video()], [...onReferences(five), on(wire("layers", "layers"), { outputMode: "all", rangeTo: "2" })], [140]],
  ["all of them on the end frame, which takes one", [...five, layers, video()], [...onReferences(five), on(wire("layers", "layers", "endFrame"), { outputMode: "all" })], [130]],
  ["another result of an image node beside the one it shows", [...uploads(3), kira, twice, video()], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("twice", "image"), on(wire("twice", "image"), { outputMode: "item:1" })], [130]],
  ["the same, picked by its number", [...uploads(3), kira, twice, video()], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("twice", "image"), on(wire("twice", "image"), { outputMode: "item", itemIndex: "2" })], [130]],
  ["the one it shows, picked by its number", [...uploads(3), kira, twice, video()], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("twice", "image"), on(wire("twice", "image"), { outputMode: "item", itemIndex: "1" })], [120]],
  ["all its results in one, beside the one it shows", [...uploads(3), kira, twice, video()], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("twice", "image"), on(wire("twice", "image"), { outputMode: "all" })], [130]],
  ["a List's second column on an input for pictures, on a wire set to one item", [...uploads(4), kira, noted, video()], [...onReferences(uploads(4)), wire("kira", "characterRef"), on(wire("noted", "p"), { outputMode: "item:0" })], [130]],
  ["variants in a Text that is named from further back", [...uploads(3), kira, text("story", { label: "Story", text: "@kira:1:smile, then @kira:1:angry" }), sketch, video({ prompt: "{Story} at night" })], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("story", "text", "prompt", "sketch"), wire("sketch", "image")], [140]],
  ["variants in a Text that a named one names", [...uploads(3), kira, text("in", { label: "Inner", text: "@kira:1:smile, then @kira:1:angry" }), text("out", { label: "Outer", text: "so {Inner} there" }), sketch, video({ prompt: "{Outer} at night" })], [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("in", "text", "in", "out"), wire("out", "text", "prompt", "sketch"), wire("sketch", "image")], [140]],
  ["a variant in a text that a Combine Text made", [...withKira, { id: "both", type: "combine-text", data: { combinedText: "a fox. @kira:1:smile waves" } }, video()], [...kirasWires, wire("both", "text", "prompt")], [140]],
  ["a mention that begins in the text before the prompt", [...withKira, video({ promptPrefix: "@kira:1", prompt: ":smile waves" })], kirasWires, [140]],
  ["one that begins in a text which another text names", [...withKira, text("part", { label: "Part", text: "@kira:1" }), text("shot", { label: "Shot", text: "{Part}:smile waves" }), video({ prompt: "{Shot}" })],
    [...kirasWires, wire("part", "text", "negative"), wire("shot", "text", "negative")], [140]],
  ["a List of prompts on an input for pictures", [...withKira, takes("l", ["@kira:1:smile waves"], ["a fox"]), video({ prompt: "a hare" })], [...kirasWires, wire("l", "p")], [140, 130]],
  ["the texts and the picture of a Group", [...uploads(4), kira, { id: "g", type: "group", data: {} }, { ...text("t", { text: "@kira:1:smile waves" }), parentId: "g" }, ...uploads(1, "in").map((n) => ({ ...n, parentId: "g" })), video()], [...onReferences(uploads(4)), wire("kira", "characterRef"), wire("g", "out-text", "prompt"), wire("g", "out-image")], [140]],
  ["a List whose prompts come through a Text and whose pictures end the clip", [...uploads(4), takes("l", ["a fox", "a"], ["a hare", "b"], ["a wolf", "c"]), text("t", { text: "{Takes} in the snow" }), video()], [...onReferences(uploads(4)), wire("l", "p", "in", "t"), wire("t", "text", "prompt"), wire("l", "q", "endFrame")], [120, 120, 120]],
  ["a Group's picture on the end frame, which starts the clip instead, beside another", [...uploads(4), ...uploads(1, "frame"), { id: "g", type: "group", data: {} }, ...uploads(1, "in").map((n) => ({ ...n, parentId: "g" })), video()], [...onReferences(uploads(4)), wire("frame0", "image", "endFrame"), wire("g", "out-image", "endFrame")], [120]],
  ["a List with two columns of pictures, each empty in another row", [...uploads(2), ...uploads(1, "frame"), pairs("l", ["a", ""], ["", "b"], ["c", "d"], ["e", ""]), video()], [...onReferences(uploads(2)), wire("frame0", "image", "endFrame"), wire("l", "q"), wire("l", "r")], [120, 120, 120, 120]],
  ["a character on the assets of a video that mentions two variants", [...five, kira, video({ prompt: "@kira:1:smile, then @kira:1:angry" })], [...onReferences(five), wire("kira", "characterRef", "assets")], [150]],
]

describe("MiniMax H3 with more pictures than it takes for free", () => {
  it.each(CASES)("%s: estimated at what the run is held at", (_name, nodes, wires, held) => {
    expect(reservedForVideo(nodes, wires, "v")).toEqual(held)
    expect(estimated(nodes, wires)).toBe(sum(held))
  })

  it.each(RUNS)("%s: each run is estimated at what it is held at, not all at the dearest", (_name, nodes, wires, held) => {
    expect(reservedForVideo(nodes, wires, "v")).toEqual(held)
    expect(estimated(nodes, wires)).toBe(sum(held))
  })

  describe("a picture that is not there yet is another than the one saved in its place", () => {
    /** What a run of the whole graph is estimated at for its video alone. */
    const inWholeRun = (nodes: SimpleNode[], wires: readonly DrawnWire[]) => CreditsService.estimateWorkflowCreditsAt(
      { base: (id) => (id.startsWith("minimax-h3") ? STATIC_CREDIT_COSTS[id] : 0), charge: (_id, base) => base }, nodes as EstimateNode[], wires as EstimateEdge[],
    )
    // Repeats are left out where a run adds a picture.
    const adding = video({ extraRefs: extras(1) })
    const made = (settings: Record<string, unknown> = {}): SimpleNode =>
      ({ id: "made", type: "generate-image", data: { prompt: "a fox", provider: "nano-banana", generatedResults: [{ url: link("up0") }], ...settings } })

    it("of a node that runs again, and not of one that is skipped", () => {
      const wires = [...onReferences(five), wire("made", "image")]
      expect(inWholeRun([...five, made(), adding], wires)).toBe(140)
      expect(inWholeRun([...five, made({ skipped: true }), adding], wires)).toBe(130)
      expect(estimated([...five, made(), adding], wires)).toBe(130)
    })

    it("of each that such a node may make, on the wire that picks it", () => {
      const picking = (itemIndex: string) => on(wire("made", "image"), { outputMode: "item", itemIndex })
      expect(inWholeRun([...five, made(), adding], [...onReferences(five), picking("1"), picking("2")])).toBe(150)
      expect(inWholeRun([...five, made(), adding], [...onReferences(five), picking("2"), picking("2")])).toBe(140)
    })

    it("of a List's column that such a node fills", () => {
      const filled: SimpleNode = { id: "l", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url", connectedSourceId: "made", connectedSourceHandle: "image" }], rows: [[link("up0")]] } }
      const wires = [...onReferences(five), wire("made", "image", "q_in", "l"), wire("l", "q")]
      expect(inWholeRun([...five, made(), filled, adding], wires)).toBe(140)
      expect(estimated([...five, made(), filled, adding], wires)).toBe(130)
      // Put in order by hand, a run sends every picture that is wired, the row's of a List too.
      expect(inWholeRun([...five, made(), filled, video({ referenceImageOrder: ["up1"] })], wires)).toBe(130)
    })

    it("of a place, one picture on both of its outputs beside the one it holds", () => {
      expect(inWholeRun([...uploads(4), park, video()], [...onReferences(uploads(4)), wire("park", "locationRef")])).toBe(130)
      const wires = [...onReferences(uploads(4)), wire("park", "image"), wire("park", "locationRef")]
      expect(inWholeRun([...uploads(4), park, video()], wires)).toBe(130)
      expect(estimated([...uploads(4), park, video()], wires)).toBe(120)
    })

    it("but not of a List's column of words that the user fills in, wherever it lands", async () => {
      const nodes = [...uploads(4), takes("l", ["a fox", "a"], ["a hare", "b"]), video()]
      const wires = [...onReferences(uploads(4)), wire("l", "p")]
      expect(reservedForVideo(nodes, wires, "v")).toEqual([120, 120])
      expect(await listed(nodes, wires, ["l"], { emptied: false })).toEqual({ from: 240, upTo: 240 })
    })

    /** A List as it is made: its one column is of words, whatever is put there. */
    const items = (rows: string[][], filledBy: Record<string, unknown> = {}): SimpleNode =>
      ({ id: "l", type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Items", type: "text", ...filledBy }], rows } })

    it("of such a column that was saved with links, which the user puts there again", async () => {
      const nodes = [...five, items([[link("a")], [link("b")]]), video()]
      const wires = [...onReferences(five), wire("l", "p")]
      expect(reservedForVideo(nodes, wires, "v")).toEqual([130, 130])
      expect(await listed(nodes, wires, ["l"], { emptied: false })).toEqual({ from: 260, upTo: 260 })
    })

    it("of one that a node fills with pictures", () => {
      const prompts: SimpleNode = { id: "two", type: "list", data: { columns: [{ id: "t", handleId: "t", name: "Items" }], rows: [["a fox"], ["a hare"]] } }
      const nodes = [...five, prompts, made({ generatedResults: undefined }), items([], { connectedSourceId: "made", connectedSourceHandle: "image" }), video()]
      const wires = [...onReferences(five), wire("two", "t", "prompt", "made"), wire("made", "image", "p_in", "l"), wire("l", "p")]
      expect(inWholeRun(nodes, wires)).toBe(2 * 130)
    })

    it("nor of one that a node with a saved text fills, whatever the user types there", async () => {
      const llm: SimpleNode = { id: "llm", type: "llm-chat", data: { prompt: "write", skipped: true, generatedText: "@kira:1:smile waves\n===NEXT===\na hare" } }
      const filled: SimpleNode = { id: "l", type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt", connectedSourceId: "llm", connectedSourceHandle: "items" }], rows: [["@kira:1:smile waves"], ["a hare"]] } }
      const nodes = [...uploads(4), skipped(kira), llm, filled, video()]
      const wires = [...onReferences(uploads(4)), wire("kira", "characterRef"), wire("llm", "items", "p_in", "l"), wire("l", "p", "prompt")]
      expect(reservedForVideo(nodes, wires, "v")).toEqual([130, 120])
      expect(await listedVideo(nodes, wires, ["l"])).toBe(260)
    })

    it("of each still a 3D render holds, in an order set by hand too", () => {
      const wires = [...onReferences(uploads(2)), wire("render", "stills")]
      expect(inWholeRun([...uploads(2), render, video({ extraRefs: [{ id: "x", url: link("still0") }] })], wires)).toBe(140)
      expect(estimated([...uploads(2), render, video({ extraRefs: [{ id: "x", url: link("still0") }] })], wires)).toBe(130)
      expect(inWholeRun([...five, render, video({ referenceImageOrder: ["render"] })], [...onReferences(five), wire("render", "stills")])).toBe(160)
    })

    it("of a 3D render still to be made, whose stills nobody can count yet: one", () => {
      const graph = [...five, { ...render, data: {} }, video()]
      const wires = [...onReferences(five), wire("render", "stills")]
      expect(inWholeRun(graph, wires)).toBe(130)
      expect(estimated(graph, wires)).toBe(120)
    })

    it("but of a script written again, which has none and shows none", () => {
      const graph = [...five, script(["a fox", "scene0"])]
      const wires = [...onReferences(five), wire("script", "images", "prompt")]
      expect(estimated([...graph, video()], wires)).toBe(130)
      expect(inWholeRun([...graph, video()], wires)).toBe(120)
      expect(inWholeRun([...graph, video({ referenceImageOrder: ["up1"] })], [...onReferences(five), wire("script", "images")])).toBe(120)
    })

    it("of an input that an app's user fills in", async () => {
      const same = five.map((n) => (n.id === "up1" ? { ...n, data: { url: link("up0") } } : n))
      expect(estimated([...same, adding], onReferences(five))).toBe(120)
      expect(await listed([...same, adding], onReferences(five), ["up1"], { emptied: false })).toEqual({ from: 130, upTo: 130 })
    })
  })

  describe("words that are not there yet", () => {
    const writer = (data: Record<string, unknown> = {}): SimpleNode => ({ id: "writer", type: "llm-chat", data: { label: "Writer", userInput: "write a shot", ...data } })
    const wrote = (words: string) => ({ writer: { status: "completed", output: { text: words } } as const })
    const ofRun = (nodes: SimpleNode[], wires: readonly DrawnWire[]) => CreditsService.estimateWorkflowCreditsAt(
      { base: (id) => (id.startsWith("minimax-h3") ? STATIC_CREDIT_COSTS[id] : 0), charge: (_id, base) => base }, nodes as EstimateNode[], wires as EstimateEdge[], { runNodeIds: new Set(["writer", "v"]) },
    )
    const intoPrompt = [...kirasWires, wire("writer", "text", "prompt")]

    it("may mention what the ones they replace do, and what they are written from", () => {
      const again = [...withKira, writer({ generatedText: "@kira:1:smile, then @kira:1:angry" }), video()]
      expect(reservedForVideo(again, intoPrompt, "v", wrote("@kira:1:smile, then @kira:1:angry"))).toEqual([150])
      expect(ofRun(again, intoPrompt)).toBe(150)
      const from = [...withKira, text("idea", { text: "@kira:1:smile waves" }), writer(), video()]
      expect(ofRun(from, [...intoPrompt, wire("idea", "text", "prompt", "writer")])).toBe(140)
      // The writer is told of no one.
      expect(ofRun([...withKira, writer(), video()], intoPrompt)).toBe(130)
    })

    it("may be fewer than the pictures of a List beside them, each of which stays one reference of its run", () => {
      const nodes = [...uploads(4), shots("l", 3), writer(), video()]
      const wires = [...onReferences(uploads(4)), wire("l", "q"), wire("writer", "items", "prompt")]
      const wroteItems = (n: number) => ({ writer: { status: "completed", output: { text: "all of them", items: count(n).map((i) => `a fox, take ${i + 1}`) } } as const })
      expect(reservedForVideo(nodes, wires, "v", wroteItems(3))).toEqual([120, 120, 120])
      expect(reservedForVideo(nodes, wires, "v", wroteItems(2))).toEqual([120, 120, 120])
      expect(ofRun(nodes, wires)).toBe(3 * 120)
    })

    it("may complete a mention with any of a character's pictures, or begin one", () => {
      for (const [prompt, words] of [["@kira:1:{Writer} waves", "smile"], ["@{Writer}:1:smile waves", "kira"], ["@kira:1:{Writer}", "sad"], ["{Writer}:smile waves", "@kira:1"]] as const) {
        const nodes = [...withKira, writer(), video({ prompt })]
        // The Writer lands where words are no prompt, and is only named.
        const wires = [...kirasWires, wire("writer", "text", "negative")]
        expect(reservedForVideo(nodes, wires, "v", wrote(words)), prompt).toEqual([140])
        expect(ofRun(nodes, wires), prompt).toBe(140)
      }
      // What is known of a prompt counts, whatever is still to come: a mention that two texts make.
      const parts = [...withKira, text("part", { label: "Part", text: "@kira:1" }), writer(), video({ prompt: "{Part}:smile waves. {Writer}" })]
      const named = [...kirasWires, wire("part", "text", "negative"), wire("writer", "text", "negative")]
      expect(reservedForVideo(parts, named, "v", wrote("Snow falls."))).toEqual([140])
      expect(ofRun(parts, named)).toBe(140)
      // Of nobody who is wired.
      expect(ofRun([...withKira, writer(), video({ prompt: "@noa:1:{Writer} waves" })], [...kirasWires, wire("writer", "text", "negative")])).toBe(130)
    })
  })

  it("a component's picture ports count one each, and the words of its text port mention what they say", () => {
    const ports = [...count(5).map((i) => ({ id: `a${i}`, mediaType: "image" as const })), { id: "c", mediaType: "text" as const }]
    const inputs = ports.map(({ id, mediaType }) => ({ id: `in::${id}`, name: id, type: mediaType, required: true, fieldKey: id }))
    const nodes = (values?: Record<string, string>): SimpleNode[] => [{ id: "in", type: "sub-workflow-input", data: { ports, ...(values && { __injectedPortValues: values }) } }, kira, video()]
    const wires = [...count(5).map((i) => wire("in", `a${i}`)), wire("kira", "characterRef"), wire("in", "c", "prompt")]
    const priced = (words?: string, empty: string[] = []) => {
      const run = componentRunOf(nodes(), { inputs }, words === undefined ? {} : { "in::c:c": words }, empty)
      return estimated(run.nodes as SimpleNode[], wires, run.given)
    }
    const held = (words: string, pictures: number) => sum(reservedForVideo(nodes({ ...Object.fromEntries(count(pictures).map((i) => [`a${i}`, link(`a${i}`)])), c: words }), wires, "v"))
    for (const words of ["a hare", "@kira:1:smile waves", "@kira:1:smile, then @kira:1:angry"]) expect(priced(words), words).toBe(held(words, 5))
    expect(priced("@kira:1:smile waves")).toBeGreaterThan(priced("a hare"))
    // Not known: what they say cannot add to it, and the pictures still do.
    expect(priced()).toBe(held("a hare", 5))
    // A port left empty reads the first picture that is given, which is one picture still.
    expect(priced("a hare", ["in::a3", "in::a4"])).toBeLessThanOrEqual(priced("a hare"))
  })

  it("a prompt that is filled in from another node may mention what that node says", () => {
    const filled = video({ fieldMappings: { prompt: { sourceNodeId: "t" } } })
    expect(estimated([...withKira, text("t", { text: "@kira:1:smile waves" }), filled], kirasWires)).toBe(140)
    expect(estimated([...withKira, text("t", { text: "a hare" }), filled], kirasWires)).toBe(130)
  })

  it("rows past what is read of them count as many pictures as a run may send at most", () => {
    // Every row has a long prompt of its own that mentions no one: a few hundred are read, and the rest cost no less than any.
    const long = "a quiet street, ".repeat(1_250)
    const graph = (rows: number) => [...withKira, takes("l", ...count(rows).map((i): readonly [string] => [`${long} ${i}`])), video()]
    const intoPrompt = [...kirasWires, wire("l", "p", "prompt")]
    expect(estimated(graph(20), intoPrompt)).toBe(20 * 130)
    const started = performance.now()
    expect(estimated(graph(3_000), intoPrompt)).toBeGreaterThanOrEqual(3_000 * 130)
    expect(performance.now() - started).toBeLessThan(scaledTimeout(3_000))
  })

  it("texts of any length are read in time that grows with their length, and count what they mention", () => {
    const long = "a quiet street @ dawn, ".repeat(45_000)
    const story = (said: string) => text("t", { label: "Story", text: said })
    const once = (said: string, prompt: string) => estimated([...withKira, story(said), video({ prompt })], [...kirasWires, wire("t", "text", "prompt")])
    expect(once(`${long} @kira:1:smile waves`, "@kira:1:angry")).toBe(150)
    expect(once("@".repeat(1_000_000), "@kira:1:angry")).toBe(140)
    // One that names itself.
    expect(once(`{Story} and {Story}, ${"{Story} ".repeat(1_000)} @kira:1:smile`, "{Story}")).toBe(140)

    // Each of a thousand rows with a long text around it, and with one in it: only the row that mentions a variant sends its picture.
    const rows = (named: string) => count(1_000).map((i): readonly [string] => [i === 700 ? "@kira:1:smile waves" : `street ${i} ${named}`])
    const byList = (named: string, data: Record<string, unknown>) =>
      estimated([...withKira, story(long), takes("l", ...rows(named)), video(data)], [...kirasWires, wire("t", "text", "prompt"), wire("l", "p", "prompt")])
    expect(byList("", { promptPrefix: long })).toBe(999 * 130 + 140)
    expect(byList("{Story}", {})).toBe(999 * 130 + 140)
  })

  it("a set of many pictures is gone through a fixed number of times, however many rows run beside it", () => {
    // More than the model takes, which is what each of the runs is priced at.
    const many = 50_000
    const priceOfMost = 160
    const sheet: SimpleNode = { id: "sheet", type: "reference-sheet", data: { panelUrls: count(many).map((i) => link(`panel-${i}`)) } }
    const onSheet = wire("sheet", "panels")
    const started = performance.now()
    for (const type of ["generate-video", "image-to-video"]) {
      const own = estimated([sheet, video({}, type)], [onSheet])
      expect(own).toBe(priceOfMost)
      const runs = estimated([sheet, takes("l", ...count(1_000).map((i): readonly [string] => [`a fox, take ${i}`])), video({}, type)], [onSheet, wire("l", "p", "prompt")])
      expect(runs).toBe(1_000 * own)
    }
    expect(performance.now() - started).toBeLessThan(scaledTimeout(3_000))
  })

  it("a saved value of another kind than its field's does not stop the price, which counts all the model takes", () => {
    const broken = { ...kira, data: { ...kira.data, expressions: [{ name: 5, url: link("kira-smile") }] } }
    const nodes = [...five, broken, video({ prompt: "@kira:1:smile waves" })]
    expect(() => reservedForVideo(nodes, kirasWires, "v")).toThrow()
    expect(estimated(nodes, kirasWires)).toBe(160)
    // A name that no text can hold is no node's, wherever it stands.
    const named = [...withKira, text("t", { label: "Story", text: "@kira:1:smile waves" }), text("odd", { label: 5 }), text("far", { label: {} }), video({ prompt: "{Story}" })]
    expect(estimated(named, [...kirasWires, wire("t", "text", "prompt"), wire("odd", "text", "in", "t")])).toBe(140)
  })

  it("an input that holds no picture adds none", () => {
    const empty = uploads(9).map((n) => ({ ...n, data: {} }))
    expect(estimated([...empty, video()], onReferences(empty))).toBe(120)
    const eight = [...uploads(8), { id: "none", type: "upload-image", data: {} }]
    expect(estimated([...eight, video()], onReferences(eight))).toBe(150)
  })

  it("pictures the run makes count as those it holds", () => {
    const made = count(7).map((i): SimpleNode => ({ id: `made${i}`, type: "generate-image", data: { prompt: "a fox", provider: "nano-banana" } }))
    const all = CreditsService.estimateWorkflowCreditsAt(
      { base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => base }, [...made, video()] as EstimateNode[], onReferences(made) as EstimateEdge[],
    )
    const pictures = CreditsService.estimateWorkflowCreditsAt({ base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => base }, made as EstimateNode[], [])
    expect(all - pictures).toBe(140)
  })

  it("end frames that are surely more than the prompts beside them are one picture of each run, though the run writes how many there are", () => {
    const at = { base: (id: string) => STATIC_CREDIT_COSTS[id], charge: (_id: string, base: number) => base }
    const stills: SimpleNode[] = [
      { id: "script", type: "generate-script", data: { prompt: "a fox" } },
      shots("two", 2),
      { id: "still", type: "generate-image", data: { prompt: "a fox", provider: "nano-banana", repeatCount: 3 } },
    ]
    const intoStill = [wire("script", "images", "prompt", "still"), wire("two", "p", "negative", "still")]
    const intoVideo = [...onReferences(five), wire("two", "p", "prompt"), { ...wire("still", "image", "endFrame"), data: { outputMode: "each" } }]
    const nodes = [...five, ...stills, video()]
    const all = CreditsService.estimateWorkflowCreditsAt(at, nodes as EstimateNode[], [...intoStill, ...intoVideo] as EstimateEdge[])
    const before = CreditsService.estimateWorkflowCreditsAt(at, stills as EstimateNode[], intoStill as EstimateEdge[])
    // A script of one scene: its two prompts, three pictures of each.
    const pictures = count(6).map((i) => link(`still${i}`))
    const held = reservedForVideo(nodes, intoVideo, "v", { still: { status: "completed", output: { imageUrl: pictures[0], listResults: pictures } } })
    expect(held).toEqual(pictures.map(() => 130))
    expect(all - before).toBe(sum(held))
  })

  it("the price is marked up once, on the clip and its pictures together", () => {
    const charged = CreditsService.estimateWorkflowCreditsAt(
      { base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => Math.ceil(base * 1.1) }, [...uploads(9), video()] as EstimateNode[], onReferences(uploads(9)) as EstimateEdge[], { runNodeIds: new Set(["v"]) },
    )
    expect(charged).toBe(176)
  })

  it.each(["image-to-video", "text-to-video"])("an older %s node is estimated the same", (type) => {
    expect(estimated([...uploads(7), video({}, type)], onReferences(uploads(7)).map((w) => ({ ...w, targetHandle: "references" })))).toBe(140)
  })

  it("another model's references cost what they did", () => {
    expect(estimated([...uploads(9), video({ provider: "seedance-2", resolution: "720p" })], onReferences(uploads(9)))).toBe(STATIC_CREDIT_COSTS["seedance-2:6s:720p"])
  })

  it.each([[5, 120], [6, 130], [9, 160]])("an app whose user adds %i pictures is listed at %i", async (n, price) => {
    const nodes = [...uploads(n), video()]
    expect(await listed(nodes, onReferences(uploads(n)), uploads(n).map(({ id }) => id))).toEqual({ from: price, upTo: price })
  })

  it("an app's listed price reads the prompt a run reads, the last one wired to it, where a List brings that", async () => {
    const nodes = [...uploads(3), skipped(kira), text("t", { text: "a fox" }), takes("l", ["@kira:1:smile waves", "a"]), video()]
    const wires = [...onReferences(uploads(3)), wire("kira", "characterRef"), wire("t", "text", "prompt"), wire("l", "p", "prompt"), wire("l", "q")]
    expect(reservedForVideo(nodes, wires, "v")).toEqual([130])
    expect(await listedVideo(nodes, wires, ["up0"])).toBe(130)
  })

  it.each([{ duration: 4, resolution: "2K" }, { duration: 6, resolution: "768P" }])("an app's \"up to\" is the run given one of its user's two pictures, where the creator's prompts then run the video: %o", async (settings) => {
    const five = uploads(5, "own")
    const wires = [...onReferences(five), wire("mine", "q"), wire("prompts", "p", "in", "text"), wire("text", "text", "prompt")]
    const graph = (pictures: number) => [...five, shots("mine", pictures), shots("prompts", 5), { id: "text", type: "text-prompt", data: { text: "{Prompt} in the snow" } }, video(settings)]
    const [none, one, two] = [0, 1, 2].map((pictures) => sum(reservedForVideo(graph(pictures), wires, "v")))
    expect(one).toBeGreaterThan(Math.max(none!, two!))
    expect(await listed(graph(2), wires, ["mine"])).toEqual({ from: two, upTo: one })
  })

  it("an app's listed price counts the pictures of its user's List where a run sends them, once when they end the clip", async () => {
    const throughText = [...five, takes("l", ["a fox", "a"], ["a hare", "b"], ["a wolf", "c"]), text("t", { text: "{Takes} in the snow" }), video()]
    const wires = [...onReferences(five), wire("l", "p", "in", "t"), wire("t", "text", "prompt"), wire("l", "q", "endFrame")]
    expect(await listed(throughText, wires, ["l"], { emptied: false })).toEqual({ from: 390, upTo: 390 })
  })

  it("an app's listed price counts its user's pictures beside its creator's", async () => {
    const nodes = [...uploads(4, "own"), ...uploads(3), video()]
    expect(await listed(nodes, onReferences([...uploads(4, "own"), ...uploads(3)]), uploads(3).map(({ id }) => id))).toEqual({ from: 140, upTo: 140 })
  })
})
