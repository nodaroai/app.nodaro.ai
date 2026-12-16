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
