import { describe, expect, it } from "vitest"

import {
  generateVideoQuoteLane,
  offersVideoLength,
  offersVideoSize,
  VIDEO_V2V_MODELS,
  videoEditRunSize,
  videoRunLength,
  videoRunSize,
  videoSizeChoice,
  videoSizeShown,
  type VideoRunSettings,
} from "@nodaro/render-rules"
import { isClipPricedV2vProvider, seedanceVideoEditCreditId, videoGenerationCreditId, videoToVideoEstimatePrice } from "@nodaro/shared/credits"
import { videoRunLevers } from "@nodaro/shared/model-catalog"
import { isSeedanceVideoEditProvider, resolveVideoProviderForMode, SEEDANCE_V1_PROVIDERS, VIDEO_GEN_PROVIDERS, wanRun } from "@nodaro/shared/models"

const LANES = ["image-to-video", "text-to-video"] as const
const STARTS = ["frame", "images", "text"] as const

describe("the lane a Generate Video node is quoted in", () => {
  it("is the run's: a frame is an image run, text alone and a start not known are a text run", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) {
      expect(generateVideoQuoteLane(provider, "frame"), provider).toBe("image-to-video")
      expect(generateVideoQuoteLane(provider, "text"), provider).toBe("text-to-video")
      expect(generateVideoQuoteLane(provider, undefined), provider).toBe("text-to-video")
    }
    expect(generateVideoQuoteLane(undefined, "frame")).toBe("image-to-video")
  })

  it("reference images alone are an image run only for a model that takes them there", () => {
    for (const provider of ["grok", "grok-i2v", "vidu-q4"]) expect(generateVideoQuoteLane(provider, "images"), provider).toBe("image-to-video")
    for (const provider of [...SEEDANCE_V1_PROVIDERS, "hailuo-standard", "wan-i2v", "wan", "seedance-2"]) expect(generateVideoQuoteLane(provider, "images"), provider).toBe("text-to-video")
  })

  it("prices either id of a model under the id its lane runs", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) for (const nodeType of LANES) {
      const ranAs = resolveVideoProviderForMode(provider, nodeType)
      expect(videoGenerationCreditId({ provider, nodeType, duration: 5 }), `${provider} ${nodeType}`).toBe(videoGenerationCreditId({ provider: ranAs, nodeType, duration: 5 }))
    }
  })
})

/** The size and the seconds a price id names. */
const namedIn = (id: string) => ({ size: /:(\d+p|\dk)(?=[:-]|$)/i.exec(id)?.[1]?.toLowerCase(), seconds: /:(\d+)s(?=:|$)/.exec(id)?.[1] })

/** Every size some model lists, one none does, and an empty text. */
const SIZES = [...new Set(VIDEO_GEN_PROVIDERS.flatMap((p) => videoRunLevers(p).resolutions ?? [])), "8k", ""]

/**
 * What a node may store: nothing; a size of any model, its own or another's; a
 * length no menu lists, one under and one past every menu, one between two and
 * one stored as text; both at once, where the size caps the length; Kling 3.0's
 * quality beside another size.
 */
const STORED: readonly VideoRunSettings[] = [
  {},
  ...SIZES.map((resolution) => ({ resolution })),
  ...[0, 1, 5.5, 7, 11, 17, 90, "10", "7", ""].map((duration) => ({ duration })),
  ...SIZES.map((resolution) => ({ resolution, duration: 16 })),
  { duration: 16, fps: 50 },
  { resolution: "1080p", draft: true },
  { resolution: "1080P", mode: "std" },
  { resolution: "720P", mode: "pro" },
  { mode: "4K" },
  { kling3Mode: "std" },
]

