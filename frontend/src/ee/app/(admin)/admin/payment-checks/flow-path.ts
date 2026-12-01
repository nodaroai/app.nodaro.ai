import type { GuardStep, PolicyChart } from "@/ee/lib/payment-checks-types"
import { turnOf } from "./vocabulary"

/**
 * The parts of the policy's flowchart an attempt's path passes through. Pure:
 * the steps the server recorded and the chart it sent in, the keys of the
 * chart's parts out. Which parts each answer lights is the chart's own
 * (`chart.turns`); this walk only follows them.
 */

/**
 * The keys on the path of these steps, in the order walked. Steps after an end
 * are not walked. Two answers stop the path AT their question, short of the
 * end a "yes" there usually runs to: a "yes" that would lock on an account
 * that is never locked (no lock was placed), and the "yes" of an attempt made
 * on a page that was open before the lock (it was not refused before a page:
 * the chart's `heldPath` is lit instead).
 */
export function pathKeys(steps: readonly GuardStep[], chart: PolicyChart): readonly string[] {
  let keys: readonly string[] = []
  for (const step of steps) {
    if (step.detail === "never_locked") break
    // Nothing was judged: no path is lit.
    if (step.detail === "not_judged") return []
    if (step.detail === "page_was_open") return [...keys, ...chart.heldPath]
    const turn = turnOf(chart, step.question)?.[step.answer ? "yes" : "no"]
    // A question the chart does not draw (a newer server) adds nothing to the path.
    if (!turn) continue
    keys = [...keys, ...turn.keys]
    if (turn.stop) break
  }
  return keys
}

/** The same path as a set, for asking of each part whether it is on it. */
export function pathKeySet(steps: readonly GuardStep[], chart: PolicyChart): ReadonlySet<string> {
  return new Set(pathKeys(steps, chart))
}
