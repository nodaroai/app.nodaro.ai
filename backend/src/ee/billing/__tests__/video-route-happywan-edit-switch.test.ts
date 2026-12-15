// @test-units-by-name it names only HappyWan and Seedance price ids, never a node unit
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The switch of an edit on HappyWan / HappyWan Prime (`video_route_task_types`,
 * `routeSwitchableTaskTypes` in @nodaro/render-rules): every reader that keeps
 * a request off the route by its task type asks it, through
 * `routeTaskTypeSwitchesHere` (lib/video-route-task-type-switches.ts), which
 * reads `videoRouteTakesTaskTypeHere`:
 *  - admission, and the consult it runs (`decideVideoRoute`);
 *  - the platform's price;
 *  - the quote (`/v1/quote`), a plugin's hold quote and the editor's
 *    reference-video estimate;
 *  - the workflow estimates (the price table's routed node, `estimateRoutedNode`
 *    where the route is loaded, `listedRoutedNode` where it is not), with the
 *    switches read once where the table is made (`getChargedPriceTable`);
 *  - the hidden choices;
 *  - the default-run gate.
 * With no row (and with a row naming another environment only) each answers
 * exactly as before the switch existed: the edit is held on the default
 * provider. With a row naming this environment for one model's edit, that
 * edit is the route's and the other model's is not. A Seedance reference run
 * and a HappyWan reference run answer the same in every case.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))
vi.mock("@/lib/app-settings.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/app-settings.js")>()),
  getAppSettings: async () => h.settings,
  invalidateSettingsCache: () => {},
  settingsReadFailed: () => false,
}))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
// The job row (admission's and the platform's read); every other table reads empty (the static prices).
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
      chain.maybeSingle = async () => (table === "jobs" ? { data: h.job, error: null } : { data: null, error: null })
      chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
      chain.update = (row: Record<string, unknown>) => {
        if (table === "jobs" && row.input_data && h.job) h.job = { ...h.job, input_data: row.input_data }
        return { eq: async () => ({ error: null }) }
      }
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/ref-video-probe.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/ref-video-probe.js")>()),
  probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 10),
}))
// An uploaded clip's length, as the workflow estimate reads it: every clip here is 10 s.
vi.mock("../../../providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async () => 10,
}))

const { admitRoutedVideo, quoteRoutedVideo, routedRefVideoHoldQuote, routedRefVideoEstimate } = await import("../video-route-admission.js")
const { admitPlatformRoute, _resetPlatformRouteServedForTests } = await import("../video-route-platform.js")
const { __forgetUploadClipLengths } = await import("../upload-clip-lengths.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { _resetRouteChoicesForTests, routeChoicesNow } = await import("../../../lib/route-choices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { defaultRunVerdict } = await import("../../../lib/default-run-gate.js")
const { VIDEO_ROUTE_TASK_TYPES_KEY } = await import("../../../lib/video-route-task-types.js")
const { buildWan3Request } = await import("../../../providers/kie/wan-3.js")
const { happywanRoutedBody } = await import("../../../providers/kie/routed-bodies.js")
const { creditsToUsd } = await import("@nodaro/shared/credits")
const { CreditsService, getChargedPriceTable } = await import("../credits.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
const { stampSeedanceReferenceTaskType } = await import("../../../lib/seedance-task-type-stamp.js")

const JOB = "33333333-3333-4333-8333-333333333333"
const CLIP = "https://cdn.example/source-10s.mp4"
const MODELS = ["happywan", "happywan-prime"] as const
const HERE = "staging"
const perSecondUsd = creditsToUsd(60)
/** Every request the route was asked to quote, as it was asked. */
const asks: Array<Record<string, unknown>> = []
const platformRoute = vi.fn((_ask: unknown) => null)
const defaultRunAllowed = vi.fn((_ask: unknown) => false)
/** What the route says it cannot serve; nothing by default, so a routed edit is not refused as hidden. */
let routeChoices: (model: string) => unknown = () => null

function loadRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      capable: (model: string) => model.startsWith("happywan") || model.startsWith("seedance"),
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [...MODELS, "seedance-2-5"].flatMap((m) => Array.from({ length: 14 }, (_, i) => ({ id: `${m}:${i + 2}s:720p`, usd: perSecondUsd * (i + 2) }))),
      quote: (req: { outputSec?: number; durationSec?: number; referenceVideoDurationsSec?: number[] }) => {
        asks.push(req as unknown as Record<string, unknown>)
        const billed = (req.outputSec ?? req.durationSec ?? 0) + (req.referenceVideoDurationsSec ?? []).reduce((a, b) => a + Math.ceil(b), 0)
        return { billedSeconds: billed, usd: perSecondUsd * billed }
      },
      quotePlan: (plan: { outputSec: number; referenceVideoDurationsSec: number[] }) => {
        const billed = plan.outputSec + plan.referenceVideoDurationsSec.reduce((a, b) => a + Math.ceil(b), 0)
        return { routeId: "r1", billedSeconds: billed, usd: perSecondUsd * billed }
      },
      routeChoices: (model: string) => routeChoices(model),
      platformRoute,
      defaultRunAllowed,
    } as never,
  })
}

