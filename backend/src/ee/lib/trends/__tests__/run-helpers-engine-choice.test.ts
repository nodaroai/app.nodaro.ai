/**
 * `engineSupports` reads the trend's engine and its Flash choice: a Prism or
 * Pulse trend runs, with its Flash choice where the engine runs it; a stored
 * trend never runs on Nodaro Wave. Beside run-helpers.test.ts, which holds the
 * rest of `engineSupports`; `composed` is that file's fixture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const from = vi.fn()
vi.mock("../../../../lib/supabase.js", () => ({ supabase: { from: (...a: unknown[]) => from(...a) } }))

import { engineSupports } from "../run-helpers.js"
import { _resetPluginSupportsForTests, setPluginSupports } from "../../../../lib/private-plugins/supports-registry.js"
import type { ComposedTrendRun } from "../compose.js"

function composed(preview: boolean): ComposedTrendRun {
  return {
    body: {
      videoUrl: "https://cdn.example/clip.mp4",
      roles: [],
      references: [],
      faceMasking: { mode: "auto" },
      preview,
      previewStart: 0,
      resolution: "480p",
      draft: true,
      trendRun: { display: { trend: { id: "t", slug: "s", version: 1, name: "N" }, example: 1, slots: [] } },
    },
    display: { trend: { id: "t", slug: "s", version: 1, name: "N" }, example: 1, slots: [] },
    needs: { roleKinds: new Set(), fixedReferences: false, faceMasking: true, faceMaskTarget: "head", faceMaskSource: "faces", storedFaceMask: false, trendPrePrompt: false, engine: "seedance-2-5" },
    maskingZoneLeftOut: true,
  } as ComposedTrendRun
}

describe("engineSupports — the trend's engine and its Flash choice", () => {
  beforeEach(() => _resetPluginSupportsForTests())
  afterEach(() => _resetPluginSupportsForTests())
  const ALL = {
    roleKinds: [],
    fixedReferences: true,
    fullQuality: true,
    resolutions: ["480p" as const],
    trendRun: true,
    faceMasking: true,
    flashChoices: true,
    engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave", "nodaro-prism-flash", "nodaro-pulse-flash", "nodaro-wave-prime"],
  }
  // The supports type names the engines an engine package may declare; Wave's ids join it with the engine package.
  const supports = (castSwap: Record<string, unknown>) => setPluginSupports({ castSwap } as never)
  const on = (engine: "seedance-2-5" | "kling-4" | "happywan", flash: boolean) => {
    const c = composed(false)
    c.needs.engine = engine
    if (flash) c.needs.flash = true
    else delete c.needs.flash
    return c
  }

  it("runs a Prism or Pulse trend, and its Flash choice, as before", () => {
    supports(ALL)
    for (const engine of ["seedance-2-5", "kling-4"] as const) {
      expect(engineSupports(on(engine, false)), engine).toBe(true)
      expect(engineSupports(on(engine, true)), `${engine} flash`).toBe(true)
    }
    // An engine that does not run the Flash choice: not the Flash trend.
    supports({ ...ALL, engines: ["nodaro-prism", "nodaro-pulse"] })
    expect(engineSupports(on("seedance-2-5", true))).toBe(false)
    expect(engineSupports(on("seedance-2-5", false))).toBe(true)
  })

  it("requires explicit Wave Trends support and the Prime declaration", () => {
    supports(ALL)
    expect(engineSupports(on("happywan", false))).toBe(false)
    supports({ ...ALL, waveTrends: true })
    expect(engineSupports(on("happywan", false))).toBe(true)
    expect(engineSupports(on("happywan", true))).toBe(false)
    const prime = on("happywan", false)
    prime.body.engine = "nodaro-wave-prime"
    expect(engineSupports(prime)).toBe(false)
    supports({ ...ALL, waveTrends: true, choices: ["nodaro-wave-prime"] })
    expect(engineSupports(prime)).toBe(true)
  })
})
