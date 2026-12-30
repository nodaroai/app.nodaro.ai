/**
 * Canvases whose lists, or whose wires, decide what each run of a node sends:
 * the nodes, the wires, and the requests, one entry per run. Both engines are
 * held to them. Written by hand; `list-run-generated.ts` builds the rest.
 *
 * A node holds what an earlier run left on it, so a case needs no run of the
 * nodes before the one it is about.
 */
import { RENDER_NODE_TYPE_IDS } from "@nodaro/shared/nodes"
import { TELEGRAM_FEED_DIGEST_SEPARATOR } from "@nodaro/shared/social"

export interface ListRunNode {
  readonly id: string
  readonly type: string
  readonly data: Record<string, unknown>
  readonly parentId?: string
}

export interface ListRunWire {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly sourceHandle: string | null
  readonly targetHandle: string | null
  readonly data?: Record<string, unknown>
}

/**
 * What one run's request carries. A part left out is a part the request must not
 * have; `fields` names other values of the request by its own names, and checks
 * no more than it names.
 */
export interface CaseSent {
  readonly prompt?: string
  readonly negative?: string
  readonly startFrame?: string
  readonly endFrame?: string
  /** The picture the node works on. */
  readonly image?: string
  readonly mask?: string
  /** The pictures beside it, in order. */
  readonly images?: readonly string[]
  readonly clip?: string
  readonly clips?: readonly string[]
  readonly sound?: string
  readonly sounds?: readonly string[]
  readonly fields?: Readonly<Record<string, unknown>>
  /** What a node that makes a list or a text of its own hands on. */
  readonly list?: readonly string[]
}

export interface ListRunCase {
  readonly name: string
  readonly nodes: readonly ListRunNode[]
  readonly edges: readonly ListRunWire[]
  /** The node whose runs these are. */
  readonly node: string
  readonly runs: readonly CaseSent[]
  /** The runs, by number from 0, that are refused before anything is sent; their entry in `runs` is empty. */
  readonly refused?: readonly number[]
}

export const address = (name: string, ending = "png"): string => `https://cdn.example.com/${name}.${ending}`
export const [A, B, C, U] = ["a", "b", "c", "u"].map((name) => address(name)) as [string, string, string, string]
export const [MA, MB, MC] = ["mask-a", "mask-b", "mask-c"].map((name) => address(name)) as [string, string, string]
export const [KA, KB, KC, K] = ["a", "b", "c", "k"].map((name) => address(name, "mp4")) as [string, string, string, string]
export const [SA, SB, SC] = ["a", "b", "c"].map((name) => address(name, "mp3")) as [string, string, string]
/** The node every case is about. */
export const RUN = "run"
const TYPED = "a typed fox"
/** The typed prompt beside words a wire hands it, in a run no list makes: a list's own words take its place instead. */
const typedWith = (says: string): string => `${TYPED}. ${says}`

export const node = (id: string, type: string, data: Record<string, unknown> = {}, parentId?: string): ListRunNode =>
  ({ id, type, data: { label: id, ...data }, ...(parentId && { parentId }) })

/** A wire between two ends written `node.pip`; an end that names no pip has none. `set` is what is set on it: its mode, or more. */
export function wire(from: string, to: string, set?: string | Record<string, unknown>): ListRunWire {
  const [source, sourceHandle = null] = from.split(".") as [string, string?]
  const [target, targetHandle = null] = to.split(".") as [string, string?]
  return { id: `${from} -> ${to}`, source, sourceHandle, target, targetHandle, ...(set && { data: typeof set === "string" ? { outputMode: set } : set }) }
}
const item = (itemIndex: string | number): Record<string, unknown> => ({ outputMode: "item", itemIndex })
const range = (rangeFrom: string, rangeTo: string, outputMode = "each"): Record<string, unknown> => ({ outputMode, selectorMode: "range", rangeFrom, rangeTo })
const chosen = (listExpression: string, outputMode = "each"): Record<string, unknown> => ({ outputMode, selectorMode: "list", listExpression })

/** A List whose columns are named by their pips: `{ P: ["image-url", [A, B]] }`. */
export function table(id: string, columns: Readonly<Record<string, readonly [type: string, cells: readonly string[]]>>): ListRunNode {
  const names = Object.keys(columns)
  const rows = Math.max(...names.map((name) => columns[name]![1].length))
  return node(id, "list", {
    columns: names.map((name) => ({ id: name, handleId: name, name, type: columns[name]![0] })),
    rows: Array.from({ length: rows }, (_, row) => names.map((name) => columns[name]![1][row] ?? "")),
  })
}
const pictures = (id: string, ...cells: readonly string[]): ListRunNode => table(id, { P: ["image-url", cells] })
const words = (id: string, ...cells: readonly string[]): ListRunNode => table(id, { W: ["text", cells] })
export const upload = (id: string, url: string, parentId?: string): ListRunNode => node(id, "upload-image", { url }, parentId)
export const clip = (id: string, url: string, parentId?: string): ListRunNode => node(id, "upload-video", { url }, parentId)
export const sound = (id: string, url: string, parentId?: string): ListRunNode => node(id, "upload-audio", { url }, parentId)
export const text = (id: string, says: string, parentId?: string): ListRunNode => node(id, "text-prompt", { text: says }, parentId)
/** What an image node holds after it ran once per row; a row whose picture failed is "". */
export const batch = (...rows: readonly string[]): Record<string, unknown> => ({ generatedResults: rows.filter(Boolean).map((url) => ({ url })), generatedImageUrl: rows.find(Boolean), __listResults: rows })
/** What an Extract Field holds after it read a field of every record; a record without it is "". */
export const field = (...rows: readonly string[]): Record<string, unknown> => ({ outputType: "list", extractedText: rows.filter(Boolean).join("\n"), __listResults: rows.filter(Boolean), __alignedListResults: rows })
/** What a list node holds after it ran, by the field its type keeps it in. */
export const listed = (type: string, ...items: readonly string[]): Record<string, unknown> =>
  type === "extract-field" ? field(...items)
    : type === "selector" ? { pickedResults: items, restResults: [] }
    : { [type === "split-text" ? "splitResults" : "listResults"]: items, __listResults: items }
const scenes = (...prompts: readonly string[]): Record<string, unknown> => ({
  generatedScript: { scenes: prompts.map((imagePrompt, index) => ({ imagePrompt, generatedImages: [{ url: address(`scene-${index + 1}`) }] })) },
})
const parts = (...urls: readonly string[]): Record<string, unknown> => ({ generatedVideoUrls: urls, generatedVideoUrl: urls[0], __listResults: urls })
const layers = (...urls: readonly string[]): Record<string, unknown> => ({ generatedResults: [{ url: U }], generatedImageUrl: U, generatedLayerUrls: urls })
const mask = { generatedMaskUrl: MA, generatedResults: [{ url: MA, maskUrl: MA }] }

/** The List of most cases: three rows of a picture, a word with its second cell blank, a mask, a sound and a clip. */
const L = table("L", {
  P: ["image-url", [A, B, C]],
  W: ["text", ["one owl", "", "three owls"]],
  M: ["image-url", [MA, MB, MC]],
  S: ["audio-url", [SA, SB, SC]],
  V: ["video-url", [KA, KB, KC]],
})
const picture = upload("U", U)
const film = clip("K", K)
const video = (data: Record<string, unknown> = {}): ListRunNode => node(RUN, "generate-video", { provider: "kling", prompt: TYPED, ...data })
const image = (data: Record<string, unknown> = {}): ListRunNode => node(RUN, "generate-image", { provider: "nano-banana", prompt: TYPED, ...data })
const modify = (data: Record<string, unknown> = {}): ListRunNode => node(RUN, "modify-image", { provider: "nano-banana", prompt: TYPED, ...data })

/** A case about the node `RUN`. */
const about = (name: string, nodes: readonly ListRunNode[], edges: readonly ListRunWire[], runs: readonly CaseSent[], refused?: readonly number[]): ListRunCase =>
  ({ name, nodes, edges, node: RUN, runs, ...(refused && { refused }) })
const each = <T>(values: readonly T[], sent: (value: T, index: number) => CaseSent): CaseSent[] => values.map(sent)
/** A pair of Teleports fed by `from`: its nodes and wires, and the end it hands on from. */
const pair = (from: string, isFrozen: boolean) => ({
  nodes: ["send", "receive"].map((half) => node(half, `teleport-${half}`, { channel: "ch", ...(isFrozen && { skipped: true }) })),
  edges: [wire(from, "send.in"), wire("send.out", "receive.in")],
  out: "receive.out",
})
/** Members of a Group or a Collect: the nodes, the wires into it. */
const holding = (kind: "group" | "collect", ...members: ReadonlyArray<(parentId?: string) => ListRunNode>) => {
  const inside = members.map((member) => member(kind === "group" ? "all" : undefined))
  return { nodes: [node("all", kind), ...inside], edges: kind === "group" ? [] : inside.map(({ id }) => wire(id, "all.in")) }
}
const ofBoth = <T>(build: (kind: "group" | "collect", named: string) => T): T[] => [build("group", "a Group"), build("collect", "a Collect")]

