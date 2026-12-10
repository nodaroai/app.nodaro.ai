// The reconcile of a followed Extend Video's stored task (decided 2026-12-10):
// a job another environment owns (production, when it names none), or a queue
// entry still holds, is left alone until its declared budget has passed, then
// failed and refunded; one whose worker is gone is queued again ONCE to be
// finished, never twice, and after that counts toward the exhaustion.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => {
  const state = {
    row: {} as Record<string, unknown>,
    writes: [] as Array<{ patch: Record<string, unknown>; filters: Array<[string, unknown]> }>,
    /** Runs once before the next update is applied: another writer between the read and the write. */
    beforeUpdate: undefined as (() => void) | undefined,
  }
  const from = (_table: string) => {
    let patch: Record<string, unknown> | undefined
    const filters: Array<[string, unknown]> = []
    const run = () => {
      const hit = filters.every(([c, v]) => state.row[c] === v)
      if (!patch) return { data: hit ? structuredClone(state.row) : null, error: null }
      const before = state.beforeUpdate
      state.beforeUpdate = undefined
      before?.()
      const hitNow = filters.every(([c, v]) => state.row[c] === v)
      state.writes.push({ patch, filters: [...filters] })
      if (!hitNow) return { data: [], error: null }
      state.row = { ...state.row, ...structuredClone(patch) }
      return { data: [{ id: state.row.id }], error: null }
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (p: Record<string, unknown>) => { patch = p; return builder },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return builder },
      maybeSingle: async () => run(),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, ko),
    }
    return builder
  }
  return { state, from }
})

const queue = vi.hoisted(() => ({
  add: vi.fn(async (..._args: unknown[]) => ({ id: "bull-2" })),
  stillQueued: vi.fn(async (_jobId: string) => false),
  bump: vi.fn(async (..._args: unknown[]) => {}),
  fail: vi.fn(async (..._args: unknown[]) => true),
  refund: vi.fn(async (_jobId: string) => {}),
}))

vi.mock("../../supabase.js", () => ({ supabase: { from: db.from } }))
vi.mock("../../queue.js", () => ({ videoQueue: { add: queue.add } }))
vi.mock("../queue-entry.js", () => ({ stillQueued: queue.stillQueued }))
vi.mock("../bump-attempts.js", () => ({ bumpAttemptsOrExhaust: queue.bump }))
vi.mock("../../job-failure.js", () => ({ markJobFailed: queue.fail }))
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: queue.refund }))

import { EXTEND_HELD_PAST_BUDGET_MARKER, EXTEND_HELD_PAST_BUDGET_MESSAGE, followedExtendIsHeld, leaveHeldExtend, requeueFollowedExtend } from "../extend-video.js"
import { EXTEND_RESUME_ONLY_KEY, EXTEND_SENT_KEY, extendSentRecordOf, type ExtendSentRecord } from "../../extend-sent-task.js"
import { declaredJobBudgetMs } from "../../job-budget.js"
import { FINALIZE_CLAIM_TTL_MS, MAX_ATTEMPTS } from "../types.js"
import { isPromptBlocked } from "../../../config/content-filter.js"
import { queuedPromptText } from "../../queued-prompt-text.js"

const RECORD: ExtendSentRecord = {
  provider: "seedance-2-5-extend",
  genModel: "seedance-2-5",
  sourceUrl: "https://media.test/source.mp4",
  pictureSec: 12,
  sentSec: 10,
  addedSec: 8,
  resolution: "1080p",
  env: "staging",
}

const jobRow = (record: Partial<ExtendSentRecord> | null = {}, over: Record<string, unknown> = {}) => ({
  id: "job-1",
  status: "processing",
  provider_kind: "kie-standard",
  provider_task_id: "task-1",
  reconcile_attempts: 2,
  input_data: { provider: "seedance-2-5-extend", prompt: "she opens the door", ...(record ? { [EXTEND_SENT_KEY]: { ...RECORD, ...record } } : {}) },
  ...over,
})

