/**
 * The searches the video fold (`assemble-video-input.ts`) runs over the limit:
 * which shorter forms to take (step 1) and which framing-and-motion picks to
 * drop (step 3). Pure: every length is the caller's `measure`, the framed length
 * the model receives.
 */

/**
 * The most candidates step 1's best fit searches exhaustively within one stage:
 * 2^8 = 256 framed measurements at worst. Step 3 has the same budget
 * ({@link DROP_SEARCH_BUDGET}). Through the reference resolver on a laptop one
 * measurement costs about 0.1 ms, so a search costs 20-40 ms; eleven
 * candidates (2,048 measurements) took 0.2-0.3 s, and the editor's preview runs
 * this fold as the user types.
 *
 * Above it, step 1 is not exhaustive: it takes one shorter form at a time
 * ({@link shortenGreedily}), which can keep less text than the search would.
 * Step 3 stays exact above it while the fewest drops that fit are found within
 * the budget (always up to four drops among nine picks, three among ten or
 * eleven, two among twelve to twenty-two); past that it drops in the fixed
 * order ({@link dropInOrder}).
 */
export const MAX_BEST_FIT_CANDIDATES = 8

/** The measurements step 3's search may take: as many as every set of {@link MAX_BEST_FIT_CANDIDATES} picks. */
export const DROP_SEARCH_BUDGET = 2 ** MAX_BEST_FIT_CANDIDATES - 1

/** The number of swaps in a combination. */
function swapCount(mask: number): number {
  let n = 0
  for (let m = mask; m > 0; m >>>= 1) n += m & 1
  return n
}

/**
 * Step 1's best fit within one stage: every combination of the shorter forms,
 * keeping the longest framed text that fits — a tie to fewer swaps, then to the
 * later clauses (bit `i` is candidate `i`, in prompt order, so of two
 * combinations with as many swaps the larger mask swaps the later ones). When
 * even all of them together do not fit, nothing does: all of them are taken.
 * `undefined` when there is no candidate.
 */
export function shortenBestFit<S>(
  state: S,
  swaps: ReadonlyArray<(s: S) => S>,
  cap: number,
  measure: (s: S) => number,
): { state: S; framedLength: number } | undefined {
  if (swaps.length === 0) return undefined
  const withSwaps = (mask: number) => swaps.reduce((s, swap, i) => ((mask >>> i) & 1 ? swap(s) : s), state)
  const all = 2 ** swaps.length - 1
  const allLength = measure(withSwaps(all))
  if (allLength > cap) return { state: withSwaps(all), framedLength: allLength }
  let best = { mask: all, length: allLength }
  for (let mask = 1; mask < all; mask++) {
    const length = measure(withSwaps(mask))
    if (length > cap) continue
    const better =
      length > best.length ||
      (length === best.length &&
        (swapCount(mask) < swapCount(best.mask) || (swapCount(mask) === swapCount(best.mask) && mask > best.mask)))
    if (better) best = { mask, length }
  }
  return { state: withSwaps(best.mask), framedLength: best.length }
}

/**
 * Step 1 above {@link MAX_BEST_FIT_CANDIDATES} candidates in a stage: one swap
 * at a time — of the swaps that make the prompt fit, the one that saves the
 * least; when none fits alone, the one that saves the most, and again. A tie
 * goes to the later clause. Not a best fit: two small swaps it never weighs
 * together can keep more than the one large swap it takes.
 */
export function shortenGreedily<S>(
  start: S,
  startLength: number,
  swaps: ReadonlyArray<(s: S) => S>,
  cap: number,
  measure: (s: S) => number,
): { state: S; framedLength: number } {
  let state = start
  let framedLength = startLength
  let pending = swaps
  while (framedLength > cap && pending.length > 0) {
    let fitting: { index: number; length: number } | undefined
    let shortest: { index: number; length: number } | undefined
    const saving: Array<{ index: number; length: number }> = []
    pending.forEach((swap, index) => {
      const length = measure(swap(state))
      // A swap that saves nothing (its text is already its shortest) is spent.
      if (length >= framedLength) return
      saving.push({ index, length })
      // `>=` / `<=`: a later clause wins a tie.
      if (length <= cap && (fitting === undefined || length >= fitting.length)) fitting = { index, length }
      if (shortest === undefined || length <= shortest.length) shortest = { index, length }
    })
    const pick = fitting ?? shortest
    if (pick === undefined) break
    state = pending[pick.index](state)
    framedLength = pick.length
    const kept = new Set(saving.map((s) => s.index))
    pending = pending.filter((_, index) => index !== pick.index && kept.has(index))
  }
  return { state, framedLength }
}

/**
 * Step 3 within the framing-and-motion rank: the FEWEST picks whose drop makes
 * the prompt fit, and of sets as large the one that spares the more important
 * picks (decided 2026-12-13 — never the character count). The candidates come
 * in the order they would go, least important first: bit `i` is candidate `i`,
 * so of two sets as large the numerically smaller mask spares the more
 * important pick, and the first fitting mask of a size is the answer.
 *
 * It tries every set of one pick, then of two, and so on, in increasing mask
 * order, and stops at the first that fits — exact as long as it stays within
 * {@link DROP_SEARCH_BUDGET} measurements (with eight picks or fewer, always).
 * `"over-budget"` when it would pass it; `undefined` when even dropping all of
 * them does not fit.
 */
export function dropFewestInOrder(
  count: number,
  cap: number,
  measureWith: (mask: number) => number,
): number | "over-budget" | undefined {
  let measured = 0
  for (let size = 1; size <= count; size++) {
    // Every mask with `size` bits set, in increasing order (Gosper's hack).
    for (let mask = 2 ** size - 1; mask < 2 ** count; ) {
      if (measured >= DROP_SEARCH_BUDGET) return "over-budget"
      measured++
      if (measureWith(mask) <= cap) return mask
      const low = mask & -mask
      const ripple = mask + low
      mask = (((ripple ^ mask) >>> 2) / low) | ripple
    }
  }
  return undefined
}

/**
 * Step 3 when its search would pass {@link DROP_SEARCH_BUDGET}: the picks go in
 * the fixed order, least important first, until the prompt fits (all of them
 * when even that does not fit). Not the fewest: step 4 then puts back, most
 * important first, every one that fits again.
 */
export function dropInOrder<T>(candidates: readonly T[], cap: number, lengthWithout: (drop: readonly T[]) => number): T[] {
  const chosen: T[] = []
  for (const unit of candidates) {
    if (lengthWithout(chosen) <= cap) break
    chosen.push(unit)
  }
  return chosen
}
