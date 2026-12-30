import { canonicalExposedFieldKey, flattenItems, mergeNodeInputOverrides } from "@nodaro/shared/apps"
import { runningAllowedValues } from "@nodaro/shared/models"
import { NODE_MAPPABLE_FIELDS, normalizeNodeModelParams } from "@nodaro/shared/nodes"
import { appInputItems, isAppSettingField, leftOutValueKey, nodeProviders, ROUTE_HIDDEN_CHOICE_REASON, unitListCountOpens, unitListCountSettings, unitListOpenModels, withOpenListCount, type LeftOutChoice, type LeftOutChoices } from "@nodaro/render-rules"
import { extractAppInputSchema } from "../../lib/mcp/extract-app-inputs.js"
import { ListingTooManyChoicesError } from "../../lib/listing-too-many-choices.js"
import { isRouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"
import type { OfferedAppSettings, RunValues } from "../../lib/app-setting-corrections.js"
import type { AppListingEstimate, EstimateEdge, EstimateNode } from "./credits.js"

/**
 * A published listing's "up to" figure (decided 2026-10-14): the most a run can
 * cost over the choices the app's user has — every exposed field, at the
 * publisher's restricted values (`allowedValues`) where set, else every value
 * the field takes (the strip-derived and hand-declared tables `get_app_inputs`
 * types it by; a toggle both ways; a numeric range at its ends). A media input
 * the user supplies is already priced at its worst case by the listing itself
 * (a Seedance reference clip, a recording's length per minute), and a picture
 * the user may leave out, however it reaches its video, at the dearer of the
 * runs that are given it and those that are not (listing-left-out-pictures.ts).
 * A field the user leaves as the creator saved it is priced so beside its
 * values, where those do not say what that runs (`savedRunsOtherwise`; in an
 * app, which moves a length, a size or a shape it does not offer, what that
 * leaves: {@link AppRuns}).
 *
 * Each combination is normalized per model the way the run normalizes it
 * (`normalizeNodeModelParams`), so a value one model does not take is priced
 * as what that model would run — "evaluate per allowed model".
 *
 * Bounded: up to {@link LISTING_RANGE_MAX_COMBINATIONS} combinations of the
 * offered values are priced exhaustively. Past that, for each combination of the
 * MODEL fields (a model picks the others' lists) every other field is taken, one
 * at a time, at the value that prices highest given the picks so far. A price
 * rises with each lever on its own (a longer clip, a higher resolution, a dearer
 * model), so this finds the top of independent fields exactly; two levers whose
 * effect depends on each other beyond the model may be under-explored there
 * (documented). The runs that leave a field as saved are no part of that count:
 * they are priced beside those combinations, with a bound and a limit of their
 * own on what they find ({@link asSavedSearches}).
 *
 * Each combination counts the runs given fewer pictures or items too, within a
 * bound of their own over all of them (`LEFT_OUT_NODES_PRICED_AT_MOST`). Between two
 * pricings the server's other requests get a turn ({@link listingTurns}).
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
 * so that an app at the bound above can still take one typed model of two. The saved settings at
 * their open list count are priced once besides, and so are the runs that leave a field as saved
 * ({@link asSavedSearches}): neither is part of the count a creator is held to. A listing with no
 * such domain is not held by it.
 */
export const LISTING_RANGE_MAX_TYPED_COMBINATIONS = 2 * LISTING_RANGE_MAX_COMBINATIONS

/**
 * The most values a listing compares to learn which fields of an app may run none of theirs ({@link appFieldDomains}),
 * over all its nodes. A field past it is priced as one that may, which can only add a run to the "up to".
 */
export const LEFT_ALONE_VALUES_READ_AT_MOST = 1024 * LISTING_RANGE_MAX_COMBINATIONS

/**
 * The most nodes a listing prices again for a field left alone that then holds a value the app offers: the run that
 * picks that value costs the same, and is priced with the offered ones as far as those go. Room for 128 nodes at each
 * combination priced in full.
 */
const OFFERED_TOO_NODES_PRICED_AT_MOST = 128 * LISTING_RANGE_MAX_COMBINATIONS

/** How long a listing computes at a stretch: too short for another request to notice, and longer than a small listing takes. */
const LISTING_STRETCH_MS = 25

/** One listing's pauses: asked between two pricings, it lets the server answer others once the listing has computed for {@link LISTING_STRETCH_MS}. */
export function listingTurns(): () => Promise<void> {
  let since = Date.now()
  return async () => {
    if (Date.now() - since < LISTING_STRETCH_MS) return
    await new Promise<void>((resolve) => setImmediate(resolve))
    since = Date.now()
  }
}

/** Fields that name the node's model: they decide the others' lists, so they are explored first and together. */
const MODEL_FIELD_KEYS = new Set(["provider", "providers", "llmModel", "model", "engine", "ttsModel"])

export interface ListingFieldDomain {
  readonly nodeId: string
  /** The node-data key a choice writes (canonical spelling). */
  readonly field: string
  readonly values: ReadonlyArray<unknown>
  readonly model: boolean
  /** Left as the creator saved it, the field runs something none of `values` says (`savedRunsOtherwise`): priced beside them (`asSavedSearches`). */
  readonly orAsSaved?: true
  /**
   * With `orAsSaved`, in an app: only for a model or another setting picked beside it. A run that then holds one
   * of `values` is one the app offers (`listingCeiling`).
   */
  readonly besideOthers?: true
  /**
   * A domain the range explores for the "up to" alone (`listingOpenModelDomains`): the app offers no
   * list of its values, a run may leave the field unset or send any text, and no route's refusal
   * depends on it. It is never part of a left-out choice — neither its fields nor its values — so the
   * stored refusal and the comparison a run is held by read only the fields the app really offers.
   */
  readonly pricingOnly?: true
}

/**
 * How an app's runs start from its saved settings: a length, a size or a shape its user is not offered moves to one
 * they are (`offeredAppSettings`, lib/app-setting-corrections.ts), for whatever they set beside it.
 */
export interface AppRuns {
  /** The app's nodes in a run given these values. */
  readonly nodesOf: (values: RunValues) => ReadonlyArray<EstimateNode>
  /** What a field holds in a run that sets its node's other fields to `beside` and leaves it alone. */
  readonly leftAlone: OfferedAppSettings["leftAlone"]
}

/** A choice that leaves the field as the creator saved it: it writes nothing there. */
const AS_SAVED = Symbol("as saved")

/** The domains with every way a run can hold them: at a value the app offers, or as saved where that is a way of its own. */
const inEveryWay = (domains: ReadonlyArray<ListingFieldDomain>): ReadonlyArray<ListingFieldDomain> =>
  domains.map((d) => (d.orAsSaved ? { ...d, values: [...d.values, AS_SAVED] } : d))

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

/**
 * Whether a run that leaves the field as the creator saved it runs something
 * the offered `values` do not say: a value outside them; the model's own
 * default, for a field left unset that the app restricts; or a value among them
 * that a run told to use it reads otherwise (`mergeNodeInputOverrides`: one of
 * the several models a node was saved with runs alone, and a size asked of a
 * Kling 3.0 node replaces the quality it was saved at). A toggle's two values
 * are both offered, and a number within its bounds costs no more than the
 * dearer of its ends.
 */
function savedRunsOtherwise(node: EstimateNode | undefined, field: string, exposed: ExposedField, values: ReadonlyArray<unknown>, restricted: boolean): boolean {
  const data = (node?.data ?? {}) as Record<string, unknown>
  if (field === "provider" && nodeProviders(node?.type, data)) return true
  // A retired video model is offered as the model it runs as.
  const [saved] = runningAllowedValues(field, [data[field]])
  if (leftOutValueKey(saved) === "") return restricted
  if (exposed.type === "boolean") return false
  if (exposed.type === "number") return !(Number(saved) >= exposed.min! && Number(saved) <= exposed.max!)
  if (!values.some((value) => leftOutValueKey(value) === leftOutValueKey(saved))) return true
  const chosen = mergeNodeInputOverrides(node?.type, data, { [field]: saved })
  return Object.keys(data).some((key) => key !== field && key !== "providers" && chosen[key] !== data[key])
}

/** The values an app offers for a field, as keys to look one up by. */
const offeredKeys = (domain: ListingFieldDomain): ReadonlySet<string> => new Set(domain.values.map(leftOutValueKey))

/** A field of an app, and how its node's other fields are gone through to learn what it holds left alone. */
interface LeftAloneQuestion {
  readonly domain: ListingFieldDomain
  readonly beside: ReadonlyArray<ListingFieldDomain>
  /** Those of them that name the model. */
  readonly models: ReadonlyArray<number>
  /** How often it is asked, at most. Counted, so that nothing is built where that is too often. */
  readonly asked: number
}

function leftAloneQuestion(domain: ListingFieldDomain, onNode: ReadonlyArray<ListingFieldDomain>): LeftAloneQuestion {
  const beside = onNode.filter((other) => other !== domain)
  const models = beside.flatMap((other, i) => (other.model ? [i] : []))
  const ofOthers = beside.reduce((sum, other) => (other.model ? sum : sum + other.values.length), 0)
  return { domain, beside, models, asked: product([combinationCount(beside, models), 1 + ofOthers]) }
}

/**
 * Whether a run that leaves a restricted field of an app alone may hold what none of the publisher's values is, for a
 * model or another setting its user picks beside it: the model's own, where it takes none of them.
 */
function leftAloneRunsOtherwise({ domain, beside, models }: LeftAloneQuestion, leftAlone: AppRuns["leftAlone"]): boolean {
  const offered = offeredKeys(domain)
  const isOffered = (picks: Record<string, unknown>) => offered.has(leftOutValueKey(leftAlone(domain.nodeId, domain.field, picks)))
  return combinations(beside, models).some((choice) => {
    const model = Object.fromEntries([...choice].map(([i, value]) => [beside[i]!.field, value]))
    return !isOffered(model) || beside.some((other) => !other.model && other.values.some((value) => !isOffered({ ...model, [other.field]: value })))
  })
}

/** The exposed fields whose choice can move a price, each with every value it can take. */
export function listingFieldDomains(
  snapshotSettings: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<EstimateNode>,
): ListingFieldDomain[] {
  if (!snapshotSettings) return []
  const { fields, keyMap, typeById } = exposedFields(snapshotSettings, nodes)
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const))
  const idOf = (nodeId: string, field: string) => `${nodeId}\u0000${canonicalExposedFieldKey(typeById.get(nodeId) ?? "", field)}`
  const restricted = restrictedFields(snapshotSettings, idOf)
  const out: ListingFieldDomain[] = []
  const seen = new Set<string>()
  for (const f of fields) {
    const target = keyMap[f.key]
    if (!target) continue
    const values = enumerableValues(f)
    if (!values || values.length < 1) continue
    const field = canonicalExposedFieldKey(typeById.get(target.nodeId) ?? "", target.fieldKey)
    const id = idOf(target.nodeId, field)
    if (seen.has(id)) continue
    seen.add(id)
    const orAsSaved = savedRunsOtherwise(nodeById.get(target.nodeId), field, f, values, restricted.has(id))
    out.push({ nodeId: target.nodeId, field, values, model: MODEL_FIELD_KEYS.has(field), ...(orAsSaved ? { orAsSaved } : {}) })
  }
  // Model fields first: they decide what the others can take.
  return [...out.filter((d) => d.model), ...out.filter((d) => !d.model)]
}

