// @test-watches Dockerfile
/**
 * The yt-dlp the image installs is no older than the release YouTube imports
 * were last checked against.
 *
 * WHY: which clients yt-dlp asks YouTube through is decided by the yt-dlp
 * release. The image then carried no JavaScript runtime, so it asked through
 * the clients it uses without one, and the release decided which those were. 2026.07.04's only such default client (android_vr) has had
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
import { IMAGE_DENO_PATH } from "../ytdlp-bin.js"

// backend/src/providers/video/__tests__/ → up 5 → repo root
const DOCKERFILE = join(__dirname, "..", "..", "..", "..", "..", "Dockerfile")

/** The release YouTube's HD streams were last measured with (with and without deno). */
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

/**
 * deno — yt-dlp's JavaScript runtime — is pinned the way the image's other
 * downloaded tools are: an exact release, a SHA-256 per arch checked before it
 * is unpacked, a `--version` run at build time, and installed where the
 * platform's runtime pin points (`IMAGE_DENO_PATH`).
 */
describe("the image's deno pin", () => {
  const dockerfile = readFileSync(DOCKERFILE, "utf8")
  const arg = (name: string) => new RegExp(`^ARG ${name}=(\\S+)\\s*$`, "m").exec(dockerfile)?.[1]

  it("is one release, at least the 2.3.0 yt-dlp needs", () => {
    const version = arg("DENO_VERSION")
    expect(version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(atLeast(version!, "2.3.0")).toBe(true)
  })

  it("carries a SHA-256 per arch, and checks it before unpacking", () => {
    expect(arg("DENO_SHA256_AMD64")).toMatch(/^[0-9a-f]{64}$/)
    expect(arg("DENO_SHA256_ARM64")).toMatch(/^[0-9a-f]{64}$/)
    expect(dockerfile).toMatch(/sha256sum -c -;[\s\\]*mkdir -p \/opt\/deno;[\s\\]*unzip -q \/tmp\/deno\.zip/)
  })

  it(`is copied to ${IMAGE_DENO_PATH}, where the runtime pin points, and runs there at build time`, () => {
    expect(dockerfile).toContain(`COPY --from=deno-fetch /opt/deno/deno ${IMAGE_DENO_PATH}`)
    expect(dockerfile).toContain(`RUN ${IMAGE_DENO_PATH} --version`)
  })
})

/**
 * The yt-dlp binary is checked like deno's: a SHA-256 pinned per arch (the
 * release's own SHA2-256SUMS values), checked before the file is installed.
 */
describe("the image's yt-dlp checksums", () => {
  const dockerfile = readFileSync(DOCKERFILE, "utf8")
  const arg = (name: string) => new RegExp(`^ARG ${name}=(\\S+)\\s*$`, "m").exec(dockerfile)?.[1]

  it("carries a SHA-256 per arch", () => {
    expect(arg("YT_DLP_SHA256_AMD64")).toMatch(/^[0-9a-f]{64}$/)
    expect(arg("YT_DLP_SHA256_ARM64")).toMatch(/^[0-9a-f]{64}$/)
    expect(arg("YT_DLP_SHA256_AMD64")).not.toBe(arg("YT_DLP_SHA256_ARM64"))
  })

  it("each arch's asset is checked against its own value, before it is installed and run", () => {
    expect(dockerfile).toContain('amd64) asset=yt-dlp_linux; sha="${YT_DLP_SHA256_AMD64}"')
    expect(dockerfile).toContain('arm64) asset=yt-dlp_linux_aarch64; sha="${YT_DLP_SHA256_ARM64}"')
    expect(dockerfile).toMatch(/echo "\$\{sha\}  \/tmp\/yt-dlp" \| sha256sum -c -;[\s\\]*install -m 0755 \/tmp\/yt-dlp \/usr\/local\/bin\/yt-dlp;/)
    expect(dockerfile.indexOf("sha256sum -c -; \\\n    install -m 0755 /tmp/yt-dlp")).toBeLessThan(dockerfile.indexOf("/usr/local/bin/yt-dlp --version"))
  })
})
