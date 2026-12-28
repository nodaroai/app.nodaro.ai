import { describe, it, expect, vi, beforeEach, afterEach, expectTypeOf } from "vitest"
import { klingImage4Subjects } from "../../lib/kling-image-4-subjects.js"
import { parseGenerateImageRequest } from "../generate-image-body.js"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import type { z } from "zod"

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
    CHARACTER_LORA_ROUTING_ENABLED: true,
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

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import {
  generateImageRoutes,
  generateImageBody,
  connectedReferenceSchema,
  resolveImageCreditIdentifier,
} from "../generate-image.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { imageCreditIdentifierFor } from "../generate-image-credit-id.js"
import { FLUX_LORA_CHARACTER_MODEL_ID, IMAGE_ASPECT_RATIO_VALUES, IMAGE_GEN_PROVIDERS, MAX_REQUEST_IMAGE_LIMIT, PROMPT_HARD_CEILING, T2I_TO_I2I_VARIANT, getMaxImagePromptChars } from "@nodaro/shared/models"
import { resolveNormalizedImageGen } from "@nodaro/shared/credits"
import type { ConnectedReference } from "@nodaro/shared/types"
import { assembleImageInput } from "@nodaro/prompts/assembly"
import { buildMoodHints, getFramingPromptHint, getStylePromptHint, getStylingPromptHint } from "@nodaro/prompts/pickers"
import { getPersonPromptHint } from "@nodaro/prompts/person"
import { REFERENCE_RULES, REFERENCE_RULES_MULTI_PERSON } from "@nodaro/prompts/doctrine"
import { registerPromptPolicy, clearPromptPolicies } from "../../lib/prompt-policy.js"

// ---------------------------------------------------------------------------
// aspectRatio enum must cover every provider's catalog ratios. Wan 2.7 /
// Wan 2.7 Pro expose ultra-wide 8:1 and 1:8 in the picker (the per-provider
// fail-safe useEffect deliberately keeps them because they're valid catalog
// values); the route Zod enum omitted them, so selecting either 400'd at
// generate time. Guard the specific gap + the common ratios.
// ---------------------------------------------------------------------------
describe("generateImageBody aspectRatio enum", () => {
  const aspectRatioEnum = new Set(
    (generateImageBody.shape.aspectRatio.unwrap() as { options: readonly string[] }).options,
  )

  it("includes Wan 2.7 ultra-wide ratios 8:1 and 1:8", () => {
    expect(aspectRatioEnum.has("8:1")).toBe(true)
    expect(aspectRatioEnum.has("1:8")).toBe(true)
  })

  it("still accepts the common aspect ratios", () => {
    for (const r of ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "21:9"]) {
      expect(aspectRatioEnum.has(r), `missing ${r}`).toBe(true)
    }
  })

  // The tuple is the ONE ratio vocabulary all three image routes share, and a
  // catalog test asserts it is a superset of every image model's declared
  // ratios. A private copy here would silently drift out from under that
  // guarantee — the exact shape of the bug that shipped twice.
  it("declares the SHARED image ratio vocabulary, not a private copy", () => {
    const options = (generateImageBody.shape.aspectRatio.unwrap() as { options: readonly string[] }).options
    expect([...options]).toEqual([...IMAGE_ASPECT_RATIO_VALUES])
  })
})

