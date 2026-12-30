import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { GetTaskPayloadRequestSchema, GetTaskRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import {
  registerTask,
  registerTaskHandlers,
  getTask,
  cancelTask,
  completeTask,
  _resetRegistry,
} from "../tasks.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../provider-words.js"

const taskDb = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  /** An error the job read answers with (null: it reads `row`). */
  rowError: null as { code: string; message: string } | null,
  /** The `.in("status", [...])` guard markJobCancelled's fast CAS applies. */
  cancelStatusFilter: null as ReturnType<typeof vi.fn> | null,
  /** The `.or(provider …)` filter that keeps use-case wrappers off the fast CAS. */
  cancelProviderFilter: null as ReturnType<typeof vi.fn> | null,
  /** Rows the fast CAS reports as flipped — empty means "nothing to flip". */
  cancelFlipped: [] as Array<{ id: string }>,
  /** The row as the database holds it when the fast CAS lands (null: the read's `row`) — a call sent in between. */
  atFlip: null as Record<string, unknown> | null,
  /** Each fast CAS's chained filters, in order, as [method, args]. */
  flips: [] as Array<Array<[string, unknown[]]>>,
  /** Whether this database has the send marker (`videoRouteSchemaReady`). */
  sendMarker: true,
  /** The single-job cancel helper the held path must delegate to. */
  cancelOwnedJob: vi.fn(),
  /** The shared child sweep every cancel path runs after cancelling a parent. */
  cancelRunningChildJobs: vi.fn(),
}))

// `lib/cancel-job.js` transitively imports `lib/queue.js`, which opens a real
// IORedis handle at module load. Mocking it keeps this suite hermetic AND lets
// the held-cancel test assert delegation rather than a raw UPDATE.
vi.mock("../../cancel-job.js", () => ({
  cancelOwnedJob: taskDb.cancelOwnedJob,
  cancelRunningChildJobs: taskDb.cancelRunningChildJobs,
}))

