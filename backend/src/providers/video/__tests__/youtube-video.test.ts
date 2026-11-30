// @test-reads-none reads back only the temp files its own tests write; reads no repo file
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { EventEmitter } from "node:events"

vi.mock("node:child_process", () => ({ spawn: vi.fn(), execFile: vi.fn() }))
import { spawn } from "node:child_process"
import {
  ytMetadataProbe,
  buildYtDlpVideoArgs,
  buildYtDlpSectionStreamArgs,
  sectionFormatSelector,
  resolveYtDlpBin,
  probeStreams,
  downloadYouTubeVideo,
  youtubeClientLadder,
  separateStreamRungs,
  runThroughClientLadder,
  reencodeToH264,
  assertAudioPresent,
  YtUrlNotAllowedError,
  type YtClientRung,
} from "../youtube-video.js"
import { VIDEO_FORMAT_SELECTOR, videoFormatSelector, sectionHdVideoSelector } from "../video-format.js"

/** Minimal stand-in for a spawned child: emits stdout/stderr, then closes. */
function fakeProc(opts: { stdout?: string; stderr?: string; code?: number; error?: Error }) {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter
    stderr: EventEmitter
    kill: () => void
  }
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  proc.kill = () => {}
  // Emit after the caller has attached its listeners.
  queueMicrotask(() => {
    if (opts.error) return proc.emit("error", opts.error)
    if (opts.stdout) proc.stdout.emit("data", Buffer.from(opts.stdout))
    if (opts.stderr) proc.stderr.emit("data", Buffer.from(opts.stderr))
    proc.emit("close", opts.code ?? 0)
  })
  return proc
}

describe("ytMetadataProbe", () => {
  it("rejects non-YouTube hosts BEFORE spawning", async () => {
    await expect(ytMetadataProbe("https://internal.service/meta")).rejects.toBeInstanceOf(YtUrlNotAllowedError)
    await expect(ytMetadataProbe("https://vimeo.com/123")).rejects.toBeInstanceOf(YtUrlNotAllowedError)
  })
})

describe("buildYtDlpVideoArgs", () => {
  it("carries spoof + mp4 merge + max-filesize", () => {
    const args = buildYtDlpVideoArgs({ url: "https://youtu.be/x", outPath: "/tmp/x.mp4", maxFilesizeBytes: 512 * 1024 * 1024 })
    expect(args.join(" ")).toContain("referer:youtube.com")
    expect(args.join(" ")).toContain("--max-filesize 512M")
    expect(args.join(" ")).toContain("--merge-output-format mp4")
  })

  /**
   * The regression this pins: `youtube:player_client=android` capped EVERY
   * YouTube download at 360p — the android client does not expose the
   * higher-resolution DASH streams, so the format selector had nothing better to
   * pick. It was mis-diagnosed as a YouTube-side SABR limit; it was this arg.
   * yt-dlp's own default client chain returns 1080p from the same binary.
   */
  it("pins no player_client — the android pin capped YouTube at 360p", () => {
    const args = buildYtDlpVideoArgs({ url: "https://youtu.be/x", outPath: "/tmp/x.mp4" })
    expect(args.join(" ")).not.toContain("player_client")
  })

  /**
   * The regression this pins: `--format mp4/best` picks the highest-bitrate mp4,
   * which on TikTok is a `bytevc1` (h265) format that claims `acodec=aac` but
   * downloads VIDEO-ONLY. Users got a silent video back from the voice changer.
   */
  it("never asks for bare `mp4/best` — it downloads TikTok silently", () => {
    const format = formatOf(buildYtDlpVideoArgs({ url: "https://tiktok.com/x", outPath: "/tmp/x.mp4" }))
    expect(format).not.toBe("mp4/best")
  })

  it("prefers h264 by BOTH vcodec spellings — YouTube says avc1, TikTok says h264", () => {
    const format = formatOf(buildYtDlpVideoArgs({ url: "https://tiktok.com/x", outPath: "/tmp/x.mp4" }))
    expect(format).toContain("[vcodec^=avc1]")
    expect(format).toContain("[vcodec^=h264]")
  })

  it("requires audio in every merged branch, and still falls back to a playable file", () => {
    const branches = formatOf(buildYtDlpVideoArgs({ url: "https://youtu.be/x", outPath: "/tmp/x.mp4" })).split("/")
    // Every `bv*` (video-only) branch must pair with a `+ba` audio stream —
    // an unpaired `bv*` is exactly how a silent download gets selected.
    for (const branch of branches.filter((b) => b.startsWith("bv*"))) {
      expect(branch).toContain("+ba")
    }
    expect(branches.at(-1)).toBe("b")
  })

  it("caps the --format to <=maxHeight when set, and leaves it uncapped when absent", () => {
    const capped = formatOf(
      buildYtDlpVideoArgs({ url: "https://youtu.be/x", outPath: "/tmp/x.mp4", maxHeight: 720 }),
    )
    expect(capped).toBe(videoFormatSelector(720))
    expect(capped).toContain("[height<=720]")

    // Absent maxHeight → byte-identical to the uncapped selector (no `height`).
    const uncapped = formatOf(buildYtDlpVideoArgs({ url: "https://youtu.be/x", outPath: "/tmp/x.mp4" }))
    expect(uncapped).toBe(VIDEO_FORMAT_SELECTOR)
    expect(uncapped).not.toContain("height")
  })

  it("a section uses the PROGRESSIVE single-stream format (not the HD two-stream selector)", () => {
    const args = buildYtDlpVideoArgs({
      url: "https://youtu.be/x",
      outPath: "/tmp/x.mp4",
      maxHeight: 480,
      section: { startSec: 10, endSec: 20 },
    })
    // Progressive selector (single stream) — the HD two-stream DASH fetch stalls
    // through a proxy. Height cap still composes in.
    expect(formatOf(args)).toBe(sectionFormatSelector(480))
    expect(formatOf(args)).not.toBe(videoFormatSelector(480))
    expect(formatOf(args)).not.toContain("+") // no "video+audio" merge — one stream
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*7-23")
  })

  it("uses the supplied proxyArgs verbatim instead of the default proxy (the auth-shim path)", () => {
    const args = buildYtDlpVideoArgs({
      url: "https://youtu.be/x",
      outPath: "/tmp/x.mp4",
      section: { startSec: 10, endSec: 20 },
      proxyArgs: ["--proxy", "http://127.0.0.1:54321"],
    })
    const i = args.indexOf("--proxy")
    expect(i).toBeGreaterThan(-1)
    expect(args[i + 1]).toBe("http://127.0.0.1:54321")
    // The override REPLACES the default proxy — exactly one --proxy in the args.
    expect(args.filter((a) => a === "--proxy")).toHaveLength(1)
  })
})

