/**
 * Admin → Video Remake's Precise column (never the Motion column, nor a trend's
 * editor; decided 2026-12-13): the mask model, which Video Mask model finds
 * the faces of an engine's direct runs.
 *
 * - The pure rules: the environments whose engine or platform cannot take a
 *   model (the engine's `castSwap.maskModels`, the platform's
 *   `preciseMaskModel`); the default saved as no key; Save held on a model in
 *   the Motion setting.
 * - The editor: offered only where the page offers it, while masking is on;
 *   the default written as no key; another model greyed out and naming the
 *   environments that lack it; one already chosen stays, Off too, to be set back.
 * - Its conditional mode (`maskModelAutoMinRoles`): SAM 3 below the run's
 *   person-role count, SAM 3.1 from it; the count beside the choice, 3 when
 *   first chosen; never beside a model; greyed out while an environment's
 *   engine or platform cannot take it.
 */
import { describe, expect, it } from "vitest"
import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS } from "@nodaro/render-rules"
import { DEFAULT_VIDEO_MASK_PROVIDER, type VideoMaskProvider } from "@nodaro/shared/media"

import type { AdminTrendFaceMasking, TrendEngineEnvironment } from "@/lib/api"
import { ENVIRONMENTS } from "./harness"
import { maskModelAutoMissing, maskModelMissing, type PreciseValueMissing } from "../clip-preparation"
import { cleanMasking, maskingIssues } from "../model"
import { motionIssues } from "../../nodaro-motion/model"
import { FaceMaskingEditor } from "../components/FaceMaskingEditor"

const at = (env: string, castSwap: Record<string, unknown> = {}, platform?: Record<string, unknown>): TrendEngineEnvironment => ({
  ...ENVIRONMENTS[0]!,
  env,
  supports: { castSwap: { ...ENVIRONMENTS[0]!.supports.castSwap, ...castSwap }, ...(platform ? { platform } : {}) },
})
const NEW = { maskModels: ["sam-3.1", "sam-3"] }
const TAKES = { preciseMaskModel: true }
const AUTO = { maskModels: ["sam-3.1", "sam-3"], maskModelAuto: true }
const TAKES_AUTO = { preciseMaskModel: true, preciseMaskModelAuto: true }
const AUTO_LABEL = "By person roles: SAM 3 for few, SAM 3.1 for many"

describe("the rules", () => {
  it("the default is saved as no key; another model is kept, in any mode", () => {
    expect(DEFAULT_VIDEO_MASK_PROVIDER).toBe("sam-3.1")
    expect(cleanMasking({ mode: "always", maskModel: "sam-3.1" })).toEqual({ mode: "always" })
    expect(cleanMasking({ mode: "always", maskModel: "sam-3" })).toEqual({ mode: "always", maskModel: "sam-3" })
    expect(cleanMasking({ mode: "off", maskModel: "sam-3" })).toEqual({ mode: "off", maskModel: "sam-3" })
  })

  it("the Motion setting holds Save on a mask model (the Precise setting's alone)", () => {
    expect(motionIssues({ masking: { mode: "always", maskModel: "sam-3" } })).toEqual(["Motion: the mask model is the Precise column's alone: set it there."])
    expect(motionIssues({ masking: { mode: "always" } })).toEqual([])
  })

  it("the environments that cannot take a model, by engine and by platform; none for the default; unknown while the environments are", () => {
    expect(maskModelMissing(undefined, "sam-3")).toBeUndefined()
    expect(maskModelMissing([], "sam-3.1")).toEqual({ engine: [], platform: [] })
    expect(maskModelMissing([at("production", NEW, TAKES), at("staging", NEW, TAKES)], "sam-3")).toEqual({ engine: [], platform: [] })
    expect(maskModelMissing([at("production", { maskModels: ["sam-3.1"] }, TAKES), at("staging", NEW)], "sam-3")).toEqual({ engine: ["production"], platform: ["staging"] })
    expect(maskModelMissing([at("production", NEW, TAKES)], "sam-3")).toEqual({ engine: ["staging"], platform: ["staging"] })
  })

  it("the conditional mode: the count kept in any mode, never a model beside it; held in the Motion setting; a whole count within its bounds", () => {
    expect(cleanMasking({ mode: "always", maskModelAutoMinRoles: 4 })).toEqual({ mode: "always", maskModelAutoMinRoles: 4 })
    expect(cleanMasking({ mode: "off", maskModelAutoMinRoles: 2 })).toEqual({ mode: "off", maskModelAutoMinRoles: 2 })
    expect(cleanMasking({ mode: "always", maskModelAutoMinRoles: 4, maskModel: "sam-3" })).toEqual({ mode: "always", maskModelAutoMinRoles: 4 })
    expect(motionIssues({ masking: { mode: "always", maskModelAutoMinRoles: 3 } })).toEqual(["Motion: the mask model is the Precise column's alone: set it there."])
    const { min, max } = CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS
    for (const n of [min, max]) expect(maskingIssues({ mode: "always", maskModelAutoMinRoles: n }), String(n)).toEqual([])
    for (const n of [min - 1, max + 1, 2.5]) {
      expect(maskingIssues({ mode: "always", maskModelAutoMinRoles: n }), String(n)).toEqual([`Face masking: SAM 3.1's person-role count is a whole number from ${min} to ${max}.`])
    }
  })

  it("the environments that cannot take the conditional mode, by engine (declared, with SAM 3) and by platform; unknown while the environments are", () => {
    expect(maskModelAutoMissing(undefined)).toBeUndefined()
    expect(maskModelAutoMissing([at("production", AUTO, TAKES_AUTO), at("staging", AUTO, TAKES_AUTO)])).toEqual({ engine: [], platform: [] })
    expect(maskModelAutoMissing([at("production", NEW, TAKES_AUTO), at("staging", AUTO, TAKES)])).toEqual({ engine: ["production"], platform: ["staging"] })
    expect(maskModelAutoMissing([at("production", { maskModels: ["sam-3.1"], maskModelAuto: true }, TAKES_AUTO)])).toEqual({ engine: ["staging", "production"], platform: ["staging"] })
  })
})

