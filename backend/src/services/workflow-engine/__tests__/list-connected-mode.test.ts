/**
 * Tests for list nodes in "connected mode" — when a list has no manual rows
 * but is fed by an upstream connection (e.g. text-prompt). The list's UI
 * shows the connected items, so downstream list-processing nodes
 * (filter-list, deduplicate, merge-lists, sort-list, json-process, extract-field)
 * must see the same items.
 */

import { describe, it, expect } from "vitest"
import {
  executeFilterList,
  executeDeduplicateList,
  executeMergeLists,
  executeSortList,
  executeJsonProcess,
  executeExtractField,
} from "../inline-executor.js"
import { getListFanOutForNode, resolveNodeInputs } from "../input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../output-extractor.js"
import type { SimpleNode, SimpleEdge, NodeExecutionState } from "../types.js"

function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id, type, data, position: { x: 0, y: 0 } } as SimpleNode
}

function edge(id: string, source: string, target: string, sourceHandle = "out", targetHandle = "in"): SimpleEdge {
  return { id, source, target, sourceHandle, targetHandle } as SimpleEdge
}

/** Build nodeStates the way the orchestrator does for source nodes. */
function bootStates(nodes: SimpleNode[]): Record<string, NodeExecutionState> {
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    const output = extractSourceNodeOutput(n)
    if (output) states[n.id] = { status: "completed", output }
  }
  return states
}

const JSON_TEXT = '[{"name":"a"},{"name":"b"}]'

const listConnected = () =>
  node("l", "list", {
    columns: [{ id: "c1", name: "Col", handleId: "col1", type: "text" }],
    rows: [],
  })

const textPrompt = () => node("tp", "text-prompt", { text: JSON_TEXT })

describe("list node in connected mode — downstream list processors", () => {
  it("filter-list sees items when upstream is text-prompt → list", () => {
    const nodes = [textPrompt(), listConnected(), node("f", "filter-list", { conditions: [], conditionLogic: "AND" })]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "f", "list", "in")]
    const result = executeFilterList(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(['{"name":"a"}', '{"name":"b"}'])
  })

  it("deduplicate sees items when upstream is text-prompt → list", () => {
    const nodes = [textPrompt(), listConnected(), node("d", "deduplicate", {})]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "d", "list", "in")]
    const result = executeDeduplicateList(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(['{"name":"a"}', '{"name":"b"}'])
  })

  it("sort-list sees items when upstream is text-prompt → list", () => {
    const nodes = [textPrompt(), listConnected(), node("s", "sort-list", { field: "name", direction: "desc" })]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "s", "list", "in")]
    const result = executeSortList(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(['{"name":"b"}', '{"name":"a"}'])
  })

  it("merge-lists (concat) sees items from a list in connected mode", () => {
    const nodes = [textPrompt(), listConnected(), node("m", "merge-lists", { mode: "concat" })]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "m", "list", "in")]
    const result = executeMergeLists(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(['{"name":"a"}', '{"name":"b"}'])
  })

  it("json-process sees JSON when upstream is text-prompt → list", () => {
    const nodes = [textPrompt(), listConnected(), node("j", "json-process", { mode: "advanced", expression: ".[] | .name" })]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "j", "list", "in")]
    const result = executeJsonProcess(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(["a", "b"])
  })

  it("extract-field reads items when upstream is text-prompt → list", () => {
    const nodes = [textPrompt(), listConnected(), node("e", "extract-field", { field: "name", outputType: "list" })]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "e", "list", "in")]
    const result = executeExtractField(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(["a", "b"])
  })

  it("preserves manual rows when list has rows AND a connected upstream (manual wins, matches UI)", () => {
    // Note: this mirrors the frontend list-node UI which renders connectedItems
    // when an incoming edge exists. We keep simple semantics server-side:
    // if rows are populated, use them; only fall through to the connection
    // when rows are empty. That's enough to fix the reported bug without
    // changing existing behavior for mixed lists.
    const list = node("l", "list", {
      columns: [{ id: "c1", name: "Col", handleId: "col1", type: "text" }],
      rows: [["manual"]],
    })
    const nodes = [textPrompt(), list, node("f", "filter-list", { conditions: [], conditionLogic: "AND" })]
    const edges = [edge("e1", "tp", "l", "prompt", "in"), edge("e2", "l", "f", "list", "in")]
    const result = executeFilterList(nodes[2], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(["manual"])
  })

  it("chained lists in connected mode propagate through", () => {
    const list1 = node("l1", "list", {
      columns: [{ id: "c1", name: "Col", handleId: "col1", type: "text" }],
      rows: [],
    })
    const list2 = node("l2", "list", {
      columns: [{ id: "c1", name: "Col", handleId: "col1", type: "text" }],
      rows: [],
    })
    const nodes = [textPrompt(), list1, list2, node("f", "filter-list", { conditions: [], conditionLogic: "AND" })]
    const edges = [
      edge("e1", "tp", "l1", "prompt", "in"),
      edge("e2", "l1", "l2", "list", "in"),
      edge("e3", "l2", "f", "list", "in"),
    ]
    const result = executeFilterList(nodes[3], edges, nodes, bootStates(nodes))
    expect(result.listResults).toEqual(['{"name":"a"}', '{"name":"b"}'])
  })

  it("does not infinite-loop when a list cycles into itself (self-cycle guard)", () => {
    const list = listConnected()
    const nodes = [list, node("f", "filter-list", { conditions: [], conditionLogic: "AND" })]
    // Pathological: list.in ← list.list (won't happen in real UI but must not hang)
    const edges = [edge("cycle", "l", "l", "list", "in"), edge("e2", "l", "f", "list", "in")]
    const result = executeFilterList(nodes[1], edges, nodes, bootStates(nodes))
    // Returns empty — no items resolvable. Just must not hang.
    expect(result.listResults).toEqual([])
  })
})

