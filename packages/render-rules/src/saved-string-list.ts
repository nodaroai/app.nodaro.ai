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

/** The text in this column of the first of those rows: what a List hands on as one value. "" when it holds none. */
export const firstListCell = (value: unknown, column = 0): string => {
  const cell = Array.isArray(value) ? value.find((row): row is unknown[] => Array.isArray(row))?.[column] : undefined
  return typeof cell === "string" ? cell.trim() : ""
}
