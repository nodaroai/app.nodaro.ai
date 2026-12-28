/**
 * Random graphs that end in one Generate Video node, for the two tests that
 * hold what a price reads off a graph (`videoRunsOf`) to what each run engine
 * then sends: video-run-start.test.ts on the server and
 * video-run-start-parity.test.ts in the editor. A seed always builds the same
 * graph, so a failure names its seed.
 *
 * The parts are the ones the two readings can part on: Lists typed and filled
 * by a wire (their older `in` one too), with rows left blank; wires that pick an
 * item or some rows of a list, or that name no column; the nodes that hold a
 * list, on their own and through a Text Prompt; batches in which a picture
 * failed; the outputs that hand on pictures of their own (a sheet, a site's
 * stills, the layers of a picture, a sub-workflow's port, a Preview); Groups and
 * Collects; Teleports, live and frozen; and a video whose prompt leaves a wire
 * out.
 */

export interface StartGraphNode {
  readonly id: string
  readonly type: string
  readonly data: Record<string, unknown>
  readonly parentId?: string
}

export interface StartGraphWire {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly sourceHandle: string | null
  readonly targetHandle: string | null
  readonly data?: Record<string, unknown>
}

export interface StartGraph {
  readonly nodes: readonly StartGraphNode[]
  readonly wires: readonly StartGraphWire[]
  /** What a run of every node writes into the ones that make something. */
  readonly made: Readonly<Record<string, Record<string, unknown>>>
}

export interface RandomStartGraph extends StartGraph {
  /** Whether a scraped picture is wired to Image References, where the two engines put it in different places. */
  readonly scrapedReference: boolean
}

/** The video node every graph ends in. */
export const VIDEO_ID = "video"

/** What is set on a wire: its mode, and the rows it picks. */
type WireSet = Readonly<Record<string, unknown>>

/** One output of a node: where a wire can leave from. */
interface Output {
  readonly id: string
  readonly pip: string | null
}

const VIDEO_INPUTS = ["startFrame", "endFrame", "imageReferences", "prompt", "assets", null] as const
/** The most rows a List or a batch gets; a list the run writes is given as many, so it reaches every row beside it. */
const MOST_ROWS = 4

