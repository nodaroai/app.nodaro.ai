/**
 * A model served only by a route (`routeOnly`, decided 2026-12-21) is offered
 * only where the deployment's route serves it, and the server decides: before
 * its availability answer arrives the editor withholds it (as it withholds a
 * house model), so it is never shown to an install that turns out not to serve
 * it; once the answer is in, the answer alone decides. Against a test-only
 * catalog entry (the shipped catalog marks no model yet).
 */
import { afterEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => {
  const { MODEL_CATALOG } = await import("@nodaro/shared/model-catalog")
  ;(MODEL_CATALOG as Record<string, unknown>)["route-only-fixture-video"] = {
    id: "route-only-fixture-video", kind: "video", modes: ["t2v", "i2v"], family: "Fixture", maker: "bytedance",
    label: "Route-only fixture video", series: "Fixture", description: "A test-only model.", useCases: [],
    routeOnly: true,
    pricing: [{ identifier: "route-only-fixture-video", credits: 100 }],
  }
})

import { isRouteOnlyModel } from "@nodaro/render-rules"
import { __resetSurfaceAvailabilityForTests, isModelUnavailable } from "../surface-availability"
import { isMenuRowWithheld } from "@/components/editor/config-panels/model-options"

const ID = "route-only-fixture-video"

afterEach(() => {
  __resetSurfaceAvailabilityForTests(null)
})

describe("a model served only by a route in the editor", () => {
  it("is read as one (the fixture reached the flag's one reading)", () => {
    expect(isRouteOnlyModel(ID)).toBe(true)
  })

  it("is withheld before the server's answer", () => {
    __resetSurfaceAvailabilityForTests(null)
    expect(isModelUnavailable(ID)).toBe(true)
    expect(isModelUnavailable("seedance-2-5")).toBe(false)
  })

  it("is offered where the answer does not withhold it, and withheld where it does", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(isModelUnavailable(ID)).toBe(false)
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [ID] })
    expect(isModelUnavailable(ID)).toBe(true)
  })
})

describe("its place in the model menus", () => {
  it("is offered only on the nodes its route request carries, once served", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    for (const nodeType of ["generate-video", "image-to-video", "text-to-video", "provider"]) {
      expect(isMenuRowWithheld({ nodeType }, ID), nodeType).toBe(false)
    }
    // A pro run, an edit, an extend, a lip sync: the menus of steps it is not run on leave it out.
    for (const nodeType of ["generate-video-pro", "edit-video-pro", "video-to-video", "extend-video", "lip-sync"]) {
      expect(isMenuRowWithheld({ nodeType }, ID), nodeType).toBe(true)
    }
    // Every other model is judged as before.
    expect(isMenuRowWithheld({ nodeType: "generate-video-pro" }, "seedance-2-5")).toBe(false)
  })
})
