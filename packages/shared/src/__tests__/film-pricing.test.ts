import { describe, it, expect } from "vitest"
import {
  DEFAULT_VIDEO_CLIP_COST,
  estimateFilmCredits,
  FILM_BASE_CREDITS,
  FILM_KEYFRAME_CREDIT_ID,
  filmClipCost,
  filmLipSyncLineCost,
  lipSyncLineCost,
  KEYFRAME_CREDITS_PER_SHOT,
  VIDEO_CLIP_CREDITS,
  VIDEO_CRITIC_CREDITS_PER_SHOT,
} from "../film-pricing.js"
import { MODEL_CATALOG } from "../model-catalog.js"

/** A credit id's listed price, straight from its model's catalog rows. */
const listed = (model: string, creditId: string) =>
  MODEL_CATALOG[model]?.pricing.find((row) => row.identifier === creditId)?.credits
/** One shot on a model: its clip, a keyframe and a critic pass. */
const perShot = (model: string) => VIDEO_CLIP_CREDITS[model]!.credits + KEYFRAME_CREDITS_PER_SHOT + VIDEO_CRITIC_CREDITS_PER_SHOT

describe("the clip and keyframe prices", () => {
  it.each(Object.entries(VIDEO_CLIP_CREDITS))("%s: read from the model's own price row", (model, clip) => {
    expect(listed(model, clip.creditId), `${clip.creditId} has no price row`).toBeGreaterThan(0)
    expect(clip.credits).toBe(listed(model, clip.creditId))
    expect(clip.clipSeconds).toBeGreaterThan(0)
  })

  it.each(Object.entries(VIDEO_CLIP_CREDITS))("%s: the row is the model's own, at the clip's length where the row names one", (model, clip) => {
    expect(clip.creditId === model || clip.creditId.startsWith(`${model}:`), clip.creditId).toBe(true)
    const named = /:(\d+)s\b/.exec(clip.creditId)?.[1]
    if (named !== undefined) expect(Number(named)).toBe(clip.clipSeconds)
  })

  it("the keyframe is the general image model's own price", () => {
    expect(KEYFRAME_CREDITS_PER_SHOT).toBeGreaterThan(0)
    expect(KEYFRAME_CREDITS_PER_SHOT).toBe(listed(FILM_KEYFRAME_CREDIT_ID, FILM_KEYFRAME_CREDIT_ID))
  })
})

describe("the price of a lip-synced line by its length", () => {
  it.each([
    ["inside a tier", 5, 15],
    ["on a tier's edge", 15, 15],
    ["past it", 15.5, 30],
    ["on the next edge", 30, 30],
    ["past that one", 31, 60],
  ])("a model priced in length tiers, %s: %s s has the price of its tier", (_where, sec, tier) => {
    const creditId = `latentsync:${tier}s`
    expect(listed("latentsync", creditId)).toBeGreaterThan(0)
    expect(lipSyncLineCost("latentsync", sec)).toEqual({ seconds: tier, creditId, credits: listed("latentsync", creditId) })
  })

  it.each([[5, 5], [5.5, 6], [15, 15]])("a model priced by the second: %s s has the price of %i seconds", (sec, seconds) => {
    const second = listed("volcengine-lipsync", "volcengine-lipsync:1s")!
    expect(second).toBeGreaterThan(0)
    expect(lipSyncLineCost("volcengine-lipsync", sec)).toEqual({ seconds, creditId: `volcengine-lipsync:${seconds}s`, credits: seconds * second })
  })

  it.each(Object.entries(VIDEO_CLIP_CREDITS))("a film on %s: the price is for a line at least as long as the shot", (model, clip) => {
    const line = filmLipSyncLineCost(model)
    expect(line.seconds).toBeGreaterThanOrEqual(clip.clipSeconds)
    expect(line.credits).toBeGreaterThan(0)
  })
})

