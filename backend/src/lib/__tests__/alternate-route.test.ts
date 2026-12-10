import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The worker side of an alternate route (lib/alternate-route.ts): when it is
 * taken, when it falls back to the default request, and when it must leave the
 * run to the recovery instead — never sending the default request while the
 * route's task may still be running.
 */

/** Job rows in memory: every read and write goes through the filters it was given. */
const mocks = vi.hoisted(() => {
  const rows: Record<string, Record<string, unknown>> = {}
  /** When set and it answers true for a write's patch, that write fails as a database error. */
  const failWrite: { when?: (patch: Record<string, unknown>) => boolean } = {}
  const builder = (patch?: Record<string, unknown>) => {
    const filters: Array<(j: Record<string, unknown>) => boolean> = []
    const hits = () => Object.values(rows).filter((r) => filters.every((f) => f(r)))
    const chain = {
      // A JSON path (`a->b->>c`) is read through the row's nested objects; SQL: NULL <> x is not true.
      neq: (col: string, val: unknown) => (filters.push((j) => {
        const v = col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], j)
        return v !== null && v !== undefined && v !== val
      }), chain),
      eq: (col: string, val: unknown) => (filters.push((j) => j[col] !== null && j[col] !== undefined && j[col] === val), chain),
      is: (col: string, val: unknown) => (filters.push((j) => (j[col] ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((j) => vals.includes(j[col])), chain),
      maybeSingle: async () => {
        const hit = hits()[0]
        return { data: hit ? structuredClone(hit) : null, error: null }
      },
      select: async () => {
        if (patch && failWrite.when?.(patch)) return { data: null, error: { message: "connection reset" } }
        const matched = hits()
        for (const r of matched) Object.assign(r, structuredClone(patch))
        return { data: matched.map((r) => ({ id: r.id })), error: null }
      },
    }
    return chain
  }
  return {
    rows,
    failWrite,
    from: vi.fn(() => ({ select: () => builder(), update: (patch: Record<string, unknown>) => builder(patch) })),
  }
})

vi.mock("../supabase.js", () => ({ supabase: { from: mocks.from } }))
vi.mock("../job-cost-columns.js", () => ({
  jobCostColumns: async (cost: number) => ({ provider_cost: cost }),
}))
// The content check at the route's sends (lib/content-check-routes.ts): passes by default; a case sets its answer.
const contentCheck = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock("../content-check-send.js", async (orig) => ({
  ...(await orig<typeof import("../content-check-send.js")>()),
  checkSupplierSend: contentCheck.send,
  // The route's checked send asks the outcome (the request, and whether a check ran): answered from the same stub.
  checkSupplierSendOutcome: async (...args: unknown[]) => ({ request: await (contentCheck.send as (...a: unknown[]) => Promise<unknown>)(...args), checked: true }),
}))
// The check's record of a job whose request it answered with other texts (lib/content-check-replaced.ts): none by default.
// `mayExist`: whether the database may hold such a request (its mark); the record is not read when it may not.
const replaced = vi.hoisted(() => ({ jobs: new Set<string>(), asked: [] as string[], suppliers: [] as string[], mayExist: true }))
vi.mock("../content-check-replaced.js", () => ({
  answeredTextsMayExist: async () => replaced.mayExist,
  jobRequestTextReplaced: async (id: string, supplier: string) => (replaced.asked.push(id), replaced.suppliers.push(supplier), replaced.jobs.has(id)),
  jobsWithWordsWithheld: async (ids: Iterable<string>) => new Set([...ids].filter((id) => replaced.jobs.has(id))),
}))

import { setPluginServices, _resetPluginServicesForTests } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import {
  ALTERNATE_ROUTE_BUDGET_MS,
  ALTERNATE_ROUTE_MAX_UNREADABLE_READS,
  AlternateRouteJobEndedError,
  AlternateRoutePendingError,
  takeAlternateRoute,
} from "../alternate-route.js"
import { ALTERNATE_ROUTE_CLAIM_REF, ALTERNATE_ROUTE_KEY, ROUTE_TEXT_BODY_KEYS, alternateRouteRequestOf, answeredTextsOnto, defaultBodyAnswered, routeTextsOf } from "../alternate-route-request.js"
import { ROUTE_VIDEO_REQUEST_FIELDS } from "../content-check-routes.js"
import { ContentCheckBlockedError } from "../content-check-send.js"
import type { ProviderResult } from "../../providers/provider.interface.js"

