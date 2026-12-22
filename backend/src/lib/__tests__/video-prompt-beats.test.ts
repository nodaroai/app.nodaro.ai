import { describe, expect, it } from "vitest"
import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { beatWriter, sungWords } from "../video-prompt-beats.js"
import { targetTimeline } from "../video-prompt-duration.js"
import { formatPrompts } from "../video-prompt-format.js"
import { structuredJsonSchema } from "../llm/structured.js"

const slots = [
  { slotId: "cyclist", source: "wired-character", label: "The gray-haired cyclist" },
  { slotId: "light", source: "wired-object", label: "Brass lantern" },
] as VideoAnalysisResult["slots"]
const scenes = [
  { startSec: 4, endSec: 6, slotRefs: ["cyclist", "light"],
    visual: "Opening on the path, {slot:cyclist} stops and lifts {slot:light} as the camera pushes into its lens; warm grade.",
    visualResolved: "The gray-haired cyclist carries a brass lantern.",
    audio: [{ mode: "music", content: "A soft voice singing 'l'été est là' with strings" },
      { mode: "speech", content: "She sings 'wrong line'." }] },
  { startSec: 9, endSec: 11, slotRefs: ["cyclist"], visual: "{slot:cyclist} nods. Warm grade.",
    audio: [{ mode: "music", content: 'A soft voice sings “déjà vu”' }] },
] as VideoAnalysisResult["scenes"]
const plan = { technique: false, instructions: "Give the cyclist short red hair", maxSeconds: 4, totalMs: 4000,
  shots: scenes.map((s,i) => ({ startSec: i * 2, endSec: i * 2 + 2,
    source: { keepFromSec: s.startSec, keepToSec: s.endSec } })) }
const first = { shot: 1, opening: "A road at dusk.", names: ["The red-haired cyclist", "her lantern"],
  direction: "Its glow fills the frame. Strings swell.", actionChange: "", lyricChange: "" }
const second = { ...first, shot: 2, opening: "", names: ["She"], direction: "Her silhouette holds still." }
const data = { clips: [{ endMs: 4000, intro: "She signals a friend.\n\nWatercolor.", beats: [first, second] }] }
const one = (changes: Partial<typeof first>) => ({
  clips: [{ ...data.clips[0]!, beats: [{ ...first, ...changes }, second] }],
})

