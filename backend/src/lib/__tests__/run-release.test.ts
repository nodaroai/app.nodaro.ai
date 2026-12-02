import { describe, it, expect, vi, beforeEach } from "vitest"
import { FakeDb } from "./helpers/fake-jobs-db.js"

/**
 * A run given back whole (lib/run-release.ts, migration 900): the ask records
 * and moves nothing; the money moves once the run completed (the database
 * decides, by the unchanged mark); a step still running keeps it open for the
 * sweep; a failed run is closed to its failure path; a missing table (staging
 * ahead of the migration) is `unavailable`; and only the running job's own run
 * can be asked for.
 */

const db = vi.hoisted(() => ({ current: null as unknown as { from: (t: string) => unknown }, rpc: vi.fn() }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: (t: string) => db.current.from(t), rpc: (...args: unknown[]) => db.rpc(...args) },
}))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  hasCredits: () => true,
}))
const balance = vi.hoisted(() => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/billing/balance-cache.js", () => balance)

import { getRuntimeEnv } from "../runtime-env.js"
import { askRunRelease, carryOutRunRelease, releaseOwnRun, settleAskedRunRelease, sweepRunReleases, RUN_RELEASE_SWEEP } from "../run-release.js"

const RUN = "00000000-0000-4000-8000-0000000000a1"
const STEP = "00000000-0000-4000-8000-0000000000c1"
const USER = "00000000-0000-4000-8000-000000000001"

let fake: FakeDb
const request = () => fake.tables.run_releases?.find((r) => r.job_id === RUN)

function seed(status = "processing") {
  fake = new FakeDb()
  db.current = fake
  fake.tables.run_releases = []
  fake.tables.jobs!.push({ id: RUN, user_id: USER, status, parent_job_id: null })
  fake.tables.jobs!.push({ id: STEP, user_id: USER, status: "completed", parent_job_id: RUN })
}

const released = { outcome: "released", reversed: 3, refunded: 1, credits: 102, unsupported: 0, live: 0, open: 0 }

beforeEach(() => {
  db.rpc.mockReset()
  balance.invalidateBalanceCache.mockReset()
  seed()
})

describe("askRunRelease", () => {
  it("records the request once and moves nothing", async () => {
    expect(await askRunRelease(RUN, USER, "copy_unchanged")).toBe("asked")
    expect(await askRunRelease(RUN, USER, "another")).toBe("asked")
    expect(fake.tables.run_releases).toHaveLength(1)
    expect(request()).toMatchObject({ job_id: RUN, user_id: USER, reason: "copy_unchanged" })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it("is unavailable when the table is missing (staging ahead of the migration)", async () => {
    db.current = { from: () => ({ upsert: () => Promise.resolve({ error: { code: "42P01", message: 'relation "public.run_releases" does not exist' } }) }) }
    expect(await askRunRelease(RUN, USER, "copy_unchanged")).toBe("unavailable")
  })

  it("throws on any other failed write (the run must not claim it was not charged)", async () => {
    db.current = { from: () => ({ upsert: () => Promise.resolve({ error: { code: "57014", message: "timeout" } }) }) }
    await expect(askRunRelease(RUN, USER, "copy_unchanged")).rejects.toThrow(/Could not record/)
  })
})

describe("carryOutRunRelease", () => {
  it("waits while the run still runs", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    expect(await carryOutRunRelease(RUN)).toBe("asked")
    expect(db.rpc).not.toHaveBeenCalled()
    expect(request()!.closed_at).toBeUndefined()
  })

  it("gives the completed run back and closes the request", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: released, error: null })
    expect(await carryOutRunRelease(RUN)).toBe("released")
    expect(db.rpc).toHaveBeenCalledWith("release_unchanged_run", { p_job_id: RUN })
    expect(request()).toMatchObject({ outcome: "released", attempts: 1 })
    expect(request()!.closed_at).toEqual(expect.any(String))
    expect(balance.invalidateBalanceCache).toHaveBeenCalledWith(USER)
    // A repeat answers the same and moves nothing.
    expect(await carryOutRunRelease(RUN)).toBe("released")
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it("keeps the request open while a step still runs, for the sweep", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: { ...released, live: 1 }, error: null })
    expect(await carryOutRunRelease(RUN)).toBe("asked")
    expect(request()!.closed_at).toBeUndefined()
    expect(request()).toMatchObject({ attempts: 1, last_error: null })
  })

  it("closes a run with a charge on an external wallet as partial, never as released", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: { ...released, unsupported: 1 }, error: null })
    expect(await carryOutRunRelease(RUN)).toBe("released")
    expect(request()).toMatchObject({ outcome: "partial" })
  })

  it("closes a run the database refuses (no unchanged mark) without giving anything back", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: { outcome: "refused", why: "not_unchanged" }, error: null })
    expect(await carryOutRunRelease(RUN)).toBe("refused")
    expect(request()).toMatchObject({ outcome: "refused" })
  })

  it("closes a failed or cancelled run to its own failure path, without the release", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "failed"
    expect(await carryOutRunRelease(RUN)).toBe("refused")
    expect(request()).toMatchObject({ outcome: "not_completed" })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it("records a failed call and keeps the request open", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: null, error: { code: "40P01", message: "deadlock detected" } })
    expect(await carryOutRunRelease(RUN)).toBe("asked")
    expect(request()).toMatchObject({ last_error: "deadlock detected" })
    expect(request()!.closed_at).toBeUndefined()
  })

  it("is unavailable when nothing was asked", async () => {
    expect(await carryOutRunRelease(RUN)).toBe("unavailable")
  })
})

