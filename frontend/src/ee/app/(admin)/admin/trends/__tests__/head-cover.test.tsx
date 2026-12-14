/**
 * Admin → Video Remake's Precise column (never the Motion column, nor a trend's
 * editor; decided 2026-12-13): the head cover. As found (the default, no key),
 * or Wide: the head of each person whose hair comes from their photo covered
 * with a plain rounded shape sized from the face.
 *
 * - The pure rules: the environments whose engine or platform cannot take it
 *   (the engine's `castSwap.headCovers`, the platform's `preciseHeadCover`);
 *   As found saved as no key; Save held on it in the Motion setting, and on a
 *   target or fill it cannot go with.
 * - The editor: offered only where the page offers it, while masking is on,
 *   under Covers Head with Blur or Solid grey; Wide written, As found removes
 *   the key; greyed out naming the environments that lack it; one already
 *   chosen stays (Off too), to be set back; another target or a depth fill
 *   sets it back to As found.
 */
import { describe, expect, it } from "vitest"
import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import type { AdminTrendFaceMasking, TrendEngineEnvironment } from "@/lib/api"
import { ENVIRONMENTS } from "./harness"
import { headCoverMissing, type PreciseValueMissing } from "../clip-preparation"
import { cleanMasking, headCoverApplies, maskingIssues } from "../model"
import { motionIssues } from "../../nodaro-motion/model"
import { FaceMaskingEditor } from "../components/FaceMaskingEditor"

const at = (env: string, castSwap: Record<string, unknown> = {}, platform?: Record<string, unknown>): TrendEngineEnvironment => ({
  ...ENVIRONMENTS[0]!,
  env,
  supports: { castSwap: { ...ENVIRONMENTS[0]!.supports.castSwap, ...castSwap }, ...(platform ? { platform } : {}) },
})
const COVERS = { headCovers: ["wide"] }
const TAKES = { preciseHeadCover: true }
const WIDE_LABEL = "Wide, for new hair"
const NEEDS = 'Face masking: the wide head cover needs Covers "Head" and the fill Blur or Solid grey.'

describe("the rules", () => {
  it("As found is no key; Wide is kept, in any mode", () => {
    expect(cleanMasking({ mode: "always" })).toEqual({ mode: "always" })
    expect(cleanMasking({ mode: "always", fill: "solid", headCover: "wide" })).toEqual({ mode: "always", fill: "solid", headCover: "wide" })
    expect(cleanMasking({ mode: "off", headCover: "wide" })).toEqual({ mode: "off", headCover: "wide" })
  })

  it("only under Covers Head with Blur or Solid grey (Save held elsewhere)", () => {
    expect(headCoverApplies({})).toBe(true)
    expect(headCoverApplies({ target: "head", fill: "solid" })).toBe(true)
    expect(headCoverApplies({ fill: "depth" })).toBe(false)
    expect(headCoverApplies({ fill: "none" })).toBe(false)
    expect(headCoverApplies({ target: "face" })).toBe(false)
    expect(headCoverApplies({ target: "body" })).toBe(false)
    expect(maskingIssues({ mode: "always", headCover: "wide" })).toEqual([])
    expect(maskingIssues({ mode: "always", fill: "solid", headCover: "wide" })).toEqual([])
    for (const m of [{ fill: "depth" as const }, { target: "face" as const }, { target: "body" as const }]) {
      expect(maskingIssues({ mode: "always", ...m, headCover: "wide" }), JSON.stringify(m)).toEqual([NEEDS])
    }
  })

  it("the Motion setting holds Save on it (the Precise setting's alone)", () => {
    expect(motionIssues({ masking: { mode: "always", headCover: "wide" } })).toEqual(["Motion: the wide head cover is the Precise column's alone: set it there."])
  })

  it("the environments that cannot take it, by engine and by platform; unknown while the environments are", () => {
    expect(headCoverMissing(undefined)).toBeUndefined()
    expect(headCoverMissing([at("production", COVERS, TAKES), at("staging", COVERS, TAKES)])).toEqual({ engine: [], platform: [] })
    expect(headCoverMissing([at("production", {}, TAKES), at("staging", COVERS)])).toEqual({ engine: ["production"], platform: ["staging"] })
    expect(headCoverMissing([at("production", COVERS, TAKES)])).toEqual({ engine: ["staging"], platform: ["staging"] })
  })
})

