import { writerQuote } from "../billing/video-prompt-price.js"
import { RouteCannotTakeRequestError, replyIfRouteRefused } from "../../lib/video-route-refusal.js"
import { routeOnlyHoldRefusal } from "../../lib/route-only-gate.js"
import { routedSettleCandidate } from "../../lib/video-route-policy.js"
import { settingsReadFailed } from "../../lib/app-settings-read-status.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { VIDEO_ROUTE_STAMP_KEY, stampSettlesOnRoute } from "../../lib/video-route-decision.js"
import { registerVideoProEstimate } from "./video-pro-estimate.js"
import { usecaseViewerEstimateFor } from "../../lib/use-case/inner-availability.js"
import { registerSeedanceHdEstimate } from "./seedance-hd-estimate.js"
import { registerSeedanceRefEstimate } from "./seedance-ref-estimate.js"
import { registerNodeQuote } from "./node-quote.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { openApiRegistry } from "../../lib/openapi-registry.js"
import { mapReserveError } from "../../lib/reserve-errors.js"
import { sendReserveRefusal } from "../../lib/sent-reserve-refusal.js"
import { billingService } from "../../lib/billing-context.js"
import { z as zOpenApi } from "zod"
import { z } from "zod"
import { CreditsService } from "../services/credits.js"
import { supabase } from "../../lib/supabase.js"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { handlePriceNotConfigured } from "../lib/credit-guard-impl.js"
import { chargedCredits, estimateWorkflowCreditsDetailed, getChargedPriceTable, isMeteredLlmQuoteId, isRoutedListingId, meteredLlmQuote, type UserBalance } from "../billing/credits.js"
import { existingDraftsFor } from "../billing/existing-drafts-option.js"
import { replyIfEstimateRefused } from "../../lib/estimate-refusal.js"
import { llmModelUnpricedMessage, sendLlmModelUnpriced } from "../billing/llm-unpriced-reply.js"
import { callerKeyHash } from "../../routes/oauth-register.js"
import { config } from "../../lib/config.js"
import { firstHeaderValue } from "../../lib/request-helpers.js"
import {
  activateSignupGrant,
  fallbackClaimDue,
  isForeignOrigin,
  readClaimSignal,
  grantedCreditsFigure,
  readFreeGrant,
  readWelcomeOfferState,
  runSignupGrantClaim,
  type FreeGrantState,
} from "../billing/signup-grant.js"
import { countPurchases, withheldForKeylessOnly } from "../billing/signup-grant-policy.js"
import { retryIdentityWithhold } from "../billing/signup-grant-identity-retry.js"
import { getCachedBalance, invalidateBalanceCache, setCachedBalance } from "../billing/balance-cache.js"
import { modelCostDisplay, modelCostsDisplay, withBalanceDisplay } from "../billing/credit-display.js"
import { signupGrantsEnabled } from "../billing/free-grant-scope.js"
import { welcomeClaimOptions } from "../billing/welcome-offer-claim-options.js"
import { getWelcomeOfferConfig } from "../lib/welcome-offer-config.js"
import { TIER_CREDITS } from "../billing/stripe-config.js"
import { deploymentPayerActive } from "../../lib/deployment-payer.js"
import { withDeploymentBalance } from "../billing/deployment-balance.js"
import { externalWalletActive } from "../billing/external-wallet.js"
import { refusePayerBalanceToProgrammaticCaller } from "../lib/payer-balance-guard.js"
import { getFreeVideoLimits } from "../lib/free-video-config.js"
import { freeVideoLimitsApply } from "../lib/free-video-limits-for.js"
import { viewerForUser } from "../../lib/availability-viewer.js"
import { subscribed } from "../../middleware/video-analysis-access.js"
import { analysisOffers } from "../lib/analysis-offers.js"
import { firstRemakeOfferForBalance } from "../lib/first-remake-offer.js"
import { readFirstGenerationAt } from "../lib/first-generation.js"
import { clientAddress } from "../../lib/client-address.js"

