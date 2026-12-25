import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Image route admission (image-route-admission.ts): a route-priced decision
 * before the hold (its quote, marked up, is the hold), a platform-priced one
 * right after it (the hold untouched), and the report after the commit. With
 * no image route member, nothing is read or written.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
  log: null as Record<string, unknown> | null,
  reads: 0,
  updates: [] as Record<string, unknown>[],
  updateFails: false,
  /** Runs right before a write lands: another writer moving the job on. */
  beforeWrite: null as null | (() => void),
  quotePricing: true,
  loopback: { ok: true, status: 200, body: {} as Record<string, unknown> } as { ok: boolean; status: number; body: Record<string, unknown> } | "throw",
  loopbackCalls: [] as Array<{ url: string; init: RequestInit }>,
  loaded: true,
}))
vi.mock("@/services/workflow-engine/loopback-fetch.js", () => ({
  loopbackFetch: async (url: string, init: RequestInit) => {
    h.loopbackCalls.push({ url, init })
    if (h.loopback === "throw") throw new Error("connection refused")
    const answer = h.loopback
    return { ok: answer.ok, status: answer.status, json: async () => answer.body }
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/config.js", async (orig) => {
  const real = await orig<typeof import("@/lib/config.js")>()
  return { ...real, config: new Proxy(real.config, { get: (t, k) => (k === "IMAGE_ROUTE_QUOTE_PRICING" ? h.quotePricing : Reflect.get(t, k)) }) }
})
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const filters: Array<(r: Record<string, unknown>) => boolean> = []
      let patch: Record<string, unknown> | null = null
      const rowOf = () => (table === "jobs" ? h.job : h.log)
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (p: Record<string, unknown>) => { patch = p; return chain },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain },
        // A JSON path (`input_data->key`) reads that key of the column.
        is: (c: string, v: unknown) => {
          const [col, key] = c.split("->") as [string, string | undefined]
          filters.push((r) => ((key === undefined ? r[col] : (r[col] as Record<string, unknown> | null | undefined)?.[key]) ?? null) === v)
          return chain
        },
        in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return chain },
        maybeSingle: async () => {
          h.reads++
          const row = rowOf()
          return { data: row && filters.every((f) => f(row)) ? { ...row } : null, error: null }
        },
        then: (resolve: (v: unknown) => void) => {
          if (!patch) return resolve({ data: [], error: null })
          if (h.updateFails) return resolve({ data: null, error: { message: "write refused" } })
          h.beforeWrite?.()
          const row = rowOf()
          const hit = table === "jobs" && row !== null && filters.every((f) => f(row))
          if (hit) {
            h.job = { ...row!, ...patch }
            h.updates.push({ table, ...patch })
          }
          resolve({ data: hit ? [{ id: row!.id }] : [], error: null })
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/private-plugins/services-registry.js", async (orig) => {
  const real = await orig<typeof import("@/lib/private-plugins/services-registry.js")>()
  return { ...real, pluginServicesLoaded: () => h.loaded }
})
// The failure and refund funnels a refusal goes through.
const funnels = vi.hoisted(() => ({
  markJobFailedDetailed: vi.fn(async (_jobId: string, _input: Record<string, unknown>) => "flipped" as "flipped" | "missed" | "error"),
  refundJobHoldsConfirmed: vi.fn(async (_jobId: string) => true),
}))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: funnels.markJobFailedDetailed }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: funnels.refundJobHoldsConfirmed }))

const {
  admitRoutedImage, admitPlatformImageRoute, admitRoutedImageAnywhere, admitPlatformImageRouteAnywhere,
  reportImageRouteSettled, imageRoutePriceIdMayRoute, imageRouteAdmissionMayAsk, platformImageRouteMayAsk, platformImageRouteWanted, _resetImageRouteServedForTests,
  IMAGE_ROUTE_ADMIT_DEADLINE_MS, IMAGE_ROUTE_LOOPBACK_TIMEOUT_MS, IMAGE_ROUTE_UNSERVED_TTL_MS, IMAGE_ROUTE_REFUSAL_REASONS,
} = await import("../image-route-admission.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { IMAGE_ROUTE_STAMP_KEY, imageRouteStamp, imageRouteStampOf } = await import("../../../lib/image-route-decision.js")
const { IMAGE_ROUTE_RUN_KEY } = await import("../../../lib/image-route-request.js")
const { IMAGE_ROUTE_OUT_OF_SCOPE, imageRouteSendable } = await import("../../../providers/kie/image-route-scope.js")
const { ROUTE_REFUSAL_MESSAGES, RouteCannotTakeRequestError, isRouteCannotTakeRequestError, routeRefusalBody, routeRefusalFromBody } = await import("../../../lib/video-route-refusal.js")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")
const { PLATFORM_RUN_WATCH_KEY, payerTagOf, platformRunWatch, platformRunWatchOf } = await import("../../../lib/platform-run-watch.js")
type Req = import("../../../lib/private-plugins/types.js").PluginAlternateImageRequest
type Ask = import("../../../lib/private-plugins/types.js").PluginPlatformRouteImageAsk
type Answer = import("../../../lib/private-plugins/types.js").PluginPlatformRouteImageAnswer
type PluginImageRouteRefusalReason = import("../../../lib/private-plugins/types.js").PluginImageRouteRefusalReason

const JOB = "77777777-7777-4777-8777-777777777777"
const PRICE = "nano-banana-pro:2k"
const acceptsImage = vi.fn((_req: Req) => ({ routeId: "r-img" }) as { routeId: string } | null)
const quoteImage = vi.fn((_req: Req) => ({ usd: 0.05 }) as { usd: number } | null)
const platformRouteImage = vi.fn((_ask: Ask) => ({ routeId: "r-plat" }) as Answer | null)
const platformSettledImage = vi.fn(async (_report: unknown) => {})

function withService(over: Record<string, unknown> = {}) {
  setPluginServices({
    alternateRoutes: {
      accepts: () => null,
      start: async () => ({ taskRef: "v" }),
      poll: async () => ({ state: "running" }),
      startImage: async () => ({ taskRef: "t" }),
      pollImage: async () => ({ state: "running" }),
      acceptsImage: (req) => acceptsImage(req),
      quoteImage: (req) => quoteImage(req),
      platformRouteImage: (ask) => platformRouteImage(ask),
      platformSettledImage: (report) => platformSettledImage(report),
      ...over,
    },
  })
}

const stored = () => (h.updates.find((u) => u.table === "jobs")?.input_data as Record<string, unknown> | undefined)

/** A job as admission finds it: created, nothing held or started yet. */
function jobRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: JOB, job_type: "generate-image", status: "pending", provider_task_id: null, usage_log_id: null,
    input_data: { provider: "nano-banana-pro", prompt: "a cat", resolution: "2K", aspectRatio: "16:9" },
    ...over,
  }
}

