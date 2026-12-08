/**
 * Admin panels a plugin declares: the wire contract the admin site renders.
 * A structural mirror of `PluginAdminPanel` and `PanelView` in
 * `backend/src/lib/private-plugins/types.ts` (the backend is the source of
 * truth; `admin-panels-contract.test.ts` fails when the kinds or the members
 * drift apart). The host renders these and never interprets them.
 */

/** The panel languages the admin can switch between. */
export type PanelLang = "he" | "en"

/** One declared panel, as `GET /v1/admin/panels` lists it. */
export interface AdminPanelEntry {
  readonly id: string
  readonly title: { readonly en: string; readonly he?: string }
  /** The plugin's own admin route answering this panel (starts with "/v1/admin/"). */
  readonly route: string
  /** Marked new beside its title in the admin menu. */
  readonly isNew?: boolean
}

export interface PanelView {
  /** The view this answer shows; sent back with the next request (a button may move to another view). */
  readonly view?: string
  readonly dir: "rtl" | "ltr"
  readonly title: string
  readonly subtitle?: string
  readonly tabs?: ReadonlyArray<PanelTab>
  /** A small link above the title back to where the screen was opened from; pressed, it sends its `action` (none while busy). Drawn only with a label and an action. */
  readonly back?: { readonly label: string; readonly action: string }
  /** True hides the language switch (an inner screen shows none), only where `back` is drawn. */
  readonly hideLanguage?: boolean
  readonly blocks: ReadonlyArray<PanelBlock>
  /** Opaque state the host keeps and sends back with every POST (merged with the fields' current values). */
  readonly state?: Readonly<Record<string, unknown>>
  readonly toast?: { readonly tone: "ok" | "error"; readonly text: string }
  /** Part of the screen opened in a window over the page: present, it is open; absent, closed (by the answer alone). */
  readonly dialog?: PanelDialog
}

/**
 * A window over the page: its title and close button at its head, its blocks (blocks of the view) scrolling
 * under them, and a footer line that stays in sight. Its close button, Escape and a press on the dimmed page
 * send `close.action`. With an empty title, close label or close action it is not drawn.
 */
export interface PanelDialog {
  readonly title: string
  readonly close: { readonly label: string; readonly action: string }
  readonly blocks: ReadonlyArray<PanelBlock>
  /** One line at the window's foot, drawn as a `sentence` block's parts are. */
  readonly footer?: ReadonlyArray<PanelSentencePart>
}

export interface PanelTab {
  readonly view: string
  readonly label: string
  readonly selected?: boolean
}

export type PanelTone = "ok" | "loss" | "warn" | "muted" | "info"

/** A chip: short words on a rounded ground of its tone. */
export interface PanelChip {
  readonly text: string
  readonly tone?: PanelTone
}

/** A text cell: its text (drawn as a chip where `chip`), a line or a chip under it, words beside it, and a blue frame where `selected`. */
export interface PanelTextCell {
  readonly text: string
  readonly sub?: string
  readonly tone?: PanelTone
  readonly strong?: boolean
  readonly chip?: boolean
  readonly chipUnder?: PanelChip
  readonly aside?: { readonly text: string; readonly tone?: PanelTone }
  readonly selected?: boolean
}

/**
 * A table cell: a text, or an input (a select, number or text field whose
 * value goes into the state under `field.name`, as a fields block's field).
 * An input cell's `text` is what an older host shows in its place.
 */
export type PanelCell = string | PanelTextCell | PanelInputCell

/** A table cell holding one field of its row (`PanelCell`). */
export interface PanelInputCell {
  readonly kind: "input"
  readonly field: PanelCellField
  readonly text: string
  readonly sub?: string
  readonly tone?: PanelTone
  /** More short lines under `sub`, each on its own line, muted, describing the field as `sub` does. */
  readonly subLines?: ReadonlyArray<string>
}

/** The fields an input cell holds. */
export type PanelCellField = Extract<PanelField, { readonly kind: (typeof PANEL_CELL_FIELD_KINDS)[number] }>