// ---------------------------------------------------------------------------
// A list on an input beside the main one
// ---------------------------------------------------------------------------

const BESIDE_THE_MAIN_INPUT: readonly ListRunCase[] = [
  about("three masks of a List on Modify Image, beside a picture", [L, picture, modify()],
    [wire("U.image", `${RUN}.image`), wire("L.M", `${RUN}.mask`)],
    each([MA, MB, MC], (m) => ({ prompt: TYPED, image: U, mask: m }))),
  about("a mask missing in a row that its picture keeps: the mask painted in the node",
    [table("L", { P: ["image-url", [A, B, C]], M: ["image-url", [MA, "", MC]] }), picture, modify({ maskUrl: address("painted") })],
    [wire("U.image", `${RUN}.image`), wire("L.M", `${RUN}.mask`), wire("L.P", `${RUN}.references`)],
    [{ prompt: TYPED, image: U, mask: MA, images: [A] }, { prompt: TYPED, image: U, mask: address("painted"), images: [B] }, { prompt: TYPED, image: U, mask: MC, images: [C] }]),
  about("three sounds of a List on Lip Sync, beside a clip", [L, film, node(RUN, "lip-sync", { provider: "kling" })],
    [wire("K.video", `${RUN}.video`), wire("L.S", `${RUN}.audio`)],
    each([SA, SB, SC], (s) => ({ clip: K, sound: s }))),
  about("three sounds of a List on Speech to Video, beside a picture", [L, picture, node(RUN, "speech-to-video", { prompt: TYPED })],
    [wire("U.image", `${RUN}.image`), wire("L.S", `${RUN}.audio`)],
    each([SA, SB, SC], (s) => ({ prompt: TYPED, image: U, sound: s }))),
  about("three sounds of a List on Still to Video, beside a picture", [L, picture, node(RUN, "still-to-video")],
    [wire("U.image", `${RUN}.image`), wire("L.S", `${RUN}.audio`)],
    each([SA, SB, SC], (s) => ({ image: U, sound: s }))),
  ...["generate-video", "generate-video-pro"].map((type) => about(`three pictures of a List on End Frame of a node of type ${type}, beside a start frame`,
    [L, picture, node(RUN, type, { ...(type === "generate-video" && { provider: "kling" }), prompt: TYPED })],
    [wire("U.image", `${RUN}.startFrame`), wire("L.P", `${RUN}.endFrame`)],
    each([A, B, C], (end) => ({ prompt: TYPED, startFrame: U, endFrame: end })))),
  about("three pictures of a List on Image References, beside a start frame", [L, picture, video({ provider: "seedance-2" })],
    [wire("U.image", `${RUN}.startFrame`), wire("L.P", `${RUN}.imageReferences`)],
    each([A, B, C], (one) => ({ prompt: TYPED, startFrame: U, images: [one] }))),
  about("three sounds of a List on Audio References", [L, picture, video({ provider: "seedance-2" })],
    [wire("U.image", `${RUN}.imageReferences`), wire("L.S", `${RUN}.audioReferences`)],
    each([SA, SB, SC], (one) => ({ prompt: TYPED, images: [U], sounds: [one] }))),
  about("three clips of a List on SwitchX's Mask Video, beside a clip and a picture", [L, film, picture, node(RUN, "switchx", { prompt: TYPED, alphaMode: "custom" })],
    [wire("K.video", `${RUN}.video`), wire("U.image", `${RUN}.image`), wire("L.V", `${RUN}.mask-video`)],
    each([KA, KB, KC], (m) => ({ prompt: TYPED, clip: K, images: [U], mask: m }))),
  about("a picture on SwitchX's Prompt, beside one on its Reference", [film, node("other", "upload-image", { url: address("other", "png") }), picture, node(RUN, "switchx", { prompt: TYPED })],
    [wire("K.video", `${RUN}.video`), wire("other.image", `${RUN}.prompt`), wire("U.image", `${RUN}.image`)],
    [{ prompt: TYPED, clip: K, images: [U] }]),
  about("three clips of a List on Mask Composite's Mask Video, beside two clips", [L, film, clip("back", address("back", "mp4")), node(RUN, "mask-composite")],
    [wire("K.video", `${RUN}.video`), wire("back.video", `${RUN}.background-video`), wire("L.V", `${RUN}.mask-video`)],
    each([KA, KB, KC], (m) => ({ clip: K, mask: m, fields: { backgroundUrl: address("back", "mp4") } }))),
  about("three clips of a List on Video Overlay's layer, beside a clip", [L, film, node(RUN, "video-overlay")],
    [wire("K.video", `${RUN}.video`), wire("L.V", `${RUN}.overlay`)],
    each([KA, KB, KC], (layer) => ({ clip: K, fields: { "layers.0.videoUrl": layer } }))),
  about("three pictures of a List on Image Overlay's layer, beside a picture", [L, picture, node(RUN, "image-overlay")],
    [wire("U.image", `${RUN}.image`), wire("L.P", `${RUN}.overlay`)],
    each([A, B, C], (layer) => ({ image: U, fields: { "layers.0.imageUrl": layer } }))),
  about("three pictures of a List on Image Critic's Reference, beside a picture", [L, picture, node(RUN, "image-critic", { prompt: TYPED })],
    [wire("U.image", `${RUN}.image`), wire("L.P", `${RUN}.reference`)],
    each([A, B, C], (one) => ({ prompt: TYPED, image: U, images: [one] }))),
  about("three sounds of a List as the second song of a Song Mashup", [L, sound("first", address("first", "mp3")), node(RUN, "suno-mashup")],
    [wire("first.audio", `${RUN}.audio1`), wire("L.S", `${RUN}.audio2`)],
    each([SA, SB, SC], (song) => ({ sounds: [address("first", "mp3"), song] }))),
  about("two wires without a named input into a Song Mashup: one song each",
    [node("songs", "suno-generate", { generatedResults: [{ url: SA }, { url: SB }], generatedAudioUrl: SA }), sound("second", SC), node(RUN, "suno-mashup")],
    [wire("songs.audio", RUN, "all"), wire("second.audio", RUN)],
    [{ sounds: [SA, SC] }]),
  about("a List's picture on Motion Transfer's Image, with a picture on Assets wired after it", [L, picture, film, node(RUN, "motion-transfer")],
    [wire("K.video", `${RUN}.video`), wire("L.P", `${RUN}.image`), wire("U.image", `${RUN}.assets`)],
    each([A, B, C], (one) => ({ clip: K, image: one }))),
  about("an image and a sound of one List on Image to Video", [L, node(RUN, "image-to-video", { provider: "kling", prompt: TYPED })],
    [wire("L.P", `${RUN}.startFrame`), wire("L.S", `${RUN}.audio`)],
    [[A, SA], [B, SB], [C, SC]].map(([start, audio]) => ({ prompt: TYPED, startFrame: start, sound: audio }))),
  about("an older Image to Video whose sound comes from a List, beside a stored picture", [L, node(RUN, "image-to-video", { provider: "kling", prompt: TYPED, imageUrl: U })],
    [wire("L.S", `${RUN}.audio`)],
    each([SA, SB, SC], (audio) => ({ prompt: TYPED, startFrame: U, sound: audio }))),
  about("an older Image to Video with a stored picture", [node(RUN, "image-to-video", { provider: "kling", prompt: TYPED, imageUrl: U })], [], [{ prompt: TYPED, startFrame: U }]),
  // Merge Video & Audio: Video is the clip, whatever else is a sound track.
  about("three clips of a List on Merge Video & Audio, beside a sound", [L, sound("music", SA), node(RUN, "merge-video-audio")],
    [wire("L.V", `${RUN}.in`), wire("music.audio", `${RUN}.in`)],
    each([KA, KB, KC], (one) => ({ clip: one, sounds: [SA] }))),
]

// ---------------------------------------------------------------------------
// What a wire picks
// ---------------------------------------------------------------------------

const [ONE, THREE] = ["one owl", "three owls"]
/** What each way to set a wire hands a node that runs on it. */
const PICKS: ReadonlyArray<readonly [named: string, set: string | Record<string, unknown>, runs: readonly CaseSent[]]> = [
  ["Each", "each", [{ prompt: ONE }, { prompt: THREE }]],
  ["Item 2", item("2"), [{ prompt: typedWith(THREE) }]],
  ["Item 2, saved as a number", item(2), [{ prompt: typedWith(THREE) }]],
  ["Item 2, saved in the older form", "item:1", [{ prompt: typedWith(THREE) }]],
  ["the last Item", item("last"), [{ prompt: typedWith(THREE) }]],
  ["Item 2, with a range left on the wire", { ...range("1", "1"), ...item("2") }, [{ prompt: typedWith(THREE) }]],
  ["Selected", "last", [{ prompt: typedWith(THREE) }]],
  ["Bundle", "all", [{ prompt: typedWith(`${ONE}, ${THREE}`) }]],
  ["rows 2 to 3", range("2", "3"), [{ prompt: typedWith(THREE) }]],
  ["rows 1 and 3", chosen("1,3"), [{ prompt: ONE }, { prompt: THREE }]],
]