/** The fields the publisher restricts to some values. */
const restrictedFields = (snapshotSettings: Record<string, unknown>, idOf: (nodeId: string, field: string) => string): ReadonlySet<string> => new Set(
  flattenItems(appInputItems(snapshotSettings.presentationSettings as Parameters<typeof appInputItems>[0], []))
    .flatMap((item) => (item.type === "field" && item.allowedValues ? [idOf(item.nodeId, item.field)] : [])),
)

/**
 * The same for an app, whose runs move a length, a size or a shape it does not offer: such a field, left alone beside a
 * model that takes none of its values, runs that model's own (`besideOthers`). A field with more to ask about it than a
 * listing prices combinations, or that comes after {@link LEFT_ALONE_VALUES_READ_AT_MOST}, counts as one that may.
 */
export async function appFieldDomains(
  snapshotSettings: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<EstimateNode>,
  runs: AppRuns,
  takeTurn: () => Promise<void> = listingTurns(),
): Promise<ListingFieldDomain[]> {
  const domains = listingFieldDomains(snapshotSettings, nodes)
  if (!snapshotSettings || domains.length === 0) return domains
  const typeById = new Map(nodes.map((n) => [n.id, n.type] as const))
  const idOf = (nodeId: string, field: string) => `${nodeId}\u0000${canonicalExposedFieldKey(typeById.get(nodeId) ?? "", field)}`
  const restricted = restrictedFields(snapshotSettings, idOf)
  const onNode = new Map<string, ListingFieldDomain[]>()
  for (const d of domains) {
    const beside = onNode.get(d.nodeId)
    if (beside) beside.push(d)
    else onNode.set(d.nodeId, [d])
  }
  let room = LEFT_ALONE_VALUES_READ_AT_MOST
  const told: ListingFieldDomain[] = []
  for (const d of domains) {
    if (d.orAsSaved || !restricted.has(idOf(d.nodeId, d.field)) || !isAppSettingField(typeById.get(d.nodeId), d.field)) {
      told.push(d)
      continue
    }
    const question = leftAloneQuestion(d, onNode.get(d.nodeId)!)
    const read = product([question.asked, d.values.length])
    const isAsked = question.asked <= LISTING_RANGE_MAX_COMBINATIONS && read <= room
    if (isAsked) {
      room -= read
      await takeTurn()
    }
    told.push(!isAsked || leftAloneRunsOtherwise(question, runs.leftAlone) ? { ...d, orAsSaved: true, besideOthers: true } : d)
  }
  return told
}

