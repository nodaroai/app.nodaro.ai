import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `GET /v1/cast-swap/style-choice` — what clients read to hide their Style
 * control: every engine's choice ("user" where nothing is forced), from the
 * settings cache, cacheable briefly.
 *
 * What must hold:
 *  - nothing saved (or nothing forced) answers every engine "user": the
 *    answer clients had before the setting, so nothing changes;
 *  - a forced engine is answered with its choice only while THIS
 *    environment's engine enforces it (`castSwap.styleChoice`); an engine
 *    from before it answers "user" everywhere (it takes the request's style);
 *  - a settings read that failed answers "user" everywhere, uncached;
 *  - every answer (those three included) says, per engine, whether this
 *    environment's engine takes a style-only run (`styleOnly`: Prism only
 *    while it declares `castSwap.styleOnly`; Pulse never, as it takes no art
 *    style). It follows the engine alone, never the settings read;
 *  - and likewise whether it takes an art style on a Precise run
 *    (`preciseArtStyle`: Prism only while it declares
 *    `castSwap.preciseArtStyle`; Pulse never);
 *  - and whether an art style alone is a Precise run's change there
 *    (`preciseArtStyleAlone`: Prism only while it declares
 *    `castSwap.preciseArtStyleAlone`; Pulse never);
 *  - and whether a run takes the style in the person's own words there
 *    (`customStyle`: Prism only while the engine declares
 *    `castSwap.customStyle` AND the deployment offers it — the admin's saved
 *    choice, else the deployment's default; Pulse never). It reads the
 *    settings, so a failed read answers false, and an engine without the flag
 *    answers false whatever is saved;
 *  - and whether roles can be planned from the prompt here (`planRoles`: ONE
 *    boolean, never per engine — true only while the engine declares
 *    `castSwap.planRoles` AND the deployment offers it, by the same rule as
 *    the custom style). An engine without the flag (every engine before it)
 *    answers false whatever is saved, and a failed read answers false;
 *  - and whether a run may state a 3D previz clip here (`previz`: ONE
 *    boolean, by the same rule, on `castSwap.previz` and its own setting).
 */
const h = vi.hoisted(() => ({ flashOffer: null as unknown, flashModel: null as unknown, style: null as unknown, customStyle: null as unknown, planRoles: null as unknown, previz: null as unknown, offeredByDefault: true, planRolesByDefault: true, previzByDefault: true, preciseUpscale: null as unknown, topazDisabled: false, failed: false, throws: false, reads: 0 }))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/app-settings.js")>()),
  getAppSettings: async () => {
    h.reads++
    if (h.throws) throw new Error("boom")
    return { nodaro_motion_style: h.style, nodaro_motion_custom_style: h.customStyle, nodaro_motion_plan_roles: h.planRoles, nodaro_motion_previz: h.previz, nodaro_motion_flash_offer: h.flashOffer, nodaro_motion_flash_model: h.flashModel, nodaro_motion_precise_upscale: h.preciseUpscale }
  },
  settingsReadFailed: () => h.failed,
}))

vi.mock("../../../lib/nodaro-motion-custom-style-default.js", () => ({ customStyleOfferedByDefault: () => h.offeredByDefault }))
vi.mock("../../../lib/nodaro-motion-plan-roles-default.js", () => ({ planRolesOfferedByDefault: () => h.planRolesByDefault }))
vi.mock("../../../lib/nodaro-motion-previz-default.js", () => ({ previzOfferedByDefault: () => h.previzByDefault }))
vi.mock("../../../lib/topaz-video-availability.js", () => ({ topazVideoDisabledHere: () => h.topazDisabled }))

const { castSwapStyleChoiceRoutes, STYLE_CHOICE_MAX_AGE_SECONDS } = await import("../cast-swap-style-choice.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../../lib/private-plugins/supports-registry.js")

// A package that runs both engines (one that does not run an engine leaves it out of every map: cast-swap-style-choice-offer.test.ts).
const CS = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p" as const], trendRun: true, engines: ["nodaro-prism" as const, "nodaro-pulse" as const] }
const URL = "/v1/cast-swap/style-choice"
const NO_STYLE_ONLY = { "nodaro-prism": false, "nodaro-pulse": false, "motion-prism": false, "motion-pulse": false }
const NO_PRECISE_ART_STYLE = { "nodaro-prism": false, "nodaro-pulse": false, "motion-prism": false, "motion-pulse": false }
const NO_PRECISE_ART_STYLE_ALONE = { "nodaro-prism": false, "nodaro-pulse": false, "motion-prism": false, "motion-pulse": false }
const NO_CUSTOM_STYLE = { "nodaro-prism": false, "nodaro-pulse": false, "motion-prism": false, "motion-pulse": false }
const NO_FLASH = { "nodaro-prism": false, "nodaro-pulse": false, "motion-prism": false, "motion-pulse": false }
/** Each engine's Flash choice, not offered (the package runs no Flash choice). */
const NO_CHOICES = {
  "nodaro-prism": [{ id: "nodaro-prism-flash", kind: "flash", name: "Nodaro Prism Flash", offered: false, resolutions: ["480p", "720p"], maxImages: 10 }],
  "nodaro-pulse": [{ id: "nodaro-pulse-flash", kind: "flash", name: "Nodaro Pulse Flash", offered: false, resolutions: ["720p"], maxSec: 20 }],
}
const USER = { engines: { "nodaro-prism": "user", "nodaro-pulse": "user", "motion-prism": "user", "motion-pulse": "user" }, styleOnly: NO_STYLE_ONLY, preciseArtStyle: NO_PRECISE_ART_STYLE, preciseArtStyleAlone: NO_PRECISE_ART_STYLE_ALONE, customStyle: NO_CUSTOM_STYLE, planRoles: false, planRolesPreviz: false, previz: false, roleFace: false, flash: NO_FLASH, resolutions: {}, quality: {}, choices: NO_CHOICES, portion: false, shortClips: false, longClips: null }
/** A map by engine holding Nodaro Prism alone: with no package loaded, the one engine that runs (`loadedEngineRuns`). */
const prismOnly = <T extends Record<string, unknown>>(byEngine: T) => ({ "nodaro-prism": byEngine["nodaro-prism"], "motion-prism": byEngine["motion-prism"] })
/** The answer with no package loaded: Nodaro Prism alone, nothing read. */
const NO_PLUGIN = {
  ...USER,
  engines: prismOnly(USER.engines),
  styleOnly: prismOnly(NO_STYLE_ONLY),
  preciseArtStyle: prismOnly(NO_PRECISE_ART_STYLE),
  preciseArtStyleAlone: prismOnly(NO_PRECISE_ART_STYLE_ALONE),
  customStyle: prismOnly(NO_CUSTOM_STYLE),
  flash: prismOnly(NO_FLASH),
  choices: { "nodaro-prism": NO_CHOICES["nodaro-prism"] },
}
const DEFAULTS = { "nodaro-prism": { style: "motion" }, "nodaro-pulse": { style: "precise" } }
const WITH_DEFAULTS = { ...USER, defaults: DEFAULTS }
const PULSE_FORCED = { "nodaro-prism": "user", "nodaro-pulse": "flex", "motion-prism": "user", "motion-pulse": "flex" }

