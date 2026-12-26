import type { BillingCycle, TierFeature } from "@/lib/pricing-data"
import { useT, type MessageKey } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"
import { creditUnits } from "@/lib/credit-units"
import { moneyText } from "@/lib/money"
import { SalesTaxNote } from "@/components/sales-tax-note"
import type { SalesTax } from "@/lib/sales-tax"
import { MONO, PINK } from "./pricing-parts"
import { checkoutPriceIdOf, cycleOf, everyPlanRunsEveryModel, planFeatureLines, type PlanFigures } from "./pricing-figures"

/** Audience lines from the mock's plan data, keyed by plan id (a plan with none shows none). */
const TIER_AUDIENCE_KEY: Readonly<Record<string, MessageKey>> = {
  basic: "pricing.audience.basic",
  starter: "pricing.audience.standard",
  standard: "pricing.audience.standard",
  pro: "pricing.audience.pro",
  business: "pricing.audience.business",
}

export interface PlanCardsProps {
  readonly plans: readonly PlanFigures[]
  /** The currency of their prices. */
  readonly currency: string
  /** Say what the first month costs, where a plan has a price for it. */
  readonly firstMonth: boolean
  /** The sales tax added at checkout; undefined where none is. */
  readonly tax?: SalesTax
  readonly recommendedPlanId: string | null
  readonly cycle: BillingCycle
  readonly signedIn: boolean
  readonly currentTierId: string | null
  readonly loadingTier: string | null
  readonly subLoading: boolean
  readonly plansLoading: boolean
  readonly unpricedNote: string
  readonly buttonLabel: (planId: string) => string
  readonly onChoose: (planId: string, priceId: string | null) => void
  readonly featureText: (feature: TierFeature) => string
}

/** The paid plans' cards: every figure from the platform (`pricing-figures.ts`), and each button buys the price id of the answer its price is from. */
export function PlanCards(props: PlanCardsProps) {
  const everyModel = everyPlanRunsEveryModel(props.plans)
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))",
        gap: 18,
        alignItems: "stretch",
      }}
    >
      {props.plans.map((plan) => (
        <PlanCard key={plan.id} plan={plan} everyModel={everyModel} {...props} />
      ))}
    </div>
  )
}

interface PlanCardProps extends PlanCardsProps {
  readonly plan: PlanFigures
  readonly everyModel: boolean
}

