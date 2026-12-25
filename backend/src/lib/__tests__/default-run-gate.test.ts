// @test-units-by-name names no node type: it asks the route service about routable video models by id
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  service: undefined as Record<string, unknown> | undefined,
  credits: true,
  jobId: undefined as string | undefined,
  rows: new Map<string, { job_type: string; parent_job_id: string | null }>(),
  mode: "enforce" as "off" | "report" | "enforce",
  charge: null as { priceId: string; chargedCredits: number } | null,
  chargeArgs: undefined as unknown[] | undefined,
}))

vi.mock("../config.js", async (orig) => {
  const real = await orig<typeof import("../config.js")>()
  return {
    ...real,
    hasCredits: () => h.credits,
    config: new Proxy(real.config, { get: (t, k) => (k === "DEFAULT_SEND_COST_CHECK" ? h.mode : (t as Record<string | symbol, unknown>)[k]) }),
  }
})
vi.mock("../../ee/billing/default-send-charge.js", () => ({
  defaultSendChargedCredits: async (...args: unknown[]) => {
    h.chargeArgs = args
    return h.charge
  },
}))
vi.mock("../private-plugins/services-registry.js", () => ({ getPluginServices: () => ({ alternateRoutes: h.service }) }))
vi.mock("../job-cancellation.js", async (orig) => ({ ...(await orig<typeof import("../job-cancellation.js")>()), getJobId: () => h.jobId }))
vi.mock("../supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: (_col: string, id: string) => ({ maybeSingle: async () => ({ data: h.rows.get(id) ?? null, error: null }) }),
      }),
    }),
  },
}))
const reports = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
vi.mock("../app-reports.js", () => ({
  insertAppReport: async (input: Record<string, unknown>) => {
    reports.rows.push(input)
    return true
  },
}))

import { BELOW_COST_LOG_TAG, DEFAULT_RUN_CLOSED_CODE, DEFAULT_RUN_CLOSED_MESSAGE, DEFAULT_RUN_UNKNOWN_CODE, defaultRunClosedError,UNKNOWN_NO_WAIT_WINDOW_MS, UNKNOWN_RETRY_DELAYS_MS, assertDefaultRunAllowed, resetDefaultRunWaitForTests, defaultRunVerdict, defaultSendCover, defaultSendDecision } from "../default-run-gate.js"
import { DEFAULT_SEND_UNCOVERED_REASON, DEFAULT_SEND_UNCOVERED_REPORT_KIND, isDefaultSendUncoveredError, reportUncoveredSend } from "../default-run-gate.js"
import { providerDetailOf } from "../provider-error-detail.js"
import { envSchema } from "../config.js"
import { isDeterministicJobError } from "../deterministic-job-error.js"
import { TAIL_RECIPES } from "../extend-recipe.js"
import { ROUTED_PRICE_HEADS, isRoutablePriceId, isRoutableVideoModel, isRouteOnlyModel, routeTakesExtend } from "@nodaro/render-rules"
import { EXTEND_VIDEO_PROVIDERS } from "@nodaro/shared/models"

const BODY = { prompt: "a cat walks", resolution: "720P", duration: 5, aspect_ratio: "16:9", first_frame_url: "https://cdn.example/f.png" }
const JOB = "11111111-1111-4111-8111-111111111111"
const PARENT = "22222222-2222-4222-8222-222222222222"

beforeEach(() => {
  h.service = undefined
  h.credits = true
  h.jobId = undefined
  h.rows.clear()
  h.mode = "enforce"
  h.charge = null
  resetDefaultRunWaitForTests()
})

