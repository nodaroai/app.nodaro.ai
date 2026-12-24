import { describe, expect, it, vi } from "vitest"
import Fastify from "fastify"
import { STYLE_CHOICE_BEFORE_WAVE } from "./fixtures/style-choice-before-wave.js"

/**
 * `GET /v1/video-remake/style-choice` holds only the engines offered here
 * (`videoRemakeOfferedIn`, lib/cast-swap-engines.ts), and lists each offered
 * engine's per-run choices (`choices`).
 *
 * What must hold:
 *  - with nothing listed (no `video_remake_offer` row), every answer for a
 *    package that runs Nodaro Prism, Nodaro Pulse and their Flash choices is
 *    byte for byte the answer from before Nodaro Wave existed, apart from the
 *    added `choices` (fixtures/style-choice-before-wave.ts, recorded from the
 *    earlier code): saved rows or none, a failed read and a read that throws;
 *  - with Nodaro Wave offered here, every map carries it (and no earlier id
 *    for it), and `choices` lists its Prime choice;
 *  - listed for another environment, or not run by the package, it is in no map.
 */
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, failed: false, throws: false }))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/app-settings.js")>()),
  getAppSettings: async () => {
    if (h.throws) throw new Error("boom")
    return h.settings
  },
  settingsReadFailed: () => h.failed,
}))
vi.mock("../../../lib/nodaro-motion-custom-style-default.js", () => ({ customStyleOfferedByDefault: () => true }))
vi.mock("../../../lib/nodaro-motion-plan-roles-default.js", () => ({ planRolesOfferedByDefault: () => true }))
vi.mock("../../../lib/nodaro-motion-previz-default.js", () => ({ previzOfferedByDefault: () => true }))
vi.mock("../../../lib/topaz-video-availability.js", () => ({ topazVideoDisabledHere: () => false }))

const { castSwapStyleChoiceRoutes } = await import("../cast-swap-style-choice.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../../lib/private-plugins/supports-registry.js")

