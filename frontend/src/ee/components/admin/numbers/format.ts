import type { Lang, Words } from "./language"

/** How the numbers are written: money, counts, shares, days and times, in both languages. Pure. */

export const NONE = "—"

/** Every moment is told in Israel time, as on the journey's screens. */
const TIME_ZONE = "Asia/Jerusalem"

export const count = (n: number): string => n.toLocaleString("en-US")

/** Keeps a sign (a minus, "<") before its number inside right-to-left text. */
export const signKept = (text: string): string => (/^[-<]/.test(text) ? `\u200e${text}` : text)

export function usd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return NONE
  return signKept(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount))
}

export const minor = (amount: number): string => usd(amount / 100)

/** "$12.30", "−$4.00", "+$4.00". */
export function signedMinor(amount: number): string {
  if (amount === 0) return minor(0)
  return `${amount > 0 ? "+" : "−"}${minor(Math.abs(amount))}`
}

/** "31%"; a share under one in a hundred that is not none is "<1%". */
export function percent(share: number | null | undefined): string {
  if (share === null || share === undefined) return NONE
  const pct = share * 100
  return signKept(pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`)
}

export interface Share {
  readonly count: number
  readonly of: number
  readonly share: number | null
  readonly sure: { readonly low: number; readonly high: number } | null
}

/** "between 12% and 41%": where the true share is. */
export function sureWords(s: Share): Words | null {
  if (!s.sure) return null
  const low = percent(s.sure.low)
  const high = percent(s.sure.high)
  return { en: `${s.count} of ${s.of}; truly between ${low} and ${high}`, he: `${s.count} מתוך ${s.of}; באמת בין ${low} ל־${high}` }
}

const MONTHS: Readonly<Record<Lang, readonly string[]>> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  he: ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"],
}

/** `2026-11` as "Nov 2026" / "נובמבר 2026". */
export function monthWords(month: string, lang: Lang): string {
  const [year, m] = month.split("-")
  return `${MONTHS[lang][Number(m) - 1] ?? month} ${year ?? ""}`.trim()
}

/** `2026-11-17` (or a moment) as "17 Nov 2026" / "17 בנובמבר 2026". */
export function dayWords(day: string | null | undefined, lang: Lang, withYear = true): string {
  if (!day) return NONE
  const [year, m, d] = (day.length > 10 ? israelDay(day) : day).split("-")
  const name = MONTHS[lang][Number(m) - 1] ?? ""
  const text = lang === "he" ? `${Number(d)} ב${name}` : `${Number(d)} ${name}`
  return withYear ? `${text} ${year}` : text
}

const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false })

export const israelDay = (iso: string): string => dayKey.format(new Date(iso))
export const timeWords = (iso: string): string => clock.format(new Date(iso))
export const momentWords = (iso: string | null | undefined, lang: Lang): string => (iso ? `${dayWords(iso, lang, false)} ${timeWords(iso)}` : NONE)

const DAY_MS = 86_400_000

/** "today", "3 days ago"; a dash where no day is known: nothing that was kept is no proof of "never". */
export function agoWords(day: string | null | undefined, today: string): Words {
  if (!day) return { en: NONE, he: NONE }
  const days = Math.round((Date.parse(`${today.slice(0, 10)}T00:00:00Z`) - Date.parse(`${day.slice(0, 10)}T00:00:00Z`)) / DAY_MS)
  if (days <= 0) return { en: "today", he: "היום" }
  if (days === 1) return { en: "yesterday", he: "אתמול" }
  return { en: `${count(days)} days ago`, he: days === 2 ? "לפני יומיים" : `לפני ${count(days)} ימים` }
}

const hoursHe = (hours: number): string => (hours === 1 ? "שעה" : hours === 2 ? "שעתיים" : `${hours} שעות`)

/** "14 min", "2 h 5 min". */
export function durationWords(seconds: number): Words {
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return { en: "under a minute", he: "פחות מדקה" }
  if (minutes < 60) return { en: `${minutes} min`, he: minutes === 1 ? "דקה אחת" : `${minutes} דקות` }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (rest === 0) return { en: `${hours} h`, he: hoursHe(hours) }
  return { en: `${hours} h ${rest} min`, he: `${hoursHe(hours)} ${rest === 1 ? "ודקה אחת" : `ו־${rest} דקות`}` }
}

/** "63 people", "1 person". */
export function peopleWords(n: number): Words {
  if (n === 1) return { en: "1 person", he: "אדם אחד" }
  return { en: `${count(n)} people`, he: n === 0 ? "אין אנשים" : `${count(n)} אנשים` }
}

/** The start of a run's id: enough to recognise it; the whole id is in its link and its copy button. */
export const shortId = (id: string): string => id.slice(0, 8)

/** "up 8%", "2 fewer than last week", with which way it went. */
export function changeWords(now: number, before: number): { readonly words: Words; readonly way: "up" | "down" | "same" } {
  if (now === before) return { words: { en: "same as last week", he: "כמו בשבוע שעבר" }, way: "same" }
  const diff = now - before
  const way = diff > 0 ? "up" : "down"
  if (before >= 20) {
    const pct = Math.round((Math.abs(diff) / before) * 100)
    const by: Words = pct === 0 ? { en: "under 1%", he: "פחות מאחוז" } : { en: `${pct}%`, he: pct === 1 ? "אחוז אחד" : `${pct} אחוז` }
    return { words: { en: `${way === "up" ? "▲ up" : "▼ down"} ${by.en}`, he: `${way === "up" ? "▲ עלייה" : "▼ ירידה"} של ${by.he}` }, way }
  }
  const by = Math.abs(diff)
  return {
    words: {
      en: `${way === "up" ? "▲" : "▼"} ${count(by)} ${way === "up" ? "more" : "fewer"}`,
      he: `${way === "up" ? "▲" : "▼"} ${by === 1 ? "אחד" : count(by)} ${way === "up" ? "יותר" : "פחות"}`,
    },
    way,
  }
}
