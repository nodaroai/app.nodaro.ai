/**
 * The pictures a MiniMax H3 run will send, read off its graph before it runs.
 * The model charges for each one past the free ones, so a workflow run's
 * estimate and a listing price it with the pictures its run will send, by the
 * rule its hold prices them with (`minimaxH3EstimateBaseCredits`).
 *
 * What a wire brings is the reading every estimate shares (`serverRunsOf`),
 * asked of a video that has it alone. How those pictures become the list of a
 * run is the run's own code (services/workflow-engine/video-reference-pictures.ts):
 * the order they were put in by hand, what the prompt, the characters, the
 * places and the node itself add, and the repeats left out.
 *
 * That code tells pictures apart by their address. One that has none yet, made
 * by the run or added before it, goes by the output it comes from: wired twice,
 * it is one picture.
 */
import { knownPromptMentions, mentionsIn, mostPicturesSent, promptWiresLeftOut, withAddedPictures, type VideoRuns } from "@nodaro/render-rules"
import { ENTITY_IMAGE_HANDLE_TYPES } from "@nodaro/shared/entities"
import { referenceModalityForHandle } from "@nodaro/shared/workflow"
import { runsInALevel } from "../../services/workflow-engine/execution-graph.js"
import { heldOutputOf } from "../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { picturesInHandOrder, resolveVideoPromptMentions } from "../../services/workflow-engine/video-reference-pictures.js"
import { expandWiredCharacterRefs, readExtraRefs, readStringArray } from "../../services/workflow-engine/wired-character-refs.js"
import type { EstimateEdge, EstimateNode } from "./credits.js"
import { knownRunsOf, makesRuns, type VideoRun } from "./known-video-prompts.js"
import { handsOnWords, namesNoPlace, runGraph, simpleNode, valueIn, wiresInto, type RunGraph, type StillToCome, type VideoWire } from "./known-video-wires.js"
import { MINIMAX_H3_FREE_INPUT_IMAGES, MINIMAX_H3_ID, type MinimaxH3EstimatedRun } from "./minimax-h3-price.js"

/** The run a price is asked for. */
interface PricedRun extends StillToCome {
  /** The runs of a graph's videos, as the pricing that asks reads them. */
  readonly videoRunsIn: (nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>) => (nodeId: string | undefined) => VideoRuns | undefined
  /** How often its lists run the video that is asked about, where that is known. */
  readonly runs: VideoRuns | undefined
}

type SentPictures = Pick<MinimaxH3EstimatedRun, "startFrame" | "endFrame" | "pictures">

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

/**
 * What a wire that brings a picture brings the run that reads `row` of the
 * lists, or the only run: one picture, none of a list with nothing in that row,
 * and a whole set where its output hands one on.
 */
function picturesOn(wire: VideoWire, row?: number): readonly string[] {
  const { edge, source, toCome, pictureSet } = wire
  const name = nameOf(source, edge)
  if (pictureSet.length > 0) return toCome ? pictureSet.map((_, i) => `${name} ${i}`) : pictureSet
  const picture = valueIn(wire, row) ?? name
  return picture ? [picture] : []
}

/**
 * As many pictures as a run may send at most, but for those its prompt mentions:
 * all its wires bring and all that is added to them, each taken for another
 * picture than the rest.
 */
function mostSent(video: SimpleNode, wires: readonly VideoWire[], runs: VideoRuns | undefined): number {
  // The start frame may come besides: a picture of the list that runs the video, one set on an older node, whose runs are not known here, one put in order by hand with the references.
  const start = !runs || makesRuns(runs) || video.data.referenceImageOrder ? 1 : 0
  return wires.reduce((most, wire) => {
    const { edge, source: { type } } = wire
    if (type === "text-prompt" && namesNoPlace(edge)) return most
    // The one an entity holds is added beside the one it makes.
    return most + (wire.pictureSet.length || 1) + Number(ENTITY_IMAGE_HANDLE_TYPES.has(type))
  }, start + (readExtraRefs(video.data)?.length ?? 0))
}

