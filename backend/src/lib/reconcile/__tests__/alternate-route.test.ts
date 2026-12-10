import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The recovery of a job an alternate route holds (lib/reconcile/alternate-route.ts):
 * it reads the task through the plugin and never starts one on the route; a
 * failed task is sent to the default upstream as it was prepared; a process
 * that cannot read the task leaves the row alone — attempts not bumped — until
 * the age bound fails and refunds it.
 */

const mocks = vi.hoisted(() => {
  const state: { job: Record<string, unknown> } = { job: {} }
  const builder = (patch?: Record<string, unknown>) => {
    const filters: Array<(j: Record<string, unknown>) => boolean> = []
    const matches = () => filters.every((f) => f(state.job))
    const chain = {
      // A JSON path (`a->b->>c`) is read through the row's nested objects; SQL: NULL <> x is not true.
      neq: (col: string, val: unknown) => (filters.push((j) => {
        const v = col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], j)
        return v !== null && v !== undefined && v !== val
      }), chain),
      eq: (col: string, val: unknown) => (filters.push((j) => j[col] !== null && j[col] !== undefined && j[col] === val), chain),
      is: (col: string, val: unknown) => (filters.push((j) => (j[col] ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((j) => vals.includes(j[col])), chain),
      maybeSingle: async () => ({ data: matches() ? structuredClone(state.job) : null, error: null }),
      select: async () => {
        if (!matches()) return { data: [], error: null }
        Object.assign(state.job, structuredClone(patch))
        return { data: [{ id: state.job.id }], error: null }
      },
    }
    return chain
  }
  return {
    state,
    from: vi.fn(() => ({ select: () => builder(), update: (patch: Record<string, unknown>) => builder(patch) })),
    createKieTask: vi.fn(),
    markJobFailed: vi.fn(async () => true),
    refund: vi.fn(async () => 0),
    bump: vi.fn(async () => {}),
    finalizeRecoveredMedia: vi.fn(async () => {}),
    reconcileKieJob: vi.fn(async () => {}),
  }
})

vi.mock("../../supabase.js", () => ({ supabase: { from: mocks.from } }))
// The default provider's own request mode, as the resend reads it (decided 2026-12-10).
const kieMode = vi.hoisted(() => ({ value: "enforce" as "off" | "record" | "enforce" }))
vi.mock("../../content-check-send.js", async (orig) => ({ ...(await orig<typeof import("../../content-check-send.js")>()), kieRequestMode: async () => kieMode.value }))
vi.mock("../../job-failure.js", () => ({ FAILABLE_STATUSES: ["pending", "processing"], markJobFailed: mocks.markJobFailed }))
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: mocks.refund }))
vi.mock("../bump-attempts.js", () => ({ bumpAttemptsOrExhaust: mocks.bump }))
vi.mock("../kie.js", () => ({ finalizeRecoveredMedia: mocks.finalizeRecoveredMedia, reconcileKieJob: mocks.reconcileKieJob }))
vi.mock("../../job-cost-columns.js", () => ({ jobCostColumns: async (cost: number | null) => ({ provider_cost: cost }) }))
const queue = vi.hoisted(() => ({ live: [] as Array<{ data: { jobId: string } }>, tasks: [] as unknown[][] }))
vi.mock("../../queue.js", () => ({ videoQueue: { getJob: async () => null, getJobs: async () => queue.live } }))
vi.mock("../../concurrency-lanes/columns.js", () => ({ readBullEntry: async () => null }))
vi.mock("../../video-route-ledger.js", async (orig) => ({ ...(await orig<typeof import("../../video-route-ledger.js")>()), recordRouteTask: async (...a: unknown[]) => { queue.tasks.push(a); return true } }))
const credits = vi.hoisted(() => ({ on: false }))
vi.mock("../../config.js", async (orig) => ({ ...(await orig<typeof import("../../config.js")>()), hasCredits: () => credits.on }))
vi.mock("../../../providers/kie/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/kie/client.js")>()),
  createKieTask: mocks.createKieTask,
}))

