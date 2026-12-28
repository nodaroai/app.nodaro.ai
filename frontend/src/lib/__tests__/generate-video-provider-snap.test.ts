import { afterEach, describe, it, expect } from "vitest"
import { __resetSurfaceAvailabilityForTests } from "../surface-availability"
import { generateVideoProviderSnap } from "../generate-video-provider-snap"
import {
  VIDEO_GEN_MODELS,
  VIDEO_DURATION_OPTIONS,
  VIDEO_FPS_OPTIONS,
  getAspectRatiosForVideoModel,
  getVideoResolutionOptions,
} from "@/components/editor/config-panels/model-options"
import { isSeedanceDraftCapable } from "@nodaro/shared/model-catalog"
import { supportsReferenceTaskType } from "@nodaro/shared/models"
import { generateVideoQuoteLane, videoRunLength, videoRunSize } from "@nodaro/render-rules"

/** Stale states a node can carry from ANOTHER model (or an import / agent write). */
const STALE: ReadonlyArray<Record<string, unknown>> = [
  { resolution: "480p", aspectRatio: "21:9", duration: 4, draft: true, referenceTaskType: "edit" },
  { resolution: "2K", aspectRatio: "adaptive", duration: 30, fps: 50 },
  { resolution: "4k", aspectRatio: "Auto", duration: -1, fps: 24 },
  { resolution: "1080P", aspectRatio: "9:16", duration: 15, draft: false },
]

describe("generateVideoProviderSnap — every model ends on values it accepts", () => {
  for (const { value: provider } of VIDEO_GEN_MODELS) {
    it(provider, () => {
      for (const stale of STALE) {
        const after = { ...stale, ...generateVideoProviderSnap(stale, provider) }
        const res = getVideoResolutionOptions(provider)
        if (after.resolution !== undefined) expect(res?.map((o) => o.value), `${provider} resolution`).toContain(after.resolution)
        const ratios = getAspectRatiosForVideoModel(provider).map((o) => o.value)
        if (after.aspectRatio !== undefined) expect(ratios, `${provider} aspect`).toContain(after.aspectRatio)
        const durations = VIDEO_DURATION_OPTIONS[provider]?.map((o) => o.value)
        if (durations && after.duration !== undefined) expect(durations, `${provider} duration`).toContain(after.duration)
        const fps = VIDEO_FPS_OPTIONS[provider]?.map((o) => o.value)
        if (after.fps !== undefined) expect(fps, `${provider} fps`).toContain(after.fps)
        if (!isSeedanceDraftCapable(provider)) expect(after.draft, `${provider} draft`).toBeUndefined()
        if (!supportsReferenceTaskType(provider)) expect(after.referenceTaskType, `${provider} referenceTaskType`).toBeUndefined()
      }
    })
  }

  it("Gemini Omni Flash 1.2 opens on 8s at 720p, never its 360p first tier", () => {
    expect(generateVideoProviderSnap({}, "gemini-omni-flash-1-2")).toMatchObject({ duration: 8, resolution: "720p" })
  })

  it("PixVerse V6 Max opens on 5s at 720p, never its 1s / 360p first entries", () => {
    expect(generateVideoProviderSnap({}, "pixverse-v6-max")).toMatchObject({ duration: 5, resolution: "720p" })
    // A value it offers is kept; a stale one is moved onto what it renders.
    expect(generateVideoProviderSnap({ resolution: "540p", duration: 9 }, "pixverse-v6-max")).toEqual({})
    expect(generateVideoProviderSnap({ resolution: "4k", duration: 9 }, "pixverse-v6-max")).toMatchObject({ resolution: "720p" })
    // A ratio the text-to-video endpoint does not take is snapped; 21:9 and 2:3 are kept.
    expect(generateVideoProviderSnap({ resolution: "720p", duration: 5, aspectRatio: "21:9" }, "pixverse-v6-max")).toEqual({})
    expect(generateVideoProviderSnap({ resolution: "720p", duration: 5, aspectRatio: "2:3" }, "pixverse-v6-max")).toEqual({})
    expect(generateVideoProviderSnap({ resolution: "720p", duration: 5, aspectRatio: "adaptive" }, "pixverse-v6-max")).toMatchObject({ aspectRatio: "16:9" })
  })

  it("narrows a 15 s source trim for the Omni models that allow 10 s, and only then", () => {
    expect(generateVideoProviderSnap({ videoTrimStart: 2, videoTrimEnd: 17 }, "gemini-omni-flash")).toMatchObject({ videoTrimEnd: 12 })
    expect(generateVideoProviderSnap({ videoTrimStart: 2, videoTrimEnd: 17 }, "gemini-omni-flash-1-2")).not.toHaveProperty("videoTrimEnd")
    expect(generateVideoProviderSnap({ videoTrimStart: 2, videoTrimEnd: 8 }, "gemini-omni-flash")).not.toHaveProperty("videoTrimEnd")
  })

  it("is a no-op on a node that already fits", () => {
    expect(generateVideoProviderSnap({ resolution: "720p", aspectRatio: "16:9", duration: 8 }, "seedance-2-5")).toEqual({})
  })

  it("MiniMax H3 takes 480p onto its 2K default", () => {
    expect(generateVideoProviderSnap({ resolution: "480p" }, "minimax-h3").resolution).toBe("2K")
  })

  // Seedance 2.5's reference task type: a model that takes none clears it, so a
  // stale Edit never rides a later switch back unnoticed.
  it("clears a reference task type when the new model takes none", () => {
    const snap = generateVideoProviderSnap({ resolution: "720p", aspectRatio: "16:9", duration: 5, referenceTaskType: "edit" }, "kling-3.0")
    expect(snap).toHaveProperty("referenceTaskType")
    expect(snap.referenceTaskType).toBeUndefined()
  })

  it("keeps a reference task type on a model that takes it", () => {
    expect(generateVideoProviderSnap({ resolution: "720p", aspectRatio: "16:9", duration: 8, referenceTaskType: "edit" }, "seedance-2-5")).toEqual({})
  })

  it("clears a reference task type the new model does not list, and keeps one it does (HappyWan lists Edit only)", () => {
    const extend = generateVideoProviderSnap({ resolution: "720p", aspectRatio: "16:9", duration: 8, referenceTaskType: "extend" }, "happywan")
    expect(extend).toHaveProperty("referenceTaskType")
    expect(extend.referenceTaskType).toBeUndefined()
    expect(generateVideoProviderSnap({ resolution: "720p", aspectRatio: "16:9", duration: 8, referenceTaskType: "edit" }, "happywan-prime")).not.toHaveProperty("referenceTaskType")
  })
})

