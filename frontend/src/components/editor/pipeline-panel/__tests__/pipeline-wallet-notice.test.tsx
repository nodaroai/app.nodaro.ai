/**
 * A pipeline step a deployment's external wallet declined, on the pipeline's
 * pages: the wallet's reason in the reader's words and its offer as a link.
 * A pipeline that names no refusal, or one the shared rules do not keep,
 * shows nothing, so its pages read exactly as before.
 */
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { PipelineWalletNotice } from "../pipeline-wallet-notice"

afterEach(cleanup)

const LINK = "https://wallet.example/plans"

describe("PipelineWalletNotice", () => {
  it("says the wallet's reason and offers its step as a link", () => {
    render(<PipelineWalletNotice refusal={{ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK }} />)
    expect(screen.getByText("You've reached your pay-as-you-go limit.")).toBeTruthy()
    const link = screen.getByRole("link", { name: /Turn on pay as you go/ })
    expect(link.getAttribute("href")).toBe(LINK)
  })

  it("an offer with an unsafe link says the reason without a link", () => {
    render(<PipelineWalletNotice refusal={{ reason: "daily_cap", offer: "upgrade", actionUrl: "javascript:alert(1)" }} />)
    expect(screen.getByText("You've reached today's limit. Try again tomorrow.")).toBeTruthy()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("nothing for a pipeline with no refusal, or one the shared rules do not keep", () => {
    render(<PipelineWalletNotice refusal={undefined} />)
    render(<PipelineWalletNotice refusal={{ reason: "made_up" }} />)
    render(<PipelineWalletNotice refusal="not_in_plan" />)
    expect(screen.queryByTestId("wallet-refusal-note")).toBeNull()
  })
})
