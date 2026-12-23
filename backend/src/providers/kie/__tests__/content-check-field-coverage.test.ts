/**
 * What the default provider's sends declare to the content check covers what
 * they really send (decided 2026-12-10): every lane's REAL request body, built
 * by its own builder for every model it offers, with an address in every
 * input it takes, is caught at the check (`checkKieSend`) with the declaration
 * its send passed. Every address in the body must be read by that declaration
 * under its kind (a picture as an image, a video as a video), or be a field
 * listed below with why the check does not read it (a sound, a mask). A new
 * lane, model or field whose address is not declared fails here.
 *
 * Nothing reaches the network: the check throws once it has the request, and
 * the media preparation is stubbed (every file comes back as it went, or as a
 * copy of the same kind). Every fixture is invented.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const cap = vi.hoisted(() => ({
  label: "",
  /** The check answers each send with a block (the second drive), else it is only caught. */
  block: false,
  /** What each drive ended with, by label. */
  ended: {} as Record<string, unknown>,
  /** Why a drive stopped before its send (a refusal of the rig's inputs), by label: named when a model is never reached. */
  stopped: {} as Record<string, string>,
  sends: [] as Array<{ label: string; input: Record<string, unknown>; declared: { check?: { texts?: string[]; images?: string[]; videos?: string[]; fixedTexts?: string[] }; exempt?: string } }>,
}))

class Caught extends Error {}

vi.mock("@/lib/content-check-send.js", async (orig) => {
  const actual = await orig<typeof import("../../../lib/content-check-send.js")>()
  return {
    ...actual,
    // Every declared send reaches the check here; an exempt one goes on, to the stubbed network.
    kieSendInert: (declared: { exempt?: string }) => "exempt" in declared,
    checkKieSend: async (input: Record<string, unknown>, declared: never) => {
      cap.sends.push({ label: cap.label, input, declared })
      if (cap.block) throw new actual.ContentCheckBlockedError("This request isn't allowed under our content rules.")
      throw new Caught("caught at the check")
    },
  }
})
vi.mock("@/providers/egress.js", async (orig) => ({
  ...(await orig<typeof import("../../egress.js")>()),
  providerFetch: async () => {
    throw new Caught("the network is never reached here")
  },
}))
vi.mock("@/lib/alternate-route.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/alternate-route.js")>()),
  takeAlternateRoute: vi.fn(async () => null),
}))
vi.mock("@/lib/image-route.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-route.js")>()),
  takeImageRoute: vi.fn(async () => null),
}))
vi.mock("@/lib/default-run-gate.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/default-run-gate.js")>()),
  assertDefaultRunAllowed: vi.fn(async () => {}),
}))
// The key the clients ask for before they send (the network itself is never reached).
vi.mock("@/lib/config.js", async (orig) => {
  const actual = await orig<typeof import("../../../lib/config.js")>()
  return { ...actual, config: { ...actual.config, KIE_API_KEY: "test-key", KIE_API_BASE_URL: "https://kie.example" } }
})
// A model priced by its audio's length measures and re-encodes it first (ffmpeg): here, a copy of the same kind.
vi.mock("@/providers/kie/lip-sync-audio.js", async (orig) => ({
  ...(await orig<typeof import("../lip-sync-audio.js")>()),
  prepareRateLipSyncAudio: vi.fn(async () => ({ url: "https://cdn.example/prepared-speech.mp3", measuredSec: 4, measuredSamples: 96_000, billedSeconds: 4, providerBilledSeconds: 4, sentSec: 4, sentSamples: 96_000, padded: false, trimmed: false })),
}))
// No queue or Redis here: a store read (the Omni characters' cache) answers at once, never waits for a connection.
vi.mock("@/lib/queue.js", () => ({
  redis: { get: async () => null, set: async () => "OK", del: async () => 0 },
  videoQueue: {},
  tryRemoveFromQueue: vi.fn(),
}))
vi.mock("@/lib/video-send-start.js", () => ({ markVideoSendStarted: vi.fn(async () => {}), beginPlannedVideoSegment: vi.fn(async () => {}) }))
// A converted copy keeps its kind: its key names it.
vi.mock("@/lib/storage.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async (_buf: Buffer, key: string) => `https://cdn.example/${key}`),
}))
vi.mock("@/lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("@/lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("@/providers/kie/reference-audio-convert.js", async (orig) => ({
  ...(await orig<typeof import("../reference-audio-convert.js")>()),
  prepareReferenceAudioUrls: vi.fn(async (_provider: string, urls: readonly string[]) => [...urls]),
}))
vi.mock("@/providers/kie/reference-video-reencode.js", async (orig) => ({
  ...(await orig<typeof import("../reference-video-reencode.js")>()),
  reencodeReferenceVideos: vi.fn(async (urls: readonly string[]) => [...urls]),
  reencodeReferenceVideo: vi.fn(async (url: string) => url),
}))
vi.mock("@/lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: vi.fn(async () => ({ size: { width: 1280, height: 720 } })),
}))
vi.mock("@/providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<typeof import("../../video/ffmpeg-utils.js")>()),
  getVideoDuration: vi.fn(async () => 5),
  downloadFile: vi.fn(async () => undefined),
  createWorkDir: vi.fn(async () => "/work"),
  cleanupWorkDir: vi.fn(async () => undefined),
  runFfmpeg: vi.fn(async () => undefined),
  // Muse Video 2.0 Extend measures its previous video's shape (never read here).
  probeVideoOverlayBaseSource: vi.fn(async () => { throw new Error("not probed in this test") }),
}))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1280, height: 720 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten", "extend", "composite", "removeAlpha", "greyscale", "raw"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

