import { describe, expect, it } from "vitest"
import { editSourceVideoSecFor, VIDEO_REF_VIDEO_DURATION_LIMITS } from "@nodaro/shared/models"
import { refVideoWorstCaseSecFor } from "../../../lib/ref-video-worst-case.js"
import { RouteCannotTakeRequestError } from "../../../lib/video-route-refusal.js"
import { UNKNOWN_CLIP_FLOOR_SEC, referenceClipCandidates } from "../reference-clip-candidates.js"

/**
 * The reference clips a routed run is priced at while some are not measured
 * yet (`referenceClipCandidates`): every candidate clip is longer than 0 s,
 * within the model's total, and a model whose own floor is 1 s or more is
 * asked exactly as before the floor existed.
 */

const MUSE = "muse-video-2"
const candidates = (model: string, known: number[], unknown: number, edit = false) =>
  referenceClipCandidates({ model, known, unknown, edit, refusalId: model })

/** The candidates as both callers computed them before the floor (the oracle the other models are held to). */
function before(model: string, known: number[], unknown: number, edit: boolean): number[][] {
  if (unknown === 0) return [[...known]]
  const limits = VIDEO_REF_VIDEO_DURATION_LIMITS[model]
  const shortest = limits?.minSec ?? 1
  const longest = refVideoWorstCaseSecFor(model)
  const available = (limits?.maxTotalSec ?? Infinity) - known.reduce((sum, d) => sum + d, 0)
  if (unknown * shortest > available) throw new RouteCannotTakeRequestError(model, "size_or_length", "reference-videos-too-long")
  const editFrom = edit ? editSourceVideoSecFor(model)?.min : undefined
  const sizes = new Set([shortest, ...(editFrom !== undefined ? [editFrom] : []), longest])
  return [...sizes].map((size) => {
    let remaining = available
    const clips = [...known]
    for (let i = 0; i < unknown; i++) {
      const sec = Math.min(size, remaining - (unknown - i - 1) * shortest)
      clips.push(sec)
      remaining -= sec
    }
    return clips
  })
}

const outcome = (f: () => number[][]): { clips: number[][] } | { refused: string } => {
  try {
    return { clips: f() }
  } catch (err) {
    if (err instanceof RouteCannotTakeRequestError) return { refused: `${err.reason}:${err.internalWhy}` }
    throw err
  }
}

const sum = (clips: readonly number[]) => clips.reduce((a, b) => a + b, 0)

describe("Muse Video 2.0 (no per-clip floor of its own): a clip not measured yet is never 0 s", () => {
  it("the floor is one second", () => {
    expect(VIDEO_REF_VIDEO_DURATION_LIMITS[MUSE]).toEqual({ minSec: 0, maxSec: 30, maxTotalSec: 30 })
    expect(UNKNOWN_CLIP_FLOOR_SEC).toBe(1)
  })

  it.each([
    [[], 1, [[1], [30]]],
    [[], 2, [[1, 1], [29, 1]]],
    [[], 5, [[1, 1, 1, 1, 1], [26, 1, 1, 1, 1]]],
    [[4], 1, [[4, 1], [4, 26]]],
    [[4, 10], 2, [[4, 10, 1, 1], [4, 10, 15, 1]]],
  ])("measured %j, %i not measured: %j", (known, unknown, expected) => {
    expect(candidates(MUSE, known, unknown)).toEqual(expected)
  })

  it("every candidate clip is positive and the clips, added up in order, never pass 30 s, for 1 to 5 clips beside the measured ones", () => {
    const measured = [[], [0.4], [4], [10.04], [12.5, 3], [27.3], [28], [28.7], [29], [29.5], [29.9], [29.98], [14.33, 14.33]]
    let checked = 0
    for (const known of measured) {
      for (let unknown = 1; unknown + known.length <= 5; unknown++) {
        const label = `${JSON.stringify(known)} + ${unknown}`
        const result = outcome(() => candidates(MUSE, known, unknown))
        if ("refused" in result) {
          // Refused only where under a millisecond each (and the one held back) is left for the clips still to come.
          expect(30 - sum(known), label).toBeLessThan(0.001 * (unknown + 1))
          continue
        }
        for (const clips of result.clips) {
          expect(clips.slice(0, known.length), label).toEqual(known)
          expect(clips.slice(known.length).every((d) => d > 0), `${label}: ${JSON.stringify(clips)}`).toBe(true)
          // As a route adds them up: strictly, with no allowance for a rounding error.
          expect(sum(clips), `${label}: ${JSON.stringify(clips)}`).toBeLessThanOrEqual(30)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(40)
  })

  it("where less than a second is left for each, the clips still to come share it in whole milliseconds, a millisecond short of 30 s; with nothing left the run is refused", () => {
    expect(candidates(MUSE, [29.5], 1)).toEqual([[29.5, 0.499]])
    expect(candidates(MUSE, [28], 3)).toEqual([[28, 0.666, 0.666, 0.666]])
    expect(candidates(MUSE, [27.3], 4)).toEqual([[27.3, 0.674, 0.674, 0.674, 0.674]])
    expect(outcome(() => candidates(MUSE, [30], 1))).toEqual({ refused: "size_or_length:reference-videos-too-long" })
    expect(outcome(() => candidates(MUSE, [20, 10], 1))).toEqual({ refused: "size_or_length:reference-videos-too-long" })
    expect(outcome(() => candidates(MUSE, [29.9995], 1))).toEqual({ refused: "size_or_length:reference-videos-too-long" })
  })

  it("nothing unmeasured: the measured clips alone", () => {
    expect(candidates(MUSE, [3, 4], 0)).toEqual([[3, 4]])
  })
})

describe("every model whose own floor is one second or more: exactly the candidates it had before", () => {
  // Every model with declared limits, and one with none (the 1 s floor and no total).
  const models = [...Object.keys(VIDEO_REF_VIDEO_DURATION_LIMITS), "veo3_lite"]
  const lowFloor = models.filter((m) => (VIDEO_REF_VIDEO_DURATION_LIMITS[m]?.minSec ?? 1) < 1)

  it("only Muse Video 2.0 has a floor below one second", () => {
    expect(lowFloor).toEqual([MUSE])
  })

  it("byte for byte the same, refusals included, measured and not", () => {
    let compared = 0
    for (const model of models.filter((m) => !lowFloor.includes(m))) {
      for (const known of [[], [2], [5, 7], [14.5], [29.5], [44]]) {
        for (let unknown = 0; unknown <= 5; unknown++) {
          for (const edit of [false, true]) {
            const label = `${model} ${JSON.stringify(known)} + ${unknown}${edit ? " edit" : ""}`
            expect(outcome(() => candidates(model, known, unknown, edit)), label).toStrictEqual(outcome(() => before(model, known, unknown, edit)))
            compared++
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(100)
  })
})
