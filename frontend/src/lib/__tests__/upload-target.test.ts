import { beforeEach, describe, expect, it } from "vitest"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowNode } from "@/types/nodes"
import { knownListCount, resetListKeys } from "@/lib/list-keys"
import { nodeListItem, nodeListItemUploadTarget, nodeTarget, nodeUploadTarget, writeNodeData, writeNodeListItem } from "@/lib/upload-target"

const node = (id: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type: "list", position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode

const dataOf = (id: string): Record<string, unknown> | undefined =>
  useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined

const rowsOf = (data: Record<string, unknown>): readonly unknown[] | undefined => data.rows as string[][] | undefined

function open(nodes: WorkflowNode[]): void {
  useWorkflowStore.setState({ nodes, isReadOnly: false })
}

describe("an upload's target", () => {
  beforeEach(() => {
    resetListKeys()
    useWorkflowStore.getState().clearWorkflow()
    open([node("node_1", { label: "A" }), node("node_2", { label: "B" })])
  })

  it("writes into the node the file was picked for, as it is when the upload lands", () => {
    const target = nodeTarget("node_1")
    useWorkflowStore.getState().updateNodeData("node_1", { label: "A2" })
    expect(writeNodeData(target, (data) => ({ url: `${String(data.label)}.png` }))).toBe(true)
    expect(dataOf("node_1")).toMatchObject({ label: "A2", url: "A2.png" })
    expect(dataOf("node_2")).not.toHaveProperty("url")
  })

  it("writes nothing once the node is deleted, and tells the tracker it is gone", () => {
    const target = nodeTarget("node_1")
    open([node("node_2", { label: "B" })])
    expect(nodeUploadTarget(target).gone()).toBe(true)
    expect(writeNodeData(target, () => ({ url: "x" }))).toBe(false)
  })

  it("writes nothing into a node of the same id in a workflow opened since (from a blank canvas too)", () => {
    const target = nodeTarget("node_1")
    useWorkflowStore.getState().loadWorkflow("wf-b", "B", [node("node_1", { label: "other" })], [])
    expect(nodeUploadTarget(target).exists()).toBe(false)
    expect(writeNodeData(target, () => ({ url: "x" }))).toBe(false)
    expect(dataOf("node_1")).not.toHaveProperty("url")
  })

  it("keeps writing into the same workflow once it is saved for the first time", () => {
    const target = nodeTarget("node_1")
    useWorkflowStore.getState().setWorkflowId("wf-new")
    expect(writeNodeData(target, () => ({ url: "x" }))).toBe(true)
  })
})

describe("an upload's list item", () => {
  beforeEach(() => {
    resetListKeys()
    useWorkflowStore.getState().clearWorkflow()
  })

  const setRows = (rows: string[][]): void => useWorkflowStore.getState().updateNodeData("node_1", { rows })

  it("lands in its row after rows above it are removed, among identical empty rows", () => {
    open([node("node_1", { rows: [[""], [""], [""]] })])
    const item = nodeListItem(nodeTarget("node_1"), "rows", rowsOf, 2)!
    const target = nodeListItemUploadTarget(item)
    const unsubscribe = target.subscribe(() => target.gone())
    const rows = dataOf("node_1")!.rows as string[][]
    setRows([rows[1]!, rows[2]!])
    unsubscribe()
    const write = (data: Record<string, unknown>, index: number) => ({
      rows: (data.rows as string[][]).map((r, i) => (i === index ? ["done.png"] : r)),
    })
    expect(writeNodeListItem(item, write)).toBe(true)
    expect(dataOf("node_1")!.rows).toEqual([[""], ["done.png"]])
  })

  it("follows its row when the rows are reordered", () => {
    open([node("node_1", { rows: [["a"], ["b"], ["c"]] })])
    const item = nodeListItem(nodeTarget("node_1"), "rows", rowsOf, 0)!
    const rows = dataOf("node_1")!.rows as string[][]
    setRows([rows[1]!, rows[2]!, rows[0]!])
    writeNodeListItem(item, (data, index) => ({ rows: (data.rows as string[][]).map((r, i) => (i === index ? [...r, "x"] : r)) }))
    expect(dataOf("node_1")!.rows).toEqual([["b"], ["c"], ["a", "x"]])
  })

  it("writes nothing when its row is removed, and tells the tracker it is gone", () => {
    open([node("node_1", { rows: [["a"], ["b"], ["c"]] })])
    const item = nodeListItem(nodeTarget("node_1"), "rows", rowsOf, 1)!
    const rows = dataOf("node_1")!.rows as string[][]
    setRows([rows[0]!, rows[2]!])
    expect(nodeListItemUploadTarget(item).gone()).toBe(true)
    expect(writeNodeListItem(item, () => ({ rows: [] }))).toBe(false)
    expect(dataOf("node_1")!.rows).toEqual([["a"], ["c"]])
  })
})

describe("the keys of node lists", () => {
  beforeEach(() => {
    useWorkflowStore.getState().clearWorkflow()
    resetListKeys()
    open([node("node_1", { rows: [["a"]] }), node("node_2", { rows: [["b"]] })])
  })

  it("are forgotten when their node goes, and all of them when another workflow is opened", () => {
    nodeListItem(nodeTarget("node_1"), "rows", rowsOf, 0)
    nodeListItem(nodeTarget("node_2"), "rows", rowsOf, 0)
    expect(knownListCount()).toBe(2)
    open([node("node_2", { rows: [["b"]] })])
    expect(knownListCount()).toBe(1)
    useWorkflowStore.getState().clearWorkflow()
    expect(knownListCount()).toBe(0)
  })

  it("are forgotten when another workflow with a node of the same id is opened", () => {
    nodeListItem(nodeTarget("node_1"), "rows", rowsOf, 0)
    expect(knownListCount()).toBe(1)
    useWorkflowStore.setState((s) => ({ openGeneration: s.openGeneration + 1, nodes: [node("node_1", { rows: [["c"]] })] }))
    expect(knownListCount()).toBe(0)
  })

  it("are kept while their node stays", () => {
    nodeListItem(nodeTarget("node_1"), "rows", rowsOf, 0)
    useWorkflowStore.getState().updateNodeData("node_1", { label: "A2" })
    expect(knownListCount()).toBe(1)
  })
})

