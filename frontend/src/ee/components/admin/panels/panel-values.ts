import { PANEL_FIELD_KINDS, type PanelField, type PanelTab, type PanelView } from "@/ee/lib/admin-panels-types"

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

function isField(value: unknown): value is PanelField {
  return isRecord(value) && FIELD_KINDS.has(String(value.kind)) && typeof value.name === "string" && value.name !== ""
}

/** Every field of the blocks, depth first (sections and boxes opened), in the order shown. Unknown kinds are skipped. */
export function fieldsOf(blocks: unknown): readonly PanelField[] {
  return listOf(blocks).flatMap((block): readonly PanelField[] => {
    if (!isRecord(block)) return []
    if (block.kind === "section" || block.kind === "box") return fieldsOf(block.blocks)
    if (block.kind === "fields") return listOf(block.fields).filter(isField)
    return []
  })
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

/** The values a view's fields show when it arrives. */
export function valuesOf(view: PanelView): FieldValues {
  return Object.fromEntries(fieldsOf(view.blocks).map((field) => [field.name, shownValueOf(field)]))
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

/** The state a POST sends: the view's own state, merged with every field's current value. */
export function postedState(view: PanelView, values: FieldValues): Readonly<Record<string, unknown>> {
  const fields = Object.fromEntries(fieldsOf(view.blocks).map((field) => [field.name, sentValueOf(field, values[field.name])]))
  return { ...(isRecord(view.state) ? view.state : {}), ...fields }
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
