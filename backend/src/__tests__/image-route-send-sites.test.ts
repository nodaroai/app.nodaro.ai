// @test-watches backend/src/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../tools/vitest/ci-limits.mjs"
import type { ReconcileOpts } from "../providers/provider.interface.js"
import { KIE_IMAGE_SEND, KONTEXT_SEND, routeAnsweredSend } from "../providers/kie/content-check-fields.js"

/**
 * The image send hook (lib/image-route.ts) sits before EVERY default-provider
 * image send an image route may be decided for: a job decided for a route
 * (held at the route's quote, or promised to it at the platform's price) must
 * never reach the default provider through a send that skips it. Pinned three
 * ways: each KIE task send in the image provider follows the hook (or is
 * listed with why it never carries a decision); every file that sends a KIE
 * task is the image provider or is listed; every handler call of
 * `generateImage` / `editImage` states its job (`imageRouteJob`) or is listed.
 * A new send fails here until it does one or the other.
 */
const send = vi.hoisted(() => ({ takeImageRoute: vi.fn(), runKieTask: vi.fn(), runFluxKontextTask: vi.fn() }))
vi.mock("../providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("../providers/kie/client.js")>()),
  runKieTask: send.runKieTask,
}))
vi.mock("../providers/kie/kontext-client.js", async (orig) => ({
  ...(await orig<typeof import("../providers/kie/kontext-client.js")>()),
  runFluxKontextTask: send.runFluxKontextTask,
}))
vi.mock("../lib/image-route.js", async (orig) => ({
  ...(await orig<typeof import("../lib/image-route.js")>()),
  takeImageRoute: send.takeImageRoute,
}))
// Media preparation is not what is under test: every image comes back as it went.
vi.mock("../providers/kie/video.js", () => ({ ensureImageForProvider: vi.fn(async (url: string) => url) }))

const SRC = join(__dirname, "..")

/** Methods of the KIE image provider whose task sends never carry a routed decision, and why. */
const UNHOOKED_IMAGE_METHODS: Readonly<Record<string, string>> = {
  grok2ReferenceChain: "a two-task chain (segment, then edit); its models are never offered (providers/kie/image-route-scope.ts IMAGE_ROUTE_OUT_OF_SCOPE)",
}

/** Files that send a KIE task but never an image job's send an image route may be decided for, and why. */
const NOT_IMAGE_ROUTE_SENDS: Readonly<Record<string, string>> = {
  "providers/kie/client.ts": "defines runKieTask",
  "providers/kie/kontext-client.ts": "defines runFluxKontextTask",
  "providers/kie/audio.ts": "audio",
  "providers/kie/gemini-tts.ts": "speech",
  "providers/kie/nemotron-transcribe.ts": "transcription",
  "providers/kie/video.ts": "video (its own route hook, lib/alternate-route.ts)",
  "providers/kie/seedance-draft.ts": "a video draft's finalize",
  "providers/kie/long-image.ts": "Long Image: a multi-step tall picture of its own job type, never an image route job type",
  "providers/kie/seed-audio.ts": "Seed Audio 1.5: audio only (dialogue, video sound, dubbing, separation)",
}

/** Handler calls of generateImage / editImage that state no image job, and why no decision can reach them. */
const NO_IMAGE_ROUTE_JOB: Readonly<Record<string, string>> = {
  "workers/handlers/entity.ts": "an entity's images (character, location, object): their job types are never offered to a route",
  "workers/handlers/surround.ts": "a surround's steps (a composite, then a refine): its job type is never offered to a route",
  "lib/private-plugins/toolkit.ts": "a plugin's call inside its parent job: no image job row of its own",
}

