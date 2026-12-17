import { expect, it } from "vitest"
import { candidateJoins, smoothJoin, withJoins } from "../video-prompt-joins.js"

function beat(startSec: number, endSec: number, transition?: string) {
  return { startSec, endSec, source: { keepFromSec: startSec, keepToSec: endSec },
    camera: "tripod", shotType: "wide", angle: "eye-level", storyJump: "continuous", transition }
}
const shots = [beat(0, 4.333), beat(4.333, 8.167, "hard cut"), beat(8.167, 12)]
const input = JSON.stringify({ shots })
it("checks apparent cuts first and keeps every action while removing a disproved edit", () => {
  expect(candidateJoins(shots).map(j => j.at)).toEqual([8.167, 4.333])
  const result = JSON.parse(withJoins(input, [0, 1]))
  expect(result.shots).toHaveLength(3)
  expect(result.shots[0].exit.edit).toContain("without a cut")
  expect(result.shots[1].exit.edit).toContain("without a cut")
  expect(result.shots[2].exit).toBeUndefined()
  expect(JSON.stringify(result)).not.toContain("hard cut")
  expect(JSON.parse(input).shots[1].transition).toBe("hard cut")
})
it("anchors any retained transition at its OUTGOING edit time", () => {
  const result = JSON.parse(withJoins(input, []))
  expect(result.shots[0].exit.edit).toBe("no edit specified")
  expect(result.shots[1].exit).toEqual({ atSec: 8.167, edit: "hard cut" })
  expect(result.shots[1].transition).toBeUndefined()
})
it("does not bridge a skipped section or override a camera, effect or story change", () => {
  const gap = [shots[0]!, shots[2]!]
  expect(candidateJoins(gap)).toEqual([])
  expect(JSON.parse(withJoins(JSON.stringify({ shots: gap }), [])).shots[0].exit.edit).toBe("selection splice")
  for (const patch of [{ camera: "pan" }, { transition: "fade" }, { storyJump: "flashback" }]) {
    expect(candidateJoins([{ ...shots[0]!, ...patch }, shots[1]!])).toEqual([])
  }
})
it("requires moving, smooth adjacent frames and rejects a cut, flash, stalled or truncated sample", () => {
  const frames = Uint8Array.from({ length: 12 * 1024 }, (_, i) => Math.floor(i / 1024) + 20)
  expect(smoothJoin(frames)).toBe(true)
  expect(smoothJoin(frames.slice(1024))).toBe(false)
  expect(smoothJoin(frames.slice().fill(90, 5 * 1024))).toBe(false)
  expect(smoothJoin(frames.slice().fill(90, 5 * 1024, 6 * 1024))).toBe(false)
  expect(smoothJoin(frames.slice().fill(20))).toBe(false)
})
