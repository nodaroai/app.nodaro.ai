/**
 * What a price reads of a graph for each run or for each node is read once where
 * it is the same for all of them: a workflow may hold thousands of nodes, a List
 * thousands of rows. Counted in looks at the wires and the nodes.
 */
import { describe, expect, it } from "vitest"
import { promptMentionsByRow, promptMentionsWithin, walksOfOneEstimate, wiredImageCount, withSettingsWired, type FanOutGraphEdge } from "@nodaro/render-rules"

interface GraphNode { readonly id: string; readonly type: string; readonly data: Record<string, unknown> }

const times = <T>(count: number, item: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => item(i))
const wire = (source: string, target: string, targetHandle: string, sourceHandle = "text"): FanOutGraphEdge => ({ source, sourceHandle, target, targetHandle })

/** The nodes, and how often one was asked which Group it stands in. */
function watchedNodes(nodes: readonly GraphNode[], groupOf: (node: GraphNode) => string | undefined) {
  const looks = { count: 0 }
  const seen = nodes.map((node) => Object.defineProperty({ ...node }, "parentId", { enumerable: true, get: () => (looks.count++, groupOf(node)) }))
  return { looks, nodes: seen }
}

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

describe("what is read for a prompt that Groups fill in", () => {
  const GROUPS = 2_000
  const groups = times(GROUPS, (i): GraphNode => ({ id: `g${i}`, type: "group", data: {} }))
  const story: GraphNode = { id: "story", type: "text-prompt", data: { text: "@kira:1:smile" } }
  const inAChain = times(GROUPS, (i) => wire(i === GROUPS - 1 ? "story" : `g${i + 1}`, `g${i}`, "in"))
  const filledIn: GraphNode = { id: "v", type: "generate-video", data: { fieldMappings: { prompt: { sourceNodeId: "g0" } } } }
  const canvases = {
    "Groups in a chain behind a node that no wire leads to": { video: filledIn, wires: inAChain, groupOf: () => undefined },
    "Groups that each stand in the one before": {
      video: { ...filledIn, data: {} },
      wires: [wire("g0", "v", "prompt")],
      groupOf: ({ id }: GraphNode) => (id === "story" ? `g${GROUPS - 1}` : id !== "g0" && id.startsWith("g") ? `g${Number(id.slice(1)) - 1}` : undefined),
    },
    "Groups in a ring": { video: filledIn, wires: [...inAChain, wire("g0", `g${GROUPS - 1}`, "in")], groupOf: () => undefined },
  }

  it.each(Object.entries(canvases))("%s: every step is counted, and each node is looked at once for its Group", (_name, { video, wires, groupOf }) => {
    const { looks, nodes } = watchedNodes([video, ...groups, story], groupOf)
    const walks = walksOfOneEstimate()
    const before = walks.left
    const read = () => promptMentionsWithin(video, nodes, wires, undefined, walks)
    expect(read()?.join("\n")).toContain("@kira:1:smile")
    const used = before - walks.left
    expect(used).toBeGreaterThanOrEqual(2 * GROUPS)
    expect(used).toBeLessThan(40 * GROUPS)
    read()
    expect(looks.count).toBe(nodes.length)
    // Half of what it takes: not known, and no more is read.
    const few = { left: Math.floor(used / 2) }
    expect(promptMentionsWithin(video, nodes, wires, undefined, few)).toBeUndefined()
    expect(few.left).toBeGreaterThan(-10)
  })

  it("counts the nodes of one name again for each spelling a text has of it", () => {
    const SAME = 500
    const texts = times(SAME, (i): GraphNode => ({ id: `t${i}`, type: "text-prompt", data: { label: "Story", text: "a street" } }))
    const video: GraphNode = { id: "v", type: "generate-video", data: { prompt: times(SAME, (i) => `{Story (${i + 2})}`).join(" ") } }
    const walks = { left: 20 * SAME }
    expect(promptMentionsWithin(video, [video, ...texts], texts.map(({ id }) => wire(id, "v", "look")), undefined, walks)).toBeUndefined()
    expect(walks.left).toBeGreaterThan(-3 * SAME)
  })
})

describe("the pictures of an image whose graph is too large to know what its prompt mentions", () => {
  const picture = (name: string) => ({ name, url: `https://x.test/${name}.png` })
  const kira: GraphNode = { id: "c", type: "character", data: { characterName: "Kira", sourceImageUrl: "https://x.test/kira.png", expressions: ["smile", "frown", "laugh"].map(picture) } }
  const place: GraphNode = { id: "p", type: "location", data: { locationName: "Yard", sourceImageUrl: "https://x.test/yard.png", weather: ["rain", "snow"].map(picture), referencePhotos: [] } }
  const count = (prompt: string, left: number) => {
    const image: GraphNode = { id: "i", type: "generate-image", data: { prompt } }
    return wiredImageCount(image, { nodes: [image, kira, place], edges: [wire("c", "i", "references", "characterRef"), wire("p", "i", "references", "locationRef")], itemsOnWire: () => 1, walks: { left } })
  }

  it("are counted as many as any prompt may have it send", () => {
    const every = "@kira:1:smile @kira:1:frown @kira:1:laugh @kira:1 @yard:1 @yard:1:weather/rain @yard:1:weather/snow"
    expect(count("a fox", 1_000)).toBeLessThan(count(every, 1_000))
    expect(count("a fox", 0)).toBeGreaterThanOrEqual(count(every, 1_000))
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
