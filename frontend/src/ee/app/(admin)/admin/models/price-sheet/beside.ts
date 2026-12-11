import type { Words } from "@/ee/components/admin/numbers/language"
import type { OpenPrice, PriceSheet, PriceSheetLine, PriceSheetOpen, PriceSheetRow, PriceSheetTone } from "@/ee/lib/price-sheet-types"
import { COLUMNS, FLOOR, LIST_NOTE, MARK_SHORT, NO_DATA, aboveBy, belowBy, credits, creditsFor, creditsOrNone, unitWords } from "./copy"
import { markOf, markedPrice, unitOf, type Mark } from "./logic"

/**
 * What the price sheet shows beside its prices, pure: one view, drawn the same
 * way from either of two sources. An installed plugin may hand its own words
 * (`beside` of the sheet, `open` of the open price), which are drawn as they
 * are and never read; without them (no plugin, an older one, a failure, or a
 * viewer it does not answer) the view is built from the floor the sheet
 * carries, as the screen showed it before. Nothing here refuses a save.
 */

/** The columns drawn between "State" and "Mark", at most. */
export const MAX_COLUMNS = 4
/** The boxes drawn after "Customer pays" in the open price, at most. */
export const MAX_FIGURES = 3

export interface SheetNote {
  readonly text: Words
  /** Placed at the text's `{link}` mark; an address a panel may not link to is shown as its label alone. */
  readonly link?: { readonly href: string; readonly label: Words }
}

export interface SheetView {
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: Words }>
  readonly note?: SheetNote
  /** The heading of the open price's second section. */
  readonly openTitle: Words
  /** By price id. */
  readonly lines: Readonly<Record<string, PriceSheetLine>>
  /** The words are an installed plugin's: the open price asks it for its own too. */
  readonly drawn: boolean
  /** Nothing stands beside the prices (`BARE_VIEW`): no mark, no route, no section beside the price opened. */
  readonly bare?: boolean
}

/**
 * What stands beside the prices where the deployment hides its provider
 * details: nothing. The floor, the mark weighed against it, the route a price
 * follows and an installed plugin's words all speak of what a price costs the
 * platform or how it is served, which that deployment shows no one (the
 * server sends none of them there). The price, its lock, the plan counts and
 * the history stay.
 */
export const BARE_VIEW: SheetView = { columns: [], openTitle: FLOOR.heading, lines: {}, drawn: false, bare: true }

export interface SheetCell {
  readonly value: Words
  readonly note?: Words
}

const TONES: readonly PriceSheetTone[] = ["bad", "warn", "good", "none"]

/** A tone as handed; one this screen does not know is grey. */
export function toneOf(tone: unknown): PriceSheetTone {
  return TONES.find((t) => t === tone) ?? "none"
}

/** A floor's mark in a tone: below it red, at or above it green, none grey. */
export function markTone(mark: Mark): PriceSheetTone {
  return mark.level === "below" ? "bad" : mark.level === "above" ? "good" : "none"
}

const FLOOR_KEY = "floor"

/** The floor's mark of a row at a price: for a routed model, at the route's price. */
const floorMarkOf = (row: PriceSheetRow, typed: number): Mark => markOf(markedPrice(row, typed), row.floorCredits)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * A plugin's words as this screen draws them: a language left out takes the
 * other's; null where neither is text. The server cleans what it passes on;
 * this screen still never falls over on a shape it did not expect.
 */
export function wordsOf(value: unknown): Words | null {
  if (!isRecord(value)) return null
  const en = typeof value.en === "string" ? value.en : ""
  const he = typeof value.he === "string" ? value.he : ""
  return en === "" && he === "" ? null : { en: en || he, he: he || en }
}

/** `{ [key]: words }` when the words are drawable; nothing otherwise. */
function optionalWords<K extends string>(key: K, value: unknown): { readonly [P in K]?: Words } {
  const words = wordsOf(value)
  return (words ? { [key]: words } : {}) as { readonly [P in K]?: Words }
}

function columnsOf(value: unknown): SheetView["columns"] {
  if (!Array.isArray(value)) return []
  return (value as unknown[])
    .flatMap((column) => {
      const label = isRecord(column) && typeof column.key === "string" ? wordsOf(column.label) : null
      return label && isRecord(column) ? [{ key: String(column.key), label }] : []
    })
    .slice(0, MAX_COLUMNS)
}

