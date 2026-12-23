import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { describe, expect, it } from "vitest"
import { beatWriter } from "../video-prompt-beats.js"

const slots = [
  { slotId: "worker", source: "wired-character", label: "The worker" },
  { slotId: "parcel", source: "wired-object", label: "A parcel" },
] as VideoAnalysisResult["slots"]
const times = [[0, 10], [10, 15]] as const
const shots = times.map(([startSec, endSec]) => ({
  startSec, endSec, source: { keepFromSec: startSec, keepToSec: endSec },
}))
const scenes: VideoAnalysisResult["scenes"] = times.map(([startSec, endSec], i) => ({
  sceneNumber: i + 1, label: "Packing", shotType: "Wide", camera: "Fixed",
  visualResolved: "The worker picks up the parcel, seals it, and leaves.",
  startSec, endSec, slotRefs: ["worker", "parcel"], audio: [],
  visual: "{slot:worker} picks up {slot:parcel}, seals it, and leaves.",
}))
const plan = {
  shots, totalMs: 15000, durationSec: 15, maxSeconds: 15, technique: false,
  selection: { startSec: 0, endSec: 15 },
}
const first = {
  shot: 1, opening: "", names: ["The worker", "the parcel"], actionChange: "", lyricChange: "",
  direction: "At 1s the paper unfolds. By 3s both hands support the parcel.",
}
const direction = "At about 0.2s both hands support the parcel. By 4.8s it is sealed."
const action = "The worker picks up the parcel, seals it, and leaves."
const opening = "Another room."
const label = "Timing from the start of this shot — "
function assemble(text = direction, options: { speech?: boolean; edit?: string; opening?: string; recorded?: boolean } = {}) {
  const second = { ...scenes[1]!, audio: options.speech ? [{ mode: "speech" as const, content: "Ready?" }] : [],
    ...(options.recorded === false ? { visual: "A package sits on the counter." } : {}) }
  const writer = beatWriter({ ...plan, instructions: options.edit }, [scenes[0]!, second], slots, 15)!
  const last = { ...first, shot: 2, opening: options.opening ?? opening, direction: text,
    names: options.recorded === false ? [] : first.names }
  return writer.schema.parse({ clips: [{ intro: "A delivery.", endMs: 15000, beats: [first, last] }] }).clips[0]!
}

describe("shot-relative timing in video directions", () => {
  it("labels the origin once, keeping the opening, action, clock and details in place", () => {
    const clip = assemble()
    expect(clip.endMs).toBe(15000)
    expect(clip.prompt).toBe("A delivery.\n\n0s–10s " + action + " " + first.direction +
      "\n\n10s–15s " + opening + " Action overview — " + action + " " + label + direction)
  })
  it("keeps timed dialogue in sequence with its visible speaker", () => {
    const speech = 'At 1s the worker mouths “Ready?” At 3s she hands it over.'
    expect(assemble(speech, { speech: true }).prompt)
      .toContain("10s–15s Action overview — " + action + " " + label + opening + " " + speech)
  })
  it("labels the timing without inventing an action or repeating one already written", () => {
    expect(assemble(direction, { recorded: false }).prompt).toContain("10s–15s " + opening + " " + label + direction)
    const written = action + " " + direction
    expect(assemble(written).prompt).toContain("10s–15s " + opening + " " + label + written)
  })
  it("leaves an edited selection or a separately timed opening alone", () => {
    expect(assemble(direction, { edit: "Change the uniform to orange." }).prompt).not.toContain(label)
    expect(assemble(direction, { opening: "At 10.1s she enters." }).prompt).not.toContain(label)
  })
  it("does not label a retime or trim that happens to contain the same prose", () => {
    const retimed = { ...plan, sourceTotalMs: 17000 }
    const trimmed = { ...plan, selection: { startSec: 2, endSec: 17 } }
    const beats = [{ ...first, endMs: 10000 }, { ...first, shot: 2, endMs: 15000, direction }]
    for (const example of [retimed, trimmed]) {
      const writer = beatWriter(example, scenes, slots, 17)!
      const result = writer.schema.parse({ clips: [{ intro: "A delivery.", endMs: 15000, beats }] })
      expect(result.clips[0]!.prompt).toContain("10s–15s " + action + " " + direction)
    }
  })
  it("does not apply a whole-shot clock to part of a shot split across clips", () => {
    const writer = beatWriter({ ...plan, maxSeconds: 13 }, scenes, slots, 15)!
    const last = { ...first, shot: 2, names: [], direction: "At 1s both hands lift. At 2s the box tilts." }
    const split = writer.schema.parse({ clips: [
      { intro: "A delivery.", endMs: 13000, beats: [first, last] },
      { intro: "The door.", endMs: 15000, beats: [{ ...last, direction: "She leaves." }] },
    ] })
    expect(split.clips[0]!.prompt).toContain("10s–13s " + last.direction)
    expect(split.clips[1]!.prompt).toContain("She leaves.")
  })
  it.each([
    "At 10s she turns. By 13s she stops.",
    "At 1s she turns. By 13s she stops.",
    "At 1s she turns. By 6s she stops.",
    "At 3s she turns. By 1s she stops.",
    "At 1s she turns. By 1s she stops.",
    "At 1s she turns.",
    "Hold for 1s. At 3s she stops.",
    "At 1s she turns. By 3s she stops. Hold for 2s.",
    "At 1s she turns. By 3s she stops. Hold for 100 ms.",
    "At 1s into this shot she turns. By 3s she stops.",
    "She recalls the previous scene. At 1s she turns. By 3s she stops.",
    "The timer starts. At 1s it flashes. At 3s it stops.",
    "He says “At 1s it opens. By 3s it closes.”",
    'A sign reads "At 1s it opens." By 3s it closes.',
    "The vocalist sings 'At 1s I turn. By 3s I run.'",
    "At 1s it opens. By 3s it closes. Timecode 00:08.",
    "At 1s–2s she waves. At 4s she sits.",
  ])("keeps ambiguous or already timed prose verbatim (%s)", text => {
    expect(assemble(text).prompt).toContain("10s–15s " + opening + " " + action + " " + text)
  })
})
