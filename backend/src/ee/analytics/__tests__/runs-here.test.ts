import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ admin: true, credits: true, payer: false, schedules: true, env: "production" }))

vi.mock("../../../lib/config.js", () => ({ hasAdmin: () => h.admin, hasCredits: () => h.credits, scheduleTriggersEnabled: () => h.schedules }))
vi.mock("../../../lib/deployment-payer.js", () => ({ deploymentPayerActive: () => h.payer }))
vi.mock("../../../lib/runtime-env.js", () => ({ getRuntimeEnv: () => h.env, PRODUCTION_RUNTIME_ENV: "production" }))

const { numbersOffered, runsHere } = await import("../runs-here.js")

beforeEach(() => {
  Object.assign(h, { admin: true, credits: true, payer: false, schedules: true, env: "production" })
})

describe("the customer numbers", () => {
  it("are made on production, where scheduled work runs", () => {
    expect([numbersOffered(), runsHere()]).toEqual([true, true])
    h.env = "staging"
    expect([numbersOffered(), runsHere()]).toEqual([true, false])
    h.env = "production"
    h.schedules = false
    expect([numbersOffered(), runsHere()]).toEqual([true, false])
  })

  it.each(["admin", "credits"] as const)("are nowhere without %s", (part) => {
    h[part] = false
    expect([numbersOffered(), runsHere()]).toEqual([false, false])
  })

  it("are nowhere one account pays for everybody: whoever uses it is nobody's customer", () => {
    h.payer = true
    expect([numbersOffered(), runsHere()]).toEqual([false, false])
  })
})
