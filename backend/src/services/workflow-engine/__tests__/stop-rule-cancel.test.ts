// @test-units-by-name it names only legacy job types and models, never a node unit
/**
 * The stop rule in the workflow engine's cancel (node-executor.ts
 * `cancelJobAndThrow`, reached by a workflow Stop, an app run's cancel and a
 * node's timeout): a job whose paid call already went out — a provider task,
 * a video's send mark, a synchronous call billed whole — is NOT cancelled
 * (decided 2026-12-05, for every job, not only video). It keeps running (it
 * finishes in the library and is charged by its own settle), nothing is
 * refunded, and the node fails with the "stopped, finishing" code. Before the
 * call goes out the cancel is free, as always — and its write only flips a row
 * whose call still has not gone out (`withUnsentFilters`).
 *
 * The fake database replays every filter the write chains (eq, in, not, and
 * the rule's is / or) over the row as it stands when the write lands
 * (`h.atFlip`: a call sent between the cancel's read and its write).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  /** The row the database holds from the write on (null: unchanged) — a call sent in between. */
  atFlip: null as Record<string, unknown> | null,
  flips: [] as Array<{ filters: string[] }>,
  refunds: [] as string[],
  stopped: [] as string[],
  readError: false,
  /** Whether this database has the send marker (`videoRouteSchemaReady`). */
  sendMarker: true,
}))

vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const filters: string[] = []
      const calls: Array<[string, unknown[]]> = []
      let patch: Record<string, unknown> | null = null
      let columns: unknown
      const chain: Record<string, unknown> = {}
      chain.select = (asked: unknown) => ((columns = asked), chain)
      chain.update = (p: Record<string, unknown>) => ((patch = p), chain)
      for (const method of ["eq", "in", "not", "is", "or"]) {
        chain[method] = (...args: unknown[]) => {
          calls.push([method, args])
          filters.push(
            method === "in" ? `in:${String(args[0])}=${(args[1] as string[]).join(",")}`
              : method === "is" ? `is:${String(args[0])}=${String(args[1])}`
                : `${method}:${String(args[0])}`,
          )
          return chain
        }
      }
      chain.maybeSingle = async () => h.readError ? { data: null, error: { message: "connection closed" } } : { data: h.row, error: null }
      chain.single = async () => ({ data: h.row, error: null })
      chain.insert = () => ({ then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok) })
      chain.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        if (!patch) return Promise.resolve({ data: h.row, error: null }).then(ok, ko)
        const write = patch
        return (async () => {
          if (h.atFlip) {
            h.row = h.atFlip
            h.atFlip = null
          }
          h.flips.push({ filters: [...filters] })
          type Replay = Record<string, (...args: unknown[]) => Replay>
          const { memorySupabase } = await import("../../../test/memory-tables.js")
          let replay = (memorySupabase({ tables: { jobs: [{ id: "j-1", ...h.row }] } }).from("jobs") as unknown as Replay).update!(write)
          for (const [method, args] of calls) replay = replay[method]!(...args)
          const { data, error } = await (replay.select!(columns) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>)
          if (error) return { data: null, error }
          const won = (data ?? []).length > 0
          if (won) h.row = { ...h.row, ...write }
          return { data: won ? [{ id: "j-1" }] : [], error: null }
        })().then(ok, ko)
      }
      return chain
    },
  },
}))
vi.mock("../../../lib/video-route-schema.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/video-route-schema.js")>()),
  videoRouteSchemaReady: async () => h.sendMarker,
  stopRuleSelect: async (select: string) => select,
}))
vi.mock("../../../lib/config.js", async (orig) => ({ ...(await orig<typeof import("../../../lib/config.js")>()), hasCredits: () => true }))
vi.mock("../../../workers/shared.js", () => ({ requestJobStop: async (id: string) => { h.stopped.push(id) }, refundJobCredits: vi.fn(async (_l: unknown, id: string) => { h.refunds.push(id) }) }))
vi.mock("../../../lib/credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: vi.fn(async (id: string) => { h.refunds.push(id) }) }))
vi.mock("../../../lib/cancel-job.js", () => ({ settleMeteredHoldsBeforeCancel: async () => "not-metered", settleMeteredHoldAfterFlip: async () => "refund" }))
vi.mock("../../../lib/llm-side-hold.js", () => ({ settleSideHoldsAfterFlip: async () => {} }))
vi.mock("../../../lib/concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: async () => {} }))

// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts):
// unset, and no job answered, unless a test says so; the run copy's own question runs for real.
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../../../lib/content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("../../../lib/content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

const { cancelJobAndThrow } = await import("../node-executor.js")
const { ANSWERED_REQUEST_FAILURE_MESSAGE } = await import("../../../lib/provider-words.js")
const { STOPPED_FINISHING_CODE, TIMED_OUT_FINISHING_CODE } = await import("../../../lib/stop-rule.js")

const ctx = { userId: "u-1", stepCharges: undefined } as never
const thrown = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as Error & { errorCode?: string })
const T0 = "2026-12-05T10:00:00Z"
const STOP_RULE_OR = "or:provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"

beforeEach(() => {
  check.marked = false
  check.unreadable = false
  check.unknown = false
  check.hang = false
  check.answered.clear()
  check.reads.length = 0
  h.flips = []
  h.refunds = []
  h.stopped = []
  h.readError = false
  h.atFlip = null
  h.sendMarker = true
})

describe("cancelJobAndThrow — the stop rule", () => {
  it("a started Seedance 2.x job is left running: no flip, no refund, the node reads 'stopped, finishing'", async () => {
    h.row = { status: "processing", job_type: "image-to-video", provider_task_id: "kie-task-1", model: "seedance-2-5" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-video", 100, ctx))
    expect(err?.errorCode).toBe(STOPPED_FINISHING_CODE)
    expect(h.flips).toEqual([])
    expect(h.refunds).toEqual([])
  })

  it("leaves the paid job with its reservation if its started state cannot be verified", async () => {
    h.readError = true
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-video", 100, ctx))
    expect(err?.message).toContain("Could not verify")
    expect(h.refunds).toEqual([])
    expect(h.flips).toEqual([])
  })

  it("on the route too (its task reference, or a claim with a start in flight)", async () => {
    h.row = { status: "processing", job_type: "voiced-video", provider_task_id: "alt:claimed", model: "seedance-2" }
    expect((await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "voiced-video", 100, ctx)))?.errorCode).toBe(STOPPED_FINISHING_CODE)
    expect(h.refunds).toEqual([])
  })

  it("a node timeout follows the same rule, with its own words", async () => {
    h.row = { status: "processing", job_type: "extend-video", provider_task_id: "kie-task-2", model: "seedance-2-5-flash" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Node timeout: …", "extend-video", 100, ctx))
    expect(err?.errorCode).toBe(TIMED_OUT_FINISHING_CODE)
    expect(h.refunds).toEqual([])
  })

  it("before a task exists the cancel is free, and its write flips only a row whose call has not gone out", async () => {
    h.row = { status: "processing", job_type: "image-to-video", provider_task_id: null, model: "seedance-2-5" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-video", 100, ctx))
    expect(err?.message).toBe("Execution cancelled")
    expect(h.flips[0]!.filters).toContain("is:provider_task_id=null")
    expect(h.flips[0]!.filters).toContain(STOP_RULE_OR)
    expect(h.flips[0]!.filters).toContain("is:video_send_started_at=null")
    expect(h.refunds).toContain("j-1")
  })

  it("on a database without the send marker, the write names none (and still cancels a job whose call has not gone out)", async () => {
    h.sendMarker = false
    h.row = { status: "processing", job_type: "generate-image", provider_task_id: null, model: "nano-banana" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-image", 100, ctx))
    expect(err?.message).toBe("Execution cancelled")
    expect(h.flips[0]!.filters).toContain("is:provider_task_id=null")
    expect(h.flips[0]!.filters).not.toContain("is:video_send_started_at=null")
    expect(h.refunds).toEqual(["j-1"])
  })

  it.each(["generate-video-pro", "edit-video-pro", "ugc-clip"])("%s stops after current work and leaves the parent with its hold", async (jobType) => {
    h.row = { status: "processing", job_type: jobType, model: "seedance-2-5" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", jobType, 100, ctx))
    expect(err?.errorCode).toBe("stopped_finishing")
    expect(h.stopped).toEqual(["j-1"])
    expect(h.flips).toEqual([])
    expect(h.refunds).toEqual([])
  })

  it.each(["generate-video-pro", "edit-video-pro", "ugc-clip"])("a queued %s with no started segment cancels and refunds immediately", async (jobType) => {
    h.row = { status: "queued", job_type: jobType, model: "seedance-2-5" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", jobType, 100, ctx))
    expect(err?.message).toBe("Execution cancelled")
    expect(h.flips[0]?.filters).toContain("in:status=queued,pending")
    expect(h.flips[0]?.filters).toContain("is:video_send_started_at=null")
    expect(h.refunds).toEqual(["j-1"])
  })

  it.each([["extend-video", "seedance-2-5-extend"], ["video-upscale", "seedance-2-5-hd"]])("%s recognizes a started submit even before a task id exists", async (jobType, provider) => {
    h.row = { status: "processing", job_type: jobType, model: provider, provider_task_id: null, video_send_started_at: new Date().toISOString() }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", jobType, 100, ctx))
    expect(err?.errorCode).toBe("stopped_finishing")
    expect(h.flips).toEqual([])
    expect(h.refunds).toEqual([])
  })

  it("any model's job whose task is out is left running too — the rule is not Seedance's alone: no flip, no refund", async () => {
    h.row = { status: "processing", job_type: "image-to-video", provider_task_id: "kie-task-3", model: "kling-3.0" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-video", 100, ctx))
    expect(err?.errorCode).toBe(STOPPED_FINISHING_CODE)
    expect(h.flips).toEqual([])
    expect(h.refunds).toEqual([])
  })

  // Every job whose paid call went out, on a Stop and on a timeout alike.
  const SENT: Array<[string, string, Record<string, unknown>]> = [
    ["an image whose provider task is out", "generate-image", { job_type: "generate-image", provider_task_id: "kie-task-9", model: "nano-banana" }],
    ["a synchronous call billed whole that has started", "text-to-speech", { job_type: "text-to-speech", provider_task_id: null, provider_kind: "elevenlabs-sync", provider_call_started_at: T0 }],
    ["a video of a model the route does not follow, its send marked", "generate-video", { job_type: "image-to-video", provider_task_id: null, video_send_started_at: T0, model: "kling-3.0" }],
  ]
  for (const [label, nodeType, sent] of SENT) {
    for (const [reason, code] of [["Execution cancelled", STOPPED_FINISHING_CODE], ["Node timeout: …", TIMED_OUT_FINISHING_CODE]] as const) {
      it(`${label} is left running on ${code === STOPPED_FINISHING_CODE ? "a Stop" : "a timeout"}: no flip, no refund, '${code}'`, async () => {
        h.row = { status: "processing", ...sent }
        const err = await thrown(cancelJobAndThrow("j-1", "log-1", reason, nodeType, 100, ctx))
        expect(err?.errorCode).toBe(code)
        expect(h.flips).toEqual([])
        expect(h.refunds).toEqual([])
      })
    }
  }

  it("a call that goes out between the read and the write: the write misses, the job is left running and nothing is refunded", async () => {
    for (const [reason, code] of [["Execution cancelled", STOPPED_FINISHING_CODE], ["Node timeout: …", TIMED_OUT_FINISHING_CODE]] as const) {
      for (const sent of [{ provider_task_id: "task-late" }, { provider_kind: "kie-suno-voice-create", provider_call_started_at: T0 }, { video_send_started_at: T0 }]) {
        h.flips = []
        h.refunds = []
        const read = { status: "processing", job_type: "generate-image", provider_task_id: null, model: "nano-banana" }
        h.row = read
        h.atFlip = { ...read, ...sent }
        const err = await thrown(cancelJobAndThrow("j-1", "log-1", reason, "generate-image", 100, ctx))
        expect(err?.errorCode).toBe(code)
        expect(h.flips).toHaveLength(1)
        expect(h.row.status).toBe("processing")
        expect(h.refunds).toEqual([])
      }
    }
  })

  it("a held job (parked on a reviewer) is the one exception: withdrawn and refunded though its task is out, its write pinned to the held status (D17)", async () => {
    h.row = { status: "pending_review", job_type: "generate-image", provider_task_id: "kie-task-1", model: "nano-banana" }
    const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-image", 100, ctx))
    expect(err?.message).toBe("Execution cancelled")
    expect(h.flips[0]!.filters).toContain("in:status=pending_review")
    expect(h.flips[0]!.filters).not.toContain("is:provider_task_id=null")
    expect(h.row.status).toBe("cancelled")
    expect(h.refunds).toEqual(["j-1"])
  })

  it("the worker's pickup beat and a measured LLM call are not paid calls the rule holds: the job is cancelled and refunded", async () => {
    for (const kind of ["pre-task", "anthropic-sync", "copilot-turn"]) {
      h.flips = []
      h.refunds = []
      h.row = { status: "processing", job_type: "generate-image", provider_task_id: null, provider_kind: kind, provider_call_started_at: T0 }
      const err = await thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-image", 100, ctx))
      expect(err?.message).toBe("Execution cancelled")
      expect(h.row.status).toBe("cancelled")
      expect(h.refunds).toEqual(["j-1"])
    }
  })
})

describe("cancelJobAndThrow — a job that failed in the gap, whose request the content check answered with other texts", () => {
  const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"
  const failedInTheGap = () => {
    h.row = { status: "failed", job_type: "generate-image", provider_task_id: null, error_message: SENTENCE, output_data: null }
    return thrown(cancelJobAndThrow("j-1", "log-1", "Execution cancelled", "generate-image", 4, ctx))
  }

  it("the run's copy carries the neutral sentence, decided with one read of the record", async () => {
    check.marked = true
    check.answered.add("j-1")
    expect((await failedInTheGap())?.message).toBe(ANSWERED_REQUEST_FAILURE_MESSAGE)
    expect(check.reads).toEqual([["j-1"]])
  })

  it("a job the check never answered: the run's copy carries its own sentence", async () => {
    check.marked = true
    expect((await failedInTheGap())?.message).toBe(SENTENCE)
  })

  it("the database's mark unset: its own sentence, and nothing asks the record", async () => {
    check.answered.add("j-1")
    expect((await failedInTheGap())?.message).toBe(SENTENCE)
    expect(check.reads).toEqual([])
  })
})