let app: FastifyInstance

beforeEach(async () => {
  h.preciseUpscale = null
  h.topazDisabled = false
  h.flashOffer = null
  h.flashModel = null
  h.style = null
  h.customStyle = null
  h.planRoles = null
  h.previz = null
  h.previzByDefault = true
  h.offeredByDefault = true
  h.planRolesByDefault = true
  h.failed = false
  h.throws = false
  h.reads = 0
  _resetPluginSupportsForTests()
  setPluginSupports({ castSwap: { ...CS, styleChoice: true } })
  app = Fastify({ logger: false })
  await app.register(castSwapStyleChoiceRoutes)
  await app.ready()
})

describe("GET /v1/cast-swap/style-choice", () => {
  it("answers every engine 'user' when nothing is saved or forced, cacheable briefly", async () => {
    for (const style of [null, {}]) {
      h.style = style
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual(WITH_DEFAULTS)
      expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    }
    expect(STYLE_CHOICE_MAX_AGE_SECONDS).toBeLessThanOrEqual(60)
  })

  it("answers each forced engine's choice, the other 'user'", async () => {
    h.style = { "nodaro-pulse": "flex" }
    expect((await app.inject({ method: "GET", url: URL })).json()).toEqual({ ...WITH_DEFAULTS, engines: { "nodaro-prism": "user", "nodaro-pulse": "flex", "motion-prism": "user", "motion-pulse": "flex" } })
    h.style = { "nodaro-prism": "precise", "nodaro-pulse": "flex", "motion-prism": "precise", "motion-pulse": "flex" }
    expect((await app.inject({ method: "GET", url: URL })).json()).toEqual({ ...WITH_DEFAULTS, engines: { "nodaro-prism": "precise", "nodaro-pulse": "flex", "motion-prism": "precise", "motion-pulse": "flex" } })
  })

  it("reads defaults without enforcing a style on an engine that does not support enforcement", async () => {
    h.style = { "nodaro-prism": "flex" }
    for (const castSwap of [CS, { ...CS, styleChoice: false }]) {
      setPluginSupports({ castSwap })
      expect((await app.inject({ method: "GET", url: URL })).json(), JSON.stringify(castSwap)).toEqual(WITH_DEFAULTS)
    }
    _resetPluginSupportsForTests()
    h.reads = 0
    expect((await app.inject({ method: "GET", url: URL })).json()).toEqual(NO_PLUGIN)
    expect(h.reads).toBe(0)
  })

  it("answers 'user' everywhere, uncached, when the settings could not be read", async () => {
    h.style = { "nodaro-prism": "flex" }
    h.failed = true
    let res = await app.inject({ method: "GET", url: URL })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(USER)
    expect(res.headers["cache-control"]).toBe("no-store")
    h.failed = false
    h.throws = true
    res = await app.inject({ method: "GET", url: URL })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(USER)
    expect(res.headers["cache-control"]).toBe("no-store")
  })
})

describe("styleOnly: which engines take a style-only run", () => {
  const STYLE_ONLY = { "nodaro-prism": true, "nodaro-pulse": false, "motion-prism": true, "motion-pulse": false }

  it("answers Prism true and Pulse false while the engine declares castSwap.styleOnly, in a fresh object", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, styleOnly: true } })
    h.style = { "nodaro-pulse": "flex" }
    const first = (await app.inject({ method: "GET", url: URL })).json()
    expect(first).toEqual({ ...WITH_DEFAULTS, engines: { "nodaro-prism": "user", "nodaro-pulse": "flex", "motion-prism": "user", "motion-pulse": "flex" }, styleOnly: STYLE_ONLY })
    first.styleOnly["nodaro-pulse"] = true
    expect((await app.inject({ method: "GET", url: URL })).json().styleOnly).toEqual(STYLE_ONLY)
  })

  it("answers every engine false when the engine does not declare it, or declares it false", async () => {
    for (const castSwap of [{ ...CS, styleChoice: true }, { ...CS, styleChoice: true, styleOnly: false }]) {
      setPluginSupports({ castSwap })
      expect((await app.inject({ method: "GET", url: URL })).json().styleOnly, JSON.stringify(castSwap)).toEqual(NO_STYLE_ONLY)
    }
    _resetPluginSupportsForTests()
    expect((await app.inject({ method: "GET", url: URL })).json().styleOnly).toEqual(prismOnly(NO_STYLE_ONLY))
  })

  it("answers it on an engine that takes no style choice, still without reading the settings", async () => {
    setPluginSupports({ castSwap: { ...CS, styleOnly: true } })
    h.style = { "nodaro-prism": "flex" }
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, styleOnly: STYLE_ONLY })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("keeps it in the uncached answer to a settings read that failed or threw", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, styleOnly: true } })
    h.style = { "nodaro-prism": "flex" }
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json(), JSON.stringify(fail)).toEqual({ ...USER, styleOnly: STYLE_ONLY })
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })
})

