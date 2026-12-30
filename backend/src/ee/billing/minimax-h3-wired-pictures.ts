/**
 * The pictures the runs of a MiniMax H3 will send, read off its graph before it
 * runs, each on its row of the lists. The model charges for each one past the
 * free ones, so a workflow run's estimate and a listing price a run with the
 * pictures it will send, by the rule its hold prices them with
 * (`minimaxH3EstimateBaseCredits`).
 *
 * A video whose inputs are all there is read by the run's own code
 * (`known-video-runs.ts`). Of one that waits for something, what a wire brings is
 * the reading every estimate shares (`serverRunsOf`): as what it lands is asked
 * of a video that has it alone, and what it gives a row of the counter. How those
 * pictures become the list of a run is the run's own code too
 * (services/workflow-engine/video-reference-pictures.ts): the order they were put
 * in by hand, what the prompt, the characters, the places and the node itself
 * add, and the repeats left out. What its prompt may mention at most is
 * `promptMentionsByRow`.
 *
 * That code tells pictures apart by their address. One that has none yet, made
 * by the run or added before it, goes by the output it comes from: wired twice,
 * it is one picture.
 */
import { isFanOutUrlItem, referenceModalityForHandle } from "@nodaro/shared/workflow"
import { ENTITY_IMAGE_HANDLE_TYPES } from "@nodaro/shared/entities"
import { drawnSourceId, mostPicturesSent, promptMentionsByRow, promptWiresLeftOut, type FanOutGraphEdge, type PromptWalks, type RunCounter, type VideoRuns } from "@nodaro/render-rules"
import { isSourceNode, runsInALevel } from "../../services/workflow-engine/execution-graph.js"
import { heldOutputOf } from "../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { picturesInHandOrder, resolveVideoPromptMentions } from "../../services/workflow-engine/video-reference-pictures.js"
import { valuesOnWire } from "../../services/workflow-engine/wire-in-run.js"
import { wireGraph, type WireGraph } from "../../services/workflow-engine/wire-lists.js"
import { expandWiredCharacterRefs, readExtraRefs, readStringArray } from "../../services/workflow-engine/wired-character-refs.js"
import type { EstimateEdge, EstimateNode } from "./credits.js"
import { knownVideoRuns, type SentPictures } from "./known-video-runs.js"
import { namesNoPlace, runGraph, simpleNode, wiresInto, type RunGraph, type StillToCome, type VideoWire } from "./known-video-wires.js"
import { MINIMAX_H3_FREE_INPUT_IMAGES, MINIMAX_H3_ID } from "./minimax-h3-price.js"

/** The run a price is asked for. */
interface PricedRun extends StillToCome {
  /** The runs of a graph's videos, as the pricing that asks reads them. */
  readonly videoRunsIn: (nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>) => (nodeId: string | undefined) => VideoRuns | undefined
  /** What a wire gives a run on a row, how many items it gives one run, and how many runs it makes by itself (`RunCounter`). */
  readonly wires: Pick<RunCounter, "valueOnWire" | "itemsOnWire" | "runsOnWire">
  /** How far this estimate still reads the prompts of its runs. */
  readonly walks: PromptWalks
}

const sourcesOf = (wires: readonly VideoWire[]): SimpleNode[] => [...new Set(wires.map(({ source }) => source))]

/** A video and the nodes wired to it, as the run's own code reads them. */
const aroundOf = (video: SimpleNode, wires: readonly VideoWire[]) => ({ nodes: [video, ...sourcesOf(wires)], edges: wires.map(({ edge }) => edge) })

/** The pictures a run adds to those on its wires, by what its prompt mentions (`mentionsIn`). */
function addedPictures(video: SimpleNode, wires: readonly VideoWire[]): (mentions: string) => readonly string[] {
  const onNode = readExtraRefs(video.data)
  if (!onNode?.length && !wires.some(({ source }) => ENTITY_IMAGE_HANDLE_TYPES.has(source.type))) return () => []
  const around = aroundOf(video, wires)
  const options = { suppressedCanonicalCharacterIds: readStringArray(video.data.suppressedCanonicalCharacterIds), includeWiredEntities: true }
  const byMentions = new Map<string, readonly string[]>()
  return (mentions) => {
    const added = byMentions.get(mentions) ?? resolveVideoPromptMentions(mentions, video.id, around, onNode, options).additionalUrls
    byMentions.set(mentions, added)
    return added
  }
}

