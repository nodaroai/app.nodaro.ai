import type { Lang, Words } from "@/ee/components/admin/numbers/language"
import { sourceWords } from "@/ee/components/admin/numbers/source-names"
import { sourceKeyOf } from "@/ee/components/admin/journey/sources"
import type { JourneyVisit, TimelineItem, UserJourney } from "@/ee/components/admin/journey/types"
import type { BuyerArrival } from "@/ee/lib/payment-checks-types"
import { PLATFORM_LANGUAGES } from "@/lib/i18n/platform-languages"
import { moneyWords, whenWords } from "./format"

/**
 * Who a buyer is, as the Payment checks page tells it: where they came from,
 * from which country and on what, and what they did on the site before they
 * paid, read from the account's journey (GET /v1/admin/users/:id/journey).
 * Pure.
 */

const DEVICES: Readonly<Record<string, Words>> = {
  desktop: { en: "Computer", he: "מחשב" },
  mobile: { en: "Phone", he: "טלפון" },
  tablet: { en: "Tablet", he: "טאבלט" },
}

/** A country by its two letters, in the page's language; null when unknown (the edge writes XX, or T1 for Tor). */
export function countryIn(code: string | null | undefined, lang: Lang): string | null {
  if (!code || !/^[A-Za-z]{2}$/.test(code) || code.toUpperCase() === "XX") return null
  try {
    return new Intl.DisplayNames([lang], { type: "region" }).of(code.toUpperCase()) ?? null
  } catch {
    return null
  }
}

export function deviceIn(device: string | null | undefined, lang: Lang): string | null {
  return device && Object.hasOwn(DEVICES, device) ? DEVICES[device]![lang] : null
}

/** "Google search", "ChatGPT", "Direct": how the first visit came, in the journey screens' own names. */
export const arrivalSourceWords = (arrival: { readonly channel: string; readonly source: string | null }): Words => sourceWords(sourceKeyOf(arrival))

/** "Kazakhstan · Google search · Computer": where a buyer first came from, on one line. */
export function arrivalLine(arrival: BuyerArrival, lang: Lang): string {
  return [countryIn(arrival.country, lang), arrivalSourceWords(arrival)[lang], deviceIn(arrival.device, lang)].filter(Boolean).join(" · ")
}

