/**
 * "First Remake on us" — the request side (first-remake-offer.ts): which runs
 * the offer covers, the cover a quote needs, the admit decision, the grant and
 * its undo, the fields the balance and the estimate carry, and the sweep's
 * alert; 948's price ceiling and `needs_claim`. The money itself moves in the
 * database (migrations 684, 948 and 949), proved by
 * supabase/tests/first-remake-offer.behavior.sql,
 * supabase/tests/first-remake-failed-run-return.behavior.sql and
 * backend/scripts/verify-first-remake-offer-concurrency.mjs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const h = vi.hoisted(() => ({
  rpcCalls: [] as Array<{ name: string; args: unknown }>,
  rpc: new Map<string, { data: unknown; error: unknown } | (() => never)>(),
  invalidated: [] as string[],
  /** The run job's read at the take: what it answers, and what it was asked. */
  job: { data: null, error: null } as { data: unknown; error: unknown } | (() => never),
  jobReads: [] as Array<{ table: string; select: string; eq: Array<[string, unknown]> }>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async (name: string, args: unknown) => {
      h.rpcCalls.push({ name, args })
      const answer = h.rpc.get(name)
      if (typeof answer === "function") return answer()
      return answer ?? { data: null, error: null }
    }),
    from: vi.fn((table: string) => {
      const read = { table, select: "", eq: [] as Array<[string, unknown]> }
      h.jobReads.push(read)
      const chain = {
        select: (cols: string) => { read.select = cols; return chain },
        eq: (col: string, v: unknown) => { read.eq.push([col, v]); return chain },
        maybeSingle: async () => (typeof h.job === "function" ? h.job() : h.job),
      }
      return chain
    }),
  },
}))
vi.mock("@/ee/billing/balance-cache.js", () => ({
  invalidateBalanceCache: (id: string) => { h.invalidated.push(id) },
}))

import Fastify from "fastify"
import { _resetPluginSupportsForTests, setPluginSupports } from "../../../lib/private-plugins/supports-registry.js"
import {
  FIRST_REMAKE_ALLOWED_DELIVERED_RUNS,
  FIRST_REMAKE_OPTION_LOCKED_MESSAGE,
  FIRST_REMAKE_OPTION_LOCKED_MESSAGE_DELIVERED,
  FIRST_REMAKE_ALLOWED_RUNS,
  registerFirstRemakeEstimateHook,
  FIRST_REMAKE_OPTION_LOCKED,
  abandonFirstRemakeCover,
  coverNeeded,
  firstRemakeAdmit,
  firstRemakeOfferForBalance,
  firstRemakeOfferForEstimate,
  firstRemakeRunAllowed,
  takeFirstRemakeOffer,
  resetFirstRemakeSchemaCheck,
  isAbsentSchemaError,
  firstRemakeOfferStatus,
  firstRemakeCoverAvailable,
  firstRemakeLockedMessage,
  firstRemakeRunCovered,
  expectedCreditsOf,
  expectedCreditsOfRecord,
  isVideoRemakeEstimateRequest,
  isVideoRemakeRunRequest,
  pendingFirstRemakeCover,
  quoteCreditsOf,
  readsDeliveredResolution,
  sweepFirstRemakeOffers,
} from "../first-remake-offer.js"

const USER = "user-1"

/** The offer's status as the database answers it; `ceiling` as 948 adds it (left out: a database before 948). */
function status(state: string, balance = 300, ceiling?: number) {
  h.rpc.set("first_remake_offer_status", { data: { state, balance, ...(ceiling === undefined ? {} : { price_ceiling: ceiling }) }, error: null })
}

/** The quote the run job recorded (input_data.__castSwapQuote), as the take reads it. */
function recordedQuote(quote: Record<string, unknown> | null) {
  h.job = { data: { quote }, error: null }
}

function runReq(body: unknown, url = "/v1/video-remake"): Record<string, unknown> {
  return { userId: USER, method: "POST", url, routeOptions: { url }, body, headers: {} }
}

const PRISM_PREVIEW = { videoUrl: "https://x/clip.mp4", roles: [], preview: true }

beforeEach(() => {
  resetFirstRemakeSchemaCheck()
  h.rpcCalls.length = 0
  h.rpc.clear()
  h.invalidated.length = 0
  h.job = { data: null, error: null }
  h.jobReads.length = 0
})

