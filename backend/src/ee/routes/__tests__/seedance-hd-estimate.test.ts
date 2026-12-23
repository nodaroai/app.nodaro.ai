import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import {
  SEEDANCE_DRAFT_FINALIZE_MAX_SEC,
  SEEDANCE_DRAFT_FINALIZE_MIN_SEC,
  SEEDANCE_DRAFT_MODELS,
} from "@nodaro/shared/model-catalog"
import {
  VIDEO_REF_VIDEO_DURATION_LIMITS,
} from "@nodaro/shared/models"

/**
 * POST /v1/credits/seedance-hd-estimate — the price of finalizing a Seedance
 * 2.5 draft at 1080p, read without creating a job or reserving anything.
 *
 * Named draft → the exact price its reservation will hold (the resolver's
 * plan, priced through `seedanceDraftFinalizeChargedCredits`); a refusal is
 * the resolver's own coded 4xx, never a 500. No draft named → the lowest price
 * ANY draft can finalize for ("from N").
 */

const resolver = vi.hoisted(() => ({
  result: { ok: true } as Record<string, unknown>,
  calls: [] as Array<Record<string, unknown>>,
  throws: false,
}))
vi.mock("../../../lib/seedance-draft-finalize.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/seedance-draft-finalize.js")>()),
  resolveSeedanceDraftFinalize: async (args: Record<string, unknown>) => {
    resolver.calls.push(args)
    if (resolver.throws) throw new Error("draft lookup failed: connection reset")
    return resolver.result
  },
}))
// A route's refusal of the draft's finish, when a test sets one (decided 2026-12-23); else the real answer.
const routed = vi.hoisted(() => ({ refusal: null as Error | null }))
vi.mock("../../billing/video-route-admission.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../billing/video-route-admission.js")>()
  return {
    ...real,
    routedFinalizeCredits: async (...args: Parameters<typeof real.routedFinalizeCredits>) => {
      if (routed.refusal) throw routed.refusal
      return real.routedFinalizeCredits(...args)
    },
  }
})
// No model_pricing rows: every id prices from STATIC_CREDIT_COSTS.
vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  return { supabase: { from: () => chain } }
})
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 0 }) }))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))

import { registerSeedanceHdEstimate } from "../seedance-hd-estimate.js"
import { STATIC_CREDIT_COSTS } from "../../billing/credits.js"
import { seedanceDraftFinalizeRefBaseCredits } from "../../billing/seedance2-ref-video-credits.js"

const URL_ = "/v1/credits/seedance-hd-estimate"
const PLAN = {
  ok: true,
  sourceJobId: "11111111-2222-4333-8444-555555555555",
  draftTaskId: "task-draft",
  outputSec: 4,
  hasRefVideo: false,
  refVideoDurationsSec: [],
  creditId: "seedance-2-5-hd:4s",
}

