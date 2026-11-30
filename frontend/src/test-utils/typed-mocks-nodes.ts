/**
 * Typed test doubles for the node component tests
 * (`src/components/nodes/__tests__`), beside the shared ones in
 * `typed-mocks.ts`. Built the same way: product code is imported as TYPES
 * only, so a test may load this module from `vi.hoisted` without loading
 * anything the test mocks.
 */
import type { WorkflowState } from "@/hooks/use-workflow-store"

/**
 * `useWorkflowStore`'s stand-in for a test whose selector and `getState()`
 * read DIFFERENT contents: the selector sees `slice`, `getState()` returns
 * `state`. Merging the two into one `workflowStore` slice would hand a
 * selector a value it used to read as `undefined` (or the reverse), so a test
 * that kept them apart keeps them apart. Each key is checked against
 * `WorkflowState`, as in `workflowStore`.
 *
 *   useWorkflowStore: workflowStoreSplit(
 *     { updateNodeData: () => {}, loadGeneration: 0 },
 *     { nodes: [], edges: [] },
 *   )
 */
export function workflowStoreSplit<K extends keyof WorkflowState, G extends keyof WorkflowState>(
  slice: Pick<WorkflowState, K>,
  state: Pick<WorkflowState, G>,
): { <T>(selector: (s: Pick<WorkflowState, K>) => T): T; readonly getState: () => Pick<WorkflowState, G> } {
  return Object.assign(<T>(selector: (s: Pick<WorkflowState, K>) => T): T => selector(slice), { getState: () => state })
}

/**
 * A `ResizeObserver` that reports every element it observes at `width`×`height`
 * the moment it observes it: a stage with a real size, where the test setup's
 * polyfill never reports one. Swap it in for a test and put the real one back
 * after:
 *
 *   const realRO = globalThis.ResizeObserver
 *   beforeEach(() => { globalThis.ResizeObserver = sizedResizeObserver(400, 300) })
 *   afterEach(() => { globalThis.ResizeObserver = realRO })
 */
export function sizedResizeObserver(width: number, height: number): typeof ResizeObserver {
  return class SizedResizeObserver implements ResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element): void {
      const size: ResizeObserverSize = { inlineSize: width, blockSize: height }
      const contentRect: DOMRectReadOnly = {
        x: 0, y: 0, width, height, top: 0, left: 0, right: width, bottom: height,
        toJSON: () => ({ x: 0, y: 0, width, height }),
      }
      this.callback([{ target, contentRect, borderBoxSize: [size], contentBoxSize: [size], devicePixelContentBoxSize: [size] }], this)
    }
    unobserve(): void {}
    disconnect(): void {}
  }
}
