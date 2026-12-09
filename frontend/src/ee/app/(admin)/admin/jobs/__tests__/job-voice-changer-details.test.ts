// @vitest-environment node
import { describe, it, expect } from "vitest"
import { clock, voiceChangerFacts } from "../job-voice-changer-details"
import { chargedDollarLines } from "../admin-job-credits"

// A two-speaker phone call: the second speaker is given a new voice, the first
// keeps their own. The second speaker's last line ends at 352.16 s.
const input = {
  type: "voice-changer-pro",
  output: "stems",
  preserveBackground: true,
  orderedVoices: [null, "voice-b"],
  analysis: {
    speakers: [
      // Listed out of order on purpose: voices follow first appearance.
      { id: "speaker_1", firstStartSec: 3.82, segments: [{ start: 3.82, end: 4.2, text: "Hello." }, { start: 350, end: 352.16, text: "Bye." }] },
      { id: "speaker_0", firstStartSec: 2.46, segments: [{ start: 2.46, end: 2.66, text: "Hello." }] },
    ],
  },
}

describe("voiceChangerFacts", () => {
  it("says nothing for any other job", () => {
    expect(voiceChangerFacts(null)).toEqual([])
    expect(voiceChangerFacts({ type: "text-to-speech", orderedVoices: ["x"] })).toEqual([])
  })

  it("lists the output, the speakers, each converted speaker with its stem, and the background", () => {
    expect(voiceChangerFacts(input)).toEqual([
      { label: "Output", text: "stems" },
      { label: "Speakers", text: "2 detected · 1 converted · 1 kept" },
      { label: "Speaker 2 (speaker_1)", text: "voice voice-b · speech-to-speech · stem 5:52 · speaks 0:03" },
      { label: "Background", text: "kept" },
    ])
  })

  it("a Re-speak voice is described by its characters, a blind run by its voices alone", () => {
    const respeak = voiceChangerFacts({ ...input, orderedVoices: [{ voiceId: "voice-a", engine: "v4" }] })
    expect(respeak).toContainEqual({ label: "Speaker 1 (speaker_0)", text: "voice voice-a · Re-speak v4 · 6 characters" })
    expect(voiceChangerFacts({ type: "voice-changer-pro", orderedVoices: ["voice-a"] })).toEqual([
      { label: "Speakers", text: "1 converted (no analysis sent)" },
      { label: "Speaker 1", text: "voice voice-a · speech-to-speech" },
    ])
  })

  it("clock reads minutes and seconds", () => {
    expect(clock(352.16)).toBe("5:52")
    expect(clock(7)).toBe("0:07")
  })
})

describe("chargedDollarLines", () => {
  const credit = (charged: number | null) => ({ status: "committed" as const, charged, held: charged, released: 0, run: null })

  it("no settled charge, no lines", () => {
    expect(chargedDollarLines({ provider_cost: 0.7, credit: null })).toEqual([])
    expect(chargedDollarLines({ provider_cost: 0.7, credit: credit(null) })).toEqual([])
  })

  it("the charge in dollars at the base value, and the provider cost beside it", () => {
    expect(chargedDollarLines({ provider_cost: 0.70432, credit: credit(259) })).toEqual([
      "$0.5180 (259 credits at $0.002 per credit)",
      "$0.1863 below the provider cost",
    ])
    expect(chargedDollarLines({ provider_cost: 0.1, credit: credit(66) })[1]).toBe("$0.0320 above the provider cost")
    expect(chargedDollarLines({ provider_cost: 0.1, credit: credit(50) })[1]).toBe("Equal to the provider cost")
  })

  it("a job with no provider cost shows the charge alone", () => {
    expect(chargedDollarLines({ provider_cost: null, credit: credit(1) })).toEqual(["$0.0020 (1 credit at $0.002 per credit)"])
  })
})
