/**
 * The video models an alternate route may be chosen for (docs/design/alternate-routes.md,
 * "Routing per model"), and the platform price ids each one's routed runs are
 * priced on: the ONE list every site reads. The backend's policy parser,
 * admission, settlement, the orchestrator's and the credit guard's "ask
 * admission?" checks, the listing parser, the stop rule and Admin → Video
 * route read it on the server; the editor reads it to know which runs its
 * Run button asks the server to price. Whether a model IS routed stays the
 * admin's setting (Admin → Video route): this list only says it may be.
 *
 * A new routable model is one entry here (its price-id heads), plus a send
 * site in the default provider's runner that hands the prepared request to
 * the alternate route (backend `__tests__/video-route-send-sites.test.ts`
 * drives every model listed here through its runner and fails one that never
 * reaches the route).
 */
import { canonicalVideoProvider, videoDefaultResolution } from "@nodaro/shared/models"
import { ROUTE_ONLY_VIDEO_ENTRIES } from "./route-only"
import { routeOnlyVideoRouteOf } from "./route-only-video-routes"

/** The kind of run a routed price id prices. */
export type RoutedPriceKind = "generate" | "draft-finalize" | "extend"

interface RoutableVideoModel {
  /**
   * The leading segment (`<head>:…`) of every platform price id the model's
   * routed runs are priced on, and the kind of run each prices: a generation
   * at the model's own id, Seedance 2.5's draft finalize, and the Extend Video
   * ids of the models whose extensions are routed (Seedance 2.5's, Seedance
   * 2.5 Flash's, HappyWan's and HappyWan Prime's).
   * A price head under the model's name that is not listed here (an extend
   * lane, an add-on priced beside the clip) is never a routed run's. A model
   * with no `extend` head here has its Extend Video runs on the default
   * provider whatever its saved routing says (decided 2026-12-24,
   * {@link routeTakesExtend}): admission, the listings and the estimates price
   * them at the default price, and the default send's gate never asks the
   * route about them (backend `lib/default-run-gate.ts`).
   */
  readonly priceHeads: Readonly<Record<string, RoutedPriceKind>>
  /**
   * Whether a ROUTED run of the model is billed on its reference videos'
   * seconds as well as its output's. Stated for every model, so a new one
   * says which it is: the Seedance 2.x family's route bills both (as its
   * default route does); MAGI-2's bills its output seconds only (measured
   * 2026-11-30: reference images, videos and audio add nothing), and so does
   * Muse Video 2.0's (measured 2026-12-21), as its default route does.
   */
  readonly routedBillsReferenceVideoSeconds: boolean
  /**
   * A seed a request carries is IGNORED on the route, never a reason to refuse
   * the request (decided 2026-11-30 for MAGI-2, which is offered without a
   * seed: its catalog entry says `noSeed`, so the default route drops it too).
   * Absent: a request with a seed is not one the route takes.
   */
  readonly ignoresSeed?: true
  /**
   * Only the admin's setting (Admin → Video route) ever routes the model: the
   * legacy consult, which offers a run to the route before any routing
   * setting is saved, never offers it, so without a stored decision it runs
   * on the default route (decided 2026-11-30 for MAGI-2). Absent: the legacy
   * consult may offer it (the Seedance 2.x family, as before).
   */
  readonly policyOnly?: true
  /**
   * The reference task types a request of the model may declare and still be
   * offered to the route (decided 2026-12-10). A request that declares a type
   * not listed here (HappyWan's `edit`) runs on the default provider at its
   * own price, whatever the model's saved routing says: it is never offered
   * to the route, never priced on it and never refused for it
   * ({@link routeTakesReferenceTaskType}). A request that declares none (a
   * text, frame or reference run with no type, or `auto`) is always offered.
   * Absent: every type is offered (the Seedance 2.x family, as before).
   */
  readonly routeTakesReferenceTaskTypes?: readonly string[]
  /**
   * The reference task type a request of the model declares by sending
   * reference pictures, whatever else it sends ({@link routeRequestTaskType};
   * decided 2026-12-27 for Kling 4.5 Preview, whose run with pictures is a
   * request of its own that the route has none of). With the type left out of
   * {@link routeTakesReferenceTaskTypes}, a run with pictures is the default
   * provider's at its own price, whatever the saved routing says. Absent:
   * pictures declare nothing (every other model, as before).
   */
  readonly referencePicturesDeclare?: string
  /**
   * The reference task types the route takes only in the environments whose
   * switch says so (HappyWan's and HappyWan Prime's `edit`): each is a type
   * {@link routeTakesReferenceTaskTypes} leaves out, and one the route can
   * carry. Where the switch is off, or nothing has asked it, a request that
   * declares one runs on the default provider as if it were not listed here.
   * The switch is the backend's settings row `video_route_task_types`, per
   * environment; this package never reads it: a caller hands its answer in
   * ({@link RouteTaskTypeSwitches}). Admin → Video route lists these pairs
   * ({@link VIDEO_ROUTE_SWITCHABLE_TASK_TYPES}).
   */
  readonly routeSwitchableTaskTypes?: readonly string[]
  /**
   * The sizes (catalog spelling, as a price id names them) the route renders
   * the model at, where it renders fewer than the model does (decided
   * 2026-12-19: HappyWan Prime's 4K, and with it its HDR and its UHD and DCI
   * frames, which render at 4K only, are the default provider's alone). A
   * price id at another size is no routed run's (backend `routedPriceIdOf`):
   * such a run is never offered to the route, never priced on it and never
   * refused for it, and runs on the default provider at its own price,
   * whatever the saved routing says ({@link routeTakesResolution}). Absent:
   * every size the model renders.
   */
  readonly routeResolutions?: readonly string[]
  /**
   * A started run of the model is finished, delivered and charged when it is
   * stopped (backend `lib/stop-rule.ts`), on either route: its send is marked
   * before the task exists, and a resumed run adopts it — the node or fan-out
   * item it belongs to waits for that job instead of starting a second one
   * (backend `lib/reconcile/cancel-inflight-jobs.ts`); a send whose worker
   * died before its task id came back is failed and refunded instead. The
   * same for every model on this list (decided 2026-12-09), so the type
   * admits only `true` and a new entry cannot say otherwise.
   */
  readonly stopFinishesStartedRun: true
  /**
   * What a request of the model asks the route when it leaves a setting unset:
   * the default provider's own request (backend `providers/kie/models.ts`
   * `extraParams`, on both lanes). Read by the ONE function that fills a
   * request's unset settings (`routeRequestSettings`, route-choices.ts), which
   * admission, the run's pre-run check, the estimates and the editor share.
   * Stated for every model, so a new one says what it asks; backend
   * `__tests__/route-request-defaults.test.ts` fails an entry that differs
   * from the default provider's request.
   */
  readonly requestDefaults: RouteRequestDefaults
}

