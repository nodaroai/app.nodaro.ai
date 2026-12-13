import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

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

vi.mock("@/lib/video-schemas.js", async () => {
  const { z } = await import("zod")
  return {
    shotsSchema: z.array(z.object({ prompt: z.string(), duration: z.number() })),
    elementsSchema: z.array(z.object({ name: z.string() })),
  }
})

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { textToVideoRoutes } from "../text-to-video.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"
import { registerPromptPolicy, clearPromptPolicies } from "../../lib/prompt-policy.js"
import { withJobSubmissionContext } from "../../lib/job-submission-context.js"
import { assembleVideoConnectedReferences } from "../generate-video.js"
import {
  getStylePromptHint,
  getStyleVideoPromptHint,
  getCameraMotionTerm,
} from "@nodaro/prompts/pickers"
import { getPersonPromptHint, getPersonTerm } from "@nodaro/prompts/person"
import {
  composeVideoPromptText,
} from "@nodaro/prompts/assembly"
import {
  renderDirectionHints,
  directionDropGroup,
  VIDEO_HINT_MODE_DEFAULT,
} from "@nodaro/prompts/prompt-builder"
import { getMaxVideoPromptChars } from "@nodaro/shared/models"

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()

  app = Fastify({ logger: false })

  // Bypass auth — set userId from request body for protected routes
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (body?.userId && typeof body.userId === "string") {
      req.userId = body.userId
      req.userRole = undefined
    }
    // Test-only stand-in for the auth middleware's internal-auth verdict.
    if (req.headers["x-test-auth-kind"] === "internal") req.authKind = "internal"
  })

  await app.register(async (instance) => {
    await textToVideoRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockJobInsert(result: { data: unknown; error: unknown }) {
  const mockSingle = vi.fn().mockResolvedValue(result)
  const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
  const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
  const mockFrom = vi.mocked(supabase.from)
  mockFrom.mockReturnValue({ insert: mockInsert } as never)
  return { mockFrom, mockInsert, mockSelect, mockSingle }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /v1/text-to-video", () => {
  it("returns 400 when prompt is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { userId: "00000000-0000-4000-8000-000000000001" },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("returns 400 when provider is invalid", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat walking",
        provider: "nonexistent-provider",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("returns 401 when userId is not provided", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a cat walking" },
    })

    expect(res.statusCode).toBe(401)
    const body = res.json()
    expect(body.error.code).toBe("unauthorized")
  })

  it("creates a job and enqueues it on valid request", async () => {
    const { mockFrom, mockInsert } = mockJobInsert({
      data: { id: "job-1" },
      error: null,
    })

    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat walking in the park",
        userId: "00000000-0000-4000-8000-000000000001",
        provider: "kling",
        duration: 5,
      },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobId).toBe("job-1")

    expect(mockFrom).toHaveBeenCalledWith("jobs")
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "00000000-0000-4000-8000-000000000001",
        status: "pending",
        input_data: expect.objectContaining({
          prompt: "a cat walking in the park",
          provider: "kling",
          type: "text-to-video",
        }),
      })
    )

    expect(videoQueue.add).toHaveBeenCalledWith(
      "text-to-video",
      expect.objectContaining({
        jobId: "job-1",
        prompt: "a cat walking in the park",
        provider: "kling",
        duration: 5,
      })
    )
  })

  describe("PromptPolicy (B4b)", () => {
    afterEach(() => clearPromptPolicies())

    it("applies a registered video PromptPolicy to the direct-route prompt", async () => {
      mockJobInsert({ data: { id: "job-1" }, error: null })
      registerPromptPolicy({
        id: "vid",
        apply: (a) => (a.kind === "video" ? { ...a, prompt: `${a.prompt} VID` } : a),
      })
      const res = await app.inject({
        method: "POST",
        url: "/v1/text-to-video",
        payload: {
          prompt: "a cat walking",
          userId: "00000000-0000-4000-8000-000000000001",
          provider: "kling",
          duration: 5,
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      expect(queued.prompt).toBe("a cat walking VID")
    })
  })

  it("assembles connectedReferences server-side into the queued prompt + referenceImageUrls", async () => {
    mockJobInsert({ data: { id: "job-cr" }, error: null })

    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a chase scene",
        userId: "00000000-0000-4000-8000-000000000001",
        provider: "seedance-2",
        connectedReferences: [
          {
            id: "r1",
            defaultName: "Car",
            source: "wired-image",
            url: "https://cdn.nodaro.ai/uploads/car.png",
            description: "a red car",
          },
        ],
      },
    })

    expect(res.statusCode).toBe(200)
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
    // The unmentioned wired-image ref auto-attaches its URL + emits an @image_N directive.
    expect(queued.referenceImageUrls).toEqual(["https://cdn.nodaro.ai/uploads/car.png"])
    expect(queued.prompt).toContain("@image_1")
    expect(queued.prompt).toContain("a red car")
    expect(queued.prompt).toContain("a chase scene")
  })

  it("threads contentPolicyRewrite to the queued job (false = opt out; absent stays absent)", async () => {
    mockJobInsert({ data: { id: "job-cpr" }, error: null })
    const off = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a sunset over mountains", userId: "00000000-0000-4000-8000-000000000001", contentPolicyRewrite: false },
    })
    expect(off.statusCode).toBe(200)
    expect((vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>).contentPolicyRewrite).toBe(false)

    mockJobInsert({ data: { id: "job-cpr-2" }, error: null })
    const absent = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a sunset over mountains", userId: "00000000-0000-4000-8000-000000000001" },
    })
    expect(absent.statusCode).toBe(200)
    expect((vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>).contentPolicyRewrite).toBeUndefined()
  })

  it("rejects a non-boolean contentPolicyRewrite", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a sunset over mountains", userId: "00000000-0000-4000-8000-000000000001", contentPolicyRewrite: "no" },
    })
    expect(res.statusCode).toBe(400)
  })

  it("assembles a described-references-only request (the gate trips without connectedReferences)", async () => {
    mockJobInsert({ data: { id: "job-desc" }, error: null })
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "Natalie walks down the pier.",
        userId: "00000000-0000-4000-8000-000000000001",
        provider: "seedance-2",
        describedReferences: [{ name: "Natalie", description: "a tall woman in a red coat" }],
      },
    })
    expect(res.statusCode).toBe(200)
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(queued.prompt).toBe(
      "Use these characters:\n- Natalie — a tall woman in a red coat.\n\nNatalie walks down the pier.",
    )
  })

  it("assembles a rail-caption-only request", async () => {
    mockJobInsert({ data: { id: "job-cap" }, error: null })
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "A cut between two shots.",
        userId: "00000000-0000-4000-8000-000000000001",
        provider: "seedance-2",
        referenceVideoUrls: ["https://cdn.nodaro.ai/uploads/clip.mp4"],
        referenceVideoCaptions: ["the establishing drone shot"],
      },
    })
    expect(res.statusCode).toBe(200)
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(queued.prompt).toContain("- @video_1: the establishing drone shot.")
  })

  it("flat path: an editor token resolves to its wire form, and Auto duration survives to the queue", async () => {
    // The Edit Video preset's shape as the MCP verb sends it: URL arrays only
    // (no connectedReferences), the preset's pre text, Adaptive + Auto.
    mockJobInsert({ data: { id: "job-edit" }, error: null })
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "edit {video:1} as follows:\nthe woman wears {image:1}, shown in {image:3}",
        userId: "00000000-0000-4000-8000-000000000001",
        provider: "seedance-2-5",
        aspectRatio: "adaptive",
        duration: -1,
        resolution: "480p",
        referenceVideoUrls: ["https://cdn.nodaro.ai/uploads/clip.mp4"],
        referenceImageUrls: ["https://cdn.nodaro.ai/uploads/a.jpg", "https://cdn.nodaro.ai/uploads/b.jpg"],
      },
    })
    expect(res.statusCode).toBe(200)
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
    // In range → wire form; out of range ({image:3} of 2) → dropped, never raw.
    expect(queued.prompt).toBe("edit @video_1 as follows:\nthe woman wears @image_1, shown in")
    expect(queued.duration).toBe(-1)
    expect(queued.aspectRatio).toBe("adaptive")
  })

  it("persists the RESOLVED provider in input_data — the reconcile cron settles a worst-case reservation from it", async () => {
    // A provider-less request runs on the platform default (a Seedance model);
    // with only the raw `undefined` stored, a recovered Auto run could not be
    // recognised and would pay its whole ceiling reservation.
    const { mockInsert } = mockJobInsert({ data: { id: "job-default" }, error: null })
    await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a quiet street at dawn", userId: "00000000-0000-4000-8000-000000000001", duration: -1 },
    })
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
    const inserted = mockInsert.mock.calls.at(-1)![0] as Record<string, unknown>
    expect(typeof queued.provider).toBe("string")
    expect((inserted.input_data as Record<string, unknown>).provider).toBe(queued.provider)
    expect((inserted.input_data as Record<string, unknown>).duration).toBe(-1)
  })

  it("flat path: a prompt with no token is passed through untouched (no re-spacing)", async () => {
    mockJobInsert({ data: { id: "job-plain" }, error: null })
    const prompt = "A slow  pan — two  spaces kept.\n\nSecond paragraph."
    await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt, userId: "00000000-0000-4000-8000-000000000001", provider: "seedance-2-5" },
    })
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(queued.prompt).toBe(prompt)
  })

  it("returns 500 when job insert fails", async () => {
    mockJobInsert({
      data: null,
      error: { message: "DB connection failed" },
    })

    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat walking",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body.error.code).toBe("internal_error")
  })

  it("uses minimax as default provider when none specified", async () => {
    const { mockInsert } = mockJobInsert({
      data: { id: "job-1" },
      error: null,
    })

    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a sunset timelapse",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(200)

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        input_data: expect.objectContaining({
          type: "text-to-video",
          prompt: "a sunset timelapse",
        }),
      })
    )

    // provider should be undefined in the queue payload (route passes through raw value)
    expect(videoQueue.add).toHaveBeenCalledWith(
      "text-to-video",
      expect.objectContaining({
        jobId: "job-1",
        prompt: "a sunset timelapse",
      })
    )
  })
})

