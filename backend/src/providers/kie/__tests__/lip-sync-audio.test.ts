/**
 * OmniHuman 2.0's audio: PRICE AND SEND THE SAME BYTES (decided 2026-11-11).
 *
 * The run was held on a measurement of the caller's URL, and a URL can answer
 * a second fetch with a different file. So the provider downloads the audio
 * once under a hard cap on the bytes it actually reads, measures THOSE bytes
 * by decoding them (the measure the hold used), refuses a file that bills more
 * than the hold (deterministic: failed and refunded now, nothing sent
 * upstream), ALWAYS encodes it to MP3 (padding to 4 s), measures the encode
 * and refuses one that plays longer than the hold, and sends only OUR stored
 * encode. An honest file runs, billed as reserved.
 *
 * The download is the real `downloadFile` over a stood-in `safeFetch` (so the
 * byte cap is the real one); the decoded-length measure, ffmpeg, the upload
 * and KIE are stood in (decoded-audio-length.test.ts runs the real measure, and
 * lip-sync-audio-parity.test.ts the real chain on real files).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { writeFile } from "node:fs/promises"
import sharp from "sharp"
import { mp3ChainTail, mp3EncodeArgs } from "../../video/mp3-encode.js"

const state = vi.hoisted(() => ({
  /** What the caller's server answers, fetch after fetch, by URL. */
  served: new Map<string, Array<{ bytes: number; declared?: number }>>(),
  /** What the decoded-length measure reads of each local file, in order: seconds, "over" (past the cap), undefined (decoded nothing) or an error. */
  measures: [] as Array<number | "over" | undefined | Error>,
  measureCaps: [] as number[],
  measureFormats: [] as Array<readonly string[] | undefined>,
  ffmpegArgs: [] as string[][],
  uploaded: [] as Array<{ name: string; ext: string; type: string }>,
  kieInputs: [] as Array<Record<string, unknown>>,
  /** The size of the file ffmpeg writes (a conversion or a padding). */
  convertedBytes: 50_000,
  /** Real image bytes served by URL (the portrait). */
  images: new Map<string, Buffer>(),
  /** Images written to the job's scratch folder: the enlarged portrait. */
  uploadedImages: [] as Array<{ buffer: Buffer; name: string; ext: string }>,
}))

vi.mock("../../../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/safe-fetch.js")>()),
  safeFetch: async (url: string) => {
    const image = state.images.get(url)
    if (image) return new Response(new Uint8Array(image), { status: 200, headers: { "content-length": String(image.length) } })
    const next = state.served.get(url)?.shift()
    if (!next) return new Response(null, { status: 404 })
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let left = next.bytes
        while (left > 0) {
          const n = Math.min(left, 1 << 20)
          controller.enqueue(new Uint8Array(n))
          left -= n
        }
        controller.close()
      },
    })
    return new Response(body, { status: 200, headers: { "content-length": String(next.declared ?? next.bytes) } })
  },
}))
vi.mock("../../video/decoded-audio-length.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../video/decoded-audio-length.js")>()
  /** The source's decode and the encode's measure read the same queue, in that order. */
  const next = (opts: { capSec: number; formats?: readonly string[] }) => {
    state.measureCaps.push(opts.capSec)
    state.measureFormats.push(opts.formats)
    const value = state.measures.shift()
    if (value instanceof Error) throw value
    if (value === "over") return { overCap: true as const }
    if (value === undefined) return undefined
    return { overCap: false as const, samples: Math.round(value * real.DECODED_AUDIO_RATE_HZ), seconds: value }
  }
  return {
    ...real,
    decodeAudioToPcm: async (_path: string, _pcm: string, opts: { capSec: number; formats?: readonly string[] }) => next(opts),
    measureDecodedAudio: async (_path: string, opts: { capSec: number; formats?: readonly string[] }) => next(opts),
  }
})
vi.mock("../../video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../video/ffmpeg-utils.js")>()),
  runFfmpeg: async (args: string[]) => {
    state.ffmpegArgs.push(args)
    await writeFile(args[args.length - 1]!, Buffer.alloc(state.convertedBytes))
  },
}))
vi.mock("../../../lib/job-scratch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/job-scratch.js")>()),
  uploadJobScratchFile: async (_path: string, name: string, ext: string, type: string) => {
    state.uploaded.push({ name, ext, type })
    return `https://cdn.test/scratch/${name}.${ext}`
  },
  uploadJobScratchBuffer: async (buffer: Buffer, name: string, ext: string) => {
    state.uploadedImages.push({ buffer, name, ext })
    return `https://cdn.test/scratch/${name}.${ext}`
  },
}))
vi.mock("../client.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runKieTask: async (_model: string, input: Record<string, unknown>) => {
    state.kieInputs.push(input)
    return { resultJson: { resultUrls: ["https://kie.test/out.mp4"] }, taskId: "t1", providerMs: 1 }
  },
}))

