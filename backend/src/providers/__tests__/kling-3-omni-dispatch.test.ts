/**
 * Kling 3 Omni runs in two places, chosen by what a run SENDS: KIE takes its
 * frames alone and its reference images alone; a run with frames AND reference
 * images together, which no KIE endpoint takes, goes on to Replicate. Driven
 * through the real router, over the providers' real declarations.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/app-settings.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/app-settings.js")>()),
  getAppSettings: vi.fn(async () => ({ ai_provider: "kie", cost_markup_percent: 0, nodaro_provider_prefs: null })),
}))
vi.mock("@/lib/provider-credentials.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/provider-credentials.js")>()),
  refreshProviderCredentialsNow: vi.fn(async () => false),
}))
vi.mock("../nodaro/index.js", async (orig) => ({
  ...(await orig<typeof import("../nodaro/index.js")>()),
  registerNodaroCloudProviderIfConnected: vi.fn(async () => false),
}))

import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { requestSendsFramesWithReferences } from "@nodaro/shared/models"
import { primaryProviderOfJob } from "../../lib/concurrency-lanes/provider-of.js"
import { DECLARED_PROVIDER_INFO } from "../declared.js"
import type { ProviderInfo, ProviderOptions } from "../provider.interface.js"
import { providerRegistry } from "../registry.js"
import { imageToVideo } from "../router.js"

const START = "https://x/start.png"
const END = "https://x/end.png"
const refs = (n: number) => Array.from({ length: n }, (_, i) => `https://x/r${i + 1}.png`)

/** What each provider was handed: its frames and its reference images. */
const calls: Array<{ by: string; start?: string; end?: string; refs?: readonly string[] }> = []
const register = (info: ProviderInfo) =>
  providerRegistry.register(info, {
    video: {
      imageToVideo: async (start?: string, _prompt?: string, _model?: string, _duration?: number, end?: string, options?: ProviderOptions) => {
        calls.push({ by: info.id, start, end, refs: options?.referenceImageUrls })
        return { url: `https://cdn.test/${info.id}.mp4`, cost: 0 }
      },
    },
  })

interface Run { start?: string; end?: string; refs?: string[]; frameDelivery?: ProviderOptions["frameDelivery"] }
const run = async (r: Run, model = "kling-3-omni") => {
  await imageToVideo(r.start, model, "she turns", 5, r.end, { referenceImageUrls: r.refs, frameDelivery: r.frameDelivery })
  return calls.at(-1)!
}

/** Every shape a run can have, and who makes it. */
const SHAPES: ReadonlyArray<readonly [string, Run, "kie" | "replicate"]> = [
  ["a start frame", { start: START }, "kie"],
  ["a start and an end frame", { start: START, end: END }, "kie"],
  ["reference images", { refs: refs(3) }, "kie"],
  ["an empty reference list beside a frame", { start: START, refs: [] }, "kie"],
  ["a start frame with reference images", { start: START, refs: refs(1) }, "replicate"],
  ["an end frame with reference images", { end: END, refs: refs(1) }, "replicate"],
  ["both frames with reference images", { start: START, end: END, refs: refs(5) }, "replicate"],
  ["frames asked for as references, with room for them", { start: START, end: END, refs: refs(5), frameDelivery: "reference" }, "kie"],
  ["frames asked for as references, with no room for them", { start: START, refs: refs(7), frameDelivery: "reference" }, "replicate"],
]

beforeEach(() => {
  calls.length = 0
  vi.spyOn(console, "log").mockImplementation(() => {})
  register(DECLARED_PROVIDER_INFO.kie)
  register(DECLARED_PROVIDER_INFO.replicate)
})
afterEach(() => {
  vi.restoreAllMocks()
  providerRegistry.unregister("kie")
  providerRegistry.unregister("replicate")
})

describe("where a Kling 3 Omni run is made", () => {
  it.each(SHAPES)("%s", async (_name, r, by) => {
    const made = await run(r)
    expect(made.by).toBe(by)
    // Every picture of the run reaches whoever makes it, as a frame or as a reference.
    const sent = [made.start, made.end, ...(made.refs ?? [])].filter(Boolean)
    expect(new Set(sent)).toEqual(new Set([r.start, r.end, ...(r.refs ?? [])].filter(Boolean)))
    // KIE is never handed frames beside references.
    if (by === "kie") expect(Boolean(made.start || made.end) && (made.refs?.length ?? 0) > 0).toBe(false)
  })

  it("the price id, the lane the job counts in and the run itself agree on it", async () => {
    for (const [name, r, by] of SHAPES) {
      const data = { provider: "kling-3-omni", imageUrl: r.start, endFrameUrl: r.end, referenceImageUrls: r.refs, frameDelivery: r.frameDelivery }
      expect(primaryProviderOfJob("image-to-video", data), name).toBe(by)
      const id = buildVideoCreditModelIdentifier("kling-3-omni", 5, false, "image-to-video", undefined, "720p", false, requestSendsFramesWithReferences(data))
      expect(id, name).toBe(by === "kie" ? "kling-3-omni:5s:720p" : "kling-3-omni:frame-refs:5s:720p")
    }
  })

  it("another model with frames and reference images together stays with KIE", async () => {
    expect((await run({ start: START, refs: refs(2) }, "vidu-q4")).by).toBe("kie")
  })
})

describe("on an install with one of the two keys", () => {
  it("Replicate alone makes every run it did before", async () => {
    providerRegistry.unregister("kie")
    for (const [name, r] of SHAPES) expect((await run(r)).by, name).toBe("replicate")
  })

  it("KIE alone never makes the run with a picture left out: the run fails", async () => {
    providerRegistry.unregister("replicate")
    expect((await run({ start: START })).by).toBe("kie")
    calls.length = 0
    await expect(run({ start: START, refs: refs(1) })).rejects.toThrow(/image-to-video/)
    expect(calls).toEqual([])
  })
})
