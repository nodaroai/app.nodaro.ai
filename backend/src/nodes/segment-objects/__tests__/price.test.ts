// @test-units-by-name looks up only the segment-objects and nano-banana-3 rows it names
import { describe, it, expect } from "vitest"
import {
  OBJECT_SEGMENT_RESOLUTIONS,
  objectSegmentCreditIds,
  objectSegmentHoldCreditId,
  objectSegmentImagesHeld,
  objectSegmentSettledCreditId,
} from "@nodaro/render-rules"
import { STATIC_CREDIT_COSTS } from "@/ee/billing/credits.js"
import { price } from "../price.ee.js"

/**
 * Segment Objects' rows (decided 2026-12-19): priced per cutout returned, at
 * Nano Banana 3's own per-image row for the resolution. `segment-objects:<res>`
 * is one cutout and `…:x<N>` N of them; a run holds its names' count (else 6)
 * and settles on the cutouts it stored.
 */
const row = (id: string) => price.staticCosts[id as keyof typeof price.staticCosts]
/** Nano Banana 3's one-image row at each resolution (its 1K row is the bare id). */
const nb3 = (res: string) => STATIC_CREDIT_COSTS[res === "1K" ? "nano-banana-3" : `nano-banana-3:${res}`]
/** Today's markup (10%), applied once, rounded up. */
const charged = (b: number) => Math.ceil((b * 110) / 100)

describe("segment-objects price", () => {
  it("one row per resolution and cutout count (1–6), each N × Nano Banana 3's row at that resolution, plus the bare row at the default hold", () => {
    const ids = objectSegmentCreditIds("segment-objects")
    expect(ids).toHaveLength(24)
    expect(Object.keys(price.staticCosts).sort()).toEqual(["segment-objects", ...ids].sort())
    for (const res of OBJECT_SEGMENT_RESOLUTIONS) {
      expect(nb3(res), res).toBeGreaterThan(0)
      expect(row(`segment-objects:${res}`), res).toBe(nb3(res))
      for (let n = 2; n <= 6; n++) expect(row(`segment-objects:${res}:x${n}`), `${res}:x${n}`).toBe(n * nb3(res)!)
    }
    // The default hold: no names (a marked image alone) at 1K holds 6 cutouts.
    expect(row("segment-objects")).toBe(row("segment-objects:1K:x6"))
  })

  it("the worked examples: base and charged at today's 10%", () => {
    expect([20, 22, 31, 61].map((b, i) => [row(`segment-objects:${OBJECT_SEGMENT_RESOLUTIONS[i]}`), charged(b)])).toEqual([[20, 22], [22, 25], [31, 35], [61, 68]])
    // Three names at 1K: held 66, charged 66 for three or 44 for two.
    expect([row("segment-objects:1K:x3"), charged(row("segment-objects:1K:x3"))]).toEqual([60, 66])
    expect(charged(row("segment-objects:1K:x2"))).toBe(44)
    // A marked image alone, held for 6: 132 at 1K, 146 at 2K, 205 at 4K, 403 at 8K; one cutout back at 2K is charged 25.
    expect(["1K", "2K", "4K", "8K"].map((r) => charged(row(`segment-objects:${r}:x6`)))).toEqual([132, 146, 205, 403])
    // Four names at 2K hold 97.
    expect([row("segment-objects:2K:x4"), charged(row("segment-objects:2K:x4"))]).toEqual([88, 97])
  })

  it("the row a run holds follows its settings: its resolution at one cutout per name, else 6", () => {
    const id = price.creditId!
    expect(id({})).toBe("segment-objects:1K:x6")
    expect(id({ objects: [] })).toBe("segment-objects:1K:x6")
    expect(id({ objects: ["the mug"] })).toBe("segment-objects:1K")
    expect(id({ objects: ["a", "b", "c"], resolution: "4K" })).toBe("segment-objects:4K:x3")
    expect(id({ objects: ["a", "b"], resolution: "8k" })).toBe("segment-objects:8K:x2")
    expect(id({ objects: ["a"], resolution: "3K" })).toBe("segment-objects:1K")
    // More names than the model takes is refused before any hold; the id never names more than 6.
    expect(id({ objects: Array.from({ length: 9 }, (_, i) => `o${i}`) })).toBe("segment-objects:1K:x6")
    expect(objectSegmentHoldCreditId("segment-objects", { objects: ["a", "b"], resolution: "2K" })).toBe(id({ objects: ["a", "b"], resolution: "2K" }))
  })

  it("a run settles on the cutouts it stored, never above its hold", () => {
    const three = { objects: ["a", "b", "c"], resolution: "2K" }
    expect(objectSegmentImagesHeld(three)).toBe(3)
    expect(objectSegmentSettledCreditId("segment-objects", three, 3)).toBe("segment-objects:2K:x3")
    expect(objectSegmentSettledCreditId("segment-objects", three, 1)).toBe("segment-objects:2K")
    expect(objectSegmentSettledCreditId("segment-objects", three, 5)).toBe("segment-objects:2K:x3")
    const markedOnly = { resolution: "2K" }
    expect(objectSegmentImagesHeld(markedOnly)).toBe(6)
    expect(objectSegmentSettledCreditId("segment-objects", markedOnly, 1)).toBe("segment-objects:2K")
    expect(objectSegmentSettledCreditId("segment-objects", markedOnly, 0)).toBe("segment-objects:2K")
  })
})
