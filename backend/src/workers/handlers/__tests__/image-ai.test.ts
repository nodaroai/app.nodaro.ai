import { describe, it, expect, vi, beforeEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks — vi.hoisted() for variables used inside vi.mock()
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockGenerateImage = vi.fn()
  const mockEditImage = vi.fn()
  const mockFinalizeJobWithMedia = vi.fn().mockResolvedValue({ ok: true })
  const mockAttach = vi.fn().mockResolvedValue(true)

  // Supabase chain — handles both the reconcile persistence path
  // (`from("jobs").update({...}).eq("id", ...)`) AND the studio-attach
  // r2Url lookup (`from("jobs").select("output_data").eq("id", ...).single()`).
  const mockEqUpdate = vi.fn().mockResolvedValue({ data: null, error: null })
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEqUpdate })
  const mockSingle = vi.fn().mockResolvedValue({
    data: { output_data: { imageUrl: "https://r2.example.com/images/job-1.png" } },
    error: null,
  })
  const mockEqSelect = vi.fn().mockReturnValue({ single: mockSingle })
  const mockSelect = vi.fn().mockReturnValue({ eq: mockEqSelect })
  const mockFrom = vi.fn().mockReturnValue({ update: mockUpdate, select: mockSelect })

  return {
    mockGenerateImage,
    mockEditImage,
    mockFinalizeJobWithMedia,
    mockAttach,
    mockFrom,
    mockUpdate,
    mockEqUpdate,
    mockSelect,
    mockEqSelect,
    mockSingle,
  }
})

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: mocks.mockFrom },
}))

vi.mock("@/providers/index.js", () => ({
  generateImage: mocks.mockGenerateImage,
  editImage: mocks.mockEditImage,
}))

vi.mock("@/lib/character-auto-attach.js", () => ({
  attachAssetToCharacter: mocks.mockAttach,
  resolveAssetColumn: (v: string) => {
    const normalized = v === "lighting" ? "lighting_variations" : v
    const valid = new Set(["expressions", "poses", "lighting_variations", "angles", "motions"])
    return valid.has(normalized) ? normalized : null
  },
}))

vi.mock("../../../lib/job-finalize.js", () => ({
  finalizeJobWithMedia: mocks.mockFinalizeJobWithMedia,
}))

vi.mock("../../shared.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared.js")>()
  return {
    ...actual,
    setJobProgress: vi.fn().mockResolvedValue(undefined),
    startProgressRamp: vi.fn().mockReturnValue({ stop: vi.fn() }),
  }
})

// ---------------------------------------------------------------------------
// Import module under test
// ---------------------------------------------------------------------------

import { imageAIHandlers } from "../image-ai.js"
import { resolveTopazUpscale, buildCreditModelIdentifier } from "@nodaro/shared/credits"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeJob(name: string, data: Record<string, unknown> = {}) {
  return {
    name,
    data: { jobId: "job-1", ...data },
    id: "bull-1",
    updateProgress: vi.fn(),
  }
}

function makeCtx(overrides: Record<string, unknown> = {}) {
  return {
    jobId: "job-1",
    jobUserId: "user-1",
    usageLogId: "usage-1",
    shouldWatermark: false,
    ...overrides,
  }
}

const PROVIDER_RESULT = {
  url: "https://provider.example.com/image.png",
  providerUsed: "nano-banana",
  cost: 0.02,
  displayCost: 0.025,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockGenerateImage.mockResolvedValue(PROVIDER_RESULT)
  mocks.mockEditImage.mockResolvedValue(PROVIDER_RESULT)
  mocks.mockFinalizeJobWithMedia.mockResolvedValue({ ok: true })
  mocks.mockSingle.mockResolvedValue({
    data: { output_data: { imageUrl: "https://r2.example.com/images/job-1.png" } },
    error: null,
  })
})

// ---------------------------------------------------------------------------
// generate-image
// ---------------------------------------------------------------------------

