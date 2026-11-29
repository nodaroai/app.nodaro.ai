import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, act, waitFor } from "@testing-library/react"
import { useLocaleStore } from "@/lib/locale-store"
import { translate } from "@/lib/i18n"
import { AppToaster } from "../app-toaster"

afterEach(() => {
  cleanup()
  act(() => useLocaleStore.getState().setLocale("en"))
})

// The toast layer is a live region a screen reader announces by its label
// (sonner builds it as "<label> <hotkey>", e.g. "Notifications alt+T"). The
// label is chrome: it must be said in the user's language.
const region = () => document.body.querySelector("section[aria-label]")

describe("AppToaster", () => {
  it("names its screen-reader region in the user's language", async () => {
    act(() => useLocaleStore.getState().setLocale("he"))
    render(<AppToaster />)
    await waitFor(() => expect(region()).not.toBeNull())
    const label = region()?.getAttribute("aria-label") ?? ""
    expect(label.startsWith(translate("he", "a11y.notificationsRegion"))).toBe(true)
    expect(label).not.toContain("Notifications")
  })
  it("names it in English for an English interface", async () => {
    render(<AppToaster />)
    await waitFor(() => expect(region()).not.toBeNull())
    expect(region()?.getAttribute("aria-label") ?? "").toContain("Notifications")
  })
})
