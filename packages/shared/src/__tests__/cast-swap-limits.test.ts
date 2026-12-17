/**
 * Cast Swap's input limits and a trend's prompt limits: the server enforces
 * them and the admin screen holds Save on them, both from here. Pinned, so a
 * change is a decision (the engine's own schema has to move with it).
 */
import { describe, expect, expectTypeOf, it } from "vitest"
import type { CastSwapEngine, NodaroMotionEngine, VideoRemakeChoice, VideoRemakeChoiceId, VideoRemakeChoiceKind, VideoRemakeFlashEngine } from "../cast-swap-limits.js"
import {
  CAST_SWAP_FACE_MASKING_BOUNDS,
  CAST_SWAP_FACE_MASKING_DEFAULTS,
  CAST_SWAP_FACE_MASK_TARGETS,
  CAST_SWAP_STYLES,
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  CAST_SWAP_ENGINES,
  CAST_SWAP_POST_PROMPT_MAX,
  CAST_SWAP_RESOLUTIONS_BY_ENGINE,
  TREND_PROMPT_LIMITS,
  castSwapEngineHasDraft,
  CAST_SWAP_KLING_LENGTHS,
  CAST_SWAP_KLING_LENGTH_WHEN_OMITTED,
  CAST_SWAP_KLING_MAX_IMAGES,
  CAST_SWAP_ENGINE_IDS_ACCEPTED,
  CAST_SWAP_ENGINE_OF_NODARO_MOTION,
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_ENGINE_NAMES,
  NODARO_MOTION_ENGINE_OF_CAST_SWAP,
  NODARO_MOTION_LEGACY_ENGINES,
  NODARO_MOTION_LEGACY_ENGINE_OF,
  NODARO_MOTION_EARLIER_ENGINES_OF,
  nodaroMotionEngineFrom,
  castSwapEngineFrom,
  nodaroMotionEngineName,
  nodaroMotionEngineOf,
} from "../cast-swap-limits.js"

