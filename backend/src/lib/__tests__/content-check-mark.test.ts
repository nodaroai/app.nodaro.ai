/**
 * The database's mark as a process knows it (lib/content-check-mark.ts): what
 * the cached settings say, and, when a settings read fails, what this process
 * last read. A mark read set stays set for good; an unset one stays trusted
 * for the settings cache's TTL from the last successful read, then reads as
 * "unreadable"; so does the mark in a process that has never read the
 * settings. The settings are stubbed, a failed read as the real one
 * fails (defaults returned, flagged; getAppSettings does not throw for it).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const settings = vi.hoisted(() => ({ marked: false, request: "off", failed: false, throws: false }))
const failedReads = vi.hoisted(() => new WeakSet<object>())
vi.mock("../app-settings.js", () => ({
  getAppSettings: async () => {
    if (settings.throws) throw new Error("settings unreadable")
    const read = {
      content_check_settings: { request: settings.request, result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} },
      ...(settings.failed || !settings.marked ? {} : { content_check_replacements_applied: true }),
    }
    if (settings.failed) failedReads.add(read)
    return read
  },
  settingsReadFailed: (read: object) => failedReads.has(read),
}))

import { UNSET_TRUSTED_FOR_MS, _resetReplacementsMarkForTests, replacementsMark } from "../content-check-mark.js"

beforeEach(() => {
  Object.assign(settings, { marked: false, request: "off", failed: false, throws: false })
  _resetReplacementsMarkForTests()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("replacementsMark", () => {
  it("answers what the settings say: the mark's row, or this environment's hook in enforce", async () => {
    expect(await replacementsMark()).toBe("unset")
    settings.marked = true
    expect(await replacementsMark()).toBe("set")
    _resetReplacementsMarkForTests()
    Object.assign(settings, { marked: false, request: "enforce" })
    expect(await replacementsMark()).toBe("set")
  })

  it.each([["failed (defaults returned)", { failed: true }], ["threw", { throws: true }]])(
    "a process that has never read the settings, whose read %s: unreadable",
    async (_label, over) => {
      Object.assign(settings, over)
      expect(await replacementsMark()).toBe("unreadable")
    },
  )

  it.each([["failed", { failed: true }], ["threw", { throws: true }]])("read unset, then a refresh that %s within the bound: still unset", async (_label, over) => {
    expect(await replacementsMark()).toBe("unset")
    Object.assign(settings, over)
    expect(await replacementsMark()).toBe("unset")
  })

  it("read set, then a refresh that fails, or one that reads unset: still set (the mark is never cleared)", async () => {
    settings.marked = true
    expect(await replacementsMark()).toBe("set")
    Object.assign(settings, { marked: false, failed: true })
    expect(await replacementsMark()).toBe("set")
    settings.failed = false
    expect(await replacementsMark()).toBe("set")
  })

  it("read unset, then set: set from that read on", async () => {
    expect(await replacementsMark()).toBe("unset")
    settings.marked = true
    expect(await replacementsMark()).toBe("set")
    settings.failed = true
    expect(await replacementsMark()).toBe("set")
  })
})

describe("how long a mark read unset is trusted while reads fail", () => {
  it("the settings cache's TTL", async () => {
    const actual = await vi.importActual<typeof import("../app-settings.js")>("../app-settings.js")
    expect(UNSET_TRUSTED_FOR_MS).toBe(actual.APP_SETTINGS_CACHE_TTL_MS)
  })

  it("unset up to the bound from the last successful read, then unreadable; a read that succeeds again restarts it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-09T10:00:00Z"))
    expect(await replacementsMark()).toBe("unset")
    settings.failed = true
    vi.setSystemTime(Date.now() + UNSET_TRUSTED_FOR_MS)
    expect(await replacementsMark()).toBe("unset")
    vi.setSystemTime(Date.now() + 1)
    expect(await replacementsMark()).toBe("unreadable")
    settings.failed = false
    expect(await replacementsMark()).toBe("unset")
    settings.failed = true
    expect(await replacementsMark()).toBe("unset")
  })

  it("a mark read set stays set past the bound", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-09T10:00:00Z"))
    settings.marked = true
    expect(await replacementsMark()).toBe("set")
    settings.failed = true
    vi.setSystemTime(Date.now() + UNSET_TRUSTED_FOR_MS * 10)
    expect(await replacementsMark()).toBe("set")
  })
})
