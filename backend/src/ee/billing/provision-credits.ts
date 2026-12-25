/**
 * Stripe Credit Provisioning Service
 *
 * Helper functions called by the Stripe webhook handler to manage
 * subscriptions, tiers, and credit allocations.
 * All DB operations use the Supabase service-role client.
 */

import { retryCreditTransaction } from "./credit-transaction-retry.js"
import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../lib/supabase.js"
import { isMissingColumnError } from "../../lib/postgrest-errors.js"
import {
  getTierFromPriceId,
  getTopupCredits,
  TIER_CREDITS,
  ENDED_SUBSCRIPTION_CREDITS,
  TIER_STORAGE_LIMITS,
} from "./stripe-config.js"
import { tierColumns } from "./tier-columns.js"
import { notifyPaidConversion, notifyCancellation } from "../notifications/founder-notify.js"
import { getStripe } from "./stripe-client.js"
import { endPaidPlan, raiseStorageFloorOnActivation, readLiveOrClaimedSubscriptions, readStoredTier, reapplyStorageFloorAfterClawback } from "./downgrade-floor.js"
import { outputsColumnsForPlanChange, planAllowsPrivateOutputs } from "../../lib/private-outputs-plan.js"
import { StripeEventRetryError } from "./stripe-event-retry.js"
import { creditsForPaid, LOAD_RATE_METADATA, LoadCurrencyError } from "./load-rate.js"
import { CreditsService } from "./credits.js"
import { invalidateBalanceCache } from "./balance-cache.js"
import { activateSignupGrantOnPurchase } from "./signup-grant.js"
import { releaseQuietStopOnPurchase } from "../lib/account-blocking.js"
import { grantPaidPlanChange, notePlanCreditPeak, restartPlanCreditPeriod, type InvoicePriceLine } from "./plan-change-credits.js"
import { HOLDING_STATUSES, holdRenewalCredits, settlePaidRenewal, type RenewalInvoiceLine } from "./subscription-renewal.js"
import {
  claimAndGrantSubscription,
  ENDED_STATUS_LIST,
  GRANTING_STATUSES,
  insertTransaction,
  isEndedStatus,
  PAID_TIER_STATUSES,
  planGranted,
  readSubscriptionRow,
  recordAndGrantSubscription,
  recordUnpaidSubscription,
  SUBSCRIPTION_UPDATE_COLUMNS,
  type GrantMarker,
  type StoredSubscription,
  writeGrantedStatus,
} from "./subscription-grant.js"
import { refusedSubscriptionInvoice, settleRefusedAgain, settleSecondSubscription } from "./second-subscription.js"

/**
 * The free-grant exit by purchase: a withheld signup grant leaves 'withheld'
 * on the account's first SETTLED purchase (any pack, any card). Called ONLY on
 * the path that granted credits — the idempotent RPC answered true — so a
 * redelivered or failed grant never re-opens a grant an admin has since taken
 * back. Best-effort end to end: the purchase is already granted and nothing
 * here may fail it.
 *
 * The same purchase ends a quiet stop (`releaseQuietStopOnPurchase`): the
 * stop is for free credits, never for money the person has paid.
 */
async function unlockSignupGrantAfterPurchase(userId: string, log?: FastifyBaseLogger): Promise<void> {
  try {
    const { activated } = await activateSignupGrantOnPurchase(userId)
    if (activated) {
      // The request logger when the route hands one over (tagged, shipped);
      // this file's console fallback only where no logger reaches us.
      if (log) log.info({ userId }, "signup grant activated by purchase")
      else console.log(`[stripe] signup grant activated by purchase: user=${userId}`)
    }
  } catch (err) {
    if (log) log.error({ err, userId }, "signup grant activation after purchase failed")
    else console.error("[stripe] signup grant activation after purchase failed:", userId, (err as Error).message)
  }
  const { released } = await releaseQuietStopOnPurchase(userId)
  if (released) {
    if (log) log.info({ userId }, "quiet stop released by purchase")
    else console.log(`[stripe] quiet stop released by purchase: user=${userId}`)
  }
}

// ── Stripe Customer Mapping ──────────────────────────────────────

export async function getUserIdFromStripeCustomer(
  stripeCustomerId: string
): Promise<string | null> {
  const { data } = await supabase
    .from("stripe_customers")
    .select("user_id")
    .eq("stripe_customer_id", stripeCustomerId)
    .single()
  return data?.user_id ?? null
}

export async function ensureStripeCustomer(
  stripeCustomerId: string,
  userId: string
): Promise<void> {
  const { error } = await supabase
    .from("stripe_customers")
    .upsert(
      { stripe_customer_id: stripeCustomerId, user_id: userId },
      { onConflict: "stripe_customer_id" }
    )
  if (error) {
    console.error("[stripe] Failed to upsert stripe_customers:", error.message)
  }
}

// ── Resolve userId from event (customer lookup + metadata fallback) ──

export async function resolveUserId(
  stripeCustomerId: string,
  metadata: Record<string, string> | null
): Promise<string | null> {
  const userId = await getUserIdFromStripeCustomer(stripeCustomerId)
  if (userId) return userId

  const fallbackUserId = metadata?.userId
  if (fallbackUserId) {
    await ensureStripeCustomer(stripeCustomerId, fallbackUserId)
    return fallbackUserId
  }

  return null
}

// ── Subscription Created ─────────────────────────────────────────

interface SubscriptionCreatedData {
  readonly subscriptionId: string
  readonly stripeCustomerId: string
  readonly priceId: string
  readonly status: string
  readonly currentPeriodStart: string | null
  readonly currentPeriodEnd: string | null
  readonly metadata: Record<string, string> | null
  readonly transactionId?: string
  readonly amountUsd?: number
}

