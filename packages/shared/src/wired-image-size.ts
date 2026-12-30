/**
 * The size of the picture a node is sent, as an estimate that cannot read
 * the file knows it (the editor's badge, a workflow estimate).
 *
 * Two readings, with two rules:
 *
 *  - {@link firstSentImageSize}, the size an edit priced by its source is
 *    estimated from, never reads a size from a workflow: whoever can write a
 *    workflow could write it. The stored file's size is asked of a lookup the
 *    caller passes ({@link StoredImageLookup}), by the address the node sends,
 *    and the lookup holds only what the server itself answered for that
 *    address. A caller with no lookup gets no size.
 *  - {@link wiredImageSize}, read for a masked edit and an image upscale,
 *    asks the same lookup first and, where it knows nothing, still answers the
 *    size the wired node states in its own data ({@link recordedImageSize}:
 *    the size the editor drew, an upload's metadata), as it always has. That
 *    size is not the stored file's and can be smaller than it.
 */
import type { SourceImageSize } from "./model-catalog.js"
import { PARAMETER_NODE_TYPES } from "./parameter-node-value.js"
import { getEffectiveProviders } from "./repeat-types.js"

export interface SizedGraphNode {
  id?: string
  type?: string
  data?: Record<string, unknown> | null
}

export interface SizedGraphEdge {
  source?: string
  target?: string | null
  targetHandle?: string | null
  /** The edge's own settings, where the caller has them (`outputMode`). */
  data?: unknown
}

/**
 * The pixel size of ONE stored picture, with the address it describes
 * (decided 2026-12-29). The server answers it where it stores or publishes a
 * picture, from the stored bytes (an upload's answer, a job's
 * `output_data.storedImages`, the size lookup route). It is an
 * answer about that one address and is never kept in a workflow.
 */
export interface StoredImageSize {
  readonly url: string
  readonly width: number
  readonly height: number
}

/** `value` as a stored picture's size, or undefined when it is not one whole record. */
export function asStoredImageSize(value: unknown): StoredImageSize | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined
  const { url, width, height } = value as Record<string, unknown>
  if (typeof url !== "string" || url.length === 0) return undefined
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || (width as number) <= 0 || (height as number) <= 0) return undefined
  return { url, width: width as number, height: height as number }
}

/** Every whole record a job's output carries (`output_data.storedImages`, written by the completion's size stamp). */
export function storedImagesOfOutput(output: unknown): StoredImageSize[] {
  if (output === null || typeof output !== "object") return []
  const list = (output as Record<string, unknown>).storedImages
  if (!Array.isArray(list)) return []
  return list.flatMap((entry) => {
    const record = asStoredImageSize(entry)
    return record ? [record] : []
  })
}

/**
 * What a caller knows of stored files' sizes, by address: the size the server
 * answered for exactly this address, or undefined. It must hold nothing read
 * from a workflow's own data.
 */
export type StoredImageLookup = (url: string) => SourceImageSize | undefined

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0

export function recordedImageSize(data: Record<string, unknown> | null | undefined): SourceImageSize | undefined {
  if (!data) return undefined
  const results = Array.isArray(data.generatedResults) ? (data.generatedResults as Array<Record<string, unknown> | null>) : []
  const index = typeof data.activeResultIndex === "number" ? data.activeResultIndex : 0
  const shown = results[index] ?? results[0]
  if (shown && positive(shown.width) && positive(shown.height)) return { width: shown.width, height: shown.height }
  if (positive(data.width) && positive(data.height)) return { width: data.width, height: data.height }
  return undefined
}

/**
 * The size of the image wired into a node's `image` input: the stored file's
 * own size where `sizeOf` knows it for the address the wired node sends, else
 * the size drawn (the result it shows, its `width` and `height`, else the
 * node's own). `undefined` when the first image wire states none.
 */
export function wiredImageSize(
  nodeId: string,
  nodes: ReadonlyArray<SizedGraphNode>,
  edges: ReadonlyArray<SizedGraphEdge>,
  /** The stored files' sizes the caller knows from the server, by address. */
  sizeOf?: StoredImageLookup,
): SourceImageSize | undefined {
  for (const edge of edges) {
    if (edge.target !== nodeId || !edge.source || (edge.targetHandle ?? "image") !== "image") continue
    const source = nodes.find((n) => n.id === edge.source)
    // Only the first image wire is read: the stored file's size where the caller knows it for the address
    // the node sends, else the size the node states in its data (the size drawn, not the file's). A later
    // wire's size never stands in for it. (Which of several image wires the run reads is the run's own rule.)
    return wiredFileImageSize(source, edge.source, edge, edges, sizeOf) ?? recordedImageSize(source?.data)
  }
  return undefined
}