function noteOf(value: unknown): SheetNote | null {
  if (!isRecord(value)) return null
  const text = wordsOf(value.text)
  if (!text) return null
  const link = isRecord(value.link) && typeof value.link.href === "string" ? { href: value.link.href, label: wordsOf(value.link.label) } : null
  return link?.label ? { text, link: { href: link.href, label: link.label } } : { text }
}

/**
 * Whether the sheet came from a server that hides its provider details: every
 * other server sends each row its floor (null where none is reported), and
 * such a server sends none, nor any words beside the list. Read from the
 * answer itself, so a deployment setting that could not be read never draws
 * the floor's column and marks over rows that carry no floor.
 */
export function servedBare(sheet: PriceSheet): boolean {
  return sheet.beside == null && sheet.rows.length > 0 && sheet.rows.every((row) => row.floorCredits === undefined)
}

/** The view of the list: the plugin's, or the floor's; none (`BARE_VIEW`) where the provider details are hidden. */
export function sheetViewOf(sheet: PriceSheet, providerDetailsHidden = false): SheetView {
  if (providerDetailsHidden || servedBare(sheet)) return BARE_VIEW
  const beside: unknown = sheet.beside ?? null
  if (isRecord(beside)) {
    const note = noteOf(beside.note)
    return {
      columns: columnsOf(beside.columns),
      ...(note ? { note } : {}),
      openTitle: wordsOf(beside.openTitle) ?? FLOOR.heading,
      lines: isRecord(beside.lines) ? (beside.lines as SheetView["lines"]) : {},
      drawn: true,
    }
  }
  const lines = Object.fromEntries(
    sheet.rows.map((row): [string, PriceSheetLine] => {
      const mark = floorMarkOf(row, row.baseCredits)
      return [row.id, { cells: { [FLOOR_KEY]: { value: creditsOrNone(row.floorCredits) } }, mark: { tone: markTone(mark), label: MARK_SHORT[mark.level] } }]
    }),
  )
  return { columns: [{ key: FLOOR_KEY, label: COLUMNS.floor }], note: { text: LIST_NOTE }, openTitle: FLOOR.heading, lines, drawn: false }
}

/** A row's cell in a column: its figure and the line under it; "No data" where none was handed. */
/** A row's line as handed, read as own members only; null where there is none. */
function lineOf(view: SheetView, rowId: string): Record<string, unknown> | null {
  const line: unknown = Object.hasOwn(view.lines, rowId) ? view.lines[rowId] : undefined
  return isRecord(line) ? line : null
}

export function cellOf(view: SheetView, rowId: string, key: string): SheetCell {
  const cells = lineOf(view, rowId)?.cells
  const cell: unknown = isRecord(cells) && Object.hasOwn(cells, key) ? cells[key] : undefined
  const value = isRecord(cell) ? wordsOf(cell.value) : null
  return value && isRecord(cell) ? { value, ...optionalWords("note", cell.note) } : { value: NO_DATA }
}

/** A row's mark chip; "No data", grey, where none was handed. */
export function markChipOf(view: SheetView, rowId: string): { readonly tone: PriceSheetTone; readonly label: Words } {
  const mark = lineOf(view, rowId)?.mark
  const label = isRecord(mark) ? wordsOf(mark.label) : null
  return label && isRecord(mark) ? { tone: toneOf(mark.tone), label } : { tone: "none", label: NO_DATA }
}

/** The line under the credits in "Customer pays" of a row, where the plugin hands one. */
export function paysOf(view: SheetView, rowId: string): Words | null {
  return wordsOf(lineOf(view, rowId)?.pays)
}

/** A row's name as the plugin hands it; null: the catalog's. */
export function nameOf(view: SheetView, rowId: string): Words | null {
  return wordsOf(lineOf(view, rowId)?.name)
}

/** The names the plugin hands, by price id: what the list and the search name a price by besides the catalog. */
export function namesOf(view: SheetView): Readonly<Record<string, Words>> {
  return Object.fromEntries(
    Object.keys(view.lines).flatMap((id) => {
      const name = nameOf(view, id)
      return name ? [[id, name]] : []
    }),
  )
}

export interface OpenBox {
  readonly label: Words
  readonly value: Words
  readonly note?: Words
}

export interface OpenMark {
  readonly tone: PriceSheetTone
  readonly title: Words
  readonly text?: Words
}

