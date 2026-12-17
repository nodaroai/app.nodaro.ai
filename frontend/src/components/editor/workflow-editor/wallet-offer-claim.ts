/**
 * A deployment wallet's offer is made at most ONCE PER RUN: the first node of
 * a run the wallet declined offering a step carries the button
 * (`wallet-offer-once.ts`), and the run's own failure toast carries it only
 * when no node's did (`run-ended-toast.ts`). Kept apart from both so the
 * run's toast reads it without the node toast's label lookups.
 */
import { walletOfferAction, walletRefusalOfStates, type WalletOfferAction } from "@/lib/wallet-refusal-copy"

/**
 * The runs whose offer was already made, oldest first (a Set keeps the order
 * its ids were added in). Bounded: only the latest few matter, so past the
 * cap the oldest claim goes, never a run still under way.
 */
const offered = new Set<string>()
const OFFERED_CAP = 200

/**
 * Whether `runId`'s offer may be made now (and, if so, it is taken). With no
 * run id there is nothing to hold it to once, so nothing is offered: a paint
 * that names no run never pops the offer again.
 */
export function claimRunOffer(runId: string | undefined): boolean {
  if (!runId) return false
  if (offered.has(runId)) return false
  if (offered.size >= OFFERED_CAP) {
    const oldest = offered.values().next().value
    if (oldest !== undefined) offered.delete(oldest)
  }
  offered.add(runId)
  return true
}

/**
 * The wallet's offer for a run that ended failed, as its failure toast's
 * button: the offer a failed node state carries (`walletRefusalOfStates`),
 * when no node of this run offered it already; undefined otherwise.
 */
export function runWalletOfferOnce(runId: string, nodeStates: unknown): WalletOfferAction | undefined {
  const action = walletOfferAction(walletRefusalOfStates(nodeStates))
  return action && claimRunOffer(runId) ? action : undefined
}