beforeEach(() => {
  h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
  h.job = jobRow()
  h.log = null
  h.reads = 0
  h.updates = []
  h.updateFails = false
  h.beforeWrite = null
  h.quotePricing = true
  h.loaded = true
  h.loopback = { ok: true, status: 200, body: {} }
  h.loopbackCalls = []
  for (const f of [acceptsImage, quoteImage, platformSettledImage]) f.mockClear()
  // mockReset, not mockClear: an answer queued with mockReturnValueOnce never leaks into the next test.
  platformRouteImage.mockReset()
  platformRouteImage.mockImplementation(() => ({ routeId: "r-plat" }))
  funnels.markJobFailedDetailed.mockClear()
  funnels.markJobFailedDetailed.mockResolvedValue("flipped")
  funnels.refundJobHoldsConfirmed.mockClear()
  funnels.refundJobHoldsConfirmed.mockResolvedValue(true)
  _resetImageRouteServedForTests()
  _resetPluginServicesForTests()
  withService()
})

describe("with no image route member, nothing is read or written", () => {
  it("no route service, a video-only one, or one missing the member a step asks", async () => {
    _resetPluginServicesForTests()
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    setPluginServices({ alternateRoutes: { accepts: () => null, start: async () => ({ taskRef: "v" }), poll: async () => ({ state: "running" }) } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    withService({ acceptsImage: undefined, platformRouteImage: undefined, platformSettledImage: undefined })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    expect(h.reads).toBe(0)
    expect(h.updates).toEqual([])
  })
})

describe("admitRoutedImage (the route's price)", () => {
  it("holds the route's quote, in base credits by the platform's one rule, marked up at the job's price id", async () => {
    const admitted = await admitRoutedImage({ jobId: JOB, priceId: PRICE })
    // $0.05 at the credit's base value is 25 credits; 10% markup rounds up to 28.
    expect(0.05 / CREDIT_BASE_USD).toBeCloseTo(25)
    expect(admitted).toEqual({ holdCredits: 28 })
    expect(acceptsImage.mock.calls[0]![0]).toEqual({ jobId: JOB, jobType: "generate-image", model: "nano-banana-pro", prompt: "a cat", resolution: "2K", aspectRatio: "16:9", inputImageUrls: [] })
    const stamp = imageRouteStampOf(stored(), JOB)
    expect(stamp).toMatchObject({ priceMode: "route", routeId: "r-img", model: "nano-banana-pro", priceId: PRICE, quotedUsd: 0.05, baseCredits: 25, heldCredits: 28 })
    expect(stored()!.prompt).toBe("a cat")
    // A per-service margin at the price id is the markup used (a fresh job: the first now carries its decision).
    h.updates = []
    h.job = jobRow()
    h.settings = { cost_markup_percent: 10, service_margin_percent: { "nano-banana-pro": 100 } }
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toEqual({ holdCredits: 50 })
  })

  it("leaves the default path when the route declines, gives no usable quote, or the decision cannot be stored", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    acceptsImage.mockReturnValueOnce(null)
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    acceptsImage.mockImplementationOnce(() => { throw new Error("boom") })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    quoteImage.mockReturnValueOnce(null)
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    quoteImage.mockReturnValueOnce({ usd: Number.NaN })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(h.updates).toEqual([])
    h.updateFails = true
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    info.mockRestore()
    warn.mockRestore()
    err.mockRestore()
  })

  it("never offers a job the request shape cannot carry, a lane no route runs, or a model whose send skips the hook", async () => {
    h.job = jobRow({ input_data: { provider: "nano-banana-pro", prompt: "x", seed: 4 } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    h.job = jobRow({ job_type: "image-to-video", input_data: { provider: "nano-banana-pro", prompt: "x" } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    // grok-2 with a reference is sent as a two-task chain, outside the hook.
    h.job = jobRow({ input_data: { provider: "grok-2", prompt: "x", referenceImageUrls: ["https://cdn.example/r.png"] } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: "grok-2" })).toBeNull()
    // A model no KIE image send names (another provider's) is never offered.
    h.job = jobRow({ input_data: { provider: "some-other-providers-model", prompt: "x" } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: "some-other-providers-model" })).toBeNull()
    expect(acceptsImage).not.toHaveBeenCalled()
  })

  it("never offers Seedream 5.5 at 3K, which the default provider alone renders (decided 2026-12-19); 2K is offered as before", async () => {
    expect(imageRoutePriceIdMayRoute("seedream-5-5:3K")).toBe(false)
    expect(imageRoutePriceIdMayRoute("seedream-5-5-i2i:3K:2ref")).toBe(false)
    expect(imageRoutePriceIdMayRoute("seedream-5-5:2K")).toBe(true)
    // Asked by price id: nothing is read.
    expect(await admitRoutedImage({ jobId: JOB, priceId: "seedream-5-5:3K" })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "seedream-5-5-i2i:3K:1ref", heldCredits: 44 })).toBeNull()
    expect(h.reads).toBe(0)
    // A job whose price id names no size still states its own: 3K there is never offered either.
    h.job = jobRow({ input_data: { provider: "seedream-5-5", prompt: "a cat", resolution: "3K", aspectRatio: "16:9" } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: "seedream-5-5" })).toBeNull()
    h.job = jobRow({ input_data: { provider: "seedream-5-5-i2i", prompt: "a cat", resolution: "3k", aspectRatio: "3:4", referenceImageUrls: ["https://cdn.example/r.png"] } })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "seedream-5-5-i2i", heldCredits: 44 })).toBeNull()
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
    // The same job at 2K is offered.
    h.job = jobRow({ input_data: { provider: "seedream-5-5", prompt: "a cat", resolution: "2K", aspectRatio: "16:9" } })
    await admitRoutedImage({ jobId: JOB, priceId: "seedream-5-5:2K" })
    expect(acceptsImage.mock.calls[0]![0]).toMatchObject({ model: "seedream-5-5", resolution: "2K" })
  })

  it("never offers Nano Banana 3 asking for a PNG or a WebP, which the default provider alone writes (decided 2026-12-19); auto, no format and JPEG are offered as before", async () => {
    for (const outputFormat of ["png", "webp"]) {
      h.job = jobRow({ input_data: { provider: "nano-banana-3", prompt: "a cat", resolution: "2K", outputFormat } })
      expect(await admitRoutedImage({ jobId: JOB, priceId: "nano-banana-3:2K" }), outputFormat).toBeNull()
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "nano-banana-3:2K", heldCredits: 22 }), outputFormat).toBeNull()
    }
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
    for (const outputFormat of ["auto", undefined, "jpeg"]) {
      acceptsImage.mockClear()
      h.job = jobRow({ input_data: { provider: "nano-banana-3", prompt: "a cat", resolution: "2K", ...(outputFormat ? { outputFormat } : {}) } })
      await admitRoutedImage({ jobId: JOB, priceId: "nano-banana-3:2K" })
      const offered = acceptsImage.mock.calls[0]![0]
      expect(offered, String(outputFormat)).toMatchObject({ model: "nano-banana-3", resolution: "2K" })
      expect(offered.outputFormat, String(outputFormat)).toBe(outputFormat === "jpeg" ? "jpeg" : undefined)
    }
  })

  it("never offers a masked Nano Banana 3 edit, which runs on the default provider alone (decided 2026-12-19); the same edit without a mask is offered as before", async () => {
    const edit = { provider: "nano-banana-3", prompt: "a red hat", imageUrl: "https://cdn.example/photo.jpg", resolution: "2K", aspectRatio: "auto" }
    h.job = jobRow({ job_type: "image-to-image", input_data: { ...edit, maskUrl: "https://cdn.example/mask.png" } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: "nano-banana-3:2K" })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "nano-banana-3:2K", heldCredits: 22 })).toBeNull()
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
    h.job = jobRow({ job_type: "image-to-image", input_data: edit })
    await admitRoutedImage({ jobId: JOB, priceId: "nano-banana-3:2K" })
    expect(acceptsImage.mock.calls[0]![0]).toMatchObject({ model: "nano-banana-3", resolution: "2K", inputImageUrls: ["https://cdn.example/photo.jpg"] })
    expect(acceptsImage.mock.calls[0]![0].maskUrl).toBeUndefined()
  })

  it("never offers Nano Banana 3 Upscale at any target size: it is out of scope by name (decided 2026-12-19), not only because its size has no request field", async () => {
    expect(IMAGE_ROUTE_OUT_OF_SCOPE["nano-banana-3-upscale"]).toMatch(/upscale/)
    expect(imageRouteSendable("nano-banana-3-upscale")).toBe(false)
    for (const priceId of ["nano-banana-3-upscale", "nano-banana-3-upscale:4K", "nano-banana-3-upscale:8K"]) {
      expect(imageRoutePriceIdMayRoute(priceId), priceId).toBe(false)
      expect(await admitRoutedImage({ jobId: JOB, priceId }), priceId).toBeNull()
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId, heldCredits: 22 }), priceId).toBeNull()
    }
    // Asked by price id: nothing is read, nothing asked, nothing stored.
    expect(h.reads).toBe(0)
    // Even a job row that names no target size (nothing uncarried in its inputs) is never offered.
    h.job = jobRow({ job_type: "edit-image", input_data: { provider: "nano-banana-3-upscale", prompt: "", imageUrls: ["https://cdn.example/a.png"] } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: "nano-banana-3-upscale" })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "nano-banana-3-upscale", heldCredits: 22 })).toBeNull()
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("never offers Segment Objects (Nano Banana 3 Segment) at any resolution or cutout count: it runs on the default provider only (decided 2026-12-19)", async () => {
    expect(IMAGE_ROUTE_OUT_OF_SCOPE["nano-banana-3-segment"]).toMatch(/cutouts/)
    expect(imageRouteSendable("nano-banana-3-segment")).toBe(false)
    const priceIds = ["segment-objects", ...["1K", "2K", "4K", "8K"].flatMap((r) => [`segment-objects:${r}`, ...[2, 3, 4, 5, 6].map((n) => `segment-objects:${r}:x${n}`)])]
    for (const priceId of priceIds) {
      expect(imageRoutePriceIdMayRoute(priceId), priceId).toBe(false)
      expect(await admitRoutedImage({ jobId: JOB, priceId }), priceId).toBeNull()
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId, heldCredits: 20 }), priceId).toBeNull()
    }
    // Asked by price id: nothing is read, nothing asked, nothing stored.
    expect(h.reads).toBe(0)
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("names the model the send will name: a text-to-image id sent with references is its image-to-image sibling", async () => {
    h.job = jobRow({ input_data: { provider: "gpt-image-2", prompt: "x", referenceImageUrls: ["https://cdn.example/r.png"] } })
    await admitRoutedImage({ jobId: JOB, priceId: "gpt-image-2" })
    expect(acceptsImage.mock.calls[0]![0].model).toBe("gpt-image-2-i2i")
  })

  it("a replayed reservation holds what the stored decision held, never asking again", async () => {
    const first = imageRouteStamp(JOB, { routeId: "r-1", model: "nano-banana-pro", priceMode: "route", priceId: PRICE, requestKey: "rk", quotedUsd: 0.05, baseCredits: 25, heldCredits: 31 })
    h.job = jobRow({ input_data: { provider: "nano-banana-pro", prompt: "x", [IMAGE_ROUTE_STAMP_KEY]: first } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toEqual({ holdCredits: 31 })
    const platform = imageRouteStamp(JOB, { routeId: "r-1", model: "nano-banana-pro", priceMode: "platform", priceId: PRICE, requestKey: "rk", quotedUsd: 0, baseCredits: 100, heldCredits: 110 })
    h.job = jobRow({ input_data: { provider: "nano-banana-pro", prompt: "x", [IMAGE_ROUTE_STAMP_KEY]: platform } })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("reads nothing for a price id that names no image model the hook sends, or a lane no route runs", async () => {
    expect(await admitRoutedImage({ jobId: JOB, priceId: "seedance-2-5:8s:720p" })).toBeNull()
    expect(await admitRoutedImage({ jobId: JOB, priceId: "some-other-providers-model" })).toBeNull()
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE, jobType: "image-to-video" })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "seedance-2-5:8s:720p", heldCredits: 110 })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "lip-sync" })).toBeNull()
    expect(h.reads).toBe(0)
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
  })
})

