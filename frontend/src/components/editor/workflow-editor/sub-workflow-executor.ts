import { toast } from "sonner"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { runGraph } from "./run-graph"
import { wireReader } from "@/lib/wire-in-run"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { isNodeOf, nodeOf } from "@/lib/workflow-node"
import { buildExecutionLevels, extractNodeOutput } from "./execution-graph"
import { isExecutableNode, type ExecutionContext } from "./types"
import { executeNode } from "./execute-node"
import { getListFanOutForNode } from "./node-input-resolver"
import { executeNodeForList } from "./list-execution"
import { RUN_START_RESET } from "./poll-job"
import { planFanOut } from "@nodaro/shared/workflow"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { SUB_WORKFLOW_MAX_DEPTH as MAX_DEPTH, loadSubWorkflowRouteGraph, subWorkflowRouteKey } from "./sub-workflow-route-graph"
import { wordTimingsPreflight } from "./add-captions-preflight"
import { nestedRunPreflight } from "./sub-workflow-preflight"
import { previewRenderPreflight } from "./preview-gate"
import { speakerViewPricePreflight, speakerViewVideoPreflight } from "./speaker-view-price-preflight"
import { nodeRunError } from "@/components/editor/workflow-editor/node-run-message"
import { speakerViewSourceOrderingEdges } from "@nodaro/render-rules"
import { speakerViewVideoUrl } from "@/lib/speaker-view-context"
import { caughtErrorWords } from "@/lib/failed-job-error"
import { memoizedMeasure, speakerViewDispatchGate, speakerViewRunStartSourceCheck } from "./speaker-view-source"
import { editorClipMeasure } from "./speaker-view-source-measure"

/**
 * Execute a sub-workflow node.
 *
 * 1. Load the referenced workflow from Supabase
 * 2. Filter to only nodes reachable from the route's input node
 * 3. Namespace all node IDs to avoid conflicts
 * 4. Inject inputs from parent edges
 * 5. Add namespaced nodes to the store as hidden
 * 6. Execute using the standard engine
 * 7. Extract outputs from the output node
 * 8. Update the parent node with results
 * 9. Clean up namespaced nodes
 */
