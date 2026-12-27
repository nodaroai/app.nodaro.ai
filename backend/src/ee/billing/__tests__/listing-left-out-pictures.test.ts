// @test-units-by-name it names no node unit
/** Which pictures an app's user can leave out, and the most a run costs that is not given all of them. */
import { describe, expect, it } from "vitest"

import type { EstimateEdge } from "../credits.js"
import { leftOutPictures, leftOutPlan, mostOverPictures, type FurtherItemPrice, type ListedRun, type PictureGraph } from "../listing-left-out-pictures.js"

const wire = (source: string, target: string, targetHandle = "startFrame"): EstimateEdge => ({ source, target, targetHandle })

interface Drawn {
  readonly inputs: readonly string[]
  /** The inputs any one of which fills a source that is no input itself (a Collect). */
  readonly behind?: Record<string, readonly string[]>
  /** The pictures the graph holds. */
  readonly own?: readonly string[]
  /** They run their videos once per item. */
  readonly lists?: readonly string[]
  /** Those of them that may be blank in a row, as {@link PictureGraph.blankIn} says it. */
  readonly blankIn?: Record<string, ReadonlyArray<string | number>>
  /** Nodes that make no video. */
  readonly steps?: readonly string[]
}

/** A graph whose every wire brings its source's picture where it lands: a frame, or a reference on `imageReferences`. */
function drawn(edges: readonly EstimateEdge[], { inputs, behind = {}, own = [], lists = [], blankIn = {}, steps = [] }: Drawn): PictureGraph {
  return {
    edges,
    videos: new Set(edges.flatMap((e) => (steps.includes(e.target) ? [] : [e.target]))),
    inputs: new Set(inputs),
    startOf: (videoId, wires, isGiven) => {
      const brought = wires.filter((e) => e.target === videoId && (own.includes(e.source!) || (behind[e.source!] ?? [e.source!]).some(isGiven)))
      if (brought.some((e) => e.targetHandle !== "imageReferences")) return "frame"
      return brought.length > 0 ? "images" : "text"
    },
    sourcesOf: (e) => [e.source!, ...(behind[e.source!] ?? [])],
    runsPerItem: (e) => lists.includes(e.source!),
    blankIn: (e) => blankIn[e.source!] ?? [],
    writtenLists: new Set(lists.filter((id) => inputs.includes(id))),
    reachedFrom: (ids) => {
      const reached = new Set(ids)
      for (const id of reached) for (const e of edges) if (e.source === id) reached.add(e.target)
      return reached
    },
  }
}

/** The runs without some pictures, each as the "source>video" of the wires that went. */
function runsWithout(edges: readonly EstimateEdge[], of: Drawn) {
  const groups = leftOutPictures(drawn(edges, of))
  return groups.map((runs) => runs.map((gone) => [...gone].map((e) => `${e.source}>${e.target}`).sort()).sort((a, b) => a.length - b.length || a.join().localeCompare(b.join())))
}

