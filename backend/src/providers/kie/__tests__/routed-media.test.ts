import { describe, expect, it } from "vitest"
import { SINGLE_FILE_DEMUXERS } from "../../video/single-file-demuxers.js"
import {
  AUDIO_DEMUXER_EXTENSIONS,
  ROUTED_AUDIO_FORMATS,
  ROUTED_AUDIO_MAX_BYTES,
  ROUTED_IMAGE_FORMATS,
  ROUTED_VIDEO_MAX_BYTES,
  routedAdmissionLink,
  routedAudioNeedsFit,
  routedFrameAdmissionLink,
  routedMediaBody,
  routedSendConverts,
  routedVideoNeedsFit,
  type RoutedMediaConverters,
} from "../routed-media.js"

/**
 * The one format decision of an alternate-route send, for every model the
 * route carries (MAGI-2, the Seedance family), read by the send and by
 * admission alike: a link naming a format the send converts is sent as a
 * converted copy, and admission asks with a stand-in naming the copy's format.
 */
describe("an alternate-route send's media formats", () => {
  it("images: JPEG and PNG go as they are; WebP, HEIC, AVIF, GIF, TIFF and JPEG at a link the route does not take are converted; a link naming no format goes as it is", () => {
    expect(ROUTED_IMAGE_FORMATS).toEqual(["jpeg", "png"])
    for (const url of ["https://cdn.example/a.jpg", "https://cdn.example/a.JPEG", "https://cdn.example/a.png?x=1", "https://cdn.example/upload/abc123"]) {
      expect(routedSendConverts(url, "image"), url).toBe(false)
      expect(routedAdmissionLink(url, "image", 0), url).toBe(url)
      expect(routedFrameAdmissionLink(url, "first"), url).toBe(url)
    }
    // JFIF / JPE / PJPEG are JPEG files at links the route refuses: sent as a `.jpg` copy.
    for (const ext of ["webp", "heic", "heif", "avif", "gif", "tif", "tiff", "jfif", "jpe", "pjpeg"]) {
      const url = `https://cdn.example/frame.${ext}`
      expect(routedSendConverts(url, "image"), url).toBe(true)
      expect(routedAdmissionLink(url, "image", 2), url).toBe("https://converted.invalid/reference-image-3.jpg")
      expect(routedFrameAdmissionLink(url, "first"), url).toBe("https://converted.invalid/first-frame.jpg")
      expect(routedFrameAdmissionLink(url, "last"), url).toBe("https://converted.invalid/last-frame.jpg")
    }
  })

  it("an image the conversion cannot read keeps its link, so the route still refuses it at admission", () => {
    for (const url of ["https://cdn.example/a.bmp", "https://cdn.example/a.svg", "https://cdn.example/a.txt"]) {
      expect(routedSendConverts(url, "image"), url).toBe(false)
      expect(routedAdmissionLink(url, "image", 0), url).toBe(url)
      expect(routedFrameAdmissionLink(url, "last"), url).toBe(url)
    }
  })

  it("audio: WAV and MP3 go as they are; another container the decoder reads (M4A, AAC, OGG, FLAC, …) is converted to MP3", () => {
    expect(ROUTED_AUDIO_FORMATS).toEqual(["wav", "mp3"])
    for (const url of ["https://cdn.example/a.mp3", "https://cdn.example/a.wav", "https://cdn.example/voice"]) {
      expect(routedSendConverts(url, "audio"), url).toBe(false)
      expect(routedAdmissionLink(url, "audio", 0), url).toBe(url)
    }
    for (const ext of ["m4a", "m4r", "3gpp", "qt", "aac", "ogg", "opus", "flac", "webm", "aiff"]) {
      const url = `https://cdn.example/voice.${ext}`
      expect(routedSendConverts(url, "audio"), url).toBe(true)
      expect(routedAdmissionLink(url, "audio", 0), url).toBe("https://converted.invalid/reference-audio-1.mp3")
    }
    expect(routedSendConverts("https://cdn.example/notes.txt", "audio")).toBe(false)
  })

  it("names the extensions of every container the audio decode reads (its whitelist)", () => {
    for (const demuxer of SINGLE_FILE_DEMUXERS) {
      expect(AUDIO_DEMUXER_EXTENSIONS[demuxer]?.length ?? 0, demuxer).toBeGreaterThan(0)
    }
  })
})