/** A pick that leaves one item, of every kind of source: one run with that item. */
const ONE_LEFT: ReadonlyArray<readonly [named: string, source: ListRunNode, pip: string | null, to: string, sent: CaseSent]> = [
  ["a List", words("source", "owl 1", "owl 2", "owl 3"), "W", "prompt", { prompt: typedWith("owl 2") }],
  ["an Extract Field", node("source", "extract-field", field("owl 1", "owl 2", "owl 3")), "text", "prompt", { prompt: typedWith("owl 2") }],
  ["a batch of images", node("source", "generate-image", batch(A, B, C)), "image", "startFrame", { prompt: TYPED, startFrame: B }],
  ["the layers of a picture", node("source", "split-into-layers", { maxLayers: 3, ...layers(A, B, C) }), "layers", "startFrame", { prompt: TYPED, startFrame: B }],
  ["Generate Text's items", node("source", "llm-chat", { generatedText: "owl 1\n===NEXT===\nowl 2\n===NEXT===\nowl 3" }), "items", "prompt", { prompt: typedWith("owl 2") }],
  ["a Split Text", node("source", "split-text", listed("split-text", "owl 1", "owl 2", "owl 3")), "text", "prompt", { prompt: typedWith("owl 2") }],
  ["a Filter", node("source", "filter-list", listed("filter-list", "owl 1", "owl 2", "owl 3")), "out", "prompt", { prompt: typedWith("owl 2") }],
  ["a Selector", node("source", "selector", listed("selector", "owl 1", "owl 2", "owl 3")), "picked", "prompt", { prompt: typedWith("owl 2") }],
]

const WHAT_A_WIRE_PICKS: readonly ListRunCase[] = [
  ...PICKS.map(([named, set, runs]) => about(`the words of a List, its second cell blank, on Prompt: ${named}`, [L, video()], [wire("L.W", `${RUN}.prompt`, set)], runs)),
  about("three pictures of a List on Image References, as a Bundle", [L, video({ provider: "seedance-2" })], [wire("L.P", `${RUN}.imageReferences`, "all")], [{ prompt: TYPED, images: [A, B, C] }]),
  about("three pictures of a List on Start Frame, as a Bundle", [L, video()], [wire("L.P", `${RUN}.startFrame`, "all")], [{ prompt: TYPED, startFrame: A }]),
  about("a picture of a List picked twice", [L, video()], [wire("L.P", `${RUN}.startFrame`, chosen("1,1"))], each([A, A], (one) => ({ prompt: TYPED, startFrame: one }))),
  ...ONE_LEFT.map(([named, source, pip, to, sent]) => about(`a range that leaves the second item of ${named}`, [source, video()],
    [wire(pip ? `source.${pip}` : "source", `${RUN}.${to}`, range("2", "2"))], [sent])),
  about("a field two of three records lack, on Start Frame, picked by the two", [node("photos", "extract-field", field("", A, "")), video()],
    [wire("photos.text", `${RUN}.startFrame`, chosen("1,3"))], [{ prompt: TYPED }]),
  ...([
    ["as a Bundle of rows 2 to 3", range("2", "3", "all"), [{ prompt: typedWith("owl c, owl d") }]],
    ["on Each, rows 2 to 3", range("2", "3"), [{ prompt: typedWith("owl c") }]],
    ["on Each, row 2, where it has none", range("2", "2"), [{ prompt: TYPED }]],
  ] as const).map(([named, set, runs]) => about(`a field of four records, the second without it: ${named}`,
    [node("names", "extract-field", field("owl a", "", "owl c", "owl d")), video()], [wire("names.text", `${RUN}.prompt`, set)], runs)),
  about("the words of a List on Generate Script's Style Guide", [L, node(RUN, "generate-script", { prompt: TYPED, fieldMappings: { styleGuide: { sourceNodeId: "L", sourceHandle: "W" } } })],
    [wire("L.W", `${RUN}.field-styleGuide`)], each([ONE, THREE], (guide) => ({ prompt: TYPED, fields: { styleGuide: guide } }))),
  about("the words of a List on Start Frame", [L, video()], [wire("L.W", `${RUN}.startFrame`)], each([ONE, THREE], (says) => ({ prompt: says }))),
  about("a List of four words beside a List of two", [words("four", "owl 1", "owl 2", "owl 3", "owl 4"), pictures("two", A, B), video()],
    [wire("four.W", `${RUN}.prompt`), wire("two.P", `${RUN}.startFrame`)],
    [["owl 1", A], ["owl 2", B], ["owl 3", A], ["owl 4", B]].map(([prompt, startFrame]) => ({ prompt, startFrame }))),
  about("two words of a List, beside its column of one picture that stands in a third row", [table("L", { W: ["text", ["one owl", "two owls", ""]], P: ["image-url", ["", "", C]] }), video()],
    [wire("L.W", `${RUN}.prompt`), wire("L.P", `${RUN}.startFrame`)],
    [{ prompt: "one owl" }, { prompt: "two owls" }]),
  about("a Repeat of two, with a List of two words", [words("L", "one owl", "two owls"), image({ repeatCount: 2 })], [wire("L.W", `${RUN}.prompt`)],
    each(["one owl", "one owl", "two owls", "two owls"], (says) => ({ prompt: says }))),
  about("two models, with a List of two words", [words("L", "one owl", "two owls"), image({ providers: ["nano-banana", "nano-banana-pro"] })], [wire("L.W", `${RUN}.prompt`)],
    each(["one owl", "two owls"], (says) => ({ prompt: says }))),
  about("a List with a row without a picture, on a node that needs one", [table("L", { P: ["image-url", [A, "", C]], W: ["text", ["one owl", "two owls", "three owls"]] }), modify()],
    [wire("L.P", `${RUN}.image`), wire("L.W", `${RUN}.prompt`)],
    [{ prompt: "one owl", image: A }, {}, { prompt: "three owls", image: C }], [1]),
  about("a batch of images, the second of which failed, beside three words", [node("made", "generate-image", batch(A, "", C)), words("L", "one owl", "two owls", "three owls"), video()],
    [wire("made.image", `${RUN}.startFrame`, "each"), wire("L.W", `${RUN}.prompt`)],
    [{ prompt: "one owl", startFrame: A }, { prompt: "two owls" }, { prompt: "three owls", startFrame: C }]),
  about("a field the second of three records lacks, on Start Frame, beside three words", [node("photos", "extract-field", field(A, "", C)), words("L", "one owl", "two owls", "three owls"), video()],
    [wire("photos.text", `${RUN}.startFrame`, "each"), wire("L.W", `${RUN}.prompt`)],
    [{ prompt: "one owl", startFrame: A }, { prompt: "two owls" }, { prompt: "three owls", startFrame: C }]),
  about("a List of 1,500 rows whose only blank is row 1,200, beside a picture per row",
    [table("L", { W: ["text", Array.from({ length: 1500 }, (_, row) => `owl ${row + 1}`)], P: ["image-url", Array.from({ length: 1500 }, (_, row) => (row === 1199 ? "" : A))] }), video()],
    [wire("L.W", `${RUN}.prompt`), wire("L.P", `${RUN}.startFrame`)],
    Array.from({ length: 1500 }, (_, row) => ({ prompt: `owl ${row + 1}`, ...(row !== 1199 && { startFrame: A }) }))),
  ...["filter-list", "sort-list", "split-text"].map((type) => about(`a node of type ${type} on Selected`, [node("source", type, listed(type, "owl 1", "owl 2")), video()],
    [wire(type === "split-text" ? "source.text" : "source.out", `${RUN}.prompt`, "last")], [{ prompt: typedWith("owl 1") }])),
]

// ---------------------------------------------------------------------------
// Steps that take a whole list
// ---------------------------------------------------------------------------

