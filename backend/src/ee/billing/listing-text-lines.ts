import { splitByLoopDelimiter } from "@nodaro/shared/workflow"
import type { EstimateEdge, EstimateNode } from "./credits.js"

/**
 * The texts that an app's user types and that fill a column of a List. The List
 * makes a row of each part of such a text (`splitByLoopDelimiter`: a line, unless
 * its creator chose another delimiter), and every row runs what the List feeds
 * once more. So a listing prices one more line as it prices one more item of a
 * List the user fills (credits.ts :: furtherItemsIn), and names the dearer:
 * {@link textsThatFillLists} finds the texts, {@link textLinesIn} is the graph
 * with so many lines in one.
 *
 * A text reaches a List by its own wire, or by way of another List. Not looked
 * for: one that comes through a node the run makes (a Combine Text), whose words
 * nothing knows before the run, and one in a Group or a Collect.
 */

/** A text of the user's by its lines. */
export interface TextLines {
  /** How many it holds: the rows it makes, in the List it makes the fewest of. */
  readonly held: number
  /** The most rows saved in a List it fills. A line past those alone is a row more there. */
  readonly rowsSaved: number
  /** The graph with so many lines in it, one at least: its own, then copies of its last. A line more is a row more in every List. */
  readonly withLines: (count: number) => ReadonlyArray<EstimateNode>
  /** What that graph holds in place of its own: the text, and each List it fills. */
  readonly written: (count: number) => ReadonlyMap<string, EstimateNode["data"]>
}

type ListNode = EstimateNode & { readonly id: string }

interface Column {
  readonly handleId?: unknown
  readonly type?: string
  readonly splitDelimiter?: string
}

const columnsOf = (list: EstimateNode): readonly Column[] =>
  (Array.isArray(list.data?.columns) ? list.data.columns : []).map((column) => (column ?? {}) as Column)

/** A column that a text fills; `from` is the one of another List it comes by way of. */
interface FilledColumn {
  readonly list: ListNode
  readonly handleId: string
  readonly from?: string
}

/** One input or output of a node. */
const pipOf = (nodeId: string, handle: string | null | undefined): string => JSON.stringify([nodeId, handle ?? ""])

/** Of one graph: the columns that a node's text fills, each once, one that another of them fills after it. */
function filledColumnsIn(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>): (textId: string) => readonly FilledColumn[] {
  const lists = nodes.filter((n): n is ListNode => n.type === "list" && Boolean(n.id))
  const listIds = new Set(lists.map(({ id }) => id))
  // A run reads the first wire on an input alone.
  const firstOn = new Map<string, EstimateEdge>()
  for (const e of edges) if (listIds.has(e.target) && !firstOn.has(pipOf(e.target, e.targetHandle))) firstOn.set(pipOf(e.target, e.targetHandle), e)
  /** By the node: the columns it fills, and the output it fills each from. */
  const filledBy = new Map<string, Array<FilledColumn & { readonly output: string }>>()
  for (const list of lists) {
    for (const { handleId } of columnsOf(list)) {
      if (typeof handleId !== "string" || !handleId) continue
      const wire = firstOn.get(pipOf(list.id, `${handleId}_in`)) ?? firstOn.get(pipOf(list.id, "in"))
      if (!wire?.source) continue
      const filled = filledBy.get(wire.source) ?? []
      filled.push({ list, handleId, output: pipOf(wire.source, wire.sourceHandle) })
      filledBy.set(wire.source, filled)
    }
  }
  return (textId) => {
    const filled = new Map<string, FilledColumn>()
    const behind: FilledColumn[] = [...(filledBy.get(textId) ?? [])]
    // It grows while it is walked, each column once: Lists may fill each other.
    for (const { list, handleId, from } of behind) {
      const column = pipOf(list.id, handleId)
      if (filled.has(column)) continue
      filled.set(column, { list, handleId, ...(from !== undefined && { from }) })
      for (const next of filledBy.get(list.id) ?? []) if (next.output === column) behind.push({ list: next.list, handleId: next.handleId, from: column })
    }
    return [...filled.values()]
  }
}

