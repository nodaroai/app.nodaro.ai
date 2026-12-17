/**
 * The fork confirmation shows a failed fork's message as it always did. When
 * a deployment's external wallet declined the call, its reason and its offer
 * are told beside that message; any other failure shows the message alone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

const forkPipeline = vi.fn()
vi.mock("@/lib/pipelines-api", () => ({ pipelinesApi: { forkPipeline: (...args: unknown[]) => forkPipeline(...args) } }))

import { ForkButton } from "../fork-button"

const DENIED = "The shared wallet could not authorize this generation."

async function failFork(err: unknown) {
  forkPipeline.mockRejectedValueOnce(err)
  render(<ForkButton pipelineId="p1" pipelineStatus="running" />)
  await userEvent.click(screen.getByTestId("fork-pipeline-trigger"))
  await userEvent.click(screen.getByTestId("fork-pipeline-confirm"))
  return screen.getByTestId("fork-pipeline-dialog")
}

beforeEach(() => {
  forkPipeline.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})

describe("ForkButton — a failed fork", () => {
  it("a decline the wallet explained: the message stays, the reason and the offer are told beside it", async () => {
    const dialog = await failFork(
      Object.assign(new Error(DENIED), { code: "external_wallet_denied", walletRefusal: { reason: "insufficient_funds", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } }),
    )
    expect(await within(dialog).findByText(DENIED)).toBeInTheDocument()
    const note = within(dialog).getByTestId("wallet-refusal-note")
    expect(note).toHaveTextContent("Your balance is too low for this creation.")
    expect(within(note).getByTestId("wallet-offer-link")).toHaveAttribute("href", "https://wallet.example.test/plans")
  })

  it("any other failure shows its message alone, as before", async () => {
    const dialog = await failFork(new Error("Pipeline is busy"))
    expect(await within(dialog).findByText("Pipeline is busy")).toBeInTheDocument()
    expect(within(dialog).queryByTestId("wallet-refusal-note")).toBeNull()
  })
})