describe("leftOutPictures: the runs that leave some of the user's pictures out", () => {
  it("one picture: the run without it", () => {
    expect(runsWithout([wire("a", "v")], { inputs: ["a"] })).toEqual([[["a>v"]]])
  })

  it("none, when nobody is asked for a picture, or the video has the creator's own on the same wire", () => {
    expect(runsWithout([wire("a", "v")], { inputs: [], own: ["a"] })).toEqual([])
    expect(runsWithout([wire("c", "v")], { inputs: ["a"], behind: { c: ["a"] }, own: ["c"] })).toEqual([])
  })

  it("videos that share no picture are asked one by one, and those that do together", () => {
    const edges = [wire("a", "v"), wire("b", "w"), wire("b", "x")]
    expect(runsWithout(edges, { inputs: ["a", "b"] })).toEqual([[["a>v"]], [["b>w", "b>x"]]])
  })

  it("a video joins two groups that shared nothing before it", () => {
    const edges = [wire("a", "v"), wire("b", "w"), wire("a", "x"), wire("b", "x", "imageReferences")]
    expect(runsWithout(edges, { inputs: ["a", "b"] })).toEqual([[["a>v", "a>x"], ["b>w", "b>x"], ["a>v", "a>x", "b>w", "b>x"]]])
  })

  it("runs that leave a video with the same start are one: a start frame, an end frame and two references", () => {
    const edges = [wire("a", "v"), wire("b", "v", "endFrame"), wire("c", "v", "imageReferences"), wire("d", "v", "imageReferences")]
    // Without both frames it starts from a reference, without all four from text.
    expect(runsWithout(edges, { inputs: ["a", "b", "c", "d"] })).toEqual([[["a>v", "b>v"], ["a>v", "b>v", "c>v", "d>v"]]])
  })

  it("a list that runs the video is a run of its own, though the video starts from the same", () => {
    expect(runsWithout([wire("a", "v"), wire("l", "v")], { inputs: ["a", "l"], lists: ["l"] })).toEqual([[["l>v"], ["a>v", "l>v"]]])
  })

  it("a wire several inputs can fill goes once all of them are left out", () => {
    const edges = [wire("c", "v"), wire("a", "v", "endFrame")]
    expect(runsWithout(edges, { inputs: ["a", "b"], behind: { c: ["a", "b"] } })).toEqual([[["a>v", "c>v"]]])
  })

  it("past four pictures a video is asked by itself, and one with more of its own by all, by each alone out and by each alone given", () => {
    const four = ["a", "b", "c", "d"]
    const shared = four.flatMap((id) => [wire(id, `v${id}`), wire("who", `v${id}`, "imageReferences")])
    expect(runsWithout(shared, { inputs: [...four, "who"] })).toEqual(four.map((id) => [[`${id}>v${id}`], [`${id}>v${id}`, `who>v${id}`]]))

    const one = [wire("a", "v"), wire("b", "v", "endFrame"), wire("c", "v", "imageReferences"), wire("d", "v", "imageReferences"), wire("l", "v", "imageReferences")]
    expect(runsWithout(one, { inputs: ["a", "b", "c", "d", "l"], lists: ["l"] })).toEqual([[
      ["l>v"], ["a>v", "b>v", "c>v", "d>v"], ["a>v", "b>v", "d>v", "l>v"], ["a>v", "b>v", "c>v", "d>v", "l>v"],
    ]])
  })
})

describe("leftOutPlan: what the runs priced one at a time are priced on", () => {
  /** Of each group its nodes, and the Lists read again. */
  const pricedOn = (edges: readonly EstimateEdge[], of: Drawn) =>
    leftOutPlan(drawn(edges, of), 10)?.together?.map(({ reaches, lists }) => [[...reaches].sort(), [...lists].sort()])

  it("the videos that lose a picture and what reads them, with the Lists that run one of those", () => {
    const edges = [wire("l", "v"), wire("m", "w"), wire("v", "film", "in"), wire("n", "words", "in")]
    const of = { inputs: ["l", "m"], lists: ["l", "m", "n"], steps: ["film", "words"] }
    expect(pricedOn(edges, of)).toEqual([[["film", "v"], ["l"]], [["w"], ["m"]]])
    // A step that both videos feed runs with either List.
    expect(pricedOn([...edges, wire("w", "film", "in")], of)).toEqual([[["film", "v"], ["l", "m"]], [["film", "w"], ["l", "m"]]])
  })

  it("none, when every video has pictures of its own and no List runs it", () => {
    expect(pricedOn([wire("a", "v"), wire("b", "w")], { inputs: ["a", "b"] })).toEqual([])
    expect(pricedOn([wire("a", "v")], { inputs: [], own: ["a"] })).toBeUndefined()
  })
})