/**
 * Section downloads: a SINGLE progressive stream (the HD two-stream fetch stalls
 * through a proxy) + `--download-sections "*start-end"` (±3s keyframe pad) +
 * `--force-keyframes-at-cuts` for an accurate cut. Only the range's bytes are
 * fetched — an efficient trim, no whole-video download.
 */
describe("buildYtDlpVideoArgs — section downloads", () => {
  const base = { url: "https://youtu.be/x", outPath: "/tmp/x.mp4" }

  it("adds --download-sections with the ±3s padded range", () => {
    const args = buildYtDlpVideoArgs({ ...base, section: { startSec: 10, endSec: 20 } })
    const i = args.indexOf("--download-sections")
    expect(i).toBeGreaterThan(-1)
    expect(args[i + 1]).toBe("*7-23")
  })

  it("clamps the padded start at 0 — never a negative range start", () => {
    const args = buildYtDlpVideoArgs({ ...base, section: { startSec: 2, endSec: 5 } })
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*0-8")
  })

  it("an EXACT section is fetched as asked — no pad, still cut at keyframes forced at both ends", () => {
    // The editor's Video URL node never trims the result, and its consumers
    // measure the file: a padded 1:00 part (1:06) billed Video Analysis'
    // 3-minute bucket, a padded 10:00 part ran past the length it reads.
    const args = buildYtDlpVideoArgs({ ...base, section: { startSec: 10, endSec: 70, exact: true } })
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*10-70")
    expect(args).toContain("--force-keyframes-at-cuts")
  })

  it("adds --force-keyframes-at-cuts for an accurate section cut", () => {
    const args = buildYtDlpVideoArgs({ ...base, section: { startSec: 10, endSec: 20 } })
    expect(args).toContain("--force-keyframes-at-cuts")
  })

  it("a WHOLE download (no section) never adds --download-sections or --force-keyframes-at-cuts", () => {
    const args = buildYtDlpVideoArgs(base)
    expect(args).not.toContain("--download-sections")
    expect(args).not.toContain("--force-keyframes-at-cuts")
  })

  it("without a section, args are the stable base list (incl. --force-overwrites for clean retries)", () => {
    const args = buildYtDlpVideoArgs(base)
    expect(args).toEqual([
      "https://youtu.be/x",
      "--format", VIDEO_FORMAT_SELECTOR,
      "--output", "/tmp/x.%(ext)s",
      "--no-playlist",
      "--no-check-certificates",
      "--merge-output-format", "mp4",
      "--force-overwrites",
      "--write-thumbnail",
      "--convert-thumbnails", "jpg",
      "--add-header", "referer:youtube.com",
      "--add-header", "user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "--newline",
      "--progress-template", "download:%(progress._percent_str)s",
    ])
  })
})

/** The value passed to `--format`. */
function formatOf(args: string[]): string {
  return args[args.indexOf("--format") + 1]
}

describe("sectionFormatSelector", () => {
  it("selects a SINGLE combined stream — no `+` merge (two-stream fetch stalls through a proxy)", () => {
    for (const sel of [sectionFormatSelector(), sectionFormatSelector(720)]) {
      expect(sel).not.toContain("+")
      // every branch is a `b`/`b[...]` combined selector, never `bv*`/`ba`
      for (const branch of sel.split("/")) expect(branch).toMatch(/^b(\[|$)/)
    }
  })

  it("composes the height cap into the mp4 branches", () => {
    expect(sectionFormatSelector(720)).toContain("b[ext=mp4][height<=720]")
    expect(sectionFormatSelector()).not.toContain("height")
    // always keeps uncapped fallbacks so a video only offered above the cap still imports
    expect(sectionFormatSelector(720).split("/").slice(-1)[0]).toBe("b")
  })
})

describe("probeStreams", () => {
  beforeEach(() => vi.mocked(spawn).mockReset())

  it("flags a file with no audio stream — the silent-TikTok download", async () => {
    vi.mocked(spawn).mockReturnValue(
      fakeProc({ stdout: JSON.stringify({ streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080 }] }) }) as never,
    )
    await expect(probeStreams("/tmp/x.mp4")).resolves.toEqual({ videoCodec: "h264", hasAudio: false, width: 1920, height: 1080, audioCodec: null, audioChannels: null })
  })

  it("sees audio regardless of stream order", async () => {
    vi.mocked(spawn).mockReturnValue(
      fakeProc({
        stdout: JSON.stringify({
          streams: [
            { codec_type: "audio", codec_name: "aac", channels: 6 },
            { codec_type: "video", codec_name: "hevc" },
          ],
        }),
      }) as never,
    )
    // No size reported: unknown, not zero. The audio's codec and channels are read (5.1 here: stereo-audio.ts encodes it to two).
    await expect(probeStreams("/tmp/x.mp4")).resolves.toEqual({ videoCodec: "hevc", hasAudio: true, width: null, height: null, audioCodec: "aac", audioChannels: 6 })
  })

  /**
   * "Probe failed" must NOT read as "no audio" — otherwise every corrupt
   * download would also claim to be silent, and the warning stops meaning
   * anything. null is unknown; only `false` is a real missing-audio verdict.
   */
  it("reports unknown (null), not missing, when the probe fails", async () => {
    vi.mocked(spawn).mockReturnValue(fakeProc({ code: 1 }) as never)
    await expect(probeStreams("/tmp/x.mp4")).resolves.toEqual({ videoCodec: null, hasAudio: null, width: null, height: null, audioCodec: null, audioChannels: null })
  })

  it("reports unknown when ffprobe cannot be spawned at all", async () => {
    vi.mocked(spawn).mockReturnValue(fakeProc({ error: new Error("ENOENT") }) as never)
    await expect(probeStreams("/tmp/x.mp4")).resolves.toEqual({ videoCodec: null, hasAudio: null, width: null, height: null, audioCodec: null, audioChannels: null })
  })
})

