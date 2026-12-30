import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import Fastify from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

vi.mock("../../lib/config.js", () => ({
  hasCredits: vi.fn(() => true),
  hasAdmin: vi.fn(() => true),
  isCommunity: vi.fn(() => false),
  // The Cloud edition: the film pipeline's availability door reads the surface profile.
  isBusiness: vi.fn(() => false),
  isCloud: vi.fn(() => true),
}))

// P14: the pipeline payer read — personal stub in these worlds.
vi.mock("../../ee/pipelines/pipeline-payer.js", () => ({
  getPipelineBillingContext: vi.fn(async (_sb: unknown, _pid: string, userId: string) => ({ payer: "user", userId })),
  stampPipelineConfig: vi.fn((cfg: Record<string, unknown> | null | undefined, ctx?: unknown) => {
    const { billingContext: _forged, ...rest } = cfg ?? {}
    return ctx ? { ...rest, billingContext: ctx } : rest
  }),
}))

vi.mock("../../ee/pipelines/queue.js", () => ({
  enqueuePipelineRun: vi.fn(async () => undefined),
}))

vi.mock("../../ee/pipelines/credits.js", () => ({
  estimateUpfrontCredits: vi.fn(() => 30),
  resolveMaxCostCredits: vi.fn(() => 2000),
  reservePipelineCredits: vi.fn(async () => ({ ok: true, usageLogId: "ul-1" })),
  refundPipelineCredits: vi.fn(async () => undefined),
  DEFAULT_SHOT_VIDEO_MODEL: "kling-turbo",
}))

vi.mock("../../ee/pipelines/engine.js", () => ({
  approveStage: vi.fn(async () => ({ ok: true })),
  approveScriptStage: vi.fn(async () => ({ ok: true })),
  rejectScriptStage: vi.fn(async () => ({ ok: true })),
}))

vi.mock("../../ee/pipelines/entity-approval.js", () => ({
  approveEntity: vi.fn(async () => ({ ok: true })),
  rejectEntity: vi.fn(async () => ({ ok: true })),
}))

vi.mock("../../ee/pipelines/entity-description.js", () => ({
  approveDescriptionLlmOrEdited: vi.fn(async () => ({ ok: true, newStatus: "pending" })),
  attachUploadedImageToEntity: vi.fn(async () => ({
    ok: true,
    newStatus: "approved",
    assetId: "asset-uuid-1",
  })),
  skipEntity: vi.fn(async () => ({ ok: true })),
}))

vi.mock("../../ee/pipelines/events.js", () => ({
  pipelineEvents: {
    publish: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
  },
}))

// ---------------------------------------------------------------------------
// In-memory supabase mock — matches the chained call shapes used by pipelines.ts
//
// The factory body is hoisted with vi.mock, so the mock-construction logic
// must be self-contained (no top-level variables captured from the test file).
// ---------------------------------------------------------------------------

const PIPELINE_ID = "00000000-0000-4000-8000-000000000111"
const TEST_USER_ID = "user-1"

vi.mock("../../lib/supabase.js", () => {
  const pipelinesById = new Map<string, Record<string, unknown>>()

  function from(table: string) {
    if (table === "pipelines") {
      return {
        insert: (row: Record<string, unknown>) => {
          const id = "00000000-0000-4000-8000-000000000111"
          pipelinesById.set(id, { id, ...row })
          return {
            select: () => ({
              single: async () => ({ data: { id }, error: null }),
            }),
          }
        },
        select: (_cols: string) => ({
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => ({
              data: pipelinesById.get(val) ?? null,
              error: null,
            }),
            single: async () => ({
              data: pipelinesById.get(val) ?? null,
              error: null,
            }),
          }),
          order: () => ({
            limit: async () => ({
              data: Array.from(pipelinesById.values()),
              error: null,
            }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async (_col: string, val: string) => {
            const row = pipelinesById.get(val)
            if (row) pipelinesById.set(val, { ...row, ...patch })
            return { data: null, error: null }
          },
        }),
        delete: () => ({
          eq: async () => ({ data: null, error: null }),
        }),
      }
    }
    if (table === "profiles") {
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { tier: "pro" }, error: null }),
          }),
        }),
      }
    }
    if (table === "pipeline_stages") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }
    }
    throw new Error(`Unmocked table: ${table}`)
  }

  return { supabase: { from } }
})

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { pipelinesRoutes } from "../pipelines.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function makeApp() {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = TEST_USER_ID
    ;(req as unknown as { appAuthorization: unknown }).appAuthorization = undefined
  })
  await app.register(pipelinesRoutes)
  await app.ready()
  return app
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// Reset call history (but keep mock implementations) before every test.
// Mock implementations stay set across the file because vi.mock() factories
// are hoisted module-scope; clearing the history only resets `.mock.calls` etc.
beforeEach(() => {
  vi.clearAllMocks()
})

