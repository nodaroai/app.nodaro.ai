// @test-units-by-name lists videos behind the Lists, uploads, Text Prompts and layers that can run them; none is a unit
/**
 * An app whose user fills in Lists is listed "from" the run they fill in whole
 * (a cell the creator left blank is one for the user's own picture, as an empty
 * upload is), "up to" the dearest run however few of the items and pictures
 * they give, and at a price per further item. Every figure is held to what the
 * server engine reserves for the runs it stands for.
 */
import { describe, expect, it, vi } from "vitest"

import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const plan = vi.hoisted(() => ({ past: false }))

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))
vi.mock("../listing-left-out-pictures.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../listing-left-out-pictures.js")>()
  return {
    ...real,
    leftOutPlan: (...asked: Parameters<typeof real.leftOutPlan>) => {
      const told = real.leftOutPlan(...asked)
      // As if the runs were too many to price one at a time.
      return told && plan.past ? { ...told, apart: [], together: undefined } : told
    },
  }
})

import { exposedListNodeIds, exposedMediaNodeIds } from "../../../lib/exposed-text-caps.js"
import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const PIC = "https://cdn.example/picture.png"
const count = (n: number) => Array.from({ length: n }, (_, i) => i)
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

/** The models that charge a run from text more than one from a picture, at a size where they do. */
const MODELS: ReadonlyArray<readonly [provider: string, settings: Record<string, unknown>]> = [
  ["bytedance-lite", {}], ["bytedance-pro", {}], ["hailuo-standard", { resolution: "512P" }], ["wan-turbo", {}], ["wan-i2v", {}], ["grok-i2v", {}],
]

const video = (id = "v", provider = "bytedance-pro", settings: Record<string, unknown> = {}): SimpleNode =>
  ({ id, type: "generate-video", data: { prompt: "a fox in the snow", provider, ...settings } })
const upload = (id: string, url = ""): SimpleNode => ({ id, type: "upload-image", data: url ? { url } : {} })
/** A List of pictures, "" for a blank cell. */
const pictures = (id: string, cells: readonly string[]): SimpleNode =>
  ({ id, type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: cells.map((cell) => [cell]) } })
/** A List of prompts. */
const prompts = (id: string, items: number): SimpleNode =>
  ({ id, type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }], rows: count(items).map((i) => [`a fox, take ${i + 1}`]) } })
/** A List with a prompt and a picture in each row. */
const shots = (id: string, rows: ReadonlyArray<readonly [prompt: string, picture: string]>): SimpleNode =>
  ({ id, type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: rows.map((row) => [...row]) } })
const words: SimpleNode = { id: "text", type: "text-prompt", data: { text: "{Prompt} in the snow" } }
const wire = (source: string, sourceHandle: string, target = "v", targetHandle = "startFrame", data?: DrawnWire["data"]): DrawnWire =>
  ({ source, target, sourceHandle, targetHandle, ...(data && { data }) })
/** The creator's prompts, by way of a Text Prompt: they run a video that no list wired to it runs. */
const behindText = (list: string, target = "v", text = "text") => [wire(list, "p", text, "in"), wire(text, "text", target, "prompt")]

interface Exposed {
  readonly exposes: readonly string[]
  readonly fields?: ReadonlyArray<{ readonly nodeId: string; readonly field: string; readonly allowedValues: readonly unknown[] }>
  /** Past the limit on how many runs are priced one at a time. */
  readonly past?: boolean
}

/** What an app is listed at: "from", "up to", and what a further item adds to each. */
async function listed(nodes: SimpleNode[], wires: readonly DrawnWire[], { exposes, fields = [], past = false }: Exposed) {
  const settings = { presentationSettings: { inputItems: [
    ...exposes.map((nodeId) => ({ type: "node", nodeId })),
    ...fields.map((field) => ({ type: "field", id: `${field.nodeId}:${field.field}`, ...field })),
  ] } }
  plan.past = past
  const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], wires as EstimateEdge[], {
    publishType: "app", replaceableMediaNodeIds: exposedMediaNodeIds(settings, nodes), exposedListNodeIds: exposedListNodeIds(settings, nodes), snapshotSettings: settings,
  }).finally(() => { plan.past = false })
  return { from: floor.preview, perItem: floor.previewPerItem ?? 0, upTo: ceiling.preview, mostPerItem: ceiling.previewPerItem ?? 0 }
}
/** What the server engine reserves for every video of a run. */
const reserved = (nodes: SimpleNode[], wires: readonly DrawnWire[]) =>
  sum(nodes.filter((n) => n.type === "generate-video").flatMap((n) => reservedForVideo(nodes, wires, n.id)))

