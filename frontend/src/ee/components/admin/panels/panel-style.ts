// tailwind-merge itself, not the app's `cn` (whose module loads the toaster): this module is read where no page is drawn too.
import { twMerge } from "tailwind-merge"
import type { PanelButton, PanelLang, PanelRowOpen, PanelTone } from "@/ee/lib/admin-panels-types"

/**
 * The look plugin admin panels share: a light grey page, white bordered
 * sections, plain tables, and tones that colour text a panel has already put
 * into words (a "loss" cell says loss; the colour never carries the meaning
 * alone). Every target is at least 44px tall.
 */
const TONES: ReadonlySet<string> = new Set<PanelTone>(["ok", "loss", "warn", "muted", "info"])

/** A tone the host knows, or undefined (an unknown tone shows untoned). */
export function toneOf(value: unknown): PanelTone | undefined {
  return typeof value === "string" && TONES.has(value) ? (value as PanelTone) : undefined
}

/** A toned text's colour. */
export const TONE_TEXT: Readonly<Record<PanelTone, string>> = {
  ok: "text-[#1C5E2F] dark:text-emerald-400",
  loss: "text-[#B42318] dark:text-red-400",
  warn: "text-[#8A4B00] dark:text-amber-400",
  info: "text-[#1A44A3] dark:text-blue-300",
  muted: "text-[#4E5563] dark:text-zinc-400",
}

/** A toned card or box: its background and border. */
export const TONE_SURFACE: Readonly<Record<PanelTone, string>> = {
  ok: "border border-[#B7DFC2] bg-[#EDF7EF] dark:border-emerald-800 dark:bg-emerald-950/40",
  loss: "border-2 border-[#B42318] bg-[#FDECEC] dark:border-red-500 dark:bg-red-950/40",
  warn: "border border-[#F0CF9C] bg-[#FFF1DB] dark:border-amber-800 dark:bg-amber-950/40",
  info: "border border-[#BCCBEF] bg-[#E8EEFB] dark:border-blue-800 dark:bg-blue-950/40",
  muted: "border border-[#E3E6EB] bg-[#F7F8FA] dark:border-zinc-800 dark:bg-zinc-900",
}

/** A toned table row: a tint behind its cells. */
export const TONE_ROW: Readonly<Record<PanelTone, string>> = {
  ok: "bg-[#EDF7EF] dark:bg-emerald-950/30",
  loss: "bg-[#FDECEC] dark:bg-red-950/30",
  warn: "bg-[#FFF8EC] dark:bg-amber-950/30",
  info: "bg-[#FAFBFF] dark:bg-blue-950/30",
  muted: "bg-[#F7F8FA] dark:bg-zinc-900",
}

/** A toned chip (a status beside a title): its background and text. */
export const TONE_CHIP: Readonly<Record<PanelTone, string>> = {
  ok: "bg-[#E6F4EA] text-[#1C5E2F] dark:bg-emerald-950/50 dark:text-emerald-300",
  loss: "bg-[#FDECEC] text-[#B42318] dark:bg-red-950/50 dark:text-red-300",
  warn: "bg-[#FFF1DB] text-[#7A4300] dark:bg-amber-950/50 dark:text-amber-300",
  info: "bg-[#E8EEFB] text-[#1A44A3] dark:bg-blue-950/50 dark:text-blue-300",
  muted: "bg-[#EEF0F3] text-[#2B303A] dark:bg-zinc-800 dark:text-zinc-200",
}

/** A chip's shape (its colours are `TONE_CHIP`'s). */
/** A chip: never broken across lines, wherever it is drawn (a narrow cell, a line's end). */
export const CHIP = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] leading-normal"