describe("preciseArtStyle: which engines take an art style on a Precise run", () => {
  const PRECISE_ART_STYLE = { "nodaro-prism": true, "nodaro-pulse": false, "motion-prism": true, "motion-pulse": false }

  it("answers Prism true and Pulse false while the engine declares castSwap.preciseArtStyle, in a fresh object", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, preciseArtStyle: true } })
    h.style = { "nodaro-pulse": "flex" }
    const first = (await app.inject({ method: "GET", url: URL })).json()
    expect(first).toEqual({ ...WITH_DEFAULTS, engines: PULSE_FORCED, preciseArtStyle: PRECISE_ART_STYLE })
    first.preciseArtStyle["nodaro-pulse"] = true
    expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyle).toEqual(PRECISE_ART_STYLE)
  })

  it("answers every engine false when the engine does not declare it, or declares it false", async () => {
    for (const castSwap of [{ ...CS, styleChoice: true }, { ...CS, styleChoice: true, preciseArtStyle: false }]) {
      setPluginSupports({ castSwap })
      expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyle, JSON.stringify(castSwap)).toEqual(NO_PRECISE_ART_STYLE)
    }
    _resetPluginSupportsForTests()
    expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyle).toEqual(prismOnly(NO_PRECISE_ART_STYLE))
  })

  it("keeps it in the answer of an engine that takes no style choice, and in the uncached one of a failed read", async () => {
    setPluginSupports({ castSwap: { ...CS, preciseArtStyle: true } })
    expect((await app.inject({ method: "GET", url: URL })).json()).toEqual({ ...WITH_DEFAULTS, preciseArtStyle: PRECISE_ART_STYLE })
    expect(h.reads).toBe(1)
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, preciseArtStyle: true } })
    h.failed = true
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.json()).toEqual({ ...USER, preciseArtStyle: PRECISE_ART_STYLE })
    expect(res.headers["cache-control"]).toBe("no-store")
  })
})

describe("preciseArtStyleAlone: where an art style alone is a Precise run's change", () => {
  const ALONE = { "nodaro-prism": true, "nodaro-pulse": false, "motion-prism": true, "motion-pulse": false }

  it("answers Prism true and Pulse false while the engine declares castSwap.preciseArtStyleAlone, in a fresh object", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, preciseArtStyleAlone: true } })
    h.style = { "nodaro-pulse": "flex" }
    const first = (await app.inject({ method: "GET", url: URL })).json()
    expect(first).toEqual({ ...WITH_DEFAULTS, engines: PULSE_FORCED, preciseArtStyleAlone: ALONE })
    first.preciseArtStyleAlone["nodaro-pulse"] = true
    expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyleAlone).toEqual(ALONE)
  })

  it("answers every engine false when the engine does not declare it or declares it false, whatever its other flags say", async () => {
    for (const castSwap of [
      { ...CS, styleChoice: true },
      { ...CS, styleChoice: true, preciseArtStyleAlone: false },
      { ...CS, styleChoice: true, preciseArtStyle: true, styleOnly: true },
    ]) {
      setPluginSupports({ castSwap })
      expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyleAlone, JSON.stringify(castSwap)).toEqual(NO_PRECISE_ART_STYLE_ALONE)
    }
    _resetPluginSupportsForTests()
    expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyleAlone).toEqual(prismOnly(NO_PRECISE_ART_STYLE_ALONE))
  })

  it("is in the answer of an engine that takes no style choice, without reading the settings", async () => {
    setPluginSupports({ castSwap: { ...CS, preciseArtStyleAlone: true } })
    h.style = { "nodaro-prism": "flex" }
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, preciseArtStyleAlone: ALONE })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("is in the uncached answer to a settings read that failed or threw", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, preciseArtStyleAlone: true } })
    h.style = { "nodaro-prism": "flex" }
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json(), JSON.stringify(fail)).toEqual({ ...USER, preciseArtStyleAlone: ALONE })
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })

  it("follows the engine alone: no saved choice changes it", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, preciseArtStyleAlone: true } })
    for (const style of [{ "nodaro-prism": "precise" }, { "nodaro-prism": "flex", "nodaro-pulse": "flex", "motion-prism": "flex", "motion-pulse": "flex" }, null]) {
      h.style = style
      expect((await app.inject({ method: "GET", url: URL })).json().preciseArtStyleAlone, JSON.stringify(style)).toEqual(ALONE)
    }
  })
})

describe("with nothing set, every Video Remake request is as before", () => {
  it("the host leaves a direct run's and a quote's body (its style included) to the engine exactly as sent", async () => {
    const seen: unknown[] = []
    const engine = Fastify({ logger: false })
    await engine.register(castSwapStyleChoiceRoutes)
    for (const url of ["/v1/cast-swap", "/v1/cast-swap/estimate"]) engine.post(url, async (req) => (seen.push(req.body), { ok: true }))
    await engine.ready()
    const bodies = [
      { videoUrl: "https://cdn.example.com/clip.mp4", roles: [], postPrompt: "x" },
      { videoUrl: "https://cdn.example.com/clip.mp4", roles: [], postPrompt: "x", style: "motion", engine: "nodaro-pulse" },
      { videoUrl: "https://cdn.example.com/clip.mp4", roles: [], postPrompt: "x", style: "precise" },
    ]
    for (const url of ["/v1/cast-swap", "/v1/cast-swap/estimate"]) {
      for (const body of bodies) expect((await engine.inject({ method: "POST", url, payload: body })).statusCode).toBe(200)
    }
    expect(seen).toEqual([...bodies, ...bodies])
    expect(h.reads).toBe(0)
  })
})


describe("the Video Remake route and its alias", () => {
  it("answers the same at /v1/video-remake/style-choice and at its /v1/cast-swap alias", async () => {
    h.style = { "nodaro-prism": "flex" }
    const canonical = await app.inject({ method: "GET", url: "/v1/video-remake/style-choice" })
    const alias = await app.inject({ method: "GET", url: URL })
    expect(canonical.statusCode).toBe(200)
    expect(canonical.json()).toEqual(alias.json())
    expect(canonical.json().engines["nodaro-prism"]).toBe("flex")
  })
})