const { "bytedance-pro:5s:480p": fromPicture, "bytedance-pro:5s:720p": fromText } = STATIC_CREDIT_COSTS as Record<string, number>

describe.each(MODELS)("%s, on a List of pictures its user fills in", (provider, settings) => {
  const onPictures = [wire("mine", "q")]
  const run = (cells: readonly string[]) => reserved([pictures("mine", cells), video("v", provider, settings)], onPictures)
  const [picture, text] = [run([PIC]), run([])]

  it.each([["one blank row", [""], 1], ["no row", [], 1], ["three blank rows", ["", "", ""], 3], ["a blank row after two pictures", [PIC, PIC, ""], 3], ["three pictures", [PIC, PIC, PIC], 3]] as const)(
    "saved with %s: listed as it is with the creator's samples in them", async (_name, cells, rows) => {
      const most = Math.max(...count(rows + 1).map((given) => run(count(given).map(() => PIC))))
      const nodes = [pictures("mine", cells), video("v", provider, settings)]
      expect(await listed(nodes, onPictures, { exposes: ["mine"] })).toEqual({ from: rows * picture!, perItem: picture, upTo: most, mostPerItem: picture })
      // Past the limit every run of the video counts at its dearest.
      expect(await listed(nodes, onPictures, { exposes: ["mine"], past: true })).toEqual({ from: rows * picture!, perItem: picture, upTo: rows * text!, mostPerItem: text })
    })

  it("a prompt and a picture in each row, one picture left blank: from every row with its picture, up to every row without", async () => {
    const wires = [wire("mine", "q"), wire("mine", "p", "v", "prompt")]
    const graph = (cells: readonly string[]) => [shots("mine", cells.map((cell, i) => [`a fox, take ${i + 1}`, cell])), video("v", provider, settings)]
    for (const past of [false, true]) {
      expect(await listed(graph([PIC, PIC, ""]), wires, { exposes: ["mine"], past })).toEqual({ from: 3 * picture!, perItem: picture, upTo: 3 * text!, mostPerItem: text })
    }
    expect([reserved(graph([PIC, PIC, PIC]), wires), reserved(graph(["", "", ""]), wires)]).toEqual([3 * picture!, 3 * text!])
  })
})

describe("a List of pictures on Image References", () => {
  // Two pictures or more run the video, each as its start frame. One is a reference, which some models charge as text.
  it.each([["wan-i2v", 4], ["bytedance-pro", 4], ["bytedance-pro", 2], ["bytedance-pro", 1]] as const)("on grok-i2v with %s offered too, %i saved: up to the dearest run", async (other, saved) => {
    const wires = [wire("mine", "q", "v", "imageReferences")]
    const graph = (provider: string, given: number) => [pictures("mine", count(given).map(() => PIC)), video("v", provider)]
    const runs = ["grok-i2v", other].flatMap((provider) => count(saved + 1).map((given) => reserved(graph(provider, given), wires)))
    const { from, upTo } = await listed(graph("grok-i2v", saved), wires, { exposes: ["mine"], fields: [{ nodeId: "v", field: "provider", allowedValues: ["grok-i2v", other] }] })
    expect({ from, upTo }).toEqual({ from: reserved(graph("grok-i2v", saved), wires), upTo: Math.max(...runs) })
  })
})

