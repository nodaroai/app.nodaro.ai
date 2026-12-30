/**
 * What the runs of a node cost together: each group of equal runs
 * (`run-groups.ts`) at the price of one of its runs, times how many there are.
 * The server's estimate and the editor's add them up here, so that both show the
 * exact sum, and neither shows less than the runs hold.
 *
 * A setting that only the run knows (words it has yet to find) counts at the
 * dearest value the node's model takes, a model at the dearest the node takes, and a run that cannot be told apart
 * (`rest`) at the dearest that a run of the node can be.
 *
 * No cut is silent: a node whose lists hold more settings than are tried one by
 * one is priced at an upper bound of them (`boundOf`), never at the dearest of the
 * first ones.
 */
import { getDurationsForModel, getModel, resolutionsAtAspectRatio } from "@nodaro/shared/model-catalog"
import { canonicalVideoProvider } from "@nodaro/shared/models"
import { settingsProviderModels } from "@nodaro/shared/nodes"
import type { RunGroup } from "./run-groups"

/** The most ways one group's settings are tried. */
export const SETTINGS_TRIED_AT_MOST = 1_024

/** The most that all nodes of one estimate are tried together, and what a group is tried still when they are used up. */
const SETTINGS_TRIED_IN_ALL = 8_192
const SETTINGS_TRIED_STILL = 32
/** What is left of them to one estimate; past it every node is priced at its upper bound (`boundOf`). */
export interface SettingsTries {
  left: number
}
export const triesOfOneEstimate = (): SettingsTries => ({ left: SETTINGS_TRIED_IN_ALL })

const NOTHING: RunGroup["empty"] = new Set()

type Values = readonly (string | undefined)[]
/** The values to try of each setting a list fills in, the model aside, on one model; "" stands for the node's own. */
type Tries = ReadonlyMap<string, readonly string[]>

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

/** A length past every limit: Generate Video Pro, which joins clips to reach the length that is asked for, holds it to the most it makes. */
const LONGEST = String(Number.MAX_SAFE_INTEGER)
const joinsClips = (nodeType: string | undefined): boolean => nodeType === "generate-video-pro"
const longest = (values: readonly string[]): readonly string[] =>
  values.reduce<readonly string[]>((most, value) => (parseFloat(value) > parseFloat(most[0] ?? "0") ? [value] : most), [])

/** Every value there is, with all that the model takes for one that only the run knows. */
const everyOf = (nodeType: string | undefined) => (model: unknown, field: string, values: Values): readonly string[] => {
  const known = values.filter((value) => value !== undefined)
  if (known.length === values.length) return known
  return [...new Set([...known, "", ...(field === "duration" && joinsClips(nodeType) ? [LONGEST] : valuesTaken(model, field))])]
}

/** One of each kind of ratio: a price asks of a ratio which sizes the model renders at it, and whether it is the model's own to choose. */
function oneOfEachKind(model: unknown, ratios: readonly string[]): readonly string[] {
  if (typeof model !== "string") return ratios
  const byKind = new Map(ratios.map((ratio) => [`${ratio === "auto"} ${resolutionsAtAspectRatio(model, ratio)?.join() ?? ""}`, ratio]))
  return [...byKind.values()]
}

/**
 * Of more values than are tried one by one, those of which one costs the most. A run
 * sends a value its model does not take as one that it does, or leaves it out, so what
 * the model takes stands for all of them, and of lengths the longest: no model charges
 * less for a longer clip (`video-second-rate.ts`, and every row of a length is held to
 * it by a test).
 */
const boundOf = (nodeType: string | undefined) => (model: unknown, field: string, values: Values): readonly string[] => {
  const known = values.filter((value) => value !== undefined && value !== "") as readonly string[]
  const taken = valuesTaken(model, field)
  if (field === "duration" && joinsClips(nodeType)) return ["", ...(values.includes(undefined) ? [LONGEST] : longest(known))]
  if (field === "duration") return ["", ...longest(taken.length > 0 ? taken : known)]
  const isTaken = new Set(taken)
  const dearest = !values.includes(undefined) && known.every((value) => isTaken.has(value)) ? known : taken
  return ["", ...(field === "aspectRatio" ? oneOfEachKind(model, dearest) : dearest)]
}

