/**
 * The runs of a node in groups of equal runs (`groups`, `@nodaro/render-rules`):
 * every row of a list is told apart by what it brings, and the groups add up to
 * the runs. The starts of a video's groups are held to the requests the server
 * sends in video-run-start.test.ts; here are the canvases a price depends on, and
 * how much work they take.
 */
import { describe, expect, it } from "vitest"

import type { RunGroup } from "@nodaro/render-rules"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { address, batch, field, LIST_RUN_CASES, node, RUN, table, text, upload, wire, type ListRunNode, type ListRunWire } from "../../../../../packages/render-rules/fixtures/list-run-cases.js"
import { serverRunsOf } from "../video-run-start.js"
import { countedAndMade } from "./server-run-plan.js"

const [A, B, C] = ["a", "b", "c"].map((name) => address(name)) as [string, string, string]
const video = (data: Record<string, unknown> = {}): ListRunNode => node(RUN, "generate-video", { prompt: "a fox", ...data })
const pictures = (id: string, ...cells: readonly string[]): ListRunNode => table(id, { P: ["image-url", cells] })
const words = (id: string, ...cells: readonly string[]): ListRunNode => table(id, { W: ["text", cells] })
const THREE_PROMPTS = words("prompts", "x", "y", "z")
/** Three rows of a picture and a word, the second without its picture. */
const HOLED = table("L", { P: ["image-url", [A, "", C]], W: ["text", ["w", "x", "y"]] })
const PROMPTS = wire("prompts.W", `${RUN}.prompt`)

/** The counter of a run of the video alone, or of these nodes. */
const counterOf = (nodes: readonly ListRunNode[], wires: readonly ListRunWire[], runs: readonly string[] = [RUN]) => serverRunsOf(nodes, wires, new Set(runs))
/** Each group, short: how many runs, their start, the wires that bring nothing, and the settings. */
const short = ({ runs, start, empty, settings, rest }: RunGroup) =>
  ({ runs, start, ...(empty.size > 0 && { empty: [...empty].map(({ source }) => source) }), ...(Object.keys(settings).length > 0 && { settings }), ...(rest && { rest: true }) })
const groupsOf = (nodes: readonly ListRunNode[], wires: readonly ListRunWire[], runs?: readonly string[]) => counterOf(nodes, wires, runs).groups(RUN).map(short)
const sum = (groups: readonly RunGroup[]) => groups.reduce((total, { runs }) => total + runs, 0)

describe("each case of a list on a wire", () => {
  it.each(LIST_RUN_CASES.map((of) => [of.name, of] as const))("%s: counted for the runs it has, in groups that add up to them", (_, { nodes, edges, node: asked, runs }) => {
    const count = countedAndMade({ nodes, wires: edges, made: {} }, new Set([asked])).find(({ id }) => id === asked)
    // A node the engine never dispatches (none is asked about today) has no count.
    expect(count).toBeDefined()
    expect({ made: count!.made, ...(!count!.open && { counted: count!.counted }) }).toEqual({ made: runs.length, ...(!count!.open && { counted: runs.length }) })
    const counter = counterOf(nodes, edges, [asked])
    expect(sum(counter.groups(asked))).toBe(counter.nodeRuns(asked)!.count)
  })
})

