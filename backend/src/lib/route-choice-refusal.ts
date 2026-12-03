/**
 * A run whose graph makes a choice a model is not offered right now
 * (lib/route-choices.ts): refused before anything runs or is held, with the
 * refusal its node's admission would give (`route_cannot_take_request`,
 * `choice_not_offered`, naming the choice and the node). Never changed to
 * another value.
 *
 * Each node is read as its run's admission will read it: the request its run
 * sends (built by the run's own builder, `videoNodeRunOf`, from the node's
 * settings with the run's values and its wired settings on them), every unset
 * setting filled as admission fills it (`routeRequestSettings`), and what is
 * wired into it (`routeChoiceWiringOfNode`), judged by the ONE reading
 * admission shares (`routeChoiceAskOf`, `@nodaro/render-rules`
 * route-choices.ts): on a generation lane its inputs, mode, size, length,
 * shape, sound, reference mode and draft; on every other lane its mode. A node
 * no run builder covers is read by its type (`nodeRouteChoiceAsk`: Generate
 * Video Pro by its first clip's mode and the clip lengths its plan states, a
 * finalize by its 1080p). Only a value a field mapping writes at run time is
 * left to the node's own admission, which refuses it before its hold
 * (ee/billing/video-route-admission.ts).
 *
 * Asked by the orchestrator for every run (the nodes it executes, every graph
 * it nests, every component it runs), by every estimate, and up front by every
 * lane that starts or continues an app run, beside the choices the app left
 * out at publish (`__tests__/app-left-out-choice-sites.test.ts`).
 */
import type { FastifyReply } from "fastify"
import {
  hiddenRouteChoiceOf,
  nodeRouteChoiceAsk,
  nodeRouteRequestSettings,
  offeredAppInputOptions,
  routeChoiceAskOf,
  routeChoiceRunModelOfNode,
  routeChoiceWiringOfNode,
  routedPriceHeadOf,
  routeRequestVoiced,
  type HiddenRouteChoice,
  type RouteChoiceAsk,
} from "@nodaro/render-rules"
import { canonicalExposedFieldKey } from "@nodaro/shared/apps"
import { withRunOverrides, withWiredSettings } from "@nodaro/shared/nodes"
import { routeChoicesNow, type RouteChoicesNow } from "./route-choices.js"
import { videoNodeRunOf } from "./video-run-levers.js"
import { hiddenChoiceRefusal, replyIfRouteRefused, type RouteCannotTakeRequestError } from "./video-route-refusal.js"

type GraphNode = { readonly id?: string; readonly type?: string | null; readonly data?: unknown }
type GraphEdge = { readonly source?: string | null; readonly target?: string | null; readonly targetHandle?: string | null }

/** A graph a run executes, as the choices read it. */
export interface RouteChoiceGraph {
  readonly nodes: ReadonlyArray<GraphNode>
  readonly edges?: ReadonlyArray<GraphEdge> | null
  /** The nodes judged (default: every node); the rest only feed their wiring and wired settings. */
  readonly judge?: ReadonlyArray<GraphNode>
}

/** What a node's run asks, and of which model: null for a node whose run no route may take. */
export function nodeRunRouteChoiceAsk(node: GraphNode, graph: RouteChoiceGraph): { readonly model: string; readonly ask: RouteChoiceAsk } | null {
  const type = node.type ?? undefined
  if (!type) return null
  const ids = new Set(graph.nodes.flatMap((n) => (n.id ? [n.id] : [])))
  const edges = (graph.edges ?? []).flatMap((e) => (typeof e.target === "string" ? [{ source: e.source ?? undefined, target: e.target, targetHandle: e.targetHandle ?? null }] : []))
  const data = (withWiredSettings({ id: node.id, type, data: node.data ?? {} }, graph.nodes, edges).data ?? {}) as Record<string, unknown>
  const wiring = routeChoiceWiringOfNode({ id: node.id, type, data }, edges, ids)
  const run = videoNodeRunOf(type, data, { hasStartFrame: wiring.firstFrame === true, hasEndFrame: wiring.lastFrame === true, hasImageRefs: (wiring.referenceImages ?? 0) > 0 })
  if (!run) {
    const model = routeChoiceRunModelOfNode(type, data)
    return model ? { model, ask: nodeRouteChoiceAsk(type, data, wiring) } : null
  }
  const model = routedPriceHeadOf(run.provider)?.model
  if (!model) return null
  const levers = run.levers
  return {
    model,
    ask: routeChoiceAskOf({
      model,
      lane: run.jobType,
      // The frames as the run seats them (a lone end frame moves to the start on a model that takes none alone).
      wiring: { ...wiring, firstFrame: run.startFrame, lastFrame: run.endFrame },
      referenceTaskType: levers.referenceTaskType,
      draft: levers.draft,
      voiced: routeRequestVoiced(data),
      settings: nodeRouteRequestSettings(model, { ...levers, dialogue: data.dialogue, characterVoices: data.characterVoices }),
    }),
  }
}

