/**
 * The pictures the wires of an image node bring its run, counted before the run:
 * a price that goes by the number of pictures reads it.
 *
 * `countImageInputEdges` counts one picture per reference wire. A run may send
 * more than that:
 *  - a unit's list (layers, cut-out objects) on a Bundle wire, the scenes of a
 *    script, a sheet's panels and a 3D render's stills are several pictures;
 *  - a character or a place is sent as several (`wired-entity-pictures.ts`);
 *  - a picture wired to another input (the prompt, Elements) is sent as well;
 *  - a Generate Image with no picture of its own sends those behind the text
 *    steps wired to it.
 *
 * Which picture goes where follows the server's routing (`routeOutput`). Where
 * the two engines differ the count stands for both, so a price read off it may
 * be above a run's, never below.
 */
import { collectAncestorRefs, entityImageUrl, PASSTHROUGH_TYPES, planSheetPanels, resolveEffectiveSourceType, resolveSheetSections, type EntityKind, type SheetFlavour, type SheetType } from "@nodaro/shared/entities"
import { klingImage4ItemsFromSubjects } from "@nodaro/shared/model-catalog"
import { pro3DRenderShotStills } from "@nodaro/shared/scene3d"
import { listColumnMediaType } from "@nodaro/shared/video"
import { countImageInputEdges, manualReferenceImages, parseGroupHandle, referenceModalityForHandle, type SelectorFields } from "@nodaro/shared/workflow"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { drivingLinkMedium } from "./driving-item"
import { nodesOf, wiresInto } from "./graph-index"
import { outputMedium } from "./output-medium"
import { promptWiresLeftOut } from "./prompt-wires"
import { savedListRows } from "./saved-string-list"
import { savedScenes, scenePicturesOnWire } from "./script-scenes"
import { namesTooManyToWrite, selectedItemCount } from "./selected-count"
import { UNIT_LIST_OUTPUTS } from "./unit-list-outputs.generated"
import { hasText, readable, runsEachItem } from "./video-start-rows"
import { entityPicturesOf, type WiredImageGraph } from "./wired-entity-pictures"

const IMAGE_NODES: ReadonlySet<string> = new Set(["generate-image", "modify-image", "reference-board"])

/** The inputs where a picture is no reference: a mask, a frame, a clip to follow, words. */
const NO_REFERENCE_INPUTS: ReadonlySet<string> = new Set([
  "negative", "system-prompt", "startFrame", "endFrame", "audio", "script", "mask", "mask-video", "lottie", "video", "reference", "videoReference",
])

/** The nodes whose picture a Modify Image takes as its source, not as one more picture, on an input that is neither Image nor References. */
const TAKES_THE_SOURCES_PLACE: ReadonlySet<string> = new Set([
  "upload-image", "paint-mask", "generate-image", "reference-board", "image-overlay", "image-collage", ...UNIT_LIST_OUTPUTS.map(({ type }) => type),
])

/** The nodes that hand on what is wired to them: a picture in the browser's run, not in every one of the server's. */
const PASSES_ON: ReadonlySet<string> = new Set(["router", "preview"])
const SCRAPERS: ReadonlySet<string> = new Set(["meta-ads-scrape", "instagram-scrape", "site-capture"])

type NodeData = Readonly<Record<string, unknown>>
const dataOf = (node: EstimateGraphNode): NodeData => (node.data as NodeData | null | undefined) ?? {}
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** Whether this output hands on a picture, one the run is still to make included. */
function handsOnPicture(source: EstimateGraphNode, pip: string | null | undefined, graph: WiredImageGraph, met = new Set<string>()): boolean {
  const data = dataOf(source)
  switch (source.type) {
    case "router":
    case "preview":
      // One that was read before brought none: the first picture ends the walk.
      if (met.has(source.id)) return false
      met.add(source.id)
      return wiresInto(graph.edges)(source.id).some((wire) => {
        const behind = nodesOf(graph.nodes)(wire.source)
        return behind !== undefined && handsOnPicture(behind, wire.sourceHandle, graph, met)
      })
    case "scene":
      return true
    case "generate-script":
      return pip === "images"
    case "webhook-trigger":
      return listOf(data.params).some((param) => {
        const { id, type } = (param ?? {}) as { readonly id?: unknown; readonly type?: unknown }
        return id === pip && type === "imageUrl"
      })
    case "list": {
      const named = listOf(data.columns).findIndex((column) => (column as { readonly handleId?: unknown } | null)?.handleId === pip)
      const cell = savedListRows(data.rows).map((row) => row[Math.max(named, 0)]).find(hasText)
      return listColumnMediaType("list", data, pip) === "image" || (cell !== undefined && drivingLinkMedium(cell) === "image")
    }
    default:
      return outputMedium(source, pip) === "image"
  }
}