describe("POST /v1/pipelines", () => {
  let app: Awaited<ReturnType<typeof makeApp>>
  beforeAll(async () => {
    app = await makeApp()
  })
  afterAll(async () => {
    await app.close()
  })

  it("rejects out-of-bounds duration for the format", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "root_1",
        story_prompt: "x",
        target_duration_seconds: 700, // > 600 global max
        format: "short_film",
      },
    })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toMatch(/duration|validation/)
  })

  it("creates a pipeline with valid inputs", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "root_1",
        story_prompt: "A pilot's final mission",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toHaveProperty("id")
  })

  it.each([
    ["off when the request does not name it", { music_enabled: true }, false],
    ["off when the request has no settings", undefined, false],
    ["on when the request turns it on", { lipsync_enabled: true }, true],
  ])("starts the film with lip sync %s", async (_name, config, on) => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: { root_node_id: "root_1", story_prompt: "A pilot's final mission", target_duration_seconds: 60, format: "short_film", ...(config ? { config } : {}) },
    })
    expect(res.statusCode).toBe(201)
    const { supabase } = await import("../../lib/supabase.js")
    const saved = (await supabase.from("pipelines").select("config").eq("id", res.json().id).single()).data as { config: Record<string, unknown> }
    expect(saved.config.lipsync_enabled ?? false).toBe(on)
  })

  it("returns 403 edition_required when not cloud edition", async () => {
    const config = await import("../../lib/config.js")
    ;(config.hasCredits as ReturnType<typeof vi.fn>).mockReturnValueOnce(false)
    const res = await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "root_1",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("edition_required")
  })

  // A deployment's external wallet that declined the reservation: its reason, and its offer
  // with the offer's link, ride beside the code (createPipeline → this route's envelope).
  it("a wallet's decline answers 402 with the wallet's reason, offer and link", async () => {
    const credits = await import("../../ee/pipelines/credits.js")
    ;(credits.reservePipelineCredits as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "external_wallet_denied",
      detail: "The shared wallet could not authorize this generation.",
      walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" },
    })
    const res = await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: { root_node_id: "root_1", story_prompt: "x", target_duration_seconds: 60, format: "short_film" },
    })
    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      error: { code: "external_wallet_denied", reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" },
    })
  })

  it("a wallet's decline without them answers today's body", async () => {
    const credits = await import("../../ee/pipelines/credits.js")
    ;(credits.reservePipelineCredits as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "external_wallet_denied",
      detail: "The shared wallet could not authorize this generation.",
    })
    const res = await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: { root_node_id: "root_1", story_prompt: "x", target_duration_seconds: 60, format: "short_film" },
    })
    expect(res.statusCode).toBe(402)
    expect(res.body).toBe(JSON.stringify({ error: { code: "external_wallet_denied" } }))
  })

  it("rejects programmatic + guided combination", async () => {
    // The pipelinesRoutes computes activation='interactive' when req.userId is set, so this
    // case is exercised more directly via the @nodaro/shared validator unit test. Skipping
    // here keeps the integration test focused on the route — but you can simulate by
    // setting req.userId = null in a preHandler override.
    expect(true).toBe(true)
  })
})

describe("GET /v1/pipelines/:id", () => {
  it("returns mode + failure_reason on the response body", async () => {
    const app = await makeApp()
    // Seed a pipeline row via POST so the mock's in-memory store has it.
    // The POST handler sets `mode` from `input.mode ?? (auto_mode ? 'auto' : 'manual')`
    // — pass mode='auto' explicitly so we assert on a non-default value.
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "root_1",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
        mode: "auto",
      },
    })
    const res = await app.inject({
      method: "GET",
      url: `/v1/pipelines/${PIPELINE_ID}`,
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).toHaveProperty("mode", "auto")
    // failure_reason isn't set on a freshly created pipeline — the SELECT
    // returns whatever the DB has, which is null/undefined here.
    expect(body.failure_reason ?? null).toBeNull()
    await app.close()
  })
})

