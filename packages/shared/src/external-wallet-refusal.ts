/**
 * Why a deployment's external wallet declined a run, and the next step it
 * offers — the optional fields of the `402 external_wallet_denied` envelope:
 *
 *   { error: { code: "external_wallet_denied", message, reason?, offer?, actionUrl? } }
 *
 * A wallet's deny reply may name a `reason` and, with it or alone, an `offer`
 * and the `action_url` where the offer is taken. The server keeps only the
 * values listed here, an offer only together with a link it accepts, and a
 * client that shows them reads them through {@link externalWalletRefusalOf}
 * (known values only, an offer only beside a safe `https` link), so a value
 * added on one side and not the other is ignored, never shown as a code.
 *
 * Part of the public API contract (the 402 envelope's fields), which is why
 * it lives in this package.
 */

/** The reasons a wallet may give for declining a run. */
export const EXTERNAL_WALLET_DENY_REASONS = ["daily_cap", "insufficient_funds", "payg_cap", "payg_payment", "not_in_plan"] as const
export type ExternalWalletDenyReason = (typeof EXTERNAL_WALLET_DENY_REASONS)[number]

/** The next steps a wallet may offer, each taken at its `actionUrl`. */
export const EXTERNAL_WALLET_OFFERS = ["enable_payg", "upgrade"] as const
export type ExternalWalletOffer = (typeof EXTERNAL_WALLET_OFFERS)[number]

/** The longest `actionUrl` kept, in characters. */
export const EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH = 2048

/** What a wallet's decline says, as the 402 envelope carries it: each field only when kept. */
export interface ExternalWalletRefusal {
  readonly reason?: ExternalWalletDenyReason
  readonly offer?: ExternalWalletOffer
  /** Where `offer` is taken; present only with `offer`. */
  readonly actionUrl?: string
}

export function isExternalWalletDenyReason(value: unknown): value is ExternalWalletDenyReason {
  return typeof value === "string" && (EXTERNAL_WALLET_DENY_REASONS as readonly string[]).includes(value)
}

export function isExternalWalletOffer(value: unknown): value is ExternalWalletOffer {
  return typeof value === "string" && (EXTERNAL_WALLET_OFFERS as readonly string[]).includes(value)
}

/**
 * `value` as an offer's link, or null: a string of at most
 * {@link EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH} characters that parses as an
 * `https:` URL with no user name or password. Never throws. Which hosts may
 * receive the person is the server's own rule, beside this one.
 */
export function externalWalletActionUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length === 0 || value.length > EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null
  return url.href.length <= EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH ? url : null
}

/**
 * The kept fields of a refusal's `error` object (`{ code, message, reason?,
 * offer?, actionUrl? }`): a known reason; a known offer only beside a safe
 * link ({@link externalWalletActionUrl}), the link written as parsed. Anything
 * else is dropped, never an error; `{}` when nothing is kept.
 */
export function externalWalletRefusalOf(error: unknown): ExternalWalletRefusal {
  if (typeof error !== "object" || error === null) return {}
  const { reason, offer, actionUrl } = error as { reason?: unknown; offer?: unknown; actionUrl?: unknown }
  const url = isExternalWalletOffer(offer) ? externalWalletActionUrl(actionUrl) : null
  return {
    ...(isExternalWalletDenyReason(reason) ? { reason } : {}),
    ...(url && isExternalWalletOffer(offer) ? { offer, actionUrl: url.href } : {}),
  }
}

/** Whether a refusal keeps anything to show. */
export function hasExternalWalletRefusal(refusal: ExternalWalletRefusal | null | undefined): refusal is ExternalWalletRefusal {
  return refusal != null && (refusal.reason !== undefined || refusal.offer !== undefined)
}
