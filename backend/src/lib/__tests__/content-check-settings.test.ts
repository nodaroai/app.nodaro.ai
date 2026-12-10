/**
 * The content check's settings (`lib/content-check-settings.ts`): one row per
 * environment, everything off by default, read field by field (decided
 * 2026-12-08); each hook may be set to "enforce" too (decided 2026-12-09).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => {
  const mockSelect = vi.fn()
  const mockFrom = vi.fn().mockReturnValue({ select: mockSelect })
  return { supabase: { from: mockFrom } }
})

vi.mock("@/lib/app-settings-version.js", () => ({
  appSettingsVersion: async () => null,
  appSettingsChangedSince: async () => false,
  forgetAppSettingsVersion: () => {},
}))

import {
  CONTENT_CHECK_REPLACEMENTS_KEY,
  contentCheckSettingsApplyReplacement,
  contentCheckSettingsKey,
  contentCheckSettingsSchema,
  defaultContentCheckSettings,
  parseContentCheckSettings,
  CURRENT_CONTENT_CHECK_SETTINGS_MS,
  currentContentCheckSettings,
  hookModeFor,
  settingsOfSave,
  supplierChecked,
} from "../content-check-settings.js"
import { getAppSettings, invalidateSettingsCache } from "@/lib/app-settings.js"
import { supabase } from "@/lib/supabase.js"

const mockFrom = supabase.from as ReturnType<typeof vi.fn>
const mockSelect = (mockFrom as (...args: unknown[]) => Record<string, ReturnType<typeof vi.fn>>)().select as ReturnType<typeof vi.fn>

const OFF = { request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} }

describe("defaults", () => {
  it("everything is off", () => {
    expect(defaultContentCheckSettings()).toEqual(OFF)
  })

  it("a fresh object each call", () => {
    const a = defaultContentCheckSettings()
    expect(a).not.toBe(defaultContentCheckSettings())
    expect(a.suppliers).not.toBe(defaultContentCheckSettings().suppliers)
    expect(a.checker).not.toBe(defaultContentCheckSettings().checker)
  })
})

describe("the key", () => {
  const saved = { RUNTIME_ENV: process.env.RUNTIME_ENV, RAILWAY_ENVIRONMENT_NAME: process.env.RAILWAY_ENVIRONMENT_NAME }
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it("names the environment", () => {
    expect(contentCheckSettingsKey("staging")).toBe("content_check_settings:staging")
    process.env.RUNTIME_ENV = "example-env"
    expect(contentCheckSettingsKey()).toBe("content_check_settings:example-env")
  })
})

describe("the tolerant read", () => {
  it("reads a whole row", () => {
    const row = { request: "record", result: "record", suppliers: { alternateRoute: true, fal: true, replicate: false, kie: "enforce" }, checker: { alpha: 4, beta: "two" } }
    expect(parseContentCheckSettings(row)).toEqual(row)
  })

  // The default provider's own request mode (decided 2026-12-10): a row saved before it existed reads it as off.
  it("a row saved before the default provider's mode existed reads it as off, whatever else it turns on", () => {
    const before = { request: "enforce", result: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true }, checker: {} }
    const parsed = parseContentCheckSettings(before)
    expect(parsed.suppliers).toEqual({ alternateRoute: true, fal: true, replicate: true, kie: "off" })
    expect(supplierChecked(parsed, "kie")).toBe(false)
    expect(hookModeFor(parsed, "request", "kie")).toBe("off")
    for (const kie of [true, false, 1, null, {}, "ENFORCE", ""]) expect(parseContentCheckSettings({ suppliers: { kie } }).suppliers.kie, JSON.stringify(kie)).toBe("off")
    for (const kie of ["off", "record", "enforce"] as const) expect(parseContentCheckSettings({ suppliers: { kie } }).suppliers.kie).toBe(kie)
    // A newer build's mode word: checked and recorded, never skipped.
    expect(parseContentCheckSettings({ suppliers: { kie: "review_first" } }).suppliers.kie).toBe("record")
  })

  it("anything not an object is the default", () => {
    for (const raw of [null, undefined, "record", 3, ["record"]]) expect(parseContentCheckSettings(raw)).toEqual(OFF)
  })

  it("each field that does not parse is its own default; the rest is kept", () => {
    expect(parseContentCheckSettings({ request: "record", result: 7, suppliers: { fal: true, replicate: "yes" }, checker: [1] })).toEqual({
      request: "record",
      result: "off",
      suppliers: { alternateRoute: false, fal: true, replicate: false, kie: "off" },
      checker: {},
    })
  })

  it("each hook reads its own mode, enforce included", () => {
    expect(parseContentCheckSettings({ request: "enforce", result: "record" })).toMatchObject({ request: "enforce", result: "record" })
    expect(parseContentCheckSettings({ request: "record", result: "enforce" })).toMatchObject({ request: "record", result: "enforce" })
    expect(parseContentCheckSettings({ request: "off", result: "off" })).toMatchObject({ request: "off", result: "off" })
  })

  // A newer build's mode, saved where this build reads it: checked and recorded, never skipped.
  it("a mode word this build does not know reads as record; anything that is not a mode word reads as off", () => {
    expect(parseContentCheckSettings({ request: "enforcing", result: "review_first" })).toMatchObject({ request: "record", result: "record" })
    for (const value of ["ENFORCE", "", " record", 1, true, null, { mode: "record" }, "x".repeat(41)]) {
      expect(parseContentCheckSettings({ request: value, result: value }), JSON.stringify(value)).toMatchObject({ request: "off", result: "off" })
    }
  })

  it("the checker's own settings are copied, never shared with the row", () => {
    const raw = { checker: { alpha: 1 } }
    const parsed = parseContentCheckSettings(raw)
    expect(parsed.checker).toEqual({ alpha: 1 })
    expect(parsed.checker).not.toBe(raw.checker)
  })
})

describe("the save shape", () => {
  it("accepts off, record and enforce for each hook, and nothing else", () => {
    expect(contentCheckSettingsSchema.safeParse(OFF).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, request: "record" }).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, request: "enforce" }).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, result: "enforce" }).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, request: "enforce", result: "enforce" }).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, request: "block" }).success).toBe(false)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, suppliers: { fal: true } }).success).toBe(false)
  })

  it("a save may leave the default provider's mode out (a page from before it), and the stored one is kept", () => {
    const { kie: _kie, ...threeSwitches } = OFF.suppliers
    const asked = contentCheckSettingsSchema.parse({ ...OFF, suppliers: { ...threeSwitches, fal: true } })
    const storedEnforce = parseContentCheckSettings({ suppliers: { kie: "enforce" } })
    expect(settingsOfSave(asked, storedEnforce).suppliers).toEqual({ alternateRoute: false, fal: true, replicate: false, kie: "enforce" })
    expect(settingsOfSave(asked, parseContentCheckSettings(null)).suppliers.kie).toBe("off")
    // A save that names it decides it.
    for (const kie of ["off", "record", "enforce"] as const) {
      const named = contentCheckSettingsSchema.parse({ ...OFF, suppliers: { ...threeSwitches, kie } })
      expect(settingsOfSave(named, storedEnforce).suppliers.kie).toBe(kie)
    }
    for (const kie of ["on", true, false, "block"]) expect(contentCheckSettingsSchema.safeParse({ ...OFF, suppliers: { ...threeSwitches, kie } }).success, String(kie)).toBe(false)
  })
})

describe("supplier switches", () => {
  it("each supplier reads its own switch", () => {
    const s = parseContentCheckSettings({ suppliers: { alternateRoute: true, fal: false, replicate: true, kie: "record" } })
    expect(supplierChecked(s, "alternate-route")).toBe(true)
    expect(supplierChecked(s, "fal")).toBe(false)
    expect(supplierChecked(s, "replicate")).toBe(true)
    expect(supplierChecked(s, "kie")).toBe(true)
    expect(supplierChecked(parseContentCheckSettings({ suppliers: { alternateRoute: true, fal: true, replicate: true } }), "kie")).toBe(false)
  })
})

describe("the mode each hook runs in", () => {
  it("the default provider's requests run in its own mode, never the request hook's; its results never run", () => {
    for (const request of ["off", "record", "enforce"] as const) {
      for (const kie of ["off", "record", "enforce"] as const) {
        const s = parseContentCheckSettings({ request, result: "enforce", suppliers: { kie } })
        expect(hookModeFor(s, "request", "kie"), `${request}/${kie}`).toBe(kie)
        expect(hookModeFor(s, "result", "kie"), `${request}/${kie}`).toBe("off")
      }
    }
  })

  it("every other supplier runs in the hook's mode while its switch is on", () => {
    const s = parseContentCheckSettings({ request: "enforce", result: "record", suppliers: { alternateRoute: true, fal: false, replicate: true, kie: "record" } })
    expect(hookModeFor(s, "request", "alternate-route")).toBe("enforce")
    expect(hookModeFor(s, "result", "replicate")).toBe("record")
    expect(hookModeFor(s, "request", "fal")).toBe("off")
    expect(hookModeFor(s, "request")).toBe("enforce")
    expect(hookModeFor(s, "result")).toBe("record")
  })

  it("the default provider in enforce is a mode that sends answered texts; in record it is not", () => {
    expect(contentCheckSettingsApplyReplacement(parseContentCheckSettings({ suppliers: { kie: "enforce" } }))).toBe(true)
    expect(contentCheckSettingsApplyReplacement(parseContentCheckSettings({ request: "record", result: "record", suppliers: { kie: "record" } }))).toBe(false)
  })
})

describe("through getAppSettings", () => {
  const saved = process.env.RUNTIME_ENV
  beforeEach(() => {
    vi.clearAllMocks()
    invalidateSettingsCache()
    process.env.RUNTIME_ENV = "example-env"
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.RUNTIME_ENV
    else process.env.RUNTIME_ENV = saved
    invalidateSettingsCache()
  })

  it("is off when no row is saved", async () => {
    mockSelect.mockResolvedValueOnce({ data: [], error: null })
    expect((await getAppSettings()).content_check_settings).toEqual(OFF)
  })

  it("reads this environment's row and never another's", async () => {
    mockSelect.mockResolvedValueOnce({
      data: [
        { key: "content_check_settings:other-env", value: { request: "record", result: "record" } },
        { key: "content_check_settings:example-env", value: { result: "record", suppliers: { replicate: true } } },
      ],
      error: null,
    })
    expect((await getAppSettings()).content_check_settings).toEqual({
      request: "off",
      result: "record",
      suppliers: { alternateRoute: false, fal: false, replicate: true, kie: "off" },
      checker: {},
    })
  })

  it("only another environment's row: off here", async () => {
    mockSelect.mockResolvedValueOnce({ data: [{ key: "content_check_settings:other-env", value: { request: "record" } }], error: null })
    expect((await getAppSettings()).content_check_settings).toEqual(OFF)
  })

  // What a send to the default provider reads with no await (decided 2026-12-10).
  it("the window settings are held current is the settings version's own", async () => {
    const { APP_SETTINGS_VERSION_MEMO_MS } = await vi.importActual<typeof import("../app-settings-version.js")>("../app-settings-version.js")
    expect(CURRENT_CONTENT_CHECK_SETTINGS_MS).toBe(APP_SETTINGS_VERSION_MEMO_MS)
  })

  it("a read leaves the settings held as current for the version's window; a save here forgets them at once", async () => {
    expect(currentContentCheckSettings()).toBeNull()
    mockSelect.mockResolvedValueOnce({ data: [{ key: "content_check_settings:example-env", value: { request: "record", suppliers: { kie: "record" } } }], error: null })
    const read = (await getAppSettings()).content_check_settings
    expect(currentContentCheckSettings()).toBe(read)
    invalidateSettingsCache()
    expect(currentContentCheckSettings()).toBeNull()
  })
})

describe("the database's mark that a hook was saved in a mode that sends answered texts, through getAppSettings", () => {
  const saved = process.env.RUNTIME_ENV
  beforeEach(() => {
    vi.clearAllMocks()
    invalidateSettingsCache()
    process.env.RUNTIME_ENV = "example-env"
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.RUNTIME_ENV
    else process.env.RUNTIME_ENV = saved
    invalidateSettingsCache()
  })

  async function markWith(rows: Array<{ key: string; value: unknown }>): Promise<boolean | undefined> {
    mockSelect.mockResolvedValueOnce({ data: rows, error: null })
    return (await getAppSettings()).content_check_replacements_applied
  }

  it("absent with no row, with its row not true, and with every environment's hooks off or recording", async () => {
    expect(await markWith([])).toBeUndefined()
    invalidateSettingsCache()
    expect(await markWith([{ key: CONTENT_CHECK_REPLACEMENTS_KEY, value: false }])).toBeUndefined()
    invalidateSettingsCache()
    expect(await markWith([
      { key: "content_check_settings:example-env", value: { request: "record", result: "off" } },
      { key: "content_check_settings:other-env", value: { request: "record", result: "record" } },
    ])).toBeUndefined()
  })

  it("set by its row", async () => {
    expect(await markWith([{ key: CONTENT_CHECK_REPLACEMENTS_KEY, value: true }])).toBe(true)
  })

  it("set by any environment's row that puts a hook in enforce, whatever order the rows come in", async () => {
    expect(await markWith([
      { key: "content_check_settings:other-env", value: { result: "enforce" } },
      { key: CONTENT_CHECK_REPLACEMENTS_KEY, value: false },
    ])).toBe(true)
    invalidateSettingsCache()
    expect(await markWith([{ key: "content_check_settings:example-env", value: { request: "enforce" } }])).toBe(true)
    // The default provider's own mode in enforce counts too; in record it does not.
    invalidateSettingsCache()
    expect(await markWith([{ key: "content_check_settings:other-env", value: { suppliers: { kie: "enforce" } } }])).toBe(true)
    invalidateSettingsCache()
    expect(await markWith([{ key: "content_check_settings:example-env", value: { suppliers: { kie: "record" } } }])).toBeUndefined()
  })
})
