/**
 * Random graphs of the nodes that make, hold or hand on a list, for the tests
 * that hold how often a node is counted to run to how often the run engine runs
 * it: run-counter.test.ts on the server and run-counter-parity.test.ts in the
 * editor. A seed always builds the same graph, so a failure names its seed.
 *
 * A node is wired to any output of its medium that comes before it, in any mode
 * and with any pick of rows, so a step is run by the list of a step that a list
 * ran itself. The parts are those that decide how often: Lists with blank rows,
 * several columns, columns a wire fills and the oldest kind, of one text; the
 * lists written into one text (a script's scenes, Generate Text's items, a split
 * text, a field of every record); the nodes that make as many items as their
 * settings or their input say (ideas, clips, posts, records, chunks, layers,
 * cut-outs) or as they find (a scrape, a clip's shots); the outputs that list,
 * and those beside them that never do; the nodes that hand on JSON alone;
 * several models and Repeat; the list operators, Groups and Collects; Text
 * Prompts and Teleports; and what a node holds from before: one result, several
 * takes, or a batch in which one failed.
 */
import { socialPostsDigest } from "@nodaro/shared/social"
import { collectionReadOutputText } from "../src/collection-read-output"
import type { RunCounter } from "../src/run-counter"
import { TIGHTEN_RENDER_TYPE } from "../src/tighten-episode-parts"
import { seeded, type StartGraph, type StartGraphNode, type StartGraphWire } from "./video-start-graphs"

type Medium = "picture" | "clip" | "sound" | "words" | "json"
type Data = Record<string, unknown>

/** One output of a node: where a wire can leave from. */
export interface RunOutput {
  readonly id: string
  readonly pip: string | null
  readonly medium: Medium
}

export interface RandomRunGraph extends StartGraph {
  /** Every output a further node can be wired to. */
  readonly pips: readonly RunOutput[]
}

/** A node the run executes: what it reads, what its run writes into it, and the outputs that hands on. */
interface Step {
  readonly type: string
  readonly reads: ReadonlyArray<readonly [input: string, medium: Medium]>
  readonly hands: ReadonlyArray<readonly [pip: string | null, medium: Medium]>
  readonly settings?: Data
  /** What one run writes. */
  readonly makes: () => Data
  /** What it holds from before; else what a run writes, or a batch of it. */
  readonly holds?: () => Data
  /** Whether a run may list again what the last one found, or something else: nothing before it says how much it will find. */
  readonly findsAgain?: true
}

const MOST_ITEMS = 3
/** How long a part of a recording is that is split into chunks. A recording is a second short of a whole number of them. */
const CHUNK_SEC = 10
const COLUMNS = [{ id: "c1", handleId: "c1", name: "Picture", type: "image-url" }, { id: "c2", handleId: "c2", name: "Words", type: "text" }]
/** The modes any wire may be given, the unset one most often. */
const MODES: readonly Data[] = [{}, {}, {}, {}, { outputMode: "each" }, { outputMode: "each" }, { outputMode: "each" }, { outputMode: "all" }, { outputMode: "last" }, { outputMode: "item:0" }, { outputMode: "item", itemIndex: "2" }]
const SPLIT_MARK = "\n===NEXT===\n"

/** How many of these graphs the server's test answers for, and the editor's reads. */
export const ANSWERED = 1000

/** Some of the nodes of a graph: those a run in part executes. */
export function someOf({ nodes }: Pick<StartGraph, "nodes">, seed: number): string[] {
  const random = seeded(seed)
  return nodes.map(({ id }) => id).filter(() => random() < 0.5)
}

/** The counts of these nodes in a line, "+" after one that may be more. */
export const answerOfRun = ({ nodeRuns }: Pick<RunCounter, "nodeRuns">, ids: readonly string[]): string =>
  ids.map((id) => nodeRuns(id)).map((runs) => (runs ? `${runs.count}${runs.open ? "+" : ""}` : "-")).join(" ")

