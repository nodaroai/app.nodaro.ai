import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The worker's retry on the default supplier, through the video provider's own
 * lanes (providers/kie/video.ts): once the route ended a platform-priced routed
 * run for a reason of its own and the retry was taken (lib/alternate-route.ts),
 * the lane's default send runs exactly as for a run that fell back — its gate,
 * its send mark, then the default request, once. A cancel that lands after the
 * retry and before that send is honoured: the send mark refuses, nothing is
 * sent, and the canceller's one release is the only one.
 */

const mocks = vi.hoisted(() => {
  const job: Record<string, unknown> = {}
  const valueOf = (j: Record<string, unknown>, col: string): unknown =>
    col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], j)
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
    return (j: Record<string, unknown>) => parts.some((p) => {
      const [col, op, ...rest] = p.split(".")
      const arg = rest.join(".")
      if (op === "is" && arg === "null") return (valueOf(j, col!) ?? null) === null
      if (op === "in") return arg.replace(/^\(|\)$/g, "").split(",").includes(String(valueOf(j, col!)))
      throw new Error(`unsupported or-filter ${p}`)
    })
  }
  /** The `jobs` table holds the one job; every other table reads empty. */
  const builder = (table: string, patch?: Record<string, unknown>) => {
    const filters: Array<(j: Record<string, unknown>) => boolean> = []
    const matches = () => table === "jobs" && filters.every((f) => f(job))
    const chain: Record<string, unknown> = {
      neq: (col: string, val: unknown) => (filters.push((j) => { const v = valueOf(j, col); return v !== null && v !== undefined && v !== val }), chain),
      eq: (col: string, val: unknown) => (filters.push((j) => { const v = valueOf(j, col); return v !== null && v !== undefined && v === val }), chain),
      is: (col: string, val: unknown) => (filters.push((j) => (valueOf(j, col) ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((j) => vals.includes(valueOf(j, col))), chain),
      or: (f: string) => (filters.push(orOf(f)), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: matches() ? structuredClone(job) : null, error: null }),
      single: async () => ({ data: matches() ? structuredClone(job) : null, error: matches() ? null : { message: "not found" } }),
      select: async () => {
        if (!patch) return { data: matches() ? [structuredClone(job)] : [], error: null }
        await mocks.beforeWrite?.(patch)
        if (!matches()) return { data: [], error: null }
        Object.assign(job, structuredClone(patch))
        return { data: [{ id: job.id }], error: null }
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    }
    return chain
  }
  return {
    job,
    beforeWrite: undefined as ((patch: Record<string, unknown>) => Promise<void> | void) | undefined,
    from: vi.fn((table: string) => ({
      select: () => builder(table),
      update: (patch: Record<string, unknown>) => builder(table, patch),
      insert: async () => ({ data: null, error: null }),
    })),
    rpc: vi.fn(async () => ({ data: null, error: null })),
    mockRunKieTask: vi.fn(),
    mockRunVeoTask: vi.fn(),
    mockCreateSanitizedError: vi.fn((msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`)),
    mockKling3Generate: vi.fn(),
    mockUploadBufferToR2: vi.fn(),
    mockSafeFetch: vi.fn(),
  }
})

vi.mock("../video-route-schema.js", () => ({ videoRouteSchemaReady: async () => true, stopRuleSelect: async (select: string) => select }))
vi.mock("../supabase.js", () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }))
const settings = vi.hoisted(() => ({ retry: undefined as unknown }))
vi.mock("../app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../app-settings.js")>()),
  getAppSettings: async () => ({ video_route_policy: { models: {} }, video_route_retry: settings.retry }),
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
vi.mock("../default-run-gate.js", async (orig) => ({
  ...(await orig<typeof import("../default-run-gate.js")>()),
  assertDefaultSendCovered: async () => {},
}))
vi.mock("../../providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("../../providers/kie/client.js")>()),
  runKieTask: mocks.mockRunKieTask,
  runVeoTask: mocks.mockRunVeoTask,
  createSanitizedError: mocks.mockCreateSanitizedError,
}))
vi.mock("../../providers/kie/kling3-client.js", () => ({ kling3Generate: mocks.mockKling3Generate }))
vi.mock("../../providers/kie/reference-video-reencode.js", () => ({ reencodeReferenceVideos: async (urls: string[]) => urls }))
vi.mock("../storage.js", async (orig) => ({ ...(await orig<typeof import("../storage.js")>()), uploadBufferToR2: mocks.mockUploadBufferToR2 }))
vi.mock("../safe-fetch.js", () => ({ safeFetch: mocks.mockSafeFetch }))
vi.mock("sharp", () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {}
    chain.metadata = () => Promise.resolve({ format: "jpeg", width: 1024, height: 576 })
    chain.rotate = () => chain
    chain.resize = () => chain
    chain.jpeg = () => chain
    chain.webp = () => chain
    chain.png = () => chain
    chain.toBuffer = () => Promise.resolve(Buffer.from("jpeg"))
    return chain
  }
  const mockSharp = () => makeChain()
  mockSharp.default = mockSharp
  return { default: mockSharp }
})

import { KieVideoProvider } from "../../providers/kie/video.js"
import { setPluginServices, _resetPluginServicesForTests } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import type { ProviderOptions, ReconcileOpts } from "../../providers/provider.interface.js"
import { ROUTED_RETRY_KEY } from "../alternate-route.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteRequestKey, videoRouteStamp } from "../video-route-decision.js"
import { JobCancelledError } from "../job-cancellation.js"
import { finishesWhenStopped, withUnsentFilters } from "../stop-rule.js"
import { supabase } from "../supabase.js"

const ENV = "staging"
const OPTS: ProviderOptions = { resolution: "720p" }
const onTaskCreated = async () => {}
const lanes = {
  "text-to-video": (p: KieVideoProvider, opts: ReconcileOpts) => p.textToVideo("A cat walks along a wall", "seedance-2-5", 8, "16:9", OPTS, opts),
  "image-to-video": (p: KieVideoProvider, opts: ReconcileOpts) => p.imageToVideo("https://media.example/jobs/j-1/first.jpg", "A cat walks along a wall", "seedance-2-5", 8, "16:9", OPTS, opts),
} as const
const sent = () => mocks.mockRunKieTask.mock.calls.map((c) => ({ taskModel: c[0], body: c[1] }))
const input = () => mocks.job.input_data as Record<string, unknown>

function seed() {
  for (const k of Object.keys(mocks.job)) delete mocks.job[k]
  Object.assign(mocks.job, {
    id: "j-1", status: "processing", parent_job_id: null, job_type: "text-to-video",
    provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, video_send_started_at: null,
    input_data: {
      provider: "seedance-2-5",
      [VIDEO_ROUTE_STAMP_KEY]: videoRouteStamp("j-1", { route: "alternate", routeId: "route-1", service: "text-to-video" }, {
        model: "seedance-2-5", priceId: "seedance-2-5:8s:720p", requestKey: videoRouteRequestKey({ provider: "seedance-2-5" }),
        quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform",
      }),
    },
  })
}
function failingRoute() {
  const s = {
    accepts: vi.fn(() => ({ routeId: "route-1" })),
    start: vi.fn(async () => ({ taskRef: "task-9" })),
    poll: vi.fn(async () => ({ state: "failed" as const, message: "upstream crashed", code: "failed" })),
  }
  setPluginServices({ alternateRoutes: s as unknown as PluginAlternateRoutesService })
  return s
}

let savedEnv: string | undefined
beforeEach(() => {
  vi.clearAllMocks()
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  _resetPluginServicesForTests()
  settings.retry = { environments: [ENV] }
  mocks.beforeWrite = undefined
  seed()
  mocks.mockRunKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://default.example/v.mp4"] }, taskId: "default-1" })
  mocks.mockUploadBufferToR2.mockResolvedValue("https://media.example/converted.jpg")
  mocks.mockSafeFetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)) })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

afterEach(() => {
  _resetPluginServicesForTests()
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
})

describe.each(Object.keys(lanes) as Array<keyof typeof lanes>)("%s lane", (lane) => {
  const run = lanes[lane]
  const optedIn: ReconcileOpts = { onTaskCreated, routeJob: { jobId: "j-1", jobType: lane } }

  /** What the lane sends the default supplier for this run with no route at all. */
  async function baseline() {
    await run(new KieVideoProvider(), { onTaskCreated })
    const [only] = sent()
    mocks.mockRunKieTask.mockClear()
    seed()
    return only!
  }

  it("the route ends the run: the lane's default send goes out once, its send marked first, with exactly the default request", async () => {
    const expected = await baseline()
    const s = failingRoute()
    const result = await run(new KieVideoProvider(), optedIn)
    expect(s.start).toHaveBeenCalledTimes(1)
    expect(sent()).toHaveLength(1)
    expect(sent()[0]!.taskModel).toBe(expected.taskModel)
    expect(JSON.stringify(sent()[0]!.body)).toBe(JSON.stringify(expected.body))
    expect(result.url).toBe("https://default.example/v.mp4")
    expect(result).not.toHaveProperty("routedVia")
    expect(typeof mocks.job.video_send_started_at).toBe("string")
    expect(input()[ROUTED_RETRY_KEY]).toMatchObject({ outcome: "retried-on-default", by: "worker", reason: "failed" })
  })

  it("the switch off: the routed failure, nothing sent to the default supplier (as before)", async () => {
    settings.retry = undefined
    failingRoute()
    await expect(run(new KieVideoProvider(), optedIn)).rejects.toMatchObject({ routedFailure: true })
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(input()[ROUTED_RETRY_KEY]).toBeUndefined()
  })

  it("the retry's default send fails: the default supplier's own failure (released by the ordinary failure path), and a re-pick never starts the route again", async () => {
    const s = failingRoute()
    mocks.mockRunKieTask.mockRejectedValue(Object.assign(new Error("KIE.ai task failed"), { deterministic: true }))
    const err = await run(new KieVideoProvider(), optedIn).then(() => undefined, (e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toHaveProperty("routedFailure")
    expect(mocks.mockRunKieTask).toHaveBeenCalledTimes(1)
    expect(input()[ROUTED_RETRY_KEY]).toMatchObject({ outcome: "retried-on-default" })
    // A re-pick of the same job (a retried attempt): the default supplier's, never the route's again.
    mocks.mockRunKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://default.example/v.mp4"] }, taskId: "default-2" })
    Object.assign(mocks.job, { video_send_started_at: null })
    await run(new KieVideoProvider(), optedIn)
    expect(s.start).toHaveBeenCalledTimes(1)
    expect(mocks.mockRunKieTask).toHaveBeenCalledTimes(2)
  })

  it("the saved routing closes the default supplier for this model: the gate refuses the retry's send, nothing is sent", async () => {
    const s = failingRoute()
    setPluginServices({ alternateRoutes: { ...s, defaultRunAllowed: () => false } as unknown as PluginAlternateRoutesService })
    await expect(run(new KieVideoProvider(), optedIn)).rejects.toThrow(/can't run right now/)
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(input()[ROUTED_RETRY_KEY]).toMatchObject({ outcome: "retried-on-default" })
  })

  it("Review Focus 4: a cancel after the retry and before the default send — the send mark refuses, nothing is sent, released once", async () => {
    failingRoute()
    let releases = 0
    let cancelling = false
    mocks.beforeWrite = async (patch) => {
      // The user's cancel lands right before the lane marks its default send.
      if (!("video_send_started_at" in patch) || cancelling) return
      cancelling = true
      expect(finishesWhenStopped(mocks.job as never)).toBe(false)
      for (let i = 0; i < 2; i++) {
        const { data } = await withUnsentFilters(supabase.from("jobs").update({ status: "cancelled" }).eq("id", "j-1").in("status", ["pending", "queued", "processing"]), true).select("id")
        if (Array.isArray(data) && data.length > 0) releases++
      }
    }
    await expect(run(new KieVideoProvider(), optedIn)).rejects.toBeInstanceOf(JobCancelledError)
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(releases).toBe(1)
    expect(mocks.job).toMatchObject({ status: "cancelled", video_send_started_at: null })
  })
})