describe("generateImageBody prompt length cap", () => {
  it("accepts up to the PROMPT_HARD_CEILING and rejects past it", () => {
    // The route is a GENEROUS ceiling, NOT a per-model reject — the prompt
    // assembler truncates to the provider's verified cap
    // (getMaxImagePromptChars; e.g. seedream 3000, nano-banana-2 20000) and the
    // editor warns first (warn-don't-block). So a 5001-char prompt for a
    // 20000-capable model must NOT be rejected at the route.
    //
    // Bounds come from the CONSTANT, not literals: the ceiling tracks the
    // largest verified per-model cap and moves whenever a model with a longer
    // prompt window ships (20000 -> 30000 for seedance-2-5).
    expect(generateImageBody.safeParse({ prompt: "a".repeat(5001) }).success).toBe(true)
    expect(generateImageBody.safeParse({ prompt: "a".repeat(PROMPT_HARD_CEILING) }).success).toBe(true)
    expect(generateImageBody.safeParse({ prompt: "a".repeat(PROMPT_HARD_CEILING + 1) }).success).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Drift guard for the hand-mirrored `connectedReferenceSchema` (WI-1b).
//
// The route's `connectedReferenceSchema` hand-mirrors the ~21-field shared
// `ConnectedReference`. The ENUMS are derived from the catalog (can't drift),
// but the FIELD SET is hand-typed — and Zod `.object()` is non-strict, so a NEW
// optional field added to `ConnectedReference` would be SILENTLY STRIPPED here
// (the structured-mode prompt builder would never see it) with no failing test.
//
// This is a COMPILE-TIME assertion: `tsc --noEmit` fails if the schema's
// inferred key set diverges from `ConnectedReference`'s in EITHER direction
// (missing field OR extra field). `readonly` modifiers differ between the two
// (the shared type marks most fields `readonly`, Zod's inference does not), so
// we compare KEY SETS rather than full structural types — that's the part the
// hand-mirror can actually get wrong. See the field-set note in
// `lib/connected-reference-schema.ts` (the canonical mirror, now shared with
// generate-video — the hand-mirror was extracted there in #3673).
// ---------------------------------------------------------------------------
describe("connectedReferenceSchema mirrors ConnectedReference (key-set drift guard)", () => {
  type SchemaKeys = keyof z.infer<typeof connectedReferenceSchema>
  type TypeKeys = keyof ConnectedReference
  // `Exclude<A, B>` is `never` iff every member of A is in B. Asserting it both
  // ways pins the key sets to be EQUAL — a missing field trips one direction,
  // an extra field trips the other. If either resolves to a non-`never` key,
  // `expectTypeOf<never>().toEqualTypeOf<...>()` fails at compile time.
  type MissingFromSchema = Exclude<TypeKeys, SchemaKeys>
  type ExtraInSchema = Exclude<SchemaKeys, TypeKeys>

  it("has no field present in ConnectedReference but missing from the schema", () => {
    expectTypeOf<MissingFromSchema>().toEqualTypeOf<never>()
  })

  it("has no field present in the schema but missing from ConnectedReference", () => {
    expectTypeOf<ExtraInSchema>().toEqualTypeOf<never>()
  })

  // Runtime smoke: the two key sets are the same SIZE (catches a duplicate /
  // typo'd key that the type-level Exclude would still see as a member of one
  // side). The schema's runtime `.shape` is the source for its key count.
  it("has the same number of keys in the schema as in ConnectedReference (runtime cross-check)", () => {
    // A fully-populated ConnectedReference: TS forces EXACTLY the type's keys
    // (excess-property + missing-property both error), so its key count is the
    // authoritative `ConnectedReference` field count without runtime reflection.
    const sample: Record<keyof ConnectedReference, true> = {
      id: true,
      defaultName: true,
      source: true,
      description: true,
      url: true,
      characterSlug: true,
      variantSlug: true,
      bucket: true,
      characterCanonicalDescription: true,
      elementInjection: true,
      locationCanonicalDescription: true,
      locationSlug: true,
      locationVariantBucket: true,
      locationVariantSlug: true,
      locationVariantDisplayName: true,
      locationReferencePhotoKind: true,
      variantDescription: true,
      variantDisplayName: true,
      defaultUsageMode: true,
      defaultRole: true,
      isExtraRef: true,
      loraReplicateVersion: true,
      loraTriggerWord: true,
      loraTrainingStatus: true,
      identityLock: true,
      descriptionOverride: true,
    }
    expect(Object.keys(connectedReferenceSchema.shape).sort()).toEqual(
      Object.keys(sample).sort(),
    )
  })
})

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
    await generateImageRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Shared mock builder: wires a chainable
//   supabase.from("characters").select().eq().eq().is().single()
// stub paired with a chainable
//   supabase.from("jobs").insert().select().single()
// stub. Both the identity-injection tests and the _internalLora spoof tests
// hit the same .select().eq().eq().is().single() shape, so they share this.
// ---------------------------------------------------------------------------

function setupSupabaseMock(opts: {
  charRow?: Record<string, unknown> | null
  charError?: { code?: string } | null
}) {
  const charSingle = vi.fn().mockResolvedValue({
    data: opts.charRow ?? null,
    error: opts.charError ?? null,
  })
  const charIs = vi.fn().mockReturnValue({ single: charSingle })
  const charEq2 = vi.fn().mockReturnValue({ is: charIs })
  const charEq1 = vi.fn().mockReturnValue({ eq: charEq2 })
  const charSelect = vi.fn().mockReturnValue({ eq: charEq1 })

  const jobSingle = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
  const jobSelect = vi.fn().mockReturnValue({ single: jobSingle })
  const jobInsert = vi.fn().mockReturnValue({ select: jobSelect })

  const fromMock = vi.mocked(supabase.from)
  fromMock.mockImplementation((table: string) => {
    if (table === "characters") return { select: charSelect } as never
    if (table === "jobs") return { insert: jobInsert } as never
    return {} as never
  })
  return { charSelect, charEq1, charEq2, charIs, charSingle, jobInsert, fromMock }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /v1/generate-image", () => {
  it("returns 400 when prompt is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: { userId: "00000000-0000-4000-8000-000000000001" },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  it("returns 401 when userId is not provided", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: { prompt: "a beautiful sunset" },
    })

    expect(res.statusCode).toBe(401)
    const body = res.json()
    expect(body.error.code).toBe("unauthorized")
  })

  it("creates a job and enqueues it on valid request", async () => {
    // Mock supabase.from("jobs").insert().select().single() chain
    const mockSingle = vi.fn().mockResolvedValue({
      data: { id: "job-1" },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({ insert: mockInsert } as never)

    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: {
        prompt: "a beautiful sunset",
        userId: "00000000-0000-4000-8000-000000000001",
        provider: "nano-banana",
      },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobId).toBe("job-1")

    // Verify supabase was called to insert the job
    expect(mockFrom).toHaveBeenCalledWith("jobs")
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "00000000-0000-4000-8000-000000000001",
        status: "pending",
        input_data: expect.objectContaining({
          prompt: "a beautiful sunset",
          provider: "nano-banana",
          type: "generate-image",
        }),
      })
    )

    // Verify job was enqueued
    expect(videoQueue.add).toHaveBeenCalledWith(
      "generate-image",
      expect.objectContaining({
        jobId: "job-1",
        prompt: "a beautiful sunset",
        provider: "nano-banana",
      })
    )
  })

  describe("PromptPolicy (B4b)", () => {
    afterEach(() => clearPromptPolicies())

    it("applies a registered PromptPolicy to the final image prompt (legacy path)", async () => {
      registerPromptPolicy({
        id: "test-suffix",
        apply: (a) => (a.kind === "image" ? { ...a, prompt: `${a.prompt} SUFFIX` } : a),
      })
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a red car",
          userId: "00000000-0000-4000-8000-000000000001",
          provider: "nano-banana",
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      expect(queued.prompt).toBe("a red car SUFFIX")
    })

    it("is byte-identical to today when no PromptPolicy is registered", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a red car",
          userId: "00000000-0000-4000-8000-000000000001",
          provider: "nano-banana",
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      expect(queued.prompt).toBe("a red car")
    })
  })

  describe("pre & post text (promptPrefix / promptSuffix) and origin", () => {
    afterEach(() => clearPromptPolicies())

    function captureInsert() {
      const mockSingle = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
      const mockInsert = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: mockSingle }) })
      vi.mocked(supabase.from).mockReturnValue({ insert: mockInsert } as never)
      return mockInsert
    }

    it("wraps the prompt once, before the prompt policies see it", async () => {
      registerPromptPolicy({
        id: "test-suffix",
        apply: (a) => (a.kind === "image" ? { ...a, prompt: `${a.prompt} SUFFIX` } : a),
      })
      const mockInsert = captureInsert()
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a red car",
          promptPrefix: "Cinematic shot:",
          promptSuffix: "Soft light.",
          origin: "create-image",
          userId: "00000000-0000-4000-8000-000000000001",
          provider: "nano-banana",
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      expect(queued.prompt).toBe("Cinematic shot: a red car Soft light. SUFFIX")

      // input_data keeps the wrapped prompt alone: re-sending it cannot wrap twice.
      const row = mockInsert.mock.calls[0][0] as { input_data: Record<string, unknown> }
      expect(row.input_data.promptPrefix).toBeUndefined()
      expect(row.input_data.promptSuffix).toBeUndefined()
      expect(row.input_data.origin).toBe("create-image")
    })

    it("refuses a prompt that its pre/post text pushes past the ceiling", async () => {
      captureInsert()
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "x".repeat(PROMPT_HARD_CEILING),
          promptSuffix: "more",
          userId: "00000000-0000-4000-8000-000000000001",
          provider: "nano-banana",
        },
      })
      expect(res.statusCode).toBe(400)
      expect(videoQueue.add).not.toHaveBeenCalled()
    })

    it("rejects an origin that is not a slug", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: { prompt: "a red car", origin: "Create Image", userId: "00000000-0000-4000-8000-000000000001" },
      })
      expect(res.statusCode).toBe(400)
    })
  })

  it("returns 500 when job insert fails", async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "DB connection failed" },
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({ insert: mockInsert } as never)

    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: {
        prompt: "a beautiful sunset",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body.error.code).toBe("internal_error")
  })

  // -------------------------------------------------------------------------
  // Robustness: a non-object JSON body (literal `null`, or a scalar) must NOT
  // crash the preHandler. This route has no Fastify body schema, so `req.body`
  // can legitimately be `null`/`"x"`/`42`. Before the `isStructuredImageMode`
  // null-guard, `body.connectedReferences` threw a TypeError inside the
  // (try/catch-less) preHandler → 500; the guard makes it fall through to the
  // flat-ref path so the handler's `safeParse(null)` returns a clean 400.
  // -------------------------------------------------------------------------
  it.each([
    ["null", null],
    ["a scalar string", "x"],
    ["a scalar number", 42],
  ])("returns 400 (not 500) when the request body is %s", async (_label, payload) => {
    setupSupabaseMock({})
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(payload),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    // The preHandler reached the flat path (no throw), and no work was enqueued.
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // Identity injection — injectCharacterContext + attachToCharacterId append
  // the character's canonical_description + an identity-preserve suffix to
  // the prompt that gets sent to the worker. Default off (no DB lookup, no
  // prompt mutation, no characters table query).
  // -------------------------------------------------------------------------

  describe("identity injection (injectCharacterContext)", () => {
    const CHARACTER_ID = "00000000-0000-4000-8000-0000000000aa"
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    it("does NOT query characters when injectCharacterContext is omitted (default off)", async () => {
      const { fromMock } = setupSupabaseMock({ charRow: { canonical_description: "ignored", description: null, name: "Kira" } })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: { prompt: "a portrait", userId: VALID_UUID },
      })

      expect(res.statusCode).toBe(200)
      const tablesQueried = fromMock.mock.calls.map((c) => c[0])
      expect(tablesQueried).not.toContain("characters")
      // Prompt stays untouched.
      const queuedPayload = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      expect(queuedPayload.prompt).toBe("a portrait")
    })

    it("does NOT query characters when injectCharacterContext=true but attachToCharacterId is absent", async () => {
      const { fromMock } = setupSupabaseMock({ charRow: { canonical_description: "ignored", description: null, name: "Kira" } })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: VALID_UUID,
          injectCharacterContext: true,
        },
      })

      expect(res.statusCode).toBe(200)
      const tablesQueried = fromMock.mock.calls.map((c) => c[0])
      expect(tablesQueried).not.toContain("characters")
    })

    it("appends canonical_description + identity-preserve suffix to the worker prompt", async () => {
      setupSupabaseMock({
        charRow: {
          canonical_description: "A woman in her late 20s with shoulder-length auburn hair, warm hazel eyes, fair skin with light freckles.",
          description: null,
          name: "Kira",
        },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "standing in a sunlit garden",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: CHARACTER_ID,
        },
      })

      expect(res.statusCode).toBe(200)
      const queuedPayload = vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>
      const queuedPrompt = queuedPayload.prompt as string
      expect(queuedPrompt).toContain("standing in a sunlit garden")
      expect(queuedPrompt).toContain("warm hazel eyes")
      expect(queuedPrompt).toContain("auburn hair")
      expect(queuedPrompt).toContain("same person")
    })

    it("falls back to description when canonical_description is empty", async () => {
      setupSupabaseMock({
        charRow: {
          canonical_description: "",
          description: "Tall older man with kind eyes and a deep voice.",
          name: "Aldric",
        },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "sitting by the fire",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: CHARACTER_ID,
        },
      })

      expect(res.statusCode).toBe(200)
      const queuedPrompt = (vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>).prompt as string
      expect(queuedPrompt).toContain("Tall older man with kind eyes")
    })

    it("does NOT inject when both canonical_description and description are empty (skip name-only)", async () => {
      setupSupabaseMock({
        charRow: { canonical_description: "", description: null, name: "Kira" },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: CHARACTER_ID,
        },
      })

      expect(res.statusCode).toBe(200)
      const queuedPrompt = (vi.mocked(videoQueue.add).mock.calls[0][1] as Record<string, unknown>).prompt as string
      // No identity-preserve suffix — pure passthrough.
      expect(queuedPrompt).toBe("a portrait")
      expect(queuedPrompt).not.toContain("same person")
    })

    it("scopes the characters lookup by user_id (defense in depth IDOR)", async () => {
      const { charEq1, charEq2, charIs } = setupSupabaseMock({
        charRow: { canonical_description: "ignored", description: null, name: "Kira" },
      })

      await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: VALID_UUID,
          injectCharacterContext: true,
          attachToCharacterId: CHARACTER_ID,
        },
      })

      expect(charEq1).toHaveBeenCalledWith("id", CHARACTER_ID)
      expect(charEq2).toHaveBeenCalledWith("user_id", VALID_UUID)
      expect(charIs).toHaveBeenCalledWith("deleted_at", null)
    })
  })

  // Regression net for PR #2474, which moved _internalLora resolution from a
  // raw Replicate version hash (spoofable) to a server-side characterId
  // lookup scoped by (id, user_id). These tests pin the ownership check.
  describe("_internalLora cross-user spoof guard", () => {
    const VICTIM_USER_ID = "00000000-0000-4000-8000-0000000000aa"
    const VICTIM_CHARACTER_ID = "00000000-0000-4000-8000-0000000000bb"
    const ATTACKER_USER_ID = "00000000-0000-4000-8000-0000000000cc"

    it("returns 400 character_not_trained when characterId belongs to a different user", async () => {
      // Foreign-owned characterId: (id, user_id) filter matches no row.
      const { charEq1, charEq2, jobInsert } = setupSupabaseMock({ charRow: null })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: ATTACKER_USER_ID,
          provider: FLUX_LORA_CHARACTER_MODEL_ID,
          _internalLora: { characterId: VICTIM_CHARACTER_ID },
        },
      })

      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("character_not_trained")
      expect(charEq1).toHaveBeenCalledWith("id", VICTIM_CHARACTER_ID)
      expect(charEq2).toHaveBeenCalledWith("user_id", ATTACKER_USER_ID)
      expect(charEq2).not.toHaveBeenCalledWith("user_id", VICTIM_USER_ID)
      expect(jobInsert).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
    })

    it("returns 400 character_not_trained when character exists but lora_training_status != 'succeeded'", async () => {
      // Same-user characterId, but the LoRA hasn't finished training yet.
      const { jobInsert } = setupSupabaseMock({
        charRow: {
          lora_replicate_version: "v_in_progress",
          lora_trigger_word: "TOK_kira",
          lora_training_status: "training",
        },
      })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: VICTIM_USER_ID,
          provider: FLUX_LORA_CHARACTER_MODEL_ID,
          _internalLora: { characterId: VICTIM_CHARACTER_ID },
        },
      })

      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("character_not_trained")
      expect(jobInsert).not.toHaveBeenCalled()
    })
  })

  // Regression net for the flux-2-max underbilling bug: the preHandler check
  // and the handler reservation MUST resolve to the same modelIdentifier.
  // Previously the handler dropped the refCount arg, so the preHandler verified
  // the user could afford e.g. `flux-2-max:4ref` (10cr) but the reservation
  // debited the bare `flux-2-max` row (3cr) — 7cr free per generation.
  describe("flux-2-max reservation identifier parity", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    it("reserves at `flux-2-max:1MP:0ref` when no refs are attached", async () => {
      setupSupabaseMock({})

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "lone subject",
          userId: VALID_UUID,
          provider: "flux-2-max",
        },
      })

      expect(res.statusCode).toBe(200)
      const reserveMock = vi.mocked(reserveCreditsForJob)
      expect(reserveMock).toHaveBeenCalledTimes(1)
      // 4th arg is the modelIdentifier.
      expect(reserveMock.mock.calls[0][3]).toBe("flux-2-max:1MP:0ref")
    })

    it.each([1, 2, 4, 8])(
      "reserves at composite `flux-2-max:1MP:Nref` when %d refs are attached",
      async (n) => {
        setupSupabaseMock({})
        const refs = Array.from({ length: n }, (_, i) => `https://r2.nodaro.ai/ref-${i}.png`)

        const res = await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: {
            prompt: "subject with refs",
            userId: VALID_UUID,
            provider: "flux-2-max",
            referenceImageUrls: refs,
          },
        })

        expect(res.statusCode).toBe(200)
        const reserveMock = vi.mocked(reserveCreditsForJob)
        expect(reserveMock.mock.calls.at(-1)?.[3]).toBe(`flux-2-max:1MP:${n}ref`)
      },
    )
  })

  describe("reference auto-swap to i2i (triggered by attached refs, no marker)", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    it("routes a swap-map T2I provider to its i2i sibling when refs are attached + a PLAIN prompt", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "make it night", // plain — NO "Use these references…" marker
          userId: VALID_UUID,
          provider: "seedream-5-lite",
          referenceImageUrls: ["https://r2.nodaro.ai/frame.png"],
        },
      })
      expect(res.statusCode).toBe(200)
      const reserveMock = vi.mocked(reserveCreditsForJob)
      // The bare T2I endpoint ignores refs; the route auto-routes to the i2i sibling.
      expect(reserveMock.mock.calls.at(-1)?.[3]).toContain("seedream-5-lite-i2i")
    })

    it("does NOT swap when no refs are attached", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: { prompt: "a city", userId: VALID_UUID, provider: "seedream-5-lite" },
      })
      expect(res.statusCode).toBe(200)
      const reserveMock = vi.mocked(reserveCreditsForJob)
      expect(reserveMock.mock.calls.at(-1)?.[3]).not.toContain("i2i")
    })
  })

  // ─── MP resolution Zod acceptance (TASK 7) ────────────────────────────────
  describe("resolution: MP values accepted by Zod", () => {
    it("accepts resolution '2 MP' for provider flux-2-max (returns 200)", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a landscape",
          userId: "00000000-0000-4000-8000-000000000001",
          provider: "flux-2-max",
          resolution: "2 MP",
        },
      })
      // Zod should accept "2 MP"; the route should return 200 (not 400).
      expect(res.statusCode).toBe(200)
    })

    it("accepts all MP resolution tiers in generateImageBody schema", () => {
      for (const mp of ["0.5 MP", "1 MP", "2 MP", "4 MP"]) {
        const result = generateImageBody.safeParse({
          prompt: "test",
          resolution: mp,
        })
        expect(result.success, `resolution "${mp}" should be valid`).toBe(true)
      }
    })
  })

  // ─── WI-1b: structured inputs + server-side assembly ──────────────────────
  // The route now ALSO accepts the structured inputs a thin client (Studio /
  // MCP) sends — `connectedReferences` / `direction` / `structured` — and
  // assembles them server-side via the shared `assembleImageInput`. These
  // tests pin: (1) the old pre-assembled shape is byte-identical (non-breaking),
  // (2) structured inputs assemble to the same prompt/refs `assembleImageInput`
  // produces, (3) the billed identifier prices on the ASSEMBLED ref count
  // (parity with the flat path), (4) an assembly that yields an empty prompt → 400.
  describe("WI-1b structured inputs", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    /** The bare list bound's answer, as `formatZodError` writes it. */
    const LIST_BOUND = (path: string, max: number) => ({
      code: "validation_error",
      message: `${path}: Too big: expected array to have <=${max} items`,
      issues: [{ path, message: `Too big: expected array to have <=${max} items` }],
    })
    /** The answer a model held to the default limit always got past 14 entries. */
    const LIST_BOUND_14 = (path: string) => LIST_BOUND(path, 14)

    function mkManualRefs(n: number) {
      return Array.from({ length: n }, (_, i) => ({
        id: `m${i}`,
        defaultName: `ref${i}`,
        source: "manual" as const,
        url: `https://r2.nodaro.ai/cref-${i}.png`,
      }))
    }

    // ── Non-breaking: OLD shape produces a byte-identical queued job ──────────
    it("is byte-identical for the OLD pre-assembled shape (no structured fields)", async () => {
      setupSupabaseMock({})
      const oldShapePayload = {
        prompt: "a beautiful sunset",
        userId: VALID_UUID,
        provider: "nano-banana",
        negativePrompt: "blurry",
        referenceImageUrls: ["https://r2.nodaro.ai/ref-a.png", "https://r2.nodaro.ai/ref-b.png"],
      }

      const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: oldShapePayload })
      expect(res.statusCode).toBe(200)

      // Queued payload must carry the prompt + refs + negativePrompt VERBATIM —
      // no assembly ran (structured fields absent), so the route is unchanged.
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toBe("a beautiful sunset")
      expect(queued.referenceImageUrls).toEqual([
        "https://r2.nodaro.ai/ref-a.png",
        "https://r2.nodaro.ai/ref-b.png",
      ])
      // Flat path: the raw negative prompt rides its own channel unchanged.
      expect(queued.negativePrompt).toBe("blurry")
      expect(queued.provider).toBe("nano-banana")

      // Reservation identifier unchanged (nano-banana has no ref-count pricing).
      expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]).toBe("nano-banana")
    })

    describe("how many input images a request may carry", () => {
      const post = (provider: string, references: number, extra: Record<string, unknown> = {}) =>
        app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: {
            prompt: "a teapot",
            userId: VALID_UUID,
            provider,
            referenceImageUrls: Array.from({ length: references }, (_, i) => `https://r2.nodaro.ai/ref-${i}.png`),
            ...extra,
          },
        })

      it("GPT Image 2.6 Flare and Sunburst take 16", async () => {
        for (const provider of ["gpt-image-2-6-flare", "gpt-image-2-6-sunburst"]) {
          setupSupabaseMock({})
          expect((await post(provider, 16)).statusCode, provider).toBe(200)
        }
      })

      it("a base image counts: 16 references and a base is one too many", async () => {
        const res = await post("gpt-image-2-6-flare", 16, { baseImageUrl: "https://r2.nodaro.ai/base.png" })
        expect(res.statusCode).toBe(400)
        expect(res.json().error.code).toBe("validation_error")
      })

      it("every other model stays at 14", async () => {
        setupSupabaseMock({})
        expect((await post("gpt-image-2-5-flare", 14)).statusCode).toBe(200)
        const res = await post("gpt-image-2-5-flare", 15)
        expect(res.statusCode).toBe(400)
        expect(res.json().error.code).toBe("validation_error")
      })

      it("the array's outer bound still stops past 16 for any model", async () => {
        expect((await post("gpt-image-2-6-flare", 17)).statusCode).toBe(400)
      })

      it("Seedream 5.5 takes 10, a base image included", async () => {
        setupSupabaseMock({})
        expect((await post("seedream-5-5", 10)).statusCode).toBe(200)
        expect((await post("seedream-5-5", 11)).statusCode).toBe(400)
        const withBase = await post("seedream-5-5", 10, { baseImageUrl: "https://r2.nodaro.ai/base.png" })
        expect(withBase.statusCode).toBe(400)
        expect(withBase.json().error.code).toBe("validation_error")
      })

      it("FLUX 3 Klein takes 10, a base image included, and says so when the base is the 11th", async () => {
        setupSupabaseMock({})
        expect((await post("flux-3-klein", 10)).statusCode).toBe(200)
        expect((await post("flux-3-klein", 9, { baseImageUrl: "https://r2.nodaro.ai/base.png" })).statusCode).toBe(200)
        const eleven = await post("flux-3-klein", 11)
        expect(eleven.statusCode).toBe(400)
        expect(eleven.json().error.code).toBe("validation_error")
        const withBase = await post("flux-3-klein", 10, { baseImageUrl: "https://r2.nodaro.ai/base.png" })
        expect(withBase.statusCode).toBe(400)
        expect(withBase.json().error.code).toBe("validation_error")
        expect(withBase.json().error.message).toContain("would send 11: remove 1")
      })

      it("Nano Banana 3 takes 14 and says how many to remove", async () => {
        setupSupabaseMock({})
        expect((await post("nano-banana-3", 14)).statusCode).toBe(200)
        const fifteen = await post("nano-banana-3", 15)
        expect(fifteen.statusCode).toBe(400)
        expect(fifteen.json().error.code).toBe("validation_error")
        expect(fifteen.json().error.message).toContain("Nano Banana 3 takes at most 14 input images, the source or base image included, and this run would send 15: remove 1.")
      })

      it("Seedream 5.5 refuses a prompt shorter than 5 characters, before any job row", async () => {
        setupSupabaseMock({})
        const res = await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: { prompt: "cat", userId: VALID_UUID, provider: "seedream-5-5" },
        })
        expect(res.statusCode).toBe(400)
        expect(res.json().error.code).toBe("validation_error")
        expect(res.json().error.message).toContain("at least 5 characters")
        expect(videoQueue.add).not.toHaveBeenCalled()
      })
    })

    // Prompt-mention images (`connectedReferences`, a client's pills) used to be
    // trimmed by the assembler to the model's limit before the route counted
    // them, so 11 FLUX 3 Klein pills ran as 10. A model that refuses images
    // over its limit is no longer trimmed: the route counts what the run would
    // send and refuses before any job row or reservation (decided 2026-11-12).
    describe("prompt-mention images and a model's image limit", () => {
      const send = async (provider: string, connectedReferences: unknown[], extra: Record<string, unknown> = {}) => {
        vi.clearAllMocks()
        const { jobInsert } = setupSupabaseMock({})
        const res = await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: { prompt: "a still life", userId: VALID_UUID, provider, connectedReferences, ...extra },
        })
        const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined
        return { res, jobInsert, queued }
      }
      const expectRefusedBeforeAnything = (r: Awaited<ReturnType<typeof send>>) => {
        expect(r.res.statusCode).toBe(400)
        expect(r.res.json().error.code).toBe("validation_error")
        expect(r.jobInsert).not.toHaveBeenCalled()
        expect(reserveCreditsForJob).not.toHaveBeenCalled()
        expect(videoQueue.add).not.toHaveBeenCalled()
      }

      it("FLUX 3 Klein refuses 11 pills before any job row or reservation, saying to remove 1", async () => {
        const r = await send("flux-3-klein", mkManualRefs(11))
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toBe(
          "FLUX 3 Klein takes at most 10 input images, the source or base image included, and this run would send 11: remove 1.",
        )
      })

      it("FLUX 3 Klein runs 10 pills with all 10 sent, on its edit model", async () => {
        const r = await send("flux-3-klein", mkManualRefs(10))
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.referenceImageUrls).toEqual(mkManualRefs(10).map((ref) => ref.url))
        expect(r.queued?.provider).toBe("flux-3-klein-i2i")
        expect(reserveCreditsForJob).toHaveBeenCalledTimes(1)
      })

      it("FLUX 3 Klein counts a base image beside 10 pills, and refuses it", async () => {
        const r = await send("flux-3-klein", mkManualRefs(10), { baseImageUrl: "https://r2.nodaro.ai/base.png" })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toContain("would send 11: remove 1")
      })

      it("FLUX 3 Klein counts flat references and pills together", async () => {
        const r = await send("flux-3-klein", mkManualRefs(6), {
          referenceImageUrls: Array.from({ length: 5 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`),
        })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toContain("would send 11: remove 1")
      })

      // Every model with a request image limit of its own refuses a request
      // over it the same way (decided 2026-11-14): its rule since it shipped
      // ("a request with more is refused"), which 12 pills used to slip past as
      // 10. Its workflow run still sends the first 10 (payload-builder tests).
      it("Seedream 5.5 refuses 12 pills before any job row or reservation, saying to remove 2", async () => {
        const r = await send("seedream-5-5", mkManualRefs(12))
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toBe(
          "Seedream 5.5 takes at most 10 input images, the source or base image included, and this run would send 12: remove 2.",
        )
      })

      it("Seedream 5.5 runs 10 pills with all 10 sent, on its edit model", async () => {
        const r = await send("seedream-5-5", mkManualRefs(10))
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.referenceImageUrls).toEqual(mkManualRefs(10).map((ref) => ref.url))
        expect(r.queued?.provider).toBe("seedream-5-5-i2i")
        expect(reserveCreditsForJob).toHaveBeenCalledTimes(1)
      })

      it("Seedream 5.5 counts a base image beside 10 pills, and refuses it", async () => {
        const r = await send("seedream-5-5", mkManualRefs(10), { baseImageUrl: "https://r2.nodaro.ai/base.png" })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toContain("would send 11: remove 1")
      })

      it.each([
        ["gpt-image-2-6-flare", "GPT Image 2.6 Flare"],
        ["gpt-image-2-6-sunburst", "GPT Image 2.6 Sunburst"],
        ["minimax-h3-image", "MiniMax H3 Image"],
      ])("%s refuses 6 flat references and 12 pills, saying to remove 2", async (provider, label) => {
        const r = await send(provider, mkManualRefs(12), {
          referenceImageUrls: Array.from({ length: 6 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`),
        })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toBe(
          `${label} takes at most 16 input images, the source or base image included, and this run would send 18: remove 2.`,
        )
      })

      it.each(["gpt-image-2-6-flare", "flux-2-pro"])("%s: a place that is mentioned goes with the picture named, whatever else is listed of it", async (provider) => {
        const place = (name: string, entry: Partial<ConnectedReference> = {}) =>
          ({ id: name, defaultName: "Harbour", source: "wired-location" as const, url: `https://r2.nodaro.ai/${name}.png`, locationSlug: "harbour", ...entry })
        const listed = [
          place("harbour"),
          place("rain", { locationVariantBucket: "weather", locationVariantSlug: "rain", locationVariantDisplayName: "rain" }),
          ...(["wide", "interior", "exterior", "detail", "moodBoard"] as const).map((kind) => place(kind, { locationReferencePhotoKind: kind })),
          ...mkManualRefs(1),
        ]
        for (const [mention, picture] of [["@harbour:1", "harbour"], ["@harbour:1:weather/rain", "rain"]] as const) {
          const r = await send(provider, listed, { prompt: `the boats of ${mention}` })
          expect(r.queued?.referenceImageUrls, mention).toEqual([`https://r2.nodaro.ai/${picture}.png`, mkManualRefs(1)[0]!.url])
          expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3], mention).toMatch(/:2ref$/)
        }
      })

      it("GPT Image 2.6 Flare runs 4 flat references and 12 pills with all 16 sent", async () => {
        const flat = Array.from({ length: 4 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`)
        const r = await send("gpt-image-2-6-flare", mkManualRefs(12), { referenceImageUrls: flat })
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.referenceImageUrls).toEqual([...flat, ...mkManualRefs(12).map((ref) => ref.url)])
      })

      it("MiniMax H3 Image counts 15 pills beside 2 flat references and says how many to remove", async () => {
        const r = await send("minimax-h3-image", mkManualRefs(15), {
          referenceImageUrls: Array.from({ length: 2 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`),
        })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toContain("would send 17: remove 1")
      })

      it("Seedream 5.5 refuses 11 flat references with the same message, not the bare limit", async () => {
        const r = await send("seedream-5-5", [], {
          referenceImageUrls: Array.from({ length: 11 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`),
        })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toContain(
          "Seedream 5.5 takes at most 10 input images, the source or base image included, and this run would send 11: remove 1.",
        )
      })

      it("a model with no image limit of its own is unchanged: Nano Banana Pro runs 9 pills with 8 sent", async () => {
        const r = await send("nano-banana-pro", mkManualRefs(9))
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.referenceImageUrls).toEqual(mkManualRefs(8).map((ref) => ref.url))
      })

      it("FLUX 3 Klein counts 15 pills and says how many to remove", async () => {
        const r = await send("flux-3-klein", mkManualRefs(15))
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toBe(
          "FLUX 3 Klein takes at most 10 input images, the source or base image included, and this run would send 15: remove 5.",
        )
      })

      it("past the body's 16 pills, FLUX 3 Klein says how many to remove instead of the bare array bound", async () => {
        const r = await send("flux-3-klein", mkManualRefs(17))
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).toBe(
          "FLUX 3 Klein takes at most 10 input images, the source or base image included, and this run would send 17: remove 7.",
        )
      })

      it("past the body's 16 flat references, FLUX 3 Klein says how many to remove, a base image counted", async () => {
        vi.clearAllMocks()
        const { jobInsert } = setupSupabaseMock({})
        const res = await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: {
            prompt: "a still life",
            userId: VALID_UUID,
            provider: "flux-3-klein",
            referenceImageUrls: Array.from({ length: 17 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`),
            baseImageUrl: "https://r2.nodaro.ai/base.png",
          },
        })
        expect(res.statusCode).toBe(400)
        expect(res.json().error.message).toContain("would send 18: remove 8")
        expect(jobInsert).not.toHaveBeenCalled()
      })

      it("past 14 pills on any other model, the array bound's message, as before", async () => {
        const r = await send("nano-banana-pro", mkManualRefs(15))
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error).toEqual(LIST_BOUND_14("connectedReferences"))
      })

      // One character and its unmentioned variants: the run would send its one canonical.
      const kiraWithLooks = (looks: number) => [
        { id: "k", defaultName: "Kira", source: "wired-character", url: "https://r2.nodaro.ai/kira.png", characterSlug: "kira" },
        ...Array.from({ length: looks }, (_, i) => ({
          id: `k${i}`,
          defaultName: `Kira / look ${i}`,
          source: "wired-character",
          url: `https://r2.nodaro.ai/kira-${i}.png`,
          characterSlug: "kira",
          variantSlug: `look-${i}`,
        })),
      ]

      it("15 entries the run would not all send run on FLUX 3 Klein, counted as sent: one image", async () => {
        const r = await send("flux-3-klein", kiraWithLooks(14))
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.referenceImageUrls).toEqual(["https://r2.nodaro.ai/kira.png"])
      })

      it("past 16 entries the run would not all send, the array bound's message, never an untrue count", async () => {
        const r = await send("flux-3-klein", kiraWithLooks(16))
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error).toEqual(LIST_BOUND("connectedReferences", 16))
      })

      it("a body wrong in another way keeps its own message", async () => {
        const r = await send("flux-3-klein", mkManualRefs(15), { aspectRatio: "not-a-ratio" })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error.message).not.toContain("would send")
      })
    })

    // `connectedReferences` and `referenceOrder` used to stop at 14 entries for
    // every model, ahead of the model's own count: 15 or 16 pills on a model
    // that takes 16 got the bare list bound, and so did 15 entries that share
    // images down to a count the model takes. A request whose every model has
    // a request image limit of its own is now bounded at the largest limit any
    // model has (`MAX_REQUEST_IMAGE_LIMIT`), and the count that decides is the
    // model's; every other request keeps its 14, and its answer, exactly
    // (decided 2026-11-15).
    describe("how many entries connectedReferences and referenceOrder may carry", () => {
      const send = async (extra: Record<string, unknown>) => {
        vi.clearAllMocks()
        const { jobInsert } = setupSupabaseMock({})
        const res = await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: { prompt: "a still life", userId: VALID_UUID, ...extra },
        })
        const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined
        return { res, jobInsert, queued }
      }
      const expectRefusedBeforeAnything = (r: Awaited<ReturnType<typeof send>>) => {
        expect(r.res.statusCode).toBe(400)
        expect(r.jobInsert).not.toHaveBeenCalled()
        expect(reserveCreditsForJob).not.toHaveBeenCalled()
        expect(videoQueue.add).not.toHaveBeenCalled()
      }
      /** `n` pills naming only `distinct` images between them. */
      const sharedPills = (n: number, distinct: number) =>
        Array.from({ length: n }, (_, i) => ({
          id: `s${i}`,
          defaultName: `shared${i}`,
          source: "manual" as const,
          url: `https://r2.nodaro.ai/shared-${i % distinct}.png`,
        }))
      const sharedUrls = (distinct: number) => Array.from({ length: distinct }, (_, i) => `https://r2.nodaro.ai/shared-${i}.png`)
      const ids = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`)
      /** What the credit check prices for this body, before the handler runs. */
      const checkedIdentifier = (body: Record<string, unknown>) =>
        resolveImageCreditIdentifier({ body: { prompt: "a still life", ...body } } as FastifyRequest)

      it("the lists' outer bound is the largest limit any model has", () => {
        expect(MAX_REQUEST_IMAGE_LIMIT).toBe(16)
        expect(generateImageBody.shape.connectedReferences.safeParse(mkManualRefs(MAX_REQUEST_IMAGE_LIMIT)).success).toBe(true)
        expect(generateImageBody.shape.connectedReferences.safeParse(mkManualRefs(MAX_REQUEST_IMAGE_LIMIT + 1)).success).toBe(false)
        expect(generateImageBody.shape.referenceOrder.safeParse(ids(MAX_REQUEST_IMAGE_LIMIT)).success).toBe(true)
        expect(generateImageBody.shape.referenceOrder.safeParse(ids(MAX_REQUEST_IMAGE_LIMIT + 1)).success).toBe(false)
      })

      it.each([15, 16])("GPT Image 2.6 Flare runs %d mentioned images with every one sent and priced", async (n) => {
        const body = { provider: "gpt-image-2-6-flare", connectedReferences: mkManualRefs(n) }
        const r = await send(body)
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.provider).toBe("gpt-image-2-6-flare-i2i")
        expect(r.queued?.referenceImageUrls).toEqual(mkManualRefs(n).map((ref) => ref.url))
        // The credit check prices the count the reservation debits.
        expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]).toBe(`gpt-image-2-6-flare-i2i:medium:1K:${n}ref`)
        expect(checkedIdentifier(body)).toBe(`gpt-image-2-6-flare-i2i:medium:1K:${n}ref`)
      })

      it("GPT Image 2.6 Flare refuses 17 mentioned images, saying to remove 1", async () => {
        const r = await send({ provider: "gpt-image-2-6-flare", connectedReferences: mkManualRefs(17) })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error).toEqual({
          code: "validation_error",
          message: "GPT Image 2.6 Flare takes at most 16 input images, the source or base image included, and this run would send 17: remove 1.",
        })
      })

      it("Seedream 5.5 runs 15 pills that share 10 images, with the 10 sent and priced", async () => {
        const body = { provider: "seedream-5-5", connectedReferences: sharedPills(15, 10) }
        const r = await send(body)
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.provider).toBe("seedream-5-5-i2i")
        expect(r.queued?.referenceImageUrls).toEqual(sharedUrls(10))
        expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]).toBe("seedream-5-5-i2i:2K:10ref")
        expect(checkedIdentifier(body)).toBe("seedream-5-5-i2i:2K:10ref")
      })

      it("Seedream 5.5 refuses 15 pills that share 11 images, saying to remove 1", async () => {
        const r = await send({ provider: "seedream-5-5", connectedReferences: sharedPills(15, 11) })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error).toEqual({
          code: "validation_error",
          message: "Seedream 5.5 takes at most 10 input images, the source or base image included, and this run would send 11: remove 1.",
        })
      })

      it("past 16 entries that share images down to what Seedream 5.5 takes: the list's own bound", async () => {
        const r = await send({ provider: "seedream-5-5", connectedReferences: sharedPills(17, 10) })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error).toEqual(LIST_BOUND("connectedReferences", 16))
      })

      it("referenceOrder takes 16 ids on GPT Image 2.6 Flare, and the references go in its order", async () => {
        const refs = mkManualRefs(16)
        const reversed = [...refs].reverse()
        // A reference's stable tile id (`buildTileIdForUrl`): `wired:<id>`.
        const r = await send({ provider: "gpt-image-2-6-flare", connectedReferences: refs, referenceOrder: reversed.map((ref) => `wired:${ref.id}`) })
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.referenceImageUrls).toEqual(reversed.map((ref) => ref.url))
      })

      it("referenceOrder past 16 ids on GPT Image 2.6 Flare: the list's own bound", async () => {
        const r = await send({ provider: "gpt-image-2-6-flare", connectedReferences: mkManualRefs(2), referenceOrder: ids(17) })
        expectRefusedBeforeAnything(r)
        expect(r.res.json().error).toEqual(LIST_BOUND("referenceOrder", 16))
      })

      // No model named: the default at the ratio, which at a ratio GPT Image 2
      // does not draw is GPT Image 2.6 Sunburst, a model with a limit of its own.
      it("no model named at 21:9 runs on GPT Image 2.6 Sunburst, which takes 15 pills", async () => {
        const r = await send({ aspectRatio: "21:9", connectedReferences: mkManualRefs(15) })
        expect(r.res.statusCode).toBe(200)
        expect(r.queued?.provider).toBe("gpt-image-2-6-sunburst-i2i")
        expect(r.queued?.referenceImageUrls).toEqual(mkManualRefs(15).map((ref) => ref.url))
      })

      // A request on a model held to the default limit: exactly the answer it
      // got before, its issues and their order included.
      describe("a model held to the default limit keeps its 14 and its answer", () => {
        it.each([15, 16])("Nano Banana Pro with %d pills", async (n) => {
          const r = await send({ provider: "nano-banana-pro", connectedReferences: mkManualRefs(n) })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual(LIST_BOUND_14("connectedReferences"))
        })

        it("no model named, at a ratio its default (GPT Image 2) draws, with 15 pills", async () => {
          const r = await send({ connectedReferences: mkManualRefs(15) })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual(LIST_BOUND_14("connectedReferences"))
          const square = await send({ aspectRatio: "1:1", connectedReferences: mkManualRefs(15) })
          expectRefusedBeforeAnything(square)
          expect(square.res.json().error).toEqual(LIST_BOUND_14("connectedReferences"))
        })

        // The model the request runs on decides, as the credit guard judges it
        // (`generateImageRunModelOfBody`), not the `provider` it names.
        it("the trained-character hint runs the trained model: 15 pills beside GPT Image 2.6 Flare keep the 14", async () => {
          vi.clearAllMocks()
          const { jobInsert } = setupSupabaseMock({
            charRow: { lora_training_status: "succeeded", lora_replicate_version: "v1", lora_trigger_word: "kiratok" },
          })
          const body = {
            prompt: "a still life",
            userId: VALID_UUID,
            provider: "gpt-image-2-6-flare",
            _internalLora: { characterId: "00000000-0000-4000-8000-0000000000c1" },
          }
          const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { ...body, connectedReferences: mkManualRefs(15) } })
          expect(res.statusCode).toBe(400)
          expect(res.json().error).toEqual(LIST_BOUND_14("connectedReferences"))
          expect(jobInsert).not.toHaveBeenCalled()
          // 14 still runs, on the trained model, which is sent no references.
          const ran = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { ...body, connectedReferences: mkManualRefs(14) } })
          expect(ran.statusCode).toBe(200)
          const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
          expect(queued.provider).toBe(FLUX_LORA_CHARACTER_MODEL_ID)
          expect(queued.referenceImageUrls).toEqual([])
        })

        it("a provider id the body's enum refuses keeps both issues, the list's first, as before", async () => {
          const r = await send({ provider: "gpt-image-2-6-flare-i2i", connectedReferences: mkManualRefs(15) })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual({
            code: "validation_error",
            message: "connectedReferences: Too big: expected array to have <=14 items (+1 more)",
            issues: [
              { path: "connectedReferences", message: "Too big: expected array to have <=14 items" },
              { path: "provider", message: "Invalid input" },
            ],
          })
        })

        it.each([15, 16])("Nano Banana Pro with %d referenceOrder ids", async (n) => {
          const r = await send({ provider: "nano-banana-pro", connectedReferences: mkManualRefs(2), referenceOrder: ids(n) })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual(LIST_BOUND_14("referenceOrder"))
        })

        it("Nano Banana Pro with 14 pills still runs, its reference limit applied as before", async () => {
          const r = await send({ provider: "nano-banana-pro", connectedReferences: mkManualRefs(14) })
          expect(r.res.statusCode).toBe(200)
          expect(r.queued?.referenceImageUrls).toEqual(mkManualRefs(8).map((ref) => ref.url))
        })

        it("15 pills and 15 flat references: both issues, in their order", async () => {
          const r = await send({
            provider: "nano-banana-pro",
            connectedReferences: mkManualRefs(15),
            referenceImageUrls: Array.from({ length: 15 }, (_, i) => `https://r2.nodaro.ai/flat-${i}.png`),
          })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual({
            code: "validation_error",
            message: "connectedReferences: Too big: expected array to have <=14 items (+1 more)",
            issues: [
              { path: "connectedReferences", message: "Too big: expected array to have <=14 items" },
              { path: "referenceImageUrls", message: "nano-banana-pro takes at most 14 input images" },
            ],
          })
        })

        it("15 pills and a ratio that is not one: the list's issue first, as before", async () => {
          const r = await send({ provider: "nano-banana-pro", connectedReferences: mkManualRefs(15), aspectRatio: "not-a-ratio" })
          expectRefusedBeforeAnything(r)
          const error = r.res.json().error as { message: string; issues: { path: string }[] }
          expect(error.message).toBe("connectedReferences: Too big: expected array to have <=14 items (+1 more)")
          expect(error.issues.map((issue) => issue.path)).toEqual(["connectedReferences", "aspectRatio"])
        })

        it("a fan-out naming one with GPT Image 2.6 Flare, with 15 pills", async () => {
          const r = await send({ models: ["nano-banana-pro", "gpt-image-2-6-flare"], connectedReferences: mkManualRefs(15) })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual(LIST_BOUND_14("connectedReferences"))
        })

        it("a fan-out naming one with Seedream 5.5, with 15 pills sharing 11 images: Seedream's count, as before", async () => {
          const r = await send({ models: ["nano-banana-pro", "seedream-5-5"], connectedReferences: sharedPills(15, 11) })
          expectRefusedBeforeAnything(r)
          expect(r.res.json().error).toEqual({
            code: "validation_error",
            message: "Seedream 5.5 takes at most 10 input images, the source or base image included, and this run would send 11: remove 1.",
          })
        })
      })
    })

    it("preserves `referenceImageUrls: undefined` on the queue when the old shape omits refs", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: { prompt: "a city skyline", userId: VALID_UUID, provider: "nano-banana" },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      // Byte-identical to before: no refs → the field stays `undefined` (not `[]`).
      expect(queued.referenceImageUrls).toBeUndefined()
    })

    // ── Structured mode: assembles via the SAME shared assembleImageInput ─────
    it("assembles `connectedReferences` + `direction` into the queued prompt/refs (matches assembleImageInput)", async () => {
      setupSupabaseMock({})
      const connectedReferences = mkManualRefs(2)
      const direction = { framingId: "close-up", lightingId: "golden-hour" }

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          connectedReferences,
          direction,
        },
      })
      expect(res.statusCode).toBe(200)

      // Independently assemble the SAME inputs and compare the queued payload.
      const expected = assembleImageInput({
        userPrompt: "a hero shot",
        provider: "nano-banana",
        connectedReferences,
        direction,
        throwOnEmpty: true,
      })
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toBe(expected.prompt)
      expect(queued.referenceImageUrls).toEqual(expected.referenceImageUrls)
      // The direction hints must have actually changed the prompt vs. the raw input.
      expect(queued.prompt).not.toBe("a hero shot")
    })

    // ── The full direction registry rides the wire ───────────────────────────
    // The assertion above uses `assembleImageInput` as its own oracle, so it
    // cannot catch a registry regression. These pin the QUEUED PROMPT against
    // the catalog getters directly.
    it("folds a registry key beyond the five legacy ones (non-vacuous: the clause is IN the queued prompt)", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          direction: { style: "anime" },
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(getStylePromptHint("anime").length).toBeGreaterThan(0)
      expect(queued.prompt).toContain(getStylePromptHint("anime"))
    })

    it("accepts an ARRAY on a multi-pick dimension and folds ONE blended clause", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          direction: { mood: ["happy", "joyful"] },
        },
      })
      expect(res.statusCode).toBe(200)
      const blended = buildMoodHints({ mood: ["happy", "joyful"] }, "full")
      expect(blended).toHaveLength(1)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toContain(blended[0])
    })

    it("DEGRADES on an over-sent array — 200 with only the dimension's cap rendered, never a 400", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          direction: { mood: ["happy", "joyful", "relieved", "tense"] },
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      // The top 2 win — the renderer's slice, not a wire rejection.
      expect(queued.prompt).toContain(buildMoodHints({ mood: ["happy", "joyful"] }, "full")[0])
    })

    // ── The subject channel rides the same wire ─────────────────────────────
    it("folds `subject` ids into the queued prompt, AHEAD of the direction clauses", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          subject: { type: "woman", makeup: "makeup-smoky" },
          direction: { style: "anime" },
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      const prompt = queued.prompt as string
      expect(prompt).toContain(getPersonPromptHint("woman"))
      expect(prompt).toContain(getStylingPromptHint("makeup-smoky"))
      expect(prompt.indexOf(getPersonPromptHint("woman"))).toBeLessThan(
        prompt.indexOf(getStylePromptHint("anime")),
      )
    })

    it("emits the Person/Styling lipstick twins ONCE — the flat bag's dedupe, through the route", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          subject: { lipState: "lip-state-bold-red", makeup: "makeup-bold-lips" },
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toContain(getPersonPromptHint("lip-state-bold-red"))
      expect(queued.prompt).not.toContain(getStylingPromptHint("makeup-bold-lips"))
    })

    it("STRIPS an unknown subject key — 200, the hint simply missing (the non-strict rollout behavior)", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          subject: { type: "woman", notAField: "whatever" },
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).not.toContain("whatever")
      expect(queued.prompt).toContain(getPersonPromptHint("woman"))
    })

    it("STRIPS an unknown direction key — 200, hints simply missing (documents the non-strict rollout behavior)", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          direction: { notAKey: "whatever" },
        },
      })
      expect(res.statusCode).toBe(200)
    })

    it("keeps the reference channel intact under a MAXIMAL direction on a low-cap provider (and documents truncation)", async () => {
      setupSupabaseMock({})
      // seedream's verified prompt cap (3000) is the tightest in the catalog and
      // a maximal image-surface direction is ~31 full clauses (~3.3k chars), so
      // the assembled prompt IS truncated at the cap. That is PRE-EXISTING
      // behavior, not a registry regression: a client baking the same clauses
      // into `prompt` client-side hits the identical cap — the fold just moved.
      // What must hold either way: the reference CHANNEL is unaffected (refs
      // ride `referenceImageUrls`, not the prompt) and the route still 200s.
      const connectedReferences = mkManualRefs(2)
      const direction = {
        shotSize: "wide-shot",
        angle: "low-angle",
        coverage: "two-shot",
        composition: "rule-of-thirds",
        vantage: "profile-left",
        pose: "confident-stance",
        compositionEffect: "bursting-through-frame",
        cameraFormat: "16mm-film",
        lens: "wide-24mm",
        aperture: "aperture-f1-4",
        shutterSpeed: "shutter-1-60",
        isoValue: "iso-400",
        timeOfDay: "dawn",
        lightingStyle: "rembrandt",
        lightingDirection: "side",
        lightingRatio: "ratio-1-2",
        colorTemperature: "temp-3200k",
        colorLook: "teal-orange",
        atmosphere: ["clear", "cloudy"],
        postProcess: ["vignette-soft", "dodge-and-burn"],
        style: "anime",
        mood: ["happy", "joyful"],
        aesthetic: ["y2k", "cottagecore"],
        photoGenre: "fashion-editorial",
        photographer: ["tim-walker", "paolo-roversi"],
        renderQuality: "octane-render",
        setting: "coffee-shop",
        era: "1920s-flapper",
        backdrop: "white-seamless",
      }

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "seedream",
          connectedReferences,
          direction,
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      // The refs survive the assembly untouched.
      expect(queued.referenceImageUrls).toHaveLength(2)
      // The fold ran (leading clauses present) and stops at the provider cap.
      expect(queued.prompt).toContain(getFramingPromptHint("wide-shot"))
      expect(String(queued.prompt).length).toBeLessThanOrEqual(
        getMaxImagePromptChars("seedream"),
      )
    })

    it("honors `referenceOrder` — reorders the assembled referenceImageUrls (parity with generate-video)", async () => {
      setupSupabaseMock({})
      const connectedReferences = mkManualRefs(3)
      // Reverse the three manual refs by their stable tile ids (`wired:<id>`).
      const referenceOrder = ["wired:m2", "wired:m1", "wired:m0"]

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a hero shot",
          userId: VALID_UUID,
          provider: "nano-banana",
          connectedReferences,
          referenceOrder,
        },
      })
      expect(res.statusCode).toBe(200)

      const withOrder = assembleImageInput({
        userPrompt: "a hero shot",
        provider: "nano-banana",
        connectedReferences,
        referenceOrder,
        throwOnEmpty: true,
      })
      const withoutOrder = assembleImageInput({
        userPrompt: "a hero shot",
        provider: "nano-banana",
        connectedReferences,
        throwOnEmpty: true,
      })
      // Non-vacuous: the reorder actually changes the assembled URL order.
      expect(withOrder.referenceImageUrls).not.toEqual(withoutOrder.referenceImageUrls)
      // The route must honor referenceOrder → queued matches the WITH-order assembly.
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.referenceImageUrls).toEqual(withOrder.referenceImageUrls)
    })

    it("routes the non-native negative prompt into the assembled prompt (native rides its own channel)", async () => {
      setupSupabaseMock({})
      // nano-banana is NOT a native-negative model → negative folds into prompt.
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: VALID_UUID,
          provider: "nano-banana",
          structured: { mood: "somber" },
          negativePrompt: "cartoonish",
        },
      })
      expect(res.statusCode).toBe(200)
      const expected = assembleImageInput({
        userPrompt: "a portrait",
        provider: "nano-banana",
        structured: { mood: "somber" },
        negativePrompt: "cartoonish",
        throwOnEmpty: true,
      })
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toBe(expected.prompt)
      // Non-native model → assembled `nativeNegativePrompt` is undefined, so the
      // queue's negativePrompt channel is undefined (it's folded into prompt).
      expect(queued.negativePrompt).toBe(expected.nativeNegativePrompt)
      expect(queued.prompt).toContain("Avoid: cartoonish")
    })

    // ── Pricing parity: flux-2-max bills the ASSEMBLED ref count ──────────────
    it.each([0, 1, 2, 4, 8])(
      "flux-2-max with %d connectedReferences bills the same as %d flat referenceImageUrls",
      async (n) => {
        // Flat path billed identifier.
        setupSupabaseMock({})
        await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: {
            prompt: "subject with refs",
            userId: VALID_UUID,
            provider: "flux-2-max",
            referenceImageUrls: Array.from({ length: n }, (_, i) => `https://r2.nodaro.ai/ref-${i}.png`),
          },
        })
        const flatIdentifier = vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]

        // Structured path billed identifier (N manual refs → N assembled refs).
        vi.clearAllMocks()
        setupSupabaseMock({})
        await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: {
            prompt: "subject with refs",
            userId: VALID_UUID,
            provider: "flux-2-max",
            connectedReferences: mkManualRefs(n),
          },
        })
        const structuredIdentifier = vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]

        expect(structuredIdentifier).toBe(flatIdentifier)
        expect(structuredIdentifier).toBe(`flux-2-max:1MP:${n}ref`)
      },
    )

    it("flux-2-max prices a wired-character canonical fallback as 1 ref (not 0)", async () => {
      // A wired-character with no @-mention contributes its canonical URL (1 ref)
      // via buildImagePrompt's fallback — the billed count must reflect that.
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a portrait",
          userId: VALID_UUID,
          provider: "flux-2-max",
          connectedReferences: [{
            id: "c1",
            defaultName: "Kira",
            source: "wired-character",
            characterSlug: "kira",
            url: "https://r2.nodaro.ai/kira.png",
          }],
        },
      })
      expect(res.statusCode).toBe(200)
      expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]).toBe("flux-2-max:1MP:1ref")
    })

    it("auto-swaps a T2I provider to its i2i sibling when connectedReferences assemble to >=1 ref", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "make it night",
          userId: VALID_UUID,
          provider: "seedream-5-lite",
          connectedReferences: mkManualRefs(1),
        },
      })
      expect(res.statusCode).toBe(200)
      // Reserved + queued provider must be the i2i sibling (refs are consumed).
      expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]).toContain("seedream-5-lite-i2i")
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.provider).toBe("seedream-5-lite-i2i")
    })

    // ── Empty assembled prompt → 400 ──────────────────────────────────────────
    it("returns 400 when structured inputs assemble to an empty prompt", async () => {
      const { jobInsert } = setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          // Empty user prompt + an empty `structured` object (no fields) and no
          // refs → assembled prompt is empty → throwOnEmpty fires → 400.
          prompt: "",
          userId: VALID_UUID,
          provider: "nano-banana",
          structured: {},
        },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("no_prompt")
      // No job created, nothing enqueued — the 400 short-circuits before insert.
      expect(jobInsert).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
    })

    it("does NOT reject when the user prompt is empty but a wired character fills it", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "",
          userId: VALID_UUID,
          provider: "nano-banana",
          // A wired-character with no @-mention emits a canonical-fallback
          // "Use these characters:" directive block → assembled prompt is
          // non-empty even though the user typed nothing (mirrors the frontend
          // execute-node guard: "type one, mention a character, or connect a
          // cinematography source").
          connectedReferences: [{
            id: "c1",
            defaultName: "Kira",
            source: "wired-character",
            characterSlug: "kira",
            url: "https://r2.nodaro.ai/kira.png",
          }],
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt as string).toContain("Use these characters:")
    })

    it("returns 400 when the user prompt is empty and only a bare manual ref is attached (no directive text)", async () => {
      // A `manual` ref with no `{image:N}` token auto-attaches its URL but emits
      // NO directive text — so an empty user prompt assembles to an empty prompt
      // → 400. (The URL alone is not a prompt; this matches assembleImageInput's
      // throwOnEmpty contract and the frontend guard.)
      const { jobInsert } = setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "",
          userId: VALID_UUID,
          provider: "nano-banana",
          connectedReferences: mkManualRefs(1),
        },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("no_prompt")
      expect(jobInsert).not.toHaveBeenCalled()
    })
  })

  // ─── D5: the reference-lock TOKEN (`referenceLock`) ───────────────────────
  // An id on the wire, mapped server-side to the MEASURED lock wording
  // (reference-rules.ts) — clients never carry the text, so improved wording
  // ships without a client release (the D2 ids-not-text principle applied to
  // the one opt-in snippet the platform supports). Honored by the HYBRID
  // format's lock-snippet slot; inert under legacy. `NODE_ENV=test` forces
  // LEGACY, so the hybrid cases flip the env with the same save/restore-in-
  // finally pattern generate-video-direction.test.ts uses.
  // ── Described references — the seat-less channel ─────────────────────────
  describe("describedReferences", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    it("enters structured mode on its own and queues the assembled prompt", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "Natalie walks down the pier.",
          userId: VALID_UUID,
          provider: "nano-banana",
          describedReferences: [{ name: "Natalie", description: "a tall woman in a red coat" }],
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toBe(
        "Use these characters:\n- Natalie — a tall woman in a red coat.\n\nNatalie walks down the pier.",
      )
      // A described reference carries no url — nothing is attached (structured
      // mode queues the ASSEMBLED list, which is empty here).
      expect(queued.referenceImageUrls).toEqual([])
    })

    it("rejects an over-long name / description and a list over the cap", async () => {
      for (const describedReferences of [
        [{ name: "x".repeat(81), description: "ok" }],
        [{ name: "ok", description: "x".repeat(2001) }],
        Array.from({ length: 11 }, (_, i) => ({ name: `n${i}`, description: "d" })),
      ]) {
        const res = await app.inject({
          method: "POST",
          url: "/v1/generate-image",
          payload: { prompt: "x", userId: VALID_UUID, provider: "nano-banana", describedReferences },
        })
        expect(res.statusCode).toBe(400)
        expect(res.json().error.code).toBe("validation_error")
      }
    })

    it("accepts a per-reference descriptionOverride and honors it in the assembled prompt", async () => {
      setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "Kira walks.",
          userId: VALID_UUID,
          provider: "nano-banana",
          connectedReferences: [
            {
              id: "c1",
              defaultName: "Kira",
              source: "wired-character",
              characterSlug: "kira",
              url: "https://r2.nodaro.ai/kira.png",
              characterCanonicalDescription: "a woman with short black hair",
              descriptionOverride: "a woman with a shaved head and a scar",
            },
          ],
        },
      })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.prompt).toContain("a woman with a shaved head and a scar")
      expect(queued.prompt).not.toContain("short black hair")
    })

    it("rejects a descriptionOverride over the 2000-char ceiling", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "Kira walks.",
          userId: VALID_UUID,
          provider: "nano-banana",
          connectedReferences: [
            {
              id: "c1",
              defaultName: "Kira",
              source: "wired-character",
              url: "https://r2.nodaro.ai/kira.png",
              descriptionOverride: "x".repeat(2001),
            },
          ],
        },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    })
  })

  describe("referenceLock token", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"
    const kira = {
      id: "r1",
      defaultName: "Kira",
      source: "wired-character",
      url: "https://cdn.example/kira.png",
      characterSlug: "kira",
      characterCanonicalDescription: null,
    }

    async function postWith(extra: Record<string, unknown>) {
      setupSupabaseMock({})
      return app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "two friends at a cafe",
          userId: VALID_UUID,
          provider: "nano-banana",
          connectedReferences: [kira],
          ...extra,
        },
      })
    }

    it("HYBRID: \"standard\" prepends the measured REFERENCE_RULES to the assembled prompt", async () => {
      const prevNodeEnv = process.env.NODE_ENV
      const prevFmt = process.env.IMAGE_REFERENCE_FORMAT
      try {
        process.env.NODE_ENV = "development"
        process.env.IMAGE_REFERENCE_FORMAT = "hybrid"
        const res = await postWith({ referenceLock: "standard" })
        expect(res.statusCode).toBe(200)
        const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
        // Non-vacuous: the queued prompt literally carries the constant, ahead
        // of the scene it governs.
        expect(String(queued.prompt)).toContain(REFERENCE_RULES)
        expect(String(queued.prompt).indexOf(REFERENCE_RULES)).toBe(0)
      } finally {
        process.env.NODE_ENV = prevNodeEnv
        if (prevFmt === undefined) delete process.env.IMAGE_REFERENCE_FORMAT
        else process.env.IMAGE_REFERENCE_FORMAT = prevFmt
      }
    })

    it("HYBRID: \"multi-person\" resolves to the face-clause variant, and NO token injects nothing", async () => {
      const prevNodeEnv = process.env.NODE_ENV
      const prevFmt = process.env.IMAGE_REFERENCE_FORMAT
      try {
        process.env.NODE_ENV = "development"
        process.env.IMAGE_REFERENCE_FORMAT = "hybrid"
        const res = await postWith({ referenceLock: "multi-person" })
        expect(res.statusCode).toBe(200)
        let queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
        expect(String(queued.prompt)).toContain(REFERENCE_RULES_MULTI_PERSON)

        // The default stays OPT-IN NOTHING — no token, no snippet (the
        // platform-wide decision this token deliberately does not change).
        const bare = await postWith({})
        expect(bare.statusCode).toBe(200)
        queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
        expect(String(queued.prompt)).not.toContain(REFERENCE_RULES)
        expect(String(queued.prompt)).not.toContain(REFERENCE_RULES_MULTI_PERSON)
      } finally {
        process.env.NODE_ENV = prevNodeEnv
        if (prevFmt === undefined) delete process.env.IMAGE_REFERENCE_FORMAT
        else process.env.IMAGE_REFERENCE_FORMAT = prevFmt
      }
    })

    it("LEGACY (test default): the token is accepted but inert — no snippet slot to fill", async () => {
      const res = await postWith({ referenceLock: "standard" })
      expect(res.statusCode).toBe(200)
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(String(queued.prompt)).not.toContain(REFERENCE_RULES)
    })

    it("rejects an unknown token value with a 400 (the enum is closed — free-text lock wording never rides the wire)", async () => {
      const res = await postWith({ referenceLock: "do whatever the reference says" })
      expect(res.statusCode).toBe(400)
    })
  })

  // ─── WI-1b: CHECK === DEBIT billing-parity invariant ──────────────────────
  // The credit CHECK (preHandler `resolveImageCreditIdentifier`) and the credit
  // DEBIT (handler `reserveCreditsForJob(..., modelIdentifier)`) are computed at
  // SEPARATELY-WRITTEN sites. They're equal today (both derive the assembled
  // ref count via the same `buildAssembleInput` + `assembleImageInput`), but a
  // future tweak to one site could silently mis-bill — and every OTHER route
  // test mocks `creditGuard` to a no-op, so the CHECK closure never runs there.
  //
  // This block runs the REAL preHandler pricing by calling the exported
  // `resolveImageCreditIdentifier` resolver DIRECTLY (the exact function handed
  // to `creditGuard` in the route — un-mockable here since `creditGuard` itself
  // is mocked) and asserts, for the SAME structured body, that the CHECK
  // identifier === the DEBIT identifier (captured from the `reserveCreditsForJob`
  // 4th arg the handler computes). Cases mirror the DEBIT parity test:
  // [0,1,2,4,8] refs, the wired-character canonical fallback (→ 1 ref), and the
  // i2i auto-swap. This is the direct guard on the CHECK===DEBIT invariant.
  describe("WI-1b CHECK === DEBIT identifier parity (real preHandler pricing)", () => {
    const VALID_UUID = "00000000-0000-4000-8000-000000000001"

    function mkManualRefs(n: number) {
      return Array.from({ length: n }, (_, i) => ({
        id: `m${i}`,
        defaultName: `ref${i}`,
        source: "manual" as const,
        url: `https://r2.nodaro.ai/cref-${i}.png`,
      }))
    }

    // Every body below carries a `direction` object. Pricing is resolved from
    // the ASSEMBLED reference count and the provider, both of which `direction`
    // is structurally incapable of touching — it only contributes prompt-text
    // hints. Sending it on every case turns that structural argument into a
    // green assertion: the pinned identifiers stay byte-identical with the
    // direction channel populated.
    const DIRECTION = {
      shotSize: "wide-shot",
      lightingStyle: ["rembrandt", "rim"],
      style: "anime",
      mood: ["happy", "joyful"],
    }

    /**
     * Run the route and return BOTH halves of the money record: the DEBIT
     * identifier (reserveCreditsForJob arg 4) and the `input_data` row that was
     * persisted. The catalog snap re-prices `resolution`/`quality`, so parity is
     * now three-way — CHECK identifier === DEBIT identifier === the levers the
     * job row says produced the result. A run that debits the 2K tier while
     * recording a 1K render is exactly the mis-bill this asserts against.
     */
    async function debitIdentifierFor(payload: Record<string, unknown>): Promise<{
      identifier: string | undefined
      inputData: Record<string, unknown>
    }> {
      vi.clearAllMocks()
      const { jobInsert } = setupSupabaseMock({})
      const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload })
      expect(res.statusCode).toBe(200)
      const row = jobInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
      return {
        identifier: vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3],
        inputData: row.input_data,
      }
    }

    /** Run the REAL preHandler CHECK resolver directly on the same body. */
    function checkIdentifierFor(body: Record<string, unknown>): string {
      // The resolver only reads `req.body`; a minimal stub suffices.
      return resolveImageCreditIdentifier({ body } as FastifyRequest)
    }

    it.each([0, 1, 2, 4, 8])(
      "CHECK === DEBIT for flux-2-max with %d connectedReferences",
      async (n) => {
        const body = {
          prompt: "subject with refs",
          userId: VALID_UUID,
          provider: "flux-2-max",
          connectedReferences: mkManualRefs(n),
          direction: DIRECTION,
        }
        const { identifier: debit } = await debitIdentifierFor(body)
        const check = checkIdentifierFor(body)
        expect(check).toBe(debit)
        // Pin the concrete value so a regression in BOTH sites can't pass silently.
        expect(check).toBe(`flux-2-max:1MP:${n}ref`)
      },
    )

    it("CHECK === DEBIT for flat referenceImageUrls (non-structured path)", async () => {
      const body = {
        prompt: "subject with refs",
        userId: VALID_UUID,
        provider: "flux-2-max",
        referenceImageUrls: ["https://r2.nodaro.ai/a.png", "https://r2.nodaro.ai/b.png", "https://r2.nodaro.ai/c.png"],
        direction: DIRECTION,
      }
      const { identifier: debit } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      expect(check).toBe("flux-2-max:1MP:3ref")
    })

    it("CHECK === DEBIT for a wired-character canonical fallback (→ 1 ref, not 0)", async () => {
      const body = {
        prompt: "a portrait",
        userId: VALID_UUID,
        provider: "flux-2-max",
        connectedReferences: [{
          id: "c1",
          defaultName: "Kira",
          source: "wired-character",
          characterSlug: "kira",
          url: "https://r2.nodaro.ai/kira.png",
        }],
        direction: DIRECTION,
      }
      const { identifier: debit } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      expect(check).toBe("flux-2-max:1MP:1ref")
    })

    it("CHECK === DEBIT for describedReferences alone (structured mode, ZERO refs)", async () => {
      // The described channel puts the request in structured mode, so the CHECK
      // now runs the assembler where it used to read the flat ref list. It adds
      // no URL, so both sites must still price at 0 refs — a described role can
      // never move the bill.
      const body = {
        prompt: "Natalie walks down the pier.",
        userId: VALID_UUID,
        provider: "flux-2-max",
        describedReferences: [{ name: "Natalie", description: "a tall woman in a red coat" }],
        direction: DIRECTION,
      }
      const { identifier: debit } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      expect(check).toBe("flux-2-max:1MP:0ref")
    })

    it("CHECK === DEBIT for describedReferences alongside connectedReferences", async () => {
      const body = {
        prompt: "Kira meets Natalie.",
        userId: VALID_UUID,
        provider: "flux-2-max",
        connectedReferences: mkManualRefs(2),
        describedReferences: [{ name: "Natalie", description: "a tall woman in a red coat" }],
        direction: DIRECTION,
      }
      const { identifier: debit } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      // Unchanged from the 2-ref case above: the described entry adds no URL.
      expect(check).toBe("flux-2-max:1MP:2ref")
    })

    it("CHECK === DEBIT for the i2i auto-swap case (T2I provider + assembled refs)", async () => {
      const body = {
        prompt: "make it night",
        userId: VALID_UUID,
        provider: "seedream-5-lite",
        connectedReferences: mkManualRefs(1),
        direction: DIRECTION,
      }
      const { identifier: debit } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      // Both sites must swap T2I → i2i off the SAME assembled ref count.
      expect(check).toBe(debit)
      expect(check).toContain("seedream-5-lite-i2i")
    })

    it.each([0, 1, 3])("CHECK === DEBIT for minimax-h3-image at 4K with %d connectedReferences", async (n) => {
      const body = {
        prompt: "a shop sign that reads OPEN",
        userId: VALID_UUID,
        provider: "minimax-h3-image",
        aspectRatio: "16:9",
        resolution: "4K",
        connectedReferences: mkManualRefs(n),
        direction: DIRECTION,
      }
      const { identifier: debit, inputData } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      // Priced at the size asked and, with references, as the edit it runs as, per image.
      expect(check).toBe(n === 0 ? "minimax-h3-image:4K" : `minimax-h3-image-i2i:4K:${n}ref`)
      expect(inputData.resolution).toBe("4K")
    })

    it("CHECK === DEBIT for minimax-h3-image with a base image and references: the base counts once more", async () => {
      const body = {
        prompt: "put the product on a marble counter",
        userId: VALID_UUID,
        provider: "minimax-h3-image",
        aspectRatio: "16:9",
        referenceImageUrls: ["https://r2.nodaro.ai/a.png", "https://r2.nodaro.ai/b.png"],
        baseImageUrl: "https://r2.nodaro.ai/base.png",
        direction: DIRECTION,
      }
      const { identifier: debit } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      expect(check).toBe("minimax-h3-image-i2i:2K:3ref")
    })

    // FLUX 3 Klein runs on its edit model whenever any image is sent, and is
    // priced on it: the CHECK, the DEBIT (the real reservation) and the model
    // the job records all name the same id.
    it.each([
      ["a prompt alone", {}, "flux-3-klein:2K", "flux-3-klein"],
      ["a base image alone", { baseImageUrl: "https://r2.nodaro.ai/base.png" }, "flux-3-klein-i2i:2K", "flux-3-klein-i2i"],
      ["flat references", { referenceImageUrls: ["https://r2.nodaro.ai/a.png", "https://r2.nodaro.ai/b.png"] }, "flux-3-klein-i2i:2K", "flux-3-klein-i2i"],
      ["connected references", { connectedReferences: mkManualRefs(3) }, "flux-3-klein-i2i:2K", "flux-3-klein-i2i"],
      ["connected references and a base", { connectedReferences: mkManualRefs(9), baseImageUrl: "https://r2.nodaro.ai/base.png" }, "flux-3-klein-i2i:2K", "flux-3-klein-i2i"],
    ] as const)("CHECK === DEBIT for flux-3-klein with %s, on the model the job runs", async (_label, extra, id, runs) => {
      const body = { prompt: "a lighthouse at dusk", userId: VALID_UUID, provider: "flux-3-klein", aspectRatio: "1:1", resolution: "2K", direction: DIRECTION, ...extra }
      const { identifier: debit } = await debitIdentifierFor(body)
      expect(checkIdentifierFor(body)).toBe(debit)
      expect(debit).toBe(id)
      // The worker payload names the model the provider is sent (the job row keeps the one picked).
      const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
      expect(queued.provider).toBe(runs)
    })

    it("flux-3-klein refuses a base image beside 10 connected references, after assembly, before any job row", async () => {
      vi.clearAllMocks()
      const { jobInsert } = setupSupabaseMock({})
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-image",
        payload: {
          prompt: "a lighthouse at dusk",
          userId: VALID_UUID,
          provider: "flux-3-klein",
          connectedReferences: mkManualRefs(10),
          baseImageUrl: "https://r2.nodaro.ai/base.png",
          direction: DIRECTION,
        },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
      expect(res.json().error.message).toContain("would send 11: remove 1")
      expect(jobInsert).not.toHaveBeenCalled()
      expect(reserveCreditsForJob).not.toHaveBeenCalled()
    })

    // ─── P1: the catalog snap is a PRICING event ────────────────────────────
    // `resolution` and `quality` are pricing dimensions, so a snap applied at
    // only one of the two sites silently mis-bills — `commit_credits` never
    // collects an upward delta, the reserve IS the charge. These two cases pin
    // the three-way record: CHECK identifier === DEBIT identifier === the
    // levers persisted on the job row.
    it.each([["auto", "2K"], ["auto", "4K"], ["1:1", "4K"]])("CHECK === DEBIT for gpt-image-2 at %s + %s: priced and recorded at the size asked", async (aspectRatio, resolution) => {
      const body = {
        prompt: "a lighthouse",
        userId: VALID_UUID,
        provider: "gpt-image-2",
        aspectRatio,
        resolution,
        direction: DIRECTION,
      }
      const { identifier: debit, inputData } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      // GPT Image 2 renders every size at "auto" and 1:1: the reserve is that size's row.
      expect(check).toBe(`gpt-image-2:${resolution}`)
      expect(inputData.aspectRatio).toBe(aspectRatio)
      expect(inputData.resolution).toBe(resolution)
    })

    it.each(["27:16", "16:27", "9:8", "8:9"])("CHECK === DEBIT for GPT Image 2.5 at %s: a 2K / 4K image is priced and recorded as 1K", async (aspectRatio) => {
      for (const provider of ["gpt-image-2-5-flare", "gpt-image-2-5-sunburst"]) {
        for (const resolution of ["2K", "4K"]) {
          const body = { prompt: "a lighthouse", userId: VALID_UUID, provider, aspectRatio, resolution, direction: DIRECTION }
          const { identifier: debit, inputData } = await debitIdentifierFor(body)
          expect(checkIdentifierFor(body)).toBe(debit)
          expect(debit).toBe(provider)
          expect(inputData.aspectRatio).toBe(aspectRatio)
          expect(inputData.resolution).toBe("1K")
        }
      }
    })

    it("CHECK === DEBIT for gpt-image-2 + an off-list ratio", async () => {
      const body = {
        prompt: "a lighthouse",
        userId: VALID_UUID,
        provider: "gpt-image-2",
        aspectRatio: "3:2",
        resolution: "4K",
        direction: DIRECTION,
      }
      const { identifier: debit, inputData } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      // 3:2 is off-list → snaps to the catalog's first ratio (`auto`), which
      // renders 4K too. Priced off the SNAPPED pair, not the caller's.
      expect(check).toBe("gpt-image-2:4K")
      expect(inputData.aspectRatio).toBe("auto")
      expect(inputData.resolution).toBe("4K")
    })

    it("CHECK === DEBIT for flux-2-max + 1K (the snap moves a per-megapixel pricing tier)", async () => {
      // Flux 2 bills per output megapixel and commits non-metered — the reserve
      // IS the charge, with no upward true-up. "1K" is not a Flux 2 resolution,
      // so the snap moves the request onto the model's DEFAULT tier ("2 MP");
      // both sites must price that tier, and the job row must say so.
      const body = {
        prompt: "a lighthouse",
        userId: VALID_UUID,
        provider: "flux-2-max",
        resolution: "1K",
        direction: DIRECTION,
      }
      const { identifier: debit, inputData } = await debitIdentifierFor(body)
      const check = checkIdentifierFor(body)
      expect(check).toBe(debit)
      expect(check).toBe("flux-2-max:2MP:0ref")
      expect(inputData.resolution).toBe("2 MP")
    })

    // Robustness companion to the route-level null-body test: the REAL preHandler
    // resolver must not throw on a non-object body (the `isStructuredImageMode`
    // null-guard). A throw here = the production 500 regression.
    it.each([
      ["null", null],
      ["a scalar string", "x"],
      ["a scalar number", 42],
    ])("CHECK resolver does not throw on %s body (falls back to default identifier)", (_label, body) => {
      let identifier = ""
      expect(() => {
        identifier = resolveImageCreditIdentifier({ body } as unknown as FastifyRequest)
      }).not.toThrow()
      // Non-object body → flat path, 0 refs, default provider.
      expect(identifier).toBe("gpt-image-2")
    })
  })
})

