import { canonicalExposedFieldKey } from "@nodaro/shared/apps"
import { NODE_MAPPABLE_FIELDS, normalizeNodeModelParams } from "@nodaro/shared/nodes"
import { ROUTE_HIDDEN_CHOICE_REASON, unitListCountOpens, unitListCountSettings, unitListOpenModels, withOpenListCount, type LeftOutChoice, type LeftOutChoices } from "@nodaro/render-rules"
import { extractAppInputSchema } from "../../lib/mcp/extract-app-inputs.js"
import { ListingTooManyChoicesError } from "../../lib/listing-too-many-choices.js"
import { isRouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"
import type { AppListingEstimate, EstimateEdge, EstimateNode } from "./credits.js"

/**
 * A published listing's "up to" figure (decided 2026-10-14): the most a run can
 * cost over the choices the app's user has — every exposed field, at the
 * publisher's restricted values (`allowedValues`) where set, else every value
 * the field takes (the strip-derived and hand-declared tables `get_app_inputs`
 * types it by; a toggle both ways; a numeric range at its ends). A media input
 * the user supplies is already priced at its worst case by the listing itself
 * (a Seedance reference clip, a recording's length per minute), and a picture
 * the user may leave out at the dearer of its video's two runs, from the
 * picture and from text (credits.ts :: listingPricer).
 *
 * Each combination is normalized per model the way the run normalizes it
 * (`normalizeNodeModelParams`), so a value one model does not take is priced
 * as what that model would run — "evaluate per allowed model".
 *
 * Bounded: up to {@link LISTING_RANGE_MAX_COMBINATIONS} combinations are priced
 * exhaustively. Past that, for each combination of the MODEL fields (a model
 * picks the others' lists) every other field is taken, one at a time, at the
 * value that prices highest given the picks so far. A price rises with each
 * lever on its own (a longer clip, a higher resolution, a dearer model), so this
 * finds the top of independent fields exactly; two levers whose effect depends
 * on each other beyond the model may be under-explored there (documented).
 *
 * Every part of the listing is maximized on its own (fixed, per minute, per
 * item), over every combination priced, and never below the saved settings:
 * the "up to" is an upper bound on what a run can be charged.
 *
 * A list output whose count the app's user decides through a value the range
 * cannot enumerate (object names typed as free text: a setting its unit says
 * decides the count) is counted at the most
 * any run makes on it, in every combination priced (`listingOpenListKeys`,
 * decided 2026-12-25): what runs once per item of it is priced that many
 * times, and the node's own price, where its unit prices it by that count, at
 * the most a run holds for (the unit's own hold rule reads the same mark:
 * `@nodaro/render-rules` open-list-count.ts). The listed price itself stays at
 * the saved settings.
 *
 * A combination a model's video route refuses (`route_cannot_take_request`:
 * Auto length on a model whose route takes only set lengths) refuses the
 * listing, unless the caller leaves such choices out (`leaveOutRefused`, an
 * app's publish): then it is not priced, and is returned in `leftOut` — a
 * value for every field (a field the combination did not set at its saved
 * value) and the route's refusal — for the app to store and refuse on every
 * run (`@nodaro/render-rules` `app-left-out-choices.ts`). Only a combination
 * that was priced can be left out: past the exhaustive bound, one the search
 * never reached is neither priced nor stored, as before. A left-out choice is
 * said over the fields the app offers a list of: a domain explored for the
 * price alone (`pricingOnly`, a model typed freely) is never in it.
 */
export const LISTING_RANGE_MAX_COMBINATIONS = 256

/**
 * The most combinations a listing with a domain explored for the price alone (a model the app's
 * user types freely, `pricingOnly`) may have: the fields the app offers times those domains, twice
 * the bound above. Such a listing is priced exactly or not at all: every one of those combinations
 * is priced. With more of them, or with the offered fields alone past the bound above (the
 * one-field-at-a-time pass is not exact, so it is never combined with a typed model), the listing
 * is refused (`ListingTooManyChoicesError`) before anything is priced (decided 2026-12-25). Twice,
 * so that an app at the bound above can still take one typed model of two. Its pricing runs are at
 * most this many and one: the saved settings at their open list count are priced once besides, and
 * are no part of the count a creator is held to. A listing with no such domain is not held by it.
 */
export const LISTING_RANGE_MAX_TYPED_COMBINATIONS = 2 * LISTING_RANGE_MAX_COMBINATIONS

/** Fields that name the node's model: they decide the others' lists, so they are explored first and together. */
const MODEL_FIELD_KEYS = new Set(["provider", "providers", "llmModel", "model", "engine", "ttsModel"])

export interface ListingFieldDomain {
  readonly nodeId: string
  /** The node-data key a choice writes (canonical spelling). */
  readonly field: string
  readonly values: ReadonlyArray<unknown>
  readonly model: boolean
  /**
   * A domain the range explores for the "up to" alone (`listingOpenModelDomains`): the app offers no
   * list of its values, a run may leave the field unset or send any text, and no route's refusal
   * depends on it. It is never part of a left-out choice — neither its fields nor its values — so the
   * stored refusal and the comparison a run is held by read only the fields the app really offers.
   */
  readonly pricingOnly?: true
}

/** An exposed field as the input classifier types it. */
type ExposedField = ReturnType<typeof extractAppInputSchema>["fields"][number]

/** Every value an exposed field can take, when the listing can enumerate them (a select, a toggle, a bounded number); else `undefined`. */
function enumerableValues(f: ExposedField): ReadonlyArray<unknown> | undefined {
  if (f.type === "select" && f.options && f.options.length > 0) return f.options
  if (f.type === "boolean") return [true, false]
  if (f.type === "number" && f.min !== undefined && f.max !== undefined) return [...new Set([...(f.options ?? []), f.min, f.max])]
  return undefined
}

/** The app's exposed fields, each with the node and field it writes. */
function exposedFields(
  snapshotSettings: Record<string, unknown>,
  nodes: ReadonlyArray<EstimateNode>,
): { readonly fields: ReadonlyArray<ExposedField>; readonly keyMap: ReturnType<typeof extractAppInputSchema>["keyMap"]; readonly typeById: ReadonlyMap<string, string> } {
  const withIds = nodes.filter((n): n is EstimateNode & { id: string } => typeof n.id === "string")
  const { fields, keyMap } = extractAppInputSchema({
    snapshotSettings,
    snapshotNodes: withIds.map((n) => ({ id: n.id, type: n.type, data: (n.data ?? {}) as Record<string, unknown> })),
  })
  return { fields, keyMap, typeById: new Map(withIds.map((n) => [n.id, n.type])) }
}

/**
 * The nodes holding an exposed field whose value the app's user types with no
 * domain the range can enumerate — free text, or a number with no bounds
 * (decided 2026-11-12). A length that value decides (a generation's duration
 * or model mapped from it) is not known before the run, so the listing reads
 * it as open, the way it gives a recording the user replaces no length
 * (`withoutMediaLength`). A select, a toggle and a bounded number are
 * enumerated by the range instead (`listingFieldDomains`).
 */
export function listingOpenValueNodeIds(
  snapshotSettings: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<EstimateNode>,
): ReadonlySet<string> {
  if (!snapshotSettings) return new Set()
  const { fields, keyMap } = exposedFields(snapshotSettings, nodes)
  const ids = new Set<string>()
  for (const f of fields) {
    const target = keyMap[f.key]
    if (target && isOpenValue(f)) ids.add(target.nodeId)
  }
  return ids
}

/** An exposed field the app's user types with no domain the range can enumerate: free text, or a number with no bounds. */
const isOpenValue = (f: ExposedField): boolean => (f.type === "text" || f.type === "number") && enumerableValues(f) === undefined

/** A node's count-deciding settings its app's user types, by node id (`listingOpenListKeys`). */
export type ListingOpenListKeys = ReadonlyMap<string, ReadonlySet<string>>

/**
 * The count-deciding settings an app's user types with a value the range
 * cannot enumerate, by node (decided 2026-12-25): for a node unit with a list
 * output its manifest sizes by a rule with a limit, each setting the manifest
 * says the rule can read (`unitListCountSettings`, off the generated rows — no
 * node is named here) that is an exposed free-text or unbounded-number field.
 * A setting mapped from a node that holds an open value (`openValueNodeIds`;
 * a `field-<key>` wire, or `fieldMappings`) counts only where a run resolves
 * that mapping: a key of the node type's row in `NODE_MAPPABLE_FIELDS`, the
 * table the executor reads. A type with no row runs its saved value whatever
 * is mapped, so its count stays as saved.
 * Keys are node-data keys in the canonical spelling (`canonicalExposedFieldKey`).
 * These are the settings that CAN decide a count; whether one does for a
 * given graph is asked of the unit's rule on that graph's settings
 * (`withOpenListCounts`). Any other typed setting (a description) is not here,
 * and a count-deciding setting the range enumerates (a bounded number, a
 * select) is priced through its values instead.
 */
export function listingOpenListKeys(
  snapshotSettings: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  /** The nodes holding an open value (`listingOpenValueNodeIds`, and the caller's own): a setting a run maps from one is typed too. */
  openValueNodeIds: ReadonlySet<string>,
): ListingOpenListKeys {
  const open = new Map<string, Set<string>>()
  const add = (nodeId: string, key: string) => open.set(nodeId, (open.get(nodeId) ?? new Set<string>()).add(key))
  const deciding = new Map<string, ReadonlySet<string>>()
  for (const n of nodes) {
    const keys = n.id ? unitListCountSettings(n.type) : []
    if (n.id && keys.length > 0) deciding.set(n.id, new Set(keys.map((k) => canonicalExposedFieldKey(n.type, k))))
  }
  if (deciding.size === 0) return open
  if (snapshotSettings) {
    const { fields, keyMap, typeById } = exposedFields(snapshotSettings, nodes)
    for (const f of fields) {
      const target = keyMap[f.key]
      if (!target || !isOpenValue(f)) continue
      const key = canonicalExposedFieldKey(typeById.get(target.nodeId) ?? "", target.fieldKey)
      if (deciding.get(target.nodeId)?.has(key)) add(target.nodeId, key)
    }
  }
  if (openValueNodeIds.size === 0) return open
  for (const n of nodes) {
    const keys = n.id ? deciding.get(n.id) : undefined
    // Only the settings a run resolves a mapping onto for this node type (the executor's own table).
    const mappable = NODE_MAPPABLE_FIELDS[n.type] ?? []
    if (!n.id || !keys || mappable.length === 0) continue
    const mappings = ((n.data as Record<string, unknown> | undefined)?.fieldMappings ?? {}) as Record<string, { sourceNodeId?: unknown } | undefined>
    for (const field of mappable) {
      const key = canonicalExposedFieldKey(n.type, field)
      if (!keys.has(key)) continue
      const stored = mappings[field]?.sourceNodeId
      const wired = (edges ?? []).some((e) => e.target === n.id && e.targetHandle === `field-${field}` && e.source !== undefined && openValueNodeIds.has(e.source))
      if (wired || (typeof stored === "string" && openValueNodeIds.has(stored))) add(n.id, key)
    }
  }
  return open
}

/**
 * A model the app's user types freely on a node whose list rule branches on it
 * (`unitListOpenModels`: the rule's model field, with the models its unit
 * runs): a domain of those models, so the range prices the node once per
 * model — its own price and its list count, each with that model's settings.
 * For pricing only (`pricingOnly`): typed text is not a list the app offers,
 * so the domain never enters a left-out choice (`listingCeiling`).
 */
export function listingOpenModelDomains(nodes: ReadonlyArray<EstimateNode>, openListKeys: ListingOpenListKeys): ListingFieldDomain[] {
  return nodes.flatMap((n) => {
    const keys = n.id ? openListKeys.get(n.id) : undefined
    if (!n.id || !keys) return []
    return unitListOpenModels(n.type, keys).map((m) => ({ nodeId: n.id!, field: m.field, values: m.models, model: true, pricingOnly: true as const }))
  })
}

/**
 * `nodes` with the list count left open on each node one of whose typed
 * settings (`openListKeys`) decides its count for the settings it has in this
 * graph (`unitListCountOpens`: the unit's rule, run on them): an Each wire
 * from its list output, and the node's own price by that count, read the most
 * a run makes.
 */
function withOpenListCounts(nodes: ReadonlyArray<EstimateNode>, openListKeys: ListingOpenListKeys): ReadonlyArray<EstimateNode> {
  return nodes.map((n) => {
    const keys = n.id ? openListKeys.get(n.id) : undefined
    const data = n.data as Record<string, unknown> | undefined
    return keys && unitListCountOpens(n.type, data, keys) ? { ...n, data: withOpenListCount(data) } : n
  })
}

/** The exposed fields whose choice can move a price, each with every value it can take. */
export function listingFieldDomains(
  snapshotSettings: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<EstimateNode>,
): ListingFieldDomain[] {
  if (!snapshotSettings) return []
  const { fields, keyMap, typeById } = exposedFields(snapshotSettings, nodes)
  const out: ListingFieldDomain[] = []
  const seen = new Set<string>()
  for (const f of fields) {
    const target = keyMap[f.key]
    if (!target) continue
    const values = enumerableValues(f)
    if (!values || values.length < 1) continue
    const field = canonicalExposedFieldKey(typeById.get(target.nodeId) ?? "", target.fieldKey)
    const id = `${target.nodeId}\u0000${field}`
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ nodeId: target.nodeId, field, values, model: MODEL_FIELD_KEYS.has(field) })
  }
  // Model fields first: they decide what the others can take.
  return [...out.filter((d) => d.model), ...out.filter((d) => !d.model)]
}