/**
 * The name of a picture with no address yet. An entity hands on one picture,
 * whichever of its outputs the wire leaves; a node that makes several hands on
 * the one that the wire picks.
 */
function nameOf({ id, type }: SimpleNode, edge?: Pick<SimpleEdge, "sourceHandle" | "data">): string {
  if (ENTITY_IMAGE_HANDLE_TYPES.has(type)) return `${id} image`
  const { outputMode, itemIndex } = (edge?.data ?? {}) as { readonly outputMode?: string; readonly itemIndex?: string }
  const pick = outputMode?.startsWith("item") && runsInALevel(type) ? ` ${outputMode} ${itemIndex ?? ""}` : ""
  return `${id} ${edge?.sourceHandle ?? "image"}${pick}`
}

/** The most items of one wire that are told apart: the model takes fewer pictures by far. */
const ITEMS_NAMED_AT_MOST = 100
const PLACES = Array.from({ length: ITEMS_NAMED_AT_MOST }, (_, place) => place)
/** The most pictures that are gone through for the runs of a video together: a run past them counts as many as any may send. */
const PICTURES_READ_AT_MOST = 200_000

/**
 * The pictures a wire brings every run alike, the only run's among them: all that a set, a Group or a Bundle hands on
 * together, and by their names those that have no address yet. Also those of a list whose rows cannot be read.
 */
function picturesOfEveryRun({ edge, drawn, source, toCome, pictureSet }: VideoWire, { itemsOnWire, runsOnWire }: PricedRun["wires"], held: WireGraph): readonly string[] {
  if (!toCome && pictureSet.length > 0) return pictureSet
  const values = toCome || runsOnWire(drawn) > 1 ? [] : valuesOnWire(edge, held, undefined)
  const known = values.filter(isFanOutUrlItem)
  const count = Math.min(ITEMS_NAMED_AT_MOST, Math.max(1, pictureSet.length, itemsOnWire(drawn)))
  if (known.length >= count) return known
  const name = nameOf(source, edge)
  return [...known, ...PLACES.slice(known.length, count).map((place) => (count === 1 ? name : `${name} ${place - known.length}`))]
}

/**
 * As many pictures as a run may send at most, but for those its prompt mentions:
 * all its wires bring and all that is added to them, each taken for another
 * picture than the rest.
 */
function mostSent(video: SimpleNode, wires: readonly VideoWire[], { itemsOnWire }: PricedRun["wires"]): number {
  // A frame may come besides: one picked in the panel, one set on an older node, one put in order by hand with the references.
  const { imageUrl, selectedStartFrameNodeId, selectedEndFrameNodeId, referenceImageOrder } = video.data
  const beside = [imageUrl ?? selectedStartFrameNodeId ?? referenceImageOrder, selectedEndFrameNodeId].filter(Boolean).length
  return wires.reduce((most, wire) => {
    const { edge, drawn, source: { type } } = wire
    if (type === "text-prompt" && namesNoPlace(edge)) return most
    // The one an entity holds is added beside the one it makes.
    return most + Math.max(1, wire.pictureSet.length, itemsOnWire(drawn)) + Number(ENTITY_IMAGE_HANDLE_TYPES.has(type))
  }, beside + (readExtraRefs(video.data)?.length ?? 0))
}

/** The most prompts that are counted one by one for a run whose prompt is not known: past them, all they may mention stands in one. */
const PROMPTS_COUNTED_AT_MOST = 200
/** The most characters of what its prompts may mention that are read for a video, its runs together. */
const MENTIONS_READ_AT_MOST = 2_000_000

/** The references by themselves: an added picture counts the same where it takes the place of a start frame. */
const withoutFrames = (references: string[]) => ({ startFrame: undefined, references })