// ---------------------------------------------------------------------------
// P1 (app-report sweep): the route's `aspectRatio` Zod enum is a FLAT union of
// every ratio any image model supports, so `gpt-image-2 + 3:2` passed
// validation, reserved credits, and was rejected by the provider mid-run
// ("Invalid aspect ratio setting") — 30 of the 41 P1 rows. The catalog is the
// per-model truth, so the route now SNAPS instead of failing, and discloses
// every correction it made in the 200 body.
// ---------------------------------------------------------------------------
describe("catalog parameter normalization (P1 aspect ratio)", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000001"
  // Not exported from the catalog — mirror of `GPT_IMAGE_2_RATIOS`
  // (packages/shared/src/model-catalog.ts).
  const GPT_IMAGE_2_RATIOS = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4"]

  it("snaps an off-list aspect ratio before enqueue and discloses it", async () => {
    vi.clearAllMocks()
    setupSupabaseMock({})
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: {
        prompt: "a snow leopard",
        userId: VALID_UUID,
        provider: "gpt-image-2",
        aspectRatio: "3:2",
        resolution: "4K",
      },
    })
    expect(res.statusCode).toBe(200)

    const body = res.json() as { jobId: string; adjustments?: { field: string; from: string; to?: string }[] }
    expect(body.adjustments?.map((a) => a.field)).toContain("aspectRatio")
    expect(body.adjustments?.find((a) => a.field === "aspectRatio")?.from).toBe("3:2")

    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as {
      aspectRatio?: string
      resolution?: string
    }
    expect(GPT_IMAGE_2_RATIOS).toContain(queued.aspectRatio)
    // "auto" renders 4K too: the size is sent as asked.
    expect(queued.resolution).toBe("4K")
  })

  it("persists the SNAPPED levers in input_data, not the caller's originals", async () => {
    vi.clearAllMocks()
    const { jobInsert } = setupSupabaseMock({})
    await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: {
        prompt: "a snow leopard",
        userId: VALID_UUID,
        provider: "gpt-image-2",
        aspectRatio: "3:2",
      },
    })
    const row = jobInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
    expect(row.input_data.aspectRatio).not.toBe("3:2")
    expect(GPT_IMAGE_2_RATIOS).toContain(row.input_data.aspectRatio)
  })

  it("drops a lever the model has no setting for and says so with no `to`", async () => {
    vi.clearAllMocks()
    const { jobInsert } = setupSupabaseMock({})
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: {
        prompt: "a snow leopard",
        userId: VALID_UUID,
        provider: "gpt-image-2",
        aspectRatio: "16:9",
        // GPT Image 2 declares no `qualities` — the lever is dropped, not snapped.
        quality: "high",
      },
    })
    expect(res.statusCode).toBe(200)

    const body = res.json() as { adjustments?: { field: string; from: string; to?: string }[] }
    const adj = body.adjustments?.find((a) => a.field === "quality")
    expect(adj?.from).toBe("high")
    // A dropped lever has no replacement: `to` is absent from the wire body.
    expect(adj).not.toHaveProperty("to")

    const row = jobInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
    expect(row.input_data.quality).toBeUndefined()
    const queued = vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as { quality?: string }
    expect(queued.quality).toBeUndefined()
  })

  it("returns no `adjustments` key when the request was already valid", async () => {
    vi.clearAllMocks()
    setupSupabaseMock({})
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: {
        prompt: "a snow leopard",
        userId: VALID_UUID,
        provider: "gpt-image-2",
        aspectRatio: "16:9",
        resolution: "4K",
      },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: expect.any(String) })
  })
})