const BODY = Object.freeze({
  prompt: "Swap the shirt in @video_1 for the one in @image_1",
  aspect_ratio: "adaptive",
  duration: -1,
  resolution: "720p",
  generate_audio: true,
  web_search: false,
  nsfw_checker: false,
  reference_image_urls: ["https://media.example/jobs/j-1/ref.jpg"],
  reference_video_urls: ["https://media.example/jobs/j-1/clip.mp4"],
  omni_reference_task_type: "edit",
})
const RUN = {
  provider: "model-a",
  taskModel: "vendor/model-a",
  body: BODY,
  reconcileOpts: { routeJob: { jobId: "j-1", jobType: "text-to-video" as const } },
}

const job = () => mocks.rows["j-1"]!
const record = () => (job().input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] as Record<string, unknown> | undefined

function service(over: Partial<PluginAlternateRoutesService> = {}): PluginAlternateRoutesService & {
  accepts: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; poll: ReturnType<typeof vi.fn>
} {
  const s = {
    accepts: vi.fn(() => ({ routeId: "route-1" })),
    start: vi.fn(async () => ({ taskRef: "task-9", plannedCostUsd: 0.5 })),
    poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.42, providerMs: 1234 })),
    ...over,
  }
  setPluginServices({ alternateRoutes: s as PluginAlternateRoutesService })
  return s as never
}

let errorSpy: ReturnType<typeof vi.spyOn>
let warnSpy: ReturnType<typeof vi.spyOn>
const savesReference = (patch: Record<string, unknown>) => typeof patch.provider_task_id === "string" && patch.provider_task_id.startsWith("alt:") && patch.provider_task_id !== ALTERNATE_ROUTE_CLAIM_REF

beforeEach(() => {
  replaced.jobs.clear()
  replaced.asked.length = 0
  replaced.suppliers.length = 0
  replaced.mayExist = true
  contentCheck.send.mockReset()
  contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => input)
  vi.clearAllMocks()
  _resetPluginServicesForTests()
  for (const k of Object.keys(mocks.rows)) delete mocks.rows[k]
  mocks.rows["j-1"] = {
    id: "j-1", status: "processing", parent_job_id: "p-1",
    provider_kind: null, provider_task_id: null, provider_call_started_at: null,
    input_data: { provider: "model-a" },
  }
  mocks.rows["p-1"] = { id: "p-1", status: "processing", job_type: "parent-kind", input_data: {} }
  mocks.failWrite.when = undefined
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  _resetPluginServicesForTests()
})

