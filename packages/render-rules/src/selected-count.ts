/**
 * How many items a selector keeps of a list, counted without building the
 * list: the estimate's count of a fan-out (`selectedFanOutCount`), which may be
 * read off a setting or multiplied through nested fan-outs, so it must cost the
 * same however long the list it stands for is, and however many items of it an
 * expression names.
 *
 * A wire hands on an item as often as its expression names it
 * (`selectedItemCount`), a Selector node once (`selectedPlaces`).
 */
import {
  isDefaultSelectorConfig,
  listExpressionTerms,
  resolveIndex,
  selectorRangeStep,
  type SelectorFields,
} from "@nodaro/shared/workflow"

/** The most items a pick is written out to: one that names more of them is counted. A pick that names each item once has no more than the list. */
export const PICKS_WRITTEN_AT_MOST = 10_000

/** A walk over a list, by the places it starts and ends at in a list of `n` items. `step` is a whole number, never 0. */
interface Walk {
  readonly from: (n: number) => number
  readonly to: (n: number) => number
  readonly step: number
}

const EVERY_ITEM: Walk = { from: () => 0, to: (n) => n - 1, step: 1 }

/** The walks of a selector: one for each term of a list expression, else the one of its range. */
function walksOf(edgeData: SelectorFields | undefined): readonly Walk[] {
  if (isDefaultSelectorConfig(edgeData)) return [EVERY_ITEM]
  if (edgeData?.selectorMode === "list") {
    const terms = listExpressionTerms(edgeData.listExpression ?? "")
    if (!terms || terms.length === 0) return [EVERY_ITEM]
    return terms.map((term) => {
      const [from, to, step] = term.kind === "index" ? [term.token, term.token, 1] : [term.from, term.to, term.step]
      return { from: (n) => resolveIndex(from, n), to: (n) => resolveIndex(to, n), step }
    })
  }
  return [{
    from: (n) => resolveIndex(edgeData?.rangeFrom ?? "1", n, "1"),
    to: (n) => resolveIndex(edgeData?.rangeTo ?? "last", n, "last"),
    step: selectorRangeStep(edgeData?.rangeStep),
  }]
}

/**
 * How many positions a walk visits in a list of `n` items, as the selector
 * walks them (`applyRange`, `resolveListExpression`): forward for a positive
 * step, backward for a negative one, none when the direction does not reach the
 * end.
 */
function keptBy({ from, to, step }: Walk, n: number): number {
  const distance = step > 0 ? to(n) - from(n) : from(n) - to(n)
  return distance < 0 ? 0 : Math.floor(distance / Math.abs(step)) + 1
}

/** What a selector keeps of a list of `n` items, 1 at least: by each term of a list expression, else at once. */
const keptByTerm = (n: number, edgeData: SelectorFields | undefined): readonly number[] => walksOf(edgeData).map((walk) => keptBy(walk, n))

const sumOf = (counts: readonly number[]): number => counts.reduce((sum, count) => sum + count, 0)

/** A length as a whole number of items: none for one that is not a number of at least 1, the largest exact integer for one past it. */
const itemsIn = (length: number): number => (length > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : length >= 1 ? Math.floor(length) : 0)

/**
 * How many items `selectListItems` keeps of a list of `length` items, counted
 * without building the list: the same rules (a range as `applyRange` walks it,
 * its step read by `selectorRangeStep`; a list expression term by term; a
 * malformed or empty expression as every item), in arithmetic. Equal to
 * `selectListItems(items, edgeData).length` for any `items` of that length. A
 * length that is not a number of at least 1 counts as none; one past the
 * largest exact integer counts as that integer.
 */
export function selectedItemCount(length: number, edgeData: SelectorFields | undefined): number {
  const n = itemsIn(length)
  return n === 0 ? 0 : sumOf(keptByTerm(n, edgeData))
}

/** Whether a selector names so many items of a list, each as often as it does, that they are counted and not written out. */
export const namesTooManyToWrite = (length: number, edgeData: SelectorFields | undefined): boolean =>
  selectedItemCount(length, edgeData) > Math.max(length, PICKS_WRITTEN_AT_MOST)

/**
 * Whether a selector keeps as many items of every longer list as of one of
 * `length`, 1 at least. A term that keeps as many of the longest list there is
 * keeps as many of each one between. Each is asked by itself: one may gain
 * what another loses.
 */
export function keepsAsManyOfLonger(length: number, edgeData: SelectorFields | undefined): boolean {
  const ofLongest = keptByTerm(Number.MAX_SAFE_INTEGER, edgeData)
  return keptByTerm(length, edgeData).every((kept, term) => kept === ofLongest[term])
}

