/**
 * The run details window, for a step a deployment's external wallet declined:
 * a failed job whose credits hint names the wallet's reason and offer, and a
 * failed node whose state carries the refusal. The window says the reason in
 * place of the sentence and offers the step as a link. A decline that says
 * nothing, and any other failure, read exactly as before, with no link.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ isAdmin: false }) }))
vi.mock("@/lib/api", () => ({ deleteJob: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/ui/cached-image", () => ({ CachedImage: () => null }))
vi.mock("@/components/audio-player", () => ({ WaveformAudioPlayer: () => null }))

import { ExecutionDetailModal } from "../execution-detail-modal"
import { tx } from "@/lib/i18n"

afterEach(cleanup)

const SENTENCE = "The shared wallet could not authorize this generation."
const LINK = "https://wallet.example/plans"

const failedJob = (over: Record<string, unknown> = {}) => ({
  id: "job-1", status: "failed", progress: 0, input_data: {}, output_data: null,
  error_message: SENTENCE,
  created_at: "2026-11-10T10:00:00Z", started_at: "2026-11-10T10:00:01Z", completed_at: "2026-11-10T10:00:09Z",
  user_id: "u", credits: 0, job_type: "generate-image", ...over,
}) as never

const failedNode = (over: Record<string, unknown>) => (
  <ExecutionDetailModal
    job={null}
    open
    onClose={() => {}}
    showDollars={false}
    nodeInfo={{ nodeId: "n", state: { status: "failed", nodeType: "generate-image", error: SENTENCE, ...over } as never }}
  />
)

describe("ExecutionDetailModal — a failed job's credits hint from a deployment's wallet", () => {
  it("says the wallet's reason in place of the sentence and offers its step", () => {
    const error_hint = { kind: "credits", code: "external_wallet_denied", reason: "not_in_plan", offer: "upgrade", actionUrl: LINK }
    render(<ExecutionDetailModal job={failedJob({ error_hint })} open onClose={() => {}} showDollars={false} />)
    expect(screen.getByText(tx("apiErr.reason.walletNotInPlan"))).toBeTruthy()
    expect(screen.queryByText(SENTENCE)).toBeNull()
    const link = screen.getByTestId("wallet-offer-link")
    expect(link.getAttribute("href")).toBe(LINK)
    expect(link.textContent).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it.each([
    ["a decline that says nothing", { error_hint: { kind: "credits", code: "external_wallet_denied" } }],
    ["another failure's hint", { error_hint: { kind: "credits", code: "insufficient_credits" } }],
    ["no hint", {}],
  ])("%s reads exactly as before: the sentence, no link", (_what, over) => {
    render(<ExecutionDetailModal job={failedJob(over)} open onClose={() => {}} showDollars={false} />)
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("wallet-offer-link")).toBeNull()
  })
})

describe("ExecutionDetailModal — a failed node a deployment's wallet declined", () => {
  it("says the wallet's reason in place of the sentence and offers its step", () => {
    render(failedNode({ errorCode: "external_wallet_denied", walletRefusal: { reason: "insufficient_funds", offer: "enable_payg", actionUrl: LINK } }))
    expect(screen.getByText(tx("apiErr.reason.walletInsufficientFunds"))).toBeTruthy()
    expect(screen.queryByText(SENTENCE)).toBeNull()
    expect(screen.getByTestId("wallet-offer-link").getAttribute("href")).toBe(LINK)
  })

  it.each([
    ["a decline that says nothing", { errorCode: "external_wallet_denied" }],
    ["a refusal beside another code", { errorCode: "insufficient_credits", walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: LINK } }],
    ["no code", {}],
  ])("%s reads exactly as before: the sentence, no link", (_what, over) => {
    render(failedNode(over))
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("wallet-offer-link")).toBeNull()
  })
})
