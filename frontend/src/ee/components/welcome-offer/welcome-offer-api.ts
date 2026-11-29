import { getAuthHeaders } from "@/lib/api"
import { consentInterfaceLocale } from "@/ee/lib/consent-locale"

/** Where the offer was answered (best-effort attribution). Each app that
 *  mounts the welcome offer passes its own slug; this build is app.nodaro.ai. */
export const SOURCE_APP = "app"

/** The welcome credits' two parts, present only while the server gives them apart. */
export type WelcomePart = "email" | "measurement"
export type WelcomeParts = Readonly<Record<WelcomePart, { readonly credits: number; readonly granted: boolean }>>

/** Tells the shared header the person said yes to measurement cookies here, so it keeps the choice. */
export const CONSENT_GRANT_EVENT = "nodaro:consent-grant"

export type WelcomeGrantState = "unclaimed" | "granted" | "withheld"

/** Shape of POST /v1/credits/welcome-offer/claim (Cloud-only backend route). */
export interface WelcomeOfferClaimResult {
  consent: "granted"
  grant: WelcomeGrantState
  credits: number
  /** Where each part stands now; only while they come apart. */
  parts?: WelcomeParts
}

/**
 * "Yes, email me & add the credits" — ONE server action: the marketing-email
 * consent is recorded and the signup grant is claimed with the consent gate
 * on. The fingerprints ride along like the boot-time claim's, so the abuse
 * gate scores the same signals it would have at signup, and so does the
 * interface language the "yes" was given in, which the server records with
 * the consent. Throws on failure; the popup keeps its CTA up so the user can
 * retry.
 */
export async function claimWelcomeOffer(keys: { browserKey?: string; deviceKey?: string }, parts?: readonly WelcomePart[]): Promise<WelcomeOfferClaimResult> {
  const res = await fetch("/v1/credits/welcome-offer/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify({ sourceApp: SOURCE_APP, locale: consentInterfaceLocale(), ...keys, ...(parts ? { parts } : {}) }),
  })
  if (!res.ok) throw new Error(`welcome offer claim failed (${res.status})`)
  const result = (await res.json()) as WelcomeOfferClaimResult
  if (parts?.includes("measurement")) window.dispatchEvent(new CustomEvent(CONSENT_GRANT_EVENT, { detail: { measurement: true } }))
  return result
}

/**
 * What happened to the popup: `"shown"` when it opened by itself, `"later"`
 * on "Maybe later" (a close without an answer posts nothing). The server
 * decides from these when it opens by itself again (`welcomeOffer.popupDue`).
 * Never throws: a lost "shown" leaves the popup due one more time on a later
 * visit (never twice in one), and a lost "later" leaves it to the showings
 * left.
 */
export async function markWelcomeOfferSeen(event: "shown" | "later"): Promise<void> {
  try {
    await fetch("/v1/credits/welcome-offer/seen", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
      body: JSON.stringify({ event }),
    })
  } catch {
    // deliberately silent
  }
}