describe("the route's own price is off until the deployment turns it on", () => {
  it("with IMAGE_ROUTE_QUOTE_PRICING off a route-priced admission reads and asks nothing; the platform's price is still asked", async () => {
    h.quotePricing = false
    expect(imageRouteAdmissionMayAsk()).toBe(false)
    expect(platformImageRouteMayAsk()).toBe(true)
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(h.reads).toBe(0)
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ priceMode: "platform" })
  })
})

describe("a GPT Image 2.6 run at quality Auto (its default charge is settled at the commit on the task's own usage)", () => {
  it("is never asked about and never stamped, in either price mode, so it settles exactly as today", async () => {
    for (const provider of ["gpt-image-2-6-flare", "gpt-image-2-6-sunburst"]) {
      const cases: Array<[string, string, Record<string, unknown>]> = [
        ["generate-image", provider, { provider, prompt: "x", quality: "auto", resolution: "1K" }],
        ["generate-image", provider, { model: provider, prompt: "x", quality: "Auto", referenceImageUrls: ["https://cdn.example/r.png"] }],
        ["image-to-image", `${provider}-i2i`, { provider: `${provider}-i2i`, prompt: "x", quality: "auto", imageUrl: "https://cdn.example/s.png" }],
      ]
      for (const [jobType, priced, input] of cases) {
        h.job = jobRow({ job_type: jobType, input_data: input })
        expect(await admitRoutedImage({ jobId: JOB, priceId: `${priced}:auto:1K` })).toBeNull()
        expect(await admitPlatformImageRoute({ jobId: JOB, priceId: `${priced}:auto:1K`, heldCredits: 960 })).toBeNull()
      }
    }
    expect(acceptsImage).not.toHaveBeenCalled()
    expect(quoteImage).not.toHaveBeenCalled()
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })
})

