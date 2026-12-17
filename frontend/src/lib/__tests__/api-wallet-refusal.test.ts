import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))

import { EXTERNAL_WALLET_DENY_REASONS } from "@nodaro/shared/credits"
import { UgcApiError, editImage, ugcCreatorApi } from "../api"
import { translate } from "@/lib/i18n"
import { useLocaleStore } from "@/lib/locale-store"
import { WALLET_DENY_REASON_KEYS, walletOfferToastOptions, walletReasonOf } from "../wallet-refusal-copy"

/**
 * A refusal a deployment's external wallet answered (402 `external_wallet_denied`)
 * through the one funnel every API call's error goes through (`throwApiError`,
 * here behind `editImage` and the UGC lane's `ugcApi`): the message is the one a
 * decline that says nothing throws, in every language, so a node that keeps it
 * keeps nothing of the wallet's; the reason and the offer ride on the error
 * (`walletRefusal`), for the toast and the screen to tell while the session
 * lasts. A refusal that says neither throws exactly what it always did.
 */

const WALLET_SENTENCE = "The shared wallet could not authorize this generation."
const LINK = "https://wallet.example.test/payg"

function answer402(error: Record<string, unknown>) {
  const body = { error: { code: "external_wallet_denied", message: WALLET_SENTENCE, ...error } }
  return vi.fn().mockResolvedValue({
    ok: false,
    status: 402,
    headers: new Headers(),
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  })
}

const refusalOf = async (call: () => Promise<unknown>): Promise<Error & Record<string, unknown>> => {
  try {
    await call()
  } catch (err) {
    return err as Error & Record<string, unknown>
  }
  throw new Error("did not throw")
}

/** What the same call throws for a decline that says nothing. */
const fieldlessMessage = async (call: () => Promise<unknown>): Promise<string> => {
  vi.stubGlobal("fetch", answer402({}))
  return (await refusalOf(call)).message
}

beforeEach(() => useLocaleStore.getState().setLocale("en"))
afterEach(() => {
  vi.unstubAllGlobals()
  useLocaleStore.getState().setLocale("en")
})

describe("a wallet's decline through throwApiError", () => {
  it("each reason rides on the error, and the message is a fieldless decline's", async () => {
    for (const reason of EXTERNAL_WALLET_DENY_REASONS) {
      vi.stubGlobal("fetch", answer402({ reason }))
      const err = await refusalOf(() => editImage("http://img.png"))
      expect(err.message, reason).toBe(WALLET_SENTENCE)
      expect(err.message).not.toBe(translate("en", WALLET_DENY_REASON_KEYS[reason]))
      expect(err.code).toBe("external_wallet_denied")
      expect(err.walletRefusal).toEqual({ reason })
      // The server's own words stay beside it, as for every refusal.
      expect(err.serverMessage).toBe(WALLET_SENTENCE)
      // Told from the refusal: what a screen and a toast say while the session lasts.
      expect(walletReasonOf(err)).toBe(translate("en", WALLET_DENY_REASON_KEYS[reason]))
      expect(walletOfferToastOptions(err)).toEqual({ description: translate("en", WALLET_DENY_REASON_KEYS[reason]) })
    }
  })

  it("in another language: the message a decline that says nothing throws there, the reason in the reader's words beside it", async () => {
    useLocaleStore.getState().setLocale("he")
    const plain = await fieldlessMessage(() => editImage("http://img.png"))
    vi.stubGlobal("fetch", answer402({ reason: "daily_cap" }))
    const err = await refusalOf(() => editImage("http://img.png"))
    expect(err.message).toBe(plain)
    expect(err.message).not.toContain(translate("he", "apiErr.reason.walletDailyCap"))
    expect(walletReasonOf(err)).toBe(translate("he", "apiErr.reason.walletDailyCap"))
  })

  it("an offer beside a safe https link rides on the error, and becomes the toast's button under the reason", async () => {
    vi.stubGlobal("fetch", answer402({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK }))
    const err = await refusalOf(() => editImage("http://img.png"))
    expect(err.message).toBe(WALLET_SENTENCE)
    expect(err.message).not.toContain(LINK)
    expect(err.walletRefusal).toEqual({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK })
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const { action, description } = walletOfferToastOptions(err)
    expect(description).toBe(translate("en", "apiErr.reason.walletPaygCap"))
    expect(action?.label).toBe("Turn on pay as you go")
    action?.onClick()
    expect(open).toHaveBeenCalledWith(LINK, "_blank", "noopener,noreferrer")
    open.mockRestore()
  })

  it("an http link, or none, is no offer: the reason stays, no button", async () => {
    vi.stubGlobal("fetch", answer402({ reason: "not_in_plan", offer: "upgrade", actionUrl: "http://wallet.example.test/plans" }))
    const http = await refusalOf(() => editImage("http://img.png"))
    expect(http.walletRefusal).toEqual({ reason: "not_in_plan" })
    expect(http.message).toBe(WALLET_SENTENCE)
    expect(walletOfferToastOptions(http)).toEqual({ description: "This creation isn't included in your plan." })

    vi.stubGlobal("fetch", answer402({ reason: "not_in_plan", offer: "upgrade" }))
    const none = await refusalOf(() => editImage("http://img.png"))
    expect(none.walletRefusal).toEqual({ reason: "not_in_plan" })
    expect(walletOfferToastOptions(none).action).toBeUndefined()
  })

  it("an offer without a reason keeps the message it always had, and offers its button", async () => {
    vi.stubGlobal("fetch", answer402({ offer: "upgrade", actionUrl: LINK }))
    const err = await refusalOf(() => editImage("http://img.png"))
    expect(err.message).toBe(WALLET_SENTENCE)
    expect(err.walletRefusal).toEqual({ offer: "upgrade", actionUrl: LINK })
    expect(walletOfferToastOptions(err).action?.label).toBe("Upgrade your plan")
    expect(walletOfferToastOptions(err).description).toBeUndefined()
  })

  it("an unknown reason shows the generic message", async () => {
    vi.stubGlobal("fetch", answer402({ reason: "mystery" }))
    const err = await refusalOf(() => editImage("http://img.png"))
    expect(err.message).toBe(WALLET_SENTENCE)
    expect("walletRefusal" in err).toBe(false)
  })

  it("a decline that names nothing throws exactly what it always did", async () => {
    vi.stubGlobal("fetch", answer402({}))
    const err = await refusalOf(() => editImage("http://img.png"))
    expect(err.constructor).toBe(Error)
    expect(err.message).toBe(WALLET_SENTENCE)
    expect(Object.keys(err).sort()).toEqual(["code", "serverMessage"])
    expect(walletOfferToastOptions(err)).toEqual({})
  })
})

