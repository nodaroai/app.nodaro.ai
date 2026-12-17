/**
 * A run history tooltip shows a failed node's sentence and, under it, the provider's own words.
 */
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"

import { translate } from "@/lib/i18n"
import { NodeStateErrorText } from "../node-state-error-text"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

const SENTENCE = "The model declined one of your pictures."
const WORDS = "Request blocked: The uploaded image may contain protected or restricted IP content."

describe("NodeStateErrorText", () => {
  it("shows the provider's words under the sentence", () => {
    render(<NodeStateErrorText state={{ error: SENTENCE, errorDetail: WORDS }} />)
    const sentence = screen.getByText(SENTENCE)
    const words = screen.getByTestId("node-state-provider-words")
    expect(words.textContent).toBe(WORDS)
    expect(sentence.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each([
    ["no words", {}],
    ["a null", { errorDetail: null }],
    ["an empty string", { errorDetail: "" }],
  ])("a failure with %s shows the sentence alone", (_name, over) => {
    render(<NodeStateErrorText state={{ error: SENTENCE, ...over }} />)
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("node-state-provider-words")).toBeNull()
  })

  it("a deployment that hides its provider details shows the sentence alone", () => {
    standProviderDetailsHidden(true)
    render(<NodeStateErrorText state={{ error: SENTENCE, errorDetail: WORDS }} />)
    expect(screen.getByText(SENTENCE)).toBeTruthy()
    expect(screen.queryByTestId("node-state-provider-words")).toBeNull()
  })
})

// A node a deployment's wallet declined giving a reason says the reason in the
// reader's words; a decline that gave none, or another failure, shows its
// sentence exactly as before. (The offer is the run's toast's: a tooltip holds no button.)
describe("NodeStateErrorText — a deployment wallet's decline", () => {
  const DECLINED = "Your organization's wallet declined this run."

  it("says the wallet's reason in place of the sentence", () => {
    render(<NodeStateErrorText state={{ error: DECLINED, errorCode: "external_wallet_denied", walletRefusal: { reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } }} />)
    expect(screen.getByText(translate("en", "apiErr.reason.walletNotInPlan"))).toBeTruthy()
    expect(screen.queryByText(DECLINED)).toBeNull()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it.each([
    ["a decline with no reason", { errorCode: "external_wallet_denied", walletRefusal: { offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } }],
    ["a decline that said nothing", { errorCode: "external_wallet_denied" }],
    ["another failure", { errorCode: "insufficient_credits", walletRefusal: { reason: "not_in_plan" } }],
  ])("%s: the sentence, as before", (_label, over) => {
    render(<NodeStateErrorText state={{ error: DECLINED, ...over }} />)
    expect(screen.getByText(DECLINED)).toBeTruthy()
  })
})
