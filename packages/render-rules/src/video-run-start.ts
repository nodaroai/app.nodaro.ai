/**
 * What a Generate Video run starts from, read off its graph: the one answer the
 * server's run estimate, the listing and every quote of the editor read, beside
 * how often each node runs (`run-counter.ts`).
 *
 * Several models render, and charge, another clip from text than from a
 * picture: Hailuo 02 Standard at 768P whatever size the node asks, others at
 * another size when it names none (`generateVideoQuoteLane`). The run decides
 * which by the pictures its wires hand on, not by the wires: an Upload Image
 * with nothing in it, or an image that is not made yet and that this run does
 * not make, is skipped, and the video runs from text.
 *
 * A node may run several times, so the answer is found run by run, in groups of
 * equal runs (`run-groups.ts`), as the editor and the server build them alike:
 *
 * WHICH RUNS there are (`node-run-lists.ts`): one, or one per row of the lists
 * wired to it, or one per item of a list that fills in a Text Prompt wired to it.
 *
 * WHAT each wire hands a run: the value its list has in the run's row, nothing
 * where the row has none, or its one value. `video-start-outputs.ts` says what
 * each output holds, or will. A wire a run leaves out of the prompt hands nothing on.
 *
 * WHERE a picture goes (`video-start-place.ts`): the input it lands on says so.
 *
 * One price stands for all the runs of a video, so one answer does here: the
 * dearest of their starts, text before reference images before a frame.
 *
 * What the graph cannot tell (a trigger's value, a wire from a node that is not
 * in it) counts as no picture: the run from text, the dearer of the two. Only a
 * Telegram message on a frame input is sent as the frame whatever it is. An
 * image the run itself switches off (a router's other branch, an empty feed) is
 * still counted as made, as every estimate counts every branch. So is every item
 * of a list the run makes and nothing in the graph measures: the list is taken
 * to have a value in every row there is, and its runs are never counted as fewer
 * than the graph says. A step that finds its items may find words or links to
 * files, which nothing says before it ran: the dearer start is given.
 */
import type { FanOutGraphEdge } from "./clip-fan-out"
import { listsRunning, nodeRunsBy, type NodeRuns } from "./node-run-lists"
import { NO_WIRES_COUNTED, pricedRuns, runCounterOf, type RunCounter } from "./run-counter"
import { dearestStartOf, groupsOf } from "./run-groups"
import { startGraphOf, type OutputPip, type StartGraph, type VideoStartGraphNode, type VideoStartReaders } from "./video-start-outputs"
import type { VideoRunStart } from "./video-start-place"

export type { VideoRunStart } from "./video-start-place"
export type { VideoStartGraphNode, VideoStartReaders } from "./video-start-outputs"

/** The runs of one Generate Video node. */
export interface VideoRuns extends NodeRuns {
  /** What they start from: the dearest of their starts. */
  readonly start: VideoRunStart
}

/** What a price reads of the runs in one graph. */
export interface GraphRuns extends RunCounter {
  /** The runs of a Generate Video node. Undefined when the wires, or the node, are not known. */
  readonly videoRuns: (nodeId: string | undefined) => VideoRuns | undefined
}

/**
 * The reader of one graph. `rerunIds` are the nodes the priced run executes
 * (none for one node's own Run). A node chosen in a video's panel for one of its
 * frames counts as that frame, wired or not (`pickedFrames`).
 */
export function graphRunsOf(
  nodes: readonly VideoStartGraphNode[],
  drawnEdges: readonly FanOutGraphEdge[] | undefined,
  rerunIds: ReadonlySet<string>,
  readers: VideoStartReaders,
): GraphRuns {
  if (!drawnEdges) return { ...NO_WIRES_COUNTED, videoRuns: () => undefined }
  let built: StartGraph | undefined
  const graphOf = () => (built ??= startGraphOf(nodes, drawnEdges, rerunIds, readers))
  const counter = runCounterOf(graphOf)
  return {
    ...counter,
    videoRuns: (nodeId) => {
      if (nodeId === undefined) return undefined
      const known = counter.nodeRuns(nodeId)
      if (known) return { start: counter.dearestStart(nodeId) ?? "text", ...known }
      // A video that is not in the graph is asked about by its wires.
      const video = { id: nodeId, type: "generate-video" }
      const runs = nodeRunsBy(listsRunning(graphOf(), video), video)
      return { start: dearestStartOf(groupsOf(graphOf(), video, runs.count)) ?? "text", ...pricedRuns(runs) }
    },
  }
}

/** What each Generate Video node of a graph starts from: `graphRunsOf`, asked for that alone. */
export function videoRunStarts(...graph: Parameters<typeof graphRunsOf>): (nodeId: string | undefined) => VideoRunStart | undefined {
  const { videoRuns } = graphRunsOf(...graph)
  return (nodeId) => videoRuns(nodeId)?.start
}

/**
 * The nodes a picture on a wire into a Generate Video node may come from, each
 * once: the one the wire leaves, or the one behind the frozen Teleport pair it
 * comes through, and behind it every node whose output that one hands on.
 */
export function videoWireSources(
  nodes: readonly VideoStartGraphNode[],
  drawnEdges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  readers: VideoStartReaders,
): (wire: FanOutGraphEdge) => Iterable<string> {
  const graph = startGraphOf(nodes, drawnEdges, rerunIds, readers)
  return function* sourcesOf(wire) {
    const pair = graph.behindPair(wire.source)
    const first: OutputPip = pair ? { source: pair.nodeId, sourceHandle: pair.sourceHandle } : wire
    const outputs = [first]
    const read = new Set<string>()
    const named = new Set<string>()
    // The list grows while it is walked; an output met before is not read again.
    for (const { source, sourceHandle } of outputs) {
      const output = JSON.stringify([source, sourceHandle ?? ""])
      if (read.has(output)) continue
      read.add(output)
      if (!named.has(source)) yield source
      named.add(source)
      outputs.push(...graph.readsFrom(source, sourceHandle))
    }
  }
}
