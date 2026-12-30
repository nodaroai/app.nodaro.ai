import { PRICING_PAGE_LOCALES, PRICING_PAGE_PLAN_ROWS_SHOWN, type PricingPageKind, type PricingPageSetting, type PricingPageUnit } from "@nodaro/shared/pricing-page"
import type { Lang, Words } from "@/ee/components/admin/numbers/language"
import type { ContentRow, Localized, ModelOption, PricingPageContent, RequestOption, RowReport } from "@/ee/lib/pricing-page-admin-types"

/**
 * Admin → Pricing page's reckoning, pure: editing the rows (always a new list),
 * where each row lands on a plan card, how a request is worded, and whether the
 * content differs from what is saved. Nothing here refuses anything: every
 * content is saved as it is, and the page leaves out what it cannot show.
 */

/** A request the page can show: priced above 0 and switched on. */
export const usable = (r: RequestOption): boolean => r.enabled && typeof r.credits === "number" && r.credits > 0

/** The request a new row starts at: the first the page can show and the full table reads whole, else the first it can show, else the first. */
export function firstRequest(model: ModelOption): RequestOption | undefined {
  return model.requests.find((r) => usable(r) && r.clean) ?? model.requests.find(usable) ?? model.requests[0]
}

export function newRow(model: ModelOption, key: string): ContentRow | null {
  const request = firstRequest(model)
  if (!request) return null
  return { key, modelId: model.id, priceId: request.priceId, shown: true, name: "", note: "", names: {}, notes: {} }
}

/** A key no row has yet. */
export function freshKey(rows: readonly ContentRow[], now: number = Date.now()): string {
  const taken = new Set(rows.map((r) => r.key))
  let n = rows.length + 1
  while (taken.has(`r${now.toString(36)}-${n}`)) n += 1
  return `r${now.toString(36)}-${n}`
}

export function moveRow(rows: readonly ContentRow[], index: number, by: -1 | 1): readonly ContentRow[] {
  const to = index + by
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows
  return rows.map((row, i) => (i === index ? rows[to]! : i === to ? rows[index]! : row))
}

export function updateRow(rows: readonly ContentRow[], key: string, patch: Partial<ContentRow>): readonly ContentRow[] {
  return rows.map((row) => (row.key === key ? { ...row, ...patch } : row))
}

export function removeRow(rows: readonly ContentRow[], key: string): readonly ContentRow[] {
  return rows.filter((row) => row.key !== key)
}

/** A wording for one language set or cleared (an empty one is left out, so the wording for all applies). */
export function withLocale(text: Localized, locale: string, value: string): Localized {
  const rest = Object.fromEntries(Object.entries(text).filter(([l]) => l !== locale))
  return value.trim() === "" ? rest : { ...rest, [locale]: value }
}

/** How many languages a row words differently. */
export function overrides(row: ContentRow): number {
  return PRICING_PAGE_LOCALES.filter((l) => (row.names[l] ?? "") !== "" || (row.notes[l] ?? "") !== "").length
}

/**
 * Where a row lands on a card, exactly as the server places it (planPlace,
 * backend/src/ee/billing/pricing-page/models.ts `cardModels`): only the rows
 * the page shows count, the first of them is the card's big number, the first
 * four show at first and the rest are under "more". A hidden row, and one the
 * page leaves off, take no place: the screen says this is exactly the cards'
 * list, so it counts as the cards do (decided on 6 December 2026).
 */
export type RowPlace = "headline" | "shown" | "more" | "hidden" | "left-off"

export function placesOf(rows: readonly ContentRow[], reports: readonly RowReport[]): ReadonlyMap<string, RowPlace> {
  const problemOf = new Map(reports.map((r) => [r.key, r.problem]))
  let counted = 0
  return new Map(
    rows.map((row): [string, RowPlace] => {
      if (!row.shown) return [row.key, "hidden"]
      // A row the server has not reported on yet counts as it would show.
      if ((problemOf.get(row.key) ?? null) !== null) return [row.key, "left-off"]
      const place: RowPlace = counted === 0 ? "headline" : counted < PRICING_PAGE_PLAN_ROWS_SHOWN ? "shown" : "more"
      counted += 1
      return [row.key, place]
    }),
  )
}

/** The key of the first row under "more", where the line between "shown at first" and "more" goes; null when none is. */
export function firstUnderMore(rows: readonly ContentRow[], places: ReadonlyMap<string, RowPlace>): string | null {
  return rows.find((row) => places.get(row.key) === "more")?.key ?? null
}

