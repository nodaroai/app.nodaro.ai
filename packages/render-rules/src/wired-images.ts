/**
 * The pictures the wires of an image node bring its run, counted before the run:
 * a price that goes by the number of pictures reads it.
 *
 * `countImageInputEdges` counts one picture per reference wire. A run may send
 * more than that:
 *  - a list on a Bundle wire, the scenes of a script, a sheet's panels and a 3D
 *    render's stills are several pictures;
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
import { nodesOf, oncePerGraph, teleportOriginsOf, wiresInto } from "./graph-index"
import { mentionsRead } from "./known-prompt-mentions"
import { outputMedium } from "./output-medium"
import { promptWiresLeftOut } from "./prompt-wires"
import { savedListRows } from "./saved-string-list"
import { savedScenes, scenePicturesOnWire } from "./script-scenes"
import { namesTooManyToWrite, selectedItemCount } from "./selected-count"
import { UNIT_LIST_OUTPUTS } from "./unit-list-outputs.generated"
import { hasText, readable, runsEachItem } from "./video-start-rows"
import { LISTS_WORDS } from "./wire-landing"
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

const pictureColumns = oncePerGraph((_rows: readonly unknown[]) => new Map<number, boolean>())
/** Whether a column has a link to a picture in any of its rows, among words too. A List is read once per column, however many nodes ask. */
function holdsPictureLink(rows: unknown, column: number): boolean {
  const read = Array.isArray(rows) ? pictureColumns(rows) : undefined
  const holds = read?.get(column) ?? savedListRows(rows).some((row) => {
    const cell = row[column]
    return hasText(cell) && drivingLinkMedium(cell) === "image"
  })
  read?.set(column, holds)
  return holds
}

const isPictureLink = (value: unknown): boolean => hasText(value) && drivingLinkMedium(value) === "image"
const heldLinks = new WeakMap<object, boolean>()
/** Whether a node that lists words or links holds the link of a picture, in what it found last. Read once, however many wires leave it. */
function listsPictureLink(data: NodeData): boolean {
  const holds = heldLinks.get(data) ?? Object.values(data).some((held) => isPictureLink(held) || listOf(held).some(isPictureLink))
  heldLinks.set(data, holds)
  return holds
}

const outputKey = (nodeId: string, pip: string | null | undefined): string => JSON.stringify([nodeId, pip ?? null])
const heldLines = new WeakMap<object, boolean>()
/** Whether an older List, which holds its lines in one text, has the link of a picture among them. */
function linesHoldPictureLink(data: NodeData): boolean {
  const holds = heldLines.get(data) ?? (hasText(data.items) && data.items.split("\n").some((line) => isPictureLink(line.trim())))
  heldLines.set(data, holds)
  return holds
}

/** What is known of a graph's outputs, and how many were asked to know it. */
interface OutputsRead {
  readonly handOn: Map<string, boolean>
  asked: number
}
/** The most outputs asked for one graph: past them one counts as a picture's, so that no price is too low. */
const OUTPUTS_ASKED_AT_MOST = 200_000
const picturesHandedOn = oncePerGraph((_nodes: readonly unknown[]) => new WeakMap<object, OutputsRead>())
/** Whether this output hands on a picture, one the run is still to make included: read once for all wires that leave it. */
function handsOnPicture(source: EstimateGraphNode, pip: string | null | undefined, graph: WiredImageGraph): boolean {
  const byEdges = picturesHandedOn(graph.nodes)
  const read = byEdges.get(graph.edges) ?? { handOn: new Map<string, boolean>(), asked: 0 }
  byEdges.set(graph.edges, read)
  return read.handOn.get(outputKey(source.id, pip)) ?? isPictureOutput(source, pip, graph, read)
}

/** Whether an output is the pictures of a Group or a feed, which `brought` counts by themselves where they are wired straight in. */
const isWholeSet = ({ type }: EstimateGraphNode, pip: string | null | undefined): boolean =>
  type === "group" || type === "collect" ? parseGroupHandle(pip) === "image" : SCRAPERS.has(type ?? "") && (pip === "image" || (type === "site-capture" && !pip))