const routedPolicy = () => ({
  ...defaultVideoRoutePolicy(),
  models: { happywan: { route: "alternate" }, "happywan-prime": { route: "alternate" }, "seedance-2-5": { route: "alternate" } },
})
type Row = Record<string, Record<string, { environments: string[] }>>
/** The settings with the switches' row (`undefined`: none saved). A new object each time: the kept row is judged by identity. */
const settingsWith = (row: Row | undefined, policy: unknown = routedPolicy()) => ({
  cost_markup_percent: 10,
  service_margin_percent: {},
  video_route_policy: policy,
  ...(row ? { [VIDEO_ROUTE_TASK_TYPES_KEY]: row } : {}),
})
const editInput = (provider: string) => ({ provider, prompt: "make it winter", referenceTaskType: "edit", referenceVideoUrls: [CLIP], duration: -1, aspectRatio: "adaptive", resolution: "720p" })
const referenceInput = (provider: string) => ({ provider, prompt: "a cat walks", duration: 10, resolution: "720p", referenceTaskType: "reference", referenceVideoUrls: [CLIP] })
const priceOf = (provider: string) => `${provider}:10s:720p`

/** The rows every "as before" case runs under: none saved, another environment only, and the other model only. */
const ROWS_OFF_FOR = (model: string): Array<[string, Row | undefined]> => [
  ["no row", undefined],
  ["a row naming another environment only", { [model]: { edit: { environments: ["production"] } } }],
  ["a row switching the other model's edit on here", { [model === "happywan" ? "happywan-prime" : "happywan"]: { edit: { environments: [HERE] } } }],
  ["a row switching a task type that is not switchable on here", { [model]: { reference: { environments: [HERE] }, generate: { environments: [HERE] } } }],
]
const onHere = (model: string): Row => ({ [model]: { edit: { environments: [HERE, "production"] } } })

