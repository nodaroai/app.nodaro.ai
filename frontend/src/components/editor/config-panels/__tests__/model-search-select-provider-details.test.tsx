/**
 * The model picker's search finds a row by its description as the row shows
 * it. Where the deployment hides its provider details the description leaves a
 * provider's name out, and typing that name finds nothing; every other word
 * still finds the row. Where it shows them, every word of the description finds
 * the row, as it always did.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ModelSearchSelect } from "../model-search-select"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

vi.mock("@/ee/hooks/use-model-credits", () => ({ useModelCredits: () => 0 }))
vi.mock("@/hooks/use-model-credit-range", () => ({ useModelCreditRange: () => undefined }))

const OPTIONS = [
  { value: "flux-2-klein", label: "Flux 2 Klein (Open)", desc: "BFL Flux 2 9B via Replicate — fast" },
  { value: "nano-banana-pro", label: "Nano Banana Pro", desc: "Detailed" },
]

/** Open, with a trigger that names no model, so a model's name on the screen is a row of the list. */
function renderOpen() {
  render(
    <ModelSearchSelect value="nano-banana-pro" onChange={() => {}} options={OPTIONS} ariaLabel="Model" triggerLabel="Pick a model" open onOpenChange={() => {}} />,
  )
}

const search = (text: string) => fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: text } })

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

describe("ModelSearchSelect search where provider details are hidden", () => {
  it("shows the description without the provider's name, and the name finds no row", () => {
    standProviderDetailsHidden(true)
    renderOpen()
    expect(screen.getByText("BFL Flux 2 9B — fast")).toBeInTheDocument()
    search("replicate")
    expect(screen.queryByText("Flux 2 Klein (Open)")).toBeNull()
    expect(screen.getByText("No models match.")).toBeInTheDocument()
  })

  it("still finds the row by the words the description shows", () => {
    standProviderDetailsHidden(true)
    renderOpen()
    search("bfl fast")
    expect(screen.getByText("Flux 2 Klein (Open)")).toBeInTheDocument()
    expect(screen.queryByText("Nano Banana Pro")).toBeNull()
  })

  it("follows the setting when it arrives after a search was made", () => {
    renderOpen()
    search("replicate")
    expect(screen.getByText("Flux 2 Klein (Open)")).toBeInTheDocument()
    standProviderDetailsHidden(true)
    expect(screen.queryByText("Flux 2 Klein (Open)")).toBeNull()
  })
})

describe("ModelSearchSelect search where provider details are shown", () => {
  it("finds the row by every word of its description", () => {
    renderOpen()
    expect(screen.getByText("BFL Flux 2 9B via Replicate — fast")).toBeInTheDocument()
    search("replicate")
    expect(screen.getByText("Flux 2 Klein (Open)")).toBeInTheDocument()
    expect(screen.queryByText("Nano Banana Pro")).toBeNull()
  })
})
