import { describe, expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"

/** The charged price of each id the panel asks for: an edit's row by its seconds, so another second would show. */
const priced = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock("@/hooks/use-model-credit-cost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-model-credit-cost")>()),
  useModelCreditCost: (id: string) => {
    priced.ids.push(id)
    const seconds = /^wan-videoedit:(\d+)s:1080p$/.exec(id)?.[1]
    return { data: seconds ? 66 * Number(seconds) : id === "wan-videoedit" ? 330 : 11 }
  },
}))
vi.mock("@/hooks/use-unit-quote-credits", () => ({ useUnitQuote: (rateId: string | undefined, units: number) => (rateId ? 11 * units : undefined) }))
vi.mock("@/hooks/use-llm-price", () => ({ useLlmPrice: () => ({ credits: 1, estimate: false }) }))
vi.mock("@/lib/edit-plan-modes", () => ({ useEditPlanModes: () => undefined, editPlanPerMinuteReported: () => false }))

import { useEditPrices } from "../panel/use-edit-prices"

describe("the panel's price of a changed shot", () => {
  it("is what the longest shot costs: its ten seconds of the edit and its trim, never less than the run can be charged", () => {
    const { result } = renderHook(() => useEditPrices(60))
    expect(result.current.steps.picture).toBe(2 * 11 + 660)
    expect(priced.ids).toContain("wan-videoedit:10s:1080p")
    expect(priced.ids).not.toContain("wan-videoedit")
  })
})
