import { beforeEach, describe, expect, it, vi } from "vitest"
import { FakeDb } from "../../../lib/__tests__/helpers/fake-jobs-db.js"

/**
 * Admin → Content Check's stuck charges, as read (ee/lib/content-check-stuck-charges.ts):
 * this environment's open kept charges with the size of each one's kept hold
 * (the hold its mark names, never the job's other logs), and nothing else — no
 * prompt, no text, no media; a check of another environment is not found; a
 * record already closed, or still in its grace, says so; the audit row of an
 * action throws when it cannot be written, and the outcome row after it does not.
 */
const db = vi.hoisted(() => ({ current: null as unknown as { from: (t: string) => unknown } }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => db.current.from(t) } }))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))

import { listStuckCharges, readStuckCharge, recordStuckChargeAction, recordStuckChargeOutcome } from "../content-check-stuck-charges.js"

const JOB = "00000000-0000-4000-8000-0000000000a1"
const CHECK = "00000000-0000-4000-8000-0000000000c1"
let fake: FakeDb

beforeEach(() => {
  fake = new FakeDb()
  db.current = fake
  fake.tables.content_checks = [{
    id: CHECK, job_id: JOB, hook: "result", decision: "blocked", mode: "enforce", runtime_env: "env-a", charge_kept: null,
    created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), charge_attempts: 4, charge_retry_at: "2026-12-10T10:00:00.000Z",
    charge_retry_reason: "routed_pending", model: "model-a", supplier: "fal", categories: ["x"], signals: { a: 1 },
  }]
  fake.tables.jobs!.push({ id: JOB, status: "failed", billing_charged_block: true, charged_block_replay: { metered: true, keptHoldId: "log-1" }, usage_log_id: "log-1", prompt: "never shown" })
  fake.tables.usage_logs!.push(
    { id: "log-1", job_id: JOB, status: "reserved", credits_used: 40, metadata: { prompt: "never shown" } },
    // A side hold of the same job: never counted as the kept charge.
    { id: "log-side", job_id: JOB, status: "reserved", credits_used: 7, metadata: {} },
  )
  fake.tables.admin_actions = []
})

describe("listStuckCharges", () => {
  it("names the check, the job, when, the kept hold's size, the tries and a reason code — nothing else", async () => {
    const [row, ...rest] = await listStuckCharges(50)
    expect(rest).toEqual([])
    expect(Object.keys(row!).sort()).toEqual(["ageMinutes", "attempts", "blockedAt", "checkId", "holdCredits", "jobId", "lastReason", "nextRetryAt"])
    expect(row).toMatchObject({ checkId: CHECK, jobId: JOB, holdCredits: 40, attempts: 4, lastReason: "routed_pending", nextRetryAt: "2026-12-10T10:00:00.000Z" })
    expect(row!.ageMinutes).toBeGreaterThanOrEqual(119)
    expect(JSON.stringify(row)).not.toMatch(/prompt|never shown|model-a|signals|categories/)
  })

  it("the kept hold's size only while it is reserved", async () => {
    fake.row("usage_logs", "log-1")!.status = "committed"
    expect((await listStuckCharges(50))[0]!.holdCredits).toBeNull()
  })

  it("leaves another environment's charges, recorded ones and ones in their grace out", async () => {
    fake.tables.content_checks!.push(
      { ...fake.tables.content_checks![0]!, id: "c2", runtime_env: "env-b" },
      { ...fake.tables.content_checks![0]!, id: "c3", charge_kept: true },
      { ...fake.tables.content_checks![0]!, id: "c4", created_at: new Date().toISOString() },
    )
    expect((await listStuckCharges(50)).map((r) => r.checkId)).toEqual([CHECK])
  })

  it("is empty on a database without migration 940 yet", async () => {
    const real = fake
    const answer = { data: null, error: { code: "42703", message: "column content_checks.charge_attempts does not exist" } }
    db.current = {
      from: (t: string) => {
        if (t !== "content_checks") return real.from(t)
        const chain: Record<string, unknown> = new Proxy({}, { get: (_o, key) => (key === "limit" ? async () => answer : key === "then" ? undefined : () => chain) })
        return chain
      },
    }
    expect(await listStuckCharges(50)).toEqual([])
  })
})

describe("readStuckCharge and the audit rows", () => {
  it("finds this environment's enforce result block with whether it is open and past its grace, and nothing else", async () => {
    expect(await readStuckCharge(CHECK)).toEqual({ jobId: JOB, chargeKept: null, inGrace: false })
    fake.tables.content_checks![0]!.created_at = new Date().toISOString()
    expect(await readStuckCharge(CHECK)).toMatchObject({ inGrace: true })
    fake.tables.content_checks![0]!.charge_kept = true
    expect(await readStuckCharge(CHECK)).toMatchObject({ chargeKept: true })
    fake.tables.content_checks![0]!.runtime_env = "env-b"
    expect(await readStuckCharge(CHECK)).toBeNull()
  })

  it("writes the audit row naming the action, the job and the check, and throws when it cannot", async () => {
    await recordStuckChargeAction("admin-1", "content_check_charge_refund", JOB, CHECK)
    expect(fake.tables.admin_actions).toEqual([{ admin_user_id: "admin-1", action: "content_check_charge_refund", target_type: "job", target_id: JOB, payload: { checkId: CHECK, env: "env-a" } }])
    db.current = { from: () => ({ insert: async () => ({ error: { message: "down" } }) }) }
    await expect(recordStuckChargeAction("admin-1", "content_check_charge_settle", JOB, CHECK)).rejects.toThrow(/audit row/)
  })

  it("names what actually happened in a second row after the action (audit rows are never edited); a row that cannot be written is logged", async () => {
    await recordStuckChargeOutcome("admin-1", "content_check_charge_settle", JOB, CHECK, "refunded-by-earlier-decision")
    expect(fake.tables.admin_actions).toEqual([{ admin_user_id: "admin-1", action: "content_check_charge_settle_outcome", target_type: "job", target_id: JOB, payload: { checkId: CHECK, env: "env-a", outcome: "refunded-by-earlier-decision" } }])
    db.current = { from: () => ({ insert: async () => ({ error: { message: "down" } }) }) }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(recordStuckChargeOutcome("admin-1", "content_check_charge_settle", JOB, CHECK, "kept")).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })
})