export type PanelWidth = "sm" | "md" | "lg"
const WIDTHS: ReadonlySet<string> = new Set(["sm", "md", "lg"])
/** A width a panel names (`width`, a column's), else undefined. */
export const widthOf = (value: unknown): PanelWidth | undefined => (typeof value === "string" && WIDTHS.has(value) ? (value as PanelWidth) : undefined)
/** A text field's width (`width`), at most its line. */
export const FIELD_WIDTH: Readonly<Record<PanelWidth, string>> = { sm: "w-32 max-w-full", md: "w-56 max-w-full", lg: "w-80 max-w-full" }
/** A select's least width (`width`), as the designs draw it: a longer option widens it, at most its line. */
export const SELECT_WIDTH: Readonly<Record<PanelWidth, string>> = { sm: "min-w-36 max-w-full", md: "min-w-[200px] max-w-full", lg: "min-w-[260px] max-w-full" }
/** A number box's width (`width`): an amount wider than a count. */
export const NUMBER_WIDTH: Readonly<Record<PanelWidth, string>> = { sm: "w-36 max-w-full", md: "w-[200px] max-w-full", lg: "w-[260px] max-w-full" }
/** A number or text box inside a line of words, or one that takes its line: as tall as the designs draw it. */
export const TALL_INPUT = "min-h-[58px]"
/** A table column's least width (`columnWidths`). */
export const COLUMN_MIN_WIDTH: Readonly<Record<PanelWidth, string>> = { sm: "min-w-32", md: "min-w-48", lg: "min-w-64" }
/** Words of a line that are a label (`width: "label"`): one fixed width, so the fields after them line up line under line. */
export const LINE_LABEL_WIDTH = "w-40 shrink-0"

/** A button's look by its style; "link" reads as an underlined link (still a button). */
export const BUTTON_STYLE: Readonly<Record<NonNullable<PanelButton["style"]>, string>> = {
  primary: "border border-transparent bg-[#1F4FB8] px-6 font-medium text-white hover:bg-[#163C8C] dark:bg-blue-600 dark:hover:bg-blue-500",
  secondary: "border border-[#1F4FB8] bg-white px-4 text-[#1F4FB8] hover:bg-[#F5F8FF] dark:border-blue-400 dark:bg-transparent dark:text-blue-300",
  dashed: "border border-dashed border-[#8A909C] bg-white px-4 text-[#16181D] hover:bg-[#F7F8FA] dark:bg-transparent dark:text-zinc-100",
  link: "border border-transparent bg-transparent px-2 text-[#1F4FB8] underline underline-offset-4 hover:text-[#163C8C] dark:text-blue-300",
}

/** An outlined button's border and words by its `tone` (`info` is the outlined button's own blue). */
const BUTTON_TONE: Readonly<Record<PanelTone, string>> = {
  ok: "border-[#8CC5A0] text-[#1C5E2F] hover:bg-[#F4FAF6] dark:border-emerald-700 dark:text-emerald-300",
  loss: "border-[#E7A39C] text-[#B42318] hover:bg-[#FFF7F6] dark:border-red-700 dark:text-red-300",
  warn: "border-[#F0CF9C] text-[#8A4B00] hover:bg-[#FFF8EC] dark:border-amber-700 dark:text-amber-300",
  muted: "border-[#C9CED6] text-[#16181D] hover:bg-[#F7F8FA] dark:border-zinc-700 dark:text-zinc-100",
  info: "",
}

/** The tone an outlined (secondary) button is drawn in, or undefined: another style, or a tone the host does not know. */
export function buttonToneOf(button: Pick<PanelButton, "style" | "tone">): PanelTone | undefined {
  return buttonStyleOf(button.style) === "secondary" ? toneOf(button.tone) : undefined
}

/** A button's look: its style, and an outlined button's tone. */
export function buttonLookOf(button: Pick<PanelButton, "style" | "tone">): string {
  const tone = buttonToneOf(button)
  return twMerge(BUTTON_STYLE[buttonStyleOf(button.style)], tone && BUTTON_TONE[tone])
}

/** A chosen checkbox and radio in the panels' blue (the frame of a chosen card), not the site's accent. */
export const CHECK_ACCENT =
  "data-[state=checked]:border-[#1F4FB8] data-[state=checked]:bg-[#1F4FB8] data-[state=checked]:text-white dark:data-[state=checked]:border-blue-500 dark:data-[state=checked]:bg-blue-600"
