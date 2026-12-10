// EXTEND_VIDEO_STORES_TASK: whether a followed Extend Video stores its provider
// task on the job here (decided 2026-12-10).
//
// `off` (the default) sends exactly as every release before it, so a release
// that carries the readers changes no send until a deployment turns the
// writers on. The parse is strict: a value that is neither refuses to boot.
import { describe, it, expect } from "vitest"
import { config, envSchema } from "../config.js"
import { extendVideoStoresTaskBootLine, extendVideoStoresTaskOn } from "../extend-video-stores-task-setting.js"

const parse = (value: unknown) => envSchema.shape.EXTEND_VIDEO_STORES_TASK.safeParse(value)

describe("EXTEND_VIDEO_STORES_TASK parsing", () => {
  it("is off when unset: a deployment that never set it stores no extend task", () => {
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

  it.each(["onn", "true", "false", "0", "1", "yes", "no"])("refuses %j: the boot fails rather than guess a side", (raw) => {
    expect(parse(raw).success).toBe(false)
  })

  it("a typo stops the whole configuration, as any invalid variable does", () => {
    expect(envSchema.safeParse({ ...process.env, EXTEND_VIDEO_STORES_TASK: "onn" }).success).toBe(false)
    expect(envSchema.safeParse({ ...process.env, EXTEND_VIDEO_STORES_TASK: "on" }).success).toBe(true)
  })
})

describe("extendVideoStoresTaskOn() — the one place the setting is read", () => {
  const withMode = (mode: unknown, run: () => void): void => {
    const settings = config as Record<string, unknown>
    const before = settings.EXTEND_VIDEO_STORES_TASK
    try {
      settings.EXTEND_VIDEO_STORES_TASK = mode
      run()
    } finally {
      settings.EXTEND_VIDEO_STORES_TASK = before
    }
  }

  it("is false in a process that never set it", () => {
    expect(config.EXTEND_VIDEO_STORES_TASK).toBe("off")
    expect(extendVideoStoresTaskOn()).toBe(false)
  })

  it("is read at call time, and only `on` turns it on (a stub config with no such field reads as off)", () => {
    withMode("on", () => expect(extendVideoStoresTaskOn()).toBe(true))
    withMode("off", () => expect(extendVideoStoresTaskOn()).toBe(false))
    withMode(undefined, () => expect(extendVideoStoresTaskOn()).toBe(false))
  })

  it("the boot line names the process and the mode in effect", () => {
    withMode("on", () => expect(extendVideoStoresTaskBootLine("worker")).toMatch(/^\[extend-video\] worker: .*stores its provider task.*EXTEND_VIDEO_STORES_TASK=on/))
    withMode("off", () => expect(extendVideoStoresTaskBootLine("worker")).toMatch(/^\[extend-video\] worker: .*stores no provider task.*EXTEND_VIDEO_STORES_TASK is off/))
  })
})
