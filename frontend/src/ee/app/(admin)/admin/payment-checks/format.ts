import type { Lang, Words } from "@/ee/components/admin/numbers/language"
import type { AttemptView, PolicyVocabulary, PurchaseOutcome, PurchaseView } from "@/ee/lib/payment-checks-types"
import { OUTCOME_WORDS, PRODUCT_WORDS, paidOnAttempt } from "./copy"
import { ruleWords } from "./vocabulary"

/** How a purchase is written on the Payment checks page: its money, its moment, its card, its colours. Pure. */

export const NONE = "—"

const CURRENCY_CODE = /^[a-z]{3}$/i

/** "$12.00" from 1200 and "usd". An amount that was never recorded is a dash. */
export function moneyWords(amountMinor: number | null, currency: string | null): string {
  if (amountMinor === null) return NONE
  const amount = amountMinor / 100
  if (!currency || !CURRENCY_CODE.test(currency)) return amount.toFixed(2)
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const

/** "1 Dec 2026, 14:31" / "1.12.2026, 14:31", in the admin's own time zone: the one the period's days are read in. */
export function whenWords(iso: string, lang: Lang): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return NONE
  const pad = (n: number) => String(n).padStart(2, "0")
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  const day = lang === "en" ? `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}` : `${at.getDate()}.${at.getMonth() + 1}.${at.getFullYear()}`
  return `${day}, ${clock}`
}

/**
 * What was being bought. Null when the server recorded none (a request to open
 * the billing portal that a lock refused), or names one this page does not
 * know: such a purchase is shown without a product name.
 */
export function productWords(purchase: PurchaseView): Words | null {
  if (!purchase.product || !Object.hasOwn(PRODUCT_WORDS, purchase.product)) return null
  return PRODUCT_WORDS[purchase.product]
}

const BRANDS: Readonly<Record<string, string>> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "Amex",
  discover: "Discover",
  diners: "Diners",
  jcb: "JCB",
  unionpay: "UnionPay",
}

/** "Visa •••• 4242"; what is not known of the card is left out. */
export function cardWords(attempt: Pick<AttemptView, "cardBrand" | "cardLast4">): string {
  const key = (attempt.cardBrand ?? "").toLowerCase()
  const brand = Object.hasOwn(BRANDS, key) ? BRANDS[key] : key ? key.charAt(0).toUpperCase() + key.slice(1) : ""
  const digits = attempt.cardLast4 ? `•••• ${attempt.cardLast4}` : ""
  return [brand, digits].filter(Boolean).join(" ") || NONE
}

export type Tone = "lock" | "ok" | "bank" | "plain"

export const CHIP_TONES: Readonly<Record<Tone, string>> = {
  lock: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  ok: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  bank: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  plain: "bg-muted text-foreground",
}

export const TEXT_TONES: Readonly<Record<Tone, string>> = {
  lock: "text-red-700 dark:text-red-400",
  ok: "text-green-700 dark:text-green-400",
  bank: "text-amber-700 dark:text-amber-300",
  plain: "text-muted-foreground",
}

const OUTCOME_TONES: Readonly<Record<PurchaseOutcome, Tone>> = { paid: "ok", locked: "lock", refused: "lock", declined: "bank" }

export const purchaseTone = (purchase: PurchaseView): Tone => OUTCOME_TONES[purchase.outcome] ?? "plain"

/** The purchase's status chip: how it ended, and on which attempt when it took more than one to pay. */
export function statusWords(purchase: PurchaseView): Words {
  const paidAt = purchase.attempts.findIndex((a) => a.succeeded)
  if (purchase.outcome === "paid" && paidAt > 0) return paidOnAttempt(paidAt + 1)
  return OUTCOME_WORDS[purchase.outcome] ?? { en: purchase.outcome, he: purchase.outcome }
}

/**
 * The attempt a purchase opens on: the one that decided how it ended. For a
 * locked purchase that is the last attempt that locked (a later one, made on a
 * page still open, did not decide anything); for a paid one, the one that
 * paid; otherwise the last. -1 when there are no attempts.
 */
export function decidingAttempt(purchase: PurchaseView): number {
  const wanted = purchase.outcome === "locked" ? "locked" : purchase.outcome === "paid" ? "paid" : null
  const last = purchase.attempts.length - 1
  if (!wanted) return last
  const found = purchase.attempts.reduce((at, attempt, index) => (attempt.outcome === wanted ? index : at), -1)
  return found >= 0 ? found : last
}

/**
 * Who said what of an attempt, and in which colour. An attempt that locked is
 * said by the rule that locked it, in the policy's words; a rule the vocabulary does not
 * know is said as "Locked".
 */
export function attemptVerdict(attempt: AttemptView, vocabulary: PolicyVocabulary | null): { readonly words: Words; readonly tone: Tone } {
  if (attempt.rule) return { words: ruleWords(attempt.rule, vocabulary) ?? OUTCOME_WORDS.locked, tone: "lock" }
  if (attempt.succeeded) return { words: { en: "Paid", he: "עבר" }, tone: "ok" }
  const locked = attempt.outcome === "locked"
  if (attempt.refusedBy === "stripe") return { words: { en: "Flagged by Stripe", he: "Stripe סימן" }, tone: "lock" }
  if (attempt.refusedBy === "bank") return { words: { en: "Bank declined", he: "הבנק דחה" }, tone: locked ? "lock" : "bank" }
  return { words: { en: "Did not go through", he: "לא עבר" }, tone: locked ? "lock" : "bank" }
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** "4 minutes", "2 hours", "3 days". */
export function spanWords(ms: number): Words {
  if (ms < HOUR_MS) {
    const n = Math.max(1, Math.round(ms / MINUTE_MS))
    return n === 1 ? { en: "1 minute", he: "דקה אחת" } : { en: `${n} minutes`, he: `${n} דקות` }
  }
  if (ms < 2 * DAY_MS) {
    const n = Math.round(ms / HOUR_MS)
    return n === 1 ? { en: "1 hour", he: "שעה אחת" } : { en: `${n} hours`, he: `${n} שעות` }
  }
  const n = Math.round(ms / DAY_MS)
  return { en: `${n.toLocaleString("en-US")} days`, he: `${n.toLocaleString("en-US")} ימים` }
}

/**
 * How long the account existed when it tried to buy: "Signed up 2 minutes
 * before buying". Null when the sign-up is not known, or is not before it.
 */
export function accountAgeWords(purchase: PurchaseView): Words | null {
  if (!purchase.accountCreatedAt) return null
  const first = purchase.attempts[0]?.occurredAt ?? purchase.occurredAt
  const age = Date.parse(first) - Date.parse(purchase.accountCreatedAt)
  if (!Number.isFinite(age) || age < 0) return null
  const of = spanWords(age)
  return { en: `Signed up ${of.en} before buying`, he: `נרשם ${of.he} לפני הרכישה` }
}