/** What a routable model's request asks when it leaves a setting unset (see `RoutableVideoModel.requestDefaults`). */
export interface RouteRequestDefaults {
  readonly resolution?: string
  readonly durationSec?: number
  readonly aspectRatio?: string
  /** Whether it asks for sound. */
  readonly sound: boolean
}

/** A Seedance model asks the resolution its price and its default-route request read too (`videoDefaultResolution`). */
const seedanceAsks = (model: string): RouteRequestDefaults => ({ resolution: videoDefaultResolution(model), durationSec: 8, aspectRatio: "adaptive", sound: true })
const WAN_3_ASKS: RouteRequestDefaults = { resolution: "720p", durationSec: 5, aspectRatio: "adaptive", sound: true }
/** HappyWan asks what Wan 3.0 asks (its runner is Wan 3.0's): 720p, 5 s, adaptive, sound on. */
const HAPPYWAN_ASKS: RouteRequestDefaults = WAN_3_ASKS
/**
 * MiniMax H3: its request adapter always sends a size (2K when none is asked)
 * and its length defaults to 6 s; every one of its videos carries a
 * soundtrack (it has no sound-off lever). Its shape follows the run's inputs
 * (the adapter's own rule), so none is named here.
 */
const MINIMAX_H3_ASKS: RouteRequestDefaults = { resolution: "2K", durationSec: 6, sound: true }
/** A model whose default request names none of these levers (its own request body is built per model). */
const NOTHING_ASKED: RouteRequestDefaults = { sound: false }