import { LIP_SYNC_AUDIO_RATES, infinitalkCreditId } from "@nodaro/shared/credits"
import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { LIP_SYNC_INPUT_RULES, audioReadStoppedMessage, lipSyncAudioPricingOf } from "../../../lib/lip-sync-inputs.js"
import { AudioReadStoppedError } from "../../video/decoded-audio-length.js"
import { BOX_SHORTAGE_MESSAGE } from "../../video/ffmpeg-shortage-retry.js"
import { userFacingMessage } from "../../../lib/user-facing-error.js"
import {
  LIP_SYNC_ENCODE_TOLERANCE_SEC,
  LIP_SYNC_PAD_MARGIN_SEC,
  LIP_SYNC_TRIM_MARGIN_SEC,
  lipSyncAudioEncodeArgs,
  prepareLipSyncAudio,
  prepareRateLipSyncAudio,
  wholeMp3Samples,
} from "../lip-sync-audio.js"
import { KieVideoProvider, lipSyncKieCostUsd } from "../video.js"
import { KIE_LIP_SYNC_MODELS } from "../models.js"

const rate = LIP_SYNC_AUDIO_RATES["omnihuman-2-0"]!
const rule = LIP_SYNC_INPUT_RULES["omnihuman-2-0"]!
const URL_ = "https://caller.example/voice"
const serve = (...files: Array<{ bytes: number; declared?: number }>) => state.served.set(URL_, files)
const prepare = (held: number | undefined) => prepareRateLipSyncAudio(URL_, rate, rule, "OmniHuman 2.0", held)
/** The encode's audio chain (its `-af`): every pad and cut is in it. */
const audioChain = (args: readonly string[]) => args[args.indexOf("-af") + 1]

const FACE = "https://cdn.test/face.png"
const solidPng = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#c8a080" } }).png().toBuffer()

beforeEach(async () => {
  state.images.clear()
  state.images.set(FACE, await solidPng(400, 400))
  state.uploadedImages = []
  state.served.clear()
  state.measures = []
  state.measureCaps = []
  state.measureFormats = []
  state.ffmpegArgs = []
  state.uploaded = []
  state.kieInputs = []
  state.convertedBytes = 50_000
})

describe("the length our MP3 is made at", () => {
  /** The samples the last MP3 frame would hold past the audio (LAME's delay and the decoder's before it). */
  const tailOf = (samples: number) => (1152 - ((samples + 1105) % 1152)) % 1152

  it("leaves the last frame none, or the 47 samples LAME needs to close the file in it, and is at most 46 shorter", () => {
    for (let samples = 44_100; samples < 44_100 + 1152; samples++) {
      const whole = wholeMp3Samples(samples)
      expect(tailOf(whole) === 0 || tailOf(whole) >= 47, `${samples} samples`).toBe(true)
      expect(samples - whole).toBeLessThanOrEqual(46)
      if (tailOf(samples) === 0 || tailOf(samples) >= 47) expect(whole).toBe(samples)
    }
  })

  it.each([[5, 0], [15, 0], [25, 36], [57, 36], [300, 0]])("of %i whole seconds is %i samples short", (sec, short) => {
    expect(sec * 44_100 - wholeMp3Samples(sec * 44_100)).toBe(short)
  })

  it("is never under a model's minimum", () => {
    for (const { minSeconds } of Object.values(LIP_SYNC_AUDIO_RATES)) expect(wholeMp3Samples(minSeconds * 44_100)).toBe(minSeconds * 44_100)
  })

  it("audio of a few samples is left alone", () => {
    expect(wholeMp3Samples(1)).toBe(1)
  })
})

