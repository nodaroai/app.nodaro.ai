/**
 * Graphs whose Generate Video runs start from something the wires alone do not
 * show, each with what its runs start from. The tests of both engines hold the
 * price's reading (`videoRunStarts`) and the requests to them:
 * video-run-start.test.ts on the server, video-run-start-parity.test.ts in the
 * editor.
 */
import { VIDEO_ID, type StartGraph, type StartGraphNode, type StartGraphWire } from "./video-start-graphs"

/** `VideoRunStart`, the dearest of the node's runs. */
type Start = "frame" | "images" | "text"

export interface StartCase extends StartGraph {
  readonly name: string
  /** The node's own Run, in the browser; a run of it alone, on the server; and a run of every node. */
  readonly starts: { readonly own: Start; readonly alone: Start; readonly whole: Start }
  /** What the browser sends where that is not `own`, the quote. */
  readonly browserSends?: Start
}

const [A, B, C] = ["a", "b", "c"].map((name) => `https://cdn.example.com/${name}.png`) as [string, string, string]

const node = (id: string, type: string, data: Record<string, unknown> = {}, parentId?: string): StartGraphNode =>
  ({ id, type, data: { label: id, ...data }, ...(parentId && { parentId }) })
const video = (data: Record<string, unknown> = {}): StartGraphNode => node(VIDEO_ID, "generate-video", { prompt: "a fox in the snow", ...data })

/** A wire between two ends written `node.pip`; an end that names no pip has none. `set` is what is set on it: its mode, or more. */
function wire(from: string, to: string, set?: string | Record<string, unknown>): StartGraphWire {
  const [source, sourceHandle = null] = from.split(".") as [string, string?]
  const [target, targetHandle = null] = to.split(".") as [string, string?]
  return { id: `${from} -> ${to}`, source, sourceHandle, target, targetHandle, ...(set && { data: typeof set === "string" ? { outputMode: set } : set }) }
}

/** A List with a column per type: `c1`, `c2`, … */
const table = (id: string, types: readonly string[], ...rows: ReadonlyArray<readonly string[]>): StartGraphNode =>
  node(id, "list", { columns: types.map((type, index) => ({ id: `c${index + 1}`, handleId: `c${index + 1}`, name: `Column ${index + 1}`, type })), rows })
/** A List of a picture and some words per row. */
const list = (id: string, ...rows: ReadonlyArray<readonly [picture: string, words: string]>): StartGraphNode => table(id, ["image-url", "text"], ...rows)
/** A List whose columns wires fill. */
const filled = (id: string): StartGraphNode => list(id, ["", ""])
const upload = (id: string, url: string, parentId?: string): StartGraphNode => node(id, "upload-image", { url }, parentId)
const text = (id: string, words: string, parentId?: string): StartGraphNode => node(id, "text-prompt", { text: words }, parentId)
const picture = (url: string) => ({ generatedResults: [{ url }], generatedImageUrl: url })
/** What an image node holds after it ran once per row; a row whose picture failed is "". */
const batch = (...rows: readonly string[]) => ({ generatedResults: rows.filter(Boolean).map((url) => ({ url })), generatedImageUrl: rows.find(Boolean), __listResults: rows })
/** What an Extract Field holds after it read a field of every record; a record without it is "". */
const field = (...rows: readonly string[]) => ({ outputType: "list", extractedText: rows.filter(Boolean).join("\n"), __listResults: rows.filter(Boolean), __alignedListResults: rows })
const stills = (...urls: readonly string[]) => ({ generatedJson: { stills: urls.map((url, index) => ({ url, index })) }, __listResults: urls })
const layers = (...urls: readonly string[]) => ({ ...picture(A), generatedLayerUrls: urls })
/** What a list node holds after it ran, by the field its type keeps it in; a run of it hands on the same again. */
const listed = (type: string, ...items: readonly string[]): Record<string, unknown> =>
  type === "extract-field" ? field(...items)
    : type === "selector" ? { pickedResults: items, restResults: [] }
    : { [type === "split-text" ? "splitResults" : "listResults"]: items, __listResults: items }
const scenes = (...prompts: readonly string[]) => ({ generatedScript: { scenes: prompts.map((imagePrompt) => ({ imagePrompt })) } })
const imagePort = { routeSnapshot: { outputPorts: [{ id: "1", name: "Picture", mediaType: "image" }] }, outputResults: { "1": A } }

/** A frozen pair of Teleports fed by `from`: its nodes and wires, and the end the pair hands on from. One half frozen cuts it too, but a run makes the other. */
const frozenPair = (from: string, receive: Record<string, unknown> = { skipped: true }) => ({
  nodes: [node("send", "teleport-send", { channel: "ch", skipped: true }), node("receive", "teleport-receive", { channel: "ch", ...receive })],
  wires: [wire(from, "send.in"), wire("send.out", "receive.in")],
  out: "receive.out",
})

/** Three members of a Group or a Collect: the nodes, the wires into it, and the node itself. */
const three = (kind: "group" | "collect", member: (id: string, value: string, parentId?: string) => StartGraphNode, ...values: readonly string[]) => {
  const members = values.map((value, index) => member(`member ${index + 1}`, value, kind === "group" ? "all" : undefined))
  return { nodes: [node("all", kind), ...members], wires: kind === "group" ? [] : members.map(({ id }) => wire(id, "all.in")) }
}
const clip = (id: string, url: string, parentId?: string): StartGraphNode => node(id, "upload-video", { url }, parentId)
const sound = (id: string, url: string, parentId?: string): StartGraphNode => node(id, "upload-audio", { url }, parentId)