describe("generate-image handler", () => {
  const handler = imageAIHandlers["generate-image"]

  it("happy path: generates and finalizes (upload+markCompleted+commitCredits inside finalize)", async () => {
    const job = makeJob("generate-image", { prompt: "a cat" })
    const ctx = makeCtx()

    await handler(job as never, ctx)

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "a cat", "gpt-image-2", undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith({
      jobId: "job-1",
      jobType: "generate-image",
      result: PROVIDER_RESULT,
    })
  })

  it("uses the general default model (gpt-image-2) when none specified", async () => {
    const job = makeJob("generate-image", { prompt: "a dog" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "a dog", "gpt-image-2", undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("uses custom provider when specified", async () => {
    const job = makeJob("generate-image", { prompt: "a bird", provider: "flux" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "a bird", "flux", undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("passes referenceImageUrls to provider", async () => {
    const refs = ["https://ref1.png", "https://ref2.png"]
    const job = makeJob("generate-image", { prompt: "style transfer", referenceImageUrls: refs })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "style transfer", "gpt-image-2", refs, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("converts aspectRatio to extraParams", async () => {
    const job = makeJob("generate-image", { prompt: "wide shot", aspectRatio: "16:9" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "wide shot", "gpt-image-2", undefined, { aspect_ratio: "16:9" },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("a set's count reaches the provider; one image, or an inpaint, asks for none", async () => {
    await handler(makeJob("generate-image", { prompt: "a day", provider: "kling-image-4", resolution: "2K", imageSetCount: 4 }) as never, makeCtx())
    expect(mocks.mockGenerateImage).toHaveBeenLastCalledWith(
      "a day", "kling-image-4", undefined, { resolution: "2K", image_set_count: 4 },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    await handler(makeJob("generate-image", { prompt: "a day", provider: "kling-image-4", imageSetCount: 1 }) as never, makeCtx())
    expect(mocks.mockGenerateImage.mock.calls.at(-1)![3]).toBeUndefined()
  })

  it("an edit of a base on Kling Image 4.0 tells the provider how the prompt numbers the images", async () => {
    await handler(makeJob("generate-image", { prompt: "Image 1", provider: "kling-image-4", baseImageUrl: "https://r/base.png", referenceImageUrls: ["https://r/1.png", "https://r/2.png"] }) as never, makeCtx())
    const [, , refs, extra] = mocks.mockGenerateImage.mock.calls.at(-1)!
    expect(refs).toEqual(["https://r/base.png", "https://r/1.png", "https://r/2.png"])
    expect(extra).toMatchObject({ image_prompt_order: ["https://r/1.png", "https://r/2.png"] })
    // Any other model is sent nothing new.
    await handler(makeJob("generate-image", { prompt: "x", provider: "seedream-5-5", baseImageUrl: "https://r/base.png", referenceImageUrls: ["https://r/1.png"] }) as never, makeCtx())
    expect(mocks.mockGenerateImage.mock.calls.at(-1)![3] ?? {}).not.toHaveProperty("image_prompt_order")
  })

  it("a job's named subjects reach the provider as they were planned", async () => {
    const imageSubjects = [{ name: "Kira", imageUrls: ["https://r/1.png", "https://r/2.png"] }]
    await handler(makeJob("generate-image", { prompt: "x", provider: "kling-image-4", referenceImageUrls: ["https://r/1.png", "https://r/2.png"], imageSubjects }) as never, makeCtx())
    expect(mocks.mockGenerateImage.mock.calls.at(-1)![3]).toEqual({ image_subjects: imageSubjects })
  })

  it("returns early when finalize reports ok=false (cancelled / already terminal)", async () => {
    mocks.mockFinalizeJobWithMedia.mockResolvedValueOnce({ ok: false })
    const job = makeJob("generate-image", { prompt: "cancelled" })
    await handler(job as never, makeCtx())

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
    // Nothing else to assert at the handler level — finalize owns the
    // post-completion side-effects; ok=false means the handler returns early.
  })

  it("forwards result with extraUrls (multi-variant providers) to finalize", async () => {
    const variants = [
      "https://provider.example.com/img-a.jpg",
      "https://provider.example.com/img-b.jpg",
      "https://provider.example.com/img-c.jpg",
      "https://provider.example.com/img-d.jpg",
      "https://provider.example.com/img-e.jpg",
      "https://provider.example.com/img-f.jpg",
    ]
    const multiResult = {
      url: variants[0],
      extraUrls: variants.slice(1),
      providerUsed: "grok",
      cost: 0.04,
      displayCost: 0.05,
    }
    mocks.mockGenerateImage.mockResolvedValueOnce(multiResult)
    const job = makeJob("generate-image", { prompt: "grok grid", provider: "grok" })
    await handler(job as never, makeCtx())

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith({
      jobId: "job-1",
      jobType: "generate-image",
      result: multiResult,
    })
  })

  // Reconciliation wiring (Task 1.11): the handler builds a
  // `makeOnTaskCreated` callback and passes it to `generateImage`. When the
  // provider fires it with a fresh taskId, the persistence layer issues a
  // supabase update setting provider_kind + provider_task_id +
  // provider_call_started_at on the job row. We assert by intercepting the
  // mock generateImage call: pull the reconcileOpts arg, invoke its callback,
  // then check the supabase update mock.
  it("persists provider_kind + provider_task_id on the job row via makeOnTaskCreated", async () => {
    mocks.mockGenerateImage.mockImplementationOnce(
      async (
        _prompt: string,
        _model: string,
        _refs: unknown,
        _extra: unknown,
        reconcileOpts?: { onTaskCreated?: (taskId: string) => Promise<void> },
      ) => {
        if (reconcileOpts?.onTaskCreated) {
          await reconcileOpts.onTaskCreated("t-test")
        }
        return PROVIDER_RESULT
      },
    )
    const job = makeJob("generate-image", { prompt: "reconcile-me" })

    await handler(job as never, makeCtx())

    expect(mocks.mockFrom).toHaveBeenCalledWith("jobs")
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_kind: "kie-standard",
        provider_task_id: "t-test",
        provider_call_started_at: expect.any(String),
      }),
    )
    expect(mocks.mockEqUpdate).toHaveBeenCalledWith("id", "job-1")
  })
})

// ---------------------------------------------------------------------------
// edit-image
// ---------------------------------------------------------------------------

describe("edit-image handler", () => {
  const handler = imageAIHandlers["edit-image"]

  it("happy path: edits and finalizes", async () => {
    const job = makeJob("edit-image", { imageUrl: "https://input.png", prompt: "upscale" })
    const ctx = makeCtx()

    await handler(job as never, ctx)

    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      "https://input.png", "recraft-upscale", "upscale", undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith({
      jobId: "job-1",
      jobType: "edit-image",
      result: PROVIDER_RESULT,
    })
  })

  it("uses default provider 'recraft-upscale' when none specified", async () => {
    // No prompt either: an undefined prompt is passed through as undefined.
    const job = makeJob("edit-image", { imageUrl: "https://input.png" })
    await handler(job as never, makeCtx())

    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      "https://input.png", "recraft-upscale", undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("uses custom provider when specified", async () => {
    const job = makeJob("edit-image", { imageUrl: "https://input.png", provider: "recraft-remove-bg" })
    await handler(job as never, makeCtx())

    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      "https://input.png", "recraft-remove-bg", undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  // -------------------------------------------------------------------------
  // The task-chained Grok ops (grok-2-edit / grok-2-segment) take a prior Grok
  // task_id instead of imageUrl. The KIE provider's editImage signature is
  // unchanged — the worker passes the taskId through the imageUrl arg, and
  // `imageParam: "task_id"` on the KIE model config (kie/models.ts) routes it
  // to the correct request key.
  // -------------------------------------------------------------------------

  it("a task-chained provider: passes taskId through the imageUrl arg of editImage", async () => {
    const job = makeJob("edit-image", {
      provider: "grok-2-segment",
      taskId: "grok-prior-task-abc",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      "grok-prior-task-abc", // taskId routed through imageUrl arg
      "grok-2-segment",
      undefined,
      undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("a task-chained provider: throws when taskId is missing (no fallback to imageUrl)", async () => {
    const job = makeJob("edit-image", {
      provider: "grok-2-segment",
      imageUrl: "https://input.png", // not the input for a task-chained op
    })

    await expect(handler(job as never, makeCtx())).rejects.toThrow(
      /grok-2-segment requires taskId/,
    )
    expect(mocks.mockEditImage).not.toHaveBeenCalled()
  })

  it("URL providers ignore a taskId field in job data", async () => {
    const job = makeJob("edit-image", {
      provider: "recraft-upscale",
      imageUrl: "https://input.png",
      taskId: "ignored-task-id",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      "https://input.png", // imageUrl wins for URL providers
      "recraft-upscale",
      undefined,
      undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("a URL provider: throws when imageUrl is missing", async () => {
    const job = makeJob("edit-image", { provider: "recraft-upscale" })

    await expect(handler(job as never, makeCtx())).rejects.toThrow(
      /edit-image requires imageUrl/,
    )
    expect(mocks.mockEditImage).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// image-to-image
// ---------------------------------------------------------------------------

describe("image-to-image handler", () => {
  const handler = imageAIHandlers["image-to-image"]

  it("happy path: combines imageUrl with referenceImageUrls and generates+finalizes", async () => {
    const refs = ["https://ref1.png"]
    const job = makeJob("image-to-image", {
      imageUrl: "https://main.png",
      referenceImageUrls: refs,
      prompt: "transform",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "transform", "gpt-image-2-6-flare-i2i", ["https://main.png", "https://ref1.png"], undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith({
      jobId: "job-1",
      jobType: "image-to-image",
      result: PROVIDER_RESULT,
    })
  })

  it("Kling Image 4.0: the source is sent first, and the provider is told the prompt numbers the references", async () => {
    await handler(makeJob("image-to-image", { imageUrl: "https://main.png", referenceImageUrls: ["https://ref1.png"], prompt: "Image 1 on top", provider: "kling-image-4-i2i" }) as never, makeCtx())
    const [, , images, extra] = mocks.mockGenerateImage.mock.calls.at(-1)!
    expect(images).toEqual(["https://main.png", "https://ref1.png"])
    expect(extra).toEqual({ image_prompt_order: ["https://ref1.png"] })
  })

  it("uses the edit default model (gpt-image-2-6-flare-i2i) when none specified", async () => {
    const job = makeJob("image-to-image", { imageUrl: "https://main.png", prompt: "edit" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "edit", "gpt-image-2-6-flare-i2i", ["https://main.png"], undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("uses custom provider when specified", async () => {
    const job = makeJob("image-to-image", { imageUrl: "https://main.png", prompt: "edit", provider: "flux-i2i" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "edit", "flux-i2i", ["https://main.png"], undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("works without referenceImageUrls", async () => {
    const job = makeJob("image-to-image", { imageUrl: "https://main.png", prompt: "solo" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateImage).toHaveBeenCalledWith(
      "solo", "gpt-image-2-6-flare-i2i", ["https://main.png"], undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("returns early when finalize reports ok=false", async () => {
    mocks.mockFinalizeJobWithMedia.mockResolvedValueOnce({ ok: false })
    const job = makeJob("image-to-image", { imageUrl: "https://main.png", prompt: "cancelled" })
    await handler(job as never, makeCtx())

    expect(mocks.mockAttach).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // Character Studio auto-attach (studio path)
  //
  // When the route's image-to-image handler is called with
  // attachToCharacterId + attachToColumn + attachName, the worker forwards
  // the result to attachAssetToCharacter. Task 9 added description +
  // realLifeRefs to the worker payload; Task 12 closes the loop here in the
  // worker by passing those richer fields into the attach helper's `item`.
  //
  // P3.2 refactor: r2 URL is now read from output_data.imageUrl on the
  // jobs row (finalize wrote it there) rather than from a local r2Urls
  // variable.
  // -------------------------------------------------------------------------

  it("studio path passes description + realLifeRefs to attachAssetToCharacter", async () => {
    const job = makeJob("image-to-image", {
      imageUrl: "https://x/portrait.png",
      prompt: "warmer lighting",
      provider: "nano-banana-pro",
      attachToCharacterId: "00000000-0000-0000-0000-000000000abc",
      attachToColumn: "expressions",
      attachName: "warm",
      description: "warm closed-mouth smile, soft golden hour light",
      realLifeRefs: ["https://x/ref1.jpg"],
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockAttach).toHaveBeenCalledWith(
      expect.objectContaining({
        characterId: "00000000-0000-0000-0000-000000000abc",
        column: "expressions",
        item: expect.objectContaining({
          name: "warm",
          url: "https://r2.example.com/images/job-1.png",
          description: "warm closed-mouth smile, soft golden hour light",
          realLifeRefs: ["https://x/ref1.jpg"],
        }),
      }),
    )
  })

  it("studio path with undefined description / realLifeRefs leaves them undefined on the item", async () => {
    const job = makeJob("image-to-image", {
      imageUrl: "https://x/portrait.png",
      prompt: "stylize",
      provider: "nano-banana-pro",
      attachToCharacterId: "00000000-0000-0000-0000-000000000abc",
      attachToColumn: "expressions",
      attachName: "warm",
      // description + realLifeRefs intentionally omitted (route may not
      // forward them on the non-studio path, or LLM draft may have failed)
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockAttach).toHaveBeenCalledTimes(1)
    const call = mocks.mockAttach.mock.calls[0]?.[0] as {
      item: { description?: unknown; realLifeRefs?: unknown }
    }
    expect(call.item.description).toBeUndefined()
    expect(call.item.realLifeRefs).toBeUndefined()
  })

  it("non-studio path does NOT call attachAssetToCharacter", async () => {
    const job = makeJob("image-to-image", {
      imageUrl: "https://x/whatever.png",
      prompt: "stylize",
      provider: "nano-banana",
      // no attachToCharacterId / attachToColumn / attachName
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockAttach).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// A video reference (Nano Banana 3, decided 2026-12-23): sent as the
// provider's `video_url` only by a model whose catalog entry takes one, and
// never beside the model's own mask. The routes and the workflow run refuse
// those cases before anything is held; the worker is the last line.
// ---------------------------------------------------------------------------

describe("a video reference reaches the provider as video_url", () => {
  const CLIP = "https://cdn.example.com/clip.mp4"

  it("generate-image on Nano Banana 3 sends the one video", async () => {
    await imageAIHandlers["generate-image"](makeJob("generate-image", { prompt: "a dancer", provider: "nano-banana-3", referenceVideoUrls: [CLIP] }) as never, makeCtx())
    const [, model, , extra] = mocks.mockGenerateImage.mock.calls.at(-1)!
    expect(model).toBe("nano-banana-3")
    expect(extra).toMatchObject({ video_url: CLIP })
  })

  it("image-to-image on Nano Banana 3 sends the one video beside the source", async () => {
    await imageAIHandlers["image-to-image"](makeJob("image-to-image", { imageUrl: "https://main.png", prompt: "the pose", provider: "nano-banana-3", referenceVideoUrls: [CLIP] }) as never, makeCtx())
    const [, , images, extra] = mocks.mockGenerateImage.mock.calls.at(-1)!
    expect(images).toEqual(["https://main.png"])
    expect(extra).toMatchObject({ video_url: CLIP })
  })

  it("no video sends no video_url", async () => {
    await imageAIHandlers["generate-image"](makeJob("generate-image", { prompt: "a dancer", provider: "nano-banana-3" }) as never, makeCtx())
    const extra = mocks.mockGenerateImage.mock.calls.at(-1)![3] as Record<string, unknown> | undefined
    expect(extra?.video_url).toBeUndefined()
  })

  it("a model that takes no video, or a mask beside it, fails before anything is sent", async () => {
    await expect(imageAIHandlers["generate-image"](makeJob("generate-image", { prompt: "a", provider: "nano-banana-2", referenceVideoUrls: [CLIP] }) as never, makeCtx())).rejects.toThrow(/nothing was sent/)
    await expect(imageAIHandlers["image-to-image"](makeJob("image-to-image", { imageUrl: "https://main.png", maskUrl: "https://mask.png", prompt: "a", provider: "nano-banana-3", referenceVideoUrls: [CLIP] }) as never, makeCtx())).rejects.toThrow(/beside its mask; nothing was sent/)
    expect(mocks.mockGenerateImage).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// topaz-image-upscale — the sent factor matches the billed tier
// ---------------------------------------------------------------------------

describe("topaz-image-upscale — the sent factor matches the billed tier", () => {
  const handler = imageAIHandlers["edit-image"]

  it("sends upscale_factor 4 for a 4K-targeted job (legacy field, no explicit factor)", async () => {
    const job = makeJob("edit-image", {
      imageUrl: "https://img.png",
      provider: "topaz-image-upscale",
      targetResolution: "4K",
    })
    await handler(job as never, makeCtx())
    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      "https://img.png",
      "topaz-image-upscale",
      undefined,
      expect.objectContaining({ upscale_factor: "4" }),
      expect.anything(),
    )
  })

  it("sends upscale_factor 4 for an 8K-targeted job (the provider's ceiling)", async () => {
    const job = makeJob("edit-image", {
      imageUrl: "https://img.png",
      provider: "topaz-image-upscale",
      targetResolution: "8K",
    })
    await handler(job as never, makeCtx())
    // No `prompt` in job.data ⇒ effectivePrompt really is `undefined` at
    // position 3 — expect.anything() never matches undefined, so it must be
    // asserted literally (this bites tests below too).
    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), undefined,
      expect.objectContaining({ upscale_factor: "4" }),
      expect.anything(),
    )
  })

  it("an explicit factor wins over the legacy field", async () => {
    const job = makeJob("edit-image", {
      imageUrl: "https://img.png",
      provider: "topaz-image-upscale",
      upscaleFactor: "2",
      targetResolution: "8K",
    })
    await handler(job as never, makeCtx())
    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), undefined,
      expect.objectContaining({ upscale_factor: "2" }),
      expect.anything(),
    )
  })

  // The gvp identity-plate gate (lib/private-plugins/plate-gate.ts) asserts the
  // result is EXACTLY 2x the source. It calls this lane with neither field set,
  // so the default must stay "2" forever.
  it("defaults to 2x when neither field is set (the plate gate depends on it)", async () => {
    const job = makeJob("edit-image", { imageUrl: "https://img.png", provider: "topaz-image-upscale" })
    await handler(job as never, makeCtx())
    expect(mocks.mockEditImage).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), undefined,
      expect.objectContaining({ upscale_factor: "2" }),
      expect.anything(),
    )
  })

  it("leaves non-topaz providers alone (no upscale_factor injected)", async () => {
    const job = makeJob("edit-image", { imageUrl: "https://img.png", provider: "recraft-upscale" })
    await handler(job as never, makeCtx())
    const extra = mocks.mockEditImage.mock.calls.at(-1)?.[3] as Record<string, unknown> | undefined
    expect(extra?.upscale_factor).toBeUndefined()
  })

  // -------------------------------------------------------------------------
  // Money pin: the render lever and the billed tier must be derived from the
  // SAME resolved factor, or a user can pay for a tier we did not render
  // (app-reports triage 2026-09-01 §4.3). For each payload this asserts:
  //   1. the worker sends EXACTLY what resolveTopazUpscale resolved
  //      (the correctness this task fixes), and
  //   2. buildCreditModelIdentifier, fed that SAME resolved `creditTier` in
  //      the exact positional slot the reservation site uses today
  //      (`backend/src/routes/edit-image.ts:95` —
  //      `buildCreditModelIdentifier(baseProvider, undefined, undefined,
  //      undefined, targetResolution)`), produces the identifier that
  //      matches the rendered factor's tier.
  // Today that reservation site still passes the RAW `targetResolution`
  // rather than `resolved.creditTier` in that slot (Task 3 wires it through
  // this same resolver) — this pin locks the invariant the two call sites
  // must share once they do, using only `@nodaro/shared` exports so it can't
  // silently drift from either side's implementation.
  // -------------------------------------------------------------------------
  describe("money pin: render factor and billed tier never drift apart", () => {
    const payloads: Array<{ upscaleFactor?: string; targetResolution?: string }> = [
      { targetResolution: "4K" },
      { upscaleFactor: "4" },
      { upscaleFactor: "2", targetResolution: "8K" },
      {},
    ]

    for (const payload of payloads) {
      it(`payload ${JSON.stringify(payload)}`, async () => {
        const resolved = resolveTopazUpscale(payload)

        const job = makeJob("edit-image", {
          imageUrl: "https://img.png",
          provider: "topaz-image-upscale",
          ...payload,
        })
        await handler(job as never, makeCtx())
        const extra = mocks.mockEditImage.mock.calls.at(-1)?.[3] as Record<string, unknown>
        expect(extra.upscale_factor).toBe(resolved.upscaleFactor)

        const identifier = buildCreditModelIdentifier(
          "topaz-image-upscale", undefined, undefined, undefined, resolved.creditTier,
        )
        expect(identifier).toBe(resolved.upscaleFactor === "4" ? "topaz-image-upscale:4K" : "topaz-image-upscale")
      })
    }
  })
})

// ---------------------------------------------------------------------------
// Relay provenance (spec §8.2 lane 1, migration 383)
//
// The image lane needs no handler edit: all three sites pass the ProviderResult
// VERBATIM, so the two fields the NodaroCloud image provider sets ride into
// finalize on their own. This pins that property — the day someone flattens one
// of these call sites into a literal, the relay pair silently stops arriving
// and every relayed image bills at zero on a self-host.
// ---------------------------------------------------------------------------

describe("relay provenance rides the verbatim image finalize input", () => {
  it("generate-image: the provider result reaches finalize with its relay pair", async () => {
    mocks.mockGenerateImage.mockResolvedValueOnce({
      ...PROVIDER_RESULT, relayJobId: "cloud-9", relayCredits: 24,
    })

    await imageAIHandlers["generate-image"]!(makeJob("generate-image", { prompt: "a cat" }) as never, makeCtx())

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "generate-image",
        result: expect.objectContaining({ relayJobId: "cloud-9", relayCredits: 24 }),
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// A model that follows its picture's size (Ideogram 4.6 Dev's edit on "auto",
// or with no ratio) is sent a file of our own storage: a lane that prices
// without the copy stores an outside picture here, before the provider call.
// The job names the TEXT-TO-IMAGE id; the picture moves the request onto the
// edit, and that is the model the copy is decided for (decided 2026-12-27).
// ---------------------------------------------------------------------------
const copyMocks = vi.hoisted(() => ({ copyOutsideInput: vi.fn() }))
vi.mock("@/lib/outside-input-copy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/outside-input-copy.js")>()),
  copyOutsideInput: copyMocks.copyOutsideInput,
}))

describe("a picture a run follows the size of is copied to our storage first", () => {
  const OUTSIDE = "https://pictures.example.org/p.png"
  const COPY = "https://cdn.example.com/tmp/provider-input/job-1/outside-input-1.png"
  beforeEach(() => {
    vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
    copyMocks.copyOutsideInput.mockResolvedValue({ url: COPY, bytes: 10, copied: true, inspected: { width: 1024, height: 768 } })
  })

  it("generate-image naming ideogram-4-6-dev (a Reference Board, a Scene): the first picture goes as the copy, the rest as they came", async () => {
    await imageAIHandlers["generate-image"](makeJob("generate-image", { prompt: "x", provider: "ideogram-4-6-dev", aspectRatio: "auto", referenceImageUrls: [OUTSIDE, "https://pictures.example.org/second.png"] }) as never, makeCtx())
    expect(mocks.mockGenerateImage.mock.calls.at(-1)?.[2]).toEqual([COPY, "https://pictures.example.org/second.png"])
    expect(copyMocks.copyOutsideInput).toHaveBeenCalledWith(OUTSIDE, expect.objectContaining({ userId: "user-1", jobId: "job-1" }))
  })

  it("a named ratio copies nothing", async () => {
    await imageAIHandlers["generate-image"](makeJob("generate-image", { prompt: "x", provider: "ideogram-4-6-dev", aspectRatio: "16:9", referenceImageUrls: [OUTSIDE] }) as never, makeCtx())
    expect(mocks.mockGenerateImage.mock.calls.at(-1)?.[2]).toEqual([OUTSIDE])
    expect(copyMocks.copyOutsideInput).not.toHaveBeenCalled()
  })

  it("image-to-image with no ratio on the edit id: the source goes as the copy", async () => {
    await imageAIHandlers["image-to-image"](makeJob("image-to-image", { prompt: "x", provider: "ideogram-4-6-dev-i2i", imageUrl: OUTSIDE }) as never, makeCtx())
    expect((mocks.mockGenerateImage.mock.calls.at(-1)?.[2] as string[])[0]).toBe(COPY)
  })
})
