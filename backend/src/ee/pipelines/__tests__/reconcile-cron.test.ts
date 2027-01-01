import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

interface PipelineRow {
  id: string
  user_id: string
  status: string
  created_at: string | null
  /** The install recorded on the film; none when left out. */
  runtime_env?: string | null
}

interface StageRow {
  id: string
  pipeline_id: string
  resume_count: number
  status: string
}

interface EntityRow {
  id: string
  pipeline_id: string
  status: string
}

const mocks = vi.hoisted(() => ({
  pipelines: [] as PipelineRow[],
  /** Pipelines at `awaiting_approval`, with their redrive latch. */
  pausedPipelines: [] as Array<{ id: string; user_id: string; pending_redrive_at: string | null; runtime_env?: string | null }>,
  /** How the owed-drive read of paused pipelines answers: normally, with an error, or by throwing. */
  pausedRead: "ok" as "ok" | "error" | "throws",
  /** Columns this database does not have yet: a read that names one fails whole. */
  missingColumns: new Set<string>(),
  stages: [] as StageRow[],
  entities: [] as EntityRow[],
  pipelineUpdates: [] as Array<{ id: string; updates: Record<string, unknown> }>,
  stageUpdates: [] as Array<{ id: string; updates: Record<string, unknown> }>,
  stageAttemptInserts: [] as Array<Record<string, unknown>>,
  // BullMQ getJob return value per-pipeline. undefined → no job.
  bullmqJob: new Map<string, { state: string } | undefined>(),
  enqueueCalls: [] as Array<{ pipelineId: string; reason: string }>,
  refundCalls: [] as Array<{ pipelineId: string; reason: string }>,
  /** Runs when the tick looks a film up in the queue: after the batch was read, before the film is acted on. */
  onJobLookup: null as ((pipelineId: string) => void) | null,
  /** Runs once the film's owner has been read again: before it is acted on. */
  onOwnerRead: null as ((pipelineId: string) => void) | null,
}))

