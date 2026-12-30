/**
 * The nodes picked in a node's panel, for its own Run. The workflow run reads them by
 * the same table and the same order (backend `input-resolver.ts`, `PICKED_NODES`).
 */
import { drawnSourceId, type PlacedValue } from "@nodaro/render-rules"

import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

type PickedField = "imageUrl" | "videoUrl" | "audioUrl" | "endFrameUrl"

interface PickedNode {
  /** The setting that holds the picked node's id. */
  readonly dataField: string
  readonly inputField: PickedField
  /**
   * What a pick decides. `wire`: of the wires into the node, the one that is read.
   * `start`: the first frame, ahead of a picture on an input that names no place.
   * Unset: what the input holds when no wire fills it.
   */
  readonly decides?: "wire" | "start"
}

const PICKED_IN_A_VIDEO: readonly PickedNode[] = [
  { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", decides: "start" },
  { dataField: "selectedEndFrameNodeId", inputField: "endFrameUrl" },
  { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
]

const PICKED_NODES: Readonly<Record<string, readonly PickedNode[]>> = {
  "image-to-video": PICKED_IN_A_VIDEO,
  "generate-video": PICKED_IN_A_VIDEO,
  "generate-video-pro": [{ dataField: "selectedStartFrameNodeId", inputField: "imageUrl", decides: "start" }],
  "lip-sync": [
    { dataField: "selectedImageNodeId", inputField: "imageUrl", decides: "wire" },
    { dataField: "selectedVideoNodeId", inputField: "videoUrl", decides: "wire" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl", decides: "wire" },
  ],
  "speech-to-video": [
    { dataField: "selectedImageNodeId", inputField: "imageUrl", decides: "wire" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl", decides: "wire" },
  ],
  "ai-avatar": [{ dataField: "selectedAudioNodeId", inputField: "audioUrl", decides: "wire" }],
}

type PickedInputs = { [field in PickedField]?: string } & { readonly startFrameUrl?: string }

/**
 * A picked node that is wired in is read on its own wire: what that wire brings this
 * run, the row of a list included. One that is not wired fills an input that no wire
 * fills, by what the node shows.
 */
export function takePickedNodes(
  target: WorkflowNode,
  inputs: PickedInputs,
  wires: readonly WorkflowEdge[],
  placedByWire: ReadonlyMap<string, readonly PlacedValue[]>,
  shownBy: (nodeId: string) => string | undefined,
  hasRow: boolean,
): void {
  const settings = target.data as Record<string, unknown>
  for (const { dataField, inputField, decides } of PICKED_NODES[target.type] ?? []) {
    const pickedId = settings[dataField]
    if (typeof pickedId !== "string" || !pickedId || (decides === "start" && inputs.startFrameUrl)) continue
    const own = wires.filter((wire) => wire.source === pickedId || drawnSourceId(wire) === pickedId)
    const url = own
      .flatMap(({ id }) => placedByWire.get(id) ?? [])
      .flatMap(({ field, key, value }) => (field === inputField && key === undefined && typeof value === "string" && value ? [value] : []))
      .at(-1)
    if (decides && url) inputs[inputField] = url
    // An input a wire fills keeps it, but for a first frame picked beside a picture that names no place.
    if (inputs[inputField] && (decides !== "start" || own.length > 0)) continue
    // A run of a list whose row is empty on that wire gets nothing in its place.
    if (hasRow && own.length > 0) continue
    const shown = shownBy(pickedId)
    if (shown) inputs[inputField] = shown
  }
}
