/**
 * What a price reads of a graph for each run or for each node is read once where
 * it is the same for all of them: a workflow may hold thousands of nodes, a List
 * thousands of rows. Counted in looks at the wires and the nodes.
 */
import { describe, expect, it } from "vitest"
import { promptMentionsByRow, walksOfOneEstimate, withSettingsWired, type FanOutGraphEdge } from "@nodaro/render-rules"

interface GraphNode { readonly id: string; readonly type: string; readonly data: Record<string, unknown> }

const times = <T>(count: number, item: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => item(i))
const wire = (source: string, target: string, targetHandle: string, sourceHandle = "text"): FanOutGraphEdge => ({ source, sourceHandle, target, targetHandle })

/** The wires, and how often the source of one was looked at. */
function watched(wires: readonly FanOutGraphEdge[]) {
  const looks = { count: 0 }
  const seen = wires.map((drawn) => Object.defineProperty({ ...drawn }, "source", { enumerable: true, get: () => (looks.count++, drawn.source) }) as FanOutGraphEdge)
  return { looks, wires: seen }
}

describe("what the prompts of a video's runs mention", () => {
  const TEXTS = 300
  const video: GraphNode = { id: "v", type: "generate-video", data: { prompt: "a fox" } }
  const list: GraphNode = { id: "l", type: "list", data: { columns: [{ handleId: "p", name: "Prompt", type: "text" }], rows: [["a fox"], ["a hare"]] } }
  const nodes = [video, list, ...times(TEXTS, (i): GraphNode => ({ id: `t${i}`, type: "text-prompt", data: { text: "a street" } }))]
  const drawn = [wire("l", "v", "prompt", "p"), ...times(TEXTS, (i) => wire(`t${i}`, i === 0 ? "v" : `t${i - 1}`, i === 0 ? "prompt" : "in"))]
  const mentionsOn = (say: (row: number) => string, walks = walksOfOneEstimate()) => {
    const { looks, wires } = watched(drawn)
    const on = promptMentionsByRow(video, nodes, wires, (asked, row) => (asked === wires[0] ? say(row) : undefined), walks)
    return { on, looks }
  }

  it("is read once for all rows that mention the same", () => {
    const { on, looks } = mentionsOn((row) => (row === 700 ? "@kira:1:smile waves" : `take ${row}`))
    const first = on(0)
    on(1)
    const once = looks.count
    for (let row = 2; row < 700; row++) expect(on(row)).toEqual(first)
    expect(looks.count).toBe(once)
    expect(on(700)?.join("\n")).toContain("@kira:1:smile")
    expect(first?.join("\n")).not.toContain("@kira")
  })

  it("is not known past what one estimate walks, all its videos together", () => {
    const walks = { left: 20 * TEXTS }
    const read = (name: string) => {
      const { on, looks } = mentionsOn((row) => `@${name}:${row + 1}:smile`, walks)
      const known = times(1_000, on).filter((mentions) => mentions !== undefined).length
      return { known, looks: looks.count }
    }
    const [first, second] = [read("kira"), read("maya")]
    expect(first.known).toBeGreaterThan(0)
    expect(first.known).toBeLessThan(20)
    expect(second.known).toBe(0)
    // What it takes to know how much there is to walk, and no walk for a row.
    expect(second.looks).toBeLessThan(10 * TEXTS)
  })
})

describe("the settings wired to many nodes behind a chain of Teleports", () => {
  const PAIRS = 400
  const nodes: GraphNode[] = [
    { id: "length", type: "duration", data: { seconds: 10 } },
    ...times(2 * PAIRS, (i) => ({ id: `p${i}`, type: i % 2 ? "teleport-receive" : "teleport-send", data: {} })),
    ...times(PAIRS, (i) => ({ id: `v${i}`, type: "generate-video", data: { duration: "5" } })),
  ]
  const looksFor = (closes: string) => {
    const { looks, wires } = watched([
      wire(closes, "p0", "in"),
      ...times(2 * PAIRS - 1, (i) => wire(`p${i}`, `p${i + 1}`, "in")),
      ...times(PAIRS, (i) => wire(`p${2 * PAIRS - 1}`, `v${i}`, "field-duration")),
    ])
    const read = nodes.filter(({ type }) => type === "generate-video").map((video) => withSettingsWired(video, nodes, wires).data.duration)
    return { read, looks: looks.count }
  }

  it("are found by one walk of the chain", () => {
    const { read, looks } = looksFor("length")
    expect(new Set(read)).toEqual(new Set(["10"]))
    expect(looks).toBeLessThan(20 * PAIRS)
  })

  it("and a ring of them ends, with nothing behind it", () => {
    const { read, looks } = looksFor(`p${2 * PAIRS - 1}`)
    expect(new Set(read)).toEqual(new Set(["5"]))
    expect(looks).toBeLessThan(20 * PAIRS)
  })
})
