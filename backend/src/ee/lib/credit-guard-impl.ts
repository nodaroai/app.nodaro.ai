// Heavy implementation of creditGuard + reserveCreditsForJob.
// Loaded dynamically by ../../middleware/credit-guard.ts only when hasCredits()
// is true. This keeps community/business builds free of any credit-system code
// at runtime.

import { checkPromptGrant, promptCharge, promptGrant } from "./analysis-offers.js"
import { admitRoutedVideo } from "../billing/video-route-admission.js"
import { admitPlatformRoute, platformRouteMayAsk } from "../billing/video-route-platform.js"
import { admitPlatformImageRoute, admitRoutedImage, imageRouteAdmissionMayAsk, platformImageRouteMayAsk } from "../billing/image-route-admission.js"
import { isRoutablePriceId } from "../../lib/video-route-policy.js"
import type { FastifyRequest, FastifyReply } from "fastify"
import { CreditsService, PriceNotConfiguredError, getModelCreditCostFromDB, checkRunSetCredits, DEPLOYMENT_OUT_OF_CREDITS, type ReserveResult, type CreditProfile, type StorageProfile } from "../billing/credits.js"
import { supabase } from "../../lib/supabase.js"
import { warmAdminCache } from "../../lib/admin-check.js"
import { getAppSettings } from "../../lib/app-settings.js"
import type { CreditReservation, StorageSnapshot, CreditGuardOpts, PayerAffordability } from "../../middleware/credit-guard.js"
import { resolveEffectiveTier } from "@nodaro/shared/credits"
import { isWebFreeModeCandidate, sendSubscriptionRequired, SUBSCRIPTION_REQUIRED_BODY } from "./payg-surface-guard.js"
import { freeVideoRequestOf, readsVideoBody } from "../billing/free-video-limits.js"
import { videoRemakeStepOf } from "./video-remake-child.js"
import { applyServiceMarkup } from "../billing/service-margin.js"
import { payerProfileId } from "../billing/org-entitlements.js"
import { refundReservedCreditsForJob } from "../../lib/credits-job-lifecycle.js"
import { ReserveRpcError, mapReserveError, reserveRefusalEnvelope, reserveRefusalFor } from "../../lib/reserve-errors.js"
import { sendReserveRefusal } from "../../lib/sent-reserve-refusal.js"
import { holdShortfallMessage } from "../../lib/stated-credit-messages.js"
import { billingService, type BillingContext } from "../../lib/billing-context.js"
import { allowanceEnforcementActive, deploymentBillingContext, deploymentPayerActive } from "../../lib/deployment-payer.js"
import { allowanceFor } from "../billing/deployment-allowance-service.js"
import { getWelcomeOfferConfig } from "./welcome-offer-config.js"
import { consentBlockExempt, sendConsentRequired } from "./welcome-consent-gate.js"
import { LlmUnpricedModelError } from "../billing/llm-metered.js"
import { abandonFirstRemakeCover, firstRemakeAdmit, firstRemakeCoverAvailable, pendingFirstRemakeCover, takeFirstRemakeOffer } from "./first-remake-offer.js"
import { createsChildJob, jobSubmissionParentJobId, trustedPluginParentJobId } from "../../lib/job-submission-context.js"
import { sendLlmModelUnpriced } from "../billing/llm-unpriced-reply.js"
import { replyIfRouteRefused, RouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"
import { routeOnlyHoldRefusal, routeOnlyModelOfPriceId } from "../../lib/route-only-gate.js"
import { EDITOR_RUN_UNVERIFIABLE_BODY, editorAgentRunAtHold, runPartRefusedBody } from "../../lib/editor-agent-run.js"
import { runPartsOfRoute } from "./editor-agent/run-parts.js"
import { editorAgentFeatureOn } from "../../lib/config.js"
import { AGENT_RUN_MARK_FAILED_BODY, AgentRunMarkError } from "../billing/agent-run-cap.js"
import { requestJobSource } from "../../lib/stamped-job-source.js"

/** 403 body code when an extension-granted account has not consented yet. */
export { CONSENT_REQUIRED_CODE } from "./consent-required.js"

/** The one profile read the guard makes; the welcome-offer column is appended
 *  only while the offer is on (it exists only from migration 426). */
const GUARD_PROFILE_COLUMNS =
  "role, tier, subscription_tier, lifetime_topup_credits, subscription_credits, topup_credits, daily_spent_credits, last_daily_reset, storage_used_bytes, storage_limit_bytes"

interface GuardProfileRow extends CreditProfile, StorageProfile {
  role?: string | null
  welcome_consent_pending?: boolean | null
}

/**
 * The detail a job's row was stamped with, so the run's app an editor agent
 * run's binding names is put after what the row itself records (a child on the
 * insert funnel records its parent's; a row of the plugin toolkit's own lane,
 * the request's). The request's own where the row cannot be read.
 */
async function stampedSourceDetail(jobId: string, req: FastifyRequest): Promise<string | null> {
  try {
    const { data, error } = await supabase.from("jobs").select("source_detail").eq("id", jobId).maybeSingle()
    if (!error && data) {
      const detail = (data as { source_detail?: unknown }).source_detail
      return typeof detail === "string" && detail !== "" ? detail : null
    }
  } catch {
    // The request's own, below.
  }
  return requestJobSource(req).sourceDetail
}

// Per-instance monthly spend rollup for the community-connect cap. Reads the
// jobs ledger (source_detail carries the appId — stamped by insertJob) with a
// 60s in-process cache so the guard adds at most one extra query per minute
// per instance. Failure is fail-open: the cap is containment, not billing.
// Top-level jobs only: a child job (a step a run starts from its worker,
// `parent_job_id` set) records its parent's surface (lib/stamped-job-source.ts),
// so an app's run's steps read `app` too, and the cap counts what it counted
// before they did — the jobs the app itself asked for (no child ever recorded
// `app` before then).
const instanceSpendCache = new Map<string, { value: number; expires: number }>()

async function monthlyInstanceSpend(userId: string, appId: string): Promise<number> {
  const key = `${userId}:${appId}`
  const hit = instanceSpendCache.get(key)
  if (hit && hit.expires > Date.now()) return hit.value
  const monthStart = new Date()
  monthStart.setUTCDate(1)
  monthStart.setUTCHours(0, 0, 0, 0)
  try {
    const { data } = await supabase
      .from("jobs")
      .select("credits")
      .eq("user_id", userId)
      .eq("source", "app")
      .eq("source_detail", appId)
      .is("parent_job_id", null)
      .gte("created_at", monthStart.toISOString())
    const total = (data ?? []).reduce((sum, row) => sum + ((row as { credits: number | null }).credits ?? 0), 0)
    instanceSpendCache.set(key, { value: total, expires: Date.now() + 60_000 })
    return total
  } catch {
    return 0
  }
}

// 503 is right: the route exists and the request is valid, but the system
// cannot serve it because pricing is unconfigured. Not 400 (client is fine);
// not 500 (system is functioning, just missing a config row).
export const PRICE_NOT_CONFIGURED_CODE = "price_not_configured"

export function handlePriceNotConfigured(
  err: unknown,
  reply: FastifyReply,
  routeName: string,
): boolean {
  // A price missing because the model's selected route cannot take this
  // request is no configuration gap: it is refused with its own code and a
  // sentence that says why (lib/video-route-refusal.ts), on every surface that
  // answers through here.
  if (replyIfRouteRefused(reply, err, routeName)) return true
  if (!(err instanceof PriceNotConfiguredError)) return false
  console.error(
    `[credit-guard] ${routeName}: missing price for "${err.modelIdentifier}"`,
  )
  reply.status(503).send({
    error: {
      code: PRICE_NOT_CONFIGURED_CODE,
      message:
        `Pricing is not configured for "${err.modelIdentifier}". ` +
        `The operator must add a model_pricing row or STATIC_CREDIT_COSTS entry.`,
      identifier: err.modelIdentifier,
    },
  })
  return true
}

/**
 * What a batch of jobs is charged: the sum of each job's own price, each
 * through `getModelCreditCostFromDB` — the lookup `reserveCredits` prices a
 * job from when no override is set — so the pre-flight is the exact sum of
 * the reservations that follow. One lookup per distinct identifier.
 */
async function chargedBatchTotal(identifiers: readonly string[]): Promise<number> {
  const priced = new Map<string, number>()
  let total = 0
  for (const id of identifiers) {
    let credits = priced.get(id)
    if (credits === undefined) {
      credits = (await getModelCreditCostFromDB(id)).creditCost
      priced.set(id, credits)
    }
    total += credits
  }
  return total
}

/**
 * The post-markup credits a route's `computeCredits` prices this request at,
 * or undefined when the route has none (its reservation then prices the
 * identifier from model_pricing). Marked up ONCE, here, so the check, the
 * reservation and a quote all read the same final number. A route's
 * `capCredits` (a plugin child LLM call's hold cap, `lib/llm-hold-cap.ts`)
 * holds that number to its cap; a request with no computed price is not capped.
 */
export async function routeCreditOverride(
  req: FastifyRequest,
  modelIdentifier: string,
  opts: CreditGuardOpts | undefined,
): Promise<number | undefined> {
  const priced = await computedRouteCredits(req, modelIdentifier, opts)
  if (priced === undefined) return undefined
  const cap = opts?.capCredits?.(req)
  return cap !== undefined && Number.isSafeInteger(cap) && cap > 0 ? Math.min(priced, cap) : priced
}

/** `routeCreditOverride` before its cap: the route's charged figure, else its base figure marked up. */
async function computedRouteCredits(
  req: FastifyRequest,
  modelIdentifier: string,
  opts: CreditGuardOpts | undefined,
): Promise<number | undefined> {
  const charged = await opts?.computeChargedCredits?.(req.body, req)
  if (charged !== undefined) {
    if (!Number.isFinite(charged) || charged < 0) throw new PriceNotConfiguredError(modelIdentifier)
    return charged
  }
  if (!opts?.computeCredits) return undefined
  const baseCredits = await opts.computeCredits(req.body, req)
  if (baseCredits === undefined) return undefined
  return applyServiceMarkup(baseCredits, await getAppSettings(), modelIdentifier)
}

/**
 * What a run of this request RESERVES when it starts — the number
 * `POST /v1/quote` answers. The same two sources the guard and
 * `CreditsService.reserveCredits` use: the route's computed override, else the
 * identifier's charged model_pricing row (`getModelCreditCostFromDB`, the lookup
 * `reserveCredits` falls back to). A batch is the sum of its jobs'.
 */
export async function reservedCreditsFor(
  req: FastifyRequest,
  modelIdentifier: string,
  opts: CreditGuardOpts | undefined,
): Promise<number> {
  const batchIds = opts?.batchIdentifiers?.(req)
  if (batchIds) return chargedBatchTotal(batchIds)
  return (await routeCreditOverride(req, modelIdentifier, opts))
    ?? (await getModelCreditCostFromDB(modelIdentifier)).creditCost
}

/** BASE credits marked up at `modelIdentifier`, the way a reservation is. */
export async function markedUpCredits(baseCredits: number, modelIdentifier: string): Promise<number> {
  return applyServiceMarkup(baseCredits, await getAppSettings(), modelIdentifier)
}

/** A refusal as the guard sends it: the status and the body, verbatim. */
export interface CreditRefusal {
  statusCode: number
  body: unknown
}

/** The credit check's code for a model whose pricing row an admin switched off. */
export const MODEL_DISABLED_CODE = "model_disabled" as const

/**
 * The guard's answer for a model an admin switched off (`model_pricing.is_enabled`):
 * a 403 with its own code. Both emit sites of the credit guard's refusal
 * (`insufficientCreditsRefusal`, which the preHandler and the run-set check
 * use, and `holdCovered`, the metered hold) answer through this one builder.
 * The LLM side hold (`llm-side-hold-impl.ts`, a plugin-contract shape) and
 * the pipeline lanes still answer their own `insufficient_credits` for a
 * switched-off model — a follow-up, since each means widening a contract.
 */
export function modelDisabledRefusal(message: string | undefined): CreditRefusal {
  return {
    statusCode: 403,
    body: { error: { code: MODEL_DISABLED_CODE, message: message ?? "This model is currently disabled" } },
  }
}

/**
 * What the guard answers when the payer's pools cannot cover a run — ONE
 * builder for the guard (Step 2) and `checkPayerCanAffordImpl`, so the two
 * can never answer the same shortfall in two dialects.
 *
 * - A payg account on a consumer surface (web-free mode): the subscription
 *   ask (403) — the topup pool is developer-surface money.
 * - A deployment payer: the wallet that came up short is the OPERATOR's, not
 *   this requester's. Echoing `balance` would hand every user the operator's
 *   pool size — the same figure the consumption-only /usage page exists to
 *   keep private, and this response reaches anyone who can press Generate.
 *   And the requester cannot resolve this at all: they hold no wallet, and a
 *   prepaid instance withholds self-serve purchase, so the stock
 *   "insufficient credits" copy sends them to a dead end. Name the real
 *   condition and the real fixer instead.
 * - A model an admin switched off (`model_pricing.is_enabled`): 403
 *   `model_disabled` with the check's own sentence. Not a 402: nothing to buy
 *   lifts it, and a 402 is read as "out of credits" by every client (the
 *   SDK's InsufficientCreditsError, the MCP's fixed sentence, the editor's
 *   buy-credits dialog) — which is what an admin saw after switching a model
 *   off (2026-10-29).
 * - Otherwise the plain 402 with what the run needs and what the payer has.
 */
export function insufficientCreditsRefusal(
  check: { error?: string; required?: number; balance?: number; subscriptionRequired?: boolean; code?: "free_video_limit" | "model_disabled" },
  deploymentPayer: boolean,
): CreditRefusal {
  if (check.code === MODEL_DISABLED_CODE) return modelDisabledRefusal(check.error)
  if (check.subscriptionRequired) return { statusCode: 403, body: SUBSCRIPTION_REQUIRED_BODY }
  if (deploymentPayer) {
    return {
      statusCode: 402,
      body: {
        error: { code: "insufficient_credits", message: DEPLOYMENT_OUT_OF_CREDITS },
        required: check.required,
      },
    }
  }
  return {
    statusCode: 402,
    body: {
      error: { code: "insufficient_credits", message: check.error ?? "Insufficient credits" },
      required: check.required,
      balance: check.balance,
    },
  }
}

/**
 * Track A — the per-user allowance pre-flight under a deployment payer, or
 * null when the allowance covers `required` (or the user has none).
 *
 * NON-AUTHORITATIVE, on purpose (D8). This is a read-then-reserve: two
 * parallel Generates can both read "enough" and both reserve. The authority
 * is the block inside `reserve_credits`, holding `FOR UPDATE` on the
 * allowance row in the same transaction that debits the payer; the overshoot
 * a race here can produce is bounded by that, never by this. What this buys
 * is a truthful 402 for the ordinary case, before a job row is created and
 * refunded.
 *
 * The figures are RAW credits and are the requester's OWN (D10): the payer's
 * pool never appears here, in any key, for the same reason
 * `insufficientCreditsRefusal` withholds `balance` from a deployment payer.
 *
 * The D7 no-row rule (a user who has never generated has no row and must
 * answer the DEFAULT, never 0) lives in `allowanceFor`. Reading the table
 * here instead would put a second copy of that rule in the one place where
 * getting it wrong refuses every user's first ever Generate.
 */
async function allowanceRefusal(userId: string, required: number): Promise<CreditRefusal | null> {
  const allowance = await allowanceFor(userId)
  if (!allowance || required <= allowance.remaining) return null
  return {
    statusCode: 402,
    body: {
      error: {
        // Same code and same fixed message the reserve RPC's own refusal maps
        // to (reserve-errors.ts, USER_ALLOWANCE_EXCEEDED): one refusal seen
        // from two places must not read as two.
        code: "user_allowance_exceeded",
        message: "Your allowance cannot cover this run",
      },
      required,
      remaining: allowance.remaining,
    },
  }
}

export function creditGuardImpl(
  modelResolver: (req: FastifyRequest) => string,
  opts?: CreditGuardOpts,
) {
  return async function creditGuardHandler(
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const userId = req.userId
    if (!userId) return

    const modelIdentifier = modelResolver(req)

    // FFmpeg operations are free — skip all credit/storage checks
    if (modelIdentifier === "ffmpeg") return

    const routeName = req.url.split("?")[0] ?? "unknown"

    // Resolve the dynamic credit override, if any. Apply admin markup once
    // here so both checkCreditsWithProfile and reserveCredits receive a
    // final post-markup number.
    let computedCreditOverride: number | undefined
    // A batch (several jobs in one request): the check prices the WHOLE batch,
    // already marked up per job, so it is not marked up again here. It is a
    // pre-flight figure only — never left on the reservation (see below).
    // An EMPTY list is still a batch: one whose jobs all exist and are paid for
    // (a keyed repeat that only re-queues them) — checked at 0, never priced as
    // one image.
    const batchIds = opts?.batchIdentifiers?.(req)
    if (batchIds) {
      try {
        computedCreditOverride = await chargedBatchTotal(batchIds)
      } catch (err) {
        if (handlePriceNotConfigured(err, reply, routeName)) return
        throw err
      }
    } else if (opts?.computeCredits || opts?.computeChargedCredits) {
      try {
        computedCreditOverride = await routeCreditOverride(req, modelIdentifier, opts)
      } catch (err) {
        // Hard-fail policy: a missing-price error during computeCredits must
        // reject the request, not silently proceed without a credit check.
        if (handlePriceNotConfigured(err, reply, routeName)) return
        // A metered LLM model with no price on its lane: refused before any
        // job row or reservation (`llmPrecheckBaseCredits`).
        if (err instanceof LlmUnpricedModelError) {
          sendLlmModelUnpriced(reply, err)
          return
        }
        throw err
      }
    }

    // Deployment payer (item 9): the account whose pools gate this
    // request is the PAYER's, so the profile below is fetched for it — the
    // requester's balance is a frozen signup grant nothing ever debits, and
    // evaluating it would 402 the whole instance the day those grants run
    // out. This applies on check-only routes too, deliberately: unlike the
    // workspace exclusion (whose budget a check-only route never debits — a
    // free proxy), the payer's pool IS what the reserving twin will debit,
    // so the wealth check against it is the honest answer.
    const dep = req.billingContext?.payer === "deployment" ? req.billingContext : undefined

    // Welcome offer: while it is on, the profile read also carries the
    // consent-pending mark (one column on the same query — the column exists
    // only from migration 426, so it is asked for only behind the flag).
    const welcomeOffer = dep ? { enabled: false } : await getWelcomeOfferConfig()

    // Fetch profile ONCE with all columns needed by both storage + credit checks
    const { data: profile, error: profileError } = (await supabase
      .from("profiles")
      .select(GUARD_PROFILE_COLUMNS + (welcomeOffer.enabled ? ", welcome_consent_pending" : ""))
      .eq("id", payerProfileId(userId, req.billingContext))
      .single()) as unknown as { data: GuardProfileRow | null; error: unknown }

    if (profileError || !profile) {
      reply.status(500).send({
        error: { code: "credit_check_failed", message: "User profile not found" },
      })
      return
    }

    // Step -1: the consent an extension-granted account still owes. The RULE
    // is in CreditsService.reserveCredits (every spend funnels there); this is
    // the same refusal answered early, as a 403 the browser turns into the
    // consent ask. The extension itself keeps working — its sub-requests
    // forward the browser-set extension Origin (welcome-consent-gate.ts);
    // every other surface, the orchestrator's internal hops included, is
    // blocked until the user says yes somewhere. Check-only routes (cost
    // estimates that fire on render) are let through: they reserve nothing,
    // and refusing them would pop the consent ask on every hover.
    if (welcomeOffer.enabled && !opts?.checkOnly && profile.welcome_consent_pending === true && !consentBlockExempt(req)) {
      sendConsentRequired(reply)
      return
    }

    // The role in hand is the PAYER's under a deployment payer — warming the
    // requester's admin cache with it would be a privilege confusion.
    if (!dep) warmAdminCache(userId, profile.role ?? undefined)

    // Step 0: spend-surface mode (D1 v2, pool-aware) — on a consumer surface
    // a payg account spends its FREE pool only, under free-tier semantics.
    // The flag is a surface predicate; payg-ness resolves inside the credit
    // check / reservation / RPC, so free users and subscribers see no change.
    // OR-preserve: internal orchestrator calls arrive with the flag already
    // stamped by auth (X-Web-Free-Mode) — the surface predicate must not
    // erase it (internal calls have no Origin and would derive false).
    req.webFreeMode = req.webFreeMode === true || isWebFreeModeCandidate(req)
    const communityInstance = req.appAuthorization?.appKind === "community_instance"

    // Step 0b: per-instance monthly spend cap (Phase 4a containment trio).
    // Rollup is read-then-check — a small overshoot race is acceptable for
    // MVP (documented in the PR); the cap is a soft budget, not a ledger.
    if (communityInstance && req.appAuthorization?.monthlySpendCapCredits != null) {
      const spent = await monthlyInstanceSpend(userId, req.appAuthorization.appId)
      if (spent >= req.appAuthorization.monthlySpendCapCredits) {
        reply.status(402).send({
          error: {
            code: "instance_cap_reached",
            message: `This instance reached its monthly spend cap (${req.appAuthorization.monthlySpendCapCredits} credits). Raise or remove the cap from Connected Instances.`,
          },
        })
        return
      }
    }

    // Step 1: storage limit — SKIPPED under a deployment payer: media lives
    // in the deployment's own bucket (their space, their business), and the
    // profile in hand carries the PAYER's storage columns, which would gate
    // every requester on one account's counter. Also skipped on a route that
    // stores no media (`skipStorageCheck`): text records are not media.
    if (dep || opts?.skipStorageCheck) {
      // fallthrough to the credit check with no storage snapshot
    } else try {
      const storageCheck = CreditsService.checkStorageLimitWithProfile(profile as StorageProfile)
      // Effective tier for the 413 payload + storage snapshot — payg users
      // must see their real entitlement tier in storage errors, not "free".
      const tier = resolveEffectiveTier({
        tier: (profile as CreditProfile).tier ?? null,
        subscription_tier: (profile as CreditProfile).subscription_tier ?? null,
        lifetime_topup_credits: (profile as CreditProfile).lifetime_topup_credits,
      })

      if (!storageCheck.allowed) {
        reply.status(413).send({
          error: {
            code: "storage_limit_exceeded",
            message: storageCheck.error ?? "Storage limit exceeded",
            usedBytes: storageCheck.usedBytes,
            quotaBytes: storageCheck.limitBytes,
            remainingBytes: Math.max(0, storageCheck.limitBytes - storageCheck.usedBytes),
            tier,
          },
        })
        return
      }

      const storageSnapshot: StorageSnapshot = {
        usedBytes: storageCheck.usedBytes,
        limitBytes: storageCheck.limitBytes,
        tier,
      }
      req.storageSnapshot = storageSnapshot
    } catch (err) {
      console.error(`[credit-guard] ${routeName} storage check failed:`, err)
      // Non-fatal: allow the request to proceed if storage check fails
    }

    // Step 2: credit check
    try {
      // A Video Remake job's own video step runs on every account: the
      // free-credit video limits are not asked of it (video-remake-child.ts).
      const videoRemakeStep = await videoRemakeStepOf(req)
      const freeVideoLimitsLifted = videoRemakeStep !== null
      // "First Remake on us": a Video Remake run admitted for the offer's cover
      // (first-remake-offer.ts) has its fee checked against the balance the
      // cover will make it — the cover lands with the job, at its reservation.
      const pendingCover = pendingFirstRemakeCover(req)
      // ...and a step of the covered run (its trusted parent is the run) may
      // draw on what is left of the cover, held apart from the pools (684).
      const runCover = videoRemakeStep !== null ? await firstRemakeCoverAvailable(userId, trustedPluginParentJobId(req), req.billingContext) : 0
      const checkedProfile: CreditProfile = pendingCover
        ? { ...(profile as CreditProfile), subscription_credits: ((profile as CreditProfile).subscription_credits ?? 0) + pendingCover.cover }
        : (profile as CreditProfile)
      let preflightCredits = computedCreditOverride
      if (!batchIds && !opts?.checkOnly && isRoutablePriceId(modelIdentifier)) {
        const { videoPreflightQuote } = await import("../billing/video-route-preflight.js")
        const routed = await videoPreflightQuote(req, modelIdentifier, routeName, opts?.routedVideoInput)
        if (routed) preflightCredits = routed.price + (routed.withAddons ? await routedAddonCredits(req, modelIdentifier) : 0)
      }
      const freePrompt = !opts?.checkOnly && !batchIds && await checkPromptGrant(req, routeName, userId)
      const charge = promptCharge(req, routeName)
      if (charge === null) {
        reply.status(409).send({ error: { code: "prompt_quote_changed", message: "Refresh Video Analysis to see the current prompt price." } })
        return
      }
      if (charge !== undefined) preflightCredits = computedCreditOverride = charge
      const checkModel = (identifier: string) => CreditsService.checkCreditsWithProfile(
        userId,
        checkedProfile,
        identifier,
        req.isAppRun,
        preflightCredits,
        {
          webFreeMode: req.webFreeMode ?? false,
          communityInstance,
          // P14/W4c: the workspace entitlement override applies ONLY where a
          // reservation follows. A checkOnly route is a wealth check that
          // reserves nothing — a workspace context there would pass callers
          // out of a budget nothing ever debits (a free proxy, no payer).
          // A DEPLOYMENT context is exempt from the exclusion (see `dep`
          // above): the profile in hand is already the payer's, and checking
          // it under the requester's free-tier gates would be the lie.
          ...(opts?.checkOnly && !dep ? {} : { billingContext: req.billingContext }),
          // The free-credit video limits read the request's own video params
          // only where the route RESERVES a video model: a text route that
          // merely names a target video model (Prompt Helper) is not a run.
          video: req.freeVideoRequest ?? (readsVideoBody(identifier.split(":")[0] ?? "") ? freeVideoRequestOf(req.body as Record<string, unknown> | undefined) : undefined),
          ...(freeVideoLimitsLifted ? { freeVideoLimitsLifted: true } : {}),
          ...(freePrompt ? { covered: true } : {}),
          ...(runCover > 0 ? { firstRemakeCover: runCover } : {}),
        },
      )
      // A batch asks once per DISTINCT model, each against the whole batch's
      // total: the balance answer is the same every time, and each model's
      // own switch and tier restriction is asked about. The first refusal is
      // the answer.
      const checkIds = batchIds ? [...new Set(batchIds)] : [modelIdentifier]
      let creditCheck = await checkModel(checkIds[0] ?? modelIdentifier)
      for (const identifier of checkIds.slice(1)) {
        if (!creditCheck.allowed) break
        creditCheck = await checkModel(identifier)
      }

      if (!creditCheck.allowed) {
        // Pool-aware web spending: the free pool can't cover this run — the
        // remaining (topup) credits are developer-surface money, so the
        // answer is the subscription modal, not a plain 402.
        // The free-credit video limits: a 402 like every "pay to unlock"
        // refusal (the SDK's InsufficientCreditsError, an upsell flow), with
        // its own code so every client and language names the limit rather
        // than a balance.
        if (creditCheck.code === "free_video_limit") {
          reply.status(402).send({ error: { code: "free_video_limit", message: creditCheck.error ?? "Not available on free credits" } })
          return
        }
        // The subscription ask, the deployment payer's private-pool refusal,
        // or the plain 402 — see insufficientCreditsRefusal.
        const refusal = insufficientCreditsRefusal(creditCheck, Boolean(dep))
        reply.status(refusal.statusCode).send(refusal.body)
        return
      }

      // Track A — the per-user allowance pre-flight (allowanceRefusal), AFTER
      // the payer wealth check has passed (the pool must be able to pay before
      // the quota is even a question) and BEFORE a job row exists.
      //
      // TWO gates, both load-bearing. `dep` keeps mainline out entirely.
      // `allowanceEnforcementActive()` keeps the whole rollout window before
      // the flip out: `billing.allowances` is "off" until rollout step 8, and
      // until then this guard must refuse NOTHING even though balances are
      // already on screen. `required` can be absent (credits disabled) — with
      // no cost to compare there is nothing to refuse.
      if (dep && allowanceEnforcementActive() && creditCheck.required != null) {
        const refusal = await allowanceRefusal(userId, creditCheck.required)
        if (refusal) {
          reply.status(refusal.statusCode).send(refusal.body)
          return
        }
      }

      const reservation: CreditReservation = {
        usageLogId: "",
        creditsReserved: 0,
        // A Video Remake run's helper clip or picture (a depth map, a mask, a
        // prepared reference) is what the video model is sent, never a result:
        // stored unmarked on every account. The job that makes the delivered
        // video keeps the account's rule (video-remake-child.ts).
        watermark: videoRemakeStep === "helper" ? false : (creditCheck.watermark ?? false),
        // A batch total is never an override: every job of the batch would
        // reserve the whole batch. Each prices its own identifier instead.
        creditOverride: batchIds ? undefined : computedCreditOverride,
      }
      req.creditReservation = reservation
    } catch (err) {
      // Hard-fail policy: missing-price misconfig → 503 (handled below)
      if (handlePriceNotConfigured(err, reply, routeName)) return
      console.error(`[credit-guard] ${routeName} credit check failed:`, err)
      reply.status(500).send({
        error: { code: "credit_check_failed", message: "Failed to check credits" },
      })
    }
  }
}

/**
 * Can the payer of this request afford `credits` (final, already marked-up
 * credits) right now? The toolkit's `http.checkPayerCanAfford` — for a route
 * that starts work whose jobs reserve their own credits later and must refuse
 * up front when the payer cannot cover the whole run.
 *
 * Balance only, on the payer the guard reads (`checkRunSetCredits`: the
 * payer's profile through `payerProfileId`, the reservation's `spendGates`).
 * Model availability, free-tier limits and daily caps stay with each job's
 * own guard. A refusal is exactly what the guard sends for the same shortfall
 * (`insufficientCreditsRefusal`, `allowanceRefusal`); a deployment payer's
 * pool is never echoed.
 *
 * A WORKSPACE payer is checked against the workspace's headroom for this
 * member (the org-billing service's ONE formula, the payer-aware estimate's
 * preview: the lower of the budget's and the member cap's headroom) and
 * refused in the reserve RPC's words (`budget_exceeded`). Stricter than the
 * guard, which leaves the budget to the reservation — this is asked for a
 * whole run before any of its jobs exist. Without a headroom answer (an older
 * plugin, a failed read) it passes: the reservation stays the authority.
 *
 * Holds nothing and writes nothing — no reservation, no `creditOverride`, and
 * `req.webFreeMode` is read, never stamped. Rejects on an internal failure
 * (an unreadable payer profile, a bad amount, no user).
 */
export async function checkPayerCanAffordImpl(
  req: FastifyRequest,
  credits: number,
): Promise<PayerAffordability> {
  if (typeof credits !== "number" || !Number.isFinite(credits) || credits < 0) {
    throw new Error("checkPayerCanAfford: credits must be a finite non-negative number")
  }
  const userId = req.userId
  if (!userId) throw new Error("checkPayerCanAfford: the request has no authenticated user")
  // A run that costs nothing is never refused for credits, whatever the
  // balance reads (an overdrawn pool, a deployment's empty one).
  if (credits === 0) return { ok: true }

  // The request's resolved payer — or, where the billing hook did not run
  // (GET / HEAD, a route it skips), the decision `requestBillingContext`
  // makes first: under a configured deployment payer EVERY request is the
  // payer's, so its pool is checked and never echoed (the payer's own app
  // token included — refusePayerBalanceToProgrammaticCaller's rule).
  const ctx = req.billingContext ?? (deploymentPayerActive() ? deploymentBillingContext(userId) : undefined)
  if (ctx?.payer === "workspace") return workspaceAffords(ctx, credits)

  const dep = ctx?.payer === "deployment"
  // The guard's own surface predicate (OR-preserving the flag auth stamped on
  // an internal hop) — computed here, never written back onto the request.
  const webFreeMode = req.webFreeMode === true || isWebFreeModeCandidate(req)
  const check = await checkRunSetCredits(userId, credits, { billingContext: ctx, webFreeMode })
  if (!check.sufficient) {
    // "First Remake on us" (first-remake-offer.ts): a never-paid account's one
    // Video Remake run its balance cannot cover is admitted with a pending
    // cover, or refused with the offer's own code when it is not a run the
    // offer covers. Anything else: the refusal of before.
    const offer = dep ? null : await firstRemakeAdmit(req, ctx, credits)
    if (offer?.kind === "cover") return { ok: true }
    if (offer?.kind === "locked") return { ok: false, statusCode: offer.statusCode, body: offer.body }
    return {
      ok: false,
      ...insufficientCreditsRefusal(
        {
          error: check.message,
          required: check.required,
          balance: check.available ?? undefined,
          subscriptionRequired: check.subscriptionRequired,
        },
        dep,
      ),
    }
  }
  if (dep && allowanceEnforcementActive()) {
    const refusal = await allowanceRefusal(userId, credits)
    if (refusal) return { ok: false, ...refusal }
  }
  return { ok: true }
}

async function workspaceAffords(
  ctx: Extract<BillingContext, { payer: "workspace" }>,
  credits: number,
): Promise<PayerAffordability> {
  const billing = billingService()
  const preview = billing?.headroom ? await billing.headroom(ctx.workspaceId, ctx.userId) : null
  if (!preview || credits <= preview.headroomCredits) return { ok: true }
  const refusal = reserveRefusalFor("BUDGET_EXCEEDED")
  if (!refusal) throw new Error("checkPayerCanAfford: the BUDGET_EXCEEDED refusal is not mapped")
  return { ok: false, statusCode: refusal.status, body: reserveRefusalEnvelope(refusal) }
}

/** The key on a usage log's `metadata` that marks a routed video reservation (read by ee/billing/managed-job-settlement.ts). */
export const ROUTED_RESERVATION_MARK = "video_route"

/** Marks a usage log as a routed video reservation. Never throws: a missed mark leaves the policy row to decide, as before. */
/** The parent of the child job this request creates (a step a worker starts on its own hold), else undefined. */
function childParentJobId(req: FastifyRequest): string | undefined {
  if (!createsChildJob(req)) return undefined
  try {
    return jobSubmissionParentJobId(req)
  } catch {
    return undefined
  }
}

async function markRoutedReservation(usageLogId: string, jobId: string): Promise<void> {
  try {
    const { data, error } = await supabase.from("usage_logs").select("metadata").eq("id", usageLogId).maybeSingle()
    if (error) throw new Error(error.message)
    const metadata = { ...((data?.metadata as Record<string, unknown> | null) ?? {}), [ROUTED_RESERVATION_MARK]: true }
    const written = await supabase.from("usage_logs").update({ metadata }).eq("id", usageLogId)
    if (written.error) throw new Error(written.error.message)
  } catch (err) {
    console.error(`[credit-guard] job ${jobId}: marking its routed reservation failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The add-ons a route's pricing step noted for this request, marked up at `modelIdentifier` as the default hold marks them. */
export async function routedAddonCredits(req: FastifyRequest, modelIdentifier: string): Promise<number> {
  const base = (req.priceNotes?.adjustments ?? [])
    .filter((a) => (a.code === "loop_trim_addon" || a.code === "voiced_audio_addon") && typeof a.baseCredits === "number" && a.baseCredits > 0)
    .reduce((sum, a) => sum + (a.baseCredits as number), 0)
  return base > 0 ? markedUpCredits(base, modelIdentifier) : 0
}

/**
 * The refusal of a hold for job `jobId` under `priceId`, a price id of a model
 * served only by a route (lib/route-only-gate.ts), read from the job's row;
 * null when its route request carries the run. A row that cannot be read
 * refuses the run as unavailable: such a run is never held unjudged.
 */
async function routeOnlyRefusalOfJob(
  jobId: string,
  priceId: string,
  options: { holdCredits?: number; routedRun?: unknown } | undefined,
): Promise<RouteCannotTakeRequestError | null> {
  const unseen = options?.holdCredits !== undefined ? "metered" : options?.routedRun ? "pre-admitted" : undefined
  if (unseen) return routeOnlyHoldRefusal({ priceId, jobType: undefined, input: undefined, unseen })
  const { data, error } = await supabase.from("jobs").select("job_type, input_data").eq("id", jobId).maybeSingle()
  if (error || !data) {
    console.error(`[credit-guard] job ${jobId}: reading it for a model served only by a route failed: ${error?.message ?? "no row"}`)
    return new RouteCannotTakeRequestError(priceId, "unavailable", "route-only:job-unread")
  }
  const row = data as { job_type: string | null; input_data: Record<string, unknown> | null }
  const input = row.input_data ?? {}
  return routeOnlyHoldRefusal({ priceId, jobType: row.job_type ?? (typeof input.type === "string" ? input.type : undefined), input })
}

export async function reserveCreditsForJobImpl(
  req: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  modelIdentifier: string,
  options?: { oncePerJob?: boolean; retainJobOnFailure?: boolean; holdCredits?: number; routedRun?: { token: string; env: string } },
): Promise<ReserveResult | undefined> {
  const userId = req.userId
  if (!userId) {
    // A metered hold's caller treats `undefined` as "a reply was sent"; every
    // other caller keeps today's silent return.
    if (options?.holdCredits !== undefined) {
      reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    return undefined
  }

  const routeName = req.url.split("?")[0] ?? "unknown"

  // A run label this request carried that did not check out, or a checked run named on a
  // route no part of a run is started on (lib/editor-agent-run.ts): refused HERE, where the
  // request would hold, before anything is admitted or held. A request that reserves nothing
  // (a read, an upload) never gets here and goes on. A labelled request the seam's hook never
  // saw is checked here, the same way; nothing is read for a request without a label.
  const atHold = await editorAgentRunAtHold(req)
  const labelledRun = atHold && "run" in atHold ? atHold.run : null
  if ((atHold && !("run" in atHold)) || (labelledRun && runPartsOfRoute(req.routeOptions?.url ?? routeName).length === 0)) {
    if (!options?.oncePerJob && !options?.retainJobOnFailure) await supabase.from("jobs").delete().eq("id", jobId)
    if (atHold && "unverifiable" in atHold) {
      reply.status(503).header("retry-after", "2").send(EDITOR_RUN_UNVERIFIABLE_BODY)
    } else {
      const refused = atHold && "refused" in atHold ? atHold.refused : null
      reply.status(409).send(runPartRefusedBody(refused?.runId ?? labelledRun?.runId ?? null, refused?.refused ?? "not_a_run_route"))
    }
    return undefined
  }

  // A model served only by a route (lib/route-only-gate.ts): a run its route request cannot
  // carry (a step it is not run on, a setting the request has no field for) is refused here,
  // before anything is held. The job is read only for such a model's price id.
  if (routeOnlyModelOfPriceId(modelIdentifier)) {
    const refusal = await routeOnlyRefusalOfJob(jobId, modelIdentifier, options)
    if (refusal) {
      if (!options?.oncePerJob && !options?.retainJobOnFailure) await supabase.from("jobs").delete().eq("id", jobId)
      replyIfRouteRefused(reply, refusal, routeName)
      return undefined
    }
  }

  // A routable video model the admin put on the alternate route
  // (video-route-admission.ts): the route is decided and stored on the job
  // here, and the job is held at the route's quote. Null — the shipped state —
  // holds as always. No quote for a routed run is a 503, never the default price.
  let routedHold: number | undefined
  if (options?.holdCredits === undefined) {
    try {
      const routed = await admitRoutedVideo({ jobId, priceId: modelIdentifier })
      // The route prices the video; the run's add-ons (the seamless-loop trim,
      // the voice track) are held exactly as on the default route, on top.
      if (routed) routedHold = routed.holdCredits + (await routedAddonCredits(req, modelIdentifier))
    } catch (err) {
      if (!options?.oncePerJob && !options?.retainJobOnFailure) await supabase.from("jobs").delete().eq("id", jobId)
      if (handlePriceNotConfigured(err, reply, routeName)) return undefined
      console.error(`[credit-guard] ${routeName} video route admission failed for job ${jobId}:`, err)
      reply.status(503).send({ error: { code: "video_route_unavailable", message: "This video cannot be started right now. Please try again." } })
      return undefined
    }
  }

  // An image job the route service takes at the route's price
  // (image-route-admission.ts): its quote, marked up, is the hold. Asked only
  // when such a service is loaded; null — every job while none is — holds as always.
  let imageHold: number | undefined
  if (options?.holdCredits === undefined && routedHold === undefined && !options?.routedRun && imageRouteAdmissionMayAsk()) {
    imageHold = (await admitRoutedImage({ jobId, priceId: modelIdentifier }))?.holdCredits
  }

  // A metered LLM hold (A2): the balance is checked against the hold itself
  // before the RPC, so a short balance is a clear 402 with no usage log left.
  // A routed video hold, and a route-priced image's, are checked the same way.
  const holdCredits = options?.holdCredits ?? routedHold ?? imageHold
  if (holdCredits !== undefined && !(await holdCovered(req, reply, jobId, modelIdentifier, holdCredits, routeName, options))) {
    return undefined
  }

  // "First Remake on us": now that the run's job exists, the account's first
  // Video Remake run takes the offer, before the fee is reserved — with the
  // cover it was admitted for, or none (its balance paid). A run admitted for
  // its cover is refused when the offer does not cover it (its expected price
  // at or above the ceiling: first_remake_option_locked) or could not take it
  // (the offer was taken meanwhile: as the balance check would have refused it).
  const firstRemakeTake = await takeFirstRemakeOffer(req, jobId, modelIdentifier)
  if (!firstRemakeTake.ok) {
    await abandonFirstRemakeCover(userId, jobId)
    if (!options?.oncePerJob && !options?.retainJobOnFailure) await supabase.from("jobs").delete().eq("id", jobId)
    reply.status(firstRemakeTake.statusCode).send(firstRemakeTake.body)
    return undefined
  }

  // A job of an agent-started editor run the server checked for this request
  // (lib/editor-agent-run.ts): its hold is claimed for one of the run's quoted
  // parts BEFORE it is reserved, at what it will hold (editor-agent/run-job-binding.ts).
  // A job the run's quote does not cover is refused here, with nothing held. So is a
  // CHILD job a job of the run's starts from its worker (a step on its own hold): it
  // takes its parent's run from the parent's own hold, and is claimed under the
  // parent's part as a side hold is. Loaded only for a labelled request, or a child
  // while runs are on; every other request reads and writes nothing more.
  // Asked only of a request that creates a child job: whether runs are on is read for nothing else.
  const childOf = labelledRun ? undefined : childParentJobId(req)
  const parentJobId = childOf !== undefined && editorAgentFeatureOn("runs") ? childOf : undefined
  let binding: typeof import("./editor-agent/run-job-binding.js") | null = null
  let runClaim: import("./editor-agent/run-job-binding.js").RunClaimHandle | undefined
  // The hold THIS call made (not one a once-per-job reservation replayed): the only one a run refusal releases.
  let ownHold: string | undefined
  try {
    // Inside the try: a module that cannot load fails the request through the catch below, which cleans up.
    if (labelledRun || parentJobId) binding = await import("./editor-agent/run-job-binding.js")
    const parentRun = parentJobId && binding ? await binding.parentAgentRunOf(parentJobId, userId) : null
    const agentRun = labelledRun ?? parentRun
    if (agentRun && binding) {
      const credits = await CreditsService.reservationCredits(modelIdentifier, holdCredits ?? req.creditReservation?.creditOverride)
      runClaim = await binding.claimForAgentRun(agentRun, {
        ...(parentRun && parentJobId ? { besideKey: parentJobId } : { route: req.routeOptions?.url ?? routeName }),
        userId,
        credits,
        claimKey: jobId,
        creditId: modelIdentifier,
      })
    }
    const reservation = await CreditsService.reserveCredits(
      userId,
      jobId,
      modelIdentifier,
      0,
      0,
      {
        // P14/W4c: the request's resolved payer rides the reservation. The
        // preHandler stamped it once (resolve-once); this is a carry, never
        // a re-derivation.
        billingContext: req.billingContext,
        watermarkOverride: req.creditReservation?.watermark,
        isAppRun: req.isAppRun,
        // Third-party OAuth-app operations must never pump the owner's card
        // (design §5.2 step 1); Phase 4 instance credentials join this same
        // exclusion predicate. (A workspace payer is additionally excluded
        // INSIDE reserveCredits, as an invariant — not a flag here.)
        skipAutoRecharge: Boolean(req.appAuthorization),
        ...(promptGrant(req)?.free ? { analysisPromptSource: promptGrant(req)?.source } : {}),
        // A metered hold wins over the guard's pre-check figure.
        creditOverride: holdCredits ?? req.creditReservation?.creditOverride,
        ...(options?.oncePerJob ? { oncePerJob: true } : {}),
        ...(options?.routedRun ? { routedRun: options.routedRun } : {}),
        webFreeMode: req.webFreeMode,
        communityInstance: req.appAuthorization?.appKind === "community_instance",
        // Welcome credits opt-in: the guard already refused every non-extension
        // request for a consent-owing account; the extension's own request is
        // the one reservation the funnel must let through. Sent ONLY when
        // true, so every other reservation's arguments are exactly what they
        // were before the offer existed.
        ...(consentBlockExempt(req) ? { consentPendingAllowed: true } : {}),
      },
    )
    if (reservation.replayed !== true) ownHold = reservation.usageLogId

    if (!options?.oncePerJob) await supabase
      .from("jobs")
      .update({
        usage_log_id: reservation.usageLogId,
        credits: reservation.creditsReserved,
        should_watermark: reservation.watermark,
      })
      .eq("id", jobId)

    // A job of an agent's run is bound to its claim as soon as its hold stands, BEFORE any
    // route takes the run (below): the claim names the hold, the hold is marked so no settle
    // charges it more than what was held, and the job names the run's app. One that cannot be
    // bound fails the request closed (the catch below) with no route's decision made for it;
    // a route that then refuses the run releases the hold, and the claim is given back with it.
    let bound: import("./editor-agent/run-job-binding.js").RunClaimHandle | undefined
    if (runClaim && binding) {
      await binding.bindClaimedHold(runClaim, {
        usageLogId: reservation.usageLogId,
        creditsReserved: reservation.creditsReserved,
        jobId,
        sourceDetail: await stampedSourceDetail(jobId, req),
      })
      bound = runClaim
      runClaim = undefined
    }

    // A job admitted on the alternate route: its reservation says so itself, so every later
    // settle of it knows it is routed from the usage log it already holds, whatever that
    // process sees of the routing policy. (Routed jobs only: nothing is written for any other.)
    if (routedHold !== undefined) await markRoutedReservation(reservation.usageLogId, jobId)
    // Held as a default run: the route service may still take the run at this very price
    // (video-route-platform.ts). Never throws; a run it takes keeps its hold. A request it
    // refuses has already failed, its hold released: the refusal (503, "try again later")
    // is the answer, and the job is never queued.
    else if (holdCredits === undefined && !options?.routedRun && platformRouteMayAsk(modelIdentifier)) {
      const platform = await admitPlatformRoute({ jobId, priceId: modelIdentifier, heldCredits: reservation.creditsReserved, addonCredits: await routedAddonCredits(req, modelIdentifier) })
      if (replyIfRouteRefused(reply, platform, routeName)) {
        if (bound && binding) await binding.releaseAgentRunClaim(bound, reservation.usageLogId)
        return undefined
      }
    }
    // Held as a default run: an image route may still take the run at this very price
    // (image-route-admission.ts). Never throws; a run it takes keeps its hold. A request it
    // refuses has already failed, its hold released: the refusal (503 "try again later", or the status and sentence of the reason it gave)
    // is the answer, and the job is never queued.
    else if (holdCredits === undefined && !options?.routedRun && platformImageRouteMayAsk(modelIdentifier)) {
      const platformImage = await admitPlatformImageRoute({ jobId, priceId: modelIdentifier, heldCredits: reservation.creditsReserved })
      if (replyIfRouteRefused(reply, platformImage, routeName)) {
        if (bound && binding) await binding.releaseAgentRunClaim(bound, reservation.usageLogId)
        return undefined
      }
    }

    req.creditReservation = {
      usageLogId: reservation.usageLogId,
      creditsReserved: reservation.creditsReserved,
      watermark: reservation.watermark,
      creditOverride: req.creditReservation?.creditOverride,
    }

    return reservation
  } catch (err) {
    // A job of an agent's run that could not be claimed or bound is refused whatever the
    // lane: the hold THIS call made (none, when the refusal came before reserving, or the
    // reservation replayed an earlier call's) is released here too, so nothing of the run is
    // held for a job that will not run. A lane that undoes its own jobs (the batch lane)
    // finds nothing left to release.
    const runRefusal = err instanceof AgentRunMarkError || (binding !== null && err instanceof binding.AgentRunPartRefused)
    // A claim this call made is given back with the hold it releases (a replayed claim never
    // is: an earlier request's hold may stand on it). On a lane that keeps its job and holds
    // (once per job, retained on failure), any other error may leave a hold standing that this
    // call could not see (a reservation whose reply was lost): its claim is kept, and given
    // back only once its hold is known refunded (editor-agent/run-job-binding.ts settleClaims).
    const keepsHold = !runRefusal && Boolean(options?.oncePerJob || options?.retainJobOnFailure)
    if (runClaim && binding && !keepsHold) await binding.releaseAgentRunClaim(runClaim, ownHold)
    if (runRefusal && ownHold) {
      await CreditsService.refundCredits(ownHold).catch((refundError: unknown) => {
        console.warn(`[credit-guard] ${routeName} job=${jobId}: releasing the hold of a refused run job failed: ${(refundError as Error).message}`)
      })
    }
    // The reserve RPC may have committed before its HTTP response was lost.
    // Reconcile by job id before deleting the orphan row so an ambiguous
    // transport failure cannot strand a reserved usage log (and its debit).
    // A caller that undoes its own jobs with a confirmed refund (the batch
    // lane) keeps the job and its holds: refund-then-delete here swallows a
    // failed refund and would strand the hold.
    if (!runRefusal && !options?.oncePerJob && !options?.retainJobOnFailure) {
      await refundReservedCreditsForJob(jobId).catch((refundError) => {
        console.warn(
          `[credit-guard] ${routeName} ambiguous reservation refund failed job=${jobId}: ${(refundError as Error).message}`,
        )
      })
    }
    if (!options?.oncePerJob && !options?.retainJobOnFailure) {
      // A cover granted for this run goes back before its job does: a deleted
      // job fires no status trigger.
      if (modelIdentifier === "cast-swap") await abandonFirstRemakeCover(userId, jobId)
      // Legacy callers discard an unconfirmed job; resumable callers retain it.
      await supabase.from("jobs").delete().eq("id", jobId)
    }
    if (binding !== null && err instanceof binding.AgentRunPartRefused) {
      reply.status(409).send(binding.runPartRefusedBody(err))
      return undefined
    }
    if (err instanceof AgentRunMarkError) {
      console.error(`[credit-guard] ${routeName} job=${jobId}: ${err.message} — refused`)
      reply.status(503).header("retry-after", "2").send(AGENT_RUN_MARK_FAILED_BODY)
      return undefined
    }
    // Hard-fail policy: missing-price misconfig → 503 (handled below)
    if (handlePriceNotConfigured(err, reply, routeName)) return undefined
    const detail = err instanceof Error ? err.message : String(err)
    // TOCTOU backstop for pool-aware web mode: the RPC re-checks the free
    // pool atomically and raises with this marker when it can't cover.
    if (detail.includes("SUBSCRIPTION_REQUIRED:")) {
      sendSubscriptionRequired(reply)
      return undefined
    }
    // P14/W3: a workspace-payer refusal answers with its stable code and a
    // FIXED message — the raw RPC text (ids, amounts) stays in the log line.
    const mapped = mapReserveError(err)
    if (mapped) {
      console.warn(
        `[credit-guard] ${routeName} reserve refused job=${jobId} code=${mapped.code}: ${err instanceof ReserveRpcError ? err.raw : detail}`,
      )
      // A deployment wallet's reason and offer ride beside the code (reserveRefusalEnvelope), and
      // the code that holds the reply can read what it was answered with (tk.http.sentReserveRefusal).
      sendReserveRefusal(reply, mapped)
      return undefined
    }
    console.error(`[credit-guard] ${routeName} credit reservation failed:`, detail)
    // Generic on the wire — the raw detail leaked schema/param text here for
    // years and the audit called it (W3): logs keep it, callers do not.
    reply.status(500).send({
      error: { code: "credit_reservation_failed", message: "Failed to reserve credits" },
    })
    return undefined
  }
}

/**
 * The A2 pre-RPC check of a metered LLM hold: true when the payer can cover
 * `holdCredits`; otherwise the refusal is sent, the job row deleted (unless
 * the caller keeps its jobs) and false returned. Same refusal branches as the
 * guard's credit check; the insufficient-balance message names the hold.
 */
async function holdCovered(
  req: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  modelIdentifier: string,
  holdCredits: number,
  routeName: string,
  options: { retainJobOnFailure?: boolean; oncePerJob?: boolean } | undefined,
): Promise<boolean> {
  const userId = req.userId!
  let check: Awaited<ReturnType<typeof CreditsService.checkCredits>>
  try {
    // A hold that is not a video's (a metered LLM call) is checked exactly as it
    // always was: the video-only inputs below (the Remake step, the surface's
    // free-video rules) are read for a video hold alone.
    const videoHold = readsVideoBody(modelIdentifier.split(":")[0] ?? "")
    const remakeStep = videoHold ? await videoRemakeStepOf(req) : null
    const runCover = await firstRemakeCoverAvailable(userId, remakeStep !== null ? trustedPluginParentJobId(req) : jobId, req.billingContext)
    check = await CreditsService.checkCredits(userId, modelIdentifier, req.isAppRun, holdCredits, {
      billingContext: req.billingContext,
      webFreeMode: req.webFreeMode ?? false,
      ...(videoHold ? {
        communityInstance: req.appAuthorization?.appKind === "community_instance",
        video: req.freeVideoRequest ?? freeVideoRequestOf(req.body as Record<string, unknown> | undefined),
      } : {}),
      ...(remakeStep !== null ? { freeVideoLimitsLifted: true } : {}),
      ...(runCover > 0 ? { firstRemakeCover: runCover } : {}),
    })
  } catch (err) {
    if (!options?.oncePerJob && !options?.retainJobOnFailure) await supabase.from("jobs").delete().eq("id", jobId)
    if (handlePriceNotConfigured(err, reply, routeName)) return false
    console.error(`[credit-guard] ${routeName} metered hold check failed:`, err)
    reply.status(500).send({ error: { code: "credit_check_failed", message: "Failed to check credits" } })
    return false
  }
  if (check.allowed) return true
  // The balance check may observe the debit of a concurrent reservation.
  // Its replay RPC verifies the owner, payer, price and amount under a lock.
  if (options?.oncePerJob) {
    const { data, error } = await supabase.from("jobs").select("usage_log_id").eq("id", jobId).eq("user_id", userId).maybeSingle()
    if (!error && data?.usage_log_id) return true
  }
  if (!options?.oncePerJob && !options?.retainJobOnFailure) await supabase.from("jobs").delete().eq("id", jobId)
  if (check.code === MODEL_DISABLED_CODE) {
    const refusal = modelDisabledRefusal(check.error)
    reply.status(refusal.statusCode).send(refusal.body)
    return false
  }
  if (check.code === "free_video_limit") {
    reply.status(402).send({ error: { code: "free_video_limit", message: check.error ?? "Not available on free credits" } })
    return false
  }
  if (check.subscriptionRequired) {
    sendSubscriptionRequired(reply)
    return false
  }
  if (req.billingContext?.payer === "deployment") {
    reply.status(402).send({
      error: { code: "insufficient_credits", message: "This deployment is out of credits. Contact your administrator." },
      required: holdCredits,
    })
    return false
  }
  const shortBalance = check.balance !== undefined && check.balance < holdCredits
  reply.status(402).send({
    error: {
      code: "insufficient_credits",
      message: shortBalance ? holdShortfallMessage(holdCredits) : check.error ?? "Insufficient credits",
    },
    required: holdCredits,
    balance: check.balance,
  })
  return false
}