function Harness({ initial, missing, autoMissing, onValue }: {
  initial: AdminTrendFaceMasking | undefined
  /** Given: the Precise column (this missing list for "sam-3"). Left out: a trend's editor or the Motion column. */
  missing?: PreciseValueMissing
  /** The Precise column's missing list for the conditional mode (none missing when left out but `missing` given). */
  autoMissing?: PreciseValueMissing
  onValue?: (m: AdminTrendFaceMasking | undefined) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <FaceMaskingEditor
      value={value}
      faceMeshMissingIn={[]}
      depthColormapsMissingIn={{ grayscale: [], turbo: [], inferno: [], magma: [], viridis: [] }}
      depthModelSizesMissingIn={{ small: [], base: [], large: [] }}
      maskModelMissingFor={missing ? (model: VideoMaskProvider) => (model === DEFAULT_VIDEO_MASK_PROVIDER ? { engine: [], platform: [] } : missing) : undefined}
      maskModelAutoMissing={missing ? (autoMissing ?? { engine: [], platform: [] }) : undefined}
      onChange={(m) => {
        setValue(m)
        onValue?.(m)
      }}
    />
  )
}

const modelSelect = () => screen.getByRole("combobox", { name: "Mask model" })
const NONE_MISSING: PreciseValueMissing = { engine: [], platform: [] }

describe("the mask model in the editor", () => {
  it("only where the page offers it, and only while masking is on; one already set stays shown wherever it is", () => {
    const { unmount } = render(<Harness initial={{ mode: "always" }} />)
    expect(screen.queryByRole("combobox", { name: "Mask model" })).not.toBeInTheDocument()
    unmount()
    // Not offered (the environments still loading, or a column without it), but set: shown, to be set back.
    const set = render(<Harness initial={{ mode: "always", maskModel: "sam-3" }} />)
    expect(modelSelect()).toHaveTextContent("SAM 3")
    set.unmount()
    const off = render(<Harness initial={{ mode: "off" }} missing={NONE_MISSING} />)
    expect(screen.queryByRole("combobox", { name: "Mask model" })).not.toBeInTheDocument()
    off.unmount()
    render(<Harness initial={{ mode: "always" }} missing={NONE_MISSING} />)
    expect(modelSelect()).toHaveTextContent("SAM 3.1 (default)")
    expect(screen.getByText("SAM 3 is the cheaper model: half the mask step's price, slower when many people are in the clip.")).toBeInTheDocument()
  })

  it("choosing SAM 3 writes it; choosing the default again removes the key", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    render(<Harness initial={{ mode: "always" }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    await user.click(modelSelect())
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["SAM 3.1 (default)", "SAM 3", AUTO_LABEL])
    await user.click(screen.getByRole("option", { name: "SAM 3" }))
    expect(seen.at(-1)).toEqual({ mode: "always", maskModel: "sam-3" })
    await user.click(modelSelect())
    await user.click(screen.getByRole("option", { name: "SAM 3.1 (default)" }))
    expect(seen.at(-1)).toEqual({ mode: "always" })
  })

  it("greyed out while an environment's engine or platform cannot take it, naming each; one already chosen stays (Off too), to be set back", async () => {
    const user = userEvent.setup()
    const missing: PreciseValueMissing = { engine: ["production"], platform: ["staging"] }
    const { unmount } = render(<Harness initial={{ mode: "always" }} missing={missing} />)
    await user.click(modelSelect())
    expect(screen.getByRole("option", { name: "SAM 3 (not supported yet: production, staging)" })).toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")
    unmount()
    render(<Harness initial={{ mode: "off", maskModel: "sam-3" }} missing={missing} />)
    expect(modelSelect()).toHaveTextContent("SAM 3")
    expect(
      screen.getByText(
        "The Cast Swap engine of production cannot mask with SAM 3 yet, and the platform of staging does not take it yet, and this setting is shared by every environment: choose the default to save.",
      ),
    ).toBeInTheDocument()
  })
})