export async function handleSubscriptionCreated(
  data: SubscriptionCreatedData
): Promise<void> {
  const userId = await resolveUserId(data.stripeCustomerId, data.metadata)
  if (!userId) {
    console.error("[stripe] subscription.created: cannot resolve userId for customer", data.stripeCustomerId)
    return
  }

  const tier = getTierFromPriceId(data.priceId)

  // Idempotent: a subscription already recorded is a redelivered (or late)
  // event, and grants nothing more. Except one paid at creation whose grant
  // was claimed and then released because the grant's write failed
  // (grantSubscriptionPlan): this redelivery claims it again and grants it.
  const existing = await readSubscriptionRow<{ id: string; status: string }>(data.subscriptionId, "id, status")

  if (existing) {
    const regrant = !planGranted(existing) && GRANTING_STATUSES.has(data.status) && !isEndedStatus(existing.status)
    const claim = regrant ? await claimAndGrantSubscription(userId, tier, data, "subscription.created") : null
    // Granted (then given this event's status, the row being recorded
    // `incomplete` until its grant lands), or refused for another live
    // subscription (logged by the claim, settled by second-subscription.ts).
    if (claim?.outcome === "claimed") await writeGrantedStatus(data.subscriptionId, data.status, "subscription.created")
    if (claim?.outcome === "other_live") await settleSecondSubscription(userId, data.subscriptionId, claim.otherSubscriptionId, "subscription.created")
    if (claim && claim.outcome !== "not_claimable") return
    // Granted, but its status write failed (or was never reached): the row is
    // still `incomplete`. This redelivery writes the status; the grant itself
    // is never repeated.
    if (planGranted(existing) && existing.status === "incomplete" && GRANTING_STATUSES.has(data.status)) {
      await writeGrantedStatus(data.subscriptionId, data.status, "subscription.created")
      return
    }
    if (await settleRefusedAgain(userId, data.subscriptionId, "subscription.created", existing, data.status)) return
    console.log("[stripe] subscription.created: already exists, skipping", data.subscriptionId)
    return
  }

  // Not paid for yet: record it and grant nothing. The first update that sees
  // it active or trialing grants it (handleSubscriptionUpdated).
  if (!GRANTING_STATUSES.has(data.status)) {
    const recorded = await recordUnpaidSubscription(userId, tier, data)
    if (recorded !== "marker-missing") return
  }

  const recorded = await recordAndGrantSubscription(userId, tier, data, "subscription.created")
  if (recorded?.outcome === "other_live") {
    await settleSecondSubscription(userId, data.subscriptionId, recorded.otherSubscriptionId, "subscription.created")
  }
}

/**
 * True only when both period starts are present, parseable, and denote
 * different instants. Nulls/garbage never count as a renewal — a renewal
 * grants a full month of credits, so the safe default is "no grant".
 */
function billingPeriodMoved(stored: string | null, incoming: string | null): boolean {
  if (!stored || !incoming) return false
  const a = new Date(stored).getTime()
  const b = new Date(incoming).getTime()
  if (Number.isNaN(a) || Number.isNaN(b)) return false
  return a !== b
}

/**
 * Stripe moves the billing period part-way through it only when the period
 * RESTARTS — a switch between monthly and yearly billing resets the billing
 * anchor to the moment of the switch. A renewal starts the next period where
 * the stored one ends. True only when the new period starts more than
 * PERIOD_RESTART_MARGIN_MS before the stored period's end; an unknown end
 * (older rows) is never read as a restart, so it renews as before.
 */
const PERIOD_RESTART_MARGIN_MS = 60 * 60 * 1000

function billingPeriodRestarted(storedEnd: string | null | undefined, incomingStart: string | null): boolean {
  if (!storedEnd || !incomingStart) return false
  const end = new Date(storedEnd).getTime()
  const start = new Date(incomingStart).getTime()
  if (Number.isNaN(end) || Number.isNaN(start)) return false
  return start < end - PERIOD_RESTART_MARGIN_MS
}

/**
 * True when the profile's credits were already reset at or after this period
 * started. An unreadable profile or stamp reads as "not reset", the renewal's
 * behaviour before this check.
 */
async function periodAlreadyReset(userId: string, periodStart: string | null): Promise<boolean> {
  const start = periodStart ? Date.parse(periodStart) : Number.NaN
  if (Number.isNaN(start)) return false
  const { data } = await supabase.from("profiles").select("credits_reset_at").eq("id", userId).single()
  const stamp = (data as { credits_reset_at?: string | null } | null)?.credits_reset_at
  const reset = stamp ? Date.parse(stamp) : Number.NaN
  return !Number.isNaN(reset) && reset >= start
}

// ── Subscription Updated ─────────────────────────────────────────

interface SubscriptionUpdatedData {
  readonly subscriptionId: string
  readonly stripeCustomerId: string
  readonly priceId: string
  readonly status: string
  readonly currentPeriodStart: string | null
  readonly currentPeriodEnd: string | null
  /**
   * Scheduled-cancellation state, synced verbatim from the Stripe event so a
   * portal "cancel at period end" is visible in the DB the moment it happens
   * (status stays "active" until the period-end deleted event — these columns
   * are the ONLY trace). Newer Stripe API versions express a portal cancel as
   * `cancel_at` (timestamp) with `cancel_at_period_end` still false, so
   * consumers must treat "scheduled" as `cancelAtPeriodEnd || cancelAt != null`.
   * Cleared (false/null) when the user reactivates.
   */
  readonly cancelAtPeriodEnd: boolean
  readonly cancelAt: string | null
  readonly canceledAt: string | null
  /**
   * Stripe "pause payment collection" (`pause_collection` set). Nothing else
   * on the event changes — status stays "active" — so this flag is the only
   * trace; the monthly grant on yearly plans refuses a paused row
   * (migration 527). Undefined = not stated, the stored value is kept.
   */
  readonly collectionPaused?: boolean
  readonly metadata: Record<string, string> | null
}

/**
 * The plan to hand `tierColumns` as the one this update leaves, for the
 * private-outputs reset: the PROFILE's tier read now (`readStoredTier`), or
 * null — no reset — when the reset must not happen:
 *  - the event's price maps to no plan (`getTierFromPriceId` reads it as
 *    "free"): a subscription is always on a paid plan, so that is an unknown
 *    price, not a drop, and the wrong tier it writes heals on the next event
 *    while a reset would not;
 *  - it would reset, but Stripe's subscription as it is NOW is not on a plan
 *    without private outputs. Stripe does not deliver events in order or only
 *    once: a Standard → Basic event arriving after the Basic → Standard one
 *    must not turn a Standard subscriber's outputs public. The tier it writes
 *    is unchanged (that heals as before); only the reset waits on agreement.
 * Reading Stripe's subscription fails → `StripeEventRetryError`. It is asked
 * near the top of `handleSubscriptionUpdated`, before the renewal hold, the
 * ledger lines, the subscription row and the profile are written, so a
 * redelivery starts clean (and still fires what it would have fired, the
 * cancellation alert included). The reset is never dropped to let the rest
 * through: it could not be applied later.
 */
