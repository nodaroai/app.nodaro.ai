// SYNC_ROUTE_DEADLINE_MS: how long the composition routes may take to answer
// (lib/llm-route-timeout.ts :: holdRouteForWork). Unset or blank = 90000, the
// one bound a proxy in front of the server sets (pre-charge-probe-bounds.ts);
// anything outside 10000..LONG_CALL_BUDGET_MS (600000), or not a whole number,
// refuses to boot, with the rule in the message.
import { describe, it, expect } from "vitest"
import { config, envSchema } from "../config.js"
import { PROXY_ANSWER_DEADLINE_MS } from "../pre-charge-probe-bounds.js"
import { LONG_CALL_BUDGET_MS } from "../long-call-budget.js"

const parse = (value: unknown) => envSchema.shape.SYNC_ROUTE_DEADLINE_MS.safeParse(value)

describe("SYNC_ROUTE_DEADLINE_MS parsing", () => {
  it.each([undefined, "", "   "])("reads %j as the default", (raw) => {
    const result = parse(raw)
    expect(result.success).toBe(true)
    expect(result.data).toBe(PROXY_ANSWER_DEADLINE_MS)
  })

  it.each([["10000", 10_000], [" 240000 ", 240_000], ["600000", 600_000]])("reads %j as %d", (raw, want) => {
    const result = parse(raw)
    expect(result.success).toBe(true)
    expect(result.data).toBe(want)
  })

  it.each(["0", "9999", "-5", "1.5", "abc", "600001", "3600000", "90s"])("refuses %j", (raw) => {
    expect(parse(raw).success).toBe(false)
  })

  it("is capped at the long-call budget, and a refused value names the rule", () => {
    expect(LONG_CALL_BUDGET_MS).toBe(600_000)
    const result = envSchema.safeParse({ ...process.env, SYNC_ROUTE_DEADLINE_MS: "900000" })
    expect(result.success).toBe(false)
    expect(result.error?.issues.some((i) => i.path.join(".") === "SYNC_ROUTE_DEADLINE_MS" && /600000.*long-call budget/.test(i.message))).toBe(true)
  })

  it("is the default in a process that never set it", () => {
    expect(config.SYNC_ROUTE_DEADLINE_MS).toBe(PROXY_ANSWER_DEADLINE_MS)
  })
})