describe("customStyle: which engines take the style in the person's own words", () => {
  const CUSTOM_STYLE = { "nodaro-prism": true, "nodaro-pulse": false, "motion-prism": true, "motion-pulse": false }
  const get = async () => (await app.inject({ method: "GET", url: URL })).json().customStyle

  it("answers Prism by the deployment's default while nothing is saved: on for Nodaro's own, off under a white-label profile", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, customStyle: true } })
    for (const saved of [null, {}, { medium: { model: "some-model" } }]) {
      h.customStyle = saved
      h.offeredByDefault = true
      expect(await get(), JSON.stringify(saved)).toEqual(CUSTOM_STYLE)
      h.offeredByDefault = false
      expect(await get(), JSON.stringify(saved)).toEqual(NO_CUSTOM_STYLE)
    }
  })

  it("answers the admin's saved choice over the deployment's default, either way", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, customStyle: true } })
    h.customStyle = { enabled: false }
    h.offeredByDefault = true
    expect(await get()).toEqual(NO_CUSTOM_STYLE)
    h.customStyle = { enabled: true }
    h.offeredByDefault = false
    expect(await get()).toEqual(CUSTOM_STYLE)
  })

  it("answers every engine false when the engine does not declare it, whatever is saved (an engine from before it)", async () => {
    h.customStyle = { enabled: true }
    for (const castSwap of [{ ...CS, styleChoice: true }, { ...CS, styleChoice: true, customStyle: false }, CS]) {
      setPluginSupports({ castSwap })
      expect(await get(), JSON.stringify(castSwap)).toEqual(NO_CUSTOM_STYLE)
    }
    _resetPluginSupportsForTests()
    expect(await get()).toEqual(prismOnly(NO_CUSTOM_STYLE))
  })

  it("reads the settings for an engine that takes a custom style and enforces no style choice, and still answers every engine 'user'", async () => {
    setPluginSupports({ castSwap: { ...CS, customStyle: true } })
    h.style = { "nodaro-prism": "flex" }
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, customStyle: CUSTOM_STYLE })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("answers false, uncached, when the settings could not be read or the read threw", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, customStyle: true } })
    h.customStyle = { enabled: true }
    h.failed = true
    let res = await app.inject({ method: "GET", url: URL })
    expect(res.json().customStyle).toEqual(NO_CUSTOM_STYLE)
    expect(res.headers["cache-control"]).toBe("no-store")
    h.failed = false
    h.throws = true
    res = await app.inject({ method: "GET", url: URL })
    expect(res.json().customStyle).toEqual(NO_CUSTOM_STYLE)
    expect(res.headers["cache-control"]).toBe("no-store")
  })

  it("answers it in a fresh object, under the video-remake prefix too", async () => {
    setPluginSupports({ castSwap: { ...CS, styleChoice: true, customStyle: true } })
    const first = (await app.inject({ method: "GET", url: "/v1/video-remake/style-choice" })).json()
    expect(first.customStyle).toEqual(CUSTOM_STYLE)
    first.customStyle["nodaro-pulse"] = true
    expect(await get()).toEqual(CUSTOM_STYLE)
  })
})

describe("planRoles: whether roles can be planned from the prompt", () => {
  const read = async () => (await app.inject({ method: "GET", url: URL })).json().planRoles

  it("answers false for an engine that does not declare castSwap.planRoles, whatever is saved, without reading the settings for it", async () => {
    h.planRoles = { enabled: true }
    for (const castSwap of [CS, { ...CS, planRoles: false }, { ...CS, customStyle: true, styleOnly: true }]) {
      setPluginSupports({ castSwap })
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.json().planRoles, JSON.stringify(castSwap)).toBe(false)
    }
    // No engine at all (no plugin loaded): the whole answer is the one from before the field, plus false.
    _resetPluginSupportsForTests()
    expect((await app.inject({ method: "GET", url: URL })).json()).toEqual(NO_PLUGIN)
    setPluginSupports({ castSwap: CS })
    h.reads = 0
    expect(await read()).toBe(false)
    expect(h.reads).toBe(1)
  })

  it("answers the deployment's default while no choice is saved: on for Nodaro's own, off under a white-label profile", async () => {
    setPluginSupports({ castSwap: { ...CS, planRoles: true } })
    for (const saved of [null, {}, { plan: { model: "stand-in-model" } }]) {
      h.planRoles = saved
      h.planRolesByDefault = true
      expect(await read(), JSON.stringify(saved)).toBe(true)
      h.planRolesByDefault = false
      expect(await read(), JSON.stringify(saved)).toBe(false)
    }
    expect(h.reads).toBeGreaterThan(0)
  })

  it("answers the admin's saved choice over the default, either way", async () => {
    setPluginSupports({ castSwap: { ...CS, planRoles: true } })
    h.planRoles = { enabled: false }
    h.planRolesByDefault = true
    expect(await read()).toBe(false)
    h.planRoles = { enabled: true }
    h.planRolesByDefault = false
    expect(await read()).toBe(true)
  })

  it("is one boolean, not a map by engine, and leaves the other answers as they were", async () => {
    setPluginSupports({ castSwap: { ...CS, planRoles: true } })
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, planRoles: true })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
  })

  it("answers false, uncached, when the settings could not be read or the read threw", async () => {
    setPluginSupports({ castSwap: { ...CS, planRoles: true } })
    h.planRoles = { enabled: true }
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json(), JSON.stringify(fail)).toEqual(USER)
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })
})

describe("previz: whether a run may state a 3D previz clip", () => {
  const read = async () => (await app.inject({ method: "GET", url: URL })).json().previz

  it("names the engines a previz clip runs on once the engine declares previzWave: left out before it, and while previz is not true", async () => {
    const engines = async () => (await app.inject({ method: "GET", url: URL })).json().previzEngines
    h.previz = { enabled: true }
    setPluginSupports({ castSwap: { ...CS, previz: true } })
    expect(await engines()).toBeUndefined()
    // Nodaro Wave not offered here: never named.
    setPluginSupports({ castSwap: { ...CS, previz: true, previzWave: true } })
    expect(await engines()).toEqual(["nodaro-prism"])
    h.previz = { enabled: false }
    expect(await engines()).toBeUndefined()
    h.previz = { enabled: true }
    setPluginSupports({ castSwap: { ...CS, previzWave: true } })
    expect(await engines()).toBeUndefined()
  })

  it("answers false for an engine that does not declare castSwap.previz, whatever is saved, without reading the settings for it", async () => {
    h.previz = { enabled: true }
    for (const castSwap of [CS, { ...CS, previz: false }, { ...CS, shotLock: true, styleOnly: true }]) {
      setPluginSupports({ castSwap })
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.json().previz, JSON.stringify(castSwap)).toBe(false)
    }
    // No engine at all (no plugin loaded): the whole answer is the one from before the field, plus false.
    _resetPluginSupportsForTests()
    expect((await app.inject({ method: "GET", url: URL })).json()).toEqual(NO_PLUGIN)
    setPluginSupports({ castSwap: CS })
    h.reads = 0
    expect(await read()).toBe(false)
    expect(h.reads).toBe(1)
  })

  it("answers the deployment's default while no choice is saved: on for Nodaro's own, off under a white-label profile", async () => {
    setPluginSupports({ castSwap: { ...CS, previz: true } })
    for (const saved of [null, {}]) {
      h.previz = saved
      h.previzByDefault = true
      expect(await read(), JSON.stringify(saved)).toBe(true)
      h.previzByDefault = false
      expect(await read(), JSON.stringify(saved)).toBe(false)
    }
    expect(h.reads).toBeGreaterThan(0)
  })

  it("answers the admin's saved choice over the default, either way, and follows no other switch", async () => {
    setPluginSupports({ castSwap: { ...CS, previz: true } })
    h.previz = { enabled: false }
    h.previzByDefault = true
    expect(await read()).toBe(false)
    h.previz = { enabled: true }
    h.previzByDefault = false
    h.planRoles = { enabled: false }
    h.customStyle = { enabled: false }
    expect(await read()).toBe(true)
  })

  it("is one boolean, not a map by engine, and leaves the other answers as they were", async () => {
    setPluginSupports({ castSwap: { ...CS, previz: true } })
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, previz: true })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
  })

  it("answers false, uncached, when the settings could not be read or the read threw", async () => {
    setPluginSupports({ castSwap: { ...CS, previz: true } })
    h.previz = { enabled: true }
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json(), JSON.stringify(fail)).toEqual(USER)
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })
})

