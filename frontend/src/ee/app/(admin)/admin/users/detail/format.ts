import type { Words } from "@/ee/components/admin/numbers/language"
import type { ActionKind, ConsentView, Milestones, ProfitPeriod, VisitPeriod } from "./types"

/** The dashboard's tabs, in order; "all" first. */
export const TABS = [
  { id: "all", label: "All" },
  { id: "credits", label: "Credits & plan" },
  { id: "payments", label: "Payments" },
  { id: "storage", label: "Storage" },
  { id: "transactions", label: "Transactions" },
  { id: "access", label: "Access & risk" },
] as const
export type TabId = (typeof TABS)[number]["id"]

/** Tabs that show money; hidden where there are no credits. */
export const MONEY_TABS: ReadonlySet<TabId> = new Set<TabId>(["payments"])

export function tabOfHash(hash: string): TabId {
  const id = hash.replace(/^#/, "")
  return TABS.some((t) => t.id === id) ? (id as TabId) : "all"
}

export type HealthBand = "good" | "needs attention" | "at risk"

/** The band of the customer numbers' own risk of leaving (Cloud). */
const BAND_OF_RISK = { high: "at risk", medium: "needs attention", low: "good" } as const

/** An account's band: of its risk where the customer numbers know it, else of its score. */
export function bandOf(health: { readonly score: number; readonly risk?: "low" | "medium" | "high" | null }): HealthBand {
  return health.risk ? BAND_OF_RISK[health.risk] : healthBand(health.score)
}

/** 70 and up is good, 40-69 needs attention, under 40 is at risk. */
export function healthBand(score: number): HealthBand {
  if (score >= 70) return "good"
  if (score >= 40) return "needs attention"
  return "at risk"
}

const CONSENT_LABELS: Readonly<Record<string, string>> = {
  granted: "allowed",
  declined: "declined",
  withdrawn: "withdrawn",
  stopped: "stopped",
  pending: "not asked",
  "never-asked": "not asked",
}

export const consentLabel = (status: string): string => CONSENT_LABELS[status] ?? status

/** When the current answer was given. */
export function consentAnsweredAt(c: ConsentView): string | null {
  switch (c.status) {
    case "granted":
      return c.grantedAt
    case "declined":
      return c.declinedAt
    case "withdrawn":
      return c.withdrawnAt
    case "stopped":
      return c.stoppedAt
    default:
      return null
  }
}

/** Message actions open the composer on a template; the others go to a tab or a page. */
export type NextStep =
  | { readonly type: "message"; readonly templateId: string }
  | { readonly type: "tab"; readonly tab: TabId }
  | { readonly type: "jobs" }
  | { readonly type: "none" }

export function nextStepOf(kind: ActionKind): NextStep {
  switch (kind) {
    case "review-failures":
      return { type: "jobs" }
    case "offer-credits":
      return { type: "tab", tab: "credits" }
    case "fix-payment":
      return { type: "tab", tab: "payments" }
    case "help-first-result":
    case "win-back":
    case "nudge-usage":
    case "offer-upgrade":
    case "check-in":
    case "save-cancel":
    case "show-aha":
      return { type: "message", templateId: "general_followup" }
    default:
      return { type: "none" }
  }
}

export interface MilestoneRow {
  readonly key: string
  readonly label: Words
  readonly reached: boolean
  readonly at: string | null
  readonly note?: Words
}

/** The milestones in display order, with their names. */
export function milestoneRows(m: Milestones): readonly MilestoneRow[] {
  return [
    { key: "madeSomething", label: { en: "Made something that worked", he: "יצירה ראשונה שהצליחה" }, ...m.madeSomething },
    { key: "firstVideo", label: { en: "First video", he: "סרטון ראשון" }, ...m.firstVideo },
    { key: "sharedResult", label: { en: "Shared a result", he: "שיתוף של תוצאה" }, ...m.sharedResult },
    { key: "cameBack", label: { en: "Came back another day", he: "חזרה ביום אחר" }, ...m.cameBack },
    ...(m.usedFreeCredits ? [{ key: "usedFreeCredits", label: { en: "Used up the free credits", he: "ניצול כל הקרדיטים החינמיים" }, ...m.usedFreeCredits }] : []),
    {
      key: "savedWorkflow",
      label: { en: "Saved a workflow", he: "שמירת תהליך" },
      reached: m.savedWorkflow.reached,
      at: m.savedWorkflow.at,
      note: m.savedWorkflow.fromTemplate ? { en: "Started from a template", he: "התחלה מתבנית" } : undefined,
    },
    { key: "tenResultsInAWeek", label: { en: "Ten results in a week", he: "עשר תוצאות בשבוע" }, ...m.tenResultsInAWeek },
    { key: "invitedTeammate", label: { en: "Invited a teammate", he: "הזמנה של חבר צוות" }, ...m.invitedTeammate },
  ]
}

export const VISIT_PERIOD_LABELS: Readonly<Record<VisitPeriod, string>> = {
  "2": "2 days",
  "3": "3 days",
  "7": "7 days",
  "30": "30 days",
  all: "All",
}

export const PROFIT_PERIOD_LABELS: Readonly<Record<ProfitPeriod, Words>> = {
  "this-month": { en: "This month", he: "החודש" },
  "last-month": { en: "Last month", he: "החודש שעבר" },
  all: { en: "All time", he: "כל הזמן" },
}

/** "45s", "12m", "1h 20m". */
export function seconds(total: number): string {
  const s = Math.max(0, Math.round(total))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `${h}h ${rest}m` : `${h}h`
}

/** "3 images · 1 video", or "nothing". */
export function madeLine(made: Readonly<Record<string, number>>): string {
  const names: Readonly<Record<string, [string, string]>> = {
    image: ["image", "images"],
    video: ["video", "videos"],
    audio: ["audio", "audio"],
    other: ["other", "other"],
  }
  const parts = Object.entries(made)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${(names[k] ?? [k, k])[n === 1 ? 0 : 1]}`)
  return parts.length > 0 ? parts.join(" · ") : "nothing"
}

export const madeTotal = (made: Readonly<Record<string, number>>): number => Object.values(made).reduce((a, b) => a + b, 0)

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })

export const shortDate = (iso: string | null | undefined): string => (iso ? dateFmt.format(new Date(iso)) : "—")
export const shortDateTime = (iso: string | null | undefined): string => (iso ? dateTimeFmt.format(new Date(iso)) : "—")

/** Initials of a name, else of the address. */
export function initials(name: string | null, email: string): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase()
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  return email.slice(0, 2).toUpperCase()
}

/** "Mar" from "2026-03". */
export function monthLabel(month: string): string {
  const d = new Date(`${month}-01T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? month : d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })
}
