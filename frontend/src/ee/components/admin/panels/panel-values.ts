import {
  PANEL_BLOCK_KINDS,
  PANEL_CELL_FIELD_KINDS,
  PANEL_FIELD_KINDS,
  PANEL_LINE_FIELD_KINDS,
  type PanelButton,
  type PanelCellField,
  type PanelChip,
  type PanelField,
  type PanelInputCell,
  type PanelLineField,
  type PanelLink,
  type PanelTab,
  type PanelTone,
  type PanelView,
} from "@/ee/lib/admin-panels-types"

/**
 * The fields of a panel view and their current values. A value is kept as the
 * input shows it (a number field's text, so "1." can be typed) and turned into
 * the field's own type only when it is sent: a number field sends a number or
 * null, a checkbox a boolean, a file field the file's text or null, every
 * other kind a string.
 */

/** A file picked in a file field: its name and size for the field to show, and the text it was read as. */
export interface PanelFileValue {
  readonly fileName: string
  readonly bytes: number
  readonly text: string
}

export type FieldValue = string | boolean | PanelFileValue
export type FieldValues = Readonly<Record<string, FieldValue>>

/** A picked file's value (a file field with none shows ""). */
export function isFileValue(value: unknown): value is PanelFileValue {
  return typeof value === "object" && value !== null && typeof (value as PanelFileValue).text === "string" && typeof (value as PanelFileValue).fileName === "string"
}

const FIELD_KINDS: ReadonlySet<string> = new Set(PANEL_FIELD_KINDS)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The items of a list the answer may have left out or malformed. */
export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/** A text the answer gave, or undefined for a missing or empty one. */
export function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined
}

/** A field's value as a text input or a select shows it ("" for anything else). */
export function textOf(value: FieldValue | undefined): string {
  return typeof value === "string" ? value : ""
}

/**
 * One React key per item, each unique in the list: the item's own name where
 * it gives one (`named`), else `fallback` of its place. A name given twice
 * keeps its first item; the later ones fall back to their place, so two items
 * never share a key. A keyed item keeps its element (and the focus in it) when
 * the items around it are sorted, added or dropped.
 */
export function stableKeys<T>(items: readonly T[], named: (item: T) => string | undefined, fallback: (item: T, index: number) => string): string[] {
  const seen = new Set<string>()
  return items.map((item, i) => {
    const name = named(item)
    const key = name !== undefined && !seen.has(`n:${name}`) ? `n:${name}` : `i:${fallback(item, i)}`
    seen.add(key)
    return key
  })
}

/** A table row's name: its `key`, else its first input cell's field name, else its first cell's text. */
export function rowNameOf(row: { readonly key?: unknown; readonly cells?: unknown }): string | undefined {
  const own = str(row.key)
  if (own !== undefined) return `key:${own}`
  const cells = listOf(row.cells)
  const input = cells.find(isInputCell)
  if (input) return `field:${input.field.name}`
  const first = cells[0]
  const text = typeof first === "string" ? str(first) : isRecord(first) ? str(first.text) : undefined
  return text !== undefined ? `text:${text}` : undefined
}

function isField(value: unknown): value is PanelField {
  return isRecord(value) && FIELD_KINDS.has(String(value.kind)) && typeof value.name === "string" && value.name !== ""
}

const CELL_FIELD_KINDS: ReadonlySet<string> = new Set(PANEL_CELL_FIELD_KINDS)

/** A table cell this host draws as an input: kind "input", holding a field of a kind a cell may hold (any other cell shows its text). */
export function isInputCell(cell: unknown): cell is PanelInputCell {
  return isRecord(cell) && cell.kind === "input" && typeof cell.text === "string" && isField(cell.field) && CELL_FIELD_KINDS.has(cell.field.kind)
}

/** The fields a table's input cells hold, row by row, in the order shown. */
function cellFieldsOf(block: Record<string, unknown>): readonly PanelCellField[] {
  return listOf(block.rows).flatMap((row) => (isRecord(row) ? listOf(row.cells).filter(isInputCell).map((cell) => cell.field) : []))
}

const LINE_FIELD_KINDS: ReadonlySet<string> = new Set(PANEL_LINE_FIELD_KINDS)

/**
 * A field a sentence holds: a select, number, text, checkbox or file field. A
 * field other than a checkbox with no `label` is not drawn (nothing would
 * name it for a screen reader), so it is no field of the view.
 */
export function sentenceFieldOf(part: unknown): PanelLineField | null {
  if (!isRecord(part) || !isField(part.field) || !LINE_FIELD_KINDS.has(part.field.kind)) return null
  const field = part.field as PanelLineField
  return field.kind === "checkbox" || str(field.label) !== undefined ? field : null
}

/** One part of a sentence line, as the host draws it; null for a part it does not know (it shows nothing). `end`: it starts the line's end. */
export type LinePart =
  | { readonly kind: "words"; readonly text: string; readonly strong: boolean; readonly tone: PanelTone | undefined; readonly label?: true; readonly end?: true }
  | { readonly kind: "field"; readonly field: PanelLineField; readonly end?: true }
  | { readonly kind: "button"; readonly button: PanelButton; readonly end?: true }
  | { readonly kind: "chip"; readonly chip: PanelChip; readonly end?: true }
  | { readonly kind: "link"; readonly link: PanelLink; readonly end?: true }

