/**
 * The panel's own cleaning of every text an agent or its app has it show (a
 * crew's names and roles, a show's lines, labels and typed text, an edit's
 * label, the app's name and the agent's title), whatever the server already
 * checked: the same character classes as the server's cleaning, applied again
 * before anything is drawn.
 *
 * - Characters never drawn (Unicode's default-ignorable code points: zero-width
 *   characters, direction marks, variation selectors) are dropped, and so are
 *   the letters drawn as nothing (the Hangul fillers and the braille blank).
 * - Every other character that is not printable (controls, private use,
 *   unassigned), and a line or paragraph separator, becomes one space; spaces
 *   are collapsed.
 * - No character keeps more than 4 combining marks.
 * - Cut by code point, so no character is split in two.
 *
 * The classes are the server's (`backend/src/ee/lib/editor-agent/shown-text.ts`);
 * a test holds them equal to its source.
 */

/** The server's class of characters never drawn. */
export const IGNORABLE_CLASS = "\\p{Default_Ignorable_Code_Point}"
/** The server's class of characters that are not printable. */
export const NOT_PRINTABLE_CLASS = "\\p{C}"
/** The server's letters drawn as nothing. */
export const BLANK_LETTER_CLASS = "[\\u115F\\u1160\\u3164\\uFFA0\\u2800]"
/** The server's most combining marks on one character. */
export const MARKS_PER_CHARACTER_MAX = 4

const DROPPED = new RegExp(`${IGNORABLE_CLASS}|${BLANK_LETTER_CLASS}`, "gu")
const SPACED = new RegExp(`[${NOT_PRINTABLE_CLASS}\\p{Zl}\\p{Zp}]+`, "gu")
const MARK_PILE = new RegExp(`(\\p{M}{${MARKS_PER_CHARACTER_MAX}})\\p{M}+`, "gu")

/** A text as the panel shows it, at most `max` characters; null when nothing is left to show. */
export function shownText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const cleaned = value.replace(DROPPED, "").replace(SPACED, " ").replace(/\s+/gu, " ").trim().replace(MARK_PILE, "$1")
  const cut = Array.from(cleaned).slice(0, max).join("").trim()
  return cut ? cut : null
}
