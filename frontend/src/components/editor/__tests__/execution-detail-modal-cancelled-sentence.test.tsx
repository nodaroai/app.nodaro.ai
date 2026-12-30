/**
 * The run details window of a cancelled run: one that had already stopped
 * responding when it was cancelled says so, and that its credits came back.
 * Every other cancelled run shows no output, as before.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { DEAD_RUN_RETURNED_MESSAGE } from "@nodaro/render-rules"
import { translate } from "@/lib/i18n"
import { useLocaleStore } from "@/lib/locale-store"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ isAdmin: false }) }))
vi.mock("@/lib/api", () => ({ deleteJob: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/ui/cached-image", () => ({ CachedImage: () => null }))
vi.mock("@/components/audio-player", () => ({ WaveformAudioPlayer: () => null }))

import { ExecutionDetailModal } from "../execution-detail-modal"

afterEach(() => {
  cleanup()
  useLocaleStore.getState().setLocale("en")
})

const NO_OUTPUT = "No output available"

const cancelledJob = (over: Record<string, unknown> = {}) => ({
  id: "job-1", status: "cancelled", progress: 0, input_data: {}, output_data: null, error_message: null,
  created_at: "2026-12-28T10:00:00Z", started_at: "2026-12-28T10:00:01Z", completed_at: null,
  user_id: "u", credits: 12, job_type: "llm-chat", ...over,
}) as never

const open = (job: never) => render(<ExecutionDetailModal job={job} open onClose={() => {}} showDollars={false} />)

describe("ExecutionDetailModal — a cancelled run", () => {
  it.each(["en", "he"] as const)("that had stopped responding: says so and that its credits came back, in place of 'no output' and not as a failure (%s)", (locale) => {
    useLocaleStore.getState().setLocale(locale)
    open(cancelledJob({ error_message: DEAD_RUN_RETURNED_MESSAGE }))
    expect(screen.getByText(translate(locale, "exec.deadRunReturned"))).toBeTruthy()
    expect(screen.queryByText(translate(locale, "exec.noOutput"))).toBeNull()
    expect(screen.queryByText(translate(locale, "run.jobFailed"))).toBeNull()
  })

  it.each([
    ["no sentence", null],
    ["an empty one", ""],
    ["words the server keeps for itself", "Superseded by orchestrator resume (stale in-flight attempt)"],
  ])("with %s: no output, as before", (_name, error_message) => {
    open(cancelledJob({ error_message }))
    expect(screen.getByText(NO_OUTPUT)).toBeTruthy()
    if (error_message) expect(screen.queryByText(error_message)).toBeNull()
  })

  it("a completed run without output is unchanged, whatever its row says", () => {
    open(cancelledJob({ status: "completed", error_message: DEAD_RUN_RETURNED_MESSAGE }))
    expect(screen.getByText(NO_OUTPUT)).toBeTruthy()
    expect(screen.queryByText(DEAD_RUN_RETURNED_MESSAGE)).toBeNull()
  })
})
