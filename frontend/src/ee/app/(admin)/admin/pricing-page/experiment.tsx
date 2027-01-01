import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"

import { PricingDates } from "./range"
import { dollars, SalesPanel, SplitDates, type Amounts, type PricingSales } from "./sales"

interface Counts {
  amounts?: Amounts
  upgrades?: number
  eligible?: number
  converted?: { guests: number; newAccounts: number; existingAccounts: number }
  firstCents?: number
  visitors: number
  viewers?: {
    guests: number
    newAccounts: number
    existingAccounts: number
    subscribers: number
    former?: number
  }
  newSubscribers: number
  steps: Partial<Record<"checkout" | "mounted" | "closed" | "fallback" | "failed" | "upgrade" | "declined", number>> | null
}
interface Settings {
  revision: number
  bPercent: number
  subscriberPack: boolean
}
interface Result extends Settings {
  trackingSince?: string | null
  since: string | null
  until?: string
  sales?: PricingSales | null
  report: Partial<Record<"A" | "B", Counts>> | null
}

async function request(body?: Settings, filter = ""): Promise<Result> {
  const response = await fetch("/v1/admin/pricing-page/experiment" + filter, {
    method: body ? "PUT" : "GET",
    headers: {
      ...(await getAuthHeaders()),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

function conversion(count?: number, eligible?: number) {
  if (count === undefined || eligible === undefined) return "—"
  if (!eligible) return "0 / 0 (—)"
  return `${count} / ${eligible} (${((100 * count) / eligible).toFixed(2)}%)`
}

export function PricingExperiment() {
  const { say } = useNumbersLanguage()
  const [filter, setFilter] = useState("")
  const read = useQuery({
    queryKey: ["admin", "pricing-rollout", filter],
    queryFn: () => request(undefined, filter),
    retry: false,
    placeholderData: (previous) => previous,
  })
  const [draft, setDraft] = useState<Settings>()
  const save = useMutation({
    mutationFn: (values: Settings) => request(values),
    onSuccess: async () => {
      await read.refetch()
      setDraft(undefined)
    },
  })
  const current = read.data
  const value = draft ?? current
  if (!current || !value)
    return (
      <section className="space-y-4 rounded-xl border p-4">
        <PricingDates filter={filter} onChange={setFilter} />
        {read.isError ? (
          <p role="alert">
            {say({
              en: "Pricing controls unavailable",
              he: "בקרות התמחור אינן זמינות",
            })}
          </p>
        ) : (
          <p role="status">{say({ en: "Loading results…", he: "טוען תוצאות…" })}</p>
        )}
      </section>
    )
  const { bPercent, subscriberPack, revision } = value
  const update = (diff: Partial<Settings>) => setDraft({ bPercent, subscriberPack, revision, ...diff })
  const button = "min-h-11 rounded-lg border px-4 py-2 disabled:opacity-50"
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h2 className="text-lg font-semibold">{say({ en: "Pricing experiment", he: "ניסוי תמחור" })}</h2>
      <p>
        {say({
          en: "Off sends everyone to A (Basic and Standard). B keeps Starter. The split also applies to plan changes.",
          he: "כשהניסוי כבוי כולם רואים את A עם Basic ו-Standard. בגרסה B נשאר Starter. החלוקה חלה גם על שינויי מסלול.",
        })}
      </p>
      <fieldset disabled={save.isPending || read.isPlaceholderData} className="min-w-0 space-y-3">
        <label className="block">
          {say({ en: "Traffic split", he: "חלוקת התנועה" })}{" "}
          <bdi dir="ltr">
            A {100 - bPercent}% · B {bPercent}%
          </bdi>
          <input
            className="block h-11 w-full"
            dir="ltr"
            type="range"
            min={0}
            max={100}
            value={bPercent}
            onChange={(e) => update({ bPercent: e.currentTarget.valueAsNumber })}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {[0, 50, 100].map((n) => (
            <button
              type="button"
              className={button}
              key={n}
              aria-pressed={n === bPercent}
              onClick={() => update({ bPercent: n })}
            >
              {n ? <bdi>B {n}%</bdi> : say({ en: "Off · All A", he: "כבוי · כולם A" })}
            </button>
          ))}
        </div>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={subscriberPack} onChange={(e) => update({ subscriberPack: e.target.checked })} />
          {say({
            en: "Allow subscribers in both groups to buy 3,000 credits for $10",
            he: "לאפשר למנויים בשתי הקבוצות לקנות 3,000 קרדיטים ב-10 דולר",
          })}
        </label>
        <p>
          {say({
            en: "Saving applies to new requests and keeps the reporting history. Existing subscriptions stay unchanged.",
            he: "השמירה תחול על בקשות חדשות והיסטוריית הדוחות תישמר. מנויים קיימים יישארו ללא שינוי.",
          })}
        </p>
        <button
          type="button"
          className={button + " bg-cta hover:bg-cta-hover text-white"}
          disabled={current.bPercent === bPercent && current.subscriberPack === subscriberPack}
          onClick={() => save.mutate({ bPercent, subscriberPack, revision })}
        >
          {say({ en: "Apply pricing", he: "החלת התמחור" })}
        </button>
      </fieldset>
      {save.isError && (
        <p role="alert">
          {say({
            en: "Could not save. Check operator access and reload the settings.",
            he: "השמירה נכשלה. יש לבדוק הרשאות מפעיל ולטעון מחדש.",
          })}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          {say({ en: "Live split", he: "חלוקה פעילה" })}{" "}
          <bdi>
            A {100 - current.bPercent}% · B {current.bPercent}%
          </bdi>
        </strong>
        <button type="button" className={button} onClick={() => void read.refetch()}>
          {say({ en: "Refresh results", he: "רענון נתונים" })}
        </button>
      </div>
      <PricingDates filter={filter} onChange={setFilter} />
      {read.isPlaceholderData ? (
        <p role="status">{say({ en: "Loading results…", he: "טוען תוצאות…" })}</p>
      ) : (
        <PricingResults current={current} failed={read.isRefetchError} />
      )}
    </section>
  )
}

function PricingResults({ current, failed }: { current: Result; failed: boolean }) {
  const { say } = useNumbersLanguage()
  return (
    <>
      <SplitDates since={current.since} until={current.until} trackingSince={current.trackingSince} />
      {failed && (
        <p role="alert">
          {say({
            en: "Refresh failed. Showing the previous results.",
            he: "הרענון נכשל. מוצגות התוצאות הקודמות.",
          })}
        </p>
      )}
      <h3 className="text-lg font-semibold">{say({ en: "First subscriptions", he: "מנויים לראשונה" })}</h3>
      {current.sales && (
        <div className="rounded-lg bg-muted p-3">
          <p className="font-semibold">
            {say({
              en: "First-time subscribers by payment date",
              he: "מנויים לראשונה לפי תאריך התשלום",
            })}{" "}
            ·{" "}
            <bdi>
              {current.sales.first.buyers} · {dollars(current.sales.first.cents)}
            </bdi>
          </p>
          <p className="text-sm">
            {say({
              en: "Matched to views in range",
              he: "שויכו לצפיות בתקופה",
            })}{" "}
            {current.sales.attributed.firstSubscribers} · {say({ en: "Viewed before this period", he: "צפו לפני התקופה" })}{" "}
            {current.sales.earlier.firstSubscribers} · {say({ en: "After seven days", he: "אחרי שבעה ימים" })}{" "}
            {current.sales.expired.firstSubscribers} · {say({ en: "No recorded view", he: "ללא צפייה מתועדת" })}{" "}
            {current.sales.untracked.firstSubscribers}
          </p>
        </div>
      )}
      <h4 className="font-semibold">
        {say({
          en: "First subscription conversion by version",
          he: "המרה למנוי ראשון לפי גרסה",
        })}
      </h4>
      <p className="text-sm">
        {say({
          en: "Each eligible guest or account counts once, under the first version of Plans or Credits they saw in this period. Prior subscribers are excluded. Only first subscriptions within seven days of that view and before the period ends count as conversions.",
          he: "כל אורח או חשבון זכאי נספר פעם אחת לפי הגרסה הראשונה שראה במסלולים או בקרדיטים בתקופה זו. מי שכבר היה מנוי אינו נכלל. רק מנוי ראשון שנרכש תוך שבעה ימים מהצפייה ולפני סוף התקופה נחשב להמרה.",
        })}
      </p>
      {current.report && current.sales === null && (
        <p>
          {say({
            en: "Live sales are unavailable for this environment or period.",
            he: "נתוני מכירות בפועל אינם זמינים בסביבה או בתקופה זו.",
          })}
        </p>
      )}
      {current.report ? (
        <div className="grid gap-4 md:grid-cols-2">
          {(["A", "B"] as const).map((group) => {
            const row = current.report?.[group]
            const steps = row?.steps
            const results = current.sales && row?.converted
            const entries = [
              [say({ en: "Eligible viewers", he: "צופים זכאים" }), row?.eligible ?? "—"],
              [
                say({
                  en: "First subscription revenue",
                  he: "הכנסות ממנויים ראשונים",
                }),
                results ? dollars(row?.firstCents ?? 0) : "—",
              ],
              [
                say({
                  en: "First subscription revenue per eligible viewer",
                  he: "הכנסה ממנוי ראשון לצופה זכאי",
                }),
                results && row?.eligible ? dollars((row.firstCents ?? 0) / row.eligible) : "—",
              ],
              [
                say({ en: "Guests", he: "אורחים" }),
                results ? conversion(results.guests, row?.viewers?.guests) : row?.viewers?.guests ?? 0,
              ],
              [
                say({
                  en: "New accounts (up to 24 hours old at first view)",
                  he: "חשבונות בני עד 24 שעות בצפייה הראשונה",
                }),
                results ? conversion(results.newAccounts, row?.viewers?.newAccounts) : row?.viewers?.newAccounts ?? 0,
              ],
              [
                say({
                  en: "Older accounts without a prior subscription",
                  he: "חשבונות ותיקים ללא מנוי קודם",
                }),
                results
                  ? conversion(results.existingAccounts, row?.viewers?.existingAccounts)
                  : row?.viewers?.existingAccounts ?? 0,
              ],
              [say({ en: "Plan checkouts", he: "התחלת רכישת מנוי" }), steps?.checkout],
              [say({ en: "Forms mounted", he: "טפסים שנטענו" }), steps?.mounted],
              [say({ en: "Forms lost", he: "טפסים שלא נטענו" }), steps?.failed],
              [
                say({
                  en: "Hosted checkout fallback",
                  he: "מעבר לתשלום חיצוני",
                }),
                steps?.fallback,
              ],
              [
                say({
                  en: "Closed before confirmation",
                  he: "נסגרו לפני אישור",
                }),
                steps?.closed,
              ],
              [say({ en: "Payment failures", he: "כשלים בתשלום" }), steps?.declined],
              [
                say({
                  en: "Unique pricing viewers",
                  he: "צופים ייחודיים בתמחור",
                }),
                row?.visitors,
              ],
              [
                say({
                  en: "Active subscribers at first view (excluded)",
                  he: "מנויים פעילים בצפייה הראשונה (לא נכללו)",
                }),
                row?.viewers?.subscribers,
              ],
              [
                say({
                  en: "Previous subscribers (excluded)",
                  he: "מנויים לשעבר (לא נכללו)",
                }),
                row?.viewers?.former,
              ],
            ] as const
            return (
              <div className="min-w-0 rounded-lg border p-3" key={group}>
                <strong className="flex flex-wrap justify-between gap-2 text-lg">
                  <bdi>{group}</bdi>
                  <bdi>{results && row?.eligible ? conversion(row.newSubscribers, row.eligible) : "—"}</bdi>
                </strong>
                <dl>
                  {entries.map(([label, n]) => (
                    <div className="flex flex-wrap justify-between gap-x-3 py-1" key={label}>
                      <dt>{label}</dt>
                      <dd dir="ltr">{n ?? 0}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )
          })}
        </div>
      ) : (
        <p>{say({ en: "Report unavailable", he: "הדוח אינו זמין" })}</p>
      )}
      {current.sales && <SalesPanel sales={current.sales} variants={current.report} />}
    </>
  )
}
