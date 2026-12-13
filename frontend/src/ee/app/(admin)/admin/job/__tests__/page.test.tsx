import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryRouter, RouterProvider } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/ee/hooks/queries/use-admin-job-page", () => ({
  useAdminJobPage: vi.fn(),
  useAdminChildJobs: vi.fn(),
}))
vi.mock("@/ee/hooks/queries/use-content-check", () => ({
  useJobContentChecks: vi.fn(),
  // The section's supplier names (the installed plugin's, else the neutral labels): none given here.
  useContentCheckSettings: () => ({ data: undefined }),
}))
// Whether the deployment hides its provider details (the server's HIDE_PROVIDER_DETAILS).
const deployment = vi.hoisted(() => ({ hidesProviderDetails: false }))
vi.mock("@/hooks/use-provider-details-hidden", () => ({ useProviderDetailsHidden: () => deployment.hidesProviderDetails }))
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({ surface: deployment.hidesProviderDetails ? { providerDetailsHidden: true } : {}, isLoading: false }),
}))
// The Cast Swap steps box reads its own route; nothing here is a Cast Swap run.
vi.mock("../../jobs/job-generation-details", () => ({
  JobGenerationDetails: () => null,
  JobRunSteps: () => null,
  JobSkippedSteps: () => null,
  JobStepOutputs: () => null,
}))

import { useAdminChildJobs, useAdminJobPage } from "@/ee/hooks/queries/use-admin-job-page"
import { useJobContentChecks } from "@/ee/hooks/queries/use-content-check"
import AdminJobPage from "../page"

const ID = "0b1c2d3e-0000-4000-8000-000000000001"

function job(over: Record<string, unknown> = {}) {
  return {
    id: ID, status: "completed", job_type: null, credits: 30, credit: null,
    provider: "kie", provider_cost: null, display_cost: null, error_message: null,
    input_data: { type: "generate-image", prompt: "a red fox in the snow" },
    output_data: { imageUrl: "https://cdn.test/fox.png", text: "the fox, rendered" },
    created_at: "2026-11-01T12:00:00Z", started_at: null, completed_at: null, user_id: "u1", user_email: "dana@x.test",
    workflow_id: null, workflow_name: "Unknown", workflow_execution_id: null, source: null, source_detail: null,
    source_app_name: null, workflow_project_id: null, provider_kind: null, provider_task_id: null,
    reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null,
    parent_job_id: null, child_count: 0, error_detail: null,
    ...over,
  }
}

function pageReturns(value: unknown) {
  vi.mocked(useAdminJobPage).mockReturnValue(value as ReturnType<typeof useAdminJobPage>)
}

