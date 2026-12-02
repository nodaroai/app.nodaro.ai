import type { Lang, Words } from "@/ee/components/admin/numbers/language"
import type { GuardOutcome, GuardProduct, GuardStep, OutcomeFilter, PolicyVocabulary, PurchaseOutcome } from "@/ee/lib/payment-checks-types"
import { detailWords, questionWords } from "./vocabulary"

/**
 * What the Payment checks page says, in English and in Hebrew. Pure. The words
 * of the rules themselves (their questions, why a lock was placed, the chart)
 * are not here: they come with the list, in the policy's vocabulary.
 */

export const TITLE: Words = { en: "Payment checks", he: "בדיקת רכישות" }

export const LEDE: Words = {
  en: "Every purchase is shown with the path it took through the lock rules. Pick a purchase to see the chart and the answer to each question.",
  he: "כל רכישה מוצגת עם המסלול שהיא עברה בכללי הנעילה. בחירת רכישה מציגה את התרשים ואת התשובה לכל שאלה.",
}

export const NOT_READY: Words = {
  en: "Payment checks are not available on this database yet. They start after the next release.",
  he: "בדיקות הרכישה עוד לא זמינות כאן. הן יתחילו אחרי העדכון הבא.",
}

export const TRUNCATED: Words = {
  en: "This period holds more checks than fit here: the newest are shown. Narrow the period to see the rest.",
  he: "בתקופה הזו יש יותר בדיקות ממה שמוצג כאן: מוצגות החדשות ביותר. אפשר לצמצם את התקופה כדי לראות את השאר.",
}

/** In place of the chart, when the server has no policy to draw. */
export const NO_POLICY: Words = {
  en: "No purchase policy is loaded on this server, so the rules cannot be drawn.",
  he: "לא נטען בשרת הזה כלל רכישה, ולכן אי אפשר לשרטט את הכללים.",
}

export const FILTERS = {
  aria: { en: "Filter and search", he: "סינון וחיפוש" },
  search: { en: "Search", he: "חיפוש" },
  searchPlaceholder: { en: "Email or amount, e.g. 12", he: "אימייל או סכום, למשל 12" },
  period: { en: "Period", he: "תקופה" },
  from: { en: "From", he: "מתאריך" },
  to: { en: "To", he: "עד תאריך" },
  dayHint: { en: "For a single day, pick the same date in both fields.", he: "ליום אחד בוחרים אותו תאריך בשני השדות." },
  outcome: { en: "Outcome", he: "תוצאה" },
} as const satisfies Readonly<Record<string, Words>>

export type PeriodPreset = "day" | "week" | "all"

export const PRESET_WORDS: Readonly<Record<PeriodPreset, Words>> = {
  day: { en: "Today", he: "היום" },
  week: { en: "7 days", he: "7 ימים" },
  all: { en: "All", he: "הכול" },
}

/** The outcome pills: how many purchases ended each way. */
export const OUTCOME_FILTER_WORDS: Readonly<Record<OutcomeFilter, Words>> = {
  all: { en: "All", he: "הכול" },
  paid: { en: "Paid", he: "עברו" },
  locked: { en: "Locked", he: "ננעלו" },
  refused: { en: "Refused", he: "נדחו" },
  declined: { en: "Declined", he: "לא עברו" },
}

/** One purchase's status chip. */
export const OUTCOME_WORDS: Readonly<Record<PurchaseOutcome, Words>> = {
  paid: { en: "Paid", he: "עבר" },
  locked: { en: "Locked", he: "ננעל" },
  refused: { en: "Refused", he: "נדחה" },
  declined: { en: "Declined", he: "לא עבר" },
}

/** A purchase that went through only on a later attempt says on which. */
export const paidOnAttempt = (n: number): Words => ({ en: `Paid on attempt ${n}`, he: `עבר בניסיון ${n}` })

export const LIST = {
  title: { en: "Purchases", he: "רכישות" },
  none: { en: "No purchases match these filters. Widen the period or clear the search.", he: "אין רכישות שמתאימות לסינון. אפשר להרחיב את התקופה או לנקות את החיפוש." },
} as const satisfies Readonly<Record<string, Words>>

export const purchaseCount = (n: number): Words =>
  n === 1 ? { en: "1 purchase", he: "רכישה אחת" } : { en: `${n.toLocaleString("en-US")} purchases`, he: `${n.toLocaleString("en-US")} רכישות` }

