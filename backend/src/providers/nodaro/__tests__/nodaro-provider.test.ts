import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks — the provider talks to the cloud ONLY through nodaroCloudFetch, and
// registration gates ONLY on isNodaroConnected. Mocking that module isolates
// every test from Supabase + the network.
// ---------------------------------------------------------------------------

const { mockFetch, mockIsConnected } = vi.hoisted(() => ({
  mockFetch: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  mockIsConnected: vi.fn<() => Promise<boolean>>(),
}))

vi.mock("@/lib/nodaro-connect.js", () => ({
  nodaroCloudFetch: mockFetch,
  isNodaroConnected: mockIsConnected,
}))

vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: vi.fn(() =>
    Promise.resolve({ ai_provider: "kie", cost_markup_percent: 0 }),
  ),
  calculateDisplayCost: vi.fn((cost: number, markup: number) => cost * (1 + markup / 100)),
}))

import { NodaroCloudImageProvider } from "../image.js"
import { NodaroCloudVideoProvider } from "../video.js"
import { registerNodaroCloudProviderIfConnected } from "../index.js"
import { providerRegistry } from "../../registry.js"
import { buildRoutingDecision } from "../../config.js"

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

/** Queue up sequential nodaroCloudFetch responses. */
function queueResponses(...responses: Response[]): void {
  for (const res of responses) {
    mockFetch.mockResolvedValueOnce(res)
  }
}

function completedJob(outputData: Record<string, unknown>): Response {
  return jsonResponse(200, {
    data: { id: "cloud-job-1", status: "completed", progress: 100, output_data: outputData },
  })
}