/** What the cron hands the reconcile: the row as it scanned it. */
const scanned = () => structuredClone(db.state.row) as unknown as Parameters<typeof requeueFollowedExtend>[0]

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("RUNTIME_ENV", "staging")
  db.state.row = jobRow()
  db.state.writes.length = 0
  db.state.beforeUpdate = undefined
  queue.stillQueued.mockResolvedValue(false)
  queue.add.mockResolvedValue({ id: "bull-2" })
  queue.fail.mockResolvedValue(true)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("followedExtendIsHeld", () => {
  it("another environment's job is left to it, whatever this environment's queue holds", async () => {
    db.state.row = jobRow({ env: "production" })
    expect(await followedExtendIsHeld(scanned())).toBe(true)
    expect(queue.stillQueued).not.toHaveBeenCalled()
  })

  it("this environment's job is held while a queue entry holds it, and free once none does", async () => {
    queue.stillQueued.mockResolvedValueOnce(true)
    expect(await followedExtendIsHeld(scanned())).toBe(true)
    expect(await followedExtendIsHeld(scanned())).toBe(false)
    expect(queue.stillQueued).toHaveBeenCalledWith("job-1")
  })

  it("a job with no record, or a record that names no environment, is production's: held anywhere else, judged by production's queue there", async () => {
    for (const row of [jobRow(null), jobRow({ env: undefined })]) {
      db.state.row = row
      vi.stubEnv("RUNTIME_ENV", "staging")
      expect(await followedExtendIsHeld(scanned())).toBe(true)
      vi.stubEnv("RUNTIME_ENV", "")
      vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
      expect(await followedExtendIsHeld(scanned())).toBe(true)
      expect(queue.stillQueued).not.toHaveBeenCalled()

      vi.stubEnv("RUNTIME_ENV", "production")
      queue.stillQueued.mockResolvedValueOnce(true)
      expect(await followedExtendIsHeld(scanned())).toBe(true)
      expect(await followedExtendIsHeld(scanned())).toBe(false)
      expect(queue.stillQueued).toHaveBeenCalledTimes(2)
      queue.stillQueued.mockClear()
    }
  })
})

describe("leaveHeldExtend — no held job lives forever", () => {
  const BUDGET_MS = declaredJobBudgetMs("extend-video", jobRow().input_data)!
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  it("the budget is the job's own declared one", () => {
    expect(BUDGET_MS).toBeGreaterThan(60 * 60_000)
  })

  it("within its budget a held job is left as it is: nothing is written", async () => {
    db.state.row = jobRow({ sentAt: ago(BUDGET_MS - 60_000) }, { provider_call_started_at: ago(BUDGET_MS - 60_000) })
    await leaveHeldExtend(scanned())
    expect(queue.fail).not.toHaveBeenCalled()
    expect(db.state.writes).toHaveLength(0)
  })

  it("past its budget since its newest stamp it is failed — pinned to its task and to the call stamp and finalize claim it was judged on — and refunded", async () => {
    const stamp = ago(BUDGET_MS + 60_000)
    db.state.row = jobRow({ sentAt: ago(BUDGET_MS + 120_000) }, { provider_call_started_at: stamp, finalize_claimed_at: null })
    await leaveHeldExtend(scanned())
    expect(queue.fail).toHaveBeenCalledWith("job-1", {
      error_message: EXTEND_HELD_PAST_BUDGET_MESSAGE,
      reconcile_last_error: EXTEND_HELD_PAST_BUDGET_MARKER,
      whileTaskIdIs: "task-1",
      whileStampsAre: { providerCallStartedAt: stamp, finalizeClaimedAt: null },
    })
    expect(queue.refund).toHaveBeenCalledWith("job-1")
  })

  it("a finalizer's fresh claim keeps a job past its budget (one is delivering it now, as the cron spares such a row); a claim past its time does not", async () => {
    const stamp = ago(BUDGET_MS + 60_000)
    db.state.row = jobRow({ sentAt: stamp }, { provider_call_started_at: stamp, finalize_claimed_at: ago(60_000) })
    await leaveHeldExtend(scanned())
    expect(queue.fail).not.toHaveBeenCalled()
    expect(db.state.writes).toHaveLength(0)

    const lapsed = ago(FINALIZE_CLAIM_TTL_MS + 60_000)
    db.state.row = { ...db.state.row, finalize_claimed_at: lapsed }
    await leaveHeldExtend(scanned())
    expect(queue.fail).toHaveBeenCalledWith("job-1", expect.objectContaining({ whileStampsAre: { providerCallStartedAt: stamp, finalizeClaimedAt: lapsed } }))
  })

  it("reads the claim afresh: one taken since the scan keeps the job", async () => {
    const stamp = ago(BUDGET_MS + 60_000)
    db.state.row = jobRow({ sentAt: stamp }, { provider_call_started_at: stamp, finalize_claimed_at: null })
    const scan = scanned()
    db.state.row = { ...db.state.row, finalize_claimed_at: new Date().toISOString() }
    await leaveHeldExtend(scan)
    expect(queue.fail).not.toHaveBeenCalled()
  })

  it("a flip that misses (the job moved on) refunds nothing", async () => {
    db.state.row = jobRow({ sentAt: ago(BUDGET_MS + 120_000) }, { provider_call_started_at: ago(BUDGET_MS + 60_000) })
    queue.fail.mockResolvedValueOnce(false)
    await leaveHeldExtend(scanned())
    expect(queue.refund).not.toHaveBeenCalled()
  })

  it("the newest stamp counts, read afresh: a requeue, or a resume that picked the task up again since the scan, starts the budget over", async () => {
    db.state.row = jobRow({ sentAt: ago(BUDGET_MS * 2), requeuedAt: ago(60_000) }, { provider_call_started_at: ago(BUDGET_MS * 2) })
    await leaveHeldExtend(scanned())
    db.state.row = jobRow({ sentAt: ago(BUDGET_MS * 2) }, { provider_call_started_at: ago(BUDGET_MS + 60_000) })
    const scan = scanned()
    db.state.row = { ...db.state.row, provider_call_started_at: ago(60_000) }
    await leaveHeldExtend(scan)
    expect(queue.fail).not.toHaveBeenCalled()
  })

  // A stored task without its record: the send keeps the record BEFORE it passes
  // the task hook (no record, no hook), and a routed extend carries no default
  // request to fall back to, so no known path writes one. Whatever writes one,
  // the job is production's (followedExtendIsHeld) and is still bounded.
  it("a job holding a stored task with no record, however it arose, is bounded by its task's stamp", async () => {
    db.state.row = jobRow(null, { provider_call_started_at: ago(BUDGET_MS + 60_000) })
    await leaveHeldExtend(scanned())
    expect(queue.fail).toHaveBeenCalledTimes(1)
  })

  it("a job that ended, or moved to another task, since the scan is left as it is", async () => {
    db.state.row = jobRow({ sentAt: ago(BUDGET_MS * 2) }, { provider_call_started_at: ago(BUDGET_MS * 2) })
    const scan = scanned()
    db.state.row = { ...db.state.row, provider_task_id: "task-2" }
    await leaveHeldExtend(scan)
    expect(queue.fail).not.toHaveBeenCalled()
  })
})