describe("the default send's cost check, whatever the routing says", () => {
  // Wan 3.0, 5 s at 720p: the default provider bills 0.40 USD for it (default-send-cost.ts).
  const send = { provider: "wan-3", body: { prompt: "p", resolution: "720P", duration: 5 }, reconcileOpts: { routeJob: { jobId: JOB, jobType: "text-to-video" as const } } }

  it("charged at or above the cost (220 credits = 0.44 USD for 0.40): the send goes on", async () => {
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 220 }
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
    expect(await defaultSendCover(send)).toMatchObject({ covered: true, chargedCredits: 220 })
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 200 } // 0.40 USD: equal is covered
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
  })

  it("charged below it (189 credits = 0.378 USD for 0.40): stopped with a final refusal", async () => {
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 189 }
    const err = await assertDefaultRunAllowed(send).catch((e: unknown) => e)
    expect((err as Error).message).toBe(DEFAULT_RUN_CLOSED_MESSAGE)
    expect(isDeterministicJobError(err)).toBe(true)
    // The stable code a caller reads instead of the sentence (the values are the contract with the plugins).
    expect((err as { code?: unknown }).code).toBe(DEFAULT_RUN_CLOSED_CODE)
    expect([DEFAULT_RUN_CLOSED_CODE, DEFAULT_RUN_UNKNOWN_CODE]).toEqual(["default_run_closed", "default_run_unknown"])
  })

  it("a cost-check stop carries its stable reason (and as the job's error detail) and files one report with the price id, the charge and the cost", async () => {
    reports.rows.length = 0
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 189 }
    const err = await assertDefaultRunAllowed(send).catch((e: unknown) => e)
    expect((err as { code?: unknown }).code).toBe(DEFAULT_RUN_CLOSED_CODE)
    expect((err as { reason?: unknown }).reason).toBe("default_send_uncovered")
    expect(DEFAULT_SEND_UNCOVERED_REASON).toBe("default_send_uncovered")
    expect(isDefaultSendUncoveredError(err)).toBe(true)
    expect(providerDetailOf(err)).toBe("default_send_uncovered")
    expect(reports.rows).toHaveLength(1)
    expect(reports.rows[0]).toMatchObject({
      node: "default-send-cost",
      kind: DEFAULT_SEND_UNCOVERED_REPORT_KIND,
      severity: "warning",
      jobId: JOB,
      payload: { reason: "default_send_uncovered", model: "wan-3", priceId: "wan-3:5s:720p", chargedCredits: 189, jobId: JOB, rowlessSend: false },
    })
    const payload = reports.rows[0]!.payload as { paidUsd: number; costUsd: number }
    expect(payload.paidUsd).toBeCloseTo(0.378, 9)
    expect(payload.costUsd).toBeCloseTo(0.4, 9)
    // The recovery's decision tells it apart from a routing refusal.
    await expect(defaultSendDecision(send)).resolves.toBe("uncovered")
  })

  it("a send with no row of its own is filed under the job it runs inside, so its (kind, job_id) row is one per job", async () => {
    reports.rows.length = 0
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 189 }
    h.jobId = PARENT
    const rowless = { provider: "wan-3", body: send.body, reconcileOpts: { routeRowless: true as const } }
    await expect(reportUncoveredSend(rowless, (await defaultSendCover(rowless))!)).resolves.toBeUndefined()
    expect(reports.rows[0]).toMatchObject({ jobId: PARENT, payload: { jobId: PARENT, rowlessSend: true } })
    h.jobId = undefined
    reports.rows.length = 0
    await reportUncoveredSend(rowless, (await defaultSendCover(rowless))!)
    expect(reports.rows[0]).toMatchObject({ jobId: null, payload: { jobId: null, rowlessSend: true } })
  })

  it("report mode files nothing; a routing refusal carries no cost reason", async () => {
    reports.rows.length = 0
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 189 }
    h.mode = "report"
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
    warn.mockRestore()
    expect(reports.rows).toEqual([])
    expect(isDefaultSendUncoveredError(defaultRunClosedError())).toBe(false)
  })

  it("a routing's own final refusal carries the closed code too", () => {
    const err = defaultRunClosedError()
    expect(err.code).toBe("default_run_closed")
    expect(isDeterministicJobError(err)).toBe(true)
    expect(err.message).toBe(DEFAULT_RUN_CLOSED_MESSAGE)
  })

  it("even with no route service at all", async () => {
    h.service = undefined
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 189 }
    await expect(assertDefaultRunAllowed(send)).rejects.toThrow(DEFAULT_RUN_CLOSED_MESSAGE)
  })

  it("report only logs it, on one searchable line with the model, the price id, the charge and the cost; off skips it", async () => {
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 189 }
    h.mode = "report"
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(`${BELOW_COST_LOG_TAG} action=would-stop model=wan-3 priceId=wan-3:5s:720p chargedCredits=189 paidUsd=0.3780 costUsd=0.4000`)
    warn.mockRestore()
    h.mode = "off"
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
  })

  it("Wan 3.0 with reference clips of known length: the cost AND the charge count the output's seconds plus theirs", async () => {
    // 5 s + 10 s of reference at 720p bills 15 s = 1.20 USD. The charge is the 15 s
    // row's (ee/billing/default-send-charge.ts, handed the same clip lengths): 660 credits pay 1.32.
    const refs = { ...send, body: { ...send.body, reference_video_urls: ["https://cdn.example/r.mp4"] }, facts: { referenceVideoSec: [10] } }
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 660 }
    expect(await defaultSendCover(refs)).toMatchObject({ covered: true, costUsd: expect.closeTo(1.2, 10) })
    expect(h.chargeArgs).toEqual(["wan-3", refs.body, { referenceVideoSec: [10] }])
    await expect(assertDefaultRunAllowed(refs)).resolves.toBeUndefined()
    // Charged below those 15 s (589 credits = 1.178 USD): stopped.
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 589 }
    expect(await defaultSendCover(refs)).toMatchObject({ covered: false })
    await expect(assertDefaultRunAllowed(refs)).rejects.toThrow(DEFAULT_RUN_CLOSED_MESSAGE)
  })

  it("Wan 3.0 billed seconds are rounded up and capped as the charge bills them: 5 s + a 3.2 s clip costs 9 s", async () => {
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 10_000 }
    const refs = { ...send, body: { ...send.body, reference_video_urls: ["https://cdn.example/r.mp4"] }, facts: { referenceVideoSec: [3.2] } }
    expect(await defaultSendCover(refs)).toMatchObject({ costUsd: expect.closeTo(0.08 * 9, 10) })
  })

  it("Wan 3.0 with a reference clip of unknown length is still checked, at the most it can cost: 5 s + 15 s = 1.60 USD", async () => {
    const unknown = { ...send, body: { ...send.body, reference_video_urls: ["https://cdn.example/r.mp4"] } }
    // Covered at the row such a run is held at (the 20 s row, 880 credits = 1.76 USD).
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 880 }
    expect(await defaultSendCover(unknown)).toMatchObject({ covered: true, costUsd: expect.closeTo(1.6, 10) })
    await expect(assertDefaultRunAllowed(unknown)).resolves.toBeUndefined()
    // A low price is stopped (enforce), whether no length was measured or a clip read as unknown.
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 1 }
    await expect(assertDefaultRunAllowed(unknown)).rejects.toThrow(DEFAULT_RUN_CLOSED_MESSAGE)
    await expect(assertDefaultRunAllowed({ ...unknown, facts: { referenceVideoSec: [null] } })).rejects.toThrow(DEFAULT_RUN_CLOSED_MESSAGE)
  })

  it("not made when the charge cannot be told, or with no credits", async () => {
    h.charge = null
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
    await expect(assertDefaultRunAllowed({ ...send, body: { ...send.body, reference_video_urls: ["https://cdn.example/r.mp4"] } })).resolves.toBeUndefined()
    h.charge = { priceId: "wan-3:5s:720p", chargedCredits: 1 }
    h.credits = false
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
  })

  it("the deployment's default is to stop such a send", () => {
    expect(envSchema.shape.DEFAULT_SEND_COST_CHECK.parse(undefined)).toBe("enforce")
  })
})