/** The panels a sheet holds, or, when the run makes it again, all that its settings ask for. */
function sheetPanels(sheet: EstimateGraphNode, { nodes, edges, rerunIds }: WiredImageGraph): number {
  const { panelUrls, type, flavour } = dataOf(sheet)
  const held = listOf(panelUrls).filter(hasText).length
  if (!rerunIds?.has(sheet.id)) return held
  const kind = wiresInto(edges)(sheet.id)
    .map((wire) => resolveEffectiveSourceType(nodesOf(nodes)(wire.source)?.type, wire.sourceHandle))
    .find((source): source is EntityKind => source === "character" || source === "object" || source === "location")
  const look = (flavour ?? {}) as SheetFlavour
  // Settings no sheet can be made with stop its run, and with it this one.
  const planned = kind && readable(() => planSheetPanels(kind, resolveSheetSections(kind, type as SheetType, look.sections), look).length)
  return planned || held
}

/** How many of the characters, objects and places a scene names stand on the canvas: each is sent beside its own picture. */
function sceneAssets(scene: EstimateGraphNode, nodes: readonly EstimateGraphNode[]): number {
  const { characters, objects, locations } = dataOf(scene)
  const nodeOf = nodesOf(nodes)
  return [characters, objects, locations].flatMap(listOf).filter((asset) => nodeOf(String((asset as { readonly assetId?: unknown } | null)?.assetId))).length
}

/** What one wire brings a run. */
interface Brought {
  /** The pictures sent as references. */
  readonly references: number
  /** Its picture is the source of an edit; anywhere else it is sent when no reference comes. */
  readonly isMain?: true
  /** They are sent whether or not one of them is the source of the edit: a character's, a place's. */
  readonly besideSource?: true
}
const NOTHING: Brought = { references: 0 }
const MAIN: Brought = { references: 0, isMain: true }

/** What a wire brings an image node, by the output it leaves and the input it lands on. */
function brought(wire: FanOutGraphEdge, source: EstimateGraphNode, edits: boolean, graph: WiredImageGraph): Brought {
  const { sourceHandle: pip } = wire
  const type = source.type ?? ""
  const data = dataOf(source)
  // These are references on any input.
  if (type === "reference-sheet") return { references: pip === "panels" ? sheetPanels(source, graph) : 1 }
  if (type === "pro-3d-render" && pip === "stills") {
    // One it is still to make counts as one: how many shots it has is known when it is done.
    const held = pro3DRenderShotStills(listOf(data.generatedResults)[Number(data.activeResultIndex ?? 0)]).length
    return { references: held || Number(graph.rerunIds?.has(source.id) ?? false) }
  }
  if (type === "group" || type === "collect") return parseGroupHandle(pip) === "image" ? { references: 1 } : NOTHING
  if (SCRAPERS.has(type)) return pip === "image" || (type === "site-capture" && !pip) ? { references: 1 } : NOTHING

  const input = wire.targetHandle ?? ""
  if (input === "image") return MAIN
  if (NO_REFERENCE_INPUTS.has(input) || !handsOnPicture(source, pip, graph)) return NOTHING
  const isReferences = referenceModalityForHandle(input) === "image"
  if (type === "scene" && !isReferences) {
    const assets = sceneAssets(source, graph.nodes)
    return edits ? { references: assets, isMain: true } : { references: 1 + assets }
  }
  if (type === "generate-script" && !isReferences) {
    // A script the run writes has no pictures.
    if (graph.rerunIds?.has(source.id)) return NOTHING
    const [scenes, picks] = [savedScenes(data), (wire.data ?? undefined) as SelectorFields | undefined]
    // Where the wire names too many scenes to write out, each counts as one that has its picture.
    return { references: namesTooManyToWrite(scenes.length, picks) ? selectedItemCount(scenes.length, picks) : scenePicturesOnWire(scenes, wire).length }
  }
  if (edits && !isReferences && TAKES_THE_SOURCES_PLACE.has(type)) return MAIN
  const isUnitList = UNIT_LIST_OUTPUTS.some((unit) => unit.type === type && unit.pip === pip)
  return { references: isUnitList ? graph.itemsOnWire(wire) : 1 }
}

