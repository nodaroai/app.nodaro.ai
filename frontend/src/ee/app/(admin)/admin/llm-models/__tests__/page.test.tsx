/**
 * Admin → LLM Models draws the credit rungs the server priced, in ladder order.
 * Where the deployment hides its provider details the server leaves out the
 * rung that names the lane a call is served on (`premium-direct`), and the page
 * draws no trace of it. Where it shows them every rung is drawn, as before.
 * Every figure here is made up.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import type { AdminLlmModelsResponse } from "@/ee/hooks/queries/use-admin-queries"

const h = vi.hoisted(() => ({ data: undefined as AdminLlmModelsResponse | undefined }))

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({
  useAdminLlmModels: () => ({ data: h.data, isLoading: false }),
  useToggleLlmModelMutation: () => ({ mutateAsync: vi.fn(), isPending: false, variables: undefined }),
}))

import AdminLlmModelsPage from "../page"

const MODEL = { id: "model-a", displayName: "Model A", tier: "premium", vendor: "anthropic", isEnabled: true } as const

/** As a deployment that shows its provider details answers: every rung, null where it has no price. */
const EVERY_RUNG: AdminLlmModelsResponse = {
  models: [MODEL],
  tierCosts: { economy: 1, standard: 3, premium: 9, "premium-direct": 12 },
  featureCosts: { "llm-chat": { economy: 1, standard: 3, premium: 9, "premium-direct": 12 } },
}

/** As a deployment that hides them answers: no lane rung; a rung with no price is still sent, as null. */
const NO_LANE_RUNG: AdminLlmModelsResponse = {
  models: [MODEL],
  tierCosts: { economy: 1, standard: 3, premium: null },
  featureCosts: { "llm-chat": { economy: 1, standard: 3, premium: null } },
}

/** The tier grid's tiles, each as "<rung> <cost>". */
function tierTiles(): string[] {
  const grid = screen.getByText("Average Credit Cost by Tier").nextElementSibling as HTMLElement
  return Array.from(grid.children).map((tile) => Array.from(tile.children).map((p) => p.textContent).join(" "))
}

/** The feature table's head, cell by cell. */
function featureHead(): string[] {
  const table = screen.getByText("Credit Costs by Feature").nextElementSibling as HTMLElement
  return within(table).getAllByRole("columnheader").map((th) => th.textContent ?? "")
}

beforeEach(() => {
  h.data = undefined
})

describe("Admin → LLM Models", () => {
  it("draws only the rungs the server sent where provider details are hidden", () => {
    h.data = NO_LANE_RUNG
    render(<AdminLlmModelsPage />)
    expect(tierTiles()).toEqual(["economy 1", "standard 3", "premium --"])
    expect(featureHead()).toEqual(["Feature", "economy", "standard", "premium"])
    expect(screen.queryByText(/direct/i)).toBeNull()
    expect(screen.getByText("Average Credit Cost by Tier").nextElementSibling).toHaveClass("sm:grid-cols-3")
  })

  it("off: draws every rung, as it always did", () => {
    h.data = EVERY_RUNG
    render(<AdminLlmModelsPage />)
    expect(tierTiles()).toEqual(["economy 1", "standard 3", "premium 9", "premium-direct 12"])
    expect(featureHead()).toEqual(["Feature", "economy", "standard", "premium", "premium-direct"])
    const row = within(screen.getByText("llm-chat").closest("tr") as HTMLElement)
    expect(row.getAllByRole("cell").map((td) => td.textContent)).toEqual(["llm-chat", "1", "3", "9", "12"])
    expect(screen.getByText("Average Credit Cost by Tier").nextElementSibling).toHaveClass("grid grid-cols-2 sm:grid-cols-4 gap-4 text-center")
  })
})