describe("storing a decision (a compare-and-set on a job that has not started)", () => {
  it("merges only the decision into the job's inputs as they are when it is stored, never an earlier copy", async () => {
    acceptsImage.mockImplementationOnce(() => {
      // Another writer adds to the inputs after admission read them.
      h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), addedMeanwhile: "kept" } }
      return { routeId: "r-img" }
    })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toEqual({ holdCredits: 28 })
    expect(stored()).toMatchObject({ prompt: "a cat", addedMeanwhile: "kept" })
    expect(imageRouteStampOf(stored(), JOB)?.priceMode).toBe("route")
  })

  it("lands only while the job is pending with no task, and for the route's price before any hold", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    for (const over of [{ status: "processing" }, { status: "queued" }, { provider_task_id: "kie-1" }, { usage_log_id: "log-1" }]) {
      h.job = jobRow(over)
      expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE }), JSON.stringify(over)).toBeNull()
    }
    // The platform's price is asked after the hold: a hold is no reason to refuse it, a start is.
    h.job = jobRow({ provider_task_id: "kie-1" })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.updates).toEqual([])
    h.job = jobRow({ usage_log_id: "log-1" })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ priceMode: "platform" })
    warn.mockRestore()
  })

  it("a job that starts between the check and the write keeps no decision", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    h.beforeWrite = () => { h.job = { ...h.job!, status: "processing", provider_task_id: "kie-1" } }
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toBeNull()
    h.job = jobRow({ usage_log_id: "log-1" })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.updates).toEqual([])
    warn.mockRestore()
  })

  it("a decision an earlier ask of the same job stored first is the one kept and held", async () => {
    const first = imageRouteStamp(JOB, { routeId: "r-1", model: "nano-banana-pro", priceMode: "route", priceId: PRICE, requestKey: "rk", quotedUsd: 0.06, baseCredits: 30, heldCredits: 33 })
    acceptsImage.mockImplementationOnce(() => {
      h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), [IMAGE_ROUTE_STAMP_KEY]: first } }
      return { routeId: "r-img" }
    })
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE })).toEqual({ holdCredits: 33 })
    expect(h.updates).toEqual([])
  })

  it("decides nothing once the asker's deadline has passed, and that deadline ends before the asker stops waiting", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(IMAGE_ROUTE_ADMIT_DEADLINE_MS).toBeLessThan(IMAGE_ROUTE_LOOPBACK_TIMEOUT_MS)
    expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE, deadlineAt: Date.now() - 1 })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110, deadlineAt: Date.now() - 1 })).toBeNull()
    // A decision that runs past the deadline is not stored.
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const t0 = Date.now()
      acceptsImage.mockImplementationOnce(() => { vi.setSystemTime(t0 + IMAGE_ROUTE_ADMIT_DEADLINE_MS + 1); return { routeId: "r-img" } })
      expect(await admitRoutedImage({ jobId: JOB, priceId: PRICE, deadlineAt: t0 + IMAGE_ROUTE_ADMIT_DEADLINE_MS })).toBeNull()
      vi.setSystemTime(t0)
      platformRouteImage.mockImplementationOnce(() => { vi.setSystemTime(t0 + IMAGE_ROUTE_ADMIT_DEADLINE_MS + 1); return { routeId: "r-plat" } })
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110, deadlineAt: t0 + IMAGE_ROUTE_ADMIT_DEADLINE_MS })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
    expect(h.updates).toEqual([])
    warn.mockRestore()
  })
})