async function outputsResetFrom(userId: string, subscriptionId: string, newTier: string): Promise<string | null> {
  if (newTier === "free") return null
  const fromTier = await readStoredTier(userId)
  if (!("public_outputs" in outputsColumnsForPlanChange(fromTier, newTier))) return fromTier
  let freshPrice: string | undefined
  try {
    const fresh = await getStripe().subscriptions.retrieve(subscriptionId)
    freshPrice = fresh.items?.data?.[0]?.price?.id
  } catch (err) {
    throw new StripeEventRetryError(`subscription.updated: reading ${subscriptionId} to confirm a plan drop failed: ${(err as Error).message}`)
  }
  const freshTier = freshPrice ? getTierFromPriceId(freshPrice) : "free"
  const stillDropped = freshTier !== "free" && !planAllowsPrivateOutputs(freshTier)
  if (!stillDropped) {
    console.warn(`[stripe] subscription.updated: ${subscriptionId} is on ${freshTier} now, not ${newTier}; private outputs left as they are`)
  }
  return stillDropped ? fromTier : null
}

export async function handleSubscriptionUpdated(
  data: SubscriptionUpdatedData
): Promise<void> {
  const userId = await resolveUserId(data.stripeCustomerId, data.metadata)
  if (!userId) {
    console.error("[stripe] subscription.updated: cannot resolve userId for customer", data.stripeCustomerId)
    return
  }

  // Look up existing subscription
  let existing = await readSubscriptionRow<StoredSubscription>(data.subscriptionId, SUBSCRIPTION_UPDATE_COLUMNS)

  // Stripe does not deliver events in order: a paid subscription's update can
  // arrive before its created event, which still says `incomplete` and would
  // record it unpaid. Record and grant it here; created then finds the row.
  // `claimTried`: this event already asked for the grant (its own insert was
  // claimed), so the claim below does not ask again.
  // `refusedNow`: this event's claim was refused for another live subscription
  // and second-subscription.ts has dealt with it, so it is not settled again
  // below when its row reads as ended.
  let grantedNow = false
  let claimTried = false
  let refusedNow = false
  if (!existing && GRANTING_STATUSES.has(data.status)) {
    const recorded = await recordAndGrantSubscription(userId, getTierFromPriceId(data.priceId), data, "subscription.updated", true)
    grantedNow = recorded?.outcome === "claimed"
    claimTried = recorded !== null
    if (recorded?.outcome === "other_live") {
      await settleSecondSubscription(userId, data.subscriptionId, recorded.otherSubscriptionId, "subscription.updated")
      refusedNow = true
    }
    // When created recorded it first (the insert above lost), the claim below grants it.
    existing = await readSubscriptionRow<StoredSubscription>(data.subscriptionId, SUBSCRIPTION_UPDATE_COLUMNS)
  }

  if (!existing) {
    console.warn("[stripe] subscription.updated: subscription not found", data.subscriptionId)
    return
  }

  // A subscription that has ended (cancelled, expired) never comes back: an
  // event saying it is live is a late one (Stripe's order is not the order
  // things happened). It grants nothing, renews nothing and moves no status.
  let lateForEnded = isEndedStatus(existing.status) && !isEndedStatus(data.status)
  if (lateForEnded && !refusedNow) await settleRefusedAgain(userId, data.subscriptionId, "subscription.updated", existing, data.status)

  // Paid at last: the first event to see the subscription active or trialing
  // claims its grant and gives it — the same grant a subscription paid at
  // creation gets, once. A claim the database could not answer throws before
  // anything is written, and the route asks Stripe to deliver the event again.
  // A claim refused because another subscription of the account is granted and
  // live (`other_live`, logged by the claim) grants nothing, and this
  // subscription's live status is not written below: the row stays as
  // recorded, unless second-subscription.ts cancels it at Stripe and records
  // it ended.
  if (!claimTried && !grantedNow && !lateForEnded && !planGranted(existing) && GRANTING_STATUSES.has(data.status)) {
    const claim = await claimAndGrantSubscription(userId, getTierFromPriceId(data.priceId), data, "subscription.updated")
    grantedNow = claim.outcome === "claimed"
    if (claim.outcome === "other_live") {
      await settleSecondSubscription(userId, data.subscriptionId, claim.otherSubscriptionId, "subscription.updated")
    }
    // Lost the claim to a concurrent event (a created that claimed it between
    // this event's read and its claim), or the subscription ended meanwhile:
    // read the row again and go on from what it is now, as for a plan granted
    // before this event (its status write, its renewal hold).
    if (claim.outcome === "not_claimable") {
      const fresh = await readSubscriptionRow<StoredSubscription>(data.subscriptionId, SUBSCRIPTION_UPDATE_COLUMNS)
      if (fresh) {
        existing = fresh
        lateForEnded = isEndedStatus(existing.status) && !isEndedStatus(data.status)
      }
    }
  }

  // The private-outputs reset this event would make, decided BEFORE any of the
  // writes below: confirming a drop asks Stripe, and when that fails the event
  // is retried with nothing of it written (`outputsResetFrom`). Only a paid
  // status writes the profile's tier below; any other leaves it alone.
  const resetFrom =
    !lateForEnded && PAID_TIER_STATUSES.has(data.status)
      ? await outputsResetFrom(userId, data.subscriptionId, getTierFromPriceId(data.priceId))
      : null

  // A renewal charge that failed (past_due, or unpaid once Stripe gives up):
  // the period's remaining credits go on hold until that renewal is paid
  // (subscription-renewal.ts). Before any other write, so a hold the database
  // could not answer is retried on a clean redelivery. (On a database without
  // migration 656 the status write below refuses `unpaid`, and the row keeps
  // `past_due`; the hold does not depend on it.)
  if (!lateForEnded && planGranted(existing) && HOLDING_STATUSES.has(data.status)) {
    await holdRenewalCredits({ userId, subscriptionId: data.subscriptionId, periodStart: data.currentPeriodStart })
  }

  // A plan held before this event: its renewals, plan changes and restarts
  // follow as before. One granted by this event was just SET in full, and one
  // never granted has nothing to renew or change.
  const heldBefore = !lateForEnded && !grantedNow && planGranted(existing)
  const grantedPlan = heldBefore || grantedNow

  const newTier = getTierFromPriceId(data.priceId)
  const oldTier = existing.tier
  const newCredits = TIER_CREDITS[newTier] ?? 0
  const oldCredits = TIER_CREDITS[oldTier] ?? 0
  const storageLimit = TIER_STORAGE_LIMITS[newTier] ?? TIER_STORAGE_LIMITS.free

  // Check if this is a tier change (upgrade/downgrade)
  const tierChanged = heldBefore && existing.stripe_price_id !== data.priceId

  // Check if this is a renewal (billing period actually moved). MUST compare
  // as epochs, not strings — Postgres returns "+00:00" while the webhook
  // computes toISOString()'s ".000Z", so a string compare flags EVERY
  // subscription.updated (portal cancel request, payment-method change,
  // Stripe redelivery) as a renewal and refills subscription_credits for free.
  const periodMoved = heldBefore && billingPeriodMoved(existing.current_period_start, data.currentPeriodStart)
  // A period that restarted part-way through (a monthly <-> yearly switch) is
  // not a renewal: the current period has already granted its credits.
  const isRestart = periodMoved && billingPeriodRestarted(existing.current_period_end, data.currentPeriodStart)
  // Only an event that says the subscription is paid up resets: a move that
  // arrives past_due or unpaid resets nothing, and its paid renewal invoice
  // sets the credits then (settlePaidRenewal's catch-up).
  const isRenewal = periodMoved && !isRestart && GRANTING_STATUSES.has(data.status)

  if (tierChanged) {
    // A tier change moves no credits here. An upgrade's credits come with its
    // PAID invoice (handleInvoicePaid → grantPaidPlanChange: the gap only,
    // once per invoice and never above what the period already granted); a
    // downgrade keeps the current credits until the period ends. Either way
    // the plan being left was held this period: record it, so moving back up
    // inside the period starts from it instead of refilling.
    await notePlanCreditPeak(userId, oldCredits)

    if (newCredits > oldCredits) {
      console.log(`[stripe] subscription.updated: upgrade ${oldTier}->${newTier}, credits follow the paid invoice`)
    } else {
      // Downgrade: don't reduce credits immediately — let user keep current credits until next renewal
      await CreditsService.logTransaction({
        userId,
        amount: newCredits,
        creditType: "subscription",
        source: "subscription_renewal",
        description: `Tier downgrade: ${oldTier} → ${newTier} (credits unchanged until renewal)`,
        balanceAfter: newCredits,
      })

      console.log(`[stripe] subscription.updated: downgrade ${oldTier}->${newTier}, credits unchanged until renewal`)
    }
  }

  if (isRestart) {
    // No grant: start the new credit period from what this one already paid
    // out. The stamp also keeps a yearly plan's monthly grant from treating
    // the restarted period's first day as unpaid.
    await restartPlanCreditPeriod(userId, oldCredits)
    console.log(`[stripe] subscription.updated: billing period restarted (${oldTier}->${newTier}), credits unchanged until the next renewal`)
  }

  // A period already reset (its paid renewal invoice caught it up first, or a
  // redelivered move) is not reset again: that would refill what was spent.
  const alreadyReset = isRenewal && (await periodAlreadyReset(userId, data.currentPeriodStart))

  if (isRenewal && !alreadyReset) {
    // Reset subscription credits on renewal
    const { error: resetError } = await supabase
      .from("profiles")
      .update({
        subscription_credits: newCredits,
        credits_reset_at: new Date().toISOString(),
      })
      .eq("id", userId)

    if (resetError) {
      console.error("[stripe] subscription.updated: credit reset failed:", resetError.message)
    } else {
      // Audit log: renewal
      await CreditsService.logTransaction({
        userId,
        amount: newCredits,
        creditType: "subscription",
        source: "subscription_renewal",
        description: `Subscription renewal: ${newTier} tier (credits reset to ${newCredits})`,
        balanceAfter: newCredits,
      })
      console.log(`[stripe] subscription.updated: renewal, reset credits to ${newCredits}`)
    }
  }

  // Update subscription record.
  //  - `incomplete` is only ever a subscription's first status, so an event
  //    saying it is late (out of order, or redelivered) and never moves the
  //    stored status back.
  //  - A live status reaches a subscription not yet granted only with its
  //    claim: until then the row keeps the status it has, so nothing that pays
  //    active subscriptions (the yearly plans' monthly credits, the renewal
  //    safety net) reads it as one.
  //  - An ended subscription is never rewritten by an event saying it is live;
  //    the database checks that too, for a cancellation landing between the
  //    read above and this write.
  const endsIt = isEndedStatus(data.status)
  const writesStatus =
    data.status !== "incomplete" && (endsIt || (!lateForEnded && (planGranted(existing) || grantedNow)))
  let subscriptionUpdate = supabase
    .from("subscriptions")
    .update({
      stripe_price_id: data.priceId,
      tier: newTier,
      ...(writesStatus ? { status: data.status } : {}),
      current_period_start: data.currentPeriodStart,
      current_period_end: data.currentPeriodEnd,
      cancel_at_period_end: data.cancelAtPeriodEnd,
      cancel_at: data.cancelAt,
      canceled_at: data.canceledAt,
      updated_at: new Date().toISOString(),
    })
    .eq("stripe_subscription_id", data.subscriptionId)
  if (!endsIt) subscriptionUpdate = subscriptionUpdate.not("status", "in", ENDED_STATUS_LIST)
  const { data: updatedRows, error: subError } = await subscriptionUpdate.select("id")
  // The row the read found matched nothing: the subscription ended in between
  // (a cancellation that landed after the read). Nothing of this event applies.
  const endedMeanwhile = !subError && Array.isArray(updatedRows) && updatedRows.length === 0

  if (subError) {
    console.error("[stripe] subscription.updated: update failed:", subError.message)
  }

  // Its own statement, so a database without migration 527's column yet
  // (staging runs ahead of main on the shared database) loses only this flag.
  if (data.collectionPaused !== undefined) {
    const { error: pauseError } = await supabase
      .from("subscriptions")
      .update({ collection_paused: data.collectionPaused })
      .eq("stripe_subscription_id", data.subscriptionId)
    if (pauseError && !isMissingColumnError(pauseError)) {
      console.error("[stripe] subscription.updated: collection_paused update failed:", pauseError.message)
    }
  }

  // Update profile tier, storage, and period end — for a granted plan whose
  // subscription is paid up or retrying a renewal. Any other status (never
  // paid, expired, cancelled, paused, unpaid) leaves the account as it is.
  const keepsPaidTier = grantedPlan && !endedMeanwhile && PAID_TIER_STATUSES.has(data.status)
  if (keepsPaidTier) {
    const { error: profileError } = await supabase
      .from("profiles")
      .update({
        ...tierColumns(newTier, resetFrom),
        storage_limit_bytes: storageLimit,
        current_period_end: data.currentPeriodEnd,
        // Clear any stale cancellation marker — an updated/active subscription is
        // NOT "ended". Leaving this set let the canceled-user media reaper
        // (cleanup-service.ts) match a reactivated paying customer and delete
        // their entire media library 60 days later.
        subscription_ended_at: null,
      })
      .eq("id", userId)

    if (profileError) {
      console.error("[stripe] subscription.updated: profile update failed:", profileError.message)
    }
  }

  invalidateBalanceCache(userId)

  // Internal founder milestone alerts (fire-and-forget). Conversion fires only
  // on a genuine free→paid transition. The churn alert fires the moment the
  // user SCHEDULES cancellation (cancel_at_period_end false→true) — the
  // founder-relevant signal — not 30 days later at period end; keying on the
  // flip means a later unrelated `updated` (e.g. a payment-method change while
  // already scheduled) won't re-fire it. The immediate-cancel case is covered
  // by handleSubscriptionCanceled below (which skips anything already flagged).
  if (keepsPaidTier) void notifyPaidConversion(userId, oldTier, newTier)
  if (!lateForEnded && !existing.cancel_at_period_end && data.cancelAtPeriodEnd === true) {
    void notifyCancellation(userId, oldTier, true)
  }
}