describe("runs that get other inputs are told apart, whatever makes their list", () => {
  it.each<[string, ListRunNode, ListRunWire]>([
    ["a field one record does not have", node("from", "extract-field", field(A, "", C)), wire("from", `${RUN}.startFrame`, "each")],
    ["a batch one picture of which failed", node("from", "generate-image", batch(A, "", C)), wire("from", `${RUN}.startFrame`, "each")],
  ])("%s, on Start Frame beside three prompts: one run from text", (_, from, into) => {
    expect(groupsOf([from, THREE_PROMPTS, video()], [into, PROMPTS])).toEqual([{ runs: 2, start: "frame" }, { runs: 1, start: "text", empty: ["from"] }])
  })

  it("a List with a blank cell in a row that has words: one run from text, beside another List too. A row with nothing in it is no row", () => {
    expect(groupsOf([HOLED, video()], [wire("L.P", `${RUN}.startFrame`), wire("L.W", `${RUN}.prompt`)])).toEqual([{ runs: 2, start: "frame" }, { runs: 1, start: "text", empty: ["L"] }])
    expect(groupsOf([HOLED, video()], [wire("L.P", `${RUN}.startFrame`)])).toEqual([{ runs: 2, start: "frame" }])
    expect(groupsOf([HOLED, THREE_PROMPTS, video()], [wire("L.P", `${RUN}.startFrame`), PROMPTS])).toEqual([{ runs: 2, start: "frame" }, { runs: 1, start: "text", empty: ["L"] }])
    expect(groupsOf([pictures("L", A, "", C), THREE_PROMPTS, video()], [wire("L.P", `${RUN}.startFrame`), PROMPTS])).toEqual([{ runs: 3, start: "frame" }])
  })

  it("a script's scene without a picture", () => {
    const scenes = ["x", "y", "z"].map((imagePrompt, i) => ({ imagePrompt, ...(i !== 1 && { generatedImages: [{ url: A }] }) }))
    const script = node("script", "generate-script", { generatedScript: { scenes } })
    expect(groupsOf([script, video()], [wire("script.images", `${RUN}.prompt`)])).toEqual([{ runs: 2, start: "images" }, { runs: 1, start: "text" }])
  })

  it("a column that mixes words with links to a picture, a clip and a sound, on the Prompt", () => {
    const column = words("from", "a fox", A, address("k", "mp4"), address("s", "mp3"), "a hen", B)
    const groups = counterOf([column, video()], [wire("from.W", `${RUN}.prompt`)]).groups(RUN)
    expect(sum(groups)).toBe(6)
    // The pictures start their runs; a clip or a sound is no frame, and neither are words.
    expect(groups.filter(({ start }) => start === "frame").map(({ runs }) => runs)).toEqual([2])
    expect(groups.filter(({ start }) => start === "text").reduce((total, { runs }) => total + runs, 0)).toBe(4)
  })

  it("a picture and its references, missing in other rows", () => {
    const table2 = table("L", { P: ["image-url", [A, "", C, ""]], R: ["image-url", [B, B, "", ""]], W: ["text", ["w", "x", "y", "z"]] })
    expect(groupsOf([table2, video()], [wire("L.P", `${RUN}.startFrame`), wire("L.R", `${RUN}.imageReferences`), wire("L.W", `${RUN}.prompt`)])).toEqual([
      { runs: 1, start: "frame" },
      { runs: 1, start: "images", empty: ["L"] },
      { runs: 1, start: "frame", empty: ["L"] },
      { runs: 1, start: "text", empty: ["L", "L"] },
    ])
  })

  it("lists of other lengths: the shorter one starts over", () => {
    expect(groupsOf([pictures("two", A, ""), words("three", "x", "y", "z"), video()], [wire("two.P", `${RUN}.startFrame`), wire("three.W", `${RUN}.prompt`)]))
      .toEqual([{ runs: 3, start: "frame" }]) // one picture alone is no list: every run is given it
    expect(groupsOf([HOLED, words("five", "1", "2", "3", "4", "5"), video()], [wire("L.P", `${RUN}.startFrame`), wire("L.W", `${RUN}.negative`), wire("five.W", `${RUN}.prompt`)]).map(({ runs, start }) => [runs, start]))
      .toEqual([[3, "frame"], [2, "text"]])
  })
})

