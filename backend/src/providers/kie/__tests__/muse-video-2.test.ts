import { describe, it, expect } from "vitest"
import { getModel } from "@nodaro/shared/model-catalog"
import { VIDEO_REF_LIMITS_BY_PROVIDER, videoProviderReferenceSyntax } from "@nodaro/shared/models"
import {
  buildMuseVideo2Request,
  museVideo2CostUsd,
  museVideo2DurationSec,
  museVideo2FrameAspect,
  museVideo2NamesShape,
  resolveMuseVideo2Aspect,
  MUSE_VIDEO_2_AUTO_DURATION,
  MUSE_VIDEO_2_DEFAULT_PROMPT,
  MUSE_VIDEO_2_FIELDS,
  MUSE_VIDEO_2_PROMPT_MAX,
  museVideo2PreviousVideoOf,
} from "../muse-video-2.js"
import { museVideo2RoutedBody } from "../routed-bodies.js"
import { platformMediaMentions, respellMediaMentions } from "../image-mentions.js"
import { KIE_CREDIT_USD, KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, MUSE_VIDEO_2_TASK_MODEL } from "../models.js"

/**
 * Muse Video 2.0 (muse-video-2.ts): one KIE task model whatever is wired, an
 * allow-listed body, a start frame sent as a reference image named as the
 * opening frame (decided 2026-12-19), no end frame, and every mention written
 * the model's way (`@Image1` / `@Video1` / `@Audio1`).
 */

const img = (n: number) => `https://cdn.example/ref-${n}.png`
const vid = (n: number) => `https://cdn.example/clip-${n}.mp4`
const aud = (n: number) => `https://cdn.example/voice-${n}.mp3`
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"

function keysWithin(input: Record<string, unknown>): void {
  for (const key of Object.keys(input)) expect(MUSE_VIDEO_2_FIELDS as readonly string[], key).toContain(key)
}