// ── Subscription Canceled ────────────────────────────────────────

interface SubscriptionCanceledData {
  readonly subscriptionId: string
  readonly stripeCustomerId: string
  readonly currentPeriodEnd: string | null
  readonly metadata: Record<string, string> | null
}

export async function handleSubscriptionCanceled(
  data: SubscriptionCanceledData
): Promise<void> {
  const userId = await resolveUserId(data.stripeCustomerId, data.metadata)
  const now = new Date().toISOString()

  // Whether this cancellation was ALREADY announced to founders at schedule
  // time (the portal cancel_at_period_end flip, alerted from
  // subscription.updated). Read BEFORE the status overwrite below. A directly
  // deleted subscription (immediate cancel, no prior scheduled flip) has this
  // false/absent and IS announced at the end of this handler.
  const { data: preCancelSub } = await supabase
    .from("subscriptions")
    .select("cancel_at_period_end")
    .eq("stripe_subscription_id", data.subscriptionId)
    .single()
  const cancelAlreadyAnnounced = preCancelSub?.cancel_at_period_end === true

  // Update subscription status. Whether its plan was ever granted is read
  // from the row this write returns, not from an earlier read: once the row is
  // `canceled` no paid update can claim it any more, so this answer is final
  // (a claim that landed just before the write is seen here). A database
  // without the marker yet returns the row without it: granted, as before.
  // The write is deliberately NOT conditional on the row's current status:
  // a `subscription.updated` saying "canceled" can land first and mark the row
  // without ending the plan, and this event must still end it. A repeat is
  // made harmless below instead — by the account's tier, not the row.
  const cancelSubscription = (returning: string) =>
    supabase
      .from("subscriptions")
      .update({
        status: "canceled",
        canceled_at: now,
        updated_at: now,
      })
      .eq("stripe_subscription_id", data.subscriptionId)
      .select(returning)
  let { data: canceledRows, error: subError } = await cancelSubscription("plan_granted")
  const returnedWithoutMarker = isMissingColumnError(subError)
  if (returnedWithoutMarker) {
    ;({ data: canceledRows, error: subError } = await cancelSubscription("id"))
  }

  // Nothing written: Stripe delivers the event again.
  if (subError) {
    console.error("[stripe] subscription.canceled: update failed:", subError.message)
    throw new StripeEventRetryError(`cancelling ${data.subscriptionId} failed: ${subError.message}`)
  }
  let canceledRow = Array.isArray(canceledRows) ? (canceledRows[0] as GrantMarker | undefined) : undefined

  // The write was retried without returning the marker: a "no such column"
  // error names no column, so it does not prove the marker is the one
  // missing. The grant is decided from the marker all the same, read now
  // that the row is `canceled` (final, as above). Only a database that really
  // lacks the column reads as granted, as before; a read that fails is
  // retried (the cancel write above repeats harmlessly).
  if (returnedWithoutMarker && canceledRow) {
    const { data: marker, error: markerError } = await supabase
      .from("subscriptions")
      .select("plan_granted")
      .eq("stripe_subscription_id", data.subscriptionId)
      .maybeSingle()
    if (markerError && !isMissingColumnError(markerError)) {
      console.error("[stripe] subscription.canceled: reading the grant marker failed:", markerError.message)
      throw new StripeEventRetryError(`reading the grant marker of ${data.subscriptionId} failed: ${markerError.message}`)
    }
    if (!markerError && marker) canceledRow = marker as GrantMarker
  }

  if (!userId) {
    console.error("[stripe] subscription.canceled: cannot resolve userId for customer", data.stripeCustomerId)
    return
  }

  // A plan ends only where one was granted: a subscription row exists (the
  // grant is claimed by writing it) and it was paid. No row — an abandoned
  // Checkout whose unpaid insert failed — or never paid: the account stays as
  // it was, its tier, credits and storage, and no cancellation date.
  if (!canceledRow) {
    console.log(`[stripe] subscription.canceled: sub=${data.subscriptionId} user=${userId} has no stored subscription, account unchanged`)
    return
  }
  if (!planGranted(canceledRow)) {
    console.log(`[stripe] subscription.canceled: sub=${data.subscriptionId} user=${userId} was never paid, account unchanged`)
    return
  }

  // Another subscription still live (a late or redelivered delete for an old
  // subscription after a re-subscribe): its plan is the account's, untouched.
  // A subscription claimed but not yet given its live status counts too.
  const { data: otherLive, error: liveError } = await readLiveOrClaimedSubscriptions("stripe_subscription_id", (q) =>
    q.eq("user_id", userId).neq("stripe_subscription_id", data.subscriptionId),
  )
  if (liveError) {
    throw new StripeEventRetryError(`subscription.canceled: reading the live subscriptions of ${userId} failed: ${liveError.message}`)
  }
  if (Array.isArray(otherLive) && otherLive.length > 0) {
    console.log(`[stripe] subscription.canceled: sub=${data.subscriptionId} user=${userId} has another live subscription, account unchanged`)
    return
  }

  // The tier before downgrade is for the internal founder cancellation alert.
  const { data: tierRow } = await supabase
    .from("profiles")
    .select("subscription_tier")
    .eq("id", userId)
    .maybeSingle()
  const priorTier = (tierRow as { subscription_tier?: string | null } | null)?.subscription_tier ?? null

  // End the plan: the free tier and its storage floor, the plan's remaining
  // credits ended (ENDED_SUBSCRIPTION_CREDITS), top-ups untouched. An account
  // already on the free tier — the plan ended before, a redelivered event —
  // is left alone, so credits it gained since (a welcome grant claimed after
  // cancelling) are never touched. A failed read or write throws before
  // anything is written: Stripe delivers the event again.
  let ended: Awaited<ReturnType<typeof endPaidPlan>>
  try {
    ended = await endPaidPlan(userId, { subscription_ended_at: now })
  } catch (err) {
    throw new StripeEventRetryError(`subscription.canceled: ${(err as Error).message}`)
  }
  if (ended.status !== "ended") {
    const why = { "missing": "has no profile", "already-free": "already on the free tier", "live-subscription": "has a live subscription" }[ended.status]
    console.log(`[stripe] subscription.canceled: sub=${data.subscriptionId} user=${userId} ${why}, account unchanged`)
    return
  }

  invalidateBalanceCache(userId)

  // Audit log: what the write actually removed, and only when it removed something.
  if (ended.removed > 0) {
    await CreditsService.logTransaction({
      userId,
      amount: -ended.removed,
      creditType: "subscription",
      source: "expiry",
      description: `Subscription canceled: downgraded to free tier (plan credits ended)`,
      balanceAfter: ENDED_SUBSCRIPTION_CREDITS,
    })
  }

  console.log(
    `[stripe] subscription.canceled: sub=${data.subscriptionId} user=${userId} downgraded to free (plan credits ended: ${ended.removed} removed)`
  )

  // Internal founder milestone alert (fire-and-forget). Fires only when the
  // user was actually on a paid tier before this cancellation AND it wasn't
  // already announced at schedule time (avoids a duplicate 30 days later).
  if (!cancelAlreadyAnnounced) void notifyCancellation(userId, priorTier)
}