const SECONDS: Record<Lang, (n: number) => string> = { en: (n) => `${n} s`, he: (n) => `${n} שניות` }
const QUALITY: Record<Lang, (q: string) => string> = { en: (q) => `${q} quality`, he: (q) => `איכות ${q}` }
const FLAGS: Record<Lang, { reference: string; framesWithReferences: string; audio: string; default: string; text: string; image: string }> = {
  en: { reference: "with a reference", framesWithReferences: "with a start or end frame and reference images", audio: "with sound", default: "default settings", text: "from text", image: "from an image" },
  he: { reference: "עם רפרנס", framesWithReferences: "עם פריים התחלה או סיום ותמונות רפרנס", audio: "עם סאונד", default: "הגדרות ברירת המחדל", text: "מטקסט", image: "מתמונה" },
}
const ONE_SONG: Words = { en: "one song", he: "שיר אחד" }
/** A voice model priced by length, shown per minute (a minute estimated from characters): as drawing 10 writes it. */
const VOICE_MINUTE: Words = { en: "one minute of voice", he: "דקת קריינות" }
const UNIT: Record<Lang, Record<Exclude<PricingPageUnit["kind"], "result">, (per: number) => string>> = {
  en: { characters: (n) => `per ${n.toLocaleString("en-US")} characters`, seconds: (n) => (n === 1 ? "per second" : `per ${n} seconds`), minutes: (n) => (n === 1 ? "per minute" : `per ${n} minutes`) },
  he: { characters: (n) => `לכל ${n.toLocaleString("en-US")} תווים`, seconds: (n) => (n === 1 ? "לשנייה" : `לכל ${n} שניות`), minutes: (n) => (n === 1 ? "לדקה" : `לכל ${n} דקות`) },
}

/**
 * A request in words, as the drawing writes it: "8 s, 720p", "1K", "one song"
 * (a music model's run), "one minute of voice" (a voice model priced by length,
 * its minute estimated from characters), "per 1,000 characters". A request that names no
 * setting is worded by what it is priced at (its default size, seconds…), as
 * the drawing's "1K"; "default settings" only where it has nothing else to show.
 */
export function requestWords(setting: PricingPageSetting, unit: PricingPageUnit, lang: Lang, kind?: PricingPageKind): string {
  const details = [
    ...(setting.seconds !== null ? [SECONDS[lang](setting.seconds)] : []),
    ...(setting.resolution !== null ? [setting.resolution] : []),
    ...(setting.quality !== null ? [QUALITY[lang](setting.quality)] : []),
    ...(setting.withReference ? [setting.framesWithReferences ? FLAGS[lang].framesWithReferences : FLAGS[lang].reference] : []),
    ...(setting.withAudio ? [FLAGS[lang].audio] : []),
    ...(setting.from === "text" || setting.from === "image" ? [FLAGS[lang][setting.from]] : []),
  ]
  if (unit.kind === "minutes" && unit.estimate !== undefined) return [VOICE_MINUTE[lang], ...details].join(", ")
  const priced = [...details, ...(unit.kind === "result" ? [] : [UNIT[lang][unit.kind](unit.per)])]
  const song = kind === "music" && unit.kind === "result"
  const parts = song ? [ONE_SONG[lang], ...priced] : priced.length === 0 && setting.isDefault ? [FLAGS[lang].default] : priced
  return parts.join(", ")
}

/** The models whose name or id holds the search. */
export function searchModels(models: readonly ModelOption[], query: string): readonly ModelOption[] {
  const q = query.trim().toLowerCase()
  if (q === "") return models
  return models.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
}

/** Whether two contents say the same (what a save would change). */
export function sameContent(a: PricingPageContent, b: PricingPageContent): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

const SAVED_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/**
 * When a save was made, as "Last saved" words it in the drawing (Israel time):
 * "3.12.2026, at 16:05", and "today, 5.12.2026, at 10:42" for a save made today.
 */
export function savedWhen(iso: string, now: Date = new Date()): Words {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { en: iso, he: iso }
  const partsOf = (d: Date) => {
    const written = SAVED_PARTS.formatToParts(d)
    const of = (type: Intl.DateTimeFormatPartTypes): string => written.find((p) => p.type === type)?.value ?? ""
    return { day: `${Number(of("day"))}.${Number(of("month"))}.${of("year")}`, time: `${of("hour")}:${of("minute")}` }
  }
  const at = partsOf(date)
  const today = partsOf(now).day === at.day
  return {
    en: `${today ? "today, " : ""}${at.day}, at ${at.time}`,
    he: `${today ? "היום, " : ""}${at.day}, בשעה ${at.time}`,
  }
}

/** The number written for the screen: "1,250". */
export const amount = (n: number): string => n.toLocaleString("en-US")

/** A price in dollars as the page shows it: "$12", "$12.50". */
export const usd = (n: number): string => `$${Number.isInteger(n) ? String(n) : n.toFixed(2)}`