/** What stands for a line not written yet: the first of these that the List does not cut. */
const WORDS: readonly string[] = ["written in", "x", "y"]

/** The most characters a text is written out to: past it a line is a word in place of a copy of the last, or is not written. */
const TEXT_WRITTEN_AT_MOST = 1_000_000

/** The most ways in which the Lists of one text may cut it: of one that more of them cut each its own way no line is priced. */
const WAYS_CUT_AT_MOST = 16

/** The most rows that one text is written out to in Lists with rows of their own: past it such a List keeps those it has. */
const ROWS_WRITTEN_AT_MOST = 2_000_000

const cutBy = (list: ListNode, text: string): readonly string[] => splitByLoopDelimiter(text, columnsOf(list))

/** Lists of the same key cut a text alike. */
const wayOf = (list: ListNode): string => JSON.stringify(columnsOf(list).map(({ type, splitDelimiter }) => [type, splitDelimiter]))

/** What stands between two lines where a List cuts a text into its rows. Undefined where it keeps a text whole. */
function delimiterOf(list: ListNode): string | undefined {
  const word = WORDS.find((one) => cutBy(list, one).length === 1)
  if (word === undefined) return undefined
  return [...columnsOf(list).map(({ splitDelimiter }) => splitDelimiter), "\n"].find(
    (delimiter) => typeof delimiter === "string" && cutBy(list, `${word}${delimiter}${word}`).length === 2,
  )
}

const rowsOf = (data: EstimateNode["data"]): readonly unknown[] => (Array.isArray(data?.rows) ? data.rows : [])

/** One row stands for every one that holds nothing: a text may have a great many lines. */
const EMPTY_ROW: readonly unknown[] = []

/** Lists as a text leaves them where it fills a column with these lines: with an empty row for each line that has none. */
function listsWithRows(dataOf: (listId: string) => EstimateNode["data"], linesIn: ReadonlyMap<string, readonly string[]>): Array<readonly [string, EstimateNode["data"]]> {
  /** One array for every List of no rows that takes the same lines. */
  const emptyRows = new Map<readonly string[], readonly unknown[]>()
  let room = ROWS_WRITTEN_AT_MOST
  return [...linesIn].map(([listId, lines]) => {
    const data = dataOf(listId)
    const rows = rowsOf(data)
    if (rows.length === 0) {
      const empty = emptyRows.get(lines) ?? lines.map(() => EMPTY_ROW)
      emptyRows.set(lines, empty)
      return [listId, { ...data, items: "", rows: empty }]
    }
    if (rows.length < lines.length) room -= lines.length
    return [listId, { ...data, items: "", rows: rows.length < lines.length && room >= 0 ? [...rows, ...lines.slice(rows.length).map(() => EMPTY_ROW)] : rows }]
  })
}

const withData = (nodes: ReadonlyArray<EstimateNode>, written: ReadonlyMap<string, EstimateNode["data"]>): ReadonlyArray<EstimateNode> =>
  nodes.map((n) => (n.id !== undefined && written.has(n.id) ? { ...n, data: written.get(n.id) } : n))

/**
 * Asked of one of the texts of a graph, its lines; undefined for one that fills
 * no List, or only Lists that keep it whole. The Lists it fills are given as
 * many rows: what counts the runs of a node (`runCounterOf`) then counts the lines, and
 * what reads the wire finds the values there and passes over an empty row.
 */