type Choice = ReadonlyMap<number, unknown>

/** The nodes with a run's values written into them, by the run's own merge. */
export function withRunValues(nodes: ReadonlyArray<EstimateNode>, values: RunValues | undefined): ReadonlyArray<EstimateNode> {
  return nodes.map((n) => {
    const given = n.id ? values?.[n.id] : undefined
    return given ? { ...n, data: mergeNodeInputOverrides(n.type, n.data ?? {}, given) } : n
  })
}

/** The values a run given `choice` is sent, by node and field. */
function valuesIn(domains: ReadonlyArray<ListingFieldDomain>, choice: Choice): RunValues {
  const values: Record<string, Record<string, unknown>> = {}
  for (const [i, value] of choice) {
    if (value === AS_SAVED) continue
    const d = domains[i]!
    values[d.nodeId] = { ...values[d.nodeId], [d.field]: value }
  }
  return values
}

/** The graph a run given `choice` makes, normalized per model as the run normalizes it. */
const applyChoice = (domains: ReadonlyArray<ListingFieldDomain>, choice: Choice, nodesOf: AppRuns["nodesOf"]): EstimateNode[] =>
  normalizeNodeModelParams(nodesOf(valuesIn(domains, choice))).nodes as EstimateNode[]

const PARTS = ["preview", "final", "previewPerMinute", "finalPerMinute", "previewPerItem", "finalPerItem"] as const

