import { describe, it, expect, vi, beforeEach } from "vitest"

const reads = vi.hoisted(() => ({ transcribe: vi.fn(), trackTexts: vi.fn() }))
vi.mock("../../providers/audio/transcribe.js", () => ({ transcribe: reads.transcribe }))
vi.mock("../../providers/kie/suno-track-texts.js", () => ({ readSunoTrackTexts: reads.trackTexts }))

import { mashupStyleAndTitle, mashupVocalsOf, mashupWords, relayedVocals } from "../suno-mashup-plan.js"
import { DeterministicJobError } from "../deterministic-job-error.js"

const URLS = ["https://x.example/a.mp3", "https://x.example/b.mp3"] as const
const sung = (tag: string) => Array.from({ length: 120 }, (_, i) => `${tag}${i}`).join(" ")

beforeEach(() => {
  vi.clearAllMocks()
  reads.trackTexts.mockResolvedValue([])
  reads.transcribe.mockImplementation(async (url: string) => ({
    text: sung(url.endsWith("b.mp3") ? "bee" : "ay"),
    billedDurationSec: 180,
    cost: 0.0045,
  }))
})

describe("mashupVocalsOf", () => {
  it("reads the choice, then the older spellings, then the default", () => {
    expect(mashupVocalsOf({ vocals: "song2" })).toBe("song2")
    expect(mashupVocalsOf({ lyrics: "words" })).toBe("lyrics")
    expect(mashupVocalsOf({ instrumental: true })).toBe("music-only")
    expect(mashupVocalsOf({})).toBe("songs")
  })
})

describe("mashupWords", () => {
  it("songs: both songs read (transcribed here), interleaved, with each one's source and the reading's cost", async () => {
    const w = await mashupWords({}, URLS, [{}, {}])
    expect(w.lyrics).toContain("ay0")
    expect(w.lyrics).toContain("bee0")
    expect(w.from).toEqual({ song1: "transcript", song2: "transcript" })
    expect(w.costUsd).toBeCloseTo(0.009)
  })

  it("songs: our records come first, then the provider's record, then the written lyrics, then a transcript", async () => {
    // Three sections each, so the interleave (kept to one song's length) holds some of both.
    reads.trackTexts.mockResolvedValueOnce([{ id: "t2", lyrics: "[V1]\nfrom the record\n\n[C]\nrecord chorus\n\n[V2]\nrecord end" }])
    const w = await mashupWords({}, URLS, [
      { sings: true, lyrics: "[V1]\nsaved first\n\n[C]\nsaved chorus\n\n[V2]\nsaved end" },
      { suno: { taskId: "task", trackId: "t2" } },
    ])
    expect(reads.transcribe).not.toHaveBeenCalled()
    expect(w.from).toEqual({ song1: "saved", song2: "provider-record" })
    expect(w.lyrics).toContain("saved")
    expect(w.lyrics).toContain("from the record")
    expect(w.costUsd).toBe(0)
  })

  it("songs: neither song sings, so nothing is sung", async () => {
    const w = await mashupWords({}, URLS, [{ sings: false }, { sings: false }])
    expect(w.lyrics).toBeUndefined()
    expect(w.from).toEqual({ song1: "no-singing", song2: "no-singing" })
  })

  it("song1 / song2: only that song is read, and only its words are sung", async () => {
    const one = await mashupWords({ vocals: "song1" }, URLS, [{}, {}])
    expect(reads.transcribe).toHaveBeenCalledTimes(1)
    expect(reads.transcribe.mock.calls[0]![0]).toBe(URLS[0])
    expect(one.lyrics).toContain("ay0")
    expect(one.lyrics).not.toContain("bee0")
    expect(one.from).toEqual({ song1: "transcript" })

    const two = await mashupWords({ vocals: "song2" }, URLS, [{}, { sings: true, lyrics: "[Verse]\nsecond" }])
    expect(two.lyrics).toBe("[Verse]\nsecond")
    expect(two.from).toEqual({ song2: "saved" })
  })

  it("a one-song choice whose song has no singing fails as a refusal, not a provider error", async () => {
    const run = mashupWords({ vocals: "song2" }, URLS, [{}, { sings: false }])
    await expect(run).rejects.toBeInstanceOf(DeterministicJobError)
    await expect(mashupWords({ vocals: "song2" }, URLS, [{}, { sings: false }])).rejects.toThrow(/Song 2 has no singing/)
  })

  it("a transcript that is not singing counts as no singing", async () => {
    reads.transcribe.mockResolvedValueOnce({ text: "a short sentence heard in the music", billedDurationSec: 200, cost: 0.005 })
    await expect(mashupWords({ vocals: "song1" }, URLS, [{}, {}])).rejects.toThrow(/Song 1 has no singing/)
  })

  it("a transcription that fails names the song and the other choices", async () => {
    reads.transcribe.mockRejectedValueOnce(new Error("upstream down"))
    await expect(mashupWords({ vocals: "song1" }, URLS, [{}, {}])).rejects.toThrow(/song 1: upstream down.*My own lyrics.*Music only/)
  })

  it("a transcription failure the transcriber marked final stays final (never retried and paid for again)", async () => {
    reads.transcribe.mockRejectedValueOnce(new DeterministicJobError("file too long"))
    await expect(mashupWords({ vocals: "song1" }, URLS, [{}, {}])).rejects.toBeInstanceOf(DeterministicJobError)
    reads.transcribe.mockRejectedValueOnce(Object.assign(new Error("blocked"), { contentPolicyClass: "copyright" }))
    await expect(mashupWords({ vocals: "song1" }, URLS, [{}, {}])).rejects.toBeInstanceOf(DeterministicJobError)
  })

  it("any other transcription failure is retried, its cause kept", async () => {
    const cause = new Error("upstream down")
    reads.transcribe.mockRejectedValueOnce(cause)
    const err = await mashupWords({ vocals: "song1" }, URLS, [{}, {}]).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(DeterministicJobError)
    expect((err as Error).cause).toBe(cause)
  })

  it("music-only and lyrics read nothing", async () => {
    expect(await mashupWords({ vocals: "music-only" }, URLS, [{}, {}])).toEqual({ costUsd: 0 })
    expect(await mashupWords({ vocals: "lyrics", lyrics: "  mine  " }, URLS, [{}, {}])).toEqual({ lyrics: "mine", costUsd: 0 })
    expect(reads.transcribe).not.toHaveBeenCalled()
    expect(reads.trackTexts).not.toHaveBeenCalled()
  })
})