/**
 * The regression these pin: the image sets `YOUTUBE_DL_SKIP_DOWNLOAD=1`, so the
 * bundled binary is never fetched — yet the code spawned it anyway, and every
 * social-video path died with `spawn .../bin/yt-dlp ENOENT`, silently. The image
 * now ships the real binary and points YOUTUBE_DL_DIR at it; resolution must
 * prefer that, and must never hand `spawn` a path it already knows is absent.
 */
describe("resolveYtDlpBin", () => {
  it("prefers YOUTUBE_DL_DIR — the env `youtube-dl-exec` itself reads", () => {
    const dir = mkdtempSync(join(tmpdir(), "ytdlp-"))
    const bin = join(dir, "yt-dlp")
    writeFileSync(bin, "#!/bin/sh\n")
    expect(resolveYtDlpBin({ YOUTUBE_DL_DIR: dir } as NodeJS.ProcessEnv)).toBe(bin)
  })

  it("ignores YOUTUBE_DL_DIR when no binary is actually there", () => {
    const empty = mkdtempSync(join(tmpdir(), "ytdlp-empty-"))
    // Must NOT return the non-existent env path — that is precisely the ENOENT bug.
    expect(resolveYtDlpBin({ YOUTUBE_DL_DIR: empty } as NodeJS.ProcessEnv)).not.toBe(
      join(empty, "yt-dlp"),
    )
  })

  it("falls back to a bare PATH lookup rather than a path known to be absent", () => {
    // No env dir, and (in CI) no postinstalled bundle → must degrade to "yt-dlp"
    // so the OS resolves it, instead of spawning a guaranteed-missing path.
    const resolved = resolveYtDlpBin({} as NodeJS.ProcessEnv)
    expect(resolved === "yt-dlp" || resolved.endsWith("/bin/yt-dlp")).toBe(true)
  })
})

/**
 * The regression these pin: PR #77 dropped the android client pin (it capped
 * downloads at 360p), leaving every YouTube fetch on the default (web) client.
 * YouTube's watch page then 429s the web client from Railway's datacenter IP,
 * taking video imports 100% down ("Couldn't fetch this video"). The ladder
 * retries default → android — best quality first, guaranteed-working android
 * last — for YouTube only; every other host keeps its single attempt.
 *
 * The `tv` rung that sat between them is gone: YouTube answers the plain TV
 * client "The page needs to be reloaded" for every video, so it only spent a
 * player request through the paid proxy on every fallback.
 */
describe("youtubeClientLadder", () => {
  it("YouTube URLs get the default → android ladder, in order — no tv rung", () => {
    const rungs = youtubeClientLadder("https://www.youtube.com/watch?v=x")
    expect(rungs.map((r) => r.label)).toEqual(["default", "android"])
    // Rung 1 is the pin-free base args — no extractor-args, so best quality.
    expect(rungs[0].extractorArgs).toEqual([])
    expect(rungs[1].extractorArgs).toEqual(["--extractor-args", "youtube:player_client=android"])
    expect(rungs.flatMap((r) => r.extractorArgs).join(" ")).not.toContain("player_client=tv")
  })

  it("only the android rung is progressive-only (one muxed 360p stream, no separate halves)", () => {
    const rungs = youtubeClientLadder("https://www.youtube.com/watch?v=x")
    expect(rungs[0].progressiveOnly).toBeUndefined()
    expect(rungs[1].progressiveOnly).toBe(true)
  })

  it("treats youtu.be and music.youtube.com as YouTube (2 rungs)", () => {
    expect(youtubeClientLadder("https://youtu.be/x")).toHaveLength(2)
    expect(youtubeClientLadder("https://music.youtube.com/watch?v=x")).toHaveLength(2)
  })

  it("the HD section path's rungs are the ladder without the progressive-only android rung", () => {
    expect(separateStreamRungs("https://www.youtube.com/watch?v=x")).toEqual([{ label: "default", extractorArgs: [] }])
    // Every other host already has the one default attempt — unchanged.
    expect(separateStreamRungs("https://www.tiktok.com/@a/video/1")).toEqual([{ label: "default", extractorArgs: [] }])
  })

  it("non-YouTube hosts get exactly one default-client attempt", () => {
    for (const url of [
      "https://www.tiktok.com/@a/video/1",
      "https://www.instagram.com/reel/x",
      "https://x.com/a/status/1",
      "https://www.facebook.com/watch?v=1",
    ]) {
      const rungs = youtubeClientLadder(url)
      expect(rungs).toHaveLength(1)
      expect(rungs[0]).toEqual({ label: "default", extractorArgs: [] })
    }
  })
})