// ---------------------------------------------------------------------------
// Structural guard for `applySnappedLevers` (backend/src/lib/image-gen-normalize.ts).
// It narrows each snapped lever through the route's OWN Zod enum and, when that
// parse fails, leaves the caller's value in place — which would put an un-snapped
// value on the wire while the credit identifier was priced off the snapped one.
// That fallback is only unreachable while every value the snap can EMIT is
// spelled in the route's enums, so sweep it exhaustively instead of trusting the
// reasoning: every image model the route can reach, both ref-count regimes (the
// T2I→I2I swap selects a DIFFERENT catalog entry, with its own lever lists), and
// every route-enum value plus `undefined` for all three levers.
//
// Domains are read off the schema so this test cannot drift from the enum it
// guards. It asserts OUTPUTS only. (The INPUT gap it was written around is
// closed: `IMAGE_ASPECT_RATIO_VALUES` now carries nano-banana-2-lite's 4:1 /
// 1:4, and a catalog test keeps the tuple a superset of every declared ratio,
// so no picker-offered ratio 400s before it reaches the snap.)
// ---------------------------------------------------------------------------
describe("snap output is always route-enum representable", () => {
  const optionsOf = (field: "aspectRatio" | "resolution" | "quality"): readonly string[] =>
    (generateImageBody.shape[field].unwrap() as { options: readonly string[] }).options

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
    // The T2I entries plus every i2i sibling an attached reference can swap to.
    const models = [...new Set<string>([...IMAGE_GEN_PROVIDERS, ...Object.values(T2I_TO_I2I_VARIANT)])]

    const violations: string[] = []
    for (const provider of models) {
      for (const refCount of [0, 1]) {
        for (const aspectRatio of ratios) {
          for (const resolution of resolutions) {
            for (const quality of qualities) {
              const out = resolveNormalizedImageGen({
                provider,
                aspectRatio,
                resolution,
                quality,
                refCount,
                swapToI2i: true,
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
    expect(ratios.length * resolutions.length * qualities.length).toBeGreaterThan(400)
  })
})

describe("Kling Image 4.0 on /v1/generate-image: sizes and sets", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000001"
  const post = (payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: "/v1/generate-image", payload: { prompt: "a lighthouse at dawn", userId: VALID_UUID, provider: "kling-image-4", ...payload } })
  const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
  const reservedId = () => vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("8K is accepted and priced at its row; 1K, which it has no row for, runs and is priced at 2K", async () => {
    setupSupabaseMock({})
    expect((await post({ resolution: "8K" })).statusCode).toBe(200)
    expect(queued().resolution).toBe("8K")
    expect(reservedId()).toBe("kling-image-4:8K")
    setupSupabaseMock({})
    const r = await post({ resolution: "1K" })
    expect(r.statusCode).toBe(200)
    expect(queued().resolution).toBe("2K")
    expect(reservedId()).toBe("kling-image-4:2K")
  })

  it("8K on a model without it is moved to a size the model lists and priced there", async () => {
    setupSupabaseMock({})
    const r = await post({ provider: "seedream-5-5", resolution: "8K" })
    expect(r.statusCode).toBe(200)
    expect(queued().resolution).toBe("2K")
    expect(reservedId()).toBe("seedream-5-5:2K")
    expect((r.json() as { adjustments?: { field: string }[] }).adjustments?.some((a) => a.field === "resolution")).toBe(true)
  })

  it("a set is ONE job: queued with its count, held at its row, the hold recorded for the settlement", async () => {
    const { jobInsert } = setupSupabaseMock({})
    const r = await post({ imageSetCount: 6, resolution: "4K" })
    expect(r.statusCode).toBe(200)
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledTimes(1)
    expect(queued().imageSetCount).toBe(6)
    expect(reservedId()).toBe("kling-image-4:4K:x6")
    const row = jobInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
    expect(row.input_data.setHoldCreditId).toBe("kling-image-4:4K:x6")
  })

  it("a set on a model that makes none is dropped, said in adjustments, and priced as one image", async () => {
    const { jobInsert } = setupSupabaseMock({})
    const r = await post({ provider: "seedream-5-5", imageSetCount: 6 })
    expect(r.statusCode).toBe(200)
    expect(queued().imageSetCount).toBeUndefined()
    expect(reservedId()).toBe("seedream-5-5:2K")
    expect((r.json() as { adjustments?: { field: string }[] }).adjustments?.some((a) => a.field === "imageSetCount")).toBe(true)
    const row = jobInsert.mock.calls.at(-1)?.[0] as { input_data: Record<string, unknown> }
    expect(row.input_data).not.toHaveProperty("setHoldCreditId")
  })

  it("a set and a batch count above 1 together are refused before anything is reserved", async () => {
    setupSupabaseMock({})
    const r = await post({ imageSetCount: 3, count: 2 })
    expect(r.statusCode).toBe(400)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })

  it("an inpaint never asks for a set, and says the set was dropped", async () => {
    setupSupabaseMock({})
    const r = await post({ imageSetCount: 5, baseImageUrl: "https://r2.nodaro.ai/base.png", maskUrl: "https://r2.nodaro.ai/mask.png" })
    expect(r.statusCode).toBe(200)
    expect(queued().imageSetCount).toBeUndefined()
    expect(reservedId()).not.toContain(":x")
    const adj = (r.json() as { adjustments?: { field: string; from: unknown; to?: unknown }[] }).adjustments?.find((a) => a.field === "imageSetCount")
    expect(adj?.from).toBe(5)
    expect(adj).not.toHaveProperty("to")
  })

  it("a repeated reference is priced once, as it is sent once", async () => {
    setupSupabaseMock({})
    const A = "https://r2.nodaro.ai/a.png"
    const B = "https://r2.nodaro.ai/b.png"
    const r = await post({ referenceImageUrls: [A, A, B] })
    expect(r.statusCode).toBe(200)
    expect(reservedId()).toBe("kling-image-4-i2i:2K:2ref")
    expect(imageCreditIdentifierFor({ prompt: "x", provider: "kling-image-4", referenceImageUrls: [A, A, B] }, undefined, undefined)).toBe(reservedId())
  })

  it("more than 10 images is refused before anything is reserved", async () => {
    setupSupabaseMock({})
    const refs = Array.from({ length: 11 }, (_, i) => `https://r2.nodaro.ai/ref-${i}.png`)
    const r = await post({ referenceImageUrls: refs })
    expect(r.statusCode).toBe(400)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })
})

describe("Kling Image 4.0 on /v1/generate-image: named subjects", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000001"
  const kira = [
    { id: "k", defaultName: "Kira", source: "wired-character", url: "https://r2.nodaro.ai/kira.png", characterSlug: "kira", characterCanonicalDescription: "short red hair" },
    { id: "k0", defaultName: "Kira / side", source: "wired-character", url: "https://r2.nodaro.ai/kira-side.png", characterSlug: "kira", variantSlug: "side" },
    { id: "k1", defaultName: "Kira / back", source: "wired-character", url: "https://r2.nodaro.ai/kira-back.png", characterSlug: "kira", variantSlug: "back" },
  ]
  const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
  const reservedId = () => vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]
  const post = (provider: string) =>
    app.inject({
      method: "POST",
      url: "/v1/generate-image",
      payload: { prompt: "@kira:1 at the harbour, @kira:2:side, @kira:3:back", userId: VALID_UUID, provider, connectedReferences: kira },
    })

  beforeEach(() => vi.clearAllMocks())

  it("a character sending its views is one named subject: queued with them, priced as one input item, CHECK === DEBIT", async () => {
    setupSupabaseMock({})
    const res = await post("kling-image-4")
    expect(res.statusCode).toBe(200)
    const q = queued()
    const sent = q.referenceImageUrls as string[]
    expect(sent.length).toBeGreaterThanOrEqual(2)
    const subjects = q.imageSubjects as Array<{ name: string; imageUrls: string[]; description?: string }>
    expect(subjects).toHaveLength(1)
    expect(subjects[0]!.name).toBe("Kira")
    expect(subjects[0]!.imageUrls[0]).toBe("https://r2.nodaro.ai/kira.png")
    expect(subjects[0]!.description).toBe("short red hair")
    const items = sent.length - (subjects[0]!.imageUrls.length - 1)
    expect(reservedId()).toBe(`kling-image-4-i2i:2K:${items}ref`)
    const check = imageCreditIdentifierFor({ prompt: "@kira:1 at the harbour, @kira:2:side, @kira:3:back", provider: "kling-image-4", connectedReferences: kira }, undefined, undefined)
    expect(check).toBe(reservedId())
  })

  it("another model gets no subjects and is priced per image as before", async () => {
    setupSupabaseMock({})
    const res = await post("seedream-5-5")
    expect(res.statusCode).toBe(200)
    expect(queued()).not.toHaveProperty("imageSubjects")
  })
})

describe("Kling Image 4.0 on /v1/generate-image: the limit counts items", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000001"
  const views = ["front", "side", "back"]
  const character = (slug: string, name: string) => [
    { id: `${slug}`, defaultName: name, source: "wired-character", url: `https://r2.nodaro.ai/${slug}.png`, characterSlug: slug },
    ...views.map((v) => ({ id: `${slug}-${v}`, defaultName: `${name} / ${v}`, source: "wired-character", url: `https://r2.nodaro.ai/${slug}-${v}.png`, characterSlug: slug, variantSlug: v })),
  ]
  const mentions = (slug: string) => [`@${slug}:1`, ...views.map((v, i) => `@${slug}:${i + 2}:${v}`)].join(" ")
  const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
  const reservedId = () => vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]

  beforeEach(() => vi.clearAllMocks())

  it("three characters of four views each (12 pictures, 3 items) run, priced as 3 items", async () => {
    setupSupabaseMock({})
    const refs = [...character("kira", "Kira"), ...character("max", "Max"), ...character("ana", "Ana")]
    const prompt = `${mentions("kira")} ${mentions("max")} ${mentions("ana")} at the harbour`
    const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { prompt, userId: VALID_UUID, provider: "kling-image-4", connectedReferences: refs } })
    expect(res.statusCode, res.body).toBe(200)
    const q = queued()
    expect((q.referenceImageUrls as string[]).length).toBe(12)
    expect((q.imageSubjects as unknown[]).length).toBe(3)
    expect(reservedId()).toBe("kling-image-4-i2i:2K:3ref")
  })

  it("eleven reference images (11 items) are refused before anything is held, saying to remove 1", async () => {
    setupSupabaseMock({})
    const refs = Array.from({ length: 11 }, (_, i) => `https://r2.nodaro.ai/r-${i}.png`)
    const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { prompt: "x", userId: VALID_UUID, provider: "kling-image-4", referenceImageUrls: refs } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("takes at most 10 input items")
    expect(res.json().error.message).toContain("remove 1")
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })
})

