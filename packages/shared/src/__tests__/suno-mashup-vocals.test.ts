import { describe, it, expect } from "vitest"
import {
  DEFAULT_SUNO_MASHUP_VOCALS,
  SUNO_MASHUP_VOCALS,
  sunoMashupSongOf,
  sunoMashupVocalsOf,
  sunoMashupVocalsRefusal,
  sunoMashupVocalsRequested,
  DEFAULT_SUNO_MASHUP_LINES_PER_TURN,
  SUNO_MASHUP_LINES_PER_TURN,
  sunoMashupLinesPerTurnOf,
  sunoMashupLinesPerTurnRefusal,
} from "../model-constants.js"
import { SUNO_MASHUP_CREDIT_IDS, sunoMashupCreditId } from "../credit-identifiers.js"

describe("Song Mashup's Vocals choice", () => {
  it("offers five choices, the two songs' own words first and the default", () => {
    expect(SUNO_MASHUP_VOCALS).toEqual(["songs", "song1", "song2", "music-only", "lyrics"])
    expect(DEFAULT_SUNO_MASHUP_VOCALS).toBe("songs")
  })

  it("a node's stored value: one of the five as it is, anything else the default", () => {
    for (const v of SUNO_MASHUP_VOCALS) expect(sunoMashupVocalsOf(v)).toBe(v)
    expect(sunoMashupVocalsOf(undefined)).toBe("songs")
    expect(sunoMashupVocalsOf("both")).toBe("songs")
  })

  it("refuses a stored value that is set and is none of the five; a missing one runs as the default", () => {
    for (const v of SUNO_MASHUP_VOCALS) expect(sunoMashupVocalsRefusal(v)).toBeUndefined()
    for (const v of [undefined, null, ""]) expect(sunoMashupVocalsRefusal(v)).toBeUndefined()
    expect(sunoMashupVocalsRefusal("instrumental")).toMatch(/Vocals "instrumental" is not one of songs, song1, song2, music-only, lyrics/)
    expect(sunoMashupVocalsRefusal(3)).toMatch(/Vocals "3"/)
  })

  it("a request: the choice it names, else lyrics given are the person's own, else instrumental is music only", () => {
    expect(sunoMashupVocalsRequested({ vocals: "song1", lyrics: "x" })).toBe("song1")
    expect(sunoMashupVocalsRequested({ lyrics: " words " })).toBe("lyrics")
    expect(sunoMashupVocalsRequested({ lyrics: "  " })).toBe("songs")
    expect(sunoMashupVocalsRequested({ instrumental: true })).toBe("music-only")
    expect(sunoMashupVocalsRequested({ instrumental: false })).toBe("songs")
    expect(sunoMashupVocalsRequested({})).toBe("songs")
  })

  it("names the one song a choice sings", () => {
    expect(sunoMashupSongOf("song1")).toBe(0)
    expect(sunoMashupSongOf("song2")).toBe(1)
    for (const v of ["songs", "music-only", "lyrics"] as const) expect(sunoMashupSongOf(v)).toBeUndefined()
  })
})

describe("Song Mashup's price ids", () => {
  it("gives each Vocals choice its own id, the default keeping the bare one", () => {
    expect(SUNO_MASHUP_CREDIT_IDS).toEqual({
      songs: "suno-mashup",
      song1: "suno-mashup:song1",
      song2: "suno-mashup:song2",
      "music-only": "suno-mashup:music-only",
      lyrics: "suno-mashup:lyrics",
    })
    expect(new Set(SUNO_MASHUP_VOCALS.map(sunoMashupCreditId)).size).toBe(SUNO_MASHUP_VOCALS.length)
    expect(sunoMashupCreditId(DEFAULT_SUNO_MASHUP_VOCALS)).toBe("suno-mashup")
  })
})

describe("Song Mashup's lines per turn", () => {
  it("offers 2, 4 and 8, with 4 the default", () => {
    expect(SUNO_MASHUP_LINES_PER_TURN).toEqual([2, 4, 8])
    expect(DEFAULT_SUNO_MASHUP_LINES_PER_TURN).toBe(4)
  })

  it("reads a number or the same number as text, anything else as the default", () => {
    for (const n of SUNO_MASHUP_LINES_PER_TURN) {
      expect(sunoMashupLinesPerTurnOf(n)).toBe(n)
      expect(sunoMashupLinesPerTurnOf(String(n))).toBe(n)
    }
    for (const v of [undefined, null, "", 3, "six", 4.5, "4 lines"]) expect(sunoMashupLinesPerTurnOf(v)).toBe(4)
  })

  it("refuses a value that is set and is none of the three; a missing one runs as the default", () => {
    for (const v of [undefined, null, "", 2, "8"]) expect(sunoMashupLinesPerTurnRefusal(v)).toBeUndefined()
    expect(sunoMashupLinesPerTurnRefusal(3)).toBe('Suno Mashup: lines per turn "3" is not one of 2, 4, 8')
    expect(sunoMashupLinesPerTurnRefusal("every 2")).toMatch(/not one of 2, 4, 8/)
  })
})
