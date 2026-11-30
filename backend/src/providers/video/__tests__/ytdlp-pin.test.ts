// @test-watches Dockerfile
/**
 * The yt-dlp the image installs is no older than the release YouTube imports
 * were last checked against.
 *
 * WHY: the image carries no JavaScript runtime, so yt-dlp asks YouTube through
 * the clients it uses without one, and which clients those are is decided by the
 * yt-dlp release. 2026.07.04's only such default client (android_vr) has had
 * every media address refused (HTTP 403) since 2026-08-17: the default rung of
 * the client ladder failed on YouTube downloads, and imports and parts landed
 * through the android rung's 360p stream instead of HD.
 * 2026.11.23's default client without a runtime (visionos) serves the 1080p
 * DASH streams, measured on a 12.7 s part: 1920x1080 through the HD section
 * path, where 2026.07.04 landed 640x360.
 *
 * Moving the pin forward is always allowed (and is the fix the next time
 * YouTube stops serving a default client); moving it back below this floor is
 * the regression this pins.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"

// backend/src/providers/video/__tests__/ → up 5 → repo root
const DOCKERFILE = join(__dirname, "..", "..", "..", "..", "..", "Dockerfile")

/** The release YouTube's HD streams were last measured with (no JS runtime). */
const FLOOR = "2026.11.23"

/** `2026.11.23` (or a patch release `2026.03.03.1`) as comparable numbers. */
function parts(version: string): number[] {
  return version.split(".").map(Number)
}

function atLeast(version: string, floor: string): boolean {
  const a = parts(version)
  const b = parts(floor)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d !== 0) return d > 0
  }
  return true
}

describe("the image's yt-dlp pin", () => {
  const dockerfile = readFileSync(DOCKERFILE, "utf8")
  const pinned = /^ARG YT_DLP_VERSION=(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)\s*$/m.exec(dockerfile)?.[1]

  it("is one dated release, read from the Dockerfile", () => {
    expect(pinned).toMatch(/^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/)
  })

  it(`is ${FLOOR} or newer — older releases' default client without a JS runtime is refused by YouTube`, () => {
    expect(atLeast(pinned ?? "0", FLOOR)).toBe(true)
  })

  it("the comparison reads dates and patch releases in order", () => {
    expect(atLeast("2026.11.23", FLOOR)).toBe(true)
    expect(atLeast("2026.11.23.1", FLOOR)).toBe(true)
    expect(atLeast("2027.01.05", FLOOR)).toBe(true)
    expect(atLeast("2026.07.04", FLOOR)).toBe(false)
    expect(atLeast("2026.10.26", FLOOR)).toBe(false)
  })
})
