/**
 * A run whose graph makes a choice a model is not offered right now
 * (lib/route-choices.ts): refused before anything runs or is held, with the
 * refusal its node's admission would give (`route_cannot_take_request`,
 * `choice_not_offered`, naming the choice and the node). Never changed to
 * another value.
 *
 * Each node is read as its run's admission will read it: the request its run
 * sends (built by the run's own builder, `videoNodeRunOf`, from the node's
 * settings with the run's values and the ones other nodes give it on them), every unset
 * setting filled as admission fills it (`routeRequestSettings`), and what is
 * wired into it (`routeChoiceWiringOfNode`), judged by the ONE reading
 * admission shares (`routeChoiceAskOf`, `@nodaro/render-rules`
 * route-choices.ts): on a generation lane its inputs, mode, size, length,
 * shape, sound, reference mode and draft; on every other lane its mode. A node
 * no run builder covers is read by its type (`nodeRouteChoiceAsk`: Generate
 * Video Pro by its first clip's mode and the clip lengths its plan states, a
 * finalize by its 1080p). Only a value a mapped node has once it has run is
 * left to the node's own admission, which refuses it before its hold
 * (ee/billing/video-route-admission.ts).
 *
 * A run of a model served only by a route (lib/route-only-gate.ts) is judged
 * here too, before any choice: a node whose hold would be refused (a step the
 * model is not run on, a setting its route request has no field for) refuses
 * the run with that same refusal (`step_not_offered`, `setting_not_offered`),
 * read from the job and the request its run holds under
 * ({@link nodeRouteOnlyRefusal}). Pure, and asked whatever is hidden.
 *
 * Asked by the orchestrator for every run (the nodes it executes, every graph
 * it nests, every component it runs), by every estimate, and up front by every
 * lane that starts or continues an app run, beside the choices the app left
 * out at publish (`__tests__/app-left-out-choice-sites.test.ts`).
 */
import type { FastifyReply } from "fastify"
import {
  hiddenRouteChoiceOf,
  isRouteOnlyModel,
  nodeRouteChoiceAsk,
  nodeRouteRequestSettings,
  offeredAppInputOptions,
  routeChoiceAskOf,
  routeChoiceRunModelOfNode,
  routeChoiceWiringOfNode,
  wiringSendsPicture,
  routedPriceHeadOf,
  routeOnlyModelIds,
  routeRequestVoiced,
  type HiddenRouteChoice,
  type RouteChoiceAsk,
  type RouteChoiceWiring,
} from "@nodaro/render-rules"
import { canonicalExposedFieldKey } from "@nodaro/shared/apps"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { imageFormatInputOf, resolveNormalizedImageGen } from "@nodaro/shared/credits"
import { videoRunsHdr } from "@nodaro/shared/models"
import { SETTINGS_INPUT_CONSUMERS, withRunOverrides, wiredSettingsOf } from "@nodaro/shared/nodes"
import { routeChoicesNow, type RouteChoicesNow } from "./route-choices.js"
import { routeOnlyHoldRefusal, type RouteOnlySendMedia } from "./route-only-gate.js"
import { videoNodeRunOf, type VideoNodeRun } from "./video-run-levers.js"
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

/** A node as its run reads it: its settings with the wired ones on them, what is wired into it, and the video request its run's builder sends (none for a node no builder covers). */
interface NodeAsRun {
  readonly id: string | undefined
  readonly type: string
  readonly data: Record<string, unknown>
  readonly edges: ReadonlyArray<{ readonly source: string | undefined; readonly target: string; readonly targetHandle: string | null }>
  readonly wiring: RouteChoiceWiring
  readonly run: VideoNodeRun | undefined
}

const NO_EDGES: NonNullable<RouteChoiceGraph["edges"]> = []
function readGraph({ nodes, edges: drawn }: RouteChoiceGraph) {
  const edges = (drawn ?? NO_EDGES).flatMap((e) => (typeof e.target === "string" ? [{ source: e.source ?? undefined, target: e.target, targetHandle: e.targetHandle ?? null }] : []))
  return { ids: new Set(nodes.flatMap((n) => (n.id ? [n.id] : []))), edges, asWired: wiredSettingsOf(nodes, edges) }
}
/** What every node of a graph is read with. An estimate asks it of each node in turn: the same arrays are the same graph. */
const graphsRead = new WeakMap<object, WeakMap<object, ReturnType<typeof readGraph>>>()
function readOnce(graph: RouteChoiceGraph): ReturnType<typeof readGraph> {
  const byEdges = graphsRead.get(graph.nodes) ?? new WeakMap<object, ReturnType<typeof readGraph>>()
  graphsRead.set(graph.nodes, byEdges)
  const read = byEdges.get(graph.edges ?? NO_EDGES) ?? readGraph(graph)
  byEdges.set(graph.edges ?? NO_EDGES, read)
  return read
}

