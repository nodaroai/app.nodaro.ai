/**
 * The Users page's source and sign-up filters: a source chip turns the table
 * into the server's page of that source's ids, the unknown chip into the
 * "before tracking" filter, a sign-up preset into a range on both the table
 * and the counts; every row names its first touch with its source and opens
 * the user's own page; "At risk of leaving" waits for the health score.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom"
import userEvent from "@testing-library/user-event"
import type { AdminUser, AdminUsersFilters } from "@/ee/hooks/queries/use-admin-queries"
import type { SignupRange, SourceMembersQuery, SourcesResponse } from "@/ee/components/admin/journey/source-api"

const ALICE_ID = "00000000-0000-4000-8000-0000000000f1"
const BOB_ID = "00000000-0000-4000-8000-0000000000f2"

const h = vi.hoisted(() => ({
  membersUnavailable: false,
  users: [] as AdminUser[],
  usersCalls: [] as Array<{ firstTouch: string; filters: AdminUsersFilters }>,
  sourcesCalls: [] as SignupRange[],
  membersCalls: [] as Array<SourceMembersQuery | null>,
  sources: undefined as SourcesResponse | undefined,
}))

vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({
  USER_SORT_DEFAULT_DIR: {
    email: "asc",
    tier: "asc",
    role: "asc",
    subscription_credits: "desc",
    topup_credits: "desc",
    total_credits: "desc",
    daily_spent_credits: "desc",
    created_at: "desc",
  },
  useAdminUsers: (...args: unknown[]) => {
    h.usersCalls.push({ firstTouch: args[6] as string, filters: (args[7] ?? {}) as AdminUsersFilters })
    return { data: h.users, isLoading: false, refetch: () => undefined }
  },
  useAdminUser: () => ({ data: null, isLoading: false, refetch: () => undefined }),
  useAdminChangeRoleMutation: () => ({ mutateAsync: async () => undefined }),
}))
vi.mock("@/ee/hooks/queries/use-admin-access", () => ({ useAdminBlocks: () => ({ data: undefined }) }))
vi.mock("@/ee/components/admin/users-linkage/use-users-linkage", () => ({
  useUsersLinkage: () => ({ data: undefined, isLoading: false }),
  useClusterMembers: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
}))
vi.mock("@/ee/components/admin/journey/api", () => ({
  useJourneyTouches: () => ({ data: undefined }),
  useUserJourney: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock("@/ee/components/admin/journey/source-api", () => ({
  useJourneySources: (range: SignupRange) => {
    h.sourcesCalls.push(range)
    return { data: h.sources }
  },
  useSourceMembers: (q: SourceMembersQuery | null) => {
    h.membersCalls.push(q)
    return { data: !q ? undefined : h.membersUnavailable ? { unavailable: true, ids: [], total: 0 } : { unavailable: false, ids: [BOB_ID], total: 1 } }
  },
  useFirstTouches: () => ({
    data: {
      unavailable: false,
      users: {
        [ALICE_ID]: { first: { channel: "ai-assistant", source: "chatgpt", key: "ai-assistant:chatgpt" }, last: "direct" },
        [BOB_ID]: { first: null, last: null },
      },
    },
  }),
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "00000000-0000-4000-8000-0000000000f0" }, role: "admin" }) }))
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({ surface: { deploymentPayer: false }, isLoading: false }),
}))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import AdminUsersPage from "../page"

function DashboardStub() {
  const { id } = useParams()
  return <div data-testid="user-dashboard">{id}</div>
}

function makeUser(id: string, email: string): AdminUser {
  return {
    id,
    email,
    full_name: null,
    subscription_tier: "free",
    subscription_credits: 0,
    topup_credits: 0,
    daily_spent_credits: 0,
    storage_used_bytes: 0,
    storage_limit_bytes: 1024,
    role: "user",
    created_at: "2026-11-20T10:00:00.000Z",
    free_grant_state: null,
  }
}

const renderPage = (path = "/admin/users") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsersPage />} />
        <Route path="/admin/users/:id" element={<DashboardStub />} />
      </Routes>
    </MemoryRouter>,
  )

const lastUsersCall = () => h.usersCalls[h.usersCalls.length - 1]!
const lastMembersCall = () => h.membersCalls[h.membersCalls.length - 1]

beforeEach(() => {
  localStorage.setItem("nodaro-admin-users-view", "table")
  h.users = [makeUser(ALICE_ID, "alice@x.test"), makeUser(BOB_ID, "bob@x.test")]
  h.usersCalls.length = 0
  h.membersUnavailable = false
  h.sourcesCalls.length = 0
  h.membersCalls.length = 0
  h.sources = {
    unavailable: false,
    total: 3,
    sources: [
      { key: "ai-assistant:chatgpt", channel: "ai-assistant", source: "chatgpt", users: 2, paid: 0, eligible: 0, active: 0, revenue: [] },
      { key: "unknown", channel: null, source: null, users: 1, paid: 0, eligible: 0, active: 0, revenue: [] },
    ],
  }
})

describe("the source filter", () => {
  it("starts unfiltered over all time", () => {
    renderPage()
    expect(lastUsersCall().filters).toEqual({ from: null, to: null, ids: null })
    expect(lastMembersCall()).toBeNull()
    expect(h.sourcesCalls[h.sourcesCalls.length - 1]).toEqual({ from: null, to: null })
  })

  it("a source chip shows the server's page of that source's ids; a second click clears it", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: /ChatGPT/ }))
    expect(lastMembersCall()).toMatchObject({ key: "ai-assistant:chatgpt", page: 0, pageSize: 50, sortBy: "created_at", sortDir: "desc" })
    expect(lastUsersCall().filters.ids).toEqual([BOB_ID])
    expect(screen.getByText(/Showing/)).toHaveTextContent("Showing ChatGPT · Clear")

    await user.click(screen.getByRole("button", { name: /ChatGPT/ }))
    expect(lastMembersCall()).toBeNull()
    expect(lastUsersCall().filters.ids).toBeNull()
  })

  it("the unknown chip is the before-tracking filter, no server page", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: /Unknown \(before tracking\)/ }))
    expect(lastMembersCall()).toBeNull()
    expect(lastUsersCall().firstTouch).toBe("none")
  })

  it("a sign-up preset ranges the table and the counts alike", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "7 days" }))
    const { from } = lastUsersCall().filters
    expect(from).toEqual(expect.any(String))
    expect(Date.now() - Date.parse(from!)).toBeGreaterThan(7 * 86_400_000 - 60_000)
    expect(h.sourcesCalls[h.sourcesCalls.length - 1]).toEqual({ from, to: null })
    expect(screen.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true")
  })
})

describe("the rows", () => {
  it("name the first touch with its source, and unknown as no source", () => {
    renderPage()
    const alice = screen.getByText("alice@x.test").closest("tr")!
    expect(within(alice).getByText("AI assistants · ChatGPT")).toBeInTheDocument()
    expect(within(alice).getByText("Direct")).toBeInTheDocument()
    const bob = screen.getByText("bob@x.test").closest("tr")!
    expect(within(bob).getByText("Unknown")).toHaveClass("border-dashed")
  })

  it("each open the user's own page", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByText("alice@x.test"))
    expect(screen.getByTestId("user-dashboard")).toHaveTextContent(ALICE_ID)
  })
})

describe("a link from Site Analytics", () => {
  it("opens on the named source, from the named start", () => {
    const from = "2026-11-01T00:00:00.000Z"
    renderPage(`/admin/users?source=${encodeURIComponent("ai-assistant:chatgpt")}&from=${encodeURIComponent(from)}`)
    expect(lastMembersCall()).toMatchObject({ key: "ai-assistant:chatgpt", range: { from, to: null } })
  })

  it("opens the table it filters even where the map is the remembered view, and shows the start", () => {
    localStorage.setItem("nodaro-admin-users-view", "map")
    renderPage("/admin/users?from=" + encodeURIComponent(new Date(2026, 10, 3, 9).toISOString()))
    expect(screen.getByText("alice@x.test").closest("tr")).not.toBeNull()
    expect(screen.getByLabelText("Signed up from")).toHaveValue("2026-11-03")
    expect(localStorage.getItem("nodaro-admin-users-view")).toBe("map")
  })

  it("says why the table is empty while the database cannot list a source", () => {
    h.membersUnavailable = true
    h.users = []
    renderPage("/admin/users?source=" + encodeURIComponent("ai-assistant:chatgpt"))
    expect(screen.getByText(/not on this database yet, so this source/)).toBeInTheDocument()
  })

  it("ignores a start that is no date", () => {
    renderPage("/admin/users?from=yesterday")
    expect(lastUsersCall().filters.from ?? null).toBeNull()
  })
})

describe("At risk of leaving", () => {
  it("is offered but off until the health score exists", () => {
    renderPage()
    expect(screen.getByRole("button", { name: "At risk of leaving" })).toBeDisabled()
    expect(screen.getByLabelText(/Coming with the health score/)).toBeInTheDocument()
  })
})
