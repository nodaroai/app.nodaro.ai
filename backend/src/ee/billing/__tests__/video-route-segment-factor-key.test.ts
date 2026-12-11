// @test-units-by-name it names only routable video models and their price-factor keys, never a node unit
/**
 * A plugin run's segment billed above its quote raises the price factor of
 * the key its quote READ — the key its run is quoted and read with — never a
 * key re-derived from its price id (decided 2026-12-11). A price id need not
 * say whether the segment carried a reference video (Wan 3.0 and Prime,
 * HappyWan and Prime, MiniMax H3 have no `-ref` ids), nor spell its
 * resolution as the request did.
 *
 * Runs the REAL segment quote (video-route-runs.ts `quoteRowlessSegment`),
 * the REAL ledger (lib/video-route-ledger.ts) over an in-memory table, and
 * the REAL settlement (`settleRoutedRunJob` → `raiseFactorFrom`); only the
 * route's own quote, the charge's commit and the factor store are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  db: null as null | import("./helpers/fake-tables.js").FakeTables,
  raised: [] as string[],
  alerts: vi.fn(async (_a: Record<string, unknown>) => {}),
  usd: 0,
}))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "production" }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => h.db!.client.from(t) } }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 0, service_margin_percent: {}, video_route_price_factors: {} }), settingsReadFailed: () => false }))
vi.mock("@/lib/private-plugins/services-registry.js", () => ({ getPluginServices: () => ({ alternateRoutes: { quote: () => ({ billedSeconds: 5, usd: h.usd }) } }) }))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: h.alerts }))
vi.mock("@/lib/video-route-policy-store.js", () => ({
  updateVideoRoutePriceFactor: async (key: string, change: (current: undefined) => unknown) => (h.raised.push(key), change(undefined)),
}))
// The charge itself is the receipt module's (its own suites); here it is taken.
vi.mock("../video-route-receipt.js", async (orig) => ({
  ...(await orig<typeof import("../video-route-receipt.js")>()),
  commitRoutedCharge: async () => "charged" as const,
  patchSettleOrAlert: async () => true,
  watchForLateBill: async () => true,
}))

const { createFakeTables } = await import("./helpers/fake-tables.js")
const { quoteRowlessSegment, settleRoutedRunJob } = await import("../video-route-runs.js")
const { recordRouteStart, recordRouteTask } = await import("../../../lib/video-route-ledger.js")
const { bindRowlessRouteToken, rowlessRouteToken, rowlessRunTokenFor } = await import("../../../lib/video-route-decision.js")
const { priceFactorKey } = await import("../../../lib/video-route-policy.js")
const { routedPriceIdOf } = await import("../video-route-listing.js")
const { ROUTABLE_VIDEO_MODELS, routedRunBillsReferenceVideoSeconds } = await import("@nodaro/render-rules")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")
import type { PluginAlternateRouteRequest } from "../../../lib/private-plugins/types.js"

const JOB = "job-1"
const QUOTE_USD = CREDIT_BASE_USD * 100
/** Above the quote, under the anomaly multiple: charged, and the factor follows. */
const BILL_USD = CREDIT_BASE_USD * 120

/** The five models whose price ids carry no `-ref` segment though their routed run bills its reference videos. */
const NO_REF_ID_MODELS: ReadonlyArray<{ model: string; resolution: string }> = [
  // The resolution as a segment's request carries it (providers/kie/routed-bodies.ts: Wan 3.0 and
  // HappyWan lowercase theirs; MiniMax H3 sends its own sizes, which its 2K price ids do not name).
  { model: "wan-3", resolution: "720p" },
  { model: "wan-3-prime", resolution: "1080p" },
  { model: "happywan", resolution: "720p" },
  { model: "happywan-prime", resolution: "480p" },
  { model: "minimax-h3", resolution: "2K" },
]
/** Models whose price ids say whether a reference video was sent: as before. */
const REF_ID_MODELS: ReadonlyArray<{ model: string; resolution: string }> = [
  { model: "kling-4", resolution: "720p" },
  { model: "kling-4-flash", resolution: "720p" },
  { model: "seedance-2", resolution: "720p" },
  { model: "seedance-2-5", resolution: "720p" },
]

function requestOf(model: string, resolution: string | undefined, withRef: boolean): PluginAlternateRouteRequest {
  return {
    jobId: JOB, jobType: "image-to-video", model, parent: null, prompt: "p", draft: false, service: "generate-video-pro", kind: "generate",
    ...(resolution !== undefined ? { resolution } : {}), durationSec: 5, outputSec: 5,
    referenceImageUrls: [], referenceVideoUrls: withRef ? ["https://cdn.example/ref.mp4"] : [], referenceAudioUrls: [],
    ...(withRef ? { referenceVideoDurationsSec: [3] } : {}),
  }
}

function runToken(model: string): string {
  const token = bindRowlessRouteToken(rowlessRouteToken({ routeId: "r1", model, service: "generate-video-pro", feeChargedCredits: 10, reserveChargedCredits: 400, feeId: "generate-video-pro" }), { parentJobId: JOB, userId: "u-1" })!
  h.db!.tables.jobs = [{ id: JOB, status: "completed", user_id: "u-1", usage_log_id: "log", metadata: { videoRouteRun: { token, usageLogId: "log", opts: {} } } }]
  return token
}

