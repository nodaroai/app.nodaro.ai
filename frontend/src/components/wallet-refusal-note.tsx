/**
 * A deployment's external wallet that declined a run, as a page tells it
 * beside the failure it shows: the wallet's reason in the reader's words, and
 * its offered next step as a button-styled link to the wallet's own address,
 * opened in a new tab with no opener and no referrer. Each part renders only
 * when the refusal carries it, so a refusal that says nothing looks exactly
 * as before. Toasts carry the same offer as their action
 * (`walletOfferToastOptions`); a tooltip carries none (nothing in it can be
 * reached to press).
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { walletOfferLink, walletReasonText, walletRefusalOfStates } from "@/lib/wallet-refusal-copy"

/** The wallet's offer as a link; nothing without one. */
export function WalletOfferLink({ refusal, className }: { readonly refusal: ExternalWalletRefusal | undefined; readonly className?: string }) {
  // Read for its locale subscription: the offer's words follow a language switch.
  useT()
  const link = walletOfferLink(refusal)
  if (!link) return null
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="wallet-offer-link"
      className={cn(
        "inline-flex w-fit items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted",
        className,
      )}
    >
      {link.label}
    </a>
  )
}

/** The wallet's reason in words and, unless `withOffer` is false, its offer's link; nothing without either. */
export function WalletRefusalNote({
  refusal,
  withOffer = true,
  className,
}: {
  readonly refusal: ExternalWalletRefusal | undefined
  readonly withOffer?: boolean
  readonly className?: string
}) {
  useT()
  const reason = walletReasonText(refusal)
  const offers = withOffer && walletOfferLink(refusal) !== undefined
  if (!reason && !offers) return null
  return (
    <div data-testid="wallet-refusal-note" className={cn("flex flex-col gap-1.5", className)}>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      {offers && <WalletOfferLink refusal={refusal} />}
    </div>
  )
}

/**
 * A run a deployment's wallet stopped, told once for the run where the run's
 * end shows (an app's runner): the reason and the offer of the first failed
 * node the wallet declined, else what it said declining the run's start
 * (`refusal`, when no node ran). Nothing while the run has not failed, or
 * when the wallet said nothing.
 */
export function RunWalletNotice({
  nodeStates,
  failed,
  refusal,
  className,
}: {
  readonly nodeStates: unknown
  readonly failed: boolean
  readonly refusal?: ExternalWalletRefusal
  readonly className?: string
}) {
  return <WalletRefusalNote refusal={failed ? walletRefusalOfStates(nodeStates) ?? refusal : undefined} className={cn("rounded-md border border-border bg-card px-3 py-2", className)} />
}