describe("firstRemakeRunAllowed — the runs the offer covers", () => {
  it.each([
    ["Prism preview, engine and resolution left out", { preview: true }],
    ["Prism preview at 480p", { preview: true, engine: "nodaro-prism", resolution: "480p" }],
    ["Prism 480p draft preview", { preview: true, resolution: "480p", draft: true }],
    ["Prism legacy quality draft", { preview: true, quality: "draft" }],
    ["Prism by an earlier id", { preview: true, engine: "motion-prism" }],
    ["Prism by the internal id", { preview: true, engine: "seedance-2-5", resolution: "480p" }],
    ["Pulse preview, resolution left out", { preview: true, engine: "nodaro-pulse" }],
    ["Pulse preview at 720p", { preview: true, engine: "nodaro-pulse", resolution: "720p" }],
    ["Pulse by the internal id", { preview: true, engine: "kling-4", resolution: "720p" }],
    ["a Wave preview, resolution left out", { preview: true, engine: "nodaro-wave" }],
    ["a Wave preview at 480p", { preview: true, engine: "nodaro-wave", resolution: "480p" }],
    ["Wave by the internal id", { preview: true, engine: "happywan", resolution: "480p" }],
    ["every other option is free", { preview: true, roles: [{ kind: "person", images: ["a"] }], direction: "anime", steps: { sheets: true }, prepareReferences: true }],
  ])("allows %s", (_label, body) => {
    expect(firstRemakeRunAllowed(body)).toBe(true)
  })

  it.each([
    ["a full-length Prism run", { engine: "nodaro-prism" }],
    ["preview false", { preview: false }],
    ["Prism 720p", { preview: true, resolution: "720p" }],
    ["Prism 1080p", { preview: true, engine: "nodaro-prism", resolution: "1080p" }],
    ["Pulse 1080p", { preview: true, engine: "nodaro-pulse", resolution: "1080p" }],
    ["a full-length Pulse run", { engine: "nodaro-pulse", resolution: "720p" }],
    ["an unknown engine", { preview: true, engine: "veo-9" }],
    ["no body", undefined],
  ])("refuses %s", (_label, body) => {
    expect(firstRemakeRunAllowed(body)).toBe(false)
  })

  it.each([
    ["a Wave preview the engine makes at 720p", { preview: true, engine: "nodaro-wave", resolution: "720p" }],
    ["a full-length Wave run", { engine: "nodaro-wave", resolution: "480p" }],
    ["a Wave draft", { preview: true, engine: "nodaro-wave", draft: true }],
    ["a Wave Prime preview", { preview: true, engine: "nodaro-wave-prime" }],
    ["a Wave Prime preview at 480p", { preview: true, engine: "nodaro-wave-prime", resolution: "480p" }],
    ["a Wave Prime preview at 720p", { preview: true, engine: "nodaro-wave-prime", resolution: "720p" }],
    ["a Prism Flash preview", { preview: true, engine: "nodaro-prism-flash", resolution: "480p" }],
    ["a Pulse Flash preview", { preview: true, engine: "nodaro-pulse-flash", resolution: "720p" }],
  ])("does not cover %s: not one of the covered runs", (_label, body) => {
    expect(firstRemakeRunAllowed(body)).toBe(false)
  })

  it("names exactly the three allowed runs", () => {
    expect(FIRST_REMAKE_ALLOWED_RUNS).toEqual([
      { engine: "nodaro-prism", resolution: "480p", preview: true },
      { engine: "nodaro-pulse", resolution: "720p", preview: true },
      { engine: "nodaro-wave", resolution: "480p", preview: true },
    ])
  })
})