// ── Invoice Paid (credit renewal for subscriptions) ──────────────

interface InvoicePaidData {
  readonly invoiceId: string
  readonly subscriptionId: string
  readonly stripeCustomerId: string
  readonly amountPaid: number
  readonly metadata: Record<string, string> | null
  /** Stripe's `billing_reason`: `subscription_cycle` is a renewal, `subscription_update` a plan change. */
  readonly billingReason?: string | null
  /** The invoice's priced lines; read for a plan change only. */
  readonly lines?: readonly InvoicePriceLine[]
  /** The invoice's subscription-item lines; read for a renewal only. */
  readonly renewalLines?: readonly RenewalInvoiceLine[]
  /** When it was paid, in ms; a plan's first invoice that finds no subscription yet waits by it. */
  readonly paidAt?: number | null
}

/**
 * How long a plan's first invoice waits for its subscription. Stripe sends the
 * invoice and `customer.subscription.created` in no set order; until the
 * subscription is recorded, the first payment has no row to be written for.
 * Two days, inside the three Stripe keeps sending an event for, so an outage
 * of a day still ends with both events; past it, a subscription that was never
 * recorded is no longer waited for, and the night writes what is left
 * (first-payment-repair.ts).
 */
const FIRST_INVOICE_WAIT_MS = 48 * 3_600_000

