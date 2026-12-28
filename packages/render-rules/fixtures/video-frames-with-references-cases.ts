/**
 * Graphs whose video sends its frames together with reference images, or looks
 * as if it did: a model may charge such a run apart. The tests of both engines
 * hold what a price reads off them (`quotesFramesWithReferences`) to the
 * requests: video-run-start.test.ts on the server, video-run-start-parity.test.ts
 * in the editor. The pictures plain wires bring are held by the random graphs of
 * `video-start-graphs.ts`.
 */
import { VIDEO_ID, type StartGraph, type StartGraphNode, type StartGraphWire } from "./video-start-graphs"

export interface FramesWithReferencesCase extends StartGraph {
  readonly name: string
  /** Whether a run sends both: the node's own Run in the browser; a run of it alone, on the server; a run of every node. */
  readonly both: { readonly own: boolean; readonly alone: boolean; readonly whole: boolean }
}

const url = (name: string): string => `https://cdn.example.com/${name}.png`
const node = (id: string, type: string, data: Record<string, unknown> = {}): StartGraphNode => ({ id, type, data: { label: id, ...data } })
const upload = (id: string): StartGraphNode => node(id, "upload-image", { url: url(id) })
const video = (data: Record<string, unknown> = {}): StartGraphNode => node(VIDEO_ID, "generate-video", { prompt: "a fox in the snow", ...data })
/** An older Image to Video node, which the editor turns into a Generate Video when it loads one. */
const olderVideo = (data: Record<string, unknown> = {}): StartGraphNode => node(VIDEO_ID, "image-to-video", { prompt: "a fox in the snow", ...data })

/** A wire between two ends written `node.pip`; an end that names no pip has none. */
function wire(from: string, to: string, data?: Record<string, unknown>): StartGraphWire {
  const [source, sourceHandle = null] = from.split(".") as [string, string?]
  const [target, targetHandle = null] = to.split(".") as [string, string?]
  return { id: `${from} -> ${to}`, source, sourceHandle, target, targetHandle, ...(data && { data }) }
}

const every = (both: boolean): FramesWithReferencesCase["both"] => ({ own: both, alone: both, whole: both })
const START = { nodes: [upload("start")], wires: [wire("start", "video.startFrame")] }
/** The start frame, and what else there is. */
const fromStart = (nodes: readonly StartGraphNode[], wires: readonly StartGraphWire[], data: Record<string, unknown> = {}, made: StartGraph["made"] = {}): StartGraph =>
  ({ nodes: [...START.nodes, ...nodes, video(data)], wires: [...START.wires, ...wires], made })
/** The same graph without the start frame. */
const from = (nodes: readonly StartGraphNode[], wires: readonly StartGraphWire[], data: Record<string, unknown> = {}, made: StartGraph["made"] = {}): StartGraph =>
  ({ nodes: [...nodes, video(data)], wires, made })

const views = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `view ${i + 1}`, url: url(`view-${i + 1}`) }))
/** A character whose run draws the portrait it has, if it has one. */
const character = (data: Record<string, unknown> = {}) => node("mina", "character", { characterName: "Mina", sourceImageUrl: url("mina"), ...data })
const MINA = { mina: { sourceImageUrl: url("mina") } }
/** A prompt that calls for so many of her views. */
const mentions = (count: number): string => `${Array.from({ length: count }, (_, i) => `@mina:1:view-${i + 1}`).join(" and ")} dance`
const added = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `ref ${i + 1}`, url: url(`added-${i + 1}`), description: "a hat" }))
const scenes = (...pictures: ReadonlyArray<string | undefined>) =>
  ({ generatedScript: { scenes: pictures.map((name, i) => ({ imagePrompt: `scene ${i + 1}`, ...(name && { generatedImages: [{ url: url(name) }], activeImageIndex: 0 }) })) } })
/** A List whose first column holds these words; no row of it is empty. */
const words = (...rows: readonly string[]) =>
  node("words", "list", { columns: ["c1", "c2"].map((id) => ({ id, handleId: id, name: id, type: "text" })), rows: rows.map((row, i) => [row, `note ${i + 1}`]) })
/** What an ad search holds that found one ad. */
const ad = (name: string) => ({ generatedJson: [{ images: [url(name)] }] })
/** What an image node holds after it ran once per row; a row whose picture failed is "". */
const batch = (...rows: readonly string[]) => ({ generatedResults: rows.filter(Boolean).map((made) => ({ url: made })), generatedImageUrl: rows.find(Boolean), __listResults: rows })

