/**
 * Typed test doubles. Each one is built over the real type, so a mock that
 * drifts from the code it stands in for fails the typecheck instead of passing
 * silently.
 *
 * This module imports product code as TYPES only. A test may load it from
 * `vi.hoisted` (below) without loading any module the test mocks.
 *
 * Patterns that need no helper (no `any`, `as unknown as` or `as never`):
 *
 * - A mocked component: type its props from the real component. Use a
 *   type-only import of the module the test mocks; it is erased at run time,
 *   so neither the mock nor test selection changes:
 *
 *     import type * as SelectUi from "@/components/ui/select"
 *     vi.mock("@/components/ui/select", () => ({
 *       SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) =>
 *         <option value={value}>{children}</option>,
 *     }))
 *
 *   Do not use `vi.mock(import("…"), …)` for components. It rejects a plain
 *   function standing in for a `memo` export, and `() => null` for a component
 *   whose type returns an element.
 *
 * - A mocked module kept partly real: `importOriginal<typeof import("…")>()`.
 *
 * - A spy for a typed callback: `vi.fn<typeof realFn>()`, or `vi.fn<OnUpdate>()`
 *   for a config panel. Its `mock.calls` then carry the real argument types.
 *
 * - A helper from this module inside a `vi.mock` factory: load it above the
 *   mocks, with `const { workflowStore } = await vi.hoisted(() =>
 *   import("@/test-utils/typed-mocks"))`. An `import(` inside the factory makes
 *   test selection keep the mocked module as one of the test's inputs
 *   (tools/test-select/mocks.mjs).
 */
import { vi, type MockInstance } from "vitest"
import type { NodeProps } from "@xyflow/react"
import type { ConfigProps, SourceNodeInfo } from "@/components/editor/config-panels/types"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type {
  NodeDataByType,
  SceneNodeType,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeBase,
  WorkflowNodeIn,
  WorkflowNodeOf,
} from "@/types/nodes"

// ---------------------------------------------------------------------------
// Graph: nodes and edges
// ---------------------------------------------------------------------------

/**
 * A canvas node of the type `type` at position 0,0, its data checked against
 * that type's (NodeDataByType) field by field: `nodeOf("n1", "list", { rows:
 * [] })` is a `WorkflowNodeOf<"list">`. The data is the fields a test sets, and
 * no others: a field the type requires and the test leaves out is absent, as
 * on a node saved before that field existed. With a type known only at run
 * time (`SceneNodeType`), it is a node of any type.
 */
export function nodeOf<K extends SceneNodeType>(
  id: string,
  type: K,
  data: Partial<NodeDataByType[K]> = {},
  extra: Partial<WorkflowNodeBase> = {},
): WorkflowNodeIn<K> {
  // The one place a test's partial data stands for the type's whole data (see above).
  const node: WorkflowNodeOf<K> = { position: { x: 0, y: 0 }, ...extra, id, type, data: data as NodeDataByType[K] }
  return node
}

/**
 * A canvas node: `WorkflowNode` at position 0,0, its label defaulting to its
 * type. `type` must be a real node type. `data` stays loose, because node data
 * types accept any extra key. To check a node's data against its own data
 * type, build it with `nodeOf`, or build the data with `dataFactory` and pass
 * it in.
 */
export function workflowNode(
  id: string,
  type: SceneNodeType,
  data: Record<string, unknown> = {},
  extra: Partial<WorkflowNodeBase> = {},
): WorkflowNode {
  return nodeOf(id, type, { label: type, ...data }, extra)
}

/** A canvas edge with the id `source->target`. `extra` adds handles or data. */
export function workflowEdge(source: string, target: string, extra: Partial<WorkflowEdge> = {}): WorkflowEdge {
  return { id: `${source}->${target}`, source, target, ...extra }
}

// ---------------------------------------------------------------------------
// Node components
// ---------------------------------------------------------------------------

