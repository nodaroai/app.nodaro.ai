/**
 * The switch for returning the credits of interrupted text runs, over the page's
 * own reader and the shared save (both real; only the server is a stand-in):
 * it shows what the server holds, on only for a stored `true`, and a flip is
 * saved and read back. A reader that does not hand the key on would leave the
 * switch off whatever is stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/edition", () => ({ hasAdmin: () => true, isCommunity: () => false }))

import { InterruptedTextRunsCard } from "../interrupted-text-runs-card"

const KEY = "metered_sweep_return_unknown_cost"
const LABEL = "Return the credits of interrupted text runs"

/** What the server holds; a save writes it unless `refuses`. */
const server = { settings: {} as Record<string, unknown>, refuses: false }
const fetchMock = vi.fn()
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const saves = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT")

beforeEach(() => {
  server.settings = {}
  server.refuses = false
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method !== "PUT") return answer({ settings: server.settings })
    if (server.refuses) return answer({ error: { code: "operator_required", message: "no" } }, 403)
    const key = url.split("/").pop()!
    server.settings = { ...server.settings, [key]: (JSON.parse(String(init.body)) as { value: unknown }).value }
    return answer({ key })
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const renderCard = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <InterruptedTextRunsCard />
    </QueryClientProvider>,
  )

/** The switch once the settings are here: until then it is off and cannot be used. */
const loadedSwitch = async () => {
  const toggle = screen.getByRole("switch", { name: LABEL })
  await waitFor(() => expect(toggle).toBeEnabled())
  return toggle
}

describe("the switch for returning the credits of interrupted text runs", () => {
  it.each([
    ["a stored true is on", { [KEY]: true }, "true"],
    ["a stored false is off", { [KEY]: false }, "false"],
    ["nothing stored is off", {}, "false"],
    ["a stored word is off, as the server reads it", { [KEY]: "true" }, "false"],
  ])("%s", async (_what, stored, checked) => {
    server.settings = stored
    renderCard()
    expect(await loadedSwitch()).toHaveAttribute("aria-checked", checked)
  })

  it("cannot be used before the stored value is here", () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined))
    renderCard()
    expect(screen.getByRole("switch", { name: LABEL })).toBeDisabled()
  })

  it.each([
    ["on", undefined, true],
    ["off", true, false],
  ])("turned %s: saves the value under the server's key and shows it back from the server", async (_what, before, after) => {
    if (before !== undefined) server.settings = { [KEY]: before }
    renderCard()
    fireEvent.click(await loadedSwitch())
    await waitFor(() => expect(screen.getByRole("switch", { name: LABEL })).toHaveAttribute("aria-checked", String(after)))
    expect(saves()).toHaveLength(1)
    const [url, init] = saves()[0] as [string, RequestInit]
    expect(url).toBe(`/v1/admin/settings/${KEY}`)
    expect(JSON.parse(String(init.body))).toEqual({ value: after })
    expect(server.settings[KEY]).toBe(after)
  })

  it("a refused save says so and leaves the switch on what is stored", async () => {
    server.settings = { [KEY]: true }
    server.refuses = true
    renderCard()
    fireEvent.click(await loadedSwitch())
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to update setting")
    expect(await loadedSwitch()).toHaveAttribute("aria-checked", "true")
  })

  it("says what it does when on, when off and either way, and what it does not cover, with no word of a provider or of what a run costs us", async () => {
    renderCard()
    await loadedSwitch()
    expect(screen.getByText(/^A text run is interrupted/)).toHaveTextContent(/our server stops before the run's usage is recorded/)
    expect(screen.getByText(/^On:/)).toHaveTextContent(/its credits are returned, even if the model had already answered\..*cancels it.*no sign of life for 40 minutes/)
    expect(screen.getByText(/^Off:/)).toHaveTextContent(/charged all the credits it held/)
    expect(screen.getByText(/^A run whose usage was recorded/)).toHaveTextContent(/cancelled while it is still working, is charged as usual either way/)
    expect(screen.getByText(/^Not covered:/)).toHaveTextContent(/text steps that run in the background, such as Generate Script/)
    expect(document.body).not.toHaveTextContent(/provider|supplier|cost us|USD|margin/i)
  })
})
