/**
 * A character studio job a deployment's external wallet declined: the studio
 * says why, and offers the wallet's step, beside the failed tile. Any other
 * failure keeps its tile alone, exactly as before (no toast). An awaited job
 * (`trackAndWait`) says nothing here: its waiter rejects with the failure,
 * and the caller's own toast tells it — one toast for one failure.
 */
import { toast } from "sonner"
import { tx } from "@/lib/i18n"
import type { StudioJobFailure } from "@/lib/studio-job-failure"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

export function tellWalletDeclinedJob(jobId: string, failed: StudioJobFailure): void {
  if (failed.awaited === true) return
  const told = walletOfferToastArgs(failed)
  if (told.length > 0) toast.error(tx("studio.genFailedId", { id: jobId.slice(0, 8) }), ...told)
}
