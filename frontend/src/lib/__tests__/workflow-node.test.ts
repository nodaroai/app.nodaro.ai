// @vitest-environment node
import { describe, expect, expectTypeOf, it } from "vitest"
import type {
  AnyWorkflowNode,
  ListNodeData,
  LoopNodeData,
  SceneNodeData,
  SceneNodeType,
  WorkflowNode,
  WorkflowNodeOf,
} from "@/types/nodes"
import {
  createWorkflowNode,
  expectNodeOf,
  isNodeOf,
  nodeOf as nodeOfType,
  patchNodeData,
  savedNodeType,
  withNodeData,
  withNodeFields,
} from "../workflow-node"
import { nodeOf } from "@/test-utils/typed-mocks"

const listData: ListNodeData = { label: "List", columns: [], rows: [], fieldMappings: {} }

describe("createWorkflowNode", () => {
  it("is the node of its type with its data and fields", () => {
    const node = createWorkflowNode("list", listData, { id: "n1", position: { x: 1, y: 2 }, selected: true })
    expect(node).toEqual({ id: "n1", position: { x: 1, y: 2 }, selected: true, type: "list", data: listData })
  })

  it("keeps the keys' order of a node it is rebuilt from, with its type and data replaced", () => {
    const old: WorkflowNode = nodeOf("n1", "text-prompt", { label: "Text", text: "a fox" }, { width: 240 })
    const rebuilt = createWorkflowNode<SceneNodeType>("llm-chat", old.data, old)
    expect(Object.keys(rebuilt)).toEqual(Object.keys(old))
    expect(rebuilt.type).toBe("llm-chat")
    expect(rebuilt.data).toBe(old.data)
  })

  it("checks the data against a literal type's, and makes a node of any type from a type known at run time", () => {
    expectTypeOf(createWorkflowNode<"list">).parameter(1).toEqualTypeOf<ListNodeData | LoopNodeData>()
    expectTypeOf(createWorkflowNode("list", listData, { id: "n1", position: { x: 0, y: 0 } })).toEqualTypeOf<WorkflowNodeOf<"list">>()
    expectTypeOf(createWorkflowNode<SceneNodeType>).parameter(1).toEqualTypeOf<SceneNodeData>()
    expectTypeOf(createWorkflowNode<SceneNodeType>).returns.toEqualTypeOf<AnyWorkflowNode>()
  })
})

describe("patchNodeData", () => {
  it("merges the patch into the node's data, changing neither", () => {
    const node = nodeOf("n1", "list", listData)
    const patched = patchNodeData(node, { rows: [["a"]] })
    expect(patched).toEqual({ ...node, data: { ...listData, rows: [["a"]] } })
    expect(node.data.rows).toEqual([])
    expect(Object.keys(patched)).toEqual(Object.keys(node))
  })

  it("merges through mergeNodeData: a new sentence takes the provider's words of the old failure with it", () => {
    const node = nodeOf("n1", "text-prompt", { label: "Text", errorMessage: "old", errorDetail: "old words" })
    const patched = patchNodeData(node, { errorMessage: "new" })
    expect(patched.data.errorMessage).toBe("new")
    expect(patched.data.errorDetail).toBeUndefined()
  })

  it("keeps the node's own type, and checks the patch against its data", () => {
    expectTypeOf(patchNodeData<WorkflowNodeOf<"list">>).returns.toEqualTypeOf<WorkflowNodeOf<"list">>()
    expectTypeOf(patchNodeData<WorkflowNodeOf<"list">>).parameter(1).toEqualTypeOf<Partial<ListNodeData | LoopNodeData>>()
    expectTypeOf(patchNodeData<AnyWorkflowNode>).returns.toEqualTypeOf<AnyWorkflowNode>()
  })
})

describe("withNodeData", () => {
  it("replaces the data whole: no merge", () => {
    const node = nodeOf("n1", "text-prompt", { label: "Text", errorMessage: "old", errorDetail: "old words" })
    const replaced = withNodeData(node, { ...node.data, errorMessage: "new" })
    expect(replaced.data).toEqual({ label: "Text", errorMessage: "new", errorDetail: "old words" })
    expect(Object.keys(replaced)).toEqual(Object.keys(node))
  })
})

describe("withNodeFields", () => {
  it("changes the node's own fields, never its type or data", () => {
    const node = nodeOf("n1", "list", listData)
    const moved = withNodeFields(node, { position: { x: 5, y: 6 }, selected: false })
    expect(moved).toEqual({ ...node, position: { x: 5, y: 6 }, selected: false })
    expect(moved.data).toBe(node.data)
    expectTypeOf(moved).toEqualTypeOf<WorkflowNodeOf<"list">>()
  })
})

describe("savedNodeType", () => {
  it("reads the type a saved node carries, and nothing for one with none", () => {
    expect(savedNodeType({ type: "list" })).toBe("list")
    expect(savedNodeType({})).toBeUndefined()
  })
})

describe("nodeOf (test helper)", () => {
  it("is a node of its type at 0,0 with only the data a test sets", () => {
    const node = nodeOf("n1", "list", { label: "List" }, { width: 100 })
    expect(node).toEqual({ position: { x: 0, y: 0 }, width: 100, id: "n1", type: "list", data: { label: "List" } })
    expectTypeOf(node).toEqualTypeOf<WorkflowNodeOf<"list">>()
  })
})

describe("isNodeOf, nodeOf, expectNodeOf", () => {
  const loop: WorkflowNode = nodeOf("l1", "loop", { label: "Loop", columns: [], rows: [], fieldMappings: {} })
  const text: WorkflowNode = nodeOf("t1", "text-prompt", { label: "Text", text: "a fox" })

  it("isNodeOf is true for a node of one of the types, and narrows its data", () => {
    expect(isNodeOf(loop, "loop")).toBe(true)
    expect(isNodeOf(loop, "list", "loop")).toBe(true)
    expect(isNodeOf(text, "loop")).toBe(false)
    expect(isNodeOf(undefined, "loop")).toBe(false)
    const found = [text, loop].find((n) => isNodeOf(n, "loop"))
    expectTypeOf(found).toEqualTypeOf<WorkflowNodeOf<"loop"> | undefined>()
  })

  it("nodeOf is the node of one of the types, else undefined", () => {
    expect(nodeOfType(loop, "loop")).toBe(loop)
    expect(nodeOfType(text, "loop")).toBeUndefined()
    expect(nodeOfType(null, "loop")).toBeUndefined()
    expectTypeOf(nodeOfType(loop, "loop")).toEqualTypeOf<WorkflowNodeOf<"loop"> | undefined>()
  })

  it("expectNodeOf is the node of one of the types, and throws for any other", () => {
    expect(expectNodeOf(loop, "loop")).toBe(loop)
    expect(() => expectNodeOf(text, "loop", "list")).toThrow("Expected a loop or list node, got text-prompt")
    expectTypeOf(expectNodeOf(loop, "loop").data).toEqualTypeOf<ListNodeData | LoopNodeData>()
  })
})
