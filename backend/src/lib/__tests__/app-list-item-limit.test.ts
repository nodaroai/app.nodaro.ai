import { describe, expect, it } from "vitest"

import { appListItemLimit } from "@nodaro/render-rules"

describe("appListItemLimit: how many items an app's page takes into a List", () => {
  it("is what its creator set, up to 20, and 10 when they set nothing", () => {
    expect(appListItemLimit({ maxItems: 3 })).toBe(3)
    expect(appListItemLimit({ maxItems: 20 })).toBe(20)
    expect(appListItemLimit({ maxItems: 50 })).toBe(20)
    for (const data of [{}, { maxItems: undefined }, { maxItems: null }, null, undefined]) expect(appListItemLimit(data), JSON.stringify(data)).toBe(10)
  })

  it("reads a number written as text, as an imported workflow may hold it, and takes what is no number for nothing set", () => {
    expect(appListItemLimit({ maxItems: "3" })).toBe(3)
    expect(appListItemLimit({ maxItems: " 5 " })).toBe(5)
    expect(appListItemLimit({ maxItems: "50" })).toBe(20)
    for (const maxItems of ["", "  ", "a few", NaN, true, [3]]) expect(appListItemLimit({ maxItems }), JSON.stringify(maxItems)).toBe(10)
  })
})