export async function handleInvoicePaid(
  data: InvoicePaidData
): Promise<void> {
  const isRenewal = data.billingReason === "subscription_cycle"
  const isFirst = data.billingReason === "subscription_create"

  // Look up subscription to get tier info
  const { data: sub, error: subError } = await supabase
    .from("subscriptions")
    .select("tier, user_id")
    .eq("stripe_subscription_id", data.subscriptionId)
    .single()

  if (!sub) {
    // A renewal or a plan's first payment is not lost to a read that failed
    // (anything but "no such row"): nothing is written yet, so Stripe is asked
    // for the event again.
    if ((isRenewal || isFirst) && subError && subError.code !== "PGRST116") {
      throw new StripeEventRetryError(`reading the subscription of ${isRenewal ? "renewal" : "first"} invoice ${data.invoiceId} failed: ${subError.message}`)
    }
    // A plan's first invoice that came before its subscription was recorded:
    // its payment is written only here, so the event is asked for again.
    if (isFirst && data.paidAt != null && Date.now() - data.paidAt < FIRST_INVOICE_WAIT_MS) {
      throw new StripeEventRetryError(`the subscription of first invoice ${data.invoiceId} is not recorded yet`)
    }
    console.log("[stripe] invoice.paid: subscription not found, skipping", data.subscriptionId)
    return
  }

  // A renewal paid for: recorded, and its held credits released (or, for a
  // period never reset, granted) once, by one function whose transactions
  // row is its claim (subscription-renewal.ts).
  if (isRenewal) {
    await settlePaidRenewal({
      userId: sub.user_id,
      subscriptionId: data.subscriptionId,
      invoiceId: data.invoiceId,
      amountPaidCents: data.amountPaid,
      lines: data.renewalLines ?? [],
      storedTier: sub.tier ?? null,
    })
    return
  }

  // A second subscription granted nothing gets nothing from its invoices
  // either: no credits for a plan change made on it (that grant is keyed by
  // the account and the invoice, and does not read whether the subscription's
  // plan was ever granted), and no receipt of plan credits. A granted
  // subscription answers false at once.
  if (await refusedSubscriptionInvoice(sub.user_id, data.subscriptionId, data.invoiceId)) return

  // A plan change paid for: grant the gap it bought. The RPC writes this
  // invoice's transactions row itself — that row is its idempotency claim, so
  // the generic record below must not be written first.
  if (data.billingReason === "subscription_update") {
    await grantPaidPlanChange({
      userId: sub.user_id,
      invoiceId: data.invoiceId,
      lines: data.lines ?? [],
      amountPaidCents: data.amountPaid,
    })
    return
  }

  // Insert transaction record for tracking
  await insertTransaction({
    userId: sub.user_id,
    stripeTransactionId: data.invoiceId,
    type: "subscription",
    amountUsd: data.amountPaid / 100,
    creditsGranted: TIER_CREDITS[sub.tier] ?? 0,
    tier: sub.tier,
  })

  console.log(`[stripe] invoice.paid: user=${sub.user_id} tier=${sub.tier} invoice=${data.invoiceId}`)
}