describe("inert without an opt-in", () => {
  it("no service registered: null, not one database call, not one log line", async () => {
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expect(mocks.from).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    // Not a model a route runs: the check's record is not asked either.
    expect(replaced.asked).toEqual([])
  })

  describe("no service registered, a model a route runs", () => {
    const ROUTABLE = { ...RUN, provider: "seedance-2" }

    it("a job the check never answered with other texts: null, the default request as it is (its row and the check's record read)", async () => {
      expect(await takeAlternateRoute(ROUTABLE)).toBeNull()
      expect(replaced.asked).toEqual(["j-1"])
      // Asked of the route's own checks only: another supplier's answered send is not this route's.
      expect(replaced.suppliers).toEqual(["alternate-route"])
      expect(mocks.from.mock.calls).toEqual([["jobs"]])
    })

    it("a job whose request the check answered with other texts (another process's record): failed and refunded, never sent with its own texts", async () => {
      replaced.jobs.add("j-1")
      const err = await takeAlternateRoute(ROUTABLE).catch((e: unknown) => e)
      expect(err).toMatchObject({ deterministic: true, routedFailure: true })
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("[ALERT] job j-1"))
    })

    it("a job whose own route record saved an answered request: failed and refunded, without asking the check's record", async () => {
      job().input_data = { [ALTERNATE_ROUTE_KEY]: { state: "fell-back", at: 1, reason: "failed", fallback: { taskModel: "vendor/model-a", modelKey: "model-a", body: BODY, answered: true, askedTexts: { prompt: "an earlier prompt" } } } }
      const err = await takeAlternateRoute(ROUTABLE).catch((e: unknown) => e)
      expect(err).toMatchObject({ deterministic: true, routedFailure: true })
      expect(replaced.asked).toEqual([])
    })

    it("a database that never held an answered request: nothing read at all, the default request as it is", async () => {
      replaced.mayExist = false
      replaced.jobs.add("j-1")
      expect(await takeAlternateRoute(ROUTABLE)).toBeNull()
      expect(replaced.asked).toEqual([])
      expect(mocks.from).not.toHaveBeenCalled()
    })
  })

  it("no routeJob on the call: null, nothing read, the plugin not asked", async () => {
    const s = service()
    expect(await takeAlternateRoute({ ...RUN, reconcileOpts: {} })).toBeNull()
    expect(mocks.from).not.toHaveBeenCalled()
    expect(s.accepts).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it("a body key the request table does not map: not offered, nothing read", async () => {
    const s = service()
    expect(await takeAlternateRoute({ ...RUN, body: { ...BODY, some_new_lever: 1 } })).toBeNull()
    expect(await takeAlternateRoute({ ...RUN, body: { ...BODY, web_search: true } })).toBeNull()
    expect(mocks.from).not.toHaveBeenCalled()
    expect(s.accepts).not.toHaveBeenCalled()
  })

  it("MAGI-2 is routed only by the admin's setting: with no stored decision the legacy consult never offers it, nor asks for its routed body", async () => {
    const s = service()
    const routedBody = vi.fn(async () => ({ prompt: "p" }))
    const magi = {
      provider: "magi-2",
      taskModel: "magi-2/image-to-video",
      body: { first_frame_url: "https://media.example/f.png", prompt: "p", duration: 5, resolution: "1080p", generate_audio: true },
      routedBody,
      reconcileOpts: { routeJob: { jobId: "j-1", jobType: "image-to-video" as const } },
    }
    mocks.rows["j-1"]!.input_data = { provider: "magi-2" }
    expect(await takeAlternateRoute(magi)).toBeNull()
    expect(await takeAlternateRoute({ ...magi, taskModel: "magi-2/text-to-video", body: { prompt: "p", duration: 5, resolution: "1080p", generate_audio: true, aspect_ratio: "16:9" } })).toBeNull()
    expect(s.accepts).not.toHaveBeenCalled()
    expect(s.start).not.toHaveBeenCalled()
    expect(routedBody).not.toHaveBeenCalled()
    expect(job().provider_task_id).toBeNull()
  })

  it("the plugin says no: null, and the row is not claimed", async () => {
    service({ accepts: vi.fn(() => null) })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expect(job().provider_task_id).toBeNull()
    expect(record()).toBeUndefined()
  })
})

describe("taken", () => {
  it("offers the neutral request with the parent, claims, saves the reference, and returns the route's result", async () => {
    const s = service()
    const result = await takeAlternateRoute(RUN)
    expect(s.accepts).toHaveBeenCalledWith({
      jobId: "j-1", jobType: "text-to-video", model: "model-a",
      parent: { jobId: "p-1", jobType: "parent-kind" },
      prompt: BODY.prompt, aspectRatio: "adaptive", durationSec: -1, resolution: "720p", generateAudio: true,
      draft: false, referenceTaskType: "edit",
      referenceImageUrls: BODY.reference_image_urls, referenceVideoUrls: BODY.reference_video_urls, referenceAudioUrls: [],
    })
    expect(s.start).toHaveBeenCalledTimes(1)
    expect(s.start.mock.calls[0]![2]).toEqual({ jobId: "j-1" })
    expect(result).toEqual({ url: "https://out.example/v.mp4", cost: 0.42, providerMs: 1234, routedVia: "route-1" })
    expect(result).not.toHaveProperty("kieTaskId")
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9", provider_cost: 0.5 })
    expect(record()).toMatchObject({
      state: "running", routeId: "route-1", taskRef: "task-9",
      fallback: { taskModel: "vendor/model-a", modelKey: "model-a", body: BODY },
    })
  })

  it("a plain text run (no references, no task type) is offered with exactly what it carries", async () => {
    const s = service()
    await takeAlternateRoute({ ...RUN, body: { prompt: "A lighthouse at dusk", aspect_ratio: "16:9", duration: "8", resolution: "1080p" } })
    expect(s.accepts).toHaveBeenCalledWith({
      jobId: "j-1", jobType: "text-to-video", model: "model-a", parent: { jobId: "p-1", jobType: "parent-kind" },
      prompt: "A lighthouse at dusk", aspectRatio: "16:9", durationSec: 8, resolution: "1080p",
      draft: false, referenceImageUrls: [], referenceVideoUrls: [], referenceAudioUrls: [],
    })
  })

  it("a reference whose save failed is saved on a later read, and the run delivers", async () => {
    vi.useFakeTimers()
    let failures = 3
    mocks.failWrite.when = (patch) => savesReference(patch) && failures-- > 0
    const poll = vi.fn()
      .mockResolvedValueOnce({ state: "running" })
      .mockResolvedValueOnce({ state: "done", resultUrl: "https://out.example/v.mp4" })
    service({ poll })
    const p = takeAlternateRoute(RUN)
    await vi.advanceTimersByTimeAsync(ALTERNATE_ROUTE_BUDGET_MS)
    expect(((await p) as ProviderResult | null)?.url).toBe("https://out.example/v.mp4")
    expect(job().provider_task_id).toBe("alt:task-9")
  })

  it("a task that reports no figure records the planned one", async () => {
    service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    expect(((await takeAlternateRoute(RUN)) as ProviderResult | null)?.cost).toBe(0.5)
  })

  it("reads on while running, on the cadence the plugin names", async () => {
    vi.useFakeTimers()
    const poll = vi.fn()
      .mockResolvedValueOnce({ state: "running", nextPollMs: 5_000 })
      .mockResolvedValueOnce({ state: "done", resultUrl: "https://out.example/v.mp4" })
    service({ poll })
    const p = takeAlternateRoute(RUN)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(((await p) as ProviderResult | null)?.url).toBe("https://out.example/v.mp4")
    expect(poll).toHaveBeenCalledTimes(2)
  })
})

describe("falls back to the default request", () => {
  const expectFellBack = (reason: string) => {
    expect(job()).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
    expect(typeof job().provider_call_started_at).toBe("string")
    expect(record()).toMatchObject({ state: "fell-back", reason, fallback: { body: BODY } })
  }

  it("start refused before a task existed: null, no alert", async () => {
    service({ start: vi.fn(async () => { throw { created: "none", message: "busy", retryAfterMs: 1000 } }) })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expectFellBack("start-refused")
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it("start got no answer: null, and an alert naming the job", async () => {
    service({ start: vi.fn(async () => { throw { created: "unknown", message: "timed out" } }) })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expectFellBack("start-unanswered")
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n")).toMatch(/\[ALERT\] job j-1: .*possible orphan paid task/)
  })

  it("a request the content check blocked: checked before the claim, so nothing is claimed, started or saved to resend", async () => {
    contentCheck.send.mockRejectedValue(new ContentCheckBlockedError("Not allowed here."))
    const s = service()
    const before = structuredClone(mocks.rows)
    const err = await takeAlternateRoute(RUN).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect(err).toMatchObject({ message: "Not allowed here.", routedFailure: true, deterministic: true })
    expect(s.start).not.toHaveBeenCalled()
    // No claim, so no saved default request a recovery could send.
    expect(mocks.rows).toEqual(before)
    expect(record()).toBeUndefined()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it("the route starts with the answered prompt; the saved default request carries it too, marked as the check's", async () => {
    contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "an answered prompt" }))
    const s = service()
    await takeAlternateRoute(RUN)
    expect(contentCheck.send).toHaveBeenCalledOnce()
    expect(s.start.mock.calls[0]![1]).toMatchObject({ prompt: "an answered prompt" })
    expect(record()?.fallback).toMatchObject({ body: { ...BODY, prompt: "an answered prompt" }, answered: true })
    // The job keeps its owner's input.
    expect(job().input_data).toMatchObject({ provider: "model-a" })
    expect((job().input_data as Record<string, unknown>).prompt).toBeUndefined()
  })

  it("a check that answered the request as it was saves the prepared body as it is, unmarked", async () => {
    service()
    await takeAlternateRoute(RUN)
    expect(record()?.fallback).toMatchObject({ body: BODY })
    expect(record()?.fallback).not.toHaveProperty("answered")
  })

  describe("after the check answered the prompt, every fallback sends the answered request", () => {
    const ANSWERED = { ...BODY, prompt: "an answered prompt" }
    beforeEach(() => {
      contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "an answered prompt" }))
    })

    it.each([
      ["a start refused before a task existed", { start: vi.fn(async () => { throw { created: "none", message: "busy" } }) }],
      ["a start with no answer", { start: vi.fn(async () => { throw { created: "unknown", message: "timed out" } }) }],
      ["a start with no reference", { start: vi.fn(async () => ({ taskRef: "" })) }],
      ["a task that failed", { poll: vi.fn(async () => ({ state: "failed" as const, message: "refused" })) }],
      ["a task that expired", { poll: vi.fn(async () => ({ state: "expired" as const, message: "late" })) }],
    ])("%s", async (_name, over) => {
      service(over as Partial<PluginAlternateRoutesService>)
      expect(await takeAlternateRoute(RUN)).toEqual({ defaultBody: ANSWERED })
      // Saved with the texts the check was asked: which request the answered texts belong to.
      expect(record()).toMatchObject({ state: "fell-back", fallback: { body: ANSWERED, answered: true, askedTexts: { prompt: BODY.prompt } } })
    })

    it("a claim that could not be written", async () => {
      service()
      mocks.failWrite.when = (patch) => patch.provider_task_id === ALTERNATE_ROUTE_CLAIM_REF
      expect(await takeAlternateRoute(RUN)).toEqual({ defaultBody: ANSWERED })
    })

    const fellBack = (fallback: Record<string, unknown>) => {
      job().input_data = { [ALTERNATE_ROUTE_KEY]: { state: "fell-back", at: 1, reason: "failed", fallback: { taskModel: "vendor/model-a", modelKey: "model-a", ...fallback } } }
    }
    const SAVED = { body: { ...ANSWERED, reference_image_urls: ["https://media.example/jobs/j-1/earlier-process.jpg"] }, answered: true, askedTexts: { prompt: BODY.prompt } }

    it("the same job picked up again after its fallback: the request prepared now, with the answered texts; not checked again", async () => {
      const s = service()
      fellBack(SAVED)
      // The re-pick prepared its own media: they go, not the ones the earlier process saved.
      expect(await takeAlternateRoute(RUN)).toEqual({ defaultBody: ANSWERED })
      expect(contentCheck.send).not.toHaveBeenCalled()
      expect(s.start).not.toHaveBeenCalled()
    })

    describe("a later send of the job after its fallback (a rewrite of the request the default provider refused)", () => {
      const SEND_2 = { ...RUN, body: { ...BODY, prompt: "a rewritten prompt" }, reconcileOpts: { routeJob: { ...RUN.reconcileOpts.routeJob, send: 2 } } }

      it("is checked as its own request and sent as the check answers it, never the earlier send's saved request", async () => {
        const s = service()
        fellBack(SAVED)
        contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "the rewrite, answered" }))
        expect(await takeAlternateRoute(SEND_2)).toEqual({ defaultBody: { ...BODY, prompt: "the rewrite, answered" } })
        expect(contentCheck.send).toHaveBeenCalledOnce()
        expect((contentCheck.send.mock.calls[0]![1] as Record<string, unknown>).prompt).toBe("a rewritten prompt")
        expect(s.start).not.toHaveBeenCalled()
      })

      it("a check that keeps its texts: its own request goes (it was checked)", async () => {
        service()
        fellBack(SAVED)
        contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => input)
        expect(await takeAlternateRoute(SEND_2)).toBeNull()
        expect(contentCheck.send).toHaveBeenCalledOnce()
      })

      it("a check that blocks it: the block's own end, nothing sent", async () => {
        service()
        fellBack(SAVED)
        contentCheck.send.mockRejectedValue(new ContentCheckBlockedError("Not allowed here."))
        await expect(takeAlternateRoute(SEND_2)).rejects.toMatchObject({ message: "Not allowed here.", routedFailure: true })
      })

      it("a request the check cannot read (not one the route takes) of a job whose texts it answered: failed and refunded on the job's own record, the check's record not asked", async () => {
        service()
        fellBack(SAVED)
        const send = { ...SEND_2, provider: "seedance-2", body: { ...SEND_2.body, unknown_setting: 1 } }
        const err = await takeAlternateRoute(send).catch((e: unknown) => e)
        expect(err).toMatchObject({ deterministic: true, routedFailure: true })
        expect(contentCheck.send).not.toHaveBeenCalled()
        expect(replaced.asked).toEqual([])
        // A fallback whose check kept the job's texts, and no record of an answer: its request goes as it is.
        fellBack({ body: BODY })
        expect(await takeAlternateRoute(send)).toBeNull()
        expect(replaced.asked).toEqual(["j-1"])
        // The same, with the check's record of an answer (another process's): failed and refunded.
        replaced.jobs.add("j-1")
        await expect(takeAlternateRoute(send)).rejects.toMatchObject({ deterministic: true, routedFailure: true })
      })

      it("after a fallback whose check kept the job's texts: its own request, as before (nothing checked)", async () => {
        service()
        fellBack({ body: BODY })
        expect(await takeAlternateRoute(SEND_2)).toBeNull()
        expect(contentCheck.send).not.toHaveBeenCalled()
      })
    })
  })

  it("a start rejection without the contract's shape is read as no answer", async () => {
    service({ start: vi.fn(async () => { throw new Error("socket hang up") }) })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expectFellBack("start-unanswered")
    expect(errorSpy).toHaveBeenCalled()
  })

  it("start resolved without a reference: null, with an alert", async () => {
    service({ start: vi.fn(async () => ({ taskRef: "" })) })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expectFellBack("start-without-reference")
    expect(errorSpy).toHaveBeenCalled()
  })

  it.each(["failed", "expired"] as const)("the task %s (not charged): null", async (state) => {
    service({ poll: vi.fn(async () => ({ state, message: "refused" })) })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expectFellBack(state)
    expect(record()).toMatchObject({ taskRef: "task-9" })
  })

  it("a job that already fell back takes the default request at once", async () => {
    const s = service()
    job().input_data = { [ALTERNATE_ROUTE_KEY]: { state: "fell-back", at: 1, reason: "failed" } }
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expect(s.accepts).not.toHaveBeenCalled()
    expect(s.start).not.toHaveBeenCalled()
  })

  it("another kind's task on the row is not this route's: null, nothing started", async () => {
    const s = service()
    Object.assign(job(), { provider_kind: "kie-standard", provider_task_id: "default-1" })
    expect(await takeAlternateRoute(RUN)).toBeNull()
    expect(s.start).not.toHaveBeenCalled()
  })
})

