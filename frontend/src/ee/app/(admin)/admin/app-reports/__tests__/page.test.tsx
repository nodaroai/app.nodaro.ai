/**
 * Admin → App Reports where the deployment hides its provider details: a
 * report names no provider of its job, on the page or in the export, and its
 * payload is shown without the provider's keys and words. Elsewhere it is
 * shown whole, as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const h = vi.hoisted(() => ({ hidden: false, download: vi.fn() }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => h.hidden }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasAdmin: () => true }))
vi.mock("@/ee/hooks/queries/use-admin-queries", () => ({
  useAdminAppReports: vi.fn(),
  usePatchAppReportMutation: () => ({ mutate: vi.fn(), isPending: false }),
  fetchAdminAppReportsPage: vi.fn(),
}))
vi.mock("@/ee/hooks/queries/use-admin-user-lookup", () => ({
  useAdminAccounts: () => ({ data: [], isSuccess: true, isError: false }),
  useAdminUserSearch: () => ({ data: [], isFetching: false }),
  useDebouncedValue: <T,>(v: T) => v,
}))
vi.mock("@/ee/lib/admin-export", async (orig) => ({
  ...(await orig<typeof import("@/ee/lib/admin-export")>()),
  downloadMarkdown: h.download,
}))

import { fetchAdminAppReportsPage, useAdminAppReports, type AppReport } from "@/ee/hooks/queries/use-admin-queries"
import AdminAppReportsPage from "../page"
import { reportsMarkdown, shownPayload } from "../reports-markdown"

const WORDS = "Upstream said: blocked by the safety system."

const REPORT: AppReport = {
  id: "r1",
  app_slug: null,
  node: "generate-image",
  kind: "provider-rejection",
  severity: "warning",
  title: "A generation was rejected by the provider's content filter",
  payload: { model: "model-a", provider: "kie", providerKind: "kie-market", errorDetail: WORDS, prompt: "a fox" },
  user_id: "u1",
  user_email: "dana@x.test",
  job_id: "j1",
  job: {
    status: "failed",
    model_identifier: "model-a",
    provider: "kie",
    error_message: "The model declined the request.",
    source: "web",
    source_detail: null,
    workflow_execution_id: null,
    execution_trigger: null,
    mcp_client: null,
    app_slug: null,
  },
  execution_id: null,
  execution: null,
  status: "new",
  created_at: "2026-12-01T10:00:00.000Z",
}

beforeEach(() => {
  h.hidden = false
  h.download.mockReset()
  vi.mocked(useAdminAppReports).mockReturnValue({
    data: { data: [REPORT], total: 1 },
    isLoading: false,
  } as unknown as ReturnType<typeof useAdminAppReports>)
  vi.mocked(fetchAdminAppReportsPage).mockResolvedValue({ data: [REPORT], total: 1 })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("shownPayload", () => {
  it("keeps the payload whole where the provider details are shown", () => {
    expect(shownPayload(REPORT.payload, false)).toBe(REPORT.payload)
  })

  it("leaves out the provider, its kind and its words where they are hidden, and changes nothing it was given", () => {
    const before = { ...REPORT.payload }
    expect(shownPayload(REPORT.payload, true)).toEqual({ model: "model-a", prompt: "a fox" })
    expect(REPORT.payload).toEqual(before)
  })

  it("passes a missing payload through", () => {
    expect(shownPayload(null, true)).toBeNull()
  })
})

describe("reportsMarkdown", () => {
  it("writes the payload whole, and says it holds provider errors, where they are shown", () => {
    const md = reportsMarkdown([REPORT], 1, {}, false)
    expect(md).toContain('"provider": "kie"')
    expect(md).toContain(WORDS)
    expect(md).toContain("provider errors")
  })

  it("writes no provider, kind or words where they are hidden", () => {
    const md = reportsMarkdown([REPORT], 1, {}, true)
    expect(md).not.toContain("kie")
    expect(md).not.toContain(WORDS)
    expect(md).not.toContain("provider errors")
    expect(md).toContain('"prompt": "a fox"')
    expect(md).toContain("Job error: The model declined the request.")
  })
})

function openReport() {
  render(<AdminAppReportsPage />)
  fireEvent.click(screen.getByText(REPORT.title))
}

describe("AdminAppReportsPage", () => {
  it("names the job's provider and shows the whole payload where provider details are shown", () => {
    openReport()
    expect(screen.getByText("Provider:")).toBeTruthy()
    expect(screen.getByText(/"providerKind": "kie-market"/)).toBeTruthy()
    expect(screen.getByText(new RegExp(WORDS))).toBeTruthy()
  })

  it("names no provider and shows the payload without its keys where they are hidden", () => {
    h.hidden = true
    openReport()
    expect(screen.queryByText("Provider:")).toBeNull()
    expect(screen.queryByText(/kie/)).toBeNull()
    expect(screen.queryByText(new RegExp(WORDS))).toBeNull()
    expect(screen.getByText(/"prompt": "a fox"/)).toBeTruthy()
    expect(screen.getByText("The model declined the request.")).toBeTruthy()
  })

  it("exports no provider where they are hidden", async () => {
    h.hidden = true
    render(<AdminAppReportsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Export \.md/ }))
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1))
    const [, content] = h.download.mock.calls[0]! as [string, string]
    expect(content).not.toContain("kie")
    expect(content).not.toContain(WORDS)
  })
})
