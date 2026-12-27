import { describe, it, expect } from "vitest"
import { STATIC_CREDIT_COSTS } from "../credits.js"

// 32.5 credits a second @2K and 20 @768P, each length rounded up to the next 10.
// Bare ids are the 2K rate (the same ids as before the lever, so existing
// workflows/overrides keep their ids); ":768p" appends the cheaper tier.
describe("minimax-h3 static credits — per-second at the 2K (bare) rate", () => {
  const expected: Record<string, number> = {
    "minimax-h3": 200, // base fallback = 6s @2K (the KIE default duration + resolution)
    "minimax-h3:4s": 130,
    "minimax-h3:5s": 170,
    "minimax-h3:6s": 200,
    "minimax-h3:7s": 230,
    "minimax-h3:8s": 260,
    "minimax-h3:9s": 300,
    "minimax-h3:10s": 330,
    "minimax-h3:11s": 360,
    "minimax-h3:12s": 390,
    "minimax-h3:13s": 430,
    "minimax-h3:14s": 460,
    "minimax-h3:15s": 490,
  }
  for (const [id, credits] of Object.entries(expected)) {
    it(`${id} = ${credits}`, () => { expect(STATIC_CREDIT_COSTS[id]).toBe(credits) })
  }
})

describe("minimax-h3 static credits — per-second at the 768P rate", () => {
  const expected: Record<string, number> = {
    "minimax-h3:4s:768p": 80,
    "minimax-h3:5s:768p": 100,
    "minimax-h3:6s:768p": 120,
    "minimax-h3:7s:768p": 140,
    "minimax-h3:8s:768p": 160,
    "minimax-h3:9s:768p": 180,
    "minimax-h3:10s:768p": 200,
    "minimax-h3:11s:768p": 220,
    "minimax-h3:12s:768p": 240,
    "minimax-h3:13s:768p": 260,
    "minimax-h3:14s:768p": 280,
    "minimax-h3:15s:768p": 300,
  }
  for (const [id, credits] of Object.entries(expected)) {
    it(`${id} = ${credits}`, () => { expect(STATIC_CREDIT_COSTS[id]).toBe(credits) })
  }

  it("every 768P tier derives from the SAME ceil formula as the seeded value", () => {
    for (let d = 4; d <= 15; d++) {
      expect(STATIC_CREDIT_COSTS[`minimax-h3:${d}s:768p`]).toBe(Math.ceil((20 * d) / 10) * 10)
    }
  })

  it("every 2K tier is 32.5 credits a second, rounded up to the next 10", () => {
    for (let d = 4; d <= 15; d++) {
      expect(STATIC_CREDIT_COSTS[`minimax-h3:${d}s`]).toBe(Math.ceil((32.5 * d) / 10) * 10)
    }
  })
})

describe("minimax-h3 has NO other resolution and NO -ref composites (2K rides the bare id; ref billing is the compute hook)", () => {
  // Proves the two-tier design: bare = 2K, ":768p" = the only suffix. Any
  // other id appearing later means someone re-introduced a lever without going
  // through the catalog + identifier + hook chain — and the identifier builder
  // would never emit it.
  const phantom = [
    "minimax-h3:8s:480p",
    "minimax-h3:8s:720p",
    "minimax-h3:8s:1080p",
    "minimax-h3:8s:2k",
    "minimax-h3:8s:2K",
    "minimax-h3:8s:768P",
    "minimax-h3:8s:4k",
    "minimax-h3:8s-ref",
    "minimax-h3:8s:720p-ref",
    "minimax-h3:8s:768p-ref",
    "minimax-h3:8s:2k-ref",
  ]
  for (const id of phantom) {
    it(`${id} is undefined`, () => { expect(STATIC_CREDIT_COSTS[id]).toBeUndefined() })
  }
})
