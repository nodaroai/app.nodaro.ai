/**
 * Typed test doubles for the workflow-editor tests (the run handlers,
 * `executeNode` and its executors), beside `typed-mocks.ts`, whose header
 * explains the patterns. Product code is imported as TYPES only, so a test
 * may load this module from `vi.hoisted` too.
 */
import type { MutableRefObject } from "react"
import { vi } from "vitest"
import type { ExecutionContext } from "@/components/editor/workflow-editor/types"
import type { SceneNodeType } from "@/types/nodes"

// ---------------------------------------------------------------------------
// Node types SceneNodeType no longer lists
// ---------------------------------------------------------------------------

/**
 * Node types `SceneNodeType` no longer lists, which saved workflows still
 * carry: the load migrations read them (`retired-image-node-migration.ts`,
 * the store's ai-writer pass) and `execute-node.ts` still runs ai-writer.
 */
export type RetiredNodeType = "edit-image" | "image-to-image" | "ai-writer"

/** A retired node type, as a saved workflow's node still carries it: `workflowNode("w1", retiredNodeType("ai-writer"))`. */
export function retiredNodeType(type: RetiredNodeType): SceneNodeType {
  // Deliberately outside SceneNodeType: saved workflows still carry these types.
  return type as unknown as SceneNodeType
}

// ---------------------------------------------------------------------------
// A run's context
// ---------------------------------------------------------------------------

/**
 * The `ExecutionContext` a run hands `executeNode` and the run handlers, with
 * every required member filled: user "u1" and project "p1", an interval
 * tracker that hands the interval back, a workflow that is never stale, no
 * storage error, and a fresh spy for each of the rest. `overrides` sets the
 * optional members (`signal`, `confirmRun`, `openCreditsDialog`…), or
 * replaces any.
 */
export function executionContext(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    userId: "u1",
    projectId: "p1",
    trackInterval: (interval) => interval,
    untrackInterval: vi.fn<ExecutionContext["untrackInterval"]>(),
    save: vi.fn<ExecutionContext["save"]>(),
    setIsRunning: vi.fn<ExecutionContext["setIsRunning"]>(),
    isWorkflowStale: () => false,
    isStorageError: () => false,
    setShowStorageExceeded: vi.fn<ExecutionContext["setShowStorageExceeded"]>(),
    setStorageExceededData: vi.fn<ExecutionContext["setStorageExceededData"]>(),
    setShowInsufficientCredits: vi.fn<ExecutionContext["setShowInsufficientCredits"]>(),
    setInsufficientCreditsData: vi.fn<ExecutionContext["setInsufficientCreditsData"]>(),
    ...overrides,
  }
}

/** The editor's live poll intervals, as the run handlers take them: an empty set. */
export function pollIntervals(): MutableRefObject<Set<ReturnType<typeof setInterval>>> {
  return { current: new Set() }
}