describe("a creator's longer list, behind a Text Prompt, runs the video once the user's has fewer than two items", () => {
  const wires = [...behindText("shots"), wire("mine", "p", "v", "prompt")]
  const graph = (items: number, provider = "bytedance-pro", settings = {}) => [prompts("shots", 5), words, prompts("mine", items), video("v", provider, settings)]

  it.each([["bytedance-pro", {}], ["seedance-2-5-flash", { duration: 5 }]] as const)("the user's List of prompts, on %s: up to the run they give one or none", async (provider, settings) => {
    const runs = count(3).map((items) => reserved(graph(items, provider, settings), wires))
    const one = runs[2]! / 2
    expect(runs).toEqual([5 * one, 5 * one, 2 * one])
    for (const past of [false, true]) {
      expect(await listed(graph(2, provider, settings), wires, { exposes: ["mine"], past })).toEqual({ from: 2 * one, perItem: one, upTo: 5 * one, mostPerItem: one })
    }
  })

  it("the user's List of pictures: the same, from text", async () => {
    const onPictures = [...behindText("shots"), wire("mine", "q")]
    const graph = (given: number) => [prompts("shots", 5), words, pictures("mine", count(given).map(() => PIC)), video()]
    expect(count(4).map((given) => reserved(graph(given), onPictures))).toEqual([5 * fromText!, 5 * fromPicture!, 2 * fromPicture!, 3 * fromPicture!])
    for (const past of [false, true]) {
      expect(await listed(graph(2), onPictures, { exposes: ["mine"], past })).toEqual({ from: 2 * fromPicture!, perItem: fromPicture, upTo: 5 * fromText!, mostPerItem: past ? fromText : fromPicture })
    }
  })

  it("eight videos, each on a List of its own: up to the run given none of them, told apart or past the limit", async () => {
    const nodes = (given: number, first: Record<string, unknown> = {}) => [
      prompts("shots", 5),
      ...count(8).flatMap((i) => [video(`v${i}`, "bytedance-pro", { duration: 5, ...(i === 0 && first) }), pictures(`mine${i}`, count(given).map(() => PIC)), { ...words, id: `text${i}` }]),
    ]
    const wires = count(8).flatMap((i) => [wire(`mine${i}`, "q", `v${i}`), ...behindText("shots", `v${i}`, `text${i}`)])
    const exposes = count(8).map((i) => `mine${i}`)
    const fields = [
      { nodeId: "v0", field: "duration", allowedValues: [5, 10] },
      { nodeId: "v0", field: "resolution", allowedValues: ["480p", "720p", "1080p"] },
      { nodeId: "v0", field: "aspectRatio", allowedValues: ["16:9", "9:16", "1:1", "4:3"] },
    ]
    const dearest = reserved(nodes(0, { duration: 10, resolution: "1080p" }), wires)
    expect([reserved(nodes(0), wires), dearest]).toEqual([8 * 5 * fromText!, 7 * 5 * fromText! + 5 * STATIC_CREDIT_COSTS["bytedance-pro:10s:1080p"]!])
    for (const past of [false, true]) expect((await listed(nodes(2), wires, { exposes, fields, past })).upTo).toBe(dearest)
    // As many models to choose from as take the listing past the limit by itself.
    const models = { nodeId: "v0", field: "provider", allowedValues: ["bytedance-pro", "bytedance-lite", "wan-turbo", "grok-i2v"] }
    expect((await listed(nodes(2), wires, { exposes, fields: [...fields, models] })).upTo).toBe(dearest)
  }, scaledTimeout(15_000))
})

describe("a List of prompts and pictures whose user leaves the prompts blank", () => {
  it("lets the creator's longer list, behind a Text Prompt, run the video, beside the pictures they give", async () => {
    const wires = [...behindText("shots"), wire("mine", "p", "v", "prompt"), wire("mine", "q", "w")]
    const graph = (prompt: string, rows: number) =>
      [prompts("shots", 3), words, shots("mine", count(rows).map(() => [prompt, PIC] as const)), video("v", "kling-3.0", { duration: 5 }), video("w", "wan-i2v", { duration: 5 })]
    const { from, upTo, mostPerItem } = await listed(graph("a fox", 2), wires, { exposes: ["mine"] })
    expect(from).toBe(reserved(graph("a fox", 2), wires))
    expect(upTo).toBe(reserved(graph("", 2), wires))
    for (let rows = 1; rows <= 10; rows++) for (const prompt of ["a fox", ""]) {
      expect(upTo + Math.max(0, rows - 2) * mostPerItem, `${rows} rows`).toBeGreaterThanOrEqual(reserved(graph(prompt, rows), wires))
    }
  })
})

