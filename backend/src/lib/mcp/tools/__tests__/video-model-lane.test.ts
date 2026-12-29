import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify from "fastify"
import type { FastifyRequest } from "fastify"
import {
  IMAGE_TO_VIDEO_PROVIDERS,
  TEXT_TO_VIDEO_PROVIDERS,
  VIDEO_GEN_PROVIDERS,
  VIDEO_MODE_ALIASES,
  VIDEO_REF_LIMITS_BY_PROVIDER,
} from "@nodaro/shared/models"
import { _resetRegistry } from "../../tasks.js"
import { buildServer, callTool, executeSession } from "./_helpers.js"

/**
 * `generate_video` and `animate_image` send a named model as the id of the
 * lane they take. A model with one id per mode (`VIDEO_MODE_ALIASES`) can be
 * named by either: `grok-i2v` on a prompt-only `generate_video` used to reach
 * /v1/text-to-video as it was, which does not list it (a 400), and `grok` on
 * `animate_image` reached /v1/generate-video, whose schema lists it, but no
 * image-to-video provider runs it, so the queued job failed. Each is now sent
 * as its sibling for the lane, its ratio, size and length fitted to that id.
 * A model no video lane runs (an image or a lip-sync model) is refused with an
 * error naming the models that work. Every body is checked against the
 * route's own schema.
 */

let savedVideo: Record<string, string | number | undefined> = {}

vi.mock("../../user-preferences.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../user-preferences.js")>()),
  getUserMcpPreferences: vi.fn(async () => ({ video: savedVideo })),
}))

vi.mock("../../asset-resolver.js", () => ({ resolveAssetId: vi.fn(async () => null) }))

vi.mock("../../supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
          single: async () => ({ data: { mcp_preferences: {} }, error: null }),
        }),
      }),
    }),
  },
}))

const { registerVerbs } = await import("../verbs.js")
const { textToVideoBody, textToVideoPricing } = await import("../../../../routes/text-to-video.js")
const { generateVideoBody, generateVideoPricing } = await import("../../../../routes/generate-video.js")

const START = "https://cdn.nodaro.ai/uploads/start.png"
const REF = "https://cdn.nodaro.ai/uploads/ref-1.png"

beforeEach(() => {
  _resetRegistry()
  savedVideo = {}
})

type Tool = "generate_video" | "animate_image"

/** Both lanes stubbed; answers what the verb sent, where, and the tool's own result. */
async function run(tool: Tool, args: Record<string, unknown>) {
  const fastify = Fastify()
  const hits: Array<{ url: string; body: Record<string, unknown> }> = []
  for (const url of ["/v1/text-to-video", "/v1/generate-video"]) {
    fastify.post(url, async (req) => {
      hits.push({ url, body: req.body as Record<string, unknown> })
      return { jobId: "j-video" }
    })
  }
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify })
  const base = tool === "generate_video" ? { prompt: "a lighthouse at dusk" } : { image_url: START, prompt: "the waves roll in" }
  const result = await callTool(server, tool, { ...base, ...args })
  return { result, hits, hit: hits[0] }
}

/** The body passes the route's own schema, and the id is one that lane runs. */
function routeRuns(url: string, body: Record<string, unknown>): boolean {
  const { userId: _userId, mcp_client: _client, ...sent } = body
  const provider = body.provider as string
  return url === "/v1/text-to-video"
    ? textToVideoBody.safeParse(sent).success && (TEXT_TO_VIDEO_PROVIDERS as readonly string[]).includes(provider)
    : generateVideoBody.safeParse(sent).success && (IMAGE_TO_VIDEO_PROVIDERS as readonly string[]).includes(provider)
}

