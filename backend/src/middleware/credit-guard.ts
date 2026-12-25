import { withSettledAnswer } from "../lib/settled-answer.js"
import type { FastifyRequest, FastifyReply } from "fastify"
import { storedDeferSettlement } from "../lib/deferred-child-request.js"
import { hasCredits } from "../lib/config.js"
import { supabase } from "../lib/supabase.js"
import {
  isModelDenied,
  deniedModelRejectionMessage,
  deniedNodeRejectionMessage,
  modelRestrictionConfigured,
  namesHouseModel,
  noLongerServedModelsOf,
  unservedHouseModelsOf,
} from "../lib/surface-deny.js"
import { deniedRouteCapabilityForUser } from "../lib/availability-viewer.js"
import { childStepNodeType } from "../lib/child-step-node.js"
import { ROUTE_GATES_GENERATION } from "../lib/availability-override.js"
import { servesEveryHouseModel } from "../lib/house-models-served.js"
import {
  refusesUnclassifiedRoutes,
  reportUnclassifiedRoute,
  routeNodeGate,
  unclassifiedRouteMessage,
  type RouteNodeGate,
} from "../lib/route-node-gate.js"
import { providerIsItsModel } from "../lib/provider-model.js"
import { rawBodyRecord } from "../lib/run-model.js"
import { findForeignCatalogIdsInBody, foreignCatalogIdMessage } from "@nodaro/prompts/picker-catalogs"
import {
  computeFingerprint,
  findStartedJob,
  MIN_IDEMPOTENCY_KEY_LENGTH,
} from "../lib/dedup-fingerprint.js"

/** Re-exported for any existing consumers that imported it from here.
 *  Authoritative declaration lives in `lib/dedup-fingerprint.ts`. */
export { MIN_IDEMPOTENCY_KEY_LENGTH } from "../lib/dedup-fingerprint.js"

// Credit-guard shim. The 62 routes that import { creditGuard, reserveCreditsForJob }
// from this file see no behavioral change. In community/business editions, both
// functions short-circuit immediately. In cloud edition, they delegate to
// backend/src/ee/lib/credit-guard-impl.ts via dynamic import(). The dynamic
// import works under both Vitest (TS source) and production (compiled ESM).
// Node caches the module after first import, so per-request overhead is a
// trivial promise await.

/**
 * The two cloud impls, MEMOISED per process rather than per guard factory.
 *
 * `creditGuard()` / `paygSurfaceGuard()` run once per ROUTE at registration
 * time, and each used to create its own `import(...)` promise that is awaited
 * only if a request actually reaches that guard. Under Vitest that is a
 * fire-and-forget import per registered route: a suite that builds the app and
 * then finishes (or only exercises routes the guard never fires on) tears its
 * environment down while
 * `credit-guard-impl → ee/billing/credits → auto-recharge → stripe-client → stripe`
 * is still loading, and vitest reports `EnvironmentTeardownError` unhandled
 * rejections — "0 tests failed, N unhandled errors", non-zero exit, intermittent,
 * naming whichever leaf of the credits graph was in flight. Same hazard, same
 * shape and same fix as `lib/availability-override.ts`'s node-universe fill.
 *
 * One promise per process now, created on first demand; the per-request await
 * is still just promise-resolution after the first call.
 */
let creditGuardImplPromise: Promise<typeof import("../ee/lib/credit-guard-impl.js")> | null = null
function loadCreditGuardImpl(): Promise<typeof import("../ee/lib/credit-guard-impl.js")> {
  return (creditGuardImplPromise ??= import("../ee/lib/credit-guard-impl.js"))
}

let paygSurfaceGuardImplPromise: Promise<typeof import("../ee/lib/payg-surface-guard.js")> | null = null
function loadPaygSurfaceGuardImpl(): Promise<typeof import("../ee/lib/payg-surface-guard.js")> {
  return (paygSurfaceGuardImplPromise ??= import("../ee/lib/payg-surface-guard.js"))
}

/**
 * The registration-time warm-up. Kept for every REAL process (it is what makes
 * the first request's await free) and skipped under the Vitest runner, where
 * nothing serves traffic and the only thing an un-awaited warm-up can do is
 * outlive the environment. Deliberately NOT `.catch`-ed: a cloud impl that
 * cannot load is a fail-loud boot problem, and swallowing it here would turn
 * one crash into per-request 500s forever off a memoised rejected promise.
 * That is the pre-existing exposure, kept byte-identical.
 */
function warmCloudImpl(load: () => Promise<unknown>): void {
  if (process.env.VITEST) return
  void load()
}

export interface CreditReservation {
  routedRunToken?: string
  usageLogId: string
  creditsReserved: number
  watermark: boolean
  /** Set by creditGuard when a route uses computeCredits. Passed through
   *  to reserveCredits so the same number is debited as was checked. */
  creditOverride?: number
}

/** The verdict of {@link checkPayerCanAfford}: a refusal carries the status
 *  and body the credit guard sends for the same shortfall. */
export type PayerAffordability = { ok: true } | { ok: false; statusCode: number; body: unknown }

/**
 * Can the payer of this request afford `credits` (final, already marked-up
 * credits) right now? Payer-aware like the guard's balance check (personal,
 * workspace, deployment payer); holds nothing and leaves nothing on the
 * request. Cloud: delegates to ee/lib/credit-guard-impl.ts
 * (`checkPayerCanAffordImpl`, which documents the rules). Without a credit
 * system every amount is affordable. Rejects on an internal failure.
 */
