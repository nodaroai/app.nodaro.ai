import { useT } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"
import { moneyText } from "@/lib/money"
import { withTax, type SalesTax } from "@/lib/sales-tax"

/**
 * What the card is charged for a price once the deployment's sales tax is added
 * ("$69.62 including 18% VAT"), or, without a price, that the tax is added at
 * checkout. Nothing where the deployment adds none. The percentage is the
 * server's (`GET /v1/billing/plans`), never written here.
 */
export function SalesTaxNote({ tax, price, currency, className }: { readonly tax: SalesTax | undefined; readonly price?: number; /** Of `price`. */ readonly currency: string; readonly className?: string }) {
  const t = useT()
  if (!tax) return null
  // The tax's own name as Stripe holds it; the usual one in the reader's language.
  const words = { percent: formatNumber(tax.percent), name: tax.label.trim().toUpperCase() === "VAT" ? t("pricing.vat") : tax.label }
  return (
    <span className={className}>
      {price === undefined ? t("pricing.taxAdded", words) : t("pricing.priceWithTax", { ...words, amount: moneyText(withTax(price, tax), currency, 2) })}
    </span>
  )
}