/** What one source hands on: its rows, a blank one kept, and the one it shows. */
interface Handing {
  readonly from: string
  readonly nodes: readonly ListRunNode[]
  readonly rows: readonly string[]
  readonly shows: string
  /** Unset, its wire carries all its rows to a Split Text too; the others hand it what they show. */
  readonly isList?: true
}
const OWLS = ["one owl", "two owls"] as const
const HANDING: Readonly<Record<string, Handing>> = {
  "a List": { from: "from.W", nodes: [table("from", { W: ["text", ["one owl", "", "three owls"]] })], rows: ["one owl", "", "three owls"], shows: "three owls", isList: true },
  "a batch of images": { from: "from.image", nodes: [node("from", "generate-image", batch(A, "", C))], rows: [A, "", C], shows: A },
  "images of three runs": { from: "from.image", nodes: [node("from", "generate-image", { generatedImageUrl: A, generatedResults: [{ url: A }, { url: B }, { url: C }] })], rows: [A, B, C], shows: A },
  "Generate Text's items": { from: "from.items", nodes: [node("from", "llm-chat", { generatedText: OWLS.join("\n===NEXT===\n") })], rows: OWLS, shows: OWLS[1], isList: true },
  "a Split Text": { from: "from.text", nodes: [node("from", "split-text", listed("split-text", ...OWLS))], rows: OWLS, shows: OWLS[0], isList: true },
  "a Filter": { from: "from.out", nodes: [node("from", "filter-list", listed("filter-list", ...OWLS))], rows: OWLS, shows: OWLS[0], isList: true },
  "a Selector": { from: "from.picked", nodes: [node("from", "selector", listed("selector", ...OWLS))], rows: OWLS, shows: OWLS[0], isList: true },
  "an Extract Field": { from: "from.text", nodes: [node("from", "extract-field", field("one owl", "", "three owls"))], rows: ["one owl", "", "three owls"], shows: "one owl\nthree owls" },
  "scraped records": { from: "from.json", nodes: [node("from", "web-scrape", { generatedJson: [{ name: "owl" }, { name: "fox" }] })], rows: ['{"name":"owl"}', '{"name":"fox"}'], shows: '[{"name":"owl"},{"name":"fox"}]' },
}
/** What a wire names of those rows. */
const NAMED: ReadonlyArray<readonly [named: string, data: Record<string, unknown> | undefined, of: (from: Handing) => readonly string[]]> = [
  ["nothing set", undefined, ({ rows }) => rows],
  ["on Each", { outputMode: "each" }, ({ rows }) => rows],
  ["as a Bundle", { outputMode: "all" }, ({ rows }) => rows],
  ["on Selected", { outputMode: "last" }, ({ shows }) => [shows]],
  ["on Item 2", { outputMode: "item", itemIndex: "2" }, ({ rows }) => [rows.filter(Boolean)[1]!]],
  ["with a range of rows 2 to 3", { outputMode: "each", selectorMode: "range", rangeFrom: "2", rangeTo: "3" }, ({ rows }) => rows.slice(1, 3)],
  ["with rows 1 and 3", { outputMode: "each", selectorMode: "list", listExpression: "1,3" }, ({ rows }) => rows.filter((_, row) => row !== 1)],
]
/** Every source into the three text steps, by every way to set the wire: one run with the rows it names. */
const TEXT_STEPS_GATHER: readonly ListRunCase[] = Object.entries(HANDING).flatMap(([source, of]) => NAMED.flatMap(([named, data, rowsOf]) =>
  (["combine-text", "split-text", "extract-field"] as const)
    // One text that is no JSON is nothing Extract Field reads, and a records' array is one that Split Text takes apart at its commas.
    .filter((type) => !(named === "on Selected" && (type === "extract-field" || (type === "split-text" && source === "scraped records"))) && !(named === "nothing set" && type === "split-text" && !of.isList))
    .map((type) => {
      // A row number past a list's end is the nearest one there is.
      const rows = (named === "with rows 1 and 3" && of.rows.length < 3 ? of.rows : rowsOf(of)).filter(Boolean)
      return about(`${source} into a node of type ${type}, ${named}: one run`, [...of.nodes, node(RUN, type, type === "extract-field" ? { field: "", outputType: "list" } : { separator: "comma" })],
        [{ ...wire(of.from, `${RUN}.${type === "extract-field" ? "in" : "text"}`), ...(data && { data }) }], [{ list: type === "combine-text" ? [rows.join(", ")] : rows }])
    })))

const LIST_STEPS = ["filter-list", "sort-list", "merge-lists", "deduplicate"] as const
/** The List of the cases about them: words, behind a first column of pictures. */
const behind = table("L", { P: ["image-url", [A, B, C]], W: ["text", [ONE, "", THREE]] })
const gathering = (name: string, type: string, data: Record<string, unknown>, set: string | Record<string, unknown> | undefined, list: readonly string[], source: ListRunNode = behind, pip = "W"): ListRunCase =>
  about(name, [source, node(RUN, type, data)], [wire(`${source.id}.${pip}`, `${RUN}.${type === "combine-text" || type === "split-text" ? "text" : "in"}`, set)], [{ list }])

const STEPS_THAT_GATHER: readonly ListRunCase[] = [
  ...LIST_STEPS.flatMap((type) => [undefined, item("2"), "last", range("1", "1")].map((set, index) =>
    gathering(`the words of a List into a node of type ${type}, ${["nothing set", "on Item 2", "on Selected", "with a range of row 1"][index]}`, type, {}, set, [ONE, THREE]))),
  gathering("the words of a List into Combine Text", "combine-text", { separator: "comma" }, undefined, [`${ONE}, ${THREE}`]),
  gathering("the words of a List into Combine Text, on Item 2", "combine-text", {}, item("2"), [THREE]),
  gathering("the words of a List into Split Text", "split-text", { separator: "comma" }, undefined, [ONE, THREE]),
  gathering("words with a comma in them into Split Text", "split-text", { separator: "comma" }, undefined, ["a owl", "b owl", "c owl"], words("L", "a owl,b owl", "c owl")),
  about("two Texts into Split Text: joined, then split", [text("t1", "a owl,b o"), text("t2", "wl,c owl"), node(RUN, "split-text", { separator: "comma" })],
    [wire("t1.prompt", `${RUN}.text`), wire("t2.prompt", `${RUN}.text`)], [{ list: ["a owl", "b owl", "c owl"] }]),
  gathering("the words of a List into Split Text, on Item 2", "split-text", { separator: "comma" }, item("2"), [THREE]),
  gathering("the words of a List into Extract Field", "extract-field", { field: "", outputType: "list" }, undefined, [ONE, THREE]),
  gathering("the words of a List into Extract Field, on Item 2", "extract-field", { field: "", outputType: "list" }, item("2"), [THREE]),
  about("the texts of a Group into Combine Text", (() => { const group = holding("group", (p) => text("t1", "owl 1", p), (p) => text("t2", "owl 2", p)); return [...group.nodes, node(RUN, "combine-text", { separator: "comma" })] })(),
    [wire("all.out-text", `${RUN}.text`, "all")], [{ list: ["owl 1, owl 2"] }]),
  ...([["nothing set", undefined, ["owl 1"]], ["as a Bundle", "all", ["owl 1", "owl 2"]]] as const).map(([named, set, list]) =>
    about(`the texts of a Group into Split Text, ${named}`, (() => { const group = holding("group", (p) => text("t1", "owl 1", p), (p) => text("t2", "owl 2", p)); return [...group.nodes, node(RUN, "split-text", { separator: "comma" })] })(),
      [wire("all.out-text", `${RUN}.text`, set)], [{ list: [...list] }])),
]

// ---------------------------------------------------------------------------
// Pictures of Modify Image and their order
// ---------------------------------------------------------------------------

const withRow = (first: string, second: string, data: Record<string, unknown> = {}) => ({
  nodes: [L, picture, modify(data)],
  edges: [wire(first, `${RUN}.image`), wire(second, `${RUN}.image`)],
})
const MODIFY_IMAGE: readonly ListRunCase[] = [
  about("two pictures on Modify Image's Image: the first is edited", [upload("first", A), upload("second", B), modify()],
    [wire("first.image", `${RUN}.image`), wire("second.image", `${RUN}.image`)], [{ prompt: TYPED, image: A, images: [B] }]),
  ...[["L.P", "U.image"], ["U.image", "L.P"]].map(([first, second]) => {
    const { nodes, edges } = withRow(first!, second!)
    return about(`three pictures of a List beside one of an upload on Modify Image's Image, ${first === "L.P" ? "the List" : "the upload"} wired first`, nodes, edges,
      each([A, B, C], (own) => ({ prompt: TYPED, image: own, images: [U] })))
  }),
  ...(() => {
    const both = withRow("L.P", "U.image", { connectedMediaOrder: ["U", "L"] })
    const one = withRow("L.P", "U.image", { connectedMediaOrder: ["U"] })
    return [
      about("the same, in an order set by hand with the upload first", both.nodes, both.edges, each([A, B, C], (own) => ({ prompt: TYPED, image: U, images: [own] }))),
      about("the same, in an order set by hand that names the upload alone", one.nodes, one.edges, each([A, B, C], (own) => ({ prompt: TYPED, image: own, images: [U] }))),
    ]
  })(),
  about("a picture stored in Modify Image, beside a reference", [picture, modify({ imageUrl: A })], [wire("U.image", `${RUN}.references`)], [{ prompt: TYPED, image: A, images: [U] }]),
  about("three pictures of a List on Modify Image's References, beside a picture", [L, picture, modify()], [wire("L.P", `${RUN}.references`), wire("U.image", `${RUN}.image`)],
    each([A, B, C], (own) => ({ prompt: TYPED, image: U, images: [own] }))),
  about("the panels of a sheet, then a picture, on Modify Image", [node("sheet", "reference-sheet", { panelUrls: [A, B], generatedImageUrl: C, generatedResults: [{ url: C }] }), picture, modify()],
    [wire("sheet.panels", `${RUN}.image`), wire("U.image", `${RUN}.image`)], [{ prompt: TYPED, image: A, images: [B, U] }]),
  about("a picture on Modify Image's Assets, beside the one it edits", [upload("first", A), picture, modify()], [wire("U.image", `${RUN}.assets`), wire("first.image", `${RUN}.image`)],
    [{ prompt: TYPED, image: A, images: [U] }]),
]

