/**
 * Input resolver — wires upstream node outputs into downstream node inputs.
 * Backend equivalent of frontend resolveNodeInputs().
 * Stateless function with no React/Zustand dependencies.
 */

import { UNIT_NODE_DESCRIPTORS, unitDescriptorOf } from "../../lib/unit-descriptors.js"
import { composeSet, unitPipKindOf, unitsWith } from "../../lib/unit-compose.js"
// @registry-enumerates ENTITY_SUBJECT_TARGET_TYPES carries every node unit with the "input:entity-subject" capability
// @registry-enumerates TEXT_SOURCE_NODE_TYPES carries every node unit whose primary output is text
// @registry-enumerates routedAs also asks the output pip of the one source type it is given (unitDescriptorOf)
import type {
  SimpleNode,
  SimpleEdge,
  NodeExecutionState,
  ResolvedInputs,
} from "./types.js"
import { extractSavedNodeOutput, getPrimaryOutput, savedOutputFor, ANALYSIS_PRODUCER_TYPES } from "./output-extractor.js"
import {
  pro3DRenderShotStills
} from "@nodaro/shared/scene3d"
import {
  RESOLVED_AT_MOST,
  VARIABLES_HANDLE_ID,
  type ListFanOut,
  FRAME_TARGET_HANDLES,
  REFERENCE_HANDLE_MAP,
  IMAGE_VIDEO_REFERENCE_NODE_TYPES,
  isFanOutUrlItem,
  referenceModalityForHandle,
  parseGroupHandle
} from "@nodaro/shared/workflow"
import {
  SOCIAL_POST_NODE_TYPES,
  socialSearchPostVideo,
  isTelegramAccountTriggerNamedHandle,
} from "@nodaro/shared/social"
import {
  PARAMETER_NODE_TYPES,
  getParameterValue
} from "@nodaro/shared/catalogs"
import {
  VIDEO_PRODUCER_TYPES,
  AUDIO_PRODUCER_TYPES,
  DYNAMIC_PRODUCER_TYPES,
  isFanInEdge,
  isFanInNodeType,
  clipNotesFrom,
  fanOutItemMeta,
  isRenderNodeType,
  isRenderDataHandle,
  loneMediaUrlKind,
  isLoneMediaLinkSource,
} from "@nodaro/shared/nodes"
import {
  editPlanSourceDurationSec,
  videoLinkPageUrl,
  VIDEO_OVERLAY_LAYER_PLAN_HANDLE,
  videoOverlaySlotOfHandle,
  videoOverlayWiredLayerKind,
  declaredOutputMediaType,
  listColumnMediaType,
} from "@nodaro/shared/video"
import {
  SUNO_TRACK_SOURCE_TYPES,
  sunoSeparateHandleIds,
} from "@nodaro/shared/models"
import { overlayHandleIndex } from "../../providers/image/overlay-contract.js"
import { editPlanTranscriptOrigin } from "@nodaro/shared/edl"
import {
  CAMERA_SWITCH_SPEAKER_MAP_HANDLE,
  cameraSwitchSpeakerMapLanding,
  drawnSourceId,
  editPlanProducerKind,
  fileAddress,
  gatherWire,
  handedOnTaskOf,
  isUseCaseNodeType,
  linkLandsAs,
  listFanOutOf,
  listWireDefault,
  pickOnWire,
  pictureWithNoPlace,
  placedAs,
  placeWire,
  promptWiresLeftOut,
  readWire,
  runForwardedVideoLengthSec,
  scenePicture,
  usecaseResultIsText,
  writePlaced,
  type PlacedSlot,
  type PlacedValue,
  type UpstreamTaskGraph,
  type WirePick,
} from "@nodaro/render-rules"
import { UGC_CREATOR_PICKER_TYPES, UGC_NODE_TYPES } from "@nodaro/shared/ugc"
import { PERSON_FIELD_BY_DIMENSION } from "@nodaro/prompts/person"
import { PICKER_CATALOGS } from "@nodaro/prompts/picker-catalogs"
import { SUBJECT_CUSTOM_AGE_KEY } from "@nodaro/prompts/prompt-builder"
import { promptPlacementField } from "@nodaro/prompts/prompt-fields"
import { routeUseCaseInput } from "./use-case-inputs.js"
import { routeUnitInput } from "./unit-inputs.js"
import { textAt } from "./node-ref-map.js"
import { savedDataAllowed, splitMediaPartsFor } from "./saved-data.js"
import { getNodeOutput, outputListOf, sceneAt, shownOutput, wireGraph, type WireGraph } from "./wire-lists.js"
import { behindTeleports } from "./wire-in-run.js"
import { IMAGE_URL_RE, VIDEO_URL_RE, AUDIO_URL_RE } from "./inline-executor.js"

export { getNodeOutput } from "./wire-lists.js"

/**
 * The fields a picker node sets, by its catalog: the value field and every
 * dimension's field — and beside the Person catalog's age, the literal age in
 * years an `age-custom` pick reads (`SUBJECT_CUSTOM_AGE_KEY`), which a sampled
 * creator's adult floor reads too. Undefined for a node with no catalog. The
 * editor's resolver holds the same rule (node-input-resolver.ts); the two
 * resolvers' tests pin the same records.
 */
function pickerFieldsOf(type: string): readonly string[] | undefined {
  const catalog = PICKER_CATALOGS.find((c) => c.nodeType === type)
  if (!catalog) return undefined
  const fields = [...(catalog.valueField ? [catalog.valueField] : []), ...(catalog.dimensions ?? []).map((d) => d.field)]
  return fields.includes(PERSON_FIELD_BY_DIMENSION.age) ? [...fields, SUBJECT_CUSTOM_AGE_KEY] : fields
}

/** A picker node's own set fields: the fields its catalog names, an empty value (blank, none, an empty list) dropped. */
function pickerOwnFields(data: Readonly<Record<string, unknown>>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.flatMap((field) => {
    const value = data[field]
    const empty = value === undefined || value === null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0)
    return empty ? [] : [[field, value] as const]
  }))
}

/**
 * What a wire counts as on the input it is on. A pip that emits a plain medium
 * although its node is no producer of it (UGC Creator's `image`, the lane of a
 * Group, a typed column of a List, the sheet of a Reference Sheet) is an upload of
 * that kind, or a Text: what the editor's validators judge the wire by, so it
 * reaches every input it connects to (`placedAs`, @nodaro/render-rules). A node
 * unit's image pip (the pip the wire leaves; an edge naming none reads its first
 * output) is an Upload Image whatever the unit's type (decided 2026-11-11); its
 * video and audio pips are the unit, by its producer set. Every other wire is its
 * node. The value was read from the node itself.
 */
function countsAs(node: SimpleNode, sourceHandle: string | null | undefined, state: NodeExecutionState | undefined): string {
  // An older wire out of Split into Chunks names no pip: it hands on the video parts, else the audio parts.
  if (node.type === "split-media" && !sourceHandle) return splitMediaPartsFor(node, state, "video") ? "upload-video" : "upload-audio"
  if (node.type === "scene" && state?.output?.sceneOutputs) return SCENE_FILE[sourceHandle ?? ""] ?? "upload-video"
  const unit = unitDescriptorOf(node.type)
  return unit && unitPipKindOf(unit, sourceHandle) === "image" ? "upload-image" : placedAs(node, sourceHandle)
}

type Medium = "image" | "video" | "audio"
const UPLOAD_OF: Readonly<Record<Medium, string>> = { image: "upload-image", video: "upload-video", audio: "upload-audio" }
/** Where Generate Text looks at a file of each kind that its Prompt brings. */
const LOOKED_AT_ON: ReadonlyMap<string, string> = new Map([[UPLOAD_OF.image, "references"], [UPLOAD_OF.video, "reference-videos"], [UPLOAD_OF.audio, "reference-audio"]])
const SCENE_FILE: Readonly<Record<string, string>> = { last_frame: UPLOAD_OF.image, audio_track: UPLOAD_OF.audio }
/** Nodes that change the first picture on Image and look at the others. */
const TAKES_FURTHER_PICTURES: ReadonlySet<string> = new Set(["modify-image", "image-to-image"])
/** A place for a file and for nothing else. */
export const isOnlyForAFile = (type: string, handle: string | null | undefined): boolean =>
  !linkLandsAs("https://file.invalid/a.png", { type, handle }, false).words
/** A record on an input for a file: the ticket of a clip, which UGC Clips hands UGC Clip, or a post, whose video Video Analysis reads. */
const isRecordFor = (type: string, value: string): boolean => (UGC_NODE_TYPES.has(type) || type === "video-analysis") && value.trimStart().startsWith("{")
/** Inputs whose words are a setting of the node, read where its settings are (`resolveFieldMappings`, the sound of a video), never its prompt. */
const isFieldInput = (handle: string | null | undefined): boolean => handle?.startsWith("field-") === true
const AUDIO_STYLE = "audio-style"
/** Lists of words that are no text step to the connection rules. */
const HOLDS_WORDS: ReadonlySet<string> = new Set(["list", "filter-list", "sort-list", "merge-lists", "deduplicate", "selector", "json-process", "extract-field", "split-text", "text-prompt"])
const VIDEO_GENERATION_TYPES: ReadonlySet<string> = new Set(["generate-video", "generate-video-pro", "image-to-video", "text-to-video"])
/**
 * Sources whose picture, clip or words go, in a run that no list makes, to the main
 * input of their kind whatever input the wire is on, but for the frames and the
 * references of a video. In a run that a list makes they land on their own input.
 */
const LANDS_BY_ITS_KIND: ReadonlySet<string> = new Set(["group", "collect", "meta-ads-scrape", "instagram-scrape", "reference-sheet"])
const landsOnItsInput = (type: string, target: string, handle: string | null | undefined): boolean =>
  !LANDS_BY_ITS_KIND.has(type) || (VIDEO_GENERATION_TYPES.has(target) && (referenceModalityForHandle(handle) !== null || FRAME_TARGET_HANDLES.has(handle ?? "")))

/**
 * A node that ran several times, as the run that made `file`: the supplier's ids it
 * hands on are those kept with that result, and none where none are kept. Undefined
 * for a node that holds one result, or none that is this file.
 */
function asMakerOf(file: string, source: SimpleNode, nodeStates: Record<string, NodeExecutionState>): { readonly source: SimpleNode; readonly nodeStates: Record<string, NodeExecutionState> } | undefined {
  const none = { kieTaskId: undefined, outputKieTaskId: undefined, sunoTrackId: undefined, sunoTaskId: undefined }
  const state = nodeStates[source.id]
  const as = (ids: object, sunoStemIds?: Record<string, string>) => ({
    source: { ...source, data: { ...source.data, ...none } },
    nodeStates: { ...nodeStates, [source.id]: { ...state!, output: { ...state!.output, ...none, sunoStemIds, ...ids } } },
  })
  if (state?.output && !savedDataAllowed(state)) {
    const made = state.output.listResults?.indexOf(file) ?? -1
    return made < 0 ? undefined : as(state.output.listResultTasks?.[made] ?? {})
  }
  const results = Array.isArray(source.data.generatedResults) ? (source.data.generatedResults as ReadonlyArray<Record<string, unknown> | null>) : []
  const made = results.length > 1 ? results.findIndex((result) => result?.url === file) : -1
  if (made < 0) return undefined
  const { kieTaskId, outputKieTaskId, sunoTrackId, sunoTaskId } = results[made]!
  const data = { ...source.data, kieTaskId, outputKieTaskId, sunoTrackId, sunoTaskId, activeResultIndex: made }
  return { source: { ...source, data }, nodeStates: state ? as({}, state.output?.sunoStemIds).nodeStates : nodeStates }
}

/** One wire, with what it is placed as. */
interface PlacedWire {
  readonly edge: SimpleEdge
  /** The node the value was read from, through any teleport. */
  readonly source: SimpleNode
  /** The type its value counts as on this input (`countsAs`). */
  readonly as: string
  readonly sourceHandle: string | null | undefined
}

/**
 * The order the wires are placed in: as drawn, but for two steps of which the list
 * that makes the runs must come first (the clip of Merge Video & Audio: a further
 * one is a sound track) or last (a layer of Video Overlay is of the kind of its last wire).
 */
function inPlacingOrder(edges: readonly SimpleEdge[], targetType: string, driver: string | undefined): readonly SimpleEdge[] {
  const makesTheRuns = edges.filter(({ id }) => id === driver)
  const others = edges.filter(({ id }) => id !== driver)
  if (targetType === "merge-video-audio") return [...makesTheRuns, ...others]
  return targetType === "video-overlay" ? [...others, ...makesTheRuns] : edges
}

/** The file a message carries, on an input that takes a file: its text is no address. */
function fileOfMessage(source: SimpleNode, sourceHandle: string | null | undefined, handle: string | null | undefined, state: NodeExecutionState | undefined): string | undefined {
  if (source.type !== "telegram-trigger" && source.type !== "telegram-account-trigger") return undefined
  if (source.type === "telegram-account-trigger" && isTelegramAccountTriggerNamedHandle(sourceHandle)) return undefined
  const { imageUrl, videoUrl, audioUrl } = state?.output ?? {}
  if (/audio|music/i.test(handle ?? "")) return audioUrl ?? videoUrl
  return /video|clip|sources/i.test(handle ?? "") ? videoUrl ?? audioUrl : imageUrl ?? videoUrl ?? audioUrl
}

