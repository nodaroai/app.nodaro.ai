import { lastWeeks, ofLastWeek, placed, says, sentences, spans, thisWeeks, type ByLanguage, type Language, type Span } from "./parts.js"

/** Whose week a number is: last week's stands by "last week", after what says that it is one, and never without the same of this week. Pure. */

export const SAYS_LAST_WEEK: ByLanguage<RegExp> = {
  en: /\b(?:last week|(?:the )?week before(?! last)|(?:the )?previous week)\b/gi,
  he: /(?<![א-ת])[והבכלמש]{0,3}שבוע (?:שעבר|הקודם|קודם|שלפניו)(?![א-ת])/g,
}
export const SAYS_THIS_WEEK: ByLanguage<RegExp> = { en: /\bthis week\b/gi, he: /(?<![א-ת])ו?השבוע(?![א-ת])(?! (?:שעבר|הקודם|שלפניו))/g }

/** What may stand right before last week's number: it says that this is the number, never by how much it differs. */
const LEADS: ByLanguage<RegExp> = {
  en: /(?:^|[,:(–—-]|\b(?:from|than|against|versus|with|compared to|same as|many as|after|was|were|had|and|while|when|week|week's|week’s))\s*$/i,
  he: /(?:^|[,:(–—]|(?<![א-ת])ו?(?:לעומת|מול|אחרי|לאחר|היו|היה|הייתה|שעבר|הקודם|קודם|כמו|נרשמו|שילמו|עזבו|נכשלו|חזרו|יצרו|פתחו|הגיעו|עשו)|(?<![א-ת])(?:ו?(?:בהשוואה ל|מ)|ו)־)\s*$/,
}

const gap = (a: Span, b: Span): number => Math.max(0, b.from - a.to, a.from - b.to)
const nearest = (to: Span, among: readonly Span[]): number => Math.min(...among.map((s) => gap(to, s)))

/** The number next to "last week" is last week's, each of last week's has its own such words, and is never without the same of this week. */
export function weekProblem(text: string, lang: Language): string | null {
  const numbers = placed(text)
  const last = numbers.filter((n) => ofLastWeek(n.name))
  const now = numbers.filter((n) => !ofLastWeek(n.name))
  const saysLast = spans(text, SAYS_LAST_WEEK[lang])
  const saysThis = spans(text, SAYS_THIS_WEEK[lang])
  if (last.length > 0 && saysLast.length === 0) return "it gives last week's number and does not say so"
  if (last.some((n) => saysThis.length > 0 && nearest(n, saysThis) < nearest(n, saysLast))) return "it gives last week's number as this week's"
  if (saysLast.some((s) => now.length > 0 && nearest(s, now) < nearest(s, last))) return "it gives this week's number as last week's"
  if (last.some((n) => !now.some((x) => x.name === thisWeeks(n.name)))) return "it gives last week's number without this week's"
  const others = (n: Span) => numbers.filter((x) => x !== n)
  if (last.some((n) => !saysLast.some((s) => gap(s, n) < nearest(s, others(n))))) return "it gives last week's number away from its words"
  return null
}

/** Last week's number is told after its own of this week, and not after another that has one too. */
export function ownWeekProblem(text: string, has: Readonly<Record<string, number>>): string | null {
  const numbers = placed(text)
  const wrong = numbers.filter((n) => ofLastWeek(n.name)).find((n) => {
    const before = numbers.filter((x) => x.to <= n.from && !ofLastWeek(x.name) && Object.hasOwn(has, lastWeeks(x.name)))
    return before.some((x) => x.name === thisWeeks(n.name)) && before.at(-1)?.name !== thisWeeks(n.name)
  })
  return wrong ? `{${wrong.name}} is told after another week's number` : null
}

/** Last week is spoken of by its number alone, and that is said as one: not as how much more or fewer there were. */
export function lastWeekProblem(text: string, lang: Language): string | null {
  for (const sentence of sentences(text)) {
    const last = placed(sentence).filter((n) => ofLastWeek(n.name))
    if (last.length === 0 && says(sentence, SAYS_LAST_WEEK[lang])) return "it speaks of last week without its number"
    if (last.some((n) => !LEADS[lang].test(sentence.slice(0, n.from)))) return "it gives last week's number as something else"
  }
  return null
}
