/**
 * Finalize's step-5 settlement, as a rule with its two money moves handed in
 * (decided 2026-12-09): the loop-trim add-on comes off (reserved − add-on)
 * when the smart-loop-cut failed on a single-node run, else the commit through
 * `heldCommitArgs`, the mapping the review approve replays too.
 *
 * The moves live in `workers/shared.ts` (`commitJobCredits`,
 * `refundLoopTrimAddon`). Taking them as arguments keeps this rule a leaf, so
 * a module the completion funnel reaches (the content check's kept charge,
 * lib/content-check-charge.ts) can be handed the same settle without importing
 * the funnel back. Every caller settles through this one rule: finalize and a
 * deferred child's settle (`settleFinalizedJobCredits`,
 * lib/deferred-child-settlement.ts), and a blocked result's kept charge.
 */
import { heldCommitArgs, type HeldCommitArgs, type HeldCommitReplay } from "./job-policy.js"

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
  refundLoopTrimAddon(jobId: string, usageLogId: string | null | undefined, addonCredits: number): Promise<void>
}

/** A settle bound to its moves: what a caller hands a module that must not import the funnel. */
export type FinalizedSettle = (args: FinalizedSettleArgs) => Promise<void>

export async function settleFinalized(moves: FinalizedSettleMoves, args: FinalizedSettleArgs): Promise<void> {
  const loopTrimRefund = args.commit.loopTrimAddonRefundCredits ?? 0
  if (args.commit.meteredBaseCredits == null && loopTrimRefund > 0 && !args.workflowExecutionId) {
    await moves.refundLoopTrimAddon(args.jobId, args.usageLogId, loopTrimRefund)
  } else {
    await moves.commitJobCredits(args.usageLogId, args.jobId, ...heldCommitArgs(args.commit, args.providerCost))
  }
}