describe("Muse Video 2.0 request bodies (muse-video-2.ts)", () => {
  it("is registered in both model maps under one KIE task model", () => {
    expect(KIE_VIDEO_MODELS["muse-video-2"]?.model).toBe(MUSE_VIDEO_2_TASK_MODEL)
    expect(KIE_TEXT_TO_VIDEO_MODELS["muse-video-2"]?.model).toBe(MUSE_VIDEO_2_TASK_MODEL)
    expect(MUSE_VIDEO_2_TASK_MODEL).toBe("muse/video-2-0")
  })

  it("text alone: prompt, the 16:9 default, 720p and the integer length, nothing else", () => {
    const { model, input, droppedRefImages, endFrameDropped } = buildMuseVideo2Request({ prompt: "a fox in snow", durationSec: 10 })
    expect(model).toBe(MUSE_VIDEO_2_TASK_MODEL)
    expect(input).toEqual({ prompt: "a fox in snow", ratio: "16:9", resolution: "720p", duration: 10 })
    expect(typeof input.duration).toBe("number")
    expect(droppedRefImages).toBe(0)
    expect(endFrameDropped).toBe(false)
    keysWithin(input)
  })

  it("a start frame alone is @Image1, named as the opening frame", () => {
    const { input } = buildMuseVideo2Request({ prompt: "she turns", durationSec: 6, startFrameUrl: FRAME })
    expect(input.reference_images).toEqual([FRAME])
    expect(String(input.prompt)).toBe("she turns\n\nUse @Image1 as the opening (first) frame of the video.")
    keysWithin(input)
  })

  it("a start frame joins the images after the caller's own, so the caller's @image_N keeps its seat", () => {
    const { input } = buildMuseVideo2Request({
      prompt: "the woman in @image_1 holds the cup in @image_2",
      durationSec: 8,
      startFrameUrl: FRAME,
      referenceImageUrls: [img(1), img(2)],
    })
    expect(input.reference_images).toEqual([img(1), img(2), FRAME])
    expect(String(input.prompt)).toBe("the woman in @Image1 holds the cup in @Image2\n\nUse @Image3 as the opening (first) frame of the video.")
  })

  it("an end frame is never sent, and is reported", () => {
    const { input, endFrameDropped } = buildMuseVideo2Request({ prompt: "p", durationSec: 5, startFrameUrl: FRAME, endFrameUrl: END })
    expect(input.reference_images).toEqual([FRAME])
    expect(JSON.stringify(input)).not.toContain(END)
    expect(endFrameDropped).toBe(true)
  })

  it("at the 20-image cap the frame is kept and the caller's trailing images are dropped", () => {
    expect(VIDEO_REF_LIMITS_BY_PROVIDER["muse-video-2"]).toMatchObject({ images: 20, videos: 5, audio: 5 })
    const refs = Array.from({ length: 22 }, (_, i) => img(i + 1))
    const { input, droppedRefImages } = buildMuseVideo2Request({ prompt: "p", durationSec: 5, startFrameUrl: FRAME, referenceImageUrls: refs })
    const sent = input.reference_images as string[]
    expect(sent).toHaveLength(20)
    expect(sent.at(-1)).toBe(FRAME)
    expect(sent.slice(0, 19)).toEqual(refs.slice(0, 19))
    expect(droppedRefImages).toBe(3)
    expect(String(input.prompt)).toContain("Use @Image20 as the opening (first) frame")
  })

  it("videos and audio are sent as their own lists, capped at 5 each, and their mentions respelled", () => {
    const { input } = buildMuseVideo2Request({
      prompt: "dance like @video_2 to @audio_1, wearing @image_1",
      durationSec: 12,
      referenceImageUrls: [img(1)],
      referenceVideoUrls: [vid(1), vid(2), vid(3), vid(4), vid(5), vid(6)],
      referenceAudioUrls: [aud(1)],
    })
    expect(input.reference_videos).toEqual([vid(1), vid(2), vid(3), vid(4), vid(5)])
    expect(input.reference_audios).toEqual([aud(1)])
    expect(input.prompt).toBe("dance like @Video2 to @Audio1, wearing @Image1")
    keysWithin(input)
  })

  it("a mention of a reference the body does not send loses its @", () => {
    const { input } = buildMuseVideo2Request({ prompt: "@image_3 meets @video_1 and @audio_2", durationSec: 5, referenceImageUrls: [img(1)] })
    expect(input.prompt).toBe("image_3 meets video_1 and audio_2")
    expect(input).not.toHaveProperty("reference_videos")
    expect(input).not.toHaveProperty("reference_audios")
  })

  it("an empty prompt is sent as the platform's default motion text", () => {
    expect(buildMuseVideo2Request({ prompt: "  ", durationSec: 5 }).input.prompt).toBe(MUSE_VIDEO_2_DEFAULT_PROMPT)
  })

  it("the frame line is kept whole inside the 32,000-character cap", () => {
    const long = "x".repeat(MUSE_VIDEO_2_PROMPT_MAX + 500)
    const prompt = String(buildMuseVideo2Request({ prompt: long, durationSec: 5, startFrameUrl: FRAME }).input.prompt)
    expect(prompt.length).toBeLessThanOrEqual(MUSE_VIDEO_2_PROMPT_MAX)
    expect(prompt.endsWith("Use @Image1 as the opening (first) frame of the video.")).toBe(true)
    expect(String(buildMuseVideo2Request({ prompt: long, durationSec: 5 }).input.prompt)).toHaveLength(MUSE_VIDEO_2_PROMPT_MAX)
  })

  it("Auto (-1) is sent as asked; any other length snaps to 4-30, 10 when none is asked", () => {
    const allowed = getModel("muse-video-2")!.durations!
    expect(museVideo2DurationSec(MUSE_VIDEO_2_AUTO_DURATION, allowed)).toBe(-1)
    expect(museVideo2DurationSec(undefined, allowed)).toBe(10)
    expect(museVideo2DurationSec(2, allowed)).toBe(4)
    expect(museVideo2DurationSec(31, allowed)).toBe(30)
    expect(museVideo2DurationSec(17, allowed)).toBe(17)
    expect(buildMuseVideo2Request({ prompt: "p", durationSec: -1 }).input.duration).toBe(-1)
  })

  it("the shape: auto as asked, a declared ratio as it is, an off-list one on the nearest, else the frame's, else 16:9", () => {
    expect(resolveMuseVideo2Aspect("auto")).toBe("auto")
    expect(resolveMuseVideo2Aspect("21:9")).toBe("21:9")
    expect(resolveMuseVideo2Aspect("5:4")).toBe("4:3")
    expect(resolveMuseVideo2Aspect(undefined, "9:16")).toBe("9:16")
    expect(resolveMuseVideo2Aspect("adaptive", "3:4")).toBe("3:4")
    expect(resolveMuseVideo2Aspect(undefined)).toBe("16:9")
    expect(resolveMuseVideo2Aspect("1:1", "9:16")).toBe("1:1")
    expect(museVideo2NamesShape("auto")).toBe(true)
    expect(museVideo2NamesShape("5:4")).toBe(true)
    expect(museVideo2NamesShape(undefined)).toBe(false)
    expect(museVideo2NamesShape("adaptive")).toBe(false)
  })

  it("a frame's shape is the declared ratio nearest it; an unknown size is none", () => {
    expect(museVideo2FrameAspect(720, 1280)).toBe("9:16")
    expect(museVideo2FrameAspect(1344, 576)).toBe("21:9")
    expect(museVideo2FrameAspect(1000, 1000)).toBe("1:1")
    expect(museVideo2FrameAspect(undefined, 720)).toBeUndefined()
  })

  it("never sends a seed, a negative prompt, a sound lever, a watermark or a previous video", () => {
    const { input } = buildMuseVideo2Request({
      prompt: "p", durationSec: 5, aspectRatio: "9:16", startFrameUrl: FRAME,
      referenceImageUrls: [img(1)], referenceVideoUrls: [vid(1)], referenceAudioUrls: [aud(1)],
    })
    for (const key of ["seed", "negative_prompt", "generate_audio", "audio", "watermark", "images", "aspect_ratio", "previous_video", "nsfw_checker"]) {
      expect(input, key).not.toHaveProperty(key)
    }
    keysWithin(input)
  })

  it("KIE bills 6 credits a second, references free", () => {
    expect(museVideo2CostUsd(10)).toBeCloseTo(60 * KIE_CREDIT_USD, 10)
    expect(museVideo2CostUsd(30)).toBeCloseTo(180 * KIE_CREDIT_USD, 10)
  })

  it("the catalog declares the model's syntax and offers no end frame", () => {
    expect(videoProviderReferenceSyntax("muse-video-2")).toBe("@ImageN")
    const features = getModel("muse-video-2")!.features ?? []
    expect(features).not.toContain("end-frame")
  })
})