describe("an honest file runs, billed as reserved, and the model gets OUR encode", () => {
  // 10.04 s is held and billed 10 s: the hold forgives up to 0.05 s past a whole second (decided 2026-11-14),
  // and the copy is sent whole — the provider bills its own 11 s, which the platform pays.
  it("an MP3 of 10.04 s (held 10, the provider billing 11): encoded to OUR MP3 from the PCM its decode counted, never the caller's URL", async () => {
    serve({ bytes: 400_000 })
    state.measures = [10.04, 10.04]
    expect(await prepare(10)).toEqual({
      url: "https://cdn.test/scratch/lip-sync-prepared.mp3",
      measuredSec: 10.04,
      measuredSamples: 442_764,
      billedSeconds: 10,
      providerBilledSeconds: 11,
      sentSec: 10.04,
      sentSamples: 442_764,
      padded: false,
      trimmed: false,
    })
    expect(state.ffmpegArgs).toHaveLength(1)
    // The encode reads the decoded PCM — never the caller's file again.
    const encode = state.ffmpegArgs[0]!
    expect(encode[encode.indexOf("-i") + 1]).toMatch(/decoded\.pcm$/)
    expect(encode).toEqual(expect.arrayContaining(["-f", "s16le", "-c:a", "libmp3lame"]))
    // Neither padded nor cut: the audio chain is the MP3 encode's own end, nothing before it.
    expect(audioChain(encode)).toBe(mp3ChainTail())
    expect(state.uploaded).toEqual([{ name: "lip-sync-prepared", ext: "mp3", type: "audio/mpeg" }])
    // The source is decoded up to the rate's maximum plus the 0.05 s its hold forgives, as the price
    // check decodes it; the encode is measured just past the maximum, as the MP3 it is.
    expect(state.measureCaps).toEqual([300.05, 301])
    expect(state.measureFormats).toEqual([undefined, ["mp3"]])
  })

  it("a WAV is sent as OUR MP3 too — every file is encoded", async () => {
    serve({ bytes: 3_000_000 })
    state.measures = [17, 17]
    expect((await prepare(17)).url).toBe("https://cdn.test/scratch/lip-sync-prepared.mp3")
    expect(state.uploaded).toEqual([{ name: "lip-sync-prepared", ext: "mp3", type: "audio/mpeg" }])
  })

  it("3.2 s is padded past 4 s and billed 4 s — the padded encode's length never bills", async () => {
    serve({ bytes: 100_000 })
    state.measures = [3.2, 4 + LIP_SYNC_PAD_MARGIN_SEC]
    expect(await prepare(4)).toMatchObject({ padded: true, measuredSec: 3.2, billedSeconds: 4, sentSec: 4 })
    expect(audioChain(state.ffmpegArgs[0]!)).toBe(`apad=whole_dur=${4 + LIP_SYNC_PAD_MARGIN_SEC},${mp3ChainTail()}`)
  })

  it("a 40 MB WAV (over the model's 15 MB as given) is encoded to an MP3 under 15 MB, runs, and is billed as held", async () => {
    serve({ bytes: 40_000_000 })
    state.measures = [226.7, 226.7]
    state.convertedBytes = 5_440_000
    expect(await prepare(227)).toMatchObject({ padded: false, billedSeconds: 227, url: "https://cdn.test/scratch/lip-sync-prepared.mp3" })
  })

  it("a file that bills fewer seconds than held runs (the hold stays the charge)", async () => {
    serve({ bytes: 400_000 })
    state.measures = [9.5, 9.5]
    expect(await prepare(11)).toMatchObject({ billedSeconds: 10 })
  })

  it("an encode a hair past its source — the measure's own rounding, within the tolerance — runs", async () => {
    serve({ bytes: 400_000 })
    state.measures = [10.9995, 11 + LIP_SYNC_ENCODE_TOLERANCE_SEC]
    expect(await prepare(11)).toMatchObject({ billedSeconds: 11, sentSec: 11 + LIP_SYNC_ENCODE_TOLERANCE_SEC })
  })

  it("through the provider: KIE is sent our stored encode, and the cost is 14 KIE credits × the seconds", async () => {
    serve({ bytes: 400_000 })
    state.measures = [10.04, 10.04]
    const out = await new KieVideoProvider().lipSync("https://cdn.test/face.png", URL_, "hi", "omnihuman-2-0", undefined, 10.04, undefined, { billedSeconds: 11 })
    expect(state.kieInputs).toEqual([{ image_urls: ["https://cdn.test/face.png"], audio_url: "https://cdn.test/scratch/lip-sync-prepared.mp3", prompt: "hi", enable_watermark: false }])
    expect(out.cost).toBe(lipSyncKieCostUsd(14, 11))
  })
})

describe("LongCat prepared audio", () => {
  it.each([["480p", 6], ["720p", 12]] as const)("charges the %s rate on the prepared duration", async (resolution, rate) => {
    serve({ bytes: 400_000 })
    state.measures = [10.031, 10.031]
    const out = await new KieVideoProvider().lipSync(FACE, URL_, undefined, "longcat-avatar-1-6", resolution, 10.031, undefined, { billedSeconds: 10.04 })
    expect(state.kieInputs).toEqual([{ image_url: FACE, audio_url: "https://cdn.test/scratch/lip-sync-prepared.mp3", resolution, nsfw_checker: true }])
    expect(out.cost).toBe(lipSyncKieCostUsd(rate, 10.04))
  })
  it("stops before submission if the recording crosses even one hundredth", async () => {
    serve({ bytes: 400_000 })
    state.measures = [10.041]
    await expect(new KieVideoProvider().lipSync(FACE, URL_, undefined, "longcat-avatar-1-6", "480p", 10.031, undefined, { billedSeconds: 10.04 })).rejects.toThrow(/changed/)
    expect(state.kieInputs).toEqual([])
  })
})

describe("InfiniTalk — sent and costed at the resolution its price row is read by", () => {
  const VOICE = "https://cdn.test/scratch/lip-sync-prepared.mp3"
  const run = (resolution?: string, seconds?: number) =>
    new KieVideoProvider().lipSync(FACE, VOICE, "hi", "infinitalk", resolution, seconds, undefined, { audioPrepared: true })

  it.each([["480p", "480p", 0.225], ["720p", "720p", 0.9], [undefined, "720p", 0.9], ["1080p", "720p", 0.9]] as const)(
    "%s runs at %s, listed at the longest audio it takes when the length is unknown", async (asked, sent, cost) => {
      const out = await run(asked)
      expect(state.kieInputs).toEqual([{ image_url: FACE, audio_url: VOICE, prompt: "hi", resolution: sent }])
      expect(infinitalkCreditId(asked)).toBe(`infinitalk:${sent}`)
      expect(out.cost).toBeCloseTo(cost, 6)
    },
  )

  it("a known length is listed by the second, 15 s at most", async () => {
    expect((await run("720p", 10)).cost).toBeCloseTo(0.6, 6)
    expect((await run("480p", 40)).cost).toBeCloseTo(0.225, 6)
  })

  it("a run held for its audio's seconds is listed at them, whatever the length beside them says", async () => {
    const held = (resolution: string | undefined, billedSeconds: number, seconds?: number) =>
      new KieVideoProvider().lipSync(FACE, VOICE, "hi", "infinitalk", resolution, seconds, undefined, { billedSeconds, audioPrepared: true })
    expect(await held("480p", 3, 2.6)).toMatchObject({ cost: lipSyncKieCostUsd(3, 3), costBasis: "formula" })
    expect(await held("720p", 3, 2.6)).toMatchObject({ cost: lipSyncKieCostUsd(12, 3), costBasis: "formula" })
    expect(await held(undefined, 10, 10.03)).toMatchObject({ cost: lipSyncKieCostUsd(12, 10), costBasis: "formula" })
  })
})