describe("Kling Image 4.0: the editor Run's flat request groups a character as the workflow run does", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000001"
  const reservedId = () => vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]
  const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>
  beforeEach(() => vi.clearAllMocks())

  // What the editor posts (api.generateImage): a prompt it assembled, flat
  // references, and which character each came from.
  const editorBody = (slugs: string[]) => {
    const refs = slugs.flatMap((slug) => ["front", "side", "back", "smile"].map((v) => ({ url: `https://r2.nodaro.ai/${slug}-${v}.png`, characterSlug: slug, variantSlug: v === "front" ? undefined : v, defaultName: slug })))
    return {
      prompt: "Image 1 and Image 2 at the harbour",
      userId: VALID_UUID,
      provider: "kling-image-4",
      referenceImageUrls: refs.map((r) => r.url),
      referenceCharacters: refs.map(({ variantSlug, ...r }) => (variantSlug ? { ...r, variantSlug } : r)),
    }
  }

  it("one 4-view character is one subject, one item (33 charged at 2K, not 38)", async () => {
    setupSupabaseMock({})
    const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: editorBody(["kira"]) })
    expect(res.statusCode, res.body).toBe(200)
    expect((queued().imageSubjects as unknown[]).length).toBe(1)
    expect(reservedId()).toBe("kling-image-4-i2i:2K:1ref")
    expect(imageCreditIdentifierFor(editorBody(["kira"]), undefined, undefined)).toBe("kling-image-4-i2i:2K:1ref")
  })

  it("a character over the provider's text limits runs as on a workflow: accepted, its subject cut the same way", async () => {
    setupSupabaseMock({})
    const long = editorBody(["kira"])
    const description = "d".repeat(5000)
    const defaultName = "N".repeat(300)
    const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { ...long, referenceCharacters: long.referenceCharacters.map((r) => ({ ...r, description, defaultName, characterCanonicalDescription: description })) } })
    expect(res.statusCode, res.body).toBe(200)
    const editorSubjects = queued().imageSubjects as Array<{ name: string; description?: string }>
    const workflowSubjects = klingImage4Subjects("kling-image-4", long.referenceCharacters.map((r) => ({ ...r, description, defaultName, characterCanonicalDescription: description })), long.referenceImageUrls)
    expect(editorSubjects).toEqual(workflowSubjects)
  })

  it("three 4-view characters run as three items", async () => {
    setupSupabaseMock({})
    const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: editorBody(["kira", "maxi", "anna"]) })
    expect(res.statusCode, res.body).toBe(200)
    expect(reservedId()).toBe("kling-image-4-i2i:2K:3ref")
  })
})