describe("POST /v1/credits/seedance-hd-estimate", () => {
  let app: FastifyInstance

  beforeEach(async () => {
    resolver.calls = []
    resolver.result = PLAN
    resolver.throws = false
    routed.refusal = null
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      const user = req.headers["x-test-user"]
      if (typeof user === "string") req.userId = user
      // The internal lane as the auth hook reads it (the real hook: lib/__tests__/child-source-trust.test.ts).
      const internalUser = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] !== undefined && typeof internalUser === "string") {
        req.userId = internalUser
        req.authKind = "internal"
      }
    })
    registerSeedanceHdEstimate(app)
    await app.ready()
  })
  afterEach(async () => { await app.close() })

  const post = (payload: Record<string, unknown>, user: string | null = "user-a") =>
    app.inject({ method: "POST", url: URL_, payload, headers: user ? { "x-test-user": user } : {} })

  it("a caller's child source is refused like a missing one: the gate is asked with allowChildSource false", async () => {
    await post({ sourceJobId: PLAN.sourceJobId })
    const { mcpInject } = await import("../../../lib/mcp/internal-request.js")
    const { newSession } = await import("../../../lib/mcp/session.js")
    await mcpInject(app, newSession({ userId: "user-a", scopes: [], clientName: "Claude" }), { method: "POST", url: URL_, payload: { sourceJobId: PLAN.sourceJobId } })
    expect(resolver.calls.map((c) => c.allowChildSource)).toEqual([false, false])
  })

  it("the plugin toolkit's internalRequest may quote a child (Cast Swap's Full Quality quote of its edit child)", async () => {
    const { buildToolkit } = await import("../../../lib/private-plugins/toolkit.js")
    const res = await buildToolkit().http.internalRequest!(app, { method: "POST", url: URL_, userId: "user-a", payload: { sourceJobId: PLAN.sourceJobId } })
    expect(res.statusCode).toBe(200)
    expect(resolver.calls[0]).toMatchObject({ userId: "user-a", sourceJobId: PLAN.sourceJobId, allowChildSource: true })
  })

  it("needs a signed-in caller", async () => {
    const res = await post({ taskId: "task-draft" }, null)
    expect(res.statusCode).toBe(401)
    expect(resolver.calls).toEqual([])
  })

  it("rejects a malformed body before resolving anything", async () => {
    const res = await post({ taskId: 42 })
    expect(res.statusCode).toBe(400)
    expect(resolver.calls).toEqual([])
  })

  it("prices a named no-reference draft at its own row (4 s → 1580)", async () => {
    const res = await post({ taskId: "task-draft" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { credits: 1580, minimum: false } })
    expect(resolver.calls).toEqual([{ userId: "user-a", taskId: "task-draft", sourceJobId: undefined, allowChildSource: false }])
  })

  it("a 4K finish of a route draft longer than the route finishes at 4K: the run's own refusal and sentence, naming the longest draft", async () => {
    const { draftFinishTooLongRefusal } = await import("../../../lib/video-route-refusal.js")
    routed.refusal = draftFinishTooLongRefusal("seedance-2-5-hd:12s:4k", "4k", 10)
    resolver.result = { ...PLAN, draftTaskId: "alt:route-task-1", outputSec: 12, creditId: "seedance-2-5-hd:12s:4k", resolution: "4k" }
    const res = await post({ taskId: "alt:route-task-1", targetResolution: "4k" })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toEqual({ error: { code: "route_cannot_take_request", reason: "choice_not_offered", message: "A 4K finish is offered for drafts up to 10 seconds. Pick 1080p.", identifier: "seedance-2-5-hd:12s:4k", choice: { setting: "resolution", value: "4k" }, maxDraftSec: 10 } })
  })

  it("prices a named reference-video draft on input + output seconds (4 s in + 4 s out → 1900)", async () => {
    resolver.result = { ...PLAN, hasRefVideo: true, refVideoDurationsSec: [4.04], creditId: "seedance-2-5-hd:4s-ref" }
    const res = await post({ sourceJobId: PLAN.sourceJobId })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { credits: 1900, minimum: false } })
    expect(resolver.calls[0]).toMatchObject({ sourceJobId: PLAN.sourceJobId })
  })

  it.each([
    [403, "forbidden", "You do not own the referenced draft."],
    [404, "draft_not_found", "No Seedance draft was found for that id."],
    [409, "draft_not_ready", "That draft has not finished successfully, so there is nothing to finalize yet."],
    [422, "not_a_draft", "That Seedance 2.5 video was not made as a draft."],
  ])("a %i refusal from the resolver is returned as is", async (status, code, message) => {
    resolver.result = { ok: false, status, code, message }
    const res = await post({ taskId: "task-draft" })
    expect(res.statusCode).toBe(status)
    expect(res.json()).toEqual({ error: { code, message } })
  })

  it("a resolver failure is a sanitized 500, never a raw message", async () => {
    resolver.throws = true
    const res = await post({ taskId: "task-draft" })
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
    expect(res.body).not.toContain("connection reset")
  })

  it("prices the minimum for a Kling draft separately from Seedance", async () => {
    const res = await post({ minimumProvider: "kling-4-5-preview-hd" })
    const prices = Array.from({ length: 42 }, (_, i) => STATIC_CREDIT_COSTS[`kling-4-5-preview-hd:${i + 4}s`]!)
    expect(res.json()).toEqual({ data: { credits: Math.min(...prices), minimum: true } })
  })

  it("with no draft named, answers the lowest price any draft can finalize for — without resolving", async () => {
    const res = await post({})
    expect(res.statusCode).toBe(200)
    expect(resolver.calls).toEqual([])

    // The candidates, priced by the same functions the reservation uses: every
    // no-reference length, and every length with the SHORTEST reference clip
    // the draft model accepts (its declared per-clip minimum).
    const minRefSec = VIDEO_REF_VIDEO_DURATION_LIMITS[SEEDANCE_DRAFT_MODELS[0]]!.minSec
    const candidates: number[] = []
    for (let n = SEEDANCE_DRAFT_FINALIZE_MIN_SEC; n <= SEEDANCE_DRAFT_FINALIZE_MAX_SEC; n++) {
      candidates.push(STATIC_CREDIT_COSTS[`seedance-2-5-hd:${n}s`]!)
      candidates.push(seedanceDraftFinalizeRefBaseCredits({ outputSec: n, refVideoDurationsSec: [minRefSec] }))
    }
    expect(res.json()).toEqual({ data: { credits: Math.min(...candidates), minimum: true } })
  })

  it("the floor is a 2 s reference clip finalized into a 4 s draft: ceil(237.5 × (2 + 4)) = 1425, below the 4 s no-reference 1580", async () => {
    const res = await post({})
    expect(res.json().data.credits).toBe(1425)
    expect(res.json().data.credits).toBeLessThan(STATIC_CREDIT_COSTS["seedance-2-5-hd:4s"]!)
  })

  // The 4K finish (decided 2026-12-19).
  it("a named draft at 4K: the resolver is asked 4K and its 4K row is quoted (4 s → 2510)", async () => {
    resolver.result = { ...PLAN, creditId: "seedance-2-5-hd:4s:4k", resolution: "4k" }
    const res = await post({ taskId: "task-draft", targetResolution: "4k" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { credits: 2510, minimum: false } })
    expect(resolver.calls).toEqual([{ userId: "user-a", taskId: "task-draft", sourceJobId: undefined, allowChildSource: false, resolution: "4k" }])
  })

  it("1080p or 720p asks exactly what no size asks", async () => {
    for (const targetResolution of ["1080p", "720p"]) {
      resolver.calls = []
      const res = await post({ taskId: "task-draft", targetResolution })
      expect(res.json()).toEqual({ data: { credits: 1580, minimum: false } })
      expect(resolver.calls).toEqual([{ userId: "user-a", taskId: "task-draft", sourceJobId: undefined, allowChildSource: false }])
    }
  })

  it("a size the run does not take is a 400, as on the run", async () => {
    const res = await post({ taskId: "task-draft", targetResolution: "2k" })
    expect(res.statusCode).toBe(400)
    expect(resolver.calls).toEqual([])
  })

  it("the 4K floor: the lowest 4K finish any draft can have, above the 1080p floor", async () => {
    const res = await post({ targetResolution: "4k" })
    const minRefSec = VIDEO_REF_VIDEO_DURATION_LIMITS[SEEDANCE_DRAFT_MODELS[0]]!.minSec
    const candidates: number[] = []
    for (let n = SEEDANCE_DRAFT_FINALIZE_MIN_SEC; n <= SEEDANCE_DRAFT_FINALIZE_MAX_SEC; n++) {
      candidates.push(STATIC_CREDIT_COSTS[`seedance-2-5-hd:${n}s:4k`]!)
      candidates.push(seedanceDraftFinalizeRefBaseCredits({ outputSec: n, refVideoDurationsSec: [minRefSec], resolution: "4k" }))
    }
    expect(res.json()).toEqual({ data: { credits: Math.min(...candidates), minimum: true } })
    expect(res.json().data.credits).toBeGreaterThan(1425)
  })

  it("a Kling 4.5 Preview floor has one size", async () => {
    expect((await post({ minimumProvider: "kling-4-5-preview-hd", targetResolution: "4k" })).json())
      .toEqual((await post({ minimumProvider: "kling-4-5-preview-hd" })).json())
  })
})