describe("runThroughClientLadder", () => {
  it("stops at the first success — a rung-1 win runs the attempt exactly once", async () => {
    const attempt = vi.fn().mockResolvedValue("ok")
    await expect(runThroughClientLadder("https://youtu.be/x", attempt)).resolves.toBe("ok")
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(attempt.mock.calls[0][0].label).toBe("default")
  })

  it("a first-attempt failure advances to rung 2 with the android extractor-args", async () => {
    const attempt = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP Error 403: Forbidden"))
      .mockResolvedValueOnce("ok")
    await expect(runThroughClientLadder("https://youtu.be/x", attempt)).resolves.toBe("ok")
    expect(attempt).toHaveBeenCalledTimes(2)
    expect(attempt.mock.calls[1][0].label).toBe("android")
    expect(attempt.mock.calls[1][0].extractorArgs).toContain("youtube:player_client=android")
  })

  it("when every rung fails, the LAST rung's error is what propagates", async () => {
    const attempt = vi.fn((rung: YtClientRung) => Promise.reject(new Error(`rung ${rung.label} failed`)))
    await expect(runThroughClientLadder("https://youtu.be/x", attempt)).rejects.toThrow("rung android failed")
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it("runs only the rungs it is given — the HD section path's separate-stream rungs never reach android", async () => {
    const attempt = vi.fn((rung: YtClientRung) => Promise.reject(new Error(`rung ${rung.label} failed`)))
    await expect(
      runThroughClientLadder("https://youtu.be/x", attempt, separateStreamRungs("https://youtu.be/x")),
    ).rejects.toThrow("rung default failed")
    expect(attempt.mock.calls.map(([rung]) => rung.label)).toEqual(["default"])
  })

  it("non-YouTube hosts try once and propagate that single error unchanged", async () => {
    const attempt = vi.fn().mockRejectedValue(new Error("tiktok boom"))
    await expect(runThroughClientLadder("https://tiktok.com/x", attempt)).rejects.toThrow("tiktok boom")
    expect(attempt).toHaveBeenCalledTimes(1)
  })
})

/**
 * End-to-end wiring of the ladder into the real yt-dlp spawn (spawn is mocked).
 * These exercise the all-rungs-fail path, which rejects inside the ladder before
 * any ffprobe/fs work — so the mocked spawn calls ARE the ladder attempts.
 */
describe("downloadYouTubeVideo — client ladder wiring", () => {
  beforeEach(() => vi.mocked(spawn).mockReset())

  const argsOfCall = (call: number) => vi.mocked(spawn).mock.calls[call][1] as string[]

  it("retries default → android, appending each rung's extractor-args to the spawn", async () => {
    // mockImplementationOnce (not mockReturnValueOnce): each fakeProc — and its
    // queued close emit — must be created lazily WHEN that rung spawns, so its
    // listeners are attached before the microtask fires. Building both
    // eagerly would fire rung 2's close before its listeners existed.
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ stderr: "ERROR: default\nERROR: HTTP Error 403: Forbidden", code: 1 }) as never)
      .mockImplementationOnce(() => fakeProc({ stderr: "ERROR: android\nERROR: android rung final line", code: 1 }) as never)

    await expect(
      downloadYouTubeVideo({ url: "https://www.youtube.com/watch?v=x", outPath: "/tmp/x.mp4" }),
    ).rejects.toThrow("android rung final line")

    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(2)
    // Rung 1 (default) carries no client pin; rung 2 adds android.
    expect(argsOfCall(0).join(" ")).not.toContain("player_client")
    expect(argsOfCall(1)).toContain("youtube:player_client=android")
  })

  it("propagates the stderr LAST line of the final failed rung (SSE + mapYtdlpError contract)", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ stderr: "ERROR: first rung line", code: 1 }) as never)
      .mockImplementationOnce(
        () => fakeProc({ stderr: "WARNING: noise\nERROR: unable to download video data: HTTP Error 403", code: 1 }) as never,
      )
    await expect(
      downloadYouTubeVideo({ url: "https://youtu.be/x", outPath: "/tmp/x.mp4" }),
    ).rejects.toThrow("ERROR: unable to download video data: HTTP Error 403")
  })

  it("a SECTION download runs HD at the asked height, then HD at 720, then the progressive fallback ladder — section args ride EVERY spawn", async () => {
    for (const msg of ["hd uncapped down", "hd 720 down", "default down", "android down"]) {
      vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: `ERROR: ${msg}`, code: 1 }) as never)
    }

    await expect(
      downloadYouTubeVideo({
        url: "https://www.youtube.com/watch?v=x",
        outPath: "/tmp/x.mp4",
        section: { startSec: 10, endSec: 20 },
      }),
    ).rejects.toThrow("android down")

    // 1 HD attempt uncapped + 1 HD attempt at 720 (each: the default rung's
    // VIDEO half fails; the progressive-only android rung has no separate
    // halves to give, so the HD ladder skips it) + 2 progressive attempts (the
    // full ladder).
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(4)
    const formats = [0, 1, 2, 3].map((c) => argsOfCall(c)[argsOfCall(c).indexOf("--format") + 1])
    expect(formats).toEqual([
      sectionHdVideoSelector(),
      sectionHdVideoSelector(720),
      "b[ext=mp4]/b/b[ext=mp4]/b",
      "b[ext=mp4]/b/b[ext=mp4]/b",
    ])
    for (const call of [0, 1]) {
      const hd = argsOfCall(call)
      expect(hd).not.toContain("--merge-output-format")
      expect(hd.join(" ")).not.toContain("player_client")
    }
    for (const call of [0, 1, 2, 3]) {
      const args = argsOfCall(call)
      expect(args[args.indexOf("--download-sections") + 1]).toBe("*7-23")
    }
    // The progressive fallback: default first, android last.
    expect(argsOfCall(2).join(" ")).not.toContain("player_client")
    expect(argsOfCall(3)).toContain("youtube:player_client=android")
  })

  it("a part tries HD on EVERY proxy (1080, then 720) before any progressive attempt, and never on the android rung", async () => {
    process.env.YTDLP_PROXY_POOL = "http://u:p@main:1 | http://u:p@fallback:2"
    try {
      // HD≤1080 × 2 proxies, HD≤720 × 2 proxies, then progressive (default, android) × 2 proxies.
      for (let i = 0; i < 8; i++) {
        vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: `ERROR: spawn ${i} down`, code: 1 }) as never)
      }
      await expect(
        downloadYouTubeVideo({
          url: "https://www.youtube.com/watch?v=x",
          outPath: "/tmp/x.mp4",
          section: { startSec: 10, endSec: 20 },
          maxHeight: 1080,
        }),
      ).rejects.toThrow("spawn 7 down") // the last proxy's progressive android rung
      expect(vi.mocked(spawn)).toHaveBeenCalledTimes(8)
      const calls = vi.mocked(spawn).mock.calls.map((call) => call[1] as string[])
      const formats = calls.map((args) => args[args.indexOf("--format") + 1])
      const progressive = sectionFormatSelector(1080)
      expect(formats).toEqual([
        sectionHdVideoSelector(1080), sectionHdVideoSelector(1080),
        sectionHdVideoSelector(720), sectionHdVideoSelector(720),
        progressive, progressive, progressive, progressive,
      ])
      // Every attempt went through a proxy (the localhost auth shim of that proxy).
      for (const args of calls) expect(args).toContain("--proxy")
      for (const args of calls.slice(0, 4)) expect(args.join(" ")).not.toContain("player_client=android")
      expect(calls[5]).toContain("youtube:player_client=android")
      expect(calls[7]).toContain("youtube:player_client=android")
    } finally {
      delete process.env.YTDLP_PROXY_POOL
    }
  })

  it("a part of a non-YouTube link has no 720 step: HD at the asked height, then the progressive stream", async () => {
    for (const msg of ["hd 1080 down", "progressive down"]) {
      vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: `ERROR: ${msg}`, code: 1 }) as never)
    }
    await expect(
      downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath: "/tmp/x.mp4", section: { startSec: 10, endSec: 20 }, maxHeight: 1080 }),
    ).rejects.toThrow("progressive down")
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(2)
    expect(argsOfCall(0)[argsOfCall(0).indexOf("--format") + 1]).toBe(sectionHdVideoSelector(1080))
    expect(argsOfCall(1)[argsOfCall(1).indexOf("--format") + 1]).toBe(sectionFormatSelector(1080))
  })

  it("an Instagram part keeps the order of before: HD then progressive on the free direct attempt, and only then the pool", async () => {
    process.env.YTDLP_PROXY_POOL = "http://u:p@main:1"
    try {
      for (const msg of ["hd direct down", "progressive direct down", "hd pool down", "progressive pool down"]) {
        vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: `ERROR: ${msg}`, code: 1 }) as never)
      }
      await expect(
        downloadYouTubeVideo({ url: "https://www.instagram.com/reels/DYFWlx7xBi0/", outPath: "/tmp/x.mp4", section: { startSec: 10, endSec: 20 }, maxHeight: 1080 }),
      ).rejects.toThrow("progressive pool down")
      expect(vi.mocked(spawn)).toHaveBeenCalledTimes(4)
      const calls = vi.mocked(spawn).mock.calls.map((call) => call[1] as string[])
      const formats = calls.map((args) => args[args.indexOf("--format") + 1])
      expect(formats).toEqual([
        sectionHdVideoSelector(1080), sectionFormatSelector(1080), // the free direct attempt, both steps
        sectionHdVideoSelector(1080), sectionFormatSelector(1080), // then the paid pool
      ])
      // Direct attempts carry no proxy; the pool's go through it (its localhost auth shim).
      expect(calls[0]).not.toContain("--proxy")
      expect(calls[1]).not.toContain("--proxy")
      expect(calls[2]).toContain("--proxy")
      expect(calls[3]).toContain("--proxy")
    } finally {
      delete process.env.YTDLP_PROXY_POOL
    }
  })

  it("a part asked at 720 or less has no second HD pass", async () => {
    for (const msg of ["hd 720 down", "default down", "android down"]) {
      vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: `ERROR: ${msg}`, code: 1 }) as never)
    }
    await expect(
      downloadYouTubeVideo({ url: "https://www.youtube.com/watch?v=x", outPath: "/tmp/x.mp4", section: { startSec: 10, endSec: 20 }, maxHeight: 720 }),
    ).rejects.toThrow("android down")
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(3)
    expect(argsOfCall(0)[argsOfCall(0).indexOf("--format") + 1]).toBe(sectionHdVideoSelector(720))
  })

  it("every ladder rung shares the capped --format — maxHeight lives in the BASE args", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ stderr: "ERROR: default down", code: 1 }) as never)
      .mockImplementationOnce(() => fakeProc({ stderr: "ERROR: android down", code: 1 }) as never)

    await expect(
      downloadYouTubeVideo({ url: "https://www.youtube.com/watch?v=x", outPath: "/tmp/x.mp4", maxHeight: 720 }),
    ).rejects.toThrow("android down")

    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(2)
    for (const call of [0, 1]) {
      const args = argsOfCall(call)
      expect(args[args.indexOf("--format") + 1]).toBe(videoFormatSelector(720))
    }
  })

  it("spawns yt-dlp exactly once for a non-YouTube host, with no client pin", async () => {
    vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: "ERROR: tiktok boom", code: 1 }) as never)
    await expect(
      downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath: "/tmp/x.mp4" }),
    ).rejects.toThrow("tiktok boom")
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(1)
    expect(argsOfCall(0).join(" ")).not.toContain("player_client")
  })
})