describe("the default provider's send of a routable model asks the route service first", () => {
  it("a model no route may take: nothing is asked", async () => {
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    await expect(assertDefaultRunAllowed({ provider: "veo-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })).resolves.toBeUndefined()
    expect(ask).not.toHaveBeenCalled()
  })

  it("no route service, or one that does not answer this: the send goes on, as before", async () => {
    await expect(assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })).resolves.toBeUndefined()
    h.service = {}
    await expect(assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })).resolves.toBeUndefined()
  })

  it("an install without credits asks nothing", async () => {
    h.credits = false
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    await expect(assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })).resolves.toBeUndefined()
    expect(ask).not.toHaveBeenCalled()
  })

  it("a job's send: asked with its model, its service and the request built from the prepared body", async () => {
    h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
    const ask = vi.fn(() => true)
    h.service = { defaultRunAllowed: ask }
    await assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })
    expect(ask).toHaveBeenCalledWith({
      model: "wan-3",
      service: "image-to-video",
      request: expect.objectContaining({ jobId: JOB, jobType: "image-to-video", model: "wan-3", service: "image-to-video", resolution: "720P", durationSec: 5, firstFrameUrl: "https://cdn.example/f.png" }),
    })
  })

  it("a child job's service is its parent's type", async () => {
    h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: PARENT })
    h.rows.set(PARENT, { job_type: "cast-swap", parent_job_id: null })
    const ask = vi.fn(() => true)
    h.service = { defaultRunAllowed: ask }
    await assertDefaultRunAllowed({ provider: "seedance-2-5", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ service: "cast-swap", request: expect.objectContaining({ parent: { jobId: PARENT, jobType: "cast-swap" } }) }))
  })

  it("a plugin's segment (no row of its own): the service is the job it runs inside", async () => {
    h.jobId = PARENT
    h.rows.set(PARENT, { job_type: "generate-video-pro", parent_job_id: null })
    const ask = vi.fn(() => true)
    h.service = { defaultRunAllowed: ask }
    await assertDefaultRunAllowed({ provider: "seedance-2-5", body: BODY, reconcileOpts: { routeRowless: true } })
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ model: "seedance-2-5", service: "generate-video-pro", request: expect.objectContaining({ jobId: PARENT, service: "generate-video-pro" }) }))
  })

  it("a body a route request cannot carry is asked with no request", async () => {
    h.rows.set(JOB, { job_type: "text-to-video", parent_job_id: null })
    const ask = vi.fn(() => true)
    h.service = { defaultRunAllowed: ask }
    await assertDefaultRunAllowed({ provider: "wan-3", body: { ...BODY, some_new_lever: true }, reconcileOpts: { routeJob: { jobId: JOB, jobType: "text-to-video" } } })
    expect(ask).toHaveBeenCalledWith({ model: "wan-3", service: "text-to-video", request: null })
  })

  it("false: the send is stopped with a final refusal that returns the hold", async () => {
    h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
    h.service = { defaultRunAllowed: () => false }
    const err = await assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe(DEFAULT_RUN_CLOSED_MESSAGE)
    expect(isDeterministicJobError(err)).toBe(true)
  })

  it("true: the send goes on", async () => {
    h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
    h.service = { defaultRunAllowed: () => true }
    await expect(assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } })).resolves.toBeUndefined()
  })

  it("nothing known (null, anything else, a throw) on every ask: the send is stopped too, as a retryable failure with the same sentence", async () => {
    vi.useFakeTimers()
    try {
      h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
      for (const answer of [() => null, () => "no", () => undefined, () => { throw new Error("boom") }]) {
        const ask = vi.fn(answer)
        h.service = { defaultRunAllowed: ask }
        resetDefaultRunWaitForTests() // each answer waits it out afresh (the window after a full wait is held below)
        const pending = assertDefaultRunAllowed({ provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" } } }).catch((e: unknown) => e)
        await vi.advanceTimersByTimeAsync(UNKNOWN_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0))
        const err = await pending
        expect(err).toBeInstanceOf(Error)
        expect((err as Error).message).toBe(DEFAULT_RUN_CLOSED_MESSAGE)
        expect(isDeterministicJobError(err)).toBe(false)
        // The stable code a caller reads instead of the sentence.
        expect((err as { code?: unknown }).code).toBe(DEFAULT_RUN_UNKNOWN_CODE)
        expect(ask).toHaveBeenCalledTimes(UNKNOWN_RETRY_DELAYS_MS.length + 1)
      }
    } finally {
      vi.useRealTimers()
    }
  })

  describe("a passing \"unknown\" (a process that has just started) is asked again before the send is stopped", () => {
    const send = { provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" as const } } }
    beforeEach(() => {
      vi.useFakeTimers()
      h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
    })
    afterEach(() => vi.useRealTimers())

    it("the pauses add up to about ten seconds", () => {
      const total = UNKNOWN_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0)
      expect(total).toBeGreaterThanOrEqual(9000)
      expect(total).toBeLessThanOrEqual(10_000)
    })

    it("unknown, then known after a pause: the send goes on, and nothing is asked after the answer", async () => {
      const answers: unknown[] = [null, undefined, true]
      const ask = vi.fn(() => answers.shift())
      h.service = { defaultRunAllowed: ask }
      let done = false
      const pending = assertDefaultRunAllowed(send).then(() => { done = true })
      await vi.advanceTimersByTimeAsync(UNKNOWN_RETRY_DELAYS_MS[0]! - 1)
      expect(done).toBe(false)
      expect(ask).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1 + UNKNOWN_RETRY_DELAYS_MS[1]!)
      await pending
      expect(done).toBe(true)
      expect(ask).toHaveBeenCalledTimes(3)
    })

    it("unknown, then a refusal: a final refusal, at once", async () => {
      const answers: unknown[] = [null, false]
      h.service = { defaultRunAllowed: vi.fn(() => answers.shift()) }
      const pending = assertDefaultRunAllowed(send).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(UNKNOWN_RETRY_DELAYS_MS[0]!)
      expect(isDeterministicJobError(await pending)).toBe(true)
    })

    it("a first answer is never waited on", async () => {
      const ask = vi.fn(() => false)
      h.service = { defaultRunAllowed: ask }
      const err = await assertDefaultRunAllowed(send).catch((e: unknown) => e)
      expect(isDeterministicJobError(err)).toBe(true)
      expect(ask).toHaveBeenCalledTimes(1)
    })

    it("the recovery's decision asks the same way", async () => {
      const answers: unknown[] = [null, null, true]
      h.service = { defaultRunAllowed: vi.fn(() => answers.shift()) }
      h.mode = "off"
      const pending = defaultSendDecision(send)
      await vi.advanceTimersByTimeAsync(UNKNOWN_RETRY_DELAYS_MS[0]! + UNKNOWN_RETRY_DELAYS_MS[1]!)
      await expect(pending).resolves.toBe("allowed")
      h.service = { defaultRunAllowed: () => null }
      const still = defaultSendDecision(send)
      await vi.advanceTimersByTimeAsync(UNKNOWN_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0))
      await expect(still).resolves.toBe("unknown")
    })

    describe("a lasting outage does not slow every send: after a full wait that ended unknown, a short window with no wait", () => {
      const fullWait = UNKNOWN_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0)
      /** One send that waits it out, ending "unknown". */
      async function waitItOut(): Promise<void> {
        const pending = assertDefaultRunAllowed(send).catch((e: unknown) => e)
        await vi.advanceTimersByTimeAsync(fullWait)
        expect(isDeterministicJobError(await pending)).toBe(false)
      }

      it("a second send inside the window asks once and is stopped at once, retryably", async () => {
        h.service = { defaultRunAllowed: () => null }
        await waitItOut()
        const ask = vi.fn(() => null)
        h.service = { defaultRunAllowed: ask }
        const err = await assertDefaultRunAllowed(send).catch((e: unknown) => e)
        expect(ask).toHaveBeenCalledTimes(1)
        expect((err as Error).message).toBe(DEFAULT_RUN_CLOSED_MESSAGE)
        expect(isDeterministicJobError(err)).toBe(false)
        // Still inside the window, a real answer goes through at once.
        h.service = { defaultRunAllowed: () => true }
        await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
      })

      it("after the window, the wait comes back", async () => {
        h.service = { defaultRunAllowed: () => null }
        await waitItOut()
        await vi.advanceTimersByTimeAsync(UNKNOWN_NO_WAIT_WINDOW_MS)
        const ask = vi.fn(() => null)
        h.service = { defaultRunAllowed: ask }
        const pending = assertDefaultRunAllowed(send).catch((e: unknown) => e)
        await vi.advanceTimersByTimeAsync(fullWait)
        await pending
        expect(ask).toHaveBeenCalledTimes(UNKNOWN_RETRY_DELAYS_MS.length + 1)
      })

      it("after a real answer, the wait comes back at once", async () => {
        h.service = { defaultRunAllowed: () => null }
        await waitItOut()
        h.service = { defaultRunAllowed: () => false }
        await assertDefaultRunAllowed(send).catch(() => undefined)
        const answers: unknown[] = [null, true]
        const ask = vi.fn(() => answers.shift())
        h.service = { defaultRunAllowed: ask }
        const pending = assertDefaultRunAllowed(send)
        await vi.advanceTimersByTimeAsync(UNKNOWN_RETRY_DELAYS_MS[0]!)
        await expect(pending).resolves.toBeUndefined()
        expect(ask).toHaveBeenCalledTimes(2)
      })

      it("a send nothing asks about (a model no route may take) does not end the window", async () => {
        h.service = { defaultRunAllowed: () => null }
        await waitItOut()
        await assertDefaultRunAllowed({ ...send, provider: "kling-2.6" })
        const ask = vi.fn(() => null)
        h.service = { defaultRunAllowed: ask }
        await assertDefaultRunAllowed(send).catch(() => undefined)
        expect(ask).toHaveBeenCalledTimes(1)
      })
    })
  })

  it("the verdicts", async () => {
    h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
    const send = { provider: "wan-3", body: BODY, reconcileOpts: { routeJob: { jobId: JOB, jobType: "image-to-video" as const } } }
    h.service = { defaultRunAllowed: () => true }
    await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
    h.service = { defaultRunAllowed: () => false }
    await expect(defaultRunVerdict(send)).resolves.toBe("closed")
    h.service = { defaultRunAllowed: () => null }
    await expect(defaultRunVerdict(send)).resolves.toBe("unknown")
    h.service = undefined
    await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
  })
})

