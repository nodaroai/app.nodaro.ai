/**
 * A video behind chained Split into Layers, for the tests that hold its price to
 * the exact number of clips at any length: two pictures, each split into its
 * layers, each of those split again, multiply to millions after a few steps.
 */
import { VIDEO_ID, type StartGraph, type StartGraphNode, type StartGraphWire } from "./video-start-graphs"

type Wire = Omit<StartGraphWire, "id">
type Pip = Pick<Wire, "source" | "sourceHandle">

interface Way {
  readonly nodes: readonly StartGraphNode[]
  /** The wires from the last split's layers to the video. */
  readonly wires: (layers: Pip) => readonly Wire[]
  /** How many clips a run of the workflow makes, when the last split runs so often, for so many layers each time. */
  readonly clips: (runs: number, layers: number) => number
}

const list = (id: string, type: string, ...cells: readonly string[]): StartGraphNode =>
  ({ id, type: "list", data: { columns: [{ id: "c1", handleId: "c1", name: "Column 1", type }], rows: cells.map((cell) => [cell]) } })
const link = (name: string) => `https://cdn.example.com/${name}.png`
const startFrame = (from: Pip): Wire => ({ ...from, target: VIDEO_ID, targetHandle: "startFrame", data: { outputMode: "each" } })

/** The ways from the last split's layers to the video. */
export const WAYS_TO_A_VIDEO = {
  "on Each": { nodes: [], wires: (layers) => [startFrame(layers)], clips: (runs, layers) => runs * layers },
  "beside a shorter List of prompts": {
    nodes: [list("prompts", "text", "a fox", "a hare")],
    wires: (layers) => [startFrame(layers), { source: "prompts", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "prompt" }],
    clips: (runs, layers) => runs * layers,
  },
  "through a Teleport pair": {
    nodes: [{ id: "send", type: "teleport-send", data: { channel: "a" } }, { id: "receive", type: "teleport-receive", data: { channel: "a" } }],
    wires: (layers) => [
      { ...layers, target: "send", targetHandle: "in" },
      { source: "send", sourceHandle: "out", target: "receive", targetHandle: "in", data: { teleporter: true } },
      startFrame({ source: "receive", sourceHandle: "out" }),
    ],
    clips: (runs, layers) => runs * layers,
  },
  // A column takes every layer of every picture that is split, a row each.
  "through a List's column": {
    nodes: [list("rows", "image-url", "")],
    wires: (layers) => [{ ...layers, target: "rows", targetHandle: "c1_in" }, startFrame({ source: "rows", sourceHandle: "c1" })],
    clips: (runs, layers) => runs * layers,
  },
  // A picture is made of every layer; of a Collect the server hands on the first there is in it.
  "through a Collect": {
    nodes: [{ id: "image", type: "generate-image", data: {} }, { id: "all", type: "collect", data: {} }],
    wires: (layers) => [
      { ...layers, target: "image", targetHandle: "references", data: { outputMode: "each" } },
      { source: "image", sourceHandle: "image", target: "all", targetHandle: "in" },
      startFrame({ source: "all", sourceHandle: "out-image" }),
    ],
    clips: () => 1,
  },
} satisfies Record<string, Way>

export type WayToAVideo = keyof typeof WAYS_TO_A_VIDEO

/** Two pictures, `splits` Split into Layers one after the other, and the video. `clips`: how many a run of them all makes. */
export function layersIntoVideo(way: WayToAVideo, splits: number, maxLayers: number): StartGraph & { readonly clips: number } {
  const { nodes, wires, clips }: Way = WAYS_TO_A_VIDEO[way]
  const ids = Array.from({ length: splits }, (_, i) => `split ${i + 1}`)
  const feeding: readonly Pip[] = [{ source: "pictures", sourceHandle: "c1" }, ...ids.map((source) => ({ source, sourceHandle: "layers" }))]
  const picture = { generatedImageUrl: link("base"), generatedResults: [{ url: link("base") }] }
  const layers = Array.from({ length: maxLayers }, (_, i) => link(`layer-${i + 1}`))
  return {
    nodes: [
      list("pictures", "image-url", link("a"), link("b")),
      ...ids.map((id) => ({ id, type: "split-into-layers", data: { maxLayers } })),
      ...nodes,
      { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox in the snow" } },
    ],
    wires: [...ids.map((target, i) => ({ ...feeding[i]!, target, targetHandle: "image" })), ...wires(feeding[splits]!)].map((wire, i) => ({ id: `wire ${i + 1}`, ...wire })),
    made: { ...Object.fromEntries(ids.map((id) => [id, { ...picture, generatedLayerUrls: layers }])), image: picture },
    clips: clips(2 * maxLayers ** (splits - 1), maxLayers),
  }
}
