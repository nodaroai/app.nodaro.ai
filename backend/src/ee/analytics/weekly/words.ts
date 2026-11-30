import type { Words } from "../models/health.js"
import type { Finding, FindingKind, Pattern } from "./findings.js"
import { joined, sourceWords } from "./names.js"
import type { WeekNumbers } from "./numbers.js"

/**
 * The week in plain words, in English and in Hebrew, from its numbers alone:
 * what is shown when no model worded it, and what a model is given to word
 * better (write.ts). Pure.
 */

export interface FindingWords {
  readonly key: string
  /** What to do, as a task. */
  readonly title: string
  /** Why, in numbers. */
  readonly why: string
}

export interface WeekWords {
  readonly mainTitle: string
  readonly mainText: string
  readonly findings: readonly FindingWords[]
}

export interface BothWords {
  readonly en: WeekWords
  readonly he: WeekWords
}

const n = (value: number): string => value.toLocaleString("en-US")
const enPeople = (count: number): string => (count === 1 ? "1 person" : `${n(count)} people`)

interface FindingText {
  /** In the middle of a sentence: "22 people kept failing". */
  readonly headline: Words
  readonly title: Words
  readonly why: Words
}

const num = (f: Finding, name: string): number => f.numbers[name] ?? 0
const lastWeekEn = (f: Finding): string => (f.before === null ? "" : ` Last week: ${n(f.before)}.`)
const lastWeekHe = (f: Finding): string => (f.before === null ? "" : ` בשבוע שעבר: ${n(f.before)}.`)

function notBack(f: Finding): Words {
  // Not known, of a week visits were not kept all through or of somebody who is not counted.
  if (f.numbers.notBack === undefined) return { en: "", he: "" }
  const gone = num(f, "notBack")
  if (gone === 0) return { en: ", and all of them came back", he: ", וכולם חזרו" }
  return { en: `, and ${n(gone)} of them did not come back`, he: gone === 1 ? ", ואדם אחד מהם לא חזר" : `, ו־${n(gone)} מהם לא חזרו` }
}