describe("the portrait", () => {
  it("one under 300 px on a side is enlarged to 300, shape kept, and the enlarged copy is sent", async () => {
    state.images.set(FACE, await solidPng(250, 400))
    serve({ bytes: 400_000 })
    state.measures = [10.04, 10.04]
    await new KieVideoProvider().lipSync(FACE, URL_, "hi", "omnihuman-2-0", undefined, 10.04, undefined, { billedSeconds: 11 })
    expect(state.uploadedImages).toHaveLength(1)
    const [{ buffer, name, ext }] = state.uploadedImages
    expect([name, ext]).toEqual(["provider-enlarged", "png"])
    const meta = await sharp(buffer).metadata()
    expect([meta.width, meta.height]).toEqual([300, 480])
    expect(state.kieInputs[0]?.image_urls).toEqual(["https://cdn.test/scratch/provider-enlarged.png"])
  })

  it.each([
    ["a GIF", () => sharp({ create: { width: 400, height: 500, channels: 3, background: "#c8a080" } }).gif().toBuffer(), "https://cdn.test/face.gif"],
    ["a JPEG with EXIF metadata", () => sharp({ create: { width: 400, height: 500, channels: 3, background: "#c8a080" } }).withMetadata({ exif: { IFD0: { Software: "Generator" } } }).jpeg().toBuffer(), "https://cdn.test/face.jpg"],
  ])("%s that already fits is sent exactly as given: never converted, stripped or re-encoded", async (_label, make, url) => {
    state.images.set(url, await make())
    serve({ bytes: 400_000 })
    state.measures = [10.04, 10.04]
    await new KieVideoProvider().lipSync(url, URL_, "hi", "omnihuman-2-0", undefined, 10.04, undefined, { billedSeconds: 11 })
    expect(state.uploadedImages).toEqual([])
    expect(state.kieInputs[0]?.image_urls).toEqual([url])
  })

  it("one that already fits is sent as it is", async () => {
    serve({ bytes: 400_000 })
    state.measures = [10.04, 10.04]
    await new KieVideoProvider().lipSync(FACE, URL_, "hi", "omnihuman-2-0", undefined, 10.04, undefined, { billedSeconds: 11 })
    expect(state.uploadedImages).toEqual([])
    expect(state.kieInputs[0]?.image_urls).toEqual([FACE])
  })
})

