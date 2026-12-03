// @test-units-by-name it names only Seedance price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A request that makes a choice its model is not offered right now
 * (lib/route-choices.ts) is refused at admission, before anything is held, on
 * whichever route the run would take — and by `/v1/quote`'s pricing of the same
 * request — with `route_cannot_take_request` / `choice_not_offered`, naming the
 * choice. Never changed to another value. With no route service, a service
 * that says nothing, or a model the route does not take exclusively (the
 * policy keeping it on the default route), admission is exactly what it was:
 * null, and nothing read.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
  reads: 0,
  updates: [] as Record<string, unknown>[],
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: async () => {} }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
const loopback = vi.hoisted(() => ({ calls: [] as string[], answer: { status: 200, body: { admitted: null } as unknown } }))
vi.mock("@/services/workflow-engine/loopback-fetch.js", () => ({
  loopbackFetch: async (url: string) => {
    loopback.calls.push(url)
    return { status: loopback.answer.status, ok: loopback.answer.status < 400, json: async () => loopback.answer.body }
  },
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      h.reads++
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: table === "jobs" ? h.job : null, error: null }),
        update: (row: Record<string, unknown>) => {
          h.updates.push({ table, ...row })
          return { eq: async () => ({ error: null }) }
        },
      }
      return chain
    },
  },
}))

const { admitRoutedVideo, admitRoutedVideoAnywhere, quoteRoutedVideo } = await import("../video-route-admission.js")
const { getRuntimeEnv } = await import("../../../lib/runtime-env.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { routeRefusalBody, routeRefusalFromBody } = await import("../../../lib/video-route-refusal.js")

const JOB = "11111111-1111-4111-8111-111111111111"

function serviceWith(routeChoices?: (model: string) => unknown) {
  return {
    accepts: () => null,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    ...(routeChoices ? { routeChoices } : {}),
  }
}
const EXCLUSIVE_1080 = (m: string) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { resolution: ["1080p"], sound: [true], mode: ["t2v"] } } : null)

beforeEach(() => {
  h.settings = { cost_markup_percent: 0, service_margin_percent: {} }
  h.job = { job_type: "image-to-video", parent_job_id: null, input_data: { provider: "seedance-2-5", prompt: "a cat", imageUrl: "https://cdn.example/a.png", duration: 8, resolution: "1080p", generateAudio: false } }
  h.reads = 0
  h.updates = []
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
  _resetAlternateRoutePricesForTests()
})

