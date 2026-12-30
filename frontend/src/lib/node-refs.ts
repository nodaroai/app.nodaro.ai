/**
 * Node reference helpers for the frontend.
 * Finds upstream ancestor nodes for {Node Label} autocomplete.
 * Also builds label→output maps for execution-time resolution.
 */

import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { savedNodeType } from "@/lib/workflow-node"
import { extractNodeOutput } from "@/components/editor/workflow-editor/execution-graph"
import { registerWordsInRowReader } from "@/lib/node-output-reader"
import { outputListOf, type ListGraph } from "@/lib/output-list"
import { listWireDefault, readWire, type WirePick } from "@nodaro/render-rules"
import { resolveNodeRefs, parseNodeRef, canonicalVarName, extractReferencedLabels, nodeRefTokens, RESERVED_TEMPLATE_VARS, combineSameLabelRefs, refHandleCategory } from "@nodaro/shared/workflow"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import type { PromptSegment } from "@nodaro/prompts/prompt-builder"
export interface NodeRefItem {
  id: string
  label: string
  type: string
}

/**
 * BFS traversal to find all upstream ancestor nodes.
 * Returns nodes sorted by proximity (direct parents first).
 * Handles duplicate labels by appending "(2)", "(3)", etc.
 */
export function getUpstreamNodes(
  nodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
): NodeRefItem[] {
  const visited = new Set<string>()
  const result: NodeRefItem[] = []
  const queue: string[] = []

  // Build lookups once (O(V+E)) so the BFS is O(V+E) overall instead of
  // O(V·(V+E)) from `nodes.find()` + a full `edges` scan per visited node.
  // `edgesByTarget` preserves each target's edges in original array order, so
  // seeding + traversal order — and thus the output — stays identical.
  const nodesById = new Map<string, WorkflowNode>()
  for (const n of nodes) nodesById.set(n.id, n)
  const edgesByTarget = new Map<string, WorkflowEdge[]>()
  for (const edge of edges) {
    const bucket = edgesByTarget.get(edge.target)
    if (bucket) bucket.push(edge)
    else edgesByTarget.set(edge.target, [edge])
  }

  // Start with direct parents
  for (const edge of edgesByTarget.get(nodeId) ?? []) {
    if (!visited.has(edge.source)) {
      visited.add(edge.source)
      queue.push(edge.source)
    }
  }

  while (queue.length > 0) {
    const currentId = queue.shift()!
    const node = nodesById.get(currentId)
    if (!node) continue

    const data = node.data as Record<string, unknown>
    const label = (data.label as string) || node.type || currentId

    result.push({
      id: currentId,
      label,
      type: node.type as string,
    })

    // Add parents of current node
    for (const edge of edgesByTarget.get(currentId) ?? []) {
      if (!visited.has(edge.source)) {
        visited.add(edge.source)
        queue.push(edge.source)
      }
    }
  }

  // Handle duplicate labels by appending suffix
  const labelCount = new Map<string, number>()
  for (const item of result) {
    labelCount.set(item.label, (labelCount.get(item.label) ?? 0) + 1)
  }
  const labelSeen = new Map<string, number>()
  for (const item of result) {
    if ((labelCount.get(item.label) ?? 0) > 1) {
      const seen = (labelSeen.get(item.label) ?? 0) + 1
      labelSeen.set(item.label, seen)
      if (seen > 1) {
        item.label = `${item.label} (${seen})`
      }
    }
  }

  return result
}

// ---------------------------------------------------------------------------
// List-like node helpers for buildNodeRefMap edge-aware output extraction
// ---------------------------------------------------------------------------

const LIST_LIKE_TYPES = new Set(["list", "split-text"])

/**
 * What a named source says to a run: of a list, what its wire hands on in `row`, or,
 * in a run that no list makes, what the wire names. Undefined where it says nothing;
 * in a row, a blank cell says "".
 */
function namedOutputOf(node: WorkflowNode, wires: ReadonlyArray<WorkflowEdge>, graph: ListGraph, row: number | undefined): string | undefined {
  // Of several wires from one source, the one that is set to something.
  const wire = wires.find(({ data }) => (data as WirePick | undefined)?.outputMode) ?? wires[0]
  const type = node.type ?? ""
  const isList = LIST_LIKE_TYPES.has(type) || (type === "generate-script" && wire?.sourceHandle === "images")
  if (row === undefined && !isList) return extractNodeOutput(node)
  const pip = wire?.sourceHandle
  const reading = readWire(outputListOf(node, pip, graph), (wire?.data ?? undefined) as WirePick | undefined, listWireDefault(type, pip), row)
  if (reading.kind === "shown") return extractNodeOutput(node)
  if (reading.kind === "values") return reading.values.join(reading.scenes ? "\n" : ", ")
  return row === undefined ? undefined : ""
}

