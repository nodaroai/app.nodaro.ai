import type { PriceChange, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { detectCategory } from "../../pricing/pricing-data"

/**
 * The price sheet's reckoning, pure: how a price is named and what one price
 * buys, which rows a filter shows, what a typed price reads as, the mark
 * beside a price, and how a recorded change is shown.
 * Nothing here decides whether a price may be saved: the server does. In
 * stored prices every price is; in charged prices (a deployment that hides its
 * provider details) a price no stored price is charged exactly is refused,
 * with the nearest prices that can be.
 */

/** The type filter: every price, or the video or the image ones. */
export type KindFilter = "all" | "video" | "image"

/** What a price is named and filtered by, in either form of the sheet (in stored prices, or in charged prices). */
export type NamedRow = Pick<PriceSheetRow, "id" | "category" | "what">

/** The row's category as the price list keeps it; where it keeps none, read from its id as the Models table reads it. */
export function categoryOf(row: Pick<PriceSheetRow, "id" | "category">): string {
  return row.category && row.category.trim() !== "" ? row.category : detectCategory(row.id)
}

/**
 * The rows of `kind` whose model's name, or whose id, holds the search, in
 * their order. `names` are the names an installed plugin hands by price id:
 * a row is found by either of its two too.
 */
export function filterRows<R extends NamedRow>(
  rows: readonly R[],
  kind: KindFilter,
  query: string,
  names: Readonly<Record<string, { readonly en: string; readonly he: string }>> = {},
): R[] {
  const q = query.trim().toLowerCase()
  const named = (row: R): boolean => {
    const name = names[row.id]
    return name !== undefined && (name.en.toLowerCase().includes(q) || name.he.toLowerCase().includes(q))
  }
  const holds = (row: R): boolean => row.id.toLowerCase().includes(q) || (row.what?.modelName.toLowerCase().includes(q) ?? false) || named(row)
  return rows.filter((row) => (kind === "all" || categoryOf(row) === kind) && (q === "" || holds(row)))
}

/**
 * The price a row is typed, saved and recorded in: its stored price, or, in
 * the sheet in charged prices (a deployment that hides its provider details),
 * what a run is charged; null where that cannot be priced. The row's history
 * and an undo of it speak in the same price.
 */
export function savedPriceOf(row: { readonly baseCredits: number } | { readonly chargedCredits: number | null }): number | null {
  return "baseCredits" in row ? row.baseCredits : row.chargedCredits
}

/**
 * How a price is named on the screen:
 *   - `request`: by its model and the request its id prices: the size as the
 *     list writes it ("1080p" as "1080"; a "2K" as it is) and, for a video, its
 *     seconds; what is left unnamed is said by what the row makes;
 *   - `rest`: an id not read whole: by its model and the rest of the id as it is;
 *   - `id`: an id of no model in the catalog (or a server that does not say): by its id.
 */
export type PriceReading =
  | { readonly by: "request"; readonly model: string; readonly size: string | null; readonly seconds: number | null }
  | { readonly by: "rest"; readonly model: string; readonly rest: string }
  | { readonly by: "id" }

export function readingOf(row: Pick<PriceSheetRow, "id" | "what">): PriceReading {
  const what = row.what ?? null
  if (!what) return { by: "id" }
  if (!what.clean) return { by: "rest", model: what.modelName, rest: row.id.slice(what.modelId.length + 1) }
  const size = what.resolution === null ? null : what.resolution.replace(/^(\d+)p$/i, "$1")
  return { by: "request", model: what.modelName, size, seconds: what.kind === "video" ? what.seconds : null }
}

/**
 * The ids of the rows that read the same as another row (same model, same
 * request, same thing made): each of them is shown with its id, which alone
 * tells them apart. Rows named by their id, or by the rest of it, already are.
 */
export function sameReadingIds(rows: readonly NamedRow[]): ReadonlySet<string> {
  const read = rows.flatMap((row) => {
    const reading = readingOf(row)
    return reading.by === "request" ? [{ id: row.id, key: JSON.stringify([reading.model, reading.size, reading.seconds, categoryOf(row)]) }] : []
  })
  const times = new Map<string, number>()
  for (const { key } of read) times.set(key, (times.get(key) ?? 0) + 1)
  return new Set(read.filter(({ key }) => (times.get(key) ?? 0) > 1).map(({ id }) => id))
}

/**
 * What one price buys, said beside its credits: a video of `n` seconds (or a
 * rate per `n` seconds), an image, or a rate per `n` characters or minutes.
 * Null where it is not known: another kind of result, a video with no
 * seconds, an id not read whole, an id of no model.
 */
export type PriceUnit =
  | { readonly kind: "seconds"; readonly n: number }
  | { readonly kind: "image" }
  | { readonly kind: "characters"; readonly n: number }
  | { readonly kind: "minutes"; readonly n: number }

export function unitOf(row: Pick<PriceSheetRow, "what">): PriceUnit | null {
  const what = row.what ?? null
  if (!what || !what.clean) return null
  if (what.unit.kind !== "result") return { kind: what.unit.kind, n: what.unit.per }
  if (what.kind === "video") return what.seconds !== null && what.seconds > 0 ? { kind: "seconds", n: what.seconds } : null
  return what.kind === "image" ? { kind: "image" } : null
}

/**
 * What is typed in the price box, kept as credits: a whole number, 0 or more.
 * It is read as the screen writes numbers ("1,250"): separators of thousands
 * and spaces of any width are dropped, and digits of other scripts (Arabic,
 * Persian, full width) are read as digits. A fraction is rounded down; an
 * empty box and a minus are 0. Anything else that is not a number (a letter,
 * an "e", a sign) is not read at all: null, and the box keeps the price it
 * held, so a stray key never turns a price into 0 or into another number.
 * A number too large to keep digit for digit is the largest that is kept so,
 * so the box always reads the number held, in digits. That is no limit on a
 * price: what the price list refuses, and why, is the server's to say.
 *
 * `tail` is what the box shows after the number while it is typed: a point and
 * the digits typed after it. It is kept in the box so that a digit typed after
 * a point is a digit of the fraction, never one more digit of the price
 * ("12.5" is 12, not 125), and it is dropped when the typing ends. Anything
 * else after a point is dropped together with the point.
 */
export function readPriceBox(text: string): { readonly price: number; readonly tail: string } | null {
  const typed = plainDigits(text).replace(SEPARATORS, "")
  if (typed === "" || typed.startsWith("-")) return { price: 0, tail: "" }
  const point = typed.indexOf(".")
  const whole = point === -1 ? typed : typed.slice(0, point)
  const after = point === -1 ? "" : typed.slice(point)
  if (whole === "") return /^\.[0-9]*$/.test(after) ? { price: 0, tail: "" } : null
  if (!/^[0-9]+$/.test(whole)) return null
  return { price: Math.min(Number(whole), Number.MAX_SAFE_INTEGER), tail: /^\.[0-9]*$/.test(after) ? after : "" }
}

/** Separators of thousands (",", full width and Arabic) and spaces of any width (no-break and narrow ones too). */
const SEPARATORS = /[\s,，٬]/g
/** Digits of other scripts, read as 0-9: Arabic-Indic, Persian (extended Arabic-Indic) and full width. */
const OTHER_DIGITS = /[٠-٩۰-۹０-９]/g
const DIGIT_ZEROS = [0xff10, 0x06f0, 0x0660] as const

function plainDigits(text: string): string {
  return text.replace(OTHER_DIGITS, (digit) => {
    const code = digit.charCodeAt(0)
    const zero = DIGIT_ZEROS.find((first) => code >= first) ?? 0x0660
    return String(code - zero)
  })
}

/**
 * The mark beside a price: below the floor, or not (at the floor counts as not
 * below), by how many credits. No floor, or no price, is no mark. A mark is
 * only shown: it never refuses or changes a save.
 */
export type Mark =
  | { readonly level: "below"; readonly gap: number }
  | { readonly level: "above"; readonly gap: number }
  | { readonly level: "none" }

export function markOf(price: number | null | undefined, floor: number | null | undefined): Mark {
  // A figure the server did not send (undefined) is no figure, as null is.
  if (price == null || floor == null) return { level: "none" }
  return price < floor ? { level: "below", gap: floor - price } : { level: "above", gap: price - floor }
}

/**
 * The price the mark weighs against the floor: for a model on the alternate
 * route, the route's price (what is charged); else the price as typed.
 */
export function markedPrice(row: { readonly routed?: boolean; readonly routeBaseCredits?: number | null }, typed: number | null): number | null {
  // A row sent without its route (provider details hidden) is weighed at the price typed; such a sheet marks nothing anyway.
  return row.routed === true ? (row.routeBaseCredits ?? null) : typed
}

/** What the plan counts are read from: the charged price, and by plan id how many results its monthly credits give at it. */
export interface PlanFigures {
  readonly chargedCredits: number | null
  readonly yields: Readonly<Record<string, number | null>>
}

/**
 * The plan counts to show while a price is typed. At the saved price: the
 * sheet's own. At another: the server's count for exactly that price
 * (`answer`, which says the price it is for); until it arrives, what was shown
 * before, as `waiting` (not this price's); when it could not be read, the
 * saved price's, still as not this price's. The screen never counts a typed
 * price itself: what a run is charged for it is the server's to say.
 *
 * `savedBase` and `typed` are in the price the box holds (`savedPriceOf`): the
 * stored price, or, in the sheet in charged prices, the charged one. An answer
 * says the price it is for in the same: its `baseCredits`, or, in charged
 * prices (no `baseCredits`), its `chargedCredits`.
 */
export function plansShown(input: {
  readonly saved: PlanFigures
  readonly savedBase: number
  readonly typed: number
  /** The server's last answer for a typed price; it may be for an earlier one. */
  readonly answer: (PlanFigures & { readonly baseCredits?: number }) | undefined
  /** The count for the price typed could not be read. */
  readonly failed: boolean
}): { readonly figures: PlanFigures; readonly differs: boolean; readonly waiting: boolean } {
  if (input.typed === input.savedBase) return { figures: input.saved, differs: false, waiting: false }
  if (input.answer !== undefined && (input.answer.baseCredits ?? input.answer.chargedCredits) === input.typed) return { figures: input.answer, differs: true, waiting: false }
  return { figures: input.failed ? input.saved : (input.answer ?? input.saved), differs: true, waiting: true }
}

/** How many results a plan's credits give: 0 at a price of 0; null where there is no count (the price is not known, or the plan is not counted). */
export function planCountOf(figures: PlanFigures, planId: string): number | null {
  if (figures.chargedCredits === 0) return 0
  const n = figures.yields[planId]
  return typeof n === "number" ? n : null
}

/** A change the price's history shows: one that moved the price, or its lock. A switch or a tier restriction alone is not a price change. */
export function isPriceChange(change: PriceChange): boolean {
  return change.old_credit_cost !== change.new_credit_cost || change.old_admin_locked !== change.new_admin_locked
}

/**
 * What "Undo" does for a change of the history:
 *   - `undo`: the change moved the price, and the price before it is not the
 *     price now: the price goes back to what it was before that change, however
 *     old the change and whatever the price was changed to since;
 *   - `at-price`: the price is already the one before the change;
 *   - `relock`: the change moved no price and cleared a lock the row has not
 *     been given again: it is locked again;
 *   - `none`: nothing to undo here (the change only locked the row, or it
 *     created the row: turning that back would delete it), or the row's price
 *     cannot be priced now (nothing to weigh the price before against).
 *
 * The row's price is read in the history's own price (`savedPriceOf`).
 */
export type UndoState = "undo" | "at-price" | "relock" | "none"

export function undoStateOf(
  change: PriceChange,
  row: ({ readonly baseCredits: number } | { readonly chargedCredits: number | null }) & { readonly adminLocked: boolean },
): UndoState {
  const { old_credit_cost: before, new_credit_cost: after } = change
  if (change.change_kind === "updated" && before !== null && after !== null && before !== after) {
    const now = savedPriceOf(row)
    return now === null ? "none" : now === before ? "at-price" : "undo"
  }
  const lockCleared = change.change_kind === "updated" && change.old_admin_locked === true && change.new_admin_locked !== true
  return lockCleared && !row.adminLocked ? "relock" : "none"
}

/** Whose change it was: the system's (a release's seed, anything else), or an admin's. */
export function isSystemChange(change: PriceChange): boolean {
  return change.source === "seed" || change.source === "system"
}

/** How an admin is named beside a change: the first name; an account with no name, by its address; null when neither can be read. */
export function whoNameOf(person: { readonly fullName: string | null; readonly email: string } | undefined): string | null {
  const first = person?.fullName?.trim().split(/\s+/)[0]
  return first || person?.email.trim() || null
}

/** How long a change reads as "just now". */
export const JUST_NOW_MS = 60_000

/** Whether `iso` is within the last minute of `now`: either side of it, since the server's clock stamps the change and this browser's reads it. */
export function isJustNow(iso: string, now: number): boolean {
  const at = new Date(iso).getTime()
  return !Number.isNaN(at) && Math.abs(now - at) < JUST_NOW_MS
}

const TIME_ZONE = "Asia/Jerusalem"
const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/** A moment in Israel time, as "3.12.2026, 16:52". */
export function whenWords(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const written = parts.formatToParts(date)
  const of = (type: Intl.DateTimeFormatPartTypes): string => written.find((p) => p.type === type)?.value ?? ""
  return `${Number(of("day"))}.${Number(of("month"))}.${of("year")}, ${of("hour")}:${of("minute")}`
}

/** The number written for the screen: "1,250". */
export const amount = (n: number): string => n.toLocaleString("en-US")