/** `most`: how many steps the graph has at the most, one after the other or side by side. */
export function randomRunGraph(seed: number, most = 6): RandomRunGraph {
  const random = seeded(seed)
  const chance = (odds: number): boolean => random() < odds
  const upTo = (n: number): number => 1 + Math.floor(random() * n)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
  const times = <T>(count: number, one: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => one(i))

  const nodes: StartGraphNode[] = []
  const wires: StartGraphWire[] = []
  const made: Record<string, Data> = {}
  const outputs: RunOutput[] = []
  let ids = 0
  let links = 0
  const link = (extension: string): string => `https://cdn.example.com/${++links}.${extension}`
  const words = (count: number, blank = 0): string[] => times(count, (i) => (chance(blank) ? "" : `words ${i}`))
  const pictures = (count: number, blank = 0): string[] => times(count, () => (chance(blank) ? "" : link("png")))

  const add = (type: string, data: Data, parentId?: string): string => {
    const id = `n${++ids}`
    nodes.push({ id, type, data: { label: id, ...data }, ...(parentId && { parentId }) })
    return id
  }
  const rowsPicked = (): Data =>
    chance(0.85) ? {}
      : chance(0.5) ? { selectorMode: "range", rangeFrom: pick(["1", "2"]), rangeTo: pick(["1", "2", "last"]) }
      : { selectorMode: "list", listExpression: pick(["1,2", "2,1", "1,1", "2", "last"]) }
  const connect = (from: RunOutput, target: string, targetHandle: string, mode: Data = pick(MODES)): void => {
    const data = { ...mode, ...rowsPicked() }
    wires.push({ id: `w${wires.length + 1}`, source: from.id, target, sourceHandle: from.pip, targetHandle, ...(Object.keys(data).length > 0 && { data }) })
  }

  /** The same output, sometimes through a pair of Teleports, which may be frozen. */
  const throughTeleport = (from: RunOutput): RunOutput => {
    if (chance(0.92)) return from
    const send = add("teleport-send", chance(0.2) ? { skipped: true } : {})
    const receive = add("teleport-receive", chance(0.2) ? { skipped: true } : {})
    connect(from, send, "in", {})
    connect({ id: send, pip: "out", medium: from.medium }, receive, "in", {})
    return { id: receive, pip: "out", medium: from.medium }
  }
  /** An output of this medium: one there is, else a new source's. */
  const output = (medium: Medium): RunOutput => {
    const there = outputs.filter((o) => o.medium === medium)
    return throughTeleport(there.length > 0 && chance(0.8) ? pick(there) : SOURCES[medium]())
  }

  const typedList = (): string => {
    const rows = upTo(MOST_ITEMS)
    return add("list", { columns: COLUMNS, rows: times(rows, (i) => [chance(0.25) ? "" : link("png"), chance(0.25) ? "" : `words ${i}`]) })
  }
  const column = (medium: "picture" | "words"): RunOutput => ({ id: typedList(), pip: medium === "picture" ? "c1" : "c2", medium })
  const upload = (medium: "picture" | "clip" | "sound"): RunOutput => {
    const [type, extension] = medium === "picture" ? ["upload-image", "png"] : medium === "clip" ? ["upload-video", "mp4"] : ["upload-audio", "mp3"]
    return { id: add(type!, { url: link(extension!), durationSeconds: CHUNK_SEC * upTo(MOST_ITEMS) - 1 }), pip: null, medium }
  }
  /** The oldest List: one text, an item per line. */
  const oneTextList = (): RunOutput => ({ id: add("list", { items: words(upTo(MOST_ITEMS)).join("\n") }), pip: null, medium: "words" })
  const SOURCES: Readonly<Record<Medium, () => RunOutput>> = {
    picture: () => (chance(0.6) ? column("picture") : upload("picture")),
    words: () => (chance(0.7) ? column("words") : chance(0.5) ? oneTextList() : { id: add("text-prompt", { text: "a fox" }), pip: null, medium: "words" }),
    clip: () => upload("clip"),
    sound: () => upload("sound"),
    json: () => outputsOf(pick([ideas, posts, records, scrape])())[0]!,
  }

  /** What the results of a run write into a node, of one or of several takes, the newest first. */
  const takes = (field: string, extension: string, count = 1): Data => {
    const urls = times(count, () => link(extension))
    return { generatedResults: urls.map((url) => ({ url })), [field]: urls[0] }
  }
  /** The batch of a run once per item, in which one may have failed. */
  const batch = (field: string, extension: string): Data => {
    const rows = times(1 + upTo(MOST_ITEMS - 1), () => (chance(0.2) ? "" : link(extension)))
    return { generatedResults: rows.filter(Boolean).map((url) => ({ url })), [field]: rows.find(Boolean), __listResults: rows }
  }
  const media = (type: string, reads: Step["reads"], medium: "picture" | "clip" | "sound", settings: Data = {}): Step => {
    const [field, extension] = medium === "picture" ? ["generatedImageUrl", "png"] : medium === "clip" ? ["generatedVideoUrl", "mp4"] : ["generatedAudioUrl", "mp3"]
    return {
      type, reads, settings, hands: [[null, medium]],
      makes: () => takes(field!, extension!),
      holds: () => (chance(0.3) ? batch(field!, extension!) : takes(field!, extension!, upTo(MOST_ITEMS))),
    }
  }
  const repeated = (): Data => (chance(0.25) ? { repeatCount: 2 } : {})
  const models = (): Data => (chance(0.25) ? { providers: ["nano-banana", "seedream"] } : {})

  const ideas = (): Step => {
    const briefs = (count: number) => ({ ideaBriefs: words(count), generatedJson: times(count, (i) => ({ title: `idea ${i}` })), generatedText: "ideas" })
    const count = upTo(MOST_ITEMS)
    return { type: "content-ideas", reads: [["recipes", "words"]], settings: { count }, hands: [[null, "words"]], makes: () => briefs(count), holds: () => briefs(upTo(MOST_ITEMS)) }
  }
  const clips = (): Step => {
    const count = 1 + upTo(MOST_ITEMS - 1)
    const plan = (clips: number) => ({ generatedJson: times(clips, (i) => ({ clip: i })) })
    // A plan it makes again holds as many clips as it asks for, or as the last one had.
    return { type: "edit-plan", reads: [["transcript", "json"]], settings: { mode: "clips", count }, hands: [["edl", "json"]], makes: () => plan(count), holds: () => plan(count) }
  }
  const post = (i: number) => ({ id: `${i}`, url: "https://example.com", text: `post ${i}`, platform: "tiktok", author: { handle: "a", name: "A" }, metrics: {}, media: {}, hashtags: [], extra: {} })
  const posts = (): Step => {
    const count = upTo(MOST_ITEMS)
    const [type, settings] = pick([["social-search", { pickTop: count }], ["inspiration-read", { limit: count }], ["competitor-read", { limit: count }]] as const)
    const found = (n: number) => ({ generatedJson: times(n, post), generatedText: socialPostsDigest(times(n, post) as never) })
    return { type, reads: [["in", "words"]], settings, hands: [[null, "json"]], makes: () => found(count), holds: () => found(upTo(MOST_ITEMS)) }
  }
  const records = (): Step => {
    const count = upTo(MOST_ITEMS)
    const isFeed = chance(0.5)
    const recordsFound = (n: number) => times(n, (i) => (isFeed ? { id: i, text: `post ${i}` } : { name: `record ${i}` }))
    const found = (n: number) => ({ generatedJson: recordsFound(n), ...(!isFeed && { generatedText: collectionReadOutputText({ json: recordsFound(n) }) }) })
    return { type: isFeed ? "telegram-channel-feed" : "collection-read", reads: [["in", "words"]], settings: { limit: count }, hands: [[null, "json"]], makes: () => found(count), holds: () => found(upTo(MOST_ITEMS)) }
  }
  const scrape = (): Step => {
    const found = () => ({ generatedJson: times(upTo(MOST_ITEMS), (i) => ({ name: `name ${i}` })) })
    return { type: "web-scrape", reads: [["in", "words"]], hands: [["json", "json"]], makes: found, findsAgain: true }
  }
  /** What a node that hands on JSON alone writes: one object, whatever it is made of. */
  const data = (): Step => pick<Step>([
    { type: "silence-detect", reads: [["in", "sound"]], hands: [["json", "json"]], makes: () => ({ generatedJson: { ranges: [] } }) },
    { type: "after-effects", reads: [["in", "clip"], ["prompt", "words"]], settings: repeated(), hands: [[null, "json"]], makes: () => ({ effectPlan: { layers: [] } }) },
    { type: "speaker-map", reads: [["sources", "clip"], ["transcript", "json"]], hands: [["json", "json"], ["edl", "json"]], makes: () => ({ generatedJson: { speakers: {} }, generatedEdl: { segments: [] } }) },
  ])
  const transcript = (): Step => ({ type: "transcribe", reads: [["in", "sound"]], hands: [["text", "words"], ["json", "json"]], makes: () => ({ generatedText: "said words", generatedJson: { words: [] } }) })
  /** A clip's shots, whose first and last frames are saved when it is asked for them. */
  const shots = (): Step => {
    const frames = chance(0.7)
    const listed = () => { const count = upTo(MOST_ITEMS); return { generatedJson: { shotCount: count }, ...(frames && { generatedFirstFrames: pictures(count), generatedLastFrames: pictures(count) }) } }
    return { type: "shot-cuts", reads: [["in", "clip"]], settings: { frames }, hands: [["json", "json"], ["firstFrames", "json"], ["lastFrames", "json"]], makes: listed, findsAgain: true }
  }
  /** The settings of a list operator: what it keeps of its items by their place, or by what they hold. */
  const OPERATORS: Readonly<Record<string, readonly Data[]>> = {
    "filter-list": [{}, { conditions: [{ id: "1", field: "", operator: "contains", value: "1" }] }],
    "merge-lists": [{}, {}, { mode: "zip" }, { deduplicate: true }],
    "sort-list": [{}],
    deduplicate: [{}],
    selector: [
      {}, { mode: "range", rangeFrom: "1", rangeTo: "2" }, { mode: "range", rangeFrom: "2", rangeTo: "last" }, { mode: "list", listExpression: "1,1,last" }, { mode: "list", listExpression: "last-2..3" },
      { mode: "random", randomCount: 2, seed: "a" }, { mode: "modulo", moduloDivisor: "4" }, { mode: "predicate", predicateOp: "contains", predicateValue: "1", predicateMatch: "all" }, { mode: "named-key", namedKeyValue: "words 1" },
    ].map((config) => ({ config })),
  }
  /** A list operator: it takes everything wired to it in one run. With nothing wired it hands on what the graph says. */
  const operator = (): Step => {
    const type = pick(Object.keys(OPERATORS))
    const medium = pick(["picture", "words"] as const)
    const listOf = (items: string[]) => (type === "selector" ? { pickedResults: items, restResults: items.slice(1) } : { listResults: items, __listResults: items })
    return {
      type, settings: pick(OPERATORS[type]!), reads: [["in", medium], ["in", medium]], hands: type === "selector" ? [["picked", medium], ["rest", medium]] : [[null, medium]],
      makes: () => listOf(medium === "picture" ? pictures(upTo(MOST_ITEMS)) : words(upTo(MOST_ITEMS))), findsAgain: true,
    }
  }
  const field = (): Step => {
    const isList = chance(0.6)
    const listOf = (cells: string[]) => ({ extractedText: cells.filter(Boolean).join("\n"), __listResults: cells.filter(Boolean), ...(chance(0.5) && { __alignedListResults: cells }) })
    return {
      type: "extract-field", reads: [["in", "json"]], settings: isList ? { outputType: "list" } : { field: "name" }, hands: [[null, "words"]],
      makes: () => (isList ? listOf(["words", ...words(upTo(MOST_ITEMS) - 1, 0.3)]) : { extractedText: "one value" }), findsAgain: true,
    }
  }
  const processed = (): Step => ({
    type: "json-process", reads: [["in", "json"]], hands: [[null, "json"]], findsAgain: true,
    makes: () => { const rows = times(upTo(MOST_ITEMS), (i) => `{"row":${i}}`); return chance(0.6) ? { processedResult: rows, __listResults: rows } : { processedResult: "one value" } },
  })
  const layers = (): Step => {
    const maxLayers = upTo(MOST_ITEMS)
    const split = (count: number) => ({ ...takes("generatedImageUrl", "png"), generatedLayerUrls: pictures(count), generatedLayerData: times(count, (i) => ({ name: `layer ${i}` })) })
    return {
      type: "split-into-layers", reads: [["image", "picture"]], settings: { maxLayers },
      hands: [["layers", "picture"], ["layers", "picture"], ["base", "picture"], ["layerData", "json"]], makes: () => split(maxLayers), holds: () => split(upTo(MOST_ITEMS)),
    }
  }
  const cutouts = (): Step => {
    const objects = words(upTo(MOST_ITEMS))
    const cut = (count: number) => ({ ...takes("generatedImageUrl", "png"), generatedObjectUrls: pictures(count) })
    return {
      type: "segment-objects", reads: [["image", "picture"]], settings: { objects },
      hands: [["objects", "picture"], ["object", "picture"]], makes: () => cut(objects.length), holds: () => cut(upTo(MOST_ITEMS)),
    }
  }
  const cameras = (): Step => {
    const switched = () => ({ generatedJson: { edl: { clip: upTo(9) }, transcript: { words: [] } } })
    return {
      type: "camera-switch", reads: [["edl", "json"]], hands: [["edl", "json"], ["transcript", "json"]], makes: switched,
      holds: () => ({ ...switched(), ...(chance(0.6) && { __listResults: times(upTo(MOST_ITEMS), (i) => `{"clip":${i}}`) }) }),
    }
  }
  const render = (): Step => ({ ...media(TIGHTEN_RENDER_TYPE, [["edl", "json"]], "clip", { output: "video" }), hands: [["video", "clip"], ["video", "clip"]] })
  const script = (): Step => ({
    type: "generate-script", reads: [["prompt", "words"]], settings: repeated(), hands: [["images", "words"], ["images", "words"], [null, "words"]],
    makes: () => ({ generatedScript: { scenes: times(upTo(MOST_ITEMS), (i) => ({ imagePrompt: `scene ${i}` })) } }),
  })
  const text = (): Step => ({ type: "llm-chat", reads: [["prompt", "words"]], settings: repeated(), hands: [["text", "words"], ["items", "words"]], makes: () => ({ generatedText: words(upTo(MOST_ITEMS)).join(SPLIT_MARK) }) })
  const splitText = (): Step => ({
    type: "split-text", reads: [["in", "words"]], hands: [[null, "words"]], findsAgain: true,
    makes: () => { const parts = words(upTo(MOST_ITEMS)); return { splitResults: parts, __listResults: parts } },
  })
  const joined = (): Step => ({ type: "combine-text", reads: [["in", "words"], ["in", "words"]], hands: [[null, "words"]], makes: () => ({ combinedText: "joined words" }) })
  const router = (): Step => ({ type: "router", reads: [["in", pick(["picture", "words"])], ["variables", "words"]], hands: [], makes: () => ({}) })
  const best = (): Step => ({ type: "reduce", reads: [["in", "words"]], hands: [[null, "words"]], makes: () => ({ result: "the best" }) })

  const STEPS: ReadonlyArray<() => Step> = [
    () => media("generate-image", [["prompt", "words"], ["references", "picture"]], "picture", { ...models(), ...repeated() }),
    () => media("generate-image", [["prompt", "words"]], "picture", { ...models(), ...repeated() }),
    () => media("modify-image", [["image", "picture"]], "picture"),
    () => media("image-to-video", [["image", "picture"], ["prompt", "words"]], "clip", repeated()),
    () => media("trim-video", [["in", "clip"]], "clip"),
    () => media("combine-videos", [["in", "clip"], ["in", "clip"]], "clip"),
    () => media("text-to-speech", [["prompt", "words"]], "sound", repeated()),
    () => media("trim-audio", [["in", "sound"]], "sound"),
    ideas, clips, posts, records, scrape, data, data, transcript, shots, operator, field, field, processed,
    layers, cutouts, cameras, render, script, text, splitText, joined, router, best,
  ]

  /** Adds a step after the outputs it reads, and hands its own on. */
  const outputsOf = ({ type, reads, hands, settings = {}, makes, holds = makes, findsAgain }: Step, parentId?: string): RunOutput[] => {
    const into = reads.flatMap(([input, medium]) => (chance(0.85) ? [[output(medium), input] as const] : []))
    const held = chance(0.5) ? holds() : undefined
    const id = add(type, { ...settings, ...held, ...(chance(0.04) && { skipped: true }) }, parentId)
    for (const [from, input] of into) connect(from, id, input)
    made[id] = (findsAgain && chance(0.5) && held) || makes()
    const mine = hands.map(([pip, medium]) => ({ id, pip, medium }))
    outputs.push(...mine)
    return mine
  }

  /** A recording cut into chunks: as many as its length allows, on the output for its kind. */
  const chunks = (): void => {
    const [medium, input, field, extension] = pick([["clip", "video", "generatedVideoUrls", "mp4"], ["sound", "audio", "generatedAudioUrls", "mp3"]] as const)
    const recording = upload(medium)
    const parts = Math.ceil((nodes.find(({ id }) => id === recording.id)!.data.durationSeconds as number) / CHUNK_SEC)
    const linksOf = (count: number) => ({ [field]: times(count, () => link(extension)) })
    const id = add("split-media", { chunkDuration: CHUNK_SEC, ...(chance(0.5) && linksOf(upTo(MOST_ITEMS))) })
    connect(recording, id, input, {})
    made[id] = linksOf(parts)
    outputs.push({ id, pip: input, medium })
  }
  /** A List that a wire fills a column of, whose other column is typed or blank; with the rows it holds from the last run. */
  const filledList = (): void => {
    const [medium, input, at] = pick([["picture", "c1_in", 0], ["words", "c2_in", 1], ["json", "c2_in", 1]] as const)
    const from = output(medium)
    const rows = times(upTo(MOST_ITEMS), (i) => (at === 0 ? ["", chance(0.4) ? `words ${i}` : ""] : [chance(0.4) ? link("png") : "", ""]))
    const id = add("list", { columns: COLUMNS, rows })
    connect(from, id, input)
    outputs.push({ id, pip: "c1", medium: "picture" }, { id, pip: "c2", medium: "words" })
  }
  /** A Text Prompt that a list or two fill in. */
  const filledText = (): void => {
    const from = times(upTo(2), () => output("words"))
    const id = add("text-prompt", { text: "a fox" })
    for (const each of from) connect(each, id, "variables")
    outputs.push({ id, pip: null, medium: "words" })
  }
  const PIPS = { picture: "out-image", clip: "out-video", words: "out-text" } as const
  const members = (): void => {
    const kinds = times(upTo(MOST_ITEMS), () => pick(["picture", "picture", "clip", "words"] as const))
    const group = chance(0.4)
    const from = group ? [] : kinds.map((medium) => output(medium))
    const id = add(group ? "group" : "collect", {})
    for (const each of from) connect(each, id, "in", {})
    if (group) for (const medium of kinds) {
      if (medium === "words") add("text-prompt", { text: chance(0.8) ? "a fox" : "" }, id)
      else if (medium === "clip") add("upload-video", chance(0.8) ? { url: link("mp4") } : {}, id)
      else if (chance(0.5)) add("upload-image", chance(0.8) ? { url: link("png") } : {}, id)
      else outputsOf(media("generate-image", [["prompt", "words"]], "picture", repeated()), id)
    }
    for (const medium of new Set(kinds)) outputs.push({ id, pip: PIPS[medium], medium })
  }

  for (let i = 1 + upTo(most - 1); i > 0; i--) {
    if (chance(0.72)) outputsOf(pick(STEPS)())
    else pick([filledList, filledList, filledText, members, chunks])()
  }
  return { nodes, wires, made, pips: outputs }
}