/**
 * Opening the panel never changes what a node runs, or its price: whatever the
 * node stores, the clip its run makes after the snap is the one it made before.
 */
describe("generateVideoProviderSnap — opening the panel keeps the clip that runs", () => {
  const SIZES = [...new Set(VIDEO_GEN_MODELS.flatMap(({ value }) => (getVideoResolutionOptions(value) ?? []).map((o) => o.value))), "4K", "8k"]
  const STORED: ReadonlyArray<Record<string, unknown>> = [
    {},
    ...SIZES.map((resolution) => ({ resolution })),
    ...[1, 7, 11, 16, 90].map((duration) => ({ duration })),
    ...SIZES.map((resolution) => ({ resolution, duration: 16 })),
    { duration: 16, fps: 50 },
    { resolution: "480p", draft: true },
    { resolution: "720P", mode: "pro" },
    { resolution: "1080p", kling3Mode: "std" },
    { mode: "4K" },
  ]

  it.each(["text", "frame"] as const)("every model, from a %s, whatever the node stores", (start) => {
    const moved: string[] = []
    for (const { value: provider } of VIDEO_GEN_MODELS) for (const stored of STORED) {
      const lane = generateVideoQuoteLane(provider, start)
      const clipOf = (data: Record<string, unknown>) => `${videoRunSize(provider, lane, data)} ${videoRunLength(provider, lane, data)}s`
      const data = { provider, ...stored }
      const patch = generateVideoProviderSnap(data, provider, null, { start })
      const [before, after] = [clipOf(data), clipOf({ ...data, ...patch })]
      if (before !== after) moved.push(`${provider} ${JSON.stringify(stored)}: ran ${before}, runs ${after} (${JSON.stringify(patch)})`)
    }
    expect(moved).toEqual([])
  })

  it("moves a size the model does not list to the one its run renders for it", () => {
    const opened = (data: Record<string, unknown>, start: "text" | "frame" = "text") => generateVideoProviderSnap(data, data.provider as string, null, { start })
    expect(opened({ provider: "seedance-2-fast", resolution: "1080p", duration: 8 })).toEqual({ resolution: "720p" })
    expect(opened({ provider: "wan-turbo", resolution: "1080p", duration: 5 }, "frame")).toEqual({ resolution: "720p" })
    expect(opened({ provider: "bytedance-pro", resolution: "4k", duration: 5 })).toEqual({ resolution: "1080p" })
    expect(opened({ provider: "hailuo-standard", resolution: "1080p", duration: 6 }, "frame")).toEqual({ resolution: "768P" })
    expect(opened({ provider: "kling-3.0", resolution: "480p", mode: "pro", duration: 5 })).toEqual({ resolution: "1080P" })
  })

  it("keeps a size the run renders though the model's menu has no row for it: Kling 3.0's 4K quality, 1080p on Grok Imagine from text", () => {
    expect(generateVideoProviderSnap({ provider: "kling-3.0", resolution: "4K", mode: "4K", duration: 5 }, "kling-3.0", null, { start: "text" })).toEqual({})
    // A 4K named without the quality is not one the run renders: it makes 1080P.
    expect(generateVideoProviderSnap({ provider: "kling-3.0", resolution: "4K", duration: 5 }, "kling-3.0", null, { start: "text" })).toEqual({ resolution: "1080P" })
    expect(generateVideoProviderSnap({ provider: "grok-i2v", resolution: "1080p", duration: 6 }, "grok-i2v", null, { start: "text" })).toEqual({})
    expect(generateVideoProviderSnap({ provider: "grok-i2v", resolution: "1080p", duration: 6 }, "grok-i2v", null, { start: "frame" })).toEqual({ resolution: "720p" })
  })

  it("keeps Auto on a model that makes a new clip at Auto, and clears it on one that does not", () => {
    for (const { value: provider } of VIDEO_GEN_MODELS) {
      const after = { duration: -1, ...generateVideoProviderSnap({ provider, duration: -1 }, provider, null, { start: "text" }) }
      const listsAuto = VIDEO_DURATION_OPTIONS[provider]?.some((o) => o.value === -1) === true
      if (listsAuto) expect(after.duration, provider).toBe(-1)
      else expect(after.duration, provider).not.toBe(-1)
    }
  })

  it("LTX 2.3 Fast: a saved 16 s at 4k becomes the 10 s it makes there, the size kept", () => {
    expect(generateVideoProviderSnap({ provider: "ltx-2.3-fast", resolution: "4k", duration: 16 }, "ltx-2.3-fast", null, { start: "text" })).toEqual({ duration: 10 })
    expect(generateVideoProviderSnap({ provider: "ltx-2.3-fast", resolution: "1080p", duration: 16 }, "ltx-2.3-fast", null, { start: "text" })).toEqual({})
  })

  it("on a switch too, a size the new model does not list becomes the one it renders for it", () => {
    const switchedTo = (provider: string, data: Record<string, unknown>) => generateVideoProviderSnap(data, provider, null, { switched: true, start: "text" })
    expect(switchedTo("seedance-2-fast", { provider: "seedance-2-5", resolution: "1080p" })).toMatchObject({ resolution: "720p" })
    expect(switchedTo("kling-3.0", { provider: "seedance-2-5", resolution: "1080p" })).toMatchObject({ resolution: "1080P" })
    expect(switchedTo("kling-3.0", { provider: "seedance-2-5", resolution: "720p" })).toMatchObject({ resolution: "720P" })
    expect(switchedTo("hailuo-2.3", { provider: "seedance-2-5", resolution: "4k" })).toMatchObject({ resolution: "1080P" })
  })
})