export async function executeSubWorkflow(
  node: WorkflowNode,
  ctx: ExecutionContext,
  executingRouteKeys: Set<string> = new Set(),
  depth: number = 0,
  /** The row of the list that makes this run. It is this node's own: the nodes inside have none of it. */
  row?: number,
): Promise<void> {
  const { updateNodeData } = useWorkflowStore.getState()
  const { nodes: parentNodes, edges: parentEdges } = runGraph()
  if (!isNodeOf(node, "sub-workflow")) return Promise.reject(new Error("Not a sub-workflow node"))
  const data = node.data

  // Validate configuration
  if (!data.referencedWorkflowId) {
    toast.error(nodeRunError(data.label, "nodeRun.noWorkflowSelected"))
    updateNodeData(node.id, { executionStatus: "failed", errorMessage: "No workflow selected" })
    return Promise.reject(new Error("No workflow selected"))
  }

  if (!data.routeSnapshot) {
    toast.error(nodeRunError(data.label, "nodeRun.noRouteConfigured"))
    updateNodeData(node.id, { executionStatus: "failed", errorMessage: "No route configured" })
    return Promise.reject(new Error("No route configured"))
  }

  // Depth check
  if (depth >= MAX_DEPTH) {
    toast.error(nodeRunError(data.label, "nodeRun.maximumSubWorkflowNestingDepth", { max: MAX_DEPTH }))
    updateNodeData(node.id, { executionStatus: "failed", errorMessage: `Max nesting depth (${MAX_DEPTH}) exceeded` })
    return Promise.reject(new Error("Max nesting depth exceeded"))
  }

  // Cycle detection — track workflow+route pairs so the same workflow can be
  // called with a *different* route (self-referencing is allowed).
  const routeKey = subWorkflowRouteKey(data)
  if (executingRouteKeys.has(routeKey)) {
    toast.error(nodeRunError(data.label, "nodeRun.circularReferenceDetected"))
    updateNodeData(node.id, { executionStatus: "failed", errorMessage: "Circular reference detected" })
    return Promise.reject(new Error("Circular reference detected"))
  }

  const prefix = `__sub_${node.id}_`

  try {
    // Mark as running
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      outputResults: undefined,
      generatedResults: [],
      subWorkflowProgress: { currentNode: "", completed: 0, total: 0 },
    })

    // 1./2. Load the referenced workflow and filter it to the nodes this route
    //        reaches — the same loader the pre-run word-timings walk uses, so
    //        what was checked before the run is what runs.
    const { nodes: subNodes, edges: subEdges, inputNode, outputNode } = await loadSubWorkflowRouteGraph(data)

    // 2b. Word-timings refusal for the nested graph, BEFORE anything is added to
    //     the store or executed: a transcribe node on a lane that returns no
    //     per-word timings feeding Add Captions bills the transcription and then
    //     fails the captions node. The run gate cannot see this graph, and the
    //     nested pass carries this executor's own depth + cycle guards so a
    //     chain one level further down is refused here too.
    const childExecutingKeys = new Set(executingRouteKeys)
    childExecutingKeys.add(routeKey)
    {
      // …and a nested graph holding a Preview render, which would hand a
      // preview to the parent where nothing can Render final (refused
      // permanently, like the server's handler).
      const blocked =
        wordTimingsPreflight(subNodes, subEdges) ??
        previewRenderPreflight(subNodes, subEdges) ??
        speakerViewPricePreflight(subNodes) ??
        speakerViewVideoPreflight(subNodes, subNodes, subEdges) ??
        (await nestedRunPreflight(subNodes, { depth: depth + 1, routeKeys: childExecutingKeys }))
      if (blocked) throw new Error(blocked)
    }

    // 2c. R5 (decided 2026-10-12): every source of a video-fed Speaker View that
    //     already exists (an Upload in the nested graph) is measured through the
    //     cached job and refused for free, before anything runs.
    const measure = memoizedMeasure(editorClipMeasure(ctx))
    {
      const blocked = await speakerViewRunStartSourceCheck({
        executing: subNodes.filter((n) => n.id !== inputNode.id && isExecutableNode(n)),
        nodes: subNodes,
        edges: subEdges,
        urlOf: (id) => speakerViewVideoUrl(id, subNodes, subEdges),
        measure,
      })
      if (blocked) throw new Error(blocked)
    }

    // 3. Namespace all node IDs and edges
    const namespacedNodes: WorkflowNode[] = subNodes.map((n) => {
      let nodeData: Record<string, unknown> = { ...n.data, hidden: true }

      // Inject port values into the input node at creation time (no mutation)
      if (n.id === inputNode.id) {
        const injected: Record<string, string> = {}
        const onWire = wireReader(parentNodes, parentEdges, row)
        for (const port of data.routeSnapshot!.inputPorts) {
          const parentEdge = parentEdges.find(
            (e) => e.target === node.id && e.targetHandle === `in_${port.id}`,
          )
          if (!parentEdge) continue
          const output = onWire(parentEdge)
          if (output) injected[port.id] = output
        }
        nodeData = {
          ...nodeData,
          __injectedPortValues: injected,
          executionStatus: "completed",
        }
      }

      return { ...n, id: `${prefix}${n.id}`, data: nodeData, hidden: true } as WorkflowNode
    })

    const namespacedEdges: WorkflowEdge[] = subEdges.map((e) => ({
      ...e,
      id: `${prefix}${e.id}`,
      source: `${prefix}${e.source}`,
      target: `${prefix}${e.target}`,
    }))

    const namespacedInputId = `${prefix}${inputNode.id}`

    // 4. Add namespaced nodes/edges to the store (using setState like collapseExpandedClones)
    const storeState = useWorkflowStore.getState()
    useWorkflowStore.setState({
      nodes: [...storeState.nodes, ...namespacedNodes],
      edges: [...storeState.edges, ...namespacedEdges],
    })

    // 5. Execute — build levels from the namespaced sub-graph and execute
    // A paid node that feeds a video-fed Speaker View waits for that Speaker
    // View's video (R5), so the video is looked at before the node charges.
    const sourceOrdering = speakerViewSourceOrderingEdges(namespacedNodes, namespacedEdges, (type) => isExecutableNode({ type } as WorkflowNode))
    const subLevels = buildExecutionLevels(namespacedNodes, namespacedEdges, sourceOrdering)
    // What this run has finished, to know when a produced source exists.
    const finished = new Set<string>()
    const nodeById = new Map(namespacedNodes.map((n) => [n.id, n] as const))
    const sourceReady = (id: string): boolean => {
      const source = nodeById.get(id)
      return source !== undefined && (!isExecutableNode(source) || finished.has(id))
    }
    const totalNodes = subLevels.reduce(
      (sum, level) => sum + level.filter((n) => isExecutableNode(n) && n.id !== namespacedInputId).length,
      0,
    )

    updateNodeData(node.id, {
      subWorkflowProgress: { currentNode: "", completed: 0, total: totalNodes },
    })

    let completedCount = 0

    for (const level of subLevels) {
      const toRun = level.filter((n) => {
        // Skip the input node (already has injected values) and non-executable
        if (n.id === namespacedInputId) return false
        return isExecutableNode(n)
      })

      if (toRun.length === 0) continue

      const results = await Promise.allSettled(
        toRun.map(async (subNode) => {
          // If this is a nested sub-workflow, pass through the cycle detection
          if (subNode.type === "sub-workflow") {
            return executeSubWorkflow(subNode, ctx, childExecutingKeys, depth + 1)
          }

          const { nodes: latestNodes, edges: latestEdges } = runGraph()
          // R5: a feeder of a video-fed Speaker View is refused here, before it
          // charges, when its video exists and the clip's own facts refuse it.
          await speakerViewDispatchGate({
            node: subNode,
            nodes: namespacedNodes,
            edges: namespacedEdges,
            sourceReady,
            urlOf: (id) => speakerViewVideoUrl(id, latestNodes, latestEdges),
            measure,
          })
          const expanded = planFanOut(
            getListFanOutForNode(subNode, latestNodes, latestEdges),
            subNode.type ?? "",
            // As it runs: a wired Provider makes a several-model image run one model.
            withWiredSettings(subNode, latestNodes, latestEdges).data as Record<string, unknown>,
          )

          if (expanded) {
            return executeNodeForList(subNode, expanded.items, ctx, expanded)
          }
          return executeNode(subNode, ctx)
        }),
      )

      for (const [i, r] of results.entries()) if (r.status === "fulfilled") finished.add(toRun[i]!.id)

      // Count all fulfilled results before checking for failures
      completedCount += results.filter((r) => r.status === "fulfilled").length
      const firstRejection = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined
      if (firstRejection) {
        throw firstRejection.reason
      }

      updateNodeData(node.id, {
        subWorkflowProgress: {
          currentNode: (toRun[toRun.length - 1]?.data as Record<string, unknown>)?.label as string ?? "",
          completed: completedCount,
          total: totalNodes,
        },
      })
    }

    // 6. Extract outputs from the namespaced output node (read from final store state, not stale original)
    const namespacedOutputId = `${prefix}${outputNode.id}`
    const outputResults: Record<string, string> = {}

    const finalState = useWorkflowStore.getState()
    const finalOutputNode = finalState.nodes.find((n) => n.id === namespacedOutputId)
    // The route graph found `outputNode` as a sub-workflow-output, and its namespaced copy keeps that type.
    const finalOutputData = (nodeOf(finalOutputNode, "sub-workflow-output") ?? nodeOf(outputNode, "sub-workflow-output"))?.data
    if (!finalOutputData) throw new Error("Route input/output nodes not found in referenced workflow")

    for (const port of finalOutputData.ports) {
      // Find the edge that connects to this output port in the namespaced graph
      const incomingEdge = finalState.edges.find(
        (e) => e.target === namespacedOutputId && e.targetHandle === port.id,
      )
      if (!incomingEdge) continue

      const sourceNode = finalState.nodes.find((n) => n.id === incomingEdge.source)
      if (!sourceNode) continue

      const output = extractNodeOutput(sourceNode, incomingEdge.sourceHandle ?? undefined)
      if (output) {
        outputResults[port.id] = output
      }
    }

    // Build generatedResults for the visible output
    const visiblePortId = data.routeSnapshot.visibleOutputPortId
    const visibleOutput = outputResults[visiblePortId]
    const generatedResults = visibleOutput
      ? [{ url: visibleOutput, timestamp: new Date().toISOString(), jobId: "" }]
      : []

    // 7. Update the parent node with results
    updateNodeData(node.id, {
      executionStatus: "completed",
      errorMessage: undefined,
      outputResults,
      generatedResults,
      activeResultIndex: 0,
      subWorkflowProgress: { currentNode: "", completed: totalNodes, total: totalNodes },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Sub-workflow execution failed"
    updateNodeData(node.id, {
      executionStatus: "failed",
      errorMessage: msg,
      ...caughtErrorWords(err),
      subWorkflowProgress: undefined,
    })
    throw err
  } finally {
    // 8. Clean up — remove all namespaced nodes and edges
    const { nodes: allNodes, edges: allEdges } = runGraph()
    useWorkflowStore.setState({
      nodes: allNodes.filter((n) => !n.id.startsWith(prefix)),
      edges: allEdges.filter((e) => !e.id.startsWith(prefix)),
    })
  }
}
