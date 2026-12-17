import { afterEach, describe, expect, it, vi } from "vitest"
import { EXTERNAL_WALLET_DENY_REASONS, EXTERNAL_WALLET_OFFERS } from "@nodaro/shared/credits"
import { localeText, translate } from "@/lib/i18n"
import { PLATFORM_LANGUAGES } from "@/lib/i18n/platform-languages"
import { useLocaleStore } from "@/lib/locale-store"
import {
  WALLET_DENY_REASON_KEYS,
  WALLET_OFFER_KEYS,
  walletOfferAction,
  walletOfferToastArgs,
  walletOfferToastOptions,
  walletOfferToastOptionsOf,
  walletReasonOf,
  walletReasonOfJob,
  walletReasonText,
  walletRefusalOf,
  walletRefusalOfEnvelope,
  walletRefusalOfJobHint,
  walletRefusalOfStates,
} from "../wallet-refusal-copy"

const LINK = "https://wallet.example.test/plans"
const denied = (extra: Record<string, unknown>) => ({ code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", ...extra })

afterEach(() => {
  useLocaleStore.getState().setLocale("en")
  vi.restoreAllMocks()
})

describe("every reason and offer a deployment's wallet may name has words in every UI language", () => {
  it("the word tables name exactly the shared lists", () => {
    expect(Object.keys(WALLET_DENY_REASON_KEYS).sort()).toEqual([...EXTERNAL_WALLET_DENY_REASONS].sort())
    expect(Object.keys(WALLET_OFFER_KEYS).sort()).toEqual([...EXTERNAL_WALLET_OFFERS].sort())
  })

  it("covers all seven languages the platform offers", () => {
    expect([...PLATFORM_LANGUAGES].sort()).toEqual(["de", "en", "es", "he", "ja", "ko", "pt-BR"])
  })

  for (const locale of PLATFORM_LANGUAGES) {
    it(`${locale}: each reason's sentence and each offer's button is its own`, () => {
      const keys = [...EXTERNAL_WALLET_DENY_REASONS.map((r) => WALLET_DENY_REASON_KEYS[r]), ...EXTERNAL_WALLET_OFFERS.map((o) => WALLET_OFFER_KEYS[o])]
      for (const key of keys) {
        const text = localeText(locale, key)
        expect(text?.trim(), `${locale} ${key}`).toBeTruthy()
        if (locale !== "en") expect(text, `${locale} ${key} is still English`).not.toBe(localeText("en", key))
      }
    })
  }

  it("each reason reads as its own sentence", () => {
    expect(translate("en", WALLET_DENY_REASON_KEYS.daily_cap)).toBe("You've reached today's limit. Try again tomorrow.")
    expect(translate("en", WALLET_DENY_REASON_KEYS.insufficient_funds)).toBe("Your balance is too low for this creation.")
    expect(translate("en", WALLET_DENY_REASON_KEYS.payg_cap)).toBe("You've reached your pay-as-you-go limit.")
    expect(translate("en", WALLET_DENY_REASON_KEYS.payg_payment)).toBe("There's a problem with your pay-as-you-go payment.")
    expect(translate("en", WALLET_DENY_REASON_KEYS.not_in_plan)).toBe("This creation isn't included in your plan.")
    expect(translate("en", WALLET_OFFER_KEYS.enable_payg)).toBe("Turn on pay as you go")
    expect(translate("en", WALLET_OFFER_KEYS.upgrade)).toBe("Upgrade your plan")
  })
})

describe("walletRefusalOfEnvelope — an API reply's error object", () => {
  it("keeps each known reason", () => {
    for (const reason of EXTERNAL_WALLET_DENY_REASONS) expect(walletRefusalOfEnvelope(denied({ reason }))).toEqual({ reason })
  })

  it("keeps an offer beside a safe https link, with or without a reason", () => {
    expect(walletRefusalOfEnvelope(denied({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK }))).toEqual({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK })
    expect(walletRefusalOfEnvelope(denied({ offer: "upgrade", actionUrl: LINK }))).toEqual({ offer: "upgrade", actionUrl: LINK })
  })

  it("drops what it does not know, and an offer whose link it would not open", () => {
    expect(walletRefusalOfEnvelope(denied({ reason: "mystery" }))).toBeUndefined()
    expect(walletRefusalOfEnvelope(denied({ reason: 7, offer: ["upgrade"] }))).toBeUndefined()
    expect(walletRefusalOfEnvelope(denied({ reason: "daily_cap", offer: "upgrade", actionUrl: "http://wallet.example.test/plans" }))).toEqual({ reason: "daily_cap" })
    expect(walletRefusalOfEnvelope(denied({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://user:pw@wallet.example.test/plans" }))).toEqual({ reason: "daily_cap" })
    expect(walletRefusalOfEnvelope(denied({ reason: "daily_cap", offer: "upgrade" }))).toEqual({ reason: "daily_cap" })
    expect(walletRefusalOfEnvelope(denied({ offer: "sell_kidney", actionUrl: LINK }))).toBeUndefined()
  })

  it("reads nothing without the fields, or for another code", () => {
    expect(walletRefusalOfEnvelope(denied({}))).toBeUndefined()
    expect(walletRefusalOfEnvelope({ code: "insufficient_credits", reason: "daily_cap" })).toBeUndefined()
    expect(walletRefusalOfEnvelope(undefined)).toBeUndefined()
    expect(walletRefusalOfEnvelope("external_wallet_denied")).toBeUndefined()
  })
})

describe("walletRefusalOf — a thrown error's or a node state's refusal, beside its code", () => {
  it("reads a thrown error's (code) and a run's node state's (errorCode)", () => {
    const walletRefusal = { reason: "not_in_plan", offer: "upgrade", actionUrl: LINK }
    expect(walletRefusalOf({ code: "external_wallet_denied", walletRefusal })).toEqual(walletRefusal)
    expect(walletRefusalOf({ errorCode: "external_wallet_denied", walletRefusal })).toEqual(walletRefusal)
  })

  it("reads the values again, and reads nothing beside another code or none", () => {
    expect(walletRefusalOf({ errorCode: "external_wallet_denied", walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "javascript:alert(1)" } })).toEqual({ reason: "daily_cap" })
    expect(walletRefusalOf({ errorCode: "external_wallet_denied", walletRefusal: { reason: "mystery" } })).toBeUndefined()
    expect(walletRefusalOf({ errorCode: "insufficient_credits", walletRefusal: { reason: "daily_cap" } })).toBeUndefined()
    expect(walletRefusalOf({ walletRefusal: { reason: "daily_cap" } })).toBeUndefined()
    expect(walletRefusalOf({ errorCode: "external_wallet_denied" })).toBeUndefined()
    expect(walletRefusalOf(null)).toBeUndefined()
  })

  it("names the reason in the reader's language, and nothing without one", () => {
    expect(walletReasonText({ reason: "daily_cap" })).toBe("You've reached today's limit. Try again tomorrow.")
    useLocaleStore.getState().setLocale("he")
    expect(walletReasonText({ reason: "daily_cap" })).toBe(translate("he", "apiErr.reason.walletDailyCap"))
    expect(walletReasonText({ offer: "upgrade", actionUrl: LINK })).toBeUndefined()
    expect(walletReasonText(undefined)).toBeUndefined()
  })
})

describe("walletOfferAction — the offer's button", () => {
  it("opens the wallet's own link in a new tab with no opener and no referrer", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const action = walletOfferAction({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK })
    expect(action?.label).toBe("Turn on pay as you go")
    action?.onClick()
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(LINK, "_blank", "noopener,noreferrer")
  })

  it("words each offer in the reader's language", () => {
    useLocaleStore.getState().setLocale("ja")
    expect(walletOfferAction({ offer: "upgrade", actionUrl: LINK })?.label).toBe(translate("ja", "apiErr.walletOffer.upgrade"))
    expect(walletOfferAction({ offer: "enable_payg", actionUrl: LINK })?.label).toBe(translate("ja", "apiErr.walletOffer.enablePayg"))
  })

  it("offers no button for an http link, a link with credentials, no link or no offer", () => {
    expect(walletOfferAction({ offer: "upgrade", actionUrl: "http://wallet.example.test/plans" })).toBeUndefined()
    expect(walletOfferAction({ offer: "upgrade", actionUrl: "https://user:pw@wallet.example.test/plans" })).toBeUndefined()
    expect(walletOfferAction({ offer: "upgrade" })).toBeUndefined()
    expect(walletOfferAction({ reason: "daily_cap" })).toBeUndefined()
    expect(walletOfferAction(undefined)).toBeUndefined()
  })
})

describe("walletOfferToastOptions — what a failure toast adds", () => {
  const declinedError = (walletRefusal?: Record<string, unknown>) =>
    Object.assign(new Error("The shared wallet could not authorize this generation."), { code: "external_wallet_denied" }, walletRefusal ? { walletRefusal } : {})

  it("adds the offer's button, and time to press it, only when the error carries one", () => {
    const options = walletOfferToastOptions(declinedError({ offer: "upgrade", actionUrl: LINK }))
    expect(options.action?.label).toBe("Upgrade your plan")
    expect(options.duration).toBeGreaterThan(4000)
    expect(options.description).toBeUndefined()
    expect(walletOfferToastOptions(declinedError({ reason: "daily_cap" })).action).toBeUndefined()
  })

  it("says the wallet's reason as the description of a toast with no words of its own", () => {
    expect(walletOfferToastOptions(declinedError({ reason: "daily_cap" }))).toEqual({ description: "You've reached today's limit. Try again tomorrow." })
    const both = walletOfferToastOptions(declinedError({ reason: "not_in_plan", offer: "upgrade", actionUrl: LINK }))
    expect(both.description).toBe("This creation isn't included in your plan.")
    expect(both.action?.label).toBe("Upgrade your plan")
    useLocaleStore.getState().setLocale("ja")
    expect(walletOfferToastOptions(declinedError({ reason: "daily_cap" })).description).toBe(translate("ja", "apiErr.reason.walletDailyCap"))
  })

  it("keeps a toast's own words and adds the reason after them, never in their place", () => {
    const err = declinedError({ reason: "daily_cap" })
    expect(walletOfferToastOptions(err, "The shared wallet could not authorize this generation.").description).toBe(
      "The shared wallet could not authorize this generation. You've reached today's limit. Try again tomorrow.",
    )
    // Words that end without a mark get the language's sentence end before the reason.
    expect(walletOfferToastOptions(err, "Generation failed").description).toBe("Generation failed. You've reached today's limit. Try again tomorrow.")
    expect(walletOfferToastOptions(err, "Is the wallet set up?").description).toBe("Is the wallet set up? You've reached today's limit. Try again tomorrow.")
  })

  it("joins the words and the reason as the reader's language does", () => {
    useLocaleStore.getState().setLocale("ja")
    const reason = translate("ja", "apiErr.reason.walletDailyCap")
    const err = declinedError({ reason: "daily_cap" })
    expect(walletOfferToastOptions(err, "生成に失敗しました").description).toBe(`生成に失敗しました${translate("ja", "common.sentenceEnd")}${translate("ja", "common.fragmentGap")}${reason}`)
    expect(walletOfferToastOptions(err, "生成に失敗しました。").description).toBe(`生成に失敗しました。${translate("ja", "common.fragmentGap")}${reason}`)
  })

  it("the reason alone when the toast's words are empty, missing, or the reason already", () => {
    const err = declinedError({ reason: "daily_cap" })
    const reason = "You've reached today's limit. Try again tomorrow."
    for (const own of [undefined, null, "", "   ", reason]) expect(walletOfferToastOptions(err, own).description).toBe(reason)
  })

  it("adds nothing to a toast's own words when the wallet gave no reason: its description stands as it was", () => {
    expect(walletOfferToastOptions(declinedError({ offer: "upgrade", actionUrl: LINK }), "Generation failed")).not.toHaveProperty("description")
    expect(walletOfferToastOptions(new Error("x"), "Generation failed")).toEqual({})
  })

  it("adds nothing for a decline that says nothing, or any other error: every other toast is exactly as before", () => {
    expect(walletOfferToastOptions(declinedError())).toEqual({})
    expect(walletOfferToastOptions(new Error("x"))).toEqual({})
    expect(walletOfferToastArgs(declinedError())).toEqual([])
    expect(walletOfferToastArgs(new Error("x"))).toEqual([])
  })

  it("as a toast's arguments: the options whenever the wallet gave a reason or an offer", () => {
    expect(walletOfferToastArgs(declinedError({ reason: "payg_cap" }))).toEqual([{ description: translate("en", "apiErr.reason.walletPaygCap") }])
    const [options] = walletOfferToastArgs(declinedError({ offer: "upgrade", actionUrl: LINK }))
    expect(options?.action?.label).toBe("Upgrade your plan")
  })

  it("the button alone, for a toast with words of its own (walletOfferToastOptionsOf)", () => {
    expect(walletOfferToastOptionsOf({ reason: "daily_cap" })).toEqual({})
    expect(Object.keys(walletOfferToastOptionsOf({ reason: "daily_cap", offer: "upgrade", actionUrl: LINK })).sort()).toEqual(["action", "duration"])
  })
})

describe("walletReasonOf — what a screen says while the session lasts", () => {
  it("the wallet's reason for a failure that carries one, else nothing (the failure's own message stands alone)", () => {
    expect(walletReasonOf(Object.assign(new Error("x"), { code: "external_wallet_denied", walletRefusal: { reason: "insufficient_funds" } }))).toBe(translate("en", "apiErr.reason.walletInsufficientFunds"))
    expect(walletReasonOf(Object.assign(new Error("x"), { errorHint: { kind: "credits", code: "external_wallet_denied", reason: "payg_payment" } }))).toBe(translate("en", "apiErr.reason.walletPaygPayment"))
    expect(walletReasonOf(Object.assign(new Error("x"), { code: "external_wallet_denied", walletRefusal: { offer: "upgrade", actionUrl: LINK } }))).toBeUndefined()
    expect(walletReasonOf(new Error("x"))).toBeUndefined()
  })
})

describe("a reason or offer named after an object member is no value", () => {
  it.each(["constructor", "__proto__", "toString"])("%s: nothing is kept, so the refusal reads exactly as before", (name) => {
    expect(walletRefusalOfEnvelope(denied({ reason: name }))).toBeUndefined()
    expect(walletRefusalOfEnvelope(denied({ offer: name, actionUrl: LINK }))).toBeUndefined()
    expect(walletRefusalOfEnvelope(denied({ reason: name, offer: "upgrade", actionUrl: LINK }))).toEqual({ offer: "upgrade", actionUrl: LINK })
    expect(walletRefusalOf({ errorCode: "external_wallet_denied", walletRefusal: { reason: name, offer: name, actionUrl: LINK } })).toBeUndefined()
    expect(walletRefusalOfJobHint({ kind: "credits", code: "external_wallet_denied", reason: name, offer: name, actionUrl: LINK })).toBeUndefined()
    expect(walletReasonText({ reason: name } as never)).toBeUndefined()
  })
})

describe("walletRefusalOfStates — a run's node states", () => {
  const refusal = { reason: "payg_cap", offer: "enable_payg", actionUrl: LINK }
  it("reads the first failed state the wallet declined with something kept", () => {
    expect(walletRefusalOfStates({
      a: { status: "completed", errorCode: "external_wallet_denied", walletRefusal: { reason: "daily_cap" } },
      b: { status: "failed", errorCode: "external_wallet_denied" },
      c: { status: "failed", errorCode: "external_wallet_denied", walletRefusal: refusal },
    })).toEqual(refusal)
  })
  it("reads nothing from a run no wallet declined with something kept", () => {
    expect(walletRefusalOfStates({ a: { status: "failed", errorCode: "external_wallet_denied" }, b: { status: "failed", error: "boom" } })).toBeUndefined()
    expect(walletRefusalOfStates({ a: { status: "failed", errorCode: "insufficient_credits", walletRefusal: refusal } })).toBeUndefined()
    expect(walletRefusalOfStates(undefined)).toBeUndefined()
  })
})

describe("walletRefusalOfJobHint — a failed job's credits hint", () => {
  it("reads the kept fields of a credits hint the wallet's decline wrote", () => {
    expect(walletRefusalOfJobHint({ kind: "credits", code: "external_wallet_denied", reason: "daily_cap", offer: "upgrade", actionUrl: LINK }))
      .toEqual({ reason: "daily_cap", offer: "upgrade", actionUrl: LINK })
  })
  it("reads nothing from a bare decline, another code or another kind", () => {
    expect(walletRefusalOfJobHint({ kind: "credits", code: "external_wallet_denied" })).toBeUndefined()
    expect(walletRefusalOfJobHint({ kind: "credits", code: "insufficient_credits", reason: "daily_cap" })).toBeUndefined()
    expect(walletRefusalOfJobHint({ kind: "safety-block", code: "external_wallet_denied", reason: "daily_cap" })).toBeUndefined()
    expect(walletRefusalOfJobHint(null)).toBeUndefined()
  })

  it("is what the error a failed job's poll ends with carries (errorHint): walletRefusalOf and the toast read it", () => {
    const errorHint = { kind: "credits", code: "external_wallet_denied", reason: "payg_cap", offer: "enable_payg", actionUrl: LINK }
    // The poll's error (lib/failed-job-error.ts): the job's sentence, with its hint on it.
    const failed = Object.assign(new Error("The shared wallet could not authorize this generation."), { errorHint })
    expect(walletRefusalOf(failed)).toEqual({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK })
    expect(walletOfferToastOptions(failed).action?.label).toBe(translate("en", "apiErr.walletOffer.enablePayg"))
    // A node that landed the job's failure carries the same hint.
    expect(walletRefusalOf({ errorHint })).toEqual({ reason: "payg_cap", offer: "enable_payg", actionUrl: LINK })
  })

  it("a failed job's own error without a kept hint reads nothing: its toast adds nothing", () => {
    for (const errorHint of [undefined, null, { kind: "credits", code: "external_wallet_denied" }, { kind: "policy-block", reason: "daily_cap" }, { kind: "credits", code: "external_wallet_denied", reason: "toString", offer: "constructor", actionUrl: LINK }]) {
      const failed = Object.assign(new Error("Generation failed"), { errorHint })
      expect(walletRefusalOf(failed)).toBeUndefined()
      expect(walletOfferToastOptions(failed)).toEqual({})
    }
  })
})

describe("walletReasonOfJob — a failed job's words when the wallet said why", () => {
  it("names the reason a job's credits hint gives, in the reader's language", () => {
    const job = { error_message: "The shared wallet could not authorize this generation.", error_hint: { kind: "credits", code: "external_wallet_denied", reason: "daily_cap" } }
    expect(walletReasonOfJob(job)).toBe(translate("en", "apiErr.reason.walletDailyCap"))
    useLocaleStore.getState().setLocale("ja")
    expect(walletReasonOfJob(job)).toBe(translate("ja", "apiErr.reason.walletDailyCap"))
  })

  it("reads nothing (the job's own sentence stands) without a kept reason", () => {
    expect(walletReasonOfJob({ error_hint: { kind: "credits", code: "external_wallet_denied", offer: "upgrade", actionUrl: LINK } })).toBeUndefined()
    expect(walletReasonOfJob({ error_hint: { kind: "credits", code: "external_wallet_denied", reason: "__proto__" } })).toBeUndefined()
    expect(walletReasonOfJob({ error_hint: { kind: "credits", code: "insufficient_credits", reason: "daily_cap" } })).toBeUndefined()
    expect(walletReasonOfJob({ error_hint: null })).toBeUndefined()
    expect(walletReasonOfJob({})).toBeUndefined()
    expect(walletReasonOfJob(undefined)).toBeUndefined()
  })
})
