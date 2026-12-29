// @test-units-by-name Only the named Kling preview and HD pricing rows are read.
import { expect, it, vi } from "vitest"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { KIE_CREDIT_USD, KLING_45_PREVIEW_KIE_TENTHS_PER_SEC } from "../../../providers/kie/models.js"
import { kling45CostUsd } from "../../../providers/kie/default-send-cost.js"
import { resolveVideoRequestNorm, videoRequestReferencePictureCount } from "../../../lib/video-request-norm.js"
import { videoGenerationRunLevers, videoGenerationRunNorm } from "../../../lib/video-run-levers.js"
import { checkKling45, kling45Problem } from "../../../lib/kling45-inputs.js"

vi.mock("../../../lib/config.js", async original => ({
  ...await original<typeof import("../../../lib/config.js")>(), hasCredits: () => true,
}))

const provider = "kling-4-5-preview"

/** Credits per KIE credit, in tenths: the credit conversion, read from its two figures. */
const CREDITS_PER_KIE_TENTHS = Math.round((KIE_CREDIT_USD / CREDIT_BASE_USD) * 10)
/** A row of the per-second ladder: KIE's bill for `n` seconds at `size` in credits, rounded up to the next 10 (integers, so the step is exact). */
const ladder = (size: "480p" | "1080p", n: number) => Math.ceil((KLING_45_PREVIEW_KIE_TENTHS_PER_SEC[size] * n * CREDITS_PER_KIE_TENTHS) / 1000) * 10

it("derives every row from the two rates, rounded up to the next 10, including HD finalization", () => {
  for (let n = 3; n <= 45; n++) {
    expect(STATIC_CREDIT_COSTS[`${provider}:${n}s:480p`], `${n}s 480p`).toBe(ladder("480p", n))
    expect(STATIC_CREDIT_COSTS[`${provider}:${n}s:1080p`], `${n}s 1080p`).toBe(ladder("1080p", n))
    expect(STATIC_CREDIT_COSTS[`${provider}-hd:${n}s`], `HD ${n}s`).toBe(n === 3 ? undefined : ladder("1080p", n))
  }
  // The bare ids are the default render, 5 s at 1080p.
  expect(STATIC_CREDIT_COSTS[provider]).toBe(ladder("1080p", 5))
  expect(STATIC_CREDIT_COSTS[`${provider}-hd`]).toBe(ladder("1080p", 5))
  // No other row in the family.
  const family = Object.keys(STATIC_CREDIT_COSTS).filter((id) => id === provider || id.startsWith(`${provider}:`) || id.startsWith(`${provider}-hd`))
  expect(family).toHaveLength(2 + 43 * 2 + 42)
  // The ladder's integer step holds only while the conversion is a whole number of tenths.
  expect(Math.abs((KIE_CREDIT_USD / CREDIT_BASE_USD) * 10 - CREDITS_PER_KIE_TENTHS)).toBeLessThan(1e-9)
})

it("prices each row at the least step of 10 that covers what its run is billed", () => {
  for (let n = 3; n <= 45; n++) {
    for (const resolution of ["480p", "1080p"] as const) {
      const row = STATIC_CREDIT_COSTS[`${provider}:${n}s:${resolution}`]!
      expect(row * CREDIT_BASE_USD + 1e-9, `${n}s ${resolution}`).toBeGreaterThanOrEqual(kling45CostUsd({ duration: n, resolution }))
      expect(row * CREDIT_BASE_USD - 10 * CREDIT_BASE_USD, `${n}s ${resolution}`).toBeLessThan(kling45CostUsd({ duration: n, resolution }))
    }
  }
})

it("normalizes draft size identically on direct and workflow runs", () => {
  const input = { provider, draft: true, duration: 45, resolution: "1080p", generateAudio: false, aspectRatio: "9:16" }
  expect(resolveVideoRequestNorm(input).resolution).toBe("480p")
  expect(videoGenerationRunLevers(provider, input)).toMatchObject({ draft: true, resolution: "480p", duration: 45, generateAudio: false })
  expect(videoGenerationRunLevers(provider, { duration: 3, resolution: "480p" })).not.toHaveProperty("draft")
})

it.each([{ generateAudio: false }, { sound: false }, { kling3Sound: false }])("a workflow refuses a silent clip of 3 s, or at 480p, before a hold: %j", silent => {
  expect(() => videoGenerationRunLevers(provider, { duration: 4, resolution: "1080p", ...silent })).not.toThrow()
  expect(() => videoGenerationRunLevers(provider, { duration: 3, resolution: "1080p", ...silent })).toThrow("from 4 to 45 seconds")
  expect(() => videoGenerationRunLevers(provider, { duration: 4, resolution: "480p", ...silent })).toThrow("choose Draft or 1080p")
})

it.each([-1, 2, 4.5, 46])("rejects duration %s before a hold", duration => {
  expect(kling45Problem(provider, { duration })).toBeTruthy()
  expect(() => videoGenerationRunLevers(provider, { duration })).toThrow()
})

// Reference pictures (decided 2026-12-27): a draft and a silent run exist only through the
// alternate route, which takes no reference picture for this model.
const PICTURE = "https://cdn.example/ref.png"
const WITH_PICTURES: ReadonlyArray<Record<string, unknown>> = [
  { referenceImageUrls: [PICTURE] },
  { connectedReferences: [{ url: PICTURE, label: "hero" }] },
]

