/**
 * The words a Song Mashup sings when the person keeps "With vocals" (the
 * default, decided 2026-12-05): the two source songs' own lyrics, combined.
 * Pure: the worker hands in what it found for each song.
 *
 * The provider sings exactly the lyrics it is sent (measured 2026-12-05):
 * one song's lyrics alone give a mashup that sings only that song's words;
 * both songs' lyrics in full give a song over five minutes long that sings
 * all of them. So the two are interleaved section by section, the first
 * song's first, and kept to about one song's length: the longer of the two,
 * at most the provider's 5000 characters. A song with no singing adds
 * nothing; when neither sings, the mashup has no singing either.
 *
 * Sections are read from the lyrics as written: a `[Verse]`-style header
 * starts one; without headers, a blank line does. A transcript is one run of
 * words, so it is set into lines of at most eight words (counted by the
 * script's own word rules, so Japanese counts too), a section every
 * lines-per-turn lines (`stanzasOfTranscript`). Where the songs take turns,
 * that setting (2, 4 or 8, 4 by default: `SUNO_MASHUP_LINES_PER_TURN`) is
 * also the size of the parts a long section is taken in (`sectionParts`).
 */
import {
  DEFAULT_SUNO_MASHUP_LINES_PER_TURN,
  SUNO_MASHUP_LYRICS_MAX,
  type SunoMashupLinesPerTurn,
} from "@nodaro/shared/models"

const HEADER = /^\s*\[[^\]\n]+\]\s*$/

/** The lyrics split into sections, each kept as written (its header included). */
export function lyricSections(lyrics: string): string[] {
  const lines = lyrics.replace(/\r\n?/g, "\n").split("\n")
  const sections: string[][] = []
  let current: string[] = []
  const close = () => {
    if (current.some((l) => l.trim() !== "")) sections.push(current)
    current = []
  }
  const headed = lines.some((l) => HEADER.test(l))
  for (const line of lines) {
    if (headed ? HEADER.test(line) : line.trim() === "") close()
    if (headed || line.trim() !== "") current.push(line)
  }
  close()
  return sections.map((s) => s.join("\n").trim()).filter((s) => s !== "")
}

/** Counted in UTF-16 units, as the route's schema counts the lyrics. */
const charCount = (s: string): number => s.length

/** The items taken in order while they fit `max` characters, joined by `sep`. */
function fitInOrder(items: readonly string[], max: number, sep: string): string[] {
  const kept: string[] = []
  let size = 0
  for (const s of items) {
    const added = charCount(s) + (kept.length > 0 ? sep.length : 0)
    if (size + added > max) break
    kept.push(s)
    size += added
  }
  return kept
}

/**
 * The sections taken in order while they fit `max` characters (joined by a
 * blank line). A first section longer than that on its own is cut at a line,
 * so lyrics that exist are never dropped whole.
 */
function fitSections(sections: readonly string[], max: number): string {
  const kept = fitInOrder(sections, max, "\n\n")
  if (kept.length > 0 || !sections[0]) return kept.join("\n\n")
  return fitInOrder(sections[0].split("\n"), max, "\n").join("\n").trim()
}

/** Lines past which a section is taken in parts when two songs are interleaved. */
const LONG_SECTION_LINES = 8

/**
 * A section of more than `LONG_SECTION_LINES` lines in parts of
 * `linesPerTurn` lines (its header kept with the first), so lyrics written
 * as one unbroken block still take turns with the other song's: as one
 * section, a block as long as the other song's lyrics fills the whole budget
 * and the other song is never sung. A section of up to `LONG_SECTION_LINES`
 * lines is the song's own and is kept whole, whatever the setting.
 */
function sectionParts(section: string, linesPerTurn: SunoMashupLinesPerTurn): string[] {
  const lines = section.split("\n")
  const head = HEADER.test(lines[0] ?? "") ? 1 : 0
  if (lines.length - head <= LONG_SECTION_LINES) return [section]
  const parts: string[] = []
  for (let i = head; i < lines.length; i += linesPerTurn) {
    parts.push([...(i === head ? lines.slice(0, head) : []), ...lines.slice(i, i + linesPerTurn)].join("\n"))
  }
  return parts
}

/** The lyrics cut, at a section or else a line, to at most `max` characters (whole when they fit). */
export function fitMashupLyrics(lyrics: string, max: number): string | undefined {
  return fitSections(lyricSections(lyrics), max) || undefined
}

/**
 * The lyrics a mashup of two songs sings, or undefined when neither sings.
 * `first` and `second` are each song's lyrics, undefined for a song with no
 * singing; `linesPerTurn` is the size of the parts a long section is taken in
 * when both sing.
 */
