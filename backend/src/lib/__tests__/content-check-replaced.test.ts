/**
 * Which jobs had a request prepared with texts the content check answered
 * (`lib/content-check-replaced.ts`). The record is asked only once the
 * database may hold such a request: its mark is set (a save once put a hook in
 * a mode that sends answered texts), this environment's settings put one in
 * such a mode now, or the settings cannot be read. Then it is asked whatever
 * checker this process has. A job read and a run's copy withhold on an
 * unknown answer; a send goes on. The record's reader is stubbed (its own
 * answers: content-check-audit.test.ts); the settings are the cached ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const audit = vi.hoisted(() => ({ read: vi.fn(async (_ids: readonly string[], _supplier?: string): Promise<Set<string> | null> => new Set<string>()) }))
vi.mock("../content-check-audit.js", () => ({ jobsWithRequestTextReplaced: audit.read }))
// The cached settings: the database's mark, this environment's hooks, and a read that failed (defaults
// returned, flagged as such — the real failure; getAppSettings does not throw for it).
const settings = vi.hoisted(() => ({ marked: false as boolean | undefined, request: "off", result: "off", failed: false, throws: false }))
const failedReads = vi.hoisted(() => new WeakSet<object>())
vi.mock("../app-settings.js", () => ({
  getAppSettings: async () => {
    if (settings.throws) throw new Error("settings unreadable")
    const read = {
      content_check_settings: { request: settings.request, result: settings.result, suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} },
      ...(settings.marked === undefined || settings.failed ? {} : { content_check_replacements_applied: settings.marked }),
    }
    if (settings.failed) failedReads.add(read)
    return read
  },
  settingsReadFailed: (read: object) => failedReads.has(read),
}))

import { clearContentChecker, registerContentChecker } from "../content-check.js"
import { _resetUnreadableLogForTests, jobRequestTextReplaced, jobsWithFailureCopyWithheld, jobsWithWordsWithheld, runCopyWithheld } from "../content-check-replaced.js"
import { _resetReplacementsMarkForTests } from "../content-check-mark.js"

const A = "00000000-0000-4000-8000-0000000000a1"
const B = "00000000-0000-4000-8000-0000000000b2"

beforeEach(() => {
  Object.assign(settings, { marked: false, request: "off", result: "off", failed: false, throws: false })
  audit.read.mockReset()
  audit.read.mockImplementation(async () => new Set<string>())
  _resetUnreadableLogForTests()
  _resetReplacementsMarkForTests()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  clearContentChecker()
  vi.restoreAllMocks()
})

describe("the database never held a request sent with answered texts", () => {
  it.each([
    ["hooks off, no mark", { marked: undefined }],
    ["hooks off, the mark saved false", { marked: false }],
    ["the request hook in record mode", { request: "record" }],
    ["the result hook in record mode", { result: "record" }],
  ])("%s: the record is never read, even with a checker here; every job reads, copies and sends as it is", async (_label, over) => {
    Object.assign(settings, over)
    registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, check: async () => ({ outcome: "pass" }) as never })
    audit.read.mockImplementation(async () => null)
    expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set())
    expect(await runCopyWithheld(A)).toBe(false)
    expect(await jobRequestTextReplaced(A, "alternate-route")).toBe(false)
    expect(audit.read).not.toHaveBeenCalled()
  })
})

describe("the database may hold one", () => {
  it.each([
    ["the mark is set", { marked: true }],
    ["the request hook in enforce mode now", { request: "enforce" }],
    ["the result hook in enforce mode now", { result: "enforce" }],
    ["the settings could not be read (defaults returned)", { failed: true }],
    ["the settings read threw", { throws: true }],
  ])("%s: the record is read, with no checker in this process", async (_label, over) => {
    Object.assign(settings, over)
    audit.read.mockImplementation(async () => new Set([A]))
    expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set([A]))
    expect(audit.read).toHaveBeenCalledWith([A, B], undefined)
  })

  describe("with the mark set", () => {
    beforeEach(() => {
      settings.marked = true
    })

    it("a job read: one read for its jobs, each named once; the answered job withheld, the other kept", async () => {
      audit.read.mockImplementation(async () => new Set([B]))
      expect(await jobsWithWordsWithheld([A, B, A])).toEqual(new Set([B]))
      expect(audit.read).toHaveBeenCalledOnce()
    })

    it("no jobs: nothing read", async () => {
      expect(await jobsWithWordsWithheld([])).toEqual(new Set())
      expect(audit.read).not.toHaveBeenCalled()
    })

    it("a run's copy: the record's answer", async () => {
      audit.read.mockImplementation(async () => new Set([A]))
      expect(await runCopyWithheld(A)).toBe(true)
      expect(await runCopyWithheld(B)).toBe(false)
    })

    it("a send asks of the named supplier's checks alone", async () => {
      audit.read.mockImplementation(async (_ids, supplier) => (supplier === "alternate-route" ? new Set([A]) : new Set([A, B])))
      expect(await jobRequestTextReplaced(A, "alternate-route")).toBe(true)
      expect(await jobRequestTextReplaced(B, "alternate-route")).toBe(false)
      expect(audit.read).toHaveBeenLastCalledWith([B], "alternate-route")
    })

    it("a database without the record's table (the reader answers none): nothing withheld, nothing refused", async () => {
      expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set())
      expect(await runCopyWithheld(A)).toBe(false)
      expect(await jobRequestTextReplaced(A, "alternate-route")).toBe(false)
    })

    it("a record that cannot be read: every job withheld from that read and no run copy, asked again next time", async () => {
      audit.read.mockImplementation(async () => null)
      expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set([A, B]))
      expect(await runCopyWithheld(A)).toBe(true)
      audit.read.mockImplementation(async () => new Set([A]))
      expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set([A]))
      expect(audit.read).toHaveBeenCalledTimes(3)
    })

    it("a send asking a record that cannot be read goes on as it would", async () => {
      audit.read.mockImplementation(async () => null)
      expect(await jobRequestTextReplaced(A, "alternate-route")).toBe(false)
    })

    it("reads of a record that cannot be read log one line a minute, not one each", async () => {
      audit.read.mockImplementation(async () => null)
      const start = Date.now()
      const clock = vi.spyOn(Date, "now").mockReturnValue(start)
      for (let i = 0; i < 5; i++) await jobsWithWordsWithheld([A])
      await jobRequestTextReplaced(A, "alternate-route")
      expect(console.warn).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(start + 59_999)
      await jobsWithWordsWithheld([A])
      expect(console.warn).toHaveBeenCalledTimes(1)
      // A minute on: one more line, counting the reads it stood for.
      clock.mockReturnValue(start + 60_000)
      await jobsWithWordsWithheld([A])
      expect(console.warn).toHaveBeenCalledTimes(2)
      expect(console.warn).toHaveBeenLastCalledWith(expect.stringContaining("7 such read(s)"))
    })
  })
})

describe("a settings read that fails", () => {
  it("after this process read the mark unset: the record is not read, and every job reads and copies as it is", async () => {
    expect(await jobsWithWordsWithheld([A])).toEqual(new Set())
    settings.failed = true
    audit.read.mockImplementation(async () => new Set([A]))
    expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set())
    expect(await runCopyWithheld(A)).toBe(false)
    expect(await jobRequestTextReplaced(A, "alternate-route")).toBe(false)
    expect(audit.read).not.toHaveBeenCalled()
  })

  it("after this process read the mark set: the record is asked", async () => {
    settings.marked = true
    expect(await jobsWithWordsWithheld([B])).toEqual(new Set())
    Object.assign(settings, { marked: false, failed: true })
    audit.read.mockImplementation(async () => new Set([A]))
    expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set([A]))
    expect(audit.read).toHaveBeenLastCalledWith([A, B], undefined)
  })

  describe("in a process that has never read the mark, with the record unreadable too", () => {
    beforeEach(() => {
      settings.failed = true
      audit.read.mockImplementation(async () => null)
    })

    it("a read withholds every job's failure text from that read", async () => {
      expect(await jobsWithWordsWithheld([A, B])).toEqual(new Set([A, B]))
    })

    it("a copy others read (a run's state, a graph, a stage) keeps each job's own text", async () => {
      expect(await jobsWithFailureCopyWithheld([A, B])).toEqual(new Set())
      expect(await runCopyWithheld(A)).toBe(false)
      expect(audit.read).toHaveBeenCalled()
    })

    it("a record that does answer still decides the copy", async () => {
      audit.read.mockImplementation(async () => new Set([A]))
      expect(await jobsWithFailureCopyWithheld([A, B])).toEqual(new Set([A]))
    })
  })

  it("with the mark known set and the record unreadable: no copy of any job's failure text (today's rule)", async () => {
    settings.marked = true
    audit.read.mockImplementation(async () => null)
    expect(await jobsWithFailureCopyWithheld([A, B])).toEqual(new Set([A, B]))
    expect(await runCopyWithheld(A)).toBe(true)
  })
})
