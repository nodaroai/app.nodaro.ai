/**
 * Which saved take each run of a node is made on, where the takes are not equally
 * long. A node whose runs a batch makes gets another take in each run, while a
 * length is read off the take that the batch's card shows (`activeTake`): a price
 * per second needs, for each run, the graph as if the card showed that run's take.
 */
import type { FanOutGraphEdge } from "./clip-fan-out"
import type { RunGroup } from "./run-groups"

interface TakesNode {
  readonly id?: string
  readonly type?: string | null
  readonly data?: unknown
}
interface Take {
  readonly nodeId: string
  readonly place: number
}
interface UnequalTakes {
  /** The takes at an address, of the nodes whose takes are not equally long. */
  readonly byUrl: ReadonlyMap<string, readonly Take[]>
  /** The place of the longest take of each of those nodes; one of unknown length counts as the longest. */
  readonly longest: ReadonlyMap<string, number>
}

/** The most runs of one node that are told apart by their take: each of more is priced on the longest. */
const RUNS_TOLD_APART = 200

const read = new WeakMap<object, UnequalTakes>()

function unequalTakesIn(nodes: readonly TakesNode[]): UnequalTakes {
  const known = read.get(nodes)
  if (known) return known
  const byUrl = new Map<string, Take[]>()
  const longest = new Map<string, number>()
  for (const { id, data } of nodes) {
    const rows = (data as { readonly generatedResults?: unknown } | null | undefined)?.generatedResults
    if (id === undefined || !Array.isArray(rows) || rows.length < 2) continue
    const lengths = rows.map((row: { readonly duration?: unknown } | null | undefined) => (typeof row?.duration === "number" && row.duration > 0 ? row.duration : Infinity))
    if (lengths.every((length) => length === lengths[0])) continue
    longest.set(id, lengths.reduce((most, length, place) => (length > lengths[most]! ? place : most), 0))
    rows.forEach((row: { readonly url?: unknown } | null | undefined, place) => {
      if (typeof row?.url !== "string" || row.url === "") return
      const takes = byUrl.get(row.url)
      if (takes) takes.push({ nodeId: id, place })
      else byUrl.set(row.url, [{ nodeId: id, place }])
    })
  }
  const found = { byUrl, longest }
  read.set(nodes, found)
  return found
}

export interface TakesByRow {
  /** What tells the runs apart by the take they get (`RunCounter.groups`). */
  readonly alike: (row: number | undefined) => string
  /** The groups, each with the takes its runs get. The runs that are not told apart get the longest. */
  readonly on: (groups: readonly RunGroup[]) => readonly RunGroup[]
}

/** By node, the place of its longest take, of the nodes whose takes are not equally long. */
export const longestTakes = (nodes: readonly TakesNode[]): ReadonlyMap<string, number> => unequalTakesIn(nodes).longest

/** The takes that the runs of a node get; undefined where no wire brings it takes of different lengths. `rows`: how many runs it makes. */
export function takesByRow(nodeId: string, nodes: readonly TakesNode[], edges: readonly FanOutGraphEdge[], runs: number, valueOnWire: (wire: FanOutGraphEdge, row: number) => string | undefined): TakesByRow | undefined {
  const { byUrl, longest } = unequalTakesIn(nodes)
  if (byUrl.size === 0) return undefined
  const wires = edges.filter((edge) => edge.target === nodeId && valueOnWire(edge, 0) !== undefined)
  if (wires.length === 0) return undefined
  const takesOf = (row: number): ReadonlyMap<string, number> => new Map(wires.flatMap((wire) => (byUrl.get(valueOnWire(wire, row) ?? "") ?? []).map(({ nodeId: id, place }) => [id, place] as const)))
  const isTold = runs <= RUNS_TOLD_APART
  return {
    alike: (row) => (row === undefined || !isTold ? "" : [...takesOf(row)].join(" ")),
    on: (groups) => groups.map((group) => {
      if (group.row === undefined && !group.rest) return group
      const takes = group.row === undefined || !isTold ? longest : takesOf(group.row)
      return takes.size === 0 ? group : { ...group, takes }
    }),
  }
}

const shown = new WeakMap<object, Map<string, readonly TakesNode[]>>()

/** The nodes as if each of these showed that take. The same array for the same takes. */
export function showingTakes<T extends TakesNode>(nodes: readonly T[], takes: ReadonlyMap<string, number>): readonly T[] {
  if (takes.size === 0) return nodes
  const made = shown.get(nodes) ?? new Map<string, readonly TakesNode[]>()
  shown.set(nodes, made)
  const key = [...takes].join(" ")
  const known = made.get(key) as readonly T[] | undefined
  if (known) return known
  const view = nodes.map((node) => {
    const place = node.id === undefined ? undefined : takes.get(node.id)
    return place === undefined ? node : { ...node, data: { ...(node.data as Record<string, unknown>), activeResultIndex: place } }
  })
  made.set(key, view)
  return view
}