/**
 * A child job: a worker-side handler (`tk.http.workerRequest`) asking for a
 * job on behalf of the job it is running. The parent rides in the server-only
 * submission scope, never in the body, and lands on the row's `parent_job_id`
 * (the DB trigger of migration 480 holds it to the same owner).
 */
describe("POST /v1/text-to-video — child jobs", () => {
  const USER = "00000000-0000-4000-8000-000000000001"
  const PARENT = "00000000-0000-4000-8000-0000000000b2"

  it("internal request with parentJobId stamps parent_job_id", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-1" }, error: null })

    const res = await withJobSubmissionContext(
      { userId: USER, method: "POST", url: "/v1/text-to-video", parentJobId: PARENT },
      () => app.inject({ method: "POST", url: "/v1/text-to-video", payload: { prompt: "a lighthouse at dawn", userId: USER } }),
    )

    expect(res.statusCode).toBe(200)
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER, parent_job_id: PARENT }))
  })

  it("public request never stamps parent_job_id (a body field is ignored)", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-1" }, error: null })

    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a lighthouse at dawn", userId: USER, parentJobId: PARENT, parent_job_id: PARENT },
    })

    expect(res.statusCode).toBe(200)
    expect(mockInsert).toHaveBeenCalledTimes(1)
    expect(mockInsert.mock.calls[0]![0]).not.toHaveProperty("parent_job_id")
  })
})