// 554: a job the fast CAS cancels settles its metered side holds after the flip.
const sideHolds = vi.hoisted(() => ({ settleSideHoldsAfterFlip: vi.fn(async (_ids: readonly string[]) => {}) }))
vi.mock("../../llm-side-hold.js", () => sideHolds)
// Concurrency lanes: a job the fast CAS cancels leaves its line (withdraw.test.ts).
const lanes = vi.hoisted(() => ({ withdrawFromLane: vi.fn(async (_jobId: string) => {}) }))
vi.mock("../../concurrency-lanes/withdraw.js", () => lanes)
vi.mock("../../video-route-schema.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../video-route-schema.js")>()),
  videoRouteSchemaReady: async () => taskDb.sendMarker,
}))
// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts):
// unset, and no job answered, unless a test says so; the read point itself runs for real.
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../../content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("../../content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))
// Mock supabase so cancelTask -> markJobCancelled is a no-op in unit tests.
// The path is relative to tasks.ts, not to this test file.
vi.mock("../../supabase.js", () => {
  // The fast CAS: update().eq().in(status).or(provider), the stop rule's
  // filters (is / or), then select(), its columns included. Every filter is REPLAYED, as the database
  // runs it, over the row as it stands when the flip lands (`atFlip`, else the
  // read's `row`, else a live job): a row whose paid call went out, or that is
  // not pending/processing, is not flipped. A row that passes answers `cancelFlipped`.
  type Replay = Record<string, (...args: unknown[]) => Replay>
  const inFn = vi.fn()
  const orFn = vi.fn()
  taskDb.cancelStatusFilter = inFn
  taskDb.cancelProviderFilter = orFn
  const update = vi.fn().mockImplementation((patch: Record<string, unknown>) => {
    const calls: Array<[string, unknown[]]> = []
    taskDb.flips.push(calls)
    const chain: Record<string, unknown> = {}
    for (const method of ["eq", "in", "is", "or"]) {
      chain[method] = (...args: unknown[]) => {
        if (method === "in") inFn(...args)
        if (method === "or") orFn(...args)
        calls.push([method, args])
        return chain
      }
    }
    chain.select = async (columns: unknown) => {
      const { memorySupabase } = await import("../../../test/memory-tables.js")
      const id = calls.find(([method, args]) => method === "eq" && args[0] === "id")?.[1][1]
      const row = { status: "processing", provider: null, ...(taskDb.atFlip ?? taskDb.row ?? {}), id }
      let replay = (memorySupabase({ tables: { jobs: [row] } }).from("jobs") as unknown as Replay).update!(patch)
      for (const [method, args] of calls) replay = replay[method]!(...args)
      const { data, error } = await (replay.select!(columns) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>)
      return error ? { data: null, error } : { data: (data ?? []).length > 0 ? taskDb.cancelFlipped : [], error: null }
    }
    return chain
  })
  const maybeSingle = vi.fn().mockImplementation(async () => (taskDb.rowError ? { data: null, error: taskDb.rowError } : { data: taskDb.row, error: null }))
  let selectChain: Record<string, unknown>
  selectChain = new Proxy({}, {
    get(_target, prop) {
      if (prop === "maybeSingle") return maybeSingle
      return vi.fn().mockReturnValue(selectChain)
    },
  })
  const select = vi.fn().mockReturnValue(selectChain)
  return {
    supabase: {
      from: vi.fn().mockImplementation(() => ({ update, select })),
    },
  }
})

describe("task lifecycle", () => {
  beforeEach(() => {
    _resetRegistry()
    taskDb.row = null
    taskDb.cancelFlipped = [{ id: "flipped" }]
    taskDb.atFlip = null
    taskDb.flips.length = 0
    taskDb.sendMarker = true
    taskDb.cancelOwnedJob.mockReset().mockResolvedValue({ kind: "cancelled", analysisJobId: null })
    taskDb.cancelRunningChildJobs.mockReset().mockResolvedValue(0)
    check.marked = false
    check.unreadable = false
    check.unknown = false
    check.hang = false
    check.answered.clear()
    check.reads.length = 0
  })

  it("registers a task and retrieves it", () => {
    const t = registerTask({ taskId: "j1", userId: "u1", kind: "image" })
    expect(getTask("j1")?.taskId).toBe("j1")
    expect(getTask("j1")?.userId).toBe("u1")
    expect(getTask("j1")?.kind).toBe("image")
    expect(t.abortController.signal.aborted).toBe(false)
  })

  it("returns null for an unknown taskId", () => {
    expect(getTask("nope")).toBeNull()
  })

  it("rejects cancel from a different user", async () => {
    registerTask({ taskId: "j2", userId: "u1", kind: "image" })
    const ok = await cancelTask("j2", "u-other")
    expect(ok).toBe(false)
    // Foreign cancel must not evict the task either.
    expect(getTask("j2")).not.toBeNull()
  })

  it("returns false when cancelling an unknown task", async () => {
    const ok = await cancelTask("unknown", "u1")
    expect(ok).toBe(false)
  })

  it("cancels the task for its owner and aborts the signal", async () => {
    const t = registerTask({ taskId: "j3", userId: "u1", kind: "video" })
    expect(t.abortController.signal.aborted).toBe(false)
    const ok = await cancelTask("j3", "u1")
    expect(ok).toBe(true)
    expect(t.abortController.signal.aborted).toBe(true)
    expect(getTask("j3")).toBeNull()
  })

  it("completes by removing from registry", () => {
    registerTask({ taskId: "j4", userId: "u1", kind: "audio" })
    completeTask("j4")
    expect(getTask("j4")).toBeNull()
  })

  it("redacts private remux bases and server-only __ keys from tasks/result output", async () => {
    taskDb.row = {
      status: "completed",
      output_data: {
        videoUrl: "https://public.example/final.mp4",
        pro: { unscoredUrl: "https://private.example/base.mp4" },
        __checkpoint: { stage: 2 },
      },
      error_message: null,
    }
    registerTask({ taskId: "j-private", userId: "u1", kind: "video" })

    const handlers = new Map<unknown, (req: { params: { taskId: string } }) => Promise<unknown>>()
    const server = {
      server: {
        setRequestHandler: vi.fn((schema: unknown, handler: (req: { params: { taskId: string } }) => Promise<unknown>) => {
          handlers.set(schema, handler)
        }),
      },
    }
    registerTaskHandlers(server as never, () => "u1")

    const handler = handlers.get(GetTaskPayloadRequestSchema)
    expect(handler).toBeDefined()
    const result = await handler!({ params: { taskId: "j-private" } })

    expect(JSON.stringify(result)).toContain("https://public.example/final.mp4")
    expect(JSON.stringify(result)).not.toContain("unscoredUrl")
    expect(JSON.stringify(result)).not.toContain("private.example")
    expect(JSON.stringify(result)).not.toContain("__checkpoint")
  })

  it("tasks/result hands back a Read Collection job's text, derived from the records its route stores", async () => {
    taskDb.row = {
      status: "completed",
      job_type: "collection-read",
      output_data: { json: [{ id: "r1", title: "First", url: "https://a.test/1", createdAt: "2026-10-06T09:00:00.000Z" }], count: 1, collectionName: "News", textFormat: "headlines" },
      error_message: null,
    }
    registerTask({ taskId: "j-collection", userId: "u1", kind: "workflow" })
    const result = await handlersFor("u1").get(GetTaskPayloadRequestSchema)!({ params: { taskId: "j-collection" } }) as { output?: Record<string, unknown> }
    expect(result.output).toMatchObject({ text: "- First · 2026-10-06 · https://a.test/1", generatedText: "- First · 2026-10-06 · https://a.test/1" })
  })

  describe("tasks/result's output where provider details are hidden (HIDE_PROVIDER_DETAILS)", () => {
    /** A finished job's output: its result, and the sentences it carries for its reader. */
    const stored = () => ({
      videoUrl: "https://public.example/final.mp4",
      generatedText: "KIE and Replicate are companies.",
      providerTaskId: "task-123",
      error: "KIE returned 500 on the third part",
      partial: { deliveredSec: 48.25, sourceSec: 120, parts: { delivered: 2, planned: 5 }, reason: "part_failed", message: "Replicate stopped: we remade the first 0:48 of 2:00." },
      unchanged: { message: "fal refused the face." },
    })

    async function payload(): Promise<{ output?: Record<string, unknown> }> {
      taskDb.row = { status: "completed", job_type: "cast-swap", user_id: "u1", output_data: stored(), error_message: null }
      registerTask({ taskId: "j-shown", userId: "u1", kind: "video" })
      return (await handlersFor("u1").get(GetTaskPayloadRequestSchema)!({ params: { taskId: "j-shown" } })) as { output?: Record<string, unknown> }
    }

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it.each(["", "0"])("HIDE_PROVIDER_DETAILS=%j: the output as the row holds it", async (value) => {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
      expect((await payload()).output).toStrictEqual(stored())
    })

    it("hidden: its failure and its notices name no provider; the result, the link and the task id as made", async () => {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
      expect((await payload()).output).toStrictEqual({
        ...stored(),
        error: "The provider returned 500 on the third part",
        partial: { ...stored().partial, message: "The provider stopped: we remade the first 0:48 of 2:00." },
        unchanged: { message: "The provider refused the face." },
      })
    })
  })

  /** Wire the four tasks/* handlers and hand back the map, keyed by schema. */
  function handlersFor(userId: string) {
    const handlers = new Map<unknown, (req: { params: { taskId: string } }) => Promise<unknown>>()
    const server = {
      server: {
        setRequestHandler: vi.fn((schema: unknown, handler: (req: { params: { taskId: string } }) => Promise<unknown>) => {
          handlers.set(schema, handler)
        }),
      },
    }
    registerTaskHandlers(server as never, () => userId)
    return handlers
  }

  /**
   * A held job (spec 2026-09-03-job-policy-hook-design §6.4) is blocked on a
   * decision that is NOT the caller's to make. `working` (the `default:` arm)
   * leaves an agent polling a job that will never move on its own; the MCP task
   * enum's one non-working, non-terminal member says exactly the right thing.
   */
  it("replaces a trend run's failure text in tasks/get and tasks/result", async () => {
    // The row as the select's marker alias (`input_data->trend`) returns it.
    taskDb.row = {
      status: "failed",
      output_data: null,
      error_message: "failed for the hidden role",
      trend_run_marker: { slug: "the-trend" },
    }
    registerTask({ taskId: "j-trend", userId: "u1", kind: "video" })
    const handlers = handlersFor("u1")
    const got = (await handlers.get(GetTaskRequestSchema)!({ params: { taskId: "j-trend" } })) as { statusMessage?: string }
    expect(got.statusMessage).toBe("This run didn't finish.")
    const result = await handlers.get(GetTaskPayloadRequestSchema)!({ params: { taskId: "j-trend" } })
    expect(JSON.stringify(result)).toContain("This run didn't finish.")
    expect(JSON.stringify(result)).not.toContain("hidden role")
  })

  describe("a failed job whose request the content check answered with other texts", () => {
    const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"
    async function failureTexts(): Promise<{ statusMessage?: string; error?: unknown }> {
      taskDb.row = { status: "failed", output_data: null, error_message: SENTENCE, user_id: "u1", job_type: "generate-image" }
      registerTask({ taskId: "j-answered", userId: "u1", kind: "image" })
      const handlers = handlersFor("u1")
      const got = (await handlers.get(GetTaskRequestSchema)!({ params: { taskId: "j-answered" } })) as { statusMessage?: string }
      const result = (await handlers.get(GetTaskPayloadRequestSchema)!({ params: { taskId: "j-answered" } })) as Record<string, unknown>
      return { statusMessage: got.statusMessage, error: JSON.stringify(result).includes(SENTENCE) ? SENTENCE : JSON.stringify(result).includes(ANSWERED_REQUEST_FAILURE_MESSAGE) ? ANSWERED_REQUEST_FAILURE_MESSAGE : undefined }
    }

    it("tasks/get and tasks/result give the neutral sentence (an MCP session is never an admin one)", async () => {
      check.marked = true
      check.answered.add("j-answered")
      expect(await failureTexts()).toEqual({ statusMessage: ANSWERED_REQUEST_FAILURE_MESSAGE, error: ANSWERED_REQUEST_FAILURE_MESSAGE })
      expect(check.reads).toEqual([["j-answered"], ["j-answered"]])
    })

    it("a job the check never answered keeps its own sentence in both", async () => {
      check.marked = true
      expect(await failureTexts()).toEqual({ statusMessage: SENTENCE, error: SENTENCE })
    })

    it("the database's mark unset: its own sentence in both, and nothing asks the record", async () => {
      check.answered.add("j-answered")
      expect(await failureTexts()).toEqual({ statusMessage: SENTENCE, error: SENTENCE })
      expect(check.reads).toEqual([])
    })
  })

  it("tasks/get maps a pending_review job to input_required, not working", async () => {
    taskDb.row = { status: "pending_review", output_data: null, error_message: null }
    registerTask({ taskId: "j-held", userId: "u1", kind: "image" })

    const handler = handlersFor("u1").get(GetTaskRequestSchema)
    const result = (await handler!({ params: { taskId: "j-held" } })) as { status: string }

    expect(result.status).toBe("input_required")
  })

  it("tasks/result reports a held job as input_required instead of burning the 90s long-poll", async () => {
    taskDb.row = { status: "pending_review", output_data: null, error_message: null }
    registerTask({ taskId: "j-held-2", userId: "u1", kind: "image" })

    const handler = handlersFor("u1").get(GetTaskPayloadRequestSchema)
    const started = Date.now()
    const result = (await handler!({ params: { taskId: "j-held-2" } })) as { status: string; output?: unknown }

    expect(result.status).toBe("input_required")
    // No output is invented from a held row (output_data is NULL by contract).
    expect(result.output ?? null).toBeNull()
    expect(Date.now() - started).toBeLessThan(1000)
    // The task must STAY in the registry: the review resolves later and the
    // client re-calls tasks/result.
    expect(getTask("j-held-2")).not.toBeNull()
  })

  /**
   * D17 says a held job IS cancellable, but a bare `UPDATE … SET status =
   * 'cancelled'` is the wrong way to do it: no worker is left to refund the
   * reservation, so the credits stay `reserved` forever and the withheld media
   * is orphaned. The whole D17 sequence (flip + refund + owned-object delete +
   * a `withdrawn` decision) lives in `cancelOwnedJob`; MCP must delegate.
   */
  // The stop rule (lib/stop-rule.ts, decided 2026-12-05): a job whose paid call already went out
  // — any provider task, a video's send mark, a synchronous call billed whole — or a segmented
  // video run, is never flipped to cancelled and refunded from here. It goes through the shared
  // cancel, which leaves it to finish (delivered and charged).
  it.each([
    ["a started Seedance 2.x video", { status: "processing", job_type: "image-to-video", provider_task_id: "task-1", video_send_started_at: null, model: "seedance-2-5", inputType: "image-to-video" }],
    ["a Seedance 2.x video marked started before its task id is saved", { status: "processing", job_type: "text-to-video", provider_task_id: null, video_send_started_at: "2026-11-27T00:00:00Z", model: "seedance-2", inputType: "text-to-video" }],
    ["a segmented video run", { status: "processing", job_type: "generate-video-pro", provider_task_id: null, video_send_started_at: null, model: "seedance-2-5", inputType: "generate-video-pro" }],
    ["any job whose provider task is out (an image)", { status: "processing", job_type: "generate-image", provider_task_id: "task-1", video_send_started_at: null, model: "flux-pro", inputType: "generate-image" }],
    ["a synchronous call billed whole that has started", { status: "processing", job_type: "text-to-speech", provider_task_id: null, provider_kind: "elevenlabs-sync", provider_call_started_at: "2026-12-05T10:00:00Z", video_send_started_at: null, model: "eleven_v3", inputType: "text-to-speech" }],
  ])("%s is cancelled only through the shared cancel, never the bare flip", async (_name, row) => {
    const before = taskDb.row
    taskDb.row = row as never
    registerTask({ taskId: "j-video", userId: "u1", kind: "video" })
    const flips = taskDb.cancelStatusFilter!.mock.calls.length
    const withdrawals = lanes.withdrawFromLane.mock.calls.length
    try {
      expect(await cancelTask("j-video", "u1")).toBe(true)
      expect(taskDb.cancelOwnedJob).toHaveBeenCalledWith("j-video", "u1")
      // The bare flip (and what follows it) never ran for this job.
      expect(taskDb.cancelStatusFilter!.mock.calls.length).toBe(flips)
      expect(lanes.withdrawFromLane.mock.calls.length).toBe(withdrawals)
    } finally {
      taskDb.row = before
    }
  })

  it("a started video the shared cancel leaves running is NOT reported cancelled, and its task stays registered and un-aborted", async () => {
    const before = taskDb.row
    taskDb.row = { status: "processing", job_type: "image-to-video", provider_task_id: "task-1", video_send_started_at: null, model: "seedance-2-5", inputType: "image-to-video" } as never
    taskDb.cancelOwnedJob.mockResolvedValue({ kind: "in_flight" })
    const task = registerTask({ taskId: "j-running", userId: "u1", kind: "video" })
    try {
      expect(await cancelTask("j-running", "u1")).toBe(false)
      expect(task.abortController.signal.aborted).toBe(false)
      expect(getTask("j-running")).not.toBeNull()
    } finally {
      taskDb.row = before
    }
  })

  it("a stop read that fails cancels nothing: the cancel is refused (retryable), never the bare flip", async () => {
    const flips = taskDb.cancelStatusFilter!.mock.calls.length
    taskDb.rowError = { code: "57014", message: "statement timeout" }
    const task = registerTask({ taskId: "j-unknown", userId: "u1", kind: "video" })
    try {
      await expect(cancelTask("j-unknown", "u1")).rejects.toMatchObject({ name: "TaskCancelUnavailableError", retryable: true })
      expect(taskDb.cancelStatusFilter!.mock.calls.length).toBe(flips)
      expect(taskDb.cancelOwnedJob).not.toHaveBeenCalled()
      expect(task.abortController.signal.aborted).toBe(false)
    } finally {
      taskDb.rowError = null
    }
  })

  it("a database without the send marker (its schema not applied yet) cancels as it always did, its flip naming no send marker", async () => {
    taskDb.rowError = { code: "42703", message: 'column jobs.video_send_started_at does not exist' }
    taskDb.sendMarker = false
    taskDb.cancelFlipped = [{ id: "j-old-schema", input_data: {} }] as never
    const flips = taskDb.cancelStatusFilter!.mock.calls.length
    registerTask({ taskId: "j-old-schema", userId: "u1", kind: "video" })
    try {
      expect(await cancelTask("j-old-schema", "u1")).toBe(true)
      expect(taskDb.cancelStatusFilter!.mock.calls.length).toBe(flips + 1)
      expect(taskDb.flips[0]).toContainEqual(["is", ["provider_task_id", null]])
      expect(taskDb.flips[0]).not.toContainEqual(["is", ["video_send_started_at", null]])
    } finally {
      taskDb.rowError = null
    }
  })

  it("any other job — its call not gone out yet — keeps the fast flip, which carries the stop rule's filters", async () => {
    const before = taskDb.row
    taskDb.row = { status: "processing", job_type: "generate-image", provider_task_id: null, provider_kind: "pre-task", provider_call_started_at: "2026-12-05T10:00:00Z", video_send_started_at: null, model: "flux-pro", inputType: "generate-image" } as never
    taskDb.cancelFlipped = [{ id: "j-img", input_data: {} }] as never
    registerTask({ taskId: "j-img", userId: "u1", kind: "image" })
    try {
      expect(await cancelTask("j-img", "u1")).toBe(true)
      expect(taskDb.cancelStatusFilter).toHaveBeenCalledWith("status", ["pending", "processing"])
      expect(taskDb.cancelOwnedJob).not.toHaveBeenCalled()
      expect(taskDb.flips[0]).toContainEqual(["is", ["provider_task_id", null]])
      expect(taskDb.flips[0]).toContainEqual(["or", ["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"]])
      expect(taskDb.flips[0]).toContainEqual(["is", ["video_send_started_at", null]])
    } finally {
      taskDb.row = before
    }
  })

  it("a call that goes out between the stop read and the fast flip is not flipped: the shared cancel leaves it running, and the task is not reported cancelled", async () => {
    const before = taskDb.row
    const read = { status: "processing", job_type: "generate-image", provider_task_id: null, provider_kind: null, provider_call_started_at: null, video_send_started_at: null, model: "flux-pro", inputType: "generate-image" }
    taskDb.row = read as never
    taskDb.cancelOwnedJob.mockResolvedValue({ kind: "in_flight" })
    lanes.withdrawFromLane.mockClear()
    sideHolds.settleSideHoldsAfterFlip.mockClear()
    try {
      for (const sent of [{ provider_task_id: "task-late" }, { provider_kind: "kie-suno-voice-create", provider_call_started_at: "2026-12-05T10:00:00Z" }, { video_send_started_at: "2026-12-05T10:00:00Z" }]) {
        taskDb.atFlip = { ...read, ...sent }
        const task = registerTask({ taskId: "j-race", userId: "u1", kind: "image" })
        expect(await cancelTask("j-race", "u1")).toBe(false)
        expect(taskDb.cancelOwnedJob).toHaveBeenLastCalledWith("j-race", "u1")
        expect(task.abortController.signal.aborted).toBe(false)
        expect(getTask("j-race")).not.toBeNull()
      }
      expect(lanes.withdrawFromLane).not.toHaveBeenCalled()
      expect(sideHolds.settleSideHoldsAfterFlip).not.toHaveBeenCalled()
      expect(taskDb.cancelRunningChildJobs).not.toHaveBeenCalled()
    } finally {
      taskDb.row = before
    }
  })

  it("delegates a cancel the fast CAS could not flip to cancelOwnedJob (the held-job path)", async () => {
    // The narrow CAS matches nothing — the row is not pending/processing.
    taskDb.cancelFlipped = []
    registerTask({ taskId: "j-held-3", userId: "u1", kind: "image" })

    const ok = await cancelTask("j-held-3", "u1")

    expect(ok).toBe(true)
    expect(taskDb.cancelOwnedJob).toHaveBeenCalledWith("j-held-3", "u1")
    // The bare flip must stay narrow: a held row is never touched by it.
    expect(taskDb.cancelStatusFilter).toHaveBeenCalledWith("status", ["pending", "processing"])
  })

  // A use-case wrapper owns a hidden run and a reserved fee: a bare flip would
  // strand both (no worker settles a wrapper). The fast CAS excludes it, so it
  // lands on cancelOwnedJob, which refunds the fee and stops the run.
  it("keeps use-case wrappers off the bare flip (NULL providers kept) and hands them to cancelOwnedJob", async () => {
    taskDb.cancelFlipped = []
    registerTask({ taskId: "j-wrapper", userId: "u1", kind: "video" })

    await cancelTask("j-wrapper", "u1")

    expect(taskDb.cancelProviderFilter).toHaveBeenCalledWith("provider.is.null,provider.neq.use-case")
    expect(taskDb.cancelOwnedJob).toHaveBeenCalledWith("j-wrapper", "u1")
  })

  // Concurrency lanes: a job parked waiting for a slot is `queued`. No worker
  // will refund it or take its parked entry off the queue, so it never takes
  // the bare flip: the narrow CAS misses it and it goes through cancelOwnedJob,
  // which withdraws it, removes its entry by its stored id and refunds it.
  it("the MCP task cancel cancels a queued job (through the funnel that withdraws, removes and refunds it)", async () => {
    taskDb.cancelFlipped = [] // the fast CAS does not match a queued row
    registerTask({ taskId: "j-queued", userId: "u1", kind: "video" })

    expect(await cancelTask("j-queued", "u1")).toBe(true)

    expect(taskDb.cancelStatusFilter).toHaveBeenCalledWith("status", ["pending", "processing"])
    expect(taskDb.cancelOwnedJob).toHaveBeenCalledWith("j-queued", "u1")
  })

  it("answers false, and keeps the task running, when the shared cancel leaves the job in flight", async () => {
    taskDb.cancelFlipped = [] // the fast CAS does not match
    taskDb.cancelOwnedJob.mockResolvedValueOnce({ kind: "in_flight" })
    const task = registerTask({ taskId: "j-in-flight", userId: "u1", kind: "video" })

    expect(await cancelTask("j-in-flight", "u1")).toBe(false)

    // Nothing was cancelled: the task is still registered, and nobody waiting on it was told otherwise.
    expect(task.abortController.signal.aborted).toBe(false)
    expect(getTask("j-in-flight")).not.toBeNull()
  })

  it("a job the fast CAS cancelled leaves its concurrency lane", async () => {
    taskDb.cancelFlipped = [{ id: "j-pending" }]
    registerTask({ taskId: "j-pending", userId: "u1", kind: "image" })
    lanes.withdrawFromLane.mockClear()

    await cancelTask("j-pending", "u1")

    expect(lanes.withdrawFromLane).toHaveBeenCalledWith("j-pending")
  })

  it("does NOT reach cancelOwnedJob when the fast CAS already flipped the row", async () => {
    taskDb.cancelFlipped = [{ id: "j-live" }]
    registerTask({ taskId: "j-live", userId: "u1", kind: "image" })

    await cancelTask("j-live", "u1")

    expect(taskDb.cancelOwnedJob).not.toHaveBeenCalled()
    // 554: its side holds settle after the flip.
    expect(sideHolds.settleSideHoldsAfterFlip).toHaveBeenCalledWith(["j-live"])
  })

  // Ruling 23: cancelling a parent cancels its still-running children on EVERY
  // cancel path — MCP tasks/cancel runs the same shared sweep as the route.
  it("a parent the fast CAS flipped takes its children with it (the shared sweep)", async () => {
    taskDb.cancelFlipped = [{ id: "j-parent" }]
    registerTask({ taskId: "j-parent", userId: "u1", kind: "video" })

    await cancelTask("j-parent", "u1")

    expect(taskDb.cancelRunningChildJobs).toHaveBeenCalledWith("j-parent", "u1", { analysisJobId: null })
  })

  it("the fast path hands the flipped row's analysis child to the sweep", async () => {
    taskDb.cancelFlipped = [{ id: "j-draft", input_data: { analysisJobId: "j-analysis" } } as never]
    registerTask({ taskId: "j-draft", userId: "u1", kind: "video" })

    await cancelTask("j-draft", "u1")

    expect(taskDb.cancelRunningChildJobs).toHaveBeenCalledWith("j-draft", "u1", { analysisJobId: "j-analysis" })
  })

  it("a parent cancelOwnedJob cancelled (held / use-case path) takes its children too", async () => {
    taskDb.cancelFlipped = []
    taskDb.cancelOwnedJob.mockResolvedValue({ kind: "cancelled", analysisJobId: "j-analysis" })
    registerTask({ taskId: "j-held-parent", userId: "u1", kind: "video" })

    await cancelTask("j-held-parent", "u1")

    expect(taskDb.cancelRunningChildJobs).toHaveBeenCalledWith("j-held-parent", "u1", { analysisJobId: "j-analysis" })
  })

  it("no child sweep when the parent was not cancelled (terminal / in flight)", async () => {
    taskDb.cancelFlipped = []
    taskDb.cancelOwnedJob.mockResolvedValue({ kind: "invalid_status", status: "completed" })
    registerTask({ taskId: "j-done", userId: "u1", kind: "video" })

    await cancelTask("j-done", "u1")

    expect(taskDb.cancelRunningChildJobs).not.toHaveBeenCalled()
  })

  it("registers timestamp and a fresh AbortController per task", () => {
    const t1 = registerTask({ taskId: "ja", userId: "u1", kind: "image" })
    const t2 = registerTask({ taskId: "jb", userId: "u1", kind: "image" })
    expect(t1.abortController).not.toBe(t2.abortController)
    expect(typeof t1.startedAt).toBe("number")
    expect(t1.startedAt).toBeLessThanOrEqual(Date.now())
  })
})
