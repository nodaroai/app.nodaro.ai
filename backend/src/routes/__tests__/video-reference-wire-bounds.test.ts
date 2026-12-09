/**
 * The video routes hold a request's flat reference lists to the model it names
 * (decided 2026-12-09): per kind, the larger of the model's own cap in
 * VIDEO_REF_LIMITS_BY_PROVIDER and the legacy floor of 30 images / 10 videos /
 * 10 audio clips, the one bound every model had before a model declared a wider
 * cap. So adding a model with a wider cap (HappyWan's 50 images) changes what
 * no other model does with a request.
 *
 * What guards it: the floor is pinned to the numbers every model had, and for
 * every model in the table, on both route bodies, a list of exactly its bound
 * parses and one more is refused on that field (the URL lists and the caption
 * lists). A model whose cap is over the bound fails the first; a bound that
 * moves for a model whose cap did not (a widened floor, a refine that reads
 * another model) fails the second. The routes themselves are driven in
 * video-reference-model-bound.test.ts.
 */
import { describe, expect, it } from "vitest"
import type { z } from "zod"
import { VIDEO_REF_LEGACY_WIRE_FLOOR, VIDEO_REF_LIMITS_BY_PROVIDER, VIDEO_REF_WIRE_MAX, videoRefWireCaps } from "@nodaro/shared/models"
import { generateVideoBody } from "../generate-video.js"
import { textToVideoBody } from "../text-to-video.js"
import { seedanceRefEstimateBody } from "../../ee/routes/seedance-ref-estimate.js"

const KINDS = [
  { kind: "images", urls: "referenceImageUrls", captions: undefined },
  { kind: "videos", urls: "referenceVideoUrls", captions: "referenceVideoCaptions" },
  { kind: "audio", urls: "referenceAudioUrls", captions: "referenceAudioCaptions" },
] as const

const ROUTES: ReadonlyArray<readonly [string, z.ZodTypeAny]> = [
  ["/v1/generate-video", generateVideoBody],
  ["/v1/text-to-video", textToVideoBody],
]

/** The issues a body raises on `field` (any other field's issue — a provider one route does not run — is not this test's). */
function issuesAt(schema: z.ZodTypeAny, body: Record<string, unknown>, field: string): string[] {
  const parsed = schema.safeParse(body)
  return parsed.success ? [] : parsed.error.issues.filter((i) => i.path[0] === field).map((i) => i.message)
}

const urls = (kind: string, n: number): string[] => Array.from({ length: n }, (_, i) => `https://example.com/${kind}-${i}`)

/** True when the route's provider list takes `model` (an image-to-video id is no text-to-video provider; such a body stops at its provider). */
const routeTakes = (schema: z.ZodTypeAny, model: string): boolean => issuesAt(schema, { provider: model, prompt: "p" }, "provider").length === 0

describe("the video routes hold each model's reference lists to max(its own cap, the legacy floor)", () => {
  it("the legacy floor is the bound every model had: 30 images, 10 videos, 10 audio clips", () => {
    expect(VIDEO_REF_LEGACY_WIRE_FLOOR).toEqual({ images: 30, videos: 10, audio: 10 })
  })

  it("a model's bound is its own cap where that is wider, the floor otherwise, and the floor for a model the table does not know", () => {
    expect(videoRefWireCaps("happywan")).toEqual({ images: 50, videos: 10, audio: 10 })
    expect(videoRefWireCaps("seedance-2-5")).toEqual({ images: 30, videos: 10, audio: 10 })
    expect(videoRefWireCaps("seedance-2")).toEqual({ images: 30, videos: 10, audio: 10 })
    expect(videoRefWireCaps("no-such-model")).toEqual({ ...VIDEO_REF_LEGACY_WIRE_FLOOR })
    expect(videoRefWireCaps(undefined)).toEqual({ ...VIDEO_REF_LEGACY_WIRE_FLOOR })
  })

  for (const [route, schema] of ROUTES) {
    for (const { kind, urls: field, captions } of KINDS) {
      it(`${route}: every model takes exactly its bound in ${field}${captions ? ` and ${captions}` : ""}, and one more is refused`, () => {
        const models = Object.keys(VIDEO_REF_LIMITS_BY_PROVIDER).filter((m) => routeTakes(schema, m))
        expect(models).toContain("happywan")
        expect(models).toContain("seedance-2-5")
        for (const model of models) {
          const bound = videoRefWireCaps(model)[kind]
          // The model's whole allowance always fits under its bound, and a model
          // whose cap is not above the floor is held to exactly the floor, as
          // before any model declared a wider cap.
          const own = VIDEO_REF_LIMITS_BY_PROVIDER[model]?.[kind] ?? 0
          expect(bound, `${model}: ${kind} bound`).toBeGreaterThanOrEqual(own)
          if (own <= VIDEO_REF_LEGACY_WIRE_FLOOR[kind]) expect(bound, `${model}: ${kind} bound`).toBe(VIDEO_REF_LEGACY_WIRE_FLOOR[kind])
          const atBound = urls(kind, bound)
          const over = urls(kind, bound + 1)
          expect(issuesAt(schema, { provider: model, prompt: "p", [field]: atBound }, field), `${model}: ${bound} ${kind}`).toEqual([])
          expect(issuesAt(schema, { provider: model, prompt: "p", [field]: over }, field), `${model}: ${bound + 1} ${kind}`).toEqual([
            `Too big: expected array to have <=${bound} items`,
          ])
          if (captions) {
            const caps = (n: number) => Array.from({ length: n }, (_, i) => `clip ${i}`)
            expect(issuesAt(schema, { provider: model, prompt: "p", [field]: atBound, [captions]: caps(bound) }, captions), `${model}: ${bound} captions`).toEqual([])
            expect(issuesAt(schema, { provider: model, prompt: "p", [captions]: caps(bound + 1) }, captions), `${model}: ${bound + 1} captions`).toEqual([
              `Too big: expected array to have <=${bound} items`,
            ])
          }
        }
      })
    }

    it(`${route}: a list over every model's bound is refused once, at the outer bound`, () => {
      for (const { kind, urls: field } of KINDS) {
        const over = urls(kind, VIDEO_REF_WIRE_MAX[kind] + 1)
        expect(issuesAt(schema, { provider: "seedance-2-5", prompt: "p", [field]: over }, field)).toEqual([
          `Too big: expected array to have <=${VIDEO_REF_WIRE_MAX[kind]} items`,
        ])
      }
    })
  }

  it("/v1/credits/seedance-ref-estimate: no model's declared video cap is over its referenceVideoUrls bound, and the bound holds", () => {
    for (const [model, limits] of Object.entries(VIDEO_REF_LIMITS_BY_PROVIDER)) {
      const cap = limits?.videos
      if (!cap) continue
      expect(issuesAt(seedanceRefEstimateBody, { provider: model, referenceVideoUrls: urls("videos", cap) }, "referenceVideoUrls"), `${model}: ${cap} videos`).toEqual([])
    }
    expect(issuesAt(seedanceRefEstimateBody, { provider: "happywan", referenceVideoUrls: urls("videos", VIDEO_REF_WIRE_MAX.videos + 1) }, "referenceVideoUrls")).not.toEqual([])
  })
})