describe("firstRemakeRunAllowed — a request read the new way (resolution = the size delivered)", () => {
  const DELIVERS = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p" as const], trendRun: true, upscaleChoice: true, deliveredResolution: true }
  beforeEach(() => setPluginSupports({ castSwap: DELIVERS } as never))
  afterEach(() => _resetPluginSupportsForTests())

  it.each([
    ["Prism preview, resolution left out (delivered at 720p)", { preview: true }],
    ["Prism preview delivered at 720p", { preview: true, engine: "nodaro-prism", resolution: "720p" }],
    ["Prism preview at 480p (a deployment that offers no step)", { preview: true, resolution: "480p" }],
    ["Pulse preview at 720p", { preview: true, engine: "nodaro-pulse", resolution: "720p" }],
    ["Pulse preview, resolution left out", { preview: true, engine: "nodaro-pulse" }],
    ["Wave preview at 720p", { preview: true, engine: "nodaro-wave", resolution: "720p" }],
    ["Wave preview at 720p, Economy", { preview: true, engine: "nodaro-wave", resolution: "720p", quality: "economy" }],
    ["Wave preview at 480p", { preview: true, engine: "nodaro-wave", resolution: "480p" }],
    ["Wave preview, resolution left out", { preview: true, engine: "nodaro-wave" }],
  ])("allows %s", (_label, body) => {
    expect(firstRemakeRunAllowed(body)).toBe(true)
  })

  it.each([
    ["Prism 1080p", { preview: true, resolution: "1080p" }],
    ["Prism 4K", { preview: true, resolution: "4k" }],
    ["Pulse 1080p", { preview: true, engine: "nodaro-pulse", resolution: "1080p" }],
    ["Pulse 4K", { preview: true, engine: "nodaro-pulse", resolution: "4k" }],
    ["a full-length Prism run at 720p", { resolution: "720p" }],
    ["a Full Wave preview at 720p", { preview: true, engine: "nodaro-wave", resolution: "720p", quality: "full" }],
    ["a Wave preview at 1080p", { preview: true, engine: "nodaro-wave", resolution: "1080p" }],
    ["a full-length Wave run at 720p", { engine: "nodaro-wave", resolution: "720p" }],
    ["a Wave Prime preview at 720p", { preview: true, engine: "nodaro-wave-prime", resolution: "720p" }],
  ])("refuses %s", (_label, body) => {
    expect(firstRemakeRunAllowed(body)).toBe(false)
  })

  it("covers the stepped-up Prism run only: quality economy as no quality, never quality full", () => {
    expect(firstRemakeRunAllowed({ preview: true, quality: "economy" })).toBe(true)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p", quality: "economy" })).toBe(true)
    expect(firstRemakeRunAllowed({ preview: true, quality: "full" })).toBe(false)
    // However the body would be read here: an `upscale` key the engine ignores never lets a Full run through.
    for (const upscale of ["next", "off", true]) {
      expect(firstRemakeRunAllowed({ preview: true, upscale, quality: "full" }), String(upscale)).toBe(false)
      expect(firstRemakeRunAllowed({ preview: true, upscale, resolution: "720p", quality: "full" }), String(upscale)).toBe(false)
    }
    expect(firstRemakeRunAllowed({ preview: true, engine: "nodaro-prism", resolution: "720p", quality: "full" })).toBe(false)
    // At 480p there is no step: the same run either way.
    expect(firstRemakeRunAllowed({ preview: true, resolution: "480p", quality: "full" })).toBe(true)
    // Nodaro Pulse makes 720p itself either way: the same run.
    expect(firstRemakeRunAllowed({ preview: true, engine: "nodaro-pulse", resolution: "720p", quality: "full" })).toBe(true)
  })

  it("reads a body that still sends upscale, a draft and a trend run exactly as before", () => {
    // Old mode: the engine's size. Prism 720p is a larger engine run, never covered; 480p is.
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p", upscale: "next" })).toBe(false)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p", upscale: "off" })).toBe(false)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "480p", upscale: "next" })).toBe(true)
    expect(firstRemakeRunAllowed({ preview: true, upscale: "off" })).toBe(true)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p", draft: true })).toBe(false)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "480p", draft: true })).toBe(true)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p", trendRun: { slug: "x" } })).toBe(false)
  })

  it("a trend run that says it is read by the size delivered, on an engine that reads trend runs so: judged the delivered way", () => {
    const marked = (over: Record<string, unknown>) => ({ preview: true, draft: false, trendRun: { display: {}, delivered: true }, ...over })
    // The marker alone is not enough: the engine must read trend runs that way too (else, as before: the engine's size).
    expect(firstRemakeRunAllowed(marked({ resolution: "720p" }))).toBe(false)
    expect(firstRemakeRunAllowed(marked({ resolution: "480p" }))).toBe(true)
    setPluginSupports({ castSwap: { ...DELIVERS, trendDeliveredResolution: true } } as never)
    expect(firstRemakeRunAllowed(marked({ resolution: "720p" }))).toBe(true)
    expect(firstRemakeRunAllowed(marked({ resolution: "480p" }))).toBe(true)
    expect(firstRemakeRunAllowed(marked({ resolution: "1080p" }))).toBe(false)
    expect(firstRemakeRunAllowed(marked({ resolution: "4k" }))).toBe(false)
    expect(firstRemakeRunAllowed(marked({ engine: "nodaro-pulse", resolution: "720p" }))).toBe(true)
    expect(firstRemakeRunAllowed(marked({ engine: "nodaro-pulse", resolution: "1080p" }))).toBe(false)
    expect(firstRemakeRunAllowed(marked({ preview: false, resolution: "720p" }))).toBe(false)
    // A trend run without the marker (a draft, or one composed the old way): the engine's size, as before.
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p", draft: false, trendRun: { display: {} } })).toBe(false)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "480p", draft: true, trendRun: { display: {} } })).toBe(true)
    expect(readsDeliveredResolution(marked({ resolution: "720p" }))).toBe(true)
    expect(readsDeliveredResolution({ preview: true, resolution: "720p", trendRun: { display: {} } })).toBe(false)
  })

  it("an engine without delivered sizes reads every body as before", () => {
    _resetPluginSupportsForTests()
    expect(firstRemakeRunAllowed({ preview: true, resolution: "720p" })).toBe(false)
    expect(firstRemakeRunAllowed({ preview: true, resolution: "480p" })).toBe(true)
  })

  it("the balance adds the covered runs by the size delivered, beside the engine's sizes", async () => {
    status("available")
    expect(await firstRemakeOfferForBalance(USER, undefined)).toEqual({ status: "available", allowed: FIRST_REMAKE_ALLOWED_RUNS, allowedDelivered: FIRST_REMAKE_ALLOWED_DELIVERED_RUNS })
    expect(FIRST_REMAKE_ALLOWED_DELIVERED_RUNS).toEqual([
      { engine: "nodaro-prism", resolution: "720p", preview: true },
      { engine: "nodaro-pulse", resolution: "720p", preview: true },
      { engine: "nodaro-wave", resolution: "480p", preview: true },
      { engine: "nodaro-wave", resolution: "720p", preview: true },
    ])
    _resetPluginSupportsForTests()
    expect(await firstRemakeOfferForBalance(USER, undefined)).toEqual({ status: "available", allowed: FIRST_REMAKE_ALLOWED_RUNS })
  })

  it("a refused run is told the covered sizes in the words of its own request", async () => {
    status("available", 0)
    const locked = await firstRemakeAdmit(runReq({ ...PRISM_PREVIEW, resolution: "1080p" }) as never, undefined, 500)
    expect(locked).toMatchObject({ kind: "locked", body: { error: { code: FIRST_REMAKE_OPTION_LOCKED, message: FIRST_REMAKE_OPTION_LOCKED_MESSAGE_DELIVERED } } })
    const old = await firstRemakeAdmit(runReq({ ...PRISM_PREVIEW, resolution: "1080p", upscale: "off" }) as never, undefined, 500)
    expect(old).toMatchObject({ kind: "locked", body: { error: { message: FIRST_REMAKE_OPTION_LOCKED_MESSAGE } } })
    expect(await firstRemakeAdmit(runReq({ ...PRISM_PREVIEW, resolution: "720p" }) as never, undefined, 500)).toEqual({ kind: "cover", cover: 500 })
  })
})