/** The result rows of a node, and the one it shows, read as both engines read them. */
function shownResult(data: Record<string, unknown>): { rows: ReadonlyArray<unknown>; shown: Record<string, unknown> | undefined } | undefined {
  const rows = Array.isArray(data.generatedResults) ? (data.generatedResults as unknown[]) : []
  const index = data.activeResultIndex ?? 0
  if (typeof index !== "number") return undefined
  const shown = rows[index]
  return { rows, shown: shown !== null && typeof shown === "object" ? (shown as Record<string, unknown>) : undefined }
}

/**
 * The address a one-picture node hands the node it is wired into, when the
 * node's own data settles it: the rule of both engines' readers of a node
 * that is not run again (`extractSavedNodeOutput` on the server,
 * `extractNodeOutput` in the editor). An upload sends its `url`, else the
 * picture it shows; every other one-picture node sends the picture it shows.
 * `undefined` where the engines fall back to another field (no shown result):
 * no record is tied to that one.
 */
export function sentImageUrl(node: SizedGraphNode | undefined): string | undefined {
  const data = node?.data
  if (!data) return undefined
  const results = shownResult(data)
  if (!results) return undefined
  const shownUrl = typeof results.shown?.url === "string" && results.shown.url.length > 0 ? results.shown.url : undefined
  if (node?.type !== "upload-image") return shownUrl
  if (data.url !== undefined && data.url !== null && typeof data.url !== "string") return undefined
  const direct = typeof data.url === "string" ? data.url.trim() : ""
  return direct || shownUrl
}

/**
 * The size of the stored FILE the node sends, where `sizeOf` knows it for,
 * to the letter, the address the node sends ({@link sentImageUrl}). Nothing a
 * node carries is that size:
 *
 *  - a result's `width` and `height` are filled from the copy the editor
 *    draws, resized for the screen: a 4K file reads as a small picture;
 *  - an upload's `metadata` is not tied to the picture the node sends (a link
 *    pasted in, a picture wired into the upload or an app input replaces the
 *    address and leaves it as it was);
 *  - a `storedImage` or any other size written into the node's data is
 *    whatever its writer put there, and is never read.
 *
 * `undefined` without a lookup, for an address it does not know, and for a
 * node whose results a run lists item by item (`listResults`): which picture
 * goes on is then the edge's choice, not the node's.
 */
export function ownFileImageSize(node: SizedGraphNode | undefined, sizeOf: StoredImageLookup | undefined): SourceImageSize | undefined {
  const data = node?.data
  if (!data || !sizeOf) return undefined
  if (LIST_RESULT_KEYS.some((key) => Array.isArray(data[key]) && (data[key] as unknown[]).length > 0)) return undefined
  const sent = sentImageUrl(node)
  if (sent === undefined) return undefined
  const size = sizeOf(sent)
  return size && positive(size.width) && positive(size.height) ? { width: size.width, height: size.height } : undefined
}

/** A node's results listed item by item by its last run: an edge may send those in place of the picture shown. */
const LIST_RESULT_KEYS = ["listResults", "__listResults"] as const

/**
 * {@link ownFileImageSize} of the node a wire leaves, as the node it enters
 * receives it: nothing for a node that is not a one-picture node, when anything is wired into an upload (a picture on
 * its `in` replaces the address it sends, at the next run if not already), or
 * when the wire states an output mode of its own.
 */
function wiredFileImageSize(
  source: SizedGraphNode | undefined,
  sourceId: string,
  wire: SizedGraphEdge,
  edges: ReadonlyArray<SizedGraphEdge>,
  sizeOf: StoredImageLookup | undefined,
): SourceImageSize | undefined {
  // Only a node whose output is one picture: any other hands on something its own data does not settle.
  if (source?.type === undefined || !ONE_PICTURE_NODE_TYPES.has(source.type)) return undefined
  if (source.type === "upload-image" && edges.some((e) => e.target === sourceId)) return undefined
  // An app input still to be filled: the picture it shows is not the one the run will send.
  if (source.data?.[RUN_WAITS_FOR_INPUT_KEY]) return undefined
  const mode = wire.data !== null && typeof wire.data === "object" ? (wire.data as Record<string, unknown>).outputMode : undefined
  if (mode !== undefined && mode !== null && mode !== "last") return undefined
  return ownFileImageSize(source, sizeOf)
}

