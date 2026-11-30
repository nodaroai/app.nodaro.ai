/**
 * A real process tree, on Linux: what yt-dlp starts (the PyInstaller
 * bootloader's Python, the ffmpeg it merges with) dies with it. A shell that
 * starts a child and waits stands in for the bootloader.
 */
import { describe, it, expect } from "vitest"
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { killYtDlpProcess, spawnYtDlpProcess } from "../ytdlp-process.js"

const groupAlive = (pid: number): boolean => {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

describe.runIf(process.platform === "linux")("stopping yt-dlp stops what it started", () => {
  it("kills the whole group, the grandchild included", async () => {
    // A script, not `sh -c`: every yt-dlp argv starts with the JS runtime pin
    // (`ytDlpArgv`), which a script ignores and `sh` would take as its options.
    const dir = mkdtempSync(join(tmpdir(), "ytdlp-tree-"))
    const bin = join(dir, "yt-dlp")
    writeFileSync(bin, "#!/bin/sh\nsleep 60 &\nwait\n")
    chmodSync(bin, 0o755)
    const proc = spawnYtDlpProcess(bin, [])
    const pid = proc.pid as number
    expect(pid).toBeGreaterThan(0)
    // Let the shell start its child.
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(groupAlive(pid)).toBe(true)
    killYtDlpProcess(proc)
    const deadline = Date.now() + 5_000
    while (groupAlive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
    expect(groupAlive(pid)).toBe(false)
  }, 10_000)
})