describe("planRolesPreviz: whether a 3D previz clip's roles can be planned", () => {
  const get = () => app.inject({ method: "GET", url: URL })
  const BOTH = { ...CS, planRoles: true, previz: true }

  it("is true only while the engine declares it and both planRoles and previz are answered true", async () => {
    setPluginSupports({ castSwap: { ...BOTH, planRolesPreviz: true } })
    const res = await get()
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, planRoles: true, previz: true, planRolesPreviz: true })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    // Either switch off: the plan route, or the run, would refuse it.
    h.planRoles = { enabled: false }
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, previz: true })
    h.planRoles = null
    h.previz = { enabled: false }
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, planRoles: true })
    h.previz = null
    h.planRolesByDefault = false
    expect((await get()).json().planRolesPreviz).toBe(false)
    h.planRolesByDefault = true
    h.previzByDefault = false
    expect((await get()).json().planRolesPreviz).toBe(false)
  })

  it("answers false for an engine that does not declare it, whatever else it takes and whatever is saved", async () => {
    h.planRoles = { enabled: true }
    h.previz = { enabled: true }
    for (const castSwap of [CS, BOTH, { ...BOTH, planRolesPreviz: false }, { ...CS, planRolesPreviz: true }, { ...CS, planRoles: true, planRolesPreviz: true }, { ...CS, previz: true, planRolesPreviz: true }]) {
      setPluginSupports({ castSwap })
      expect((await get()).json().planRolesPreviz, JSON.stringify(castSwap)).toBe(false)
    }
    // An engine from before it: the answers it had, and false.
    setPluginSupports({ castSwap: BOTH })
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, planRoles: true, previz: true })
    // No engine at all.
    _resetPluginSupportsForTests()
    expect((await get()).json()).toEqual(NO_PLUGIN)
  })

  it("answers false, uncached, when the settings could not be read or the read threw", async () => {
    setPluginSupports({ castSwap: { ...BOTH, planRolesPreviz: true } })
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await get()
      expect(res.json(), JSON.stringify(fail)).toEqual(USER)
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })
})

describe("roleFace: whether a person role may keep its own face (the Face chip)", () => {
  const get = () => app.inject({ method: "GET", url: URL })

  it("follows the engine alone: true only while it declares castSwap.roleFace, without reading the settings", async () => {
    for (const castSwap of [CS, { ...CS, roleFace: false }, { ...CS, roleFaceStoredMask: true }]) {
      setPluginSupports({ castSwap })
      expect((await get()).json().roleFace, JSON.stringify(castSwap)).toBe(false)
    }
    setPluginSupports({ castSwap: { ...CS, roleFace: true } })
    h.reads = 0
    const res = await get()
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, roleFace: true, flash: NO_FLASH })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("is in the answer of a failed settings read too", async () => {
    setPluginSupports({ castSwap: { ...CS, roleFace: true, previz: true } })
    h.failed = true
    const res = await get()
    expect(res.json().roleFace).toBe(true)
    expect(res.headers["cache-control"]).toBe("no-store")
  })
})

describe("flash: whether each engine's Flash choice (Nodaro Prism Flash, Nodaro Pulse Flash) is offered", () => {
  const FLASH_ENGINE = { ...CS, flashChoices: true, engines: ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash"] }
  const get = () => app.inject({ method: "GET", url: URL })

  it("is offered per engine only while the engine runs the choices AND Offer Flash is on for it", async () => {
    setPluginSupports({ castSwap: FLASH_ENGINE } as never)
    expect((await get()).json().flash).toEqual(NO_FLASH)
    h.flashOffer = { "nodaro-pulse": "on" }
    expect((await get()).json().flash).toEqual({ "nodaro-prism": false, "nodaro-pulse": true, "motion-prism": false, "motion-pulse": true })
    h.flashOffer = { "nodaro-prism": "on", "nodaro-pulse": "on" }
    expect((await get()).json().flash).toEqual({ "nodaro-prism": true, "nodaro-pulse": true, "motion-prism": true, "motion-pulse": true })
  })

  it("an engine without the choices answers false whatever is saved; it still reads nothing else on their account", async () => {
    h.flashOffer = { "nodaro-prism": "on", "nodaro-pulse": "on" }
    for (const castSwap of [CS, { ...CS, styleChoice: true }, { ...CS, flashModel: true }, { ...CS, flashChoices: true, engines: ["nodaro-prism", "nodaro-pulse"] }]) {
      setPluginSupports({ castSwap } as never)
      expect((await get()).json().flash, JSON.stringify(castSwap)).toEqual(NO_FLASH)
    }
  })

  it("a failed or throwing read answers false, uncached", async () => {
    setPluginSupports({ castSwap: FLASH_ENGINE } as never)
    h.flashOffer = { "nodaro-prism": "on" }
    h.failed = true
    const failed = await get()
    expect(failed.json().flash).toEqual(NO_FLASH)
    expect(failed.headers["cache-control"]).toBe("no-store")
    h.failed = false
    h.throws = true
    expect((await get()).json().flash).toEqual(NO_FLASH)
  })

  it("the retired admin-only test's row offers nothing", async () => {
    setPluginSupports({ castSwap: FLASH_ENGINE } as never)
    h.flashModel = { "nodaro-prism": "on", "nodaro-pulse": "on" }
    expect((await get()).json().flash).toEqual(NO_FLASH)
  })
})

describe("the upscale choice's fields: answered no more", () => {
  const get = () => app.inject({ method: "GET", url: URL })
  const NEXT = {
    "nodaro-prism": { "480p": "720p", "720p": "1080p", "1080p": "4k" },
    "nodaro-pulse": { "720p": "1080p", "1080p": "4k" },
  }

  it("an engine that still declares the choice and what it delivers: neither upscaleChoice nor upscaleTo, and no settings read for them", async () => {
    setPluginSupports({ castSwap: { ...CS, upscaleChoice: true, preciseUpscale: true, upscaleNext: NEXT } } as never)
    h.reads = 0
    const res = await get()
    expect(res.json()).toEqual(WITH_DEFAULTS)
    expect(res.json()).not.toHaveProperty("upscaleChoice")
    expect(res.json()).not.toHaveProperty("upscaleTo")
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("nor in an answer that read the settings, or one whose read failed", async () => {
    setPluginSupports({ castSwap: { ...CS, upscaleChoice: true, preciseUpscale: true, upscaleNext: NEXT, previz: true } } as never)
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }, { failed: false, throws: false }]) {
      Object.assign(h, fail)
      const body = (await get()).json()
      expect(body, JSON.stringify(fail)).not.toHaveProperty("upscaleChoice")
      expect(body, JSON.stringify(fail)).not.toHaveProperty("upscaleTo")
    }
  })
})

