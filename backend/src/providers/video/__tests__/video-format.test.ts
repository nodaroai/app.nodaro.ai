import { describe, it, expect } from "vitest"
import { videoFormatSelector, VIDEO_FORMAT_SELECTOR, sectionHdVideoSelector, SECTION_HD_AUDIO_SELECTOR, STEREO_AUDIO_FILTER } from "../video-format.js"

// The exact uncapped selector shipping today. Hardcoded (not derived) so this
// test FAILS if the constant ever drifts — it's the byte-for-byte backward-
// compatibility anchor the platform's youtube-video-node depends on.
const UNCAPPED =
  "bv*[vcodec^=avc1]+ba[ext=m4a][audio_channels<=?2]/bv*[vcodec^=avc1]+ba[audio_channels<=?2]/" +
  "bv*[vcodec^=avc1]+ba[ext=m4a]/bv*[vcodec^=avc1]+ba/bv*+ba[audio_channels<=?2]/bv*+ba/" +
  "b[vcodec^=avc1]/b[vcodec^=h264]/b[ext=mp4]/b"

describe("videoFormatSelector — uncapped (maxHeight absent)", () => {
  it("returns the current constant, byte-for-byte", () => {
    expect(videoFormatSelector()).toBe(UNCAPPED)
    expect(videoFormatSelector(undefined)).toBe(UNCAPPED)
  })

  it("is the exact value the VIDEO_FORMAT_SELECTOR constant exposes", () => {
    expect(VIDEO_FORMAT_SELECTOR).toBe(UNCAPPED)
    expect(videoFormatSelector()).toBe(VIDEO_FORMAT_SELECTOR)
  })
})

describe("videoFormatSelector — capped (maxHeight set)", () => {
  it("injects [height<=H] into every video branch and appends a bare `b`", () => {
    expect(videoFormatSelector(720)).toBe(
      "bv*[vcodec^=avc1][height<=720]+ba[ext=m4a][audio_channels<=?2]/" +
        "bv*[vcodec^=avc1][height<=720]+ba[audio_channels<=?2]/" +
        "bv*[vcodec^=avc1][height<=720]+ba[ext=m4a]/" +
        "bv*[vcodec^=avc1][height<=720]+ba/" +
        "bv*[height<=720]+ba[audio_channels<=?2]/" +
        "bv*[height<=720]+ba/" +
        "b[vcodec^=avc1][height<=720]/" +
        "b[vcodec^=h264][height<=720]/" +
        "b[ext=mp4][height<=720]/" +
        "b[height<=720]/" +
        "b",
    )
  })

  it("caps every branch EXCEPT the trailing last-resort `b`", () => {
    const branches = videoFormatSelector(1080).split("/")
    // 10 base branches, each capped, + 1 trailing bare `b`.
    expect(branches).toHaveLength(11)
    for (const branch of branches.slice(0, -1)) {
      expect(branch).toContain("[height<=1080]")
    }
    // The final branch is the bare "download anything" fallback: it fires only
    // when NO format satisfies the cap, so the import never fails outright.
    expect(branches.at(-1)).toBe("b")
  })

  it("caps only the VIDEO half — the +ba audio selector keeps no height filter", () => {
    const capped = videoFormatSelector(480)
    // Audio halves survive verbatim...
    expect(capped).toContain("[height<=480]+ba[ext=m4a]")
    expect(capped).toContain("[height<=480]+ba/")
    // ...and never carry a height filter of their own.
    expect(capped).not.toContain("ba[ext=m4a][height")
    expect(capped).not.toContain("+ba[height")
  })

  it("substitutes the exact height into the filter (no rounding, no clamping)", () => {
    // The route owns range-clamping; the builder is a pure string substitution.
    expect(videoFormatSelector(144)).toContain("[height<=144]")
    expect(videoFormatSelector(4320)).toContain("[height<=4320]")
  })
})

describe("sectionHdVideoSelector — the HD section download's video half (2026-08-02 import-quality fix)", () => {
  it("uncapped: h264-first video-only branches, bare bv* last resort — never a progressive/muxed selector", () => {
    expect(sectionHdVideoSelector()).toBe("bv*[vcodec^=avc1]/bv*/bv*")
  })

  it("capped: injects [height<=H] into the preferring branches, keeps the uncapped last resort", () => {
    expect(sectionHdVideoSelector(1080)).toBe("bv*[vcodec^=avc1][height<=1080]/bv*[height<=1080]/bv*")
  })

  it("audio half prefers STEREO, m4a (clean aac) within it, then any audio (encoded to stereo at the mux)", () => {
    expect(SECTION_HD_AUDIO_SELECTOR).toBe("ba[ext=m4a][audio_channels<=?2]/ba[audio_channels<=?2]/ba[ext=m4a]/ba")
  })
})

/**
 * A downloaded video's audio always lands as stereo (decided 2026-11-30):
 * YouTube serves some audio in 5.1 too (formats 256, 258), which the plain best
 * audio took. Every audio half asks for a stereo stream first, and only then
 * for any; a stream whose channel count is not stated passes the stereo filter
 * (`<=?`), and a sound that still comes with more channels is encoded to two.
 */
describe("stereo first, in every selector that chooses an audio stream", () => {
  it("the stereo filter is at most two channels, or not stated", () => {
    expect(STEREO_AUDIO_FILTER).toBe("[audio_channels<=?2]")
  })

  it("the whole video: each video choice asks for stereo audio before any audio", () => {
    for (const selector of [VIDEO_FORMAT_SELECTOR, videoFormatSelector(1080)]) {
      const audioHalves = selector.split("/").filter((b) => b.includes("+")).map((b) => b.slice(b.indexOf("+") + 1))
      expect(audioHalves).toEqual([
        "ba[ext=m4a][audio_channels<=?2]",
        "ba[audio_channels<=?2]",
        "ba[ext=m4a]",
        "ba",
        "ba[audio_channels<=?2]",
        "ba",
      ])
    }
  })

  it("for the h264 video choice: stereo m4a first, then stereo of any codec, then m4a, then any", () => {
    for (const selector of [VIDEO_FORMAT_SELECTOR, videoFormatSelector(1080)]) {
      const avc1 = selector.split("/").filter((b) => b.startsWith("bv*[vcodec^=avc1]")).map((b) => b.slice(b.indexOf("+") + 1))
      expect(avc1).toEqual(["ba[ext=m4a][audio_channels<=?2]", "ba[audio_channels<=?2]", "ba[ext=m4a]", "ba"])
    }
  })

  it("a part's audio half: stereo m4a, stereo of any kind, then m4a, then any", () => {
    const branches = SECTION_HD_AUDIO_SELECTOR.split("/")
    expect(branches.findIndex((b) => !b.includes(STEREO_AUDIO_FILTER))).toBe(2)
  })
})
