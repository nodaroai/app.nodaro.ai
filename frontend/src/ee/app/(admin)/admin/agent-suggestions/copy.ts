import type { PanelLang } from "@/ee/lib/admin-panels-types"
import type { SuggestionStatus, SuggestionType } from "@/ee/hooks/queries/use-agent-suggestions"

/** Admin → Suggestions from agents: its words, in English and in Hebrew. */
export type Words = Readonly<Record<PanelLang, string>>

export const TITLE: Words = { en: "Suggestions from agents", he: "הצעות מסוכנים" }
export const SUBTITLE: Words = {
  en: "What customers' connected agents could not do, or asked us to improve. Nothing here runs by itself.",
  he: "מה שסוכנים של לקוחות לא הצליחו לעשות, או ביקשו שנשפר. שום דבר כאן לא מופעל לבד.",
}
export const ALL: Words = { en: "All", he: "הכול" }
export const STATUS: Readonly<Record<SuggestionStatus, Words>> = {
  new: { en: "New", he: "חדש" },
  reviewed: { en: "In progress", he: "בטיפול" },
  resolved: { en: "Done", he: "טופל" },
  dismissed: { en: "Won't do", he: "לא נעשה" },
}
export const TYPE: Readonly<Record<SuggestionType, Words>> = {
  missing: { en: "Missing ability", he: "יכולת חסרה" },
  problem: { en: "Problem", he: "תקלה" },
  unclear: { en: "Unclear", he: "לא ברור" },
  idea: { en: "Improvement", he: "שיפור" },
}
export const FILTER: Words = { en: "Filter by status", he: "סינון לפי מצב" }
export const STATUS_LABEL: Words = { en: "Status", he: "מצב" }
export const NONE: Words = { en: "No suggestions here.", he: "אין כאן הצעות." }
export const LOADING: Words = { en: "Loading suggestions", he: "טוען הצעות" }
export const FAILED: Words = { en: "The suggestions could not be loaded.", he: "לא הצלחנו לטעון את ההצעות." }
export const NOT_SAVED: Words = { en: "The status was not saved. Try again.", he: "המצב לא נשמר. נסו שוב." }
export const RETRY: Words = { en: "Try again", he: "לנסות שוב" }
export const NO_EMAIL: Words = { en: "Email unknown", he: "המייל לא ידוע" }
export const REPLY: Words = { en: "Reply by email", he: "לענות במייל" }
export const RUN: Words = { en: "Run", he: "ריצה" }
export const ABOUT: Words = { en: "About", he: "לגבי" }
export const RESULT: Words = { en: "Open the result", he: "לפתוח את התוצאה" }
export const UNKNOWN_AGENT: Words = { en: "Unknown agent", he: "סוכן לא ידוע" }

export const sentLine = (lang: PanelLang, times: number, customers: number): string =>
  lang === "he"
    ? `${times === 1 ? "נשלח פעם אחת" : `נשלח ${times} פעמים`}, ${customers === 1 ? "מלקוח אחד" : `מ-${customers} לקוחות`}`
    : `Sent ${times === 1 ? "once" : `${times} times`}, by ${customers === 1 ? "one customer" : `${customers} customers`}`
export const whoSent = (lang: PanelLang, count: number): string => (lang === "he" ? `מי שלח (${count})` : `Who sent it (${count})`)
export const cutLine = (lang: PanelLang, read: number, total: number): string =>
  lang === "he" ? `מוצגות ${read} ההצעות האחרונות מתוך ${total}.` : `Showing the latest ${read} suggestions of ${total}.`