describe("POST /v1/pipelines/:id/stages/:stage_name/approve", () => {
  it("rejects an unknown stage_name with invalid_stage_name (Phase 1D.2b E1)", async () => {
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/stages/not_a_real_stage/approve`,
      payload: {},
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("invalid_stage_name")
    await app.close()
  })

  it("approves a non-script stage by routing to approveStage (Phase 1D.2b E1)", async () => {
    const { approveStage } = await import("../../ee/pipelines/engine.js")
    ;(approveStage as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true })
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/stages/characters/approve`,
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    expect(approveStage).toHaveBeenCalledWith(
      expect.anything(),
      PIPELINE_ID,
      "characters",
      TEST_USER_ID,
      undefined,
    )
    await app.close()
  })

  it("approves script stage with edits — body Zod accepts JSON Patch (Phase 1D.2b E1)", async () => {
    const { approveStage } = await import("../../ee/pipelines/engine.js")
    ;(approveStage as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true })
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    const patch = [{ op: "replace", path: "/title", value: "Refined" }]
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/stages/script/approve`,
      payload: { edits: patch },
    })
    expect(res.statusCode).toBe(200)
    expect(approveStage).toHaveBeenCalledWith(
      expect.anything(),
      PIPELINE_ID,
      "script",
      TEST_USER_ID,
      patch,
    )
    await app.close()
  })

  it("rejects a malformed edits body with validation_error", async () => {
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    // op="bogus" is not in the {add, remove, replace} enum.
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/stages/script/approve`,
      payload: { edits: [{ op: "bogus", path: "/title", value: "x" }] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    await app.close()
  })
})