/** The models written out here: every routable model the platform also has a request of its own for. */
const LISTED_ROUTABLE_VIDEO_MODELS: Readonly<Record<string, RoutableVideoModel>> = {
  // Seedance 2.0: its generations route; its Extend Video run
  // (`seedance-2-0-extend`, decided 2026-12-24) has no price head, so it runs
  // on the default provider whatever the routing says (`routeTakesExtend`).
  "seedance-2": { priceHeads: { "seedance-2": "generate" }, routedBillsReferenceVideoSeconds: true, stopFinishesStartedRun: true, requestDefaults: seedanceAsks("seedance-2") },
  "seedance-2-fast": { priceHeads: { "seedance-2-fast": "generate" }, routedBillsReferenceVideoSeconds: true, stopFinishesStartedRun: true, requestDefaults: seedanceAsks("seedance-2-fast") },
  "seedance-2-mini": { priceHeads: { "seedance-2-mini": "generate" }, routedBillsReferenceVideoSeconds: true, stopFinishesStartedRun: true, requestDefaults: seedanceAsks("seedance-2-mini") },
  "seedance-2-5": { priceHeads: { "seedance-2-5": "generate", "seedance-2-5-hd": "draft-finalize", "seedance-2-5-extend": "extend" }, routedBillsReferenceVideoSeconds: true, stopFinishesStartedRun: true, requestDefaults: seedanceAsks("seedance-2-5") },
  "seedance-2-5-flash": { priceHeads: { "seedance-2-5-flash": "generate", "seedance-2-5-flash-extend": "extend" }, routedBillsReferenceVideoSeconds: true, stopFinishesStartedRun: true, requestDefaults: seedanceAsks("seedance-2-5-flash") },
  "magi-2": { priceHeads: { "magi-2": "generate" }, routedBillsReferenceVideoSeconds: false, ignoresSeed: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: { sound: true } },
  // Wan 3.0 and Wan 3.0 Prime: generation runs only (no extend, add-on or
  // keyframe-model heads), so every other run of these two stays on the default
  // route. Only an admin's setting (or a route service's own platform-priced
  // choice) ever routes them.
  "pixverse-v7": { priceHeads: { "pixverse-v7": "generate" }, routedBillsReferenceVideoSeconds: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: { resolution: "1080p", durationSec: 10, aspectRatio: "16:9", sound: true } },
  "wan-3": { priceHeads: { "wan-3": "generate" }, routedBillsReferenceVideoSeconds: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: WAN_3_ASKS },
  "wan-3-prime": { priceHeads: { "wan-3-prime": "generate" }, routedBillsReferenceVideoSeconds: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: WAN_3_ASKS },
  // HappyWan (and Prime): the same request shape and defaults as Wan 3.0, its
  // generation head and its Extend Video head (decided 2026-12-10: the route
  // takes a declared extension). The route takes a reference run and Extend
  // Video's extension everywhere; an edit (`edit`) only in the environments
  // whose switch says so (`routeSwitchableTaskTypes`), and on the default
  // provider everywhere else, as before the switch existed.
  "happywan": { priceHeads: { "happywan": "generate", "happywan-extend": "extend" }, routedBillsReferenceVideoSeconds: true, policyOnly: true, routeTakesReferenceTaskTypes: ["reference", "extend"], routeSwitchableTaskTypes: ["edit"], stopFinishesStartedRun: true, requestDefaults: HAPPYWAN_ASKS },
  "happywan-prime": { priceHeads: { "happywan-prime": "generate", "happywan-prime-extend": "extend" }, routedBillsReferenceVideoSeconds: true, policyOnly: true, routeTakesReferenceTaskTypes: ["reference", "extend"], routeSwitchableTaskTypes: ["edit"], routeResolutions: ["480p", "720p", "1080p"], stopFinishesStartedRun: true, requestDefaults: HAPPYWAN_ASKS },
  // Text, first and last frame, and references: one generation head, its 2K
  // and 768P rows both under it.
  "minimax-h3": { priceHeads: { "minimax-h3": "generate" }, routedBillsReferenceVideoSeconds: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: MINIMAX_H3_ASKS },
  "kling-4": { priceHeads: { "kling-4": "generate" }, routedBillsReferenceVideoSeconds: true, ignoresSeed: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: NOTHING_ASKED },
  // Kling 4.5 Preview: the route takes its text and frame runs (and a draft or
  // a silent run, which exist only there). A run with reference pictures (a
  // start or end frame beside them included) is the default provider's alone
  // (decided 2026-12-27): pictures make the request a `reference` run
  // (`referencePicturesDeclare`), a type this entry does not list.
  "kling-4-5-preview": { priceHeads: { "kling-4-5-preview": "generate", "kling-4-5-preview-hd": "draft-finalize" }, routedBillsReferenceVideoSeconds: false, ignoresSeed: true, routeTakesReferenceTaskTypes: [], referencePicturesDeclare: "reference", stopFinishesStartedRun: true, requestDefaults: { resolution: "1080p", durationSec: 5, aspectRatio: "16:9", sound: true } },
  "kling-4-flash": { priceHeads: { "kling-4-flash": "generate" }, routedBillsReferenceVideoSeconds: true, ignoresSeed: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: NOTHING_ASKED },
  "gemini-omni-flash-1-2": { priceHeads: { "gemini-omni-flash-1-2": "generate" }, routedBillsReferenceVideoSeconds: false, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: NOTHING_ASKED },
  "grok-imagine-video-1.5": { priceHeads: { "grok-imagine-video-1.5": "generate" }, routedBillsReferenceVideoSeconds: false, ignoresSeed: true, policyOnly: true, stopFinishesStartedRun: true, requestDefaults: NOTHING_ASKED },
  // Muse Video 2.0 (decided 2026-12-19): generation runs only. Both routes
  // bill its output seconds alone (its default route measured first; its
  // routed run measured 2026-12-21: a reference video adds nothing), so an
  // estimate of a routed run never reads its clips and its price correction
  // keeps the run's own key. Offered without a seed (catalog `noSeed`), so a
  // seed a request carries is ignored, as on MAGI-2. Its request: 720p (the
  // only size), 10 s, sound always on. Its shape is not named: with none asked
  // the clip follows its start frame's measured shape, else 16:9 (the builder's
  // own rule, as MAGI-2's and MiniMax H3's), so naming 16:9 here would ask the
  // route a shape the send does not carry. Its Extend Video run
  // (`muse-video-2-extend`, decided 2026-12-20) has no price head: the route
  // request has no field for the previous video it continues, so the extension
  // runs on the default provider whatever the routing says — its send declares
  // `extend`, a type this entry does not list (`routeTakesReferenceTaskTypes`),
  // so the default send's gate never asks the route about it.
  "muse-video-2": { priceHeads: { "muse-video-2": "generate" }, routedBillsReferenceVideoSeconds: false, ignoresSeed: true, policyOnly: true, routeTakesReferenceTaskTypes: ["reference"], stopFinishesStartedRun: true, requestDefaults: { resolution: "720p", durationSec: 10, sound: true } },
}