describe("a HappyWan edit runs on the default provider whatever the saved routing (decided 2026-12-10)", () => {
  const CLIP = "https://cdn.example/clip.mp4"
  /** The body the runner hands the gate: its default request in the route request's words (`happywanRoutedBody`). */
  const bodyOf = async (referenceTaskType: "edit" | undefined) => {
    const { buildWan3Request } = await import("../../providers/kie/wan-3.js")
    const { happywanRoutedBody } = await import("../../providers/kie/routed-bodies.js")
    const built = buildWan3Request({
      modelKey: "happywan-prime", prompt: "make it winter", durationSec: referenceTaskType === "edit" ? -1 : 5, resolution: "720p",
      aspectRatio: "adaptive", referenceVideoUrls: [CLIP], ...(referenceTaskType ? { referenceTaskType } : {}),
    })
    return happywanRoutedBody(built.input)
  }
  const sendOf = (body: Record<string, unknown>) => ({ provider: "happywan-prime", body, reconcileOpts: { routeJob: { jobId: JOB, jobType: "text-to-video" as const } } })

  beforeEach(() => {
    h.rows.set(JOB, { job_type: "text-to-video", parent_job_id: null })
  })

  it("the route service is never asked about an edit: its run goes on under a routing that keeps the model off the default provider", async () => {
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    h.charge = { priceId: "happywan-prime:45s:720p", chargedCredits: 1_000_000 }
    const send = sendOf(await bodyOf("edit"))
    expect(send.body.omni_reference_task_type).toBe("edit")
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
    await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
    expect(ask).not.toHaveBeenCalled()
    // The send's own cost check is still made, at the default provider's price.
    expect(h.chargeArgs).toBeDefined()
  })

  it("the cost check still stops an edit the hold does not cover", async () => {
    h.service = { defaultRunAllowed: () => false }
    h.charge = { priceId: "happywan-prime:45s:720p", chargedCredits: 1 }
    const err = await assertDefaultRunAllowed(sendOf(await bodyOf("edit"))).catch((e: unknown) => e)
    expect(isDefaultSendUncoveredError(err)).toBe(true)
  })

  it("a generation of the same model under the same routing is still held back", async () => {
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    h.charge = { priceId: "happywan-prime:5s:720p", chargedCredits: 1_000_000 }
    const send = sendOf(await bodyOf(undefined))
    expect(send.body.omni_reference_task_type).toBe("reference")
    await expect(defaultRunVerdict(send)).resolves.toBe("closed")
    expect(ask).toHaveBeenCalledTimes(1)
  })
})

