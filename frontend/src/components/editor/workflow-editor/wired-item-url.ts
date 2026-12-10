import { extractNodeOutput } from "./execution-graph"
import { extractNodeOutputAsList } from "./node-input-resolver"
import { resolveIndex } from "@nodaro/shared/workflow"

/**
 * The value one wire carries, read the way the run reads it: a wire set to
 * "Item" (or "item:N") picks that item of its source's list output; any other
 * wire reads the output itself. Used by the overlay nodes' upstream readers, so
 * their previews show the layer each wire picks, not the list's first item.
 */
export function wiredItemUrl(
  src: Parameters<typeof extractNodeOutput>[0],
  sourceHandle: string | undefined,
  edgeData: Record<string, unknown> | undefined,
): string | undefined {
  const mode = edgeData?.outputMode as string | undefined
  if (mode === "item" || mode?.startsWith("item:")) {
    const list = extractNodeOutputAsList(src, sourceHandle) ?? []
    if (list.length > 0) {
      const idx = mode === "item"
        ? resolveIndex((edgeData?.itemIndex as string | undefined) ?? "1", list.length)
        : Number.parseInt(mode.split(":")[1] ?? "0", 10)
      return list[idx] ?? list[0]
    }
  }
  return extractNodeOutput(src, sourceHandle)
}