describe("admitPlatformImageRoute (the platform's price)", () => {
  it("asks with the request and the hold's base, and stores a signed platform decision", async () => {
    const stamp = await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(platformRouteImage).toHaveBeenCalledTimes(1)
    expect(platformRouteImage.mock.calls[0]![0].platformBase).toEqual({ credits: 100, usd: 100 * CREDIT_BASE_USD })
    expect(platformRouteImage.mock.calls[0]![0].chargedCredits).toBe(110)
    expect(stamp).toMatchObject({ priceMode: "platform", routeId: "r-plat", baseCredits: 100, heldCredits: 110, quotedUsd: 0.05 })
    expect(imageRouteStampOf(stored(), JOB)?.priceMode).toBe("platform")
  })

  it("leaves the run on the default provider when the route says no, throws, or nothing was held", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    platformRouteImage.mockReturnValueOnce(null)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    platformRouteImage.mockImplementationOnce(() => { throw new Error("boom") })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    platformRouteImage.mockReturnValueOnce({ routeId: "" })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 0 })).toBeNull()
    expect(h.updates).toEqual([])
    warn.mockRestore()
  })

  it("never asks for a job a route already priced on the route", async () => {
    const routed = imageRouteStamp(JOB, { routeId: "r-1", model: "nano-banana-pro", priceMode: "route", priceId: PRICE, requestKey: "rk", quotedUsd: 0.05, baseCredits: 25, heldCredits: 28 })
    h.job = jobRow({ input_data: { provider: "nano-banana-pro", prompt: "x", [IMAGE_ROUTE_STAMP_KEY]: routed } })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 28 })).toBeNull()
    expect(platformRouteImage).not.toHaveBeenCalled()
  })

  it("asks with the price id the job was held under", async () => {
    await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(platformRouteImage.mock.calls[0]![0].priceId).toBe(PRICE)
  })

  it("an older route service's answer, a route id alone, is a decision with no wait, exactly as before", async () => {
    const stamp = await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(stamp).toMatchObject({ priceMode: "platform", routeId: "r-plat" })
    expect(stamp).not.toHaveProperty("waitSec")
    expect(imageRouteStampOf(stored(), JOB)).not.toHaveProperty("waitSec")
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
  })
})

describe("a route that does not want the model (platformRouteImageWanted)", () => {
  it("is asked with the model before anything is read; false reads nothing and asks nothing", async () => {
    const wanted = vi.fn((_model: string) => false)
    withService({ platformRouteImageWanted: wanted })
    expect(platformImageRouteMayAsk(PRICE)).toBe(false)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(wanted).toHaveBeenCalledWith("nano-banana-pro")
    expect(h.reads).toBe(0)
    expect(platformRouteImage).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("a throw reads as false; true, or no such member, asks as before", async () => {
    withService({ platformRouteImageWanted: () => { throw new Error("boom") } })
    expect(platformImageRouteMayAsk(PRICE)).toBe(false)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.reads).toBe(0)
    withService({ platformRouteImageWanted: () => true })
    expect(platformImageRouteMayAsk(PRICE)).toBe(true)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ priceMode: "platform" })
    withService()
    expect(platformImageRouteMayAsk(PRICE)).toBe(true)
  })

  it("is never asked for an id no image route prices; served is still answered without a price id", () => {
    const wanted = vi.fn(() => true)
    withService({ platformRouteImageWanted: wanted })
    expect(platformImageRouteMayAsk("seedance-2-5:8s:720p")).toBe(false)
    expect(wanted).not.toHaveBeenCalled()
    withService({ platformRouteImageWanted: () => false })
    expect(platformImageRouteMayAsk()).toBe(true)
  })

  it("a priced model wanted only as its image-to-image sibling is read, and asked only when the send names the sibling", async () => {
    const wanted = vi.fn((model: string) => model === "gpt-image-2-i2i")
    withService({ platformRouteImageWanted: wanted })
    expect(platformImageRouteWanted("gpt-image-2")).toBe(true)
    // With no reference the send names the priced model itself: read, but not asked.
    h.job = jobRow({ input_data: { provider: "gpt-image-2", prompt: "x" } })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: "gpt-image-2", heldCredits: 110 })).toBeNull()
    expect(platformRouteImage).not.toHaveBeenCalled()
    // With a reference it names the sibling: asked.
    h.job = jobRow({ input_data: { provider: "gpt-image-2", prompt: "x", referenceImageUrls: ["https://cdn.example/r.png"] } })
    await admitPlatformImageRoute({ jobId: JOB, priceId: "gpt-image-2", heldCredits: 110 })
    expect(platformRouteImage.mock.calls[0]![0].request.model).toBe("gpt-image-2-i2i")
  })
})

describe("a route that takes the run but may wait for room (waitMinutes)", () => {
  it("stores the wait with the signed decision, in whole seconds", async () => {
    platformRouteImage.mockReturnValueOnce({ routeId: "r-plat", waitMinutes: 10 })
    const stamp = await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(stamp).toMatchObject({ routeId: "r-plat", priceMode: "platform", waitSec: 600 })
    expect(imageRouteStampOf(stored(), JOB)?.waitSec).toBe(600)
  })

  it("never waits past the bound (30 minutes, as for video), and a wait that is not a positive number is no wait", async () => {
    platformRouteImage.mockReturnValueOnce({ routeId: "r-plat", waitMinutes: 600 })
    expect(((await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })) as { waitSec?: number }).waitSec).toBe(30 * 60)
    for (const waitMinutes of [-3, 0, Number.NaN, "10"]) {
      // A fresh job (the one before now carries its decision).
      h.updates = []
      h.job = jobRow()
      platformRouteImage.mockReturnValueOnce({ routeId: "r-plat", waitMinutes } as unknown as Answer)
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }), String(waitMinutes)).not.toHaveProperty("waitSec")
    }
  })
})