/** A line's part, or a group of parts kept together (never a group in a group). */
export type SentencePart = LinePart | { readonly kind: "group"; readonly parts: readonly LinePart[]; readonly end?: true }

const TONES: ReadonlySet<string> = new Set(["ok", "loss", "warn", "muted", "info"])
const toneIn = (value: unknown): PanelTone | undefined => (typeof value === "string" && TONES.has(value) ? (value as PanelTone) : undefined)

const isLinkValue = (value: unknown): value is PanelLink => isRecord(value) && typeof value.href === "string" && typeof value.label === "string" && value.label !== ""

/** One part (never a group), its `end` mark kept only where it is set. */
function linePartOf(part: unknown): LinePart | null {
  if (typeof part === "string") return part === "" ? null : { kind: "words", text: part, strong: false, tone: undefined }
  if (!isRecord(part)) return null
  const end = part.end === true ? ({ end: true } as const) : {}
  if ("field" in part) {
    const field = sentenceFieldOf(part)
    return field ? { kind: "field", field, ...end } : null
  }
  if (isRecord(part.button) && typeof part.button.action === "string" && str(part.button.label)) return { kind: "button", button: part.button as unknown as PanelButton, ...end }
  if (isRecord(part.chip) && str(part.chip.text)) return { kind: "chip", chip: { text: part.chip.text as string, tone: toneIn(part.chip.tone) }, ...end }
  if (isLinkValue(part.link)) return { kind: "link", link: { href: part.link.href, label: part.link.label }, ...end }
  if (str(part.text)) {
    const label = part.width === "label" ? ({ label: true } as const) : {}
    return { kind: "words", text: part.text as string, strong: part.strong === true, tone: toneIn(part.tone), ...label, ...end }
  }
  return null
}

/** A part of a line as the host draws it: a part, or a group of parts (its parts that are groups show nothing); null for what it does not know. */
export function sentencePartOf(part: unknown): SentencePart | null {
  if (isRecord(part) && "group" in part) {
    const parts = listOf(part.group).flatMap((inner) => (isRecord(inner) && "group" in inner ? [] : [linePartOf(inner)].filter((p): p is LinePart => p !== null)))
    if (parts.length === 0) return null
    return { kind: "group", parts, ...(part.end === true ? { end: true as const } : {}) }
  }
  return linePartOf(part)
}

/** The fields a sentence block holds (a group's included), in the order shown. */
function sentenceFieldsOf(block: Record<string, unknown>): readonly PanelLineField[] {
  return listOf(block.parts)
    .map(sentencePartOf)
    .flatMap((part): readonly LinePart[] => (part === null ? [] : part.kind === "group" ? part.parts : [part]))
    .flatMap((part) => (part.kind === "field" ? [part.field] : []))
}

/** The blocks a block holds: a section's and a box's, and every column's of a `columns` block, in order; none for any other. */
export function innerBlocksOf(block: Record<string, unknown>): readonly unknown[] {
  if (block.kind === "section" || block.kind === "box") return listOf(block.blocks)
  if (block.kind === "columns") return listOf(block.columns).flatMap((column) => listOf(column))
  return []
}

/** Every field of the blocks (a table's input cells and a sentence's fields included), depth first (sections, boxes and columns opened), in the order shown. Unknown kinds are skipped. */
export function fieldsOf(blocks: unknown): readonly PanelField[] {
  return listOf(blocks).flatMap((block): readonly PanelField[] => {
    if (!isRecord(block)) return []
    if (block.kind === "section" || block.kind === "box" || block.kind === "columns") return fieldsOf(innerBlocksOf(block))
    if (block.kind === "fields") return listOf(block.fields).filter(isField)
    if (block.kind === "table") return cellFieldsOf(block)
    if (block.kind === "sentence") return sentenceFieldsOf(block)
    return []
  })
}

/**
 * A file field's `nameField`: the state key its file's name goes under, when
 * it gives a usable one: never its own name nor another field's name
 * (`taken`), so a file's name never overwrites a field's value. A key of the
 * view's state of that name is the name's own (the name the plugin last
 * recorded), and the picked file's name replaces it.
 */
export function fileNameKeyOf(field: PanelField, taken: ReadonlySet<string> = new Set()): string | undefined {
  if (field.kind !== "file" || typeof field.nameField !== "string" || field.nameField === "" || field.nameField === field.name) return undefined
  return taken.has(field.nameField) ? undefined : field.nameField
}

const DRAWN_KINDS: ReadonlySet<string> = new Set(PANEL_BLOCK_KINDS)

/**
 * The blocks of a view that a `jumps` link names (by `id`), each the first
 * block with that id of a kind this host draws, depth first: the object each
 * link brings into sight. A link to an id no such block has names nothing.
 */
