/**
 * A list run's per-item results, for an item a deployment's external wallet
 * declined: its empty row says the wallet's reason in place of "Failed". A
 * row the wallet did not decline, and a run with no refusal at all, read
 * exactly as before.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"

vi.mock("@/components/ui/cached-image", () => ({ CachedImage: () => null }))
vi.mock("@/components/audio-player", () => ({ WaveformAudioPlayer: () => null }))

import { IterationResultsPanel } from "../iteration-results-panel"

afterEach(cleanup)

const open = (row: number) => fireEvent.click(screen.getByText(`#${row}`))

describe("an item the wallet declined", () => {
  it("its empty row says the wallet's reason; another failed row still says Failed", () => {
    render(
      <IterationResultsPanel
        nodeId="n"
        nodeType="llm-chat"
        listResults={["first answer", "", ""]}
        listInputs={["one", "two", "three"]}
        walletRefusals={[null, { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/plans" }, null]}
      />,
    )
    open(2)
    expect(screen.getByText("You've reached today's limit. Try again tomorrow.")).toBeTruthy()
    open(3)
    expect(screen.getByText("Failed")).toBeTruthy()
  })

  it("a run with no refusal reads exactly as before", () => {
    render(<IterationResultsPanel nodeId="n" nodeType="llm-chat" listResults={["first answer", ""]} listInputs={["one", "two"]} />)
    open(2)
    expect(screen.getByText("Failed")).toBeTruthy()
  })

  it("a stored refusal the shared rules do not keep says nothing new", () => {
    render(<IterationResultsPanel nodeId="n" nodeType="llm-chat" listResults={[""]} listInputs={["one"]} walletRefusals={[{ reason: "made_up" }]} />)
    open(1)
    expect(screen.getByText("Failed")).toBeTruthy()
  })
})