it.each([{ draft: true }, { generateAudio: false }, { sound: false }])("refuses %o beside reference pictures before a hold, on a direct and a workflow run", lever => {
  for (const pictures of WITH_PICTURES) {
    expect(kling45Problem(provider, { duration: 5, aspectRatio: "16:9", ...lever, ...pictures })).toMatch(/reference pictures/)
  }
  expect(videoRequestReferencePictureCount(WITH_PICTURES[0]!)).toBe(1)
  expect(videoRequestReferencePictureCount(WITH_PICTURES[1]!)).toBe(1)
  expect(() => videoGenerationRunNorm(provider, { duration: 5, aspectRatio: "16:9", ...lever }, true, { referencePictures: 2, prompt: "p" })).toThrow(/reference pictures/)
  // Without pictures the same request is still the route's to take.
  expect(kling45Problem(provider, { duration: 5, aspectRatio: "16:9", ...lever, referenceImageUrls: [] })).toBeUndefined()
  expect(() => videoGenerationRunNorm(provider, { duration: 5, aspectRatio: "16:9", ...lever }, false, { referencePictures: 0, prompt: "p" })).not.toThrow()
})

it("takes reference pictures with sound and no draft, and prices the run on the model's own rows", () => {
  expect(kling45Problem(provider, { duration: 7, resolution: "480p", referenceImageUrls: [PICTURE] })).toBeUndefined()
  // The reference request bills its seconds at the size's rate, whatever the pictures.
  expect(kling45CostUsd({ duration: 7, resolution: "480p", image_urls: [PICTURE, PICTURE] })).toBe(kling45CostUsd({ duration: 7, resolution: "480p" }))
})

it("checkKling45 answers 400 for a draft with pictures, and passes the same pictures without it", async () => {
  const sent: unknown[] = []
  const reply = { status: (code: number) => ({ send: (body: unknown) => { sent.push([code, body]) } }) }
  await checkKling45({ body: { provider, prompt: "p", draft: true, aspectRatio: "16:9", referenceImageUrls: [PICTURE] } } as never, reply as never)
  expect(sent).toEqual([[400, { error: { code: "validation_error", message: expect.stringMatching(/reference pictures/) } }]])
  sent.length = 0
  await checkKling45({ body: { provider, prompt: "p", referenceImageUrls: [PICTURE] } } as never, reply as never)
  expect(sent).toEqual([])
})

// The reference request needs a prompt; the image lane takes none otherwise. Said before a hold, not at the send.
const NEEDS_PROMPT = /needs a prompt/

it("refuses reference pictures with no prompt before a hold, on a direct request", async () => {
  const sent: unknown[] = []
  const reply = { status: (code: number) => ({ send: (body: unknown) => { sent.push([code, body]) } }) }
  const ask = async (body: Record<string, unknown>) => {
    sent.length = 0
    await checkKling45({ body: { provider, duration: 5, ...body } } as never, reply as never)
    return sent[0]
  }
  const refused = [400, { error: { code: "validation_error", message: expect.stringMatching(NEEDS_PROMPT) } }]
  expect(await ask({ imageUrl: "https://cdn.example/start.png", referenceImageUrls: [PICTURE] })).toEqual(refused)
  expect(await ask({ referenceImageUrls: [PICTURE], prompt: "   " })).toEqual(refused)
  // With a prompt, or with no picture, the same request passes.
  expect(await ask({ imageUrl: "https://cdn.example/start.png", referenceImageUrls: [PICTURE], prompt: "she turns" })).toBeUndefined()
  expect(await ask({ imageUrl: "https://cdn.example/start.png" })).toBeUndefined()
  expect(await ask({ imageUrl: "https://cdn.example/start.png", referenceImageUrls: [] })).toBeUndefined()
})

it.each([
  { connectedReferences: [{ url: PICTURE, label: "hero" }] },
  { referenceImageUrls: [PICTURE], describedReferences: [{ description: "a red coat" }] },
  { referenceImageUrls: [PICTURE], direction: { style: "anime" } },
  { referenceImageUrls: [PICTURE], subject: { kind: "person" } },
  { referenceImageUrls: [PICTURE], injectCharacterContext: true, attachToCharacterId: "c1" },
])("never refuses a promptless request whose handler may still write the prompt: %o", async (body) => {
  const sent: unknown[] = []
  const reply = { status: (code: number) => ({ send: (b: unknown) => { sent.push([code, b]) } }) }
  await checkKling45({ body: { provider, duration: 5, ...body } } as never, reply as never)
  expect(sent).toEqual([])
})

it("refuses reference pictures with no composed prompt before a workflow run is held", () => {
  const data = { duration: 5, aspectRatio: "16:9" }
  expect(() => videoGenerationRunNorm(provider, data, true, { referencePictures: 1, prompt: "" })).toThrow(NEEDS_PROMPT)
  expect(() => videoGenerationRunNorm(provider, data, true, { referencePictures: 1, prompt: undefined })).toThrow(NEEDS_PROMPT)
  expect(() => videoGenerationRunNorm(provider, data, true, { referencePictures: 1, prompt: "she turns" })).not.toThrow()
  expect(() => videoGenerationRunNorm(provider, data, true, { referencePictures: 0, prompt: "" })).not.toThrow()
  // A caller that does not know the run's prompt (an estimate reads the node's own settings) is not refused.
  expect(() => videoGenerationRunNorm(provider, data, true)).not.toThrow()
  expect(kling45Problem(provider, { ...data, referenceImageUrls: [PICTURE] })).toBeUndefined()
  // Every other model takes pictures with no prompt as before.
  expect(() => videoGenerationRunNorm("seedance-2", { duration: 5 }, true, { referencePictures: 1, prompt: "" })).not.toThrow()
})
