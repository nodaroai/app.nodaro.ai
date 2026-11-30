import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render } from "@testing-library/react"
import { OriginalView } from "../panel/original-view"
import { captionsVtt, vttTime } from "@/ee/lib/freecut-ai/captions-vtt"
import { useLocaleStore } from "@/lib/locale-store"
import type { HeardVideo } from "@/ee/lib/freecut-ai/run-ai-edit"

const VIDEO = "https://cdn.test/original.mp4"

const HEARD: HeardVideo = {
  language: "en",
  words: [
    { text: "Hello", start: 0.5, end: 0.9 },
    { text: "there.", start: 0.95, end: 1.4 },
    { text: "Fish", start: 3, end: 3.3 },
    { text: "&", start: 3.35, end: 3.4 },
    { text: "<chips>", start: 3.45, end: 4 },
  ],
}

describe("the original video's captions file", () => {
  it("times each cue on the original, in WebVTT's own form, its text escaped", () => {
    expect(captionsVtt(HEARD)).toBe(
      "WEBVTT\n\n00:00:00.500 --> 00:00:01.650\nHello there.\n\n00:00:03.000 --> 00:00:04.250\nFish &amp; &lt;chips&gt;\n",
    )
  })

  it("is nothing when nothing was said", () => {
    expect(captionsVtt({ language: null, words: [] })).toBeNull()
  })

  it("writes hours, minutes, seconds and milliseconds", () => {
    expect(vttTime(3723.4567)).toBe("01:02:03.457")
    expect(vttTime(-1)).toBe("00:00:00.000")
  })
})

describe("the original video's captions track", () => {
  const made: string[] = []
  const revoked: string[] = []

  beforeEach(() => {
    made.length = 0
    revoked.length = 0
    useLocaleStore.setState({ locale: "en" })
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:captions-${made.length + 1}`
      made.push(url)
      return url
    })
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
      revoked.push(url)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("has no track before the video has been heard, and makes no file", () => {
    const { container } = render(<OriginalView url={VIDEO} onBack={() => {}} />)
    expect(container.querySelector("video")).not.toBeNull()
    expect(container.querySelector("track")).toBeNull()
    expect(made).toEqual([])
  })

  it("offers the heard words as captions, named by their language, and lets the file go with the video", () => {
    const { container, rerender, unmount } = render(<OriginalView url={VIDEO} onBack={() => {}} />)
    const video = container.querySelector("video")
    rerender(<OriginalView url={VIDEO} heard={HEARD} onBack={() => {}} />)

    const track = container.querySelector("track")
    expect(track).not.toBeNull()
    expect(track?.getAttribute("kind")).toBe("captions")
    expect(track?.getAttribute("src")).toBe("blob:captions-1")
    expect(track?.getAttribute("srclang")).toBe("en")
    expect(track?.getAttribute("label")).toBe("English")
    expect(track?.hasAttribute("default")).toBe(false)
    // The same player: the video is not loaded again when its captions arrive.
    expect(container.querySelector("video")).toBe(video)

    unmount()
    expect(revoked).toEqual(["blob:captions-1"])
  })

  it("names the track Captions when what was heard does not say its language", () => {
    const { container } = render(<OriginalView url={VIDEO} heard={{ ...HEARD, language: null }} onBack={() => {}} />)
    const track = container.querySelector("track")
    expect(track?.hasAttribute("srclang")).toBe(false)
    expect(track?.getAttribute("label")).toBe("Captions")
  })

  it("has no track when nothing heard makes a caption", () => {
    const { container } = render(<OriginalView url={VIDEO} heard={{ language: "en", words: [] }} onBack={() => {}} />)
    expect(container.querySelector("track")).toBeNull()
    expect(made).toEqual([])
  })
})