/**
 * Resolve the account's free-grant state for the balance read, claiming on
 * the spot when it is still 'unclaimed'. `undefined` when the column is not
 * there yet (dormant) or anything failed — the balance read must not care.
 *
 * An 'unclaimed' account is settled in one of two ways, decided by WHO asked:
 *
 * 1. Our own page (no Origin on a same-origin GET, or our own origin), or no
 *    Origin at all: wait out FALLBACK_CLAIM_GRACE_MS so the app.nodaro.ai
 *    SPA's keyed boot-time POST can decide with the fingerprints.
 * 2. Any other origin — the thin clients (studio / person / recast / voice),
 *    the browser extension, anything cross-origin: those surfaces have no
 *    claim call, and a cross-origin caller could not send fingerprints anyway.
 *    No keyed claim is ever coming, so claim NOW — the grace would only strand
 *    the account at zero credits until it next polls, which a user who leaves
 *    never does. A forged Origin buys a curl nothing it did not already have
 *    (see `isForeignOrigin`). Should a thin client ever grow its own keyed
 *    claim, `backfillClaimKeys` (claim-signup-grant.ts) keeps the late
 *    fingerprints out of the bin.
 */
async function settleFreeGrant(
  userId: string,
  req: FastifyRequest,
): Promise<{ state: FreeGrantState; moved: boolean } | undefined> {
  try {
    const grant = await readFreeGrant(userId)
    if (!grant) return undefined
    // Settlement may have happened while signup credits were paused. The payment
    // webhook is idempotent, so resume from its durable record on the next read.
    if (grant.state === "withheld" && (await countPurchases(userId, req.log)) > 0) {
      const result = await activateSignupGrant(userId, "Free signup grant (activated by first purchase)")
      return { state: result.state, moved: result.activated }
    }
    // Withheld, and the deployment's own identity provider vouches for the
    // account. The app sends its claim only for an account with no decision yet,
    // so this read is the next visit such an account is released on.
    if (grant.state === "withheld") {
      const retry = await retryIdentityWithhold(userId, req.log)
      return { state: retry.state, moved: retry.activated }
    }
    if (grant.state !== "unclaimed") return { state: grant.state, moved: false }
    const origin = firstHeaderValue(req.headers.origin)
    const foreign = isForeignOrigin({
      origin,
      publicUrl: config.PUBLIC_URL,
      host: firstHeaderValue(req.headers.host),
      forwardedHost: firstHeaderValue(req.headers["x-forwarded-host"]),
    })
    // Fresh account on our own page: the keyed claim may still be coming.
    if (!foreign && !fallbackClaimDue(grant.createdAt)) return { state: "unclaimed", moved: false }
    // Welcome offer (when on): the keyless poll claims only once consent is
    // granted — anywhere — and an extension-origin read claims at once and
    // marks the consent as owed (welcomeClaimOptions).
    const outcome = await runSignupGrantClaim(
      {
        userId,
        browserKey: null,
        deviceKey: null,
        ipHash: callerKeyHash(req, { unknownScope: userId }),
        ipScheme: clientAddress(req) ? "client" : null,
        address: clientAddress(req),
      },
      req.log,
      await welcomeClaimOptions(req),
    )
    if (foreign) {
      // The host only — never the raw caller IP, which is what ipHash exists for.
      req.log.info(
        { userId, originHost: originHostOf(origin), state: outcome.state },
        "free grant claimed keyless for a cross-origin client",
      )
    }
    return { state: outcome.state, moved: outcome.granted }
  } catch (err) {
    req.log.warn({ err, userId }, "free grant fallback claim failed")
    return undefined
  }
}

/**
 * The welcome-offer fields for the balance payload — PRESENT only while the
 * offer is on, so a client that sees them knows the popup / banner / block
 * apply. Never throws: a missing column (dev ahead of migration 426) or a
 * read error just leaves the key out, which every client renders as "off".
 * `credits` is the signup grant's amount — the same `TIER_CREDITS.free` the
 * claim grants and the claim route answers with — so the popup can name it.
 * An account already granted with its consent still owed ("Your N credits are
 * active") is told what it WAS given (its ledger record): it may hold a grant
 * from before the figure last changed.
 */
async function welcomeOfferForBalance(userId: string): Promise<UserBalance["welcomeOffer"] | null> {
  try {
    const cfg = await getWelcomeOfferConfig()
    if (!cfg.enabled) return null
    const state = await readWelcomeOfferState(userId)
    if (!state) return null
    const credits = state.consentPending ? await grantedCreditsFigure(userId) : TIER_CREDITS.free
    return { ...state, credits }
  } catch {
    return null
  }
}

