import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

import {
  emailOffCountriesError,
  getEmailOptInConfig,
  invalidateEmailOptInConfigCache,
  parseEmailOffCountries,
  WELCOME_EMAIL_OFF_COUNTRIES_KEY,
} from "../email-optin-config.js"
import { EMAIL_OFF_DEFAULT_COUNTRIES } from "../consent-region.js"
import { supabase } from "../../../lib/supabase.js"

function mockRow(value: unknown, error: unknown = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: value === undefined ? null : { key: WELCOME_EMAIL_OFF_COUNTRIES_KEY, value }, error })
  const eq = vi.fn().mockReturnValue({ maybeSingle })
  const select = vi.fn().mockReturnValue({ eq })
  vi.mocked(supabase.from).mockReturnValue({ select } as never)
  return { eq }
}

beforeEach(() => {
  vi.clearAllMocks()
  invalidateEmailOptInConfigCache()
})

describe("parseEmailOffCountries", () => {
  it("takes two-letter codes, trimmed and in capitals", () => {
    expect(parseEmailOffCountries([" de", "GB ", "us"])).toEqual(["DE", "GB", "US"])
  })

  it("is no list for anything that is not a list of country codes, or an empty one", () => {
    for (const value of [null, "DE", 42, {}, [], ["DE", "Germany"], ["DE", 7], ["D"], ["US-CA"]]) {
      expect(parseEmailOffCountries(value), JSON.stringify(value)).toBeNull()
    }
  })
})

describe("emailOffCountriesError (the admin write)", () => {
  it("accepts a list of codes", () => {
    expect(emailOffCountriesError(["DE", "gb"])).toBeNull()
  })

  it("refuses anything a reader would not take as written, and an empty list, so no country is ticked by a slip", () => {
    for (const value of ["DE", ["Germany"], ["DE", ""], [1], null, { DE: true }, []]) {
      expect(emailOffCountriesError(value), JSON.stringify(value)).toMatch(WELCOME_EMAIL_OFF_COUNTRIES_KEY)
    }
  })
})

describe("getEmailOptInConfig", () => {
  it("is the built-in list when no row exists", async () => {
    mockRow(undefined)
    expect((await getEmailOptInConfig()).offCountries).toEqual(EMAIL_OFF_DEFAULT_COUNTRIES)
  })

  it("takes the admin's list in place of the built-in one", async () => {
    const { eq } = mockRow(["us", "DE"])
    expect((await getEmailOptInConfig()).offCountries).toEqual(["US", "DE"])
    expect(eq).toHaveBeenCalledWith("key", WELCOME_EMAIL_OFF_COUNTRIES_KEY)
  })

  it("falls back to the built-in list for an empty or unreadable value", async () => {
    for (const value of [[], ["Germany"], "DE"]) {
      invalidateEmailOptInConfigCache()
      mockRow(value)
      expect((await getEmailOptInConfig()).offCountries, JSON.stringify(value)).toEqual(EMAIL_OFF_DEFAULT_COUNTRIES)
    }
  })

  it("falls back to the built-in list when the read fails, and never throws", async () => {
    mockRow(undefined, { message: "db down" })
    expect((await getEmailOptInConfig()).offCountries).toEqual(EMAIL_OFF_DEFAULT_COUNTRIES)
    vi.mocked(supabase.from).mockImplementation(() => {
      throw new Error("boom")
    })
    invalidateEmailOptInConfigCache()
    expect((await getEmailOptInConfig()).offCountries).toEqual(EMAIL_OFF_DEFAULT_COUNTRIES)
  })

  it("keeps the last good list through a failed read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      mockRow(["US"])
      expect((await getEmailOptInConfig()).offCountries).toEqual(["US"])
      vi.setSystemTime(Date.now() + 61_000)
      mockRow(undefined, { message: "db down" })
      expect((await getEmailOptInConfig()).offCountries).toEqual(["US"])
    } finally {
      vi.useRealTimers()
    }
  })
})
