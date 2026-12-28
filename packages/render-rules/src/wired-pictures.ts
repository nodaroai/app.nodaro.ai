/**
 * The pictures the wires brought one run, in the order the run sends them. The
 * resolver records each where it places it, so a run in a row sorts that row's
 * pictures and no source is asked again.
 */
export interface WiredPicture {
  readonly wireId: string
  /** The node its wire comes from, which an order set by hand names. */
  readonly sourceId: string
  readonly targetHandle: string | null
  readonly url: string
}

/** The pictures of the sources that `order` names, in that order, then the others as they were wired. */
export function picturesInHandOrder(wired: readonly WiredPicture[], order: readonly string[] | undefined): readonly string[] {
  return sortedByHand(wired, order ?? []).map(({ url }) => url)
}

function sortedByHand(wired: readonly WiredPicture[], order: readonly string[]): readonly WiredPicture[] {
  const placeOf = new Map<string, number>()
  for (const id of order) if (!placeOf.has(id)) placeOf.set(id, placeOf.size)
  const place = ({ sourceId }: WiredPicture) => placeOf.get(sourceId) ?? placeOf.size
  return [...wired].sort((a, b) => place(a) - place(b))
}

/**
 * The picture a Modify Image run edits and those that go along. Each run edits its
 * own row's picture on Image, whichever wire was drawn first, then another picture
 * there; with none on Image, the one stored in the node, then a picture on another
 * input. An order set by hand sorts the pictures it names and the first of them is
 * edited; a row on Image that it does not name (a list wired after the order was
 * set) stays the one that is edited. `driving`: the wires whose lists make the runs.
 */
export function modifyImageSources(
  wired: readonly WiredPicture[],
  order: readonly string[] | undefined,
  stored: string | undefined,
  driving: readonly string[] = [],
): { readonly source: string | undefined; readonly references: readonly string[] } {
  const makesTheRuns = ({ wireId }: WiredPicture) => driving.includes(wireId)
  const isOnImage = ({ targetHandle }: WiredPicture) => targetHandle === "image"
  const rowFirst = (of: readonly WiredPicture[]) => [...of.filter(makesTheRuns), ...of.filter((p) => !makesTheRuns(p))]
  const onImage = wired.filter(isOnImage)
  const pictures = [...rowFirst(onImage), ...rowFirst(wired.filter((p) => !isOnImage(p)))]
  const named = new Set(order)
  const isOrdered = pictures.some(({ sourceId }) => named.has(sourceId))
  const leads = (p: WiredPicture) => isOnImage(p) && makesTheRuns(p) && !named.has(p.sourceId)
  const sorted = isOrdered ? [...pictures.filter(leads), ...sortedByHand(pictures.filter((p) => !leads(p)), order ?? [])] : pictures
  const urls = sorted.map(({ url }) => url)
  const [source, ...rest] = !isOrdered && onImage.length === 0 && stored ? [stored, ...urls] : urls
  return { source: source ?? stored, references: rest.filter((url) => url !== source) }
}
