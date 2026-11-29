import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../lib/supabase.js"
import { CreditsService } from "./credits.js"
import { TIER_CREDITS } from "./stripe-config.js"
import {
  countPurchases,
  evaluateSignupGrant,
  SIBLING_TAKEBACK_WINDOW_MS,
  siblingTakebackDue,
  withheldForKeylessOnly,
  type GrantDecision,
} from "./signup-grant-policy.js"
import { compareWithPluginGate } from "./signup-gate-seam.js"
import { signupGrantsApply } from "./free-grant-scope.js"
import { hasGrantedConsent } from "../lib/consent-record.js"
import { getWelcomeOfferConfig } from "../lib/welcome-offer-config.js"
import {
  addConsentedParts,
  claimPartsRpc,
  hasOpenPart,
  readConsentedParts,
  readWelcomeParts,
  recordedPartsCredits,
  type WelcomePart,
  type WelcomePartsState,
} from "./welcome-parts.js"
import { readWelcomePopupRow } from "./welcome-popup.js"
import { welcomePopupDue } from "./welcome-popup-rule.js"
import { isMissingColumnError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { neighbourhoodKey } from "../../lib/ip-address.js"
import { networkHash } from "../../lib/client-address.js"
import { isHostingAddress } from "../../lib/hosting-ranges.js"

/**
 * Free-credit abuse gate: the two state transitions, as service functions.
 *
 * `runSignupGrantClaim` is 'unclaimed' → 'granted' | 'withheld'. It has two
 * callers — the boot-time claim endpoint (arrives with fingerprints) and the
 * server-side fallback on the balance read (arrives with none: a cached
 * pre-gate bundle never calls the endpoint, and without this fallback such a
 * user would sit at zero credits forever). One implementation, so the two
 * can never disagree on what a claim means.
 *
 * `activateSignupGrant` is 'withheld' → 'granted'. Its callers are the card
 * activation endpoint and the admin restore action.
 *
 * Both write the ledger row only when the balance actually moved, and both
 * invalidate the balance cache so the next read shows the credits.
 *
 * On a deployment with a single payer no transition here moves a credit,
 * whoever calls it (`signupGrantsApply`, free-grant-scope.ts): each one
 * returns its "nothing moved" answer before it records, decides or writes
 * anything.
 */

// The state list lives in its own import-free module; re-exported here so
// every existing reader keeps importing it from the grant module.
import { FREE_GRANT_STATES, type FreeGrantState } from "./free-grant-states.js"
export { FREE_GRANT_STATES, type FreeGrantState }

export interface ClaimOutcome {
  state: FreeGrantState
  granted: boolean
  decision: GrantDecision | null
  /** True when the claim stopped at the consent gate: no decision was made,
   *  the account stays 'unclaimed' until marketing-email consent is granted. */
  consentRequired?: boolean
  /** Credits this claim moved. */
  credits?: number
}

/**
 * The welcome-credits opt-in, as seen by one claim. Both fields default to
 * false, which is the pre-426 behaviour: an unconditional claim with the
 * three-argument RPC call. The caller derives them from the request through
 * `welcomeClaimOptions` — never set them by hand at a call site.
 */
export interface ClaimOptions {
  /** Decide only once marketing-email consent is 'granted'; otherwise stay
   *  'unclaimed' and record nothing but a keyed observation. */
  requireConsent?: boolean
  /** With `requireConsent`: the grant comes in parts, one per consent given
   *  (welcome-parts.ts), and any one of them is enough to decide. */
  split?: boolean
  /** Extension exception: grant now and mark `welcome_consent_pending`, so
   *  the web apps block creation until consent is given somewhere. */
  markConsentPending?: boolean
}

/** Shape of one `claim_signup_grant` / `activate_signup_grant` row. */
interface TransitionRow {
  did_claim?: boolean
  did_activate?: boolean
  did_revoke?: boolean
  did_reinstate?: boolean
  old_credits?: number | null
  new_credits?: number | null
  state?: string | null
  refusal?: string | null
}

function firstRow(data: unknown): TransitionRow | null {
  return (Array.isArray(data) ? (data[0] as TransitionRow | undefined) : (data as TransitionRow | null)) ?? null
}

function asState(value: unknown, fallback: FreeGrantState): FreeGrantState {
  return (FREE_GRANT_STATES as readonly unknown[]).includes(value) ? (value as FreeGrantState) : fallback
}

/** Lazy: keeps the grant path free of a static billing import. */
async function invalidateBalance(userId: string): Promise<void> {
  const { invalidateBalanceCache } = await import("./balance-cache.js")
  invalidateBalanceCache(userId)
}

async function ledgerTopUp(
  userId: string,
  before: number,
  after: number,
  description: string,
): Promise<void> {
  if (after <= before) return
  await CreditsService.logTransaction({
    userId,
    amount: after - before,
    creditType: "subscription",
    source: "signup_grant",
    description,
    balanceAfter: after,
  })
  await invalidateBalance(userId)
}

/** The whole grant in one transaction: the offer off, the extension, or the offer before its parts. */
async function claimWhole(userId: string, withhold: boolean, options: ClaimOptions): Promise<TransitionRow | null> {
  const { data, error } = await supabase.rpc("claim_signup_grant", {
    p_user_id: userId,
    p_grant_amount: TIER_CREDITS.free,
    p_withhold: withhold,
    ...(options.requireConsent === true ? { p_require_consent: true } : {}),
    ...(options.markConsentPending === true ? { p_mark_consent_pending: true } : {}),
  })
  if (error) throw error
  return firstRow(data)
}

/**
 * Claim the grant for an 'unclaimed' account. The caller has verified the
 * state; a concurrent claim is resolved by the RPC's own lock.
 *
 * Signal recording is best-effort and the decision fails open, so the only
 * way out of here without a state is an RPC failure — which throws, and the
 * caller answers with a sanitized 500 (the next boot retries).
 */
export async function runSignupGrantClaim(
  params: {
    userId: string
    browserKey: string | null
    deviceKey: string | null
    ipHash: string
    /** 'client' when ipHash is a real client network (only those may become a
     *  network block); omitted/null for an unknown address. */
    ipScheme?: "client" | null
    /** The claim's client address (`clientAddress(req)`), null when unknown.
     *  Kept 60 days in `signup_addresses` (507) for measuring the network
     *  rules; its neighbourhood hash and hosting mark go on the signal row. */
    address?: string | null
    /** Hash of the browser's server-signed cookie id (`ee/lib/signup-cookie.ts`); null when the claim carried none. */
    cookieKey?: string | null
  },
  log: FastifyBaseLogger,
  options: ClaimOptions = {},
): Promise<ClaimOutcome> {
  // No signal row, no decision, no RPC: the account stays as the caller found it.
  if (!signupGrantsApply()) return { state: "unclaimed", granted: false, decision: null }
  const { userId, browserKey, deviceKey, ipHash } = params
  const ipScheme = params.ipScheme ?? null
  const address = params.address ?? null
  const neighbourhood = address ? neighbourhoodKey(address) : null
  const netKeyHash = neighbourhood ? networkHash(neighbourhood) : null
  const hosting = isHostingAddress(address)
  const cookieKey = params.cookieKey ?? null

  // Best-effort: a signal we failed to store is a worse observation, not a
  // reason to withhold credits from a legitimate signup.
  //
  // A keyed claim (the browser) may overwrite a keyless row (the fallback)
  // that happened to land first; a keyless claim never overwrites anything.
  // The keys are the observation worth keeping.
  const hasKeys = Boolean(browserKey || deviceKey)
  const recordSignals = async (): Promise<void> => {
    const row = { user_id: userId, browser_key: browserKey, device_key: deviceKey, ip_hash: ipHash, source: "claim" }
    const upsert = (values: Record<string, unknown>) =>
      supabase.from("signup_signals").upsert(values, { onConflict: "user_id,source", ignoreDuplicates: !hasKeys })
    // Newest columns first; a database that lacks one (staging runs ahead of
    // 458 / 507) keeps the observation without it rather than losing the row.
    // The cookie column (510) first; a database without it keeps the 507 row.
    let { error: signalError } = await upsert({ ...row, ip_scheme: ipScheme, net_key_hash: netKeyHash, hosting, ...(cookieKey ? { cookie_key: cookieKey } : {}) })
    if (signalError && cookieKey && isMissingColumnError(signalError)) ({ error: signalError } = await upsert({ ...row, ip_scheme: ipScheme, net_key_hash: netKeyHash, hosting }))
    if (signalError && isMissingColumnError(signalError)) ({ error: signalError } = await upsert({ ...row, ip_scheme: ipScheme }))
    if (signalError && isMissingColumnError(signalError)) ({ error: signalError } = await upsert(row))
    if (signalError) {
      log.warn({ err: signalError, userId }, "signup signal insert failed")
    }
    // The address itself, 60 days (507) — only a real client address, and
    // only once (the first claim's; the keyless poll never overwrites).
    if (address && ipScheme === "client") {
      try {
        const { error: addressError } = await supabase
          .from("signup_addresses")
          .upsert({ user_id: userId, address, hosting }, { onConflict: "user_id", ignoreDuplicates: true })
        if (addressError && !isMissingTableError(addressError)) log.warn({ err: addressError, userId }, "signup address insert failed")
      } catch (err) {
        log.warn({ err, userId }, "signup address insert threw")
      }
    }
  }

  // Welcome offer: OBSERVE at boot, DECIDE at consent. Without consent the
  // keyed boot claim still leaves its fingerprints (the corpus every later
  // signup is scored against) and stops; the keyless balance-poll fallback
  // writes nothing at all — it runs every 30 s and has nothing to add.
  const split = options.requireConsent === true && options.split === true
  const parts: WelcomePart[] = split ? await readConsentedParts(userId) : []
  if (options.requireConsent === true && !(split ? parts.length > 0 : await hasGrantedConsent(userId))) {
    if (hasKeys) {
      await recordSignals()
      // Once per boot claim (the keyless balance poll is silent): the answer
      // to "why is this account still unclaimed" lives in the log.
      log.info({ userId }, "signup grant: waiting for marketing-email consent")
    }
    return { state: "unclaimed", granted: false, decision: null, consentRequired: true }
  }

  await recordSignals()

  const decision = await evaluateSignupGrant({ userId, browserKey, deviceKey, ipHash, netKeyHash, hosting, cookieKey }, log)
  // Transition: the private plugin's gate is asked too and compared, never
  // obeyed, and never waited for (signup-gate-seam.ts). Best-effort, like
  // the signal writes.
  void compareWithPluginGate({ userId, browserKey, deviceKey, ipHash, netKeyHash, hosting, cookieKey }, decision, log)

  // The two new arguments travel ONLY when set: with the offer off this is
  // the pre-426 three-argument call, so a dev deploy running ahead of the
  // migration keeps working. The RPC re-checks consent inside the transaction.
  const row = split ? firstRow(await claimPartsRpc(userId, parts, decision.decision === "withheld")) : await claimWhole(userId, decision.decision === "withheld", options)
  const state = asState(row?.state, "unclaimed")

  // Record what was decided next to the signals it came from. Best-effort;
  // the profile state is the source of truth, this is what admin review reads.
  // Written only when THIS evaluation agrees with the state the row ended in:
  // a caller that lost the race to a differently-decided sibling must not
  // overwrite the winner's reasons with its own.
  if (decision.decision === state) {
    try {
      const { error } = await supabase
        .from("signup_signals")
        .update({ decision: state, reasons: decision.reasons, decided_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("source", "claim")
      if (error) log.warn({ err: error, userId }, "signup grant: decision write failed")
    } catch (err) {
      log.warn({ err, userId }, "signup grant: decision write threw")
    }
  }

  if (state === "withheld") {
    log.info({ userId, reasons: decision.reasons }, "signup grant withheld")
    await takeBackFromSiblings({ userId, browserKey, deviceKey, ipHash, reasons: decision.reasons }, log)
  }

  const before = Number(row?.old_credits ?? 0)
  const after = Number(row?.new_credits ?? 0)
  await ledgerTopUp(userId, before, after, "Free signup grant")

  return { state, granted: row?.did_claim === true, decision, credits: Math.max(0, after - before) }
}

/** The account's claim row, as the keyless retry and the balance notice read it. */
export async function readClaimSignal(
  userId: string,
): Promise<{ browserKey: string | null; deviceKey: string | null; reasons: string[]; decision: string | null } | null> {
  const { data, error } = await supabase
    .from("signup_signals")
    .select("browser_key, device_key, decision, reasons")
    .eq("user_id", userId)
    .eq("source", "claim")
    .maybeSingle()
  if (error || !data) return null
  const row = data as { browser_key?: string | null; device_key?: string | null; decision?: string | null; reasons?: unknown }
  return {
    browserKey: row.browser_key ?? null,
    deviceKey: row.device_key ?? null,
    decision: row.decision ?? null,
    reasons: Array.isArray(row.reasons) ? row.reasons.filter((r): r is string => typeof r === "string") : [],
  }
}

/**
 * 'withheld' → judged again, when the only thing against the account was
 * that its claim showed no browser and no device — and THIS claim shows them.
 *
 * The person whose privacy browser blocked the measurement is told to reload
 * in a regular one (the balance's `freeGrantNotice`); that reload is this
 * call. The keys are recorded on the row first (they are the observation the
 * corpus needs either way), then the whole decision runs afresh with them —
 * every rule, not only the keyless one — and a `granted` answer activates the
 * grant through the same RPC the purchase path uses. A row that already
 * carried keys, or was withheld for anything else, is left alone: the
 * one-shot decision stands and only a purchase or an admin moves it.
 */
export async function retryKeylessWithhold(
  params: { userId: string; browserKey: string | null; deviceKey: string | null; ipHash: string; address?: string | null; cookieKey?: string | null },
  log: FastifyBaseLogger,
): Promise<{ retried: boolean; state: FreeGrantState; activated: boolean; decision: GrantDecision | null }> {
  const { userId, browserKey, deviceKey, ipHash } = params
  if (!signupGrantsApply()) return { retried: false, state: "withheld", activated: false, decision: null }
  if (!browserKey && !deviceKey) return { retried: false, state: "withheld", activated: false, decision: null }
  const signal = await readClaimSignal(userId)
  if (!signal || signal.browserKey || signal.deviceKey || !withheldForKeylessOnly(signal.reasons)) {
    return { retried: false, state: "withheld", activated: false, decision: null }
  }
  // No consent gate here on purpose: a row only reaches 'withheld' through a
  // claim that already passed it (the RPC re-checks consent in its
  // transaction) or through the extension lane, which grants with the
  // consent marked as owed — the same lane's answer, keys or not.
  const address = params.address ?? null
  const neighbourhood = address ? neighbourhoodKey(address) : null
  const netKeyHash = neighbourhood ? networkHash(neighbourhood) : null
  const hosting = isHostingAddress(address)
  try {
    const { error } = await supabase
      .from("signup_signals")
      .update({ browser_key: browserKey, device_key: deviceKey })
      .eq("user_id", userId)
      .eq("source", "claim")
      .is("browser_key", null)
      .is("device_key", null)
    if (error) log.warn({ err: error, userId }, "signup grant: keyed retry could not record the keys")
  } catch (err) {
    log.warn({ err, userId }, "signup grant: keyed retry key write threw")
  }
  const decision = await evaluateSignupGrant({ userId, browserKey, deviceKey, ipHash, netKeyHash, hosting, cookieKey: params.cookieKey ?? null }, log)
  void compareWithPluginGate({ userId, browserKey, deviceKey, ipHash, netKeyHash, hosting, cookieKey: params.cookieKey ?? null }, decision, log)
  try {
    await supabase
      .from("signup_signals")
      .update({ decision: decision.decision, reasons: decision.reasons, decided_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("source", "claim")
  } catch (err) {
    log.warn({ err, userId }, "signup grant: keyed retry decision write threw")
  }
  if (decision.decision !== "granted") {
    log.info({ userId, reasons: decision.reasons }, "signup grant: keyed retry still withheld")
    await takeBackFromSiblings({ userId, browserKey, deviceKey, ipHash, reasons: decision.reasons }, log)
    return { retried: true, state: "withheld", activated: false, decision }
  }
  const out = await activateSignupGrant(userId, "Free signup grant")
  log.info({ userId, activated: out.activated }, "signup grant: keyed retry granted")
  return { retried: true, state: out.state, activated: out.activated, decision }
}

/** The words on the ledger line and the audit entry of a rule-6 take-back. */
export const SIBLING_TAKEBACK_REASON = "Taken back: a later account from the same device, browser or address was withheld"

/**
 * Rule 6 (`siblingTakebackDue`): a withhold for the same browser, device or
 * address is evidence against the EARLIER accounts that share it — the
 * first of the series, which looked new because nothing came before it.
 * Each sibling granted within the window that has never paid has its
 * unspent gift taken back through the admin RPC (which refuses a paid tier
 * itself) with an audit entry under no admin. Best-effort: a failure here
 * never fails the claim that triggered it. Returns the ids taken back.
 */
export async function takeBackFromSiblings(
  params: { userId: string; browserKey: string | null; deviceKey: string | null; ipHash: string; reasons: readonly string[] },
  log: FastifyBaseLogger,
): Promise<string[]> {
  if (!siblingTakebackDue(params.reasons)) return []
  const links = [
    params.browserKey ? `browser_key.eq.${params.browserKey}` : null,
    params.deviceKey ? `device_key.eq.${params.deviceKey}` : null,
    `ip_hash.eq.${params.ipHash}`,
  ].filter((f): f is string => f !== null)
  const taken: string[] = []
  try {
    const since = new Date(Date.now() - SIBLING_TAKEBACK_WINDOW_MS).toISOString()
    const { data, error } = await supabase
      .from("signup_signals")
      .select("user_id")
      .eq("source", "claim")
      .eq("decision", "granted")
      .neq("user_id", params.userId)
      .gte("decided_at", since)
      .or(links.join(","))
    if (error) {
      log.warn({ err: error, userId: params.userId }, "signup grant: sibling take-back read failed")
      return []
    }
    const siblings = [...new Set(((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id))]
    // One sibling at a time: a failure on one (a read, the RPC) is logged and
    // the rest are still taken back.
    for (const sibling of siblings) {
      try {
        if ((await countPurchases(sibling, log)) > 0) continue
        const out = await revokeSignupGrant(sibling, null)
        if (!out.changed) continue
        taken.push(sibling)
        await supabase.from("admin_actions").insert({
          admin_user_id: null,
          action: "free_grant_revoke",
          target_type: "user",
          target_id: sibling,
          reason: SIBLING_TAKEBACK_REASON,
          payload: { by: "rule-6", laterAccount: params.userId, reasons: params.reasons, credits: out.credits },
        })
        log.info({ userId: params.userId, sibling, credits: out.credits }, "signup grant: sibling's gift taken back")
      } catch (err) {
        log.warn({ err, userId: params.userId, sibling }, "signup grant: sibling take-back failed for one account")
      }
    }
  } catch (err) {
    log.warn({ err, userId: params.userId }, "signup grant: sibling take-back threw")
  }
  return taken
}

/** The parts' credits while the grant comes in parts; null otherwise. A failed read throws: an activation must not pay a guess. */
async function activationCredits(userId: string): Promise<number | null> {
  return (await getWelcomeOfferConfig()).split ? recordedPartsCredits(userId) : null
}

/** A consent recorded after the grant was decided pays its part (welcome-parts.ts). Off unless the grant comes in parts. */
export async function settleWelcomeParts(userId: string, log: FastifyBaseLogger): Promise<number> {
  if (!signupGrantsApply() || !(await getWelcomeOfferConfig()).split) return 0
  return addConsentedParts(userId, await readFreeGrantState(userId), (before, after) => ledgerTopUp(userId, before, after, "Free signup grant"), log)
}

/** 'withheld' → 'granted'. Returns false when the account was not withheld. */
export async function activateSignupGrant(
  userId: string,
  description: string,
): Promise<{ activated: boolean; state: FreeGrantState }> {
  // Nothing activated; the state reported is the one the account was left in.
  if (!signupGrantsApply()) return { activated: false, state: (await readFreeGrantState(userId)) ?? "withheld" }
  // An account withheld on its parts is paid the parts it answered; any other, the whole grant.
  const amount = (await activationCredits(userId)) ?? TIER_CREDITS.free
  const { data, error } = await supabase.rpc("activate_signup_grant", {
    p_user_id: userId,
    p_grant_amount: amount,
  })
  if (error) throw error

  const row = firstRow(data)
  await ledgerTopUp(userId, Number(row?.old_credits ?? 0), Number(row?.new_credits ?? 0), description)

  return { activated: row?.did_activate === true, state: asState(row?.state, "withheld") }
}

/**
 * The exit from 'withheld', for the user: a SETTLED purchase.
 *
 * Called by the Stripe webhook after a fresh top-up or auto-recharge grant —
 * and only then: provision-credits.ts gates the call on the idempotent grant
 * RPC's own "granted" answer, so a redelivered or failed grant never re-opens
 * a grant an admin has since taken back. Money moved from a real payment
 * method is the evidence the device and network rules were a proxy for. The
 * previous exit saved a card at $0 and read its fingerprint as "a person we
 * have not seen"; virtual cards made a fresh fingerprint free to mint, so it
 * is gone.
 *
 * Only 'withheld' moves. 'unclaimed' is left to the claim, which reads the
 * purchase itself (`countPurchases`) and grants; 'revoked' is an admin's
 * decision and stays. Never throws: the purchase that triggered it is already
 * granted, and nothing here may fail it — the caller logs the outcome.
 */
export async function activateSignupGrantOnPurchase(
  userId: string,
): Promise<{ activated: boolean; state: FreeGrantState | null }> {
  // A purchase on a deployment with a single payer releases no free grant.
  if (!signupGrantsApply()) return { activated: false, state: null }
  let state: FreeGrantState | null = null
  try {
    state = await readFreeGrantState(userId)
    if (state !== "withheld") return { activated: false, state }
    const result = await activateSignupGrant(userId, "Free signup grant (activated by first purchase)")
    return { activated: result.activated, state: result.state }
  } catch {
    return { activated: false, state }
  }
}

/**
 * Why a take-back or a restore moved nothing: the RPC's own words (migration
 * 458), plus `not_applicable` — a restore on a deployment with a single payer,
 * refused here before any RPC (free-grant-scope.ts).
 */
export type GrantChangeRefusal =
  | "not_found"
  | "not_revocable"
  | "not_revoked"
  | "paid_account"
  | "reservations_open"
  | "not_applicable"

export interface GrantChangeOutcome {
  changed: boolean
  /** The state the account is in afterwards (or was left in), null when it does not exist. */
  state: FreeGrantState | null
  /** Credits the change moved: removed by a take-back, returned by a restore. */
  credits: number
  refusal: GrantChangeRefusal | null
}

function asRefusal(value: unknown): GrantChangeRefusal {
  return value === "not_revocable" || value === "not_revoked" || value === "paid_account" || value === "reservations_open"
    ? value
    : "not_found"
}

/**
 * The grant of an account created before the signup ledger existed
 * (`SIGNUP_GRANT_LEDGER_SINCE`): it was paid by the signup column default,
 * 1,500 in today's credits, and no `signup_grant` line was written for it.
 * A recorded grant always wins over this figure.
 */
export const UNRECORDED_SIGNUP_GRANT = 1500

/**
 * When the signup ledger began. Migrations 365/366 — the claim path, which
 * writes a `signup_grant` line for every grant it pays — reached production
 * with the push to main at this instant. An account created before it was
 * paid by the signup column default and has no ledger line; one created after
 * it was paid by the claim path, which records what it paid, so a missing
 * line there is a failed best-effort write, not an older grant. An account
 * created in the minutes between that push and the migrations applying reads
 * as "after": the take-back can only remove less for it, never more.
 */
export const SIGNUP_GRANT_LEDGER_SINCE = new Date("2026-09-01T20:17:34Z")

/** Was this account created before the signup ledger existed? Unknown → no. */
export function createdBeforeSignupLedger(createdAt: Date | null): boolean {
  return createdAt !== null && !Number.isNaN(createdAt.getTime()) && createdAt.getTime() < SIGNUP_GRANT_LEDGER_SINCE.getTime()
}

/**
 * What this account was actually given as its free grant: the sum of its
 * `signup_grant` ledger lines (`ledgerTopUp` writes one on the claim or the
 * activation that moved credits, with the amount that moved). Null when the
 * account has none. Throws on a failed read — a caller moving credits must
 * not guess the amount.
 *
 * The grant amount changes over time (1,500, then 300 since migration 652),
 * so this — never `TIER_CREDITS.free` — is what a take-back removes and what
 * an account is told it was given.
 */
export async function readRecordedSignupGrant(userId: string): Promise<number | null> {
  const { data, error } = await supabase
    .from("credit_transactions")
    .select("amount")
    .eq("user_id", userId)
    .eq("source", "signup_grant")
  if (error) throw error
  const total = ((data ?? []) as Array<{ amount?: unknown }>)
    .map((row) => Number(row.amount))
    .filter((amount) => Number.isFinite(amount) && amount > 0)
    .reduce((sum, amount) => sum + amount, 0)
  return total > 0 ? total : null
}

/**
 * The figure to NAME to an account that already has its grant ("Your N
 * credits are active"): what it was given, which can be an earlier, larger
 * grant. Today's figure when there is no record or the read fails — this only
 * labels, it never moves credits, so it does not throw.
 */
export async function grantedCreditsFigure(userId: string): Promise<number> {
  try {
    return (await readRecordedSignupGrant(userId)) ?? TIER_CREDITS.free
  } catch {
    return TIER_CREDITS.free
  }
}

/**
 * The amount a take-back passes to `revoke_signup_grant`, which removes
 * LEAST(balance, amount) from a granted account and nothing from a withheld
 * one:
 *  - withheld: it was given nothing and loses nothing whatever is passed, so
 *    the ledger is not read (a failed read never blocks its take-back);
 *  - a recorded grant: what the ledger says it was given;
 *  - no record, created before the ledger existed: `UNRECORDED_SIGNUP_GRANT`;
 *  - no record otherwise (a failed best-effort ledger write, or a creation
 *    date the profile does not carry): today's figure, so the take-back never
 *    removes more than a grant made now.
 * Throws — and nothing moves — when the profile or the ledger cannot be read:
 * a guessed amount would mark the account revoked for good while it keeps
 * part of its grant. No such profile: a positive amount, and the RPC answers
 * `not_found` itself.
 */
export async function signupGrantToTakeBack(userId: string): Promise<number> {
  const { data, error } = await supabase.from("profiles").select("free_grant_state, created_at").eq("id", userId).maybeSingle()
  if (error) throw error
  if (!data) return TIER_CREDITS.free
  const row = data as { free_grant_state?: unknown; created_at?: unknown }
  if (row.free_grant_state === "withheld") return TIER_CREDITS.free
  const recorded = await readRecordedSignupGrant(userId)
  if (recorded !== null) return recorded
  const createdAt = typeof row.created_at === "string" ? new Date(row.created_at) : null
  return createdBeforeSignupLedger(createdAt) ? UNRECORDED_SIGNUP_GRANT : TIER_CREDITS.free
}

/**
 * 'granted' | 'withheld' → 'revoked': an admin takes the free grant back.
 *
 * Removes what is left of the grant (never purchased top-ups) and closes the
 * card-activation path; refused, moving nothing, for a paid or ever-subscribed
 * account and while a reservation is still open (its refund would hand the
 * credits back). The ledger line carries the amount ACTUALLY removed — its
 * description is user-visible (/v1/billing/transactions), so it stays neutral.
 *
 * The RPC removes LEAST(balance, the amount passed), so the amount passed is
 * what THIS account was given (`signupGrantToTakeBack`), not today's grant
 * figure: an account granted 1,500 before the grant became 300 still loses
 * what is left of its 1,500, and one granted 300 never loses more than 300.
 */
/** `adminUserId` null = the platform's own rule (rule 6), recorded under no admin. */
export async function revokeSignupGrant(userId: string, adminUserId: string | null): Promise<GrantChangeOutcome> {
  const granted = await signupGrantToTakeBack(userId)
  const { data, error } = await supabase.rpc("revoke_signup_grant", {
    p_user_id: userId,
    p_grant_amount: granted,
    p_admin_id: adminUserId,
  })
  if (error) throw error
  const row = firstRow(data)
  if (row?.did_revoke !== true) {
    return { changed: false, state: row?.state ? asState(row.state, "unclaimed") : null, credits: 0, refusal: asRefusal(row?.refusal) }
  }
  const before = Number(row.old_credits ?? 0)
  const after = Number(row.new_credits ?? 0)
  if (after < before) {
    await CreditsService.logTransaction({
      userId,
      amount: after - before,
      creditType: "subscription",
      source: "admin_adjustment",
      description: adminUserId ? "Free credits removed" : SIBLING_TAKEBACK_REASON,
      adminUserId: adminUserId ?? undefined,
      balanceAfter: after,
    })
  }
  await invalidateBalance(userId)
  return { changed: true, state: "revoked", credits: before - after, refusal: null }
}

/** 'revoked' → the state it was taken from, with exactly the credits removed. */
export async function reinstateSignupGrant(userId: string, adminUserId: string): Promise<GrantChangeOutcome> {
  if (!signupGrantsApply()) {
    return { changed: false, state: await readFreeGrantState(userId), credits: 0, refusal: "not_applicable" }
  }
  const { data, error } = await supabase.rpc("reinstate_signup_grant", { p_user_id: userId })
  if (error) throw error
  const row = firstRow(data)
  if (row?.did_reinstate !== true) {
    return { changed: false, state: row?.state ? asState(row.state, "unclaimed") : null, credits: 0, refusal: asRefusal(row?.refusal) }
  }
  const before = Number(row.old_credits ?? 0)
  const after = Number(row.new_credits ?? 0)
  if (after > before) {
    await CreditsService.logTransaction({
      userId,
      amount: after - before,
      creditType: "subscription",
      source: "admin_adjustment",
      description: "Free credits restored",
      adminUserId,
      balanceAfter: after,
    })
  }
  await invalidateBalance(userId)
  return { changed: true, state: asState(row.state, "granted"), credits: after - before, refusal: null }
}

/** The account's current grant state, or null when the read fails. */
export async function readFreeGrantState(userId: string): Promise<FreeGrantState | null> {
  return (await readFreeGrant(userId))?.state ?? null
}

/**
 * The welcome-offer state, for the balance payload and the consent block. Read
 * ONLY while the offer is on (the callers check), so `popupDue` is decided with
 * the offer on. A failed read is `null`, never a throw.
 *
 * `popupDue` is the rule in `welcome-popup-rule.ts`. `popupSeen` is kept for
 * clients released before it, which open the pop-up while it is false: it is
 * `!popupDue`. Until migration 653's columns exist the pop-up keeps the rule
 * it had before them (shown once, never again), and `popupSeen` reads
 * `welcome_offer_seen_at` exactly as it did.
 */
export async function readWelcomeOfferState(
  userId: string,
  now: number = Date.now(),
  split = false,
): Promise<{ popupDue: boolean; popupSeen: boolean; consentPending: boolean; parts?: WelcomePartsState } | null> {
  try {
    const row = await readWelcomePopupRow(userId)
    if (!row) return null
    const parts = split ? await readWelcomeParts(userId, row.grantState) : null
    const popupDue = welcomePopupDue({ offerOn: true, grantState: row.grantState, openPart: hasOpenPart(parts), record: row.record }, now)
    return {
      popupDue,
      popupSeen: row.record.showings === null ? row.record.seenAt !== null : !popupDue,
      consentPending: row.consentPending,
      ...(parts ? { parts } : {}),
    }
  } catch {
    return null
  }
}

/** State plus the profile's age — the fallback claim needs both. */
export async function readFreeGrant(
  userId: string,
): Promise<{ state: FreeGrantState; createdAt: Date | null } | null> {
  const { data, error } = await supabase.from("profiles").select("free_grant_state, created_at").eq("id", userId).single()
  if (error || !data) return null
  const row = data as { free_grant_state?: unknown; created_at?: unknown }
  const createdAt = typeof row.created_at === "string" ? new Date(row.created_at) : null
  return { state: asState(row.free_grant_state, "unclaimed"), createdAt }
}

/**
 * How long the balance-read fallback leaves a fresh account to the browser.
 * The boot-time claim carries the fingerprints; the fallback carries none.
 * If the fallback claimed first — and the balance read fires before the
 * fingerprint agent finishes — every account would be decided keyless. Two
 * minutes is generous against a 3 s fingerprint deadline, and a stale
 * bundle that never claims is picked up on the next balance poll after it.
 */
export const FALLBACK_CLAIM_GRACE_MS = 2 * 60 * 1000

export function fallbackClaimDue(createdAt: Date | null, now = Date.now()): boolean {
  // Unknown age: assume it is not fresh — the only cost of being wrong here is
  // a keyless decision, and the only cost of never claiming is zero credits.
  if (!createdAt || Number.isNaN(createdAt.getTime())) return true
  return now - createdAt.getTime() >= FALLBACK_CLAIM_GRACE_MS
}


/**
 * Is this balance read coming from a page OTHER than our own SPA?
 *
 * WHY it decides the grace: the keyed claim (POST /v1/credits/claim-signup-grant,
 * the only caller that carries browser/device fingerprints) ships in the
 * app.nodaro.ai SPA bundle alone. Every other browser surface — the thin
 * clients (studio / person / recast / voice), the browser extension — has no
 * claim call, and a cross-origin page could not send the fingerprints anyway.
 * For those, waiting out FALLBACK_CLAIM_GRACE_MS buys nothing: no keyed claim
 * is ever coming, and a user who signs up there and leaves inside two minutes
 * sits at zero credits (incident 2026-09-02, a recast signup gone after 43 s).
 *
 * HOW the SPA is recognized: a same-origin GET carries no Origin header at
 * all, and a same-origin POST carries our own — PUBLIC_URL, the Host header,
 * or the first X-Forwarded-Host hop. The localhost dev origins are the SPA on
 * Vite, which does send the keyed claim. Anything else IS another page.
 *
 * WHAT A FORGED HEADER BUYS, stated plainly: Origin is caller-supplied, so a
 * curl can claim "foreign" and skip the grace. That skips exactly what a
 * caller already skips today by not running the SPA at all — the grace was
 * never a defence against a client that controls its own requests; it exists
 * so the HONEST SPA population's fingerprints land before the keyless
 * fallback decides. An allowlist of published origins would not change that
 * (those names are just as forgeable) and would silently turn the fix off for
 * any surface the operator forgot to list, so there is deliberately none.
 *
 * An opaque ("null"), unparseable or hostless Origin cannot come from a page
 * we can reason about; it keeps today's behaviour (the grace) rather than
 * deciding anything on garbage.
 *
 * Pure on purpose — headers and PUBLIC_URL come in as arguments, so this
 * stays unit-testable next to `fallbackClaimDue`.
 */
export function isForeignOrigin(input: {
  origin: string | undefined
  publicUrl: string
  host: string | undefined
  forwardedHost?: string | undefined
}): boolean {
  const origin = input.origin?.trim()
  // No Origin at all: a same-origin browser GET, or a non-browser client.
  if (!origin) return false

  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (!url.host) return false

  const originHost = url.host.toLowerCase()
  const originHostname = url.hostname.toLowerCase()

  // Dev: the SPA runs on Vite (5173) / the proxy (3000) while the API answers
  // on another port, so it never matches the Host header. It is still the SPA,
  // and it does send the keyed claim — keep the grace.
  if (originHostname === "localhost" || originHostname === "127.0.0.1" || originHostname === "[::1]") return false

  // Our own front door, by any of the three names a request can carry it under.
  const ownHosts: string[] = []
  if (input.publicUrl) {
    try {
      ownHosts.push(new URL(input.publicUrl).host.toLowerCase())
    } catch {
      // An unparseable PUBLIC_URL is a config problem, not an origin verdict.
    }
  }
  if (input.host) ownHosts.push(input.host.trim().toLowerCase())
  // Only the FIRST hop is the host the client actually asked for.
  if (input.forwardedHost) {
    const firstHop = input.forwardedHost.split(",")[0]?.trim().toLowerCase()
    if (firstHop) ownHosts.push(firstHop)
  }
  for (const own of ownHosts) {
    if (!own) continue
    if (own === originHost) return false
    // A Host header may carry a port the origin omits (`app.nodaro.ai:443`).
    // Only when the origin states no explicit port is the bare host equal.
    if (url.port === "" && stripPort(own) === originHostname) return false
  }

  return true
}

/** `example.com:8080` → `example.com`; `[::1]:8080` → `[::1]`. */
function stripPort(hostValue: string): string {
  if (hostValue.startsWith("[")) {
    const end = hostValue.indexOf("]")
    return end === -1 ? hostValue : hostValue.slice(0, end + 1)
  }
  const colon = hostValue.indexOf(":")
  return colon === -1 ? hostValue : hostValue.slice(0, colon)
}
