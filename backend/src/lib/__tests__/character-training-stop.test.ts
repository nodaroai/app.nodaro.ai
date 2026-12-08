/**
 * Stopping a character's training that is in flight (Remove trained model,
 * Delete character): its run is already at the provider, so it is charged,
 * never refunded (the stop rule, decided 2026-12-05). The order is the
 * point: the hold is committed BEFORE the provider's cancel, whose webhook
 * refunds whatever is still reserved — the other order would refund the stop.
 * The job then reads `cancelled`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CHARACTER_LORA_TRAINING_JOB_TYPE } from "@nodaro/shared/models"
import { memorySupabase } from "../../test/memory-tables.js"

const h = vi.hoisted(() => ({
  db: null as unknown as { from(table: string): unknown },
  events: [] as string[],
  commitFails: false,
  /** The training job's status as the provider's cancel sees it. */
  statusAtCancel: [] as unknown[],
}))

vi.mock("../supabase.js", () => ({ supabase: { from: (table: string) => h.db.from(table) } }))
vi.mock("../credits-job-lifecycle.js", () => ({
  commitReservedCreditsForJob: async (jobId: string) => {
    h.events.push(`commit:${jobId}`)
    if (h.commitFails) throw new Error("ledger unavailable")
  },
}))
vi.mock("../../providers/replicate/training.js", () => ({
  cancelCharacterTraining: async (trainingId: string) => {
    h.events.push(`provider-cancel:${trainingId}`)
    h.statusAtCancel.push(status("job-new"))
  },
}))

const { stopTrainingInFlight } = await import("../character-training-stop.js")

/** The jobs table as the database holds it (its writes replace rows). */
const tables: { jobs: Array<Record<string, unknown>> } = { jobs: [] }
const training = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "user-1", job_type: CHARACTER_LORA_TRAINING_JOB_TYPE, provider_task_id: "rep-train-1",
  status: "processing", created_at: "2026-12-05T10:00:00Z", ...over,
})

beforeEach(() => {
  h.events = []
  h.commitFails = false
  h.statusAtCancel = []
  tables.jobs = [
    training("job-old", { created_at: "2026-12-01T10:00:00Z", status: "failed" }),
    training("job-new"),
    training("job-other-user", { user_id: "user-2" }),
    training("job-other-run", { provider_task_id: "rep-train-2" }),
  ]
  h.db = memorySupabase({ tables })
})

function status(id: string): unknown {
  return tables.jobs.find((r) => r.id === id)?.status
}

describe("stopTrainingInFlight", () => {
  it("commits the hold, then cancels at the provider, then marks the job cancelled", async () => {
    await stopTrainingInFlight("user-1", "rep-train-1")
    expect(h.events).toEqual(["commit:job-new", "provider-cancel:rep-train-1"])
    // The provider's cancel (and the refund its webhook runs) meets a job whose hold is already committed.
    expect(h.statusAtCancel).toEqual(["processing"])
    expect(status("job-new")).toBe("cancelled")
  })

  it("touches only the caller's newest job of that training", async () => {
    await stopTrainingInFlight("user-1", "rep-train-1")
    expect(status("job-old")).toBe("failed")
    expect(status("job-other-user")).toBe("processing")
    expect(status("job-other-run")).toBe("processing")
  })

  it("with no job row still cancels the training at the provider, and commits or writes nothing", async () => {
    await stopTrainingInFlight("user-1", "rep-train-unknown")
    expect(h.events).toEqual(["provider-cancel:rep-train-unknown"])
    expect(tables.jobs.map((r) => r.status)).toEqual(["failed", "processing", "processing", "processing"])
  })

  it("a commit that fails does not keep the training running", async () => {
    h.commitFails = true
    await stopTrainingInFlight("user-1", "rep-train-1")
    expect(h.events).toEqual(["commit:job-new", "provider-cancel:rep-train-1"])
    expect(status("job-new")).toBe("cancelled")
  })
})