/** The refusal of the first judged node of the first graph that makes a hidden choice; null when none does. Nothing is read where nothing is hidden. */
export function hiddenRouteChoiceGraphRefusal(graphs: RouteChoiceGraph | ReadonlyArray<RouteChoiceGraph>, choices: RouteChoicesNow): RouteCannotTakeRequestError | null {
  if (Object.keys(choices.byModel).length === 0) return null
  for (const graph of Array.isArray(graphs) ? (graphs as ReadonlyArray<RouteChoiceGraph>) : [graphs as RouteChoiceGraph]) {
    for (const node of graph.judge ?? graph.nodes) {
      const asked = nodeRunRouteChoiceAsk(node, graph)
      if (!asked || !choices.mayHide(asked.model)) continue
      const choice: HiddenRouteChoice | null = hiddenRouteChoiceOf(choices.hiddenFor(asked.model), asked.ask)
      if (choice) return hiddenChoiceRefusal(asked.model, choice)
    }
  }
  return null
}

/**
 * {@link hiddenRouteChoiceGraphRefusal} with the choices read now (lib/route-choices.ts).
 * `more` loads further graphs the run reaches (the components it runs), read
 * only when something is hidden and the graphs given make no hidden choice.
 */
export async function hiddenRouteChoiceRunRefusal(
  graphs: ReadonlyArray<RouteChoiceGraph>,
  more?: () => Promise<ReadonlyArray<RouteChoiceGraph>>,
): Promise<RouteCannotTakeRequestError | null> {
  const choices = await routeChoicesNow()
  if (Object.keys(choices.byModel).length === 0) return null
  return hiddenRouteChoiceGraphRefusal(graphs, choices) ?? (more ? hiddenRouteChoiceGraphRefusal(await more(), choices) : null)
}

/**
 * Answer an app run whose version's graph, with `inputOverrides` on its nodes
 * as the run merges them, makes a hidden choice: its refusal (422) is sent and
 * true is returned; false (nothing sent) when it makes none. `routeName` names
 * the lane in the server log.
 */
export async function refuseIfHiddenRouteChoice(
  reply: FastifyReply,
  version: { readonly snapshot_nodes?: unknown; readonly snapshot_edges?: unknown },
  inputOverrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | null | undefined,
  routeName: string,
): Promise<boolean> {
  const choices = await routeChoicesNow()
  if (Object.keys(choices.byModel).length === 0) return false
  const snapshot = (Array.isArray(version.snapshot_nodes) ? version.snapshot_nodes : []) as ReadonlyArray<{ id: string; type?: string | null; data?: unknown }>
  const nodes = snapshot.map((n) => ({ id: n.id, type: n.type ?? undefined, data: (n.data ?? {}) as Record<string, unknown> }))
  const edges = (Array.isArray(version.snapshot_edges) ? version.snapshot_edges : []) as ReadonlyArray<GraphEdge>
  const refusal = hiddenRouteChoiceGraphRefusal({ nodes: withRunOverrides(nodes, inputOverrides ?? undefined), edges }, choices)
  return refusal ? replyIfRouteRefused(reply, refusal, routeName) : false
}

/**
 * An app's input fields with each option list narrowed to the values the model
 * its node runs is offered right now (the shared rule, `offeredAppInputOptions`):
 * what MCP `get_app_inputs` serves. The model is the node's saved one, or, when
 * the app also exposes the node's model as an input, any of that input's
 * options: a value is listed while at least one of them can serve it. The
 * model input's own options are listed as they are (nothing is said per
 * model; a run that makes a hidden choice is refused by name). Live: a value
 * the route serves again is listed again, without a republish. A field with no
 * option list, or nothing hidden, is returned as it is. Never mutates.
 */
export function appInputsOffered<F extends { readonly key: string; readonly options?: ReadonlyArray<string | number | boolean> }>(
  fields: ReadonlyArray<F>,
  keyMap: Readonly<Record<string, { readonly nodeId: string; readonly fieldKey: string }>>,
  snapshotNodes: ReadonlyArray<{ readonly id: string; readonly type?: string | null; readonly data?: unknown }> | null | undefined,
  choices: RouteChoicesNow,
): F[] {
  if (Object.keys(choices.byModel).length === 0) return [...fields]
  const byId = new Map((snapshotNodes ?? []).map((n) => [n.id, n]))
  const canonical = (f: F) => {
    const target = keyMap[f.key]
    const node = target ? byId.get(target.nodeId) : undefined
    return target && node ? { target, node, field: canonicalExposedFieldKey(node.type ?? "", target.fieldKey) } : undefined
  }
  // The models an app's user may pick for a node: the options of its exposed model input.
  const modelOptions = new Map<string, ReadonlyArray<string | number | boolean>>()
  for (const f of fields) {
    const at = canonical(f)
    if (at?.field === "provider" && f.options && f.options.length > 0) modelOptions.set(at.target.nodeId, f.options)
  }
  return fields.map((f) => {
    const at = canonical(f)
    if (!f.options || !at) return f
    const options = offeredAppInputOptions(at.node, at.field, f.options, (m) => choices.hiddenFor(m), modelOptions.get(at.target.nodeId))
    return options === f.options ? f : { ...f, options }
  })
}
