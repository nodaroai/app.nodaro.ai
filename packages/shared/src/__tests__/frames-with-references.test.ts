import { describe, it, expect } from "vitest"
import {
  FRAME_REFS_PRICE_PART,
  pricesFramesWithReferencesApart,
  requestSendsFramesWithReferences,
  sendsFramesWithReferences,
} from "../frames-with-references.js"
import { buildVideoCreditModelIdentifier, videoGenerationCreditId } from "../credit-identifiers.js"
import { VIDEO_GEN_PROVIDERS, VIDEO_REF_LIMITS_BY_PROVIDER } from "../model-constants.js"

const OMNI = "kling-3-omni"
const REFS = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.example/ref-${i + 1}.png`)

describe("a run that sends frames together with reference images", () => {
  it("is Kling 3 Omni's alone: every other video model prices its picture runs as one", () => {
    expect(VIDEO_GEN_PROVIDERS.filter((p) => pricesFramesWithReferencesApart(p))).toEqual([OMNI])
    expect(pricesFramesWithReferencesApart(undefined)).toBe(false)
  })

  it("needs both: a frame (start, end or the two) and at least one reference image", () => {
    for (const frames of [1, 2]) expect(sendsFramesWithReferences(OMNI, { frames, referenceImages: 1 }), `${frames}`).toBe(true)
    expect(sendsFramesWithReferences(OMNI, { frames: 1, referenceImages: 0 })).toBe(false)
    expect(sendsFramesWithReferences(OMNI, { frames: 0, referenceImages: 3 })).toBe(false)
    expect(sendsFramesWithReferences("vidu-q4", { frames: 1, referenceImages: 3 })).toBe(false)
  })

  it("frames delivered as reference images are references, as long as they fit beside the run's own", () => {
    const cap = VIDEO_REF_LIMITS_BY_PROVIDER[OMNI]!.images!
    const delivered = (frames: number, referenceImages: number) => sendsFramesWithReferences(OMNI, { frames, referenceImages, frameDelivery: "reference" })
    expect(delivered(1, 1)).toBe(false)
    expect(delivered(2, cap - 2)).toBe(false)
    expect(delivered(1, cap - 1)).toBe(false)
    // No room for them: the frames stay frames.
    expect(delivered(2, cap - 1)).toBe(true)
    expect(delivered(1, cap)).toBe(true)
  })

  it("`auto`, `frame` and an unknown delivery keep the frames as frames", () => {
    for (const frameDelivery of [undefined, "auto", "frame", "sideways", 7]) {
      expect(sendsFramesWithReferences(OMNI, { frames: 1, referenceImages: 2, frameDelivery }), String(frameDelivery)).toBe(true)
    }
  })

  it("reads a request's own fields; an empty address is no picture", () => {
    const start = "https://cdn.example/start.png"
    const end = "https://cdn.example/end.png"
    expect(requestSendsFramesWithReferences({ provider: OMNI, imageUrl: start, referenceImageUrls: REFS(1) })).toBe(true)
    expect(requestSendsFramesWithReferences({ provider: OMNI, endFrameUrl: end, referenceImageUrls: REFS(2) })).toBe(true)
    expect(requestSendsFramesWithReferences({ provider: OMNI, imageUrl: start, endFrameUrl: end })).toBe(false)
    expect(requestSendsFramesWithReferences({ provider: OMNI, imageUrl: start, referenceImageUrls: ["", ""] })).toBe(false)
    expect(requestSendsFramesWithReferences({ provider: OMNI, imageUrl: "", referenceImageUrls: REFS(2) })).toBe(false)
    expect(requestSendsFramesWithReferences({ provider: OMNI, imageUrl: start, referenceImageUrls: "not a list" })).toBe(false)
    expect(requestSendsFramesWithReferences({ provider: OMNI, imageUrl: start, referenceImageUrls: REFS(3), frameDelivery: "reference" })).toBe(false)
    expect(requestSendsFramesWithReferences({ imageUrl: start, referenceImageUrls: REFS(1) })).toBe(false)
  })
})

describe("the price id of a run that sends frames together with reference images", () => {
  const id = (seconds: number | undefined, audio: { sound?: boolean; generateAudio?: boolean }, resolution?: string) =>
    buildVideoCreditModelIdentifier(OMNI, seconds, audio, "image-to-video", undefined, resolution, false, true)

  it.each([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])("%ss names its own second at each resolution, with and without sound", (s) => {
    for (const resolution of ["720p", "1080p"]) {
      expect(id(s, { generateAudio: false }, resolution)).toBe(`${OMNI}:${FRAME_REFS_PRICE_PART}:${s}s:${resolution}`)
      expect(id(s, { generateAudio: true }, resolution)).toBe(`${OMNI}:${FRAME_REFS_PRICE_PART}:${s}s:${resolution}:audio`)
    }
  })

  it("a setting left out is named as it renders, as on every other run of the model", () => {
    expect(id(undefined, {})).toBe("kling-3-omni:frame-refs:5s:720p:audio")
    expect(id(30, { generateAudio: false }, "4k")).toBe("kling-3-omni:frame-refs:15s:720p")
  })

  it("the node's quote names it too, and leaves every other run where it was", () => {
    const quote = (framesWithReferences?: boolean) =>
      videoGenerationCreditId({ provider: OMNI, duration: 7, resolution: "1080p", generateAudio: false, framesWithReferences })
    expect(quote(true)).toBe("kling-3-omni:frame-refs:7s:1080p")
    expect(quote(false)).toBe("kling-3-omni:7s:1080p")
    expect(quote()).toBe("kling-3-omni:7s:1080p")
  })

  it("no other model's id moves when a run says it sends both", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) {
      if (provider === OMNI) continue
      for (const nodeType of ["image-to-video", "text-to-video"] as const) {
        const args = [provider, 8, { sound: true }, nodeType, undefined, "1080p", false] as const
        expect(buildVideoCreditModelIdentifier(...args, true), provider).toBe(buildVideoCreditModelIdentifier(...args))
      }
    }
  })
})