describe("relayedVocals (a keyless install: what our records alone can send)", () => {
  it("passes the person's own choice through", () => {
    expect(relayedVocals({ vocals: "lyrics", lyrics: " mine " }, [])).toEqual({ lyrics: "mine" })
    expect(relayedVocals({ vocals: "music-only" }, [])).toEqual({ instrumental: true })
  })

  it("songs: sends the lyrics only when both songs are known, Music only when neither sings, else nothing", () => {
    expect(relayedVocals({}, [{ lyrics: "[V]\na" }, { writtenLyrics: "[V]\nb" }]).lyrics).toContain("a")
    expect(relayedVocals({}, [{ sings: false }, { sings: false }])).toEqual({ instrumental: true })
    expect(relayedVocals({}, [{ lyrics: "[V]\na" }, {}])).toEqual({})
  })

  it("song1 / song2: that song's lyrics when known, the choice when not, a refusal when it does not sing", () => {
    expect(relayedVocals({ vocals: "song2" }, [{}, { lyrics: "[V]\nsecond" }])).toEqual({ lyrics: "[V]\nsecond" })
    expect(relayedVocals({ vocals: "song1" }, [{}, { lyrics: "[V]\nsecond" }])).toEqual({ vocals: "song1" })
    expect(() => relayedVocals({ vocals: "song1" }, [{ sings: false }, {}])).toThrow(/Song 1 has no singing/)
  })
})

describe("mashupStyleAndTitle", () => {
  it("takes the request's, else the songs' own, else the fallbacks", () => {
    expect(mashupStyleAndTitle({ style: "lofi", title: "Mine" }, [])).toEqual({ style: "lofi", title: "Mine" })
    expect(mashupStyleAndTitle({}, [{ style: { text: "funk", from: "style" }, title: "A" }, { style: { text: "folk", from: "style" }, title: "B" }]))
      .toEqual({ style: "funk, folk", title: "A x B" })
    expect(mashupStyleAndTitle({}, [{}, {}])).toEqual({ style: "mashup", title: "Mashup" })
  })

  it("holds an inherited style to the model's own limit, as the route holds a written one (V4: 200)", () => {
    const long = { style: { text: "x".repeat(600), from: "style" as const } }
    expect(mashupStyleAndTitle({ model: "V4" }, [long, {}]).style).toHaveLength(200)
    expect(mashupStyleAndTitle({ model: "V6" }, [long, {}]).style).toHaveLength(600)
  })
})