describe("never falls back while the task may still run", () => {
  it("still running when the budget runs out: pending, the reference kept", async () => {
    vi.useFakeTimers()
    service({ poll: vi.fn(async () => ({ state: "running" as const })) })
    const p = takeAlternateRoute(RUN)
    const settled = expect(p).rejects.toBeInstanceOf(AlternateRoutePendingError)
    await vi.advanceTimersByTimeAsync(ALTERNATE_ROUTE_BUDGET_MS + 60_000)
    await settled
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
    expect(record()?.state).toBe("running")
  })

  it("a status this process cannot read, again and again: pending after a few reads", async () => {
    vi.useFakeTimers()
    const poll = vi.fn(async () => ({ state: "unreadable" as const }))
    service({ poll })
    const p = takeAlternateRoute(RUN)
    const settled = expect(p).rejects.toBeInstanceOf(AlternateRoutePendingError)
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await settled
    expect(poll).toHaveBeenCalledTimes(ALTERNATE_ROUTE_MAX_UNREADABLE_READS)
    expect(job().provider_task_id).toBe("alt:task-9")
  })

  it("an unreadable read right after the start that then reads done: delivered", async () => {
    vi.useFakeTimers()
    const poll = vi.fn()
      .mockResolvedValueOnce({ state: "unreadable" })
      .mockResolvedValueOnce({ state: "unreadable" })
      .mockResolvedValueOnce({ state: "done", resultUrl: "https://out.example/v.mp4" })
    service({ poll })
    const p = takeAlternateRoute(RUN)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(((await p) as ProviderResult | null)?.routedVia).toBe("route-1")
  })

  it("done without a result file (charged): never falls back; one alert; left to the recovery at the budget", async () => {
    vi.useFakeTimers()
    const poll = vi.fn(async () => ({ state: "done" as const, resultUrl: "" }))
    service({ poll })
    const p = takeAlternateRoute(RUN)
    const settled = expect(p).rejects.toBeInstanceOf(AlternateRoutePendingError)
    await vi.advanceTimersByTimeAsync(ALTERNATE_ROUTE_BUDGET_MS + 60_000)
    await settled
    expect(poll.mock.calls.length).toBeGreaterThan(2)
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
    expect(typeof record()?.doneWithoutResultAt).toBe("number")
    expect(errorSpy.mock.calls.filter((c: unknown[]) => String(c[0]).includes("without a result file"))).toHaveLength(1)
  })

  it("a recovery's resend claimed the row while the worker read the task: the worker's fallback misses, the default request is not sent twice", async () => {
    service({
      poll: vi.fn(async () => {
        // What the recovery's resend claim writes: a fresh token and the record.
        job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000001"
        job().input_data = { ...(job().input_data as Record<string, unknown>), [ALTERNATE_ROUTE_KEY]: { ...record(), state: "resubmitting", at: Date.now() } }
        return { state: "failed" as const, message: "refused" }
      }),
    })
    await expect(takeAlternateRoute(RUN)).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(job().provider_task_id).toMatch(/^alt:resending:/)
    expect(record()?.state).toBe("resubmitting")
  })

  it("the fallback write also loses on a record that says a resend is in progress, whatever the task id", async () => {
    service({
      poll: vi.fn(async () => {
        job().input_data = { ...(job().input_data as Record<string, unknown>), [ALTERNATE_ROUTE_KEY]: { ...record(), state: "resubmitting", at: Date.now() } }
        return { state: "failed" as const, message: "refused" }
      }),
    })
    await expect(takeAlternateRoute(RUN)).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(job().provider_task_id).toBe("alt:task-9")
  })

  it("an unsaved reference whose row a resend took: the save misses, the task is alerted as an orphan, the route stops", async () => {
    vi.useFakeTimers()
    mocks.failWrite.when = savesReference
    const poll = vi.fn(async () => {
      mocks.failWrite.when = undefined
      job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000002"
      return { state: "running" as const }
    })
    service({ poll })
    const p = takeAlternateRoute(RUN)
    const settled = expect(p).rejects.toBeInstanceOf(AlternateRoutePendingError)
    await vi.advanceTimersByTimeAsync(60_000)
    await settled
    expect(poll).toHaveBeenCalledTimes(1)
    expect(job().provider_task_id).toMatch(/^alt:resending:/)
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n")).toMatch(/\[ALERT\] job j-1: .*task task-9/)
  })

  it("status reads that keep failing: pending", async () => {
    vi.useFakeTimers()
    service({ poll: vi.fn(async () => { throw new Error("read timeout") }) })
    const p = takeAlternateRoute(RUN)
    const settled = expect(p).rejects.toBeInstanceOf(AlternateRoutePendingError)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await settled
    expect(job().provider_task_id).toBe("alt:task-9")
  })

  it("a fallback whose write does not land (the row moved): pending, never the default request", async () => {
    service({
      poll: vi.fn(async () => {
        job().provider_task_id = "default-7"
        job().provider_kind = "kie-standard"
        return { state: "failed" as const, message: "refused" }
      }),
    })
    await expect(takeAlternateRoute(RUN)).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(job().provider_task_id).toBe("default-7")
  })

  it("this route's reference already on the row: read, never started again", async () => {
    const s = service()
    Object.assign(job(), {
      provider_kind: "alternate-route",
      provider_task_id: "alt:task-3",
      input_data: { [ALTERNATE_ROUTE_KEY]: { state: "running", at: 1, routeId: "route-1", taskRef: "task-3", fallback: { taskModel: "vendor/model-a", modelKey: "model-a", body: BODY } } },
    })
    expect(((await takeAlternateRoute(RUN)) as ProviderResult | null)?.routedVia).toBe("route-1")
    expect(s.start).not.toHaveBeenCalled()
    expect(s.poll).toHaveBeenCalledWith("route-1", "task-3")
  })

  it("this route's claim with no reference: pending, never started, never the default request", async () => {
    const s = service()
    Object.assign(job(), { provider_kind: "alternate-route", provider_task_id: ALTERNATE_ROUTE_CLAIM_REF })
    await expect(takeAlternateRoute(RUN)).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(s.start).not.toHaveBeenCalled()
  })

  it("a reference that can never be saved: final (failed and refunded by the worker) instead of left for a recovery that would resend beside it", async () => {
    vi.useFakeTimers()
    mocks.failWrite.when = savesReference
    service({ poll: vi.fn(async () => ({ state: "running" as const })) })
    const p = takeAlternateRoute(RUN)
    const settled = expect(p).rejects.toMatchObject({ deterministic: true })
    await vi.advanceTimersByTimeAsync(ALTERNATE_ROUTE_BUDGET_MS + 60_000)
    await settled
    await expect(p).rejects.not.toBeInstanceOf(AlternateRoutePendingError)
    expect(errorSpy).toHaveBeenCalled()
  })

  it("the job taken (still live) while start ran: left to its holder, never failed from here", async () => {
    service({
      start: vi.fn(async () => {
        Object.assign(job(), { provider_kind: "kie-standard", provider_task_id: "default-2" })
        return { taskRef: "task-9" }
      }),
    })
    await expect(takeAlternateRoute(RUN)).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(job().provider_task_id).toBe("default-2")
  })

  it("the job ended while start ran: final, the row left as it is, with an alert", async () => {
    service({
      start: vi.fn(async () => {
        job().status = "failed"
        return { taskRef: "task-9" }
      }),
    })
    await expect(takeAlternateRoute(RUN)).rejects.toBeInstanceOf(AlternateRouteJobEndedError)
    expect(job().provider_task_id).toBe(ALTERNATE_ROUTE_CLAIM_REF)
    expect(errorSpy).toHaveBeenCalled()
  })
})

