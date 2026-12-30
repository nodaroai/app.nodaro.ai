/**
 * The count of the images a Modify Image run sends, for the canvas: read from
 * the very request the editor's run sends (`modifyImageSourceImages` +
 * `assembleModifyImagePrompt`, exported by the executor so there is one
 * assembly), counted as the route counts it. Kept out of the executor's
 * module so that module never imports the canvas side.
 */
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import type { CharacterDef } from "@nodaro/shared/types"
import { imageToImageSentImages } from "@nodaro/shared/model-catalog"
import { buildNodeRefMap } from "@/lib/node-refs"
import { assembleModifyImagePrompt, modifyImageSourceImages, type ModifyImageTemplates } from "./execute-node"
import { extractNodeOutput } from "./execution-graph"
import { resolveNodeInputs } from "./node-input-resolver"

/**
 * The images a Modify Image run sends, counted as its route counts them
 * (`imageToImageSentImages`: the main image and every reference the run's own
 * assembly attaches, so an attached character, the node's reference image,
 * its attached images and each image a wired Character or Location adds all
 * count), plus one for each row wired into its image input that has made
 * nothing yet, since it sends its image once it has (the first of them stands
 * in for a main image not there yet, which the count already holds). Display
 * only: the route's refusal stays the authority.
 */
export function modifyImageSentImages(
  node: WorkflowNode,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  characterDefinitions: readonly CharacterDef[],
  templates: ModifyImageTemplates = {},
): number {
  const inputs = resolveNodeInputs(node, nodes, edges)
  const { orderedImageUrls, imageUrl } = modifyImageSourceImages(node, inputs)
  const { provider, result } = assembleModifyImagePrompt({
    node,
    nodes,
    edges,
    refMap: buildNodeRefMap(node.id, nodes, edges),
    imageUrl,
    orderedImageUrls,
    wiredPrompt: inputs.prompt,
    characterDefinitions,
    ...templates,
  })
  const sent = imageToImageSentImages(provider, imageUrl, result.referenceImageUrls)
  const pending = edges.filter((e) => {
    if (e.target !== node.id || (e.targetHandle ?? "image") !== "image") return false
    const src = nodes.find((n) => n.id === e.source)
    return src !== undefined && !extractNodeOutput(src, e.sourceHandle ?? undefined)
  }).length
  return sent + pending - (imageUrl ? 0 : Math.min(1, pending))
}
