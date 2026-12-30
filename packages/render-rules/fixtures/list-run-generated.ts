/**
 * Canvases built for every input of every node type, instead of written down:
 * one value on the input, a list of values on it, and what a wire can be set to.
 * They are compared with each other (run i of a list is the single run with
 * value i) and between the two engines, so none of them names a request.
 */
import { A, address, B, batch, C, clip, field, listed, node, RUN, sound, table, text, upload, wire, type ListRunNode, type ListRunWire } from "./list-run-cases"

type Medium = "image" | "video" | "audio"
export type InputKind = Medium | "text"

/** The inputs of every node type, as each engine's own registry declares them. */
export type InputsByType = Readonly<Record<string, readonly string[]>>

export interface GeneratedCanvas {
  readonly nodes: readonly ListRunNode[]
  readonly edges: readonly ListRunWire[]
}

export interface InputCase {
  readonly type: string
  readonly input: string
  readonly kind: InputKind
  /** The files on the node's other inputs: one on every input for a file, or on the first of them alone (what most nodes need to run). */
  readonly beside: "every" | "first"
  /** The node has all it does not run without, so that both engines send its runs. */
  readonly isReady?: boolean
}

export const nameOf = ({ type, input, kind, beside }: InputCase): string => `${type}, ${kind} on ${input}, beside ${beside} other file`

const ENDING: Readonly<Record<InputKind, string>> = { image: "png", video: "mp4", audio: "mp3", text: "" }
const COLUMN: Readonly<Record<InputKind, string>> = { image: "image-url", video: "video-url", audio: "audio-url", text: "text" }
/** Value `name` of a kind: a file's address, or words. */
export const valueOf = (kind: InputKind, name: string): string => (kind === "text" ? `owl ${name}` : address(name, ENDING[kind]))

/** Inputs any kind of value reaches: what lands depends on what is wired. */
const TAKES_ANY = new Set(["in", "prompt", "assets", "look", "references"])
/** What an input is for, by its name; undefined for one that takes neither a file nor words of a person (a plan, a transcript, a setting). */
function kindOf(input: string): InputKind | undefined {
  if (/video|clip|sources|introCard/i.test(input)) return "video"
  if (/audio|music|voice/i.test(input)) return "audio"
  if (/image|frame|mask|photo|product|face|overlay|screenshot|reference|background|marked|^(?:front|back|left|right|top|bottom)$/i.test(input)) return "image"
  if (/^(?:field-.*|text|script|negative|system-prompt|qrText|story_prompt|link)$/.test(input)) return "text"
  return undefined
}
const kindsOf = (input: string): readonly InputKind[] => {
  if (TAKES_ANY.has(input)) return ["image", "video", "audio", "text"]
  const kind = kindOf(input)
  return kind ? [kind] : []
}

/** Every input of every node type with every kind of value it takes. */
export const inputCases = (inputs: InputsByType): InputCase[] =>
  Object.entries(inputs).flatMap(([type, names]) =>
    names.flatMap((input) => kindsOf(input).flatMap((kind) => (["every", "first"] as const).map((beside) => ({ type, input, kind, beside })))))

/** The same of nodes that are ready to run. */
export const readyCases = (inputs: InputsByType): InputCase[] => inputCases(inputs).map((of) => ({ ...of, isReady: true }))

/** A line per node type: `input/kind:` and a name for its runs beside every other file, then beside the first. */
export function namedByInput(inputs: InputsByType, nameIt: (of: InputCase) => string | undefined): Record<string, string> {
  const lines: Record<string, string> = {}
  for (const of of inputCases(inputs)) {
    const name = nameIt(of)
    if (name === undefined) continue
    const line = lines[of.type]
    lines[of.type] = of.beside === "first" ? `${line},${name}` : `${line ? `${line} ` : ""}${of.input}/${of.kind}:${name}`
  }
  return lines
}