describe("a Muse Video 2.0 Extend Video run goes to the default provider whatever the saved routing (decided 2026-12-20)", () => {
  const TAIL = "https://cdn.example/tail.mp4"
  /** The body the runner hands the gate: its default request in the route request's words (`museVideo2RoutedBody`). */
  const bodyOf = async (previousVideo: boolean) => {
    const { buildMuseVideo2Request } = await import("../../providers/kie/muse-video-2.js")
    const { museVideo2RoutedBody } = await import("../../providers/kie/routed-bodies.js")
    const built = buildMuseVideo2Request({
      prompt: "Continue the previous video forward by 8 seconds: the tide comes in", durationSec: 8, aspectRatio: "16:9",
      referenceVideoUrls: [TAIL], ...(previousVideo ? { previousVideoUrl: TAIL } : {}),
    })
    return museVideo2RoutedBody(built.input)
  }
  const sendOf = (body: Record<string, unknown>, jobType: "extend-video" | "text-to-video") =>
    ({ provider: "muse-video-2", body, reconcileOpts: { routeJob: { jobId: JOB, jobType } } })

  it("the route service is never asked about an extension: the route's request has no previous video to carry", async () => {
    h.rows.set(JOB, { job_type: "extend-video", parent_job_id: null })
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    h.charge = null
    const send = sendOf(await bodyOf(true), "extend-video")
    expect(send.body.omni_reference_task_type).toBe("extend")
    await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
    await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
    expect(ask).not.toHaveBeenCalled()
  })

  it("a generation of the same model with a reference video is still held back under that routing", async () => {
    h.rows.set(JOB, { job_type: "text-to-video", parent_job_id: null })
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    const send = sendOf(await bodyOf(false), "text-to-video")
    expect(send.body.omni_reference_task_type).toBeUndefined()
    await expect(defaultRunVerdict(send)).resolves.toBe("closed")
    expect(ask).toHaveBeenCalledTimes(1)
  })
})

