import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { registerVerbs } from "../verbs.js"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import {
  LIP_SYNC_PROVIDERS,
  VIDEO_TO_VIDEO_PROVIDERS,
  getMaxTtsChars,
  DEFAULT_TTS_PROVIDER,
} from "@nodaro/shared/models"
import {
  VIDEO_ANALYSIS_TIER_ORDER,
  resolveVideoAnalysisModel,
} from "@nodaro/shared/llm-models"
import {
  VIDEO_ANALYSIS_DURATION_BUCKETS,
  buildVideoAnalysisCreditId,
} from "@nodaro/shared/credits"
import { newSession } from "../../session.js"
import { statedPrices } from "../../../../ee/billing/stated-prices.js"
import { _resetRegistry } from "../../tasks.js"
import type { Scope } from "../../../scopes.js"
import { buildServer, callTool, listTools, executeSession, stubRoute } from "./_helpers.js"
import { setPluginSupports } from "../../../private-plugins/supports-registry.js"
import { editPlanModeRefusalMessage } from "../../../private-plugins/edit-plan-mode-gate.js"
import { TTS_NEIGHBOUR_TEXT_MAX_CHARS } from "../../../../providers/elevenlabs/neighbour-text.js"
import { EXTEND_REFERENCE_IMAGE_PROVIDERS } from "../../../extend-recipe.js"

beforeEach(() => {
  _resetRegistry()
})

/**
 * v1.1 generation verbs.
 *
 * Tests run the SDK's tools/* request handlers in-process. Each verb gets:
 *  1. A success path that asserts `_meta.task_id` and route payload shape.
 *  2. An error path that asserts `isError: true` on a 400.
 *  3. A scope-gated path proving the verb is omitted from `tools/list` when
 *     `workflows:execute` is missing.
 *
 * The suite uses a stub fastify per test rather than a shared beforeEach so
 * each verb is independently auditable when one fails.
 */

vi.mock("../../supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
          // getUserMcpPreferences uses .single() — return empty so callers
          // fall through to catalog defaults.
          single: async () => ({ data: { mcp_preferences: {} }, error: null }),
        }),
      }),
    }),
  },
}))


function readOnlySession() {
  return newSession({
    userId: "u1",
    scopes: ["jobs:read"] as Scope[],
    clientName: "Claude",
  })
}

describe("generate_image verb", () => {
  it("composes prompt + structured fields and calls /v1/generate-image", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-123" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_image", {
      prompt: "a knight",
      model: "nano-banana-2",
      structured: { mood: "epic" },
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-123")
    expect(received.body?.prompt).toBe("a knight Mood: epic.")
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
    // Per MCP Apps spec: tool returns text + structuredContent. The iframe
    // (registered at ui://nodaro/widget/job-image via tool _meta.ui.resourceUri)
    // consumes structuredContent through the host's tool-result event.
    expect(result.content.length).toBe(1)
    expect((result.content[0] as { type: string }).type).toBe("text")
    const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent
    expect(sc?.jobId).toBe("j-123")
    expect(sc?.prompt).toBe("a knight Mood: epic.")
  })

  it("returns isError when /v1/generate-image responds 400", async () => {
    const fastify = Fastify()
    fastify.post("/v1/generate-image", async (_req, reply) => reply.status(400).send({ error: "bad" }))
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_image", { prompt: "test" })
    expect(result.isError).toBe(true)
  })

  // Regression: reference_image_urls used to be missing from the schema
  // entirely — the SDK's z.object() stripped the unknown key, the job ran
  // as plain t2i, and the user's reference was silently ignored.
  it("forwards reference_image_urls to the route and reports the count in the response text", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-ref" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_image", {
      prompt: "same woman, full body",
      model: "nano-banana-pro",
      reference_image_urls: ["https://cdn.nodaro.ai/uploads/images/ref-1.png"],
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.referenceImageUrls).toEqual([
      "https://cdn.nodaro.ai/uploads/images/ref-1.png",
    ])
    expect((result.content[0] as { text: string }).text).toContain("1 reference image")
  })

  it("coerces a JSON-stringified reference_image_urls (client serialization slip) into an array", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-ref2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_image", {
      prompt: "same woman, full body",
      reference_image_urls: "[\"https://cdn.nodaro.ai/uploads/images/ref-1.png\"]",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.referenceImageUrls).toEqual([
      "https://cdn.nodaro.ai/uploads/images/ref-1.png",
    ])
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("generate_image")
  })

  it("sends palette_id / moodboard_id as the route's palette / moodboard direction ids", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-pal" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_image", {
      prompt: "a cabin",
      palette_id: "0f9e8d7c-6b5a-4c3d-9e2f-1a2b3c4d5e6f",
      moodboard_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.direction).toEqual({
      colorLook: "palette:0f9e8d7c-6b5a-4c3d-9e2f-1a2b3c4d5e6f",
      style: "moodboard:1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    })
  })

  it("tells the model when the route left some of a moodboard's images out", async () => {
    const { fastify } = stubRoute("POST", "/v1/generate-image", {
      jobId: "j-warn",
      warnings: [{ code: "moodboard_images_not_sent", message: "3 of the 10 images of moodboard \"Nordic\" were not sent as style references." }],
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_image", { prompt: "a cabin", moodboard_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" })
    expect(result.isError).toBeUndefined()
    expect(result.content).toHaveLength(1)
    expect((result.content[0] as { text: string }).text).toContain("Note: 3 of the 10 images of moodboard")
  })

  it("sends no direction when neither is given (the body is unchanged)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-nodir" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "generate_image", { prompt: "a cabin" })
    expect(received.body).not.toHaveProperty("direction")
  })

  it("refuses a palette_id that is not an id, before calling the route", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-bad" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_image", { prompt: "a cabin", palette_id: "warm" })
      .catch(() => ({ isError: true as const }))
    expect(result.isError).toBe(true)
    expect(received.body).toBeUndefined()
  })
})

describe("the image verbs' output format", () => {
  it("generate_image, modify_image and image_to_image hand the format and its levers to the route", async () => {
    const gen = stubRoute("POST", "/v1/generate-image", { jobId: "j-gif" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: gen.fastify })
    await callTool(server, "generate_image", { prompt: "a flag", model: "gpt-image-2-6-flare", output_format: "GIF", gif_frames: 12, gif_frame_duration_ms: 250 })
    expect(gen.received.body).toMatchObject({ outputFormat: "gif", gifFrames: 12, gifFrameDurationMs: 250 })

    const mod = stubRoute("POST", "/v1/image-to-image", { jobId: "j-svg" })
    const server2 = buildServer()
    registerVerbs({ server: server2, session: executeSession(), fastify: mod.fastify })
    await callTool(server2, "modify_image", { prompt: "as a logo", image_url: "https://example.com/a.png", model: "gpt-image-2-6-flare-i2i", output_format: "svg", svg_level: "max" })
    expect(mod.received.body).toMatchObject({ outputFormat: "svg", svgLevel: "max" })
    await callTool(server2, "image_to_image", { prompt: "as a photo", image_url: "https://example.com/a.png", model: "gpt-image-2-6-flare-i2i", output_format: "jpg" })
    expect(mod.received.body).toMatchObject({ outputFormat: "jpeg" })
    expect(mod.received.body).not.toHaveProperty("svgLevel")
  })

  it("no format named sends none (a PNG, as before)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-png" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "generate_image", { prompt: "a flag", model: "gpt-image-2-6-flare", gif_frames: 12 })
    expect(received.body).not.toHaveProperty("outputFormat")
    expect(received.body).not.toHaveProperty("gifFrames")
  })
})

describe("modify_image verb", () => {
  it("calls /v1/image-to-image with image_url + composed prompt", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/image-to-image", { jobId: "j-mi" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "modify_image", {
      prompt: "make it dark",
      image_url: "https://example.com/a.png",
      model: "flux-i2i",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-mi")
    expect(received.body?.imageUrl).toBe("https://example.com/a.png")
    expect(received.body?.provider).toBe("flux-i2i")
  })

  it("returns isError when neither image_url nor image_asset_id is provided", async () => {
    const { fastify } = stubRoute("POST", "/v1/image-to-image", { jobId: "j-mi" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_image", { prompt: "x" })
    expect(result.isError).toBe(true)
  })

  // "auto" keeps the source photo's shape. The route resolves it against the
  // image — natively, or to the model's nearest listed ratio — so the verb must
  // hand it on instead of snapping it to a fixed ratio first.
  it("passes aspect_ratio 'auto' through to the route, on any model", async () => {
    for (const model of ["seedream-5-pro-i2i", "nano-banana-edit", "gpt-image-2-i2i"]) {
      const { fastify, received } = stubRoute("POST", "/v1/image-to-image", { jobId: "j-mi" })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      await callTool(server, "modify_image", { prompt: "make it dusk", image_url: "https://example.com/a.png", model, aspect_ratio: "auto" })
      expect(received.body?.aspectRatio, model).toBe("auto")
    }
  })

  it("still snaps any other ratio the model does not list", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/image-to-image", { jobId: "j-mi" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "modify_image", { prompt: "make it dusk", image_url: "https://example.com/a.png", model: "seedream-5-pro-i2i", aspect_ratio: "4:5" })
    expect(received.body?.aspectRatio).toBe("3:4")
  })

  // The route resolves "auto" against the photo the call sends (natively, or
  // to the model's nearest listed ratio), so a call carrying one hands "auto"
  // on rather than fixing a ratio first; a call with no photo snaps it here
  // exactly as before.
  const photoCalls: ReadonlyArray<[string, Record<string, unknown>]> = [
    ["reference_image_urls", { reference_image_urls: ["https://example.com/a.png"] }],
    ["base_image_url", { base_image_url: "https://example.com/base.png" }],
    [
      "connected_references",
      { connected_references: [{ id: "r1", defaultName: "Image 1", source: "wired-image", url: "https://example.com/c.png" }] },
    ],
  ]
  for (const [photo, extra] of photoCalls) {
    it(`generate_image passes aspect_ratio 'auto' through to the route with ${photo}, on any model`, async () => {
      for (const model of ["seedream-5-pro", "nano-banana-pro", "gpt-image-2"]) {
        const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-gi" })
        const server = buildServer()
        registerVerbs({ server, session: executeSession(), fastify })
        await callTool(server, "generate_image", { prompt: "a lighthouse", model, aspect_ratio: "auto", ...extra })
        expect(received.body?.aspectRatio, model).toBe("auto")
      }
    })
  }

  it("generate_image with 'auto' and no photo sends exactly what it sent before", async () => {
    // Seedream lists 1:1 first, so the tool's own 16:9 fallback is what tells
    // "as before" apart from the route's no-photo answer.
    expect(MODEL_CATALOG["seedream-5-pro"]?.aspectRatios?.[0]).not.toBe("16:9")
    for (const [model, sent] of [["seedream-5-pro", "16:9"], ["gpt-image-2", "auto"]] as const) {
      const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-gi" })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      await callTool(server, "generate_image", { prompt: "a lighthouse", model, aspect_ratio: "auto" })
      expect(received.body?.aspectRatio, model).toBe(sent)
    }
  })

  it("generate_image still snaps any other ratio the model does not list", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-gi" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "generate_image", { prompt: "a lighthouse", model: "seedream-5-pro", aspect_ratio: "4:5" })
    expect(received.body?.aspectRatio).toBe("3:4")
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("modify_image")
  })
})

