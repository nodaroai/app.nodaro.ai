import { expect, it } from "vitest"
import { SUB_GATE_STEP } from "../sub-gate-steps.js"
import { STAGE_7_SUB_STEPS } from "../sub-steps/_step-registry.js"

it("names a real Stage 7 step for every sub-gate", () => {
  const steps = STAGE_7_SUB_STEPS.map((step) => step.key)
  for (const step of Object.values(SUB_GATE_STEP)) expect(steps).toContain(step)
})
