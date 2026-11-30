/**
 * The Users page's source and sign-up filters: a source chip turns the table
 * into the server's page of that source's ids, the unknown chip into the
 * "before tracking" filter, a sign-up preset into a range on both the table
 * and the counts; every row names its first touch with its source and opens
 * the user's own page; "At risk of leaving" lists the customers the health
 * score says may leave, searched and filtered as the table is.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom"
import userEvent from "@testing-library/user-event"
import type { AdminUser, AdminUsersFilters } from "@/ee/hooks/queries/use-admin-queries"
import type { SignupRange, SourceMembersQuery, SourcesResponse } from "@/ee/components/admin/journey/source-api"
import type { LinkageResponse } from "@/ee/components/admin/users-linkage/types"

const ALICE_ID = "00000000-0000-4000-8000-0000000000f1"
const BOB_ID = "00000000-0000-4000-8000-0000000000f2"

const h = vi.hoisted(() => ({
  membersUnavailable: false,
  users: [] as AdminUser[],
  /** The table is being read for the first time. */
  usersLoading: false,
  usersPages: [] as number[],
  usersReady: [] as unknown[],
  linkageOn: [] as boolean[],
  usersCalls: [] as Array<{ firstTouch: string; filters: AdminUsersFilters }>,
  sourcesCalls: [] as SignupRange[],
  membersCalls: [] as Array<SourceMembersQuery | null>,
  sources: undefined as SourcesResponse | undefined,
  linkage: undefined as LinkageResponse | undefined,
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
    h.usersPages.push(args[0] as number)
    h.usersReady.push((args[4] as { ready?: boolean } | undefined)?.ready)
    h.usersCalls.push({ firstTouch: args[6] as string, filters: (args[7] ?? {}) as AdminUsersFilters })
    return { data: h.usersLoading ? [] : h.users, isLoading: h.usersLoading && (args[4] as { ready?: boolean }).ready === true, refetch: () => undefined }
  },
  useAdminUser: () => ({ data: null, isLoading: false, refetch: () => undefined }),
  useAdminChangeRoleMutation: () => ({ mutateAsync: async () => undefined }),
}))
vi.mock("@/ee/hooks/queries/use-admin-access", () => ({ useAdminBlocks: () => ({ data: undefined }) }))
vi.mock("@/ee/components/admin/users-linkage/use-users-linkage", () => ({
  useUsersLinkage: (_ids: readonly string[], enabled: boolean) => {
    h.linkageOn.push(enabled)
    return { data: enabled ? h.linkage : undefined, isLoading: false }
  },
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
const numbers = vi.hoisted(() => ({
  riskCalls: [] as Array<{ search: string; from: string | null; to: string | null; source: string | null; page: number } | null>,
  risk: undefined as unknown,
  /** The rows are those of the filter before. */
  before: false,
}))
vi.mock("@/ee/components/admin/numbers/api", () => ({
  numbersOn: () => true,
  useAtRisk: (q: (typeof numbers.riskCalls)[number]) => {
    numbers.riskCalls.push(q)
    return { data: q ? numbers.risk : undefined, isLoading: false, error: null, isPlaceholderData: q !== null && numbers.before }
  },
  useSourcesValue: () => ({ data: undefined, isLoading: false, error: null }),
  useAmounts: () => ({ data: [], isLoading: false, error: null }),
  useSaveAmount: () => ({ isPending: false, error: null, mutateAsync: async () => ({}) }),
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

const ONE_CLUSTER: LinkageResponse = {
  unavailable: false, partial: false, summary: { clusters: 1, accounts: 2, withheld: 1, granted: 1 },
  clusters: [{ key: "c1c1c1c1c1c1", id: 1, size: 2, unresolved: 0, tier: "small", firstSeenAt: "2026-10-08T05:30:00.000Z", lastSeenAt: "2026-10-08T05:30:00.000Z", withheld: 1, granted: 1, keys: [{ axis: "device", token: "d1d1d1d1d1d1", count: 2 }] }],
  users: {},
}

const pageAt = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/admin/users" element={<AdminUsersPage />} />
      <Route path="/admin/users/:id" element={<DashboardStub />} />
    </Routes>
  </MemoryRouter>
)
const renderPage = (path = "/admin/users") => render(pageAt(path))

const lastUsersCall = () => h.usersCalls[h.usersCalls.length - 1]!
const lastMembersCall = () => h.membersCalls[h.membersCalls.length - 1]

beforeEach(() => {
  localStorage.setItem("nodaro-admin-users-view", "table")
  h.users = [makeUser(ALICE_ID, "alice@x.test"), makeUser(BOB_ID, "bob@x.test")]
  h.usersCalls.length = 0
  h.membersUnavailable = false
  h.usersLoading = false
  h.linkage = undefined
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
  const riskRow = {
    userId: BOB_ID, asOf: "2026-11-28", score: 38, stage: "active", risk: "high",
    reasons: [], mainReason: { rule: "payment", points: -30, text: { en: "Renewal payment failed", he: "תשלום החידוש נכשל" } },
    nextAction: { kind: "fix-payment", label: { en: "", he: "" } }, lastActiveOn: "2026-11-26", reachedAha: true, valueUsd: 100, netUsd: 120, source: "paid-search:google",
    email: "bob@x.test", fullName: null, tier: "pro", createdAt: "2026-06-01T00:00:00Z",
  }
  const lastRisk = () => numbers.riskCalls[numbers.riskCalls.length - 1]

  beforeEach(() => {
    numbers.riskCalls.length = 0
    numbers.before = false
    numbers.risk = { total: 212, rows: [riskRow], asOf: "2026-11-28" }
    h.usersPages.length = 0
    localStorage.setItem("nodaro-admin-numbers-language", "en")
  })

  it("is off until it is asked for", () => {
    renderPage()
    expect(screen.getByRole("button", { name: "At risk of leaving" })).toHaveAttribute("aria-pressed", "false")
    expect(lastRisk()).toBeNull()
    expect(screen.getByText("alice@x.test")).toBeInTheDocument()
  })

  it("turns the table into who may leave: health, the main reason, what they paid, and how many there are", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "At risk of leaving" }))
    expect(lastRisk()).toEqual({ search: "", from: null, to: null, source: null, page: 0, pageSize: 50 })
    expect(screen.getByRole("button", { name: "At risk of leaving, 212" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByText("alice@x.test")).toBeNull()
    const bob = screen.getByText("bob@x.test").closest("tr")!
    expect(within(bob).getByText("38")).toBeInTheDocument()
    expect(within(bob).getByText("high risk")).toBeInTheDocument()
    expect(within(bob).getByText("Renewal payment failed")).toBeInTheDocument()
    expect(within(bob).getByText("2 days ago")).toBeInTheDocument()
    expect(within(bob).getByText("$120.00")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /^At risk of leaving/ }))
    expect(screen.getByText("alice@x.test")).toBeInTheDocument()
  })

  it("takes the keyboard along where its button moves: the clusters' toolbar steps aside for the list, and comes back", async () => {
    const user = userEvent.setup()
    h.linkage = ONE_CLUSTER
    renderPage()
    const before = screen.getByRole("button", { name: "At risk of leaving" })
    expect(screen.getByText("Linked-account clusters")).toBeInTheDocument()
    await user.click(before)
    // Another button, in another place.
    expect(before).not.toBeInTheDocument()
    expect(screen.queryByText("Linked-account clusters")).toBeNull()
    const on = screen.getByRole("button", { name: "At risk of leaving, 212" })
    expect(on).toHaveFocus()
    await user.click(on)
    expect(on).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "At risk of leaving" })).toHaveFocus()
  })

  it("leaves the page where it is while the table behind it is read for the first time, and keeps the keyboard", async () => {
    const user = userEvent.setup()
    h.usersLoading = true
    const { rerender } = renderPage("/admin/users?risk=leaving")
    await user.click(screen.getByRole("button", { name: "At risk of leaving, 212" }))
    const button = screen.getByRole("button", { name: "At risk of leaving" })
    expect(button).toHaveFocus()
    expect(screen.getByRole("heading", { name: "Users" })).toBeInTheDocument()
    expect(screen.getByText("Loading…")).toBeInTheDocument()
    expect(screen.queryByText("No users found.")).toBeNull()
    // Then the rows and the clusters' toolbar come, and the button moves to it: the keyboard goes along.
    h.usersLoading = false
    h.linkage = ONE_CLUSTER
    rerender(pageAt("/admin/users?risk=leaving"))
    expect(screen.getByText("Linked-account clusters")).toBeInTheDocument()
    expect(button).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "At risk of leaving" })).toHaveFocus()
  })

  it("leaves the keyboard where it went since: a button that moves later does not take it", async () => {
    const user = userEvent.setup()
    h.usersLoading = true
    const { rerender } = renderPage("/admin/users?risk=leaving")
    await user.click(screen.getByRole("button", { name: "At risk of leaving, 212" }))
    // They press on the page itself, where there is nothing to press: the keyboard is nowhere.
    await user.click(screen.getByRole("heading", { name: "Users" }))
    ;(document.activeElement as HTMLElement | null)?.blur()
    h.usersLoading = false
    h.linkage = ONE_CLUSTER
    rerender(pageAt("/admin/users?risk=leaving"))
    expect(screen.getByText("Linked-account clusters")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "At risk of leaving" })).not.toHaveFocus()
  })

  it("leaves the page where it is also where the map is chosen instead of the list", async () => {
    const user = userEvent.setup()
    h.usersLoading = true
    renderPage("/admin/users?risk=leaving")
    await user.click(screen.getByRole("button", { name: "Map" }))
    expect(screen.getByRole("heading", { name: "Users" })).toBeInTheDocument()
    expect(screen.getByText("Loading…")).toBeInTheDocument()
  })

  it("is filtered by the source and the sign-up range as the table is, a page at a time", async () => {
    const user = userEvent.setup()
    renderPage("/admin/users?risk=leaving")
    await user.click(screen.getByRole("button", { name: /ChatGPT/ }))
    await user.click(screen.getByRole("button", { name: "7 days" }))
    expect(lastRisk()).toMatchObject({ source: "ai-assistant:chatgpt", from: expect.any(String), to: null, page: 0 })
    await user.click(screen.getByRole("button", { name: "Next" }))
    expect(numbers.riskCalls.some((q) => q?.page === 1)).toBe(true)
    // The table behind it is not read again for the list's pages.
    expect(h.usersPages.every((p) => p === 0)).toBe(true)
  })

  it("has no number on it, and its rows wait, while they are those of the filter before", () => {
    numbers.before = true
    renderPage("/admin/users?risk=leaving")
    expect(screen.getByRole("button", { name: "At risk of leaving" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByText(/212/)).toBeNull()
    expect(screen.getByText("bob@x.test").closest('[aria-busy="true"]')).not.toBeNull()
  })

  it("has the table behind it read nothing until it is off again", async () => {
    const user = userEvent.setup()
    renderPage("/admin/users?risk=leaving")
    expect(h.usersReady.at(-1)).toBe(false)
    expect(h.linkageOn.at(-1)).toBe(false)
    await user.click(screen.getByRole("button", { name: /^At risk of leaving/ }))
    expect(h.usersReady.at(-1)).toBe(true)
    expect(h.linkageOn.at(-1)).toBe(true)
  })

  it("has no number on it while nothing was counted", () => {
    numbers.risk = { total: 0, rows: [], asOf: null }
    renderPage("/admin/users?risk=leaving")
    expect(screen.getByRole("button", { name: "At risk of leaving" })).toHaveAttribute("aria-pressed", "true")
  })

  it("reads in Hebrew too", async () => {
    const user = userEvent.setup()
    renderPage("/admin/users?risk=leaving")
    await user.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByText("תשלום החידוש נכשל")).toBeInTheDocument()
    expect(screen.getByText("לפני יומיים")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "English" }))
    expect(screen.getByText("Renewal payment failed")).toBeInTheDocument()
  })

  it("opens an account's own page, from its link or anywhere in its row", async () => {
    const user = userEvent.setup()
    renderPage("/admin/users?risk=leaving")
    expect(screen.getByRole("link", { name: "bob@x.test" })).toHaveAttribute("href", `/admin/users/${BOB_ID}`)
    await user.click(screen.getByText("Renewal payment failed"))
    expect(screen.getByTestId("user-dashboard")).toHaveTextContent(BOB_ID)
  })

  it("opens the table's side when a link asks for it, and leaves the remembered view alone", () => {
    localStorage.setItem("nodaro-admin-users-view", "map")
    renderPage("/admin/users?risk=leaving")
    expect(screen.getByText("bob@x.test")).toBeInTheDocument()
    expect(localStorage.getItem("nodaro-admin-users-view")).toBe("map")
  })
})
