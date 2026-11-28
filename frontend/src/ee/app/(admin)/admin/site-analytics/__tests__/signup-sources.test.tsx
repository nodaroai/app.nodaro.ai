import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import type { SignupRange, SourcesResponse } from "@/ee/components/admin/journey/source-api"

const h = vi.hoisted(() => ({
  payer: false,
  ranges: [] as SignupRange[],
  data: undefined as SourcesResponse | undefined,
}))

vi.mock("@/ee/components/admin/journey/source-api", () => ({
  useJourneySources: (range: SignupRange, enabled: boolean) => {
    if (enabled) h.ranges.push(range)
    return { data: enabled ? h.data : undefined }
  },
}))
vi.mock("../../users/user-admin-helpers", () => ({
  useDeploymentPayerMode: () => ({ payerMode: h.payer, ready: true }),
}))
vi.mock("../../users/source-bar", () => ({
  SourceBar: ({ onSelect }: { onSelect: (key: string | null) => void }) => (
    <button type="button" onClick={() => onSelect("ai-assistant:chatgpt")}>
      ChatGPT
    </button>
  ),
}))

import { SignupSourcesSection, usersBySourcePath } from "../signup-sources-section"

function UsersStub() {
  const { search } = useLocation()
  return <div data-testid="users">{search}</div>
}

function renderSection(days: 7 | 28 | 90 = 28) {
  return render(
    <MemoryRouter initialEntries={["/admin/site-analytics"]}>
      <Routes>
        <Route path="/admin/site-analytics" element={<SignupSourcesSection days={days} />} />
        <Route path="/admin/users" element={<UsersStub />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  h.payer = false
  h.ranges = []
  h.data = undefined
})

describe("usersBySourcePath", () => {
  it("names the source and the start, and nothing when there is neither", () => {
    expect(usersBySourcePath({ from: "2026-11-01T00:00:00.000Z", to: null }, "unassigned:facebook ads")).toBe(
      "/admin/users?source=unassigned%3Afacebook+ads&from=2026-11-01T00%3A00%3A00.000Z",
    )
    expect(usersBySourcePath({ from: null, to: null }, null)).toBe("/admin/users")
  })
})

describe("Sign-ups by source", () => {
  it("counts the sign-ups of the chosen period", () => {
    const before = Date.now()
    renderSection(7)
    expect(screen.getByRole("heading", { name: "Sign-ups by source" })).toBeInTheDocument()
    const from = Date.parse(h.ranges[0]!.from!)
    expect(before - from).toBeGreaterThanOrEqual(7 * 86_400_000 - 1000)
    expect(before - from).toBeLessThan(7 * 86_400_000 + 1000)
  })

  it("opens the Users table on the picked source, from the same start", async () => {
    const user = userEvent.setup()
    renderSection()
    await user.click(screen.getByRole("button", { name: "ChatGPT" }))
    const search = new URLSearchParams(screen.getByTestId("users").textContent ?? "")
    expect(search.get("source")).toBe("ai-assistant:chatgpt")
    expect(search.get("from")).toBe(h.ranges[0]!.from)
  })

  it("is not shown where one account pays for everyone", () => {
    h.payer = true
    renderSection()
    expect(screen.queryByRole("heading", { name: "Sign-ups by source" })).toBeNull()
    expect(h.ranges).toHaveLength(0)
  })
})
