import { useState, useEffect, useMemo, useRef } from "react"
import { hasCredits } from "@/lib/edition"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { useAuth } from "@/hooks/use-auth"
import { surfaceContactEmail, surfacePublicPricing } from "@/lib/surface-selectors"
import { LegalLinks } from "@/components/legal/legal-links"
import type { BillingCycle, TierFeature } from "@/lib/pricing-data"
import { openStripePage, startCheckout, startLoadCheckout } from "@/lib/checkout"
import { BillingPlansError, PlanChangePaymentRequiredError } from "@/lib/api"
import { toast } from "sonner"
import { useBillingPlans, useFirstMonthEligible, usePricingPageData, useSubscription, useChangePlanMutation } from "@/ee/hooks/queries/use-billing-queries"
import { subscriptionTierId } from "@/ee/lib/plan-price-ids"
import { useUserCredits } from "@/ee/hooks/queries/use-credits-queries"
import { TOPUP_SECTION_ID } from "./topup-anchor"
import { useT } from "@/lib/i18n"
import { tierDisplayName } from "@/lib/tier-display-name"
import { formatNumber } from "@/lib/i18n/format"
import { planPeriodOf } from "@/lib/plan-link"
import { whenActivated } from "@/lib/prerender"
import { surfaceBillingSelfServe } from "@/lib/surface-selectors"
import { useSharedHeaderMode } from "@/lib/shared-header"
import { createClient } from "@/lib/supabase"
import { PricingEmbed } from "./pricing-embed"
import { checkoutPriceIdOf, chooseFigures, figuresFromPlans, figuresFromPricingPage, type PricingFigures } from "./pricing-figures"
import { PricingSections } from "./pricing-sections"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/**
 * Theme-aware pricing page, ported 1:1 from the designer's Pricing mocks
 * (dark: sister folder `Pricing/`; light: pricing-lite, 2026-08-12). Colors
 * resolve through the `--blg-*` / `--prc-*` tokens in globals.css (`:root` =
 * light values from the lite mock, `.dark` = the original dark constants),
 * so the page follows the app theme.
 *
 * Every plan, price, credit count and pack on it is the platform's
 * (`pricing-figures.ts`), never written here. Where the hosted Nodaro header
 * is on the page, the page's plans and top-ups are the content of the
 * header's pricing block (`pricing-embed.tsx`): the block draws over them once
 * it loads, and they show until then, or if it cannot.
 */

/** The server's own words for a refusal (4xx), if it gave any. */
function refusalOf(error: unknown): string | null {
  return error instanceof BillingPlansError && error.status < 500 && error.serverMessage ? error.serverMessage : null
}