export const RADIO_ACCENT = "data-[state=checked]:border-[#1F4FB8] [&_svg]:fill-[#1F4FB8] [&_svg]:text-[#1F4FB8] dark:data-[state=checked]:border-blue-400 dark:[&_svg]:fill-blue-400 dark:[&_svg]:text-blue-400"

/** A toned box framed as an alert (`frame: "stripe"`): its tone's ground, a thin border, and a thick stripe of its tone along its start side. */
export const TONE_STRIPE: Readonly<Record<PanelTone, string>> = {
  ok: "border border-s-4 border-[#B7DFC2] border-s-[#1C5E2F] bg-[#EDF7EF] dark:border-emerald-800 dark:border-s-emerald-500 dark:bg-emerald-950/40",
  loss: "border border-s-4 border-[#F3B8B3] border-s-[#B42318] bg-[#FDECEC] dark:border-red-900 dark:border-s-red-500 dark:bg-red-950/40",
  warn: "border border-s-4 border-[#F2D7A6] border-s-[#B26A00] bg-[#FFF8EC] dark:border-amber-900 dark:border-s-amber-500 dark:bg-amber-950/40",
  info: "border border-s-4 border-[#BCCBEF] border-s-[#1F4FB8] bg-[#E8EEFB] dark:border-blue-900 dark:border-s-blue-400 dark:bg-blue-950/40",
  muted: "border border-s-4 border-[#E3E6EB] border-s-[#8A909C] bg-[#F7F8FA] dark:border-zinc-800 dark:border-s-zinc-500 dark:bg-zinc-900",
}

/** A button style the host knows, else "secondary" (as an older host draws one it does not know). */
export function buttonStyleOf(style: unknown): NonNullable<PanelButton["style"]> {
  return typeof style === "string" && Object.hasOwn(BUTTON_STYLE, style) ? (style as NonNullable<PanelButton["style"]>) : "secondary"
}

/** How a row's open is drawn by its `style`: an underlined link, an outlined button or a filled one. */
const OPEN_STYLE: Readonly<Record<NonNullable<PanelRowOpen["style"]>, string>> = {
  // A plain link at the cell's edge, as the designs draw it; its target stays 44px tall, reaching into the
  // cell's padding (`-my-2.5`) rather than making the row taller.
  link: twMerge(BUTTON_STYLE.link, "-my-2.5 px-0 text-sm font-normal"),
  secondary: twMerge(BUTTON_STYLE.secondary, "rounded-lg"),
  primary: twMerge(BUTTON_STYLE.primary, "rounded-lg px-4"),
}

/** A row open's look by a style the host knows (its own key, never one an object inherits), else null: blue words as before. */
export function openStyleOf(style: unknown): string | null {
  return typeof style === "string" && Object.hasOwn(OPEN_STYLE, style) ? OPEN_STYLE[style as keyof typeof OPEN_STYLE] : null
}

export const MUTED_TEXT = "text-[#4E5563] dark:text-zinc-400"
export const SECTION_SURFACE = "rounded-xl border border-[#DDE1E7] bg-white dark:border-zinc-800 dark:bg-zinc-900"
export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F4FB8] focus-visible:ring-offset-2 dark:focus-visible:ring-blue-400 dark:focus-visible:ring-offset-zinc-950"
export const CONTROL =
  "min-h-11 rounded-lg border border-[#C9CED6] bg-white px-3 text-[15px] text-[#16181D] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
/** A field's label, and a number field's suffix. */
export const LABEL_TEXT = "text-[15px] text-[#16181D] dark:text-zinc-100"

