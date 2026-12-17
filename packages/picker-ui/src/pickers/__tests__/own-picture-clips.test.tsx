/**
 * A deployment's own clip (`clipUrl` beside its own picture, served as each
 * option's `imageClipUrl` and registered by the app under
 * `catalogs.images: "own"`): wherever the option's picture is drawn — a look
 * picker's tile and its large sizes (LookArt), a character photo
 * (CharacterArt) — the clip plays over it the way the platform's camera-motion
 * tiles play theirs: looping, muted, inline, started from an effect, only
 * while the box is on screen and wide enough to read motion in, never under
 * reduced motion. The picture shows until the clip plays and stays when it
 * fails. An option without a clip is drawn exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { act, fireEvent, render, waitFor } from "@testing-library/react"
import { characterArtClipUrl } from "../../icons/character-art"
import { registerOwnPickerPictures, resetOwnPickerPicturesForTests } from "../../icons/own-pictures"
import { resetPlatformPickerPicturesForTests, setPlatformPickerPictures } from "../../icons/platform-pictures"
import { LookArt } from "../../look-previews/look-art"
import { getLookPreviewClipUrl, registerLookPreviews, resetLookPreviewsForTests } from "../../look-previews/registry"
import { CharacterArt } from "../character-art-tile"

const MEDIA = "https://media.example.com/p"
const DOLLY_CLIP = `${MEDIA}/dolly.mp4`
const MAN_CLIP = `${MEDIA}/man.webm`
const OWN = [
  { catalogId: "person", pictures: { man: { url: `${MEDIA}/man.webp`, clipUrl: MAN_CLIP }, woman: { url: `${MEDIA}/woman.webp` } } },
  {
    catalogId: "camera-motions",
    lookKey: "camera-motion",
    pictures: {
      "dolly-in": { url: `${MEDIA}/dolly.webp`, largeUrl: `${MEDIA}/dolly.large.webp`, clipUrl: DOLLY_CLIP },
      "pan-left": { url: `${MEDIA}/pan.webp` },
    },
  },
]

// jsdom has no media pipeline: stub what the clip calls, counting starts.
let playCalls = 0
let playImpl: () => Promise<void> = () => Promise.resolve()
const originalMatchMedia = window.matchMedia
beforeEach(() => {
  playCalls = 0
  playImpl = () => Promise.resolve()
  HTMLMediaElement.prototype.play = function () {
    playCalls += 1
    return playImpl()
  }
  HTMLMediaElement.prototype.pause = function () {}
  HTMLMediaElement.prototype.load = function () {}
})
afterEach(() => {
  resetPlatformPickerPicturesForTests()
  resetOwnPickerPicturesForTests()
  resetLookPreviewsForTests()
  window.matchMedia = originalMatchMedia
})

function own(): void {
  setPlatformPickerPictures(false)
  registerOwnPickerPictures(OWN)
}

function reducedMotion(): void {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
}

/** A ResizeObserver that reports one width as soon as it observes. */
function withBoxWidth<T>(width: number, run: () => T): T {
  class FakeResize {
    constructor(private readonly cb: (entries: Array<{ contentRect: { width: number } }>) => void) {}
    observe() {
      this.cb([{ contentRect: { width } }])
    }
    disconnect() {}
  }
  const g = globalThis as unknown as { ResizeObserver?: unknown }
  const original = g.ResizeObserver
  g.ResizeObserver = FakeResize
  try {
    return run()
  } finally {
    g.ResizeObserver = original
  }
}

