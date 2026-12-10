import { describe, expect, it } from "vitest"
import {
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_DUBBING_LANGUAGE_CODES,
  SEED_AUDIO_IDS,
  SEED_AUDIO_LADDERS,
  SEED_AUDIO_SEPARATION_ID,
  SEED_AUDIO_V2A_ID,
  isSeedAudioDubbingLanguage,
  isSeedAudioId,
  parseSeedAudioCreditId,
  seedAudioCreditId,
  seedAudioPriceRows,
  seedAudioPromptHasSpokenLine,
  seedAudioQuoteCreditId,
  seedAudioSeparationHeldCreditId,
} from "../seed-audio.js"
import { MODEL_CATALOG } from "../model-catalog.js"

describe("Seed Audio 1.5 price ladders", () => {
  const rows = seedAudioPriceRows()

  it("has one row per billed length on every ladder, plus each bare id", () => {
    // dialogue 1-180 s, video to audio and dubbing 1-360 s, separation 10-2160 track-seconds in tens.
    expect(Object.keys(rows)).toHaveLength(181 + 361 + 361 + 217)
    for (const id of SEED_AUDIO_IDS) expect(rows[id]).toBeTypeOf("number")
  })

  it("prices each row at the per-second rate times the seconds, rounded up", () => {
    expect(rows["seed-audio-1-5:1s"]).toBe(2)
    expect(rows["seed-audio-1-5:20s"]).toBe(23)
    expect(rows["seed-audio-1-5:60s"]).toBe(68)
    expect(rows["seed-audio-1-5:180s"]).toBe(203)
    expect(rows["seed-audio-1-5-v2a:4s"]).toBe(27)
    expect(rows["seed-audio-1-5-v2a:10s"]).toBe(68)
    expect(rows["seed-audio-1-5-v2a:360s"]).toBe(2430)
    expect(rows["seed-audio-1-5-dubbing:10s"]).toBe(45)
    expect(rows["seed-audio-1-5-dubbing:360s"]).toBe(1620)
    expect(rows["seed-audio-1-5-separation:10s"]).toBe(4)
    expect(rows["seed-audio-1-5-separation:180s"]).toBe(68)
    expect(rows["seed-audio-1-5-separation:2160s"]).toBe(810)
  })

  it("makes each bare id the default hold's row", () => {
    expect(rows[SEED_AUDIO_DIALOGUE_ID]).toBe(rows["seed-audio-1-5:60s"])
    expect(rows[SEED_AUDIO_V2A_ID]).toBe(rows["seed-audio-1-5-v2a:10s"])
    expect(rows[SEED_AUDIO_DUBBING_ID]).toBe(rows["seed-audio-1-5-dubbing:10s"])
    expect(rows[SEED_AUDIO_SEPARATION_ID]).toBe(rows["seed-audio-1-5-separation:180s"])
  })

  it("names the row for a length: started steps, at least one, at most the top; unknown is the default", () => {
    expect(seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, 19.2)).toBe("seed-audio-1-5:20s")
    expect(seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, 20)).toBe("seed-audio-1-5:20s")
    expect(seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, 0.2)).toBe("seed-audio-1-5:1s")
    expect(seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, 999)).toBe("seed-audio-1-5:180s")
    expect(seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, undefined)).toBe("seed-audio-1-5:60s")
    expect(seedAudioCreditId(SEED_AUDIO_SEPARATION_ID, 181)).toBe("seed-audio-1-5-separation:190s")
    expect(seedAudioCreditId(SEED_AUDIO_SEPARATION_ID, 5)).toBe("seed-audio-1-5-separation:10s")
  })

  it("names a row every ladder holds", () => {
    for (const ladder of Object.values(SEED_AUDIO_LADDERS)) {
      for (const sec of [0.1, 1, ladder.stepSec * 3 + 0.5, ladder.maxSec, ladder.maxSec * 2]) {
        expect(rows[seedAudioCreditId(ladder.id, sec)], `${ladder.id} ${sec}`).toBeTypeOf("number")
      }
    }
  })

  it("quotes before a run: dialogue its hold, video lanes the video's row or the 360 s row, separation three tracks", () => {
    expect(seedAudioQuoteCreditId(SEED_AUDIO_DIALOGUE_ID, 42)).toBe("seed-audio-1-5:60s")
    expect(seedAudioQuoteCreditId(SEED_AUDIO_V2A_ID, 12.4)).toBe("seed-audio-1-5-v2a:13s")
    expect(seedAudioQuoteCreditId(SEED_AUDIO_V2A_ID, undefined)).toBe("seed-audio-1-5-v2a:360s")
    expect(seedAudioQuoteCreditId(SEED_AUDIO_DUBBING_ID, null)).toBe("seed-audio-1-5-dubbing:360s")
    expect(seedAudioQuoteCreditId(SEED_AUDIO_SEPARATION_ID, 60)).toBe("seed-audio-1-5-separation:180s")
    expect(seedAudioQuoteCreditId(SEED_AUDIO_SEPARATION_ID, undefined)).toBe("seed-audio-1-5-separation:1080s")
    expect(seedAudioSeparationHeldCreditId(33)).toBe("seed-audio-1-5-separation:100s")
  })

  it("parses its own credit ids and nothing else", () => {
    expect(parseSeedAudioCreditId("seed-audio-1-5-v2a:42s")).toEqual({ id: SEED_AUDIO_V2A_ID, sec: 42 })
    expect(parseSeedAudioCreditId("seed-audio-1-5:7s")).toEqual({ id: SEED_AUDIO_DIALOGUE_ID, sec: 7 })
    expect(parseSeedAudioCreditId("seed-audio-1-5")).toBeUndefined()
    expect(parseSeedAudioCreditId("replicate-mmaudio:8s")).toBeUndefined()
  })
})

