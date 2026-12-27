/**
 * Saved values of another kind than their field's: a workflow written by a
 * client, an import or an older version may hold anything. Each graph is given
 * beside the same one with nothing saved there, which the price reads it as: one
 * odd value must not stop the estimate of a whole workflow. Both engines' tests
 * hold their reading to it (video-run-start.test.ts,
 * video-run-start-parity.test.ts).
 */
import { VIDEO_ID, type StartGraph, type StartGraphNode, type StartGraphWire } from "./video-start-graphs"

const PICTURE = "https://cdn.example.com/a.png"

const NO_TEXT: Readonly<Record<string, unknown>> = { "a number": 7, "an object": { url: PICTURE }, "a list of no texts": [null, 7, { url: null }] }
const NO_LIST: Readonly<Record<string, unknown>> = { "a text": "words", ...NO_TEXT }

export interface OddValueCase {
  readonly name: string
  /** By the odd value and the way it is wired. */
  readonly graphs: ReadonlyArray<{ readonly name: string; readonly odd: StartGraph; readonly empty: StartGraph }>
}

const wire = (source: string, sourceHandle: string | null, target: string, targetHandle: string, data?: Record<string, unknown>): StartGraphWire =>
  ({ id: `${source} -> ${target}.${targetHandle}`, source, sourceHandle, target, targetHandle, ...(data && { data }) })
const video: StartGraphNode = { id: VIDEO_ID, type: "generate-video", data: { label: "clip", prompt: "a fox" } }
const column: StartGraphNode = { id: "scenes", type: "list", data: { label: "scenes", columns: [{ handleId: "c1", type: "image-url" }], rows: [[""]] } }
const words: StartGraphNode = { id: "words", type: "text-prompt", data: { label: "words", text: "a fox" } }

/** Every way a value of `source` is read: straight into the video in each mode, through a List's column, through a Text Prompt. */
const wiredFrom = (source: StartGraphNode, pip: string | null): ReadonlyArray<readonly [name: string, graph: StartGraph]> => [
  ...[undefined, "each", "last", "item:0", "all"].flatMap((outputMode) => ["imageReferences", "videoReferences"].map((input) =>
    [`${input}, ${outputMode ?? "no mode"}`, { nodes: [source, video], wires: [wire(source.id, pip, VIDEO_ID, input, outputMode ? { outputMode } : undefined)], made: {} }] as const)),
  ...["c1_in", "in"].map((input) => [`a List's ${input}`, { nodes: [source, column, video], wires: [wire(source.id, pip, column.id, input), wire(column.id, "c1", VIDEO_ID, "imageReferences")], made: {} }] as const),
  ["a Text Prompt", { nodes: [source, words, video], wires: [wire(source.id, pip, words.id, "variables"), wire(words.id, null, VIDEO_ID, "prompt")], made: {} }],
]

function savedIn(type: string, field: string, pip: string | null = null, { values = NO_LIST, within = (value: unknown) => value } = {}): OddValueCase {
  const holding = (data: Record<string, unknown>) => wiredFrom({ id: "odd", type, data: { label: "odd", ...data } }, pip)
  return {
    name: `${field} of a node of type ${type}`,
    graphs: Object.entries(values).flatMap(([value, saved]) => holding({ [field]: within(saved) }).map(([name, odd], way) => ({ name: `${value}, into ${name}`, odd, empty: holding({})[way]![1] }))),
  }
}

/** A wire's own settings, on two pictures a Merge Lists holds. */
const setOnAWire: OddValueCase = {
  name: "what a wire is set to",
  graphs: ([
    ["an item by a number", { outputMode: "item", itemIndex: 2 }, { outputMode: "item" }],
    ["a range of numbers", { selectorMode: "range", rangeFrom: 1, rangeTo: 1 }, {}],
    ["a number for the rows it picks", { selectorMode: "list", listExpression: 1 }, {}],
    ["a mode that is a number", { outputMode: 7 }, { outputMode: "all" }],
  ] as const).map(([name, odd, empty]) => {
    const pictures = [PICTURE, PICTURE]
    const source: StartGraphNode = { id: "photos", type: "merge-lists", data: { label: "photos", listResults: pictures, __listResults: pictures } }
    const graph = (data: Record<string, unknown>): StartGraph => ({ nodes: [source, video], wires: [wire(source.id, null, VIDEO_ID, "startFrame", data)], made: {} })
    return { name, odd: graph(odd), empty: graph(empty) }
  }),
}

export const ODD_VALUE_CASES: readonly OddValueCase[] = [
  ...["merge-lists", "filter-list", "sort-list", "deduplicate"].flatMap((type) => [savedIn(type, "listResults"), savedIn(type, "__listResults")]),
  savedIn("split-text", "splitResults"),
  savedIn("selector", "pickedResults", "picked"),
  savedIn("selector", "restResults", "rest"),
  savedIn("extract-field", "__listResults"),
  savedIn("extract-field", "__alignedListResults"),
  savedIn("site-capture", "__listResults", "image"),
  savedIn("generate-image", "generatedResults"),
  savedIn("generate-image", "__listResults"),
  savedIn("split-into-layers", "generatedLayerUrls", "layers"),
  savedIn("reference-sheet", "panelUrls", "panels"),
  savedIn("generate-script", "generatedScript", "images", { within: (scenes) => ({ scenes }) }),
  savedIn("upload-image", "url", null, { values: NO_TEXT }),
  savedIn("upload-video", "url", null, { values: NO_TEXT }),
  savedIn("text-prompt", "text", null, { values: NO_TEXT }),
  savedIn("llm-chat", "generatedText", "items", { values: NO_TEXT }),
  setOnAWire,
]