describe("generate_video verb", () => {
  it("calls /v1/text-to-video with snake_case → camelCase translation", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-tv" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_video", {
      prompt: "a sunset",
      model: "veo3_lite",
      aspect_ratio: "16:9",
      sound: true,
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-tv")
    expect(received.body?.aspectRatio).toBe("16:9")
    expect(received.body?.provider).toBe("veo3_lite")
  })

  // Surface guard (C1): Seedance 2's full tier supports `resolution: "4k"` and
  // `aspect_ratio: "adaptive"`. The tool's `resolution`/`aspect_ratio` are
  // permissive `z.string()` and `normalizeVideoInput` passes valid values
  // through untouched, so both must reach the /v1/text-to-video body verbatim.
  // Pins this so a future enum-tightening on the MCP layer can't silently drop
  // 4k / adaptive before they reach the route.
  it("forwards resolution=4k + aspect_ratio=adaptive unaltered for seedance-2", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-sd2-4k" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_video", {
      prompt: "a city skyline at dusk",
      model: "seedance-2",
      resolution: "4k",
      aspect_ratio: "adaptive",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.provider).toBe("seedance-2")
    expect(received.body?.resolution).toBe("4k")
    expect(received.body?.aspectRatio).toBe("adaptive")
  })

  // reference_task_type is forwarded as the public field; the route resolves it.
  const SEEDANCE_REF_CALL = {
    prompt: "make it black and white",
    model: "seedance-2-5",
    resolution: "480p",
    reference_video_urls: ["https://a/v.mp4"],
  }

  it("dispatches reference_task_type as referenceTaskType", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-task" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_video", { ...SEEDANCE_REF_CALL, reference_task_type: "edit" })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({ provider: "seedance-2-5", referenceTaskType: "edit", referenceVideoUrls: ["https://a/v.mp4"] })
  })

  it("without reference_task_type the dispatched body is unchanged", async () => {
    const plain = stubRoute("POST", "/v1/text-to-video", { jobId: "j-plain" })
    const plainServer = buildServer()
    registerVerbs({ server: plainServer, session: executeSession(), fastify: plain.fastify })
    await callTool(plainServer, "generate_video", SEEDANCE_REF_CALL)
    expect(plain.received.body).not.toHaveProperty("referenceTaskType")

    const auto = stubRoute("POST", "/v1/text-to-video", { jobId: "j-auto" })
    const autoServer = buildServer()
    registerVerbs({ server: autoServer, session: executeSession(), fastify: auto.fastify })
    await callTool(autoServer, "generate_video", { ...SEEDANCE_REF_CALL, reference_task_type: "auto" })
    // "auto" is forwarded as asked; the route declares nothing for it.
    const { referenceTaskType, ...autoRest } = auto.received.body as Record<string, unknown>
    expect(referenceTaskType).toBe("auto")
    expect(autoRest).toStrictEqual(plain.received.body)
  })

  it("lists reference_task_type with its four values", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const tool = (await listTools(server)).find((t) => t.name === "generate_video")
    const prop = (tool?.inputSchema as { properties?: Record<string, { enum?: string[] }> })?.properties?.reference_task_type
    expect(prop?.enum).toEqual(["auto", "reference", "edit", "extend"])
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("generate_video")
  })
})

describe("animate_image verb", () => {
  it("calls /v1/generate-video for image-to-video", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-video", { jobId: "j-ai" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "animate_image", {
      prompt: "drift forward",
      image_url: "https://example.com/x.jpg",
      model: "kling-turbo",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-ai")
    expect(received.body?.imageUrl).toBe("https://example.com/x.jpg")
  })

  it("returns isError on missing image", async () => {
    const { fastify } = stubRoute("POST", "/v1/generate-video", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "animate_image", { prompt: "x" })
    expect(result.isError).toBe(true)
  })

  it("forwards reference_audio_urls when provider is seedance-2", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-video", { jobId: "j-sd2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "animate_image", {
      image_url: "https://x/y.png",
      model: "seedance-2",
      reference_audio_urls: ["https://cdn/x.mp3"],
    })
    expect(received.body?.referenceAudioUrls).toEqual(["https://cdn/x.mp3"])
    expect(received.body?.provider).toBe("seedance-2")
  })

  it("drops reference_audio_urls when provider is veo3 (silent ignore)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-video", { jobId: "j-veo" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "animate_image", {
      image_url: "https://x/y.png",
      model: "veo3_lite",
      reference_audio_urls: ["https://cdn/x.mp3"],
    })
    expect(received.body?.referenceAudioUrls).toBeUndefined()
  })

  it("rejects reference_video_urls + end_frame_url combination with isError", async () => {
    const { fastify } = stubRoute("POST", "/v1/generate-video", { jobId: "j-conflict" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "animate_image", {
      image_url: "https://x/y.png",
      end_frame_url: "https://x/end.png",
      model: "seedance-2",
      reference_video_urls: ["https://cdn/v.mp4"],
    })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/cannot be combined/)
  })
})

describe("extend_video verb", () => {
  it("calls /v1/extend-video with task_id", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "extend_video", {
      prompt: "more",
      task_id: "k-1",
      model: "grok-extend",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-ex")
    expect(received.body?.taskId).toBe("k-1")
    expect(received.body?.provider).toBe("grok-extend")
  })

  it("still accepts the deprecated kie_task_id", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "extend_video", { prompt: "more", kie_task_id: "k-1", model: "grok-extend" })

    expect(result.isError).toBeUndefined()
    expect(received.body?.taskId).toBe("k-1")
  })

  it("names the neutral task_id when it is missing", async () => {
    const { fastify } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "extend_video", { prompt: "more", model: "grok-extend" })

    expect(result.isError).toBe(true)
    const text = (result.content[0] as { text: string }).text
    expect(text).toMatch(/task_id/)
    expect(text).not.toMatch(/kie/i)
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("extend_video")
  })

  const EXTEND_SOURCE = "https://media.nodaro.ai/videos/11111111-2222-3333-4444-555555555555.mp4"

  it("extend_video offers seedance-2-5-extend and seedance-2-0-extend and accepts the retired id", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "extend_video")!
    const schema = tool.inputSchema as { required?: string[]; properties: Record<string, { enum?: unknown[]; minimum?: number; maximum?: number }> }
    const properties = schema.properties
    // Every Extend Video provider but LTX 2.3 Pro, which this tool does not offer, and Runway Extend, which the
    // catalog hides from the docs (`docsHidden`); still a required argument.
    expect(properties.model.enum).toEqual(["veo-extend", "seedance-2-5-extend", "seedance-2-5-flash-extend", "seedance-2-6-flash-extend", "seedance-2-0-extend", "kling-4-extend", "gemini-omni-flash-1-2-extend", "happywan-extend", "happywan-prime-extend", "muse-video-2-extend", "pixverse-v6-extend", "grok-extend"])
    expect(schema.required).toEqual(expect.arrayContaining(["prompt", "model"]))
    // The retired id is accepted, never offered or named.
    expect(JSON.stringify(tool)).not.toContain("seedance-2-extend")
    // Seconds to add: the URL models' windows, 4–30 on Seedance 2.5, 4–15 on Seedance 2.0, 3–30 on Kling 4, 2–45 on HappyWan, 1–15 on PixVerse V6.
    expect([properties.duration.minimum, properties.duration.maximum]).toEqual([1, 45])
    expect(tool.description).toContain("seedance-2-5-extend")
    expect(tool.description).toContain("seedance-2-0-extend")
    expect(tool.description).toContain("seedance-2-5-flash-extend")
    // The resolutions the route takes, ascending: 4k last, then Seedance 2.5 Extend's other 4K spellings (decided 2026-11-27).
    expect(properties.resolution.enum).toEqual(["360p", "480p", "540p", "720p", "1080p", "4k", "2160p", "uhd"])
    // Gemini Omni Flash 1.2 (decided 2026-11-17): named, with the two shapes it takes.
    expect(tool.description).toContain("gemini-omni-flash-1-2-extend continues only a 16:9 or 9:16 video")

    for (const [model, provider] of [
      ["seedance-2-extend", "seedance-2-5-extend"],
      ["seedance-2-5-extend", "seedance-2-5-extend"],
      ["seedance-2-0-extend", "seedance-2-0-extend"],
      ["seedance-2-5-flash-extend", "seedance-2-5-flash-extend"],
      ["happywan-extend", "happywan-extend"],
      ["happywan-prime-extend", "happywan-prime-extend"],
      ["muse-video-2-extend", "muse-video-2-extend"],
    ] as const) {
      const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
      const calling = buildServer()
      registerVerbs({ server: calling, session: executeSession(), fastify })
      const result = await callTool(calling, "extend_video", { prompt: "the car drives off", model, video_url: EXTEND_SOURCE, duration: 12 })
      expect(result.isError).toBeUndefined()
      expect(received.body).toMatchObject({ provider, videoUrl: EXTEND_SOURCE, duration: 12, prompt: "the car drives off" })
    }
  })

  // Each lever names the providers it applies to by the rule the route
  // enforces: reference images are Seedance's (the route refuses them on any
  // other provider), the sound switch Seedance's, HappyWan's and PixVerse V6's
  // (Kling 4's sound is always on), the resolutions each model's own.
  it("extend_video's levers name exactly the providers each applies to", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "extend_video")!
    const properties = (tool.inputSchema as { properties: Record<string, { description?: string }> }).properties
    const seedance = EXTEND_REFERENCE_IMAGE_PROVIDERS.join(" / ")
    expect(seedance).toBe("seedance-2-5-extend / seedance-2-5-flash-extend / seedance-2-6-flash-extend / seedance-2-0-extend")
    expect(properties.reference_image_urls.description).toContain(`(${seedance} only`)
    expect(properties.reference_image_urls.description).not.toContain("kling-4-extend")
    expect(properties.generate_audio.description).toContain(`(${seedance} / happywan-extend / happywan-prime-extend / pixverse-v6-extend only`)
    expect(properties.generate_audio.description).not.toContain("kling-4-extend")
    // Seedance 2.5 Extend also renders 4k on a 4K source (decided 2026-11-25), and so
    // does HappyWan Prime Extend (decided 2026-12-19).
    expect(properties.resolution.description).toContain("seedance-2-5-extend / happywan-prime-extend: 480p, 720p, 1080p or 4k")
    expect(properties.resolution.description).toContain("seedance-2-0-extend / happywan-extend: 480p, 720p or 1080p")
    expect(properties.resolution.description).toContain("seedance-2-5-flash-extend: 480p or 720p")
    expect(properties.duration.description).toContain("seedance-2-5-flash-extend / seedance-2-6-flash-extend 4–30 seconds (default 8)")
    // Seedance 2.6 Flash Extend (served only by a route, decided 2026-12-21): 720p or 1080p.
    expect(properties.resolution.description).toContain("seedance-2-6-flash-extend / kling-4-extend: 720p or 1080p")
    // Muse Video 2.0 Extend (decided 2026-12-20): 720p only, 4–30 s, sound always on.
    expect(properties.resolution.description).toContain("muse-video-2-extend: 720p")
    expect(properties.generate_audio.description).not.toContain("muse-video-2-extend")
    expect(properties.duration.description).toContain("kling-4-extend 3–30 seconds (default 5)")
    expect(properties.video_url.description).toContain("kling-4-extend")
  })

  // PixVerse V6: any video by URL, 1–15 s at 360p / 540p / 720p / 1080p, a
  // sound switch, no reference images.
  it("extend_video's levers name PixVerse V6 where they apply, and only there", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "extend_video")!
    const properties = (tool.inputSchema as { properties: Record<string, { description?: string }> }).properties
    expect(tool.description).toContain("pixverse-v6-extend")
    expect(properties.video_url.description).toContain("pixverse-v6-extend")
    expect(properties.video_asset_id.description).toContain("pixverse-v6-extend")
    expect(properties.duration.description).toContain("pixverse-v6-extend 1–15 seconds (default 5)")
    expect(properties.resolution.description).toContain("pixverse-v6-extend: 360p, 540p, 720p or 1080p")
    expect(properties.generate_audio.description).toContain("pixverse-v6-extend")
    expect(properties.reference_image_urls.description).not.toContain("pixverse-v6-extend")
    expect(properties.task_id.description).not.toContain("pixverse-v6-extend")
  })

  it("extend_video runs PixVerse V6 on the video by URL, with its sound switch", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extend_video", {
      prompt: "the stall keeper waves", model: "pixverse-v6-extend", video_url: EXTEND_SOURCE, duration: 5, resolution: "540p", generate_audio: false,
    })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({
      provider: "pixverse-v6-extend", videoUrl: EXTEND_SOURCE, duration: 5, resolution: "540p", generateAudio: false, prompt: "the stall keeper waves",
    })
  })

  it("extend_video runs Kling 4 on the video by URL", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extend_video", { prompt: "the car drives off", model: "kling-4-extend", video_url: EXTEND_SOURCE, duration: 8, resolution: "1080p" })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({ provider: "kling-4-extend", videoUrl: EXTEND_SOURCE, duration: 8, resolution: "1080p", prompt: "the car drives off" })
  })

  // Grok: a Grok Imagine video made here, by its task id (as VEO's), 6 or 10 s,
  // at that video's resolution (no resolution lever), no sound switch, no references.
  it("extend_video's levers name Grok where they apply, and only there", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "extend_video")!
    const properties = (tool.inputSchema as { properties: Record<string, { description?: string }> }).properties
    expect(tool.description).toContain("grok-extend")
    expect(properties.task_id.description).toContain("grok-extend")
    expect(properties.duration.description).toContain("grok-extend 6 or 10 seconds (default 6)")
    expect(properties.video_url.description).not.toContain("grok-extend")
    expect(properties.video_asset_id.description).not.toContain("grok-extend")
    expect(properties.resolution.description).not.toContain("grok-extend")
    expect(properties.generate_audio.description).not.toContain("grok-extend")
    expect(properties.reference_image_urls.description).not.toContain("grok-extend")
  })

  it("extend_video runs Grok on the prior Grok task, with the seconds it adds and never a resolution", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extend_video", { prompt: "the fox runs on", model: "grok-extend", task_id: "grok-task-1", duration: 10, resolution: "480p" })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({ provider: "grok-extend", taskId: "grok-task-1", duration: 10, prompt: "the fox runs on" })
    expect(received.body).not.toHaveProperty("resolution")
    expect(received.body).not.toHaveProperty("videoUrl")
  })

  it("a Grok extend with no task names the task_id it needs, and sends nothing", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extend_video", { prompt: "more", model: "grok-extend", video_url: EXTEND_SOURCE })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toBe("grok-extend requires task_id from the prior video generation job (its output providerTaskId)")
    expect(received.body).toBeUndefined()
  })

  it("a model the catalog hides from the docs is neither offered nor named, and its lever is gone", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tools = await listTools(server)
    const extend = JSON.stringify(tools.find((t) => t.name === "extend_video"))
    const modify = JSON.stringify(tools.find((t) => t.name === "modify_video"))
    expect(extend).not.toContain("runway")
    expect(modify).not.toContain("runway")
    expect(modify).not.toContain("Runway")
  })

  it("a call naming a model the catalog hides from the docs is refused, and sends nothing", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extend_video", { prompt: "more", model: "runway-extend", task_id: "k-1" })
    expect(result.isError).toBe(true)
    expect(received.body).toBeUndefined()
  })

  it("VEO Extend runs on its prior task with no tier lever (Lite is its one tier) and is sent no length (it adds its own)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const tool = (await listTools(server)).find((t) => t.name === "extend_video")!
    expect(tool.description).toContain("veo-extend continues a VEO 3.1 video you made here, on VEO 3.1 Lite")
    expect(JSON.stringify(tool)).not.toContain("veo_quality")
    const result = await callTool(server, "extend_video", { prompt: "more", model: "veo-extend", task_id: "k-1", duration: 10, seed: 12345 })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({ provider: "veo-extend", taskId: "k-1", prompt: "more", seeds: 12345 })
    expect(received.body).not.toHaveProperty("duration")
    expect(received.body).not.toHaveProperty("model")
  })

  it("a Seedance extend with no source names the video it needs, and sends nothing", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extend_video", { prompt: "more", model: "seedance-2-0-extend" })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toBe("seedance-2-0-extend requires video_url or video_asset_id")
    expect(received.body).toBeUndefined()
  })
})

