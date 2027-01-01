import { useState } from "react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"

export function PricingDates({ filter, onChange }: { filter: string; onChange: (query: string) => void }) {
  const { say } = useNumbersLanguage()
  const [custom, setCustom] = useState(false)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
  const presets = [
    ["all", say({ en: "All time", he: "כל הזמן" })],
    ["24h", say({ en: "Last 24 hours", he: "24 השעות האחרונות" })],
    ["48h", say({ en: "Last 48 hours", he: "48 השעות האחרונות" })],
    ["7d", say({ en: "Last 7 days", he: "7 הימים האחרונים" })],
    ["30d", say({ en: "Last 30 days", he: "30 הימים האחרונים" })],
  ] as const
  const button =
    "min-h-11 rounded-lg border px-3 py-2 aria-pressed:bg-foreground aria-pressed:text-background disabled:opacity-50"
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold">
        {say({
          en: "Reporting period · Israel time",
          he: "תקופת הדוח · שעון ישראל",
        })}
      </legend>
      <div className="flex flex-wrap gap-2">
        {presets.map(([key, label]) => {
          const query = key === "7d" ? "" : "?range=" + key
          return (
            <button
              key={key}
              type="button"
              className={button}
              aria-pressed={filter === query}
              onClick={() => {
                setCustom(false)
                onChange(query)
              }}
            >
              {label}
            </button>
          )
        })}
        <button
          type="button"
          className={button}
          aria-expanded={custom}
          aria-pressed={filter.startsWith("?range=custom")}
          onClick={() => setCustom(!custom)}
        >
          {say({ en: "Custom dates", he: "בחירת תאריכים" })}
        </button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-end gap-3">
          <label>
            {say({ en: "Start date", he: "תאריך התחלה" })}
            <input
              type="date"
              className="block min-h-11 rounded-lg border bg-background px-2"
              min="1970-01-01"
              max={today}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            {say({ en: "End date (inclusive)", he: "תאריך סיום (כולל)" })}
            <input
              type="date"
              className="block min-h-11 rounded-lg border bg-background px-2"
              min={from || "1970-01-01"}
              max={today}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <button
            type="button"
            className={button}
            disabled={!from || !to || from < "1970-01-01" || from > to || to > today}
            onClick={() => {
              onChange("?range=custom&from=" + from + "&to=" + to)
              setCustom(false)
            }}
          >
            {say({ en: "Apply dates", he: "החלת תאריכים" })}
          </button>
        </div>
      )}
    </fieldset>
  )
}
