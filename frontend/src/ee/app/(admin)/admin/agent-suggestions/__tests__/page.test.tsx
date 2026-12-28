import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasAdmin: () => true }))

import { _resetPanelLanguageForTests, setPanelLanguage } from "@/ee/lib/admin-panel-language"
import { axeViolations } from "@/test/axe"
import AdminAgentSuggestions from "../page"

const RUN = "2f1c5c1e-8d1a-4b57-9a3e-0d3a5b8c7d11"
const sent = (id: string, email: string | null, over = {}) => ({ id, title: "Captions in two colors", createdAt: "2026-12-28T10:00:00Z", userId: id, email, details: "One color each.", agent: "Claude", tool: null, runId: null, link: null, ...over })
const DATA = {
  read: 3, total: 3,
  groups: [
    { type: "missing", title: "Captions in two colors", status: "new", sent: [sent("a", "a@example.com"), sent("b", "b@example.com")] },
    { type: "problem", title: "Long video fails", status: "resolved", sent: [sent("c", null, { runId: RUN, link: "javascript:alert(1)" })] },
  ],
}
const requests: Array<[string, RequestInit | undefined]> = []
let failPatch = false

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><AdminAgentSuggestions /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  requests.length = 0
  failPatch = false
  setPanelLanguage("en")
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    requests.push([url, init])
    return new Response(JSON.stringify(init?.method === "PATCH" ? {} : DATA), { status: init?.method === "PATCH" && failPatch ? 500 : 200 })
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  _resetPanelLanguageForTests()
})

describe("Suggestions from agents", () => {
  it("shows how many sent each, with a mail to every customer", async () => {
    show()
    expect(await screen.findByText("Sent 2 times, by 2 customers")).toBeInTheDocument()
    const mails = screen.getAllByRole("link", { name: "Reply by email", hidden: true }).map((a) => a.getAttribute("href"))
    expect(mails).toEqual(["mailto:a%40example.com?subject=Captions%20in%20two%20colors", "mailto:b%40example.com?subject=Captions%20in%20two%20colors"])
    expect(screen.getByRole("link", { name: RUN })).toHaveAttribute("href", `/admin/job/${RUN}`)
    expect(screen.queryByRole("link", { name: "Open the result" })).toBeNull()
    expect(await axeViolations(document.body)).toEqual([])
  })

  it("marks a whole group, and says when that was not saved", async () => {
    failPatch = true
    show()
    await userEvent.selectOptions((await screen.findAllByLabelText("Status"))[0]!, "reviewed")
    expect(await screen.findByRole("alert")).toHaveTextContent("not saved")
    const patch = requests.find(([, init]) => init?.method === "PATCH")!
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ ids: ["a", "b"], status: "reviewed" })
  })

  it("filters by status, in Hebrew right to left", async () => {
    setPanelLanguage("he")
    show()
    await userEvent.click(await screen.findByRole("button", { name: "טופל (1)" }))
    await waitFor(() => expect(screen.queryByText("Captions in two colors")).toBeNull())
    expect(screen.getByText("Long video fails")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1 }).closest("[dir]")).toHaveAttribute("dir", "rtl")
  })
})
