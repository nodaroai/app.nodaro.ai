// Image to 3D's job budget (a pure leaf; job-budget.ts composes it). Every
// quality but ultra finishes well inside the default per-node ceiling (its run
// is polled for about 30 minutes at most, then the package is stored), so it
// declares none. An ultra model is much slower: its run is polled for about
// two hours (providers/kie/seed3d-image.ts SEED3D_IMAGE_POLL_ATTEMPTS), and the
// package is then downloaded, checked and stored, so it declares 150 minutes.
// Read off the queue payload (`geometryQuality`). Unmeasured on a real run.
import { imageModel3dQuality } from "@nodaro/render-rules"
import type { UnitBudget } from "../kit.js"

export const IMAGE_TO_3D_ULTRA_BUDGET_MS = 150 * 60 * 1000

export const budget: UnitBudget = (data) => {
  const quality = imageModel3dQuality((data as { geometryQuality?: unknown } | null | undefined)?.geometryQuality)
  return quality === "ultra" ? IMAGE_TO_3D_ULTRA_BUDGET_MS : undefined
}
