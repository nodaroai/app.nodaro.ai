import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return {
    supabase: {
      from: mockFrom,
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-123" } },
          error: null,
        }),
      },
    },
  }
})

vi.mock("@/lib/queue.js", () => ({
  videoQueue: {
    add: vi.fn().mockResolvedValue({ id: "queue-job-1" }),
  },
  redis: {},
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({
    usageLogId: "usage-1",
    creditsReserved: 1,
    watermark: false,
  }),
}))


vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/llm-client.js", () => ({
  llmComplete: vi.fn().mockResolvedValue({
    text: "warm closed-mouth smile, eyes softened",
    model: "claude-sonnet-4.6",
  }),
}))

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})

// No network: a request whose "auto" is resolved from the photo (GPT Image 2.6,
// the edit default) reads the photo's size, and here no photo can be read, so
// "auto" keeps its fallback. The measured ratio itself is covered, with a real
// image, in image-auto-aspect-source.test.ts.
vi.mock("@/lib/fetch-own-media.js", () => ({
  fetchOwnMedia: vi.fn(async () => new Response("gone", { status: 404 })),
  isOwnMediaUrl: () => false,
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { imageToImageRoutes, resolveImageToImageCreditIdentifier, imageToImageBody } from "../image-to-image.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"
import { llmComplete } from "../../lib/llm-client.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { IMAGE_ASPECT_RATIO_VALUES, MODIFY_IMAGE_PROVIDERS } from "@nodaro/shared/models"
import { resolveNormalizedImageGen } from "@nodaro/shared/credits"
import { defaultImageModel } from "@nodaro/shared/model-catalog"
import { UNSET_RATIO_IS_AUTO_EDIT_MODELS } from "../../lib/image-auto-aspect.js"
import { fetchOwnMedia } from "../../lib/fetch-own-media.js"
import sharp from "sharp"

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

const VALID_UUID = "00000000-0000-4000-8000-000000000001"

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  // Re-prime llmComplete — clearAllMocks wipes the implementation set in vi.mock.
  vi.mocked(llmComplete).mockResolvedValue({
    text: "warm closed-mouth smile, eyes softened",
    model: "claude-sonnet-4.6",
  } as never)

  app = Fastify({ logger: false })

  // Bypass auth — set userId from request body for protected routes
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (body?.userId && typeof body.userId === "string") {
      req.userId = body.userId
      req.userRole = undefined
    }
  })

  await app.register(async (instance) => {
    await imageToImageRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockJobInsert(jobId = "job-1", error: { message: string } | null = null) {
  const mockSingle = vi.fn().mockResolvedValue({
    data: error ? null : { id: jobId },
    error,
  })
  const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
  const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
  const mockFrom = vi.mocked(supabase.from)
  mockFrom.mockReturnValue({ insert: mockInsert } as never)
  return { mockFrom, mockInsert, mockSelect, mockSingle }
}

/**
 * Studio-path helper: route supabase.from() by table name.
 *   - "characters" → fetch chain returning the supplied row (or error)
 *   - "jobs"       → insert chain returning the supplied result
 */
function setupSupabaseMockStudio(opts: {
  charRow?: { source_image_url: string | null; canonical_description: string | null } | null
  charError?: { message: string } | null
  jobInsertResult?: { data: { id: string } | null; error: { message: string } | null }
}) {
  const charSingle = vi.fn().mockResolvedValue({
    data: opts.charRow ?? null,
    error: opts.charError ?? null,
  })
  // characters select chain:
  //   .select("...").eq("id", ...).eq("user_id", ...).is("deleted_at", null).single()
  // The `.is("deleted_at", null)` step rejects soft-deleted rows so a soft-deleted
  // character can't trip a portrait_required false-positive or attach assets.
  const charIs = vi.fn().mockReturnValue({ single: charSingle })
  const charEq2 = vi.fn().mockReturnValue({ is: charIs })
  const charEq1 = vi.fn().mockReturnValue({ eq: charEq2 })
  const charSelect = vi.fn().mockReturnValue({ eq: charEq1 })

  const jobInsertResult = opts.jobInsertResult ?? { data: { id: "job-1" }, error: null }
  const jobSingle = vi.fn().mockResolvedValue(jobInsertResult)
  const jobSelect = vi.fn().mockReturnValue({ single: jobSingle })
  const jobInsert = vi.fn().mockReturnValue({ select: jobSelect })

  vi.mocked(supabase.from).mockImplementation((table: string) => {
    if (table === "characters") return { select: charSelect } as never
    if (table === "jobs") return { insert: jobInsert } as never
    return {} as never
  })

  return { charSelect, charEq1, charEq2, charIs, charSingle, jobInsert, jobSelect, jobSingle }
}

const STUDIO_CHARACTER_ID = "00000000-0000-4000-8000-000000000099"

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /v1/image-to-image", () => {
  it("returns 400 when imageUrl is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: {
        prompt: "make it look vintage",
        userId: VALID_UUID,
      },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("returns 400 when prompt is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: {
        imageUrl: "https://example.com/image.png",
        userId: VALID_UUID,
      },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("returns 401 when userId is not provided", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: {
        imageUrl: "https://example.com/image.png",
        prompt: "make it look vintage",
      },
    })

    expect(res.statusCode).toBe(401)
    const body = res.json()
    expect(body.error.code).toBe("unauthorized")
  })

  it("creates a job and enqueues it on valid request (default provider)", async () => {
    const { mockFrom, mockInsert } = mockJobInsert("job-1")

    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: {
        imageUrl: "https://example.com/image.png",
        prompt: "make it look vintage",
        userId: VALID_UUID,
      },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobId).toBe("job-1")

    // Verify supabase was called to insert the job
    expect(mockFrom).toHaveBeenCalledWith("jobs")
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: VALID_UUID,
        status: "pending",
        input_data: expect.objectContaining({
          imageUrl: "https://example.com/image.png",
          prompt: "make it look vintage",
          type: "image-to-image",
        }),
      })
    )

    // Verify job was enqueued (provider is undefined when not explicitly set — worker defaults to nano-banana)
    expect(videoQueue.add).toHaveBeenCalledWith(
      "image-to-image",
      expect.objectContaining({
        jobId: "job-1",
        imageUrl: "https://example.com/image.png",
        prompt: "make it look vintage",
      })
    )
  })

  // The route declares no `origin`: the job funnel stamps it (lib/client-origin-scope.ts).
  it("stores the client app's origin on the job, stamped by the job funnel", async () => {
    const { mockInsert } = mockJobInsert("job-1")
    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: { imageUrl: "https://example.com/image.png", prompt: "make it look vintage", origin: "create-image", userId: VALID_UUID },
    })
    expect(res.statusCode).toBe(200)
    const row = mockInsert.mock.calls[0][0] as { input_data: Record<string, unknown> }
    expect(row.input_data.origin).toBe("create-image")
  })

  it("refuses an origin that is not a slug with a 400, and creates nothing", async () => {
    const { mockInsert } = mockJobInsert("job-1")
    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: { imageUrl: "https://example.com/image.png", prompt: "make it look vintage", origin: "Create Image", userId: VALID_UUID },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(mockInsert).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("passes referenceImageUrls through to input_data and queue", async () => {
    mockJobInsert("job-2")

    const refUrls = ["https://example.com/ref1.png", "https://example.com/ref2.png"]

    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: {
        imageUrl: "https://example.com/image.png",
        prompt: "apply character style",
        userId: VALID_UUID,
        referenceImageUrls: refUrls,
      },
    })

    expect(res.statusCode).toBe(200)

    // Verify referenceImageUrls in queue payload
    expect(videoQueue.add).toHaveBeenCalledWith(
      "image-to-image",
      expect.objectContaining({
        jobId: "job-2",
        referenceImageUrls: refUrls,
      })
    )
  })

  describe("how many input images a request may carry", () => {
    const post = (provider: string, extras: number) =>
      app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "edit it",
          userId: VALID_UUID,
          provider,
          referenceImageUrls: Array.from({ length: extras }, (_, i) => `https://example.com/ref${i}.png`),
        },
      })

    it("GPT Image 2.6 Flare and Sunburst take 16: the image and 15 more", async () => {
      for (const provider of ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i"]) {
        mockJobInsert("job-16")
        expect((await post(provider, 15)).statusCode, provider).toBe(200)
      }
    })

    it("past 16 is refused", async () => {
      expect((await post("gpt-image-2-6-flare-i2i", 16)).statusCode).toBe(400)
    })

    it("no model named takes the default's limit: 16 on GPT Image 2.6", async () => {
      const postDefault = (extras: number) =>
        app.inject({
          method: "POST",
          url: "/v1/image-to-image",
          payload: {
            imageUrl: "https://example.com/image.png",
            prompt: "edit it",
            userId: VALID_UUID,
            referenceImageUrls: Array.from({ length: extras }, (_, i) => `https://example.com/ref${i}.png`),
          },
        })
      mockJobInsert("job-default")
      expect((await postDefault(15)).statusCode).toBe(200)
      expect((await postDefault(16)).statusCode).toBe(400)
    })

    it("Seedream 5.5 takes 10: the image and 9 more", async () => {
      mockJobInsert("job-10")
      expect((await post("seedream-5-5-i2i", 9)).statusCode).toBe(200)
      expect((await post("seedream-5-5-i2i", 10)).statusCode).toBe(400)
    })

    it("FLUX 3 Klein takes 10: the image and 9 more", async () => {
      mockJobInsert("job-flux-3-klein")
      expect((await post("flux-3-klein-i2i", 9)).statusCode).toBe(200)
      const res = await post("flux-3-klein-i2i", 10)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    })

    it("Seedream 5.5 refuses a prompt shorter than 5 characters, before any job row", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: { imageUrl: "https://example.com/image.png", prompt: "red", userId: VALID_UUID, provider: "seedream-5-5-i2i" },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain("at least 5 characters")
    })

    it("every other model stays at 14", async () => {
      mockJobInsert("job-14")
      expect((await post("gpt-image-2-5-flare-i2i", 13)).statusCode).toBe(200)
      const res = await post("gpt-image-2-5-flare-i2i", 14)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
      // A model held to the default limit keeps its message.
      expect(res.json().error.message).toContain("This model takes at most 14 input images, imageUrl included")
    })

    // Every model with a request image limit of its own says how many to
    // remove, the source counted (decided 2026-11-14).
    it.each([
      ["seedream-5-5-i2i", "Seedream 5.5"],
      ["flux-3-klein-i2i", "FLUX 3 Klein"],
    ] as const)("%s refuses the image and 10 more, saying to remove 1", async (provider, label) => {
      const res = await post(provider, 10)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain(
        `${label} takes at most 10 input images, the source or base image included, and this run would send 11: remove 1.`,
      )
    })

    it("past the body's 15 references, a 16-image model says how many to remove instead of the bare array bound", async () => {
      const res = await post("minimax-h3-image-i2i", 17)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toBe(
        "MiniMax H3 Image takes at most 16 input images, the source or base image included, and this run would send 18: remove 2.",
      )
    })

    it("past the body's 15 references, a model held to the default keeps the array bound's message", async () => {
      const res = await post("gpt-image-2-5-flare-i2i", 16)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).not.toContain("remove")
    })
  })

  // Nano Banana 3's own mask (decided 2026-12-19): sent as the model's
  // mask, at "auto", with no background, and at most 13 images, the source
  // counted; priced as the same edit without a mask.
  describe("Nano Banana 3 with a mask", () => {
    const MASK = "https://example.com/mask.png"
    const post = (extras: number, more: Record<string, unknown> = {}) =>
      app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "give her a red hat",
          userId: VALID_UUID,
          provider: "nano-banana-3",
          referenceImageUrls: Array.from({ length: extras }, (_, i) => `https://example.com/ref${i}.png`),
          ...more,
        },
      })

    it("takes the image and 12 more with a mask, refusing a 14th before any job row, saying how many to remove", async () => {
      mockJobInsert("job-13")
      expect((await post(12, { maskUrl: MASK })).statusCode).toBe(200)
      vi.clearAllMocks()
      const { mockInsert } = mockJobInsert("job-14")
      const res = await post(13, { maskUrl: MASK })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
      expect(res.json().error.message).toContain(
        "Nano Banana 3 takes at most 13 input images with a mask, the source image included, and this run would send 14: remove 1.",
      )
      expect(mockInsert).not.toHaveBeenCalled()
      expect(reserveCreditsForJob).not.toHaveBeenCalled()
    })

    it("still takes 14 without a mask", async () => {
      mockJobInsert("job-14")
      expect((await post(13)).statusCode).toBe(200)
    })

    it("runs at auto with no background, sends the mask, and says what it did not send", async () => {
      vi.clearAllMocks()
      const { mockInsert } = mockJobInsert()
      const res = await post(0, { maskUrl: MASK, aspectRatio: "16:9", background: "transparent", resolution: "2K", outputFormat: "png" })
      expect(res.statusCode).toBe(200)
      const adjustments = (res.json() as { adjustments?: { field: string; from: string; to?: string }[] }).adjustments ?? []
      expect(adjustments).toContainEqual(expect.objectContaining({ field: "aspectRatio", from: "16:9", to: "auto" }))
      const background = adjustments.find((a) => a.field === "background")
      expect(background?.from).toBe("transparent")
      expect(background).not.toHaveProperty("to")
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued).toMatchObject({ provider: "nano-banana-3", aspectRatio: "auto", resolution: "2K", maskUrl: MASK })
      expect(queued.background).toBeUndefined()
      const row = mockInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
      expect(row.input_data).toMatchObject({ aspectRatio: "auto", maskUrl: MASK })
      expect(row.input_data.background).toBeUndefined()
    })

    it("is priced as the same edit without a mask, at the size asked", async () => {
      for (const resolution of ["1K", "2K", "4K", "8K"]) {
        const base = { imageUrl: "https://example.com/image.png", prompt: "give her a red hat", userId: VALID_UUID, provider: "nano-banana-3", resolution }
        const masked = resolveImageToImageCreditIdentifier({ body: { ...base, maskUrl: MASK } } as FastifyRequest)
        const plain = resolveImageToImageCreditIdentifier({ body: base } as FastifyRequest)
        expect(masked, resolution).toBe(plain)
        vi.clearAllMocks()
        mockJobInsert()
        expect((await post(0, { maskUrl: MASK, resolution })).statusCode).toBe(200)
        expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3], resolution).toBe(plain)
      }
    })
  })

  it("returns 500 when job insert fails", async () => {
    mockJobInsert("job-1", { message: "DB connection failed" })

    const res = await app.inject({
      method: "POST",
      url: "/v1/image-to-image",
      payload: {
        imageUrl: "https://example.com/image.png",
        prompt: "make it look vintage",
        userId: VALID_UUID,
      },
    })

    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body.error.code).toBe("internal_error")
  })

  // ---------------------------------------------------------------------------
  // Credit model identifier tests
  // ---------------------------------------------------------------------------

  describe("credit model identifier", () => {
    it("sends gpt-image-i2i:high for quality=high", async () => {
      mockJobInsert("job-gpt")

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "enhance",
          userId: VALID_UUID,
          provider: "gpt-image-i2i",
          quality: "high",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-image",
        expect.objectContaining({
          provider: "gpt-image-i2i",
          quality: "high",
        })
      )
    })

    it("sends flux-pro-i2i:2K for resolution=2K", async () => {
      mockJobInsert("job-flux-pro")

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "upscale",
          userId: VALID_UUID,
          provider: "flux-pro-i2i",
          resolution: "2K",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-image",
        expect.objectContaining({
          provider: "flux-pro-i2i",
          resolution: "2K",
        })
      )
    })

    it("sends nano-banana-pro:4K for resolution=4K", async () => {
      mockJobInsert("job-nano-pro")

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "upscale",
          userId: VALID_UUID,
          provider: "nano-banana-pro",
          resolution: "4K",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-image",
        expect.objectContaining({
          provider: "nano-banana-pro",
          resolution: "4K",
        })
      )
    })

    it("sends base provider name for default settings", async () => {
      mockJobInsert("job-base")

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "stylize",
          userId: VALID_UUID,
          provider: "grok-i2i",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-image",
        expect.objectContaining({
          provider: "grok-i2i",
        })
      )
    })
  })

  // ---------------------------------------------------------------------------
  // Non-studio path — assert NO behavior change. attachToCharacterId absent ⇒
  // no portrait gate, no LLM call, no force_private override, no description /
  // realLifeRefs pass-through in worker payload.
  // ---------------------------------------------------------------------------

  describe("non-studio path (attachToCharacterId absent)", () => {
    it("does NOT set force_private when attachToCharacterId is absent", async () => {
      const { mockInsert } = mockJobInsert("job-1")

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "make it look vintage",
          userId: VALID_UUID,
        },
      })

      expect(res.statusCode).toBe(200)
      expect(mockInsert).toHaveBeenCalledTimes(1)
      const insertArg = mockInsert.mock.calls[0][0] as Record<string, unknown>
      // Non-studio callers must NOT have force_private silently set to true.
      // The route still allows `forcePrivate: true` via extractForcePrivate
      // body-passthrough, but the default body here doesn't set it → undefined.
      expect(insertArg.force_private).toBeUndefined()
    })

    it("does NOT call LLM when attachToCharacterId is absent (even if description is also absent)", async () => {
      mockJobInsert("job-1")

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "stylize",
          userId: VALID_UUID,
          // no description, no attachToCharacterId — pure non-studio path
        },
      })

      expect(res.statusCode).toBe(200)
      expect(llmComplete).not.toHaveBeenCalled()
    })

    it("does NOT query characters table when attachToCharacterId is absent", async () => {
      mockJobInsert("job-1")
      const mockFrom = vi.mocked(supabase.from)

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "stylize",
          userId: VALID_UUID,
        },
      })

      expect(res.statusCode).toBe(200)
      // Only the "jobs" insert table call — no "characters" lookup.
      const tablesQueried = mockFrom.mock.calls.map((c) => c[0])
      expect(tablesQueried).not.toContain("characters")
    })
  })

  // ---------------------------------------------------------------------------
  // Studio path — attachToCharacterId triggers portrait gate, LLM description
  // draft, force_private: true, and worker payload extensions.
  // ---------------------------------------------------------------------------

  describe("studio path (attachToCharacterId present)", () => {
    it("returns 404 not_found when character does not exist / is cross-user", async () => {
      setupSupabaseMockStudio({ charRow: null, charError: { message: "row not found" } })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        },
      })

      expect(res.statusCode).toBe(404)
      expect(res.json().error.code).toBe("not_found")
      expect(llmComplete).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
    })

    it("returns 400 portrait_required when character has null source_image_url", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: null, canonical_description: "tall woman" },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        },
      })

      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("portrait_required")
      // No LLM call, no job insert, no enqueue when portrait gate rejects.
      expect(llmComplete).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
    })

    it("sets force_private: true on the inserted job row (unconditional in studio path)", async () => {
      const { jobInsert } = setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: "tall woman" },
      })

      // Even with body.forcePrivate=false explicitly set, the route must force true.
      await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
          forcePrivate: false,
        },
      })

      expect(jobInsert).toHaveBeenCalledTimes(1)
      expect(jobInsert.mock.calls[0][0]).toEqual(
        expect.objectContaining({ force_private: true }),
      )
    })

    it("calls llmComplete to draft description when attachToCharacterId present and description absent", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: "tall woman with red hair" },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "warm closed-mouth smile",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(llmComplete).toHaveBeenCalledTimes(1)
      const call = vi.mocked(llmComplete).mock.calls[0][0]
      expect(call.modelId).toBe("claude-sonnet-4.6")
      expect(call.system.toLowerCase()).toContain("description")
      // Shared LLM options sanity (maxTokens 400, temperature 0.8).
      expect(call.maxTokens).toBe(400)
      expect(call.temperature).toBe(0.8)
      const userText = typeof call.messages[0].content === "string" ? call.messages[0].content : ""
      // The route's `prompt` field is folded in as the LLM input (image-to-image
      // has no natural variant — the user prompt is the meaningful signal).
      expect(userText).toContain("warm closed-mouth smile")
      // Canonical description threaded through.
      expect(userText).toContain("tall woman with red hair")
    })

    it("does NOT call llmComplete when description is provided", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: "tall woman" },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          description: "warm closed-mouth smile, soft eyes",
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(llmComplete).not.toHaveBeenCalled()
    })

    it("LLM failure is non-fatal — still inserts job + returns 200 with description undefined in worker payload", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: "tall woman" },
      })
      vi.mocked(llmComplete).mockRejectedValueOnce(new Error("LLM provider blew up"))

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        },
      })

      expect(res.statusCode).toBe(200)
      expect(res.json().jobId).toBe("job-1")
      expect(videoQueue.add).toHaveBeenCalledTimes(1)
      const enqueuedPayload = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      expect(enqueuedPayload.description).toBeUndefined()
    })

    it("worker queue payload includes description (from LLM draft) and realLifeRefs", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: "tall woman" },
      })
      vi.mocked(llmComplete).mockResolvedValueOnce({
        text: "  warm smile, soft eyes  ",
        model: "claude-sonnet-4.6",
      } as never)

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
          realLifeRefs: ["https://example.com/me-1.png", "https://example.com/me-2.png"],
        },
      })

      expect(res.statusCode).toBe(200)
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-image",
        expect.objectContaining({
          jobId: "job-1",
          description: "warm smile, soft eyes",
          realLifeRefs: ["https://example.com/me-1.png", "https://example.com/me-2.png"],
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        }),
      )
    })

    it("returns 400 validation_error when realLifeRefs has more than 5 entries", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: null },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
          realLifeRefs: [
            "https://example.com/r1.png",
            "https://example.com/r2.png",
            "https://example.com/r3.png",
            "https://example.com/r4.png",
            "https://example.com/r5.png",
            "https://example.com/r6.png",
          ],
        },
      })

      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    })

    it("description longer than 1000 chars is rejected with validation_error", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/portrait.png", canonical_description: null },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/image.png",
          prompt: "refine",
          userId: VALID_UUID,
          description: "x".repeat(1001),
          attachToCharacterId: STUDIO_CHARACTER_ID,
        },
      })

      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    })

    it("does NOT override imageUrl with character's portrait URL (caller supplies source explicitly)", async () => {
      setupSupabaseMockStudio({
        charRow: { source_image_url: "https://example.com/anchor.png", canonical_description: "tall woman" },
      })

      await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/explicit-source.png",
          prompt: "refine",
          userId: VALID_UUID,
          attachToCharacterId: STUDIO_CHARACTER_ID,
          attachToColumn: "expressions",
          attachName: "smile",
        },
      })

      const enqueuedPayload = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      // The caller's imageUrl wins — the route does NOT silently swap to char.source_image_url.
      expect(enqueuedPayload.imageUrl).toBe("https://example.com/explicit-source.png")
    })
  })

  // ---------------------------------------------------------------------------
  // Identity injection (NON-studio path) — injectCharacterContext +
  // attachToCharacterId append canonical_description to the worker prompt.
  // The studio path is intentionally exempt (it already drafts a `description`
  // via LLM and forwards a richer payload).
  //
  // Studio vs non-studio gate: studio = `attachToCharacterId && !injectCharacterContext`.
  // When a DAG executor / workflow wires a Character node downstream, it sets
  // both flags so the simpler injection path runs instead of the studio LLM
  // draft.
  // ---------------------------------------------------------------------------

  describe("identity injection (non-studio path)", () => {
    const NS_CHARACTER_ID = "00000000-0000-4000-8000-0000000000bb"

    function setupSupabaseInjectMock(opts: {
      charRow?: { canonical_description: string | null; description: string | null; name: string | null } | null
    }) {
      const charSingle = vi.fn().mockResolvedValue({ data: opts.charRow ?? null, error: null })
      const charIs = vi.fn().mockReturnValue({ single: charSingle })
      const charEq2 = vi.fn().mockReturnValue({ is: charIs })
      const charEq1 = vi.fn().mockReturnValue({ eq: charEq2 })
      const charSelect = vi.fn().mockReturnValue({ eq: charEq1 })

      const jobSingle = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
      const jobSelect = vi.fn().mockReturnValue({ single: jobSingle })
      const jobInsert = vi.fn().mockReturnValue({ select: jobSelect })

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === "characters") return { select: charSelect } as never
        if (table === "jobs") return { insert: jobInsert } as never
        return {} as never
      })
      return { charSelect, charEq1, charEq2, charIs, jobInsert }
    }

    it("appends canonical_description + identity-preserve suffix to the worker prompt", async () => {
      setupSupabaseInjectMock({
        charRow: {
          canonical_description: "A woman with auburn hair and warm hazel eyes.",
          description: null,
          name: "Kira",
        },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/source.png",
          prompt: "Make her smile gently",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: NS_CHARACTER_ID,
          // No studio fields (attachToColumn/attachName) — workflow caller.
        },
      })

      expect(res.statusCode).toBe(200)
      // Non-studio path triggered (injectCharacterContext=true defeats studio).
      // No LLM call — pure DB lookup + prompt concat.
      expect(llmComplete).not.toHaveBeenCalled()
      const queued = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      const queuedPrompt = queued.prompt as string
      expect(queuedPrompt).toContain("Make her smile gently")
      expect(queuedPrompt).toContain("auburn hair")
      expect(queuedPrompt).toContain("warm hazel eyes")
      expect(queuedPrompt).toContain("same person")
      // force_private NOT set — non-studio path keeps default privacy.
      expect((queued as Record<string, unknown>).force_private).toBeUndefined()
    })

    it("falls back to description when canonical_description is empty", async () => {
      setupSupabaseInjectMock({
        charRow: {
          canonical_description: "",
          description: "Athletic build, brown eyes, short black hair.",
          name: "Aldric",
        },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/source.png",
          prompt: "in motion",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: NS_CHARACTER_ID,
        },
      })

      expect(res.statusCode).toBe(200)
      const queuedPrompt = (vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>).prompt as string
      expect(queuedPrompt).toContain("Athletic build")
    })

    it("does NOT inject when both canonical_description and description are empty (skip name-only)", async () => {
      setupSupabaseInjectMock({
        charRow: { canonical_description: "", description: null, name: "Kira" },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/source.png",
          prompt: "stylize",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: NS_CHARACTER_ID,
        },
      })

      expect(res.statusCode).toBe(200)
      const queuedPrompt = (vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>).prompt as string
      expect(queuedPrompt).toBe("stylize")
      expect(queuedPrompt).not.toContain("same person")
    })

    it("scopes the characters lookup by user_id (defense in depth IDOR)", async () => {
      const { charEq1, charEq2, charIs } = setupSupabaseInjectMock({
        charRow: { canonical_description: "ignored", description: null, name: "Kira" },
      })

      await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/source.png",
          prompt: "stylize",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: NS_CHARACTER_ID,
        },
      })

      expect(charEq1).toHaveBeenCalledWith("id", NS_CHARACTER_ID)
      expect(charEq2).toHaveBeenCalledWith("user_id", VALID_UUID)
      expect(charIs).toHaveBeenCalledWith("deleted_at", null)
    })
  })

  // Regression net for the flux-2-max underbilling bug: the preHandler check
  // and the handler reservation MUST resolve to the same modelIdentifier.
  // In image-to-image the primary `imageUrl` counts as one of the up-to-8 refs
  // because the worker concatenates [imageUrl, ...referenceImageUrls] before
  // dispatching to Replicate — so the bare i2i call against flux-2-max with
  // zero extra refs must still reserve at `flux-2-max:1MP:1ref` (no resolution
  // in the payload → 1 MP default; primary image counts as the single ref).
  describe("flux-2-max reservation identifier parity", () => {
    it("reserves at `flux-2-max:1MP:1ref` when only the primary imageUrl is supplied", async () => {
      mockJobInsert()

      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/primary.png",
          prompt: "stylize this",
          userId: VALID_UUID,
          provider: "flux-2-max",
        },
      })

      expect(res.statusCode).toBe(200)
      const reserveMock = vi.mocked(reserveCreditsForJob)
      expect(reserveMock).toHaveBeenCalledTimes(1)
      expect(reserveMock.mock.calls[0][3]).toBe("flux-2-max:1MP:1ref")
    })

    it.each([
      [0, "flux-2-max:1MP:1ref"],
      [1, "flux-2-max:1MP:2ref"],
      [3, "flux-2-max:1MP:4ref"],
      [7, "flux-2-max:1MP:8ref"],
    ])(
      "reserves at composite identifier matching primary+%d extras → %s",
      async (extras, expected) => {
        mockJobInsert()
        const refs = Array.from({ length: extras }, (_, i) => `https://r2.nodaro.ai/ref-${i}.png`)

        const res = await app.inject({
          method: "POST",
          url: "/v1/image-to-image",
          payload: {
            imageUrl: "https://example.com/primary.png",
            prompt: "stylize this",
            userId: VALID_UUID,
            provider: "flux-2-max",
            referenceImageUrls: refs,
          },
        })

        expect(res.statusCode).toBe(200)
        const reserveMock = vi.mocked(reserveCreditsForJob)
        expect(reserveMock.mock.calls.at(-1)?.[3]).toBe(expected)
      },
    )
  })

  // ─── MP resolution Zod acceptance (TASK 7) ────────────────────────────────
  describe("resolution: MP values accepted by Zod", () => {
    it("accepts resolution '2 MP' for provider flux-2-max (returns 200, not 400)", async () => {
      mockJobInsert("job-mp-1")
      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/primary.png",
          prompt: "make it dramatic",
          userId: VALID_UUID,
          provider: "flux-2-max",
          resolution: "2 MP",
        },
      })
      // Zod should accept "2 MP"; the route returns 200.
      expect(res.statusCode).toBe(200)
    })

    it("accepts '0.5 MP' resolution", async () => {
      mockJobInsert("job-mp-2")
      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://example.com/primary.png",
          prompt: "test",
          userId: VALID_UUID,
          resolution: "0.5 MP",
        },
      })
      expect(res.statusCode).toBe(200)
    })
  })

  // ─── Catalog parameter normalization + CHECK === DEBIT (Task 4) ───────────
  // Mirrors generate-image.test.ts's WI-1b block: `resolveImageToImageCreditIdentifier`
  // is the exact preHandler closure the route registers with `creditGuard`
  // (mocked to a no-op in every route test here), so calling it directly is
  // the only way to exercise the real CHECK pricing. `debitIdentifierFor` runs
  // the route end-to-end and returns BOTH halves of the money record — the
  // DEBIT identifier (`reserveCreditsForJob` arg 4) and the `input_data` row
  // that was persisted — so parity is three-way: CHECK === DEBIT === the
  // levers the job row says produced the result.
  describe("catalog parameter normalization + CHECK === DEBIT", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    function checkIdentifierFor(body: Record<string, unknown>): string {
      return resolveImageToImageCreditIdentifier({ body } as FastifyRequest)
    }

    async function debitIdentifierFor(payload: Record<string, unknown>): Promise<{
      identifier: string | undefined
      inputData: Record<string, unknown>
    }> {
      vi.clearAllMocks()
      const { mockInsert } = mockJobInsert()
      const res = await app.inject({ method: "POST", url: "/v1/image-to-image", payload })
      expect(res.statusCode).toBe(200)
      const row = mockInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
      return {
        identifier: vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3],
        inputData: row.input_data,
      }
    }

    it.each([["auto", "2K"], ["auto", "4K"], ["1:1", "4K"]])("CHECK === DEBIT for gpt-image-2-i2i at %s + %s: priced and recorded at the size asked", async (aspectRatio, resolution) => {
      const payload = {
        imageUrl: "https://r2.nodaro.ai/in.png",
        prompt: "make it night",
        userId: VALID_UUID,
        provider: "gpt-image-2-i2i",
        aspectRatio,
        resolution,
      }
      const { identifier: debit, inputData } = await debitIdentifierFor(payload)
      const check = checkIdentifierFor(payload)
      expect(check).toBe(debit)
      // GPT Image 2 renders every size at "auto" and 1:1: the reserve is that size's row.
      expect(check).toBe(`gpt-image-2-i2i:${resolution}`)
      expect(inputData.aspectRatio).toBe(aspectRatio)
      expect(inputData.resolution).toBe(resolution)
    })

    it.each(["27:16", "16:27", "9:8", "8:9"])("CHECK === DEBIT for GPT Image 2.5 at %s: a 2K / 4K edit is priced, recorded and sent as 1K", async (aspectRatio) => {
      for (const provider of ["gpt-image-2-5-flare-i2i", "gpt-image-2-5-sunburst-i2i"]) {
        for (const resolution of ["2K", "4K"]) {
          const payload = { imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider, aspectRatio, resolution }
          const { identifier: debit, inputData } = await debitIdentifierFor(payload)
          expect(checkIdentifierFor(payload)).toBe(debit)
          expect(debit).toBe(provider)
          expect(inputData.resolution).toBe("1K")
          expect((vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { resolution?: string }).resolution).toBe("1K")
        }
      }
    })

    it("GPT Image 2.5 at another ratio keeps its 2K price", async () => {
      const payload = { imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider: "gpt-image-2-5-flare-i2i", aspectRatio: "21:9", resolution: "2K" }
      const { identifier: debit } = await debitIdentifierFor(payload)
      expect(checkIdentifierFor(payload)).toBe(debit)
      expect(debit).toBe("gpt-image-2-5-flare-i2i:2K")
    })

    const lastQueued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { provider?: string; aspectRatio?: string }

    it("no ratio on the default edit model is sent exactly as a request naming 'auto', at the same price", async () => {
      const payload = { imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID }
      const named = await debitIdentifierFor({ ...payload, aspectRatio: "auto" })
      const namedQueued = lastQueued()
      const { identifier: debit, inputData } = await debitIdentifierFor(payload)
      expect(checkIdentifierFor(payload)).toBe(debit)
      expect(debit).toBe(named.identifier)
      expect(inputData.provider).toBe(defaultImageModel("edit"))
      expect(inputData.aspectRatio).toBe(named.inputData.aspectRatio)
      expect(lastQueued().provider).toBe(defaultImageModel("edit"))
      expect(lastQueued().aspectRatio).toBe(namedQueued.aspectRatio)
    })

    it.each([...UNSET_RATIO_IS_AUTO_EDIT_MODELS])("%s with no ratio is sent as with 'auto', priced the same", async (provider) => {
      for (const levers of [{}, { resolution: "4K" }, { resolution: "2K", quality: "high" }]) {
        const payload = { imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider, ...levers }
        const named = await debitIdentifierFor({ ...payload, aspectRatio: "auto" })
        const namedQueued = lastQueued()
        const { identifier: debit, inputData } = await debitIdentifierFor(payload)
        expect(checkIdentifierFor(payload)).toBe(debit)
        expect(checkIdentifierFor({ ...payload, aspectRatio: "auto" })).toBe(debit)
        expect(debit).toBe(named.identifier)
        expect(inputData.aspectRatio).toBe(named.inputData.aspectRatio)
        expect(lastQueued().aspectRatio).toBe(namedQueued.aspectRatio)
        // Never left unset (the provider config's 16:9).
        expect(lastQueued().aspectRatio).toBeDefined()
      }
    })

    it.each(["gpt-image-2-i2i", "gpt-image-2-5-flare-i2i", "gpt-image-2-5-sunburst-i2i"])("%s with no ratio is sent its own 'auto'", async (provider) => {
      const { inputData } = await debitIdentifierFor({ imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider })
      expect(inputData.aspectRatio).toBe("auto")
      expect(lastQueued().aspectRatio).toBe("auto")
    })

    it("a named ratio on those models is sent as named", async () => {
      await debitIdentifierFor({ imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, aspectRatio: "1:1" })
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { aspectRatio?: string }
      expect(queued.aspectRatio).toBe("1:1")
    })

    // Seedream 5.5's edit takes no "auto" at 3K (decided 2026-12-19): there
    // "auto" or no ratio is sent the fixed ratio nearest the photo, else 1:1,
    // and the size and price never move.
    describe("Seedream 5.5's edit at 3K with 'auto' or no ratio", () => {
      const at3K = { imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider: "seedream-5-5-i2i", resolution: "3K" }
      const servePhoto = async (width: number, height: number) => {
        const png = await sharp({ create: { width, height, channels: 3, background: "#888" } }).png().toBuffer()
        vi.mocked(fetchOwnMedia).mockImplementationOnce(async () => new Response(new Uint8Array(png), { status: 200 }))
      }

      it.each([undefined, "auto"])("a 3:4 photo is sent 3:4 (ratio %s), at 3K and its 3K price", async (aspectRatio) => {
        await servePhoto(768, 1024)
        const { identifier: debit, inputData } = await debitIdentifierFor({ ...at3K, aspectRatio })
        expect(debit).toBe("seedream-5-5-i2i:3K:1ref")
        expect(inputData).toMatchObject({ aspectRatio: "3:4", resolution: "3K" })
        expect(lastQueued().aspectRatio).toBe("3:4")
      })

      it("a 1000x1000 photo is sent 1:1", async () => {
        await servePhoto(1000, 1000)
        const { inputData } = await debitIdentifierFor({ ...at3K, aspectRatio: "auto" })
        expect(inputData.aspectRatio).toBe("1:1")
      })

      it.each([undefined, "auto"])("a photo whose size cannot be read is sent 1:1 (ratio %s), priced as the check priced it", async (aspectRatio) => {
        const payload = { ...at3K, aspectRatio }
        const { identifier: debit, inputData } = await debitIdentifierFor(payload)
        expect(checkIdentifierFor(payload)).toBe(debit)
        expect(debit).toBe("seedream-5-5-i2i:3K:1ref")
        expect(inputData).toMatchObject({ aspectRatio: "1:1", resolution: "3K" })
        expect(lastQueued().aspectRatio).toBe("1:1")
      })

      it("a named ratio is sent as named, and the photo is never read for it", async () => {
        const { inputData } = await debitIdentifierFor({ ...at3K, aspectRatio: "16:9" })
        expect(inputData.aspectRatio).toBe("16:9")
        expect(fetchOwnMedia).not.toHaveBeenCalled()
      })

      it.each(["1K", "1.5K", "2K"])("at %s 'auto' is sent as before, and the photo is never read", async (resolution) => {
        const { identifier: debit, inputData } = await debitIdentifierFor({ ...at3K, resolution, aspectRatio: "auto" })
        expect(debit).toBe(`seedream-5-5-i2i:${resolution}:1ref`)
        expect(inputData.aspectRatio).toBe("auto")
        expect(fetchOwnMedia).not.toHaveBeenCalled()
      })
    })

    // GPT Image 2 prices by size and renders every size at "auto": no ratio at
    // 2K or 4K is the 2K or 4K row, the price of the same request naming "auto".
    it.each(["2K", "4K"])("gpt-image-2-i2i with no ratio at %s is priced as 'auto' at that size, quote = charge", async (resolution) => {
      const payload = { imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider: "gpt-image-2-i2i", resolution }
      const named = await debitIdentifierFor({ ...payload, aspectRatio: "auto" })
      const { identifier: debit, inputData } = await debitIdentifierFor(payload)
      expect(checkIdentifierFor(payload)).toBe(debit)
      expect(debit).toBe(named.identifier)
      expect(debit).toBe(`gpt-image-2-i2i:${resolution}`)
      expect(inputData.aspectRatio).toBe("auto")
      expect(inputData.resolution).toBe(resolution)
      expect(lastQueued().aspectRatio).toBe("auto")
    })

    it("a named ratio on gpt-image-2-i2i is sent as named", async () => {
      await debitIdentifierFor({ imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider: "gpt-image-2-i2i", aspectRatio: "3:4" })
      expect(lastQueued().aspectRatio).toBe("3:4")
    })

    it("other models keep their own default when no ratio is named", async () => {
      for (const provider of ["nano-banana-edit", "flux-kontext"]) {
        const { inputData } = await debitIdentifierFor({ imageUrl: "https://r2.nodaro.ai/in.png", prompt: "make it night", userId: VALID_UUID, provider })
        expect(inputData.aspectRatio).toBeUndefined()
        const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { aspectRatio?: string }
        expect(queued.aspectRatio).toBeUndefined()
      }
    })

    it("snaps an off-list ratio before enqueue and discloses it", async () => {
      vi.clearAllMocks()
      const { mockInsert } = mockJobInsert()
      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://r2.nodaro.ai/in.png",
          prompt: "make it night",
          userId: VALID_UUID,
          provider: "gpt-image-2-i2i",
          aspectRatio: "3:2",
        },
      })
      expect(res.statusCode).toBe(200)
      const body = res.json() as { adjustments?: { field: string; from: string; to?: string }[] }
      const adj = body.adjustments?.find((a) => a.field === "aspectRatio")
      // 3:2 is off-list for GPT Image 2 (I2I) → snaps to the catalog's first
      // ratio ("auto"), which HAS a replacement (unlike a dropped lever).
      expect(adj?.from).toBe("3:2")
      expect(adj?.to).toBe("auto")

      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { aspectRatio?: string }
      expect(queued.aspectRatio).not.toBe("3:2")
      expect(queued.aspectRatio).toBe("auto")

      // The snapped value — not the caller's raw one — is what got persisted.
      const row = mockInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
      expect(row.input_data.aspectRatio).toBe("auto")
    })

    it("drops a lever the model has no setting for and says so with no `to`", async () => {
      vi.clearAllMocks()
      const { mockInsert } = mockJobInsert()
      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://r2.nodaro.ai/in.png",
          prompt: "make it night",
          userId: VALID_UUID,
          provider: "gpt-image-2-i2i",
          aspectRatio: "16:9",
          // GPT Image 2 (I2I) declares no `qualities` — the lever is dropped,
          // not snapped.
          quality: "high",
        },
      })
      expect(res.statusCode).toBe(200)
      const body = res.json() as { adjustments?: { field: string; from: string; to?: string }[] }
      const adj = body.adjustments?.find((a) => a.field === "quality")
      expect(adj?.from).toBe("high")
      // A dropped lever has no replacement: `to` is absent from the wire body.
      expect(adj).not.toHaveProperty("to")

      const row = mockInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
      expect(row.input_data.quality).toBeUndefined()
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { quality?: string }
      expect(queued.quality).toBeUndefined()
    })

    it("returns no `adjustments` key when the request was already valid", async () => {
      vi.clearAllMocks()
      mockJobInsert("job-1")
      const res = await app.inject({
        method: "POST",
        url: "/v1/image-to-image",
        payload: {
          imageUrl: "https://r2.nodaro.ai/in.png",
          prompt: "make it night",
          userId: VALID_UUID,
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ jobId: expect.any(String) })
    })

    it("resolver does not throw on a non-object body", () => {
      expect(() =>
        resolveImageToImageCreditIdentifier({ body: null } as unknown as FastifyRequest),
      ).not.toThrow()
      expect(resolveImageToImageCreditIdentifier({ body: null } as unknown as FastifyRequest)).toBe("gpt-image-2-6-flare-i2i:medium:1K:1ref")
    })
  })

  // ---------------------------------------------------------------------------
  // Structural guard for `applySnappedLevers` (backend/src/lib/image-gen-normalize.ts).
  // It narrows each snapped lever through the route's OWN Zod enum and, when
  // that parse fails, leaves the caller's value in place — which would put an
  // un-snapped value on the wire while the credit identifier was priced off the
  // snapped one. That fallback is only unreachable while every value the snap
  // can EMIT is spelled in the route's enums, so sweep it exhaustively instead
  // of trusting the reasoning: every MODIFY_IMAGE_PROVIDERS member (image-to-image
  // is already an i2i provider, so swapToI2i is always false and there is no
  // T2I→I2I variant expansion to add), both a single ref and multiple refs, and
  // every route-enum value plus `undefined` for all three levers.
  // ---------------------------------------------------------------------------
  describe("snap output is always route-enum representable", () => {
    const optionsOf = (field: "aspectRatio" | "resolution" | "quality"): readonly string[] =>
      (imageToImageBody.shape[field].unwrap() as { options: readonly string[] }).options

    it("never emits a lever value the route's Zod enum cannot carry", () => {
      const LEVERS = ["aspectRatio", "resolution", "quality"] as const
      const allowed = {
        aspectRatio: new Set(optionsOf("aspectRatio")),
        resolution: new Set(optionsOf("resolution")),
        quality: new Set(optionsOf("quality")),
      }
      const ratios: (string | undefined)[] = [...optionsOf("aspectRatio"), undefined]
      const resolutions: (string | undefined)[] = [...optionsOf("resolution"), undefined]
      const qualities: (string | undefined)[] = [...optionsOf("quality"), undefined]
      const models = [...new Set<string>(MODIFY_IMAGE_PROVIDERS)]

      const violations: string[] = []
      for (const provider of models) {
        for (const refCount of [1, 2]) {
          for (const aspectRatio of ratios) {
            for (const resolution of resolutions) {
              for (const quality of qualities) {
                const out = resolveNormalizedImageGen({
                  provider,
                  aspectRatio,
                  resolution,
                  quality,
                  refCount,
                  swapToI2i: false,
                })
                for (const field of LEVERS) {
                  const value = out[field]
                  if (value !== undefined && !allowed[field].has(value)) {
                    violations.push(
                      `${provider} refs=${refCount} in(${aspectRatio}/${resolution}/${quality}) → ${field}="${value}"`,
                    )
                  }
                }
              }
            }
          }
        }
      }
      expect(violations).toEqual([])
      // Guard the guard: a domain that silently collapsed would make this vacuous.
      expect(models.length).toBeGreaterThan(20)
      expect(ratios.length * resolutions.length * qualities.length).toBeGreaterThan(200)
    })
  })
})