export const FRAMES_WITH_REFERENCES_CASES: readonly FramesWithReferencesCase[] = [
  { name: "a start frame alone", both: every(false), ...fromStart([], []) },
  { name: "a start and an end frame", both: every(false), ...fromStart([upload("end")], [wire("end", "video.endFrame")]) },
  { name: "a start frame and a reference image", both: every(true), ...fromStart([upload("ref")], [wire("ref", "video.imageReferences")]) },
  { name: "an end frame and a reference image", both: every(true), ...from([upload("end"), upload("ref")], [wire("end", "video.endFrame"), wire("ref", "video.imageReferences")]) },

  // A character, a place, an object or a creature is a reference on any input.
  { name: "a character on the start frame", both: every(true), ...from([character()], [wire("mina", "video.startFrame")], {}, MINA) },
  { name: "the plain picture of a character on the start frame", both: every(false), ...from([character()], [wire("mina.image", "video.startFrame")], {}, MINA) },
  { name: "a character on the start frame, taken out of the references", both: every(false), ...from([character()], [wire("mina", "video.startFrame")], { suppressedCanonicalCharacterIds: ["mina"] }, MINA) },
  {
    name: "a character on the start frame, taken out of the references and mentioned",
    both: every(true),
    ...from([character({ expressions: views(1) })], [wire("mina", "video.startFrame")], { suppressedCanonicalCharacterIds: ["mina"], prompt: mentions(1) }, MINA),
  },
  {
    name: "a start frame and a character on Image References, taken out of those the prompt adds: its wire brings it",
    both: every(true),
    ...fromStart([character()], [wire("mina", "video.imageReferences")], { suppressedCanonicalCharacterIds: ["mina"] }, MINA),
  },
  { name: "a start frame and a character on the prompt", both: every(true), ...fromStart([character()], [wire("mina", "video.prompt")], {}, MINA) },
  { name: "a start frame and a character whose name stands in the prompt", both: every(true), ...fromStart([character()], [wire("mina", "video.prompt")], { prompt: "{mina} dances" }, MINA) },
  {
    name: "a start frame and a character without a portrait",
    // A run of every node draws it.
    both: { own: false, alone: false, whole: true },
    ...fromStart([character({ sourceImageUrl: undefined, expressions: views(2) })], [wire("mina", "video.imageReferences")], {}, MINA),
  },
  {
    name: "a start frame and a character without a portrait, one of whose views the prompt mentions",
    both: every(true),
    ...fromStart([character({ sourceImageUrl: undefined, expressions: views(2) })], [wire("mina", "video.imageReferences")], { prompt: mentions(1) }, MINA),
  },
  ...(["location", "object", "creature"] as const).map((type) => ({
    name: `a start frame and a ${type} on Assets`,
    both: every(true),
    ...fromStart([node("thing", type, { sourceImageUrl: url("thing") })], [wire("thing", "video.assets")], {}, { thing: { sourceImageUrl: url("thing") } }),
  })),

  // Put on the node itself.
  { name: "a start frame and a picture added to the node", both: every(true), ...fromStart([], [], { extraRefs: added(1) }) },
  { name: "a start frame and an added row with no picture yet", both: every(false), ...fromStart([], [], { extraRefs: [{ id: "row", url: "", description: "a hat" }] }) },

  // Beside words.
  {
    name: "a start frame and a script on the prompt, two of whose scenes have pictures",
    // A script that is written again has none.
    both: { own: true, alone: true, whole: false },
    ...fromStart([node("script", "generate-script", scenes("s1", undefined, "s3"))], [wire("script.images", "video.prompt")], {}, { script: scenes(undefined, undefined, undefined) }),
  },
  {
    name: "a start frame and a script on the prompt, by a wire that picks a scene without a picture",
    both: every(false),
    ...fromStart([node("script", "generate-script", scenes("s1", undefined, "s3"))], [wire("script.images", "video.prompt", { selectorMode: "list", listExpression: "2" })], {}, { script: scenes(undefined, undefined, undefined) }),
  },
  {
    name: "a start frame and a scene with a picture on the prompt, which names an object of the canvas",
    // The browser sends no cast of a scene, and a run makes none again.
    both: { own: false, alone: true, whole: false },
    ...fromStart(
      [node("lamp", "object", { sourceImageUrl: url("lamp") }), node("scene", "scene", { generatedImageUrl: url("room"), objects: [{ assetId: "lamp" }] })],
      [wire("scene", "video.prompt")], {}, { lamp: { sourceImageUrl: url("lamp") } },
    ),
  },
  {
    name: "a start frame and a scene with no picture on the prompt, which names an object of the canvas",
    both: every(false),
    ...fromStart(
      [node("lamp", "object", { sourceImageUrl: url("lamp") }), node("scene", "scene", { summary: "a room", objects: [{ assetId: "lamp" }] })],
      [wire("scene", "video.prompt")], {}, { lamp: { sourceImageUrl: url("lamp") } },
    ),
  },
  {
    name: "a start frame and a scene with a picture on the prompt, which names an object that is not there",
    both: every(false),
    ...fromStart([node("scene", "scene", { generatedImageUrl: url("room"), objects: [{ assetId: "lamp" }] })], [wire("scene", "video.prompt")]),
  },

  // Two runs, of the first and the third row: the batch has a picture in the second row alone.
  ...[[], ["photos"]].map((order) => ({
    name: `a start frame and a batch with no picture in the rows of the runs${order.length > 0 ? ", put in order by hand" : ""}`,
    // The server leaves the failed ones out, and sends the picture its node shows of one put in order by hand.
    both: { own: false, alone: true, whole: true },
    ...fromStart(
      [words("one", "", "three"), node("photos", "generate-image", batch("", url("p2")))],
      [wire("words.c1", "video.prompt"), wire("photos", "video.imageReferences", { outputMode: "each" })],
      { ...(order.length > 0 && { referenceImageOrder: order }) },
      { photos: batch(url("p1")) },
    ),
  })),

  // The picture of an ad: the server starts from it on Image References too, where the browser sends it as a reference.
  {
    name: "an end frame and the picture of an ad on Image References",
    both: { own: true, alone: false, whole: false },
    ...from([upload("end"), node("ads", "meta-ads-scrape", ad("ad"))], [wire("end", "video.endFrame"), wire("ads.image", "video.imageReferences")], {}, { ads: ad("ad") }),
  },

  // Frames delivered as references are references, while the model has room for them.
  { name: "a start frame delivered as a reference, and a reference image", both: every(false), ...fromStart([upload("ref")], [wire("ref", "video.imageReferences")], { frameDelivery: "reference" }) },
  { name: "two frames delivered as references, and as many added as fit", both: every(false), ...fromStart([upload("end")], [wire("end", "video.endFrame")], { frameDelivery: "reference", extraRefs: added(5) }) },
  { name: "two frames delivered as references, and one more added than fits", both: every(true), ...fromStart([upload("end")], [wire("end", "video.endFrame")], { frameDelivery: "reference", extraRefs: added(6) }) },
  {
    name: "a start frame delivered as a reference, and as many views of a character as fit beside its portrait",
    both: every(false),
    ...fromStart([character({ expressions: views(6) })], [wire("mina", "video.imageReferences")], { frameDelivery: "reference", prompt: mentions(5) }, MINA),
  },
  {
    name: "a start frame delivered as a reference, and one view of a character more than fits",
    both: every(true),
    ...fromStart([character({ expressions: views(6) })], [wire("mina", "video.imageReferences")], { frameDelivery: "reference", prompt: mentions(6) }, MINA),
  },
  {
    name: "a character on the start frame, delivered as a reference: its views go without its portrait",
    both: every(false),
    ...from([character({ expressions: views(6) })], [wire("mina", "video.startFrame")], { frameDelivery: "reference", prompt: mentions(6) }, MINA),
  },
  {
    name: "a start frame delivered as a reference, and more views than fit of a character behind a Teleport pair",
    both: every(true),
    ...fromStart(
      [character({ expressions: views(6) }), node("send", "teleport-send", { channel: "ch" }), node("receive", "teleport-receive", { channel: "ch" })],
      [wire("mina", "send.in"), wire("send.out", "receive.in"), wire("receive.out", "video.imageReferences")],
      { frameDelivery: "reference", prompt: mentions(6) }, MINA,
    ),
  },
]

