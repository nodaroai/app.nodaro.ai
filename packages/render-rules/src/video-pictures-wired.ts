/**
 * How many pictures the runs of a video send, read off its graph before they
 * start: its frames, and the reference images beside them. For a model that
 * charges a run with both apart from its others (`sendsFramesWithReferences`,
 * @nodaro/shared).
 *
 * What a wire hands on, and where its picture goes, is said by
 * `video-run-start.ts`. Both engines send as reference images besides:
 *  - the picture of a character, a place, an object or a creature wired to ANY
 *    input, the start frame's included, and the views of the character that the
 *    prompt mentions (`wired-entity-pictures.ts`);
 *  - the pictures put on the node itself;
 *  - those of a script's scenes, beside its words, and on the server the cast
 *    that a Scene names, beside its picture;
 *  - with the references put in order by hand, the picture each of their nodes
 *    shows, whatever the row of its list.
 *
 * It is the most that any of the runs may send, never less than one of them
 * does: a picture that comes with the run (a message, a webhook's) is there, and
 * a set whose size is known when it is made is as large as the model takes.
 */
import { outputPipSourceType } from "@nodaro/shared/entities"
import type { VideoRunPictureCounts } from "@nodaro/shared/models"
import { isListOutputHandle } from "@nodaro/shared/nodes"
import { referenceModalityForHandle, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import { drivingLinkMedium } from "./driving-item"
import type { ListWire } from "./node-run-lists"
import { isPictureSet, outputMedium } from "./output-medium"
import { promptWiresLeftOut } from "./prompt-wires"
import type { RunEngineReading } from "./run-engine-reading"
import { savedScenes, scenePicturesOnWire } from "./script-scenes"
import { hasText, isOpen, MADE_WORDS, modeOf, picked, readable, rowCount, valueAt, valueCount, type ListRuns, type Rows } from "./video-start-rows"
import { entityPicturesOf, type WiredImageGraph } from "./wired-entity-pictures"
import { sceneAssets } from "./wired-images"

/** One wire into a video. */
export interface PictureWire extends ListWire {
  /** Where the picture it brings goes: a frame, a reference image, or nowhere. */
  readonly place: "frame" | "images" | "text"
  /** What it hands the runs. */
  readonly values: Rows
}

const NO_NODES: ReadonlySet<string> = new Set()
/** The inputs that name no place for a picture: what comes there beside words is sent as a reference image. */
const NO_PLACE: ReadonlySet<string> = new Set(["", "prompt", "assets"])
/** The nodes that hand on a picture of an ad or a post. */
const SCRAPES: ReadonlySet<string> = new Set(["meta-ads-scrape", "instagram-scrape"])
/** What these hand on comes with the run. */
const COMES_WITH_THE_RUN: ReadonlySet<string> = new Set([TELEGRAM_TRIGGER_NODE_TYPE, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, "webhook-trigger"])

const dataOf = (node: EstimateGraphNode): Readonly<Record<string, unknown>> => (node.data as Readonly<Record<string, unknown>> | null | undefined) ?? {}
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** Whether some run finds a value among those a wire hands on. */
function isReadBySome(values: Rows, runs: ListRuns | undefined): boolean {
  if (!runs) return hasText(valueAt(values, 0))
  // Every row of a list the run makes has a run.
  if (runs.made) return valueCount(values) > 0
  for (let run = 0; run < runs.count; run++) if (hasText(valueAt(values, runs.row(run) % rowCount(values)))) return true
  return false
}

/** Whether the list that runs the video gives some run an item like this. A picture is its start frame then, whatever input the list is wired to. */
function isGiven(runs: ListRuns | undefined, like: (item: string) => boolean): boolean {
  if (!runs) return false
  const read = runs.made ? 1 : runs.count
  for (let run = 0; run < read; run++) if (like(runs.item(run))) return true
  return false
}
const isPicture = (item: string): boolean => drivingLinkMedium(item) === "image"
/** Whether a wire that runs the video once per item may bring pictures, as far as its output says. */
const mayListPictures = ({ each, source, pip }: PictureWire): boolean => each && ["image", "data"].includes(outputMedium(source, pip))

/** How many pictures a wire hands a run at once: one, or a whole set. */
function handedOn({ edge, source, pip, output }: PictureWire): number {
  if (isPictureSet(outputPipSourceType(source.type, pip), pip)) return Infinity
  const list = modeOf(edge) === "all" && isListOutputHandle(source.type, pip) ? output.list("row") : undefined
  if (!list) return 1
  const bundle = picked(list, edge)
  return isOpen(bundle) ? Infinity : Math.max(valueCount(bundle), 1)
}

/** The most pictures that a run of `video` sends. `wires` are those into it, `runs` those its lists make of it. */
export function mostPicturesWired(
  video: EstimateGraphNode,
  wires: readonly PictureWire[],
  runs: ListRuns | undefined,
  graph: WiredImageGraph & { readonly engine: RunEngineReading },
): VideoRunPictureCounts {
  const { extraRefs, referenceImageOrder, connectedRefImageOrder, imageUrl, selectedStartFrameNodeId, selectedEndFrameNodeId } = dataOf(video)
  const { sendsSceneCast, startsFromScrapes, ordersImageReferences } = graph.engine
  const isOrdered = [referenceImageOrder, connectedRefImageOrder].some((order) => listOf(order).length > 0)
  const entityPictures = entityPicturesOf(video, graph)
  const leavesOut = promptWiresLeftOut(video)
  const rerunIds = graph.rerunIds ?? NO_NODES

  /** Where the picture of a wire goes, on an input of reference images as the engine reads one of an ad or a post there. */
  const placeOf = ({ edge, source, place }: PictureWire): PictureWire["place"] =>
    !startsFromScrapes && SCRAPES.has(source.type ?? "") && place === "frame" && referenceModalityForHandle(edge.targetHandle) === "image" ? "images" : place

  /** What a wire adds to the references by itself: `added` are those that no input brings, the first of which starts an older video that has no frame. */
  const referencesOn = (wire: PictureWire): { readonly pictures: number; readonly added?: boolean } => {
    const { edge, source, pip, values } = wire
    const inHandOrder = isOrdered && (ordersImageReferences || edge.targetHandle === "references")
    const holds = isReadBySome(values, runs)
    // An engine looks for an entity at the wire's own end: not behind a frozen Teleport pair.
    const entity = source.id === edge.source ? entityPictures(edge, source) : undefined
    // One that holds no picture yet has the one its wire brings when the run draws it.
    if (entity) return { pictures: entity.pictures || Number(holds && !entity.isTakenOut), added: true }
    if (COMES_WITH_THE_RUN.has(source.type ?? "") && referenceModalityForHandle(edge.targetHandle) === "image") return { pictures: 1 }
    if (placeOf(wire) === "images") return { pictures: holds || (inHandOrder && valueCount(values) > 0) ? handedOn(wire) : 0 }
    if (!NO_PLACE.has(edge.targetHandle ?? "") || leavesOut(edge.targetHandle, source)) return { pictures: 0 }
    // A script that is written again has no pictures yet.
    if (source.type === "generate-script") return { pictures: pip === "images" && !rerunIds.has(source.id) ? scenePicturesOnWire(savedScenes(dataOf(source)), edge).length : 0 }
    return { pictures: source.type === "scene" && sendsSceneCast && holds ? sceneAssets(source, graph.nodes) : 0 }
  }
  // A saved value of another kind than its field's stops a run that reads it, not the price of one.
  const brought = wires.map((wire) => readable(() => referencesOn(wire)) ?? { pictures: Infinity })
  const onNode = listOf(extraRefs).filter((ref) => hasText((ref as { readonly url?: unknown } | null)?.url)).length

  const isFrame = (wire: PictureWire, isEnd: boolean) => placeOf(wire) === "frame" && (wire.edge.targetHandle === "endFrame") === isEnd && isReadBySome(wire.values, runs)
  /**
   * An older video starts from a picture set on it or chosen for it too, and
   * without any from the first that is added to it. It may run from reference
   * images alone: where nobody can read the items it is run on before the run,
   * and a list of it may be of pictures, they are taken to be.
   */
  const startsItself = () => video.type === "image-to-video" && (
    [imageUrl, selectedStartFrameNodeId, selectedEndFrameNodeId].some(hasText)
    || onNode > 0
    || brought.some(({ pictures, added }) => added && pictures > 0)
    || (isGiven(runs, (item) => item === MADE_WORDS) && wires.some(mayListPictures))
  )
  return {
    frames: Number(isGiven(runs, isPicture) || wires.some((wire) => isFrame(wire, false)) || startsItself()) + Number(wires.some((wire) => isFrame(wire, true))),
    referenceImages: brought.reduce((most, { pictures }) => most + pictures, onNode),
  }
}