/** Files that define or forward the calls rather than make a send of their own. */
const FORWARDERS = new Set([
  "providers/provider.interface.ts",
  "providers/router.ts",
  "providers/index.ts",
  "providers/kie/image.ts",
  "providers/replicate/image.ts",
  "providers/nodaro/image.ts",
  "providers/nodaro/relay-cost.ts",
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

const rel = (path: string) => relative(SRC, path).split(sep).join("/")

function callText(src: string, open: number): string {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++
    else if (src[i] === ")" && --depth === 0) return src.slice(open, i + 1)
  }
  return src.slice(open)
}

describe("every KIE image task send follows the image send hook", () => {
  const src = readFileSync(join(SRC, "providers/kie/image.ts"), "utf8")
  const methods = [...src.matchAll(/^ {2}(?:private )?async (\w+)\(/gm)].map((m) => ({ name: m[1]!, at: m.index! }))
  const sends = [...src.matchAll(/\b(runKieTask|runFluxKontextTask)\(/g)].map((m) => {
    const method = methods.filter((x) => x.at < m.index!).at(-1)
    // The hook is asked through the provider's one helper (`routeImage`), which asks takeImageRoute.
    return { method: method?.name ?? "(module)", hooked: method ? /\b(takeImageRoute|routeImage)\(/.test(src.slice(method.at, m.index!)) : false, line: src.slice(0, m.index!).split("\n").length }
  })

  it("the provider's route helper asks the hook, and its sends take the body it answers", () => {
    const at = src.indexOf("async function routeImage(")
    expect(at).toBeGreaterThan(-1)
    const helper = src.slice(at, src.indexOf("\n}\n", at))
    expect(helper).toMatch(/await takeImageRoute\(run\)/)
    expect(helper).toMatch(/isSendDefault\(answer\)/)
  })

  it("finds the sends (the scan itself works)", () => {
    expect(sends.length).toBeGreaterThanOrEqual(4)
    expect(new Set(sends.map((s) => s.method))).toEqual(new Set(["generateImage", "klingImage4Task", "grok2ReferenceChain", "editImage"]))
  })

  it("each is preceded by takeImageRoute in its method, or its method is listed with its reason", () => {
    expect(sends.filter((s) => !s.hooked && !(s.method in UNHOOKED_IMAGE_METHODS)).map((s) => `${s.method}:${s.line}`)).toEqual([])
  })
})

describe("every file that sends a KIE task is the image provider or is listed", () => {
  it("no other file sends one unlisted", () => {
    const senders = walk(SRC).filter((p) => /\b(runKieTask|runFluxKontextTask)\(/.test(readFileSync(p, "utf8"))).map(rel)
    expect(senders).toContain("providers/kie/image.ts")
    expect(senders.filter((f) => f !== "providers/kie/image.ts" && !(f in NOT_IMAGE_ROUTE_SENDS))).toEqual([])
  })
})

describe("every handler call of generateImage / editImage states its image job, or is listed", () => {
  const sites: Array<{ file: string; line: number; ok: boolean }> = []
  for (const path of walk(SRC)) {
    const file = rel(path)
    if (FORWARDERS.has(file)) continue
    const src = readFileSync(path, "utf8")
    for (const m of src.matchAll(/\b(generateImage|editImage)\(/g)) {
      const before = src.slice(Math.max(0, m.index! - 12), m.index!)
      if (/(async|function)\s+$/.test(before) || /\.\s*$/.test(before)) continue
      const text = callText(src, m.index! + m[0].length - 1)
      sites.push({ file, line: src.slice(0, m.index!).split("\n").length, ok: text.includes("imageRouteJob") || file in NO_IMAGE_ROUTE_JOB })
    }
  }

  it("finds the call sites (the scan itself works)", () => {
    expect(sites.filter((s) => s.file === "workers/handlers/image-ai.ts")).toHaveLength(3)
  })

  it("each states imageRouteJob, or its file is listed with its reason", () => {
    expect(sites.filter((s) => !s.ok).map((s) => `${s.file}:${s.line}`)).toEqual([])
  })
})

describe("the KIE image provider hands each prepared send to the hook first", () => {
  const ROUTED = { url: "https://route.example/out.png", cost: 0.04, routedVia: "r-img" }
  let KieImageProvider: typeof import("../providers/kie/image.js").KieImageProvider
  beforeAll(async () => {
    ;({ KieImageProvider } = await import("../providers/kie/image.js"))
  }, scaledTimeout(60_000))

  beforeEach(() => {
    send.takeImageRoute.mockReset()
    send.takeImageRoute.mockResolvedValue(ROUTED)
    send.runKieTask.mockReset()
    send.runKieTask.mockRejectedValue(new Error("the default upstream was reached"))
    send.runFluxKontextTask.mockReset()
    send.runFluxKontextTask.mockRejectedValue(new Error("the default upstream was reached"))
  })

  const job: ReconcileOpts = { imageRouteJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "generate-image" } }

  it.each([["nano-banana-pro"], ["flux-kontext"], ["kling-image-4"]])("%s: generateImage returns the route's result and never reaches the default upstream", async (model) => {
    await expect(new KieImageProvider().generateImage("a cat", undefined, model, { resolution: "2K", aspect_ratio: "16:9" }, job)).resolves.toMatchObject(ROUTED)
    expect(send.takeImageRoute).toHaveBeenLastCalledWith(expect.objectContaining({ model, prompt: expect.any(String), inputImageUrls: [], reconcileOpts: job }))
    expect(send.runKieTask).not.toHaveBeenCalled()
    expect(send.runFluxKontextTask).not.toHaveBeenCalled()
  })

  it("editImage returns the route's result with the source as its input image", async () => {
    const edit: ReconcileOpts = { imageRouteJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "edit-image" } }
    await expect(new KieImageProvider().editImage("https://cdn.example/src.png", "remove the sign", "qwen-edit", undefined, edit)).resolves.toMatchObject(ROUTED)
    expect(send.takeImageRoute).toHaveBeenLastCalledWith(expect.objectContaining({ model: "qwen-edit", inputImageUrls: ["https://cdn.example/src.png"], reconcileOpts: edit }))
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  // What each send puts on the wire when the hook answers a default request (the route refused after
  // its check answered the prompt): exactly that answer, never the request the method prepared.
  describe("each send takes the default request the hook answers", () => {
    const ANSWERED = "an answered prompt"
    beforeEach(() => {
      send.takeImageRoute.mockImplementation(async (run: { body: Record<string, unknown> }) => ({ defaultBody: { ...run.body, prompt: ANSWERED } }))
      send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://cdn.example/out.png"] }, providerMs: 1, taskId: "t-1" })
      send.runFluxKontextTask.mockResolvedValue({ resultJson: { resultUrls: ["https://cdn.example/out.png"] }, providerMs: 1, taskId: "t-1" })
    })
    /** The body the hook was handed, and the one the upstream was sent. */
    const hookBody = () => (send.takeImageRoute.mock.calls[0]![0] as { body: Record<string, unknown> }).body

    it.each([
      ["generateImage, a task model (nano-banana-pro)", "nano-banana-pro", () => send.runKieTask],
      ["generateImage, the Kontext endpoint (flux-kontext)", "flux-kontext", () => send.runFluxKontextTask],
    ] as const)("%s", async (_label, model, upstream) => {
      await new KieImageProvider().generateImage("a cat", undefined, model, { resolution: "2K", aspect_ratio: "16:9" }, job).catch(() => {})
      expect(send.takeImageRoute).toHaveBeenCalledOnce()
      expect(upstream()).toHaveBeenCalledOnce()
      expect(upstream().mock.calls[0]![1]).toEqual({ ...hookBody(), prompt: ANSWERED })
      expect(hookBody().prompt).not.toBe(ANSWERED)
      // The texts the route's check answered are not asked again; the lane's pictures are declared (decided 2026-12-10).
      expect(upstream().mock.calls[0]![2]).toEqual(routeAnsweredSend(model === "flux-kontext" ? KONTEXT_SEND : KIE_IMAGE_SEND))
      // Of its texts, only the names it never replaces are read (the route's request carries none).
      const declared = upstream().mock.calls[0]![2] as { check: { texts?: string[]; fixedTexts?: string[] } }
      expect(declared.check.texts ?? []).toEqual(declared.check.fixedTexts ?? [])
      expect(declared.check.texts ?? []).not.toContain("prompt")
    })

    it("generateImage, Kling Image 4.0: through klingImage4Task, its own request's hook", async () => {
      const kling = vi.spyOn(KieImageProvider.prototype as unknown as { klingImage4Task: (...a: unknown[]) => unknown }, "klingImage4Task")
      await new KieImageProvider().generateImage("a cat", undefined, "kling-image-4", { resolution: "2K", aspect_ratio: "16:9" }, job).catch(() => {})
      expect(kling).toHaveBeenCalledOnce()
      expect(send.takeImageRoute).toHaveBeenCalledOnce()
      expect(send.runKieTask).toHaveBeenCalledOnce()
      expect(send.runKieTask.mock.calls[0]![1]).toEqual({ ...hookBody(), prompt: ANSWERED })
      expect(send.runKieTask.mock.calls[0]![2]).toEqual(routeAnsweredSend(KIE_IMAGE_SEND))
      kling.mockRestore()
    })

    it("editImage", async () => {
      const edit: ReconcileOpts = { imageRouteJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType: "edit-image" } }
      await new KieImageProvider().editImage("https://cdn.example/src.png", "remove the sign", "qwen-edit", undefined, edit).catch(() => {})
      expect(send.takeImageRoute).toHaveBeenCalledOnce()
      expect(send.runKieTask).toHaveBeenCalledOnce()
      expect(send.runKieTask.mock.calls[0]![1]).toEqual({ ...hookBody(), prompt: ANSWERED })
      expect(send.runKieTask.mock.calls[0]![2]).toEqual(routeAnsweredSend(KIE_IMAGE_SEND))
    })

    it("the methods driven here are every hooked send the scan finds", () => {
      const src = readFileSync(join(SRC, "providers/kie/image.ts"), "utf8")
      const methods = [...src.matchAll(/^ {2}(?:private )?async (\w+)\(/gm)].map((m) => ({ name: m[1]!, at: m.index! }))
      const sending = new Set([...src.matchAll(/\b(runKieTask|runFluxKontextTask)\(/g)].map((m) => methods.filter((x) => x.at < m.index!).at(-1)!.name))
      expect([...sending].filter((m) => !(m in UNHOOKED_IMAGE_METHODS)).sort()).toEqual(["editImage", "generateImage", "klingImage4Task"])
    })
  })

  it("with no route taken, the default request goes out unchanged, without the route's opt-in", async () => {
    send.takeImageRoute.mockResolvedValue(null)
    await expect(new KieImageProvider().generateImage("a cat", undefined, "nano-banana-pro", undefined, job)).rejects.toThrow(/default upstream/)
    const opts = send.runKieTask.mock.calls[0]![5] as ReconcileOpts
    expect(opts).not.toHaveProperty("imageRouteJob")
    expect(opts.modelKey).toBe("nano-banana-pro")
    // No route answered its texts: the send declares its own fields, and the default provider's check reads them.
    expect(send.runKieTask.mock.calls[0]![2]).toBe(KIE_IMAGE_SEND)
  })
})

/**
 * The content check runs once per routed image send, BEFORE its claim
 * (lib/content-check-routes.ts): the claim takes the check's answer as its
 * proof, and the start sends that answer's request.
 */
describe("the content check on the image route's send", () => {
  const src = readFileSync(join(SRC, "lib/image-route.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

  it("every startImage sends the checked request, checked before the claim", () => {
    const starts = [...src.matchAll(/service\.startImage\(([^,]+),\s*([^,]+),/g)]
    expect(starts.length).toBe(1)
    for (const m of starts) {
      expect(m[2]!.trim()).toBe("sent.request")
      const fn = src.slice(src.lastIndexOf("\nasync function ", m.index!), m.index!)
      const checkAt = fn.search(/const sent = await CheckedRouteSend\.image\(/)
      expect(checkAt).toBeGreaterThan(0)
      expect(fn.search(/await claim\(/)).toBeGreaterThan(checkAt)
    }
  })

  it("a claim requires the check's answer, and is always handed it", () => {
    expect(src).toMatch(/async function claim\(jobId: string, inputData: Record<string, unknown>, _checked: CheckedRouteSend</)
    for (const m of src.matchAll(/await claim\(([^)]*)\)/g)) expect(m[1]!.split(",").map((a) => a.trim())[2], m[0]).toBe("sent")
  })
})