describe("a setting that a list fills in is read in the row of each run", () => {
  const seconds = table("L", { D: ["text", ["5", "10", "15", "10"]], W: ["text", ["w", "x", "y", "z"]] })
  const by = (value: string, runs: number) => ({ runs, start: "text", settings: { duration: value } })
  const EXPECTED = [by("5", 1), by("10", 2), by("15", 1)]

  it("mapped on the node, or wired", () => {
    const mapped = video({ duration: 5, fieldMappings: { duration: { sourceNodeId: "L", sourceHandle: "D" } } })
    expect(groupsOf([seconds, mapped], [wire("L.W", `${RUN}.prompt`)])).toEqual(EXPECTED)
    expect(groupsOf([seconds, mapped], [wire("L.W", `${RUN}.prompt`), wire("L.D", `${RUN}.field-duration`)])).toEqual(EXPECTED)
  })

  it("through a Teleport", () => {
    const pair = [node("send", "teleport-send", { channel: "a" }), node("receive", "teleport-receive", { channel: "a" })]
    const mapped = video({ duration: 5, fieldMappings: { duration: { sourceNodeId: "receive", sourceHandle: "out" } } })
    const wires = [wire("L.D", "send.in"), wire("send.out", "receive.in"), wire("receive.out", `${RUN}.field-duration`), wire("L.W", `${RUN}.prompt`)]
    expect(groupsOf([seconds, ...pair, mapped], wires)).toEqual(EXPECTED)
  })

  it("the runs past the most groups say which values they may have", () => {
    const many = Array.from({ length: 40 }, (_, i) => String(i + 1))
    const mapped = video({ duration: 5, fieldMappings: { duration: { sourceNodeId: "L", sourceHandle: "D" } } })
    const groups = counterOf([table("L", { D: ["text", many], W: ["text", many] }), mapped], [wire("L.W", `${RUN}.prompt`)]).groups(RUN)
    expect(groups).toHaveLength(33)
    expect(groups.at(-1)).toMatchObject({ runs: 8, rest: { settings: { duration: many } } })
    expect(sum(groups)).toBe(40)
  })
})

describe("runs that cannot be told apart", () => {
  it("of a list that nothing measures cost no more than one of the groups", () => {
    const wires = [wire("words.items", `${RUN}.prompt`), wire("L.P", `${RUN}.startFrame`), wire("L.W", `${RUN}.negative`)]
    const counter = counterOf([node("words", "llm-chat"), HOLED, video()], wires, ["words", RUN])
    const groups = counter.groups(RUN)
    expect(sum(groups)).toBe(counter.nodeRuns(RUN)!.count)
    expect(groups.at(-1)!.rest).toBeDefined()
    expect(groups.at(-1)!.start).toBe("text")
  })

  it("`alike` tells apart the runs another price reads more of", () => {
    const counter = counterOf([THREE_PROMPTS, video()], [PROMPTS])
    expect(counter.groups(RUN)).toHaveLength(1)
    expect(counter.groups(RUN, (row) => String(row === 1)).map(({ runs }) => runs)).toEqual([2, 1])
  })
})

describe("a node chosen in the panel for a frame", () => {
  const photo = upload("photo", A)
  it("is the frame of every run, wired or not", () => {
    expect(groupsOf([photo, video({ selectedStartFrameNodeId: "photo" })], [])).toEqual([{ runs: 1, start: "frame" }])
    expect(groupsOf([photo, THREE_PROMPTS, video({ selectedEndFrameNodeId: "photo" })], [PROMPTS])).toEqual([{ runs: 3, start: "frame" }])
  })
  it("but not one that holds no picture, or is not on the canvas", () => {
    expect(groupsOf([upload("photo", ""), video({ selectedStartFrameNodeId: "photo" })], [])).toEqual([{ runs: 1, start: "text" }])
    expect(groupsOf([video({ selectedStartFrameNodeId: "gone" })], [])).toEqual([{ runs: 1, start: "text" }])
  })
})