describe("the quote and the cover", () => {
  it("covers quote − balance, never negative, never an overdrawn balance", () => {
    expect(coverNeeded(520, 300)).toBe(220)
    expect(coverNeeded(300, 300)).toBe(0)
    expect(coverNeeded(200, 300)).toBe(0)
    expect(coverNeeded(520, 0)).toBe(520)
    expect(coverNeeded(520, -10)).toBe(0)
    expect(coverNeeded(519.2, 300)).toBe(220)
  })

  it("prices the same sum the admit checks: holds + privacy + the sheet retry", () => {
    expect(quoteCreditsOf({ totalCredits: 400, privacyCredits: 60, referencesRetryCredits: 20 })).toBe(480)
    expect(quoteCreditsOf({ totalCredits: 400 })).toBe(400)
    expect(quoteCreditsOf({ expectedCredits: 400 })).toBeNull()
  })
})

describe("the routes", () => {
  it("knows the run and the quote under both prefixes", () => {
    for (const url of ["/v1/video-remake", "/v1/cast-swap"]) expect(isVideoRemakeRunRequest(runReq({}, url) as never)).toBe(true)
    for (const url of ["/v1/video-remake/estimate", "/v1/cast-swap/estimate"]) {
      expect(isVideoRemakeEstimateRequest(runReq({}, url) as never)).toBe(true)
      expect(isVideoRemakeRunRequest(runReq({}, url) as never)).toBe(false)
    }
    expect(isVideoRemakeRunRequest(runReq({}, "/v1/cast-swap/:jobId/full-quality") as never)).toBe(false)
    expect(isVideoRemakeRunRequest({ ...runReq({}), method: "GET" } as never)).toBe(false)
  })
})

describe("firstRemakeAdmit", () => {
  it("admits a covered run with its cover pending on the request", async () => {
    status("available", 300)
    const req = runReq(PRISM_PREVIEW)
    expect(await firstRemakeAdmit(req as never, undefined, 520)).toEqual({ kind: "cover", cover: 220 })
    expect(pendingFirstRemakeCover(req as never)).toEqual({ quote: 520, cover: 220, balance: 300, priceCeiling: null })
  })

  it("carries the database's price ceiling to the take, and names it in a refusal", async () => {
    status("available", 300, 800)
    const req = runReq(PRISM_PREVIEW)
    expect(await firstRemakeAdmit(req as never, undefined, 520)).toEqual({ kind: "cover", cover: 220 })
    expect(pendingFirstRemakeCover(req as never)).toEqual({ quote: 520, cover: 220, balance: 300, priceCeiling: 800 })
    const locked = await firstRemakeAdmit(runReq({ ...PRISM_PREVIEW, preview: false }) as never, undefined, 900)
    expect(locked).toMatchObject({ kind: "locked", body: { error: { code: FIRST_REMAKE_OPTION_LOCKED, message: firstRemakeLockedMessage(false, 800) } } })
  })

  it("refuses a run outside the covered options with its own 402", async () => {
    status("available", 300)
    const req = runReq({ ...PRISM_PREVIEW, preview: false })
    const verdict = await firstRemakeAdmit(req as never, undefined, 900)
    expect(verdict).toMatchObject({ kind: "locked", statusCode: 402 })
    expect((verdict as { body: { error: { code: string }; required: number; balance: number } }).body).toMatchObject({
      error: { code: FIRST_REMAKE_OPTION_LOCKED },
      required: 900,
      balance: 300,
    })
    expect(pendingFirstRemakeCover(req as never)).toBeUndefined()
  })

  it.each(["used", "in_use", "not_eligible", "needs_claim"])("changes nothing when the offer is %s", async (state) => {
    status(state)
    expect(await firstRemakeAdmit(runReq(PRISM_PREVIEW) as never, undefined, 520)).toBeNull()
  })

  it("changes nothing when the state cannot be read", async () => {
    h.rpc.set("first_remake_offer_status", { data: null, error: { message: "down" } })
    expect(await firstRemakeAdmit(runReq(PRISM_PREVIEW) as never, undefined, 520)).toBeNull()
  })

  it("is never a workspace's or a deployment's", async () => {
    status("available")
    const ws = { payer: "workspace", userId: USER, workspaceId: "w" }
    const dep = { payer: "deployment", userId: USER, payerId: "op" }
    expect(await firstRemakeAdmit(runReq(PRISM_PREVIEW) as never, ws as never, 520)).toBeNull()
    expect(await firstRemakeAdmit(runReq(PRISM_PREVIEW) as never, dep as never, 520)).toBeNull()
    expect(h.rpcCalls).toHaveLength(0)
  })

  it("is only the run's: another route is never read", async () => {
    status("available")
    expect(await firstRemakeAdmit(runReq(PRISM_PREVIEW, "/v1/generate-video") as never, undefined, 520)).toBeNull()
    expect(h.rpcCalls).toHaveLength(0)
  })
})