/** One figure to compare combinations by: the fixed price plus a typical hour and one further item. */
function weight(e: AppListingEstimate): number {
  return e.preview + e.final + 60 * (e.previewPerMinute + e.finalPerMinute) + (e.previewPerItem ?? 0) + (e.finalPerItem ?? 0)
}

/** A choice and what it costs. */
interface PricedChoice {
  readonly choice: Choice
  readonly priced: AppListingEstimate
}

/** The dearest of some choices, the first of several alike. */
const dearestIn = (choices: ReadonlyArray<PricedChoice>, by: (e: AppListingEstimate) => number = weight): PricedChoice | undefined =>
  choices.reduce<PricedChoice | undefined>((most, one) => (most && by(most.priced) >= by(one.priced) ? most : one), undefined)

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

/** The domains the app offers, which a left-out choice is said over; and those explored for the price alone. */
const offeredIn = (domains: ReadonlyArray<ListingFieldDomain>) => domains.flatMap((d, i) => (d.pricingOnly ? [] : [i]))
const pricingOnlyIn = (domains: ReadonlyArray<ListingFieldDomain>) => domains.flatMap((d, i) => (d.pricingOnly ? [i] : []))

/** How many combinations the domains at `indices` make. */
const combinationCount = (domains: ReadonlyArray<ListingFieldDomain>, indices: ReadonlyArray<number>) => product(indices.map((i) => domains[i]!.values.length))

