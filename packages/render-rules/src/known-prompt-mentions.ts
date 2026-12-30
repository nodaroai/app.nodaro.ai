/**
 * What the prompts mention that an image or a video may run with, as far as its
 * graph says them before the run: a price counts the pictures of the characters
 * and the places a prompt mentions. The words around a mention say nothing about
 * the price, so none of them is kept.
 *
 * What is wired to a node is read together with what is typed in it. An image
 * run may also have one of the texts alone, and it sends more pictures of a place
 * that its prompt does not mention: so each text that can stand in place of the
 * others is a prompt here too. The texts behind a text, and those a text names
 * (`{Story}`), may or may not stand in what it says: it is read both with them
 * and without. One prompt per row of the Lists read, a shorter List starting
 * over; words nobody can know before the run are an empty one. Asked of the run
 * on one row, each List says what it has in that row alone.
 */
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { PASSTHROUGH_TYPES, resolveEffectiveSourceType } from "@nodaro/shared/entities"
import { readPromptAffixes } from "@nodaro/shared/nodes"
import { extractReferencedLabels, fanOutTextFeedsPrompt, isFanOutUrlItem, liveRowColumn, referenceModalityForHandle, type SelectorFields } from "@nodaro/shared/workflow"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { membersOf, nodesOf, oncePerGraph, wiresInto } from "./graph-index"
import { outputMedium } from "./output-medium"
import { placedByName, promptNameOf, promptWiresLeftOut } from "./prompt-wires"
import { savedListRows } from "./saved-string-list"
import { savedScenes, scenesOnWire } from "./script-scenes"
import { namesTooManyToWrite } from "./selected-count"
import { hasText, runsEachItem } from "./video-start-rows"

/** The most characters of mentions that are made for a node, a prompt for every row of its Lists: past them, all it may mention stands in one prompt. */
const MADE_AT_MOST = 200_000

/**
 * A mention with all that follows its number (`@maya:1:smile`), and one that a
 * text named in it completes (`@maya:1:{Mood}`) or begins (`{Hero}:smile`).
 */