describe("a node that is not a video, or does not run", () => {
  it("has no start, and its groups say which wires bring nothing", () => {
    const [group, ...more] = counterOf([HOLED, node(RUN, "generate-image")], [wire("L.P", `${RUN}.references`), wire("L.W", `${RUN}.prompt`)]).groups(RUN)
    expect(short(group!)).toEqual({ runs: 2, start: undefined })
    expect(more.map(short)).toEqual([{ runs: 1, start: undefined, empty: ["L"] }])
  })
  it("has no groups when it is not on the canvas", () => {
    expect(counterOf([video()], []).groups("gone")).toEqual([])
    expect(counterOf([video()], []).dearestStart("gone")).toBeUndefined()
  })
})

describe("the work stays near the size of the canvas", () => {
  const long = (count: number, value: (row: number) => string) => Array.from({ length: count }, (_, row) => value(row))

  it("every row that is written is read: the one blank cell of 1,500 rows is a run of its own", () => {
    const L = table("L", { P: ["image-url", long(1500, (row) => (row === 1199 ? "" : A))], W: ["text", long(1500, String)] })
    const groups = counterOf([L, video()], [wire("L.P", `${RUN}.startFrame`), wire("L.W", `${RUN}.prompt`)]).groups(RUN)
    expect(groups.map(short)).toEqual([{ runs: 1499, start: "frame" }, { runs: 1, start: "text", empty: ["L"] }])
    expect(groups[1]!.row).toBe(1199)
  })

  it("2,000 rows with a blank pattern each make 33 groups at most", () => {
    const inputs = ["startFrame", "endFrame", ...Array.from({ length: 9 }, () => "imageReferences")]
    // Row by row the binary digits of its number say which cells are blank: every pattern is another.
    const columns = Object.fromEntries([...inputs.map((_, i) => [`P${i}`, ["image-url", long(2000, (row) => ((row >> i) & 1 ? "" : address(`${row}-${i}`)))]] as const), ["W", ["text", long(2000, String)]] as const])
    const wires = [...inputs.map((input, i) => ({ ...wire(`L.P${i}`, `${RUN}.${input}`), id: `p${i}` })), wire("L.W", `${RUN}.prompt`)]
    const started = performance.now()
    const groups = counterOf([table("L", columns), video()], wires).groups(RUN)
    expect(performance.now() - started).toBeLessThan(scaledTimeout(1000))
    expect(groups).toHaveLength(33)
    expect(groups.at(-1)!.start).toBe("text")
    expect(sum(groups)).toBe(2000)
  })

  it("runs that are counted and never written, hundreds of millions of them, take no longer", () => {
    const splits = [1, 2, 3, 4].map((i) => node(`split ${i}`, "split-into-layers", { maxLayers: 99 }))
    const wires = [
      wire("two.P", "split 1.image"),
      ...[1, 2, 3].map((i) => wire(`split ${i}.layers`, `split ${i + 1}.image`)),
      wire("split 4.layers", `${RUN}.startFrame`),
      wire("three.P", `${RUN}.imageReferences`),
    ]
    const nodes = [pictures("two", A, B), pictures("three", A, "", C), ...splits, video()]
    const started = performance.now()
    const groups = counterOf(nodes, wires, nodes.map(({ id }) => id)).groups(RUN)
    expect(performance.now() - started).toBeLessThan(scaledTimeout(1000))
    expect(sum(groups)).toBe(2 * 99 ** 4)
    expect(groups.length).toBeLessThanOrEqual(33)
  })

  it("ends on wires that come back on themselves", () => {
    const nodes = [node("a", "modify-image"), node("b", "modify-image"), text("t", "{list}"), words("list", "x"), video()]
    const wires = [wire("a", "b.image", "each"), wire("b", "a.image", "each"), wire("t", "list.W_in"), wire("list.W", "t.variables"), wire("b", `${RUN}.startFrame`, "each"), wire("t", `${RUN}.prompt`)]
    for (const runs of [[RUN], nodes.map(({ id }) => id)]) {
      const counter = counterOf(nodes, wires, runs)
      expect(sum(counter.groups(RUN))).toBe(counter.nodeRuns(RUN)!.count)
    }
  })
})