export async function checkPayerCanAfford(req: FastifyRequest, credits: number): Promise<PayerAffordability> {
  if (!hasCredits()) return { ok: true }
  const impl = await loadCreditGuardImpl()
  return impl.checkPayerCanAffordImpl(req, credits)
}

/** Re-exported so the video routes keep one import for the guard + the stash
 *  type. Authoritative declaration lives in `lib/video-request-norm.ts`. */
export type { VideoRequestNorm } from "../lib/video-request-norm.js"

export interface StorageSnapshot {
  usedBytes: number
  limitBytes: number
  tier: string
}

export interface CreditGuardOpts {
  /** The owning route validates its body before routed affordability probes.
   * Passing this inward keeps billing independent of the route registry. */
  routedVideoInput?: (body: unknown, req: FastifyRequest) => {
    input: Record<string, unknown>
    jobType: import("../lib/alternate-route-request.js").AlternateRouteJobType
  } | null

  /** Already charged routed credits; takes precedence over the base-credit hook. */
  computeChargedCredits?: (parsedBody: unknown, req: FastifyRequest) => number | undefined | Promise<number | undefined>
  /** Returns BASE credits (pre-markup) from the parsed body. When supplied,
   *  bypasses the model_pricing lookup for cost only — isEnabled and
   *  tierRestriction still come from the DB row. May be sync or async.
   *  Markup is applied inside creditGuard so checkCredits and reserveCredits
   *  receive the same final number. `undefined` = no override for THIS
   *  request (the model_pricing row prices it, as without the hook) — for a
   *  route whose pricing depends on the model (/v1/video-to-video: a Seedance
   *  edit is priced by its clip, every other model at its flat row). */
  computeCredits?: (parsedBody: unknown, req: FastifyRequest) => number | undefined | Promise<number | undefined>
  /** The most this request's computed price (`computeChargedCredits` /
   *  `computeCredits`, after markup) may be, in final credits — a plugin
   *  child LLM call's honoured hold cap (`lib/llm-hold-cap.ts`), so the
   *  pre-check never refuses a payer the call's own capped hold covers.
   *  `undefined` = no cap. A request with no computed price (its
   *  model_pricing row prices it) is not capped. */
  capCredits?: (req: FastifyRequest) => number | undefined
  /** One job per Idempotency-Key: a repeat is answered with the job the first
   *  request started. Default: true. Set to false on routes whose
   *  response body shape is incompatible with `{ jobId, deduped: true }` —
   *  e.g., a route that returns a resource row (`{ id, name, ... }`) rather than a job, where
   *  the frontend would break on the simplified dedup response. */
  dedup?: boolean
  /** This guard is a wealth check only — the route never reserves credits.
   *  P14: keeps the preflight PERSONAL even when the request carries a
   *  workspace billing context. On a route that reserves nothing, the
   *  workspace override would bypass the personal-balance check with no one
   *  ever paying — a free proxy. The check-only set is pinned by
   *  ee/lib/__tests__/check-only-credit-guard.test.ts, which fails when a
   *  new no-reserve route appears unclassified. */
  checkOnly?: boolean
  /** This route stores no media, so the media storage quota does not apply:
   *  a person over their quota can still save and read text (Save to
   *  Collection / Read Collection, #1890). The account gates and the credit
   *  check still run. The routes allowed to skip are pinned by
   *  ee/lib/__tests__/check-only-credit-guard.test.ts. */
  skipStorageCheck?: boolean
  /** The id `modelResolver` returns is the model the request RUNS on, so the
   *  surface deny reads it too. Routes whose provider field is optional (an
   *  omitted or unknown value runs on a default: text-to-speech,
   *  text-to-dialogue) set this so a deployment that denies the default is not
   *  bypassed by leaving the field out. The deny still checks the raw
   *  `body.provider` first, so a route that sets this refuses everything it did
   *  before. Leave it off where the resolver returns a PRICING id that differs
   *  from the dispatch id (text-to-video's `grok` -> `grok-i2v`), or the deny
   *  would match a model the caller never named — such a route declares
   *  `runModel` instead. */
  denyResolvedModel?: boolean
  /** The model this request RUNS on, for the surface deny: the model it names,
   *  or — when it names none — the default the route fills in AFTER this guard
   *  (by aspect ratio, by text length, by feature), in the deny's vocabulary
   *  (`MODEL_CATALOG` / `LLM_MODELS` ids), before any internal swap (an
   *  image-to-image sibling, a safety retry, a fallback model). For a route
   *  whose `modelResolver` returns a pricing id that is no model id (a
   *  composite such as `gpt-image-2-6-sunburst:medium:1K`, a feature id such
   *  as `llm-chat`), or whose request names its model outside `provider`
   *  (`llmModel`, Suno's `model`). A list is judged id by id.
   *
   *  Asked when the deployment restricts models
   *  (`modelRestrictionConfigured()`). One with no restriction asks it only
   *  where a house model this install does not serve is possible (the body
   *  names one), and then refuses nothing but that house model
   *  (`withheldRunModels`); everywhere else it never calls it, so its answers
   *  are unchanged — the admin's per-row model switch stays with the credit
   *  check. `denyResolvedModel` runs the deny whatever the
   *  configuration, and is kept as it is for the routes that already declare
   *  it. Must never throw: it reads the RAW body, before validation. Every
   *  credit-guarded route declares one of the two or carries a reason
   *  (src/__tests__/credit-guard-run-model-census.test.ts). */
  runModel?: (req: FastifyRequest) => string | readonly string[] | undefined
  /** A request that creates SEVERAL jobs in one call (generate-image `count` /
   *  `models`): the credit identifier of every job it will reserve, in order,
   *  or undefined for a single-job request (the guard then runs exactly as
   *  before). With a list, the check is the WHOLE batch before anything is
   *  created: the balance against the sum of every job's charged price — each
   *  marked up at its own identifier, by the lookup its reservation prices
   *  from — and each distinct model's availability; a refusal names the total.
   *  No `creditOverride` is left behind, so each job then reserves its own
   *  price. An empty list is a batch with nothing left to pay for (checked at
   *  0). Mutually exclusive with `computeCredits` (this wins). */
  batchIdentifiers?: (req: FastifyRequest) => readonly string[] | undefined
  /** A step of the route's own that prepares what its price reads and that is
   *  too costly to run for a request a cheaper gate refuses — copying an
   *  outside input file to measure it (Nodaro Image Upscale). The guard runs
   *  it after the model and node denies, the app-token scope gate and the
   *  Idempotency-Key dedup, and before `modelResolver`, the storage check and
   *  the balance; in every edition. It may answer the request itself (the
   *  guard then stops). `POST /v1/quote` runs it at the same point of the
   *  run's pricing chain. */
  beforePricing?: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>
}

