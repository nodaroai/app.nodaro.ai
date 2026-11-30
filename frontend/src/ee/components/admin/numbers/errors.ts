import type { Words } from "./language"

/**
 * What went wrong, in both languages. English is the server's own sentence;
 * Hebrew goes by the code it comes with, so a sentence of the server's is never
 * shown on a Hebrew screen.
 */

const HEBREW: Readonly<Record<string, string>> = {
  not_found: "לא נמצא.",
  unauthorized: "צריך להיכנס שוב לחשבון.",
  forbidden: "אין הרשאה לזה.",
  in_app_only: "זה נפתח רק בכניסה לאפליקציה עם חשבון ניהול.",
  own_credential_only: "זה נפתח רק עם מפתח אישי של חשבון ניהול.",
  validation_error: "משהו בפרטים שנשלחו לא תקין.",
  rate_limit_exceeded: "יותר מדי בקשות. אפשר לנסות שוב מאוחר יותר.",
  already_running: "הרצה כבר פועלת.",
  not_here: "אי אפשר להפעיל את זה מכאן: הסביבה הזו חולקת מסד נתונים עם הסביבה האמיתית, ושם זה רץ.",
  not_now: "אי אפשר לעשות את זה במצב הנוכחי של הניסוי.",
  too_many_keys: "יש כבר חמישה מפתחות. צריך לבטל אחד קודם.",
  already_there: "כבר יש סיכום לשבוע הזה. הוא מוחלף רק אם מבקשים.",
  not_ready: "עוד אי אפשר לסכם את השבוע הזה: הנתונים לא נקראו עד סופו. הם נקראים כל לילה.",
  too_late: "השבוע הזה סוכם כשהוא נגמר. מה שרואים עכשיו הוא לא מה שהיה אז, ולכן לא כותבים אותו שוב.",
}

export class ApiError extends Error {
  readonly status: number
  readonly words: Words
  constructor(words: Words, status: number) {
    super(words.en)
    this.name = "ApiError"
    this.status = status
    this.words = words
  }
}

/** Of a refusal: what the server said of it, or what was tried. */
export async function apiError(res: Response, tried: Words): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null
  const code = typeof body?.error?.code === "string" ? body.error.code : ""
  const said = body?.error?.message
  return new ApiError({ en: typeof said === "string" ? said : tried.en, he: Object.hasOwn(HEBREW, code) ? (HEBREW[code] ?? tried.he) : tried.he }, res.status)
}

const SOMETHING: Words = { en: "Something went wrong. Try again.", he: "משהו השתבש. אפשר לנסות שוב." }

/** Of a write whose screen says what went wrong, in the reader's language: the app's own notice of it would be a second one, in English. */
export const saidOnScreen = (): void => undefined

/** What to tell of anything that failed: a request that never came back has no words of the server's. */
export const errorWords = (err: Error): Words => (err instanceof ApiError ? err.words : { en: err.message || SOMETHING.en, he: SOMETHING.he })
