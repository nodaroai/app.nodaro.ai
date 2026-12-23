import { describe, expect, it } from "vitest"
import {
  IMAGE_ROUTE_CLAIM_REF,
  IMAGE_ROUTE_PROVIDER_KIND,
  imageRouteCodeOf,
  imageRouteReference,
  imageRouteRequestOfInput,
  imageRouteRequestOfSend,
  imageRouteRunOf,
  imageRouteServiceOf,
  imageRouteTaskRefOf,
  withImageRouteRun,
} from "../image-route-request.js"

/** The neutral image request a route is offered (lib/image-route-request.ts). */
const JOB = "33333333-3333-4333-8333-333333333333"

describe("imageRouteRequestOfInput (admission)", () => {
  it("states a generation, an image-to-image and an edit in the one shape", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", {
      provider: "nano-banana-pro", prompt: "a cat", resolution: "2k", aspectRatio: "16:9", referenceImageUrls: ["https://cdn.example/r.png"],
    })).toEqual({ jobId: JOB, jobType: "generate-image", model: "nano-banana-pro", prompt: "a cat", resolution: "2k", aspectRatio: "16:9", inputImageUrls: ["https://cdn.example/r.png"] })
    expect(imageRouteRequestOfInput(JOB, "image-to-image", {
      provider: "seedream-5-pro-i2i", prompt: "make it red", imageUrl: "https://cdn.example/s.png", referenceImageUrls: ["https://cdn.example/r.png"], quality: "high", outputFormat: "jpg", background: "transparent", maskUrl: "https://cdn.example/m.png",
    })).toEqual({
      jobId: JOB, jobType: "image-to-image", model: "seedream-5-pro-i2i", prompt: "make it red", inputImageUrls: ["https://cdn.example/s.png", "https://cdn.example/r.png"],
      quality: "high", outputFormat: "jpg", background: "transparent", maskUrl: "https://cdn.example/m.png",
    })
    expect(imageRouteRequestOfInput(JOB, "edit-image", { provider: "qwen-edit", prompt: "remove the sign", imageUrl: "https://cdn.example/s.png" }))
      .toEqual({ jobId: JOB, jobType: "edit-image", model: "qwen-edit", prompt: "remove the sign", inputImageUrls: ["https://cdn.example/s.png"] })
  })

  it("a workflow's generate-image names its model in `model` before `provider`; PNG is no format of its own", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { model: "gpt-image-2", provider: "kie", prompt: "x", outputFormat: "png" }))
      .toEqual({ jobId: JOB, jobType: "generate-image", model: "gpt-image-2", prompt: "x", inputImageUrls: [] })
  })

  it("a model's own default format is carried as none: Nano Banana 3's auto, while its PNG is a format of its own", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "nano-banana-3", prompt: "x", outputFormat: "auto" }))
      .toEqual({ jobId: JOB, jobType: "generate-image", model: "nano-banana-3", prompt: "x", inputImageUrls: [] })
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "nano-banana-3", prompt: "x", outputFormat: "png" })?.outputFormat).toBe("png")
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "generate-image" }, { model: "nano-banana-3", prompt: "x", inputImageUrls: [], settings: { output_format: "png" } }))
      .toEqual({ request: { jobId: JOB, jobType: "generate-image", model: "nano-banana-3", prompt: "x", inputImageUrls: [], outputFormat: "png" } })
  })

  it("names the model the send will name (the provider's own swap, through `sendModel`)", () => {
    const req = imageRouteRequestOfInput(JOB, "generate-image", { provider: "gpt-image-2", prompt: "x", referenceImageUrls: ["https://cdn.example/r.png"] }, (m, images) => (images ? `${m}-i2i` : m))
    expect(req?.model).toBe("gpt-image-2-i2i")
  })

  it("is not offered for a setting the shape cannot carry, a set, an inpaint or a base edit, no model, or another lane", () => {
    const base = { provider: "nano-banana-pro", prompt: "x" }
    for (const extra of [
      { seed: 7 }, { negativePrompt: "blur" }, { strength: 0.4 }, { guidanceScale: 3 }, { renderingSpeed: "TURBO" }, { styleType: "REALISTIC" },
      { expandPrompt: true }, { gifFrames: 8 }, { svgLevel: "fine" }, { imageSubjects: [{ name: "a", imageUrls: ["u"] }] }, { extraParams: { lora_version: "v" } },
      { imageSetCount: 4 }, { baseImageUrl: "https://cdn.example/b.png" }, { maskUrl: "https://cdn.example/m.png" },
    ]) {
      expect(imageRouteRequestOfInput(JOB, "generate-image", { ...base, ...extra }), JSON.stringify(extra)).toBeNull()
    }
    expect(imageRouteRequestOfInput(JOB, "generate-image", { prompt: "x" })).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "image-to-video", base)).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "image-to-image", base)).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "edit-image", { provider: "topaz-image-upscale", imageUrl: "u", upscaleFactor: "2" })).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "edit-image", { provider: "grok-2-edit", taskId: "t" })).toBeNull()
    // An edit's ratio becomes a provider-specific size on its send.
    expect(imageRouteRequestOfInput(JOB, "edit-image", { provider: "qwen-edit", imageUrl: "u", aspectRatio: "16:9" })).toBeNull()
    // A set of one is one image, and empty settings are no settings.
    expect(imageRouteRequestOfInput(JOB, "generate-image", { ...base, imageSetCount: 1, seed: null, negativePrompt: "", extraParams: {} })).not.toBeNull()
  })
})