import { setPluginServices, _resetPluginServicesForTests } from "../../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../../private-plugins/types.js"
import {
  ALTERNATE_ROUTE_CLAIM_GRACE_MS,
  ALTERNATE_ROUTE_RESEND_LIVE_MS,
  ALTERNATE_ROUTE_UNREAD_LIMIT_MS,
  NEUTRAL_FAILURE_DETAIL,
  ROUTED_WAITING_TAG,
  reconcileAlternateRouteJob,
} from "../alternate-route.js"
import { ROUTED_WAIT_MS } from "../../routed-wait.js"
import { ALTERNATE_ROUTE_CLAIM_REF, ALTERNATE_ROUTE_KEY } from "../../alternate-route-request.js"
import { CONTENT_POLICY_MESSAGES, createUpstreamFailureError } from "../../../providers/kie/client.js"
import { ROUTED_FAILURE_MESSAGE } from "../../alternate-route.js"
import { STALE_THRESHOLD_MS } from "../types.js"

const BODY = { prompt: "Change the jacket in @video_1", resolution: "720p", reference_video_urls: ["https://media.example/clip.mp4"] }
const FALLBACK = { taskModel: "vendor/model-a", modelKey: "model-a", body: BODY }
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const job = () => mocks.state.job
const record = () => (job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] as Record<string, unknown>
const rowArg = () => ({
  id: "j-1",
  provider_task_id: job().provider_task_id as string,
  reconcile_attempts: 2,
  job_type: "text-to-video",
  input_data: job().input_data as Record<string, unknown>,
})

function service(poll: PluginAlternateRoutesService["poll"]): { start: ReturnType<typeof vi.fn>; poll: ReturnType<typeof vi.fn> } {
  const s = { accepts: vi.fn(() => ({ routeId: "route-1" })), start: vi.fn(), poll: vi.fn(poll) }
  setPluginServices({ alternateRoutes: s as unknown as PluginAlternateRoutesService })
  return s
}

let errorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  _resetPluginServicesForTests()
  mocks.state.job = {
    id: "j-1",
    status: "processing",
    provider_kind: "alternate-route",
    provider_task_id: "alt:task-9",
    provider_call_started_at: ago(40 * 60_000),
    reconcile_attempts: 2,
    reconcile_last_error: null,
    input_data: { provider: "model-a", [ALTERNATE_ROUTE_KEY]: { state: "running", at: Date.now() - 40 * 60_000, routeId: "route-1", taskRef: "task-9", fallback: FALLBACK } },
  }
  mocks.createKieTask.mockResolvedValue({ taskId: "default-1" })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
})

/**
 * What an owner may read of a failed job (`error_message`, and `error_detail`
 * where the deployment shows provider words): never the route, its ids or its
 * own words. Checked after EVERY case below, so a new failure path is covered
 * by the case that reaches it.
 */
const ROUTE_TELL = /alternat|\broute\b|routed|supplier|task-9|route-1|copyright_violation|upstream crashed|quota exceeded/i

afterEach(() => {
  for (const call of mocks.markJobFailed.mock.calls as unknown as Array<[string, Record<string, unknown>]>) {
    const { error_message, error_detail } = call[1]
    expect(String(error_message ?? ""), "error_message").not.toMatch(ROUTE_TELL)
    expect(String(error_detail ?? ""), "error_detail").not.toMatch(ROUTE_TELL)
  }
  _resetPluginServicesForTests()
})