/** Whether a wire runs the node on each picture of a list. A script's scenes run it on their words, and bring each run all their pictures. */
const runsOnPictures = (wire: FanOutGraphEdge, source: EstimateGraphNode, graph: WiredImageGraph): boolean =>
  source.type !== "generate-script" && runsEachItem(wire, source) && handsOnPicture(source, wire.sourceHandle, graph)
/** What a wire the prompt leaves out still brings: the item of a list that runs the node, as its picture. */
const itemOf = (wire: FanOutGraphEdge, source: EstimateGraphNode, graph: WiredImageGraph): Brought => (runsOnPictures(wire, source, graph) ? MAIN : NOTHING)

/** The pictures behind the text steps wired to a node: what a Generate Image sends when it has none of its own. */
function picturesBehindTexts(node: EstimateGraphNode, { nodes, edges, rerunIds }: WiredImageGraph): number {
  const nodeOf = nodesOf(nodes)
  const into = wiresInto(edges)
  const wires: FanOutGraphEdge[] = []
  const sources = new Map<string, EstimateGraphNode>()
  // The set grows while it is walked.
  const steps = new Set([node.id])
  for (const step of steps) {
    for (const wire of into(step)) {
      const source = nodeOf(wire.source)
      if (!source) continue
      wires.push(wire)
      sources.set(source.id, source)
      if (PASSTHROUGH_TYPES.has(source.type ?? "")) steps.add(source.id)
    }
  }
  const made = (source: EstimateGraphNode) => (source.type !== "upload-image" && rerunIds?.has(source.id) ? source.id : undefined)
  const pictures = collectAncestorRefs(
    node.id,
    [...sources.values()].map((source) => ({ ...source, type: source.type ?? "", data: dataOf(source) })),
    wires,
    (source) => [source.data.url, entityImageUrl(source.data), source.data.generatedImageUrl].find(hasText) ?? made(source),
  )
  return new Set(pictures).size
}

/**
 * The pictures of an image node's run that `countImageInputEdges` leaves out.
 * `asItems`: the input items of Kling Image 4.0 that `klingImage4EstimatedItems`
 * leaves out, which counts the views of a character on Assets itself.
 */
