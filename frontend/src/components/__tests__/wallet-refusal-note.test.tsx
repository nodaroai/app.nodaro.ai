/**
 * A deployment wallet's decline, as a page tells it beside a failure: the
 * reason in the reader's words and the offered step as a link to the wallet's
 * own address. Every part renders only when the refusal carries it, so a
 * decline that says nothing looks exactly as before (nothing at all).
 */
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { translate } from "@/lib/i18n"
import { RunWalletNotice, WalletOfferLink, WalletRefusalNote } from "../wallet-refusal-note"

const ACTION = "https://wallet.example.test/plans"
const said = { reason: "daily_cap", offer: "upgrade", actionUrl: ACTION } as const
const declined = (walletRefusal?: unknown) => ({ status: "failed", error: "declined", errorCode: "external_wallet_denied", ...(walletRefusal ? { walletRefusal } : {}) })

afterEach(cleanup)

describe("WalletRefusalNote", () => {
  it("says the reason and links the offer to the wallet's own address, in a new tab with no opener", () => {
    render(<WalletRefusalNote refusal={said} />)
    expect(screen.getByText(translate("en", "apiErr.reason.walletDailyCap"))).toBeTruthy()
    const link = screen.getByRole("link", { name: translate("en", "apiErr.walletOffer.upgrade") })
    expect(link.getAttribute("href")).toBe(ACTION)
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
  })

  it("the reason alone when asked to leave the offer to another place", () => {
    render(<WalletRefusalNote refusal={said} withOffer={false} />)
    expect(screen.getByText(translate("en", "apiErr.reason.walletDailyCap"))).toBeTruthy()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it.each([
    ["no refusal", undefined],
    ["an empty refusal", {}],
    ["an offer with no address", { offer: "upgrade" }],
  ] as const)("%s: nothing at all", (_label, refusal) => {
    const { container } = render(<WalletRefusalNote refusal={refusal as never} />)
    expect(container.innerHTML).toBe("")
  })
})

describe("WalletOfferLink", () => {
  it.each([
    ["a plain http address", "http://wallet.example.test/plans"],
    ["a script address", "javascript:alert(1)"],
    ["no address", undefined],
  ])("%s: no link", (_label, actionUrl) => {
    const { container } = render(<WalletOfferLink refusal={{ offer: "upgrade", ...(actionUrl ? { actionUrl } : {}) } as never} />)
    expect(container.innerHTML).toBe("")
  })
})

describe("RunWalletNotice — once for a run a wallet stopped", () => {
  it("a failed run: the first declined node's reason and offer", () => {
    render(<RunWalletNotice failed nodeStates={{ a: { status: "completed" }, b: declined(said) }} />)
    expect(screen.getByText(translate("en", "apiErr.reason.walletDailyCap"))).toBeTruthy()
    expect(screen.getByRole("link").getAttribute("href")).toBe(ACTION)
  })

  it.each([
    ["a run still going", false, { b: declined(said) }],
    ["a decline that said nothing", true, { b: declined() }],
    ["another failure", true, { b: { status: "failed", error: "boom", errorCode: "insufficient_credits", walletRefusal: said } }],
    ["no states", true, undefined],
  ] as const)("%s: nothing at all", (_label, failed, nodeStates) => {
    const { container } = render(<RunWalletNotice failed={failed} nodeStates={nodeStates} />)
    expect(container.innerHTML).toBe("")
  })

  it("a start the wallet declined (no node ran): what it said, with its offer", () => {
    render(<RunWalletNotice failed nodeStates={{}} refusal={said} />)
    expect(screen.getByText(translate("en", "apiErr.reason.walletDailyCap"))).toBeTruthy()
    expect(screen.getByRole("link").getAttribute("href")).toBe(ACTION)
  })

  it("a node's decline speaks for the run before its start's, and a run still going shows neither", () => {
    render(<RunWalletNotice failed nodeStates={{ b: declined({ reason: "payg_cap" }) }} refusal={said} />)
    expect(screen.getByText(translate("en", "apiErr.reason.walletPaygCap"))).toBeTruthy()
    expect(screen.queryByRole("link")).toBeNull()
    const { container } = render(<RunWalletNotice failed={false} nodeStates={{}} refusal={said} />)
    expect(container.innerHTML).toBe("")
  })
})
