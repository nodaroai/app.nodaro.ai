import Fastify from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A Video Remake run or quote naming an engine or a per-run choice this
 * deployment does not offer here (`offeredVideoRemakeEngines`,
 * `offeredVideoRemakeChoices`) is refused before the engine's route, `503
 * engine_unavailable`, by any id it is named by: Nodaro Wave by its public id
 * AND its internal one (`happywan`), its Prime choice, and an engine the
 * loaded package does not declare (which would otherwise reach a package that
 * drops an engine it does not know and runs Nodaro Prism). Offered, Nodaro
 * Wave reaches the engine as `happywan` and the Prime choice as written. The
 * Flash choices keep their own refusal (nodaro-motion-engine-flash.test.ts).
 */
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, reads: 0 }))
vi.mock("../../lib/app-settings.js", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  getAppSettings: async () => {
    h.reads++
    return h.settings
  },
  settingsReadFailed: () => false,
}))

const { registerNodaroMotionEngineHook } = await import("../nodaro-motion-engine.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../lib/private-plugins/supports-registry.js")

const CS = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p" as const], trendRun: true }
const TODAY = { ...CS, flashChoices: true, engines: ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash", "seedance-2-5", "kling-4"] }
const WITH_WAVE = { ...TODAY, engines: [...TODAY.engines, "nodaro-wave", "happywan"], choices: ["nodaro-wave-prime"] }
const LISTED_HERE = { video_remake_offer: { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging"] } } }
const URLS = ["/v1/video-remake", "/v1/video-remake/estimate", "/v1/cast-swap", "/v1/cast-swap/estimate"]
/** The routes that read `engine` only to shape their answer (plan-roles, and intent, which takes the estimate's body), under both spellings. */
const PLAN_ROLES = ["/v1/cast-swap/plan-roles", "/v1/video-remake/plan-roles", "/v1/cast-swap/intent", "/v1/video-remake/intent"]

let routeSaw: unknown[] = []

async function post(body: Record<string, unknown>, url: string) {
  const app = Fastify()
  registerNodaroMotionEngineHook(app)
  await app.register(async (child) => {
    for (const u of [...URLS, ...PLAN_ROLES]) {
      child.post(u, async (req) => {
        routeSaw.push(req.body)
        return req.body
      })
    }
  })
  const res = await app.inject({ method: "POST", url, payload: body })
  await app.close()
  return { status: res.statusCode, body: res.json() as Record<string, unknown> }
}

const unavailable = (name: string) => ({
  status: 503,
  body: { error: { code: "engine_unavailable", message: `${name} is not available on this deployment yet.` } },
})

let savedEnv: string | undefined
beforeEach(() => {
  savedEnv = process.env.RAILWAY_ENVIRONMENT_NAME
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
  h.settings = {}
  h.reads = 0
  routeSaw = []
  _resetPluginSupportsForTests()
})
afterEach(() => {
  if (savedEnv === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME
  else process.env.RAILWAY_ENVIRONMENT_NAME = savedEnv
  _resetPluginSupportsForTests()
})

describe("registerNodaroMotionEngineHook: what is offered here", () => {
  it("refuses Nodaro Wave by either id, and its Prime choice, where they are not offered, before the route", async () => {
    const cases: Array<[string, () => void]> = [
      ["a package without Nodaro Wave", () => setPluginSupports({ castSwap: TODAY } as never)],
      ["a package with it, no row", () => setPluginSupports({ castSwap: WITH_WAVE } as never)],
      ["a package with it, listed elsewhere", () => (setPluginSupports({ castSwap: WITH_WAVE } as never), (h.settings = { video_remake_offer: { "nodaro-wave": { environments: ["production"] }, "nodaro-wave-prime": { environments: ["production"] } } }))],
      ["a package without it, listed here", () => (setPluginSupports({ castSwap: TODAY } as never), (h.settings = LISTED_HERE))],
      ["a deployment with no name", () => (setPluginSupports({ castSwap: WITH_WAVE } as never), (h.settings = LISTED_HERE), delete process.env.RAILWAY_ENVIRONMENT_NAME)],
      ["no package at all", () => {}],
    ]
    for (const [what, arrange] of cases) {
      _resetPluginSupportsForTests()
      h.settings = {}
      process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
      arrange()
      for (const url of URLS) {
        expect(await post({ videoUrl: "https://cdn.example/a.mp4", engine: "nodaro-wave" }, url), `${what} ${url}`).toEqual(unavailable("Nodaro Wave"))
        expect(await post({ videoUrl: "https://cdn.example/a.mp4", engine: "happywan" }, url), `${what} ${url}`).toEqual(unavailable("Nodaro Wave"))
        expect(await post({ videoUrl: "https://cdn.example/a.mp4", engine: "nodaro-wave-prime" }, url), `${what} ${url}`).toEqual(unavailable("Nodaro Wave Prime"))
      }
    }
    expect(routeSaw).toEqual([])
  })

  it("refuses the Prime choice while its engine is not offered, even where the row lists the choice", async () => {
    setPluginSupports({ castSwap: WITH_WAVE } as never)
    h.settings = { video_remake_offer: { "nodaro-wave-prime": { environments: ["staging"] } } }
    expect(await post({ engine: "nodaro-wave-prime" }, "/v1/video-remake")).toEqual(unavailable("Nodaro Wave Prime"))
  })

  it("where offered, Nodaro Wave reaches the engine as happywan and the Prime choice as written", async () => {
    setPluginSupports({ castSwap: WITH_WAVE } as never)
    h.settings = LISTED_HERE
    for (const url of URLS) {
      expect(await post({ videoUrl: "x", engine: "nodaro-wave" }, url)).toEqual({ status: 200, body: { videoUrl: "x", engine: "happywan" } })
      expect(await post({ videoUrl: "x", engine: "happywan" }, url)).toEqual({ status: 200, body: { videoUrl: "x", engine: "happywan" } })
      expect(await post({ videoUrl: "x", engine: "nodaro-wave-prime" }, url)).toEqual({ status: 200, body: { videoUrl: "x", engine: "nodaro-wave-prime" } })
    }
  })

  it("refuses an engine the loaded package does not declare, by every id, instead of letting it run as Nodaro Prism", async () => {
    setPluginSupports({ castSwap: { ...CS, engines: ["nodaro-prism", "seedance-2-5"] } } as never)
    for (const named of ["nodaro-pulse", "motion-pulse", "motion-lite", "kling-4"]) {
      expect(await post({ engine: named }, "/v1/video-remake"), named).toEqual(unavailable("Nodaro Pulse"))
    }
    expect(routeSaw).toEqual([])
    // Nodaro Prism runs on every package, one that predates the choice included.
    _resetPluginSupportsForTests()
    expect(await post({ engine: "nodaro-prism" }, "/v1/video-remake")).toEqual({ status: 200, body: { engine: "seedance-2-5" } })
  })

  it("plan-roles and intent: refuse an engine or Prime choice not offered here, and pass everything else exactly as sent", async () => {
    setPluginSupports({ castSwap: WITH_WAVE } as never)
    for (const url of PLAN_ROLES) {
      expect(await post({ engine: "nodaro-wave" }, url), url).toEqual(unavailable("Nodaro Wave"))
      expect(await post({ engine: "happywan" }, url), url).toEqual(unavailable("Nodaro Wave"))
      expect(await post({ engine: "nodaro-wave-prime" }, url), url).toEqual(unavailable("Nodaro Wave Prime"))
    }
    expect(routeSaw).toEqual([])
    // Nothing rewritten there, whatever is offered; a Flash id left to the route.
    h.settings = LISTED_HERE
    for (const url of PLAN_ROLES) {
      for (const engine of ["nodaro-wave", "happywan", "nodaro-wave-prime", "nodaro-pulse", "motion-pulse", "kling-4", "nodaro-prism-flash", "nodaro-pulse-flash", "anything"]) {
        expect(await post({ engine }, url), `${url} ${engine}`).toEqual({ status: 200, body: { engine } })
      }
      expect((await post({ prompt: "x" }, url)).body).toEqual({ prompt: "x" })
    }
  })

  it("plan-roles and intent with no row: every engine from before Nodaro Wave through as sent", async () => {
    setPluginSupports({ castSwap: TODAY } as never)
    for (const url of PLAN_ROLES) {
      for (const engine of ["nodaro-prism", "nodaro-pulse", "motion-lite", "kling-4", "nodaro-prism-flash"]) {
        expect(await post({ engine }, url), `${url} ${engine}`).toEqual({ status: 200, body: { engine } })
      }
    }
    expect(h.reads).toBe(0)
  })

  it("with no row, lets every engine from before Nodaro Wave through exactly as before, without reading the settings", async () => {
    setPluginSupports({ castSwap: TODAY } as never)
    expect((await post({ engine: "nodaro-pulse" }, "/v1/video-remake")).body).toEqual({ engine: "kling-4" })
    expect((await post({ engine: "motion-pro" }, "/v1/cast-swap/estimate")).body).toEqual({ engine: "seedance-2-5" })
    expect((await post({ engine: "seedance-2-5" }, "/v1/cast-swap")).body).toEqual({ engine: "seedance-2-5" })
    expect((await post({ engine: "motion-max" }, "/v1/cast-swap")).body).toEqual({ engine: "motion-max" })
    expect((await post({ videoUrl: "x" }, "/v1/cast-swap")).body).toEqual({ videoUrl: "x" })
    expect(h.reads).toBe(0)
  })
})