import { isContentCheckBlocked } from "../../../lib/content-check-send.js"
import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { KieImageProvider } from "../image.js"
import { KieVideoProvider } from "../video.js"
import { KIE_IMAGE_MODELS, KIE_LIP_SYNC_MODELS, KIE_MOTION_TRANSFER_MODELS, KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, KIE_VIDEO_TO_VIDEO_MODELS } from "../models.js"
import { runSeedAudio } from "../seed-audio.js"
import { runLongImage } from "../long-image.js"
import { runLayerDecomposition } from "../layer-decomposition.js"
import { runPixverseExtend } from "../pixverse-extend.js"
import { imageVideoReferenceOf } from "@nodaro/shared/model-catalog"

/** The addresses every lane is given: a picture, a video and a sound, each a kind by its extension. */
const PIC = (n: string) => `https://media.example/${n}.png`
const VID = (n: string) => `https://media.example/${n}.mp4`
const SND = (n: string) => `https://media.example/${n}.mp3`

const kindOf = (url: string): "image" | "video" | "sound" | "other" =>
  /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url) ? "image" : /\.(mp4|mov|webm)(\?|$)/i.test(url) ? "video" : /\.(mp3|wav|m4a|aac|ogg|flac)(\?|$)/i.test(url) ? "sound" : "other"

/**
 * Fields of a body the check never reads, and why. A sound is never sent to
 * the check, nor a mask; every other address must be declared.
 */
const NOT_READ: Readonly<Record<string, string>> = {
  audio_url: "a sound",
  "audio_references[].audio_url": "a Fusion sound reference",
  reference_audio_urls: "sounds",
  reference_audio_url: "a sound",
  reference_audios: "sounds (Muse Video 2.0's reference audio)",
  voice_url: "a voice recording",
  "elements[].voice_url": "a subject's voice recording",
  voices: "voice recordings",
  "voices[].url": "a voice recording",
  "voices[].audio_url": "a voice recording",
  mask_url: "a mask: never sent to the check",
}

/**
 * Strings of a body that are not addresses and that the check never reads,
 * and why: settings the platform picks from a fixed list, or ids. Every other
 * string must be a declared text (fail closed, decided 2026-12-10).
 */
const SETTING = "a setting the platform picks from a fixed list"
const NEVER_READ_STRINGS: Readonly<Record<string, string>> = {
  aspectRatio: SETTING,
  aspect_ratio: SETTING,
  background: SETTING,
  background_source: SETTING,
  character_orientation: SETTING,
  duration: SETTING,
  image_size: SETTING,
  mode: SETTING,
  outputFormat: SETTING,
  output_format: SETTING,
  output_resolution: SETTING,
  quality: SETTING,
  ratio: SETTING,
  reference_task_type: SETTING,
  rendering_speed: SETTING,
  resolution: SETTING,
  size: SETTING,
  skill: SETTING,
  style: SETTING,
  style_type: SETTING,
  upscale_factor: SETTING,
  "elements[].tag": "the kind of a subject, a word the platform sets (character)",
  "voices[].name": "a voice's handle the platform numbers (Voice1, Voice2): never the owner's words",
}

/** The pattern of each string in a body: its field, `list[].field` inside a list of objects. */
function stringsOf(value: unknown, path: string[] = []): Array<{ field: string; value: string }> {
  if (typeof value === "string") return [{ field: path.join("."), value }]
  if (Array.isArray(value)) {
    return value.flatMap((v) => stringsOf(v, typeof v === "object" && v !== null && !Array.isArray(v) ? [...path.slice(0, -1), `${path.at(-1)}[]`] : path))
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => stringsOf(v, [...path, k]))
  }
  return []
}

const isAddress = (value: string): boolean => /^https?:\/\//i.test(value)

/** The pattern of each address in a body: its field, `list[].field` inside a list of objects. */
function addressesOf(value: unknown): Array<{ field: string; url: string }> {
  return stringsOf(value).filter((s) => isAddress(s.value)).map(({ field, value: url }) => ({ field, url }))
}

const job = { routeJob: { jobId: "00000000-0000-4000-8000-0000000000a7", jobType: "image-to-video" as const } }

/** Runs one call of a lane under a label, catching what it throws (the check's catch, or a refusal before it). */
async function drive(label: string, run: () => Promise<unknown>): Promise<void> {
  cap.label = label
  await run().catch((err: unknown) => {
    cap.ended[label] = err
    if (!(err instanceof Caught)) cap.stopped[label] = err instanceof Error ? err.message.slice(0, 160) : String(err)
  })
}

beforeEach(() => {
  cap.sends = []
  cap.stopped = {}
  cap.ended = {}
  cap.block = false
})

describe("every address a KIE lane sends is read by its send's declaration", () => {
  const image = new KieImageProvider()
  const video = new KieVideoProvider()

  it("drives every lane and model, and every address it sends is declared under its kind", async () => {
    await driveEveryLane(image, video)

    // Every caught send: each address it carries is read as its kind, or is a field the check never reads.
    const missing: string[] = []
    for (const { label, input, declared } of cap.sends) {
      const images = new Set(declared.check?.images ?? [])
      const videos = new Set(declared.check?.videos ?? [])
      for (const { field, url } of addressesOf(input)) {
        if (field in NOT_READ) continue
        const kind = kindOf(url)
        const ok = kind === "image" ? images.has(field) : kind === "video" ? videos.has(field) : false
        if (!ok) missing.push(`${label}: ${field} (${kind})`)
      }
    }
    expect([...new Set(missing)].sort()).toEqual([])

    // Every other string in a body (fail closed, decided 2026-12-10): a text the declaration reads, or a
    // field listed with why the check never reads it. A new field of words that reaches the provider fails here.
    const unread: string[] = []
    for (const { label, input, declared } of cap.sends) {
      const texts = new Set(declared.check?.texts ?? [])
      for (const { field, value } of stringsOf(input)) {
        if (isAddress(value) || texts.has(field) || field in NEVER_READ_STRINGS) continue
        unread.push(`${field} = ${JSON.stringify(value.slice(0, 40))} (${label})`)
      }
    }
    const byField = new Map<string, string>()
    for (const u of unread) if (!byField.has(u.slice(0, u.indexOf(" = ")))) byField.set(u.slice(0, u.indexOf(" = ")), u)
    expect([...byField.values()].sort()).toEqual([])

    // A name is read and never replaced (decided 2026-12-10): every name a body carries is declared so,
    // and a never-replaced text is always one the declaration reads.
    const names: string[] = []
    for (const { label, input, declared } of cap.sends) {
      const texts = new Set(declared.check?.texts ?? [])
      const fixed = new Set(declared.check?.fixedTexts ?? [])
      for (const key of fixed) if (!texts.has(key)) names.push(`${label}: ${key} is never replaced but not read`)
      for (const { field } of stringsOf(input)) {
        if (/(^|\.)(name|character_name)$/.test(field) && texts.has(field) && !fixed.has(field)) names.push(`${label}: ${field} may be replaced`)
      }
    }
    expect([...new Set(names)].sort()).toEqual([])

    // A sound is never declared as a picture or a video.
    const soundsDeclared = cap.sends.flatMap(({ label, input, declared }) =>
      addressesOf(input).filter(({ field, url }) => kindOf(url) === "sound" && [...(declared.check?.images ?? []), ...(declared.check?.videos ?? [])].includes(field)).map(({ field }) => `${label}: ${field}`))
    expect(soundsDeclared).toEqual([])

    // The drive reached the sends (a rig that reached none would prove nothing): every model of every lane reached one.
    const reached = new Set(cap.sends.map((s) => s.label.replace(/^[^:]*:/, "")))
    const lanes: Array<[string, readonly string[]]> = [
      ["image", Object.keys(KIE_IMAGE_MODELS)],
      ["i2v", Object.keys(KIE_VIDEO_MODELS)],
      ["t2v", Object.keys(KIE_TEXT_TO_VIDEO_MODELS)],
      ["v2v", Object.keys(KIE_VIDEO_TO_VIDEO_MODELS)],
      ["motion", Object.keys(KIE_MOTION_TRANSFER_MODELS)],
      ["lip-sync", Object.keys(KIE_LIP_SYNC_MODELS)],
    ]
    const unreached = lanes.flatMap(([lane, ids]) => ids.filter((id) => !reached.has(id) && !(id in UNREACHED)).map((id) => `${lane}:${id}`))
    expect(unreached, JSON.stringify(Object.fromEntries(Object.entries(cap.stopped).filter(([l]) => unreached.some((u) => l.endsWith(u.slice(u.indexOf(":") + 1))))))).toEqual([])
    expect(cap.sends.length).toBeGreaterThan(100)
  }, scaledTimeout(120_000))

  // A request the check refuses (decided 2026-12-10): final at every lane, never sent again or elsewhere.
  it("a refused request ends every lane as the check's own final block: asked once, never sent again or to another model", async () => {
    cap.block = true
    await driveEveryLane(image, video)
    const asked = new Map<string, number>()
    for (const { label } of cap.sends) asked.set(label, (asked.get(label) ?? 0) + 1)
    const wrong: string[] = []
    for (const [label, times] of asked) {
      const err = cap.ended[label]
      if (times !== 1) wrong.push(`${label}: asked ${times} times`)
      if (!isContentCheckBlocked(err)) wrong.push(`${label}: ended with ${err instanceof Error ? `${err.name}: ${err.message.slice(0, 80)}` : String(err)}`)
      else if (!isDeterministicJobError(err)) wrong.push(`${label}: the block is not final`)
    }
    expect(wrong).toEqual([])
    expect(asked.size).toBeGreaterThan(100)
  }, scaledTimeout(120_000))
})

/** Drives every lane and model with an address in every input it takes (each call under its own label). */
async function driveEveryLane(image: KieImageProvider, video: KieVideoProvider): Promise<void> {
  const references = [PIC("ref-1"), PIC("ref-2")]
  // Pictures, generated and edited.
  for (const id of Object.keys(KIE_IMAGE_MODELS)) {
    await drive(`image:${id}`, () => image.generateImage("a quiet harbor", references, id, { negative_prompt: "no text", mask_url: PIC("mask") }, {}))
    await drive(`image-t2i:${id}`, () => image.generateImage("a quiet harbor", undefined, id, {}, {}))
    await drive(`image-edit:${id}`, () => image.editImage(PIC("source"), "make it blue", id, { mask_url: PIC("mask") }, {}))
    // A video reference, on every model that takes one (no other is ever sent one: the
    // worker refuses it), without a mask (a model that takes one refuses both).
    if (imageVideoReferenceOf(id)) await drive(`image-video:${id}`, () => image.generateImage("a quiet harbor", references, id, { video_url: VID("image-video") }, {}))
  }
  // Videos from a frame (and its end frame, references of every kind), and from text.
  const refs = { referenceImageUrls: [PIC("v-ref-1"), PIC("v-ref-2")], referenceVideoUrls: [VID("v-ref")], referenceAudioUrls: [SND("v-voice")], negativePrompt: "no blur" }
  for (const id of Object.keys(KIE_VIDEO_MODELS)) {
    await drive(`i2v:${id}`, () => video.imageToVideo(PIC("start"), "the tide comes in", id, 5, PIC("end"), refs, job))
    await drive(`i2v-frames:${id}`, () => video.imageToVideo(PIC("start"), "the tide comes in", id, 5, PIC("end"), {}, job))
    await drive(`i2v-start:${id}`, () => video.imageToVideo(PIC("start"), "the tide comes in", id, 5, undefined, {}, job))
    await drive(`i2v-refs:${id}`, () => video.imageToVideo(undefined, "the tide comes in", id, 5, undefined, { referenceImageUrls: [PIC("v-ref-1")] }, job))
  }
  // A model's subjects and elements: their pictures and clips, under every model that takes them.
  const subjects = {
    characterReferences: [{ name: "Ada", description: "a sailor in a blue coat", imageUrl: PIC("ada"), bodyImageUrl: PIC("ada-body"), extraImageUrls: [PIC("ada-side")] }],
    klingElements: [{ name: "boat", description: "a small red boat", element_input_urls: [PIC("boat")], element_input_video_urls: [VID("boat")] }],
  }
  for (const id of Object.keys(KIE_VIDEO_MODELS)) {
    await drive(`i2v-subjects:${id}`, () => video.imageToVideo(PIC("start"), "the tide comes in", id, 5, undefined, subjects as never, job))
  }
  for (const id of Object.keys(KIE_TEXT_TO_VIDEO_MODELS)) {
    await drive(`t2v-subjects:${id}`, () => video.textToVideo("the tide comes in", id, 5, "16:9", subjects as never, job))
  }
  for (const id of Object.keys(KIE_TEXT_TO_VIDEO_MODELS)) {
    await drive(`t2v:${id}`, () => video.textToVideo("the tide comes in", id, 5, "16:9", refs, job))
    await drive(`t2v-plain:${id}`, () => video.textToVideo("the tide comes in", id, 5, "16:9", {}, job))
  }
  // Extend Video's shape of a recipe's generation: the source's tail as a declared extension
  // (Muse Video 2.0 sends it as `previous_video`; HappyWan as a reference video with its type).
  for (const id of ["muse-video-2", "happywan"]) {
    await drive(`t2v-extend:${id}`, () => video.textToVideo("the tide comes in", id, 5, "adaptive", { referenceVideoUrls: [VID("extend-tail")], referenceTaskType: "extend" }, { routeJob: { ...job.routeJob, jobType: "extend-video" as const } }))
  }
  for (const id of Object.keys(KIE_VIDEO_TO_VIDEO_MODELS)) {
    await drive(`v2v:${id}`, () => video.videoToVideo(VID("source"), "make it night", id, { referenceImageUrl: PIC("v2v-ref"), referenceImageUrls: [PIC("v2v-ref")] }, job))
  }
  for (const id of Object.keys(KIE_MOTION_TRANSFER_MODELS)) {
    await drive(`motion:${id}`, () => video.motionTransfer(PIC("person"), VID("moves"), "dance", { provider: id }, job))
  }
  for (const [id, cfg] of Object.entries(KIE_LIP_SYNC_MODELS)) {
    if (cfg.inputKind === "video") await drive(`lip-sync-video:${id}`, () => video.lipSyncVideo(VID("face"), SND("speech"), {}, id, 4, job))
    else await drive(`lip-sync:${id}`, () => video.lipSync(PIC("face"), SND("speech"), "talks", id, undefined, 4, job))
  }
  await drive("speech-to-video", () => video.speechToVideo(PIC("face"), SND("speech"), "talks", undefined, {}, job))
  // The other lanes with media.
  for (const id of ["seed-audio-1-5-dialogue", "seed-audio-1-5-v2a", "seed-audio-1-5-dubbing"]) {
    await drive(`seed-audio:${id}`, () => runSeedAudio(id as never, { prompt: "a quiet line", referenceImageUrl: PIC("scene"), videoUrl: VID("dub"), targetLanguage: "fr" as never }, {}))
  }
  await drive("long-image:ecommerce", () => runLongImage({ skill: "ecommerce", prompt: "a product page", resolution: "1K", imageUrls: [PIC("product")] } as never, (u) => u, {}))
  await drive("long-image:webpage", () => runLongImage({ skill: "webpage", prompt: "a landing page", resolution: "1K", styleImageUrl: PIC("style"), subjectImageUrl: PIC("subject") } as never, (u) => u, {}))
  await drive("layer-decomposition", () => runLayerDecomposition({ imageUrl: PIC("layers"), size: "1K", maxImages: 3, prompt: "split it" } as never, {}))
  await drive("pixverse-extend", () => runPixverseExtend({ videoUrl: VID("extend"), prompt: "go on", quality: "720p", durationSec: 5, sound: false, seed: 1 } as never, {}))

}

/** Models this rig cannot drive to a send, and why (each is a model whose lane is driven for its others). */
const UNREACHED: Readonly<Record<string, string>> = {}