describe("taking the offer (the run job's fee reservation)", () => {
  it("a run admitted for its cover takes it with the quote, once, and forgets it", async () => {
    status("available", 300)
    const req = runReq(PRISM_PREVIEW)
    await firstRemakeAdmit(req as never, undefined, 520)
    h.rpcCalls.length = 0
    expect(await takeFirstRemakeOffer(req as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(h.rpcCalls).toEqual([{ name: "grant_first_remake_cover", args: { p_user_id: USER, p_job_id: "job-1", p_quote: 520 } }])
    expect(h.invalidated).toEqual([USER])
    expect(pendingFirstRemakeCover(req as never)).toBeUndefined()
    // A database before 948 (no ceiling): the job's quote is never read.
    expect(h.jobReads).toEqual([])
  })

  it("an affordable run (nothing pending) still asks: the first run takes the offer with no quote", async () => {
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW) as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(h.rpcCalls).toEqual([{ name: "grant_first_remake_cover", args: { p_user_id: USER, p_job_id: "job-1", p_quote: null } }])
  })

  it("an affordable run is never refused for the offer, whatever the RPC answers", async () => {
    h.rpc.set("grant_first_remake_cover", { data: null, error: { message: "FIRST_REMAKE_UNAVAILABLE: x" } })
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW) as never, "job-1", "cast-swap")).toEqual({ ok: true })
    h.rpc.set("grant_first_remake_cover", () => { throw new Error("down") })
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW) as never, "job-1", "cast-swap")).toEqual({ ok: true })
  })

  it("a run admitted for its cover that cannot take it says so", async () => {
    status("available", 300)
    const req = runReq(PRISM_PREVIEW)
    await firstRemakeAdmit(req as never, undefined, 520)
    h.rpc.set("grant_first_remake_cover", { data: null, error: { message: "FIRST_REMAKE_UNAVAILABLE: taken" } })
    expect(await takeFirstRemakeOffer(req as never, "job-1", "cast-swap")).toEqual({
      ok: false,
      statusCode: 402,
      body: { error: { code: "insufficient_credits", message: "Insufficient credits" }, required: 520 },
    })
  })

  it("only the run route, the cast-swap fee, a personal payer", async () => {
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW, "/v1/generate-video") as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW) as never, "job-1", "seedance-2-5")).toEqual({ ok: true })
    expect(await takeFirstRemakeOffer({ ...runReq(PRISM_PREVIEW), billingContext: { payer: "workspace" } } as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(h.rpcCalls).toHaveLength(0)
  })

  it("abandon finalizes the job as failed and never throws", async () => {
    h.rpc.set("finalize_first_remake_offer", () => { throw new Error("network") })
    await expect(abandonFirstRemakeCover(USER, "job-1")).resolves.toBeUndefined()
    expect(h.rpcCalls).toEqual([{ name: "finalize_first_remake_offer", args: { p_job_id: "job-1", p_abandoned: true } }])
    expect(h.invalidated).toEqual([USER])
  })
})