/**
 * `plannedDraft` (with no draft named): the finalize of a draft not made yet,
 * at the length its run reserves for. Additive: a request naming a draft, and
 * one with neither, are answered exactly as before. The money is held to the
 * server's workflow estimate in
 * ee/billing/__tests__/seedance-draft-finalize-estimate.test.ts.
 */
describe("POST /v1/credits/seedance-hd-estimate with a planned draft", () => {
  let app: FastifyInstance
  const PLANNED = { provider: "seedance-2-5", resolution: "480p", duration: 5, draft: true }

  beforeEach(async () => {
    resolver.calls = []
    resolver.result = PLAN
    resolver.throws = false
    app = Fastify({ logger: false })
    // The app's rate limiter: opt-in per route, as app.ts registers it.
    await app.register((await import("@fastify/rate-limit")).default, { global: false })
    app.addHook("preHandler", async (req) => {
      const user = req.headers["x-test-user"]
      if (typeof user === "string") req.userId = user
    })
    registerSeedanceHdEstimate(app)
    await app.ready()
  })
  afterEach(async () => { await app.close() })

  const post = (payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: URL_, payload, headers: { "x-test-user": "user-a" } })

  it.each([
    [{}, 5],
    [{ duration: "4" }, 4],
    [{ duration: 45 }, 45],
  ] as const)("quotes the Kling HD row for %o", async (options, seconds) => {
    const res = await post({ plannedDraft: { provider: "kling-4-5-preview", ...options } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { credits: STATIC_CREDIT_COSTS[`kling-4-5-preview-hd:${seconds}s`], minimum: false } })
  })

  it.each([
    { duration: -1 }, { duration: 3 }, { duration: 4.5 }, { duration: 46 },
    { referenceVideoUrls: ["https://cdn.example.com/clip.mp4"] }, { unknownReferenceVideos: 1 },
  ])("rejects unsupported Kling draft options %o", async (options) => {
    const res = await post({ plannedDraft: { provider: "kling-4-5-preview", ...options } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("a draft with no reference video: its length's row (5 s → 1980), without resolving anything", async () => {
    const res = await post({ plannedDraft: PLANNED })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { credits: STATIC_CREDIT_COSTS["seedance-2-5-hd:5s"], minimum: false } })
    expect(STATIC_CREDIT_COSTS["seedance-2-5-hd:5s"]).toBe(1980)
    expect(resolver.calls).toEqual([])
  })

  it("a planned draft finished at 4K: its length's 4K row (5 s → the 5 s 4K generation's row)", async () => {
    const res = await post({ plannedDraft: PLANNED, targetResolution: "4k" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { credits: STATIC_CREDIT_COSTS["seedance-2-5-hd:5s:4k"], minimum: false } })
    expect(STATIC_CREDIT_COSTS["seedance-2-5-hd:5s:4k"]).toBe(STATIC_CREDIT_COSTS["seedance-2-5:5s:4k"])
  })

  it("an Auto draft with no reference video: the model's longest take, the 30 s row (11850)", async () => {
    const res = await post({ plannedDraft: { ...PLANNED, duration: -1 } })
    expect(res.json()).toEqual({ data: { credits: 11850, minimum: false } })
  })

  it("a named draft wins: the answer is the named draft's, byte for byte, whatever plannedDraft holds", async () => {
    const named = await post({ taskId: "task-draft" })
    for (const plannedDraft of [PLANNED, { provider: 42 }, "nonsense"]) {
      const both = await post({ taskId: "task-draft", plannedDraft })
      expect(both.statusCode).toBe(named.statusCode)
      expect(both.body).toBe(named.body)
    }
    expect(resolver.calls).toHaveLength(4)
  })

  it.each<[string, Record<string, unknown>]>([
    ["a model that makes no draft", { ...PLANNED, provider: "seedance-2" }],
    ["Draft off", { ...PLANNED, draft: false }],
    ["a malformed clip list", { ...PLANNED, referenceVideoUrls: ["not a url"] }],
    ["too many clips not produced yet", { ...PLANNED, unknownReferenceVideos: 99 }],
  ])("%s is a 400 validation_error", async (_name, plannedDraft) => {
    const res = await post({ plannedDraft })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("an unknown reference task type is ignored, never refused (as the reference-video quote ignores it)", async () => {
    const res = await post({ plannedDraft: { ...PLANNED, referenceTaskType: "from-the-future" } })
    expect(res.json()).toEqual((await post({ plannedDraft: PLANNED })).json())
  })

  it("only a planned-draft quote is rate-limited: a named draft and the minimum carry no rate-limit headers, as before", async () => {
    const limited = await post({ plannedDraft: PLANNED })
    expect(limited.headers["x-ratelimit-limit"]).toBe("60")
    for (const payload of [{ taskId: "task-draft" }, {}, { sourceJobId: PLAN.sourceJobId, plannedDraft: PLANNED }]) {
      const res = await post(payload)
      expect(res.statusCode).toBe(200)
      expect(res.headers["x-ratelimit-limit"], JSON.stringify(payload)).toBeUndefined()
    }
  })
})