const TEXT: Readonly<Record<FindingKind, (f: Finding) => FindingText>> = {
  "payment-failed": (f) => {
    const one = f.people === 1
    return {
      headline: { en: one ? "a payment did not go through" : `${n(f.people)} payments did not go through`, he: one ? "תשלום אחד לא עבר" : `${n(f.people)} תשלומים לא עברו` },
      title: { en: one ? "Help the customer whose payment failed" : `Help the ${n(f.people)} customers whose payment failed`, he: one ? "לעזור לתקן תשלום אחד שנכשל" : `לעזור לתקן ${n(f.people)} תשלומים שנכשלו` },
      why: {
        en: one ? "A payment did not go through. The plan ends if it is not fixed." : `${n(f.people)} payments did not go through. The plans end if they are not fixed.`,
        he: one ? "תשלום אחד לא עבר. אם לא מתקנים, המנוי נגמר." : `${n(f.people)} תשלומים לא עברו. אם לא מתקנים, המנויים נגמרים.`,
      },
    }
  },
  "paying-at-risk": (f) => {
    const one = f.people === 1
    const paying = n(num(f, "paying"))
    return {
      headline: { en: one ? "a paying customer may be leaving" : `${n(f.people)} paying customers may be leaving`, he: one ? "מנוי אחד עלול להיגמר" : `${n(f.people)} מנויים עלולים להיגמר` },
      title: { en: one ? "Talk to a paying customer who may leave" : `Talk to ${n(f.people)} paying customers who may leave`, he: one ? "לשמור על מנוי אחד שעלול להיגמר" : `לשמור על ${n(f.people)} מנויים שעלולים להיגמר` },
      why: {
        en: `This week ${one ? "1" : n(f.people)} of ${paying} paying customers became likely to leave.`,
        he: one ? `השבוע מנוי אחד מתוך ${paying} עבר לסיכון גבוה.` : `השבוע ${n(f.people)} מתוך ${paying} מנויים עברו לסיכון גבוה.`,
      },
    }
  },
  checkout: (f) => ({
    headline: { en: `${enPeople(f.people)} opened the payment page and did not pay`, he: `${n(f.people)} אנשים פתחו את דף התשלום ולא שילמו` },
    title: { en: `Ask ${enPeople(f.people)} why they did not finish paying`, he: `לשאול ${n(f.people)} אנשים למה התשלום לא הושלם` },
    why: { en: `${enPeople(f.people)} opened the payment page this week and did not pay.${lastWeekEn(f)}`, he: `${n(f.people)} אנשים פתחו השבוע את דף התשלום ולא שילמו.${lastWeekHe(f)}` },
  }),
  "failed-in-a-row": (f) => {
    const times = n(num(f, "inARow"))
    const back = notBack(f)
    return {
      headline: { en: `${enPeople(f.people)} kept failing`, he: `${n(f.people)} אנשים נכשלו שוב ושוב` },
      title: { en: "Check what kept failing", he: "לבדוק מה נכשל שוב ושוב" },
      why: { en: `${enPeople(f.people)} failed ${times} times in a row or more${back.en}.${lastWeekEn(f)}`, he: `${n(f.people)} אנשים נכשלו ${times} פעמים ברצף או יותר${back.he}.${lastWeekHe(f)}` },
    }
  },
  "source-stuck": (f) => {
    const source = sourceWords(f.source ?? "")
    const made = n(num(f, "madePercent"))
    const others = n(num(f, "othersMadePercent"))
    const signedUp = n(num(f, "signedUp"))
    return {
      headline: { en: `people from ${source.en} get stuck before they make anything`, he: `מי שמגיעים ${joined("מ", source.he)} נתקעים לפני שנוצר משהו` },
      title: { en: `Fix the first steps for people from ${source.en}`, he: `לתקן את הצעדים הראשונים למי שמגיעים ${joined("מ", source.he)}` },
      why: {
        en: `${n(f.people)} of the ${signedUp} people from ${source.en} made nothing. Only ${made}% made something, against ${others}% of everyone else.`,
        he: `${n(f.people)} מתוך ${signedUp} האנשים שהגיעו ${joined("מ", source.he)} לא יצרו כלום. רק ${made} אחוז יצרו משהו, לעומת ${others} אחוז אצל כל השאר.`,
      },
    }
  },
  "out-of-credits": (f) => ({
    headline: { en: `${enPeople(f.people)} ran out of credits`, he: `ל־${n(f.people)} אנשים נגמרו הקרדיטים` },
    title: { en: `Offer ${enPeople(f.people)} credits or a plan`, he: `להציע קרדיטים או מנוי ל־${n(f.people)} אנשים` },
    why: { en: `${enPeople(f.people)} used their last credits this week and have no paid plan.`, he: `ל־${n(f.people)} אנשים נגמרו השבוע הקרדיטים, ואין להם מנוי בתשלום.` },
  }),
  "long-visits": (f) => {
    const minutes = n(num(f, "minutes"))
    return {
      headline: { en: `${enPeople(f.people)} worked for a long time and made nothing`, he: `${n(f.people)} אנשים עבדו הרבה זמן ולא יצרו כלום` },
      title: { en: `Send a tip to ${enPeople(f.people)} who stayed over ${minutes} minutes and made nothing`, he: `לשלוח טיפ ל־${n(f.people)} אנשים שהיו באתר יותר מ־${minutes} דקות ולא יצרו כלום` },
      why: {
        en: `${f.before === null ? "" : `There were ${n(f.people)} this week, and ${n(f.before)} last week. `}Write only to those the list says agreed to marketing emails.`,
        he: `${f.before === null ? "" : `השבוע היו ${n(f.people)} כאלה, ובשבוע שעבר ${n(f.before)}. `}אפשר לכתוב רק למי שברשימה כתוב שאישרו דיוור.`,
      },
    }
  },
  "nothing-made": (f) => {
    const signedUp = n(num(f, "signedUp"))
    const percent = n(num(f, "percent"))
    return {
      headline: { en: `${n(f.people)} of the ${signedUp} who signed up made nothing`, he: `${n(f.people)} מתוך ${signedUp} שנרשמו לא יצרו כלום` },
      title: { en: "Help new people get a first result", he: "לעזור לחדשים להגיע לתוצאה ראשונה" },
      why: { en: `${n(f.people)} of the ${signedUp} people who signed up this week made nothing (${percent}%).${lastWeekEn(f)}`, he: `${n(f.people)} מתוך ${signedUp} שנרשמו השבוע לא יצרו כלום (${percent} אחוז).${lastWeekHe(f)}` },
    }
  },
  left: (f) => ({
    headline: { en: `${enPeople(f.people)} who used to make things left`, he: `${n(f.people)} אנשים שיצרו דברים בעבר עזבו` },
    title: { en: `Ask ${enPeople(f.people)} why they stopped coming`, he: `לשאול ${n(f.people)} אנשים למה הם הפסיקו לבוא` },
    why: { en: `${enPeople(f.people)} who used to make things did nothing for 30 days.${lastWeekEn(f)}`, he: `${n(f.people)} אנשים שיצרו דברים בעבר לא עשו כלום במשך 30 יום.${lastWeekHe(f)}` },
  }),
}

