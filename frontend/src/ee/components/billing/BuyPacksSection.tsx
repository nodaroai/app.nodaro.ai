import { useState } from "react"
import { toast } from "sonner"
import { startLoadCheckout } from "@/lib/checkout"
import { purchaseFailureMessage } from "@/lib/purchase-refusal"
import { figuresFromPlans } from "@/app/pricing/pricing-figures"
import { useBillingPlans } from "@/ee/hooks/queries/use-billing-queries"
import { loadTermsOf } from "@/ee/lib/load-terms"
import { creditUnits, creditUnitLabel } from "@/lib/credit-units"
import { currencySign, moneyText } from "@/lib/money"
import { tx, useT } from "@/lib/i18n"
import {
  CYAN_TEXT,
  MONO_FONT,
  formatCredits,
  inputShell,
  monoInput,
  mutedParagraph,
  sectionCardSpaced,
  sectionTitle,
} from "./billing-styles"
import { SalesTaxNote } from "@/components/sales-tax-note"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/**
 * "Buy Credit Packs" + "Or load any amount" card, ported from the mock.
 * The packs, the range and the rate are the deployment's own list
 * (`GET /v1/billing/plans`), never written here. A pack is a plain load
 * of its price (no Stripe price ids).
 */
export function BuyPacksSection() {
  const t = useT()
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [customUsd, setCustomUsd] = useState("")

  const parsedUsd = /^\d+$/.test(customUsd) ? parseInt(customUsd, 10) : NaN
  const { data: plans, isLoading: plansLoading } = useBillingPlans()
  const terms = loadTermsOf(plans)
  const currency = plans?.topUpRange.currency ?? "USD"
  const customAccepted = terms?.accepts(parsedUsd) ?? false
  const customCredits = customAccepted ? (terms?.creditsFor(parsedUsd) ?? null) : null

  const packs = (plans ? figuresFromPlans(plans).packs : []).map(({ price, credits }) => ({
    usd: price,
    credits,
    perCredit: `${moneyText(price / creditUnits(credits), currency, 4)} / ${creditUnitLabel(t("credits.unit.one"))}`,
  }))

  async function handleLoad(id: string, usd: number) {
    setLoadingId(id)
    try {
      await startLoadCheckout(usd)
    } catch (err) {
      toast.error(purchaseFailureMessage(err, tx("pricing.failedOpenCheckout")), ...walletOfferToastArgs(err))
    } finally {
      setLoadingId(null)
    }
  }

  const amountHint =
    customCredits !== null
      ? t("billing.amountHintCredits", { n: formatCredits(creditUnits(customCredits)) })
      : customUsd && terms && !customAccepted
        ? t("credits.loadRangeWholeDollars", { min: moneyText(terms.min, currency), max: moneyText(terms.max, currency) })
        : t("billing.goesToTopup")

  return (
    <section style={sectionCardSpaced}>
      <div
        style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 4 }}
      >
        <h2 style={sectionTitle}>{t("credits.buyPacksTitle")}</h2>
        <span style={{ fontSize: 12, fontWeight: 600, color: CYAN_TEXT }}>
          {t("billing.addsToTopup")}
        </span>
      </div>
      <p style={{ ...mutedParagraph, margin: "0 0 20px" }}>
        {t("billing.packsLandInTopup")} <SalesTaxNote tax={plans?.tax} currency={currency} />
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 14 }}>
        {packs.map((pack) => (
          <button
            key={pack.usd}
            onClick={() => handleLoad(`pack_${pack.usd}`, pack.usd)}
            disabled={loadingId === `pack_${pack.usd}`}
            style={{
              position: "relative",
              textAlign: "center",
              fontFamily: "inherit",
              color: "var(--blg-t1)",
              cursor: "pointer",
              padding: "22px 14px 18px",
              borderRadius: 14,
              border: "1px solid var(--blg-pack-border)",
              background: "var(--blg-pack-bg)",
              ...(loadingId === `pack_${pack.usd}`
                ? { opacity: 0.6, pointerEvents: "none" }
                : {}),
            }}
          >
            <div
              style={{
                fontSize: 26,
                fontWeight: 700,
                letterSpacing: "-0.03em",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {formatCredits(creditUnits(pack.credits))}
            </div>
            <div style={{ fontSize: 12, color: "var(--blg-t2-dim)", marginTop: 2 }}>{creditUnitLabel(t("credits.unit.other"))}</div>
            <div style={{ fontSize: 19, fontWeight: 700, marginTop: 14 }}>
              {moneyText(pack.usd, currency)}
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: "var(--blg-t3-pack)",
                marginTop: 3,
                fontFamily: MONO_FONT,
              }}
            >
              {pack.perCredit}
            </div>
          </button>
        ))}
      </div>
      {!plans && (
        <p role="status" style={{ ...mutedParagraph, margin: 0 }}>{t(plansLoading ? "common.loading" : "pricing.priceUnavailable")}</p>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          flexWrap: "wrap",
          border: "1px solid var(--blg-border)",
          borderRadius: 12,
          background: "var(--blg-inset)",
          padding: "16px 18px",
          marginTop: 16,
        }}
      >
        <span style={{ fontSize: 14, color: "var(--blg-t1-label)", fontWeight: 500 }}>
          {t("billing.orLoadAnyAmount")}
        </span>
        <div style={inputShell}>
          <span style={{ color: "var(--blg-t2-dim)", fontSize: 14 }}>{currencySign(plans?.topUpRange.currency)}</span>
          <input
            type="text"
            inputMode="numeric"
            placeholder={terms ? `${terms.min}–${terms.max}` : undefined}
            value={customUsd}
            onChange={(e) => setCustomUsd(e.target.value.replace(/[^0-9]/g, ""))}
            className="placeholder:text-[var(--blg-placeholder)]"
            style={{ ...monoInput, width: 90 }}
            aria-label={t("credits.loadAmountAria")}
          />
        </div>
        <span style={{ fontSize: 13, color: "var(--blg-t2-dim)" }}>{amountHint}</span>
        <button
          onClick={() => handleLoad("custom", parsedUsd)}
          disabled={!customAccepted || loadingId === "custom"}
          className="bg-[var(--blg-pink)] hover:bg-[var(--blg-pink-hover)] disabled:pointer-events-none disabled:opacity-70"
          style={{
            marginLeft: "auto",
            border: "none",
            color: "#fff",
            fontFamily: "inherit",
            fontSize: 13.5,
            fontWeight: 700,
            padding: "11px 22px",
            borderRadius: 10,
            cursor: "pointer",
          }}
        >
          {t("credits.loadCredits")}
        </button>
      </div>
    </section>
  )
}
