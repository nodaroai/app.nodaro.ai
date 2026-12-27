/**
 * Finalize's step-5 settlement, as a rule with its two money moves handed in
 * (decided 2026-12-09): an add-on that was not delivered on a single-node run
 * (a loop trim whose cut failed, the voice of a voiced run) comes off the hold
 * (`addonRefundArgs`), else the commit through `heldCommitArgs`. The review
 * approve replays both mappings too.
 *
 * The moves live in `workers/shared.ts` (`commitJobCredits`,
 * `refundLoopTrimAddon`). Taking them as arguments keeps this rule a leaf, so
 * a module the completion funnel reaches (the content check's kept charge,
 * lib/content-check-charge.ts) can be handed the same settle without importing
 * the funnel back. Every caller settles through this one rule: finalize and a
 * deferred child's settle (`settleFinalizedJobCredits`,
 * lib/deferred-child-settlement.ts), and a blocked result's kept charge.
 */
import { addonRefundArgs, heldCommitArgs, type AddonRefundArgs, type HeldCommitArgs, type HeldCommitReplay } from "./job-policy.js"

export interface FinalizedSettleArgs {
  readonly jobId: string
  readonly usageLogId: string | null
  readonly workflowExecutionId: string | null
  readonly commit: HeldCommitReplay
  readonly providerCost: number | null | undefined
}

/** The two money moves the rule makes (workers/shared.ts). */
export interface FinalizedSettleMoves {
  commitJobCredits(usageLogId: string | null | undefined, jobId: string, ...rest: HeldCommitArgs): Promise<void>
  refundLoopTrimAddon(jobId: string, usageLogId: string | null | undefined, ...rest: AddonRefundArgs): Promise<void>
}

/** A settle bound to its moves: what a caller hands a module that must not import the funnel. */
export type FinalizedSettle = (args: FinalizedSettleArgs) => Promise<void>

export async function settleFinalized(moves: FinalizedSettleMoves, args: FinalizedSettleArgs): Promise<void> {
  const undelivered = addonRefundArgs(args.commit, args.workflowExecutionId)
  if (undelivered) {
    await moves.refundLoopTrimAddon(args.jobId, args.usageLogId, ...undelivered)
  } else {
    await moves.commitJobCredits(args.usageLogId, args.jobId, ...heldCommitArgs(args.commit, args.providerCost))
  }
}
