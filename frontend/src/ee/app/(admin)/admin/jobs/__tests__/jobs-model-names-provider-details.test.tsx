import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getModel } from "@nodaro/shared/model-catalog"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

// The account lookups under the search box answer nothing here; page.test.tsx covers them.
vi.mock("@/ee/hooks/queries/use-admin-user-lookup", () => ({
  useAdminUserSearch: () => ({ data: [], isFetching: false }),
  useAdminUserByEmail: () => ({ data: undefined, isFetching: false, isError: false }),
  useDebouncedValue: <T,>(v: T) => v,
}))
import { JobGenerationDetails } from "../job-generation-details"
import { JobsFilterBar } from "../jobs-filter-bar"
import { DEFAULT_JOB_FILTERS } from "../jobs-filters"

/**
 * The admin Jobs pages name a model as the catalog writes it. Where the
 * deployment hides its provider details, a catalog name that says which
 * provider serves the model reads without it ("Runway (via KIE)" reads
 * "Runway"); the model's id stays as it is, since it is what a filter sends.
 */
const CATALOG_NAME = getModel("runway-kie")!.label

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

/** Opens the Models filter, searches for `id` and returns the name its option shows. */
async function modelFilterName(id: string): Promise<string | null | undefined> {
  const user = userEvent.setup()
  render(<JobsFilterBar filters={DEFAULT_JOB_FILTERS} sources={[]} onChange={vi.fn()} />)
  await user.click(screen.getByRole("button", { name: "Models" }))
  await user.type(screen.getByPlaceholderText("Search or type a model id"), id)
  const option = screen.getAllByRole("option").find((o) => o.querySelector(".font-mono")?.textContent === id)
  expect(option, `${id} is offered`).toBeTruthy()
  return option!.querySelector(".truncate")?.textContent
}

describe("admin Jobs: a model whose catalog name says which provider serves it", () => {
  it("is named by the catalog with its provider (else this file proves nothing)", () => {
    expect(CATALOG_NAME).not.toBe("Runway")
  })

  it("the job's settings card names it as the catalog does while provider details are shown", () => {
    render(<JobGenerationDetails input={{ provider: "runway-kie" }} />)
    expect(screen.getByText(CATALOG_NAME)).toBeTruthy()
    expect(screen.getByText("runway-kie")).toBeTruthy()
  })

  it("the job's settings card names it without the provider where the deployment hides provider details", () => {
    standProviderDetailsHidden(true)
    render(<JobGenerationDetails input={{ provider: "runway-kie" }} />)
    expect(screen.getByText("Runway")).toBeTruthy()
    expect(screen.queryByText(CATALOG_NAME)).toBeNull()
  })

  it("the Models filter offers it by the catalog's name while provider details are shown", async () => {
    expect(await modelFilterName("runway-kie")).toBe(CATALOG_NAME)
  })

  it("the Models filter offers it without the provider where the deployment hides provider details", async () => {
    standProviderDetailsHidden(true)
    expect(await modelFilterName("runway-kie")).toBe("Runway")
  })
})