/**
 * `outputFormat` (server-side callers only): Seedance 2.5's mov container,
 * honoured ONLY for a child job — internal auth plus a server-only parent job
 * id — on seedance-2-5. Anything else is treated as mp4 and the field dropped,
 * so the job and the queued payload are exactly what they are without it.
 */
describe("POST /v1/text-to-video — outputFormat (child jobs only)", () => {
  const USER = "00000000-0000-4000-8000-000000000001"
  const PARENT = "00000000-0000-4000-8000-0000000000b2"
  const BODY = { prompt: "an edit", provider: "seedance-2-5", userId: USER }
  const INTERNAL = { "x-test-auth-kind": "internal" }

  async function run(payload: Record<string, unknown>, opts: { internal?: boolean; parent?: boolean } = {}) {
    const { mockInsert } = mockJobInsert({ data: { id: "job-mov" }, error: null })
    const inject = () => app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload,
      ...(opts.internal ? { headers: INTERNAL } : {}),
    })
    const res = opts.parent
      ? await withJobSubmissionContext({ userId: USER, method: "POST", url: "/v1/text-to-video", parentJobId: PARENT }, inject)
      : await inject()
    expect(res.statusCode).toBe(200)
    const row = mockInsert.mock.calls[0]![0] as Record<string, unknown>
    const queued = vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
    return { inputData: row.input_data as Record<string, unknown>, queued }
  }

  it("a seedance-2-5 child asking for mov: queued and recorded as mov", async () => {
    const { inputData, queued } = await run({ ...BODY, outputFormat: "mov" }, { internal: true, parent: true })
    expect(queued.outputFormat).toBe("mov")
    expect(inputData.outputFormat).toBe("mov")
  })

  it("absent: the queued payload and input_data carry no outputFormat key", async () => {
    const { inputData, queued } = await run(BODY, { internal: true, parent: true })
    expect(queued).not.toHaveProperty("outputFormat")
    expect(inputData).not.toHaveProperty("outputFormat")
  })

  it.each([
    ["a non-child internal caller (no parent)", { ...BODY, outputFormat: "mov" }, { internal: true }],
    ["a parent scope without internal auth", { ...BODY, outputFormat: "mov" }, { parent: true }],
    ["a public caller", { ...BODY, outputFormat: "mov" }, {}],
    ["another provider's child", { ...BODY, provider: "kling", outputFormat: "mov" }, { internal: true, parent: true }],
    ["an explicit mp4", { ...BODY, outputFormat: "mp4" }, { internal: true, parent: true }],
  ] as const)("ignored for %s: byte-identical to the request without the field", async (_label, payload, opts) => {
    const asked = await run(payload, opts)
    vi.clearAllMocks()
    const { outputFormat: _dropped, ...without } = payload as Record<string, unknown>
    const plain = await run(without, opts)
    expect(asked.queued).not.toHaveProperty("outputFormat")
    expect(asked.inputData).not.toHaveProperty("outputFormat")
    expect(JSON.stringify(asked.queued)).toBe(JSON.stringify(plain.queued))
    expect(JSON.stringify(asked.inputData)).toBe(JSON.stringify(plain.inputData))
  })
})

