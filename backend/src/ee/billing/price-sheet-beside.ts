/**
 * The words a loaded plugin offers beside the prices of the admin price sheet
 * (`PluginServices.priceSheet`, lib/private-plugins/types.ts): for the whole
 * list (`list`: columns of the plugin's own naming, a figure and a mark beside
 * each price, a note under the list) and for the open price at the price in
 * its box (`open`: boxes of figures and a mark). The sheet draws them as they
 * come, in the admin's two languages, and knows nothing of what they mean.
 *
 * Display only, and never in the way of the sheet:
 *   - asked only where a plugin offers the member, and only for a viewer the
 *     operator gate lets through (`isPlatformOperator`, asked quietly and at
 *     most once a minute per viewer); anybody else gets the sheet's own figures;
 *   - waited for a few seconds at most (4 for the list, 2 for the open price);
 *     a late answer is dropped;
 *   - cleaned before it leaves the server: only the members the contract
 *     names, every string within its limit, at most 4 columns and 3 boxes,
 *     lines only for ids the sheet lists. A language left out takes the other's
 *     words. A malformed item is dropped, never an error, and an answer that
 *     throws while it is read is no answer;
 *   - no answer (no plugin, a throw, a null, a late or unusable answer) is
 *     `null`: the sheet then shows its own figures. The log says only that the
 *     words were not read, never what the plugin said.
 *
 * Called by the sheet's routes only (ee/routes/admin-price-sheet.ts), never by
 * `readPriceSheet()`: a plugin reads that through `tk.adminPricing.sheet()` to
 * answer these very questions, and would be asked again without end.
 */
import { isPlainPath } from "../../lib/private-plugins/admin-panels-registry.js"
import { getPluginServices } from "../../lib/private-plugins/services-registry.js"
import type { PluginPriceSheetAskRow, PluginPriceSheetTone } from "../../lib/private-plugins/types.js"
import { isPlatformOperator } from "../middleware/require-platform-operator.js"
import type { PriceSheetRow } from "./price-sheet.js"

/** Words in the admin's two languages, both always there. */
export interface BesideWords {
  readonly en: string
  readonly he: string
}

/** The words beside one price of the list. What is left out reads "No data". */
export interface BesideLine {
  readonly name?: BesideWords
  readonly pays?: BesideWords
  readonly cells?: Readonly<Record<string, { readonly value: BesideWords; readonly note?: BesideWords }>>
  readonly mark?: { readonly tone: PluginPriceSheetTone; readonly label: BesideWords }
}

/** The words beside the list, as the sheet's route answers them (`beside`). */
export interface PriceSheetBeside {
  /** The columns between "State" and "Mark", in order: at most 4. */
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: BesideWords }>
  /** Under the list; the link stands at the text's `{link}` mark. */
  readonly note?: { readonly text: BesideWords; readonly link?: { readonly href: string; readonly label: BesideWords } }
  /** The heading of the open price's second section. */
  readonly openTitle: BesideWords
  /** By price id, for ids the sheet lists. */
  readonly lines: Readonly<Record<string, BesideLine>>
}

/** The words beside the open price, as its route answers them (`open`). */
export interface PriceSheetBesideOpen {
  readonly sub?: BesideWords
  /** After the unit beside the price box. */
  readonly pays?: BesideWords
  /** The figure of the "Customer pays" box. */
  readonly paysFigure?: BesideWords
  /** The boxes after "Customer pays", in order: at most 3. */
  readonly figures: ReadonlyArray<{ readonly label: BesideWords; readonly value: BesideWords; readonly note?: BesideWords }>
  readonly mark?: { readonly tone: PluginPriceSheetTone; readonly title: BesideWords; readonly text?: BesideWords }
}

/** How long the sheet waits for the words beside the whole list. */
export const BESIDE_LIST_TIMEOUT_MS = 4000
/** How long the open price waits for the words beside it: it is asked as an admin types. */
export const BESIDE_OPEN_TIMEOUT_MS = 2000