describe("mention respelling (image-mentions.ts)", () => {
  const spell = {
    image: { spell: (n: number) => `@Image${n}`, count: 2 },
    video: { spell: (n: number) => `@Video${n}`, count: 1 },
    audio: { spell: (n: number) => `@Audio${n}`, count: 1 },
  }

  it("respells every spelling of every kind, in any case", () => {
    expect(respellMediaMentions("@image_1 @Image2 @IMAGE(1) @video_1 @Video1 @audio(1) @Audio1", spell))
      .toBe("@Image1 @Image2 @Image1 @Video1 @Video1 @Audio1 @Audio1")
  })

  it("a mention past its kind's count, or of a kind the model names no ordinal for, loses its @", () => {
    expect(respellMediaMentions("@image_3 @video_2 @audio_2", spell)).toBe("image_3 video_2 audio_2")
    expect(respellMediaMentions("@video_1 @audio_1", { image: spell.image })).toBe("video_1 audio_1")
    expect(respellMediaMentions("@image_0", spell)).toBe("image_0")
  })

  it("leaves words that only start like a mention alone", () => {
    expect(respellMediaMentions("@images and @videos, mail me@image_1x", spell)).toBe("@images and @videos, mail me@image_1x")
  })

  it("the platform spelling of the model's mentions, words left as words", () => {
    expect(platformMediaMentions("@Image1 holds @Video2 to @Audio3, image_4 stays")).toBe("@image_1 holds @video_2 to @audio_3, image_4 stays")
  })
})

