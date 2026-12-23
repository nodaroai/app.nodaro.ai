import { describe, expect, it, vi } from "vitest"
import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { sampleBeats, shotEvidence, promptEvidence } from "../video-prompt-evidence.js"

const { read, frames } = vi.hoisted(() => ({ read: vi.fn(), frames: vi.fn() }))
vi.mock("../supabase.js", () => ({ supabase: { from: () => ({
  select() { return this }, eq() { return this }, is() { return this }, in(key: string, tiers: string[]) {
    expect([key, tiers]).toEqual(["input_data->>llmModel", ["smart", "lite"]])
    return this
  }, maybeSingle: read,
}) } }))
vi.mock("../video-prompt-grid.js", () => ({ frameGrid: frames }))
vi.mock("../video-prompt-source.js", () => ({ promptSource: () => "verified-id" }))

const shot = (a: number, b: number, startSec = a) => ({
  startSec, endSec: startSec + b - a, source: { keepFromSec: a, keepToSec: b },
})
const film = {
  slots: [
    { slotId: "host", source: "wired-character" },
    { slotId: "guest", source: "wired-character" },
    { slotId: "glass", source: "wired-object", owner: { slotId: "host", relation: "held by" } },
  ],
  scenes: [
    { startSec: 0, endSec: 2, slotRefs: ["host", "glass", "guest"], visual: "{slot:host} holds {slot:glass}",
      transition: "continuous zoom into {slot:glass}", transitionOut: "cut" },
    { startSec: 2, endSec: 5, slotRefs: ["glass", "guest"], visual: "{slot:guest} on the ice" },
  ],
} as unknown as VideoAnalysisResult

it("keeps one held object and the correct miniature only across adjacent selections", () => {
  const [first] = shotEvidence(film, [shot(0, 2), shot(2, 4)])
  expect(first).toMatchObject({ owners: [{ id: "glass", slotId: "host", relation: "held by" }],
    enter: { target: "glass", inside: ["guest"] } })
  expect(shotEvidence(film, [shot(0, 1), shot(3, 4)])[0]).not.toHaveProperty("enter")
})
it("uses local edit times and excludes omitted footage even within the same shot", () => {
  const beats = sampleBeats([shot(1, 1.5, 0), shot(1.8, 2, 0.5)])
  expect(beats.every(f => f.at >= 1 && f.at < 1.5 || f.at >= 1.8 && f.at < 2)).toBe(true)
  expect(beats.at(-1)!.edit).toBeLessThan(0.7)
  expect(beats.at(-1)!.edit).toBeGreaterThan(0.5)
  expect(sampleBeats([shot(0, 4.2)])).toHaveLength(12)
  const many = sampleBeats(Array.from({ length: 200 }, (_, i) => shot(i, i + 1)))
  expect(many).toHaveLength(20)
  expect(many.at(-1)!.at).toBeGreaterThan(199)
})
it("keeps anonymized prompts text-only and adds a single transient image to a verified personal source", async () => {
  const request = (technique: boolean) => ({ maxRetries: 2, system: "writer", input: JSON.stringify({ technique, shots: [shot(0, 2)] }) })
  expect((await promptEvidence(request(true), "user"))?.content).toBe(request(true).input)
  expect(read).not.toHaveBeenCalled()
  read.mockResolvedValueOnce({ data: null })
  await expect(promptEvidence(request(false), "user")).rejects.toThrow("unavailable")
  expect(frames).not.toHaveBeenCalled()
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1] })
  const result = await promptEvidence(request(false), "user")
  expect(result?.content).toMatchObject([{ type: "text" }, { type: "text", text: expect.stringContaining("held by") },
    { type: "image_base64", data: "pixels" }])
  expect(result?.system).toContain("same pair")
})

import { formatPrompts, preparePromptShape } from "../video-prompt-format.js"
it.each([["1133:540", "21:9"], ["1:1.5456345", "2:3"], ["1080:1920", "9:16"]])("uses standard settings for %s and precise clip boundaries", (ratio, expected) => {
  const body = { input: JSON.stringify({ aspectRatio: ratio }), maxRetries: 2 }
  preparePromptShape(body)
  expect(JSON.parse(body.input).aspectRatio).toBe(expected)
  const clips = [{ prompt: '0.000–4.167s. 35.55mm lens. “1.234 seconds”', endMs: 4167 }, { prompt: "At 0.233 seconds", endMs: 27620 }]
  expect(formatPrompts({ clips }, expected)).toEqual({ clips: [
    { endMs: 4167, prompt: '0–4.2s. 35.55mm lens. “1.234 seconds”\n\n' + expected + ' · 5s' },
    { endMs: 27620, prompt: "At 0.2 seconds\n\n" + expected + " · 24s" },
  ] })
})