const MAX_COLUMNS = 4
const MAX_FIGURES = 3
const COLUMN_KEY = /^[a-z0-9-]{1,24}$/
const TONES: ReadonlySet<string> = new Set<PluginPriceSheetTone>(["bad", "warn", "good", "none"])
/** The mark in a note's text where its link stands. */
const LINK_MARK = "{link}"

/** The most characters of each kind of words: a heading or a chip, a figure, a line under a figure, a sentence. */
const MAX = { label: 120, value: 80, note: 160, text: 600, href: 500 } as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** One language's words: trimmed text within `max`; "" when there is none; null when it is not text or is too long. */
function textOf(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return ""
  if (typeof value !== "string") return null
  const text = value.trim()
  return text.length <= max ? text : null
}

/** Words in both languages (a language left out takes the other's), or null when there are none or they are malformed. */
function wordsOf(value: unknown, max: number): BesideWords | null {
  if (!isRecord(value)) return null
  const en = textOf(value.en, max)
  const he = textOf(value.he, max)
  if (en === null || he === null || (en === "" && he === "")) return null
  return { en: en || he, he: he || en }
}

/** `{ [key]: words }` when the words are well formed; nothing otherwise, so a malformed optional member is left out. */
function optional<K extends string>(key: K, value: unknown, max: number): { readonly [P in K]?: BesideWords } {
  const words = wordsOf(value, max)
  return (words ? { [key]: words } : {}) as { readonly [P in K]?: BesideWords }
}

