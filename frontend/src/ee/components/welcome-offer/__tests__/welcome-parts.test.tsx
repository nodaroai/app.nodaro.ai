import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { WelcomePartsAsk } from "../welcome-parts"
import type { WelcomeParts } from "../welcome-offer-api"

const BOTH: WelcomeParts = { email: { credits: 150, granted: false }, measurement: { credits: 150, granted: false } }
const COOKIES_DONE: WelcomeParts = { ...BOTH, measurement: { credits: 150, granted: true } }
const onClaim = vi.fn()

beforeEach(() => onClaim.mockReset())

function ask(parts: WelcomeParts, over: object = {}) {
  render(<WelcomePartsAsk parts={parts} pending={false} failed={false} onClaim={onClaim} idPrefix="t" {...over} />)
}

describe("WelcomePartsAsk", () => {
  it("ticks nothing for the person, and accepts all for the sum", () => {
    ask(BOTH)
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked()
    expect(screen.queryByRole("button", { name: /Only what I ticked/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Accept all & get 300 credits" }))
    expect(onClaim).toHaveBeenCalledWith(["email", "measurement"])
  })

  it("claims only what was ticked", () => {
    ask(BOTH)
    fireEvent.click(screen.getByRole("checkbox", { name: /Emails/ }))
    fireEvent.click(screen.getByRole("button", { name: "Only what I ticked: 150 credits" }))
    expect(onClaim).toHaveBeenCalledWith(["email"])
  })

  it("shows a part already received, and offers the other", () => {
    ask(COOKIES_DONE)
    expect(screen.getByText("You got 150 credits for allowing measurement cookies")).toBeInTheDocument()
    expect(screen.getAllByRole("checkbox")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Accept & get 150 more credits" }))
    expect(onClaim).toHaveBeenCalledWith(["email"])
  })

  it("never asks about measurement under Global Privacy Control", () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true })
    try {
      ask(BOTH)
      expect(screen.getAllByRole("checkbox")).toHaveLength(1)
      fireEvent.click(screen.getByRole("button", { name: "Accept & get 150 more credits" }))
      expect(onClaim).toHaveBeenCalledWith(["email"])
    } finally {
      Reflect.deleteProperty(navigator, "globalPrivacyControl")
    }
  })

  it("says when it failed, and holds its buttons while pending", () => {
    ask(BOTH, { failed: true, pending: true })
    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Accept all/ })).toBeDisabled()
  })
})