describe("a route that refuses the request ({ refuse: true })", () => {
  it("fails the job with the try-later sentence, releases its hold, writes no decision, and answers that refusal", async () => {
    platformRouteImage.mockReturnValueOnce({ refuse: true })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const answer = await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    warn.mockRestore()
    expect(isRouteCannotTakeRequestError(answer)).toBe(true)
    expect(answer).toMatchObject({ code: "route_cannot_take_request", reason: "unavailable", status: 503, priceId: PRICE, message: ROUTE_REFUSAL_MESSAGES.unavailable })
    // Failed only from a status no worker has taken yet: a compare-and-set, as video's refusal.
    expect(funnels.markJobFailedDetailed).toHaveBeenCalledWith(JOB, expect.objectContaining({ error_message: ROUTE_REFUSAL_MESSAGES.unavailable, from: ["pending", "queued"], extra: { idempotency_key: null } }))
    expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(JOB)
    expect(h.updates).toEqual([])
  })

  it("a job that started or ended meanwhile is not refused: no money moves, and it is no refusal", async () => {
    platformRouteImage.mockReturnValueOnce({ refuse: true })
    funnels.markJobFailedDetailed.mockResolvedValueOnce("missed")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    warn.mockRestore()
    expect(funnels.refundJobHoldsConfirmed).not.toHaveBeenCalled()
  })

  it("a failure write that did not answer still releases the hold: the job is never queued", async () => {
    platformRouteImage.mockReturnValueOnce({ refuse: true })
    funnels.markJobFailedDetailed.mockResolvedValueOnce("error")
    const quiet = [vi.spyOn(console, "warn").mockImplementation(() => {}), vi.spyOn(console, "error").mockImplementation(() => {})]
    expect(isRouteCannotTakeRequestError(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }))).toBe(true)
    quiet.forEach((s) => s.mockRestore())
    expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(JOB)
  })

  it("a refusal that says the setting is not offered is said as video says it: a 422 with that sentence, the job failed and refunded", async () => {
    platformRouteImage.mockReturnValueOnce({ refuse: true, reason: "choice_not_offered" } as unknown as Answer)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const answer = await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    warn.mockRestore()
    expect(answer).toMatchObject({ code: "route_cannot_take_request", reason: "choice_not_offered", status: 422, priceId: PRICE, message: ROUTE_REFUSAL_MESSAGES.choice_not_offered })
    expect(funnels.markJobFailedDetailed).toHaveBeenCalledWith(JOB, expect.objectContaining({ error_message: ROUTE_REFUSAL_MESSAGES.choice_not_offered, from: ["pending", "queued"], extra: { idempotency_key: null } }))
    // Nothing is charged: the hold goes back.
    expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(JOB)
    expect(h.updates).toEqual([])
  })

  it("a reason that cannot be said of an image (a reference video, a draft) or that is not one at all reads as other: no sentence speaks of a video", async () => {
    for (const reason of ["reference_unreadable", "draft_edit", "not-a-reason"]) {
      platformRouteImage.mockReturnValueOnce({ refuse: true, reason } as unknown as Answer)
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const answer = await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
      warn.mockRestore()
      expect(answer, reason).toMatchObject({ reason: "other", status: 422, message: ROUTE_REFUSAL_MESSAGES.other })
      expect(String((answer as Error).message)).not.toMatch(/video|draft/i)
    }
  })

  it("the reasons an image route may give each keep their own sentence; no reason is today's try-later answer", async () => {
    for (const reason of ["size_or_length", "unavailable", "other"] as const) {
      platformRouteImage.mockReturnValueOnce({ refuse: true, reason } as unknown as Answer)
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }), reason).toMatchObject({ reason, message: ROUTE_REFUSAL_MESSAGES[reason] })
      warn.mockRestore()
    }
    for (const reason of [undefined, 7, null, ""]) {
      platformRouteImage.mockReturnValueOnce({ refuse: true, reason } as unknown as Answer)
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }), String(reason)).toMatchObject({ reason: "unavailable", status: 503 })
      warn.mockRestore()
    }
  })

  it("the plugin contract's image refusal reasons are exactly the host's", () => {
    // A Record of the contract's union: a reason missing here, or one the union lacks, fails the type check.
    const contract: Record<PluginImageRouteRefusalReason, true> = { choice_not_offered: true, size_or_length: true, unavailable: true, other: true }
    expect(Object.keys(contract).sort()).toEqual([...IMAGE_ROUTE_REFUSAL_REASONS].sort())
  })

  it("the refusal's reason survives the answer a process sends another (the internal admission's body)", () => {
    const sent = routeRefusalBody(new RouteCannotTakeRequestError(PRICE, "choice_not_offered", "platform-refused:choice_not_offered"))
    expect(JSON.stringify(sent)).not.toContain("platform-refused")
    expect(routeRefusalFromBody(PRICE, sent)).toMatchObject({ reason: "choice_not_offered", status: 422, message: ROUTE_REFUSAL_MESSAGES.choice_not_offered })
  })

  it("a watched answer keeps the run on the default provider: only a signed record is written, and a replay asks nothing", async () => {
    platformRouteImage.mockReturnValueOnce({ default: true, watch: { key: "w-1" } } as unknown as Answer)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    const input = stored()!
    expect(input[IMAGE_ROUTE_STAMP_KEY]).toBeUndefined()
    expect(platformRunWatchOf(input, JOB)).toMatchObject({ kind: "image", model: "nano-banana-pro", key: "w-1", baseCredits: 100 })
    expect(input.prompt).toBe("a cat")
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
    platformRouteImage.mockClear()
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(platformRouteImage).not.toHaveBeenCalled()
    // A job that moved on meanwhile gets no record.
    h.updates = []
    h.job = jobRow({ status: "processing" })
    platformRouteImage.mockReturnValueOnce({ default: true, watch: { key: "w-1" } } as unknown as Answer)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    warn.mockRestore()
    expect(h.updates).toEqual([])
  })

  it("a watch never overwrites a decision another admission stored meanwhile", async () => {
    const other = imageRouteStamp(JOB, { routeId: "r-1", model: "nano-banana-pro", priceMode: "platform", priceId: PRICE, requestKey: "rk", quotedUsd: 0, baseCredits: 100, heldCredits: 110 })
    h.beforeWrite = () => { h.job = { ...h.job!, input_data: { ...(h.job!.input_data as Record<string, unknown>), [IMAGE_ROUTE_STAMP_KEY]: other } } }
    platformRouteImage.mockReturnValueOnce({ default: true, watch: { key: "w-1" } } as unknown as Answer)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    warn.mockRestore()
    h.beforeWrite = null
    expect(h.updates).toEqual([])
    const input = h.job!.input_data as Record<string, unknown>
    expect(imageRouteStampOf(input, JOB)).toMatchObject({ routeId: "r-1" })
    expect(input[PLATFORM_RUN_WATCH_KEY]).toBeUndefined()
  })

  it("a watch carries the payer only as its opaque tag", async () => {
    h.job = jobRow({ user_id: "user-123" })
    platformRouteImage.mockReturnValueOnce({ default: true, watch: { key: "w-1" } } as unknown as Answer)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    const record = stored()![PLATFORM_RUN_WATCH_KEY] as Record<string, unknown>
    expect(record.payer).toBe(payerTagOf("user-123"))
    expect(JSON.stringify(record)).not.toContain("user-123")
  })

  it("anything but exactly `refuse: true` is no refusal (the default provider)", async () => {
    platformRouteImage.mockReturnValueOnce({ refuse: "yes" } as unknown as Answer)
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("a replayed reservation of a job that already carries a decision is never refused", async () => {
    const first = imageRouteStamp(JOB, { routeId: "r-1", model: "nano-banana-pro", priceMode: "platform", priceId: PRICE, requestKey: "rk", quotedUsd: 0, baseCredits: 100, heldCredits: 110 })
    h.job = jobRow({ input_data: { provider: "nano-banana-pro", prompt: "x", [IMAGE_ROUTE_STAMP_KEY]: first } })
    platformRouteImage.mockReturnValueOnce({ refuse: true })
    expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ routeId: "r-1" })
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
  })

  it("past the asker's deadline nothing is refused: no failure, no refund, nothing written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const t0 = Date.now()
      platformRouteImage.mockImplementationOnce(() => { vi.setSystemTime(t0 + IMAGE_ROUTE_ADMIT_DEADLINE_MS + 1); return { refuse: true } })
      expect(await admitPlatformImageRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110, deadlineAt: t0 + IMAGE_ROUTE_ADMIT_DEADLINE_MS })).toBeNull()
    } finally {
      vi.useRealTimers()
      warn.mockRestore()
    }
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
    expect(funnels.refundJobHoldsConfirmed).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("from any process: the refusal comes back to the caller, in-process or across the API's door (no pause)", async () => {
    platformRouteImage.mockReturnValueOnce({ refuse: true })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })).toMatchObject({ reason: "unavailable", priceId: PRICE })
    h.loaded = false
    h.loopback = { ok: false, status: 503, body: { error: { code: "route_cannot_take_request", reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable, identifier: PRICE } } }
    const across = await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
    expect(isRouteCannotTakeRequestError(across)).toBe(true)
    expect(across).toMatchObject({ reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable })
    // A refusal is an answer of a served door: asked again for the next node.
    expect(isRouteCannotTakeRequestError(await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" }))).toBe(true)
    expect(h.loopbackCalls).toHaveLength(2)
    // Any other answer is no refusal: the run is queued as always.
    h.loopback = { ok: true, status: 200, body: { platform: true, served: true } }
    expect(await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })).toBeNull()
    warn.mockRestore()
  })
})