/** The group once for every combination of settings its runs may have, each with values that are known. */
export function shapesOf(group: RunGroup, model: unknown, tries: SettingsTries = { left: SETTINGS_TRIED_AT_MOST }): readonly RunGroup[] {
  const ways = new Map<string, Values>([
    ...Object.entries(group.settings).map(([field, value]) => [field, [value]] as const),
    ...Object.entries(group.rest?.settings ?? {}).map(([field, values]) => [field, [...new Set(values)]] as const),
  ])
  // A run that cannot be told apart may have what is wired to it, or not (`RunGroup.rest`).
  const wired = group.rest && group.empty.size > 0 ? [group, { ...group, empty: NOTHING }] : [group]
  if (ways.size === 0) return wired
  const { nodeType } = group
  const accepted = settingsProviderModels(nodeType ?? "")
  const named = ways.get("provider") ?? [""]
  ways.delete("provider")
  // A model that only the run knows may be any the node takes. One that it does not take stops the run.
  const models = [...new Set(named.flatMap((name) => (name === undefined ? ["", ...accepted] : [name])))]
  const runnable = models.filter((name) => name === "" || accepted.length === 0 || accepted.includes(canonicalVideoProvider(name)))

  const triesOn = (names: readonly string[], read: typeof everyOf) =>
    names.map((name): readonly [name: string, tries: Tries] => [name, new Map([...ways].map(([field, values]) => [field, read(nodeType)(name || model, field, values)]))])
  const countOf = (all: ReturnType<typeof triesOn>) => all.reduce((sum, [, tries]) => sum + [...tries.values()].reduce((product, { length }) => product * length, 1), 0)
  const most = Math.max(SETTINGS_TRIED_STILL, Math.min(SETTINGS_TRIED_AT_MOST, tries.left))
  const every = models.length <= most ? triesOn(models, everyOf) : undefined
  const tried = every && countOf(every) <= most ? every : triesOn(runnable.length > 0 ? runnable : [""], boundOf)
  tries.left -= countOf(tried)

  return tried.flatMap(([name, tries]) => {
    let made: ReadonlyArray<Readonly<Record<string, string>>> = [name === "" ? {} : { provider: name }]
    for (const [field, values] of tries) made = made.flatMap((settings) => values.map((value) => (value === "" ? settings : { ...settings, [field]: value })))
    return wired.flatMap((one) => made.map((settings) => ({ ...one, settings })))
  })
}

/**
 * What each run of a group costs, group by group, for a node whose own model is
 * `model`. `priceOf` gives one run of a group: with the group's settings, without the
 * wires that bring it nothing (`empty`), and, of a video, from its `start`. `tries`:
 * what is left to the estimate that prices more nodes than this one.
 */
export function pricesOfRuns(groups: readonly RunGroup[], model: unknown, priceOf: (group: RunGroup) => number, tries?: SettingsTries): readonly number[] {
  const prices = groups.map((group) => shapesOf(group, model, tries).reduce((most, shape) => Math.max(most, priceOf(shape)), 0))
  const dearest = prices.reduce((most, price) => Math.max(most, price), 0)
  return groups.map(({ rest }, i) => (rest ? dearest : prices[i]!))
}

/** The price of all runs of a node (`pricesOfRuns`). */
export function creditsOfRuns(groups: readonly RunGroup[], model: unknown, priceOf: (group: RunGroup) => number): number {
  const prices = pricesOfRuns(groups, model, priceOf)
  return groups.reduce((sum, { runs }, i) => sum + runs * prices[i]!, 0)
}
