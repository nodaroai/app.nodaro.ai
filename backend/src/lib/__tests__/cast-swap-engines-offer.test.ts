import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The ONE reader of where Video Remake offers its engines and choices
 * (`offeredVideoRemakeEngines`, `offeredVideoRemakeChoices`, and
 * `videoRemakeOfferedIn` for a caller that already read the settings): every
 * engine and choice the loaded engine package declares, a `listed` one only
 * where the `video_remake_offer` row lists this environment, and a choice only
 * where its engine is offered.
 */
const h = vi.hoisted(() => ({ offer: null as unknown, failed: false, throws: false, reads: 0 }))

vi.mock("../app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app-settings.js")>()),
  getAppSettings: async () => {
    h.reads++
    if (h.throws) throw new Error("boom")
    return { video_remake_offer: h.offer }
  },
  settingsReadFailed: () => h.failed,
}))

const {
  offeredVideoRemakeChoices,
  offeredVideoRemakeEngines,
  videoRemakeOfferedIn,
  videoRemakeIdOfferedHere,
  loadedEngineRuns,
  loadedPackageKnowsEngine,
  publicEngineIdForLoadedEngine,
} = await import("../cast-swap-engines.js")
const { NODARO_MOTION_ENGINES } = await import("@nodaro/shared/models")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../private-plugins/supports-registry.js")

/** Every engine and choice from before Nodaro Wave, as a current package declares them. */
const TODAY = { engines: ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash", "seedance-2-5", "kling-4"], flashChoices: true }
/** A package that also runs Nodaro Wave and its Prime choice. */
const WITH_WAVE = { ...TODAY, engines: [...TODAY.engines, "nodaro-wave", "happywan"], choices: ["nodaro-wave-prime"] }
const LISTED_HERE = { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging"] } }

const KEYS = ["RUNTIME_ENV", "RAILWAY_ENVIRONMENT_NAME"] as const
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
  h.offer = null
  h.failed = false
  h.throws = false
  h.reads = 0
  _resetPluginSupportsForTests()
})

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  _resetPluginSupportsForTests()
})

const declare = (castSwap: unknown) => setPluginSupports({ castSwap: castSwap as never })

