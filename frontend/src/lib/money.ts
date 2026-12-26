import { formatNumber, uiLocale } from "@/lib/i18n/format"

/** Whole amounts with no decimals, else two: how every price here is written. */
const digitsOf = (amount: number): 0 | 2 => (Number.isInteger(Math.round(amount * 100) / 100) ? 0 : 2)

const isDollar = (currency: string): boolean => currency.toUpperCase() === "USD"

/**
 * A price in the currency the deployment sells in (`GET /v1/billing/plans`,
 * `topUpRange.currency`), in the interface language: "$59", "$12.50", "218 ₪".
 * The dollar keeps the one form the app has always written, in every language.
 */
export function moneyText(amount: number, currency: string, decimals?: number): string {
  const digits = decimals ?? digitsOf(amount)
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits }
  return isDollar(currency) ? `$${formatNumber(amount, options)}` : amount.toLocaleString(uiLocale(), { ...options, style: "currency", currency })
}

/** The currency's own sign, for an amount field: "$", "₪". Nothing while the currency is not known: a guessed sign would name the wrong money. */
export function currencySign(currency: string | null | undefined): string {
  if (!currency) return ""
  if (isDollar(currency)) return "$"
  return new Intl.NumberFormat(uiLocale(), { style: "currency", currency }).formatToParts(0).find((part) => part.type === "currency")?.value ?? currency
}