type Choice = ReadonlyMap<number, unknown>

/** The nodes with `choice` written into them, normalized per model as the run normalizes them. */
function applyChoice(nodes: ReadonlyArray<EstimateNode>, domains: ReadonlyArray<ListingFieldDomain>, choice: Choice): EstimateNode[] {
  const patches = new Map<string, Record<string, unknown>>()
  for (const [i, value] of choice) {
    const d = domains[i]!
    patches.set(d.nodeId, { ...(patches.get(d.nodeId) ?? {}), [d.field]: value })
  }
  const applied = nodes.map((n) => {
    const patch = n.id ? patches.get(n.id) : undefined
    if (!patch) return n
    // A single model chosen for a node that saved several runs that one model.
    const data = { ...(n.data ?? {}), ...patch }
    if ("provider" in patch && Array.isArray(data.providers)) delete data.providers
    return { ...n, data }
  })
  return normalizeNodeModelParams(applied).nodes as EstimateNode[]
}

const PARTS = ["preview", "final", "previewPerMinute", "finalPerMinute", "previewPerItem", "finalPerItem"] as const

/** One figure to compare combinations by: the fixed price plus a typical hour and one further item. */
function weight(e: AppListingEstimate): number {
  return e.preview + e.final + 60 * (e.previewPerMinute + e.finalPerMinute) + (e.previewPerItem ?? 0) + (e.finalPerItem ?? 0)
}

