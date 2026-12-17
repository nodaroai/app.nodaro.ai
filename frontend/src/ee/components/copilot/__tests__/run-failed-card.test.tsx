/**
 * The Copilot's failed-run card: a run a deployment's wallet stopped carries
 * the wallet's offered step beside "Fix it" (its reason is the card's message,
 * `runFailureText`); a run that failed otherwise looks exactly as before.
 */
import { describe, expect, it, vi, afterEach } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { translate } from "@/lib/i18n"
import { RunFailedCard } from "../copilot-cards"

afterEach(cleanup)

const card = (walletRefusal?: Record<string, string>) =>
  render(<RunFailedCard credits={12} failedStep={2} message="Out of today's credits" onFix={vi.fn()} {...(walletRefusal ? { walletRefusal: walletRefusal as never } : {})} />)

describe("RunFailedCard", () => {
  it("offers the wallet's step beside Fix it, as a link to the wallet's own address", () => {
    card({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" })
    const link = screen.getByRole("link", { name: translate("en", "apiErr.walletOffer.upgrade") })
    expect(link.getAttribute("href")).toBe("https://wallet.example.test/plans")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(screen.getByText("Out of today's credits")).toBeTruthy()
  })

  it.each([
    ["no refusal", undefined],
    ["a reason with no offer", { reason: "daily_cap" }],
  ])("%s: no link, as before", (_label, refusal) => {
    card(refusal)
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.getByText("Out of today's credits")).toBeTruthy()
  })
})
