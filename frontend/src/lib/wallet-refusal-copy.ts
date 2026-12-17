/**
 * A deployment's external wallet that declined a run, as the editor tells it.
 *
 * Beside its code (`external_wallet_denied`), the refusal may say why the
 * wallet declined (`reason`) and offer a next step (`offer`) taken at the
 * wallet's own link (`actionUrl`). The values are the shared lists'
 * (`@nodaro/shared/credits`): each reason and offer has its words here, in a
 * `Record` over them, so a new value fails the typecheck until it has words.
 * Whatever carries a refusal (a thrown API error, a run's node state, a
 * failed job's credits hint) is read again by the shared rules, and only
 * beside its code: a known reason; a known offer only beside a safe `https`
 * link. A refusal that says none of it reads exactly as before.
 *
 * What a decline says is never put in a message: a refused call throws the
 * message of a decline that says nothing (`throwApiError`), with the refusal
 * beside its code, and a node keeps the sentence of such a decline. The reason
 * and the offer are told from the refusal, while the session lasts, beside
 * those words and never in place of them: a toast's description and button
 * (`walletOfferToastOptions`), a screen's note under its error
 * (`useWalletNotedState`, `WalletRefusalNote`), a node's strip (its
 * `walletRefusal`, run state), a run's views. A save or a publish keeps none
 * of it (`nodeDataWithoutWalletRefusals`, `@nodaro/shared/workflow`).
 */
import {
  externalWalletActionUrl,
  externalWalletRefusalOf,
  hasExternalWalletRefusal,
  type ExternalWalletDenyReason,
  type ExternalWalletOffer,
  type ExternalWalletRefusal,
} from "@nodaro/shared/credits"
import { tx, type MessageKey } from "@/lib/i18n"

/** The refusal's code (backend `lib/reserve-errors.ts`). */
export const EXTERNAL_WALLET_DENIED = "external_wallet_denied"

/** Each reason's sentence. */
export const WALLET_DENY_REASON_KEYS: Readonly<Record<ExternalWalletDenyReason, MessageKey>> = {
  daily_cap: "apiErr.reason.walletDailyCap",
  insufficient_funds: "apiErr.reason.walletInsufficientFunds",
  payg_cap: "apiErr.reason.walletPaygCap",
  payg_payment: "apiErr.reason.walletPaygPayment",
  not_in_plan: "apiErr.reason.walletNotInPlan",
}

/** Each offer's button. */
export const WALLET_OFFER_KEYS: Readonly<Record<ExternalWalletOffer, MessageKey>> = {
  enable_payg: "apiErr.walletOffer.enablePayg",
  upgrade: "apiErr.walletOffer.upgrade",
}

/** How long a toast that offers the wallet's next step stays up: as long as a run's Continue. */
const OFFER_TOAST_DURATION_MS = 12_000

const kept = (refusal: ExternalWalletRefusal): ExternalWalletRefusal | undefined => (hasExternalWalletRefusal(refusal) ? refusal : undefined)

/**
 * The refusal an API reply's `error` object names (`{ code, message, reason?,
 * offer?, actionUrl? }`), only for `external_wallet_denied`; undefined when it
 * names nothing kept.
 */
export function walletRefusalOfEnvelope(error: unknown): ExternalWalletRefusal | undefined {
  if (error === null || typeof error !== "object" || (error as { code?: unknown }).code !== EXTERNAL_WALLET_DENIED) return undefined
  return kept(externalWalletRefusalOf(error))
}

/**
 * The refusal something carries: as `walletRefusal` beside the code — a thrown
 * API error (`code`) or a run's node state (`errorCode`) — or as a failed
 * job's credits hint (`errorHint`: the error a poll ends with, the node it
 * failed; `walletRefusalOfJobHint`); read again by the shared rules,
 * undefined for none.
 */