const countField = () => screen.getByRole("spinbutton", { name: "SAM 3.1 from this many person roles" })

describe("the conditional mode in the editor", () => {
  it("choosing it writes the count (3 to start), no model, and shows the count beside the choice; the count is edited there", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    render(<Harness initial={{ mode: "always", maskModel: "sam-3" }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    expect(screen.queryByRole("spinbutton", { name: "SAM 3.1 from this many person roles" })).not.toBeInTheDocument()
    await user.click(modelSelect())
    await user.click(screen.getByRole("option", { name: AUTO_LABEL }))
    expect(seen.at(-1)).toEqual({ mode: "always", maskModelAutoMinRoles: 3 })
    expect(modelSelect()).toHaveTextContent(AUTO_LABEL)
    expect(countField()).toHaveValue(3)
    expect(screen.getByText("Runs with fewer person roles use SAM 3.")).toBeInTheDocument()
    await user.clear(countField())
    await user.type(countField(), "5")
    expect(seen.at(-1)).toEqual({ mode: "always", maskModelAutoMinRoles: 5 })
  })

  it("an emptied count is the count to start, never a model change", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    render(<Harness initial={{ mode: "always", maskModelAutoMinRoles: 6 }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    await user.clear(countField())
    expect(seen.at(-1)).toEqual({ mode: "always", maskModelAutoMinRoles: 3 })
    expect(modelSelect()).toHaveTextContent(AUTO_LABEL)
  })

  it("leaving it for one model removes the count", async () => {
    const user = userEvent.setup()
    const seen: Array<AdminTrendFaceMasking | undefined> = []
    render(<Harness initial={{ mode: "always", maskModelAutoMinRoles: 4 }} missing={NONE_MISSING} onValue={(m) => seen.push(m)} />)
    await user.click(modelSelect())
    await user.click(screen.getByRole("option", { name: "SAM 3" }))
    expect(seen.at(-1)).toEqual({ mode: "always", maskModel: "sam-3" })
    await user.click(modelSelect())
    await user.click(screen.getByRole("option", { name: AUTO_LABEL }))
    await user.click(modelSelect())
    await user.click(screen.getByRole("option", { name: "SAM 3.1 (default)" }))
    expect(seen.at(-1)).toEqual({ mode: "always" })
  })

  it("greyed out while an environment's engine or platform cannot take it, naming each; one already chosen stays (Off too), to be set back", async () => {
    const user = userEvent.setup()
    const autoMissing: PreciseValueMissing = { engine: ["production"], platform: ["staging"] }
    const { unmount } = render(<Harness initial={{ mode: "always" }} missing={NONE_MISSING} autoMissing={autoMissing} />)
    await user.click(modelSelect())
    expect(screen.getByRole("option", { name: `${AUTO_LABEL} (not supported yet: production, staging)` })).toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")
    unmount()
    render(<Harness initial={{ mode: "off", maskModelAutoMinRoles: 4 }} autoMissing={autoMissing} missing={NONE_MISSING} />)
    expect(modelSelect()).toHaveTextContent(AUTO_LABEL)
    expect(countField()).toHaveValue(4)
    expect(
      screen.getByText(
        "The Cast Swap engine of production cannot choose the mask model by person roles yet, and the platform of staging does not take it yet, and this setting is shared by every environment: choose one mask model to save.",
      ),
    ).toBeInTheDocument()
  })

  it("one already set stays shown where the choice is not offered (the environments still loading)", () => {
    render(<Harness initial={{ mode: "always", maskModelAutoMinRoles: 4 }} />)
    expect(modelSelect()).toHaveTextContent(AUTO_LABEL)
    expect(countField()).toHaveValue(4)
  })
})
