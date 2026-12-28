/**
 * The wires of a saved graph, each handle a name or none. A graph saved through
 * the API can hold anything there, and what is not a name names no handle. A
 * run and its estimate both take a graph's wires through this as it comes in,
 * so they read such a wire alike. Returns the input array itself when no wire
 * changes.
 */
export function withNamedHandles<E extends object>(edges: readonly E[]): E[] {
  const handlesOf = (edge: E) => edge as { readonly sourceHandle?: unknown; readonly targetHandle?: unknown }
  const isNamed = (handle: unknown) => handle === undefined || handle === null || typeof handle === "string"
  if (edges.every((edge) => isNamed(handlesOf(edge).sourceHandle) && isNamed(handlesOf(edge).targetHandle))) return edges as E[]
  const nameOf = (handle: unknown) => (isNamed(handle) ? handle : null)
  return edges.map((edge) => ({ ...edge, sourceHandle: nameOf(handlesOf(edge).sourceHandle), targetHandle: nameOf(handlesOf(edge).targetHandle) }))
}