const BEFORE_WAVE_CASTSWAP = {
  roleKinds: ["person", "location", "product", "pet"],
  fixedReferences: true,
  fullQuality: true,
  resolutions: ["480p", "720p", "1080p"],
  trendRun: true,
  engines: ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash", "seedance-2-5", "kling-4"],
  engineAliases: true,
  styleChoice: true,
  flashChoices: true,
  styleOnly: true,
  preciseArtStyle: true,
  preciseArtStyleAlone: true,
  customStyle: true,
  planRoles: true,
  planRolesPreviz: true,
  previz: true,
  roleFace: true,
  preciseUpscale: true,
  upscaleChoice: true,
  portion: true,
  shortClips: true,
  longClips: { maxSourceSec: 120 },
  motionRoute: { live: true },
  deliveredResolution: true,
  deliveredResolutions: {
    "nodaro-prism": [{ size: "480p" }, { size: "720p", from: "480p", native: true }, { size: "1080p", from: "720p", native: true }, { size: "4k", from: "1080p" }],
    "nodaro-pulse": [{ size: "720p" }, { size: "1080p", from: "720p", native: true }, { size: "4k", from: "1080p" }],
    "nodaro-prism-flash": [{ size: "480p" }, { size: "720p", from: "480p", native: true }, { size: "1080p", from: "720p" }],
    "nodaro-pulse-flash": [{ size: "720p" }, { size: "1080p", from: "720p" }],
  },
  quality: true,
  qualityFull: { "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["1080p"], "nodaro-prism-flash": ["720p"] },
}

const NO_ROWS = {
  nodaro_motion_style: null,
  nodaro_motion_custom_style: null,
  nodaro_motion_plan_roles: null,
  nodaro_motion_previz: null,
  nodaro_motion_flash_offer: null,
  nodaro_motion_precise_upscale: null,
  video_remake_defaults: null,
}
const WITH_ROWS = {
  ...NO_ROWS,
  nodaro_motion_style: { "nodaro-pulse": "flex" },
  nodaro_motion_flash_offer: { "nodaro-prism": "on", "nodaro-pulse": "on" },
  nodaro_motion_precise_upscale: { "480p": "720p", "720p": "off", "1080p": "4k", flash: { "480p": "off" } },
  video_remake_defaults: { "nodaro-prism": { style: "precise", resolution: "1080p", quality: "full" }, "nodaro-pulse": { resolution: "720p" } },
  nodaro_motion_custom_style: { enabled: false },
}

const WAVE_CASTSWAP = {
  ...BEFORE_WAVE_CASTSWAP,
  engines: [...BEFORE_WAVE_CASTSWAP.engines, "nodaro-wave", "happywan"],
  choices: ["nodaro-wave-prime"],
}
const WAVE_HERE = { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging"] } }

async function answer(): Promise<{ status: number; cacheControl: unknown; body: string }> {
  const app = Fastify({ logger: false })
  await app.register(castSwapStyleChoiceRoutes)
  await app.ready()
  const res = await app.inject({ method: "GET", url: "/v1/video-remake/style-choice" })
  await app.close()
  return { status: res.statusCode, cacheControl: res.headers["cache-control"], body: res.body }
}

/** The answer without `choices`, as written: the bytes of every other key, in order. */
function withoutChoices(body: string): string {
  const { choices: _choices, ...rest } = JSON.parse(body) as Record<string, unknown>
  return JSON.stringify(rest)
}

const FLASH_CHOICES = (prism: boolean, pulse: boolean) => ({
  "nodaro-prism": [{ id: "nodaro-prism-flash", kind: "flash", name: "Nodaro Prism Flash", offered: prism, resolutions: ["480p", "720p"], maxImages: 10 }],
  "nodaro-pulse": [{ id: "nodaro-pulse-flash", kind: "flash", name: "Nodaro Pulse Flash", offered: pulse, resolutions: ["720p"], maxSec: 20 }],
})

async function inEnvironment<T>(env: string | undefined, run: () => Promise<T>): Promise<T> {
  const saved = process.env.RAILWAY_ENVIRONMENT_NAME
  const savedOverride = process.env.RUNTIME_ENV
  delete process.env.RUNTIME_ENV
  if (env === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME
  else process.env.RAILWAY_ENVIRONMENT_NAME = env
  try {
    return await run()
  } finally {
    if (saved === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME
    else process.env.RAILWAY_ENVIRONMENT_NAME = saved
    if (savedOverride !== undefined) process.env.RUNTIME_ENV = savedOverride
  }
}

describe("GET /v1/video-remake/style-choice with nothing listed", () => {
  it.each([
    ["noRows", NO_ROWS, false, false, FLASH_CHOICES(false, false)],
    ["withRows", WITH_ROWS, false, false, FLASH_CHOICES(true, true)],
    ["readFailed", WITH_ROWS, true, false, FLASH_CHOICES(false, false)],
    ["readThrows", WITH_ROWS, false, true, FLASH_CHOICES(false, false)],
  ] as const)("answers %s exactly as before Nodaro Wave, apart from the added choices", async (name, settings, failed, throws, choices) => {
    for (const env of ["staging", undefined]) {
      for (const castSwap of [BEFORE_WAVE_CASTSWAP, WAVE_CASTSWAP]) {
        _resetPluginSupportsForTests()
        setPluginSupports({ castSwap: castSwap as never })
        h.settings = settings
        h.failed = failed
        h.throws = throws
        const got = await inEnvironment(env, answer)
        const before = STYLE_CHOICE_BEFORE_WAVE[name]
        expect(got.status).toBe(before.status)
        expect(got.cacheControl).toBe(before.cacheControl)
        expect(withoutChoices(got.body), `${name} ${env} ${castSwap.engines.length}`).toBe(before.body)
        expect(JSON.parse(got.body).choices).toEqual(choices)
      }
    }
    h.failed = false
    h.throws = false
  })
})

describe("GET /v1/video-remake/style-choice with Nodaro Wave listed", () => {
  it("honors the saved form choice, forced styles and deployment availability including links to the selected engine", async () => {
    setPluginSupports({ castSwap: { ...WAVE_CASTSWAP, waveModes: true } as never })
    const read = async () => JSON.parse((await inEnvironment("staging", answer)).body)
    const formStart = { engine: "nodaro-pulse", style: "motion" }
    h.settings = { ...NO_ROWS, video_remake_form_start: formStart }
    const pulse = await read()
    expect(pulse.formStart).toEqual(formStart)
    expect(pulse.defaults["nodaro-pulse"].style).toBe("motion")
    h.settings = { ...h.settings, nodaro_motion_style: { "nodaro-pulse": "precise" } }
    expect((await read()).formStart.style).toBe("precise")
    h.settings = { ...h.settings, video_remake_form_start: { engine: "nodaro-wave", style: "motion" } }
    expect((await read()).formStart).toBeUndefined()
    h.settings = { ...h.settings, video_remake_offer: WAVE_HERE }
    expect((await read()).formStart.style).toBe("motion")
    setPluginSupports({ castSwap: WAVE_CASTSWAP as never })
    expect((await read()).formStart.style).toBe("precise")
  })

  it("offers Wave modes under one engine and only Prime's native 4K under its own choice", async () => {
    const sizes = WAVE_CASTSWAP.deliveredResolutions["nodaro-prism"]
    const prime = [...sizes.slice(0, -1), { size: "4k", from: "1080p", native: true }]
    const cs = {
      ...WAVE_CASTSWAP,
      deliveredResolutions: { ...WAVE_CASTSWAP.deliveredResolutions, "nodaro-wave": sizes, "nodaro-wave-prime": prime },
      qualityFull: { ...WAVE_CASTSWAP.qualityFull, "nodaro-wave": ["720p", "1080p"], "nodaro-wave-prime": ["720p", "1080p", "4k"] },
    }
    h.settings = { ...NO_ROWS, video_remake_offer: WAVE_HERE, video_remake_defaults: { "nodaro-wave": { style: "motion", quality: "full" } } }
    for (const waveModes of [true, false]) {
      setPluginSupports({ castSwap: { ...cs, waveModes } as never })
      const body = JSON.parse((await inEnvironment("staging", answer)).body)
      expect(body.engines["nodaro-wave"]).toBe(waveModes ? "user" : "precise")
      expect(body.formStart).toEqual({ engine: "nodaro-wave", style: "precise" })
      expect(body.defaults["nodaro-wave"].style).toBe("precise")
      for (const key of ["styleOnly", "preciseArtStyle", "preciseArtStyleAlone", "customStyle"]) {
        expect(body[key]["nodaro-wave"]).toBe(waveModes)
        expect(body[key]["nodaro-wave-prime"]).toBeUndefined()
        expect(body[key]["nodaro-pulse"]).toBe(false)
      }
      for (const id of ["nodaro-wave", "nodaro-wave-prime"]) {
        expect(body.resolutions[id]).toEqual(waveModes ? ["480p", "720p", "1080p", "4k"] : ["480p", "720p", "1080p"])
      }
      expect(body.quality["nodaro-wave"]).toEqual(waveModes ? ["720p", "1080p"] : undefined)
      expect(body.quality["nodaro-wave-prime"]).toEqual(waveModes ? ["720p", "1080p", "4k"] : undefined)
      expect(body.quality["nodaro-prism"]).not.toContain("4k")
      expect(body.choices["nodaro-wave"][0].resolutions).toEqual(body.resolutions["nodaro-wave-prime"])
    }
  })

  it("answers every map with Nodaro Wave where it is offered here, and lists its Prime choice", async () => {
    _resetPluginSupportsForTests()
    setPluginSupports({ castSwap: WAVE_CASTSWAP as never })
    h.settings = { ...WITH_ROWS, video_remake_offer: WAVE_HERE }
    const body = JSON.parse((await inEnvironment("staging", answer)).body)
    // Nodaro Wave runs Precise only: answered "precise", never "user".
    expect(body.engines).toEqual({ "nodaro-prism": "user", "nodaro-pulse": "flex", "nodaro-wave": "precise", "motion-prism": "user", "motion-pulse": "flex" })
    for (const key of ["styleOnly", "preciseArtStyle", "preciseArtStyleAlone", "customStyle", "flash"]) {
      expect(body[key]["nodaro-wave"], key).toBe(false)
      expect(Object.keys(body[key]), key).toEqual(["nodaro-prism", "nodaro-pulse", "nodaro-wave", "motion-prism", "motion-pulse"])
    }
    expect(body.resolutions["nodaro-wave"]).toEqual(["480p", "720p", "1080p"])
    expect(body.quality["nodaro-wave"]).toBeUndefined()
    // Its Prime choice, offered here, by its own id: its sizes (none declared: the choice's own), and no Quality
    // choice (Wave has no upscale step), after every key from before.
    expect(body.resolutions["nodaro-wave-prime"]).toEqual(["480p", "720p", "1080p"])
    expect(Object.keys(body.resolutions).at(-1)).toBe("nodaro-wave-prime")
    expect(body.quality["nodaro-wave-prime"]).toBeUndefined()
    expect(body.defaults["nodaro-wave"]).toEqual({ style: "precise" })
    expect(body.choices).toEqual({
      ...FLASH_CHOICES(true, true),
      "nodaro-wave": [{ id: "nodaro-wave-prime", kind: "prime", name: "Nodaro Wave Prime", offered: true, resolutions: ["480p", "720p", "1080p"] }],
    })
  })

  it("answers Nodaro Wave's style from the engine's facts (Precise only), never from a stored row", async () => {
    _resetPluginSupportsForTests()
    setPluginSupports({ castSwap: { ...WAVE_CASTSWAP, styleChoice: true } as never })
    for (const stored of [null, { "nodaro-wave": "flex" }, { "nodaro-wave": "user" }, { "nodaro-wave": "precise", "nodaro-prism": "flex" }]) {
      h.settings = { ...NO_ROWS, nodaro_motion_style: stored, video_remake_offer: WAVE_HERE }
      const body = JSON.parse((await inEnvironment("staging", answer)).body)
      expect(body.engines["nodaro-wave"], JSON.stringify(stored)).toBe("precise")
    }
    // Prism keeps what is stored.
    expect(JSON.parse((await inEnvironment("staging", answer)).body).engines["nodaro-prism"]).toBe("flex")
    // Its run default too: Precise, whatever the stored defaults row holds for it.
    h.settings = { ...NO_ROWS, video_remake_defaults: { "nodaro-wave": { style: "motion" } }, video_remake_offer: WAVE_HERE }
    expect(JSON.parse((await inEnvironment("staging", answer)).body).defaults["nodaro-wave"]).toEqual({ style: "precise" })
  })

  it("answers what Tools shows beside the full offer, never instead of it", async () => {
    _resetPluginSupportsForTests()
    setPluginSupports({ castSwap: WAVE_CASTSWAP as never })
    h.settings = { ...NO_ROWS, video_remake_offer: WAVE_HERE }
    const byDefault = JSON.parse((await inEnvironment("staging", answer)).body)
    expect(byDefault.toolsShown).toEqual({ engines: ["nodaro-wave"], choices: [] })
    expect(Object.keys(byDefault.engines)).toEqual(expect.arrayContaining(["nodaro-prism", "nodaro-pulse", "nodaro-wave"]))
    h.settings = { ...h.settings, video_remake_tools_shown: { staging: ["nodaro-prism", "nodaro-wave", "nodaro-wave-prime"] } }
    const saved = JSON.parse((await inEnvironment("staging", answer)).body)
    expect(saved.toolsShown).toEqual({ engines: ["nodaro-prism", "nodaro-wave"], choices: ["nodaro-wave-prime"] })
    expect({ ...saved, toolsShown: null }).toEqual({ ...byDefault, toolsShown: null })
    // Nothing shown is offered: no key, so Tools shows everything offered.
    h.settings = NO_ROWS
    expect(JSON.parse((await inEnvironment("staging", answer)).body).toolsShown).toBeUndefined()
  })

  it("lists the Prime choice as not offered where the row lists Nodaro Wave alone", async () => {
    _resetPluginSupportsForTests()
    setPluginSupports({ castSwap: WAVE_CASTSWAP as never })
    h.settings = { ...NO_ROWS, video_remake_offer: { "nodaro-wave": { environments: ["staging"] } } }
    const body = JSON.parse((await inEnvironment("staging", answer)).body)
    expect(body.choices["nodaro-wave"]).toEqual([expect.objectContaining({ id: "nodaro-wave-prime", offered: false })])
    // Not offered: no sizes of its own.
    expect(body.resolutions["nodaro-wave"]).toEqual(["480p", "720p", "1080p"])
    expect(body.resolutions["nodaro-wave-prime"]).toBeUndefined()
  })

  it("answers the Prime choice's sizes as the package declares them, where offered", async () => {
    _resetPluginSupportsForTests()
    const declared = { ...WAVE_CASTSWAP.deliveredResolutions, "nodaro-wave-prime": [{ size: "720p" }, { size: "480p" }] }
    setPluginSupports({ castSwap: { ...WAVE_CASTSWAP, deliveredResolutions: declared } as never })
    h.settings = { ...NO_ROWS, video_remake_offer: WAVE_HERE }
    const body = JSON.parse((await inEnvironment("staging", answer)).body)
    expect(body.resolutions["nodaro-wave-prime"]).toEqual(["480p", "720p"])
  })

  it("leaves Nodaro Wave out of every map where it is listed for another environment, or the package does not run it", async () => {
    for (const [castSwap, env] of [[WAVE_CASTSWAP, "production"], [BEFORE_WAVE_CASTSWAP, "staging"], [WAVE_CASTSWAP, undefined]] as const) {
      _resetPluginSupportsForTests()
      setPluginSupports({ castSwap: castSwap as never })
      h.settings = { ...NO_ROWS, video_remake_offer: WAVE_HERE }
      const got = await inEnvironment(env, answer)
      expect(got.body).not.toContain("nodaro-wave")
      expect(withoutChoices(got.body)).toBe(STYLE_CHOICE_BEFORE_WAVE.noRows.body)
    }
  })
})
