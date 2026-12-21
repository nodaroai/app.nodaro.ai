// @test-units-by-name names no node type: it releases holds by the test-only price ids it names
/**
 * A run of a model served only by a route that ends after its hold gets its
 * credits back for real, once, and is charged nothing: per kind (video,
 * image), through the two ways such a run ends (lib/route-only-models.ts):
 *
 *  - the admission's own fail-and-refund (the platform-priced decision the
 *    route did not take): the job's reserved usage log is released through
 *    the real `refundJobHoldsConfirmed`;
 *  - a send that fails: the error the route-only provider (or a plugin's
 *    image render) actually throws is final on its first attempt
 *    (`isDeterministicJobError`, the worker's test for "no retry", in
 *    workers/video-worker.ts), and the worker's real failure funnel
 *    (`refundJobCredits`) releases the hold, once however often it is
 *    handed the failure.
 *
 * Only the database (jobs and usage logs, in memory), the settings, the
 * failure write and the ledger's own release are stubbed: the ledger's
 * release flips a reserved usage log to refunded, compare-and-set, as the
 * database function does. Against the test-only fixtures.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

const db = vi.hoisted(() => {
  const tables: Record<string, Array<Record<string, unknown>>> = { jobs: [], usage_logs: [] }
  const builder = (table: string, patch?: Record<string, unknown>) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = []
    const hits = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
    const write = () => {
      const matched = hits()
      for (const r of matched) Object.assign(r, structuredClone(patch))
      return { data: matched.map((r) => ({ id: r.id })), error: null }
    }
    const chain: Record<string, unknown> = {
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), chain),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), chain),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), chain),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), chain),
      not: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: null }),
      single: async () => (hits()[0] ? { data: structuredClone(hits()[0]), error: null } : { data: null, error: { message: "no row" } }),
      select: () => (patch ? Object.assign(Promise.resolve(write()), chain) : chain),
      then: (resolve: (v: unknown) => void) => resolve(patch ? write() : { data: hits().map((r) => structuredClone(r)), error: null }),
    }
    return chain
  }
  return {
    tables,
    from: (table: string) => ({ select: () => builder(table), update: (patch: Record<string, unknown>) => builder(table, patch) }),
  }
})
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: db.from, rpc: async () => ({ data: null, error: null }) } }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({}), invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
// The failure write (a job row flipped to failed): not what this file is about.
vi.mock("@/lib/job-failure.js", async (orig) => ({ ...(await orig<typeof import("@/lib/job-failure.js")>()), markJobFailedDetailed: vi.fn(async () => "flipped") }))
vi.mock("@/lib/video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))

/** The ledger's release and charge: a reserved usage log flips to refunded once (compare-and-set), as the database does. */
const ledger = vi.hoisted(() => ({ refunds: [] as string[], commits: [] as string[] }))
function release(id: string): void {
  const log = db.tables.usage_logs!.find((r) => r.id === id)
  if (!log || log.status !== "reserved") return
  log.status = "refunded"
  ledger.refunds.push(id)
}
vi.mock("@/ee/services/credits.js", () => ({
  CreditsService: {
    trySettleManagedCreditsOrReadLog: async (id: string) => ({ managed: false, log: db.tables.usage_logs!.find((r) => r.id === id) ?? null }),
    commitCredits: async (id: string) => { ledger.commits.push(id) },
    refundCredits: async (id: string) => release(id),
  },
}))

import { CreditsService } from "../../ee/billing/credits.js"
import { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } from "../../__tests__/helpers/route-only-fixture.js"
import { isRouteOnlyFailure } from "../route-only-models.js"
import { isDeterministicJobError } from "../deterministic-job-error.js"
import { isRouteCannotTakeRequestError } from "../video-route-refusal.js"
import { _resetPluginServicesForTests, setPluginServices } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import { _resetPlatformRouteServedForTests, admitPlatformRoute } from "../../ee/billing/video-route-platform.js"
import { _resetImageRouteServedForTests, admitPlatformImageRoute } from "../../ee/billing/image-route-admission.js"
import { routeOnlyProvider } from "../../providers/route-only/index.js"
import { pluginGenerateImage } from "../private-plugins/toolkit.js"
import { refundJobCredits } from "../../workers/shared.js"

const VIDEO = ROUTE_ONLY_FIXTURE_VIDEO
const IMAGE = ROUTE_ONLY_FIXTURE_IMAGE
const VIDEO_JOB = "55555555-5555-4555-8555-555555555555"
const IMAGE_JOB = "66666666-6666-4666-8666-666666666666"

