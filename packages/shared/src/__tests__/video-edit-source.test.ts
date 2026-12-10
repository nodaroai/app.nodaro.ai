import { describe, it, expect } from "vitest"
import { MODEL_CATALOG } from "../model-catalog.js"
import {
  SEEDANCE_VIDEO_EDIT_PROVIDERS,
  VIDEO_REF_VIDEO_DURATION_LIMITS,
  VIDEO_TO_VIDEO_NODE_PROVIDERS,
  editSourceVideoSecFor,
} from "../model-constants.js"

/**
 * The reference-lane edit models are read off the catalog (decided
 * 2026-12-09): a model that lists the Video to Video mode AND declares `edit`
 * among its reference task types edits a clip through its generation endpoint,
 * so it must be an edit model, declare the clip it edits, and be offered on the
 * Video to Video node. A model added to one side and not the other fails here.
 */
describe("the reference-lane edit models", () => {
  const fromCatalog = Object.entries(MODEL_CATALOG)
    .filter(([, m]) => (m.modes as readonly string[] | undefined)?.includes("v2v")
      && (m.referenceTaskTypes as readonly string[] | undefined)?.includes("edit"))
    .map(([id]) => id)
    .sort()

  it("are exactly the catalog's v2v models that list an edit", () => {
    expect([...SEEDANCE_VIDEO_EDIT_PROVIDERS].sort()).toEqual(fromCatalog)
  })

  it("each declares the clip it edits, inside the clip lengths the model takes", () => {
    for (const id of SEEDANCE_VIDEO_EDIT_PROVIDERS) {
      const window = editSourceVideoSecFor(id)
      expect(window, id).toBeDefined()
      const limits = VIDEO_REF_VIDEO_DURATION_LIMITS[id]
      expect(limits, id).toBeDefined()
      expect(window!.min, id).toBeGreaterThanOrEqual(limits!.minSec)
      expect(window!.max, id).toBeLessThanOrEqual(limits!.maxSec)
    }
  })

  it("only an edit model declares a source clip", () => {
    const declaring = Object.entries(MODEL_CATALOG).filter(([, m]) => m.editSource).map(([id]) => id).sort()
    expect(declaring).toEqual([...SEEDANCE_VIDEO_EDIT_PROVIDERS].sort())
  })

  it("each is offered on the Video to Video node", () => {
    for (const id of SEEDANCE_VIDEO_EDIT_PROVIDERS) {
      expect((VIDEO_TO_VIDEO_NODE_PROVIDERS as readonly string[]).includes(id), id).toBe(true)
    }
  })
})
