import type { Finding } from "../findings.js"
import { isTask } from "./claims.js"
import { isOfSomethingElse, namesOthers } from "./nouns.js"
import { isPercent, ofLastWeek, ownName, PLACEHOLDER, sentences, thisWeeks, type ByLanguage, type Language, type Numbers, type Placed } from "./parts.js"
import { FOR_LONG, OF_A_SOURCE, OF_GROUP, OF_KIND, OF_NOBODY, OF_NOTHING, OF_NUMBER, OF_TASK, SIGNED_UP, type Phrases, type Ways } from "./phrases.js"
import { inARowProblem, isMain, isTop, partsIn } from "./relations.js"
import { joinProblem, unitsOf, type Unit } from "./units.js"
import { wordsOf } from "./vocabulary.js"
import { SAYS_LAST_WEEK, SAYS_THIS_WEEK } from "./weeks.js"

/**
 * What a number counts is said of it, among the words that are said of it: minutes are minutes, who did not come back
 * did not, who paid for the first time is not everyone who paid, and the people of a finding did what it is about. Pure.
 */

/** The word right after a number, past what may stand between them. */
const NEXT_WORD: ByLanguage<RegExp> = {
  en: /^(?:[\s-]+(?:paying|new|failed|active|such|other|or|more|fewer|less|longer|first))*[\s-]+([a-z][a-z-]*)/i,
  he: /^(?:\s+(?:או|יותר|פחות))*\s+([א-ת]+)/,
}

/** What stands right after some. */
const AFTER: Readonly<Record<string, ByLanguage<RegExp>>> = {
  minutes: { en: /^[\s-]+minutes?\b/i, he: /^\s+דקות(?![א-ת])/ },
  othersMadePercent: {
    en: /^\s?(?:%|percent|per cent) (?:of|among|for|with) (?:(?:everyone|everybody) else|(?:all )?(?:the )?(?:others|rest)|other (?:people|sources))\b/i,
    he: /^\s?(?:%|אחוז) (?:אצל |בקרב |של )?[בלמ]?כל (?:השאר|היתר|האחרים)(?![א-ת])/,
  },
}

/** People are only counted, beside where they were told of: "There were nine this week". */
const COUNTS_THEM: ByLanguage<RegExp> = { en: /\b(?:there (?:were|are)|such)\b/i, he: /כאלה|כאלו/ }
const COUNTING: ByLanguage<RegExp> = { en: /\b(?:there|were|are|such)\b/gi, he: /(?<![א-ת])ו?(?:היו|היה|הייתה|כאלה|כאלו)(?![א-ת])/g }

export interface MeaningRules {
  readonly lang: Language
  readonly numbers: Numbers
  /** The finding its people are of; null for a text about none. */
  readonly finding: Pick<Finding, "kind" | "patterns"> | null
}

const isOfASource = (name: string, { numbers, finding }: MeaningRules): boolean =>
  ownName(name) === "signedUp" && finding?.kind === "source-stuck" && !(isMain(numbers) && thisWeeks(name) === "signedUp")

/** What may be said of a number. Of one that is not known, nothing. */
export function phrasesOf(name: string, rules: MeaningRules): Phrases {
  const { finding } = rules
  const own = ownName(name)
  if (isOfASource(name, rules)) return OF_A_SOURCE
  if (Object.hasOwn(OF_NUMBER, own)) return OF_NUMBER[own] ?? OF_NOTHING
  if (own === "people") return finding ? OF_KIND[finding.kind] : OF_NOBODY
  const pattern = finding?.patterns[Number(/^group(\d+)$/.exec(own)?.[1] ?? 0) - 1]?.key
  return pattern === undefined ? OF_NOTHING : OF_GROUP[pattern]
}

/** What may be said of each number of a text, as a model is given it. */
export function sayingsOf(numbers: Numbers, finding: MeaningRules["finding"], lang: Language): Readonly<Record<string, readonly string[]>> {
  const names = Object.keys(numbers).filter((name) => !ofLastWeek(name))
  return Object.fromEntries(names.map((name) => [name, phrasesOf(name, { finding, lang, numbers }).like[lang]]))
}

const plain = (text: string): string => text.replace(PLACEHOLDER, " ")

const saysOne = (words: string, all: Ways, lang: Language): boolean => all[lang].some((way) => words.search(way) >= 0)

const saysAll = (words: string, phrases: Phrases, lang: Language): boolean => phrases.says.every((ways) => saysOne(words, ways, lang))

