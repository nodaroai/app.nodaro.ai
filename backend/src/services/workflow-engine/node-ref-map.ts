/**
 * What the names in a text stand for (`{Story}`): the output of each node that
 * leads to the one the text belongs to, by the node's label.
 *
 * The run resolves its texts with this map (payload-builder.ts), and an estimate
 * that reads a prompt before the run does too (ee/billing/known-video-runs.ts).
 */
import { listWireDefault, readWire, type WirePick } from "@nodaro/render-rules"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { canonicalVarName, combineSameLabelRefs, refHandleCategory, resolveNodeRefs } from "@nodaro/shared/workflow"
import { getParameterPromptHint } from "@nodaro/prompts/picker-catalogs"
import { labelRefHintContext } from "./label-ref-hint-context.js"
import { savedOutputFor } from "./output-extractor.js"
import type { SourceImageGraph } from "./source-image.js"
import type { SimpleEdge, SimpleNode } from "./types.js"
import { outputListOf, wireGraph, type WireGraph } from "./wire-lists.js"

const LIST_LIKE_TYPES = new Set(["list", "split-text"])

/**
 * What the label of a node stands for in a run: of a list, what its wire hands on
 * in `row` or, in a run that no list makes, what the wire names; of every other
 * node its output. Undefined where it says nothing; in a row a blank cell says "".
 */
function namedOutput(
  node: SimpleNode,
  connectingEdges: ReadonlyArray<SimpleEdge>,
  graph: WireGraph,
  row: number | undefined,
): string | undefined {
  // Of several wires from one source, the one that is set to something.
  const wire = connectingEdges.find(({ data }) => (data as WirePick | undefined)?.outputMode) ?? connectingEdges[0]
  const pip = wire?.sourceHandle
  if (row !== undefined || LIST_LIKE_TYPES.has(node.type) || (node.type === "generate-script" && pip === "images")) {
    const reading = readWire(outputListOf(node, pip, graph), (wire?.data ?? undefined) as WirePick | undefined, listWireDefault(node.type, pip), row)
    if (reading.kind === "values") return reading.values.join(reading.scenes ? "\n" : ", ")
    if (reading.kind === "none") return row === undefined ? undefined : ""
  }

  const { shown } = aroundNodes(graph)
  if (!shown.has(node.id)) shown.set(node.id, shownByName(node, graph))
  return shown.get(node.id)
}

/** The value the node shows: from its state in this run, or its data. */
function shownByName(node: SimpleNode, { nodes, edges, nodeStates: states }: WireGraph): string | undefined {
  const state = states[node.id]
  if (state?.output?.text) {
    return state.output.text
  } else if (state?.output?.imageUrl) {
    return state.output.imageUrl
  } else if (state?.output?.videoUrl) {
    return state.output.videoUrl
  } else if (state?.output?.audioUrl) {
    return state.output.audioUrl
  } else if (state?.output?.json !== undefined && state.output.json !== null && !(Array.isArray(state.output.json) && state.output.json.length === 0)) {
    // (An empty list is nothing to reference — a feed or a collection read
    // with no posts this run must not resolve `{Feed}` to "[]".)
    // Structured producers (web-scrape, video-analysis / video-audit) carry
    // their result on `json` only. Stringified so {Label} in a prompt gets
    // the data — the same text getPrimaryOutput hands a wired consumer.
    // Without this the ref fell through to the fallback text ({Research ||
    // …}) while the editor's own builder resolved it (extractNodeOutput).
    return JSON.stringify(state.output.json)
  } else if (PARAMETER_NODE_TYPES.has(node.type)) {
    // Parameter nodes (Animal, Setting, Style, etc.) don't have job outputs —
    // derive a text hint from their picker state so {Label} refs resolve to a
    // meaningful string. Mirrors the frontend extractNodeOutput branch at
    // execution-graph.ts:600.
    // Graph-composed pickers (labelRefHintContext) get the graph, as the
    // editor passes it there; every other type stays context-free.
    return getParameterPromptHint(node, labelRefHintContext(node, nodes, edges)) || undefined
  } else {
    // A node this run ran or gated has no saved stand-in (saved-data.ts).
    const saved = savedOutputFor(node, state)
    if (saved) {
      return saved.text ?? saved.imageUrl ?? saved.videoUrl ?? saved.audioUrl
        ?? (saved.json !== undefined && saved.json !== null ? JSON.stringify(saved.json) : undefined)
    }
  }
  return undefined
}

/** A node that a text can name, by the wires that lead from it. `category`: of a node wired to the text's own, the input it is on; -1 further up. */
interface Named {
  readonly node: SimpleNode
  readonly label: string
  readonly connectingEdges: readonly SimpleEdge[]
  readonly category: number
}

/** What was found around a graph's nodes, kept for all the rows of a run's node. */
interface AroundNodes {
  readonly behind: Map<string, ReadonlyMap<string, readonly Named[]>>
  /** What a node shows is the same in every row. */
  readonly shown: Map<string, string | undefined>
}
const known = new WeakMap<WireGraph, AroundNodes>()
function aroundNodes(graph: WireGraph): AroundNodes {
  const around = known.get(graph) ?? { behind: new Map(), shown: new Map() }
  known.set(graph, around)
  return around
}