vi.mock("../../../lib/supabase.js", () => {
  function from(table: string) {
    if (table === "pipelines") {
      return {
        // The owner of one film (`eq` id), and two scans: the running scan (`in` status) and the owed-drive read
        // of paused pipelines (`eq` status awaiting_approval, a latch set and
        // older than the backoff).
        select: (columns: string) => {
          let paused = false
          let latchCutoff: string | null = null
          let filmId: unknown = null
          // The owner filter as PostgREST applies it: `eq` never matches a NULL.
          let owner: ((env: string | null) => boolean) | null = null
          const b: any = {
            in: () => b,
            eq: (col: string, val: unknown) => {
              if (col === "id") filmId = val
              if (val === "awaiting_approval") paused = true
              if (col === "runtime_env") owner = (env) => env === val
              return b
            },
            or: (filters: string) => {
              const terms = filters.split(",").map((term) => term.split("."))
              if (terms.some(([col]) => col !== "runtime_env")) throw new Error(`Unexpected or(): ${filters}`)
              owner = (env) => terms.some(([, op, val]) => (op === "is" ? env === null : env === val))
              return b
            },
            not: () => b,
            lt: (col: string, val: string) => {
              if (col === "pending_redrive_at") latchCutoff = val
              return b
            },
            maybeSingle: () => {
              if (mocks.missingColumns.has(columns)) {
                return Promise.resolve({
                  data: null,
                  error: { code: "42703", message: `column pipelines.${columns} does not exist` },
                })
              }
              const film = [...mocks.pipelines, ...mocks.pausedPipelines].find((p) => p.id === filmId)
              const data = film ? { runtime_env: film.runtime_env ?? null } : null
              mocks.onOwnerRead?.(String(filmId))
              return Promise.resolve({ data, error: null })
            },
            limit: () => {
              if (paused && mocks.pausedRead === "throws") return Promise.reject(new Error("socket hang up"))
              if (paused && mocks.pausedRead === "error") return Promise.resolve({ data: null, error: { message: "read failed" } })
              // Postgres resolves the select list before the filters, and names the first column it does not know.
              const named = [...columns.split(",").map((c) => c.trim()), ...(owner ? ["runtime_env"] : [])]
              const missing = named.find((c) => mocks.missingColumns.has(c))
              if (missing) {
                return Promise.resolve({
                  data: null,
                  error: { code: "42703", message: `column pipelines.${missing} does not exist` },
                })
              }
              const mine = <R extends { runtime_env?: string | null }>(rows: R[]) =>
                rows.filter((r) => owner === null || owner(r.runtime_env ?? null))
              return Promise.resolve({
                data: paused
                  ? mine(mocks.pausedPipelines).filter(
                    (p) => p.pending_redrive_at !== null && latchCutoff !== null && p.pending_redrive_at < latchCutoff,
                  )
                  : mine(mocks.pipelines),
                error: null,
              })
            },
          }
          return b
        },
        update: (updates: Record<string, unknown>) => {
          const filters: Array<(p: PipelineRow) => boolean> = []
          const where = (col: string, val: unknown) => {
            filters.push((p) => ((p as unknown as Record<string, unknown>)[col] ?? null) === val)
            return b
          }
          const b: any = {
            eq: where,
            is: where,
            select: (_columns: string) => {
              const hit = mocks.pipelines.filter((p) => filters.every((f) => f(p)))
              for (const p of hit) mocks.pipelineUpdates.push({ id: p.id, updates })
              return Promise.resolve({ data: hit.map((p) => ({ id: p.id })), error: null })
            },
          }
          return b
        },
      }
    }
    if (table === "pipeline_stages") {
      const filters: Record<string, unknown> = {}
      const builder: any = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters[col] = val
          return builder
        },
        order: () => builder,
        limit: () => builder,
        maybeSingle: () => {
          const stage = mocks.stages.find(
            (s) =>
              s.pipeline_id === filters.pipeline_id && s.status === filters.status,
          )
          return Promise.resolve({ data: stage ?? null, error: null })
        },
        update: (updates: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => {
            mocks.stageUpdates.push({ id, updates })
            return Promise.resolve({ data: null, error: null })
          },
        }),
      }
      return builder
    }
    if (table === "pipeline_stage_attempts") {
      return {
        insert: (row: Record<string, unknown>) => {
          mocks.stageAttemptInserts.push(row)
          return Promise.resolve({ data: null, error: null })
        },
      }
    }
    if (table === "pipeline_entities") {
      const filters: Record<string, unknown> = {}
      const builder: any = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters[col] = val
          return builder
        },
        in: (col: string, vals: unknown[]) => {
          filters[`${col}__in`] = vals
          return builder
        },
        limit: () => builder,
        maybeSingle: () => {
          const statuses = (filters["status__in"] as string[] | undefined) ?? []
          const entity = mocks.entities.find(
            (e) =>
              e.pipeline_id === filters.pipeline_id && statuses.includes(e.status),
          )
          return Promise.resolve({ data: entity ?? null, error: null })
        },
      }
      return builder
    }
    throw new Error(`Unexpected table: ${table}`)
  }
  return { supabase: { from } }
})

vi.mock("../queue.js", () => ({
  pipelineOrchestrationQueue: {
    getJob: vi.fn((jobId: string) => {
      const pipelineId = jobId.replace(/^pipeline-/, "")
      mocks.onJobLookup?.(pipelineId)
      const job = mocks.bullmqJob.get(pipelineId)
      if (!job) return Promise.resolve(null)
      return Promise.resolve({
        id: jobId,
        getState: () => Promise.resolve(job.state),
      })
    }),
  },
  enqueuePipelineRun: vi.fn((args: { pipelineId: string; reason: string }) => {
    mocks.enqueueCalls.push({ pipelineId: args.pipelineId, reason: args.reason })
    return Promise.resolve()
  }),
}))

const settleFinishedFilms = vi.hoisted(() => vi.fn(async () => 0))
vi.mock("../film-settle.js", () => ({ settleFinishedFilms }))
vi.mock("../credits.js", () => ({
  refundPipelineCredits: vi.fn(
    (args: { pipelineId: string; reason: string }) => {
      mocks.refundCalls.push({
        pipelineId: args.pipelineId,
        reason: args.reason,
      })
      return Promise.resolve()
    },
  ),
}))

import { reconcilePipelinesTick } from "../reconcile-cron.js"
import { laneColumnsAbsent, resetLaneColumnsForTests } from "../../../lib/concurrency-lanes/columns.js"

// Production also reconciles films with no recorded owner, which the cases
// that are not about the owner leave out.
beforeEach(() => {
  vi.stubEnv("RUNTIME_ENV", "production")
  mocks.missingColumns.clear()
  mocks.onJobLookup = null
  mocks.onOwnerRead = null
  resetLaneColumnsForTests()
})
afterEach(() => vi.unstubAllEnvs())