export const PRODUCT_WORDS: Readonly<Record<GuardProduct, Words>> = {
  plan: { en: "Plan", he: "מנוי" },
  upgrade: { en: "Plan change", he: "שינוי מנוי" },
  credits: { en: "Credits", he: "קרדיטים" },
}

export const DETAIL = {
  aria: { en: "Purchase details", he: "פרטי הרכישה" },
  attempts: { en: "Payment attempts", he: "ניסיונות תשלום" },
  noAttempts: { en: "The payment page never opened, so there are no payment attempts.", he: "דף התשלום לא נפתח, ולכן אין ניסיונות תשלום." },
  how: { en: "How this attempt fared against the rules", he: "איך הניסיון עמד בכללים" },
  openInStripe: { en: "Open in Stripe", he: "פתיחה ב-Stripe" },
  release: { en: "Release the lock", he: "שחרור הנעילה" },
  releasing: { en: "Releasing…", he: "משחרר…" },
  releaseLinked: { en: "Release the linked account's lock", he: "שחרור הנעילה של החשבון המקושר" },
  askReleaseLinked: {
    en: "This lock is on another account, linked to this one. Release it? That account can buy again too, and this one may still be held by another lock.",
    he: "הנעילה היא על חשבון אחר, שמקושר לחשבון הזה. לשחרר אותה? גם החשבון ההוא יוכל לקנות שוב, וייתכן שהחשבון הזה עדיין מוחזק בנעילה אחרת.",
  },
  block: { en: "Block the account", he: "חסימת החשבון" },
  blocking: { en: "Blocking…", he: "חוסם…" },
  askBlock: {
    en: "Block this account? It is signed out and cannot sign in again until it is unblocked.",
    he: "לחסום את החשבון? הוא ינותק ולא יוכל להיכנס שוב עד שהחסימה תוסר.",
  },
  noEmail: { en: "Account with no email", he: "חשבון בלי אימייל" },
  lockedAccount: { en: "The lock is on a linked account", he: "הנעילה היא על חשבון מקושר" },
  frozen: { en: "Credits bought in this run of attempts are frozen.", he: "קרדיטים שנרכשו ברצף הניסיונות הזה מוקפאים." },
} as const satisfies Readonly<Record<string, Words>>

/** The state of the lock a purchase led to, or ran into: each is followed by its moment. */
export const LOCK = {
  until: { en: "Locked until:", he: "נעול עד:" },
  released: { en: "Lock released:", he: "הנעילה שוחררה:" },
  ended: { en: "Lock ended:", he: "הנעילה הסתיימה:" },
  reason: { en: "Why it locked:", he: "סיבת הנעילה:" },
} as const satisfies Readonly<Record<string, Words>>

/** What a press on a button came to. */
export const SAID = {
  released: { en: "The lock was released.", he: "הנעילה שוחררה." },
  releaseFailed: { en: "The lock could not be released.", he: "שחרור הנעילה נכשל." },
  lockNotOpen: { en: "This lock is not open any more.", he: "הנעילה הזו כבר לא פעילה." },
  blocked: { en: "The account was blocked.", he: "החשבון נחסם." },
  blockedWithWarning: { en: "The account was blocked, but its sign-in could not be closed. Press again to retry.", he: "החשבון נחסם, אבל הכניסה אליו לא נסגרה. לחיצה נוספת תנסה שוב." },
  blockFailed: { en: "The account could not be blocked.", he: "חסימת החשבון נכשלה." },
} as const satisfies Readonly<Record<string, Words>>

/** The reason recorded on an account blocked from this page. Stored, so it stays English. */
export const BLOCK_REASON = "Purchase lock: suspected card testing"

const ANSWERS = {
  yes: { en: "Yes", he: "כן" },
  no: { en: "No", he: "לא" },
} as const satisfies Readonly<Record<string, Words>>

/** The details the server writes itself: they are answered yes or no, and say their piece in the verdict. */
const HOST_DETAILS: ReadonlySet<string> = new Set(["never_locked", "page_was_open", "not_judged"])

/** "Yes" or "No"; or, for a step whose detail the vocabulary has words for, those words. */
export function answerWords(step: GuardStep, vocabulary: PolicyVocabulary | null): Words {
  const said = step.detail && !HOST_DETAILS.has(step.detail) ? detailWords(step.detail, vocabulary) : null
  return said ?? (step.answer ? ANSWERS.yes : ANSWERS.no)
}