const MENTION = /(?:@|\{[^{}]{1,200}\}(?=:[a-z0-9{]))(?:[a-z0-9:/~-]|\{[^{}]{1,200}\})+/g
const isMention = (token: string): boolean => /^@[a-z][a-z0-9-]*:\d/.test(token) || token.includes("{")

/** What a component's run is given on a port of its Sub-workflow Input; an empty port reads another of them. */
function givenOnPort({ __injectedPortValues: values }: NodeData, port: string | null | undefined): readonly unknown[] {
  if (typeof values !== "object" || values === null) return []
  const own = (values as NodeData)[port ?? ""]
  return hasText(own) ? [own] : Object.values(values)
}

/** What a text says, for a price: its mentions, one a line, and the nodes it names. */
interface Said {
  readonly mentions: string
  readonly names: readonly string[]
}

/** The same of a List's column: its mentions row by row, and what all rows say together. `filled`: how many of its rows are not blank. */
interface Column {
  readonly rows: readonly string[]
  readonly all: Said
  readonly filled: number
}

/** The texts of the prompts a node runs with: what each says, and what it says of the Lists, a row each. */
interface Prompts {
  readonly always: readonly string[]
  readonly columns: readonly Column[]
}

type Pip = Pick<FanOutGraphEdge, "source" | "sourceHandle" | "data">
/** What a wire gives the run that is asked about (`RunCounter.valueOnWire`, on its row). */
export type ValueInRun = (wire: FanOutGraphEdge) => string | undefined
const isDrawn = (wire: Pip | FanOutGraphEdge): wire is FanOutGraphEdge => "target" in wire
type NodeData = Readonly<Record<string, unknown>>
const dataOf = (node: EstimateGraphNode): NodeData => (node.data as NodeData | null | undefined) ?? {}

const joined = (texts: Iterable<string>): string => [...new Set(texts)].filter(hasText).join("\n")

/** What a text mentions, one a line. */
export function mentionsIn(text: string): string {
  // After a letter or a digit (`me@home:1`) it is no mention.
  const mentions = [...text.matchAll(MENTION)].filter(({ 0: token, index }) => isMention(token) && !/[a-zA-Z0-9]@/.test(text.slice(Math.max(index - 1, 0), index + 1)))
  return joined(mentions.map(([token]) => token))
}

const saidIn = (text: string): Said => ({ mentions: mentionsIn(text), names: [...extractReferencedLabels(text)] })

function columnOf(cells: readonly unknown[]): Column | undefined {
  // A List of pictures says nothing.
  if (!cells.some((cell) => hasText(cell) && !isFanOutUrlItem(cell))) return undefined
  const rows = cells.map((cell) => saidIn(hasText(cell) ? cell : ""))
  return {
    rows: rows.map(({ mentions }) => mentions),
    all: { mentions: joined(rows.map(({ mentions }) => mentions)), names: [...new Set(rows.flatMap(({ names }) => names))] },
    filled: cells.filter(hasText).length,
  }
}

/** The cells of one column of a List, or of the older kind that holds one text, an item per line. */
function cellsOf(data: NodeData, pip: string | null | undefined): readonly unknown[] {
  const columns: readonly unknown[] = Array.isArray(data.columns) ? data.columns : []
  const named = columns.findIndex((column) => (column as { readonly handleId?: unknown } | null)?.handleId === pip)
  const rows = savedListRows(data.rows)
  return rows.length === 0 && typeof data.items === "string" ? data.items.split("\n") : liveRowColumn(rows, Math.max(named, 0))
}

/** The texts of a graph, each read once: every image node of a canvas may be wired to one long story, or to one List. */
interface GraphTexts {
  readonly texts: Map<string, Said>
  readonly columns: Map<string, Column | undefined>
}
const textsOf = oncePerGraph((_: readonly EstimateGraphNode[]): GraphTexts => ({ texts: new Map(), columns: new Map() }))

/** What a text of a graph mentions and the nodes it names, each text scanned once for all who ask. Undefined, with nothing scanned, for a new one longer than `atMost`. */
export function mentionsRead(nodes: readonly EstimateGraphNode[], text: string, atMost: number): (Said & { readonly scanned: number }) | undefined {
  const known = textsOf(nodes).texts.get(text)
  if (known) return { ...known, scanned: 0 }
  return text.length > atMost ? undefined : { ...readerOf(nodes).said(text), scanned: text.length }
}

function readerOf(nodes: readonly EstimateGraphNode[]) {
  const known = textsOf(nodes)
  return {
    said: (text: string): Said => {
      const said = known.texts.get(text) ?? saidIn(text)
      known.texts.set(text, said)
      return said
    },
    /** What a node hands on as rows: a List, the parts a Split Text has made, or the scenes of a script that the wire picks. */
    column: ({ id, type, data }: EstimateGraphNode, { sourceHandle: pip, data: picks }: Omit<Pip, "source">): Column | undefined => {
      const isScript = type === "generate-script" && (pip ?? "images") === "images"
      if (!isScript && type !== "list" && type !== "split-text") return undefined
      const key = `${id} ${pip ?? ""} ${isScript ? JSON.stringify(picks ?? {}) : ""}`
      if (!known.columns.has(key)) {
        const saved = dataOf({ id, type, data })
        const cells = () => {
          if (type === "list") return cellsOf(saved, pip)
          if (!isScript) return Array.isArray(saved.splitResults) ? saved.splitResults : []
          const scenes = savedScenes(saved)
          // Each scene once says all that a pick of very many names does.
          return (namesTooManyToWrite(scenes.length, (picks ?? undefined) as SelectorFields | undefined) ? scenes : scenesOnWire(scenes, { data: picks })).map((scene) => (scene as { readonly imagePrompt?: unknown } | null)?.imagePrompt)
        }
        known.columns.set(key, columnOf(cells()))
      }
      return known.columns.get(key)
    },
  }
}

/** The nodes that hand on what stands in them or is wired to them. */
const HANDS_ON: ReadonlySet<string> = new Set(["group", "collect", "router", "preview"])
const NOT_WORDS: ReadonlySet<string> = new Set(["image", "video", "audio"])

/** Whether a node hands on words of its own on this output: not one that makes a picture, a clip or a sound, nor a picker, whose choice mentions nothing. */
export function bringsWords({ type: made, data }: Pick<EstimateGraphNode, "type" | "data">, pip: string | null | undefined): boolean {
  const type = resolveEffectiveSourceType(made, pip)
  return HANDS_ON.has(type) || PASSTHROUGH_TYPES.has(type) || !(PARAMETER_NODE_TYPES.has(type) || NOT_WORDS.has(outputMedium({ type, data }, pip)))
}

/** The inputs where words are not the prompt: the negative one, and those that take a picture, a clip or a sound. */
const bringsNoPrompt = (input: string | null | undefined): boolean => input === "negative" || input === "image" || referenceModalityForHandle(input) !== null

/** The most nodes, wires and names that are read for the prompts of one estimate's nodes, all their rows together. */
const WALKED_AT_MOST = 3_000_000
/** What is left of them to one estimate. */
export interface PromptWalks {
  left: number
}
export const walksOfOneEstimate = (): PromptWalks => ({ left: WALKED_AT_MOST })
/** As many characters cost as much to go through as one wire. */
const CHARACTERS_A_STEP = 256
/** And as many that are put together to a prompt. */
const WRITTEN_A_STEP = 32
const stepsIn = ({ length }: string): number => Math.floor(length / CHARACTERS_A_STEP)

/** The nodes a run of `node` can name in its prompt, by their name: all that lead to it, by any wire. */
function ancestorsByName(node: EstimateGraphNode, nodes: readonly EstimateGraphNode[], edges: readonly FanOutGraphEdge[], walks: PromptWalks): ReadonlyMap<string, readonly string[]> {
  const nodeOf = nodesOf(nodes)
  const into = wiresInto(edges)
  const byName = new Map<string, string[]>()
  const met = new Set([node.id])
  // The set grows while it is walked.
  for (const id of met) {
    walks.left -= 1 + into(id).length
    if (walks.left < 0) break
    const source = id === node.id ? undefined : nodeOf(id)
    const name = source ? promptNameOf(source) : ""
    const ofName = byName.get(name)
    if (ofName) ofName.push(id)
    else byName.set(name, [id])
    for (const wire of into(id)) met.add(wire.source)
  }
  return byName
}

/** Each prompt once. A run never sends more pictures than for all its node may mention in one prompt, or for none. */
function promptsOf(groups: readonly Prompts[], spend: (steps: number) => unknown): string[] {
  const everything = () => ["", joined(groups.flatMap(({ always, columns }) => [...always, ...columns.map(({ all }) => all.mentions)]))]
  const made = new Set<string>()
  let length = 0
  const finish = (prompts: string[]) => {
    spend(length / WRITTEN_A_STEP)
    return prompts
  }
  for (const { always, columns } of groups) {
    const longest = columns.reduce((most, { rows }) => Math.max(most, rows.length), 1)
    const said = new Set<string>()
    for (let row = 0; row < longest; row++) {
      const cells = columns.map(({ rows }) => rows[row % rows.length] ?? "")
      length += cells.reduce((sum, cell) => sum + cell.length, 1 + cells.length)
      if (length > MADE_AT_MOST) return finish(everything())
      said.add(joined(cells))
    }
    const alwaysLength = always.reduce((sum, text) => sum + text.length, 1)
    for (const rows of said) {
      length += alwaysLength + rows.length
      if (length > MADE_AT_MOST) return finish(everything())
      made.add(joined([...always, rows]))
    }
  }
  return finish([...made])
}

/** `inRun`: of the run on one row only, by what its wires give it. */
export const knownPromptMentions = (node: EstimateGraphNode, nodes: readonly EstimateGraphNode[], edges: readonly FanOutGraphEdge[], inRun?: ValueInRun): string[] =>
  promptMentionsWithin(node, nodes, edges, inRun, { left: Infinity }) ?? []

/** `knownPromptMentions` for a graph of any size: undefined once more was read than `walks` has left, for a run that may then mention anything. */
export function promptMentionsWithin(
  node: EstimateGraphNode,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  inRun: ValueInRun | undefined,
  walks: PromptWalks,
): string[] | undefined {
  /** Each step is counted before it is taken, whatever leads to it. */
  const spend = (steps: number): boolean => {
    walks.left -= steps
    return walks.left >= 0
  }
  if (!spend(1 + wiresInto(edges)(node.id).length)) return undefined
  const membersIn = membersOf(nodes)
  const nodeOf = nodesOf(nodes)
  const into = wiresInto(edges)
  const graph = readerOf(nodes)
  const said = (...texts: readonly unknown[]): Said[] => texts.filter(hasText).map(graph.said)
  /** The wires that are read in another mode than they are drawn with, by how they are read. */
  const drawn = new Map<Pip, Pip>()
  /** The rows a wire hands on: the one of the run that is asked about, or all. */
  const columnOn = (source: EstimateGraphNode, wire: Pip | FanOutGraphEdge): Column | undefined => {
    const column = graph.column(source, wire)
    const asDrawn = drawn.get(wire) ?? wire
    const value = column && inRun && isDrawn(asDrawn) ? inRun(asDrawn) : undefined
    if (!column || value === undefined) return column
    const text = graph.said(value)
    return { rows: [text.mentions], all: text, filled: hasText(value) ? 1 : 0 }
  }
  let byName: ReadonlyMap<string, readonly string[]> | undefined
  const named = (name: string): readonly string[] => {
    byName ??= ancestorsByName(node, nodes, edges, walks)
    // The browser tells two nodes of one name apart as `Story` and `Story (2)`.
    return [name, name.replace(/ \(\d+\)$/, "")].flatMap((one) => byName?.get(one) ?? [])
  }

  /** The prompts made of these texts and of what the wires bring; with `behind`, of what is wired to those and named in them too. */
  const read = (own: readonly Said[], wires: readonly Pip[], behind: boolean): Prompts & { readonly isKnown: boolean } => {
    const always: string[] = []
    const columns: Column[] = []
    // The list grows while it is walked.
    const toRead: Pip[] = []
    const add = (pips: readonly Pip[]) => { if (spend(pips.length)) for (const pip of pips) toRead.push(pip) }
    add(wires)
    const names = new Set<string>()
    const follow = (texts: Said) => {
      if (!behind) return
      for (const name of texts.names) {
        if (names.has(name)) continue
        names.add(name)
        // Two spellings of one name lead to the same nodes, and each is looked up.
        add(spend(1) ? named(name).map((source) => ({ source, data: { outputMode: "all" } })) : [])
      }
    }
    const say = (text: Said) => { spend(1 + text.names.length + stepsIn(text.mentions)); always.push(text.mentions); follow(text) }
    const sayRows = (column: Column) => { spend(1 + column.all.names.length + stepsIn(column.all.mentions)); columns.push(column); follow(column.all) }
    own.forEach(say)

    let isKnown = false
    const met = new Set<string>()
    const metRows = new Set<string>()
    const metPorts = new Set<string>()
    for (const wire of toRead) {
      if (walks.left < 0) break
      const { source: id, sourceHandle, data } = wire
      const source = nodeOf(id)
      if (!source || !bringsWords(source, sourceHandle)) continue
      const isWhole = (data as { readonly outputMode?: unknown } | null | undefined)?.outputMode === "all"
      const column = isWhole ? graph.column(source, wire) : columnOn(source, wire)
      const pip = `${id} ${sourceHandle ?? ""} ${JSON.stringify(data ?? {})}`
      spend(stepsIn(pip))
      if (column && !metRows.has(pip)) (isWhole ? say(column.all) : sayRows(column))
      metRows.add(pip)
      isKnown ||= column !== undefined
      if (source.type === "sub-workflow-input" && !metPorts.has(pip)) {
        const words = said(...givenOnPort(dataOf(source), sourceHandle))
        words.forEach(say)
        isKnown ||= words.length > 0
      }
      metPorts.add(pip)
      if (met.has(id)) continue
      met.add(id)
      const handsOn = HANDS_ON.has(source.type ?? "")
      const { text, combinedText, generatedText } = dataOf(source)
      const written = handsOn ? [] : said(text, combinedText, generatedText)
      written.forEach(say)
      isKnown ||= written.length > 0
      if (source.type === "group") add(membersIn(id).map((source) => ({ source })))
      if (handsOn || behind) add(into(id))
    }
    return { always, columns, isKnown }
  }
  const isScenes = ({ source, sourceHandle }: Pip) => sourceHandle === "images" && nodeOf(source)?.type === "generate-script"
  /** Whatever the mode of its wire, a script's scenes make a run each, or their prompts stand together in one. */
  const withScenes = (wires: readonly Pip[], outputMode: "each" | "all") =>
    wires.map((wire) => {
      if (!isScenes(wire)) return wire
      const read = { ...wire, data: { ...(wire.data as object | null | undefined), outputMode } }
      drawn.set(read, wire)
      return read
    })
  const bothWays = (own: readonly Said[], wires: readonly Pip[]) =>
    (wires.some(isScenes) ? [withScenes(wires, "each"), withScenes(wires, "all")] : [wires]).flatMap((brought) => [read(own, brought, false), read(own, brought, true)])

  const data = dataOf(node)
  // An older video holds what is typed in it as its motion.
  const typed = [data.prompt, data.motionPrompt].find(hasText)
  const { prefix, suffix } = readPromptAffixes(data)
  const affixes = said(prefix, suffix)
  const isPlaced = placedByName(node)
  const leavesOut = promptWiresLeftOut(node)
  const wired = into(node.id)
  const runsNode = (wire: FanOutGraphEdge) => runsEachItem(wire, nodeOf(wire.source) ?? {})
  const wires = wired.flatMap((wire) => {
    const source = nodeOf(wire.source)
    if (!source) return []
    // The words of a list that runs the node are its prompt from an input for pictures too, and whatever the prompt leaves out.
    if (bringsNoPrompt(wire.targetHandle) && !isScenes(wire) && !(runsNode(wire) && fanOutTextFeedsPrompt(node.type, wire.targetHandle))) return []
    const isLeftOut = leavesOut(wire.targetHandle, source)
    return isLeftOut && !isPlaced(source) && !runsNode(wire) ? [] : [{ wire, source, isLeftOut }]
  })
  const edits = node.type === "modify-image"
  const draws = node.type === "generate-image"
  const runners = wired.filter(runsNode)
  const words = wires.filter(({ wire, source }) => bringsWords(source, wire.sourceHandle))
  const brought = words.map(({ wire, source, isLeftOut }): { readonly prompts: readonly Prompts[]; readonly replaces: boolean; readonly isKnown: boolean; readonly isItem: boolean } => {
    const prompts = bothWays(affixes, [wire])
    if (!prompts.some(({ isKnown }) => isKnown)) return { prompts: [{ always: [], columns: [] }], replaces: false, isKnown: false, isItem: false }
    const { filled } = graph.column(source, wire) ?? { filled: Infinity }
    const own = columnOn(source, wire)
    // A row with a blank cell runs with what is typed, where another list has it run.
    const isInEachRun = !own || own.filled >= own.rows.length || !runners.some((other) => other !== wire)
    // A Modify Image reads a wired text in place of its own, a Generate Image only an item of a list it runs on.
    const isItem = (runsNode(wire) || isScenes(wire)) && filled > 1
    return { prompts: edits || (draws && isItem) ? prompts : [], replaces: !isLeftOut && !bringsNoPrompt(wire.targetHandle) && isInEachRun, isKnown: true, isItem: isItem && runsNode(wire) }
  })
  // The prompt may be filled in from a node that no wire of it names.
  const { sourceNodeId: filledFrom } = ((data.fieldMappings ?? {}) as { readonly prompt?: { readonly sourceNodeId?: unknown } }).prompt ?? {}
  const filling: Pip[] = typeof filledFrom === "string" ? [{ source: filledFrom, data: { outputMode: "all" } }] : []
  const own = said(prefix, typed, suffix)
  /** What stands there of its own: the typed text, or none of it where another node fills the prompt in. */
  const standing = filling.length > 0 && (edits || draws) ? [own, affixes] : [own]
  /** What is read beside it: all that is wired, and each text by itself, for of several a Generate Image reads the last. */
  const beside: ReadonlyArray<readonly Pip[]> = [wires.map(({ wire }) => wire), ...(draws && words.length > 1 ? words.map(({ wire }) => [wire]) : [])]
  // In the one run that is asked about, the only text a Generate Image is wired to is its prompt where that is the item of a list.
  const [told, ...further] = brought.filter(({ isKnown }) => isKnown)
  const isItsPrompt = inRun !== undefined && draws && filling.length === 0 && further.length === 0 && told?.isItem === true && told.replaces
  const together = isItsPrompt || (edits && brought.some(({ replaces }) => replaces)) ? [] : standing.flatMap((texts) => beside.flatMap((wiredTo) => bothWays(texts, [...wiredTo, ...filling])))
  if (walks.left < 0) return undefined
  return promptsOf([...brought.flatMap(({ prompts }) => prompts), ...together], spend)
}

/**
 * `knownPromptMentions` for the runs of a node, each on its row. Rows that say the same are read once. Undefined for a run
 * past what one estimate walks, which may mention anything.
 */
export function promptMentionsByRow(
  node: EstimateGraphNode,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  valueOnWire: (wire: FanOutGraphEdge, row: number) => string | undefined,
  walks: PromptWalks,
): (row: number | undefined) => readonly string[] | undefined {
  const { said } = readerOf(nodes)
  const saying = (value: string | undefined): unknown => (value === undefined ? null : hasText(value) ? said(value) : "")
  const read = (inRun?: ValueInRun) => promptMentionsWithin(node, nodes, edges, inRun, walks)
  // What a prompt mentions follows from what the wires that were asked about say.
  const asked = new Set<FanOutGraphEdge>()
  const bySaid = new Map<string, readonly string[]>()
  const keyOf = (row: number) => JSON.stringify([...asked].map((wire) => saying(valueOnWire(wire, row))))
  return (row) => {
    if (row === undefined) return read()
    const known = bySaid.get(keyOf(row))
    if (known) return known
    const wiresKnown = asked.size
    const mentions = read((wire) => {
      asked.add(wire)
      return valueOnWire(wire, row)
    })
    // Another wire tells the rows read before apart as well.
    if (asked.size > wiresKnown) bySaid.clear()
    if (mentions) bySaid.set(keyOf(row), mentions)
    return mentions
  }
}
