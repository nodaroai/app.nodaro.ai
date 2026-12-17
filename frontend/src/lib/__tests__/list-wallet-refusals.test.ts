import { describe, it, expect } from "vitest"
import {
  listNodeWalletRefusal,
  listWalletOfferRefusal,
  listWalletRefusalAt,
  listWalletRefusalsOfSettled,
  listWalletRefusalsOfStamps,
  listWalletRefusalsPatch,
  partWalletOfferRefusal,
} from "@/lib/list-wallet-refusals"

/**
 * The rows of a list run a deployment's external wallet declined, as the node
 * keeps them (`__listWalletRefusals`): row-aligned, null where a row has none,
 * held only when some row carries one.
 */
const OFFER = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" } as const
const declinedError = (fields: Record<string, unknown>) =>
  Object.assign(new Error("The shared wallet could not authorize this generation."), { code: "external_wallet_denied", ...fields })

describe("listWalletRefusalsOfStamps (a server run's row stamps)", () => {
  it("one refusal per row, null where a row has none", () => {
    expect(listWalletRefusalsOfStamps([{ clipKey: "k0" }, { walletRefusal: OFFER }, null])).toEqual([null, OFFER, null])
  })
  it("no row carries one, or no stamps at all: undefined", () => {
    expect(listWalletRefusalsOfStamps([{}, { cancelled: true }])).toBeUndefined()
    expect(listWalletRefusalsOfStamps(undefined)).toBeUndefined()
    expect(listWalletRefusalsOfStamps("nope")).toBeUndefined()
  })
  it("reads each stamp again by the shared rules: unknown values dropped, an unsafe link offers nothing", () => {
    expect(listWalletRefusalsOfStamps([{ walletRefusal: { ...OFFER, actionUrl: "http://wallet.example/upgrade" } }])).toEqual([{ reason: "daily_cap" }])
    expect(listWalletRefusalsOfStamps([{ walletRefusal: { reason: "made_up" } }])).toBeUndefined()
  })
})

describe("listWalletRefusalsOfSettled (a browser batch's items)", () => {
  it("a rejected item that carries the wallet's words keeps them on its slot", () => {
    const settled: PromiseSettledResult<unknown>[] = [
      { status: "fulfilled", value: "https://r2/a.png" },
      { status: "rejected", reason: declinedError({ walletRefusal: OFFER }) },
      { status: "rejected", reason: new Error("provider 503") },
    ]
    expect(listWalletRefusalsOfSettled(settled)).toEqual([null, OFFER, null])
  })
  it("no item the wallet declined with words: undefined", () => {
    expect(listWalletRefusalsOfSettled([{ status: "rejected", reason: declinedError({}) }, { status: "fulfilled", value: 1 }])).toBeUndefined()
  })
})

describe("listWalletRefusalsPatch", () => {
  it("writes the rows when some row carries one", () => {
    expect(listWalletRefusalsPatch([null, OFFER], {})).toEqual({ __listWalletRefusals: [null, OFFER] })
  })
  it("empties an earlier run's, and adds no key to a node that never held one", () => {
    expect(listWalletRefusalsPatch(undefined, { __listWalletRefusals: [OFFER] })).toEqual({ __listWalletRefusals: undefined })
    expect(listWalletRefusalsPatch(undefined, {})).toEqual({})
    expect(listWalletRefusalsPatch(undefined, undefined)).toEqual({})
  })
})

describe("reading the kept rows", () => {
  it("a row's refusal, read again by the shared rules", () => {
    expect(listWalletRefusalAt([null, OFFER], 1)).toEqual(OFFER)
    expect(listWalletRefusalAt([null, OFFER], 0)).toBeUndefined()
    expect(listWalletRefusalAt([{ reason: "made_up" }], 0)).toBeUndefined()
    expect(listWalletRefusalAt(undefined, 0)).toBeUndefined()
  })
  it("the run's one offer is the first row that offers a step", () => {
    expect(listWalletOfferRefusal([null, { reason: "payg_cap" }, OFFER])).toEqual(OFFER)
    expect(listWalletOfferRefusal([{ reason: "payg_cap" }])).toBeUndefined()
    expect(listWalletOfferRefusal(undefined)).toBeUndefined()
  })
})

describe("listNodeWalletRefusal (what a failed list run's node says on its strip)", () => {
  it("the first declined row that says why, else the first declined row", () => {
    expect(listNodeWalletRefusal([null, { offer: "upgrade", actionUrl: OFFER.actionUrl }, { reason: "payg_cap" }])).toEqual({ reason: "payg_cap" })
    expect(listNodeWalletRefusal([null, { offer: "upgrade", actionUrl: OFFER.actionUrl }])).toEqual({ offer: "upgrade", actionUrl: OFFER.actionUrl })
  })

  it("no declined row, or no rows: undefined", () => {
    expect(listNodeWalletRefusal([null, null])).toBeUndefined()
    expect(listNodeWalletRefusal(undefined)).toBeUndefined()
  })
})

describe("partWalletOfferRefusal (what a completed node's run offers its step with)", () => {
  it("a declined row's offer first, else a Clip Pack's, read again by the shared rules", () => {
    expect(partWalletOfferRefusal({ listResultStamps: [{}, { walletRefusal: OFFER }] })).toEqual(OFFER)
    expect(partWalletOfferRefusal({ listResultStamps: [{ walletRefusal: { reason: "payg_cap" } }], failedClips: 1, failedClipsWalletRefusal: OFFER })).toEqual(OFFER)
    expect(partWalletOfferRefusal({ failedClips: 2, failedClipsWalletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "javascript:alert(1)" } })).toEqual({ reason: "daily_cap" })
  })
  it("a Clip Pack's refusal counts only beside clips it could not render, as every take reads it", () => {
    expect(partWalletOfferRefusal({ failedClipsWalletRefusal: OFFER })).toBeUndefined()
    expect(partWalletOfferRefusal({ failedClips: 0, failedClipsWalletRefusal: OFFER })).toBeUndefined()
    expect(partWalletOfferRefusal({ failedClips: 1.5, failedClipsWalletRefusal: OFFER })).toBeUndefined()
    expect(partWalletOfferRefusal({ failedClips: "1", failedClipsWalletRefusal: OFFER })).toBeUndefined()
    expect(partWalletOfferRefusal({ failedClips: 1, failedClipsWalletRefusal: OFFER })).toEqual(OFFER)
  })
  it("an output that carries neither, or no output: undefined", () => {
    expect(partWalletOfferRefusal({ listResultStamps: [{}, {}] })).toBeUndefined()
    expect(partWalletOfferRefusal({})).toBeUndefined()
    expect(partWalletOfferRefusal(undefined)).toBeUndefined()
  })
})
