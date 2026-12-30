/**
 * The pictures further upstream that a Generate Image run sends when it has none of
 * its own: those behind the text steps wired to it (`collectAncestorRefs`). In a run
 * that a list makes, each wire on the way is read in the run's row, as the run reads
 * its own wires (`wire-reading.ts`): a blank row brings nothing.
 */
import { collectAncestorRefs, IMAGE_REF_TYPES, PASSTHROUGH_TYPES } from "@nodaro/shared/entities"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodesOf, wiresInto } from "./graph-index"
import { fileAddress, isOnlyForAFile } from "./wire-landing"
import { columnRows, listWireDefault, namesOneValue, placeOnWire, readWire, type OutputList, type WirePick } from "./wire-reading"

/** How an engine reads one node of its graph. */
export interface PictureReader<Node> {
  /** The picture it shows. */
  readonly pictureOf: (node: Node) => string | undefined
  /** The list one of its outputs holds; none for an output of one value. */
  readonly listOf: (node: Node, pip: string | null | undefined) => OutputList | undefined
}
type GraphNode = { readonly id: string; readonly type?: string; readonly data?: unknown }

const pickOf = (wire: FanOutGraphEdge): WirePick | undefined => (wire.data ?? undefined) as WirePick | undefined

/** Each picture once per node that has it: a price counts one for each. `row` is undefined for a run that no list makes. */
export function picturesFurtherUp<Node extends GraphNode>(
  nodeId: string,
  { nodes, edges }: { readonly nodes: readonly Node[]; readonly edges: readonly FanOutGraphEdge[] },
  row: number | undefined,
  { pictureOf, listOf }: PictureReader<Node>,
): string[] {
  if (row === undefined) {
    return collectAncestorRefs(nodeId, nodes as unknown as Parameters<typeof collectAncestorRefs>[1], [...edges], (node) => pictureOf(node as unknown as Node))
  }
  const nodeOf = nodesOf(nodes) as unknown as (id: string) => Node | undefined
  const into = wiresInto(edges)
  const readOf = (wire: FanOutGraphEdge, source: Node, at: number | undefined) =>
    readWire(listOf(source, wire.sourceHandle), pickOf(wire), listWireDefault(source.type ?? "", wire.sourceHandle), at)

  // A picture wired to the node itself that is blank for this row leaves the run without one.
  const type = nodeOf(nodeId)?.type ?? ""
  const lacksItsOwn = into(nodeId).some((wire) => {
    const source = nodeOf(wire.source)
    const isForAPicture = IMAGE_REF_TYPES.has(source?.type ?? "") || isOnlyForAFile(type, wire.targetHandle)
    return source && isForAPicture && readOf(wire, source, row).kind === "none"
  })
  if (lacksItsOwn) return []

  const pictures: string[] = []
  const met = new Set([nodeId])
  /** The wires still to follow, the next one last, each with the row its values are read in: none behind a step that made one thing of all rows. */
  const ahead: { readonly wire: FanOutGraphEdge; readonly at: number | undefined }[] = []
  const follow = (id: string, at: number | undefined) => ahead.push(...[...into(id)].reverse().map((wire) => ({ wire, at })))
  follow(nodeId, row)
  for (let next = ahead.pop(); next; next = ahead.pop()) {
    const { wire, at } = next
    const source = nodeOf(wire.source)
    if (!source || met.has(source.id)) continue
    const list = listOf(source, wire.sourceHandle)
    const isColumn = at !== undefined && nodeOf(wire.target)?.type === "list"
    const reading = at === undefined ? ({ kind: "shown" } as const) : isColumn ? columnRows(list, pickOf(wire)) : readOf(wire, source, at)
    if (reading.kind === "none") continue
    if (IMAGE_REF_TYPES.has(source.type ?? "")) {
      const picture = reading.kind === "shown" ? pictureOf(source)?.trim() : fileAddress(isColumn ? reading.values[at] : reading.values.find(fileAddress))
      if (picture) pictures.push(picture)
      met.add(source.id)
    } else if (PASSTHROUGH_TYPES.has(source.type ?? "")) {
      if (isColumn && reading.kind === "values" && !reading.values[at]?.trim()) continue
      met.add(source.id)
      follow(source.id, rowBehind(source, isColumn && !namesOneValue(pickOf(wire)) ? { ...wire, data: { ...pickOf(wire), outputMode: "each" } } : wire, list, at))
    }
  }
  return pictures
}

/** The row in which the wires into a text step are read, for a run that reads the step in `at`. */
function rowBehind({ type = "" }: GraphNode, wire: FanOutGraphEdge, list: OutputList | undefined, at: number | undefined): number | undefined {
  if (at === undefined || type === "text-prompt") return at
  // One text split into many, or many joined into one: its rows are not those of what it was made of.
  const isByRow = type === "list" || ((type === "llm-chat" || type === "ai-writer") && wire.sourceHandle !== "items" && (list?.rows.length ?? 0) > 1)
  return isByRow && list ? placeOnWire(list, pickOf(wire), listWireDefault(type, wire.sourceHandle), at) : undefined
}
