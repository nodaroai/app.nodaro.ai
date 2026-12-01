import { useState, useEffect, useRef } from "react"
import { hasCredits } from "@/lib/edition"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { useAuth } from "@/hooks/use-auth"
import {
  PRICING_TIERS,
  getTierPrice,
  getAnnualSavingsDollars,
  type BillingCycle,
  type TierFeature,
} from "@/lib/pricing-data"
import { openStripePage, startCheckout, startLoadCheckout } from "@/lib/checkout"
import { BillingPlansError, PlanChangePaymentRequiredError } from "@/lib/api"
import { toast } from "sonner"
import { useBillingPlans, useSubscription, useChangePlanMutation } from "@/ee/hooks/queries/use-billing-queries"
import { planCheckoutPriceId, subscriptionTierId } from "@/ee/lib/plan-price-ids"
import { useUserCredits } from "@/ee/hooks/queries/use-credits-queries"
import { TopupSection } from "./topup-section"
import { TOPUP_SECTION_ID } from "./topup-anchor"
import { useT, type MessageKey } from "@/lib/i18n"
import { tierDisplayName } from "@/lib/tier-display-name"
import { PersonalFreeCreditsOnly } from "@/components/billing/personal-free-credits-only"
import { creditUnits } from "@/lib/credit-units"
import { formatNumber } from "@/lib/i18n/format"
import { whenActivated } from "@/lib/prerender"
import { surfaceBillingSelfServe } from "@/lib/surface-selectors"
import { createClient } from "@/lib/supabase"

/**
 * Theme-aware pricing page, ported 1:1 from the designer's Pricing mocks
 * (dark: sister folder `Pricing/`; light: pricing-lite, 2026-08-12). Colors
 * resolve through the `--blg-*` / `--prc-*` tokens in globals.css (`:root` =
 * light values from the lite mock, `.dark` = the original dark constants),
 * so the page follows the app theme.
 */

const PINK = "var(--blg-pink)"
const CYAN = "var(--blg-cyan)"
const MONO = "'JetBrains Mono Variable','JetBrains Mono',monospace"

/** Audience lines from the mock's plan data, keyed by tier id. */
const TIER_AUDIENCE_KEY: Record<string, MessageKey> = {
  basic: "pricing.audience.basic",
  standard: "pricing.audience.standard",
  pro: "pricing.audience.pro",
  business: "pricing.audience.business",
}

/** Credits get their own mono line on the card, so drop the feature restating them. */
const CREDITS_FEATURE_KEY: MessageKey = "pricing.feat.creditsPerMonth"

interface SectionHeaderRowProps {
  readonly dotColor: string
  readonly labelColor: string
  readonly label: string
  readonly note: string
  readonly margin: string
}

/** "● LABEL  note ————" section-header row from the mock. */
function SectionHeaderRow({ dotColor, labelColor, label, note, margin }: SectionHeaderRowProps) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, margin }}>
      <span style={{ width: 7, height: 7, borderRadius: 99, background: dotColor }} />
      <span style={{ fontFamily: MONO, fontSize: 11, letterSpacing: "0.16em", color: labelColor }}>
        {label}
      </span>
      <span style={{ fontSize: 12.5, color: "var(--blg-t3-note)" }}>{note}</span>
      <span style={{ flex: 1, height: 1, background: "var(--prc-rule)" }} />
    </div>
  )
}

