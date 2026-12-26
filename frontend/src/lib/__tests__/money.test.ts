import { afterEach, describe, expect, it } from "vitest"
import { currencySign, moneyText } from "@/lib/money"
import { useLocaleStore } from "@/lib/locale-store"

const plain = (text: string) => text.replace(/[\u200e\u200f]/g, "").replace(/\u00a0/g, " ")

afterEach(() => useLocaleStore.setState({ locale: "en" }))

describe("moneyText", () => {
  it("writes dollars as the app always has, in every language", () => {
    expect([moneyText(49, "USD"), moneyText(1308, "USD"), moneyText(10.5, "usd"), moneyText(0.0031, "USD", 4)]).toEqual(["$49", "$1,308", "$10.50", "$0.0031"])
    useLocaleStore.setState({ locale: "he" })
    expect(moneyText(1308, "USD")).toBe("$1,308")
  })

  it("writes another currency as the reader's language does", () => {
    useLocaleStore.setState({ locale: "de" })
    expect(plain(moneyText(218, "ILS"))).toBe("218 ₪")
    useLocaleStore.setState({ locale: "he" })
    expect(plain(moneyText(218, "ILS"))).toBe("218 ₪")
    expect(plain(moneyText(82.6, "ILS"))).toBe("82.60 ₪")
  })

  it("names the currency's sign for an amount field", () => {
    expect([currencySign("USD"), currencySign("ILS")]).toEqual(["$", "₪"])
  })
})
