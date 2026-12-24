import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { callerKeyHash } from "../../routes/oauth-register.js"
import { grantedCreditsFigure, readFreeGrant, runSignupGrantClaim, type FreeGrantState } from "../billing/signup-grant.js"
import { SIGNUP_GRANTS_NOT_APPLICABLE, signupGrantsEnabled } from "../billing/free-grant-scope.js"
import { readWelcomePopupAnswered, recordWelcomePopupLater, recordWelcomePopupShown, type WelcomePopupEvent } from "../billing/welcome-popup.js"
import { TIER_CREDITS } from "../billing/stripe-config.js"
import { consentLocaleField } from "../lib/consent-locale.js"
import { recordCheckboxConsentGrant, recordConsentGrant, type ConsentGrantSource } from "../lib/consent-record.js"
import { emailDefaultOf } from "../lib/consent-region.js"
import { getEmailOptInConfig } from "../lib/email-optin-config.js"
import { syncConsentRow } from "../lib/consent-loops-sync.js"
import { getWelcomeOfferConfig } from "../lib/welcome-offer-config.js"
import { clientAddress, clientCountry, clientRegionCode } from "../../lib/client-address.js"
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

// The credits once came in two parts (product emails, measurement cookies), and
// a page loaded then may still name the answers it asked for. Only a list that
// names email is a yes to email; any other is refused, never taken for one.
function namesPartsWithoutEmail(body: unknown): boolean {
  if (typeof body !== "object" || body === null || !Object.hasOwn(body, "parts")) return false
  const parts = (body as { parts?: unknown }).parts
  return !(Array.isArray(parts) && parts.includes("email"))
}

// Where the yes came from, when a client says: the sign-in window's "email me"
// box, and whether it was ticked when the window opened. Strict, unlike the
// fields above: how a consent was given is part of its record, so a `source`
// it cannot read, or a `preTicked` without one, is refused rather than taken
// for a plain yes.
const checkboxBody = z.object({ source: z.literal("sign-in-checkbox"), preTicked: z.boolean() })

function checkboxOf(body: unknown): { ok: true; checkbox: ConsentGrantSource | null } | { ok: false } {
  if (typeof body !== "object" || body === null) return { ok: true, checkbox: null }
  if (!Object.hasOwn(body, "source")) return Object.hasOwn(body, "preTicked") ? { ok: false } : { ok: true, checkbox: null }
  const parsed = checkboxBody.safeParse(body)
  return parsed.success ? { ok: true, checkbox: { source: parsed.data.source, preTicked: parsed.data.preTicked } } : { ok: false }
}

/**
 * Whether the box may start ticked for this request's place (the same answer
 * `GET /v1/consent/region` gives). A list that cannot be read is "no".
 */
async function mayStartTicked(req: FastifyRequest): Promise<boolean> {
  try {
    return emailDefaultOf(clientCountry(req), clientRegionCode(req), (await getEmailOptInConfig()).offCountries) === "on"
  } catch {
    return false
  }
}

// Lenient by contract: only a known event is read. No body, an unknown event
// or a body that is not an object is "later", which is what every client
// released before showings were counted sends on any close, so their answer
// keeps its meaning (the popup does not open by itself again).
const seenBody = z.object({ event: z.enum(["shown", "later"]) })

export interface WelcomeOfferClaimResponse {
  /** "unchanged": a box in the sign-in window met an earlier answer about email; nothing was recorded or claimed. */
  consent: "granted" | "unchanged"
  grant: FreeGrantState
  credits: number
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

export async function welcomeOfferRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/credits/welcome-offer/claim",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const userId = requireBrowserUser(req, reply)
      if (!userId) return
      if (!(await signupGrantsEnabled())) return reply.status(409).send(SIGNUP_GRANTS_NOT_APPLICABLE)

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
      if (namesPartsWithoutEmail(req.body)) {
        return reply.status(400).send({ error: { code: "validation_error", message: "The welcome credits are for a yes to product emails" } })
      }
      const from = checkboxOf(req.body)
      if (!from.ok) {
        return reply.status(400).send({ error: { code: "validation_error", message: "source must be \"sign-in-checkbox\" with a boolean preTicked" } })
      }
      const { checkbox } = from

      /** Nothing recorded, nothing claimed: where the account stands. */
      const unchanged = async (why: string): Promise<WelcomeOfferClaimResponse> => {
        req.log.info({ userId, why }, "welcome offer: the sign-in checkbox's yes was not taken; nothing recorded")
        const before = await readFreeGrant(userId)
        const grant: FreeGrantState = before?.state ?? "unclaimed"
        const credits = grant === "granted" ? await grantedCreditsFigure(userId) : TIER_CREDITS.free
        return { consent: "unchanged", grant, credits }
      }

      try {
        const app = body.sourceApp ?? null
        const locale = body.locale ?? null
        let recorded = true
        if (checkbox) {
          // A box found ticked is a yes only where it may start ticked.
          if (checkbox.preTicked && !(await mayStartTicked(req))) return await unchanged("pre-ticked where the box starts unticked")
          // Never a person who already answered about email: "Maybe later" on
          // the pop-up is read first; a decline or withdrawal is decided by the
          // write itself, so one written meanwhile still wins.
          if (await readWelcomePopupAnswered(userId)) return await unchanged("the welcome popup was answered")
          const written = await recordCheckboxConsentGrant(userId, app, locale, checkbox, req.log)
          if (written.error) return sendInternalError(reply, req, new Error(written.error), "Failed to record consent")
          if (written.outcome === "refused") return await unchanged("product emails declined or withdrawn")
          // "kept": a yes already on record keeps its own account of how it was given.
          recorded = written.outcome === "recorded"
        } else {
          const consent = await recordConsentGrant(userId, app, locale, req.log)
          if (consent.error) {
            return sendInternalError(reply, req, new Error(consent.error), "Failed to record consent")
          }
        }

        const grant = await readFreeGrant(userId)
        let state: FreeGrantState = grant?.state ?? "unclaimed"
        // Granted before this call (the extension lane, consent owed): name
        // what it was given — possibly an earlier, larger grant — the same
        // figure the balance's `welcomeOffer.credits` names for it.
        const alreadyGranted = state === "granted"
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
            { requireConsent: true },
          )
          state = outcome.state
        }

        // The consent-pending mark and the popup state ride the cached
        // balance; the claim invalidates it only when credits moved.
        await invalidateBalance(userId)
        if (recorded) void syncConsentRow(userId).catch(() => {})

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
      if (!(await signupGrantsEnabled())) return reply.status(409).send(SIGNUP_GRANTS_NOT_APPLICABLE)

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
        const { error } = event === "shown" ? await recordWelcomePopupShown(userId) : await recordWelcomePopupLater(userId)
        if (error) return sendInternalError(reply, req, new Error(error), "Failed to record the welcome popup")
        await invalidateBalance(userId)
        return { ok: true }
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to record the welcome popup")
      }
    },
  )
}