const every = (start: Start): StartCase["starts"] => ({ own: start, alone: start, whole: start })
/** Read otherwise by the browser, which runs one node's own Run, than by the server, which runs all others. */
const apart = (own: Start, server: Start): StartCase["starts"] => ({ own, alone: server, whole: server })

export const START_CASES: readonly StartCase[] = [
  // A picture that drives a run is its start frame, whatever input its list is wired to.
  {
    name: "two pictures of a List into Image References",
    starts: every("frame"),
    nodes: [list("scenes", [A, ""], [B, ""]), video()],
    wires: [wire("scenes.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "two pictures of a List into Image References, beside three prompts: references",
    starts: every("images"),
    nodes: [list("scenes", [A, ""], [B, ""]), list("prompts", ["", "x"], ["", "y"], ["", "z"]), video()],
    wires: [wire("scenes.c1", "video.imageReferences"), wire("prompts.c2", "video.prompt")],
    made: {},
  },
  {
    name: "the stills of a site on Each into Image References",
    starts: every("frame"),
    nodes: [node("site", "site-capture", stills(A, B, C)), video()],
    wires: [wire("site.image", "video.imageReferences", "each")],
    made: { site: stills(A, B, C) },
  },
  {
    name: "the layers of a picture into Image References",
    starts: every("frame"),
    nodes: [node("split", "split-into-layers", { maxLayers: 2, ...layers(A, B) }), video()],
    wires: [wire("split.layers", "video.imageReferences")],
    made: { split: layers(A, B) },
  },
  {
    name: "a batch of images on Each into Image References, which a run of every node makes one of",
    starts: { own: "frame", alone: "frame", whole: "images" },
    nodes: [node("image", "generate-image", batch(A, B)), video()],
    wires: [wire("image", "video.imageReferences", "each")],
    made: { image: picture(C) },
  },
  // A Bundle's pick that leaves nothing: a node whose pip is a list brings nothing, any other its one picture.
  ...["startFrame", "imageReferences"].flatMap((input) => [{ selectorMode: "range", rangeFrom: "3", rangeTo: "1" }, { selectorMode: "list", listExpression: "3..1" }].map((pick): StartCase => ({
    name: `no layer of a picture, picked by its ${pick.selectorMode}, as a Bundle into ${input}`,
    starts: every("text"),
    nodes: [node("split", "split-into-layers", { maxLayers: 3, ...layers(A, B, C) }), video()],
    wires: [wire("split.layers", `video.${input}`, { outputMode: "all", ...pick })],
    made: { split: layers(A, B, C) },
  }))),
  {
    name: "no picture of a batch, as a Bundle",
    starts: every("frame"),
    nodes: [node("image", "generate-image", batch(A, B, C)), video()],
    wires: [wire("image", "video.startFrame", { outputMode: "all", selectorMode: "range", rangeFrom: "3", rangeTo: "1" })],
    made: { image: picture(C) },
  },
  // Every node that holds a list runs the video once per item of it.
  ...["filter-list", "sort-list", "merge-lists", "deduplicate", "selector", "split-text", "extract-field"].map((type): StartCase => ({
    name: `two pictures held by a node of type ${type} into Image References`,
    starts: every("frame"),
    nodes: [node("photos", type, listed(type, A, B)), video()],
    wires: [wire(type === "selector" ? "photos.picked" : "photos", "video.imageReferences", "each")],
    made: { photos: listed(type, A, B) },
  })),
  {
    name: "two prompts of a List beside three pictures of another: the longer list makes the runs",
    starts: every("frame"),
    nodes: [list("prompts", ["", "x"], ["", "y"]), list("scenes", [A, ""], [B, ""], [C, ""]), video()],
    wires: [wire("prompts.c2", "video.prompt"), wire("scenes.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "two pictures of a List beside three of another",
    starts: every("frame"),
    nodes: [list("two", [A, ""], [B, ""]), list("three", [A, ""], [B, ""], [C, ""]), video()],
    wires: [wire("two.c1", "video.imageReferences"), wire("three.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "a List whose first row has no picture: its one run takes the first there is",
    starts: every("frame"),
    nodes: [list("scenes", ["", "x"], [B, "y"]), video()],
    wires: [wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "a picture missing in the row whose prompt is missing in another List: no run of that row",
    starts: every("frame"),
    nodes: [list("scenes", [A, "1"], ["", "2"], [C, "3"]), list("prompts", ["1", "x"], ["2", ""], ["3", "z"]), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("prompts.c2", "video.prompt")],
    made: {},
  },
  {
    name: "a List of one picture whose wire picks it twice: the server counts the List before it picks",
    starts: apart("frame", "images"),
    nodes: [list("scenes", [A, ""]), video()],
    wires: [wire("scenes.c1", "video.imageReferences", { selectorMode: "list", listExpression: "1,2" })],
    made: {},
  },
  {
    name: "two models beside a List whose second row has no picture",
    starts: every("text"),
    nodes: [list("scenes", [A, ""], ["", "y"]), video({ providers: ["grok-i2v", "bytedance-pro"] })],
    wires: [wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "two models and a List of two pictures: the List runs its own model, once for each",
    starts: every("frame"),
    nodes: [list("scenes", [A, ""], [B, ""]), video({ providers: ["grok-i2v", "bytedance-pro"] })],
    wires: [wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "an image whose last batch was cleared, on Each beside two prompts: the one it holds, in both runs",
    starts: every("frame"),
    nodes: [node("image", "generate-image", { ...picture(A), __listResults: [] }), list("prompts", ["", "x"], ["", "y"]), video()],
    wires: [wire("image", "video.startFrame", "each"), wire("prompts.c2", "video.prompt")],
    made: { image: picture(B) },
  },
  {
    name: "an image whose pictures were deleted, one of them still in its last batch",
    starts: { own: "text", alone: "text", whole: "frame" },
    nodes: [node("image", "generate-image", { generatedResults: [], __listResults: [A, ""] }), video()],
    wires: [wire("image", "video.startFrame", "each")],
    made: { image: picture(B) },
  },
  // A row without its picture runs from text, and all the runs have one price: the dearer.
  {
    name: "a List filled from records, one of them without a picture",
    starts: every("text"),
    nodes: [node("photos", "extract-field", field(A, "", C)), node("texts", "extract-field", field("x", "y", "z")), filled("scenes"), video()],
    wires: [wire("photos", "scenes.c1_in"), wire("texts", "scenes.c2_in"), wire("scenes.c1", "video.startFrame"), wire("scenes.c2", "video.prompt")],
    made: { photos: field(A, "", C), texts: field("x", "y", "z") },
  },
  {
    name: "a batch one picture of which failed, beside three prompts: the server leaves the failed one out",
    starts: apart("text", "frame"),
    nodes: [node("image", "generate-image", batch(A, "", C)), list("prompts", ["", "x"], ["", "y"], ["", "z"]), video()],
    wires: [wire("image", "video.startFrame", "each"), wire("prompts.c2", "video.prompt")],
    made: { image: picture(A) },
  },
  {
    name: "a row without a picture, beside a list that holds nothing yet: no run, until the list is made",
    starts: { own: "frame", alone: "frame", whole: "text" },
    nodes: [list("scenes", [A, "x"], ["", "y"]), node("words", "llm-chat"), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("words.items", "video.prompt")],
    made: { words: { generatedText: "x\n===NEXT===\ny" } },
  },
  {
    name: "a third row without a picture, beside a Merge Lists that holds nothing yet",
    starts: { own: "frame", alone: "frame", whole: "text" },
    nodes: [list("scenes", [A, ""], [B, ""], ["", "z"]), node("words", "merge-lists"), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("words", "video.prompt")],
    made: { words: listed("merge-lists", "x", "y", "z") },
  },
  {
    name: "the prompts of a Merge Lists that holds nothing yet, by themselves",
    starts: every("text"),
    nodes: [node("words", "merge-lists"), video()],
    wires: [wire("words", "video.prompt")],
    made: { words: listed("merge-lists", "x", "y") },
  },
  {
    name: "a row without a picture, beside a prompt that a Split Text not made yet fills in",
    starts: { own: "frame", alone: "frame", whole: "text" },
    nodes: [list("scenes", [A, ""], ["", "y"]), node("words", "split-text"), node("words-in", "text-prompt", { text: "a fox" }), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("words", "words-in.variables"), wire("words-in", "video.prompt")],
    made: { words: listed("split-text", "x", "y") },
  },
  {
    name: "a row without a picture, beside a List's column that a text the run writes fills",
    starts: { own: "frame", alone: "frame", whole: "text" },
    nodes: [list("scenes", [A, ""], ["", "y"]), node("words", "llm-chat"), filled("prompts"), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("words.text", "prompts.c2_in"), wire("prompts.c2", "video.prompt")],
    made: { words: { generatedText: "x\ny" } },
  },
  {
    name: "a row without a picture, beside the scenes of a script, which each make a run whatever their wire picks",
    starts: every("text"),
    nodes: [list("shots", [A, ""], ["", "y"]), node("script", "generate-script", scenes("x", "y")), video()],
    wires: [wire("shots.c1", "video.startFrame"), wire("script.images", "video.prompt", "item:0")],
    made: { script: scenes("x", "y") },
  },
  {
    name: "a row without a picture, beside one of Generate Text's items",
    starts: every("frame"),
    nodes: [list("scenes", [A, ""], ["", "y"]), node("words", "llm-chat", { generatedText: "x\n===NEXT===\ny" }), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("words.items", "video.prompt", "item:0")],
    made: { words: { generatedText: "x\n===NEXT===\ny" } },
  },
  ...[
    { name: "a List fills in, a run per item", from: "c1", set: undefined, starts: every("text") },
    { name: "one item of a List fills in", from: "c1", set: "last", starts: every("frame") },
    { name: "a List's blank second column fills in: both engines read its first", from: "c2", set: undefined, starts: every("text") },
  ].map(({ name, from, set, starts }): StartCase => ({
    name: `a row without a picture, beside a prompt that ${name}`,
    starts,
    nodes: [list("scenes", [A, ""], ["", "y"]), table("words", ["text", "text"], ["x", ""], ["y", ""]), node("words-in", "text-prompt", { text: "a fox" }), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire(`words.${from}`, "words-in.variables", set), wire("words-in", "video.prompt")],
    made: {},
  })),
  {
    name: "a prompt that two Lists fill in: the longer one makes the runs in the browser, the first wired on the server",
    starts: every("text"),
    nodes: [table("two", ["text"], ["x"], ["y"]), table("three", ["text"], ["x"], ["y"], ["z"]), node("words-in", "text-prompt", { text: "a fox" }), video()],
    wires: [wire("two.c1", "words-in.variables"), wire("three.c1", "words-in.variables"), wire("words-in", "video.prompt")],
    made: {},
  },
  {
    name: "a row without a picture, beside a prompt that a Merge Lists fills in: the server makes one run of it",
    starts: apart("text", "frame"),
    nodes: [list("scenes", [A, ""], ["", "y"]), node("words", "merge-lists", listed("merge-lists", "x", "y", "z")), node("words-in", "text-prompt", { text: "a fox" }), video()],
    wires: [wire("scenes.c1", "video.startFrame"), wire("words", "words-in.variables"), wire("words-in", "video.prompt")],
    made: { words: listed("merge-lists", "x", "y", "z") },
  },
  {
    name: "two scenes picked of a script's three",
    starts: every("frame"),
    nodes: [upload("photo", A), node("script", "generate-script", scenes("x", "y", "z")), video()],
    wires: [wire("photo", "video.startFrame"), wire("script.images", "video.prompt", { selectorMode: "range", rangeFrom: "1", rangeTo: "2" })],
    made: { script: scenes("x", "y", "z") },
  },
  {
    name: "the one scene of a script, picked twice: it is no list to pick from",
    starts: every("frame"),
    nodes: [upload("photo", A), node("script", "generate-script", scenes("x")), video()],
    wires: [wire("photo", "video.startFrame"), wire("script.images", "video.prompt", { selectorMode: "list", listExpression: "1,1" })],
    made: { script: scenes("x") },
  },
  {
    name: "the one item Generate Text holds, picked twice for a List's column: a row each",
    starts: every("frame"),
    nodes: [upload("photo", A), node("words", "llm-chat", { generatedText: "x" }), filled("prompts"), video()],
    wires: [wire("photo", "video.startFrame"), wire("words.items", "prompts.c2_in", { selectorMode: "list", listExpression: "1,2" }), wire("prompts.c2", "video.prompt")],
    made: { words: { generatedText: "x" } },
  },
  {
    name: "a range of a field's values that only the second record in it has: one run",
    starts: every("frame"),
    nodes: [upload("photo", A), node("texts", "extract-field", field("", "x", "y")), video()],
    wires: [wire("photo", "video.startFrame"), wire("texts", "video.prompt", { outputMode: "each", selectorMode: "range", rangeFrom: "1", rangeTo: "2" })],
    made: { texts: field("", "x", "y") },
  },
  // Lists that the editor does not draw, but a client or an import can write.
  {
    name: "two Lists that fill each other, the first into the prompt",
    starts: every("frame"),
    nodes: [upload("photo", A), list("one", ["", "x"]), list("two", ["", "y"]), video()],
    wires: [wire("photo", "video.startFrame"), wire("two.c2", "one.c2_in"), wire("one.c2", "two.c2_in"), wire("one.c2", "video.prompt")],
    made: {},
  },
  ...["c1", undefined].map((handleId): StartCase => ({
    name: `rows that are no rows between two prompts of a List ${handleId ? "with a column" : "with rows alone"}`,
    starts: every("frame"),
    nodes: [upload("photo", A), node("prompts", "list", { ...(handleId && { columns: [{ id: handleId, handleId, name: "Column 1", type: "text" }] }), rows: [null, ["y"], 7, [7], ["z"]] }), video()],
    wires: [wire("photo", "video.startFrame"), wire(handleId ? `prompts.${handleId}` : "prompts", "video.prompt")],
    made: {},
  })),
  // A node that runs several times hands on what each of its runs made.
  ...[
    { name: "an image of two models", data: { providers: ["nano-banana", "seedream"] }, by: [] },
    { name: "an image of two models that each repeat it", data: { providers: ["nano-banana", "seedream"], repeatCount: 3 }, by: [] },
    { name: "an image of two models, one Provider wired into its Settings", data: { providers: ["nano-banana", "seedream"] }, by: [node("model", "provider", { provider: "nano-banana" })] },
    { name: "an image of two models that three prompts run, each on its own", data: { providers: ["nano-banana", "seedream"] }, by: [table("prompts", ["text"], ["x"], ["y"], ["z"])] },
    { name: "an image that a List of two prompts runs, a row between them blank", data: {}, by: [table("prompts", ["text", "text"], ["x", "1"], ["", "2"], ["z", "3"])] },
    { name: "an image that a List of one prompt runs, its other row blank", data: {}, by: [table("prompts", ["text", "text"], ["x", "1"], ["", "2"])] },
  ].flatMap(({ name, data, by }): readonly StartCase[] => {
    const image = [...by, node("image", "generate-image", { ...data, ...picture(A) })]
    const into = by.map(({ id, type }) => (type === "list" ? wire(`${id}.c1`, "image.prompt") : wire(id, "image.settings")))
    return [
      { name: `${name}, on Each`, starts: every("frame"), nodes: [...image, video()], wires: [...into, wire("image", "video.startFrame", "each")], made: { image: picture(C) } },
      { name: `${name}, into a List`, starts: every("frame"), nodes: [...image, filled("scenes"), video()], wires: [...into, wire("image", "scenes.c1_in"), wire("scenes.c1", "video.startFrame")], made: { image: picture(C) } },
    ]
  }),
  // What the server once lost of a picture.
  {
    name: "a picture through one List into another",
    starts: every("frame"),
    nodes: [upload("photo", A), filled("one"), filled("scenes"), video()],
    wires: [wire("photo", "one.c1_in"), wire("one.c1", "scenes.c1_in"), wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "a Reference Sheet made before",
    starts: every("frame"),
    nodes: [node("sheet", "reference-sheet", { ...picture(A), panelUrls: [B, C] }), video()],
    wires: [wire("sheet.sheet", "video.startFrame")],
    made: { sheet: { ...picture(A), panelUrls: [B, C] } },
  },
  {
    name: "the panels of a Reference Sheet made before",
    starts: every("images"),
    nodes: [node("sheet", "reference-sheet", { ...picture(A), panelUrls: [B, C] }), video()],
    wires: [wire("sheet.panels", "video.imageReferences")],
    made: { sheet: { ...picture(A), panelUrls: [B, C] } },
  },
  // A Telegram message, which comes with the run.
  {
    name: "a Telegram message into Image References: words, for all that is known before it comes",
    starts: every("text"),
    nodes: [node("message", "telegram-trigger"), video()],
    wires: [wire("message.out", "video.imageReferences")],
    made: {},
  },
  {
    name: "a Telegram message into Start Frame: the server sends it as the frame, whatever it is",
    starts: apart("text", "frame"),
    nodes: [node("message", "telegram-trigger"), video()],
    wires: [wire("message.out", "video.startFrame")],
    made: {},
  },
  // An input that names no place for a picture: the prompt, Assets, a wire that names none.
  ...["video.prompt", "video.assets", "video"].flatMap((input): readonly StartCase[] => [
    {
      name: `a Sub-workflow's picture into ${input}`,
      starts: every("frame"),
      nodes: [node("sub", "sub-workflow", imagePort), video()],
      wires: [wire("sub.out_1", input)],
      made: { sub: { outputResults: { "1": A } } },
    },
    {
      name: `a UGC Creator's picture into ${input}`,
      starts: every("frame"),
      nodes: [node("creator", "ugc-creator", { ugcOutputs: { image: A } }), video()],
      wires: [wire("creator.image", input)],
      made: { creator: { ugcOutputs: { image: A } } },
    },
    {
      name: `a mask into ${input}: the server writes its link in the prompt`,
      starts: apart("frame", "text"),
      nodes: [node("mask", "generate-mask", { generatedMaskUrl: A }), video()],
      wires: [wire("mask.mask", input)],
      made: { mask: { generatedMaskUrl: A } },
    },
  ]),
  {
    name: "a 3D render's clip into Assets",
    starts: every("text"),
    nodes: [node("render", "pro-3d-render", { generatedResults: [{ url: "https://cdn.example.com/clip.mp4" }] }), video()],
    wires: [wire("render.video", "video.assets")],
    made: { render: { generatedResults: [{ url: "https://cdn.example.com/clip.mp4" }] } },
  },
  // The server hands nothing on from a Preview, and reads no last frame off a Scene.
  {
    name: "a Preview of a picture",
    starts: apart("frame", "text"),
    nodes: [node("look", "preview", { previewItems: [{ id: "1", type: "image", value: A, visible: true }] }), video()],
    wires: [wire("look", "video.startFrame")],
    made: {},
  },
  ...["video.startFrame", "video.prompt", "video.assets", "video"].map((input): StartCase => ({
    name: `a Scene's last frame into ${input}`,
    starts: apart("frame", "text"),
    nodes: [node("scene", "scene", { last_frame: { url: A } }), video()],
    wires: [wire("scene.last_frame", input)],
    made: {},
  })),
  // A frozen pair cuts the wire, but for the picture both engines still read off one wired straight into the video.
  ...[
    { name: "straight into the video", starts: every("frame"), nodes: [], wires: (out: string) => [wire(out, "video.startFrame")] },
    { name: "into a Collect", starts: every("text"), nodes: [node("pictures", "collect")], wires: (out: string) => [wire(out, "pictures.in"), wire("pictures.out-image", "video.startFrame")] },
    { name: "into a List", starts: apart("frame", "text"), nodes: [filled("scenes")], wires: (out: string) => [wire(out, "scenes.c1_in"), wire("scenes.c1", "video.startFrame")] },
  ].map(({ name, starts, nodes, wires }): StartCase => {
    const pair = frozenPair("photo")
    return { name: `a picture through a frozen pair ${name}`, starts, nodes: [upload("photo", A), ...pair.nodes, ...nodes, video()], wires: [...pair.wires, ...wires(pair.out)], made: {} }
  }),
  ...[
    { name: "a picture", source: upload("photo", A), whole: "frame" as const },
    { name: "a character", source: node("photo", "character", { sourceImageUrl: A }), whole: "text" as const },
  ].map(({ name, source, whole }): StartCase => {
    const pair = frozenPair("photo", {})
    return {
      name: `${name} through a frozen Send and a live Receive into a List: a run hands on ${whole === "frame" ? "the picture" : "no portrait"}`,
      starts: { own: "frame", alone: "text", whole },
      nodes: [source, ...pair.nodes, filled("scenes"), video()],
      wires: [...pair.wires, wire(pair.out, "scenes.c1_in"), wire("scenes.c1", "video.startFrame")],
      made: { photo: {} },
    }
  }),
  {
    name: "a List whose first row has no picture through a frozen Send and a live Receive into another: a run hands on the first there is",
    starts: { own: "text", alone: "text", whole: "frame" },
    nodes: [list("photos", ["", "x"], [B, "y"]), ...frozenPair("photos.c1", {}).nodes, filled("scenes"), video()],
    wires: [...frozenPair("photos.c1", {}).wires, wire("receive.out", "scenes.c1_in"), wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "two pictures of a List through a frozen pair: they make no runs",
    starts: every("images"),
    nodes: [list("scenes", [A, ""], [B, ""]), ...frozenPair("scenes.c1").nodes, video()],
    wires: [...frozenPair("scenes.c1").wires, wire("receive.out", "video.imageReferences")],
    made: {},
  },
  {
    name: "a Group's picture through a frozen pair",
    starts: apart("frame", "text"),
    nodes: [node("group", "group"), upload("photo", A, "group"), ...frozenPair("group.out-image").nodes, video()],
    wires: [...frozenPair("group.out-image").wires, wire("receive.out", "video.startFrame")],
    made: {},
  },
  {
    name: "a Sub-workflow's picture through a frozen pair into the prompt",
    starts: every("text"),
    nodes: [node("sub", "sub-workflow", imagePort), ...frozenPair("sub.out_1").nodes, video()],
    wires: [...frozenPair("sub.out_1").wires, wire("receive.out", "video.prompt")],
    made: { sub: { outputResults: { "1": A } } },
  },
  // A wire the prompt leaves out brings no picture.
  {
    name: "a List's picture on the prompt with Inject Prompt off",
    starts: every("text"),
    nodes: [list("scenes", [A, ""]), video({ injectPrompt: false })],
    wires: [wire("scenes.c1", "video.prompt")],
    made: {},
  },
  {
    name: "a List's picture on a prompt that names the List",
    starts: every("text"),
    nodes: [list("scenes", [A, ""]), video({ prompt: "a fox, {scenes}" })],
    wires: [wire("scenes.c1", "video.prompt")],
    made: {},
  },
  // Outputs a run leaves empty.
  {
    name: "the first frames of a cut list made with Frames off",
    starts: every("text"),
    nodes: [node("cuts", "shot-cuts", { frames: false }), filled("scenes"), video()],
    wires: [wire("cuts.firstFrames", "scenes.c1_in"), wire("scenes.c1", "video.startFrame")],
    made: { cuts: { generatedJson: { shots: [] } } },
  },
  {
    name: "an overlay's mask with the mask off",
    starts: every("text"),
    nodes: [node("overlay", "image-overlay", { maskMode: "none", generatedResults: [{ url: A, maskUrl: B }] }), video()],
    wires: [wire("overlay.mask", "video.startFrame")],
    made: { overlay: { generatedResults: [{ url: A }] } },
  },
  // A List's column, as each engine fills it.
  {
    name: "a text of two picture links into a List: a row each",
    starts: every("frame"),
    nodes: [node("links", "text-prompt", { text: `${A}\n${B}` }), filled("scenes"), video()],
    wires: [wire("links", "scenes.c1_in"), wire("scenes.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "an item of a List into another",
    starts: every("frame"),
    nodes: [list("photos", ["", "x"], [B, "y"]), filled("scenes"), video()],
    wires: [wire("photos.c1", "scenes.c1_in", "item:0"), wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "Selected of a List into another: the browser takes its first cell",
    starts: apart("text", "frame"),
    nodes: [list("photos", ["", "x"], [B, "y"]), filled("scenes"), video()],
    wires: [wire("photos.c1", "scenes.c1_in", "last"), wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "a List of one picture into another, whose wire picks it twice: the server counts the List before it picks",
    starts: apart("frame", "images"),
    nodes: [list("photos", [A, ""]), filled("scenes"), video()],
    wires: [wire("photos.c1", "scenes.c1_in", { selectorMode: "list", listExpression: "1,2" }), wire("scenes.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "a blank column of a List into another: the server fills it with the List's first cell",
    starts: apart("text", "frame"),
    nodes: [table("photos", ["image-url", "image-url"], [A, ""]), filled("scenes"), video()],
    wires: [wire("photos.c2", "scenes.c1_in"), wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  {
    name: "a range of a List's second column that ends before it starts: the browser takes the first row's",
    starts: apart("frame", "text"),
    nodes: [table("scenes", ["text", "image-url"], ["x", A], ["y", B]), video()],
    wires: [wire("scenes.c2", "video.startFrame", { selectorMode: "range", rangeFrom: "2", rangeTo: "1" })],
    made: {},
  },
  {
    name: "a Group's words, of which it has none, into a List",
    starts: every("text"),
    nodes: [node("group", "group"), upload("one", A, "group"), filled("scenes"), video()],
    wires: [wire("group.out-text", "scenes.c1_in"), wire("scenes.c1", "video.startFrame")],
    made: {},
  },
  // The members of a Group or a Collect, whatever their medium: the browser hands on each of them, the server the first.
  ...(["group", "collect"] as const).flatMap((kind): readonly StartCase[] => {
    const texts = three(kind, text, "x", "y", "z")
    const holed = three(kind, text, "x", "", "z")
    const lines = three(kind, text, "x\ny\nz")
    const clips = three(kind, clip, "https://cdn.example.com/1.mp4", "https://cdn.example.com/2.mp4", "https://cdn.example.com/3.mp4")
    const sounds = three(kind, sound, "https://cdn.example.com/1.mp3", "https://cdn.example.com/2.mp3", "https://cdn.example.com/3.mp3")
    const photo = { nodes: [upload("photo", A), video()], wires: [wire("photo", "video.startFrame")] }
    const graph = (name: string, members: ReturnType<typeof three>, wires: readonly StartGraphWire[], more: readonly StartGraphNode[] = [], start: Start = "frame"): StartCase => ({
      name: `${name} of a ${kind === "group" ? "Group" : "Collect"}`,
      starts: every(start),
      nodes: [...members.nodes, ...more, ...photo.nodes],
      wires: [...members.wires, ...wires, ...(start === "frame" ? photo.wires : [])],
      made: {},
    })
    return [
      graph("a picture beside three texts on Each", texts, [wire("all.out-text", "video.prompt", "each")]),
      graph("a picture beside three texts, one of them empty, on Each", holed, [wire("all.out-text", "video.prompt", "each")]),
      graph("a picture beside three texts, through a List,", texts, [wire("all.out-text", "prompts.c2_in"), wire("prompts.c2", "video.prompt")], [filled("prompts")]),
      graph("a picture beside a text of three lines, through a List,", lines, [wire("all.out-text", "prompts.c2_in"), wire("prompts.c2", "video.prompt")], [filled("prompts")]),
      graph("three clips on Each into Video References", clips, [wire("all.out-video", "video.videoReferences", "each")], [], "text"),
      graph("a picture beside three sounds on Each", sounds, [wire("all.out-audio", "video.audioReferences", "each")]),
    ]
  }),
  {
    name: "a character into a List, beside two pictures of another",
    starts: every("frame"),
    nodes: [list("scenes", [A, ""], [B, ""]), node("dana", "character", { sourceImageUrl: C }), filled("cast"), video()],
    wires: [wire("scenes.c1", "video.imageReferences"), wire("dana", "cast.c1_in"), wire("cast.c1", "video.imageReferences")],
    made: { dana: {} },
  },
  {
    name: "the layers of a picture into a List: the server fills it with the first",
    starts: apart("frame", "images"),
    nodes: [node("split", "split-into-layers", { maxLayers: 2, ...layers(A, B) }), filled("scenes"), video()],
    wires: [wire("split.layers", "scenes.c1_in"), wire("scenes.c1", "video.imageReferences")],
    made: { split: layers(A, B) },
  },
  {
    name: "the first frames of a cut list made with Frames on, into a List: the server fills it with the first",
    starts: apart("frame", "images"),
    nodes: [node("cuts", "shot-cuts", { frames: true, generatedJson: { shots: [] }, generatedFirstFrames: [A, B] }), filled("scenes"), video()],
    wires: [wire("cuts.firstFrames", "scenes.c1_in"), wire("scenes.c1", "video.imageReferences")],
    made: { cuts: { generatedJson: { shots: [] }, generatedFirstFrames: [A, B] } },
  },
  {
    name: "a Split Text of two picture links made before, into a List: the server fills it with the first, until a run splits the text again",
    starts: { own: "frame", alone: "images", whole: "frame" },
    nodes: [node("links", "split-text", listed("split-text", A, B)), filled("scenes"), video()],
    wires: [wire("links", "scenes.c1_in"), wire("scenes.c1", "video.imageReferences")],
    made: { links: listed("split-text", A, B) },
  },
  // The older `in` wire brings the list its source holds in the browser, its one value on the server.
  ...[
    { name: "two pictures of a List", source: list("photos", [A, ""], [B, ""]), from: "photos.c1" },
    { name: "a Merge Lists of two pictures", source: node("photos", "merge-lists", listed("merge-lists", A, B)), from: "photos" },
    { name: "a batch of images", source: node("photos", "generate-image", batch(A, B)), from: "photos" },
  ].map(({ name, source, from }): StartCase => ({
    name: `${name} into a List's older input: the server fills it with the first`,
    starts: apart("frame", "images"),
    nodes: [source, filled("scenes"), video()],
    wires: [wire(from, "scenes.in"), wire("scenes.c1", "video.imageReferences")],
    made: { photos: source.data },
  })),
  {
    name: "a List whose first row has no picture into another List's older input, beside three prompts: the browser leaves the row out",
    starts: apart("frame", "text"),
    nodes: [list("photos", ["", "x"], [B, "y"], [C, "z"]), filled("scenes"), video()],
    wires: [wire("photos.c1", "scenes.in"), wire("scenes.c1", "video.startFrame"), wire("photos.c2", "video.prompt")],
    made: {},
  },
  {
    name: "a text of two picture links into a List's older input, whose wire picks the second: the server alone picks",
    starts: apart("frame", "images"),
    nodes: [node("links", "text-prompt", { text: `${A}\n${B}` }), filled("scenes"), video()],
    wires: [wire("links", "scenes.in", { selectorMode: "list", listExpression: "2" }), wire("scenes.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "Generate Text's items into a List's older input: a row each",
    starts: every("text"),
    nodes: [node("words", "llm-chat", { generatedText: "x\n===NEXT===\ny" }), filled("prompts"), video()],
    wires: [wire("words.items", "prompts.in"), wire("prompts.c2", "video.prompt")],
    made: { words: { generatedText: "x\n===NEXT===\ny" } },
  },
  {
    name: "a picture into a List's older input, from a wire that names no column: the server does not read it",
    starts: apart("frame", "text"),
    nodes: [upload("photo", A), filled("scenes"), video()],
    wires: [wire("photo", "scenes.in"), wire("scenes", "video.startFrame")],
    made: {},
  },
  // An older List's wires, which name none of its columns.
  {
    name: "two pictures of a List whose wire names no column: the browser takes the first alone",
    starts: apart("images", "frame"),
    nodes: [list("scenes", [A, ""], [B, ""]), video()],
    wires: [wire("scenes", "video.imageReferences")],
    made: {},
  },
  {
    name: "a List whose wire names no column and whose first row is blank",
    starts: every("text"),
    nodes: [list("scenes", ["", "x"], [B, "y"]), video()],
    wires: [wire("scenes", "video.startFrame")],
    made: {},
  },
  {
    name: "a List whose wire names no column, into the prompt: the server writes the link in it",
    starts: apart("frame", "text"),
    nodes: [list("scenes", [A, ""]), video()],
    wires: [wire("scenes", "video.prompt")],
    made: {},
  },
  {
    name: "the oldest kind of List, a picture link per line",
    starts: apart("images", "frame"),
    nodes: [node("scenes", "list", { items: `${A}\n${B}` }), video()],
    wires: [wire("scenes", "video.imageReferences")],
    made: {},
  },
  {
    name: "a batch of images on Selected into a List: the server fills it with them all",
    starts: { own: "images", alone: "frame", whole: "images" },
    nodes: [node("image", "generate-image", batch(A, B)), filled("scenes"), video()],
    wires: [wire("image", "scenes.c1_in", "last"), wire("scenes.c1", "video.imageReferences")],
    made: { image: picture(C) },
  },
  {
    name: "a Group's pictures into a List: the server fills it with the first",
    starts: apart("frame", "images"),
    nodes: [node("group", "group"), upload("one", A, "group"), upload("two", B, "group"), filled("scenes"), video()],
    wires: [wire("group.out-image", "scenes.c1_in"), wire("scenes.c1", "video.imageReferences")],
    made: {},
  },
  {
    name: "a List's older output, which names no column",
    starts: every("frame"),
    nodes: [list("scenes", [A, ""], [B, ""]), video()],
    wires: [wire("scenes.list", "video.startFrame")],
    made: {},
  },
  // One item of a List beside its prompts: the browser gives every run that one, the server each run its own row.
  ...[
    { name: "the first item", rows: [[A, "x"], ["", "y"]] as const, set: "item:0" },
    { name: "the second item", rows: [["", "x"], [B, "y"]] as const, set: { outputMode: "item", itemIndex: "2" } },
    { name: "the second item, as an older wire counts it,", rows: [["", "x"], [B, "y"]] as const, set: "item:1" },
    { name: "Selected", rows: [["", "x"], [B, "y"]] as const, set: "last" },
    { name: "Selected, with nothing in the last row,", rows: [[A, "x"], ["", "y"]] as const, set: "last" },
    { name: "a Bundle", rows: [["", "x"], [B, "y"]] as const, set: "all" },
  ].map(({ name, rows, set }): StartCase => ({
    name: `${name} of a List's pictures beside its prompts`,
    starts: apart("frame", "text"),
    nodes: [list("scenes", ...rows), video()],
    wires: [wire("scenes.c1", "video.startFrame", set), wire("scenes.c2", "video.prompt")],
    made: {},
  })),
  ...[
    { name: "the first item of a List's second column: the browser takes the first column's", rows: [["x", "", "1"], ["y", B, "2"]], itemIndex: "1" },
    { name: "the second item of a List's second column, the first one blank: the browser takes that row's", rows: [["", "", "1"], ["", B, "2"]], itemIndex: "2" },
  ].map(({ name, rows, itemIndex }): StartCase => ({
    name,
    starts: apart("frame", "text"),
    nodes: [table("scenes", ["text", "image-url", "text"], ...rows), video()],
    wires: [wire("scenes.c2", "video.startFrame", { outputMode: "item", itemIndex }), wire("scenes.c3", "video.prompt")],
    made: {},
  })),
  // Where the browser does not send what the server does, and the quote says what the server sends.
  {
    name: "a scraped picture into Image References",
    starts: every("frame"),
    browserSends: "images",
    nodes: [node("ads", "meta-ads-scrape", { generatedJson: [{ images: [A] }] }), video()],
    wires: [wire("ads.image", "video.imageReferences")],
    made: { ads: { generatedJson: [{ images: [A] }] } },
  },
  {
    name: "a site's still from a wire that names no output, into Image References",
    starts: every("frame"),
    browserSends: "images",
    nodes: [node("site", "site-capture", stills(A)), video()],
    wires: [wire("site", "video.imageReferences")],
    made: { site: stills(A) },
  },
]