/**
 * Resolve all inputs for a target node from its upstream connected nodes.
 *
 * `listIterationIndex` is the ROW a fan-out iteration reads (`FanOutPlan.rows`),
 * not its iteration number: with Repeat xN the copies of a row share it, and a row
 * whose driving cell is empty keeps its number for the other wires. A run that no
 * list makes has none. Each wire is read for that row by its own list, range and
 * mode (`readWire`, @nodaro/render-rules) and lands on its own input; an empty cell
 * contributes nothing and never falls back to another value. `drivingWires`
 * (`FanOutPlan.wireIds`) are the wires whose lists make the runs: where an input
 * holds one value, theirs has the last word.
 */
export function resolveNodeInputs(
  targetNode: SimpleNode,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
  listIterationIndex?: number,
  drivingWires: readonly string[] = [],
): ResolvedInputs {
  const graph = wireGraph(allNodes, edges, nodeStates, triggerData)
  const { nodeById } = graph
  const targetType = targetNode.type
  const incomingEdges = graph.wiresInto(targetNode.id)
  const inputs: ResolvedInputs = drivingWires.length > 0 ? { drivingWires } : {}
  const row = listIterationIndex ?? undefined
  const hasRow = row !== undefined
  const driver = drivingWires.at(-1)

  // Prompt-handle injection control: a source placed via {label} in the
  // consumer's prompt/negative — or when Inject Prompt is off — must NOT also
  // flow into inputs.prompt (no double). The one rule both engines read.
  const leavesOut = promptWiresLeftOut(targetNode, promptPlacementField(targetType))

  const place = (into: ResolvedInputs, output: string | undefined, wire: PlacedWire, index: number): PlacedSlot | void => {
    const made = hasRow && output ? asMakerOf(output, wire.source, nodeStates) : undefined
    return placeOnInput(into, output, made ? { ...wire, source: made.source } : wire, targetNode, made ? { ...graph, nodeStates: made.nodeStates } : graph, index)
  }
  // One value of a wire in a run with a row: an input for a file takes a file.
  const isRefused = (value: string, handle: string | null | undefined): boolean =>
    hasRow && (handle === AUDIO_STYLE || isOnlyForAFile(targetType, handle)) && !fileAddress(value) && !isRecordFor(targetType, value)
  const placedByWire = new Map<string, readonly PlacedValue[]>()
  let sceneWords: string | undefined
  /** The pictures of a Bundle after the one its input holds, where the node takes several. */
  let further: readonly string[] = []

  /** A script's scenes: the picture of each on the wire's own input, and its words as the prompt. */
  const takeScenes = (wire: PlacedWire, words: readonly string[], scenes: readonly number[], isLeftOut: boolean): void => {
    const { edge, source } = wire
    const pictures = scenes.flatMap((scene) => scenePicture(sceneAt(nodeStates[source.id], scene)) ?? [])
    const isNamed = isOnlyForAFile(targetType, edge.targetHandle) || targetType === "component"
    const ownPictures = isNamed
      ? placeWire(inputs, pictures, (into, url, index) => place(into, url, { ...wire, as: UPLOAD_OF.image }, index))
      : []
    if (!isNamed && pictures.length > 0) inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...pictures]
    const said = isLeftOut && edge.id !== driver ? "" : words.join("\n")
    if (isNamed && targetType !== "component") {
      // The prompt is these words only when nothing else brings it any.
      sceneWords ??= said || undefined
      placedByWire.set(edge.id, ownPictures)
      return
    }
    const own = said && ownPictures.length === 0
      ? placeWire(inputs, [said], (into, value, index) => place(into, value, { ...wire, as: "text-prompt" }, index))
      : []
    placedByWire.set(edge.id, [...own, ...ownPictures])
  }

  /** Reads one wire for this run and places what it hands on. */
  const takeWire = (edge: SimpleEdge): void => {
    const origin = behindTeleports(edge, graph)
    if (!origin) return
    const { source, sourceHandle } = origin
    const handle = edge.targetHandle
    const isDriver = edge.id === driver
    // Prompt-handle suppression. The list that makes the runs still hands each its file.
    const isLeftOut = leavesOut(handle, source)
    if (isLeftOut && !isDriver) return

    // UGC Cards' notes: each clip's warnings and real length, from UGC Clip's
    // per-item notes channel (fan-out) or its single output — never URLs (spec §6.4.3).
    if (targetType === "ugc-cards" && handle === "notes") {
      const out = nodeStates[source.id]?.output
      inputs.clipNotes = clipNotesFrom(out?.listResultMeta, out ? fanOutItemMeta(out) : undefined)
      return
    }

    const pick = (edge.data ?? undefined) as WirePick | undefined
    const unset = listWireDefault(source.type, sourceHandle)
    const shown = (): string | undefined => (hasRow && source.type === "text-prompt" ? textAt(source, row, graph) : shownOutput(source, sourceHandle, graph))

    // Steps that take a whole list in one run, and fold it into one value. Per
    // EDGE, not per node: Choose Best folds every wire, Content Ideas only its
    // `recipes` wire — FAN_IN_TARGETS in @nodaro/shared.
    if (isFanInEdge(targetType, handle)) {
      const taken = gatherWire(outputListOf(source, sourceHandle, graph, targetType), pick, targetType, targetType === "split-text" ? unset : "each")
      const values = taken.kind === "values" ? taken.values : taken.kind === "shown" ? [shown() ?? ""].filter(Boolean) : []
      if (values.some(Boolean)) inputs.inputs = [...(inputs.inputs ?? []), ...values]
      return
    }

    if (hasRow && isFieldInput(handle)) return
    const aim = { type: targetType, handle }
    const read = pickOnWire(source, aim, pick)
    const reading = readWire(outputListOf(source, sourceHandle, graph), read, unset, row)
    if (reading.kind === "none") return
    const isBundle = read?.outputMode === "all"
    const counted = countsAs(source, sourceHandle, nodeStates[source.id])
    // Generate Text looks at a file its Prompt brings, a List's column or an upload, as a file of its own kind.
    const lookedAtOn = targetType === "llm-chat" && (!handle || handle === "prompt") ? LOOKED_AT_ON.get(counted) : undefined
    const as = lookedAtOn || hasRow || source.type === "scene" || (isBundle && reading.kind === "values") || landsOnItsInput(source.type, targetType, handle)
      ? counted
      : source.type
    const wire: PlacedWire = { edge: lookedAtOn ? { ...edge, targetHandle: lookedAtOn } : edge, source, as, sourceHandle }

    if (reading.kind === "shown") {
      const file = isOnlyForAFile(targetType, handle) ? fileOfMessage(source, sourceHandle, handle, nodeStates[source.id]) : undefined
      const value = file ?? shown()
      if (!value) place(inputs, value, wire, 0)
      else if (!isRefused(value, handle)) placedByWire.set(edge.id, placeWire(inputs, [value], (into, one, index) => place(into, one, wire, index)))
      return
    }
    const values = source.type === "list" ? reading.values.map((value) => value.trim()) : reading.values
    // A carousel post: every value is a media item, a clip where its ending says so.
    if (isBundle && SOCIAL_POST_NODE_TYPES.has(targetType) && targetNode.data?.action === "post-carousel") {
      inputs.mediaItems = [...(inputs.mediaItems ?? []), ...values.map((url) => ({ type: VIDEO_URL_RE.test(url) ? "video" as const : "photo" as const, url }))]
      return
    }
    if (reading.scenes) {
      takeScenes(wire, values, reading.scenes, isLeftOut)
      return
    }

    const holdsWords = HOLDS_WORDS.has(as) || isLoneMediaLinkSource(as)
    // A post takes a lone link out of a text step by its own rule, where its words are placed.
    const isItsOwn = SOCIAL_POST_NODE_TYPES.has(targetType) && isLoneMediaLinkSource(source.type)
    const lands = values.map((value): { readonly value: string; readonly file?: Medium; readonly words: boolean } => {
      const isRead = holdsWords && !isItsOwn && isFanOutUrlItem(value) && (hasRow || isOnlyForAFile(targetType, handle))
      return { value, ...(isRead ? linkLandsAs(value, aim, isDriver) : { words: true }) }
    })
    const told = holdsWords && (isLeftOut || (hasRow && handle === AUDIO_STYLE)) ? [] : lands.filter(({ words, value }) => words && !isRefused(value, handle)).map(({ value }) => value)
    const isJoined = isBundle && holdsWords && told.length > 1
    // Video Analysis reads the address of a page as a Text's; a List counts as a source of clips there.
    const wordsAs: PlacedWire = targetType === "video-analysis" && as === "list" ? { ...wire, as: "text-prompt" } : wire
    const own = placeWire(inputs, isJoined ? [told.join(", ")] : told, (into, value, index) => place(into, value, wordsAs, index))
    const files = lands.flatMap(({ value, file }) => (file ? [{ value, file }] : []))
    // A link on that Prompt too.
    const linkedAs = (file: Medium): PlacedWire => {
      const as = UPLOAD_OF[file]
      return targetType === "llm-chat" ? { ...wire, as, edge: { ...edge, targetHandle: LOOKED_AT_ON.get(as) } } : { ...wire, as }
    }
    const ownFiles = placeWire(inputs, files.map(({ value }) => value), (into, value, index) => place(into, value, linkedAs(files[index]!.file), index))
    // The words of a link are an address: they never take the place of a prompt.
    const isAddress = files.length > 0 || (holdsWords && told.some(isFanOutUrlItem))
    placedByWire.set(edge.id, [...(isAddress ? [] : own), ...ownFiles])
    if (isBundle && (targetType === "video-composer" || (handle === "image" && TAKES_FURTHER_PICTURES.has(targetType))) && inputs.imageUrl === values[0]) further = values.slice(1)
  }

  for (const edge of inPlacingOrder(incomingEdges, targetType, driver)) {
    const { startFrameUrl, endFrameUrl, imageUrl } = inputs
    const references = inputs.referenceImageUrls?.length ?? 0
    further = []
    takeWire(edge)
    const added = (inputs.referenceImageUrls ?? []).slice(references)
    // What each Image References wire added, recorded apart: a wired asset's images
    // land in the same list by source type.
    if (added.length > 0 && referenceModalityForHandle(edge.targetHandle) === "image") {
      inputs.imageReferenceHandleUrls = [...(inputs.imageReferenceHandleUrls ?? []), ...added]
    }
    const pictures = [
      ...(inputs.startFrameUrl && inputs.startFrameUrl !== startFrameUrl ? [inputs.startFrameUrl] : []),
      ...(inputs.endFrameUrl && inputs.endFrameUrl !== endFrameUrl ? [inputs.endFrameUrl] : []),
      ...(inputs.imageUrl && inputs.imageUrl !== imageUrl ? [inputs.imageUrl] : []),
      ...further,
      ...added,
    ]
    if (pictures.length > 0) {
      const source = graph.nodeById.get(edge.source)
      const isWholeSet = source?.type === "reference-sheet" && edge.sourceHandle === "panels"
      const shown = isWholeSet ? nodeStates[source.id]?.output?.imageUrl ?? savedOutputFor(source, nodeStates[source.id])?.imageUrl : undefined
      const from = { wireId: edge.id, sourceId: drawnSourceId(edge), targetHandle: edge.targetHandle ?? null, ...(shown && { shown }) }
      inputs.wiredPictures = [...(inputs.wiredPictures ?? []), ...pictures.map((url) => ({ ...from, url }))]
    }
  }
  if (sceneWords !== undefined && !inputs.prompt) {
    inputs.prompt = sceneWords
    if (!hasRow) inputs.overridePrompt = sceneWords
  }
  for (const id of drivingWires) writePlaced(inputs, placedByWire.get(id) ?? [])

  // --- Post-processing: the nodes picked in the panel (matches frontend) ---
  takePickedNodes(targetNode, inputs, incomingEdges, placedByWire, graph, hasRow)

  // Entity voice → text-to-speech auto-fill. Read the upstream entity's stored
  // voice DIRECTLY (NOT output-gated — a voice has no rendered output, so
  // routeOutput above never runs for a voice-only entity: the edge is skipped
  // at `if (!output) continue`). Override-safe: skip if a voice was already
  // resolved from another edge. lip-sync is intentionally excluded (no voice
  // input; its `provider` is a different, cross-enum field).
  //
  // Fires for any entity in VOICE_SOURCE_NODE_TYPES — character AND creature
  // ("talking creature", migration 220) carry the IDENTICAL `data.voice` shape,
  // so the same read works for both. Data-driven over a hardcoded single type so
  // a future voice-carrying entity only needs adding to the set.
  if (targetNode.type === "text-to-speech" && !inputs.voice) {
    for (const e of incomingEdges) {
      const src = nodeById.get(e.source)
      if (!src || !VOICE_SOURCE_NODE_TYPES.has(src.type)) continue
      const voice = (src.data as { voice?: { voiceId?: string; voiceType?: "premade" | "library" | "custom"; ttsProvider?: string } }).voice
      if (voice?.voiceId) {
        inputs.voice = voice.voiceId
        inputs.voiceType = voice.voiceType ?? "premade"
        if (voice.ttsProvider) inputs.provider = voice.ttsProvider
        break
      }
    }
  }

  return inputs
}

