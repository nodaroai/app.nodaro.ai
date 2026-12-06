import type { PanelLang, PanelTone } from "@/ee/lib/admin-panels-types"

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
