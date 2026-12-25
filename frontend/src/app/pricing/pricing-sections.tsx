import type { BillingCycle, TierFeature } from "@/lib/pricing-data"
import { useT } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"
import { surfaceNavHidden } from "@/lib/surface-selectors"
import type { SalesTax } from "@/lib/sales-tax"
import { CycleToggle } from "./cycle-toggle"
import { FreeTierStrip } from "./free-tier-strip"
import { PlanCards } from "./plan-cards"
import { monthsFreeOnEveryPlan, type PricingFigures } from "./pricing-figures"
import { CYAN, PINK, SectionHeaderRow } from "./pricing-parts"
import { TOPUP_SECTION_ID } from "./topup-anchor"
import { TopupSection } from "./topup-section"

export interface PricingSectionsProps {
  /** Every figure the page shows; `null` while it loads or where nothing could be read. */
  readonly figures: PricingFigures | null
  /** The sales tax added at checkout; undefined where none is. */
  readonly tax?: SalesTax
  readonly figuresLoading: boolean
  /** What a plan that cannot be bought now says: the server's own words for a refusal, else try again shortly. */
  readonly unpricedNote: string
  readonly featureText: (feature: TierFeature) => string
  readonly signedIn: boolean
  /** The visitor would pay a first month's price: nobody yet, or an account that never paid. */
  readonly firstMonth: boolean
  /** The account's plan ("You're on X"); `null` while signed out or not read. */
  readonly currentPlanName: string | null
  readonly currentTierId: string | null
  readonly loadingTier: string | null
  readonly subLoading: boolean
  readonly plansLoading: boolean
  readonly cycle: BillingCycle
  readonly onCycle: (cycle: BillingCycle) => void
  readonly buttonLabel: (planId: string) => string
  readonly onChoose: (planId: string, priceId: string | null) => void
  readonly onSignIn: () => void
  readonly topupBalance: number | undefined
  readonly loadingTopup: boolean
  readonly onLoad: (amountUsd: number) => void
}

/**
 * The page's plans and top-ups (the content of the hosted header's pricing
 * block where it is on the page): the billing switch, the plan cards, the free
 * tier strip and the top-up section.
 *
 * Decided on 6 December 2026: nobody is left without the buttons the page
 * gave them. While nothing could be read, a guest is asked to sign in where
 * the cards were, the free strip keeps its Start Free (naming no figure), and
 * any whole amount can still be loaded.
 */