/** Mulberry32: a small seeded generator, the same numbers on every machine. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function randomStartGraph(seed: number): RandomStartGraph {
  const random = seeded(seed)
  const chance = (odds: number): boolean => random() < odds
  const upTo = (most: number): number => 1 + Math.floor(random() * most)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T

  const nodes: StartGraphNode[] = []
  const wires: StartGraphWire[] = []
  const made: Record<string, Record<string, unknown>> = {}
  let scrapedReference = false
  let links = 0
  const link = (): string => `https://cdn.example.com/${++links}.png`
  const pictures = (count: number, blank = 0): string[] => Array.from({ length: count }, () => (chance(blank) ? "" : link()))
  const words = (count: number, blank = 0): string[] => Array.from({ length: count }, (_, i) => (chance(blank) ? "" : `words ${i}`))
  const add = (type: string, data: Record<string, unknown> = {}, parentId?: string): string => {
    const id = `n${nodes.length + 1}`
    nodes.push({ id, type, data: { label: `Node ${nodes.length + 1}`, ...data }, ...(parentId && { parentId }) })
    return id
  }
  const connect = (from: Output, target: string, targetHandle: string | null, set: WireSet = {}): void => {
    wires.push({ id: `w${wires.length + 1}`, source: from.id, target, sourceHandle: from.pip, targetHandle, ...(Object.keys(set).length > 0 && { data: set }) })
  }

  const typeOf = (output: Output): string => nodes.find((n) => n.id === output.id)!.type

  /** A node that makes its output: it holds one already, or not; a run of every node makes one. */
  const maker = (type: string, pip: string | null, result: () => Record<string, unknown>, settings: Record<string, unknown> = {}, held = chance(0.6)): Output => {
    const id = add(type, { ...settings, ...(held && result()) })
    made[id] = result()
    return { id, pip }
  }
  const resultOf = (url: string) => ({ generatedResults: [{ url }], generatedImageUrl: url })
  const batchOf = (rows: readonly string[]) => ({
    generatedResults: rows.filter(Boolean).map((url) => ({ url })),
    generatedImageUrl: rows.find(Boolean),
    __listResults: rows,
  })

  const image = (): Output => maker("generate-image", null, () => resultOf(link()))
  const upload = (): Output => ({ id: add("upload-image", chance(0.7) ? { url: link() } : {}), pip: null })

  /** A batch made before, in which some pictures failed; or an image that runs once per row of a List. */
  const batch = (): Output => {
    const rows = pictures(1 + upTo(MOST_ROWS - 1), 0.3)
    if (chance(0.5)) return maker("generate-image", null, () => resultOf(link()), rows.some(Boolean) ? batchOf(rows) : {}, false)
    const typed = words(rows.length)
    const id = add("generate-image", rows.some(Boolean) ? batchOf(rows) : {})
    connect({ id: list([typed.map(() => ""), typed]), pip: "c2" }, id, "prompt")
    made[id] = batchOf(pictures(typed.length))
    return { id, pip: null }
  }

  /** A field read off records, one of which may lack it: what it holds now, a run hands on again; one that holds nothing yet finds a value in every record. */
  const records = (rows: readonly string[]): Output => {
    const listOf = (cells: readonly string[]) => ({ extractedText: cells.filter(Boolean).join("\n"), outputType: "list", __listResults: cells.filter(Boolean), __alignedListResults: cells })
    const held = rows.some(Boolean)
    const id = add("extract-field", { outputType: "list", ...(held && listOf(rows)) })
    made[id] = listOf(held ? rows : pictures(MOST_ROWS))
    return { id, pip: null }
  }
  /** A node that makes a list of the lists wired to it, or a text split into one: the same again when it runs again, a few items when it holds none yet. */
  const listNode = (rows: readonly string[]): Output => {
    const type = pick(["merge-lists", "filter-list", "sort-list", "deduplicate", "selector", "split-text"])
    const listOf = (items: readonly string[]) =>
      type === "selector" ? { pickedResults: items, restResults: [] } : { [type === "split-text" ? "splitResults" : "listResults"]: items, __listResults: items }
    const items = rows.filter(Boolean)
    const held = items.length > 0 && chance(0.8)
    const id = add(type, held ? listOf(items) : {})
    made[id] = listOf(held ? items : pictures(MOST_ROWS))
    return { id, pip: type === "selector" ? "picked" : null }
  }

  const list = (columns: readonly [readonly string[], readonly string[]]): string =>
    add("list", {
      columns: [{ id: "c1", handleId: "c1", name: "Picture", type: "image-url" }, { id: "c2", handleId: "c2", name: "Words", type: "text" }],
      rows: columns[0].map((cell, row) => [cell, columns[1][row] ?? ""]),
    })
  const typedList = (): string => {
    const rows = upTo(MOST_ROWS)
    return list([pictures(rows, 0.3), words(rows, 0.2)])
  }
  /** A List whose picture column a wire fills (no cell is typed under a wire: a run empties the ones it filled last), its words typed or filled the same way. The older `in` wire fills both. */
  const filledList = (): string => {
    const typed = chance(0.6)
    const cells = typed ? words(upTo(MOST_ROWS), 0.2) : [""]
    const id = list([cells.map(() => ""), cells])
    const rows = upTo(MOST_ROWS)
    const from = chance(0.4) ? records(pictures(rows, 0.3)) : pick(COLUMN_SOURCES)()
    connect(throughTeleport(from), id, chance(0.2) ? "in" : "c1_in", chance(0.2) ? { ...pick([ITEM, SECOND, SELECTED]), ...rowsPicked() } : rowsPicked())
    if (!typed) connect(records(words(rows)), id, "c2_in")
    return id
  }
  /** A List as it was before it had columns: a text, an item per line. */
  const oldestList = (): string => add("list", { items: pictures(upTo(MOST_ROWS)).join("\n") })
  /** The rows a wire picks of its list: all of them most often, else a range, or their numbers, in any order and more than once. */
  const rowsPicked = (): WireSet =>
    chance(0.85) ? {}
      : chance(0.5) ? { selectorMode: "range", rangeFrom: pick(["1", "2"]), rangeTo: pick(["1", "2", "last"]) }
      : { selectorMode: "list", listExpression: pick(["1,2", "2,1", "1,1", "2", "last"]) }

  const layers = (): Output => {
    const most = upTo(MOST_ROWS)
    const result = (count: number) => ({ ...resultOf(link()), generatedLayerUrls: pictures(count) })
    const id = add("split-into-layers", { maxLayers: most, ...(chance(0.6) && result(upTo(most))) })
    made[id] = result(most)
    return { id, pip: "layers" }
  }
  /** The stills of a site: as many again when it is captured again. */
  const stills = (): Output => {
    const count = upTo(3)
    const capture = (urls: readonly string[]) => ({ generatedJson: { stills: urls.map((url, index) => ({ url, index })) }, __listResults: urls })
    return maker("site-capture", "image", () => capture(pictures(count)))
  }
  const sheet = (): Output => maker("reference-sheet", pick(["sheet", "panels"]), () => ({ ...resultOf(link()), panelUrls: pictures(2) }))
  const port = (): Output => maker("sub-workflow", "out_1", () => ({ outputResults: { "1": link() } }), { routeSnapshot: { outputPorts: [{ id: "1", name: "Picture", mediaType: "image" }] } })
  const creator = (): Output => maker("ugc-creator", "image", () => ({ ugcOutputs: { image: link() } }))
  const mask = (): Output => maker("generate-mask", "mask", () => ({ generatedMaskUrl: link() }))
  const scraped = (): Output => maker(pick(["meta-ads-scrape", "instagram-scrape"]), "image", () => ({ generatedJson: Array.from({ length: upTo(2) }, () => ({ images: [link()] })) }))
  const portrait = (): Output => maker("character", "image", () => ({ sourceImageUrl: link() }), { characterName: "Dana" })
  /** A scene is made outside the workflow: no run writes into it. */
  const scene = (): Output => ({ id: add("scene", chance(0.6) ? { last_frame: { url: link() } } : {}), pip: "last_frame" })
  /** The picture a Preview showed last. */
  const preview = (): Output => ({ id: add("preview", chance(0.7) ? { previewItems: [{ id: "1", type: "image", value: link(), visible: true }] } : {}), pip: null })
  /** The first frames of a cut list, which its run saves only with Frames on. */
  const cuts = (): Output => {
    const frames = chance(0.5)
    const result = frames ? { generatedJson: { shots: [] }, generatedFirstFrames: pictures(2) } : { generatedJson: { shots: [] } }
    const id = add("shot-cuts", { frames, ...(chance(0.5) && result) })
    made[id] = result
    return { id, pip: "firstFrames" }
  }
  const members = (): Output => {
    if (chance(0.5)) {
      const id = add("group")
      for (let i = upTo(3); i > 0; i--) add("upload-image", chance(0.6) ? { url: link() } : {}, id)
      return { id, pip: "out-image" }
    }
    const id = add("collect")
    for (let i = upTo(3); i > 0; i--) connect(throughTeleport(pick([upload, image])()), id, "in")
    return { id, pip: "out-image" }
  }

  /** The same output, sometimes through a pair of Teleports or two, either half of which may be frozen. */
  const throughTeleport = (from: Output): Output => {
    let output = from
    for (let pairs = chance(0.25) ? upTo(2) : 0; pairs > 0; pairs--) {
      const frozen = () => (chance(0.3) ? { skipped: true } : {})
      const send = add("teleport-send", { channel: `ch${nodes.length}`, ...frozen() })
      const receive = add("teleport-receive", { channel: `ch${nodes.length}`, ...frozen() })
      connect(output, send, "in")
      connect({ id: send, pip: "out" }, receive, "in")
      output = { id: receive, pip: "out" }
    }
    return output
  }

  /** A picture of a List: of its column, or by a wire from before Lists had columns, which names none. */
  const typedColumn = (): Output => (chance(0.1) ? { id: oldestList(), pip: null } : { id: typedList(), pip: chance(0.85) ? "c1" : pick([null, "list"]) })
  const listOfPictures = (): Output => listNode(pictures(upTo(MOST_ROWS)))
  const COLUMN_SOURCES: ReadonlyArray<() => Output> = [
    upload, image, batch, cuts, port, creator, portrait, preview, scraped, typedColumn, typedColumn, layers, members, listOfPictures,
  ]
  const pictureColumn = (): Output => (chance(0.5) ? typedColumn() : { id: filledList(), pip: chance(0.9) ? "c1" : null })
  const PICTURE_SOURCES: ReadonlyArray<() => Output> = [
    upload, image, batch, sheet, port, creator, mask, scraped, portrait, scene, preview, layers, stills, members, listOfPictures,
    pictureColumn, pictureColumn, pictureColumn, () => records(pictures(upTo(MOST_ROWS), 0.3)),
  ]
  const wordColumn = (): Output => ({ id: chance(0.5) ? typedList() : filledList(), pip: "c2" })
  const listOfWords = (): Output => listNode(words(upTo(MOST_ROWS)))
  /** What Generate Text split its answer into: nothing yet, or a few items; a run writes as many as there can be rows. */
  const items = (): Output => {
    const id = add("llm-chat", { ...(chance(0.5) && { generatedText: words(upTo(3)).join("\n===NEXT===\n") }) })
    made[id] = { generatedText: words(MOST_ROWS).join("\n===NEXT===\n") }
    return { id, pip: "items" }
  }
  /** A Text Prompt, filled in by a list or two. */
  const text = (): Output => {
    const id = add("text-prompt", { text: "a fox" })
    for (let i = chance(0.6) ? upTo(2) : 0; i > 0; i--) connect(pick([wordColumn, listOfWords])(), id, "variables", { ...pick([{}, {}, EACH, SELECTED]), ...rowsPicked() })
    return { id, pip: null }
  }

  /** One wire into the video, in a mode its source can take. */
  const intoVideo = (from: Output, input: string | null): void => {
    const type = typeOf(from)
    connect(throughTeleport(from), VIDEO_ID, input, { ...pick(MODES[type] ?? [{}]), ...rowsPicked() })
    if ((type === "meta-ads-scrape" || type === "instagram-scrape") && input === "imageReferences") scrapedReference = true
  }

  for (let i = upTo(2); i > 0; i--) intoVideo(pick(PICTURE_SOURCES)(), pick(VIDEO_INPUTS))
  if (chance(0.6)) intoVideo(pick([wordColumn, wordColumn, items, text, text, listOfWords, () => records(words(upTo(MOST_ROWS)))])(), "prompt")
  // The two columns of one List, each on an input of its own.
  if (chance(0.4)) {
    const id = chance(0.5) ? typedList() : filledList()
    intoVideo({ id, pip: "c1" }, pick(["startFrame", "endFrame", "imageReferences"]))
    intoVideo({ id, pip: "c2" }, "prompt")
  }

  const named = pick(nodes).data.label as string
  const prompt = chance(0.15) ? `a fox, {${named}}` : "a fox in the snow"
  nodes.push({ id: VIDEO_ID, type: "generate-video", data: { label: "Clip", prompt, ...(chance(0.1) && { injectPrompt: false }) } })
  return { nodes, wires, made, scrapedReference }
}