describe("a model that makes no sets and names no subjects ignores imageSetCount and referenceCharacters, as before they existed", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000001"
  beforeEach(() => vi.clearAllMocks())
  const base = { prompt: "a lighthouse", userId: VALID_UUID, provider: "nano-banana" }
  const reservedId = () => vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]
  const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown>

  it("no 400 for a malformed, over-long or over-range value; priced and sent as without them", async () => {
    setupSupabaseMock({})
    const plain = await app.inject({ method: "POST", url: "/v1/generate-image", payload: base })
    expect(plain.statusCode, plain.body).toBe(200)
    const plainId = reservedId()
    for (const extra of [
      { referenceCharacters: "not a list" },
      { referenceCharacters: [null, 3, { url: "nope" }] },
      { referenceCharacters: Array.from({ length: 50 }, (_, i) => ({ url: `https://r2.nodaro.ai/${i}.png`, characterSlug: "kira" })) },
      { imageSetCount: 11 },
      { imageSetCount: "three" },
    ]) {
      setupSupabaseMock({})
      const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { ...base, ...extra } })
      expect(res.statusCode, `${JSON.stringify(extra)}: ${res.body}`).toBe(200)
      expect(reservedId()).toBe(plainId)
      expect(queued().imageSetCount).toBeUndefined()
      expect(queued().referenceCharacters).toBeUndefined()
    }
  })

  it("a set beside a batch count is not refused either (the body parses, without the set)", () => {
    const parsed = parseGenerateImageRequest({ ...base, imageSetCount: 3, count: 2 })
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.imageSetCount).toBeUndefined()
  })

  it("Kling Image 4.0 still validates them", async () => {
    setupSupabaseMock({})
    for (const extra of [{ imageSetCount: 11 }, { imageSetCount: 3, count: 2 }, { referenceCharacters: [{ url: "nope" }] }]) {
      const res = await app.inject({ method: "POST", url: "/v1/generate-image", payload: { ...base, provider: "kling-image-4", ...extra } })
      expect(res.statusCode, JSON.stringify(extra)).toBe(400)
    }
  })
})
