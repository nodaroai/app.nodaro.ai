import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks -- hoisted before any route import
// ---------------------------------------------------------------------------

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn().mockReturnValue({
    insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null }) }) }),
  })
  return { supabase: { from: mockFrom } }
})

const queueAdd = vi.fn().mockResolvedValue({ id: "queue-job-1" })
vi.mock("@/lib/queue.js", () => ({
  videoQueue: { add: (...args: unknown[]) => queueAdd(...args) },
  redis: {},
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "u-1", creditsReserved: 1, watermark: false }),
}))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, hasAdmin: () => true,
  speechLengthPricingEnabled: () => false,
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { textToSpeechRoutes } from "../text-to-speech.js"
import { deriveVerifiedTtsProviders } from "../voices.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"

function createApp(): FastifyInstance {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (body?.userId && typeof body.userId === "string") {
      req.userId = body.userId
      req.userRole = undefined
    }
  })
  return app
}

// ═══════════════════════════════════════════════════════════════════════════
// deriveVerifiedTtsProviders — Voice Library model metadata → our providers
// ═══════════════════════════════════════════════════════════════════════════

describe("deriveVerifiedTtsProviders", () => {
  it("returns turbo first when any turbo/flash model is verified", () => {
    expect(deriveVerifiedTtsProviders(["eleven_multilingual_v2", "eleven_turbo_v2_5"]))
      .toEqual(["elevenlabs-turbo", "elevenlabs-multilingual"])
    expect(deriveVerifiedTtsProviders(["eleven_flash_v2_5"])).toEqual(["elevenlabs-turbo"])
  })

  it("returns multilingual only when turbo/flash is NOT verified", () => {
    expect(deriveVerifiedTtsProviders(["eleven_multilingual_v2", "eleven_multilingual_sts_v2"]))
      .toEqual(["elevenlabs-multilingual"])
  })

  it("returns empty for unknown/absent metadata", () => {
    expect(deriveVerifiedTtsProviders([])).toEqual([])
    expect(deriveVerifiedTtsProviders(["eleven_english_sts_v2"])).toEqual([])
  })

  it("returns v3 first when the voice is verified on eleven_v3", () => {
    expect(deriveVerifiedTtsProviders(["eleven_v3"])).toEqual(["elevenlabs-v3"])
  })

  it("puts v3 ahead of turbo/multilingual when the voice is verified on all three", () => {
    expect(deriveVerifiedTtsProviders(["eleven_v3", "eleven_multilingual_v2"]))
      .toEqual(["elevenlabs-v3", "elevenlabs-multilingual"])
    expect(deriveVerifiedTtsProviders(["eleven_multilingual_v2", "eleven_turbo_v2_5", "eleven_v3"]))
      .toEqual(["elevenlabs-v3", "elevenlabs-turbo", "elevenlabs-multilingual"])
  })

  it("does NOT match v3 on turbo/flash/multilingual model ids (exact-substring guard)", () => {
    expect(deriveVerifiedTtsProviders(["eleven_turbo_v2_5"])).toEqual(["elevenlabs-turbo"])
    expect(deriveVerifiedTtsProviders(["eleven_flash_v2_5"])).toEqual(["elevenlabs-turbo"])
    expect(deriveVerifiedTtsProviders(["eleven_multilingual_v2"])).toEqual(["elevenlabs-multilingual"])
  })

  it("v4 and v4 Turbo are verified only by their exact ids, never by another v4 variant", () => {
    expect(deriveVerifiedTtsProviders(["eleven_v4"])).toEqual(["elevenlabs-v4"])
    // The fast v4 is a provider of ours (decided 2026-10-06): its exact id, never Turbo v2.5.
    expect(deriveVerifiedTtsProviders(["eleven_v4_turbo"])).toEqual(["elevenlabs-v4-turbo"])
    expect(deriveVerifiedTtsProviders(["eleven_v4_other"])).toEqual([])
    // (`_hq`, `_exp` and `_turbo_exp` are stand-ins for any other `eleven_v4_…` variant, not observed ids.)
    // Such a variant is neither v4, v4 Turbo nor a v2 model: `eleven_v4_turbo_exp` is not Turbo v2.5 either.
    expect(deriveVerifiedTtsProviders(["eleven_v4_hq", "eleven_v4_exp", "eleven_v4_turbo_exp"])).toEqual([])
    // The family is `eleven_v4` and `eleven_v4_…`; an id that merely starts with those characters is not a v4
    // id and is judged by the old rules.
    expect(deriveVerifiedTtsProviders(["eleven_v40_turbo"])).toEqual(["elevenlabs-turbo"])
  })

  it("puts v4 first, then v3, v4 Turbo, turbo and multilingual, for a voice verified on all of them", () => {
    expect(deriveVerifiedTtsProviders(["eleven_multilingual_v2", "eleven_turbo_v2_5", "eleven_v3", "eleven_v4", "eleven_v4_turbo"]))
      .toEqual(["elevenlabs-v4", "elevenlabs-v3", "elevenlabs-v4-turbo", "elevenlabs-turbo", "elevenlabs-multilingual"])
    // A voice verified for both families keeps every v2-era provider it had, behind the v4 family.
    expect(deriveVerifiedTtsProviders(["eleven_v4", "eleven_v4_turbo", "eleven_multilingual_v2", "eleven_turbo_v2_5"]))
      .toEqual(["elevenlabs-v4", "elevenlabs-v4-turbo", "elevenlabs-turbo", "elevenlabs-multilingual"])
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// POST /v1/text-to-speech — a request never asks for the default-voice
// fallback: a voice the provider does not have fails the job with a clear
// sentence, for a person's request and an agent's alike (decided 2026-12-01)
// ═══════════════════════════════════════════════════════════════════════════

describe("POST /v1/text-to-speech and the default-voice fallback", () => {
  let app: FastifyInstance

  beforeEach(async () => {
    queueAdd.mockClear()
    app = createApp()
    await app.register(textToSpeechRoutes)
    await app.ready()
  })

  /** The payload the route queued for the worker. */
  const queuedPayload = (): Record<string, unknown> => queueAdd.mock.calls.at(-1)![1] as Record<string, unknown>

  it("never asks for it on an agent's request (mcp_client present): no silent voice substitution", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-speech",
      payload: { text: "hi", voice: "Aaa111Bbb222Ccc333Dd", userId: USER_ID, mcp_client: "Claude" },
    })
    expect(res.statusCode).toBe(200)
    expect(queueAdd).toHaveBeenCalledWith("text-to-speech", expect.anything())
    expect(queuedPayload().allowDefaultVoiceFallback).toBeFalsy()
  })

  it("never asks for it on a person's request", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-speech",
      payload: { text: "hi", voice: "Aaa111Bbb222Ccc333Dd", voiceType: "library", userId: USER_ID },
    })
    expect(res.statusCode).toBe(200)
    expect(queueAdd).toHaveBeenCalledWith("text-to-speech", expect.anything())
    expect(queuedPayload().allowDefaultVoiceFallback).toBeFalsy()
  })
})
