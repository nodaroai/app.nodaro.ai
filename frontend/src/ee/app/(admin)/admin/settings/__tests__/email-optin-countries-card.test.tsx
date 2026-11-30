/**
 * Where the sign-in window's "email me" box starts unticked. The saved list
 * replaces the built-in one whole, so the field starts from the list in force:
 * an edit never begins from a sample. An empty list is refused, and the
 * built-in list can always be put back.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

const mutateAsync = vi.fn().mockResolvedValue({})
const BUILT_IN = ["DE", "FR", "GB", "IL", "CA", "AU"]
const settings: { welcome_email_optin_off_countries?: string[]; welcome_email_optin_builtin_countries?: string[] } = {}

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({
  useAdminSettings: () => ({ data: settings, isLoading: false, error: null }),
}))
vi.mock("@/hooks/queries/use-app-settings-queries", () => ({
  useUpdateSettingMutation: () => ({ mutateAsync, isPending: false }),
}))

const { EmailOptInCountriesCard } = await import("../email-optin-countries-card")

const field = () => screen.getByLabelText("Email box unticked in these countries") as HTMLTextAreaElement
const save = () => screen.getByRole("button", { name: "Save the list" })

beforeEach(() => {
  mutateAsync.mockClear()
  settings.welcome_email_optin_off_countries = []
  settings.welcome_email_optin_builtin_countries = BUILT_IN
})

describe("EmailOptInCountriesCard", () => {
  it("shows the built-in list in full while none is saved, and saves nothing unchanged", () => {
    render(<EmailOptInCountriesCard />)
    expect(field().value).toBe(BUILT_IN.join(" "))
    expect(save()).toBeDisabled()
  })

  it("shows the saved list when there is one", () => {
    settings.welcome_email_optin_off_countries = ["DE", "US"]
    render(<EmailOptInCountriesCard />)
    expect(field().value).toBe("DE US")
  })

  it("saves the edited list whole, in capitals", async () => {
    render(<EmailOptInCountriesCard />)
    fireEvent.change(field(), { target: { value: `${BUILT_IN.join(" ")} nz` } })
    fireEvent.click(save())
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ key: "welcome_email_optin_off_countries", value: [...BUILT_IN, "NZ"] }),
    )
  })

  it("refuses an empty list and says why", async () => {
    render(<EmailOptInCountriesCard />)
    fireEvent.change(field(), { target: { value: "  " } })
    fireEvent.click(save())
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be empty/i)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it("puts the built-in list back", async () => {
    settings.welcome_email_optin_off_countries = ["US"]
    render(<EmailOptInCountriesCard />)
    fireEvent.click(screen.getByRole("button", { name: "Reset to the built-in list" }))
    expect(field().value).toBe(BUILT_IN.join(" "))
    fireEvent.click(save())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ key: "welcome_email_optin_off_countries", value: BUILT_IN }))
  })
})
