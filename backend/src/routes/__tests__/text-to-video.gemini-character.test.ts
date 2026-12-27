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

// Every source clip here is 3 s long, read with no network.
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async () => 3,
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { textToVideoRoutes } from "../text-to-video.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"
import { registerPromptPolicy, clearPromptPolicies } from "../../lib/prompt-policy.js"
import { assembleVideoConnectedReferences } from "../generate-video.js"
import {
  getStylePromptHint,
} from "@nodaro/prompts/pickers"
import {
  composeVideoPromptText,
} from "@nodaro/prompts/assembly"
import {
  renderDirectionHints,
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
// Tests — characterReferences (parity with /v1/generate-video)
// ---------------------------------------------------------------------------

const USER = "00000000-0000-4000-8000-000000000001"
const char = (over: Record<string, unknown> = {}) => ({
  imageUrl: "https://cdn.example/portrait.png",
  description: "A woman with short silver hair and a utility jacket",
  ...over,
})
const post = (payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/v1/text-to-video", payload: { userId: USER, prompt: "she walks", ...payload } })

describe("POST /v1/text-to-video — characterReferences", () => {
  it("gemini: accepts characters, threads them to the queue and records them on input_data", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-t1" }, error: null })
    const characterReferences = [char({ name: "Ava" })]
    const res = await post({ provider: "gemini-omni-video", characterReferences })

    expect(res.statusCode).toBe(200)
    const queuePayload = vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
    expect(queuePayload.characterReferences).toEqual(characterReferences)
    const inserted = mockInsert.mock.calls[0]![0] as { input_data: Record<string, unknown> }
    expect(inserted.input_data.characterReferences).toEqual(characterReferences)
  })

  it("characters + a source video (the face + real-voice probe shape): both reach the queue and input_data", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-t2" }, error: null })
    const characterReferences = [char()]
    const res = await post({
      provider: "gemini-omni-flash",
      characterReferences,
      referenceVideoUrls: ["https://example.com/black-with-voice.mp4"],
    })
    expect(res.statusCode).toBe(200)
    const queuePayload = vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
    expect(queuePayload.characterReferences).toEqual(characterReferences)
    expect(queuePayload.referenceVideoUrls).toEqual(["https://example.com/black-with-voice.mp4"])
    const inserted = mockInsert.mock.calls[0]![0] as { input_data: Record<string, unknown> }
    expect(inserted.input_data.characterReferences).toEqual(characterReferences)
    expect(inserted.input_data.referenceVideoUrls).toEqual(["https://example.com/black-with-voice.mp4"])
  })

  it("the deployment prompt policies see the description (it never joins the prompt) — queued AND recorded text is the policed one", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-t-pol" }, error: null })
    const seen: string[] = []
    registerPromptPolicy({
      id: "test-character-policy",
      apply: (a) => {
        seen.push(a.prompt)
        return { ...a, prompt: a.prompt.includes("[policed]") ? a.prompt : `${a.prompt} [policed]` }
      },
    })
    try {
      const res = await post({ provider: "gemini-omni-video", characterReferences: [char({ name: "Ava" })] })
      expect(res.statusCode).toBe(200)
      expect(seen).toContain("A woman with short silver hair and a utility jacket")
      const queued = (vi.mocked(videoQueue.add).mock.calls[0]![1] as { characterReferences: Array<Record<string, unknown>> }).characterReferences
      expect(queued[0]!.description).toBe("A woman with short silver hair and a utility jacket [policed]")
      expect(queued[0]!.name).toBe("Ava") // a label, never policed
      const inserted = mockInsert.mock.calls[0]![0] as { input_data: { characterReferences: Array<Record<string, unknown>> } }
      expect(inserted.input_data.characterReferences[0]!.description).toBe("A woman with short silver hair and a utility jacket [policed]")
    } finally {
      clearPromptPolicies()
    }
  })

  it("connectedReferences expand into the image budget alongside characters (measured on what ships)", async () => {
    const connectedReferences = Array.from({ length: 5 }, (_, i) => ({
      id: `r${i}`, defaultName: `Ref ${i}`, source: "wired-image", url: `https://example.com/c${i}.png`,
    }))
    const res = await post({
      provider: "gemini-omni-video",
      characterReferences: [char(), char(), char()], // 3 units
      connectedReferences, // 5 images → 8 > 7
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("character_references_quota")
  })

  it("rejects a provider with no character channel with a friendly 400", async () => {
    const res = await post({ provider: "seedance-2", characterReferences: [char()] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("character_references_unsupported")
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("rejects more characters than the widest provider cap at the schema, and a 4th on Gemini Omni at its own cap", async () => {
    // The wire ceiling is the widest declared cap (Kling 4.0: 7).
    const overWire = await post({ provider: "gemini-omni-video", characterReferences: Array.from({ length: 8 }, () => char()) })
    expect(overWire.statusCode).toBe(400)
    expect(overWire.json().error.code).toBe("validation_error")
    const overGemini = await post({ provider: "gemini-omni-video", characterReferences: [char(), char(), char(), char()] })
    expect(overGemini.statusCode).toBe(400)
    expect(overGemini.json().error.code).toBe("character_references_over_limit")
  })

  it("enforces the shared 7-unit budget", async () => {
    const res = await post({
      provider: "gemini-omni-video",
      characterReferences: [char(), char(), char()], // 3
      referenceVideoUrls: ["https://example.com/v.mp4"], // 2
      referenceImageUrls: ["https://example.com/r1.png", "https://example.com/r2.png", "https://example.com/r3.png"], // 3 → 8
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("character_references_quota")
  })

  it("without characterReferences nothing changes (no key on the queue payload)", async () => {
    mockJobInsert({ data: { id: "job-t3" }, error: null })
    const res = await post({ provider: "gemini-omni-video" })
    expect(res.statusCode).toBe(200)
    expect((vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>).characterReferences).toBeUndefined()
  })
})

describe("/v1/text-to-video — character voice persona", () => {
  const voice = { preset: "kore", description: "warm, unhurried", exampleLine: "Hello there" }

  it("threads a voiced character to the queue payload and records it on input_data", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-v1" }, error: null })
    const characterReferences = [char({ name: "Ava", voice }), char({ imageUrl: "https://cdn.example/other.png", voice: { preset: "puck" } })]
    const res = await post({ provider: "gemini-omni-video", characterReferences })
    expect(res.statusCode).toBe(200)
    const queuePayload = vi.mocked(videoQueue.add).mock.calls[0]![1] as { characterReferences: Array<Record<string, unknown>> }
    expect(queuePayload.characterReferences).toEqual(characterReferences)
    const inserted = mockInsert.mock.calls[0]![0] as { input_data: { characterReferences: Array<Record<string, unknown>> } }
    expect(inserted.input_data.characterReferences).toEqual(characterReferences)
  })

  it("rejects an unknown preset and unknown voice keys at the schema", async () => {
    for (const bad of [{ preset: "morgan" }, { description: "no preset" }, { preset: "kore", audio_id: "x" }, { preset: "kore", exampleLine: "x".repeat(121) }]) {
      const res = await post({ provider: "gemini-omni-video", characterReferences: [char({ voice: bad })] })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    }
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("a model with no character channel answers 'unsupported' for a voiced character (the voice never drops silently)", async () => {
    const res = await post({ provider: "seedance-2", imageUrl: "https://example.com/i.png", characterReferences: [char({ voice })] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("character_references_unsupported")
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("the voice DESCRIPTION goes through the deployment prompt policies (queued and recorded), the example line does not", async () => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-v-pol" }, error: null })
    const seen: string[] = []
    registerPromptPolicy({
      id: "test-voice-policy",
      apply: (a) => {
        seen.push(a.prompt)
        return { ...a, prompt: a.prompt.includes("[policed]") ? a.prompt : `${a.prompt} [policed]` }
      },
    })
    try {
      const res = await post({ provider: "gemini-omni-video", characterReferences: [char({ voice })] })
      expect(res.statusCode).toBe(200)
      expect(seen).toContain("warm, unhurried")
      const queued = (vi.mocked(videoQueue.add).mock.calls[0]![1] as { characterReferences: Array<{ voice: Record<string, unknown> }> }).characterReferences
      expect(queued[0]!.voice).toEqual({ preset: "kore", description: "warm, unhurried [policed]", exampleLine: "Hello there" })
      const inserted = mockInsert.mock.calls[0]![0] as { input_data: { characterReferences: Array<{ voice: Record<string, unknown> }> } }
      expect(inserted.input_data.characterReferences[0]!.voice.description).toBe("warm, unhurried [policed]")
    } finally {
      clearPromptPolicies()
    }
  })
})

describe("POST /v1/text-to-video — a character seated in the reference images counts once (one-budget models)", () => {
  // The editor's text-to-video Run seats a wired character's portrait in
  // referenceImageUrls AND sends the character in characterReferences; the
  // provider runner turns that seat into the subject, so it is ONE material —
  // the count /v1/generate-video already makes.
  const portrait = (i: number) => `https://cdn.example/char${i}.png`
  const subject = (i: number) => char({ name: `C${i}`, imageUrl: portrait(i), extraImageUrls: [`https://cdn.example/char${i}-b.png`] })
  const shape = (provider: string, plainRefs: number) => ({
    provider,
    audioSoundtrack: false,
    characterReferences: [subject(1), subject(2), subject(3)],
    referenceImageUrls: [portrait(1), portrait(2), portrait(3), ...Array.from({ length: plainRefs }, (_, i) => `https://cdn.example/ref${i}.png`)],
    referenceVideoUrls: Array.from({ length: 5 }, (_, i) => `https://cdn.example/v${i}.mp4`),
  })

  it("6 reference images + 3 characters (their portraits seated too) + 5 videos is 14 materials, not 17", async () => {
    mockJobInsert({ data: { id: "job-seat-1" }, error: null })
    for (const provider of ["kling-4", "kling-4-flash"]) {
      const res = await post(shape(provider, 6))
      expect(res.statusCode, `${provider}: ${res.body}`).toBe(200)
    }
  })

  it("a real 16th material is still refused", async () => {
    // 3 seated + 8 plain images + 5 videos = 16.
    const res = await post(shape("kling-4", 8))
    expect(res.statusCode).toBe(400)
  })
})

describe("POST /v1/text-to-video — characterReferences on Gemini Omni Flash 1.2 (decided 2026-11-17)", () => {
  const P = "gemini-omni-flash-1-2"

  it.each([1, 2])("accepts %i character(s) and threads them to the queue and input_data", async (n) => {
    const { mockInsert } = mockJobInsert({ data: { id: `job-12-${n}` }, error: null })
    const characterReferences = Array.from({ length: n }, (_, i) => char({ name: `C${i}` }))
    const res = await post({ provider: P, characterReferences })
    expect(res.statusCode).toBe(200)
    expect((vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>).characterReferences).toEqual(characterReferences)
    expect((mockInsert.mock.calls[0]![0] as { input_data: Record<string, unknown> }).input_data.characterReferences).toEqual(characterReferences)
  })

  it("characters take no image slot: 6 reference images and 2 characters pass", async () => {
    mockJobInsert({ data: { id: "job-12-r" }, error: null })
    const res = await post({
      provider: P,
      characterReferences: [char(), char()],
      referenceImageUrls: Array.from({ length: 6 }, (_, i) => `https://example.com/r${i}.png`),
    })
    expect(res.statusCode).toBe(200)
  })

  it("a third character answers 400 character_references_over_limit before any job row", async () => {
    const res = await post({ provider: P, characterReferences: [char(), char(), char()] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("character_references_over_limit")
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("a pinned voice answers 400 character_voice_unsupported", async () => {
    const res = await post({ provider: P, characterReferences: [char({ voice: { preset: "kore" } })] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("character_voice_unsupported")
    expect(videoQueue.add).not.toHaveBeenCalled()
  })
})

// The image lane's rule (generate-video.gemini.test.ts): one source clip, and 7
// input places between the pictures and that clip, which takes 2.
describe("POST /v1/text-to-video: more inputs than a Gemini Omni run takes", () => {
  const CLIP = "https://example.com/v.mp4"
  const pictures = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/p${i + 1}.png`)

  it.each([
    ["gemini-omni-video", { referenceImageUrls: pictures(9) }, "takes at most 7 reference images; this request sends 9. Remove 2."],
    // This lane sends no start frame and builds no list from a prompt that names a picture.
    ["gemini-omni-video", { referenceImageUrls: pictures(9), imageUrl: "https://example.com/i.png", prompt: "{image:1} walks in" }, "takes at most 7 reference images"],
    ["gemini-omni-flash", { referenceImageUrls: pictures(6), referenceVideoUrls: [CLIP] }, "takes at most 5 reference images beside a source video"],
    ["gemini-omni-video", { connectedReferences: pictures(9).map((url, i) => ({ id: `r${i}`, defaultName: `Ref ${i}`, source: "wired-image", url })), referenceVideoUrls: [CLIP] }, "this request sends 9. Remove 4."],
    ["gemini-omni-video", { referenceVideoUrls: [CLIP, "https://example.com/v2.mp4"] }, "takes at most 1 reference video"],
    ["gemini-omni-flash-1-2", { referenceVideoUrls: [CLIP, "https://example.com/v2.mp4"] }, "takes at most 1 reference video"],
  ])("%s with %j is refused before a job is made", async (provider, inputs, sentence) => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-t4" }, error: null })
    const res = await post({ provider, ...inputs })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "too_many_references", message: expect.stringContaining(sentence) })
    expect(mockInsert).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it.each([
    ["7 pictures", { provider: "gemini-omni-video", referenceImageUrls: pictures(7) }],
    ["5 pictures and a source clip", { provider: "gemini-omni-flash", referenceImageUrls: pictures(5), referenceVideoUrls: [CLIP] }],
    ["9 pictures on Flash 1.2", { provider: "gemini-omni-flash-1-2", referenceImageUrls: pictures(9) }],
    ["9 connected pictures", { provider: "gemini-omni-video", connectedReferences: pictures(9).map((url, i) => ({ id: `r${i}`, defaultName: `Ref ${i}`, source: "wired-image", url })) }],
  ])("%s runs", async (_name, body) => {
    mockJobInsert({ data: { id: "job-t5" }, error: null })
    const res = await post(body)
    expect(res.statusCode, res.body).toBe(200)
    expect(videoQueue.add).toHaveBeenCalledTimes(1)
  })
})
