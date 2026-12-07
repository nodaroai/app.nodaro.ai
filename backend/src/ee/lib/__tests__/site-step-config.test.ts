import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/app-settings-version.js", () => ({
  appSettingsChangedSince: vi.fn().mockResolvedValue(false),
  appSettingsVersion: vi.fn().mockResolvedValue(1),
  forgetAppSettingsVersion: vi.fn(),
}))

import {
  getSiteStepConfig,
  invalidateSiteStepConfigCache,
  isSiteStepOffIn,
  parseSiteStepOffCountries,
  SITE_STEPS_OFF_COUNTRIES_KEY,
  SITE_STEPS_UNIQUE_PERIODS_KEY,
  siteStepOffCountriesError,
} from "../site-step-config.js"
import { supabase } from "../../../lib/supabase.js"
import { appSettingsChangedSince } from "../../../lib/app-settings-version.js"

function mockRow(value: unknown, error: unknown = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: value === undefined ? null : { key: SITE_STEPS_OFF_COUNTRIES_KEY, value }, error })
  const eq = vi.fn().mockReturnValue({ maybeSingle })
  const select = vi.fn().mockReturnValue({ eq })
  vi.mocked(supabase.from).mockReturnValue({ select } as never)
  return { eq, maybeSingle }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(appSettingsChangedSince).mockResolvedValue(false)
  invalidateSiteStepConfigCache()
})

describe("parseSiteStepOffCountries", () => {
  it("takes two-letter codes, trimmed and in capitals, an empty list, and the all-places mark", () => {
    expect(parseSiteStepOffCountries([" de", "GB "])).toEqual(["DE", "GB"])
    expect(parseSiteStepOffCountries([])).toEqual([])
    expect(parseSiteStepOffCountries(["*"])).toEqual(["*"])
  })

  it("is no list for anything else", () => {
    for (const value of [null, "DE", 42, {}, ["Germany"], ["DE", 7], ["D"], ["US-CA"], ["**"]]) {
      expect(parseSiteStepOffCountries(value), JSON.stringify(value)).toBeNull()
    }
  })
})

describe("siteStepOffCountriesError (the admin write)", () => {
  it("accepts codes, an empty list (counted everywhere) and the all-places mark", () => {
    for (const value of [["DE", "gb"], [], ["*"]]) expect(siteStepOffCountriesError(value), JSON.stringify(value)).toBeNull()
  })

  it("refuses anything the reader would not take as written", () => {
    for (const value of ["DE", ["Germany"], ["DE", ""], [1], null, { DE: true }]) {
      expect(siteStepOffCountriesError(value), JSON.stringify(value)).toMatch(SITE_STEPS_OFF_COUNTRIES_KEY)
    }
  })
})

describe("isSiteStepOffIn", () => {
  it("is off in a listed country, everywhere under '*', and nowhere by default", () => {
    expect(isSiteStepOffIn({ offCountries: ["DE"] }, "DE")).toBe(true)
    expect(isSiteStepOffIn({ offCountries: ["DE"] }, "FR")).toBe(false)
    expect(isSiteStepOffIn({ offCountries: ["DE"] }, null)).toBe(false)
    expect(isSiteStepOffIn({ offCountries: ["*"] }, "FR")).toBe(true)
    expect(isSiteStepOffIn({ offCountries: ["*"] }, null)).toBe(true)
    expect(isSiteStepOffIn({ offCountries: [] }, "DE")).toBe(false)
  })
})

describe("getSiteStepConfig", () => {
  it("counts everywhere when no row exists", async () => {
    mockRow(undefined)
    expect((await getSiteStepConfig()).offCountries).toEqual([])
  })

  it("takes the admin's list", async () => {
    const { eq } = mockRow(["de", "*"])
    expect((await getSiteStepConfig()).offCountries).toEqual(["DE", "*"])
    expect(eq).toHaveBeenCalledWith("key", SITE_STEPS_OFF_COUNTRIES_KEY)
  })

  it("counts everywhere for a value it cannot read", async () => {
    mockRow("DE")
    expect((await getSiteStepConfig()).offCountries).toEqual([])
  })

  it("reads once within the cache, and again after a settings change", async () => {
    const { maybeSingle } = mockRow(["DE"])
    await getSiteStepConfig()
    await getSiteStepConfig()
    // One read of each of its two rows.
    expect(maybeSingle).toHaveBeenCalledTimes(2)
    vi.mocked(appSettingsChangedSince).mockResolvedValue(true)
    await getSiteStepConfig()
    expect(maybeSingle).toHaveBeenCalledTimes(4)
  })

  it("counts different browsers per week and month only when the admin's row is true", async () => {
    const rows: Record<string, unknown> = { [SITE_STEPS_OFF_COUNTRIES_KEY]: [], [SITE_STEPS_UNIQUE_PERIODS_KEY]: true }
    const select = vi.fn().mockReturnValue({
      eq: (_column: string, key: string) => ({ maybeSingle: async () => ({ data: key in rows ? { key, value: rows[key] } : null, error: null }) }),
    })
    vi.mocked(supabase.from).mockReturnValue({ select } as never)
    expect((await getSiteStepConfig()).uniquePeriods).toBe(true)
    for (const value of [false, "true", 1, undefined]) {
      invalidateSiteStepConfigCache()
      if (value === undefined) delete rows[SITE_STEPS_UNIQUE_PERIODS_KEY]
      else rows[SITE_STEPS_UNIQUE_PERIODS_KEY] = value
      expect((await getSiteStepConfig()).uniquePeriods, String(value)).toBe(false)
    }
  })

  it("keeps the last good list when a read fails, and never throws", async () => {
    mockRow(["DE"])
    expect((await getSiteStepConfig()).offCountries).toEqual(["DE"])
    vi.mocked(appSettingsChangedSince).mockResolvedValue(true)
    mockRow(undefined, { message: "down" })
    expect((await getSiteStepConfig()).offCountries).toEqual(["DE"])
    invalidateSiteStepConfigCache()
    vi.mocked(supabase.from).mockImplementation(() => {
      throw new Error("boom")
    })
    expect((await getSiteStepConfig()).offCountries).toEqual([])
  })
})