describe("a request whose default charge is settled at the commit is never offered", () => {
  const job = { jobId: JOB, jobType: "image-to-image" }
  const sibling = (m: string, images: boolean) => (images ? `${m}-i2i` : m)

  it("GPT Image 2.6 Flare and Sunburst at quality Auto (held at Max, settled on the task's own usage), at admission and at the send", () => {
    for (const provider of ["gpt-image-2-6-flare", "gpt-image-2-6-sunburst"]) {
      for (const quality of ["auto", "Auto", " AUTO "]) {
        expect(imageRouteRequestOfInput(JOB, "generate-image", { provider, prompt: "x", quality }), `${provider} ${quality}`).toBeNull()
        expect(imageRouteRequestOfInput(JOB, "generate-image", { model: provider, prompt: "x", quality, referenceImageUrls: ["https://cdn.example/r.png"] }, sibling)).toBeNull()
        expect(imageRouteRequestOfInput(JOB, "image-to-image", { provider: `${provider}-i2i`, prompt: "x", imageUrl: "https://cdn.example/s.png", quality })).toBeNull()
        expect(imageRouteRequestOfSend(job, { model: provider, prompt: "x", inputImageUrls: [], settings: { quality } })).toEqual({ uncarried: ["quality"] })
        expect(imageRouteRequestOfSend(job, { model: `${provider}-i2i`, prompt: "x", inputImageUrls: ["u"], settings: { quality, resolution: "2K" } })).toEqual({ uncarried: ["quality"] })
      }
      // A fixed quality has a fixed row: offered as before.
      expect(imageRouteRequestOfInput(JOB, "generate-image", { provider, prompt: "x", quality: "high" })).toMatchObject({ model: provider, quality: "high" })
      expect(imageRouteRequestOfSend(job, { model: provider, prompt: "x", inputImageUrls: [], settings: { quality: "max" } })).toHaveProperty("request")
    }
    // "auto" on a model whose price is fixed is no settled price.
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "gpt-image-2-6-economy", prompt: "x", quality: "auto" })).not.toBeNull()
  })

  it("a set held for the images it asked and settled on those it stored", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "kling-image-4", prompt: "x", setHoldCreditId: "kling-image-4:2k:x3" })).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "kling-image-4", prompt: "x", imageSetCount: 3 })).toBeNull()
    expect(imageRouteRequestOfSend(job, { model: "kling-image-4", prompt: "x", inputImageUrls: [], settings: { image_set_count: 3 } })).toEqual({ uncarried: ["image_set_count"] })
  })
})

// Nano Banana 3's mask edit runs on the default provider only (its config's
// `routeExcludesMask`, decided 2026-12-19): both builders refuse it.
describe("a mask the route may not take", () => {
  const MASK = "https://cdn.example/m.png"
  it("is not offered at admission, and not carried at the send", () => {
    expect(imageRouteRequestOfInput(JOB, "image-to-image", { provider: "nano-banana-3", prompt: "x", imageUrl: "https://cdn.example/s.png", maskUrl: MASK })).toBeNull()
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "image-to-image" }, { model: "nano-banana-3", prompt: "x", inputImageUrls: ["u"], settings: { resolution: "2K", aspect_ratio: "auto", mask_url: MASK } }))
      .toEqual({ uncarried: ["mask_url"] })
  })

  it("without a mask the same request is offered and carried", () => {
    expect(imageRouteRequestOfInput(JOB, "image-to-image", { provider: "nano-banana-3", prompt: "x", imageUrl: "https://cdn.example/s.png" })).toMatchObject({ model: "nano-banana-3" })
    for (const mask_url of [undefined, ""]) {
      expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "image-to-image" }, { model: "nano-banana-3", prompt: "x", inputImageUrls: ["u"], settings: { resolution: "2K", mask_url } }))
        .toHaveProperty("request")
    }
  })

  it("a model whose mask a route may take keeps carrying it", () => {
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "image-to-image" }, { model: "seedream-5-pro-i2i", prompt: "x", inputImageUrls: ["u"], settings: { mask_url: MASK } }))
      .toMatchObject({ request: { maskUrl: MASK } })
  })
})

