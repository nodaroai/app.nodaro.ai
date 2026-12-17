import { describe, expect, it } from "vitest"
import {
  EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH,
  EXTERNAL_WALLET_DENY_REASONS,
  EXTERNAL_WALLET_OFFERS,
  externalWalletActionUrl,
  externalWalletRefusalOf,
  hasExternalWalletRefusal,
} from "../external-wallet-refusal.js"

describe("a wallet refusal's fields, read by a client", () => {
  it.each(EXTERNAL_WALLET_DENY_REASONS)("keeps the reason %s on its own", (reason) => {
    expect(externalWalletRefusalOf({ code: "external_wallet_denied", reason })).toEqual({ reason })
  })

  it.each(EXTERNAL_WALLET_OFFERS)("keeps the offer %s beside an https link", (offer) => {
    expect(externalWalletRefusalOf({ offer, actionUrl: "https://wallet.example.test/next" })).toEqual({
      offer,
      actionUrl: "https://wallet.example.test/next",
    })
  })

  it.each([
    ["an unknown reason", { reason: "tired" }],
    ["a reason that is not a string", { reason: 7 }],
    ["an unknown offer", { offer: "discount", actionUrl: "https://wallet.example.test/" }],
    ["an offer with no link", { offer: "upgrade" }],
    ["an http link", { offer: "upgrade", actionUrl: "http://wallet.example.test/" }],
    ["a link with a user name", { offer: "upgrade", actionUrl: "https://someone@wallet.example.test/" }],
    ["a link with a password", { offer: "upgrade", actionUrl: "https://a:b@wallet.example.test/" }],
    ["a link that does not parse", { offer: "upgrade", actionUrl: "not a url" }],
    ["a link that is too long", { offer: "upgrade", actionUrl: `https://wallet.example.test/${"x".repeat(EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH)}` }],
    ["a link with no offer", { actionUrl: "https://wallet.example.test/" }],
    ["a javascript link", { offer: "upgrade", actionUrl: "javascript:alert(1)" }],
  ])("drops %s", (_name, error) => {
    expect(externalWalletRefusalOf(error)).toEqual({})
  })

  it("keeps the reason when the offer is dropped", () => {
    expect(externalWalletRefusalOf({ reason: "payg_cap", offer: "enable_payg", actionUrl: "http://wallet.example.test/" })).toEqual({ reason: "payg_cap" })
  })

  it("reads nothing from what is not an object", () => {
    expect(externalWalletRefusalOf(null)).toEqual({})
    expect(externalWalletRefusalOf("daily_cap")).toEqual({})
    expect(hasExternalWalletRefusal({})).toBe(false)
    expect(hasExternalWalletRefusal(undefined)).toBe(false)
    expect(hasExternalWalletRefusal({ reason: "daily_cap" })).toBe(true)
  })

  it("writes the link as parsed", () => {
    expect(externalWalletActionUrl("https://WALLET.example.test/a b")?.href).toBe("https://wallet.example.test/a%20b")
    expect(externalWalletActionUrl("ftp://wallet.example.test/")).toBeNull()
  })
})