describe("the price ceiling (948): taking the offer holds the run's expected price to it", () => {
  async function admitted(quote = 520, ceiling = 800) {
    status("available", 300, ceiling)
    const req = runReq(PRISM_PREVIEW)
    await firstRemakeAdmit(req as never, undefined, quote)
    h.rpcCalls.length = 0
    return req
  }

  it("expected 799: covered, the offer taken with the admitted quote", async () => {
    const req = await admitted()
    recordedQuote({ v: 1, totalCredits: 900, expectedCredits: 799, breakdown: {} })
    expect(await takeFirstRemakeOffer(req as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(h.rpcCalls).toEqual([{ name: "grant_first_remake_cover", args: { p_user_id: USER, p_job_id: "job-1", p_quote: 520 } }])
    expect(h.jobReads).toEqual([{ table: "jobs", select: "quote:input_data->__castSwapQuote", eq: [["id", "job-1"], ["user_id", USER]] }])
  })

  it("expected 800: refused with first_remake_option_locked, nothing granted", async () => {
    const req = await admitted()
    recordedQuote({ v: 1, totalCredits: 900, expectedCredits: 800, breakdown: {} })
    expect(await takeFirstRemakeOffer(req as never, "job-1", "cast-swap")).toEqual({
      ok: false,
      statusCode: 402,
      body: { error: { code: FIRST_REMAKE_OPTION_LOCKED, message: firstRemakeLockedMessage(false, 800) }, required: 520, balance: 300 },
    })
    expect(h.rpcCalls).toEqual([])
    expect(pendingFirstRemakeCover(req as never)).toBeUndefined()
  })

  it("a record without an expected price is held to its hold; a job without a readable record to the admitted quote", async () => {
    recordedQuote({ v: 1, totalCredits: 800, breakdown: {} })
    expect(await takeFirstRemakeOffer((await admitted()) as never, "job-1", "cast-swap")).toMatchObject({ ok: false, body: { error: { code: FIRST_REMAKE_OPTION_LOCKED } } })
    recordedQuote(null)
    expect(await takeFirstRemakeOffer((await admitted(520)) as never, "job-1", "cast-swap")).toEqual({ ok: true })
    recordedQuote({ v: 2, totalCredits: 10 })
    expect(await takeFirstRemakeOffer((await admitted(900)) as never, "job-1", "cast-swap")).toMatchObject({ ok: false, body: { required: 900 } })
    h.job = () => { throw new Error("down") }
    expect(await takeFirstRemakeOffer((await admitted(900)) as never, "job-1", "cast-swap")).toMatchObject({ ok: false, body: { required: 900 } })
    h.job = { data: null, error: { message: "boom" } }
    expect(await takeFirstRemakeOffer((await admitted(520)) as never, "job-1", "cast-swap")).toEqual({ ok: true })
  })

  it("a run its balance pays (nothing pending) takes the offer as before, whatever its price", async () => {
    status("available", 2000, 800)
    recordedQuote({ v: 1, totalCredits: 1500, expectedCredits: 1500, breakdown: {} })
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW) as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(h.jobReads).toEqual([])
    expect(h.rpcCalls).toEqual([{ name: "grant_first_remake_cover", args: { p_user_id: USER, p_job_id: "job-1", p_quote: null } }])
  })
})

describe("firstRemakeRunCovered — the one rule the estimate and the take share", () => {
  it("covers a covered run expected under the ceiling, never at it", () => {
    expect(firstRemakeRunCovered(PRISM_PREVIEW, 799, 800)).toBe(true)
    expect(firstRemakeRunCovered(PRISM_PREVIEW, 799.5, 800)).toBe(true)
    expect(firstRemakeRunCovered(PRISM_PREVIEW, 800, 800)).toBe(false)
    expect(firstRemakeRunCovered(PRISM_PREVIEW, 5000, 800)).toBe(false)
  })
  it("a run outside the covered options is never covered, however cheap", () => {
    expect(firstRemakeRunCovered({ ...PRISM_PREVIEW, preview: false }, 10, 800)).toBe(false)
  })
  it("no ceiling (a database before 948): the options alone, as before", () => {
    expect(firstRemakeRunCovered(PRISM_PREVIEW, 5000, null)).toBe(true)
    expect(firstRemakeRunCovered({ ...PRISM_PREVIEW, preview: false }, 10, null)).toBe(false)
  })
  it("the expected price of a quote: expectedCredits, else totalCredits", () => {
    expect(expectedCreditsOf({ totalCredits: 900, expectedCredits: 640 })).toBe(640)
    expect(expectedCreditsOf({ totalCredits: 900 })).toBe(900)
    expect(expectedCreditsOf({ totalCredits: 900, expectedCredits: "640" })).toBe(900)
    expect(expectedCreditsOf({})).toBeNull()
  })
  it("the expected price of a recorded quote, as the database reads it for a failed first run's return (949)", () => {
    // The same records as supabase/tests/first-remake-failed-run-return.behavior.sql, section J: the database
    // function `first_remake_run_expected_credits` must read each of them as this does. Change both together.
    expect(expectedCreditsOfRecord({ v: 1, totalCredits: 1200, expectedCredits: 799, breakdown: {} })).toBe(799)
    expect(expectedCreditsOfRecord({ v: 1, totalCredits: 600, breakdown: {} })).toBe(600)
    expect(expectedCreditsOfRecord({ v: 1, totalCredits: 900, expectedCredits: "100" })).toBe(900)
    expect(expectedCreditsOfRecord({ v: 1, totalCredits: 900, expectedCredits: -5 })).toBe(900)
    expect(expectedCreditsOfRecord({ v: 2, totalCredits: 100, expectedCredits: 100 })).toBeNull()
    expect(expectedCreditsOfRecord({ v: 1, expectedCredits: 100 })).toBeNull()
    expect(expectedCreditsOfRecord({ v: "1", totalCredits: 100 })).toBeNull()
    expect(expectedCreditsOfRecord("a string")).toBeNull()
    expect(expectedCreditsOfRecord(null)).toBeNull()
    expect(expectedCreditsOfRecord(undefined)).toBeNull()
  })
  it("the refusal names the ceiling once the database has one, and is the text of before without", () => {
    expect(firstRemakeLockedMessage(false, null)).toBe(FIRST_REMAKE_OPTION_LOCKED_MESSAGE)
    expect(firstRemakeLockedMessage(true, null)).toBe(FIRST_REMAKE_OPTION_LOCKED_MESSAGE_DELIVERED)
    expect(firstRemakeLockedMessage(false, 800)).toBe(
      "Your first Remake on us covers a 4-second preview with Nodaro Prism or Nodaro Wave at 480p, or Nodaro Pulse at 720p, estimated at under 800 credits. Add credits to run this one.",
    )
    expect(firstRemakeLockedMessage(true, 800)).toBe(
      "Your first Remake on us covers a 4-second preview at 720p with Nodaro Prism, Nodaro Pulse or Nodaro Wave, estimated at under 800 credits. Add credits to run this one.",
    )
  })
})

describe("the offer's status", () => {
  it("reads the state, the balance and the ceiling; a ceiling absent or malformed is none", async () => {
    status("available", 300, 800)
    expect(await firstRemakeOfferStatus(USER)).toEqual({ state: "available", balance: 300, priceCeiling: 800 })
    status("needs_claim", 0)
    expect(await firstRemakeOfferStatus(USER)).toEqual({ state: "needs_claim", balance: 0, priceCeiling: null })
    h.rpc.set("first_remake_offer_status", { data: { state: "available", balance: 300, price_ceiling: "800" }, error: null })
    expect(await firstRemakeOfferStatus(USER)).toEqual({ state: "available", balance: 300, priceCeiling: null })
    h.rpc.set("first_remake_offer_status", { data: { state: "something_new", balance: 300 }, error: null })
    expect(await firstRemakeOfferStatus(USER)).toBeNull()
  })

  it("with the functions absent (a database before 684): no field, no estimate, a run as before", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {})
    for (const name of ["first_remake_offer_status", "grant_first_remake_cover"]) {
      h.rpc.set(name, { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } })
    }
    expect(await firstRemakeOfferForBalance(USER, undefined)).toBeNull()
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 900, expectedCredits: 700 })).toBeNull()
    expect(await firstRemakeAdmit(runReq(PRISM_PREVIEW) as never, undefined, 520)).toBeNull()
    expect(await takeFirstRemakeOffer(runReq(PRISM_PREVIEW) as never, "job-1", "cast-swap")).toEqual({ ok: true })
    expect(h.jobReads).toEqual([])
    info.mockRestore()
  })
})

