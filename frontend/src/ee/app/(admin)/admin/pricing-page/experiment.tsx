import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"

interface Counts {
  visitors: number
  viewers?: { guests: number; newAccounts: number; existingAccounts: number; subscribers: number }
  newSubscribers: number
  topUps: number
  revenue: number
  steps: Partial<Record<"checkout" | "mounted" | "closed" | "fallback" | "failed" | "upgrade" | "declined", number>> | null
}
interface Settings { revision: number; bPercent: number; subscriberPack: boolean }
interface Result extends Settings {
  since: string | null
  report: Partial<Record<"A" | "B", Counts>> | null
}

async function request(body?: Settings): Promise<Result> {
  const response = await fetch("/v1/admin/pricing-page/experiment", {
    method: body ? "PUT" : "GET",
    headers: { ...await getAuthHeaders(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

export function PricingExperiment() {
  const { say } = useNumbersLanguage()
  const read = useQuery({ queryKey: ["admin", "pricing-rollout"], queryFn: () => request(), retry: false })
  const [draft, setDraft] = useState<Settings>()
  const save = useMutation({ mutationFn: (values: Settings) => request(values), onSuccess: async () => {
    await read.refetch()
    setDraft(undefined)
  } })
  const current = read.data
  const value = draft ?? current
  if (!current || !value) return read.isError ? <p role="alert">{say({ en: "Pricing controls unavailable", he: "בקרות התמחור אינן זמינות" })}</p> : null
  const { bPercent, subscriberPack, revision } = value
  const update = (diff: Partial<Settings>) => setDraft({ bPercent, subscriberPack, revision, ...diff })
  const button = "min-h-11 rounded-lg border px-4 py-2 disabled:opacity-50"
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h2 className="text-lg font-semibold">{say({ en: "Pricing experiment", he: "ניסוי תמחור" })}</h2>
      <p>{say({ en: "Off sends everyone to A (Basic and Standard). B keeps Starter. The split also applies to plan changes.", he: "כשהניסוי כבוי כולם רואים את A עם Basic ו-Standard. בגרסה B נשאר Starter. החלוקה חלה גם על שינויי מסלול." })}</p>
      <fieldset disabled={save.isPending} className="min-w-0 space-y-3">
        <label className="block">{say({ en: "Traffic split", he: "חלוקת התנועה" })} <bdi dir="ltr">A {100-bPercent}% · B {bPercent}%</bdi>
          <input className="block h-11 w-full" dir="ltr" type="range" min={0} max={100} value={bPercent} onChange={e => update({ bPercent: e.currentTarget.valueAsNumber })} />
        </label>
        <div className="flex flex-wrap gap-2">
          {[0, 50, 100].map(n => <button type="button" className={button} key={n} aria-pressed={n === bPercent} onClick={() => update({ bPercent: n })}>{n ? <bdi>B {n}%</bdi> : say({ en: "Off · All A", he: "כבוי · כולם A" })}</button>)}
        </div>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={subscriberPack} onChange={e => update({ subscriberPack: e.target.checked })} />
          {say({ en: "Allow subscribers in both groups to buy 3,000 credits for $10", he: "לאפשר למנויים בשתי הקבוצות לקנות 3,000 קרדיטים ב-10 דולר" })}
        </label>
        <p>{say({ en: "Saving applies to new requests and starts a new report. Existing subscriptions stay unchanged.", he: "השמירה תחול על בקשות חדשות ותתחיל דוח חדש. מנויים קיימים יישארו ללא שינוי." })}</p>
        <button type="button" className={button + " bg-cta hover:bg-cta-hover text-white"} disabled={current.bPercent === bPercent && current.subscriberPack === subscriberPack} onClick={() => save.mutate({ bPercent, subscriberPack, revision })}>{say({ en: "Apply pricing", he: "החלת התמחור" })}</button>
      </fieldset>
      {save.isError && <p role="alert">{say({ en: "Could not save. Check operator access and reload the settings.", he: "השמירה נכשלה. יש לבדוק הרשאות מפעיל ולטעון מחדש." })}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{say({ en: "Live split", he: "חלוקה פעילה" })} <bdi>A {100-current.bPercent}% · B {current.bPercent}%</bdi></strong>
        <button type="button" className={button} onClick={() => void read.refetch()}>{say({ en: "Refresh results", he: "רענון נתונים" })}</button>
      </div>
      <p>{say({ en: "Each viewer counts once per version, based on their first Plans or Credits view in this split. Guests stay in that group after signing in. Active subscribers take priority over account age. Purchases and revenue include the next seven days within this split, including renewals and refunds.", he: "כל צופה נספר פעם אחת בכל גרסה לפי הצפייה הראשונה במסלולים או בקרדיטים בחלוקה זו. אורחים נשארים בקבוצה גם לאחר כניסה לחשבון. מנויים פעילים נספרים כמנויים ללא קשר לגיל החשבון. הרכישות וההכנסות נספרות במשך שבעה ימים מהצפייה במסגרת החלוקה, כולל חידושים והחזרים." })} {current.since && <time dateTime={current.since}>{new Date(current.since).toLocaleString()}</time>}</p>
      {current.report ? <div className="grid gap-4 md:grid-cols-2">
        {(["A","B"] as const).map(group => {
          const row = current.report?.[group]
          const steps = row?.steps
          const entries = [
            [say({ en: "Unique pricing viewers", he: "צופים ייחודיים בתמחור" }), row?.visitors],
            [say({ en: "Guests", he: "אורחים" }), row ? row.viewers?.guests ?? "—" : 0],
            [say({ en: "New accounts (last 24 hours)", he: "חשבונות חדשים (ב־24 השעות שקדמו לצפייה)" }), row ? row.viewers?.newAccounts ?? "—" : 0],
            [say({ en: "Older accounts without a subscription", he: "חשבונות ותיקים ללא מנוי" }), row ? row.viewers?.existingAccounts ?? "—" : 0],
            [say({ en: "Active subscribers at first view", he: "מנויים פעילים בצפייה הראשונה" }), row ? row.viewers?.subscribers ?? "—" : 0],
            [say({ en: "Plan checkouts", he: "התחלת רכישת מנוי" }), steps?.checkout],
            [say({ en: "Forms mounted", he: "טפסים שהוצגו" }), steps?.mounted],
            [say({ en: "Forms lost", he: "טפסים שנעלמו" }), steps?.failed],
            [say({ en: "Hosted checkout fallback", he: "מעבר לעמוד תשלום חיצוני" }), steps?.fallback],
            [say({ en: "Closed before confirmation", he: "סגירה לפני אישור" }), steps?.closed],
            [say({ en: "Payment failures", he: "כשלי תשלום" }), steps?.declined],
            [say({ en: "New subscribers", he: "מנויים חדשים" }), row?.newSubscribers],
            [say({ en: "Conversion", he: "המרה" }), row?.visitors ? (100*row.newSubscribers/row.visitors).toFixed(2)+"%" : "—"],
            [say({ en: "Upgrades", he: "שדרוגים" }), steps?.upgrade],
            [say({ en: "Top-up buyers", he: "רוכשי קרדיטים" }), row?.topUps],
            [say({ en: "Revenue per visitor", he: "הכנסה למבקר" }), row?.visitors ? "$"+(row.revenue/row.visitors).toFixed(2) : "—"],
          ] as const
          return <div className="rounded-lg border p-3" key={group}><strong>{group}</strong><dl>{entries.map(([label,n]) => <div className="flex justify-between gap-3 py-1" key={label}><dt>{label}</dt><dd dir="ltr">{n ?? 0}</dd></div>)}</dl></div>
        })}
      </div> : <p>{say({ en: "Report unavailable", he: "הדוח אינו זמין" })}</p>}
    </section>
  )
}