/** Any space, control character or backslash: an address with one in it is not linked. */
const UNSAFE_IN_HREF = /[\s\p{Cc}\p{Cf}\p{Z}\\]/u
/** What may follow an admin page's path: a query and a fragment of plain URL characters. */
const PLAIN_QUERY = /^[A-Za-z0-9._~\-/?#=&%+:,;@!$'()*]*$/

/** An admin page of this site: "/admin" or a path under it (the panels' own path rule), then a plain query or fragment. */
function isAdminHref(href: string): boolean {
  const cut = href.search(/[?#]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const rest = cut === -1 ? "" : href.slice(cut)
  return (path === "/admin" || path.startsWith("/admin/")) && isPlainPath(path) && PLAIN_QUERY.test(rest)
}

/** A full https address, as the URL parser reads it. */
function isHttpsHref(href: string): boolean {
  if (!href.startsWith("https://")) return false
  try {
    return new URL(href).protocol === "https:"
  } catch {
    return false
  }
}

/** An address a note may link to: an admin page of this site, or a full https address. The screen checks it again before it links. */
function linkHrefOf(value: unknown): string | null {
  if (typeof value !== "string") return null
  const href = value.trim()
  if (href === "" || href.length > MAX.href || UNSAFE_IN_HREF.test(href)) return null
  return isAdminHref(href) || isHttpsHref(href) ? href : null
}

function noteOf(value: unknown): PriceSheetBeside["note"] | null {
  if (!isRecord(value)) return null
  const text = wordsOf(value.text, MAX.text)
  if (!text) return null
  const link = isRecord(value.link) ? value.link : null
  const href = link ? linkHrefOf(link.href) : null
  const label = link ? wordsOf(link.label, MAX.label) : null
  if (href && label) return { text, link: { href, label } }
  // No link to place: its mark is taken out of the text.
  return { text: { en: text.en.replaceAll(LINK_MARK, ""), he: text.he.replaceAll(LINK_MARK, "") } }
}

/** A mark's tone and its words (`named`: the chip's label in the list, the box's title beside the open price); null when either is missing or malformed. */
function markOf(value: unknown, named: "label" | "title"): { readonly tone: PluginPriceSheetTone; readonly words: BesideWords } | null {
  if (!isRecord(value) || typeof value.tone !== "string" || !TONES.has(value.tone)) return null
  const words = wordsOf(value[named], MAX.label)
  return words ? { tone: value.tone as PluginPriceSheetTone, words } : null
}

function lineOf(value: unknown, columnKeys: readonly string[]): BesideLine | null {
  if (!isRecord(value)) return null
  const rawCells = isRecord(value.cells) ? value.cells : {}
  const cells = columnKeys.flatMap((key) => {
    const cell = Object.hasOwn(rawCells, key) ? rawCells[key] : undefined
    const figure = isRecord(cell) ? wordsOf(cell.value, MAX.value) : null
    return figure && isRecord(cell) ? [[key, { value: figure, ...optional("note", cell.note, MAX.note) }] as const] : []
  })
  const mark = markOf(value.mark, "label")
  const line: BesideLine = {
    ...optional("name", value.name, MAX.label),
    ...optional("pays", value.pays, MAX.label),
    ...(cells.length > 0 ? { cells: Object.fromEntries(cells) } : {}),
    ...(mark ? { mark: { tone: mark.tone, label: mark.words } } : {}),
  }
  return Object.keys(line).length > 0 ? line : null
}

/** The well-formed columns, in order: a key said twice is one column (the first); read no further than the fourth. */
function columnsOf(value: unknown): PriceSheetBeside["columns"] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const columns: Array<PriceSheetBeside["columns"][number]> = []
  for (const column of value as unknown[]) {
    if (columns.length >= MAX_COLUMNS) break
    if (!isRecord(column) || typeof column.key !== "string" || !COLUMN_KEY.test(column.key) || seen.has(column.key)) continue
    const label = wordsOf(column.label, MAX.label)
    if (!label) continue
    seen.add(column.key)
    columns.push({ key: column.key, label })
  }
  return columns
}

/**
 * What of a plugin's `list` answer the sheet keeps (see the module comment);
 * null when it is not an answer at all, or has no heading for the open price.
 * `ids` are the price ids the sheet lists: a line of any other is dropped.
 */
export function cleanBesideList(raw: unknown, ids: ReadonlySet<string>): PriceSheetBeside | null {
  if (!isRecord(raw)) return null
  const openTitle = wordsOf(raw.openTitle, MAX.label)
  if (!openTitle) return null
  const columns = columnsOf(raw.columns)
  const columnKeys = columns.map((column) => column.key)
  const rawLines = isRecord(raw.lines) ? raw.lines : {}
  // By the sheet's ids, read as own members only: an id is free text, and may be spelled like an object's own machinery.
  const lines = [...ids].flatMap((id) => {
    const line = Object.hasOwn(rawLines, id) ? lineOf(rawLines[id], columnKeys) : null
    return line ? [[id, line] as const] : []
  })
  const note = noteOf(raw.note)
  return { columns, ...(note ? { note } : {}), openTitle, lines: Object.fromEntries(lines) }
}

/** What of a plugin's `open` answer the open price keeps (see the module comment); null when it is not an answer at all. */
export function cleanBesideOpen(raw: unknown): PriceSheetBesideOpen | null {
  if (!isRecord(raw)) return null
  const figures = (Array.isArray(raw.figures) ? raw.figures : [])
    .flatMap((figure: unknown) => {
      if (!isRecord(figure)) return []
      const label = wordsOf(figure.label, MAX.label)
      const value = wordsOf(figure.value, MAX.value)
      return label && value ? [{ label, value, ...optional("note", figure.note, MAX.note) }] : []
    })
    .slice(0, MAX_FIGURES)
  const mark = markOf(raw.mark, "title")
  return {
    ...optional("sub", raw.sub, MAX.text),
    ...optional("pays", raw.pays, MAX.note),
    ...optional("paysFigure", raw.paysFigure, MAX.value),
    figures,
    ...(mark ? { mark: { tone: mark.tone, title: mark.words, ...optional("text", isRecord(raw.mark) ? raw.mark.text : undefined, MAX.text) } } : {}),
  }
}

type NotReadWhy = "it did not answer in time" | "it threw" | "its answer could not be read" | "the viewer's access could not be read"

/** Why the words were not read, for the log: which question, and in the host's own terms. Never what the plugin said. */
function notRead(question: "list" | "open", why: NotReadWhy): void {
  console.warn(`[price-sheet-beside] ${question}: the words beside the price were not read (${why}); the sheet shows its own figures`)
}

/** `ask()`'s answer, or null when it throws or takes longer than `ms` (its late answer is dropped). */
async function within(ms: number, question: "list" | "open", ask: () => Promise<unknown>): Promise<unknown> {
  let clock: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<"late">((resolve) => {
    clock = setTimeout(() => resolve("late"), ms)
  })
  try {
    const answer = await Promise.race([ask(), late])
    if (answer !== "late") return answer
    notRead(question, "it did not answer in time")
    return null
  } catch {
    notRead(question, "it threw")
    return null
  } finally {
    clearTimeout(clock)
  }
}

/** A plugin's answer as `clean` keeps it, or null when reading it throws (a getter, a proxy): never an error of the sheet. */
function cleaned<T>(question: "list" | "open", clean: () => T | null): T | null {
  try {
    return clean()
  } catch {
    notRead(question, "its answer could not be read")
    return null
  }
}

/** How long a viewer's verdict is kept: the open price is asked as an admin types. */
export const BESIDE_VIEWER_TTL_MS = 60_000

/** The gate's verdict per viewer, until when it is kept. Display only: it decides what is shown, never what is done. */
const viewers = new Map<string, { readonly sees: boolean; readonly until: number }>()

/** Test seam: forget the kept verdicts. */
export function _resetBesideViewersForTests(): void {
  viewers.clear()
}

/**
 * Whether `actorUserId` is shown a plugin's words: a named account the operator
 * gate lets through. Asked quietly (viewing is no attempt on the money surface,
 * so it leaves the gate's audit log alone) and at most once a minute per
 * viewer, not on every price typed. A gate that cannot be read is a no, and is
 * asked again next time.
 */
async function viewerSeesBeside(actorUserId: string | null, question: "list" | "open"): Promise<boolean> {
  if (!actorUserId) return false
  const now = Date.now()
  const kept = viewers.get(actorUserId)
  if (kept && now < kept.until) return kept.sees
  try {
    const sees = await isPlatformOperator(actorUserId, `the price sheet's words from a plugin (${question}, display only)`, { quiet: true })
    viewers.set(actorUserId, { sees, until: now + BESIDE_VIEWER_TTL_MS })
    return sees
  } catch {
    notRead(question, "the viewer's access could not be read")
    return false
  }
}

/** A row of the sheet as a plugin is asked about it: what the contract names, and nothing else of the row. */
export function besideAskRowOf(row: PriceSheetRow): PluginPriceSheetAskRow {
  return {
    id: row.id,
    category: row.category,
    what: row.what,
    baseCredits: row.baseCredits,
    chargedCredits: row.chargedCredits,
    routed: row.routed,
    routeBaseCredits: row.routeBaseCredits,
    seededBaseCredits: row.seededBaseCredits,
  }
}

/**
 * The words beside the whole list, for the sheet's route: `rows` are the
 * sheet's rows, each at its saved price. Null when there are none to show.
 */
export async function priceSheetBesideList(actorUserId: string | null, rows: ReadonlyArray<PluginPriceSheetAskRow>): Promise<PriceSheetBeside | null> {
  const service = getPluginServices().priceSheet
  if (!service || typeof service.list !== "function") return null
  if (!actorUserId || !(await viewerSeesBeside(actorUserId, "list"))) return null
  const answer = await within(BESIDE_LIST_TIMEOUT_MS, "list", async () => service.list?.({ actorUserId, rows }))
  return cleaned("list", () => cleanBesideList(answer, new Set(rows.map((row) => row.id))))
}

/**
 * The words beside the open price: `ask.row` is the row at the price in its
 * box, `ask.saved` its saved price. Null when there are none to show.
 */
export async function priceSheetBesideOpen(
  actorUserId: string | null,
  ask: { readonly row: PluginPriceSheetAskRow; readonly saved: { readonly baseCredits: number; readonly chargedCredits: number | null } },
): Promise<PriceSheetBesideOpen | null> {
  const service = getPluginServices().priceSheet
  if (!service || typeof service.open !== "function") return null
  if (!actorUserId || !(await viewerSeesBeside(actorUserId, "open"))) return null
  const answer = await within(BESIDE_OPEN_TIMEOUT_MS, "open", async () => service.open?.({ actorUserId, row: ask.row, saved: ask.saved }))
  return cleaned("open", () => cleanBesideOpen(answer))
}