describe("an Extend Video send of a routable model whose entry lists no `extend` price head goes to the default provider whatever the saved routing (decided 2026-12-24)", () => {
  const TAIL = "https://cdn.example/tail.mp4"
  /**
   * The body the extend handler's send hands the gate (`TAIL_RECIPES["seedance-2-0-extend"]`,
   * `TAIL_RECIPES["kling-4-extend"]`): the source's last frame as the opening image and its
   * tail as the reference video, with no declared task type — the same shape as a framed
   * generation of the model with a reference clip.
   */
  const BODY_SENT = {
    prompt: "extend @video_1 as follows:\nthe ball rolls on", first_frame_url: "https://cdn.example/last-frame.png",
    reference_video_urls: [TAIL], resolution: "720p", duration: 5, aspect_ratio: "16:9", generate_audio: true,
  }
  const sendOf = (provider: string, jobType: "extend-video" | "image-to-video") => ({ provider, body: BODY_SENT, reconcileOpts: { routeJob: { jobId: JOB, jobType } } })

  for (const model of ["seedance-2", "kling-4"]) {
    it(`${model}: the route service is never asked about an extension; its send goes on under a routing that keeps the model off the default provider`, async () => {
      h.rows.set(JOB, { job_type: "extend-video", parent_job_id: null })
      const ask = vi.fn(() => false)
      h.service = { defaultRunAllowed: ask }
      const send = sendOf(model, "extend-video")
      expect(send.body).not.toHaveProperty("omni_reference_task_type")
      await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
      await expect(assertDefaultRunAllowed(send)).resolves.toBeUndefined()
      // The recovery's resend reads the same verdict.
      await expect(defaultSendDecision(send)).resolves.toBe("allowed")
      expect(ask).not.toHaveBeenCalled()
    })

    it(`${model}: a route service that cannot answer does not hold an extension back either`, async () => {
      h.rows.set(JOB, { job_type: "extend-video", parent_job_id: null })
      const ask = vi.fn(() => null)
      h.service = { defaultRunAllowed: ask }
      await expect(defaultRunVerdict(sendOf(model, "extend-video"))).resolves.toBe("allowed")
      expect(ask).not.toHaveBeenCalled()
    })

    it(`${model}: a generation of the same model, the same body, is still held back under that routing`, async () => {
      h.rows.set(JOB, { job_type: "image-to-video", parent_job_id: null })
      const ask = vi.fn(() => false)
      h.service = { defaultRunAllowed: ask }
      await expect(defaultRunVerdict(sendOf(model, "image-to-video"))).resolves.toBe("closed")
      expect(ask).toHaveBeenCalledTimes(1)
      expect(ask).toHaveBeenCalledWith(expect.objectContaining({ model, service: "image-to-video" }))
    })
  }

  it("a model whose entry lists an `extend` head has its Extend Video send asked as before (Seedance 2.5's)", async () => {
    h.rows.set(JOB, { job_type: "extend-video", parent_job_id: null })
    const ask = vi.fn(() => false)
    h.service = { defaultRunAllowed: ask }
    await expect(defaultRunVerdict({ provider: "seedance-2-5", body: { ...BODY_SENT, omni_reference_task_type: "extend" }, reconcileOpts: { routeJob: { jobId: JOB, jobType: "extend-video" } } })).resolves.toBe("closed")
    expect(ask).toHaveBeenCalledTimes(1)
  })
})