describe("the fields", () => {
  it("the balance carries the offer only while the account may take it", async () => {
    status("available")
    expect(await firstRemakeOfferForBalance(USER, undefined)).toEqual({ status: "available", allowed: FIRST_REMAKE_ALLOWED_RUNS })
    status("in_use")
    expect(await firstRemakeOfferForBalance(USER, undefined)).toEqual({ status: "in_use", allowed: FIRST_REMAKE_ALLOWED_RUNS })
    status("needs_claim")
    expect(await firstRemakeOfferForBalance(USER, undefined)).toEqual({ status: "needs_claim", allowed: FIRST_REMAKE_ALLOWED_RUNS })
    for (const state of ["used", "not_eligible"]) {
      status(state)
      expect(await firstRemakeOfferForBalance(USER, undefined)).toBeNull()
    }
    status("available")
    expect(await firstRemakeOfferForBalance(USER, { payer: "workspace" } as never)).toBeNull()
  })

  it("the estimate says what the offer would cover of this quote", async () => {
    status("available", 300)
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 400, privacyCredits: 120 })).toEqual({ allowed: true, coverCredits: 220 })
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 250 })).toEqual({ allowed: true, coverCredits: 0 })
    expect(await firstRemakeOfferForEstimate(USER, undefined, { preview: false }, { totalCredits: 900 })).toEqual({ allowed: false, coverCredits: 0 })
    status("used", 300)
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 900 })).toBeNull()
  })

  it("the estimate holds the expected price to the ceiling: 799 covered, 800 not", async () => {
    status("available", 300, 800)
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 900, expectedCredits: 799 })).toEqual({ allowed: true, coverCredits: 600 })
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 900, expectedCredits: 800 })).toEqual({ allowed: false, coverCredits: 0 })
    // A quote without an expected price: its hold.
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 800 })).toEqual({ allowed: false, coverCredits: 0 })
    // Before 948 (no ceiling): the options alone.
    status("available", 300)
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 900, expectedCredits: 800 })).toEqual({ allowed: true, coverCredits: 600 })
  })

  it("an account that has not claimed its signup credits gets no estimate field: the claim may yet be withheld", async () => {
    status("needs_claim", 0, 800)
    expect(await firstRemakeOfferForEstimate(USER, undefined, PRISM_PREVIEW, { totalCredits: 400, expectedCredits: 300 })).toBeNull()
  })
})

describe("sweepFirstRemakeOffers", () => {
  it("alerts once per shortfall it is handed, and never throws", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    h.rpc.set("sweep_first_remake_offers", {
      data: [
        { offer_id: "o1", user_id: USER, job_id: "j1", status: "in_use", reason: "finalize_error", detail: "boom" },
        { offer_id: "o2", user_id: USER, job_id: null, status: "in_use", reason: "in_use_too_long", detail: "cover remaining 9" },
      ],
      error: null,
    })
    const rows = await sweepFirstRemakeOffers()
    expect(rows).toHaveLength(2)
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("[ALERT] [first-remake] offer o1 (in_use, job j1): its end failed: boom"))
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("[ALERT] [first-remake] offer o2 (in_use, job deleted): in use for over 6 hours"))
    h.rpc.set("sweep_first_remake_offers", () => { throw new Error("down") })
    await expect(sweepFirstRemakeOffers()).resolves.toEqual([])
    errors.mockRestore()
  })
})