/** Each part's largest value over the given estimates. */
export function partwiseMax(all: ReadonlyArray<AppListingEstimate>): AppListingEstimate {
  const top: Record<string, number> = {}
  for (const part of PARTS) top[part] = Math.max(0, ...all.map((e) => e[part] ?? 0))
  return {
    preview: top.preview!, final: top.final!, previewPerMinute: top.previewPerMinute!, finalPerMinute: top.finalPerMinute!,
    ...(top.previewPerItem! > 0 ? { previewPerItem: top.previewPerItem } : {}),
    ...(top.finalPerItem! > 0 ? { finalPerItem: top.finalPerItem } : {}),
  }
}

function product(sizes: ReadonlyArray<number>): number {
  return sizes.reduce((p, n) => (p > Number.MAX_SAFE_INTEGER / Math.max(n, 1) ? Number.MAX_SAFE_INTEGER : p * n), 1)
}

/** Every combination of the domains at `indices`, as choices. */
function combinations(domains: ReadonlyArray<ListingFieldDomain>, indices: ReadonlyArray<number>): Choice[] {
  let out: Array<Map<number, unknown>> = [new Map()]
  for (const i of indices) {
    const next: Array<Map<number, unknown>> = []
    for (const c of out) for (const v of domains[i]!.values) next.push(new Map(c).set(i, v))
    out = next
  }
  return out
}

