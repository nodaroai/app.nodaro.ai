/**
 * The address gates' test of the evidence and held prefixes
 * (lib/reserved-storage-paths.ts): asked of a key as stored AND as a path
 * would be read after it, so no spelling that decodes or normalises to one of
 * them gets through.
 */
import { describe, it, expect } from "vitest"
import { isHeldStoragePath, isReservedStoragePath, normalizedKeyPath, redactStoragePath } from "../reserved-storage-paths.js"
import { isOwnedObjectKey } from "../job-key-family.js"
import { redactHeldKey } from "../held-keys.js"

const JOB = "11111111-2222-4333-8444-555555555555"
const RANDOM_PART = "0".repeat(32)

describe("isReservedStoragePath", () => {
  it.each([
    [`held/content-check/${JOB}/${RANDOM_PART}/a.mp4`],
    [`%68eld/content-check/${JOB}/${RANDOM_PART}/a.mp4`],
    [`held%2Fcontent-check%2F${JOB}%2F${RANDOM_PART}%2Fa.mp4`],
    [`/held/content-check/${JOB}/a.mp4`],
    [`//held/content-check/${JOB}/a.mp4`],
    [`./held/content-check/${JOB}/a.mp4`],
    [`images/../held/content-check/${JOB}/a.mp4`],
    [`%2568eld/content-check/${JOB}/a.mp4`],
    [`HELD/content-check/${JOB}/a.mp4`],
    ["evidence/r-1/videos/a.mp4"],
    ["%65vidence/r-1/videos/a.mp4"],
    ["//evidence/r-1/videos/a.mp4"],
  ])("refuses %s", (key) => {
    expect(isReservedStoragePath(key)).toBe(true)
  })

  it.each([[`videos/${JOB}.mp4`], ["images/held-in-hand.png"], ["images/my-held/a.png"], ["%zz-broken/held"]])("lets %s through", (key) => {
    expect(isReservedStoragePath(key)).toBe(false)
  })

  it("reads a key as a path: decoded, empty and `.` segments dropped, `..` applied, lower case", () => {
    expect(normalizedKeyPath("//A/./b/../C%2Fd")).toBe("a/c/d")
  })
})

describe("redactHeldKey", () => {
  it("replaces a held key's random part, shows only the prefix of any other held key, and leaves other keys as they are", () => {
    expect(redactHeldKey(`held/content-check/${JOB}/${RANDOM_PART}/a.mp4`)).toBe(`held/content-check/${JOB}/<random>/a.mp4`)
    expect(redactHeldKey("held/other/secret-part")).toBe("held/…")
    expect(redactHeldKey(`videos/${JOB}.mp4`)).toBe(`videos/${JOB}.mp4`)
  })
})

describe("redactStoragePath: every line that can carry a reserved key", () => {
  const SECRET = "7".repeat(32)
  it.each([
    [`held/content-check/${JOB}/${SECRET}/a.mp4`, `held/content-check/${JOB}/<random>/a.mp4`],
    [`%68eld/content-check/${JOB}/${SECRET}/a.mp4`, "held/…"],
    [`held%2Fcontent-check%2F${JOB}%2F${SECRET}%2Fa.mp4`, "held/…"],
    [`//held/content-check/${JOB}/${SECRET}/a.mp4`, "held/…"],
    [`./held/content-check/${JOB}/${SECRET}/a.mp4`, "held/…"],
    [`/held/content-check/${JOB}/${SECRET}/a.mp4`, "held/…"],
    [`HELD/content-check/${JOB}/${SECRET}/a.mp4`, "held/…"],
    [`held/other/${SECRET}`, "held/…"],
    [`evidence/r-1/${SECRET}.mp4`, "evidence/…"],
    [`%65vidence/r-1/${SECRET}.mp4`, "evidence/…"],
  ])("shows %s as %s, never its random part", (key, shown) => {
    expect(redactStoragePath(key)).toBe(shown)
    expect(redactStoragePath(key)).not.toContain(SECRET)
  })

  it("shows any other key as it is", () => {
    expect(redactStoragePath(`videos/${JOB}.mp4`)).toBe(`videos/${JOB}.mp4`)
  })
})

describe("a held path in any spelling is never a job's own file", () => {
  it.each([
    [`held/content-check/${JOB}/${RANDOM_PART}/${JOB}.mp4`],
    [`%68eld/content-check/${JOB}/${RANDOM_PART}/${JOB}.mp4`],
    [`//held/content-check/${JOB}/${RANDOM_PART}/${JOB}.mp4`],
    [`./held/content-check/${JOB}/${RANDOM_PART}/${JOB}.mp4`],
  ])("%s", (key) => {
    expect(isHeldStoragePath(key)).toBe(true)
    expect(isOwnedObjectKey(JOB, key)).toBe(false)
  })
})