/**
 * Proxy-pool failover: a download tries each proxy in the resolved chain
 * (YTDLP_PROXY_POOL tiers, then the legacy fallback), running the full client
 * ladder per proxy, until one succeeds — then it stops.
 */
describe("downloadYouTubeVideo — proxy pool failover", () => {
  beforeEach(() => vi.mocked(spawn).mockReset())
  afterEach(() => {
    delete process.env.YTDLP_PROXY_POOL
    delete process.env.YTDLP_PROXY
  })
  const argsOfCall = (call: number) => vi.mocked(spawn).mock.calls[call][1] as string[]

  it("exhausts the main tier then the fallback (2 proxies × 2 rungs), last error propagates", async () => {
    process.env.YTDLP_PROXY_POOL = "http://u:p@main:1 | http://u:p@fallback:2"
    for (let i = 0; i < 4; i++) {
      vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ stderr: `ERROR: attempt ${i} down`, code: 1 }) as never)
    }
    await expect(
      downloadYouTubeVideo({ url: "https://www.youtube.com/watch?v=x", outPath: "/tmp/x.mp4" }),
    ).rejects.toThrow("attempt 3 down") // the LAST proxy's last rung
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(4)
    for (const c of [0, 1]) expect(argsOfCall(c)).toContain("http://u:p@main:1")
    for (const c of [2, 3]) expect(argsOfCall(c)).toContain("http://u:p@fallback:2")
  })

  it("stops at the first proxy when its download succeeds — the fallback is never spawned", async () => {
    process.env.YTDLP_PROXY_POOL = "http://u:p@main:1 | http://u:p@fallback:2"
    // Rung 1 (default) on the main proxy succeeds → the ladder returns and the loop
    // breaks; findDownloadedFile then fails (no real file), but crucially the
    // fallback proxy is never tried.
    vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
    await expect(
      downloadYouTubeVideo({ url: "https://www.youtube.com/watch?v=x", outPath: "/tmp/x.mp4" }),
    ).rejects.toThrow(/did not produce an output file/i)
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(1)
    expect(argsOfCall(0)).toContain("http://u:p@main:1")
  })
})

