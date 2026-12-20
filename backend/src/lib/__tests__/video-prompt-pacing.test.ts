import { expect, it } from "vitest"
import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { beatWriter } from "../video-prompt-beats.js"
import { targetTimeline, editDirection } from "../video-prompt-duration.js"
import { shortEditSchema, withoutWindow } from "../video-prompt-short-edit.js"
import { structuredJsonSchema } from "../llm/structured.js"
import { formatPrompts } from "../video-prompt-format.js"

const edges = [0, 4.5, 8.833, 12.667, 16.833, 21.833, 24.985]
const shots = edges.slice(1).map((endSec, i) => ({
  startSec: edges[i]!, endSec, source: { keepFromSec: edges[i]!, keepToSec: endSec },
}))
const scenes = shots.map(({ startSec, endSec }) => ({
  startSec, endSec, audio: [{ mode: "music", content: "A voice sings 'Wait for me'" }],
})) as VideoAnalysisResult["scenes"]
const plan = { technique: false, totalMs: 24985, shots }
const links = new Set([0, 1, 2, 3, 4])
const clip = (ends: number[], order = ends.map((_, i) => i + 1)) => ({
  endMs: ends.at(-1)!, intro: "A continuous push.",
  beats: ends.map((endMs, i) => ({ shot: order[i]!, endMs, direction: "The lens advances." })),
})

it.each([8, 15])("keeps the connected route at %is but permits montage omissions", seconds => {
  const totalMs = seconds * 1000
  const config = { totalMs, maxSeconds: seconds, shots: shots.map(() => ({})) }
  const skipped = { clips: [clip([2400, 4000, totalMs - 1800, totalMs], [1, 2, 5, 6])] }
  const linked = shortEditSchema(config, links)
  expect(linked.safeParse(skipped).success).toBe(false)
  expect(shortEditSchema(config).safeParse(skipped).success).toBe(true)
  expect(shortEditSchema(config, new Set([0, 1, 3, 4])).safeParse(skipped).success).toBe(true)
  const complete = clip([1500, 2600, 3700, 4800, totalMs - 1400, totalMs])
  complete.beats[0]!.direction = "0–1.5s, the lens advances."
  const prompt = linked.parse({ clips: [complete] }).clips[0]!.prompt
  expect(prompt).toContain("0s–1.5s the lens advances.")
  expect(prompt.match(/1\.5s,/g)).toBeNull()
})

it("keeps quoted times, internal actions and shorter timing cues", () => {
  for (const text of ['“0–2.4s”', '0–1s he runs.', 'From 0–2.4s she turns.']) {
    expect(withoutWindow(text, 0, 2.4)).toBe(text)
  }
})

it("checks links across independent clips but respects a requested recut", () => {
  const config = { totalMs: 8000, maxSeconds: 4, shots: shots.map(() => ({})) }
  const draft = { clips: [clip([4000]), clip([8000], [6])] }
  expect(shortEditSchema(config, links).safeParse(draft).success).toBe(false)
  const instructions = "Cut directly to the end."
  const schema = shortEditSchema({ ...config, instructions }, links)
  expect(schema.safeParse(draft).success).toBe(false)
  Object.assign(draft.clips[1]!.beats[0]!, { cutInstruction: instructions })
  expect(schema.safeParse(draft).success).toBe(true)
  expect(JSON.stringify(schema.parse(draft))).not.toContain(instructions)
})

it.each([18, 30, 38, 45])("assembles an intact %is edit and preserves the source clock", targetSeconds => {
  const config = { ...plan, maxSeconds: targetSeconds, targetSeconds }
  const target = targetTimeline(config)!
  const edit = JSON.parse(target.edit(JSON.stringify(config)))
  expect(edit.shots.map((s: typeof shots[number]) => s.source)).toEqual(shots.map(s => s.source))
  const writer = beatWriter(edit, scenes, [])!
  const shorter = targetSeconds === 18
  expect(JSON.stringify(structuredJsonSchema(writer.schema))).toContain('"beats"')
  const ends = shorter ? [2800, 5500, 8200, 11000, 15000, 18000]
    : [5000, 11000, 15000, 20000, target.endMs - 4600, target.endMs]
  const beats = shots.map((_, i) => ({
    shot: i + 1, opening: "", names: [], actionChange: "", lyricChange: "",
    direction: 'A voice sings passionately “Wait for me”.', endMs: ends[i],
  }))
  const draft = { clips: [{ endMs: target.endMs, intro: "At dusk.", beats }] }
  const result = writer.schema.parse(draft)
  const prompt = result.clips[0]!.prompt
  expect(prompt.match(/Wait for me/g)).toHaveLength(6)
  expect(prompt).toContain("–" + targetSeconds + "s")
  expect(JSON.stringify(formatPrompts(result, "21:9"))).toContain("21:9 · " + targetSeconds + "s")
  if (shorter) {
    expect(prompt).toContain("11s–15s")
    beats[2]!.endMs = 5000
    expect(writer.schema.safeParse(draft).success).toBe(false)
  } else {
    expect(edit.shots).toEqual(shots)
    expect(target.time(4.5)).toBe(4.5)
    expect(prompt).toContain("0s–5s")
    expect(target.direction).toContain(targetSeconds > 37 ? "intermediate movement" : "Extend existing movement")
    expect(writer.pacing).toContain("endMs")
    beats[5]!.endMs = target.endMs - 1
    expect(writer.schema.safeParse(draft).success).toBe(false)
  }
})