it("recovers the complete analyzed look for older briefs without treating cinema lenses as live action", async () => {
  const look = { styleId: "anime", style: "ink outlines", grade: "peach and blue", lighting: "sunset with soft fill",
    lens: "seamless infinite macro zoom", genre: "fashion ad", format: "35mm", influence: "surreal editorial" }
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: { ...film, look } } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1] })
  const input = JSON.stringify({ technique: false, instructions: "Change only the bag", shots: [shot(0, 2)] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const first = result?.content[0]
  if (!first || typeof first === "string" || first.type !== "text") throw Error("missing brief")
  const { styleId, ...words } = look
  expect(JSON.parse(first.text)).toEqual({ ...JSON.parse(input), look: { ...words, medium: styleId } })
  expect(result?.system).toContain("short story, global visual direction, then timed shots")
  expect(result?.system).toContain("subject movement separately before camera movement")
})

it("uses only the supplied look in anonymous mode, including uncatalogued media", async () => {
  const input = JSON.stringify({ technique: true, look: { styleId: "paper-mosaic", style: "collage" } })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(JSON.parse(result!.content as string).look).toEqual({ medium: "paper mosaic", style: "collage" })
})

it("keeps the two blondes and their props separate across the reveal after an age and hair edit", async () => {
  const slots = [
    { slotId: "red", source: "wired-character", description: "Blonde, dark sunglasses, red dress" },
    { slotId: "orange", source: "wired-character", description: "Silver hair, white sunglasses, gold choker, orange bikini" },
    { slotId: "tote", source: "wired-object", owner: { slotId: "red" } },
    { slotId: "glass", source: "wired-object", owner: { slotId: "orange" } },
    { slotId: "other", source: "wired-character" },
  ]
  const scenes = film.scenes.map((scene, i) => ({ ...scene, slotRefs: i ? ["orange", "glass"] : ["red", "tote", "orange"] }))
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: { slots, scenes } } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1, 2.1] })
  const input = JSON.stringify({ technique: false, subjects: slots.slice(0, 4), shots: [shot(0, 2), shot(2, 5)],
    instructions: "Make the woman holding the drink young and blonde" })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const block = result?.content[1]
  if (!block || typeof block === "string" || block.type !== "text") throw Error("missing observations")
  expect(JSON.parse(block.text.slice(block.text.indexOf("{"))).characters).toEqual([
    { id: "red", shots: [1], owned: ["tote"] },
    { id: "orange", shots: [1, 2], owned: ["glass"] },
  ])
  expect(result?.system).toContain("short unique identifier")
})

it("ties words to their performer while keeping voice-over and soundtrack cues separate", () => {
  const scenes = [{ ...film.scenes[0]!, audio: [
    { mode: "speech" as const, speakerSlot: "host", content: "No way.", voice: "whispered" },
    { mode: "speech" as const, content: "Later that day" },
    { mode: "music" as const, content: "female vocal singing 'l’amour m’ha parlé'" },
    { mode: "music" as const, content: "brass swell" },
  ] }]
  const [first] = shotEvidence({ ...film, scenes }, [shot(0, 2)])
  expect(first?.voices).toEqual([
    { layer: 1, performer: "host", line: "No way.", voice: "whispered" },
    { layer: 2, line: "Later that day" },
    { layer: 3, lyrics: ["l’amour m’ha parlé"] },
  ])
  expect(shotEvidence({ ...film, scenes }, [shot(0.5, 1)])[0]?.voices?.[0]).not.toHaveProperty("line")
})

