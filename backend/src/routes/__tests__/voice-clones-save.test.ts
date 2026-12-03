/**
 * The custom-voice routes around a saved designed voice:
 *  - POST /v1/voice-clones/from-design: who may call it, what it validates, how
 *    each outcome of the save (lib/saved-voices.ts) is answered, and that its
 *    brake counts per account;
 *  - GET /v1/voice-clones: what kind each voice is, whether a designed voice
 *    can be saved here, and that it reads only the columns the database has;
 *  - PATCH /v1/voice-clones/:id: a name is the same one line a save takes;
 *  - DELETE /v1/voice-clones/:id: the provider voice goes first, a row is never
 *    removed while its provider voice could not be, and a voice another row
 *    names is left at the provider.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import rateLimit from "@fastify/rate-limit"

const state = vi.hoisted(() => ({
  enabled: true,
  limit: 2,
  key: "test-key" as string | undefined,
  rows: [] as Array<Record<string, unknown>>,
  selected: [] as string[],
  single: { data: null as unknown, error: null as { code?: string; message?: string } | null },
  writeError: null as { message: string } | null,
  deleted: [] as Array<[string, unknown]>,
  updated: [] as Array<Record<string, unknown>>,
}))

const mocks = vi.hoisted(() => ({
  saveDesignedVoice: vi.fn(),
  savedVoicesDeploymentRefusal: vi.fn(),
  savedVoicesPlanRefusal: vi.fn(),
  providerVoiceIsRecorded: vi.fn(),
  deleteProviderVoice: vi.fn(),
}))

vi.mock("@/lib/config.js", () => ({
  config: {
    get ELEVENLABS_API_KEY() {
      return state.key
    },
    EDITION: "cloud",
  },
  savedVoicesEnabled: () => state.enabled,
  savedVoicesPerUser: () => state.limit,
  savedVoiceSavesPerPeriod: () => 6,
  savedVoicesTotalMax: () => null,
  SAVED_VOICES_PERIOD_DAYS: 30,
  isBusiness: () => false,
  isCloud: () => true,
  isCommunity: () => false,
  hasAdmin: () => true,
  hasCredits: () => true,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      let mode: "read" | "delete" | "update" = "read"
      const chain: Record<string, unknown> = {
        select: (columns: string) => {
          state.selected.push(columns)
          return chain
        },
        order: async () => ({ data: state.rows, error: null }),
        single: async () => state.single,
        delete: () => {
          mode = "delete"
          return chain
        },
        update: (values: Record<string, unknown>) => {
          mode = "update"
          state.updated.push(values)
          return chain
        },
        eq: (column: string, value: unknown) => {
          if (mode === "delete") state.deleted.push([column, value])
          return chain
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ data: null, error: state.writeError }),
      }
      return chain
    },
  },
}))

vi.mock("@/lib/billing-provider.js", () => ({
  billingSurface: () => ({ canAccount: false, deploymentPayer: false }),
  getBillingProvider: () => ({ account: async () => null }),
}))
vi.mock("@/lib/public-job-data.js", () => ({ TRASHED_JOB_COLUMN: "deleted_at" }))
vi.mock("@/lib/availability-viewer.js", () => ({ isNodeDeniedForUser: async () => false }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn() }))
vi.mock("@/lib/saved-voices.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/saved-voices.js")>()),
  saveDesignedVoice: mocks.saveDesignedVoice,
  savedVoicesDeploymentRefusal: mocks.savedVoicesDeploymentRefusal,
  savedVoicesPlanRefusal: mocks.savedVoicesPlanRefusal,
  providerVoiceIsRecorded: mocks.providerVoiceIsRecorded,
}))
vi.mock("@/providers/elevenlabs/voice-from-preview.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/elevenlabs/voice-from-preview.js")>()),
  deleteProviderVoice: mocks.deleteProviderVoice,
}))

import { VOICE_CLONING_RETIRED_MESSAGE, voiceCloneRoutes } from "../voice-clones.js"

const USER = "00000000-0000-4000-8000-000000000001"
const OTHER_USER = "00000000-0000-4000-8000-000000000002"
const JOB = "11111111-2222-4333-8444-555555555555"
const ROW_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
const VOICE = "voiceDDDDeeeeFFFFggg2"

const row = (over: Record<string, unknown> = {}) => ({
  id: ROW_ID,
  user_id: USER,
  name: "Narrator",
  description: "A warm, low narrator",
  elevenlabs_voice_id: VOICE,
  sample_audio_url: "https://media.example.com/audio/job.mp3",
  preview_url: null,
  gender: null,
  accent: null,
  source: "design",
  source_job_id: JOB,
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  ...over,
})

/**
 * The app under test. A request names its caller with `__userId` and, for an
 * OAuth app, its granted scopes with `__scopes`; without `__userId` it is anonymous.
 */