/** The language a page is in, by the first part of its address ("/es/…" is Spanish); null for the default, English. */
export function pageLanguageIn(path: string | null | undefined, lang: Lang): string | null {
  const first = (path ?? "").split(/[/?#]/).find((part) => part.length > 0)?.toLowerCase()
  const code = first ? PLATFORM_LANGUAGES.find((l) => l !== "en" && l.toLowerCase() === first) : undefined
  if (!code) return null
  try {
    return new Intl.DisplayNames([lang], { type: "language" }).of(code) ?? null
  } catch {
    return null
  }
}

/** A word joined to a Hebrew prefix letter, with a maqaf before other letters or a number ("ל־Basic"). */
const prefixed = (letter: string, word: string): string => (/^[֐-׿]/.test(word) ? `${letter}${word}` : `${letter}־${word}`)

const STEP_WORDS: Readonly<Record<string, Words>> = {
  signup: { en: "Signed up", he: "נרשם" },
  login: { en: "Signed in", he: "התחבר" },
  credits_claimed: { en: "Took the free credits", he: "לקח את הקרדיטים החינמיים" },
  first_generation: { en: "Made a first generation", he: "יצר תוצר ראשון" },
  pricing_opened: { en: "Opened the pricing", he: "פתח את דף המחירים" },
  checkout_started: { en: "Opened a payment page", he: "פתח דף תשלום" },
  onboarding_answer: { en: "Answered the welcome question", he: "ענה על שאלת הפתיחה" },
  paid: { en: "Paid", he: "שילם" },
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : null)

/** A product step the app recorded, in words: "Opened a payment page for Basic", "Paid $12.00". */
export function stepWords(item: Extract<TimelineItem, { kind: "event" }>): Words {
  const base = Object.hasOwn(STEP_WORDS, item.name) ? STEP_WORDS[item.name]! : { en: item.name, he: item.name }
  if (item.name === "checkout_started") {
    const plan = text(item.props.variant) ?? text(item.props.plan)
    return plan ? { en: `${base.en} for ${plan}`, he: `${base.he} ${prefixed("ל", plan)}` } : base
  }
  if (item.name === "paid") {
    const amount = Number(item.props.amount)
    if (!Number.isFinite(amount)) return base
    const money = moneyWords(Math.round(amount * 100), text(item.props.currency) ?? "usd")
    return { en: `${base.en} ${money}`, he: `${base.he} ${money}` }
  }
  if (item.name === "onboarding_answer") {
    const answer = text(item.props.answer) ?? text(item.props.value)
    return answer ? { en: `${base.en}: "${answer}"`, he: `${base.he}: "${answer}"` } : base
  }
  return base
}

export const pagesWords = (n: number): Words =>
  n === 1 ? { en: "1 page", he: "דף אחד" } : { en: `${n.toLocaleString("en-US")} pages`, he: `${n.toLocaleString("en-US")} דפים` }

export const visitsWords = (n: number): Words =>
  n === 1 ? { en: "1 visit", he: "ביקור אחד" } : { en: `${n.toLocaleString("en-US")} visits`, he: `${n.toLocaleString("en-US")} ביקורים` }

export interface StoryLine {
  /** `gap`: visits left out between the first one and the last ones. */
  readonly kind: "visit" | "step" | "gap"
  /** When it happened; empty for a gap. */
  readonly at: string
  readonly words: Words
}

export interface BuyerStory {
  /** The first visit's way in, country and device; null when no visit was tracked. */
  readonly arrival: BuyerArrival | null
  readonly campaign: string | null
  readonly searched: string | null
  readonly landing: { readonly site: string; readonly path: string } | null
  readonly visitsBefore: number
  readonly pagesBefore: number
  /** From the first visit to the purchase; null when either is unknown. */
  readonly firstVisitBeforeMs: number | null
  /** What happened before the purchase, in order. */
  readonly lines: readonly StoryLine[]
  /** Visits after the purchase, oldest first. */
  readonly visitsAfter: readonly JourneyVisit[]
}

/** The app records the payment a few seconds after Stripe does: what follows within this is still the purchase. */
const PAID_STEP_MARGIN_MS = 5 * 60_000
/** Visits before the purchase that are told one by one: the first, and the last ones. */
const VISITS_TOLD = 8

const time = (iso: string): number => Date.parse(iso)

function visitLine(visit: JourneyVisit, first: boolean): StoryLine {
  const pages = visit.items.filter((item) => item.kind === "page").length
  const how = visit.channel ? arrivalSourceWords({ channel: visit.channel, source: visit.source }) : null
  const head: Words = first ? { en: "First visit", he: "ביקור ראשון" } : { en: "Came back", he: "חזר לאתר" }
  const parts = (lang: Lang) =>
    [head[lang], how?.[lang] ?? null, visit.landingPath ? `${visit.site ?? ""}${visit.landingPath}` : null, pages > 0 ? pagesWords(pages)[lang] : null]
      .filter(Boolean)
      .join(" · ")
  return { kind: "visit", at: visit.startedAt, words: { en: parts("en"), he: parts("he") } }
}

function stepsOf(visit: JourneyVisit, until: number): StoryLine[] {
  return visit.items
    .filter((item): item is Extract<TimelineItem, { kind: "event" }> => item.kind === "event" && time(item.at) <= until)
    .map((item) => ({ kind: "step", at: item.at, words: stepWords(item) }))
}

/**
 * The buyer's story up to a purchase: `firstTriedAt` is its first payment
 * attempt, `lastTriedAt` its last. A visit that began after the purchase is
 * told apart, as a visit after it.
 */
export function buyerStory(journey: UserJourney, firstTriedAt: string, lastTriedAt: string): BuyerStory {
  const until = time(lastTriedAt) + PAID_STEP_MARGIN_MS
  const before = journey.visits.filter((visit) => time(visit.startedAt) <= until)
  const after = journey.visits.filter((visit) => time(visit.startedAt) > until)
  const told = before.length > VISITS_TOLD ? [before[0]!, ...before.slice(before.length - (VISITS_TOLD - 1))] : before
  const lines = told.flatMap((visit, i): StoryLine[] => {
    // A visit with no id holds the steps recorded with no tracked visit: they are told without one.
    const own = visit.id === null ? [] : [visitLine(visit, visit === before[0])]
    const gap: StoryLine[] =
      i === 1 && told.length < before.length
        ? [{ kind: "gap", at: "", words: { en: `…and ${visitsWords(before.length - told.length).en} more`, he: `…ועוד ${visitsWords(before.length - told.length).he}` } }]
        : []
    return [...gap, ...own, ...stepsOf(visit, until)]
  })
  const a = journey.arrival
  const firstVisitAt = journey.timing.firstVisitAt
  const ahead = firstVisitAt ? time(firstTriedAt) - time(firstVisitAt) : NaN
  return {
    arrival: a ? { channel: a.channel, source: a.source, country: journey.where?.country ?? null, device: journey.where?.device ?? null } : null,
    campaign: a?.campaign ?? null,
    searched: journey.search?.term ?? null,
    landing: a ? { site: a.site, path: a.landingPath } : null,
    visitsBefore: before.filter((visit) => visit.id !== null).length,
    pagesBefore: before.reduce((n, visit) => n + visit.items.filter((item) => item.kind === "page").length, 0),
    firstVisitBeforeMs: Number.isFinite(ahead) && ahead >= 0 ? ahead : null,
    lines,
    visitsAfter: after,
  }
}

/** "11:40" on the purchase's own day, else the day too; in the admin's time zone, as the page's other moments. */
export function clockWords(iso: string, purchaseAt: string, lang: Lang): string {
  const at = new Date(iso)
  const day = new Date(purchaseAt)
  if (Number.isNaN(at.getTime())) return ""
  const sameDay = at.getFullYear() === day.getFullYear() && at.getMonth() === day.getMonth() && at.getDate() === day.getDate()
  return sameDay ? `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : whenWords(iso, lang)
}