export function textLinesIn(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>): (textId: string) => TextLines | undefined {
  const nodeById = new Map(nodes.flatMap((n) => (n.id ? [[n.id, n] as const] : [])))
  let filledBy: ReturnType<typeof filledColumnsIn> | undefined
  return (textId) => {
    const node = nodeById.get(textId)
    if (node?.type !== "text-prompt") return undefined
    filledBy ??= filledColumnsIn(nodes, edges)
    const filled = filledBy(textId)
    // The Lists its own wires fill cut it into rows; one behind them takes the rows as they are.
    const own = new Map(filled.flatMap(({ list, from }) => (from === undefined ? [[list.id, wayOf(list)] as const] : [])))
    const ways = new Map(filled.flatMap(({ list, from }) => (from === undefined ? [[own.get(list.id)!, list] as const] : [])))
    const cuts = ways.size > WAYS_CUT_AT_MOST ? [] : [...ways.values()].flatMap((list) => {
      const delimiter = delimiterOf(list)
      return delimiter === undefined ? [] : [{ list, delimiter }]
    })
    const isOneLine = (text: string): boolean => cuts.every(({ list }) => cutBy(list, text).length === 1)
    const word = WORDS.find(isOneLine)
    if (cuts.length === 0 || word === undefined) return undefined

    const text = typeof node.data?.text === "string" ? node.data.text.trim() : ""
    const lines = cuts.map(({ list }) => cutBy(list, text))
    const held = Math.min(...lines.map((ofList) => ofList.length))
    const last = lines.flat().reverse().find(isOneLine) ?? word
    // Between two lines stands what makes them two in every List.
    const between = [...new Set(cuts.map(({ delimiter }) => delimiter))].join("")
    const writtenTo = (count: number): string => {
      const [start, holds] = held > 0 && count >= held ? [text, held] : [last, 1]
      const more = Math.min(count - holds, Math.max(2, Math.floor(TEXT_WRITTEN_AT_MOST / (between.length + 1))))
      return `${start}${`${between}${last.length * more > TEXT_WRITTEN_AT_MOST ? word : last}`.repeat(more)}`
    }
    const written = (count: number): ReadonlyMap<string, EstimateNode["data"]> => {
      const text = writtenTo(count)
      const cut = new Map([...ways].map(([way, list]) => [way, cutBy(list, text)] as const))
      const linesIn = new Map([...own].map(([listId, way]) => [listId, cut.get(way)!] as const))
      const inColumn = new Map<string, readonly string[]>()
      for (const { list, handleId, from } of filled) {
        const ofColumn = (from === undefined ? linesIn.get(list.id) : inColumn.get(from)) ?? []
        inColumn.set(pipOf(list.id, handleId), ofColumn)
        if (ofColumn.length > (linesIn.get(list.id)?.length ?? 0)) linesIn.set(list.id, ofColumn)
      }
      return new Map([[textId, { ...node.data, text }], ...listsWithRows((listId) => nodeById.get(listId)?.data, linesIn)])
    }
    const rowsSaved = filled.reduce((most, { list }) => Math.max(most, rowsOf(list.data).length), 0)
    return { held, rowsSaved, written, withLines: (count) => withData(nodes, written(count)) }
  }
}

/**
 * The most lines that the texts of one app are written out to together, where
 * each is to outgrow the lists beside it: past it a text is read as it was
 * saved. A few hundred of them beside lists of the usual length stay below it.
 */
const LINES_WRITTEN_AT_MOST = 100_000

/** The graph with so many lines at least in each of these texts, as far as they may be written out ({@link LINES_WRITTEN_AT_MOST}). */
export function withLinesInEach(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>, textIds: Iterable<string>, count: number): ReadonlyArray<EstimateNode> {
  const linesOf = textLinesIn(nodes, edges)
  const inPlace = new Map<string, EstimateNode["data"]>()
  let room = LINES_WRITTEN_AT_MOST
  for (const textId of textIds) {
    if (room < count) break
    const lines = linesOf(textId)
    if (!lines || lines.held >= count) continue
    room -= count
    // Two texts may fill a List, a column each: it holds the rows of the longer.
    for (const [id, data] of lines.written(count)) if (!inPlace.has(id) || rowsOf(data).length > rowsOf(inPlace.get(id)).length) inPlace.set(id, data)
  }
  return inPlace.size > 0 ? withData(nodes, inPlace) : nodes
}

/** Those of the texts an app's user types (`typed`) of which one more line may run something once more. */
export function textsThatFillLists(typed: ReadonlySet<string>, nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>): ReadonlySet<string> {
  const linesOf = textLinesIn(nodes, edges)
  return new Set([...typed].filter((id) => linesOf(id) !== undefined))
}