describe("admission of a choice the model is not offered right now", () => {
  it("no route service: nothing read, nothing hidden, held as always", async () => {
    setPluginServices({})
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).resolves.toBeNull()
    expect(h.reads).toBe(0)
  })

  it("a route service that says nothing of its choices: nothing read, held as always", async () => {
    setPluginServices({ alternateRoutes: serviceWith() as never })
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).resolves.toBeNull()
    expect(h.reads).toBe(0)
  })

  it("an exclusive model: a hidden resolution is refused before anything is held, naming it", async () => {
    setPluginServices({ alternateRoutes: serviceWith(EXCLUSIVE_1080) as never })
    const err = await admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" }).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: "RouteCannotTakeRequestError", code: "route_cannot_take_request", reason: "choice_not_offered", status: 422, choice: { setting: "resolution", value: "1080p" } })
    expect((err as Error).message).toBe("The 1080p resolution isn't available for this model right now. Pick another resolution.")
    // Nothing written to the job, nothing held: the refusal comes before every write.
    expect(h.updates).toEqual([])
    // The answer names the choice, and a loopback re-raises it with the same sentence.
    const body = routeRefusalBody(err as never)
    expect(body.error).toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } })
    expect(routeRefusalFromBody("seedance-2-5:8s:1080p", body)?.message).toBe((err as Error).message)
  })

  it("an exclusive model: a value it serves is held as always (null)", async () => {
    setPluginServices({ alternateRoutes: serviceWith(EXCLUSIVE_1080) as never })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), resolution: "720p" } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).resolves.toBeNull()
    expect(h.updates).toEqual([])
  })

  it("sound and the mode are judged on the request: sound on, and a run from words alone", async () => {
    setPluginServices({ alternateRoutes: serviceWith(EXCLUSIVE_1080) as never })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), resolution: "720p", generateAudio: true } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).rejects.toMatchObject({ choice: { setting: "sound", value: "on" } })
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, resolution: "720p", generateAudio: false } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).rejects.toMatchObject({ choice: { setting: "mode", value: "t2v" } })
  })

  it("a non-exclusive answer hides what it names too (no path can serve it); an empty one hides nothing and reads nothing", async () => {
    setPluginServices({ alternateRoutes: serviceWith(() => ({ exclusive: false, cannotServe: { resolution: ["1080p"] } })) as never })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).rejects.toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } })
    warn.mockRestore()
    _resetPluginServicesForTests()
    _resetRouteChoicesForTests()
    h.reads = 0
    setPluginServices({ alternateRoutes: serviceWith(() => ({ exclusive: false, cannotServe: null })) as never })
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).resolves.toBeNull()
    expect(h.reads).toBe(0)
  })

  describe("a model the saved policy puts on the route (route-priced)", () => {
    const routedPolicy = () => ({ ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } })
    /** A V2 route that knows every model and declines every request (its `accepts` is null). */
    const decliningRoute = (routeChoices?: (m: string) => unknown, extra: Record<string, unknown> = {}) =>
      ({ ...serviceWith(routeChoices), accepts: vi.fn(() => null), prices: () => [], capable: () => true, ...extra }) as never
    const stamped = () => h.updates.some((u) => JSON.stringify(u).includes("__videoRoute\""))

    it("not exclusive: a request the route declines runs on the default provider at the default price (no decision stored)", async () => {
      h.settings = routedPolicy()
      setPluginServices({ alternateRoutes: decliningRoute(() => ({ exclusive: false, cannotServe: { aspectRatio: ["21:9"] } })) })
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).resolves.toBeNull()
      warn.mockRestore()
      expect(stamped()).toBe(false)
      // The quote of the same request is the default price (null), not a refusal.
      await expect(quoteRoutedVideo({ priceId: "seedance-2-5:8s:1080p", jobType: "image-to-video", input: h.job!.input_data as Record<string, unknown> })).resolves.toBeNull()
    })

    it("exclusive: a hidden value is refused by name before the route is asked; another declined request is refused as before", async () => {
      h.settings = routedPolicy()
      const service = decliningRoute(() => ({ exclusive: true, cannotServe: { resolution: ["1080p"] } }))
      setPluginServices({ alternateRoutes: service })
      await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).rejects.toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } })
      expect((service as unknown as { accepts: ReturnType<typeof vi.fn> }).accepts).not.toHaveBeenCalled()
      h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), resolution: "720p" } }
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).rejects.toMatchObject({ code: "route_cannot_take_request", reason: "other" })
      warn.mockRestore()
      expect(stamped()).toBe(false)
    })

    it("a route that is unavailable is refused as today, whatever the fallback", async () => {
      h.settings = routedPolicy()
      // Knows no model (`capable` absent, `prices` lists none): the route cannot take it at all.
      setPluginServices({ alternateRoutes: decliningRoute(() => ({ exclusive: false, cannotServe: null }), { capable: undefined }) })
      const quiet = [vi.spyOn(console, "warn").mockImplementation(() => {}), vi.spyOn(console, "error").mockImplementation(() => {})]
      await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).rejects.toMatchObject({ code: "route_cannot_take_request", reason: "unavailable", status: 503 })
      quiet.forEach((s) => s.mockRestore())
    })

    it("no routeChoices member: a declined request is refused, exactly as before", async () => {
      h.settings = routedPolicy()
      setPluginServices({ alternateRoutes: decliningRoute() })
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).rejects.toMatchObject({ code: "route_cannot_take_request", reason: "other" })
      warn.mockRestore()
      expect(stamped()).toBe(false)
    })
  })

  it("a member that throws hides nothing", async () => {
    setPluginServices({ alternateRoutes: serviceWith(() => { throw new Error("no snapshot") }) as never })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).resolves.toBeNull()
    warn.mockRestore()
  })
})

