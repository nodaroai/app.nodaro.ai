/**
 * A pipeline step a deployment's external wallet declined, as the pipeline's
 * pages tell it: the wallet's reason in the reader's words and its offered
 * next step (`GET /v1/pipelines/:id` → `walletRefusal`, read again by the
 * shared rules). Nothing when the pipeline names none, so its pages look
 * exactly as before.
 */
import { WalletRefusalNote } from "@/components/wallet-refusal-note"
import { walletRefusalCarried } from "@/lib/wallet-refusal-copy"
import { cn } from "@/lib/utils"

export function PipelineWalletNotice({ refusal, className }: { readonly refusal: unknown; readonly className?: string }) {
  return <WalletRefusalNote refusal={walletRefusalCarried(refusal)} className={cn("rounded-md border border-border bg-card px-3 py-2", className)} />
}
