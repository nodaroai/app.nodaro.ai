/**
 * The one meaning a failed probe has on every route that measures a link
 * (`probeLinkRefusal`): a read the server itself could not run — its ffprobe
 * never started, or the read was stopped — is the retryable 503
 * `probe_unavailable`, never the route's "the file may be corrupted" 400. A
 * file ffprobe ran on and could not read keeps that 400. A host that does not
 * exist, or a private address, is its own 400 (`media_link_bad_host`).
 */
import { describe, expect, it } from "vitest"
import { runFfprobe } from "../ffmpeg-utils.js"
import { LINK_HOST_NOT_FOUND, LINK_HOST_UNREACHABLE, LINK_NOT_PUBLIC, LINK_READ_TIMED_OUT, MEDIA_LINK_BAD_HOST, PROBE_SERVER_BUSY, PROBE_UNAVAILABLE, probeCouldNotRun, probeLinkRefusal, probeNotRunCause, probeRefusalStatus, probeUnavailableFor, ProbeSourceBlockedError } from "../probe-guard.js"
import { BOX_SHORTAGE_MESSAGE } from "../ffmpeg-shortage-retry.js"

const failureOf = (p: Promise<unknown>) => p.then(() => { throw new Error("expected a failure") }, (e: unknown) => e)

describe("a probe the server could not run", () => {
  it("ffprobe that cannot be started (not on the PATH: the spawn fails) is the retryable 503", async () => {
    const saved = process.env.PATH
    process.env.PATH = "/nonexistent-probe-path"
    let err: unknown
    try {
      err = await failureOf(runFfprobe(["-version"]))
    } finally {
      process.env.PATH = saved
    }
    expect(err).toMatchObject({ notStarted: true })
    expect(probeLinkRefusal(err)).toBe(PROBE_UNAVAILABLE)
    expect(probeRefusalStatus(PROBE_UNAVAILABLE.code)).toBe(503)
  })

  it("a run stopped by its signal is the retryable 503", async () => {
    const stop = new AbortController()
    stop.abort()
    const err = await failureOf(runFfprobe(["-version"], { signal: stop.signal }))
    expect(err).toMatchObject({ aborted: true })
    expect(probeLinkRefusal(err)).toBe(PROBE_UNAVAILABLE)
  })

  it("a spawn failure thrown as it is, or kept as a guard refusal's cause, reads the same: refused a process (EAGAIN) is the server busy, in the busy sentence", () => {
    const spawnError = Object.assign(new Error("spawn ffprobe EAGAIN"), { code: "EAGAIN", syscall: "spawn ffprobe" })
    expect(probeLinkRefusal(spawnError)).toBe(PROBE_SERVER_BUSY)
    expect(probeLinkRefusal(Object.assign(new Error("probeClipLengthSec: could not read"), { cause: spawnError }))).toBe(PROBE_SERVER_BUSY)
    // The runners' rejection of the same spawn, marked: the same answer.
    expect(probeLinkRefusal(Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true }))).toBe(PROBE_SERVER_BUSY)
    // Any other spawn failure (too many open files) is no shortage of processes: the link sentence, same code.
    const emfile = Object.assign(new Error("spawn ffprobe EMFILE"), { code: "EMFILE", syscall: "spawn ffprobe" })
    expect(probeLinkRefusal(emfile)).toBe(PROBE_UNAVAILABLE)
    expect(PROBE_SERVER_BUSY.code).toBe(PROBE_UNAVAILABLE.code)
  })

  it("a stop whose cause is a timeout is a timeout; a file ffprobe could not read and a missing local file keep the route's 400", async () => {
    const timeout = Object.assign(new Error("The operation was aborted"), { name: "AbortError", cause: Object.assign(new Error("timed out"), { name: "TimeoutError" }) })
    expect(probeLinkRefusal(timeout)).toBe(LINK_READ_TIMED_OUT)
    // ffprobe ran: the file is the problem.
    expect(probeLinkRefusal(await failureOf(runFfprobe(["-v", "error", "/nonexistent/clip.mp4"])))).toBeUndefined()
    expect(probeLinkRefusal(Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT", syscall: "open" }))).toBeUndefined()
  })
})

// Why the read did not run, which words the answer: the server's own shortage
// of processes or threads is "busy" and is told in the busy sentence every
// failure the shortage causes reads as; a reader that never started for
// another reason (a missing binary, too many open files) or that its caller
// stopped is "not-run" and keeps PROBE_UNAVAILABLE's words. Same code, same 503.
describe("probeNotRunCause and the answer it words", () => {
  it("the shortage — marked, a raw EAGAIN spawn, or the system's words — is busy, answered in the busy sentence", () => {
    for (const err of [
      Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { notStarted: true, resourceShortage: true }),
      Object.assign(new Error("spawn ffprobe EAGAIN"), { code: "EAGAIN", syscall: "spawn ffprobe" }),
      Object.assign(new Error("ffprobe failed: [h264 @ 0x1] Error while opening decoder: Resource temporarily unavailable"), { killed: false, timedOut: false }),
    ]) {
      expect(probeNotRunCause(err)).toBe("busy")
    }
    expect(probeUnavailableFor("busy")).toBe(PROBE_SERVER_BUSY)
    expect(PROBE_SERVER_BUSY).toEqual({ code: "probe_unavailable", message: BOX_SHORTAGE_MESSAGE })
  })

  it("a reader that never started for another reason, or that its caller stopped, is not-run, answered in PROBE_UNAVAILABLE's words", () => {
    for (const err of [
      Object.assign(new Error("spawn ffprobe ENOENT"), { code: "ENOENT", syscall: "spawn ffprobe" }),
      Object.assign(new Error("ffprobe failed: spawn ffprobe EMFILE"), { notStarted: true }),
      Object.assign(new Error("The operation was aborted"), { name: "AbortError" }),
    ]) {
      expect(probeNotRunCause(err)).toBe("not-run")
    }
    expect(probeUnavailableFor("not-run")).toBe(PROBE_UNAVAILABLE)
  })

  // A link the guard refused for a reason of its own (a private address, not an
  // ordinary media file…) is the link's answer, whatever the read printed after
  // it: never "busy", as probeLinkRefusal already reads it.
  it("a guard refusal with a typed reason is never busy, whatever its cause printed — and probeLinkRefusal agrees", () => {
    const cause = new Error("ffprobe failed: https://10.0.0.5/v.mp4: Resource temporarily unavailable")
    const address = Object.assign(new ProbeSourceBlockedError("address", "probeVideoSource: blocked — 10.0.0.5 is a private address"), { cause })
    const container = Object.assign(new ProbeSourceBlockedError("container", "probeVideoSource: blocked — a hls link is not an ordinary media file"), { cause, demuxer: "hls" })
    expect(probeNotRunCause(address)).toBeUndefined()
    expect(probeCouldNotRun(address)).toBe(false)
    expect(probeLinkRefusal(address)).toBe(LINK_NOT_PUBLIC)
    expect(probeNotRunCause(container)).toBeUndefined()
    expect(probeLinkRefusal(container)?.code).toBe("media_link_not_a_file")
    // Even a marked cause under a typed refusal: the refusal's answer.
    const marked = Object.assign(new ProbeSourceBlockedError("host", "probeVideoSource: blocked — DNS resolution failed for x.example"), { cause: Object.assign(new Error("ffprobe failed"), { resourceShortage: true }) })
    expect(probeNotRunCause(marked)).toBeUndefined()
    expect(probeLinkRefusal(marked)).toBe(LINK_HOST_NOT_FOUND)
  })

  it("probeNotRunCause and probeLinkRefusal give one answer: a cause exactly where the link refusal is probe_unavailable, in the same words", () => {
    const short = new Error("ffprobe failed: Resource temporarily unavailable")
    const cases: unknown[] = [
      Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { notStarted: true, resourceShortage: true }),
      Object.assign(new Error("spawn ffprobe EAGAIN"), { code: "EAGAIN", syscall: "spawn ffprobe" }),
      Object.assign(new Error("spawn ffprobe EAGAIN"), { code: "EAGAIN" }),
      Object.assign(new Error("spawn ffprobe EMFILE"), { code: "EMFILE", syscall: "spawn ffprobe" }),
      Object.assign(new Error("The operation was aborted"), { name: "AbortError" }),
      short,
      Object.assign(new Error("ffmpeg failed"), { resourceShortage: true }),
      Object.assign(new Error("Command failed"), { killed: true, timedOut: true, resourceShortage: true }),
      new Error("ffprobe failed: moov atom not found"),
      Object.assign(new ProbeSourceBlockedError("address", "blocked"), { cause: short }),
      Object.assign(new ProbeSourceBlockedError("host", "blocked"), { cause: short }),
      Object.assign(new ProbeSourceBlockedError("dns", "blocked"), { cause: short }),
      Object.assign(new ProbeSourceBlockedError("container", "blocked"), { cause: short }),
      Object.assign(new ProbeSourceBlockedError("address", "blocked"), { cause: Object.assign(new Error("spawn ffprobe EAGAIN"), { notStarted: true, resourceShortage: true }) }),
    ]
    for (const err of cases) {
      const cause = probeNotRunCause(err)
      const refusal = probeLinkRefusal(err)
      expect(cause === undefined ? refusal?.code !== PROBE_UNAVAILABLE.code : refusal === probeUnavailableFor(cause), String((err as Error).message)).toBe(true)
    }
  })

  it("a read that ran out of time (marked or not) and a file the reader could not read have no cause: undefined", () => {
    expect(probeNotRunCause(Object.assign(new Error("Command failed"), { killed: true, timedOut: true, resourceShortage: true }))).toBeUndefined()
    expect(probeNotRunCause(Object.assign(new Error("ffprobe failed: moov atom not found"), { killed: false, timedOut: false }))).toBeUndefined()
  })
})

// The same test for a measurement that is not a link's (a downloaded clip, a
// decoded audio file): the server could not run its read, so nothing is wrong
// with the file — and a read that ran out of time is never this.
describe("probeCouldNotRun: the read the server could not run, and only that", () => {
  it("a reader that never started, one stopped by its caller, or a launch marked as the server's shortage", async () => {
    const spawnError = Object.assign(new Error("spawn ffprobe EMFILE"), { code: "EMFILE", syscall: "spawn ffprobe" })
    expect(probeCouldNotRun(spawnError)).toBe(true)
    expect(probeCouldNotRun(Object.assign(new Error("ffprobe failed to spawn: spawn ffprobe EAGAIN"), { notStarted: true }))).toBe(true)
    expect(probeCouldNotRun(Object.assign(new Error("probeStreamEnds: ffprobe aborted on stream 0"), { aborted: true }))).toBe(true)
    // A launch that ran and printed the system's shortage, or one the kernel's count marked: its mark alone says so.
    expect(probeCouldNotRun(Object.assign(new Error("ffmpeg failed: exit 1"), { killed: false, timedOut: false, resourceShortage: true }))).toBe(true)
    expect(probeCouldNotRun(new Error("clip-measure: wrapped", { cause: Object.assign(new Error("x"), { resourceShortage: true }) }))).toBe(true)
  })

  it("a reader that started and printed the server's shortage, with no mark (the words probeLinkRefusal reads), or a raw spawn refused with EAGAIN", () => {
    const short = Object.assign(new Error("ffprobe failed: [h264 @ 0x1] Error while opening decoder: Resource temporarily unavailable"), { killed: false, timedOut: false })
    expect(probeLinkRefusal(short)?.code).toBe(PROBE_UNAVAILABLE.code)
    expect(probeCouldNotRun(short)).toBe(true)
    expect(probeCouldNotRun(new Error("probeDuration: could not read", { cause: short }))).toBe(true)
    // Node's own spawn error names its syscall.
    expect(probeCouldNotRun(Object.assign(new Error("spawn ffmpeg EAGAIN"), { code: "EAGAIN", errno: -35, syscall: "spawn ffmpeg" }))).toBe(true)
  })

  it("never a read that ran out of time, a file the reader could not read, or a missing local file", async () => {
    expect(probeCouldNotRun(Object.assign(new Error("Command failed"), { killed: true, timedOut: true }))).toBe(false)
    // Out of time AND marked as the server's shortage (or printing its words): a timeout, as it always was.
    expect(probeCouldNotRun(Object.assign(new Error("ffprobe failed: Resource temporarily unavailable"), { killed: true, timedOut: true, resourceShortage: true }))).toBe(false)
    expect(probeCouldNotRun(Object.assign(new Error("probeStreamEnds: ffprobe timed out after 90000ms on stream 0"), { timedOut: true }))).toBe(false)
    expect(probeCouldNotRun(Object.assign(new Error("The operation was aborted"), { name: "AbortError", cause: Object.assign(new Error("timed out"), { name: "TimeoutError" }) }))).toBe(false)
    expect(probeCouldNotRun(Object.assign(new Error("ffprobe failed: moov atom not found"), { killed: false, timedOut: false }))).toBe(false)
    expect(probeCouldNotRun(await failureOf(runFfprobe(["-v", "error", "/nonexistent/clip.mp4"])))).toBe(false)
    expect(probeCouldNotRun(Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT", syscall: "open" }))).toBe(false)
  })
})

describe("a read that failed for now, though ffprobe ran (decided 2026-11-17)", () => {
  const ffprobeSaid = (stderr: string) => Object.assign(new Error(`ffprobe failed: ${stderr}`), { killed: false, timedOut: false })
  it("the server short of threads (the system's own words): the retryable probe_unavailable in the busy sentence, never the file", () => {
    expect(probeLinkRefusal(ffprobeSaid("[h264 @ 0x55] Error while opening decoder: Resource temporarily unavailable"))).toBe(PROBE_SERVER_BUSY)
    // Kept as a refusal's cause, it reads the same.
    expect(probeLinkRefusal(Object.assign(new Error("could not read"), { cause: ffprobeSaid("Resource temporarily unavailable") }))).toBe(PROBE_SERVER_BUSY)
  })
  it("a failure its launch marked as the server's shortage (no words or flags to read) is the retryable probe_unavailable in the busy sentence", () => {
    // An ffmpeg launch the kernel's count marked: it printed only "Error while opening encoder".
    const marked = Object.assign(new Error("ffmpeg failed: Error while opening encoder — maybe incorrect parameters"), { killed: false, timedOut: false, resourceShortage: true as const })
    expect(probeLinkRefusal(marked)).toBe(PROBE_SERVER_BUSY)
    expect(probeLinkRefusal(new Error("could not measure the clip", { cause: marked }))).toBe(PROBE_SERVER_BUSY)
  })
  it("a read that ran out of time stays probe_timeout even when it is also marked", () => {
    expect(probeLinkRefusal(Object.assign(new Error("ffprobe failed: Command failed"), { killed: true, timedOut: true, resourceShortage: true }))).toBe(LINK_READ_TIMED_OUT)
  })
  it("words a link or a damaged file can carry are never read as the server's: a link naming EAGAIN, an allocation a damaged file failed", () => {
    expect(probeLinkRefusal(ffprobeSaid("https://cdn.example.com/EAGAIN-ECONNRESET.mp4: Server returned 404 Not Found"))).toBeUndefined()
    expect(probeLinkRefusal(ffprobeSaid("[mov,mp4 @ 0x55] Cannot allocate memory"))).toBeUndefined()
  })
  it("a refusal the guard gave for its own reason keeps it, whatever the read printed after it (a proxy's 502)", () => {
    const refused = Object.assign(new ProbeSourceBlockedError("host", "probeVideoSource: blocked — DNS resolution failed for cdn.exmaple.com"), { cause: ffprobeSaid("Server returned 5XX Server Error reply") })
    expect(probeLinkRefusal(refused)).toBe(LINK_HOST_NOT_FOUND)
    const link = Object.assign(new ProbeSourceBlockedError("link", "probeVideoSource: blocked — a link two URL parsers read differently"), { cause: ffprobeSaid("Resource temporarily unavailable") })
    expect(probeLinkRefusal(link)).toBeUndefined()
  })
  it("our own download out of time is the timeout; a dropped connection read off its code is the host's", () => {
    expect(probeLinkRefusal(new Error("Download timeout: no response within 120 s"))).toBe(LINK_READ_TIMED_OUT)
    expect(probeLinkRefusal(Object.assign(new Error("read failed"), { code: "ECONNRESET" }))).toBe(LINK_HOST_UNREACHABLE)
  })
  it("a host that failed for now (a 5xx, a dropped connection): the retryable source_unreachable", () => {
    for (const said of [
      "https://cdn.example.com/ep.mp4: Server returned 5XX Server Error reply",
      "Connection reset by peer",
      "Connection timed out",
    ]) expect(probeLinkRefusal(ffprobeSaid(said)), said).toBe(LINK_HOST_UNREACHABLE)
    expect(probeLinkRefusal(new Error("Failed to download: https://cdn.example.com/ep.mp4 (502)"))).toBe(LINK_HOST_UNREACHABLE)
    expect(probeLinkRefusal(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }))).toBe(LINK_HOST_UNREACHABLE)
    expect(probeRefusalStatus(LINK_HOST_UNREACHABLE.code)).toBe(503)
  })
  it("what the file itself says keeps the route's 400: a bare number is never a status, a 4xx is the link's", () => {
    for (const said of [
      "Invalid data found when processing input",
      "moov atom not found",
      "Server returned 404 Not Found",
      "Server returned 403 Forbidden (access denied)",
      "[h264 @ 0x55] 544x960 frame=512 error 503",
    ]) expect(probeLinkRefusal(ffprobeSaid(said)), said).toBeUndefined()
  })
})