describe("leftOutPlan: the rows of a video that may start from something dearer than the rest", () => {
  /** How many of them from references, and from text, with so many items in each of the user's Lists. */
  const byRow = (edges: readonly EstimateEdge[], of: Drawn, items: Record<string, number> = {}) => {
    const { images, text } = leftOutPlan(drawn(edges, of), 10)!.byRow
    return [images, text].map((rows) => rows.get("v")?.((listId) => items[listId] ?? 0))
  }
  const [frame, reference, words] = [wire("l", "v"), wire("m", "v", "imageReferences"), wire("w", "v", "prompt")]

  it("two lists of theirs that may be blank in a row share as many as the shorter has", () => {
    const of = { inputs: ["l", "m"], lists: ["l", "m"], blankIn: { l: ["l"], m: ["m"] } }
    expect(byRow([frame, reference], of, { l: 5, m: 3 })).toEqual([3, undefined])
    // On two inputs for a frame each row starts from one, and a List of one column has no blank row.
    expect(byRow([frame, wire("m", "v", "endFrame")], of, { l: 5, m: 3 })).toEqual([undefined, undefined])
    expect(byRow([frame, reference], { ...of, blankIn: { l: ["l"] } }, { l: 5, m: 3 })).toEqual([undefined, undefined])
  })

  it("beside a list of the creator's with blank rows: from its picture there, or from text beside its words", () => {
    const of = { inputs: ["l"], lists: ["l", "m", "w"], blankIn: { l: ["l"], m: [4], w: [2] } }
    expect(byRow([frame, reference], { ...of, own: ["m"] }, { l: 5 })).toEqual([4, undefined])
    expect(byRow([frame, words], of, { l: 5 })).toEqual([undefined, 2])
    // Every picture of theirs makes a row beside words, one that can be blank in none too.
    expect(byRow([{ ...frame, targetHandle: "imageReferences" }, words], { ...of, blankIn: { w: [2] } }, { l: 5 })).toEqual([2, undefined])
  })

  it("none where a picture of the creator's is a frame in every run", () => {
    const of = { inputs: ["l", "m"], own: ["o"], lists: ["l", "m"], blankIn: { l: ["l"], m: ["m"] } }
    expect(byRow([frame, reference, wire("o", "v")], of, { l: 5, m: 3 })).toEqual([undefined, undefined])
  })
})

describe("mostOverPictures: the most a run costs, whichever of its pictures it has", () => {
  const run = (preview: number, final = 0, previewPerMinute = 0, finalPerMinute = 0, items: ReadonlyArray<readonly [listId: string, step: number, credits: number, part?: "preview" | "final"]> = []): ListedRun => ({
    listing: { preview, final, previewPerMinute, finalPerMinute },
    items: items.map(([listId, step, credits, part = "preview"]): FurtherItemPrice => ({ listId, step, part, credits })),
  })
  const parts = (preview: number, final = 0, previewPerMinute = 0, finalPerMinute = 0) => ({ preview, final, previewPerMinute, finalPerMinute })
  /** The most over groups whose runs are priced on every node of the graph. */
  const most = (given: ListedRun, groups: ReadonlyArray<readonly ListedRun[]>) => mostOverPictures(given, groups.map((runs) => ({ given: given.listing, runs })))

  it("is the run that has them all, when no other costs more", () => {
    expect(most(run(100, 40, 2, 1), [])).toEqual(parts(100, 40, 2, 1))
    expect(most(run(100, 40), [[run(90, 30)], []])).toEqual(parts(100, 40))
  })

  it("adds the dearest run of each group, and never two of one group", () => {
    expect(most(run(100), [[run(130), run(170)], [run(150)]])).toEqual(parts(220))
  })

  it("counts every part on its own", () => {
    expect(most(run(100, 40, 2, 1), [[run(90, 70, 5, 0)]])).toEqual(parts(100, 70, 5, 1))
  })

  it("adds what a run costs over the same nodes of the run that has them all, and the whole price of its further items", () => {
    const given = run(300, 40, 0, 0, [["rows", 0, 100]])
    const group = { given: parts(60, 10), runs: [run(130, 10, 0, 0, [["rows", 0, 170]])] }
    expect(mostOverPictures(given, [group])).toEqual({ ...parts(370, 40), previewPerItem: 170 })
  })

  it("adds up a List's price per further item over the groups, at the same count of it, and lists the largest", () => {
    const given = run(300, 0, 0, 0, [["rows", 0, 100], ["other", 0, 120], ["rows", 0, 7, "final"]])
    const leftOut = [[run(300, 0, 0, 0, [["rows", 0, 200], ["other", 0, 120]])], [run(300, 0, 0, 0, [["rows", 0, 130], ["rows", 0, 9, "final"]])]]
    expect(most(given, leftOut)).toEqual({ ...parts(300), previewPerItem: 230, finalPerItem: 9 })
  })

  it("a run that reads a List at its saved count alone adds the same past the list beside it", () => {
    const given = run(100, 0, 0, 0, [["rows", 0, 0], ["rows", 1, 60]])
    expect(most(given, [[run(100, 0, 0, 0, [["rows", 0, 130]])]])).toEqual({ ...parts(100), previewPerItem: 130 })
    expect(most(run(100, 0, 0, 0, [["rows", 0, 60]]), [[run(100, 0, 0, 0, [["rows", 0, 0], ["rows", 1, 130]])]])).toEqual({ ...parts(100), previewPerItem: 130 })
  })
})
