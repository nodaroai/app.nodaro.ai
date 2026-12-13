import { afterEach, describe, expect, it } from "vitest"
import { creditsOfTypedUnits, creditUnits } from "../credit-units"

/**
 * A figure the person types in the display unit (an agent run's spending
 * limit), read back as whole Nodaro credits: digits and one decimal mark with
 * at most the unit's decimals, never a grouping separator, and only a whole
 * number of credits, under every unit a deployment can configure.
 */
function billing(b: Record<string, unknown>) {
  window.__NODARO_RUNTIME__ = { surface: { billing: { costTab: "inherit", sidebarCard: "inherit", selfServe: true, ...b } } } as unknown as typeof window.__NODARO_RUNTIME__
}

afterEach(() => {
  delete window.__NODARO_RUNTIME__
})

describe("a typed figure in the display unit, as whole credits", () => {
  it("with no unit configured: whole credits as typed, and no separator of any kind", () => {
    expect(creditsOfTypedUnits(" 500 ")).toEqual({ credits: 500 })
    expect(creditsOfTypedUnits("1,000")).toEqual({ error: "invalid" })
    expect(creditsOfTypedUnits("1.000")).toEqual({ error: "invalid" })
    expect(creditsOfTypedUnits("1.5")).toEqual({ error: "invalid" })
    expect(creditsOfTypedUnits("-3")).toEqual({ error: "invalid" })
  })

  it("with a unit worth a tenth of a credit's figure and one decimal: read back exactly", () => {
    billing({ unitLabel: "pts", unitRate: 0.1, unitDecimals: 1 })
    expect(creditsOfTypedUnits("12.5")).toEqual({ credits: 125 })
    expect(creditsOfTypedUnits("12,5")).toEqual({ credits: 125 })
    expect(creditsOfTypedUnits("1,000")).toEqual({ error: "invalid" })
    expect(creditsOfTypedUnits("1.25")).toEqual({ error: "invalid" })
    // What it shows is what it reads back.
    expect(creditsOfTypedUnits(String(creditUnits(987)))).toEqual({ credits: 987 })
  })

  it("with a unit of ten to a credit: a figure that is not a whole credit is refused with the step", () => {
    billing({ unitLabel: "pts", unitRate: 10 })
    expect(creditsOfTypedUnits("20")).toEqual({ credits: 2 })
    expect(creditsOfTypedUnits("15")).toEqual({ error: "not_whole", step: 10 })
  })
})