// ---------------------------------------------------------------------------
// Texts, scripts, links
// ---------------------------------------------------------------------------

const linked = table("L", { W: ["text", [A, B]] })
const script = node("script", "generate-script", scenes("owl 1", "", "owl 3"))
const TEXTS_AND_LINKS: readonly ListRunCase[] = [
  about("a Text that names the List wired into it", [behind, text("says", "a {L} photo"), video()], [wire("L.W", "says.in"), wire("says.prompt", `${RUN}.prompt`)],
    each([ONE, THREE], (says) => ({ prompt: `a ${says} photo` }))),
  about("a Text that names the List wired into it, in other capitals", [behind, text("says", "a {l} photo"), video()], [wire("L.W", "says.in"), wire("says.prompt", `${RUN}.prompt`)],
    each([ONE, THREE], (says) => ({ prompt: `a ${says} photo` }))),
  about("a Text that names two Lists of two and of four words", [words("two", "red", "blue"), words("four", "owl", "fox", "elk", "bat"), text("says", "a {two} {four}"), video()],
    [wire("two.W", "says.in"), wire("four.W", "says.in"), wire("says.prompt", `${RUN}.prompt`)],
    each(["a red owl", "a blue fox", "a red elk", "a blue bat"], (says) => ({ prompt: says }))),
  about("a script's Images on Start Frame: each its scene's picture and words", [node("script", "generate-script", scenes("owl 1", "owl 2")), video()], [wire("script.images", `${RUN}.startFrame`)],
    [{ prompt: "owl 1", startFrame: address("scene-1") }, { prompt: "owl 2", startFrame: address("scene-2") }]),
  about("a script's Images on Start Frame, on Item 2", [node("script", "generate-script", scenes("owl 1", "owl 2")), video()], [wire("script.images", `${RUN}.startFrame`, item("2"))],
    [{ prompt: "owl 2", startFrame: address("scene-2") }]),
  about("a script's Images on Prompt, a scene of it without words", [script, video()], [wire("script.images", `${RUN}.prompt`)],
    [1, 3].map((scene) => ({ prompt: `owl ${scene}`, images: [address(`scene-${scene}`)] }))),
  about("a script's Images into a List's column, and that column on Prompt", [node("script", "generate-script", scenes("owl 1", "owl 2")), words("L"), video()],
    [wire("script.images", "L.W_in"), wire("L.W", `${RUN}.prompt`)], each(["owl 1", "owl 2"], (says) => ({ prompt: says }))),
  about("a Text that names the script whose Images are wired into it", [node("script", "generate-script", scenes("owl 1", "owl 2")), text("says", "a {script} photo"), video()],
    [wire("script.images", "says.in"), wire("says.prompt", `${RUN}.prompt`)], each(["owl 1", "owl 2"], (says) => ({ prompt: `a ${says} photo` }))),
  ...[["web-scrape", "query"], ["site-capture", "url"]].map(([type, named]) => about(`addresses of pages in a column of words into a node of type ${type}`, [words("L", "https://pages.example.com/owl", "https://pages.example.com/elk"), node(RUN, type!)],
    [wire("L.W", `${RUN}.in`)], each(["https://pages.example.com/owl", "https://pages.example.com/elk"], (says) => ({ fields: { [named!]: says } })))),
  about("links of pictures in a column of words on the Prompt of Generate Video", [linked, video()], [wire("L.W", `${RUN}.prompt`)], each([A, B], (one) => ({ prompt: typedWith(one), startFrame: one }))),
  // A clip on Prompt is no part of what a video is made from: its address stays words.
  about("words, and links of a picture, a clip and a sound, in one column on the Prompt of Generate Video", [words("L", ONE, A, KA, SA), video({ provider: "seedance-2" })], [wire("L.W", `${RUN}.prompt`)],
    [{ prompt: ONE }, { prompt: typedWith(A), startFrame: A }, { prompt: typedWith(KA) }, { prompt: typedWith(SA), sound: SA }]),
  about("links of clips without an ending in a column of words on Trim Video", [words("L", "https://cdn.example.com/files/1", "https://cdn.example.com/files/2"), node(RUN, "trim-video", { startTime: 0, endTime: 2 })],
    [wire("L.W", `${RUN}.in`)], each([1, 2], (one) => ({ clip: `https://cdn.example.com/files/${one}` }))),
  about("three pictures of a List on Prompt, with nothing of the wires written into it", [pictures("L", A, B, C), video({ injectPrompt: false })], [wire("L.P", `${RUN}.prompt`)],
    each([A, B, C], (one) => ({ prompt: TYPED, startFrame: one }))),
]

// ---------------------------------------------------------------------------
// Containers, Teleports, Scenes and other outputs with pips of their own
// ---------------------------------------------------------------------------

const sceneData = { composite_video: { url: KA }, last_frame: { url: A }, scene_audio_track: { url: SA } }
const OWN_PIPS: readonly ListRunCase[] = [
  about("a Scene's last frame on Start Frame", [node("scene", "scene", sceneData), video()], [wire("scene.last_frame", `${RUN}.startFrame`)], [{ prompt: TYPED, startFrame: A }]),
  about("a Scene's clip into Trim Video", [node("scene", "scene", sceneData), node(RUN, "trim-video", { startTime: 0, endTime: 2 })], [wire("scene.video", `${RUN}.in`)], [{ clip: KA }]),
  about("a Scene's sound on Speech to Video, beside a picture", [node("scene", "scene", sceneData), picture, node(RUN, "speech-to-video", { prompt: TYPED })],
    [wire("U.image", `${RUN}.image`), wire("scene.audio_track", `${RUN}.audio`)], [{ prompt: TYPED, image: U, sound: SA }]),
  ...[true, false].flatMap((isFrozen) => {
    const through = isFrozen ? "a frozen pair of Teleports" : "a pair of Teleports"
    const plain = pair("U.image", isFrozen)
    const group = holding("group", (p) => upload("m1", A, p))
    const grouped = pair("all.out-image", isFrozen)
    const sheet = pair("sheet.sheet", isFrozen)
    const scene = pair("scene.last_frame", isFrozen)
    return [
      about(`a picture through ${through}`, [picture, ...plain.nodes, video()], [...plain.edges, wire(plain.out, `${RUN}.startFrame`)], [{ prompt: TYPED, startFrame: U }]),
      about(`a Group's picture through ${through}`, [...group.nodes, ...grouped.nodes, video()], [...grouped.edges, wire(grouped.out, `${RUN}.startFrame`)], [{ prompt: TYPED, startFrame: A }]),
      about(`a sheet through ${through}`, [node("sheet", "reference-sheet", { panelUrls: [A, B], generatedImageUrl: C, generatedResults: [{ url: C }] }), ...sheet.nodes, video()],
        [...sheet.edges, wire(sheet.out, `${RUN}.startFrame`)], [{ prompt: TYPED, startFrame: C }]),
      about(`a Scene's last frame through ${through}`, [node("scene", "scene", sceneData), ...scene.nodes, video()], [...scene.edges, wire(scene.out, `${RUN}.startFrame`)], [{ prompt: TYPED, startFrame: A }]),
    ]
  }),
  ...["prompt", "assets"].map((input) => about(`a mask on the ${input} input of Generate Video`, [node("mask", "generate-mask", mask), video()], [wire("mask.mask", `${RUN}.${input}`)], [{ prompt: TYPED }])),
  about("a List into another List's column, on Item 2", [words("from", ONE, THREE), words("L"), video()], [wire("from.W", "L.W_in", item("2")), wire("L.W", `${RUN}.prompt`)], [{ prompt: typedWith(THREE) }]),
  about("a List into another List's column, on Selected", [words("from", ONE, THREE), words("L"), video()], [wire("from.W", "L.W_in", "last"), wire("L.W", `${RUN}.prompt`)], [{ prompt: typedWith(THREE) }]),
  about("a Group of two pictures into a List's column", (() => { const group = holding("group", (p) => upload("m1", A, p), (p) => upload("m2", B, p)); return [...group.nodes, pictures("L"), video()] })(),
    [wire("all.out-image", "L.P_in"), wire("L.P", `${RUN}.startFrame`)], each([A, B], (one) => ({ prompt: TYPED, startFrame: one }))),
  ...ofBoth((kind, named) => {
    const texts = holding(kind, (p) => text("t1", "owl 1", p), (p) => text("t2", "owl 2", p))
    const shots = holding(kind, (p) => upload("m1", A, p), (p) => upload("m2", B, p))
    const clips = holding(kind, (p) => clip("m1", KA, p), (p) => clip("m2", KB, p))
    const sounds = holding(kind, (p) => sound("m1", SA, p), (p) => sound("m2", SB, p))
    const fast = video({ provider: "seedance-2" })
    return [
      about(`${named} of two texts on Prompt`, [...texts.nodes, video()], [...texts.edges, wire("all.out-text", `${RUN}.prompt`)], [{ prompt: typedWith("owl 1") }]),
      about(`${named} of two texts on Prompt, as a Bundle`, [...texts.nodes, video()], [...texts.edges, wire("all.out-text", `${RUN}.prompt`, "all")], [{ prompt: typedWith("owl 1, owl 2") }]),
      about(`${named} of two texts on Prompt, on Each`, [...texts.nodes, video()], [...texts.edges, wire("all.out-text", `${RUN}.prompt`, "each")], [{ prompt: "owl 1" }, { prompt: "owl 2" }]),
      about(`${named} of two pictures on Generate Video's Image References`, [...shots.nodes, fast], [...shots.edges, wire("all.out-image", `${RUN}.imageReferences`)], [{ prompt: TYPED, images: [A, B] }]),
      about(`${named} of two clips on Generate Video's Video References`, [...clips.nodes, fast], [...clips.edges, wire("all.out-video", `${RUN}.videoReferences`)], [{ prompt: TYPED, clips: [KA, KB] }]),
      about(`${named} of two sounds on Generate Video's Audio References, beside a picture`, [...sounds.nodes, picture, fast],
        [...sounds.edges, wire("all.out-audio", `${RUN}.audioReferences`), wire("U.image", `${RUN}.imageReferences`)], [{ prompt: TYPED, images: [U], sounds: [SA, SB] }]),
      about(`${named} of two pictures on Generate Image's References`, [...shots.nodes, image()], [...shots.edges, wire("all.out-image", `${RUN}.references`)], [{ prompt: TYPED, images: [A] }]),
      about(`${named} of two pictures on Generate Image's References, as a Bundle`, [...shots.nodes, image()], [...shots.edges, wire("all.out-image", `${RUN}.references`, "all")], [{ prompt: TYPED, images: [A, B] }]),
      about(`${named} of a picture on End Frame, beside a start frame`, [...shots.nodes, picture, video()], [...shots.edges, wire("U.image", `${RUN}.startFrame`), wire("all.out-image", `${RUN}.endFrame`)],
        [{ prompt: TYPED, startFrame: U, endFrame: A }]),
      about(`${named} of a picture on End Frame alone, on a model that can end on it`, [...shots.nodes, fast], [...shots.edges, wire("all.out-image", `${RUN}.endFrame`)], [{ prompt: TYPED, endFrame: A }]),
      about(`${named} of a picture on End Frame alone, on a model that starts from it`, [...shots.nodes, video()], [...shots.edges, wire("all.out-image", `${RUN}.endFrame`)], [{ prompt: TYPED, startFrame: A }]),
    ]
  }).flat(),
  about("a picture on End Frame alone, on a model that can end on it", [picture, video({ provider: "seedance-2" })], [wire("U.image", `${RUN}.endFrame`)], [{ prompt: TYPED, endFrame: U }]),
  about("a picture on End Frame alone, on a model that starts from it", [picture, video()], [wire("U.image", `${RUN}.endFrame`)], [{ prompt: TYPED, startFrame: U }]),
  ...([
    ["Item 2", item("2")],
    ["Selected", "last"],
  ] as const).map(([named, set]) => about(`a part of Split into Chunks into Trim Video, on ${named}`, [node("chunks", "split-media", parts(KA, KB)), node(RUN, "trim-video", { startTime: 0, endTime: 2 })],
    [wire("chunks.video", `${RUN}.in`, set)], [{ clip: named === "Item 2" ? KB : KA }])),
  about("a Text beside a typed prompt on Generate Video Pro", [text("says", "an owl"), node(RUN, "generate-video-pro", { prompt: TYPED })], [wire("says.prompt", `${RUN}.prompt`)], [{ prompt: typedWith("an owl") }]),
]

