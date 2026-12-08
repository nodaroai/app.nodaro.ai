/**
 * What a Song Mashup sends besides its two songs (decided 2026-12-05): the
 * lyrics it sings, its style and its title.
 *
 * The Vocals choice (`SunoMashupVocals`) is read off the request
 * (`sunoMashupVocalsRequested`): the person's own lyrics (`lyrics`), none
 * ("music-only"), one song's own words (`song1` / `song2`), else both
 * songs' own words (`songs`, the default). A song's words are read, in order:
 *
 *   1. our records (`mashupSourcesFromRecords`): a song made as an
 *      instrumental has none, a track that kept its lyrics has those;
 *   2. the provider's record of the Suno task that made it (what was sung);
 *   3. the lyrics the person wrote for it in custom mode;
 *   4. a transcription of the file (Nemotron 3.5 Transcribe), read as
 *      singing only past the threshold `transcriptSings` states.
 *
 * Steps 2 and 4 call the provider, so a keyless install that relays the run
 * to its cloud stops after step 1 (with step 3 counted as known), and sends
 * the lyrics only when every song it sings was known that way
 * (`relayedVocals`). A choice of one song's words fails when that song is
 * not sung, before the mashup is asked for. Where the songs take turns, the
 * request's lines per turn sizes the parts (`combineMashupLyrics`).
 */
import { NEMOTRON_TRANSCRIBE_ID } from "@nodaro/shared/credits"
import {
  SUNO_MASHUP_STYLE_MAX,
  SUNO_TITLE_MAX,
  getMaxSunoStyleChars,
  sunoMashupLinesPerTurnOf,
  sunoMashupSongOf,
  sunoMashupVocalsRequested,
  type SunoMashupLinesPerTurn,
  type SunoMashupVocals,
} from "@nodaro/shared/models"
import { transcribe } from "../providers/audio/transcribe.js"
import {
  SUNO_MASHUP_FALLBACK_STYLE,
  SUNO_MASHUP_FALLBACK_TITLE,
  cutToUnits,
} from "../providers/kie/suno-mashup.js"
import { readSunoTrackTexts } from "../providers/kie/suno-track-texts.js"
import { DeterministicJobError, isDeterministicJobError } from "./deterministic-job-error.js"
import { combineMashupLyrics, stanzasOfTranscript, transcriptSings } from "./suno-mashup-lyrics.js"
import type { MashupSource } from "./suno-mashup-sources.js"

/** What a mashup request says about its words, style and title. */
export interface MashupRequestTexts {
  readonly vocals?: SunoMashupVocals
  /** Lines each song sings before the other, where the words have no sections of their own (2, 4 or 8). */
  readonly linesPerTurn?: SunoMashupLinesPerTurn
  readonly instrumental?: boolean
  readonly lyrics?: string
  readonly style?: string
  readonly title?: string
  /** The Suno model: its style limit (V4: 200) holds an inherited style too. */
  readonly model?: string
}

/** Where one song's words were read from (saved beside the result, `mashupLyricsFrom`). */
export type MashupLyricsSource = "saved" | "provider-record" | "written" | "transcript" | "no-singing"

export interface MashupSongWords {
  readonly from: MashupLyricsSource
  readonly lyrics?: string
}

/** Where each song read was read from, by its place in the request. */
export interface MashupLyricsFrom {
  readonly song1?: MashupLyricsSource
  readonly song2?: MashupLyricsSource
}

const trimmed = (v: string | undefined): string | undefined => v?.trim() || undefined

export function mashupVocalsOf(req: MashupRequestTexts): SunoMashupVocals {
  return sunoMashupVocalsRequested(req)
}

export function mashupLinesPerTurnOf(req: MashupRequestTexts): SunoMashupLinesPerTurn {
  return sunoMashupLinesPerTurnOf(req.linesPerTurn)
}

/** The failure of a choice of one song's words when that song is not sung. */
function notSungError(song: number): DeterministicJobError {
  return new DeterministicJobError(`Song ${song} has no singing to take words from. Choose another Vocals option.`)
}

/**
 * The style and title sent: the request's, else the songs' own (their styles
 * joined, their titles as "A x B"), else the fallbacks KIE's required fields
 * need. Cut to the route's limits, the style to the model's own as the route
 * cuts it, so a relayed run passes the cloud's schema.
 */
export function mashupStyleAndTitle(
  req: MashupRequestTexts,
  sources: readonly MashupSource[],
): { readonly style: string; readonly title: string } {
  const styles = [...new Set(sources.flatMap((s) => (s.style ? [s.style.text] : [])))]
  const titles = sources.flatMap((s) => (s.title ? [s.title] : []))
  const styleMax = Math.min(SUNO_MASHUP_STYLE_MAX, getMaxSunoStyleChars(req.model))
  const style = cutToUnits(trimmed(req.style) ?? (styles.join(", ") || undefined), styleMax) ?? SUNO_MASHUP_FALLBACK_STYLE
  const title = cutToUnits(trimmed(req.title) ?? (titles.join(" x ") || undefined), SUNO_TITLE_MAX) ?? SUNO_MASHUP_FALLBACK_TITLE
  return { style, title }
}

/** A song's words from our records alone, or undefined when they do not say. */
function wordsFromRecords(source: MashupSource, withWritten: boolean): MashupSongWords | undefined {
  if (source.sings === false) return { from: "no-singing" }
  if (source.lyrics) return { from: "saved", lyrics: source.lyrics }
  if (withWritten && source.writtenLyrics) return { from: "written", lyrics: source.writtenLyrics }
  return undefined
}

