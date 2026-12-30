/**
 * The pictures a video node's Run sends, where they are read before it: a
 * picture the run is still to make, and, for a model whose price counts them
 * (MiniMax H3 charges for each one past its fifth), those its prompt, its wired
 * characters and places and the node itself add to those on its wires. They are
 * put together by the Run's own rules (`execute-node.ts`).
 */
import { ENTITY_PICTURE_TYPES, knownPromptMentions, mostPicturesSent, outputMedium, type RunPictures } from "@nodaro/render-rules"
import { oncePerNode, type PricedGraph } from "@/lib/priced-graph"
import { RUN_WAITS_FOR_INPUT } from "@/lib/run-engine"
import { expandWiredCharacterRefsForVideo, resolveVideoPromptMentions } from "@/lib/video-prompt-assembly"
import type { ExtraRef, WorkflowEdge, WorkflowNode } from "@/types/nodes"

/** The address a picture stands at that has none yet. A price counts pictures, it opens none. */
const addressToCome = (picture: string): string => `https://picture.invalid/${encodeURIComponent(picture)}`

/**
 * The graph with the pictures there that a run of `rerunIds` is still to put on the
 * wires into this node: where a wire has none yet (`isBare`), the one a node of the
 * run makes or the user of an app is still to give (`RUN_WAITS_FOR_INPUT`). A node
 * that holds pictures now is taken to make as many again. A character or a place of
 * the run is drawn anew, and the picture it holds goes with the new one.
 */
export function withPicturesToCome(
  nodeId: string,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
  isBare: (wire: WorkflowEdge) => boolean,
): { readonly nodes: readonly WorkflowNode[]; readonly edges: readonly WorkflowEdge[] } {
  const isToCome = ({ id, data }: WorkflowNode) => (id !== nodeId && rerunIds.has(id)) || (data as Record<string, unknown> | undefined)?.[RUN_WAITS_FOR_INPUT] === true
  const pictures = new Map<string, WorkflowNode>()
  const drawn = edges.map((edge) => {
    const source = edge.target === nodeId ? nodes.find((n) => n.id === edge.source) : undefined
    if (!source || !isToCome(source) || outputMedium(source, edge.sourceHandle) !== "image") return edge
    const isEntity = ENTITY_PICTURE_TYPES.has(source.type ?? "")
    if (!isEntity && !isBare(edge)) return edge
    const id = `${source.id} ${isEntity ? "image" : edge.sourceHandle ?? "image"}`
    const picture = { id, position: source.position, data: { label: source.data.label, [isEntity ? "sourceImageUrl" : "url"]: addressToCome(id) } }
    pictures.set(id, { ...picture, type: isEntity ? source.type : "upload-image" } as WorkflowNode)
    return { ...edge, source: id, sourceHandle: isEntity ? edge.sourceHandle : "image" }
  })
  return pictures.size > 0 ? { nodes: [...nodes, ...pictures.values()], edges: drawn } : { nodes, edges }
}

/** So many pictures of a wire that have no address yet: those of a Group, say, that another of its members already has. */
export const picturesToCome = (wire: WorkflowEdge, count: number): string[] =>
  Array.from({ length: count }, (_, i) => addressToCome(`${wire.id} ${i}`))

/** The most prompts asked one by one, a node with a List having one for each row: past them, all they mention stands in one. */
const PROMPTS_ASKED_AT_MOST = 50

/** The pictures of the run of a node that sends the most: the prompts it may run with differ in whom they mention (`knownPromptMentions`). */
const mostSent = oncePerNode((node, { nodes, edges }: PricedGraph): ReturnType<typeof mostPicturesSent> => {
  const { extraRefs, referenceOrder, suppressedCanonicalCharacterIds } = node.data as {
    readonly extraRefs?: readonly ExtraRef[]; readonly referenceOrder?: readonly string[]; readonly suppressedCanonicalCharacterIds?: readonly string[]
  }
  const options = { referenceOrder, suppressedCanonicalCharacterIds, includeWiredEntities: true }
  try {
    const prompts = knownPromptMentions(node, nodes, edges)
    return mostPicturesSent(
      prompts.length > PROMPTS_ASKED_AT_MOST ? [prompts.join("\n")] : prompts,
      expandWiredCharacterRefsForVideo(node.id, nodes, edges),
      (mentions) => resolveVideoPromptMentions(mentions, node.id, nodes, edges, extraRefs, options).additionalUrls,
    )
  } catch {
    // A saved value of another kind than its field's stops the Run that reads it, not the canvas that shows its price.
    return (wired) => wired
  }
})

/** `wired` with the pictures the run adds to it. `fillsStartFrame`: the first of them is the start frame of a run that has none. */
export const picturesSentAtMost = (node: WorkflowNode, graph: PricedGraph, wired: RunPictures, fillsStartFrame: boolean): RunPictures =>
  mostSent(node, graph)(wired, fillsStartFrame)
