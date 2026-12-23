import { describe, expect, it } from "vitest"
import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { beatWriter } from "../video-prompt-beats.js"
import { fitsTimeline } from "../video-prompt-duration.js"
import { formatPrompts } from "../video-prompt-format.js"
import { guidedClips, referenceGuide } from "../video-prompt-guide.js"
import { shortEditSchema } from "../video-prompt-short-edit.js"
import { structuredJsonSchema } from "../llm/structured.js"

const slots = [
  { slotId: "man", source: "wired-character", label: "Protagonist", description: "Curly brown hair, blue pajamas",
    variations: [{ variationId: "costume", label: "White suit", description: "Platinum hair, white suit" }] },
  { slotId: "cat", source: "wired-creature", label: "Black cat", description: "A black cat" },
  { slotId: "house", source: "wired-location", label: "House", description: "A white house" },
  { slotId: "watch", source: "wired-object", label: "Watch", description: "A steel watch",
    owner: { slotId: "man", relation: "worn by" } },
] as unknown as VideoAnalysisResult["slots"]
const scenes = [
  { startSec: 0, endSec: 2, slotRefs: ["man", "house", "watch"], visual: "{slot:man} opens the door." },
  { startSec: 2, endSec: 4, slotRefs: ["man", "cat"], slotVariations: { man: "costume" }, visual: "{slot:man} strokes {slot:cat}." },
  { startSec: 4, endSec: 6, slotRefs: ["man"], visual: "{slot:man} waves." },
] as unknown as VideoAnalysisResult["scenes"]
const guide = () => referenceGuide(slots, scenes, ["character"])
const row = (token: string, name: string, description = name + " in detail") => ({ token, name, description })
const man = row("@character_1", "Protagonist")
const suit = row("@character_1_look_2", "Protagonist white suit")
const cat = row("@character_2", "Cat")

describe("the key given to the writer", () => {
  it("lists each entity and look once, linked, with the shots it applies to", () => {
    expect(guide().key).toMatchObject([
      { token: "@character_1", shots: [1, 3], label: "Protagonist", description: "Curly brown hair, blue pajamas",
        items: [{ relation: "worn by", label: "Watch", token: undefined }] },
      { token: "@character_1_look_2", sameAs: "@character_1", shots: [2], look: "White suit", description: "Platinum hair, white suit" },
      { token: "@character_2", shots: [2], label: "Black cat" },
    ])
  })
  it("keeps one plain reference when the selection shows only one state, even a changed one", () => {
    const key = referenceGuide(slots, [scenes[1]!], ["character"]).key
    expect(key.map(k => [k.token, k.sameAs])).toEqual([["@character_1", undefined], ["@character_2", undefined]])
    expect(key[0]!.description).toBe("Platinum hair, white suit")
  })
  it("points a worn item at its own token when objects are references too", () => {
    const key = referenceGuide(slots, scenes, ["character", "object"]).key
    expect(key[0]!.items?.[0]?.token).toBe("@object_1")
  })
  it("treats a binding to an undeclared look as the default", () => {
    const stray = { ...scenes[0]!, slotVariations: { man: "dream" } }
    expect(referenceGuide(slots, [stray, scenes[2]!], ["character"]).key).toHaveLength(1)
  })
})

describe("naming the references", () => {
  const clips = [{ endMs: 4000, prompt: "@character_1 runs. The same man, now @character_1_look_2, pets @character_2." },
    { endMs: 6000, prompt: "@character_1's hand waves." }]
  const segments = [{ startMs: 0, endMs: 2000, text: "@character_1 runs" }, { startMs: 2000, endMs: 4000, text: "@character_1_look_2 pets @character_2" },
    { startMs: 4000, endMs: 5000, text: "@character_1" }, { startMs: 5000, endMs: 6000, text: "@character_1" }]
  const done = (rows = [man, suit, cat], from = clips) => {
    const result = guide().finish(from, rows, segments)
    if ("problem" in result) throw new Error(result.problem)
    return result
  }
  it("writes the names into the prompts and links looks, clips, times and source", () => {
    const { clips: out, references } = done()
    expect(out.map(c => c.prompt)).toEqual([
      "@protagonist runs. The same man, now @protagonist-white-suit, pets @cat.", "@protagonist's hand waves."])
    expect(references).toEqual([
      { token: "protagonist", name: "Protagonist", category: "character", description: man.description, clips: [0, 1],
        spans: [[0, 2000], [4000, 6000]], source: { slotId: "man" } },
      { token: "protagonist-white-suit", name: "Protagonist white suit", category: "character", base: "protagonist",
        description: suit.description, clips: [0], spans: [[2000, 4000]], source: { slotId: "man", variationId: "costume" } },
      { token: "cat", name: "Cat", category: "character", description: cat.description, clips: [0], spans: [[2000, 4000]], source: { slotId: "cat" } },
    ])
  })
  it("separates clashing names and replaces ones a mention cannot use", () => {
    expect(done([row("@character_1", "Man"), row("@character_1_look_2", "Man"), row("@character_2", "חתול")]).references.map(r => r.token))
      .toEqual(["man", "man-b", "character-2"])
    expect(done([row("@character_1", "3D hero"), suit, cat]).references[1]!.base).toBe("character-1")
  })
  it("drops a reference an edit removed, but keeps the base a look is made from", () => {
    const only = [{ endMs: 6000, prompt: "@character_1_look_2 waves." }]
    const { references } = done([man, suit, cat], only)
    expect(references.map(r => [r.token, r.clips])).toEqual([["protagonist", []], ["protagonist-white-suit", [0]]])
  })
  it("takes an entity the analysis missed under the next number", () => {
    const { references } = done([man, row("@character_3", "Passerby")], [{ endMs: 6000, prompt: "@character_1 greets @character_3" }])
    expect(references[1]).toMatchObject({ token: "passerby", category: "character" })
    expect(references[1]).not.toHaveProperty("source")
  })
  it.each([
    ["a missing entry", [man, cat], clips, "@character_1_look_2"],
    ["a repeated entry", [man, man, suit, cat], clips, "once"],
    ["an unknown look", [man], [{ endMs: 6000, prompt: "@character_2_look_2 sits" }], "not in referenceKey"],
    ["an unselected category", [man], [{ endMs: 6000, prompt: "@object_1 falls" }], "not in referenceKey"],
    ["a token in a description", [man, suit, { ...cat, description: "Held by @character_1" }], clips, "in words"],
  ])("asks for a repair of %s", (_, rows, from, message) => {
    expect(guide().finish(from, rows, segments)).toEqual({ problem: expect.stringContaining(message) })
  })
})

