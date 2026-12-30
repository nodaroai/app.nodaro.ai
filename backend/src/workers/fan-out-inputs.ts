import { REPEAT_PLACEHOLDER, decodeProviderItem, fanOutTextFeedsPrompt, type FanOutPlan } from "@nodaro/shared/workflow"
import { isOnlyForAFile } from "@nodaro/render-rules"
import { resolveNodeInputs } from "../services/workflow-engine/input-resolver.js"
import type {
  SimpleNode,
  SimpleEdge,
  NodeExecutionState,
  ResolvedInputs,
} from "../services/workflow-engine/types.js"
import { overrideInputWithListItem } from "./list-item-override.js"

/**
 * The inputs of ONE fan-out iteration — the single place the orchestrator turns
 * "iteration k of this plan" into resolved inputs, so the pairing rules are
 * testable without a queue, a database or a provider.
 *
 *   - every wire is resolved on the iteration's ROW (`plan.rows[k]`), not on its
 *     iteration number: with Repeat xN the copies of a row share that row, a row
 *     the driving list skipped (empty cell) keeps its number for the others, and an
 *     iteration that no list makes has none. A file lands there, on its own input;
 *   - the words of the driving item are then the run's prompt, where the handle the
 *     driving list is wired to (`plan.targetHandle`) feeds it.
 *
 * Repeat / provider sentinels carry no value — the normal upstream inputs stand.
 */
export function resolveFanOutIterationInputs(
  node: SimpleNode,
  plan: FanOutPlan,
  k: number,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
): ResolvedInputs {
  const inputs = resolveNodeInputs(node, edges, nodeStates, allNodes, triggerData, plan.rows[k], plan.wireIds)
  const item = plan.items[k]
  if (item === REPEAT_PLACEHOLDER) return inputs
  // Provider-fanout sentinel — the provider swap happens at the executeNode call
  // site; here we just avoid touching prompt/media inputs.
  if (decodeProviderItem(item) !== undefined) return inputs
  if (sceneGivesOnlyItsPicture(node, plan, k, inputs, edges, allNodes)) return inputs
  overrideInputWithListItem(inputs, item, { nodeType: node.type, targetHandle: plan.targetHandle })
  return inputs
}

/**
 * A script's Images on an input for a file, beside other words for the prompt: the
 * scene gives its picture, and the run's words are the other's. A list that counts
 * the runs with it is above a typed prompt, as the driving list's own words are.
 */
function sceneGivesOnlyItsPicture(node: SimpleNode, plan: FanOutPlan, k: number, inputs: ResolvedInputs, edges: readonly SimpleEdge[], nodes: readonly SimpleNode[]): boolean {
  const drivingWires = plan.wireIds ?? []
  const wire = edges.find(({ id }) => id === drivingWires.at(-1))
  if (!wire || !isOnlyForAFile(node.type, wire.targetHandle) || nodes.find(({ id }) => id === wire.source)?.type !== "generate-script") return false
  // The resolver gave the prompt the scene's own words: no other wire brings this run any.
  if (!inputs.prompt || inputs.prompt === plan.items[k]) return false
  const words = edges.filter(({ id, targetHandle }) => drivingWires.includes(id) && fanOutTextFeedsPrompt(node.type, targetHandle) && !isOnlyForAFile(node.type, targetHandle))
  if (words.length > 0) inputs.overridePrompt = inputs.prompt
  return true
}