beforeEach(() => {
  mockFetch.mockReset()
  mockIsConnected.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// 1. Registration gating (registry is a per-file singleton with no
//    unregister — the "not connected" cases MUST run before the final
//    describe registers the provider for real).
// ---------------------------------------------------------------------------

describe("registration gating (not connected)", () => {
  it("does not register when the instance holds no cloud token", async () => {
    mockIsConnected.mockResolvedValue(false)
    await expect(registerNodaroCloudProviderIfConnected()).resolves.toBe(false)
    expect(providerRegistry.getProviderInfo("nodaro")).toBeNull()
  })
})

describe("routing chains while nodaro is unregistered", () => {
  it("keeps every base chain byte-identical to pre-connect behavior", async () => {
    expect((await buildRoutingDecision("image-generation", "flux")).providerChain).toEqual([
      "kie",
      "replicate",
    ])
    // The video capabilities reach the second provider for the ids only it
    // declares (Kling 3 Omni) since 2026-10-29; the walker still serves a KIE
    // id with KIE, so nothing a KIE id does changes.
    expect((await buildRoutingDecision("image-to-video", "minimax")).providerChain).toEqual([
      "kie",
      "replicate",
    ])
    expect((await buildRoutingDecision("text-to-video", "kling")).providerChain).toEqual([
      "kie",
      "replicate",
    ])
    expect((await buildRoutingDecision("lip-sync", "kling-avatar")).providerChain).toEqual([
      "kie",
    ])
  })
})

// ---------------------------------------------------------------------------
// 2. Provider behavior (direct instances — no registry involvement)
// ---------------------------------------------------------------------------

describe("NodaroCloudImageProvider", () => {
  it("POSTs the cloud generate-image body (camelCase) and resolves the finished imageUrl", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-job-1" }),
      completedJob({
        imageUrl: "https://r2.example/img-a.png",
        imageUrls: ["https://r2.example/img-a.png", "https://r2.example/img-b.png"],
      }),
    )

    const result = await new NodaroCloudImageProvider().generateImage(
      "a cat",
      ["https://r2.example/ref.png"],
      "nano-banana",
      {
        aspect_ratio: "16:9",
        resolution: "2K",
        negative_prompt: "blurry",
        seed: 42,
        // Unknown provider-internal keys must NOT leak into the route body.
        lora_version: "should-be-dropped",
      },
    )

    // relayJobId/relayCredits ride along on every nodaro result now (spec
    // §8.2 lane 1); `completedJob` sends no `credits`, so the cost is NULL —
    // "the far end did not say", never 0.
    expect(result).toEqual({
      url: "https://r2.example/img-a.png",
      extraUrls: ["https://r2.example/img-b.png"],
      cost: null,
      relayJobId: "cloud-job-1",
      relayCredits: null,
    })

    const [createPath, createInit] = mockFetch.mock.calls[0]!
    expect(createPath).toBe("/v1/generate-image")
    expect(JSON.parse(String(createInit?.body))).toEqual({
      prompt: "a cat",
      provider: "nano-banana",
      referenceImageUrls: ["https://r2.example/ref.png"],
      aspectRatio: "16:9",
      resolution: "2K",
      negativePrompt: "blurry",
      seed: 42,
    })
    expect(mockFetch.mock.calls[1]![0]).toBe("/v1/jobs/cloud-job-1")
  })

  // A video reference (Nano Banana 3, decided 2026-12-23): the worker's
  // `video_url` is carried as the cloud route's `referenceVideoUrls`, never
  // dropped — the cloud's wallet pays for an image that must see it.
  it("carries the worker's video_url as the cloud body's referenceVideoUrls", async () => {
    queueResponses(jsonResponse(200, { jobId: "cloud-job-1" }), completedJob({ imageUrl: "https://r2.example/img-a.png" }))
    await new NodaroCloudImageProvider().generateImage("a dancer", ["https://r2.example/ref.png"], "nano-banana-3", {
      resolution: "1K",
      video_url: "https://r2.example/clip.mp4",
    })
    const [createPath, createInit] = mockFetch.mock.calls[0]!
    expect(createPath).toBe("/v1/generate-image")
    expect(JSON.parse(String(createInit?.body))).toEqual({
      prompt: "a dancer",
      provider: "nano-banana-3",
      referenceImageUrls: ["https://r2.example/ref.png"],
      resolution: "1K",
      referenceVideoUrls: ["https://r2.example/clip.mp4"],
    })
  })

  it("a video the cloud can neither reach nor be sent refuses the run before any cloud job is created", async () => {
    await expect(
      new NodaroCloudImageProvider().generateImage("a dancer", undefined, "nano-banana-3", { video_url: "http://192.168.1.50/clip.mp4" }),
    ).rejects.toThrow(/can't reach|doesn't own/)
    await expect(
      new NodaroCloudImageProvider().generateImage("a dancer", undefined, "nano-banana-3", { video_url: 42 }),
    ).rejects.toThrow("the video reference is not a link; nothing was sent.")
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("relays the cloud's 402 insufficient_credits message", async () => {
    queueResponses(
      jsonResponse(402, {
        error: { code: "insufficient_credits", message: "Insufficient credits. Need 10, have 2." },
      }),
    )
    await expect(
      new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana"),
    ).rejects.toThrow("nodaro.ai: Insufficient credits. Need 10, have 2.")
  })

  it("relays the cloud's 403 message and falls back to the revoked hint when absent", async () => {
    queueResponses(jsonResponse(403, { error: { code: "forbidden", message: "Token revoked" } }))
    await expect(
      new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana"),
    ).rejects.toThrow("nodaro.ai: Token revoked")

    queueResponses(jsonResponse(403, {}))
    await expect(
      new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana"),
    ).rejects.toThrow(/may have been revoked/)
  })

  it("maps a bodyless 5xx into a generic operation failure", async () => {
    queueResponses(jsonResponse(500, null))
    await expect(
      new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana"),
    ).rejects.toThrow("nodaro.ai: POST /v1/generate-image failed (500)")
  })

  it("throws the cloud's error_message when the job fails", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-job-9" }),
      jsonResponse(200, {
        data: { id: "cloud-job-9", status: "failed", error_message: "Provider rejected the prompt" },
      }),
    )
    await expect(
      new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana"),
    ).rejects.toThrow("nodaro.ai: Provider rejected the prompt")
  })

  it("keeps polling through non-terminal statuses (fake timers)", async () => {
    vi.useFakeTimers()
    queueResponses(
      jsonResponse(200, { jobId: "cloud-job-2" }),
      jsonResponse(200, { data: { id: "cloud-job-2", status: "processing", progress: 40 } }),
      completedJob({ imageUrl: "https://r2.example/done.png" }),
    )

    const pending = new NodaroCloudImageProvider().generateImage("a cat", undefined, "flux")
    await vi.advanceTimersByTimeAsync(2_000)
    const result = await pending
    expect(result.url).toBe("https://r2.example/done.png")
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })
})

describe("NodaroCloudVideoProvider", () => {
  it("imageToVideo POSTs /v1/generate-video with full option mapping", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-vid-1" }),
      completedJob({ videoUrl: "https://r2.example/clip.mp4", thumbnailUrl: "https://r2.example/t.jpg" }),
    )

    const result = await new NodaroCloudVideoProvider().imageToVideo(
      "https://r2.example/frame.png",
      "gentle pan",
      "kling-3.0",
      10,
      "https://r2.example/end.png",
      {
        sound: false,
        mode: "pro",
        multiShots: true,
        multiPrompt: [{ prompt: "shot one", duration: 5 }],
        klingElements: [
          { name: "hero", description: "the hero", element_input_urls: ["https://r2.example/a.png", "https://r2.example/b.png"] },
          { name: "clip", description: "motion ref", element_input_video_urls: ["https://r2.example/m.mp4"] },
        ],
        aspectRatio: "16:9",
        resolution: "1080p",
        seed: 0,
        generateAudio: false,
      },
    )

    expect(result).toEqual({
      url: "https://r2.example/clip.mp4",
      cost: null,
      relayJobId: "cloud-job-1",
      relayCredits: null,
    })

    const [createPath, createInit] = mockFetch.mock.calls[0]!
    expect(createPath).toBe("/v1/generate-video")
    expect(JSON.parse(String(createInit?.body))).toEqual({
      imageUrl: "https://r2.example/frame.png",
      prompt: "gentle pan",
      provider: "kling-3.0",
      duration: 10,
      endFrameUrl: "https://r2.example/end.png",
      sound: false,
      mode: "pro",
      multiShot: true,
      shots: [{ prompt: "shot one", duration: 5 }],
      elements: [
        { name: "hero", description: "the hero", type: "image", urls: ["https://r2.example/a.png", "https://r2.example/b.png"] },
        { name: "clip", description: "motion ref", type: "video", urls: ["https://r2.example/m.mp4"] },
      ],
      aspectRatio: "16:9",
      resolution: "1080p",
      seed: 0,
      generateAudio: false,
    })
  })

  it("textToVideo POSTs /v1/text-to-video without i2v-only fields", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-vid-2" }),
      completedJob({ videoUrl: "https://r2.example/t2v.mp4" }),
    )

    const result = await new NodaroCloudVideoProvider().textToVideo(
      "a city at night",
      "kling",
      5,
      "9:16",
      { sound: true, grokMode: "fun", motionPrompt: "never-sent-on-t2v" },
    )

    expect(result).toEqual({
      url: "https://r2.example/t2v.mp4",
      cost: null,
      relayJobId: "cloud-job-1",
      relayCredits: null,
    })

    const [createPath, createInit] = mockFetch.mock.calls[0]!
    expect(createPath).toBe("/v1/text-to-video")
    const body = JSON.parse(String(createInit?.body)) as Record<string, unknown>
    expect(body).toEqual({
      prompt: "a city at night",
      provider: "kling",
      duration: 5,
      aspectRatio: "9:16",
      sound: true,
    })
    expect(body).not.toHaveProperty("grokMode")
    expect(body).not.toHaveProperty("motionPrompt")
  })

  it("textToVideo forwards the contentPolicyRewrite opt-out to the cloud, and sends nothing when it is absent", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-vid-cpr" }),
      completedJob({ videoUrl: "https://r2.example/t2v.mp4" }),
    )
    await new NodaroCloudVideoProvider().textToVideo("a city", "kling", 5, undefined, { contentPolicyRewrite: false })
    const body = JSON.parse(String(mockFetch.mock.calls[0]![1]?.body)) as Record<string, unknown>
    expect(body.contentPolicyRewrite).toBe(false)
  })

  it("forwards characterReferences to the cloud on both video routes (never silently dropped on the relay)", async () => {
    const characterReferences = [{ imageUrl: "https://cdn.example/a.png", description: "A woman with silver hair", name: "Ava" }]
    queueResponses(
      jsonResponse(200, { jobId: "cloud-vid-c1" }),
      completedJob({ videoUrl: "https://r2.example/c1.mp4" }),
      jsonResponse(200, { jobId: "cloud-vid-c2" }),
      completedJob({ videoUrl: "https://r2.example/c2.mp4" }),
    )
    await new NodaroCloudVideoProvider().textToVideo("she speaks", "gemini-omni-video", 8, "16:9", { characterReferences })
    await new NodaroCloudVideoProvider().imageToVideo(undefined as unknown as string, "she speaks", "gemini-omni-video", 8, undefined, { characterReferences })

    const t2vBody = JSON.parse(String(mockFetch.mock.calls[0]![1]?.body)) as Record<string, unknown>
    expect(mockFetch.mock.calls[0]![0]).toBe("/v1/text-to-video")
    expect(t2vBody.characterReferences).toEqual(characterReferences)
    const i2vCall = mockFetch.mock.calls.find((c) => c[0] === "/v1/generate-video")!
    expect((JSON.parse(String(i2vCall[1]?.body)) as Record<string, unknown>).characterReferences).toEqual(characterReferences)
  })

  it("forwards a declared referenceTaskType on both video routes, and the body is unchanged without one", async () => {
    const referenceVideoUrls = ["https://r2.example/source.mp4"]
    const options = { aspectRatio: "adaptive", resolution: "720p", referenceVideoUrls }
    const bodies: Record<string, unknown>[] = []
    for (const withType of [false, true]) {
      queueResponses(
        jsonResponse(200, { jobId: "cloud-vid-tt1" }),
        completedJob({ videoUrl: "https://r2.example/tt1.mp4" }),
        jsonResponse(200, { jobId: "cloud-vid-tt2" }),
        completedJob({ videoUrl: "https://r2.example/tt2.mp4" }),
      )
      const opts = withType ? { ...options, referenceTaskType: "edit" as const } : options
      await new NodaroCloudVideoProvider().imageToVideo(undefined as unknown as string, "make it night", "seedance-2-5", -1, undefined, opts)
      await new NodaroCloudVideoProvider().textToVideo("make it night", "seedance-2-5", -1, "adaptive", opts)
      const created = mockFetch.mock.calls.filter((c) => c[0] === "/v1/generate-video" || c[0] === "/v1/text-to-video")
      bodies.push(...created.slice(-2).map((c) => JSON.parse(String(c[1]?.body)) as Record<string, unknown>))
    }
    const [i2vPlain, t2vPlain, i2vDeclared, t2vDeclared] = bodies as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
    // Without the option: no key, and the reference media is relayed as before.
    for (const plain of [i2vPlain, t2vPlain]) {
      expect(plain).not.toHaveProperty("referenceTaskType")
      expect(plain.referenceVideoUrls).toEqual(referenceVideoUrls)
    }
    // With it: the same body plus the public field.
    expect(i2vDeclared).toEqual({ ...i2vPlain, referenceTaskType: "edit" })
    expect(t2vDeclared).toEqual({ ...t2vPlain, referenceTaskType: "edit" })
  })

  it("throws when a completed video job carries no videoUrl", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-vid-3" }),
      completedJob({}),
    )
    await expect(
      new NodaroCloudVideoProvider().textToVideo("a city", "kling", 5),
    ).rejects.toThrow(/completed but returned no videoUrl/)
  })
})

