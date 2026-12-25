// @test-watches backend/src/routes/** backend/src/ee/routes/** backend/src/nodes/*/route*.ts
/**
 * WHICH ROUTES TELL A RETIRED VIDEO MODEL. The request rewrite
 * (middleware/retired-video-provider.ts) runs on every route, but only a route
 * that runs the model a body's top-level `provider` names, at that model's
 * price, may say "It runs as X, at X's price". Such a route opts into the
 * answer net with `config: { retiredModelNotice: … }`, which tells it on every
 * answer the route gives (the job it started, or a replay of the request);
 * `POST /v1/quote`, whose run body sits under `params`, says it in its own
 * words. Every other route — one that only names a model (a prompt helper, an
 * estimate, an admin setting, an internal planner) — answers exactly as before.
 *
 * This boots the whole app (Cloud edition, `buildApp()`) and holds the opted-in
 * set to the routes listed below, each with why, and the routes that name a
 * model without running it to no opt-in.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import type { FastifyInstance } from "fastify"

const h = vi.hoisted(() => {
  const routes: Array<{ method: string; url: string; notice: boolean; warnings: boolean }> = []
  function chain(): unknown {
    const proxy: unknown = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === "then") return (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok, ko)
        if (prop === "single" || prop === "maybeSingle") return async () => ({ data: null, error: null })
        return () => proxy
      },
    })
    return proxy
  }
  return {
    routes,
    supabase: { from: () => chain(), rpc: () => chain(), auth: { getUser: async () => ({ data: { user: null }, error: null }) } },
  }
})

vi.mock("@/lib/overlay/load.js", () => ({ loadOverlay: async () => ({ loaded: null }) }))
vi.mock("@/lib/supabase.js", () => ({ supabase: h.supabase }))
vi.mock("fastify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fastify")>()
  const make = ((...args: unknown[]) => {
    const app = (actual.default as unknown as (...a: unknown[]) => FastifyInstance)(...args)
    app.addHook("onRoute", (r) => {
      const methods = Array.isArray(r.method) ? r.method : [r.method]
      const mode = (r.config as { retiredModelNotice?: unknown } | undefined)?.retiredModelNotice
      const notice = mode === true || (typeof mode === "object" && mode !== null)
      const warnings = typeof mode === "object" && mode !== null && (mode as { alsoInWarnings?: unknown }).alsoInWarnings === true
      for (const method of methods) {
        if (method !== "HEAD") h.routes.push({ method, url: r.url, notice, warnings })
      }
    })
    return app
  }) as unknown as typeof actual.default
  return { ...actual, default: make }
})

/**
 * The routes the answer net tells, each with why: it starts a run of the video
 * model its top-level `provider` names, charged at that model's price, and
 * has no words of its own for a retired one.
 */
const OPTED_IN: Readonly<Record<string, string>> = {
  // The generation routes take veo3_lite and seedance-2-mini (`veo3.1`, `veo3`, `seedance`).
  "POST /v1/generate-video": "runs the video model `provider` names (also told in `warnings`)",
  "POST /v1/text-to-video": "runs the video model `provider` names",
  // EXTEND_VIDEO_PROVIDERS takes seedance-2-5-extend (`seedance-2-extend`).
  "POST /v1/extend-video": "runs the extend model `provider` names",
  // LIP_SYNC_PROVIDERS takes seedance-2-mini: `seedance` runs as its lip sync, at its price.
  "POST /v1/lip-sync": "runs the lip-sync model `provider` names",
  // OBJECT_MOTION_PROVIDERS takes seedance-2-mini: `seedance` runs as it, at its price.
  "POST /v1/generate-object-motion": "runs the video model `provider` names",
  "POST /v1/generate-creature-motion": "runs the video model `provider` names",
}

/** The quote tells it in its own words (its run body sits under `params`): never opted in, never told twice. */
const OWN_WORDS = ["POST /v1/quote"]

/**
 * Routes whose body names a model in a top-level `provider` without running it
 * at that model's price: the sentence would be false there, so they answer
 * byte for byte as before (the rewrite of the id itself still applies).
 */
const NAME_ONLY = [
  "POST /v1/prompt-helper/wizard",
  "PATCH /v1/admin/node-defaults/:nodeType",
  "POST /v1/credits/seedance-ref-estimate",
  "POST /v1/credits/seedance-hd-estimate",
  "POST /v1/video-route/internal/plan",
]

let app: FastifyInstance

beforeAll(async () => {
  const { buildApp } = await import("@/app.js")
  app = await buildApp()
  await app.ready()
}, 120_000)

afterAll(async () => {
  await app?.close()
})

const key = (r: { method: string; url: string }) => `${r.method} ${r.url}`

describe("the routes the answer net tells a retired video model on", () => {
  it("are exactly the routes listed, each of which runs the model it names", () => {
    const optedIn = [...new Set(h.routes.filter((r) => r.notice).map(key))].sort()
    // generate-video also says it in `warnings`, its rule for every correction.
    expect(h.routes.filter((r) => r.warnings).map(key)).toEqual(["POST /v1/generate-video"])
    expect(optedIn).toEqual(Object.keys(OPTED_IN).sort())
  })

  it("leave out the routes that say it in their own words", () => {
    const registered = new Set(h.routes.map(key))
    for (const route of OWN_WORDS) {
      expect(registered.has(route), route).toBe(true)
      expect(h.routes.some((r) => key(r) === route && r.notice), route).toBe(false)
    }
  })

  it("leave out every route that names a model it does not run at that model's price", () => {
    const registered = new Set(h.routes.map(key))
    for (const route of NAME_ONLY) {
      expect(registered.has(route), `${route} is registered`).toBe(true)
      expect(h.routes.some((r) => key(r) === route && r.notice), route).toBe(false)
    }
  })
})
