import { amountProblem, PERCENTAGE, percentProblem } from "./amounts.js"
import { claimProblem } from "./claims.js"
import { meaningProblem, type MeaningRules } from "./means.js"
import { comparisonProblem } from "./moves.js"
import { PLACEHOLDER, without, type Language } from "./parts.js"
import { onlyProblem, partProblem, sourceProblem, themProblem } from "./relations.js"
import { wordBeyond } from "./rest.js"
import { A_NAME, hasJoinedSign, strangeSign } from "./vocabulary.js"
import { lastWeekProblem, ownWeekProblem, weekProblem } from "./weeks.js"

/**
 * Whether a text a model wrote about the week may be shown, and the text with
 * its numbers in it. A model is never trusted with a number: it writes the name
 * of one in braces ("{people} people kept failing") and the number is put there
 * by us, so a text can only hold the numbers it was given. Each is said to be what
 * it is and of its own week (amounts.ts, weeks.ts, means.ts); more, fewer and as
 * many only as two of them say (moves.ts); nothing is told without a number; and
 * beyond what may be said of each number (phrases.ts) there are only plain words
 * that say nothing of what anybody did (rest.ts, vocabulary.ts). A text that is
 * refused is replaced by our own, so a way to say it that is missing here costs a
 * nicer sentence and never makes a wrong one. Pure.
 */

export type { Language, Numbers } from "./parts.js"

const NAMES_SOMEBODY = /@|https?:|www\.|[0-9a-f]{8}-[0-9a-f]{4}-/i
const HEBREW = /[֐-׿]/
/** A word in Latin letters, without the full stop after it. */
const LATIN_WORD = /[A-Za-z](?:[A-Za-z.'-]*[A-Za-z])?/g

/** Of what a model wrote, as much as tells why it was refused. */
const told = (written: string): string => written.slice(0, 24)

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** A name that is itself a number, a denial or how many is a word like any other. */
const isAName = (name: string, lang: Language): boolean =>
  /\p{L}/u.test(name) && (/[\s־-]/.test(name) || (amountProblem(name.replace(/\d/g, ""), lang) === null && !/^(?:not?|never|nothing|without|לא|אין|בלי)$/i.test(name)))

/** A text in which each name it was given, as a whole word, is one sign: what is in a name is not the text's own. In Hebrew a letter may be joined before it. */
const withoutNames = (text: string, { names, lang }: TextRules): string =>
  [...names]
    .filter((name) => isAName(name, lang))
    .sort((a, b) => b.length - a.length)
    .reduce((left, name) => left.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${lang === "he" ? "[ושהבלמ]{0,3}־?" : ""})${literal(name)}(?![\\p{L}\\p{N}])`, "giu"), `$1${A_NAME}`), text)

/** Why a text may not be used, before its numbers are in it. */
function templateProblem(text: string, rules: TextRules): string | null {
  const { lang, numbers } = rules
  const own = amountProblem(text, lang)
  if (own !== null) return own
  const used = [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? "")
  const unknown = used.find((n) => !Object.hasOwn(numbers, n))
  if (unknown !== undefined) return `{${told(unknown)}} is not one of its numbers`
  if (/[{}]/.test(text.replace(PLACEHOLDER, ""))) return "it has a brace that names nothing"
  return (
    percentProblem(text, lang) ?? weekProblem(text, lang) ?? ownWeekProblem(text, numbers) ?? comparisonProblem(text, rules) ?? lastWeekProblem(text, lang) ??
    partProblem(text, rules) ?? themProblem(text, rules) ?? onlyProblem(text, rules) ?? meaningProblem(text, rules) ?? sourceProblem(text, rules, A_NAME) ?? claimProblem(text, lang)
  )
}

/** Every word of a text is one it may say, and none is an address. */
function wordProblem(text: string, rules: TextRules): string | null {
  if (hasJoinedSign(text)) return "it goes straight on after a sign"
  const strange = strangeSign(without(text, PERCENTAGE[rules.lang]), rules.lang) ?? wordBeyond(text, rules)
  return strange === null ? null : `it uses a word it may not (${told(strange)})`
}

/** A Hebrew text is Hebrew: a word in another script only when it is the name of something given (a source). */
export function hebrewProblem(text: string, names: readonly string[]): string | null {
  if (!HEBREW.test(text)) return "it is not in Hebrew"
  const known = new Set(names.flatMap((name) => name.match(LATIN_WORD) ?? []).map((w) => w.toLowerCase()))
  const foreign = (text.match(LATIN_WORD) ?? []).filter((w) => !known.has(w.toLowerCase()))
  return foreign.length > 0 ? `${told(foreign[0] ?? "")} is not Hebrew` : null
}

function textProblem(text: string, lang: Language, names: readonly string[], maxLength: number): string | null {
  if (text.length > maxLength) return `it is longer than ${maxLength} letters`
  if (NAMES_SOMEBODY.test(text)) return "it names somebody or links somewhere"
  if (lang === "he") return hebrewProblem(text, names)
  return HEBREW.test(text) ? "it is not in English" : null
}

export type Checked = { readonly text: string } | { readonly problem: string }

export interface TextRules extends MeaningRules {
  /** The names it was given (of sources), as they read in its language. */
  readonly names: readonly string[]
  readonly maxLength: number
}

/** A Hebrew prefix before a number or a Latin name is joined to it with a maqaf, not a hyphen. */
const withMaqaf = (text: string): string => text.replace(/(?<![א-ת])([א-ת]{1,3})-(?=[{A-Za-z0-9])/g, "$1־")

/** A model's text with its numbers in it, or why it may not be shown. */
export function checkedText(written: string, rules: TextRules): Checked {
  const { lang, numbers, names, maxLength } = rules
  const template = lang === "he" ? withMaqaf(written.trim()) : written.trim()
  if (template === "") return { problem: "it is empty" }
  // The names of its numbers are longer than the numbers; far beyond that nothing of it is read.
  if (template.length > 2 * maxLength) return { problem: `it is longer than ${maxLength} letters` }
  if (template.includes(A_NAME)) return { problem: "it has a sign it may not have" }
  const own = withoutNames(template, rules)
  const wrong = templateProblem(own, rules)
  if (wrong !== null) return { problem: wrong }
  const text = template.replace(PLACEHOLDER, (_, name: string) => (numbers[name] ?? 0).toLocaleString("en-US"))
  const problem = textProblem(text, lang, names, maxLength) ?? wordProblem(own, rules)
  return problem === null ? { text } : { problem }
}