describe("which options have a clip", () => {
  it("an option's own clip, and none for an option without one", () => {
    own()
    expect(getLookPreviewClipUrl("camera-motion", "dolly-in")).toBe(DOLLY_CLIP)
    expect(getLookPreviewClipUrl("camera-motion", "pan-left")).toBeUndefined()
    expect(characterArtClipUrl("person", "man")).toBe(MAN_CLIP)
    expect(characterArtClipUrl("person", "woman")).toBeUndefined()
  })

  it("none where the platform's pictures show: a platform render is never paired with a deployment's clip", () => {
    registerOwnPickerPictures(OWN)
    expect(characterArtClipUrl("person", "man")).toBeUndefined()
    setPlatformPickerPictures(false)
    registerLookPreviews({ "camera-motion": { "dolly-in": "https://cdn.nodaro.ai/videos/abc.mp4" } })
    expect(getLookPreviewClipUrl("camera-motion", "dolly-in")).toBeUndefined()
  })
})

describe("LookArt, an option with its own clip", () => {
  it("plays it over the picture: muted, looping, inline, started from an effect, shown once it plays", () => {
    own()
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={null} />)
    const img = container.querySelector("img")!
    expect(img.getAttribute("src")).toBe(`${MEDIA}/dolly.webp`)
    const video = container.querySelector("video")!
    expect(video.getAttribute("src")).toBe(DOLLY_CLIP)
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.playsInline).toBe(true)
    expect(video.autoplay).toBe(false)
    expect(playCalls).toBe(1)
    // In the picture's own box, over it; the box is hidden from screen readers like the picture.
    expect(video.parentElement).toBe(img.parentElement)
    expect(img.parentElement?.getAttribute("aria-hidden")).toBe("true")
    // The picture shows until the clip plays.
    expect(video.className).toContain("opacity-0")
    fireEvent.playing(video)
    expect(video.className).not.toContain("opacity-0")
  })

  it("an option without a clip is drawn exactly as before: the picture alone, no box, no clip", () => {
    own()
    const { container } = render(<LookArt pickerKey="camera-motion" id="pan-left" width={240} fallback={null} />)
    expect(container.querySelector("video")).toBeNull()
    expect(container.firstElementChild?.tagName).toBe("IMG")
    expect(container.firstElementChild?.getAttribute("src")).toBe(`${MEDIA}/pan.webp`)
  })

  it("plays at the large sizes too (the canvas node), beside the enlarged picture", () => {
    own()
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={640} fallback={null} />)
    expect(container.querySelector("img")?.getAttribute("srcset")).toBe(
      `${MEDIA}/dolly.large.webp 960w, ${MEDIA}/dolly.large.webp 1920w`,
    )
    expect(container.querySelector("video")?.getAttribute("src")).toBe(DOLLY_CLIP)
  })

  it("keeps the picture when the clip fails to load", () => {
    own()
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={null} />)
    fireEvent.error(container.querySelector("video")!)
    expect(container.querySelector("video")).toBeNull()
    expect(container.querySelector("img")?.getAttribute("src")).toBe(`${MEDIA}/dolly.webp`)
  })

  it("on the media CDN, plays the small re-encode first, and the clip as given when the re-encode fails", () => {
    setPlatformPickerPictures(false)
    const clip = "https://cdn.nodaro.ai/own/dolly.webm"
    registerOwnPickerPictures([
      { catalogId: "camera-motions", lookKey: "camera-motion", pictures: { "dolly-in": { url: "https://cdn.nodaro.ai/own/dolly.webp", clipUrl: clip } } },
    ])
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={null} />)
    const derivative = container.querySelector("video")!
    expect(derivative.getAttribute("src")).toMatch(/^https:\/\/cdn\.nodaro\.ai\/cdn-cgi\/media\/mode=video,width=\d+,audio=false\/own\/dolly\.webm$/)
    fireEvent.error(derivative)
    const original = container.querySelector("video")!
    expect(original.getAttribute("src")).toBe(clip)
    expect(original.className).toContain("opacity-0")
    // Failing both ways, the clip is dropped and the picture stays.
    fireEvent.error(original)
    expect(container.querySelector("video")).toBeNull()
    expect(container.querySelector("img")).not.toBeNull()
  })

  it("keeps the picture when the browser refuses to play (iOS Low Power Mode)", async () => {
    own()
    playImpl = () => Promise.reject(new DOMException("denied", "NotAllowedError"))
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={null} />)
    await waitFor(() => expect(container.querySelector("video")).toBeNull())
    expect(container.querySelector("img")?.getAttribute("src")).toBe(`${MEDIA}/dolly.webp`)
  })

  it("plays nothing under reduced motion: the picture alone", () => {
    own()
    reducedMotion()
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={null} />)
    expect(container.querySelector("video")).toBeNull()
    expect(container.querySelector("img")).not.toBeNull()
  })

  it("plays nothing in a slot too small to read motion in (an icon)", () => {
    own()
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={40} fallback={null} />)
    expect(container.querySelector("video")).toBeNull()
    expect(container.querySelector("img")).not.toBeNull()
  })

  it("mounts the clip only while the tile is on screen, and tries a failed one again on re-entry", () => {
    own()
    let callback: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined
    class FakeObserver {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        callback = cb
      }
      observe() {}
      disconnect() {}
    }
    const g = globalThis as unknown as { IntersectionObserver?: unknown }
    const original = g.IntersectionObserver
    g.IntersectionObserver = FakeObserver
    try {
      const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={null} />)
      expect(container.querySelector("video")).toBeNull()
      act(() => callback!([{ isIntersecting: true }]))
      expect(container.querySelector("video")).not.toBeNull()
      act(() => callback!([{ isIntersecting: false }]))
      expect(container.querySelector("video")).toBeNull()
      act(() => callback!([{ isIntersecting: true }]))
      fireEvent.error(container.querySelector("video")!)
      expect(container.querySelector("video")).toBeNull()
      act(() => callback!([{ isIntersecting: false }]))
      act(() => callback!([{ isIntersecting: true }]))
      expect(container.querySelector("video")).not.toBeNull()
    } finally {
      g.IntersectionObserver = original
    }
  })

  it("a clip registered after the first render plays", () => {
    setPlatformPickerPictures(false)
    const { container } = render(<LookArt pickerKey="camera-motion" id="dolly-in" width={240} fallback={<span>drawn</span>} />)
    expect(container.querySelector("video")).toBeNull()
    act(() => registerOwnPickerPictures(OWN))
    expect(container.querySelector("video")?.getAttribute("src")).toBe(DOLLY_CLIP)
  })
})