/** A choice of some fields, then those of `steps` one at a time, each at the priciest of its ways given the picks so far. */
interface Path {
  readonly start: Choice
  readonly steps: ReadonlyArray<readonly [index: number, ways: ReadonlyArray<unknown>]>
}

/** How many graphs these price, at most. */
const pricingsAlong = (paths: ReadonlyArray<Path>) =>
  paths.reduce((sum, { steps }) => steps.reduce((count, [, ways]) => count + ways.length, sum + 1), 0)

/**
 * How the offered values are gone through: every combination while they are few,
 * else from each model combination (all of them while they fit, else the model
 * fields greedily too) every other field at its priciest value given the picks so far.
 */
function offeredPaths(domains: ReadonlyArray<ListingFieldDomain>): ReadonlyArray<Path> {
  const offered = offeredIn(domains)
  const fits = (indices: ReadonlyArray<number>) => combinationCount(domains, indices) <= LISTING_RANGE_MAX_COMBINATIONS
  const paths = (starts: ReadonlyArray<Choice>, greedyIdx: ReadonlyArray<number>) =>
    starts.map((start): Path => ({ start, steps: greedyIdx.map((i) => [i, domains[i]!.values]) }))
  if (fits(offered)) return paths(combinations(domains, offered), [])
  const modelIdx = offered.filter((i) => domains[i]!.model)
  return fits(modelIdx) ? paths(combinations(domains, modelIdx), offered.filter((i) => !domains[i]!.model)) : paths([new Map()], offered)
}

/** What ties the prices of two nodes together. */
export interface ListingReach {
  /** These nodes and every other whose price may turn on them. */
  readonly reachedFrom: (ids: Iterable<string>) => ReadonlySet<string>
  /** The inputs of the app's user: the runs that go without one, or with fewer items in one, are priced too, for every node it reaches at once. */
  readonly inputs: Iterable<string>
}

/** Fields gone through by themselves, the others at the dearest values the app offers. */
interface AsSavedSearch {
  readonly fields: ReadonlyArray<number>
  readonly paths: ReadonlyArray<Path>
}

/** The offered fields in the sets that one node's price, or one input, ties together: no price turns on two of the sets. */
function fieldsTogether(domains: ReadonlyArray<ListingFieldDomain>, reach: ListingReach | undefined): ReadonlyArray<ReadonlyArray<number>> {
  if (!reach) return [offeredIn(domains)]
  let sets: Array<{ readonly fields: ReadonlyArray<number>; readonly reached: ReadonlySet<string> }> = []
  const tied = [...[...reach.inputs].map((id) => ({ fields: [], id })), ...offeredIn(domains).map((i) => ({ fields: [i], id: domains[i]!.nodeId }))]
  for (const { fields, id } of tied) {
    const reached = reach.reachedFrom([id])
    const meets = (set: (typeof sets)[number]) => [...reached].some((node) => set.reached.has(node))
    const met = sets.filter(meets)
    sets = [...sets.filter((set) => !meets(set)), { fields: [...met.flatMap((set) => set.fields), ...fields], reached: new Set([...met.flatMap((set) => [...set.reached]), ...reached]) }]
  }
  return sets.map(({ fields }) => [...fields].sort((a, b) => a - b))
}

/**
 * How the runs that leave a field as the creator saved it are gone through: beside the offered combinations, never
 * multiplied into them. There is room for as many again as those, or for {@link LISTING_RANGE_MAX_COMBINATIONS} pricings
 * in all.
 *
 * Fields that share no node and no input ({@link fieldsTogether}) add up, whatever the others hold: each set of the rest
 * is taken in every way that leaves one of its fields as saved. A set with too many of those is taken node by node, and a
 * node with too many model by model: from the dearest offered choice with that model, its other fields are left as saved
 * one at a time (where there is no room for that either, from the dearest choice alone). Those two may miss a run in which
 * a field as saved costs more only beside a value of another field that is not the dearest of its own.
 */