describe("assembly of complete recorded beats", () => {
  it("uses the edited nouns with exact actions and sung words, returning just user-facing prose", () => {
    const writer = beatWriter(plan, scenes, slots)!
    expect(writer.recordedBeats[0]).toEqual({ shot: 1, nameSlots: ["cyclist", "light"], nameCount: 2, action: "{slot:cyclist} stops and lifts {slot:light}", lyrics: ["l'été est là"] })
    const wire = structuredJsonSchema(writer.schema)
    expect(JSON.stringify(wire)).toContain('"beats"')
    expect(JSON.stringify(wire)).not.toContain('"prompt"')
    expect(writer.schema.parse(data)).toEqual({ clips: [{ endMs: 4000, prompt:
      "She signals a friend.\n\nWatercolor.\n\n0s–2s A road at dusk. The red-haired cyclist stops and lifts her lantern. Its glow fills the frame. Strings swell. Sung words “l'été est là”.\n\n2s–4s She nods. Her silhouette holds still. Sung words “déjà vu”." }] })
    expect(data.clips[0]!.beats[0]).toEqual(first)
  })
  it.each(["3.5s", "(~0.5s)", ".5s"])("keeps the action and edited nouns after %s", time => {
    const visual = `{slot:cyclist} pauses at ${time} and lifts {slot:light}. The path fades.`
    const writer = beatWriter(plan, [{ ...scenes[0]!, visual }, scenes[1]], slots)!
    expect(writer.recordedBeats[0]?.nameSlots).toEqual(["cyclist", "light"])
    const prompt = writer.schema.parse(data).clips[0]!.prompt
    expect(prompt).toContain(`The red-haired cyclist pauses at ${time} and lifts her lantern.`)
    expect(prompt).not.toContain("The path fades")
  })
  it("still ends an action after a number and before a camera direction", () => {
    const visual = "{slot:cyclist} raises {slot:light} on count 2. The camera pans."
    const writer = beatWriter(plan, [{ ...scenes[0]!, visual }, scenes[1]], slots)!
    expect(writer.recordedBeats[0]?.action).toBe("{slot:cyclist} raises {slot:light} on count 2")
  })
  it("keeps a summarized reaction out of the timed dialogue sequence", () => {
    const direction = 'At 0.5s she whispers "Look". At 1s she lifts the lantern.'
    const result = beatWriter(plan, scenes, slots)!.schema.parse(one({ direction }))
    expect(result.clips[0]!.prompt).toContain(
      `Action overview — The red-haired cyclist stops and lifts her lantern. Timing — A road at dusk. ${direction}`)
  })
  it("honors narrow changes separately and never prints the instruction", () => {
    const instructions = "Keep riding instead of stopping. Use an instrumental ending."
    const writer = beatWriter({ ...plan, instructions }, scenes, slots)!
    const result = writer.schema.parse({ clips: [{ ...data.clips[0], beats: [
      { ...first, actionChange: "Keep riding instead of stopping", names: [], direction: "She keeps riding." },
      { ...second, lyricChange: "Use an instrumental ending", direction: "Strings alone." },
    ] }] }).clips[0]!.prompt
    expect(result).toContain("She keeps riding.")
    expect(result).toContain("l'été est là")
    expect(result).toContain("She nods.")
    expect(result).not.toMatch(/instead|instrumental|lifts|déjà/)
    expect(writer.schema.safeParse(one({ lyricChange: "Strings swell" })).success).toBe(false)
  })
  it("keeps the provider contract for anonymous, incomplete and ambiguous selections", () => {
    expect(beatWriter({ ...plan, technique: true }, scenes, slots)).toBeUndefined()
    expect(beatWriter(plan, [undefined, undefined], slots)).toBeUndefined()
    for (const visual of ["The camera pans past {slot:cyclist} as she waves.", "{slot:cyclist} is stationary.",
      "{slot:cyclist} holds {slot:missing}", "{slot:cyclist} looks like {slot:light}"]) {
      expect(beatWriter(plan, [{ ...scenes[0]!, visual, audio: [] }], slots)).toBeUndefined()
    }
  })
  it("requires edited reference tokens, keeps slot identifiers out and never invents a missing noun", () => {
    const writer = beatWriter({ ...plan, references: ["character", "object"] }, scenes, slots)!
    expect(writer.schema.safeParse(data).success).toBe(false)
    const result = writer.schema.parse({ clips: [{ ...data.clips[0], beats: [
      { ...first, names: ["@character_1", "@object_1"] }, { ...second, names: ["@character_1"] },
    ] }] })
    expect(result.clips[0]!.prompt).toContain("@character_1 stops and lifts @object_1.")
    const regular = beatWriter(plan, scenes, slots)!
    for (const names of [[], ["Someone"], ["{slot:cyclist}", "it"]]) {
      expect(regular.schema.safeParse(one({ names })).success).toBe(false)
    }
  })
  it("leaves actions and untimed lyrics out of a partial source shot even if the submitted boundaries claim a whole shot", () => {
    const shot = plan.shots[0]!
    const source = { shotStartSec: 4.25, keepFromSec: 4.25, keepToSec: 6 }
    const writer = beatWriter({ ...plan, shots: [{ ...shot, source }, plan.shots[1]!] }, scenes, slots)!
    const text = writer.schema.parse(one({ names: [] })).clips[0]!.prompt
    expect(text).not.toMatch(/lifts|été/)
    expect(text).toContain("déjà vu")
  })
  it("does not repeat a split beat or carry its action into either clip, even at a one millisecond split", () => {
    const writer = beatWriter({ ...plan, maxSeconds: 3 }, scenes, slots)!
    const result = writer.schema.parse({ clips: [
      { ...data.clips[0], endMs: 1999, beats: [{ ...first, names: [] }] },
      { ...data.clips[0], beats: [{ ...first, names: [] }, second] },
    ] })
    expect(JSON.stringify(result)).not.toMatch(/lifts|été|0s–0s/)
    expect(result.clips[1]!.prompt).toContain("0s–2s She nods.")
  })
  it.each([3, 5])("uses the output clock once at %ss, including a split between shots", targetSeconds => {
    const target = targetTimeline({ ...plan, targetSeconds, maxSeconds: Math.ceil(targetSeconds / 2) })!
    const edited = JSON.parse(target.edit(JSON.stringify({ ...plan, maxSeconds: target.maxSeconds })))
    const writer = beatWriter(edited, scenes, slots)!
    const result = writer.schema.parse({ clips: [
      { ...data.clips[0], endMs: targetSeconds * 500, beats: [first] },
      { ...data.clips[0], endMs: targetSeconds * 1000, beats: [second] },
    ] })
    expect(result.clips[0]!.prompt).toContain("l'été")
    expect(result.clips[1]!.prompt).not.toContain("l'été")
    expect(result.clips[1]!.prompt).toContain("déjà vu")
    expect(JSON.stringify(formatPrompts(result, "21:9"))).toContain("21:9 · " + Math.ceil(targetSeconds / 2) + "s")
  })
  it("requires all retained beats once and in order, with exact positive durations", () => {
    const writer = beatWriter(plan, scenes, slots)!
    for (const beats of [[second], [second, first], [first, first], [first, second, second]]) {
      expect(writer.schema.safeParse({ clips: [{ ...data.clips[0], beats }] }).success).toBe(false)
    }
    expect(writer.schema.safeParse({ clips: [{ ...data.clips[0], endMs: 3999 }] }).success).toBe(false)
  })
  it("corrects sung accents in place and distinguishes a one-word lyric from unrelated prose", () => {
    const writer = beatWriter(plan, scenes, slots)!
    const retyped = writer.schema.parse(one({ direction: "Music with a vocal singing 'l'ete est la' as the sun sets." }))
    expect(retyped.clips[0]!.prompt.match(/l'été est là/g)).toHaveLength(1)
    expect(retyped.clips[0]!.prompt).not.toContain("l'ete est la")
    const audio = [{ mode: "music" as const, content: "A voice singing 'Go'" }]
    const word = beatWriter(plan, [{ ...scenes[0]!, audio }, scenes[1]], slots)!
    expect(word.schema.parse(one({ direction: "Golden light." })).clips[0]!.prompt).toContain("“Go”")
  })
  it.each(["The rider lip-syncs", "A background vocalist sings", "A vocalist sings passionately",
    "The lead sings in Italian", "The chorus sings softly in French over strings",
    "A vocalist builds to the emotional phrase", "The singer carries the next line",
    "A vocalist sings a soaring line,", "A vocalist sings an emotional phrase,"])("keeps %s attached to a single lyric", cue => {
    const writer = beatWriter(plan, scenes, slots)!
    const text = writer.schema.parse(one({ direction: cue + " “l'été est là”." })).clips[0]!.prompt
    expect(text).toContain(cue + " “l'été est là”")
    expect(text.match(/l'été est là/g)).toHaveLength(1)
  })
  it("keeps a comma inside a sung quotation without restoring the line twice", () => {
    const writer = beatWriter(plan, scenes, slots)!
    const text = writer.schema.parse(one({ direction: "A vocalist sings “l'ete est la,” with a chorus." })).clips[0]!.prompt
    expect(text).toContain("A vocalist sings “l'été est là,” with a chorus.")
    expect(text.match(/l'été est là/g)).toHaveLength(1)
  })
  it("keeps a lyric's own comma and still restores missing words", () => {
    const audio = [{ mode: "music" as const, content: "A voice sings “Come home,”" }]
    const writer = beatWriter(plan, [{ ...scenes[0]!, audio }, scenes[1]], slots)!
    const text = writer.schema.parse(one({ direction: "A voice sings “Come home,” then fades." })).clips[0]!.prompt
    expect(text).toContain("“Come home,” then fades.")
    expect(text.match(/Come home/g)).toHaveLength(1)
    for (const direction of ["A voice sings “Come,” then fades.", "A voice says “Come home,” then fades."]) {
      expect(writer.schema.parse(one({ direction })).clips[0]!.prompt).toContain("Sung words “Come home,”")
    }
  })
  it("keeps spoken and printed words distinct from a matching lyric", () => {
    const writer = beatWriter(plan, scenes, slots)!
    for (const cue of ["The vocalist says", "A singer reads the sign", "The track is titled",
      "She sings a song called", "He sings while she says", "She sings. A sign reads"]) {
      const text = writer.schema.parse(one({ direction: cue + " “l'été est là”." })).clips[0]!.prompt
      expect(text).toContain("Sung words “l'été est là”")
    }
  })
  it("holds the last pose through a short audio tail without changing the source shot", () => {
    const writer = beatWriter({ ...plan, totalMs: 4064, maxSeconds: 5 }, scenes, slots)!
    const result = writer.schema.parse({ clips: [{ ...data.clips[0]!, endMs: 4064 }] })
    expect(result.clips[0]!.prompt).toContain("2s–4.1s She nods.")
    expect(plan.shots[1]!.source.keepToSec).toBe(11)
  })
  it("keeps a verified continuous join in one paragraph, without repeating quoted sung words", () => {
    const shots = plan.shots.map(s => ({ ...s, exit: { edit: "continue same take without a cut" } }))
    const writer = beatWriter({ ...plan, shots }, scenes, slots)!
    const text = writer.schema.parse(one({ direction: "A voice sings “l'été est là”." })).clips[0]!.prompt
    expect(text.match(/l'été est là/g)).toHaveLength(1)
    expect(text).toContain("”. 2s–4s")
  })
})
it("extracts quoted vocals without turning track names or descriptions into lyrics", () => {
  expect(sungWords("strings, vocal singing ‘l’amour’ and rapping «à demain»")).toEqual(["l’amour", "à demain"])
  expect(sungWords('a piece called "My Story" with a soaring vocal')).toEqual([])
  expect(sungWords("instrumental song with no vocals")).toEqual([])
  expect(sungWords("a male voice sings 'unclosed")).toEqual([])
})

it("does not restore a lyric twice when one sung quotation spans adjacent intact beats", () => {
  const adjacent = [scenes[0]!, { ...scenes[1]!, startSec: 6, endSec: 8 }]
  const shots = [plan.shots[0]!, { ...plan.shots[1]!, source: { keepFromSec: 6, keepToSec: 8 } }]
  const joined = one({ direction: "The rider sings “l'été est là déjà vu”." })
  const writer = beatWriter({ ...plan, shots }, adjacent, slots)!
  expect(writer.schema.parse(joined).clips[0]!.prompt).not.toContain("Sung words")
  const skipped = beatWriter(plan, scenes, slots)!
  expect(skipped.schema.parse(joined).clips[0]!.prompt).toContain("Sung words “déjà vu”")
  expect(writer.schema.parse(one({ direction: "A sign reads “l'été est là déjà vu”." })).clips[0]!.prompt)
    .toContain("Sung words “déjà vu”")
})

it("retains separate chorus lines when only the first has been sung", () => {
  const chorus = ["Ring, ring", "Gather by the fire"].map((line, i) => ({
    ...scenes[i]!, startSec: 2 * i, endSec: 2 * i + 2,
    audio: [{ mode: "music" as const, content: `Male vocals singing '${line}'` }],
  }))
  const shots = chorus.map(({ startSec, endSec }) => ({ startSec, endSec,
    source: { keepFromSec: startSec, keepToSec: endSec } }))
  const writer = beatWriter({ ...plan, shots }, chorus, slots)!
  const result = writer.schema.parse(one({ direction: "The vocalist sings “Ring, ring”." }))
  expect(result.clips[0]!.prompt).toContain("Sung words “Gather by the fire”")
})

describe("punctuation inside an attributed vocal", () => {
  const adjacent = [scenes[0]!, { ...scenes[1]!, startSec: 6, endSec: 8 }]
  const shots = [plan.shots[0]!, { ...plan.shots[1]!, source: { keepFromSec: 6, keepToSec: 8 } }]
  const writer = beatWriter({ ...plan, shots }, adjacent, slots)!
  const text = (direction: string) => writer.schema.parse(one({ direction })).clips[0]!.prompt
  it("keeps a sentence stop inside a vocal without repeating the line", () => {
    const prose = text("A voice sings “l'été est là.”")
    expect(prose.match(/l'été est là/g)).toHaveLength(1)
    expect(prose).toContain("Sung words “déjà vu”")
  })
  it.each(["", "."])("preserves an added comma only at a complete join with ending %s", end => {
    const sung = "A voice sings “l'été est là, déjà vu" + end + "”"
    expect(text(sung)).toContain(sung)
    expect(text(sung)).not.toContain("Sung words")
    const skipped = beatWriter(plan, scenes, slots)!
    expect(skipped.schema.parse(one({ direction: sung })).clips[0]!.prompt).toContain("Sung words “déjà vu”")
  })
  it.each(["A sign reads “l'été est là, déjà vu”", "She says “l'été est là.”",
    "A voice sings “l'été est là, déjà”", "A voice sings “l'été, est là, déjà vu”",
    "A voice sings “l'été est là, déjà vu again”", "A voice sings “l'été est là...”"])(
    "preserves both recorded lines when the evidence is incomplete (%s)", direction => {
      expect(text(direction)).toContain("Sung words “l'été est là”")
      expect(text(direction)).toContain("Sung words “déjà vu”")
    })
  it("never consumes the next lyric across a clip boundary or an explicit edit", () => {
    const sung = { ...first, direction: "The rider sings “l'été est là, déjà vu.”" }
    const split = beatWriter({ ...plan, shots, maxSeconds: 2 }, adjacent, slots)!
    const { clips } = split.schema.parse({ clips: [
      { intro: "The road.", endMs: 2000, beats: [sung] },
      { intro: "Dusk.", endMs: 4000, beats: [second] },
    ] })
    expect(clips[0]!.prompt).toContain("Sung words “l'été est là”")
    expect(clips[1]!.prompt).toContain("Sung words “déjà vu”")
    const instructions = "Change the second line to bonne nuit"
    const edited = beatWriter({ ...plan, shots, instructions }, adjacent, slots)!
    const replacement = { ...second, lyricChange: instructions, direction: "She sings “bonne nuit”." }
    const result = edited.schema.parse({ clips: [{ ...data.clips[0]!, beats: [sung, replacement] }] })
    expect(result.clips[0]!.prompt).toContain("Sung words “l'été est là”")
    expect(result.clips[0]!.prompt).not.toContain("Sung words “déjà vu”")
  })
  it("does not remove a second performance or mistake a short name for a sentence", () => {
    const chorus = ["Say hello", "Say hello.", "Dr"].map(words =>
      ({ mode: "music" as const, content: 'A voice sings “' + words + '”' }))
    const repeated = beatWriter(plan, [{ ...scenes[0]!, audio: chorus }, scenes[1]!], slots)!
    const result = repeated.schema.parse(one({ direction: "She sings “Say hello.” Then she sings “Dr.”" }))
    expect(result.clips[0]!.prompt).toContain("Sung words “Say hello” “Dr”.")
  })
})