/**
 * Places one value of a wire: the one that `resolveNodeInputs` read for this run,
 * never a fresh read of the source. Returns the slot it filled where that is a key
 * of a field that holds one value for each key.
 */
function placeOnInput(
  inputs: ResolvedInputs,
  output: string | undefined,
  { edge, source, as, sourceHandle }: PlacedWire,
  target: SimpleNode,
  { nodes, edges, nodeStates }: WireGraph,
  index: number,
): PlacedSlot | void {
  const { targetHandle } = edge
  // Of several clips or songs on one wire the first is the one: a second would
  // fill the input that is another wire's.
  if (index > 0 && (target.type === "suno-mashup" || target.type === "video-overlay" || (target.type === "merge-video-audio" && targetHandle !== "audio"))) return

  // UGC inputs, by the edge's target handle. Here — after the fan-out pick
  // and the scalar read, before the parameter skip and the empty-output guard
  // below — because the four creator pickers are parameter nodes. `output` is
  // this edge's already-resolved value: the fan-out iteration's item when one
  // was picked, never a fresh read of the source. Only a UGC output's empty
  // text is a value (an empty transcript is what UGC Clips said); any other
  // source's empty value is nothing wired. The Creator look (`pickers`) takes
  // each creator picker's own set fields, never its single-string value; a
  // pick that sets no field is skipped, so it never erases an earlier one,
  // and of two picks of one kind that set fields the later wins.
  // Mirrors the frontend node-input-resolver.
  if (UGC_NODE_TYPES.has(target.type) && targetHandle) {
    if (targetHandle === "pickers") {
      const fields = UGC_CREATOR_PICKER_TYPES.has(source.type) ? pickerFieldsOf(source.type) : undefined
      const own = fields ? pickerOwnFields(source.data, fields) : {}
      if (Object.keys(own).length > 0) {
        const pickers = { ...(inputs.ugc?.pickers as Record<string, unknown> | undefined), [source.type]: own }
        inputs.ugc = { ...inputs.ugc, pickers }
      }
      return
    }
    if (UGC_NODE_TYPES.has(source.type) ? output !== undefined : Boolean(output)) inputs.ugc = { ...inputs.ugc, [targetHandle]: output }
    return { field: "ugc", key: targetHandle }
  }

  // Replace Audio's two media inputs, by the edge's target handle: the music
  // takes an audio or a video (its sound), so the source's type cannot say
  // which input it fills. Mirrors the frontend node-input-resolver.
  if (target.type === "replace-audio" && (targetHandle === "in" || targetHandle === "music")) {
    if (typeof output === "string" && output !== "") {
      const held = inputs.replaceAudio ?? { music: [] }
      inputs.replaceAudio = targetHandle === "in" ? { ...held, video: output } : { ...held, music: [...held.music, output] }
    }
    return targetHandle === "in" ? { field: "replaceAudio", key: "video" } : undefined
  }

  // Parameter nodes (framing, camera-motion, person, mood, etc.) are
  // additive enhancements — payload-builder's `collectCinematographyHints`
  // appends their hint to the prompt. Short-circuit the edge here so we
  // don't overwrite `inputs.prompt` with the parameter hint, which would
  // silently erase the consumer's manual prompt.
  // Slideshow's transition input consumes the transition PARAMETER node as a
  // VALUE, not a prompt hint, so it must run BEFORE the parameter
  // short-circuit below. The suno-voice → personaId trap: the routing branch
  // existed, but an empty-output guard skipped the edge and the pick
  // silently degraded to the default.
  if (target.type === "slideshow" && source.type === "transition") {
    const pick = getParameterValue(source.data, "transition")
    if (pick) inputs.transition = pick
    return
  }

  // Unconditional — NOT `!output && …`. Parameter pickers DO carry output on
  // every server-side run: orchestrator-worker seeds each one with its prompt
  // hint as a completed state (`output: { text: hint }`) for {Label} ref
  // resolution, so an output-gated skip is a no-op and the hint falls through
  // to routeOutput's `inputs.prompt = output` fallback — last edge wins, and
  // the user's wired text-prompt is silently replaced by "shot on a Cooke S4
  // cinema prime". Mirrors the frontend resolver's unconditional parameter
  // skip. `text-prompt` is both a parameter type and a text source, so the
  // text-source carve-out keeps it routing into `inputs.prompt`.
  if (PARAMETER_NODE_TYPES.has(source.type) && !TEXT_SOURCE_NODE_TYPES.has(source.type)) return

  // A node unit's JSON and many-wire inputs, by the input they land on — before
  // the empty-output skip, so a wired JSON input that got nothing is recorded.
  if (routeUnitInput(inputs, target, edge, source, sourceHandle, output, TEXT_SOURCE_NODE_TYPES)) return

  // camera-switch's `speakerMap`: before the empty-output skip, so a wired
  // Speaker Map that produced nothing is recorded ("") and refused.
  if (target.type === "camera-switch" && targetHandle === CAMERA_SWITCH_SPEAKER_MAP_HANDLE) {
    const landed = cameraSwitchSpeakerMapLanding(inputs.speakerMapResult, output, { type: source.type, textSources: TEXT_SOURCE_NODE_TYPES })
    if (landed !== undefined) inputs.speakerMapResult = landed
    return
  }

  // edit-plan's `offsets` wired but carrying no audio-sync result: record the
  // wire (null) so the payload builder fails the run rather than plan without
  // the sync the user wired (B4).
  if (!output && target.type === "edit-plan" && targetHandle === "offsets") {
    inputs.editPlanOffsets = null
    return
  }

  // speaker-view's `tracks` wired but its Speaker Frames has no output (it
  // failed, or never ran): record the wire (null) so the run is refused
  // rather than rendered as v1 (§5). A real descriptor on another wire wins.
  if (!output && target.type === "speaker-view" && targetHandle === "tracks") {
    if (inputs.tracks === undefined) inputs.tracks = null
    return
  }
  if (!output) return

  // Route the output to the correct input field based on what it counts as + target node type.
  return routeOutput(inputs, as === source.type ? source : { ...source, type: as }, target, output, edge, edges, nodes, nodeStates, sourceHandle)
}

// ---------------------------------------------------------------------------
// The nodes picked in a node's panel (matches frontend execute-node.ts)
// ---------------------------------------------------------------------------

interface PickedNode {
  /** The setting that holds the picked node's id. */
  readonly dataField: string
  readonly inputField: "imageUrl" | "videoUrl" | "audioUrl" | "endFrameUrl"
  /**
   * What a pick decides. `wire`: of the wires into the node, the one that is read.
   * `start`: the first frame, ahead of a picture on an input that names no place.
   * Unset: what the input holds when no wire fills it.
   */
  readonly decides?: "wire" | "start"
}