describe("offeredVideoRemakeEngines / offeredVideoRemakeChoices", () => {
  it("with no row, offers every engine and choice from before Nodaro Wave exactly where it was offered", async () => {
    declare(TODAY)
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])
    expect(await offeredVideoRemakeChoices()).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash"])
    declare({ engines: ["seedance-2-5"] })
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism"])
    expect(await offeredVideoRemakeChoices()).toEqual([])
    _resetPluginSupportsForTests()
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism"])
  })

  it("never reads the settings while the package declares no listed id", async () => {
    declare(TODAY)
    await offeredVideoRemakeEngines()
    await offeredVideoRemakeChoices()
    expect(h.reads).toBe(0)
  })

  it("offers Nodaro Wave and its Prime choice only where the package declares them and the row lists this environment", async () => {
    declare(WITH_WAVE)
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])
    expect(await offeredVideoRemakeChoices()).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash"])

    h.offer = LISTED_HERE
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse", "nodaro-wave"])
    expect(await offeredVideoRemakeChoices()).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash", "nodaro-wave-prime"])

    process.env.RAILWAY_ENVIRONMENT_NAME = "production"
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])

    process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
    declare(TODAY)
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])
    expect(await offeredVideoRemakeChoices()).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash"])
  })

  it("reads a package that names Nodaro Wave by its internal id as declaring it", async () => {
    declare({ ...TODAY, engines: [...TODAY.engines, "happywan"] })
    h.offer = LISTED_HERE
    expect(await offeredVideoRemakeEngines()).toContain("nodaro-wave")
  })

  it("offers a choice only where its engine is offered", async () => {
    declare({ ...TODAY, choices: ["nodaro-wave-prime"] })
    h.offer = LISTED_HERE
    expect(await offeredVideoRemakeChoices()).not.toContain("nodaro-wave-prime")
    declare(WITH_WAVE)
    h.offer = { "nodaro-wave-prime": { environments: ["staging"] } }
    expect(await offeredVideoRemakeEngines()).not.toContain("nodaro-wave")
    expect(await offeredVideoRemakeChoices()).not.toContain("nodaro-wave-prime")
    h.offer = { "nodaro-wave": { environments: ["staging"] } }
    expect(await offeredVideoRemakeEngines()).toContain("nodaro-wave")
    expect(await offeredVideoRemakeChoices()).not.toContain("nodaro-wave-prime")
  })

  it("keeps the Flash choices on today's declaration (flashChoices and the id listed)", async () => {
    declare({ engines: TODAY.engines })
    expect(await offeredVideoRemakeChoices()).toEqual([])
    declare({ ...TODAY, engines: ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash"] })
    expect(await offeredVideoRemakeChoices()).toEqual(["nodaro-prism-flash"])
  })

  it("offers a listed id nowhere, without throwing, on a deployment with no name, a failed read or a read that throws", async () => {
    declare(WITH_WAVE)
    h.offer = LISTED_HERE
    delete process.env.RAILWAY_ENVIRONMENT_NAME
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])
    process.env.RUNTIME_ENV = "local"
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])
    delete process.env.RUNTIME_ENV
    process.env.RAILWAY_ENVIRONMENT_NAME = "staging"

    h.failed = true
    expect(await offeredVideoRemakeEngines()).toEqual(["nodaro-prism", "nodaro-pulse"])
    expect(await offeredVideoRemakeChoices()).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash"])
    h.failed = false
    h.throws = true
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await expect(offeredVideoRemakeEngines()).resolves.toEqual(["nodaro-prism", "nodaro-pulse"])
      await expect(offeredVideoRemakeChoices()).resolves.toEqual(["nodaro-prism-flash", "nodaro-pulse-flash"])
    } finally {
      warn.mockRestore()
    }
  })
})

describe("videoRemakeOfferedIn (settings the caller already read)", () => {
  it("answers as the readers do, from those settings, without reading them again", () => {
    declare(WITH_WAVE)
    expect(videoRemakeOfferedIn({ video_remake_offer: LISTED_HERE } as never)).toEqual({
      engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave"],
      choices: ["nodaro-prism-flash", "nodaro-pulse-flash", "nodaro-wave-prime"],
    })
    expect(videoRemakeOfferedIn(null)).toEqual({ engines: ["nodaro-prism", "nodaro-pulse"], choices: ["nodaro-prism-flash", "nodaro-pulse-flash"] })
    h.failed = true
    expect(videoRemakeOfferedIn({ video_remake_offer: LISTED_HERE } as never).engines).toEqual(["nodaro-prism", "nodaro-pulse"])
    expect(h.reads).toBe(0)
  })
})

describe("loadedEngineRuns (the package's declaration alone)", () => {
  it("answers whether the package runs an engine, whatever the row", () => {
    declare(WITH_WAVE)
    expect(loadedEngineRuns("happywan")).toBe(true)
    declare(TODAY)
    expect(loadedEngineRuns("happywan")).toBe(false)
    expect(loadedEngineRuns("kling-4")).toBe(true)
  })
})

describe("publicEngineIdForLoadedEngine", () => {
  it("answers no id for an engine the package does not declare and that has no earlier id (Nodaro Wave), and its own where declared", () => {
    declare({ engines: ["motion-pro", "motion-lite"] })
    expect(publicEngineIdForLoadedEngine("nodaro-prism")).toBe("motion-prism")
    expect(publicEngineIdForLoadedEngine("nodaro-wave")).toBeUndefined()
    declare(TODAY)
    expect(publicEngineIdForLoadedEngine("nodaro-wave")).toBeUndefined()
    declare(WITH_WAVE)
    expect(publicEngineIdForLoadedEngine("nodaro-wave")).toBe("nodaro-wave")
    expect(publicEngineIdForLoadedEngine("nodaro-pulse")).toBe("nodaro-pulse")
  })
})