/** `browser_unmeasured` when the withhold is for a keyless claim alone; null otherwise or on any failure. */
async function keylessNoticeFor(userId: string): Promise<UserBalance["freeGrantNotice"] | null> {
  try {
    const signal = await readClaimSignal(userId)
    if (!signal || signal.browserKey || signal.deviceKey) return null
    return withheldForKeylessOnly(signal.reasons) ? "browser_unmeasured" : null
  } catch {
    return null
  }
}

/** Loggable host of an Origin header, or `undefined` when it is not a URL. */
function originHostOf(origin: string | undefined): string | undefined {
  if (!origin) return undefined
  try {
    return new URL(origin).host
  } catch {
    return undefined
  }
}

/**
 * Internal-only gate for the credit-mutation routes (/reserve, /commit, /refund).
 * They mutate balances directly with NO job-status check (they trust the worker
 * lifecycle), so only the internal orchestrator (via the shared secret, which sets
 * req.isInternalCall) may call them — a user JWT / API token must NOT, else a user
 * could refund/zero their own reservation mid-job (the worker's later commit then
 * CAS-no-ops) → free generations. Returns true (+ sends 403) when not internal; the
 * handler must `return`.
 */
function requireInternalCall(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!req.isInternalCall) {
    reply.status(403).send({ error: { code: "forbidden", message: "Internal endpoint" } })
    return true
  }
  return false
}

/**
 * The most identifiers one `POST /v1/credits/model-costs` call takes. A client
 * asks for a whole price list in one call (every length, size and sound
 * setting of every video model it offers: about 1,400 ids today), so the bound
 * keeps room for the catalog to grow several times over. Each identifier is
 * one lookup in the table the call reads once, and a full list of typical ids
 * (about 30 characters) is a body of some 150 KB, well inside the 1 MB JSON
 * limit. `@nodaro/sdk`'s `credits.modelCosts` sends up to the same number.
 */
export const MODEL_COSTS_MAX_IDS = 5000

/** How many unpriced identifiers a `model-costs` warning names; the rest are counted. */
const MODEL_COSTS_WARN_NAMED = 20

/** The identifiers a warning names: the first few, and how many more there are. */
function namedForWarning(ids: readonly string[]): string {
  const named = ids.slice(0, MODEL_COSTS_WARN_NAMED).join(", ")
  return ids.length > MODEL_COSTS_WARN_NAMED ? `${named} (and ${ids.length - MODEL_COSTS_WARN_NAMED} more)` : named
}

const modelCostsBody = z.object({
  models: z.array(z.string().min(1)).min(1).max(MODEL_COSTS_MAX_IDS),
})

const reserveBody = z.object({
  jobId: z.string().min(1),
  modelIdentifier: z.string().min(1),
  providerCostUsd: z.number().min(0).optional(),
  displayCostUsd: z.number().min(0).optional(),
})

const commitBody = z.object({
  usageLogId: z.string().min(1),
  actualCredits: z.number().min(0).optional(),
})

const refundBody = z.object({
  usageLogId: z.string().min(1),
})

const estimateWorkflowBody = z.object({
  nodes: z.array(z.object({
    id: z.string().optional(),
    type: z.string().min(1),
    data: z.record(z.string(), z.unknown()).optional(),
    /** Group membership: the preview stop rule follows it. */
    parentId: z.string().nullable().optional(),
  })),
  /** Optional wiring. Some prices depend on what a node is CONNECTED to
   *  (add-captions renders through the pricier lane when a transcript is
   *  wired in). Omitted ⇒ the estimate assumes the pricier lane, so a quote
   *  without edges can only over-state, never under-state. */
  edges: z.array(z.object({
    source: z.string().optional(),
    target: z.string(),
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
    /** The wire's `outputMode`, read by the preview stop rule. */
    data: z.record(z.string(), z.unknown()).nullable().optional(),
  })).optional(),
  /** P14/W8 — lets the billing hook resolve the payer for this estimate
   *  (rung 1 runs the workflow's own run predicate; a viewer of a shared
   *  workflow never reaches the workspace branch, so budget numbers stay
   *  member-only). */
  workflowId: z.string().uuid().optional(),
})

// ============================================================
// Credits Routes
// ============================================================

// The in-memory balance cache lives in ee/billing/balance-cache.ts (a leaf the
// billing code invalidates without loading this route); re-exported for callers.
export { invalidateBalanceCache } from "../billing/balance-cache.js"

