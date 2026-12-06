// @vitest-environment node
import { describe, it, expect } from "vitest"
import { SUNO_MASHUP_LYRICS_MAX } from "@nodaro/shared/models"
import {
  MIN_SUNG_WORDS,
  combineMashupLyrics,
  fitMashupLyrics,
  lyricSections,
  stanzasOfTranscript,
  transcriptSings,
} from "../suno-mashup-lyrics.js"

const words = (n: number, tag = "w") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(" ")

describe("lyricSections", () => {
  it("starts a section at each [header] and keeps the header with it", () => {
    expect(lyricSections("[Verse]\na\nb\n\n[Chorus]\nc")).toEqual(["[Verse]\na\nb", "[Chorus]\nc"])
  })

  it("without headers, a blank line starts a section", () => {
    expect(lyricSections("a\nb\n\n\nc\r\nd")).toEqual(["a\nb", "c\nd"])
  })

  it("drops a header with nothing under it only when the whole section is blank", () => {
    expect(lyricSections("[Intro]\n\n[Verse]\nx")).toEqual(["[Intro]", "[Verse]\nx"])
    expect(lyricSections("   \n\n")).toEqual([])
  })
})

describe("combineMashupLyrics", () => {
  it("is undefined when neither song sings", () => {
    expect(combineMashupLyrics(undefined, undefined)).toBeUndefined()
    expect(combineMashupLyrics("  ", "")).toBeUndefined()
  })

  it("sings one song's lyrics as they are when only that song sings", () => {
    expect(combineMashupLyrics("[Verse]\nfirst", undefined)).toBe("[Verse]\nfirst")
    expect(combineMashupLyrics(undefined, "[Verse]\nsecond")).toBe("[Verse]\nsecond")
  })

  it("interleaves the two section by section, the first song first, kept to the longer song's length", () => {
    const a = "[V1]\naaaa\n\n[C1]\nbbbb\n\n[V2]\ncccc"
    const b = "[V1]\n1111\n\n[C1]\n2222\n\n[V2]\n3333"
    const out = combineMashupLyrics(a, b)!
    expect(out.startsWith("[V1]\naaaa\n\n[V1]\n1111")).toBe(true)
    expect(out.length).toBeLessThanOrEqual(Math.max(a.length, b.length))
  })

  it("never sends more than the provider's limit", () => {
    const long = Array.from({ length: 200 }, (_, i) => `[Verse ${i}]\n${words(8)}`).join("\n\n")
    expect(combineMashupLyrics(long, long)!.length).toBeLessThanOrEqual(SUNO_MASHUP_LYRICS_MAX)
    expect(combineMashupLyrics(long, undefined)!.length).toBeLessThanOrEqual(SUNO_MASHUP_LYRICS_MAX)
  })

  it("cuts a first section longer than the limit at a line, so lyrics that exist are never dropped whole", () => {
    const huge = Array.from({ length: 2000 }, () => "la la la").join("\n")
    const out = combineMashupLyrics(huge, undefined)!
    expect(out.length).toBeGreaterThan(0)
    expect(out.length).toBeLessThanOrEqual(SUNO_MASHUP_LYRICS_MAX)
    expect(out.endsWith("la la la")).toBe(true)
  })
})

/**
 * Real transcripts (Nemotron, 2026-12-05) of songs made with lyrics written
 * for the check: Japanese has no spaces between words, Hebrew has them.
 */
const JAPANESE_SUNG =
  "朝の電車に揺られて、窓の外は桜色。君の笑顔を思い出す。春の風が吹いている。走れ、走れ、春の電車。夢を乗せて、どこまでも走れ、走れ。君のもとへ花びら舞う。この街を、駅のホームで待っていた。小さな手紙を握りしめ、言えなかった言葉たちが、今も胸に残っている。走れ、走れ、春の電車。夢を乗せて、どこまでも走れ、走れ。君のもとへ花びら舞う。この街を。"
const JAPANESE_SUNG_SEC = 116.03
const HEBREW_SUNG =
  "השמש עולה מעל הגלים, ואני הולך יחף על החול. הרוח לוחשת שמות ישנים, והים זוכר את הכל. בוקר על החוף, הלב שלי פתוח, כל גל מביא לי שיר חדש. בוקר על החוף, אלה הליוורוח, רק אני, הים והשמש. הסירות חוזרות מן הלילה, דגיגים שרים בכל נמוך. אני אוסף צפים אל תוך היד ומחכה לך עוד מעט. בוקר על החוף, הלב שלי פתוח, כל גל מביא לי שיר חדש. בוקר על החוף, אלה הליוורוח, רק אני, הים והשמש."
