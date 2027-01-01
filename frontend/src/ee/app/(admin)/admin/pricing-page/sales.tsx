import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"

type Amount = {
  buyers: number
  payments: number
  cents: number
  refunds: number
  firstSubscribers: number
}
export type Amounts = Record<"total" | "first" | "change" | "repeat" | "topup" | "refund", Amount>
export type PricingSales = Amounts &
  Record<"earlier" | "attributed" | "expired" | "untracked", Amount> & {
    unverified: number
    checkout: number
    mounted: number
    upgrades: number
  }

export function dollars(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100)
}

export function SplitDates({
  since,
  until,
  trackingSince,
}: {
  trackingSince?: string | null
  since: string | null
  until?: string
}) {
  const { say, lang } = useNumbersLanguage()
  const format = new Intl.DateTimeFormat(lang === "he" ? "he-IL" : "en-GB", {
    timeZone: "Asia/Jerusalem",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
  return (
    <p className="text-sm text-muted-foreground">
      {say({ en: "Report · Israel time", he: "דוח · שעון ישראל" })}
      {since && (
        <>
          {" "}
          · {say({ en: "From", he: "מ־" })} <time dateTime={since}>{format.format(new Date(since))}</time>
        </>
      )}
      {until && (
        <>
          {" "}
          · {say({ en: "Through", he: "עד" })} <time dateTime={until}>{format.format(new Date(until))}</time>
        </>
      )}
      {trackingSince && (!since || Date.parse(trackingSince) > Date.parse(since)) && (
        <span className="block">
          {say({
            en: "Pricing views recorded since",
            he: "צפיות בתמחור מתועדות החל מ־",
          })}{" "}
          <time dateTime={trackingSince}>{format.format(new Date(trackingSince))}</time>
        </span>
      )}
    </p>
  )
}

export function SalesPanel({
  sales: s,
  variants,
}: {
  sales: PricingSales
  variants?: Partial<Record<"A" | "B", { amounts?: Amounts; visitors: number; upgrades?: number }>> | null
}) {
  const { say } = useNumbersLanguage()
  const categories: [string, Amount][] = [
    [say({ en: "First subscriptions", he: "מנויים ראשונים" }), s.first],
    [say({ en: "Paid plan changes", he: "שינויי מסלול בתשלום" }), s.change],
    [
      say({
        en: "Other repeat subscription payments",
        he: "תשלומי מנוי חוזרים אחרים",
      }),
      s.repeat,
    ],
    [say({ en: "Credit top-ups", he: "רכישות קרדיטים" }), s.topup],
    [say({ en: "Refunds", he: "החזרים" }), s.refund],
  ]
  const sources: [string, Amount][] = [
    [say({ en: "Matched to A or B", he: "שויכו ל־A או ל־B" }), s.attributed],
    [say({ en: "Viewed before this period", he: "צפייה לפני התקופה" }), s.earlier],
    [say({ en: "After the seven-day window", he: "אחרי חלון שבעת הימים" }), s.expired],
    [
      say({
        en: "No recorded view before payment",
        he: "ללא צפייה מתועדת לפני התשלום",
      }),
      s.untracked,
    ],
  ]
  const totals: [string, string | number][] = [
    [say({ en: "Net revenue", he: "הכנסה נטו" }), dollars(s.total.cents)],
    [say({ en: "Unique buyers", he: "קונים ייחודיים" }), s.total.buyers],
    [say({ en: "Payments", he: "תשלומים" }), s.total.payments],
    [say({ en: "First-time subscribers", he: "מנויים לראשונה" }), s.first.buyers],
  ]
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <h3 className="font-semibold">
        {say({
          en: "All customer sales by payment date",
          he: "כל רכישות הלקוחות לפי תאריך התשלום",
        })}
      </h3>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {totals.map(([label, n]) => (
          <div key={label} className="rounded-md bg-muted p-2">
            <dt className="text-sm">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">
              <bdi>{n}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        {say({
          en: "Each buyer counts once overall and once per category they bought. Top-ups never count as subscriptions. Revenue includes renewals and subtracts recorded refunds.",
          he: "כל קונה נספר פעם אחת בסך הכול ופעם אחת בכל קטגוריה שבה רכש. רכישות קרדיטים לא נספרות כמנויים. ההכנסה כוללת חידושים בניכוי החזרים מתועדים.",
        })}
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        {[categories, sources].map((rows, i) => (
          <div key={i} className="min-w-0">
            <h4 className="font-medium">
              {i === 0
                ? say({ en: "By payment type", he: "לפי סוג התשלום" })
                : say({ en: "By pricing view", he: "לפי צפייה בתמחור" })}
            </h4>
            <dl className="text-sm">
              {rows.map(([name, n]) => (
                <div key={name} className="flex flex-wrap justify-between gap-x-2 border-b py-2">
                  <dt>{name}</dt>
                  <dd className="font-medium tabular-nums">
                    <bdi>{dollars(n.cents)}</bdi>
                  </dd>
                  <dd className="basis-full text-muted-foreground">
                    {say({
                      en: `Buyers ${n.buyers} · Payments ${n.payments}`,
                      he: `${n.buyers} קונים · ${n.payments} תשלומים`,
                    })}
                    {i === 1 &&
                      say({
                        en: ` · First-time subscribers ${n.firstSubscribers}`,
                        he: ` · ${n.firstSubscribers} מנויים לראשונה`,
                      })}
                    {n.refunds > 0 &&
                      say({
                        en: ` · Refunds ${n.refunds}`,
                        he: ` · ${n.refunds} החזרים`,
                      })}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <p className="text-sm">
        {say({
          en: `All accounts with a recorded plan checkout ${s.checkout} · Form mounted ${s.mounted} · Upgraded ${s.upgrades}`,
          he: `חשבונות שהתחילו רכישת מנוי ${s.checkout} · הטופס נטען ${s.mounted} · שדרגו ${s.upgrades}`,
        })}
      </p>
      <h4 className="font-medium">{say({ en: "Other activity by version", he: "פעילות נוספת לפי גרסה" })}</h4>
      <div className="grid gap-3 md:grid-cols-2">
        {(["A", "B"] as const).map((group) => {
          const row = variants?.[group]
          const amounts = row?.amounts
          if (!row?.visitors || !amounts) return null
          return (
            <div className="space-y-1 rounded-md bg-muted p-2 text-sm" key={group}>
              <strong>{group}</strong>
              <p>
                {say({
                  en: `Unique buyers ${amounts.total.buyers} · Payments ${amounts.total.payments}`,
                  he: `${amounts.total.buyers} קונים ייחודיים · ${amounts.total.payments} תשלומים`,
                })}
              </p>
              <p>
                {say({
                  en: `Top-ups · Buyers ${amounts.topup.buyers} · Payments ${amounts.topup.payments}`,
                  he: `קרדיטים · ${amounts.topup.buyers} קונים · ${amounts.topup.payments} תשלומים`,
                })}{" "}
                · <bdi>{dollars(amounts.topup.cents)}</bdi>
              </p>
              <p>
                {say({ en: "Accounts upgraded", he: "חשבונות ששדרגו" })} {row.upgrades}
              </p>
              <p>
                {say({ en: "Paid plan changes", he: "שינויי מסלול בתשלום" })} · <bdi>{dollars(amounts.change.cents)}</bdi>
              </p>
              <p>
                {say({
                  en: "Other repeat subscription payments",
                  he: "תשלומי מנוי חוזרים אחרים",
                })}{" "}
                · <bdi>{dollars(amounts.repeat.cents)}</bdi>
              </p>
              <p>
                {say({
                  en: "Net revenue per viewer across all purchases",
                  he: "הכנסה נטו לצופה מכל הרכישות",
                })}{" "}
                · <bdi>{dollars(amounts.total.cents / row.visitors)}</bdi>
              </p>
            </div>
          )
        })}
      </div>
      {s.unverified > 0 && (
        <p role="status">
          {say({
            en: `Payments excluded pending verification · ${s.unverified}`,
            he: `תשלומים שממתינים לאימות ולא נכללו: ${s.unverified}.`,
          })}
        </p>
      )}
    </section>
  )
}