/**
 * True when a text may bring a picture, or other text, that the graph's wires
 * do not show: an `@name:1` mention (it can name a picture, and where the
 * prompt's pictures then sit among the wired ones is not stated by the graph)
 * or a `{Label}` reference to another node's text (which may carry one).
 */
const MENTION = /@[a-z][a-z0-9-]*:\d/i
function carriesIndirection(data: Record<string, unknown> | null | undefined): boolean {
  if (!data) return false
  return Object.values(data).some((value) => typeof value === "string" && (MENTION.test(value) || value.includes("{")))
}

/** The nodes whose output is one picture: the sources the workflow run zips wired reference urls with. */
const ONE_PICTURE_NODE_TYPES: ReadonlySet<string> = new Set([
  "upload-image", "generate-image", "edit-image", "image-to-image", "modify-image", "upscale-image", "remove-background", "extract-frame",
])

/**
 * The one input through which each image node that can be priced by its
 * source receives the picture the run measures, when nothing else on the node
 * or wired into it brings a picture: Generate Image's first `references`
 * wire; Modify Image's one `image` wire. Only the node types whose server
 * build is held to this rule by the parity test are listed.
 */
const MEASURED_PICTURE_HANDLE: Readonly<Record<string, { handle: string; many: boolean }>> = {
  "generate-image": { handle: "references", many: true },
  "modify-image": { handle: "image", many: false },
}

/** The inputs that bring a node text and nothing else. */
const TEXT_HANDLES: ReadonlySet<string> = new Set(["prompt", "negative"])

/**
 * The settings of an image node that cannot bring it a picture, move a
 * picture ahead of its wires, or change which input the run reads: the only
 * ones a node may carry for its first picture to be named ahead of the run.
 * A key that is not listed (a base image, a mask, the node's own references,
 * an order, a look, characters, an image url of its own, a field mapping, a
 * setting added after this list was written) makes the picture unknown.
 */
export const SETTINGS_THAT_BRING_NO_PICTURE: ReadonlySet<string> = new Set([
  "label", "prompt", "promptPrefix", "promptSuffix", "negativePrompt",
  // `model` is the name the editor shows for the model; the run reads `provider`.
  "provider", "model", "aspectRatio", "resolution", "quality", "seed", "outputFormat", "background", "guidanceScale", "renderingSpeed", "strength", "styleType", "svgLevel",
  // What a run left on the node, and what the editor keeps about it.
  "activeResultIndex", "generatedImageUrl", "generatedResults", "currentJobId", "currentJobProgress", "errorDetail", "errorHint", "errorMessage",
  "executionStatus", "jobAwaitingReview", "jobConnectionLost", "queueInfo", "isStreaming", "__runSkipReason",
  "skipped", "presentationInput", "presentationOutput", "presentationVisible", "__expandedFrom", "__expandedClone", "__promptFinalView", "__activePresetId", "zoom", "displayMode",
])

/**
 * The mark an app's page puts on an input its user has not filled yet: what
 * the node hands on comes with the run, not from the graph, so the picture it
 * shows now (the author's sample) is not the one the run will send.
 */
export const RUN_WAITS_FOR_INPUT_KEY = "__runWaitsForInput"

/**
 * True when the node's `providers` list leaves it a one-model run of its own
 * `provider`: the run's rule for a list (`getEffectiveProviders`: fewer than
 * two models is no list), and every model the list names is that `provider`.
 */
function providersNameOnlyProvider(data: Record<string, unknown>): boolean {
  const list = data.providers
  if (!Array.isArray(list) || getEffectiveProviders(data) !== undefined) return false
  return list.every((p) => p === undefined || p === null || p === "" || p === data.provider)
}

/** True when a setting holds something: not absent, empty or off. */
function holdsSomething(value: unknown): boolean {
  if (value === undefined || value === null || value === "" || value === false) return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === "object") return Object.keys(value as object).length > 0
  return true
}

