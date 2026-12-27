/** A part of a text, and the words that take its place. */
export interface Splice {
  readonly offset: number
  readonly length: number
  readonly words: string
}

const inOrder = (splices: readonly Splice[]): readonly Splice[] => [...splices].sort((a, b) => a.offset - b.offset)

/**
 * `text` with the words of every splice in their place. The splices do not
 * overlap. All are made in one pass: a prompt can hold thousands of mentions,
 * and one copy of the text for each would take minutes.
 */
export function spliceText(text: string, splices: readonly Splice[]): string {
  const parts: string[] = []
  let end = 0
  for (const { offset, length, words } of inOrder(splices)) {
    parts.push(text.slice(end, offset), words)
    end = offset + length
  }
  return parts.join("") + text.slice(end)
}

/**
 * Splice every resolved mention phrase in for its token, collapsing the horizontal
 * whitespace ON EITHER SIDE OF EACH SEAM to a single space. The single splice
 * primitive for every HYBRID image mention splice — the four `@`-mention
 * resolvers (character, location, named image, wired entity) and the
 * `{image:N:label}` positional-pill expansion (`expandImageRefTokensHybrid`).
 *
 * WHY: an editor serializes a mention chip as its token plus its own trailing
 * space, and the prose that follows the chip carries the space the author typed
 * — so a perfectly ordinary sentence arrives as `@panda:1  and @panda2:2 …` and
 * assembles to "the person from reference image A  and reference image C …",
 * with the doubled space sitting exactly where the model is being told what the
 * reference IS. The VIDEO core never shows this because `resolveReferenceTokens`
 * runs a `[^\S\r\n]{2,}` collapse over its fully-assembled prompt on every
 * return; the image path has no such tidy. This is that collapse, SCOPED to the
 * seam: a doubled space the author put elsewhere in their prose is theirs to
 * keep, and a prompt whose seams are already single-spaced is byte-identical
 * (the run must be 2+ to match).
 *
 * The class is `[^\S\r\n]` (NOT `\s`) for the same reason the video tidy uses
 * it: `\n` / `\n\n` separate the assembled blocks, and a `\s`-based collapse
 * would silently merge paragraphs.
 *
 * INDENTATION is structure, not a seam. The collapse before a mention only takes
 * a run that FOLLOWS prose on the same line. A mention that opens an indented
 * line (`"Scene:\n    @panda:1 stands"` — a shot list, a numbered beat sheet)
 * keeps its indent verbatim; otherwise that run IS the left seam and a 4-space
 * indent flattened to one space, which is the same class of damage as merging
 * paragraphs and would have made the "already-single-spaced prompts are
 * byte-identical" claim false for every multi-line prompt. The collapse after a
 * mention is unconditional: a run AFTER a chip is the reported bug itself and
 * can never be indentation.
 */
export function spliceMentionPhrases(text: string, splices: readonly Splice[]): string {
  const parts: string[] = []
  let end = 0
  /** What stands between the last mention and the place `until`. */
  const between = (until: number, isBeforeMention: boolean): string => {
    let start = until
    while (start > end && isHorizontalSpace(text[start - 1]!)) start--
    const isSeam = isBeforeMention && until - start >= 2 && start > 0 && /\S/.test(text[start - 1]!)
    const words = isSeam ? `${text.slice(end, start)} ` : text.slice(end, until)
    return end === 0 ? words : words.replace(/^[^\S\r\n]{2,}/, " ")
  }
  for (const { offset, length, words } of inOrder(splices)) {
    parts.push(between(offset, true), words)
    end = offset + length
  }
  return parts.join("") + between(text.length, false)
}

const isHorizontalSpace = (char: string): boolean => /[^\S\r\n]/.test(char)
