import { beforeEach, describe, expect, it } from "vitest"
import { keepPendingPlan, planCheckoutPath, takePendingPlanPath } from "../plan-link"

describe("a picked plan through the sign-in", () => {
  beforeEach(() => localStorage.clear())

  it("keeps the period its price was shown in, once", () => {
    keepPendingPlan("pro", "monthly")
    expect(takePendingPlanPath()).toBe("/pricing?plan=pro&cycle=monthly")
    expect(takePendingPlanPath()).toBeNull()
  })

  it("names no period for an older link, or one it does not know", () => {
    keepPendingPlan("pro", null)
    expect(takePendingPlanPath()).toBe("/pricing?plan=pro")
    expect(planCheckoutPath("pro", "weekly")).toBe("/pricing?plan=pro")
  })
})
