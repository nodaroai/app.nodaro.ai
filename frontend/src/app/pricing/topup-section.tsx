import { useState } from "react"
import { pricingPageCustomCredits, type PricingPageCustomAmount } from "@nodaro/shared/pricing-page"
import { cn } from "@/lib/utils"
import { creditUnits, creditUnitLabel } from "@/lib/credit-units"
import { useT } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"
import { SalesTaxNote } from "@/components/sales-tax-note"
import type { SalesTax } from "@/lib/sales-tax"
import { currencySign, moneyText } from "@/lib/money"
import { surfaceNavHidden } from "@/lib/surface-selectors"
import { firstPickedPack, type PackFigures } from "./pricing-figures"

/**
 * "API / Pay-as-you-go" top-up section, styled per the designer's Pricing
 * mocks (dark: sister folder `Pricing/`; light: pricing-lite, 2026-08-12):
 * cyan developer-lane accent, per-credit rate above each pack, live top-up
 * balance, one Load button for both a selected pack and a custom amount.
 * Colors resolve through the `--tps-*` tokens in globals.css — light is the
 * lite mock's cyan-tinted card, dark keeps the founder's neutral zinc
 * values. The packs, their credits and the custom amount's range and rate are
 * the platform's (`pricing-figures.ts`); everything checks out through the
 * single arbitrary-amount lane, a pack as a load of its price.
 */

interface TopupSectionProps {
  /** The packs on sale, from the smallest. */
  readonly packs: readonly PackFigures[]
  /** The currency of the packs and of any other amount; `null` where it could not be read (no price shows then). */
  readonly currency: string | null
  /** Any whole amount in its range, at the packs' rate; `null`: it cannot be quoted. */
  readonly custom: PricingPageCustomAmount | null
  /** The sales tax added at checkout; undefined where none is. */
  readonly tax?: SalesTax
  /** How many days the credits are valid, as the platform states it; `null`: not said. */
  readonly validityDays: number | null
  /** Current top-up balance; undefined hides the badge (logged out). */
  readonly topupBalance?: number
  /** Kick off checkout for a whole amount (page handles auth). */
  readonly onLoad: (amountUsd: number) => void
  readonly loading?: boolean
}

