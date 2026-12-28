/**
 * What a Generate Video run starts from, read off its graph: the one answer the
 * server's run estimate, the listing and every quote of the editor read. They
 * also take from it how many times the node runs (`runsCounted`).
 *
 * Several models render, and charge, another clip from text than from a
 * picture: Hailuo 02 Standard at 768P whatever size the node asks, others at
 * another size when it names none (`generateVideoQuoteLane`). The run decides
 * which by the pictures its wires hand on, not by the wires: an Upload Image
 * with nothing in it, or an image that is not made yet and that this run does
 * not make, is skipped, and the video runs from text.
 *
 * A node may run several times, so the answer is found run by run, as both
 * engines build the runs (`run-engine-reading.ts` says where the two part):
 *
 * WHICH RUNS there are (`node-run-lists.ts`): one, or one per row of the lists
 * on its Each wires, by the rule the engines share (`runsOfLists`), or one per
 * item of a list that fills in a Text Prompt wired to it. A picture that drives
 * a run is its start frame, whatever input its list is wired to.
 *
 * WHAT each wire hands a run (`valuesOf`): the value its list has in the run's
 * row, nothing where the row has none, or its one value.
 * `video-start-outputs.ts` says what each output holds, or will. A wire the
 * engines leave out of the prompt hands nothing on.
 *
 * WHERE a picture goes (`placeOf`): the input it lands on says so, except for
 * the sources both engines route by the output the wire leaves, wherever it
 * lands (a group's pictures or a sheet are the start frame, a sheet's panels
 * are references), and for a picture wired to an input that names no place for
 * one (the prompt, Assets).
 *
 * One price stands for all the runs of a node, so one answer does: the dearest
 * of their starts, text before reference images before a frame.
 *
 * What the graph cannot tell (a trigger's value, a wire from a node that is not
 * in it) counts as no picture: the run from text, the dearer of the two. Only a
 * Telegram message on a frame input is sent as the frame whatever it is. An
 * image the run itself switches off (a router's other branch, an empty feed) is
 * still counted as made, as every estimate counts every branch: a video that
 * runs without it, on a prompt from elsewhere, is charged above its quote. So is
 * every item of a list the run makes and nothing in the graph measures: the
 * list is taken to have a value in every row there is, and the runs it makes
 * are counted as every other node's are, and never as fewer than the graph says.
 */
import { outputPipSourceType } from "@nodaro/shared/entities"
import type { VideoRunPictureCounts } from "@nodaro/shared/models"
import { IMAGE_PRODUCER_TYPES, isListOutputHandle } from "@nodaro/shared/nodes"
import { declaredOutputMediaType, listColumnMediaType } from "@nodaro/shared/video"
import {
  FRAME_TARGET_HANDLES,
  parseGroupHandle,
  planFanOut,
  referenceModalityForHandle,
  TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE,
  TELEGRAM_TRIGGER_NODE_TYPE,
} from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { drivingLinkMedium } from "./driving-item"
import { isMeasured, listsRunning, listWiresOf, nodeRunsBy, runListsOf, type ListWire, type NodeRuns } from "./node-run-lists"
import { isPictureSet } from "./output-medium"
import { promptWiresLeftOut } from "./prompt-wires"
import type { RunEngineReading } from "./run-engine-reading"
import { mostPicturesWired } from "./video-pictures-wired"
import { joinsReferences, startGraphOf, type OutputPip, type StartGraph, type VideoStartGraphNode, type VideoStartReaders } from "./video-start-outputs"
import { hasText, itemOf, MADE_WORDS, modeOf, picked, picksOne, readable, rowCount, runsOfLists, valueAt, valueCount, withoutBlanks, type ListRuns, type Rows, type RowsOnInput } from "./video-start-rows"

export type { VideoStartGraphNode, VideoStartReaders } from "./video-start-outputs"

/**
 * `frame`: a start or end frame (a lone end frame is sent as the start frame);
 * else `images`: a reference image; else `text`. A primitive, so an editor
 * store selector may return it.
 */
