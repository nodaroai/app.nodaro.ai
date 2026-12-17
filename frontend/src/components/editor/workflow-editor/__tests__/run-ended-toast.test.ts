// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest"

const mockToastSuccess = vi.fn()
const mockToastInfo = vi.fn()
const mockToastError = vi.fn()
vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))
vi.mock("@/lib/i18n", () => ({
  tx: (key: string, vars?: Record<string, string | number>) => (vars ? `${key}:${JSON.stringify(vars)}` : key),
}))
// The use-case label lookup reads the locale store, which reads the browser's storage at load.
vi.mock("@/lib/use-case-request-body", () => ({ usecaseLabelVars: (type: string) => ({ label: type }) }))

import { toastBackendRunCompleted, toastBackendRunFailed } from "../run-ended-toast"

/**
 * The end-of-run toast for a backend run that completed: "nothing new" with
 * the skipped count when the run skipped a node for want of input, the plain
 * success otherwise — one rule (`executionOutcome`) for the three places a
 * run's end reaches the editor.
 */
describe("toastBackendRunCompleted", () => {
  beforeEach(() => {
    mockToastSuccess.mockClear()
    mockToastInfo.mockClear()
  })

  it("a run that skipped nodes for want of input says so, with the count", () => {
    toastBackendRunCompleted({
      feed: { status: "completed" },
      llm: { status: "skipped", skipReason: "empty_input" },
      tts: { status: "skipped", skipReason: "empty_input" },
    })
    expect(mockToastSuccess).not.toHaveBeenCalled()
    expect(mockToastInfo).toHaveBeenCalledWith("run.backendNothingNew", { description: 'run.backendNothingNewDesc:{"n":2}' })
  })

  it("one skipped node takes the singular", () => {
    toastBackendRunCompleted({ llm: { status: "skipped", skipReason: "empty_input" } })
    expect(mockToastInfo).toHaveBeenCalledWith("run.backendNothingNew", { description: "run.backendNothingNewDescOne" })
  })

  it("a run whose only skips are router gates is a plain success, as is an empty or missing state map", () => {
    toastBackendRunCompleted({ a: { status: "completed" }, b: { status: "skipped" } })
    toastBackendRunCompleted(undefined)
    expect(mockToastInfo).not.toHaveBeenCalled()
    expect(mockToastSuccess).toHaveBeenCalledTimes(2)
    expect(mockToastSuccess).toHaveBeenCalledWith("run.backendCompleted")
  })

  it("a run that stopped at UGC Creator for the pick says so, never 'completed'", () => {
    toastBackendRunCompleted({ creator: { status: "completed", output: { ugcCandidates: [{}, {}] } }, clips: { status: "skipped" } } as never)
    expect(mockToastInfo).toHaveBeenCalledWith("run.ugcPickCreator", { description: "run.ugcPickCreatorDesc" })
    expect(mockToastSuccess).not.toHaveBeenCalled()
  })

  it("a creator handed on (one option) ends as a plain success", () => {
    toastBackendRunCompleted({ creator: { status: "completed", output: { ugcOutputs: { creator: "{}" } } } } as never)
    expect(mockToastSuccess).toHaveBeenCalledWith("run.backendCompleted")
    expect(mockToastInfo).not.toHaveBeenCalled()
  })
})

/** A run that failed: the toast carries the one action that continues it from where it stopped. */
describe("toastBackendRunFailed", () => {
  beforeEach(() => mockToastError.mockClear())

  it("offers Continue from failed, which continues that run", () => {
    const continueFailedRun = vi.fn()
    toastBackendRunFailed("exec-1", "boom", continueFailedRun)
    const [title, opts] = mockToastError.mock.calls[0]!
    expect(title).toBe("run.backendFailed")
    expect(opts.description).toBe("boom")
    expect(opts.action.label).toBe("continueFailed.action")
    opts.action.onClick()
    expect(continueFailedRun).toHaveBeenCalledWith("exec-1")
  })

  it("with no way to continue (a read-only canvas), the toast is as it was", () => {
    toastBackendRunFailed("exec-1", "boom", undefined)
    expect(mockToastError).toHaveBeenCalledWith("run.backendFailed", { description: "boom" })
  })
})

/** A run a deployment's wallet stopped: the reason's words, and its offer's button once per run. */
describe("toastBackendRunFailed — a run a deployment's wallet stopped", () => {
  beforeEach(() => mockToastError.mockClear())
  const LINK = "https://wallet.example.test/plans"
  const message = "Node execution failed: img: Credit reservation failed for generate-image: The shared wallet could not authorize this generation."
  const states = (walletRefusal?: Record<string, unknown>) => ({
    img: { status: "failed", error: "x", errorCode: "external_wallet_denied", ...(walletRefusal ? { walletRefusal } : {}) },
  })

  it("says the wallet's reason and offers its step, with Continue beside it", () => {
    const continueFailedRun = vi.fn()
    toastBackendRunFailed("exec-w1", message, continueFailedRun, states({ reason: "daily_cap", offer: "upgrade", actionUrl: LINK }))
    const [title, opts] = mockToastError.mock.calls[0]!
    expect(title).toBe("run.backendFailed")
    expect(opts.description).toBe("apiErr.reason.walletDailyCap")
    expect(opts.duration).toBe(12_000)
    expect(opts.action.label).toBe("apiErr.walletOffer.upgrade")
    expect(opts.cancel.label).toBe("continueFailed.action")
    opts.cancel.onClick()
    expect(continueFailedRun).toHaveBeenCalledWith("exec-w1")
  })

  it("offers the step once per run: told again, the run has only its Continue", () => {
    const continueFailedRun = vi.fn()
    toastBackendRunFailed("exec-w2", message, continueFailedRun, states({ offer: "enable_payg", actionUrl: LINK }))
    toastBackendRunFailed("exec-w2", message, continueFailedRun, states({ offer: "enable_payg", actionUrl: LINK }))
    expect(mockToastError.mock.calls[0]![1].action.label).toBe("apiErr.walletOffer.enablePayg")
    const again = mockToastError.mock.calls[1]![1]
    expect(again.action.label).toBe("continueFailed.action")
    expect(again).not.toHaveProperty("cancel")
  })

  it("an offer on a read-only canvas: the button alone", () => {
    toastBackendRunFailed("exec-w3", message, undefined, states({ offer: "upgrade", actionUrl: LINK }))
    const opts = mockToastError.mock.calls[0]![1]
    expect(opts.action.label).toBe("apiErr.walletOffer.upgrade")
    expect(opts).not.toHaveProperty("cancel")
  })

  it.each([
    ["a decline that said nothing", states()],
    ["a reason and offer named after object members", states({ reason: "constructor", offer: "__proto__", actionUrl: LINK })],
    ["no node states", undefined],
  ])("%s: the toast is exactly as before", (_name, nodeStates) => {
    const continueFailedRun = vi.fn()
    toastBackendRunFailed("exec-w4", "boom", continueFailedRun, nodeStates)
    const [title, opts] = mockToastError.mock.calls[0]!
    expect(title).toBe("run.backendFailed")
    expect(Object.keys(opts).sort()).toEqual(["action", "description", "duration"])
    expect(opts).toMatchObject({ description: "boom", duration: 12_000, action: { label: "continueFailed.action" } })
    toastBackendRunFailed("exec-w4", "boom", undefined, nodeStates)
    expect(mockToastError).toHaveBeenLastCalledWith("run.backendFailed", { description: "boom" })
  })
})
