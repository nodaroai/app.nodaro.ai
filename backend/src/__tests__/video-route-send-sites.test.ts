// @test-watches backend/src/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ROUTABLE_VIDEO_MODELS } from "@nodaro/render-rules"
import type { ReconcileOpts } from "../providers/provider.interface.js"
import { scaledTimeout } from "../../../tools/vitest/ci-limits.mjs"

// The provider's default upstream and its media I/O, for the runner drive below:
// every send through the default upstream throws, so a runner that skips the
// alternate route fails loudly instead of reaching the network.
const send = vi.hoisted(() => ({
  takeAlternateRoute: vi.fn(),
  runKieTask: vi.fn(),
}))
vi.mock("../providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("../providers/kie/client.js")>()),
  runKieTask: send.runKieTask,
  runVeoTask: send.runKieTask,
  runVeoExtendTask: send.runKieTask,
}))
vi.mock("../lib/alternate-route.js", async (orig) => ({
  ...(await orig<typeof import("../lib/alternate-route.js")>()),
  takeAlternateRoute: send.takeAlternateRoute,
}))
vi.mock("../lib/storage.js", async (orig) => ({
  ...(await orig<typeof import("../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async () => "https://cdn.example/converted.png"),
}))
vi.mock("../lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
// Reference audio: every clip's bytes are in a format the model takes (kept as it came), unless the
// caller says to convert it whatever its format (`convert`) — then it goes as an MP3 copy of our own.
vi.mock("../providers/kie/reference-audio-convert.js", async (orig) => ({
  ...(await orig<typeof import("../providers/kie/reference-audio-convert.js")>()),
  prepareReferenceAudioUrls: vi.fn(async (_provider: string, urls: readonly string[], convert?: (u: string) => boolean) =>
    urls.map((u, i) => (convert?.(u) ? `https://scratch.example/converted-${i + 1}.mp3` : u))),
}))
vi.mock("../lib/video-send-start.js", () => ({ markVideoSendStarted: vi.fn(async () => {}), beginPlannedVideoSegment: vi.fn(async () => {}) }))
vi.mock("../lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../lib/image-source-probe.js")>()),
  probeImageSource: vi.fn(async () => ({ size: { width: 1280, height: 720 } })),
}))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1280, height: 720 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

/**
 * Every video send states its ROUTE CONTEXT (docs/design/alternate-routes.md,
 * "Routing per model"): the job it runs for (`routeJob`), or that it has no
 * job row of its own (`routeRowless`, a plugin toolkit call). A job the admin
 * routed was priced on the route; a send site that forgets to say whose run it
 * is would quietly run it on the default upstream. So every call of
 * `imageToVideo(` / `textToVideo(` in the backend must pass one of them, by
 * name or through a variable that carries it — a new send site fails here
 * until it does.
 */
const SRC = join(__dirname, "..")

/** Names a call may pass its context through (each one is defined with `routeJob` / `routeRowless` beside its call). */
const CONTEXT_NAMES = ["routeJob", "routeRowless", "toVideoReconcileOpts", "voicedRoute", "t2vReconcile", "i2vReconcile"]

/** Files that DEFINE or FORWARD the calls rather than make a send of their own. */
const FORWARDERS = new Set([
  "providers/provider.interface.ts", // the interface
  "providers/router.ts", // forwards the caller's reconcileOpts unchanged
  "providers/kie/video.ts", // the provider itself
  "providers/replicate/video.ts",
  "providers/nodaro/video.ts",
  "lib/private-plugins/types.ts", // the plugin contract's types
])

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === "__tests__" || name === "node_modules" || name === "_generated") continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(p)
  }
  return out
}

/** The text of the call starting at `open` (the index of its "("), balanced. */
function callText(src: string, open: number): string {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++
    else if (src[i] === ")" && --depth === 0) return src.slice(open, i + 1)
  }
  return src.slice(open)
}