beforeEach(() => {
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", HERE)
  h.settings = settingsWith(undefined)
  h.job = null
  asks.length = 0
  routeChoices = () => null
  platformRoute.mockClear()
  defaultRunAllowed.mockClear()
  __forgetUploadClipLengths()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
  _resetPlatformRouteServedForTests()
  loadRoute()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("admission", () => {
  for (const model of MODELS) {
    for (const [label, row] of ROWS_OFF_FOR(model)) {
      it(`${model}, ${label}: an edit is not admitted, the route never asked, nothing written`, async () => {
        h.settings = settingsWith(row)
        h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput(model) }
        expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })).toBeNull()
        expect(asks).toEqual([])
        expect(h.job.input_data).toEqual(editInput(model))
      })
    }

    it(`${model}, its edit switched on here: admitted and held at the route's quote, the route asked about an edit`, async () => {
      h.settings = settingsWith(onHere(model))
      h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput(model) }
      const held = await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })
      expect(held).not.toBeNull()
      expect(held!.holdCredits).toBeGreaterThan(0)
      expect(held!.stamp).toMatchObject({ route: "alternate", model, env: HERE })
      expect(asks).toHaveLength(1)
      // The edit's output is its source's measured length.
      expect(asks[0]).toMatchObject({ model, referenceTaskType: "edit", outputSec: 10 })
      // The quote prices the same request at the same figure.
      expect(await quoteRoutedVideo({ priceId: priceOf(model), jobType: "text-to-video", input: editInput(model) })).toBe(held!.holdCredits)
    })
  }

  it("HappyWan's edit switched on here leaves Prime's on the default provider", async () => {
    h.settings = settingsWith(onHere("happywan"))
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput("happywan-prime") }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf("happywan-prime") })).toBeNull()
    expect(await quoteRoutedVideo({ priceId: priceOf("happywan-prime"), jobType: "text-to-video", input: editInput("happywan-prime") })).toBeNull()
    expect(asks).toEqual([])
  })

  it("a process that names no environment takes no edit, whatever the row lists", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
    h.settings = settingsWith({ happywan: { edit: { environments: ["local", HERE, "production"] } } })
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput("happywan") }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf("happywan") })).toBeNull()
    expect(asks).toEqual([])
  })

  it("a switched-on edit the route says it cannot serve is refused as a hidden choice, as any hidden choice is", async () => {
    routeChoices = (model) => (model === "happywan" ? { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"] } } : null)
    h.settings = settingsWith(onHere("happywan"))
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput("happywan") }
    await expect(admitRoutedVideo({ jobId: JOB, priceId: priceOf("happywan") })).rejects.toMatchObject({ reason: expect.any(String) })
    expect(asks).toEqual([])
  })
})

describe("the price of a run that declares no switchable type is the same whatever the row says", () => {
  const rows: Array<[string, Row | undefined]> = [
    ["no row", undefined],
    ["both edits switched on here", { ...onHere("happywan"), ...onHere("happywan-prime") }],
  ]
  for (const [provider, input] of [["seedance-2-5", referenceInput("seedance-2-5")], ["happywan", referenceInput("happywan")], ["happywan-prime", referenceInput("happywan-prime")]] as const) {
    it(`${provider}, a reference run: admitted, quoted and estimated at one figure in every case`, async () => {
      const seen: unknown[] = []
      for (const [, row] of rows) {
        h.settings = settingsWith(row)
        h.job = { job_type: "text-to-video", parent_job_id: null, input_data: input }
        const held = await admitRoutedVideo({ jobId: JOB, priceId: priceOf(provider) })
        const quote = await quoteRoutedVideo({ priceId: priceOf(provider), jobType: "text-to-video", input })
        const base = { provider, resolution: "720p", duration: 10, routeService: "text-to-video", referenceTaskType: "reference" }
        const hold = await routedRefVideoHoldQuote({ ...base, durationsSec: [10] })
        const estimate = await routedRefVideoEstimate({ ...base, durationsSec: [10], unknownClips: 0 })
        seen.push({ held: held?.holdCredits, stamp: held?.stamp.route, quote, hold, estimate })
      }
      expect(seen[0]).toMatchObject({ stamp: "alternate" })
      expect(seen[1]).toEqual(seen[0])
    })
  }
})