async function buildApp(opts: { limiter?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  if (opts.limiter) await app.register(rateLimit, { global: false })
  app.addHook("onRequest", async (req) => {
    const q = req.query as Record<string, string | undefined>
    if (q.__userId) req.userId = q.__userId
    if (q.__scopes !== undefined) {
      ;(req as { appAuthorization?: unknown }).appAuthorization = {
        appId: "app1",
        authorizationId: "auth1",
        scopes: q.__scopes ? q.__scopes.split(",") : [],
      }
    }
  })
  await app.register(voiceCloneRoutes)
  await app.ready()
  return app
}

const asUser = `__userId=${USER}`
const save = (app: FastifyInstance, payload: unknown, query = asUser, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/v1/voice-clones/from-design?${query}`, payload: payload as Record<string, unknown>, headers })

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(state, {
    enabled: true,
    limit: 2,
    key: "test-key",
    rows: [],
    selected: [],
    single: { data: { elevenlabs_voice_id: VOICE }, error: null },
    writeError: null,
    deleted: [],
    updated: [],
  })
  mocks.saveDesignedVoice.mockResolvedValue({ ok: true, created: true, voice: row() })
  mocks.savedVoicesDeploymentRefusal.mockResolvedValue(undefined)
  mocks.savedVoicesPlanRefusal.mockResolvedValue(undefined)
  mocks.providerVoiceIsRecorded.mockResolvedValue(false)
  mocks.deleteProviderVoice.mockResolvedValue(true)
})

describe("POST /v1/voice-clones/from-design", () => {
  it("needs a signed-in user", async () => {
    const app = await buildApp()
    const res = await save(app, { jobId: JOB, name: "Narrator" }, "")
    expect(res.statusCode).toBe(401)
    expect(mocks.saveDesignedVoice).not.toHaveBeenCalled()
    await app.close()
  })

  it("an OAuth app needs assets:write", async () => {
    const app = await buildApp()
    const readOnly = await save(app, { jobId: JOB, name: "Narrator" }, `${asUser}&__scopes=assets:read,workflows:execute`)
    expect(readOnly.statusCode).toBe(403)
    expect(mocks.saveDesignedVoice).not.toHaveBeenCalled()
    const writer = await save(app, { jobId: JOB, name: "Narrator" }, `${asUser}&__scopes=assets:write`)
    expect(writer.statusCode).toBe(201)
    await app.close()
  })

  it.each([
    ["no job", { name: "Narrator" }],
    ["a job id that is no uuid", { jobId: "previewAAAAbbbbCCCC1", name: "Narrator" }],
    ["no name", { jobId: JOB }],
    ["a blank name", { jobId: JOB, name: "   " }],
    ["a name over the limit", { jobId: JOB, name: "n".repeat(101) }],
    ["a name of more than one line", { jobId: JOB, name: "Narr\nator" }],
    ["a name that reorders the text around it", { jobId: JOB, name: "Narrator‮gnp.exe" }],
  ])("refuses %s before anything is read", async (_label, payload) => {
    const app = await buildApp()
    const res = await save(app, payload)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(mocks.saveDesignedVoice).not.toHaveBeenCalled()
    await app.close()
  })

  it("saves the caller's own job under the trimmed name and answers the voice", async () => {
    const app = await buildApp()
    const res = await save(app, { jobId: JOB, name: "  Narrator  ", voiceDescription: "ignored", generatedVoiceId: "ignored" })
    expect(res.statusCode).toBe(201)
    // Nothing but the job and the name reaches the save: no description, no preview id of the caller's.
    expect(mocks.saveDesignedVoice).toHaveBeenCalledWith({ userId: USER, jobId: JOB, name: "Narrator" })
    expect(res.json()).toEqual({
      id: ROW_ID,
      name: "Narrator",
      description: "A warm, low narrator",
      elevenlabsVoiceId: VOICE,
      sampleAudioUrl: "https://media.example.com/audio/job.mp3",
      previewUrl: null,
      gender: null,
      accent: null,
      source: "design",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    })
    await app.close()
  })

  it("answers 200 with the voice a job was already saved as", async () => {
    mocks.saveDesignedVoice.mockResolvedValueOnce({ ok: true, created: false, voice: row() })
    const app = await buildApp()
    const res = await save(app, { jobId: JOB, name: "Narrator" })
    expect(res.statusCode).toBe(200)
    expect(res.json().elevenlabsVoiceId).toBe(VOICE)
    await app.close()
  })

  it.each([
    [503, "feature_disabled"],
    [403, "node_not_available"],
    [403, "paid_plan_required"],
    [503, "plan_unavailable"],
    [404, "job_not_found"],
    [409, "limit_reached"],
    [409, "monthly_limit_reached"],
    [410, "preview_expired"],
    [503, "saved_voices_full"],
    [502, "provider_error"],
  ])("answers a refusal as it comes (%i %s)", async (status, code) => {
    mocks.saveDesignedVoice.mockResolvedValueOnce({ ok: false, status, code, message: "the sentence" })
    const app = await buildApp()
    const res = await save(app, { jobId: JOB, name: "Narrator" })
    expect(res.statusCode).toBe(status)
    expect(res.json()).toEqual({ error: { code, message: "the sentence" } })
    await app.close()
  })

  it("a failure of the save is a server error with no detail", async () => {
    mocks.saveDesignedVoice.mockRejectedValueOnce(new Error("saved voices: the voice could not be recorded: relation missing"))
    const app = await buildApp()
    const res = await save(app, { jobId: JOB, name: "Narrator" })
    expect(res.statusCode).toBe(500)
    expect(JSON.stringify(res.json())).not.toContain("relation missing")
    await app.close()
  })

  it("its brake counts per account, whatever credential each request carries", async () => {
    const app = await buildApp({ limiter: true })
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) {
      // A fresh credential every time: a refreshed session, another API token.
      const res = await save(app, { jobId: JOB, name: "Narrator" }, asUser, { authorization: `Bearer token-${i}` })
      statuses.push(res.statusCode)
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 201, 429])
    // Another account has its own count.
    const other = await save(app, { jobId: JOB, name: "Narrator" }, `__userId=${OTHER_USER}`, { authorization: "Bearer token-0" })
    expect(other.statusCode).toBe(201)
    await app.close()
  })
})

describe("GET /v1/voice-clones", () => {
  const list = (app: FastifyInstance, query = asUser) => app.inject({ method: "GET", url: `/v1/voice-clones?${query}` })

  it("says what kind each voice is, and whether a designed voice can be saved here", async () => {
    state.rows = [row(), row({ id: "clone-1", name: "Old clone", source: "clone", source_job_id: null }), row({ id: "legacy", name: "Before the column", source: undefined })]
    const app = await buildApp()
    const res = await list(app)
    expect(res.statusCode).toBe(200)
    const body = res.json() as { voiceClones: Array<{ name: string; source: string }>; savedVoices: unknown }
    expect(body.voiceClones.map((v) => [v.name, v.source])).toEqual([
      ["Narrator", "design"],
      ["Old clone", "clone"],
      ["Before the column", "clone"],
    ])
    expect(body.savedVoices).toEqual({ enabled: true, upgradeRequired: false, limit: 2, used: 1 })
    expect(state.selected[0]).toContain("source_job_id")
    await app.close()
  })

  it("tells an account with no subscription that the save needs one, and still offers it", async () => {
    mocks.savedVoicesPlanRefusal.mockResolvedValueOnce({ ok: false, status: 403, code: "paid_plan_required", message: "upgrade" })
    const app = await buildApp()
    expect((await list(app)).json().savedVoices).toEqual({ enabled: true, upgradeRequired: true, limit: 2, used: 0 })
    await app.close()
  })

  it("does not call a plan that could not be read a free one", async () => {
    mocks.savedVoicesPlanRefusal.mockResolvedValueOnce({ ok: false, status: 503, code: "plan_unavailable", message: "later" })
    const app = await buildApp()
    expect((await list(app)).json().savedVoices).toMatchObject({ enabled: true, upgradeRequired: false })
    await app.close()
  })

  it("offers no save where the deployment closes it for everyone, and asks no plan", async () => {
    mocks.savedVoicesDeploymentRefusal.mockResolvedValueOnce({ ok: false, status: 400, code: "voice_not_available", message: "locked" })
    const app = await buildApp()
    expect((await list(app)).json().savedVoices).toEqual({ enabled: false, upgradeRequired: false, limit: 2, used: 0 })
    expect(mocks.savedVoicesPlanRefusal).not.toHaveBeenCalled()
    await app.close()
  })

  it("with saving switched off it reads only the columns every database has", async () => {
    state.enabled = false
    mocks.savedVoicesDeploymentRefusal.mockResolvedValueOnce({ ok: false, status: 503, code: "feature_disabled", message: "off" })
    state.rows = [row({ source: undefined, source_job_id: undefined })]
    const app = await buildApp()
    const res = await list(app)
    expect(res.statusCode).toBe(200)
    expect(state.selected[0]).not.toContain("source")
    expect(res.json().voiceClones[0].source).toBe("clone")
    expect(res.json().savedVoices).toEqual({ enabled: false, upgradeRequired: false, limit: 2, used: 0 })
    await app.close()
  })

  it("an OAuth app needs assets:read", async () => {
    const app = await buildApp()
    expect((await list(app, `${asUser}&__scopes=workflows:execute`)).statusCode).toBe(403)
    expect((await list(app, `${asUser}&__scopes=assets:read`)).statusCode).toBe(200)
    await app.close()
  })
})

describe("PATCH /v1/voice-clones/:id", () => {
  const rename = (app: FastifyInstance, name: unknown, query = asUser) =>
    app.inject({ method: "PATCH", url: `/v1/voice-clones/${ROW_ID}?${query}`, payload: { name } as Record<string, unknown> })

  it("keeps the voice under the trimmed name", async () => {
    const app = await buildApp()
    const res = await rename(app, "  Host  ")
    expect(res.statusCode).toBe(200)
    expect(state.updated[0]).toMatchObject({ name: "Host" })
    await app.close()
  })

  it.each([
    ["a blank name", "   "],
    ["a name over the limit", "n".repeat(101)],
    ["a name of more than one line", "Ho\nst"],
    ["a name with an escape sequence", "Host\u001b[31m"],
    ["a name that reorders the text around it", "Host⁦x"],
  ])("refuses %s, as a save does", async (_label, name) => {
    const app = await buildApp()
    const res = await rename(app, name)
    expect(res.statusCode).toBe(400)
    expect(state.updated).toEqual([])
    await app.close()
  })

  it("an OAuth app needs assets:write", async () => {
    const app = await buildApp()
    expect((await rename(app, "Host", `${asUser}&__scopes=assets:read`)).statusCode).toBe(403)
    expect(state.updated).toEqual([])
    expect((await rename(app, "Host", `${asUser}&__scopes=assets:write`)).statusCode).toBe(200)
    await app.close()
  })
})

describe("DELETE /v1/voice-clones/:id", () => {
  const remove = (app: FastifyInstance, query = asUser) => app.inject({ method: "DELETE", url: `/v1/voice-clones/${ROW_ID}?${query}` })

  it("removes the provider voice, then the caller's row", async () => {
    const app = await buildApp()
    const res = await remove(app)
    expect(res.statusCode).toBe(200)
    expect(mocks.providerVoiceIsRecorded).toHaveBeenCalledWith(VOICE, ROW_ID)
    expect(mocks.deleteProviderVoice).toHaveBeenCalledWith(VOICE)
    expect(state.deleted).toEqual([["id", ROW_ID], ["user_id", USER]])
    await app.close()
  })

  it("keeps the row when the provider could not remove the voice, so its slot is not lost", async () => {
    mocks.deleteProviderVoice.mockResolvedValueOnce(false)
    const app = await buildApp()
    const res = await remove(app)
    expect(res.statusCode).toBe(502)
    expect(res.json().error.code).toBe("provider_error")
    expect(state.deleted).toEqual([])
    await app.close()
  })

  it("leaves a voice another row names at the provider, and removes the row alone", async () => {
    mocks.providerVoiceIsRecorded.mockResolvedValueOnce(true)
    const app = await buildApp()
    const res = await remove(app)
    expect(res.statusCode).toBe(200)
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    expect(state.deleted).toEqual([["id", ROW_ID], ["user_id", USER]])
    await app.close()
  })

  it("removes nothing when it cannot read whether another row names the voice", async () => {
    mocks.providerVoiceIsRecorded.mockRejectedValueOnce(new Error("saved voices: the voice list could not be read: timeout"))
    const app = await buildApp()
    const res = await remove(app)
    expect(res.statusCode).toBe(500)
    expect(JSON.stringify(res.json())).not.toContain("timeout")
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    expect(state.deleted).toEqual([])
    await app.close()
  })

  it("removes the row alone where there is no provider key", async () => {
    state.key = undefined
    const app = await buildApp()
    const res = await remove(app)
    expect(res.statusCode).toBe(200)
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    expect(state.deleted).toEqual([["id", ROW_ID], ["user_id", USER]])
    await app.close()
  })

  it("answers 404 for a voice that is not the caller's, touching nothing", async () => {
    state.single = { data: null, error: { code: "PGRST116", message: "no rows" } }
    const app = await buildApp()
    const res = await remove(app)
    expect(res.statusCode).toBe(404)
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    await app.close()
  })

  it("an OAuth app needs assets:write", async () => {
    const app = await buildApp()
    expect((await remove(app, `${asUser}&__scopes=assets:read,workflows:execute`)).statusCode).toBe(403)
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    expect(state.deleted).toEqual([])
    expect((await remove(app, `${asUser}&__scopes=assets:write`)).statusCode).toBe(200)
    await app.close()
  })
})

describe("the retired cloning routes", () => {
  it("point a caller at designing and saving a voice", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: `/v1/voice-clones/from-url?${asUser}`, payload: { name: "x", audioUrl: "https://example.com/a.mp3" } })
    expect(res.statusCode).toBe(410)
    expect(res.json().error.message).toBe(VOICE_CLONING_RETIRED_MESSAGE)
    expect(VOICE_CLONING_RETIRED_MESSAGE).toContain("/v1/voice-clones/from-design")
    await app.close()
  })
})