/** Converters that record what they were asked and name each copy after its source; `sizes` gives a clip's bytes (unknown otherwise). */
function recording(sizes: Readonly<Record<string, number>> = {}) {
  const images: Array<{ url: string; label: string; reencode: boolean }> = []
  const audio: Array<{ urls: readonly string[]; converted: string[] }> = []
  const videos: Array<{ url: string; label: string; maxBytes: number }> = []
  const sized: string[] = []
  const convert: RoutedMediaConverters = {
    size: async (url) => {
      sized.push(url)
      return sizes[url]
    },
    video: async (url, { label, maxBytes }) => {
      videos.push({ url, label, maxBytes })
      return `https://scratch.example/${label.replace(/\W+/g, "-")}.mp4`
    },
    image: async (url, { label, reencode }) => {
      images.push({ url, label, reencode })
      return reencode ? `https://scratch.example/${label.replace(/\W+/g, "-")}.jpg` : url
    },
    audio: async (urls, converts) => {
      audio.push({ urls, converted: urls.filter(converts) })
      return urls.map((u, i) => (converts(u) ? `https://scratch.example/audio-${i + 1}.mp3` : u))
    },
  }
  return { images, audio, videos, sized, convert }
}

const REMAKE_MOV = "https://cdn.example/tmp/provider-input/job/muxed-1.mov"