/** Direct-parent handle category (prompt→0, elements→1, look-family→2, else -1), for the nodes of one name. Mirror of the editor's buildNodeRefMap. */
function categoryOf(group: readonly SimpleEdge[]): number {
  const found = group.map(({ targetHandle }) => refHandleCategory(targetHandle)).filter((category) => category >= 0)
  return found.length > 0 ? Math.min(...found) : -1
}

/** The wires into a node, by the node each comes from. */
function bySource(edges: readonly SimpleEdge[]): ReadonlyMap<string, readonly SimpleEdge[]> {
  const groups = new Map<string, SimpleEdge[]>()
  for (const edge of edges) {
    const group = groups.get(edge.source)
    if (group) group.push(edge)
    else groups.set(edge.source, [edge])
  }
  return groups
}

/** All nodes that lead to one, nearest first, by the name a text calls them. Walked once for a graph: no row changes it. */
function namedBehind(nodeId: string, graph: WireGraph): ReadonlyMap<string, readonly Named[]> {
  const { behind } = aroundNodes(graph)
  const walked = behind.get(nodeId)
  if (walked) return walked
  const byName = new Map<string, Named[]>()
  behind.set(nodeId, byName)
  const visited = new Set<string>()
  const queue: Array<{ readonly id: string; readonly connectingEdges: readonly SimpleEdge[]; readonly category: number }> = []
  const follow = (id: string, isDirect: boolean) => {
    for (const [source, connectingEdges] of bySource(graph.wiresInto(id))) {
      if (visited.has(source)) continue
      visited.add(source)
      queue.push({ id: source, connectingEdges, category: isDirect ? categoryOf(connectingEdges) : -1 })
    }
  }
  follow(nodeId, true)
  // The queue grows while it is walked.
  for (const { id, connectingEdges, category } of queue) {
    const node = graph.nodeById.get(id)
    if (!node) continue
    follow(id, false)
    const label = node.data.label || node.type || id
    // A name that no text can hold is no node's.
    if (typeof label !== "string") continue
    const name = canonicalVarName(label)
    const named = { node, label, connectingEdges, category }
    const ofName = byName.get(name)
    if (ofName) ofName.push(named)
    else byName.set(name, [named])
  }
  return byName
}

/**
 * What one name stands for. Of several nodes with it, those wired to the text's own node are combined (prompt → elements →
 * look, inner edge order); else the last one is meant. Mirror of the editor's.
 */
function saidByName(named: readonly Named[], graph: WireGraph, row: number | undefined, isUsed?: (label: string) => boolean): string | undefined {
  const results = named.flatMap(({ node, label, connectingEdges, category }) => {
    const output = isUsed && !isUsed(label) ? undefined : namedOutput(node, connectingEdges, graph, row)
    return output || (output === "" && row !== undefined) ? [{ label, output, category }] : []
  })
  const [combined] = combineSameLabelRefs(results).values()
  return combined ?? results.at(-1)?.output
}

/**
 * Build a label→output map for resolving {Node Label} refs in text fields.
 * Uses BFS with edge tracking so list/loop/split-text nodes respect the
 * connecting edge's outputMode (e.g. "item:1", "last", "all"). `isUsed`: the
 * labels to read, for a caller that knows which ones its text names. `row`: the
 * row of the list that makes the run, for a run that one makes; every name is then
 * read in it.
 */
export function buildNodeRefMap(
  nodeId: string,
  ctx?: SourceImageGraph,
  isUsed?: (label: string) => boolean,
  row?: number,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!ctx?.nodes || !ctx?.edges || !ctx?.nodeStates) return map

  const graph = "seen" in ctx ? (ctx as WireGraph) : wireGraph(ctx.nodes, ctx.edges, ctx.nodeStates)
  for (const [name, named] of namedBehind(nodeId, graph)) {
    const said = saidByName(named, graph, row, isUsed)
    if (said !== undefined) map.set(name, said)
  }
  return map
}

/** What the names stand for in a row, each read when a text asks for it: a list may have very many rows, and a Text very many nodes behind it. */
class NamedInRow extends Map<string, string> {
  /** The names that stand for nothing in this row: a text may hold one very many times. */
  private readonly saysNothing = new Set<string>()

  constructor(
    private readonly behind: ReadonlyMap<string, readonly Named[]>,
    private readonly graph: WireGraph,
    private readonly row: number,
    private readonly onRead: ((steps: number) => void) | undefined,
  ) {
    super()
  }

  override get(name: string): string | undefined {
    const read = super.get(name)
    if (read !== undefined || this.saysNothing.has(name)) return read
    const named = this.behind.get(name) ?? []
    this.onRead?.(named.reduce((steps, { connectingEdges }) => steps + 1 + connectingEdges.length, 0))
    const said = saidByName(named, this.graph, this.row)
    if (said === undefined) this.saysNothing.add(name)
    else this.set(name, said)
    return said
  }
}

/**
 * The words of a Text in one row: each name in it filled from that row, a blank cell
 * as nothing. `graph` is one for all the rows of a run's node, so a list is read once,
 * and so are the nodes behind the Text. `onRead` is told how many nodes and wires a name
 * leads to before they are read, each name once.
 */
export function textAt(text: SimpleNode, row: number, graph: WireGraph, onRead?: (steps: number) => void): string {
  const words = typeof text.data.text === "string" ? text.data.text : ""
  return words.includes("{") ? resolveNodeRefs(words, new NamedInRow(namedBehind(text.id, graph), graph, row, onRead)) : words
}