describe("settleAskedRunRelease (the worker, once the handler returned)", () => {
  it("carries out a release this process asked for, once", async () => {
    await askRunRelease(RUN, USER, "copy_unchanged")
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: released, error: null })
    await settleAskedRunRelease(RUN)
    await settleAskedRunRelease(RUN)
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(request()).toMatchObject({ outcome: "released" })
  })

  it("does nothing for a job nobody asked to release", async () => {
    await settleAskedRunRelease(STEP)
    await settleAskedRunRelease(undefined)
    expect(db.rpc).not.toHaveBeenCalled()
  })
})

describe("sweepRunReleases (a restart in the middle)", () => {
  it("finishes a release asked before a restart, and alerts once on one open too long", async () => {
    const old = "2026-11-01T00:00:00.000Z"
    fake.tables.run_releases!.push(
      { job_id: RUN, user_id: USER, reason: "copy_unchanged", runtime_env: getRuntimeEnv(), asked_at: "2026-12-02T09:00:00.000Z", closed_at: null, alerted_at: null, attempts: 0 },
      { job_id: STEP, user_id: USER, reason: "copy_unchanged", runtime_env: getRuntimeEnv(), asked_at: old, closed_at: null, alerted_at: null, attempts: 0 },
    )
    fake.row("jobs", RUN)!.status = "completed"
    fake.row("jobs", STEP)!.status = "processing"
    db.rpc.mockResolvedValue({ data: released, error: null })
    const now = Date.parse(old) + RUN_RELEASE_SWEEP.alertAfterMs + 1
    const summary = await sweepRunReleases(now)
    expect(summary).toEqual({ scanned: 2, released: 1, closed: 0, open: 1 })
    expect(request()).toMatchObject({ outcome: "released" })
    expect(fake.tables.run_releases!.find((r) => r.job_id === STEP)!.alerted_at).toEqual(expect.any(String))
  })

  it("reads only this install's requests", async () => {
    fake.tables.run_releases!.push({ job_id: RUN, user_id: USER, reason: "x", runtime_env: "another-install", asked_at: "2026-12-02T09:00:00.000Z", closed_at: null, attempts: 0 })
    fake.row("jobs", RUN)!.status = "completed"
    expect((await sweepRunReleases()).scanned).toBe(0)
  })
})

describe("tk.jobs.releaseRun (releaseOwnRun)", () => {
  it("asks for the running job's own run", async () => {
    expect(await releaseOwnRun(RUN, USER, "copy_unchanged")).toBe("asked")
    expect(request()).toMatchObject({ job_id: RUN, reason: "copy_unchanged" })
  })

  it("carries out at once when the run already completed (a re-entry after its completion)", async () => {
    fake.row("jobs", RUN)!.status = "completed"
    db.rpc.mockResolvedValue({ data: released, error: null })
    expect(await releaseOwnRun(RUN, USER, "copy_unchanged")).toBe("released")
  })

  it("refuses outside a handler, another user's job, and a step", async () => {
    await expect(releaseOwnRun(undefined, USER, "x")).rejects.toThrow(/own job's handler/)
    await expect(releaseOwnRun(RUN, "00000000-0000-4000-8000-000000000002", "x")).rejects.toThrow(/not the running job's own/)
    await expect(releaseOwnRun(STEP, USER, "x")).rejects.toThrow(/only a run can be released/)
    expect(fake.tables.run_releases).toHaveLength(0)
  })
})