export const findingText = (f: Finding): FindingText => TEXT[f.kind](f)

export const PATTERN_WORDS: Readonly<Record<Pattern, Words>> = {
  "never-opened-editor": { en: "Never opened the editor", he: "לא פתחו את העורך בכלל" },
  "opened-no-run": { en: "Opened the editor and ran nothing", he: "פתחו את העורך ולא הריצו כלום" },
  "runs-failed": { en: "Ran something, and it failed", he: "הריצו, וההרצה נכשלה" },
  "run-not-ended": { en: "Ran something, and nothing came out of it", he: "הריצו משהו, ולא יצאה ממנו תוצאה" },
  "in-editor": { en: "Most of the time in the editor", he: "רוב הזמן בעורך" },
  elsewhere: { en: "Most of the time on other pages", he: "רוב הזמן בדפים אחרים" },
  "not-back": { en: "Did not come back", he: "לא חזרו" },
  "back-no-run": { en: "Came back, but ran nothing", he: "חזרו, אבל לא הריצו כלום" },
  "tried-again": { en: "Tried again", he: "ניסו שוב" },
}

type Trend = "up" | "down" | "same"

const trendOf = (now: number, before: number): Trend => (now > before ? "up" : now < before ? "down" : "same")

const TREND_WORDS: Readonly<Record<Trend, Words>> = {
  up: { en: "More people signed up", he: "יותר אנשים נרשמו" },
  down: { en: "Fewer people signed up", he: "פחות אנשים נרשמו" },
  same: { en: "As many people signed up as last week", he: "נרשמו אנשים בדיוק כמו בשבוע שעבר" },
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

function mainTitle(trend: Trend, top: FindingText | null): Words {
  const words = TREND_WORDS[trend]
  if (top === null) return { en: `${words.en}. Nothing else stood out.`, he: `${words.he}. שום דבר אחר לא בלט.` }
  if (trend === "up") return { en: `${words.en}, but ${top.headline.en}.`, he: `${words.he}, אבל ${top.headline.he}.` }
  return { en: `${words.en}. ${capital(top.headline.en)}.`, he: `${words.he}. ${top.headline.he}.` }
}

function signupsLine(now: WeekNumbers, before: WeekNumbers): Words {
  return {
    en: `${n(now.signedUp)} signed up this week, against ${n(before.signedUp)} last week.`,
    he: `השבוע נרשמו ${n(now.signedUp)}, לעומת ${n(before.signedUp)} בשבוע שעבר.`,
  }
}

/** The week in our own words. */
export function ownWords(now: WeekNumbers, before: WeekNumbers, findings: readonly Finding[]): BothWords {
  const texts = findings.map((f) => ({ key: f.key, text: findingText(f) }))
  const top = texts[0]?.text ?? null
  const title = mainTitle(trendOf(now.signedUp, before.signedUp), top)
  const signups = signupsLine(now, before)
  const words = (lang: "en" | "he"): WeekWords => ({
    mainTitle: title[lang],
    mainText: top === null ? signups[lang] : `${top.why[lang]} ${signups[lang]}`,
    findings: texts.map(({ key, text }) => ({ key, title: text.title[lang], why: text.why[lang] })),
  })
  return { en: words("en"), he: words("he") }
}