describe("every tail recipe on a routable model is either the route's (an `extend` price head) or the default provider's, never a third state (decided 2026-12-24)", () => {
  const TAIL = "https://cdn.example/tail.mp4"
  const recipeBody = (recipe: (typeof TAIL_RECIPES)[keyof typeof TAIL_RECIPES]) => ({
    prompt: "extend @video_1 as follows:\nthe tide comes in", reference_video_urls: [TAIL], resolution: "720p", duration: 5, aspect_ratio: "16:9",
    ...(recipe.startImage ? { first_frame_url: "https://cdn.example/last-frame.png" } : {}),
    ...(recipe.referenceTaskType ? { omni_reference_task_type: recipe.referenceTaskType } : {}),
  })
  const routableRecipes = Object.entries(TAIL_RECIPES).filter(([, recipe]) => isRoutableVideoModel(recipe.genModel))
  const extendHeads = Object.entries(ROUTED_PRICE_HEADS).filter(([, head]) => head.kind === "extend")

  it("today: Seedance 2.5, 2.5 Flash, 2.6 Flash, HappyWan and HappyWan Prime extend on the route; Seedance 2.0, Kling 4.0, Gemini Omni Flash 1.2 and Muse Video 2.0 on the default provider", () => {
    const routed = routableRecipes.filter(([, recipe]) => routeTakesExtend(recipe.genModel)).map(([provider]) => provider).sort()
    const onDefault = routableRecipes.filter(([, recipe]) => !routeTakesExtend(recipe.genModel)).map(([provider]) => provider).sort()
    expect(routed).toEqual(["happywan-extend", "happywan-prime-extend", "seedance-2-5-extend", "seedance-2-5-flash-extend", "seedance-2-6-flash-extend"])
    expect(onDefault).toEqual(["gemini-omni-flash-1-2-extend", "kling-4-extend", "muse-video-2-extend", "seedance-2-0-extend"])
  })

  it("a recipe whose model takes extensions on the route has its own `extend` head on that model; one whose model does not has no head at all", () => {
    for (const [provider, recipe] of routableRecipes) {
      if (routeTakesExtend(recipe.genModel)) expect(ROUTED_PRICE_HEADS[provider], provider).toEqual({ model: recipe.genModel, kind: "extend" })
      else expect(isRoutablePriceId(provider), provider).toBe(false)
    }
  })

  it("no model has one recipe on the route and another on the default provider (the gate tells them apart by model)", () => {
    const byModel = new Map<string, Set<boolean>>()
    for (const [provider, recipe] of routableRecipes) {
      const kinds = byModel.get(recipe.genModel) ?? new Set<boolean>()
      byModel.set(recipe.genModel, kinds.add(ROUTED_PRICE_HEADS[provider]?.kind === "extend"))
    }
    for (const [model, kinds] of byModel) expect(kinds.size, model).toBe(1)
  })

  it("every `extend` head is a tail recipe's own, on the model it names", () => {
    expect(extendHeads.length).toBeGreaterThan(0)
    for (const [head, { model }] of extendHeads) {
      const recipe = (TAIL_RECIPES as Record<string, { genModel: string } | undefined>)[head]
      expect(recipe?.genModel, head).toBe(model)
    }
  })

  it("an Extend Video provider with no tail recipe sends through no routable model (its own extend endpoint)", () => {
    for (const provider of EXTEND_VIDEO_PROVIDERS) {
      if (provider in TAIL_RECIPES) continue
      expect(isRoutablePriceId(provider), provider).toBe(false)
      expect(isRoutableVideoModel(provider), provider).toBe(false)
    }
  })

  for (const [provider, recipe] of routableRecipes) {
    it(`${provider}: its send is ${routeTakesExtend(recipe.genModel) ? "asked about (or closed, served only by a route)" : "allowed without asking the route"} under a routing that keeps ${recipe.genModel} off the default provider`, async () => {
      h.rows.set(JOB, { job_type: "extend-video", parent_job_id: null })
      const ask = vi.fn(() => false)
      h.service = { defaultRunAllowed: ask }
      const verdict = await defaultRunVerdict({ provider: recipe.genModel, body: recipeBody(recipe), reconcileOpts: { routeJob: { jobId: JOB, jobType: "extend-video" } } })
      if (!routeTakesExtend(recipe.genModel)) {
        expect(verdict).toBe("allowed")
        expect(ask).not.toHaveBeenCalled()
      } else if (isRouteOnlyModel(recipe.genModel)) {
        expect(verdict).toBe("closed")
        expect(ask).not.toHaveBeenCalled()
      } else {
        expect(verdict).toBe("closed")
        expect(ask).toHaveBeenCalledTimes(1)
      }
    })
  }
})