/** The runs a video's lists make of it, of one model: what the dearest of them starts from (`VideoRunStart`), and how many there are. */
export interface RunsOfVideo {
  readonly start: "frame" | "images" | "text"
  readonly count: number
}
/** The same as a price reads them; `open` when a list nothing measures before the run may make more. */
export type QuotedRuns = RunsOfVideo & { readonly open: boolean }

/** One of them in a few signs, for a file that holds thousands: `f2` is two runs from a frame, `t1?` one from text that may be more. */
export const answerOf = ({ start, count, open }: QuotedRuns): string => `${start[0]}${count}${open ? "?" : ""}`

export const DEAREST_FIRST: ReadonlyArray<RunsOfVideo["start"]> = ["text", "images", "frame"]
/** Whether these runs start from no dearer than those. */
export const noDearer = (runs: RunsOfVideo, than: RunsOfVideo): boolean => DEAREST_FIRST.indexOf(runs.start) >= DEAREST_FIRST.indexOf(than.start)

/** One run of one graph whose requests are not the ones quoted. */
export interface RunDifference {
  readonly graph: RandomStartGraph
  readonly quoted: QuotedRuns
  readonly sent: RunsOfVideo
}

/** The differences a test knows of, by name, each with the ones it accounts for. */
export type NamedDifferences = Readonly<Record<string, (difference: RunDifference) => boolean>>