// ── Transaction Completed (top-ups) ──────────────────────────────

interface TransactionCompletedData {
  readonly transactionId: string
  readonly stripeCustomerId: string | null
  readonly subscriptionId: string | null
  readonly lineItems: ReadonlyArray<{ priceId: string }>
  /** The whole amount paid, in cents, tax included. */
  readonly totalAmount: number
  /** The sales tax inside it, in cents: credits are sized on the rest. */
  readonly taxAmount?: number
  /** The currency it was paid in, as Stripe states it. */
  readonly currency?: string | null
  readonly metadata: Record<string, string> | null
}

export async function handleTransactionCompleted(
  data: TransactionCompletedData,
  log?: FastifyBaseLogger,
): Promise<void> {
  // Skip subscription-related transactions (handled by subscription events)
  if (data.subscriptionId) {
    console.log("[stripe] transaction.completed: subscription tx, skipping", data.transactionId)
    return
  }

  // Credits are sold, never given away by a discount: a purchase that settled
  // for nothing grants nothing (the webhook route refuses it first; this is
  // the same rule where the grant is sized).
  if (!(data.totalAmount > 0)) {
    console.warn("[stripe] transaction.completed: settled amount is 0, nothing granted", data.transactionId)
    return
  }

  // Find top-up price in line items
  let totalCredits = 0
  for (const item of data.lineItems) {
    const credits = getTopupCredits(item.priceId)
    if (credits) {
      totalCredits += credits
    }
  }

  // Fallback to the priceId seeded in checkout metadata. getSessionLineItems
  // swallows API errors (returns []), so a transient Stripe failure otherwise
  // granted the paying user ZERO credits with no retry (the webhook acks 200).
  // The idempotency claim below still prevents any double-grant.
  if (totalCredits === 0 && data.metadata?.topupPriceId) {
    totalCredits = getTopupCredits(data.metadata.topupPriceId) ?? 0
  }

  // Arbitrary-amount load (metadata kind="load"): size the grant from the
  // SETTLED amount through the rate function — metadata never sizes a grant,
  // and a tampered/mismatched amount fails loudly instead of granting.
  if (totalCredits === 0 && data.metadata?.kind === "load") {
    const beforeTax = data.totalAmount - (data.taxAmount ?? 0)
    if (beforeTax > 0 && beforeTax % 100 === 0) {
      try {
        totalCredits = creditsForPaid(beforeTax / 100, data.currency, data.metadata)
      } catch (err) {
        // Paid for, and this server cannot say what it buys: Stripe delivers it again once it can.
        if (err instanceof LoadCurrencyError) throw new StripeEventRetryError(`credit load ${data.transactionId}: ${err.message}`)
        console.error(
          "[stripe] transaction.completed: load amount rejected by rate function:",
          data.transactionId,
          err instanceof Error ? err.message : err
        )
      }
    } else {
      console.error(
        "[stripe] transaction.completed: load session with non-whole-dollar amount:",
        data.transactionId,
        beforeTax
      )
    }
  }

  if (totalCredits === 0) {
    console.log("[stripe] transaction.completed: no top-up items found", data.transactionId)
    return
  }

  // Resolve user
  const userId = data.stripeCustomerId
    ? await resolveUserId(data.stripeCustomerId, data.metadata)
    : data.metadata?.userId ?? null

  if (!userId) {
    console.error("[stripe] transaction.completed: cannot resolve userId for tx", data.transactionId)
    return
  }

  // Atomic idempotency + grant in ONE DB transaction (grant_topup_credits_idempotent,
  // migration 199). The transactions row (UNIQUE stripe_transaction_id) is the claim
  // AND add_topup_credits runs inside the same transaction, so:
  //   - a Stripe redelivery / manual replay can NEVER double-grant (ON CONFLICT
  //     short-circuits and the RPC returns false), and
  //   - a failure can NEVER leave a committed claim without the grant (both roll
  //     back together) — no permanent zero-credit, no compensating delete needed.
  // Returns true if it granted, false if the claim already existed (duplicate).
  const { data: granted, error: rpcError } = await retryCreditTransaction(() => supabase.rpc("grant_topup_credits_idempotent", {
    p_user_id: userId,
    p_credits: totalCredits,
    p_stripe_transaction_id: data.transactionId,
    p_amount_usd: data.totalAmount / 100, // Stripe amounts in cents
  }))

  if (rpcError) {
    // Nothing committed (claim + grant are atomic) — safe to leave for a Stripe
    // redelivery/replay, which will grant exactly once.
    console.error(
      "[stripe] transaction.completed: grant_topup_credits_idempotent failed:",
      data.transactionId,
      rpcError.message,
    )
    throw new StripeEventRetryError("Top-up funding could not be confirmed")
  }

  if (granted === false) {
    console.log(
      "[stripe] transaction.completed: already processed (idempotent), skipping",
      data.transactionId,
    )
    return
  }

  invalidateBalanceCache(userId)

  // The free-grant exit by purchase (unlockSignupGrantAfterPurchase above).
  await unlockSignupGrantAfterPurchase(userId, log)

  // First-purchase payg activation: lift the storage floor to 10 GB
  // (GREATEST semantics — never lowers an admin-raised limit; no-op for
  // subscribers, whose floor is write-managed by the subscription paths).
  await raiseStorageFloorOnActivation(userId)

  // Receipt link for the in-app ledger (Billing-UX) — best-effort, after the
  // grant so a Stripe hiccup can never block provisioning.
  void captureReceiptUrl(data.transactionId)

  console.log(`[stripe] transaction.completed: user=${userId} topup +${totalCredits} credits`)
}

/**
 * Store the charge's hosted receipt_url on the transactions row, keyed by
 * the PI id the grant used. Post-grant UPDATE by design (migration 313):
 * the grant RPC stays untouched and a failure here costs only the link.
 */
export async function captureReceiptUrl(piId: string): Promise<void> {
  try {
    const pi = await getStripe().paymentIntents.retrieve(piId, { expand: ["latest_charge"] })
    const charge = pi.latest_charge
    const receiptUrl =
      charge && typeof charge === "object" ? (charge.receipt_url ?? null) : null
    if (!receiptUrl) return
    await supabase
      .from("transactions")
      .update({ receipt_url: receiptUrl })
      .eq("stripe_transaction_id", piId)
  } catch (err) {
    console.error("[stripe] receipt-url capture failed:", piId, (err as Error).message)
  }
}