export default function PricingPage() {
  const t = useT()
  const { user, loading: authLoading } = useAuth()
  // The prices this deployment sells: a checkout sends only these (a test-mode
  // deployment sells its own). Above the edition gate below, so the hook order
  // never depends on it. Where the deployment does not sell to its users, a
  // signed-in visitor still asks: its billing account may buy, and the server
  // answers by checkout's own rule. The page's figures are asked by the same rule.
  const asks = surfaceBillingSelfServe() || !!user
  const {
    data: plans,
    isPending: plansPending,
    isLoading: plansLoading,
    isFetching: plansFetching,
    error: plansError,
  } = useBillingPlans({ when: asks })
  const pricing = usePricingPageData({ when: asks })
  // The figures (decided on 6 December 2026, `chooseFigures`): the pricing page's answer once it is here and
  // lists a plan; until then, or where it cannot be read, the plans list's, at once.
  const figures = useMemo<PricingFigures | null>(
    () => chooseFigures(pricing.data ? figuresFromPricingPage(pricing.data) : null, plans ? figuresFromPlans(plans) : null),
    [pricing.data, plans],
  )
  const figuresLoading = !(figures && figures.plans.length > 0) && (pricing.isLoading || plansLoading)
  const figuresFetching = pricing.isFetching || plansFetching
  // What a plan that cannot be bought now says: the server's own words for a refusal, else try again shortly.
  const unpricedNote = refusalOf(plansError) ?? refusalOf(pricing.error) ?? t("pricing.priceUnavailable")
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
  }, [hash, plansPending, figuresLoading])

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
      figuresFetching={figuresFetching}
      figures={figures}
      figuresLoading={figuresLoading}
      unpricedNote={unpricedNote}
      featureText={featureText}
      atTopup={hash === `#${TOPUP_SECTION_ID}`}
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
  /** Either answer is being read (a cached failure being fetched again is not a settled answer). */
  readonly figuresFetching: boolean
  /** Every figure the page shows; `null` while it loads or where nothing could be read. */
  readonly figures: PricingFigures | null
  readonly figuresLoading: boolean
  /** What a paid plan without a listed price says. */
  readonly unpricedNote: string
  /** A tier feature in the interface language. */
  readonly featureText: (f: TierFeature) => string
  /** The page was opened at its top-up section: the hosted block opens on its Credits tab. */
  readonly atTopup: boolean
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
  figuresFetching,
  figures,
  figuresLoading,
  unpricedNote,
  featureText,
  atTopup,
}: PricingPlansProps) {
  const t = useT()
  const navigate = useNavigate()
  const [loadingTier, setLoadingTier] = useState<string | null>(null)
  const [searchParams] = useSearchParams()
  // The period the plan was picked in, where the link names one.
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(() => (planPeriodOf(searchParams.get("cycle") ?? (surfacePublicPricing() ? "monthly" : null)) === "monthly" ? "monthly" : "annual"))
  const autoCheckoutTriggered = useRef(false)
  const autoCheckoutUnavailableShown = useRef(false)
  // The hosted header's pricing block takes the page's plans and top-ups only where that header is on the page.
  const hosted = useSharedHeaderMode() === "default"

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
  const contactEmail = surfaceContactEmail()
  // The first month's price is a new customer's: a visitor, or an account the server says may take it.
  const { data: firstMonthEligible } = useFirstMonthEligible(user?.id)
  const firstMonth = !authLoading && (!user || firstMonthEligible === true)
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
      toast.error(err instanceof Error ? err.message : t("pricing.failedOpenCheckout"), ...walletOfferToastArgs(err))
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
    // Wait for settled answers: a cached failure that is being fetched again is not one.
    if (authLoading || subLoading || plansPending || figuresLoading || figuresFetching || autoCheckoutTriggered.current) return
    const planParam = searchParams.get("plan")
    if (!planParam || !user || isActiveSub) return

    // A paid plan the page shows, and the price id its button buys (the same answer as the price it showed).
    const plan = figures?.plans.find((candidate) => candidate.id === planParam)
    if (!plan) return
    const priceId = checkoutPriceIdOf(plan, billingCycle)

    // Never from a prerendered page nobody has seen yet (lib/prerender.ts):
    // checkout must open only for a visitor who is looking at it. A plan the
    // deployment lists no price for says so, once, and the checkout stays
    // pending: it opens if the list later names the price.
    return whenActivated(() => {
      if (autoCheckoutTriggered.current) return
      if (priceId) {
        autoCheckoutTriggered.current = true
        handleSubscribe(planParam, priceId)
      } else if (!autoCheckoutUnavailableShown.current) {
        autoCheckoutUnavailableShown.current = true
        toast.error(unpricedNote)
      }
    })
  }, [authLoading, subLoading, plansPending, figuresLoading, figuresFetching, figures, user, isActiveSub, searchParams, billingCycle, unpricedNote])

  async function handleSubscribe(tierId: string, priceId: string | null) {
    if (tierId === "free") {
      navigate("/projects")
      return
    }

    if (!user) {
      navigate(`/login?plan=${tierId}&cycle=${billingCycle === "monthly" ? "monthly" : "yearly"}`)
      return
    }

    // A paid plan with no price id in this billing period right now: say so, and
    // never check out another price.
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
      toast.error(message, ...walletOfferToastArgs(err))
    } finally {
      setLoadingTier(null)
    }
  }

  function getButtonLabel(tierId: string): string {
    if (loadingTier === tierId) return t("pricing.processing")
    if (tierId === currentTierId) return t("pricing.currentPlan")
    if (currentTierId) return t("pricing.switchPlan")
    return t(tierId === "free" ? "pricing.cta.startFree" : "pricing.cta.subscribe")
  }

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
          <h1 style={{ fontSize: 36, fontWeight: 700, letterSpacing: "-0.03em", margin: 0 }}>
            {t("pricing.pageTitle")}
          </h1>
          <PricingEmbed hosted={hosted} tab={atTopup ? "credits" : "plans"}>
            <PricingSections
              figures={figures}
              tax={plans?.tax}
              figuresLoading={figuresLoading}
              unpricedNote={unpricedNote}
              featureText={featureText}
              signedIn={signedIn}
              firstMonth={firstMonth}
              currentPlanName={currentPlanName}
              currentTierId={currentTierId}
              loadingTier={loadingTier}
              subLoading={subLoading}
              plansLoading={plansLoading}
              cycle={billingCycle}
              onCycle={setBillingCycle}
              buttonLabel={getButtonLabel}
              onChoose={handleSubscribe}
              onSignIn={() => navigate("/login?redirect=/pricing")}
              topupBalance={user ? creditBalance?.topup : undefined}
              loadingTopup={loadingTopup}
              onLoad={handleLoadCredits}
            />
          </PricingEmbed>

          {contactEmail && (
            <p style={{ textAlign: "center", margin: "44px 0 -32px", fontSize: 13, color: "var(--blg-t2)" }}>
              {t("pricing.contact")}{" "}
              <a dir="ltr" href={`mailto:${contactEmail}`} style={{ color: "var(--blg-t1)", textDecoration: "underline" }}>{contactEmail}</a>
            </p>
          )}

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
            <LegalLinks style={{ color: "var(--blg-t2-dim)", textDecoration: "none" }} />
          </div>
        </div>
      </div>
    </div>
  )
}