describe("routedMediaBody: the routed body in the route's formats", () => {
  it("a Seedance edit with a WebP frame, a HEIC reference, an M4A voice and a Video Remake MOV: the pictures and the voice go as copies; the MOV and output_format exactly as they were", async () => {
    const { images, audio, convert } = recording()
    const body = {
      prompt: "swap the jacket",
      first_frame_url: "https://cdn.example/frame.webp",
      reference_image_urls: ["https://cdn.example/face.png", "https://cdn.example/jacket.heic"],
      reference_audio_urls: ["https://cdn.example/voice.m4a", "https://cdn.example/line.mp3"],
      reference_video_urls: [REMAKE_MOV],
      output_format: "mov",
      resolution: "720p",
    }
    const sent = await routedMediaBody(body, convert)
    expect(sent).toEqual({
      prompt: "swap the jacket",
      first_frame_url: "https://scratch.example/first-frame.jpg",
      reference_image_urls: ["https://cdn.example/face.png", "https://scratch.example/reference-image-2.jpg"],
      reference_audio_urls: ["https://scratch.example/audio-1.mp3", "https://cdn.example/line.mp3"],
      reference_video_urls: [REMAKE_MOV],
      output_format: "mov",
      resolution: "720p",
    })
    // Every picture goes through the JPEG / PNG pass (concurrently, in no set order); only those at a refused link are forced to a copy.
    expect([...images].sort((a, b) => a.label.localeCompare(b.label))).toEqual([
      { url: "https://cdn.example/frame.webp", label: "first frame", reencode: true },
      { url: "https://cdn.example/face.png", label: "reference image #1", reencode: false },
      { url: "https://cdn.example/jacket.heic", label: "reference image #2", reencode: true },
    ])
    expect(audio).toEqual([{ urls: body.reference_audio_urls, converted: ["https://cdn.example/voice.m4a"] }])
    // The prepared body is read, never changed.
    expect(body.reference_video_urls).toEqual([REMAKE_MOV])
    expect(body.first_frame_url).toBe("https://cdn.example/frame.webp")
  })

  it("audio the route takes is left alone (no conversion asked); frames are still put through the JPEG / PNG pass", async () => {
    const { images, audio, convert } = recording()
    const body = { prompt: "go", first_frame_url: "https://cdn.example/a.jpg", last_frame_url: "https://cdn.example/b.png", reference_audio_urls: ["https://cdn.example/v.wav", "https://cdn.example/x/voice"] }
    expect(await routedMediaBody(body, convert)).toEqual(body)
    expect(audio).toEqual([])
    expect(images.map((i) => [i.label, i.reencode]).sort()).toEqual([["first frame", false], ["last frame", false]])
  })

  it("a text-only body comes back as it was, nothing converted", async () => {
    const { images, audio, convert } = recording()
    const body = { prompt: "a cat walks", duration: 5, aspect_ratio: "16:9" }
    expect(await routedMediaBody(body, convert)).toEqual(body)
    expect(images).toEqual([])
    expect(audio).toEqual([])
  })

  it("a reference video larger than the route takes is encoded again within its limit; every other clip goes as it is", async () => {
    const MiB = 1024 * 1024
    const big = "https://cdn.example/tmp/provider-input/job/remake-1.mov"
    const fits = "https://cdn.example/tmp/provider-input/job/remake-2.mp4"
    const atLimit = "https://cdn.example/tmp/provider-input/job/remake-3.mp4"
    const unknown = "https://cdn.example/clip"
    const { videos, convert } = recording({ [big]: 160 * MiB, [fits]: 28 * MiB, [atLimit]: ROUTED_VIDEO_MAX_BYTES })
    const body = { prompt: "remake", reference_video_urls: [big, fits, atLimit, unknown] }
    const sent = await routedMediaBody(body, convert)
    expect(sent.reference_video_urls).toEqual(["https://scratch.example/reference-video-1.mp4", fits, atLimit, unknown])
    expect(videos).toEqual([{ url: big, label: "reference video #1", maxBytes: ROUTED_VIDEO_MAX_BYTES }])
    expect(body.reference_video_urls[0]).toBe(big)
  })

  it("the route's video limit is 100 MiB, and a size that cannot be told is left to the route", () => {
    expect(ROUTED_VIDEO_MAX_BYTES).toBe(100 * 1024 * 1024)
    expect(routedVideoNeedsFit(ROUTED_VIDEO_MAX_BYTES + 1)).toBe(true)
    expect(routedVideoNeedsFit(ROUTED_VIDEO_MAX_BYTES)).toBe(false)
    expect(routedVideoNeedsFit(undefined)).toBe(false)
  })

  it("a reference audio clip larger than the route takes goes as an MP3 copy; every other clip goes as it is, and a clip at a refused link is converted without being sized", async () => {
    const big = "https://cdn.example/voice-long.wav"
    const fits = "https://cdn.example/line.mp3"
    const atLimit = "https://cdn.example/at-limit.wav"
    const unknown = "https://cdn.example/x/voice"
    const m4a = "https://cdn.example/phone.m4a"
    const { audio, sized, convert } = recording({ [big]: 26_000_000, [fits]: 900_000, [atLimit]: ROUTED_AUDIO_MAX_BYTES, [m4a]: 40_000_000 })
    const body = { prompt: "speak", reference_audio_urls: [big, fits, atLimit, unknown, m4a] }
    const sent = await routedMediaBody(body, convert)
    expect(sent.reference_audio_urls).toEqual(["https://scratch.example/audio-1.mp3", fits, atLimit, unknown, "https://scratch.example/audio-5.mp3"])
    expect(audio).toEqual([{ urls: body.reference_audio_urls, converted: [big, m4a] }])
    expect([...sized].sort()).toEqual([atLimit, big, fits, unknown].sort())
    expect(body.reference_audio_urls[0]).toBe(big)
  })

  it("reference audio within the route's limit asks for no conversion", async () => {
    const { audio, convert } = recording({ "https://cdn.example/a.wav": 14_000_000 })
    const body = { prompt: "speak", reference_audio_urls: ["https://cdn.example/a.wav"] }
    expect(await routedMediaBody(body, convert)).toEqual(body)
    expect(audio).toEqual([])
  })

  it("the route's audio limit is 15 MB (decimal, the smaller reading), and a size that cannot be told is left to the route", () => {
    expect(ROUTED_AUDIO_MAX_BYTES).toBe(15_000_000)
    expect(routedAudioNeedsFit(ROUTED_AUDIO_MAX_BYTES + 1)).toBe(true)
    expect(routedAudioNeedsFit(ROUTED_AUDIO_MAX_BYTES)).toBe(false)
    expect(routedAudioNeedsFit(undefined)).toBe(false)
  })

  it("a conversion that fails fails the send, after every other conversion has settled", async () => {
    let audioSettled = false
    const convert: RoutedMediaConverters = {
      size: async () => undefined,
      video: async (url) => url,
      image: async () => { throw new Error("could not prepare the frame") },
      audio: async (urls) => { await new Promise((r) => setTimeout(r, 5)); audioSettled = true; return [...urls] },
    }
    await expect(routedMediaBody({ prompt: "p", first_frame_url: "https://cdn.example/f.webp", reference_audio_urls: ["https://cdn.example/v.ogg"] }, convert)).rejects.toThrow("could not prepare the frame")
    expect(audioSettled).toBe(true)
  })
})
