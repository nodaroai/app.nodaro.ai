// Texture a Mesh's credit rows (Enterprise License, by filename). One row per
// texture size (decided 2026-12-27): `texture-a-mesh:<size>`, the size `4k` or
// `8k`. The file format, the UV setting and the number of photos do not change
// the price. A run holds the row of its texture size and is charged it; a run
// that fails is refunded. The bare row is the default run's (a 4K texture).
// The model_pricing seed (supabase/migrations) carries the same values
// (static-costs-match-migrations.test.ts holds the two together). To reprice:
// change the rows here (price.test.ts holds the table), the seed in a new
// migration (`seed_model_price`), and the docs page's figures.
import { meshTextureHoldCreditId } from "@nodaro/render-rules"
import type { UnitPrice } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

export const staticCosts = {
  "texture-a-mesh": 130,
  "texture-a-mesh:4k": 130,
  "texture-a-mesh:8k": 195,
} as const

export const price: UnitPrice = {
  staticCosts,
  // The row a run holds, from its settings — the same rule as the editor's price-id.ts.
  creditId: (data) => meshTextureHoldCreditId(descriptor.type, data),
}
