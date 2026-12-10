import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { config } from "../config.js"
import { getRuntimeEnv } from "../runtime-env.js"
import { ALTERNATE_ROUTE_JOB_TYPES } from "../alternate-route-request.js"
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "../private-plugins/types.js"
import {
  PLATFORM_ROUTE_MAX_WAIT_SEC,
  bindRowlessRouteToken,
  decideVideoRoute,
  platformRouteWaitSec,
  foreignRowlessRouteToken,
  routeViewOf,
  rowlessRouteToken,
  rowlessRouteTokenOf,
  stampSettlesOnRoute,
  videoRouteRequestKey,
  videoRouteServiceOf,
  videoRouteStamp,
  videoRouteStampOf,
  type RouteView,
} from "../video-route-decision.js"
import {
  ROUTABLE_VIDEO_MODELS,
  defaultVideoRoutePolicy,
  parseVideoRoutePolicy,
  priceFactorKey,
  raisedPriceFactor,
  revertedVideoRoutePolicy,
  routingWidens,
  videoRouteChoiceFor,
  PRICE_FACTOR_MAX_AUTO_STEP,
  type VideoRoutePolicy,
} from "../video-route-policy.js"

const request = (over: Partial<PluginAlternateRouteRequest> = {}): PluginAlternateRouteRequest => ({
  jobId: "job-1",
  jobType: "image-to-video",
  model: "seedance-2-5",
  parent: null,
  prompt: "a cat",
  draft: false,
  referenceImageUrls: [],
  referenceVideoUrls: [],
  referenceAudioUrls: [],
  ...over,
})

const yesView = (over: Partial<RouteView> = {}): RouteView => ({
  v2: true,
  capable: () => true,
  accepts: () => ({ routeId: "r1" }),
  ...over,
})

const routed = (models: VideoRoutePolicy["models"]): VideoRoutePolicy => ({ ...defaultVideoRoutePolicy(), models })

/** Every service a request can name: the platform lanes, and some plugin parents. */
const SERVICES = [...ALTERNATE_ROUTE_JOB_TYPES, "cast-swap", "generate-video-pro", "ugc-clip"]
const KINDS = ["generate", "draft-finalize"] as const

describe("decideVideoRoute — totality", () => {
  it("is 'default' for every model × service × kind while nothing is saved, and never asks the route", () => {
    const accepts = vi.fn(() => ({ routeId: "r1" }))
    for (const model of ROUTABLE_VIDEO_MODELS) {
      for (const service of SERVICES) {
        for (const kind of KINDS) {
          for (const policy of [null, undefined, defaultVideoRoutePolicy()]) {
            expect(decideVideoRoute(policy, yesView({ accepts }), { model, service, request: request({ model, kind }) })).toEqual({ route: "default", why: "setting" })
          }
        }
      }
    }
    expect(accepts).not.toHaveBeenCalled()
  })

  it("is 'alternate' for every model × service × kind when the model is routed and the route takes it", () => {
    for (const model of ROUTABLE_VIDEO_MODELS) {
      const policy = routed({ [model]: { route: "alternate" } })
      for (const service of SERVICES) {
        for (const kind of KINDS) {
          expect(decideVideoRoute(policy, yesView(), { model, service, request: request({ model, kind }) })).toEqual({ route: "alternate", routeId: "r1", service })
        }
      }
    }
  })

  it("never routes a model outside the Seedance 2.x family, whatever is saved", () => {
    const policy = { ...defaultVideoRoutePolicy(), models: { "kling-3.0": { route: "alternate" as const } } }
    expect(decideVideoRoute(policy, yesView(), { model: "kling-3.0", service: "image-to-video", request: request({ model: "kling-3.0" }) })).toEqual({ route: "default", why: "not-routable" })
  })

  it("follows a per-service override in both directions", () => {
    const policy = routed({ "seedance-2": { route: "alternate", services: { "lip-sync": "default" } }, "seedance-2-fast": { route: "default", services: { ugc: "alternate" } } })
    expect(decideVideoRoute(policy, yesView(), { model: "seedance-2", service: "lip-sync", request: request() }).route).toBe("default")
    expect(decideVideoRoute(policy, yesView(), { model: "seedance-2", service: "extend-video", request: request() }).route).toBe("alternate")
    expect(decideVideoRoute(policy, yesView(), { model: "seedance-2-fast", service: "ugc", request: request() }).route).toBe("alternate")
    expect(decideVideoRoute(policy, yesView(), { model: "seedance-2-fast", service: "cast-swap", request: request() }).route).toBe("default")
  })

  it("refuses a selected route that cannot take the request", () => {
    const policy = routed({ "seedance-2-5": { route: "alternate" } })
    const ask = { model: "seedance-2-5", service: "image-to-video", request: request() }
    expect(decideVideoRoute(policy, null, ask)).toEqual({ route: "refused", why: "no-route" })
    expect(decideVideoRoute(policy, yesView({ v2: false }), ask)).toEqual({ route: "refused", why: "route-v1" })
    expect(decideVideoRoute(policy, yesView({ capable: () => false }), ask)).toEqual({ route: "refused", why: "not-capable" })
    expect(decideVideoRoute(policy, yesView({ accepts: () => null }), ask)).toEqual({ route: "refused", why: "not-accepted" })
    expect(decideVideoRoute(policy, yesView({ accepts: () => ({ routeId: "" }) }), ask)).toEqual({ route: "refused", why: "not-accepted" })
  })

  it("asks accepts with the service and kind set (the admin-routed consult)", () => {
    const accepts = vi.fn((_req: PluginAlternateRouteRequest) => ({ routeId: "r1" }))
    decideVideoRoute(routed({ "seedance-2-5": { route: "alternate" } }), yesView({ accepts }), { model: "seedance-2-5", service: "cast-swap", request: request() })
    expect(accepts.mock.calls[0]![0]).toMatchObject({ service: "cast-swap", kind: "generate" })
  })
})