/**
 * A route's whole pricing chain, declared ONCE and used twice: the run route
 * registers it as its preHandlers (`[...prechecks, creditGuard(modelResolver,
 * opts)]`) and `POST /v1/quote`
 * runs the very same steps on the same body without creating a job — so a
 * quote cannot drift from what the run reserves.
 *
 *  - `prechecks`: the validation/probe preHandlers that run before the guard
 *    (e.g. the reference-clip length check, whose probe the pricing reuses).
 *  - `modelResolver` / `opts`: exactly what `creditGuard` takes.
 */
export interface RoutePricing {
  readonly prechecks: readonly ((req: FastifyRequest, reply: FastifyReply) => Promise<unknown>)[]
  readonly modelResolver: (req: FastifyRequest) => string
  readonly opts?: CreditGuardOpts
  /**
   * The job type this request's run is held under (its job row's `job_type`),
   * read after the prechecks, when it is not the node type: Generate Video's
   * `image-to-video` / `voiced-video`, Video to Video's Seedance edit, which
   * runs as the reference lane's `text-to-video` job. The hold's route-only
   * gate reads the job row (ee/lib/credit-guard-impl.ts), so `POST /v1/quote`
   * asks that gate under this same job type. Absent: the node type.
   */
  readonly heldJobType?: (req: FastifyRequest) => string
}

/** The ids a `runModel` answer names. */
function runModelIds(runsOn: string | readonly string[] | undefined): readonly unknown[] {
  return typeof runsOn === "string" ? [runsOn] : Array.isArray(runsOn) ? runsOn : []
}

/**
 * The models `req` RUNS on (`CreditGuardOpts.runModel`) that this deployment
 * withholds. Where models are restricted, every model it runs on is judged.
 * Without a restriction, only the two rules for a model that runs nowhere
 * here: an LLM model nothing serves any more (`noLongerServedModelsOf`, asked
 * on every install, only when the body names one), then a house model this
 * install does not serve (`unservedHouseModelsOf`), asked only where one is
 * possible — this install is not known to serve every house model
 * (`servesEveryHouseModel`, read first: it never asks), and the body names
 * one (`namesHouseModel`; no default model is a house model). Anywhere else
 * `runModel` is never called, and any other answer (or a throw) changes
 * nothing. `alreadyJudged` is the raw `provider` the deny has already passed.
 * The guard refuses with these; `POST /v1/quote` asks the same question of the
 * run's own pricing chain, so a quote never prices what the run refuses.
 */
export function withheldRunModels(
  req: FastifyRequest,
  runModel: CreditGuardOpts["runModel"],
  alreadyJudged?: string,
): string[] {
  if (!runModel) return []
  if (!modelRestrictionConfigured()) {
    // A model nothing serves is refused on every install: only a body naming one asks `runModel`.
    const retired = noLongerServedModelsOf(req.body, () => runModelIds(runModel(req))).filter((id) => id !== alreadyJudged)
    if (retired.length > 0) return retired
    // An install that serves every house model reads nothing more; one that
    // does not reads the body, and only a body naming one asks `runModel`.
    if (servesEveryHouseModel() || !namesHouseModel(req.body)) return []
    const unserved = unservedHouseModelsOf(() => {
      try {
        return runModelIds(runModel(req))
      } catch {
        return []
      }
    })
    return (unserved ?? []).filter((id) => id !== alreadyJudged)
  }
  return [...new Set(runModelIds(runModel(req)))].filter(
    (id): id is string => typeof id === "string" && id !== "" && id !== alreadyJudged && isModelDenied(id),
  )
}

/** A refusal of the guard's model or node door: its 403 code and message. */
export interface RunNodeRefusal {
  readonly code: "node_not_available" | "catalog_value_not_available"
  readonly message: string
}

/**
 * The guard's MODEL door, for a request to the run route `route` (a route
 * PATTERN): the model ids it would refuse the request for (403
 * `model_not_available`, `deniedModelRejectionMessage(ids)`), else empty. In
 * order: the raw `provider` when it is the model the route's node runs, the
 * models a fan-out names in `models`, the resolved id of a route that declares
 * `denyResolvedModel`, then the model it runs on (`withheldRunModels`). The
 * credit guard answers with it, and so does `POST /v1/quote` on the run's own
 * route and body, so a quote never prices a model the run refuses.
 */