const HEBREW_SUNG_SEC = 105.66
const wordCount = (s: string) =>
  [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(s)].filter((x) => x.isWordLike).length

describe("stanzasOfTranscript", () => {
  it("sets a run of words into lines of eight and stanzas of four lines", () => {
    const out = stanzasOfTranscript(words(40))
    const stanzas = out.split("\n\n")
    expect(stanzas).toHaveLength(2)
    expect(stanzas[0]!.split("\n")).toHaveLength(4)
    expect(stanzas[0]!.split("\n")[0]!.split(" ")).toHaveLength(8)
    expect(stanzas[1]!.split("\n")).toHaveLength(1)
  })

  it("sets a Japanese transcript, which has no spaces, into lines without adding any", () => {
    const lines = stanzasOfTranscript(JAPANESE_SUNG).split("\n").filter((l) => l !== "")
    expect(lines.length).toBeGreaterThan(10)
    expect(lines.join("")).toBe(JAPANESE_SUNG)
    for (const line of lines) expect(wordCount(line)).toBeLessThanOrEqual(8)
  })

  it("ends a line at a comma or full stop once it has four words, never starting one with it", () => {
    const lines = stanzasOfTranscript(JAPANESE_SUNG).split("\n").filter((l) => l !== "")
    expect(lines.slice(0, 3)).toEqual(["朝の電車に揺られて、", "窓の外は桜色。", "君の笑顔を思い出す。"])
    for (const line of lines) expect(line).not.toMatch(/^[、。,.]/u)
    const hebrew = stanzasOfTranscript(HEBREW_SUNG).split("\n").filter((l) => l !== "")
    expect(hebrew[0]).toBe("השמש עולה מעל הגלים,")
    expect(hebrew.join(" ")).toBe(HEBREW_SUNG)
  })

  it("is empty for a transcript with no words", () => {
    expect(stanzasOfTranscript("  ♪ … ♪ ")).toBe("")
  })
})

describe("combineMashupLyrics with lyrics written as one block", () => {
  const block = (tag: string, lines: number) => Array.from({ length: lines }, (_, i) => `${tag} line ${i}`).join("\n")

  it("takes a long unbroken block four lines at a time, so the other song is sung too", () => {
    const out = combineMashupLyrics(block("alpha", 40), block("beta", 20))!
    expect(out).toContain("alpha line 0")
    expect(out).toContain("beta line 0")
    expect(out.indexOf("beta line 0")).toBeLessThan(out.indexOf("alpha line 4"))
  })

  it("keeps a section's header with its first part, and a short section whole", () => {
    const out = combineMashupLyrics(`[Verse]\n${block("alpha", 12)}`, "[Chorus]\nbeta one\nbeta two")!
    expect(out.startsWith("[Verse]\nalpha line 0")).toBe(true)
    expect(out).toContain("[Chorus]\nbeta one\nbeta two")
  })
})

describe("fitMashupLyrics", () => {
  it("keeps lyrics that fit, and cuts longer ones at a section", () => {
    expect(fitMashupLyrics("[A]\none\n\n[B]\ntwo", 100)).toBe("[A]\none\n\n[B]\ntwo")
    expect(fitMashupLyrics("[A]\none\n\n[B]\ntwo", 12)).toBe("[A]\none")
  })
})

describe("transcriptSings", () => {
  it("reads a short sentence heard in an instrumental as no singing", () => {
    expect(transcriptSings(words(22), 198)).toBe(false)
  })

  it("reads a song's worth of words as singing", () => {
    expect(transcriptSings(words(302), 222)).toBe(true)
  })

  it("needs at least the minimum words, and twenty a minute when the length is known", () => {
    expect(transcriptSings(words(MIN_SUNG_WORDS - 1), undefined)).toBe(false)
    expect(transcriptSings(words(MIN_SUNG_WORDS), undefined)).toBe(true)
    expect(transcriptSings(words(40), 180)).toBe(false)
    expect(transcriptSings(words(60), 180)).toBe(true)
  })

  it("counts the words of a language written without spaces, so a sung Japanese song is singing", () => {
    expect(transcriptSings(JAPANESE_SUNG, JAPANESE_SUNG_SEC)).toBe(true)
  })

  it("reads a sung Hebrew song as singing", () => {
    expect(transcriptSings(HEBREW_SUNG, HEBREW_SUNG_SEC)).toBe(true)
  })

  it("still reads one short Japanese sentence heard in an instrumental as no singing", () => {
    expect(transcriptSings("ご視聴ありがとうございました。", 198)).toBe(false)
  })
})
