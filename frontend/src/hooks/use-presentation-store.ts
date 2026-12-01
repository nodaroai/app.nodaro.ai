/**
 * Lightweight Zustand store for presentation mode (shared/viewer flow).
 * Separate from useWorkflowStore to avoid polluting the editor state.
 */

import { create } from "zustand"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { DEFAULT_PRESENTATION_SETTINGS, type PresentationSettings } from "./use-workflow-store"
import { migrateListLoopNodes } from "@/lib/list-loop-migration"
import { migrateRetiredImageNodes } from "@/lib/retired-image-node-migration"
import { migrateRetiredVideoProviders } from "@/lib/retired-video-provider-migration"
import type { ListedPrice } from "@/lib/run-price"
import type { LeftOutChoices } from "@nodaro/render-rules"
import {
  getSharedWorkflow,
  runSharedWorkflow,
  getSharedExecutionStatus,
  type SharedWorkflowUnpriced,
} from "@/lib/api"
import { composeLottieSlotOverrides, collectSlotExposedNodeIds } from "@/lib/lottie-slot-overrides"
import { withVideoLinkRightsConfirmations } from "@/lib/video-link-rights"
import { resolveInputItems } from "@/components/presentation/helpers"

export type PresentationStatus = "idle" | "loading" | "running" | "completed" | "failed"

interface NodeState {
  status: "pending" | "running" | "completed" | "failed" | "skipped"
  output?: Record<string, unknown>
  error?: string
  /** Why the RUN skipped the node (`empty_input`); absent on a router-gated one. */
  skipReason?: string
}

interface PresentationState {
  // Workflow data
  workflowId: string | null
  workflowName: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  shareToken: string | null
  isOwner: boolean

  // Presentation config (from workflow settings)
  estimatedCost: number
  /** The seeded `estimatedCost` holds a metered LLM estimate (charged its actual usage): shown `≈` until the live figure is in. */
  estimatedCostIsEstimate: boolean
  /**
   * The server could not price the run because the run would be refused — a metered LLM model with no
   * price (R51, `modelId` set), or a routed video node its route cannot take: no figure, and why, in the
   * run's own words. The page itself is served as usual. Null otherwise.
   */
  estimatedCostUnpriced: { reason: SharedWorkflowUnpriced["reason"]; message: string; modelId?: string } | null
  /**
   * A published app's listed price, fixed + per minute (with the creator's
   * fee): what its Run button shows until the user's recording and its
   * length are known (decided 2026-10-07). Null outside an app.
   */
  listedPrice: ListedPrice | null
  /**
   * The choices a published app left out at publish (its route refused them): its screens do not offer
   * them, and its runs are refused when they make one (`@nodaro/render-rules` `app-left-out-choices.ts`).
   * Null outside an app, and for an app that left none out.
   */
  leftOutChoices: LeftOutChoices | null
  presentationSettings: PresentationSettings

  // Viewer input overrides (ephemeral, never saved)
  inputValues: Record<string, Record<string, unknown>>

  // Execution state
  executionId: string | null
  executionStatus: PresentationStatus
  nodeStates: Record<string, NodeState>
  completedNodes: number
  totalNodes: number
  errorMessage: string | null

  // Actions
  loadSharedWorkflow: (token: string) => Promise<void>
  updateInputValue: (nodeId: string, key: string, value: unknown) => void
  updateNodeOutput: (nodeId: string, output: Record<string, unknown>) => void
  run: () => Promise<void>
  reset: () => void
}

/** The page's "no price", as the store keeps it: why, and the unpriced model when that is why. */
function unpricedOf(u: SharedWorkflowUnpriced): NonNullable<PresentationState["estimatedCostUnpriced"]> {
  return u.reason === "llm_model_unpriced"
    ? { reason: u.reason, modelId: u.modelId, message: u.message }
    : { reason: u.reason, message: u.message }
}

// Track poll timeout outside Zustand state to avoid triggering re-renders
let pollTimeoutId: ReturnType<typeof setTimeout> | null = null

function clearPollTimeout() {
  if (pollTimeoutId !== null) {
    clearTimeout(pollTimeoutId)
    pollTimeoutId = null
  }
}