function asSavedSearches(domains: ReadonlyArray<ListingFieldDomain>, reach: ListingReach | undefined): ReadonlyArray<AsSavedSearch> {
  const asSavedIn = (fields: ReadonlyArray<number>) => fields.filter((i) => domains[i]!.orAsSaved)
  if (asSavedIn(offeredIn(domains)).length === 0) return []
  const every = inEveryWay(domains)
  const offered = pricingsAlong(offeredPaths(domains))
  // Each is priced under every model its user may type.
  let room = Math.max(Math.floor(LISTING_RANGE_MAX_COMBINATIONS / combinationCount(domains, pricingOnlyIn(domains))) - offered, offered)
  const taken = (fields: ReadonlyArray<number>, paths: ReadonlyArray<Path>): AsSavedSearch => {
    room -= pricingsAlong(paths)
    return { fields, paths }
  }
  const everyWay = (fields: ReadonlyArray<number>): AsSavedSearch | undefined => {
    // Each once: under the first field it leaves as saved.
    const ways = asSavedIn(fields).map((first) => every.map((d, i) => (i === first ? { ...d, values: [AS_SAVED] } : i < first ? domains[i]! : d)))
    if (ways.reduce((sum, each) => sum + combinationCount(each, fields), 0) > room) return undefined
    return taken(fields, ways.flatMap((each) => combinations(each, fields)).map((start) => ({ start, steps: [] })))
  }
  const byModel = (fields: ReadonlyArray<number>): AsSavedSearch | undefined => {
    const [models, others] = [fields.filter((i) => domains[i]!.model), fields.filter((i) => !domains[i]!.model)]
    if (combinationCount(every, models) > room) return undefined
    const paths = combinations(every, models).map((start): Path => ({
      start,
      steps: [...start.values()].includes(AS_SAVED) ? others.map((i) => [i, every[i]!.values]) : asSavedIn(others).map((i) => [i, [AS_SAVED]]),
    }))
    return pricingsAlong(paths) <= room ? taken(fields, paths) : undefined
  }
  const oneByOne = (fields: ReadonlyArray<number>) => taken(fields, [{ start: new Map(), steps: asSavedIn(fields).map((i) => [i, [AS_SAVED]]) }])
  const byNode = (fields: ReadonlyArray<number>) =>
    [...new Set(asSavedIn(fields).map((i) => domains[i]!.nodeId))].map((nodeId) => fields.filter((i) => domains[i]!.nodeId === nodeId))
  return fieldsTogether(domains, reach).filter((fields) => asSavedIn(fields).length > 0).flatMap((fields) =>
    everyWay(fields) ?? byNode(fields).map((ofNode) => everyWay(ofNode) ?? byModel(ofNode) ?? oneByOne(ofNode)))
}