describe("a Kling 4.0 resend at 4K or in HDR keeps the long kind", () => {
  it.each([
    [{ prompt: "p", resolution: "4k" }, "kie-long-video"],
    [{ prompt: "p", resolution: "1080p", dynamic_range: "hdr" }, "kie-long-video"],
    [{ prompt: "p", resolution: "1080p" }, "kie-standard"],
  ] as const)("%o → %s", async (body, kind) => {
    const fallback = { taskModel: "kling-4.0/reference-to-video", modelKey: "kling-4", body }
    job().input_data = { provider: "kling-4", [ALTERNATE_ROUTE_KEY]: { state: "running", at: Date.now() - 40 * 60_000, routeId: "route-1", taskRef: "task-9", fallback } }
    service(async () => ({ state: "failed", message: "refused" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(job()).toMatchObject({ provider_kind: kind, provider_task_id: "default-1" })
  })
})

describe("a resend the saved routing keeps off the default provider is never sent", () => {
  afterEach(() => {
    credits.on = false
  })

  const KLING = { taskModel: "kling-4.0/reference-to-video", modelKey: "kling-4", body: { prompt: "p", resolution: "720p" } }
  const routed = (allowed: () => unknown) => {
    credits.on = true
    job().input_data = { provider: "kling-4", [ALTERNATE_ROUTE_KEY]: { state: "running", at: Date.now() - 40 * 60_000, routeId: "route-1", taskRef: "task-9", fallback: KLING } }
    const s = { accepts: vi.fn(() => ({ routeId: "route-1" })), start: vi.fn(), poll: vi.fn(async () => ({ state: "failed", message: "refused" })), defaultRunAllowed: vi.fn(allowed) }
    setPluginServices({ alternateRoutes: s as unknown as PluginAlternateRoutesService })
    return s
  }

  const answers: Array<[string, () => boolean | null]> = [["false", () => false], ["not known", () => null]]
  it.each(answers)("%s: asked only after the claim; failed and refunded only while the row holds that claim; nothing sent", async (_label, allowed) => {
    const s = routed(allowed)
    let heldWhenAsked: unknown
    s.defaultRunAllowed.mockImplementation(() => {
      heldWhenAsked = job().provider_task_id
      return allowed()
    })
    await reconcileAlternateRouteJob(rowArg())
    expect(s.defaultRunAllowed).toHaveBeenCalledWith(expect.objectContaining({ model: "kling-4" }))
    expect(String(heldWhenAsked)).toMatch(/^alt:resending:/)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ reconcile_last_error: "alternate_route_default_closed", whileTaskIdIs: heldWhenAsked }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("a process that reaches the row while another holds the resend's claim asks nothing and fails nothing (the holder may have sent it)", async () => {
    const s = routed(() => null)
    job().provider_task_id = "alt:resending:held-by-another"
    job().input_data = { ...(job().input_data as Record<string, unknown>), [ALTERNATE_ROUTE_KEY]: { ...record(), state: "resubmitting", at: Date.now() } }
    await reconcileAlternateRouteJob({ ...rowArg(), provider_task_id: "alt:resending:held-by-another" })
    expect(s.defaultRunAllowed).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })

  it("another environment's run is left to that environment's recovery: nothing asked, sent or failed", async () => {
    const s = routed(() => true)
    job().input_data = { ...(job().input_data as Record<string, unknown>), [ALTERNATE_ROUTE_KEY]: { ...record(), env: "some-other-environment" } }
    await reconcileAlternateRouteJob(rowArg())
    expect(s.defaultRunAllowed).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("allowed: the default request is sent, as before", async () => {
    routed(() => true)
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })
})

describe("a process that cannot read the task leaves the row alone", () => {
  it("no service registered: untouched, attempts not bumped", async () => {
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(job()).toEqual(before)
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })

  it("the service says it cannot read that task: untouched, attempts not bumped", async () => {
    service(async () => ({ state: "unreadable" }))
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(job()).toEqual(before)
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("past the age bound: failed through the failure funnel and refunded", async () => {
    job().provider_call_started_at = ago(ALTERNATE_ROUTE_UNREAD_LIMIT_MS + 60_000)
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ reconcile_last_error: "alternate_route_unread", error_detail: NEUTRAL_FAILURE_DETAIL.unread }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
    expect(mocks.bump).not.toHaveBeenCalled()
  })

  it("a row that moved on is not touched", async () => {
    service(async () => ({ state: "failed", message: "x" }))
    job().provider_task_id = "default-3"
    job().provider_kind = "kie-standard"
    await reconcileAlternateRouteJob({ ...rowArg(), provider_task_id: "alt:task-9" })
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
  })
})

describe("a task this process can read", () => {
  it("done: delivered through the shared recovery tail with the route's figure, never a default-upstream task id", async () => {
    const s = service(async () => ({ state: "done", resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.42, providerMs: 900 }))
    await reconcileAlternateRouteJob(rowArg(), { claimant: "worker" })
    expect(s.start).not.toHaveBeenCalled()
    expect(mocks.finalizeRecoveredMedia).toHaveBeenCalledTimes(1)
    const [row, jobType, delivered, opts] = mocks.finalizeRecoveredMedia.mock.calls[0] as unknown as [Record<string, unknown>, string, Record<string, unknown>, Record<string, unknown>]
    expect(row.id).toBe("j-1")
    expect(jobType).toBe("text-to-video")
    // A plugin that names no supplier records the neutral fallback (`routedProviderUsed`).
    expect(delivered).toEqual({ url: "https://out.example/v.mp4", cost: 0.42, providerUsed: "alternate", providerMs: 900 })
    expect(delivered).not.toHaveProperty("kieTaskId")
    expect(opts).toEqual({ claimant: "worker" })
  })

  it("done on a route whose plugin names its supplier: the job records that supplier, as the worker would", async () => {
    const s = service(async () => ({ state: "done", resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.42 }))
    setPluginServices({ alternateRoutes: { ...s, providerName: "acme-video" } as unknown as PluginAlternateRoutesService })
    await reconcileAlternateRouteJob(rowArg(), { claimant: "worker" })
    const delivered = (mocks.finalizeRecoveredMedia.mock.calls[0] as unknown as [unknown, unknown, Record<string, unknown>])[2]
    expect(delivered.providerUsed).toBe("acme-video")
  })

  it("done on a route whose plugin names a supplier per route id: the job records the one its route id ran on", async () => {
    const s = service(async () => ({ state: "done", resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.42 }))
    const providerNameOf = vi.fn((routeId: string) => (routeId === "route-1" ? "beta-video" : undefined))
    setPluginServices({ alternateRoutes: { ...s, providerName: "acme-video", providerNameOf } as unknown as PluginAlternateRoutesService })
    await reconcileAlternateRouteJob(rowArg(), { claimant: "worker" })
    const delivered = (mocks.finalizeRecoveredMedia.mock.calls[0] as unknown as [unknown, unknown, Record<string, unknown>])[2]
    expect(providerNameOf).toHaveBeenCalledWith("route-1")
    expect(delivered.providerUsed).toBe("beta-video")
  })

  // The content check (decided 2026-12-10): the resend of a saved default request is checked once.
  describe("the resend and the content check", () => {
    const withFallback = (fallback: Record<string, unknown>) => {
      const data = job().input_data as Record<string, unknown>
      mocks.state.job = { ...job(), input_data: { ...data, [ALTERNATE_ROUTE_KEY]: { ...(data[ALTERNATE_ROUTE_KEY] as Record<string, unknown>), fallback } } }
    }

    it("a request the route's check passed in enforce before its claim (or one carrying its answer): its texts are never asked again, its pictures and videos are declared", async () => {
      for (const mark of [{ checkedIn: "enforce" }, { answered: true, askedTexts: { prompt: "the owner's text" } }]) {
        vi.clearAllMocks()
        mocks.createKieTask.mockResolvedValue({ taskId: "default-1" })
        mocks.state.job = { ...mocks.state.job, provider_kind: "alternate-route", provider_task_id: "alt:task-9" }
        withFallback({ ...FALLBACK, ...mark })
        service(async () => ({ state: "failed", message: "refused" }))
        await reconcileAlternateRouteJob(rowArg())
        const declared = mocks.createKieTask.mock.calls[0]![2] as { check: Record<string, unknown> }
        // Of its texts, only the names it never replaces are read: never the prompt the route's check answered.
        expect(declared.check.texts, JSON.stringify(mark)).toEqual(declared.check.fixedTexts)
        expect(declared.check.texts, JSON.stringify(mark)).not.toContain("prompt")
        expect(declared.check.images, JSON.stringify(mark)).toEqual(expect.arrayContaining(["first_frame_url", "image_urls"]))
        expect(declared.check.videos, JSON.stringify(mark)).toEqual(expect.arrayContaining(["reference_video_urls"]))
      }
    })

    it("one the route's check passed only in record is checked whole as the default provider's: record covers no send in enforce", async () => {
      kieMode.value = "enforce"
      mocks.createKieTask.mockResolvedValue({ taskId: "default-1" })
      mocks.state.job = { ...mocks.state.job, provider_kind: "alternate-route", provider_task_id: "alt:task-9" }
      withFallback({ ...FALLBACK, checkedIn: "record" })
      service(async () => ({ state: "failed", message: "refused" }))
      await reconcileAlternateRouteJob(rowArg())
      expect(mocks.createKieTask.mock.calls[0]![2]).toMatchObject({ check: { texts: expect.arrayContaining(["prompt"]) } })
    })

    it("a record check covers a provider in record: its texts are not asked twice", async () => {
      kieMode.value = "record"
      mocks.createKieTask.mockResolvedValue({ taskId: "default-1" })
      mocks.state.job = { ...mocks.state.job, provider_kind: "alternate-route", provider_task_id: "alt:task-9" }
      withFallback({ ...FALLBACK, checkedIn: "record" })
      service(async () => ({ state: "failed", message: "refused" }))
      await reconcileAlternateRouteJob(rowArg())
      const declared = mocks.createKieTask.mock.calls[0]![2] as { check: { texts?: string[] } }
      expect(declared.check.texts ?? []).not.toContain("prompt")
      kieMode.value = "enforce"
    })

    it("one with no such mark is checked as the default provider's own, for its job (a recovery has no running job)", async () => {
      service(async () => ({ state: "failed", message: "refused" }))
      await reconcileAlternateRouteJob(rowArg())
      expect(mocks.createKieTask.mock.calls[0]![2]).toMatchObject({ check: { texts: expect.arrayContaining(["prompt"]), videos: expect.arrayContaining(["reference_video_urls"]) } })
      expect(mocks.createKieTask.mock.calls[0]![4]).toEqual({ jobId: "j-1" })
    })

    it("a resend the check refuses fails the job finally, refunded, with the block's own sentence and hint", async () => {
      const { ContentCheckBlockedError } = await import("../../content-check-send.js")
      mocks.createKieTask.mockRejectedValue(new ContentCheckBlockedError("This request isn't allowed under our content rules."))
      service(async () => ({ state: "failed", message: "refused" }))
      await reconcileAlternateRouteJob(rowArg())
      expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({
        error_message: "This request isn't allowed under our content rules.",
        reconcile_last_error: "default_request_blocked",
        error_hint: expect.objectContaining({ kind: "policy-block", policyId: "content-check", hookPoint: "request" }),
        whileTaskIdIs: expect.stringMatching(/./),
      }))
      expect(mocks.refund).toHaveBeenCalledWith("j-1")
    })
  })

  it("running (the cron's one read): attempts bumped, nothing sent", async () => {
    service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.bump).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })

  it.each(["failed", "expired"] as const)("%s: the saved default request is sent once, and the row moves to the default upstream's kind", async (state) => {
    service(async () => ({ state, message: "refused" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask.mock.calls[0]![0]).toBe("vendor/model-a")
    expect(mocks.createKieTask.mock.calls[0]![1]).toEqual(BODY)
    // The default request saved with the route's claim: its declaration to the content check, then its meta.
    expect(mocks.createKieTask.mock.calls[0]![2]).toHaveProperty("check")
    expect(mocks.createKieTask.mock.calls[0]![3]).toMatchObject({ modelKey: "model-a" })
    expect(job()).toMatchObject({ provider_kind: "kie-standard", provider_task_id: "default-1", reconcile_attempts: 0 })
    expect(record()).toMatchObject({ state: "fell-back", reason: state, taskRef: "task-9" })
    expect(mocks.markJobFailed).not.toHaveBeenCalled()

    // A second reconciler reaching the same (now moved) row sends nothing.
    await reconcileAlternateRouteJob({ ...rowArg(), provider_task_id: "alt:task-9" })
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
  })

  it("a resend another reconciler is making: left alone; one that died: failed and refunded, never sent twice", async () => {
    service(async () => ({ state: "failed", message: "refused" }))
    job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000003"
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { ...record(), state: "resubmitting", at: Date.now(), message: "refused" }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()

    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { ...record(), at: Date.now() - ALTERNATE_ROUTE_RESEND_LIVE_MS - 1_000 }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
    expect(errorSpy).toHaveBeenCalled()
  })

  it("a resend that died keeps the route's saved words off the job: the neutral detail", async () => {
    service(async () => ({ state: "failed", message: "x" }))
    job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000004"
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { ...record(), state: "resubmitting", at: Date.now() - ALTERNATE_ROUTE_RESEND_LIVE_MS - 1_000, message: "quota exceeded for account 7731 on route-1" }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ error_detail: NEUTRAL_FAILURE_DETAIL.failed, reconcile_last_error: "upstream_failed" }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("the resend's claim replaces the held task id with a fresh token, so a write keyed on the old value misses — and no value another writer can restore unlocks it", async () => {
    service(async () => ({ state: "failed", message: "refused" }))
    let duringSend: Record<string, unknown> | undefined
    mocks.createKieTask.mockImplementationOnce(async () => {
      duringSend = structuredClone(job())
      // Another reconciler rewriting reconcile_last_error (as the attempt
      // ladder does, with no compare) changes nothing the resend keys on.
      job().reconcile_last_error = null
      return { taskId: "default-1" }
    })
    await reconcileAlternateRouteJob(rowArg())
    expect(duringSend?.provider_task_id).toMatch(/^alt:resending:[0-9a-f-]{36}$/)
    expect(job()).toMatchObject({ provider_task_id: "default-1", provider_kind: "kie-standard" })

    // A second resend of the same row (the cron after an inline re-pick) finds nothing to do.
    await reconcileAlternateRouteJob({ ...rowArg(), provider_task_id: "alt:task-9" })
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
  })

  it("a failed resend send keeps the default upstream's refusal classification on the hint", async () => {
    service(async () => ({ state: "failed", message: "refused" }))
    ;(job().input_data as Record<string, unknown>).referenceVideoUrls = ["https://media.example/clip.mp4"]
    mocks.createKieTask.mockRejectedValueOnce(createUpstreamFailureError("The input video was rejected", "Video generation", { inputVideoRefused: true }))
    await reconcileAlternateRouteJob(rowArg())
    const fields = (mocks.markJobFailed.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    expect(fields.error_hint).toBeTruthy()
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("inline (a re-pick): the new default task is read to its end right after the resend", async () => {
    service(async () => ({ state: "failed", message: "refused" }))
    await reconcileAlternateRouteJob(rowArg(), { claimant: "worker", pollToEnd: true })
    expect(mocks.reconcileKieJob).toHaveBeenCalledWith(
      expect.objectContaining({ id: "j-1", provider_kind: "kie-standard", provider_task_id: "default-1" }),
      expect.objectContaining({ claimant: "worker", pollAttempts: expect.any(Number) }),
    )
  })

  it("the cron: the new default row is stamped past its kind's threshold, so the next tick reads it", async () => {
    service(async () => ({ state: "failed", message: "refused" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.reconcileKieJob).not.toHaveBeenCalled()
    const stampedAgo = Date.now() - Date.parse(job().provider_call_started_at as string)
    expect(stampedAgo).toBeGreaterThan(STALE_THRESHOLD_MS["kie-standard"])
  })

  it("done without a result file (charged): never resent, no bump, one alert per job; the age bound fails and refunds it", async () => {
    service(async () => ({ state: "done", resultUrl: "" }))
    await reconcileAlternateRouteJob(rowArg())
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
    expect(typeof record().doneWithoutResultAt).toBe("number")
    expect(errorSpy.mock.calls.filter((c: unknown[]) => String(c[0]).includes("without a result file"))).toHaveLength(1)

    job().provider_call_started_at = ago(ALTERNATE_ROUTE_UNREAD_LIMIT_MS + 60_000)
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })

  it("failed with no saved default request: classified on the route's words, failed with the neutral detail and refunded", async () => {
    service(async () => ({ state: "failed", message: "upstream crashed on route-1 (quota exceeded)" }))
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "running", at: 1, routeId: "route-1", taskRef: "task-9" }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ error_detail: NEUTRAL_FAILURE_DETAIL.failed, reconcile_last_error: "upstream_failed" }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("failed with no saved default request, refused for its content: the content sentence, class and hint, never the route's words", async () => {
    service(async () => ({ state: "failed", message: "copyright_violation: the output may infringe copyright restrictions" }))
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "running", at: 1, routeId: "route-1", taskRef: "task-9" }
    await reconcileAlternateRouteJob(rowArg())
    const failed = (mocks.markJobFailed.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    expect(failed.error_detail).toBe("The video model refused this for its content (copyright).")
    expect(failed.error_hint).toMatchObject({ kind: "safety-block", class: "copyright" })
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it.each([
    ["failed", NEUTRAL_FAILURE_DETAIL.failed],
    ["expired", NEUTRAL_FAILURE_DETAIL.expired],
  ] as const)("a ROUTED run that %s: never resent, failed with the fixed routed sentence and the neutral detail, and refunded", async (state, detail) => {
    service(async () => ({ state, message: "upstream crashed", code: "failed" }))
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "running", at: 1, routeId: "route-1", taskRef: "task-9", routed: true }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ error_message: ROUTED_FAILURE_MESSAGE, error_detail: detail, reconcile_last_error: "alternate_route_failed" }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("a ROUTED run the route refused for its content: the content-refusal sentence and hint, never the route's words", async () => {
    service(async () => ({ state: "failed", message: "copyright_violation: The request failed because the output audio may be related to copyright restrictions.", code: "content_refused" }))
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "running", at: 1, routeId: "route-1", taskRef: "task-9", routed: true }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    const failed = (mocks.markJobFailed.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    expect(failed).toEqual({
      error_message: CONTENT_POLICY_MESSAGES.copyright,
      error_detail: "The video model refused this for its content (copyright).",
      reconcile_last_error: "alternate_route_content_refused",
      error_hint: { kind: "safety-block", class: "copyright", retried: false, subject: "audio" },
    })
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("the default request cannot be sent: failed and refunded", async () => {
    service(async () => ({ state: "failed", message: "refused" }))
    mocks.createKieTask.mockRejectedValueOnce(new Error("upstream down"))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })
})

describe("claimed with no reference saved", () => {
  beforeEach(() => {
    job().provider_task_id = ALTERNATE_ROUTE_CLAIM_REF
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "claimed", at: 1, routeId: "route-1", fallback: FALLBACK }
  })

  it("no service in this process, past the grace: untouched (never resent, never bumped)", async () => {
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(job()).toEqual(before)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("inside the grace (a start may be in flight): left alone", async () => {
    service(async () => ({ state: "running" }))
    job().provider_call_started_at = ago(ALTERNATE_ROUTE_CLAIM_GRACE_MS - 60_000)
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.bump).not.toHaveBeenCalled()
  })

  it("past the grace: an alert, and the default request sent once", async () => {
    const s = service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(s.poll).not.toHaveBeenCalled()
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n")).toMatch(/\[ALERT\] job j-1/)
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(job()).toMatchObject({ provider_kind: "kie-standard", provider_task_id: "default-1" })
  })

  it("past the grace, a ROUTED run: failed with the neutral detail and refunded, never sent", async () => {
    service(async () => ({ state: "running" }))
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "claimed", at: 1, routeId: "route-1", routed: true }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ error_detail: NEUTRAL_FAILURE_DETAIL.unconfirmed, reconcile_last_error: "alternate_route_failed" }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("past the grace, with no saved default request: failed with the neutral detail and refunded", async () => {
    service(async () => ({ state: "running" }))
    ;(job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] = { state: "claimed", at: 1, routeId: "route-1" }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ error_detail: NEUTRAL_FAILURE_DETAIL.failed, reconcile_last_error: "upstream_failed" }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })
})

describe("a ROUTED run of a post-processing lane that finished on the route", () => {
  const routedRow = () => ({ ...rowArg(), job_type: "lip-sync" })
  beforeEach(() => {
    queue.live = []
    queue.tasks = []
    ;(job().input_data as Record<string, Record<string, unknown>>)[ALTERNATE_ROUTE_KEY]!.routed = true
    ;(job().input_data as Record<string, Record<string, unknown>>)[ALTERNATE_ROUTE_KEY]!.send = 1
  })

  it("is left to the queue entry that still holds it (its handler finishes the clip): never failed from here", async () => {
    service(async () => ({ state: "done", resultUrl: "https://out.example/raw.mp4", providerCostUsd: 0.3, estimatedCostUsd: 0.28 }))
    queue.live = [{ data: { jobId: "j-1" } }]
    await reconcileAlternateRouteJob(routedRow())
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(queue.tasks).toEqual([["j-1", 1, "task-9", 0.3, "", 0.28, "receipt", {}]])
  })

  it("with no entry left: failed and refunded in full, its billed task on the ledger as a known loss", async () => {
    service(async () => ({ state: "done", resultUrl: "https://out.example/raw.mp4", providerCostUsd: 0.3, estimatedCostUsd: 0.28 }))
    await reconcileAlternateRouteJob(routedRow())
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({ error_detail: NEUTRAL_FAILURE_DETAIL.unfinished, reconcile_last_error: "alternate_route_unfinished" }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
    expect(queue.tasks).toEqual([["j-1", 1, "task-9", 0.3, "", 0.28, "receipt", {}]])
  })
})

describe("a ROUTED plain-generation run whose task still runs waits on its route (lib/routed-wait.ts)", () => {
  const routed = (jobType = "image-to-video", startedAgoMs = 3 * 3_600_000) => {
    job().job_type = jobType
    job().provider_call_started_at = ago(startedAgoMs)
    ;(job().input_data as Record<string, Record<string, unknown>>)[ALTERNATE_ROUTE_KEY]!.routed = true
    return { ...rowArg(), job_type: jobType }
  }

  it("inside the window: still processing, hold kept, no attempt counted, the wait noted once", async () => {
    const row = routed()
    service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(row)
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(job()).toMatchObject({ status: "processing", reconcile_last_error: ROUTED_WAITING_TAG, reconcile_attempts: 2 })
  })

  it("well past the usual recovery (20 h): still waiting", async () => {
    const row = routed("text-to-video", 20 * 3_600_000)
    service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(row)
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("a status read that fails inside the window counts no attempt either", async () => {
    const row = routed()
    service(async () => { throw new Error("socket hang up") })
    await reconcileAlternateRouteJob(row)
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("past the window: failed with the neutral sentence and refunded", async () => {
    const row = routed("image-to-video", ROUTED_WAIT_MS + 60_000)
    service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(row)
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledWith("j-1", expect.objectContaining({
      error_message: ROUTED_FAILURE_MESSAGE,
      error_detail: NEUTRAL_FAILURE_DETAIL.timedOut,
      reconcile_last_error: "alternate_route_timed_out",
    }))
    expect(mocks.refund).toHaveBeenCalledWith("j-1")
  })

  it("a task that finishes late inside the window is delivered through the shared recovery (settled like every routed run)", async () => {
    const row = routed("image-to-video", 20 * 3_600_000)
    service(async () => ({ state: "done", resultUrl: "https://out.example/late.mp4", providerCostUsd: 0.4 }))
    await reconcileAlternateRouteJob(row)
    expect(mocks.finalizeRecoveredMedia).toHaveBeenCalledTimes(1)
    expect((mocks.finalizeRecoveredMedia.mock.calls[0] as unknown as [unknown, unknown, Record<string, unknown>])[2]).toMatchObject({ url: "https://out.example/late.mp4" })
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("a routed post-processing lane keeps counting attempts (it cannot be delivered once its worker is gone)", async () => {
    const row = routed("lip-sync")
    service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(row)
    expect(mocks.bump).toHaveBeenCalledTimes(1)
  })
})

describe("routedProviderUsed", () => {
  it("records the plugin's supplier name when it is a plain slug, else the neutral fallback", async () => {
    const { routedProviderUsed } = await import("../../alternate-route-request.js")
    expect(routedProviderUsed({ providerName: "acme-video" })).toBe("acme-video")
    expect(routedProviderUsed({ providerName: "kie.v2" })).toBe("kie.v2")
    expect(routedProviderUsed(undefined)).toBe("alternate")
    expect(routedProviderUsed({})).toBe("alternate")
    for (const bad of ["", "Acme", "acme video", "https://acme.example", "a".repeat(41), "-acme"]) expect(routedProviderUsed({ providerName: bad })).toBe("alternate")
  })

  it("asks the service for the supplier of the route id first; anything but a plain slug falls back to providerName", async () => {
    const { routedProviderUsed } = await import("../../alternate-route-request.js")
    const names: Record<string, string> = { "r-a": "acme-video", "r-b": "beta-video", "r-c": "gamma", "r-d": "delta.v2", "r-e": "epsilon" }
    const service = { providerName: "acme-video", providerNameOf: (routeId: string) => names[routeId] }
    for (const [routeId, name] of Object.entries(names)) expect(routedProviderUsed(service, routeId)).toBe(name)
    // A route id the service does not name, no route id, or an older service without the member: providerName.
    expect(routedProviderUsed(service, "r-z")).toBe("acme-video")
    expect(routedProviderUsed(service)).toBe("acme-video")
    expect(routedProviderUsed(service, "")).toBe("acme-video")
    expect(routedProviderUsed({ providerName: "acme-video" }, "r-b")).toBe("acme-video")
    for (const bad of ["", "Beta", "beta video", "https://beta.example", "b".repeat(41), "-beta"]) {
      expect(routedProviderUsed({ providerName: "acme-video", providerNameOf: () => bad }, "r-b")).toBe("acme-video")
    }
    const throwing = { providerName: "acme-video", providerNameOf: (): string => { throw new Error("boom") } }
    expect(routedProviderUsed(throwing, "r-b")).toBe("acme-video")
    expect(routedProviderUsed({ providerNameOf: () => "Not A Slug" }, "r-b")).toBe("alternate")
  })
})
