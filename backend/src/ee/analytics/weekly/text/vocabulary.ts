import type { ByLanguage, Language } from "./parts.js"

/**
 * The words a model's text may use of itself, in each language: whom it speaks of, what joins a sentence, and what to
 * do about it. What people did is not among them: it is said only in the phrases of a number
 * that counts it (phrases.ts). A text with any other word is not used. A list of what may not be said is never whole,
 * since there is always another word for a rise, a share, a reason or a guess; this one is, and a word that is missing
 * here only means that our own sentence is shown. Pure.
 */

/** A word is said anywhere, in a task alone, or as what to do in one. */
export type Use = "anywhere" | "task" | "do"

const ANYWHERE: ByLanguage<string> = {
  en: `
    a an the who that our and but while here
    more fewer less up down rise rises rose risen rising fell fall falls fallen falling grew grow grows grown growing growth drop drops dropped dropping
    increase increases increased increasing decrease decreases decreased decreasing
    people person account accounts user users
  `,
  he: `
    אבל אך שלנו יותר פחות עלה עלתה עלו עלייה ירד ירדה ירדו ירידה גדל גדלה גדלו קטן קטנה קטנו
    אנשים משתמש משתמשת משתמשים משתמשות חשבון חשבונות
  `,
}

const TASK: ByLanguage<string> = {
  en: `
    only then also now this these those such whom whose which what why where when how if whether or yet it its they them their theirs themselves we us you your
    of in on at to from by for with into onto through about against after during than as source sources product app team
    look check fix help offer contact reach find show call answer start end guide review update set catch track focus out
    someone something anything thing things group groups question questions offers message messages calls note notes email emails answers details
    link links list lists step steps tip tips beginning next short simple clear ready free sure first last main
  `,
  he: `
    רק גם עכשיו כעת של את על אל עם או אם כדי לפי אצל בקרב אחרי לאחר בתוך זה זו זאת אלה אלו כאלה כאלו אותם אותן מי מה למה מדוע איך איפה היכן מתי
    שלהם שלהן שלו שלה להם להן בהם בהן אליהם אליהן איתם איתן עליהם עליהן אצלם אצלן אצלנו אותנו לנו עבורם עבורן בשבילם בשבילן מוצר מקור מקורות צוות
    ראשון ראשונה ראשונים ראשונות אחרון אחרונה אחרונים אחרונות עיקרי עיקרית
    אפשר כדאי צריך צעד צעדים שלב שלבים קישור קישורים דואר טיפ טיפים רשימה עזרה דברים משהו קבוצה קבוצות שאלה שאלות הצעה הודעה הודעות שיחה תשובה תשובות פרטים התחלה הסבר תזכורת קשר
    להגיע לבוא לעשות לנסות לעבור לקבל להתחיל להשתמש לאשר לכתוב לתקן לשמור לעזור לבדוק לשאול לדבר לשלוח לפנות להציע להזמין
    להזכיר להסביר להבין לברר לגלות למצוא לראות לטפל לפתור לפשט להראות להוביל ללוות להתקשר לתת לחבר להשיב לענות להוסיף לעדכן להמשיך לחכות לצאת
  `,
}

/** Verbs that are nothing else, and say what somebody does wherever they are not what to do. In Hebrew that is another form. */
const DO: ByLanguage<string> = {
  en: "get let keep come go use try see ask send write tell talk learn give begin invite remind explain understand solve resolve follow wait simplify add make",
  he: "",
}

const list = (words: string): readonly string[] => words.trim().split(/\s+/).filter((w) => w !== "")

/** The words, as they are listed to a model. */
export const WORDS: ByLanguage<Readonly<Record<Use, readonly string[]>>> = {
  en: { anywhere: list(ANYWHERE.en), task: list(TASK.en), do: list(DO.en) },
  he: { anywhere: list(ANYWHERE.he), task: list(TASK.he), do: list(DO.he) },
}
const useOf = (lang: Language): ReadonlyMap<string, Use> => new Map((Object.entries(WORDS[lang]) as [Use, readonly string[]][]).flatMap(([use, words]) => words.map((w) => [w, use] as const)))
const KNOWN: ByLanguage<ReadonlyMap<string, Use>> = { en: useOf("en"), he: useOf("he") }

// ── Words as they are written ────────────────────────────────────────────────
/** What may be joined before a Hebrew word: "and", "that", "when", "in", "to", "from", "the". */
const PREFIXES: readonly string[] = ["", "ו"].flatMap((and) => ["", "ש", "כש"].flatMap((that) => ["", "ב", "ל", "מ"].flatMap((to) => ["", "ה"].map((the) => `${and}${that}${to}${the}`))))

/** Other words than the letters and the word they look like: "because of", "came", "not". */
const NOT_JOINED: ReadonlySet<string> = new Set(["בשל", "באו", "לאו"])

const useOfHebrew = (word: string): Use | null =>
  NOT_JOINED.has(word.replace(/^ו(?=...)/, "")) ? null : PREFIXES.flatMap((prefix) => (word.startsWith(prefix) ? [KNOWN.he.get(word.slice(prefix.length)) ?? null] : [])).find((use) => use !== null) ?? null

function useOfEnglish(word: string): Use | null {
  return KNOWN.en.get(word.toLowerCase()) ?? null
}

/** A name that was given, where it stood in the text. */
export const A_NAME = "\uE000"

/** What joins a name or a number to what is before it, with either. */
const GIVEN: ByLanguage<RegExp> = {
  en: /\uE000(?:['’]s)?|\{[A-Za-z0-9]+\}/g,
  he: /(?:(?<![א-ת])(?:ו?(?:כש|ש)?[בלמ]?ה?)[־-]?)?(?:\uE000|\{[A-Za-z0-9]+\})/g,
}
const WORD: ByLanguage<RegExp> = { en: /[A-Za-z]+(?:['’-][A-Za-z]+)*['’]?/g, he: /[א-ת]+/g }
/** Any other sign: a letter of another script, a slash, a plus, a line's end, a mark that is not seen. */
const STRANGE_SIGN: ByLanguage<RegExp> = { en: /[^A-Za-z .,:;()'"’‘“”–—-]/u, he: /[^א-ת .,:;()'"’‘“”״׳–—־-]/u }
/** What ends a word or a sentence and goes straight on is an address. */
const JOINED_SIGN = /[.,:;][^\s"'”’)]/u

/** A sign as it may be told: one that is not seen, or that a database does not keep, by its number. */
const signName = (sign: string): string => `U+${(sign.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`

/** The first sign of a text that is none of a sentence's, as it may be told. */
export function strangeSign(text: string, lang: Language): string | null {
  const sign = STRANGE_SIGN[lang].exec(text.replace(GIVEN[lang], " "))
  return sign === null ? null : signName(sign[0])
}

/** Whether a text goes straight on after a sign that ends something: "credits.link", ":link:". */
export const hasJoinedSign = (text: string): boolean => JOINED_SIGN.test(text)

export interface Word {
  readonly word: string
  readonly at: number
  /** Where it may be said; null of one that is on neither list. */
  readonly use: Use | null
}

/** The words of a text, less the names and the numbers it was given. */
export function wordsOf(text: string, lang: Language): readonly Word[] {
  const useOfWord = lang === "en" ? useOfEnglish : useOfHebrew
  const own = text.replace(GIVEN[lang], (given) => " ".repeat(given.length))
  return [...own.matchAll(WORD[lang])].map((m) => ({ word: m[0], at: m.index, use: useOfWord(m[0]) }))
}