describe("resolutions: the sizes each engine choice delivers here, less the steps the admin switched off", () => {
  const get = () => app.inject({ method: "GET", url: URL })
  // The engine's own declaration (`supports().castSwap.deliveredResolutions`), as it is built.
  const DELIVERED = {
    "nodaro-prism": [{ size: "720p", from: "480p", native: true }, { size: "1080p", from: "720p", native: true }, { size: "4k", from: "1080p" }],
    "nodaro-pulse": [{ size: "720p", native: true }, { size: "1080p", from: "720p", native: true }, { size: "4k", from: "1080p" }],
    "nodaro-prism-flash": [{ size: "720p", from: "480p", native: true }, { size: "1080p", from: "720p" }],
    "nodaro-pulse-flash": [{ size: "720p", native: true }, { size: "1080p", from: "720p" }],
  }
  const TAKES = { ...CS, upscaleChoice: true, preciseUpscale: true, deliveredResolution: true, deliveredResolutions: DELIVERED }
  const ALL = {
    "nodaro-prism": ["720p", "1080p", "4k"],
    "nodaro-pulse": ["720p", "1080p", "4k"],
    "nodaro-prism-flash": ["720p", "1080p"],
    "nodaro-pulse-flash": ["720p", "1080p"],
  }
  // Where no step is offered: the sizes each engine makes, as before the step existed.
  const MADE = {
    "nodaro-prism": ["480p", "720p", "1080p"],
    "nodaro-pulse": ["720p", "1080p"],
    "nodaro-prism-flash": ["480p", "720p"],
    "nodaro-pulse-flash": ["720p"],
  }

  it("answers every declared size where every row is on (a setting never saved: its defaults), cacheable", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    const res = await get()
    expect(res.json().resolutions).toEqual(ALL)
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("drops a step the admin switched off, keeping a size the engine makes as it makes it; Prism Flash reads its own row", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    h.preciseUpscale = { "480p": "off", "720p": "1080p", "1080p": "off", flash: { "480p": "1080p", "720p": "off" } }
    expect((await get()).json()).toEqual({
      ...WITH_DEFAULTS,
      resolutions: {
        // 720p stays (the engine makes it); 4K goes (no step delivers it); 480p is not offered (a step is).
        "nodaro-prism": ["720p", "1080p"],
        "nodaro-pulse": ALL["nodaro-pulse"],
        "nodaro-prism-flash": ["720p"],
        "nodaro-pulse-flash": ALL["nodaro-pulse-flash"],
      },
    })
  })

  it("keeps a size whose step is off only where the engine makes it itself", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    // Prism's 480p step off: 720p stays (made as the engine makes it), 1080p and 4K stepped as before.
    h.preciseUpscale = { "480p": "off", "720p": "1080p", "1080p": "4k" }
    expect((await get()).json().resolutions).toEqual(ALL)
    // Prism's 1080p step off: 4K goes, the engine does not make it. Prism Flash's 720p step off: its 1080p goes too.
    h.preciseUpscale = { "480p": "720p", "720p": "1080p", "1080p": "off", flash: { "480p": "720p", "720p": "off" } }
    expect((await get()).json().resolutions).toEqual({ ...ALL, "nodaro-prism": ["720p", "1080p"], "nodaro-prism-flash": ["720p"] })
    // Only Prism's 1080p step on: 720p and 1080p as made, 4K stepped; no 480p (a step is offered).
    h.preciseUpscale = { "480p": "off", "720p": "off", "1080p": "4k", flash: { "480p": "off", "720p": "off" } }
    expect((await get()).json().resolutions).toEqual({ ...ALL, "nodaro-prism": ["720p", "1080p", "4k"], "nodaro-prism-flash": MADE["nodaro-prism-flash"] })
  })

  it("offers each engine's own sizes where no step is offered: every row off, Topaz withheld, or no row read", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    h.preciseUpscale = { "480p": "off", "720p": "off", "1080p": "off", flash: { "480p": "off", "720p": "off" } }
    expect((await get()).json().resolutions).toEqual({ ...ALL, "nodaro-prism": MADE["nodaro-prism"], "nodaro-prism-flash": MADE["nodaro-prism-flash"] })
    h.preciseUpscale = null
    h.topazDisabled = true
    expect((await get()).json().resolutions).toEqual(MADE)
    h.topazDisabled = false
    setPluginSupports({ castSwap: { ...TAKES, preciseUpscale: false } } as never)
    expect((await get()).json().resolutions).toEqual({ ...ALL, "nodaro-prism": MADE["nodaro-prism"], "nodaro-prism-flash": MADE["nodaro-prism-flash"] })
  })

  it("offers no Prism-family step, uncached, when the settings cannot be read, and never fails the route", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await get()
      expect(res.statusCode, JSON.stringify(fail)).toBe(200)
      expect(res.json().resolutions, JSON.stringify(fail)).toEqual({ ...ALL, "nodaro-prism": MADE["nodaro-prism"], "nodaro-prism-flash": MADE["nodaro-prism-flash"] })
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })

  it("is {} where the engine does not deliver resolutions, and reads what it declares defensively", async () => {
    setPluginSupports({ castSwap: { ...TAKES, deliveredResolution: false } } as never)
    expect((await get()).json().resolutions).toEqual({})
    setPluginSupports({ castSwap: { ...CS, upscaleChoice: true, deliveredResolutions: DELIVERED } } as never)
    expect((await get()).json().resolutions).toEqual({})
    // Nothing declared, or nothing readable: each engine's own sizes. Unknown ids, sizes and `from`s are dropped.
    setPluginSupports({ castSwap: { ...CS, deliveredResolution: true } } as never)
    h.reads = 0
    const res = await get()
    expect(res.json().resolutions).toEqual(MADE)
    expect(h.reads).toBe(1)
    setPluginSupports({
      castSwap: {
        ...CS,
        deliveredResolution: true,
        deliveredResolutions: {
          "nodaro-pulse": [{ size: "8k", from: "1080p" }, { size: "4k", from: "1080p" }, { size: "1080p", from: "960p" }, "720p", { size: "720p" }, { size: "4k" }],
          "motion-pulse": [{ size: "4k", from: "1080p" }],
          "nodaro-prism": "720p",
        },
      },
    } as never)
    expect((await get()).json().resolutions).toEqual({ ...MADE, "nodaro-pulse": ["720p", "4k"] })
  })
})

