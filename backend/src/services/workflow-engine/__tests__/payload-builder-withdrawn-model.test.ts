/**
 * A server-run workflow whose Extend Video node names Muse Video 2.0 —
 * withdrawn from Extend Video for now (decided 2026-12-20) — is refused at the
 * payload step, in the model's own sentence (`model_not_available`), before
 * the executor holds anything: on every install, restricted or not, and even
 * where a model restriction lists it. Another Extend Video model, and Muse
 * Video 2.0 generation, build as before.
 */
import { describe, it, expect, afterEach } from "vitest"
import { buildPayload } from "../payload-builder.js"
import type { ResolvedInputs, SimpleNode } from "../types.js"
import { __resetSurfaceProfileCacheForTests } from "../../../lib/surface-profile.js"
import { __resetAvailabilityOverridesForTests } from "../../../lib/availability-override.js"
import { __resetModelSwitchForTests } from "../../../lib/model-switch.js"
import { modelRestrictionConfigured } from "../../../lib/surface-deny.js"

const REFUSED = { code: "model_not_available", message: "Muse Video 2.0 is not available for Extend Video right now. Choose another Extend Video model." }
const SOURCE = "https://cdn.example.com/source.mp4"

function setProfile(json: unknown): void {
  if (json === null) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = JSON.stringify(json)
  __resetSurfaceProfileCacheForTests()
}

afterEach(() => {
  setProfile(null)
  __resetAvailabilityOverridesForTests()
  __resetModelSwitchForTests()
})

const extend = (provider: string): SimpleNode => ({
  id: "extend-1",
  type: "extend-video",
  data: { label: "Extend", provider, prompt: "the waves roll on", duration: 4, resolution: "720p" },
})
const build = (n: SimpleNode, inputs: Record<string, unknown> = { videoUrl: SOURCE }) =>
  buildPayload(n, "job-1", { ...inputs } as ResolvedInputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
const refusalOf = (fn: () => unknown): { code?: unknown; message: string } | undefined => {
  try {
    fn()
    return undefined
  } catch (e) {
    return { code: (e as { code?: unknown }).code, message: (e as Error).message }
  }
}

describe("Muse Video 2.0 Extend at the payload step", () => {
  it("without a model restriction, a saved Extend Video node naming it is refused in its own sentence", () => {
    expect(modelRestrictionConfigured()).toBe(false)
    expect(refusalOf(() => build(extend("muse-video-2-extend")))).toEqual(REFUSED)
  })

  it("under a model restriction that lists it, it is still refused", () => {
    setProfile({ models: { allow: ["muse-video-2-extend", "seedance-2-5-extend"] } })
    expect(modelRestrictionConfigured()).toBe(true)
    expect(refusalOf(() => build(extend("muse-video-2-extend")))).toEqual(REFUSED)
  })

  it("another Extend Video model builds, and Muse Video 2.0 generation is untouched", () => {
    expect(refusalOf(() => build(extend("seedance-2-5-extend")))).toBeUndefined()
    const generate: SimpleNode = { id: "gen-1", type: "generate-video", data: { label: "Gen", provider: "muse-video-2", prompt: "waves at dusk", duration: 4 } }
    expect(refusalOf(() => build(generate, { prompt: "waves at dusk" }))).toBeUndefined()
  })
})