describe("Cast Swap limits", () => {
  it("pins the post prompt cap and a trend's prompt limits", () => {
    expect(CAST_SWAP_POST_PROMPT_MAX).toBe(4000)
    expect(TREND_PROMPT_LIMITS).toEqual({ trendPromptMax: 3000, prePromptMax: 3000, detailsMax: 1000, engineTextReserve: 17_000 })
  })

  it("leaves a new trend prompt 2998 characters: the post prompt less the details and the blank line", () => {
    expect(CAST_SWAP_POST_PROMPT_MAX - 2 - TREND_PROMPT_LIMITS.detailsMax).toBe(2998)
  })

  it("pins the face masking bounds, and every default sits inside them", () => {
    expect(CAST_SWAP_FACE_MASKING_BOUNDS).toEqual({
      faceHeightPct: [0, 100],
      zonePct: [0, 49],
      blurStrengthPct: [0.1, 5],
      threshold: [0.05, 0.95],
    })
    const inside = (v: number, [lo, hi]: readonly [number, number]) => v >= lo && v <= hi
    const b = CAST_SWAP_FACE_MASKING_BOUNDS
    const d = CAST_SWAP_FACE_MASKING_DEFAULTS
    expect(inside(d.minFaceHeightPct, b.faceHeightPct)).toBe(true)
    expect(inside(d.maxFaceHeightPct, b.faceHeightPct)).toBe(true)
    expect(inside(d.zonePct, b.zonePct)).toBe(true)
    for (const side of ["leftPct", "rightPct", "topPct", "bottomPct"] as const) expect(inside(d.zone[side], b.zonePct), side).toBe(true)
    expect(inside(d.blurStrengthPct, b.blurStrengthPct)).toBe(true)
    expect(inside(d.threshold, b.threshold)).toBe(true)
  })

  it("covers a masked face with a blur by default", () => {
    expect(CAST_SWAP_FACE_MASKING_DEFAULTS.fill).toBe("blur")
  })

  it("masks the face, the whole head or the whole person, the head by default", () => {
    expect(CAST_SWAP_FACE_MASK_TARGETS).toEqual(["face", "head", "body"])
    expect(CAST_SWAP_FACE_MASKING_DEFAULTS.target).toBe("head")
    expect(CAST_SWAP_FACE_MASK_TARGETS).toContain(CAST_SWAP_FACE_MASKING_DEFAULTS.target)
  })

  it("offers a direct run two styles, Precise and Motion", () => {
    expect(CAST_SWAP_STYLES).toEqual(["precise", "motion"])
  })

  it("leaves 10 % margins at the left and right when the zone is left out", () => {
    expect(CAST_SWAP_FACE_MASKING_DEFAULTS.zone).toEqual({ leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 })
  })

  it("runs on Seedance 2.5, Kling 4 or HappyWan, Seedance when no engine is named", () => {
    expect(CAST_SWAP_ENGINES).toEqual(["seedance-2-5", "kling-4", "happywan"])
    expect(CAST_SWAP_ENGINE_WHEN_OMITTED).toBe("seedance-2-5")
  })

  it("offers Kling 4 720p and 1080p with no draft, Seedance 2.5 its 480p draft first, and HappyWan 480p, 720p and 1080p with no draft", () => {
    expect(CAST_SWAP_RESOLUTIONS_BY_ENGINE).toEqual({
      "seedance-2-5": ["480p", "720p", "1080p"],
      "kling-4": ["720p", "1080p"],
      happywan: ["480p", "720p", "1080p"],
    })
    expect(castSwapEngineHasDraft("seedance-2-5")).toBe(true)
    expect(castSwapEngineHasDraft("kling-4")).toBe(false)
    expect(castSwapEngineHasDraft("happywan")).toBe(false)
    // An id that is no engine (a caller that does not narrow first): false, as before the table.
    for (const other of ["nodaro-prism", "motion-lite", "anything", "__proto__", "toString", ""]) {
      expect(castSwapEngineHasDraft(other as never), other).toBe(false)
    }
  })

  it("states every per-engine value for every engine (no engine falls back to another's)", () => {
    for (const engine of CAST_SWAP_ENGINES) {
      expect(CAST_SWAP_RESOLUTIONS_BY_ENGINE[engine].length, engine).toBeGreaterThan(0)
      expect(typeof castSwapEngineHasDraft(engine), engine).toBe("boolean")
      expect(NODARO_MOTION_ENGINES as readonly string[], engine).toContain(NODARO_MOTION_ENGINE_OF_CAST_SWAP[engine])
    }
    for (const pub of NODARO_MOTION_ENGINES) {
      expect(typeof NODARO_MOTION_ENGINE_NAMES[pub], pub).toBe("string")
      expect(CAST_SWAP_ENGINES as readonly string[], pub).toContain(CAST_SWAP_ENGINE_OF_NODARO_MOTION[pub])
      expect(Array.isArray(NODARO_MOTION_EARLIER_ENGINES_OF[pub]), pub).toBe(true)
    }
    // The tables are typed over the engine lists, so an engine missing from one does not compile.
    expectTypeOf<keyof typeof CAST_SWAP_RESOLUTIONS_BY_ENGINE>().toEqualTypeOf<CastSwapEngine>()
    expectTypeOf<keyof typeof NODARO_MOTION_ENGINE_OF_CAST_SWAP>().toEqualTypeOf<CastSwapEngine>()
    expectTypeOf<keyof typeof NODARO_MOTION_EARLIER_ENGINES_OF>().toEqualTypeOf<NodaroMotionEngine>()
  })

  it("fits a Kling 4 run's length by cutting the end, unless a trend or run says otherwise", () => {
    expect(CAST_SWAP_KLING_LENGTHS).toEqual(["cut-end", "cut-start"])
    expect(CAST_SWAP_KLING_LENGTH_WHEN_OMITTED).toBe("cut-end")
  })

  it("caps a Kling 4 run at 10 images", () => {
    expect(CAST_SWAP_KLING_MAX_IMAGES).toBe(10)
  })

  it("names the three engines Nodaro Prism, Nodaro Pulse and Nodaro Wave, with public ids that map one-to-one onto the internal ones", () => {
    expect(NODARO_MOTION_ENGINES).toEqual(["nodaro-prism", "nodaro-pulse", "nodaro-wave"])
    // The earlier ids are keys too, answering the engine they became (code written against them reads no undefined).
    expect(NODARO_MOTION_ENGINE_NAMES).toEqual({
      "nodaro-prism": "Nodaro Prism",
      "nodaro-pulse": "Nodaro Pulse",
      "nodaro-wave": "Nodaro Wave",
      "motion-prism": "Nodaro Prism",
      "motion-pulse": "Nodaro Pulse",
      "motion-pro": "Nodaro Prism",
      "motion-lite": "Nodaro Pulse",
    })
    expect(CAST_SWAP_ENGINE_OF_NODARO_MOTION).toEqual({
      "nodaro-prism": "seedance-2-5",
      "nodaro-pulse": "kling-4",
      "nodaro-wave": "happywan",
      "motion-prism": "seedance-2-5",
      "motion-pulse": "kling-4",
      "motion-pro": "seedance-2-5",
      "motion-lite": "kling-4",
    })
    for (const [legacy, pub] of Object.entries(NODARO_MOTION_LEGACY_ENGINES)) {
      expect(NODARO_MOTION_ENGINE_NAMES[legacy as keyof typeof NODARO_MOTION_ENGINE_NAMES]).toBe(NODARO_MOTION_ENGINE_NAMES[pub])
      expect(CAST_SWAP_ENGINE_OF_NODARO_MOTION[legacy as keyof typeof CAST_SWAP_ENGINE_OF_NODARO_MOTION]).toBe(CAST_SWAP_ENGINE_OF_NODARO_MOTION[pub])
    }
    // Total and inverse both ways: every internal engine has exactly one public id.
    for (const engine of CAST_SWAP_ENGINES) {
      const pub = nodaroMotionEngineOf(engine)
      expect(CAST_SWAP_ENGINE_OF_NODARO_MOTION[pub]).toBe(engine)
      expect(NODARO_MOTION_ENGINE_OF_CAST_SWAP[engine]).toBe(pub)
    }
    for (const pub of NODARO_MOTION_ENGINES) expect(nodaroMotionEngineOf(CAST_SWAP_ENGINE_OF_NODARO_MOTION[pub])).toBe(pub)
    expect(new Set(Object.values(NODARO_MOTION_ENGINE_OF_CAST_SWAP)).size).toBe(CAST_SWAP_ENGINES.length)
    expect(nodaroMotionEngineName("seedance-2-5")).toBe("Nodaro Prism")
    expect(nodaroMotionEngineName("kling-4")).toBe("Nodaro Pulse")
    expect(nodaroMotionEngineName("happywan")).toBe("Nodaro Wave")
  })

  it("maps every earlier public id onto the current one, and lists each current id's earlier ids newest first", () => {
    expect(NODARO_MOTION_LEGACY_ENGINES).toEqual({
      "motion-prism": "nodaro-prism",
      "motion-pulse": "nodaro-pulse",
      "motion-pro": "nodaro-prism",
      "motion-lite": "nodaro-pulse",
    })
    // Nodaro Wave never had another id: it has no previous id and no earlier ids.
    expect(NODARO_MOTION_LEGACY_ENGINE_OF).toEqual({ "nodaro-prism": "motion-prism", "nodaro-pulse": "motion-pulse" })
    expect(NODARO_MOTION_EARLIER_ENGINES_OF).toEqual({
      "nodaro-prism": ["motion-prism", "motion-pro"],
      "nodaro-pulse": ["motion-pulse", "motion-lite"],
      "nodaro-wave": [],
    })
    // The inverse is total: every earlier id is listed under the id it became, and nowhere else.
    const listed = Object.entries(NODARO_MOTION_EARLIER_ENGINES_OF).flatMap(([pub, earlier]) => earlier.map((id) => [id, pub]))
    expect(Object.fromEntries(listed)).toEqual(NODARO_MOTION_LEGACY_ENGINES)
    // The previous id is the newest earlier id, and an engine with no earlier id has none.
    const previousOf: Partial<Record<NodaroMotionEngine, string>> = NODARO_MOTION_LEGACY_ENGINE_OF
    for (const pub of NODARO_MOTION_ENGINES) expect(previousOf[pub], pub).toBe(NODARO_MOTION_EARLIER_ENGINES_OF[pub][0])
    // Partial over the engines: a reader indexing it with any engine must handle an engine that has no previous id.
    // @ts-expect-error — Nodaro Wave has no previous id
    expect(NODARO_MOTION_LEGACY_ENGINE_OF["nodaro-wave"]).toBeUndefined()
  })

  it("reads an engine named in any vocabulary, and nothing else", () => {
    expect(castSwapEngineFrom("nodaro-prism")).toBe("seedance-2-5")
    expect(castSwapEngineFrom("nodaro-pulse")).toBe("kling-4")
    expect(castSwapEngineFrom("motion-prism")).toBe("seedance-2-5")
    expect(castSwapEngineFrom("motion-pulse")).toBe("kling-4")
    expect(castSwapEngineFrom("motion-pro")).toBe("seedance-2-5")
    expect(castSwapEngineFrom("motion-lite")).toBe("kling-4")
    expect(castSwapEngineFrom("seedance-2-5")).toBe("seedance-2-5")
    expect(castSwapEngineFrom("kling-4")).toBe("kling-4")
    expect(castSwapEngineFrom("nodaro-wave")).toBe("happywan")
    expect(castSwapEngineFrom("happywan")).toBe("happywan")
    for (const other of ["kling-3", "Motion-Pro", "Motion-Prism", "Nodaro-Prism", "Nodaro-Wave", "prism", "wave", "happywan-prime", "", "toString", "__proto__", undefined, null, 4, {}]) {
      expect(castSwapEngineFrom(other), String(other)).toBeUndefined()
      expect(nodaroMotionEngineFrom(other), String(other)).toBeUndefined()
    }
    expect(CAST_SWAP_ENGINE_IDS_ACCEPTED).toEqual([
      "nodaro-prism",
      "nodaro-pulse",
      "nodaro-wave",
      "motion-prism",
      "motion-pulse",
      "motion-pro",
      "motion-lite",
      "seedance-2-5",
      "kling-4",
      "happywan",
    ])
    for (const id of CAST_SWAP_ENGINE_IDS_ACCEPTED) expect(castSwapEngineFrom(id)).toBeDefined()
    // Every earlier id answers the current one.
    expect(nodaroMotionEngineFrom("motion-pro")).toBe("nodaro-prism")
    expect(nodaroMotionEngineFrom("motion-prism")).toBe("nodaro-prism")
    expect(nodaroMotionEngineFrom("kling-4")).toBe("nodaro-pulse")
    expect(nodaroMotionEngineFrom("motion-pulse")).toBe("nodaro-pulse")
    expect(nodaroMotionEngineFrom("nodaro-pulse")).toBe("nodaro-pulse")
    expect(nodaroMotionEngineFrom("happywan")).toBe("nodaro-wave")
    expect(nodaroMotionEngineFrom("nodaro-wave")).toBe("nodaro-wave")
  })
})

