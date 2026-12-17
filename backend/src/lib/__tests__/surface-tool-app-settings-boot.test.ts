/**
 * The API refuses to boot over `toolApps.words` / `toolApps.clips` it cannot
 * use as set (app.ts, after the profile itself loaded), printing every
 * problem in one message. What counts as a problem is
 * surface-tool-app-settings.test.ts.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { buildApp } from "../../app.js"
import { __resetSurfaceProfileCacheForTests } from "../surface-profile.js"

class BootRefused extends Error {}

function useProfile(profile: Record<string, unknown> | undefined): void {
  if (profile === undefined) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = JSON.stringify(profile)
  __resetSurfaceProfileCacheForTests()
}

/** Boots the app under `profile`; the exit code and what was printed when it refused. */
async function bootUnder(profile: Record<string, unknown>): Promise<{ readonly exitCode: unknown; readonly printed: string }> {
  useProfile(profile)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new BootRefused(String(code))
  })
  await expect(buildApp()).rejects.toBeInstanceOf(BootRefused)
  return { exitCode: exit.mock.calls[0]?.[0], printed: error.mock.calls.map((call) => String(call[0])).join("\n") }
}

afterEach(() => {
  useProfile(undefined)
  vi.restoreAllMocks()
})

describe("the API's boot over toolApps.words and toolApps.clips", () => {
  it("an empty word stops the boot with exit 1 and a message naming it", async () => {
    const { exitCode, printed } = await bootUnder({ toolApps: { menus: true, words: { he: { "video-social": { name: "" } } } } })
    expect(exitCode).toBe(1)
    expect(printed).toContain("[surface-profile] FATAL: toolApps.words / toolApps.clips cannot be used as set")
    expect(printed).toContain('toolApps.words["he"]["video-social"].name is empty')
  })

  it("a clip that is not https, or not a clip, stops the boot, naming each", async () => {
    const { exitCode, printed } = await bootUnder({
      toolApps: { menus: true, clips: { "video-social": "http://media.example.com/a.mp4", "video-captions": "https://media.example.com/a.png" } },
    })
    expect(exitCode).toBe(1)
    expect(printed).toContain('toolApps.clips["video-social"] "http://media.example.com/a.mp4" is not an https address')
    expect(printed).toContain('toolApps.clips["video-captions"] "https://media.example.com/a.png" is not a clip (a .mp4, .webm, .mov or .m4v file)')
  })
})
