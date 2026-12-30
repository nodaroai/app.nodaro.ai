/**
 * The runs of a node as its price reads them: in groups that get the same inputs
 * (`RunCounter.groups`, `@nodaro/render-rules`), told apart further by the clips
 * and sounds that the server prices a run by (`runsQuotedApart`) and by the
 * pictures an image model is charged for (`picturesByRow`), and by how long the
 * saved take is that each of them gets (`takesByRow`). Each group is
 * priced as a node of its own, on a view of the canvas that holds what one of its
 * runs gets, and `creditsOfRuns` adds them up.
 */
import { picturesByRow, showingTakes, takesByRow, withoutWires, type RunCounter, type RunGroup } from "@nodaro/render-rules"
import { pricedGraph, type PricedGraph } from "@/lib/priced-graph"
import { runCounter } from "@/lib/run-counts"
import { NO_RERUNS, PRICED_AS_RUN } from "@/lib/run-engine"
import { runsQuotedApart } from "@/lib/seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const known = new WeakMap<RunCounter, Map<string, { readonly data: WorkflowNode["data"]; readonly groups: readonly RunGroup[] }>>()

/** The groups of the runs that this run of the canvas makes of the node; none where it makes no run, or the node is not on it. */
export function groupsOfRuns(node: WorkflowNode, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], rerunIds: ReadonlySet<string>): readonly RunGroup[] {
  const counter = runCounter(nodes, edges, rerunIds)
  const ofNodes = known.get(counter) ?? new Map<string, { readonly data: WorkflowNode["data"]; readonly groups: readonly RunGroup[] }>()
  known.set(counter, ofNodes)
  const was = ofNodes.get(node.id)
  if (was?.data === node.data) return was.groups
  const plain = counter.groups(node.id)
  const groups = plain[0]?.row === undefined ? plain : toldApart(node, nodes, edges, rerunIds, counter) ?? plain
  ofNodes.set(node.id, { data: node.data, groups })
  return groups
}

/** The groups by what else tells the price of a run; undefined where nothing does. */
function toldApart(node: WorkflowNode, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], rerunIds: ReadonlySet<string>, counter: RunCounter): readonly RunGroup[] | undefined {
  const pictures = picturesByRow(node, { nodes, edges, rerunIds, itemsOnWire: counter.itemsOnWire }, counter.valueOnWire)
  // Of a group that `rowOf` names no row for, the run with the most pictures is priced.
  if (pictures) return counter.groups(node.id, pictures.alike).map((group) => ({ ...group, row: pictures.rowOf(group.row) }))
  const quoted = runsQuotedApart(node, nodes, edges, rerunIds, counter.runsOnWire)
  const takes = takesByRow(node.id, nodes, edges, counter.nodeRuns(node.id)?.count ?? 0, counter.valueOnWire)
  if (!takes) return quoted && counter.groups(node.id, quoted)
  return takes.on(counter.groups(node.id, (row) => JSON.stringify([quoted?.(row), takes.alike(row)])))
}

/** Whether all runs get what the canvas shows of the node: one price, on the canvas as it is, stands for each. */
export function runsAreAlike(groups: readonly RunGroup[]): boolean {
  const [first, ...others] = groups
  return !first || (others.length === 0 && !first.rest && !first.takes && first.empty.size === 0 && Object.keys(first.settings).length === 0)
}

/** The canvas, its wires as they carry, where the runs one press of Run makes of the node do not all cost the same; undefined where they do. */
export function canvasOfUnlikeRuns(node: WorkflowNode, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): PricedGraph | undefined {
  const graph = pricedGraph(nodes, edges)
  return runsAreAlike(groupsOfRuns(node, graph.nodes, graph.edges, NO_RERUNS)) ? undefined : graph
}

/** A canvas on which `node` is one of its runs. */
export interface RunView {
  readonly node: WorkflowNode
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
}

/** What the runs of a group get: a wire whose list is blank for them is not there, and a setting that a list fills in is the node's own. */
export function viewOfRuns({ row, start, sent, empty, settings, takes, rest }: RunGroup, node: WorkflowNode, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): RunView {
  const { fieldMappings, ...data } = node.data as Record<string, unknown>
  const mapped = Object.entries((fieldMappings ?? {}) as Record<string, unknown>).filter(([field]) => !Object.hasOwn(settings, field))
  const filled = new Set(Object.keys(settings).map((field) => `field-${field}`))
  const gone: ReadonlySet<unknown> = empty
  const run = { ...node, data: { ...data, ...settings, ...(mapped.length > 0 && { fieldMappings: Object.fromEntries(mapped) }), [PRICED_AS_RUN]: { row, start, ...(sent && { sent }), ...(rest && { isRest: true }) } } } as WorkflowNode
  const wires = withoutWires(edges, node.id, (edge) => gone.has(edge) || filled.has(edge.targetHandle ?? ""))
  const showing = takes ? showingTakes(nodes, takes) : nodes
  // An array of its own: what is read of a canvas is kept by its wires.
  return { node: run, nodes: showing.map((one) => (one.id === node.id ? run : one)), edges: [...wires] }
}