it("distinguishes visible performance from a backing track without inventing a singer", async () => {
  const scenes = [{ ...film.scenes[0]!, visual: "{slot:host} lip-syncs while {slot:guest} listens",
    audio: [{ mode: "music", content: 'Singer singing “Turn around”' },
      { mode: "music", content: 'Instrumental theme titled "The River"' }] }]
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: { ...film, scenes } } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1] })
  const input = JSON.stringify({ technique: false, shots: [shot(0, 2)] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const block = result?.content[1]
  if (!block || typeof block === "string" || block.type !== "text") throw Error("missing observations")
  const [observed] = JSON.parse(block.text.slice(block.text.indexOf("{"))).shots
  expect(observed.visual).toBe(scenes[0]!.visual)
  expect(observed.voices).toEqual([{ layer: 1, lyrics: ["Turn around"] }])
  expect(result?.system).toContain("visible singer or lip-sync performance")
  expect(result?.system).toContain("background vocalist")
  expect(result?.system).toContain("speaking verb")
})
it("gives the writer one continuous take when adjacent frames disprove a reported cut", async () => {
  const setup = { camera: "static", shotType: "wide", storyJump: "continuous" }
  const input = JSON.stringify({ technique: false, shots: [
    { ...shot(0, 2), ...setup, transition: "hard cut" }, { ...shot(2, 5), ...setup },
  ] })
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "source" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1], continuous: [0] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(frames).toHaveBeenLastCalledWith("source", expect.any(Array), [{ i: 0, at: 2, claimed: true }], expect.any(Array), undefined)
  expect(result?.content).toMatchObject([{ text: expect.stringContaining("continue same take without a cut") },
    { type: "text" }, { type: "image_base64" }])
  expect(JSON.stringify(result?.content)).not.toContain("hard cut")
  expect(result?.system).toContain("END of its beat")
})

it("binds the approach to the held glass even when the ice is also shared", () => {
  const slots = [...film.slots.map(s => s.slotId === "glass" ? { ...s, label: "Cocktail Glass" } : s),
    { slotId: "ice", label: "Ice Cube", source: "wired-object" as const }]
  const link = (transition: string) => shotEvidence({ ...film, slots,
    scenes: film.scenes.map(s => ({ ...s, transition, slotRefs: ["ice", ...s.slotRefs!] })),
  } as VideoAnalysisResult, [shot(0, 2), shot(2, 5)])[0]?.enter
  expect(link("continuous zoom into the cocktail glass, whose ice cube fills the frame")).toMatchObject({
    target: "glass", owner: { slotId: "host", relation: "held by" }, inside: ["guest"],
  })
  expect(link("continuous zoom into the ice cube in the cocktail glass")?.target).toBe("ice")
  expect(link("continuous zoom into the reflections")?.target).toBeUndefined()
  expect(link("continuous zoom from {slot:host} into {slot:glass} past {slot:ice}")?.target).toBe("glass")
  expect(link("continuous zoom into the cocktail glassware")?.target).toBeUndefined()
  expect(link("cut to the cocktail glass")).toBeUndefined()
})

it("samples the off-axis target before the landing without exceeding the same grid", () => {
  const times = [0, 4.5, 8.833, 12.667, 16.833, 21.833, 24.985]
  const shots = times.slice(1).map((end, i) => shot(times[i]!, end))
  const frames = sampleBeats(shots, new Set([0, 1, 2, 3, 4]))
  expect(frames.length).toBeLessThanOrEqual(20)
  expect(frames.some(f => f.at >= 8.76 && f.at < 8.833)).toBe(true)
  expect(frames.some(f => f.at > 7.6 && f.at < 8.1)).toBe(true)
  for (const s of shots) expect(frames.some(f => f.at >= s.startSec && f.at < s.endSec)).toBe(true)
})

it("maps a tracked center back to the edit clock without confusing garment side with camera drift", async () => {
  const camera = "tracking right, then push-in drifting right onto the viewer-left print, then roll clockwise"
  const input = JSON.stringify({ technique: false, shots: [
    { ...shot(1, 2, 0), camera }, shot(2, 2.3, 1),
  ] })
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0], anchors: [{ i: 0, sampleSourceSec: 2.2,
    secondsBeforeSample: .9, xPercent: 48, yPercent: 36, staysNearHorizontalCenter: true, localRotation: "stable" }] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(frames).toHaveBeenLastCalledWith("own", expect.any(Array), [], [{ i: 0, from: 1, until: 2.3 }], undefined)
  const text = JSON.stringify(result?.content)
  expect(text).toContain("tracking right, then push-in onto the viewer-left print, then roll clockwise")
  expect(text).toContain("earlierEditSec\\\":0.3")
  expect(result?.system).toContain("SAME moving patch")
  expect(result?.system).toContain("transfer weight")
})

it("anchors the reveal to delivered frames on both sides, never the rest of the next shot", async () => {
  const input = JSON.stringify({ technique: false, shots: [shot(0, 2), shot(2, 5)] })
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [.24, 1.64, 1.94, 2.24, 4.75] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const block = result?.content[1] as { text: string }
  const observed = JSON.parse(block.text.slice(block.text.indexOf("{")))
  expect(observed.shots[0].enter.revealFrames).toEqual([
    { cell: 1, editSec: .2 }, { cell: 2, editSec: 1.6 }, { cell: 3, editSec: 1.9 }, { cell: 4, editSec: 2.2 },
  ])
  expect(result?.system).toContain("last observed pre-reveal pose and scale")
})

