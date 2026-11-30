import { ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { money } from "@/ee/components/admin/journey/format"
import { useUserPurchases } from "./api"
import { shortDate } from "./format"
import { Section, SectionState } from "./section"
import type { PurchaseKind, PurchasesResponse, PurchaseView } from "./types"

const KIND_STYLES: Readonly<Record<PurchaseKind, { readonly label: string; readonly className: string }>> = {
  plan: { label: "Plan", className: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200" },
  credits: { label: "Credits", className: "bg-pink-100 text-pink-800 dark:bg-pink-900/40 dark:text-pink-200" },
  "auto-recharge": { label: "Auto-recharge", className: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" },
  refund: { label: "Refund", className: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200" },
}

const LIVENESS_NOTE: Readonly<Record<PurchaseView["liveness"], string | null>> = {
  live: null,
  test: "test mode",
  unverified: "not verified as live",
}

const UNVERIFIED_NOTE: Readonly<Record<NonNullable<PurchaseView["unverifiedWhy"]>, string>> = {
  "before-tracking": "not verified as live: from before payments were tracked",
  "no-record": "not verified as live: no live payment was recorded",
  refund: "not verified as live: a refund has no payment record",
}

function livenessNote(x: Pick<PurchaseView, "liveness" | "unverifiedWhy">): string | null {
  if (x.liveness === "unverified" && x.unverifiedWhy) return UNVERIFIED_NOTE[x.unverifiedWhy]
  return LIVENESS_NOTE[x.liveness]
}

/** Cloud only. Each payment and refund, with its document and its Stripe page. */
export function PaymentsPanel({ userId }: { readonly userId: string }) {
  const q = useUserPurchases(userId)
  return (
    <Section id="payments" title="Payments">
      <SectionState isLoading={q.isLoading} error={q.error} ready={q.data !== undefined} unavailable={q.data?.unavailable}>
        {q.data && <PaymentsBody p={q.data} />}
      </SectionState>
    </Section>
  )
}

function StripeButton({ href, label }: { readonly href: string; readonly label: string }) {
  return (
    <Button variant="outline" asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        {label}
        <ExternalLink className="h-3.5 w-3.5 ms-2" />
      </a>
    </Button>
  )
}

function PaymentsBody({ p }: { readonly p: PurchasesResponse }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {p.customer?.stripeUrl && <StripeButton href={p.customer.stripeUrl} label="Open customer in Stripe" />}
        {p.subscription?.stripeUrl && <StripeButton href={p.subscription.stripeUrl} label="Open subscription in Stripe" />}
        {p.subscription && (
          <span className="text-sm text-muted-foreground">
            <span className="capitalize">{p.subscription.tier ?? "plan"}</span> bought on {shortDate(p.subscription.boughtAt)}
            {p.subscription.renewsAt ? ` · renews ${shortDate(p.subscription.renewsAt)}` : ""}
          </span>
        )}
      </div>
      {p.invoicesUnavailable && <p className="text-xs text-muted-foreground">Stripe could not be reached, so the invoice links are missing.</p>}

      {p.purchases.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">Date</th>
                <th className="px-3 py-2 text-start font-medium">Kind</th>
                <th className="px-3 py-2 text-start font-medium">Description</th>
                <th className="px-3 py-2 text-end font-medium">Amount</th>
                <th className="px-3 py-2 text-end font-medium">Credits</th>
                <th className="px-3 py-2 text-start font-medium">Status</th>
                <th className="px-3 py-2"><span className="sr-only">Links</span></th>
              </tr>
            </thead>
            <tbody>
              {p.purchases.map((x) => (
                <tr key={x.id} className="border-t">
                  <td className="px-3 py-2 whitespace-nowrap">{shortDate(x.at)}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${KIND_STYLES[x.kind].className}`}>{KIND_STYLES[x.kind].label}</span>
                  </td>
                  <td className="px-3 py-2">{x.description}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums">{money(x.amount, x.currency)}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums">{x.credits === null ? "—" : x.credits.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2">
                    <span className="capitalize">{x.status}</span>
                    {livenessNote(x) && <span className="block text-xs text-muted-foreground">{livenessNote(x)}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-xs">
                    {(x.documentUrl ?? x.pdfUrl) && (
                      <a href={(x.documentUrl ?? x.pdfUrl)!} target="_blank" rel="noopener noreferrer" className="me-3 underline underline-offset-2">
                        {x.kind === "refund" ? "Receipt" : "Invoice"}
                      </a>
                    )}
                    {x.stripeUrl && (
                      <a href={x.stripeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                        Open in Stripe
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.truncated && <p className="text-xs text-muted-foreground">Only the newest payments are listed.</p>}
    </div>
  )
}