/** One segment quoted and started as the send does (lib/alternate-route.ts), delivered at `BILL_USD`, then the run settled. */
async function sendAndSettle(model: string, resolution: string | undefined, withRef: boolean) {
  const token = runToken(model)
  const quote = await quoteRowlessSegment(rowlessRunTokenFor(token, JOB, 0)!, requestOf(model, resolution, withRef))
  expect(await recordRouteStart(JOB, 1, "seg-1", quote)).toBe("recorded")
  await recordRouteTask(JOB, 1, "task-1", BILL_USD, "seg-1", undefined, "receipt")
  await settleRoutedRunJob("log", JOB, token)
  return quote
}

beforeEach(() => {
  h.db = createFakeTables()
  h.raised = []
  h.alerts.mockClear()
  h.usd = QUOTE_USD
})

describe("a segment billed above its quote raises the factor its quote read", () => {
  describe.each(NO_REF_ID_MODELS)("$model (its price id carries no -ref)", ({ model, resolution }) => {
    it("with a reference video: the :ref: key, and :noref: is left alone", async () => {
      const quote = await sendAndSettle(model, resolution, true)
      const refKey = priceFactorKey({ model, resolution, hasRefVideo: true, kind: "generate" })
      expect(refKey).toContain(":ref:")
      expect(quote.factorKey).toBe(refKey)
      // Its price id cannot say so: what the old re-derivation saved under.
      expect(routedPriceIdOf(quote.priceId)?.hasRefVideo).toBe(false)
      expect(h.raised).toEqual([refKey])
      expect(h.raised.some((k) => k.includes(":noref:"))).toBe(false)
      expect(h.alerts).toHaveBeenCalledWith(expect.objectContaining({ kind: "price-increase", factorKey: refKey }))
    })

    it("without a reference video: the :noref: key", async () => {
      await sendAndSettle(model, resolution, false)
      expect(h.raised).toEqual([priceFactorKey({ model, resolution, hasRefVideo: false, kind: "generate" })])
      expect(h.raised[0]).toContain(":noref:")
    })
  })

  describe.each(REF_ID_MODELS)("$model (its price id carries -ref): as before", ({ model, resolution }) => {
    it.each([true, false])("reference video %s: the key its quote read, the same key its price id says", async (withRef) => {
      const quote = await sendAndSettle(model, resolution, withRef)
      const key = priceFactorKey({ model, resolution, hasRefVideo: withRef, kind: "generate" })
      expect(h.raised).toEqual([key])
      expect(key).toContain(withRef ? ":ref:" : ":noref:")
      expect(priceFactorKey(routedPriceIdOf(quote.priceId)!)).toBe(key)
    })
  })

  it("a request with no resolution raises the key its quote read (`default`), not the resolution its price id names", async () => {
    const quote = await sendAndSettle("seedance-2-5", undefined, false)
    expect(quote.factorKey).toBe("seedance-2-5:default:noref:generate")
    expect(routedPriceIdOf(quote.priceId)?.resolution).toBe("720p")
    expect(h.raised).toEqual(["seedance-2-5:default:noref:generate"])
  })

  it("MiniMax H3 at 768P raises the key its quote read, not the spelling its price id uses", async () => {
    const quote = await sendAndSettle("minimax-h3", "768P", false)
    expect(quote.factorKey).toBe("minimax-h3:768P:noref:generate")
    expect(routedPriceIdOf(quote.priceId)?.resolution).toBe("768p")
    expect(h.raised).toEqual(["minimax-h3:768P:noref:generate"])
  })

  it("every routable model, with and without a reference video: the raised key is the key its quote read", async () => {
    for (const model of ROUTABLE_VIDEO_MODELS) {
      for (const withRef of [true, false]) {
        h.db = createFakeTables()
        h.raised = []
        const quote = await sendAndSettle(model, "720p", withRef)
        expect(h.raised, `${model} ref=${withRef}`).toEqual([quote.factorKey])
        expect(quote.factorKey, `${model} ref=${withRef}`).toBe(priceFactorKey({ model, resolution: "720p", hasRefVideo: withRef, kind: "generate" }))
        // A reference video makes its own key only where the routed run bills it.
        expect(quote.factorKey.includes(":ref:"), `${model} ref=${withRef}`).toBe(withRef && routedRunBillsReferenceVideoSeconds(model))
      }
    }
  })

  it("a segment whose start kept no key (sent before the key was kept) is charged and alerted, and raises no factor", async () => {
    const token = runToken("wan-3")
    // A start as it was written before: its quote, no key.
    h.db!.tables.video_route_ledger = [{ job_id: JOB, env: "production", kind: "start", send: 1, key: "seg-1", price_id: "wan-3:5s:720p", quote_factor: 1, quoted_usd: QUOTE_USD, credits: 100, detail: null }]
    await recordRouteTask(JOB, 1, "task-1", BILL_USD, "seg-1", undefined, "receipt")
    await settleRoutedRunJob("log", JOB, token)
    expect(h.raised).toEqual([])
    const alert = h.alerts.mock.calls.map((c) => c[0]).find((a) => a.kind === "price-increase")
    expect(alert).toBeDefined()
    expect(alert).not.toHaveProperty("factorKey")
  })

  it("a segment billed within its quote raises nothing", async () => {
    h.usd = BILL_USD
    await sendAndSettle("wan-3", "720p", true)
    expect(h.raised).toEqual([])
  })
})