describe("a file that is not the one priced is refused — deterministic, nothing sent upstream", () => {
  it("a server that answers the run's fetch with a longer file (priced at 4 s, now 300 s): refused before any encode", async () => {
    serve({ bytes: 5_000_000 })
    state.measures = [300]
    const err = await prepare(4).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/the audio changed between the price check and the run/)
    expect(state.uploaded).toEqual([])
    expect(state.ffmpegArgs).toEqual([])
  })

  it("…and through the provider, KIE is never called", async () => {
    serve({ bytes: 5_000_000 })
    state.measures = [120]
    const err = await new KieVideoProvider().lipSync("https://cdn.test/face.png", URL_, "hi", "omnihuman-2-0", undefined, 3.2, undefined, { billedSeconds: 4 }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(state.kieInputs).toEqual([])
  })

  it("a hair past 300 s (within the 0.05 s its hold forgives): held at 300 s, cut to exactly 300 s, the provider billed 300", async () => {
    serve({ bytes: 5_000_000 })
    state.measures = [300.03, 300]
    expect(await prepare(300)).toMatchObject({ measuredSec: 300.03, billedSeconds: 300, providerBilledSeconds: 300, sentSec: 300, padded: false, trimmed: true })
    expect(state.ffmpegArgs).toHaveLength(1)
    // The cut is the encode's own: exactly the maximum.
    expect(state.ffmpegArgs[0]).toEqual(lipSyncAudioEncodeArgs(state.ffmpegArgs[0]![state.ffmpegArgs[0]!.indexOf("-i") + 1]!, state.ffmpegArgs[0]!.at(-1)!, undefined, 300))
  })

  it("past 300 s, whatever was held — measured, or stopped at the cap", async () => {
    serve({ bytes: 5_000_000 }, { bytes: 5_000_000 })
    state.measures = [300.5, "over"]
    expect(isDeterministicJobError(await prepare(300).catch((e: unknown) => e))).toBe(true)
    const err = await prepare(300).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/over 300 seconds/)
    expect(state.ffmpegArgs).toEqual([])
  })

  it("an encode that plays longer than the hold (past the tolerance) is never sent", async () => {
    serve({ bytes: 400_000 })
    state.measures = [10.9, 11.2]
    const err = await prepare(11).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/longer than the 11 seconds this run was priced for/)
    expect(state.uploaded).toEqual([])
  })

  it("a padded encode past 4 s (and the tolerance) is never sent", async () => {
    serve({ bytes: 100_000 })
    state.measures = [3.2, 4.2]
    expect(isDeterministicJobError(await prepare(4).catch((e: unknown) => e))).toBe(true)
    expect(state.uploaded).toEqual([])
  })

  it("a source over 100 MB that declares a small size: refused on the bytes read", async () => {
    serve({ bytes: 101_000_000, declared: 1_000 })
    const err = await prepare(10).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/under 100 MB/)
    expect(state.uploaded).toEqual([])
  })

  it("a source that encodes to 15 MB or more is refused before the upstream call (deterministic: refunded)", async () => {
    serve({ bytes: 60_000_000 })
    state.measures = [290, 290]
    state.convertedBytes = 15_000_000
    const err = await new KieVideoProvider().lipSync("https://cdn.test/face.png", URL_, "hi", "omnihuman-2-0", undefined, 290, undefined, { billedSeconds: 290 }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/too long or too large to send/)
    expect(state.uploaded).toEqual([])
    expect(state.kieInputs).toEqual([])
  })

  it("a run never priced from its audio (no held seconds) is refused before any download", async () => {
    serve({ bytes: 400_000 })
    expect(isDeterministicJobError(await prepare(undefined).catch((e: unknown) => e))).toBe(true)
    expect(state.served.get(URL_)).toHaveLength(1)
  })

  it("an audio that decodes to nothing, or that ffmpeg refuses, is refused (deterministic)", async () => {
    serve({ bytes: 400_000 }, { bytes: 400_000 })
    state.measures = [undefined, new Error("ffmpeg failed: Invalid data found when processing input")]
    expect(isDeterministicJobError(await prepare(10).catch((e: unknown) => e))).toBe(true)
    expect(isDeterministicJobError(await prepare(10).catch((e: unknown) => e))).toBe(true)
  })

  it("an audio the decoder stopped reading part-way is refused with the price check's sentence (deterministic: refunded, not retried), nothing encoded or sent", async () => {
    serve({ bytes: 400_000 })
    state.measures = [new AudioReadStoppedError("[in#0/ogg] Error during demuxing: Not yet implemented in FFmpeg, patches welcome")]
    const err = await new KieVideoProvider().lipSync("https://cdn.test/face.png", URL_, "hi", "omnihuman-2-0", undefined, 10, undefined, { billedSeconds: 10 }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toContain(`${audioReadStoppedMessage("OmniHuman 2.0")} Nothing is charged.`)
    expect(String(err)).toMatch(/Re-export the audio as one complete, continuous file/)
    expect(state.ffmpegArgs).toEqual([])
    expect(state.uploaded).toEqual([])
    expect(state.kieInputs).toEqual([])
  })

  it("a measure that was STOPPED (its time limit) is not the file's fault: thrown as it is, not deterministic", async () => {
    serve({ bytes: 400_000 })
    const stopped = Object.assign(new Error("ffmpeg failed: killed"), { killed: true, timedOut: true })
    state.measures = [stopped]
    const err = await prepare(10).catch((e: unknown) => e)
    expect(err).toBe(stopped)
    expect(isDeterministicJobError(err)).toBe(false)
  })

  // The server short of processes or threads (the runner's shortage mark): not
  // the file's fault. Thrown as it is, as the runners' own shortage failures
  // are, so the queue tries the job again and its last failure reads as the
  // server being busy — never "could not decode the audio", never final now.
  it("a decode the server was too busy to run is thrown as it is (retried; the busy sentence when it fails), never deterministic, nothing sent", async () => {
    serve({ bytes: 400_000 })
    const busy = Object.assign(new Error("ffmpeg failed: spawn ffmpeg EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true })
    state.measures = [busy]
    const err = await new KieVideoProvider().lipSync("https://cdn.test/face.png", URL_, "hi", "omnihuman-2-0", undefined, 10, undefined, { billedSeconds: 10 }).catch((e: unknown) => e)
    expect(err).toBe(busy)
    expect(isDeterministicJobError(err)).toBe(false)
    expect(userFacingMessage(err, "fallback")).toBe(BOX_SHORTAGE_MESSAGE)
    expect(state.ffmpegArgs).toEqual([])
    expect(state.uploaded).toEqual([])
    expect(state.kieInputs).toEqual([])
  })

  it("a busy decode that ran out of time is a stopped launch, as before: thrown as it is", async () => {
    serve({ bytes: 400_000 })
    const stopped = Object.assign(new Error("ffmpeg failed: killed"), { killed: true, timedOut: true, resourceShortage: true })
    state.measures = [stopped]
    expect(await prepare(10).catch((e: unknown) => e)).toBe(stopped)
  })

  it("a padded encode that still measures under 4 s is never sent (a retryable failure, not deterministic)", async () => {
    serve({ bytes: 100_000 })
    state.measures = [2, 3.99]
    const err = await prepare(4).catch((e: unknown) => e)
    expect(String(err)).toMatch(/padding the audio to 4 seconds failed/)
    expect(isDeterministicJobError(err)).toBe(false)
    expect(state.uploaded).toEqual([])
  })
})

describe("the pieces", () => {
  it("the encode command: MP3 of the decoded PCM (read as that PCM, a local file only), the padding or the cut only when asked", () => {
    const pcmIn = ["-protocol_whitelist", "file", "-format_whitelist", "s16le", "-f", "s16le", "-ar", "44100", "-ac", "2", "-i", "in.pcm"]
    // The pad and the cut are inside the MP3 chain, ahead of the encoder's frame size (mp3-encode.ts).
    expect(lipSyncAudioEncodeArgs("in.pcm", "out.mp3", undefined)).toEqual([
      "-nostdin", "-v", "error", ...pcmIn, ...mp3EncodeArgs({ bitrate: "192k" }), "-y", "out.mp3",
    ])
    expect(lipSyncAudioEncodeArgs("in.pcm", "out.mp3", 4.1)).toEqual([
      "-nostdin", "-v", "error", ...pcmIn, ...mp3EncodeArgs({ filters: ["apad=whole_dur=4.1"], bitrate: "192k" }), "-y", "out.mp3",
    ])
    expect(lipSyncAudioEncodeArgs("in.pcm", "out.mp3", undefined, 299.5)).toEqual([
      "-nostdin", "-v", "error", ...pcmIn, ...mp3EncodeArgs({ cut: { duration: 299.5 }, bitrate: "192k" }), "-y", "out.mp3",
    ])
    expect(audioChain(lipSyncAudioEncodeArgs("in.pcm", "out.mp3", undefined, 299.5))).toMatch(/,atrim=duration=299\.500000,asetnsamples=n=1152:p=0$/)
  })

  it("provider cost is KIE's 14 per second × the billed seconds, not 1.5's rate or the flat anchor", () => {
    expect(KIE_LIP_SYNC_MODELS["omnihuman-2-0"]!.kieCreditsPerAudioSecond).toBe(14)
    expect(lipSyncKieCostUsd(14, 4)).toBe(0.28)
    expect(lipSyncKieCostUsd(14, 11)).toBe(0.77)
    expect(lipSyncKieCostUsd(14, 300)).toBe(21)
  })
})

/**
 * A model priced by a length BUCKET (decided 2026-11-13: Kling AI Avatar,
 * OmniHuman 1.5, the dubbing models) takes the same path: its held seconds are
 * its bucket, a file that now falls in a bigger bucket is refused, audio past
 * its maximum is cut under it (the trim the KIE lane always made) and priced at
 * it — never padded, never refused for its length — and every lane is sent OUR
 * MP3 of exactly the samples counted.
 */
describe("a bucketed model's audio — the same path", () => {
  const bucket = (provider: string, held: number | undefined) =>
    prepareLipSyncAudio(URL_, lipSyncAudioPricingOf(provider)!, provider, held)

  it.each([
    ["kling-avatar", 42, 42],
    ["kling-avatar-pro", 41.2, 42],
    ["omnihuman-1-5", 15, 15],
    ["heygen-lipsync-precision", 3.2, 15],
    ["sync-lipsync-v3", 119.9, 120],
    ["volcengine-lipsync", 200, 200],
    ["volcengine-lipsync", 2.2, 3],
    ["infinitalk", 8.6, 9],
  ] as const)("%s: %s s held at %s s is sent as OUR MP3 of exactly the samples counted — never padded, never cut", async (provider, sec, held) => {
    serve({ bytes: 400_000 })
    state.measures = [sec, sec]
    const prepared = await bucket(provider, held)
    expect(prepared).toMatchObject({ url: "https://cdn.test/scratch/lip-sync-prepared.mp3", measuredSec: sec, billedSeconds: held, sentSec: sec, padded: false, trimmed: false })
    const encode = state.ffmpegArgs[0]!
    expect(audioChain(encode)).toBe(mp3ChainTail())
    expect(encode).not.toContain("-t")
    expect(state.measureFormats).toEqual([undefined, ["mp3"]])
  })

  it.each([
    ["kling-avatar", 300],
    ["kling-avatar-pro", 300],
    ["omnihuman-1-5", 60],
    ["lipsync-2-pro", 300],
  ] as const)("%s: audio past its %s s maximum is cut under it and held at its top bucket — not refused", async (provider, max) => {
    serve({ bytes: 9_000_000 }, { bytes: 9_000_000 })
    // Stopped at the cap, and a length just past the trim (between it and the maximum).
    for (const source of ["over", max - 0.2] as const) {
      state.ffmpegArgs = []
      state.measures = [source, max - LIP_SYNC_TRIM_MARGIN_SEC]
      const prepared = await bucket(provider, max)
      expect(prepared).toMatchObject({ billedSeconds: max, trimmed: true, padded: false, sentSec: max - LIP_SYNC_TRIM_MARGIN_SEC })
      const encode = state.ffmpegArgs[0]!
      expect(audioChain(encode)).toBe(mp3ChainTail({ cut: { duration: max - LIP_SYNC_TRIM_MARGIN_SEC } }))
    }
    expect(state.measureCaps).toEqual([max, max + 1, max, max + 1])
  })

  it("audio 18.7 ms past the 15 s bucket (an exact 15 s AAC file on the pinned ffmpeg) is held at 15 s and sent cut to exactly 15 s", async () => {
    serve({ bytes: 400_000 })
    state.measures = [15.0187, 15]
    expect(await bucket("kling-avatar", 15)).toMatchObject({ measuredSec: 15.0187, billedSeconds: 15, trimmed: true, sentSec: 15 })
    const encode = state.ffmpegArgs[0]!
    expect(audioChain(encode)).toBe(mp3ChainTail({ cut: { duration: 15 } }))
    // Past the 50 ms edge it is the next bucket (Kling AI Avatar's next second), sent whole.
    for (const [provider, next] of [["lipsync-2-pro", 30], ["kling-avatar", 16]] as const) {
      serve({ bytes: 400_000 })
      state.ffmpegArgs = []
      state.measures = [15.06, 15.06]
      expect(await bucket(provider, next)).toMatchObject({ billedSeconds: next, trimmed: false, sentSec: 15.06 })
      expect(audioChain(state.ffmpegArgs[0]!)).toBe(mp3ChainTail())
    }
  })

  it("a server that answers the run's fetch with a longer file (held at the 15 s bucket, now 42 s) is refused before any encode — nothing sent, refunded", async () => {
    serve({ bytes: 400_000 })
    state.measures = [42]
    const err = await bucket("kling-avatar", 15).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/the audio changed between the price check and the run — it is now 42 seconds, and the run was priced for 15 seconds/)
    expect(state.ffmpegArgs).toEqual([])
    expect(state.uploaded).toEqual([])
  })

  it("…and past the maximum when the run was held for less: refused", async () => {
    serve({ bytes: 9_000_000 })
    state.measures = ["over"]
    const err = await bucket("kling-avatar", 60).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/it is now over 300 seconds/)
  })

  describe("a voice that must last as long as the clip it is laid on (a film shot's line)", () => {
    /** By default on a model with a price row for 15 s and none below: every length here is held at it. */
    const bucketFor = (padAudioToSec: number, held: number, provider = "lipsync-2-pro") =>
      prepareLipSyncAudio(URL_, lipSyncAudioPricingOf(provider)!, provider, held, padAudioToSec)
    /** The clip's length in the audio's own samples, as our MP3 plays it. */
    const samples = (sec: number) => wholeMp3Samples(Math.floor(sec * 44_100))

    it("a line shorter than its clip is followed by silence up to the clip's length, and billed for what is sent", async () => {
      const target = samples(5.041667) / 44_100
      serve({ bytes: 100_000 })
      state.measures = [2.3, target]
      const prepared = await bucketFor(5.041667, 15)
      expect(prepared).toMatchObject({ measuredSec: 2.3, padded: true, trimmed: false, billedSeconds: 15, sentSamples: samples(5.041667) })
      expect(audioChain(state.ffmpegArgs[0]!)).toBe(`apad=whole_dur=${target},${mp3ChainTail()}`)
    })

    it("a line one sample short of such a clip is cut to the length our MP3 plays exactly, not padded past it", async () => {
      const clip = Math.floor(5.041667 * 44_100)
      const target = samples(5.041667)
      expect(target).toBe(clip - 1)
      serve({ bytes: 100_000 })
      state.measures = [target / 44_100, target / 44_100]
      expect(await bucketFor(5.041667, 15)).toMatchObject({ padded: true, sentSamples: target })
      expect(audioChain(state.ffmpegArgs[0]!)).toMatch(/atrim=duration=/)
      expect(audioChain(state.ffmpegArgs[0]!)).not.toContain("apad")
    })

    it("never past what the run was held for: a clip a hair past a held second is heard out to that second", async () => {
      serve({ bytes: 100_000 })
      state.measures = [2.3, 5]
      // Kling AI Avatar is priced by the whole second: 5.04 s is held as 5.
      expect(await bucketFor(5.04, 5, "kling-avatar")).toMatchObject({ padded: true, billedSeconds: 5, sentSec: 5 })
      expect(audioChain(state.ffmpegArgs[0]!)).toBe(`apad=whole_dur=5,${mp3ChainTail()}`)
    })

    it("a line as long as its clip, or longer, is sent as it plays", async () => {
      for (const sec of [5.04, 7.2]) {
        serve({ bytes: 100_000 })
        state.ffmpegArgs = []
        state.measures = [sec, sec]
        expect(await bucketFor(5.04, 15)).toMatchObject({ padded: false, trimmed: false, sentSec: sec })
        expect(audioChain(state.ffmpegArgs[0]!)).toBe(mp3ChainTail())
      }
    })

    it("a line past the model's maximum is cut under it, as any other", async () => {
      serve({ bytes: 9_000_000 })
      state.measures = ["over", 300 - LIP_SYNC_TRIM_MARGIN_SEC]
      expect(await bucketFor(5.04, 300)).toMatchObject({ padded: false, trimmed: true })
    })

    // The film's own model: each run is held at the tier its longer length, line or clip, falls in.
    it.each([
      ["a clip inside a tier", 5.04, 15, 5.04],
      ["a clip a hair past a tier's edge, held at it", 15.04, 15, 15],
      ["a clip in the next tier", 16, 30, 16],
      ["a clip at the model's maximum, under which every audio is sent", 300, 300, 300 - LIP_SYNC_TRIM_MARGIN_SEC],
    ] as const)("LatentSync, %s: a 2.3 s line is sent with silence after it, within the hold", async (_what, clipSec, held, sentSec) => {
      const target = samples(sentSec) / 44_100
      serve({ bytes: 100_000 })
      state.measures = [2.3, target]
      expect(await bucketFor(clipSec, held, "latentsync")).toMatchObject({ measuredSec: 2.3, padded: true, billedSeconds: held, sentSamples: samples(sentSec) })
      expect(audioChain(state.ffmpegArgs[0]!)).toBe(`apad=whole_dur=${target},${mp3ChainTail()}`)
    })

    it("LatentSync, a line longer than its clip: sent whole, at the hold of its own length", async () => {
      serve({ bytes: 100_000 })
      state.measures = [16.4, 16.4]
      expect(await bucketFor(5.04, 30, "latentsync")).toMatchObject({ padded: false, trimmed: false, billedSeconds: 30, sentSec: 16.4 })
    })

    it("a line whose padding came out short is not sent (a retryable failure)", async () => {
      serve({ bytes: 100_000 })
      state.measures = [2.3, 4.9]
      const err = await bucketFor(5.04, 15).catch((e: unknown) => e)
      expect(String(err)).toMatch(/padding the audio to 5\.04\d* seconds failed/)
      expect(isDeterministicJobError(err)).toBe(false)
      expect(state.uploaded).toEqual([])
    })
  })

  it("a shorter file than was held runs, at no more than was held", async () => {
    serve({ bytes: 400_000 })
    state.measures = [9, 9]
    expect(await bucket("lipsync-2-pro", 60)).toMatchObject({ billedSeconds: 15, sentSec: 9 })
    serve({ bytes: 400_000 })
    state.measures = [9, 9]
    expect(await bucket("kling-avatar", 60)).toMatchObject({ billedSeconds: 9, sentSec: 9 })
  })

  it("damaged or cut-short audio is refused with the price check's sentence, deterministic, nothing sent", async () => {
    serve({ bytes: 400_000 })
    state.measures = [new AudioReadStoppedError("the file reports damage: [in#0/ogg @ 0x1] CRC mismatch!")]
    const err = await bucket("kling-avatar", 15).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toContain(`${audioReadStoppedMessage("kling-avatar")} Nothing is charged.`)
    expect(state.uploaded).toEqual([])
  })

  it("a source of 100 MB or more is refused on the bytes read", async () => {
    serve({ bytes: 101_000_000, declared: 1_000 })
    const err = await bucket("sync-lipsync-v3", 300).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(String(err)).toMatch(/under 100 MB/)
  })

  it("has no cap on the MP3's size beyond its length (a rate model's 15 MB is its own)", async () => {
    serve({ bytes: 60_000_000 })
    state.measures = [290, 290]
    state.convertedBytes = 15_000_000
    expect(await bucket("kling-avatar", 300)).toMatchObject({ billedSeconds: 290 })
  })

  it.each([["kling-avatar", 10.1], ["kling-avatar-pro", 20.2]] as const)("%s records KIE's rate for the seconds its run is held for when its task states no bill", async (provider, rate) => {
    const run = (billedSeconds: number) =>
      new KieVideoProvider().lipSync(FACE, "https://cdn.test/scratch/lip-sync-prepared.mp3", "hi", provider, undefined, billedSeconds - 0.4, undefined, { billedSeconds, audioPrepared: true })
    for (const seconds of [1, 15, 42, 300]) {
      expect(await run(seconds)).toMatchObject({ cost: lipSyncKieCostUsd(rate, seconds), costBasis: "formula" })
    }
    // A job queued before the held seconds were carried names none: the length it states, up to the model's cap
    // (`audioPrepared` here only skips the download the trim starts with).
    const unheld = (audioSec: number) => new KieVideoProvider().lipSync(FACE, "https://cdn.test/speech.mp3", "hi", provider, undefined, audioSec, undefined, { audioPrepared: true })
    expect(await unheld(7.2)).toMatchObject({ cost: lipSyncKieCostUsd(rate, 8), costBasis: "formula" })
    expect(await unheld(400)).toMatchObject({ cost: lipSyncKieCostUsd(rate, 300), costBasis: "formula" })
  })

  it("Volcengine records KIE's rate for the seconds its run is held for, else for its audio's, when its task states no bill", async () => {
    const run = (audioSec: number | undefined, billedSeconds?: number) =>
      new KieVideoProvider().lipSyncVideo("https://cdn.test/face.mp4", "https://cdn.test/scratch/lip-sync-prepared.mp3", { audioPrepared: true, ...(billedSeconds !== undefined ? { billedSeconds } : {}) }, "volcengine-lipsync", audioSec)
    for (const seconds of [1, 3, 42, 300]) {
      expect(await run(seconds - 0.4, seconds)).toMatchObject({ cost: lipSyncKieCostUsd(8, seconds), costBasis: "formula" })
    }
    // A job queued before its run was priced from the audio names no held seconds.
    expect(await run(7.2)).toMatchObject({ cost: lipSyncKieCostUsd(8, 8), costBasis: "formula" })
    expect(await run(400)).toMatchObject({ cost: lipSyncKieCostUsd(8, 300), costBasis: "formula" })
    expect(await run(undefined)).toMatchObject({ cost: KIE_LIP_SYNC_MODELS["volcengine-lipsync"]!.cost, costBasis: "list_price" })
    // The held seconds are ours: never a field of the request.
    for (const input of state.kieInputs) expect(input).not.toHaveProperty("billedSeconds")
  })

  it("the KIE lanes send a prepared copy as it is: no second download, no trim", async () => {
    await new KieVideoProvider().lipSync("https://cdn.test/face.png", "https://cdn.test/scratch/lip-sync-prepared.mp3", "hi", "kling-avatar", undefined, 42, undefined, { billedSeconds: 60, audioPrepared: true })
    expect(state.kieInputs).toHaveLength(1)
    expect(state.kieInputs[0]!.audio_url).toBe("https://cdn.test/scratch/lip-sync-prepared.mp3")
    await new KieVideoProvider().lipSyncVideo("https://cdn.test/face.mp4", "https://cdn.test/scratch/lip-sync-prepared.mp3", { mode: "lite", audioPrepared: true }, "volcengine-lipsync", 42)
    expect(state.kieInputs[1]).toMatchObject({ audio_url: "https://cdn.test/scratch/lip-sync-prepared.mp3", mode: "lite" })
    expect(state.kieInputs[1]).not.toHaveProperty("audioPrepared")
    expect(state.ffmpegArgs).toEqual([])
  })
})