async function revealRequest(times: number[], sampleStart = 1.2, centered = true, targetSeconds = 4) {
  const camera = "tracking right, then push-in drifting right and down onto the viewer-left print at frame right"
  const visual = "She walks to frame right. The camera pushes in, drifting left onto her left lapel."
  const source = { ...film, scenes: [{ ...film.scenes[0], visual }, film.scenes[1]] }
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: source } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times, anchors: [{ i: 0, sampleSourceSec: 2.2,
    secondsBeforeSample: 2.2 - sampleStart, xPercent: centered ? 51 : 29, yPercent: 37,
    staysNearHorizontalCenter: centered, localRotation: "variable" }] })
  const input = JSON.stringify({ technique: false, totalMs: 4000, durationSec: 4, targetSeconds, maxSeconds: 6,
    shots: [{ ...shot(1, 2, 0), camera, visual }, shot(2, 5, 1)] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const [plan, grid] = result!.content as { text: string }[]
  const observed = JSON.parse(grid!.text.slice(grid!.text.indexOf("{")))
  return { shot: JSON.parse(plan!.text).shots[0], observation: observed.shots[0], camera, visual }
}

it.each([3, 6])("keeps reveal cues on one evidence clock for the %is target", async target => {
  const { observation } = await revealRequest([.4, .8, 1.2, 3.9], 1.4, true, target)
  const clock = target === 6 ? 4 : target
  expect(observation.enter.revealFrames).toEqual([1, 2, 3].map(cell => ({ cell, editSec: cell * clock / 10 })))
  expect(observation.enter.trackedReveal).toMatchObject({ earlierEditSec: clock / 10, sampleEditSec: 3 * clock / 10 })
})

it("keeps vertical motion, garment side, actor path and initial tracking independent", async () => {
  const { shot, observation } = await revealRequest([.4, .8, 1.2])
  expect(shot.camera).toBe("tracking right, then push-in drifting down onto the viewer-left print")
  expect(shot.visual).toBe("She walks to frame right. The camera pushes in onto her left lapel.")
  expect(observation.visual).toBe(shot.visual)
  expect(observation.enter.trackedReveal).not.toHaveProperty("localRotation")
})

it("retains lateral directions for an off-axis move and abstains on one-sided evidence", async () => {
  const side = await revealRequest([.4, .8, 1.2], 1.2, false)
  expect(side.shot.camera).toBe(side.camera)
  expect(side.observation.visual).toBe(side.visual)
  for (const times of [[.4, .8], [1.1, 1.2]]) {
    const { shot, camera, observation } = await revealRequest(times, 2.01)
    expect(shot.camera).toBe(camera)
    expect(observation.enter).not.toHaveProperty("trackedReveal")
    expect(observation.enter).not.toHaveProperty("revealFrames")
  }
})

it("gives the writer source exits and frame labels for a single expanded clip", async () => {
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1, 2, 3.8] })
  const input = JSON.stringify({ technique: false, durationSec: 4, totalMs: 4000, targetSeconds: 6,
    maxSeconds: 6, shots: [shot(0, 2), shot(3, 5, 2)] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const [plan, grid] = result!.content as { text: string }[]
  expect(JSON.parse(plan!.text)).toMatchObject({
    durationSec: 6, totalMs: 6000, sourceTotalMs: 4000,
    shots: [{ endSec: 2, exit: { atSec: 2, edit: "selection splice" } },
      { startSec: 2, endSec: 4, source: { keepFromSec: 3, keepToSec: 5 } }],
  })
  expect(grid!.text).toContain('"editSeconds":[0.1,2,3.8]')
  expect(result?.system).toContain("exactly 6000 ms")
  expect(result?.system).toContain("absolute endMs for every beat")
  expect(result?.system).toContain("360 words")
  expect(result?.system).toContain("Plan the extra seconds")
  expect(result?.beatSchema).toBeDefined()
  expect(result?.target?.endMs).toBe(6000)
  expect(frames.mock.calls.at(-1)?.[4](2)).toBe(2)
  expect(result?.system).not.toContain("ALREADY use the new edit clock")
  expect(result?.system).toContain("source clock")
  expect(result?.system).toContain("150 words per beat")
  expect(frames.mock.calls.at(-1)?.[1].at(-1).at).toBeLessThan(5)
})

