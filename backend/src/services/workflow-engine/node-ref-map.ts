/**
 * What the names in a text stand for (`{Story}`): the output of each node that
 * leads to the one the text belongs to, by the node's label.
 *
 * The run resolves its texts with this map (payload-builder.ts), and an estimate
 * that reads a prompt before the run does too (ee/billing/known-video-prompts.ts).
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

  return shownByName(node, graph)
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

  const nodes = ctx.nodes
  const edges = ctx.edges
  const graph = "seen" in ctx ? (ctx as WireGraph) : wireGraph(nodes, edges, ctx.nodeStates)
  // Index nodes by id and edges by target once, so the BFS below is O(N+E)
  // instead of re-scanning every node/edge on each dequeued node.
  const nodesById = new Map(nodes.map((n) => [n.id, n] as const))
  const edgesByTarget = new Map<string, SimpleEdge[]>()
  for (const edge of edges) {
    const group = edgesByTarget.get(edge.target)
    if (group) group.push(edge)
    else edgesByTarget.set(edge.target, [edge])
  }
  const visited = new Set<string>()
  const queue: Array<{ id: string; connectingEdges: ReadonlyArray<SimpleEdge>; category: number }> = []

  // Direct-parent handle category (prompt→0, elements→1, look-family→2, else -1)
  // for same-label combination — mirror of the frontend buildNodeRefMap.
  const edgeGroupCategory = (group: ReadonlyArray<SimpleEdge>): number => {
    let cat = -1
    for (const e of group) {
      const c = refHandleCategory(e.targetHandle)
      if (c >= 0 && (cat === -1 || c < cat)) cat = c
    }
    return cat
  }

  // Seed BFS with direct parents, grouping edges by source
  const seedEdges = new Map<string, SimpleEdge[]>()
  for (const edge of edgesByTarget.get(nodeId) ?? []) {
    if (!seedEdges.has(edge.source)) seedEdges.set(edge.source, [])
    seedEdges.get(edge.source)!.push(edge)
  }
  for (const [sourceId, edgeGroup] of seedEdges) {
    visited.add(sourceId)
    queue.push({ id: sourceId, connectingEdges: edgeGroup, category: edgeGroupCategory(edgeGroup) })
  }

  // Collect results for combine + last-wins. `category` is -1 for deeper nodes.
  const results: Array<{ label: string; output: string; category: number }> = []

  while (queue.length > 0) {
    const { id: currentId, connectingEdges, category } = queue.shift()!
    const node = nodesById.get(currentId)
    if (!node) continue

    const label = (node.data.label as string) || node.type || currentId

    const output = isUsed && !isUsed(label) ? undefined : namedOutput(node, connectingEdges, graph, row)
    if (output || (output === "" && row !== undefined)) results.push({ label, output, category })

    // BFS: traverse to parents of current node
    const nextEdges = new Map<string, SimpleEdge[]>()
    for (const edge of edgesByTarget.get(currentId) ?? []) {
      if (!visited.has(edge.source)) {
        if (!nextEdges.has(edge.source)) nextEdges.set(edge.source, [])
        nextEdges.get(edge.source)!.push(edge)
      }
    }
    for (const [sourceId, edgeGroup] of nextEdges) {
      visited.add(sourceId)
      queue.push({ id: sourceId, connectingEdges: edgeGroup, category: -1 })
    }
  }

  // Same-label COMBINE (prompt → elements → look, inner edge order); the rest
  // keep last-wins (BE's historical behavior). Mirror of the frontend. Map is
  // CANONICAL-keyed (lowercase) so {TEXT}/{Text}/{text} all resolve.
  const combined = combineSameLabelRefs(results)
  for (const [label, value] of combined) map.set(label, value)
  for (const r of results) {
    const canon = canonicalVarName(r.label)
    if (combined.has(canon)) continue
    map.set(canon, r.output)
  }

  return map
}

/**
 * The words of a Text in one row: each name in it filled from that row, a blank cell
 * as nothing. `graph` is one for all the rows of a run's node, so a list is read once.
 */
export function textAt(text: SimpleNode, row: number, graph: WireGraph): string {
  const words = typeof text.data.text === "string" ? text.data.text : ""
  return words.includes("{") ? resolveNodeRefs(words, buildNodeRefMap(text.id, graph, undefined, row)) : words
}
