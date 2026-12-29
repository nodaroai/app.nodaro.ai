/**
 * What the runs of a node cost together: each group of equal runs
 * (`run-groups.ts`) at the price of one of its runs, times how many there are.
 * The server's estimate and the editor's add them up here, so that both show the
 * exact sum, and neither shows less than the runs hold.
 *
 * A setting that only the run knows (words it has yet to find) counts at the
 * dearest value the node's model takes, and a run that cannot be told apart
 * (`rest`) at the dearest that a run of the node can be.
 */
import { getDurationsForModel, getModel } from "@nodaro/shared/model-catalog"
import type { RunGroup } from "./run-groups"

/** The most ways one group's settings are tried. */
const SETTINGS_TRIED_AT_MOST = 1_024

/** The values a model takes for a setting that a price reads: none for one that says nothing of it, or for the model itself. */
function valuesTaken(model: unknown, field: string): readonly string[] {
  if (typeof model !== "string") return []
  const entry = getModel(model)
  const values = field === "duration" ? getDurationsForModel(model)
    : field === "resolution" ? entry?.resolutions
    : field === "quality" ? entry?.qualities
    : field === "aspectRatio" ? entry?.aspectRatios
    : undefined
  return (values ?? []).map(String)
}

/** The group once for every combination of settings its runs may have, each with values that are known; `""` stands for the node's own. */
export function shapesOf(group: RunGroup, model: unknown): readonly RunGroup[] {
  const ways: Array<readonly [field: string, values: readonly (string | undefined)[]]> = [
    ...Object.entries(group.settings).map(([field, value]) => [field, [value]] as const),
    ...Object.entries(group.rest?.settings ?? {}),
  ]
  if (ways.length === 0) return [group]
  // The model first: which values are left for another setting is for it to say.
  ways.sort(([a], [b]) => Number(b === "provider") - Number(a === "provider"))
  let tried: ReadonlyArray<Readonly<Record<string, string>>> = [{}]
  for (const [field, values] of ways) {
    tried = tried.flatMap((settings) => {
      const known = values.flatMap((value) => (value === undefined ? ["", ...valuesTaken(settings.provider || model, field)] : [value]))
      return [...new Set(known)].map((value) => ({ ...settings, [field]: value }))
    }).slice(0, SETTINGS_TRIED_AT_MOST)
  }
  return tried.map((settings) => ({ ...group, settings: Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== "")) }))
}

/**
 * The price of all runs of a node whose own model is `model`. `priceOf` gives one
 * run of a group: with the group's settings, without the wires that bring it
 * nothing (`empty`), and, of a video, from its `start`.
 */
export function creditsOfRuns(groups: readonly RunGroup[], model: unknown, priceOf: (group: RunGroup) => number): number {
  const prices = groups.map((group) => shapesOf(group, model).reduce((most, shape) => Math.max(most, priceOf(shape)), 0))
  const dearest = prices.reduce((most, price) => Math.max(most, price), 0)
  return groups.reduce((sum, { runs, rest }, i) => sum + runs * (rest ? dearest : prices[i]!), 0)
}
