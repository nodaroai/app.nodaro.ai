import type { TierFeature } from "@/lib/pricing-data"
import { useT } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"
import { creditUnits } from "@/lib/credit-units"
import { PersonalFreeCreditsOnly } from "@/components/billing/personal-free-credits-only"
import { MONO } from "./pricing-parts"
import { freeFeatureLines, type FreeFigures } from "./pricing-figures"

export interface FreeTierStripProps {
  /** The free plan as the platform states it; `null` while nothing could be read: the strip then names no figure. */
  readonly free: FreeFigures | null
  readonly signedIn: boolean
  readonly disabled: boolean
  readonly buttonLabel: string
  readonly onStart: () => void
  readonly featureText: (feature: TierFeature) => string
}

/**
 * The FREE TIER strip: the acquisition pitch for guests, "you're on this plan"
 * for a signed-in account with no plan. Its credits and lines are the free
 * plan's own, from the platform (`pricing-figures.ts`); where nothing could be
 * read, it stays with its Start Free and names no figure (decided on
 * 6 December 2026). A promise of free credits of one's own, so only where a
 * person gets them (`PersonalFreeCreditsOnly`).
 */
export function FreeTierStrip({ free, signedIn, disabled, buttonLabel, onStart, featureText }: FreeTierStripProps) {
  const t = useT()
  if (!free?.signupCredits) return null
  const credits = free ? t("pricing.freeCreditsCount", { credits: formatNumber(creditUnits(free.signupCredits)) }) : null
  const lines = free ? freeFeatureLines(free) : []
  return (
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
            {credits === null ? (
              t(signedIn ? "pricing.onThisPlan" : "pricing.tryFreeNoCard")
            ) : signedIn ? (
              <>
                {t("pricing.onThisPlanPrefix")}{t("common.fragmentGap")}
                <span style={{ fontWeight: 800 }}>{credits}</span>{t("common.fragmentGap")}
                {t("pricing.includedAtSignup")}
              </>
            ) : (
              <>
                {t("pricing.tryEverythingPrefix")}{t("common.fragmentGap")}
                <span style={{ fontWeight: 800 }}>{credits}</span>{t("common.fragmentGap")}
                {t("pricing.noCreditCardSuffix")}
              </>
            )}
          </div>
          {lines.length > 0 && (
            <div
              style={{
                fontFamily: MONO,
                fontSize: 11,
                letterSpacing: "0.08em",
                color: "var(--blg-t3-dim)",
                marginTop: 10,
              }}
            >
              {lines.map(featureText).join(" · ").toUpperCase()}
            </div>
          )}
        </div>
        {signedIn ? (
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
            disabled={disabled}
            onClick={onStart}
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
              ...(disabled ? { opacity: 0.55, cursor: "default" } : {}),
            }}
          >
            {buttonLabel}
          </button>
        )}
      </div>
    </PersonalFreeCreditsOnly>
  )
}