/** The props React Flow gives every node component, filled with the canvas's resting values. */
const NODE_PROPS_DEFAULTS: Omit<NodeProps, "id" | "type" | "data"> = {
  selected: false,
  dragging: false,
  zIndex: 0,
  selectable: true,
  deletable: true,
  draggable: true,
  isConnectable: true,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
}

/**
 * Complete `NodeProps` for rendering a node component outside React Flow:
 * `<MoodNode {...nodeProps({ id: "n1", type: "mood", data: { label: "Mood" } })} />`.
 */
export function nodeProps(props: Pick<NodeProps, "id" | "type" | "data"> & Partial<NodeProps>): NodeProps {
  return { ...NODE_PROPS_DEFAULTS, ...props }
}

// ---------------------------------------------------------------------------
// Node data
// ---------------------------------------------------------------------------

/**
 * A factory for one node data type. `defaults` must be a complete `T`, so a
 * field the type later makes required fails here. Each call merges
 * `overrides` (checked against `T`) over the defaults:
 *
 *   const baseGenerateImageData = dataFactory<GenerateImageData>({ label: "Generate Image", … })
 *   baseGenerateImageData({ provider: "flux" })
 */
export function dataFactory<T extends object>(defaults: T): (overrides?: Partial<T>) => T {
  return (overrides = {}) => ({ ...defaults, ...overrides })
}

// ---------------------------------------------------------------------------
// Config panels
// ---------------------------------------------------------------------------

/** A config panel's `onUpdate`. Create its spy with `vi.fn<OnUpdate>()`. */
export type OnUpdate = ConfigProps<unknown>["onUpdate"]

/**
 * The props of a config panel for `data`. Every required prop is filled (fresh
 * spies, empty lists); `overrides` sets the optional ones, or replaces any.
 */
export function configProps<T>(data: T, overrides: Partial<ConfigProps<T>> = {}): ConfigProps<T> {
  return {
    data,
    onUpdate: vi.fn<OnUpdate>(),
    sources: [],
    fieldMappings: {},
    onMapField: vi.fn<ConfigProps<T>["onMapField"]>(),
    nodes: [],
    ...overrides,
  }
}

/**
 * One wire into a config panel, as its `sources` lists it. `label` defaults to
 * the type, and `value` (what the wire resolved to) to "" (nothing yet).
 */
export function sourceInfo(source: Pick<SourceNodeInfo, "id" | "type"> & Partial<SourceNodeInfo>): SourceNodeInfo {
  return { label: source.type, value: "", ...source }
}

/** Every update a panel's `onUpdate` spy received, merged in call order: what the panel wrote. */
export function mergedUpdates(spy: MockInstance<OnUpdate>): Record<string, unknown> {
  return spy.mock.calls.reduce<Record<string, unknown>>((merged, [update]) => ({ ...merged, ...update }), {})
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/** A zustand hook stand-in: called with a selector, or read with `getState()`. */
export interface SelectorStore<S> {
  <T>(selector: (state: S) => T): T
  readonly getState: () => S
}

/**
 * A zustand hook stand-in over a fixed state object. A test that changes the
 * state between renders gives the object getters (`get nodes() { … }`).
 */
export function selectorStore<S extends object>(state: S): SelectorStore<S> {
  return Object.assign(<T>(selector: (s: S) => T): T => selector(state), { getState: () => state })
}

/**
 * `useWorkflowStore`'s stand-in over the slice of `WorkflowState` a test
 * needs. Each key must exist on `WorkflowState` with the real value type, so
 * a renamed or retyped field fails here. Product code that selects a key the
 * slice leaves out reads `undefined`, as with any partial mock.
 *
 *   vi.mock("@/hooks/use-workflow-store", () => ({
 *     useWorkflowStore: workflowStore({ nodes: [], edges: [], updateNodeData: vi.fn() }),
 *   }))
 */
export function workflowStore<K extends keyof WorkflowState>(
  slice: Pick<WorkflowState, K>,
): SelectorStore<Pick<WorkflowState, K>> {
  return selectorStore(slice)
}