describe("a List of one picture and no words, beside the user's prompts", () => {
  it("hides them from no video: a further prompt runs the one that reads the picture and the one that would read the words", async () => {
    // The picture fills a column of the creator's: left empty too, the two saved there would run its video instead.
    const wires = [...behindText("mine"), wire("text", "text", "w", "prompt"), wire("other", "q", "own", "q_in"), wire("own", "q", "v", "imageReferences"), wire("other", "p", "w", "prompt")]
    const graph = (items: number, other: ReadonlyArray<readonly [string, string]>) =>
      [prompts("mine", items), words, shots("other", other), pictures("own", [PIC, PIC]), video("v", "kling-3.0", { duration: 5 }), video("w", "kling-3.0", { duration: 5 })]
    const { from, upTo, mostPerItem } = await listed(graph(1, [["a fox", PIC], ["a hare", PIC]]), wires, { exposes: ["mine", "other"] })
    expect([from, mostPerItem]).toEqual([upTo, reserved(graph(5, [["", PIC]]), wires) - reserved(graph(4, [["", PIC]]), wires)])
    for (const items of [1, 2, 4, 10]) for (const prompt of ["a fox", ""]) for (const picture of [PIC, ""]) for (const rows of [1, 2]) {
      expect(upTo + (items - 1) * mostPerItem, `${items} prompts, ${rows} rows of "${prompt}" and "${picture}"`).toBeGreaterThanOrEqual(reserved(graph(items, count(rows).map(() => [prompt, picture])), wires))
    }
  })
})

describe("an app with more than four things for its user to leave short", () => {
  const kling = (id: string) => video(id, "kling-3.0", { duration: 5 })

  it("the longest list behind a Text Prompt runs the video, also beside a shorter one that was wired first, while the pictures it asks for are given", async () => {
    // Each picture fills a column of two of the creator's: left out, those two run the video instead.
    const filledBy = (picture: string, list: string, input: string) => [wire(picture, "image", list, "q_in"), wire(list, "q", "v", input)]
    const wires = [...behindText("three", "v", "first"), ...behindText("four", "v", "second"), ...filledBy("one", "ones", "startFrame"), ...filledBy("two", "twos", "endFrame"), wire("other", "p", "w", "prompt")]
    const graph = (three: number, picture: string) => [
      prompts("three", three), { ...words, id: "first" }, prompts("four", 4), { ...words, id: "second" }, upload("one", picture), upload("two", picture),
      pictures("ones", [PIC, PIC]), pictures("twos", [PIC, PIC]), prompts("other", 2), kling("v"), kling("w"),
    ]
    const { from, upTo } = await listed(graph(3, ""), wires, { exposes: ["three", "four", "one", "two", "other"] })
    expect(from).toBe(reserved(graph(3, PIC), wires))
    expect(upTo).toBe(reserved(graph(1, PIC), wires))
    // The list wired first used to say how often it runs, so a short one there added a run. Now the longest does, however short that one is.
    expect(upTo).toBe(from)
  })

  it("Lists of theirs that fill one another: up to the longest, once those before it are left blank", async () => {
    const rows = [1, 2, 3, 1, 2]
    const wires = rows.map((_, i) => (i + 1 < rows.length ? wire(`l${i}`, "q", `l${i + 1}`, "q_in") : wire(`l${i}`, "q")))
    const graph = (blank: number) => [...rows.map((n, i) => pictures(`l${i}`, count(n).map(() => ((blank >> i) & 1 ? "" : PIC)))), kling("v")]
    const { from, upTo } = await listed(graph(0), wires, { exposes: rows.map((_, i) => `l${i}`) })
    expect(from).toBe(reserved(graph(0), wires))
    expect(upTo).toBe(Math.max(...count(2 ** rows.length).map((blank) => reserved(graph(blank), wires))))
    expect(upTo).toBe(3 * from)
  })
})

describe("a creator's rows that hold no picture for a video, reached once the user's prompts are more", () => {
  it("raise the price per further prompt of an app that asks for a picture too", async () => {
    const own: SimpleNode = {
      id: "own", type: "list",
      data: { columns: ["a", "b"].map((id) => ({ id, handleId: id, name: id, type: "image-url" })), rows: [[PIC, ""], [PIC, ""], [PIC, PIC]] },
    }
    const wires = [wire("own", "b"), wire("pic", "image"), ...behindText("mine")]
    const graph = (picture: string, items: number) => [own, upload("pic", picture), prompts("mine", items), words, video()]
    const { from, upTo, mostPerItem } = await listed(graph("", 1), wires, { exposes: ["mine", "pic"] })
    expect(from).toBe(reserved(graph(PIC, 1), wires))
    for (let items = 1; items <= 10; items++) for (const picture of [PIC, ""]) {
      expect(upTo + (items - 1) * mostPerItem, `${items} prompts, ${picture ? "with" : "without"} the picture`).toBeGreaterThanOrEqual(reserved(graph(picture, items), wires))
    }
  })
})

