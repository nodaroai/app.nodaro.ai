import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { CAST_SWAP_ENGINES } from "@nodaro/shared/models"
import { DIRECT_RUN_MAX_IMAGES, largeDirectRun } from "../cast-swap-prompt-parts-contract.js"

/**
 * The large direct run each engine's prompt overrides are checked with
 * (`largeDirectRun`), filled to that engine's own picture limit
 * (`DIRECT_RUN_MAX_IMAGES`, one number per engine, so a new engine states
 * its own and never takes another engine's).
 *
 * Nodaro Prism's and Nodaro Pulse's runs are pinned byte for byte: their
 * fingerprints were taken before the limit moved into the table.
 */
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
const picturesOf = (run: ReturnType<typeof largeDirectRun>) =>
  [...run.roles, ...run.references].reduce((n: number, item) => n + ((item as { images?: readonly unknown[] }).images?.length ?? 0), 0)
const perRole = (run: ReturnType<typeof largeDirectRun>) => run.roles.map((r) => (r as { images: readonly unknown[] }).images.length)

describe("largeDirectRun per engine", () => {
  it("builds Nodaro Prism's run exactly as before", () => {
    const run = largeDirectRun("seedance-2-5")
    expect(picturesOf(run)).toBe(30)
    expect(run.references).toHaveLength(5)
    expect(perRole(run)).toEqual([3, 3, 3, 3, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
    expect(fingerprint(run)).toBe("80e9f9975b91448b68dd57e0acd62b8dc15ec2993978479e5cac72069eb83a4f")
  })

  it("builds Nodaro Pulse's run exactly as before", () => {
    const run = largeDirectRun("kling-4")
    expect(picturesOf(run)).toBe(10)
    expect(run.references).toHaveLength(0)
    expect(perRole(run)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0])
    expect(fingerprint(run)).toBe("427f5c33f1b20bbb57fd3740c70beaf1048bc70a308229fdd5b679a0442ff6b1")
  })

  it("fills Nodaro Wave's run to its own limit, 30 reference pictures", () => {
    const run = largeDirectRun("happywan")
    expect(DIRECT_RUN_MAX_IMAGES.happywan).toBe(30)
    expect(picturesOf(run)).toBe(30)
  })

  it("states a picture limit for every engine, and fills each engine's run to exactly it", () => {
    expect(Object.keys(DIRECT_RUN_MAX_IMAGES).sort()).toEqual([...CAST_SWAP_ENGINES].sort())
    expect(DIRECT_RUN_MAX_IMAGES).toEqual({ "seedance-2-5": 30, "kling-4": 10, happywan: 30 })
    for (const engine of CAST_SWAP_ENGINES) expect(picturesOf(largeDirectRun(engine)), engine).toBe(DIRECT_RUN_MAX_IMAGES[engine])
  })
})
