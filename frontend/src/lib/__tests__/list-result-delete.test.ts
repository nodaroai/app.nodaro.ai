import { describe, expect, it } from "vitest"
import { listFieldsAfterResultDelete } from "@/lib/list-result-delete"

/**
 * Deleting one result of a node run over a list: the rows that showed it go,
 * and what a deployment's wallet said about each row stays on its own row,
 * never moving onto the neighbour.
 */
const OFFER = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" }
const PAYG = { reason: "payg_cap" }

describe("listFieldsAfterResultDelete", () => {
  it("drops the deleted row, and the refusals stay on their own rows", () => {
    const data = { __listResults: ["https://r2/a.png", "", "https://r2/c.png", ""], __listWalletRefusals: [null, OFFER, null, PAYG] }
    expect(listFieldsAfterResultDelete(data, "https://r2/a.png")).toEqual({
      __listResults: ["", "https://r2/c.png", ""],
      __listTotal: 3,
      __listCompleted: 3,
      __listWalletRefusals: [OFFER, null, PAYG],
    })
  })

  it("a list left with no refusal holds none", () => {
    const data = { __listResults: ["https://r2/a.png", "", "https://r2/c.png"], __listWalletRefusals: [OFFER, null, null] }
    const after = listFieldsAfterResultDelete(data, "https://r2/a.png")
    expect(after).toHaveProperty("__listWalletRefusals", undefined)
    expect(after.__listResults).toEqual(["", "https://r2/c.png"])
  })

  it("a list down to one row is a list no more: its fields and refusals are cleared", () => {
    const data = { __listResults: ["https://r2/a.png", ""], __listInputs: ["a", "b"], __listWalletRefusals: [null, OFFER] }
    expect(listFieldsAfterResultDelete(data, "https://r2/a.png")).toEqual({
      __listResults: undefined,
      __listInputs: undefined,
      __listTotal: undefined,
      __listCompleted: undefined,
      __listWalletRefusals: undefined,
    })
  })

  it("a node that never held a refusal gets no refusal key, and its list syncs as before", () => {
    const data = { __listResults: ["https://r2/a.png", "https://r2/b.png", "https://r2/c.png"] }
    const after = listFieldsAfterResultDelete(data, "https://r2/b.png")
    expect(after).toStrictEqual({ __listResults: ["https://r2/a.png", "https://r2/c.png"], __listTotal: 2, __listCompleted: 2 })
    expect(listFieldsAfterResultDelete({ __listResults: ["https://r2/a.png", ""] }, "https://r2/a.png")).toStrictEqual({
      __listResults: undefined,
      __listInputs: undefined,
      __listTotal: undefined,
      __listCompleted: undefined,
    })
  })

  it("no list, or a result with no file: nothing to change in the list", () => {
    expect(listFieldsAfterResultDelete({}, "https://r2/a.png")).toEqual({})
    const data = { __listResults: ["https://r2/a.png", "", "https://r2/c.png"], __listWalletRefusals: [null, OFFER, null] }
    expect(listFieldsAfterResultDelete(data, undefined)).toEqual({ __listResults: data.__listResults, __listTotal: 3, __listCompleted: 3, __listWalletRefusals: [null, OFFER, null] })
  })

  it("never changes the node's own data", () => {
    const data = { __listResults: ["https://r2/a.png", "", "https://r2/c.png"], __listWalletRefusals: [null, OFFER, null] }
    const before = JSON.stringify(data)
    listFieldsAfterResultDelete(data, "https://r2/a.png")
    expect(JSON.stringify(data)).toBe(before)
  })
})
