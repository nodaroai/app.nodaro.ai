/**
 * The per-run fees of the use-case nodes on a graph, as a quote counts them
 * (decided 2026-10-13): a node fed by a List (or any Each wire, or repeated)
 * runs once per item — each run its own wrapper and its own fee — so each fee
 * counts once per run the node makes, read on the graph as saved (UNEXPANDED:
 * the node itself, its own wires). Pure.
 */
export function usecaseFeesTotal<N extends { readonly id?: string }>(
  fees: ReadonlyArray<{ readonly nodeId: string; readonly creditId: string }>,
  /** One fee's credits (the price table's lookup). */
  feeOf: (creditId: string) => number,
  nodes: ReadonlyArray<N>,
  /** How often the priced run runs a node of the graph. */
  runsOf: (node: N) => number,
): number {
  if (fees.length === 0) return 0
  const byId = new Map(nodes.map((n) => [n.id, n] as const))
  return fees.reduce((total, f) => {
    const node = byId.get(f.nodeId)
    return total + (node ? runsOf(node) : 1) * feeOf(f.creditId)
  }, 0)
}
