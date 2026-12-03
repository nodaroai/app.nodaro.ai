import { describe, expect, it } from "vitest"
import { directRunPromptMayGrow } from "../nodaro-motion-prompt-check.js"
import type { FaceMasking } from "../../../lib/cast-swap-face-masking.js"

/**
 * When a save of the Precise masking re-checks the saved prompt overrides
 * (`directRunPromptMayGrow`): the face mesh's lines are named in the prompt,
 * so a change of its parts or of its layers may lengthen it.
 */
describe("directRunPromptMayGrow: the face mesh's parts and layers", () => {
  const on = (m: Partial<FaceMasking>): FaceMasking => ({ mode: "always", fill: "depth", faceMesh: true, ...m })

  it("re-checks when the layers change, and when parts become layers", () => {
    expect(directRunPromptMayGrow(on({ faceMeshLayers: { eyes: true, irises: true } }), on({ faceMeshLayers: { eyes: true, irises: true, contours: true } }))).toBe(true)
    expect(directRunPromptMayGrow(on({ faceMeshParts: "features" }), on({ faceMeshLayers: { eyes: true, lips: true, irises: true } }))).toBe(true)
  })

  it("does not re-check the same layers, nor layers stored while the mesh is off", () => {
    const layers = { eyes: true, irises: true }
    expect(directRunPromptMayGrow(on({ faceMeshLayers: layers }), on({ faceMeshLayers: { ...layers } }))).toBe(false)
    expect(directRunPromptMayGrow(on({ faceMesh: false }), on({ faceMesh: false, faceMeshLayers: layers }))).toBe(false)
  })
})
