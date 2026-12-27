// The reconcile's recovery of a Remove FX job (tools/units/README.md, "A
// worker unit's recovery"; backend/src/nodes/kit.ts `UnitRecover`): the cron
// and the worker's stall re-pick (lib/reconcile/kie.ts) hand it the job's
// saved task, and it runs the ONE delivery the worker runs (worker.ts
// `deliverRemoveFx`) with the same inputs, read back from that task — so a
// recovered job is delivered and charged exactly as the worker would have
// delivered it. A result with no file throws, and so does a file that cannot
// be stored: the reconcile fails the job and refunds it.
import { kieRecoveredCostUsd } from "../../providers/kie/billed-cost.js"
import { sunoRemoveFxResultOf } from "../../providers/kie/suno-market.js"
import type { UnitRecover } from "../kit.js"
import { deliverRemoveFx } from "./worker.js"

export const recover: UnitRecover = async (task) =>
  deliverRemoveFx({
    jobId: task.jobId,
    result: sunoRemoveFxResultOf({ taskId: task.taskId, resultJson: task.result, kieCredits: task.providerCredits, providerMs: task.providerMs }),
    // Recorded only: what the provider's own task record says the task consumed;
    // when it says nothing, the delivery records the listed per-request figure.
    costUsd: kieRecoveredCostUsd(task.providerCredits),
    claimant: task.claimant,
  })