export function deniedRunModels(
  req: FastifyRequest,
  route: string,
  modelResolver: (req: FastifyRequest) => string,
  opts: CreditGuardOpts | undefined,
  gate: RouteNodeGate = routeNodeGate(route, req.body),
): string[] {
  const rawProvider =
    typeof (req.body as { provider?: unknown } | undefined)?.provider === "string"
      ? (req.body as { provider: string }).provider
      : undefined
  // The raw provider is judged here only when it IS the model the node
  // runs. An engine name (lib/provider-model.ts: Generate Music's
  // `minimax`, Motion Transfer's `kling`) shares its id with another model
  // and is no model of this node; the model it runs is judged with the
  // run's own model below (`runModel`), where models are restricted.
  const judgedProvider =
    rawProvider && providerIsItsModel(gate.kind === "node" ? gate.types : [], rawProvider, rawBodyRecord(req))
      ? rawProvider
      : undefined
  if (judgedProvider && isModelDenied(judgedProvider)) return [judgedProvider]
  // A fan-out names its models in `models` instead of `provider`: each is
  // a model the request runs on, so each passes the same door.
  const deniedModels = requestedModels(req.body).filter((m) => isModelDenied(m))
  if (deniedModels.length > 0) return deniedModels
  // The id the request actually runs on, for routes that opt in (see
  // `CreditGuardOpts.denyResolvedModel`): the SAME function the credit row
  // is priced from, so the model denied is the model billed and run.
  if (opts?.denyResolvedModel) {
    const resolved = modelResolver(req)
    // Not when it is the raw provider: that was judged above, or is an engine name that is no model.
    if (typeof resolved === "string" && resolved && resolved !== rawProvider && isModelDenied(resolved)) return [resolved]
  }
  // The model the request RUNS on (`CreditGuardOpts.runModel`), asked
  // where models are restricted: a request that names no model runs on a
  // default the route fills in after this guard, and that default is a
  // model the deployment may withhold. Elsewhere only for a model that runs
  // nowhere here (`withheldRunModels`).
  return withheldRunModels(req, opts?.runModel, judgedProvider)
}

/**
 * The guard's NODE door, for a request to the run route `route` (a route
 * PATTERN) with `body` from `userId` that is not a plugin step's: the node it
 * runs withheld from them (Admin → Availability, a surface profile), a route
 * linked to no node that a whitelist refuses (reported once either way), or a
 * picker id a curated deployment does not offer — else undefined. The credit
 * guard answers with it, and so does `POST /v1/quote` on the run's own route
 * (its own path, `/v1/quote`, names no node), so a quote never prices a run
 * the guard refuses.
 */
export async function runNodeRefusal(
  route: string,
  body: unknown,
  userId: string | undefined,
  gate: RouteNodeGate = routeNodeGate(route, body),
): Promise<RunNodeRefusal | undefined> {
  // Per USER, not per credential: the admin switch hides a node from users,
  // and an admin's run reaches this door three ways — their browser session,
  // their API token, and the orchestrator's internal call, which carries only
  // `body.userId`. The sync question is asked first, so a node that is not
  // hidden costs no admin lookup. The BODY rides along because a route can
  // host a capability another node governs: Web Scrape's Instagram source
  // follows the Instagram node, and this guard is the one place every run
  // of it passes (editor, SDK, orchestrator, a keyless install's relay).
  if (gate.kind === "node") {
    const denied = await deniedRouteCapabilityForUser(gate.types, body, userId, gate.since)
    if (denied) return { code: "node_not_available", message: deniedNodeRejectionMessage([denied]) }
  }
  // A credit-spending route no node accounts for: a whitelist deployment
  // never allowed it (its rule is "not listed ⇒ unavailable"), and every
  // deployment is told once, loudly, so the route gets its node named.
  if (gate.kind === "unclassified" && route) {
    const refused = refusesUnclassifiedRoutes()
    reportUnclassifiedRoute(route, refused)
    if (refused) return { code: "node_not_available", message: unclassifiedRouteMessage(route) }
  }
  return catalogRefusal(route, gate, body, userId)
}

/**
 * Catalog curation, single-node lane. Three routes (generate-image,
 * generate-video, text-to-video) accept folded `direction` / `subject`
 * records whose values are picker ids, with schemas that tolerate unknown ids
 * by design ("skipped, never rejected"). On a curated deployment an unknown id
 * is exactly what must be rejected — the orchestrator wall covers the graph
 * lane; this is the same door for the wire lane. Inert without catalog packs.
 */
function catalogRefusal(route: string, gate: RouteNodeGate, body: unknown, userId: string | undefined): RunNodeRefusal | undefined {
  const nodeType = gate.kind === "node" ? gate.types[0] : undefined
  const foreign = findForeignCatalogIdsInBody(nodeType ?? "", body as { direction?: unknown; subject?: unknown } | undefined)
  if (foreign.length === 0) return undefined
  console.warn(
    `[catalog-guard] ${route || nodeType} REFUSED for user ${userId ?? "anonymous"} — ` +
      foreign.map((f) => `${f.field}="${f.id}"`).join(", "),
  )
  return { code: "catalog_value_not_available", message: foreignCatalogIdMessage(foreign) }
}

/** The model ids a request names in `models` (generate-image's fan-out), for the surface deny. */
function requestedModels(body: unknown): string[] {
  const models = (body as { models?: unknown } | null | undefined)?.models
  return Array.isArray(models) ? models.filter((m): m is string => typeof m === "string") : []
}

// FastifyRequest augmentation (userId, userRole, creditReservation, storageSnapshot)
// is in ./auth.ts which is the canonical source for the declare module block.

