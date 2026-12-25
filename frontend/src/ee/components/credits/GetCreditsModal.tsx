import { useState } from "react"
import { Sparkles, CreditCard, Crown, Loader2 } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { startCheckout, startLoadCheckout } from "@/lib/checkout"
import { purchaseFailureMessage } from "@/lib/purchase-refusal"
import { useBillingPlans } from "@/ee/hooks/queries/use-billing-queries"
import { monthlyCreditsOf } from "@/ee/lib/plan-price-ids"
import { checkoutPriceIdOf, cycleOf, figuresFromPlans } from "@/app/pricing/pricing-figures"
import type { BillingCycle } from "@/lib/pricing-data"
import { toast } from "sonner"
import { interpolateNodes, useT } from "@/lib/i18n"
import { creditUnits, creditUnitLabel } from "@/lib/credit-units"
import { moneyText } from "@/lib/money"
import { surfaceBillingSelfServe } from "@/lib/surface-selectors"
import { formatNumber } from "@/lib/i18n/format"
import { SalesTaxNote } from "@/components/sales-tax-note"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

interface GetCreditsModalProps {
  open: boolean
  onClose: () => void
  tier: string
  balance: number
  required: number
}

export function GetCreditsModal({
  open,
  onClose,
  tier,
  balance,
  required,
}: GetCreditsModalProps) {
  const t = useT()
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("annual")
  const [loadingId, setLoadingId] = useState<string | null>(null)

  const unit = creditUnitLabel(t("credits.unit.other"))
  const balanceFigure = <strong>{creditUnits(balance)}</strong>
  const runsLeft = required > 0 ? Math.floor(balance / required) : null

  const isFree = tier === "free"
  // Subscribe/upgrade and the packs sell the platform's credits — withheld on
  // a deployment without self-serve purchase; the cost/balance line stays.
  const selfServe = surfaceBillingSelfServe()
  // What this deployment sells, with the prices a checkout sends (a test-mode
  // deployment sells its own): nothing here is written in the app. Asked only
  // while the dialog is open and sells: it is mounted, closed, on every
  // published app and presentation.
  const { data: plans, isLoading: plansLoading } = useBillingPlans({ when: open && selfServe })

  const figures = plans ? figuresFromPlans(plans) : null
  // The plans on sale that give more credits a month than the account's own (which may no longer be on sale).
  const heldCredits = monthlyCreditsOf(tier, plans)
  const upgrades = (figures?.plans ?? []).filter((plan) => plan.id !== tier && (plan.credits === null || plan.credits > heldCredits))
  const packs = figures?.packs ?? []
  const currency = figures?.currency ?? "USD"
  const unpricedNote = <p role="status" className="text-xs text-muted-foreground">{t(plansLoading ? "common.loading" : "pricing.priceUnavailable")}</p>

  /** `itemId` is the plan's or the pack's own id. */
  async function handleCheckout(itemId: string, open: () => Promise<void>) {
    setLoadingId(itemId)
    try {
      await open()
    } catch (err) {
      toast.error(purchaseFailureMessage(err, t("pricing.failedOpenCheckout")), ...walletOfferToastArgs(err))
    } finally {
      setLoadingId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose() }}>
      <DialogContent className="sm:max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Sparkles className="w-5 h-5 text-primary-ink" />
            {t("credits.getMoreCreditsTitle")}
          </DialogTitle>
          {/* Each sentence is ONE key with its bold figures filled in, so a
              language places a number and the words around it itself (Korean
              attaches the counter: 4회). The gap between the two sentences
              comes from the dictionary, which leaves it empty in Japanese.
              With nothing to divide by, the balance sentence has its own key. */}
          <p className="text-sm text-muted-foreground">
            {interpolateNodes(t("credits.appCostSentence"), { amount: <strong>{creditUnits(required)}</strong>, unit })}
            {t("common.fragmentGap")}
            {runsLeft === null
              ? interpolateNodes(t("credits.balanceOnly"), { balance: balanceFigure, unit })
              : interpolateNodes(
                  t(runsLeft === 1 ? "credits.balanceEnoughFor.one" : "credits.balanceEnoughFor.other"),
                  { balance: balanceFigure, unit, n: <strong>{runsLeft}</strong> },
                )}
          </p>
        </DialogHeader>

        <div className="space-y-6 py-2">
          {/* Section 1: Subscribe / Upgrade */}
          {selfServe && (!figures || upgrades.length > 0) && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium flex items-center gap-2">
                  <Crown className="w-4 h-4 text-primary-ink" />
                  {isFree ? t("credits.subscribeMonthlyTitle") : t("credits.upgradePlanTitle")}
                </h3>
                <div className="flex items-center bg-muted rounded-full p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setBillingCycle("monthly")}
                    className={`px-2.5 py-1 rounded-full transition-colors ${
                      billingCycle === "monthly"
                        ? "bg-background shadow-sm font-medium"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t("pricing.monthly")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingCycle("annual")}
                    className={`px-2.5 py-1 rounded-full transition-colors ${
                      billingCycle === "annual"
                        ? "bg-background shadow-sm font-medium"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t("pricing.annual")}
                  </button>
                </div>
              </div>

              <div className="grid gap-2">
                {upgrades.slice(0, 3).map((plan) => {
                  // A plan sold billed monthly only shows its monthly price, named so, in both periods.
                  const cycle = cycleOf(plan, billingCycle)
                  const price = cycle === "annual" ? plan.yearly?.perMonth : plan.monthly?.price
                  const priceId = checkoutPriceIdOf(plan, billingCycle)
                  return (
                    <div
                      key={plan.id}
                      className="flex items-center justify-between rounded-lg border border-border p-3 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{plan.name}</span>
                          {cycle !== billingCycle && <span className="text-xs text-muted-foreground">{t("pricing.monthly")}</span>}
                        </div>
                        {plan.credits !== null && (
                          <p className="text-xs text-muted-foreground">
                            {t("pricing.creditsPerMoShort", { n: formatNumber(creditUnits(plan.credits)) })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {price !== undefined && <span className="text-sm font-semibold">{moneyText(price, currency)}{t("pricing.perMonthShort")}</span>}
                        <button
                          type="button"
                          onClick={() => priceId && handleCheckout(plan.id, () => startCheckout({ priceId, mode: "subscription" }))}
                          disabled={!priceId || loadingId === plan.id}
                          className="h-8 px-3 rounded-full text-xs font-medium text-white bg-cta hover:bg-cta-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
                        >
                          {loadingId === plan.id && <Loader2 className="w-3 h-3 animate-spin" />}
                          {t("pricing.cta.subscribe")}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
              {(!figures || upgrades.slice(0, 3).some((plan) => checkoutPriceIdOf(plan, billingCycle) === null)) && unpricedNote}
            </div>
          )}

          {/* Section 3: Top-up packs */}
          {selfServe && (
            <div className="space-y-3">
              <h3 className="text-sm font-medium flex items-center gap-2">
                <CreditCard className="w-4 h-4" />
                {t("credits.buyPacksTitle")}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {packs.map((pack) => {
                  const id = `pack-${pack.price}`
                  return (
                  <button
                    key={id}
                    type="button"
                    // A pack is a load of its price, at the packs' rate, as on the pricing page.
                    onClick={() => handleCheckout(id, () => startLoadCheckout(pack.price))}
                    disabled={loadingId === id}
                    className="relative flex flex-col items-center rounded-lg border border-border p-3 transition-all hover:border-[#ff0073]/50 hover:bg-[#ff0073]/5 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="text-lg font-bold">{formatNumber(creditUnits(pack.credits))}</span>
                    <span className="text-xs text-muted-foreground">{creditUnitLabel(t("credits.unit.other"))}</span>
                    <span className="mt-1 text-sm font-semibold">{moneyText(pack.price, currency)}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {moneyText(pack.price / creditUnits(pack.credits), currency, 4)}
                      {t("credits.perCreditSuffix", { u: creditUnitLabel(t("credits.unitShortLower")) })}
                    </span>
                  </button>
                  )
                })}
              </div>
              {packs.length === 0 && unpricedNote}
            </div>
          )}
          <SalesTaxNote tax={plans?.tax} currency={currency} className="block text-xs text-muted-foreground" />
        </div>
      </DialogContent>
    </Dialog>
  )
}