/** How many graphs {@link listingCeiling} prices for these domains, at most (more only where a route refuses a choice: see there). */
export function listingChoiceCount(domains: ReadonlyArray<ListingFieldDomain>, openListKeys?: ListingOpenListKeys, reach?: ListingReach): number {
  const savedOpen = openListKeys?.size ? 1 : 0
  if (domains.length === 0) return savedOpen
  const asSaved = asSavedSearches(domains, reach)
  const choices = pricingsAlong([...offeredPaths(domains), ...asSaved.flatMap(({ paths }) => paths)]) + (asSaved.length > 1 ? PARTS.length : 0)
  return savedOpen + choices * combinationCount(domains, pricingOnlyIn(domains))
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
    /** What ties the fields' prices together. Absent: anything may ({@link asSavedSearches}). */
    readonly reach?: ListingReach
    /** For an app: `nodes` is how its runs start (`nodesOf` with no values). */
    readonly runs?: AppRuns
  } = {},
): Promise<{ readonly ceiling: AppListingEstimate; readonly leftOut: LeftOutChoices | null; /** How many graphs were priced. */ readonly pricingRuns: number }> {
  const openLists = options.openListKeys?.size ? options.openListKeys : undefined
  if (domains.length === 0 && !openLists) return { ceiling: floor, leftOut: null, pricingRuns: 0 }
  const offered = offeredIn(domains)
  const pricingOnly = pricingOnlyIn(domains)
  // With a domain priced for the price alone: every offered combination under every one of its
  // combinations, or no listing (see `LISTING_RANGE_MAX_TYPED_COMBINATIONS`). Counted before any run.
  if (pricingOnly.length > 0) {
    if (combinationCount(domains, offered) > LISTING_RANGE_MAX_COMBINATIONS) throw new ListingTooManyChoicesError("offered", LISTING_RANGE_MAX_COMBINATIONS)
    if (combinationCount(domains, domains.map((_, i) => i)) > LISTING_RANGE_MAX_TYPED_COMBINATIONS) throw new ListingTooManyChoicesError("all", LISTING_RANGE_MAX_TYPED_COMBINATIONS)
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
  /** Whether a choice left out may name the value a field was saved with: where every way of every field can be gone through. */
  const namesSaved = combinationCount(inEveryWay(domains), offered) <= LISTING_RANGE_MAX_COMBINATIONS
  /** Every value a stored choice may hold in the field: those the app offers, and the saved one where a run may leave it there. */
  const heldValues = (d: ListingFieldDomain): ReadonlyArray<unknown> =>
    namesSaved && d.orAsSaved && !d.values.some((value) => leftOutValueKey(value) === leftOutValueKey(savedValue(d))) ? [...d.values, savedValue(d) ?? null] : d.values
  const nodesOf = options.runs?.nodesOf ?? ((values: RunValues) => withRunValues(nodes, values))
  type Outcome = { readonly priced: AppListingEstimate } | { readonly refusal: LeftOutChoice } | { readonly hidden: true }
  /** One graph's price, the route's refusal of it (when the caller leaves such choices out), or that it is hidden right now. */
  const evaluateOne = async (choice: Choice, offeredChoice: Choice): Promise<Outcome> => {
    const graph = applyChoice(domains, choice, nodesOf)
    // The saved settings again, node for node: priced above, never twice.
    if (savedOpen && graph.length === nodes.length && graph.every((n, i) => n === nodes[i])) return { priced: savedOpen }
    try {
      return { priced: await priceGraph(graph) }
    } catch (err) {
      const asSaved = offered.flatMap((i) => (domains[i]!.orAsSaved && (choice.get(i) ?? AS_SAVED) === AS_SAVED ? [domains[i]!] : []))
      if (!isRouteCannotTakeRequestError(err) || (!options.leaveOutRefused && asSaved.length === 0)) throw err
      // With a field left as saved it is no choice the app offers: that run is refused when it is made. It is stored for an app
      // only where a stored choice can name the saved value: not where it is one the app offers too, which it could not be told from.
      if (!options.leaveOutRefused || asSaved.some((d) => heldValues(d) === d.values)) return { hidden: true }
      // Hidden right now: live, never stored (a choice the route refused for any other reason still is).
      if (options.liveHidden?.(graph) || err.reason === ROUTE_HIDDEN_CHOICE_REASON) return { hidden: true }
      // Said over the fields the app offers (`offered`): a pricing-only domain's value is no part of it.
      const values = offered.map((i) => {
        const value = offeredChoice.has(i) ? offeredChoice.get(i) : AS_SAVED
        return value === AS_SAVED ? savedValue(domains[i]!) : value
      })
      return { refusal: { values, reason: err.reason, identifier: err.priceId } }
    }
  }

  const known = new Map<string, AppListingEstimate | null>()
  const keyOf = (choice: Choice): string => offered.map((i) => domains[i]!.values.indexOf(choice.get(i))).join()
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
    known.set(keyOf(offeredChoice), best)
    return best
  }
  /** The price of a choice that may have been evaluated already: a field left as saved and one not written are the same run. */
  const evaluateOnce = async (choice: Choice): Promise<AppListingEstimate | null> => {
    const before = known.get(keyOf(choice))
    return before === undefined ? evaluate(choice) : before
  }
  const takeTurn = listingTurns()
  const movedFields = offered.flatMap((i) => (domains[i]!.besideOthers ? [[i, new Map(domains[i]!.values.map((value) => [leftOutValueKey(value), value]))] as const] : []))
  /** The choice the app offers that makes the same run: a field it leaves alone holds an offered value there. Undefined where none does. */
  const offeredToo = (choice: Choice): Choice | undefined => {
    const alone = movedFields.filter(([i]) => (choice.get(i) ?? AS_SAVED) === AS_SAVED)
    if (alone.length === 0) return undefined
    const dataById = new Map(nodesOf(valuesIn(domains, choice)).map((n) => [n.id, n.data] as const))
    const held = alone.flatMap(([i, offeredByKey]) => {
      const key = leftOutValueKey(dataById.get(domains[i]!.nodeId)?.[domains[i]!.field])
      return offeredByKey.has(key) ? [[i, offeredByKey.get(key)] as const] : []
    })
    return held.length > 0 ? new Map([...choice, ...held]) : undefined
  }
  let offeredTooRoom = OFFERED_TOO_NODES_PRICED_AT_MOST
  /** The price of a choice that leaves fields as saved; null too where it is one of the offered runs, past the room for those. */
  const evaluateAsSaved = async (choice: Choice): Promise<AppListingEstimate | null> => {
    if (known.has(keyOf(choice))) return evaluateOnce(choice)
    const same = offeredToo(choice)
    if (!same) return evaluateOnce(choice)
    const before = known.get(keyOf(same))
    if (before === undefined && offeredTooRoom >= nodes.length) {
      offeredTooRoom -= nodes.length
      return evaluateOnce(choice)
    }
    await takeTurn()
    return before ?? null
  }
  const result = () => ({
    ceiling: top,
    // A left-out choice names at least one field the app offers: with none, there is no choice to
    // leave out (a record with no fields would read as every run), and the run's own admission holds.
    leftOut: refused.size > 0 && offered.length > 0
      ? { fields: offered.map((i) => domains[i]!).map((d) => ({ nodeId: d.nodeId, field: d.field, values: heldValues(d), model: d.model })), choices: [...refused.values()] }
      : null,
    pricingRuns,
  })
  /** Goes along `path` beside `others`: the choice it ends at, or null when a route refuses that. */
  const walk = async ({ start, steps }: Path, others: Choice, price: (choice: Choice) => Promise<AppListingEstimate | null>): Promise<PricedChoice | null> => {
    let picks: Choice = new Map([...others, ...start])
    for (const [i, ways] of steps) {
      // A field that holds a way already takes another only where that costs more.
      let most = picks.has(i) ? await price(picks) : null
      for (const choice of ways.map((way) => new Map(picks).set(i, way))) {
        const e = await price(choice)
        // A refused value is left out: never the pick the next fields are priced beside.
        if (e && (!most || weight(e) > weight(most))) [most, picks] = [e, choice]
      }
    }
    const priced = await price(picks)
    return priced && { choice: picks, priced }
  }
  const ends: PricedChoice[] = []
  for (const path of offeredPaths(domains)) {
    const end = await walk(path, new Map(), evaluate)
    if (end) ends.push(end)
  }
  const dearestOffered = dearestIn(ends) ?? { choice: new Map(), priced: floor }
  const asSaved: Array<{ readonly fields: ReadonlyArray<number>; readonly tried: ReadonlyArray<PricedChoice> }> = []
  for (const { fields, paths } of asSavedSearches(domains, options.reach)) {
    const tried: PricedChoice[] = []
    for (const path of paths) {
      const withIt = ends.filter(({ choice }) => [...path.start].every(([i, way]) => choice.get(i) === way))
      await walk(path, (dearestIn(withIt) ?? dearestOffered).choice, async (choice) => {
        const priced = await evaluateAsSaved(choice)
        if (priced) tried.push({ choice, priced })
        return priced
      })
    }
    asSaved.push({ fields, tried })
  }
  // Each set of fields at its dearest way for a part of the listing: together, the run that costs the most there.
  if (asSaved.length > 1) for (const part of PARTS.filter((each) => top[each])) {
    const together = new Map(dearestOffered.choice)
    for (const { fields, tried } of asSaved) {
      const most = dearestIn(tried, (e) => e[part] ?? 0)
      if (most && (most.priced[part] ?? 0) >= (dearestOffered.priced[part] ?? 0)) for (const i of fields) together.set(i, most.choice.get(i))
    }
    await evaluateOnce(together)
  }
  // What is left out is said over every value a run can hold: once a route refuses one choice, each of them is asked about.
  if (namesSaved && refused.size > 0) for (const choice of combinations(inEveryWay(domains), offered)) await evaluateOnce(choice)
  return result()
}