it("fits a private technique selection into a single shorter clip without fetching media", async () => {
  const input = JSON.stringify({ technique: true, durationSec: 52.112, totalMs: 52112,
    targetSeconds: 45, maxSeconds: 45, shots: [shot(0, 52)] })
  const calls = read.mock.calls.length
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(read.mock.calls.length).toBe(calls)
  expect(JSON.parse(result!.content as string)).toMatchObject({
    durationSec: 45, totalMs: 45000, shots: [{ endSec: 45, source: { keepToSec: 52 } }],
  })
  expect(result?.system).toContain("Shorten pauses")
  expect(result?.system).toContain("900 words")
  expect(result?.system).not.toContain("Plan the extra seconds")
})

it("requests only the selected placeholders while retaining action, speech and visual evidence", async () => {
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1] })
  const input = JSON.stringify({ technique: false, references: ["character", "object"],
    shots: [{ ...shot(0, 2), audio: [{ mode: "speech", content: "No way." }] }] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(result?.system).toContain("The selected categories are: character, object.")
  const { referenceKey } = JSON.parse((result!.content as { text: string }[])[1]!.text.replace(/^[^{]*/, ""))
  expect(referenceKey.map((k: { token: string }) => k.token)).toEqual(["@character_1", "@object_1", "@character_2"])
  // This selection has no recorded beats, and still has to return the guide.
  expect(result?.beatSchema).toBeDefined()
  expect(JSON.stringify(result?.content)).toContain("No way.")
  expect(JSON.stringify(result?.content)).toContain("pixels")
})

it("keeps recorded language distinct from direction and limits zoom rules to actual approaches", async () => {
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1] })
  const input = JSON.stringify({ technique: false, language: "Italian", shots: [shot(0, 1)] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const [block] = result!.content as { text: string }[]
  expect(JSON.parse(block!.text).sourceAudioLanguage).toBe("Italian")
  expect(JSON.parse(block!.text)).not.toHaveProperty("language")
  expect(result?.system).not.toContain("SAME moving patch")
  expect(result?.system).toContain("viewer-left")
})

it("re-edits selected ranges without restoring omitted dialogue or rescaling observations", async () => {
  const shots = [shot(0, 20), { ...shot(25, 45, 20), audio: ["Omit these words"] }, shot(60, 80, 40)]
  const input = JSON.stringify({ technique: true, instructions: "Use a blue coat", durationSec: 60,
    totalMs: 60000, targetSeconds: 15, maxSeconds: 10, shots })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(JSON.parse(result!.content as string)).toMatchObject({
    totalMs: 15000, sourceTotalMs: 60000, instructions: "Use a blue coat", shots,
  })
  expect(result?.system).toContain("Smart shorten")
  const parse = result!.beatSchema!
  const clip = (shot: number, endMs: number, direction = "He stops.") =>
    ({ endMs, intro: "A blue coat.", beats: [{ shot, endMs, direction }] })
  const a = clip(1, 7000, 'She whispers "Wait."')
  const b = clip(3, 15000)
  expect(parse.parse({ clips: [a, b] })).toEqual({ clips: [
    { endMs: 7000, prompt: 'A blue coat.\n\nShe whispers "Wait."' },
    { endMs: 15000, prompt: "A blue coat.\n\nHe stops." },
  ] })
  for (const clips of [[a], [b], [a, clip(4, 15000)], [clip(2, 7000), clip(1, 15000)],
    [a, { ...b, beats: [] }], [a, { ...b, beats: a.beats }], [a, clip(3, 15000, " ")]]) {
    expect(parse.safeParse({ clips }).success).toBe(false)
  }
  const split = { ...b, beats: [...clip(1, 9500).beats, ...b.beats] }
  expect(parse.parse({ clips: [a, split] }).clips[1]?.prompt).toContain("2.5s–8s")
})

it("keeps the source clock on a tracked reveal during smart shortening", async () => {
  const { observation } = await revealRequest([.4, .8, 1.2, 3.9], 1.4, true, 2)
  expect(observation.enter.trackedReveal).toMatchObject({ earlierEditSec: .4, sampleEditSec: 1.2 })
})