/**
 * Every video model the catalog marks as served only by a route (`routeOnly`,
 * route-only.ts; decided 2026-12-21) is routable by that flag alone, never
 * written out above: its generation runs are priced at its own id, and its
 * extends, where its row names an Extend Video entry (`extendId`), at that
 * entry's id (an extend entry is never routable on its own); a seed is
 * ignored where the catalog offers none (`noSeed`); only a stored decision ever
 * routes it (the legacy consult never offers it, and with no decision it does
 * not run at all, since it has no default request); and what its request asks
 * when a setting is unset, and whether its runs are billed on reference
 * videos' seconds, are the platform's own row for it
 * (`ROUTE_ONLY_VIDEO_ROUTES`, route-only-video-routes.ts), read each time they
 * are asked, since there is no default request to mirror. A model both listed
 * above and marked is the catalog's: backend `__tests__/route-only-catalog.test.ts`
 * fails such an entry.
 */
const ROUTE_ONLY_ROUTABLE_VIDEO_MODELS: Readonly<Record<string, RoutableVideoModel>> = Object.fromEntries(
  ROUTE_ONLY_VIDEO_ENTRIES.map((e): [string, RoutableVideoModel] => [
    e.id,
    {
      // Its generations at its own id, and its extends at its Extend Video entry's (its row's `extendId`).
      priceHeads: {
        [e.id]: "generate",
        ...(routeOnlyVideoRouteOf(e.id)?.extendId ? { [routeOnlyVideoRouteOf(e.id)!.extendId!]: "extend" as const } : {}),
      },
      get routedBillsReferenceVideoSeconds() {
        return routeOnlyVideoRouteOf(e.id)?.billsReferenceVideoSeconds === true
      },
      ...(e.noSeed === true ? { ignoresSeed: true as const } : {}),
      policyOnly: true,
      stopFinishesStartedRun: true,
      get requestDefaults() {
        const row = routeOnlyVideoRouteOf(e.id)
        return row ? { ...row.requestDefaults } : NOTHING_ASKED
      },
    },
  ]),
)

