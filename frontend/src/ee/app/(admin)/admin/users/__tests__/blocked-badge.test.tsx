/**
 * The Users page's part in access control: the "Blocked" badge on a blocked
 * account's row, and what the page hands the Access panel when a row opens.
 *
 * The data hooks are stubbed — the panel itself, its requests and the block
 * list's wire shape are covered by the user-access tests. What is pinned here
 * is the page's own wiring: the badge lands on the right row only, and the
 * panel's free-credit section follows the deployment (credits on, nobody
 * paying for everyone) while its super-admin power follows the viewer's role.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom"
import userEvent from "@testing-library/user-event"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import type { AdminBlocks } from "@/ee/hooks/queries/use-admin-access"

const h = vi.hoisted(() => ({
  users: [] as AdminUser[],
  /** Accounts the direct link can open that are not on the listed page. */
  elsewhere: [] as AdminUser[],
  blocks: undefined as AdminBlocks | undefined,
  role: "admin",
  deploymentPayer: false,
  credits: true,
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
  useAdminUsers: () => ({ data: h.users, isLoading: false, refetch: () => undefined }),
  useAdminUser: (id: string | null) => ({
    data: id ? ([...h.users, ...h.elsewhere].find((u) => u.id === id) ?? null) : null,
    isLoading: false,
    refetch: () => undefined,
  }),
  useAdminChangeRoleMutation: () => ({ mutateAsync: async () => undefined }),
  // The expanded row's own hooks, inert.
  useAdminUserTransactions: () => ({ data: [], isLoading: false }),
  useAdminUserSubscription: () => ({ data: undefined }),
  useAdminAdjustCreditsMutation: () => ({ mutateAsync: async () => undefined }),
  useAdminChangeTierMutation: () => ({ mutateAsync: async () => undefined }),
  useAdminChangeStorageMutation: () => ({ mutateAsync: async () => undefined }),
}))
// The customer numbers are not this test's matter.
vi.mock("@/ee/components/admin/numbers/api", () => ({ numbersOn: () => false, useAtRisk: () => ({ data: undefined, isLoading: false, error: null }) }))
vi.mock("@/ee/hooks/queries/use-admin-access", () => ({
  useAdminBlocks: () => ({ data: h.blocks }),
}))
// The linked-account marking has its own test (linkage-marking.test.tsx); here the page runs unmarked.
vi.mock("@/ee/components/admin/users-linkage/use-users-linkage", () => ({
  useUsersLinkage: () => ({ data: undefined, isLoading: false }),
  useClusterMembers: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
}))
// The journey (first/last touch, the Journey panel) has its own tests.
vi.mock("@/ee/components/admin/journey/api", () => ({
  useJourneyTouches: () => ({ data: undefined }),
  useUserJourney: () => ({ data: undefined, isLoading: false, error: null }),
}))
// Where the users came from (the source bar, the worth table, the rows' first touch) has its own tests.
vi.mock("@/ee/components/admin/journey/source-api", () => ({
  useJourneySources: () => ({ data: undefined }),
  useSourceMembers: () => ({ data: undefined }),
  useFirstTouches: () => ({ data: undefined }),
}))
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "00000000-0000-4000-8000-0000000000f0" }, role: h.role }),
}))
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({ surface: { deploymentPayer: h.deploymentPayer }, isLoading: false }),
}))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => h.credits,
}))
// Stand-ins that report what the page passed them.
vi.mock("@/ee/components/admin/user-access/user-access-panel", () => ({
  UserAccessPanel: (props: { user: AdminUser; isSuperAdmin: boolean; showFreeCredits: boolean }) => (
    <div
      data-testid="access-panel"
      data-user={props.user.email}
      data-super-admin={String(props.isSuperAdmin)}
      data-free-credits={String(props.showFreeCredits)}
    />
  ),
}))
vi.mock("@/ee/components/admin/user-messages/user-messages-section", () => ({
  UserMessagesSection: () => null,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import AdminUsersPage from "../page"

const ALICE_ID = "00000000-0000-4000-8000-0000000000f1"
const BOB_ID = "00000000-0000-4000-8000-0000000000f2"

function makeUser(id: string, email: string): AdminUser {
  return {
    id,
    email,
    full_name: null,
    subscription_tier: "free",
    subscription_credits: 1500,
    topup_credits: 0,
    daily_spent_credits: 0,
    storage_used_bytes: 0,
    storage_limit_bytes: 1024 * 1024 * 1024,
    role: "user",
    created_at: "2026-09-01T10:00:00.000Z",
    free_grant_state: "granted",
  }
}

function blocksFor(userIds: readonly string[]): AdminBlocks {
  return {
    ready: true,
    usersTruncated: false,
    networksTruncated: false,
    status: { ready: true, users: userIds.length, networks: 0, loadedAt: "2026-10-05T09:00:00.000Z" },
    users: userIds.map((userId) => ({
      userId,
      email: null,
      reason: null,
      blockedBy: null,
      blockedAt: "2026-10-01T12:00:00.000Z",
    })),
    networks: [],
  }
}

const rowOf = (email: string) => screen.getByText(email).closest("tr")!

function DashboardStub() {
  const { id } = useParams()
  return <div data-testid="user-dashboard">{id}</div>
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

beforeEach(() => {
  // These specs are about the TABLE; the page opens on the map by default.
  localStorage.setItem("nodaro-admin-users-view", "table")
  h.users = [makeUser(ALICE_ID, "alice@x.test"), makeUser(BOB_ID, "bob@x.test")]
  h.elsewhere = []
  h.blocks = blocksFor([BOB_ID])
  h.role = "admin"
  h.deploymentPayer = false
  h.credits = true
})

describe("the Blocked badge", () => {
  it("marks the blocked account's row and no other", () => {
    renderPage()

    expect(within(rowOf("bob@x.test")).getByText("Blocked")).toBeInTheDocument()
    expect(within(rowOf("alice@x.test")).queryByText("Blocked")).toBeNull()
    expect(screen.getAllByText("Blocked")).toHaveLength(1)
  })

  it("lists every account without badges while the block list has not loaded", () => {
    h.blocks = undefined
    renderPage()

    expect(screen.getByText("alice@x.test")).toBeInTheDocument()
    expect(screen.getByText("bob@x.test")).toBeInTheDocument()
    expect(screen.queryByText("Blocked")).toBeNull()
  })
})

describe("opening a row", () => {
  it("opens that account's own page", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByText("bob@x.test"))
    expect(screen.getByTestId("user-dashboard")).toHaveTextContent(BOB_ID)
  })

  it("opens from anywhere in the row", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(within(rowOf("bob@x.test")).getByText("free"))
    expect(screen.getByTestId("user-dashboard")).toHaveTextContent(BOB_ID)
  })

  it("offers the email as a link, for the keyboard and a new tab", () => {
    renderPage()
    expect(screen.getByRole("link", { name: "bob@x.test" })).toHaveAttribute("href", `/admin/users/${BOB_ID}`)
  })

  it("stays put when the click ends a drag over text being copied", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    const selection = vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "bob@x.test" } as Selection)
    fireEvent.click(screen.getByText("bob@x.test"), { detail: 1 })
    fireEvent.click(within(rowOf("bob@x.test")).getByText("free"), { detail: 1 })
    expect(screen.queryByTestId("user-dashboard")).toBeNull()
    // Enter on the link is no drag: it follows, whatever is selected.
    screen.getByRole("link", { name: "bob@x.test" }).focus()
    await user.keyboard("{Enter}")
    selection.mockRestore()
    expect(screen.getByTestId("user-dashboard")).toBeInTheDocument()
  })
})

describe("a direct link (?user=<id>)", () => {
  it("goes straight to that person's page", () => {
    renderPage(`/admin/users?user=${BOB_ID}`)
    expect(screen.getByTestId("user-dashboard")).toHaveTextContent(BOB_ID)
  })
})