/**
 * Under the free-credit video limits a fail-safe writes an OPEN value — never
 * one the run would refuse (the rule #2246 gave the panel; the strip shares it).
 */
describe("generateVideoProviderSnap — free-credit limits", () => {
  const LIMITS = { enabled: true, maxSeconds: 4 }
  it("Wan 3.0's unset defaults land on open values, not 5 s / 720p", async () => {
    const { lockedVideoDuration, lockedVideoResolution } = await import("@/lib/free-video-locks")
    const snap = generateVideoProviderSnap({}, "wan-3", LIMITS)
    expect(lockedVideoDuration(LIMITS, "wan-3", snap.duration as number)).toBeNull()
    expect(lockedVideoResolution(LIMITS, "wan-3", snap.resolution as string)).toBeNull()
  })
  it("without limits the defaults are unchanged", () => {
    expect(generateVideoProviderSnap({}, "wan-3")).toMatchObject({ duration: 5, resolution: "720p" })
  })
  it("Vidu Q4 persists its declared 5 s / 720p defaults, never the 3 s / 540p first rungs", () => {
    expect(generateVideoProviderSnap({}, "vidu-q4")).toMatchObject({ duration: 5, resolution: "720p" })
    // A stale resolution from another model snaps to the declared 720p. An
    // off-menu duration becomes the nearest the run makes of it, its price
    // unchanged, or, on a switch of the model, the first rung (Wan 3.0 parity).
    // Either way the persisted value is the one the badge quotes and the run bills.
    expect(generateVideoProviderSnap({ resolution: "480p", duration: 30 }, "vidu-q4")).toMatchObject({ resolution: "720p", duration: 16 })
    expect(generateVideoProviderSnap({ resolution: "480p", duration: 30 }, "vidu-q4", null, { switched: true })).toMatchObject({ resolution: "720p", duration: 3 })
    // A legal value is left alone, and no aspect ratio is invented.
    const kept = generateVideoProviderSnap({ resolution: "2k", duration: 9 }, "vidu-q4")
    expect(kept).not.toHaveProperty("resolution")
    expect(kept).not.toHaveProperty("duration")
    expect(kept).not.toHaveProperty("aspectRatio")
  })
})