describe("video send sites state their route context", () => {
  const sites: Array<{ file: string; line: number; ok: boolean }> = []
  for (const path of walk(SRC)) {
    const file = relative(SRC, path)
    if (FORWARDERS.has(file)) continue
    const src = readFileSync(path, "utf8")
    for (const m of src.matchAll(/\b(imageToVideo|textToVideo)\(/g)) {
      const before = src.slice(Math.max(0, m.index! - 12), m.index!)
      if (/(async|function)\s+$/.test(before)) continue // a definition
      const text = callText(src, m.index! + m[0].length - 1)
      sites.push({ file, line: src.slice(0, m.index!).split("\n").length, ok: CONTEXT_NAMES.some((n) => text.includes(n)) })
    }
  }

  it("finds the send sites (the scan itself works)", () => {
    expect(sites.length).toBeGreaterThanOrEqual(15)
  })

  it("every one passes routeJob or routeRowless", () => {
    expect(sites.filter((s) => !s.ok).map((s) => `${s.file}:${s.line}`)).toEqual([])
  })
})

/**
 * Every ROUTABLE model has a send site: the shared list (`ROUTABLE_VIDEO_MODELS`,
 * `@nodaro/render-rules`) is what admission prices on the route, so a model on
 * it whose runner sends the default request without first handing it to the
 * alternate route would be held at the route's price and still run on the
 * default upstream. Each one is driven through the KIE provider on both lanes
 * (a frame, and text only) with a route that takes it: the route's result must
 * come back and the default upstream must never be called.
 */
describe("every routable model's runner hands its prepared request to the alternate route", () => {
  const ROUTED = { url: "https://route.example/out.mp4", cost: 0 }
  // The provider module is heavy to load: once, in a hook with its own limit, so no test's own clock pays for it.
  let KieVideoProvider: typeof import("../providers/kie/video.js").KieVideoProvider
  beforeAll(async () => {
    ;({ KieVideoProvider } = await import("../providers/kie/video.js"))
  }, scaledTimeout(60_000))

  beforeEach(() => {
    send.takeAlternateRoute.mockReset()
    send.takeAlternateRoute.mockResolvedValue(ROUTED)
    send.runKieTask.mockReset()
    send.runKieTask.mockRejectedValue(new Error("the default upstream was reached"))
  })

  it("lists MAGI-2 beside the Seedance 2.x family", () => {
    expect(ROUTABLE_VIDEO_MODELS).toContain("magi-2")
  })

  it.each(ROUTABLE_VIDEO_MODELS.map((m) => [m]))("%s, image-to-video and text-to-video", async (model) => {
    const provider = new KieVideoProvider()
    const i2v: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "image-to-video" } }
    await expect(provider.imageToVideo("https://cdn.example/frame.png", "a cat walks", model, undefined, undefined, undefined, i2v)).resolves.toBe(ROUTED)
    expect(send.takeAlternateRoute).toHaveBeenLastCalledWith(expect.objectContaining({ provider: model, reconcileOpts: i2v }))
    const t2v: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "text-to-video" } }
    await expect(provider.textToVideo("a cat walks", model, undefined, undefined, undefined, t2v)).resolves.toBe(ROUTED)
    expect(send.takeAlternateRoute).toHaveBeenLastCalledWith(expect.objectContaining({ provider: model, reconcileOpts: t2v }))
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  it("MAGI-2's routed send is built with its frame among the reference images (the route takes no frame); its default request keeps the frame", async () => {
    const i2v: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "image-to-video" } }
    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.png", "a cat walks", "magi-2", 5, undefined, undefined, i2v)
    const run = send.takeAlternateRoute.mock.calls.at(-1)![0] as { body: Record<string, unknown>; routedBody?: () => Promise<Record<string, unknown>>; taskModel: string }
    expect(run.taskModel).toBe("magi-2/image-to-video")
    expect(run.body.first_frame_url).toEqual(expect.any(String))
    expect(run.routedBody).toEqual(expect.any(Function))
    const routed = await run.routedBody!()
    expect(routed).not.toHaveProperty("first_frame_url")
    expect(routed.reference_image_urls).toEqual([expect.any(String)])
    expect(routed).not.toHaveProperty("seed")
  })

  /** The bodies of the last MAGI-2 send: the default request, and the routed one built from it. */
  async function magi2Bodies(): Promise<{ body: Record<string, unknown>; routed: Record<string, unknown> }> {
    const run = send.takeAlternateRoute.mock.calls.at(-1)![0] as { body: Record<string, unknown>; routedBody: () => Promise<Record<string, unknown>> }
    return { body: run.body, routed: await run.routedBody() }
  }
  const i2vJob: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "image-to-video" } }
  const t2vJob: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "text-to-video" } }

  it("MAGI-2's routed send gives a frame whose link names WebP as a copy of our own, whatever its bytes — what admission asked the route with", async () => {
    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.webp", "a cat walks", "magi-2", 5, undefined, undefined, i2vJob)
    const { routed } = await magi2Bodies()
    expect(routed.reference_image_urls).toEqual(["https://cdn.example/converted.png"])
  })

  it("MAGI-2's routed send gives a PNG frame, and a link that names no format, as they are", async () => {
    for (const frame of ["https://cdn.example/frame.png", "https://cdn.example/upload/7f3a"]) {
      await new KieVideoProvider().imageToVideo(frame, "a cat walks", "magi-2", 5, undefined, undefined, i2vJob)
      expect((await magi2Bodies()).routed.reference_image_urls, frame).toEqual([frame])
    }
  })

  it("MAGI-2's routed send gives reference audio whose link names another format (M4A) as an MP3 of our own; its default request keeps the clip", async () => {
    const audio = ["https://cdn.example/voice.m4a", "https://cdn.example/line.mp3"]
    await new KieVideoProvider().textToVideo("sing along", "magi-2", 5, undefined, { referenceAudioUrls: audio }, t2vJob)
    const { body, routed } = await magi2Bodies()
    expect(body.reference_audio_urls).toEqual(audio)
    expect(routed.reference_audio_urls).toEqual(["https://scratch.example/converted-1.mp3", "https://cdn.example/line.mp3"])
  })
})