/** The runs that each wire would make of a video by itself, and what they start from. */
function runsByWire(video: SimpleNode, wires: readonly VideoWire[], { nodes, edges }: RunGraph, run: PricedRun) {
  const alone = ({ edge }: VideoWire) => `${video.id} wire ${edge.id}`
  const nowhere = (wire: VideoWire) => `${alone(wire)} nowhere`
  const asked = wires.flatMap((wire) => {
    const { edge } = wire
    const itself = { ...edge, target: alone(wire) }
    // `none` is an input no video has: a picture there goes nowhere, but one that starts the clip from any input.
    return edge.targetHandle === "endFrame" ? [itself, { ...edge, target: nowhere(wire), targetHandle: "none" }] : [itself]
  })
  const runsOf = run.videoRunsIn(
    [...nodes, ...asked.map(({ target }) => ({ id: target, type: "generate-video", data: video.data }))],
    [...edges, ...asked],
  )
  return {
    alone: (wire: VideoWire) => runsOf(alone(wire)),
    /** Whether the picture of a wire on the end frame starts the clip instead: a Group's, a Reference Sheet's own. */
    startsInstead: (wire: VideoWire) => runsOf(nowhere(wire))?.start === "frame",
  }
}

/**
 * The frames and the references that the wires bring a run. A wire counts when
 * it brings a picture, and as what: each is asked of a video that has it alone,
 * by the rule that says what a video starts from.
 */
function wiredPictures(video: SimpleNode, wires: readonly VideoWire[], graph: RunGraph, run: PricedRun) {
  const runs = runsByWire(video, wires, graph, run)
  // What its nodes hold: of a node that is still to come nothing is read there.
  const held = wireGraph(graph.nodes, graph.edges, Object.fromEntries(graph.nodes.flatMap((node) => {
    const output = isSourceNode(node.type) ? undefined : heldOutputOf(node)
    return output ? [[node.id, seededFromSavedData(output)]] : []
  })))
  const starts: VideoWire[] = []
  const ends: VideoWire[] = []
  const references: VideoWire[] = []
  const leavesOut = promptWiresLeftOut(video)
  for (const wire of wires) {
    const { edge: { targetHandle }, source, pictureSet } = wire
    // Those of a script's scenes come beside its words.
    if (source.type === "generate-script" && pictureSet.length > 0) {
      if (!leavesOut(targetHandle, source)) references.push(wire)
      continue
    }
    const alone = runs.alone(wire)
    if (!alone || alone.start === "text") continue
    if (alone.start === "images" || referenceModalityForHandle(targetHandle) === "image") references.push(wire)
    else if (targetHandle === "endFrame" && !runs.startsInstead(wire)) ends.push(wire)
    else starts.push(wire)
  }

  const ofEveryRun = new Map<VideoWire, readonly string[]>()
  /** What a wire brings the run on `row`, or the only run: nothing of a list that is blank there. What is no row's own is read once. */
  const picturesOn = (wire: VideoWire, row: number | undefined): readonly string[] => {
    const inRow = row === undefined ? undefined : run.wires.valueOnWire(wire.drawn, row)
    if (inRow !== undefined) return inRow === "" ? [] : [inRow]
    const all = ofEveryRun.get(wire) ?? picturesOfEveryRun(wire, run.wires, held)
    ofEveryRun.set(wire, all)
    return all
  }
  const bring = (frames: readonly VideoWire[], row: number | undefined) => frames.some((wire) => picturesOn(wire, row).length > 0)
  // Text to Video sends no frame.
  const sendsFrames = video.type !== "text-to-video"
  const onNode = video.type === "image-to-video" && Boolean(video.data.imageUrl)
  /** The one picture a Reference Sheet shows, which stands for its panels in an order set by hand. */
  const shownBy = ({ edge, source, toCome }: VideoWire) =>
    source.type !== "reference-sheet" || edge.sourceHandle !== "panels" ? undefined : toCome ? nameOf(source) : heldOutputOf(source)?.imageUrl
  const broughtOn = (wire: VideoWire, row: number | undefined) => {
    const { edge: { id, targetHandle = null }, edge } = wire
    const shown = shownBy(wire)
    return picturesOn(wire, row).map((url) => ({ wireId: id, sourceId: drawnSourceId(edge), targetHandle, url, ...(shown && { shown }) }))
  }
  return (row: number | undefined) => {
    const wired = references.flatMap((wire) => broughtOn(wire, row))
    const onFrames = sendsFrames ? [] : [...starts, ...ends].flatMap((wire) => broughtOn(wire, row))
    return {
      startFrame: sendsFrames && (onNode || bring(starts, row)),
      endFrame: sendsFrames && bring(ends, row),
      references: picturesInHandOrder(video, MINIMAX_H3_ID, undefined, [...wired, ...onFrames]) ?? wired.map(({ url }) => url),
    }
  }
}