it("budgets prose by the output clock, keeps quoted words outside it and caps long clips", () => {
  const guide = (seconds: number, maxSeconds = seconds) => editDirection(
    targetTimeline({ ...plan, targetSeconds: seconds, maxSeconds })!)
  expect(guide(8)).toContain("400 words")
  expect(guide(15)).toContain("540 words")
  expect(guide(45)).toContain("900 words")
  expect(guide(45, 15)).toContain("540 words")
  expect(guide(8)).toContain("verbatim")
  expect(guide(38)).toContain("readable")
  expect(editDirection(undefined)).toBe("")
})

it("allows retiming a silent landscape without adding source actions or song cues", () => {
  const cfg = { ...plan, targetSeconds: 38, maxSeconds: 38 }
  const edit = JSON.parse(targetTimeline(cfg)!.edit(JSON.stringify(cfg)))
  const silent = scenes.map(s => ({ ...s, audio: [] }))
  expect(beatWriter({ ...plan, maxSeconds: 38 }, silent, [])).toBeUndefined()
  const writer = beatWriter(edit, silent, [])!
  expect(writer.pacing).toContain("endMs")
  expect(writer.recordedBeats.every(b => !b.action && !b.lyrics.length)).toBe(true)
  expect(beatWriter({ ...edit, maxSeconds: 15 }, scenes, [])!.pacing).toBe("")
})

it("pre-scales only when an expansion must span multiple clips", () => {
  const config = { ...plan, maxSeconds: 15, targetSeconds: 38 }
  const target = targetTimeline(config)!
  const edit = JSON.parse(target.edit(JSON.stringify(config)))
  expect(target.time(4.5)).toBe(6.844)
  expect(edit.shots.at(-1).endSec).toBe(38)
  expect(target.direction).toContain("ALREADY use the new edit clock")
  expect(beatWriter(edit, scenes, [])!.pacing).toBe("")
})

it.each([[8, 6.4, 1.6], [30, 25, 5], [38, 33, 5], [45, 40, 5]])(
  "plans the final view backwards on the %is output clock", (targetSeconds, by, hold) => {
    const guide = editDirection(targetTimeline({ ...plan, targetSeconds, maxSeconds: 60 }), 6)
    expect(guide).toContain(`by ${by}s and keep it clear for at least ${hold}s`)
    expect(guide).toContain("already visible")
    expect(guide).toContain("eye fully open before the lettering appears")
    expect(guide.includes("original running time of the approach")).toBe(targetSeconds > 25)
  },
)

it("does not apply a whole-edit deadline to a clip-local clock", () => {
  const guide = editDirection(targetTimeline({ ...plan, targetSeconds: 45, maxSeconds: 15 }), 6)
  expect(guide).not.toContain("by 40s")
  expect(guide).toContain("final clip")
})

it.each([[8, 28], [30, 60], [38, 60], [45, 60]])(
  "keeps setup brief in a linked %is edit without moving the final deadline", (targetSeconds, budget) => {
    const guide = editDirection(targetTimeline({ ...plan, targetSeconds, maxSeconds: 60 }), 6)
    expect(guide).toContain(`simple opening approach to ${budget} words`)
    expect(guide).toContain("one timed arrival")
    expect(guide).toContain("Shared cues stated once")
    expect(guide).toContain("Preserve deliberate overlaps")
  },
)

it("avoids a setup budget for one shot, split clips or very dense edits", () => {
  const target = targetTimeline({ ...plan, targetSeconds: 38, maxSeconds: 45 })
  for (const count of [0, 1, 50]) expect(editDirection(target, count)).not.toContain("simple opening approach")
  expect(editDirection(targetTimeline({ ...plan, targetSeconds: 38, maxSeconds: 15 }), 6))
    .not.toContain("simple opening approach")
})