/** The open price's second section: its heading and the line under it, its boxes, its mark, and what stands beside the price box. */
export interface OpenView {
  readonly title: Words
  readonly sub?: Words
  readonly boxes: readonly OpenBox[]
  /** Absent: nothing to mark yet (the plugin's words are on their way). */
  readonly mark?: OpenMark
  /** Beside the price box, after the unit. */
  readonly pays?: Words
}

export const CUSTOMER_PAYS: Words = COLUMNS.customer

/** The floor's section, as the screen showed it before a plugin could hand words. */
function floorOpenView(row: PriceSheetRow, typed: number): OpenView {
  const mark = floorMarkOf(row, typed)
  const unit = unitOf(row)
  const title = mark.level === "below" ? FLOOR.belowTitle : mark.level === "above" ? FLOOR.aboveTitle : FLOOR.noneTitle
  const text = mark.level === "below" ? belowBy(mark.gap) : mark.level === "above" ? (mark.gap === 0 ? FLOOR.atFloor : aboveBy(mark.gap)) : FLOOR.noneText
  return {
    title: FLOOR.heading,
    sub: FLOOR.sub,
    boxes: [
      { label: FLOOR.typed, value: credits(typed) },
      { label: FLOOR.charged, value: creditsOrNone(row.chargedCredits), ...(unit && row.chargedCredits !== null ? { note: unitWords(unit) } : {}) },
      { label: FLOOR.floor, value: creditsOrNone(row.floorCredits) },
    ],
    mark: { tone: markTone(mark), title, text },
  }
}

/**
 * The open price's second section. `open` is the plugin's words for the price
 * typed: undefined while none has come yet, null where there are none (the
 * floor's section is shown, as before). `charged` is what a run is charged at
 * the price typed, as the server says; the screen never prices it itself.
 */
export function openViewOf(input: {
  readonly view: SheetView
  readonly open: PriceSheetOpen | null | undefined
  readonly row: PriceSheetRow
  readonly typed: number
  readonly charged: number | null
}): OpenView {
  const { open, row, charged } = input
  if (open === null || !input.view.drawn) return floorOpenView(row, input.typed)
  const paid = charged === null ? NO_DATA : creditsFor(charged, unitOf(row))
  const handed: unknown = open
  const words = isRecord(handed) ? handed : {}
  const paysFigure = wordsOf(words.paysFigure)
  const pays: OpenBox = paysFigure ? { label: CUSTOMER_PAYS, value: paysFigure, note: paid } : { label: CUSTOMER_PAYS, value: paid }
  if (open === undefined) return { title: input.view.openTitle, boxes: [pays] }
  const mark = isRecord(words.mark) ? words.mark : null
  const markTitle = mark ? wordsOf(mark.title) : null
  return {
    title: input.view.openTitle,
    ...optionalWords("sub", words.sub),
    boxes: [pays, ...figuresOf(words.figures)],
    mark: mark && markTitle ? { tone: toneOf(mark.tone), title: markTitle, ...optionalWords("text", mark.text) } : { tone: "none", title: NO_DATA },
    ...optionalWords("pays", words.pays),
  }
}

/** The plugin's boxes after "Customer pays": each with a heading and a figure, at most three. */
function figuresOf(value: unknown): readonly OpenBox[] {
  if (!Array.isArray(value)) return []
  return (value as unknown[])
    .flatMap((figure) => {
      const label = isRecord(figure) ? wordsOf(figure.label) : null
      const shown = isRecord(figure) ? wordsOf(figure.value) : null
      return label && shown && isRecord(figure) ? [{ label, value: shown, ...optionalWords("note", figure.note) }] : []
    })
    .slice(0, MAX_FIGURES)
}

/**
 * The plugin's words for the price in the box: the server's answer for exactly
 * that price; until it comes, the answer before, as waiting (undefined when
 * none came yet); none (null) where the answer had none or could not be read.
 */
export function openShown(input: {
  readonly answer: OpenPrice | undefined
  readonly typed: number
  readonly failed: boolean
}): { readonly open: PriceSheetOpen | null | undefined; readonly waiting: boolean } {
  if (input.answer?.baseCredits === input.typed) return { open: input.answer.open ?? null, waiting: false }
  if (input.failed) return { open: null, waiting: false }
  return { open: input.answer === undefined ? undefined : (input.answer.open ?? null), waiting: true }
}
