import type { Words } from "./health.js"

/** The next thing to do about a customer, and who does it. The order is which one comes first when several fit. */

export const ACTION_ORDER = [
  "fix-payment",
  "save-cancel",
  "review-failures",
  "help-first-result",
  "offer-credits",
  "show-aha",
  "win-back",
  "nudge-usage",
  "offer-upgrade",
  "check-in",
] as const

export type ActionKind = (typeof ACTION_ORDER)[number] | "none"

export interface NextAction {
  readonly kind: ActionKind
  readonly label: Words
}

interface ActionSpec {
  readonly label: Words
  /**
   * The message is a tip or an offer, so it can be part of the experiment that
   * asks whether such messages help. What is owed to a customer (a payment
   * that failed, runs that failed, a plan they are leaving) is never withheld
   * from half of them.
   */
  readonly experiment: boolean
}

export const ACTIONS: Readonly<Record<ActionKind, ActionSpec>> = {
  "fix-payment": { label: { en: "Help them fix the payment", he: "לעזור לתקן את התשלום" }, experiment: false },
  "save-cancel": { label: { en: "Ask why they are leaving", he: "לשאול למה המנוי מסתיים" }, experiment: false },
  "review-failures": { label: { en: "Look into the failed runs", he: "לבדוק את ההרצות שנכשלו" }, experiment: false },
  "help-first-result": { label: { en: "Help them get a first result", he: "לעזור להגיע לתוצאה ראשונה" }, experiment: true },
  "offer-credits": { label: { en: "Offer credits or a plan", he: "להציע קרדיטים או מנוי" }, experiment: true },
  "show-aha": { label: { en: "Show them the next step", he: "להראות את הצעד הבא" }, experiment: true },
  "win-back": { label: { en: "Send a win-back message", he: "לשלוח הודעת חזרה" }, experiment: true },
  "nudge-usage": { label: { en: "Show what the plan can make before it renews", he: "להראות מה אפשר ליצור במנוי לפני החידוש" }, experiment: true },
  "offer-upgrade": { label: { en: "Suggest a bigger plan", he: "להציע מנוי גדול יותר" }, experiment: true },
  "check-in": { label: { en: "Check in with them", he: "לשאול איך הולך" }, experiment: true },
  none: { label: { en: "No action needed", he: "אין צורך בפעולה" }, experiment: false },
}

export const isExperimental = (kind: ActionKind): boolean => ACTIONS[kind].experiment
