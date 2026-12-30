/**
 * How many pictures the runs of a video send, read off its graph before they
 * start: its frames, and the reference images beside them. For a model that
 * charges a run with both apart from its others (`sendsFramesWithReferences`,
 * @nodaro/shared).
 *
 * What a wire brings each run is said by `run-groups.ts`, and where its picture
 * goes by `video-start-place.ts`. Both engines send as reference images besides:
 *  - the picture of a character, a place, an object or a creature wired to ANY
 *    input, the start frame's included, and the views of the character that the
 *    prompt mentions (`wired-entity-pictures.ts`);
 *  - the pictures put on the node itself;
 *  - those of a script's scenes, beside its words, and on the server the cast
 *    that a Scene names, beside its picture.
 *
 * Each run is read in its own row. It is the most that the run may send, never
 * less than it does: a picture that comes with the run (a message, a webhook's)
 * is there, a set whose size is known when it is made is as large as the model
 * takes, and of the prompts of the runs the one that sends the most counts.
 */
import { outputPipSourceType } from "@nodaro/shared/entities"
import type { VideoRunPictureCounts } from "@nodaro/shared/models"
import { referenceModalityForHandle, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import { rowsHandedOn } from "./counted-list"
import type { PromptWalks } from "./known-prompt-mentions"
import type { ListWire } from "./node-run-lists"
import { isPictureSet, outputMedium } from "./output-medium"
import { promptWiresLeftOut } from "./prompt-wires"
import { landingsOf, pickedFrames, type RunLandings, type WireLanding } from "./run-groups"
import type { StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import { startByWire, type VideoRunStart } from "./video-start-place"
import { hasText, isMadeRows, isOpen, MADE_WORDS, readable, valueCount } from "./video-start-rows"
import { entityPicturesOf } from "./wired-entity-pictures"
import { sceneAssets } from "./wired-images"

/** The inputs that name no place for a picture: what comes there beside words is sent as a reference image. */
const NO_PLACE: ReadonlySet<string> = new Set(["", "prompt", "assets"])
/** What these hand on comes with the run. */
const COMES_WITH_THE_RUN: ReadonlySet<string> = new Set([TELEGRAM_TRIGGER_NODE_TYPE, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, "webhook-trigger"])

const dataOf = (node: EstimateGraphNode): Readonly<Record<string, unknown>> => (node.data as Readonly<Record<string, unknown>> | null | undefined) ?? {}
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const isOnReferences = ({ edge }: ListWire): boolean => referenceModalityForHandle(edge.targetHandle) === "image"

/** An older video's `in` is its prompt. */
const namedInput = (wire: ListWire): ListWire => (wire.edge.targetHandle === "in" ? { ...wire, edge: { ...wire.edge, targetHandle: "prompt" } } : wire)

/** Whether a wire that runs the video, or lands on another input than the references, may bring pictures that nobody can read before the run, as far as its output says. */
function mayListPictures(wire: ListWire): boolean {
  const { each, source, pip, output } = wire
  const rows = each || !isOnReferences(wire) ? output.list()?.rows : undefined
  return rows !== undefined && isMadeRows(rows) && rows.item === MADE_WORDS && ["image", "data"].includes(outputMedium(source, pip))
}

/** How many pictures a wire hands a run at once: one, or a whole set. */
function handedOn({ edge, source, pip, output, unset, each }: ListWire, byRow: boolean): number {
  if (isPictureSet(outputPipSourceType(source.type, pip), pip)) return Infinity
  if (byRow && each) return 1
  const taken = rowsHandedOn({ wire: edge, list: output.list(), unset })
  if (typeof taken === "string") return 1
  return isOpen(taken) ? Infinity : Math.max(valueCount(taken), 1)
}

/**
 * The most pictures that the runs of `video` send, by the row a run is on (`RunGroup.row`): one entry for it, or more
 * where it cannot be told apart. Without a row, every different run of the video.
 */
export function picturesByRun(
  video: VideoStartGraphNode,
  wires: readonly ListWire[],
  graph: StartGraph,
  { nodes, rerunIds, walks, sendsSceneCast }: { readonly nodes: readonly VideoStartGraphNode[]; readonly rerunIds: ReadonlySet<string>; readonly walks: PromptWalks; readonly sendsSceneCast: boolean },
): (row: number | undefined) => readonly VideoRunPictureCounts[] {
  const { extraRefs, referenceImageOrder, connectedRefImageOrder, imageUrl, selectedStartFrameNodeId, selectedEndFrameNodeId } = dataOf(video)
  const isOrdered = [referenceImageOrder, connectedRefImageOrder].some((order) => listOf(order).length > 0)
  const entityPictures = entityPicturesOf(video, { nodes, edges: graph.edges, rerunIds, walks })
  const leavesOut = promptWiresLeftOut({ type: video.type ?? "", data: video.data })
  const named = wires.map(namedInput)
  const landings = landingsOf(graph, video, named)
  const onNode = listOf(extraRefs).filter((ref) => hasText((ref as { readonly url?: unknown } | null)?.url)).length

  const entities = new Map<ListWire, ReturnType<typeof entityPictures>>()
  const entityOn = (wire: ListWire): ReturnType<typeof entityPictures> => {
    if (!entities.has(wire)) entities.set(wire, entityPictures(wire.edge, wire.source))
    return entities.get(wire)
  }

  const placesOf = ({ wire, lands }: WireLanding, byRow: boolean): ReadonlySet<VideoRunStart> => new Set(lands.map((landing) => startByWire(wire, landing, byRow)))

  /** What a wire adds to the references by itself: `added` are those that no input brings, the first of which starts an older video that has no frame. */
  const referencesOn = (one: WireLanding, byRow: boolean): { readonly pictures: number; readonly added?: boolean } => {
    const { edge, source } = one.wire
    // An engine looks for an entity at the wire's own end: not behind a frozen Teleport pair.
    const entity = source.id === edge.source ? entityOn(one.wire) : undefined
    // One that holds no picture yet has the one its wire brings when the run draws it.
    if (entity) return { pictures: entity.pictures || Number(one.lands.some((landing) => landing !== "") && !entity.isTakenOut), added: true }
    if (COMES_WITH_THE_RUN.has(source.type ?? "") && isOnReferences(one.wire)) return { pictures: 1 }
    // Words that the run is still to find ("none" on an input for files) may be the link of a picture.
    if (placesOf(one, byRow).has("images") || (isOnReferences(one.wire) && one.lands.includes("none"))) return { pictures: handedOn(one.wire, byRow) }
    const isCast = sendsSceneCast && source.type === "scene" && NO_PLACE.has(edge.targetHandle ?? "") && !leavesOut(edge.targetHandle, source)
    return { pictures: isCast && one.lands.some((landing) => landing !== "" && landing !== "none") ? sceneAssets(source, nodes) : 0 }
  }

  const { start, end } = pickedFrames(video.data, (id) => graph.nodeOf(id) !== undefined)
  /** A node chosen for a frame in the panel gives it where the run takes no picture of it by a wire. */
  const isPicked = (id: string | undefined, byRow: boolean): boolean =>
    id !== undefined && hasText(graph.shownBy(id)) && !(byRow && wires.some(({ edge, source }) => source.id === id || edge.source === id))

  const countsOf = ({ byRow, wires: brought }: RunLandings): VideoRunPictureCounts => {
    // A saved value of another kind than its field's stops a run that reads it, not the price of one.
    const references = brought.map((one) => readable(() => referencesOn(one, byRow)) ?? { pictures: Infinity })
    const places = brought.map((one) => ({ isEnd: one.wire.edge.targetHandle === "endFrame", places: placesOf(one, byRow) }))
    const isFrame = (isEnd: boolean) => places.some((one) => one.isEnd === isEnd && one.places.has("frame"))
    // The server sends what the nodes in the user's order show where no wire brings the run a picture.
    const isWithout = isOrdered && places.every((one) => !one.places.has("frame") && !one.places.has("images"))
    const inOrder = isWithout ? brought.filter(({ wire }) => isOnReferences(wire) && hasText(wire.output.one())).length : 0
    /**
     * An older video starts from a picture set on it or chosen for it too, and
     * without any from the first that is added to it. It may run from reference
     * images alone: where nobody can read what a list brings it before the run,
     * and it may be pictures, they are taken to be its start frame.
     */
    const startsItself = () => video.type === "image-to-video" && (
      [imageUrl, selectedStartFrameNodeId, selectedEndFrameNodeId].some(hasText)
      || onNode > 0
      || references.some(({ pictures, added }) => added && pictures > 0)
      || brought.some(({ wire }) => mayListPictures(wire))
    )
    return {
      frames: Number(isFrame(false) || isPicked(start, byRow) || startsItself()) + Number(isFrame(true) || isPicked(end, byRow)),
      referenceImages: references.reduce((most, { pictures }) => most + pictures, onNode + inOrder),
    }
  }

  // A long list lands in few ways: each is counted once.
  const counted = new Map<string, VideoRunPictureCounts>()
  return (row) => [...new Set(landings(row).map((run) => {
    const signature = JSON.stringify([run.byRow, run.wires.map(({ lands }) => lands)])
    const known = counted.get(signature) ?? countsOf(run)
    counted.set(signature, known)
    return known
  }))]
}