describe("portion and shortClips: a part of the clip and 2-second clips, as the engine declares them", () => {
  const get = () => app.inject({ method: "GET", url: URL })

  it("follow the engine alone: true only while it declares each, never reading the settings", async () => {
    for (const castSwap of [CS, { ...CS, portion: false, shortClips: false, longClips: null }, { ...CS, portion: "yes", shortClips: 1 }]) {
      setPluginSupports({ castSwap } as never)
      const answer = (await get()).json()
      expect(answer.portion, JSON.stringify(castSwap)).toBe(false)
      expect(answer.shortClips, JSON.stringify(castSwap)).toBe(false)
    }
    setPluginSupports({ castSwap: { ...CS, portion: true } } as never)
    h.reads = 0
    const res = await get()
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, portion: true })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
    setPluginSupports({ castSwap: { ...CS, shortClips: true } } as never)
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, shortClips: true })
    setPluginSupports({ castSwap: { ...CS, portion: true, shortClips: true } } as never)
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, portion: true, shortClips: true })
    _resetPluginSupportsForTests()
    expect((await get()).json()).toEqual(NO_PLUGIN)
  })

  it("are in the answer of a failed or throwing settings read too, and of one that read the settings", async () => {
    setPluginSupports({ castSwap: { ...CS, portion: true, shortClips: true, previz: true } } as never)
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await get()
      expect(res.json().portion, JSON.stringify(fail)).toBe(true)
      expect(res.json().shortClips, JSON.stringify(fail)).toBe(true)
      expect(res.headers["cache-control"]).toBe("no-store")
    }
    Object.assign(h, { failed: false, throws: false })
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, previz: true, portion: true, shortClips: true })
  })
})

describe("motionRoute: whether a typed motion change is priced its own way, as the engine says", () => {
  const get = () => app.inject({ method: "GET", url: URL })

  it("is passed on as the engine declares it, live or not, without reading the settings", async () => {
    for (const live of [true, false]) {
      setPluginSupports({ castSwap: { ...CS, motionRoute: { live } } } as never)
      h.reads = 0
      const res = await get()
      expect(res.json()).toEqual({ ...WITH_DEFAULTS, motionRoute: { live } })
      expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
      expect(h.reads).toBe(1)
    }
  })

  it("is left out, never answered false, when the engine declares nothing readable", async () => {
    // An engine from before the declaration may price that way without saying so: no key is "not said".
    for (const castSwap of [CS, { ...CS, motionRoute: null }, { ...CS, motionRoute: true }, { ...CS, motionRoute: {} }, { ...CS, motionRoute: { live: "yes" } }, { ...CS, motionRoute: { live: 1 } }]) {
      setPluginSupports({ castSwap } as never)
      const answer = (await get()).json()
      expect("motionRoute" in answer, JSON.stringify(castSwap)).toBe(false)
      expect(answer).toEqual(WITH_DEFAULTS)
    }
    _resetPluginSupportsForTests()
    expect("motionRoute" in (await get()).json()).toBe(false)
  })

  it("is in the answer of a failed or throwing settings read too, and of one that read the settings", async () => {
    for (const live of [true, false]) {
      setPluginSupports({ castSwap: { ...CS, motionRoute: { live }, previz: true } } as never)
      for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
        Object.assign(h, fail)
        const res = await get()
        expect(res.json().motionRoute, JSON.stringify({ live, fail })).toEqual({ live })
        expect(res.headers["cache-control"]).toBe("no-store")
      }
      Object.assign(h, { failed: false, throws: false })
      expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, previz: true, motionRoute: { live } })
    }
  })

  it("is left out of a failed or throwing settings read too when the engine declares nothing: never a default of false", async () => {
    // An engine that reads the settings (it takes a 3D previz clip) and says nothing of the motion route.
    setPluginSupports({ castSwap: { ...CS, previz: true } } as never)
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await get()
      expect(res.headers["cache-control"]).toBe("no-store")
      expect("motionRoute" in res.json(), JSON.stringify(fail)).toBe(false)
    }
    Object.assign(h, { failed: false, throws: false })
    expect("motionRoute" in (await get()).json()).toBe(false)
  })

  it("is read from the engine at each request, never kept from an earlier answer", async () => {
    setPluginSupports({ castSwap: { ...CS, motionRoute: { live: true } } } as never)
    expect((await get()).json().motionRoute).toEqual({ live: true })
    setPluginSupports({ castSwap: { ...CS, motionRoute: { live: false } } } as never)
    expect((await get()).json().motionRoute).toEqual({ live: false })
    setPluginSupports({ castSwap: CS } as never)
    expect("motionRoute" in (await get()).json()).toBe(false)
  })
})