// A video reference (decided 2026-12-23) is never offered to the route: the
// neutral request has no field for it, at admission or at the send.
describe("a video reference", () => {
  const VIDEO = "https://cdn.example/clip.mp4"
  it("is not offered at admission, on either image job", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "nano-banana-3", prompt: "x", referenceVideoUrls: [VIDEO] })).toBeNull()
    expect(imageRouteRequestOfInput(JOB, "image-to-image", { provider: "nano-banana-3", prompt: "x", imageUrl: "https://cdn.example/s.png", referenceVideoUrls: [VIDEO] })).toBeNull()
  })

  it("is not carried at the send", () => {
    expect(imageRouteRequestOfSend({ jobId: JOB, jobType: "generate-image" }, { model: "nano-banana-3", prompt: "x", inputImageUrls: [], settings: { resolution: "1K", video_url: VIDEO } }))
      .toEqual({ uncarried: ["video_url"] })
  })

  it("without one the same request is offered", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "nano-banana-3", prompt: "x" })).toMatchObject({ model: "nano-banana-3" })
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "nano-banana-3", prompt: "x", referenceVideoUrls: [] })).toMatchObject({ model: "nano-banana-3" })
  })
})

describe("imageRouteRequestOfSend (the send)", () => {
  const job = { jobId: JOB, jobType: "image-to-image" }
  it("maps the carried upstream settings onto the request", () => {
    expect(imageRouteRequestOfSend(job, {
      model: "seedream-5-pro-i2i", prompt: "make it red", inputImageUrls: ["https://cdn.example/s.png"],
      settings: { aspect_ratio: "1:1", resolution: "2K", quality: "high", output_format: "webp", background: "auto", mask_url: "https://cdn.example/m.png" },
    })).toEqual({ request: {
      jobId: JOB, jobType: "image-to-image", model: "seedream-5-pro-i2i", prompt: "make it red", inputImageUrls: ["https://cdn.example/s.png"],
      aspectRatio: "1:1", resolution: "2K", quality: "high", outputFormat: "webp", background: "auto", maskUrl: "https://cdn.example/m.png",
    } })
    expect(imageRouteRequestOfSend(job, { model: "m", prompt: "p", inputImageUrls: [], settings: undefined }))
      .toEqual({ request: { jobId: JOB, jobType: "image-to-image", model: "m", prompt: "p", inputImageUrls: [] } })
  })

  it("names every setting the request cannot carry", () => {
    expect(imageRouteRequestOfSend(job, { model: "m", prompt: "p", inputImageUrls: [], settings: { seed: 3, negative_prompt: "x", resolution: "1K", image_prompt_order: [] } }))
      .toEqual({ uncarried: ["seed", "negative_prompt"] })
  })
})

describe("the routed job's task reference and record", () => {
  it("saves a reference under its own prefix, never read as a claim or another kind's id", () => {
    expect(imageRouteTaskRefOf(imageRouteReference("t-1"))).toBe("t-1")
    expect(imageRouteTaskRefOf(IMAGE_ROUTE_CLAIM_REF)).toBeUndefined()
    expect(imageRouteTaskRefOf("kie-task-1")).toBeUndefined()
    expect(imageRouteTaskRefOf("alt:t-1")).toBeUndefined()
    expect(IMAGE_ROUTE_PROVIDER_KIND.startsWith("kie-")).toBe(false)
  })

  it("keeps its run record beside the job's inputs", () => {
    const input = withImageRouteRun({ prompt: "x" }, { state: "done", at: 1, routeId: "r", taskRef: "t", billedUsd: 0.04 })
    expect(input.prompt).toBe("x")
    expect(imageRouteRunOf(input)).toEqual({ state: "done", at: 1, routeId: "r", taskRef: "t", billedUsd: 0.04 })
    expect(imageRouteRunOf({})).toBeUndefined()
  })

  it("keeps a run's wait for room on its record (tries and the end of the wait), and nothing else", () => {
    const waiting = withImageRouteRun({}, { state: "failed", at: 1, routeId: "r", reason: "busy", busyResends: 2, waitUntil: 5_000 })
    expect(imageRouteRunOf(waiting)).toEqual({ state: "failed", at: 1, routeId: "r", reason: "busy", busyResends: 2, waitUntil: 5_000 })
    const odd = { __imageRouteRun: { state: "failed", at: 1, routeId: "r", reason: "other", busyResends: -1, waitUntil: "soon" } }
    expect(imageRouteRunOf(odd)).toEqual({ state: "failed", at: 1, routeId: "r" })
  })

  it("reads a service's image side only when it can start and read a task", () => {
    const base = { accepts: () => null, start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" as const }) }
    expect(imageRouteServiceOf(undefined)).toBeUndefined()
    expect(imageRouteServiceOf(base)).toBeUndefined()
    expect(imageRouteServiceOf({ ...base, startImage: async () => ({ taskRef: "t" }) })).toBeUndefined()
    expect(imageRouteServiceOf({ ...base, startImage: async () => ({ taskRef: "t" }), pollImage: async () => ({ state: "running" as const }) })).toBeDefined()
  })

  it("records only a stable code from the route's explanation", () => {
    expect(imageRouteCodeOf("resolution-not-offered")).toBe("resolution-not-offered")
    expect(imageRouteCodeOf("Not Offered!")).toBeNull()
    expect(imageRouteCodeOf(7)).toBeNull()
  })
})
