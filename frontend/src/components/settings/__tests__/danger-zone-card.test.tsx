/**
 * Settings → Danger zone → "Delete my account": the copy says everything goes
 * without listing what; the final button stays off until DELETE is typed
 * exactly; then the erase is sent, the session ends and the person lands on
 * the sign-in page; a refusal sends them to support. Hebrew labels too.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { translate } from "@/lib/i18n"
import { useLocaleStore } from "@/lib/locale-store"

const h = vi.hoisted(() => ({ signOut: vi.fn(async () => undefined) }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ signOut: h.signOut }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { DangerZoneCard } from "../danger-zone-card"

const en = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) => translate("en", key, vars)

let reply: { status: number; body: unknown } = { status: 200, body: { data: { status: "erased" } } }
const fetchMock = vi.fn(async () => ({ ok: reply.status < 400, status: reply.status, json: async () => reply.body }) as unknown as Response)

beforeEach(() => {
  useLocaleStore.setState({ locale: "en" })
  reply = { status: 200, body: { data: { status: "erased" } } }
  fetchMock.mockClear()
  h.signOut.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})

async function openDialog() {
  render(<DangerZoneCard />)
  await userEvent.click(screen.getByRole("button", { name: en("settings.dangerZone.delete") }))
  return {
    input: screen.getByLabelText(en("settings.dangerZone.typeToConfirm", { word: "DELETE" })),
    confirm: screen.getByRole("button", { name: en("settings.dangerZone.confirm") }),
  }
}

describe("DangerZoneCard", () => {
  it("says everything is deleted, and lists nothing", () => {
    render(<DangerZoneCard />)
    expect(screen.getByRole("heading", { name: en("settings.dangerZone.title") })).toBeInTheDocument()
    expect(screen.getByText(en("settings.dangerZone.description"))).toBeInTheDocument()
    expect(en("settings.dangerZone.description")).toMatch(/cannot be undone/)
    expect(screen.queryByRole("list")).toBeNull()
  })

  it("keeps the final button off until DELETE is typed exactly, and sends nothing before", async () => {
    const { input, confirm } = await openDialog()
    expect(confirm).toBeDisabled()
    for (const wrong of ["delete", "DELET", "DELETE ", " DELETE", "Delete"]) {
      await userEvent.clear(input)
      await userEvent.type(input, wrong)
      expect(confirm).toBeDisabled()
    }
    await userEvent.clear(input)
    await userEvent.type(input, "DELETE")
    expect(confirm).toBeEnabled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("erases with { confirm: DELETE }, then signs out", async () => {
    const { input, confirm } = await openDialog()
    await userEvent.type(input, "DELETE")
    await userEvent.click(confirm)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/v1/me/account/erase")
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body as string)).toEqual({ confirm: "DELETE" })
    expect(h.signOut).toHaveBeenCalledTimes(1)
  })

  it("sends a refused account to support and stays signed in", async () => {
    reply = { status: 409, body: { error: { code: "target_is_admin", message: "x" } } }
    const { input, confirm } = await openDialog()
    await userEvent.type(input, "DELETE")
    await userEvent.click(confirm)
    expect(await screen.findByRole("alert")).toHaveTextContent(en("settings.dangerZone.contactSupport"))
    expect(h.signOut).not.toHaveBeenCalled()
  })

  it("speaks Hebrew when the app does", async () => {
    useLocaleStore.setState({ locale: "he" })
    render(<DangerZoneCard />)
    expect(screen.getByRole("button", { name: translate("he", "settings.dangerZone.delete") })).toBeInTheDocument()
    expect(screen.getByText(translate("he", "settings.dangerZone.description"))).toBeInTheDocument()
  })
})