/**
 * Creates a Fastify preHandler that checks and reserves credits.
 *
 * @param modelResolver - Function that extracts the model identifier from the request body.
 *   For AI routes this is typically `(req) => req.body.provider ?? "default-provider"`.
 *   For FFmpeg processing routes use `() => "ffmpeg"`.
 * @param opts - Optional hooks. `computeCredits(body)` returns BASE credits to
 *   override the model_pricing lookup for routes with dynamic pricing
 *   (loop-video, trim-video, combine-videos, image-to-video loopTrim, etc.).
 *
 * Behavior by edition:
 * - community: returns a no-op preHandler
 * - business: returns a no-op preHandler (users pay providers directly)
 * - cloud: delegates to ee/lib/credit-guard-impl.ts (storage check + credit check)
 *
 * On success: request.creditReservation is set with { usageLogId, creditsReserved, watermark }
 * On failure: returns 402 (insufficient credits), 413 (storage limit), or 500 (system error)
 */
export function creditGuard(
  modelResolver: (req: FastifyRequest) => string,
  opts?: CreditGuardOpts,
): CreditGuardPreHandler {
  // Kick off the cloud impl import eagerly at route-registration time so
  // per-request await is just promise-resolution after the first call.
  const cloud = hasCredits()
  if (cloud) warmCloudImpl(loadCreditGuardImpl)
  const dedupEnabled = opts?.dedup !== false

  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    // Surface-profile deny at the SECOND front door (B1 / SAI-1 / H9).
    // models.deny / nodes.deny are already enforced at discovery (GET
    // /v1/models, /v1/nodes), at the workflow write guards, and at the DAG
    // runtime backstop (payload-builder's effectiveDispatchProvider throw) --
    // but NOT on the direct generation routes. The canvas single-node Run, the
    // SDK, and MCP `app.inject()` all dispatch straight to those routes, so a
    // denied provider injected via workflow-JSON / a FieldMapping / a
    // hand-written body would run and bill against a model the deployment
    // declared invisible. Fire the deny FIRST -- before the OAuth-scope gate,
    // before the dedup fast-path (which can 200 a dedup hit and mask the deny),
    // and before any credit reservation. It runs in every edition creditGuard is
    // used in, but is BYTE-INERT on mainline: runtimeSurfaceProfile() returns the
    // stock default (deny lists []) unless surfaceGateOpen() (business/cloud) AND
    // a NODARO_SURFACE_PROFILE is set. Uses the RAW body.provider, never the
    // remapped pricing id (T2V_CREDIT_OVERRIDES turns t2v "grok" -> "grok-i2v"),
    // so it matches the deny vocabulary and the DAG backstop's coded error shape
    // -- every door rejects identically. The model and node doors are shared
    // with POST /v1/quote (`deniedRunModels`, `runNodeRefusal`).
    {
      // The node this route RUNS (lib/route-node-gate.ts) — not its path: a
      // nested route (`/v1/suno/generate`) runs a node its path does not name,
      // and a plugin route reaches this same guard through the toolkit.
      const route = req.routeOptions?.url ?? ""
      const gate = routeNodeGate(route, req.body)
      const deniedModels = deniedRunModels(req, route, modelResolver, opts, gate)
      if (deniedModels.length > 0) {
        return reply.code(403).send({
          error: {
            code: "model_not_available",
            message: deniedModelRejectionMessage(deniedModels),
          },
        })
      }
      // A step a plugin engine's job sends (Video Remake's depth, mask or
      // audio-separation step) is gated as the node the user ran, its parent
      // job's (lib/child-step-node.ts) — only the NODE: its models were judged
      // above as this route's own. A door that opened with that rule, like
      // the route doors (`ROUTE_GATES_GENERATION`). Every other request passes
      // the route's own node door (`runNodeRefusal`).
      const childNode = await childStepNodeType(req)
      let refusal: RunNodeRefusal | undefined
      if (childNode !== undefined) {
        const deniedCapability = await deniedRouteCapabilityForUser([childNode], {}, req.userId, ROUTE_GATES_GENERATION)
        refusal = deniedCapability
          ? { code: "node_not_available", message: deniedNodeRejectionMessage([deniedCapability]) }
          : catalogRefusal(route, gate, req.body, req.userId)
      } else {
        refusal = await runNodeRefusal(route, req.body, req.userId, gate)
      }
      if (refusal) {
        return reply.code(403).send({ error: { code: refusal.code, message: refusal.message } })
      }
    }

    // OAuth app-token scope gate (cloud only). An app token authenticates AS the
    // resource owner and spends THEIR credits. Per-route requireScope() is opt-in
    // and only a handful of routes use it, so every credit-spending generation
    // route was reachable by an app granted ONLY read scopes (e.g. jobs:read) on
    // the consent screen — draining the owner's balance against the contract the
    // user approved. Require at least one :write/:execute scope to spend credits.
    // (User JWTs / API tokens have no appAuthorization → unaffected; self-hosted
    // editions return a no-op preHandler before this via hasCredits().)
    if (hasCredits() && req.appAuthorization) {
      const canSpend = req.appAuthorization.scopes.some(
        (s) => s.endsWith(":execute") || s.endsWith(":write"),
      )
      if (!canSpend) {
        return reply.code(403).send({
          error: {
            code: "insufficient_scope",
            message:
              "This app's granted scopes do not permit credit-spending generation; a :write or :execute scope is required.",
          },
        })
      }
    }

    // Dedup is INTENT-DRIVEN, not body-driven. AI generation legitimately
    // produces different outputs from the same body (seeds, stochastic
    // sampling), so two clicks on Generate with identical params should
    // create two jobs — not collapse. The ONLY way to distinguish
    // "accidental duplicate" (React StrictMode double-render, network
    // retry, double-click before button disable) from "intentional re-run"
    // is for the client to supply a stable per-click idempotency key.
    //
    // Policy:
    //   - Header present (≥ MIN length) → use as dedup key.
    //   - Header absent → NO dedup. Every request creates a fresh row.
    //     The DB UNIQUE constraint excludes NULL keys (partial index from
    //     migration 163), so unkeyed INSERTs never collide.
    //
    // We still compute the body fingerprint and stash it on req as
    // `inputFingerprint` — it's now diagnostic-only (admin observability,
    // anomaly detection), not a dedup key.
    if (dedupEnabled && req.userId && req.body) {
      req.inputFingerprint = computeFingerprint(req.url, req.body)

      const headerRaw = req.headers["idempotency-key"]
      const headerKey = typeof headerRaw === "string" ? headerRaw.trim() : ""
      if (headerKey.length >= MIN_IDEMPOTENCY_KEY_LENGTH) {
        // A repeat is answered with the job the first request started, however
        // long ago, before any check that job may itself have changed (the
        // balance it holds, the storage it used). The race of two requests that
        // both pass this SELECT is closed at the INSERT layer — routes use
        // `insertWithIdempotencyKey` which relies on the DB UNIQUE constraint
        // on (user_id, idempotency_key).
        const existing = await findStartedJob(req.userId, headerKey)
        if (existing) {
          reply.header("X-Dedup-Hit", "1")
          // A replay of a deferred child says so, from the stored job (lib/deferred-child-request.ts).
          return reply.code(200).send({ jobId: existing.id, deduped: true, ...(storedDeferSettlement(existing.input_data) ? { settlementDeferred: true } : {}) })
        }
        req.idempotencyKey = headerKey
      }
      // else: no idempotency key at all. Route's insertWithIdempotencyKey
      // sees `undefined` and does a plain INSERT — no dedup whatsoever.
    }

    // The route's own step that prepares what its price reads
    // (`CreditGuardOpts.beforePricing`): past every gate above — the model and
    // node denies, the app-token scope, a repeated Idempotency-Key — so a
    // request any of them answers never runs it, and before the resolver, the
    // storage check and the balance. In every edition.
    if (opts?.beforePricing) {
      const { beforePricing } = opts
      await withSettledAnswer(reply, async () => beforePricing(req, reply))
      if (reply.sent) return
    }

    if (!cloud) return
    const impl = await loadCreditGuardImpl()
    return withSettledAnswer(reply, () => impl.creditGuardImpl(modelResolver, opts)(req, reply))
  }
  const model: CreditGuardModel = {
    modelResolver,
    runModel: opts?.runModel,
    denyResolvedModel: opts?.denyResolvedModel === true,
    opts,
  }
  return Object.assign(guard, { [CREDIT_GUARD]: true as const, [CREDIT_GUARD_MODEL]: model })
}

