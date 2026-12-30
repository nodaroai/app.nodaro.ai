/**
 * A list a run saved on its node, as both run engines and a price read it back:
 * its texts, an empty one kept in its place. Undefined when what was saved there
 * is no list, so one odd value in a stored workflow stops neither a run nor an
 * estimate.
 */
export const savedStringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined

/**
 * The rows typed into a List, as both run engines and a price read them. What a
 * client or an import wrote there that is no row is skipped, and a cell that is
 * no text is an empty one.
 */
export const savedListRows = (value: unknown): string[][] =>
  Array.isArray(value)
    ? value.filter((row): row is unknown[] => Array.isArray(row)).map((row) => row.map((cell) => (typeof cell === "string" ? cell : "")))
    : []

/**
 * The rows a run reads in a List of one column that it was given items for: an
 * app's page and a caller of the app send what was entered as `items`, a text
 * per row, beside the table the List was saved with (`columns`, `rows`). What
 * was entered stands in for the saved rows, however many there are of either,
 * and the reader leaves `items` out, so that nothing after it finds two lists.
 * Undefined where there is nothing to replace: a List from before columns, or
 * no `items` sent as a list. The server's run and the price on the app's page
 * both ask here.
 */
export const enteredListRows = ({ columns, items }: Readonly<Record<string, unknown>>): string[][] | undefined =>
  Array.isArray(columns) && Array.isArray(items) ? items.map((item: unknown) => [typeof item === "string" ? item : String(item ?? "")]) : undefined

/** The text in this column of the first of those rows: what a List hands on as one value. "" when it holds none. */
export const firstListCell = (value: unknown, column = 0): string => {
  const cell = Array.isArray(value) ? value.find((row): row is unknown[] => Array.isArray(row))?.[column] : undefined
  return typeof cell === "string" ? cell.trim() : ""
}
