// @test-units-by-name it names only wan-3 / seedance-2-5 price ids and video node types, never a node unit
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * Wan 3.0 with reference videos reads the admin's prices (decided 2026-12-08):
 * the run is charged the row of `ceil(output + Σ clips)` seconds, and that row
 * is read from `model_pricing` (the code's table only where no row is stored)
 * on every lane — the hold, the settlement, `POST /v1/credits/seedance-ref-estimate`,
 * `POST /v1/quote` (the route's own pricing chain) and the workflow estimate —
 * exactly as a Wan run without a reference video is. The estimate shown equals
 * what is held. Other reference-billing models keep their own source.
 *
 * Also here: a ROUTED Wan run with a legal clip is still priced (the route's
 * quote of output + clip seconds), and a clip outside Wan's limits is refused
 * with the run's own 400 before anything is priced.
 */
const probe = vi.hoisted(() => ({ durations: new Map<string, number>() }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async (url: string) => {
    const d = probe.durations.get(url)
    if (d === undefined) throw new Error("ffprobe failed")
    return d
  },
}))
// `model_pricing` holds the rows a test stores; every other read finds nothing.
const db = vi.hoisted(() => ({ rows: new Map<string, number>(), singleReads: [] as string[] }))
vi.mock("../../../lib/supabase.js", () => {
  const chainFor = (table: string) => {
    let id: string | undefined
    let paged = false
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "order", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
    chain.eq = (column: string, value: unknown) => {
      if (column === "model_identifier") id = String(value)
      return chain
    }
    chain.range = (from: number) => {
      paged = from === 0
      return chain
    }
    chain.single = async () => {
      if (table === "model_pricing" && id !== undefined) {
        db.singleReads.push(id)
        const cost = db.rows.get(id)
        if (cost !== undefined) return { data: { credit_cost: cost, is_enabled: true, tier_restriction: null }, error: null }
      }
      return { data: null, error: { code: "PGRST116", message: "no rows" } }
    }
    chain.maybeSingle = async () => ({ data: null, error: null })
    chain.then = (resolve: (v: unknown) => unknown) => resolve({
      data: table === "model_pricing" && paged ? [...db.rows].map(([model_identifier, credit_cost]) => ({ model_identifier, credit_cost })) : [],
      error: null,
    })
    return chain
  }
  return { supabase: { from: (table: string) => chainFor(table), rpc: async () => ({ data: null, error: null }) } }
})
const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock("../../../lib/app-settings.js", () => ({
  getAppSettings: async () => settings.value,
  invalidateSettingsCache: () => {},
  settingsReadFailed: () => false,
}))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))

import { creditsToUsd } from "@nodaro/shared/credits"
// Loading admission registers the routed-node estimators the price table reads.
import "../video-route-admission.js"
import { CreditsService, STATIC_CREDIT_COSTS, invalidateModelPricingCache } from "../credits.js"
import { applyServiceMarkup } from "../service-margin.js"
import {
  pricedWithStoredRows,
  seedance2RefVideoActualBaseCredits,
  seedance2RefVideoBaseCreditsFromDurations,
} from "../seedance2-ref-video-credits.js"
import { __forgetUploadClipLengths } from "../upload-clip-lengths.js"
import { registerSeedanceRefEstimate } from "../../routes/seedance-ref-estimate.js"
import { setPluginServices, _resetPluginServicesForTests } from "../../../lib/private-plugins/services-registry.js"
import { _resetAlternateRoutePricesForTests } from "../../../lib/alternate-route-prices.js"
import { defaultVideoRoutePolicy } from "../../../lib/video-route-policy.js"

const CLIP_5 = "https://cdn.example/wan-ref-5s.mp4"
const CLIP_16 = "https://cdn.example/wan-ref-16s.mp4"
const ROW_15 = "wan-3:15s:720p"
const STORED = 777

/** The hold of 10 s out + a 5 s clip at 720p, priced from the stored rows (the routes' and the engine's call). */
const heldBase = () => pricedWithStoredRows((rowBase) => seedance2RefVideoBaseCreditsFromDurations({
  provider: "wan-3", resolution: "720p", outputDurationSec: 10, requestedDuration: 10, referenceTaskType: undefined, durationsSec: [5], rowBase,
}))

beforeEach(() => {
  probe.durations = new Map([[CLIP_5, 5], [CLIP_16, 16]])
  db.rows = new Map()
  db.singleReads = []
  invalidateModelPricingCache()
  __forgetUploadClipLengths()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  settings.value = { cost_markup_percent: 10, service_margin_percent: {} }
})

describe("the hold and the settlement read the admin's row", () => {
  it("with no stored row: the code's row, as before", async () => {
    expect(await heldBase()).toBe(STATIC_CREDIT_COSTS[ROW_15])
  })

  it("a stored row moves the hold with it", async () => {
    db.rows.set(ROW_15, STORED)
    expect(await heldBase()).toBe(STORED)
    db.rows.set(ROW_15, STORED + 100)
    invalidateModelPricingCache()
    expect(await heldBase()).toBe(STORED + 100)
  })

  it("the settlement charges the stored row too", async () => {
    db.rows.set(ROW_15, STORED)
    const run = { provider: "wan-3", resolution: "720p", outputUrl: "https://cdn.example/out.mp4", referenceVideoUrls: [CLIP_5], durationsSec: [5], requestedDuration: 10, referenceTaskType: undefined }
    await expect(seedance2RefVideoActualBaseCredits(run, { chargedOutputSec: 10, inputSec: 5 })).resolves.toBe(STORED)
  })

  it("another reference-billing model reads no stored row through it (its own source, unchanged)", async () => {
    await pricedWithStoredRows((rowBase) => seedance2RefVideoBaseCreditsFromDurations({
      provider: "seedance-2-5", resolution: "720p", outputDurationSec: 8, requestedDuration: 8, referenceTaskType: undefined, durationsSec: [5], rowBase,
    }))
    expect(db.singleReads).toEqual([])
  })
})

