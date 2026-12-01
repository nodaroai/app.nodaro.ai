import { arrivalPhrase } from "./channels"
import type { TimelineItem, UserJourney } from "./types"

/** Every time on the journey screens is Israel time, whatever the admin's browser says. */
export const JOURNEY_TIME_ZONE = "Asia/Jerusalem"

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: JOURNEY_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false })
const day = new Intl.DateTimeFormat("en-GB", { timeZone: JOURNEY_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: JOURNEY_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })

export const israelTime = (iso: string): string => clock.format(new Date(iso))
export const israelDay = (iso: string): string => day.format(new Date(iso))
export const sameIsraelDay = (a: string, b: string): boolean => dayKey.format(new Date(a)) === dayKey.format(new Date(b))

/** "8 minutes", "2 hours", "3 days". */
export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return "less than a minute"
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`
  const days = Math.round(hours / 24)
  return `${days} days`
}

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount)
  } catch {
    return `${amount} ${currency.toUpperCase()}`
  }
}

export function countryName(code: string | null): string | null {
  if (!code) return null
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code
  } catch {
    return code
  }
}

const DEVICE_LABELS: Readonly<Record<string, string>> = { desktop: "Computer", mobile: "Phone", tablet: "Tablet" }
export const deviceLabel = (device: string | null): string | null => (device ? (DEVICE_LABELS[device] ?? device) : null)

/**
 * "8 of 100 signed up": the share as a count out of 10 (a tenth or more),
 * 100 (a hundredth or more) or 1,000 (less), never rounded down to none.
 */
export function ratioSentence(part: number, whole: number, verb: string): string {
  if (whole <= 0) return `None yet ${verb}`
  const rate = part / whole
  const scale = rate >= 0.1 ? 10 : rate >= 0.01 ? 100 : 1000
  const n = rate > 0 ? Math.max(1, Math.round(rate * scale)) : 0
  return `${n.toLocaleString("en-US")} of ${scale.toLocaleString("en-US")} ${verb}`
}

/** One plain sentence on how the account came and what it did. */
export function journeySummary(j: UserJourney): string {
  const head = j.arrival
    ? `Came from ${arrivalPhrase(j.arrival.channel, j.arrival.source)}` +
      (j.arrival.campaign ? ` (campaign "${j.arrival.campaign}")` : "") +
      (j.search ? ` after searching "${j.search.term}"` : "")
    : "No tracked visit before this account"
  const signup =
    j.timing.signupAfterMs === null
      ? null
      : j.timing.signupAfterMs < 60_000
        ? "signed up within a minute"
        : `signed up ${duration(j.timing.signupAfterMs)} later`
  const payment = j.paid && j.timing.paidAt ? paymentPhrase(j) : "has not paid yet"
  const tail = signup ? [signup, payment] : [payment]
  return tail.length === 2 ? `${head}, ${tail[0]}, and ${tail[1]}.` : `${head}, and ${tail[0]}.`
}

function paymentPhrase(j: UserJourney): string {
  const paid = j.paid!
  const paidAt = j.timing.paidAt!
  const when =
    j.timing.signedUpAt && sameIsraelDay(j.timing.signedUpAt, paidAt)
      ? " the same day"
      : j.timing.paidAfterMs !== null
        ? ` ${duration(j.timing.paidAfterMs)} after the first visit`
        : ""
  const item = paid.item ? ` for ${paid.item}` : ""
  return `paid ${money(paid.amount, paid.currency)}${item}${when}`
}

const EVENT_TEXT: Readonly<Record<string, string>> = {
  signup: "Signed up",
  login: "Signed in",
  credits_claimed: "Took the free credits",
  first_generation: "Made a first generation",
  checkout_started: "Opened checkout",
  onboarding_answer: "Answered the welcome question",
  pricing_opened: "Opened the pricing",
}

/** A timeline line, in words. */
export function itemText(item: TimelineItem): string {
  if (item.kind === "page") return item.title ? `${item.title} (${item.path})` : item.path
  if (item.name === "paid") {
    const amount = Number(item.props.amount)
    const currency = typeof item.props.currency === "string" ? item.props.currency : "usd"
    return Number.isFinite(amount) ? `Paid ${money(amount, currency)}` : "Paid"
  }
  if (item.name === "onboarding_answer") {
    const answer = typeof item.props.answer === "string" ? item.props.answer : typeof item.props.value === "string" ? item.props.value : null
    return answer ? `Answered the welcome question: "${answer}"` : EVENT_TEXT.onboarding_answer!
  }
  if (item.name === "checkout_started") {
    const plan = typeof item.props.variant === "string" ? item.props.variant : typeof item.props.plan === "string" ? item.props.plan : null
    return plan ? `Opened checkout for ${plan}` : EVENT_TEXT.checkout_started!
  }
  return EVENT_TEXT[item.name] ?? item.name
}

/**
 * Microsoft Clarity's recordings of one account. The app identifies Clarity
 * sessions with the account id (lib/analytics/site-analytics.ts), so the
 * project's recordings filtered by that custom user id are this person's.
 * Clarity reads the filter as `<operator>;<value>` (`is;<id>`), the form its
 * own filter panel writes; a bare id is dropped and every recording shows.
 * Without a project id the link opens Clarity itself.
 */
export function clarityRecordingsUrl(projectId: string | undefined, userId: string): string {
  const id = (projectId ?? "").trim()
  if (!id || id.startsWith("%")) return "https://clarity.microsoft.com/"
  return `https://clarity.microsoft.com/projects/view/${encodeURIComponent(id)}/impressions?date=Last%2030%20days&CustomUserId=${encodeURIComponent(`is;${userId}`)}`
}

/** How far around a visit its recording is looked for: Clarity's session can start a little before ours and end a little after. */
const VISIT_RECORDING_MARGIN_MS = 10 * 60_000

/**
 * The recording of one visit: the account's Clarity recordings in that visit's
 * time, with a margin on each side. Clarity reads a custom range as
 * `date=Custom&start=<ms>&end=<ms>`, the form its own date picker writes.
 * A visit whose times cannot be read gets all the account's recordings.
 */
export function clarityVisitRecordingUrl(
  projectId: string | undefined,
  userId: string,
  visit: { readonly startedAt: string; readonly endedAt: string },
): string {
  const all = clarityRecordingsUrl(projectId, userId)
  const startedMs = Date.parse(visit.startedAt)
  const endedMs = Date.parse(visit.endedAt)
  if (!all.includes("/impressions?") || !Number.isFinite(startedMs) || !Number.isFinite(endedMs) || endedMs < startedMs) return all
  const id = (projectId ?? "").trim()
  const start = startedMs - VISIT_RECORDING_MARGIN_MS
  const end = endedMs + VISIT_RECORDING_MARGIN_MS
  return `https://clarity.microsoft.com/projects/view/${encodeURIComponent(id)}/impressions?CustomUserId=${encodeURIComponent(`is;${userId}`)}&date=Custom&start=${start}&end=${end}`
}