export function combineMashupLyrics(
  first: string | undefined,
  second: string | undefined,
  linesPerTurn: SunoMashupLinesPerTurn = DEFAULT_SUNO_MASHUP_LINES_PER_TURN,
): string | undefined {
  const a = first?.trim() ? lyricSections(first) : []
  const b = second?.trim() ? lyricSections(second) : []
  if (a.length === 0 && b.length === 0) return undefined
  if (a.length === 0 || b.length === 0) {
    return fitSections(a.length > 0 ? a : b, SUNO_MASHUP_LYRICS_MAX) || undefined
  }
  const budget = Math.min(SUNO_MASHUP_LYRICS_MAX, Math.max(charCount(a.join("\n\n")), charCount(b.join("\n\n"))))
  const partsA = a.flatMap((s) => sectionParts(s, linesPerTurn))
  const partsB = b.flatMap((s) => sectionParts(s, linesPerTurn))
  const interleaved: string[] = []
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    if (partsA[i]) interleaved.push(partsA[i]!)
    if (partsB[i]) interleaved.push(partsB[i]!)
  }
  return fitSections(interleaved, budget) || undefined
}

const WORDS_PER_LINE = 8
/** Words a line holds before a comma or full stop may end it. */
const WORDS_BEFORE_A_PAUSE = 4
/** A comma, full stop or closing mark in any script (a hyphen or a dash joins, so it is not one). */
const PAUSE = /[\p{Po}\p{Pf}\p{Pe}]/u

/**
 * Words by the script's own word rules (Intl.Segmenter: a dictionary for
 * Japanese, Chinese and Thai, which put no spaces between words). Counting
 * by spaces read a whole sung Japanese song as one word, so it was taken
 * for no singing (2026-12-05).
 */
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "word" })

interface WordPiece {
  /** The word with what follows it up to the next word (a space, a comma), as written. */
  readonly text: string
  /** Whether what follows the word is a pause (a comma, a full stop). */
  readonly pause: boolean
}

/** The text's words, each with what follows it, so the pieces joined are the text (spaces made single). */
function wordPieces(text: string): WordPiece[] {
  const pieces: { text: string; tail: string }[] = []
  let lead = ""
  for (const s of WORD_SEGMENTER.segment(text.replace(/\s+/g, " ").trim())) {
    const last = pieces[pieces.length - 1]
    if (s.isWordLike) {
      pieces.push({ text: lead + s.segment, tail: "" })
      lead = ""
    } else if (last) {
      last.tail += s.segment
    } else {
      lead += s.segment
    }
  }
  return pieces.map((p) => ({ text: p.text + p.tail, pause: PAUSE.test(p.tail) }))
}

/**
 * A transcript (one run of words) set into lines and stanzas of
 * `linesPerTurn` lines, so it can be sung and interleaved. A line holds at
 * most eight words and ends early at a comma or full stop once it has four;
 * the text is kept as written, so a language without spaces gets none.
 */
export function stanzasOfTranscript(
  text: string,
  linesPerTurn: SunoMashupLinesPerTurn = DEFAULT_SUNO_MASHUP_LINES_PER_TURN,
): string {
  const lines: string[] = []
  let line = ""
  let count = 0
  for (const piece of wordPieces(text)) {
    line += piece.text
    count += 1
    if (count >= WORDS_PER_LINE || (count >= WORDS_BEFORE_A_PAUSE && piece.pause)) {
      lines.push(line.trim())
      line = ""
      count = 0
    }
  }
  if (line.trim() !== "") lines.push(line.trim())
  const stanzas: string[] = []
  for (let i = 0; i < lines.length; i += linesPerTurn) stanzas.push(lines.slice(i, i + linesPerTurn).join("\n"))
  return stanzas.join("\n\n")
}

/**
 * Whether a transcript of a song is singing. A transcriber hears words in
 * music that has none: on an instrumental song of 3:18 it returned a 22-word
 * sentence of its own, where a sung song of 3:42 gave 302 words
 * (2026-12-05). Singing is at least 30 words and at least 20 words a minute.
 */
export const MIN_SUNG_WORDS = 30
export const MIN_SUNG_WORDS_PER_MINUTE = 20

export function transcriptSings(text: string, durationSec: number | undefined): boolean {
  const words = wordPieces(text).length
  if (words < MIN_SUNG_WORDS) return false
  if (durationSec === undefined || !(durationSec > 0)) return true
  return words / (durationSec / 60) >= MIN_SUNG_WORDS_PER_MINUTE
}
