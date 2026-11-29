import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import type { LocaleId } from "@nodaro/shared/i18n"
import { sendInternalError } from "../../lib/http-errors.js"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { callerKeyHash } from "../../routes/oauth-register.js"
import { grantedCreditsFigure, readFreeGrant, runSignupGrantClaim, settleWelcomeParts, type FreeGrantState } from "../billing/signup-grant.js"
import { readWelcomeParts, WELCOME_PARTS, type WelcomePart, type WelcomePartsState } from "../billing/welcome-parts.js"
import { SIGNUP_GRANTS_NOT_APPLICABLE, signupGrantsApply } from "../billing/free-grant-scope.js"
import { recordWelcomePopupLater, recordWelcomePopupShown, type WelcomePopupEvent } from "../billing/welcome-popup.js"
import { TIER_CREDITS } from "../billing/stripe-config.js"
import { consentLocaleField } from "../lib/consent-locale.js"
import { recordConsentGrant, recordMeasurementConsent } from "../lib/consent-record.js"
import { syncConsentRow } from "../lib/consent-loops-sync.js"
import { getWelcomeOfferConfig } from "../lib/welcome-offer-config.js"
import { clientAddress } from "../../lib/client-address.js"
import { signupCookieKey } from "../lib/signup-cookie.js"

/**
 * Welcome credits opt-in — the two writes behind the popup and the banner.
 *
 *   POST /v1/credits/welcome-offer/claim  "Yes, email me & add the credits"
 *   POST /v1/credits/welcome-offer/seen   the popup opened by itself, or "Maybe later"
 *
 * The claim is ONE atomic user action: record the marketing-email consent
 * (same helper the Settings toggle uses), then run the signup-grant claim
 * with the consent gate on. The abuse gate still decides granted / withheld
 * — consent is necessary, not sufficient — and an account already decided
 * (granted through the extension, or withheld) only has its consent recorded
 * and its consent-pending mark cleared.
 *
 * FIRST-PARTY BROWSER ONLY, like every consent route: a human choosing in a
 * browser is the legal record; an API token can never supply it. Every app
 * (app, studio, voice, recast) calls these with its own `sourceApp`.
 *
 * Cloud-only (registered under hasCredits()), dormant until an admin turns
 * `welcome_offer_enabled` on.
 *
 * On a deployment with a single payer both answer 409 `not_applicable` before
 * the offer's own switch is read (free-grant-scope.ts): the offer's credits
 * would land in a balance nothing spends, so not even its consent is recorded.
 */

const JWT_ONLY_MSG = "The welcome offer can only be answered from a first-party browser session"

/** A SHA-256 hex digest. Lowercase only: that is what crypto.subtle produces. */
const HEX64 = /^[0-9a-f]{64}$/

// Lenient by contract, per field (same reasoning as claim-signup-grant.ts):
// a fingerprint that is missing or malformed is stored as NULL and never a
// 400. The `sourceApp` slug grammar is the one attribution and consent use;
// `locale` is the interface language the yes was given in (an id we ship, else
// absent) and is recorded with the consent.
const fingerprint = z.string().regex(HEX64).optional().catch(undefined)
const claimBody = z.object({
  sourceApp: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().catch(undefined),
  locale: consentLocaleField,
  browserKey: fingerprint,
  deviceKey: fingerprint,
})

// The answers given, with the grant in parts (welcome-parts.ts). Not lenient:
// an answer nobody can read is refused, never taken for a yes to emails. A
// client that knows no parts sends none, and asked about emails only.
const partsField = z.array(z.enum(WELCOME_PARTS)).min(1).max(WELCOME_PARTS.length).optional()

function askedParts(body: unknown): WelcomePart[] | null {
  const given = typeof body === "object" && body !== null ? (body as { parts?: unknown }).parts : undefined
  const parsed = partsField.safeParse(given)
  if (!parsed.success) return null
  return [...new Set(parsed.data ?? ["email" as const])]
}

// Lenient by contract: only a known event is read. No body, an unknown event
// or a body that is not an object is "later", which is what every client
// released before showings were counted sends on any close, so their answer
// keeps its meaning (the popup does not open by itself again).
const seenBody = z.object({ event: z.enum(["shown", "later"]) })

export interface WelcomeOfferClaimResponse {
  consent: "granted"
  grant: FreeGrantState
  /** Credits: with the grant in parts, what this claim added; else the grant's figure. */
  credits: number
  /** Where each part stands now; only with the grant in parts. */
  parts?: WelcomePartsState
}

function requireBrowserUser(req: FastifyRequest, reply: FastifyReply): string | null {
  const userId = req.userId
  if (!userId) {
    reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    return null
  }
  if (rejectProgrammaticAuth(req, reply, JWT_ONLY_MSG)) return null
  return userId
}

async function invalidateBalance(userId: string): Promise<void> {
  // Lazy: `routes/credits.ts` pulls in the whole billing surface.
  const { invalidateBalanceCache } = await import("./credits.js")
  invalidateBalanceCache(userId)
}