describe("generateVideoProviderSnap — a value the model is not offered right now", () => {
  const hide = (hiddenChoices: Record<string, Record<string, string[]>>) => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], hiddenChoices })
  afterEach(() => __resetSurfaceAvailabilityForTests(null))

  it("is never written when the snap picks a value", () => {
    hide({ "seedance-2-5": { resolution: ["480p"], aspectRatio: ["21:9"] } })
    const after = generateVideoProviderSnap({ resolution: "2K", aspectRatio: "nope" }, "seedance-2-5", null, { switched: true })
    expect(after.resolution).toBeDefined()
    expect(after.resolution).not.toBe("480p")
    expect(after.aspectRatio).not.toBe("21:9")
  })

  it("a saved one stays as saved on a model that did not change", () => {
    hide({ "seedance-2-5": { resolution: ["1080p"], duration: ["15"], aspectRatio: ["16:9"] } })
    expect(generateVideoProviderSnap({ provider: "seedance-2-5", resolution: "1080p", duration: 15, aspectRatio: "16:9" }, "seedance-2-5")).toEqual({})
  })

  it("moves to the nearest value offered when the person switches the model", () => {
    hide({ "seedance-2-5": { resolution: ["1080p"], duration: ["15", "auto"], aspectRatio: ["16:9"] } })
    const after = generateVideoProviderSnap({ provider: "seedance-2", resolution: "1080p", duration: 15, aspectRatio: "16:9" }, "seedance-2-5", null, { switched: true })
    expect(after.resolution).toBe("720p")
    expect(after.duration).toBe(14)
    expect(after.aspectRatio).toBeDefined()
    expect(after.aspectRatio).not.toBe("16:9")
    // Auto moves to the length the model renders by default when that one is offered.
    expect(generateVideoProviderSnap({ provider: "seedance-2", duration: -1 }, "seedance-2-5", null, { switched: true }).duration).toBe(8)
  })

  it("a lane judged by its mode alone is never moved (a declared edit keeps its Auto length)", () => {
    hide({ "seedance-2-5": { duration: ["auto"] } })
    expect(generateVideoProviderSnap({ provider: "seedance-2", duration: -1, referenceTaskType: "edit" }, "seedance-2-5", null, { switched: true }).duration).toBeUndefined()
  })
})

it("PixVerse V7 offers the four qualities and all whole seconds, respecting free limits", () => {
  const provider = "pixverse-v7"
  expect(getVideoResolutionOptions(provider)?.map(o => o.value)).toEqual(["480p", "720p", "1080p", "2k"])
  expect(VIDEO_DURATION_OPTIONS[provider]?.map(o => Number(o.value))).toEqual(Array.from({ length: 58 }, (_, i) => i + 3))
  expect(generateVideoProviderSnap({}, provider)).toMatchObject({ resolution: "1080p", duration: 10 })
  const free = generateVideoProviderSnap({}, provider, { enabled: true, maxSeconds: 4 })
  expect(free.resolution).toBe("480p")
  expect([3, 4]).toContain(free.duration)
})