describe("the orchestrator's node admission (a process with no plugins)", () => {
  beforeEach(() => {
    loopback.calls = []
    loopback.answer = { status: 200, body: { admitted: null } }
  })

  it("nothing published: never asks the API, held as always", async () => {
    await expect(admitRoutedVideoAnywhere({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).resolves.toBeNull()
    expect(loopback.calls).toEqual([])
  })

  it("a model the published copy says may hide choices: the API admits the node, and its refusal is re-raised by name", async () => {
    h.settings = { ...h.settings, video_route_listing: { [getRuntimeEnv()]: { v2: true, capable: [], pricesUsd: {}, at: "", choices: { "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["1080p"] } } } } } }
    loopback.answer = {
      status: 422,
      body: { error: { code: "route_cannot_take_request", reason: "choice_not_offered", message: "x", identifier: "seedance-2-5:8s:1080p", choice: { setting: "resolution", value: "1080p" } } },
    }
    await expect(admitRoutedVideoAnywhere({ jobId: JOB, priceId: "seedance-2-5:8s:1080p" })).rejects.toMatchObject({
      reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" }, message: "The 1080p resolution isn't available for this model right now. Pick another resolution.",
    })
    expect(loopback.calls).toHaveLength(1)
    // Another model of the same environment is never asked about.
    await expect(admitRoutedVideoAnywhere({ jobId: JOB, priceId: "seedance-2:8s:1080p" })).resolves.toBeNull()
    expect(loopback.calls).toHaveLength(1)
  })
})

describe("the quote of a choice the model is not offered right now", () => {
  it("is refused as its admission refuses it (a quote excludes it)", async () => {
    setPluginServices({ alternateRoutes: serviceWith(EXCLUSIVE_1080) as never })
    await expect(quoteRoutedVideo({ priceId: "seedance-2-5:8s:1080p", jobType: "image-to-video", input: { provider: "seedance-2-5", prompt: "a cat", imageUrl: "https://cdn.example/a.png", duration: 8, resolution: "1080p", generateAudio: false } }))
      .rejects.toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } })
    // A value it serves is quoted as always (null: the default price).
    await expect(quoteRoutedVideo({ priceId: "seedance-2-5:8s:720p", jobType: "image-to-video", input: { provider: "seedance-2-5", prompt: "a cat", imageUrl: "https://cdn.example/a.png", duration: 8, resolution: "720p", generateAudio: false } }))
      .resolves.toBeNull()
  })

  it("no route service: quoted as always", async () => {
    setPluginServices({})
    await expect(quoteRoutedVideo({ priceId: "seedance-2-5:8s:1080p", jobType: "image-to-video", input: { provider: "seedance-2-5", resolution: "1080p" } })).resolves.toBeNull()
  })
})

describe("what admission judges (the one reading every check before the run shares)", () => {
  const only = (cannotServe: Record<string, unknown>) => (m: string) => (m === "seedance-2-5" ? { exclusive: true, cannotServe } : null)

  it("a setting the job leaves unset is judged as the value the route is asked (the model's default)", async () => {
    setPluginServices({ alternateRoutes: serviceWith(only({ sound: ["on"] })) as never })
    const { generateAudio: _unset, ...input } = h.job!.input_data as Record<string, unknown>
    h.job = { ...h.job!, input_data: { ...input, resolution: "720p" } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).rejects.toMatchObject({ choice: { setting: "sound", value: "on" } })
  })

  it("an edit is judged by its mode alone: a Seedance edit at Auto length is offered and runs", async () => {
    setPluginServices({ alternateRoutes: serviceWith(only({ duration: ["auto"], aspectRatio: ["adaptive"] })) as never })
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: { provider: "seedance-2-5", prompt: "edit", duration: -1, resolution: "720p", referenceTaskType: "edit", referenceVideoUrls: ["https://cdn.example/v.mp4"] } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:15s:720p-ref" })).resolves.toBeNull()
    _resetPluginServicesForTests()
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: serviceWith(only({ mode: ["v2v"] })) as never })
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:15s:720p-ref" })).rejects.toMatchObject({ choice: { setting: "mode", value: "v2v" } })
  })

  it("a voiced run is judged by its mode alone", async () => {
    setPluginServices({ alternateRoutes: serviceWith(only({ resolution: ["720p"], sound: ["off"] })) as never })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), resolution: "720p", dialogue: [{ text: "hi" }], characterVoices: { a: "v" } } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).resolves.toBeNull()
  })

  it("a draft whose finalize size is hidden is refused up front, naming the finalize's 1080p", async () => {
    setPluginServices({ alternateRoutes: serviceWith(only({ resolution: ["1080p"] })) as never })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), draft: true, resolution: "480p" } }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:480p" })).rejects.toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } })
    // A size the draft and its finalize do not make leaves the draft offered.
    _resetPluginServicesForTests()
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: serviceWith(only({ resolution: ["720p"] })) as never })
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5:8s:480p" })).resolves.toBeNull()
  })

  it("the finalize of a route draft is refused by name where 1080p is hidden, before anything is read or held", async () => {
    setPluginServices({ alternateRoutes: serviceWith(only({ resolution: ["1080p"] })) as never })
    h.job = { job_type: "video-upscale", parent_job_id: null, input_data: { provider: "seedance-2-5-hd", taskId: "alt:route-task-1", sourceJobId: "draft-src", draftOutputSec: 8 } }
    const { routedFinalizeCredits } = await import("../video-route-admission.js")
    await expect(admitRoutedVideo({ jobId: JOB, priceId: "seedance-2-5-hd:8s" })).rejects.toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } })
    await expect(routedFinalizeCredits({ draftTaskId: "alt:route-task-1", sourceJobId: "draft-src", outputSec: 8, refVideoDurationsSec: [], creditId: "seedance-2-5-hd:8s" })).rejects.toMatchObject({ reason: "choice_not_offered" })
    expect(h.updates).toEqual([])
    // A draft the default provider made is finalized there: nothing judged.
    await expect(routedFinalizeCredits({ draftTaskId: "kie-task", sourceJobId: "draft-src", outputSec: 8, refVideoDurationsSec: [], creditId: "seedance-2-5-hd:8s" })).resolves.toBeNull()
  })
})