/**
 * ONE rule for every request that names an engine to the engine package outside a run (the admin steps, prompt
 * parts, masking and motion checks): the package is asked about an engine only when it knows it, and then always
 * with an id. A package drops an engine it does not know and answers for its default engine (Nodaro Prism).
 */
describe("loadedPackageKnowsEngine: the one rule, and the id sent by it", () => {
  const PACKAGES: Array<[string, unknown]> = [
    ["no castSwap at all", undefined],
    ["no engines list", {}],
    ["the internal ids only", { engines: ["seedance-2-5", "kling-4"] }],
    ["the earlier public ids", { engines: ["motion-pro", "motion-lite"] }],
    ["today's", TODAY],
    ["with Nodaro Wave", WITH_WAVE],
    ["with Nodaro Wave by its internal id only", { ...TODAY, engines: [...TODAY.engines, "happywan"] }],
    ["with Nodaro Wave by its public id only", { ...TODAY, engines: [...TODAY.engines, "nodaro-wave"] }],
  ]

  it.each(PACKAGES)("%s: an id is sent only for an engine the package knows, and only one it declares or the earlier id", (_name, castSwap) => {
    declare(castSwap)
    const declared = ((castSwap as { engines?: string[] } | undefined)?.engines ?? []) as string[]
    const earlier: Partial<Record<string, string>> = { "nodaro-prism": "motion-prism", "nodaro-pulse": "motion-pulse" }
    for (const engine of NODARO_MOTION_ENGINES) {
      const id = publicEngineIdForLoadedEngine(engine)
      if (!loadedPackageKnowsEngine(engine)) expect(id, engine).toBeUndefined()
      if (id !== undefined) expect(declared.includes(id) || id === earlier[engine], `${engine} sent as ${id}`).toBe(true)
    }
  })

  it("Nodaro Prism and Nodaro Pulse are known to every package (each has an earlier id), asked exactly as before", () => {
    for (const [, castSwap] of PACKAGES) {
      declare(castSwap)
      expect(loadedPackageKnowsEngine("nodaro-prism")).toBe(true)
      expect(loadedPackageKnowsEngine("nodaro-pulse")).toBe(true)
    }
  })

  it("Nodaro Wave is known exactly where the package declares it, by either id, as the offer reader reads a declaration", () => {
    for (const [name, castSwap] of PACKAGES) {
      declare(castSwap)
      expect(loadedPackageKnowsEngine("nodaro-wave"), name).toBe(loadedEngineRuns("happywan"))
    }
    declare({ ...TODAY, engines: [...TODAY.engines, "happywan"] })
    expect(loadedPackageKnowsEngine("nodaro-wave")).toBe(true)
    // Asked by its internal id (the prompt parts), never by a public id the package does not declare (the steps).
    expect(publicEngineIdForLoadedEngine("nodaro-wave")).toBeUndefined()
    declare({ ...TODAY, engines: [...TODAY.engines, "nodaro-wave"] })
    expect(publicEngineIdForLoadedEngine("nodaro-wave")).toBe("nodaro-wave")
    declare(TODAY)
    expect(loadedPackageKnowsEngine("nodaro-wave")).toBe(false)
  })
})

describe("videoRemakeIdOfferedHere", () => {
  it("answers each engine and choice id as the two lists do, the settings read once", async () => {
    declare(WITH_WAVE)
    h.offer = { "nodaro-wave": { environments: ["staging"] } }
    expect(await videoRemakeIdOfferedHere("nodaro-wave")).toBe(true)
    expect(await videoRemakeIdOfferedHere("nodaro-prism")).toBe(true)
    expect(h.reads).toBe(2)
    // Prime is not listed: not offered, though its engine is.
    expect(await videoRemakeIdOfferedHere("nodaro-wave-prime")).toBe(false)
    h.offer = null
    expect(await videoRemakeIdOfferedHere("nodaro-wave")).toBe(false)
    expect(await videoRemakeIdOfferedHere("nodaro-pulse")).toBe(true)
  })
})
