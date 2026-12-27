/**
 * The Remove FX worker (worker.ts): the run's source is sent as it was queued
 * (the file, or a task's track by its ids), its task is saved under the kind
 * the reconcile reads a market task record by (so a job whose worker died is
 * finished from that task, never sent again), and the finished task goes
 * through the one delivery (`deliverRemoveFx`, __tests__/recover.test.ts). A task the provider failed fails the
 * job with that failure, at once: nothing is delivered and the job's failure
 * path refunds it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  removeFx: vi.fn(),
  ownTrack: vi.fn(),
  status: "processing",
  upload: vi.fn(async (_url: string, key: string) => `https://r2/audio/${key}.mp3`),
  finalize: vi.fn(async (_input: Record<string, unknown>) => ({ ok: true })),
  makeOnTaskCreated: vi.fn(),
  assertLink: vi.fn(),
  progress: vi.fn(async () => undefined),
}))

vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: m.makeOnTaskCreated }))
vi.mock("@/lib/link-imports.js", () => ({ assertLinkImportAllowed: m.assertLink, linkImportRefusal: () => null }))
vi.mock("@/providers/kie/suno-market.js", () => ({ sunoRemoveFx: m.removeFx }))
vi.mock("@/workers/shared.js", () => ({
  setJobProgress: m.progress,
  withProgressRamp: async (_job: unknown, _id: string, _opts: unknown, fn: () => Promise<unknown>) => fn(),
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { user_id: "user-1", status: m.status }, error: null }) }) }) }),
  },
}))
vi.mock("@/lib/suno-id-source.js", () => ({ resolveSunoOwnTrackSource: m.ownTrack, SUNO_TRACK_NOT_OWN_MESSAGE: "Not one of this account's finished Suno jobs." }))
vi.mock("@/lib/storage.js", () => ({ uploadToR2: m.upload }))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))

import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { worker } from "../worker.js"
import { descriptor } from "../descriptor.generated.js"

const AUDIO = "https://cdn.example.com/audio/vocals.mp3"
const RESULT = { taskId: "t-fx", files: [{ url: "https://p/dry-1.mp3" }, { url: "https://p/dry-2.mp3" }], kieCredits: 7 }
const ctx = { jobId: "job-1", usageLogId: "ul-1", jobUserId: "user-1" }
const run = (data: Record<string, unknown>) => worker({ data, name: descriptor.type } as never, ctx as never)

beforeEach(() => {
  m.removeFx.mockReset().mockResolvedValue(RESULT)
  m.ownTrack.mockReset().mockResolvedValue({ ok: true })
  m.status = "processing"
  m.upload.mockClear()
  m.finalize.mockClear().mockResolvedValue({ ok: true })
  m.makeOnTaskCreated.mockReset().mockReturnValue(async () => undefined)
  m.assertLink.mockReset()
  m.progress.mockClear()
})

describe("the Remove FX worker", () => {
  it("sends the audio file alone, saves its task for the reconcile, and delivers the finished task", async () => {
    await run({ jobId: "job-1", audioUrl: AUDIO, usageLogId: "ul-1" })
    expect(m.removeFx).toHaveBeenCalledTimes(1)
    expect(m.removeFx.mock.calls[0]![0]).toStrictEqual({ audioUrl: AUDIO })
    expect(m.removeFx.mock.calls[0]![1]).toMatchObject({ modelKey: descriptor.type })
    expect(m.makeOnTaskCreated).toHaveBeenCalledWith("job-1", "kie-standard")
    // Both dry files stored and returned, the provider's own bill recorded, finalized by the worker.
    expect(m.upload.mock.calls.map((c) => c[1])).toStrictEqual(["job-1", "job-1-v1"])
    const input = m.finalize.mock.calls[0]![0]
    expect(input).toMatchObject({ jobId: "job-1", claimant: "worker", mediaUrl: "https://r2/audio/job-1.mp3" })
    expect((input.extraOutputData as { audioUrls: string[] }).audioUrls).toStrictEqual(["https://r2/audio/job-1.mp3", "https://r2/audio/job-1-v1.mp3"])
    expect((input.result as { cost: number }).cost).toBeCloseTo(7 * 0.005, 10)
    expect(m.progress.mock.calls.map((c) => (c as unknown[])[2])).toContain(100)
  })

  it("a run by ids is checked again here, against the job's own account, before the provider is asked", async () => {
    await run({ jobId: "job-1", taskId: "task-1", audioId: "audio-1" })
    expect(m.ownTrack).toHaveBeenCalledWith({ taskId: "task-1", audioId: "audio-1", userId: "user-1" })
    expect(m.removeFx.mock.calls[0]![0]).toStrictEqual({ taskId: "task-1", audioId: "audio-1" })
  })

  it("ids that are not the job's own account's are refused for good (refunded): the provider is never asked", async () => {
    m.ownTrack.mockResolvedValue({ ok: false, status: 403, code: "suno_task_not_yours", message: "Not one of this account's finished Suno jobs." })
    const err = await run({ jobId: "job-1", taskId: "their-task", audioId: "their-audio" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toBe("Not one of this account's finished Suno jobs.")
    expect(m.removeFx).not.toHaveBeenCalled()
    expect(m.finalize).not.toHaveBeenCalled()
  })

  it("ids on a job with no account to check against are refused for good", async () => {
    const err = await worker({ data: { taskId: "task-1", audioId: "audio-1" }, name: descriptor.type } as never, { ...ctx, jobUserId: undefined } as never).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(m.ownTrack).not.toHaveBeenCalled()
    expect(m.removeFx).not.toHaveBeenCalled()
  })

  it("a run on a file looks no task up", async () => {
    await run({ audioUrl: AUDIO })
    expect(m.ownTrack).not.toHaveBeenCalled()
  })

  it("a task the provider failed fails the job with that failure: nothing is delivered", async () => {
    const refusal = new Error("Remove FX failed: [500] The audio could not be processed.")
    m.removeFx.mockRejectedValue(refusal)
    await expect(run({ audioUrl: AUDIO })).rejects.toBe(refusal)
    expect(m.upload).not.toHaveBeenCalled()
    expect(m.finalize).not.toHaveBeenCalled()
  })

  it("a job with no source is refused for good before the provider is asked", async () => {
    const err = await run({ jobId: "job-1" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(m.removeFx).not.toHaveBeenCalled()
  })

  it("a workflow run's link is judged here too: a social page and a switched-off link are refused, never sent", async () => {
    const social = await run({ audioUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(social)).toBe(true)
    m.assertLink.mockImplementation(() => { throw new Error("Links are off.") })
    await expect(run({ audioUrl: AUDIO })).rejects.toThrow("Links are off.")
    expect(m.removeFx).not.toHaveBeenCalled()
  })

  it("a delivery that did not complete the job (a cancel won, a held result) reports no 100%", async () => {
    m.finalize.mockResolvedValue({ ok: false })
    await run({ audioUrl: AUDIO })
    expect(m.progress.mock.calls.map((c) => (c as unknown[])[2])).not.toContain(100)
  })
})