export function jumpTargetsOf(blocks: unknown): ReadonlyMap<string, object> {
  const wanted = new Set<string>()
  const byId = new Map<string, object>()
  const walk = (list: unknown): void => {
    for (const block of listOf(list)) {
      if (!isRecord(block) || !DRAWN_KINDS.has(String(block.kind))) continue
      const id = str(block.id)
      if (id !== undefined && !byId.has(id)) byId.set(id, block)
      if (block.kind === "jumps") for (const link of listOf(block.links)) if (isRecord(link) && str(link.to)) wanted.add(link.to as string)
      walk(innerBlocksOf(block))
    }
  }
  walk(blocks)
  return new Map([...byId].filter(([id]) => wanted.has(id)))
}

/** A field's value as its input shows it. */
export function shownValueOf(field: PanelField): FieldValue {
  switch (field.kind) {
    case "checkbox":
      return field.value === true
    case "number":
      return typeof field.value === "number" && Number.isFinite(field.value) ? String(field.value) : ""
    case "file":
      // A view never hands a file back: the field arrives empty.
      return ""
    default:
      return typeof field.value === "string" ? field.value : ""
  }
}

/** A view's window as the host draws it: its footer's parts as given (drawn as a sentence's are). */
export interface DrawnDialog {
  readonly title: string
  readonly close: { readonly label: string; readonly action: string }
  readonly blocks: readonly unknown[]
  readonly footer: readonly unknown[]
}

/** A string with something to show: not only spaces. */
const visibleText = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined)

/** A view's window, when it gives one the host can draw (a title, a close label and action, none of them only spaces); else null. */
export function dialogOf(view: PanelView): DrawnDialog | null {
  const dialog: unknown = view.dialog
  if (!isRecord(dialog) || visibleText(dialog.title) === undefined || !isRecord(dialog.close)) return null
  const label = visibleText(dialog.close.label)
  const action = str(dialog.close.action)
  if (label === undefined || action === undefined) return null
  return { title: dialog.title as string, close: { label, action }, blocks: listOf(dialog.blocks), footer: listOf(dialog.footer) }
}

/**
 * Every block of a view the host draws: the page's, then its window's and the
 * window's footer line (as a `sentence`). Their fields are the view's fields.
 */
export function viewBlocksOf(view: PanelView): readonly unknown[] {
  const page = listOf(view.blocks)
  const dialog = dialogOf(view)
  if (!dialog) return page
  return [...page, ...dialog.blocks, { kind: "sentence", parts: dialog.footer }]
}

/** The values a view's fields show when it arrives. */
export function valuesOf(view: PanelView): FieldValues {
  return Object.fromEntries(fieldsOf(viewBlocksOf(view)).map((field) => [field.name, shownValueOf(field)]))
}

/** A shown value as the field's own type: what the state sends. */
function sentValueOf(field: PanelField, shown: FieldValue | undefined): unknown {
  if (field.kind === "file") return isFileValue(shown) ? shown.text : null
  if (shown === undefined) return field.kind === "checkbox" ? field.value === true : field.value
  if (field.kind === "checkbox") return shown === true
  if (field.kind === "number") {
    const text = String(shown).trim()
    const n = Number(text)
    return text === "" || !Number.isFinite(n) ? null : n
  }
  return String(shown)
}

/**
 * The state a POST sends: the view's own state, merged with every field's
 * current value, and a picked file's name under its field's `nameField`
 * (null while none is picked).
 */
export function postedState(view: PanelView, values: FieldValues): Readonly<Record<string, unknown>> {
  const all = fieldsOf(viewBlocksOf(view))
  const own = isRecord(view.state) ? view.state : {}
  // A file's name goes under its key only where no field has it; a key of the view's state of that name is the name's own.
  const taken = new Set(all.map((field) => field.name))
  const fields = Object.fromEntries(
    all.flatMap((field): Array<[string, unknown]> => {
      const value: [string, unknown] = [field.name, sentValueOf(field, values[field.name])]
      const nameKey = fileNameKeyOf(field, taken)
      if (nameKey === undefined) return [value]
      const picked = values[field.name]
      return [value, [nameKey, isFileValue(picked) ? picked.fileName : null]]
    }),
  )
  return { ...own, ...fields }
}

/** A new view's values, keeping what the admin typed into `pending` fields after the request that answered it went out. */
export function withPending(next: FieldValues, current: FieldValues, pending: ReadonlySet<string>): FieldValues {
  const kept = [...pending].filter((name) => name in next && name in current).map((name) => [name, current[name]] as const)
  return kept.length === 0 ? next : { ...next, ...Object.fromEntries(kept) }
}

/** The tabs of a view the host can show (a view id and a label each). */
export function tabsOf(view: PanelView): readonly PanelTab[] {
  return listOf(view.tabs).filter(
    (tab): tab is PanelTab => isRecord(tab) && typeof tab.view === "string" && typeof tab.label === "string",
  )
}

/** The view id of a view's selected tab, if it marks one. */
export function selectedTabOf(view: PanelView): string | undefined {
  return tabsOf(view).find((tab) => tab.selected === true)?.view
}
