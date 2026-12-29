/**
 * What counting the runs of a graph costs (`serverRunsOf`): people store graphs
 * of thousands of nodes, and an estimate is asked for at every change of one.
 * Counted in looks at the ends of a wire, which every walk over a graph takes:
 * a graph twice as large takes twice as many, whatever its shape, and one that
 * comes back on itself ends.
 */
import { describe, expect, it } from "vitest"

import type { StartGraphNode, StartGraphWire } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { serverRunsOf } from "../video-run-start.js"

type Data = Record<string, unknown>
interface Shape {
  readonly nodes: readonly StartGraphNode[]
  readonly wires: readonly StartGraphWire[]
  /** Some of its nodes, with the runs of each. */
  readonly runs: Readonly<Record<string, number>>
}
const EACH: Data = { outputMode: "each" }
const node = (id: string, type: string, data: Data = {}, parentId?: string): StartGraphNode => ({ id, type, data, ...(parentId && { parentId }) })
const wire = (source: string, target: string, targetHandle: string, data?: Data, sourceHandle: string | null = null): StartGraphWire =>
  ({ id: `${source}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle, ...(data && { data }) })
const LIST = node("list", "list", { columns: [{ handleId: "c1", type: "text" }], rows: [["a"], ["b"], ["c"]] })
const times = <T>(count: number, item: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => item(i))

/** Steps one after another, each on every result of the one before it. */
const chain = (count: number, ring: boolean): Shape => ({
  nodes: [LIST, ...times(count, (i) => node(`n${i}`, "modify-image"))],
  wires: [wire("list", "n0", "prompt", undefined, "c1"), ...times(count - 1, (i) => wire(`n${i}`, `n${i + 1}`, "image", EACH)), ...(ring ? [wire(`n${count - 1}`, "n0", "references", EACH)] : [])],
  runs: { n0: 3, [`n${count - 1}`]: 3 },
})

const SHAPES: Readonly<Record<string, (count: number) => Shape>> = {
  "a chain": (count) => chain(count, false),
  "a ring": (count) => chain(count, true),
  "steps side by side, all into one node and out of it again": (count) => ({
    nodes: [LIST, ...times(count, (i) => node(`a${i}`, "modify-image")), node("hub", "combine-text"), node("all", "image-collage"), ...times(count, (i) => node(`b${i}`, "modify-image"))],
    wires: [
      ...times(count, (i) => wire("list", `a${i}`, "prompt", undefined, "c1")),
      ...times(count, (i) => wire(`a${i}`, "hub", "in", EACH)),
      ...times(count, (i) => wire(`a${i}`, "all", "in", { outputMode: "all" })),
      ...times(count, (i) => wire("hub", `b${i}`, "prompt", EACH)),
      // And a ring through all of it.
      wire("b0", "a0", "image", EACH),
    ],
    runs: { a1: 3, hub: 3, all: 1, [`b${count - 1}`]: 3 },
  }),
  "Lists that fill one another": (count) => ({
    nodes: [LIST, ...times(count, (i) => node(`l${i}`, "list", { columns: [{ handleId: "c1", type: "text" }], rows: [[""]] })), ...times(count, (i) => node(`n${i}`, "modify-image"))],
    wires: [...times(count, (i) => wire(i ? `l${i - 1}` : "list", `l${i}`, "c1_in", undefined, "c1")), ...times(count, (i) => wire(`l${i}`, `n${i}`, "prompt", undefined, "c1"))],
    runs: { n0: 3, [`n${count - 1}`]: 3 },
  }),
  "a Group of steps, read by many": (count) => ({
    nodes: [LIST, node("group", "group"), ...times(count, (i) => node(`a${i}`, "modify-image", {}, "group")), ...times(count, (i) => node(`b${i}`, "modify-image"))],
    wires: [...times(count, (i) => wire("list", `a${i}`, "prompt", undefined, "c1")), ...times(count, (i) => wire("group", `b${i}`, "image", { outputMode: "all" }, "out-image"))],
    runs: { a0: 3, [`b${count - 1}`]: 1 },
  }),
  "Teleport pairs one after another": (count) => ({
    nodes: [LIST, ...times(count, (i) => [node(`s${i}`, "teleport-send"), node(`r${i}`, "teleport-receive"), node(`n${i}`, "modify-image")]).flat()],
    wires: times(count, (i) => [
      wire(i ? `r${i - 1}` : "list", `s${i}`, "in", undefined, i ? "out" : "c1"), wire(`s${i}`, `r${i}`, "in", undefined, "out"), wire(`r${i}`, `n${i}`, "prompt", undefined, "out"),
    ]).flat(),
    runs: { n0: 3, [`n${count - 1}`]: 3 },
  }),
  "settings wired into every step": (count) => ({
    nodes: [LIST, node("ratio", "aspect-ratio", { aspectRatio: "9:16" }), ...times(count, (i) => node(`n${i}`, "generate-image"))],
    wires: [...times(count, (i) => wire("list", `n${i}`, "prompt", undefined, "c1")), ...times(count, (i) => wire("ratio", `n${i}`, "settings"))],
    runs: { n0: 3, [`n${count - 1}`]: 3 },
  }),
  "list steps one after another, each into a step": (count) => ({
    nodes: [LIST, ...times(count, (i) => node(`l${i}`, i % 2 ? "merge-lists" : "filter-list")), ...times(count, (i) => node(`n${i}`, "modify-image"))],
    wires: [...times(count, (i) => wire(i ? `l${i - 1}` : "list", `l${i}`, "in", undefined, i ? null : "c1")), ...times(count, (i) => wire(`l${i}`, `n${i}`, "prompt"))],
    // A filter takes in a List's first cell.
    runs: { n0: 1, [`n${count - 1}`]: 1 },
  }),
}

/** Counts every node of a graph and what every wire hands on, and says how often it looked at the end of a wire. `asked`: how often each node is asked for. */
function counted({ nodes, wires, runs }: Shape, asked = 1): number {
  let looks = 0
  const watched = wires.map((drawn) => Object.defineProperties({ ...drawn }, {
    source: { enumerable: true, get: () => (looks++, drawn.source) },
    target: { enumerable: true, get: () => (looks++, drawn.target) },
  }) as StartGraphWire)
  const { nodeRuns, itemsOnWire } = serverRunsOf(nodes, watched, new Set(nodes.map(({ id }) => id)))
  const found = Object.fromEntries(nodes.map(({ id }) => [id, nodeRuns(id)!.count]))
  for (let again = 1; again < asked; again++) for (const { id } of nodes) expect(nodeRuns(id)!.count).toBe(found[id])
  for (const drawn of watched) expect(itemsOnWire(drawn)).toBeGreaterThan(0)
  expect(found).toMatchObject(runs)
  return looks
}

describe("the runs of a graph are counted in time that grows with it", () => {
  it.each(Object.entries(SHAPES))("%s", (_, shape) => {
    expect(counted(shape(1000))).toBeLessThan(2.2 * counted(shape(500)))
  }, scaledTimeout(20_000))

  it.each(Object.entries(SHAPES))("%s, asked for again", (_, shape) => {
    const small = shape(20)
    expect(counted(small, 10)).toBe(counted(small))
  })

  it.each(Object.entries(SHAPES))("%s, of thousands of nodes", (_, shape) => {
    expect(counted(shape(5000))).toBeGreaterThan(0)
  }, scaledTimeout(10_000))
})