/**
 * Build a label→output map for resolving {Node Label} refs at execution time.
 * Uses BFS with edge tracking so list/loop/split-text nodes respect the
 * connecting edge's outputMode (e.g. "item:1", "last", "all"). `row` is the row of
 * the list that makes the run, for a run that one makes: every name is read in it.
 */
export function buildNodeRefMap(
  nodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  row?: number,
): Map<string, string> {
  const map = new Map<string, string>()
  const graph: ListGraph = { nodes, edges, seen: new Map() }
  const visited = new Set<string>()
  const queue: Array<{
    id: string
    connectingEdges: ReadonlyArray<WorkflowEdge>
    category: number
  }> = []

  // Direct-parent handle category (prompt→0, elements→1, look-family→2, else -1)
  // for same-label combination. A source on multiple handles takes the
  // highest-priority (lowest) category.
  const edgeGroupCategory = (group: ReadonlyArray<WorkflowEdge>): number => {
    let cat = -1
    for (const e of group) {
      const c = refHandleCategory(e.targetHandle)
      if (c >= 0 && (cat === -1 || c < cat)) cat = c
    }
    return cat
  }

  // Seed BFS with direct parents, grouping edges by source
  const seedEdges = new Map<string, WorkflowEdge[]>()
  for (const edge of edges) {
    if (edge.target === nodeId) {
      if (!seedEdges.has(edge.source)) seedEdges.set(edge.source, [])
      seedEdges.get(edge.source)!.push(edge)
    }
  }
  for (const [sourceId, edgeGroup] of seedEdges) {
    visited.add(sourceId)
    queue.push({ id: sourceId, connectingEdges: edgeGroup, category: edgeGroupCategory(edgeGroup) })
  }

  // Collect results for combine + duplicate-label handling. `category` is the
  // direct-parent handle category (-1 for deeper-BFS nodes, never combined).
  const results: Array<{ label: string; output: string; category: number }> = []

  while (queue.length > 0) {
    const { id: currentId, connectingEdges, category } = queue.shift()!
    const node = nodes.find((n) => n.id === currentId)
    if (!node) continue

    const data = node.data as Record<string, unknown>
    const label = (data.label as string) || node.type || currentId

    const output = namedOutputOf(node, connectingEdges, graph, row)
    if (output || (output === "" && row !== undefined)) results.push({ label, output, category })

    // BFS: traverse to parents of current node
    const nextEdges = new Map<string, WorkflowEdge[]>()
    for (const edge of edges) {
      if (edge.target === currentId && !visited.has(edge.source)) {
        if (!nextEdges.has(edge.source)) nextEdges.set(edge.source, [])
        nextEdges.get(edge.source)!.push(edge)
      }
    }
    for (const [sourceId, edgeGroup] of nextEdges) {
      visited.add(sourceId)
      queue.push({ id: sourceId, connectingEdges: edgeGroup, category: -1 })
    }
  }

  // Same-label COMBINE first: ≥2 direct-parent connections sharing a label →
  // one {label} = combined value (prompt → elements → look, inner edge order).
  const combined = combineSameLabelRefs(results)
  for (const [label, value] of combined) map.set(label, value)

  // Remaining labels: legacy duplicate handling (first-wins bare label + "(2)"
  // suffixes), skipping any label already owned by a combine.
  // Map is CANONICAL-keyed (lowercase) so {TEXT}/{Text}/{text} all resolve.
  const rest = results.filter((r) => !combined.has(canonicalVarName(r.label)))
  const labelCount = new Map<string, number>()
  for (const r of rest) {
    const canon = canonicalVarName(r.label)
    labelCount.set(canon, (labelCount.get(canon) ?? 0) + 1)
  }
  const labelSeen = new Map<string, number>()
  for (const r of rest) {
    const canon = canonicalVarName(r.label)
    let key = canon
    if ((labelCount.get(canon) ?? 0) > 1) {
      const seen = (labelSeen.get(canon) ?? 0) + 1
      labelSeen.set(canon, seen)
      if (seen > 1) key = `${canon} (${seen})`
    }
    if (!map.has(key)) map.set(key, r.output)
  }

  return map
}

/**
 * Preview-side mirror of the RUN's `inputs.prompt` / `inputs.negativePrompt`
 * assembly for the `prompt` / `negative` handle, so FinalPromptPreview can show
 * the wired text that execute-node APPENDS (appendWired / composeNegative) for
 * generate-image / generate-video.
 *
 * Mirrors `node-input-resolver.ts`:
 *  - LAST-WINS over direct-parent sources on the handle (execution overwrites
 *    `inputs.prompt = output` per source),
 *  - PARAMETER_NODE_TYPES on the `prompt` handle are EXCLUDED (they inject via
 *    collectCinematographyHints, not inputs.prompt),
 *  - sources placed explicitly as `{label}` (case-insensitive) or with the
 *    handle's inject toggle off are suppressed (no double).
 * Returns the RAW (un-ref-resolved) winning output; callers ref-resolve + join
 * exactly as the run does (resolvePrompt / composeNegative).
 */