export function walletRefusalOf(carrier: unknown): ExternalWalletRefusal | undefined {
  if (carrier === null || typeof carrier !== "object") return undefined
  const { code, errorCode, walletRefusal, errorHint } = carrier as { code?: unknown; errorCode?: unknown; walletRefusal?: unknown; errorHint?: unknown }
  const carried = code === EXTERNAL_WALLET_DENIED || errorCode === EXTERNAL_WALLET_DENIED ? kept(externalWalletRefusalOf(walletRefusal)) : undefined
  return carried ?? walletRefusalOfJobHint(errorHint)
}

/**
 * A refusal stored on its own — what a list row's stamp or a clip pack's
 * result carries as `walletRefusal`, written only for a deployment wallet's
 * decline — read again by the shared rules; undefined when it keeps nothing.
 */
export function walletRefusalCarried(value: unknown): ExternalWalletRefusal | undefined {
  return kept(externalWalletRefusalOf(value))
}

/**
 * The refusal a run's node states carry: the first FAILED state a deployment's
 * wallet declined with something kept (in the order the states come), read
 * again by the shared rules; undefined for none. What a run-level message
 * (the run's failure toast, its history, an app's run) tells beside or instead
 * of the run's own text.
 */
export function walletRefusalOfStates(nodeStates: unknown): ExternalWalletRefusal | undefined {
  if (nodeStates === null || typeof nodeStates !== "object") return undefined
  for (const state of Object.values(nodeStates as Record<string, unknown>)) {
    if (state === null || typeof state !== "object" || (state as { status?: unknown }).status !== "failed") continue
    const refusal = walletRefusalOf(state)
    if (refusal) return refusal
  }
  return undefined
}

/**
 * The refusal a failed JOB's credits hint carries (`error_hint`: `{ kind:
 * "credits", code: "external_wallet_denied", reason?, offer?, actionUrl? }`,
 * written when a step a job ran was declined by a deployment's wallet), read
 * again by the shared rules; undefined for any other hint or none kept.
 */
export function walletRefusalOfJobHint(hint: unknown): ExternalWalletRefusal | undefined {
  if (hint === null || typeof hint !== "object" || (hint as { kind?: unknown }).kind !== "credits") return undefined
  return walletRefusalOfEnvelope(hint)
}

/**
 * A failed job's words when a deployment's wallet declined a step it ran and
 * said why (its credits hint's `reason`), in the reader's language; undefined
 * otherwise, so the job's own sentence stands as before.
 */
export function walletReasonOfJob(job: { readonly error_hint?: unknown } | null | undefined): string | undefined {
  return walletReasonText(walletRefusalOfJobHint(job?.error_hint))
}

/**
 * What a deployment's wallet said about the failure `carrier` holds (`walletRefusalOf`), in the
 * reader's language; undefined when it gave no reason. Told while the session lasts, beside the
 * failure's own message (a declined call's message is the sentence of a decline that says
 * nothing), never in its place and never in anything kept.
 */
export function walletReasonOf(carrier: unknown): string | undefined {
  return walletReasonText(walletRefusalOf(carrier))
}

/** Whether two refusals say the same: the same reason, the same offer and the same link (two absent ones are the same). */
export function sameWalletRefusal(a: ExternalWalletRefusal | undefined, b: ExternalWalletRefusal | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  return a.reason === b.reason && a.offer === b.offer && a.actionUrl === b.actionUrl
}

/** The wallet's reason in the reader's language; undefined when it gave none (the refusal's own text stands). */
export function walletReasonText(refusal: ExternalWalletRefusal | undefined): string | undefined {
  // Own keys only, whatever the caller read: a "toString" is no reason.
  return refusal?.reason && Object.hasOwn(WALLET_DENY_REASON_KEYS, refusal.reason) ? tx(WALLET_DENY_REASON_KEYS[refusal.reason]) : undefined
}

/** A toast's button. */
export interface WalletOfferAction {
  readonly label: string
  readonly onClick: () => void
}

/** The wallet's offer as a link: its words and its address. */
export interface WalletOfferLink {
  readonly label: string
  readonly href: string
}