export const usePresentationStore = create<PresentationState>((set, get) => ({
  workflowId: null,
  workflowName: "",
  nodes: [],
  edges: [],
  shareToken: null,
  isOwner: false,
  estimatedCost: 0,
  estimatedCostIsEstimate: false,
  estimatedCostUnpriced: null,
  listedPrice: null,
  leftOutChoices: null,
  presentationSettings: DEFAULT_PRESENTATION_SETTINGS,
  inputValues: {},
  executionId: null,
  executionStatus: "idle",
  nodeStates: {},
  completedNodes: 0,
  totalNodes: 0,
  errorMessage: null,

  loadSharedWorkflow: async (token: string) => {
    // Guard against duplicate concurrent loads
    if (get().executionStatus === "loading") return
    set({ executionStatus: "loading", shareToken: token })
    try {
      const data = await getSharedWorkflow(token)
      // Migrate legacy `loop` ("Table") nodes to canonical `list` on load —
      // shared-workflow snapshots are served raw (no editor/orchestrator
      // normalization), so without this the presentation render path still
      // sees `loop`. Mirrors useWorkflowStore.loadWorkflow.
      const { nodes, edges } = migrateListLoopNodes(
        migrateRetiredVideoProviders(migrateRetiredImageNodes(data.nodes as WorkflowNode[])),
        data.edges as WorkflowEdge[],
      )
      set({
        workflowId: data.workflowId,
        workflowName: data.name,
        nodes,
        edges,
        isOwner: data.isOwner,
        estimatedCost: data.estimatedCost ?? 0,
        estimatedCostIsEstimate: data.estimatedCostIsEstimate === true,
        estimatedCostUnpriced: data.estimatedCostUnpriced ? unpricedOf(data.estimatedCostUnpriced) : null,
        listedPrice: null,
        leftOutChoices: null,
        presentationSettings: data.presentationSettings ?? DEFAULT_PRESENTATION_SETTINGS,
        executionStatus: "idle",
      })
    } catch (err) {
      set({
        executionStatus: "failed",
        errorMessage: err instanceof Error ? err.message : "Failed to load workflow",
      })
    }
  },

  updateInputValue: (nodeId: string, key: string, value: unknown) => {
    const { inputValues } = get()
    set({
      inputValues: {
        ...inputValues,
        [nodeId]: {
          ...inputValues[nodeId],
          [key]: value,
        },
      },
    })
  },

  updateNodeOutput: (nodeId: string, output: Record<string, unknown>) => {
    set((state) => ({
      nodeStates: {
        ...state.nodeStates,
        [nodeId]: {
          ...state.nodeStates[nodeId],
          status: state.nodeStates[nodeId]?.status ?? "completed",
          output: {
            ...state.nodeStates[nodeId]?.output,
            ...output,
          },
        },
      },
    }))
  },

  run: async () => {
    const { shareToken, inputValues, presentationSettings, nodes, edges } = get()
    if (!shareToken) return

    clearPollTimeout()

    set({
      executionStatus: "running",
      errorMessage: null,
      nodeStates: {},
      completedNodes: 0,
    })

    try {
      // Fold lottie slot edits into a full-plan motionPlan override per node
      // (the orchestrator merge is shallow — see lottie-slot-overrides). Pass the
      // set of slot-exposed node ids (derived from the SAME items this store
      // renders) so a slot-exposed lottie node ALWAYS emits its full-plan
      // override — the freeze-on-exposure signal (design F16) the backend uses to
      // pre-complete the node instead of re-rolling + re-charging it.
      const slotExposedNodeIds = collectSlotExposedNodeIds(resolveInputItems(presentationSettings))
      // A Video URL input whose sound the run fetches is confirmed now, for this run alone.
      const overrides = (await withVideoLinkRightsConfirmations(nodes, edges, composeLottieSlotOverrides(inputValues, nodes, slotExposedNodeIds))) ?? {}
      const { executionId } = await runSharedWorkflow(
        shareToken,
        Object.keys(overrides).length > 0 ? overrides : undefined,
        presentationSettings.runTarget !== "workflow" ? presentationSettings : undefined,
      )
      set({ executionId })

      const poll = async () => {
        const { shareToken: token, executionId: execId, executionStatus: currentStatus } = get()
        if (!token || !execId || currentStatus !== "running") return

        try {
          const status = await getSharedExecutionStatus(token, execId)

          // Guard: if the execution changed while the request was in flight, discard
          if (get().executionId !== execId) return

          const nodeStates = (status.node_states ?? {}) as Record<string, NodeState>

          set({
            nodeStates,
            completedNodes: status.completed_nodes,
            totalNodes: status.total_nodes,
          })

          if (status.status === "completed") {
            set({ executionStatus: "completed" })
            return
          }
          if (status.status === "failed" || status.status === "cancelled") {
            set({
              executionStatus: "failed",
              errorMessage: status.error_message ?? "Execution failed",
            })
            return
          }

          pollTimeoutId = setTimeout(poll, 2000)
        } catch (err) {
          // Guard: if the execution changed, don't report error for stale request
          if (get().executionId !== execId) return
          set({
            executionStatus: "failed",
            errorMessage: err instanceof Error ? err.message : "Connection lost",
          })
        }
      }

      pollTimeoutId = setTimeout(poll, 1000)
    } catch (err) {
      set({
        executionStatus: "failed",
        errorMessage: err instanceof Error ? err.message : "Failed to run workflow",
      })
    }
  },

  reset: () => {
    clearPollTimeout()
    set({
      executionId: null,
      executionStatus: "idle",
      nodeStates: {},
      completedNodes: 0,
      totalNodes: 0,
      errorMessage: null,
    })
  },
}))