describe("the platform's price", () => {
  const heldCredits = 1000
  for (const model of MODELS) {
    for (const [label, row] of ROWS_OFF_FOR(model)) {
      it(`${model}, ${label}: never asks the route about an edit`, async () => {
        h.settings = settingsWith(row, defaultVideoRoutePolicy())
        h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: editInput(model) }
        expect(await admitPlatformRoute({ jobId: JOB, priceId: priceOf(model), heldCredits })).toBeNull()
        expect(platformRoute).not.toHaveBeenCalled()
      })
    }

    it(`${model}, its edit switched on here: asks the route about the edit`, async () => {
      h.settings = settingsWith(onHere(model), defaultVideoRoutePolicy())
      h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: editInput(model) }
      await admitPlatformRoute({ jobId: JOB, priceId: priceOf(model), heldCredits })
      expect(platformRoute).toHaveBeenCalledTimes(1)
      expect(platformRoute.mock.calls[0]![0]).toMatchObject({ request: { model, referenceTaskType: "edit" } })
    })
  }

  it("a Seedance and a HappyWan reference run are asked with no row and with both edits switched on", async () => {
    for (const row of [undefined, { ...onHere("happywan"), ...onHere("happywan-prime") }]) {
      for (const provider of ["seedance-2-5", "happywan"]) {
        platformRoute.mockClear()
        _resetPlatformRouteServedForTests()
        h.settings = settingsWith(row, defaultVideoRoutePolicy())
        h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: referenceInput(provider) }
        await admitPlatformRoute({ jobId: JOB, priceId: priceOf(provider), heldCredits })
        expect(platformRoute, `${provider} ${row ? "on" : "none"}`).toHaveBeenCalledTimes(1)
      }
    }
  })
})

describe("a plugin's hold quote and the editor's reference-video estimate", () => {
  const base = (model: string) => ({ provider: model, resolution: "720p", duration: -1, routeService: "text-to-video", referenceTaskType: "edit" })
  for (const model of MODELS) {
    for (const [label, row] of ROWS_OFF_FOR(model)) {
      it(`${model}, ${label}: null for an edit (the default price stands), an unread clip included`, async () => {
        h.settings = settingsWith(row)
        expect(await routedRefVideoHoldQuote({ ...base(model), durationsSec: [10] })).toBeNull()
        expect(await routedRefVideoHoldQuote({ ...base(model), durationsSec: [null] })).toBeNull()
        expect(await routedRefVideoEstimate({ ...base(model), durationsSec: [10], unknownClips: 0 })).toBeNull()
      })
    }

    it(`${model}, its edit switched on here: the route's figure, and an unread clip refused as on the route`, async () => {
      h.settings = settingsWith(onHere(model))
      const hold = await routedRefVideoHoldQuote({ ...base(model), durationsSec: [10] })
      expect(hold?.hold).toBeGreaterThan(0)
      const estimate = await routedRefVideoEstimate({ ...base(model), durationsSec: [10], unknownClips: 0 })
      expect(estimate?.credits).toBe(hold!.hold)
      await expect(routedRefVideoHoldQuote({ ...base(model), durationsSec: [null] })).rejects.toMatchObject({ reason: "reference_unreadable" })
    })
  }
})

