/** The frames one run of a video sends, what a Scene hands on, and whether added pictures stay references. */
import { describe, expect, it } from "vitest"
import { addedPicturesStayReferences, framesOfVideoRun, sceneOutput } from "@nodaro/render-rules"

const frames = (given: Partial<Parameters<typeof framesOfVideoRun>[0]>) => {
  const { startFrameUrl, endFrameUrl } = framesOfVideoRun({ provider: "kling-turbo", ...given })
  return [startFrameUrl, endFrameUrl]
}

describe("the frames of a video run", () => {
  it("start from the wire, then the one picked, then a picture with no place, then the stored one", () => {
    const all = { start: "wired", pickedStart: "picked", main: "main", stored: "stored" }
    expect(frames(all)).toEqual(["wired", undefined])
    expect(frames({ ...all, start: undefined })).toEqual(["picked", undefined])
    expect(frames({ main: "main", stored: "stored" })).toEqual(["main", undefined])
    expect(frames({ stored: "stored", end: "end" })).toEqual(["stored", "end"])
    expect(frames({ start: "", main: "main", end: "wired end", pickedEnd: "picked end" })).toEqual(["main", "wired end"])
  })

  it("an end alone stays the end where the model takes one, and is the start elsewhere", () => {
    expect(frames({ end: "end", provider: "seedance-2" })).toEqual([undefined, "end"])
    expect(frames({ pickedEnd: "end", provider: "kling-4-keyframes" })).toEqual([undefined, "end"])
    expect(frames({ end: "end" })).toEqual(["end", undefined])
    expect(frames({ end: "end", provider: undefined })).toEqual(["end", undefined])
    expect(frames({})).toEqual([undefined, undefined])
  })

  it("an end alone stays the end when it goes as a reference picture, which is named by its place", () => {
    expect(frames({ end: "end", provider: "veo3_lite", sentAsReferences: true })).toEqual([undefined, "end"])
    expect(frames({ start: "start", end: "end", provider: "veo3_lite", sentAsReferences: true })).toEqual(["start", "end"])
  })
})

it("a Scene hands on its clip, its last frame or its sound", () => {
  const scene = { composite_video: { url: "k" }, last_frame: { url: "f" }, scene_audio_track: { url: "s" } }
  expect([undefined, "video", "last_frame", "audio_track"].map((pip) => sceneOutput(scene, pip))).toEqual(["k", "k", "f", "s"])
  expect(sceneOutput({ composite_video: null, last_frame: { url: 3 } }, "last_frame")).toBeUndefined()
  expect(sceneOutput({}, null)).toBeUndefined()
})

it("the pictures a prompt adds stay references beside another one, on the models that number them together", () => {
  const none = { remainingMentionCount: 1, baseRefCount: 0, refVideoCount: 0, refAudioCount: 0 }
  expect(addedPicturesStayReferences("seedance-2", none)).toBe(false)
  for (const more of [{ remainingMentionCount: 2 }, { baseRefCount: 1 }, { refVideoCount: 1 }, { refAudioCount: 1 }]) {
    expect(addedPicturesStayReferences("seedance-2", { ...none, ...more })).toBe(true)
    expect(addedPicturesStayReferences("minimax-h3", { ...none, ...more })).toBe(true)
    expect(addedPicturesStayReferences("kling-turbo", { ...none, ...more })).toBe(false)
  }
})
