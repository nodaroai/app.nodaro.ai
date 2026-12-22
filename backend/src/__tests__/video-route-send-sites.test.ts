// @test-watches backend/src/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ROUTABLE_VIDEO_MODELS as ALL_ROUTABLE_VIDEO_MODELS, isRouteOnlyModel } from "@nodaro/render-rules"

/**
 * The routable models with a default send of their own. A model served only by
 * a route (`routeOnly`) has none: its runs go to providers/route-only, never
 * through the KIE provider, which lib/__tests__/route-only-exits.test.ts holds.
 */
const ROUTABLE_VIDEO_MODELS = ALL_ROUTABLE_VIDEO_MODELS.filter((m) => !isRouteOnlyModel(m))
import { getModel } from "@nodaro/shared/model-catalog"
import type { ReconcileOpts } from "../providers/provider.interface.js"
import { alternateRouteRequestOf } from "../lib/alternate-route-request.js"
import { markVideoSendStarted } from "../lib/video-send-start.js"
import { TAIL_RECIPES } from "../lib/extend-recipe.js"
import { followsStartedRunToEnd } from "../lib/stop-rule.js"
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
// A reference video goes as it came (no ffmpeg re-encode in this rig): the extend drive below sends its tail.
vi.mock("../providers/kie/reference-video-reencode.js", async (orig) => ({
  ...(await orig<typeof import("../providers/kie/reference-video-reencode.js")>()),
  reencodeReferenceVideos: vi.fn(async (urls: readonly string[]) => [...urls]),
}))
// Muse Video 2.0 Extend measures its previous video's shape when none is named (never read here).
vi.mock("../providers/kie/muse-video-2-previous-video-aspect.js", () => ({ probeMuseVideo2PreviousVideoAspect: vi.fn(async () => undefined) }))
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
    // Forward slashes on every OS, as FORWARDERS is written.
    const file = relative(SRC, path).split(sep).join("/")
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

  // A model that takes no text-only run (Grok Imagine Video 1.5: its catalog modes are image-to-video only) is driven on its one lane.
  it.each(ROUTABLE_VIDEO_MODELS.map((m) => [m]))("%s, image-to-video and text-to-video", async (model) => {
    const provider = new KieVideoProvider()
    const i2v: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "image-to-video" } }
    await expect(provider.imageToVideo("https://cdn.example/frame.png", "a cat walks", model, undefined, undefined, undefined, i2v)).resolves.toBe(ROUTED)
    expect(send.takeAlternateRoute).toHaveBeenLastCalledWith(expect.objectContaining({ provider: model, reconcileOpts: i2v }))
    if ((getModel(model)?.modes as readonly string[] | undefined)?.includes("t2v")) {
      const t2v: ReconcileOpts = { routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "text-to-video" } }
      await expect(provider.textToVideo("a cat walks", model, undefined, undefined, undefined, t2v)).resolves.toBe(ROUTED)
      expect(send.takeAlternateRoute).toHaveBeenLastCalledWith(expect.objectContaining({ provider: model, reconcileOpts: t2v }))
    }
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  // Every routed body a bespoke runner hands the route is one the route's request table carries in full.
  it.each(ROUTABLE_VIDEO_MODELS.map((m) => [m]))("%s: the routed body of a plain framed run maps onto the route's request", async (model) => {
    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.png", "a cat walks", model, undefined, undefined, undefined, i2vJob)
    const run = send.takeAlternateRoute.mock.calls.at(-1)![0] as { body: Record<string, unknown>; routedBody?: () => Promise<Record<string, unknown>> }
    const routed = run.routedBody ? await run.routedBody() : run.body
    expect(alternateRouteRequestOf(routed, { jobId: "j", jobType: "image-to-video", model, parent: null }), JSON.stringify(routed)).not.toBeNull()
  })

  /** The bodies of the last send: the default request, and the routed one built from it. */
  async function lastBodies(): Promise<{ taskModel: string; body: Record<string, unknown>; routed: Record<string, unknown> }> {
    const run = send.takeAlternateRoute.mock.calls.at(-1)![0] as { taskModel: string; body: Record<string, unknown>; routedBody: () => Promise<Record<string, unknown>> }
    return { taskModel: run.taskModel, body: run.body, routed: await run.routedBody() }
  }

  it("PixVerse V7 sends named references to the default provider and numbered references on the route", async () => {
    await new KieVideoProvider().textToVideo("@hero:image1 walks", "pixverse-v7", 5, "16:9", {
      resolution: "1080p", referenceImageUrls: ["https://cdn.example/hero.png"], sound: false,
    }, t2vJob)
    const { body, routed } = await lastBodies()
    expect(body).toMatchObject({ quality: "1080p", image_references: [{ ref_name: "hero" }], generate_audio_switch: false })
    expect(routed).toMatchObject({ resolution: "1080p", generate_audio: false, prompt: "@image_1 walks" })
    expect(routed.reference_image_urls).toHaveLength(1)
    expect(routed).not.toHaveProperty("image_references")
  })

  it("Wan 3.0's routed send names its resolution in lower case and its sound as `generate_audio`; its default request keeps `720P` and `audio`", async () => {
    await new KieVideoProvider().textToVideo("a cat walks", "wan-3", 8, "16:9", { resolution: "720p", sound: false }, t2vJob)
    const { body, routed } = await lastBodies()
    expect(body).toMatchObject({ resolution: "720P", audio: false, duration: 8, aspect_ratio: "16:9" })
    expect(routed).toMatchObject({ resolution: "720p", generate_audio: false, duration: 8, aspect_ratio: "16:9" })
    expect(routed).not.toHaveProperty("audio")
  })

  it("Kling 4.0's routed send carries its frame among the reference images (as its default request does) and `auto` as `adaptive`", async () => {
    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.png", "a cat walks", "kling-4", 5, undefined, { aspectRatio: "auto" }, i2vJob)
    const { body, routed } = await lastBodies()
    expect(body.image_urls).toHaveLength(1)
    expect(routed).not.toHaveProperty("image_urls")
    expect(routed.reference_image_urls).toHaveLength(1)
    expect(routed.aspect_ratio).toBe("adaptive")
    expect(routed).not.toHaveProperty("first_frame_url")
  })

  it("Kling 4.0's HDR run is sent to the route with its HDR setting, which the route's request cannot carry", async () => {
    await new KieVideoProvider().textToVideo("a cat walks", "kling-4", 5, "16:9", { resolution: "1080p", dynamicRange: "hdr" }, t2vJob)
    const { routed } = await lastBodies()
    expect(routed.dynamic_range).toBe("hdr")
    expect(alternateRouteRequestOf(routed, { jobId: "j", jobType: "text-to-video", model: "kling-4", parent: null })).toBeNull()
  })

  it("Kling 4.0 Flash with a start frame alone sends the route that exact first frame, following its shape", async () => {
    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.png", "@image_1 walks", "kling-4-flash", 5, undefined, undefined, i2vJob)
    const { body, routed } = await lastBodies()
    expect(body.first_frame_url).toEqual(expect.any(String))
    expect(routed.first_frame_url).toEqual(expect.any(String))
    expect(routed.aspect_ratio).toBe("adaptive")
    expect(String(routed.prompt)).not.toContain("@")
  })

  it("Gemini Omni Flash 1.2's routed send names the reference images as the route's own list", async () => {
    await new KieVideoProvider().textToVideo("a cat walks", "gemini-omni-flash-1-2", 8, "16:9", { referenceImageUrls: ["https://cdn.example/ref.png"] }, t2vJob)
    const { body, routed } = await lastBodies()
    expect(body.image_urls).toHaveLength(1)
    expect(routed).not.toHaveProperty("image_urls")
    expect(routed.reference_image_urls).toHaveLength(1)
    expect(routed).toMatchObject({ aspect_ratio: "16:9", duration: 8 })
  })

  it("Grok Imagine Video 1.5's loop is sent as one picture at both ends, and its in-between frames as `keyframes`", async () => {
    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.png", "a cat walks", "grok-imagine-video-1.5", 8, "https://cdn.example/frame.png", undefined, i2vJob)
    const loop = await lastBodies()
    expect(loop.body.loop_url).toEqual(expect.any(String))
    expect(loop.routed).not.toHaveProperty("loop_url")
    expect(loop.routed.first_frame_url).toEqual(loop.routed.last_frame_url)

    await new KieVideoProvider().imageToVideo("https://cdn.example/frame.png", "a cat walks", "grok-imagine-video-1.5", 8, undefined, { referenceImageUrls: ["https://cdn.example/middle.png"] }, i2vJob)
    const between = await lastBodies()
    const request = alternateRouteRequestOf(between.routed, { jobId: "j", jobType: "image-to-video", model: "grok-imagine-video-1.5", parent: null })
    expect(request?.keyframes).toEqual([{ url: expect.any(String), atSec: 4 }])
  })

  it("a bespoke runner the route does not take sends its default request, with no route key riding to the default upstream", async () => {
    send.takeAlternateRoute.mockResolvedValue(null)
    send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.mp4"] }, taskId: "kie-task" })
    for (const model of ["wan-3", "kling-4", "gemini-omni-flash-1-2"]) {
      await expect(new KieVideoProvider().textToVideo("a cat walks", model, 5, "16:9", undefined, t2vJob)).resolves.toMatchObject({ url: "https://kie.example/out.mp4" })
      const meta = send.runKieTask.mock.calls.at(-1)![5] as Record<string, unknown>
      expect(meta, model).not.toHaveProperty("routeJob")
      expect(meta.modelKey, model).toBe(model)
    }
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

/**
 * The stop rule's mark on every routable model's DEFAULT send (decided
 * 2026-12-09): the job is marked started (`markVideoSendStarted`) before its
 * request goes out, so a Stop between the send and its task id leaves the run
 * to finish, charged once, and a resumed run adopts it instead of sending it
 * again (`lib/reconcile/cancel-inflight-jobs.ts`). Each model on the shared
 * list is driven through its runner on both lanes, the route taking nothing:
 * a model added to the list is held to the mark by default.
 */
describe("every routable model's default send is marked started before its request goes out", () => {
  let KieVideoProvider: typeof import("../providers/kie/video.js").KieVideoProvider
  beforeAll(async () => {
    ;({ KieVideoProvider } = await import("../providers/kie/video.js"))
  }, scaledTimeout(60_000))

  beforeEach(() => {
    send.takeAlternateRoute.mockReset()
    send.takeAlternateRoute.mockResolvedValue(null)
    send.runKieTask.mockReset()
    send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.mp4"] }, taskId: "kie-task" })
    vi.mocked(markVideoSendStarted).mockClear()
  })

  it.each(ROUTABLE_VIDEO_MODELS.map((m) => [m]))("%s, image-to-video and text-to-video", async (model) => {
    const provider = new KieVideoProvider()
    const lanes: Array<["image-to-video" | "text-to-video", (opts: ReconcileOpts) => Promise<unknown>]> = [
      ["image-to-video", (opts) => provider.imageToVideo("https://cdn.example/frame.png", "a cat walks", model, undefined, undefined, undefined, opts)],
    ]
    if ((getModel(model)?.modes as readonly string[] | undefined)?.includes("t2v")) {
      lanes.push(["text-to-video", (opts) => provider.textToVideo("a cat walks", model, undefined, undefined, undefined, opts)])
    }
    for (const [jobType, run] of lanes) {
      vi.mocked(markVideoSendStarted).mockClear()
      send.runKieTask.mockClear()
      const jobId = jobType === "image-to-video" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222"
      await run({ routeJob: { jobId, jobType } })
      expect(send.runKieTask, `${model} ${jobType}: the default request`).toHaveBeenCalled()
      expect(vi.mocked(markVideoSendStarted).mock.calls, `${model} ${jobType}: the mark`).toEqual([[jobId]])
      expect(vi.mocked(markVideoSendStarted).mock.invocationCallOrder[0]!, `${model} ${jobType}: marked before the request`).toBeLessThan(send.runKieTask.mock.invocationCallOrder[0]!)
    }
  })

  // Every Extend Video recipe the stop rule follows (`followsStartedRunToEnd`:
  // a routable generation model, no transport of its own), read from the recipe
  // table and sent the way the extend handler sends it: with the source's last
  // frame through image-to-video, or without one through text-to-video with the
  // tail as its reference video and the recipe's declared task type. The extend
  // job is marked before the request goes out, like its model's own runs.
  // An extend of a model served only by a route sends no default request (route-only-exits.test.ts).
  const FOLLOWED_EXTENDS = Object.entries(TAIL_RECIPES)
    .filter(([provider, recipe]) => followsStartedRunToEnd(provider) && !isRouteOnlyModel(recipe.genModel))
    .map(([provider, recipe]) => [provider, recipe] as const)

  it("the followed extends are read from the recipe table", () => {
    expect(FOLLOWED_EXTENDS.map(([p]) => p)).toEqual(expect.arrayContaining(["kling-4-extend", "happywan-extend", "happywan-prime-extend", "muse-video-2-extend"]))
    expect(FOLLOWED_EXTENDS.map(([p]) => p)).not.toContain("gemini-omni-flash-1-2-extend")
  })

  it.each(FOLLOWED_EXTENDS)("%s: the extend's send of its generation model", async (provider, recipe) => {
    const kie = new KieVideoProvider()
    const jobId = "33333333-3333-4333-8333-333333333333"
    const routeJob = { jobId, jobType: "extend-video" as const }
    const tail = "https://cdn.example/tail.mp4"
    if (recipe.startImage) {
      await kie.imageToVideo("https://cdn.example/last-frame.png", recipe.prompt("the ball rolls on", 5), recipe.genModel, 5, undefined,
        { referenceVideoUrls: [tail], aspectRatio: "16:9" }, { routeJob })
    } else {
      await kie.textToVideo(recipe.prompt("the ball rolls on", 5), recipe.genModel, 5, "adaptive",
        { referenceVideoUrls: [tail], aspectRatio: "adaptive", ...(recipe.referenceTaskType ? { referenceTaskType: recipe.referenceTaskType } : {}) }, { routeJob })
    }
    expect(send.runKieTask, `${provider}: the default request`).toHaveBeenCalled()
    expect(vi.mocked(markVideoSendStarted).mock.calls, `${provider}: the mark`).toEqual([[jobId]])
    expect(vi.mocked(markVideoSendStarted).mock.invocationCallOrder[0]!, `${provider}: marked before the request`).toBeLessThan(send.runKieTask.mock.invocationCallOrder[0]!)
  })
})

/**
 * The content check runs once per routed send, BEFORE the send's claim
 * (lib/content-check-routes.ts): the claim takes the check's answer as its
 * proof (a `CheckedRouteSend`, which only the check makes), and every start in
 * lib/alternate-route.ts sends that answer's request. A rowless segment has
 * no claim: its check comes before its start is recorded on the parent's
 * ledger. A new start site, a start that sends anything else, or a claim or a
 * recorded start ahead of the check fails here.
 */
describe("the content check on the alternate route's sends", () => {
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
  const route = strip(readFileSync(join(SRC, "lib/alternate-route.ts"), "utf8"))
  const functionStartBefore = (at: number) => Math.max(route.lastIndexOf("\nasync function ", at), route.lastIndexOf("\nexport async function ", at))

  it("every start sends the checked request", () => {
    const starts = [...route.matchAll(/service\.start\(([^,]+),\s*([^,]+),/g)]
    expect(starts.length).toBe(3)
    for (const m of starts) expect(m[2]!.trim(), m[0]).toBe("sent.request")
  })

  it("in every function that starts, the check comes before any claim or recorded start", () => {
    for (const m of route.matchAll(/service\.start\(/g)) {
      const fn = route.slice(functionStartBefore(m.index!), m.index!)
      const checkAt = fn.search(/const sent = await CheckedRouteSend\.video\(/)
      expect(checkAt, fn.slice(0, 80)).toBeGreaterThan(0)
      for (const write of fn.matchAll(/await claim\(|recordRouteStart\(/g)) expect(write.index!, `${write[0]} in ${fn.slice(0, 80)}`).toBeGreaterThan(checkAt)
    }
  })

  it("a claim requires the check's answer, and is always handed it", () => {
    expect(route).toMatch(/async function claim\(jobId: string, inputData: Record<string, unknown>, _checked: CheckedRouteSend</)
    for (const m of route.matchAll(/await claim\(([^)]*)\)/g)) expect(m[1]!.split(",").map((a) => a.trim())[2], m[0]).toBe("sent")
  })

  it("no other file starts a run on the route service: the two route modules are its only senders", () => {
    const senders = new Set(["lib/alternate-route.ts", "lib/image-route.ts"])
    const found: string[] = []
    for (const file of walk(SRC)) {
      const name = relative(SRC, file).split(sep).join("/")
      if (senders.has(name)) continue
      const src = strip(readFileSync(file, "utf8"))
      if (!/\balternateRoutes\b|PluginAlternateRoutesService|imageRouteServiceOf/.test(src)) continue
      if (/\.start\(|\.startImage\(/.test(src)) found.push(name)
    }
    expect(found).toEqual([])
  })
})