function picturesLeftOut(node: EstimateGraphNode, graph: WiredImageGraph, asItems = false): number {
  const into = wiresInto(graph.edges)(node.id)
  if (into.length === 0) return 0
  const nodeOf = nodesOf(graph.nodes)
  const edits = node.type === "modify-image"
  const leavesOut = promptWiresLeftOut(node)
  const entityPictures = entityPicturesOf(node, graph)
  /** The items the views of a character make: one subject, but on a Modify Image of a workflow run an item each. */
  const itemsOf = (wire: FanOutGraphEdge, views: number): number => {
    const asSubject = klingImage4ItemsFromSubjects(views, [views])
    const sent = edits ? views : asSubject
    // One of them is counted as the wire's.
    return wire.targetHandle === "assets" ? 1 + sent - asSubject : sent
  }
  const wires = into.flatMap((wire) => {
    const source = nodeOf(wire.source)
    if (!source) return []
    const read = { wire, source, isLeftOut: leavesOut(wire.targetHandle, source), runs: runsOnPictures(wire, source, graph) }
    // An entity is read off the graph: its pictures go even when the prompt leaves its wire out.
    const entity = entityPictures(wire, source)
    if (!entity) return [{ ...read, ...(read.isLeftOut ? itemOf(wire, source, graph) : brought(wire, source, edits, graph)) }]
    return [{ ...read, references: asItems && entity.isCharacter ? itemsOf(wire, entity.pictures) : entity.pictures, besideSource: true as const }]
  })
  const sum = (of: readonly Brought[]) => of.reduce((total, { references }) => total + references, 0)
  const uncounted = (of: typeof wires, sent: number) => Math.max(0, sent - countImageInputEdges(of.map(({ wire }) => wire), node.id, graph.nodes))

  const elsewhere = wires.filter(({ wire }) => wire.targetHandle !== "image")
  // Of the input items a picture wired to Image as well as elsewhere is one, counted there.
  const isRepeat = ({ source, sourceHandle }: FanOutGraphEdge) => asItems && elsewhere.some(({ wire }) => wire.source === source && wire.sourceHandle === sourceHandle)
  const onImage = wires.filter(({ wire }) => wire.targetHandle === "image" && !isRepeat(wire))
  const besideSource = elsewhere.reduce((total, each) => total + uncounted([each], each.references), 0)
  const hasMain = wires.some(({ isMain }) => isMain)
  const { connectedMediaOrder, extractedReferenceUrls, characterDefinitionIds, imageUrl } = dataOf(node)
  if (edits) {
    // The count has the source itself: the picture on Image, the item that runs the
    // node, or the one stored in it. With none of those the first picture is: one
    // of a set on Image, or a character's or a place's, which goes again with the rest.
    const hasSource = hasMain || hasText(imageUrl) || onImage.some((each) => each.besideSource) || wires.some((each) => each.runs && each.references > 0)
    const order = listOf(connectedMediaOrder)
    const placeOf = ({ source }: FanOutGraphEdge) => (order.includes(source) ? order.indexOf(source) : order.length)
    const [first] = wires.filter(({ references }) => references > 0).sort((a, b) => placeOf(a.wire) - placeOf(b.wire))
    const isOfASet = !hasSource && first?.wire.targetHandle === "image"
    return besideSource + uncounted(onImage, sum(onImage) - (isOfASet ? 1 : 0))
  }
  const sure = wires.filter(({ source }) => !PASSES_ON.has(source.type ?? ""))
  // The picture on Image goes when no wire brings a reference.
  const hasReference = sure.some((each) => each.references > 0 && !each.isLeftOut && !(each.besideSource && each.wire.targetHandle === "image"))
  const extra = besideSource + uncounted(onImage, sum(onImage) + (hasMain && !hasReference ? 1 : 0))
  const hasOwn = hasReference || sure.some(({ wire, isMain }) => isMain || wire.targetHandle === "image")
    || manualReferenceImages(node.data).some(({ url }) => hasText(url)) || listOf(extractedReferenceUrls).length > 0 || listOf(characterDefinitionIds).length > 0
  return node.type === "generate-image" && !hasOwn ? extra + picturesBehindTexts(node, graph) : extra
}

/** The pictures wired into a node: `countImageInputEdges`, with what a run of an image node sends beyond it. */
export function wiredImageCount(node: EstimateGraphNode, graph: WiredImageGraph): number {
  const counted = countImageInputEdges(wiresInto(graph.edges)(node.id), node.id, graph.nodes)
  return IMAGE_NODES.has(node.type ?? "") ? counted + picturesLeftOut(node, graph) : counted
}

/** The input items of a Kling Image 4.0 run that `klingImage4EstimatedItems` does not count. */
export const wiredItemsLeftOut = (node: EstimateGraphNode, graph: WiredImageGraph): number =>
  IMAGE_NODES.has(node.type ?? "") ? picturesLeftOut(node, graph, true) : 0
