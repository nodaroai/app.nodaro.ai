import { describe, expect, it } from "vitest"
import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { beatWriter } from "../video-prompt-beats.js"
import { renderObjectDescriptions, isUneditedFullSource } from "../video-prompt-object-words.js"

const tags = new Map<string, "object" | "character" | "location">([
  ["host", "character"],
  ["prop", "object"],
  ["location", "location"],
])
const plan = {
  technique: false,
  totalMs: 12000,
  maxSeconds: 12,
  durationSec: 12,
  selection: { startSec: 0, endSec: 12 },
  shots: [{ startSec: 0, endSec: 12, source: { keepFromSec: 0, keepToSec: 12 } }],
}
function assembled(phrase: string, name: string, kind = "prop") {
  return renderObjectDescriptions("{slot:host} " + phrase + " {slot:" + kind + "}", ["A musician", name], tags)
}
describe("Exact object descriptions in recorded actions", () => {
  it.each([
    ["holds dark red", "the dark red violin", "holds the dark red violin"],
    ["stands beside open", "the open case", "stands beside the open case"],
    ["lifts faded", "faded sheet music", "lifts faded sheet music"],
    ["brings bright white", "bright white gloves", "brings bright white gloves"],
  ])("keeps one complete descriptor in %s", (prefix, name, expected) => {
    expect(assembled(prefix, name)).toBe("A musician " + expected)
  })
  it.each([
    ["helps open", "the open case"],
    ["pulls gently", "the gently swinging bag"],
    ["holds steady", "the steady instrument"],
    ["holds pale", "the pale green case"],
    ["holds red", "the red-orange baton"],
    ["holds red", "his red baton"],
    ["holds red", "the red and white baton"],
    ["holds red", "@object_1"],
    ["wears grey", "the grey coat marked “A”"],
    ["holds bright white", "the white case"],
    ["opens wide", "the wide door"],
    ["raises red", "the red red rose"],
  ])("leaves ambiguous or protected wording intact in %s", (prefix, name) => {
    expect(assembled(prefix, name)).toBe("A musician " + prefix + " " + name)
  })
  it("leaves people and locations alone", () => {
    for (const role of ["host", "location"]) {
      expect(assembled("holds green", "the green figure", role)).toBe("A musician holds green the green figure")
    }
  })
  it("preserves all other actions and repeated object names", () => {
    expect(
      renderObjectDescriptions(
        "{slot:host} drops red {slot:prop}, then lifts {slot:prop} twice",
        ["The drummer", "the red stick", "the red stick"],
        tags
      )
    ).toBe("The drummer drops the red stick, then lifts the red stick twice")
  })
  it.each([11.999995, 12.000007])("recognizes a full %ss source on both duration formats", duration => {
    const endsAt = (endSec: number) => ({ ...plan, selection: { startSec: 0, endSec } })
    expect(isUneditedFullSource(endsAt(duration), duration)).toBe(true)
    expect(isUneditedFullSource(endsAt(12), duration)).toBe(true)
    expect(isUneditedFullSource(endsAt(11.9999), duration)).toBe(false)
    expect(isUneditedFullSource({ ...endsAt(11.999), durationSec: 11.999, totalMs: 11999 }, duration)).toBe(false)
  })
  it("requires a complete unedited source with an independently known duration", () => {
    expect(isUneditedFullSource(plan, 12)).toBe(true)
    expect(isUneditedFullSource(plan)).toBe(false)
    expect(isUneditedFullSource(plan, 13)).toBe(false)
    for (const patch of [
      { technique: true },
      { references: ["object"] },
      { instructions: "Make the fabric green" },
      { changeDuration: true },
      { targetSeconds: 6 },
      { edits: [{ name: "replace" }] },
      { sourceTotalMs: 12000 },
      { selection: { startSec: 1, endSec: 12 } },
      { selection: { startSec: 0, endSec: 12, ranges: [1] } },
      { shots: [{ ...plan.shots[0]!, exit: { edit: "selection splice" } }] },
    ]) {
      expect(isUneditedFullSource({ ...plan, ...patch }, 12)).toBe(false)
    }
  })
})

describe("Object wording in a complete writer response", () => {
  const slots = [
    { slotId: "host", source: "wired-character", label: "Musician" },
    { slotId: "prop", source: "wired-object", label: "Violin" },
  ] as VideoAnalysisResult["slots"]
  const scene = {
    startSec: 0, endSec: 12, slotRefs: ["host", "prop"],
    visual: "{slot:host} holds dark red {slot:prop} and turns left.",
    visualResolved: "The musician holds a violin.",
    audio: [],
  } as unknown as VideoAnalysisResult["scenes"][number]
  const beat = {
    shot: 1, opening: "A rehearsal.", names: ["The musician", "the dark red violin"],
    direction: "At 7s she bows twice. Static camera.", actionChange: "", lyricChange: "",
  }
  const prompt = (b = beat) => ({
    clips: [{ endMs: 12000, intro: "A concert.", beats: [b] }],
  })
  const original = "The musician holds dark red the dark red violin and turns left."
  const corrected = "The musician holds the dark red violin and turns left."

  it("changes only the assembled noun while preserving the evidence, timing and direction", () => {
    const before = beatWriter(plan, [scene], slots)!
    const after = beatWriter(plan, [scene], slots, 12)!
    expect(after.recordedBeats).toEqual(before.recordedBeats)
    const old = before.schema.parse(prompt()).clips[0]!
    expect(old.prompt).toContain(original)
    expect(after.schema.parse(prompt()).clips).toEqual([
      { ...old, prompt: old.prompt.replace(original, corrected) },
    ])
  })

  it.each(["speech", "music"] as const)("leaves %s in the original action context", mode => {
    const spoken = { ...scene, audio: [{ mode, content: 'A singer sings “We meet again”' }] }
    const old = beatWriter(plan, [spoken], slots)!.schema.parse(prompt())
    expect(old.clips[0]!.prompt).toContain(original)
    expect(beatWriter(plan, [spoken], slots, 12)!.schema.parse(prompt())).toEqual(old)
  })

  it.each([original, corrected])("retains the original handling when prose already says %s", opening => {
    const input = prompt({ ...beat, opening })
    const before = beatWriter(plan, [scene], slots)!.schema.parse(input)
    expect(beatWriter(plan, [scene], slots, 12)!.schema.parse(input)).toEqual(before)
  })
})