export function PricingSections(props: PricingSectionsProps) {
  const t = useT()
  const { figures, figuresLoading, signedIn, currentTierId } = props
  const freeShown = !currentTierId && (figures ? figures.free !== null : !figuresLoading)
  const days = figures?.packValidityDays ?? null
  // A deployment without the developer tools sells packs as an add-on to a plan: the site's own tools need one.
  const forDevelopers = !surfaceNavHidden("integrations")
  return (
    <>
      {/* Header: subtitle + billing-cycle toggle */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: 32,
          flexWrap: "wrap",
          marginBottom: 34,
        }}
      >
        <p style={{ fontSize: 15, color: "var(--blg-t2)", margin: "8px 0 0", maxWidth: 560 }}>
          {props.currentPlanName && (
            <>
              {/* The plan name is a Latin product name, so the space
                  before it stays in every language; the gap after the
                  sentence comes from the dictionary. */}
              {t("pricing.onPlanPrefix")}{" "}
              <span style={{ color: "var(--blg-t1)", fontWeight: 600 }}>{props.currentPlanName}</span>
              {t("pricing.onPlanSuffix")}{t("common.fragmentGap")}
            </>
          )}
          {t("pricing.subscribeSubtitle")}
        </p>
        <CycleToggle cycle={props.cycle} onCycle={props.onCycle} monthsFree={figures ? monthsFreeOnEveryPlan(figures.plans) : null} />
      </div>

      {/* SUBSCRIPTION PLANS */}
      <SectionHeaderRow
        dotColor={PINK}
        labelColor="var(--blg-pink-text)"
        label={t("pricing.subscriptionPlansLabel")}
        note={t("pricing.subscriptionPlansNote")}
        margin="0 0 16px"
      />
      <PlansArea {...props} />

      {/* FREE TIER strip — acquisition pitch for guests; "you're on this
          plan" for signed-in free/payg; hidden for paid subscribers. */}
      {freeShown && (
        <FreeTierStrip
          free={figures?.free ?? null}
          signedIn={signedIn}
          disabled={props.loadingTier === "free" || props.subLoading}
          buttonLabel={props.buttonLabel("free")}
          onStart={() => props.onChoose("free", null)}
          featureText={props.featureText}
        />
      )}

      {/* TOP-UP CREDITS — header row from the mock; the card below keeps the
          founder's amended design (TopupSection). The wrapper is what a
          "buy credits" link opens the page at (topup-anchor.ts). */}
      <div id={TOPUP_SECTION_ID}>
        {!figuresLoading && (
          <>
            <SectionHeaderRow
              dotColor={CYAN}
              labelColor="var(--prc-cyan-text)"
              label={t("pricing.topupCreditsLabel")}
              note={
                days === null
                  ? t(forDevelopers ? "pricing.topupCreditsNoteNoDays" : "pricing.topupAddOnNoteNoDays")
                  : t(forDevelopers ? "pricing.topupCreditsNote" : "pricing.topupAddOnNote", { days: formatNumber(days) })
              }
              margin="46px 0 16px"
            />
            <TopupSection
              packs={figures?.packs ?? []}
              currency={figures?.currency ?? null}
              custom={figures?.custom ?? null}
              tax={props.tax}
              validityDays={days}
              topupBalance={props.topupBalance}
              loading={props.loadingTopup}
              onLoad={props.onLoad}
            />
          </>
        )}
      </div>
      <p className="mt-4 text-center text-xs text-muted-foreground">
        {t(forDevelopers ? "pricing.topupDeveloperNotice" : "pricing.topupAddOnNotice")}
      </p>
    </>
  )
}

/** The plan cards, or what stands in their place: loading, a sign-in for a guest, nothing on sale, or why nothing can be bought. */
function PlansArea({ figures, figuresLoading, unpricedNote, signedIn, onSignIn, ...props }: PricingSectionsProps) {
  const t = useT()
  if (figures && figures.plans.length > 0) {
    return (
      <PlanCards
        plans={figures.plans}
        currency={figures.currency}
        firstMonth={props.firstMonth}
        tax={props.tax}
        recommendedPlanId={figures.recommendedPlanId}
        cycle={props.cycle}
        signedIn={signedIn}
        currentTierId={props.currentTierId}
        loadingTier={props.loadingTier}
        subLoading={props.subLoading}
        plansLoading={props.plansLoading}
        unpricedNote={unpricedNote}
        buttonLabel={props.buttonLabel}
        onChoose={props.onChoose}
        featureText={props.featureText}
      />
    )
  }
  const status = { fontSize: 13, color: "var(--blg-t2)" } as const
  if (figuresLoading) {
    // The cards' room held, so the page below them does not jump.
    return <p role="status" style={{ ...status, minHeight: 480 }}>{t("common.loading")}</p>
  }
  if (figures) return <p role="status" style={status}>{t("pricing.noPlansOnSale")}</p>
  if (!signedIn) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
        <p style={{ ...status, margin: 0 }}>{t("pricing.signInToSeePlans")}</p>
        <button
          type="button"
          onClick={onSignIn}
          style={{ fontFamily: "inherit", fontSize: 14, fontWeight: 700, padding: "11px 26px", borderRadius: 11, cursor: "pointer", background: PINK, border: "none", color: "#fff" }}
        >
          {t("auth.signIn")}
        </button>
      </div>
    )
  }
  return <p role="status" style={status}>{unpricedNote}</p>
}
