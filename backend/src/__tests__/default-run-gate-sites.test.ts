// @test-watches backend/src/**/*.ts
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ROUTABLE_VIDEO_MODELS, isRouteOnlyModel } from "@nodaro/render-rules"
import { getModel } from "@nodaro/shared/model-catalog"
import type { ReconcileOpts } from "../providers/provider.interface.js"
import { KIE_LIP_SYNC_MODELS, KIE_MOTION_TRANSFER_MODELS, KIE_SPEECH_TO_VIDEO_MODELS, KIE_VIDEO_TO_VIDEO_MODELS } from "../providers/kie/models.js"
import { DEFAULT_SEND_COST } from "../providers/kie/default-send-cost.js"
import { scaledTimeout } from "../../../tools/vitest/ci-limits.mjs"

// The default upstream and the route: the route takes nothing, and the default
// upstream throws if it is ever reached.
const send = vi.hoisted(() => ({
  takeAlternateRoute: vi.fn(),
  runKieTask: vi.fn(),
  allowed: vi.fn(),
  costCheck: "off" as "off" | "report" | "enforce",
  chargedCredits: null as number | null,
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
vi.mock("../lib/config.js", async (orig) => {
  const real = await orig<typeof import("../lib/config.js")>()
  return {
    ...real,
    hasCredits: () => true,
    config: new Proxy(real.config, { get: (t, k) => (k === "DEFAULT_SEND_COST_CHECK" ? send.costCheck : (t as Record<string | symbol, unknown>)[k]) }),
  }
})
// The send's charge: what a test sets, priced on the id the gate built (no price store here).
vi.mock("../ee/billing/default-send-charge.js", () => ({
  defaultSendChargedCredits: async () => (send.chargedCredits === null ? null : { priceId: "test-row", chargedCredits: send.chargedCredits }),
}))
vi.mock("../lib/private-plugins/services-registry.js", async (orig) => ({
  ...(await orig<typeof import("../lib/private-plugins/services-registry.js")>()),
  getPluginServices: () => ({ alternateRoutes: { defaultRunAllowed: send.allowed } }),
}))
vi.mock("../lib/supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { job_type: "image-to-video", parent_job_id: null }, error: null }) }) }) }) },
}))
vi.mock("../lib/storage.js", async (orig) => ({
  ...(await orig<typeof import("../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async () => "https://cdn.example/converted.png"),
}))
vi.mock("../lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("../providers/kie/reference-audio-convert.js", async (orig) => ({
  ...(await orig<typeof import("../providers/kie/reference-audio-convert.js")>()),
  prepareReferenceAudioUrls: vi.fn(async (_provider: string, urls: readonly string[]) => [...urls]),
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
 * Every default send of a routable video model passes THE gate
 * (lib/default-run-gate.ts) before anything is created upstream: when the
 * run's saved routing keeps it off the default provider, nothing is sent and
 * the run fails with its hold returned. A runner that sends its default
 * request around the gate fails here.
 */
const VIDEO_TS = readFileSync(join(__dirname, "..", "providers", "kie", "video.ts"), "utf8")

describe("the default sends of a routable model all pass the gate (the source)", () => {
  it("the default send's options are built only after the gate", () => {
    const def = VIDEO_TS.indexOf("async function defaultRouteSendOpts(")
    expect(def).toBeGreaterThan(-1)
    const fn = VIDEO_TS.slice(def, VIDEO_TS.indexOf("\n}\n", def))
    const gate = fn.indexOf("await assertDefaultRunAllowed(")
    expect(gate).toBeGreaterThan(-1)
    // Before anything else the send does: its bookkeeping and its options come after.
    expect(gate).toBeLessThan(fn.indexOf("= reconcileOpts ?? {}"))
  })

  it("after every hand-off to the route, the default request goes out only through the gate", () => {
    const calls = [...VIDEO_TS.matchAll(/\btakeRoute\(/g)].map((m) => m.index!).filter((i) => !/function\s+$/.test(VIDEO_TS.slice(i - 10, i)))
    expect(calls.length).toBeGreaterThanOrEqual(7)
    for (const at of calls) {
      const rest = VIDEO_TS.slice(at + 1)
      const nextSend = rest.search(/\brunKieTask\(/)
      const gated = rest.slice(0, nextSend).search(/\bdefaultRouteSendOpts\(|\brunVideoTaskWithSeedanceEditRetry\(/)
      expect(gated, `the hand-off at line ${VIDEO_TS.slice(0, at).split("\n").length}`).toBeGreaterThan(-1)
    }
  })
})

/**
 * EVERY task the default provider is asked to create, anywhere in the backend:
 * a call of `runKieTask(` / `createKieTask(` either passes the gate first, in
 * the same function (`defaultRouteSendOpts(`, `assertDefaultRunAllowed(` or
 * `defaultRunVerdict(` before it), or is named below, by file and function,
 * with the reason it never sends a routable video model's run around the
 * gate. A new call in any other place fails here until it does one or the other.
 */
const NEVER_A_ROUTABLE_RUN: Readonly<Record<string, string>> = {
  "providers/kie/audio.ts::*": "speech, music and sound models only",
  "providers/kie/gemini-tts.ts::*": "speech only",
  "providers/kie/image.ts::*": "image models only",
  "providers/kie/long-image.ts::*": "image models only",
  "providers/kie/layer-decomposition.ts::*": "image layers only",
  "providers/kie/nb3-layer-decomposition.ts::*": "image layers only",
  "providers/kie/nb3-segment.ts::*": "image cutouts only",
  "providers/kie/seed3d-image.ts::*": "3D models only",
  "providers/kie/seed3d-texture.ts::*": "3D models only",
  "providers/kie/nemotron-transcribe.ts::*": "transcription only",
  "providers/kie/suno-market.ts::*": "music only",
  "providers/kie/suno-separate-market.ts::*": "music stems only",
  "providers/kie/seed-audio.ts::*": "Seed Audio 1.5's audio models only (dialogue, video sound, dubbing, separation): none is a routable video model",
  "providers/kie/grok-extend.ts::runGrokExtend": "a model no route may take (the extend lane is not on the routable list)",
  "providers/kie/pixverse-extend.ts::runPixverseExtend": "a model no route may take",
  "providers/kie/video.ts::runGeminiOmni": "the Gemini Omni models no route may take (the routable one runs in runGeminiOmni12)",
  "providers/kie/video.ts::runKling3Omni": "a model no route may take",
  "providers/kie/video.ts::runViduQ4": "a model no route may take",
  "providers/kie/video.ts::runPixverseV6Max": "a model no route may take",
  "providers/kie/video.ts::runLtx25": "a model no route may take",
  "providers/kie/video.ts::videoToVideo": "its own model table, which holds no routable model (checked below)",
  "providers/kie/video.ts::motionTransfer": "its own model table, which holds no routable model (checked below)",
  "providers/kie/video.ts::lipSync": "its own model table, which holds no routable model (checked below)",
  "providers/kie/video.ts::lipSyncVideo": "its own model table, which holds no routable model (checked below)",
  "providers/kie/video.ts::speechToVideo": "its own model table, which holds no routable model (checked below)",
  "providers/kie/seedance-draft.ts::runSeedanceDraftFinalize":
    "a draft's full render finishes where the draft was made, so a customer holding a draft can always finish it; its price did not move",
  "lib/reconcile/seedance-edit-resubmit.ts::resubmitSeedanceEdit": "the resubmit of a send that passed the gate in the same run",
  "lib/content-check-tools.ts::runKieMarketTask": "a content check's own task, on the model its checker names: never a run's generation",
}

const SRC = join(__dirname, "..")

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === "__tests__" || name === "node_modules" || name === "_generated") continue
    if (statSync(p).isDirectory()) sourceFiles(p, out)
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(p)
  }
  return out
}

/** The function (or class method) a position sits in: the nearest declaration above it. */
function enclosingFunction(src: string, at: number): { name: string; start: number } {
  const before = src.slice(0, at)
  // A top-level function, or a class's async method (every method that creates a task awaits it).
  const re = /^(?:export )?(?:async )?function\*? ([A-Za-z0-9_$]+)|^ {2}async ([A-Za-z0-9_$]+)\(/gm
  let found = { name: "<top>", start: 0 }
  for (const m of before.matchAll(re)) found = { name: (m[1] ?? m[2])!, start: m.index! }
  return found
}

const GATE_CALL = /\b(defaultRouteSendOpts|assertDefaultRunAllowed|defaultRunVerdict|defaultSendDecision)\(/g

/**
 * Whether a call at `at` comes after the gate in its own function. A call
 * inside an arrow function is credited only when the gate is asked inside that
 * arrow, or the arrow is a closure the function itself declares after the gate
 * (`  const send = (…) => …` at the function's top level): an arrow member of
 * an object (a toolkit's) is never credited with a gate its surrounding
 * function asks elsewhere.
 */
function gatedBefore(src: string, start: number, at: number): boolean {
  const gates = [...src.slice(start, at).matchAll(GATE_CALL)].map((g) => start + g.index!)
  if (gates.length === 0) return false
  const lastGate = gates.at(-1)!
  const arrow = src.lastIndexOf("=>", at)
  if (arrow <= start || arrow < lastGate) return true
  const lineStart = src.lastIndexOf("\n", arrow) + 1
  return /^ {2}const [A-Za-z0-9_$]+ = /.test(src.slice(lineStart, arrow))
}

describe("the scan's own rule for a call inside an arrow function", () => {
  const at = (src: string) => src.indexOf("runKieTask(")
  it("a closure the function declares after the gate: credited", () => {
    const src = "async function run() {\n  await defaultRouteSendOpts(p, o, b)\n  const send = (body) => {\n    return runKieTask(m, body)\n  }\n}\n"
    expect(gatedBefore(src, 0, at(src))).toBe(true)
  })
  it("an object's arrow member, beside a gate its function asks for something else: not credited", () => {
    const src = "function build() {\n  void defaultRunVerdict(x)\n  return {\n    send: async (body) => runKieTask(m, body),\n  }\n}\n"
    expect(gatedBefore(src, 0, at(src))).toBe(false)
  })
  it("the gate asked inside the arrow itself: credited", () => {
    const src = "function build() {\n  return {\n    send: async (body) => { await assertDefaultRunAllowed(s); return runKieTask(m, body) },\n  }\n}\n"
    expect(gatedBefore(src, 0, at(src))).toBe(true)
  })
})

describe("every task the default provider creates, anywhere in the backend, passes the gate or is a named exception", () => {
  const sites: Array<{ key: string; where: string; gated: boolean }> = []
  for (const path of sourceFiles(SRC)) {
    const file = relative(SRC, path).split(sep).join("/")
    if (file === "providers/kie/client.ts") continue // the definitions
    const src = readFileSync(path, "utf8")
    for (const m of src.matchAll(/\b(runKieTask|createKieTask)\(/g)) {
      const before = src.slice(Math.max(0, m.index! - 16), m.index!)
      if (/(function|import \{[^}]*|,)\s*$/.test(before) && !/await\s*$|return\s*$|\(\s*$|=\s*$/.test(before)) continue
      const fn = enclosingFunction(src, m.index!)
      const gated = gatedBefore(src, fn.start, m.index!)
      sites.push({ key: `${file}::${fn.name}`, where: `${file}:${src.slice(0, m.index!).split("\n").length} (${fn.name})`, gated })
    }
  }

  it("finds the calls (the scan itself works)", () => {
    expect(sites.length).toBeGreaterThanOrEqual(30)
    expect(sites.some((s) => s.gated)).toBe(true)
  })

  it("each one passes the gate or is a named exception", () => {
    const named = (key: string) => Object.hasOwn(NEVER_A_ROUTABLE_RUN, key) || Object.hasOwn(NEVER_A_ROUTABLE_RUN, `${key.split("::")[0]}::*`)
    expect(sites.filter((s) => !s.gated && !named(s.key)).map((s) => s.where)).toEqual([])
  })

  it("every exception still names a call (the list only shrinks)", () => {
    const keys = new Set(sites.map((s) => s.key))
    const files = new Set(sites.map((s) => s.key.split("::")[0]))
    const stale = Object.keys(NEVER_A_ROUTABLE_RUN).filter((k) => (k.endsWith("::*") ? !files.has(k.split("::")[0]!) : !keys.has(k)))
    expect(stale).toEqual([])
  })

  it("the model tables the excepted video methods read hold no model a route may take", () => {
    for (const table of [KIE_VIDEO_TO_VIDEO_MODELS, KIE_MOTION_TRANSFER_MODELS, KIE_LIP_SYNC_MODELS, KIE_SPEECH_TO_VIDEO_MODELS]) {
      expect(Object.keys(table).filter((id) => (ROUTABLE_VIDEO_MODELS as readonly string[]).includes(id))).toEqual([])
    }
  })
})

describe("every routable model's runner stops at the gate when its routing keeps it off the default provider", () => {
  let KieVideoProvider: typeof import("../providers/kie/video.js").KieVideoProvider
  let CLOSED: string
  beforeAll(async () => {
    ;({ KieVideoProvider } = await import("../providers/kie/video.js"))
    ;({ DEFAULT_RUN_CLOSED_MESSAGE: CLOSED } = await import("../lib/default-run-gate.js"))
  }, scaledTimeout(60_000))

  beforeEach(() => {
    send.takeAlternateRoute.mockReset()
    send.takeAlternateRoute.mockResolvedValue(null)
    send.runKieTask.mockReset()
    send.runKieTask.mockRejectedValue(new Error("the default upstream was reached"))
    send.allowed.mockReset()
    send.allowed.mockReturnValue(false)
    send.costCheck = "off"
    send.chargedCredits = null
  })

  const job = (jobType: "image-to-video" | "text-to-video"): ReconcileOpts => ({ routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType } })

  /**
   * Against a silent switch-off: the cost check reads the body each runner
   * really sends. Each model with a cost entry is driven through its runner,
   * routing allowed, the check enforced and a charge of one credit: the send
   * must be stopped, so its body still names what the cost is told from (a
   * renamed `duration` or `resolution` key fails here instead of quietly
   * skipping the check). A draft's body too.
   */
  it.each(Object.keys(DEFAULT_SEND_COST).map((m) => [m]))("%s: the body its runner sends is one the cost check prices (a one-credit charge is stopped)", async (model) => {
    send.allowed.mockReturnValue(true)
    send.costCheck = "enforce"
    send.chargedCredits = 1
    const provider = new KieVideoProvider()
    await expect(provider.imageToVideo("https://cdn.example/frame.png", "a cat walks", model, undefined, undefined, undefined, job("image-to-video"))).rejects.toThrow(CLOSED)
    await expect(provider.textToVideo("a cat walks", model, undefined, undefined, undefined, job("text-to-video"))).rejects.toThrow(CLOSED)
    if (model === "seedance-2-5") {
      await expect(provider.textToVideo("a cat walks", model, 5, undefined, { draft: true }, job("text-to-video"))).rejects.toThrow(CLOSED)
    }
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  // A model served only by a route has no default send to stop: the KIE runners never run it
  // (providers/route-only, held by route-only-catalog.test.ts and the route-only send tests).
  it.each(ROUTABLE_VIDEO_MODELS.filter((m) => !isRouteOnlyModel(m)).map((m) => [m]))("%s: nothing reaches the default upstream, on either lane", async (model) => {
    const provider = new KieVideoProvider()
    await expect(provider.imageToVideo("https://cdn.example/frame.png", "a cat walks", model, undefined, undefined, undefined, job("image-to-video"))).rejects.toThrow(CLOSED)
    if ((getModel(model)?.modes as readonly string[] | undefined)?.includes("t2v")) {
      await expect(provider.textToVideo("a cat walks", model, undefined, undefined, undefined, job("text-to-video"))).rejects.toThrow(CLOSED)
    }
    expect(send.allowed).toHaveBeenCalledWith(expect.objectContaining({ model }))
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  it("a plugin's segment stops there too", async () => {
    await expect(new KieVideoProvider().textToVideo("a cat walks", "wan-3", 5, "16:9", undefined, { routeRowless: true })).rejects.toThrow(CLOSED)
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  it("allowed: the default request goes out, as before", async () => {
    send.allowed.mockReturnValue(true)
    send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.mp4"] }, taskId: "kie-task" })
    await expect(new KieVideoProvider().textToVideo("a cat walks", "wan-3", 5, "16:9", undefined, job("text-to-video"))).resolves.toMatchObject({ url: "https://kie.example/out.mp4" })
    expect(send.runKieTask).toHaveBeenCalled()
  })
})