describe("reportImageRouteSettled", () => {
  const platformStamp = () => imageRouteStamp(JOB, { routeId: "r-plat", model: "nano-banana-pro", priceMode: "platform", priceId: PRICE, requestKey: "rk", quotedUsd: 0.05, baseCredits: 100, heldCredits: 110 })

  it("tells the route what was charged and what it billed, once the charge is committed and the route delivered", async () => {
    h.job = jobRow({ input_data: { [IMAGE_ROUTE_STAMP_KEY]: platformStamp(), [IMAGE_ROUTE_RUN_KEY]: { state: "done", at: 1, routeId: "r-plat", taskRef: "t", billedUsd: 0.04 } } })
    h.log = { id: "log", status: "committed", credits_charged: 110, credits_used: 110 }
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    expect(platformSettledImage).toHaveBeenCalledWith({ jobId: JOB, model: "nano-banana-pro", routeId: "r-plat", priceMode: "platform", chargedCredits: 110, baseCredits: 100, billedUsd: 0.04, deliveredBy: "route" })
  })

  it("reports a watched run the default provider delivered, with its key, in the environment that admitted it", async () => {
    const watch = platformRunWatch(JOB, { kind: "image", model: "nano-banana-pro", key: "w-1", baseCredits: 100 })
    h.job = jobRow({ input_data: { [PLATFORM_RUN_WATCH_KEY]: watch } })
    h.log = { id: "log", status: "committed", credits_charged: 110, credits_used: 110 }
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    expect(platformSettledImage).toHaveBeenCalledWith({ jobId: JOB, model: "nano-banana-pro", routeId: "", priceMode: "platform", chargedCredits: 110, baseCredits: 100, billedUsd: null, deliveredBy: "default", watchKey: "w-1" })
    platformSettledImage.mockClear()
    // A video's record, a copy onto another job, another environment's, or a charge not committed: nothing.
    h.job = jobRow({ input_data: { [PLATFORM_RUN_WATCH_KEY]: platformRunWatch(JOB, { kind: "video", model: "m", key: "w-1", baseCredits: 1 }) } })
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    h.job = jobRow({ input_data: { [PLATFORM_RUN_WATCH_KEY]: platformRunWatch("another", { kind: "image", model: "m", key: "w-1", baseCredits: 1 }) } })
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    h.job = jobRow({ input_data: { [PLATFORM_RUN_WATCH_KEY]: watch } })
    const envBefore = process.env.RUNTIME_ENV
    process.env.RUNTIME_ENV = "elsewhere"
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    if (envBefore === undefined) delete process.env.RUNTIME_ENV
    else process.env.RUNTIME_ENV = envBefore
    h.log = { id: "log", status: "reserved", credits_used: 110 }
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    expect(platformSettledImage).not.toHaveBeenCalled()
  })

  it("says nothing when the route did not deliver the job, or the charge is not committed", async () => {
    h.job = jobRow({ input_data: { [IMAGE_ROUTE_STAMP_KEY]: platformStamp() } })
    h.log = { id: "log", status: "committed", credits_used: 110 }
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    h.job = jobRow({ input_data: { [IMAGE_ROUTE_STAMP_KEY]: platformStamp(), [IMAGE_ROUTE_RUN_KEY]: { state: "done", at: 1, routeId: "r-plat" } } })
    h.log = { id: "log", status: "reserved", credits_used: 110 }
    await reportImageRouteSettled({ jobId: JOB, usageLogId: "log" })
    expect(platformSettledImage).not.toHaveBeenCalled()
  })

  it("is asked only for a price id that names an image model the hook sends", () => {
    expect(imageRoutePriceIdMayRoute("nano-banana-pro:2k")).toBe(true)
    expect(imageRoutePriceIdMayRoute("gpt-image-2")).toBe(true)
    expect(imageRoutePriceIdMayRoute("seedance-2-5:8s:720p")).toBe(false)
    expect(imageRoutePriceIdMayRoute(null)).toBe(false)
  })
})