describe("combine_videos verb", () => {
  it("calls /v1/combine-videos with array of urls", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/combine-videos", { jobId: "j-cv" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "combine_videos", {
      videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }],
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-cv")
    expect(Array.isArray(received.body?.videoUrls)).toBe(true)
    expect((received.body?.videoUrls as string[]).length).toBe(2)
  })

  it.each([
    ["probe_timeout", "Timed out reading clip 2 of 2 — run it again."],
    ["source_unreachable", "Could not reach clip 1 of 2 — run it again."],
    ["probe_unavailable", "Could not read clip 1 of 2 just now — run it again."],
  ])("a retryable 503 %s from the measure reaches the agent as its own message, never 'model not available'", async (code, message) => {
    const fastify = Fastify()
    fastify.post("/v1/combine-videos", async (_req, reply) => reply.status(503).send({ error: { code, message } }))
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "combine_videos", { videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }] })

    expect(result.isError).toBe(true)
    const text = JSON.stringify(result.content)
    expect(text).toContain(`${message} [${code}]`)
    expect(text).not.toContain("not available")
  })

  it("any other 503 still reads as 'not available', never forwarding its message", async () => {
    const fastify = Fastify()
    fastify.post("/v1/combine-videos", async (_req, reply) => reply.status(503).send({ error: { code: "provider_down", message: "internal: upstream 10.0.0.5 refused" } }))
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const text = JSON.stringify((await callTool(server, "combine_videos", { videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }] })).content)
    expect(text).toContain("this model is not available right now. [provider_down]")
    expect(text).not.toContain("10.0.0.5")
  })

  it("more than 100 videos is refused before any asset id is looked up or the route is called", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/combine-videos", { jobId: "j-cv-over" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "combine_videos", {
      videos: Array.from({ length: 101 }, (_, i) => ({ asset_id: `job-${i}` })),
    })

    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain("Combine Videos joins at most 100 clips; this run has 101.")
    expect(received.body).toBeUndefined()
  })

  it("forwards trim_start_frames / trim_end_frames as trimStartFrames / trimEndFrames", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/combine-videos", { jobId: "j-cv-trim" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "combine_videos", {
      videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }],
      trim_start_frames: 1,
      trim_end_frames: 2,
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.trimStartFrames).toBe(1)
    expect(received.body?.trimEndFrames).toBe(2)
  })

  it("forwards an explicit 0 trim (0 is a real value, not 'unset')", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/combine-videos", { jobId: "j-cv-zero" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "combine_videos", {
      videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }],
      trim_start_frames: 0,
      trim_end_frames: 0,
    })

    expect(received.body?.trimStartFrames).toBe(0)
    expect(received.body?.trimEndFrames).toBe(0)
  })

  it("omits the trim fields when not given, so the route default stays in force", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/combine-videos", { jobId: "j-cv-omit" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "combine_videos", {
      videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }],
    })

    expect(received.body).not.toHaveProperty("trimStartFrames")
    expect(received.body).not.toHaveProperty("trimEndFrames")
  })

  it("rejects an out-of-range trim (route bounds: integer 0..120)", async () => {
    const { fastify } = stubRoute("POST", "/v1/combine-videos", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    for (const bad of [{ trim_start_frames: 121 }, { trim_end_frames: -1 }, { trim_end_frames: 1.5 }]) {
      const result = await callTool(server, "combine_videos", {
        videos: [{ url: "https://a/v1.mp4" }, { url: "https://a/v2.mp4" }],
        ...bad,
      })
      expect(result.isError).toBe(true)
    }
  })

  it("returns isError if a video item lacks url and asset_id", async () => {
    const { fastify } = stubRoute("POST", "/v1/combine-videos", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "combine_videos", {
      videos: [{ url: "https://a/v.mp4" }, {}],
    })
    expect(result.isError).toBe(true)
  })
})

describe("add_captions verb", () => {
  it("calls /v1/add-captions with video_url + text", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/add-captions", { jobId: "j-ac" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "add_captions", {
      video_url: "https://a/v.mp4",
      text: "Hello",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-ac")
    expect(received.body?.videoUrl).toBe("https://a/v.mp4")
    expect(received.body?.text).toBe("Hello")
  })

  it("returns isError if no video supplied", async () => {
    const { fastify } = stubRoute("POST", "/v1/add-captions", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "add_captions", { text: "x" })
    expect(result.isError).toBe(true)
  })
})

describe("extract_frame verb", () => {
  it("calls /v1/extract-frame with mode='timestamp'", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extract-frame", { jobId: "j-ef" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "extract_frame", {
      video_url: "https://a/v.mp4",
      mode: "timestamp",
      time_seconds: 12.5,
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-ef")
    expect(received.body?.timestamp).toBe(12.5)
    expect(received.body?.mode).toBe("timestamp")
  })

  it("returns isError without video", async () => {
    const { fastify } = stubRoute("POST", "/v1/extract-frame", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extract_frame", { mode: "first" })
    expect(result.isError).toBe(true)
  })
})

describe("lip_sync verb", () => {
  it("calls /v1/lip-sync with image + audio", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/lip-sync", { jobId: "j-ls" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "lip_sync", {
      image_url: "https://example.com/face.jpg",
      audio_url: "https://example.com/voice.mp3",
      model: "kling-avatar-pro",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-ls")
    expect(received.body?.imageUrl).toBe("https://example.com/face.jpg")
    expect(received.body?.audioUrl).toBe("https://example.com/voice.mp3")
    expect(received.body?.provider).toBe("kling-avatar-pro")
  })

  it("defaults provider to kling-avatar", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/lip-sync", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "lip_sync", {
      image_url: "https://a/face.jpg",
      audio_url: "https://a/v.mp3",
    })
    expect(received.body?.provider).toBe("kling-avatar")
  })

  it("forwards LongCat performance direction, 480p and seed zero without a client duration", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/lip-sync", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const prompt = "a".repeat(2000)
    const result = await callTool(server, "lip_sync", {
      model: "longcat-avatar-1-6", image_url: "https://a/face.jpg", audio_url: "https://a/v.mp3",
      resolution: "480p", seed: 0, audio_duration_sec: 1, prompt,
    })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({ provider: "longcat-avatar-1-6", resolution: "480p", seed: 0, prompt })
    expect(received.body).not.toHaveProperty("audioDurationSec")
  })

  // The route measures the audio of every model priced by its length (decided
  // 2026-11-13): the tool never sends a length, even one it was given.
  it.each([
    ["heygen-lipsync-precision", { video_url: "https://a/clip.mp4" }],
    ["kling-avatar", { image_url: "https://a/face.jpg" }],
    ["omnihuman-2-0", { image_url: "https://a/face.jpg" }],
    ["infinitalk", { image_url: "https://a/face.jpg" }],
  ] as const)("%s: audio_duration_sec is accepted and never sent on", async (model, face) => {
    const { fastify, received } = stubRoute("POST", "/v1/lip-sync", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "lip_sync", { ...face, audio_url: "https://a/v.mp3", model, audio_duration_sec: 1 })
    expect(result.isError).toBeUndefined()
    expect(received.body?.provider).toBe(model)
    expect(received.body).not.toHaveProperty("audioDurationSec")
  })

  it("returns isError without face source", async () => {
    const { fastify } = stubRoute("POST", "/v1/lip-sync", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "lip_sync", {
      audio_url: "https://a/v.mp3",
    })
    expect(result.isError).toBe(true)
  })

  it("returns isError without audio", async () => {
    const { fastify } = stubRoute("POST", "/v1/lip-sync", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "lip_sync", {
      image_url: "https://a/face.jpg",
    })
    expect(result.isError).toBe(true)
  })
})