describe("Video Remake's Flash choices", () => {
  it("two ids, their names and engines; never read as an engine by castSwapEngineFrom", async () => {
    const m = await import("../cast-swap-limits.js")
    expect(m.VIDEO_REMAKE_FLASH_ENGINES).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash"])
    expect(m.VIDEO_REMAKE_FLASH_ENGINE_NAMES).toEqual({ "nodaro-prism-flash": "Nodaro Prism Flash", "nodaro-pulse-flash": "Nodaro Pulse Flash" })
    expect(m.NODARO_MOTION_ENGINE_OF_FLASH).toEqual({ "nodaro-prism-flash": "nodaro-prism", "nodaro-pulse-flash": "nodaro-pulse" })
    // Only the engines that have a Flash choice: Nodaro Wave has none.
    for (const engine of Object.values(m.NODARO_MOTION_ENGINE_OF_FLASH)) expect(m.nodaroMotionEngineOfFlash(m.videoRemakeFlashEngineOf(engine))).toBe(engine)
    for (const id of m.VIDEO_REMAKE_FLASH_ENGINES) {
      expect(m.videoRemakeFlashEngineFrom(id)).toBe(id)
      // A reader that knows only the two engines must never run Flash as the engine.
      expect(m.castSwapEngineFrom(id)).toBeUndefined()
      expect(m.nodaroMotionEngineFrom(id)).toBeUndefined()
      expect(m.CAST_SWAP_ENGINE_IDS_ACCEPTED as readonly string[]).not.toContain(id)
      expect(m.NODARO_MOTION_ENGINES as readonly string[]).not.toContain(id)
    }
    for (const other of ["nodaro-prism", "seedance-2-5-flash", "kling-4-flash", undefined, 3]) expect(m.videoRemakeFlashEngineFrom(other)).toBeUndefined()
  })

  it("what each renders: Nodaro Prism Flash 480p or 720p, Nodaro Pulse Flash 720p; 10 images and 20 seconds at the most", async () => {
    const m = await import("../cast-swap-limits.js")
    expect(m.VIDEO_REMAKE_FLASH_RESOLUTIONS).toEqual({ "nodaro-prism-flash": ["480p", "720p"], "nodaro-pulse-flash": ["720p"] })
    expect(m.VIDEO_REMAKE_FLASH_PRISM_MAX_IMAGES).toBe(10)
    expect(m.VIDEO_REMAKE_FLASH_PULSE_MAX_SEC).toBe(20)
  })
})