export async function creditsRoutes(app: FastifyInstance) {
  registerVideoProEstimate(app)
  registerSeedanceHdEstimate(app)
  registerSeedanceRefEstimate(app)
  registerNodeQuote(app)
  // Registered inside the route function so the path only appears in the
  // OpenAPI doc on editions where the route actually exists (Cloud).
  openApiRegistry.registerPath({
    method: "post", path: "/v1/credits/model-costs",
    description: `Batch credit-cost lookup for model identifiers (max ${MODEL_COSTS_MAX_IDS} per request). Public — prices are not per user.`,
    security: [],
    request: { body: { content: { "application/json": { schema: zOpenApi.object({ models: zOpenApi.array(zOpenApi.string()).max(MODEL_COSTS_MAX_IDS) }) } } } },
    responses: { 200: { description: "Costs by identifier", content: { "application/json": { schema: zOpenApi.object({
      data: zOpenApi.record(zOpenApi.string(), zOpenApi.number()),
      missing: zOpenApi.array(zOpenApi.string()),
      errors: zOpenApi.array(zOpenApi.string()),
      errorCodes: zOpenApi.record(zOpenApi.string(), zOpenApi.object({ code: zOpenApi.literal("llm_model_unpriced"), message: zOpenApi.string() })).optional()
        .describe("Why each identifier in `errors` has no price. Omitted when `errors` is empty."),
      estimates: zOpenApi.array(zOpenApi.string()).optional()
        .describe("The identifiers in `data` whose figure is an estimate (a metered LLM price key, `<feature>:<model>[:direct | :effort-<level>]`) — show it as `≈N`. Omitted when there are none."),
      display: zOpenApi.object({
        unit: zOpenApi.string(),
        decimals: zOpenApi.number().int(),
        data: zOpenApi.record(zOpenApi.string(), zOpenApi.number().nullable()),
      }).optional()
        .describe("On a deployment that shows its own unit instead of credits: the same identifiers' prices in that unit, converted by the server (`null` = unavailable), with the unit's label and decimals. Omitted where no unit is configured."),
    }) } } } },
  })
  /**
   * GET /v1/user/credits
   * Get current user's credit balance and tier info
   */
  app.get("/v1/user/credits", async (req, reply) => {
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // The payer's pool is the operator's, and this route is one of the three
    // doors onto it. BEFORE the cache read: the cache is keyed by userId alone,
    // so the payer's own session warms an entry an app_token would be handed.
    if (refusePayerBalanceToProgrammaticCaller(req, reply)) return reply

    // The display unit (credit-display.ts) is applied on the way OUT, on both
    // paths: the cache holds the raw payload, so a cached read and a fresh one
    // cannot differ and a unit change reaches the next read.
    // A cached answer is served only while its credits match the account's row
    // (balance-cache.ts), so a read right after a charge has the new number. The
    // allowance under a single payer is not on that row: it is read again here.
    try {
      const cached = externalWalletActive() ? null : await getCachedBalance(userId)
      if (cached) {
        const previous = cached as UserBalance
        if (!previous.freeGrantState && !previous.welcomeOffer || await signupGrantsEnabled()) {
          return { data: withBalanceDisplay(await withDeploymentBalance(userId, previous), userId) }
        }
        invalidateBalanceCache(userId)
      }

      let balance = await CreditsService.getBalance(userId)

      // Track A: on a deployment-payer instance the requester's own profile
      // row is not what pays for anything, so the whole free-grant machinery
      // — claim, grace, withhold, activation banner — has nothing to act on.
      // Skipping it is not an optimisation: running it would spend a read and
      // a write per balance poll moving a number no surface shows, and could
      // park an account in 'withheld' over a grant that was never going to
      // matter. Mainline is untouched (`deploymentPayerActive()` is false).
      const dep = deploymentPayerActive()

      // Free-grant fallback. The boot-time claim lives in the app.nodaro.ai
      // browser bundle, so two kinds of caller never send it: a tab running a
      // build from before the gate, and every cross-origin thin client. Once
      // the signup default is zero, such a user sits at zero credits. Every
      // client reads its balance, so this is where an 'unclaimed' account gets
      // its decision made regardless of bundle — after the grace by default,
      // immediately for any other origin (settleFreeGrant).
      // Arrives with no fingerprints; the policy scores what it has.
      // Best-effort end to end: nothing here may break a balance read.
      const grantsEnabled = !dep && await signupGrantsEnabled()
      const grant = !grantsEnabled ? undefined : await settleFreeGrant(userId, req)
      if (grant?.moved) balance = await CreditsService.getBalance(userId)
      const welcomeOffer = !grantsEnabled ? null : await welcomeOfferForBalance(userId)
      // Withheld only because the claim showed no browser and no device: the
      // one hint the client may show ("free credits need a regular browser"),
      // because a reload in one judges the account again. Never a rule name.
      const freeGrantNotice = grant?.state === "withheld" ? await keylessNoticeFor(userId) : null
      // The free-credit video limits the editor locks options by: present only
      // for an account they apply to, by the same three facts the preflight
      // reads: free-tier gates under this request's payer (a member working in
      // a paid workspace is not limited), an effective tier of free, and no
      // real payment on record.
      // The same decision the server's new-node rule reads (free-video-limits-for.ts).
      const videoLimitsApply = await freeVideoLimitsApply(userId, balance.effectiveTier, req.billingContext)
      const videoLimits = videoLimitsApply ? await getFreeVideoLimits() : null
      // "First Remake on us": present only while the account may still take it.
      const offers = dep ? null : await analysisOffers(userId, req.billingContext)
      const firstRemakeOffer = dep ? null : await firstRemakeOfferForBalance(userId, req.billingContext)
      // When the account's first generation completed (null: none yet). Left
      // out when it could not be read: a client tells "unknown" from "none".
      // Not a balance figure, so it travels on every deployment.
      const firstGenerationAt = await readFirstGenerationAt(userId)
      const data: UserBalance = {
        ...balance,
        smartAnalysis: subscribed(balance.effectiveTier ?? balance.tier) || (await viewerForUser(userId)).admin,
        ...(videoLimits?.enabled ? { freeVideoLimits: videoLimits } : {}),
        ...(grant ? { freeGrantState: grant.state } : {}),
        ...(freeGrantNotice ? { freeGrantNotice } : {}),
        ...(welcomeOffer ? { welcomeOffer } : {}),
        ...(offers ? { analysisOffers: offers } : {}),
        ...(firstRemakeOffer && (grantsEnabled || firstRemakeOffer.status !== "needs_claim") ? { firstRemakeOffer } : {}),
        ...(firstGenerationAt !== undefined ? { firstGenerationAt } : {}),
      }

      // The deployment's own figures (an external wallet's amount, or the
      // user's allowance under a single payer): one assembly, shared with MCP
      // `check_balance` (deployment-balance.ts says what each field means).
      const payload = await withDeploymentBalance(userId, data)

      setCachedBalance(userId, payload)
      return { data: withBalanceDisplay(payload, userId) }
    } catch (error) {
      console.error("[credits] Failed to get balance:", error)
      return reply.status(500).send({
        error: { code: "internal_error", message: "Failed to get balance" },
      })
    }
  })

  /**
   * GET /v1/credits/check
   * Check if user has sufficient credits for a specific model
   */
  app.get<{
    Querystring: { model: string }
  }>("/v1/credits/check", async (req, reply) => {
    const userId = req.userId
    const { model } = req.query

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    if (!model) {
      return reply.status(400).send({
        error: { code: "bad_request", message: "model is required" },
      })
    }

    // Same figure, phrased as a sufficiency verdict — the response carries
    // `balance: totalBalance`, so this door leaks exactly what the other two do.
    if (refusePayerBalanceToProgrammaticCaller(req, reply)) return reply

    try {
      const quote = writerQuote(model)
      const result = quote === undefined ? await CreditsService.checkCredits(userId, model)
        : await CreditsService.checkCredits(userId, "llm-structured:premium", undefined, quote)
      const creditCost = await CreditsService.getModelCreditCost(model)

      return {
        data: {
          ...result,
          creditCost,
        },
      }
    } catch (error) {
      if (handlePriceNotConfigured(error, reply, "GET /v1/credits/check")) return
      console.error("[credits] Failed to check credits:", error)
      return reply.status(500).send({
        error: { code: "internal_error", message: "Failed to check credits" },
      })
    }
  })

  /**
   * GET /v1/credits/model-cost
   * Get credit cost for a specific model
   */
  app.get<{
    Querystring: { model: string }
  }>("/v1/credits/model-cost", async (req, reply) => {
    const { model } = req.query

    if (!model) {
      return reply.status(400).send({
        error: { code: "bad_request", message: "model is required" },
      })
    }

    try {
      // A metered LLM price key (`llmPriceKey`) has no fixed price: it is
      // answered with its estimate, flagged, and never cached — the estimate
      // moves with the rate table and the rollback switch. Under the rollback
      // it is not a metered key, and takes today's path (priced nowhere).
      if (isMeteredLlmQuoteId(model)) {
        const quote = meteredLlmQuote(await getChargedPriceTable(), model)
        if (quote) {
          reply.header("Cache-Control", "no-store")
          if (quote.kind === "unpriced") return sendLlmModelUnpriced(reply, quote.error)
          const display = modelCostDisplay(quote.credits)
          return reply.send({ data: { model, creditCost: quote.credits, estimate: true, ...(display ? { display } : {}) } })
        }
      }
      // A route can refuse an otherwise priced identifier. Match the batch
      // lookup and avoid caching a supplier choice across policy changes.
      // A whole run of a routed rate (`<rate>:<N>u`, or an extend run named by its seconds) is priced
      // from the same row its plain id answers with, so it takes the same path.
      const table = isRoutedListingId(model) ? await getChargedPriceTable() : undefined
      const routed = table?.routes?.(model)
      const listed = routed && table ? chargedCredits(table, model) : undefined
      if (routed && listed === undefined) {
        throw new RouteCannotTakeRequestError(model, table?.routeRefusal?.(model) ?? "other", "not-listed")
      }
      const creditCost = listed ?? await CreditsService.getModelCreditCost(model)
      reply.header("Cache-Control", table ? "no-store" : "public, max-age=3600, stale-while-revalidate=86400")
      const display = modelCostDisplay(creditCost)
      return reply.send({ data: { model, creditCost, ...(display ? { display } : {}) } })
    } catch (error) {
      if (handlePriceNotConfigured(error, reply, "GET /v1/credits/model-cost")) return
      console.error("[credits] Failed to get model cost:", error)
      return reply.status(500).send({
        error: { code: "internal_error", message: "Failed to get model cost" },
      })
    }
  })

  /**
   * POST /v1/credits/model-costs
   * Batch lookup for editor cost previews: the price each identifier is
   * charged, plus the identifiers that have no price at all.
   *
   * Priced from ONE read of the price table (`getChargedPriceTable`, the batch
   * twin of the Run button's lookup), not one database query per identifier:
   * the model pickers ask for every variant of every variable-priced model at
   * once, and a client may ask for its whole price list (up to
   * `MODEL_COSTS_MAX_IDS`) in one call. An unpriced identifier lands in `missing` and never fails the batch —
   * the hard-fail policy still triggers when the user actually runs the node.
   * A failed table read prices from STATIC_CREDIT_COSTS rather than failing
   * identifiers. A metered LLM price key is answered with its estimate and
   * listed in `estimates`; one whose model has no rate lands in `errors`, its
   * code in `errorCodes`.
   */
  app.post("/v1/credits/model-costs", async (req, reply) => {
    const parsed = modelCostsBody.safeParse(req.body ?? {})
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    const { models } = parsed.data

    try {
      const prices = await getChargedPriceTable()
      const costs: Record<string, number> = {}
      const missing: string[] = []
      // A metered LLM price key is priced at its estimate and listed in
      // `estimates`; a model with no rate on its lane is reported in `errors`
      // (with its code in `errorCodes`), never priced 0. Both fields are
      // additive: a batch with no metered key answers exactly as before, and
      // under the rollback a metered key lands in `missing` (D7).
      const estimates: string[] = []
      const errors: string[] = []
      const errorCodes: Record<string, { code: "llm_model_unpriced"; message: string }> = {}
      for (const model of models) {
        const quote = meteredLlmQuote(prices, model)
        // A repeated id is listed once (`data` / `errorCodes` are keyed by it).
        if (quote?.kind === "estimate") {
          if (!Object.hasOwn(costs, model)) estimates.push(model)
          costs[model] = quote.credits
          continue
        }
        if (quote?.kind === "unpriced") {
          if (!Object.hasOwn(errorCodes, model)) errors.push(model)
          errorCodes[model] = { code: quote.error.code, message: llmModelUnpricedMessage(quote.error) }
          continue
        }
        const cost = chargedCredits(prices, model)
        if (cost === undefined) missing.push(model)
        else costs[model] = cost
      }
      // A whole price list can name many ids: the warning names the first few and counts the rest.
      if (missing.length > 0) {
        console.warn(
          `[credits] model-costs: ${missing.length} unpriced identifier(s): ${namedForWarning(missing)}`,
        )
      }
      if (errors.length > 0) {
        console.warn(`[credits] model-costs: ${errors.length} LLM model(s) with no rate: ${namedForWarning(errors)}`)
      }
      // The same figures in the deployment's display unit; absent without one.
      const display = modelCostsDisplay(costs)
      return {
        data: costs,
        missing,
        errors,
        ...(errors.length > 0 ? { errorCodes } : {}),
        ...(estimates.length > 0 ? { estimates } : {}),
        ...(display ? { display } : {}),
      }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to get model costs")
    }
  })

  /**
   * POST /v1/credits/reserve
   * Reserve credits for a job (internal use)
   */
  app.post("/v1/credits/reserve", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    if (requireInternalCall(req, reply)) return

    const parsed = reserveBody.safeParse(req.body ?? {})
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    const { jobId, modelIdentifier, providerCostUsd = 0, displayCostUsd = 0 } = parsed.data
    // A model served only by a route runs only where its route admission placed
    // the run, which this hold never asks: refused before anything is held.
    if (replyIfRouteRefused(reply, routeOnlyHoldRefusal({ priceId: modelIdentifier, jobType: undefined, input: undefined, unseen: "unadmitted" }), "credits-reserve")) return reply

    try {
      // P14/W4f: the caller forwards the validated workspace header — the
      // billing hook resolved it into req.billingContext (rung 2, internal
      // lane) — and NO body field exists on purpose: a body would be a
      // second, weaker door beside the header-validated one.
      const result = await CreditsService.reserveCredits(
        userId,
        jobId,
        modelIdentifier,
        providerCostUsd,
        displayCostUsd,
        { billingContext: req.billingContext }
      )
      invalidateBalanceCache(userId)
      return { data: result }
    } catch (error) {
      console.error("[credits] Failed to reserve credits:", error)
      // P14/W3: workspace refusals answer their stable code; everything else
      // keeps the legacy shape with a FIXED message (the raw text carried
      // interpolated ids/amounts and belongs in the log line above).
      const mapped = mapReserveError(error)
      if (mapped) {
        return sendReserveRefusal(reply, mapped)
      }
      return reply.status(400).send({
        error: { code: "insufficient_credits", message: "Failed to reserve credits" },
      })
    }
  })

  /**
   * POST /v1/credits/commit
   * Commit reserved credits after job success (internal use)
   */
  app.post("/v1/credits/commit", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    if (requireInternalCall(req, reply)) return

    const parsed = commitBody.safeParse(req.body ?? {})
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    const { usageLogId, actualCredits } = parsed.data

    // Verify the usage log belongs to the requesting user
    const { data: log } = await supabase
      .from("usage_logs") // tenant-scope-ignore: ownership verified post-fetch (403 below)
      .select("user_id, action, job_id")
      .eq("id", usageLogId)
      .single()

    if (!log || log.user_id !== userId) {
      return reply.status(403).send({
        error: { code: "forbidden", message: "Usage log does not belong to you" },
      })
    }
    // A routed video job is settled only by the one routed settlement, from its route ledger.
    const owner = log as { action?: string | null; job_id?: string | null }
    if (routedSettleCandidate(owner.action) && owner.job_id && (await jobCarriesRouteDecision(owner.job_id))) {
      return reply.status(409).send({
        error: { code: "settled_by_route", message: "This hold is settled by its video run." },
      })
    }

    try {
      await CreditsService.commitCredits(usageLogId, actualCredits)
      return { success: true }
    } catch (error) {
      console.error("[credits] Failed to commit credits:", error)
      return reply.status(500).send({
        error: { code: "internal_error", message: "Failed to commit credits" },
      })
    }
  })

  /**
   * POST /v1/credits/refund
   * Refund reserved credits after job failure (internal use)
   */
  app.post("/v1/credits/refund", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    if (requireInternalCall(req, reply)) return

    const parsed = refundBody.safeParse(req.body ?? {})
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    const { usageLogId } = parsed.data

    // Verify the usage log belongs to the requesting user
    const { data: log } = await supabase
      .from("usage_logs") // tenant-scope-ignore: ownership verified post-fetch (403 below)
      .select("user_id")
      .eq("id", usageLogId)
      .single()

    if (!log || log.user_id !== userId) {
      return reply.status(403).send({
        error: { code: "forbidden", message: "Usage log does not belong to you" },
      })
    }

    try {
      await CreditsService.refundCredits(usageLogId)
      return { success: true }
    } catch (error) {
      console.error("[credits] Failed to refund credits:", error)
      return reply.status(500).send({
        error: { code: "internal_error", message: "Failed to refund credits" },
      })
    }
  })

  /**
   * POST /v1/credits/estimate-workflow
   * Estimate total credits for a workflow
   */
  app.post("/v1/credits/estimate-workflow", async (req, reply) => {
    const parsed = estimateWorkflowBody.safeParse(req.body ?? {})
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    const { nodes, edges } = parsed.data

    try {
      // A use-case node is priced on what the caller's run reads: several recordings only while Speaker Map
      // is theirs, an `auto` framing source as the even split while Speaker Frames is not. A finalize of a
      // Seedance draft the caller already has is priced exactly, as its gate prices it for them.
      const viewer = await usecaseViewerEstimateFor(nodes, req.userId)
      const detailed = await estimateWorkflowCreditsDetailed(nodes, edges, { ...viewer, ...existingDraftsFor(req.userId) })
      const totalCredits = detailed.credits
      // A metered LLM line makes the total an ESTIMATE (spec §8.5: the
      // metered estimates plus the fixed prices, shown `≈`). Present only
      // then — a fixed-only answer, and every answer under the rollback, is
      // byte-identical to before.
      const estimate = detailed.estimate ? { estimate: true as const } : {}
      // P14/W8: the payer-aware half. The billing hook already resolved this
      // request's payer (rung 1 via the body's workflowId — which required
      // the run predicate — or rung 2 via the validated workspace header),
      // so the answer is read, never re-derived. Personal answers are
      // byte-identical to pre-P14 plus the explicit payer field.
      const ctx = req.billingContext
      if (ctx?.payer !== "workspace") {
        return { data: { totalCredits, ...estimate, nodeCount: nodes.length, payer: "user" } }
      }
      // Budget preview through the plugin's ONE headroom formula, reached
      // through the SAME gated seam accessor as every resolve (flag +
      // member probe); an older plugin (no member) degrades to "workspace
      // pays — no preview". A FAILURE degrades the same way but is logged —
      // a permanently broken formula must not be indistinguishable from an
      // older plugin.
      const billing = billingService()
      const preview = billing?.headroom
        ? await billing.headroom(ctx.workspaceId, ctx.userId).catch((err: Error) => {
            console.error("[credits] headroom preview failed for workspace " + ctx.workspaceId + ":", err.message)
            return null
          })
        : null
      return {
        data: {
          totalCredits,
          ...estimate,
          nodeCount: nodes.length,
          payer: "workspace",
          workspaceId: ctx.workspaceId,
          memberCap: ctx.memberCap,
          headroomCredits: preview?.headroomCredits ?? null,
          ...(preview?.workspaceLabel ? { workspaceLabel: preview.workspaceLabel } : {}),
        },
      }
    } catch (error) {
      // A metered LLM model with no price (R49), or a video node whose model's selected route cannot take its
      // request: the run would be refused, so is its estimate, saying why (lib/estimate-refusal.ts).
      if (await replyIfEstimateRefused(reply, error, "POST /v1/credits/estimate-workflow")) return reply
      console.error("[credits] Failed to estimate workflow:", error)
      return reply.status(500).send({
        error: { code: "internal_error", message: "Failed to estimate workflow" },
      })
    }
  })
}

/** Whether a job carries a routing decision (a read failure counts as yes: never settled on a guess). */
async function jobCarriesRouteDecision(jobId: string): Promise<boolean> {
  // No routing policy ever saved here: nothing is routed, and nothing is read.
  try {
    const settings = await getAppSettings()
    if (!settingsReadFailed(settings) && !settings.video_route_policy) return false
  } catch {
    // Unknown: the job itself decides.
  }
  // trash-read: settling a hold reads its job whatever became of it.
  const { data, error } = await supabase.from("jobs").select(`input_data->${VIDEO_ROUTE_STAMP_KEY}, run:metadata->videoRouteRun`).eq("id", jobId).maybeSingle() // tenant-scope-ignore: the usage log's own job, its owner verified on the log above
  if (error) return true
  const raw = (data as Record<string, unknown> | null)?.[VIDEO_ROUTE_STAMP_KEY]
  // A decision at the platform's own price is settled as an ordinary job.
  return stampSettlesOnRoute(raw, jobId) || (data as Record<string, unknown> | null)?.run != null
}
