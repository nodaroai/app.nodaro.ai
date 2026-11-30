/**
 * Admin → Numbers → "Ask in your own words": a key is made and shown once in the
 * line that uses it and is not lost by another press, the keys there are, and
 * taking one away, in both languages.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { __forgetLanguage } from "@/ee/components/admin/numbers/language"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<object>()), hasAdmin: () => true, hasCredits: () => true }))

import { AssistantPanel } from "../assistant-panel"

const KEY = "ndr_num_" + "0".repeat(60) + "beef"
const ANOTHER = "ndr_num_" + "0".repeat(60) + "cafe"

const h = {
  keys: [] as object[],
  made: [] as string[],
  calls: [] as { url: string; method: string }[],
  refuse: null as { status: number; code: string; message: string } | null,
}

beforeEach(() => {
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  __forgetLanguage("en")
  h.keys = [
    { id: "k1", email: "me@example.com", mine: true, endsWith: "a1b2", createdAt: "2026-11-20T10:00:00Z", lastUsedAt: null },
    { id: "k2", email: "two@example.com", mine: false, endsWith: "c3d4", createdAt: "2026-11-21T10:00:00Z", lastUsedAt: "2026-11-28T10:00:00Z" },
  ]
  h.calls = []
  h.made = []
  h.refuse = null
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET"
    h.calls.push({ url: String(url), method })
    if (method === "GET") return new Response(JSON.stringify({ data: h.keys }))
    if (h.refuse) return new Response(JSON.stringify({ error: { code: h.refuse.code, message: h.refuse.message } }), { status: h.refuse.status })
    if (method === "DELETE") {
      h.keys = h.keys.filter((k) => !String(url).endsWith((k as { id: string }).id))
      return new Response(JSON.stringify({ data: { removed: true } }))
    }
    const key = h.made.length === 0 ? KEY : ANOTHER
    const id = h.made.length === 0 ? "k3" : "k4"
    h.made = [...h.made, key]
    h.keys = [{ id, email: "me@example.com", mine: true, endsWith: key.slice(-4), createdAt: "2026-11-29T10:00:00Z", lastUsedAt: null }, ...h.keys]
    return new Response(JSON.stringify({ data: { id, key } }), { status: 201 })
  }))
})

const clientOf = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
const renderPanel = (client: QueryClient = clientOf()) => render(
  <QueryClientProvider client={client}>
    <AssistantPanel />
  </QueryClientProvider>,
)
const makeOne = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Make a key" }))
  return screen.findAllByRole("group", { name: "The new key" })
}
const takeAway = async (endsWith: string) => {
  const row = (await screen.findByText(`…${endsWith}`)).closest("li")!
  await userEvent.click(within(row).getByRole("button", { name: `Take away the key that ends in ${endsWith}` }))
  await userEvent.click(within(row).getByRole("button", { name: "Yes" }))
  return row
}
const FIVE = { status: 409, code: "too_many_keys", message: "An administrator has 5 keys at most. Take one away first." }

describe("a key for an assistant", () => {
  it("is made when it is asked for, and shown once in the line that uses it", async () => {
    renderPanel()
    await screen.findByText(/a1b2/)
    expect(h.calls).toEqual([{ url: "/v1/admin/analytics/keys", method: "GET" }])
    await userEvent.click(screen.getByRole("button", { name: "Make a key" }))
    const box = await screen.findByRole("group", { name: "The new key" })
    expect(box).toHaveTextContent(`claude mcp add --transport http nodaro-numbers ${window.location.origin}/v1/admin/mcp --header "Authorization: Bearer ${KEY}"`)
    expect(box).toHaveTextContent("The key in it is not shown again.")
    // It is where the keyboard is, and in the list by its last letters alone.
    expect(box).toHaveFocus()
    const list = screen.getByRole("list", { name: "The keys there are" })
    await waitFor(() => expect(within(list).getByText("…beef")).toBeInTheDocument())
    expect(list).not.toHaveTextContent(KEY)
  })

  it("stays in its line when another could not be made, and when another was", async () => {
    renderPanel()
    await screen.findByText(/a1b2/)
    const [first] = await makeOne()
    expect(first).toHaveTextContent(KEY)
    h.refuse = FIVE
    await userEvent.click(screen.getByRole("button", { name: "Make a key" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("An administrator has 5 keys at most.")
    expect(screen.getByRole("group", { name: "The new key" })).toHaveTextContent(KEY)
    h.refuse = null
    await userEvent.click(screen.getByRole("button", { name: "Make a key" }))
    await waitFor(() => expect(screen.getAllByRole("group", { name: "The new key" })).toHaveLength(2))
    const [newest, before] = screen.getAllByRole("group", { name: "The new key" })
    expect(newest).toHaveTextContent(ANOTHER)
    expect(newest).toHaveFocus()
    expect(before).toHaveTextContent(KEY)
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("is in nobody's memory once the page is left, and neither is whose the keys are", async () => {
    const client = clientOf()
    const { unmount } = renderPanel(client)
    await screen.findByText(/a1b2/)
    await makeOne()
    unmount()
    await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0))
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0))
  })

  it("says whose each key is and when it was used, and never the key", async () => {
    renderPanel()
    const list = await screen.findByRole("list", { name: "The keys there are" })
    const [mine, other] = within(list).getAllByRole("listitem")
    expect(mine).toHaveTextContent("…a1b2 · yours · made on 20 Nov 2026 · never used")
    expect(other).toHaveTextContent("…c3d4 · two@example.com · made on 21 Nov 2026 · last used on 28 Nov 2026")
  })

  it("is taken away once that is meant, anybody's", async () => {
    renderPanel()
    const other = (await screen.findByText("…c3d4")).closest("li")!
    await userEvent.click(within(other).getByRole("button", { name: "Take away the key that ends in c3d4" }))
    expect(other).toHaveTextContent("The key that ends in c3d4 stops working at once. Take it away?")
    expect(h.calls.some((c) => c.method === "DELETE")).toBe(false)
    await userEvent.click(within(other).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(screen.queryByText("…c3d4")).toBeNull())
    expect(h.calls).toContainEqual({ url: "/v1/admin/analytics/keys/k2", method: "DELETE" })
    expect(screen.getByText("…a1b2")).toBeInTheDocument()
    // Its row went with the button that was pressed: what became of it is said, and the keyboard is by the keys.
    expect(screen.getByRole("status")).toHaveTextContent("The key that ends in c3d4 does not work any more.")
    expect(screen.getByRole("group", { name: "The keys there are" })).toHaveFocus()
  })

  it("takes the line of a key that was just made away with it", async () => {
    renderPanel()
    await screen.findByText(/a1b2/)
    await makeOne()
    await takeAway("beef")
    await waitFor(() => expect(screen.queryByRole("group", { name: "The new key" })).toBeNull())
  })

  it("no longer says that there are five once one was taken away", async () => {
    renderPanel()
    await screen.findByText(/a1b2/)
    h.refuse = FIVE
    await userEvent.click(screen.getByRole("button", { name: "Make a key" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("5 keys at most")
    h.refuse = null
    await takeAway("a1b2")
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  it("one that somebody else took away meanwhile does not work any more either", async () => {
    renderPanel()
    await screen.findByText(/a1b2/)
    h.refuse = { status: 404, code: "not_found", message: "There is no such key." }
    h.keys = h.keys.slice(0, 1)
    await takeAway("c3d4")
    await waitFor(() => expect(screen.queryByText("…c3d4")).toBeNull())
    expect(screen.getByRole("status")).toHaveTextContent("The key that ends in c3d4 does not work any more.")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("stays, and says why, when it could not be taken away", async () => {
    renderPanel()
    await screen.findByText(/a1b2/)
    h.refuse = { status: 500, code: "internal_error", message: "Failed to take the key away" }
    const row = await takeAway("a1b2")
    expect(await within(row).findByRole("alert")).toHaveTextContent("Failed to take the key away")
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
  })

  it("says why one could not be made, in both languages", async () => {
    h.refuse = FIVE
    renderPanel()
    await screen.findByText(/a1b2/)
    await userEvent.click(screen.getByRole("button", { name: "Make a key" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("An administrator has 5 keys at most.")
    expect(screen.queryByRole("group", { name: "The new key" })).toBeNull()
  })

  it("reads in Hebrew", async () => {
    __forgetLanguage("he")
    localStorage.setItem("nodaro-admin-numbers-language", "he")
    h.refuse = { status: 409, code: "too_many_keys", message: "An administrator has 5 keys at most." }
    renderPanel()
    const list = await screen.findByRole("list", { name: "המפתחות שיש" })
    expect(list).toHaveTextContent("של החשבון הזה · נוצר ב־20 בנובמבר 2026 · עוד לא היה בשימוש")
    expect(within(list).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["ביטול המפתח שנגמר ב־a1b2", "ביטול המפתח שנגמר ב־c3d4"])
    await userEvent.click(screen.getByRole("button", { name: "יצירת מפתח" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("יש כבר חמישה מפתחות. צריך לבטל אחד קודם.")
  })
})
