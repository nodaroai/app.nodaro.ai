import { NODARO_MOTION_ENGINES } from "@nodaro/shared/models"
import { describe, expect, it, vi } from "vitest"
import {
  offeredVideoRemakeDefaults,
  parseVideoRemakeDefaults,
  videoRemakeDefaultsOf,
  videoRemakeDefaultsSchema,
} from "../video-remake-defaults.js"

/**
 * Video Remake's run defaults per engine: a base style for EVERY engine
 * (Nodaro Prism "motion", Nodaro Pulse and Nodaro Wave "precise"), the
 * admin's saved choices over it. A stored row from before an engine existed,
 * one that has it, and one with a key no engine has all read without
 * throwing; the save takes every engine.
 */
describe("videoRemakeDefaultsOf", () => {
  it("answers a base style for every engine, the saved choices over it", () => {
    expect(videoRemakeDefaultsOf(null)).toEqual({
      "nodaro-prism": { style: "motion" },
      "nodaro-pulse": { style: "precise" },
      "nodaro-wave": { style: "precise" },
    })
    expect(Object.keys(videoRemakeDefaultsOf(undefined))).toEqual([...NODARO_MOTION_ENGINES])
    expect(videoRemakeDefaultsOf({ "nodaro-prism": { style: "precise", resolution: "720p" } })["nodaro-prism"]).toEqual({ style: "precise", resolution: "720p" })
  })

  it("answers Nodaro Wave Precise whatever is stored for it (it runs Precise only), keeping its other saved choices", () => {
    expect(videoRemakeDefaultsOf({ "nodaro-wave": { style: "motion", resolution: "720p" } })["nodaro-wave"]).toEqual({ style: "precise", resolution: "720p" })
    expect(videoRemakeDefaultsOf({ "nodaro-pulse": { style: "motion" } })["nodaro-pulse"]).toEqual({ style: "motion" })
  })
})

describe("parseVideoRemakeDefaults", () => {
  it("reads a row with a Nodaro Wave entry, one without it, and one with an unknown key, without throwing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      expect(parseVideoRemakeDefaults({ "nodaro-wave": { resolution: "1080p" } })).toEqual({ "nodaro-wave": { resolution: "1080p" } })
      expect(parseVideoRemakeDefaults({ "nodaro-prism": { style: "precise" } })).toEqual({ "nodaro-prism": { style: "precise" } })
      expect(() => parseVideoRemakeDefaults({ "nodaro-future": { style: "precise" }, "nodaro-pulse": { resolution: "720p" } })).not.toThrow()
      expect(parseVideoRemakeDefaults({ "nodaro-future": { style: "precise" }, "nodaro-pulse": { resolution: "720p" } })).toEqual({ "nodaro-pulse": { resolution: "720p" } })
    } finally {
      warn.mockRestore()
    }
  })
})

describe("videoRemakeDefaultsSchema (the save)", () => {
  it("takes an entry for every engine, Nodaro Wave included, and refuses a key no engine has", () => {
    expect(videoRemakeDefaultsSchema.safeParse({ "nodaro-wave": { style: "precise", resolution: "1080p" } }).success).toBe(true)
    expect(videoRemakeDefaultsSchema.safeParse({ "nodaro-prism": { style: "motion" }, "nodaro-pulse": {} }).success).toBe(true)
    expect(videoRemakeDefaultsSchema.safeParse({ "nodaro-future": {} }).success).toBe(false)
    expect(videoRemakeDefaultsSchema.safeParse({ "nodaro-wave": { style: "flex" } }).success).toBe(false)
  })

  it("refuses Flex for Nodaro Wave, an engine that runs Precise only", () => {
    expect(videoRemakeDefaultsSchema.safeParse({ "nodaro-wave": { style: "motion" } }).success).toBe(false)
    expect(videoRemakeDefaultsSchema.safeParse({ "nodaro-pulse": { style: "motion" }, "nodaro-wave": { style: "precise" } }).success).toBe(true)
  })
})

describe("offeredVideoRemakeDefaults", () => {
  const resolutions = { "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["720p"], "nodaro-wave": ["480p", "720p", "1080p"] } as const
  const quality = { "nodaro-prism": ["1080p"] } as const

  it("reads every engine without throwing, whatever the stored row holds", () => {
    for (const stored of [null, {}, { "nodaro-wave": { resolution: "4k" as const } }, { "nodaro-prism": { quality: "full" as const } }]) {
      expect(() => offeredVideoRemakeDefaults(stored, resolutions as never, quality as never)).not.toThrow()
    }
    expect(offeredVideoRemakeDefaults({ "nodaro-wave": { resolution: "4k", quality: "full" } }, resolutions as never, quality as never)["nodaro-wave"]).toEqual({ style: "precise" })
  })

  it("answers only the engines it is given, each keeping only a size and quality offered", () => {
    expect(offeredVideoRemakeDefaults(
      { "nodaro-prism": { quality: "full", resolution: "1080p" }, "nodaro-pulse": { resolution: "4k" }, "nodaro-wave": { resolution: "1080p" } },
      resolutions as never,
      quality as never,
      ["nodaro-prism", "nodaro-pulse"],
    )).toEqual({ "nodaro-prism": { style: "motion", quality: "full", resolution: "1080p" }, "nodaro-pulse": { style: "precise" } })
  })

  it("never changes the stored row it reads", () => {
    const stored = { "nodaro-pulse": { resolution: "4k" as const } }
    offeredVideoRemakeDefaults(stored, resolutions as never, quality as never)
    expect(stored).toEqual({ "nodaro-pulse": { resolution: "4k" } })
  })
})

/**
 * Which engines run Flex is ONE fact (`ENGINE_RUNS_FLEX`): the Run defaults' styles, the Motion and Flex prompt
 * refusals and the forced-style refusals all read it, so an engine that starts running Flex is changed in one place.
 */
describe("ENGINE_RUNS_FLEX: the one fact every Precise-only refusal reads", () => {
  it("refuses Flex settings and a forced style exactly on the engines that run no Flex, in the engine's own name", async () => {
    const { ENGINE_RUNS_FLEX, videoRemakeDefaultStylesOf } = await import("../video-remake-defaults.js")
    const { FLEX_REFUSED_FOR } = await import("../nodaro-motion-motion.js")
    const { FORCED_STYLE_REFUSED_FOR } = await import("../nodaro-motion-style.js")
    for (const engine of NODARO_MOTION_ENGINES) {
      expect(FLEX_REFUSED_FOR[engine] === null, engine).toBe(ENGINE_RUNS_FLEX[engine])
      expect(FORCED_STYLE_REFUSED_FOR[engine] === null, engine).toBe(ENGINE_RUNS_FLEX[engine])
      expect(videoRemakeDefaultStylesOf(engine), engine).toEqual(ENGINE_RUNS_FLEX[engine] ? ["precise", "motion"] : ["precise"])
    }
    expect(FLEX_REFUSED_FOR["nodaro-wave"]).toBe("Nodaro Wave runs Precise only for now, so it takes no Flex settings.")
    expect(FORCED_STYLE_REFUSED_FOR["nodaro-wave"]).toBe("Nodaro Wave runs Precise only for now, so its style cannot be forced.")
  })
})