/**
 * The size of the picture a run of this node MEASURES, when the graph makes
 * that picture certain: what an edit on "auto" is priced by on a model that
 * renders its source at the source's own size. The run chooses that picture
 * in its own build, from everything the node and its wires bring; this names
 * it only for the graphs in which nothing but one plain wire can bring a
 * picture, and the server's own build is held to the same answer for every
 * such graph by a test that runs both. In every other graph it answers
 * `undefined` and the estimate quotes the larger size the run holds:
 *
 *  - the node is not one of {@link MEASURED_PICTURE_HANDLE}, or is not in
 *    `nodes`;
 *  - the node carries any setting outside
 *    {@link SETTINGS_THAT_BRING_NO_PICTURE} (but a `providers` list that
 *    names only the node's own `provider`), or a text with an `@name:1`
 *    mention or a `{Label}` reference;
 *  - the wired node is an app input its user has still to fill
 *    ({@link RUN_WAITS_FOR_INPUT_KEY});
 *  - any wire into the node is neither a one-picture node on the node's
 *    measured input nor a parameter node (read, never run, no picture) on
 *    `prompt` / `negative` whose own text carries no mention or reference: a
 *    wire on another input, on no named input, from a Character, a list, a
 *    sheet, a settings node or a node this rule does not know;
 *  - Modify Image has no wire, or more than one, on `image`;
 *  - the measured wire's picture is one whose FILE size the caller's lookup
 *    does not know for the address its node sends (`ownFileImageSize`). A
 *    later wire is never read in its place;
 *  - the wired node runs again in the same run (`rerunIds`): its picture is
 *    not made yet;
 *  - the caller passes no lookup.
 */
export function firstSentImageSize(
  nodeId: string,
  data: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<SizedGraphNode>,
  edges: ReadonlyArray<SizedGraphEdge>,
  /** The nodes the run executes, when the caller knows them (a whole-run estimate). */
  rerunIds?: ReadonlySet<string>,
  /** The stored files' sizes the caller knows from the server, by address: without it this answers nothing. */
  sizeOf?: StoredImageLookup,
): SourceImageSize | undefined {
  // No lookup: nothing a node carries is its stored file's size.
  if (!sizeOf || !data) return undefined
  const byId = new Map(nodes.map((n) => [n.id, n] as const))
  const type = byId.get(nodeId)?.type
  const measured = type === undefined ? undefined : MEASURED_PICTURE_HANDLE[type]
  if (!measured) return undefined
  for (const [key, value] of Object.entries(data)) {
    if (!holdsSomething(value) || SETTINGS_THAT_BRING_NO_PICTURE.has(key)) continue
    // The model picker keeps its choice as a list: one model, the node's own, is no list to the run.
    if (key === "providers" && providersNameOnlyProvider(data)) continue
    return undefined
  }
  if (carriesIndirection(data)) return undefined
  let first: SizedGraphNode | undefined
  let firstId: string | undefined
  let firstWire: SizedGraphEdge | undefined
  let pictures = 0
  for (const e of edges) {
    if (e.target !== nodeId) continue
    const source = e.source ? byId.get(e.source) : undefined
    const sourceType = source?.type
    if (!e.source || !source || sourceType === undefined) return undefined
    if (e.targetHandle === measured.handle) {
      // Something that is not one picture (a character, a list), or a node this rule cannot name.
      if (!ONE_PICTURE_NODE_TYPES.has(sourceType)) return undefined
      pictures += 1
      if (!first) { first = source; firstId = e.source; firstWire = e }
      continue
    }
    // Text from a node that is read, never run: it brings no picture unless its text names one.
    if (typeof e.targetHandle === "string" && TEXT_HANDLES.has(e.targetHandle) && PARAMETER_NODE_TYPES.has(sourceType) && !carriesIndirection(source.data)) continue
    return undefined
  }
  if (!first || firstId === undefined || !firstWire) return undefined
  if (!measured.many && pictures !== 1) return undefined
  // A node that makes its picture again in this run: the address it sends is the last run's.
  if (rerunIds?.has(firstId) && first.type !== "upload-image") return undefined
  return wiredFileImageSize(first, firstId, firstWire, edges, sizeOf)
}

/** True when a node carries an inpainting mask: its own `maskUrl`, or a wire into its `mask` input. */
export function nodeIsMasked(
  nodeId: string,
  data: Record<string, unknown> | null | undefined,
  edges: ReadonlyArray<SizedGraphEdge> | undefined,
): boolean {
  if (typeof data?.maskUrl === "string" && data.maskUrl.length > 0) return true
  return (edges ?? []).some((e) => e.target === nodeId && e.targetHandle === "mask")
}