const ROUTABLE_VIDEO_MODEL_TABLE: Readonly<Record<string, RoutableVideoModel>> = { ...LISTED_ROUTABLE_VIDEO_MODELS, ...ROUTE_ONLY_ROUTABLE_VIDEO_MODELS }

/** The routable models written out in this file (not derived from the catalog's `routeOnly` flag). */
export const LISTED_ROUTABLE_VIDEO_MODEL_IDS: readonly string[] = Object.freeze(Object.keys(LISTED_ROUTABLE_VIDEO_MODELS))

/** What a request of `model` asks when it leaves a setting unset; nothing (no sound) for a model no route may take. */
export function routeRequestDefaultsOf(model: unknown): RouteRequestDefaults {
  return (typeof model === "string" && ROUTABLE_VIDEO_MODEL_TABLE[model]?.requestDefaults) || NOTHING_ASKED
}

/** The models a route may be chosen for: every Seedance 2.x model, MAGI-2, Wan 3.0 (and Prime), HappyWan (and Prime), MiniMax H3, Kling 4.0 (and Flash), Gemini Omni Flash 1.2, Grok Imagine Video 1.5, Muse Video 2.0, and every video model served only by a route. */
export const ROUTABLE_VIDEO_MODELS: readonly string[] = Object.freeze(Object.keys(ROUTABLE_VIDEO_MODEL_TABLE))

const ROUTABLE: ReadonlySet<string> = new Set(ROUTABLE_VIDEO_MODELS)

export function isRoutableVideoModel(model: unknown): model is string {
  return typeof model === "string" && ROUTABLE.has(model)
}

/**
 * Whether a ROUTED run of `model` is billed on its reference videos' seconds as
 * well as its output's (`RoutableVideoModel.routedBillsReferenceVideoSeconds`):
 * the Seedance 2.x family, whose clips its default route bills too; not MAGI-2
 * or Muse Video 2.0, whose routes bill their output seconds only. An estimate that may price a
 * routed run reads the run's reference clips only where this is true, and
 * keeps each model's default rule for a run on the default route.
 */
export function routedRunBillsReferenceVideoSeconds(model: unknown): boolean {
  return isRoutableVideoModel(model) && ROUTABLE_VIDEO_MODEL_TABLE[model]!.routedBillsReferenceVideoSeconds
}