/**
 * Silent-download failover: Instagram serves some datacenter IPs a degraded,
 * audio-less format set per-post — the download SUCCEEDS but the file has no
 * audio stream, so `requireAudio` used to fail the import terminally even though
 * the same post fetches fine (with audio) through the ISP/residential pool.
 * With `requireAudio` set, a definitely-silent download now counts as a FAILED
 * ATTEMPT: the file is discarded and the next proxy in the attempt chain tries
 * again. Only the last attempt's silent file still fails with the canonical
 * no-audio error.
 */
/**
 * A whole video's audio lands as stereo too: YouTube's merge can take a 5.1
 * stream (format 258) when no stereo one is offered, and an h264 download is
 * otherwise kept as it arrived. Only the sound is encoded; the picture is copied.
 */
describe("downloadYouTubeVideo — a whole video's 5.1 audio is downmixed to stereo", () => {
  let outPath: string
  beforeEach(() => {
    vi.mocked(spawn).mockReset()
    outPath = join(mkdtempSync(join(tmpdir(), "stereo-")), "x.mp4")
    writeFileSync(outPath, "downloaded-video")
  })
  const probeJson = (channels: number) =>
    JSON.stringify({ streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080 }, { codec_type: "audio", codec_name: "aac", channels }] })

  it("6 channels: one ffmpeg copies the picture and encodes the sound to two", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never) // yt-dlp
      .mockImplementationOnce(() => fakeProc({ stdout: probeJson(6) }) as never) // ffprobe
      .mockImplementationOnce((_cmd, args) => {
        writeFileSync((args as string[]).at(-1)!, "stereo-video") // ffmpeg writes its output
        return fakeProc({ code: 0 }) as never
      })
    await expect(downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath })).resolves.toBeUndefined()
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(3)
    const [cmd, ffmpegArgs] = vi.mocked(spawn).mock.calls[2] as unknown as [string, string[]]
    expect(cmd).toBe("ffmpeg")
    expect(ffmpegArgs.join(" ")).toContain("-c:v copy -c:a aac -ac 2")
    expect(readFileSync(outPath, "utf8")).toBe("stereo-video")
  })

  it("an aborted (deadline-held) download kills the downmix and leaves no temp file", async () => {
    const controller = new AbortController()
    let killedWith: string | undefined
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never) // yt-dlp
      .mockImplementationOnce(() => fakeProc({ stdout: probeJson(6) }) as never) // ffprobe
      .mockImplementationOnce((_cmd, args) => {
        // ffmpeg starts writing its output, then the caller aborts while it runs.
        writeFileSync((args as unknown as string[]).at(-1)!, "partial")
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: (signal?: string) => boolean }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        proc.kill = (signal?: string) => {
          killedWith = signal
          queueMicrotask(() => proc.emit("close", null))
          return true
        }
        queueMicrotask(() => controller.abort())
        return proc as never
      })
    const run = downloadYouTubeVideo({
      url: "https://www.tiktok.com/@a/video/1",
      outPath,
      hardening: { extraArgs: [], env: { PATH: "/usr/bin" }, totalTimeoutMs: 60_000, signal: controller.signal },
    })
    await expect(run).rejects.toMatchObject({ name: "YtDlpHaltError", reason: "aborted" })
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(3)
    expect(killedWith).toBe("SIGKILL")
    // The partial stereo copy is gone; only the download itself is left, the caller's to clean.
    expect(readdirSync(dirname(outPath)).filter((name) => name.startsWith(".stereo-"))).toEqual([])
  })

  it("2 channels: nothing is encoded, the file is kept as it arrived", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: probeJson(2) }) as never)
    await expect(downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath })).resolves.toBeUndefined()
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(2)
    expect(readFileSync(outPath, "utf8")).toBe("downloaded-video")
  })

  /** The mux's one rule (`fitsStereo`) on both of the whole video's branches. */
  const probeOf = (videoCodec: string, audio: { codec_name?: string; channels?: number }) =>
    JSON.stringify({ streams: [{ codec_type: "video", codec_name: videoCodec, width: 1280, height: 720 }, { codec_type: "audio", ...audio }] })
  const ffmpegRun = () =>
    vi.mocked(spawn).mockImplementationOnce((_cmd, args) => {
      writeFileSync((args as unknown as string[]).at(-1)!, "encoded")
      return fakeProc({ code: 0 }) as never
    })
  const ffmpegArgsOf = (call: number) => (vi.mocked(spawn).mock.calls[call] as unknown as [string, string[]])[1].join(" ")

  it.each([
    ["stereo Opus", { codec_name: "opus", channels: 2 }],
    ["mono AAC", { codec_name: "aac", channels: 1 }],
    ["AAC of unknown channels", { codec_name: "aac" }],
  ])("h264 with %s: the sound is encoded to stereo AAC, the picture copied", async (_name, audio) => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: probeOf("h264", audio) }) as never)
    ffmpegRun()
    await expect(downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath })).resolves.toBeUndefined()
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(3)
    expect(ffmpegArgsOf(2)).toContain("-c:v copy -c:a aac -ac 2")
  })

  it("not h264 (re-encoded anyway): stereo AAC keeps its channels, 5.1 is made two, by the same rule", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: probeOf("vp9", { codec_name: "aac", channels: 2 }) }) as never)
    ffmpegRun()
    await expect(downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath })).resolves.toBeUndefined()
    expect(ffmpegArgsOf(2)).toContain("-c:v libx264")
    expect(ffmpegArgsOf(2)).not.toContain("-ac 2")

    vi.mocked(spawn).mockReset()
    writeFileSync(outPath, "downloaded-video")
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: probeOf("vp9", { codec_name: "aac", channels: 6 }) }) as never)
    ffmpegRun()
    await expect(downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath })).resolves.toBeUndefined()
    expect(ffmpegArgsOf(2)).toContain("-c:a aac -ac 2")
  })
})

