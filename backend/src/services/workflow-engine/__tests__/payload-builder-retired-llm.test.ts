/**
 * A server-run workflow whose node names GPT-6 Luna — retired by its provider,
 * nothing serves it (decided 2026-12-14) — is refused at the payload step, in
 * the model's own sentence (`model_not_available`), before the executor holds
 * anything: on every install, restricted or not, and even where a model
 * restriction lists it. GPT-5.4 and GPT-5.5, which GPT-6.1 Sol answers, build
 * as before.
 */
import { describe, it, expect, afterEach } from "vitest"
import { buildPayload } from "../payload-builder.js"
import type { ResolvedInputs, SimpleNode } from "../types.js"
import { __resetSurfaceProfileCacheForTests } from "../../../lib/surface-profile.js"
import { __resetAvailabilityOverridesForTests } from "../../../lib/availability-override.js"
import { __resetModelSwitchForTests } from "../../../lib/model-switch.js"
import { modelRestrictionConfigured } from "../../../lib/surface-deny.js"

const REFUSED = { code: "model_not_available", message: "GPT-6 Luna was retired by its provider. Pick another model." }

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

const node = (type: string, data: Record<string, unknown> = {}): SimpleNode => ({ id: `${type}-1`, type, data: { label: "My Node", ...data } })
const build = (n: SimpleNode, inputs: Record<string, unknown> = { prompt: "a quiet harbour at dawn" }) =>
  buildPayload(n, "job-1", { ...inputs } as ResolvedInputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
const refusalOf = (fn: () => unknown): { code?: unknown; message: string } | undefined => {
  try {
    fn()
    return undefined
  } catch (e) {
    return { code: (e as { code?: unknown }).code, message: (e as Error).message }
  }
}

const script = (llmModel: string) => node("generate-script", { provider: "gemini", llmModel })
const lottie = (llmModel: string) => node("motion-graphics", { engine: "lottie", motionPrompt: "a bouncing logo", llmModel })
const ideas = (llmModel: string) => [node("content-ideas", { llmModel }), { inputs: ["A recipe: open on the product, then the price."] }] as const

describe("GPT-6 Luna at the payload step", () => {
  it("without a model restriction: Generate Script, Lottie Motion Graphics and Content Ideas are refused in its own sentence", () => {
    expect(modelRestrictionConfigured()).toBe(false)
    expect(refusalOf(() => build(script("gpt-6-luna")))).toEqual(REFUSED)
    expect(refusalOf(() => build(lottie("gpt-6-luna")))).toEqual(REFUSED)
    // A job the run-model registry does not know is judged on the model its payload hands the worker.
    const [n, inputs] = ideas("gpt-6-luna")
    expect(refusalOf(() => build(n, inputs))).toEqual(REFUSED)
  })

  it("a model field other than llmModel is judged too: Generate Video Pro's planner", () => {
    const gvp = (plannerModel: string) => node("generate-video-pro", { prompt: "a quiet harbour at dawn", plannerModel })
    expect(refusalOf(() => build(gvp("gpt-6-luna")))).toEqual(REFUSED)
    expect(refusalOf(() => build(gvp("gpt-6.1-sol")))).toBeUndefined()
  })

  it("under a model restriction that lists it, it is still refused", () => {
    setProfile({ models: { allow: ["gpt-6-luna", "gpt-5.4", "gpt-6.1-sol"] } })
    expect(modelRestrictionConfigured()).toBe(true)
    expect(refusalOf(() => build(script("gpt-6-luna")))).toEqual(REFUSED)
  })

  it("GPT-5.4 and GPT-5.5 build, reserved as GPT-6.1 Sol is (under their own ids where the id names the model)", () => {
    const sol = build(script("gpt-6.1-sol")).modelIdentifier
    for (const id of ["gpt-5.4", "gpt-5.5"]) {
      expect(refusalOf(() => build(script(id))), id).toBeUndefined()
      expect(build(script(id)).modelIdentifier, id).toBe(sol.replace("gpt-6.1-sol", id))
    }
  })
})