export type VideoRunStart = "frame" | "images" | "text"

/** One wire into the video. */
interface VideoWire extends ListWire {
  /** Where the picture it brings goes. */
  readonly place: VideoRunStart
}

/** The most runs of a list the run makes that are told apart by the rows beside it: one more start, no cheaper than any of theirs, stands for the rest. */
const RUNS_READ_AT_MOST = 1_000

/** The runs of one Generate Video node. */
export interface VideoRuns extends NodeRuns {
  /** What they start from: the dearest of their starts. */
  readonly start: VideoRunStart
}

/** What a price reads of the runs in one graph. Undefined when the wires, or the node, are not known. */
export interface GraphRuns {
  /** The runs of a Generate Video node. */
  readonly videoRuns: (nodeId: string | undefined) => VideoRuns | undefined
  /** The most pictures that a run of a video node sends (`mostPicturesWired`). */
  readonly picturesSent: (nodeId: string | undefined) => VideoRunPictureCounts | undefined
  /** How often its lists run a node of any type (`runsCounted`). */
  readonly nodeRuns: (nodeId: string | undefined) => NodeRuns | undefined
}

/**
 * The reader of one graph. `rerunIds` are the nodes the priced run executes
 * (none for one node's own Run). A source named only in a video's older
 * `selectedStartFrameNodeId` field does not count: it reaches some runs and not
 * others.
 */
export function graphRunsOf(
  nodes: readonly VideoStartGraphNode[],
  drawnEdges: readonly FanOutGraphEdge[] | undefined,
  rerunIds: ReadonlySet<string>,
  readers: VideoStartReaders,
): GraphRuns {
  if (!drawnEdges) return { videoRuns: () => undefined, picturesSent: () => undefined, nodeRuns: () => undefined }
  let built: StartGraph | undefined
  const graphOf = () => (built ??= startGraphOf(nodes, drawnEdges, rerunIds, readers))
  /** The wires into a video, the lists on them, and the runs that these, or the models it names, make of it. */
  const readVideo = (nodeId: string) => {
    const graph = graphOf()
    const wires = wiresOf(graph, nodeId)
    const lists = runListsOf(graph, nodeId, wires)
    const runs = runsOfLists(withEveryRow(lists, wires, graph), "generate-video") ?? runsOfModels(graph.nodeOf(nodeId)?.data)
    return { graph, wires, lists, runs }
  }
  return {
    videoRuns: (nodeId) => {
      if (nodeId === undefined) return undefined
      const { graph, wires, lists, runs } = readVideo(nodeId)
      return { start: dearestStart(wires, runs, graph), ...nodeRunsBy(lists, { type: "generate-video" }) }
    },
    picturesSent: (nodeId) => {
      const video = nodeId === undefined ? undefined : graphOf().nodeOf(nodeId)
      if (!video) return undefined
      const { graph, wires, runs } = readVideo(video.id)
      const placeIn = placesOf(graph, video.id)
      const bring = wires.map((wire) => {
        // An older video's `in` is its prompt.
        const named = wire.edge.targetHandle === "in" ? { ...wire, edge: { ...wire.edge, targetHandle: "prompt" } } : wire
        return { ...named, place: placeIn(named), values: valuesOf(wire, runs !== undefined, graph) }
      })
      return mostPicturesWired(video, bring, runs, { nodes, edges: graph.edges, rerunIds, engine: graph.engine })
    },
    nodeRuns: (nodeId) => {
      const node = nodeId === undefined ? undefined : graphOf().nodeOf(nodeId)
      return node && nodeRunsBy(listsRunning(graphOf(), node), node)
    },
  }
}

/** The runs of a video that names several models, one each. */
function runsOfModels(data: unknown): ListRuns | undefined {
  const models = readable(() => planFanOut(undefined, "generate-video", (data ?? {}) as Record<string, unknown>))
  return models ? { count: models.items.length, item: () => "", row: (run) => run, made: false } : undefined
}

