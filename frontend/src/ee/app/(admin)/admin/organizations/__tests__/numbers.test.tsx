/**
 * Organizations where the customer numbers are (Cloud): the list opens each one
 * as a customer, and its page says who is active, seats in use, spend, why its
 * health is what it is, and nothing that anybody in it made.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import type { OrganizationView } from "@/ee/components/admin/numbers/types"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
const payer = vi.hoisted(() => ({ on: false, loading: false }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: payer.on }, isLoading: payer.loading }) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<object>()), hasAdmin: () => true, hasCredits: () => true }))

import AdminOrganizationsPage from "../page"
import AdminOrganizationPage, { creditsLast, riskOfScore } from "../detail/page"

const ORG_ID = "11111111-1111-4111-8111-111111111111"
const TODAY = new Date().toISOString().slice(0, 10)

const member = (over: object = {}) => ({
  userId: "u-1", email: "owner@x.test", fullName: "Ada L", role: "owner", status: "active", joinedAt: "2026-09-01T00:00:00Z", lastActiveOn: TODAY, seatInUse: true,
  runs30: 140, visits30: 20, credits30: 12_400, score: 82, risk: "low", stage: "active", ...over,
})

const VIEW = {
  id: ORG_ID, name: "Studio North", slug: "studio-north", kind: "team", status: "active", createdAt: "2026-11-03T10:00:00Z",
  owner: { userId: "u-1", email: "owner@x.test", fullName: "Ada L" }, invited: 2,
  health: { score: 74, seats: 12, seatsInUse: 8, seatsKnown: true, membersAtRisk: 1, reasons: [{ rule: "seats", points: 5, text: { en: "8 of 12 seats in use.", he: "8 מתוך 12 מושבים בשימוש." } }, { rule: "credits", points: -5, text: { en: "Credits for about 13 more days at this pace.", he: "בקצב הזה הקרדיטים יספיקו לעוד 13 ימים בערך." } }] },
  spend: { last30: 41_200, before30: 30_000 }, credits: { left: 18_800, unallocated: 17_200, purchased: 90_000, allocated: 60_000 },
  members: [member(), member({ userId: "u-2", email: "lee@x.test", fullName: null, role: "member", lastActiveOn: null, seatInUse: false, runs30: 0, credits30: 0, score: 22, risk: "high" })],
  workspaces: [
    { id: "w1", name: "Brand videos", archivedAt: null, members: 5, allocated: 20_000, reserved: 0, spent: 18_400, credits30: 9_000 },
    { id: "w2", name: "Open", archivedAt: null, members: 1, allocated: null, reserved: null, spent: null, credits30: 50 },
  ],
} as unknown as OrganizationView

const answers = new Map<string, unknown>()

beforeEach(() => {
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  payer.on = false
  payer.loading = false
  answers.clear()
  answers.set("/v1/admin/orgs?status=pending", {
    data: [{ id: ORG_ID, slug: "studio-north", name: "Studio North", kind: "team", status: "active", createdAt: "2026-11-03T10:00:00Z", owner: { userId: "u-1", email: "owner@x.test", displayName: null }, memberCount: 12, workspaceCount: 3 }],
    nextCursor: null,
  })
  answers.set("/v1/admin/organizations", { data: [{ id: ORG_ID, name: "Studio North", kind: "team", status: "active", createdAt: "", seats: 12, seatsInUse: 8, seatsKnown: true, spent30: 41_200, creditsLeft: 18_800 }] })
  answers.set(`/v1/admin/organizations/${ORG_ID}`, { data: VIEW })
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = answers.get(String(url))
    return new Response(JSON.stringify(body ?? { error: { code: "not_found", message: "Organization not found" } }), { status: body ? 200 : 404 })
  }))
})

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/organizations" element={<AdminOrganizationsPage />} />
          <Route path="/admin/organizations/:id" element={<AdminOrganizationPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("the organizations list on Cloud", () => {
  it("has the seats in use and the spend, and opens an organization", async () => {
    renderAt("/admin/organizations")
    expect(await screen.findByText("8 of 12")).toBeInTheDocument()
    expect(screen.getByText("41,200 cr")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("link", { name: "Studio North" }))
    expect(await screen.findByRole("heading", { level: 1, name: "Studio North" })).toBeInTheDocument()
  })

  it("says at least while visits were not kept on all of the days", async () => {
    answers.set("/v1/admin/organizations", { data: [{ id: ORG_ID, name: "Studio North", kind: "team", status: "active", createdAt: "", seats: 12, seatsInUse: 8, seatsKnown: false, spent30: 41_200, creditsLeft: 18_800 }] })
    renderAt("/admin/organizations")
    expect(await screen.findByText("at least 8 of 12")).toBeInTheDocument()
  })

  it("has none of it where one account pays for everybody: nothing is asked and nothing is opened", async () => {
    payer.on = true
    renderAt("/admin/organizations")
    expect(await screen.findByText("Studio North")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Studio North" })).toBeNull()
    expect(screen.queryByRole("columnheader", { name: "Seats in use" })).toBeNull()
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).not.toContain("/v1/admin/organizations")
  })

  it("reads the numbers again after an organization was suspended", async () => {
    answers.set(`/v1/admin/orgs/${ORG_ID}`, { data: {} })
    renderAt(`/admin/organizations/${ORG_ID}`)
    await screen.findByText("8 of 12")
    await userEvent.click(screen.getByRole("link", { name: "Organizations" }))
    await userEvent.click(await screen.findByRole("button", { name: "Suspend" }))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/v1/admin/organizations").length).toBeGreaterThan(1))
    // The organization's own page as well: a cached one would still say that it runs.
    answers.set(`/v1/admin/organizations/${ORG_ID}`, { data: { ...VIEW, status: "suspended" } })
    await userEvent.click(screen.getByRole("link", { name: "Studio North" }))
    expect(await screen.findByText("Suspended")).toBeInTheDocument()
  })
})

describe("one organization", () => {
  it("is not offered where one account pays for everybody, and is not asked for there", async () => {
    payer.on = true
    renderAt(`/admin/organizations/${ORG_ID}`)
    expect(await screen.findByText("The numbers are not offered here: one account pays for everybody.")).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("says who is active, seats in use, spend, credits and why its health is what it is", async () => {
    renderAt(`/admin/organizations/${ORG_ID}`)
    expect(await screen.findByText("8 of 12")).toBeInTheDocument()
    expect(screen.getByText("and 2 invitations waiting")).toBeInTheDocument()
    expect(screen.getByText("41,200 cr")).toBeInTheDocument()
    expect(screen.getByText("18,800 cr")).toBeInTheDocument()
    expect(screen.getByText("about 13 days at this pace")).toBeInTheDocument()
    expect(screen.getByText("risk of leaving: low")).toBeInTheDocument()
    const why = screen.getByRole("region", { name: "Why" })
    expect(within(why).getByText("8 of 12 seats in use.")).toBeInTheDocument()
    expect(within(why).getByText("1 member is at risk of leaving.")).toBeInTheDocument()
  })

  it("lists its members, each a link to their own page", async () => {
    renderAt(`/admin/organizations/${ORG_ID}`)
    const table = await screen.findByRole("table", { name: "Members" })
    const owner = within(table).getByRole("link", { name: "owner@x.test" })
    expect(owner).toHaveAttribute("href", "/admin/users/u-1")
    expect(owner.closest("tr")!).toHaveTextContent("OwnerActivetoday14012,40082low risk")
    // Of the time before visits were kept nothing is known: it is not "never".
    expect(within(table).getByRole("link", { name: "lee@x.test" }).closest("tr")!).toHaveTextContent("MemberNot active in 30 days—0022high risk")
  })

  it("shows each workspace against its budget", async () => {
    renderAt(`/admin/organizations/${ORG_ID}`)
    expect(await screen.findByText("18,400 of 20,000 cr used · 1,600 left")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "92% of its budget used" })).toBeInTheDocument()
    expect(screen.getByText("No budget: nothing can run in it until it is given one · 50 spent in the last 30 days")).toBeInTheDocument()
    expect(screen.getByText(/17,200 cr were given to no workspace yet/)).toBeInTheDocument()
  })

  it("says at least, and of nobody that they were not here, while visits were not kept on all of the days", async () => {
    answers.set(`/v1/admin/organizations/${ORG_ID}`, { data: { ...VIEW, health: { ...VIEW.health, seatsKnown: false } } })
    renderAt(`/admin/organizations/${ORG_ID}`)
    expect(await screen.findByText("at least 8 of 12")).toBeInTheDocument()
    const table = screen.getByRole("table", { name: "Members" })
    const lee = within(table).getByRole("link", { name: "lee@x.test" }).closest("tr")!
    expect(lee).toHaveTextContent("MemberNot seen in 30 days")
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    // Beside the day they were last active on: it is of the last 30 days that nothing is known.
    expect(lee).toHaveTextContent("לא ידוע על פעילות ב־30 יום")
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("reads in Hebrew", async () => {
    renderAt(`/admin/organizations/${ORG_ID}`)
    await screen.findByText("8 of 12")
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByText("8 מתוך 12 מושבים בשימוש.")).toBeInTheDocument()
    expect(screen.getByRole("table", { name: "חברים" })).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("is not there by an id nobody has", async () => {
    renderAt("/admin/organizations/22222222-2222-4222-8222-222222222222")
    expect(await screen.findByRole("alert")).toHaveTextContent("Organization not found")
  })
})

describe("how long the credits last", () => {
  // What the workspaces were given is theirs to spend too: nothing in the pool is not nothing left.
  const o = (left: number | null, last30: number) => ({ credits: left === null ? null : { left, unallocated: 0, purchased: 0, allocated: 0 }, spend: { last30, before30: 0 } })

  it("is said in days, weeks or months, and not at all when nothing is spent", () => {
    expect(creditsLast(o(10, 3_000))?.en).toBe("about to run out")
    expect(creditsLast(o(1_000, 3_000))?.en).toBe("about 10 days at this pace")
    expect(creditsLast(o(3_000, 3_000))?.en).toBe("about 4 weeks at this pace")
    expect(creditsLast(o(30_000, 3_000))?.en).toBe("for months at this pace")
    expect(creditsLast(o(1_000, 0))).toBeNull()
    expect(creditsLast(o(null, 100))).toBeNull()
  })

  it("has the customer's bands of risk", () => {
    expect([39, 40, 59, 60].map(riskOfScore)).toEqual(["high", "medium", "medium", "low"])
  })
})
