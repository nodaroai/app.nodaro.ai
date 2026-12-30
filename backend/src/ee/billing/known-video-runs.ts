/**
 * The runs of a Generate Video whose inputs are all there before the run starts,
 * with the pictures each of them sends: planned, read and composed by the run's
 * own code, so a price counts what the run holds. A video that waits for
 * something, made by the run or filled in before it, has none of these; what it
 * sends at most is `minimax-h3-wired-pictures.ts`.
 */
import { computeNodePrompt } from "@nodaro/prompts/prompt-fields"
import { framesOfVideoRun, mentionsIn, wiresInto, withAddedPictures } from "@nodaro/render-rules"
import { planFanOut, resolveNodeRefs } from "@nodaro/shared/workflow"
import { isSourceNode } from "../../services/workflow-engine/execution-graph.js"
import { getListFanOutForNode, resolveNodeInputs } from "../../services/workflow-engine/input-resolver.js"
import { buildNodeRefMap } from "../../services/workflow-engine/node-ref-map.js"
import { heldOutputOf } from "../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, ResolvedInputs, SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { picturesInHandOrder } from "../../services/workflow-engine/video-reference-pictures.js"
import { wireGraph } from "../../services/workflow-engine/wire-lists.js"
import { resolveFanOutIterationInputs } from "../../workers/fan-out-inputs.js"
import { isToCome, type RunGraph } from "./known-video-wires.js"

/** The pictures one run sends: its frames, and how many beside them. */
export interface SentPictures {
  readonly startFrame: boolean
  readonly endFrame: boolean
  readonly pictures: number
}

/** The part of a graph that a node's inputs and the names in its texts can come from. */
interface Around {
  readonly nodes: SimpleNode[]
  readonly edges: SimpleEdge[]
}

function aroundOf(video: SimpleNode, { nodes, edges }: RunGraph): Around {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const into = wiresInto(edges)
  const { selectedStartFrameNodeId, selectedEndFrameNodeId } = video.data
  const met = new Set<unknown>([video.id, selectedStartFrameNodeId, selectedEndFrameNodeId])
  // The set grows while it is walked.
  for (const id of met) {
    if (typeof id !== "string") continue
    for (const { source } of into(id)) met.add(source)
    if (nodeById.get(id)?.type === "group") for (const member of nodes) if (member.parentId === id) met.add(member.id)
  }
  return { nodes: nodes.filter(({ id }) => met.has(id)), edges: edges.filter(({ target }) => met.has(target)) }
}

/** Whether another node fills in the prompt, which is put in its place before the run is built. */
export function isPromptFilledIn({ data }: SimpleNode, edges: readonly SimpleEdge[]): boolean {
  const { prompt, fieldMappings } = data
  return Boolean((fieldMappings as { readonly prompt?: { readonly sourceNodeId?: unknown } } | undefined)?.prompt?.sourceNodeId)
    || edges.some(({ targetHandle }) => targetHandle === "field-prompt") || (typeof prompt === "string" && prompt.includes("{}"))
}

/** The most rows that are read one by one. */
const RUNS_READ_AT_MOST = 1_000
/** The most characters put together for a video, its runs together, the addresses of their pictures and each node and wire read for a run among them: past them no further run is read. */
const COMPOSED_AT_MOST = 2_000_000

/**
 * What the run on a row sends, or the only run; undefined for one that is not read.
 * `addedBy` gives the pictures a prompt adds, by what it mentions; without it no
 * prompt adds any. Undefined where something of the video is not known yet.
 */
export function knownVideoRuns(video: SimpleNode, graph: RunGraph, addedBy: ((mentions: string) => readonly string[]) | undefined): ((row: number | undefined) => SentPictures | undefined) | undefined {
  if (video.type !== "generate-video") return undefined
  const { nodes, edges } = aroundOf(video, graph)
  if (nodes.some((node) => node.id !== video.id && isToCome(node, graph))) return undefined
  if (isPromptFilledIn(video, edges.filter(({ target }) => target === video.id))) return undefined

  const nodeStates: Record<string, NodeExecutionState> = {}
  for (const node of nodes) {
    const held = node.id === video.id || isSourceNode(node.type) ? undefined : heldOutputOf(node)
    if (held) nodeStates[node.id] = seededFromSavedData(held)
  }
  const plan = planFanOut(getListFanOutForNode(video, edges, nodeStates, nodes), video.type, video.data)
  if (plan && plan.items.length > RUNS_READ_AT_MOST) return undefined
  const runOn = new Map<number | undefined, number>()
  plan?.rows.forEach((row, run) => { if (!runOn.has(row)) runOn.set(row, run) })

  const graphOfRuns = wireGraph(nodes, edges, nodeStates)
  let composed = 0
  const promptOf = (inputs: ResolvedInputs, row: number | undefined): string => {
    const refMap = buildNodeRefMap(video.id, graphOfRuns, undefined, row)
    for (const text of refMap.values()) composed += text.length
    const wired = inputs.prompt && resolveNodeRefs(inputs.prompt, refMap)
    return computeNodePrompt(video.type, video.data, { override: inputs.overridePrompt, wired, refMap, appendWired: true }) ?? ""
  }
  const sentBy = (inputs: ResolvedInputs, row: number | undefined): SentPictures | undefined => {
    const { startFrameUrl, endFrameUrl } = framesOfVideoRun({ start: inputs.startFrameUrl, end: inputs.endFrameUrl, main: inputs.imageUrl, provider: video.data.provider as string | undefined })
    composed += (inputs.prompt?.length ?? 0) + (inputs.overridePrompt?.length ?? 0)
    for (const { url } of inputs.wiredPictures ?? []) composed += url.length
    const prompt = addedBy ? promptOf(inputs, row) : ""
    composed += prompt.length
    const wired = picturesInHandOrder(video, String(video.data.provider), { nodes, edges, nodeStates }, inputs.wiredPictures) ?? inputs.referenceImageUrls
    // An added picture counts the same where it takes the place of a start frame.
    const { references } = withAddedPictures({ startFrame: undefined, references: wired }, addedBy?.(mentionsIn(prompt)) ?? [], false)
    return { startFrame: startFrameUrl !== undefined, endFrame: endFrameUrl !== undefined, pictures: references?.length ?? 0 }
  }
  return (row) => {
    if (composed > COMPOSED_AT_MOST) return undefined
    composed += nodes.length + edges.length
    if (!plan) return sentBy(resolveNodeInputs(video, edges, nodeStates, nodes), undefined)
    const run = runOn.get(row)
    return run === undefined ? undefined : sentBy(resolveFanOutIterationInputs(video, plan, run, edges, nodeStates, nodes), row)
  }
}
