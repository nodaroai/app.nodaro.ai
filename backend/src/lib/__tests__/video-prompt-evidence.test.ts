import { expect, it, vi } from "vitest"
import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { sampleBeats, shotEvidence, promptEvidence } from "../video-prompt-evidence.js"

const { read, frames } = vi.hoisted(() => ({ read: vi.fn(), frames: vi.fn() }))
vi.mock("../supabase.js", () => ({ supabase: { from: () => ({
  select() { return this }, eq() { return this }, is() { return this }, maybeSingle: read,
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

it("gives the writer one continuous take when adjacent frames disprove a reported cut", async () => {
  const setup = { camera: "static", shotType: "wide", storyJump: "continuous" }
  const input = JSON.stringify({ technique: false, shots: [
    { ...shot(0, 2), ...setup, transition: "hard cut" }, { ...shot(2, 5), ...setup },
  ] })
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "source" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1], continuous: [0] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(frames).toHaveBeenLastCalledWith("source", expect.any(Array), [{ i: 0, at: 2, claimed: true }])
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

it("retimes exits and frame labels only after reading the selected source frames", async () => {
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1, 2, 3.8] })
  const input = JSON.stringify({ technique: false, durationSec: 4, totalMs: 4000, targetSeconds: 6,
    maxSeconds: 6, shots: [shot(0, 2), shot(3, 5, 2)] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  const [plan, grid] = result!.content as { text: string }[]
  expect(JSON.parse(plan!.text)).toMatchObject({
    durationSec: 6, totalMs: 6000, sourceTotalMs: 4000,
    shots: [{ endSec: 3, exit: { atSec: 3, edit: "selection splice" } },
      { startSec: 3, endSec: 6, source: { keepFromSec: 3, keepToSec: 5 } }],
  })
  expect(grid!.text).toContain('"editSeconds":[0.15,3,5.7]')
  expect(result?.system).toContain("exactly 6000 ms")
  expect(result?.target?.endMs).toBe(6000)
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
})

it("requests only the selected placeholders while retaining action, speech and visual evidence", async () => {
  read.mockResolvedValueOnce({ data: { input_data: { videoUrl: "own" }, output_data: { json: film } } })
  frames.mockResolvedValueOnce({ jpeg: "pixels", times: [0.1] })
  const input = JSON.stringify({ technique: false, references: ["character", "object"],
    shots: [{ ...shot(0, 2), audio: [{ mode: "speech", content: "No way." }] }] })
  const result = await promptEvidence({ input, system: "writer", maxRetries: 2 }, "user")
  expect(result?.system).toContain("@character_1, @object_1")
  expect(result?.system).not.toContain("@location_1")
  expect(result?.system).toContain("stable token per entity across all clips")
  expect(JSON.stringify(result?.content)).toContain("No way.")
  expect(JSON.stringify(result?.content)).toContain("pixels")
})
