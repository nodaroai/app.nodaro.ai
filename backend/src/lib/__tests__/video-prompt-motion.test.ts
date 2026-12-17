import { expect, it } from "vitest"
import { measureReveal, trackReveal } from "../video-prompt-motion.js"

function sequence(side = 0, turn = 0) {
  return Array.from({ length: 22 }, (_, t) => {
    const frame = Buffer.alloc(128 * 128)
    const f = t / 21,
      a = turn * f,
      size = 1 + f * 0.6
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++) {
        const u = (x - 64 - side * (1 - f)) / size,
          v = (y - 64) / size
        const j = u * Math.cos(a) + v * Math.sin(a),
          k = v * Math.cos(a) - u * Math.sin(a)
        frame[y * 128 + x] =
          125 + 40 * Math.sin(j * 0.5 + k * 0.21) + 36 * Math.cos(k * 0.7) + 38 * Math.sin(j * 0.12 - k * 0.25)
      }
    return frame
  })
}

it("tracks an enlarging side feature and preserves rotation evidence", () => {
  expect(trackReveal(sequence(-19, 0.24), 128, 128)).toMatchObject({
    staysNearHorizontalCenter: false,
    localRotation: "variable",
  })
  expect(trackReveal(sequence(-19), 128, 128)?.xPercent).toBeLessThan(40)
  expect(trackReveal(sequence(19), 128, 128)?.xPercent).toBeGreaterThan(60)
  expect(trackReveal(sequence(0, -0.24), 128, 128)).toMatchObject({
    staysNearHorizontalCenter: true,
    localRotation: "variable",
  })
})

it("reads a centered, level zoom from a bounded PGM sequence", () => {
  const bytes = Buffer.concat(sequence().flatMap((f) => [Buffer.from("P5\n128 128\n255\n"), f]))
  expect(measureReveal(bytes)?.motion).toMatchObject({ staysNearHorizontalCenter: true, localRotation: "stable" })
  expect(measureReveal(bytes.subarray(0, -1))).toBeUndefined()
})

it("abstains on stills, loss of texture or an interrupted track", () => {
  const frames = sequence()
  expect(trackReveal(Array(22).fill(frames[0]), 128, 128)).toBeUndefined()
  frames[16]!.fill(0)
  expect(trackReveal(frames, 128, 128)).toBeUndefined()
})
