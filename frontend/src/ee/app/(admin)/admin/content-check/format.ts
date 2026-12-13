/**
 * Admin → Content Check: how its words, figures and range read. English only
 * (an operator surface). A figure that is not there reads "—".
 *
 * The range is local days, as on the other admin reports: the page asks for
 * From's local midnight up to the local midnight after To, at most
 * `MAX_RANGE_DAYS` days (the server admits the hour a daylight-saving change
 * adds to such a range).
 */
import type { ContentCheckDecidingItem, ContentCheckDecision, ContentCheckError, ContentCheckHook, ContentCheckSettingField, ContentCheckSupplier } from "@/ee/lib/content-check-api"

export const MAX_RANGE_DAYS = 31

const NONE = "—"

export const DECISION_LABELS: Readonly<Record<ContentCheckDecision, string>> = {
  pass: "Pass",
  would_block: "Would block",
  would_rewrite: "Would rewrite",
  rewritten: "Rewritten",
  blocked: "Blocked",
  skipped: "Skipped",
}

export const HOOK_LABELS: Readonly<Record<ContentCheckHook, string>> = {
  request: "Request",
  result: "Result",
}

const DECIDING_ITEM_KINDS: Readonly<Record<NonNullable<ContentCheckDecidingItem["kind"]>, string>> = {
  text: "Text",
  image: "Picture",
  video: "Video",
}

/**
 * What decided a check, in words: what the item was and its place among the
 * items the check read, counted from 1 ("Picture, item 3"). A record from
 * before the kind was kept reads by its place alone ("Item 3").
 */
export function decidingItemLabel(item: ContentCheckDecidingItem): string {
  const place = Math.max(0, Math.trunc(item.index)) + 1
  return item.kind ? `${DECIDING_ITEM_KINDS[item.kind]}, item ${place}` : `Item ${place}`
}

/** The note under a table that shows deciding items: what the column means and how items are counted. */
export const DECIDING_ITEM_NOTE =
  "Deciding item: the item the check's record points at, counted in the order the check read them (a request's texts, then its pictures, then its videos; a result's files in their order). A checker that reads a request's texts together points at the first of them, so for a text, read every text of the request. A check recorded before the item's kind was kept shows its place alone."

/** Each supplier's neutral label: what the page shows when the installed plugin gives it no name of its own. */
export const SUPPLIER_LABELS: Readonly<Record<ContentCheckSupplier, string>> = {
  "alternate-route": "Alternate route",
  fal: "fal",
  replicate: "Replicate",
  kie: "KIE",
}

/**
 * A supplier's label: the name the installed plugin gives it (`supplierLabels`), else its neutral one; "—" for a
 * check sent without one (a server that hides its provider details, whose pages never show the column).
 */
export function supplierLabelOf(supplier: ContentCheckSupplier | undefined, given: Partial<Record<ContentCheckSupplier, string>> | undefined): string {
  if (supplier === undefined) return NONE
  const name = given?.[supplier]
  return typeof name === "string" && name.trim() !== "" ? name : SUPPLIER_LABELS[supplier]
}

/** Why a check gave no usable answer, as the note under its decision says it. */
export const CHECK_ERROR_WORDS: Readonly<Record<ContentCheckError, string>> = {
  threw: "error",
  timed_out: "timed out",
  malformed: "unreadable answer",
}

/** The note on a check that could not answer: "No answer: timed out". */
export const checkErrorNote = (error: ContentCheckError): string => `No answer: ${CHECK_ERROR_WORDS[error]}`

/** A decision's badge: a block in red, one that would have been in amber, the rest quiet. */
export function decisionTone(decision: ContentCheckDecision): string {
  switch (decision) {
    case "blocked":
      return "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400"
    case "would_block":
    case "would_rewrite":
    case "rewritten":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
    default:
      return "border-border text-muted-foreground"
  }
}

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })
const credits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })
const share = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const seconds = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const wholeSeconds = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })

const known = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v)

export const formatCount = (v: number | null | undefined): string => (known(v) ? count.format(v) : NONE)
export const formatCredits = (v: number | null | undefined): string => (known(v) ? credits.format(v) : NONE)
/** A share of 0 to 1, as a percentage. */
export const formatShare = (v: number | null | undefined): string => (known(v) ? `${share.format(v * 100)}%` : NONE)
/** Milliseconds: under a second as ms, from a second as seconds. */
export function formatMs(v: number | null | undefined): string {
  if (!known(v)) return NONE
  return v < 1000 ? `${count.format(v)} ms` : `${seconds.format(v / 1000)} s`
}

/** Milliseconds as seconds, a tenth at most: 20000 → "20 s". */
export const formatSeconds = (v: number | null | undefined): string => (known(v) ? `${wholeSeconds.format(v / 1000)} s` : NONE)

const pad = (n: number) => String(n).padStart(2, "0")
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Local date and time, yyyy-mm-dd HH:MM. */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return NONE
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? NONE : `${dayOf(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A yyyy-mm-dd day as the chart labels it (Dec 3). */
export function formatDayLabel(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return day
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

/** The browser's time zone, for the per-day counts; UTC when it does not say. */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

function partsOf(day: string): { y: number; m: number; d: number } | null {
  const match = DAY.exec(day)
  if (!match) return null
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const check = new Date(y, m - 1, d)
  return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d ? { y, m, d } : null
}

/** The last seven local days, today included. */
export function defaultRange(now: Date): { fromDay: string; toDay: string } {
  return { fromDay: dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), toDay: dayOf(now) }
}

/** What stops a range from being asked for, in the words the page shows, or null when it can be. */
export function rangeProblem(fromDay: string, toDay: string): string | null {
  const from = partsOf(fromDay)
  const to = partsOf(toDay)
  if (!from || !to) return "Pick a From and a To day"
  const days = (Date.UTC(to.y, to.m - 1, to.d) - Date.UTC(from.y, from.m - 1, from.d)) / 86_400_000 + 1
  if (days < 1) return "From must be on or before To"
  if (days > MAX_RANGE_DAYS) return `Pick ${MAX_RANGE_DAYS} days or fewer`
  return null
}

/** From's local midnight, and the local midnight after To, as instants. */
export function rangeToIso(fromDay: string, toDay: string): { from: string; to: string } {
  const from = partsOf(fromDay)
  const to = partsOf(toDay)
  if (!from || !to) throw new RangeError(`Not a range of days: ${fromDay} – ${toDay}`)
  return {
    from: new Date(from.y, from.m - 1, from.d).toISOString(),
    to: new Date(to.y, to.m - 1, to.d + 1).toISOString(),
  }
}

/** Whether `value` fits `field` (its kind, its range, its options): the server's own rule, so a save it would refuse is never sent. */
export function fitsField(field: ContentCheckSettingField, value: unknown): boolean {
  switch (field.kind) {
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        && (field.min === undefined || value >= field.min)
        && (field.max === undefined || value <= field.max)
        && (!field.integer || Number.isInteger(value))
    case "select":
      return typeof value === "string" && field.options.some((o) => o.value === value)
    case "boolean":
      return typeof value === "boolean"
  }
}