/** Whether a number is said to be what it is by the words that are said of it. */
function isSaid(name: string, words: string, sentence: string, text: string, rules: MeaningRules): boolean {
  const { lang, finding } = rules
  const phrases = phrasesOf(name, rules)
  if (saysAll(words, phrases, lang)) return true
  if (ownName(name) !== "people" || !finding) return false
  // Beside a finding's title; in the main texts only where the text tells of them elsewhere.
  const isKnown = !isTop(name) || sentences(text).some((s) => s !== sentence && saysAll(plain(s), phrases, lang))
  if (isKnown && COUNTS_THEM[lang].test(words) && wordsOf(words.replace(COUNTING[lang], " ").replace(SAYS_LAST_WEEK[lang], " ").replace(SAYS_THIS_WEEK[lang], " "), lang).every((w) => w.use !== null)) return true
  const task = OF_TASK[finding.kind].says
  return isTask(sentence, lang) && task !== undefined && saysOne(words, task, lang)
}

/** Of the people of a finding some are told of apart: after them, or as of them. */
const IS_OF_THEM = /^(?:notBack|group\d+)$/
const OF_THEM: ByLanguage<RegExp> = { en: /\b(?:of|among) (?:them|these|those)\b/i, he: /מהם|מהן|מתוכם|מתוכן/ }

function isToldApart({ name }: Placed, words: string, text: string, unit: Unit, lang: Language): boolean {
  if (!IS_OF_THEM.test(ownName(name)) || OF_THEM[lang].test(words) || unit.numbers.some((n) => ownName(n.name) === "people")) return true
  return text.slice(0, Math.max(0, text.indexOf(`{${name}}`))).includes(isTop(name) ? "{topPeople}" : "{people}")
}

/** A long visit is told by how long it was. */
const saysHowLong = (own: string, words: string, unit: Unit, { finding, lang }: MeaningRules): boolean =>
  own !== "people" || finding?.kind !== "long-visits" || unit.numbers.some((n) => ownName(n.name) === "minutes") || saysOne(words, FOR_LONG, lang) || COUNTS_THEM[lang].test(words)

/** A share of those who signed up, away from how many they were, says of whom it is one. */
const saysOfWhom = (own: string, words: string, unit: Unit, lang: Language): boolean =>
  own !== "percent" || unit.numbers.some((n) => ownName(n.name) === "people") || saysOne(words, SIGNED_UP, lang)

/** "…of the {signedUp} people who": what comes next is said of those, and not of the part of them. */
const WHO: ByLanguage<RegExp> = { en: /^(?:\s+[a-z-]+){0,2}\s+(?:who|that|which)\s+(?=[a-z])/i, he: /^(?:\s+[א-ת]+){0,2}?\s+ש(?=[א-ת])/ }

const firstOf = (words: string, { says, may = [] }: Phrases, lang: Language): number =>
  Math.min(...[...says, ...may].flatMap((ways) => ways[lang]).map((way) => words.search(way)).filter((at) => at >= 0))

/** Whether the words after a whole tell of it what is said of a part of it. */
function tellsOfItsPart(whole: Placed, unit: Unit, sentence: string, rules: MeaningRules): boolean {
  const { lang } = rules
  const part = unit.numbers[unit.numbers.indexOf(whole) - 1]
  const after = sentence.slice(whole.to, unit.to)
  const who = WHO[lang].exec(after)
  if (!part || !who || !partsIn(sentence, lang).some((p) => p.from <= part.from && p.to === whole.to)) return false
  const said = plain(after.slice(who[0].length))
  return firstOf(said, phrasesOf(whole.name, rules), lang) > firstOf(said, phrasesOf(part.name, rules), lang)
}

function numberProblem(number: Placed, unit: Unit, sentence: string, text: string, rules: MeaningRules): string | null {
  const { lang } = rules
  const { name, to } = number
  const own = ownName(name)
  const after = sentence.slice(to)
  // Last week's may stand alone, after this week's: "Last week: 17."
  const isAlone = ofLastWeek(name) && !unit.numbers.some((n) => n.name === thisWeeks(name))
  const words = plain(isAlone ? text : sentence.slice(unit.from, unit.to))
  if (!isSaid(name, words, sentence, text, rules) || !saysOfWhom(own, words, unit, lang) || !isToldApart(number, words, text, unit, lang) || !saysHowLong(own, words, unit, rules) || (Object.hasOwn(AFTER, own) && AFTER[own]?.[lang].test(after) === false)) return `{${name}} is not said to be what it is`
  if (tellsOfItsPart(number, unit, sentence, rules)) return `{${name}} is told by what is said of a part of it`
  if (isPercent(name)) return null
  const noun = NEXT_WORD[lang].exec(after)?.[1]
  return (noun !== undefined && isOfSomethingElse(noun, name, lang)) || (number === unit.numbers[0] && namesOthers(words, name, lang)) ? `{${name}} is said to be something else` : null
}

/** Why a number is not said to be what it is. */
export function meaningProblem(text: string, rules: MeaningRules): string | null {
  const problems = sentences(text).flatMap((sentence) => [
    ...unitsOf(sentence, rules.lang).flatMap((unit) => unit.numbers.map((n) => numberProblem(n, unit, sentence, text, rules))),
    joinProblem(sentence, rules.lang),
    inARowProblem(sentence, rules.lang),
  ])
  return problems.find((p) => p !== null) ?? null
}