const errorText = (result: Awaited<ReturnType<typeof run>>["result"]) =>
  (result.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")

describe("Kling 4.5 Preview", () => {
  it.each(["generate_video", "animate_image"] as const)("%s forwards silent draft settings", async (tool) => {
    const { hit } = await run(tool, {
      model: "kling-4-5-preview", duration: 5, resolution: "480p", aspect_ratio: "16:9", draft: true, sound: false,
      ...(tool === "animate_image" ? { end_frame_url: REF } : {}),
    })
    expect(hit!.body).toMatchObject({
      provider: "kling-4-5-preview", duration: 5, resolution: "480p", aspectRatio: "16:9", draft: true, sound: false, generateAudio: false,
      ...(tool === "animate_image" ? { imageUrl: START, endFrameUrl: REF } : {}),
    })
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
  })

  it.each([
    ["task_id", "taskId"],
    ["source_job_id", "sourceJobId"],
  ])("video_upscale forwards %s without a video URL", async (field, key) => {
    const fastify = Fastify()
    const hits: unknown[] = []
    fastify.post("/v1/video-upscale", async (req) => {
      hits.push(req.body)
      return { jobId: "j-final" }
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const model = "kling-4-5-preview-hd"
    await callTool(server, "video_upscale", { model, [field]: "draft-1" })
    expect(hits).toEqual([expect.objectContaining({ provider: model, [key]: "draft-1" })])
  })
})

describe("video_upscale: a Seedance 2.5 draft's 4K finish refused for its length (decided 2026-12-23)", () => {
  it("sends the 4K finish, and the agent reads the refusal's own sentence, naming the longest draft", async () => {
    const { draftFinishTooLongRefusal, routeRefusalBody } = await import("../../../video-route-refusal.js")
    const fastify = Fastify()
    const hits: unknown[] = []
    fastify.post("/v1/video-upscale", async (req, reply) => {
      hits.push(req.body)
      return reply.status(422).send(routeRefusalBody(draftFinishTooLongRefusal("seedance-2-5-hd:12s:4k", "4k", 10)))
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_upscale", { model: "seedance-2-5-hd", source_job_id: "draft-1", target_resolution: "4k" })
    expect(hits).toEqual([expect.objectContaining({ provider: "seedance-2-5-hd", sourceJobId: "draft-1", targetResolution: "4k" })])
    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")).toContain("A 4K finish is offered for drafts up to 10 seconds. Pick 1080p.")
  })
})

describe("a named model is sent as its sibling for the lane taken", () => {
  it("covers the mode twins", () => {
    expect(VIDEO_MODE_ALIASES.map((g) => g.i2v)).toEqual(expect.arrayContaining(["grok-i2v", "wan-i2v", "wan-2.7-i2v", "happyhorse-i2v"]))
  })

  it.each(VIDEO_MODE_ALIASES.map((g) => [g.i2v, g.t2v] as const))(
    "generate_video: %s with no reference runs as %s on /v1/text-to-video",
    async (i2v, t2v) => {
      const { result, hits, hit } = await run("generate_video", { model: i2v })
      expect(result.isError).toBeUndefined()
      expect(hits).toHaveLength(1)
      expect(hit!.url).toBe("/v1/text-to-video")
      expect(hit!.body.provider).toBe(t2v)
      expect(routeRuns(hit!.url, hit!.body)).toBe(true)
    },
  )

  it.each(VIDEO_MODE_ALIASES.map((g) => [g.t2v, g.i2v] as const))(
    "animate_image: %s with a frame runs as %s on /v1/generate-video",
    async (t2v, i2v) => {
      const { result, hits, hit } = await run("animate_image", { model: t2v })
      expect(result.isError).toBeUndefined()
      expect(hits).toHaveLength(1)
      expect(hit!.url).toBe("/v1/generate-video")
      expect(hit!.body.provider).toBe(i2v)
      expect(hit!.body.imageUrl).toBe(START)
      expect(routeRuns(hit!.url, hit!.body)).toBe(true)
    },
  )

  it("the ratio, size and length are fitted to the id that is sent", async () => {
    // grok-i2v lists no ratio; grok does, and takes 9:16. No size is named, so none is sent: the run's own default.
    const t2v = (await run("generate_video", { model: "grok-i2v", aspect_ratio: "9:16" })).hit!.body
    expect(t2v.provider).toBe("grok")
    expect(t2v.aspectRatio).toBe("9:16")
    expect(t2v.resolution).toBeUndefined()
    // wan-i2v and its text-to-video sibling both run 5, 10 or 15 seconds.
    expect((await run("generate_video", { model: "wan-i2v", duration: 10 })).hit!.body.duration).toBe(10)
    // Both Grok ids run 6 or 10 seconds.
    const i2v = (await run("animate_image", { model: "grok", duration: 10 })).hit!.body
    expect(i2v.provider).toBe("grok-i2v")
    expect(i2v.duration).toBe(10)
  })

  it("a named twin still wins over a saved model", async () => {
    savedVideo = { model: "veo3_lite" }
    expect((await run("generate_video", { model: "happyhorse-i2v" })).hit!.body.provider).toBe("happyhorse")
    expect((await run("animate_image", { model: "happyhorse" })).hit!.body.provider).toBe("happyhorse-i2v")
  })

  it("a saved text-to-video twin runs on animate_image as its image-to-video sibling", async () => {
    savedVideo = { model: "grok" }
    const { hit } = await run("animate_image", {})
    expect(hit!.body.provider).toBe("grok-i2v")
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
  })
})

describe("a model no video lane runs is refused, naming the ones that work", () => {
  it.each(["gpt-image-2", "kling-avatar", "veo-extend", "topaz-video"])("generate_video refuses %s and sends nothing", async (model) => {
    const { result, hits } = await run("generate_video", { model })
    expect(result.isError).toBe(true)
    expect(hits).toHaveLength(0)
    const text = errorText(result)
    expect(text).toContain(`"${model}"`)
    expect(text).toContain("seedance-2-fast")
    expect(text).toContain('list_models { kind: "video", mode: "t2v" }')
    // Only models that run from a prompt alone are named.
    expect(text).not.toContain("vidu-q4")
  })

  it.each(["gpt-image-2", "kling-avatar", "veo-extend"])("animate_image refuses %s and sends nothing", async (model) => {
    const { result, hits } = await run("animate_image", { model })
    expect(result.isError).toBe(true)
    expect(hits).toHaveLength(0)
    const text = errorText(result)
    expect(text).toContain(`"${model}"`)
    expect(text).toContain("grok-i2v")
    expect(text).toContain('list_models { kind: "video", mode: "i2v" }')
  })

  it("an id the catalog does not know still falls back to the default, as the tools say", async () => {
    expect((await run("generate_video", { model: "not-a-model" })).hit!.body.provider).toBe("seedance-2-fast")
    expect((await run("animate_image", { model: "not-a-model" })).hit!.body.provider).toBe("seedance-2-fast")
  })
})

/** The credit id /v1/generate-video prices a body on (its credit guard's resolver). */
const generateVideoCreditId = (body: Record<string, unknown>) => {
  const { userId: _userId, mcp_client: _client, ...sent } = body
  return generateVideoPricing.modelResolver({ body: sent } as unknown as FastifyRequest)
}

/** The credit id /v1/text-to-video prices a body on. */
const textToVideoCreditId = (body: Record<string, unknown>) => {
  const { userId: _userId, mcp_client: _client, ...sent } = body
  return textToVideoPricing.modelResolver({ body: sent } as unknown as FastifyRequest)
}

/**
 * Grok Imagine from a prompt is priced by its length and size. Its
 * text-to-video id shares the image model's name in the model list, which
 * lists neither: the call still sends both, and renders and is charged for them.
 */
describe.each(["grok", "grok-i2v"])("generate_video from a prompt on %s", (model) => {
  it.each([
    [{ resolution: "480p" }, { resolution: "480p" }, "grok-i2v:6s:480p"],
    [{ resolution: "480p", duration: 10 }, { resolution: "480p", duration: 10 }, "grok-i2v:10s:480p"],
    [{ resolution: "1080p", duration: 10 }, { resolution: "1080p", duration: 10 }, "grok-i2v:10s:1080p"],
    [{ duration: 10 }, { duration: 10 }, "grok-i2v:10s:720p"],
    // Neither named: neither sent, and the run's own default is charged.
    [{}, {}, "grok-i2v:6s:720p"],
    // Not offered, as on every model: the nearest length, and the default size.
    [{ resolution: "4k", duration: 15 }, { duration: 10 }, "grok-i2v:10s:720p"],
  ])("%o runs and is charged as asked", async (args, sent, creditId) => {
    const { hit } = await run("generate_video", { model, ...args })
    expect(hit!.url).toBe("/v1/text-to-video")
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
    expect({ provider: hit!.body.provider, resolution: hit!.body.resolution, duration: hit!.body.duration })
      .toEqual({ provider: "grok", resolution: undefined, duration: undefined, ...sent })
    expect(textToVideoCreditId(hit!.body)).toBe(creditId)
  })

  it("a saved size and length fill in what the call leaves out, as on every model", async () => {
    savedVideo = { resolution: "480p", duration: 10 }
    expect(textToVideoCreditId((await run("generate_video", { model })).hit!.body)).toBe("grok-i2v:10s:480p")
    expect(textToVideoCreditId((await run("generate_video", { model, resolution: "720p" })).hit!.body)).toBe("grok-i2v:10s:720p")
  })

  it("animate_image is priced by the size and length it names too, up to the 720p an image run has", async () => {
    const id = async (args: Record<string, unknown>) => generateVideoCreditId((await run("animate_image", { model, ...args })).hit!.body)
    expect(await id({})).toBe("grok-i2v:6s:480p")
    expect(await id({ resolution: "720p", duration: 10 })).toBe("grok-i2v:10s:720p")
    expect(await id({ resolution: "1080p" })).toBe("grok-i2v:6s:720p")
  })
})

const takesImages = (id: string) => (VIDEO_REF_LIMITS_BY_PROVIDER[id]?.images ?? 0) > 0
const refsOf = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.nodaro.ai/uploads/ref-${i + 1}.png`)

/**
 * The reference limit used to be read on the NAMED id, before the lane was
 * chosen: `grok` takes no reference pictures, so they were dropped and the run
 * was prompt-only, though its image-to-video twin `grok-i2v` takes 7. The lane
 * is now chosen from the pictures the call carries, and the limit read on the
 * id that is sent.
 */
describe("generate_video's reference pictures run on the twin that takes them", () => {
  // Twins whose image-to-video id takes pictures and whose text-to-video id does not.
  const MOVES = VIDEO_MODE_ALIASES.filter((g) => takesImages(g.i2v) && !takesImages(g.t2v))
  const STAYS = VIDEO_MODE_ALIASES.filter((g) => !takesImages(g.i2v) && !takesImages(g.t2v))

  it("covers Grok Imagine, and the twins that take none", () => {
    expect(MOVES.map((g) => g.t2v)).toEqual(["grok"])
    expect(STAYS.map((g) => g.t2v)).toEqual(expect.arrayContaining(["wan", "wan-2.7-t2v", "happyhorse"]))
  })

  it.each(MOVES.map((g) => [g.t2v, g.i2v] as const))(
    "%s with reference images runs as %s on /v1/generate-video, with them, priced as that id",
    async (t2v, i2v) => {
      const refs = refsOf(9)
      const { result, hits, hit } = await run("generate_video", { model: t2v, reference_image_urls: refs })
      expect(result.isError).toBeUndefined()
      expect(hits).toHaveLength(1)
      expect(hit!.url).toBe("/v1/generate-video")
      expect(hit!.body.provider).toBe(i2v)
      // Capped at the twin's own limit.
      expect(hit!.body.referenceImageUrls).toEqual(refs.slice(0, VIDEO_REF_LIMITS_BY_PROVIDER[i2v]!.images))
      expect(routeRuns(hit!.url, hit!.body)).toBe(true)
      // The route prices it exactly as a call naming the twin.
      const named = (await run("generate_video", { model: i2v, reference_image_urls: refs })).hit!
      expect(named.body.provider).toBe(i2v)
      expect(generateVideoCreditId(hit!.body)).toBe(generateVideoCreditId(named.body))
      expect(generateVideoCreditId(hit!.body).startsWith(i2v)).toBe(true)
    },
  )

  it("a lone reference URL counts as a reference", async () => {
    const { hit } = await run("generate_video", { model: "grok", reference_image_urls: REF })
    expect(hit!.url).toBe("/v1/generate-video")
    expect(hit!.body.provider).toBe("grok-i2v")
    expect(hit!.body.referenceImageUrls).toEqual([REF])
  })

  it("grok with no reference is unchanged: prompt-only, on /v1/text-to-video", async () => {
    const { hit } = await run("generate_video", { model: "grok" })
    expect(hit!.url).toBe("/v1/text-to-video")
    expect(hit!.body.provider).toBe("grok")
    expect(hit!.body.referenceImageUrls).toBeUndefined()
  })

  it.each(STAYS.map((g) => g.t2v))("%s with reference images: no twin takes them, so they are dropped as before", async (t2v) => {
    const { hit } = await run("generate_video", { model: t2v, reference_image_urls: [REF] })
    expect(hit!.url).toBe("/v1/text-to-video")
    expect(hit!.body.provider).toBe(t2v)
    expect(hit!.body.referenceImageUrls).toBeUndefined()
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
  })

  it("a model that takes pictures itself keeps its lane and its own limit", async () => {
    const refs = refsOf(12)
    const { hit } = await run("generate_video", { model: "seedance-2", reference_image_urls: refs })
    expect(hit!.url).toBe("/v1/text-to-video")
    expect(hit!.body.provider).toBe("seedance-2")
    expect(hit!.body.referenceImageUrls).toEqual(refs.slice(0, VIDEO_REF_LIMITS_BY_PROVIDER["seedance-2"]!.images))
  })
})

// Kling 4.5 Preview takes up to 9 reference pictures (decided 2026-12-27).
describe("Kling 4.5 Preview's reference pictures through the tools", () => {
  const model = "kling-4-5-preview"

  it("generate_video sends them on the text lane, at the model's limit of 9", async () => {
    const refs = refsOf(12)
    const { result, hit } = await run("generate_video", { model, reference_image_urls: refs })
    expect(result.isError).toBeUndefined()
    expect(hit!.url).toBe("/v1/text-to-video")
    expect(hit!.body.provider).toBe(model)
    expect(hit!.body.referenceImageUrls).toEqual(refs.slice(0, 9))
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
  })

  it("animate_image sends them beside the start frame", async () => {
    const refs = refsOf(3)
    const { result, hit } = await run("animate_image", { model, reference_image_urls: refs })
    expect(result.isError).toBeUndefined()
    expect(hit!.url).toBe("/v1/generate-video")
    expect(hit!.body).toMatchObject({ provider: model, imageUrl: START, referenceImageUrls: refs })
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
  })
})

describe("every video generation model still reaches a lane that runs it", () => {
  it.each([...VIDEO_GEN_PROVIDERS])("%s with a reference image", async (model) => {
    // Sent with the picture exactly when the id sent takes pictures.
    const { result, hit } = await run("generate_video", { model, reference_image_urls: [REF] })
    expect(result.isError, model).toBeUndefined()
    expect(routeRuns(hit!.url, hit!.body), model).toBe(true)
    expect(hit!.body.referenceImageUrls !== undefined, model).toBe(takesImages(hit!.body.provider as string))
  })

  it.each([...VIDEO_GEN_PROVIDERS])("%s", async (model) => {
    // A prompt-only generate_video: an image-required model still reaches
    // /v1/text-to-video, whose own refusal says it needs an image.
    const t2v = await run("generate_video", { model })
    expect(t2v.result.isError, model).toBeUndefined()
    expect(t2v.hit!.url).toBe("/v1/text-to-video")
    expect(routeRuns(t2v.hit!.url, t2v.hit!.body), model).toBe(true)

    const i2v = await run("animate_image", { model })
    expect(i2v.result.isError, model).toBeUndefined()
    expect(routeRuns(i2v.hit!.url, i2v.hit!.body), model).toBe(true)
  })
})

describe("what worked before is unchanged", () => {
  it("a single-id model is sent as named on both verbs", async () => {
    for (const model of ["seedance-2", "veo3_lite", "kling-4", "wan-3"]) {
      const t2v = (await run("generate_video", { model })).hit!
      expect(t2v.url).toBe("/v1/text-to-video")
      expect(t2v.body.provider).toBe(model)
      const i2v = (await run("animate_image", { model })).hit!
      expect(i2v.url).toBe("/v1/generate-video")
      expect(i2v.body.provider).toBe(model)
    }
  })

  it("grok-i2v with a reference image keeps the image-to-video lane, as grok-i2v", async () => {
    const { hit } = await run("generate_video", { model: "grok-i2v", reference_image_urls: [REF] })
    expect(hit!.url).toBe("/v1/generate-video")
    expect(hit!.body.provider).toBe("grok-i2v")
    expect(hit!.body.referenceImageUrls).toEqual([REF])
  })

  it("a prompt-only image-required model keeps the route's own refusal", async () => {
    const { hit } = await run("generate_video", { model: "vidu-q4" })
    expect(hit!.url).toBe("/v1/text-to-video")
    expect(hit!.body.provider).toBe("vidu-q4")
  })
})

describe.each(["generate_video", "animate_image"] as const)("%s PixVerse V7", (tool) => {
  it("forwards the full prompt, Fusion inputs and explicit output settings", async () => {
    const prompt = "@hero:image1 follows @video1 to @audio1 ".padEnd(20_000, "x")
    const video = "https://cdn.nodaro.ai/uploads/move.mp4"
    const audio = "https://cdn.nodaro.ai/uploads/beat.wav"
    const { hit } = await run(tool, {
      model: "pixverse-v7", prompt, duration: 60, resolution: "2k", aspect_ratio: "16:9", sound: false,
      reference_image_urls: [REF], reference_video_urls: [video], reference_audio_urls: [audio],
    })
    expect(hit!.url).toBe(tool === "generate_video" ? "/v1/text-to-video" : "/v1/generate-video")
    expect(routeRuns(hit!.url, hit!.body)).toBe(true)
    expect(hit!.body).toMatchObject({
      provider: "pixverse-v7", prompt, duration: 60, resolution: "2k", aspectRatio: "16:9", sound: false,
      referenceImageUrls: [REF], referenceVideoUrls: [video], referenceAudioUrls: [audio],
      ...(tool === "animate_image" ? { imageUrl: START } : {}),
    })
  })

  it("refuses an extra Fusion image before the list can be truncated", async () => {
    const images = Array.from({ length: 31 }, (_, i) => `https://cdn.nodaro.ai/uploads/${i}.png`)
    const { result, hits } = await run(tool, { model: "pixverse-v7", reference_image_urls: JSON.stringify(images) })
    expect(hits).toHaveLength(0)
    expect(errorText(result)).toContain("30 reference images")
  })

  it("uses the resolved model's prompt limit before submitting a job", async () => {
    savedVideo = { model: "pixverse-v7" }
    const prompt = "x".repeat(8001)
    expect((await run(tool, { prompt })).hit!.body.prompt).toBe(prompt)
    const legacy = await run(tool, { model: "seedance-2-fast", prompt })
    expect(legacy.hits).toHaveLength(0)
    expect(errorText(legacy.result)).toContain("8000")
    expect((await run(tool, { model: "seedance-2-fast", prompt: prompt.slice(1) })).hits).toHaveLength(1)
    const kling = { model: "kling-4-5-preview", prompt: "x".repeat(30_000) }
    expect((await run(tool, kling)).hit?.body.prompt).toBe(kling.prompt)
    expect((await run(tool, { ...kling, prompt: kling.prompt + "x" })).hits).toHaveLength(0)
    const over = await run(tool, { model: "pixverse-v7", prompt: "x".repeat(20_001) })
    expect(over.result.isError).toBe(true)
    expect(over.hits).toHaveLength(0)
  })
})

it("counts structured text toward the PixVerse V7 prompt limit", async () => {
  const { result, hits } = await run("generate_video", {
    model: "pixverse-v7", prompt: "x".repeat(20_000), structured: { mood: "epic" },
  })
  expect(hits).toHaveLength(0)
  expect(errorText(result)).toContain("20000")
})

// Decided 2026-12-19: UHD and DCI are HappyWan Prime's 4K frames. Asked of any
// other model they are refused, as the routes refuse them, never fitted to
// another ratio and never sent.
describe("a named 4K frame on a model that does not list it", () => {
  it.each([
    ["generate_video", { model: "kling-4", aspect_ratio: "UHD" }],
    ["generate_video", { model: "hailuo-2.3", aspect_ratio: "DCI", image_url: START }],
    ["animate_image", { model: "kling-4", aspect_ratio: "DCI" }],
  ] as const)("%s %o is refused before anything is sent", async (tool, args) => {
    const { result, hits } = await run(tool, args)
    expect(hits).toHaveLength(0)
    expect(JSON.stringify(result)).toMatch(new RegExp(`does not render the ${args.aspect_ratio} frame`))
    expect((result as { isError?: boolean }).isError).toBe(true)
  })

  it("HappyWan Prime is sent its own frame", async () => {
    const { hits, hit } = await run("generate_video", { model: "happywan-prime", aspect_ratio: "UHD", resolution: "4k" })
    expect(hits).toHaveLength(1)
    expect(hit!.body).toMatchObject({ provider: "happywan-prime", aspectRatio: "UHD", resolution: "4k" })
  })
})