export const VERDICT_WORDS: Readonly<Record<GuardOutcome, Words>> = {
  refused: { en: "Purchase refused. The payment page never opened.", he: "הרכישה נדחתה. דף התשלום לא נפתח." },
  locked: { en: "The account was locked.", he: "החשבון ננעל." },
  paid: { en: "The purchase completed normally.", he: "הרכישה הושלמה כרגיל." },
  retry: { en: "No lock. The customer may try again.", he: "אין נעילה. מותר לנסות שוב." },
}

/** The verdicts of the two paths that do not end where their last "yes" usually leads. */
const SPECIAL_VERDICTS = {
  neverLockedPaid: {
    en: "This account is never locked (an admin or a protected account), so no lock was placed. The purchase completed.",
    he: "החשבון הזה לא ננעל אף פעם (אדמין או חשבון מוגן), ולכן לא הוצבה נעילה. הרכישה הושלמה.",
  },
  neverLockedFailed: {
    en: "This account is never locked (an admin or a protected account), so no lock was placed. The payment did not go through.",
    he: "החשבון הזה לא ננעל אף פעם (אדמין או חשבון מוגן), ולכן לא הוצבה נעילה. התשלום לא עבר.",
  },
  openPagePaid: {
    en: "The account was already locked: this attempt was made on a payment page opened before the lock. The payment went through, and the account's credits are frozen while the lock holds.",
    he: "החשבון כבר היה נעול: הניסיון נעשה בדף תשלום שנפתח לפני הנעילה. התשלום עבר, והקרדיטים של החשבון מוקפאים כל עוד הנעילה בתוקף.",
  },
  openPageFailed: {
    en: "The account was already locked: this attempt was made on a payment page opened before the lock. The payment did not go through.",
    he: "החשבון כבר היה נעול: הניסיון נעשה בדף תשלום שנפתח לפני הנעילה. התשלום לא עבר.",
  },
  notJudgedPaid: {
    en: "The rules could not check this attempt, so no lock was placed. The purchase completed.",
    he: "הכללים לא הצליחו לבדוק את הניסיון הזה, ולכן לא הוצבה נעילה. הרכישה הושלמה.",
  },
  notJudgedFailed: {
    en: "The rules could not check this attempt, so no lock was placed. The payment did not go through.",
    he: "הכללים לא הצליחו לבדוק את הניסיון הזה, ולכן לא הוצבה נעילה. התשלום לא עבר.",
  },
} as const satisfies Readonly<Record<string, Words>>

/** What came of these steps, in a sentence: the outcome's own verdict, or the special path's. */
export function verdictWords(steps: readonly GuardStep[], outcome: GuardOutcome): Words {
  const paid = outcome === "paid"
  if (steps.some((step) => step.detail === "never_locked")) return paid ? SPECIAL_VERDICTS.neverLockedPaid : SPECIAL_VERDICTS.neverLockedFailed
  if (steps.some((step) => step.detail === "page_was_open")) return paid ? SPECIAL_VERDICTS.openPagePaid : SPECIAL_VERDICTS.openPageFailed
  if (steps.some((step) => step.detail === "not_judged")) return paid ? SPECIAL_VERDICTS.notJudgedPaid : SPECIAL_VERDICTS.notJudgedFailed
  return VERDICT_WORDS[outcome]
}

const CHART_NAME: Words = { en: "Flowchart of the purchase-lock rules.", he: "תרשים של כללי נעילת הרכישה." }

const CHART_QUESTIONS: Words = { en: "Its questions:", he: "השאלות שבו:" }

const CHART_PATH: Words = { en: "The path taken:", he: "המסלול שנעשה:" }

/** The chart in words: the path these steps took and where it ended, or the policy's questions when there is no path. */
export function chartWords(steps: readonly GuardStep[], outcome: GuardOutcome, lang: Lang, vocabulary: PolicyVocabulary | null): string {
  if (steps.length === 0) {
    const questions = Object.values(vocabulary?.questions ?? {}).map((words) => words[lang])
    return questions.length === 0 ? CHART_NAME[lang] : [CHART_NAME[lang], CHART_QUESTIONS[lang], ...questions].join(" ")
  }
  const walked = steps.map((step) => `${questionWords(step.question, vocabulary)[lang]} ${answerWords(step, vocabulary)[lang]}.`)
  return [CHART_NAME[lang], CHART_PATH[lang], ...walked, verdictWords(steps, outcome)[lang]].join(" ")
}
