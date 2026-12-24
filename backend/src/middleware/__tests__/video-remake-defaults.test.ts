import Fastify from "fastify"
import { afterEach, describe, expect, it, vi } from "vitest"
import { offeredVideoRemakeDefaults, type VideoRemakeDefaults } from "../../lib/video-remake-defaults.js"
import { registerVideoRemakeDefaultsHook, withPrevizDefaultEngine, withVideoRemakeDefaults } from "../video-remake-defaults.js"
import type { VideoRemakeResolutions } from "../../lib/video-remake-delivered-resolution.js"
import type { VideoRemakeQualityOffered } from "../../lib/video-remake-quality.js"

import { _resetPluginSupportsForTests, setPluginSupports } from "../../lib/private-plugins/supports-registry.js"
import { registerNodaroMotionEngineHook } from "../nodaro-motion-engine.js"
import { config } from "../../lib/config.js"

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock("../../lib/app-settings.js", () => ({
  getAppSettings: async () => h.settings,
  settingsReadFailed: () => false,
}))

const resolutions: VideoRemakeResolutions = { "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["720p"] }
const quality: VideoRemakeQualityOffered = { "nodaro-prism": ["1080p"] }
const stored: VideoRemakeDefaults = { "nodaro-prism": { quality: "full", resolution: "1080p" }, "nodaro-pulse": { resolution: "4k" } }
const defaults = offeredVideoRemakeDefaults(stored, resolutions, quality)
const apply = (body: Record<string, unknown>) => withVideoRemakeDefaults(body, defaults, resolutions, quality)

describe("Video Remake run defaults", () => {
  it("applies the same style before route validation to runs, estimates and intent checks under either spelling", async () => {
    const app = Fastify()
    registerVideoRemakeDefaultsHook(app)
    const paths = ["/v1/cast-swap", "/v1/video-remake"].flatMap((base) =>
      ["", "/estimate", "/intent"].map((suffix) => base + suffix),
    )
    for (const path of paths) {
      app.post(path, {
        schema: { body: { type: "object", required: ["style"], properties: { style: { type: "string" } } } },
      }, async (req) => req.body)
    }
    try {
      for (const path of paths) {
        const res = await app.inject({ method: "POST", url: path, payload: {} })
        expect(res.statusCode, path).toBe(200)
        expect(res.json(), path).toEqual({ style: "motion" })
      }
    } finally {
      await app.close()
    }
  })

  it("starts omitted engines at Prism Flex and resolves defaults for engine aliases", () => {
    expect(apply({})).toEqual({ style: "motion", quality: "full", resolution: "1080p" })
    expect(apply({ engine: "motion-pro" })).toMatchObject({ style: "motion", resolution: "1080p" })
    expect(apply({ engine: "kling-4" })).toEqual({ engine: "kling-4", style: "precise" })
  })

  it("keeps explicit choices and only applies quality at a size that offers it", () => {
    const explicit = { style: "precise", resolution: "720p", quality: "economy" }
    expect(apply(explicit)).toBe(explicit)
    expect(apply({ resolution: "720p" })).toEqual({ resolution: "720p", style: "motion" })
  })

  it("keeps trend, previz, and Flash settings separate and preserves a draft's size and quality", () => {
    for (const body of [{ trendRun: {} }, { clipKind: "previz" }, { engine: "nodaro-prism-flash" }]) {
      expect(apply(body)).toBe(body)
    }
    expect(apply({ draft: true })).toEqual({ draft: true, style: "motion" })
  })
})

describe("Video Remake client defaults", () => {
  afterEach(() => {
    h.settings = {}
    _resetPluginSupportsForTests()
    vi.unstubAllEnvs()
  })

  it("keeps the REST API, MCP and browser independent on both route names, from planning through confirmation", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
    vi.stubEnv("RUNTIME_ENV", "staging")
    setPluginSupports({ castSwap: { engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave"], waveModes: true } } as never)
    h.settings = {
      video_remake_offer: { "nodaro-wave": { environments: ["staging"] } },
      video_remake_defaults: { "nodaro-wave": { style: "motion" } },
      video_remake_form_start: { engine: "nodaro-prism", style: "precise" },
    }
    const app = Fastify()
    registerNodaroMotionEngineHook(app)
    registerVideoRemakeDefaultsHook(app)
    const paths = ["/v1/cast-swap", "/v1/video-remake"].flatMap((base) => ["", "/estimate", "/intent", "/plan-roles"].map((suffix) => base + suffix))
    for (const url of paths) app.post(url, async (req) => req.body)
    const mcp = { "x-internal-orchestrator-secret": config.INTERNAL_ORCHESTRATOR_SECRET, "x-internal-import-via": "mcp" }
    const call = async (payload: Record<string, unknown>, headers: Record<string, string> = {}, url = paths[0]!) =>
      (await app.inject({ method: "POST", url, headers, payload })).json()
    try {
      for (const url of paths) {
        const plan = url.endsWith("/plan-roles")
        const wave = { engine: "happywan", ...(!plan && { style: "precise" }) }
        expect(await call({}, {}, url), url).toEqual(wave)
        expect(await call({}, mcp, url), url).toEqual(wave)
      }
      expect(await call({ engine: "nodaro-wave" })).toEqual({ engine: "happywan", style: "precise" })
      expect(await call({ style: "motion" })).toEqual({ engine: "happywan", style: "motion" })
      expect(await call({ engine: "nodaro-prism" })).toEqual({ engine: "seedance-2-5", style: "motion" })
      for (const payload of [{ clipKind: "previz" }, { draft: true }, { quality: "draft" }, { trendRun: {} }]) {
        expect(await call(payload)).not.toHaveProperty("engine")
      }
      h.settings.video_remake_mcp_start = { engine: "nodaro-pulse", style: "motion" }
      h.settings.video_remake_api_start = { engine: "nodaro-prism", style: "precise" }
      expect(await call({}, mcp)).toEqual({ engine: "kling-4", style: "motion" })
      expect(await call({}, { "x-internal-import-via": "mcp" })).toEqual({ engine: "seedance-2-5", style: "precise" })
      expect(await call({ engine: "nodaro-pulse" })).toEqual({ engine: "kling-4", style: "precise" })
      delete h.settings.video_remake_offer
      delete h.settings.video_remake_api_start
      expect(await call({})).toEqual({ style: "motion" })
      expect((await call({ engine: "nodaro-wave" })).error.code).toBe("engine_unavailable")
    } finally {
      await app.close()
    }
  })
})

describe("the engine of a 3D previz clip that names none", () => {
  afterEach(() => {
    h.settings = {}
    _resetPluginSupportsForTests()
    vi.unstubAllEnvs()
  })

  const sizes: VideoRemakeResolutions = { "nodaro-prism": ["720p", "1080p"], "nodaro-wave": ["480p", "720p", "1080p"] }
  const previz = { clipKind: "previz" }
  const picture = ["https://example.com/a.png"]

  it("is Nodaro Wave without a picture, at the size Prism delivers when none is named", () => {
    const place = (body: Record<string, unknown>) => withPrevizDefaultEngine(body, true, sizes)
    expect(place(previz)).toEqual({ ...previz, engine: "happywan", resolution: "720p" })
    expect(place({ ...previz, resolution: "1080p" })).toEqual({ ...previz, engine: "happywan", resolution: "1080p" })
    for (const roles of [[], null, [{ kind: "person", images: null }], [{ kind: "location", images: [] }], [null]]) {
      expect(place({ ...previz, roles }).engine).toBe("happywan")
    }
  })

  it("adds no size when Prism's is unknown or not one of Wave's", () => {
    expect(withPrevizDefaultEngine(previz, true, {})).toEqual({ ...previz, engine: "happywan" })
    expect(withPrevizDefaultEngine(previz, true, { ...sizes, "nodaro-wave": ["480p"] })).toEqual({ ...previz, engine: "happywan" })
  })

  it("leaves every other body as it is", () => {
    for (const extra of [
      { roles: [{ kind: "person", images: picture }] },
      { roles: [{ kind: "location", images: picture }] },
      { references: [{ images: picture, line: "the glass" }] },
      { engine: "seedance-2-5" },
      { engine: "nodaro-wave-prime" },
      { draft: true },
      { quality: "draft" },
      { editOutputFormat: "mov" },
      { trendRun: {} },
      { clipKind: "footage" },
    ]) {
      const body = { ...previz, ...extra }
      expect(withPrevizDefaultEngine(body, true, sizes), JSON.stringify(extra)).toBe(body)
    }
    expect(withPrevizDefaultEngine(previz, false, sizes)).toBe(previz)
  })

  it("holds for the run, the quote and the intent check on both route names, for the API and MCP, whatever their starting engine", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
    vi.stubEnv("RUNTIME_ENV", "staging")
    const engines = ["nodaro-prism", "nodaro-pulse", "nodaro-wave"]
    const supports = (over: Record<string, unknown> = {}) => setPluginSupports({ castSwap: { engines, waveModes: true, previz: true, previzWave: true, ...over } } as never)
    supports()
    const offer = { "nodaro-wave": { environments: ["staging"] } }
    h.settings = {
      video_remake_offer: offer,
      video_remake_defaults: { "nodaro-wave": { style: "motion" } },
      video_remake_api_start: { engine: "nodaro-pulse", style: "precise" },
      video_remake_mcp_start: { engine: "nodaro-prism", style: "precise" },
    }
    const app = Fastify()
    registerNodaroMotionEngineHook(app)
    registerVideoRemakeDefaultsHook(app)
    const bases = ["/v1/cast-swap", "/v1/video-remake"]
    for (const base of bases) for (const suffix of ["", "/estimate", "/intent", "/plan-roles"]) app.post(base + suffix, async (req) => req.body)
    const mcp = { "x-internal-orchestrator-secret": config.INTERNAL_ORCHESTRATOR_SECRET, "x-internal-import-via": "mcp" }
    const call = async (url: string, headers: Record<string, string> = {}, payload: Record<string, unknown> = previz) =>
      (await app.inject({ method: "POST", url, headers, payload })).json()
    try {
      for (const base of bases) {
        for (const suffix of ["", "/estimate", "/intent"]) {
          expect(await call(base + suffix), suffix).toEqual({ ...previz, engine: "happywan" })
          expect(await call(base + suffix, mcp), suffix).toEqual({ ...previz, engine: "happywan" })
        }
        // Roles are planned from pictures, so the run they lead to stays on Prism.
        expect(await call(`${base}/plan-roles`)).toEqual(previz)
      }
      const named = { ...previz, engine: "nodaro-prism" }
      expect(await call(bases[0]!, {}, named)).toEqual({ ...previz, engine: "seedance-2-5" })
      supports({ previzWave: undefined })
      expect(await call(bases[0]!)).toEqual(previz)
      supports()
      delete h.settings.video_remake_offer
      expect(await call(bases[0]!)).toEqual(previz)
    } finally {
      await app.close()
    }
  })
})