describe("CharacterArt, a photo with its own clip", () => {
  it("plays it over the photo, cropped where the photo is, once its box is wide enough", () => {
    own()
    const { container } = withBoxWidth(200, () =>
      render(<CharacterArt family="person" id="man" className="w-full aspect-square" position="50% 20%" fallback={null} />),
    )
    const img = container.querySelector("img")!
    expect(img.getAttribute("src")).toBe(`${MEDIA}/man.webp`)
    const video = container.querySelector("video")!
    expect(video.getAttribute("src")).toBe(MAN_CLIP)
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.style.objectPosition).toBe("50% 20%")
    expect(video.parentElement).toBe(img.parentElement)
  })

  it("plays nothing in a chip (a box never measured, or too small)", () => {
    own()
    const unmeasured = render(<CharacterArt family="person" id="man" fallback={null} />)
    expect(unmeasured.container.querySelector("video")).toBeNull()
    const chip = withBoxWidth(22, () => render(<CharacterArt family="person" id="man" fallback={null} />))
    expect(chip.container.querySelector("video")).toBeNull()
    expect(chip.container.querySelector("img")?.getAttribute("src")).toBe(`${MEDIA}/man.webp`)
  })

  it("a photo without a clip is drawn exactly as before", () => {
    own()
    const { container } = withBoxWidth(200, () => render(<CharacterArt family="person" id="woman" className="size-full" fallback={null} />))
    expect(container.querySelector("video")).toBeNull()
    expect(container.firstElementChild?.tagName).toBe("IMG")
    expect(container.firstElementChild?.getAttribute("src")).toBe(`${MEDIA}/woman.webp`)
  })
})
