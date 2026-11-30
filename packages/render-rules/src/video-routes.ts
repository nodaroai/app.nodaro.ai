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
import { canonicalVideoProvider } from "@nodaro/shared/models"

/** The kind of run a routed price id prices. */
export type RoutedPriceKind = "generate" | "draft-finalize" | "extend"

interface RoutableVideoModel {
  /**
   * The leading segment (`<head>:…`) of every platform price id the model's
   * routed runs are priced on, and the kind of run each prices: a generation
   * at the model's own id, and for Seedance 2.x its draft finalize and extend ids.
   */
  readonly priceHeads: Readonly<Record<string, RoutedPriceKind>>
  /**
   * Whether a ROUTED run of the model is billed on its reference videos'
   * seconds as well as its output's. Stated for every model, so a new one
   * says which it is: the Seedance 2.x family's route bills both (as its
   * default route does); MAGI-2's bills its output seconds only (measured
   * 2026-11-30: reference images, videos and audio add nothing).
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
}

const ROUTABLE_VIDEO_MODEL_TABLE: Readonly<Record<string, RoutableVideoModel>> = {
  "seedance-2": { priceHeads: { "seedance-2": "generate", "seedance-2-0-extend": "extend" }, routedBillsReferenceVideoSeconds: true },
  "seedance-2-fast": { priceHeads: { "seedance-2-fast": "generate" }, routedBillsReferenceVideoSeconds: true },
  "seedance-2-mini": { priceHeads: { "seedance-2-mini": "generate" }, routedBillsReferenceVideoSeconds: true },
  "seedance-2-5": { priceHeads: { "seedance-2-5": "generate", "seedance-2-5-hd": "draft-finalize", "seedance-2-5-extend": "extend" }, routedBillsReferenceVideoSeconds: true },
  "seedance-2-5-flash": { priceHeads: { "seedance-2-5-flash": "generate", "seedance-2-5-flash-extend": "extend" }, routedBillsReferenceVideoSeconds: true },
  "magi-2": { priceHeads: { "magi-2": "generate" }, routedBillsReferenceVideoSeconds: false, ignoresSeed: true, policyOnly: true },
}

/** The models a route may be chosen for: every Seedance 2.x model, and MAGI-2. */
export const ROUTABLE_VIDEO_MODELS: readonly string[] = Object.freeze(Object.keys(ROUTABLE_VIDEO_MODEL_TABLE))

const ROUTABLE: ReadonlySet<string> = new Set(ROUTABLE_VIDEO_MODELS)

export function isRoutableVideoModel(model: unknown): model is string {
  return typeof model === "string" && ROUTABLE.has(model)
}

/**
 * Whether a ROUTED run of `model` is billed on its reference videos' seconds as
 * well as its output's (`RoutableVideoModel.routedBillsReferenceVideoSeconds`):
 * the Seedance 2.x family, whose clips its default route bills too; not MAGI-2,
 * whose route bills its output seconds only. An estimate that may price a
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