describe("Suno models and generation modes", () => {
  it("forwards a selected speech model with script controls", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno-speech", { jobId: "j-speech" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "suno_speech", {
      model: "V6_1_WILD", mode: "script", script: "Hello", variety: 0, background_music: false,
    })
    expect(result.isError).toBeFalsy()
    expect(received.body).toMatchObject({
      model: "V6_1_WILD", mode: "script", script: "Hello", variety: 0, backgroundMusic: false,
    })
  })

  it("infers Custom Mode for Max music with lyrics", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-max" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_music", {
      model: "suno-v6_1", max_mode: true, prompt: "jazz", lyrics: "Good morning",
    })
    expect(result.isError).toBeFalsy()
    expect(received.body).toMatchObject({ model: "V6_1", maxMode: true, customMode: true, lyrics: "Good morning" })
  })

  it.each([
    ["generate_music", "suno-v6_1_wild"],
    ["suno_generate", "V6_1_WILD"],
  ])("%s forwards a MIDI reference without requiring a prompt", async (tool, model) => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-midi" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const midiUrl = "https://cdn.example.com/melody.mid"
    const result = await callTool(server, tool, { model, midi_url: midiUrl })
    expect(result.isError).toBeFalsy()
    expect(received.body).toMatchObject({ model: "V6_1_WILD", midiUrl, prompt: "" })
  })
})

describe("generate_music verb", () => {
  it("dispatches model=minimax to /v1/generate-music", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-music", { jobId: "j-gm" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_music", {
      prompt: "lofi beat",
      model: "minimax",
      duration: 20,
      instrumental: true,
      reference_audio_url: "https://cdn.nodaro.ai/audio/ref.mp3",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-gm")
    expect(received.body?.provider).toBe("minimax")
    expect(received.body?.duration).toBe(20)
    // MiniMax Music follows a reference track — the route refuses a run without one.
    expect(received.body?.referenceAudioUrl).toBe("https://cdn.nodaro.ai/audio/ref.mp3")
  })

  it("dispatches model=suno-v5 to /v1/suno/generate with model=V5", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-suno" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_music", {
      prompt: "uplifting indie pop",
      model: "suno-v5",
      lyrics: "verse one",
      genre: "indie pop",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.model).toBe("V5")
    expect(received.body?.lyrics).toBe("verse one")
    expect(received.body?.style).toBe("indie pop")
    // WORDS TO SING ⇒ CUSTOM MODE (2026-08-19): lyrics only reach Suno there
    // (in description mode the model invents its own words and `duration` is
    // ignored), and custom mode requires a title — defaulted when absent.
    expect(received.body?.customMode).toBe(true)
    expect(received.body?.title).toBe("Untitled")
  })

  it("lyrics + title + duration ride custom mode; duration is raised to the route's 10s floor", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-custom" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "generate_music", {
      prompt: "acoustic world-jazz, upright bass, hand percussion",
      model: "suno-v5-5",
      lyrics: "[Intro]\nPa ra pa pa pri pa",
      title: "Studio Session",
      duration: 6,
    })

    expect(received.body?.customMode).toBe(true)
    expect(received.body?.title).toBe("Studio Session")
    expect(received.body?.duration).toBe(10)
    // No genre/mood given → the prompt itself is the style (custom mode requires one).
    expect(received.body?.style).toBe("acoustic world-jazz, upright bass, hand percussion")
  })

  /**
   * INSTRUMENTAL + A LENGTH OR A TITLE ⇒ CUSTOM MODE (2026-08-20). Description
   * mode drops `duration`, so a 22-second score request returned 142 seconds.
   * There is no voice on an instrumental track, so no lyrics ride and nothing
   * can be sung by accident.
   */
  it("an INSTRUMENTAL request with a duration goes custom — the length is the whole reason — and never carries lyrics", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-inst" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "generate_music", { prompt: "solo piano, sparse", model: "suno-v5-5", lyrics: "[Verse]\nignored", instrumental: true, duration: 22 })

    expect(received.body?.customMode).toBe(true)
    expect(received.body?.duration).toBe(22)
    expect(received.body?.title).toBe("Untitled")
    expect(received.body?.style).toBe("solo piano, sparse")
    expect(received.body?.lyrics).toBeUndefined()
  })

  it("a plain instrumental request — no title, no duration — is unchanged: description mode", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-plain" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "generate_music", { prompt: "ambient drone", model: "suno-v5-5", instrumental: true })

    expect(received.body?.customMode).toBeUndefined()
    expect(received.body?.title).toBeUndefined()
  })

  it("no lyrics: description mode as before, and a caller-supplied title still rides", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-desc" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "generate_music", { prompt: "lofi beat", model: "suno-v5-5", title: "Night Study" })

    expect(received.body?.customMode).toBeUndefined()
    expect(received.body?.title).toBe("Night Study")
  })

  it("dispatches model=suno (v4) to /v1/suno/generate with model=V4", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/generate", { jobId: "j-suno-v4" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    await callTool(server, "generate_music", { prompt: "ambient", model: "suno" })
    expect(received.body?.model).toBe("V4")
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("generate_music")
  })
})

describe("generate_speech verb", () => {
  it("calls /v1/text-to-speech with translated keys", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-speech", { jobId: "j-tts" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_speech", {
      text: "Hello world",
      voice_id: "alice",
      similarity_boost: 0.5,
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-tts")
    expect(received.body?.voice).toBe("alice")
    expect(received.body?.similarityBoost).toBe(0.5)
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("generate_speech")
  })

  it("maps previous_text / next_text to the route's previousText / nextText", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-speech", { jobId: "j-tts-2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_speech", { text: "Middle.", previous_text: "Before.", next_text: "After." })
    expect(result.isError).toBeUndefined()
    expect(received.body?.previousText).toBe("Before.")
    expect(received.body?.nextText).toBe("After.")
  })

  it("maps output_format to the route's outputFormat, and sends no key without it", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-speech", { jobId: "j-tts-3" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const withFormat = await callTool(server, "generate_speech", { text: "Hi.", output_format: "wav_24000" })
    expect(withFormat.isError).toBeUndefined()
    expect(received.body?.outputFormat).toBe("wav_24000")
    const plain = await callTool(server, "generate_speech", { text: "Hi." })
    expect(plain.isError).toBeUndefined()
    expect(received.body && "outputFormat" in received.body).toBe(false)
    const unknown = await callTool(server, "generate_speech", { text: "Hi.", output_format: "pcm_44100" })
    expect(unknown.isError).toBe(true)
  })

  it("refuses a neighbour text over 1,000 characters at the schema", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const result = await callTool(server, "generate_speech", { text: "Hi.", previous_text: "x".repeat(1001) })
    expect(result.isError).toBe(true)
  })

  it("declares both arguments with the funnel's cap", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "generate_speech")
    const props = (tool?.inputSchema as { properties?: Record<string, { maxLength?: number; description?: string }> }).properties ?? {}
    for (const key of ["previous_text", "next_text"]) {
      expect(props[key]?.maxLength, key).toBe(TTS_NEIGHBOUR_TEXT_MAX_CHARS)
      expect(props[key]?.description ?? "", key).toMatch(/continu/i)
    }
  })
})

describe("download_youtube_audio verb", () => {
  it("calls /v1/extract-youtube-audio", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extract-youtube-audio", { jobId: "j-yt" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "download_youtube_audio", {
      youtube_url: "https://youtu.be/abc",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-yt")
    expect(received.body?.youtubeUrl).toBe("https://youtu.be/abc")
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("download_youtube_audio")
  })
})

describe("generate_character verb", () => {
  it("calls /v1/generate-character on kind='main' and consumes { jobId, jobIds } shape", async () => {
    // Backend route returns dual shape after Task 6 of character-studio PR 1.
    // MCP tool surfaces only the first job id (count=1 implied at this layer).
    const { fastify, received } = stubRoute("POST", "/v1/generate-character", {
      jobId: "j-c1",
      jobIds: ["j-c1"],
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "main",
      name: "Aria",
      style: "anime",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-c1")
    expect(received.body?.name).toBe("Aria")
    expect(received.body?.style).toBe("anime")
  })

  it("prefers jobIds[0] when present", async () => {
    // Defensive contract — if the backend ever returns a mismatched jobId
    // and jobIds[0] (shouldn't happen, but guards against drift), the tool
    // honors jobIds[0] as the authoritative first-job identifier.
    const { fastify } = stubRoute("POST", "/v1/generate-character", {
      jobId: "j-stale",
      jobIds: ["j-fresh"],
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "main",
      name: "Aria",
    })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-fresh")
  })

  it("calls /v1/generate-character-asset on kind='asset' with asset_type+variant", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-character-asset", { jobId: "j-c2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "asset",
      name: "Aria",
      asset_type: "expressions",
      variant: "smile",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-c2")
    expect(received.body?.assetType).toBe("expressions")
    expect(received.body?.variant).toBe("smile")
  })

  it("returns isError on kind='asset' without asset_type", async () => {
    const { fastify } = stubRoute("POST", "/v1/generate-character-asset", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_character", {
      kind: "asset",
      name: "Aria",
    })
    expect(result.isError).toBe(true)
  })

  it("forwards bodyAngles + attach_to_character_id to /v1/generate-character-asset", async () => {
    // Reproduces the user complaint "i cannot generate expressions and
    // head/body angles shots via mcp" — verifies the consolidated
    // `generate_character` (kind=asset) tool now accepts the previously
    // missing `bodyAngles` enum and the studio attach-* fields.
    const KIRA_ID = "11111111-1111-4111-8111-111111111111"
    const { fastify, received } = stubRoute(
      "POST",
      "/v1/generate-character-asset",
      { jobId: "job-body-back" },
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "asset",
      name: "Kira",
      asset_type: "bodyAngles",
      variant: "back",
      attach_to_character_id: KIRA_ID,
      attach_name: "Back body angle",
    })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("job-body-back")
    // camelCase translation: snake_case MCP input → camelCase route payload.
    expect(received.body?.assetType).toBe("bodyAngles")
    expect(received.body?.variant).toBe("back")
    expect(received.body?.attachToCharacterId).toBe(KIRA_ID)
    expect(received.body?.attachName).toBe("Back body angle")
    // Session-derived identity travels through so the route's auth + scope
    // resolution lands on the right user.
    expect(received.body?.userId).toBe("u1")
    expect(received.body?.mcp_client).toBe("Claude")
  })

  it("forwards expressions + attach_to_character_id without attach_to_column (route picks bucket)", async () => {
    // For canonical asset types the route derives the column from
    // assetType — no client-side pre-check, and the MCP layer must NOT
    // forge an attachToColumn. We only need to verify that
    // attachToColumn is absent from the forwarded payload (the route
    // itself owns the bucket-resolution logic).
    const KIRA_ID = "11111111-1111-4111-8111-111111111111"
    const { fastify, received } = stubRoute(
      "POST",
      "/v1/generate-character-asset",
      { jobId: "job-smile" },
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "asset",
      name: "Kira",
      asset_type: "expressions",
      variant: "smile",
      attach_to_character_id: KIRA_ID,
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.assetType).toBe("expressions")
    expect(received.body?.attachToCharacterId).toBe(KIRA_ID)
    expect(received.body?.attachToColumn).toBeUndefined()
    expect(received.body?.attachName).toBeUndefined()
  })

  it("surfaces the route's 400 verbatim (custom + missing attach_to_column)", async () => {
    // For asset_type='custom' the route enforces attach_to_column when
    // attach_to_character_id is set — the worker can't infer the bucket
    // from a 'custom' assetType. The MCP layer does NOT pre-check this;
    // the route's response IS the answer.
    const KIRA_ID = "11111111-1111-4111-8111-111111111111"
    const fastify = Fastify()
    fastify.post("/v1/generate-character-asset", async (_req, reply) => {
      return reply
        .status(400)
        .send({ error: { code: "validation_error", message: "attachToColumn is required for custom asset_type" } })
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "asset",
      name: "Kira",
      asset_type: "custom",
      variant: "noir",
      attach_to_character_id: KIRA_ID,
    })
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain("validation_error")
  })

  it("forwards custom + attach_to_column when supplied", async () => {
    const KIRA_ID = "11111111-1111-4111-8111-111111111111"
    const { fastify, received } = stubRoute(
      "POST",
      "/v1/generate-character-asset",
      { jobId: "job-custom-1" },
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_character", {
      kind: "asset",
      name: "Kira",
      asset_type: "custom",
      variant: "noir",
      attach_to_character_id: KIRA_ID,
      attach_to_column: "lighting_variations",
      attach_name: "Noir",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.assetType).toBe("custom")
    expect(received.body?.attachToColumn).toBe("lighting_variations")
    expect(received.body?.attachName).toBe("Noir")
  })
})

