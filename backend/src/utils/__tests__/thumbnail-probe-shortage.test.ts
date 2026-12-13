/**
 * The upload metadata probe (`thumbnail.ts`'s ffprobe) carries the shortage
 * mark the ffmpeg runners put on a launch the server could not start: a
 * person reads that the server is busy, never `spawn ffprobe EAGAIN`. A file
 * ffprobe ran on and could not read keeps its own words.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const execFile = vi.hoisted(() => vi.fn())
vi.mock("node:child_process", async (orig) => ({ ...(await orig<typeof import("node:child_process")>()), execFile }))

const { processAudio, processVideo } = await import("../thumbnail.js")
const { BOX_SHORTAGE_MESSAGE, causedByResourceShortage } = await import("../../providers/video/ffmpeg-shortage-retry.js")
const { userFacingMessage } = await import("../../lib/user-facing-error.js")

type Done = (error: Error | null, stdout: string, stderr: string) => void
const answer = (error: Error | null, stderr = "") =>
  execFile.mockImplementation((_cmd: string, _args: string[], _opts: unknown, done: Done) => { done(error, "", stderr) })
const refusedSpawn = () => Object.assign(new Error("spawn ffprobe EAGAIN"), { code: "EAGAIN", errno: -35, syscall: "spawn ffprobe" })
const rejectionOf = (run: Promise<unknown>) => run.then(() => { throw new Error("expected a rejection") }, (err: unknown) => err)

beforeEach(() => { execFile.mockReset() })

describe("thumbnail.ts's ffprobe", () => {
  it("a spawn refused for want of a process is marked, so the person reads that the server is busy", async () => {
    answer(refusedSpawn())
    const err = await rejectionOf(processAudio(Buffer.from("audio bytes")))
    expect(execFile.mock.calls[0]![0]).toBe("ffprobe")
    expect(causedByResourceShortage(err)).toBe(true)
    expect(userFacingMessage(err, "fallback")).toBe(BOX_SHORTAGE_MESSAGE)
  })

  it("the video upload's probe is the same probe: marked the same way", async () => {
    answer(refusedSpawn())
    const err = await rejectionOf(processVideo(Buffer.from("video bytes")))
    expect(causedByResourceShortage(err)).toBe(true)
    expect(userFacingMessage(err, "fallback")).toBe(BOX_SHORTAGE_MESSAGE)
  })

  it("a file it cannot read keeps its own message and is not marked", async () => {
    answer(Object.assign(new Error("Command failed: ffprobe input.bin"), { code: 1 }), "input.bin: Invalid data found when processing input")
    const err = await rejectionOf(processAudio(Buffer.from("not audio")))
    expect(causedByResourceShortage(err)).toBe(false)
    expect((err as Error).message).toBe("ffprobe failed: input.bin: Invalid data found when processing input")
    expect(userFacingMessage(err, "fallback")).toBe("ffprobe failed: input.bin: Invalid data found when processing input")
  })
})