/** The settings that name a node, by the input each fills, per node type. */
const PICKED_NODES: Record<string, readonly PickedNode[]> = {
  "image-to-video": [
    { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", decides: "start" },
    { dataField: "selectedEndFrameNodeId", inputField: "endFrameUrl" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
  // Mirrors image-to-video — the generate-video node exposes the same
  // selectedStartFrame/EndFrame/Audio dropdown fallbacks. New typed-handle
  // edges (imageReferences, videoReferences, audioReferences, startFrame,
  // endFrame, audio) are handled by REFERENCE_HANDLE_MAP + the generic
  // targetHandle checks in routeOutput, so no extra entries here.
  "generate-video": [
    { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", decides: "start" },
    { dataField: "selectedEndFrameNodeId", inputField: "endFrameUrl" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
  // Trimmed sibling of generate-video's fallback above — Generate Video Pro has
  // no end frame / audio handles (see generate-video-pro-handles.ts), so only
  // the start-frame dropdown fallback applies. Mirrors the frontend's own
  // fallback in execute-node.ts (`gvpData.selectedStartFrameNodeId`).
  "generate-video-pro": [
    { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", decides: "start" },
  ],
  // edit-video-pro deliberately has NO entry here (unlike its gvp sibling
  // above): it has no legacy dropdown-selected fields at all — `video` is a
  // required wired handle only. Its three payload inputs route entirely
  // through generic (non-node-type-gated) mechanisms already: `videoUrl` via
  // the default branch of routeVideoOutput, `prompt` via TEXT_SOURCE_NODE_TYPES
  // (edge.targetHandle === "prompt", handled above the edge loop), and
  // `referenceImageUrls` via REFERENCE_HANDLE_MAP's "imageReferences" key
  // (keyed by targetHandle, not targetType). Nothing to add here.
  "lip-sync": [
    { dataField: "selectedImageNodeId", inputField: "imageUrl", decides: "wire" },
    { dataField: "selectedVideoNodeId", inputField: "videoUrl", decides: "wire" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl", decides: "wire" },
  ],
  "speech-to-video": [
    { dataField: "selectedImageNodeId", inputField: "imageUrl", decides: "wire" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl", decides: "wire" },
  ],
  // ai-avatar: audio-mode can be driven by a selected upstream audio node.
  // No selectedImageNodeId — the avatar identity comes from the avatarId
  // catalog picker, not from a wired image.
  "ai-avatar": [
    { dataField: "selectedAudioNodeId", inputField: "audioUrl", decides: "wire" },
  ],
}

/**
 * The nodes picked in the panel. A picked node that is wired in is read on its own
 * wire: what that wire brings this run, the row of a list included. One that is not
 * wired fills an input that no wire fills, by what the node shows.
 */
function takePickedNodes(
  target: SimpleNode,
  inputs: ResolvedInputs,
  wires: readonly SimpleEdge[],
  placedByWire: ReadonlyMap<string, readonly PlacedValue[]>,
  { nodeById, nodeStates, triggerData }: WireGraph,
  hasRow: boolean,
): void {
  for (const { dataField, inputField, decides } of PICKED_NODES[target.type] ?? []) {
    const pickedId = target.data[dataField] as string | undefined
    if (!pickedId || (decides === "start" && inputs.startFrameUrl)) continue
    const own = wires.filter((wire) => wire.source === pickedId || drawnSourceId(wire) === pickedId)
    const brought = own
      .flatMap(({ id }) => placedByWire.get(id) ?? [])
      .filter(({ field, key, value }) => field === inputField && key === undefined && typeof value === "string" && value !== "")
      .at(-1)?.value as string | undefined
    if (decides && brought) inputs[inputField] = brought
    // An input a wire fills keeps it, but for a first frame picked beside a picture that names no place.
    if (inputs[inputField] && (decides !== "start" || own.length > 0)) continue
    // A run of a list whose row is empty on that wire gets nothing in its place.
    if (hasRow && own.length > 0) continue
    const node = nodeById.get(pickedId)
    if (!node) continue
    // Reuse getNodeOutput, with saved-data fallback for a node this run did
    // not run or gate (saved-data.ts).
    const url = getNodeOutput(node, undefined, nodeStates, triggerData)
      ?? (savedDataAllowed(nodeStates[node.id]) ? getSavedNodeOutput(node) : undefined)
    if (url) inputs[inputField] = url
  }
}

/** Extract primary output from a node's saved data (for non-re-executed nodes). */
function getSavedNodeOutput(node: SimpleNode): string | undefined {
  const saved = extractSavedNodeOutput(node)
  return saved ? getPrimaryOutput(saved, node.type, undefined) : undefined
}

// ---------------------------------------------------------------------------
// Fan-out detection — check if a node has list input from upstream
// ---------------------------------------------------------------------------

/**
 * Check if a node receives list input from any upstream source.
 * Returns the list items (string[]) if a fan-out source is found, undefined otherwise.
 * Mirrors frontend getListInputForNode() logic.
 */
export function getListInputForNode(
  targetNode: SimpleNode,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
): string[] | undefined {
  return getListFanOutForNode(targetNode, edges, nodeStates, allNodes, triggerData)?.items
}

/**
 * The fan-out a node receives: the driving items, the ROW each came from, the wires
 * whose lists make the runs and the handle the driving one is on (see
 * `@nodaro/shared` fan-out-rows). The longest "each" list decides; nothing depends
 * on the order the wires were drawn in. Lists that fill in a Text wired to the node
 * make its runs when no wire of its own does. The rule is `listFanOutOf`
 * (@nodaro/render-rules), one with the in-browser engine's.
 */
export function getListFanOutForNode(
  targetNode: SimpleNode,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
): ListFanOut | undefined {
  // Fan-in targets consume the upstream list: they run once, and resolveNodeInputs
  // hands them the whole of it as `inputs.inputs`.
  if (isFanInNodeType(targetNode.type)) return undefined

  const graph = wireGraph(allNodes, edges, nodeStates, triggerData)
  const read = (edge: SimpleEdge, source: SimpleNode) => ({
    list: outputListOf(source, edge.sourceHandle, graph),
    pick: (edge.data ?? undefined) as WirePick | undefined,
    unset: listWireDefault(source.type, edge.sourceHandle),
  })
  const into = (id: string) => graph.wiresInto(id).flatMap((edge) => {
    const source = graph.nodeById.get(edge.source)
    return source ? [{ edge, source }] : []
  })

  const wires = into(targetNode.id)
  const own = listFanOutOf(wires.map(({ edge, source }) => ({ wireId: edge.id, targetHandle: edge.targetHandle, ...read(edge, source) })), targetNode.type)
  if (own) return own

  let length = 0
  const textOf = (text: SimpleNode) => (_value: string, row: number): string => {
    const words = textAt(text, row, graph)
    length += words.length
    if (length > 10 * RESOLVED_AT_MOST) throw new Error("The texts this list makes are too long together. Use fewer rows, or a shorter text.")
    return words
  }
  const behindTexts = wires
    .filter(({ source, edge }) => source.type === "text-prompt" && edge.targetHandle !== VARIABLES_HANDLE_ID)
    .flatMap(({ edge: textEdge, source: text }) => into(text.id).map(({ edge, source }) => ({
      wireId: textEdge.id,
      targetHandle: textEdge.targetHandle,
      ...read(edge, source),
      itemOf: textOf(text),
    })))
  return listFanOutOf(behindTexts, targetNode.type)
}

// ---------------------------------------------------------------------------
// Routing helpers — reduce repetition for audio/video target routing
// ---------------------------------------------------------------------------

/** Consumers that take an incoming plain image as a REFERENCE (accumulated
 *  into referenceImageUrls[]) rather than as the single subject imageUrl.
 *  Same set the per-source image branches below spell out inline. */
const IMAGE_REFERENCE_TARGET_TYPES = new Set([
  "generate-image",
  "reference-board",
  "edit-image",
  "image-to-image",
  "modify-image",
  "video-to-video",
  "switchx",
])

/** Route an audio output to the correct input field based on target node type. */
function routeAudioOutput(
  inputs: ResolvedInputs,
  output: string,
  targetType: string,
  sourceNodeId: string,
  /** The pip the wire enters (Song Mashup: which song it is). */
  targetHandle?: string | null,
): void {
  if (targetType === "mix-audio" || targetType === "combine-audio" || targetType === "assemble-narrated-video") {
    inputs.audioUrls = [...(inputs.audioUrls ?? []), output]
    inputs.audioUrlsWithSourceIds = [...(inputs.audioUrlsWithSourceIds ?? []), { nodeId: sourceNodeId, url: output }]
  } else if (targetType === "merge-video-audio") {
    inputs.audioSources = [
      ...(inputs.audioSources ?? []),
      { url: output, sourceNodeId },
    ]
  } else if (targetType === "suno-mashup") {
    // Song 1 is the Audio 1 pip and song 2 the Audio 2 pip, whatever order the
    // wires were made in: the Vocals choice "Song 1's words" names the pip. A
    // wire on neither (an older graph) fills the first free song, as before.
    if (targetHandle === "audio2") {
      inputs.audioUrl2 = output
    } else if (targetHandle === "audio1" || !inputs.audioUrl) {
      inputs.audioUrl = output
    } else {
      inputs.audioUrl2 = output
    }
  } else {
    inputs.audioUrl = output
  }
}

/** Route a video output to the correct input field based on target node type.
 *  `duration` is the upstream node's video duration (seconds) when known —
 *  attached to `videoUrl` (single-input nodes like trim-video / loop-video)
 *  and to per-entry `videoUrlsWithSourceIds` rows (combine-videos), so the
 *  payload-builder can build aligned upstreamDurations / upstreamDuration.
 *  Required, so no video route can forget it: callers read it with
 *  `runForwardedVideoLengthSec` (@nodaro/render-rules) — the editor's run
 *  reads the same — so a chain, a list row and an upload are charged at the
 *  length the run estimates price them at. */
function routeVideoOutput(
  inputs: ResolvedInputs,
  output: string,
  targetType: string,
  sourceNodeId: string,
  duration: number | undefined,
  /** The pip the wire enters, where a lane decides by it (Generate Image's `videoReference`). */
  targetHandle?: string | null,
): void {
  if (targetType === "combine-videos" || targetType === "assemble-narrated-video") {
    inputs.videoUrls = [...(inputs.videoUrls ?? []), output]
    inputs.videoUrlsWithSourceIds = [
      ...(inputs.videoUrlsWithSourceIds ?? []),
      { nodeId: sourceNodeId, url: output, duration },
    ]
  } else if (targetType === "merge-video-audio") {
    if (!inputs.videoUrl) {
      inputs.videoUrl = output
      if (duration !== undefined) inputs.videoDuration = duration
    } else {
      inputs.audioSources = [
        ...(inputs.audioSources ?? []),
        { url: output, sourceNodeId, sourceType: "video" as const },
      ]
    }
  } else if (IMAGE_VIDEO_REFERENCE_NODE_TYPES.has(targetType) && targetHandle === "videoReference") {
    // Generate Image / Modify Image take a video only as a reference (their
    // `videoReference` handle, decided 2026-12-23): a group's, a scraper's or
    // a trigger's video lane on it lands where the direct wire does.
    inputs.referenceVideoUrls = [...(inputs.referenceVideoUrls ?? []), output]
  } else if (targetType === "mix-audio") {
    // A video into Mix Audio is a track: the mix reads its audio stream
    // (ffmpeg maps [i:a] on every input). Before this branch the URL landed on
    // `videoUrl`, which Mix Audio never reads, and the track was silently
    // dropped — the canvas has always allowed a render's media into `in`.
    inputs.audioUrls = [...(inputs.audioUrls ?? []), output]
    inputs.audioUrlsWithSourceIds = [
      ...(inputs.audioUrlsWithSourceIds ?? []),
      { nodeId: sourceNodeId, url: output },
    ]
  } else {
    inputs.videoUrl = output
    if (duration !== undefined) inputs.videoDuration = duration
  }
}

/** A social post's text-shaped wire (Extract Field over a saved record, a JSON
 *  field, a Generate Text answer) whose WHOLE value is one media link carries
 *  the medium, not a caption: a publisher reading an article's stored cover
 *  posts the picture (decided 2026-10-08). The rule — what counts as one media
 *  link, which sources are text-shaped — is `@nodaro/shared`'s, so the editor's
 *  resolver agrees by construction. A text-only action (`post-text`) keeps its
 *  text, and a real media wire already in the slot is never displaced. Returns
 *  whether the value was consumed as media. */
function routeLoneMediaLinkToSocialPost(inputs: ResolvedInputs, src: SimpleNode, target: SimpleNode, output: string): boolean {
  if (!isLoneMediaLinkSource(src.type) || target.data.action === "post-text") return false
  const kind = loneMediaUrlKind(output)
  if (kind === null) return false
  const url = output.trim()
  if (kind === "video") {
    if (!inputs.videoUrl) routeVideoOutput(inputs, url, target.type, src.id, undefined)
  } else if (!inputs.imageUrl) {
    inputs.imageUrl = url
  }
  return true
}

// ---------------------------------------------------------------------------
// Media type sets for source type classification
// ---------------------------------------------------------------------------

// The text sources: these, and a unit whose primary output (its first, what an
// edge naming no pip reads — the editor's unitOutputValue rule) is text.
export const TEXT_SOURCE_NODE_TYPES = composeSet("TEXT_SOURCE_NODE_TYPES", new Set([
  "text-prompt",
  "list",
  "transcribe",
  "suno-lyrics",
  "image-to-text",
  "ai-writer",
  "llm-chat",
  "combine-text",
  "split-text",
  "extract-field",
  "suno-style-boost",
  "forced-alignment",
  "qa-check",
  "image-critic",
  // Scene-breakdown JSON pre-stringified by getHandleOutput — routes into
  // inputs.prompt for text consumers (mirrors frontend TEXT_PRODUCER_TYPES).
  // video-audit is listed alongside on purpose: its output IS an analysis (the
  // corrected one) in the same field on the same handles, so it must reach a
  // text consumer exactly the way a raw analysis does. (The audit's own
  // `analysis` INPUT is intercepted in routeOutput before this set is consulted.)
  "video-analysis",
  "video-audit",
  // Incoming Telegram message (bot or connected account) — text is the primary output.
  "telegram-trigger",
  "telegram-account-trigger",
  // Telegram Channel Feed — the recent posts' text.
  "telegram-channel-feed",
  // Collections — Read Collection's digest, Save to Collection's headline.
  "collection-read",
  "collection-write",
  // Read Inspiration / Read Competitor — the posts' digest (or the posts as JSON).
  "inspiration-read",
  "competitor-read",
  // Content Recipe (the readable recipe) and Content Ideas (one brief per idea,
  // or the digest) — text is the primary output of both.
  "content-recipe",
  "content-ideas",
]), UNIT_NODE_DESCRIPTORS.filter((u) => u.handles.outputs[0]?.kind === "text").map((u) => u.type))

// Preview routes by actual media type, not always to text (handled in routeOutput)
// Social-media-format may produce images (handled in routeOutput)

/** Target node types that accumulate inputs into arrays (videoUrls, audioUrls,
 *  imageUrls). image-collage collects every upstream image into imageUrls[].
 *  assemble-narrated-video accumulates BOTH videoUrls (its "video" handle) and
 *  audioUrls (its "audio" handle) — per-item routing below dispatches each
 *  list element through routeOutput, which re-checks edge.targetHandle so a
 *  list wired to either handle lands in the right array instead of being
 *  joined into a single comma-separated string. */
const ARRAY_ACCUMULATING_TYPES = new Set(["combine-videos", "mix-audio", "combine-audio", "image-collage", "assemble-narrated-video", "slideshow"])

// REFERENCE_HANDLE_MAP now lives in `@nodaro/shared` (single source of truth):
// the same 6 legacy + canonical handle aliases drive BOTH this resolver's
// reference-URL routing (`inputs[refHandleKey]` below) AND the positional
// `{image:N}` token COUNTS in the FE preview / FE run / BE payload-builder. The
// object indexes identically, so `REFERENCE_HANDLE_MAP[edge.targetHandle ?? ""]`
// behavior is unchanged.

const ENTITY_NODE_TYPES = new Set(["character", "face", "object", "creature", "location"])

/** Targets whose wired entity is the node's SUBJECT — it lands in `imageUrl` —
 *  rather than one more reference image (`referenceImageUrls`, every other
 *  target). Legacy rows ∪ every node unit declaring the "input:entity-subject"
 *  capability (tools/units/capabilities.mjs), so a migrated node is never named
 *  here. The editor's twin is `ENTITY_SUBJECT_TARGET_TYPES` in
 *  frontend/src/components/editor/workflow-editor/node-input-resolver.ts,
 *  composed from the same capability. */
export const ENTITY_SUBJECT_TARGET_TYPES: ReadonlySet<string> = composeSet(
  "ENTITY_SUBJECT_TARGET_TYPES",
  new Set(["lip-sync", "speech-to-video", "motion-transfer", "ai-avatar", "still-to-video"]),
  unitsWith(UNIT_NODE_DESCRIPTORS, "input:entity-subject"),
)

// Entity node types that carry a stored `data.voice` (the character voice
// shape) which auto-fills a connected text-to-speech node. character + creature
// share the identical column/shape (migration 220 "talking creature"); object /
// location / face have no voice. Single source for the TTS auto-wire above.
const VOICE_SOURCE_NODE_TYPES = new Set(["character", "creature"])

// Derived from the shared VIDEO_PRODUCER_TYPES single source of truth, minus the
// two pure-source types (upload-video / youtube-video) which routeOutput handles
// via isVideoSourceType + dedicated source branches. Deriving — rather than a
// hand-maintained copy — keeps this in lock-step with the producer set; the
// prior copy had drifted, dropping face-swap / remove-audio video output into
// the `prompt` fallback on server-side DAG runs.
const VIDEO_OUTPUT_NODE_TYPES = new Set(
  [...VIDEO_PRODUCER_TYPES].filter((t) => t !== "upload-video" && t !== "youtube-video"),
)

// Derived from the shared AUDIO_PRODUCER_TYPES single source of truth, minus the
// pure-source types (upload-audio / reference-audio), adjust-volume (a
// dynamic passthrough routed by its runtime lastInputType in its own branch)
// and pitch-tempo (routed by what it produced, in its own branch).
// Deriving keeps it lock-step with the producer set; the prior hand-maintained
// copy had drifted, dropping extract-audio output into the `prompt` fallback.
const AUDIO_OUTPUT_NODE_TYPES = new Set(
  [...AUDIO_PRODUCER_TYPES].filter(
    (t) => t !== "upload-audio" && t !== "reference-audio" && t !== "adjust-volume" && t !== "pitch-tempo",
  ),
)

const IMAGE_SOURCE_NODE_TYPES = new Set([
  "generate-image", "reference-board", "edit-image", "image-to-image", "modify-image",
  "upscale-image", "remove-background", "upload-image", "extract-frame",
])

/**
 * The upstream node's provider task, handed on to the nodes that work on a
 * generation BY its task — Extend Video (VEO, Runway, Grok) and Upscale Video
 * (VEO, Seedance HD) — beside its video, whichever pip the wire lands on (the
 * canvas wires the `video` pip). Only the source's OWN run's output task —
 * its output's in this run, else as its data records it (a skipped or frozen
 * node: a generation's `kieTaskId`, an extension's `outputKieTaskId`, never
 * the task an Extend or Upscale node works on) — and only when what made it
 * fits the target (`handedOnTaskOf`, the editor's rule too): a mis-wired node
 * gets none and keeps the refusal it gives without one.
 */
function passUpstreamKieTaskId(
  inputs: ResolvedInputs,
  src: SimpleNode,
  target: SimpleNode,
  allNodes: SimpleNode[],
  allEdges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
): void {
  const task = handedOnTaskOf(target, src, upstreamTaskGraph(allNodes, allEdges, nodeStates))
  if (task) inputs.kieTaskId = task
}

/** The graph an upstream task is read in on a server run: a node that ran in it hands on its output's task. */
export function upstreamTaskGraph(
  nodes: readonly SimpleNode[],
  edges: readonly SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState> | undefined,
): UpstreamTaskGraph {
  return { nodes, edges, runOutputTaskOf: (id) => nodeStates?.[id]?.output?.kieTaskId }
}

function isVideoSourceType(srcType: string): boolean {
  return VIDEO_OUTPUT_NODE_TYPES.has(srcType) || srcType === "upload-video" || srcType === "youtube-video"
}

function isImageSourceType(srcType: string): boolean {
  return IMAGE_SOURCE_NODE_TYPES.has(srcType) || ENTITY_NODE_TYPES.has(srcType)
}

/** The ids stored on a Suno node: active result first, node-level fields as the fallback (mirrors frontend `readSunoIds`). */
function readSunoIdsFromData(data: Record<string, unknown>): { trackId?: string; taskId?: string } {
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
  const results = data.generatedResults as ReadonlyArray<Record<string, unknown>> | undefined
  const activeIndex = typeof data.activeResultIndex === "number" ? data.activeResultIndex : 0
  const active = activeIndex >= 0 ? results?.[activeIndex] : undefined
  return {
    trackId: str(active?.sunoTrackId) ?? str(data.sunoTrackId),
    taskId: str(active?.sunoTaskId) ?? str(data.sunoTaskId),
  }
}

/**
 * Did this dual-mode node (audio or video out) produce a video? What it made
 * in this run decides; its saved video counts only where saved data may stand
 * in — a node that ran in audio mode this run must never route its audio as
 * the video it made last time.
 */
function producedVideoIn(src: SimpleNode, nodeStates: Record<string, NodeExecutionState>): boolean {
  const state = nodeStates[src.id]
  if (state?.output?.videoUrl) return true
  return savedDataAllowed(state) && Boolean(src.data.generatedVideoUrl)
}

// Suno-id sources: `SUNO_TRACK_SOURCE_TYPES` from @nodaro/shared — one set with
// the canvas resolver and the config panels' "Inherited" hint (#819).

// ---------------------------------------------------------------------------
// Generate-script helpers
// ---------------------------------------------------------------------------

function getActiveScriptFromState(nodeStates: Record<string, NodeExecutionState>, nodeId: string): Record<string, unknown> | undefined {
  const state = nodeStates[nodeId]
  return state?.output?.script as Record<string, unknown> | undefined
}

function deduplicateCharacters(scenes: Array<Record<string, unknown>>): Array<{ name: string; description: string; mood?: string; action?: string; position?: string }> {
  const seen = new Map<string, { name: string; description: string; mood?: string; action?: string; position?: string }>()
  for (const scene of scenes) {
    const chars = scene.characters as Array<string | Record<string, unknown>> | undefined
    if (!chars) continue
    for (const c of chars) {
      if (typeof c === "string") {
        const key = c.toLowerCase()
        if (!seen.has(key)) seen.set(key, { name: c, description: "" })
      } else {
        const name = (c.name as string) ?? ""
        const key = name.toLowerCase()
        if (!seen.has(key)) seen.set(key, { name, description: (c.description as string) ?? "", mood: (c.mood as string) ?? undefined, action: (c.action as string) ?? undefined, position: (c.position as string) ?? undefined })
      }
    }
  }
  return Array.from(seen.values())
}

function deduplicateLocations(scenes: Array<Record<string, unknown>>): Array<{ name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }> {
  const seen = new Map<string, { name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }>()
  for (const scene of scenes) {
    const loc = scene.location as Record<string, unknown> | undefined
    if (!loc) continue
    const name = (loc.name as string) ?? ""
    const key = name.toLowerCase()
    if (!seen.has(key)) seen.set(key, { name, description: (loc.description as string) ?? "", timeOfDay: (loc.timeOfDay as string) ?? "", weather: (loc.weather as string) ?? undefined, lighting: (loc.lighting as string) ?? undefined })
  }
  return Array.from(seen.values())
}

// ---------------------------------------------------------------------------
// Main routing function
// ---------------------------------------------------------------------------

function routeOutput(
  inputs: ResolvedInputs,
  src: SimpleNode,
  target: SimpleNode,
  output: string,
  edge: SimpleEdge,
  allEdges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  /** The handle the wire leaves on `src`, through any teleport (the edge's own is the teleport's). */
  sourceHandle: string | null | undefined,
): PlacedSlot | void {
  const srcType = src.type
  const targetType = target.type
  // The length the run hands a length-priced step for a video this wire
  // carries — the one read both engines charge Trim / Loop / Combine Videos
  // by (`runForwardedVideoLengthSec`): a chain's passed-on length, a list
  // row's own, a render's measured cut, an upload's recorded length.
  const lengthOf = (url: string): number | undefined =>
    runForwardedVideoLengthSec(src.id, url, allNodes, allEdges, (id) => nodeStates[id]?.output)

  // Component-specific target routing — route by handle ID, not media type.
  if (target.type === "component" && edge.targetHandle?.startsWith("in_")) {
    const handleId = edge.targetHandle.replace(/^in_/, "")
    inputs.componentInputMap = { ...inputs.componentInputMap, [handleId]: output }
    return { field: "componentInputMap", key: handleId }
  }

  // A use-case node's inputs route by handle, ahead of any source-type routing.
  if (isUseCaseNodeType(targetType) && routeUseCaseInput(inputs, edge, src.id, output)) return

  // --- Social post ← a text-shaped wire that IS one media link ---
  // Ahead of the per-source chain so every text-shaped source (a text branch,
  // the social fallback, a trigger's text, a component port) follows one rule;
  // the editor's resolver runs the same pre-pass on the same shared predicates.
  if (SOCIAL_POST_NODE_TYPES.has(targetType) && routeLoneMediaLinkToSocialPost(inputs, src, target, output)) return

  // --- Image Collage accumulates EVERY connected image into imageUrls[] ---
  // Single choke point (like combine-videos → videoUrls). Every valid input is
  // an image producer (frontend handle `accepts` gate + reference-sheet sheet
  // handle), so `output` is an image URL here regardless of source type. MUST
  // precede reference-sheet / source-type routing so the accumulation wins.
  // --- Slideshow: images ACCUMULATE (the image-collage lane) — but its
  // `audio` and `transition` handles route by handle id first. A transition
  // PARAMETER node's pick lands as inputs.transition (the suno-voice →
  // personaId precedent: value routing, not prompt-hint routing).
  if (targetType === "slideshow") {
    if (edge.targetHandle === "audio") {
      inputs.audioUrl = output
      return
    }
    if (edge.targetHandle === "transition" || srcType === "transition") {
      inputs.transition = output
      return
    }
    inputs.imageUrls = [...(inputs.imageUrls ?? []), output]
    inputs.imageUrlsWithSourceIds = [...(inputs.imageUrlsWithSourceIds ?? []), { nodeId: src.id, url: output }]
    return
  }

  // --- Image Overlay: routed by HANDLE, never by source type or accumulation.
  // "image" is the base; "overlay".."overlay12" are the layers, index-aligned
  // with data.layers[] (overlay → 0, overlay2 → 1, …). A wire on an unknown /
  // missing handle falls back to the base slot only when it is still empty,
  // so an API-authored edge without a targetHandle still produces a run.
  if (targetType === "image-overlay") {
    const handle = edge.targetHandle ?? ""
    // The QR link handle carries TEXT (a Text node, a List column, any text
    // output) — it never lands in an image slot.
    if (handle === "qrText") {
      inputs.overlayQrText = output
      return
    }
    const idx = overlayHandleIndex(handle)
    if (idx >= 0) {
      const next = [...(inputs.overlayImageUrls ?? [])]
      next[idx] = output
      inputs.overlayImageUrls = next
      return { field: "overlayImageUrls", key: idx }
    }
    if (handle === "image" || !inputs.imageUrl) {
      inputs.imageUrl = output
      return
    }
    return
  }

  // --- Video Overlay: routed by HANDLE like Image Overlay. "video" is the
  // base; "overlay".."overlay12" are the layer sources, index-aligned with
  // data.layers[] — an image, or a video when `videoOverlayWiredLayerKind`
  // says so (its slot lands in overlayVideoSlots, the assembly's
  // wiredVideoSlots); the JSON id "layerPlan" lands in inputs.layerPlan, read by
  // the assembly (plan layers first). A wire on an unknown / missing handle fills the
  // base only while it is still empty (an API-authored edge still runs).
  if (targetType === "video-overlay") {
    const handle = edge.targetHandle ?? ""
    if (handle === VIDEO_OVERLAY_LAYER_PLAN_HANDLE) {
      inputs.layerPlan = output
      return
    }
    const slot = videoOverlaySlotOfHandle(handle)
    if (slot > 0) {
      const next = [...(inputs.overlayImageUrls ?? [])]
      next[slot - 1] = output
      inputs.overlayImageUrls = next
      // The last wire on a slot decides its kind, as it decides its URL. The
      // kind is the shared rule's (the canvas calls the same one): this hands
      // it what is known here — the source, its handle, its declared port medium
      // and a List column's type (which ranks below the file's extension).
      const videoSlots = (inputs.overlayVideoSlots ?? []).filter((s) => s !== slot)
      // So a List is asked about as the List it is, not as an upload of its column's kind.
      const layerType = allNodes.find(({ id }) => id === src.id)?.type === "list" ? "list" : srcType
      const declaredMediaType = declaredOutputMediaType(layerType, src.data, sourceHandle)
      const columnMediaType = listColumnMediaType(layerType, src.data, sourceHandle)
      if (videoOverlayWiredLayerKind({ type: layerType, handle: sourceHandle, declaredMediaType, columnMediaType }, output) === "video") videoSlots.push(slot)
      if (videoSlots.length > 0) inputs.overlayVideoSlots = videoSlots.sort((a, b) => a - b)
      else delete inputs.overlayVideoSlots
      return { field: "overlayImageUrls", key: slot - 1 }
    }
    if (handle === "video" || !inputs.videoUrl) {
      inputs.videoUrl = output
    }
    return
  }

  if (targetType === "image-collage") {
    inputs.imageUrls = [...(inputs.imageUrls ?? []), output]
    // Lockstep sibling of imageUrls — the payload builder aligns the node's
    // per-source size hints (imageSizeBySource) to the wire order through it.
    // A list source contributes N entries all bearing the list node's id, so
    // its images share the list's size hint.
    inputs.imageUrlsWithSourceIds = [...(inputs.imageUrlsWithSourceIds ?? []), { nodeId: src.id, url: output }]
    return
  }

  // --- Group / Collect: route by the LANE the wire leaves (out-text /
  // out-image / out-video / out-audio), not by source node type. `output` was
  // already narrowed to that lane's value by getPrimaryOutput / the bucket
  // extractor. Without this branch the aggregate fell through every source-
  // type branch to the "treat as prompt" fallback, so a Collect image feeding
  // Combine Videos / lip-sync / etc. arrived as inputs.prompt on server-side
  // runs. Mirrors the sub-workflow mediaType routing below; the frontend
  // resolver has the same branch (node-input-resolver.ts).
  if (srcType === "group" || srcType === "collect") {
    const lane = parseGroupHandle(sourceHandle)
    if (lane === "image") {
      if (IMAGE_REFERENCE_TARGET_TYPES.has(targetType)) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
    } else if (lane === "video") {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output), edge.targetHandle)
    } else if (lane === "audio") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Meta Ads scraper: route by the HANDLE the wire leaves. `output` is
  // already the featured ad's text / image url / video url (or the stringified
  // json) — getPrimaryOutput narrowed it by handle. Mirrors the group / collect
  // lane branch above and the frontend node-input-resolver.
  // Site Capture rides the same routing: a still on `image`, the capture (text) on `json`.
  if (srcType === "meta-ads-scrape" || srcType === "instagram-scrape" || srcType === "site-capture") {
    const handle = srcType === "site-capture" && !sourceHandle ? "image" : sourceHandle
    if (handle === "image") {
      if (IMAGE_REFERENCE_TARGET_TYPES.has(targetType)) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
    } else if (handle === "video") {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output), edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Social Search: both handles are text for the target — `json` the
  // posts stringified, `text` their digest (getPrimaryOutput narrowed it by
  // handle). Into Video Analysis's `video` input the `json` output is a post
  // to analyze: one post on an Each wire, the first of the list on any other.
  // A post that came with its own video file is analyzed from that file (its
  // length is read from the file before the reserve); one without a file, by
  // its page link; one whose file link has expired is refused by name (the
  // digest holds no post, so it brings nothing and the node's own refusal
  // names the missing source). Mirrors the frontend node-input-resolver. ---
  if (srcType === "social-search") {
    if (targetType === "video-analysis" && edge.targetHandle === "video") {
      const video = socialSearchPostVideo(output)
      if (video?.kind === "file") {
        inputs.videoUrl = video.url
        inputs.videoFromSocialPost = true
      } else if (video?.kind === "page") {
        inputs.videoPageUrl = video.url
        inputs.videoPageFromSocialPost = true
      } else if (video?.kind === "expired") {
        inputs.socialPostVideoExpired = true
      } else if (video?.kind === "none") {
        inputs.socialPostNoVideo = true
      }
      return
    }
    inputs.prompt = output
    return
  }

  // --- 3D Render Pro `stills` → the WHOLE ordered contact sheet, spread into
  // referenceImageUrls. One still per shot is a set, not a pick: handing a
  // downstream model only the first would silently drop the rest of the
  // composition. Prefers the live job output over the saved snapshot, and
  // MUST precede targetHandle routing for the same reason as reference-sheet.
  // Mirrors the frontend node-input-resolver.ts branch of the same name. ---
  if (srcType === "pro-3d-render" && sourceHandle === "stills") {
    // The settled job's own output. There is no node-data fallback here on
    // purpose: `routeOutput` is only reached once `getNodeOutput` produced a
    // value, and 3D Render Pro is an EXECUTED node, so on this engine that
    // value always came from its execution state (a resumed run is seeded
    // from its persisted job row). The `video` handle has exactly the same
    // reachability.
    const stills = pro3DRenderShotStills(nodeStates[src.id]?.output)
    if (stills.length > 0) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...stills.map((still) => still.url)]
    }
    return
  }

  // --- Reference Sheet dual-output (MUST precede targetHandle routing, which
  // would otherwise push only the single `output` into referenceImageUrls when
  // the consumer handle is `references`/`image`). ---
  //   • `panels` → spread the FULL clean panel set into referenceImageUrls
  //     (multi-image consistency reference). Prefer the live job output over the
  //     saved snapshot. Mirrors the generate-script `images` block + the frontend
  //     node-input-resolver.ts reference-sheet branch.
  //   • `sheet` → single composited image; route like an image source
  //     (image-targets → referenceImageUrls, everything else → imageUrl).
  if (srcType === "reference-sheet") {
    if (sourceHandle === "panels") {
      const liveUrls = nodeStates[src.id]?.output?.panelUrls
      const dataUrls = src.data.panelUrls as string[] | undefined
      const urls = (liveUrls && liveUrls.length > 0 ? liveUrls : dataUrls) ?? []
      const clean = urls.filter((u): u is string => typeof u === "string" && u.length > 0)
      if (clean.length > 0) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...clean]
      }
      return
    }
    // `sheet` (or any non-panels handle) — the composited sheet image.
    if (
      targetType === "generate-image" ||
      targetType === "reference-board" ||
      targetType === "edit-image" ||
      targetType === "image-to-image" ||
      targetType === "modify-image" ||
      targetType === "video-to-video" ||
      targetType === "switchx"
    ) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- video-audit `analysis` handle: pass the analysis OBJECT through ---
  // The audit forwards whatever is wired here verbatim to the plugin's schema,
  // so it needs the canonical VideoAnalysisResult OBJECT — not the stringified
  // text every other consumer receives. Read the raw value from the producer's
  // live job output; a skipped / "run from here" upstream reaches the same place
  // because the orchestrator pre-completes it from `extractSavedNodeOutput`
  // (whose analysis branch reads `data.generatedJson`). The direct read of that
  // same saved field is the fallback for callers that don't pre-populate state.
  //
  // MUST precede the source-type chain below, which would otherwise route the
  // stringified analysis into inputs.prompt — a field this knob-free node has
  // no use for — and leave `inputs.analysis` unset, silently buying the pricier
  // `video-audit:auto` family.
  //
  // Gated on targetType (a handle-name-only interceptor would hijack same-named
  // handles on other nodes) AND on the source being an analysis producer, so a
  // stale/hand-edited edge from some other json producer can't buy a guaranteed
  // schema failure at full price. Mirrors the frontend node-input-resolver.
  if (targetType === "video-audit" && edge.targetHandle === "analysis") {
    if (ANALYSIS_PRODUCER_TYPES.has(srcType)) {
      const analysis = nodeStates[src.id]?.output?.json ?? savedOutputFor(src, nodeStates[src.id])?.json
      if (analysis !== undefined && analysis !== null) inputs.analysis = analysis
    }
    return
  }

  // --- content-recipe `link` handle: the post's own address, cited on the
  // recipe and never fetched. A Video URL node is read for its PAGE link —
  // the `video` output it would otherwise route here is the downloaded FILE,
  // which identifies nothing. Any other source contributes its text. Gated on
  // the target type (a handle-name-only interceptor would hijack same-named
  // handles elsewhere). Mirrors the frontend node-input-resolver. ---
  if (targetType === "content-recipe" && edge.targetHandle === "link") {
    const link = srcType === "youtube-video" ? videoLinkPageUrl(src.data) : output
    if (typeof link === "string" && link.trim() !== "") inputs.sourceLink = link.trim()
    return
  }

  // --- video-analysis `video` handle given a LINK: a text output (the
  // Telegram Account Trigger's Video link, a Text node) carries a post's
  // address, which the node fetches and analyzes — read like its own link
  // field. Only a lone http(s) link is kept; any other text contributes
  // nothing, so the node's own refusal names the missing source. A video or
  // dynamic producer is not a link, and neither is a source whose output
  // carries a video FILE (a bot trigger's video message): those fall through
  // to the file routing below. Gated on the target type. Mirrors the frontend
  // node-input-resolver. ---
  if (
    targetType === "video-analysis" &&
    edge.targetHandle === "video" &&
    !VIDEO_PRODUCER_TYPES.has(srcType) &&
    !DYNAMIC_PRODUCER_TYPES.has(srcType) &&
    !nodeStates[src.id]?.output?.videoUrl
  ) {
    const link = output.trim()
    if (/^https?:\/\/\S+$/i.test(link)) inputs.videoPageUrl = link
    return
  }

  // --- face-swap: the `face` handle is the face photo. Routed by handle BEFORE
  // any source-type branch, which would put an image producer's file in
  // `imageUrl` and an entity's portrait in `referenceImageUrls`, where the
  // face-swap payload never looks (every server-run Face Swap then crashed at
  // the provider with no face). `output` is the source's image either way, as
  // it is for the lip-sync / motion-transfer entity routes below. The `video`
  // handle falls through to the normal video routing. Mirrors the frontend
  // node-input-resolver face-swap branch. ---
  if (targetType === "face-swap" && edge.targetHandle === "face") {
    inputs.faceImageUrl = output
    return
  }

  // --- edit-plan inputs: routed by targetHandle BEFORE any source-type branch
  // (same reason as apply-edl below — the json `transcript`/`silence` edges must
  // not fall into inputs.prompt, and the media `sources` edges must not fall into
  // inputs.videoUrl). `output` is the value getPrimaryOutput narrowed for the
  // handle: a stringified Transcript/SilenceRanges for the json inputs, a media
  // URL for a `sources` row. Each `sources` row keeps its source NODE id (minted
  // once as the EdlSource id) + a kind derived from the producer type. Gated on
  // targetType. Mirrors the frontend node-input-resolver edit-plan branch. ---
  if (targetType === "edit-plan") {
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      // The recording the transcript was made from (B4): the plan follows the
      // master's clock, so the payload builder refuses a transcript made from
      // an offset camera.
      const origin = editPlanTranscriptOrigin(src.id, (id) => allNodes.find((n) => n.id === id)?.type, allEdges)
      if (origin) inputs.editPlanTranscriptOrigin = origin
      return
    }
    if (edge.targetHandle === "silence") {
      inputs.silence = output
      return
    }
    // audio-sync's result (stringified json) — folded into the sources'
    // offsetMs by the payload builder (B4).
    if (edge.targetHandle === "offsets") {
      inputs.editPlanOffsets = output
      return
    }
    if (edge.targetHandle === "sources") {
      // The one rule the Speaker Frames estimate counts cameras by, too.
      const kind = editPlanProducerKind(srcType)
      // Carry the source's own duration (when the producer exposes it) so the
      // reserve buckets on the MASTER source's real length, not the 180m ceiling.
      // editPlanSourceDurationSec adds the AUDIO lane (metadata.durationSeconds) —
      // a podcast's upload-audio master has its length there ONLY.
      const duration = editPlanSourceDurationSec(src.data as Record<string, unknown>)
      // The node's label names the source in an offsets error.
      const label = (src.data as Record<string, unknown> | undefined)?.label
      inputs.editPlanSources = [
        ...(inputs.editPlanSources ?? []),
        {
          nodeId: src.id, url: output, kind,
          ...(duration !== undefined ? { duration } : {}),
          ...(typeof label === "string" && label ? { label } : {}),
        },
      ]
      return
    }
  }

  // --- audio-sync `sources`: routed by targetHandle BEFORE any source-type
  // branch (else an audio edge falls into inputs.audioUrl and a video edge into
  // inputs.videoUrl, and the node loses which recording is which). Each row
  // keeps its source NODE id — the result's `sourceId`, and the EdlSource id an
  // edit plan uses for the same recording. `output` is the media URL
  // getPrimaryOutput narrowed for the edge. Gated on targetType. Mirrors the
  // frontend node-input-resolver audio-sync branch. ---
  if (targetType === "audio-sync" && edge.targetHandle === "sources") {
    if (typeof output === "string" && output) {
      inputs.audioSyncSources = [...(inputs.audioSyncSources ?? []), { nodeId: src.id, url: output }]
    }
    return
  }

  // --- apply-edl inputs: routed by targetHandle BEFORE any source-type branch
  // (the same reason as the analysis interceptor above — otherwise the json
  // `edl`/`transcript` edges fall into inputs.prompt and the media `sources`
  // edges into inputs.videoUrl). `output` is already the value getPrimaryOutput
  // narrowed for that handle: a stringified EDL/Transcript for the json inputs,
  // a media URL for a `sources` override. Gated on targetType so these handle
  // names don't hijack same-named handles elsewhere. Mirrors the frontend
  // node-input-resolver apply-edl branch. ---
  // --- camera-switch inputs (B5): the edit (`edl`) and the diarized
  // `transcript`, both stringified json — routed by targetHandle before any
  // source-type branch, like apply-edl's. Mirrors the frontend resolver. ---
  if (targetType === "camera-switch") {
    if (edge.targetHandle === "edl") {
      inputs.edl = output
      return
    }
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      return
    }
  }

  // --- speaker-view inputs (C3.2): the edit (`edl`) and the diarized
  // `transcript`, both stringified json — the same two lanes as camera-switch,
  // routed by targetHandle before any source-type branch. The EDL lane is NOT a
  // Transcript wherever a render's `json` is concerned (`jsonKind: "edl"`).
  // Mirrors the frontend resolver. ---
  if (targetType === "speaker-view") {
    if (edge.targetHandle === "edl") {
      inputs.edl = output
      return
    }
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      return
    }
    // P3.9: Speaker Frames' face-track descriptor, and the corrections its
    // node holds (P3-18 (a): applied at read time, never baked in the file).
    if (edge.targetHandle === "tracks") {
      inputs.tracks = output
      const assignments = (src.data as { trackAssignments?: unknown } | undefined)?.trackAssignments
      if (assignments !== undefined) inputs.trackAssignments = assignments
      return
    }
  }

  // --- speaker-frames inputs (P3.6): the edit folds onto `inputs.inputs`
  // (FAN_IN_TARGETS: a clip pack is ONE run, P3-24 (a)) before this point; the
  // diarized `transcript` is a stringified json lane, carried as given (Camera
  // Switch's renamed transcript keeps its `speakerNames`). A bare video takes
  // the generic video lane. Mirrors the frontend resolver. ---
  if (targetType === "speaker-frames" && edge.targetHandle === "transcript") {
    inputs.transcript = output
    return
  }

  if (targetType === "apply-edl") {
    if (edge.targetHandle === "edl") {
      inputs.edl = output
      return
    }
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      return
    }
    if (edge.targetHandle === "sources") {
      inputs.sources = [...(inputs.sources ?? []), output]
      return
    }
  }

  // --- add-captions `transcript` (json) input: routed by targetHandle BEFORE
  // source-type routing. apply-edl is a DYNAMIC media producer, so without this
  // gate its stringified Transcript would fall into inputs.videoUrl. `output` is
  // the value getPrimaryOutput narrowed for the json handle (stringified
  // Transcript). The `in` (video) handle keeps its normal video routing below.
  // Mirrors the frontend node-input-resolver add-captions branch. ---
  if (targetType === "add-captions" && edge.targetHandle === "transcript") {
    inputs.transcript = output
    return
  }
  // --- add-captions `captionPlan` (json) input: a CaptionPlan from a creator
  // node — the opening line is styled with Hook Plate, the rest with this node's
  // caption style (styleCaptionPlan). Routed by handle before source-type
  // routing, for the same reason as `transcript` above. ---
  if (targetType === "add-captions" && edge.targetHandle === "captionPlan") {
    inputs.captionPlan = output
    return
  }

  // --- Handle-specific routing takes priority for named input slots ---
  // These MUST be checked before source-type routing, otherwise source-type
  // handlers (e.g., generate-image → imageUrl) return early and these are
  // never reached.
  if (edge.targetHandle === "startFrame") {
    inputs.startFrameUrl = output
    return
  }
  if (edge.targetHandle === "endFrame") {
    inputs.endFrameUrl = output
    return
  }
  // Song Mashup's two song pips are audio pips too: by the pip, whatever the
  // source, or a source with no branch of its own here (Split into Chunks)
  // hands its audio part to neither song. Mirrors the editor resolver.
  if (edge.targetHandle === "audio" || (targetType === "suno-mashup" && (edge.targetHandle === "audio1" || edge.targetHandle === "audio2"))) {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }
  // cinematic-avatar reference handles — one upstream producer per handle.
  // Routed to dedicated ref* slots (NOT videoUrl/audioUrl/imageUrl) so a
  // cinematic node's reference wires never collide with a generic media input
  // and so payload-builder can assemble the typed references array. These MUST
  // be checked before source-type routing, which would otherwise land a video
  // producer in inputs.videoUrl, etc.
  //
  // GATED on targetType === "cinematic-avatar": the `ref-*` handle names are NOT
  // exclusive to cinematic-avatar. generate-music ships a live "ref-audio" handle
  // whose value MUST land in inputs.audioUrl (it reads referenceAudioUrl ←
  // resolvedInputs.audioUrl, never refAudioUrl). Without this guard a generic
  // ref-audio interceptor would divert generate-music's reference URL into the
  // cinematic-only refAudioUrl slot and silently break the Suno cover/reference
  // feature. Only cinematic-avatar renders ref-video/ref-image, but we gate all
  // three for symmetry + future-safety.
  if (targetType === "cinematic-avatar") {
    if (edge.targetHandle === "ref-video") {
      inputs.refVideoUrl = output
      return
    }
    if (edge.targetHandle === "ref-audio") {
      inputs.refAudioUrl = output
      return
    }
    if (edge.targetHandle === "ref-image") {
      inputs.refImageUrl = output
      return
    }
  }
  // ai-avatar `script` handle: routes a wired text-prompt directly into the
  // `script` field (verbatim TTS input — never folded into `prompt`).
  if (edge.targetHandle === "script") {
    inputs.script = output
    return
  }
  if (edge.targetHandle === "mask") {
    inputs.maskUrl = output
    return
  }
  // SwitchX custom-mode alpha matte VIDEO → the same alpha_uri slot as the
  // select-mode mask image (Beeble has a single alpha input regardless of mode).
  if (edge.targetHandle === "mask-video") {
    inputs.maskUrl = output
    return
  }
  // Mask Composite: the `background-video` handle is the video the foreground goes
  // over (the foreground rides the ordinary `video` handle, the mask the
  // `mask-video` one above). Mirrors the frontend node-input-resolver.
  if (targetType === "mask-composite" && edge.targetHandle === "background-video") {
    inputs.backgroundVideoUrl = output
    return
  }
  if (edge.targetHandle === "lottie") {
    if (output.startsWith("http") || output.startsWith("/")) {
      const name = (src.data.label as string | undefined) ?? "Lottie Asset"
      inputs.lottieAssets = [
        ...(inputs.lottieAssets ?? []),
        { id: src.id, url: output, name },
      ]
    }
    return
  }
  // --- Telegram trigger: route by the message's ACTUAL media kind, not by
  // the target handle's default. The trigger's primary `output` is the message
  // TEXT, so the generic REFERENCE_HANDLE_MAP path below would push that text
  // into referenceImageUrls → "Invalid URL". Instead: image message → image
  // lane, video → video lane, audio → audio lane, and text → prompt/caption
  // (never a fake image ref). A photo message thus feeds a References/image
  // input directly; a text message feeds a prompt. ---
  if (srcType === "telegram-trigger" || srcType === "telegram-account-trigger") {
    // An account trigger's NAMED output (a post field, a message fact) is text:
    // route the value this wire carries — `output` was resolved from the
    // edge's own handle — never the message in its place. An empty one routes
    // nothing. The message handle (`out`, an older `text`, or no handle) is
    // routed by the message's media kind below.
    if (srcType === "telegram-account-trigger" && isTelegramAccountTriggerNamedHandle(sourceHandle)) {
      if (output) {
        if (SOCIAL_POST_NODE_TYPES.has(targetType)) inputs.caption = output
        else inputs.prompt = output
      }
      return
    }
    const out = nodeStates[src.id]?.output
    const refKey = REFERENCE_HANDLE_MAP[edge.targetHandle ?? ""]
    if (out?.imageUrl && (refKey === "referenceImageUrls" || edge.targetHandle === "image" || edge.targetHandle === "references")) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), out.imageUrl]
      return
    }
    if (out?.imageUrl) inputs.imageUrl = out.imageUrl
    if (out?.videoUrl) routeVideoOutput(inputs, out.videoUrl, targetType, src.id, lengthOf(out.videoUrl), edge.targetHandle)
    if (out?.audioUrl) routeAudioOutput(inputs, out.audioUrl, targetType, src.id, edge.targetHandle)
    // Text goes to prompt/caption context — never into an image-ref array.
    if (out?.text) {
      if (SOCIAL_POST_NODE_TYPES.has(targetType)) inputs.caption = out.text
      else inputs.prompt = out.text
    } else if (!out?.imageUrl && !out?.videoUrl && !out?.audioUrl) {
      // Empty trigger (e.g. a manual Run with no real message) — nothing to
      // route. Do NOT fall through and push the empty output into a ref array.
      if (!SOCIAL_POST_NODE_TYPES.has(targetType) && output) inputs.prompt = output
    }
    return
  }

  const refHandleKey = REFERENCE_HANDLE_MAP[edge.targetHandle ?? ""]
  if (refHandleKey) {
    inputs[refHandleKey] = [...((inputs[refHandleKey] as string[] | undefined) ?? []), output]
    return
  }
  if (edge.targetHandle === "system-prompt") {
    inputs.systemPrompt = output
    return
  }
  // Generate-video exposes a `negative` typed handle alongside `prompt`. The
  // `prompt` handle is already handled by the default text-source path below
  // (TEXT_SOURCE_NODE_TYPES → inputs.prompt). `negative` diverts from that
  // path and MUST be routed here, otherwise text-prompt sources wired to the
  // Negative handle silently fall into `inputs.prompt` (positive slot).
  if (edge.targetHandle === "negative") {
    inputs.negativePrompt = output
    return
  }
  if (edge.targetHandle === "image") {
    inputs.imageUrl = output
    return
  }
  // Video-sfx (and any future single-video-input node) exposes a typed
  // `video` handle for its input clip. Generic video-source routing
  // (VIDEO_OUTPUT_NODE_TYPES → routeVideoOutput → inputs.videoUrl) already
  // works for upload-video / generate-video / video-to-video upstreams, but
  // an explicit handle case bullet-proofs against sources whose default
  // routing doesn't land in `videoUrl` (e.g. a future media-producing
  // source-type that defaults elsewhere). Mirrors the `image` handle above.
  // Routed through routeVideoOutput (not a bare overwrite) so multi-input
  // targets that ALSO name their ordered clips handle "video" — currently
  // assemble-narrated-video's "Clips" handle — accumulate into videoUrls[]
  // instead of last-wins clobbering. Single-video targets (video-sfx,
  // face-swap, fade-video, …) are unaffected: routeVideoOutput's default
  // branch still does `inputs.videoUrl = output` for every other targetType.
  if (edge.targetHandle === "video") {
    routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    // The generation's task rides with its video, as on an unnamed wire below.
    if (VIDEO_OUTPUT_NODE_TYPES.has(srcType)) passUpstreamKieTaskId(inputs, src, target, allNodes, allEdges, nodeStates)
    return
  }
  if (edge.targetHandle === "reference") {
    inputs.referenceImageUrl = output
    return
  }

  // Carousel accumulation must run before srcType branches below, which
  // overwrite imageUrl/videoUrl (last-wins) and would hide fanned-in items.
  if (
    SOCIAL_POST_NODE_TYPES.has(targetType) &&
    (target.data.action as string | undefined) === "post-carousel"
  ) {
    const isVideo = isVideoSourceType(srcType)
    if (isVideo || isImageSourceType(srcType)) {
      inputs.mediaItems = [...(inputs.mediaItems ?? []), { type: isVideo ? "video" : "photo", url: output }]
    }
  }

  // --- Preview node: route by actual item type (matches frontend) ---
  if (srcType === "preview") {
    const state = nodeStates[src.id]
    const previewItems = state?.output?.previewItems
    if (previewItems && previewItems.length > 0) {
      const first = previewItems.find((item) => item.value)
      if (first) {
        if (first.type === "image") {
          inputs.imageUrl = output
          return
        }
        if (first.type === "video") {
          routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
          return
        }
        if (first.type === "audio") {
          routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
          return
        }
      }
    }
    // Fallback: treat as prompt (default behavior)
    inputs.prompt = output
    return
  }

  // --- Generate-script: handle-based routing ---
  if (srcType === "generate-script") {
    const handle = sourceHandle
    const script = getActiveScriptFromState(nodeStates, src.id)
    const scenes = (script?.scenes as Array<Record<string, unknown>>) ?? []

    if (handle === "dialogue") {
      const lines: Array<{ speaker: string; text: string; emotion?: string }> = []
      for (const s of scenes) {
        const dlg = s.dialogue as Array<Record<string, unknown>> | undefined
        if (dlg) {
          for (const d of dlg) {
            lines.push({
              speaker: (d.speaker as string) ?? "",
              text: (d.text as string) ?? "",
              emotion: (d.emotion as string) ?? undefined,
            })
          }
        }
      }
      if (lines.length > 0) inputs.dialogueLines = lines
    } else if (handle === "music") {
      const moods = new Set<string>()
      for (const s of scenes) {
        const m = s.musicMood as string | undefined
        if (m?.trim()) moods.add(m.trim())
      }
      if (moods.size > 0) inputs.prompt = Array.from(moods).join(", ")
    } else if (handle === "sfx") {
      const effects: string[] = []
      for (const s of scenes) {
        const fx = s.soundEffects as string[] | undefined
        if (fx) effects.push(...fx)
      }
      if (effects.length > 0) inputs.prompt = effects.join(", ")
    } else if (handle === "characters") {
      const chars = deduplicateCharacters(scenes)
      if (chars.length > 0) inputs.scriptCharacters = chars
    } else if (handle === "locations") {
      const locs = deduplicateLocations(scenes)
      if (locs.length > 0) inputs.scriptLocations = locs
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Router passthrough — detect media type from the resolved output value ---
  if (srcType === "router") {
    if (!output || output === "gate") {
      inputs.prompt = ""
      return
    }
    if (IMAGE_URL_RE.test(output)) {
      inputs.imageUrl = output
    } else if (VIDEO_URL_RE.test(output)) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else if (AUDIO_URL_RE.test(output)) {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // A use-case node's data pip (its plan on `json`, its text — an unnamed pip
  // of a type whose result is text too) is text, whatever its episode is: the
  // media branches below read the node's type (Trailer is a video producer, and
  // its plan would land as a video). Mirrors the editor's resolver.
  const usecaseDataPip = isUseCaseNodeType(srcType) && (sourceHandle === "json" || sourceHandle === "text" || (sourceHandle == null && usecaseResultIsText(srcType)))

  // --- Text/prompt sources ---
  if (TEXT_SOURCE_NODE_TYPES.has(srcType) || usecaseDataPip) {
    // Transcribe → add-captions: wire word-timed captions through alongside the
    // text fallback. The kinetic-captions worker prefers `captions` when present
    // and falls back to `text` only for static styles.
    if (srcType === "transcribe" && targetType === "add-captions") {
      const state = nodeStates[src.id]
      if (state?.output?.captions && state.output.captions.length > 0) {
        inputs.captions = state.output.captions
      }
    }
    inputs.prompt = output
    return
  }

  // --- Upload image ---
  if (srcType === "upload-image") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Paint mask ---
  // A `mask` target handle was already routed above (edge.targetHandle ===
  // "mask" → inputs.maskUrl). Reaching here means the painted mask is wired
  // into a generic image input, where it is just an image URL — route like
  // upload-image.
  if (srcType === "paint-mask") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Generate Mask: its `image` pip hands on the picture it was made from, its
  // `mask` pip the mask, which says nothing on an input that names no place for it
  // (`pictureWithNoPlace`). A `mask` target handle was routed above.
  if (srcType === "generate-mask") {
    const role = pictureWithNoPlace({ type: targetType, handle: edge.targetHandle }, sourceHandle !== "image")
    if (role === "reference") inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    else if (role === "main") inputs.imageUrl = output
    return
  }

  // --- Entity nodes → reference images (or imageUrl for lip-sync / motion-transfer / ai-avatar image mode / still-to-video's still) ---
  if (ENTITY_NODE_TYPES.has(srcType)) {
    if (ENTITY_SUBJECT_TARGET_TYPES.has(targetType)) {
      inputs.imageUrl = output
    } else {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    }
    return
  }

  // --- Upload video / YouTube ---
  if (srcType === "upload-video" || srcType === "youtube-video") {
    if (targetType === "suno-cover" && srcType === "youtube-video") {
      const audioUrl = (src.data.downloadedAudioUrl as string | undefined)?.trim()
      inputs.uploadUrl = audioUrl || output
    } else {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    }
    return
  }

  // --- Generate image / Reference board → depends on target ---
  if (srcType === "generate-image" || srcType === "reference-board") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else if (targetType === "text-to-audio") {
      inputs.prompt = (src.data.prompt as string) ?? ""
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Compositors (image-overlay, image-collage) → image output (like generate-image).
  // `output` already carries the handle's file: the composite, its mask, or a
  // platform render (variant:<platformId>) — see getPrimaryOutput.
  if (srcType === "image-overlay" || srcType === "image-collage") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Extract frame → image output (like generate-image) ---
  if (srcType === "extract-frame") {
    if (
      targetType === "generate-image" ||
      targetType === "reference-board" ||
      targetType === "edit-image" ||
      targetType === "image-to-image" ||
      targetType === "modify-image" ||
      targetType === "video-to-video" ||
      targetType === "switchx"
    ) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Edit/I2I/Modify/Upscale/RemoveBG image → reference for image nodes, imageUrl for others ---
  if (srcType === "edit-image" || srcType === "image-to-image" || srcType === "modify-image" || srcType === "upscale-image" || srcType === "remove-background") {
    if (
      targetType === "generate-image" ||
      targetType === "reference-board" ||
      targetType === "edit-image" ||
      targetType === "image-to-image" ||
      targetType === "modify-image" ||
      targetType === "video-to-video" ||
      targetType === "switchx"
    ) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Video output nodes ---
  if (VIDEO_OUTPUT_NODE_TYPES.has(srcType)) {
    routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))

    passUpstreamKieTaskId(inputs, src, target, allNodes, allEdges, nodeStates)
    return
  }

  // --- Reference audio ---
  if (srcType === "reference-audio") {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Upload audio ---
  if (srcType === "upload-audio") {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Suno voice persona — voiceId → personaId on music-generation nodes ---
  if (srcType === "suno-voice") {
    if (
      targetType === "suno-generate" ||
      targetType === "suno-cover" ||
      targetType === "suno-extend"
    ) {
      const voiceId =
        (src.data.voiceId as string | undefined)?.trim() || output
      if (voiceId) {
        inputs.personaId = voiceId
        inputs.personaModel =
          (src.data.personaModel as string | undefined) ?? "voice_persona"
      }
    }
    return
  }

  // --- Adjust volume → could be audio or video ---
  if (srcType === "adjust-volume") {
    const lastInputType = (src.data.lastInputType as string | undefined) ?? "audio"
    if (lastInputType === "video") {
      // Route through routeVideoOutput (like every other video source) so a
      // combine-videos / merge-video-audio consumer accumulates this clip into
      // its videoUrls[] array. A bare `inputs.videoUrl = output` is last-wins and
      // silently dropped the clip from combine-videos (only the final input survived).
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Pitch & Tempo → audio (audio in) or video (video in) ---
  // One dynamic pip whose id follows the input's kind, so the handle a saved
  // edge carries can be stale; what the node produced decides. Video goes
  // through routeVideoOutput so combine-videos accumulates the clip.
  if (srcType === "pitch-tempo") {
    if (producedVideoIn(src, nodeStates)) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Voice-changer → audio (audio mode) or video (video mode) ---
  // Dual-mode like adjust-volume. `output` was already narrowed to the right URL
  // by getPrimaryOutput via the source handle; route it to the matching slot.
  // Default (no explicit handle) prefers video when the node produced one.
  if (srcType === "voice-changer") {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (sourceHandle === "video" || (sourceHandle !== "audio" && producedVideo)) {
      // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
      if (targetType === "mix-audio") routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      else inputs.videoUrl = output
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Voice-recast → audio (audio mode) or video (video mode) ---
  // Same dual-mode as voice-changer: the node re-voices each detected speaker
  // independently. Route by the tapped source handle; default prefers video
  // when the node produced one (mirrors the voice-changer pattern exactly).
  if (srcType === "voice-changer-pro") {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (sourceHandle === "video" || (sourceHandle !== "audio" && producedVideo)) {
      // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
      if (targetType === "mix-audio") routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      else inputs.videoUrl = output
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Dubbing → audio (audio mode) or video (video mode) ---
  // Dual-mode like voice-changer since the full-surface upgrade: audio in →
  // dubbed audio; video in (or a video sourceUrl) → dubbed VIDEO (+ audio
  // sidecar). Route by the tapped source handle; default prefers video when
  // the node produced one (mirrors the voice-changer pattern exactly).
  if (srcType === "dubbing") {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (sourceHandle === "video" || (sourceHandle !== "audio" && producedVideo)) {
      // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
      if (targetType === "mix-audio") routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      else inputs.videoUrl = output
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- a render (RENDER_NODE_TYPES: apply-edl) → the DEFAULT (media) handle carries video OR audio, decided
  // at run time by the node's `output` setting. It is a DYNAMIC producer (not in
  // VIDEO/AUDIO_OUTPUT_NODE_TYPES), so without this branch its media output falls
  // through to the `prompt` fallback on server DAG runs — the exact drift its own
  // comments warn about. Route by what the run produced, through routeVideo/
  // AudioOutput so a combine-videos/mix-audio consumer accumulates it. Its data
  // pips (`json`, and a transcript pip of its own — Speaker View's
  // `transcript`) are NOT handled here — they were already caught
  // by the apply-edl / add-captions target interceptor, or falls through to the
  // generic json/text routing. Mirrors the frontend node-input-resolver. ---
  if (isRenderNodeType(srcType) && !isRenderDataHandle(srcType, sourceHandle)) {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (producedVideo) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- a use-case node's episode (Tighten Episode): video OR audio, by what
  // the run produced, for the render's reason above; its data pips (`json`,
  // the plan; `text`, Chapters' show notes) took the text branch above. ---
  if (isUseCaseNodeType(srcType) && !usecaseDataPip) {
    if (producedVideoIn(src, nodeStates)) routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    else routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Audio output nodes ---
  if (AUDIO_OUTPUT_NODE_TYPES.has(srcType)) {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)

    // Suno track/task ID passthrough. A run in THIS execution has no
    // selection yet — its output is the source of truth. A skipped/frozen
    // node is read from its data the way the canvas reads it: the ACTIVE
    // result (the track the user picked) first, the node-level fields (always
    // track #1) as the fallback — the reverse order extended the wrong track
    // when track 2 was selected (#819).
    // The pair is taken from ONE place — a fresh output's track id must not
    // be joined to a stored (earlier run's) task id.
    if (SUNO_TRACK_SOURCE_TYPES.has(srcType)) {
      const fresh = nodeStates[src.id]?.output
      const ids: { trackId?: string; taskId?: string } = fresh?.sunoTrackId || fresh?.sunoTaskId
        ? { trackId: fresh.sunoTrackId, taskId: fresh.sunoTaskId }
        : savedDataAllowed(nodeStates[src.id])
          ? readSunoIdsFromData(src.data)
          : {}
      if (ids.trackId) inputs.sunoTrackId = ids.trackId
      if (ids.taskId) inputs.sunoTaskId = ids.taskId
    }
    // A stem of a Suno separation, into Suno Convert to WAV only: the
    // separation's task and the stem's own id behind the wire's pip
    // (`sunoSeparateHandleIds`). Separate is no track source, so Extend, Add
    // Vocals and the rest never chain off a stem. Read from one place, as above.
    if (srcType === "suno-separate" && targetType === "suno-convert-wav") {
      // This run's own result when the node ran in it (a Demucs run has no
      // ids, and must not borrow an earlier Suno run's saved ones), else its
      // saved data.
      const fresh = nodeStates[src.id]?.output
      const from = fresh ?? (savedDataAllowed(nodeStates[src.id]) ? src.data : undefined)
      const stem = from ? sunoSeparateHandleIds(from as Record<string, unknown>, sourceHandle) : undefined
      if (stem) {
        inputs.sunoTaskId = stem.taskId
        inputs.sunoTrackId = stem.audioId
      } else {
        // No ids to convert by: the payload refuses the run, before any hold.
        inputs.sunoStemUnavailable = (from as Record<string, unknown> | undefined)?.engineUsed === "demucs" ? "demucs" : "no-ids"
      }
    }
    return
  }

  // --- Scene node ---
  if (srcType === "scene") {
    const state = nodeStates[src.id]
    if (state?.output?.imageUrl) {
      if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), state.output.imageUrl]
      } else {
        inputs.imageUrl = state.output.imageUrl
      }
    }
    if (state?.output?.videoUrl) {
      if (targetType === "combine-videos") {
        inputs.videoUrls = [...(inputs.videoUrls ?? []), state.output.videoUrl]
        inputs.videoUrlsWithSourceIds = [
          ...(inputs.videoUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: state.output.videoUrl, duration: lengthOf(state.output.videoUrl) },
        ]
      } else if (targetType === "merge-video-audio") {
        if (!inputs.videoUrl) {
          inputs.videoUrl = state.output.videoUrl
        } else {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            { url: state.output.videoUrl, sourceNodeId: src.id, sourceType: "video" as const },
          ]
        }
      } else {
        inputs.videoUrl = state.output.videoUrl
      }
    }
    if (state?.output?.text) {
      inputs.prompt = state.output.text
    }
    // Extract character/object/location reference images from scene data (matches frontend)
    const sceneData = src.data
    const characters = (sceneData.characters as Array<{ assetId: string }> | undefined) ?? []
    const objects = (sceneData.objects as Array<{ assetId: string }> | undefined) ?? []
    const locations = (sceneData.locations as Array<{ assetId: string }> | undefined) ?? []
    const allAssetIds = [
      ...characters.map((c) => c.assetId),
      ...locations.map((l) => l.assetId),
      ...objects.map((o) => o.assetId),
    ].filter(Boolean)
    if (allAssetIds.length > 0) {
      // Look for character definition nodes in the workflow
      const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))
      for (const assetId of allAssetIds) {
        const assetNode = nodeById.get(assetId)
        if (!assetNode) continue
        const assetState = nodeStates[assetId]
        const refUrl = assetState?.output?.imageUrl ||
          (assetNode.data.sourceImageUrl as string | undefined) ||
          (assetNode.data.referenceImageUrl as string | undefined)
        if (refUrl) {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), refUrl]
        }
      }
    }
    return
  }

  // --- Sub-workflow / component output routing ---
  if (srcType === "sub-workflow" || srcType === "sub-workflow-input" || srcType === "component") {
    const routeSnapshot = src.data.routeSnapshot as {
      outputPorts?: Array<{ id: string; mediaType: string }>
    } | undefined

    let mediaType: string | undefined
    if (sourceHandle && routeSnapshot?.outputPorts) {
      const portId = sourceHandle.replace(/^out_/, "")
      const port = routeSnapshot.outputPorts.find((p) => p.id === portId)
      mediaType = port?.mediaType
    }

    if (srcType === "sub-workflow-input") {
      const ports = src.data.ports as Array<{ id: string; mediaType: string }> | undefined
      if (sourceHandle && ports) {
        const port = ports.find((p) => p.id === sourceHandle)
        mediaType = port?.mediaType
      }
    }

    // Component nodes: read output type from componentMetadata.outputs
    if (!mediaType && srcType === "component" && sourceHandle) {
      const compMeta = src.data.componentMetadata as { outputs?: Array<{ id: string; type: string }> } | undefined
      const portId = sourceHandle.replace(/^out_/, "")
      const handleType = compMeta?.outputs?.find((o) => o.id === portId)?.type
      if (handleType) mediaType = handleType
    }

    if (mediaType === "image") {
      if (targetType === "generate-image" || targetType === "reference-board" || targetType === "edit-image" || targetType === "image-to-image" || targetType === "modify-image") {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
    } else if (mediaType === "video") {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else if (mediaType === "audio") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Webhook trigger with dynamic params ---
  if (srcType === "webhook-trigger") {
    const state = nodeStates[src.id]
    const paramOutputs = state?.output?.paramOutputs
    const params = src.data.params as Array<{ id: string; name: string; type: string }> | undefined

    if (params && params.length > 0 && paramOutputs && sourceHandle) {
      // Route by param type using the source handle ID
      const param = params.find((p) => p.id === sourceHandle)
      if (param) {
        const val = paramOutputs[param.id]
        if (val) {
          if (param.type === "text") inputs.prompt = val
          else if (param.type === "imageUrl") inputs.imageUrl = val
          else if (param.type === "videoUrl") routeVideoOutput(inputs, val, targetType, src.id, lengthOf(val))
          else if (param.type === "audioUrl") routeAudioOutput(inputs, val, targetType, src.id)
        }
      }
    } else {
      // Legacy fallback
      inputs.prompt = output
    }
    return
  }

  // --- Schedule trigger ---
  if (srcType === "schedule-trigger") {
    inputs.prompt = output
    return
  }

  // --- Social post nodes: route by source type ---
  // Note: carousel accumulation runs at the top of routeOutput; this block
  // fills single-value fields used by post-image/reel/story/video actions.
  if (SOCIAL_POST_NODE_TYPES.has(targetType)) {
    if (isVideoSourceType(srcType)) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else if (isImageSourceType(srcType) && srcType !== "extract-frame") {
      inputs.imageUrl = output
    } else if (AUDIO_OUTPUT_NODE_TYPES.has(srcType) || srcType === "upload-audio" || srcType === "reference-audio") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.caption = output
    }
    return
  }

  // Fallback: treat as prompt
  inputs.prompt = output
}