describe("generate_location verb", () => {
  it("calls /v1/generate-location on kind='main'", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-location", { jobId: "j-l1" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_location", {
      kind: "main",
      name: "Forest",
      category: "nature",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-l1")
    expect(received.body?.category).toBe("nature")
  })

  it("accepts seasons asset_type and forwards attach_to_location_id + attach_name", async () => {
    // Seasons is a NEW asset_type added in Location Studio PR-1 — the old enum
    // only had timeOfDay/weather/angles/custom. Also verifies the studio
    // attach-* fields land on the route as camelCase.
    const FOREST_ID = "22222222-2222-4222-8222-222222222222"
    const { fastify, received } = stubRoute(
      "POST",
      "/v1/generate-location-asset",
      { jobId: "job-season-autumn" },
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_location", {
      kind: "asset",
      name: "Forest",
      asset_type: "seasons",
      variant: "autumn",
      attach_to_location_id: FOREST_ID,
      attach_name: "Autumn",
    })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("job-season-autumn")
    expect(received.body?.assetType).toBe("seasons")
    expect(received.body?.variant).toBe("autumn")
    expect(received.body?.attachToLocationId).toBe(FOREST_ID)
    expect(received.body?.attachName).toBe("Autumn")
  })

  it("accepts lighting asset_type (new in PR-1)", async () => {
    const FOREST_ID = "22222222-2222-4222-8222-222222222222"
    const { fastify, received } = stubRoute(
      "POST",
      "/v1/generate-location-asset",
      { jobId: "job-light-golden" },
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_location", {
      kind: "asset",
      name: "Forest",
      asset_type: "lighting",
      variant: "golden-hour",
      attach_to_location_id: FOREST_ID,
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.assetType).toBe("lighting")
    expect(received.body?.attachToLocationId).toBe(FOREST_ID)
    // No attachToColumn for canonical asset types — route derives the bucket.
    expect(received.body?.attachToColumn).toBeUndefined()
  })

  it("forwards custom + attach_to_column when supplied", async () => {
    const FOREST_ID = "22222222-2222-4222-8222-222222222222"
    const { fastify, received } = stubRoute(
      "POST",
      "/v1/generate-location-asset",
      { jobId: "job-custom-loc" },
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_location", {
      kind: "asset",
      name: "Forest",
      asset_type: "custom",
      variant: "misty",
      attach_to_location_id: FOREST_ID,
      attach_to_column: "atmosphere_motions",
      attach_name: "Misty",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.assetType).toBe("custom")
    expect(received.body?.attachToColumn).toBe("atmosphere_motions")
    expect(received.body?.attachName).toBe("Misty")
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("generate_location")
  })
})

describe("generate_object verb", () => {
  it("calls /v1/generate-object on kind='main'", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-object", { jobId: "j-o1" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_object", {
      kind: "main",
      name: "Sword",
      category: "weapon",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-o1")
    expect(received.body?.name).toBe("Sword")
  })

  it("calls /v1/generate-object-asset on kind='asset'", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-object-asset", { jobId: "j-o2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_object", {
      kind: "asset",
      name: "Sword",
      asset_type: "materials",
      variant: "metal",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.assetType).toBe("materials")
    expect(received.body?.variant).toBe("metal")
  })
})

// generate_creature mirrors generate_object 1:1 with the Animal/Creature
// delta: free-text `species` field, and the asset_type enum swaps `materials`
// for `poses`. The main route returns the dual { jobId, jobIds } shape
// (harmonized with characters) so the tool prefers jobIds[0].
describe("generate_creature verb", () => {
  it("calls /v1/generate-creature on kind='main' and forwards species", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-creature", { jobId: "j-c1" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_creature", {
      kind: "main",
      name: "Emerald Dragon",
      species: "dragon",
      category: "mythical",
    })

    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId ?? (result.structuredContent as Record<string, unknown>)?.executionId)).toBe("j-c1")
    expect(received.body?.name).toBe("Emerald Dragon")
    // Creature delta vs object — free-text species is forwarded to the route.
    expect(received.body?.species).toBe("dragon")
    expect(received.body?.category).toBe("mythical")
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("prefers jobIds[0] when the main route returns the dual shape", async () => {
    const { fastify } = stubRoute("POST", "/v1/generate-creature", {
      jobId: "j-legacy",
      jobIds: ["j-c-dual"],
    })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_creature", {
      kind: "main",
      name: "Wolf",
    })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-c-dual")
  })

  it("calls /v1/generate-creature-asset on kind='asset' with poses (materials->poses delta)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-creature-asset", { jobId: "j-c2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_creature", {
      kind: "asset",
      name: "Emerald Dragon",
      asset_type: "poses",
      variant: "standing",
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.assetType).toBe("poses")
    expect(received.body?.variant).toBe("standing")
  })

  it("errors when kind='asset' is missing asset_type/variant", async () => {
    const { fastify } = stubRoute("POST", "/v1/generate-creature-asset", { jobId: "j-c3" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "generate_creature", {
      kind: "asset",
      name: "Emerald Dragon",
    })
    expect(result.isError).toBe(true)
  })

  it("does NOT register without workflows:execute scope", async () => {
    const fastify = Fastify()
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("generate_creature")
  })
})

describe("voice_changer verb", () => {
  it("calls /v1/voice-changer with audio_url + voice_id", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-changer", { jobId: "j-vc" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "voice_changer", {
      audio_url: "https://a/x.mp3",
      voice_id: "Rachel",
    })
    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId)).toBe("j-vc")
    expect(received.body?.audioUrl).toBe("https://a/x.mp3")
    expect(received.body?.voiceId).toBe("Rachel")
  })
})

describe("voice_changer_pro verb", () => {
  it("calls /v1/voice-changer-pro with video_url + ordered_voices", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-changer-pro", { jobId: "j-vr" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "voice_changer_pro", {
      video_url: "https://a/x.mp4",
      ordered_voices: ["v1", "v2"],
    })
    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId)).toBe("j-vr")
    expect(received.body?.videoUrl).toBe("https://a/x.mp4")
    expect(received.body?.orderedVoices).toEqual(["v1", "v2"])
    expect(received.body?.audioUrl).toBeUndefined()
  })

  it("passes per-voice objects + separation_quality straight through", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-changer-pro", { jobId: "j-vr2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const orderedVoices = [
      "Rachel",
      { voiceId: "Aria", stability: 0.6, volumeMode: "manual", volume: 120 },
    ]
    const result = await callTool(server, "voice_changer_pro", {
      audio_url: "https://a/x.mp3",
      ordered_voices: orderedVoices,
      separation_quality: "best",
      preserve_background: false,
      music_volume_mode: "manual",
      music_volume: 80,
    })
    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId)).toBe("j-vr2")
    // camelCase object fields pass straight through to the route.
    expect(received.body?.orderedVoices).toEqual(orderedVoices)
    expect(received.body?.separationQuality).toBe("best")
    expect(received.body?.preserveBackground).toBe(false)
    // snake_case music_volume_mode / music_volume → camelCase musicVolumeMode / musicVolume.
    expect(received.body?.musicVolumeMode).toBe("manual")
    expect(received.body?.musicVolume).toBe(80)
  })

  it("forwards per-voice seed and maps voice_fx → voiceFx", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-changer-pro", { jobId: "j-vr3" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const orderedVoices = [
      { voiceId: "Rachel", seed: 12345 },
      { voiceId: "Aria", seed: 67890 },
    ]
    const result = await callTool(server, "voice_changer_pro", {
      audio_url: "https://a/x.mp3",
      ordered_voices: orderedVoices,
      voice_fx: { preset: "hall", wetDryMix: 35 },
    })
    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId)).toBe("j-vr3")
    // Per-voice seed rides through inside the ordered_voices objects verbatim.
    expect(received.body?.orderedVoices).toEqual(orderedVoices)
    // snake_case top-level voice_fx → camelCase voiceFx (mirrors separationQuality).
    expect(received.body?.voiceFx).toEqual({ preset: "hall", wetDryMix: 35 })
  })

  // Keep-slots: a null entry means "keep this speaker's original voice"
  // (cloud-plugins orderedVoices contract). The verb must accept nulls and
  // forward them positionally — and must not crash building the widget
  // prompt label (null has no .voiceId).
  it("forwards null keep-slots positionally", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-changer-pro", { jobId: "j-vr4" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "voice_changer_pro", {
      audio_url: "https://a/x.mp3",
      ordered_voices: ["Rachel", null, { voiceId: "Aria", stability: 0.6 }],
    })
    expect(result.isError).toBeUndefined()
    expect(((result.structuredContent as Record<string, unknown>)?.jobId)).toBe("j-vr4")
    expect(received.body?.orderedVoices).toEqual(["Rachel", null, { voiceId: "Aria", stability: 0.6 }])
  })

  it("rejects all-null ordered_voices at the schema layer", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-changer-pro", { jobId: "j-vr5" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    // Schema-level failures throw (MCP InvalidParams) before the handler runs —
    // nothing may be dispatched to the route. (Or return isError=true if SDK version does.)
    const result = await callTool(server, "voice_changer_pro", {
      audio_url: "https://a/x.mp3",
      ordered_voices: [null, null],
    })
    expect(result.isError).toBe(true)
    expect(received.body).toBeUndefined()
  })
})

describe("dubbing verb", () => {
  it("calls /v1/dubbing with audio + target_language", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/dubbing", { jobId: "j-db" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "dubbing", {
      audio_url: "https://a/x.mp3",
      target_language: "es",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.targetLanguage).toBe("es")
  })
})

describe("voice_design verb", () => {
  it("calls /v1/voice-design with text + voice_description", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/voice-design", { jobId: "j-vd" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "voice_design", {
      text: "x".repeat(120),
      voice_description: "warm female narrator with a soft British accent",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.voiceDescription).toBe(
      "warm female narrator with a soft British accent",
    )
  })
})

describe("generate_script verb", () => {
  it("forwards style_guide as styleGuide, beside the other settings", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-script", { jobId: "j-gs" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_script", {
      prompt: "a lighthouse keeper's last night",
      scene_count: 4,
      tone: "wistful",
      target_duration: 45,
      style_guide: "noir, short lines, rain in every scene",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({
      prompt: "a lighthouse keeper's last night",
      sceneCount: 4,
      tone: "wistful",
      targetDuration: 45,
      styleGuide: "noir, short lines, rain in every scene",
    })
  })

  it("sends no styleGuide when none is given", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-script", { jobId: "j-gs2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "generate_script", { prompt: "a short story" })
    expect(received.body).not.toHaveProperty("styleGuide")
  })
})

describe("suno_upload_extend verb", () => {
  // The provider's `defaultParamFlag: true` is its CUSTOM mode (the caller's
  // style / title / continueAt), so it is the inverse of `use_default_params`.
  it("uses the caller's style and title by default (defaultParamFlag: true)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/upload-extend", { jobId: "j-ue" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "suno_upload_extend", {
      audio_url: "https://cdn.example/song.mp3",
      continue_at: 30,
      style: "lo-fi",
      title: "Night drive",
    })
    expect(received.body).toMatchObject({ defaultParamFlag: true, style: "lo-fi", title: "Night drive" })
  })

  it("lets Suno pick when use_default_params is true (defaultParamFlag: false)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/upload-extend", { jobId: "j-ue2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "suno_upload_extend", {
      audio_url: "https://cdn.example/song.mp3",
      continue_at: 30,
      use_default_params: true,
    })
    expect(received.body).toMatchObject({ defaultParamFlag: false })
  })
})