// The tuple is the ONE ratio vocabulary all three image routes share, and a
// catalog test asserts it is a superset of every image model's declared ratios.
// A private copy here would silently drift out from under that guarantee — the
// exact shape of the bug that shipped twice (Wan 2.7's 8:1/1:8, then Nano
// Banana 2 Lite's 4:1/1:4).
describe("imageToImageBody aspectRatio enum", () => {
  it("declares the SHARED image ratio vocabulary, not a private copy", () => {
    const options = (imageToImageBody.shape.aspectRatio.unwrap() as { options: readonly string[] }).options
    expect([...options]).toEqual([...IMAGE_ASPECT_RATIO_VALUES])
  })
})

describe("Kling Image 4.0 on /v1/image-to-image: a repeated image counts once", () => {
  it("the source repeated among the references is priced and limited once", async () => {
    const { resolveImageToImageCreditIdentifier } = await import("../image-to-image-credit-id.js")
    const SRC = "https://r2.nodaro.ai/src.png"
    const req = { body: { provider: "kling-image-4-i2i", imageUrl: SRC, referenceImageUrls: [SRC, "https://r2.nodaro.ai/a.png", "https://r2.nodaro.ai/a.png"] } }
    expect(resolveImageToImageCreditIdentifier(req as never)).toBe("kling-image-4-i2i:2K:2ref")
    const other = { body: { provider: "seedream-5-5-i2i", imageUrl: SRC, referenceImageUrls: [SRC, "https://r2.nodaro.ai/a.png"] } }
    expect(resolveImageToImageCreditIdentifier(other as never)).toBe("seedream-5-5-i2i:2K:3ref")
  })
})
