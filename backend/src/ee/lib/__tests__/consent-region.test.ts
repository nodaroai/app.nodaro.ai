import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"

const emailConfig = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/ee/lib/email-optin-config.js", () => ({ getEmailOptInConfig: emailConfig.get }))

import { consentRegionOf, EMAIL_OFF_DEFAULT_COUNTRIES, emailDefaultOf } from "../consent-region.js"
import { consentRegionRoutes } from "../../routes/consent-region.js"

beforeEach(() => {
  emailConfig.get.mockReset()
  emailConfig.get.mockResolvedValue({ offCountries: EMAIL_OFF_DEFAULT_COUNTRIES })
})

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

describe("emailDefaultOf", () => {
  it("leaves the email box unticked where an explicit yes is required, and where the place is not known", () => {
    for (const country of ["DE", "FR", "NO", "GB", "CH", "BR", "TR", "RE", "IL", "CA", "AU", null]) {
      expect(emailDefaultOf(country, null, EMAIL_OFF_DEFAULT_COUNTRIES), String(country)).toBe("off")
    }
  })

  it("ticks it elsewhere", () => {
    for (const country of ["US", "JP", "MX"]) {
      expect(emailDefaultOf(country, null, EMAIL_OFF_DEFAULT_COUNTRIES), country).toBe("on")
    }
  })

  it("is off in every province of Canada, Ontario as much as Quebec", () => {
    for (const region of ["ON", "QC", "BC", null]) expect(emailDefaultOf("CA", region, EMAIL_OFF_DEFAULT_COUNTRIES)).toBe("off")
  })

  it("starts from every country the banner asks first, so the two lists cannot drift apart", () => {
    for (const country of ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "GI", "GG", "JE", "IM", "CH", "GP", "GF", "MQ", "RE", "YT", "MF", "AX", "BR", "TR"]) {
      expect(consentRegionOf(country, null).mode, country).toBe("in")
      expect(EMAIL_OFF_DEFAULT_COUNTRIES, country).toContain(country)
    }
  })

  it("follows the list it is given in place of the default one", () => {
    expect(emailDefaultOf("US", null, ["US"])).toBe("off")
    expect(emailDefaultOf("DE", null, ["US"])).toBe("on")
    // A place that is not known stays off whatever the list says.
    expect(emailDefaultOf(null, null, [])).toBe("off")
  })
})

describe("GET /v1/consent/region", () => {
  async function region(headers: Record<string, string>) {
    const app = Fastify()
    await app.register(consentRegionRoutes)
    const res = await app.inject({ url: "/v1/consent/region", headers })
    await app.close()
    return res
  }

  it("answers from the edge's headers, uncached", async () => {
    const us = await region({ "cf-ipcountry": "US", "cf-region-code": "CA" })
    expect(us.json()).toEqual({ mode: "out", recording: false, emailDefault: "on" })
    expect(us.headers["cache-control"]).toBe("private, no-store")
    const unknownPlaces: Array<Record<string, string>> = [{}, { "cf-ipcountry": "XX" }, { "cf-ipcountry": "T1" }]
    for (const headers of unknownPlaces) {
      expect((await region(headers)).json()).toMatchObject({ mode: "in", emailDefault: "off" })
    }
  })

  it("says whether the email box starts ticked, by the admin's list", async () => {
    expect((await region({ "cf-ipcountry": "DE" })).json()).toEqual({ mode: "in", recording: false, emailDefault: "off" })
    expect((await region({ "cf-ipcountry": "AU" })).json()).toEqual({ mode: "out", recording: true, emailDefault: "off" })
    emailConfig.get.mockResolvedValue({ offCountries: ["US"] })
    expect((await region({ "cf-ipcountry": "US" })).json().emailDefault).toBe("off")
    expect((await region({ "cf-ipcountry": "DE" })).json().emailDefault).toBe("on")
  })

  it("answers the banner's question even when the list cannot be read, with the email box unticked", async () => {
    emailConfig.get.mockRejectedValue(new Error("db down"))
    const res = await region({ "cf-ipcountry": "US" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ mode: "out", recording: true, emailDefault: "off" })
  })
})