describe("Muse Video 2.0 on the alternate route (routed-bodies.ts)", () => {
  it("the references under the route's names, the shape as aspect_ratio, mentions in the platform's spelling, sound on", () => {
    const { input } = buildMuseVideo2Request({
      prompt: "@image_1 dances like @video_1 to @audio_1",
      durationSec: 12,
      aspectRatio: "9:16",
      startFrameUrl: FRAME,
      referenceImageUrls: [img(1)],
      referenceVideoUrls: [vid(1)],
      referenceAudioUrls: [aud(1)],
    })
    const routed = museVideo2RoutedBody(input)
    expect(routed).toEqual({
      prompt: "@image_1 dances like @video_1 to @audio_1\n\nUse @image_2 as the opening (first) frame of the video.",
      reference_image_urls: [img(1), FRAME],
      reference_video_urls: [vid(1)],
      reference_audio_urls: [aud(1)],
      aspect_ratio: "9:16",
      resolution: "720p",
      duration: 12,
      generate_audio: true,
    })
  })

  it("the model's own `auto` shape is the route's `adaptive`; a text run carries no lists", () => {
    const routed = museVideo2RoutedBody(buildMuseVideo2Request({ prompt: "p", durationSec: -1, aspectRatio: "auto" }).input)
    expect(routed).toEqual({ prompt: "p", aspect_ratio: "adaptive", resolution: "720p", duration: -1, generate_audio: true })
  })
})

// Decided 2026-12-20: Extend Video sends the source's tail as `previous_video`,
// a field of its own, never a reference video, and with no @Video name.
describe("Muse Video 2.0 Extend Video's previous video", () => {
  const TAIL = "https://cdn.example/tail.mp4"

  it("is the extension's clip only when the run declares `extend`", () => {
    expect(museVideo2PreviousVideoOf({ referenceTaskType: "extend", referenceVideoUrls: [TAIL] })).toBe(TAIL)
    expect(museVideo2PreviousVideoOf({ referenceTaskType: "extend", referenceVideoUrls: [undefined, TAIL] })).toBe(TAIL)
    expect(museVideo2PreviousVideoOf({ referenceTaskType: "reference", referenceVideoUrls: [TAIL] })).toBeUndefined()
    expect(museVideo2PreviousVideoOf({ referenceVideoUrls: [TAIL] })).toBeUndefined()
    expect(museVideo2PreviousVideoOf({ referenceTaskType: "extend", referenceVideoUrls: [] })).toBeUndefined()
    expect(museVideo2PreviousVideoOf(undefined)).toBeUndefined()
  })

  it("is sent as previous_video, never among the reference videos, and the prompt is sent as written", () => {
    const prompt = "Continue the previous video forward by 8 seconds: the drone climbs past @video_1"
    const { input } = buildMuseVideo2Request({ prompt, durationSec: 8, aspectRatio: "9:16", referenceVideoUrls: [TAIL], previousVideoUrl: TAIL })
    expect(input).toEqual({ prompt: "Continue the previous video forward by 8 seconds: the drone climbs past video_1", previous_video: TAIL, ratio: "9:16", resolution: "720p", duration: 8 })
    expect(input).not.toHaveProperty("reference_videos")
    keysWithin(input)
  })

  it("leaves the run's other reference videos theirs, numbered without it", () => {
    const { input } = buildMuseVideo2Request({ prompt: "@video_1 moves", durationSec: 6, aspectRatio: "16:9", referenceVideoUrls: [TAIL, vid(1)], previousVideoUrl: TAIL })
    expect(input.previous_video).toBe(TAIL)
    expect(input.reference_videos).toEqual([vid(1)])
    expect(input.prompt).toBe("@Video1 moves")
  })

  it("the wrapper and the longest prompt the route takes fit KIE's 32,000-character cap", () => {
    const { input } = buildMuseVideo2Request({ prompt: `Continue the previous video forward by 30 seconds: ${"x".repeat(30_000)}`, durationSec: 30, previousVideoUrl: TAIL })
    expect((input.prompt as string).endsWith("x")).toBe(true)
    expect((input.prompt as string).length).toBeLessThanOrEqual(MUSE_VIDEO_2_PROMPT_MAX)
    expect((input.prompt as string).length).toBe(30_000 + "Continue the previous video forward by 30 seconds: ".length)
  })

  it("on the alternate route it is the reference video declared `extend`, though Extend Video never routes it", () => {
    const { input } = buildMuseVideo2Request({ prompt: "p", durationSec: 8, aspectRatio: "16:9", referenceVideoUrls: [vid(1)], previousVideoUrl: TAIL })
    const routed = museVideo2RoutedBody(input)
    expect(routed.reference_video_urls).toEqual([TAIL, vid(1)])
    expect(routed.omni_reference_task_type).toBe("extend")
    expect(routed).not.toHaveProperty("previous_video")
  })
})

