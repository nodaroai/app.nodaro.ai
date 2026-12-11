/**
 * A deployment that hides its provider details shows nobody, its admins
 * included, which provider ran a job, what it cost the platform, or the
 * provider's own words about a failure. Shown, an admin sees all three as before.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ isAdmin: true }) }))
vi.mock("@/lib/api", () => ({ deleteJob: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/ui/cached-image", () => ({ CachedImage: () => null }))
vi.mock("@/components/audio-player", () => ({ WaveformAudioPlayer: () => null }))

import { ExecutionDetailModal } from "../execution-detail-modal"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

const SENTENCE = "The model declined one of your pictures."
const WORDS = "prediction failed: NSFW content detected"

const failedJob = () => ({
  id: "job-1", status: "failed", progress: 0, input_data: { type: "generate-image" }, output_data: null,
  error_message: SENTENCE, error_detail: WORDS,
  created_at: "2026-11-10T10:00:00Z", started_at: "2026-11-10T10:00:01Z", completed_at: "2026-11-10T10:00:09Z",
  user_id: "u", credits: 10, job_type: "generate-image", provider: "replicate", provider_cost: 0.0123,
}) as never

describe("ExecutionDetailModal — provider details", () => {
  it("shows an admin the provider, the platform's cost and the provider's words while they are shown", () => {
    render(<ExecutionDetailModal job={failedJob()} open onClose={() => {}} showDollars />)
    expect(screen.getByText("generate-image (replicate)")).toBeTruthy()
    expect(screen.getByText("$0.012")).toBeTruthy()
    expect(screen.getByTestId("job-provider-words").textContent).toBe(WORDS)
  })

  it("shows an admin none of them where the deployment hides them", () => {
    standProviderDetailsHidden(true)
    render(<ExecutionDetailModal job={failedJob()} open onClose={() => {}} showDollars />)
    expect(screen.queryByText("generate-image (replicate)")).toBeNull()
    expect(screen.getAllByText("generate-image").length).toBeGreaterThan(0)
    expect(screen.queryByText("$0.012")).toBeNull()
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("job-provider-words")).toBeNull()
  })

  it("a failed node with no job of its own shows its sentence without the provider's words", () => {
    standProviderDetailsHidden(true)
    render(
      <ExecutionDetailModal
        job={null}
        open
        onClose={() => {}}
        showDollars={false}
        nodeInfo={{ nodeId: "sw", state: { status: "failed", nodeType: "sub-workflow", error: SENTENCE, errorDetail: WORDS } }}
      />,
    )
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("node-state-provider-words")).toBeNull()
  })
})

/** Opens the output's JSON tab and returns what it prints and what its copy button copies. */
function outputJson(marker: string): { readonly printed: string; readonly copied: () => string } {
  const writeText = vi.fn()
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
  const tabs = screen.getAllByRole("tab", { name: "JSON" })
  fireEvent.click(tabs[tabs.length - 1]!)
  const pre = [...document.querySelectorAll("pre")].find((el) => el.textContent?.includes(marker))
  if (!pre) throw new Error("the JSON view is not open")
  const copy = pre.parentElement?.querySelector("button")
  if (!copy) throw new Error("the JSON view has no copy button")
  return {
    printed: pre.textContent ?? "",
    copied: () => {
      fireEvent.click(copy)
      return String(writeText.mock.calls.at(-1)?.[0] ?? "")
    },
  }
}

const JOB_MARKER = '"id": "job-1"'

describe("ExecutionDetailModal — the JSON view and the cost", () => {
  it("prints and copies the job as it came while provider details are shown, the same text", () => {
    const job = failedJob()
    render(<ExecutionDetailModal job={job} open onClose={() => {}} showDollars />)
    const view = outputJson(JOB_MARKER)
    expect(view.printed).toBe(JSON.stringify(job, null, 2))
    expect(view.copied()).toBe(JSON.stringify(job, null, 2))
  })

  it("prints and copies the job without its provider, dollar costs or the provider's words where they are hidden", () => {
    standProviderDetailsHidden(true)
    const job = { ...(failedJob() as object), display_cost: 0.0148, cost: 0.0148 } as never
    render(<ExecutionDetailModal job={job} open onClose={() => {}} showDollars />)
    const view = outputJson(JOB_MARKER)
    for (const text of [view.printed, view.copied()]) {
      for (const key of ["provider", "provider_cost", "display_cost", "cost", "error_detail"]) {
        expect(text).not.toContain(`"${key}":`)
      }
      expect(text).not.toContain("replicate")
      expect(text).not.toContain(WORDS)
      expect(text).toContain(SENTENCE)
      expect(text).toContain('"credits": 10')
    }
    // No dollar figure anywhere in the modal.
    expect(document.body.textContent).not.toMatch(/\$\s?\d/)
  })

  it("a job answered without its costs and provider (as the server answers where they are hidden) renders without a dollar figure", () => {
    const answered = () => ({
      id: "job-1", status: "completed", progress: 100, input_data: { type: "generate-image" }, output_data: null,
      created_at: "2026-11-10T10:00:00Z", started_at: "2026-11-10T10:00:01Z", completed_at: "2026-11-10T10:00:09Z",
      user_id: "u", credits: 10, job_type: "generate-image",
    }) as never
    for (const hidden of [false, true]) {
      standProviderDetailsHidden(hidden)
      const job = answered()
      render(<ExecutionDetailModal job={job} open onClose={() => {}} showDollars />)
      expect(screen.getAllByText("generate-image").length).toBeGreaterThan(0)
      expect(document.body.textContent).not.toMatch(/\$\s?\d/)
      expect(outputJson(JOB_MARKER).printed).toBe(JSON.stringify(job, null, 2))
      cleanup()
    }
  })

  it("a failed node's JSON view leaves out the provider's words where they are hidden, and prints its state as it came otherwise", () => {
    const state = { status: "failed", nodeType: "sub-workflow", error: SENTENCE, errorDetail: WORDS }
    const nodeView = (hidden: boolean) => {
      standProviderDetailsHidden(hidden)
      render(<ExecutionDetailModal job={null} open onClose={() => {}} showDollars={false} nodeInfo={{ nodeId: "sw", state }} />)
      const view = outputJson('"status": "failed"')
      const result = { printed: view.printed, copied: view.copied() }
      cleanup()
      return result
    }
    const shown = nodeView(false)
    expect(shown.printed).toBe(JSON.stringify(state, null, 2))
    expect(shown.copied).toBe(JSON.stringify(state, null, 2))
    const hidden = nodeView(true)
    for (const text of [hidden.printed, hidden.copied]) {
      expect(text).not.toContain("errorDetail")
      expect(text).not.toContain(WORDS)
      expect(text).toContain(SENTENCE)
    }
  })
})
