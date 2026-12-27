/**
 * A list a run saved on its node, as both run engines and a price read it back:
 * its texts, an empty one kept in its place. Undefined when what was saved there
 * is no list, so one odd value in a stored workflow stops neither a run nor an
 * estimate.
 */
export const savedStringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined
