// @test-reads-none writes only the PCM a stood-in decode leaves in a temp dir
/**
 * The stated length a decode is checked against is read by its own ffprobe
 * (`probeDeclaredAudioLength`). When the server is too short of processes or
 * threads to run that probe (the runners' shortage mark), nothing is known of
 * the file — so the decode must never refuse the file for it. A demux stop is
 * forgiven only on the stated length; with that length unread because the
 * server was busy, the decode answers busy (the probe's own marked failure),
 * never "the audio did not decode to its end". Without a demux stop the decode
 * is accepted as before. The probe and the decode are stood in for here; the
 * real ones run in declared-audio-length.test.ts and decoded-audio-read-to-end.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const state = vi.hoisted(() => ({
  /** What the stated-length probe does: answer this stdout, or fail with this error. */
  probe: { stdout: "{}" } as { stdout: string } | { error: unknown },
  /** The stderr the decode prints, and how many sample frames of PCM it writes. */
  decodeStderr: "",
  decodeFrames: 44_100 * 10,
}))

vi.mock("../ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ffmpeg-utils.js")>()),
  runFfprobeCapture: vi.fn(async () => {
    if ("error" in state.probe) throw state.probe.error
    return { stdout: state.probe.stdout, stderr: "" }
  }),
  runFfmpegCapture: vi.fn(async (args: readonly string[]) => {
    // The decode's output is its last argument: PCM, 4 bytes a sample frame (s16 stereo).
    await writeFile(args[args.length - 1]!, Buffer.alloc(state.decodeFrames * 4))
    return { stdout: "", stderr: state.decodeStderr }
  }),
}))

import { probeDeclaredAudioLength } from "../declared-audio-length.js"
import { CALLER_AUDIO_FORMATS, decodeAudioToPcm, isAudioReadStopped, localInputArgs } from "../decoded-audio-length.js"
import { causedByResourceShortage } from "../ffmpeg-shortage-retry.js"

const busy = () => Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true })
const DEMUX_STOP = "[in#0/flac @ 0x1] Error during demuxing: Invalid data found when processing input"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "declared-busy-"))
  state.probe = { stdout: "{}" }
  state.decodeStderr = ""
  state.decodeFrames = 44_100 * 10
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("probeDeclaredAudioLength: a probe the server was too busy to run", () => {
  it("rejects as it is (the marked failure), so its caller can answer busy", async () => {
    const err = busy()
    state.probe = { error: err }
    await expect(probeDeclaredAudioLength(join(dir, "in.flac"), localInputArgs(CALLER_AUDIO_FORMATS))).rejects.toBe(err)
  })

  it("a file ffprobe cannot read still states nothing (undefined), and a probe stopped at its limit still rejects", async () => {
    state.probe = { error: Object.assign(new Error("ffprobe failed: Invalid data found when processing input"), { killed: false, timedOut: false }) }
    await expect(probeDeclaredAudioLength(join(dir, "in.flac"), localInputArgs(CALLER_AUDIO_FORMATS))).resolves.toBeUndefined()
    const stopped = Object.assign(new Error("ffprobe failed: Command failed"), { killed: true, timedOut: true })
    state.probe = { error: stopped }
    await expect(probeDeclaredAudioLength(join(dir, "in.flac"), localInputArgs(CALLER_AUDIO_FORMATS))).rejects.toBe(stopped)
  })
})

describe("decodeAudioToPcm: the stated length unread because the server was busy", () => {
  it("a demux stop it could not forgive is the probe's busy failure, never \"did not decode to its end\"", async () => {
    const err = busy()
    state.probe = { error: err }
    state.decodeStderr = DEMUX_STOP
    const thrown = await decodeAudioToPcm(join(dir, "in.flac"), join(dir, "out.pcm"), { capSec: 60 }).catch((e: unknown) => e)
    expect(thrown).toBe(err)
    expect(isAudioReadStopped(thrown)).toBe(false)
    expect(causedByResourceShortage(thrown)).toBe(true)
  })

  it("with no demux stop the decode is measured as before, the stated length unchecked", async () => {
    state.probe = { error: busy() }
    await expect(decodeAudioToPcm(join(dir, "in.flac"), join(dir, "out.pcm"), { capSec: 60 })).resolves.toMatchObject({ overCap: false, seconds: 10 })
  })

  it("a stated length the probe could read keeps the demux-stop refusal as it was", async () => {
    state.probe = { stdout: "{}" }
    state.decodeStderr = DEMUX_STOP
    const thrown = await decodeAudioToPcm(join(dir, "in.flac"), join(dir, "out.pcm"), { capSec: 60 }).catch((e: unknown) => e)
    expect(isAudioReadStopped(thrown)).toBe(true)
  })
})