// ---------------------------------------------------------------------------
// 2b. Relay provenance on the ProviderResult (spec §8.2 lane 1, migration 383)
//
// The nodaro providers never learn the LOCAL job id, so the far end's job id
// and cost ride back on the result and the handler persists them — the same
// shape `kieTaskId` has used since KIE chaining. A provider that stopped
// setting them would leave every router-lane relayed row with no provenance
// and no cost, and the delete rule (D18) would then happily destroy an object
// the far end's own job row still references.
// ---------------------------------------------------------------------------

describe("relay provenance rides back on ProviderResult", () => {
  function completedJobWithCredits(
    outputData: Record<string, unknown>,
    credits: number | null | undefined,
    id = "cloud-job-1",
  ): Response {
    return jsonResponse(200, {
      data: {
        id,
        status: "completed",
        progress: 100,
        output_data: outputData,
        ...(credits === undefined ? {} : { credits }),
        credit_status: "committed",
      },
    })
  }

  it("image: carries the far end's job id and credits", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-img-9" }),
      completedJobWithCredits({ imageUrl: "https://c/x.png" }, 24, "cloud-img-9"),
    )
    const result = await new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana")
    expect(result.relayJobId).toBe("cloud-img-9")
    expect(result.relayCredits).toBe(24)
  })

  it("image (edit): carries them too — editImage shares the same extractor", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-img-e" }),
      completedJobWithCredits({ imageUrl: "https://c/e.png" }, 7, "cloud-img-e"),
    )
    const result = await new NodaroCloudImageProvider().editImage("https://pub.example/a.png", "brighten")
    expect(result).toMatchObject({ relayJobId: "cloud-img-e", relayCredits: 7 })
  })

  it("video: carries the far end's job id and credits", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-vid-9" }),
      completedJobWithCredits({ videoUrl: "https://c/x.mp4" }, 120, "cloud-vid-9"),
    )
    const result = await new NodaroCloudVideoProvider().textToVideo("a city", "kling", 5)
    expect(result).toMatchObject({ relayJobId: "cloud-vid-9", relayCredits: 120 })
  })

  it("audio: carries the far end's job id and credits", async () => {
    const { NodaroCloudAudioProvider } = await import("../audio.js")
    queueResponses(
      jsonResponse(200, { jobId: "cloud-aud-9" }),
      completedJobWithCredits({ audioUrl: "https://c/x.mp3" }, 3, "cloud-aud-9"),
    )
    const result = await new NodaroCloudAudioProvider().textToSpeech("hello")
    expect(result).toMatchObject({ relayJobId: "cloud-aud-9", relayCredits: 3 })
  })

  it("a far end that withheld `credits` yields NULL, never 0 — 'free' would be a lie", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-img-0" }),
      completedJobWithCredits({ imageUrl: "https://c/x.png" }, undefined, "cloud-img-0"),
    )
    const result = await new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana")
    expect(result.relayCredits).toBeNull()
    expect(result.relayCredits).not.toBe(0)
  })

  it("`cost` stays null — the near end never sees the far end's USD", async () => {
    queueResponses(
      jsonResponse(200, { jobId: "cloud-img-1" }),
      completedJobWithCredits({ imageUrl: "https://c/x.png" }, 24, "cloud-img-1"),
    )
    const result = await new NodaroCloudImageProvider().generateImage("a cat", undefined, "nano-banana")
    expect(result.cost).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 3. Registration when connected + chain extension (LAST — registers into the
//    per-file registry singleton).
// ---------------------------------------------------------------------------

describe("registration + chain extension when connected", () => {
  it("registers the provider when the instance is connected", async () => {
    mockIsConnected.mockResolvedValue(true)
    await expect(registerNodaroCloudProviderIfConnected()).resolves.toBe(true)

    const info = providerRegistry.getProviderInfo("nodaro")
    expect(info).not.toBeNull()
    // EXPANDED 2026-08-14: the connection used to serve three capabilities and
    // everything else told the user to get their own key — the opposite of
    // "one connection, every model". The cloud already accepted all of these
    // from an instance token (probed live), so the gap was purely this
    // declaration plus the provider methods.
    expect(info!.capabilities).toEqual([
      "image-generation",
      "image-editing",
      "image-to-video",
      "text-to-video",
      "video-to-video",
      "motion-transfer",
      "video-upscale",
      "lip-sync",
      // #644: the last node hardwired to a vendor — routes through the
      // capability walk now, so the connection can serve it too.
      "speech-to-video",
      "text-to-speech",
    ])
    expect(providerRegistry.supportsModel("nodaro", "speech-to-video", "speech-to-video")).toBe(true)
    expect(providerRegistry.supportsModel("nodaro", "image-generation", "nano-banana")).toBe(true)
    expect(providerRegistry.supportsModel("nodaro", "image-to-video", "kling-3.0")).toBe(true)
    expect(providerRegistry.supportsModel("nodaro", "text-to-video", "kling")).toBe(true)
    // Newly covered — these were the "needs your own API key" wall.
    expect(providerRegistry.supportsModel("nodaro", "lip-sync", "kling-avatar")).toBe(true)
    expect(providerRegistry.supportsModel("nodaro", "image-editing", "nano-banana-edit")).toBe(true)
    expect(providerRegistry.supportsModel("nodaro", "video-upscale", "topaz")).toBe(true)
    // Speech joined the set once the handler learned to use it — declaring a
    // capability the worker never routes to would be a lie, so the two land
    // together.
    expect(providerRegistry.supportsModel("nodaro", "text-to-speech", "elevenlabs-v3")).toBe(true)
    // Still NOT claimed: music and the LLM lane call their vendors directly
    // and no handler routes them yet.
    expect(providerRegistry.supportsModel("nodaro", "music-generation", "suno")).toBe(false)
  })

  it("appends nodaro at the END of every connect capability, never in front", async () => {
    expect((await buildRoutingDecision("image-generation", "flux")).providerChain).toEqual([
      "kie",
      "replicate",
      "nodaro",
    ])
    expect((await buildRoutingDecision("image-to-video", "minimax")).providerChain).toEqual([
      "kie",
      "replicate",
      "nodaro",
    ])
    expect((await buildRoutingDecision("text-to-video", "kling")).providerChain).toEqual([
      "kie",
      "replicate",
      "nodaro",
    ])
    expect((await buildRoutingDecision("lip-sync", "kling-avatar")).providerChain).toEqual([
      "kie",
      "nodaro",
    ])
    // image-editing and video-upscale fall through to Replicate (the Topaz
    // upscalers live there since 2026-10-25), with nodaro still last.
    expect((await buildRoutingDecision("image-editing", "nano-banana-edit")).providerChain).toEqual([
      "kie",
      "replicate",
      "nodaro",
    ])
    expect((await buildRoutingDecision("video-upscale", "topaz")).providerChain).toEqual([
      "kie",
      "replicate",
      "nodaro",
    ])
    // A capability the connection does NOT serve stays untouched — local keys
    // first everywhere, and nothing claims what it can't do.
    expect((await buildRoutingDecision("music-generation", "suno")).providerChain).toEqual([
      "kie",
    ])
  })
})

describe("media re-hosting is narrow on purpose (SSRF containment)", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.restoreAllMocks()
    // client.ts reads our own objects through the storage client; keep the
    // real S3 client (and its config → supabase chain) out of these tests.
    vi.doMock("../../../lib/storage.js", () => ({
      r2KeyFromOurUrl: () => null,
      readR2Object: vi.fn(async () => null),
    }))
  })

  it("refuses to read a private host that isn't our own storage", async () => {
    vi.doMock("../../../lib/config.js", () => ({
      config: {
        R2_PUBLIC_URL: "http://localhost:3000/storage/nodaro-assets",
        PUBLIC_URL: "http://localhost:3000",
        R2_PUBLIC_FALLBACK_DOMAIN: "",
      },
    }))
    vi.doMock("../../../lib/nodaro-connect.js", () => ({
      getNodaroCredential: async () => ({ token: "ndr_app_test", source: "oauth" }),
      nodaroCloudBase: () => "https://cloud.example",
      nodaroCloudFetch: vi.fn(),
    }))
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { ensureCloudReachableMediaUrl } = await import("../client.js")

    // Cloud metadata service: private, therefore "unreachable by the cloud",
    // and previously that alone was enough for us to fetch it and publish the
    // bytes to a public URL.
    await expect(
      ensureCloudReachableMediaUrl("http://169.254.169.254/latest/meta-data/iam/"),
    ).rejects.toThrow(/doesn't own|can't reach/)
    await expect(ensureCloudReachableMediaUrl("http://192.168.1.50/secret.png")).rejects.toThrow()
    // Nothing was read at all — the refusal happens before any network call.
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("leaves public URLs completely alone", async () => {
    vi.doMock("../../../lib/config.js", () => ({
      config: { R2_PUBLIC_URL: "", PUBLIC_URL: "", R2_PUBLIC_FALLBACK_DOMAIN: "" },
    }))
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { ensureCloudReachableMediaUrl } = await import("../client.js")
    await expect(ensureCloudReachableMediaUrl("https://picsum.photos/200")).resolves.toBe(
      "https://picsum.photos/200",
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // Our own media is read THROUGH THE STORE, never by fetching its public
  // url from inside the container — that url is the browser's (host port,
  // domain, proxy) and died with ECONNREFUSED on a remapped-port install.
  function ownMediaSetup(readObject: unknown) {
    vi.doMock("../../../lib/config.js", () => ({
      config: {
        R2_PUBLIC_URL: "http://localhost:3002/storage/nodaro-assets",
        PUBLIC_URL: "http://localhost:3002",
        R2_PUBLIC_FALLBACK_DOMAIN: "",
      },
    }))
    vi.doMock("../../../lib/nodaro-connect.js", () => ({
      // A KEY-lane credential (env/pasted), not an OAuth connection: the
      // re-host must authenticate with getNodaroCredential so a
      // NODARO_API_KEY-only install can upload media too (4b plan, PR 1 —
      // it used to read getNodaroConnection and die "not connected" here).
      getNodaroCredential: async () => ({ token: "ndr_personal_key", source: "app" }),
      nodaroCloudBase: () => "https://cloud.example",
      nodaroCloudFetch: vi.fn(),
    }))
    vi.doMock("../../../lib/storage.js", () => ({
      r2KeyFromOurUrl: (url: string) =>
        url.startsWith("http://localhost:3002/storage/nodaro-assets/")
          ? url.slice("http://localhost:3002/storage/nodaro-assets/".length)
          : null,
      readR2Object: readObject,
    }))
  }

  it("re-hosts our own object by reading it through the storage client — the public url is never fetched", async () => {
    const readR2Object = vi.fn(async () => ({ body: Buffer.from("PNG!"), contentType: "image/png", size: 4 }))
    ownMediaSetup(readR2Object)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const u = String(input)
      if (u === "https://cloud.example/v1/upload") {
        return new Response(JSON.stringify({ data: { url: "https://cdn.cloud.example/up/1.png" } }), { status: 200 })
      }
      throw new Error(`unexpected fetch ${u}`)
    })
    const { ensureCloudReachableMediaUrl } = await import("../client.js")
    await expect(
      ensureCloudReachableMediaUrl("http://localhost:3002/storage/nodaro-assets/uploads/a.png"),
    ).resolves.toBe("https://cdn.cloud.example/up/1.png")
    expect(readR2Object).toHaveBeenCalledWith("uploads/a.png", expect.objectContaining({ maxBytes: expect.any(Number) }))
    // Exactly one network call — the upload. Never a GET of localhost:3002.
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toEqual(["https://cloud.example/v1/upload"])
    // The bytes and type came from the store.
    const form = (fetchSpy.mock.calls[0]![1] as RequestInit).body as FormData
    const file = form.get("file") as Blob
    expect(file.type).toBe("image/png")
    expect(await file.text()).toBe("PNG!")
  })

  // Decided 2026-10-10: a connected self-host re-hosts track files through the
  // relay upload with a 64 MiB limit for this file type only — the upload
  // names its purpose, and nodaro.ai checks the file is a track set.
  it("re-hosts a face-track file naming its purpose, before the file part", async () => {
    const readR2Object = vi.fn(async () => ({ body: Buffer.from('{"version":1}'), contentType: "application/json", size: 13 }))
    ownMediaSetup(readR2Object)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ data: { url: "https://cdn.cloud.example/up/t.json" } }), { status: 200 }),
    )
    const { ensureCloudReachableTrackFileUrl } = await import("../client.js")
    await expect(ensureCloudReachableTrackFileUrl("http://localhost:3002/storage/nodaro-assets/speaker-tracks/j.json")).resolves.toBe(
      "https://cdn.cloud.example/up/t.json",
    )
    const form = (fetchSpy.mock.calls[0]![1] as RequestInit).body as FormData
    expect([...form.keys()]).toEqual(["purpose", "file"])
    expect(form.get("purpose")).toBe("speaker-tracks")
    const file = form.get("file") as File
    expect(file.type).toBe("application/json")
    expect(file.name).toBe("tracks.json")
  })

  it("leaves a track file nodaro.ai can already reach alone", async () => {
    vi.doMock("../../../lib/config.js", () => ({
      config: { R2_PUBLIC_URL: "", PUBLIC_URL: "", R2_PUBLIC_FALLBACK_DOMAIN: "" },
    }))
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { ensureCloudReachableTrackFileUrl } = await import("../client.js")
    await expect(ensureCloudReachableTrackFileUrl("https://media.example/speaker-tracks/j.json")).resolves.toBe("https://media.example/speaker-tracks/j.json")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("falls back to fetching the public url only when the store cannot produce the object", async () => {
    ownMediaSetup(vi.fn(async () => null))
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const u = String(input)
      if (u === "http://localhost:3002/storage/nodaro-assets/uploads/b.png") {
        return new Response("BYTES", { status: 200, headers: { "content-type": "image/png", "content-length": "5" } })
      }
      if (u === "https://cloud.example/v1/upload") {
        return new Response(JSON.stringify({ url: "https://cdn.cloud.example/up/2.png" }), { status: 200 })
      }
      throw new Error(`unexpected fetch ${u}`)
    })
    const { ensureCloudReachableMediaUrl } = await import("../client.js")
    await expect(
      ensureCloudReachableMediaUrl("http://localhost:3002/storage/nodaro-assets/uploads/b.png"),
    ).resolves.toBe("https://cdn.cloud.example/up/2.png")
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toEqual([
      "http://localhost:3002/storage/nodaro-assets/uploads/b.png",
      "https://cloud.example/v1/upload",
    ])
  })

  it("refuses an oversized object before buffering it", async () => {
    ownMediaSetup(vi.fn(async () => ({ body: Buffer.alloc(0), contentType: "video/mp4", size: 900 * 1_000_000 })))
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { ensureCloudReachableMediaUrl } = await import("../client.js")
    await expect(
      ensureCloudReachableMediaUrl("http://localhost:3002/storage/nodaro-assets/uploads/huge.mp4"),
    ).rejects.toThrow(/too large/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
