/**
 * A character studio job a deployment's external wallet declined says why and
 * offers its step; any other failure keeps its tile alone, with no toast, as
 * before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mockToastError = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args) } }))

import { tellWalletDeclinedJob } from "../failed-job-wallet-toast"
import { tx } from "@/lib/i18n"

const DECLINED = { kind: "credits", code: "external_wallet_denied" }

beforeEach(() => mockToastError.mockReset())

describe("tellWalletDeclinedJob", () => {
  it("tells the wallet's reason and offers its step under the failed job's line", () => {
    tellWalletDeclinedJob("0123456789abcdef", { errorHint: { ...DECLINED, reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } })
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
  ])("%s: no toast, the tile alone as before", (_what, failed) => {
    tellWalletDeclinedJob("0123456789abcdef", failed)
    expect(mockToastError).not.toHaveBeenCalled()
  })
})