describe("POST /v1/credits/seedance-ref-estimate on Wan 3.0", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => { req.userId = "user-a" })
    registerSeedanceRefEstimate(app)
    await app.ready()
  })
  afterEach(async () => { await app.close() })
  const post = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/v1/credits/seedance-ref-estimate", payload })

  it("shows the held price: the stored row of 15 s, marked up at the run's identifier", async () => {
    db.rows.set(ROW_15, STORED)
    const res = await post({ provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: [CLIP_5] })
    expect(res.statusCode).toBe(200)
    const held = applyServiceMarkup(await heldBase(), settings.value as never, "wan-3:10s:720p")
    expect(res.json().data).toEqual({ credits: held, min: held, exact: true })
    expect(held).toBe(applyServiceMarkup(STORED, settings.value as never, "wan-3:10s:720p"))
  })

  it("a clip not produced yet: the worst case (15 s in) as credits, the shortest clip (1 s) as min", async () => {
    const res = await post({ provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: [], unknownReferenceVideos: 1 })
    const charge = (sec: number) => applyServiceMarkup(STATIC_CREDIT_COSTS[`wan-3:${sec}s:720p`]!, settings.value as never, "wan-3:10s:720p")
    expect(res.json().data).toEqual({ credits: charge(25), min: charge(11), exact: false })
  })

  it("refuses a clip outside Wan's limits with the run's own 400", async () => {
    const res = await post({ provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: [CLIP_16] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    const over = await post({ provider: "wan-3", resolution: "720p", duration: 26, referenceVideoUrls: [CLIP_5] })
    expect(over.statusCode).toBe(400)
    expect(over.json().error.message).toContain("30 seconds")
  })
})

describe("the workflow estimate of a Wan 3.0 node with an uploaded reference clip", () => {
  const upload = { id: "clip", type: "upload-video", data: { url: CLIP_5 } }
  const wan = { id: "gv", type: "generate-video", data: { provider: "wan-3", duration: 10, resolution: "720p", prompt: "dance like this" } }
  const wire = { source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }

  it("is the held price, from the stored row", async () => {
    db.rows.set(ROW_15, STORED)
    expect(await CreditsService.estimateWorkflowCredits([upload, wan], [wire])).toBe(applyServiceMarkup(STORED, settings.value as never, "wan-3:10s:720p"))
  })

  it("without the clip: the 10 s row, as before", async () => {
    expect(await CreditsService.estimateWorkflowCredits([wan], [])).toBe(applyServiceMarkup(STATIC_CREDIT_COSTS["wan-3:10s:720p"]!, settings.value as never, "wan-3:10s:720p"))
  })
})

describe("a ROUTED Wan 3.0 run with a reference video", () => {
  const perSecondUsd = creditsToUsd(50)
  function loadRoute(): void {
    setPluginServices({
      alternateRoutes: {
        accepts: () => ({ routeId: "r1" }),
        capable: (model) => model === "wan-3",
        start: async () => ({ taskRef: "t" }),
        poll: async () => ({ state: "running" }),
        prices: () => Array.from({ length: 29 }, (_, i) => ({ id: `wan-3:${i + 2}s:720p`, usd: perSecondUsd * (i + 2) })),
        quote: (req) => {
          const billed = (req.outputSec ?? req.durationSec ?? 0) + (req.referenceVideoDurationsSec ?? []).reduce((a, b) => a + Math.ceil(b), 0)
          return { billedSeconds: billed, usd: perSecondUsd * billed }
        },
        quotePlan: (plan) => {
          const billed = plan.outputSec + plan.referenceVideoDurationsSec.reduce((a, b) => a + Math.ceil(b), 0)
          return { routeId: "r1", billedSeconds: billed, usd: perSecondUsd * billed }
        },
      },
    })
    settings.value = { ...settings.value, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "wan-3": { route: "alternate" } } } }
  }

  let app: FastifyInstance
  beforeEach(async () => {
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => { req.userId = "user-a" })
    registerSeedanceRefEstimate(app)
    await app.ready()
  })
  afterEach(async () => { await app.close() })
  const post = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/v1/credits/seedance-ref-estimate", payload })

  it("a legal clip is still priced: the route's quote of 10 s + 5 s", async () => {
    loadRoute()
    const res = await post({ provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: [CLIP_5] })
    expect(res.statusCode).toBe(200)
    // 15 billed seconds at 50 credits' worth a second: 750 base, marked up 10%.
    expect(res.json().data).toMatchObject({ credits: 825, exact: true })
  })

  it("a clip outside Wan's limits is refused before the route is asked", async () => {
    loadRoute()
    const res = await post({ provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: [CLIP_16] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
  })
})