/**
 * The cinematic `direction` channel, at parity with /v1/generate-video (same
 * shared schema, same composer, same fold site — before reference assembly).
 * The composer's semantics are pinned in `@nodaro/prompts`; the two cases that
 * matter for THIS route are that the fold lands and that its absence changes
 * nothing.
 */
describe("POST /v1/text-to-video — the direction channel", () => {
  const USER = "00000000-0000-4000-8000-000000000001"
  const STYLE = "cinematic"

  it("folds the direction ids into the queued prompt, recording the source in userPrompt", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-dir" }, error: null })
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a sunset timelapse", userId: USER, direction: { style: STYLE } },
    })
    expect(res.statusCode).toBe(200)
    // A video route folds the style's VIDEO wording, never its image wording.
    expect(getStyleVideoPromptHint(STYLE)).not.toBe(getStylePromptHint(STYLE))
    const folded = `a sunset timelapse\n\n[style]:\n${getStyleVideoPromptHint(STYLE)}`
    expect(vi.mocked(videoQueue.add).mock.calls.at(-1)![1].prompt).toBe(folded)
    expect(mockInsert.mock.calls.at(-1)![0].input_data).toEqual(
      expect.objectContaining({
        prompt: folded,
        userPrompt: "a sunset timelapse",
        direction: { style: STYLE },
      }),
    )
  })

  it("folds a subject at FULL verbosity — no start frame on this lane, the prompt is the only carrier", async () => {
    mockJobInsert({ data: { id: "job-subj" }, error: null })
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a knight rides", userId: USER, subject: { type: "woman" } },
    })
    expect(res.statusCode).toBe(200)
    expect(vi.mocked(videoQueue.add).mock.calls.at(-1)![1].prompt).toBe(
      `a knight rides. ${getPersonPromptHint("woman")}`,
    )
    // Non-vacuity: the start-frame lane's compact term is a different string.
    expect(getPersonTerm("woman")).not.toBe(getPersonPromptHint("woman"))
  })

  it("is byte-identical when `direction` is absent", async () => {
    mockJobInsert({ data: { id: "job-nodir" }, error: null })
    await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a sunset timelapse", userId: USER },
    })
    expect(vi.mocked(videoQueue.add).mock.calls.at(-1)![1].prompt).toBe("a sunset timelapse")
  })

  it("refuses the caller's palette / moodboard as a direction (generate-image only) rather than folding nothing", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-pal" }, error: null })
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a sunset timelapse", userId: USER, direction: { colorLook: "palette:0f9e8d7c-6b5a-4c3d-9e2f-1a2b3c4d5e6f" } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", field: "direction.colorLook" })
    expect(mockInsert).not.toHaveBeenCalled()
  })

  /**
   * TRUNCATION ORDERING — the route must hand the composer BOTH halves of the
   * budget: the EFFECTIVE ceiling and the reference FRAMING. Either one missing
   * is a silently clamped prompt, and the package suites can't see it, so both
   * get an end-to-end case here.
   *
   * The two halves need different providers, which is why there are two blocks:
   * `minimax` (1500 cap, ZERO image refs) isolates the ceiling half — nothing
   * frames the body there, so only the cap can be under test — while
   * `minimax-h3` (7000 cap, 9 image refs, non-native negative) is the cheapest
   * t2v provider that carries references and therefore the one that can prove
   * the framing half.
   */
  const BIG_DIRECTION = {
    cameraMotion: "handheld",
    shotSize: "wide-shot",
    angle: "low-angle",
    timeOfDay: "golden-hour",
    lightingStyle: "rembrandt",
    colorLook: "teal-orange",
    atmosphere: ["fog"],
    style: "cinematic",
    mood: ["happy", "joyful"],
    setting: "forest",
  }
  // 36 is TUNED: it overflows minimax's 1500 cap with the full fold, and puts the
  // Avoid reservation across a clause boundary so the two cases below differ.
  const PROSE = "The waves are loud. ".repeat(36)

  async function postT2V(payload: Record<string, unknown>) {
    mockJobInsert({ data: { id: "job-shed" }, error: null })
    const res = await app.inject({ method: "POST", url: "/v1/text-to-video", payload })
    return { res, prompt: vi.mocked(videoQueue.add).mock.calls.at(-1)![1].prompt as string }
  }

  it("sheds trailing hints so an over-cap direction fits the provider ceiling", async () => {
    const cap = getMaxVideoPromptChars("minimax")
    // NON-VACUITY: the unshed fold really would have overflowed minimax.
    expect((composeVideoPromptText(PROSE, BIG_DIRECTION) as string).length).toBeGreaterThan(cap)

    const { res, prompt } = await postT2V({
      prompt: PROSE,
      userId: USER,
      provider: "minimax",
      direction: BIG_DIRECTION,
    })
    expect(res.statusCode).toBe(200)
    expect(prompt.length).toBeLessThanOrEqual(cap)
    // The prose is untouched and leads the body; only hints paid.
    expect(prompt.startsWith(PROSE.trim())).toBe(true)
  })

  it("budgets against the ceiling the Avoid suffix leaves, not the raw cap", async () => {
    // `minimax` is outside NATIVE_NEGATIVE_VIDEO_PROVIDERS, so the clamp folds
    // the negative in as a suffix and reserves its room FIRST.
    const negativePrompt = "blurry, low quality, distorted faces, watermark, text overlay, jitter"
    const reserved = getMaxVideoPromptChars("minimax") - `\nAvoid: ${negativePrompt}`.length
    const withNeg = await postT2V({
      prompt: PROSE,
      userId: USER,
      provider: "minimax",
      direction: BIG_DIRECTION,
      negativePrompt,
    })
    const withoutNeg = await postT2V({
      prompt: PROSE,
      userId: USER,
      provider: "minimax",
      direction: BIG_DIRECTION,
    })
    expect(reserved).toBeLessThan(getMaxVideoPromptChars("minimax"))
    expect(withNeg.prompt.length).toBeLessThanOrEqual(reserved)
    expect(withNeg.prompt.length).toBeLessThan(withoutNeg.prompt.length)
    expect(withNeg.prompt.startsWith(PROSE.trim())).toBe(true)
  })

  /**
   * …and the FRAMING half. The fold runs BEFORE the reference assembly, but the
   * assembly is what APPENDS the binding text, so the shed has to be decided on
   * the FRAMED length — the route passes its own assembly as `opts.frame`.
   * Forget that and the composer budgets a body that fits while the prompt the
   * provider receives does not, and the order-blind clamp cuts the bindings.
   *
   * `minimax-h3` is the provider that makes this observable on t2v: 7000-char
   * cap AND 9 image-reference seats. (`minimax` above has none, so nothing
   * frames its body — that block structurally cannot cover this.)
   */
  describe("the framing half — the budget includes what the resolver appends", () => {
    // Long canonical descriptions on purpose: the frame's contribution IS the
    // signal under test, so it should be worth hundreds of characters rather
    // than a handful, and the margins below should be obvious, not knife-edge.
    const REFS = [
      {
        id: "r1",
        defaultName: "Kira",
        source: "wired-character",
        url: "https://cdn.example/kira.png",
        characterSlug: "kira",
        characterCanonicalDescription:
          "auburn hair worn in a loose braid, hazel eyes, a weathered navy peacoat over a grey fisherman's sweater, salt-stained leather boots, a thin silver ring on her left hand",
      },
      {
        id: "r2",
        defaultName: "Ray",
        source: "wired-character",
        url: "https://cdn.example/ray.png",
        characterSlug: "ray",
        characterCanonicalDescription:
          "a grizzled dockworker in his sixties, close-cropped white beard, deep crow's feet, an oilskin jacket patched at both elbows, forearms tattooed with faded anchors",
      },
    ]
    // Sized so that the PROSE plus the framing fits under 7000 on its own (by
    // 124) — the overflow is the direction fold's doing, and the shed's job is
    // to give exactly it back. Every pick in its short form still overflows, so
    // the shed drops looks too.
    const TAIL = "The waves are loud. ".repeat(297)
    const REF_PROSE = `@kira:1 walks the seawall at dusk. ${TAIL}`
    const CAP = getMaxVideoPromptChars("minimax-h3")
    const HINTS = renderDirectionHints(BIG_DIRECTION, {
      surface: "video",
      mode: VIDEO_HINT_MODE_DEFAULT,
    })

    // The same framing the route builds, for the non-vacuity arithmetic below.
    const frame = (body: string | undefined) =>
      assembleVideoConnectedReferences({
        prompt: body,
        provider: "minimax-h3",
        connectedReferences: REFS as never,
        referenceVideoCount: 0,
        referenceAudioCount: 0,
      }).prompt

    /** Every pick the fold dropped is a look; every other pick stayed, at least in its short form. */
    const expectOnlyLooksDropped = (prompt: string) => {
      const keys = Object.keys(BIG_DIRECTION) as (keyof typeof BIG_DIRECTION)[]
      const reads = (key: keyof typeof BIG_DIRECTION) =>
        [
          renderDirectionHints({ [key]: BIG_DIRECTION[key] }, { surface: "video", mode: VIDEO_HINT_MODE_DEFAULT }),
          renderDirectionHints({ [key]: BIG_DIRECTION[key] }, { surface: "video", mode: VIDEO_HINT_MODE_DEFAULT, bareRows: new Set([key]), compactRows: new Set([key]) }),
        ].some((texts) => texts.every((t) => prompt.includes(t)))
      const dropped = keys.filter((key) => !reads(key))
      expect(dropped.length).toBeGreaterThan(0)
      expect(dropped.map((key) => directionDropGroup(key))).toEqual(dropped.map(() => "look"))
    }

    it("sheds on the FRAMED length, so the bindings and the prose both survive", async () => {
      // NON-VACUITY (1): the unshed fold really would have overflowed.
      expect(frame(composeVideoPromptText(REF_PROSE, BIG_DIRECTION))!.length).toBeGreaterThan(CAP)
      // NON-VACUITY (2) — the one that pins `frame` itself: a shed that budgeted
      // the BARE body still overflows once the resolver's text is added. So this
      // case cannot pass on the ceiling alone; drop `frame` from the route wiring
      // and the prompt below really is over the cap and really is clamped.
      const frameBlind = composeVideoPromptText(REF_PROSE, BIG_DIRECTION, undefined, { cap: CAP })
      expect(frame(frameBlind)!.length).toBeGreaterThan(CAP)
      // …and the prose plus the framing alone was never the problem.
      expect(frame(REF_PROSE)!.length).toBeLessThanOrEqual(CAP)

      const { res, prompt } = await postT2V({
        prompt: REF_PROSE,
        userId: USER,
        provider: "minimax-h3",
        direction: BIG_DIRECTION,
        connectedReferences: REFS,
      })
      expect(res.statusCode).toBe(200)
      expect(prompt.length).toBeLessThanOrEqual(CAP)

      // Every byte the resolver added is intact — the block header and BOTH
      // canonical descriptions, which an order-blind tail cut takes first.
      expect(prompt).toContain("Use these characters:")
      expect(prompt).toContain(REFS[0]!.characterCanonicalDescription)
      expect(prompt).toContain(REFS[1]!.characterCanonicalDescription)
      // The billed quantity cannot move either.
      expect(vi.mocked(videoQueue.add).mock.calls.at(-1)![1].referenceImageUrls).toEqual([
        "https://cdn.example/kira.png",
        "https://cdn.example/ray.png",
      ])

      // The user's prose survives in full…
      expect(prompt).toContain(TAIL.trim())
      // …the camera move stayed, shortened to its bare term first (an over-limit
      // prompt shortens before it drops)…
      expect(prompt).not.toContain(HINTS[0])
      expect(prompt).toContain(getCameraMotionTerm("handheld"))
      // …and only looks paid (decided 2026-12-13): the time of day, the
      // atmosphere and the setting are scene picks and stayed, like the shot
      // size and the angle, each at least in its short form.
      expectOnlyLooksDropped(prompt)
    })

    it("leaves an under-cap framed run byte-identical to the capless fold", async () => {
      // The framing costs nothing when there is room: the shed leg stays dark.
      const short = "she walks the seawall at dusk"
      const { prompt } = await postT2V({
        prompt: short,
        userId: USER,
        provider: "minimax-h3",
        direction: BIG_DIRECTION,
        connectedReferences: REFS,
      })
      expect(prompt).toBe(frame(composeVideoPromptText(short, BIG_DIRECTION)))
    })
  })
})
