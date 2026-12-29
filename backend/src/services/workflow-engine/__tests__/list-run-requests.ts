/** What the server sends for each run of one node of a canvas, through the engine's own planning, routing and request building. */
import { bypassTeleports, carriedFieldMappings, isTeleportNodeType } from "@nodaro/render-rules"
import { applySettingsInput, SETTINGS_INPUT_CONSUMERS, withWiredSettings } from "@nodaro/shared/nodes"
import { applyHandleInputOverride } from "@nodaro/shared/apps"
import { planFanOut } from "@nodaro/shared/workflow"

import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"
import * as inline from "../inline-executor.js"
import { getListFanOutForNode, resolveNodeInputs } from "../input-resolver.js"
import { buildSyncHttpBody, SYNC_HTTP_NODES } from "../node-executor.js"
import { heldOutputOf } from "../output-extractor.js"
import { buildNodeRefMap, buildPayload } from "../payload-builder.js"
import { NODE_MAPPABLE_FIELDS, resolveFieldMappings } from "../resolve-field-mappings.js"
import { seededFromSavedData } from "../saved-data.js"
import { buildScene3DHttpBody, isScene3DAuthoringType } from "../scene3d-http.js"
import type { NodeExecutionState, OrchestratorContext, SimpleEdge, SimpleNode } from "../types.js"

interface Canvas {
  readonly nodes: readonly { readonly id: string; readonly type: string; readonly data: Record<string, unknown>; readonly parentId?: string }[]
  readonly edges: readonly { readonly id?: string; readonly source: string; readonly target: string; readonly sourceHandle?: string | null; readonly targetHandle?: string | null; readonly data?: Record<string, unknown> }[]
}

/** One run: the request it sends and the id it is charged under, or what a step without a request makes, or why it is refused. */
export interface ServerRun {
  readonly body?: Record<string, unknown>
  readonly charged?: string
  readonly makes?: unknown
  readonly refused?: string
}

const CTX = { userId: "user", executionId: "run", workflowId: null, triggerType: "manual" } as unknown as OrchestratorContext

type Step = (node: SimpleNode, inputs: ReturnType<typeof resolveNodeInputs>, edges: SimpleEdge[], nodes: SimpleNode[], states: Record<string, NodeExecutionState>, row?: number) => unknown
/** The steps the engine runs by itself. Webhook Output posts what it reads, so it is not among them. */
const STEPS: Readonly<Record<string, Step>> = {
  "combine-text": (node, _inputs, edges, nodes, states) => inline.executeCombineText(node, edges, nodes, states),
  "split-text": (node, inputs, edges, nodes, states) => inline.executeSplitText(node, inputs, edges, nodes, states),
  "extract-field": (node, _inputs, edges, nodes, states) => inline.executeExtractField(node, edges, nodes, states),
  "json-process": (node, _inputs, edges, nodes, states, row) => inline.executeJsonProcess(node, edges, nodes, states, row),
  "filter-list": (node, _inputs, edges, nodes, states) => inline.executeFilterList(node, edges, nodes, states),
  deduplicate: (node, _inputs, edges, nodes, states) => inline.executeDeduplicateList(node, edges, nodes, states),
  "merge-lists": (node, _inputs, edges, nodes, states) => inline.executeMergeLists(node, edges, nodes, states),
  "sort-list": (node, _inputs, edges, nodes, states) => inline.executeSortList(node, edges, nodes, states),
  selector: (node, _inputs, edges, nodes, states) => inline.executeSelector(node, edges, nodes, states),
  composite: (node, _inputs, edges, nodes, states, row) => inline.executeComposite(node, edges, nodes, states, row),
  preview: (node, _inputs, edges, nodes, states) => inline.executePreview(node, edges, nodes, states),
  router: (node, _inputs, edges, nodes, states, row) => inline.executeRouter(node, edges, nodes, states, undefined, row),
}

