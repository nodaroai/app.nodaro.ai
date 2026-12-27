// @test-units-by-name prices the Seedance v1 credit rows and the node type it names (generate-video)
import { describe, it, expect } from "vitest"
import { generateVideoQuoteLane, laneDefaultResolution } from "@nodaro/render-rules"
import { buildVideoCreditModelIdentifier, videoGenerationCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { SEEDANCE_V1_PROVIDERS } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS, CreditsService } from "../credits.js"
import { seedanceV1KieCredits, seedanceV1Levers } from "../../../providers/kie/seedance-v1.js"
import { resolveVideoRequestNorm } from "../../../lib/video-request-norm.js"

/** Every length and resolution of the family, with its price before the usual charge. */
const ROWS = [
  ["bytedance-lite", 5, "480p", 30], ["bytedance-lite", 10, "480p", 50],
  ["bytedance-lite", 5, "720p", 60], ["bytedance-lite", 10, "720p", 120],
  ["bytedance-lite", 5, "1080p", 130], ["bytedance-lite", 10, "1080p", 250],
  ["bytedance-pro", 5, "480p", 60], ["bytedance-pro", 10, "480p", 120],
  ["bytedance-pro", 5, "720p", 130], ["bytedance-pro", 10, "720p", 260],
  ["bytedance-pro", 5, "1080p", 300], ["bytedance-pro", 10, "1080p", 590],
  ["bytedance-pro-fast", 5, "720p", 60], ["bytedance-pro-fast", 10, "720p", 110],
  ["bytedance-pro-fast", 5, "1080p", 120], ["bytedance-pro-fast", 10, "1080p", 240],
] as const
const MODES = ["image-to-video", "text-to-video"] as const

/** The id a request without a length or a resolution is priced at, through the routes' own normalization. */
const routeId = (provider: string, mode: (typeof MODES)[number], duration?: number, resolution?: string) => {
  const norm = resolveVideoRequestNorm({ provider, duration, resolution })
  return { id: buildVideoCreditModelIdentifier(provider, norm.duration, undefined, mode, undefined, norm.resolution, false), norm }
}

describe("Seedance v1 is priced by the length and resolution it renders", () => {
  it.each(ROWS)("%s %is at %s costs %i, from text and from an image", (provider, seconds, resolution, credits) => {
    const id = `${provider}:${seconds}s:${resolution}`
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
    expect(MODEL_CATALOG[provider]!.pricing!.find((p) => p.identifier === id)?.credits).toBe(credits)
    for (const mode of MODES) {
      expect(buildVideoCreditModelIdentifier(provider, seconds, undefined, mode, undefined, resolution)).toBe(id)
      const sent = seedanceV1Levers(provider, mode, seconds, resolution)
      expect(sent).toEqual({ duration: String(seconds), resolution })
      expect(credits).toBe(Math.ceil((Math.round(seedanceV1KieCredits(provider, sent) * 1000) / 1000) * 2.5 / 10) * 10)
    }
  })

  it("the rows are every length and resolution of the catalog, and no other", () => {
    for (const provider of SEEDANCE_V1_PROVIDERS) {
      const entry = MODEL_CATALOG[provider]!
      const expected = entry.durations!.flatMap((d) => entry.resolutions!.map((r) => `${provider}:${d}s:${r}`)).sort()
      expect(ROWS.filter((r) => r[0] === provider).map((r) => `${r[0]}:${r[1]}s:${r[2]}`).sort()).toEqual(expected)
      expect(Object.keys(STATIC_CREDIT_COSTS).filter((k) => k.startsWith(`${provider}:`)).sort()).toEqual(expected)
    }
  })

  it.each([
    ["bytedance-lite", "image-to-video", "480p"], ["bytedance-lite", "text-to-video", "720p"],
    ["bytedance-pro", "image-to-video", "480p"], ["bytedance-pro", "text-to-video", "720p"],
    ["bytedance-pro-fast", "image-to-video", "720p"],
  ] as const)("%s %s with no setting is priced and sent at 5 s %s", (provider, mode, resolution) => {
    const { id, norm } = routeId(provider, mode)
    expect(id).toBe(`${provider}:5s:${resolution}`)
    expect(seedanceV1Levers(provider, mode, norm.duration as number | undefined, norm.resolution)).toEqual({ duration: "5", resolution })
    expect(seedanceV1Levers(provider, mode, undefined, undefined)).toEqual({ duration: "5", resolution })
    expect(videoGenerationCreditId({ provider, nodeType: mode })).toBe(id)
    // The bare id, for older clients and the motion routes with no length: the default run from an image.
    if (mode === "image-to-video") expect(STATIC_CREDIT_COSTS[provider]).toBe(STATIC_CREDIT_COSTS[id])
  })

  it("whatever is asked, the id priced is the length and resolution sent", () => {
    for (const provider of SEEDANCE_V1_PROVIDERS) for (const mode of MODES) {
      for (const duration of [undefined, -1, 0, 1, 5, 7, 8, 10, 15, 60]) {
        for (const resolution of [undefined, "480p", "720p", "1080p", "1080P", "4k", "540p", "nonsense"]) {
          const { id, norm } = routeId(provider, mode, duration, resolution)
          const sent = seedanceV1Levers(provider, mode, norm.duration as number | undefined, norm.resolution)
          expect(id, `${mode} ${duration} ${resolution}`).toBe(`${provider}:${sent.duration}s:${sent.resolution}`)
          expect(STATIC_CREDIT_COSTS[id], id).toBeGreaterThan(0)
        }
      }
    }
  })

  it("a Generate Video node is quoted by what it starts from, at the size shown when it names none; a start not known is the dearer text run", () => {
    for (const provider of SEEDANCE_V1_PROVIDERS) {
      expect((["frame", "images", "text", undefined] as const).map((start) => generateVideoQuoteLane(provider, start)), provider)
        .toEqual(["image-to-video", "text-to-video", "text-to-video", "text-to-video"])
      for (const mode of MODES) expect(`${provider}:5s:${laneDefaultResolution(provider, mode)}`).toBe(videoGenerationCreditId({ provider, nodeType: mode }))
    }
  })

  it("the server's estimate reads the pictures wired in: from text at 720p, from a frame at 480p", () => {
    const nodes = [
      { id: "i", type: "upload-image", data: { url: "https://m.test/a.png" } },
      { id: "v", type: "generate-video", data: { provider: "bytedance-pro" } },
    ]
    const estimate = (edges?: Array<{ source: string; target: string; targetHandle: string }>) =>
      CreditsService.estimateWorkflowBaseCredits(nodes, edges)
    expect(estimate([])).toBe(130)
    expect(estimate([{ source: "i", target: "v", targetHandle: "startFrame" }])).toBe(60)
    expect(estimate([{ source: "i", target: "v", targetHandle: "endFrame" }])).toBe(60)
    // Wiring not known: the dearer of the two, never the cheaper.
    expect(estimate()).toBe(130)
  })
})