describe("a List fed by a List that hands on exactly one item", () => {
  const PICTURE = "https://r2/picture.png"
  type Column = { id: string; name: string; handleId: string; type: string }
  const pictures: Column[] = [{ id: "c1", name: "Picture", handleId: "col1", type: "image-url" }]
  const words: Column[] = [{ id: "c1", name: "Words", handleId: "col1", type: "text" }]
  const list = (id: string, rows: string[][], columns = pictures) => node(id, "list", { columns, rows })
  /** `feed` → List a → List b → a node of `type`, on `handle`: the inputs its run reads, and the runs it makes. */
  const read = (type: string, handle: string, first: SimpleNode, { feed, pip = "out", column = "col1", into = pictures }: { feed?: SimpleNode; pip?: string; column?: string; into?: Column[] } = {}) => {
    const target = node("t", type)
    const nodes = [...(feed ? [feed] : []), first, list("b", [[""]], into), target]
    const edges = [
      ...(feed ? [edge("f", feed.id, "a", pip, "col1_in")] : []),
      edge("ab", "a", "b", column, "col1_in"),
      edge("bt", "b", "t", "col1", handle),
    ]
    const states = bootStates(nodes)
    if (feed && !states[feed.id]) states[feed.id] = { status: "completed", output: extractSavedNodeOutput(feed) }
    return { inputs: resolveNodeInputs(target, edges, states, nodes), runs: getListFanOutForNode(target, edges, states, nodes)?.items }
  }
  const upload = node("up", "upload-image", { url: PICTURE })

  it("hands on a picture that came by a wire, to every node that reads it", () => {
    const wired = list("a", [[""]])
    expect(read("generate-video", "startFrame", wired, { feed: upload }).inputs.startFrameUrl).toBe(PICTURE)
    expect(read("generate-image", "references", wired, { feed: upload }).inputs.referenceImageUrls).toEqual([PICTURE])
    expect(read("remove-background", "in", wired, { feed: upload }).inputs.imageUrl).toBe(PICTURE)
  })

  it("takes the wire's picture over one left in the cell under it", () => {
    expect(read("generate-video", "startFrame", list("a", [["https://r2/older.png"]]), { feed: upload }).inputs.startFrameUrl).toBe(PICTURE)
  })

  it("hands on the one picture whichever row or column it sits in", () => {
    expect(read("generate-video", "startFrame", list("a", [[""], [PICTURE]])).inputs.startFrameUrl).toBe(PICTURE)
    const both = [...words, { id: "c2", name: "Picture", handleId: "col2", type: "image-url" }]
    expect(read("generate-video", "startFrame", list("a", [["a fox", PICTURE]], both), { column: "col2" }).inputs.startFrameUrl).toBe(PICTURE)
  })

  it("hands on a written item whole, lines and all, in one run", () => {
    const writer = node("w", "llm-chat", { generatedText: "a fox\nin the snow" })
    const { inputs, runs } = read("generate-image", "prompt", list("a", [[""]], words), { feed: writer, pip: "items", into: words })
    expect(inputs.prompt).toBe("a fox\nin the snow")
    expect(runs).toBeUndefined()
  })

  // A row of a List is one item, as the editor reads it: only a plain text splits into the rows of a column.
  it("hands on a table's one typed cell whole, lines and all, in one run", () => {
    const { inputs, runs } = read("generate-image", "prompt", list("a", [["a fox\nan owl"]], words), { into: words })
    expect(inputs.prompt).toBe("a fox\nan owl")
    expect(runs).toBeUndefined()
  })
})
