import { afterEach, beforeEach, describe, expect, it } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import {
  answerWithRetiredModelNotices,
  registerRetiredVideoProviderHook,
  takeRetiredModelNotices,
} from "../retired-video-provider.js"

/**
 * A request naming a retired video model runs as the model it became, and its
 * answer says so: in the route's own words where it has them, else through the
 * answer net (a correction of `provider` in `adjustments`). Telling changes
 * nothing that runs.
 */

const FAST = "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."
const FAST_ADJUSTMENT = { field: "provider", from: "veo3.1", to: "veo3_lite", reason: FAST }

let app: FastifyInstance
/** The body each route's handler was given. */
let seen: Array<Record<string, unknown>>

/** A route that runs the model its body names and opted into the answer net. */
const RUNS = { config: { retiredModelNotice: true } }

beforeEach(async () => {
  seen = []
  app = Fastify({ logger: false })
  registerRetiredVideoProviderHook(app)
  // A route with no words of its own for it: the net says it.
  app.post("/v1/plain-run", RUNS, async (req) => {
    seen.push(req.body as Record<string, unknown>)
    return { jobId: "job-1" }
  })
  // A route with adjustments of its own: the notice goes first, nothing of its own is lost.
  app.post("/v1/run-with-adjustments", RUNS, async () => ({
    jobId: "job-2",
    adjustments: [{ field: "resolution", from: "4k", to: "1080p", reason: "snapped" }],
  }))
  app.post("/v1/run-with-null-adjustments", RUNS, async () => ({ jobId: "job-6", adjustments: null }))
  // A route that says it in its own words: the net says nothing more.
  app.post("/v1/own-words", RUNS, async (req) => ({
    jobId: "job-3",
    told: takeRetiredModelNotices(req).map((n) => n.message),
  }))
  // A refusal says nothing of it.
  app.post("/v1/refused", RUNS, async (_req, reply) => reply.status(400).send({ error: { code: "validation_error", message: "no" } }))
  // An answer that is not a JSON object is left as it is.
  app.post("/v1/text", RUNS, async (_req, reply) => reply.type("text/plain").send("started"))
  app.post("/v1/list", RUNS, async () => [{ jobId: "job-4" }])
  app.post("/v1/odd-adjustments", RUNS, async () => ({ jobId: "job-5", adjustments: "none" }))
  // A route that names a model without running it at that model's price (a prompt helper,
  // an estimate, an admin setting): never opted in, so never told.
  app.post("/v1/names-a-model", async (req) => ({ ok: true, provider: (req.body as { provider?: unknown }).provider }))
  // A webhook's body is someone else's payload: never rewritten, never told.
  app.post("/v1/webhooks/:token", RUNS, async (req) => {
    seen.push(req.body as Record<string, unknown>)
    return { ok: true }
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: "POST", url, payload })

describe("a request naming a retired video model", () => {
  it("runs as the model it became, and the answer says so as a correction of provider", async () => {
    const res = await post("/v1/plain-run", { provider: "veo3.1", prompt: "dawn" })
    expect(res.statusCode).toBe(200)
    expect(seen[0]).toEqual({ provider: "veo3_lite", prompt: "dawn" })
    expect(res.json()).toEqual({ jobId: "job-1", adjustments: [FAST_ADJUSTMENT] })
    // The rewritten body is a valid answer: its length follows the new payload.
    expect(Number(res.headers["content-length"])).toBe(Buffer.byteLength(res.body))
  })

  it.each([
    ["veo3", "veo3_lite", "VEO 3.1 Quality is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."],
    ["seedance", "seedance-2-mini", "Seedance 1.5 Pro is retired. It runs as Seedance 2 Mini, at Seedance 2 Mini's price."],
    ["seedance-2-extend", "seedance-2-5-extend", "Seedance 2 Extend is retired. It runs as Seedance 2.5 Extend, at Seedance 2.5 Extend's price."],
  ])("names %s and the model it runs as, %s, by their display names", async (retired, runsAs, sentence) => {
    const res = await post("/v1/plain-run", { provider: retired })
    expect(seen[0]?.provider).toBe(runsAs)
    expect(res.json().adjustments).toEqual([{ field: "provider", from: retired, to: runsAs, reason: sentence }])
  })

  it("is said on an answer whose adjustments are null, as on one with none", async () => {
    const res = await post("/v1/run-with-null-adjustments", { provider: "veo3.1" })
    expect(res.json()).toEqual({ jobId: "job-6", adjustments: [FAST_ADJUSTMENT] })
  })

  it("is not said by a route that did not opt in: its answer is byte for byte the answer without the hook", async () => {
    const res = await post("/v1/names-a-model", { provider: "veo3.1" })
    // The id is rewritten as before (that is the rewrite's own job); nothing is added to the answer.
    expect(res.body).toBe(JSON.stringify({ ok: true, provider: "veo3_lite" }))
    expect(res.headers["content-length"]).toBe(String(Buffer.byteLength(res.body)))
  })

  it("is said first, before the route's own corrections, which are all kept", async () => {
    const res = await post("/v1/run-with-adjustments", { provider: "veo3.1" })
    expect(res.json().adjustments).toEqual([FAST_ADJUSTMENT, { field: "resolution", from: "4k", to: "1080p", reason: "snapped" }])
  })

  it("is said once: a route that says it in its own words gets no second copy", async () => {
    const res = await post("/v1/own-words", { provider: "veo3.1" })
    expect(res.json()).toEqual({ jobId: "job-3", told: [FAST] })
  })

  it("is not said on a refusal", async () => {
    const res = await post("/v1/refused", { provider: "veo3.1" })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: { code: "validation_error", message: "no" } })
  })

  it("leaves an answer that is not a JSON object as it was", async () => {
    expect((await post("/v1/text", { provider: "veo3.1" })).body).toBe("started")
    expect((await post("/v1/list", { provider: "veo3.1" })).json()).toEqual([{ jobId: "job-4" }])
    expect((await post("/v1/odd-adjustments", { provider: "veo3.1" })).json()).toEqual({ jobId: "job-5", adjustments: "none" })
  })

  it("leaves a webhook's payload as it came, and tells nothing", async () => {
    const res = await post("/v1/webhooks/abc", { provider: "veo3.1" })
    expect(seen[0]).toEqual({ provider: "veo3.1" })
    expect(res.json()).toEqual({ ok: true })
  })
})