describe("requeueFollowedExtend", () => {
  it("queues the job once more to finish its task: one compare-and-set counts an attempt and marks the record; the entry carries the job's own input (its model, for the pickup's privacy checks) and what the resume reads, never the record", async () => {
    await requeueFollowedExtend(scanned())

    expect(db.state.writes[0]!.filters).toEqual([["id", "job-1"], ["status", "processing"], ["provider_task_id", "task-1"], ["reconcile_attempts", 2]])
    expect(db.state.row).toMatchObject({ reconcile_attempts: 3, reconcile_last_error: "requeued_to_finish_extend" })
    expect(extendSentRecordOf(db.state.row.input_data)).toEqual({ ...RECORD, requeuedAt: expect.any(String) })
    // The rest of the job's input is kept.
    expect(db.state.row.input_data).toMatchObject({ prompt: "she opens the door" })
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(queue.add).toHaveBeenCalledWith("extend-video", {
      prompt: "she opens the door",
      jobId: "job-1",
      provider: "seedance-2-5-extend",
      video: RECORD.sourceUrl,
      duration: 8,
      resolution: "1080p",
      [EXTEND_RESUME_ONLY_KEY]: true,
    })
    expect(queue.bump).not.toHaveBeenCalled()
  })

  it("the entry carries the text the first pickup judged (the effective prompt, its negative included), so a word blocked only in the negative keeps the requeued job private", async () => {
    // What the route queued: the prompt with its negative as an "Avoid:" line; the job's stored input keeps the raw prompt.
    const firstPickup = { prompt: "she opens the door\n\nAvoid: nsfw" }
    db.state.row = jobRow({ prompt: queuedPromptText(firstPickup)! })
    expect(isPromptBlocked((db.state.row.input_data as { prompt: string }).prompt)).toBe(false)

    await requeueFollowedExtend(scanned())

    const payload = queue.add.mock.calls[0]![1] as Record<string, unknown>
    expect(queuedPromptText(payload)).toBe(queuedPromptText(firstPickup))
    expect(isPromptBlocked(queuedPromptText(payload))).toBe(true)
    // The stored input is left as it was.
    expect(db.state.row.input_data).toMatchObject({ prompt: "she opens the door" })
  })

  it("stamps the new entry's id on the job, pinned to its task, so the held check finds it by id rather than by a scan", async () => {
    await requeueFollowedExtend(scanned())
    expect(db.state.writes).toHaveLength(2)
    expect(db.state.writes[1]).toEqual({
      patch: { lane_bull_queue: "video-generation", lane_bull_job_id: "bull-2" },
      filters: [["id", "job-1"], ["status", "processing"], ["provider_task_id", "task-1"]],
    })
    expect(db.state.row).toMatchObject({ lane_bull_queue: "video-generation", lane_bull_job_id: "bull-2" })
  })

  it("a look that would claim the last attempt exhausts instead of queueing", async () => {
    db.state.row = jobRow({}, { reconcile_attempts: MAX_ATTEMPTS - 1 })
    await requeueFollowedExtend(scanned())
    expect(queue.add).not.toHaveBeenCalled()
    expect(queue.bump).toHaveBeenCalledTimes(1)
    expect(db.state.writes).toHaveLength(0)
  })

  it("a queue that refuses every add ends at the exhaustion: each look's attempt stays counted", async () => {
    db.state.row = jobRow({}, { reconcile_attempts: 0 })
    queue.add.mockRejectedValue(new Error("redis down"))
    for (let look = 0; look < MAX_ATTEMPTS; look++) await requeueFollowedExtend(scanned())
    expect(queue.add).toHaveBeenCalledTimes(MAX_ATTEMPTS - 1)
    expect(db.state.row.reconcile_attempts).toBe(MAX_ATTEMPTS - 1)
    expect(queue.bump).toHaveBeenCalledTimes(1)
  })

  it("reads the job again: what was written since the scan is kept, and the scan's count is not trusted", async () => {
    const scan = scanned()
    db.state.row = { ...db.state.row, reconcile_attempts: 4, input_data: { ...(db.state.row.input_data as object), writtenSinceTheScan: true } }
    await requeueFollowedExtend(scan)
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(db.state.writes[0]!.filters).toContainEqual(["reconcile_attempts", 4])
    expect(db.state.row.reconcile_attempts).toBe(5)
    expect(db.state.row.input_data).toMatchObject({ writtenSinceTheScan: true })
  })

  it("a look that loses the compare-and-set to another writer queues nothing", async () => {
    db.state.beforeUpdate = () => { db.state.row = { ...db.state.row, reconcile_attempts: 3 } }
    await requeueFollowedExtend(scanned())
    expect(queue.add).not.toHaveBeenCalled()
    expect(extendSentRecordOf(db.state.row.input_data)?.requeuedAt).toBeUndefined()
  })

  it("a job that ended, or moved to another task, since the scan is left as it is", async () => {
    const scan = scanned()
    db.state.row = { ...db.state.row, status: "completed" }
    await requeueFollowedExtend(scan)
    db.state.row = { ...db.state.row, status: "processing", provider_task_id: "task-2" }
    await requeueFollowedExtend(scan)
    expect(queue.add).not.toHaveBeenCalled()
    expect(queue.bump).not.toHaveBeenCalled()
    expect(db.state.writes).toHaveLength(0)
  })

  it("a job queued once already is never queued again: each look counts toward the exhaustion", async () => {
    db.state.row = jobRow({ requeuedAt: "2026-12-10T10:00:00.000Z" })
    await requeueFollowedExtend(scanned())
    expect(queue.add).not.toHaveBeenCalled()
    expect(queue.bump).toHaveBeenCalledTimes(1)
    expect(queue.bump.mock.calls[0]![0]).toBe("job-1")
    expect(db.state.writes).toHaveLength(0)
  })

  it("a job with no record to finish from, or no task, counts toward the exhaustion, never queued", async () => {
    db.state.row = jobRow(null)
    await requeueFollowedExtend(scanned())
    await requeueFollowedExtend({ ...scanned(), provider_task_id: null })
    expect(queue.add).not.toHaveBeenCalled()
    expect(queue.bump).toHaveBeenCalledTimes(2)
  })

  it("an add the queue refuses gives the mark back, so the next look tries again", async () => {
    queue.add.mockRejectedValueOnce(new Error("redis down"))
    await requeueFollowedExtend(scanned())
    expect(db.state.writes).toHaveLength(2)
    expect(db.state.writes[1]!.filters).toEqual([["id", "job-1"], ["status", "processing"], ["provider_task_id", "task-1"], ["reconcile_attempts", 3]])
    expect(extendSentRecordOf(db.state.row.input_data)).toEqual(RECORD)
    expect(db.state.row).not.toHaveProperty("lane_bull_job_id")

    await requeueFollowedExtend(scanned())
    expect(queue.add).toHaveBeenCalledTimes(2)
    expect(extendSentRecordOf(db.state.row.input_data)?.requeuedAt).toEqual(expect.any(String))
  })
})
