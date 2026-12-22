/**
 * The rows `spliceDelimitedRows` returns (`after`: the rows before the
 * pasted row, the pasted row edited, the new rows split from the text, then
 * the rows after it, the end cut at the table's limit) with every row the
 * paste did not touch kept as the same object as in `before`, so its key
 * (`list-keys`), and an upload or a failure waiting in it, stays with it.
 * Rows are told by their place in that shape, never by their values (a new
 * row can hold the same text as an old one). The values are `after`'s.
 */
export function keepUnchangedRows(
  before: readonly (readonly string[])[],
  after: readonly string[][],
  rowIndex: number,
  totalProduced: number,
): string[][] {
  const inserted = totalProduced - before.length
  return after.map((row, i) => {
    if (i < rowIndex) return before[i] as string[]
    if (i > rowIndex + inserted) return before[i - inserted] as string[]
    return row
  })
}
