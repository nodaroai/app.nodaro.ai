/**
 * What a deployment's external wallet said when it declined a run — why
 * (`reason`), and a next step it offers (`offer`) at its link (`actionUrl`) —
 * as the MCP lane tells it to the model: a note appended to a 402's refusal.
 *
 * The values are the route's refusal envelope's (`reason`, `offer` and
 * `actionUrl` beside `code`), read again by the shared rules
 * (`walletRefusalOfReply`: known values only, an offer only beside a safe
 * `https` link). The link is the deployment's own (its wallet's host, or one
 * its operator listed), so the model is told to give it to the user.
 *
 * "" when the wallet said nothing the platform kept, so every other refusal
 * reads exactly as before. Each reason and offer has its words here
 * (`Record` over the shared lists, so a new value fails the typecheck until it
 * has them).
 */
import type { ExternalWalletDenyReason, ExternalWalletOffer, ExternalWalletRefusal } from "@nodaro/shared/credits"
import { walletRefusalOfReply } from "../reserve-errors.js"

const REASON_WORDS: Readonly<Record<ExternalWalletDenyReason, string>> = {
  daily_cap: "the user has reached today's limit and can try again tomorrow",
  insufficient_funds: "the user's balance is too low for this creation",
  payg_cap: "the user has reached their pay-as-you-go limit",
  payg_payment: "there is a problem with the user's pay-as-you-go payment",
  not_in_plan: "this creation is not included in the user's plan",
}

const OFFER_WORDS: Readonly<Record<ExternalWalletOffer, string>> = {
  enable_payg: "turn on pay as you go",
  upgrade: "upgrade their plan",
}

/** The note for a refusal the wallet explained; "" for none. */
export function walletRefusalNote(refusal: ExternalWalletRefusal | null | undefined): string {
  if (!refusal) return ""
  const why = refusal.reason ? ` The deployment's wallet declined it: ${REASON_WORDS[refusal.reason]} [reason: ${refusal.reason}].` : ""
  const next =
    refusal.offer && refusal.actionUrl
      ? ` It offers a next step: give the user this link to ${OFFER_WORDS[refusal.offer]}, ${refusal.actionUrl} [offer: ${refusal.offer}].`
      : ""
  return why + next
}

/** The note for a route's refused reply: its body as text, or already parsed. */
export function walletRefusalNoteOf(reply: unknown): string {
  const body = typeof reply === "string" ? parsedOrNull(reply) : reply
  const error = body !== null && typeof body === "object" ? (body as { error?: unknown }).error : undefined
  return walletRefusalNote(walletRefusalOfReply(error))
}

function parsedOrNull(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
