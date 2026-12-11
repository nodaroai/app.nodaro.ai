import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getModel } from "@nodaro/shared/model-catalog"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"
import { ModelsTab } from "../models-tab"

/**
 * The add-node Models tab names a model as the catalog writes it. Where the
 * deployment hides its provider details, a catalog name that says which
 * provider serves the model reads without it ("Runway (via KIE)" reads
 * "Runway"), in the row and in what a pick hands the canvas.
 */
const CATALOG_NAME = getModel("runway-kie")!.label

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

/** Opens the Runway line and returns its variant rows by the name each shows. */
function runwayRows(): ReadonlyMap<string, HTMLElement> {
  fireEvent.click(screen.getByText("Runway"))
  const rows = screen.getAllByRole("button").filter((b) => /creates/i.test(b.textContent ?? ""))
  return new Map(rows.map((row) => [row.querySelector(".truncate")?.textContent ?? "", row]))
}

describe("ModelsTab: a model whose catalog name says which provider serves it", () => {
  it("is named by the catalog with its provider (else this file proves nothing)", () => {
    expect(CATALOG_NAME).not.toBe("Runway")
  })

  it("reads as the catalog writes it while provider details are shown", () => {
    const onSelect = vi.fn()
    render(<ModelsTab onSelectModel={onSelect} />)
    const row = runwayRows().get(CATALOG_NAME)
    expect(row).toBeTruthy()
    fireEvent.click(row!)
    expect(onSelect.mock.calls[0][0]).toEqual(expect.objectContaining({ value: "runway-kie", label: CATALOG_NAME }))
  })

  it("reads without the provider where the deployment hides provider details, in the row and the pick", () => {
    standProviderDetailsHidden(true)
    const onSelect = vi.fn()
    render(<ModelsTab onSelectModel={onSelect} />)
    const rows = runwayRows()
    expect(rows.has(CATALOG_NAME)).toBe(false)
    const row = rows.get("Runway")
    expect(row).toBeTruthy()
    fireEvent.click(row!)
    expect(onSelect.mock.calls[0][0]).toEqual(expect.objectContaining({ value: "runway-kie", label: "Runway" }))
  })
})