/** What a credit guard judges a request's model by, for the route census. */
export interface CreditGuardModel {
  readonly modelResolver: (req: FastifyRequest) => string
  readonly runModel: CreditGuardOpts["runModel"]
  readonly denyResolvedModel: boolean
  /** The options the guard was built with, as given (a route's declared pricing chain shares them with POST /v1/quote). */
  readonly opts: CreditGuardOpts | undefined
}

/**
 * Carried by every preHandler {@link creditGuard} returns: the resolver it
 * prices from and how it judges the model the request runs on, so a test that
 * boots the app can hold every guarded route to a decision
 * (src/__tests__/credit-guard-run-model-census.test.ts).
 */
export const CREDIT_GUARD_MODEL: unique symbol = Symbol.for("nodaro.creditGuard.model")

/** The {@link CreditGuardModel} of a preHandler built by {@link creditGuard}; undefined for anything else. */
export function creditGuardModelOf(fn: unknown): CreditGuardModel | undefined {
  if (!isCreditGuard(fn)) return undefined
  return (fn as unknown as { [CREDIT_GUARD_MODEL]?: CreditGuardModel })[CREDIT_GUARD_MODEL]
}

/**
 * Marks every preHandler {@link creditGuard} returns, so a test that boots the
 * app can find each route that attaches one (src/__tests__/credit-guard-route-nodes.test.ts
 * holds every such route to the node it runs).
 */
export const CREDIT_GUARD: unique symbol = Symbol.for("nodaro.creditGuard")

/** What {@link creditGuard} returns: the preHandler, marked. */
export type CreditGuardPreHandler = ((req: FastifyRequest, reply: FastifyReply) => Promise<void>) & {
  readonly [CREDIT_GUARD]: true
  readonly [CREDIT_GUARD_MODEL]: CreditGuardModel
}

/** Is `fn` a preHandler built by {@link creditGuard}? */
export function isCreditGuard(fn: unknown): fn is CreditGuardPreHandler {
  return typeof fn === "function" && (fn as { [CREDIT_GUARD]?: unknown })[CREDIT_GUARD] === true
}

/** Postgres SQLSTATE for unique-constraint violations. PostgREST surfaces
 *  this verbatim on `error.code`. We treat it as the authoritative signal
 *  that we are the racing loser in an idempotency-key collision. */
const PG_UNIQUE_VIOLATION = "23505"

