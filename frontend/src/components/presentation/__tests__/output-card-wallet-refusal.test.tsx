/**
 * An app output card whose node a deployment's wallet declined says the
 * wallet's reason where it said "generation failed"; a decline that gave no
 * reason, or another failure, says exactly what it said before.
 */
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { translate } from "@/lib/i18n"
import { OutputCard } from "../output-card"

afterEach(cleanup)

const card = (over: Record<string, unknown>) => (
  <OutputCard nodeId="n1" nodeType="llm-chat" label="Answer" outputType="text" status="failed" {...over} />
)

describe("a failed app output card", () => {
  it("says the wallet's reason in place of generation failed", () => {
    render(card({ walletRefusal: { reason: "insufficient_funds", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } }))
    expect(screen.getByText(translate("en", "apiErr.reason.walletInsufficientFunds"))).toBeTruthy()
    expect(screen.queryByText(translate("en", "present.generationFailed"))).toBeNull()
    // The offer is the run's, made once for the run (RunWalletNotice).
    expect(screen.queryByRole("link")).toBeNull()
  })

  it.each([
    ["no refusal", {}],
    ["an offer with no reason", { walletRefusal: { offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } }],
  ])("%s: generation failed, as before", (_label, over) => {
    render(card(over))
    expect(screen.getByText(translate("en", "present.generationFailed"))).toBeTruthy()
  })

  it("a card still waiting never says the reason", () => {
    render(card({ status: "waiting", walletRefusal: { reason: "daily_cap" } }))
    expect(screen.queryByText(translate("en", "apiErr.reason.walletDailyCap"))).toBeNull()
  })
})