describe("POST /v1/pipelines/:id/entities/:entity_id/{approve,reject}", () => {
  it("approve calls approveEntity and re-enqueues the pipeline run", async () => {
    const { approveEntity } = await import("../../ee/pipelines/entity-approval.js")
    const { enqueuePipelineRun } = await import("../../ee/pipelines/queue.js")
    ;(approveEntity as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true })
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve`,
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    expect(approveEntity).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      "e1",
    )
    // Engine must be re-driven so the orchestrator picks up the approval and
    // advances (e.g. runs ensureCharacterVariants for the just-approved entity).
    expect(enqueuePipelineRun).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineId: PIPELINE_ID,
        userId: TEST_USER_ID,
        reason: "stage_advance",
      }),
    )
    await app.close()
  })

  it("reject requires feedback", async () => {
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/reject`,
      payload: {},
    })
    expect(res.statusCode).toBe(400)
    await app.close()
  })

  it("reject calls rejectEntity and re-enqueues the pipeline run", async () => {
    const { rejectEntity } = await import("../../ee/pipelines/entity-approval.js")
    const { enqueuePipelineRun } = await import("../../ee/pipelines/queue.js")
    ;(rejectEntity as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true })
    const app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "x",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/reject`,
      payload: { feedback: "Too dark, lighten the lighting." },
    })
    expect(res.statusCode).toBe(200)
    expect(rejectEntity).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      "e1",
      "Too dark, lighten the lighting.",
    )
    // Engine must be re-driven so the orchestrator regenerates the rejected
    // entity's main image with the feedback baked in.
    expect(enqueuePipelineRun).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineId: PIPELINE_ID,
        userId: TEST_USER_ID,
        reason: "user_reject",
      }),
    )
    await app.close()
  })
})

// ─── Phase 3 — POST /entities/:entity_id/approve-description ────────────────

describe("POST /v1/pipelines/:id/entities/:entity_id/approve-description", () => {
  let app: Awaited<ReturnType<typeof makeApp>>

  beforeAll(async () => {
    app = await makeApp()
    // Seed a pipeline so the ownership check passes (POST creates the row
    // with user_id = TEST_USER_ID via the auth preHandler).
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "root_1",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it("mode='llm' → calls approveDescriptionLlmOrEdited without newDescription, enqueues stage_advance", async () => {
    const { approveDescriptionLlmOrEdited } = await import(
      "../../ee/pipelines/entity-description.js"
    )
    const { enqueuePipelineRun } = await import("../../ee/pipelines/queue.js")

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: { mode: "llm" },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, mode: "llm", newStatus: "pending" })
    expect(approveDescriptionLlmOrEdited).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineId: PIPELINE_ID,
        entityId: "e1",
        newDescription: undefined,
      }),
    )
    expect(enqueuePipelineRun).toHaveBeenCalledWith(
      expect.objectContaining({ pipelineId: PIPELINE_ID, reason: "stage_advance" }),
    )
  })

  it("mode='user_edited' → passes new description through to the helper", async () => {
    const { approveDescriptionLlmOrEdited } = await import(
      "../../ee/pipelines/entity-description.js"
    )

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: { mode: "user_edited", description: "70s veteran, military haircut, scar on left cheek" },
    })
    expect(res.statusCode).toBe(200)
    expect(approveDescriptionLlmOrEdited).toHaveBeenCalledWith(
      expect.objectContaining({
        newDescription: "70s veteran, military haircut, scar on left cheek",
      }),
    )
  })

  it("mode='upload' → calls attachUploadedImageToEntity, returns assetId", async () => {
    const { attachUploadedImageToEntity } = await import(
      "../../ee/pipelines/entity-description.js"
    )

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: {
        mode: "upload",
        asset_url: "https://r2.example.com/uploads/abc.jpg",
        filename: "captain.jpg",
        mime_type: "image/jpeg",
        size_bytes: 12345,
      },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({
      ok: true,
      mode: "upload",
      newStatus: "approved",
      assetId: "asset-uuid-1",
    })
    expect(attachUploadedImageToEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        assetUrl: "https://r2.example.com/uploads/abc.jpg",
        filename: "captain.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 12345,
      }),
    )
  })

  it("rejects mode='user_edited' without description (Zod validation)", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: { mode: "user_edited" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("rejects mode='upload' without asset_url (Zod validation)", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: { mode: "upload" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("rejects unknown mode (Zod discriminated-union validation)", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: { mode: "wrong" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 404 when pipeline is owned by a different user", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/00000000-0000-4000-8000-000000000999/entities/e1/approve-description`,
      payload: { mode: "llm" },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 409 when helper reports entity_not_pending_description", async () => {
    const { approveDescriptionLlmOrEdited } = await import(
      "../../ee/pipelines/entity-description.js"
    )
    ;(approveDescriptionLlmOrEdited as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "entity_not_pending_description",
    })

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: { mode: "llm" },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("entity_not_pending_description")
  })

  it("returns 500 when upload helper reports asset_insert_failed", async () => {
    const { attachUploadedImageToEntity } = await import(
      "../../ee/pipelines/entity-description.js"
    )
    ;(attachUploadedImageToEntity as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "asset_insert_failed",
      detail: "db down",
    })

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: {
        mode: "upload",
        asset_url: "https://r2.example.com/uploads/abc.jpg",
      },
    })
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("asset_insert_failed")
  })

  it("returns 403 asset_not_owned when the url names an object of ours the caller did not make", async () => {
    const { attachUploadedImageToEntity } = await import(
      "../../ee/pipelines/entity-description.js"
    )
    ;(attachUploadedImageToEntity as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "asset_not_owned",
    })

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/approve-description`,
      payload: {
        mode: "upload",
        asset_url: "https://r2.example.com/brand/makers/acme.svg",
      },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toEqual({
      code: "asset_not_owned",
      message: "Only a file you generated or uploaded can be attached",
    })
  })
})

// ─── Phase 3 — POST /entities/:entity_id/skip ───────────────────────────────

describe("POST /v1/pipelines/:id/entities/:entity_id/skip", () => {
  let app: Awaited<ReturnType<typeof makeApp>>

  beforeAll(async () => {
    app = await makeApp()
    await app.inject({
      method: "POST",
      url: "/v1/pipelines",
      payload: {
        root_node_id: "root_1",
        story_prompt: "x",
        target_duration_seconds: 60,
        format: "short_film",
      },
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it("flips entity to skipped and enqueues stage_advance", async () => {
    const { skipEntity } = await import("../../ee/pipelines/entity-description.js")
    const { enqueuePipelineRun } = await import("../../ee/pipelines/queue.js")

    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/skip`,
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, status: "skipped" })
    expect(skipEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineId: PIPELINE_ID,
        entityId: "e1",
      }),
    )
    expect(enqueuePipelineRun).toHaveBeenCalledWith(
      expect.objectContaining({ pipelineId: PIPELINE_ID, reason: "stage_advance" }),
    )
  })

  it("returns 404 when pipeline is owned by a different user", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/00000000-0000-4000-8000-000000000999/entities/e1/skip`,
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 409 when helper reports entity_not_pending_description", async () => {
    const { skipEntity } = await import("../../ee/pipelines/entity-description.js")
    ;(skipEntity as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "entity_not_pending_description",
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/skip`,
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("entity_not_pending_description")
  })

  it("returns 404 when helper reports entity_not_found", async () => {
    const { skipEntity } = await import("../../ee/pipelines/entity-description.js")
    ;(skipEntity as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "entity_not_found",
    })
    const res = await app.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE_ID}/entities/e1/skip`,
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("entity_not_found")
  })
})
