import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A user's cancel at every step boundary of the WORKER's retry on the default
 * supplier, answered by the real cancel (lib/cancel-job.ts `cancelOwnedJob`)
 * against the real run: the route's lane (lib/alternate-route.ts), the
 * retry's decision write, and the video provider's own default send
 * (providers/kie/video.ts: its gate, its send mark, its task).
 *
 * The invariant: a cancel the platform ACCEPTED is never followed by a send; a
 * cancel it REFUSED as in flight leaves the run going (delivered and charged,
 * as any run already at a supplier); the hold is released at most once, and
 * exactly once when the job ends without a delivery.
 */

const db = vi.hoisted(() => {
  const tables: Record<string, Array<Record<string, unknown>>> = { jobs: [], usage_logs: [] }
  const valueOf = (row: Record<string, unknown>, col: string): unknown =>
    col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], row)
  /** The PostgREST `or` filter the stop rule writes: `col.is.null`, `col.in.(a,b)`, comma separated. */
  const orOf = (filters: string) => {
    const parts: string[] = []
    let depth = 0
    let cur = ""
    for (const ch of filters) {
      if (ch === "(") depth++
      if (ch === ")") depth--
      if (ch === "," && depth === 0) { parts.push(cur); cur = "" } else cur += ch
    }
    parts.push(cur)
    return (row: Record<string, unknown>) => parts.some((p) => {
      const [col, op, ...rest] = p.split(".")
      const arg = rest.join(".")
      if (op === "is" && arg === "null") return (valueOf(row, col!) ?? null) === null
      if (op === "in") return arg.replace(/^\(|\)$/g, "").split(",").includes(String(valueOf(row, col!)))
      throw new Error(`unsupported or-filter ${p}`)
    })
  }
  const builder = (table: string, patch?: Record<string, unknown>) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = []
    const hits = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
    const write = async () => {
      await db.beforeWrite?.(table, patch!)
      const matched = hits()
      for (const r of matched) Object.assign(r, structuredClone(patch))
      return { data: matched.map((r) => ({ id: r.id })), error: null }
    }
    const chain: Record<string, unknown> = {
      // SQL: NULL <> x is not true.
      neq: (col: string, val: unknown) => (filters.push((r) => { const v = valueOf(r, col); return v !== null && v !== undefined && v !== val }), chain),
      eq: (col: string, val: unknown) => (filters.push((r) => { const v = valueOf(r, col); return v !== null && v !== undefined && v === val }), chain),
      is: (col: string, val: unknown) => (filters.push((r) => (valueOf(r, col) ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(valueOf(r, col))), chain),
      or: (f: string) => (filters.push(orOf(f)), chain),
      order: () => chain,
      limit: () => chain,
      range: () => chain,
      maybeSingle: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: null }),
      single: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: hits()[0] ? null : { message: "not found" } }),
      select: async () => (patch ? write() : { data: hits().map((r) => structuredClone(r)), error: null }),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        (patch ? write().then(() => ({ data: null, error: null })) : Promise.resolve({ data: hits().map((r) => structuredClone(r)), error: null })).then(resolve, reject),
    }
    return chain
  }
  return {
    tables,
    /** Runs before each write lands: the user's cancel, at that moment. */
    beforeWrite: undefined as ((table: string, patch: Record<string, unknown>) => Promise<void> | void) | undefined,
    from: vi.fn((table: string) => ({
      select: () => builder(table),
      update: (patch: Record<string, unknown>) => builder(table, patch),
      insert: async () => ({ data: null, error: null }),
      upsert: async () => ({ data: null, error: null }),
    })),
    /** Every release of the job's hold, by who asked: a reserved hold flips to refunded once (the real refunds' compare-and-set). */
    releaseCalls: [] as string[],
    released: [] as string[],
    release(logId: string, by: string) {
      db.releaseCalls.push(by)
      const log = tables.usage_logs!.find((l) => l.id === logId)
      if (log?.status !== "reserved") return
      log.status = "refunded"
      db.released.push(by)
    },
    mockRunKieTask: vi.fn(),
  }
})