// ── Top-up Refund / Dispute Clawback (payg NET-lifetime, design §4.1a) ──

export interface TopupClawbackRefund {
  /** Stripe refund id (re_...) or dispute id (dp_...) — the idempotency key. */
  readonly refundId: string
  /** Refunded amount in cents for THIS refund/dispute (not cumulative). */
  readonly amountCents: number
}

export interface TopupClawbackData {
  /** The payment intent the original top-up claim was keyed by. */
  readonly paymentIntentId: string | null
  readonly refunds: readonly TopupClawbackRefund[]
}

/**
 * Claw back credits for a refunded/disputed top-up. Per refund/dispute id:
 * one idempotent `clawback_topup_credits` RPC call (claim row per id, both
 * pools clamped at zero — a fully-refunded user drops out of payg). Credits
 * are proportional to the refunded amount, so partial refunds claw partial
 * grants. Non-topup charges (subscription invoices) no-op here — the
 * transactions lookup only matches type='topup' claims.
 *
 * Admin comps are NOT reachable from this path: comps never write a
 * transactions claim, so there is nothing to claw and lifetime is untouched.
 */
export async function handleTopupClawback(data: TopupClawbackData): Promise<void> {
  if (!data.paymentIntentId || data.refunds.length === 0) return

  const { data: claim } = await supabase
    .from("transactions")
    .select("user_id, credits_granted, amount_usd")
    .eq("stripe_transaction_id", data.paymentIntentId)
    .eq("type", "topup")
    .single()

  if (!claim || !claim.user_id) {
    // Not a top-up we granted (e.g. a subscription invoice charge) — ignore.
    return
  }

  const grantedCredits = (claim.credits_granted as number) ?? 0
  const amountUsd = Number(claim.amount_usd ?? 0)
  if (grantedCredits <= 0 || amountUsd <= 0) return

  let clawedAny = false
  for (const refund of data.refunds) {
    const refundUsd = refund.amountCents / 100
    const credits = Math.min(
      grantedCredits,
      Math.max(1, Math.round((grantedCredits * refundUsd) / amountUsd))
    )
    const { data: clawed, error } = await supabase.rpc("clawback_topup_credits", {
      p_user_id: claim.user_id,
      p_refund_id: refund.refundId,
      p_credits: credits,
      p_amount_usd: refundUsd,
    })
    if (error) {
      console.error("[stripe] clawback_topup_credits failed:", refund.refundId, error.message)
      continue
    }
    if (clawed === true) {
      clawedAny = true
      console.log(
        `[stripe] clawback: user=${claim.user_id} refund=${refund.refundId} -${credits} credits`
      )
    }
  }

  if (clawedAny) {
    invalidateBalanceCache(claim.user_id as string)
    // NET lifetime may have hit zero — collapse the payg storage floor.
    await reapplyStorageFloorAfterClawback(claim.user_id as string)
  }
}

// ── Auto-Recharge PaymentIntent Handlers (design §5.2 step 4) ────

/**
 * payment_intent.succeeded for kind="auto_recharge" ONLY (checkout-created
 * PIs carry no such metadata and are granted by checkout.session.completed —
 * letting them in here would double-grant). The grant is sized from
 * `amount_received` through the load rate function — metadata never sizes a
 * grant — and claims idempotently by the PI id.
 */
export async function handleAutoRechargeSucceeded(
  data: {
    readonly piId: string
    readonly userId: string | null
    readonly amountReceivedCents: number
    /** The sales tax inside it, in cents, as this server charged it. */
    readonly taxCents?: number
    /** The currency it was paid in, as Stripe states it. */
    readonly currency?: string | null
  },
  log?: FastifyBaseLogger,
): Promise<void> {
  if (!data.userId) {
    console.error("[stripe] auto-recharge succeeded without userId metadata:", data.piId)
    return
  }
  const beforeTax = data.amountReceivedCents - (data.taxCents ?? 0)
  if (!(beforeTax > 0) || beforeTax % 100 !== 0) {
    console.error("[stripe] auto-recharge with non-whole-dollar amount:", data.piId, data.amountReceivedCents)
    return
  }
  let credits: number
  try {
    credits = creditsForPaid(beforeTax / 100, data.currency, LOAD_RATE_METADATA)
  } catch (err) {
    if (err instanceof LoadCurrencyError) throw new StripeEventRetryError(`auto-recharge ${data.piId}: ${err.message}`)
    console.error("[stripe] auto-recharge amount rejected by rate function:", data.piId, (err as Error).message)
    return
  }

  const { data: granted, error } = await retryCreditTransaction(() => supabase.rpc("grant_topup_credits_idempotent", {
    p_user_id: data.userId,
    p_credits: credits,
    p_stripe_transaction_id: data.piId,
    p_amount_usd: data.amountReceivedCents / 100,
  }))
  if (error) {
    console.error("[stripe] auto-recharge grant failed:", data.piId, error.message)
    throw new StripeEventRetryError("Auto-recharge funding could not be confirmed")
  }
  if (granted === false) {
    console.log("[stripe] auto-recharge already granted (idempotent):", data.piId)
    return
  }

  // A successful charge proves the card works again — clear the failure
  // streak so one old transient decline can't push a healthy config to the
  // auto-disable threshold.
  await supabase
    .from("profiles")
    .update({ auto_recharge_failure_count: 0 })
    .eq("id", data.userId)

  invalidateBalanceCache(data.userId)
  await unlockSignupGrantAfterPurchase(data.userId, log)
  await raiseStorageFloorOnActivation(data.userId)
  void captureReceiptUrl(data.piId)
  console.log(`[stripe] auto-recharge granted: user=${data.userId} +${credits} credits (${data.piId})`)
}

/** payment_intent.payment_failed for kind="auto_recharge": count the failure
 *  (auto-disables at 3 inside the RPC). The user-facing signal is the
 *  failure state on the billing page's auto-recharge card. */
export async function handleAutoRechargeFailed(data: {
  readonly userId: string | null
}): Promise<void> {
  if (!data.userId) return
  const { data: count, error } = await supabase.rpc("record_auto_recharge_failure", {
    p_user_id: data.userId,
  })
  if (error) {
    console.error("[stripe] auto-recharge failure recording failed:", data.userId, error.message)
    return
  }
  console.warn(`[stripe] auto-recharge payment failed: user=${data.userId} (failure #${count})`)
}
