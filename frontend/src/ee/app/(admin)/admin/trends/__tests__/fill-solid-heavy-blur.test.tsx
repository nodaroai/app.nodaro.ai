/**
 * Admin → Video Remake's Precise column (never the Motion column, nor a trend's
 * editor; decided 2026-12-13): a fourth fill, Solid (the faces covered with one
 * flat grey), and a blur strength up to 20 % of the width.
 *
 * - The pure rules: the environments whose engine or platform cannot take
 *   each (the engine's `castSwap.maskFills` / `blurStrengthPctMax`, the
 *   platform's `preciseFillSolid` / `preciseBlurStrength20`); Save held on a
 *   blur past the column's bound (20 in Precise, 5 elsewhere) and on Solid in
 *   the Motion setting.
 * - The editor: Solid only where the page offers it; the blur bound the page
 *   gives; greyed out and naming the environments that lack each; a value
 *   already chosen stays, to be set back.
 */
import { describe, expect, it } from "vitest"
import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import type { AdminTrendFaceMasking, TrendEngineEnvironment } from "@/lib/api"
import { ENVIRONMENTS } from "./harness"
import { engineBlurStrengthPctMaxOf, environmentsThatCannotBlurTo, faceGrowApplies, fillSolidMissing, type PreciseValueMissing } from "../clip-preparation"
import { PRECISE_BLUR_STRENGTH_PCT_BOUNDS, TREND_BLUR_STRENGTH_PCT_BOUNDS, cleanMasking, maskingIssues } from "../model"
import { motionIssues } from "../../nodaro-motion/model"
import { FaceMaskingEditor } from "../components/FaceMaskingEditor"

const at = (env: string, castSwap: Record<string, unknown> = {}, platform?: Record<string, unknown>): TrendEngineEnvironment => ({
  ...ENVIRONMENTS[0]!,
  env,
  supports: { castSwap: { ...ENVIRONMENTS[0]!.supports.castSwap, ...castSwap }, ...(platform ? { platform } : {}) },
})
const NEW = { maskFills: ["blur", "depth", "none", "solid"], blurStrengthPctMax: 20 }
const TAKES = { preciseFillSolid: true, preciseBlurStrength20: true }
const SOLID: AdminTrendFaceMasking = { mode: "always", fill: "solid" }

describe("the rules", () => {
  it("the bounds: Precise up to 20 %, a trend's and the Motion setting's up to 5 %", () => {
    expect(PRECISE_BLUR_STRENGTH_PCT_BOUNDS).toEqual([0.1, 20])
    expect(TREND_BLUR_STRENGTH_PCT_BOUNDS).toEqual([0.1, 5])
    const heavy: AdminTrendFaceMasking = { mode: "always", fill: "blur", blurStrengthPct: 20 }
    expect(maskingIssues(heavy, { blurStrengthPct: PRECISE_BLUR_STRENGTH_PCT_BOUNDS })).toEqual([])
    expect(maskingIssues({ ...heavy, blurStrengthPct: 21 }, { blurStrengthPct: PRECISE_BLUR_STRENGTH_PCT_BOUNDS })).toEqual(["Face masking: the blur strength is 0.1–20 %."])
    // A trend's (the default) and the Motion setting's.
    expect(maskingIssues(heavy)).toEqual(["Face masking: the blur strength is 0.1–5 %."])
    expect(motionIssues({ masking: heavy })).toEqual(["Motion: Face masking: the blur strength is 0.1–5 %."])
    // Solid: saved as chosen, with no blur strength (not the blur fill), and a face mask grows under it.
    expect(cleanMasking({ ...SOLID, blurStrengthPct: 12 })).toEqual(SOLID)
    expect(maskingIssues(SOLID, { blurStrengthPct: PRECISE_BLUR_STRENGTH_PCT_BOUNDS })).toEqual([])
    expect(faceGrowApplies({ ...SOLID, target: "face" })).toBe(true)
  })

  it("the Motion setting holds Save on Solid (the Precise setting's alone), even where it is not read", () => {
    expect(motionIssues({ masking: SOLID })).toEqual(['Motion: the fill "Solid" is the Precise column\'s alone: choose Blur or Depth colors.'])
    expect(motionIssues({ masking: { mode: "always", source: "full-depth", fill: "solid" } })).toEqual([
      'Motion: the fill "Solid" is the Precise column\'s alone: choose Blur or Depth colors.',
    ])
  })

  it("the environments that cannot take Solid, by engine and by platform; unknown while the environments are", () => {
    expect(fillSolidMissing(undefined)).toBeUndefined()
    expect(fillSolidMissing([at("production", NEW, TAKES), at("staging", NEW, TAKES)])).toEqual({ engine: [], platform: [] })
    expect(fillSolidMissing([at("production", { maskFills: ["blur", "depth"] }, TAKES), at("staging", NEW)])).toEqual({ engine: ["production"], platform: ["staging"] })
    expect(fillSolidMissing([at("production", NEW, TAKES)])).toEqual({ engine: ["staging"], platform: ["staging"] })
  })

  it("the heaviest blur an engine takes, and the environments that cannot take a blur (none within 5 %)", () => {
    expect(engineBlurStrengthPctMaxOf(undefined)).toBe(5)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: 12 })).toBe(12)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: 3 })).toBe(5)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: 40 })).toBe(20)
    expect(environmentsThatCannotBlurTo(undefined, 12)).toBeUndefined()
    // Within 5 %: every engine and app takes it, recorded or not.
    expect(environmentsThatCannotBlurTo([], 5)).toEqual({ engine: [], platform: [] })
    const envs = [at("production", { blurStrengthPctMax: 12 }, TAKES), at("staging", NEW)]
    expect(environmentsThatCannotBlurTo(envs, 12)).toEqual({ engine: [], platform: ["staging"] })
    expect(environmentsThatCannotBlurTo(envs, 15)).toEqual({ engine: ["production"], platform: ["staging"] })
  })
})