describe("music across cuts", () => {
  const music = { mode: "music", content: "same band, changing riff" }
  const scored = (i: number) => ({ ...shot(i, i + 1), audio: [music] })
  const request = (shots: unknown[], technique = true) => ({
    maxRetries: 2, system: "writer", input: JSON.stringify({ technique, shots }),
  })

  it("directs one continuous performance through picture cuts, vocal fragments and a synchronized effect", async () => {
    const shots = Array.from({ length: 21 }, (_, i) => scored(i))
    shots[6]!.audio.push({ mode: "sfx", content: "door slams" })
    shots[10]!.audio.push({ mode: "speech", content: "first half" })
    shots[11]!.audio.push({ mode: "speech", content: "second half" })
    const result = await promptEvidence(request(shots), "user")
    expect(result?.system).toContain("shots 1–21")
    expect(result?.system).toContain("picture only")
    expect(result?.system).toContain("one uninterrupted")
    expect(result?.system).toContain("lyric")
    expect(result?.system).not.toContain(music.content)
    expect(JSON.parse(result?.content as string).shots[6].audio).toEqual(shots[6]!.audio)
  })

  it("does not bridge skipped footage, absent music or blank cues", async () => {
    const shots = [scored(0), scored(1), scored(4), scored(5), shot(6, 7), scored(7),
      { ...shot(8, 9), audio: [{ mode: "music", content: " " }] }, scored(9)]
    const result = await promptEvidence(request(shots), "user")
    expect(result?.system).toContain("shots 1–2, 3–4.")
    expect(result?.system).toContain("song changes")
    expect((await promptEvidence(request([scored(0), shot(1, 2), scored(2)]), "user"))?.system)
      .toBe((await promptEvidence(request([shot(0, 1), shot(1, 2), shot(2, 3)]), "user"))?.system)
  })

  it("applies music direction to the frame-backed writer without changing user instructions", async () => {
    read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
    frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1, 3] })
    const shots = [shot(0, 2), shot(2, 5)].map(s => ({ ...s, audio: [music] }))
    const body = request(shots, false)
    const instructions = "Fade out after the first line"
    body.input = JSON.stringify({ ...JSON.parse(body.input), instructions })
    const result = await promptEvidence(body, "user")
    expect(result?.system).toContain("shots 1–2.")
    expect(result?.system).toContain("user edits take priority")
    expect(result?.content).toMatchObject([{ text: expect.stringContaining(instructions) }, {}, {}])
  })
})

describe("subtitles and vocal continuity in saved analyses", () => {
  const music = { mode: "music", content: "steady drums" }
  const line = (i: number, text: string, voice = "powerful rock vocal") => ({
    ...shot(i, i + 1), textKind: "subtitle", text: "אור חדש",
    audio: [music, { mode: "speech", speakerSlot: "lead", content: text, voice }],
  })
  async function write(shots: unknown[]) {
    read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
    frames.mockResolvedValueOnce({ jpeg: "pixels", times: [.1, 1.2] })
    return (await promptEvidence({ maxRetries: 2, system: "writer",
      input: JSON.stringify({ technique: false, shots }) }, "user"))!.system
  }
  it("keeps one timed quotation across a sung speech-layer cut and repeats source subtitles", async () => {
    const system = await write([line(0, "Chase the copper"), line(1, "sun")])
    expect(system).toContain("one flowing phrase")
    expect(system).toContain("lip sync")
    expect(system).toContain("burned-in subtitles")
    expect(system).toContain("right-to-left")
    expect(system).toContain("watermark")
    expect(system).not.toContain("אור חדש")
    expect(system).not.toContain("Chase the copper")
  })
  it("leaves spoken dialogue, incidental music and graphics unchanged", async () => {
    const dialogue = [line(0, "Wait", "soft speech"), line(1, "Go", "loud speech")]
    const base = await write(dialogue.map(s => ({ ...s, text: "" })))
    expect(base).not.toContain("one flowing phrase")
    expect(base).not.toContain("burned-in subtitles")
    for (const textKind of ["title", "caption", "logo", "lower-third", undefined]) {
      expect(await write(dialogue.map(s => ({ ...s, textKind })))).toBe(base)
    }
    expect(await write(dialogue)).toContain("burned-in subtitles")
  })
  it("does not connect nonadjacent selections or anonymized prompts", async () => {
    const shots = [line(0, "Chase the copper"), line(3, "sun")]
    expect(await write(shots)).not.toContain("one flowing phrase")
    const result = await promptEvidence({ maxRetries: 2, system: "writer",
      input: JSON.stringify({ technique: true, shots: [line(0, "Chase the copper"), line(1, "sun")] }) }, "user")
    expect(result?.system).not.toContain("burned-in subtitles")
    expect(result?.system).not.toContain("one flowing phrase")
  })
})
