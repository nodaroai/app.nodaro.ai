// @test-units-by-name names the units whose outputs list several items, or hold JSON
/**
 * A step after a step that ran once per item, for every node type there is: each
 * of its outputs, read by a wire set to Each, by a wire that fills a List's
 * column, and after one run of the node and after several. What the server
 * makes of the next step is asked of its own plan.
 */
import { describe, expect, it } from "vitest"

import { USE_CASE_NODE_TYPES, usecaseDescriptor, usecaseFanOutRefused, usecaseListsItsResult } from "@nodaro/render-rules"
import { isFanInNodeType } from "@nodaro/shared/nodes"

import { ALL_NODE_HANDLES } from "../../../lib/node-handles.js"
import { runsInALevel } from "../execution-graph.js"
import { ONE_RUN, typeOfRun } from "./one-run-outputs.js"
import { countedAndMade } from "./server-run-plan.js"

/** The node types this file says nothing of, and why. */
const LEFT_OUT: Readonly<Record<string, string>> = {
  scene: "it is made outside the workflow: a run makes nothing of it",
  "split-media": "its parts are counted by the length of the recording wired to it (run-counter.test.ts)",
  "teleport-receive": "it is the wire behind it",
  "teleport-send": "it is the wire behind it",
  "ugc-cards": "a UGC video's steps are counted by its own estimate",
}
const types = Object.keys(ALL_NODE_HANDLES).filter((type) => runsInALevel(type) && !isFanInNodeType(type) && !Object.hasOwn(LEFT_OUT, type))

/** The nodes with an output that lists what the run finds, so that nothing counts it before: a step on its Each wire is counted once at least. */
const FOUND_BY_THE_RUN = new Set(["episode-chapters", "extract-field", "generate-script", "instagram-scrape", "json-process", "llm-chat", "meta-ads-scrape", "shot-cuts", "site-capture", "split-text", "ugc-clips", "web-scrape"])

/** A List of `items` rows into one node, one of its outputs into a step on Each and into a List's column, and a step after that List. */
function after(type: string, data: Record<string, unknown>, pip: string | null, items: number) {
  const list = (id: string, rows: string[][], filledBy?: string) => ({ id, type: "list", data: { columns: [{ handleId: "c1", type: "text", ...(filledBy && { connectedSourceId: filledBy }) }], rows } })
  return {
    nodes: [
      list("items", Array.from({ length: items }, (_, i) => [`row ${i}`])),
      { id: "node", type, data },
      { id: "each", type: "combine-text", data: {} },
      list("column", [[""]], "node"),
      { id: "byRow", type: "text-to-speech", data: {} },
    ],
    wires: [
      { id: "1", source: "items", sourceHandle: "c1", target: "node", targetHandle: ALL_NODE_HANDLES[type]?.inputs[0] ?? "in" },
      { id: "2", source: "node", sourceHandle: pip, target: "each", targetHandle: "text", data: { outputMode: "each" } },
      { id: "3", source: "node", sourceHandle: pip, target: "column", targetHandle: "c1_in" },
      { id: "4", source: "column", sourceHandle: "c1", target: "byRow", targetHandle: "prompt" },
    ],
  }
}

describe("a step after any node is counted for the runs the server makes of it", () => {
  it("knows what one run of each node type leaves", () => {
    const known = new Set([...ONE_RUN.keys()].map(typeOfRun))
    // A node type that is new here: say in one-run-outputs.ts what its finished job leaves.
    expect(types.filter((type) => !known.has(type))).toEqual([])
    expect([...ONE_RUN].filter(([, { output }]) => Object.keys(output).length === 0).map(([key]) => key)).toEqual([])
  })

  it("knows how many items a run of each node whose result is a list makes", () => {
    const lists = [...USE_CASE_NODE_TYPES].filter(usecaseListsItsResult)
    expect(lists.length).toBeGreaterThan(0)
    // A type that is new here: its descriptor says `resultItems`.
    expect(lists.filter((type) => usecaseDescriptor(type).resultItems === undefined)).toEqual([])
  })

  it.each([1, 3])("after %i runs of the node", (items) => {
    const apart: string[] = []
    const open = new Set<string>()
    let checked = 0
    for (const [key, { output, data }] of ONE_RUN) {
      const type = typeOfRun(key)
      // Such a run is refused before it starts: its result is a list already.
      if (!types.includes(type) || (items > 1 && usecaseFanOutRefused({ type, data }))) continue
      for (const pip of [...ALL_NODE_HANDLES[type]!.outputs, null]) {
        for (const node of countedAndMade({ ...after(type, data, pip, items), made: {}, outputs: { node: output } })) {
          checked++
          if (node.open && node.id === "each") open.add(type)
          if (node.counted === node.made || (node.open && node.counted <= node.made)) continue
          apart.push(`${key}.${pip} -> ${node.id}: ${node.counted} counted${node.open ? " (open)" : ""}, ${node.made} made`)
        }
      }
    }
    expect(apart).toEqual([])
    if (items === 1) expect([...open].sort()).toEqual([...FOUND_BY_THE_RUN].sort())
    expect(checked).toBeGreaterThan(types.length * 3)
  })
})
