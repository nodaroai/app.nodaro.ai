/**
 * Building and changing a canvas node through its type.
 *
 * A node's `data` is tied to its `type` (NodeDataByType, types/nodes.ts). A
 * literal `{ ...node, data: { ...node.data, x } }` over a node of any type
 * cannot keep that tie: spread over the union of every node type, it is a
 * node whose data may be any type's. These helpers keep it, so a write
 * compiles the same whether `WorkflowNode` is the loose React Flow node or the
 * union keyed by type (AnyWorkflowNode).
 *
 * - `createWorkflowNode(type, data, fields)`: a new node. With a literal type
 *   its data is checked against that type's; with a type known only at run
 *   time (a definition's, a saved node's) it is a node of any type.
 * - `patchNodeData(node, patch)`: the node with `patch` merged into its data
 *   by `mergeNodeData`, the one merge for a write into node data.
 * - `withNodeData(node, data)`: the node with its data replaced whole, for a
 *   caller that built the data itself and merged it its own way.
 * - `withNodeFields(node, fields)`: the node with some of its own fields
 *   (position, size, selection, parent) changed, never its type or data.
 *
 * Each returns the node's own type: a `WorkflowNodeOf<"list">` stays one, and
 * a node of any type stays a node of any type. That is why the writes are
 * keyed on the node (`N`) rather than on its type (`K`): given a node of any
 * type, a `K`-keyed write infers the union of every type and hands back a
 * node whose data is any type's, which is not a node of any type.
 */
import { mergeNodeData } from "@/lib/node-data-merge"
import type {
  NodeDataByType,
  SceneNodeData,
  SceneNodeType,
  WorkflowNode,
  WorkflowNodeBase,
  WorkflowNodeIn,
  WorkflowNodeOf,
} from "@/types/nodes"

/** A node's own fields beside its type and data: `id` and `position`, and any of React Flow's others. */
export type WorkflowNodeFields = WorkflowNodeBase

/** A write over a node's own fields and, given `data`, its data whole: never its type (the store's `updateNode`). */
export type WorkflowNodeUpdate = Partial<WorkflowNodeFields> & { readonly data?: SceneNodeData }

/**
 * A node of the type `type` with the data `data`. `fields` are its own
 * fields; a `type` or `data` among them is replaced by the arguments, in
 * place, so a node rebuilt from another keeps its keys' order.
 */
export function createWorkflowNode<K extends SceneNodeType>(
  type: K,
  data: NodeDataByType[K],
  fields: WorkflowNodeFields,
): WorkflowNodeIn<K> {
  const node: WorkflowNodeOf<K> = { ...fields, type, data }
  return node
}

/** `node` with `patch` merged into its data (`mergeNodeData`). Neither argument is changed. */
export function patchNodeData<N extends WorkflowNode>(node: N, patch: Partial<N["data"]>): N {
  return { ...node, data: mergeNodeData(node.data, patch) }
}

/** `node` with its data replaced by `data`, merged however the caller merged it. */
export function withNodeData<N extends WorkflowNode>(node: N, data: N["data"]): N {
  return { ...node, data }
}

/** `node` with some of its own fields changed: its type and data stay as they are. */
export function withNodeFields<N extends WorkflowNode>(node: N, fields: Partial<WorkflowNodeFields>): N {
  return { ...node, ...fields }
}

/**
 * A node's type as a saved graph carries it. The types say every node has
 * one, but a node read from saved JSON or an agent's graph may carry none (or
 * one the editor does not know). Read through here, a fallback such as
 * `savedNodeType(node) || node.id` keeps reading the node as it is; written
 * `node.type || node.id` over the union keyed by type, the fallback sees no
 * node left (every member has a type), and `node.id` there does not compile.
 */
export function savedNodeType(node: { readonly type?: string }): string | undefined {
  return node.type
}

/**
 * Whether `node` is of one of `types`: a type guard, so a `.find` or `.filter`
 * through it hands back a node whose data is that type's. Where several types
 * share a reader, pass them all and the data is the union of theirs.
 *
 * Read a node's data through here (or `node.type === "x"`, which narrows the
 * same way) rather than casting `node.data` to a data type: a cast keeps
 * compiling after the type and the data drift apart, a guard does not
 * (`node-data-casts.test.ts`).
 */
export function isNodeOf<N extends WorkflowNode, K extends SceneNodeType>(
  node: N | null | undefined,
  ...types: readonly K[]
): node is Extract<N, { readonly type: K }> {
  if (!node) return false
  for (const type of types) if (node.type === type) return true
  return false
}


/**
 * `node` itself when it is of one of `types`, else undefined: `nodeOf(found,
 * "loop")?.data` is the loop's data. Unlike `isNodeOf` in an `if`, it narrows
 * no reference, so a long function that dispatches on a plain-string copy of
 * the type can take one type's node in a branch without the checker carrying
 * the narrowing of `node` through the rest of the function.
 */
export function nodeOf<K extends SceneNodeType>(
  node: WorkflowNode | null | undefined,
  ...types: readonly K[]
): Extract<WorkflowNode, { readonly type: K }> | undefined {
  return isNodeOf(node, ...types) ? node : undefined
}

/**
 * `node`, known to be of one of `types`, as that type's node: for a branch
 * that already dispatched on the node's type through a plain-string copy of it
 * (execute-node.ts's `runType`), so the data is read typed without narrowing
 * `node` itself. A node of any other type is a bug in that dispatch, and
 * throws.
 */
export function expectNodeOf<K extends SceneNodeType>(
  node: WorkflowNode,
  ...types: readonly K[]
): Extract<WorkflowNode, { readonly type: K }> {
  if (isNodeOf(node, ...types)) return node
  throw new Error(`Expected a ${types.join(" or ")} node, got ${String(node.type)}`)
}