const FOX = "a typed fox"
/** The settings a node is given beside its prompt: a model that takes what is wired, where the node starts with one. */
const SETTINGS: Readonly<Record<string, Record<string, unknown>>> = {
  "generate-image": { provider: "nano-banana-3" },
  "modify-image": { provider: "nano-banana-3" },
  "generate-video": { provider: "seedance-2" },
  "generate-video-pro": { provider: "seedance-2" },
}
const CUT = {
  version: 1,
  sources: [{ id: "own", url: address("own-cut", "mp4"), kind: "video", durationMs: 10_000, speakers: ["ada"] }],
  segments: [{ id: "s1", inMs: 0, outMs: 5000, video: "own", speaker: "ada" }],
}
const SAID = { language: "en", durationSec: 10, words: [{ text: "hello", start: 0, end: 1, speaker: "ada" }], segments: [{ text: "hello", start: 0, end: 1, speaker: "ada" }] }
const STAGE = {
  planType: "3d-scene", schemaVersion: 1, revisionId: "11111111-2222-4333-8444-555555555555",
  width: 1920, height: 1080, fps: 24, durationInFrames: 96, backgroundColor: "#101014",
  camera: { position: [0, 2, 6], target: [0, 0, 0], focalLengthMm: 35, sensorWidthMm: 36 },
  objects: [{ id: "hero", name: "Hero", primitive: "capsule", dimensions: [0.5, 1.7, 0.5], position: [0, 0.85, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#cc8844" }],
  lighting: { ambientIntensity: 0.4, keyIntensity: 1.2, keyPosition: [4, 6, 4] },
}
/** What a node that is ready to run has besides: its prompt where it keeps it under another name, and what it does not run without. */
const READY: Readonly<Record<string, Record<string, unknown>>> = {
  "llm-chat": { userInput: FOX },
  "image-to-text": { customPrompt: FOX },
  "forced-alignment": { transcript: FOX },
  "voice-design": { text: FOX, voiceDescription: "low and slow" },
  "voice-remix": { text: FOX, voiceDescription: "low and slow", voiceId: "v1" },
  "voice-changer": { voiceId: "v1" },
  dubbing: { targetLanguage: "de" },
  "suno-extend": { audioId: "track-1" },
  "suno-replace-section": { taskId: "task-1", audioId: "track-1" },
  "suno-convert-wav": { taskId: "task-1", audioId: "track-1" },
  "suno-music-video": { taskId: "task-1", audioId: "track-1" },
  "suno-style-boost": { content: FOX },
  "video-composer": { compositionPrompt: FOX },
  "after-effects": { effectPrompt: FOX },
  "lottie-overlay": { overlayPrompt: FOX },
  "3d-title": { titlePrompt: FOX },
  "motion-graphics": { motionPrompt: FOX },
  "generate-3d-scene": { scenePrompt: FOX },
  character: { characterName: "Ada" },
  face: { faceName: "Ada" },
  object: { objectName: "Lamp" },
  creature: { creatureName: "Fen" },
  location: { locationName: "Pier" },
  "tiktok-post": { platform: "tiktok", tiktok: { privacy: "private" } },
  "telegram-post": { platform: "telegram", chatId: "@pond" },
  "collection-write": { collectionId: "11111111-1111-4111-8111-111111111111" },
  "ai-avatar": { avatarSource: "image", speechMode: "text", voiceId: "v1" },
  "cinematic-avatar": { avatarLooks: ["look-1"] },
  "text-to-dialogue": { provider: "seed-audio-1-5", scenePrompt: FOX },
  "voice-changer-pro": { orderedVoices: [{ voiceId: "v1" }] },
  "telegram-account-send": { accountId: "account-1" },
  "pro-3d-render": { scenePrompt: FOX },
  "apply-edl": { edl: CUT, transcript: SAID },
  "speaker-view": { transcript: SAID },
  "edit-3d-scene": { scenePlan: STAGE, editPrompt: FOX },
  "edit-plan": { transcript: SAID },
}
/** Steps that need two files on one input: the kind of the one that is always there. */
const JOINS: Readonly<Record<string, readonly [input: string, kind: Medium, beside?: Medium]>> = {
  "combine-videos": ["in", "video"],
  "audio-sync": ["sources", "video"],
  // A clip and its sound: the one that is not asked about.
  "merge-video-audio": ["in", "video", "audio"],
  "image-collage": ["in", "image"],
  "mix-audio": ["in", "audio"],
  slideshow: ["images", "image"],
}

/** The node, with files on its other inputs that are for one, as `beside` says. */
function nodeWithTheRest(of: InputCase, inputs: InputsByType): GeneratedCanvas {
  const { type, input, beside, isReady } = of
  const others = (inputs[type] ?? []).filter((name) => name !== input && !TAKES_ANY.has(name)).flatMap((name) => {
    const kind = kindOf(name)
    return kind && kind !== "text" ? [{ name, kind, id: `for ${name}` }] : []
  })
  const rest = beside === "first" ? others.slice(0, 1) : others
  const joined = isReady ? JOINS[type] : undefined
  if (joined?.[0] === input) rest.push({ name: input, kind: joined[2] && of.kind === joined[1] ? joined[2] : joined[1], id: "for a second" })
  return {
    nodes: [...rest.map(({ kind, id, name }) => sourceOf(kind, id, valueOf(kind, `own-${name}`))), node(RUN, type, { prompt: FOX, ...SETTINGS[type], ...(isReady && READY[type]) })],
    edges: rest.map(({ id, name, kind }) => ({ ...wire("x", "x"), id: `${id} -> ${name}`, source: id, sourceHandle: PIP[kind], target: RUN, targetHandle: name })),
  }
}
const PIP: Readonly<Record<InputKind, string>> = { image: "image", video: "video", audio: "audio", text: "prompt" }
const sourceOf = (kind: InputKind, id: string, value: string): ListRunNode => (kind === "image" ? upload : kind === "video" ? clip : kind === "audio" ? sound : text)(id, value)

const onInput = (of: InputCase, inputs: InputsByType, source: readonly ListRunNode[], edges: ReadonlyArray<Pick<ListRunWire, "source" | "sourceHandle" | "data">>): GeneratedCanvas => {
  const rest = nodeWithTheRest(of, inputs)
  return {
    nodes: [...source, ...rest.nodes],
    edges: [...rest.edges, ...edges.map((edge, index) => ({ ...edge, id: `asked ${index}`, target: RUN, targetHandle: of.input }))],
  }
}

/** One value on the input, from an upload or a Text; none for "". */
export const single = (of: InputCase, inputs: InputsByType, value: string): GeneratedCanvas =>
  onInput(of, inputs, value === "" ? [] : [sourceOf(of.kind, "one", value)], value === "" ? [] : [{ source: "one", sourceHandle: PIP[of.kind] }])

/** Several values on the input, each from a source of its own. */
export const separate = (of: InputCase, inputs: InputsByType, values: readonly string[]): GeneratedCanvas =>
  onInput(of, inputs, values.map((value, index) => sourceOf(of.kind, `one-${index}`, value)), values.map((_, index) => ({ source: `one-${index}`, sourceHandle: PIP[of.kind] })))

/** A List of the values on the input, set as `data` says. A column of row names keeps a row whose value is blank. */
export const ofList = (of: InputCase, inputs: InputsByType, values: readonly string[], data?: Record<string, unknown>): GeneratedCanvas =>
  onInput(of, inputs, [table("values", { names: ["text", values.map((_, row) => `row ${row + 1}`)], value: [COLUMN[of.kind], values] })], [{ source: "values", sourceHandle: "value", ...(data && { data }) }])

/** The same canvas with every wire onto the input going through a pair of Teleports, frozen or live. */
export function throughTeleports(canvas: GeneratedCanvas, isFrozen: boolean): GeneratedCanvas {
  const asked = canvas.edges.filter(({ id }) => id.startsWith("asked"))
  const halves = asked.flatMap((_, index) => ["send", "receive"].map((half) => node(`${half}-${index}`, `teleport-${half}`, { channel: `ch ${index}`, ...(isFrozen && { skipped: true }) })))
  return {
    nodes: [...canvas.nodes, ...halves],
    edges: [...canvas.edges.filter((edge) => !asked.includes(edge)), ...asked.flatMap((edge, index): ListRunWire[] => [
      { id: `into ${index}`, source: edge.source, sourceHandle: edge.sourceHandle, target: `send-${index}`, targetHandle: "in" },
      { id: `across ${index}`, source: `send-${index}`, sourceHandle: "out", target: `receive-${index}`, targetHandle: "in" },
      { ...edge, source: `receive-${index}`, sourceHandle: "out" },
    ])],
  }
}

// ---------------------------------------------------------------------------
// Steps that take what is wired to them together
// ---------------------------------------------------------------------------

/** Every kind of source, by the pip the wire leaves from. */
const GATHERED: ReadonlyArray<readonly [named: string, nodes: readonly ListRunNode[], from: string]> = [
  ["a List", [table("from", { P: ["image-url", [A, B, C]], W: ["text", ["one owl", "", "three owls"]] })], "from.W"],
  ["a List's first column", [table("from", { W: ["text", ["one owl", "", "three owls"]] })], "from.W"],
  ["a Text", [text("from", "one owl,two owls")], "from.prompt"],
  ["a batch of images", [node("from", "generate-image", batch(A, "", C))], "from.image"],
  ["one image", [node("from", "generate-image", { generatedImageUrl: A, generatedResults: [{ url: A }] })], "from.image"],
  ["images of three runs", [node("from", "generate-image", { generatedImageUrl: A, generatedResults: [{ url: A }, { url: B }, { url: C }] })], "from.image"],
  ["an Extract Field", [node("from", "extract-field", field("one owl", "", "three owls"))], "from.text"],
  ["Generate Text's words", [node("from", "llm-chat", { generatedText: "one owl\n===NEXT===\ntwo owls" })], "from.text"],
  ["Generate Text's items", [node("from", "llm-chat", { generatedText: "one owl\n===NEXT===\ntwo owls" })], "from.items"],
  ["Generate Text's JSON", [node("from", "llm-chat", { generatedText: "[{\"name\":\"owl\"},{\"name\":\"fox\"}]" })], "from.text"],
  ["a script's Images", [node("from", "generate-script", { generatedScript: { scenes: [{ imagePrompt: "one owl" }, { imagePrompt: "two owls" }] } })], "from.images"],
  ["a Split Text", [node("from", "split-text", listed("split-text", "one owl", "two owls"))], "from.text"],
  ["a Filter", [node("from", "filter-list", listed("filter-list", "one owl", "two owls"))], "from.out"],
  ["a Selector", [node("from", "selector", listed("selector", "one owl", "two owls"))], "from.picked"],
  ["a Group of texts", [node("from", "group"), text("t1", "one owl", "from"), text("t2", "two owls", "from")], "from.out-text"],
  ["scraped records", [node("from", "web-scrape", { generatedJson: [{ name: "owl" }, { name: "fox" }], generatedText: "[{\"name\":\"owl\"},{\"name\":\"fox\"}]" })], "from.json"],
]
/** What a wire can be set to. */
const SET: ReadonlyArray<readonly [named: string, data: Record<string, unknown> | undefined]> = [
  ["unset", undefined],
  ["each", { outputMode: "each" }],
  ["selected", { outputMode: "last" }],
  ["item-2", { outputMode: "item", itemIndex: "2" }],
  ["bundle", { outputMode: "all" }],
  ["range-2-3", { outputMode: "each", selectorMode: "range", rangeFrom: "2", rangeTo: "3" }],
  ["rows-1,3", { outputMode: "each", selectorMode: "list", listExpression: "1,3" }],
]
const LIST_STEPS = ["filter-list", "sort-list", "merge-lists", "deduplicate", "selector"] as const
/** Behind a list these run once and take what the wire names; what that is stands in the case file. Of one value they make what they always made. */
const TEXT_STEPS = ["combine-text", "split-text", "extract-field"] as const

/** Every kind of source into every step that takes a list together, by every way to set the wire. */
export const gatheringCases = (): Array<GeneratedCanvas & { readonly line: string; readonly name: string }> =>
  [...LIST_STEPS, ...TEXT_STEPS].flatMap((type) => GATHERED.filter(([named]) => named === "a Text" || LIST_STEPS.some((step) => step === type)).flatMap(([named, nodes, from]) => SET.map(([set, data]) => ({
    line: `${named} into ${type}`,
    name: set,
    nodes: [...nodes, node(RUN, type, type === "extract-field" ? { field: "", outputType: "list" } : { separator: "comma" })],
    edges: [wire(from, `${RUN}.${type === "combine-text" || type === "split-text" ? "text" : "in"}`, data)],
  }))))

/** Those canvases, a line per source and step: how often the step runs, and a short name for what it makes. */
export function gatheredBy(runsOf: (canvas: GeneratedCanvas) => readonly unknown[], nameIt: (runs: readonly unknown[]) => string): Record<string, string> {
  const lines: Record<string, string> = {}
  for (const canvas of gatheringCases()) {
    const runs = runsOf(canvas)
    lines[canvas.line] = `${lines[canvas.line] ? `${lines[canvas.line]} ` : ""}${canvas.name}:${runs.length}x${nameIt(runs)}`
  }
  return lines
}