/** The most prompts that are counted one by one for runs whose prompt is not known: past them, all they may mention stands in one. */
const PROMPTS_COUNTED_AT_MOST = 2_000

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
function wiredPictures(video: SimpleNode, wires: readonly VideoWire[], runs: ReturnType<typeof runsByWire>) {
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
    const ofList = makesRuns(alone)
    if (alone.start === "images" || (ofList && referenceModalityForHandle(targetHandle) === "image")) references.push(wire)
    else if (targetHandle === "endFrame" && (ofList || !runs.startsInstead(wire))) ends.push(wire)
    else starts.push(wire)
  }

  // The one picture each node shows. A List shows none of its own, nor does a node that writes, and a 3D render its clip.
  const showsNone = (source: SimpleNode) => source.type === "list" || source.type === "pro-3d-render" || handsOnWords(source, undefined)
  const shownBy = ({ source, toCome }: VideoWire): NodeExecutionState =>
    toCome ? { status: "completed", output: showsNone(source) ? {} : { imageUrl: nameOf(source) } } : seededFromSavedData(heldOutputOf(source))
  const inHandOrder = picturesInHandOrder(video, MINIMAX_H3_ID, {
    nodes: sourcesOf(wires), edges: wires.map(({ edge }) => edge), nodeStates: Object.fromEntries(wires.map((wire) => [wire.source.id, shownBy(wire)])),
  })
  const bring = (frames: readonly VideoWire[], row?: number) => frames.some((wire) => picturesOn(wire, row).length > 0)
  // Text to Video sends no frame.
  const sendsFrames = video.type !== "text-to-video"
  const onNode = video.type === "image-to-video" && Boolean(video.data.imageUrl)
  return ({ row, fromItem }: VideoRun) => ({
    startFrame: sendsFrames && (onNode || fromItem || bring(starts, row)),
    endFrame: sendsFrames && bring(ends, row),
    references: inHandOrder ?? references.flatMap((wire) => picturesOn(wire, row)),
  })
}

/** The most rows of a list that are read one by one: past them each run counts as many pictures as any may send. */
const ROWS_READ_AT_MOST = 1_000

function picturesSent(video: SimpleNode, graph: RunGraph, run: PricedRun): SentPictures | undefined {
  const wires = wiresInto([video], graph)
  // A prompt adds the pictures of the characters wired to the video: those of the views it mentions.
  const views = expandWiredCharacterRefs(video.id, aroundOf(video, wires))
  const most = mostSent(video, wires, run.runs) + new Set(views.map(({ url }) => url)).size
  if (most <= MINIMAX_H3_FREE_INPUT_IMAGES) return undefined
  const behindTexts = views.length > 0 ? wiresInto(sourcesOf(wires).filter(({ type }) => type === "text-prompt"), graph) : []
  if ([...wires, ...behindTexts].some(({ rows }) => rows.length > ROWS_READ_AT_MOST)) return { startFrame: false, endFrame: false, pictures: most }

  const alone = runsByWire(video, wires, graph, run)
  const broughtTo = wiredPictures(video, wires, alone)
  const addedBy = addedPictures(video, wires)
  const runs = knownRunsOf(video, wires, behindTexts, alone.alone, views.length > 0 ? graph : undefined)
  const unknownRuns = runs.filter(({ isWhole }) => !isWhole).length
  const said = unknownRuns > 0 ? knownPromptMentions(video, graph.nodes, graph.edges) : []
  const mostSentWith = mostPicturesSent(said.length * unknownRuns > PROMPTS_COUNTED_AT_MOST ? [said.join("\n")] : said, views, addedBy)
  const sent = runs.map((videoRun): SentPictures => {
    const { references, ...frames } = broughtTo(videoRun)
    // Of a prompt that waits for words, what is known of it counts whatever they say.
    const known = withAddedPictures(withoutFrames(references), addedBy(mentionsIn(videoRun.prompt)), false)
    const most = videoRun.isWhole ? known : mostSentWith(withoutFrames(references), false)
    return { ...frames, pictures: Math.max(known.references?.length ?? 0, most.references?.length ?? 0) }
  })
  const countOf = ({ startFrame, endFrame, pictures }: SentPictures) => pictures + Number(startFrame) + Number(endFrame)
  return sent.reduce((best, one) => (countOf(one) > countOf(best) ? one : best))
}

/**
 * The pictures the run of `node` with the most of them sends, its frames beside
 * its references; none when they cannot be more than the free ones, which is
 * all the price asks.
 */
export function minimaxH3WiredPictures(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  run: PricedRun,
): SentPictures {
  const references = (pictures: number): SentPictures => ({ startFrame: false, endFrame: false, pictures })
  try {
    return picturesSent(simpleNode(node), runGraph(nodes, edges, run), run) ?? references(0)
  } catch {
    // A saved value of another kind than its field's stops a run that reads it, not the price of one: as many as the model takes.
    return references(Number.MAX_SAFE_INTEGER)
  }
}
