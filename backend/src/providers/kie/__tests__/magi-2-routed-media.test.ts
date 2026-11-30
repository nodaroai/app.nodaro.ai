import { describe, expect, it } from "vitest"
import { VIDEO_REF_AUDIO_RULES } from "@nodaro/shared/models"
import { SINGLE_FILE_DEMUXERS } from "../../video/single-file-demuxers.js"
import { AUDIO_DEMUXER_EXTENSIONS, MAGI_2_ROUTED_IMAGE_FORMATS, magi2RoutedAdmissionLink, magi2RoutedSendConverts } from "../magi-2-routed-media.js"

/**
 * The one format decision of a routed MAGI-2 send, read by the send and by
 * admission alike: a link naming a format the send converts is sent as a
 * converted copy, and admission asks with a stand-in naming the copy's format.
 */
describe("a routed MAGI-2 send's media formats", () => {
  it("images: JPEG and PNG go as they are; WebP, HEIC, AVIF, GIF, TIFF and JPEG at a link the route does not take are converted; a link naming no format goes as it is", () => {
    expect(MAGI_2_ROUTED_IMAGE_FORMATS).toEqual(["jpeg", "png"])
    for (const url of ["https://cdn.example/a.jpg", "https://cdn.example/a.JPEG", "https://cdn.example/a.png?x=1", "https://cdn.example/upload/abc123"]) {
      expect(magi2RoutedSendConverts(url, "image"), url).toBe(false)
      expect(magi2RoutedAdmissionLink(url, "image", 0), url).toBe(url)
    }
    // JFIF / JPE / PJPEG are JPEG files at links the route refuses: sent as a `.jpg` copy.
    for (const ext of ["webp", "heic", "heif", "avif", "gif", "tif", "tiff", "jfif", "jpe", "pjpeg"]) {
      const url = `https://cdn.example/frame.${ext}`
      expect(magi2RoutedSendConverts(url, "image"), url).toBe(true)
      expect(magi2RoutedAdmissionLink(url, "image", 2), url).toBe("https://converted.invalid/reference-image-3.jpg")
    }
  })

  it("an image the conversion cannot read keeps its link, so the route still refuses it at admission", () => {
    for (const url of ["https://cdn.example/a.bmp", "https://cdn.example/a.svg", "https://cdn.example/a.txt"]) {
      expect(magi2RoutedSendConverts(url, "image"), url).toBe(false)
      expect(magi2RoutedAdmissionLink(url, "image", 0), url).toBe(url)
    }
  })

  it("audio: MAGI-2's own formats go as they are; another container the decoder reads is converted to its convertsTo", () => {
    expect(VIDEO_REF_AUDIO_RULES["magi-2"]?.formats).toEqual(["wav", "mp3"])
    for (const url of ["https://cdn.example/a.mp3", "https://cdn.example/a.wav", "https://cdn.example/voice"]) {
      expect(magi2RoutedSendConverts(url, "audio"), url).toBe(false)
      expect(magi2RoutedAdmissionLink(url, "audio", 0), url).toBe(url)
    }
    for (const ext of ["m4a", "m4r", "3gpp", "qt", "aac", "ogg", "opus", "flac", "webm", "aiff"]) {
      const url = `https://cdn.example/voice.${ext}`
      expect(magi2RoutedSendConverts(url, "audio"), url).toBe(true)
      expect(magi2RoutedAdmissionLink(url, "audio", 0), url).toBe("https://converted.invalid/reference-audio-1.mp3")
    }
    expect(magi2RoutedSendConverts("https://cdn.example/notes.txt", "audio")).toBe(false)
  })

  it("names the extensions of every container the audio decode reads (its whitelist)", () => {
    for (const demuxer of SINGLE_FILE_DEMUXERS) {
      expect(AUDIO_DEMUXER_EXTENSIONS[demuxer]?.length ?? 0, demuxer).toBeGreaterThan(0)
    }
  })
})