/**
 * What a relayed run sends for its words: the request's own choice when it
 * made one; with "songs", the lyrics our records give for both songs (or
 * Music only when neither sings), else nothing, and the cloud reads the songs
 * itself; with one song's words, that song's lyrics from our records, else
 * the choice, and the cloud reads that song.
 */
export function relayedVocals(
  req: MashupRequestTexts,
  sources: readonly MashupSource[],
): { readonly instrumental?: true; readonly lyrics?: string; readonly vocals?: "song1" | "song2" } {
  const vocals = mashupVocalsOf(req)
  if (vocals === "lyrics") return { lyrics: req.lyrics!.trim() }
  if (vocals === "music-only") return { instrumental: true }
  if (vocals === "song1" || vocals === "song2") {
    const song = sunoMashupSongOf(vocals)!
    const words = wordsFromRecords(sources[song] ?? {}, true)
    if (!words) return { vocals }
    if (!words.lyrics) throw notSungError(song + 1)
    return { lyrics: combineMashupLyrics(words.lyrics, undefined)! }
  }
  const words = sources.map((s) => wordsFromRecords(s, true))
  if (words.some((w) => w === undefined)) return {}
  const lyrics = combineMashupLyrics(words[0]?.lyrics, words[1]?.lyrics, mashupLinesPerTurnOf(req))
  return lyrics ? { lyrics } : { instrumental: true }
}

async function wordsFromProviderRecord(source: MashupSource): Promise<MashupSongWords | undefined> {
  if (!source.suno?.trackId) return undefined
  const texts = await readSunoTrackTexts(source.suno.taskId, source.suno.lane)
  const lyrics = trimmed(texts.find((t) => t.id === source.suno?.trackId)?.lyrics)
  return lyrics ? { from: "provider-record", lyrics } : undefined
}

async function wordsFromTranscript(
  url: string,
  song: number,
  linesPerTurn: SunoMashupLinesPerTurn,
): Promise<{ readonly words: MashupSongWords; readonly costUsd: number }> {
  try {
    const result = await transcribe(url, NEMOTRON_TRANSCRIBE_ID)
    const costUsd = result.cost ?? 0
    if (!transcriptSings(result.text, result.billedDurationSec)) return { words: { from: "no-singing" }, costUsd }
    return { words: { from: "transcript", lyrics: stanzasOfTranscript(result.text, linesPerTurn) }, costUsd }
  } catch (err) {
    throw transcriptFailure(err, song)
  }
}

/**
 * A transcription failure, said in the mashup's words. A failure the
 * transcriber marked final (a refused file, a content block) stays final, so
 * the job is not retried into the same refusal and paid for again; any other
 * keeps its cause and is retried as before.
 */
function transcriptFailure(err: unknown, song: number): Error {
  const reason = err instanceof Error ? err.message : String(err)
  const message = `Could not read the words of song ${song}: ${reason}. Choose "My own lyrics" or "Music only", or try again.`
  const blocked = err instanceof Error && (err as { readonly contentPolicyClass?: unknown }).contentPolicyClass != null
  return isDeterministicJobError(err) || blocked ? new DeterministicJobError(message, { cause: err }) : new Error(message, { cause: err })
}

/** One song's words, by the order above, and what reading them cost the platform. */
async function songWords(
  url: string,
  source: MashupSource,
  song: number,
  linesPerTurn: SunoMashupLinesPerTurn,
): Promise<{ readonly words: MashupSongWords; readonly costUsd: number }> {
  const known = wordsFromRecords(source, false)
  if (known) return { words: known, costUsd: 0 }
  const recorded = await wordsFromProviderRecord(source)
  if (recorded) return { words: recorded, costUsd: 0 }
  if (source.writtenLyrics) return { words: { from: "written", lyrics: source.writtenLyrics }, costUsd: 0 }
  return wordsFromTranscript(url, song, linesPerTurn)
}

export interface MashupWords {
  /** What the mashup sings; absent: no singing. */
  readonly lyrics?: string
  /** Per song read, where its words were read from (the songs' own words only). */
  readonly from?: MashupLyricsFrom
  /** What reading the songs cost the platform (transcriptions), USD. */
  readonly costUsd: number
}

/** The words a mashup run on this install's own key sings. */
export async function mashupWords(
  req: MashupRequestTexts,
  urls: readonly [string, string],
  sources: readonly MashupSource[],
): Promise<MashupWords> {
  const vocals = mashupVocalsOf(req)
  if (vocals === "lyrics") return { lyrics: req.lyrics!.trim(), costUsd: 0 }
  if (vocals === "music-only") return { costUsd: 0 }
  const linesPerTurn = mashupLinesPerTurnOf(req)
  const one = sunoMashupSongOf(vocals)
  if (one !== undefined) {
    const read = await songWords(urls[one], sources[one] ?? {}, one + 1, linesPerTurn)
    const lyrics = combineMashupLyrics(read.words.lyrics, undefined)
    if (!lyrics) throw notSungError(one + 1)
    return { lyrics, from: one === 0 ? { song1: read.words.from } : { song2: read.words.from }, costUsd: read.costUsd }
  }
  const read = await Promise.all(urls.map((url, i) => songWords(url, sources[i] ?? {}, i + 1, linesPerTurn)))
  const lyrics = combineMashupLyrics(read[0]?.words.lyrics, read[1]?.words.lyrics, linesPerTurn)
  return {
    ...(lyrics ? { lyrics } : {}),
    from: { song1: read[0]!.words.from, song2: read[1]!.words.from },
    costUsd: read.reduce((sum, r) => sum + r.costUsd, 0),
  }
}
