import type { FindingKind } from "../findings.js"
import type { MeaningRules } from "./means.js"
import { isPercent, ofLastWeek, ownName, placed, sentences, spans, type ByLanguage, type Language, type Span } from "./parts.js"

/** What is a part of what, what is in a row, and of which source. Pure. */

/** What each number is a part of, by the kind of its finding; of the week's own only failed runs are, of the runs. */
const PART_OF: Readonly<Record<string, Readonly<Partial<Record<FindingKind | "week", readonly string[]>>>>> = {
  people: { "source-stuck": ["signedUp"], "nothing-made": ["signedUp"], "paying-at-risk": ["paying"] },
  made: { "source-stuck": ["signedUp"] },
  madePercent: { "source-stuck": ["signedUp"] },
  percent: { "nothing-made": ["signedUp"] },
  notBack: { "failed-in-a-row": ["people"] },
  failedRuns: { week: ["runs"] },
}
export const isTop = (name: string): boolean => /^top[A-Z]/.test(name)

const PART: ByLanguage<RegExp> = {
  en: /\{(\w+)\}(?:%| percent)?(?: [a-z]+){0,2} (?:out of|of|among) (?:(?:the|these|those|our|all) ){0,2}\{(\w+)\}/gi,
  he: /\{(\w+)\}(?:%| אחוז)?(?: [א-ת]+)? (?:מתוך |מבין |מ־)ה?־?\{(\w+)\}/g,
}

/** Where a text says a part and its whole: the two are said as one. */
export const partsIn = (text: string, lang: Language): readonly Span[] => spans(text, PART[lang])

function wholesOf(part: string, finding: MeaningRules["finding"]): readonly string[] {
  const own = ownName(part)
  return /^group\d+$/.test(own) ? ["people"] : [...(PART_OF[own]?.week ?? []), ...(finding ? (PART_OF[own]?.[finding.kind] ?? []) : [])]
}

/** "Nine of the 22" is said only of what is a part of it. */
export function partProblem(text: string, { lang, finding }: MeaningRules): string | null {
  const wrong = [...text.matchAll(PART[lang])].find(([, part = "", whole = ""]) => isTop(part) !== isTop(whole) || !wholesOf(part, finding).includes(ownName(whole)))
  return wrong ? `{${wrong[1] ?? ""}} is not a part of {${wrong[2] ?? ""}}` : null
}

/** "…of them", and "they…": of those who were counted last. */
const OF_THEM: ByLanguage<RegExp> = {
  en: /\{(\w+)\}(?:%| percent)?(?: [a-z]+){0,2} (?:of|among) (?:them|these|those)\b|\b(?:they|them|these|those)\b[^{}.;]*\{(\w+)\}/gi,
  he: /\{(\w+)\}(?:%| אחוז)?(?: [א-ת]+)? (?:מהם|מהן|מתוכם|מתוכן)(?![א-ת])|(?<![א-ת])[ושה]{0,2}(?:הם|הן|אלה|אלו|מהם|מהן|מתוכם|מתוכן)(?![א-ת])[^{}.;]*\{(\w+)\}/g,
}
/** These only say more of who is counted beside them. */
const SAYS_MORE = /^(?:inARow|minutes)$/
const COUNTS_NOBODY = /^(?:inARow|minutes|\w*[pP]ercent)$/

/** "Nine of them" is said only after what it is a part of. */
export function themProblem(text: string, { lang, finding }: MeaningRules): string | null {
  const numbers = placed(text).filter((n) => !COUNTS_NOBODY.test(ownName(n.name)) && !ofLastWeek(n.name))
  const wrong = [...text.matchAll(OF_THEM[lang])].map((m) => ({ part: m[1] ?? m[2] ?? "", at: m.index })).find(({ part, at }) => {
    const before = numbers.filter((n) => n.to <= at).at(-1)
    if (before === undefined || SAYS_MORE.test(ownName(part)) || ofLastWeek(part)) return false
    return isTop(part) !== isTop(before.name) || !wholesOf(part, finding).includes(ownName(before.name))
  })
  return wrong ? `{${wrong.part}} is not a part of them` : null
}

const ONLY: ByLanguage<RegExp> = { en: /\bonly\s+$/i, he: /(?<![א-ת])ו?רק\s+(?:ל?[־-])?$/ }

/** "Only 7", after others were told of, is said of a part of them; a percentage says itself of whom. */
export function onlyProblem(text: string, { lang, finding }: MeaningRules): string | null {
  const numbers = placed(text)
  const wrong = numbers.find(({ name, from }, i) => {
    if (i === 0 || isPercent(name) || !ONLY[lang].test(text.slice(0, from))) return false
    return !numbers.slice(0, i).some((n) => isTop(n.name) === isTop(name) && wholesOf(name, finding).includes(ownName(n.name)))
  })
  return wrong ? `{${wrong.name}} is not a part of another` : null
}

const IN_A_ROW: ByLanguage<RegExp> = { en: /\bin a row\b/i, he: /ברצף/ }

/** "In a row" is of the number that says so. */
export function inARowProblem(sentence: string, lang: Language): string | null {
  const numbers = placed(sentence)
  const at = sentence.search(IN_A_ROW[lang])
  if (at < 0 || numbers.length === 0) return null
  const before = numbers.filter((n) => n.to <= at).at(-1)
  return before && ownName(before.name) === "inARow" ? null : "it says in a row of something else"
}

/** How a source is named: as where somebody came from, and as nothing that does anything. */
const FROM: ByLanguage<RegExp> = { en: /\b(?:from|of|through) (?:the )?$/i, he: /(?<![א-ת])(?:[ושה]{0,2}מ־?|[ושה]{0,2}(?:של|דרך) )$/ }

/** The week's own numbers are beside those of what matters most. */
export const isMain = (numbers: MeaningRules["numbers"]): boolean => Object.hasOwn(numbers, "newPayers")

/** A sentence's numbers are the source's where it names it, before the second of them, and the source's are told only where it was named last. */
function sourceOfEach(text: string, isOfIt: (name: string) => boolean, aName: string): boolean {
  let isTold = false
  for (const sentence of sentences(text)) {
    const numbers = placed(sentence)
    const named = sentence.indexOf(aName)
    const [own, others] = [numbers.filter((n) => isOfIt(n.name)), numbers.filter((n) => !isOfIt(n.name))]
    if (named >= 0 && others.length > 0) return false
    if (named < 0 && own.length > 0 && (!isTold || others.length > 0)) return false
    if (named >= 0 && numbers.length > 1 && named > (numbers.find((n, i) => i > 0 && !partsWith(sentence, numbers[i - 1], n))?.from ?? sentence.length)) return false
    isTold = named >= 0 || (isTold && others.length === 0)
  }
  return true
}

const partsWith = (sentence: string, a: Span | undefined, b: Span): boolean =>
  a !== undefined && [...partsIn(sentence, "en"), ...partsIn(sentence, "he")].some((p) => p.from <= a.from && b.to <= p.to)

/** A source is named as where people came from, and its numbers, and no others, are said of it by its name. */
export function sourceProblem(text: string, { lang, numbers, finding }: MeaningRules, aName: string): string | null {
  const at = [...text.matchAll(new RegExp(aName, "g"))].map((m) => m.index)
  if (at.some((i) => !FROM[lang].test(text.slice(0, i)))) return "it names a source as something else"
  if (finding?.kind !== "source-stuck") return null
  return sourceOfEach(text, (name) => !isMain(numbers) || isTop(name), aName) ? null : "it does not say of which source"
}