// suno_separate_stems is covered in suno-separate-stems.test.ts, which mocks
// `../../../supabase.js` (the module verbs-audio.ts imports) and the asset
// resolver. This file's `../../supabase.js` mock resolves to a module that does
// not exist, so a verb that reads supabase (resolveSunoIds) reaches the real
// client and hangs here. suno_extend's error path is still uncovered for that
// reason; its happy path is exercised through suno_cover (same
// audio-resolution helper) + manual smoke after deploy.

describe("suno_cover verb", () => {
  it("calls /v1/suno/cover with prompt + uploadUrl", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/suno/cover", { jobId: "j-cv" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "suno_cover", {
      prompt: "lo-fi jazz cover",
      audio_url: "https://a/song.mp3",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.prompt).toBe("lo-fi jazz cover")
    expect(received.body?.uploadUrl).toBe("https://a/song.mp3")
    expect(received.body?.model).toBe("V6")
  })
})

describe("modify_video verb", () => {
  it("a model of the route's own is sent to /v1/video-to-video as named", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-to-video", { jobId: "j-mv" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_video", {
      prompt: "on a rooftop at night",
      video_url: "https://a/v.mp4",
      model: "wan",
      duration: "10",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.prompt).toBe("on a rooftop at night")
    expect(received.body?.provider).toBe("wan")
    expect(received.body?.duration).toBe("10")
  })

  // A call that names no model: `modify-video-remake-engines.test.ts` (a Video Remake quote where
  // `video_remake` is offered, a Seedance 2.5 edit that runs at once where it is not).

  it("seedance-2-5 dispatches through the Seedance reference-video lane, in edit shape", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-edit" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_video", {
      prompt: "the woman wears {image:1}",
      video_url: "https://a/v.mp4",
      model: "seedance-2-5",
      resolution: "480p",
      reference_image_urls: ["https://a/coat.jpg"],
    })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({
      provider: "seedance-2-5",
      prompt: "edit {video:1} as follows:\nthe woman wears {image:1}",
      aspectRatio: "adaptive",
      duration: -1,
      resolution: "480p",
      referenceVideoUrls: ["https://a/v.mp4"],
      referenceImageUrls: ["https://a/coat.jpg"],
      // Requested; the route declares it only when the clip is 4–30 s.
      referenceTaskType: "edit",
    })
    expect(received.body).not.toHaveProperty("videoUrl")
  })

  it("another model dispatches no task type", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-to-video", { jobId: "j-mv" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "modify_video", { prompt: "make it noir", video_url: "https://a/v.mp4", model: "luma-modify" })
    expect(received.body?.provider).toBe("luma-modify")
    expect(received.body).not.toHaveProperty("referenceTaskType")
  })

  it("seedance-2-5 sends extra clips after the source and the audio references", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-edit" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_video", {
      prompt: "put the sky of {video:2} behind her, to {audio:1}",
      video_url: "https://a/v.mp4",
      model: "seedance-2-5",
      reference_video_urls: ["https://a/sky.mp4"],
      reference_audio_urls: ["https://a/song.mp3"],
    })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({
      referenceVideoUrls: ["https://a/v.mp4", "https://a/sky.mp4"],
      referenceAudioUrls: ["https://a/song.mp3"],
    })
  })

  it("refuses the Seedance reference lists on another model instead of dropping them", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-to-video", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_video", {
      prompt: "x", video_url: "https://a/v.mp4", model: "wan", reference_video_urls: ["https://a/sky.mp4"],
    })
    expect(result.isError).toBe(true)
    expect(received.body).toBeUndefined()
  })

  it("seedance-2-5 numbers reference_image_url first, as the REST route does", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-edit" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "modify_video", {
      prompt: "x", video_url: "https://a/v.mp4", model: "seedance-2-5",
      reference_image_url: "https://a/hat.jpg", reference_image_urls: ["https://a/coat.jpg"],
    })
    expect(received.body?.referenceImageUrls).toEqual(["https://a/hat.jpg", "https://a/coat.jpg"])
  })

  it("happywan dispatches through the reference-video lane in edit shape, with its image and audio references (decided 2026-12-09)", async () => {
    for (const model of ["happywan", "happywan-prime"]) {
      const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-edit" })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      const result = await callTool(server, "modify_video", {
        prompt: "make it winter, to {audio:1}",
        video_url: "https://a/v.mp4",
        model,
        resolution: "1080p",
        reference_image_urls: ["https://a/coat.jpg"],
        reference_audio_urls: ["https://a/song.mp3"],
      })
      expect(result.isError, model).toBeUndefined()
      expect(received.body, model).toMatchObject({
        provider: model,
        prompt: "edit {video:1} as follows:\nmake it winter, to {audio:1}",
        aspectRatio: "adaptive",
        duration: -1,
        resolution: "1080p",
        referenceVideoUrls: ["https://a/v.mp4"],
        referenceImageUrls: ["https://a/coat.jpg"],
        referenceAudioUrls: ["https://a/song.mp3"],
        referenceTaskType: "edit",
      })
    }
  })

  it("happywan edits the one clip: reference_video_urls is refused before anything is sent", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_video", {
      prompt: "x", video_url: "https://a/v.mp4", model: "happywan", reference_video_urls: ["https://a/sky.mp4"],
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain("takes no reference_video_urls")
    expect(received.body).toBeUndefined()
  })

  it("returns isError without video", async () => {
    const { fastify } = stubRoute("POST", "/v1/video-to-video", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "modify_video", { prompt: "x" })
    expect(result.isError).toBe(true)
  })
})

describe("motion_transfer verb", () => {
  it("calls /v1/motion-transfer with image + video", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/motion-transfer", { jobId: "j-mt" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "motion_transfer", {
      image_url: "https://a/face.jpg",
      video_url: "https://a/move.mp4",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.imageUrl).toBe("https://a/face.jpg")
    expect(received.body?.videoUrl).toBe("https://a/move.mp4")
    expect(received.body?.provider).toBe("kling")
    expect(received.body?.resolution).toBe("720p")
  })

  it("returns isError without character image", async () => {
    const { fastify } = stubRoute("POST", "/v1/motion-transfer", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "motion_transfer", {
      video_url: "https://a/v.mp4",
    })
    expect(result.isError).toBe(true)
  })
})

describe("video_depth verb", () => {
  it("passes the levers through to /v1/video-depth (the route drops what a provider ignores)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-depth", { jobId: "j-vd" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_depth", {
      video_url: "https://a/clip.mp4",
      provider: "depth-anything-frames",
      colormap: "turbo",
    })
    expect(result.isError).toBeUndefined()
    expect(received.url).toBe("/v1/video-depth")
    expect(received.body).toEqual({
      videoUrl: "https://a/clip.mp4",
      provider: "depth-anything-frames",
      colormap: "turbo",
      mcp_client: "Claude",
      userId: "u1",
    })
  })

  it("maps every snake_case lever to the route's camelCase body", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-depth", { jobId: "j-vd2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_depth", {
      video_url: "https://a/clip.mp4",
      model_size: "small",
      colormap: "inferno",
      resolution: "720p",
      side_by_side: false,
    })
    expect(result.isError).toBeUndefined()
    expect(received.body).toEqual({
      videoUrl: "https://a/clip.mp4",
      modelSize: "small",
      colormap: "inferno",
      resolution: "720p",
      sideBySide: false,
      mcp_client: "Claude",
      userId: "u1",
    })
  })

  it("returns isError without a video", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-depth", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_depth", { provider: "video-depth-anything" })
    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text: string }>)[0].text).toMatch(/video_url or video_asset_id/)
    expect(received.body).toBeUndefined()
  })
})

describe("video_analysis verb", () => {
  it("calls /v1/video-analysis with snake_case → camelCase translation, defaulting to the Smart tier", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "j-va" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", {
      video_url: "https://a/clip.mp4",
      variations: true,
      music_video: true,
      analysis_focus: "focus on the product shots",
    })
    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-va")
    expect(received.body?.videoUrl).toBe("https://a/clip.mp4")
    // Existing calls still run Smart.
    expect(received.body?.llmModel).toBe("smart")
    // … and never sends a result strategy: Smart always refines its result.
    expect(received.body).not.toHaveProperty("selectionMode")
    // The job card names the tier that ran.
    expect((result.structuredContent as Record<string, unknown>)?.model).toBe("smart")
    // Cast-variations opt-in forwards as-is (parity with the node checkbox and
    // recast — the verb previously had no way to request looks at all).
    expect(received.body?.variations).toBe(true)
    // Music-video lyric mode forwards snake→camel (plugin ≥0.144.0 consumes it;
    // older plugins strip the unknown key — same posture as `variations`).
    expect(received.body?.musicVideo).toBe(true)
    expect(received.body?.analysisFocus).toBe("focus on the product shots")
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("a caller still sending the retired llm_model / selection_mode gets Smart — the keys are dropped, not forwarded", async () => {
    // A client holding a cached tool list can still send them. The SDK's input
    // parse strips keys the schema no longer declares, so the call runs (it is
    // not rejected) and runs Smart, never the tier the caller asked for.
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "j-va-stale" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", {
      video_url: "https://a/clip.mp4",
      llm_model: "fast",
      selection_mode: "choose",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.llmModel).toBe("smart")
    expect(received.body).not.toHaveProperty("selectionMode")
    expect(received.body).not.toHaveProperty("llm_model")
    expect(received.body).not.toHaveProperty("selection_mode")
  })

  it("sends Lite without cast variations", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "lite" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", { video_url: "https://a/clip.mp4", quality: "lite", variations: true })
    expect(result.structuredContent).toMatchObject({ model: "lite" })
    expect(received.body?.llmModel).toBe("lite")
    expect(received.body).not.toHaveProperty("variations")
  })

  it("maps every prompt control into the dedicated endpoint", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis/prompts", { jobId: "draft" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const id = "00000000-0000-4000-8000-000000000001"
    const result = await callTool(server, "video_analysis_prompts", {
      analysis_job_id: id, prompt_quote_credits: 70, target_seconds: 20, max_seconds: 10,
      ranges: [{ start_sec: 1, end_sec: 26 }], references: ["character", "object"], instructions: "Keep dialogue",
    })
    expect(result.structuredContent).toMatchObject({ jobId: "draft" })
    expect(received.body).toMatchObject({
      analysisJobId: id, promptQuoteCredits: 70, targetSeconds: 20, maxSeconds: 10,
      ranges: [{ startSec: 1, endSec: 26 }], references: ["character", "object"], instructions: "Keep dialogue",
    })
  })

  it("directs both tools to the recipe and reserves the writer for recreation", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tools = await listTools(server)
    const analysis = tools.find(t => t.name === "video_analysis")?.description
    const writer = tools.find(t => t.name === "video_analysis_prompts")?.description
    for (const description of [analysis, writer]) expect(description).toContain("video-understanding")
    expect(analysis).toContain("Reuse a matching analysis")
    expect(analysis).toContain("For recreation use video_analysis_prompts")
    expect(writer).toContain("Skip this tool for questions")
    expect(writer).toContain("requests to write it yourself")
  })

  it("offers Smart and Lite through quality while keeping legacy keys retired", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "video_analysis")
    const properties = (tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
    expect(Object.keys(properties).sort()).toEqual(
      [
        "video_asset_id",
        "video_url",
        "youtube_url",
        "quality",
        "variations",
        "state_looks",
        "music_video",
        "translate_speech_to_english",
        "translate_on_screen_text_to_english",
        "analysis_focus",
      ].sort(),
    )
  })

  it("prices only the Smart ladder, at the charged price of each bucket's credit id", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "video_analysis")
    const pricing = tool?.description?.split("**Pricing**")[1] ?? ""
    // A tier prices under the engine it resolves to (`pro` → its model id,
    // `smart` / `mixed` → their own sentinels), exactly as the route does.
    const ladderOf = (tier: string) =>
      VIDEO_ANALYSIS_DURATION_BUCKETS.map(
        (b) => statedPrices().credits(buildVideoAnalysisCreditId(resolveVideoAnalysisModel(tier), b)),
      )
    const smart = ladderOf("smart")
    // Every Smart bucket is priced. Without this, a missing row would read
    // "undefined" in the expected string AND the description, and pass.
    for (const credits of smart) expect(credits).toBeGreaterThan(0)
    // No other tier is named or priced. Each of their ladders is checked as
    // priced first, so its absence below is a real check, not a search for "///".
    for (const tier of VIDEO_ANALYSIS_TIER_ORDER.filter((t) => t !== "smart")) {
      const ladder = ladderOf(tier)
      for (const credits of ladder) expect(credits).toBeGreaterThan(0)
      if (tier !== "lite") expect(pricing).not.toMatch(new RegExp(`\\b${tier}\\b`, "i"))
      expect(pricing).not.toContain(ladder.join("/"))
    }
    expect(pricing).toContain(`${smart.join("/")} credits`)
    expect(pricing).toMatch(/\bSmart\b/)
  })

  it("sends stateLooks only beside variations", async () => {
    for (const [args, expected] of [
      [{ variations: true, state_looks: true }, true],
      [{ state_looks: true }, undefined],
      [{ variations: true, state_looks: true, quality: "lite" }, undefined],
      [{ variations: true }, undefined],
    ] as const) {
      const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "j-va-sl" })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      await callTool(server, "video_analysis", { video_url: "https://a/clip.mp4", ...args })
      expect(received.body?.videoUrl).toBe("https://a/clip.mp4")
      expect(received.body?.stateLooks).toBe(expected)
    }
  })

  it("omits musicVideo entirely when music_video is absent or false", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "j-va-mv" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", {
      video_url: "https://a/clip.mp4",
      music_video: false,
    })
    expect(result.isError).toBeUndefined()
    expect(received.body ? "musicVideo" in received.body : false).toBe(false)
  })

  it("forwards youtube_url as youtubeUrl", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "j-va-yt" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", {
      youtube_url: "https://www.youtube.com/watch?v=abc123",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.youtubeUrl).toBe("https://www.youtube.com/watch?v=abc123")
    expect(received.body?.videoUrl).toBeUndefined()
  })

  it("rejects two sources with isError naming what was provided", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-analysis", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", {
      video_url: "https://a/clip.mp4",
      youtube_url: "https://youtu.be/abc123",
    })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toContain("exactly one")
    expect((result.content[0] as { text: string }).text).toContain("video_url + youtube_url")
    expect(received.body).toBeUndefined() // never dispatched
  })

  it("rejects zero sources with isError", async () => {
    const { fastify } = stubRoute("POST", "/v1/video-analysis", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_analysis", {})
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toContain("none provided")
  })

  it("is omitted without workflows:execute", async () => {
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("video_analysis")
  })
})