describe("from the standalone orchestrator", () => {
  it("asks the API, holds what it answers, and stops asking a door a while after it says it serves nothing there", async () => {
    h.loaded = false
    h.loopback = { ok: true, status: 200, body: { admitted: { holdCredits: 28 }, served: true } }
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toEqual({ holdCredits: 28 })
    expect(h.loopbackCalls[0]!.url).toMatch(/\/v1\/image-route\/internal\/admit$/)
    expect(JSON.parse(String(h.loopbackCalls[0]!.init.body))).toEqual({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })
    h.loopback = { ok: true, status: 200, body: { admitted: null, served: false } }
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toBeNull()
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toBeNull()
    expect(h.loopbackCalls).toHaveLength(2)
    // The platform's door answers for itself (the route's price may be off while it is served).
    h.loopback = { ok: true, status: 200, body: { platform: false, served: true } }
    await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
    await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
    expect(h.loopbackCalls).toHaveLength(4)
    expect(h.loopbackCalls[3]!.url).toMatch(/\/admit-platform$/)
  })

  it("a door that answers with an error (404 mid-deploy, 403) or cannot be reached is not asked again for a while", async () => {
    h.loaded = false
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const t0 = Date.now()
      for (const answer of [{ ok: false, status: 404, body: {} }, { ok: false, status: 403, body: {} }, "throw"] as const) {
        _resetImageRouteServedForTests()
        h.loopbackCalls = []
        vi.setSystemTime(t0)
        h.loopback = answer
        expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toBeNull()
        await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
        // Paused: neither door is asked again within the pause.
        vi.setSystemTime(t0 + IMAGE_ROUTE_UNSERVED_TTL_MS - 1)
        expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toBeNull()
        await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
        expect(h.loopbackCalls, JSON.stringify(answer)).toHaveLength(2)
        // After the pause, asked again.
        vi.setSystemTime(t0 + IMAGE_ROUTE_UNSERVED_TTL_MS + 1)
        h.loopback = { ok: true, status: 200, body: { admitted: { holdCredits: 28 }, served: true } }
        expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toEqual({ holdCredits: 28 })
        expect(h.loopbackCalls).toHaveLength(3)
      }
    } finally {
      vi.useRealTimers()
      warn.mockRestore()
    }
  })

  it("never asks for a lane no route runs, or a price id no image route prices, and any failure keeps the default path", async () => {
    h.loaded = false
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "image-to-video" })).toBeNull()
    await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "lip-sync" })
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: "seedance-2-5:8s:720p", jobType: "generate-image" })).toBeNull()
    await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: "seedance-2-5:8s:720p", heldCredits: 110, jobType: "generate-image" })
    expect(h.loopbackCalls).toEqual([])
    h.loopback = "throw"
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toBeNull()
    h.loopback = { ok: false, status: 500, body: {} }
    await expect(admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })).resolves.toBeNull()
    warn.mockRestore()
  })

  it("a process that loaded the plugins decides itself", async () => {
    expect(await admitRoutedImageAnywhere({ jobId: JOB, priceId: PRICE, jobType: "generate-image" })).toEqual({ holdCredits: 28 })
    expect(h.loopbackCalls).toEqual([])
  })

  it("a process that loaded the plugins reads nothing and asks nothing for a model the route does not want", async () => {
    withService({ platformRouteImageWanted: () => false })
    expect(await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })).toBeNull()
    expect(h.reads).toBe(0)
    expect(h.loopbackCalls).toEqual([])
    expect(platformRouteImage).not.toHaveBeenCalled()
  })

  it("a priced model the API says its route does not want is not asked about again for a while; other models still are", async () => {
    h.loaded = false
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const t0 = Date.now()
      h.loopback = { ok: true, status: 200, body: { platform: false, served: true, wanted: false } }
      await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
      await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: "nano-banana-pro:4k", heldCredits: 110, jobType: "generate-image" })
      expect(h.loopbackCalls).toHaveLength(1)
      // Another model is still asked.
      h.loopback = { ok: true, status: 200, body: { platform: false, served: true } }
      await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: "gpt-image-2", heldCredits: 110, jobType: "generate-image" })
      expect(h.loopbackCalls).toHaveLength(2)
      // After the pause the model is asked again.
      vi.setSystemTime(t0 + IMAGE_ROUTE_UNSERVED_TTL_MS + 1)
      await admitPlatformImageRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, jobType: "generate-image" })
      expect(h.loopbackCalls).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })
})