function PlanCard({ plan, currency, firstMonth: forNewCustomer, tax, everyModel, recommendedPlanId, cycle, signedIn, currentTierId, loadingTier, subLoading, plansLoading, unpricedNote, buttonLabel, onChoose, featureText }: PlanCardProps) {
  const t = useT()
  const annual = cycleOf(plan, cycle) === "annual"
  // The plan the platform marks as recommended (decided on 6 December 2026: said as "Recommended", which is what the answer states).
  const isRecommended = plan.id === recommendedPlanId
  const shown = annual ? (plan.yearly ? { price: plan.yearly.perMonth, struck: plan.yearly.struck } : null) : plan.monthly
  const priceId = checkoutPriceIdOf(plan, cycle)
  // Not sold in this cycle now; or, signed in, no price id to check out (signed out, the click only leads to sign-in).
  const unpriced = shown === null || (signedIn && priceId === null)
  const disabled = plan.id === currentTierId || loadingTier === plan.id || subLoading || unpriced
  const firstMonth = !annual && forNewCustomer ? (plan.monthly?.firstMonth ?? null) : null
  const audience = TIER_AUDIENCE_KEY[plan.id]

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        padding: "28px 26px 26px",
        borderRadius: 18,
        position: "relative",
        ...(isRecommended
          ? {
              border: `1px solid ${PINK}`,
              background: "var(--prc-pop-bg)",
              boxShadow: "var(--prc-pop-shadow)",
            }
          : {
              border: "1px solid var(--prc-card-border)",
              background: "var(--prc-card-bg)",
            }),
      }}
    >
      {isRecommended && (
        <span
          style={{
            fontFamily: MONO,
            fontSize: 11,
            letterSpacing: "0.16em",
            color: PINK,
            marginBottom: 14,
            display: "block",
          }}
        >
          {t("pricing.recommendedBadge")}
        </span>
      )}
      <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: "-0.02em" }}>{plan.name}</div>
      <div style={{ fontSize: 13, color: "var(--blg-t2-dim)", marginTop: 5 }}>{audience ? t(audience) : ""}</div>

      {shown && (
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 26 }}>
          {shown.struck !== null && (
            <span
              style={{
                fontSize: 20,
                fontWeight: 600,
                color: "var(--prc-strike)",
                textDecoration: "line-through",
              }}
            >
              {moneyText(shown.struck, currency)}
            </span>
          )}
          <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: "-0.04em" }}>{moneyText(shown.price, currency)}</span>
          <span style={{ fontSize: 14, color: "var(--blg-t2)" }}>{t("pricing.perMonthShort")}</span>
        </div>
      )}
      {firstMonth !== null && (
        <div style={{ fontSize: 15, fontWeight: 600, color: "var(--blg-pink-text)", marginTop: 6 }}>
          {t("pricing.firstMonthPrice", { amount: moneyText(firstMonth, currency) })}
        </div>
      )}
      {plan.credits !== null && (
        <div style={{ fontFamily: MONO, fontSize: 12.5, letterSpacing: "0.06em", marginTop: 10 }}>
          <span style={{ color: PINK, fontWeight: 700 }}>{formatNumber(creditUnits(plan.credits))}</span>
          <span style={{ color: "var(--blg-t2-mono)" }}> {t("pricing.creditsPerMoBadge")}</span>
        </div>
      )}
      {shown && (
        <div
          style={{
            fontFamily: MONO,
            fontSize: 11,
            letterSpacing: "0.06em",
            color: "var(--blg-t3)",
            marginTop: 5,
          }}
        >
          {!annual || !plan.yearly
            ? t("pricing.billedMonthlyBadge")
            : plan.yearly.savesPerYear !== null
              ? t("pricing.perYearSaveBadge", { amount: moneyText(plan.yearly.price, currency), savings: moneyText(plan.yearly.savesPerYear, currency) })
              : t("pricing.perYearBadge", { amount: moneyText(plan.yearly.price, currency) })}
        </div>
      )}
      {/* What the card is charged each time: the month's price, or the whole year's. */}
      {shown && tax && (
        <div style={{ fontSize: 12.5, color: "var(--blg-t2)", marginTop: 6 }}>
          <SalesTaxNote tax={tax} currency={currency} price={annual && plan.yearly ? plan.yearly.price : shown.price} />
        </div>
      )}

      <div style={{ height: 1, background: "var(--prc-divider)", margin: "22px 0 20px" }} />

      <div style={{ display: "flex", flexDirection: "column", gap: 13, flex: 1 }}>
        {planFeatureLines(plan, everyModel).map((f) => (
          <div
            key={f.key}
            style={{
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
              fontSize: 13.5,
              color: "var(--blg-t1-body)",
            }}
          >
            <span style={{ color: PINK, fontSize: 13, lineHeight: 1.4 }}>✓</span>
            <span>{featureText(f)}</span>
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={() => onChoose(plan.id, priceId)}
        style={{
          marginTop: 24,
          width: "100%",
          fontFamily: "inherit",
          fontSize: 14,
          fontWeight: 700,
          padding: 14,
          borderRadius: 11,
          cursor: disabled ? "default" : "pointer",
          ...(isRecommended
            ? { background: PINK, border: "none", color: "#fff" }
            : {
                background: "transparent",
                border: "1px solid var(--prc-border-strong)",
                color: "var(--blg-t1-btn)",
              }),
          ...(disabled ? { opacity: 0.55 } : {}),
        }}
      >
        {buttonLabel(plan.id)}
      </button>
      {unpriced && !plansLoading && (
        <p style={{ marginTop: 8, fontSize: 12, textAlign: "center", color: "var(--blg-t2)" }}>{unpricedNote}</p>
      )}
    </div>
  )
}