/**
 * The wallet's offer as a link: its words, and its address. Undefined without
 * an offer, or when the link is not a plain `https` address (checked again
 * here, whatever said it was safe).
 */
export function walletOfferLink(refusal: ExternalWalletRefusal | undefined): WalletOfferLink | undefined {
  // Own keys only, whatever the caller read: a "toString" is no offer.
  if (!refusal?.offer || !Object.hasOwn(WALLET_OFFER_KEYS, refusal.offer)) return undefined
  const url = externalWalletActionUrl(refusal.actionUrl)
  return url ? { label: tx(WALLET_OFFER_KEYS[refusal.offer]), href: url.href } : undefined
}

/**
 * The button for the wallet's offer: its words, and its link opened in a new
 * tab with no opener and no referrer. Undefined as `walletOfferLink` is.
 */
export function walletOfferAction(refusal: ExternalWalletRefusal | undefined): WalletOfferAction | undefined {
  const link = walletOfferLink(refusal)
  if (!link) return undefined
  const { href } = link
  return {
    label: link.label,
    onClick: () => {
      window.open(href, "_blank", "noopener,noreferrer")
    },
  }
}

/** What a failure toast adds for a deployment wallet's decline. */
export interface WalletOfferToastOptions {
  readonly description?: string
  readonly action?: WalletOfferAction
  readonly duration?: number
}

/**
 * What a failure toast adds for a deployment wallet's decline, when `carrier`
 * — a thrown API error, a run's node state, a failed job's credits hint —
 * carries one: the wallet's reason in its description and its offer as a
 * button, with the time to press it. Nothing otherwise (`{}`), so every other
 * toast, and a decline that says nothing, is exactly as before. Spread after
 * the toast's own options. A toast with a description of its own passes it as
 * `own`: its words stay, and the reason follows them (`withReason`), never in
 * their place. Every toast that says a node failed to start spreads it
 * (`__tests__/wallet-offer-toast-sites.test.ts`), and every user-facing catch
 * that shows its error's text hands the error to it, to `walletOfferToastArgs`
 * or to `useWalletNotedState` (`__tests__/caught-error-wallet-reason.test.ts`).
 */
export function walletOfferToastOptions(carrier: unknown, own?: string | null): WalletOfferToastOptions {
  const refusal = walletRefusalOf(carrier)
  const reason = walletReasonText(refusal)
  return { ...(reason !== undefined ? { description: withReason(own, reason) } : {}), ...walletOfferToastOptionsOf(refusal) }
}

/** Ends a sentence, in any of the interface's scripts. */
const SENTENCE_END = /[.!?…。！？]$/u

/**
 * A toast's own words, then the wallet's reason: one description, in the
 * reader's language (its sentence end, and the gap between two sentences).
 * The reason alone when the toast has no words of its own, or its words are
 * the reason already.
 */
function withReason(own: string | null | undefined, reason: string): string {
  const words = own?.trim()
  if (!words || words === reason) return reason
  const ended = SENTENCE_END.test(words) ? words : `${words}${tx("common.sentenceEnd")}`
  return `${ended}${tx("common.fragmentGap")}${reason}`
}

/**
 * The same, as the arguments a failure toast that takes no options of its own
 * adds (`toast.error(message, ...walletOfferToastArgs(err))`): none when the
 * wallet said nothing, so that toast is called exactly as before, and the
 * options when it gave a reason or an offer. Its message stays as it was; the
 * reason is its description.
 */
export function walletOfferToastArgs(carrier: unknown): [] | [WalletOfferToastOptions] {
  const options = walletOfferToastOptions(carrier)
  return options.action !== undefined || options.description !== undefined ? [options] : []
}

/** The offer's button alone, for a refusal already read (a run's states, a job's hint): a toast with words of its own. */
export function walletOfferToastOptionsOf(refusal: ExternalWalletRefusal | undefined): { readonly action?: WalletOfferAction; readonly duration?: number } {
  const action = walletOfferAction(refusal)
  return action ? { duration: OFFER_TOAST_DURATION_MS, action } : {}
}