const HOUR = 60 * 60 * 1000

describe("reconcilePipelinesTick", () => {
  beforeEach(() => {
    mocks.pipelines.length = 0
    mocks.pausedPipelines.length = 0
    mocks.pausedRead = "ok"
    mocks.stages.length = 0
    mocks.entities.length = 0
    mocks.pipelineUpdates.length = 0
    mocks.stageUpdates.length = 0
    mocks.stageAttemptInserts.length = 0
    mocks.bullmqJob.clear()
    mocks.enqueueCalls.length = 0
    mocks.refundCalls.length = 0
  })

  it("re-enqueues a stuck pipeline with no live BullMQ job + increments resume_count", async () => {
    mocks.pipelines.push({
      id: "p1",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    mocks.stages.push({
      id: "s1",
      pipeline_id: "p1",
      resume_count: 1,
      status: "running",
    })
    // mocks.bullmqJob.get("p1") returns undefined → no live job

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(1)
    expect(mocks.enqueueCalls[0]).toEqual({ pipelineId: "p1", reason: "resume" })
    expect(mocks.stageUpdates).toHaveLength(1)
    expect(mocks.stageUpdates[0].updates.resume_count).toBe(2)
    expect(mocks.stageAttemptInserts).toHaveLength(1)
    expect(mocks.stageAttemptInserts[0].trigger).toBe("cron_reconcile")
    expect(mocks.stageAttemptInserts[0].attempt_n).toBe(2)
    expect(mocks.refundCalls).toHaveLength(0)
  })

  it("settles finished films on every tick, with no film running", async () => {
    settleFinishedFilms.mockClear()
    await reconcilePipelinesTick()
    expect(settleFinishedFilms).toHaveBeenCalledTimes(1)
  })

  it("skips a pipeline whose BullMQ job is active", async () => {
    mocks.pipelines.push({
      id: "p2",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    mocks.bullmqJob.set("p2", { state: "active" })

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(0)
    expect(mocks.stageUpdates).toHaveLength(0)
    expect(mocks.pipelineUpdates).toHaveLength(0)
  })

  it("marks a pipeline failed when resume_count is at MAX_RESUME", async () => {
    mocks.pipelines.push({
      id: "p3",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    // At-cap: current=3, increment would be 4 → > MAX_RESUME (3)
    mocks.stages.push({
      id: "s3",
      pipeline_id: "p3",
      resume_count: 3,
      status: "running",
    })

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(0)
    expect(mocks.pipelineUpdates).toHaveLength(1)
    expect(mocks.pipelineUpdates[0].updates).toMatchObject({
      status: "failed",
      failure_reason: "resume_limit_exceeded_cron",
    })
    expect(mocks.refundCalls).toHaveLength(1)
    expect(mocks.refundCalls[0]).toEqual({
      pipelineId: "p3",
      reason: "resume_limit_exceeded_cron",
    })
  })

  it("marks a pipeline failed when older than the 6-hour abandon threshold", async () => {
    mocks.pipelines.push({
      id: "p4",
      user_id: "u1",
      status: "running",
      // 7 hours old
      created_at: new Date(Date.now() - 7 * HOUR).toISOString(),
    })

    await reconcilePipelinesTick()

    expect(mocks.pipelineUpdates).toHaveLength(1)
    expect(mocks.pipelineUpdates[0].updates).toMatchObject({
      status: "failed",
      failure_reason: "stale_abandoned_by_cron",
    })
    expect(mocks.refundCalls).toHaveLength(1)
    expect(mocks.refundCalls[0].reason).toBe("stale_abandoned_by_cron")
    expect(mocks.enqueueCalls).toHaveLength(0)
  })

  it("re-enqueues even when there's no running stage (between-stages case)", async () => {
    mocks.pipelines.push({
      id: "p5",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    // No stage rows — pipeline is "between stages"

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(1)
    // No stage updates / audit row when no running stage exists
    expect(mocks.stageUpdates).toHaveLength(0)
    expect(mocks.stageAttemptInserts).toHaveLength(0)
  })

  // ── User-wait guard: manual-mode pipelines paused for approval sit at
  // status='running' but must NOT be treated as stuck. Regression net for the
  // 2026-05-27 incident where the cron failed healthy pipelines mid-approval.
  it("skips a manual pipeline paused at a per-entity gate (entity awaiting_approval)", async () => {
    mocks.pipelines.push({
      id: "pu1",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    // Stage is 'running' (manual entity pauses never flip it to awaiting_approval).
    mocks.stages.push({ id: "su1", pipeline_id: "pu1", resume_count: 0, status: "running" })
    mocks.entities.push({ id: "e1", pipeline_id: "pu1", status: "awaiting_approval" })

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(0)
    expect(mocks.stageUpdates).toHaveLength(0)
    expect(mocks.pipelineUpdates).toHaveLength(0)
    expect(mocks.refundCalls).toHaveLength(0)
  })

  it("skips a manual pipeline waiting on description approval (entity pending_description)", async () => {
    mocks.pipelines.push({
      id: "pu2",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    mocks.entities.push({ id: "e2", pipeline_id: "pu2", status: "pending_description" })

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(0)
    expect(mocks.pipelineUpdates).toHaveLength(0)
  })

  it("does NOT abandon a user-waiting pipeline even past the 6-hour threshold", async () => {
    mocks.pipelines.push({
      id: "pu3",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - 7 * HOUR).toISOString(),
    })
    mocks.entities.push({ id: "e3", pipeline_id: "pu3", status: "awaiting_approval" })

    await reconcilePipelinesTick()

    // Guard runs before the abandon check → no fail, no refund, no enqueue.
    expect(mocks.pipelineUpdates).toHaveLength(0)
    expect(mocks.refundCalls).toHaveLength(0)
    expect(mocks.enqueueCalls).toHaveLength(0)
  })

  it("skips a pipeline paused at the variant batch gate (stage awaiting_approval)", async () => {
    mocks.pipelines.push({
      id: "pu4",
      user_id: "u1",
      status: "running",
      created_at: new Date(Date.now() - HOUR).toISOString(),
    })
    mocks.stages.push({ id: "su4", pipeline_id: "pu4", resume_count: 0, status: "awaiting_approval" })

    await reconcilePipelinesTick()

    expect(mocks.enqueueCalls).toHaveLength(0)
    expect(mocks.pipelineUpdates).toHaveLength(0)
  })
})

// A pipeline paused at `awaiting_approval` whose gate the user moved on, and
// whose re-drive the queue refused: its redrive latch is the record that a
// drive is owed (stamped before the add, cleared by the drive that takes it).
describe("reconcilePipelinesTick — a paused pipeline owed a drive", () => {
  const MINUTE = 60 * 1000
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  beforeEach(() => {
    mocks.pipelines.length = 0
    mocks.pausedPipelines.length = 0
    mocks.pausedRead = "ok"
    mocks.stages.length = 0
    mocks.entities.length = 0
    mocks.pipelineUpdates.length = 0
    mocks.stageUpdates.length = 0
    mocks.stageAttemptInserts.length = 0
    mocks.bullmqJob.clear()
    mocks.enqueueCalls.length = 0
    mocks.refundCalls.length = 0
  })

  it("is re-driven when its latch is older than the backoff, no drive is live and no gate is open: no resume accounting, no abandon", async () => {
    mocks.pausedPipelines.push({ id: "pa1", user_id: "u1", pending_redrive_at: ago(5 * MINUTE) })
    await reconcilePipelinesTick()
    expect(mocks.enqueueCalls).toEqual([{ pipelineId: "pa1", reason: "resume" }])
    expect(mocks.stageUpdates).toEqual([])
    expect(mocks.pipelineUpdates).toEqual([])
    expect(mocks.refundCalls).toEqual([])
  })

  it("one legitimately paused (no latch: the drive that paused it cleared it) is left alone", async () => {
    mocks.pausedPipelines.push({ id: "pa2", user_id: "u1", pending_redrive_at: null })
    await reconcilePipelinesTick()
    expect(mocks.enqueueCalls).toEqual([])
  })

  it("a latch younger than the backoff (an add still in flight) is not owed yet", async () => {
    mocks.pausedPipelines.push({ id: "pa3", user_id: "u1", pending_redrive_at: ago(10 * 1000) })
    await reconcilePipelinesTick()
    expect(mocks.enqueueCalls).toEqual([])
  })

  it("an owed-drive read that fails or throws never skips the running scan of the same tick", async () => {
    for (const mode of ["error", "throws"] as const) {
      mocks.enqueueCalls.length = 0
      mocks.pausedRead = mode
      mocks.pipelines.length = 0
      mocks.pipelines.push({ id: "p-run", user_id: "u1", status: "running", created_at: new Date(Date.now() - 60 * MINUTE).toISOString() })
      mocks.stages.push({ id: `s-run-${mode}`, pipeline_id: "p-run", resume_count: 0, status: "running" })
      const log = vi.spyOn(console, "error").mockImplementation(() => {})
      await expect(reconcilePipelinesTick()).resolves.toBeUndefined()
      log.mockRestore()
      expect(mocks.enqueueCalls).toEqual([{ pipelineId: "p-run", reason: "resume" }])
    }
  })

  it("a live drive, or a gate still open, leaves it alone", async () => {
    mocks.pausedPipelines.push(
      { id: "pa4", user_id: "u1", pending_redrive_at: ago(5 * MINUTE) },
      { id: "pa5", user_id: "u1", pending_redrive_at: ago(5 * MINUTE) },
    )
    mocks.bullmqJob.set("pa4", { state: "waiting" })
    mocks.stages.push({ id: "s5", pipeline_id: "pa5", resume_count: 0, status: "awaiting_approval" })
    await reconcilePipelinesTick()
    expect(mocks.enqueueCalls).toEqual([])
  })
})

// Two installs share one database and have a queue each: a film the other one
// is running has no job in this install's queue, and looks stalled from here.
describe("reconcilePipelinesTick: every install restarts its own films only", () => {
  const MINUTE = 60 * 1000
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  beforeEach(() => {
    mocks.pipelines.length = 0
    mocks.pausedPipelines.length = 0
    mocks.pausedRead = "ok"
    mocks.stages.length = 0
    mocks.entities.length = 0
    mocks.pipelineUpdates.length = 0
    mocks.stageUpdates.length = 0
    mocks.stageAttemptInserts.length = 0
    mocks.bullmqJob.clear()
    mocks.enqueueCalls.length = 0
    mocks.refundCalls.length = 0
  })

  const running = (id: string, runtime_env: string | null, ageMs = 60 * MINUTE) => {
    mocks.pipelines.push({ id, user_id: "u1", status: "running", created_at: ago(ageMs), runtime_env })
    mocks.stages.push({ id: `s-${id}`, pipeline_id: id, resume_count: 0, status: "running" })
  }
  const paused = (id: string, runtime_env: string | null) =>
    mocks.pausedPipelines.push({ id, user_id: "u1", pending_redrive_at: ago(5 * MINUTE), runtime_env })
  const driven = () => mocks.enqueueCalls.map((c) => c.pipelineId).sort()

  it.each([
    // A film with no recorded owner belongs to production.
    ["production", ["none", "prod"]],
    ["staging", ["stag"]],
    ["local", []],
  ] as Array<[string, string[]]>)("on %s, the running scan drives again %j", async (env, expected) => {
    vi.stubEnv("RUNTIME_ENV", env)
    running("prod", "production")
    running("stag", "staging")
    running("none", null)
    await reconcilePipelinesTick()
    expect(driven()).toEqual(expected)
    // Another install's film is not touched at all: no resume counted against it.
    expect(mocks.stageUpdates.map((u) => u.id).sort()).toEqual(expected.map((id) => `s-${id}`))
    expect(mocks.stageAttemptInserts).toHaveLength(expected.length)
  })

  it.each([
    ["production", ["none", "prod"]],
    ["staging", ["stag"]],
    ["local", []],
  ] as Array<[string, string[]]>)("on %s, the scan of paused films owed a drive drives %j", async (env, expected) => {
    vi.stubEnv("RUNTIME_ENV", env)
    paused("prod", "production")
    paused("stag", "staging")
    paused("none", null)
    await reconcilePipelinesTick()
    expect(driven()).toEqual(expected)
  })

  it("the 6-hour abandon fails and refunds this install's film only", async () => {
    running("prod", "production", 7 * HOUR)
    running("stag", "staging", 7 * HOUR)
    await reconcilePipelinesTick()
    expect(mocks.pipelineUpdates.map((u) => u.id)).toEqual(["prod"])
    expect(mocks.refundCalls).toEqual([{ pipelineId: "prod", reason: "stale_abandoned_by_cron" }])
  })

  it("the resume cap fails and refunds this install's film only", async () => {
    running("prod", "production")
    running("stag", "staging")
    for (const s of mocks.stages) s.resume_count = 3
    await reconcilePipelinesTick()
    expect(mocks.refundCalls).toEqual([{ pipelineId: "prod", reason: "resume_limit_exceeded_cron" }])
  })

  /** Somebody continues the film on staging: its enqueue there records that install. */
  const continueOnStaging = (id: string) => {
    for (const film of [...mocks.pipelines, ...mocks.pausedPipelines]) if (film.id === id) film.runtime_env = "staging"
  }

  it("a film continued on another install after the batch was read is not driven, counted, failed or refunded", async () => {
    mocks.onJobLookup = continueOnStaging
    running("stalled", "production")
    running("unowned", null)
    running("old", "production", 7 * HOUR)
    running("capped", "production")
    mocks.stages.find((s) => s.pipeline_id === "capped")!.resume_count = 3
    paused("owed", "production")
    await reconcilePipelinesTick()
    expect(driven()).toEqual([])
    expect(mocks.stageUpdates).toEqual([])
    expect(mocks.stageAttemptInserts).toEqual([])
    expect(mocks.pipelineUpdates).toEqual([])
    expect(mocks.refundCalls).toEqual([])
  })

  it("a film that moves as it is being failed is neither failed nor refunded", async () => {
    mocks.onOwnerRead = continueOnStaging
    running("old", "production", 7 * HOUR)
    running("old-unowned", null, 7 * HOUR)
    running("capped", "production")
    mocks.stages.find((s) => s.pipeline_id === "capped")!.resume_count = 3
    await reconcilePipelinesTick()
    expect(mocks.pipelineUpdates).toEqual([])
    expect(mocks.refundCalls).toEqual([])
  })

  it("a film with no recorded owner, and any film before the column exists, is still abandoned and refunded", async () => {
    running("old", null, 7 * HOUR)
    await reconcilePipelinesTick()
    mocks.missingColumns.add("runtime_env")
    await reconcilePipelinesTick()
    expect(mocks.pipelineUpdates.map((u) => u.id)).toEqual(["old", "old"])
    expect(mocks.refundCalls).toHaveLength(2)
  })

  it.each([
    ["production", ["owed", "run"]],
    ["staging", []],
    ["local", []],
  ] as Array<[string, string[]]>)("while the database has no owner column, both scans on %s drive %j", async (env, expected) => {
    vi.stubEnv("RUNTIME_ENV", env)
    mocks.missingColumns.add("runtime_env")
    running("run", null)
    paused("owed", null)
    await reconcilePipelinesTick()
    expect(driven()).toEqual(expected)
    // The missing owner is not taken for missing lane columns.
    expect(laneColumnsAbsent("pipelines")).toBe(false)
  })

  it("while the database has no owner column, no install but production abandons or refunds a film", async () => {
    vi.stubEnv("RUNTIME_ENV", "staging")
    mocks.missingColumns.add("runtime_env")
    running("old", null, 7 * HOUR)
    await reconcilePipelinesTick()
    expect(mocks.pipelineUpdates).toEqual([])
    expect(mocks.refundCalls).toEqual([])
  })

  it.each([
    ["production", ["run"]],
    ["staging", []],
  ] as Array<[string, string[]]>)("with neither the owner nor the lane columns, the scan on %s drives %j", async (env, expected) => {
    vi.stubEnv("RUNTIME_ENV", env)
    mocks.missingColumns.add("runtime_env").add("lane_wait_ms")
    running("run", null)
    await reconcilePipelinesTick()
    expect(driven()).toEqual(expected)
  })

  it("missing lane columns do not widen the scan to another install's films", async () => {
    mocks.missingColumns.add("lane_wait_ms")
    running("prod", "production")
    running("stag", "staging")
    await reconcilePipelinesTick()
    expect(driven()).toEqual(["prod"])
  })

  it("the owner is respected from the first scan after the column arrives, with no restart", async () => {
    mocks.missingColumns.add("runtime_env")
    running("stag", "staging")
    await reconcilePipelinesTick()
    expect(driven()).toEqual(["stag"])
    mocks.missingColumns.clear()
    mocks.enqueueCalls.length = 0
    await reconcilePipelinesTick()
    expect(driven()).toEqual([])
  })
})