// ---------------------------------------------------------------------------
// Mapped fields
// ---------------------------------------------------------------------------

const lengths = table("L", { W: ["text", ["one owl", "two owls", "three owls"]], D: ["text", ["5", "10", "15"]] })
const mapped = (sourceNodeId: string, sourceHandle?: string): Record<string, unknown> => ({ fieldMappings: { duration: { sourceNodeId, ...(sourceHandle && { sourceHandle }) } } })
const MAPPED_FIELDS: readonly ListRunCase[] = [
  about("a List of three prompts and their lengths, the lengths mapped to Duration", [lengths, video({ provider: "seedance-2", duration: 5, ...mapped("L", "D") })], [wire("L.W", `${RUN}.prompt`)],
    [["one owl", 5], ["two owls", 10], ["three owls", 15]].map(([prompt, duration]) => ({ prompt: String(prompt), fields: { duration } }))),
  ...[true, false].map((isFrozen) => {
    const through = pair("long.duration", isFrozen)
    return about(`a Duration mapped through ${isFrozen ? "a frozen pair" : "a pair"} of Teleports`, [node("long", "duration", { seconds: 10 }), ...through.nodes, video({ provider: "seedance-2", duration: 5, ...mapped("receive", "out") })],
      [...through.edges, wire(through.out, `${RUN}.settings`)], [{ prompt: TYPED, fields: { duration: 10 } }])
  }),
]

// ---------------------------------------------------------------------------
// Inputs that keep their value in a place of their own
// ---------------------------------------------------------------------------

const portNode = node(RUN, "component", {
  appSlug: "an-app", exposedSettings: {},
  componentMetadata: { inputs: [{ id: "port", nodeId: "port", fieldKey: "url", type: "video", label: "Clip" }], outputs: [], exposedSettings: [] },
})
const PLACES: ReadonlyArray<readonly [named: string, nodes: readonly ListRunNode[], edges: readonly ListRunWire[], input: string, sent: (value: string) => CaseSent]> = [
  ["Video Overlay's layer", [film, node(RUN, "video-overlay")], [wire("K.video", `${RUN}.video`)], "overlay", (value) => ({ clip: K, fields: { "layers.0.videoUrl": value } })],
  ["Replace Audio's clip", [sound("music", SA), node(RUN, "replace-audio")], [wire("music.audio", `${RUN}.music`)], "in", (value) => ({ clip: value, fields: { musicUrl: SA } })],
  ["a component's port", [portNode], [], "in_port", (value) => ({ fields: { "inputOverrides.port.url": value } })],
]
const OWN_PLACES: readonly ListRunCase[] = PLACES.flatMap(([named, nodes, edges, input, sent]) => [
  about(`three clips of a List on ${named}, as a Bundle: the first`, [L, ...nodes], [...edges, wire("L.V", `${RUN}.${input}`, "all")], [sent(KA)]),
  about(`three clips of a List on ${named}, with an upload wired there after it`, [L, clip("later", address("later", "mp4")), ...nodes], [...edges, wire("L.V", `${RUN}.${input}`), wire("later.video", `${RUN}.${input}`)],
    each([KA, KB, KC], sent)),
])

// ---------------------------------------------------------------------------
// Lists behind lists, links on other inputs, more than a model takes
// ---------------------------------------------------------------------------