describe("quality: the delivered sizes where a run has a Quality choice here", () => {
  const get = () => app.inject({ method: "GET", url: URL })
  const DELIVERED = {
    "nodaro-prism": [{ size: "720p", from: "480p", native: true }, { size: "1080p", from: "720p", native: true }, { size: "4k", from: "1080p" }],
    "nodaro-pulse": [{ size: "720p", native: true }, { size: "1080p", from: "720p", native: true }, { size: "4k", from: "1080p" }],
    "nodaro-prism-flash": [{ size: "720p", from: "480p", native: true }, { size: "1080p", from: "720p" }],
    "nodaro-pulse-flash": [{ size: "720p", native: true }, { size: "1080p", from: "720p" }],
  }
  const FULL = { "nodaro-prism": ["480p", "720p", "1080p"], "nodaro-pulse": ["720p", "1080p"], "nodaro-prism-flash": ["480p", "720p"], "nodaro-pulse-flash": ["720p"] }
  const TAKES = { ...CS, upscaleChoice: true, preciseUpscale: true, deliveredResolution: true, deliveredResolutions: DELIVERED, quality: true, qualityFull: FULL }
  // Full's sizes that are also delivered by a step: Pulse's 720p is made by the engine either way, so it has no choice.
  const ALL = { "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["1080p"], "nodaro-prism-flash": ["720p"] }

  it("answers the sizes the engine makes itself that a step also delivers, cacheable", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    const res = await get()
    expect(res.json().quality).toEqual(ALL)
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
  })

  it("lists 4K only where the engine declares it makes 4K itself", async () => {
    setPluginSupports({ castSwap: { ...TAKES, qualityFull: { ...FULL, "nodaro-prism": [...FULL["nodaro-prism"], "4k"] } } } as never)
    expect((await get()).json().quality).toEqual({ ...ALL, "nodaro-prism": ["720p", "1080p", "4k"] })
  })

  it("removes the sizes whose step the admin switched off, and every size while the step is withheld here", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    h.preciseUpscale = { "480p": "720p", "720p": "off", "1080p": "off", flash: { "480p": "off", "720p": "off" } }
    expect((await get()).json().quality).toEqual({ "nodaro-prism": ["720p"], "nodaro-pulse": ["1080p"] })
    h.topazDisabled = true
    expect((await get()).json().quality).toEqual({})
  })

  it("answers no Prism-family size, uncached, when the settings could not be read", async () => {
    setPluginSupports({ castSwap: TAKES } as never)
    for (const fail of [{ failed: true }, { throws: true }]) {
      Object.assign(h, { failed: false, throws: false }, fail)
      const res = await get()
      expect(res.json().quality, JSON.stringify(fail)).toEqual({ "nodaro-pulse": ["1080p"] })
      expect(res.headers["cache-control"]).toBe("no-store")
    }
  })

  it("is {} where the engine does not take the choice or deliver resolutions, whatever else it declares", async () => {
    for (const castSwap of [CS, { ...TAKES, quality: undefined }, { ...TAKES, quality: "true" }, { ...TAKES, deliveredResolution: undefined }, { ...TAKES, qualityFull: undefined }, { ...TAKES, qualityFull: [] }]) {
      setPluginSupports({ castSwap } as never)
      expect((await get()).json().quality, JSON.stringify(castSwap)).toEqual({})
    }
  })

  it("reads what the engine declares defensively: unknown engine choices and sizes are dropped, a size once", async () => {
    setPluginSupports({ castSwap: { ...TAKES, qualityFull: { "nodaro-prism": ["1080p", "8k", 7, "720p", "720p"], "nodaro-pulse": "1080p", "motion-max": ["720p"], __proto__: { "nodaro-prism-flash": ["720p"] } } } } as never)
    expect((await get()).json().quality).toEqual({ "nodaro-prism": ["720p", "1080p"] })
  })
})

describe("longClips: a source over 30 s run in parts, as the engine declares it", () => {
  const get = () => app.inject({ method: "GET", url: URL })

  it("follows the engine alone: its maxSourceSec while it declares a finite one over 30, else null, never reading the settings", async () => {
    for (const longClips of [undefined, null, true, 120, {}, { maxSourceSec: "120" }, { maxSourceSec: 30 }, { maxSourceSec: 12 }, { maxSourceSec: Number.POSITIVE_INFINITY }, { maxSourceSec: Number.NaN }]) {
      setPluginSupports({ castSwap: { ...CS, longClips } } as never)
      expect((await get()).json().longClips, JSON.stringify(longClips)).toBeNull()
    }
    setPluginSupports({ castSwap: { ...CS, longClips: { maxSourceSec: 120 } } } as never)
    h.reads = 0
    const res = await get()
    expect(res.json()).toEqual({ ...WITH_DEFAULTS, longClips: { maxSourceSec: 120 } })
    expect(res.headers["cache-control"]).toBe(`public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`)
    expect(h.reads).toBe(1)
    setPluginSupports({ castSwap: { ...CS, longClips: { maxSourceSec: 90.5, other: true } } } as never)
    expect((await get()).json().longClips).toEqual({ maxSourceSec: 90.5 })
    _resetPluginSupportsForTests()
    expect((await get()).json()).toEqual(NO_PLUGIN)
  })

  it("is in the answer of a failed or throwing settings read too, and of one that read the settings", async () => {
    setPluginSupports({ castSwap: { ...CS, longClips: { maxSourceSec: 120 }, previz: true } } as never)
    for (const fail of [{ failed: true, throws: false }, { failed: false, throws: true }]) {
      Object.assign(h, fail)
      const res = await get()
      expect(res.json().longClips, JSON.stringify(fail)).toEqual({ maxSourceSec: 120 })
      expect(res.headers["cache-control"]).toBe("no-store")
    }
    Object.assign(h, { failed: false, throws: false })
    expect((await get()).json()).toEqual({ ...WITH_DEFAULTS, previz: true, longClips: { maxSourceSec: 120 } })
  })

  it("answers a fresh record each time: a change to one answer never reaches the next", async () => {
    setPluginSupports({ castSwap: { ...CS, longClips: { maxSourceSec: 120 } } } as never)
    const first = (await get()).json()
    first.longClips.maxSourceSec = 1
    expect((await get()).json().longClips).toEqual({ maxSourceSec: 120 })
  })
})
