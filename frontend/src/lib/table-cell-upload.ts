import { listItemKeyAt, nodeDataNow, nodeListItem, nodeListItemUploadTarget, nodeTarget, writeNodeListItem, type NodeListItem } from "@/lib/upload-target"
import type { UploadTarget } from "@/lib/upload-tracker"
import type { LoopColumn } from "@/types/nodes"

/**
 * A table node's cell (a List/Loop node's `rows` × `columns`) as an upload's
 * target: the row is told by its in-memory key (`list-keys`), the column by
 * its id, so a result lands in the cell it was picked for wherever its row
 * or column has moved, and nowhere when either is gone.
 */

const rowsOf = (data: Record<string, unknown>): readonly unknown[] | undefined => data.rows as string[][] | undefined

/** The id a cell's upload is tracked under, from the rows as a component shows them. */
export function tableCellUploadId(nodeId: string, rows: readonly (readonly string[])[], rowIndex: number, columnId: string): string {
  return `${nodeId}:cell-${listItemKeyAt(nodeTarget(nodeId), "rows", rows, rowIndex) ?? `new-${rowIndex}`}-${columnId}`
}

/** The row at `rowIndex` of the node's table now, or null when there is none. */
export function tableRow(nodeId: string, rowIndex: number): NodeListItem | null {
  return nodeListItem(nodeTarget(nodeId), "rows", rowsOf, rowIndex)
}

/** The id the upload into `row`'s cell of `columnId` is tracked under (the same as {@link tableCellUploadId}). */
export function tableRowCellUploadId(row: NodeListItem, columnId: string): string {
  return `${row.node.nodeId}:cell-${row.key}-${columnId}`
}

/** Writes `value` into `row`'s cell of `columnId`, wherever both are now; false (nothing written) when either is gone. */
export function writeTableCell(row: NodeListItem, columnId: string, value: string): boolean {
  return writeNodeListItem(row, (data, at) => {
    const columnIndex = ((data.columns as LoopColumn[] | undefined) ?? []).findIndex((c) => c.id === columnId)
    if (columnIndex < 0) return null
    const rows = (rowsOf(data) ?? []) as readonly (readonly string[])[]
    return {
      rows: rows.map((cells, i) => {
        if (i !== at) return cells
        const next = [...cells]
        while (next.length <= columnIndex) next.push("")
        next[columnIndex] = value
        return next
      }),
    }
  })
}

const hasColumn = (data: Record<string, unknown>, columnId: string): boolean =>
  ((data.columns as LoopColumn[] | undefined) ?? []).some((c) => c.id === columnId)

/** The tracker's view of `row`'s cell of `columnId`: it waits while the node exists, and ends when the row or the column is gone. */
export function tableCellUploadTarget(row: NodeListItem, columnId: string): UploadTarget {
  const rowTarget = nodeListItemUploadTarget(row)
  return {
    ...rowTarget,
    gone: () => {
      if (rowTarget.gone()) return true
      const data = nodeDataNow(row.node)
      return !data || !hasColumn(data, columnId)
    },
  }
}
