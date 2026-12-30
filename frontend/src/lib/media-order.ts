/** `items` in the order their user set by hand: those it names first, then the rest as they come. */
export function applyMediaOrder<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  if (!order.length) return [...items]
  const ordered: T[] = []
  const seen = new Set<string>()
  for (const id of order) {
    if (seen.has(id)) continue
    // A source that brings several files keeps them together, in their order.
    ordered.push(...items.filter((i) => i.id === id))
    seen.add(id)
  }
  for (const item of items) {
    if (!seen.has(item.id)) {
      ordered.push(item)
    }
  }
  return ordered
}
