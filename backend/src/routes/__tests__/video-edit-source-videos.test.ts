/**
 * A HappyWan edit edits ONE clip (catalog `editSource.oneVideo`, decided
 * 2026-12-09): a request that declares an edit and sends several reference
 * videos is refused before anything is held, with the sentence that names the
 * extra clips, on both generation routes and on the Video to Video edit lane
 * (which runs /v1/text-to-video's pre-checks on the rewritten body, the source
 * clip first). Seedance keeps its own rule: an edit may be handed more clips.
 */
import { describe, it, expect } from "vitest"
import type { FastifyReply, FastifyRequest } from "fastify"
import { refuseEditSourceVideosPreHandler, generateVideoPricing } from "../generate-video.js"
import { withJobSubmissionContext } from "../../lib/job-submission-context.js"
import { textToVideoPricing } from "../text-to-video.js"
import { seedanceEditRunBody } from "../video-to-video.js"

function run(body: Record<string, unknown>, request: Partial<FastifyRequest> = {}) {
  const sent: { status?: number; body?: unknown } = {}
  const reply = {
    status(code: number) { sent.status = code; return reply },
    send(payload: unknown) { sent.body = payload; return reply },
  } as unknown as FastifyReply
  return refuseEditSourceVideosPreHandler({ ...request, body } as FastifyRequest, reply).then(() => sent)
}

const CLIP = "https://cdn.example.com/source.mp4"
const OTHER = "https://cdn.example.com/other.mp4"

describe("refuseEditSourceVideosPreHandler", () => {
  it("refuses a HappyWan edit sent two clips, on both tiers, naming the extra clip", async () => {
    for (const provider of ["happywan", "happywan-prime"]) {
      const r = await run({ provider, referenceTaskType: "edit", referenceVideoUrls: [CLIP, OTHER] })
      expect(r.status, provider).toBe(400)
      expect(r.body, provider).toEqual({ error: {
        code: "too_many_references",
        message: `${provider} takes at most 1 reference video for an edit (the clip it edits); this request sends 2. Remove 1.`,
      } })
    }
  })

  it("lets one clip through, and never judges a request that declares no edit, sends no clip or runs on Seedance", async () => {
    expect((await run({ provider: "happywan", referenceTaskType: "edit", referenceVideoUrls: [CLIP] })).status).toBeUndefined()
    expect((await run({ provider: "happywan", referenceVideoUrls: [CLIP, OTHER] })).status).toBeUndefined()
    expect((await run({ provider: "happywan", referenceTaskType: "reference", referenceVideoUrls: [CLIP, OTHER] })).status).toBeUndefined()
    expect((await run({ provider: "happywan", referenceTaskType: "edit", referenceImageUrls: ["https://cdn.example.com/i.png"] })).status).toBeUndefined()
    expect((await run({ provider: "seedance-2-5", referenceTaskType: "edit", referenceVideoUrls: [CLIP, OTHER] })).status).toBeUndefined()
    // A blank entry is not a clip sent.
    expect((await run({ provider: "happywan", referenceTaskType: "edit", referenceVideoUrls: [CLIP, " "] })).status).toBeUndefined()
  })

  it("refuses the Video to Video edit lane's body when extra clips ride beside the source", async () => {
    const body = seedanceEditRunBody({ provider: "happywan", videoUrl: CLIP, referenceVideoUrls: [OTHER], prompt: "make it winter" })
    expect(body).toMatchObject({ referenceTaskType: "edit", referenceVideoUrls: [CLIP, OTHER] })
    expect((await run(body)).status).toBe(400)
    const alone = seedanceEditRunBody({ provider: "happywan-prime", videoUrl: CLIP, prompt: "make it winter" })
    expect((await run(alone)).status).toBeUndefined()
  })

  it("admits native Prime 4K for a trusted worker child only and still requires one clip", async () => {
    const request = { userId: "caller", method: "POST", url: "/v1/generate-video", authKind: "internal" as const }
    const parentJobId = "12345678-1234-4321-8123-123456789abc"
    const edit = { provider: "happywan-prime", referenceTaskType: "edit", referenceVideoUrls: [CLIP], resolution: "4k" }
    expect((await run({ ...edit, parentJobId, trustedPluginCaller: true }, request)).status).toBe(400)
    await withJobSubmissionContext({ ...request, parentJobId, trustedPluginCaller: true }, async () => {
      expect((await run(edit, request)).status).toBeUndefined()
      expect((await run({ ...edit, referenceVideoUrls: [CLIP, OTHER] }, request)).status).toBe(400)
      expect((await run(edit, { ...request, userId: "other" })).status).toBe(400)
    })
  })

  it("refuses a HappyWan Prime edit at 4K in any 4K spelling, before anything is held; a 4K reference run passes", async () => {
    for (const resolution of ["4k", "4K", "2160p", "UHD"]) {
      const r = await run({ provider: "happywan-prime", referenceTaskType: "edit", referenceVideoUrls: [CLIP], resolution })
      expect(r.status, resolution).toBe(400)
      expect(r.body, resolution).toEqual({ error: {
        code: "validation_error",
        message: "HappyWan Prime does not edit a video at 4K: choose 480p, 720p, 1080p for the edit, or make a new clip at 4K without the edit.",
      } })
    }
    expect((await run({ provider: "happywan-prime", referenceTaskType: "edit", referenceVideoUrls: [CLIP], resolution: "1080p" })).status).toBeUndefined()
    expect((await run({ provider: "happywan-prime", referenceTaskType: "reference", referenceVideoUrls: [CLIP], resolution: "4k" })).status).toBeUndefined()
    expect((await run({ provider: "happywan-prime", resolution: "4k" })).status).toBeUndefined()
    // The Video to Video edit lane's rewritten body is judged the same way.
    expect((await run(seedanceEditRunBody({ provider: "happywan-prime", videoUrl: CLIP, prompt: "make it winter", resolution: "4k" })) ).status).toBe(400)
  })

  it("runs in both generation routes' pre-checks, after the reference caps and before the clip-length probe", () => {
    for (const chain of [generateVideoPricing.prechecks, textToVideoPricing.prechecks]) {
      const names = chain.map((f) => f.name)
      expect(names).toContain("refuseEditSourceVideosPreHandler")
      expect(names.indexOf("refuseVideoReferencesOverLimitPreHandler")).toBeLessThan(names.indexOf("refuseEditSourceVideosPreHandler"))
      expect(names.indexOf("refuseEditSourceVideosPreHandler")).toBeLessThan(names.indexOf("validateRefVideoDurationPreHandler"))
      // A Gemini Omni run's own input rule (generate-video.gemini.test.ts) is asked in the same place.
      expect(names.indexOf("refuseEditSourceVideosPreHandler")).toBeLessThan(names.indexOf("refuseGeminiOmniInputsPreHandler"))
      expect(names.indexOf("refuseGeminiOmniInputsPreHandler")).toBeLessThan(names.indexOf("validateRefVideoDurationPreHandler"))
    }
  })
})
