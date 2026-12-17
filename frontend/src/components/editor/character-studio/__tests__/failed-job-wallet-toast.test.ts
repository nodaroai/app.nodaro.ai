/**
 * A character studio job a deployment's external wallet declined says why and
 * offers its step; any other failure keeps its tile alone, with no toast, as
 * before. An awaited job's failure is told once, by its waiter's caller.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"

const mockToastError = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args) } }))
vi.mock("@/lib/api", () => ({ getJobStatusLean: vi.fn(), cancelJob: vi.fn().mockResolvedValue({ success: true }) }))

import { toast } from "sonner"
import { getJobStatusLean } from "@/lib/api"
import { tellWalletDeclinedJob } from "../failed-job-wallet-toast"
import { useCharacterStudioJobs } from "../use-character-studio-jobs"
import { tx } from "@/lib/i18n"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

const DECLINED = { kind: "credits", code: "external_wallet_denied" }
const HINT = { ...DECLINED, reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
const DENIED = "The shared wallet could not authorize this generation."

beforeEach(() => mockToastError.mockReset())

describe("tellWalletDeclinedJob", () => {
  it("tells the wallet's reason and offers its step under the failed job's line", () => {
    tellWalletDeclinedJob("0123456789abcdef", { errorHint: HINT })
    expect(mockToastError).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastError.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(title).toBe(tx("studio.genFailedId", { id: "01234567" }))
    expect(options.description).toBe(tx("apiErr.reason.walletDailyCap"))
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it.each([
    ["a decline that says nothing", { errorHint: DECLINED }],
    ["any other failure", { errorHint: { kind: "policy-block" } }],
    ["no hint", { errorHint: undefined }],
    ["an awaited job (its waiter's caller tells it)", { errorHint: HINT, awaited: true }],
  ])("%s: no toast here", (_what, failed) => {
    tellWalletDeclinedJob("0123456789abcdef", failed)
    expect(mockToastError).not.toHaveBeenCalled()
  })
})

describe("one declined job, one toast", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const failNext = () =>
    vi.mocked(getJobStatusLean).mockResolvedValueOnce({ id: "job-a", status: "failed", error_message: DENIED, error_hint: HINT, input_data: {}, created_at: new Date().toISOString() } as never)
  const tick = () =>
    act(async () => {
      vi.advanceTimersByTime(2000)
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    })
  const studio = () => renderHook(() => useCharacterStudioJobs(vi.fn(), (jobId, _type, failed) => tellWalletDeclinedJob(jobId, failed)))

  it("an awaited job (a motion's body angle): its caller's toast alone tells it", async () => {
    const { result } = studio()
    act(() => {
      void result.current.trackAndWait("job-a", "bodyAngles", "front").catch((e: unknown) => toast.error(e instanceof Error ? e.message : "failed", ...walletOfferToastArgs(e)))
    })
    failNext()
    await tick()
    expect(mockToastError).toHaveBeenCalledTimes(1)
    expect((mockToastError.mock.calls[0]![1] as { description?: string }).description).toBe(tx("apiErr.reason.walletDailyCap"))
  })

  it("a tracked job nobody awaits: the studio's callback tells it", async () => {
    const { result } = studio()
    act(() => {
      result.current.track("job-a", "expressions", "smile")
    })
    failNext()
    await tick()
    expect(mockToastError).toHaveBeenCalledTimes(1)
  })
})
