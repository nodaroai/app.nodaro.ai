// Merge Layers' credit row (Enterprise License, by filename). Flat-priced: a
// run reserves the row of its type, whatever the picture's size or the number
// of layers — the same base price as Image Overlay (decided 2026-12-28), the
// other local compositing step. The model_pricing seed (supabase/migrations)
// carries the same value (static-costs-match-migrations.test.ts holds the two
// together).
import type { UnitPrice } from "../kit.js"

export const staticCosts = { "merge-layers": 10 } as const

export const price: UnitPrice = { staticCosts }