it("never changes the prepared body", async () => {
  service({ poll: vi.fn(async () => ({ state: "failed" as const, message: "x" })) })
  const body = structuredClone(BODY) as Record<string, unknown>
  const before = JSON.stringify(body)
  await takeAlternateRoute({ ...RUN, body })
  expect(JSON.stringify(body)).toBe(before)
})

describe("the default body carrying the texts the check answered (defaultBodyAnswered)", () => {
  const asked = alternateRouteRequestOf(BODY, { jobId: "j-1", jobType: "text-to-video", model: "model-a", parent: null })!

  it("every text the route's check reads has the body key it is read from", () => {
    expect(Object.keys(ROUTE_TEXT_BODY_KEYS).sort()).toEqual([...(ROUTE_VIDEO_REQUEST_FIELDS.texts ?? [])].sort())
  })

  // What makes putting an answered text back in its key sound: the request reads each text straight
  // from that key, as it is. A mapper that trimmed, cut or rewrote a text would fail here.
  it.each([
    ["spaces at both ends", "  a calm sea  "],
    ["line breaks and tabs", "first line\n\tsecond line\r\n"],
    ["a pair of surrogates", "a kite \u{1F98A} at dusk"],
    ["combining marks", "cafe\u0301 au lait"],
    ["an empty text", ""],
  ])("the request reads the prompt key as it is (%s)", (_label, text) => {
    const req = alternateRouteRequestOf({ ...BODY, prompt: text }, { jobId: "j-1", jobType: "text-to-video", model: "model-a", parent: null })
    for (const [field, key] of Object.entries(ROUTE_TEXT_BODY_KEYS)) {
      expect(req?.[field as keyof typeof ROUTE_TEXT_BODY_KEYS]).toBe(({ ...BODY, prompt: text } as Record<string, unknown>)[key])
    }
  })

  it("the body itself when no text was answered", () => {
    expect(defaultBodyAnswered(BODY, asked)).toBe(BODY)
    expect(defaultBodyAnswered(BODY, { ...asked })).toBe(BODY)
  })

  it("the answered prompt in the prompt key, every other key as it was, the body never changed; read back as the answer", () => {
    const out = defaultBodyAnswered(BODY, { ...asked, prompt: "an answered prompt" })
    expect(out).toEqual({ ...BODY, prompt: "an answered prompt" })
    expect(BODY.prompt).toBe("Swap the shirt in @video_1 for the one in @image_1")
    expect(alternateRouteRequestOf(out, { jobId: "j-1", jobType: "text-to-video", model: "model-a", parent: null })).toEqual({ ...asked, prompt: "an answered prompt" })
  })
})

describe("a re-pick carries the answered texts only onto the request the check was asked (answeredTextsOnto)", () => {
  const ANSWERED_BODY = { ...BODY, prompt: "an answered prompt" }
  const saved = { taskModel: "kie-model-a", modelKey: "model-a", body: ANSWERED_BODY, answered: true as const, askedTexts: routeTextsOf(BODY) }

  it("the same texts as asked: the body prepared now, with the answered texts", () => {
    const fresh = { ...BODY, image_urls: ["https://example.test/fresh.png"] }
    expect(answeredTextsOnto(fresh, saved)).toEqual({ ...fresh, prompt: "an answered prompt" })
  })

  it("other texts (a later send of the job): null, so the request is checked as its own", () => {
    expect(answeredTextsOnto({ ...BODY, prompt: "a rewritten prompt" }, saved)).toBeNull()
  })

  it("no answered texts saved, or no asked texts with them: null", () => {
    expect(answeredTextsOnto(BODY, { ...saved, answered: undefined })).toBeNull()
    expect(answeredTextsOnto(BODY, { taskModel: "kie-model-a", modelKey: "model-a", body: ANSWERED_BODY, answered: true })).toBeNull()
    expect(answeredTextsOnto(BODY, undefined)).toBeNull()
  })
})
