// @test-watches backend/src/nodes/suno-remove-fx/*.ts
/**
 * The ONE delivery of a finished Remove FX task (worker.ts `deliverRemoveFx`),
 * run by the worker after its provider call and by the reconcile from the
 * saved task (recover.ts `recover`): both dry files stored under keys built from the job
 * id, the first as the node's audio, both listed as its takes, the provider's
 * own bill recorded, and the reservation committed as held. A job that already
 * ended stores nothing. A result with no file fails (the reconcile refunds).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  status: "processing",
  upload: vi.fn(async (_url: string, key: string, _type?: string, _user?: string) => `https://r2/audio/${key}.mp3`),
  finalize: vi.fn(async (_input: Record<string, unknown>) => ({ ok: true })),
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { user_id: "user-1", status: m.status }, error: null }) }) }) }),
  },
}))
vi.mock("@/lib/storage.js", () => ({ uploadToR2: m.upload }))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: vi.fn() }))
vi.mock("@/workers/shared.js", () => ({ setJobProgress: vi.fn(), withProgressRamp: vi.fn() }))

import { kieRecoveredCostUsd } from "../../../providers/kie/billed-cost.js"
import { kieTaskCreditsConsumed } from "../../../providers/kie/image-cost.js"
import { SUNO_REMOVE_FX_KIE_CREDITS, SUNO_REMOVE_FX_PROVIDER_COST_USD } from "../../../providers/kie/suno-market.js"
import { recover } from "../recover.js"
import { deliverRemoveFx as deliver } from "../worker.js"

/** The delivery as both callers hand it: the cost read from the task's own bill by the one rule. */
const deliverRemoveFx = (d: { jobId: string; result: { taskId: string; files: readonly { url: string; id?: string; duration?: number }[]; kieCredits?: number; providerMs?: number }; claimant: "worker" | "cron" }) =>
  deliver({ ...d, costUsd: kieRecoveredCostUsd(d.result.kieCredits) })

const RESULT = {
  taskId: "t-fx",
  files: [
    { url: "https://p/dry-1.mp3", id: "a1", duration: 128.76 },
    { url: "https://p/dry-2.mp3", id: "b2", duration: 128.76 },
  ],
  kieCredits: 10,
  providerMs: 42_000,
}

beforeEach(() => {
  m.status = "processing"
  m.upload.mockClear()
  m.finalize.mockClear().mockResolvedValue({ ok: true })
})