function nodeAsRun(node: GraphNode, graph: RouteChoiceGraph): NodeAsRun | null {
  const type = node.type ?? undefined
  if (!type) return null
  const { ids, edges, asWired } = readOnce(graph)
  const data = (asWired({ id: node.id, type, data: node.data ?? {} }).data ?? {}) as Record<string, unknown>
  const wiring = routeChoiceWiringOfNode({ id: node.id, type, data }, edges, ids)
  const run = videoNodeRunOf(type, data, {
    hasStartFrame: wiring.firstFrame === true,
    hasEndFrame: wiring.lastFrame === true,
    hasImageRefs: (wiring.referenceImages ?? 0) > 0,
    sendsPicture: wiringSendsPicture(wiring),
  })
  return { id: node.id, type, data, edges, wiring, run }
}

/** What a node's run asks, and of which model: null for a node whose run no route may take. */
export function nodeRunRouteChoiceAsk(node: GraphNode, graph: RouteChoiceGraph): { readonly model: string; readonly ask: RouteChoiceAsk } | null {
  const at = nodeAsRun(node, graph)
  if (!at) return null
  const { type, data, wiring, run } = at
  if (!run) {
    const model = routeChoiceRunModelOfNode(type, data)
    return model ? { model, ask: nodeRouteChoiceAsk(type, data, wiring) } : null
  }
  const model = routedPriceHeadOf(run.provider)?.model
  if (!model) return null
  const levers = run.levers
  // The frames as the run seats them (a lone end frame moves to the start on a model that takes none alone).
  const seated = { ...wiring, firstFrame: run.startFrame, lastFrame: run.endFrame }
  return {
    model,
    ask: routeChoiceAskOf({
      model,
      lane: run.jobType,
      wiring: seated,
      referenceTaskType: levers.referenceTaskType,
      draft: levers.draft,
      voiced: routeRequestVoiced(data),
      settings: nodeRouteRequestSettings(model, { ...levers, dialogue: data.dialogue, characterVoices: data.characterVoices }, wiringSendsPicture(seated)),
    }),
  }
}

/**
 * The job a node's run is held under, for the nodes no video run builder
 * covers whose job a model served only by a route may run on
 * (services/workflow-engine/payload-builder.ts): Generate Image and a Scene
 * hold a `generate-image` job, Modify Image an `image-to-image` one. Every
 * other node is a step of its own (a lip sync, an extend, an edit, a Generate
 * Video Pro, a character's picture), held under a job no such model runs on.
 */
const ROUTE_ONLY_IMAGE_NODE_JOBS: Readonly<Record<string, "generate-image" | "image-to-image">> = {
  "generate-image": "generate-image",
  scene: "generate-image",
  "modify-image": "image-to-image",
}

/** The picture-model settings a node's run sends, snapped as its payload snaps them (`resolveNormalizedImageGen`), with its mask and the picture it edits. */
function imageRunInput(at: NodeAsRun, model: string): Record<string, unknown> {
  // A Scene sends its prompt, its references and its ratio: nothing a route request cannot carry.
  if (at.type === "scene") return {}
  const d = at.data
  // A mask wired into the node (the input resolver hands any `mask` wire over as the run's mask), else the one stored on it.
  const maskUrl = at.edges.some((e) => e.target === at.id && e.targetHandle === "mask") ? "wired" : d.maskUrl
  const n = resolveNormalizedImageGen({
    provider: model,
    aspectRatio: d.aspectRatio,
    resolution: d.resolution,
    quality: d.quality,
    background: d.background,
    ...imageFormatInputOf(d),
    refCount: 0,
    swapToI2i: false,
    imageSetCount: d.imageSetCount,
    imageSetMasked: Boolean(maskUrl),
  })
  return {
    quality: n.quality,
    background: n.background,
    outputFormat: n.outputFormat,
    gifFrames: n.gifFrames,
    gifFrameDurationMs: n.gifFrameDurationMs,
    svgLevel: n.svgLevel,
    imageSetCount: n.imageSetCount,
    seed: d.seed,
    maskUrl,
    ...(at.type === "generate-image" ? { baseImageUrl: d.baseImageUrl } : {}),
  }
}

/**
 * The refusal the hold of a node's run would give, when it runs a model
 * served only by a route and its route request cannot carry the run
 * (lib/route-only-gate.ts, the gate every hold asks): the job its run is held
 * under (the video run builder's, else {@link ROUTE_ONLY_IMAGE_NODE_JOBS},
 * else a step of its own) and the request it sends (its levers, its picture
 * settings, its mask). Null for any other node: a parameter node (a Provider
 * names a model, never runs it), a node of another model, a run its route
 * carries. Its `identifier` is the model, as a hidden choice's is.
 */