/** The same of an older Image to Video node, which only the server still runs. */
export const OLDER_FRAMES_WITH_REFERENCES_CASES: ReadonlyArray<Omit<FramesWithReferencesCase, "both"> & { readonly both: boolean }> = [
  { name: "its own picture", both: false, nodes: [olderVideo({ imageUrl: url("own") })], wires: [], made: {} },
  { name: "its own picture and a reference image", both: true, nodes: [upload("ref"), olderVideo({ imageUrl: url("own") })], wires: [wire("ref", "video.references")], made: {} },
  { name: "reference images alone", both: false, nodes: [upload("a"), upload("b"), olderVideo()], wires: [wire("a", "video.references"), wire("b", "video.references")], made: {} },
  { name: "a picture on its `in`", both: false, nodes: [upload("start"), olderVideo()], wires: [wire("start", "video.in")], made: {} },
  { name: "a picture on its `in` and a reference image", both: true, nodes: [upload("start"), upload("ref"), olderVideo()], wires: [wire("start", "video.in"), wire("ref", "video.references")], made: {} },
  { name: "a picture chosen for its start frame, and a reference image", both: true, nodes: [upload("start"), upload("ref"), olderVideo({ selectedStartFrameNodeId: "start" })], wires: [wire("ref", "video.references")], made: {} },
  { name: "a picture chosen for its end frame, and a reference image", both: true, nodes: [upload("end"), upload("ref"), olderVideo({ selectedEndFrameNodeId: "end" })], wires: [wire("ref", "video.references")], made: {} },
  // The first picture added to it is its start frame.
  { name: "a character on its references", both: true, nodes: [character(), olderVideo()], wires: [wire("mina", "video.references")], made: MINA },
  { name: "two pictures added to it", both: true, nodes: [olderVideo({ extraRefs: added(2) })], wires: [], made: {} },
]
