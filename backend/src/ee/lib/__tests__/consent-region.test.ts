import { describe, expect, it } from "vitest"
import Fastify from "fastify"
import { consentRegionOf } from "../consent-region.js"
import { consentRegionRoutes } from "../../routes/consent-region.js"

describe("consentRegionOf", () => {
  it("asks first in Europe, the UK, Switzerland, Brazil and Turkey, and wherever the place is not known", () => {
    for (const country of ["DE", "FR", "IE", "NO", "IS", "LI", "GB", "CH", "BR", "TR", "RE", null]) {
      expect(consentRegionOf(country, null), String(country)).toEqual({ mode: "in", recording: false })
    }
  })

  it("shows a notice in Israel", () => {
    expect(consentRegionOf("IL", null).mode).toBe("no")
  })

  it("asks nothing first in the US, and records nothing in California", () => {
    expect(consentRegionOf("US", "NY")).toEqual({ mode: "out", recording: true })
    expect(consentRegionOf("US", null)).toEqual({ mode: "out", recording: true })
    expect(consentRegionOf("US", "CA")).toEqual({ mode: "out", recording: false })
  })

  it("asks first in Quebec, and in Canada while the province is not known", () => {
    expect(consentRegionOf("CA", "QC").mode).toBe("in")
    expect(consentRegionOf("CA", null).mode).toBe("in")
    expect(consentRegionOf("CA", "ON")).toEqual({ mode: "out", recording: true })
  })
})

describe("GET /v1/consent/region", () => {
  it("answers from the edge's headers, uncached", async () => {
    const app = Fastify()
    await app.register(consentRegionRoutes)
    const us = await app.inject({ url: "/v1/consent/region", headers: { "cf-ipcountry": "US", "cf-region-code": "CA" } })
    expect(us.json()).toEqual({ mode: "out", recording: false })
    expect(us.headers["cache-control"]).toBe("private, no-store")
    for (const headers of [{}, { "cf-ipcountry": "XX" }, { "cf-ipcountry": "T1" }]) {
      expect((await app.inject({ url: "/v1/consent/region", headers })).json().mode).toBe("in")
    }
    await app.close()
  })
})
