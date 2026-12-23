// Segment Objects' credit rows (Enterprise License, by filename). Priced per
// cutout returned, at Nano Banana 3's per-image price for the resolution
// (decided 2026-12-19): `segment-objects:<resolution>` is ONE cutout and
// `…:x<N>` is N times it (2 to 6). A run holds `:x<N>` for N = its object
// names, else 6 (a marked image alone: the most one run returns), and settles
// on the cutouts it stored, never above the hold (recover.ts, through
// lib/credit-id-base.ts): an administrator's reprice of a row holds for both.
// The bare row is the default hold (no names, 1K: 6 cutouts). The
// model_pricing seed (supabase/migrations) carries the same values
// (static-costs-match-migrations.test.ts holds the two together). To reprice:
// change a resolution's six rows here (each N × the one-cutout row;
// price.test.ts holds them to it and to the nano-banana-3 rows), the seed in a
// new migration (`seed_model_price`), and the docs page's figures.
import { objectSegmentHoldCreditId } from "@nodaro/render-rules"
import type { UnitPrice } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

export const staticCosts = {
  "segment-objects": 120,
  "segment-objects:1K": 20,
  "segment-objects:1K:x2": 40,
  "segment-objects:1K:x3": 60,
  "segment-objects:1K:x4": 80,
  "segment-objects:1K:x5": 100,
  "segment-objects:1K:x6": 120,
  "segment-objects:2K": 22,
  "segment-objects:2K:x2": 44,
  "segment-objects:2K:x3": 66,
  "segment-objects:2K:x4": 88,
  "segment-objects:2K:x5": 110,
  "segment-objects:2K:x6": 132,
  "segment-objects:4K": 31,
  "segment-objects:4K:x2": 62,
  "segment-objects:4K:x3": 93,
  "segment-objects:4K:x4": 124,
  "segment-objects:4K:x5": 155,
  "segment-objects:4K:x6": 186,
  "segment-objects:8K": 61,
  "segment-objects:8K:x2": 122,
  "segment-objects:8K:x3": 183,
  "segment-objects:8K:x4": 244,
  "segment-objects:8K:x5": 305,
  "segment-objects:8K:x6": 366,
} as const

export const price: UnitPrice = {
  staticCosts,
  // The row a run holds, from its settings — the same rule as the editor's price-id.ts.
  creditId: (data) => objectSegmentHoldCreditId(descriptor.type, data),
}