/** A route service that serves the fixtures but takes no run of them. */
function decliningRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => null,
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "done" }),
      prices: () => [],
      quote: () => ({ billedSeconds: 5, usd: 0.5 }),
      platformRoute: () => null,
      platformRouteWanted: () => true,
      startImage: async () => ({ taskRef: "i" }),
      pollImage: async () => ({ state: "done" }),
      platformRouteImage: () => null,
      platformRouteImageWanted: () => true,
      servesRouteOnly: (id: string) => id === VIDEO || id === IMAGE,
    } as unknown as PluginAlternateRoutesService,
  })
}

/** A job of `model` holding `credits` in a reserved usage log `logId`. */
function heldJob(jobId: string, jobType: string, model: string, logId: string, credits: number): void {
  db.tables.jobs!.push({ id: jobId, job_type: jobType, status: "pending", parent_job_id: null, user_id: "u-1", usage_log_id: logId, input_data: { provider: model, prompt: "a cat" } })
  db.tables.usage_logs!.push({ id: logId, job_id: jobId, status: "reserved", credits_used: credits, action: model })
}

const statusOf = (logId: string) => db.tables.usage_logs!.find((r) => r.id === logId)?.status

beforeEach(() => {
  db.tables.jobs = []
  db.tables.usage_logs = []
  ledger.refunds = []
  ledger.commits = []
  _resetPluginServicesForTests()
  _resetPlatformRouteServedForTests()
  _resetImageRouteServedForTests()
  vi.spyOn(CreditsService, "refundCredits").mockImplementation(async (id: string) => release(id))
  vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id: string) => { ledger.commits.push(id) })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

describe("the admission's own fail-and-refund releases the hold for real", () => {
  it("video: the route takes no run of it, so the job fails and its reserved log is released, once", async () => {
    heldJob(VIDEO_JOB, "text-to-video", VIDEO, "log-v", 110)
    decliningRoute()
    const out = await admitPlatformRoute({ jobId: VIDEO_JOB, priceId: ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID, heldCredits: 110 })
    expect(isRouteCannotTakeRequestError(out)).toBe(true)
    expect(ledger.refunds).toEqual(["log-v"])
    expect(statusOf("log-v")).toBe("refunded")
    expect(ledger.commits).toEqual([])
  })

  it("image: the same", async () => {
    heldJob(IMAGE_JOB, "generate-image", IMAGE, "log-i", 8)
    decliningRoute()
    const out = await admitPlatformImageRoute({ jobId: IMAGE_JOB, priceId: IMAGE, heldCredits: 8 })
    expect(isRouteCannotTakeRequestError(out)).toBe(true)
    expect(ledger.refunds).toEqual(["log-i"])
    expect(statusOf("log-i")).toBe("refunded")
    expect(ledger.commits).toEqual([])
  })
})

describe("a send that fails is final at once, and the worker's failure funnel releases the hold for real", () => {
  async function thrown(p: Promise<unknown>): Promise<unknown> {
    return p.then(() => null, (e: unknown) => e)
  }

  it("video: the provider's own failure (a setting no rule knows), never retried, released once however often handed down", async () => {
    heldJob(VIDEO_JOB, "text-to-video", VIDEO, "log-v", 110)
    const err = await thrown(routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", { brandNewLever: 1 } as never, { routeJob: { jobId: VIDEO_JOB, jobType: "text-to-video" } }))
    expect(isRouteOnlyFailure(err)).toBe(true)
    expect(isDeterministicJobError(err)).toBe(true)
    await refundJobCredits("log-v", VIDEO_JOB, err)
    await refundJobCredits("log-v", VIDEO_JOB, err)
    expect(ledger.refunds).toEqual(["log-v"])
    expect(statusOf("log-v")).toBe("refunded")
    expect(ledger.commits).toEqual([])
  })

  it("image: a plugin's render of it fails before any request, final, and is released once", async () => {
    heldJob(IMAGE_JOB, "generate-image", IMAGE, "log-i", 8)
    const err = await thrown(pluginGenerateImage("a cat", IMAGE))
    expect(isRouteOnlyFailure(err)).toBe(true)
    expect(isDeterministicJobError(err)).toBe(true)
    await refundJobCredits("log-i", IMAGE_JOB, err)
    await refundJobCredits("log-i", IMAGE_JOB, err)
    expect(ledger.refunds).toEqual(["log-i"])
    expect(statusOf("log-i")).toBe("refunded")
    expect(ledger.commits).toEqual([])
  })
})