/**
 * Reserve credits after job creation. Call this from the route handler
 * after inserting the job into the database.
 *
 * Also closes the dedup race for routes that still do a plain INSERT (every
 * route except generate-image/video, text-to-video, workflow-execution).
 * The route's INSERT writes the row with `idempotency_key = NULL` — the
 * partial UNIQUE index `(user_id, idempotency_key) WHERE idempotency_key
 * IS NOT NULL` excludes NULL keys, so two concurrent INSERTs both succeed.
 * This function then tries to UPDATE the row to set `idempotency_key`:
 *
 *   - First caller's UPDATE wins.
 *   - Second caller's UPDATE hits the UNIQUE constraint (23505). We
 *     interpret that as "we are the loser of a dedup race": delete our
 *     just-inserted duplicate, SELECT the winner's job_id, send the
 *     standard `{ jobId, deduped: true }` dedup-hit response with the
 *     X-Dedup-Hit header, and return undefined. The caller's
 *     `if (reply.sent) return` guard (which all job-creating routes
 *     already have) keeps it from enqueueing duplicate work or
 *     reserving credits.
 *
 * Because the backfill runs BEFORE the credit reservation, the loser
 * never hits the credit-deduction path — nothing to refund.
 *
 * In community/business: skips the cloud credit reservation but still
 * runs the dedup-race detection.
 */
/** Opt-in replay-safe reservation; a lost response leaves the job and hold recoverable. */
export async function reserveCreditsForJobOnce(
  req: FastifyRequest, reply: FastifyReply, jobId: string, modelIdentifier: string,
): Promise<CreditReservation | undefined> {
  if (!hasCredits()) {
    reply.status(503).send({ error: { code: "credit_reservation_unavailable", message: "Job reservations are unavailable" } })
    return undefined
  }
  const impl = await import("../ee/lib/credit-guard-impl.js")
  return withSettledAnswer(reply, () => impl.reserveCreditsForJobImpl(req, reply, jobId, modelIdentifier, { oncePerJob: true }))
}

/** Options of {@link reserveCreditsForJob}. */
export interface ReserveCreditsForJobOptions {
  /** Reuse the same job reservation after a lost HTTP response. */
  readonly oncePerJob?: boolean
  readonly routedRun?: { token: string; env: string }
  /**
   * On a failed reservation, leave the job and its holds to the caller instead
   * of refunding (errors swallowed) and deleting it here. For a caller that
   * undoes its own jobs with a CONFIRMED refund (`lib/job-batch.ts`): when the
   * debit committed but its answer was lost, deleting the job after a refund
   * that failed would strand the hold (`usage_logs.job_id` is ON DELETE SET NULL).
   */
  readonly retainJobOnFailure?: boolean
  /**
   * A metered LLM hold (post-markup credits, `reserveLlmCall`): reserved in
   * place of any guard pre-check override, after a balance check against
   * this exact figure (402 "Needs up to N credits" before any usage log).
   */
  readonly holdCredits?: number
}

export async function reserveCreditsForJob(
  req: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  modelIdentifier: string,
  opts?: ReserveCreditsForJobOptions,
): Promise<CreditReservation | undefined> {
  // Every caller stops on `if (reply.sent) return`, so a refusal is waited for.
  return withSettledAnswer(reply, () => reserveForJob(req, reply, jobId, modelIdentifier, opts))
}

async function reserveForJob(
  req: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  modelIdentifier: string,
  opts?: ReserveCreditsForJobOptions,
): Promise<CreditReservation | undefined> {
  if (req.inputFingerprint || req.idempotencyKey) {
    const update: Record<string, unknown> = {}
    if (req.inputFingerprint) update.input_fingerprint = req.inputFingerprint
    if (req.idempotencyKey) update.idempotency_key = req.idempotencyKey

    const { error } = await supabase
      .from("jobs")
      .update(update)
      .eq("id", jobId)

    if (error) {
      // Unique-violation = idempotency-key race lost. The "winner" exists.
      // Clean up the loser row + redirect to the winner via dedup-hit.
      if (error.code === PG_UNIQUE_VIOLATION && req.idempotencyKey && req.userId) {
        const winnerId = await resolveDedupWinnerAndCleanup(
          req.userId,
          req.idempotencyKey,
          jobId,
        )
        if (winnerId) {
          reply.header("X-Dedup-Hit", "1")
          reply.code(200).send({ jobId: winnerId, deduped: true })
          return undefined
        }
        // Winner unresolvable: SELECT either returned no row (winner row
        // was hard-deleted in the brief window between the UNIQUE violation
        // firing and our lookup) or errored (transient DB blip). VERY rare
        // in practice.
        //
        // Correct recovery: best-effort delete the orphan loser row + send
        // 503 with a structured `dedup_race_winner_unresolvable` code +
        // Retry-After. This preserves the `if (reply.sent) return`
        // contract every route relies on — including batch routes like
        // video-sfx whose rollback logic lives behind that guard. Throwing
        // would bypass `reply.sent` entirely, orphan the route's already-
        // INSERTed jobs, and leak the raw error message to clients.
        //
        // DELETE is fire-and-forget (`void`) like the dedup-hit path: we
        // already know the orphan row is functionally inert (no
        // idempotency_key set, no usage_log_id, no worker enqueued), and
        // awaiting under a degraded DB could hang the 503 response for
        // the full supabase-js timeout. The cleanup cron is the same
        // backstop both paths rely on for true orphan cleanup.
        //
        // Retry-After: 2 seconds with a comment about jitter — the rare
        // 503 cluster (concurrent clients hitting the same race during
        // a DB blip) should not all retry on the same tick. Clients that
        // implement retry SHOULD apply ±25% jitter on this value.
        console.error(
          `[credit-guard] dedup race detected but winner unresolvable for ` +
          `user=${req.userId} key=${req.idempotencyKey} loser=${jobId} — ` +
          `sending 503 so client can retry`,
        )
        void deleteJobBestEffort(jobId)
        reply.code(503).header("Retry-After", "2").send({
          error: {
            code: "dedup_race_winner_unresolvable",
            message:
              "Duplicate request detected but the canonical job could not be located. " +
              "Please retry the request — the next attempt will resolve to the canonical job. " +
              "Apply ±25% jitter to Retry-After to avoid thundering-herd retries.",
          },
        })
        return undefined
      }
      // Non-unique-violation error during backfill — non-fatal. The route
      // can still proceed; dedup is best-effort for this request.
      console.warn(
        `[credit-guard] dedup backfill failed for job ${jobId}:`,
        error.message,
      )
    }
  }
  if (!hasCredits()) return undefined
  const impl = await import("../ee/lib/credit-guard-impl.js")
  return impl.reserveCreditsForJobImpl(req, reply, jobId, modelIdentifier, opts)

}

