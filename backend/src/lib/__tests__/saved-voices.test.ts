/**
 * Saving a designed voice: the doors it passes before anything is created, that
 * the save is recorded before the provider is asked and taken back only when
 * the provider made nothing, what each provider answer becomes, and that a
 * voice the provider made is never left behind (nor one a row names removed).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  enabled: true,
  limit: 2,
  periodLimit: 6,
  totalMax: null as number | null,
  key: "test-key" as string | undefined,
  denied: false,
  locked: false,
  billing: true,
  deploymentPayer: false,
  account: { plan: "pro" } as { plan: string } | null,
  accountThrows: false,
  job: null as Record<string, unknown> | null,
  jobError: null as { message: string } | null,
  jobFilters: [] as Array<[string, unknown]>,
  recordedRows: [] as Array<{ id: string }>,
  recordedError: null as { message: string } | null,
  released: [] as Array<Array<[string, unknown]>>,
  releaseError: null as { message: string } | null,
  reserve: { data: { outcome: "reserved", reservation: "reservation-1" } as unknown, error: null as { message: string } | null },
  write: { data: null as unknown, error: null as { message: string } | null },
}))

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  account: vi.fn(),
  createVoiceFromPreview: vi.fn(),
  deleteProviderVoice: vi.fn(),
  providerVoiceExists: vi.fn(),
  insertAppReport: vi.fn(),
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
  savedVoiceSavesPerPeriod: () => state.periodLimit,
  savedVoicesTotalMax: () => state.totalMax,
  SAVED_VOICES_PERIOD_DAYS: 30,
  isBusiness: () => false,
  isCloud: () => true,
  isCommunity: () => false,
  hasAdmin: () => true,
  hasCredits: () => true,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "jobs") {
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            state.jobFilters.push([column, value])
            return chain
          },
          is: (column: string, value: unknown) => {
            state.jobFilters.push([column, value])
            return chain
          },
          maybeSingle: async () => ({ data: state.job, error: state.jobError }),
        }
        return chain
      }
      if (table === "voice_clones") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          limit: async () => ({ data: state.recordedRows, error: state.recordedError }),
        }
        return chain
      }
      if (table === "designed_voice_saves") {
        const filters: Array<[string, unknown]> = []
        const chain: Record<string, unknown> = {
          delete: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push([column, value])
            return chain
          },
          then: (resolve: (v: unknown) => unknown) => {
            state.released.push(filters)
            return resolve({ error: state.releaseError })
          },
        }
        return chain
      }
      throw new Error(`unexpected table ${table}`)
    },
    rpc: (...args: unknown[]) => mocks.rpc(...args),
  },
}))

vi.mock("@/lib/availability-viewer.js", () => ({ isNodeDeniedForUser: async () => state.denied }))
vi.mock("@/lib/voice-policy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../voice-policy.js")>()),
  voiceLockActive: () => state.locked,
}))
vi.mock("@/lib/billing-provider.js", () => ({
  billingSurface: () => ({ canAccount: state.billing, deploymentPayer: state.deploymentPayer }),
  getBillingProvider: () => ({ account: mocks.account }),
}))
vi.mock("@/lib/public-job-data.js", () => ({ TRASHED_JOB_COLUMN: "deleted_at" }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: mocks.insertAppReport }))
vi.mock("@/providers/elevenlabs/voice-from-preview.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/elevenlabs/voice-from-preview.js")>()),
  createVoiceFromPreview: mocks.createVoiceFromPreview,
  deleteProviderVoice: mocks.deleteProviderVoice,
  providerVoiceExists: mocks.providerVoiceExists,
}))

import {
  providerVoiceIsRecorded,
  saveDesignedVoice,
  savedVoicesDeploymentRefusal,
  savedVoicesPlanRefusal,
  toVoiceClone,
  voiceCloneColumns,
  type SaveDesignedVoiceOutcome,
  type VoiceCloneRow,
} from "../saved-voices.js"
import {
  VoiceAlreadySavedError,
  VoicePreviewBusyError,
  VoicePreviewGoneError,
  VoiceSaveFailedError,
  VoiceStoreFullError,
} from "../../providers/elevenlabs/voice-from-preview.js"

const USER = "00000000-0000-4000-8000-000000000001"
const JOB = "11111111-2222-4333-8444-555555555555"
const PREVIEW = "previewAAAAbbbbCCCC1"
const VOICE = "voiceDDDDeeeeFFFFggg2"
const AUDIO = "https://media.example.com/audio/job.mp3"
const DESCRIPTION = "A warm, low narrator with a soft accent"

const designJob = (over: Record<string, unknown> = {}) => ({
  id: JOB,
  status: "completed",
  input_data: { type: "voice-design", voiceDescription: DESCRIPTION, text: "x" },
  output_data: { audioUrl: AUDIO, generatedVoiceId: PREVIEW },
  ...over,
})

const savedRow = (over: Record<string, unknown> = {}): VoiceCloneRow => ({
  id: "row-1",
  user_id: USER,
  name: "Narrator",
  description: DESCRIPTION,
  elevenlabs_voice_id: VOICE,
  sample_audio_url: AUDIO,
  preview_url: null,
  gender: null,
  accent: null,
  source: "design",
  source_job_id: JOB,
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  ...over,
} as VoiceCloneRow)

const refusal = (outcome: SaveDesignedVoiceOutcome) => {
  if (outcome.ok) throw new Error("expected a refusal")
  return outcome
}

const save = (name = "Narrator") => saveDesignedVoice({ userId: USER, jobId: JOB, name })
const calls = (fn: string) => mocks.rpc.mock.calls.filter(([name]) => name === fn)

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(state, {
    enabled: true,
    limit: 2,
    periodLimit: 6,
    totalMax: null,
    key: "test-key",
    denied: false,
    locked: false,
    billing: true,
    deploymentPayer: false,
    account: { plan: "pro" },
    accountThrows: false,
    job: designJob(),
    jobError: null,
    jobFilters: [],
    recordedRows: [],
    recordedError: null,
    released: [],
    releaseError: null,
    reserve: { data: { outcome: "reserved", reservation: "reservation-1" }, error: null },
    write: { data: { outcome: "created", voice: savedRow() }, error: null },
  })
  mocks.account.mockImplementation(async () => {
    if (state.accountThrows) throw new Error("billing authority unreachable")
    return state.account
  })
  mocks.rpc.mockImplementation(async (name: string) => (name === "reserve_designed_voice_save" ? state.reserve : state.write))
  mocks.createVoiceFromPreview.mockResolvedValue({ voiceId: VOICE, previewUrl: "https://media.example.com/provider-sample.mp3" })
  mocks.deleteProviderVoice.mockResolvedValue(true)
  mocks.providerVoiceExists.mockResolvedValue(true)
  mocks.insertAppReport.mockResolvedValue(true)
})

describe("saveDesignedVoice — what the deployment decides for everyone", () => {
  it("is refused while the deployment has saving switched off, and reads nothing", async () => {
    state.enabled = false
    expect(refusal(await save())).toMatchObject({ status: 503, code: "feature_disabled" })
    expect(mocks.account).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("is refused where the deployment withholds Voice Design from the user", async () => {
    state.denied = true
    expect(refusal(await save())).toMatchObject({ status: 403, code: "node_not_available" })
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("is refused under a voice lock: nobody can vouch for a designed voice's gender", async () => {
    state.locked = true
    expect(refusal(await save())).toMatchObject({ status: 400, code: "voice_not_available" })
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("is refused without a speech provider key", async () => {
    state.key = undefined
    expect(refusal(await save())).toMatchObject({ status: 503, code: "feature_disabled" })
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("answers each of these doors on its own, for the editor to hide the action", async () => {
    expect(await savedVoicesDeploymentRefusal(USER)).toBeUndefined()
    state.locked = true
    expect(await savedVoicesDeploymentRefusal(USER)).toMatchObject({ code: "voice_not_available" })
  })
})

describe("saveDesignedVoice — the account's plan", () => {
  it.each([
    ["a free account", "free"],
    ["an account that only bought credits", "payg"],
  ])("is refused on %s, which is told to subscribe, before the job is read", async (_label, plan) => {
    state.account = { plan }
    const outcome = refusal(await save())
    expect(outcome).toMatchObject({ status: 403, code: "paid_plan_required" })
    expect(outcome.message).toMatch(/needs a subscription/)
    expect(outcome.message).toMatch(/Subscribe to a plan/)
    expect(state.jobFilters).toEqual([])
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it.each(["basic", "standard", "pro", "business", "enterprise"])("lets a subscription through (%s)", async (plan) => {
    state.account = { plan }
    expect(await save()).toMatchObject({ ok: true, created: true })
    expect(mocks.account).toHaveBeenCalledWith(USER)
  })

  it.each([
    ["the billing authority answers nothing", () => { state.account = null }],
    ["the billing authority cannot be reached", () => { state.accountThrows = true }],
  ])("a plan that cannot be read is neither free nor paid: %s", async (_label, arrange) => {
    arrange()
    expect(refusal(await save())).toMatchObject({ status: 503, code: "plan_unavailable" })
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("asks no plan where nothing bills: no account is a free one", async () => {
    state.billing = false
    state.account = { plan: "free" }
    expect(await savedVoicesPlanRefusal(USER)).toBeUndefined()
    expect(await save()).toMatchObject({ ok: true, created: true })
    expect(mocks.account).not.toHaveBeenCalled()
  })

  it("asks no plan where one account pays for the whole deployment", async () => {
    state.deploymentPayer = true
    state.account = { plan: "free" }
    expect(await save()).toMatchObject({ ok: true, created: true })
    expect(mocks.account).not.toHaveBeenCalled()
  })
})

describe("saveDesignedVoice — the job", () => {
  it("reads the job as the caller's own, and never from the Trash", async () => {
    await save()
    expect(state.jobFilters).toEqual(expect.arrayContaining([["id", JOB], ["user_id", USER], ["deleted_at", null]]))
  })

  it.each([
    ["no such job on the account (or one in the Trash)", null, 404, "job_not_found"],
    ["a job of another kind", designJob({ input_data: { type: "text-to-speech" } }), 400, "not_a_voice_design_job"],
    ["a run still in progress", designJob({ status: "processing", output_data: null }), 409, "job_not_completed"],
    ["a run that failed", designJob({ status: "failed", output_data: null }), 409, "job_not_completed"],
    ["a run with no preview", designJob({ output_data: { audioUrl: AUDIO } }), 409, "preview_missing"],
    ["a run with no sample", designJob({ output_data: { generatedVoiceId: PREVIEW } }), 409, "preview_missing"],
  ])("refuses %s", async (_label, job, status, code) => {
    state.job = job
    expect(refusal(await save())).toMatchObject({ status, code })
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it("a database failure is thrown, never read as a refusal", async () => {
    state.jobError = { message: "connection reset" }
    await expect(save()).rejects.toThrow(/connection reset/)
    state.jobError = null
    state.reserve = { data: null, error: { message: "timeout" } }
    await expect(save()).rejects.toThrow(/timeout/)
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })
})

describe("saveDesignedVoice — the limits, asked before the provider is", () => {
  it("asks with the account's limit, its allowance of saves in 30 days and the deployment's ceiling", async () => {
    state.totalMax = 20
    await save()
    expect(calls("reserve_designed_voice_save")[0]![1]).toEqual({
      p_user_id: USER,
      p_job_id: JOB,
      p_limit: 2,
      p_period_limit: 6,
      p_period_days: 30,
      p_total_limit: 20,
    })
  })

  it("sends no ceiling when the deployment has none of its own", async () => {
    await save()
    expect(calls("reserve_designed_voice_save")[0]![1]).toMatchObject({ p_total_limit: null })
  })

  it("answers the voice already saved from this job, creating nothing", async () => {
    state.reserve = { data: { outcome: "existing", voice: savedRow() }, error: null }
    const outcome = await save("Another name")
    expect(outcome).toMatchObject({ ok: true, created: false })
    expect(outcome.ok && outcome.voice.elevenlabs_voice_id).toBe(VOICE)
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
    expect(calls("save_designed_voice")).toEqual([])
  })

  it("refuses at the account's limit of kept voices", async () => {
    state.reserve = { data: { outcome: "limit_reached", count: 2 }, error: null }
    const outcome = refusal(await save())
    expect(outcome).toMatchObject({ status: 409, code: "limit_reached" })
    expect(outcome.message).toContain("2")
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("refuses past the allowance of saves, and says when one is free again", async () => {
    state.reserve = { data: { outcome: "period_limit_reached", count: 6, next_at: "2026-12-20T08:00:00+00:00" }, error: null }
    const outcome = refusal(await save())
    expect(outcome).toMatchObject({ status: 409, code: "monthly_limit_reached" })
    expect(outcome.message).toContain("6 times in any 30 days")
    expect(outcome.message).toContain("2026-12-20")
    expect(outcome.message).toMatch(/does not give a save back/)
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("refuses at the deployment's own ceiling without calling the operators", async () => {
    state.reserve = { data: { outcome: "deployment_full", count: 20 }, error: null }
    expect(refusal(await save())).toMatchObject({ status: 503, code: "saved_voices_full" })
    expect(mocks.insertAppReport).not.toHaveBeenCalled()
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })

  it("throws on an answer it does not know, rather than going on", async () => {
    state.reserve = { data: { outcome: "something_new" }, error: null }
    await expect(save()).rejects.toThrow(/something_new/)
    expect(mocks.createVoiceFromPreview).not.toHaveBeenCalled()
  })
})

describe("saveDesignedVoice — the save", () => {
  it("creates the voice from the job's own preview and description, then records it", async () => {
    const outcome = await save("  Narrator  ")
    expect(outcome).toMatchObject({ ok: true, created: true })
    // The description is the one the run was designed from, never one the caller sends.
    expect(mocks.createVoiceFromPreview).toHaveBeenCalledWith({ generatedVoiceId: PREVIEW, name: "Narrator", description: DESCRIPTION })
    expect(calls("save_designed_voice")[0]![1]).toEqual({
      p_user_id: USER,
      p_job_id: JOB,
      p_name: "Narrator",
      p_description: DESCRIPTION,
      p_voice_id: VOICE,
      p_sample_audio_url: AUDIO,
      p_preview_url: "https://media.example.com/provider-sample.mp3",
      p_limit: 2,
    })
    // The save is spent: its record stays, and nothing is removed.
    expect(state.released).toEqual([])
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
  })

  it.each([
    ["a preview that is gone", () => new VoicePreviewGoneError(), 410, "preview_expired"],
    ["a preview still being prepared", () => new VoicePreviewBusyError(), 409, "preview_not_ready"],
    ["any other refusal of the provider", () => new VoiceSaveFailedError(500, "[text-to-voice 500] boom"), 502, "provider_error"],
    ["a call that never reached the provider", () => new VoiceSaveFailedError(undefined, "[text-to-voice] getaddrinfo ENOTFOUND"), 502, "provider_error"],
  ])("answers %s with its own sentence, records nothing and takes the save back", async (_label, error, status, code) => {
    mocks.createVoiceFromPreview.mockRejectedValueOnce(error())
    const outcome = refusal(await save())
    expect(outcome).toMatchObject({ status, code })
    expect(outcome.message).not.toContain("boom")
    expect(calls("save_designed_voice")).toEqual([])
    expect(state.released).toEqual([[["id", "reservation-1"], ["user_id", USER]]])
    expect(mocks.insertAppReport).not.toHaveBeenCalled()
  })

  it("a full provider account is said plainly and reported to the operators", async () => {
    mocks.createVoiceFromPreview.mockRejectedValueOnce(new VoiceStoreFullError("[text-to-voice 400] voice_limit_reached (30 / 30)"))
    const outcome = refusal(await save())
    expect(outcome).toMatchObject({ status: 503, code: "saved_voices_full" })
    expect(outcome.message).not.toContain("30 / 30")
    expect(mocks.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ node: "saved-voices", kind: "provider-voice-store-full", severity: "error", userId: USER }))
    expect(calls("save_designed_voice")).toEqual([])
    expect(state.released).toHaveLength(1)
  })

  it("a save that did not answer keeps its record and tells the operators: the voice may exist", async () => {
    mocks.createVoiceFromPreview.mockRejectedValueOnce(new VoiceSaveFailedError(undefined, "[text-to-voice] timed out after 60s", true))
    const outcome = refusal(await save())
    expect(outcome).toMatchObject({ status: 502, code: "provider_error" })
    expect(outcome.message).not.toMatch(/Nothing was saved/)
    expect(state.released).toEqual([])
    expect(mocks.insertAppReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "possibly-unrecorded-provider-voice", payload: expect.objectContaining({ jobId: JOB, name: "Narrator" }) }),
    )
    expect(calls("save_designed_voice")).toEqual([])
  })

  it("records the voice an earlier save of this job made and did not get to record", async () => {
    mocks.createVoiceFromPreview.mockRejectedValueOnce(new VoiceAlreadySavedError())
    const outcome = await save()
    expect(outcome).toMatchObject({ ok: true, created: true })
    expect(mocks.providerVoiceExists).toHaveBeenCalledWith(PREVIEW)
    // A saved voice keeps its preview's id; nothing was added now, so this save is not spent.
    expect(calls("save_designed_voice")[0]![1]).toMatchObject({ p_voice_id: PREVIEW, p_preview_url: null })
    expect(state.released).toHaveLength(1)
  })

  it.each([["holds none by that id", false], ["cannot say", undefined]])(
    "refuses when the provider says the preview is already a voice and %s",
    async (_label, exists) => {
      mocks.createVoiceFromPreview.mockRejectedValueOnce(new VoiceAlreadySavedError())
      mocks.providerVoiceExists.mockResolvedValueOnce(exists)
      expect(refusal(await save())).toMatchObject({ status: 502, code: "provider_error" })
      expect(calls("save_designed_voice")).toEqual([])
      expect(state.released).toHaveLength(1)
    },
  )

  it("never removes the voice the saved row names, when another request recorded it first", async () => {
    state.write = { data: { outcome: "existing", voice: savedRow() }, error: null }
    state.recordedRows = [{ id: "row-1" }]
    const outcome = await save()
    expect(outcome).toMatchObject({ ok: true, created: false })
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    expect(mocks.insertAppReport).not.toHaveBeenCalled()
  })

  it("removes the voice it made when the limit was reached meanwhile", async () => {
    state.write = { data: { outcome: "limit_reached", count: 2 }, error: null }
    expect(refusal(await save())).toMatchObject({ status: 409, code: "limit_reached" })
    expect(mocks.deleteProviderVoice).toHaveBeenCalledWith(VOICE)
  })

  it("removes the voice it made when the row could not be written, and throws", async () => {
    state.write = { data: null, error: { message: "insert failed" } }
    await expect(save()).rejects.toThrow(/insert failed/)
    expect(mocks.deleteProviderVoice).toHaveBeenCalledWith(VOICE)
    expect(mocks.insertAppReport).not.toHaveBeenCalled()
  })

  it("reports a voice it could not remove, so its slot is not lost silently", async () => {
    state.write = { data: { outcome: "limit_reached", count: 2 }, error: null }
    mocks.deleteProviderVoice.mockResolvedValueOnce(false)
    await save()
    expect(mocks.insertAppReport).toHaveBeenCalledWith(
      expect.objectContaining({ node: "saved-voices", kind: "orphaned-provider-voice", severity: "error", payload: expect.objectContaining({ providerVoiceId: VOICE }) }),
    )
  })

  it("removes nothing, and reports, when it cannot read whether a row names the voice", async () => {
    state.write = { data: { outcome: "limit_reached", count: 2 }, error: null }
    state.recordedError = { message: "statement timeout" }
    await save()
    expect(mocks.deleteProviderVoice).not.toHaveBeenCalled()
    expect(mocks.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "orphaned-provider-voice" }))
  })
})

describe("providerVoiceIsRecorded", () => {
  it("is true when a row names the voice, and false when none does", async () => {
    expect(await providerVoiceIsRecorded(VOICE)).toBe(false)
    state.recordedRows = [{ id: "row-1" }]
    expect(await providerVoiceIsRecorded(VOICE)).toBe(true)
  })

  it("leaves the caller's own row out", async () => {
    state.recordedRows = [{ id: "row-1" }]
    expect(await providerVoiceIsRecorded(VOICE, "row-1")).toBe(false)
    state.recordedRows = [{ id: "row-1" }, { id: "row-2" }]
    expect(await providerVoiceIsRecorded(VOICE, "row-1")).toBe(true)
  })

  it("throws when the list cannot be read: an unread list is not an empty one", async () => {
    state.recordedError = { message: "statement timeout" }
    await expect(providerVoiceIsRecorded(VOICE)).rejects.toThrow(/statement timeout/)
  })
})

describe("voiceCloneColumns", () => {
  it("reads the two columns of the saved voices only where saving is switched on", () => {
    expect(voiceCloneColumns()).toMatch(/, source, source_job_id$/)
    state.enabled = false
    expect(voiceCloneColumns()).not.toMatch(/source/)
    expect(voiceCloneColumns()).toMatch(/elevenlabs_voice_id/)
  })
})

describe("toVoiceClone", () => {
  it("answers a row in the API's shape, with what kind of voice it is", () => {
    expect(toVoiceClone(savedRow())).toEqual({
      id: "row-1",
      name: "Narrator",
      description: DESCRIPTION,
      elevenlabsVoiceId: VOICE,
      sampleAudioUrl: AUDIO,
      previewUrl: null,
      gender: null,
      accent: null,
      source: "design",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    })
  })

  it("reads a row from before the column as a clone", () => {
    expect(toVoiceClone(savedRow({ source: undefined, source_job_id: undefined })).source).toBe("clone")
  })
})