interface Asked {
  readonly key: string
  readonly source: EstimateGraphNode
  readonly pip: string | null | undefined
  /** The output that it was asked for. */
  readonly ahead?: Asked
}
/** The outputs behind this one are asked in turn, each once: a chain may be as long as its graph, or a ring. What is learned of them is kept. */
function isPictureOutput(source: EstimateGraphNode, pip: string | null | undefined, graph: WiredImageGraph, read: OutputsRead): boolean {
  const [nodeOf, into] = [nodesOf(graph.nodes), wiresInto(graph.edges)]
  const first: Asked = { key: outputKey(source.id, pip), source, pip }
  const met = new Set([first.key])
  const asked = [first]
  /** All that this one was asked for hand its picture on. */
  const found = (one: Asked | undefined): true => {
    for (let at = one; at; at = at.ahead) read.handOn.set(at.key, true)
    return true
  }
  for (const one of asked) {
    if (++read.asked > OUTPUTS_ASKED_AT_MOST) return true
    const picture = pictureOn(one.source, one.pip)
    if (picture === true) return found(one)
    if (picture === false) continue
    for (const wire of into(one.source.id)) {
      const key = outputKey(wire.source, wire.sourceHandle)
      const behind = nodeOf(wire.source)
      if (!behind || met.has(key) || !picture(wire)) continue
      met.add(key)
      if (isWholeSet(behind, wire.sourceHandle) || read.handOn.get(key)) return found(one)
      if (read.handOn.get(key) === undefined) asked.push({ key, source: behind, pip: wire.sourceHandle, ahead: one })
    }
  }
  // None behind any of them.
  for (const key of met) read.handOn.set(key, false)
  return false
}

