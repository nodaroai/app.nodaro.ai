import { expect, it } from "vitest"
import { checkRefVideoDurations, checkRefAudioRules } from "@nodaro/shared/models"
import { buildPixverseV7Request as build } from "../pixverse-v7.js"

it("selects text and exact-frame endpoints with distinct aspect handling", () => {
  expect(build("hello", undefined, undefined, undefined)).toMatchObject({
    model: "pixverse-v7/text-to-video",
    input: { prompt: "hello", duration: 10, quality: "1080p", aspect_ratio: "16:9", generate_audio_switch: true },
  })
  expect(build("move", 60, "1:1", "start", { resolution: "2k", sound: false }).input).toEqual({
    prompt: "move", duration: 60, quality: "2k", image_urls: ["start"], generate_audio_switch: false,
  })
})
it("binds unique names and normalizes platform mentions with separating spaces", () => {
  const result = build("@hero:image1 follows @video1, with @audio_1.", 3, "auto", undefined, {
    referenceImageUrls: ["i"], referenceVideoUrls: ["v"], referenceAudioUrls: ["a"],
  })
  expect(result.model).toBe("pixverse-v7/reference-to-video")
  expect(result.input).toMatchObject({
    prompt: "@hero follows @video1 , with @audio1 .", aspect_ratio: "auto",
    image_references: [{ image_url: "i", ref_name: "hero" }],
    video_references: [{ video_url: "v", ref_name: "video1" }],
    audio_references: [{ audio_url: "a", ref_name: "audio1" }],
  })
})
it("enforces visual, name, count and duration limits", () => {
  expect(() => build("x", 3, "", undefined, { referenceAudioUrls: ["a"] })).toThrow()
  expect(() => build("@x:image1 @x:video1", 3, "", undefined, { referenceImageUrls: ["i"], referenceVideoUrls: ["v"] })).toThrow()
  expect(() => build("x", 3, "", undefined, { referenceImageUrls: Array(31).fill("i") })).toThrow()
  expect(() => build("x", 3, "", undefined, { referenceVideoUrls: Array(6).fill("v") })).toThrow()
  expect(() => build("x", 3, "", "i", { referenceAudioUrls: Array(6).fill("a") })).toThrow()
  expect(checkRefVideoDurations("pixverse-v7", [15, 15], 60).ok).toBe(true)
  expect(checkRefVideoDurations("pixverse-v7", [15, 15.1], 60).ok).toBe(false)
  expect(checkRefAudioRules("pixverse-v7", [15, 16].map(durationSec => ({ durationSec, formatNames: ["mp3"] }))).ok).toBe(false)
})

it("rejects undeclared seats, respects the prompt cap and keeps generated names distinct", () => {
  expect(() => build("@hero:image2 runs", 3, "", undefined, { referenceImageUrls: ["i"] })).toThrow()
  expect(() => build("@audio1 sings", 3, "", undefined, { referenceImageUrls: ["i"] })).toThrow()
  expect(build("s".repeat(21000), 3, "", undefined).input.prompt).toHaveLength(20000)
  const refs = build("@image_2 follows @image_1", 3, "", "frame", { referenceImageUrls: ["ref"] })
  expect(refs.input.image_references).toEqual([{ image_url: "ref", ref_name: "image1" }, { image_url: "frame", ref_name: "image2" }])
  expect(refs.input.prompt).toBe("@image2 follows @image1 Use @image2 as the opening (first) frame of the video.")
  const named = build("@hero:image2 walks", 3, "", "frame", { referenceImageUrls: ["ref"] })
  expect(named.input.prompt).toContain("Use @hero as the opening")
  expect(() => build("s".repeat(20000), 3, "", "frame", { referenceImageUrls: ["ref"] })).toThrow(/Shorten/)
})

it("rejects oversized aliases and expanded prompts before dispatch", () => {
  const refs = { referenceImageUrls: ["image"] }
  expect(() => build("@" + "a".repeat(65) + ":image1", 5, "16:9", undefined, refs)).toThrow(/64 characters/)
  expect(() => build("@" + "a".repeat(64) + ":image1 " + "@image1 ".repeat(350), 5, "16:9", undefined, refs)).toThrow(/Shorten/)
})

it("keeps a promptless first frame eligible only for a supplier that accepts it", () => {
  expect(build("", 5, undefined, "start").input).not.toHaveProperty("prompt")
})
