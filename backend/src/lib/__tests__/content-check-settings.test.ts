/**
 * The content check's settings (`lib/content-check-settings.ts`): one row per
 * environment, everything off by default, read field by field, and "enforce"
 * not accepted yet (decided 2026-12-08).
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
  contentCheckSettingsKey,
  contentCheckSettingsSchema,
  defaultContentCheckSettings,
  parseContentCheckSettings,
  supplierChecked,
} from "../content-check-settings.js"
import { getAppSettings, invalidateSettingsCache } from "@/lib/app-settings.js"
import { supabase } from "@/lib/supabase.js"

const mockFrom = supabase.from as ReturnType<typeof vi.fn>
const mockSelect = (mockFrom as (...args: unknown[]) => Record<string, ReturnType<typeof vi.fn>>)().select as ReturnType<typeof vi.fn>

const OFF = { request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false }, checker: {} }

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
    const row = { request: "record", result: "record", suppliers: { alternateRoute: true, fal: true, replicate: false }, checker: { alpha: 4, beta: "two" } }
    expect(parseContentCheckSettings(row)).toEqual(row)
  })

  it("anything not an object is the default", () => {
    for (const raw of [null, undefined, "record", 3, ["record"]]) expect(parseContentCheckSettings(raw)).toEqual(OFF)
  })

  it("each field that does not parse is its own default; the rest is kept", () => {
    expect(parseContentCheckSettings({ request: "record", result: "sometimes", suppliers: { fal: true, replicate: "yes" }, checker: [1] })).toEqual({
      request: "record",
      result: "off",
      suppliers: { alternateRoute: false, fal: true, replicate: false },
      checker: {},
    })
  })

  it("'enforce' is not accepted yet: that hook reads as off, the other keeps its mode", () => {
    expect(parseContentCheckSettings({ request: "enforce", result: "record" })).toMatchObject({ request: "off", result: "record" })
  })

  it("the checker's own settings are copied, never shared with the row", () => {
    const raw = { checker: { alpha: 1 } }
    const parsed = parseContentCheckSettings(raw)
    expect(parsed.checker).toEqual({ alpha: 1 })
    expect(parsed.checker).not.toBe(raw.checker)
  })
})

describe("the save shape", () => {
  it("accepts off and record, refuses enforce", () => {
    expect(contentCheckSettingsSchema.safeParse(OFF).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, request: "record" }).success).toBe(true)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, request: "enforce" }).success).toBe(false)
    expect(contentCheckSettingsSchema.safeParse({ ...OFF, suppliers: { fal: true } }).success).toBe(false)
  })
})

describe("supplier switches", () => {
  it("each supplier reads its own switch", () => {
    const s = parseContentCheckSettings({ suppliers: { alternateRoute: true, fal: false, replicate: true } })
    expect(supplierChecked(s, "alternate-route")).toBe(true)
    expect(supplierChecked(s, "fal")).toBe(false)
    expect(supplierChecked(s, "replicate")).toBe(true)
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
      suppliers: { alternateRoute: false, fal: false, replicate: true },
      checker: {},
    })
  })

  it("only another environment's row: off here", async () => {
    mockSelect.mockResolvedValueOnce({ data: [{ key: "content_check_settings:other-env", value: { request: "record" } }], error: null })
    expect((await getAppSettings()).content_check_settings).toEqual(OFF)
  })
})
