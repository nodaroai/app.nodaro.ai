// Image to 3D's credit rows (Enterprise License, by filename). One row per
// geometry quality and texture (decided 2026-12-27):
// `image-to-3d:<quality>:<texture>`, the texture `none`, `4k` or `8k`. The file
// format, the face count, the geometry detail and the number of photos do not
// change the price. A run holds the row of its settings and is charged it; a
// run that fails is refunded. The bare row is the default run's (medium, a 4K
// texture). The model_pricing seed (supabase/migrations) carries the same
// values (static-costs-match-migrations.test.ts holds the two together). To
// reprice: change the rows here (price.test.ts holds the table), the seed in a
// new migration (`seed_model_price`), and the docs page's figures.
import { imageModel3dHoldCreditId } from "@nodaro/render-rules"
import type { UnitPrice } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

export const staticCosts = {
  "image-to-3d": 227,
  "image-to-3d:low:none": 76,
  "image-to-3d:low:4k": 206,
  "image-to-3d:low:8k": 270,
  "image-to-3d:medium:none": 98,
  "image-to-3d:medium:4k": 227,
  "image-to-3d:medium:8k": 292,
  "image-to-3d:high:none": 184,
  "image-to-3d:high:4k": 314,
  "image-to-3d:high:8k": 378,
  "image-to-3d:xhigh:none": 227,
  "image-to-3d:xhigh:4k": 357,
  "image-to-3d:xhigh:8k": 422,
  "image-to-3d:ultra:none": 983,
  "image-to-3d:ultra:4k": 1113,
  "image-to-3d:ultra:8k": 1178,
} as const

export const price: UnitPrice = {
  staticCosts,
  // The row a run holds, from its settings — the same rule as the editor's price-id.ts.
  creditId: (data) => imageModel3dHoldCreditId(descriptor.type, data),
}