describe("routeViewOf", () => {
  const base: PluginAlternateRoutesService = { accepts: () => ({ routeId: "r" }), start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" }) }

  it("is null with no service, and v1 without prices()", () => {
    expect(routeViewOf(undefined, null)).toBeNull()
    expect(routeViewOf(base, null)!.v2).toBe(false)
    expect(routeViewOf({ ...base, prices: () => [] }, {})!.v2).toBe(true)
  })

  it("reads capable from the plugin, else from the models its prices name", () => {
    expect(routeViewOf({ ...base, prices: () => [], capable: (m) => m === "seedance-2" }, {})!.capable("seedance-2")).toBe(true)
    const byPrices = routeViewOf({ ...base, prices: () => [] }, { "seedance-2-5:8s:720p": 0.2 })!
    expect(byPrices.capable("seedance-2-5")).toBe(true)
    expect(byPrices.capable("seedance-2")).toBe(false)
  })

  it("turns a throw into a no", () => {
    const view = routeViewOf({ ...base, prices: () => [], capable: () => { throw new Error("x") }, accepts: () => { throw new Error("y") } }, {})!
    expect(view.capable("seedance-2")).toBe(false)
    expect(view.accepts(request())).toBeNull()
  })
})

describe("the policy", () => {
  it("parses entry by entry, dropping non-routable models and bad entries", () => {
    const p = parseVideoRoutePolicy({
      models: { "seedance-2": { route: "alternate" }, "kling-3.0": { route: "alternate" }, "seedance-2-5": { route: "sideways" } },
      routeBalanceAlertUsd: 50,
      spendDriftAlertPercent: "x",
    })!
    expect(p.models).toEqual({ "seedance-2": { route: "alternate" } })
    expect(p.routeBalanceAlertUsd).toBe(50)
    expect(p.spendDriftAlertPercent).toBe(3)
    expect(parseVideoRoutePolicy("nope")).toBeNull()
  })

  it("reverts every model to default and keeps the thresholds", () => {
    const p = { ...routed({ "seedance-2": { route: "alternate" } }), routeBalanceAlertUsd: 10 }
    const r = revertedVideoRoutePolicy(p)
    expect(r.models).toEqual({})
    expect(r.routeBalanceAlertUsd).toBe(10)
    expect(videoRouteChoiceFor(r, "seedance-2", "image-to-video", undefined)).toBe("default")
  })

  it("raises a factor only up, at most one step at a time", () => {
    expect(raisedPriceFactor(1, 0.8)).toBe(1)
    expect(raisedPriceFactor(1.2, 1.1)).toBe(1.2)
    expect(raisedPriceFactor(1, 1.1)).toBe(1.1)
    expect(raisedPriceFactor(1, 3)).toBe(PRICE_FACTOR_MAX_AUTO_STEP)
    expect(raisedPriceFactor(1.25, 3)).toBeCloseTo(1.25 * PRICE_FACTOR_MAX_AUTO_STEP, 3)
    // The absolute ceiling: never past it automatically.
    expect(raisedPriceFactor(1.9, 5)).toBe(2)
    expect(raisedPriceFactor(2, 5)).toBe(2)
  })

  it("a change widens routing only when some model, for some service, newly takes the alternate route", () => {
    const one = routed({ "seedance-2": { route: "alternate" } })
    // A route added: from nothing saved, from an empty policy, or beside one already there.
    expect(routingWidens(null, one)).toBe(true)
    expect(routingWidens(routed({}), one)).toBe(true)
    expect(routingWidens(one, routed({ "seedance-2": { route: "alternate" }, "seedance-2-5": { route: "alternate" } }))).toBe(true)
    // A service override added under a model on the default route.
    expect(routingWidens(routed({ "seedance-2": { route: "default" } }), routed({ "seedance-2": { route: "default", services: { "lip-sync": "alternate" } } }))).toBe(true)
    // A "default" override removed under a model routed as a whole: that service now takes the route.
    expect(routingWidens(routed({ "seedance-2": { route: "alternate", services: { "lip-sync": "default" } } }), one)).toBe(true)
    // A model routed as a whole where only one of its services was: every other service now takes it.
    expect(routingWidens(routed({ "seedance-2": { route: "default", services: { "lip-sync": "alternate" } } }), one)).toBe(true)
  })

  it("removing a route, narrowing one, or changing only a threshold never widens", () => {
    const two = routed({ "seedance-2": { route: "alternate" }, "seedance-2-5": { route: "alternate" } })
    expect(routingWidens(two, routed({ "seedance-2": { route: "alternate" } }))).toBe(false)
    expect(routingWidens(two, routed({}))).toBe(false)
    expect(routingWidens(two, null)).toBe(false)
    expect(routingWidens(routed({ "seedance-2": { route: "default", services: { "lip-sync": "alternate" } } }), routed({ "seedance-2": { route: "default" } }))).toBe(false)
    expect(routingWidens(routed({ "seedance-2": { route: "alternate" } }), routed({ "seedance-2": { route: "alternate", services: { "lip-sync": "default" } } }))).toBe(false)
    expect(routingWidens(two, { ...two, routeBalanceAlertUsd: 10, spendDriftAlertPercent: 9, billAnomalyMultiple: 7 })).toBe(false)
    expect(routingWidens(two, two)).toBe(false)
    expect(routingWidens(null, routed({ "seedance-2": { route: "default", services: { "lip-sync": "default" } } }))).toBe(false)
  })

  it("keys a factor by model, resolution, reference video and kind", () => {
    expect(priceFactorKey({ model: "seedance-2-5", resolution: "720p", hasRefVideo: true, kind: "generate" })).toBe("seedance-2-5:720p:ref:generate")
  })
})

describe("the service and the stamp", () => {
  it("names a child job by its parent's type, else by its own", () => {
    expect(videoRouteServiceOf({ jobType: "image-to-video", parentJobType: "cast-swap" })).toBe("cast-swap")
    expect(videoRouteServiceOf({ jobType: "extend-video", parentJobType: null })).toBe("extend-video")
  })

  it("round-trips the stored decision and rejects a malformed one", () => {
    const stamp = videoRouteStamp("job-1", { route: "alternate", routeId: "r1", service: "image-to-video" }, { model: "seedance-2", priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", now: new Date(0) })
    const { sig: _sig, ...fields } = stamp
    expect(videoRouteStampOf({ __videoRoute: stamp }, "job-1")).toEqual(fields)
    expect(videoRouteStampOf({ __videoRoute: { ...stamp, quotedUsd: -1 } }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({}, "job-1")).toBeUndefined()
  })

  it("honours a decision only where the server signed it, for that job", () => {
    const stamp = videoRouteStamp("job-1", { route: "alternate", routeId: "r1", service: "image-to-video" }, { model: "seedance-2", priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k" })
    // Unsigned (a caller's own), a field changed, or a stamp copied from another job: no decision.
    const { sig: _sig, ...unsigned } = stamp
    expect(videoRouteStampOf({ __videoRoute: unsigned }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({ __videoRoute: { ...stamp, quotedUsd: 0.01 } }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({ __videoRoute: { ...stamp, factor: 3 } }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({ __videoRoute: stamp }, "job-2")).toBeUndefined()
    // Bound to its price and request: a changed price id or inputs key no longer verifies.
    expect(videoRouteStampOf({ __videoRoute: { ...stamp, priceId: "seedance-2:4s:480p" } }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({ __videoRoute: { ...stamp, requestKey: "other" } }, "job-1")).toBeUndefined()
  })

  it("verifies a stamp signed before the price mode existed: its signed fields are unchanged", () => {
    // The signature exactly as it was computed before `priceMode`: these fields, in this order, nothing more.
    const fields = {
      route: "alternate" as const, routeId: "r1", service: "image-to-video", model: "seedance-2", decidedAt: new Date(0).toISOString(),
      env: getRuntimeEnv(), priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k",
    }
    const key = createHmac("sha256", config.INTERNAL_ORCHESTRATOR_SECRET).update("video-route-stamp/v1").digest()
    const payload = JSON.stringify([
      "job-1", fields.route, fields.routeId, fields.service, fields.model, fields.decidedAt, fields.env, fields.priceId,
      fields.requestKey, fields.quotedUsd, fields.quotedSec, fields.factor, fields.factorKey, null, null, null,
    ])
    const sig = createHmac("sha256", key).update(payload).digest("base64url")
    expect(videoRouteStampOf({ __videoRoute: { ...fields, sig } }, "job-1")).toEqual(fields)
    // And a stamp signed now with no price mode is that same stamp.
    expect(videoRouteStamp("job-1", { route: "alternate", routeId: "r1", service: "image-to-video" }, { model: "seedance-2", priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", now: new Date(0) }).sig).toBe(sig)
  })

  it("carries the platform price mode, signed: adding, removing or changing it is no decision", () => {
    const decision = { route: "alternate" as const, routeId: "r1", service: "image-to-video" }
    const args = { model: "seedance-2", priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k" }
    const platform = videoRouteStamp("job-1", decision, { ...args, priceMode: "platform" })
    const routePriced = videoRouteStamp("job-1", decision, args)
    expect(videoRouteStampOf({ __videoRoute: platform }, "job-1")?.priceMode).toBe("platform")
    expect(videoRouteStampOf({ __videoRoute: routePriced }, "job-1")).not.toHaveProperty("priceMode")
    expect(videoRouteStampOf({ __videoRoute: { ...routePriced, priceMode: "platform" } }, "job-1")).toBeUndefined()
    const { priceMode: _mode, ...withoutMode } = platform
    expect(videoRouteStampOf({ __videoRoute: withoutMode }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({ __videoRoute: { ...platform, priceMode: "route" } }, "job-1")).toBeUndefined()
  })

  it("carries a platform run's wait, signed: a platform stamp without one keeps its exact signature", () => {
    const decision = { route: "alternate" as const, routeId: "r1", service: "image-to-video" }
    const args = { model: "seedance-2", priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform" as const, now: new Date(0) }
    const plain = videoRouteStamp("job-1", decision, args)
    const waiting = videoRouteStamp("job-1", decision, { ...args, waitSec: 600 })
    expect(videoRouteStampOf({ __videoRoute: waiting }, "job-1")?.waitSec).toBe(600)
    expect(videoRouteStampOf({ __videoRoute: plain }, "job-1")).not.toHaveProperty("waitSec")
    // The wait is part of what is signed: added, removed or changed, it is no decision.
    expect(waiting.sig).not.toBe(plain.sig)
    expect(videoRouteStampOf({ __videoRoute: { ...plain, waitSec: 600 } }, "job-1")).toBeUndefined()
    expect(videoRouteStampOf({ __videoRoute: { ...waiting, waitSec: 1200 } }, "job-1")).toBeUndefined()
    const { waitSec: _wait, ...withoutWait } = waiting
    expect(videoRouteStampOf({ __videoRoute: withoutWait }, "job-1")).toBeUndefined()
    // A wait that is not whole seconds within the bound is never written.
    expect(videoRouteStamp("job-1", decision, { ...args, waitSec: 0 })).not.toHaveProperty("waitSec")
    expect(videoRouteStamp("job-1", decision, { ...args, waitSec: PLATFORM_ROUTE_MAX_WAIT_SEC + 1 })).not.toHaveProperty("waitSec")
  })

  it("reads a route's wait in minutes as whole seconds, at most the bound; anything else is no wait", () => {
    expect(platformRouteWaitSec(10)).toBe(600)
    expect(platformRouteWaitSec(0.5)).toBe(30)
    expect(platformRouteWaitSec(0.001)).toBe(1)
    expect(platformRouteWaitSec(240)).toBe(PLATFORM_ROUTE_MAX_WAIT_SEC)
    for (const none of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "10", null, undefined]) expect(platformRouteWaitSec(none)).toBeUndefined()
  })

  it("only a decision priced on the route settles on the route", () => {
    const decision = { route: "alternate" as const, routeId: "r1", service: "image-to-video" }
    const args = { model: "seedance-2", priceId: "seedance-2:8s:720p", requestKey: "rk", quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k" }
    expect(stampSettlesOnRoute(undefined, "job-1")).toBe(false)
    expect(stampSettlesOnRoute(null, "job-1")).toBe(false)
    expect(stampSettlesOnRoute(videoRouteStamp("job-1", decision, args), "job-1")).toBe(true)
    expect(stampSettlesOnRoute(videoRouteStamp("job-1", decision, { ...args, priceMode: "platform" }), "job-1")).toBe(false)
    // A stamp that does not verify here proves a decision is on the job, as before: its settlement reads it.
    expect(stampSettlesOnRoute({ route: "alternate", priceMode: "platform", sig: "forged" }, "job-1")).toBe(true)
  })

  it("keys the priced inputs: a change to one of them changes the key", () => {
    const input = { provider: "seedance-2-5", duration: 8, resolution: "720p", referenceVideoUrls: ["u"], refVideoDurationsSec: [6] }
    expect(videoRouteRequestKey(input)).toBe(videoRouteRequestKey({ ...input, prompt: "other words" }))
    expect(videoRouteRequestKey(input)).not.toBe(videoRouteRequestKey({ ...input, duration: 12 }))
    expect(videoRouteRequestKey(input)).not.toBe(videoRouteRequestKey({ ...input, refVideoDurationsSec: [9] }))
  })
})

describe("a run token from another environment (staging and production share one database)", () => {
  const inEnv = <T>(env: string, fn: () => T): T => {
    const before = process.env.RUNTIME_ENV
    process.env.RUNTIME_ENV = env
    try {
      return fn()
    } finally {
      if (before === undefined) delete process.env.RUNTIME_ENV
      else process.env.RUNTIME_ENV = before
    }
  }
  const body = { routeId: "r1", model: "seedance-2-5", service: "generate-video-pro", decidedAt: "2026-11-27T10:00:00.000Z", stage: "run" }
  /** A token as another environment would write it, with a signature this one cannot verify. */
  const claim = (fields: unknown, sig = "signed-with-another-secret") => `${Buffer.from(JSON.stringify(fields)).toString("base64url")}.${sig}`

  it("is foreign when it names another environment, whether or not its signature verifies here", () => {
    const signedThere = inEnv("staging", () => bindRowlessRouteToken(rowlessRouteToken({ routeId: "r1", model: "seedance-2-5", service: "generate-video-pro", feeChargedCredits: 10, feeId: "gvp-fee" }), { parentJobId: "j", userId: "u" })!)
    inEnv("production", () => {
      expect(foreignRowlessRouteToken(signedThere)).toBe(true)
      // An environment signing with a different secret: its token cannot verify here, and is refused as its, never read as merely invalid.
      expect(foreignRowlessRouteToken(claim({ ...body, env: "staging" }))).toBe(true)
      expect(foreignRowlessRouteToken(claim({ ...body, env: "staging" }, ""))).toBe(true)
      expect(rowlessRouteTokenOf(claim({ ...body, env: "staging" }))).toBeUndefined()
    })
  })

  it("is not foreign when it names this environment or none, or cannot be read (such a token is refused as invalid where it is read)", () => {
    inEnv("production", () => {
      const signedHere = rowlessRouteToken({ routeId: "r1", model: "seedance-2-5", service: "generate-video-pro" })
      expect(foreignRowlessRouteToken(signedHere)).toBe(false)
      expect(rowlessRouteTokenOf(signedHere)).toMatchObject({ env: "production" })
      // A bad signature that claims this environment: not foreign, and not a decision either.
      expect(foreignRowlessRouteToken(claim({ ...body, env: "production" }))).toBe(false)
      expect(rowlessRouteTokenOf(claim({ ...body, env: "production" }))).toBeUndefined()
      for (const unreadable of [claim(body), claim({ ...body, env: 5 }), claim(null), claim("staging"), "not-json.sig", "", undefined, 42, null]) {
        expect(foreignRowlessRouteToken(unreadable)).toBe(false)
      }
    })
  })
})