function renderAt(url: string) {
  const router = createMemoryRouter([
    { path: "/admin/job/:id", element: <AdminJobPage /> },
    { path: "/admin/jobs", element: <p>jobs list</p> },
  ], { initialEntries: [url] })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

beforeEach(() => {
  deployment.hidesProviderDetails = false
  vi.mocked(useAdminChildJobs).mockReturnValue({ data: undefined, isError: false } as unknown as ReturnType<typeof useAdminChildJobs>)
  vi.mocked(useJobContentChecks).mockReturnValue({ data: { rows: [], sentTexts: [] }, isError: false } as unknown as ReturnType<typeof useJobContentChecks>)
})

/** A job check row, as the admin job page reads it. */
function checkRow(over: Record<string, unknown> = {}) {
  return {
    id: "c1", createdAt: "2026-11-01T12:00:05Z", hook: "request", supplier: "fal", model: "model-a", mode: "enforce",
    decision: "rewritten", severe: false, checkError: null, level: null, checkerVerdict: null,
    itemsChecked: 1, latencyMs: 900, skipReason: null, signals: null, review: null,
    ...over,
  }
}

function checksReturn(data: unknown) {
  vi.mocked(useJobContentChecks).mockReturnValue({ data, isError: false } as unknown as ReturnType<typeof useJobContentChecks>)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("AdminJobPage", () => {
  it("reads the job named in the address and shows its input and output together, rendered, without tabs", () => {
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(vi.mocked(useAdminJobPage)).toHaveBeenCalledWith(ID)
    expect(screen.getByText(ID)).toBeTruthy()
    const input = screen.getByRole("region", { name: "Input" })
    const output = screen.getByRole("region", { name: "Output" })
    expect(within(input).getByText("a red fox in the snow")).toBeTruthy()
    expect(within(output).getByText("the fox, rendered")).toBeTruthy()
    expect(within(output).getByRole("img").getAttribute("src")).toBe("https://cdn.test/fox.png")
    expect(screen.queryByRole("tablist")).toBeNull()
    expect(screen.getByText("dana@x.test")).toBeTruthy()
    // No child jobs: no child-jobs section, and none are read.
    expect(screen.queryByRole("region", { name: "Child jobs" })).toBeNull()
    expect(vi.mocked(useAdminChildJobs).mock.lastCall?.[1]).toBe(false)
  })

  it("shows the error in full beside the input and output", () => {
    pageReturns({ data: { kind: "found", job: job({ status: "failed", error_message: "provider said no" }) }, isError: false })
    renderAt(`/admin/job/${ID}`)
    const error = screen.getByRole("region", { name: "Error" })
    expect(within(error).getByText("provider said no")).toBeTruthy()
    // The provider said nothing about this one: the sentence stands alone, with no word of an unread job.
    expect(within(error).queryByText("Provider's words")).toBeNull()
    expect(within(error).queryByText("Couldn't load the provider's words.")).toBeNull()
  })

  it("shows the provider's own words about the failure under the platform's sentence", () => {
    const words = "Request blocked: The uploaded image may contain protected or restricted IP content."
    pageReturns({
      data: { kind: "found", job: job({ status: "failed", error_message: "The model declined one of your pictures.", error_detail: words }) },
      isError: false,
    })
    renderAt(`/admin/job/${ID}`)
    const error = screen.getByRole("region", { name: "Error" })
    const sentence = within(error).getByText("The model declined one of your pictures.")
    const said = within(error).getByText(words)
    expect(within(error).getByText("Provider's words")).toBeTruthy()
    // The sentence first: the words explain it.
    expect(sentence.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("a failed job the platform kept no sentence for still shows the provider's words; one that did not fail has no error", () => {
    pageReturns({ data: { kind: "found", job: job({ status: "failed", error_detail: "Internal Error" }) }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(within(screen.getByRole("region", { name: "Error" })).getByText("Internal Error")).toBeTruthy()
    cleanup()
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(screen.queryByRole("region", { name: "Error" })).toBeNull()
  })

  describe("where the deployment hides its provider details", () => {
    beforeEach(() => {
      deployment.hidesProviderDetails = true
    })

    it("shows the platform's sentence and never the provider's words, and no error for a job that kept only the words", () => {
      const words = "Request blocked: The uploaded image may contain protected or restricted IP content."
      pageReturns({
        data: { kind: "found", job: job({ status: "failed", error_message: "The model declined one of your pictures.", error_detail: words }) },
        isError: false,
      })
      renderAt(`/admin/job/${ID}`)
      const error = screen.getByRole("region", { name: "Error" })
      expect(within(error).getByText("The model declined one of your pictures.")).toBeTruthy()
      expect(within(error).queryByText("Provider's words")).toBeNull()
      expect(screen.queryByText(words)).toBeNull()
      cleanup()
      pageReturns({ data: { kind: "found", job: job({ status: "failed", error_detail: "Internal Error" }) }, isError: false })
      renderAt(`/admin/job/${ID}`)
      expect(screen.queryByRole("region", { name: "Error" })).toBeNull()
      expect(screen.queryByText("Internal Error")).toBeNull()
    })

    it("names no provider among the job's facts", () => {
      pageReturns({ data: { kind: "found", job: job({ provider_cost: 0.2, display_cost: 0.26 }) }, isError: false })
      renderAt(`/admin/job/${ID}`)
      expect(screen.getByText("dana@x.test")).toBeTruthy()
      expect(screen.queryByText("Provider")).toBeNull()
      expect(screen.queryByText("kie")).toBeNull()
      expect(screen.queryByText("Provider Cost")).toBeNull()
      expect(screen.queryByText("$0.2000")).toBeNull()
    })

    it("names no supplier among the job's content checks, and no other provider in the note on the text sent", () => {
      // A row as an older server would still send it: the page leaves the supplier out all the same.
      checksReturn({ rows: [checkRow()], sentTexts: [] })
      pageReturns({ data: { kind: "found", job: job() }, isError: false })
      renderAt(`/admin/job/${ID}`)
      const section = screen.getByRole("region", { name: "Content check" })
      expect(within(section).getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Time", "Hook", "Decision", "Level", "Checker verdict", "Signals", "Items checked", "Deciding item", "Took"])
      expect(within(section).queryByText("fal")).toBeNull()
      const sent = screen.getByRole("region", { name: "Text prepared to send" })
      expect(within(sent).getByText("Admins only. The request was prepared with these texts, and any send of it carries them. The job keeps the text its owner wrote (Input).")).toBeTruthy()
      expect(within(sent).queryByText(/provider/)).toBeNull()
    })

    it("reads a check the server sent without its supplier", () => {
      const { supplier: _supplier, ...bare } = checkRow({ decision: "pass" })
      checksReturn({ rows: [bare], sentTexts: [] })
      pageReturns({ data: { kind: "found", job: job() }, isError: false })
      renderAt(`/admin/job/${ID}`)
      expect(within(screen.getByRole("region", { name: "Content check" })).getByText("Pass")).toBeTruthy()
    })
  })

  it("names each content check's supplier, and the fallback in the note, where the deployment shows them", () => {
    checksReturn({ rows: [checkRow()], sentTexts: [] })
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    const section = screen.getByRole("region", { name: "Content check" })
    expect(within(section).getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Time", "Hook", "Supplier", "Decision", "Level", "Checker verdict", "Signals", "Items checked", "Deciding item", "Took"])
    expect(within(section).getByText("fal")).toBeTruthy()
    expect(within(screen.getByRole("region", { name: "Text prepared to send" })).getByText(/a fallback to another provider included/)).toBeTruthy()
  })

  it("names the provider among the job's facts where the deployment shows it", () => {
    pageReturns({ data: { kind: "found", job: job({ provider_cost: 0.2, display_cost: 0.26 }) }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(screen.getByText("Provider")).toBeTruthy()
    expect(screen.getByText("kie")).toBeTruthy()
    expect(screen.getByText("$0.2000")).toBeTruthy()
  })

  it("shows the job's content checks right after its error, for the page's own job only", () => {
    vi.mocked(useJobContentChecks).mockReturnValue({
      data: {
        rows: [{
          id: "c1", createdAt: "2026-11-01T12:00:05Z", hook: "request", supplier: "fal", model: "model-a", mode: "record",
          decision: "would_block", severe: false, checkError: null, level: "high", checkerVerdict: "block",
          itemsChecked: 2, latencyMs: 1500, skipReason: null, signals: { score: 0.82, band: "high" }, review: null,
        }, {
          id: "c2", createdAt: "2026-11-01T12:00:09Z", hook: "result", supplier: "fal", model: "model-a", mode: "record",
          decision: "skipped", severe: false, checkError: "timed_out", level: null, checkerVerdict: null,
          itemsChecked: null, latencyMs: null, skipReason: null, signals: null, review: null,
        }],
        sentTexts: [],
      },
      isError: false,
    } as unknown as ReturnType<typeof useJobContentChecks>)
    pageReturns({ data: { kind: "found", job: job({ status: "failed", error_message: "provider said no" }) }, isError: false })
    renderAt(`/admin/job/${ID}`)
    const section = screen.getByRole("region", { name: "Content check" })
    expect(within(section).getByText("Would block")).toBeTruthy()
    expect(within(section).getByText("1.5 s")).toBeTruthy()
    // The checker's signals, each a "key: value" chip; a check that could not answer says why.
    const signals = within(section).getByRole("list", { name: "Signals" })
    expect(within(signals).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["score: 0.82", "band: high"])
    expect(within(section).getByText("No answer: timed out")).toBeTruthy()
    const error = screen.getByRole("region", { name: "Error" })
    expect(error.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section.compareDocumentPosition(screen.getByRole("region", { name: "Input" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(vi.mocked(useJobContentChecks).mock.calls.every(([id]) => id === ID)).toBe(true)
  })

  it("says which item decided each of the job's content checks, and how items are counted", () => {
    checksReturn({
      rows: [
        checkRow({ decision: "blocked", itemsChecked: 5, decidingItem: { index: 3, kind: "video", role: "field_b" } }),
        checkRow({ id: "c2", decision: "blocked", decidingItem: { index: 1, kind: "text", role: null } }),
        checkRow({ id: "c3", decision: "blocked", decidingItem: { index: 4, kind: null, role: null } }),
        checkRow({ id: "c4", decision: "pass" }),
      ],
      sentTexts: [],
    })
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    const section = screen.getByRole("region", { name: "Content check" })
    const at = within(section).getAllByRole("columnheader").findIndex((th) => th.textContent === "Deciding item")
    const cells = [...section.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll("td")[at]!.textContent)
    expect(cells).toEqual(["Video, item 4field_b", "Text, item 2", "Item 5", "—"])
    expect(within(section).getByText(/^Deciding item: the item the check's record points at/)).toBeTruthy()
  })

  it("shows no note on deciding items for a job whose checks name none", () => {
    checksReturn({ rows: [checkRow()], sentTexts: [] })
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(within(screen.getByRole("region", { name: "Content check" })).queryByText(/^Deciding item: /)).toBeNull()
  })

  it("shows the text a rewritten request sent beside the job's own, marking what the check changed", () => {
    checksReturn({
      rows: [checkRow()],
      sentTexts: [{
        checkId: "c1",
        createdAt: "2026-11-01T12:00:05Z",
        texts: [
          { role: "prompt", text: "a calm fox in the snow", replaced: true, cut: false },
          { role: "negative_prompt", text: "blur", replaced: false, cut: true },
        ],
      }],
    })
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    const sent = screen.getByRole("region", { name: "Text prepared to send" })
    expect(within(sent).getByText("a calm fox in the snow")).toBeTruthy()
    expect(within(sent).getByText("Adjusted by the check")).toBeTruthy()
    expect(within(sent).getByText("Unchanged")).toBeTruthy()
    expect(within(sent).getByText("Cut to fit before it was kept")).toBeTruthy()
    expect(within(screen.getByRole("region", { name: "Content check" })).getByText("Rewritten")).toBeTruthy()
    // The job keeps what its owner wrote: the Input shows the owner's own text.
    expect(within(screen.getByRole("region", { name: "Input" })).getByText("a red fox in the snow")).toBeTruthy()
  })

  it("says when a rewritten request's text was not kept, or could not be read, and shows no box for a job with no rewrite", () => {
    checksReturn({ rows: [checkRow()], sentTexts: [] })
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(within(screen.getByRole("region", { name: "Text prepared to send" })).getByText("A request was prepared with its text adjusted, and its text was not kept.")).toBeTruthy()
    cleanup()
    checksReturn({ rows: [checkRow()], sentTexts: null })
    renderAt(`/admin/job/${ID}`)
    expect(within(screen.getByRole("region", { name: "Text prepared to send" })).getByText("The text prepared to send could not be read.")).toBeTruthy()
    cleanup()
    checksReturn({ rows: [checkRow({ decision: "pass" })], sentTexts: [] })
    renderAt(`/admin/job/${ID}`)
    expect(screen.getByRole("region", { name: "Content check" })).toBeTruthy()
    expect(screen.queryByRole("region", { name: "Text prepared to send" })).toBeNull()
  })

  it("has no content check section for a job that was never checked", () => {
    pageReturns({ data: { kind: "found", job: job() }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(screen.queryByRole("region", { name: "Content check" })).toBeNull()
  })

  it("says when there is no such job, and when it could not be read", () => {
    pageReturns({ data: { kind: "missing" }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(screen.getByText(/No job with the id/)).toBeTruthy()
    cleanup()
    pageReturns({ data: undefined, isError: true })
    renderAt(`/admin/job/${ID}`)
    expect(screen.getByText("Couldn't load the job. Try again.")).toBeTruthy()
  })

  it("links a step to the job it is a step of", () => {
    const parent = "9f8e7d6c-0000-4000-8000-000000000009"
    pageReturns({ data: { kind: "found", job: job({ parent_job_id: parent }) }, isError: false })
    renderAt(`/admin/job/${ID}`)
    expect(screen.getByRole("link", { name: parent.slice(0, 8) }).getAttribute("href")).toBe(`/admin/job/${parent}`)
  })

  describe("child jobs", () => {
    const CHILDREN = [
      job({ id: "c1000000-0000-4000-8000-000000000001", job_type: "image-to-image", depth: 1, parent_job_id: ID, input_data: { prompt: "the reference sheet" } }),
      job({ id: "c2000000-0000-4000-8000-000000000002", job_type: "image-to-image", depth: 2, parent_job_id: "c1000000-0000-4000-8000-000000000001", status: "failed" }),
      job({ id: "c3000000-0000-4000-8000-000000000003", job_type: "image-to-video", depth: 1, parent_job_id: ID }),
    ]

    it("offers the child jobs and turns them on in the address", () => {
      pageReturns({ data: { kind: "found", job: job({ child_count: 2 }) }, isError: false })
      const router = renderAt(`/admin/job/${ID}`)
      expect(screen.getByRole("heading", { name: "Child jobs (2 direct)" })).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: "Show child jobs" }))
      expect(router.state.location.search).toBe("?children=1")
      expect(vi.mocked(useAdminChildJobs).mock.lastCall).toEqual([ID, true])
    })

    it("with ?children=1, lists the flow in order and shows each step whole", () => {
      pageReturns({ data: { kind: "found", job: job({ child_count: 2 }) }, isError: false })
      vi.mocked(useAdminChildJobs).mockReturnValue({
        data: { jobs: CHILDREN, truncated: false },
        isError: false,
      } as unknown as ReturnType<typeof useAdminChildJobs>)
      renderAt(`/admin/job/${ID}?children=1`)
      expect(vi.mocked(useAdminChildJobs).mock.lastCall).toEqual([ID, true])
      const flow = screen.getByRole("list", { name: "Flow" })
      expect(within(flow).getAllByRole("listitem").map((li) => li.textContent?.match(/^\d+\./)?.[0])).toEqual(["1.", "2.", "3."])
      // Each step: its own page link, and its input rendered.
      for (const c of CHILDREN) {
        const card = document.getElementById(`job-${c.id}`)!
        expect(within(card).getByRole("link", { name: "Open the job page in a new tab" }).getAttribute("href")).toBe(`/admin/job/${c.id}`)
      }
      expect(within(document.getElementById(`job-${CHILDREN[0]!.id}`)!).getByText("the reference sheet")).toBeTruthy()
      expect(screen.getByRole("button", { name: "Hide child jobs" })).toBeTruthy()
    })

    it("a failed step shows the provider's own words about its failure, in its own card", () => {
      const words = "Internal Error"
      const steps = [
        CHILDREN[0]!,
        job({ ...CHILDREN[1]!, error_message: "The image model had a problem on its side.", error_detail: words }),
        CHILDREN[2]!,
      ]
      pageReturns({ data: { kind: "found", job: job({ child_count: 2 }) }, isError: false })
      vi.mocked(useAdminChildJobs).mockReturnValue({
        data: { jobs: steps, truncated: false },
        isError: false,
      } as unknown as ReturnType<typeof useAdminChildJobs>)
      renderAt(`/admin/job/${ID}?children=1`)
      // The run itself and the steps that went through have no error; the failed step has both texts.
      expect(screen.getAllByRole("region", { name: "Error" })).toHaveLength(1)
      const error = within(document.getElementById(`job-${steps[1]!.id}`)!).getByRole("region", { name: "Error" })
      expect(within(error).getByText("The image model had a problem on its side.")).toBeTruthy()
      expect(within(error).getByText("Provider's words")).toBeTruthy()
      expect(within(error).getByText(words)).toBeTruthy()
    })

    it("names the provider of each step where the deployment shows it, and of none where it hides it", () => {
      pageReturns({ data: { kind: "found", job: job({ child_count: 2 }) }, isError: false })
      vi.mocked(useAdminChildJobs).mockReturnValue({
        data: { jobs: CHILDREN, truncated: false },
        isError: false,
      } as unknown as ReturnType<typeof useAdminChildJobs>)
      renderAt(`/admin/job/${ID}?children=1`)
      for (const c of CHILDREN) expect(within(document.getElementById(`job-${c.id}`)!).getAllByText("kie").length).toBeGreaterThan(0)
      cleanup()
      deployment.hidesProviderDetails = true
      renderAt(`/admin/job/${ID}?children=1`)
      for (const c of CHILDREN) {
        const card = document.getElementById(`job-${c.id}`)!
        expect(within(card).queryByText("kie")).toBeNull()
        expect(within(card).queryByText("Provider")).toBeNull()
      }
    })

    it("says when the child jobs could not be read, or when the run lists more than the page shows", () => {
      pageReturns({ data: { kind: "found", job: job({ child_count: 2 }) }, isError: false })
      vi.mocked(useAdminChildJobs).mockReturnValue({ data: undefined, isError: true } as unknown as ReturnType<typeof useAdminChildJobs>)
      renderAt(`/admin/job/${ID}?children=1`)
      expect(screen.getByText("Couldn't load the child jobs. Try again.")).toBeTruthy()
      cleanup()
      vi.mocked(useAdminChildJobs).mockReturnValue({ data: { jobs: CHILDREN, truncated: true }, isError: false } as unknown as ReturnType<typeof useAdminChildJobs>)
      renderAt(`/admin/job/${ID}?children=1`)
      expect(screen.getByText(/more child jobs than the page lists/)).toBeTruthy()
    })
  })
})