/**
 * Find the winner of an idempotency-key race and delete the loser. Returns
 * the winner's job id, or null if the lookup found no row OR errored.
 *
 * The `.order` clause is intentionally absent — the partial UNIQUE index
 * on `(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`
 * (migration 163) guarantees at most one row matches the filter, so
 * `.maybeSingle()` is sufficient.
 *
 * DELETE is fire-and-forget: every job-creating route enqueues BullMQ
 * AFTER calling reserveCreditsForJob, so the loser row is never the
 * target of a worker job. An orphan row would have `idempotency_key =
 * NULL` and no `usage_log_id` — the cleanup cron sweeps stale `pending`
 * jobs. Awaiting the DELETE would add a DB round-trip to the dedup-hit
 * response path for no correctness benefit.
 */
async function resolveDedupWinnerAndCleanup(
  userId: string,
  idempotencyKey: string,
  loserJobId: string,
): Promise<string | null> {
  const { data: winner, error: selectError } = await supabase
    .from("jobs")
    .select("id")
    .eq("user_id", userId)
    .eq("idempotency_key", idempotencyKey)
    .neq("id", loserJobId)
    .limit(1)
    .maybeSingle()

  if (selectError) {
    // Distinguish DB error from genuine no-row outcome — both produce a
    // null return so the caller can fall through to its error-recovery
    // path, but we want the underlying cause in logs for triage.
    console.error(
      `[credit-guard] winner SELECT failed for user=${userId} ` +
      `key=${idempotencyKey}: ${selectError.message}`,
    )
    return null
  }
  if (!winner) return null

  void deleteJobBestEffort(loserJobId)

  return winner.id as string
}

/**
 * Fire-and-forget DELETE of a jobs row. Awaits internally + checks for
 * an `error` field on the resolved value — supabase-js v2 resolves with
 * `{ data, error }` for DB-level errors (RLS, constraint, row missing)
 * and only rejects on raw network failures, so the previous
 * `.then(success, errorHandler)` form was dead code for the common DB
 * failure modes. Logs on any error path.
 *
 * Callers use `void` to opt out of awaiting — the caller's response is
 * not blocked on the delete, and the cleanup cron is the long-tail
 * backstop for orphan rows.
 */
async function deleteJobBestEffort(jobId: string): Promise<void> {
  try {
    const { error } = await supabase.from("jobs").delete().eq("id", jobId)
    if (error) {
      console.warn(
        `[credit-guard] failed to delete job ${jobId}: ${error.message}`,
      )
    }
  } catch (err) {
    // Catches raw network throws (rare in supabase-js v2 but possible).
    const detail = err instanceof Error ? err.message : String(err)
    console.warn(`[credit-guard] delete threw for job ${jobId}: ${detail}`)
  }
}

/**
 * Standalone spend-surface preHandler for run-creation routes that do NOT go
 * through creditGuard (workflow run, app run, component execute, pipeline
 * starts — their reservations happen later, inside the orchestrator or the
 * pipeline worker, where the calling surface is no longer visible).
 *
 * creditGuard-protected routes get the same check for free inside the impl;
 * this factory exists only for the entry points whose spending is deferred.
 * No-op unless the edition has credits (same shim contract as creditGuard).
 */
/**
 * Pool-aware replacement for the binary paygSurfaceGuard on run-creation
 * routes (D1 v2 threading): resolves the SURFACE flag only — payg-ness and
 * semantics resolve downstream in the credits layer, so free users and
 * subscribers are byte-identical. Returns false on non-credit editions.
 */
export async function resolveWebSurfaceFlag(req: FastifyRequest): Promise<boolean> {
  if (!hasCredits()) return false
  const impl = await import("../ee/lib/payg-surface-guard.js")
  return impl.isWebFreeModeCandidate(req)
}

export function paygSurfaceGuard() {
  const cloud = hasCredits()
  if (cloud) warmCloudImpl(loadPaygSurfaceGuardImpl)

  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!cloud) return
    const impl = await loadPaygSurfaceGuardImpl()
    await impl.blockPaygOnConsumerSurface(req, reply)
  }
}

/**
 * Plugin-scoped variant for route files where every POST spends (pipelines +
 * scene-helpers): register once via `app.addHook("preHandler", ...)` instead
 * of decorating each of the ~25 spend routes. GETs (reads) always pass;
 * `skipUrlSuffixes` exempts non-spending POSTs (e.g. /cancel — a blocked
 * user must still be able to stop a running pipeline).
 */
export function paygSurfaceSpendHook(opts?: { skipUrlSuffixes?: string[] }) {
  const guard = paygSurfaceGuard()
  const skips = opts?.skipUrlSuffixes ?? []

  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (req.method !== "POST") return
    const path = req.url.split("?")[0] ?? ""
    if (skips.some((s) => path.endsWith(s))) return
    await guard(req, reply)
  }
}
