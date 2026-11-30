import { NO_NUMBER, PERCENTAGE } from "./amounts.js"
import { isTask } from "./claims.js"
import { phrasesOf, type MeaningRules } from "./means.js"
import { AT_LEAST, SAME } from "./moves.js"
import { sentences, spans, without, type ByLanguage, type Language } from "./parts.js"
import { ANY_TASK, ANYWHERE, OF_KIND, OF_TASK, type Ways } from "./phrases.js"
import { unitsOf, type Unit } from "./units.js"
import { wordsOf, type Word } from "./vocabulary.js"
import { SAYS_LAST_WEEK } from "./weeks.js"

/**
 * What a text says beyond its numbers: nothing. Once what may be said of each number is taken out of the words that are
 * said of it, and what may be said of parts, sources, weeks, percentages and comparisons, only a few plain words are left
 * (vocabulary.ts). So a claim is always one of a number that counts it, and never denied, turned round, said of another
 * or by another. Pure.
 */

/** What everyone else did is told only by its number. */
const OTHERS: ByLanguage<RegExp> = {
  en: /(?<=\{\w*others\w*\}(?:%| percent)? )(?:of|among|for|with) (?:(?:everyone|everybody) else|(?:all )?(?:the )?(?:others|rest)|other (?:people|sources))\b/gi,
  he: /(?<=\{\w*others\w*\}(?:%| אחוז) )(?:אצל |בקרב |של )?[בלמ]?כל (?:השאר|היתר|האחרים)(?![א-ת])/gi,
}
/** What stands between numbers, and before a name; each is looked at by a rule of its own. */
const BETWEEN: ByLanguage<readonly RegExp[]> = {
  en: [
    /(?<=\{\w+\}(?:%| percent)?(?: [a-z]+){0,2} )(?:out of|of|among) (?:(?:the|these|those|our) ){0,2}(?=\{)/gi,
    /(?<=\{\w+\}(?:%| percent)?(?: [a-z]+){0,2} )(?:of|among) (?:them|these|those)\b/gi,
    /\b(?:from|of|through) (?:the )?(?=\uE000)/gi,
    /\b(?:up from|down from|against|compared (?:with|to)|versus|(?:more|fewer|less) than|from|than|as|it was|there (?:were|was)|was|were|had|after) (?=\{\w+LastWeek\})/gi,
    /(?<=\{\w*[mM]adePercent\}(?:%| percent) )(?:of|among) (?:the |our )?(?=(?:people|customers|users)\b)/gi,
    /\b(?:against|compared (?:with|to)|versus) (?=\{\w*[oO]thersMadePercent\})/gi,
    /\bonly (?=\{)/gi,
    /(?<=\b(?:rose|risen|grew|grown|increased|fell|fallen|dropped|decreased|up|down) )to (?=\{(?!\w*LastWeek\}))/gi,
    /(?<=\{\w+LastWeek\} last week )to (?=\{)/gi,
    /\bthis week(?:['’]s)?\b/gi,
  ],
  he: [
    /(?<=\{\w+\}(?:%| אחוז)?(?: [א-ת]+)? )(?:מתוך|מבין)(?= ה?־?\{)/g,
    /(?<=\{\w+\}(?:%| אחוז)?(?: [א-ת]+)? )(?:מהם|מהן|מתוכם|מתוכן)(?![א-ת])/g,
    /(?<![א-ת])[ושה]{0,2}(?:של|דרך) (?=\uE000)/g,
    /(?<![א-ת])ו?(?:לעומת|מול|אחרי|לאחר|כמו|בהשוואה ל|היו|היה|הייתה)(?=\s*[במל]?־?\{\w+LastWeek\})/g,
    /(?<![א-ת])ו?(?:לעומת|מול|בהשוואה ל)(?=\s*־?\{\w*[oO]thersMadePercent\})/g,
    /(?<![א-ת])ו?רק (?=[בלמ]?־?\{)/g,
    /(?<![א-ת])[וש]?השבוע(?! (?:שעבר|הקודם))(?![א-ת])/g,
  ],
}
/** And in a task whom it is for. */
const FOR: ByLanguage<readonly RegExp[]> = { en: [/\bfor (?=(?:the )?\{)/gi], he: [/(?<![א-ת])(?:אצל|עבור)(?= ה?־?\{)/g] }

const takenAll = (text: string, all: readonly RegExp[]): string => all.reduce((left, what) => without(left, what), text)
const taken = (text: string, all: readonly Ways[], lang: Language): string => takenAll(text, all.flatMap((w) => w[lang]))

/** What was looked at by other rules, and what only counts: first what holds the words of the next. */
const looked = (sentence: string, lang: Language): string =>
  takenAll(sentence, [
    OTHERS[lang], ...[NO_NUMBER, AT_LEAST, SAME].map((what) => what[lang]), ...BETWEEN[lang], ...(isTask(sentence, lang) ? FOR[lang] : []), ...[PERCENTAGE, SAYS_LAST_WEEK].map((what) => what[lang]),
  ])

const ofPeople = ({ finding }: MeaningRules): readonly Ways[] => (finding ? [...OF_KIND[finding.kind].says, ...(OF_KIND[finding.kind].may ?? [])] : [])

const ofUnit = ({ numbers }: Unit, rules: MeaningRules): readonly Ways[] =>
  numbers.flatMap(({ name }) => {
    const { says, may = [] } = phrasesOf(name, rules)
    return [...says, ...may]
  })

/** In a task, what people did is told after one of these alone: "Help people fail" is none of it. */
const TELLS: ByLanguage<RegExp> = { en: /\b(?:who|whose|that|which|what|why|how|when|where)\b/i, he: /^/ }

/** Where a sentence may begin to tell what people did. */
function tellsFrom(sentence: string, lang: Language): number {
  if (!isTask(sentence, lang)) return 0
  const at = sentence.search(TELLS[lang])
  return at < 0 ? sentence.length : at
}

const takenBetween = (text: string, from: number, to: number, all: readonly Ways[], lang: Language): string => `${text.slice(0, from)}${taken(text.slice(from, to), all, lang)}${text.slice(to)}`

const ofTask = ({ finding }: MeaningRules): readonly Ways[] => {
  const task = finding ? OF_TASK[finding.kind] : {}
  return [ANY_TASK, ...(task.says ? [task.says] : []), ...(task.may ?? [])]
}

/** A sentence less all that may be said in it, and the rest where it was. */
function restOf(sentence: string, rules: MeaningRules): string {
  const { lang } = rules
  const from = tellsFrom(sentence, lang)
  const start = looked(sentence, lang)
  const told = [...unitsOf(sentence, lang).map((unit) => ({ ...unit, ways: ofUnit(unit, rules) })), ...(/\{/.test(sentence) ? [] : [{ from: 0, to: sentence.length, ways: ofPeople(rules) }])]
    .reduce((left, unit) => takenBetween(left, Math.max(from, unit.from), Math.max(from, unit.to), unit.ways, lang), start)
  return taken(told, [...(isTask(sentence, lang) ? ofTask(rules) : []), ANYWHERE], lang)
}

/** In a task, what people are or did is told as anywhere else, up to "and ask them". */
const CLAUSE: ByLanguage<RegExp> = {
  en: /\b(?:who|that|which|whose|what|why|how|when|where)\b(?:(?! and [a-z]+ them\b)[^,;:])*/gi,
  he: /(?<![א-ת])ו?(?:ש(?:לא|ה[א-ת]+|[א-ת]+ו)|למה|מדוע|מה|איך|מתי|איפה)(?![א-ת])(?:(?! ול[א-ת]+)[^,;:])*/g,
}
const ASKS: ByLanguage<RegExp> = { en: /^(?:who|whom|whose|which|what|why|how|when|where)$/i, he: /^ו?(?:מי|מה|למה|מדוע|איך|מתי|איפה)$/ }
/** Right after these a verb is what to do, and everywhere in what is to be helped or let. */
const TO_DO = /(?:^|\b(?:to|and|or|then)|,)\s*$/i
const HELPS = /^(?:help|let)\b/i

function isPlain({ word, use, at }: Word, sentence: string, lang: Language): boolean {
  if (use === null || use === "anywhere") return use === "anywhere"
  if (!isTask(sentence, lang)) return false
  if (spans(sentence, CLAUSE[lang]).some((s) => s.from <= at && at < s.to)) return ASKS[lang].test(word)
  return use === "task" || TO_DO.test(sentence.slice(0, at)) || HELPS.test(sentence.trim())
}

/** The first word of a text that none of its numbers may say; null when there is none. */
export function wordBeyond(text: string, rules: MeaningRules): string | null {
  for (const sentence of sentences(text)) {
    const word = wordsOf(restOf(sentence, rules), rules.lang).find((w) => !isPlain(w, sentence, rules.lang))
    if (word) return word.word
  }
  return null
}