describe("castSwapEngineOfRun: the engine whose settings a run takes", () => {
  it("a choice is its engine's run; every other id as castSwapEngineFrom reads it", async () => {
    const m = await import("../cast-swap-limits.js")
    expect(m.castSwapEngineOfRun("nodaro-prism-flash")).toBe("seedance-2-5")
    expect(m.castSwapEngineOfRun("nodaro-pulse-flash")).toBe("kling-4")
    expect(m.castSwapEngineOfRun("nodaro-wave-prime")).toBe("happywan")
    for (const choice of m.VIDEO_REMAKE_CHOICES) expect(m.castSwapEngineOfRun(choice.id), choice.id).toBe(m.CAST_SWAP_ENGINE_OF_NODARO_MOTION[choice.engine])
    for (const id of [...m.CAST_SWAP_ENGINE_IDS_ACCEPTED, "veo-3", "happywan-prime", undefined]) expect(m.castSwapEngineOfRun(id)).toBe(m.castSwapEngineFrom(id))
  })
})

describe("Video Remake's choices: one table of per-run choices beside an engine (Flash and Prime)", () => {
  it("two kinds, and exactly three rows", async () => {
    const m = await import("../cast-swap-limits.js")
    expect(m.VIDEO_REMAKE_CHOICE_KINDS).toEqual(["flash", "prime"])
    expect(m.VIDEO_REMAKE_CHOICES).toEqual([
      { id: "nodaro-prism-flash", engine: "nodaro-prism", kind: "flash", name: "Nodaro Prism Flash", resolutions: ["480p", "720p"], maxImages: 10 },
      { id: "nodaro-pulse-flash", engine: "nodaro-pulse", kind: "flash", name: "Nodaro Pulse Flash", resolutions: ["720p"], maxSec: 20 },
      { id: "nodaro-wave-prime", engine: "nodaro-wave", kind: "prime", name: "Nodaro Wave Prime", resolutions: ["480p", "720p", "1080p"] },
    ])
    expect(m.VIDEO_REMAKE_CHOICE_IDS).toEqual(["nodaro-prism-flash", "nodaro-pulse-flash", "nodaro-wave-prime"])
    expectTypeOf<VideoRemakeChoiceKind>().toEqualTypeOf<"flash" | "prime">()
    expectTypeOf<VideoRemakeChoiceId>().toEqualTypeOf<"nodaro-prism-flash" | "nodaro-pulse-flash" | "nodaro-wave-prime">()
    expectTypeOf<VideoRemakeChoice["engine"]>().toEqualTypeOf<NodaroMotionEngine>()
  })

  it("every row names a real engine and kind, a unique id that is no engine id, and sizes its engine renders", async () => {
    const m = await import("../cast-swap-limits.js")
    expect(new Set(m.VIDEO_REMAKE_CHOICE_IDS).size).toBe(m.VIDEO_REMAKE_CHOICES.length)
    for (const choice of m.VIDEO_REMAKE_CHOICES) {
      expect(m.NODARO_MOTION_ENGINES as readonly string[], choice.id).toContain(choice.engine)
      expect(m.VIDEO_REMAKE_CHOICE_KINDS as readonly string[], choice.id).toContain(choice.kind)
      // A choice is never an engine: no reader of engines takes it, and no per-engine map is keyed by it.
      expect(m.CAST_SWAP_ENGINE_IDS_ACCEPTED as readonly string[], choice.id).not.toContain(choice.id)
      expect(m.castSwapEngineFrom(choice.id), choice.id).toBeUndefined()
      expect(m.nodaroMotionEngineFrom(choice.id), choice.id).toBeUndefined()
      expect(choice.resolutions.length, choice.id).toBeGreaterThan(0)
    }
  })

  it("reads a choice id as written, and nothing else", async () => {
    const m = await import("../cast-swap-limits.js")
    for (const id of m.VIDEO_REMAKE_CHOICE_IDS) expect(m.videoRemakeChoiceFrom(id)).toBe(id)
    for (const other of [
      ...m.CAST_SWAP_ENGINE_IDS_ACCEPTED,
      "happywan-prime",
      "Nodaro-Wave-Prime",
      "nodaro-wave-flash",
      "nodaro-prism-prime",
      "",
      "toString",
      "__proto__",
      "constructor",
      undefined,
      null,
      3,
      {},
      ["nodaro-wave-prime"],
    ]) {
      expect(m.videoRemakeChoiceFrom(other), String(other)).toBeUndefined()
    }
  })

  it("answers a choice's row, an engine's choices and a choice's engine", async () => {
    const m = await import("../cast-swap-limits.js")
    for (const choice of m.VIDEO_REMAKE_CHOICES) {
      expect(m.videoRemakeChoiceOf(choice.id)).toEqual(choice)
      expect(m.nodaroMotionEngineOfChoice(choice.id)).toBe(choice.engine)
    }
    expect(m.videoRemakeChoicesOf("nodaro-prism").map((c) => c.id)).toEqual(["nodaro-prism-flash"])
    expect(m.videoRemakeChoicesOf("nodaro-pulse").map((c) => c.id)).toEqual(["nodaro-pulse-flash"])
    expect(m.videoRemakeChoicesOf("nodaro-wave").map((c) => c.id)).toEqual(["nodaro-wave-prime"])
    // The engines' choices are the whole table, each row under its own engine once.
    expect(m.NODARO_MOTION_ENGINES.flatMap((engine) => m.videoRemakeChoicesOf(engine))).toEqual(m.VIDEO_REMAKE_CHOICES)
    expect(m.nodaroMotionEngineOfChoice("nodaro-wave-prime")).toBe("nodaro-wave")
  })

  it("every existing Flash export equals what the table gives", async () => {
    const m = await import("../cast-swap-limits.js")
    const flash = m.VIDEO_REMAKE_CHOICES.filter((c) => c.kind === "flash")
    expect(m.VIDEO_REMAKE_FLASH_ENGINES).toEqual(flash.map((c) => c.id))
    expect(m.VIDEO_REMAKE_FLASH_ENGINE_NAMES).toEqual(Object.fromEntries(flash.map((c) => [c.id, c.name])))
    expect(m.NODARO_MOTION_ENGINE_OF_FLASH).toEqual(Object.fromEntries(flash.map((c) => [c.id, c.engine])))
    expect(m.VIDEO_REMAKE_FLASH_RESOLUTIONS).toEqual(Object.fromEntries(flash.map((c) => [c.id, c.resolutions])))
    for (const choice of flash) {
      expect(m.videoRemakeFlashEngineFrom(choice.id)).toBe(choice.id)
      expect(m.nodaroMotionEngineOfFlash(m.videoRemakeFlashEngineFrom(choice.id)!)).toBe(choice.engine)
    }
    // Each engine's Flash choice is the flash row of that engine, and only Prism and Pulse have one.
    const flashEngines = flash.map((c) => c.engine)
    expect(flashEngines).toEqual(["nodaro-prism", "nodaro-pulse"])
    for (const engine of Object.values(m.NODARO_MOTION_ENGINE_OF_FLASH)) {
      expect(m.videoRemakeFlashEngineOf(engine)).toBe(m.videoRemakeChoicesOf(engine).find((c) => c.kind === "flash")?.id)
    }
    // A Prime choice is no Flash choice.
    for (const choice of m.VIDEO_REMAKE_CHOICES.filter((c) => c.kind !== "flash")) expect(m.videoRemakeFlashEngineFrom(choice.id), choice.id).toBeUndefined()
    // The two scalar caps are the Flash rows' own limits.
    const prismFlash = m.videoRemakeChoiceOf("nodaro-prism-flash")
    const pulseFlash = m.videoRemakeChoiceOf("nodaro-pulse-flash")
    expect("maxImages" in prismFlash ? prismFlash.maxImages : undefined).toBe(m.VIDEO_REMAKE_FLASH_PRISM_MAX_IMAGES)
    expect("maxSec" in pulseFlash ? pulseFlash.maxSec : undefined).toBe(m.VIDEO_REMAKE_FLASH_PULSE_MAX_SEC)
    // The same at the type level: the Flash ids are the table's flash rows.
    expectTypeOf<VideoRemakeFlashEngine>().toEqualTypeOf<Extract<VideoRemakeChoice, { kind: "flash" }>["id"]>()
  })

  it("a run stored with only the old Flash mark (an engine and `flash`) still reads as its engine's Flash choice", async () => {
    const m = await import("../cast-swap-limits.js")
    // A trend or run that predates the table stores its engine and a Flash flag; it is read through videoRemakeFlashEngineOf.
    for (const engine of Object.values(m.NODARO_MOTION_ENGINE_OF_FLASH)) {
      const choice = m.videoRemakeChoiceOf(m.videoRemakeFlashEngineOf(engine))
      expect(choice.kind).toBe("flash")
      expect(choice.engine).toBe(engine)
    }
    // A stored run that names its Flash choice in `engine` (as the job keeps it) reads as that choice.
    expect(m.videoRemakeChoiceFrom("nodaro-pulse-flash")).toBe("nodaro-pulse-flash")
    expect(m.castSwapEngineOfRun("nodaro-pulse-flash")).toBe("kling-4")
    // Nodaro Wave has no Flash choice: asking for one does not compile, and the table holds none.
    // @ts-expect-error — Nodaro Wave has no Flash choice
    m.videoRemakeFlashEngineOf("nodaro-wave")
    expect(m.videoRemakeChoicesOf("nodaro-wave").some((c) => c.kind === "flash")).toBe(false)
  })
})
