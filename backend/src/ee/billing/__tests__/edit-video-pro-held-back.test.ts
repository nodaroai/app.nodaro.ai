/**
 * A model Edit Video Pro does not offer (`isEditVideoProProvider`): Seedance
 * 2.5 Flash, which it holds back, and every model outside the Seedance 2
 * family, one with rates a second included (MiniMax H3). A direct request (the
 * route prices through `computeEditVideoProPricing`), a stored or imported
 * node, or an MCP-written node naming it is refused before anything is priced
 * or held.
 */
import { describe, it, expect } from "vitest"
import { VideoProRunRefusedError } from "../../../lib/generate-video-pro-run.js"
import { computeEditVideoProPricing } from "../video-pro-run-pricing.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"

describe.each(["seedance-2-5-flash", "minimax-h3", "wan-3", "kling-3.0", "no-such-model"])("Edit Video Pro does not offer %s", (provider) => {
  const refusal = `${provider} is not offered on Edit Video Pro. Pick another Edit Video Pro model.`

  it("the route's pricing refuses it before pricing anything", async () => {
    const priced = computeEditVideoProPricing({ provider, spanStart: 0, spanEnd: 8 })
    await expect(priced).rejects.toThrow(refusal)
    // The error a route answers as a 400 with this sentence (lib/http-errors.ts).
    await expect(priced).rejects.toBeInstanceOf(VideoProRunRefusedError)
  })

  it("a workflow run refuses a node naming it before any job is built", () => {
    expect(() => buildPayload({ id: "e", type: "edit-video-pro", data: { provider, spanStart: 0, spanEnd: 8 } }, "job-1", { videoUrl: "https://cdn/x.mp4" })).toThrow(refusal)
  })
})

describe("Edit Video Pro's own models", () => {

  it.each([undefined, "seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5"])("%s still builds", (provider) => {
    const built = buildPayload({ id: "e", type: "edit-video-pro", data: { provider, spanStart: 0, spanEnd: 8 } }, "job-1", { videoUrl: "https://cdn/x.mp4" })
    expect(built.jobName).toBe("edit-video-pro")
  })
})