/** The few words the host itself shows around a panel, in the panel's language. */
export interface PanelChrome {
  readonly language: string
  readonly loading: string
  readonly updating: string
  readonly retry: string
  readonly loadFailed: string
  readonly notFound: string
  readonly rowAction: string
  /** After an external link's label, for a screen reader. */
  readonly newTab: string
  /** The name of a row of links to parts of the page, where the panel gives it none. */
  readonly jumpTo: string
  /** Read after a cell or a card the panel marks `selected`, which the eye sees by its frame. */
  readonly selected: string
  readonly fileChosen: (fileName: string, size: string) => string
  readonly fileTooBig: (max: string) => string
  readonly fileWrongType: (accept: string) => string
  readonly fileUnreadable: string
  readonly fileNotUtf8: string
  readonly bytes: (n: number) => string
  /** A request the panel did not answer in time (the panel has stopped waiting for it). */
  readonly timedOut: (seconds: number) => string
  /** A change the panel did not answer in time: it may or may not have been saved. */
  readonly changeTimedOut: (seconds: number) => string
}

const count = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 1 })
const KIB = 1024
const MIB = 1024 * 1024

export const PANEL_CHROME: Readonly<Record<PanelLang, PanelChrome>> = {
  en: {
    language: "Language",
    loading: "Loading…",
    updating: "Updating…",
    retry: "Try again",
    loadFailed: "This panel could not be loaded.",
    notFound: "There is no such panel on this server.",
    rowAction: "Action",
    newTab: "(opens in a new tab)",
    jumpTo: "Jump to",
    selected: "(selected)",
    fileChosen: (fileName, size) => `Picked: ${fileName} (${size}). It is sent with the next button you press.`,
    fileTooBig: (max) => `This file is larger than ${max}, so it was not read.`,
    fileWrongType: (accept) => `This field takes only ${accept}, so this file was not read.`,
    fileUnreadable: "This file could not be read.",
    fileNotUtf8: "This file is not in UTF-8, so it was not read. Save it as UTF-8 (in Excel: \"CSV UTF-8\") and pick it again.",
    bytes: (n) => (n < KIB ? `${count(n)} bytes` : n < MIB ? `${count(n / KIB)} KB` : `${count(n / MIB)} MB`),
    timedOut: (s) => `The panel did not answer within ${s} seconds. What it shows may be out of date.`,
    changeTimedOut: (s) => `The panel did not answer within ${s} seconds, so this change is not known to be saved. Check the value, and enter it again if needed.`,
  },
  he: {
    language: "שפה",
    loading: "טוען…",
    updating: "מעדכן…",
    retry: "ניסיון נוסף",
    loadFailed: "לא ניתן לטעון את הלוח.",
    notFound: "אין לוח כזה בשרת הזה.",
    rowAction: "פעולה",
    newTab: "(נפתח בלשונית חדשה)",
    jumpTo: "קפיצה אל",
    selected: "(נבחר)",
    fileChosen: (fileName, size) => `נבחר: ${fileName} (${size}). הוא יישלח עם הכפתור הבא שנלחץ.`,
    fileTooBig: (max) => `הקובץ גדול מ-${max}, ולכן הוא לא נקרא.`,
    fileWrongType: (accept) => `השדה הזה מקבל רק ${accept}, ולכן הקובץ לא נקרא.`,
    fileUnreadable: "לא ניתן היה לקרוא את הקובץ.",
    fileNotUtf8: "הקובץ לא בקידוד UTF-8, ולכן הוא לא נקרא. צריך לשמור אותו בקידוד UTF-8 (באקסל: \"CSV UTF-8\") ולבחור אותו שוב.",
    bytes: (n) => (n < KIB ? `${count(n)} בתים` : n < MIB ? `${count(n / KIB)} KB` : `${count(n / MIB)} MB`),
    timedOut: (s) => `הלוח לא ענה תוך ${s} שניות. ייתכן שמה שמוצג בו אינו מעודכן.`,
    changeTimedOut: (s) => `הלוח לא ענה תוך ${s} שניות, ולכן לא ידוע שהשינוי נשמר. כדאי לבדוק את הערך ולהזין אותו שוב אם צריך.`,
  },
}
