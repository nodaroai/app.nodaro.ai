import { describe, it, expect } from "vitest"
import { buildVideoCreditModelIdentifier } from "../credit-identifiers.js"
import { MODEL_CATALOG } from "../model-catalog.js"
import { WAN_27_VIDEO_PROVIDERS, normalizeWan27VideoResolution } from "../model-constants.js"
import { uiDurationFill, uiResolutionFill } from "../video-ui-defaults.js"

const id = (provider: string, duration?: number, resolution?: string) =>
  buildVideoCreditModelIdentifier(provider, duration, undefined, undefined, undefined, resolution)

describe.each([...WAN_27_VIDEO_PROVIDERS])("%s is priced per second at the size it renders", (provider) => {
  it("every length at every size names its own row, from text, from an image or with a reference video", () => {
    for (let sec = 2; sec <= 15; sec++) {
      for (const size of ["720p", "1080p"]) {
        expect(id(provider, sec, size)).toBe(`${provider}:${sec}s:${size}`)
        for (const mode of ["text-to-video", "image-to-video"] as const) {
          expect(buildVideoCreditModelIdentifier(provider, sec, undefined, mode, undefined, size, true)).toBe(`${provider}:${sec}s:${size}`)
        }
      }
    }
  })

  it("a length it does not offer is priced as the one it renders", () => {
    expect(id(provider, 1, "720p")).toBe(`${provider}:2s:720p`)
    expect(id(provider, 20, "1080p")).toBe(`${provider}:15s:1080p`)
  })

  it("the catalog lists the default render, the cheapest and the dearest, each at its price per second", () => {
    const perSecond = { "720p": 40, "1080p": 60 } as const
    const rows = MODEL_CATALOG[provider]!.pricing
    expect(rows.map((r) => r.identifier)).toEqual([provider, ...["5s:1080p", "5s:720p", "2s:720p", "15s:1080p"].map((v) => `${provider}:${v}`)])
    for (const { identifier, credits } of rows) {
      const [sec, size] = (identifier === provider ? "5s:1080p" : identifier.slice(provider.length + 1)).split("s:")
      expect(credits, identifier).toBe(perSecond[size as "720p" | "1080p"] * Number(sec))
    }
  })

  it("an omitted size is the 1080p render, an omitted length the 5 s one", () => {
    expect(id(provider, 8)).toBe(`${provider}:8s:1080p`)
    expect(id(provider, undefined, "720p")).toBe(`${provider}:5s:720p`)
    expect(id(provider)).toBe(`${provider}:5s:1080p`)
  })

  it("the size is read in any case", () => {
    expect(id(provider, 8, "720P")).toBe(`${provider}:8s:720p`)
    expect(id(provider, 8, "1080P")).toBe(`${provider}:8s:1080p`)
  })

  it("the editor shows the length and size an untouched node renders", () => {
    expect(uiDurationFill(provider)).toBe(5)
    expect(uiResolutionFill(provider)).toBe("1080p")
  })
})

it("normalizeWan27VideoResolution: 720p only when asked for", () => {
  expect(normalizeWan27VideoResolution("720p")).toBe("720p")
  expect(normalizeWan27VideoResolution("720P")).toBe("720p")
  for (const other of [undefined, null, "", "1080p", "4k", 720]) expect(normalizeWan27VideoResolution(other)).toBe("1080p")
})