describe("estimateFilmCredits", () => {
  it("includes the fixed base for the shortest film", () => {
    const est = estimateFilmCredits(5, "kling-turbo")
    // 5s / 5s clip = 1 shot.
    expect(est.baseCredits).toBe(FILM_BASE_CREDITS)
    expect(est.shotCount).toBe(1)
    expect(est.totalCredits).toBe(FILM_BASE_CREDITS + perShot("kling-turbo"))
    expect(est.modelKnown).toBe(true)
  })

  it("scales shot count with duration / clipSeconds", () => {
    // 60s / 5s = 12 shots.
    const est = estimateFilmCredits(60, "kling-turbo")
    expect(est.shotCount).toBe(12)
    expect(est.totalCredits).toBe(FILM_BASE_CREDITS + 12 * perShot("kling-turbo"))
  })

  it("is model-driven — premium models cost far more per second", () => {
    const budget = estimateFilmCredits(60, "veo3_lite")
    const premium = estimateFilmCredits(60, "seedance-2-5")
    expect(premium.totalCredits).toBeGreaterThan(budget.totalCredits * 3)
  })

  it("a retired model (veo3.1, veo3) is estimated as the model it runs as", () => {
    const lite = estimateFilmCredits(60, "veo3_lite")
    expect(lite.modelKnown).toBe(true)
    expect(estimateFilmCredits(60, "veo3.1")).toEqual(lite)
    expect(estimateFilmCredits(60, "veo3")).toEqual(lite)
  })

  it("seedance-2 (8s clips): 30 s is 4 shots, 30 min 225", () => {
    const short = estimateFilmCredits(30, "seedance-2")
    expect(short.shotCount).toBe(4)
    expect(short.totalCredits).toBe(FILM_BASE_CREDITS + 4 * perShot("seedance-2"))
    const long = estimateFilmCredits(1800, "seedance-2")
    expect(long.shotCount).toBe(225)
    expect(long.totalCredits).toBe(FILM_BASE_CREDITS + 225 * perShot("seedance-2"))
  })

  it("falls back to the default rate when no model is pinned (Auto)", () => {
    const auto = estimateFilmCredits(60)
    expect(auto.modelKnown).toBe(false)
    expect(auto.totalCredits).toBe(estimateFilmCredits(60, "kling-turbo").totalCredits)
    for (const unknown of ["no-such-model", "toString"]) {
      expect(filmClipCost(unknown)).toEqual({ clip: DEFAULT_VIDEO_CLIP_COST, known: false })
    }
  })

  it("prices an id at what the caller knows it is charged, and at its listed price where the caller does not", () => {
    const clip = VIDEO_CLIP_CREDITS["kling-turbo"]!
    const est = estimateFilmCredits(10, "kling-turbo", (id) => (id === clip.creditId ? 1000 : undefined))
    expect(est.variableCredits).toBe(2 * (1000 + KEYFRAME_CREDITS_PER_SHOT + VIDEO_CRITIC_CREDITS_PER_SHOT))
  })

  it("adds a lip-synced line to every shot when lip sync is on, at its charged price where it is known", () => {
    const off = estimateFilmCredits(60, "kling-turbo")
    const line = filmLipSyncLineCost("kling-turbo")
    expect(line).toMatchObject({ seconds: 15, creditId: "latentsync:15s", lines: "all" })
    expect(line.credits).toBe(listed("latentsync", "latentsync:15s"))
    expect(estimateFilmCredits(60, "kling-turbo", undefined, { lipSync: false })).toEqual(off)
    const on = estimateFilmCredits(60, "kling-turbo", undefined, { lipSync: true })
    expect(on.totalCredits).toBe(off.totalCredits + 12 * line.credits)
    expect(on.creditsPerSecond).toBeGreaterThan(off.creditsPerSecond)
    const charged = estimateFilmCredits(60, "kling-turbo", (id) => (id === line.creditId ? 7 : undefined), { lipSync: true })
    expect(charged.totalCredits).toBe(off.totalCredits + 12 * 7)
    expect(estimateFilmCredits(60, undefined, undefined, { lipSync: true }).totalCredits).toBe(on.totalCredits)
  })

  it.each([
    ["veo3_lite", "none"],
    ["kling-3.0", "none"],
    ["kling", "none"],
    ["seedance-2", "unvoiced"],
    ["seedance-2-5-flash", "unvoiced"],
  ])("%s moves the lips itself (%s of its lines need a lip sync), so lip sync adds nothing", (model, lines) => {
    expect(filmLipSyncLineCost(model).lines).toBe(lines)
    expect(estimateFilmCredits(60, model, undefined, { lipSync: true })).toEqual(estimateFilmCredits(60, model))
  })

  it("reports a credits-per-second figure", () => {
    const est = estimateFilmCredits(60, "kling-turbo")
    expect(est.creditsPerSecond).toBeCloseTo(est.totalCredits / 60, 1)
  })
})
