import { ofLastWeek, ownName, placed, thisWeeks, type ByLanguage, type Language, type Placed, type Span } from "./parts.js"
import { partsIn } from "./relations.js"

/**
 * Which words of a sentence are said of which number: those after it, up to the next one. What stands before the first
 * is said of that one, and so is what leads to a number by a colon. A number that only says more of the one before it
 * (its other week, what it is a part of, how many minutes) goes with it. Pure.
 */
export interface Unit extends Span {
  readonly numbers: readonly Placed[]
}

/** Which numbers say more of which. */
const SAYS_MORE: Readonly<Record<string, RegExp>> = {
  inARow: /^(?:people|notBack|group\d+)$/,
  minutes: /^people$/,
  percent: /^people$/,
  madePercent: /^made$/,
  othersMadePercent: /^made(?:Percent)?$/,
}

const isOtherWeeks = (a: Placed, b: Placed): boolean => thisWeeks(a.name) === thisWeeks(b.name) && ofLastWeek(a.name) !== ofLastWeek(b.name)

function saysMore(n: Placed, { numbers }: Unit, parts: readonly Span[]): boolean {
  const more = Object.hasOwn(SAYS_MORE, ownName(n.name)) ? SAYS_MORE[ownName(n.name)] : undefined
  return numbers.some((m) => isOtherWeeks(m, n) || more?.test(ownName(m.name)) === true || parts.some((p) => p.from <= m.from && p.to === n.to))
}

/** What leads to a number, after what was said of the one before: ", and fewer people signed up: ". */
const LEADS_TO: ByLanguage<RegExp> = { en: /[,(–—]\s+(?:(?:and|but|while)\s+)?([^,:()]*:\s*)$/i, he: /[,(–—]\s+([^,:()]*:\s*)$/ }

/** What comes right before another number: "and", what leads to it by a colon, or in a list nothing at all. A bracket or a dash would make a part of it. */
const JOINS: ByLanguage<RegExp> = {
  en: /(?:,|\b(?:and|but|while))\s*(?:(?:and|but|while|only|there (?:are|were))\s+)*$|,\s+(?:(?:and|but|while)\s+)?[^,:()–—]*:\s*$/i,
  he: /(?:,|(?<![א-ת])(?:אבל|אך))\s*(?:ו?(?:רק|אבל|אך)\s+)*(?:ו?ל?[־-]?)$|(?<![א-ת])ו(?:רק\s+)?ל?[־-]?$|,\s+[^,:()–—]*:\s*$/,
}

/** Two numbers of a sentence are told one beside the other, and neither by the other. */
export function joinProblem(sentence: string, lang: Language): string | null {
  const units = unitsOf(sentence, lang)
  const wrong = units.slice(1).find(({ numbers: [first] }, i) => !JOINS[lang].test(sentence.slice(units[i]?.numbers.at(-1)?.to ?? 0, first?.from ?? 0)))
  return wrong ? `{${wrong.numbers[0]?.name ?? ""}} is told by another number` : null
}

export function unitsOf(sentence: string, lang: Language): readonly Unit[] {
  const parts = partsIn(sentence, lang)
  return placed(sentence).reduce<readonly Unit[]>((units, n) => {
    const before = units.at(-1)
    if (!before) return [{ numbers: [n], from: 0, to: sentence.length }]
    const others = units.slice(0, -1)
    if (saysMore(n, before, parts)) return [...others, { ...before, numbers: [...before.numbers, n] }]
    const leads = LEADS_TO[lang].exec(sentence.slice(before.numbers.at(-1)?.to ?? 0, n.from))?.[1] ?? ""
    const from = n.from - leads.length
    return [...others, { ...before, to: from }, { numbers: [n], from, to: sentence.length }]
  }, [])
}
