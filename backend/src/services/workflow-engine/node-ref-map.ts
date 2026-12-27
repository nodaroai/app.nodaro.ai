/**
 * What the names in a text stand for (`{Story}`): the output of each node that
 * leads to the one the text belongs to, by the node's label.
 *
 * The run resolves its texts with this map (payload-builder.ts), and an estimate
 * that reads a prompt before the run does too (ee/billing/known-video-prompts.ts).
 */
import { savedListRows } from "@nodaro/render-rules"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { canonicalVarName, combineSameLabelRefs, refHandleCategory } from "@nodaro/shared/workflow"
import { getParameterPromptHint } from "@nodaro/prompts/picker-catalogs"
import { labelRefHintContext } from "./label-ref-hint-context.js"
import { savedOutputFor } from "./output-extractor.js"
import { savedDataAllowed } from "./saved-data.js"
import type { SourceImageGraph } from "./source-image.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "./types.js"

const LIST_LIKE_TYPES = new Set(["list", "split-text"])

/** Return the outputMode from connecting edges, defaulting to "each" for list-like nodes. */
function getEdgeOutputMode(
  connectingEdges: ReadonlyArray<SimpleEdge>,
): string {
  for (const edge of connectingEdges) {
    const mode = (edge.data as Record<string, unknown> | undefined)
      ?.outputMode as string | undefined
    if (mode) return mode
  }
  return "each"
}

/** Parse the list of items from a list/split-text node. */
function extractListItems(
  node: SimpleNode,
  states: Record<string, NodeExecutionState>,
): string[] {
  const data = node.data
  if (node.type === "list") {
    // Modern format: columns + rows. Without this, node refs like {List Name}
    // resolving to list items only saw the legacy items string; modern lists
    // returned an empty array.
    const cols = data.columns as Array<{ handleId: string }> | undefined
    if (cols) {
      return savedListRows(data.rows).map((r) => r[0]?.trim() ?? "").filter(Boolean)
    }
    // Rows-only shape (rows present, columns absent) — the loop→list rename
    // does NOT backfill columns, so a renamed rows-only loop lands here. Read
    // the first column (as the retired `loop` case did), BEFORE the legacy
    // `items` fallback, so `list` is a true superset of `loop`.
    if (data.rows) {
      return savedListRows(data.rows).map((r) => r[0]?.trim() ?? "").filter(Boolean)
    }
    // Legacy format: newline-separated items string
    return ((data.items as string | undefined) || "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
  }
  if (node.type === "split-text") {
    const state = states[node.id]
    if (state?.output?.splitResults) return state.output.splitResults
    // A Split Text this run ran or gated never hands over its saved split.
    return (savedDataAllowed(state) ? (data.splitResults as string[] | undefined) : undefined) ?? []
  }
  return []
}

/** Resolve a list of items using the given output mode. */
function resolveListOutput(
  items: string[],
  mode: string,
): string | undefined {
  if (items.length === 0) return undefined
  // "last" here means the final item in a list-like source (list/loop/split-text),
  // because lists have no user-selection concept. For generic sources, "last"
  // ("Selected" in the UI) means the currently selected result via
  // activeResultIndex — handled separately in input-resolver.ts.
  if (mode === "last") return items[items.length - 1]
  if (mode.startsWith("item:")) {
    const idx = parseInt(mode.split(":")[1], 10)
    return items[idx] ?? items[0]
  }
  if (mode === "all") return items.join(", ")
  // "each" — return first item; fan-out clones get their own item via execution engine
  return items[0]
}

/** What the label of a node stands for: its output, and of a list the items its wires pick. */
function namedOutput(
  node: SimpleNode,
  connectingEdges: ReadonlyArray<SimpleEdge>,
  nodes: SimpleNode[],
  edges: SimpleEdge[],
  states: Record<string, NodeExecutionState>,
): string | undefined {
  // List-like nodes always go through list extraction (even "each" is not
  // regular behavior — it's fan-out, so the ref should resolve via items)
  let output: string | undefined
  if (LIST_LIKE_TYPES.has(node.type)) {
    const mode = getEdgeOutputMode(connectingEdges)
    const items = extractListItems(node, states)
    output = resolveListOutput(items, mode)
  }

  // All other nodes: extract from state or node data
  if (output === undefined) {
    const state = states[node.id]
    if (state?.output?.text) {
      output = state.output.text
    } else if (state?.output?.imageUrl) {
      output = state.output.imageUrl
    } else if (state?.output?.videoUrl) {
      output = state.output.videoUrl
    } else if (state?.output?.audioUrl) {
      output = state.output.audioUrl
    } else if (state?.output?.json !== undefined && state.output.json !== null && !(Array.isArray(state.output.json) && state.output.json.length === 0)) {
      // (An empty list is nothing to reference — a feed or a collection read
      // with no posts this run must not resolve `{Feed}` to "[]".)
      // Structured producers (web-scrape, video-analysis / video-audit) carry
      // their result on `json` only. Stringified so {Label} in a prompt gets
      // the data — the same text getPrimaryOutput hands a wired consumer.
      // Without this the ref fell through to the fallback text ({Research ||
      // …}) while the editor's own builder resolved it (extractNodeOutput).
      output = JSON.stringify(state.output.json)
    } else if (PARAMETER_NODE_TYPES.has(node.type)) {
      // Parameter nodes (Animal, Setting, Style, etc.) don't have job outputs —
      // derive a text hint from their picker state so {Label} refs resolve to a
      // meaningful string. Mirrors the frontend extractNodeOutput branch at
      // execution-graph.ts:600.
      // Graph-composed pickers (labelRefHintContext) get the graph, as the
      // editor passes it there; every other type stays context-free.
      output = getParameterPromptHint(node, labelRefHintContext(node, nodes, edges)) || undefined
    } else {
      // A node this run ran or gated has no saved stand-in (saved-data.ts).
      const saved = savedOutputFor(node, state)
      if (saved) {
        output = saved.text ?? saved.imageUrl ?? saved.videoUrl ?? saved.audioUrl
          ?? (saved.json !== undefined && saved.json !== null ? JSON.stringify(saved.json) : undefined)
      }
    }
  }
  return output
}

/**
 * Build a label→output map for resolving {Node Label} refs in text fields.
 * Uses BFS with edge tracking so list/loop/split-text nodes respect the
 * connecting edge's outputMode (e.g. "item:1", "last", "all"). `isUsed`: the
 * labels to read, for a caller that knows which ones its text names.
 */
export function buildNodeRefMap(
  nodeId: string,
  ctx?: SourceImageGraph,
  isUsed?: (label: string) => boolean,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!ctx?.nodes || !ctx?.edges || !ctx?.nodeStates) return map

  const nodes = ctx.nodes
  const edges = ctx.edges
  const states = ctx.nodeStates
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

    const output = isUsed && !isUsed(label) ? undefined : namedOutput(node, connectingEdges, nodes, edges, states)
    if (output) results.push({ label, output, category })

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
