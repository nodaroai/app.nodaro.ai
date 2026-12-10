import { describe, expect, it } from "vitest"
import { separationOutputFields } from "../seed-audio-separation-fields.js"

const url = (n: number) => `https://r2.example.com/track-${n}.mp3`

describe("separationOutputFields — Seed Audio 1.5's tracks onto the node's outputs", () => {
  it("puts speech on vocals, music on instrumental, effects on other", () => {
    const out = separationOutputFields([
      { url: url(1), layer: "speaker" },
      { url: url(2), layer: "sfx" },
      { url: url(3), layer: "bgm" },
    ])
    expect(out).toMatchObject({ vocalUrl: url(1), otherUrl: url(2), instrumentalUrl: url(3), audioUrl: url(1) })
    expect(out.tracks).toEqual([
      { url: url(1), layer: "speaker" },
      { url: url(2), layer: "sfx" },
      { url: url(3), layer: "bgm" },
    ])
  })

  it("fills the next free output with a track it cannot name, or a second track of one kind", () => {
    const out = separationOutputFields([
      { url: url(1), layer: "speaker" },
      { url: url(2), layer: "speaker" },
      { url: url(3) },
    ])
    expect(out).toMatchObject({ vocalUrl: url(1), instrumentalUrl: url(2), otherUrl: url(3) })
  })

  it("drops a track past the last output from the outputs but keeps it under tracks", () => {
    const stored = Array.from({ length: 8 }, (_, i) => ({ url: url(i + 1) }))
    const out = separationOutputFields(stored)
    expect(out.pianoUrl).toBe(url(7))
    expect(out.tracks).toHaveLength(8)
  })
})