export function collectWiredPromptContribution(
  consumerId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  handle: "prompt" | "negative",
): string {
  const consumer = nodes.find((n) => n.id === consumerId)
  const cdata = (consumer?.data ?? {}) as Record<string, unknown>
  const injectOff = handle === "prompt" ? cdata.injectPrompt === false : cdata.injectNegative === false
  if (injectOff) return ""
  const referenced = extractReferencedLabels(
    cdata.prompt as string | undefined,
    cdata.negativePrompt as string | undefined,
  )
  const graph: ListGraph = { nodes, edges, seen: new Map() }
  let last = ""
  for (const edge of edges) {
    if (edge.target !== consumerId || edge.targetHandle !== handle) continue
    const src = nodes.find((n) => n.id === edge.source)
    if (!src) continue
    // Parameter pickers on the prompt handle are additive via cinematography
    // hints (execution skips them from inputs.prompt) — skip here too.
    if (handle === "prompt" && src.type && PARAMETER_NODE_TYPES.has(src.type)) continue
    const lbl = canonicalVarName(((src.data as Record<string, unknown>).label as string) || savedNodeType(src) || src.id)
    if (referenced.has(lbl)) continue
    const output = namedOutputOf(src, [edge], graph, undefined)
    if (output) last = output
  }
  return last
}

/**
 * Resolve {Node Label} references in a text string.
 * Returns the original text if no refs are found or refMap is empty.
 */
export function resolveTextRefs(
  text: string | undefined,
  refMap: Map<string, string>,
): string | undefined {
  if (!text || refMap.size === 0) return text
  return resolveNodeRefs(text, refMap)
}

/**
 * Segment-emitting twin of {@link resolveTextRefs}: identical replacement
 * semantics, but each resolved `{Node Label}` value is tagged `origin:
 * "variable"` while surrounding literal text (and dormant `{name || fallback}`
 * defaults — author-typed, not a resolved node value) stays `origin: "user"`.
 *
 * INVARIANT (guarded by node-refs-segments.test.ts):
 *   segments.map(s => s.text).join("") === resolveTextRefs(text, refMap)
 *
 * Built on the SAME primitives as `resolveNodeRefs` ({@link nodeRefTokens},
 * {@link parseNodeRef}, {@link RESERVED_TEMPLATE_VARS}) so it can never drift
 * from the source of truth. `resolveNodeRefs` iterates to a fixed point for
 * nested refs (`{List}` → `{Animal1}` → "dog"); we mirror that by fully
 * resolving each emitted dynamic value through `resolveNodeRefs`, so a
 * variable segment's text equals exactly what the fixed point produces.
 */
export function resolveTextRefsSegments(
  text: string,
  refMap: ReadonlyMap<string, string>,
): PromptSegment[] {
  if (!text) return []
  const out: PromptSegment[] = []
  const pushUser = (t: string) => {
    if (!t) return
    const prev = out[out.length - 1]
    if (prev && prev.origin === "user") out[out.length - 1] = { text: prev.text + t, origin: "user" }
    else out.push({ text: t, origin: "user" })
  }
  // Mutable map view so nested resolution behaves identically to resolveNodeRefs
  // (which takes a ReadonlyMap and never mutates). resolveNodeRefs accepts a
  // ReadonlyMap, so this is just a typed reuse of the same instance.
  let last = 0
  for (const m of nodeRefTokens(text)) {
    const idx = m.index ?? 0
    const { name, fallback } = parseNodeRef(m[1])
    if (RESERVED_TEMPLATE_VARS.has(name)) {
      // resolveNodeRefs leaves reserved vars literal — fold into the gap push.
      continue
    }
    // exact key first, then lowercase-canonical (node-name vars are
    // case-insensitive; the refMap is canonical-keyed) — mirrors resolveNodeRefs.
    const output = refMap.get(name) ?? refMap.get(canonicalVarName(name))
    if (output !== undefined) {
      // Connected output (even empty string) → resolved value, tagged variable.
      pushUser(text.slice(last, idx))
      // Nested refs inside the value expand to the same fixed point.
      out.push({ text: resolveNodeRefs(output, refMap), origin: "variable" })
      last = idx + m[0].length
    } else if (fallback !== null) {
      // Absent/empty + `|| fallback` → the author-typed default (user text).
      pushUser(text.slice(last, idx))
      pushUser(resolveNodeRefs(fallback, refMap))
      last = idx + m[0].length
    }
    // Absent + no `||` → literal `{name}`: left for the next gap push.
  }
  pushUser(text.slice(last))
  return out
}

// A Text wired to a list says each run its words with the names filled in for that
// row (`readWordsInRow`); its reader may not import this module (import cycle).
registerWordsInRowReader((text, row, { nodes, edges }) => {
  const words = (text.data as { readonly text?: string }).text?.trim() ?? ""
  if (!words.includes("{")) return words
  return resolveTextRefs(words, buildNodeRefMap(text.id, nodes, edges, row)) ?? ""
})
