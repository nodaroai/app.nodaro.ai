/** What every rule of a model's text reads it by (check.ts). Pure. */

export type Language = "en" | "he"
export type ByLanguage<T> = Readonly<Record<Language, T>>

/** The numbers a text may use, by name. Last week's end in LastWeek, beside the same of this week. */
export type Numbers = Readonly<Record<string, number>>

const LAST_WEEK = "LastWeek"
export const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

export const ofLastWeek = (name: string): boolean => name.endsWith(LAST_WEEK)
export const thisWeeks = (name: string): string => (ofLastWeek(name) ? name.slice(0, -LAST_WEEK.length) : name)
export const lastWeeks = (name: string): string => `${name}${LAST_WEEK}`
export const isPercent = (name: string): boolean => /percent$/i.test(name)

const TOP = /^top(?=[A-Z])/

/** What a number is called in the finding it is of: of what matters most its name begins with "top" in the main texts. */
export const ownName = (name: string): string => {
  const now = thisWeeks(name)
  const left = now.replace(TOP, "")
  return left === now ? now : left.charAt(0).toLowerCase() + left.slice(1)
}

export interface Span {
  readonly from: number
  readonly to: number
}

/** A number where it stands. */
export interface Placed extends Span {
  readonly name: string
}

export const spans = (text: string, what: RegExp): readonly Span[] => [...text.matchAll(what)].map((m) => ({ from: m.index, to: m.index + m[0].length }))
export const placed = (text: string): readonly Placed[] => [...text.matchAll(PLACEHOLDER)].map((m) => ({ name: m[1] ?? "", from: m.index, to: m.index + m[0].length }))
/** Whether a text says something, also where the expression finds every time it does. */
export const says = (text: string, what: RegExp): boolean => text.search(what) >= 0

const blank = (found: string): string => " ".repeat(found.length)

/** A text without something, and all the rest where it was. */
export const without = (text: string, what: RegExp): string => text.replace(what, blank)

export const sentences = (text: string): readonly string[] => text.split(/(?<=[.!?;])\s+/)

/** Whole words, in Hebrew with what may be joined before them. */
export const word = (words: string, lang: Language, flags = ""): RegExp =>
  lang === "en" ? new RegExp(`\\b(${words})\\b`, `${flags}i`) : new RegExp(`(?<![א-ת])[והבכלמש]{0,3}(${words})(?![א-ת])`, flags)