function Harness({ initial, missing, onValue }: {
  initial: AdminTrendFaceMasking | undefined
  /** Given: the Precise column. Left out: a trend's editor, the Motion column, or the environments still loading. */
  missing?: PreciseValueMissing
  onValue?: (m: AdminTrendFaceMasking | undefined) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <FaceMaskingEditor
      value={value}
      faceMeshMissingIn={[]}
      depthColormapsMissingIn={{ grayscale: [], turbo: [], inferno: [], magma: [], viridis: [] }}
      depthModelSizesMissingIn={{ small: [], base: [], large: [] }}
      fillSolidMissing={{ engine: [], platform: [] }}
      headCoverMissing={missing}
      onChange={(m) => {
        setValue(m)
        onValue?.(m)
      }}
    />
  )
}

const coverSelect = () => screen.getByRole("combobox", { name: "Head cover" })
const NONE_MISSING: PreciseValueMissing = { engine: [], platform: [] }

describe("the head cover in the editor", () => {
  it("only where the page offers it, while masking is on, under Covers Head with Blur or Solid grey; one already set stays shown", () => {
    const { unmount } = render(<Harness initial={{ mode: "always" }} />)
    expect(screen.queryByRole("combobox", { name: "Head cover" })).not.toBeInTheDocument()
    unmount()
    for (const initial of [{ mode: "off" as const }, { mode: "always" as const, fill: "depth" as const }, { mode: "always" as const, target: "face" as const }]) {
      const r = render(<Harness initial={initial} missing={NONE_MISSING} />)
      expect(screen.queryByRole("combobox", { name: "Head cover" }), JSON.stringify(initial)).not.toBeInTheDocument()
      r.unmount()
    }
    // Not offered (the environments still loading), but set: shown, to be set back.
    const set = render(<Harness initial={{ mode: "always", headCover: "wide" }} />)
    expect(coverSelect()).toHaveTextContent(WIDE_LABEL)
    set.unmount()
    render(<Harness initial={{ mode: "always", fill: "solid" }} missing={NONE_MISSING} />)
    expect(coverSelect()).toHaveTextContent("As found (default)")
    expect(screen.getByText("Each covered head keeps the outline the mask found: the filmed hair's shape.")).toBeInTheDocument()
  })

  it("choosing Wide writes it and says what it does; As found again removes the key", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    render(<Harness initial={{ mode: "always" }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    await user.click(coverSelect())
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["As found (default)", WIDE_LABEL])
    await user.click(screen.getByRole("option", { name: WIDE_LABEL }))
    expect(seen.at(-1)).toEqual({ mode: "always", headCover: "wide" })
    expect(screen.getByText(/a plain rounded shape from above the head to about the shoulders, sized from the face/)).toBeInTheDocument()
    await user.click(coverSelect())
    await user.click(screen.getByRole("option", { name: "As found (default)" }))
    expect(seen.at(-1)).toEqual({ mode: "always" })
  })

  it("greyed out while an environment's engine or platform cannot take it, naming each; one already chosen stays (Off too), to be set back", async () => {
    const user = userEvent.setup()
    const missing: PreciseValueMissing = { engine: ["production"], platform: ["staging"] }
    const { unmount } = render(<Harness initial={{ mode: "always" }} missing={missing} />)
    await user.click(coverSelect())
    expect(screen.getByRole("option", { name: `${WIDE_LABEL} (not supported yet: production, staging)` })).toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")
    unmount()
    render(<Harness initial={{ mode: "off", headCover: "wide" }} missing={missing} />)
    expect(coverSelect()).toHaveTextContent(WIDE_LABEL)
    expect(
      screen.getByText(
        "The Cast Swap engine of production cannot cover heads wide yet, and the platform of staging does not take it yet, and this setting is shared by every environment: choose As found to save.",
      ),
    ).toBeInTheDocument()
  })

  it("another target, or a fill it cannot go with, sets it back to As found", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    const { unmount } = render(<Harness initial={{ mode: "always", headCover: "wide" }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    await user.click(screen.getByRole("combobox", { name: "Covers" }))
    await user.click(screen.getByRole("option", { name: "Face" }))
    expect(seen.at(-1)).toEqual({ mode: "always", target: "face" })
    unmount()
    render(<Harness initial={{ mode: "always", headCover: "wide" }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    await user.click(screen.getByRole("combobox", { name: "Fill" }))
    await user.click(screen.getByRole("option", { name: "Solid grey" }))
    expect(seen.at(-1)).toEqual({ mode: "always", fill: "solid", headCover: "wide" })
    await user.click(screen.getByRole("combobox", { name: "Fill" }))
    await user.click(screen.getByRole("option", { name: "Depth colors" }))
    expect(seen.at(-1)).toEqual({ mode: "always", fill: "depth" })
  })
})