/** What opening a table row sends: `{ action: "open", view, state: { ...state, ...open.state } }`; `style` how it is drawn. */
export interface PanelRowOpen {
  readonly view: string
  readonly label: string
  readonly state?: Readonly<Record<string, unknown>>
  readonly style?: "link" | "secondary" | "primary"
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
  readonly style?: "primary" | "secondary" | "dashed" | "link"
  readonly status?: { readonly text: string; readonly tone?: PanelTone }
  /** An outlined button's border and words in this tone ("ok" green, "loss" red, "muted" grey); another style ignores it. */
  readonly tone?: PanelTone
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

/** One card of a `detail-cards` block: a title, a toned status beside it, a list of label and value, and a blue frame where `selected`. */
export interface PanelDetailCard {
  readonly title: string
  readonly status?: PanelChip
  readonly selected?: boolean
  readonly items: ReadonlyArray<{ readonly label: string; readonly value: string; readonly tone?: PanelTone; readonly strong?: boolean }>
}

/** A field set inside a `sentence` line: a select, number, text or file field named by its `label` for a screen reader, or a checkbox beside its label. */
export interface PanelSentenceField {
  readonly field: PanelLineField
  readonly end?: boolean
}

/** The fields a `sentence` line holds. */
export type PanelLineField = Extract<PanelField, { readonly kind: (typeof PANEL_LINE_FIELD_KINDS)[number] }>

/**
 * One part of a `sentence` line: words (bold, toned, or of a label's fixed `width`), a field, a button, a chip
 * or a link. `end`: it and the parts after it sit at the line's end.
 */
export type PanelLinePart =
  | string
  | { readonly text: string; readonly strong?: boolean; readonly tone?: PanelTone; readonly width?: "label"; readonly end?: boolean }
  | PanelSentenceField
  | { readonly button: PanelButton; readonly end?: boolean }
  | { readonly chip: PanelChip; readonly end?: boolean }
  | { readonly link: PanelLink; readonly end?: boolean }

/** Parts kept together: when the line breaks they move to the next line as one. A group holds no group. */
export interface PanelLineGroup {
  readonly group: ReadonlyArray<PanelLinePart>
  readonly end?: boolean
}

/** One part of a `sentence` line, or a group of parts kept together. */
export type PanelSentencePart = PanelLinePart | PanelLineGroup

/** One link of a `jumps` block: `to` is the `id` of a block of the same view. */
export interface PanelJump {
  readonly to: string
  readonly label: string
}

/** A block; `id` (unique among the blocks beside it) keeps its place when an answer adds, drops or moves blocks around it. */
export type PanelBlock = { readonly id?: string } & (
  | { readonly kind: "section"; readonly title?: string; readonly text?: string; readonly blocks: ReadonlyArray<PanelBlock> }
  /**
   * `frame`: "grey" a grey ground with no border, "card" a white bordered card (a `selected` or toned box keeps its look);
   * "stripe" a toned box (an alert) with a thick stripe of its tone along its start side.
   */
  | { readonly kind: "box"; readonly tone?: PanelTone; readonly selected?: boolean; readonly frame?: "grey" | "card" | "stripe"; readonly blocks: ReadonlyArray<PanelBlock> }
  | { readonly kind: "text"; readonly text: string; readonly tone?: PanelTone; readonly strong?: boolean; readonly link?: PanelLink }
  | { readonly kind: "cards"; readonly cards: ReadonlyArray<PanelCard> }
  | {
      readonly kind: "table"
      readonly caption?: string
      /** The caption is read by a screen reader and not shown. */
      readonly captionHidden?: boolean
      readonly columns: ReadonlyArray<string>
      /** Each column's least width by its place ("sm", "md", "lg"; null: its own); a wider table scrolls sideways. */
      readonly columnWidths?: ReadonlyArray<"sm" | "md" | "lg" | null>
      /** A long table: shown in a frame that scrolls by itself, its header row kept in sight. */
      readonly sticky?: boolean
      /** "none": no frame of its own, its header strip and rows straight on the card around it. */
      readonly frame?: "none"
      readonly rows: ReadonlyArray<PanelTableRow>
    }
  | { readonly kind: "fields"; readonly fields: ReadonlyArray<PanelField> }
  | { readonly kind: "buttons"; readonly buttons: ReadonlyArray<PanelButton> }
  /** Cards side by side, one under another on a narrow screen; `compact`: small cards, a status as toned words. */
  | { readonly kind: "detail-cards"; readonly cards: ReadonlyArray<PanelDetailCard>; readonly compact?: boolean }
  /**
   * One line of words, fields, buttons, chips and links; framed ("border", "grey") or not; `spread`: the first
   * part at its start, the rest at its end; `flow` "text": its parts flow as running text.
   */
  | { readonly kind: "sentence"; readonly parts: ReadonlyArray<PanelSentencePart>; readonly frame?: "border" | "grey"; readonly spread?: boolean; readonly flow?: "text" }
  /** Links that bring a block of the view (by its `id`) into sight and move the focus to it. */
  | { readonly kind: "jumps"; readonly label?: string; readonly links: ReadonlyArray<PanelJump> }
  /** A large heading inside the screen, at the level of the blocks beside it. */
  | { readonly kind: "heading"; readonly text: string }
  /** Groups of blocks side by side, one under another on a narrow screen. */
  | { readonly kind: "columns"; readonly columns: ReadonlyArray<ReadonlyArray<PanelBlock>> }
)

/** An option of a select or a choice field: its value and the words it shows. */
export interface PanelChoiceOption {
  readonly value: string
  readonly label: string
}

/** An option of a radio group: it may carry a note under it and a chip beside its label. */
export interface PanelOption extends PanelChoiceOption {
  readonly note?: string
  /** A chip beside a radio option's label. */
  readonly chip?: PanelChip
}

/** `labelHidden` (select, number, text, choice and radio): the label is read by a screen reader and not shown. */
export type PanelField =
  | {
      readonly kind: "select"
      readonly name: string
      readonly label: string
      readonly value: string
      readonly options: ReadonlyArray<PanelChoiceOption>
      readonly labelHidden?: boolean
      /** The field's width, so fields line up. */
      readonly width?: "sm" | "md" | "lg"
    }
  | {
      readonly kind: "number"
      readonly name: string
      readonly label: string
      readonly value: number | null
      readonly min?: number
      readonly step?: number
      readonly suffix?: string
      readonly placeholder?: string
      readonly labelHidden?: boolean
      /** The box's width. */
      readonly width?: "sm" | "md" | "lg"
    }
  | {
      readonly kind: "text"
      readonly name: string
      readonly label: string
      readonly value: string
      readonly placeholder?: string
      readonly labelHidden?: boolean
      /** The field takes most of its line. */
      readonly wide?: boolean
      /** The field's width (`wide` wins). */
      readonly width?: "sm" | "md" | "lg"
    }
  /** Buttons side by side, the chosen one pressed (bold and filled); pressing another sends a change. */
  | { readonly kind: "choice"; readonly name: string; readonly label: string; readonly value: string; readonly options: ReadonlyArray<PanelChoiceOption>; readonly labelHidden?: boolean }
  /** `boxed`: inside a bordered box, its label bold and its note under it. */
  | { readonly kind: "checkbox"; readonly name: string; readonly label: string; readonly value: boolean; readonly note?: string; readonly boxed?: boolean }
  | { readonly kind: "radio"; readonly name: string; readonly label: string; readonly value: string; readonly options: ReadonlyArray<PanelOption>; readonly labelHidden?: boolean }
  | {
      /** A file read as text into the state under `name`, sent with the next POST; larger than `maxBytes` or not of an `accept` type, it is not read. */
      readonly kind: "file"
      readonly name: string
      readonly label: string
      readonly accept?: string
      readonly maxBytes: number
      readonly note?: string
      /** The state key the picked file's name goes under, sent beside its text (null while none is picked); never a field's name. A key of the view's state of that name is replaced. */
      readonly nameField?: string
    }

export type PanelFileField = Extract<PanelField, { kind: "file" }>

/** The kinds this host renders; any other kind is skipped. */
export const PANEL_BLOCK_KINDS = ["section", "box", "text", "cards", "table", "fields", "buttons", "detail-cards", "sentence", "jumps", "heading", "columns"] as const satisfies ReadonlyArray<
  PanelBlock["kind"]
>
export const PANEL_FIELD_KINDS = ["select", "number", "text", "checkbox", "radio", "file", "choice"] as const satisfies ReadonlyArray<PanelField["kind"]>
/** The cell kinds this host renders beside text; a cell of any other kind shows its `text`. */
export const PANEL_CELL_KINDS = ["input"] as const satisfies ReadonlyArray<PanelInputCell["kind"]>
/** The field kinds an input cell may hold; a cell holding any other shows its `text`. */
export const PANEL_CELL_FIELD_KINDS = ["select", "number", "text"] as const satisfies ReadonlyArray<PanelField["kind"]>
/** The field kinds a `sentence` line may hold; a part holding any other shows nothing. */
export const PANEL_LINE_FIELD_KINDS = ["select", "number", "text", "checkbox", "file"] as const satisfies ReadonlyArray<PanelField["kind"]>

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
