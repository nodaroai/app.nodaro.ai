// @test-units-by-name it names no node unit
/**
 * What a server run reserves for one Generate Video node, built as the engine
 * builds it: the graph seeded from its saved data, the engine's own fan-out and
 * inputs for each time the node runs, its own request for each, and the static
 * price of the id each request is reserved on, or MiniMax H3's own with more
 * pictures than it takes for free.
 */
import { bypassTeleports } from "@nodaro/render-rules"
import { isMinimaxH3Provider, pricedOutputDurationSec } from "@nodaro/shared/models"
import { planFanOut } from "@nodaro/shared/workflow"

import { isSourceNode } from "../../../../services/workflow-engine/execution-graph.js"
import { getListFanOutForNode, resolveNodeInputs } from "../../../../services/workflow-engine/input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../../../../services/workflow-engine/output-extractor.js"
import { buildPayload } from "../../../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../../../../services/workflow-engine/types.js"
import { resolveFanOutIterationInputs } from "../../../../workers/fan-out-inputs.js"
import { STATIC_CREDIT_COSTS } from "../../credits.js"
import { MINIMAX_H3_FREE_INPUT_IMAGES, minimaxH3BaseCredits, minimaxH3BillableRefImageCount } from "../../minimax-h3-credits.js"

/** A wire as it is drawn, the engine's id left out. */
export type DrawnWire = Omit<SimpleEdge, "id">

/** What a request is reserved at. */
function reservedFor({ modelIdentifier, payload }: ReturnType<typeof buildPayload>): number {
  const { provider, duration, resolution, imageUrl, endFrameUrl, referenceImageUrls, referenceVideoUrls, referenceAudioUrls } = payload as {
    readonly provider?: string; readonly duration?: number; readonly resolution?: string; readonly imageUrl?: string; readonly endFrameUrl?: string
    readonly referenceImageUrls?: string[]; readonly referenceVideoUrls?: string[]; readonly referenceAudioUrls?: string[]
  }
  const pictures = provider && isMinimaxH3Provider(provider)
    ? minimaxH3BillableRefImageCount({ referenceImageUrls, firstFrameUrl: imageUrl, lastFrameUrl: endFrameUrl, referenceVideoUrls, referenceAudioUrls })
    : 0
  return pictures > MINIMAX_H3_FREE_INPUT_IMAGES
    ? minimaxH3BaseCredits({ outputDurationSec: pricedOutputDurationSec(provider!, duration), inputVideoDurationSec: 0, referenceImageCount: pictures, resolution })
    : STATIC_CREDIT_COSTS[modelIdentifier ?? ""]!
}

/** The price of each run of the video node `videoId`, one entry per run. `ran`: what other nodes ended this run with. */
export function reservedForVideo(nodes: SimpleNode[], wires: readonly DrawnWire[], videoId: string, ran: Readonly<Record<string, NodeExecutionState>> = {}): number[] {
  const edges = bypassTeleports(nodes, wires.map((wire, i): SimpleEdge => ({ id: `e${i}`, ...wire })))
  const video = nodes.find((n) => n.id === videoId)!
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    if (n === video) continue
    const held = isSourceNode(n.type) ? extractSourceNodeOutput(n) : extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n)
    if (held) states[n.id] = seededFromSavedData(held)
  }
  Object.assign(states, ran)
  const plan = planFanOut(getListFanOutForNode(video, edges, states, nodes), video.type, video.data)
  const inputs = plan
    ? plan.items.map((_, k) => resolveFanOutIterationInputs(video, plan, k, edges, states, nodes))
    : [resolveNodeInputs(video, edges, states, nodes)]
  return inputs.map((row) => reservedFor(buildPayload(video, "job", row, undefined, { nodes, edges, nodeStates: states })))
}
