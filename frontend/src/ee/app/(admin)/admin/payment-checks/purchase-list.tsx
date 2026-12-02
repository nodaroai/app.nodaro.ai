import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import type { PurchaseView } from "@/ee/lib/payment-checks-types"
import { arrivalLine } from "./buyer-words"
import { DETAIL, LIST, purchaseCount } from "./copy"
import { CHIP_TONES, moneyWords, productWords, purchaseTone, statusWords, whenWords } from "./format"

/**
 * "Plan · $12.00 · 1 Dec 2026, 14:31": what was bought, for how much, and when.
 * What the server did not record is left out, not written as a dash: a refused
 * request to open the billing portal has neither a product nor an amount. The
 * figures read left to right in both languages.
 */
export function PurchaseFacts({ purchase }: { readonly purchase: PurchaseView }) {
  const { say, lang } = useNumbersLanguage()
  const product = productWords(purchase)
  return (
    <>
      {product && <>{say(product)} · </>}
      {purchase.amountMinor !== null && (
        <>
          <span dir="ltr">{moneyWords(purchase.amountMinor, purchase.currency)}</span> ·{" "}
        </>
      )}
      <span dir="ltr">{whenWords(purchase.occurredAt, lang)}</span>
    </>
  )
}

/** How the purchase ended, as a coloured chip. */
export function StatusChip({ purchase, large = false }: { readonly purchase: PurchaseView; readonly large?: boolean }) {
  const { say } = useNumbersLanguage()
  return (
    <span className={`flex-none rounded-full font-semibold ${large ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-xs"} ${CHIP_TONES[purchaseTone(purchase)]}`}>
      {say(statusWords(purchase))}
    </span>
  )
}

/** The purchases of the filters, newest first; one of them is picked. */
export function PurchaseList({
  purchases,
  pickedRef,
  onPick,
}: {
  readonly purchases: readonly PurchaseView[]
  readonly pickedRef: string | null
  readonly onPick: (ref: string) => void
}) {
  const { say, lang } = useNumbersLanguage()
  return (
    <section aria-label={say(LIST.title)} className="min-w-0 flex-[1_1_320px] space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{say(LIST.title)}</h2>
        <span className="text-sm text-muted-foreground">{say(purchaseCount(purchases.length))}</span>
      </div>
      {purchases.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm">{say(LIST.none)}</p>
      ) : (
        <ul className="space-y-2">
          {purchases.map((purchase) => {
            const picked = purchase.ref === pickedRef
            return (
              <li key={purchase.ref}>
                <button
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onPick(purchase.ref)}
                  className={`flex w-full flex-col gap-1 rounded-lg border p-3 text-start text-sm transition-colors ${picked ? "border-primary bg-primary/10" : "bg-card hover:bg-muted"}`}
                >
                  <span className="flex items-baseline justify-between gap-3">
                    {purchase.email ? (
                      <span dir="ltr" className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                        {purchase.email}
                      </span>
                    ) : (
                      <span className="min-w-0 font-semibold">{say(DETAIL.noEmail)}</span>
                    )}
                    <StatusChip purchase={purchase} />
                  </span>
                  <span className="text-muted-foreground">
                    <PurchaseFacts purchase={purchase} />
                  </span>
                  {/* Where the buyer first came from: the country, the way in, the device. */}
                  {purchase.arrival && <span className="text-muted-foreground">{arrivalLine(purchase.arrival, lang)}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