const TEN = Array.from({ length: 10 }, (_, place) => address(`p${place + 1}`))
const NAMES = Array.from({ length: 20 }, (_, place) => `L${place}`)
const pictured = (isBare: readonly boolean[]): ListRunNode => node("script", "generate-script", {
  generatedScript: { scenes: isBare.map((bare, index) => ({ imagePrompt: `owl ${index + 1}`, ...(!bare && { generatedImages: [{ url: address(`scene-${index + 1}`) }] }) })) },
})
const CUT_WORDS = { language: "en", words: [{ text: "hello", start: 0, end: 1 }], segments: [{ text: "hello", start: 0, end: 1 }] }
const FURTHER: readonly ListRunCase[] = [
  about("a script's Images on Start Frame, a scene of it without a picture", [pictured([false, true, false]), video()], [wire("script.images", `${RUN}.startFrame`)],
    [{ prompt: "owl 1", startFrame: address("scene-1") }, { prompt: "owl 2" }, { prompt: "owl 3", startFrame: address("scene-3") }]),
  about("a script's Images on Image References, a scene of it without words", [script, video({ provider: "seedance-2" })], [wire("script.images", `${RUN}.imageReferences`)],
    [1, 3].map((scene) => ({ prompt: `owl ${scene}`, images: [address(`scene-${scene}`)] }))),
  about("one picture of a List on Prompt, with nothing of the wires written into it", [pictures("L", A), video({ injectPrompt: false })], [wire("L.P", `${RUN}.prompt`)], [{ prompt: TYPED }]),
  about("links of pictures in a column of words on the Prompt of Generate Image", [linked, image()], [wire("L.W", `${RUN}.prompt`)], each([A, B], (one) => ({ prompt: typedWith(one), images: [one] }))),
  about("links of pictures in a column of words on Generate Mask's Image", [linked, node(RUN, "generate-mask", { prompt: TYPED })], [wire("L.W", `${RUN}.image`)], each([A, B], (one) => ({ prompt: TYPED, image: one }))),
  about("links of clips in a column of words on Video Mask's Video", [words("L", KA, KB), node(RUN, "video-mask", { prompt: TYPED })], [wire("L.W", `${RUN}.video`)], each([KA, KB], (one) => ({ prompt: TYPED, clip: one }))),
  about("links of clips in a column of words on Add Captions", [words("L", KA, KB), node(RUN, "add-captions", { mode: "manual", text: TYPED })], [wire("L.W", `${RUN}.in`)], each([KA, KB], (one) => ({ clip: one }))),
  about("twenty Lists filled one from another", [...NAMES.map((id, place) => (place === 0 ? words(id, "one owl", "two owls") : words(id))), video()],
    [...NAMES.slice(1).map((id, place) => wire(`${NAMES[place]}.W`, `${id}.W_in`)), wire(`${NAMES.at(-1)}.W`, `${RUN}.prompt`)], each(["one owl", "two owls"], (says) => ({ prompt: says }))),
  about("a Group of two pictures into a List's column, on Selected", (() => { const group = holding("group", (p) => upload("m1", A, p), (p) => upload("m2", B, p)); return [...group.nodes, pictures("L"), video()] })(),
    [wire("all.out-image", "L.P_in", "last"), wire("L.P", `${RUN}.startFrame`)], [{ prompt: TYPED, startFrame: A }]),
  about("a clip of a List picked for a component's port, on Item 2", [L, portNode], [wire("L.V", `${RUN}.in_port`, item("2"))], [{ fields: { "inputOverrides.port.url": KB } }]),
  about("a script's Images on Start Frame, beside a List of words on Prompt", [node("script", "generate-script", scenes("a harbour", "a hill")), words("L", "one owl", "two owls"), video()],
    [wire("script.images", `${RUN}.startFrame`), wire("L.W", `${RUN}.prompt`)],
    ["one owl", "two owls"].map((says, scene) => ({ prompt: says, startFrame: address(`scene-${scene + 1}`) }))),
  about("a script's Images on Start Frame, beside a Text on Prompt", [node("script", "generate-script", scenes("a harbour", "a hill")), text("T", "a red owl"), video()],
    [wire("script.images", `${RUN}.startFrame`), wire("T.text", `${RUN}.prompt`)],
    [1, 2].map((scene) => ({ prompt: typedWith("a red owl"), startFrame: address(`scene-${scene}`) }))),
  about("the transcript of a render that ran once per row, on Each into Add Captions, beside a clip", [node("cut", "apply-edl", { ...batch(KA, KB), generatedVideoUrl: KA, generatedJson: CUT_WORDS }), clip("K", K), node(RUN, "add-captions", { mode: "auto" })],
    [wire("K.video", `${RUN}.in`), wire("cut.json", `${RUN}.transcript`, "each")], [{ clip: K, fields: { transcript: JSON.stringify(CUT_WORDS) } }]),
  ...RENDER_NODE_TYPE_IDS.map((type) => about(`two clips cut by a node of type ${type}, its json without a value, on Each into Add Captions`, [node("cut", type, { ...batch(KA, KB), generatedVideoUrl: KA }), clip("K", K), node(RUN, "add-captions", { mode: "auto" })],
    [wire("K.video", `${RUN}.in`), wire("cut.json", `${RUN}.transcript`, "each")], [{ clip: K }])),
  about("ten pictures of a List on the References of a model that takes four", [pictures("L", ...TEN), image({ provider: "flux-2-pro" })], [wire("L.P", `${RUN}.references`, "all")], [{ prompt: TYPED, images: TEN.slice(0, 4) }]),
]

// ---------------------------------------------------------------------------
// Posts, pages and takes
// ---------------------------------------------------------------------------

const postWithClip = (name: string, clipOf: string) => ({
  id: `tiktok:${name}`, platform: "tiktok", url: `https://pages.example.com/${name}`, text: `owl ${name}`, author: { handle: name, name }, metrics: {},
  media: { kind: "video", videoUrl: clipOf }, hashtags: [], extra: {},
})
const PAGES = ["https://pages.example.com/owl", "https://pages.example.com/elk"]
const pages = words("L", ...PAGES)
const grid = [{ caption: "one owl", images: [A] }, { caption: "two foxes", images: [B] }]
const feed = node("feed", "telegram-channel-feed", { generatedJson: [{ id: 1, text: "one owl" }, { id: 2, text: "two owls" }], generatedText: ["one owl", "two owls"].join(TELEGRAM_FEED_DIGEST_SEPARATOR) })
const place = node("place", "location", { locationName: "a harbour", sourceImageUrl: U, referencePhotos: [{ kind: "wide", url: A }, { kind: "detail", url: B }] })
const routed = { mode: "radio", routes: [{ id: "one", name: "one", active: true }] }
/** The steps that read an address out of the words on In, and where their request keeps it. */
const READS_AN_ADDRESS: ReadonlyArray<readonly [type: string, data: Record<string, unknown>, field: string]> = [
  ["site-capture", {}, "url"],
  ["web-scrape", { actor: "content-crawler" }, "url"],
]
const POSTS_AND_PAGES: readonly ListRunCase[] = [
  about("the posts of a Social Search on Video Analysis' Video, on Each: each run its own post", [node("search", "social-search", { generatedJson: [postWithClip("one", KA), postWithClip("two", KB)] }), node(RUN, "video-analysis")],
    [wire("search.json", `${RUN}.video`, "each")], each([KA, KB], (one) => ({ clip: one }))),
  about("the addresses of posts in a column of words on Video Analysis' Video", [pages, node(RUN, "video-analysis")], [wire("L.W", `${RUN}.video`)], each(PAGES, (one) => ({ fields: { youtubeUrl: one } }))),
  about("the addresses of posts in a column of words on Video Analysis' Video, on Item 2", [pages, node(RUN, "video-analysis")], [wire("L.W", `${RUN}.video`, item("2"))], [{ fields: { youtubeUrl: PAGES[1] } }]),
  about("links of a picture and of a clip in a column of words, as a Bundle on a carousel post", [words("L", A, KA), node(RUN, "instagram-post", { action: "post-carousel", caption: TYPED })], [wire("L.W", `${RUN}.in`, "all")],
    [{ fields: { "mediaItems.0.url": A, "mediaItems.0.type": "photo", "mediaItems.1.url": KA, "mediaItems.1.type": "video", caption: TYPED } }]),
  about("links of pictures in a column of words on the Prompt of Generate Text", [linked, node(RUN, "llm-chat", { userInput: TYPED })], [wire("L.W", `${RUN}.prompt`)], each([A, B], (one) => ({ images: [one], fields: { userInput: TYPED } }))),
  about("a List's pictures on the Prompt of Generate Text: each run looks at its own", [L, node(RUN, "llm-chat", { userInput: TYPED })], [wire("L.P", `${RUN}.prompt`)], each([A, B, C], (one) => ({ images: [one], fields: { userInput: TYPED } }))),
  about("addresses of pages in a column of words on the Prompt of Generate Text", [pages, node(RUN, "llm-chat", { userInput: TYPED })], [wire("L.W", `${RUN}.prompt`)], each(PAGES, (one) => ({ fields: { userInput: one } }))),
  ...READS_AN_ADDRESS.flatMap(([type, data, field]) => [
    about(`addresses of pages in a column of words into a node of type ${type}: each run its page`, [pages, node(RUN, type, data)], [wire("L.W", `${RUN}.in`)], each(PAGES, (one) => ({ fields: { [field]: one } }))),
    about(`addresses of pages in a column of words into a node of type ${type}, on Item 2`, [pages, node(RUN, type, data)], [wire("L.W", `${RUN}.in`, item("2"))], [{ fields: { [field]: PAGES[1] } }]),
  ]),
  ...["remove-audio", "shot-cuts"].map((type) => about(`links of clips without an ending in a column of words into a node of type ${type}`, [words("L", "https://cdn.example.com/files/1", "https://cdn.example.com/files/2"), node(RUN, type)],
    [wire("L.W", `${RUN}.in`)], each([1, 2], (one) => ({ clip: `https://cdn.example.com/files/${one}` })))),
  ...["remove-audio", "shot-cuts"].map((type) => about(`the link of a clip, without an ending, in a Text into a node of type ${type}`, [text("says", "https://cdn.example.com/files/1"), node(RUN, type)],
    [wire("says.prompt", `${RUN}.in`)], [{ clip: "https://cdn.example.com/files/1" }])),
  about("the pictures of an Instagram node into a Filter with a condition on a field: its posts", [node("posts", "instagram-scrape", { generatedJson: grid }), node(RUN, "filter-list", { conditions: [{ field: "caption", operator: "contains", value: "fox" }] })],
    [wire("posts.image", `${RUN}.in`)], [{ list: [JSON.stringify(grid[1])] }]),
  about("a Telegram feed's text into Combine Text: its posts as one text, once", [feed, node(RUN, "combine-text", { separator: "comma" })], [wire("feed.text", `${RUN}.text`)], [{ list: [["one owl", "two owls"].join(TELEGRAM_FEED_DIGEST_SEPARATOR)] }]),
  about("a script's Images into a Filter: the words of its first scene", [script, node(RUN, "filter-list")], [wire("script.images", `${RUN}.in`)], [{ list: ["owl 1"] }]),
  about("a script's Images into Combine Text: the words of every scene, once", [script, node(RUN, "combine-text", { separator: "comma" })], [wire("script.images", `${RUN}.text`)], [{ list: ["owl 1, owl 3"] }]),
  about("a node that holds two batches of three pictures, on Each on Start Frame", [node("made", "generate-image", { ...batch(U, MA, MB), generatedResults: [A, B, C, U, MA, MB].map((url) => ({ url })) }), video()],
    [wire("made.image", `${RUN}.startFrame`, "each")], each([A, B, C, U, MA, MB], (one) => ({ prompt: TYPED, startFrame: one }))),
  ...["suno-generate", "text-to-audio"].map((type) => about(`words of a List on the Audio Style of a node of type ${type}: each run is told its own beside the typed prompt`, [words("L", "slow", "fast"), node(RUN, type, { prompt: TYPED })],
    [wire("L.W", `${RUN}.audio-style`)], each(["slow", "fast"], (one) => ({ prompt: `${TYPED}, ${one}` })))),
  about("a List on a Router's Variables: one run", [L, text("says", "a fox"), node(RUN, "router", routed)], [wire("says.prompt", `${RUN}.in`), wire("L.W", `${RUN}.variables`)], [{ list: [] }]),
  about("a place alone on Generate Image: its main picture", [place, image()], [wire("place.image", `${RUN}.assets`)], [{ prompt: TYPED, images: [U] }]),
  about("ten pictures of a List on the References of Modify Image, on a model that takes four, beside the one it edits", [pictures("L", ...TEN), picture, modify({ provider: "flux-2-pro" })],
    [wire("U.image", `${RUN}.image`), wire("L.P", `${RUN}.references`, "all")], [{ prompt: TYPED, image: U, images: TEN.slice(0, 4) }]),
  about("a face from a List, on each run of Face Swap", [L, film, node(RUN, "face-swap")], [wire("K.video", `${RUN}.video`), wire("L.P", `${RUN}.face`)], each([A, B, C], (one) => ({ clip: K, fields: { faceImageUrl: one } }))),
  about("a script's Images on a component's port: each run its scene's picture", [node("script", "generate-script", scenes("owl 1", "owl 2")), portNode], [wire("script.images", `${RUN}.in_port`)],
    [1, 2].map((scene) => ({ fields: { "inputOverrides.port.url": address(`scene-${scene}`) } }))),
]

