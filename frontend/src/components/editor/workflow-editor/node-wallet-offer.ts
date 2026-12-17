/**
 * A node run in the editor that a deployment's external wallet declined with
 * a next step (`external_wallet_denied`'s `offer` and `actionUrl`, on the
 * thrown refusal or on a failed job's credits hint), where the node's catch
 * shows no toast of its own (the node card says it failed, and cannot hold a
 * button): a toast offers the step — the node's failure, the refusal's own
 * sentence under it and the wallet's reason after that sentence, its step as
 * the action. Shown through the run's toast hold (`guardedToast`,
 * toast-hold.ts): a list run holds its items' toasts and tells once as it
 * ends (list-execution.ts), even a decline that only says why
 * (`reasonAlone`), since its items' own toasts, which would have said it,
 * were held. Otherwise nothing for a decline that offers no step (the node's
 * strip says why), or any other failure: that catch stays as it was. Every
 * catch that asks the start funnel and toasts nothing calls this
 * (lib/__tests__/wallet-offer-toast-sites.test.ts). A call that names its run
 * (`runId`: a list batch, its items included) offers at most once for it (`claimRunOffer`), and
 * never while the hold is on, so the batch's one offer is not spent on a
 * dropped toast.
 */
import { tx } from "@/lib/i18n"
import { walletOfferToastOptions, walletReasonOf } from "@/lib/wallet-refusal-copy"
import { localizeJobLabel } from "./job-label"
import { guardedToast, toastsHeld } from "./toast-hold"
import { claimRunOffer } from "./wallet-offer-claim"

/** The node a failure belongs to, as far as its toast reads it. */
export interface WalletOfferNode {
  readonly id: string
  readonly type?: string | null
  readonly data: unknown
}

const labelOf = (node: WalletOfferNode): string => {
  const label = (node.data as { label?: unknown } | null | undefined)?.label
  return typeof label === "string" && label !== "" ? label : (node.type ?? node.id)
}

const sentenceOf = (carrier: unknown): string | undefined =>
  carrier instanceof Error && carrier.message !== "" ? carrier.message : undefined

/** How a node's offer is made. */
export interface NodeWalletOfferOptions {
  /** Told even when the wallet offered no step but said why: a list batch's end, whose items' own toasts were held. */
  readonly reasonAlone?: boolean
}

/** Offer the wallet's next step for `node`'s failure; nothing when the failure offers none (nor says why, with `reasonAlone`), or `runId`'s offer was made already. */
export function offerNodeWalletStep(node: WalletOfferNode, carrier: unknown, runId?: string, options?: NodeWalletOfferOptions): void {
  const told = walletOfferToastOptions(carrier).action !== undefined || (options?.reasonAlone === true && walletReasonOf(carrier) !== undefined)
  if (!told) return
  if (runId !== undefined && (toastsHeld() || !claimRunOffer(runId))) return
  const description = sentenceOf(carrier)
  guardedToast.error(tx("nodeRun.failed", { label: localizeJobLabel(labelOf(node)) }), {
    ...(description !== undefined ? { description } : {}),
    // Spread at the toast itself, after its words, like every start toast: the refusal's sentence
    // stays, and the wallet's reason follows it (lib/__tests__/wallet-offer-toast-sites.test.ts).
    ...walletOfferToastOptions(carrier, description),
  })
}