/** Whether the route ignores a seed a request for `model` carries (see `RoutableVideoModel.ignoresSeed`). */
export function routeIgnoresSeed(model: unknown): boolean {
  return typeof model === "string" && ROUTABLE_VIDEO_MODEL_TABLE[model]?.ignoresSeed === true
}

/** Whether only the admin's setting ever routes `model` (see `RoutableVideoModel.policyOnly`). */
export function routedOnlyByPolicy(model: unknown): boolean {
  return typeof model === "string" && ROUTABLE_VIDEO_MODEL_TABLE[model]?.policyOnly === true
}

/**
 * This environment's switch for a switchable pair (`RoutableVideoModel.routeSwitchableTaskTypes`):
 * whether the route takes `taskType` for `model` here. The backend answers it
 * from its settings row; a caller with none to hand passes nothing, which is
 * "off" for every pair. Asked only for a switchable pair, never for any other.
 */
export type RouteTaskTypeSwitches = (model: string, taskType: string) => boolean

/** Every switch off: what a caller that has read no switch asks with. */
const NO_SWITCH_ON: RouteTaskTypeSwitches = () => false

/** The pairs the route takes only where an environment's switch says so, in table order: what Admin → Video route offers a tick for. */
export const VIDEO_ROUTE_SWITCHABLE_TASK_TYPES: readonly { readonly model: string; readonly taskType: string }[] = Object.freeze(
  Object.entries(ROUTABLE_VIDEO_MODEL_TABLE).flatMap(([model, entry]) =>
    (entry.routeSwitchableTaskTypes ?? []).map((taskType) => Object.freeze({ model, taskType })),
  ),
)

/** Whether `taskType` is one the route takes for `model` only where an environment's switch says so (see `RoutableVideoModel.routeSwitchableTaskTypes`). */
export function isRouteSwitchableTaskType(model: unknown, taskType: unknown): boolean {
  if (typeof model !== "string" || typeof taskType !== "string") return false
  return ROUTABLE_VIDEO_MODEL_TABLE[model]?.routeSwitchableTaskTypes?.includes(taskType) === true
}

/**
 * Whether a request of `model` that declares `taskType` may be offered to the
 * route (see `RoutableVideoModel.routeTakesReferenceTaskTypes`, decided
 * 2026-12-10): true for a request that declares no type (unset, empty or
 * `auto`) and for every type of a model that lists none; else whether the
 * model lists it, or lists it as switchable and `switches` says the route
 * takes it here (`RoutableVideoModel.routeSwitchableTaskTypes`; no `switches`:
 * off, the answer from before the switch existed). The type is the request's
 * own, as declared — never one narrowed to what the catalog lists. False
 * means the request runs on the default provider at its own price, whatever
 * the saved routing says.
 */
export function routeTakesReferenceTaskType(model: unknown, taskType: unknown, switches: RouteTaskTypeSwitches = NO_SWITCH_ON): boolean {
  if (taskType === undefined || taskType === null || taskType === "" || taskType === "auto") return true
  const listed = typeof model === "string" ? ROUTABLE_VIDEO_MODEL_TABLE[model]?.routeTakesReferenceTaskTypes : undefined
  if (listed === undefined || (typeof taskType === "string" && listed.includes(taskType))) return true
  return isRouteSwitchableTaskType(model, taskType) && switches(model as string, taskType as string) === true
}

/**
 * The reference task type a request of `model` declares, as every gate of the
 * route reads it: the type its reference pictures make it
 * (`RoutableVideoModel.referencePicturesDeclare`) when it sends any
 * (`referenceImages`, how many), else the one it declares itself (`declared`).
 * The ONE reading admission, the quotes, the estimates and the editor share,
 * so a run with pictures is decided the same way on each.
 */
export function routeRequestTaskType(model: unknown, declared: unknown, referenceImages: number): unknown {
  const byPictures = typeof model === "string" ? ROUTABLE_VIDEO_MODEL_TABLE[model]?.referencePicturesDeclare : undefined
  return byPictures !== undefined && referenceImages > 0 ? byPictures : declared
}