/** The names that account for a difference; none when the quote is the run's. */
export const namesOf = (named: NamedDifferences, difference: RunDifference): readonly string[] =>
  Object.keys(named).filter((name) => named[name]!(difference))

/** The modes a wire from these into a video can have (edge-mode-menu.ts; an agent may write any of them), the usual ones more often; every other source's wire has none here. */
const EACH = { outputMode: "each" }
const ITEM = { outputMode: "item:0" }
const SECOND = { outputMode: "item", itemIndex: "2" }
const SELECTED = { outputMode: "last" }
const BUNDLE = { outputMode: "all" }
const OF_A_LIST_NODE: readonly WireSet[] = [{}, {}, {}, EACH, ITEM, SECOND, SELECTED, BUNDLE]
const MODES: Readonly<Record<string, readonly WireSet[]>> = {
  "generate-image": [{}, EACH, EACH, ITEM, SECOND, SELECTED, BUNDLE],
  "site-capture": [{}, EACH, ITEM, SECOND, BUNDLE],
  "split-into-layers": [{}, {}, EACH, ITEM, SECOND, BUNDLE],
  "extract-field": [{}, {}, EACH, SELECTED, ITEM, SECOND, BUNDLE],
  list: [{}, {}, {}, {}, EACH, ITEM, SECOND, SELECTED, BUNDLE],
  group: [{}, {}, EACH, ITEM, BUNDLE],
  collect: [{}, {}, EACH, ITEM, BUNDLE],
  "merge-lists": OF_A_LIST_NODE,
  "filter-list": OF_A_LIST_NODE,
  "sort-list": OF_A_LIST_NODE,
  deduplicate: OF_A_LIST_NODE,
  selector: OF_A_LIST_NODE,
  "split-text": OF_A_LIST_NODE,
}