export function nodeRouteOnlyRefusal(node: GraphNode, graph: RouteChoiceGraph): RouteCannotTakeRequestError | null {
  if (!node.type || PARAMETER_NODE_TYPES.has(node.type)) return null
  // Only a node that names such a model, or one a wired Provider can set the model of, can run one: nothing else is read.
  if (!isRouteOnlyModel((node.data as { provider?: unknown } | null | undefined)?.provider) && !Object.hasOwn(SETTINGS_INPUT_CONSUMERS, node.type)) return null
  const at = nodeAsRun(node, graph)
  if (!at) return null
  const model = at.run?.provider ?? at.data.provider
  if (!isRouteOnlyModel(model)) return null
  if (at.run) {
    // The levers its payload carries, and HDR as the payload sends it (only on a run that makes HDR).
    const input = { ...at.run.levers, ...(videoRunsHdr(model, at.data.dynamicRange) ? { dynamicRange: "hdr" } : {}) }
    return routeOnlyHoldRefusal({ priceId: model, jobType: at.run.jobType, input, media: nodeSendMedia(at) })
  }
  const imageJob = Object.hasOwn(ROUTE_ONLY_IMAGE_NODE_JOBS, at.type) ? ROUTE_ONLY_IMAGE_NODE_JOBS[at.type] : undefined
  if (!imageJob) return routeOnlyHoldRefusal({ priceId: model, jobType: at.type, input: {} })
  return routeOnlyHoldRefusal({ priceId: model, jobType: imageJob, input: imageRunInput(at, model) })
}

const listed = (v: unknown): boolean => Array.isArray(v) && v.some((u) => typeof u === "string" && u.length > 0)

/** What a node's run sends to hear and to see: its seated frames, its wired references and any the node holds itself. */
function nodeSendMedia(at: NodeAsRun): RouteOnlySendMedia {
  const { wiring, data, run } = at
  return {
    audio: (wiring.referenceAudios ?? 0) > 0 || listed(data.referenceAudioUrls),
    visual: run?.startFrame === true || run?.endFrame === true || (wiring.referenceImages ?? 0) > 0 || (wiring.referenceVideos ?? 0) > 0
      || listed(data.referenceImageUrls) || listed(data.referenceVideoUrls),
  }
}

/** The refusal of the first judged node of the first graph whose run of a model served only by a route its route cannot carry; null when none. Nothing is read while the catalog marks no such model. */
export function routeOnlyGraphRefusal(graphs: RouteChoiceGraph | ReadonlyArray<RouteChoiceGraph>): RouteCannotTakeRequestError | null {
  if (routeOnlyModelIds().length === 0) return null
  for (const graph of Array.isArray(graphs) ? (graphs as ReadonlyArray<RouteChoiceGraph>) : [graphs as RouteChoiceGraph]) {
    for (const node of graph.judge ?? graph.nodes) {
      const refusal = nodeRouteOnlyRefusal(node, graph)
      if (refusal) return refusal
    }
  }
  return null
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
 * A run's refusal before anything runs: {@link routeOnlyGraphRefusal}, then
 * {@link hiddenRouteChoiceGraphRefusal} with the choices read now
 * (lib/route-choices.ts). `more` loads further graphs the run reaches (the
 * components it runs), read only when the graphs given are not refused and
 * something is hidden or the catalog marks a model served only by a route.
 */
export async function hiddenRouteChoiceRunRefusal(
  graphs: ReadonlyArray<RouteChoiceGraph>,
  more?: () => Promise<ReadonlyArray<RouteChoiceGraph>>,
): Promise<RouteCannotTakeRequestError | null> {
  const routeOnly = routeOnlyGraphRefusal(graphs)
  if (routeOnly) return routeOnly
  const choices = await routeChoicesNow()
  const hidden = Object.keys(choices.byModel).length > 0
  const given = hidden ? hiddenRouteChoiceGraphRefusal(graphs, choices) : null
  if (given) return given
  if (!more || (!hidden && routeOnlyModelIds().length === 0)) return null
  const reached = await more()
  return routeOnlyGraphRefusal(reached) ?? (hidden ? hiddenRouteChoiceGraphRefusal(reached, choices) : null)
}

/**
 * Answer an app run whose version's graph, with `inputOverrides` on its nodes
 * as the run merges them, has a node whose run of a model served only by a
 * route its route cannot carry, or makes a hidden choice: its refusal (422) is
 * sent and true is returned; false (nothing sent) otherwise. `routeName` names
 * the lane in the server log.
 */
export async function refuseIfHiddenRouteChoice(
  reply: FastifyReply,
  version: { readonly snapshot_nodes?: unknown; readonly snapshot_edges?: unknown },
  inputOverrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | null | undefined,
  routeName: string,
): Promise<boolean> {
  const snapshot = (Array.isArray(version.snapshot_nodes) ? version.snapshot_nodes : []) as ReadonlyArray<{ id: string; type?: string | null; data?: unknown }>
  const nodes = snapshot.map((n) => ({ id: n.id, type: n.type ?? undefined, data: (n.data ?? {}) as Record<string, unknown> }))
  const edges = (Array.isArray(version.snapshot_edges) ? version.snapshot_edges : []) as ReadonlyArray<GraphEdge>
  const graph = { nodes: withRunOverrides(nodes, inputOverrides ?? undefined), edges }
  const routeOnly = routeOnlyGraphRefusal(graph)
  if (routeOnly) return replyIfRouteRefused(reply, routeOnly, routeName)
  const choices = await routeChoicesNow()
  if (Object.keys(choices.byModel).length === 0) return false
  const refusal = hiddenRouteChoiceGraphRefusal(graph, choices)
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