describe("deliverRemoveFx", () => {
  it("stores both dry files under the job's own keys and returns both as the node's takes", async () => {
    const outcome = await deliverRemoveFx({ jobId: "job-1", result: RESULT, claimant: "worker" })
    expect(outcome).toStrictEqual({ ok: true })
    expect(m.upload.mock.calls).toStrictEqual([
      ["https://p/dry-1.mp3", "job-1", "audio", "user-1"],
      ["https://p/dry-2.mp3", "job-1-v1", "audio", "user-1"],
    ])
    const input = m.finalize.mock.calls[0]![0]
    expect(input).toMatchObject({
      jobId: "job-1",
      claimant: "worker",
      mediaUrl: "https://r2/audio/job-1.mp3",
      extraOutputData: {
        audioUrls: ["https://r2/audio/job-1.mp3", "https://r2/audio/job-1-v1.mp3"],
        trackCount: 2,
        removeFxFiles: [
          { audioUrl: "https://r2/audio/job-1.mp3", id: "a1", duration: 128.76 },
          { audioUrl: "https://r2/audio/job-1-v1.mp3", id: "b2", duration: 128.76 },
        ],
      },
    })
    const result = input.result as Record<string, unknown>
    expect(result.url).toBe("https://r2/audio/job-1.mp3")
    expect(result.providerUsed).toBe("kie")
    expect(result.kieTaskId).toBe("t-fx")
    expect(result.providerMs).toBe(42_000)
  })

  it("records the provider's own bill for the task, and settles as held (no metered charge)", async () => {
    await deliverRemoveFx({ jobId: "job-1", result: RESULT, claimant: "worker" })
    const input = m.finalize.mock.calls[0]![0]
    const result = input.result as Record<string, unknown>
    expect(result.cost).toBeCloseTo(10 * 0.005, 10)
    expect(result.costBasis).toBe("provider_bill")
    expect(result.meteredCost).toBeUndefined()
    expect(input.meteredBaseCredits).toBeUndefined()
  })

  it("a task record with no bill records the provider's listed per-request figure, named as a list price", async () => {
    await deliverRemoveFx({ jobId: "job-1", result: { taskId: "t-fx", files: RESULT.files }, claimant: "cron" })
    const result = m.finalize.mock.calls[0]![0].result as Record<string, unknown>
    expect(result.cost).toBeCloseTo(SUNO_REMOVE_FX_KIE_CREDITS * 0.005, 10)
    expect(result.cost).toBe(SUNO_REMOVE_FX_PROVIDER_COST_USD)
    expect(result.costBasis).toBe("list_price")
    expect(result.meteredCost).toBeUndefined()
  })

  it("a task record that states a zero bill is read as stating none (kieTaskCreditsConsumed): the listed figure, never a false zero", async () => {
    const kieCredits = kieTaskCreditsConsumed({ code: 200, data: { state: "success", creditsConsumed: 0 } })
    expect(kieCredits).toBeUndefined()
    await deliverRemoveFx({ jobId: "job-1", result: { taskId: "t-fx", files: RESULT.files, ...(kieCredits !== undefined ? { kieCredits } : {}) }, claimant: "cron" })
    const result = m.finalize.mock.calls[0]![0].result as Record<string, unknown>
    expect(result.cost).toBe(SUNO_REMOVE_FX_PROVIDER_COST_USD)
    expect(result.costBasis).toBe("list_price")
  })

  it("one file is one take", async () => {
    await deliverRemoveFx({ jobId: "job-1", result: { taskId: "t-fx", files: [RESULT.files[0]!] }, claimant: "worker" })
    const extra = m.finalize.mock.calls[0]![0].extraOutputData as Record<string, unknown>
    expect(extra.audioUrls).toBeUndefined()
    expect(extra.trackCount).toBe(1)
  })

  it.each(["cancelled", "failed", "completed"])("a job that is already %s stores nothing", async (status) => {
    m.status = status
    expect(await deliverRemoveFx({ jobId: "job-1", result: RESULT, claimant: "cron" })).toStrictEqual({ ok: false })
    expect(m.upload).not.toHaveBeenCalled()
    expect(m.finalize).not.toHaveBeenCalled()
  })

  it("a file that cannot be stored fails the delivery as a plain, refundable error", async () => {
    m.upload.mockRejectedValueOnce(new Error("storage is down"))
    await expect(deliverRemoveFx({ jobId: "job-1", result: RESULT, claimant: "worker" })).rejects.toThrow("storage is down")
    expect(m.finalize).not.toHaveBeenCalled()
  })
})

describe("recover (the reconcile's finish from the saved task)", () => {
  const task = (result: unknown, extra: Record<string, unknown> = {}) => ({
    jobId: "job-1", input: { audioUrl: "https://cdn.example.com/a.mp3" }, taskId: "t-fx", providerKind: "kie-standard", result, claimant: "cron" as const, ...extra,
  })
  const DOCUMENTED = {
    resultUrls: ["https://p/dry-1.mp3", "https://p/dry-2.mp3"],
    resultObject: { origin_data: [
      { id: "a1", audio_url: "https://p/dry-1.mp3", duration: 128.76, stem_type_group_name: "Dry" },
      { id: "b2", audio_url: "https://p/dry-2.mp3", duration: 128.76, stem_type_group_name: "Dry" },
    ] },
  }

  it("delivers the saved task's two files exactly as the worker would", async () => {
    expect(await recover(task(DOCUMENTED, { providerCredits: 10, providerMs: 42_000 }))).toStrictEqual({ ok: true })
    expect(m.upload).toHaveBeenCalledTimes(2)
    const input = m.finalize.mock.calls[0]![0]
    expect(input.claimant).toBe("cron")
    expect((input.extraOutputData as { audioUrls: string[] }).audioUrls).toHaveLength(2)
    expect((input.result as { cost: number }).cost).toBeCloseTo(0.05, 10)
  })

  it("a saved task whose record carries no bill is recovered at the listed per-request figure, as the worker records it", async () => {
    await recover(task(DOCUMENTED))
    const result = m.finalize.mock.calls[0]![0].result as { cost: number; costBasis: string }
    expect(result.cost).toBe(SUNO_REMOVE_FX_PROVIDER_COST_USD)
    expect(result.costBasis).toBe("list_price")
  })

  it("a finished task with no file throws: the reconcile fails the job and refunds it", async () => {
    await expect(recover(task({ resultUrls: [] }))).rejects.toThrow()
    expect(m.upload).not.toHaveBeenCalled()
  })
})