export default function PricingPage() {
  const t = useT()
  const { user, loading: authLoading } = useAuth()
  // The prices this deployment sells: a checkout sends only these (a test-mode
  // deployment sells its own). Above the edition gate below, so the hook order
  // never depends on it. Where the deployment does not sell to its users, a
  // signed-in visitor still asks: its billing account may buy, and the server
  // answers by checkout's own rule.
  const {
    data: plans,
    isPending: plansPending,
    isLoading: plansLoading,
    isFetching: plansFetching,
    error: plansError,
  } = useBillingPlans({ when: surfaceBillingSelfServe() || !!user })
  // What a paid plan without a listed price says: the server's own words for a refusal, else try again shortly.
  const unpricedNote =
    plansError instanceof BillingPlansError && plansError.status < 500 && plansError.serverMessage
      ? plansError.serverMessage
      : t("pricing.priceUnavailable")
  /** A tier feature in the interface language, its numbers formatted for the locale. */
  const featureText = (f: TierFeature): string =>
    t(f.key, f.vars && Object.fromEntries(Object.entries(f.vars).map(([k, v]) => [k, typeof v === "number" ? formatNumber(v) : v])))

  // Opened at the top-up section ("Buy Credits" in the not-enough-credits
  // dialog): the page is built by script, so the browser's own jump to the
  // fragment found nothing to jump to. Bring the section into view here.
  // Again once the plans above it have loaded: their cards take their room
  // then, and would push the section back out of view. Above the edition gate
  // too: an edition with nothing to sell has no such section, and this finds
  // none.
  const { hash } = useLocation()
  useEffect(() => {
    if (hash !== `#${TOPUP_SECTION_ID}`) return
    document.getElementById(TOPUP_SECTION_ID)?.scrollIntoView({ block: "start" })
  }, [hash, plansPending])

  // Editions without billing have nothing to sell here — and the ?plan=
  // effect below auto-starts a Stripe checkout with no click, which 404s on a
  // self-host and surfaces as a bare "Not Found" toast (community grind,
  // 2026-08-13). Every other billing surface self-gates the same way.
  if (!hasCredits()) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
        <h1 className="text-xl font-semibold">{t("pricing.notPartOfEdition")}</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          {t("pricing.selfHostNotice")}
        </p>
      </div>
    )
  }

  return (
    <PricingPlans
      user={user}
      authLoading={authLoading}
      plans={plans}
      plansPending={plansPending}
      plansLoading={plansLoading}
      plansFetching={plansFetching}
      unpricedNote={unpricedNote}
      featureText={featureText}
    />
  )
}

/** The session's access token, or none when there is no session or it cannot be read. */
async function sessionToken(): Promise<string | undefined> {
  try {
    const { data } = await createClient().auth.getSession()
    return data.session?.access_token ?? undefined
  } catch {
    return undefined
  }
}

interface PricingPlansProps {
  readonly user: ReturnType<typeof useAuth>["user"]
  readonly authLoading: boolean
  readonly plans: ReturnType<typeof useBillingPlans>["data"]
  readonly plansPending: boolean
  readonly plansLoading: boolean
  readonly plansFetching: boolean
  /** What a paid plan without a listed price says. */
  readonly unpricedNote: string
  /** A tier feature in the interface language. */
  readonly featureText: (f: TierFeature) => string
}

/**
 * The plans and top-ups, on an edition that sells them. A component of its
 * own so its hooks never follow the edition gate in `PricingPage`.
 */