/** The states a run of this node alone finds: every other node as it was saved, the Teleports by what enters them. */
function statesOf(nodes: SimpleNode[], edges: SimpleEdge[], asked: string): Record<string, NodeExecutionState> {
  const states: Record<string, NodeExecutionState> = {}
  for (const node of nodes) {
    if (node.id === asked || node.type === "group" || node.type === "collect" || node.type === "sticky-note") continue
    if (isTeleportNodeType(node.type) && node.data.skipped !== true) states[node.id] = { status: "completed", output: inline.executeTeleporterPassthrough(node, resolveNodeInputs(node, edges, states, nodes)) }
    else states[node.id] = seededFromSavedData(heldOutputOf(node))
  }
  return states
}

/** What a component's ports are handed: the wires' own values, before a port falls back to its panel. */
function portsOf(node: SimpleNode, inputs: ReturnType<typeof resolveNodeInputs>): Record<string, Record<string, unknown>> {
  const ports: Record<string, Record<string, unknown>> = {}
  for (const handle of (node.data.componentMetadata as { inputs: Array<Parameters<typeof applyHandleInputOverride>[1]> }).inputs) {
    const value = inputs.componentInputMap?.[handle.id]
    if (value !== undefined) applyHandleInputOverride(ports, handle, value)
  }
  return ports
}

function runOf(asked: SimpleNode, inputs: ReturnType<typeof resolveNodeInputs>, edges: SimpleEdge[], nodes: SimpleNode[], states: Record<string, NodeExecutionState>, row?: number, readsScenes = false): ServerRun {
  const step = STEPS[asked.type]
  const fields = NODE_MAPPABLE_FIELDS[asked.type]
  let data = fields?.length ? resolveFieldMappings(asked.data, states, nodes, inputs.prompt, fields, asked.id, edges, row) : asked.data
  if (SETTINGS_INPUT_CONSUMERS[asked.type]) data = applySettingsInput(asked.type, asked.id, data, edges, (id) => nodes.find((n) => n.id === id)?.type).data
  const node = { ...asked, data }
  if (step) return { makes: step(node, inputs, edges, nodes, states, row) }
  if (node.type === "component") return { body: { inputOverrides: portsOf(node, inputs) } }
  if (readsScenes && isScene3DAuthoringType(node.type)) return { body: buildScene3DHttpBody(node, inputs, CTX, { nodes, edges, nodeStates: states, authoredData: asked.data, listRow: row }) }
  if (SYNC_HTTP_NODES.has(node.type)) return { body: buildSyncHttpBody(node, inputs, CTX, undefined, buildNodeRefMap(node.id, { nodes, edges, nodeStates: states }, undefined, row), [], asked.data) }
  const { payload, modelIdentifier } = buildPayload(node, "job", inputs, undefined, { nodes, edges, nodeStates: states, authoredData: asked.data, listRow: row })
  return { body: payload, charged: modelIdentifier }
}

/**
 * Every run of the node, in order. `readsScenes`: a 3D scene's request as its own builder
 * writes it; the answers kept from before were read off the plain one.
 */
export function serverRunsOf(canvas: Canvas, asked: string, readsScenes = false): ServerRun[] {
  const nodes = [...carriedFieldMappings(canvas.nodes as unknown as SimpleNode[], canvas.edges as unknown as SimpleEdge[])]
  const edges = bypassTeleports(nodes, canvas.edges as unknown as SimpleEdge[]) as SimpleEdge[]
  const node = nodes.find((n) => n.id === asked)!
  const states = statesOf(nodes, edges, asked)
  const plan = planFanOut(getListFanOutForNode(node, edges, states, nodes), node.type, withWiredSettings(node, nodes, edges).data)
  return (plan?.items ?? [undefined]).map((_, k) => {
    try {
      const inputs = plan ? resolveFanOutIterationInputs(node, plan, k, edges, states, nodes) : resolveNodeInputs(node, edges, states, nodes)
      return runOf(node, inputs, edges, nodes, states, plan?.rows[k], readsScenes)
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) }
    }
  })
}

/** What the wires hand a step that folds a whole list into one run. */
export function foldedBy(canvas: Canvas, asked: string): readonly string[] {
  const nodes = canvas.nodes as unknown as SimpleNode[]
  const edges = canvas.edges as unknown as SimpleEdge[]
  return resolveNodeInputs(nodes.find((n) => n.id === asked)!, edges, statesOf(nodes, edges, asked), nodes).inputs ?? []
}
