/**
 * The Video Director page, for a run a deployment's external wallet declined:
 * its start (the API's 402) or a step of its run (the job's credits hint). The
 * failure panel keeps its words, and says the wallet's reason under them with
 * its step as a link. A decline that says nothing, and any other failure, read
 * exactly as before, with no note.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

const mockRunVideoDirector = vi.fn()
const mockGetJobStatusLean = vi.fn()
vi.mock("@/lib/api", () => ({
  runVideoDirector: (...args: unknown[]) => mockRunVideoDirector(...args),
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
}))

import VideoDirectorPage from "../video-director-page"
import { tx } from "@/lib/i18n"

const SENTENCE = "The shared wallet could not authorize this generation."
const LINK = "https://wallet.example/plans"

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function generate(): Promise<void> {
  render(
    <MemoryRouter>
      <VideoDirectorPage />
    </MemoryRouter>,
  )
  fireEvent.change(screen.getByLabelText(tx("vd.brief")), { target: { value: "A short explainer about tides." } })
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: tx("vd.generate") }))
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2600)
  })
}

describe("Video Director — a step of its run a deployment's wallet declined (the job's credits hint)", () => {
  it("keeps the job's sentence, and says the wallet's reason with its step under it", async () => {
    mockRunVideoDirector.mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "failed",
      error_message: SENTENCE,
      error_hint: { kind: "credits", code: "external_wallet_denied", reason: "daily_cap", offer: "upgrade", actionUrl: LINK },
    })
    await generate()
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.getByTestId("wallet-refusal-note").textContent).toContain(tx("apiErr.reason.walletDailyCap"))
    const link = screen.getByTestId("wallet-offer-link")
    expect(link.getAttribute("href")).toBe(LINK)
    expect(link.textContent).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it.each([
    ["a decline that says nothing", { kind: "credits", code: "external_wallet_denied" }],
    ["no hint", undefined],
  ])("%s reads exactly as before: the job's sentence, no note", async (_what, hint) => {
    mockRunVideoDirector.mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: SENTENCE, ...(hint ? { error_hint: hint } : {}) })
    await generate()
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("wallet-refusal-note")).toBeNull()
  })
})

describe("Video Director — its start a deployment's wallet declined (the API's 402)", () => {
  it("keeps the refusal's sentence, and says the wallet's reason with its step under it", async () => {
    mockRunVideoDirector.mockRejectedValue(
      Object.assign(new Error(SENTENCE), { code: "external_wallet_denied", walletRefusal: { reason: "payg_cap", offer: "upgrade", actionUrl: LINK } }),
    )
    await generate()
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.getByTestId("wallet-refusal-note").textContent).toContain(tx("apiErr.reason.walletPaygCap"))
    expect(screen.getByTestId("wallet-offer-link").getAttribute("href")).toBe(LINK)
  })

  it.each([
    ["a decline that says nothing", Object.assign(new Error(SENTENCE), { code: "external_wallet_denied" })],
    ["any other refusal", new Error("Something went wrong")],
  ])("%s reads exactly as before: its words, no note", async (_what, failure) => {
    mockRunVideoDirector.mockRejectedValue(failure)
    await generate()
    expect(screen.getByText(failure.message)).toBeTruthy()
    expect(screen.queryByTestId("wallet-refusal-note")).toBeNull()
  })
})