function PricingPlans({
  user,
  authLoading,
  plans,
  plansPending,
  plansLoading,
  plansFetching,
  unpricedNote,
  featureText,
}: PricingPlansProps) {
  const t = useT()
  const navigate = useNavigate()
  const [loadingTier, setLoadingTier] = useState<string | null>(null)
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("annual")
  const [searchParams] = useSearchParams()
  const autoCheckoutTriggered = useRef(false)
  const autoCheckoutUnavailableShown = useRef(false)

  const { data: subscription, isLoading: subLoading } = useSubscription(user?.id)
  const changePlanMutation = useChangePlanMutation()
  const { data: creditBalance } = useUserCredits(user?.id)
  const [loadingTopup, setLoadingTopup] = useState(false)

  // The funnel's "pricing opened" step, once per mount and once the page is
  // shown (a prerendered page that is never shown opened nothing). It carries
  // the session, so the server also notes the account's own pricing step.
  // Loaded on demand, like every Cloud-only piece a core page reaches.
  const pricingOpenSent = useRef(false)
  const signedIn = Boolean(user)
  useEffect(() => {
    if (!hasCredits() || authLoading) return
    return whenActivated(() => {
      if (pricingOpenSent.current) return
      pricingOpenSent.current = true
      Promise.all([import("@/ee/lib/site-step"), sessionToken()])
        .then(([{ sendSiteStep }, token]) => sendSiteStep({ mark: "pricing_open", signedIn }, token))
        .catch(() => {})
    })
  }, [authLoading, signedIn])

  async function handleLoadCredits(amountUsd: number) {
    if (!user) {
      navigate("/login?redirect=/pricing")
      return
    }
    setLoadingTopup(true)
    try {
      await startLoadCheckout(amountUsd)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("pricing.failedOpenCheckout"))
      setLoadingTopup(false)
    }
  }

  // Derive current tier from the account's live subscription (a payment being
  // retried, or whose retries ended unpaid, is still the account's plan)
  const isActiveSub = subscription &&
    (subscription.status === "active" || subscription.status === "past_due" || subscription.status === "unpaid")
  const currentTierId = isActiveSub ? subscriptionTierId(subscription.stripe_price_id, plans) : null

  // Auto-open Stripe checkout when redirected from login with ?plan= param
  useEffect(() => {
    // Wait for a settled answer: a cached failure that is being fetched again is not one.
    if (authLoading || subLoading || plansPending || plansFetching || autoCheckoutTriggered.current) return
    const planParam = searchParams.get("plan")
    if (!planParam || !user || isActiveSub) return

    const tier = PRICING_TIERS.find((t) => t.id === planParam)
    if (!tier) return

    const priceId = planCheckoutPriceId(tier, billingCycle, plans)

    // Never from a prerendered page nobody has seen yet (lib/prerender.ts):
    // checkout must open only for a visitor who is looking at it. A plan the
    // deployment lists no price for says so, once, and the checkout stays
    // pending: it opens if the list later names the price.
    return whenActivated(() => {
      if (autoCheckoutTriggered.current) return
      if (priceId) {
        autoCheckoutTriggered.current = true
        handleSubscribe(tier.id, priceId)
      } else if (!autoCheckoutUnavailableShown.current) {
        autoCheckoutUnavailableShown.current = true
        toast.error(unpricedNote)
      }
    })
  }, [authLoading, subLoading, plansPending, plansFetching, plans, user, isActiveSub, searchParams, billingCycle, unpricedNote])

  // Whether any paid tier has annual savings (for the toggle badge)
  const hasAnnualSavings = PRICING_TIERS.some((t) => t.priceMonthly > 0 && t.priceAnnual < t.priceMonthly)

  async function handleSubscribe(tierId: string, priceId: string | null) {
    if (tierId === "free") {
      navigate("/projects")
      return
    }

    if (!user) {
      navigate(`/login?plan=${tierId}`)
      return
    }

    // A paid plan this deployment lists no price for right now: say so, and
    // never check out another price (pricing-data's are the live ones).
    if (!priceId) {
      toast.error(unpricedNote)
      return
    }

    setLoadingTier(tierId)
    try {
      if (isActiveSub) {
        await changePlanMutation.mutateAsync({ userId: user.id, priceId })
        toast.success(t("pricing.planChanged"))
        navigate("/billing?success=true")
      } else {
        // New subscription → Stripe Checkout (opens in a new tab when embedded,
        // since Stripe can't be iframed). See startCheckout.
        await startCheckout({ priceId, mode: "subscription" })
      }
    } catch (err) {
      // An upgrade waits on its payment: send the user to the invoice, where
      // paying it applies the new plan.
      if (err instanceof PlanChangePaymentRequiredError && err.invoiceUrl) {
        toast.info(t("pricing.planChangePaymentRequired"))
        openStripePage(err.invoiceUrl)
        return
      }
      const message = err instanceof Error ? err.message : t("pricing.somethingWentWrong")
      toast.error(message)
    } finally {
      setLoadingTier(null)
    }
  }

  function getButtonLabel(tierId: string): string {
    if (loadingTier === tierId) return t("pricing.processing")
    if (tierId === currentTierId) return t("pricing.currentPlan")
    if (currentTierId) return t("pricing.switchPlan")
    return t(PRICING_TIERS.find((tr) => tr.id === tierId)?.cta ?? "pricing.cta.subscribe")
  }

  const annual = billingCycle === "annual"
  const paidTiers = PRICING_TIERS.filter((t) => t.priceMonthly > 0)
  const freeTier = PRICING_TIERS.find((t) => t.id === "free")

  // "You're on X" — effective tier from the balance endpoint (covers free,
  // payg, and subscribed states); hidden while signed out / not loaded.
  const effectiveTier = creditBalance?.effectiveTier
  const currentPlanName = effectiveTier
    ? tierDisplayName(effectiveTier, t) ??
      effectiveTier.charAt(0).toUpperCase() + effectiveTier.slice(1)
    : null

  return (
    <div className="min-h-full" style={{ background: "var(--prc-bg)", color: "var(--blg-t1)" }}>
      <div className="px-5 pt-10 pb-16 sm:px-14 sm:pt-14 sm:pb-[90px]">
        <div style={{ maxWidth: 1280, margin: "0 auto" }}>
          {/* Header: title + billing-cycle toggle */}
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
            <div>
              <h1 style={{ fontSize: 36, fontWeight: 700, letterSpacing: "-0.03em", margin: 0 }}>
                {t("pricing.pageTitle")}
              </h1>
              <p style={{ fontSize: 15, color: "var(--blg-t2)", margin: "8px 0 0", maxWidth: 560 }}>
                {currentPlanName && (
                  <>
                    {/* The plan name is a Latin product name, so the space
                        before it stays in every language; the gap after the
                        sentence comes from the dictionary. */}
                    {t("pricing.onPlanPrefix")}{" "}
                    <span style={{ color: "var(--blg-t1)", fontWeight: 600 }}>{currentPlanName}</span>
                    {t("pricing.onPlanSuffix")}{t("common.fragmentGap")}
                  </>
                )}
                {t("pricing.subscribeSubtitle")}
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <button
                type="button"
                onClick={() => setBillingCycle("monthly")}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 14,
                  fontWeight: 600,
                  color: annual ? "var(--blg-t2-dim)" : "var(--blg-t1)",
                }}
              >
                {t("pricing.monthly")}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={annual}
                aria-label={t("pricing.billAnnuallyAria")}
                onClick={() => setBillingCycle(annual ? "monthly" : "annual")}
                style={{
                  width: 52,
                  height: 28,
                  borderRadius: 99,
                  border: "none",
                  cursor: "pointer",
                  padding: 3,
                  display: "flex",
                  justifyContent: annual ? "flex-end" : "flex-start",
                  background: annual ? PINK : "var(--prc-toggle-off)",
                  transition: "background .2s",
                }}
              >
                <span style={{ width: 22, height: 22, borderRadius: 99, background: "#fff", display: "block" }} />
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle("annual")}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 14,
                  fontWeight: 600,
                  color: annual ? "var(--blg-t1)" : "var(--blg-t2-dim)",
                }}
              >
                {t("pricing.annual")}
              </button>
              {hasAnnualSavings && (
                <span
                  style={{
                    fontFamily: MONO,
                    fontSize: 11,
                    letterSpacing: "0.12em",
                    color: "var(--prc-pink-strong)",
                    border: "1px solid var(--prc-pink-border)",
                    background: "var(--prc-pink-chip)",
                    borderRadius: 99,
                    padding: "5px 11px",
                  }}
                >
                  {t("pricing.twoMonthsFreeBadge")}
                </span>
              )}
            </div>
          </div>

          {/* SUBSCRIPTION PLANS */}
          <SectionHeaderRow
            dotColor={PINK}
            labelColor="var(--blg-pink-text)"
            label={t("pricing.subscriptionPlansLabel")}
            note={t("pricing.subscriptionPlansNote")}
            margin="0 0 16px"
          />

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))",
              gap: 18,
              alignItems: "stretch",
            }}
          >
            {paidTiers.map((tier) => {
              const isPopular = !!tier.highlighted
              const displayPrice = getTierPrice(tier, billingCycle)
              const priceId = planCheckoutPriceId(tier, billingCycle, plans)
              // Signed in, a plan needs the price this deployment lists; signed out, the click only leads to sign-in.
              const unpriced = !!user && priceId === null
              const savingsDollars = getAnnualSavingsDollars(tier)
              const disabled = tier.id === currentTierId || loadingTier === tier.id || subLoading || unpriced
              const cardFeatures = tier.features.filter((f) => f.key !== CREDITS_FEATURE_KEY)

              return (
                <div
                  key={tier.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    padding: "28px 26px 26px",
                    borderRadius: 18,
                    position: "relative",
                    ...(isPopular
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
                  {isPopular && (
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
                      {t("pricing.mostPopularBadge")}
                    </span>
                  )}
                  <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: "-0.02em" }}>{tier.name}</div>
                  <div style={{ fontSize: 13, color: "var(--blg-t2-dim)", marginTop: 5 }}>
                    {TIER_AUDIENCE_KEY[tier.id] ? t(TIER_AUDIENCE_KEY[tier.id]) : ""}
                  </div>

                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 26 }}>
                    {annual && (
                      <span
                        style={{
                          fontSize: 20,
                          fontWeight: 600,
                          color: "var(--prc-strike)",
                          textDecoration: "line-through",
                        }}
                      >
                        ${tier.priceMonthly}
                      </span>
                    )}
                    <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: "-0.04em" }}>
                      ${displayPrice}
                    </span>
                    <span style={{ fontSize: 14, color: "var(--blg-t2)" }}>{t("pricing.perMonthShort")}</span>
                  </div>
                  <div style={{ fontFamily: MONO, fontSize: 12.5, letterSpacing: "0.06em", marginTop: 10 }}>
                    <span style={{ color: PINK, fontWeight: 700 }}>{formatNumber(creditUnits(tier.credits))}</span>
                    <span style={{ color: "var(--blg-t2-mono)" }}> {t("pricing.creditsPerMoBadge")}</span>
                  </div>
                  <div
                    style={{
                      fontFamily: MONO,
                      fontSize: 11,
                      letterSpacing: "0.06em",
                      color: "var(--blg-t3)",
                      marginTop: 5,
                    }}
                  >
                    {annual
                      ? t("pricing.perYearSaveBadge", { amount: tier.priceAnnual * 12, savings: savingsDollars })
                      : t("pricing.billedMonthlyBadge")}
                  </div>

                  <div style={{ height: 1, background: "var(--prc-divider)", margin: "22px 0 20px" }} />

                  <div style={{ display: "flex", flexDirection: "column", gap: 13, flex: 1 }}>
                    {cardFeatures.map((f) => (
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
                    onClick={() => handleSubscribe(tier.id, priceId)}
                    style={{
                      marginTop: 24,
                      width: "100%",
                      fontFamily: "inherit",
                      fontSize: 14,
                      fontWeight: 700,
                      padding: 14,
                      borderRadius: 11,
                      cursor: disabled ? "default" : "pointer",
                      ...(isPopular
                        ? { background: PINK, border: "none", color: "#fff" }
                        : {
                            background: "transparent",
                            border: "1px solid var(--prc-border-strong)",
                            color: "var(--blg-t1-btn)",
                          }),
                      ...(disabled ? { opacity: 0.55 } : {}),
                    }}
                  >
                    {getButtonLabel(tier.id)}
                  </button>
                  {unpriced && !plansLoading && (
                    <p style={{ marginTop: 8, fontSize: 12, textAlign: "center", color: "var(--blg-t2)" }}>{unpricedNote}</p>
                  )}
                </div>
              )
            })}
          </div>

          {/* FREE TIER strip — acquisition pitch for guests; "you're on this
              plan" for signed-in free/payg; hidden for paid subscribers. */}
          {freeTier && !currentTierId && (
            <PersonalFreeCreditsOnly>
              <div
                style={{
                  border: "1px dashed var(--prc-border-strong)",
                  borderRadius: 16,
                  padding: "24px 28px",
                  marginTop: 18,
                  display: "flex",
                  alignItems: "center",
                  gap: 28,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ flex: 1, minWidth: 340 }}>
                  <div
                    style={{
                      fontFamily: MONO,
                      fontSize: 11,
                      letterSpacing: "0.16em",
                      color: "var(--prc-pink-strong)",
                      marginBottom: 9,
                    }}
                  >
                    {t("pricing.freeTierBadge")}
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 600 }}>
                    {user ? (
                      <>
                        {t("pricing.onThisPlanPrefix")}{t("common.fragmentGap")}
                        <span style={{ fontWeight: 800 }}>
                          {t("pricing.freeCreditsCount", { credits: formatNumber(creditUnits(freeTier.credits)) })}
                        </span>{t("common.fragmentGap")}
                        {t("pricing.includedAtSignup")}
                      </>
                    ) : (
                      <>
                        {t("pricing.tryEverythingPrefix")}{t("common.fragmentGap")}
                        <span style={{ fontWeight: 800 }}>
                          {t("pricing.freeCreditsCount", { credits: formatNumber(creditUnits(freeTier.credits)) })}
                        </span>{t("common.fragmentGap")}
                        {t("pricing.noCreditCardSuffix")}
                      </>
                    )}
                  </div>
                  <div
                    style={{
                      fontFamily: MONO,
                      fontSize: 11,
                      letterSpacing: "0.08em",
                      color: "var(--blg-t3-dim)",
                      marginTop: 10,
                    }}
                  >
                    {freeTier.features.map(featureText).join(" · ").toUpperCase()}
                  </div>
                </div>
                {user ? (
                  <span
                    style={{
                      fontFamily: MONO,
                      fontSize: 11,
                      letterSpacing: "0.14em",
                      color: "var(--prc-pink-strong)",
                      border: "1px solid var(--prc-pink-border)",
                      background: "var(--prc-pink-chip)",
                      borderRadius: 99,
                      padding: "9px 18px",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {t("pricing.currentPlanBadge")}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={loadingTier === "free" || subLoading}
                    onClick={() => handleSubscribe("free", null)}
                    className="bg-transparent border border-[var(--blg-pink)] text-[var(--blg-pink)] hover:bg-[var(--blg-pink)] hover:text-white"
                    style={{
                      fontFamily: "inherit",
                      fontSize: 14,
                      fontWeight: 700,
                      padding: "13px 34px",
                      borderRadius: 11,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      ...(loadingTier === "free" || subLoading ? { opacity: 0.55, cursor: "default" } : {}),
                    }}
                  >
                    {getButtonLabel("free")}
                  </button>
                )}
              </div>
            </PersonalFreeCreditsOnly>
          )}

          {/* TOP-UP CREDITS — header row from the mock; the card below keeps the
              founder's amended design (TopupSection). The wrapper is what a
              "buy credits" link opens the page at (topup-anchor.ts). */}
          <div id={TOPUP_SECTION_ID}>
            <SectionHeaderRow
              dotColor={CYAN}
              labelColor="var(--prc-cyan-text)"
              label={t("pricing.topupCreditsLabel")}
              note={t("pricing.topupCreditsNote")}
              margin="46px 0 16px"
            />
            <TopupSection
              topupBalance={user ? creditBalance?.topup : undefined}
              loading={loadingTopup}
              onLoad={handleLoadCredits}
            />
          </div>
          <p className="mt-4 text-center text-xs text-muted-foreground">
            {t("pricing.topupDeveloperNotice")}
          </p>

          {/* Legal links */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              gap: 22,
              marginTop: 44,
              fontSize: 12.5,
              color: "var(--blg-t3-dim)",
            }}
          >
            <a
              href="https://nodaro.ai/terms"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--blg-t2-dim)", textDecoration: "none" }}
            >
              {t("pricing.terms")}
            </a>
            <span>·</span>
            <a
              href="https://nodaro.ai/privacy"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--blg-t2-dim)", textDecoration: "none" }}
            >
              {t("pricing.privacy")}
            </a>
            <span>·</span>
            <a
              href="https://nodaro.ai/refund"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--blg-t2-dim)", textDecoration: "none" }}
            >
              {t("pricing.refund")}
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}
