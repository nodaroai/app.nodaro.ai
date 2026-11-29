// DELETED_JOB_FILE_REMOVAL: whether a job deleted for good takes its result
// files with it on this deployment.
//
// `off` (the default) leaves them in storage, as every release before that
// removal did, so a release that carries it changes nothing until a deployment
// turns it on. The parse is strict: a value that is neither refuses to boot,
// because a typo must not silently delete.
import { describe, it, expect, vi } from "vitest"
import { config, envSchema } from "../config.js"
import { deletedJobFileRemovalBootLine, deletedJobFileRemovalOn } from "../deleted-job-file-removal-setting.js"
import { logStorageDeletesAtBoot } from "../storage-deletes-setting.js"

const parse = (value: unknown) => envSchema.shape.DELETED_JOB_FILE_REMOVAL.safeParse(value)

describe("DELETED_JOB_FILE_REMOVAL parsing", () => {
  it("is off when unset: a deployment that never set it removes no result file", () => {
    const result = parse(undefined)
    expect(result.success).toBe(true)
    expect(result.data).toBe("off")
  })

  it.each([
    ["", "off"],
    ["   ", "off"],
    ["off", "off"],
    ["OFF", "off"],
    ["on", "on"],
    [" On ", "on"],
  ])("reads %j as %s (a blank line in an env file is unset)", (raw, want) => {
    const result = parse(raw)
    expect(result.success).toBe(true)
    expect(result.data).toBe(want)
  })

  it.each(["skip", "onn", "true", "false", "0", "1", "yes", "no"])("refuses %j: the boot fails rather than guess a side", (raw) => {
    expect(parse(raw).success).toBe(false)
  })

  it("a typo stops the whole configuration, as any invalid variable does", () => {
    expect(envSchema.safeParse({ ...process.env, DELETED_JOB_FILE_REMOVAL: "onn" }).success).toBe(false)
    expect(envSchema.safeParse({ ...process.env, DELETED_JOB_FILE_REMOVAL: "on" }).success).toBe(true)
  })
})

describe("deletedJobFileRemovalOn() — the one place the setting is read", () => {
  const withMode = (mode: unknown, run: () => void): void => {
    const settings = config as Record<string, unknown>
    const before = settings.DELETED_JOB_FILE_REMOVAL
    try {
      settings.DELETED_JOB_FILE_REMOVAL = mode
      run()
    } finally {
      settings.DELETED_JOB_FILE_REMOVAL = before
    }
  }

  it("is false in a process that never set it", () => {
    expect(config.DELETED_JOB_FILE_REMOVAL).toBe("off")
    expect(deletedJobFileRemovalOn()).toBe(false)
  })

  it("reads the parsed config at call time, and only `on` turns it on (a config without the field is off)", () => {
    withMode("on", () => expect(deletedJobFileRemovalOn()).toBe(true))
    withMode("off", () => expect(deletedJobFileRemovalOn()).toBe(false))
    withMode(undefined, () => expect(deletedJobFileRemovalOn()).toBe(false))
  })

  it("every process says at boot which mode it runs, naming itself", () => {
    withMode("off", () => expect(deletedJobFileRemovalBootLine("worker")).toBe("[storage] worker: a job deleted for good leaves its result files in storage (DELETED_JOB_FILE_REMOVAL is off)"))
    withMode("on", () => expect(deletedJobFileRemovalBootLine("worker")).toBe("[storage] worker: a job deleted for good takes its result files with it (DELETED_JOB_FILE_REMOVAL=on)"))
  })

  it("the line is logged once by the boot hook every process entry calls, in either mode", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      withMode("off", () => logStorageDeletesAtBoot("server"))
      withMode("on", () => logStorageDeletesAtBoot("server"))
      expect(warn.mock.calls.map((c) => c[0])).toEqual([deletedJobFileRemovalBootLineFor("off"), deletedJobFileRemovalBootLineFor("on")])
    } finally {
      warn.mockRestore()
    }

    function deletedJobFileRemovalBootLineFor(mode: "on" | "off"): string {
      let line = ""
      withMode(mode, () => { line = deletedJobFileRemovalBootLine("server") })
      return line
    }
  })
})