describe("a request naming a model that is not retired", () => {
  it.each(["veo3_lite", "seedance-2-mini", "kling-4-5-preview-i2i", "VEO3.1", undefined])("says nothing for %s", async (provider) => {
    const res = await post("/v1/plain-run", provider === undefined ? { prompt: "dawn" } : { provider })
    // Byte for byte the route's own answer.
    expect(res.body).toBe(JSON.stringify({ jobId: "job-1" }))
    expect((await post("/v1/own-words", provider === undefined ? {} : { provider })).json()).toEqual({ jobId: "job-3", told: [] })
  })
})

describe("answerWithRetiredModelNotices", () => {
  it("leaves a payload it cannot read as it was", () => {
    expect(answerWithRetiredModelNotices("not json", [])).toBe("not json")
    expect(answerWithRetiredModelNotices("null", [])).toBe("null")
  })
})

// The net is attached to the opted-in routes alone: every other route's reply
// path is the one it had before (no hook, no added turn of the event loop).
describe("the answer net's reach", () => {
  it("adds no onSend hook to a route that did not opt in", async () => {
    const probe = Fastify({ logger: false })
    registerRetiredVideoProviderHook(probe)
    const hooks: Record<string, number> = {}
    probe.addHook("onRoute", (r) => {
      hooks[r.url] = r.onSend === undefined ? 0 : Array.isArray(r.onSend) ? r.onSend.length : 1
    })
    probe.post("/v1/runs", RUNS, async () => ({}))
    probe.post("/v1/names", async () => ({}))
    await probe.ready()
    expect(hooks).toEqual({ "/v1/runs": 1, "/v1/names": 0 })
    await probe.close()
  })
})