/**
 * Whether the route takes the reference pictures of `model`: false where they
 * make the request a type the route takes none of
 * ({@link routeRequestTaskType}), so the route's answer can neither hide nor
 * refuse them.
 */
export function routeTakesReferencePictures(model: unknown, switches: RouteTaskTypeSwitches = NO_SWITCH_ON): boolean {
  return routeTakesReferenceTaskType(model, routeRequestTaskType(model, undefined, 1), switches)
}

/**
 * Whether the route renders `model` at `resolution` (a price id's size
 * segment, catalog spelling, any case; see `RoutableVideoModel.routeResolutions`):
 * true for a model that lists no sizes, and for no size named.
 */
export function routeTakesResolution(model: unknown, resolution: unknown): boolean {
  const listed = typeof model === "string" ? ROUTABLE_VIDEO_MODEL_TABLE[model]?.routeResolutions : undefined
  if (listed === undefined || typeof resolution !== "string" || resolution === "") return true
  return listed.includes(resolution.toLowerCase())
}

/** Whether a stopped run of `model` whose task started is finished and charged (see `RoutableVideoModel.stopFinishesStartedRun`). */
export function stopFinishesStartedRun(model: unknown): boolean {
  return typeof model === "string" && ROUTABLE_VIDEO_MODEL_TABLE[model]?.stopFinishesStartedRun === true
}

/** Every routed price id's head: the model it belongs to and the kind of run it prices. */
export const ROUTED_PRICE_HEADS: Readonly<Record<string, { readonly model: string; readonly kind: RoutedPriceKind }>> = Object.freeze(
  Object.fromEntries(
    Object.entries(ROUTABLE_VIDEO_MODEL_TABLE).flatMap(([model, entry]) =>
      Object.entries(entry.priceHeads).map(([head, kind]) => [head, Object.freeze({ model, kind })]),
    ),
  ),
)

/**
 * What a price id's head prices when a route can price it, else undefined. The
 * head is read as the model it runs as (`canonicalVideoProvider`: a retired
 * model's id is priced as the one it runs as), the way every price read does.
 * Only the head: whether the rest of the id is one a route prices is the
 * listing parser's question (backend `routedPriceIdOf`).
 */
export function routedPriceHeadOf(priceId: unknown): { readonly model: string; readonly kind: RoutedPriceKind } | undefined {
  if (typeof priceId !== "string" || priceId.length === 0) return undefined
  const head = priceId.split(":")[0]!
  return ROUTED_PRICE_HEADS[canonicalVideoProvider(head)]
}

/** Whether `priceId` may be a routed run's (its head names a routable model's run). Pure: nothing about routing is read. */
export function isRoutablePriceId(priceId: unknown): boolean {
  return routedPriceHeadOf(priceId) !== undefined
}

/** The routable models a route may take Extend Video runs of: each one an `extend` price head names (a route-only model's included). */
const ROUTE_TAKES_EXTEND: ReadonlySet<string> = new Set(
  Object.values(ROUTED_PRICE_HEADS).filter((head) => head.kind === "extend").map((head) => head.model),
)

/**
 * Whether a route may take `model`'s Extend Video runs: its entry lists an
 * `extend` price head (Seedance 2.5 and 2.5 Flash, HappyWan and HappyWan
 * Prime, and a route-only model's own). A routable model with none (Seedance
 * 2.0, Kling 4.0, Muse Video 2.0, Gemini Omni Flash 1.2) has its extensions
 * on the default provider whatever its routing says (decided 2026-12-24): no
 * routed id prices them (backend `routedPriceIdOf`), so they are priced, held
 * and charged at the default price and never offered to the route, and the
 * default send's gate never asks the route about an `extend-video` job's send
 * of it. `model` is the model the run generates on (an extension's tail
 * recipe's), never the extend provider's id.
 */
export function routeTakesExtend(model: unknown): boolean {
  return typeof model === "string" && ROUTE_TAKES_EXTEND.has(model)
}