vi.mock("../video-route-schema.js", () => ({ videoRouteSchemaReady: async () => true, stopRuleSelect: async (select: string) => select }))
vi.mock("../supabase.js", () => ({ supabase: { from: db.from, rpc: vi.fn(async () => ({ data: null, error: null })) } }))
vi.mock("../app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../app-settings.js")>()),
  getAppSettings: async () => ({ video_route_policy: { models: {} }, video_route_retry: { environments: ["staging"] } }),
  settingsReadFailed: () => false,
}))
vi.mock("../config.js", async (orig) => ({ ...(await orig<typeof import("../config.js")>()), hasCredits: () => true }))
vi.mock("../job-cost-columns.js", () => ({ jobCostColumns: async (cost: number | null) => ({ provider_cost: cost }) }))
vi.mock("../video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
vi.mock("../video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("../video-route-ledger.js")>()),
  recordRouteStart: vi.fn(async () => "recorded"),
  recordRouteStartRef: vi.fn(async () => {}),
  withdrawRouteStart: vi.fn(async () => true),
  recordRouteTaskOutcome: vi.fn(async () => true),
  recordRouteTask: vi.fn(async () => true),
  readRouteLedger: vi.fn(async () => ({ starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined })),
}))
// The send's cost check reads prices this suite does not seed: not made (it only ever logs in its default mode).
vi.mock("../default-run-gate.js", async (orig) => ({ ...(await orig<typeof import("../default-run-gate.js")>()), assertDefaultSendCovered: async () => {} }))
vi.mock("../../providers/kie/client.js", async (orig) => ({ ...(await orig<typeof import("../../providers/kie/client.js")>()), runKieTask: db.mockRunKieTask }))
vi.mock("../../providers/kie/kling3-client.js", () => ({ kling3Generate: vi.fn() }))
vi.mock("../../providers/kie/reference-video-reencode.js", () => ({ reencodeReferenceVideos: async (urls: string[]) => urls }))
vi.mock("../storage.js", async (orig) => ({ ...(await orig<typeof import("../storage.js")>()), uploadBufferToR2: vi.fn(async () => "https://media.example/converted.jpg") }))
vi.mock("../safe-fetch.js", () => ({ safeFetch: vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)) })) }))
vi.mock("sharp", () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {}
    chain.metadata = () => Promise.resolve({ format: "jpeg", width: 1024, height: 576 })
    for (const m of ["rotate", "resize", "jpeg", "webp", "png"]) chain[m] = () => chain
    chain.toBuffer = () => Promise.resolve(Buffer.from("jpeg"))
    return chain
  }
  const mockSharp = () => makeChain()
  mockSharp.default = mockSharp
  return { default: mockSharp }
})
// The cancel's own edges: no queue, lane or conversation to touch here; its hold refund is the one release.
vi.mock("../queue.js", async (orig) => ({ ...(await orig<typeof import("../queue.js")>()), tryRemoveFromQueue: vi.fn(async () => {}) }))
vi.mock("../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => {}) }))
vi.mock("../mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => {}) }))
vi.mock("../llm-side-hold.js", async (orig) => ({ ...(await orig<typeof import("../llm-side-hold.js")>()), settleSideHoldsAfterFlip: vi.fn(async () => {}) }))
vi.mock("../../ee/billing/credits.js", async (orig) => ({
  ...(await orig<typeof import("../../ee/billing/credits.js")>()),
  CreditsService: { refundCredits: vi.fn(async (logId: string) => db.release(logId, "cancel")) },
}))

import { KieVideoProvider } from "../../providers/kie/video.js"
import { setPluginServices, _resetPluginServicesForTests } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import type { ProviderOptions, ReconcileOpts } from "../../providers/provider.interface.js"
import { ROUTED_RETRY_KEY } from "../alternate-route.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteRequestKey, videoRouteStamp } from "../video-route-decision.js"
import { cancelOwnedJob, type CancelOwnedJobResult } from "../cancel-job.js"

const ENV = "staging"
const OPTS: ProviderOptions = { resolution: "720p" }
const lanes = {
  "text-to-video": (p: KieVideoProvider, opts: ReconcileOpts) => p.textToVideo("A cat walks along a wall", "seedance-2-5", 8, "16:9", OPTS, opts),
  "image-to-video": (p: KieVideoProvider, opts: ReconcileOpts) => p.imageToVideo("https://media.example/jobs/j-1/first.jpg", "A cat walks along a wall", "seedance-2-5", 8, "16:9", OPTS, opts),
} as const
const job = () => db.tables.jobs![0]!
const hold = () => db.tables.usage_logs![0]!

function seed(lane: keyof typeof lanes) {
  db.tables.jobs!.length = 0
  db.tables.usage_logs!.length = 0
  db.tables.jobs!.push({
    id: "j-1", user_id: "u-1", status: "processing", parent_job_id: null, job_type: lane,
    provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, video_send_started_at: null,
    input_data: {
      provider: "seedance-2-5", type: lane,
      [VIDEO_ROUTE_STAMP_KEY]: videoRouteStamp("j-1", { route: "alternate", routeId: "route-1", service: lane }, {
        model: "seedance-2-5", priceId: "seedance-2-5:8s:720p", requestKey: videoRouteRequestKey({ provider: "seedance-2-5" }),
        quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform",
      }),
    },
  })
  db.tables.usage_logs!.push({ id: "log-1", job_id: "j-1", action: "seedance-2-5:8s:720p", status: "reserved" })
}

/**
 * What the worker's failure funnel does once the lane throws (workers/shared.ts: the job failed on a
 * live row, its hold released only when that write flipped it). Its release-once is pinned for every
 * exit in workers/__tests__/video-failure-exits.test.ts; here it stands in so the cancel after it is
 * seen against the job as it really ends.
 */
function failureFunnel() {
  const live = ["pending", "queued", "processing"].includes(job().status as string)
  if (!live) return
  job().status = "failed"
  db.release("log-1", "failure")
}

type Step = "before the failed read" | "between the read and the decision write" | "between the decision write and the send" | "after the send" | "after the default run fails" | "after the send, and the default run then fails"
interface Row {
  readonly step: Step
  readonly answer: CancelOwnedJobResult["kind"]
  readonly sends: number
  readonly released: number
  readonly ends: "delivered" | "cancelled" | "failed"
}
const TABLE: readonly Row[] = [
  { step: "before the failed read", answer: "in_flight", sends: 1, released: 0, ends: "delivered" },
  { step: "between the read and the decision write", answer: "in_flight", sends: 1, released: 0, ends: "delivered" },
  { step: "between the decision write and the send", answer: "cancelled", sends: 0, released: 1, ends: "cancelled" },
  { step: "after the send", answer: "in_flight", sends: 1, released: 0, ends: "delivered" },
  { step: "after the default run fails", answer: "invalid_status", sends: 1, released: 1, ends: "failed" },
  { step: "after the send, and the default run then fails", answer: "in_flight", sends: 1, released: 1, ends: "failed" },
]

let savedEnv: string | undefined
beforeEach(() => {
  vi.clearAllMocks()
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  _resetPluginServicesForTests()
  db.beforeWrite = undefined
  db.releaseCalls.length = 0
  db.released.length = 0
  db.mockRunKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://default.example/v.mp4"] }, taskId: "default-1" })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

afterEach(() => {
  _resetPluginServicesForTests()
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
})

describe.each(Object.keys(lanes) as Array<keyof typeof lanes>)("%s lane: a user's cancel at each step of the worker's retry", (lane) => {
  const run = lanes[lane]
  const optedIn: ReconcileOpts = { onTaskCreated: async () => {}, routeJob: { jobId: "j-1", jobType: lane } }

  it.each(TABLE)("$step → $answer, $sends default send(s), hold released $released time(s), the job $ends", async (row) => {
    seed(lane)
    const answers: Array<CancelOwnedJobResult["kind"]> = []
    let cancelling = false
    const cancel = async () => {
      cancelling = true
      try {
        answers.push((await cancelOwnedJob("j-1", "u-1")).kind)
      } finally {
        cancelling = false
      }
    }
    setPluginServices({
      alternateRoutes: {
        accepts: () => ({ routeId: "route-1" }),
        start: async () => ({ taskRef: "task-9" }),
        poll: async () => {
          if (row.step === "before the failed read") await cancel()
          return { state: "failed" as const, message: "upstream crashed", code: "failed" }
        },
      } as unknown as PluginAlternateRoutesService,
    })
    db.beforeWrite = async (table, patch) => {
      if (cancelling || table !== "jobs") return
      const decision = (patch.input_data as Record<string, unknown> | undefined)?.[ROUTED_RETRY_KEY] !== undefined
      if (row.step === "between the read and the decision write" && decision) await cancel()
      if (row.step === "between the decision write and the send" && "video_send_started_at" in patch) await cancel()
    }
    db.mockRunKieTask.mockImplementation(async () => {
      if (row.step === "after the send" || row.step === "after the send, and the default run then fails") await cancel()
      if (row.step === "after the default run fails" || row.step === "after the send, and the default run then fails") throw new Error("KIE.ai task failed")
      return { resultJson: { resultUrls: ["https://default.example/v.mp4"] }, taskId: "default-1" }
    })

    const outcome = await run(new KieVideoProvider(), optedIn).then((r) => ({ delivered: r.url }), (err: unknown) => ({ err }))
    if ("err" in outcome) failureFunnel()
    if (row.step === "after the default run fails") await cancel()

    expect(answers).toEqual([row.answer])
    expect(db.mockRunKieTask).toHaveBeenCalledTimes(row.sends)
    // Never a release more than the job's one hold, and no release asked for that does not land.
    expect(db.released).toHaveLength(row.released)
    expect(db.releaseCalls).toEqual(db.released)
    if (row.ends === "delivered") {
      expect(outcome).toEqual({ delivered: "https://default.example/v.mp4" })
      // Held for the completion's charge (the default supplier's run, at the held price).
      expect(hold().status).toBe("reserved")
      expect(job().status).toBe("processing")
    } else {
      expect(hold().status).toBe("refunded")
      expect(job().status).toBe(row.ends)
    }
    if (row.answer === "cancelled") {
      // Accepted: nothing sent, now or on a re-pick of the job.
      await run(new KieVideoProvider(), optedIn).catch(() => undefined)
      expect(db.mockRunKieTask).not.toHaveBeenCalled()
      expect(db.released).toHaveLength(1)
    }
  })
})