describe("a wallet's decline on the UGC lane", () => {
  it("with a reason: the UGC lane's own error, as a decline that says nothing throws it, the refusal beside it", async () => {
    const plain = await fieldlessMessage(() => ugcCreatorApi({ source: { kind: "sampled", gender: "woman" } }))
    vi.stubGlobal("fetch", answer402({ reason: "insufficient_funds", offer: "enable_payg", actionUrl: LINK }))
    const err = await refusalOf(() => ugcCreatorApi({ source: { kind: "sampled", gender: "woman" } }))
    expect(err).toBeInstanceOf(UgcApiError)
    expect(err.message).toBe(plain)
    expect(err.message).toBe(WALLET_SENTENCE)
    expect((err as unknown as UgcApiError).status).toBe(402)
    expect(err.code).toBe("external_wallet_denied")
    expect(err.walletRefusal).toEqual({ reason: "insufficient_funds", offer: "enable_payg", actionUrl: LINK })
    expect(walletReasonOf(err)).toBe("Your balance is too low for this creation.")
  })

  it("in another language too: the message is a fieldless decline's", async () => {
    useLocaleStore.getState().setLocale("de")
    const plain = await fieldlessMessage(() => ugcCreatorApi({ source: { kind: "sampled", gender: "woman" } }))
    vi.stubGlobal("fetch", answer402({ reason: "daily_cap" }))
    const err = await refusalOf(() => ugcCreatorApi({ source: { kind: "sampled", gender: "woman" } }))
    expect(err.message).toBe(plain)
  })

  it("naming nothing: the UGC lane's own error, as before", async () => {
    vi.stubGlobal("fetch", answer402({}))
    const err = await refusalOf(() => ugcCreatorApi({ source: { kind: "sampled", gender: "woman" } }))
    expect(err).toBeInstanceOf(UgcApiError)
    expect((err as unknown as UgcApiError).status).toBe(402)
    expect((err as unknown as UgcApiError).code).toBe("external_wallet_denied")
    expect(err.message).toBe(WALLET_SENTENCE)
    expect("walletRefusal" in err).toBe(false)
  })
})