describe("video_audit verb", () => {
  it("calls /v1/video-audit with snake_case → camelCase translation, forwarding analysis verbatim", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-audit", { jobId: "j-vaud" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const analysis = { meta: { language: "en" }, slots: [], scenes: [{ visualResolved: "a knight" }] }
    const result = await callTool(server, "video_audit", {
      video_url: "https://a/clip.mp4",
      analysis,
    })
    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-vaud")
    expect(received.body?.videoUrl).toBe("https://a/clip.mp4")
    // Passed through verbatim — no reshaping of the analysis blob.
    expect(received.body?.analysis).toEqual(analysis)
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("omits analysis from the payload when not provided (auto family)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/video-audit", { jobId: "j-vaud-auto" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "video_audit", {
      video_url: "https://a/clip.mp4",
    })
    expect(result.isError).toBeUndefined()
    expect(received.body?.videoUrl).toBe("https://a/clip.mp4")
    expect(received.body?.analysis).toBeUndefined()
  })

  it("is omitted without workflows:execute", async () => {
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("video_audit")
  })
})

describe("silence_detect verb", () => {
  it("calls /v1/silence-detect with audio_url + snake_case → camelCase tuning", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/silence-detect", { jobId: "j-sd" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "silence_detect", {
      audio_url: "https://a/ep.mp3",
      threshold_db: -40,
      min_silence_ms: 500,
      pad_ms: 80,
    })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-sd")
    expect(received.body?.audioUrl).toBe("https://a/ep.mp3")
    expect(received.body?.thresholdDb).toBe(-40)
    expect(received.body?.minSilenceMs).toBe(500)
    expect(received.body?.padMs).toBe(80)
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("does NOT register without workflows:execute scope", async () => {
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("silence_detect")
  })
})

describe("audio_sync verb", () => {
  it("calls /v1/audio-sync with the sources verbatim and the chosen reference", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/audio-sync", { jobId: "j-as" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const sources = [
      { id: "mic", url: "https://a/mic.m4a" },
      { id: "camA", url: "https://a/camA.mp4" },
      { id: "camB", url: "https://a/camB.mp4" },
    ]
    const result = await callTool(server, "audio_sync", { sources, reference: "camA" })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-as")
    expect(received.body?.sources).toEqual(sources)
    expect(received.body?.reference).toBe("camA")
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("omits reference when none is given (the route defaults to the first source)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/audio-sync", { jobId: "j-as2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "audio_sync", {
      sources: [{ id: "a", url: "https://a/a.wav" }, { id: "b", url: "https://a/b.wav" }],
    })
    expect(received.body && "reference" in received.body).toBe(false)
  })

  it("does NOT register without workflows:execute scope", async () => {
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("audio_sync")
  })
})

// B4 (decided 2026-09-25): plan_edit takes audio_sync's result and writes it
// onto the sources before dispatch — refused, before any charge, when it
// would render out of sync.
describe("plan_edit verb — audio_sync offsets", () => {
  const transcript = { version: 1, words: [{ text: "hi", startMs: 0, endMs: 500 }] }
  const sources = [
    { id: "mic", url: "https://a/mic.m4a", kind: "audio", role: "master-audio" },
    { id: "camA", url: "https://a/camA.mp4", kind: "video" },
  ]
  const sync = (confidence: number) => ({
    version: 1,
    reference: "mic",
    offsets: [
      { sourceId: "mic", offsetMs: 0, confidence: 1, driftMsPerHour: 0 },
      { sourceId: "camA", offsetMs: 2_000, confidence, driftMsPerHour: 0 },
    ],
    notes: [],
  })

  it("writes the measured offsets onto the sources (and stamps the transcript's source); `offsets` is never sent", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "j-ep" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "plan_edit", { mode: "tighten", transcript, sources, offsets: sync(0.9), transcript_source_id: "mic" })
    expect(result.isError).toBeUndefined()
    expect(received.body?.sources).toEqual([sources[0], { ...sources[1], offsetMs: 2_000 }])
    expect(received.body && "offsets" in received.body).toBe(false)
    expect((received.body?.transcript as { sourceId?: string }).sourceId).toBe("mic")
  })

  it("accepts the result as a JSON string too", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "j-ep2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "plan_edit", { mode: "tighten", transcript, sources, offsets: JSON.stringify(sync(0.9)) })
    expect((received.body?.sources as Array<{ offsetMs?: number }>)[1]!.offsetMs).toBe(2_000)
  })

  it("refuses a weak match before dispatch — nothing is charged", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "never" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "plan_edit", { mode: "tighten", transcript, sources, offsets: sync(0.2) })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toMatch(/audio-sync's match for \\"camA\\" is too weak to trust/)
    expect(received.body).toBeUndefined()
  })

  it("refuses offsets when a source has no id to match them by", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "never" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "plan_edit", {
      mode: "tighten", transcript, sources: [sources[0], { url: "https://a/camA.mp4" }], offsets: sync(0.9),
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toMatch(/give every source the `id` you gave audio_sync/)
    expect(received.body).toBeUndefined()
  })

  it("without offsets, unnamed sources stay unnamed (the plugin mints their ids)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "j-ep3" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "plan_edit", { mode: "tighten", transcript, sources: [{ url: "https://a/ep.mp4" }] })
    expect(received.body?.sources).toEqual([{ url: "https://a/ep.mp4" }])
  })
})

// Round 3 (decided 2026-10-06): plan_edit gates `trailer` on the SAME check the
// editor (GET /v1/edit-plan/capabilities) and the video worker use —
// editPlanModesOf(getPluginSupports()). Until the loaded plugin plans a
// trailer, the tool refuses with a clear message before dispatch, instead of
// relaying the plugin route's raw 400.
describe("plan_edit verb — trailer mode gate", () => {
  const transcript = { version: 1, words: [{ text: "hi", startMs: 0, endMs: 500 }] }
  const sources = [{ url: "https://a/ep.mp4" }]

  afterEach(() => setPluginSupports({}))

  it("refuses trailer before dispatch while the plugin does not plan it — nothing is charged", async () => {
    setPluginSupports({})
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "never" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "plan_edit", { mode: "trailer", transcript, sources })
    expect(result.isError).toBe(true)
    const text = (result.content[0] as { text: string }).text
    expect(text).toBe(
      "plan_edit: Trailer mode is not available on this server yet. Choose another mode, or try again after the next update. You were not charged. " +
        "Modes this server plans: tighten, clips, chapters.",
    )
    expect(received.body).toBeUndefined()
  })

  it("reads the plugin's supports at CALL time, not when the tool was registered", async () => {
    setPluginSupports({})
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "j-tr" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    setPluginSupports({ editPlanModes: ["trailer"] })
    const result = await callTool(server, "plan_edit", { mode: "trailer", transcript, sources })
    expect(result.isError).toBeUndefined()
    expect(received.body?.mode).toBe("trailer")
  })

  it("dispatches the Phase-1 modes on a plugin that declares nothing", async () => {
    setPluginSupports({})
    for (const mode of ["tighten", "clips", "chapters"]) {
      const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: `j-${mode}` })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      const result = await callTool(server, "plan_edit", { mode, transcript, sources })
      expect(result.isError, mode).toBeUndefined()
      expect(received.body?.mode).toBe(mode)
    }
  })

  // Round 4 (decided 2026-10-06): an UNKNOWN mode gets the same words as an
  // undeclared one, not a schema error and never a tighten plan.
  it("refuses an unknown mode with the shared message, before dispatch", async () => {
    setPluginSupports({ editPlanModes: ["montage"] })
    const { fastify, received } = stubRoute("POST", "/v1/edit-plan", { jobId: "never" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    for (const mode of ["montage", "Tighten"]) {
      const result = await callTool(server, "plan_edit", { mode, transcript, sources })
      expect(result.isError, mode).toBe(true)
      const text = (result.content[0] as { text: string }).text
      expect(text).toContain(editPlanModeRefusalMessage(mode))
    }
    expect(received.body).toBeUndefined()
  })

  it("says in its description that trailer is refused until this server plans it", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "plan_edit")
    expect(tool?.description).toMatch(/`trailer` is refused, before any charge, until this server can plan it/)
  })
})

