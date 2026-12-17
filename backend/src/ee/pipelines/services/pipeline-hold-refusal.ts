/**
 * A pipeline step whose credit hold a deployment's external wallet declined,
 * saying why or offering a next step: the job row the step made for that
 * hold is failed at once with the wallet's credits hint (`walletCreditsHint`),
 * so the pipeline's readers say it (`lib/pipeline-wallet-refusal.ts`, read by
 * `GET /v1/pipelines/:id`). Both holds of the pipeline worker call it: the
 * final merge (`pipeline-final-merge.ts`) and every generation step
 * (`_run-worker-job.ts`).
 *
 * Any other hold failure, a decline that said neither included, leaves the row
 * exactly as before (pending, for the never-started sweep). A declined hold
 * was already cancelled where the wallet refused it
 * (`authorizeExternalReservation`), and the job was never linked to it, so
 * there is nothing to refund here. Never throws: the hold's own error is what
 * the step reports.
 */
import { markJobFailed } from "../../../lib/job-failure.js"
import { carriedWalletRefusal, mapReserveError, walletCreditsHint } from "../../../lib/reserve-errors.js"

/** The words a declined hold records when the refusal maps to none (it always maps; a guard, not a path). */
const DECLINED_HOLD_MESSAGE = "The shared wallet could not authorize this generation."

export async function failWalletDeclinedHoldJob(jobId: string, err: unknown): Promise<void> {
  const walletRefusal = carriedWalletRefusal(err)
  if (!walletRefusal) return
  try {
    await markJobFailed(jobId, {
      error_message: mapReserveError(err)?.message ?? DECLINED_HOLD_MESSAGE,
      error_hint: walletCreditsHint(walletRefusal),
      // Only the row the hold left waiting: anything that moved it since is its own.
      from: ["pending"],
    })
  } catch (failErr) {
    console.error(`[pipeline] could not record the wallet's decline on job ${jobId}:`, failErr instanceof Error ? failErr.message : failErr)
  }
}