/** Records each answer as its own consent; the first failure's message, or null. */
async function recordAnswers(
  userId: string,
  asked: readonly WelcomePart[],
  body: { sourceApp?: string; locale?: LocaleId },
  req: FastifyRequest,
): Promise<string | null> {
  const app = body.sourceApp ?? null
  const locale = body.locale ?? null
  if (asked.includes("email")) {
    const { error } = await recordConsentGrant(userId, app, locale, req.log)
    if (error) return error
  }
  if (asked.includes("measurement")) return (await recordMeasurementConsent(userId, true, app, locale, req.log)).error
  return null
}

export async function welcomeOfferRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/credits/welcome-offer/claim",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const userId = requireBrowserUser(req, reply)
      if (!userId) return
      if (!signupGrantsApply()) return reply.status(409).send(SIGNUP_GRANTS_NOT_APPLICABLE)

      const cfg = await getWelcomeOfferConfig()
      if (!cfg.enabled) {
        return reply.status(409).send({
          error: { code: "welcome_offer_disabled", message: "The welcome offer is not available right now" },
        })
      }

      // Lenient by contract: a body that is not even an object claims with
      // no fingerprints rather than failing the user's "yes".
      const parsed = claimBody.safeParse(req.body ?? {})
      const body = parsed.success ? parsed.data : {}
      const asked: WelcomePart[] | null = cfg.split ? askedParts(req.body) : ["email"]
      if (!asked) {
        return reply.status(400).send({ error: { code: "validation_error", message: "parts must name email, measurement or both" } })
      }

      try {
        const consentError = await recordAnswers(userId, asked, body, req)
        if (consentError) return sendInternalError(reply, req, new Error(consentError), "Failed to record consent")

        const grant = await readFreeGrant(userId)
        let state: FreeGrantState = grant?.state ?? "unclaimed"
        // Granted before this call (the extension lane, consent owed): name
        // what it was given — possibly an earlier, larger grant — the same
        // figure the balance's `welcomeOffer.credits` names for it.
        const alreadyGranted = state === "granted"
        let moved = 0
        if (state === "unclaimed") {
          const outcome = await runSignupGrantClaim(
            {
              userId,
              browserKey: body.browserKey ?? null,
              deviceKey: body.deviceKey ?? null,
              ipHash: callerKeyHash(req, { unknownScope: userId }),
              ipScheme: clientAddress(req) ? "client" : null,
              address: clientAddress(req),
              cookieKey: signupCookieKey(req, reply)?.key ?? null,
            },
            req.log,
            { requireConsent: true, ...(cfg.split ? { split: true } : {}) },
          )
          state = outcome.state
          moved = outcome.credits ?? 0
        } else if (cfg.split) {
          moved = await settleWelcomeParts(userId, req.log)
        }

        // The consent-pending mark and the popup state ride the cached
        // balance; the claim invalidates it only when credits moved.
        await invalidateBalance(userId)
        if (asked.includes("email")) void syncConsentRow(userId).catch(() => {})

        const parts = cfg.split ? await readWelcomeParts(userId, state) : null
        if (parts) {
          const response: WelcomeOfferClaimResponse = { consent: "granted", grant: state, credits: moved, parts }
          return response
        }
        const credits = alreadyGranted ? await grantedCreditsFigure(userId) : TIER_CREDITS.free
        const response: WelcomeOfferClaimResponse = { consent: "granted", grant: state, credits }
        return response
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to claim the welcome credits")
      }
    },
  )

  // What happened to the popup: `{ "event": "shown" }` when it opened by
  // itself, `{ "event": "later" }` on "Maybe later". A close without an answer
  // (×, Escape, a click outside) posts nothing. The rule the two feed is in
  // `welcome-popup-rule.ts`; the writes are idempotent.
  app.post(
    "/v1/credits/welcome-offer/seen",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const userId = requireBrowserUser(req, reply)
      if (!userId) return
      if (!signupGrantsApply()) return reply.status(409).send(SIGNUP_GRANTS_NOT_APPLICABLE)

      // Same gate as the claim: the columns exist only from migration 426, and
      // with the offer off there is no popup to have seen.
      const cfg = await getWelcomeOfferConfig()
      if (!cfg.enabled) {
        return reply.status(409).send({
          error: { code: "welcome_offer_disabled", message: "The welcome offer is not available right now" },
        })
      }

      const event: WelcomePopupEvent = seenBody.safeParse(req.body).data?.event ?? "later"
      try {
        const { error } = event === "shown" ? await (cfg.split ? recordWelcomePopupShown(userId, Date.now(), true) : recordWelcomePopupShown(userId)) : await recordWelcomePopupLater(userId)
        if (error) return sendInternalError(reply, req, new Error(error), "Failed to record the welcome popup")
        await invalidateBalance(userId)
        return { ok: true }
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to record the welcome popup")
      }
    },
  )
}