function Harness({ initial, solidMissing, blurMissing, onValue }: {
  initial: AdminTrendFaceMasking | undefined
  solidMissing?: PreciseValueMissing
  /** Given: the Precise column (bound 20, this missing list for any value). Left out: a trend's editor. */
  blurMissing?: PreciseValueMissing
  onValue?: (m: AdminTrendFaceMasking | undefined) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <FaceMaskingEditor
      value={value}
      faceMeshMissingIn={[]}
      depthColormapsMissingIn={{ grayscale: [], turbo: [], inferno: [], magma: [], viridis: [] }}
      depthModelSizesMissingIn={{ small: [], base: [], large: [] }}
      fillSolidMissing={solidMissing}
      heavyBlur={blurMissing ? { bounds: PRECISE_BLUR_STRENGTH_PCT_BOUNDS, missingFor: () => blurMissing } : undefined}
      onChange={(m) => {
        setValue(m)
        onValue?.(m)
      }}
    />
  )
}

const fillSelect = () => screen.getByRole("combobox", { name: "Fill" })
const blurStrength = () => screen.getByRole("spinbutton", { name: "Blur strength (%)" })
const optionNames = () => screen.getAllByRole("option").map((o) => o.textContent)
const NONE_MISSING: PreciseValueMissing = { engine: [], platform: [] }

describe("the fill Solid in the editor", () => {
  it("only where the page offers it: never in a trend's editor", async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Harness initial={{ mode: "always" }} />)
    await user.click(fillSelect())
    expect(optionNames()).toEqual(["Blur (default)", "Depth colors"])
    await user.keyboard("{Escape}")
    unmount()
    render(<Harness initial={{ mode: "always" }} solidMissing={NONE_MISSING} />)
    await user.click(fillSelect())
    expect(optionNames()).toEqual(["Blur (default)", "Depth colors", "Solid grey"])
  })

  it("choosing it writes the fill and hides the blur strength (a blur fill's alone)", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    render(<Harness initial={{ mode: "always" }} solidMissing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    expect(blurStrength()).toBeInTheDocument()
    await user.click(fillSelect())
    await user.click(screen.getByRole("option", { name: "Solid grey" }))
    expect(seen.at(-1)).toEqual({ mode: "always", fill: "solid" })
    expect(screen.queryByRole("spinbutton", { name: "Blur strength (%)" })).not.toBeInTheDocument()
    expect(screen.getByText(/covered with one flat grey/)).toBeInTheDocument()
  })

  it("greyed out while an environment's engine or platform cannot take it, naming each; one already chosen stays, to be set back", async () => {
    const user = userEvent.setup()
    const missing: PreciseValueMissing = { engine: ["production"], platform: ["staging"] }
    const { unmount } = render(<Harness initial={{ mode: "always" }} solidMissing={missing} />)
    await user.click(fillSelect())
    expect(screen.getByRole("option", { name: "Solid grey (not supported yet: production, staging)" })).toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")
    unmount()
    render(<Harness initial={SOLID} solidMissing={missing} />)
    expect(fillSelect()).toHaveTextContent("Solid grey")
    expect(
      screen.getByText(
        "The Cast Swap engine of production cannot cover the faces with a solid grey yet, and the platform of staging does not take it yet, and this setting is shared by every environment: choose another fill to save.",
      ),
    ).toBeInTheDocument()
  })
})

describe("the blur strength's bound in the editor", () => {
  it("a trend's editor: 0.1–5 %; the Precise column: 0.1–20 %", () => {
    const { unmount } = render(<Harness initial={{ mode: "always", blurStrengthPct: 12 }} />)
    expect(blurStrength()).toHaveAttribute("max", "5")
    expect(blurStrength()).toHaveAttribute("aria-invalid", "true")
    unmount()
    render(<Harness initial={{ mode: "always", blurStrengthPct: 12 }} blurMissing={NONE_MISSING} />)
    expect(blurStrength()).toHaveAttribute("max", "20")
    expect(blurStrength()).toHaveAttribute("aria-invalid", "false")
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })

  it("a value some environment cannot take yet is named, by engine and by platform", () => {
    render(<Harness initial={{ mode: "always", blurStrengthPct: 15 }} blurMissing={{ engine: ["production"], platform: [] }} />)
    expect(
      screen.getByText("The Cast Swap engine of production cannot blur faces by 15 % yet, and this setting is shared by every environment: lower the blur strength to save."),
    ).toBeInTheDocument()
  })
})