describe("the hidden choices", () => {
  const hiding = (model: string) => (model.startsWith("happywan") || model.startsWith("seedance") ? { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"], resolution: ["1080p"] } } : null)

  for (const model of MODELS) {
    for (const [label, row] of ROWS_OFF_FOR(model)) {
      it(`${model}, ${label}: the route's answer cannot hide an edit the route does not take`, async () => {
        routeChoices = hiding
        h.settings = settingsWith(row)
        const view = await routeChoicesNow()
        expect(view.hiddenFor(model)).toEqual({ resolution: ["1080p"] })
        expect(view.hiddenFor("seedance-2-5")).toEqual({ referenceTaskType: ["edit"], mode: ["v2v"], resolution: ["1080p"] })
      })
    }

    it(`${model}, its edit switched on here: the route's answer hides the edit and its mode, from the route service and from the published answers`, async () => {
      routeChoices = hiding
      h.settings = settingsWith(onHere(model))
      const other = model === "happywan" ? "happywan-prime" : "happywan"
      const fromService = await routeChoicesNow()
      expect(fromService.hiddenFor(model)).toEqual({ referenceTaskType: ["edit"], mode: ["v2v"], resolution: ["1080p"] })
      expect(fromService.hiddenFor(other)).toEqual({ resolution: ["1080p"] })
      // A process without the plugins reads its environment's published answers.
      _resetPluginServicesForTests()
      h.settings = { ...settingsWith(onHere(model)), video_route_listing: { [HERE]: { choices: { [model]: hiding(model), [other]: hiding(other) } } } }
      const published = await routeChoicesNow()
      expect(published.hiddenFor(model)).toEqual({ referenceTaskType: ["edit"], mode: ["v2v"], resolution: ["1080p"] })
      expect(published.hiddenFor(other)).toEqual({ resolution: ["1080p"] })
    })
  }
})

describe("the default-run gate", () => {
  const bodyOf = (model: string, referenceTaskType: "edit" | "reference") => {
    const built = buildWan3Request({
      modelKey: model, prompt: "make it winter", durationSec: referenceTaskType === "edit" ? -1 : 5, resolution: "720p",
      aspectRatio: "adaptive", referenceVideoUrls: [CLIP], referenceTaskType,
    })
    return happywanRoutedBody(built.input)
  }
  const sendOf = (provider: string, body: Record<string, unknown>) => ({ provider, body, reconcileOpts: undefined })

  for (const model of MODELS) {
    for (const [label, row] of ROWS_OFF_FOR(model)) {
      it(`${model}, ${label}: never asks the route about an edit`, async () => {
        h.settings = settingsWith(row)
        const send = sendOf(model, bodyOf(model, "edit"))
        expect(send.body.omni_reference_task_type).toBe("edit")
        await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
        expect(defaultRunAllowed).not.toHaveBeenCalled()
      })
    }

    it(`${model}, its edit switched on here: asks the route whether the edit may run on the default provider`, async () => {
      h.settings = settingsWith(onHere(model))
      await expect(defaultRunVerdict(sendOf(model, bodyOf(model, "edit")))).resolves.toBe("closed")
      expect(defaultRunAllowed).toHaveBeenCalledTimes(1)
    })
  }

  it("a Seedance and a HappyWan reference send are asked with no row and with both edits switched on", async () => {
    for (const row of [undefined, { ...onHere("happywan"), ...onHere("happywan-prime") }]) {
      h.settings = settingsWith(row)
      defaultRunAllowed.mockClear()
      await expect(defaultRunVerdict(sendOf("seedance-2-5", { omni_reference_task_type: "reference" }))).resolves.toBe("closed")
      await expect(defaultRunVerdict(sendOf("happywan", bodyOf("happywan", "reference")))).resolves.toBe("closed")
      expect(defaultRunAllowed).toHaveBeenCalledTimes(2)
    }
  })
})

describe("the workflow estimates", () => {
  const frames = { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false }
  const clip = { id: "clip", type: "upload-video", data: { url: CLIP } }
  const gvData = (provider: string) => ({ provider, duration: 10, resolution: "720p", prompt: "a cat walks", referenceTaskType: "edit" })
  const gv = (provider: string) => ({ id: "gv", type: "generate-video", data: gvData(provider) })
  const into = { source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }
  const v2v = (provider: string) => ({ id: "v2v", type: "video-to-video", data: { provider, prompt: "make it winter", v2vResolution: "720p" } })
  const wire = { source: "clip", target: "v2v", sourceHandle: "video", targetHandle: "video" }
  const nodeArgs = (run: NonNullable<ReturnType<typeof videoNodeRunOf>>, priceId: string) => ({ run, priceId, clipsSec: [10], unknownClips: 0, imageRefCount: 0, audioRefCount: 0 })
  /** The listing a process without the route reads (its environment's published copy). */
  const listing = () => ({ [HERE]: { v2: true, capable: [...MODELS], pricesUsd: { [priceOf("happywan")]: perSecondUsd * 10, [priceOf("happywan-prime")]: perSecondUsd * 10 }, at: "2026-12-14T00:00:00Z" } })

  /** A node's edit with its 10 s clip wired (a Generate Video node set to Edit, or Video to Video): what that run's admission holds (null: the default's). */
  async function heldFor(model: string, nodeType: "generate-video" | "video-to-video" = "generate-video"): Promise<number | null> {
    const run = videoNodeRunOf(nodeType, nodeType === "generate-video" ? gvData(model) : { provider: model, v2vResolution: "720p" }, frames)!
    h.job = { job_type: run.jobType, parent_job_id: null, input_data: stampSeedanceReferenceTaskType({ ...run.levers, prompt: "a cat walks", referenceVideoUrls: [CLIP] }, [10]) }
    return (await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) }))?.holdCredits ?? null
  }
  /** The two workflows' estimates with nothing routed (the default prices). */
  async function plain(model: string): Promise<{ gv: number; v2v: number }> {
    const saved = h.settings
    h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
    const out = { gv: await CreditsService.estimateWorkflowCredits([clip, gv(model)], [into]), v2v: await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire]) }
    h.settings = saved
    return out
  }

  for (const model of MODELS) {
    for (const [label, row] of ROWS_OFF_FOR(model)) {
      it(`${model}, ${label}: an edit is estimated exactly as with nothing routed, with the route loaded and without`, async () => {
        const before = await plain(model)
        expect(before.gv).toBeGreaterThan(0)
        h.settings = settingsWith(row)
        expect(await heldFor(model)).toBeNull()
        expect(await CreditsService.estimateWorkflowCredits([clip, gv(model)], [into])).toBe(before.gv)
        expect(await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire])).toBe(before.v2v)
        const edit = videoNodeRunOf("video-to-video", { provider: model, v2vResolution: "720p" }, frames)!
        expect((await getChargedPriceTable()).routedNode?.(nodeArgs(edit, priceOf(model)))).toEqual({ kind: "default" })
        // No route loaded here: the published listing.
        _resetPluginServicesForTests()
        h.settings = { ...settingsWith(row), video_route_listing: listing() }
        expect(await CreditsService.estimateWorkflowCredits([clip, gv(model)], [into])).toBe(before.gv)
        expect(await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire])).toBe(before.v2v)
        expect((await getChargedPriceTable()).routedNode?.(nodeArgs(edit, priceOf(model)))).toEqual({ kind: "default" })
      })
    }

    it(`${model}, its edit switched on here: the workflow estimate is what admission holds; without the route, the listing`, async () => {
      const before = await plain(model)
      h.settings = settingsWith(onHere(model))
      const held = await heldFor(model)
      expect(held).not.toBeNull()
      expect(held).not.toBe(before.gv)
      expect(await CreditsService.estimateWorkflowCredits([clip, gv(model)], [into])).toBe(held)
      // The Video to Video edit lane: its estimate is its own run's hold too.
      const heldV2v = await heldFor(model, "video-to-video")
      expect(heldV2v).not.toBeNull()
      expect(heldV2v).not.toBe(before.v2v)
      expect(await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire])).toBe(heldV2v)
      const edit = videoNodeRunOf("video-to-video", { provider: model, v2vResolution: "720p" }, frames)!
      expect((await getChargedPriceTable()).routedNode?.(nodeArgs(edit, priceOf(model)))).toMatchObject({ kind: "route" })
      // The other model's edit stays the default's.
      const other = model === "happywan" ? "happywan-prime" : "happywan"
      expect(await CreditsService.estimateWorkflowCredits([clip, gv(other)], [into])).toBe((await plain(other)).gv)
      // No route loaded here: the listing, the safe figure, as for any routed run.
      _resetPluginServicesForTests()
      h.settings = { ...settingsWith(onHere(model)), video_route_listing: listing() }
      expect((await getChargedPriceTable()).routedNode?.(nodeArgs(edit, priceOf(model)))).toEqual({ kind: "listed" })
    })
  }

  it("a Seedance and a HappyWan reference run are estimated alike with no row and with both edits switched on", async () => {
    const seen: number[][] = []
    for (const row of [undefined, { ...onHere("happywan"), ...onHere("happywan-prime") }]) {
      h.settings = settingsWith(row)
      const figures: number[] = []
      for (const provider of ["seedance-2-5", "happywan", "happywan-prime"]) {
        const ref = { id: "gv", type: "generate-video", data: { provider, duration: 10, resolution: "720p", prompt: "a cat walks", referenceTaskType: "reference" } }
        figures.push(await CreditsService.estimateWorkflowCredits([clip, ref], [into]))
      }
      seen.push(figures)
    }
    expect(seen[1]).toEqual(seen[0])
  })
})