/**
 * What a part landed at is logged with the step and the attempt that produced
 * it — the line that tells, after a release, whether parts arrive in HD
 * through the production proxy.
 */
describe("downloadYouTubeVideo — a part logs the step it landed on", () => {
  beforeEach(() => vi.mocked(spawn).mockReset())

  it("HD≤1080 fails, HD≤720 lands: `section landed HD≤720 1280x720 on attempt 2/3 (HD≤720, direct)`", async () => {
    const dir = mkdtempSync(join(tmpdir(), "section-landed-"))
    const outPath = join(dir, "part.mp4")
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    try {
      vi.mocked(spawn)
        // attempt 1 (HD≤1080): the video half is refused
        .mockImplementationOnce(() => fakeProc({ stderr: "ERROR: ffmpeg exited with code 8", code: 1 }) as never)
        // attempt 2 (HD≤720): the video half, then the audio half, land
        .mockImplementationOnce(() => {
          writeFileSync(join(dir, "part.vid.mp4"), "video-half")
          return fakeProc({ code: 0 }) as never
        })
        .mockImplementationOnce(() => {
          writeFileSync(join(dir, "part.aud.m4a"), "audio-half")
          return fakeProc({ code: 0 }) as never
        })
        // ffprobe of the audio half (stereo AAC: the mux copies it)
        .mockImplementationOnce(() => fakeProc({ stdout: JSON.stringify({ streams: [{ codec_type: "audio", codec_name: "aac", channels: 2 }] }) }) as never)
        // the local mux writes the part
        .mockImplementationOnce(() => {
          writeFileSync(outPath, "muxed-part")
          return fakeProc({ code: 0 }) as never
        })
        // ffprobe of the part
        .mockImplementationOnce(() => fakeProc({
          stdout: JSON.stringify({
            streams: [
              { codec_type: "video", codec_name: "h264", width: 1280, height: 720 },
              { codec_type: "audio", codec_name: "aac", channels: 2 },
            ],
          }),
        }) as never)

      await expect(
        downloadYouTubeVideo({ url: "https://www.youtube.com/watch?v=x", outPath, section: { startSec: 10, endSec: 20 }, maxHeight: 1080 }),
      ).resolves.toBeUndefined()

      const lines = log.mock.calls.map((call) => String(call[0]))
      expect(lines).toContain("[download-video] attempt 1/3 (HD≤1080, direct) failed (ERROR: ffmpeg exited with code 8); trying next")
      expect(lines).toContain("[download-video] section landed HD≤720 1280x720 on attempt 2/3 (HD≤720, direct)")
      // The progressive step was never reached: the refused video half, the two halves, the audio half's probe, the mux, the part's probe.
      expect(vi.mocked(spawn)).toHaveBeenCalledTimes(6)
    } finally {
      log.mockRestore()
    }
  })
})

describe("downloadYouTubeVideo — silent-download proxy failover (Instagram)", () => {
  const IG_URL = "https://www.instagram.com/reels/DYFWlx7xBi0/"
  const IG_PROXY = "http://u:p@isp1:1"
  let outPath: string

  beforeEach(() => {
    vi.mocked(spawn).mockReset()
    process.env.YTDLP_PROXY_POOL = IG_PROXY
    // A real on-disk file: the provider stats/probes (and between-attempt
    // cleanup unlinks) the actual download target.
    outPath = join(mkdtempSync(join(tmpdir(), "ig-failover-")), "x.mp4")
    writeFileSync(outPath, "fake-video-bytes")
  })
  afterEach(() => {
    delete process.env.YTDLP_PROXY_POOL
    delete process.env.YTDLP_PROXY
  })

  const argsOfCall = (call: number) => vi.mocked(spawn).mock.calls[call][1] as string[]
  const ffprobeJson = (hasAudio: boolean) =>
    JSON.stringify({
      streams: [
        { codec_type: "video", codec_name: "h264" },
        // A real probe states the channel count; stereo AAC is kept as it is (fitsStereo).
        ...(hasAudio ? [{ codec_type: "audio", codec_name: "aac", channels: 2 }] : []),
      ],
    })

  it("a silent direct download retries through the proxy; the proxied (audible) result wins", async () => {
    vi.mocked(spawn)
      // attempt 1 (direct): yt-dlp succeeds…
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      // …but ffprobe finds NO audio → discard + failover
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(false) }) as never)
      // attempt 2 (proxy): yt-dlp succeeds — recreate the file the failover discarded
      .mockImplementationOnce(() => {
        writeFileSync(outPath, "fake-video-bytes-take-2")
        return fakeProc({ code: 0 }) as never
      })
      // …and this one HAS audio
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(true) }) as never)

    await expect(
      downloadYouTubeVideo({ url: IG_URL, outPath, requireAudio: true }),
    ).resolves.toBeUndefined()

    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(4)
    // attempt 1 carried no proxy; attempt 2 carried the pool proxy
    expect(argsOfCall(0)).not.toContain("--proxy")
    expect(argsOfCall(2)).toContain(IG_PROXY)
  })

  it("silent through EVERY attempt: the canonical no-audio error propagates", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(false) }) as never)
      .mockImplementationOnce(() => {
        writeFileSync(outPath, "fake-video-bytes-take-2")
        return fakeProc({ code: 0 }) as never
      })
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(false) }) as never)

    await expect(
      downloadYouTubeVideo({ url: IG_URL, outPath, requireAudio: true }),
    ).rejects.toThrow(/no audio track/i)
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(4)
  })

  it("without requireAudio a silent download is a valid result — no failover burn", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(false) }) as never)

    await expect(downloadYouTubeVideo({ url: IG_URL, outPath })).resolves.toBeUndefined()
    // one yt-dlp + one ffprobe — the proxy attempt never happened
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(2)
    expect(argsOfCall(0)).not.toContain("--proxy")
  })

  it("a silent TikTok download still fails immediately — no proxy chain for TikTok", async () => {
    vi.mocked(spawn)
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(false) }) as never)

    await expect(
      downloadYouTubeVideo({ url: "https://www.tiktok.com/@a/video/1", outPath, requireAudio: true }),
    ).rejects.toThrow(/no audio track/i)
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(2)
  })

  it("a FAILED direct Instagram download (not just a silent one) also fails over to the proxy", async () => {
    vi.mocked(spawn)
      // attempt 1 (direct): Instagram's anonymous wall
      .mockImplementationOnce(() =>
        fakeProc({ stderr: "ERROR: [Instagram] Instagram sent an empty media response", code: 1 }) as never,
      )
      // attempt 2 (proxy): succeeds with audio
      .mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
      .mockImplementationOnce(() => fakeProc({ stdout: ffprobeJson(true) }) as never)

    await expect(
      downloadYouTubeVideo({ url: IG_URL, outPath, requireAudio: true }),
    ).resolves.toBeUndefined()
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(3)
    expect(argsOfCall(1)).toContain(IG_PROXY)
  })
})

/**
 * "No audio makes no sense for a voice changer": import callers pass
 * `requireAudio`, so a silent download fails honestly instead of being ingested.
 * A DEFINITE no-audio (`false`) is required — a probe glitch (`null`) never fails
 * an import.
 */
describe("assertAudioPresent", () => {
  it("throws only when requireAudio AND the download is definitely silent", () => {
    expect(() => assertAudioPresent(false, true)).toThrow(/no audio track/i)
  })
  it("does not throw when audio is present", () => {
    expect(() => assertAudioPresent(true, true)).not.toThrow()
  })
  it("does not throw on unknown audio (null probe) — never fail an import on a probe glitch", () => {
    expect(() => assertAudioPresent(null, true)).not.toThrow()
  })
  it("does not throw when requireAudio is unset — a silent video is valid for general callers", () => {
    expect(() => assertAudioPresent(false, undefined)).not.toThrow()
    expect(() => assertAudioPresent(false, false)).not.toThrow()
  })
})

/**
 * The re-encode must not add `-c:a aac` to a video with no audio stream — that
 * makes ffmpeg abort ("Invalid argument", exit 234), the crash that turned a
 * silent download into a failed import.
 */
describe("reencodeToH264 — audio-conditional args", () => {
  beforeEach(() => vi.mocked(spawn).mockReset())
  const ffmpegArgs = () => vi.mocked(spawn).mock.calls[0][1] as string[]

  it("re-encodes video-only (`-an`, no `-c:a`) when hasAudio is false", async () => {
    vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
    await reencodeToH264("/tmp/in.webm", "/tmp/out.mp4", false)
    const args = ffmpegArgs()
    expect(args).toContain("-an")
    expect(args).not.toContain("-c:a")
  })

  it("encodes aac when hasAudio is true", async () => {
    vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
    await reencodeToH264("/tmp/in.webm", "/tmp/out.mp4", true)
    const args = ffmpegArgs()
    expect(args[args.indexOf("-c:a") + 1]).toBe("aac")
    expect(args).not.toContain("-an")
  })

  it("keeps aac on unknown audio (null probe) — the safe default", async () => {
    vi.mocked(spawn).mockImplementationOnce(() => fakeProc({ code: 0 }) as never)
    await reencodeToH264("/tmp/in.webm", "/tmp/out.mp4", null)
    expect(ffmpegArgs()).toContain("-c:a")
  })
})

describe("buildYtDlpSectionStreamArgs — one half of an HD section download (2026-08-02 import-quality fix)", () => {
  const section = { startSec: 10, endSec: 40 }

  it("carries the padded section range + keyframe cuts, the given single-stream format, and NO merge flag", () => {
    const args = buildYtDlpSectionStreamArgs({
      url: "https://youtu.be/x", outTemplate: "/tmp/x.vid.%(ext)s",
      format: "bv*[vcodec^=avc1]", section, proxyArgs: [],
    })
    expect(args[args.indexOf("--format") + 1]).toBe("bv*[vcodec^=avc1]")
    expect(args[args.indexOf("--output") + 1]).toBe("/tmp/x.vid.%(ext)s")
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*7-43") // ±SECTION_PAD_SEC
    expect(args).toContain("--force-keyframes-at-cuts")
    // Single stream — nothing to merge; the caller muxes the halves locally.
    expect(args).not.toContain("--merge-output-format")
  })

  it("an EXACT section's half is cut at the asked range, like the progressive lane", () => {
    const args = buildYtDlpSectionStreamArgs({
      url: "https://youtu.be/x", outTemplate: "/tmp/x.vid.%(ext)s",
      format: "bv*[vcodec^=avc1]", section: { startSec: 10, endSec: 40, exact: true }, proxyArgs: [],
    })
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*10-40")
    expect(args).toContain("--force-keyframes-at-cuts")
  })

  it("floors the padded start at 0 (a section starting near the clip head)", () => {
    const args = buildYtDlpSectionStreamArgs({
      url: "https://youtu.be/x", outTemplate: "/tmp/x.aud.%(ext)s",
      format: "ba[ext=m4a]/ba", section: { startSec: 1, endSec: 9 }, proxyArgs: [],
    })
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*0-12")
  })

  it("writes the thumbnail sidecar ONLY when asked (the video half), and threads proxy args", () => {
    const vid = buildYtDlpSectionStreamArgs({
      url: "https://youtu.be/x", outTemplate: "/tmp/x.vid.%(ext)s",
      format: "bv*", section, proxyArgs: ["--proxy", "http://127.0.0.1:9"], writeThumbnail: true,
    })
    expect(vid).toContain("--write-thumbnail")
    expect(vid[vid.indexOf("--proxy") + 1]).toBe("http://127.0.0.1:9")
    const aud = buildYtDlpSectionStreamArgs({
      url: "https://youtu.be/x", outTemplate: "/tmp/x.aud.%(ext)s",
      format: "ba", section, proxyArgs: [],
    })
    expect(aud).not.toContain("--write-thumbnail")
  })
})
