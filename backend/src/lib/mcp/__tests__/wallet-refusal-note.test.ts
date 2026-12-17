import { describe, it, expect } from "vitest"
import { EXTERNAL_WALLET_DENY_REASONS, EXTERNAL_WALLET_OFFERS } from "@nodaro/shared/credits"
import { walletRefusalNote, walletRefusalNoteOf } from "../wallet-refusal-note.js"
import { errorResult } from "../tools/_verb-helpers.js"

/**
 * A deployment wallet's decline, as the MCP lane tells it: the 402's sentence
 * with why the wallet declined, and the next step it offers at its own link.
 * A refusal the wallet did not explain reads exactly as before.
 */
const MESSAGE = "The shared wallet could not authorize this generation."
const denied = (extra: Record<string, unknown>) =>
  JSON.stringify({ error: { code: "external_wallet_denied", message: MESSAGE, ...extra } })

describe("walletRefusalNote", () => {
  it("each reason and each offer has its own words, and names its value", () => {
    for (const reason of EXTERNAL_WALLET_DENY_REASONS) {
      const note = walletRefusalNote({ reason })
      expect(note.startsWith(" The deployment's wallet declined it: ")).toBe(true)
      expect(note).toContain(`[reason: ${reason}]`)
    }
    for (const offer of EXTERNAL_WALLET_OFFERS) {
      const note = walletRefusalNote({ offer, actionUrl: "https://wallet.example.test/next" })
      expect(note).toContain("give the user this link to")
      expect(note).toContain("https://wallet.example.test/next")
      expect(note).toContain(`[offer: ${offer}]`)
    }
  })

  it("the whole note for a reason with an offer", () => {
    expect(walletRefusalNote({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" })).toBe(
      " The deployment's wallet declined it: the user has reached today's limit and can try again tomorrow [reason: daily_cap]." +
        " It offers a next step: give the user this link to upgrade their plan, https://wallet.example.test/plans [offer: upgrade].",
    )
  })

  it("nothing kept is no note", () => {
    expect(walletRefusalNote(undefined)).toBe("")
    expect(walletRefusalNote(null)).toBe("")
    expect(walletRefusalNote({})).toBe("")
    // An offer without its link is no step to give.
    expect(walletRefusalNote({ offer: "upgrade" })).toBe("")
  })
})

describe("walletRefusalNoteOf — a route's refused reply", () => {
  it("reads the envelope from text or a parsed body", () => {
    const body = denied({ reason: "not_in_plan" })
    expect(walletRefusalNoteOf(body)).toContain("[reason: not_in_plan]")
    expect(walletRefusalNoteOf(JSON.parse(body))).toContain("[reason: not_in_plan]")
  })

  it("keeps only what the shared rules keep", () => {
    // An unknown reason, and an offer whose link is not https, say nothing.
    expect(walletRefusalNoteOf(denied({ reason: "mystery", offer: "upgrade", actionUrl: "http://wallet.example.test/plans" }))).toBe("")
    expect(walletRefusalNoteOf(denied({ reason: 7, offer: ["upgrade"], actionUrl: "https://user:pw@wallet.example.test/" }))).toBe("")
    // Another code's fields are not a wallet's words.
    expect(walletRefusalNoteOf(JSON.stringify({ error: { code: "insufficient_credits", message: "x", reason: "daily_cap" } }))).toBe("")
    expect(walletRefusalNoteOf("not json")).toBe("")
    expect(walletRefusalNoteOf(null)).toBe("")
  })
})

describe("errorResult — a 402 on the MCP path", () => {
  const text = (body: string) => errorResult(402, body).content[0]!.text

  it("adds the wallet's reason and its offer's link to the refusal", () => {
    expect(text(denied({ reason: "insufficient_funds", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" }))).toBe(
      "Nodaro: insufficient credits for this generation." +
        " The deployment's wallet declined it: the user's balance is too low for this creation [reason: insufficient_funds]." +
        " It offers a next step: give the user this link to turn on pay as you go, https://wallet.example.test/payg [offer: enable_payg].",
    )
  })

  it("a decline without them, or any other 402, reads exactly as before", () => {
    expect(text(denied({}))).toBe("Nodaro: insufficient credits for this generation.")
    expect(text(JSON.stringify({ error: { code: "insufficient_credits", message: "Insufficient credits" } }))).toBe(
      "Nodaro: insufficient credits for this generation.",
    )
  })
})