export function TopupSection({ packs, currency, custom, tax, validityDays, topupBalance, onLoad, loading }: TopupSectionProps) {
  // The pack picked by a press; until then the one the section opens on (the packs may arrive after it mounts).
  const [pickedUsd, setPickedUsd] = useState<number | null>(null)
  const selectedUsd = pickedUsd ?? firstPickedPack(packs)?.price ?? null
  const [customUsd, setCustomUsd] = useState("")
  const t = useT()
  const forDevelopers = !surfaceNavHidden("integrations")

  // Decided on 6 December 2026: with no pack and no quote to show (nothing could be read), any whole amount can
  // still be loaded, as it always could; checkout states what it buys, and the server holds the range.
  const openAmount = packs.length === 0 && custom === null
  const parsedCustom = /^\d+$/.test(customUsd) ? parseInt(customUsd, 10) : NaN
  const customCredits = custom && !Number.isNaN(parsedCustom) ? pricingPageCustomCredits(custom, parsedCustom) : null
  const customValid = openAmount ? parsedCustom > 0 : customCredits !== null
  const effectiveUsd = customUsd ? (customValid ? parsedCustom : null) : selectedUsd

  // The "● TOP-UP CREDITS" section-header row lives in pricing-sections.tsx
  // (ported from the designer's mock) — this component is just the card below it.
  // Decided on 6 December 2026: how long the credits are valid is the
  // platform's figure (`validityDays`, none said where it does not state it),
  // and the description claims no model for credits bought without a plan: an
  // administrator can hold a model back from them, and the answer states no
  // fact that says every model runs.
  return (
    <div>
      <div
        className="rounded-xl border overflow-hidden"
        style={{ borderColor: "var(--tps-border)", background: "var(--tps-bg)" }}
      >
        <div className="flex flex-wrap justify-between gap-4 p-8">
          <div className="max-w-xl">
            <h2 className="text-2xl font-bold">{t(forDevelopers ? "pricing.topupTitle" : "pricing.topupAddOnTitle")}</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {t(forDevelopers ? "pricing.topupDesc" : "pricing.topupAddOnDesc")}
            </p>
          </div>
          {topupBalance !== undefined && (
            <div className="text-end">
              <div className="font-mono text-xs tracking-[0.2em] text-muted-foreground">
                {t("pricing.yourTopupBalance")}
              </div>
              <div className="font-mono text-3xl font-bold text-[var(--tps-cyan)]">
                {formatNumber(creditUnits(topupBalance))}
              </div>
            </div>
          )}
        </div>

        {packs.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-[var(--tps-border)]">
            {packs.map((pack) => (
              <PackTile
                key={pack.price}
                pack={pack}
                currency={currency ?? "USD"}
                selected={!customUsd && selectedUsd === pack.price}
                onPick={() => {
                  setPickedUsd(pack.price)
                  setCustomUsd("")
                }}
              />
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4 border-t border-[var(--tps-border)] p-6 bg-[var(--tps-inset)]">
          {(custom || openAmount) && (
            <>
              <label className="text-sm font-medium" htmlFor="topup-custom-usd">
                {t(packs.length > 0 ? "pricing.loadAnyAmount" : "pricing.loadAnAmount")}
              </label>
              <div className="flex items-center gap-1 rounded-md border border-[var(--tps-input-border)] px-3 py-2 font-mono text-sm">
                <span className="text-muted-foreground">{currencySign(currency)}</span>
                <input
                  id="topup-custom-usd"
                  type="text"
                  inputMode="numeric"
                  value={customUsd}
                  onChange={(e) => setCustomUsd(e.target.value.replace(/[^0-9]/g, ""))}
                  placeholder={custom ? `${custom.min}-${custom.max}` : undefined}
                  className="w-20 bg-transparent focus:outline-none"
                />
              </div>
            </>
          )}
          <span className="text-sm text-muted-foreground">
            {customUsd && customCredits !== null
              ? t("pricing.equalsCredits", { n: formatNumber(creditUnits(customCredits)) })
              : validityDays !== null
                ? t("pricing.creditsValidDays", { days: formatNumber(validityDays) })
                : null}
          </span>
          <SalesTaxNote tax={currency ? tax : undefined} currency={currency ?? "USD"} price={effectiveUsd ?? undefined} className="text-sm text-muted-foreground" />
          <button
            type="button"
            disabled={effectiveUsd === null || loading}
            onClick={() => effectiveUsd !== null && onLoad(effectiveUsd)}
            className={cn(
              "ms-auto rounded-lg bg-[var(--tps-cyan)] px-6 py-2.5 text-sm font-semibold text-[var(--tps-on-cyan)] shadow-sm transition-opacity",
              (effectiveUsd === null || loading) && "opacity-40 pointer-events-none"
            )}
          >
            {loading ? t("pricing.openingCheckout") : t("pricing.loadCredits")}
          </button>
        </div>
      </div>
    </div>
  )
}

/** One pack: its rate per credit, its credits and its price. */
function PackTile({ pack, currency, selected, onPick }: { readonly pack: PackFigures; readonly currency: string; readonly selected: boolean; readonly onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={cn(
        "relative p-6 text-start border-e last:border-e-0 border-[var(--tps-border)] transition-colors",
        selected
          ? "bg-[var(--tps-tile-active)]"
          : "hover:bg-[var(--tps-tile-hover)]"
      )}
    >
      {selected && (
        <span className="absolute inset-x-0 top-0 h-0.5 bg-[var(--tps-cyan)]" />
      )}
      {!surfaceNavHidden("integrations") && <div className="font-mono text-xs tracking-widest text-muted-foreground">
        {moneyText(pack.price / creditUnits(pack.credits), currency, 4)} / {creditUnitLabel()}
      </div>}
      <div className="mt-3 text-4xl font-bold tracking-tight">
        {formatNumber(creditUnits(pack.credits))}
      </div>
      <div className="text-sm text-muted-foreground">{creditUnitLabel("credits")}</div>
      <div className="mt-3 text-2xl font-semibold">{moneyText(pack.price, currency)}</div>
    </button>
  )
}