const EVERY_WIRE = (): boolean => true
/** Whether an output is a picture's by itself; else the wires into its node that may bring it one. */
function pictureOn(source: EstimateGraphNode, pip: string | null | undefined): boolean | ((wire: FanOutGraphEdge) => boolean) {
  const data = dataOf(source)
  switch (source.type) {
    case "router":
    case "preview":
    case "teleport-send":
    case "teleport-receive":
      return EVERY_WIRE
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
      if (listColumnMediaType("list", data, pip) === "image" || holdsPictureLink(data.rows, Math.max(named, 0))) return true
      if (listOf(data.rows).length === 0 && linesHoldPictureLink(data)) return true
      // What fills a column of words may be links; an older wire fills every column.
      return ({ targetHandle }) => targetHandle === `${pip}_in` || !targetHandle?.endsWith("_in")
    }
    default:
      if (outputMedium(source, pip) === "image") return true
      if (!LISTS_WORDS.has(source.type ?? "") || source.type === "text-prompt") return false
      return listsPictureLink(data) || EVERY_WIRE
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
export function sceneAssets(scene: EstimateGraphNode, nodes: readonly EstimateGraphNode[]): number {
  const { characters, objects, locations } = dataOf(scene)
  const nodeOf = nodesOf(nodes)
  return [characters, objects, locations].flatMap(listOf).filter((asset) => nodeOf(String((asset as { readonly assetId?: unknown } | null)?.assetId))).length
}

/** The output a wire hands on. */
interface HandedBy {
  readonly source: EstimateGraphNode
  readonly pip: string | null | undefined
}
/** What a wire hands on: behind a Teleport that is left out of the run, which its graph still names, the output that enters the pair. */
function handedBy(wire: FanOutGraphEdge, { nodes, edges }: WiredImageGraph): HandedBy | undefined {
  const origin = teleportOriginsOf(nodes, edges)(wire.source)
  const source = nodesOf(nodes)(origin?.nodeId ?? wire.source)
  return source && { source, pip: origin ? origin.sourceHandle : wire.sourceHandle }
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

/** What a wire brings an image node, by the output it leaves and the input it lands on. `edits`: what a Modify Image works on, its own picture or the first one it is handed. */
function brought(wire: FanOutGraphEdge, { source, pip }: HandedBy, edits: false | "its own picture" | "the first picture", graph: WiredImageGraph): Brought {
  const type = source.type ?? ""
  const data = dataOf(source)
  // These are references on any input.
  if (type === "reference-sheet") return { references: pip === "panels" ? sheetPanels(source, graph) : 1 }
  if (type === "pro-3d-render" && pip === "stills") {
    // One it is still to make counts as one: how many shots it has is known when it is done.
    const held = pro3DRenderShotStills(listOf(data.generatedResults)[Number(data.activeResultIndex ?? 0)]).length
    return { references: held || Number(graph.rerunIds?.has(source.id) ?? false) }
  }
  if (type === "group" || type === "collect" || SCRAPERS.has(type)) return isWholeSet(source, pip) ? { references: graph.itemsOnWire(wire) } : NOTHING

  const input = wire.targetHandle ?? ""
  // A Bundle on Image is the picture to work on, and further ones to look at.
  if (input === "image") return { references: graph.itemsOnWire(wire) - 1, isMain: true }
  if (NO_REFERENCE_INPUTS.has(input) || !handsOnPicture(source, pip, graph)) return NOTHING
  const isReferences = referenceModalityForHandle(input) === "image"
  if (type === "scene" && !isReferences) {
    const assets = sceneAssets(source, graph.nodes)
    return edits === "the first picture" ? { references: assets, isMain: true } : { references: 1 + assets }
  }
  if (type === "generate-script" && !isReferences) {
    // A script the run writes has no pictures.
    if (graph.rerunIds?.has(source.id)) return NOTHING
    const [scenes, picks] = [savedScenes(data), (wire.data ?? undefined) as SelectorFields | undefined]
    // Where the wire names too many scenes to write out, each counts as one that has its picture. A run of its own for each scene has that scene's.
    const pictures = namesTooManyToWrite(scenes.length, picks) ? selectedItemCount(scenes.length, picks) : scenePicturesOnWire(scenes, wire).length
    return { references: Math.min(pictures, graph.itemsOnWire(wire)) }
  }
  if (edits === "the first picture" && !isReferences && TAKES_THE_SOURCES_PLACE.has(type)) return MAIN
  return { references: graph.itemsOnWire(wire) }
}

/** Whether a wire runs the node on each picture of a list. A script's scenes run it on their words, and bring each run all their pictures. */
const runsOnPictures = (wire: FanOutGraphEdge, { source, pip }: HandedBy, graph: WiredImageGraph): boolean =>
  source.type !== "generate-script" && runsEachItem({ ...wire, sourceHandle: pip }, source) && handsOnPicture(source, pip, graph)
/** What a wire the prompt leaves out still brings: the item of a list that runs the node, as its picture. */
const itemOf = (wire: FanOutGraphEdge, by: HandedBy, graph: WiredImageGraph): Brought => (runsOnPictures(wire, by, graph) ? MAIN : NOTHING)

interface CountedBehind {
  readonly nodes: WiredImageGraph["nodes"]
  readonly rerunIds: WiredImageGraph["rerunIds"]
  readonly pictures: number
}
const countedBehind = oncePerGraph((_edges: readonly FanOutGraphEdge[]) => new Map<string, CountedBehind>())
/** The pictures behind the text steps wired to a node: what a Generate Image sends when it has none of its own. Counted once for the many settings a run of it may be priced at. */
function picturesBehindTexts(node: EstimateGraphNode, graph: WiredImageGraph): number {
  const { nodes, edges, rerunIds } = graph
  const counted = countedBehind(edges)
  const known = counted.get(node.id)
  if (known && known.nodes === nodes && known.rerunIds === rerunIds) return known.pictures
  const pictures = countBehindTexts(node, graph)
  counted.set(node.id, { nodes, rerunIds, pictures })
  return pictures
}

function countBehindTexts(node: EstimateGraphNode, { nodes, edges, rerunIds }: WiredImageGraph): number {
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
  /** The first picture is the one to work on where nothing else is; those after it are looked at. */
  let worksOn: "its own picture" | "the first picture" | false = edits && (hasText(dataOf(node).imageUrl) || into.some(({ targetHandle }) => targetHandle === "image") ? "its own picture" : "the first picture")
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
    const by = handedBy(wire, graph)
    if (!by) return []
    const { source } = by
    const read = { wire, source, isLeftOut: leavesOut(wire.targetHandle, source), runs: runsOnPictures(wire, by, graph) }
    // An entity is read off the graph: its pictures go even when the prompt leaves its wire out.
    const entity = entityPictures(wire, source)
    if (!entity) {
      const what = read.isLeftOut ? itemOf(wire, by, graph) : brought(wire, by, worksOn, graph)
      if (what.isMain && worksOn) worksOn = "its own picture"
      return [{ ...read, ...what }]
    }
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
    // Of several wires on Image, each after the first brings one more.
    const furtherWires = Math.max(0, onImage.filter(({ isMain }) => isMain).length - 1)
    return besideSource + uncounted(onImage, sum(onImage) + furtherWires - (isOfASet ? 1 : 0))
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

const ENTITIES: ReadonlySet<string> = new Set(["character", "location", "object", "creature"])
/** The most different prompts of one node's runs that are counted one by one. */
const PROMPTS_COUNTED_AT_MOST = 200
/** The most characters that are scanned for what the prompts of one node's runs mention. */
const SCANNED_AT_MOST = 5_000_000

/**
 * How the runs of an image node differ in the pictures they send, for
 * `RunCounter.groups`: each row's prompt may mention others of a character or a
 * place. Undefined where no such thing is wired to the node, whose runs all send
 * as many. `rowOf` gives the row to count a run by, none for one that is counted as
 * the run with the most: also each run past what is read of them.
 */
export function picturesByRow(node: EstimateGraphNode, graph: WiredImageGraph, valueOnWire: (wire: FanOutGraphEdge, row: number) => string | undefined): { readonly alike: (row: number | undefined) => string; readonly rowOf: (row: number | undefined) => number | undefined } | undefined {
  if (!IMAGE_NODES.has(node.type ?? "")) return undefined
  const nodeOf = nodesOf(graph.nodes)
  const into = wiresInto(graph.edges)
  const sources = into(node.id).flatMap((wire) => ({ wire, source: nodeOf(wire.source) }))
  if (!sources.some(({ wire, source }) => ENTITIES.has(resolveEffectiveSourceType(source?.type, wire.sourceHandle) ?? ""))) return undefined
  // The wires a prompt may be read from: those into the node, and into a Text wired to it.
  const wires = sources.flatMap(({ wire, source }) => (source?.type === "text-prompt" ? [wire, ...into(source.id)] : [wire]))
  const counted = new Map<string, string>()
  let scanned = 0
  /** A number for all texts that mention the same: a row is told by them, however long they are. */
  const saying = new Map<string, number>()
  const readOf = (value: string | undefined): string | undefined => {
    if (!hasText(value)) return ""
    // Nothing new is scanned once no further prompt is counted.
    const read = mentionsRead(graph.nodes, value, counted.size >= PROMPTS_COUNTED_AT_MOST ? 0 : SCANNED_AT_MOST - scanned)
    if (!read) return undefined
    scanned += read.scanned
    // A text that names another node may mention what that one does.
    const said = [read.mentions, ...read.names].join("\n")
    const place = saying.get(said) ?? saying.size
    saying.set(said, place)
    return String(place)
  }
  const alike = (row: number | undefined): string => {
    if (row === undefined) return ""
    const parts: string[] = []
    for (const wire of wires) {
      const part = readOf(valueOnWire(wire, row))
      if (part === undefined) return ""
      parts.push(part)
    }
    const said = parts.join(" ")
    const known = counted.get(said)
    if (known !== undefined) return known
    if (counted.size >= PROMPTS_COUNTED_AT_MOST) return ""
    const count = String(wiredImageCount(node, { ...graph, inRun: (wire) => valueOnWire(wire, row) }))
    counted.set(said, count)
    return count
  }
  return { alike, rowOf: (row) => (alike(row) === "" ? undefined : row) }
}

/** The input items of a Kling Image 4.0 run that `klingImage4EstimatedItems` does not count. */
export const wiredItemsLeftOut = (node: EstimateGraphNode, graph: WiredImageGraph): number =>
  IMAGE_NODES.has(node.type ?? "") ? picturesLeftOut(node, graph, true) : 0