describe("the writers return the guide beside the clips", () => {
  const plan = { technique: false, references: ["character"], maxSeconds: 45, totalMs: 6000,
    shots: scenes.map(s => ({ startSec: s.startSec, endSec: s.endSec, source: { keepFromSec: s.startSec, keepToSec: s.endSec } })) }
  const beat = (shot: number, names: string[]) => ({ shot, opening: "", names, direction: "Hold.", actionChange: "", lyricChange: "" })
  const beats = [beat(1, ["@character_1"]), beat(2, ["@character_1_look_2", "@character_2"]), beat(3, ["@character_1"])]
  const answer = (over = {}) => ({ references: [man, suit, cat], clips: [{ endMs: 6000, intro: "A day.", beats }], ...over })
  const recorded = beatWriter(plan, scenes, slots, undefined, guide())!.schema

  it("requires the token of the look worn in each recorded shot", () => {
    const result = recorded.parse(answer())
    expect(result.clips[0]!.prompt).toContain("2s–4s @protagonist-white-suit strokes @cat.")
    expect(result.references?.map(r => r.spans)).toEqual([[[0, 2000], [4000, 6000]], [[2000, 4000]], [[2000, 4000]]])
    const wrong = recorded.safeParse(answer({ clips: [{ endMs: 6000, intro: "A day.", beats: [beats[0], beat(2, ["@character_1", "@character_2"]), beats[2]] }] }))
    expect(JSON.stringify(wrong.error)).toContain("@character_1_look_2, @character_2")
  })
  it("asks the provider for references and survives the final formatting", () => {
    const wire = structuredJsonSchema(recorded) as { required: string[] }
    expect(wire.required).toEqual(expect.arrayContaining(["references", "clips"]))
    const stored = formatPrompts(recorded.parse(answer()), "16:9") as { references: unknown[]; clips: { prompt: string }[] }
    expect(stored.references).toHaveLength(3)
    expect(stored.clips[0]!.prompt).toMatch(/@protagonist[^]*16:9 · 6s$/)
  })
  it("works for shortened edits and for selections without recorded beats", () => {
    const short = shortEditSchema({ totalMs: 3000, maxSeconds: 45, shots: plan.shots.map(() => ({})) }, new Set(), guide())
    const cut = short.parse({ references: [man, suit], clips: [{ endMs: 3000, intro: "A day.",
      beats: [{ shot: 1, endMs: 1000, direction: "@character_1 runs." }, { shot: 2, endMs: 3000, direction: "@character_1_look_2 sits." }] }] })
    expect(cut.references?.map(r => r.spans)).toEqual([[[0, 1000]], [[1000, 3000]]])
    const plain = guidedClips(guide(), { endMs: 6000, maxSeconds: 45 }, fitsTimeline)
    expect(plain.parse({ references: [man], clips: [{ endMs: 6000, prompt: "@character_1 runs." }] })).toMatchObject({
      clips: [{ prompt: "@protagonist runs." }], references: [{ spans: [[0, 6000]] }] })
    expect(plain.safeParse({ references: [man], clips: [{ endMs: 5000, prompt: "@character_1 runs." }] }).success).toBe(false)
  })
  it("adds nothing without a guide", () => {
    const writer = beatWriter({ ...plan, references: undefined }, scenes, slots)!
    const names = [["He"], ["He", "a cat"], ["He"]]
    expect(writer.schema.parse({ clips: [{ endMs: 6000, intro: "A day.", beats: beats.map((b, i) => ({ ...b, names: names[i]! })) }] }))
      .not.toHaveProperty("references")
  })
})
