/**
 * Admin panels a plugin declares: the wire contract the admin site renders.
 * A structural mirror of `PluginAdminPanel` and `PanelView` in
 * `backend/src/lib/private-plugins/types.ts` (the backend is the source of
 * truth; `admin-panels-contract.test.ts` fails when the kinds drift apart).
 * The host renders these and never interprets them.
 */

/** The panel languages the admin can switch between. */
export type PanelLang = "he" | "en"

/** One declared panel, as `GET /v1/admin/panels` lists it. */
export interface AdminPanelEntry {
  readonly id: string
  readonly title: { readonly en: string; readonly he?: string }
  /** The plugin's own admin route answering this panel (starts with "/v1/admin/"). */
  readonly route: string
}

export interface PanelView {
  /** The view this answer shows; sent back with the next request (a button may move to another view). */
  readonly view?: string
  readonly dir: "rtl" | "ltr"
  readonly title: string
  readonly subtitle?: string
  readonly tabs?: ReadonlyArray<PanelTab>
  readonly blocks: ReadonlyArray<PanelBlock>
  /** Opaque state the host keeps and sends back with every POST (merged with the fields' current values). */
  readonly state?: Readonly<Record<string, unknown>>
  readonly toast?: { readonly tone: "ok" | "error"; readonly text: string }
}

export interface PanelTab {
  readonly view: string
  readonly label: string
  readonly selected?: boolean
}

export type PanelTone = "ok" | "loss" | "warn" | "muted" | "info"

/**
 * A table cell: a text, or an input (a select, number or text field whose
 * value goes into the state under `field.name`, as a fields block's field).
 * An input cell's `text` is what an older host shows in its place.
 */
export type PanelCell =
  | string
  | { readonly text: string; readonly sub?: string; readonly tone?: PanelTone; readonly strong?: boolean }
  | PanelInputCell

/** A table cell holding one field of its row (`PanelCell`). */
export interface PanelInputCell {
  readonly kind: "input"
  readonly field: PanelCellField
  readonly text: string
  readonly sub?: string
  readonly tone?: PanelTone
}

/** The fields an input cell holds. */
export type PanelCellField = Extract<PanelField, { readonly kind: (typeof PANEL_CELL_FIELD_KINDS)[number] }>

/** What opening a table row sends: `{ action: "open", view, state: { ...state, ...open.state } }`. */
export interface PanelRowOpen {
  readonly view: string
  readonly label: string
  readonly state?: Readonly<Record<string, unknown>>
}

export interface PanelTableRow {
  /** The row's name, unique in its table: the host keeps the row by it when an answer sorts, adds or drops rows. */
  readonly key?: string
  readonly cells: ReadonlyArray<PanelCell>
  readonly tone?: PanelTone
  readonly open?: PanelRowOpen
  /** The row's own buttons, after its open. */
  readonly buttons?: ReadonlyArray<PanelRowButton>
}

export interface PanelButton {
  readonly action: string
  readonly label: string
  readonly style?: "primary" | "secondary" | "dashed"
  readonly status?: { readonly text: string; readonly tone?: PanelTone }
}

/** A button in a table row: POSTs `{ lang, view, state: { ...state, ...button.state }, action }`, as a buttons block's button. */
export interface PanelRowButton extends PanelButton {
  readonly state?: Readonly<Record<string, unknown>>
}

/** A link in a text block: an admin page of this site (`/admin…`) or a full `https://` address; any other is shown as its label alone. */
export interface PanelLink {
  readonly href: string
  readonly label: string
}

export interface PanelCard {
  readonly label: string
  readonly value: string
  readonly note?: string
  readonly tone?: PanelTone
}

/** A block; `id` (unique among the blocks beside it) keeps its place when an answer adds, drops or moves blocks around it. */
export type PanelBlock = { readonly id?: string } & (
  | { readonly kind: "section"; readonly title?: string; readonly text?: string; readonly blocks: ReadonlyArray<PanelBlock> }
  | { readonly kind: "box"; readonly tone?: PanelTone; readonly selected?: boolean; readonly blocks: ReadonlyArray<PanelBlock> }
  | { readonly kind: "text"; readonly text: string; readonly tone?: PanelTone; readonly strong?: boolean; readonly link?: PanelLink }
  | { readonly kind: "cards"; readonly cards: ReadonlyArray<PanelCard> }
  | {
      readonly kind: "table"
      readonly caption?: string
      readonly columns: ReadonlyArray<string>
      /** A long table: shown in a frame that scrolls by itself, its header row kept in sight. */
      readonly sticky?: boolean
      readonly rows: ReadonlyArray<PanelTableRow>
    }
  | { readonly kind: "fields"; readonly fields: ReadonlyArray<PanelField> }
  | { readonly kind: "buttons"; readonly buttons: ReadonlyArray<PanelButton> }
)

export interface PanelOption {
  readonly value: string
  readonly label: string
  readonly note?: string
}

export type PanelField =
  | { readonly kind: "select"; readonly name: string; readonly label: string; readonly value: string; readonly options: ReadonlyArray<PanelOption> }
  | {
      readonly kind: "number"
      readonly name: string
      readonly label: string
      readonly value: number | null
      readonly min?: number
      readonly step?: number
      readonly suffix?: string
      readonly placeholder?: string
    }
  | { readonly kind: "text"; readonly name: string; readonly label: string; readonly value: string; readonly placeholder?: string }
  | { readonly kind: "checkbox"; readonly name: string; readonly label: string; readonly value: boolean; readonly note?: string }
  | { readonly kind: "radio"; readonly name: string; readonly label: string; readonly value: string; readonly options: ReadonlyArray<PanelOption> }
  | {
      /** A file read as text into the state under `name`, sent with the next POST; larger than `maxBytes` or not of an `accept` type, it is not read. */
      readonly kind: "file"
      readonly name: string
      readonly label: string
      readonly accept?: string
      readonly maxBytes: number
      readonly note?: string
    }

export type PanelFileField = Extract<PanelField, { kind: "file" }>

/** The kinds this host renders; any other kind is skipped. */
export const PANEL_BLOCK_KINDS = ["section", "box", "text", "cards", "table", "fields", "buttons"] as const satisfies ReadonlyArray<PanelBlock["kind"]>
export const PANEL_FIELD_KINDS = ["select", "number", "text", "checkbox", "radio", "file"] as const satisfies ReadonlyArray<PanelField["kind"]>
/** The cell kinds this host renders beside text; a cell of any other kind shows its `text`. */
export const PANEL_CELL_KINDS = ["input"] as const satisfies ReadonlyArray<PanelInputCell["kind"]>
/** The field kinds an input cell may hold; a cell holding any other shows its `text`. */
export const PANEL_CELL_FIELD_KINDS = ["select", "number", "text"] as const satisfies ReadonlyArray<PanelField["kind"]>

/** What the host POSTs to a panel's route. */
export interface PanelPostBody {
  readonly lang: PanelLang
  readonly view: string
  readonly state: Readonly<Record<string, unknown>>
  /** The field whose change sent this request. */
  readonly changed?: string
  /**
   * The fields this change carries: always exactly one, the same as `changed`,
   * since a change to another field sends the waiting one first, on its own.
   */
  readonly changedAll?: ReadonlyArray<string>
  readonly action?: string
}