/** The pictures the runs of a video send, by the row each is on. */
export interface PicturesByRow {
  readonly on: (row: number | undefined) => SentPictures
  /** No run sends more: for one whose row is not known. */
  readonly atMost: SentPictures
}

function picturesSent(video: SimpleNode, graph: RunGraph, run: PricedRun): PicturesByRow | undefined {
  const wires = wiresInto(video, graph)
  // A prompt adds the pictures of the characters wired to the video: those of the views it mentions.
  const views = expandWiredCharacterRefs(video.id, aroundOf(video, wires))
  const most = mostSent(video, wires, run.wires) + new Set(views.map(({ url }) => url)).size
  if (most <= MINIMAX_H3_FREE_INPUT_IMAGES) return undefined
  const atMost: SentPictures = { startFrame: false, endFrame: false, pictures: most }

  const addedBy = addedPictures(video, wires)
  const known = knownVideoRuns(video, graph, addedBy)
  const saidOn: (row: number | undefined) => readonly string[] | undefined = views.length > 0 ? promptMentionsByRow(video, graph.nodes, graph.drawn, run.wires.valueOnWire, run.walks) : () => [""]
  let broughtTo: ReturnType<typeof wiredPictures> | undefined
  let mentionsLength = 0
  let picturesRead = 0
  const on = (row: number | undefined): SentPictures => {
    const whole = known?.(row)
    if (whole) return whole
    // Asked before anything of the row is read: no run goes through more pictures than the most that one sends.
    if (mentionsLength > MENTIONS_READ_AT_MOST || picturesRead + most > PICTURES_READ_AT_MOST) return atMost
    picturesRead += most
    broughtTo ??= wiredPictures(video, wires, graph, run)
    const { references, ...frames } = broughtTo(row)
    const said = saidOn(row)
    if (!said) return atMost
    mentionsLength += said.reduce((sum, { length }) => sum + length, 0)
    const { references: sent } = mostPicturesSent(said.length > PROMPTS_COUNTED_AT_MOST ? [said.join("\n")] : said, views, addedBy)(withoutFrames(references), false)
    return { ...frames, pictures: sent?.length ?? 0 }
  }
  const byRow = new Map<number | undefined, SentPictures>()
  return {
    atMost,
    on: (row) => {
      const read = byRow.get(row)
      if (read) return read
      if (byRow.size >= ROWS_READ_AT_MOST) return atMost
      const sent = on(row)
      byRow.set(row, sent)
      return sent
    },
  }
}

/** The most rows of the lists that are read one by one: a run past them counts as many pictures as any may send. */
const ROWS_READ_AT_MOST = 1_000

/**
 * The pictures each run of `node` sends, its frames beside its references; undefined when they cannot be more than the
 * free ones, which is all the price asks.
 */
export function minimaxH3PicturesByRow(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: readonly FanOutGraphEdge[],
  run: PricedRun,
): PicturesByRow | undefined {
  // A saved value of another kind than its field's stops a run that reads it, not the price of one: as many as the model takes.
  const unread: SentPictures = { startFrame: false, endFrame: false, pictures: Number.MAX_SAFE_INTEGER }
  try {
    const sent = picturesSent(simpleNode(node), runGraph(nodes, edges, run), run)
    return sent && {
      ...sent,
      on: (row) => {
        try {
          return sent.on(row)
        } catch {
          return unread
        }
      },
    }
  } catch {
    return { on: () => unread, atMost: unread }
  }
}