// ---------------------------------------------------------------------------
// Pictures of other inputs beside a list, pictures further up, files Generate Text looks at
// ---------------------------------------------------------------------------

const hero = node("hero", "character", { characterName: "Ada", sourceImageUrl: address("ada") })
const pagesInto = (type: string, data: Record<string, unknown>, field: string): ListRunCase =>
  about(`addresses of pages in a column of words into a node of type ${type}: each run its page`, [pages, node(RUN, type, data)], [wire("L.W", `${RUN}.in`)], each(PAGES, (one) => ({ fields: { [field]: one } })))
/** A picture whose second run failed. */
const failedOnce = node("made", "generate-image", batch(A, "", C))
const upwards = [text("says", "an owl"), image({ prompt: "" })] as const
const BESIDE_AND_BEHIND: readonly ListRunCase[] = [
  ...["seedance-2", "minimax-h3"].map((provider) => about(`a character on Assets, beside three pictures of a List on Image References, on ${provider}`, [L, hero, video({ provider })],
    [wire("L.P", `${RUN}.imageReferences`), wire("hero.characterRef", `${RUN}.assets`)], each([A, B, C], (one) => ({ images: [one, address("ada")] })))),
  ...["seedance-2", "minimax-h3"].map((provider) => about(`a picture on Look, beside three pictures of a List on Image References, on ${provider}`, [L, picture, video({ provider })],
    [wire("L.P", `${RUN}.imageReferences`), wire("U.image", `${RUN}.look`)], each([A, B, C], (one) => ({ prompt: TYPED, startFrame: U, images: [one] })))),
  about("a place with photos beside a character, beside three words of a List: all of its pictures in each run", [hero, place, words("L", "one owl", "two owls", "three owls"), image()],
    [wire("hero.characterRef", `${RUN}.assets`), wire("place.locationRef", `${RUN}.assets`), wire("L.W", `${RUN}.prompt`)], each([1, 2, 3], () => ({ images: [address("ada"), U, A, B] }))),
  about("a field mapped to a script's Images: each run its scene's words", [script, words("L", "slow", "fast"), node(RUN, "suno-generate", { prompt: TYPED, customMode: true, fieldMappings: { style: { sourceNodeId: "script", sourceHandle: "images" } } })],
    [wire("L.W", `${RUN}.prompt`)], [{ prompt: "slow", fields: { style: "owl 1" } }, { prompt: "fast" }]),
  pagesInto("instagram-scrape", {}, "targets.0"),
  pagesInto("meta-ads-scrape", {}, "query"),
  pagesInto("social-search", {}, "query"),
  pagesInto("content-recipe", {}, "source"),
  // Generate Image with no picture of its own sends those further up, each run the one of its row.
  about("a batch of pictures behind a Text, on Each: each run the picture of its row", [failedOnce, words("L", "one owl", "two owls", "three owls"), text("says", "an owl"), image()],
    [wire("made.image", "says.variables", "each"), wire("says.prompt", `${RUN}.prompt`), wire("L.W", `${RUN}.negative`)], [{ images: [A] }, {}, { images: [C] }]),
  about("a picture of a List's row whose run failed, beside words of the same List: that run has none", [failedOnce, table("L", { P: ["image-url", []], W: ["text", ["one owl", "two owls", "three owls"]] }), image()],
    [wire("made.image", "L.P_in"), wire("L.P", `${RUN}.references`), wire("L.W", `${RUN}.prompt`)], [{ prompt: "one owl", images: [A] }, { prompt: "two owls" }, { prompt: "three owls", images: [C] }]),
  about("the second and third picture of a batch on References, on Each, beside three words: a row without one has none", [failedOnce, words("L", "one owl", "two owls", "three owls"), image()],
    [wire("made.image", `${RUN}.references`, range("2", "3")), wire("L.W", `${RUN}.prompt`)], [{ prompt: "one owl" }, { prompt: "two owls", images: [C] }, { prompt: "three owls" }]),
  about("a Selector that picked one text into a List's column: its lines are the rows", [node("picked", "selector", listed("selector", "owl a\nowl b")), words("L"), image()],
    [wire("picked.picked", "L.W_in"), wire("L.W", `${RUN}.prompt`)], [{ prompt: "owl a" }, { prompt: "owl b" }]),
  // Generate Text looks at a file as one of its kind.
  about("a picture a node made, on the Prompt of Generate Text", [node("made", "generate-image", { generatedImageUrl: A, generatedResults: [{ url: A }] }), node(RUN, "llm-chat", { userInput: TYPED })], [wire("made.image", `${RUN}.prompt`)], [{ images: [A], fields: { userInput: TYPED } }]),
  about("a clip a node made, on the Prompt of Generate Text", [node("made", "generate-video", { generatedVideoUrl: KA, generatedResults: [{ url: KA }] }), node(RUN, "llm-chat", { userInput: TYPED })], [wire("made.video", `${RUN}.prompt`)], [{ clips: [KA], fields: { userInput: TYPED } }]),
  about("three clips of a List on the References of Generate Text", [L, node(RUN, "llm-chat", { userInput: TYPED })], [wire("L.V", `${RUN}.references`)], each([KA, KB, KC], (one) => ({ clips: [one], fields: { userInput: TYPED } }))),
  about("a picture, a clip and a sound on the References of Generate Text", [picture, film, sound("S", SA), node(RUN, "llm-chat", { userInput: TYPED })], [wire("U.image", `${RUN}.references`), wire("K.video", `${RUN}.references`), wire("S.audio", `${RUN}.references`)],
    [{ images: [U], clips: [K], sounds: [SA], fields: { userInput: TYPED } }]),
  ...["suno-generate", "suno-extend"].map((type) => about(`two sounds of a List on the Voice of a node of type ${type}: the typed prompt stays`, [table("L", { S: ["audio-url", [SA, SB]] }), sound("song", SC), node(RUN, type, { prompt: TYPED, audioId: "track-1" })],
    [...(type === "suno-generate" ? [] : [wire("song.audio", `${RUN}.audio`)]), wire("L.S", `${RUN}.voice`)], [{ prompt: TYPED }, { prompt: TYPED }])),
]

export const LIST_RUN_CASES: readonly ListRunCase[] = [
  ...BESIDE_THE_MAIN_INPUT, ...WHAT_A_WIRE_PICKS, ...STEPS_THAT_GATHER, ...TEXT_STEPS_GATHER, ...MODIFY_IMAGE, ...TEXTS_AND_LINKS, ...OWN_PIPS, ...OWN_PLACES, ...MAPPED_FIELDS, ...FURTHER, ...POSTS_AND_PAGES, ...BESIDE_AND_BEHIND,
]