describe("the picture columns of one List", () => {
  it("are left blank one by one: the first filled for one video, the second blank for another", async () => {
    const list = (a: string, b: string): SimpleNode => ({
      id: "mine", type: "list",
      data: { columns: ["a", "b"].map((id) => ({ id, handleId: id, name: id, type: "image-url" })), rows: count(2).map(() => [a, b]) },
    })
    const videos = [video("v", "wan-i2v", { duration: 5 }), video("w", "hailuo-standard", { resolution: "512P" })]
    const wires = [wire("mine", "a", "v"), wire("mine", "b", "w")]
    const runs = [[PIC, PIC], [PIC, ""], ["", PIC], ["", ""]].map(([a, b]) => reserved([list(a!, b!), ...videos], wires))
    expect(Math.max(...runs)).toBe(runs[1])
    const { from, upTo } = await listed([list(PIC, PIC), ...videos], wires, { exposes: ["mine"] })
    expect({ from, upTo }).toEqual({ from: runs[0], upTo: runs[1] })
  })

  // Where one is blank and the other is not, a row of the list that runs the video starts from the other's: as a reference it may cost as much as a run from text.
  it.each([
    ["startFrame", "imageReferences", "bytedance-pro", fromText!], ["imageReferences", "imageReferences", "bytedance-pro", fromText!],
    ["startFrame", "endFrame", "bytedance-pro", fromPicture!], ["startFrame", "imageReferences", "grok-i2v", STATIC_CREDIT_COSTS["grok-i2v:6s:480p"]!],
  ] as const)("two into one video, on %s and %s of %s: up to every row at its dearest", async (first, second, provider, dearest) => {
    const wires = [wire("mine", "a", "v", first), wire("mine", "b", "v", second)]
    const graph = (rows: ReadonlyArray<readonly [string, string]>): SimpleNode[] =>
      [{ id: "mine", type: "list", data: { columns: ["a", "b"].map((id) => ({ id, handleId: id, name: id, type: "image-url" })), rows: rows.map((row) => [...row]) } }, video("v", provider)]
    const whole = graph(count(4).map(() => [PIC, PIC]))
    const one = reserved(whole, wires) / 4
    const { from, perItem, upTo, mostPerItem } = await listed(whole, wires, { exposes: ["mine"] })
    expect({ from, perItem, upTo, mostPerItem }).toEqual({ from: 4 * one, perItem: one, upTo: 4 * dearest, mostPerItem: dearest })
    // The second row without the one picture, the third without the other.
    expect(reserved(graph([[PIC, PIC], ["", PIC], [PIC, ""], [PIC, PIC]]), wires)).toBe(3 * one + dearest)
    // Every way to leave cells of up to four rows blank.
    for (const rows of [1, 2, 3, 4]) for (const blank of count(4 ** rows)) {
      const cells = count(rows).map((row): [string, string] => { const given = Math.floor(blank / 4 ** row) % 4; return [given & 1 ? PIC : "", given & 2 ? PIC : ""] })
      expect(reserved(graph(cells), wires), JSON.stringify(cells)).toBeLessThanOrEqual(upTo)
    }
  })

  it.each([["two rows", 2, []], ["the creator's own start frame beside them", 4, [wire("own", "image")]]] as const)("have a start frame in every run of %s: no row costs more", async (_name, rows, own) => {
    const wires = [wire("mine", "a", "v", own.length > 0 ? "imageReferences" : "startFrame"), wire("mine", "b", "v", "imageReferences"), ...own]
    const graph = (cells: ReadonlyArray<readonly [string, string]>): SimpleNode[] =>
      [upload("own", PIC), { id: "mine", type: "list", data: { columns: ["a", "b"].map((id) => ({ id, handleId: id, name: id, type: "image-url" })), rows: cells.map((row) => [...row]) } }, video()]
    const runs = count(4 ** rows).map((blank) => reserved(graph(count(rows).map((row): [string, string] => { const given = Math.floor(blank / 4 ** row) % 4; return [given & 1 ? PIC : "", given & 2 ? PIC : ""] })), wires))
    expect((await listed(graph(count(rows).map(() => [PIC, PIC])), wires, { exposes: ["mine"] })).upTo).toBe(Math.max(...runs))
  })

  it("in two Lists, one of them references: up to every run on a reference alone, once the other is left blank", async () => {
    const wires = [wire("mine", "q"), wire("other", "q", "v", "imageReferences")]
    const cells = (rows: number, blank: number) => count(rows).map((row) => ((blank >> row) & 1 ? "" : PIC))
    const graph = (mine: number, other: number) => [pictures("mine", cells(4, mine)), pictures("other", cells(3, other)), video()]
    // Each List leaves out its blanks. A picture on Image References stays a reference in the runs it makes by itself: it was once their start frame.
    const runs = count(2 ** 4).flatMap((mine) => count(2 ** 3).map((other) => reserved(graph(mine, other), wires)))
    expect((await listed(graph(0, 0), wires, { exposes: ["mine", "other"] })).upTo).toBe(Math.max(...runs))
    expect(Math.max(...runs)).toBe(3 * fromText!)
  })

  // A row says "#" for a picture and "." for a blank cell; each holds words beside it.
  const inRows = (id: string, cells: string) => shots(id, [...cells].map((cell, i) => [`a fox, take ${i + 1}`, cell === "#" ? PIC : ""]))
  const everyWay = (rows: number) => count(2 ** rows).map((blank) => count(rows).map((row) => ((blank >> row) & 1 ? "." : "#")).join(""))
  const [litePicture, liteOther] = [STATIC_CREDIT_COSTS["bytedance-lite:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-lite:5s:720p"]!]

  it.each<readonly [name: string, other: SimpleNode | undefined, wires: DrawnWire[], dearest: readonly [mine: string, other: string], most: number]>([
    ["another List of theirs, its pictures references", undefined, [wire("mine", "q"), wire("other", "q", "v", "imageReferences")], ["....", "####"], 4 * liteOther],
    ["the creator's pictures as references, two rows of them blank", inRows("other", "##.."), [wire("mine", "q"), wire("other", "q", "v", "imageReferences")], ["..##", ""], 4 * liteOther],
    ["the creator's words, two rows of them blank", shots("other", [["a fox", PIC], ["a hare", PIC], ["", PIC], ["", PIC]]), [wire("mine", "q"), wire("other", "p", "v", "prompt")], ["..##", ""], 4 * liteOther],
    // The rows of both that hold a picture, and no more.
    ["the creator's pictures as start frames, two rows of them blank", inRows("other", "##.."), [wire("mine", "q"), wire("other", "q")], ["..##", ""], 4 * litePicture],
  ])("line up with the rows of %s: a row blank in one starts from what the other holds there", async (_name, own, wires, dearest, most) => {
    const graph = (mine: string, other: string): SimpleNode[] => [inRows("mine", mine), own ?? inRows("other", other), video("v", "bytedance-lite")]
    const { from, upTo } = await listed(graph("####", "####"), wires, { exposes: own ? ["mine"] : ["mine", "other"] })
    expect({ from, upTo }).toEqual({ from: 4 * litePicture, upTo: most })
    const runs = everyWay(4).flatMap((mine) => (own ? [""] : everyWay(4)).map((other) => reserved(graph(mine, other), wires)))
    expect(Math.max(...runs)).toBe(reserved(graph(...dearest), wires))
    expect(Math.max(...runs)).toBeLessThanOrEqual(upTo)
  })

  it("by way of a creator's column that two wires reach: the first of them fills it, blank rows and all", async () => {
    const wires = [wire("mine", "q", "own", "q_in"), wire("pic", "image", "own", "q_in"), wire("own", "q"), wire("other", "q", "v", "imageReferences")]
    const graph = (mine: string, other: string) => [inRows("mine", mine), upload("pic", PIC), pictures("own", [PIC]), inRows("other", other), video("v", "bytedance-lite")]
    const run = reserved(graph("##..", "..##"), wires)
    expect(run).toBeGreaterThan(reserved(graph("####", "####"), wires))
    expect((await listed(graph("####", "####"), wires, { exposes: ["mine", "other"] })).upTo).toBeGreaterThanOrEqual(run)
  })

  it("by way of another List's column, a Collect or a Teleport pair", async () => {
    const list = (a: string, b: string): SimpleNode => ({
      id: "mine", type: "list",
      data: { columns: ["a", "b"].map((id) => ({ id, handleId: id, name: id, type: "image-url" })), rows: count(2).map(() => [a, b]) },
    })
    const filled: SimpleNode = { id: "filled", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: [] } }
    const pair: SimpleNode[] = [{ id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} }]
    const videos = [video("v", "wan-i2v", { duration: 5 }), video("w", "hailuo-standard", { resolution: "512P" })]
    const wires = [
      wire("mine", "a", "filled", "q_in"), wire("filled", "q", "v"),
      wire("mine", "b", "send", "in"), { source: "send", target: "receive", targetHandle: "in", data: { teleporter: true } } as DrawnWire, wire("receive", "out", "w"),
    ]
    const runs = [[PIC, PIC], [PIC, ""], ["", PIC], ["", ""]].map(([a, b]) => reserved([list(a!, b!), filled, ...pair, ...videos], wires))
    const { from, upTo } = await listed([list(PIC, PIC), filled, ...pair, ...videos], wires, { exposes: ["mine"] })
    expect({ from, upTo }).toEqual({ from: runs[0], upTo: Math.max(...runs) })
  })
})