describe("registerFirstRemakeEstimateHook", () => {
  async function app() {
    const a = Fastify()
    a.addHook("preHandler", async (req) => { (req as { userId?: string }).userId = USER })
    registerFirstRemakeEstimateHook(a)
    for (const url of ["/v1/video-remake/estimate", "/v1/cast-swap/estimate"]) {
      a.post(url, async () => ({ totalCredits: 400, privacyCredits: 120, settlesLower: true }))
    }
    a.post("/v1/other/estimate", async () => ({ totalCredits: 400 }))
    a.post("/v1/video-remake/refused", async (_req, reply) => reply.status(400).send({ error: { code: "x" } }))
    return a
  }

  it("decorates the Video Remake quote (both prefixes) while the account may take the offer", async () => {
    status("available", 300)
    const a = await app()
    for (const url of ["/v1/video-remake/estimate", "/v1/cast-swap/estimate"]) {
      const res = await a.inject({ method: "POST", url, payload: PRISM_PREVIEW })
      expect(res.json()).toEqual({ totalCredits: 400, privacyCredits: 120, settlesLower: true, firstRemakeOffer: { allowed: true, coverCredits: 220 } })
    }
    await a.close()
  })

  it("keeps every field of the engine's quote beside the offer: motionRoute (why the price is higher) included", async () => {
    status("available", 300)
    const a = Fastify()
    a.addHook("preHandler", async (req) => { (req as { userId?: string }).userId = USER })
    registerFirstRemakeEstimateHook(a)
    a.post("/v1/video-remake/estimate", async () => ({ totalCredits: 400, settlesLower: true, motionRoute: { routed: true, people: 2 } }))
    const res = await a.inject({ method: "POST", url: "/v1/video-remake/estimate", payload: PRISM_PREVIEW })
    expect(res.json()).toEqual({ totalCredits: 400, settlesLower: true, motionRoute: { routed: true, people: 2 }, firstRemakeOffer: { allowed: true, coverCredits: 100 } })
    await a.close()
  })

  it("judges a trend run's injected body as the engine reads it: marked, by the size delivered", async () => {
    setPluginSupports({ castSwap: { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p"], trendRun: true, upscaleChoice: true, deliveredResolution: true, trendDeliveredResolution: true } } as never)
    status("available", 300)
    const a = await app()
    const trendBody = (resolution: string, delivered: boolean) => ({
      preview: true,
      resolution,
      draft: false,
      trendRun: { display: { trend: { id: "t", slug: "s", version: 1, name: "N" }, example: 1, slots: [] }, ...(delivered ? { delivered: true } : {}) },
    })
    const offer = async (payload: object) => (await a.inject({ method: "POST", url: "/v1/cast-swap/estimate", payload })).json().firstRemakeOffer
    expect(await offer(trendBody("720p", true))).toEqual({ allowed: true, coverCredits: 220 })
    expect(await offer(trendBody("1080p", true))).toEqual({ allowed: false, coverCredits: 0 })
    // Without the marker: the engine's size, as before (Prism's covered run is its 480p).
    expect(await offer(trendBody("720p", false))).toEqual({ allowed: false, coverCredits: 0 })
    expect(await offer(trendBody("480p", false))).toEqual({ allowed: true, coverCredits: 220 })
    await a.close()
    _resetPluginSupportsForTests()
  })

  it("leaves every other answer as it was", async () => {
    status("used", 300)
    const a = await app()
    expect((await a.inject({ method: "POST", url: "/v1/video-remake/estimate", payload: PRISM_PREVIEW })).json()).not.toHaveProperty("firstRemakeOffer")
    status("available", 300)
    expect((await a.inject({ method: "POST", url: "/v1/other/estimate", payload: PRISM_PREVIEW })).json()).toEqual({ totalCredits: 400 })
    expect((await a.inject({ method: "POST", url: "/v1/video-remake/refused", payload: PRISM_PREVIEW })).json()).toEqual({ error: { code: "x" } })
    h.rpc.set("first_remake_offer_status", { data: null, error: { message: "down" } })
    expect((await a.inject({ method: "POST", url: "/v1/video-remake/estimate", payload: PRISM_PREVIEW })).json()).not.toHaveProperty("firstRemakeOffer")
    await a.close()
  })
})

describe("firstRemakeCoverAvailable", () => {
  it("asks the database for the run's cover, personal payers only, and reads a failure as 0", async () => {
    h.rpc.set("first_remake_cover_available", { data: 120, error: null })
    expect(await firstRemakeCoverAvailable(USER, "job-1", undefined)).toBe(120)
    expect(h.rpcCalls).toEqual([{ name: "first_remake_cover_available", args: { p_user_id: USER, p_job_id: "job-1" } }])
    expect(await firstRemakeCoverAvailable(USER, "job-1", { payer: "workspace" } as never)).toBe(0)
    expect(await firstRemakeCoverAvailable(USER, undefined, undefined)).toBe(0)
    h.rpc.set("first_remake_cover_available", { data: null, error: { message: "down" } })
    expect(await firstRemakeCoverAvailable(USER, "job-1", undefined)).toBe(0)
    h.rpc.set("first_remake_cover_available", () => { throw new Error("down") })
    expect(await firstRemakeCoverAvailable(USER, "job-1", undefined)).toBe(0)
  })
})

describe("isAbsentSchemaError — only the function called, or the offer's table, missing", () => {
  it("PostgREST's not-in-the-schema-cache codes", () => {
    expect(isAbsentSchemaError({ code: "PGRST202", message: "Could not find the function" }, "first_remake_offer_status")).toBe(true)
    expect(isAbsentSchemaError({ code: "PGRST205", message: "Could not find the table" }, "first_remake_offer_status")).toBe(true)
  })
  it("Postgres' undefined function or table only when it names this call", () => {
    expect(isAbsentSchemaError({ code: "42883", message: "function public.first_remake_offer_status(uuid) does not exist" }, "first_remake_offer_status")).toBe(true)
    expect(isAbsentSchemaError({ code: "42P01", message: 'relation "first_remake_offers" does not exist' }, "grant_first_remake_cover")).toBe(true)
    expect(isAbsentSchemaError({ code: "42883", message: "function public.other_fn() does not exist" }, "first_remake_offer_status")).toBe(false)
    expect(isAbsentSchemaError({ code: "42P01", message: 'relation "jobs" does not exist' }, "grant_first_remake_cover")).toBe(false)
  })
  it("anything else is a real error (a missing column too)", () => {
    expect(isAbsentSchemaError({ code: "42703", message: "column does not exist" }, "first_remake_offer_status")).toBe(false)
    expect(isAbsentSchemaError({ code: "P0001", message: "FIRST_REMAKE_UNAVAILABLE: x" }, "grant_first_remake_cover")).toBe(false)
    expect(isAbsentSchemaError(null, "x")).toBe(false)
  })
  it("a real error is logged and answered as an error, not as no schema", async () => {
    const warns = vi.spyOn(console, "warn").mockImplementation(() => {})
    h.rpc.set("first_remake_offer_status", { data: null, error: { code: "42703", message: "column x does not exist" } })
    expect(await firstRemakeOfferStatus(USER)).toBeNull()
    expect(warns).toHaveBeenCalledWith(expect.stringContaining("first_remake_offer_status failed"))
    // It was not taken for an absent schema: the next call asks again.
    await firstRemakeOfferStatus(USER)
    expect(h.rpcCalls.filter((c) => c.name === "first_remake_offer_status")).toHaveLength(2)
    warns.mockRestore()
  })
})