describe("the clip a node's menus show", () => {
  const priceOf = (provider: string, nodeType: (typeof LANES)[number], node: VideoRunSettings) =>
    videoGenerationCreditId({
      provider,
      nodeType,
      duration: node.duration as number | string | undefined,
      resolution: node.resolution as string | undefined,
      draft: node.draft === true,
      mode: (node.mode ?? node.kling3Mode) as string | undefined,
      fps: node.fps,
    })

  it.each(LANES)("%s: every model shows the size and the length it is priced at, whatever the node stores", (nodeType) => {
    const wrong: string[] = []
    for (const provider of VIDEO_GEN_PROVIDERS) for (const node of STORED) {
      const id = priceOf(provider, nodeType, node)
      const size = videoRunSize(provider, nodeType, node)
      const length = videoRunLength(provider, nodeType, node)
      const named = namedIn(id)
      // Chosen in the menu as shown, the clip is still priced the same.
      const asShown = priceOf(provider, nodeType, { ...node, ...(size !== undefined && videoSizeChoice(provider, size)), duration: length ?? node.duration })
      if ((size !== undefined && named.size !== undefined && named.size !== size.toLowerCase()) || (length !== undefined && named.seconds !== undefined && named.seconds !== String(length)) || asShown !== id) {
        wrong.push(`${provider} ${JSON.stringify(node)}: shows ${size} ${length}s, priced ${id}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("shows a size and a length for every model that has a menu of them", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) for (const nodeType of LANES) {
      const { resolutions, durations } = videoRunLevers(resolveVideoProviderForMode(provider, nodeType))
      expect(videoRunSize(provider, nodeType, {}) !== undefined, `${provider} size`).toBe((resolutions ?? []).length > 0)
      expect(videoRunLength(provider, nodeType, {}) !== undefined, `${provider} length`).toBe((durations ?? []).length > 0)
    }
  })

  it("a node that names no model shows the default model's own clip", () => {
    for (const nodeType of LANES) for (const provider of [undefined, ""]) {
      expect([videoRunSize(provider, nodeType, {}), videoRunLength(provider, nodeType, {})]).toEqual(["480p", 4])
      expect(videoRunLength(provider, nodeType, { duration: "6" })).toBe(6)
    }
  })
})

describe("the sizes a menu offers", () => {
  it("are the ones the run renders as named: 512P on Hailuo 02 Standard from a picture only, 1080p on Grok Imagine from text only", () => {
    const left = VIDEO_GEN_PROVIDERS.flatMap((provider) => STARTS.flatMap((start) =>
      (videoRunLevers(provider).resolutions ?? []).filter((size) => !offersVideoSize(provider, start, size)).map((size) => `${provider} ${start} ${size}`)))
    expect(left.sort()).toEqual(["grok frame 1080p", "grok images 1080p", "hailuo-standard images 512P", "hailuo-standard text 512P"])
    expect(videoSizeShown("hailuo-standard", "text", { resolution: "512P" })).toBe("768P")
    expect(videoSizeShown("hailuo-standard", "frame", { resolution: "512P" })).toBe("512P")
  })

  it("a start that is not known offers and shows what either run renders, and names no default the two disagree on", () => {
    expect(offersVideoSize("hailuo-standard", undefined, "512P")).toBe(true)
    expect(videoSizeShown("hailuo-standard", undefined, { resolution: "512P" })).toBe("512P")
    expect(videoSizeShown("wan-turbo", undefined, {})).toBeUndefined()
    expect(videoSizeShown("wan-3", undefined, {})).toBe("720p")
  })

  it("one chosen is the one that runs, whatever quality a Kling 3.0 node holds", () => {
    for (const held of [{}, { mode: "std" }, { mode: "pro" }, { mode: "4K" }, { kling3Mode: "pro" }]) for (const size of videoRunLevers("kling-3.0").resolutions ?? []) for (const lane of LANES) {
      expect(videoRunSize("kling-3.0", lane, { ...held, ...videoSizeChoice("kling-3.0", size) }), `${JSON.stringify(held)} ${size}`).toBe(size)
    }
    expect(videoSizeChoice("seedance-2", "720p")).toEqual({ resolution: "720p" })
  })
})

describe("the lengths a menu offers", () => {
  it("are the ones the run renders at the node's size and frame rate", () => {
    const capped: Record<string, number> = {}
    for (const provider of VIDEO_GEN_PROVIDERS) for (const lane of LANES) for (const resolution of [undefined, ...(videoRunLevers(provider).resolutions ?? [])]) for (const fps of [undefined, 50]) {
      const durations = videoRunLevers(provider).durations ?? []
      const offered = durations.filter((d) => offersVideoLength(provider, lane, { resolution, fps }, d))
      expect(offered.length > 0, `${provider} ${resolution}`).toBe(durations.length > 0)
      if (offered.length < durations.length) capped[`${provider} ${resolution ?? "its default"}${fps ? ` ${fps} fps` : ""}`] = Math.max(...offered)
    }
    expect(capped).toEqual({
      "hailuo-2.3 1080P": 6, "hailuo-2.3 1080P 50 fps": 6,
      "hailuo-2.3-pro 1080P": 6, "hailuo-2.3-pro 1080P 50 fps": 6,
      "ltx-2.3-fast 2k": 10, "ltx-2.3-fast 2k 50 fps": 10, "ltx-2.3-fast 4k": 10, "ltx-2.3-fast 4k 50 fps": 10,
      "ltx-2.5-fast its default 50 fps": 10, "ltx-2.5-fast 720p 50 fps": 10, "ltx-2.5-fast 1080p 50 fps": 10,
      "ltx-2.5-fast 1440p": 10, "ltx-2.5-fast 1440p 50 fps": 10,
    })
  })
})

describe("Video to Video: the size its menu shows", () => {
  const priceOf = (provider: string, v2vResolution: string | undefined, draft: boolean) =>
    isSeedanceVideoEditProvider(provider)
      ? seedanceVideoEditCreditId(provider, v2vResolution, draft)
      : wanRun(provider, "video-to-video", { resolution: v2vResolution })?.creditId
        ?? (isClipPricedV2vProvider(provider) ? videoToVideoEstimatePrice(provider, v2vResolution, undefined, undefined).creditId : undefined)

  it("is the one its run is priced at, whatever the node stores", () => {
    for (const { value: provider } of VIDEO_V2V_MODELS) for (const v2vResolution of [undefined, ...SIZES]) for (const draft of [false, true]) {
      const id = priceOf(provider, v2vResolution, draft)
      expect(videoEditRunSize(provider, { v2vResolution, draft })?.toLowerCase(), `${provider} ${v2vResolution}${draft ? " draft" : ""}`).toBe(id === undefined ? undefined : namedIn(id).size)
    }
  })

  it("a model with no size setting shows none", () => {
    expect(VIDEO_V2V_MODELS.map((m) => m.value).filter((p) => videoEditRunSize(p, {}) === undefined).sort()).toEqual(["luma-modify", "runway-aleph"])
  })
})