describe("Seed Audio 1.5 inputs", () => {
  it("needs a quoted spoken line in any common quote style", () => {
    expect(seedAudioPromptHasSpokenLine('Woman: "Come in."')).toBe(true)
    expect(seedAudioPromptHasSpokenLine("He says “Hello.”")).toBe(true)
    expect(seedAudioPromptHasSpokenLine("Er ruft „Halt!“")).toBe(true)
    expect(seedAudioPromptHasSpokenLine("「止まれ」")).toBe(true)
    expect(seedAudioPromptHasSpokenLine("Rain, thunder and a slow piano.")).toBe(false)
    expect(seedAudioPromptHasSpokenLine('Empty quotes ""')).toBe(false)
  })

  it("dubs into 30 languages", () => {
    expect(SEED_AUDIO_DUBBING_LANGUAGE_CODES).toHaveLength(30)
    expect(isSeedAudioDubbingLanguage("pt-BR")).toBe(true)
    expect(isSeedAudioDubbingLanguage("he")).toBe(false)
  })

  it("knows its own ids", () => {
    expect(SEED_AUDIO_IDS.every(isSeedAudioId)).toBe(true)
    expect(isSeedAudioId("seed-audio-2")).toBe(false)
  })
})

describe("Seed Audio 1.5 in the model catalog", () => {
  const rows = seedAudioPriceRows()

  it.each(SEED_AUDIO_IDS)("%s is ByteDance's, with its bare id first and every listed row a real one at its price", (id) => {
    const entry = MODEL_CATALOG[id]
    expect(entry).toBeDefined()
    expect(entry!.maker).toBe("bytedance")
    expect(entry!.series).toBe("Seed Audio")
    expect(entry!.pricing[0]!.identifier).toBe(id)
    for (const row of entry!.pricing) expect(row.credits, row.identifier).toBe(rows[row.identifier])
  })

  it("never lists the scene model as a dialogue or speech model", () => {
    const modes: readonly string[] = MODEL_CATALOG[SEED_AUDIO_DIALOGUE_ID]!.modes
    expect(modes).not.toContain("dialogue")
    expect(modes).not.toContain("tts")
  })
})
