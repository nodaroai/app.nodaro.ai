import { describe, expect, it } from "vitest"
import { pricedAsId } from "../retired-price-id.js"

describe("the id a price is read at", () => {
  it("is the id itself for every model and row that is not retired", () => {
    for (const id of ["wan-videoedit", "wan-videoedit:7s:720p", "happyhorse-edit:720p:per-4s:2.5u", "seedance-2-5-extend:8s:720p", "nano-banana"]) {
      expect(pricedAsId(id)).toBe(id)
    }
  })

  it("names the model a retired one runs as", () => {
    expect(pricedAsId("seedance-2-extend:8s:720p")).toBe("seedance-2-5-extend:8s:720p")
  })

  // An editor tab open since before each second had a row, and an API client that keeps such an id, name a whole
  // run as a four-second row and its units: they are told what the run is charged.
  it("answers a whole Wan 2.7 VideoEdit run named by four seconds and units with the row of its seconds", () => {
    for (const resolution of ["720p", "1080p"] as const) {
      for (let seconds = 2; seconds <= 10; seconds++) {
        expect(pricedAsId(`wan-videoedit:${resolution}:per-4s:${seconds / 4}u`)).toBe(`wan-videoedit:${seconds}s:${resolution}`)
      }
    }
  })

  it("leaves a length no such run has as it is: it prices nothing", () => {
    for (const id of [
      "wan-videoedit:1080p:per-4s:0.25u", "wan-videoedit:1080p:per-4s:2.75u", "wan-videoedit:1080p:per-4s:1.3u",
      "wan-videoedit:480p:per-4s:1u", "wan-videoedit:1080p:per-4s:u", "wan-videoedit:1080p:per-4s",
    ]) expect(pricedAsId(id)).toBe(id)
  })
})
