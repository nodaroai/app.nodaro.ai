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

/** The few words the host itself shows around a panel, in the panel's language. */
export interface PanelChrome {
  readonly language: string
  readonly loading: string
  readonly updating: string
  readonly retry: string
  readonly loadFailed: string
  readonly notFound: string
  readonly rowAction: string
}

export const PANEL_CHROME: Readonly<Record<PanelLang, PanelChrome>> = {
  en: {
    language: "Language",
    loading: "Loading…",
    updating: "Updating…",
    retry: "Try again",
    loadFailed: "This panel could not be loaded.",
    notFound: "There is no such panel on this server.",
    rowAction: "Action",
  },
  he: {
    language: "שפה",
    loading: "טוען…",
    updating: "מעדכן…",
    retry: "ניסיון נוסף",
    loadFailed: "לא ניתן לטעון את הלוח.",
    notFound: "אין לוח כזה בשרת הזה.",
    rowAction: "פעולה",
  },
}