describe("a List with columns and no rows yet", () => {
  const FILLED: SimpleNode = { id: "filled", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: [] } }
  it.each([
    ["prompts, behind a Text Prompt", (items: number) => [prompts("mine", items), words], behindText("mine"), fromText!],
    ["pictures, by way of another List's column", (items: number) => [pictures("mine", count(items).map(() => PIC)), FILLED], [wire("mine", "q", "filled", "q_in"), wire("filled", "q")], fromPicture!],
  ] as const)("adds a video for each item its user writes: %s", async (_name, listOf, wires, one) => {
    const graph = (items: number) => [...listOf(items), video()]
    expect(await listed(graph(0), wires, { exposes: ["mine"] })).toMatchObject({ from: one, perItem: one })
    expect(count(6).slice(1).map((items) => reserved(graph(items), wires))).toEqual([one, 2 * one, 3 * one, 4 * one, 5 * one])
  })
})

describe("a row that makes no run is in no figure", () => {
  const brought = [wire("own", "image", "typed", "q_in"), wire("typed", "q")]
  const typed = (rows: number): SimpleNode[] => {
    const list = pictures("typed", count(rows).map(() => PIC))
    return [upload("own", PIC), { ...list, data: { ...list.data, columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url", connectedSourceId: "own" }] } }]
  }
  const withBlank: SimpleNode = { ...prompts("shots", 3), data: { ...prompts("shots", 3).data, rows: [["a fox"], ["a crow"], [""]] } }
  it.each([
    ["a blank one after two of the creator's prompts", [withBlank], [wire("shots", "p", "v", "prompt")], 2, "bytedance-pro", {}],
    ["the same, on a dearer model", [withBlank], [wire("shots", "p", "v", "prompt")], 2, "seedance-2-5-flash", { duration: 5 }],
    ["five typed pictures in a column that a wire fills with one", typed(5), brought, 1, "bytedance-pro", {}],
  ] as const)("%s", async (_name, lists, wires, runs, provider, settings) => {
    const nodes = [...lists, video("v", provider, settings)]
    const cost = reserved(nodes, wires)
    expect(reservedForVideo(nodes, wires, "v")).toHaveLength(runs)
    expect(CreditsService.estimateWorkflowBaseCredits(nodes as EstimateNode[], wires as EstimateEdge[])).toBe(cost)
    expect(await listed(nodes, wires, { exposes: ["none of them"] })).toMatchObject({ from: cost, upTo: cost })
  })
})

describe("the creator's pictures, with none in one of their rows, beside the user's own", () => {
  const some = shots("some", [["one", PIC], ["two", PIC], ["three", ""], ["four", PIC]])

  it("as many prompts of the user's run the video when they were wired first, one beside the blank row", async () => {
    const [prompt, picture, given] = [wire("mine", "p", "v", "prompt"), wire("some", "q", "v", "imageReferences"), wire("pic", "image")]
    const graph = (url: string) => [some, prompts("mine", 3), upload("pic", url), video("v", "grok-i2v")]
    // Four rows with three pictures in them. Wired first, they run it themselves, each as its start frame.
    for (const [wires, without] of [[[prompt, picture, given], 70], [[picture, prompt, given], 40]] as const) {
      expect(reservedForVideo(graph(""), wires, "v")).toHaveLength(3)
      expect(Math.max(...reservedForVideo(graph(""), wires, "v"))).toBe(without)
      // Only the run beside the blank row starts from words: the listing used to count all three as that one.
      const dearest = sum(reservedForVideo(graph(""), wires, "v"))
      expect(dearest).toBe(2 * 40 + without)
      expect(await listed(graph(""), wires, { exposes: ["mine", "pic"] })).toMatchObject({ from: 3 * 40, upTo: dearest })
    }
  })

  it("the user's prompts reach the blank row once both pictures of theirs are left out", async () => {
    const wires = [...behindText("rows"), wire("rows", "q", "v", "endFrame"), wire("pic", "image"), wire("two", "q", "send", "in"), { source: "send", target: "receive", targetHandle: "in", data: { teleporter: true } } as DrawnWire, wire("receive", "out", "v", "endFrame")]
    const graph = (first: string, second: string) => [
      shots("rows", count(4).map((i) => [`a fox, take ${i + 1}`, first] as const)), words, upload("pic", second), shots("two", [["one", PIC], ["two", ""]]),
      { id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} }, video("v", "grok-i2v"),
    ]
    const runs = [[PIC, PIC], ["", PIC], [PIC, ""], ["", ""]].map(([first, second]) => reservedForVideo(graph(first!, second!), wires, "v"))
    expect(runs.map((run) => Math.max(...run))).toEqual([40, 40, 40, 70])
    expect(await listed(graph(PIC, PIC), wires, { exposes: ["rows", "pic"] })).toMatchObject({ from: 4 * 40, upTo: Math.max(...runs.map(sum)) })
    // The rows beside the creator's picture still start from it: two of the four.
    expect(Math.max(...runs.map(sum))).toBe(2 * 40 + 2 * 70)
  })
})

describe("a video with Inject Prompt off", () => {
  const COLLECT: SimpleNode = { id: "all", type: "collect", data: {} }
  it.each([[1, fromText], [2, fromPicture], [3, fromPicture]] as const)("starts from the pictures of a List on its prompt all the same, once there are two: %i saved", async (saved, each) => {
    const wires = [wire("mine", "q", "v", "prompt"), ...behindText("mine")]
    const graph = (picture: string) => [shots("mine", count(saved).map((i) => [`a fox, take ${i + 1}`, picture] as const)), words, video("v", "bytedance-pro", { injectPrompt: false })]
    expect([reserved(graph(PIC), wires), reserved(graph(""), wires)]).toEqual([saved * each!, saved * fromText!])
    for (const past of [false, true]) expect(await listed(graph(PIC), wires, { exposes: ["mine"], past })).toMatchObject({ from: saved * each!, upTo: saved * fromText! })
  })

  it.each([
    ["a List's column", [pictures("own", [PIC])], [wire("own", "q", "v", "prompt")]],
    ["a Collect", [upload("own", PIC), COLLECT], [wire("own", "image", "all", "in"), wire("all", "out-image", "v", "prompt")]],
  ] as const)("takes no start frame off its prompt: the creator's picture, by way of %s", async (_name, own, ownWires) => {
    const wires = [...ownWires, wire("pic", "image")]
    for (const [injectPrompt, without] of [[false, fromText], [true, fromPicture]] as const) {
      const graph = (picture: string) => [...own, upload("pic", picture), video("v", "bytedance-pro", { injectPrompt })]
      expect([reserved(graph(PIC), wires), reserved(graph(""), wires)]).toEqual([fromPicture, without])
      expect(await listed(graph(""), wires, { exposes: ["pic"] })).toMatchObject({ from: fromPicture, upTo: without })
    }
  })
})

describe("a choice that changes how many items a list has", () => {
  it("is told apart on its own: more layers than prompts run the video more often, dearest without the picture its user gives", async () => {
    const graph = (maxLayers: number, provider: string, picture = PIC): SimpleNode[] =>
      [prompts("shots", 15), upload("own", PIC), { id: "split", type: "split-into-layers", data: { maxLayers } }, upload("pic", picture), video("v", provider)]
    const wires = [wire("shots", "p", "v", "prompt"), wire("own", "image", "split", "image"), wire("split", "layers", "v", "imageReferences", { outputMode: "each" }), wire("pic", "image")]
    const fields = [{ nodeId: "split", field: "maxLayers", allowedValues: [1, 20] }, { nodeId: "v", field: "provider", allowedValues: ["grok-i2v", "bytedance-pro"] }]
    // The layers are references in every run, so the most of them cost the most: they were once the start frames of the runs they made.
    const dearest = CreditsService.estimateWorkflowBaseCredits(graph(20, "bytedance-pro", "") as EstimateNode[], wires as EstimateEdge[])
    expect(dearest).toBeGreaterThan(CreditsService.estimateWorkflowBaseCredits(graph(1, "bytedance-pro", "") as EstimateNode[], wires as EstimateEdge[]))
    for (const saved of [20, 1]) expect((await listed(graph(saved, "grok-i2v"), wires, { exposes: ["pic"], fields })).upTo, `saved at ${saved} layers`).toBe(dearest)
  })
})