describe("mix_audio verb", () => {
  const tracks = [{ audio_url: "https://a/voice.mp3" }, { audio_url: "https://a/bed.mp3" }]

  it("calls /v1/mix-audio with the urls in track order", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/mix-audio", { jobId: "j-mix" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "mix_audio", { tracks })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-mix")
    expect(received.body?.audioUrls).toEqual(["https://a/voice.mp3", "https://a/bed.mp3"])
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("sends neither trackVolumes nor duck when none is asked for (a plain mix)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/mix-audio", { jobId: "j-plain" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "mix_audio", { tracks })
    expect(received.body && "trackVolumes" in received.body).toBe(false)
    expect(received.body && "duck" in received.body).toBe(false)
  })

  it("sends per-track volumes positionally, defaulting an unset one to 100", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/mix-audio", { jobId: "j-vol" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "mix_audio", {
      tracks: [{ audio_url: "https://a/voice.mp3" }, { audio_url: "https://a/bed.mp3", volume: 40 }],
    })
    expect(received.body?.trackVolumes).toEqual([100, 40])
  })

  it("maps duck to the route's camelCase levers", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/mix-audio", { jobId: "j-duck" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "mix_audio", {
      tracks,
      duck: { under: 0, amount: 80, threshold_db: -35, ratio: 6, attack_ms: 10, release_ms: 700 },
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.duck).toEqual({ under: 0, amount: 80, thresholdDb: -35, ratio: 6, attackMs: 10, releaseMs: 700 })
  })

  it("sends only the levers that were given", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/mix-audio", { jobId: "j-duck2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "mix_audio", { tracks, duck: { under: 0 } })
    expect(received.body?.duck).toEqual({ under: 0 })
  })

  it("refuses a duck.under that is not one of the tracks, naming the range, without calling the route", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/mix-audio", { jobId: "j-bad" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "mix_audio", { tracks, duck: { under: 2 } })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/duck\.under.*0.*1/)
    expect(received.body).toBeUndefined()
  })

  it("returns isError if a track has neither audio_url nor audio_asset_id", async () => {
    const { fastify } = stubRoute("POST", "/v1/mix-audio", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "mix_audio", { tracks: [{ audio_url: "https://a/a.mp3" }, {}] })
    expect(result.isError).toBe(true)
  })

  it("rejects fewer than two tracks, and levers outside the compressor's range", async () => {
    const { fastify } = stubRoute("POST", "/v1/mix-audio", { jobId: "j" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    expect((await callTool(server, "mix_audio", { tracks: [tracks[0]] })).isError).toBe(true)
    expect((await callTool(server, "mix_audio", { tracks, duck: { under: 0, amount: 101 } })).isError).toBe(true)
    expect((await callTool(server, "mix_audio", { tracks, duck: { under: 0, ratio: 25 } })).isError).toBe(true)
  })

  it("returns isError when /v1/mix-audio responds 402 (the credit guard's refusal reaches the caller)", async () => {
    const fastify = Fastify()
    fastify.post("/v1/mix-audio", async (_req, reply) =>
      reply.status(402).send({ error: { code: "insufficient_credits", message: "Not enough credits" } }),
    )
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "mix_audio", { tracks })
    expect(result.isError).toBe(true)
  })

  it("does NOT register without workflows:execute scope", async () => {
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("mix_audio")
  })
})

describe("apply_edl verb", () => {
  const validEdl = {
    version: 1,
    clock: "master",
    sources: [{ id: "s1", url: "https://a/v.mp4", kind: "video" }],
    segments: [{ id: "seg1", inMs: 0, outMs: 2000, video: "s1" }],
  }

  it("calls /v1/apply-edl with a valid EDL object + snake_case → camelCase", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-ae" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "apply_edl", {
      edl: validEdl,
      output: "video",
      crossfade_ms: 100,
    })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-ae")
    expect((received.body?.edl as Record<string, unknown>)?.clock).toBe("master")
    expect(received.body?.output).toBe("video")
    expect(received.body?.crossfadeMs).toBe(100)
    expect(received.body?.mcp_client).toBe("Claude")
    expect(received.body?.userId).toBe("u1")
  })

  it("passes quality and clip_key through as quality + clipKey (the render's result identity)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-ae-ck" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "apply_edl", { edl: validEdl, quality: "proxy", clip_key: "0-2000" })

    expect(result.isError).toBeUndefined()
    expect(received.body?.quality).toBe("proxy")
    expect(received.body?.clipKey).toBe("0-2000")
    expect(received.body).not.toHaveProperty("clip_key")
  })

  it("refuses a clip_key that is not '<first inMs>-<last outMs>', never dispatching", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-ae-bad-ck" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "apply_edl", { edl: validEdl, clip_key: "clip-1" })

    expect(result.isError).toBe(true)
    expect(received.body).toBeUndefined()
  })

  it("accepts a JSON-STRING EDL (client serialization slip) and dispatches", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-ae-str" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "apply_edl", { edl: JSON.stringify(validEdl) })

    expect(result.isError).toBeUndefined()
    expect((result.structuredContent as Record<string, unknown>)?.jobId).toBe("j-ae-str")
    // The verb parses the string before dispatch, so the route receives an object.
    expect((received.body?.edl as Record<string, unknown>)?.clock).toBe("master")
  })

  it("returns an honest isError for an unparseable JSON-string EDL (not 'segments is empty')", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-badstr" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "apply_edl", { edl: "{not valid json" })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toContain("not valid JSON")
    expect((result.content[0] as { text: string }).text).not.toContain("segments is empty")
    expect(received.body).toBeUndefined()
  })

  it("pre-validates and returns isError NAMING the segment + rule, never dispatching", async () => {
    // A video render with a picture-less segment: the route would 400, but the
    // MCP error formatter drops issues[] — so the verb pre-validates and surfaces
    // the offending segment id + rule itself.
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-bad" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const badEdl = {
      version: 1,
      clock: "master",
      sources: [{ id: "s1", url: "https://a/v.mp4", kind: "video" }],
      segments: [{ id: "seg1", inMs: 0, outMs: 2000 }], // no video source
    }
    const result = await callTool(server, "apply_edl", { edl: badEdl, output: "video" })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toContain("seg1")
    expect((result.content[0] as { text: string }).text).toContain("video source")
    expect(received.body).toBeUndefined() // never dispatched
  })

  it("refuses an edit over the 3-hour output cap, naming the length and the cap, never dispatching", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/apply-edl", { jobId: "j-long" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const longEdl = { ...validEdl, segments: [{ id: "seg1", inMs: 0, outMs: 200 * 60_000, video: "s1" }] }
    const result = await callTool(server, "apply_edl", { edl: longEdl })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toContain(
      "the edit renders 200 minutes of output — over the 180-minute limit for one render",
    )
    expect(received.body).toBeUndefined() // never dispatched → nothing reserved
  })

  it("does NOT register without workflows:execute scope", async () => {
    const server = buildServer()
    registerVerbs({ server, session: readOnlySession(), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("apply_edl")
  })
})

describe("image_collage verb", () => {
  it("forwards per-image labels + numbered as index-aligned imageLabels + numbered to /v1/image-collage", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/image-collage", { jobId: "j-collage" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "image_collage", {
      images: [
        { url: "https://x/a.png", label: "Wide" },
        { url: "https://x/b.png" },
        { url: "https://x/c.png", label: "  Close-up  " },
      ],
      numbered: true,
      badge_position: "top-right",
    })

    expect(result.isError).toBeUndefined()
    // Labels align by position (trimmed); a blank/absent label becomes null.
    expect(received.body?.imageLabels).toEqual(["Wide", null, "Close-up"])
    expect(received.body?.numbered).toBe(true)
    expect(received.body?.badgePosition).toBe("top-right")
    expect(received.body?.imageUrls).toEqual(["https://x/a.png", "https://x/b.png", "https://x/c.png"])
  })

  it("omits imageLabels + numbered when no label is given and numbered is off", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/image-collage", { jobId: "j-collage2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })

    const result = await callTool(server, "image_collage", {
      images: [{ url: "https://x/a.png" }, { url: "https://x/b.png", label: "   " }],
    })

    expect(result.isError).toBeUndefined()
    expect(received.body?.imageLabels).toBeUndefined()
    expect(received.body?.numbered).toBeUndefined()
    // No badge_position → the route's own default applies; nothing is sent.
    expect(received.body?.badgePosition).toBeUndefined()
  })
})

// ── Audit 2026-09-06 follow-ups (A-14 / C-5): model facts derive, wrong-action strings go ──
describe("audit follow-ups — descriptions tell the truth", () => {
  it("extract_frame: time_seconds without a mode sends mode 'timestamp' (C-5 #8)", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extract-frame", { jobId: "j-ef2" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "extract_frame", { video_url: "https://a/v.mp4", time_seconds: 4.2 })
    expect(result.isError).toBeUndefined()
    expect(received.body?.mode).toBe("timestamp")
    expect(received.body?.timestamp).toBe(4.2)
  })

  it("lip_sync's model parameter lists every LIP_SYNC_PROVIDERS id (A-14)", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "lip_sync")
    const desc = ((tool?.inputSchema as { properties?: Record<string, { description?: string }> }).properties?.model?.description) ?? ""
    for (const id of LIP_SYNC_PROVIDERS) expect(desc, id).toContain(id)
  })

  it("modify_video's model parameter lists every VIDEO_TO_VIDEO_PROVIDERS id the docs show, and no hidden one (A-14)", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "modify_video")
    const desc = ((tool?.inputSchema as { properties?: Record<string, { description?: string }> }).properties?.model?.description) ?? ""
    for (const id of VIDEO_TO_VIDEO_PROVIDERS) {
      if (MODEL_CATALOG[id]?.docsHidden) expect(desc, id).not.toContain(id)
      else expect(desc, id).toContain(id)
    }
  })

  it("modify_image's model parameter no longer sends identity edits to flux-kontext (C-5 #3)", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "modify_image")
    const desc = ((tool?.inputSchema as { properties?: Record<string, { description?: string }> }).properties?.model?.description) ?? ""
    expect(desc).not.toContain("use flux-kontext")
  })

  it("generate_speech never promises a text length its own schema forbids (C-5 #7)", async () => {
    // Was: the description must not contain "10,000" — true while every model was
    // capped at 5,000 and the schema stopped there. The invariant underneath is
    // that no figure the description states exceeds what `text` accepts; v4 takes
    // 10,000, so the schema allows it and the description may say so.
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "generate_speech")
    const maxLength = ((tool?.inputSchema as { properties?: Record<string, { maxLength?: number }> }).properties?.text?.maxLength) ?? 0
    const stated = [...JSON.stringify(tool).matchAll(/\b\d{1,3}(?:,\d{3})+\b/g)].map((m) => Number(m[0].replace(/,/g, "")))
    expect(stated.length).toBeGreaterThan(0)
    for (const n of stated) expect(n, `the description states ${n} but text stops at ${maxLength}`).toBeLessThanOrEqual(maxLength)
    // …and the schema lets v4 use its whole cap.
    expect(maxLength).toBeGreaterThanOrEqual(getMaxTtsChars("elevenlabs-v4"))
  })

  it("generate_speech names v4 Turbo in the tool and model copy as the fast v4, and keeps v4 as the one default", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "generate_speech")
    const modelDesc = ((tool?.inputSchema as { properties?: Record<string, { description?: string; enum?: string[] }> }).properties?.model) ?? {}
    expect(modelDesc.enum).toContain("elevenlabs-v4-turbo")
    for (const copy of [tool?.description ?? "", modelDesc.description ?? ""]) {
      expect(copy).toContain("`elevenlabs-v4-turbo`")
      expect(copy).not.toMatch(/`elevenlabs-v4-turbo` \(default\)/)
    }
  })

  it("generate_speech's copy names the model the handler defaults to — and no other — as the default", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "generate_speech")
    const modelDesc = ((tool?.inputSchema as { properties?: Record<string, { description?: string }> }).properties?.model?.description) ?? ""
    for (const copy of [tool?.description ?? "", modelDesc]) {
      expect(copy).toContain(`\`${DEFAULT_TTS_PROVIDER}\` (default)`)
      expect(copy).not.toMatch(/`elevenlabs-v3` \(default\)|Default `elevenlabs-v3`/)
      expect(copy).not.toMatch(/switch away from v3/)
    }
  })
})