/**
 * The listing's "up to": each part's largest value over the combinations of
 * `domains`, never below `floor` (a run at the saved settings). `price` prices a graph.
 */
export async function listingCeiling(
  nodes: ReadonlyArray<EstimateNode>,
  domains: ReadonlyArray<ListingFieldDomain>,
  floor: AppListingEstimate,
  /** Prices a choice's graph — its UGC part included, asked through the seam for that graph. */
  price: (nodes: ReadonlyArray<EstimateNode>) => Promise<AppListingEstimate>,
  options: {
    readonly leaveOutRefused?: boolean
    /**
     * Whether a choice's graph makes a choice hidden right now (lib/route-choices.ts): a refusal of
     * such a combination is neither priced nor stored, so it follows the live state — refused at run
     * while hidden, offered again once the route serves it — and is never frozen with the version.
     */
    readonly liveHidden?: (graph: ReadonlyArray<EstimateNode>) => boolean
    /**
     * The count-deciding settings the app's user types with a value no domain holds
     * (`listingOpenListKeys`): every graph priced counts a list output at the most a run makes
     * where one of them decides it for that graph's settings, the saved settings' own graph
     * included (priced once more, whatever the domains).
     */
    readonly openListKeys?: ListingOpenListKeys
  } = {},
): Promise<{ readonly ceiling: AppListingEstimate; readonly leftOut: LeftOutChoices | null; /** How many graphs were priced. */ readonly pricingRuns: number }> {
  const openLists = options.openListKeys?.size ? options.openListKeys : undefined
  if (domains.length === 0 && !openLists) return { ceiling: floor, leftOut: null, pricingRuns: 0 }
  // The domains a left-out choice is said over: every one but those explored for pricing alone.
  const offered = domains.flatMap((d, i) => (d.pricingOnly ? [] : [i]))
  const pricingOnly = domains.flatMap((d, i) => (d.pricingOnly ? [i] : []))
  const exhaustive = product(offered.map((i) => domains[i]!.values.length)) <= LISTING_RANGE_MAX_COMBINATIONS
  // With a domain priced for the price alone: every offered combination under every one of its
  // combinations, or no listing (see `LISTING_RANGE_MAX_TYPED_COMBINATIONS`). Counted before any run.
  if (pricingOnly.length > 0) {
    if (!exhaustive) throw new ListingTooManyChoicesError("offered", LISTING_RANGE_MAX_COMBINATIONS)
    if (product(domains.map((d) => d.values.length)) > LISTING_RANGE_MAX_TYPED_COMBINATIONS) throw new ListingTooManyChoicesError("all", LISTING_RANGE_MAX_TYPED_COMBINATIONS)
  }
  // Every pricing run of this listing goes through here: counted once, and folded into a running
  // part-wise maximum (never a list of every priced result).
  let pricingRuns = 0
  let top = partwiseMax([floor])
  const priceGraph = async (graph: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
    pricingRuns += 1
    const e = await price(openLists ? withOpenListCounts(graph, openLists) : graph)
    top = partwiseMax([top, e])
    return e
  }
  // The saved settings with their open lists at the most a run makes: priced as the listing itself
  // is (a refusal of the saved settings refuses the listing), whichever combinations follow.
  const savedOpen = openLists ? await priceGraph(nodes) : undefined
  const refused = new Map<string, LeftOutChoice>()
  const savedValue = (d: ListingFieldDomain): unknown => {
    const data = nodes.find((n) => n.id === d.nodeId)?.data as Record<string, unknown> | undefined
    return data?.[d.field]
  }
  type Outcome = { readonly priced: AppListingEstimate } | { readonly refusal: LeftOutChoice } | { readonly hidden: true }
  /** One graph's price, the route's refusal of it (when the caller leaves such choices out), or that it is hidden right now. */
  const evaluateOne = async (choice: Choice, offeredChoice: Choice): Promise<Outcome> => {
    const graph = applyChoice(nodes, domains, choice)
    // The saved settings again, node for node: priced above, never twice.
    if (savedOpen && graph.length === nodes.length && graph.every((n, i) => n === nodes[i])) return { priced: savedOpen }
    try {
      return { priced: await priceGraph(graph) }
    } catch (err) {
      if (!options.leaveOutRefused || !isRouteCannotTakeRequestError(err)) throw err
      // Hidden right now: live, never stored (a choice the route refused for any other reason still is).
      if (options.liveHidden?.(graph) || err.reason === ROUTE_HIDDEN_CHOICE_REASON) return { hidden: true }
      // Said over the fields the app offers (`offered`): a pricing-only domain's value is no part of it.
      const values = offered.map((i) => (offeredChoice.has(i) ? offeredChoice.get(i) : savedValue(domains[i]!)))
      return { refusal: { values, reason: err.reason, identifier: err.priceId } }
    }
  }

  // The pricing-only values each offered choice is priced under: every combination of them.
  const pricingChoices: ReadonlyArray<Choice> = pricingOnly.length === 0 ? [new Map<number, unknown>()] : combinations(domains, pricingOnly)
  /**
   * The offered choice's price — its dearest under the pricing-only values — or null when the route
   * refuses it under every one of them. A refusal is left out (stored, and refused on every run) only
   * when it holds under EVERY pricing-only choice, each listed value of each (a field left unset when
   * saved runs the unit's default model, one of them): a run may hold any of them, and the stored
   * refusal does not name them, so one that holds under some only is not a choice the app left
   * out — the run's own admission refuses it when it arises, as it does for any run.
   */
  const evaluate = async (offeredChoice: Choice): Promise<AppListingEstimate | null> => {
    let best: AppListingEstimate | null = null
    let refusal: LeftOutChoice | undefined
    let everyRefused = true
    for (const pricing of pricingChoices) {
      const o = await evaluateOne(new Map([...offeredChoice, ...pricing]), offeredChoice)
      if ("refusal" in o) refusal ??= o.refusal
      else everyRefused = false
      if ("priced" in o && (!best || weight(o.priced) > weight(best))) best = o.priced
    }
    if (refusal && everyRefused) refused.set(JSON.stringify(refusal.values), refusal)
    return best
  }
  const result = () => ({
    ceiling: top,
    // A left-out choice names at least one field the app offers: with none, there is no choice to
    // leave out (a record with no fields would read as every run), and the run's own admission holds.
    leftOut: refused.size > 0 && offered.length > 0
      ? { fields: offered.map((i) => domains[i]!).map((d) => ({ nodeId: d.nodeId, field: d.field, values: d.values, model: d.model })), choices: [...refused.values()] }
      : null,
    pricingRuns,
  })
  if (exhaustive) {
    for (const choice of combinations(domains, offered)) await evaluate(choice)
    return result()
  }
  // Per model combination (all of them while they fit, else the model fields
  // greedily too), every other field at its priciest value given the picks so far.
  const modelIdx = offered.filter((i) => domains[i]!.model)
  const otherIdx = offered.filter((i) => !domains[i]!.model)
  const modelChoices = product(modelIdx.map((i) => domains[i]!.values.length)) <= LISTING_RANGE_MAX_COMBINATIONS
    ? combinations(domains, modelIdx)
    : [new Map<number, unknown>()]
  const greedyIdx = modelChoices.length === 1 && modelIdx.length > 0 && !modelChoices[0]!.size ? offered : otherIdx
  for (const start of modelChoices) {
    const picks = new Map(start)
    for (const i of greedyIdx) {
      let best: { value: unknown; w: number } | undefined
      for (const value of domains[i]!.values) {
        const e = await evaluate(new Map(picks).set(i, value))
        // A refused value is left out: never the pick the next fields are priced beside.
        if (!e) continue
        const w = weight(e)
        if (!best || w > best.w) best = { value, w }
      }
      if (best) picks.set(i, best.value)
    }
    await evaluate(picks)
  }
  return result()
}