/**
 * The most a walk keeps of any list of 1 to `most` items. With places counted
 * from the end that may be a list between the two: "last-99" to "50" keeps
 * nothing of 150 items and fifty of a hundred. How far apart its two ends are
 * changes evenly with the length, but for the lengths at which one of them
 * reaches the end or the start of the list: the most is at one of these.
 */
function mostKeptBy(walk: Walk, most: number): number {
  const turns = [walk.from, walk.to].flatMap((end) => {
    const place = end(Number.MAX_SAFE_INTEGER)
    // From the start of the list, or from its end.
    return [place + 1, Number.MAX_SAFE_INTEGER - place]
  })
  return Math.max(...[1, most, ...turns].map((length) => keptBy(walk, Math.min(Math.max(length, 1), most))))
}

/** The most items a selector keeps of any list of 1 to `length` items, each as often as it names it: so many, or fewer. */
export function mostSelectedUpTo(length: number, edgeData: SelectorFields | undefined): number {
  const most = itemsIn(length)
  return most === 0 ? 0 : sumOf(walksOf(edgeData).map((walk) => mostKeptBy(walk, most)))
}

/** So many places at least, and at most. */
export interface PlaceCount {
  readonly least: number
  readonly most: number
}

/** Every `step`th place from `first` to `last`. */
interface Stretch {
  readonly first: number
  readonly last: number
  readonly step: number
}

const placesIn = (stretches: readonly Stretch[]): number => stretches.reduce((sum, { first, last, step }) => sum + (last - first) / step + 1, 0)

/** The places the walks visit in a list of `n` items, those of one step and one remainder together: no two stretches of a set share a place. */
function stretchesOf(walks: readonly Walk[], n: number): ReadonlyArray<readonly Stretch[]> {
  const sets = new Map<string, Stretch[]>()
  for (const walk of walks) {
    const kept = keptBy(walk, n)
    if (kept === 0) continue
    const [start, step] = [walk.from(n), kept === 1 ? 1 : Math.abs(walk.step)]
    const reach = (kept - 1) * step
    const first = walk.step > 0 ? start : start - reach
    const key = `${step}/${first % step}`
    const set = sets.get(key) ?? []
    set.push({ first, last: first + reach, step })
    sets.set(key, set)
  }
  return [...sets.values()].map((set) => {
    const apart: Stretch[] = []
    for (const next of set.sort((a, b) => a.first - b.first)) {
      const before = apart[apart.length - 1]
      if (before && next.first <= before.last) apart[apart.length - 1] = { ...before, last: Math.max(before.last, next.last) }
      else apart.push(next)
    }
    return apart
  })
}

/**
 * How many different places of a list of `length` items a selector names: an
 * item named twice is one. Every place is marked once per step and remainder it
 * is named with, so an expression that names them over and over costs its own
 * length and the list's, not the sum of what it names. Of a list of more than
 * `PICKS_WRITTEN_AT_MOST` items named with several steps: between those of the
 * step that names the most and those of all of them.
 */
export function selectedPlaces(length: number, edgeData: SelectorFields | undefined): PlaceCount {
  const n = itemsIn(length)
  const sets = n === 0 ? [] : stretchesOf(walksOf(edgeData), n)
  const counts = sets.map(placesIn)
  if (sets.length < 2) return { least: sumOf(counts), most: sumOf(counts) }
  if (n > PICKS_WRITTEN_AT_MOST) return { least: counts.reduce((most, count) => Math.max(most, count), 0), most: Math.min(n, sumOf(counts)) }
  const named = new Uint8Array(n)
  let count = 0
  for (const { first, last, step } of sets.flat()) {
    for (let place = first; place <= last && count < n; place += step) {
      if (named[place]) continue
      named[place] = 1
      count++
    }
  }
  return { least: count, most: count }
}

/**
 * The most different places a selector names in any list of 1 to `length`
 * items, and the most it leaves. One item more in the list gives a term one
 * place more at the most, so what a term leaves never shrinks as the list grows:
 * all terms together leave no more than the one that names the most.
 */
export function mostPlacesUpTo(length: number, edgeData: SelectorFields | undefined): { readonly picked: number; readonly rest: number } {
  const most = itemsIn(length)
  if (most === 0) return { picked: 0, rest: 0 }
  const widest = keptByTerm(most, edgeData).reduce((widest, kept) => Math.max(widest, kept), 0)
  return { picked: Math.min(most, mostSelectedUpTo(most, edgeData)), rest: most - widest }
}
