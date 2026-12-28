// @test-watches packages/shared/src/__tests__/fixtures/kling3-multi-shot-parity.json
/**
 * The clip a Kling 3.0 run renders (`kling3Clip`), and the readers of it in
 * this package: the run's price row and the length read off a node.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { videoGenerationCreditId } from "../credit-identifiers.js"
import { KLING_3_DEFAULT_CLIP_SEC, KLING_3_MAX_CLIP_SEC, KLING_3_MIN_CLIP_SEC, KLING_3_PROVIDER, kling3Clip, kling3SettingsAsRun } from "../kling3-clip.js"
import { getModel } from "../model-catalog.js"
import { VIDEO_GEN_PROVIDERS } from "../model-constants.js"
import { extractVideoDurationFromNode } from "../video-duration.js"

type Settings = Record<string, unknown>
const F = JSON.parse(readFileSync(new URL("./fixtures/kling3-multi-shot-parity.json", import.meta.url), "utf8")) as {
  cases: Array<{ name: string; settings: Settings; seconds: number; sound: boolean; creditId: string }>
  refused: Array<{ name: string; settings: Settings; problem: string }>
}
const shots = (...lengths: unknown[]) => lengths.map((duration) => ({ prompt: "a shot", duration }))
/** A node's price row, with its settings read as the estimates read them. */
const creditIdOf = (provider: string, s: Settings) => videoGenerationCreditId({
  provider,
  duration: s.duration as number | string | undefined,
  sound: (s.sound ?? s.kling3Sound) as boolean | undefined,
  mode: (s.mode ?? s.kling3Mode) as string | undefined,
  resolution: s.resolution as string | undefined,
  multiShot: s.multiShot,
  shots: s.shots,
})

describe("kling3Clip", () => {
  it("its limits are the catalog's", () => {
    const { durations, defaultDuration } = getModel(KLING_3_PROVIDER)!
    expect([KLING_3_MIN_CLIP_SEC, KLING_3_MAX_CLIP_SEC, KLING_3_DEFAULT_CLIP_SEC]).toEqual([Math.min(...durations!), Math.max(...durations!), defaultDuration])
  })

  it.each(F.cases.map((c) => [c.name, c] as const))("%s", (_name, { settings, seconds, sound, creditId }) => {
    const clip = kling3Clip({ ...settings, sound: settings.sound ?? settings.kling3Sound })
    const fromShots = settings.multiShot === true && Array.isArray(settings.shots) && settings.shots.length > 0
    expect(clip).toEqual({ durationSec: seconds, sound, fromShots })
    expect(creditIdOf(KLING_3_PROVIDER, settings)).toBe(creditId)
  })

  it.each(F.refused.map((c) => [c.name, c] as const))("refuses %s, and says why", (_name, { settings, problem }) => {
    expect(kling3Clip(settings).problem).toBe(problem)
  })

  it("every total from 3 to 15 seconds makes a clip, and no other", () => {
    for (let total = 1; total <= 24; total++) {
      const lengths = total > 12 ? [12, total - 12] : [total]
      const clip = kling3Clip({ multiShot: true, shots: shots(...lengths) })
      expect(clip.durationSec, `${total} s`).toBe(total)
      expect(clip.problem === undefined, `${total} s`).toBe(total >= 3 && total <= 15)
    }
    expect(kling3Clip({ multiShot: true, shots: shots(1.2, 1.3) }).problem).toContain("add up to 2.5 seconds")
  })

  it("a shot's length that is no length is refused, never added up", () => {
    for (const bad of [undefined, null, "", "soon", 0, -4, Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      const clip = kling3Clip({ multiShot: true, shots: shots(5, bad) })
      expect([clip.durationSec, clip.problem], String(bad)).toEqual([5, "Shot 2 has no length. Give every shot a length in seconds."])
    }
    expect(kling3Clip({ multiShot: true, shots: [null] }).problem).toContain("Shot 1 has no length.")
  })

  it("with no shots, the clip is the run's own length, with sound", () => {
    for (const none of [undefined, null, []]) {
      expect(kling3Clip({ multiShot: true, shots: none, duration: 8, sound: false })).toEqual({ durationSec: 8, sound: true, fromShots: false })
    }
  })

  it("shots that are not a list are refused, never taken for no shots; with multi-shot off they are not read", () => {
    for (const unreadable of ["", "three shots", 3, true, { 0: { duration: 9 } }]) {
      expect(kling3Clip({ multiShot: true, shots: unreadable, duration: 8 }).problem, String(unreadable)).toContain("The shots could not be read.")
      expect(kling3Clip({ shots: unreadable, duration: 8, sound: false })).toEqual({ durationSec: 8, sound: false, fromShots: false })
    }
  })

  it("the run's own length: whole seconds of a text, 5 when it has none", () => {
    for (const [duration, seconds] of [[undefined, 5], [null, 5], ["", 5], ["abc", 5], [Number.NaN, 5], ["8", 8], ["8.7", 8], [12, 12], [20, 20]] as const) {
      expect(kling3Clip({ duration }).durationSec, String(duration)).toBe(seconds)
    }
  })

  it("has sound unless it is turned off", () => {
    expect([undefined, null, true, false].map((sound) => kling3Clip({ sound }).sound)).toEqual([true, true, true, false])
  })
})

describe("kling3SettingsAsRun", () => {
  const MULTI = { duration: 4, sound: false, mode: "std", multiShot: true, shots: shots(5, 6) }

  it("says a multi-shot run's length and sound, keeps its other settings, and says it once", () => {
    const asRun = kling3SettingsAsRun(KLING_3_PROVIDER, MULTI)
    expect(asRun).toEqual({ ...MULTI, duration: 11, sound: true })
    expect(kling3SettingsAsRun(KLING_3_PROVIDER, asRun)).toEqual(asRun)
    // With no shots the node's own length stays as it is stored, unset included.
    expect(kling3SettingsAsRun(KLING_3_PROVIDER, { multiShot: true, sound: false })).toEqual({ multiShot: true, sound: true })
  })

  it("hands every other run back as it is: another model, multi-shot off", () => {
    for (const provider of [undefined, "", "Kling-3.0", ...VIDEO_GEN_PROVIDERS.filter((p) => p !== KLING_3_PROVIDER)]) {
      expect(kling3SettingsAsRun(provider, MULTI), String(provider)).toBe(MULTI)
    }
    const off = { ...MULTI, multiShot: false }
    expect(kling3SettingsAsRun(KLING_3_PROVIDER, off)).toBe(off)
  })

  it("multi-shot left on a node moved to another model changes neither its price nor its length", () => {
    for (const provider of VIDEO_GEN_PROVIDERS) {
      if (provider === KLING_3_PROVIDER) continue
      const { multiShot: _multiShot, shots: _shots, ...own } = MULTI
      expect(creditIdOf(provider, MULTI), provider).toBe(creditIdOf(provider, own))
      expect(extractVideoDurationFromNode({ provider, ...MULTI }), provider).toBe(4)
    }
  })
})

describe("the length read off a Kling 3.0 node", () => {
  it("is its shots' total; a finished clip's own length comes first", () => {
    const node = { provider: KLING_3_PROVIDER, duration: 4, multiShot: true, shots: shots(5, 6) }
    expect(extractVideoDurationFromNode(node)).toBe(11)
    expect(extractVideoDurationFromNode({ ...node, multiShot: false })).toBe(4)
    expect(extractVideoDurationFromNode({ ...node, generatedResults: [{ duration: 14.2 }], activeResultIndex: 0 })).toBe(14.2)
  })
})