describe("a link whose host the server will not read", () => {
  it("a host that does not exist and a private address are each their own 400, media_link_bad_host, never the route's \"may be corrupted\"", () => {
    expect(probeLinkRefusal(new ProbeSourceBlockedError("host", "probeVideoSource: blocked — DNS resolution failed for cdn.exmaple.com"))).toBe(LINK_HOST_NOT_FOUND)
    expect(probeLinkRefusal(new ProbeSourceBlockedError("address", "probeVideoSource: blocked private/reserved IP"))).toBe(LINK_NOT_PUBLIC)
    expect(LINK_HOST_NOT_FOUND.code).toBe(MEDIA_LINK_BAD_HOST)
    expect(LINK_NOT_PUBLIC.code).toBe(MEDIA_LINK_BAD_HOST)
    expect(probeRefusalStatus(MEDIA_LINK_BAD_HOST)).toBe(400)
    // A read that ran out of time after a hop was refused is still the retryable timeout.
    const timedOut = Object.assign(new ProbeSourceBlockedError("address", "probeVideoSource: blocked private/reserved IP"), { cause: Object.assign(new Error("ffprobe failed"), { timedOut: true }) })
    expect(probeLinkRefusal(timedOut)).toBe(LINK_READ_TIMED_OUT)
    // A link both URL parsers read differently keeps the route's own 400.
    expect(probeLinkRefusal(new ProbeSourceBlockedError("link", "probeVideoSource: blocked — a link two URL parsers read differently"))).toBeUndefined()
  })
})