/** The dearest start of the runs: text before reference images before a frame. */
function dearestStart(wires: readonly VideoWire[], runs: ListRuns | undefined, graph: StartGraph): VideoRunStart {
  const pictures = wires.filter((wire) => wire.place !== "text").map((wire) => ({ place: wire.place, values: valuesOf(wire, runs !== undefined, graph) }))
  const startOf = (item: string, hasOne: (values: Rows) => boolean): VideoRunStart => {
    const has = (place: VideoRunStart) => pictures.some(({ place: at, values }) => at === place && hasOne(values))
    if (drivingLinkMedium(item) === "image" || has("frame")) return "frame"
    return has("images") ? "images" : "text"
  }
  const inRow = (row: number) => (values: Rows) => hasText(valueAt(values, row % rowCount(values)))
  const { count, item, row, made } = runs ?? { count: 1, item: () => "", row: () => 0, made: false }
  const read = made ? Math.min(count, RUNS_READ_AT_MOST) : count
  const starts = new Set<VideoRunStart>()
  for (let run = 0; run < read && !starts.has("text"); run++) starts.add(startOf(item(run), inRow(row(run))))
  // A run past those has no picture from a wire with an empty row in its list.
  if (read < count) starts.add(startOf(item(read), (values) => valueCount(values) === rowCount(values)))
  return starts.has("text") ? "text" : starts.has("images") ? "images" : "frame"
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

function wiresOf(graph: StartGraph, videoId: string): readonly VideoWire[] {
  const placeIn = placesOf(graph, videoId)
  return listWiresOf(graph, videoId).map((wire) => ({ ...wire, place: placeIn(wire) }))
}

/** Where the picture on a wire into a video goes. */
function placesOf(graph: StartGraph, videoId: string): (wire: ListWire) => VideoRunStart {
  const leavesOut = promptWiresLeftOut({ type: "generate-video", data: graph.nodeOf(videoId)?.data })
  return ({ edge, source, pip }) => {
    const throughPair = source.id !== edge.source
    // Neither engine finds a Sub-workflow's port past a frozen pair.
    const routedPip = throughPair && (!graph.engine.placesPastFrozenPair || source.type === "sub-workflow") ? edge.sourceHandle : pip
    return leavesOut(edge.targetHandle, source) ? "text" : placeOf(edge.targetHandle, source, pip, graph.engine, routedPip)
  }
}

/**
 * The lists that make the runs. One that nothing measures may be the longest,
 * and then makes them alone: it stands for them all, with an item in every row a
 * wire or a list beside it has, two at least. Its item is a picture, which is
 * the start frame, only when a picture drives the runs whatever its length: no
 * list that may turn out the longest is of words. Else the pictures go where
 * their input puts them.
 */
function withEveryRow(lists: readonly RowsOnInput[], wires: readonly VideoWire[], graph: StartGraph): readonly RowsOnInput[] {
  const open = lists.find((list) => !isMeasured(list))
  if (!open) return lists
  const beside = [...lists.map(({ rows }) => rows), ...wires.map((wire) => valuesOf(wire, true, graph))]
  const count = beside.reduce((most, rows) => Math.max(most, rowCount(rows)), 2)
  const least = lists.reduce((most, list) => (isMeasured(list) ? most : Math.max(most, rowCount(list.rows))), 1)
  const mayDrive = lists.filter((list) => !isMeasured(list) || rowCount(list.rows) >= least)
  // A list of one item drives no run.
  const drives = lists.some(({ rows }) => valueCount(rows) > 1) && mayDrive.every(({ rows }) => drivingLinkMedium(valueAt(withoutBlanks(rows), 0) ?? "") === "image")
  return [{ ...open, rows: { count, item: (drives ? valueAt(open.rows, 0) : undefined) ?? MADE_WORDS } }]
}

/**
 * What a wire hands the runs: a value per row of its list (a shorter list starts
 * over), or one value for them all. A List hands on its column whatever the
 * wire's mode, unless the engine follows it; any other node its list only on an
 * Each wire of a video that runs by row. A single run takes the first value
 * there is. A Bundle whose pick leaves nothing hands on nothing of a list that
 * one run makes (a split image's layers), and any other node's one value.
 */
function valuesOf({ edge, source, pip, output, each }: VideoWire, byRow: boolean, { engine, typedTexts }: StartGraph): Rows {
  const one = () => [output.one() ?? ""]
  if (source.type !== "list" && !(each && byRow)) {
    const bundled = modeOf(edge) === "all" && isListOutputHandle(source.type, pip) ? output.list("row") : undefined
    return bundled && rowCount(bundled) > 0 && valueCount(picked(bundled, edge)) === 0 ? [""] : one()
  }
  const values = picked((byRow ? output.list("row") : output.values()) ?? [], edge)
  if (source.type === "list" && engine.followsListModes) {
    // Selected is the column's last value. An item and a Bundle are of the texts typed into the first column, whichever the wire names, and an item of its own only without any.
    const typed = typedTexts(source)
    const value = modeOf(edge) === "last" ? valueAt(values, rowCount(values) - 1)
      : picksOne(edge) ? itemOf(rowCount(typed) > 0 ? typed : values, edge)
      : modeOf(edge) === "all" ? valueAt(picked(typed, edge), 0) : undefined
    if (hasText(value)) return [value]
    if (picksOne(edge)) return one()
  }
  return rowCount(values) > 0 ? values : one()
}

/**
 * Where one wire's picture goes in the run, whether or not there is one yet.
 * `routedPip` is the pip the engine routes it by: the one it leaves its node
 * from, or the pair's own when it came through a frozen Teleport pair.
 */
function placeOf(targetHandle: string | null | undefined, source: VideoStartGraphNode, pip: string | null | undefined, engine: RunEngineReading, routedPip = pip): VideoRunStart {
  // A pip that hands on a plain picture although its node makes none (a site's still, a creator's image) is one like an upload's.
  const type = outputPipSourceType(source.type, pip)
  const handle = targetHandle ?? ""
  if (isPictureSet(type, routedPip)) return "images"
  switch (type) {
    case "group":
    case "collect":
      return parseGroupHandle(routedPip) === "image" ? "frame" : "text"
    case "reference-sheet":
      return "frame"
    case "meta-ads-scrape":
    case "instagram-scrape":
      return routedPip === "image" ? "frame" : "text"
    case "site-capture":
      if (!routedPip) return "frame"
      break
    // A message goes by its kind, which comes with the run: words until then. A frame input takes any.
    case TELEGRAM_TRIGGER_NODE_TYPE:
    case TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE:
      if (!FRAME_TARGET_HANDLES.has(handle)) return "text"
  }
  // `image` is the start frame's older id, which a run still reads as one.
  if (FRAME_TARGET_HANDLES.has(handle) || handle === "image") return "frame"
  if (referenceModalityForHandle(handle) === "image") return "images"
  return handle === "" || handle === "prompt" || handle === "assets" ? startWithNoPlace(type, source.data, routedPip, engine) : "text"
}

/**
 * Where a picture goes when the input it lands on names no place for one (the
 * prompt, Assets): an entity's joins the references, any other is the start
 * frame. A port or a List's column is a picture's when it says so.
 */
function startWithNoPlace(type: string, data: unknown, pip: string | null | undefined, { startsFromMasks, typesUnnamedColumn }: RunEngineReading): VideoRunStart {
  if (joinsReferences(type, pip)) return "images"
  if (type === "scene") return pip === "last_frame" ? "frame" : "text"
  // Two makers of pictures: a 3D render's own output is its clip, and one engine alone starts from a mask.
  if (type === "pro-3d-render" || (type === "generate-mask" && !startsFromMasks)) return "text"
  const declared = declaredOutputMediaType(type, data, pip) ?? (pip || typesUnnamedColumn ? listColumnMediaType(type, data, pip) : undefined)
  if (declared !== undefined) return declared === "image" ? "frame" : "text"
  return IMAGE_PRODUCER_TYPES.has(type) ? "frame" : "text"
}
