/**
 * A node a deployment's external wallet declined in a server run, as the
 * canvas lands it: the node card says the decline's own sentence
 * (`nodeStateErrorText`) and, while the session lasts, the wallet's reason
 * (its `walletRefusal`, run state); when the wallet offered a next step, a
 * toast says the reason and offers the step — the button a node card cannot
 * hold. The button is offered at most ONCE PER RUN, however often the
 * run is repainted and however many of its nodes the wallet declined: the
 * first declined node's toast carries it, and the run's own failure toast
 * (`run-ended-toast.ts`) carries it only when no node's did. A decline that
 * offers nothing toasts nothing here: the run's own failure toast speaks for
 * it, as before. A paint that names no run offers nothing (`claimRunOffer`).
 * A node that COMPLETED with part of its work undone because the wallet
 * declined it (a list's rows, a clip pack's clips) offers the step the same
 * way, through the same claim (`offerPartWalletStepOnce`). Both toast
 * through the run's toast hold (`guardedToast`, toast-hold.ts), and neither
 * offers while the hold is on: the toast would be dropped, and the run's one
 * offer spent on nothing.
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { nodeStateErrorText } from "@/lib/execution-error-text"
import { tx } from "@/lib/i18n"
import { walletOfferToastOptions, walletOfferToastOptionsOf, walletReasonText } from "@/lib/wallet-refusal-copy"
import { localizeJobLabel } from "./job-label"
import { guardedToast, toastsHeld } from "./toast-hold"
import { claimRunOffer } from "./wallet-offer-claim"

type OfferedNode = { readonly id: string; readonly type?: string | null; readonly data: Readonly<Record<string, unknown>> }

/** The node's name as its toasts say it: its label, else its type, else its id. */
const nodeLabelOf = (node: OfferedNode): string =>
  typeof node.data.label === "string" && node.data.label !== "" ? node.data.label : (node.type ?? node.id)

/** Whether `runId`'s offer may be made now: never under the toast hold, then once per run (`claimRunOffer`). */
const mayOffer = (runId: string | undefined): boolean => !toastsHeld() && claimRunOffer(runId)

/** Offer the wallet's next step for `node`'s failed state, once per run; nothing when the state offers none. */
export function offerWalletStepOnce(
  node: OfferedNode,
  state: { readonly error?: string | null; readonly errorCode?: string | null; readonly walletRefusal?: unknown },
  runId: string | undefined,
): void {
  if (!walletOfferToastOptions(state).action) return
  if (!mayOffer(runId)) return
  const description = nodeStateErrorText(state, node.type)
  guardedToast.error(tx("nodeRun.failedToStart", { label: localizeJobLabel(nodeLabelOf(node)) }), {
    id: `wallet-offer-${node.id}`,
    description,
    // Spread at the toast itself, after its words, like every start toast: the wallet's reason
    // replaces the node's sentence (lib/__tests__/wallet-offer-toast-sites.test.ts).
    ...walletOfferToastOptions(state, description),
  })
}

/** How a part's decline is told. */
export interface PartWalletOfferOptions {
  /** Told even when the wallet offered no step but said why: a list batch's end, whose items' own toasts were held. */
  readonly reasonAlone?: boolean
}

/**
 * Offer the wallet's next step, once per run, for a node that completed with
 * part of its work undone because a deployment's wallet declined it: the
 * toast names the node, says the wallet's reason and carries the offer.
 * Nothing when `refusal` offers no step (nor says why, with `reasonAlone`),
 * and nothing for a run whose offer was made already or that names no run
 * (`claimRunOffer`), or under the toast hold.
 */
export function offerPartWalletStepOnce(
  node: OfferedNode,
  refusal: ExternalWalletRefusal | undefined,
  runId: string | undefined,
  told?: PartWalletOfferOptions,
): void {
  const options = walletOfferToastOptionsOf(refusal)
  if (!options.action && !(told?.reasonAlone === true && walletReasonText(refusal) !== undefined)) return
  if (!mayOffer(runId)) return
  guardedToast.warning(tx("nodeRun.partlyNotRun", { label: localizeJobLabel(nodeLabelOf(node)) }), {
    id: `wallet-offer-${node.id}`,
    description: walletReasonText(refusal),
    ...options,
  })
}
